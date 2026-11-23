/**
 * Who may change whose account. Coaches and Team Captains both manage members,
 * but only a Coach may grant or remove the Coach role, or archive, delete,
 * reset the password of, or change the roles of an existing Coach — otherwise
 * a captain could promote themselves and lock the coach out.
 */
export const COACH = "Coach";

export interface CeilingCheck {
  actorRoles: readonly string[];
  /** Target's current roles (empty when creating a new account). */
  targetRoles: readonly string[];
  /** Roles the change would leave the target with (undefined = roles untouched). */
  nextRoles?: readonly string[];
  /** The change archives, deletes, resets the password of, or mutes the target. */
  sensitive?: boolean;
}

/** Null if allowed, otherwise the reason to show. */
export function roleCeilingViolation({ actorRoles, targetRoles, nextRoles, sensitive }: CeilingCheck): string | null {
  if (actorRoles.includes(COACH)) return null;
  const targetIsCoach = targetRoles.includes(COACH);
  if (nextRoles !== undefined && targetIsCoach !== nextRoles.includes(COACH)) {
    return "Only a Coach can grant or remove the Coach role";
  }
  if (targetIsCoach && (sensitive || (nextRoles !== undefined && !sameSet(targetRoles, nextRoles)))) {
    return "Only a Coach can change another Coach's account";
  }
  return null;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  return sa.size === sb.size && [...sa].every(x => sb.has(x));
}
