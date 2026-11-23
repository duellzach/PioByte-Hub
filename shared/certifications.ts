// Certification levels and the badges earned by completing them.
//
// A certification belongs to a DEPARTMENT (a free-text name matching
// `team_settings.departments`, or `null` for the "General" category) and a
// LEVEL, 1..MAX_LEVEL. Together those form a track: "Manufacturing Lvl 1" ->
// "Manufacturing Lvl 2" -> ... Completing every certification in one
// (department, level) set earns the badge for that set.
//
// Levels GROUP certifications (and earn badges); they no longer gate them.
// What a student may start is decided per certification by its explicit
// `prerequisiteIds` — any cert, in any department, at any level — so skills
// form a dependency graph rather than one ladder. See `missingPrerequisites`.
//
// `isLevelUnlocked` below is the old sequential gate. It is kept only because
// `seedPrerequisitesFromLevels` reproduces it as explicit prerequisites when
// the column is first added, so nobody is silently unlocked on upgrade.
//
// This module is pure and dependency-free (no import from ./schema) so it can
// be shared verbatim between the client and server, and unit-tested with no
// database — see server/certifications.test.ts.

export const MAX_LEVEL = 3;

/** Every level in a track, lowest first. */
export const LEVELS: number[] = Array.from({ length: MAX_LEVEL }, (_, i) => i + 1);

/**
 * The "General" category — certifications that belong to no department.
 * Represented as SQL NULL so that removing a department in the Control Panel
 * degrades a cert to General (via `remapDepartmentName`) instead of orphaning
 * it. A sentinel string like 'General' would collide with a real department
 * a team happened to name "General".
 */
export const GENERAL: null = null;

export interface LeveledCert {
  id: number;
  department: string | null;
  level: number;
}

export interface EarnedLevelBadge {
  department: string | null;
  level: number;
}

/**
 * Departments are compared by an exact name match, with `null` (General) as
 * its own distinct track. Normalizing through a key keeps `null` comparable
 * without an empty-string department accidentally colliding with General —
 * the leading space in the sentinel can't appear in a trimmed department name.
 */
function deptKey(department: string | null): string {
  return department === null || department === undefined ? ' general' : department;
}

export function sameDepartment(a: string | null, b: string | null): boolean {
  return deptKey(a) === deptKey(b);
}

/** Human label for a level badge, e.g. "Manufacturing Lvl 2" / "General Lvl 1". */
export function levelBadgeLabel(department: string | null, level: number): string {
  return `${department ?? 'General'} Lvl ${level}`;
}

/** Every certification in one (department, level) set. */
export function certsInSet<T extends LeveledCert>(
  certs: T[],
  department: string | null,
  level: number,
): T[] {
  return certs.filter(c => sameDepartment(c.department, department) && c.level === level);
}

/**
 * A level set is "complete" when it holds at least one certification and the
 * user holds every one of them.
 *
 * An EMPTY set is deliberately NOT complete: there is nothing to earn, so no
 * badge is awarded. But an empty set must also not block progression, which
 * is handled separately in `isLevelUnlocked` — the two rules disagree on
 * purpose, and conflating them would either hand out badges for empty levels
 * or wall students off behind a level a coach hasn't filled in yet.
 */
export function isSetComplete<T extends LeveledCert>(
  certs: T[],
  heldIds: Set<number>,
  department: string | null,
  level: number,
): boolean {
  const set = certsInSet(certs, department, level);
  if (set.length === 0) return false;
  return set.every(c => heldIds.has(c.id));
}

/** Has this user been recorded as earning the badge for (department, level)? */
export function hasLevelBadge(
  earned: EarnedLevelBadge[],
  department: string | null,
  level: number,
): boolean {
  return earned.some(b => sameDepartment(b.department, department) && b.level === level);
}

/**
 * Can this user start certifications at (department, level)?
 *
 * Level 1 is always open. Level N is open when the user holds the RECORDED
 * Lvl N-1 badge, or when the Lvl N-1 set is empty (nothing to earn there, so
 * it cannot gate anything).
 *
 * Reading the recorded badge rather than recomputing completion is the whole
 * point: badges are written once, when earned, and never retroactively
 * stripped. So when a coach adds a NEW Lvl 1 certification after a student
 * has already moved into Lvl 2, that student keeps their Lvl 1 badge and
 * stays unlocked — the new cert simply becomes requestable. Recomputing here
 * would silently re-lock them mid-track.
 */
export function isLevelUnlocked<T extends LeveledCert>(
  certs: T[],
  department: string | null,
  level: number,
  earned: EarnedLevelBadge[],
): boolean {
  if (level <= 1) return true;
  const previous = level - 1;
  if (hasLevelBadge(earned, department, previous)) return true;
  // An unfilled previous level can't gate — but a merely INCOMPLETE one still
  // must, so only a genuinely empty set opens the door. Recursing handles a
  // run of empty levels (Lvl 1 and Lvl 2 both unfilled) leaving Lvl 3 open.
  if (certsInSet(certs, department, previous).length === 0) {
    return isLevelUnlocked(certs, department, previous, earned);
  }
  return false;
}

/** The highest level this user may currently start in a department. */
export function highestUnlockedLevel<T extends LeveledCert>(
  certs: T[],
  department: string | null,
  earned: EarnedLevelBadge[],
): number {
  let highest = 1;
  for (const level of LEVELS) {
    if (isLevelUnlocked(certs, department, level, earned)) highest = level;
  }
  return highest;
}

/**
 * Level sets this user has now completed but which aren't recorded yet.
 *
 * Only ever returns ADDITIONS. There is no removal direction by design: a
 * badge, once earned, is a historical fact and is not recomputed away when
 * the level's contents change later. That property is what makes it safe to
 * call on every certification grant.
 */
export function newlyEarnedLevelBadges<T extends LeveledCert>(
  certs: T[],
  heldIds: Set<number>,
  earned: EarnedLevelBadge[],
): EarnedLevelBadge[] {
  const out: EarnedLevelBadge[] = [];
  const seen = new Set<string>();
  for (const cert of certs) {
    const key = `${deptKey(cert.department)} ${cert.level}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (hasLevelBadge(earned, cert.department, cert.level)) continue;
    if (!isSetComplete(certs, heldIds, cert.department, cert.level)) continue;
    out.push({ department: cert.department, level: cert.level });
  }
  return out;
}

/**
 * Distinct department tracks present in the certification list, General last.
 * Used to lay the Certifications page out as one section per track.
 */
export function certificationTracks<T extends LeveledCert>(certs: T[]): (string | null)[] {
  const named = new Set<string>();
  let hasGeneral = false;
  for (const c of certs) {
    if (c.department === null || c.department === undefined) hasGeneral = true;
    else named.add(c.department);
  }
  const out: (string | null)[] = [...named].sort((a, b) => a.localeCompare(b));
  if (hasGeneral) out.push(GENERAL);
  return out;
}

/** Clamp a user-supplied level into 1..MAX_LEVEL. */
export function normalizeLevel(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(n)) return 1;
  return Math.min(MAX_LEVEL, Math.max(1, Math.trunc(n)));
}

/** Normalize a user-supplied department into a name, or General (null). */
export function normalizeDepartment(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/** Roles that may create and edit certifications. Deleting stays Coach/Captain. */
export const CERT_AUTHOR_ROLES = ['Coach', 'Team Captain', 'Department Head'];
export const CERT_DELETE_ROLES = ['Coach', 'Team Captain'];

/**
 * Whether someone may author (create or edit) a certification in `certDepartment`.
 * Coaches and Captains may author anywhere; a Department Head only in a
 * department they belong to, or General (null).
 */
export function canAuthorCertIn(
  roles: readonly string[],
  userDepartments: readonly string[],
  certDepartment: string | null,
): boolean {
  if (roles.some((r) => r === 'Coach' || r === 'Team Captain')) return true;
  if (!roles.includes('Department Head')) return false;
  if (certDepartment === GENERAL) return true;
  return userDepartments.some((d) => sameDepartment(d, certDepartment));
}

// --- Kinds -------------------------------------------------------------------

/**
 * A TOOL cert clears you to use equipment, signed off by a trainer watching you.
 * A SKILL cert records a competency built up over time (training ML models,
 * running scouting, CAD) and is signed off from evidence of the work. Both
 * share prerequisites, levels and badges; they differ in what the page asks for.
 */
export const CERT_KINDS = ['tool', 'skill'] as const;
export type CertKind = typeof CERT_KINDS[number];

export function normalizeCertKind(raw: unknown): CertKind {
  return raw === 'skill' ? 'skill' : 'tool';
}

/** Longest evidence a student may attach to a request. */
export const MAX_EVIDENCE_LENGTH = 1000;

export function normalizeEvidence(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim().slice(0, MAX_EVIDENCE_LENGTH);
  return t.length > 0 ? t : null;
}

// --- Skill quiz and verbal test ---------------------------------------------
//
// A SKILL ends in two steps: a short multiple-choice quiz (graded on the
// server), then a verbal test with a Coach, Team Captain, or the cert's
// Department Head. Trainer scopes don't apply to skills.

export interface QuizQuestion {
  question: string;
  choices: string[];
  answerIndex: number;
}

export const QUIZ_PASS_PERCENT = 80;
export const QUIZ_RETRY_MINUTES = 5;
export const QUIZ_MAX_QUESTIONS = 15;
export const QUIZ_MAX_CHOICES = 6;

/**
 * Validate an author-supplied quiz. Blank questions are dropped (an editor's
 * empty row); anything else malformed is an error rather than silently fixed,
 * because a quietly-wrong answer key would fail students who are right.
 */
export function normalizeQuiz(raw: unknown): { quiz: QuizQuestion[] } | { error: string } {
  if (raw === undefined || raw === null) return { quiz: [] };
  if (!Array.isArray(raw)) return { error: 'Quiz must be a list of questions' };
  const quiz: QuizQuestion[] = [];
  for (const [i, q] of raw.entries()) {
    const question = typeof q?.question === 'string' ? q.question.trim().slice(0, 500) : '';
    const choices = Array.isArray(q?.choices)
      ? q.choices.map((c: unknown) => (typeof c === 'string' ? c.trim().slice(0, 300) : '')).filter((c: string) => c.length > 0)
      : [];
    if (!question && choices.length === 0) continue;
    const n = i + 1;
    if (!question) return { error: `Question ${n} has no text` };
    if (choices.length < 2) return { error: `Question ${n} needs at least 2 answers` };
    if (choices.length > QUIZ_MAX_CHOICES) return { error: `Question ${n} has more than ${QUIZ_MAX_CHOICES} answers` };
    const answerIndex = Number(q?.answerIndex);
    if (!Number.isInteger(answerIndex) || answerIndex < 0 || answerIndex >= choices.length) {
      return { error: `Question ${n} needs a correct answer marked` };
    }
    quiz.push({ question, choices, answerIndex });
  }
  if (quiz.length > QUIZ_MAX_QUESTIONS) return { error: `A quiz can have at most ${QUIZ_MAX_QUESTIONS} questions` };
  return { quiz };
}

/** The quiz as a student may see it: no answer key. */
export function redactQuiz(quiz: QuizQuestion[] | null | undefined): { question: string; choices: string[] }[] {
  return (quiz ?? []).map(({ question, choices }) => ({ question, choices }));
}

/** Grade a submission. `missed` lists question numbers (0-based) answered wrong or skipped. */
export function gradeQuiz(quiz: QuizQuestion[], answers: unknown): { score: number; total: number; passed: boolean; missed: number[] } {
  const given = Array.isArray(answers) ? answers : [];
  const missed: number[] = [];
  quiz.forEach((q, i) => { if (Number(given[i]) !== q.answerIndex) missed.push(i); });
  const total = quiz.length;
  const score = total - missed.length;
  const passed = total > 0 && score * 100 >= QUIZ_PASS_PERCENT * total;
  return { score, total, passed, missed };
}

/** Does this cert make the student pass a quiz before requesting? */
export function quizRequired(cert: { kind?: string | null; quiz?: unknown[] | null }): boolean {
  return cert.kind === 'skill' && (cert.quiz?.length ?? 0) > 0;
}

/**
 * Who may give a SKILL's verbal test and sign it off: Coaches and Team
 * Captains for any skill, a Department Head for skills in their department or
 * General. The same rule as who may author certs there.
 */
export function canSignOffSkill(
  roles: readonly string[],
  userDepartments: readonly string[],
  certDepartment: string | null,
): boolean {
  return canAuthorCertIn(roles, userDepartments, certDepartment);
}

// --- Prerequisites ---------------------------------------------------------

export interface PrereqCert extends LeveledCert {
  prerequisiteIds?: number[] | null;
}

/**
 * Clean a user-supplied prerequisite list: integers only, no duplicates, never
 * the cert itself, and (when `knownIds` is given) only certs that exist.
 */
export function normalizePrerequisiteIds(
  raw: unknown,
  selfId?: number,
  knownIds?: Set<number>,
): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  for (const v of raw) {
    const n = typeof v === 'number' ? v : parseInt(String(v), 10);
    if (!Number.isInteger(n) || n <= 0) continue;
    if (n === selfId) continue;
    if (knownIds && !knownIds.has(n)) continue;
    if (!out.includes(n)) out.push(n);
  }
  return out;
}

/**
 * Would giving `certId` these prerequisites create a loop (A needs B needs A)?
 * A loop would lock every cert in it forever, so saves that create one are
 * refused. Returns the names along the loop for the error message, or null.
 */
export function prerequisiteCycle<T extends PrereqCert & { name?: string }>(
  certs: T[],
  certId: number,
  nextPrereqIds: number[],
): string[] | null {
  const byId = new Map(certs.map(c => [c.id, c]));
  const prereqsOf = (id: number) => (id === certId ? nextPrereqIds : byId.get(id)?.prerequisiteIds ?? []);
  const visiting = new Set<number>();
  const done = new Set<number>();
  const path: number[] = [];
  const walk = (id: number): boolean => {
    if (id === certId && path.length > 0) return true;
    if (done.has(id) || visiting.has(id)) return false;
    visiting.add(id);
    path.push(id);
    for (const next of prereqsOf(id)) {
      if (!byId.has(next) && next !== certId) continue;
      if (walk(next)) return true;
    }
    path.pop();
    visiting.delete(id);
    done.add(id);
    return false;
  };
  if (!walk(certId)) return null;
  return [...path, certId].map(id => byId.get(id)?.name ?? `#${id}`);
}

/**
 * A prerequisite counts as met when the student holds it, OR holds the recorded
 * level badge for the set it belongs to. The badge rule keeps the old promise
 * that adding a cert to a finished level never re-locks anyone; revoking a cert
 * drops that level's badge (see storage.revokeCertification), so a revocation
 * still re-locks what depends on it.
 */
export function prerequisiteMet(
  prereq: LeveledCert,
  heldIds: Set<number>,
  earned: EarnedLevelBadge[],
): boolean {
  return heldIds.has(prereq.id) || hasLevelBadge(earned, prereq.department, prereq.level);
}

/** The prerequisites of `cert` this student hasn't met yet. Unknown ids are ignored. */
export function missingPrerequisites<T extends PrereqCert>(
  cert: PrereqCert,
  certs: T[],
  heldIds: Set<number>,
  earned: EarnedLevelBadge[],
): T[] {
  const byId = new Map(certs.map(c => [c.id, c]));
  const out: T[] = [];
  for (const id of cert.prerequisiteIds ?? []) {
    const p = byId.get(id);
    if (p && !prerequisiteMet(p, heldIds, earned)) out.push(p);
  }
  return out;
}

/**
 * One-time upgrade: turn the old "finish every Lvl N-1 cert in this department"
 * rule into explicit prerequisites, so the gate behaves exactly as before until
 * a coach edits it. Each Lvl N cert gets every cert from the nearest lower
 * level in its department that has any certs (an empty level never gated).
 */
export function seedPrerequisitesFromLevels<T extends PrereqCert>(certs: T[]): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (const c of certs) {
    if (c.level <= 1) continue;
    for (let lower = c.level - 1; lower >= 1; lower--) {
      const set = certsInSet(certs, c.department, lower);
      if (set.length > 0) {
        out.set(c.id, set.map(x => x.id));
        break;
      }
    }
  }
  return out;
}

export type CertState = 'held' | 'in_training' | 'requested' | 'available' | 'locked';

/** Where one student stands on one certification — what the catalog card shows. */
export function certState(
  cert: PrereqCert,
  certs: PrereqCert[],
  heldIds: Set<number>,
  earned: EarnedLevelBadge[],
  activeRequestStatus?: string | null,
): CertState {
  if (heldIds.has(cert.id)) return 'held';
  if (activeRequestStatus === 'in_progress') return 'in_training';
  if (activeRequestStatus === 'pending') return 'requested';
  return missingPrerequisites(cert, certs, heldIds, earned).length > 0 ? 'locked' : 'available';
}
