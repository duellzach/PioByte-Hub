import { Router, Request } from "express";
import { sql } from "drizzle-orm";
import { users } from "../../shared/schema";
import { storage } from "../storage";
import {
  hashPassword,
  verifyPassword,
  sanitizeUser,
  signSession,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "../security";
import { requireRoles } from "../middleware/auth";
import { LoginLimiter } from "../services/loginLimiter";
import { roleCeilingViolation } from "../services/roleCeiling";
import { GUEST_COOKIE_MAX_AGE_MS } from "../security";

const COACH_CAPTAIN = ["Coach", "Team Captain"];

const router = Router();

// Failures only, keyed per account (and per PIN attempt source), so a whole
// class signing in from one school IP never trips it. See loginLimiter.ts.
const WINDOW_MS = 15 * 60 * 1000;
const loginLimiter = new LoginLimiter({ perKey: 10, perIp: 100, windowMs: WINDOW_MS });
const guestLimiter = new LoginLimiter({ perKey: 10, perIp: 30, windowMs: WINDOW_MS });

// Use Express's resolved req.ip. With `trust proxy=1` (server/index.ts), this is
// the client address as seen by the single trusted proxy hop — unlike the raw
// X-Forwarded-For header, a client cannot spoof it to rotate the rate-limit key.
function clientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

// Fields a member may change on their own profile. Everything else is either
// leadership-only (below) or has its own endpoint (password, featured badges).
const SELF_FIELDS = ["name", "username", "departments"] as const;
const PRIVILEGED_FIELDS = [...SELF_FIELDS, "roles", "muted", "archived", "password", "fundraisingGoalCents", "hourRequirementOverrides"] as const;

function pick(body: any, fields: readonly string[]): Record<string, any> {
  const out: Record<string, any> = {};
  for (const f of fields) if (body && body[f] !== undefined) out[f] = body[f];
  return out;
}

router.get("/users", async (req, res) => {
  try {
    const users = await storage.getUsers();
    res.json(users.map(sanitizeUser));
  } catch (error) {
    console.error("Error fetching users:", error);
    res.status(500).json({ error: "Failed to fetch users" });
  }
});

router.post("/users", requireRoles(...COACH_CAPTAIN), async (req, res) => {
  try {
    const normalizedUsername = req.body.username?.toLowerCase().trim();
    if (!normalizedUsername) {
      return res.status(400).json({ error: "Username is required" });
    }
    const rawPassword = req.body.password;
    if (!rawPassword || String(rawPassword).length < 8) {
      return res.status(400).json({ error: "Password must be at least 8 characters" });
    }
    const existingUser = await storage.getUserByUsername(normalizedUsername);
    if (existingUser) {
      return res.status(400).json({ error: "Username already taken" });
    }
    const roles: string[] = Array.isArray(req.body.roles) ? req.body.roles.map(String) : [];
    const ceiling = roleCeilingViolation({ actorRoles: req.userRoles || [], targetRoles: [], nextRoles: roles });
    if (ceiling) return res.status(403).json({ error: ceiling });
    const userData = {
      ...pick(req.body, ["name", "departments", "fundraisingGoalCents", "hourRequirementOverrides"]),
      roles,
      username: normalizedUsername,
      password: await hashPassword(String(rawPassword)),
    } as any;
    const user = await storage.createUser(userData);
    res.status(201).json(sanitizeUser(user));
  } catch (error) {
    console.error("Error creating user:", error);
    res.status(500).json({ error: "Failed to create user" });
  }
});

router.put("/users/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    // A user may edit their own profile; editing anyone else (or changing
    // roles/password on any account) requires Coach/Team Captain.
    const isSelf = req.userId === id;
    const isPrivileged = (req.userRoles || []).some((r) => COACH_CAPTAIN.includes(r));
    if (!isSelf && !isPrivileged) {
      return res.status(403).json({ error: "You can only edit your own profile" });
    }
    // Allowlist, not denylist: a column added later is not writable here by
    // default. Non-privileged callers get SELF_FIELDS only — that also blocks
    // an archived user reactivating themselves, a student lowering their own
    // hour/fundraising goal, and a direct password set (self-service password
    // changes go through /users/:id/change-password, which checks the current one).
    const updateData: Record<string, any> = pick(req.body, isPrivileged ? PRIVILEGED_FIELDS : SELF_FIELDS);
    if ((isPrivileged && !isSelf) || updateData.roles !== undefined || updateData.password !== undefined || updateData.archived !== undefined || updateData.muted !== undefined) {
      const target = await storage.getUser(id);
      if (!target) return res.status(404).json({ error: "User not found" });
      const targetRoles = (target.roles as string[]) || [];
      const ceiling = roleCeilingViolation({
        actorRoles: req.userRoles || [],
        targetRoles,
        nextRoles: updateData.roles,
        sensitive: (updateData.password !== undefined)
          || (updateData.archived !== undefined && !!updateData.archived !== !!target.archived)
          || (updateData.muted !== undefined && !!updateData.muted !== !!target.muted),
      });
      if (ceiling) return res.status(403).json({ error: ceiling });
    }
    if (updateData.username) {
      updateData.username = updateData.username.toLowerCase().trim();
      const existingUser = await storage.getUserByUsername(updateData.username);
      if (existingUser && existingUser.id !== id) {
        return res.status(400).json({ error: "Username already taken" });
      }
    }
    // If a password is being set directly (e.g. admin reset), hash it. Require
    // a minimum length so resets can't set a trivially weak value.
    if (updateData.password !== undefined) {
      if (!updateData.password || String(updateData.password).length < 8) {
        return res.status(400).json({ error: "Password must be at least 8 characters" });
      }
      updateData.password = await hashPassword(String(updateData.password));
      // An admin reset ends every session the member had open.
      updateData.tokenVersion = sql`${users.tokenVersion} + 1`;
    }
    // Nothing left to change after authorization stripping — return current state.
    if (Object.keys(updateData).length === 0) {
      const current = await storage.getUser(id);
      if (!current) return res.status(404).json({ error: "User not found" });
      return res.json(sanitizeUser(current));
    }
    const wasArchived = updateData.archived === true ? !!(await storage.getUser(id))?.archived : true;
    const user = await storage.updateUser(id, updateData);
    if (!user) return res.status(404).json({ error: "User not found" });
    if (!wasArchived) await storage.unassignArchivedMember(id, req.userId!);
    res.json(sanitizeUser(user));
  } catch (error) {
    console.error("Error updating user:", error);
    res.status(500).json({ error: "Failed to update user" });
  }
});

router.patch("/users/:id/archive", requireRoles(...COACH_CAPTAIN), async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (req.userId === id) return res.status(400).json({ error: "You cannot archive your own account" });
    const { archived } = req.body;
    const before = await storage.getUser(id);
    if (!before) return res.status(404).json({ error: "User not found" });
    const ceiling = roleCeilingViolation({ actorRoles: req.userRoles || [], targetRoles: (before.roles as string[]) || [], sensitive: true });
    if (ceiling) return res.status(403).json({ error: ceiling });
    const user = await storage.updateUser(id, { archived: !!archived });
    if (!user) return res.status(404).json({ error: "User not found" });
    // Only on the transition into archived — re-archiving must not re-comment.
    if (archived && before && !before.archived) {
      const unassigned = await storage.unassignArchivedMember(id, req.userId!);
      return res.json({ ...sanitizeUser(user), unassignedFromTasks: unassigned });
    }
    res.json(sanitizeUser(user));
  } catch (error) {
    console.error("Error archiving user:", error);
    res.status(500).json({ error: "Failed to archive user" });
  }
});

router.delete("/users/:id", requireRoles(...COACH_CAPTAIN), async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (req.userId === id) return res.status(400).json({ error: "You cannot delete your own account" });
    const target = await storage.getUser(id);
    if (!target) return res.status(404).json({ error: "User not found" });
    const ceiling = roleCeilingViolation({ actorRoles: req.userRoles || [], targetRoles: (target.roles as string[]) || [], sensitive: true });
    if (ceiling) return res.status(403).json({ error: ceiling });
    // Deleting someone who has posted on tasks turns their comments into
    // "Unknown". Archiving hides them everywhere but keeps their name.
    if (await storage.userHasAuthoredTaskEntries(id)) {
      return res.status(409).json({ error: "This member has comments or activity on tasks. Archive them instead so their name stays on those entries." });
    }
    await storage.deleteUser(id);
    res.status(204).send();
  } catch (error) {
    console.error("Error deleting user:", error);
    res.status(500).json({ error: "Failed to delete user" });
  }
});

router.post("/login", async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: "Username and password are required" });
    }
    const ip = clientIp(req);
    const normalizedUsername = String(username).toLowerCase().trim();
    if (!loginLimiter.allowed(ip, normalizedUsername)) {
      return res.status(429).json({ error: "Too many failed attempts. Please wait 15 minutes and try again." });
    }
    const user = await storage.getUserByUsername(normalizedUsername);
    const { ok, needsRehash } = await verifyPassword(String(password), user?.password);
    if (!user || !ok) {
      loginLimiter.recordFailure(ip, normalizedUsername);
      return res.status(401).json({ error: "Invalid credentials" });
    }
    loginLimiter.recordSuccess(ip, normalizedUsername);
    if (user.archived) {
      return res.status(403).json({ error: "This account has been deactivated. Please contact your coach." });
    }
    // Lazy migration: upgrade legacy plaintext rows to a hash on first login.
    if (needsRehash) {
      try {
        await storage.updateUser(user.id, { password: await hashPassword(String(password)) });
      } catch (e) {
        console.warn("Password rehash on login failed:", e);
      }
    }
    const token = signSession({ kind: "member", userId: user.id, roles: (user.roles as string[]) || [], tv: user.tokenVersion ?? 0 });
    res.cookie(SESSION_COOKIE, token, sessionCookieOptions());
    res.json(sanitizeUser(user));
  } catch (error) {
    console.error("Error logging in:", error);
    res.status(500).json({ error: "Failed to log in" });
  }
});

router.post("/guest-login", async (req, res) => {
  try {
    const { pin } = req.body;
    if (!pin) return res.status(400).json({ error: "PIN is required" });
    const ip = clientIp(req);
    if (!guestLimiter.allowed(ip, "pin")) {
      return res.status(429).json({ error: "Too many attempts. Please wait 15 minutes and try again." });
    }
    const token = await storage.getGuestTokenByPin(String(pin).trim());
    if (!token) {
      guestLimiter.recordFailure(ip, "pin");
      return res.status(404).json({ error: "Invalid or expired PIN" });
    }
    guestLimiter.recordSuccess(ip, "pin");
    const session = signSession({ kind: "guest", eventId: token.eventId, gid: token.id });
    res.cookie(SESSION_COOKIE, session, { ...sessionCookieOptions(), maxAge: GUEST_COOKIE_MAX_AGE_MS });
    res.json({ eventId: token.eventId, eventName: token.eventName, pin: token.pin, label: token.label });
  } catch (error) {
    console.error("Error with guest login:", error);
    res.status(500).json({ error: "Failed to process guest login" });
  }
});

// Return the currently authenticated user (used by the client on boot to
// restore a session from the cookie). Guests get a lightweight guest identity.
router.get("/me", async (req, res) => {
  try {
    if (req.guestEventId !== undefined) {
      return res.json({ guest: true, eventId: req.guestEventId });
    }
    if (!req.userId) return res.status(401).json({ error: "Not authenticated" });
    const user = await storage.getUser(req.userId);
    if (!user) return res.status(401).json({ error: "Not authenticated" });
    if ((user as any).archived) return res.status(403).json({ error: "Account deactivated" });
    res.json(sanitizeUser(user));
  } catch (error) {
    console.error("Error fetching current user:", error);
    res.status(500).json({ error: "Failed to fetch current user" });
  }
});

router.post("/logout", (req, res) => {
  res.clearCookie(SESSION_COOKIE, { ...sessionCookieOptions(), maxAge: undefined });
  res.json({ ok: true });
});

router.post("/users/:id/change-password", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (req.userId !== id) {
      return res.status(403).json({ error: "You can only change your own password" });
    }
    const { currentPassword, newPassword } = req.body;
    const user = await storage.getUser(id);
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }
    const { ok } = await verifyPassword(String(currentPassword ?? ""), user.password);
    if (!ok) {
      return res.status(401).json({ error: "Current password is incorrect" });
    }
    if (!newPassword || String(newPassword).length < 8) {
      return res.status(400).json({ error: "New password must be at least 8 characters" });
    }
    // Bump the token version so every other signed-in device is logged out,
    // then re-issue this device's cookie at the new version.
    const updated = await storage.updateUser(id, {
      password: await hashPassword(String(newPassword)),
      tokenVersion: sql`${users.tokenVersion} + 1`,
    } as any);
    if (updated) {
      res.cookie(SESSION_COOKIE, signSession({ kind: "member", userId: id, roles: (updated.roles as string[]) || [], tv: updated.tokenVersion }), sessionCookieOptions());
    }
    res.json({ success: true });
  } catch (error) {
    console.error("Error changing password:", error);
    res.status(500).json({ error: "Failed to change password" });
  }
});

export default router;
