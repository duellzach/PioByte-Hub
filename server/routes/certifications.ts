import { Router } from "express";
import { storage } from "../storage";
import { requireRoles } from "../middleware/auth";
import { getUserRoles, hasAnyRole, COACH_CAPTAIN, COACH_CAPTAIN_TRAINER, TRAINER_COACH } from "../helpers";
import { trainerAuthority, scopeCovers, scopeDenial } from "../certScopes";
import {
  missingPrerequisites,
  normalizePrerequisiteIds,
  prerequisiteCycle,
  certState,
  normalizeCertKind,
  normalizeEvidence,
  normalizeQuiz,
  redactQuiz,
  gradeQuiz,
  quizRequired,
  canSignOffSkill,
  QUIZ_RETRY_MINUTES,
  normalizeLevel,
  normalizeDepartment,
  MAX_LEVEL,
  CERT_AUTHOR_ROLES,
  canAuthorCertIn,
  type EarnedLevelBadge,
} from "../../shared/certifications";

const router = Router();

function levelBadgesOf(badges: any[]): EarnedLevelBadge[] {
  return badges
    .filter((b: any) => b.kind === "level")
    .map((b: any) => ({ department: b.department, level: b.level }));
}

/**
 * Is this user allowed to START the given certification? True when every one
 * of its prerequisites is met (held, or covered by that set's recorded level
 * badge — see prerequisiteMet in shared/certifications.ts).
 */
async function prerequisiteGate(userId: number, certId: number) {
  const [allCerts, held, badges] = await Promise.all([
    storage.getCertifications(),
    storage.getUserCertifications(userId),
    storage.getUserBadges(userId),
  ]);
  const cert = (allCerts as any[]).find(c => c.id === certId);
  if (!cert) return { unlocked: false, reason: "Certification not found" };
  const heldIds = new Set<number>(held.map((h: any) => h.certificationId));
  const missing = missingPrerequisites(cert, allCerts as any[], heldIds, levelBadgesOf(badges));
  return {
    unlocked: missing.length === 0,
    reason: missing.length === 0 ? undefined : `Finish ${missing.map((m: any) => m.name).join(", ")} first.`,
  };
}

/** Roles and departments, read fresh from the DB (sessions can be stale). */
async function actorProfile(userId: number): Promise<{ roles: string[]; departments: string[] }> {
  const u = await storage.getUser(userId);
  return { roles: (u?.roles as string[]) || [], departments: (u?.departments as string[]) || [] };
}

/**
 * Hide quiz answer keys from anyone who couldn't edit the cert. Students get
 * the questions and choices only; grading happens on the server.
 */
function redactFor(cert: any, actor: { roles: string[]; departments: string[] }) {
  if (!cert?.quiz?.length) return cert;
  if (canAuthorCertIn(actor.roles, actor.departments, cert.department ?? null)) return cert;
  return { ...cert, quiz: redactQuiz(cert.quiz) };
}

/**
 * May this actor run sign-off actions (claim, progress, complete, reject) on
 * this request? Tools: Trainers and Coaches, within trainer scopes (Coaches
 * bypass). Skills: Coach, Team Captain, or the cert's Department Head, who
 * give the verbal test; trainer scopes don't apply.
 */
async function signOffDenial(
  requestId: number,
  actorId: number,
): Promise<{ status: number; error: string } | null> {
  const request = await storage.getCertRequestDetail(requestId);
  if (!request) return { status: 404, error: "Request not found" };
  if (request.userId === actorId) return { status: 403, error: "You can't sign off your own request" };
  const actor = await actorProfile(actorId);
  const cert = { department: request.certDepartment ?? null, level: request.certLevel };
  if (request.certKind === "skill") {
    return canSignOffSkill(actor.roles, actor.departments, cert.department)
      ? null
      : { status: 403, error: `Only a Coach, Team Captain, or ${cert.department ?? "General"} Department Head can give this verbal test` };
  }
  if (!hasAnyRole(actor.roles, TRAINER_COACH)) {
    return { status: 403, error: "Only Trainers or Coaches can sign off tool certifications" };
  }
  const authority = await trainerAuthority(actorId);
  if (authority.bypass || scopeCovers(authority.scopes, cert)) return null;
  return { status: 403, error: scopeDenial(cert) };
}

/** Validate a prerequisite list for `certId` (undefined when creating). */
async function cleanPrerequisites(raw: unknown, certId?: number): Promise<{ ids: number[] } | { error: string }> {
  const allCerts = (await storage.getCertifications()) as any[];
  const ids = normalizePrerequisiteIds(raw, certId, new Set(allCerts.map(c => c.id)));
  if (certId !== undefined) {
    const loop = prerequisiteCycle(allCerts, certId, ids);
    if (loop) return { error: `That would make a loop: ${loop.join(" → ")}` };
  }
  return { ids };
}

router.get("/certifications", async (req, res) => {
  try {
    const [certs, actor] = await Promise.all([storage.getCertifications(), actorProfile(req.userId!)]);
    res.json(certs.map(c => redactFor(c, actor)));
  } catch (error) {
    console.error("Error fetching certifications:", error);
    res.status(500).json({ error: "Failed to fetch certifications" });
  }
});

/**
 * Everything the Certifications page needs to render lock state for one user:
 * which certs they hold, which level sets are unlocked, and their badges.
 * Server-computed because the gate is server-enforced — a client that derived
 * it independently would produce mystery 403s when the two drifted.
 */
router.get("/certifications/progress", async (req, res) => {
  try {
    const targetId = req.query.userId ? parseInt(req.query.userId as string) : req.userId!;
    if (targetId !== req.userId) {
      const actorRoles = await getUserRoles(req.userId!);
      if (!hasAnyRole(actorRoles, COACH_CAPTAIN_TRAINER)) {
        return res.status(403).json({ error: "You can only view your own certification progress" });
      }
    }
    const [allCerts, held, badges, active, passedQuizIds] = await Promise.all([
      storage.getCertifications(),
      storage.getUserCertifications(targetId),
      storage.getUserBadges(targetId),
      storage.getCertRequests({ userId: targetId, statuses: ["pending", "in_progress"] }),
      storage.getPassedQuizCertIds(targetId),
    ]);
    const passedQuiz = new Set<number>(passedQuizIds);
    const earned = levelBadgesOf(badges);
    const heldIds = new Set<number>(held.map((h: any) => h.certificationId));
    const activeByCert = new Map<number, string>(active.map((r: any) => [r.certificationId, r.status]));

    // Per-cert state, so the catalog can show one status and one action per
    // card without the client re-deriving the gate.
    const certs = (allCerts as any[]).map(c => ({
      id: c.id,
      state: certState(c, allCerts as any[], heldIds, earned, activeByCert.get(c.id)),
      missing: missingPrerequisites(c, allCerts as any[], heldIds, earned).map((m: any) => m.id),
      quizRequired: quizRequired(c),
      quizPassed: passedQuiz.has(c.id),
    }));

    // One entry per (department, level) set that actually has certifications.
    const seen = new Set<string>();
    const levels: any[] = [];
    for (const c of allCerts as any[]) {
      const key = `${c.department ?? ""}::${c.level}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const inSet = (allCerts as any[]).filter(
        (x: any) => (x.department ?? null) === (c.department ?? null) && x.level === c.level,
      );
      levels.push({
        department: c.department ?? null,
        level: c.level,
        total: inSet.length,
        heldCount: inSet.filter((x: any) => heldIds.has(x.id)).length,
        earned: earned.some(e => (e.department ?? null) === (c.department ?? null) && e.level === c.level),
      });
    }
    res.json({ userId: targetId, held: [...heldIds], certs, levels, badges });
  } catch (error) {
    console.error("Error fetching certification progress:", error);
    res.status(500).json({ error: "Failed to fetch certification progress" });
  }
});

/**
 * Submit answers to a skill's quiz, for yourself. Graded here so the answer
 * key never reaches the student. A failed attempt starts a short cooldown, so
 * the quiz can't be brute-forced by resubmitting.
 */
router.post("/certifications/:id/quiz-attempts", async (req, res) => {
  try {
    const certId = parseInt(req.params.id);
    const userId = req.userId!;
    const cert = await storage.getCertification(certId);
    if (!cert) return res.status(404).json({ error: "Certification not found" });
    const quiz = (cert.quiz as any[]) || [];
    if (quiz.length === 0) return res.status(400).json({ error: "This certification has no quiz" });

    const held = await storage.getUserCertifications(userId);
    if (held.some((h: any) => h.certificationId === certId)) {
      return res.status(409).json({ error: "You already hold this certification" });
    }
    const gate = await prerequisiteGate(userId, certId);
    if (!gate.unlocked) return res.status(409).json({ error: gate.reason });

    const last = await storage.getLastQuizAttempt(userId, certId);
    if (last && !last.passed) {
      const retryAt = new Date(new Date(last.createdAt).getTime() + QUIZ_RETRY_MINUTES * 60_000);
      if (retryAt > new Date()) {
        return res.status(429).json({ error: `You can retake the quiz at ${retryAt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}.`, retryAt });
      }
    }

    const result = gradeQuiz(quiz, req.body?.answers);
    await storage.recordQuizAttempt(userId, certId, result.score, result.total, result.passed);
    const retryAt = result.passed ? null : new Date(Date.now() + QUIZ_RETRY_MINUTES * 60_000);
    res.status(201).json({ ...result, retryAt });
  } catch (error) {
    console.error("Error grading quiz:", error);
    res.status(500).json({ error: "Failed to grade quiz" });
  }
});

/** Open tasks that require this certification — the "Unlocks" section. */
router.get("/certifications/:id/unlocks", async (req, res) => {
  try {
    const tasks = await storage.getTasksRequiringCert(parseInt(req.params.id));
    res.json({ tasks });
  } catch (error) {
    console.error("Error fetching certification unlocks:", error);
    res.status(500).json({ error: "Failed to fetch what this certification unlocks" });
  }
});

router.get("/certifications/:id", async (req, res) => {
  try {
    const cert = await storage.getCertification(parseInt(req.params.id));
    if (!cert) return res.status(404).json({ error: "Certification not found" });
    res.json(redactFor(cert, await actorProfile(req.userId!)));
  } catch (error) {
    console.error("Error fetching certification:", error);
    res.status(500).json({ error: "Failed to fetch certification" });
  }
});

router.post("/certifications", async (req, res) => {
  try {
    const { name, equipment, description, safetyGuide, checklistItems, links, department, level, prerequisiteIds, kind, quiz, createdBy } = req.body;
    if (!name || !createdBy) {
      return res.status(400).json({ error: "name and createdBy are required" });
    }
    const actor = await storage.getUser(parseInt(createdBy));
    const actorRoles = (actor?.roles as string[]) || [];
    if (!hasAnyRole(actorRoles, CERT_AUTHOR_ROLES)) {
      return res.status(403).json({ error: "Only Coaches, Team Captains, or Department Heads can create certifications" });
    }
    if (!canAuthorCertIn(actorRoles, (actor?.departments as string[]) || [], normalizeDepartment(department))) {
      return res.status(403).json({ error: "Department Heads can only create certifications for their own department or General" });
    }
    const prereqs = await cleanPrerequisites(prerequisiteIds);
    if ("error" in prereqs) return res.status(400).json({ error: prereqs.error });
    const cleanQuiz = normalizeQuiz(quiz);
    if ("error" in cleanQuiz) return res.status(400).json({ error: cleanQuiz.error });
    const cert = await storage.createCertification({
      name,
      equipment: equipment || "",
      description: description || "",
      safetyGuide: safetyGuide || "",
      checklistItems: checklistItems || [],
      links: links || [],
      department: normalizeDepartment(department),
      level: normalizeLevel(level),
      prerequisiteIds: prereqs.ids,
      kind: normalizeCertKind(kind),
      quiz: cleanQuiz.quiz,
      createdBy: parseInt(createdBy),
    });
    res.status(201).json(cert);
  } catch (error) {
    console.error("Error creating certification:", error);
    res.status(500).json({ error: "Failed to create certification" });
  }
});

router.put("/certifications/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { requesterId, ...updateData } = req.body;
    if (!requesterId) return res.status(400).json({ error: "requesterId is required" });
    const actor = await storage.getUser(parseInt(requesterId));
    const actorRoles = (actor?.roles as string[]) || [];
    if (!hasAnyRole(actorRoles, CERT_AUTHOR_ROLES)) {
      return res.status(403).json({ error: "Only Coaches, Team Captains, or Department Heads can update certifications" });
    }
    if (updateData.department !== undefined) updateData.department = normalizeDepartment(updateData.department);
    // A Department Head must own both where the cert is now and where it's going.
    const existing = await storage.getCertification(id);
    if (!existing) return res.status(404).json({ error: "Certification not found" });
    const actorDepts = (actor?.departments as string[]) || [];
    const targetDept = updateData.department !== undefined ? updateData.department : existing.department;
    if (!canAuthorCertIn(actorRoles, actorDepts, existing.department) || !canAuthorCertIn(actorRoles, actorDepts, targetDept)) {
      return res.status(403).json({ error: "Department Heads can only edit certifications in their own department or General" });
    }
    delete updateData.createdBy;
    if (updateData.level !== undefined) updateData.level = normalizeLevel(updateData.level);
    if (updateData.kind !== undefined) updateData.kind = normalizeCertKind(updateData.kind);
    if (updateData.quiz !== undefined) {
      const cleanQuiz = normalizeQuiz(updateData.quiz);
      if ("error" in cleanQuiz) return res.status(400).json({ error: cleanQuiz.error });
      updateData.quiz = cleanQuiz.quiz;
    }
    if (updateData.prerequisiteIds !== undefined) {
      const prereqs = await cleanPrerequisites(updateData.prerequisiteIds, id);
      if ("error" in prereqs) return res.status(400).json({ error: prereqs.error });
      updateData.prerequisiteIds = prereqs.ids;
    }
    const cert = await storage.updateCertification(id, updateData);
    if (!cert) return res.status(404).json({ error: "Certification not found" });
    res.json(cert);
  } catch (error) {
    console.error("Error updating certification:", error);
    res.status(500).json({ error: "Failed to update certification" });
  }
});

router.delete("/certifications/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const requesterId = req.userId!;
    if (!requesterId) return res.status(400).json({ error: "requesterId is required" });
    const actorRoles = await getUserRoles(requesterId);
    if (!hasAnyRole(actorRoles, COACH_CAPTAIN)) {
      return res.status(403).json({ error: "Only Coaches or Team Captains can delete certifications" });
    }
    await storage.deleteCertification(id);
    res.status(204).send();
  } catch (error) {
    console.error("Error deleting certification:", error);
    res.status(500).json({ error: "Failed to delete certification" });
  }
});

router.get("/certifications/:id/certified-users", async (req, res) => {
  try {
    const certifiedUsers = await storage.getCertifiedUsers(parseInt(req.params.id));
    res.json(certifiedUsers);
  } catch (error) {
    console.error("Error fetching certified users:", error);
    res.status(500).json({ error: "Failed to fetch certified users" });
  }
});

router.get("/certifications/:id/trainers", async (req, res) => {
  try {
    const trainers = await storage.getTrainersForCert(parseInt(req.params.id));
    res.json(trainers);
  } catch (error) {
    console.error("Error fetching trainers:", error);
    res.status(500).json({ error: "Failed to fetch trainers" });
  }
});

router.get("/users/:id/certifications", async (req, res) => {
  try {
    const certs = await storage.getUserCertifications(parseInt(req.params.id));
    res.json(certs);
  } catch (error) {
    console.error("Error fetching user certifications:", error);
    res.status(500).json({ error: "Failed to fetch user certifications" });
  }
});

router.post("/users/:id/certifications", async (req, res) => {
  try {
    const userId = parseInt(req.params.id);
    const { certId, grantedBy } = req.body;
    if (!certId || !grantedBy) {
      return res.status(400).json({ error: "certId and grantedBy are required" });
    }
    const cert = await storage.getCertification(parseInt(certId));
    if (!cert) return res.status(404).json({ error: "Certification not found" });
    const actor = await actorProfile(parseInt(grantedBy));

    // Coaches bypass every gate — a direct coach grant IS the override valve.
    if (!actor.roles.includes("Coach")) {
      if (userId === parseInt(grantedBy)) {
        return res.status(403).json({ error: "You can't grant a certification to yourself" });
      }
      if (cert.kind === "skill") {
        // Same people who give the verbal test, and the same gates a request has.
        if (!canSignOffSkill(actor.roles, actor.departments, cert.department ?? null)) {
          return res.status(403).json({ error: `Only a Coach, Team Captain, or ${cert.department ?? "General"} Department Head can grant this skill` });
        }
        if (quizRequired(cert) && !(await storage.getPassedQuizCertIds(userId)).includes(cert.id)) {
          return res.status(409).json({ error: "They need to pass the quiz first." });
        }
      } else {
        if (!hasAnyRole(actor.roles, TRAINER_COACH)) {
          return res.status(403).json({ error: "Only Trainers or Coaches can grant tool certifications" });
        }
        const authority = await trainerAuthority(parseInt(grantedBy));
        if (!scopeCovers(authority.scopes, cert)) {
          return res.status(403).json({ error: scopeDenial(cert) });
        }
      }
      const gate = await prerequisiteGate(userId, cert.id);
      if (!gate.unlocked) return res.status(409).json({ error: gate.reason });
    }

    const result = await storage.grantCertificationWithBadges(userId, parseInt(certId), parseInt(grantedBy));
    res.status(201).json({ ...result.row, newBadges: result.newBadges });
  } catch (error) {
    console.error("Error granting certification:", error);
    res.status(500).json({ error: "Failed to grant certification" });
  }
});

router.delete("/users/:userId/certifications/:certId", async (req, res) => {
  try {
    const requesterId = req.userId!;
    if (!requesterId) return res.status(400).json({ error: "requesterId is required" });
    const actorRoles = await getUserRoles(requesterId);
    if (!hasAnyRole(actorRoles, COACH_CAPTAIN)) {
      return res.status(403).json({ error: "Only Coaches or Team Captains can revoke certifications" });
    }
    await storage.revokeCertification(parseInt(req.params.userId), parseInt(req.params.certId));
    res.status(204).send();
  } catch (error) {
    console.error("Error revoking certification:", error);
    res.status(500).json({ error: "Failed to revoke certification" });
  }
});

router.get("/cert-requests", async (req, res) => {
  try {
    // The actor is ALWAYS the session user. Previously this read `requesterId`
    // from the query and, when the client omitted it, fell through to a branch
    // that returned every pending request unscoped — which after scoping became
    // a leak: any signed-in student could read the whole trainer queue just by
    // dropping the parameter.
    const requesterId = req.userId!;
    const targetUserId = req.query.targetUserId ? parseInt(req.query.targetUserId as string) : undefined;
    const statusParam = req.query.statuses ? (req.query.statuses as string).split(",") : undefined;
    const actor = await actorProfile(requesterId);
    const isQueueRole = hasAnyRole(actor.roles, COACH_CAPTAIN_TRAINER);
    const isDeptHead = actor.roles.includes("Department Head");

    if (targetUserId && isQueueRole) {
      return res.json(await storage.getCertRequests({ userId: targetUserId, statuses: statusParam }));
    }
    if (!targetUserId && (isQueueRole || isDeptHead)) {
      // The queue is two halves. TOOL requests are narrowed to the
      // (department, level) sets this trainer is scoped for, so a Mechanical
      // Lvl 1 trainer never sees a Lvl 3 request. SKILL requests go to whoever
      // can give the verbal test: Coach, Captain, or that department's head.
      const statuses = statusParam ?? ["pending", "in_progress"];
      const tools = isQueueRole
        ? (await storage.getCertRequests({ statuses, scope: await trainerAuthority(requesterId) }))
            .filter((r: any) => r.certification?.kind !== "skill")
        : [];
      const skills = (await storage.getCertRequests({ statuses }))
        .filter((r: any) =>
          r.certification?.kind === "skill" &&
          r.userId !== requesterId &&
          canSignOffSkill(actor.roles, actor.departments, r.certification?.department ?? null));
      const merged = [...tools, ...skills].sort(
        (a: any, b: any) => new Date(b.requestedAt).getTime() - new Date(a.requestedAt).getTime());
      return res.json(merged);
    }
    // Everyone else sees only their own requests, whatever they asked for.
    res.json(await storage.getCertRequests({ userId: requesterId, statuses: statusParam }));
  } catch (error) {
    console.error("Error fetching cert requests:", error);
    res.status(500).json({ error: "Failed to fetch certification requests" });
  }
});

router.post("/cert-requests", async (req, res) => {
  try {
    const { certId } = req.body;
    if (!certId) {
      return res.status(400).json({ error: "certId is required" });
    }
    // Students request for themselves; only Trainers/Coaches may file a request
    // on behalf of another user (otherwise the body `userId` is ignored).
    const actorRoles = await getUserRoles(req.userId!);
    const canActForOthers = hasAnyRole(actorRoles, TRAINER_COACH);
    const parsedUserId = canActForOthers && req.body.userId
      ? parseInt(req.body.userId)
      : req.userId!;
    const parsedCertId = parseInt(certId);
    const existingCerts = await storage.getUserCertifications(parsedUserId);
    if (existingCerts.some((c: any) => c.certificationId === parsedCertId)) {
      return res.status(409).json({ error: "User already holds this certification" });
    }
    const activeRequests = await storage.getCertRequests({ userId: parsedUserId, statuses: ['pending', 'in_progress'] });
    if (activeRequests.some((r: any) => r.certificationId === parsedCertId)) {
      return res.status(409).json({ error: "An active certification request already exists for this certification" });
    }
    // Prerequisite gate. Enforced here rather than only in the UI, so a
    // hand-rolled request can't skip one.
    const cert = await storage.getCertification(parsedCertId);
    if (!cert) return res.status(404).json({ error: "Certification not found" });
    const gate = await prerequisiteGate(parsedUserId, parsedCertId);
    if (!gate.unlocked) return res.status(409).json({ error: gate.reason });
    // A skill's verbal test comes after its quiz.
    if (quizRequired(cert) && !(await storage.getPassedQuizCertIds(parsedUserId)).includes(parsedCertId)) {
      return res.status(409).json({ error: "Pass the quiz before requesting the verbal test." });
    }

    const request = await storage.createCertRequest(parsedUserId, parsedCertId, normalizeEvidence(req.body.evidence));
    res.status(201).json(request);
  } catch (error) {
    console.error("Error creating cert request:", error);
    res.status(500).json({ error: "Failed to create certification request" });
  }
});

router.post("/cert-requests/:id/claim", async (req, res) => {
  try {
    const requestId = parseInt(req.params.id);
    const { trainerId } = req.body;
    if (!trainerId) return res.status(400).json({ error: "trainerId is required" });
    const denial = await signOffDenial(requestId, parseInt(trainerId));
    if (denial) return res.status(denial.status).json({ error: denial.error });

    const request = await storage.claimCertRequest(requestId, parseInt(trainerId));
    if (!request) return res.status(409).json({ error: "Request is no longer pending" });
    res.json(request);
  } catch (error) {
    console.error("Error claiming cert request:", error);
    res.status(500).json({ error: "Failed to claim certification request" });
  }
});

router.put("/cert-requests/:id/progress", async (req, res) => {
  try {
    const requestId = parseInt(req.params.id);
    const { checklistProgress, notes } = req.body;
    if (!checklistProgress) return res.status(400).json({ error: "checklistProgress is required" });
    const denial = await signOffDenial(requestId, req.userId!);
    if (denial) return res.status(denial.status).json({ error: denial.error });

    const request = await storage.updateCertRequestProgress(requestId, checklistProgress, notes);
    if (!request) return res.status(404).json({ error: "Request not found" });
    res.json(request);
  } catch (error) {
    console.error("Error updating cert request progress:", error);
    res.status(500).json({ error: "Failed to update certification request progress" });
  }
});

router.post("/cert-requests/:id/complete", async (req, res) => {
  try {
    const requestId = parseInt(req.params.id);
    const { trainerId } = req.body;
    if (!trainerId) return res.status(400).json({ error: "trainerId is required" });
    const denial = await signOffDenial(requestId, parseInt(trainerId));
    if (denial) return res.status(denial.status).json({ error: denial.error });

    // Re-check prerequisites at completion: the request may have been filed
    // before a coach changed them, or a prerequisite revoked since, and this is
    // where the certification actually lands.
    const request = await storage.getCertRequestDetail(requestId);
    if (!request) return res.status(404).json({ error: "Request not found" });
    const gate = await prerequisiteGate(request.userId, request.certificationId);
    if (!gate.unlocked) return res.status(409).json({ error: gate.reason });

    const completed = await storage.completeCertRequest(requestId, parseInt(trainerId));
    if (!completed) return res.status(404).json({ error: "Request not found" });
    res.json(completed);
  } catch (error) {
    console.error("Error completing cert request:", error);
    res.status(500).json({ error: "Failed to complete certification request" });
  }
});

router.post("/cert-requests/:id/reject", async (req, res) => {
  try {
    const requestId = parseInt(req.params.id);
    const { trainerId, notes } = req.body;
    if (!trainerId) return res.status(400).json({ error: "trainerId is required" });
    const denial = await signOffDenial(requestId, parseInt(trainerId));
    if (denial) return res.status(denial.status).json({ error: denial.error });

    const request = await storage.rejectCertRequest(requestId, parseInt(trainerId), notes);
    if (!request) return res.status(404).json({ error: "Request not found" });
    res.json(request);
  } catch (error) {
    console.error("Error rejecting cert request:", error);
    res.status(500).json({ error: "Failed to reject certification request" });
  }
});

// --- Trainer scopes ---------------------------------------------------------

router.get("/trainer-scopes", requireRoles(...COACH_CAPTAIN), async (req, res) => {
  try {
    const scopes = await storage.getTrainerScopesWithUsers();
    res.json(scopes);
  } catch (error) {
    console.error("Error fetching trainer scopes:", error);
    res.status(500).json({ error: "Failed to fetch trainer scopes" });
  }
});

router.get("/users/:id/trainer-scopes", async (req, res) => {
  try {
    const targetId = parseInt(req.params.id);
    if (targetId !== req.userId) {
      const actorRoles = await getUserRoles(req.userId!);
      if (!hasAnyRole(actorRoles, COACH_CAPTAIN)) {
        return res.status(403).json({ error: "You can only view your own training scopes" });
      }
    }
    const scopes = await storage.getTrainerScopes(targetId);
    res.json(scopes);
  } catch (error) {
    console.error("Error fetching trainer scopes:", error);
    res.status(500).json({ error: "Failed to fetch trainer scopes" });
  }
});

/** Replace a user's entire scope set. Coach/Captain only. */
router.put("/users/:id/trainer-scopes", requireRoles(...COACH_CAPTAIN), async (req, res) => {
  try {
    const targetId = parseInt(req.params.id);
    const { scopes } = req.body;
    if (!Array.isArray(scopes)) return res.status(400).json({ error: "scopes must be an array" });

    const settings = await storage.getTeamSettings();
    const validDepts = new Set((settings.departments as { name: string }[]).map(d => d.name));
    const seen = new Set<string>();
    const cleaned: { department: string | null; maxLevel: number }[] = [];
    for (const raw of scopes) {
      const department = normalizeDepartment(raw?.department);
      if (department !== null && !validDepts.has(department)) {
        return res.status(400).json({ error: `"${department}" is not a department` });
      }
      const key = department ?? "";
      if (seen.has(key)) {
        return res.status(400).json({ error: `Duplicate scope for ${department ?? "General"}` });
      }
      seen.add(key);
      const maxLevel = normalizeLevel(raw?.maxLevel);
      if (maxLevel < 1 || maxLevel > MAX_LEVEL) {
        return res.status(400).json({ error: `Level must be between 1 and ${MAX_LEVEL}` });
      }
      cleaned.push({ department, maxLevel });
    }
    const saved = await storage.setTrainerScopes(targetId, cleaned, req.userId!);
    res.json(saved);
  } catch (error) {
    console.error("Error saving trainer scopes:", error);
    res.status(500).json({ error: "Failed to save trainer scopes" });
  }
});

export default router;
