// Rules for "crew check-in": a student leader picks a task they oversee and
// clocks a group of members onto it in one go (components/CrewCheckInModal.tsx
// → POST /api/time-entries/crew). Shared so the list the leader is offered and
// the gate the server enforces can't drift — same reasoning as shared/roles.ts.
//
// Keep this file dependency-free: it is imported by both the browser bundle and
// the server.

import { hasAnyRole, LEADERSHIP_ALL } from './roles';

/** Roles that may run a crew check-in at all. */
export const CREW_LEADER_ROLES = LEADERSHIP_ALL;

/** Roles that oversee every task (no per-task check). */
export const CREW_ALL_TASKS_ROLES = ['Coach', 'Team Captain'];

/**
 * Roles that see the "Managing work" leadership defaults pinned at the top of
 * their own check-in, and the only roles the server lets clock onto one.
 */
export const LEADERSHIP_DEFAULT_ROLES = ['Coach', 'Team Captain'];

/** Most members one crew check-in may touch — a class, not the whole team by accident. */
export const MAX_CREW_SIZE = 40;

export interface CrewLeader {
  id: number;
  roles: readonly string[];
  departments: readonly string[];
}

export interface CrewTask {
  assignees?: readonly (number | string)[] | null;
  departments?: readonly string[] | null;
}

export interface CrewBoard {
  scrumMasters?: readonly (number | string)[] | null;
  department?: string | null;
}

/**
 * Whether `leader` oversees `task` and may put people on it:
 *  - Coaches and Captains oversee everything;
 *  - anyone assigned to the task oversees it;
 *  - a SCRUM Master oversees every task on a board they run;
 *  - a Department Head oversees tasks tagged with (or on the board of) one of
 *    their departments.
 * Ids are compared as numbers — the client carries them as strings.
 */
export function oversees(leader: CrewLeader, task: CrewTask, board: CrewBoard | null | undefined): boolean {
  const roles = leader.roles || [];
  if (!hasAnyRole(roles, CREW_LEADER_ROLES)) return false;
  if (hasAnyRole(roles, CREW_ALL_TASKS_ROLES)) return true;

  const me = Number(leader.id);
  if ((task.assignees || []).some(id => Number(id) === me)) return true;

  if (roles.includes('SCRUM Master') && (board?.scrumMasters || []).some(id => Number(id) === me)) return true;

  if (roles.includes('Department Head')) {
    const mine = new Set(leader.departments || []);
    if ((task.departments || []).some(d => mine.has(d))) return true;
    if (board?.department && mine.has(board.department)) return true;
  }
  return false;
}

/** What happened to one member in a crew check-in, as the server reports it. */
export type CrewOutcome =
  | { userId: number; result: 'checked_in'; entryId: number }
  | { userId: number; result: 'moved'; entryId: number; fromTitle: string | null }
  | { userId: number; result: 'already_on'; entryId: number }
  | { userId: number; result: 'skipped'; reason: string };
