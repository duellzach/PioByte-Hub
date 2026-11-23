import { Request, Response, NextFunction } from "express";
import { SESSION_COOKIE, verifySession } from "../security";
import { getUserAuth, isGuestTokenActive } from "../services/authCache";
import { overwriteActorFields } from "./actorFields";

// Augment Express's Request with the authenticated identity.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId?: number;
      userRoles?: string[];
      guestEventId?: number;
    }
  }
}

/**
 * Endpoints reachable without a session. Matched against the path *after* the
 * `/api` mount prefix (e.g. "/login"). Regexes allow the dynamic PWA-icon paths.
 */
const PUBLIC: Array<{ method: string; test: (path: string) => boolean }> = [
  { method: "POST", test: (p) => p === "/login" },
  { method: "POST", test: (p) => p === "/guest-login" },
  { method: "GET", test: (p) => p === "/settings/pwa-icon.png" },
  { method: "GET", test: (p) => p === "/settings/pwa-icon.svg" },
  { method: "GET", test: (p) => p === "/settings" },        // team identity/theme for the login screen
  { method: "GET", test: (p) => p === "/settings/tba-logo" },
  { method: "GET", test: (p) => p === "/settings/toa-logo" },
  { method: "GET", test: (p) => p === "/settings/api-status" },
  // Personal calendar subscription feed — polled by external calendar apps
  // (Google/Apple/Outlook) that never carry a session cookie. The feed token
  // itself is the credential; see server/routes/calendarFeed.ts.
  { method: "GET", test: (p) => /^\/calendar\/feed\/[^/]+\.ics$/i.test(p) },
  // Social post media, fetched by Meta's servers while publishing. The signed,
  // expiring query string is the credential; see server/social/signing.ts.
  { method: "GET", test: (p) => /^\/social\/media\/[^/]+$/.test(p) },
  { method: "HEAD", test: (p) => /^\/social\/media\/[^/]+$/.test(p) },
];

function isPublic(method: string, path: string): boolean {
  return PUBLIC.some((r) => r.method === method && r.test(path));
}

/**
 * Read-only scouting endpoints a guest (alliance partner with a PIN) may reach.
 * Everything else is 403 for guests.
 */
function guestAllowed(method: string, path: string): boolean {
  if (method !== "GET") return false;
  return (
    /^\/scout-events(\/|$)/.test(path) ||        // event list + pit/match reads + export
    /^\/scout\/events\/\d+\/export\.csv$/.test(path) ||
    /^\/scout\/team\//.test(path) ||
    /^\/events\/\d+\/(team-claims|match-exceptions)$/.test(path) ||
    /^\/(tba|toa|nexus)\//.test(path)            // read-only third-party proxies for viewing
  );
}

/**
 * A guest PIN authenticates against ONE scout event. Beyond the method/path
 * allow-list above, a guest may only read data for their own event: any path
 * carrying an explicit event id must match the session's `eventId`, and
 * cross-event history is denied outright. Paths without an event id (the bare
 * event list, third-party proxies) are permitted.
 */
function guestEventScopeOk(path: string, eventId: number): boolean {
  // Cross-event team history spans all events — not scopable to one; deny.
  if (/^\/scout\/team\//.test(path)) return false;
  const m =
    path.match(/^\/scout-events\/(\d+)(?:\/|$)/) ||
    path.match(/^\/scout\/events\/(\d+)(?:\/|$)/) ||
    path.match(/^\/events\/(\d+)\/(?:team-claims|match-exceptions)/);
  if (m) return parseInt(m[1], 10) === eventId;
  return true;
}

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const path = req.path; // path within the /api router, e.g. "/users"
  if (isPublic(req.method, path)) return next();

  const session = verifySession(req.cookies?.[SESSION_COOKIE]);
  if (!session) {
    return res.status(401).json({ error: "Authentication required" });
  }

  if (session.kind === "guest") {
    if (!guestAllowed(req.method, path) || !guestEventScopeOk(path, session.eventId)) {
      return res.status(403).json({ error: "Guests have read-only access to scouting for their event" });
    }
    // Tokens from before PINs were revocable carry no `gid` — make them
    // re-enter the PIN once rather than live on unchecked.
    if (!session.gid || !(await isGuestTokenActive(session.gid))) {
      return res.status(401).json({ error: "This guest PIN is no longer active" });
    }
    req.guestEventId = session.eventId;
    return next();
  }

  // Roles and account status come from the database, not the token: archiving
  // someone or changing their roles takes effect on their next request, and a
  // password change (token_version bump) ends every other session.
  const auth = await getUserAuth(session.userId);
  if (!auth || auth.archived || (session.tv ?? 0) !== auth.tokenVersion) {
    return res.status(401).json({ error: "Your session has ended. Please sign in again." });
  }

  req.userId = session.userId;
  req.userRoles = auth.roles;

  // Trust the session, never the client, for "who is acting". Existing routes
  // read the actor id from these body/query fields to run role checks and set
  // attribution; overwrite any that are present with the authenticated id so a
  // logged-in user cannot forge a higher-privilege actor. `userId` is left
  // alone because it denotes the *subject* of an action, not the actor.
  overwriteActorFields(req);
  next();
}

/** Route guard: require the caller to hold at least one of the given roles. */
export function requireRoles(...allowed: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const roles = req.userRoles || [];
    if (!roles.some((r) => allowed.includes(r))) {
      return res.status(403).json({ error: "You don't have permission to do that" });
    }
    next();
  };
}
