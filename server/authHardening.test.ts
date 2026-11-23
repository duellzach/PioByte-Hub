// Pure-logic tests for the audit fixes (no database needed):
//   npx tsx server/authHardening.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { overwriteActorFields } from "./middleware/actorFields";
import { LoginLimiter } from "./services/loginLimiter";
import { roleCeilingViolation } from "./services/roleCeiling";

test("a forged ?requesterId= is replaced by the session user under Express 5", async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.userId = 7; overwriteActorFields(req); next(); });
  app.delete("/x", (req, res) => res.json({ q: req.query.requesterId, a: req.query.actorId, other: req.query.keep, b: req.body?.createdBy }));
  const server = app.listen(0);
  try {
    const port = (server.address() as any).port;
    const r = await fetch(`http://127.0.0.1:${port}/x?requesterId=1&actorId=1&keep=yes`, {
      method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ createdBy: 1 }),
    });
    assert.deepEqual(await r.json(), { q: "7", a: "7", other: "yes", b: 7 });
  } finally {
    server.close();
  }
});

test("login limiter counts failures only, per account, and resets on success", () => {
  let t = 0;
  const lim = new LoginLimiter({ perKey: 3, perIp: 100, windowMs: 1000 }, () => t);
  // A whole class succeeding from one IP never trips it.
  for (let i = 0; i < 50; i++) { assert.ok(lim.allowed("school", `student${i}`)); lim.recordSuccess("school", `student${i}`); }
  // Guessing one account does.
  for (let i = 0; i < 3; i++) lim.recordFailure("school", "victim");
  assert.equal(lim.allowed("school", "victim"), false);
  assert.equal(lim.allowed("school", "someone-else"), true);
  t = 1001;
  assert.equal(lim.allowed("school", "victim"), true);
});

test("login limiter's per-IP ceiling stops spraying many accounts", () => {
  const lim = new LoginLimiter({ perKey: 10, perIp: 5, windowMs: 1000 }, () => 0);
  for (let i = 0; i < 5; i++) lim.recordFailure("bad", `user${i}`);
  assert.equal(lim.allowed("bad", "fresh"), false);
  assert.equal(lim.allowed("good", "fresh"), true);
});

test("captains cannot grant or remove Coach, or touch a Coach's account", () => {
  const captain = ["Team Captain"];
  assert.ok(roleCeilingViolation({ actorRoles: captain, targetRoles: ["Team Captain"], nextRoles: ["Team Captain", "Coach"] }));
  assert.ok(roleCeilingViolation({ actorRoles: captain, targetRoles: ["Coach"], nextRoles: [] }));
  assert.ok(roleCeilingViolation({ actorRoles: captain, targetRoles: ["Coach"], sensitive: true }));
  assert.ok(roleCeilingViolation({ actorRoles: captain, targetRoles: ["Coach"], nextRoles: ["Coach", "Mentor"] }));
  // Ordinary member management is unaffected.
  assert.equal(roleCeilingViolation({ actorRoles: captain, targetRoles: ["Team Member"], nextRoles: ["Department Head"] }), null);
  assert.equal(roleCeilingViolation({ actorRoles: captain, targetRoles: ["Coach"], nextRoles: ["Coach"] }), null);
  assert.equal(roleCeilingViolation({ actorRoles: ["Coach"], targetRoles: ["Coach"], sensitive: true }), null);
});
