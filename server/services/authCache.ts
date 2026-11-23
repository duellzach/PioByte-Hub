/**
 * The facts `authenticate` needs about a session's subject, read from the
 * database instead of trusted from the 30-day JWT: current roles, whether the
 * account is archived, and the token version (bumped on password change to end
 * every other session). Guest PINs likewise: whether the PIN is still active.
 *
 * Cached for a few seconds so a page that fires ten requests at once costs one
 * query, not ten. Writes that change these facts call `invalidateUserAuth` /
 * `invalidateGuestAuth`, so on the single Reserved VM a change applies on the
 * very next request; the TTL bounds staleness if that's ever missed.
 */
import { sql } from "drizzle-orm";
import { db } from "../db";

const TTL_MS = 15_000;

export interface UserAuth {
  roles: string[];
  archived: boolean;
  tokenVersion: number;
}

const userCache = new Map<number, { at: number; value: UserAuth | null }>();
const guestCache = new Map<number, { at: number; active: boolean }>();

export async function getUserAuth(userId: number): Promise<UserAuth | null> {
  const hit = userCache.get(userId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const { rows } = await db.execute(sql`
    SELECT roles, archived, token_version FROM users WHERE id = ${userId}
  `);
  const row: any = rows[0];
  const value: UserAuth | null = row
    ? { roles: Array.isArray(row.roles) ? row.roles : [], archived: !!row.archived, tokenVersion: Number(row.token_version) || 0 }
    : null;
  userCache.set(userId, { at: Date.now(), value });
  return value;
}

export async function isGuestTokenActive(guestTokenId: number): Promise<boolean> {
  const hit = guestCache.get(guestTokenId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.active;
  const { rows } = await db.execute(sql`SELECT active FROM guest_tokens WHERE id = ${guestTokenId}`);
  const active = !!(rows[0] as any)?.active;
  guestCache.set(guestTokenId, { at: Date.now(), active });
  return active;
}

export function invalidateUserAuth(userId?: number): void {
  if (userId === undefined) userCache.clear();
  else userCache.delete(userId);
}

export function invalidateGuestAuth(): void {
  guestCache.clear();
}
