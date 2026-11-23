import type { Request } from "express";

export const ACTOR_FIELDS = [
  "requesterId",
  "createdBy",
  "coachId",
  "actorId",
  "grantedBy",
  "trainerId",
  "updatedBy",
  "deletedBy",
  "authorId",
  "fromUserId",
];

/**
 * Exported for tests. In Express 5 `req.query` is a getter that re-parses the
 * URL on every read, so assigning into it is silently lost — which is exactly
 * how `?requesterId=<coach id>` got through before. Materialize the parsed
 * query once and pin it on the request as a plain value, then overwrite.
 */
export function overwriteActorFields(req: Request) {
  const uid = req.userId;
  if (uid === undefined) return;
  const query: Record<string, unknown> = { ...(req.query as Record<string, unknown>) };
  for (const f of ACTOR_FIELDS) {
    if (req.body && typeof req.body === "object" && f in req.body) req.body[f] = uid;
    if (f in query) query[f] = String(uid);
  }
  Object.defineProperty(req, "query", { value: query, writable: true, configurable: true, enumerable: true });
}
