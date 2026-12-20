import { useLocation, useNavigate } from 'react-router-dom';
import { SkeletonCards, SkeletonList } from './ui/Skeleton';
import { toast, confirmDialog } from './ui/feedback';
import { errorMessage } from '../utils/errors';
import Modal from './ui/Modal';
import { useDirty, useGuardedClose } from './ui/unsaved';
import React, { useState, useEffect, useMemo } from 'react';
import { ShieldCheck, Plus, X, ChevronRight, Check, AlertTriangle, Clock, User, Users, Edit3, Trash2, Lock, ClipboardList, Search, ChevronDown, ChevronUp, Link2, BookOpen, Wrench, GitBranch, Award, Info, Lightbulb, MessageSquare, ListChecks } from 'lucide-react';
import { User as UserType, Role } from '../types';
import { api } from '../services/api';
import { useTeamTime } from '../utils/timeFormat';
import { useTeamSettings } from '../contexts/TeamSettingsContext';
import { LEVELS, certificationTracks, CERT_AUTHOR_ROLES, CERT_DELETE_ROLES, canAuthorCertIn, canSignOffSkill, MAX_EVIDENCE_LENGTH, QUIZ_PASS_PERCENT, QUIZ_MAX_QUESTIONS, QUIZ_MAX_CHOICES, type CertState, type CertKind } from '../shared/certifications';
import { LINK_TYPES, linkIcon, normalizeUrl, ProjectLinkChip } from './ProjectLinks';

interface CertificationsProps {
  currentUser: UserType | null;
}

type Tab = 'certs' | 'queue';

/** Catalog filter chips. 'progress' = requested or in training. */
type StateFilter = 'all' | 'available' | 'progress' | 'held' | 'locked';

const STATE_META: Record<CertState, { label: string; chip: string; tile: string }> = {
  held:        { label: 'Certified',        chip: 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-400', tile: 'bg-green-100 dark:bg-green-900/40 text-green-600 dark:text-green-400' },
  in_training: { label: 'In training',      chip: 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-400',     tile: 'bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400' },
  requested:   { label: 'Requested',        chip: 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-400', tile: 'bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400' },
  available:   { label: 'Ready to request', chip: 'bg-sky-100 dark:bg-sky-900/40 text-sky-700 dark:text-sky-300',         tile: 'bg-sky-100 dark:bg-sky-900/40 text-sky-600 dark:text-sky-300' },
  locked:      { label: 'Needs prerequisites', chip: 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400', tile: 'bg-slate-100 dark:bg-slate-700 text-slate-400 dark:text-slate-500' },
};

const kindOf = (cert: any): CertKind => (cert?.kind === 'skill' ? 'skill' : 'tool');

/** A skill is reviewed from the student's work rather than trained at a machine. */
const stateLabel = (state: CertState, kind: CertKind, quizDue = false) => {
  if (kind === 'skill' && state === 'in_training') return 'Verbal test';
  if (kind === 'skill' && state === 'available' && quizDue) return 'Quiz next';
  return STATE_META[state].label;
};

type QuizDraft = { question: string; choices: string[]; answerIndex: number };
const blankQuestion = (): QuizDraft => ({ question: '', choices: ['', ''], answerIndex: 0 });

const stateIcon = (state: CertState, size = 16, kind: CertKind = 'tool') => {
  switch (state) {
    case 'held': return <Check size={size} />;
    case 'in_training': return <ClipboardList size={size} />;
    case 'requested': return <Clock size={size} />;
    case 'locked': return <Lock size={size - 2} />;
    default: return kind === 'skill' ? <Lightbulb size={size} /> : <ShieldCheck size={size} />;
  }
};

const isLink = (text: string) => /^https?:\/\/\S+$/i.test(text.trim());

/** Student evidence: a clickable link when it is one, plain text otherwise. */
const EvidenceView: React.FC<{ evidence: string }> = ({ evidence }) => (
  <div className="p-3 bg-violet-50 dark:bg-violet-900/20 border border-violet-200 dark:border-violet-700 rounded-xl">
    <p className="text-[9px] font-black text-violet-700 dark:text-violet-300 uppercase tracking-widest mb-1">Student’s evidence</p>
    {isLink(evidence)
      ? <a href={evidence.trim()} target="_blank" rel="noopener noreferrer" className="text-sm font-bold text-violet-800 dark:text-violet-200 underline break-all">{evidence.trim()}</a>
      : <p className="text-sm font-medium text-violet-900 dark:text-violet-100 whitespace-pre-wrap break-words">{evidence}</p>}
  </div>
);

const Certifications: React.FC<CertificationsProps> = ({ currentUser }) => {
  const { fmtDate } = useTeamTime();
  const { settings } = useTeamSettings();
  const [progress, setProgress] = useState<any | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('certs');
  const [certifications, setCertifications] = useState<any[]>([]);
  const [selectedCert, setSelectedCert] = useState<any | null>(null);
  const [certifiedUsers, setCertifiedUsers] = useState<any[]>([]);
  const [certTrainers, setCertTrainers] = useState<any[]>([]);
  const [unlockTasks, setUnlockTasks] = useState<{ id: number; title: string; status: string }[]>([]);
  const [stateFilter, setStateFilter] = useState<StateFilter>('all');
  const [showHistory, setShowHistory] = useState(false);
  const [kindFilter, setKindFilter] = useState<'all' | CertKind>('all');
  const [evidenceDraft, setEvidenceDraft] = useState('');
  // Taking a quiz: which cert, the picked choice per question, and the result.
  const [quizCert, setQuizCert] = useState<any | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<(number | null)[]>([]);
  const [quizResult, setQuizResult] = useState<{ score: number; total: number; passed: boolean; missed: number[]; retryAt: string | null } | null>(null);
  const [quizSubmitting, setQuizSubmitting] = useState(false);
  const [quizError, setQuizError] = useState('');
  const [allUsers, setAllUsers] = useState<any[]>([]);
  const [myRequests, setMyRequests] = useState<any[]>([]);
  const [queueRequests, setQueueRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState('');

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingCert, setEditingCert] = useState<any | null>(null);
  const [certForm, setCertForm] = useState({
    name: '',
    description: '',
    equipment: '',
    safetyGuide: '',
    checklistItems: [] as string[],
    newChecklistItem: '',
    department: '' as string,          // '' = the General category
    level: 1,
    kind: 'tool' as CertKind,
    quiz: [] as QuizDraft[],
    prerequisiteIds: [] as number[],
    links: [] as { id: string; label: string; url: string; type: string }[],
    newLinkLabel: '',
    newLinkUrl: '',
    newLinkType: 'doc',
  });

  const [grantUserId, setGrantUserId] = useState('');
  const [grantLoading, setGrantLoading] = useState(false);
  const [grantError, setGrantError] = useState('');

  const [requestDetail, setRequestDetail] = useState<any | null>(null);
  const [checklistProgress, setChecklistProgress] = useState<any[]>([]);
  const [trainerNotes, setTrainerNotes] = useState('');
  const [requestActionLoading, setRequestActionLoading] = useState(false);

  const [certSearch, setCertSearch] = useState('');

  // Pop-up forms: ask before throwing away edits.
  const closeCertForm = useGuardedClose(
    useDirty(certForm, showCreateModal || showEditModal),
    () => { setShowCreateModal(false); setShowEditModal(false); setEditingCert(null); resetCertForm(); },
  );
  const closeQuiz = useGuardedClose(
    !!quizCert && !quizResult && quizAnswers.some(a => a !== null),
    () => { if (!quizSubmitting) setQuizCert(null); },
    'Your quiz answers haven\'t been submitted.',
  );
  const closeRequestDetail = useGuardedClose(
    useDirty({ checklistProgress, trainerNotes }, !!requestDetail, requestDetail && { p: requestDetail.checklistProgress, n: requestDetail.notes }),
    () => setRequestDetail(null),
    'Your checklist ticks and notes haven\'t been saved.',
  );

  const isCoach = currentUser?.roles.includes(Role.Coach);
  const isCaptain = currentUser?.roles.includes(Role.TeamCaptain);
  const isTrainer = currentUser?.roles.includes(Role.Trainer);
  const isCoachOrCaptain = isCoach || isCaptain;
  // Coaches, Captains and Department Heads author certs; a Department Head
  // only within their own department(s) or General. Deleting stays Coach/Captain.
  const myRoles: string[] = currentUser?.roles || [];
  const myDepts: string[] = (currentUser as any)?.departments || [];
  const canManageCerts = myRoles.some(r => CERT_AUTHOR_ROLES.includes(r));
  const canDeleteCerts = myRoles.some(r => CERT_DELETE_ROLES.includes(r));
  const canEditCert = (cert: any) => canAuthorCertIn(myRoles, myDepts, cert?.department || null);
  const isDeptHeadOnly = canManageCerts && !isCoachOrCaptain;
  const isDeptHead = myRoles.includes('Department Head');
  // Department Heads see the queue for the skill verbal tests they can give.
  const canSeeQueue = isCoach || isCaptain || isTrainer || isDeptHead;

  const loadCertifications = async () => {
    setLoading(true);
    setError('');
    try {
      const [certs, users, prog] = await Promise.all([
        api.certifications.getAll(),
        api.users.getAll(),
        api.certifications.getProgress().catch(() => null),
      ]);
      setCertifications(certs);
      setAllUsers(users);
      setProgress(prog);
    } catch (e: any) {
      setError('Failed to load certifications.');
    } finally {
      setLoading(false);
    }
  };

  const loadMyCerts = async () => {
    if (!currentUser) return;
    try {
      // targetUserId = me: without it the server hands Coaches, Captains and
      // Trainers the whole trainer queue, which this used to show as "mine".
      const [myRequestsData, prog] = await Promise.all([
        api.certRequests.getAll({ targetUserId: parseInt(currentUser.id) }),
        api.certifications.getProgress().catch(() => null),
      ]);
      setMyRequests(myRequestsData);
      // Granting or completing may have unlocked a level or earned a badge.
      if (prog) setProgress(prog);
    } catch {}
  };

  const loadQueue = async () => {
    if (!canSeeQueue) return;
    try {
      const requests = await api.certRequests.getAll({ statuses: ['pending', 'in_progress'] });
      setQueueRequests(requests);
    } catch {}
  };

  useEffect(() => {
    loadCertifications();
    loadMyCerts();
    loadQueue();
  }, []);

  useEffect(() => {
    if (activeTab === 'queue') loadQueue();
  }, [activeTab]);

  const loadCertDetail = async (cert: any) => {
    if (selectedCert?.id !== cert.id) setEvidenceDraft('');
    setSelectedCert(cert);
    setDetailLoading(true);
    setGrantError('');
    setGrantUserId('');
    try {
      const [certified, trainers, unlocks] = await Promise.all([
        api.certifications.getCertifiedUsers(cert.id),
        api.certifications.getTrainers(cert.id),
        api.certifications.getUnlocks(cert.id).catch(() => ({ tasks: [] })),
      ]);
      setCertifiedUsers(certified);
      setCertTrainers(trainers);
      setUnlockTasks(unlocks.tasks);
    } catch {}
    setDetailLoading(false);
  };

  // Deep link from search: `#/certifications?cert=ID` opens that cert.
  const location = useLocation();
  const navigateTo = useNavigate();
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('cert');
    if (!id || certifications.length === 0) return;
    const cert = certifications.find((c: any) => String(c.id) === id);
    if (cert) { setActiveTab('certs'); loadCertDetail(cert); }
    navigateTo('/certifications', { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search, certifications.length]);

  const handleCreateCert = async () => {
    if (!certForm.name.trim()) return;
    try {
      await api.certifications.create({
        name: certForm.name.trim(),
        description: certForm.description.trim(),
        equipment: certForm.kind === 'skill' ? '' : certForm.equipment.trim(),
        safetyGuide: certForm.safetyGuide.trim(),
        checklistItems: certForm.checklistItems.filter(i => i.trim()),
        department: certForm.department || null,
        level: certForm.level,
        prerequisiteIds: certForm.prerequisiteIds,
        kind: certForm.kind,
        quiz: certForm.kind === 'skill' ? certForm.quiz : [],
        links: certForm.links,
        createdBy: parseInt(currentUser!.id),
      });
      setShowCreateModal(false);
      resetCertForm();
      await loadCertifications();
    } catch (e: any) {
      toast.error(errorMessage(e, 'Failed to create certification.'));
    }
  };

  const handleEditCert = async () => {
    if (!editingCert || !certForm.name.trim()) return;
    try {
      await api.certifications.update(editingCert.id, parseInt(currentUser!.id), {
        name: certForm.name.trim(),
        description: certForm.description.trim(),
        equipment: certForm.equipment.trim(),
        safetyGuide: certForm.safetyGuide.trim(),
        checklistItems: certForm.checklistItems.filter(i => i.trim()),
        department: certForm.department || null,
        level: certForm.level,
        prerequisiteIds: certForm.prerequisiteIds,
        kind: certForm.kind,
        quiz: certForm.kind === 'skill' ? certForm.quiz : [],
        // A skill has no equipment; don't keep a stale value from when it was a tool.
        ...(certForm.kind === 'skill' ? { equipment: '' } : {}),
        links: certForm.links,
      });
      setShowEditModal(false);
      setEditingCert(null);
      resetCertForm();
      await loadCertifications();
      if (selectedCert?.id === editingCert.id) {
        const refreshed = (await api.certifications.getAll()).find((c: any) => c.id === editingCert.id);
        if (refreshed) setSelectedCert(refreshed);
      }
    } catch (e: any) {
      // e.g. a prerequisite loop — the server names the certs in it.
      toast.error(errorMessage(e, 'Failed to update certification.'));
    }
  };

  const handleDeleteCert = async (certId: number) => {
    if (!(await confirmDialog({ title: 'Delete this certification?', message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await api.certifications.delete(certId, parseInt(currentUser!.id));
      setSelectedCert(null);
      await loadCertifications();
    } catch (e) {
      toast.error(errorMessage(e, 'Failed to delete certification.'));
    }
  };

  const handleGrantUser = async () => {
    if (!selectedCert || !grantUserId) return;
    setGrantLoading(true);
    setGrantError('');
    try {
      await api.certifications.grantUser(parseInt(grantUserId), selectedCert.id, parseInt(currentUser!.id));
      setGrantUserId('');
      await loadCertDetail(selectedCert);
      await loadCertifications();
      await loadMyCerts();
    } catch (e: any) {
      // The server explains a refusal (already held, out of scope, missing prerequisites).
      setGrantError(e.message?.includes('already') ? 'User already certified.' : (errorMessage(e, 'Failed to grant certification.')));
    } finally {
      setGrantLoading(false);
    }
  };

  const handleRevokeUser = async (userId: number) => {
    if (!selectedCert || !(await confirmDialog({ title: 'Revoke this certification from the member?', confirmLabel: 'Revoke', danger: true }))) return;
    try {
      await api.certifications.revokeUser(userId, selectedCert.id, parseInt(currentUser!.id));
      await loadCertDetail(selectedCert);
    } catch (e) {
      toast.error(errorMessage(e, 'Failed to revoke certification.'));
    }
  };

  const handleRequestCert = async (certId: number, evidence?: string) => {
    if (!currentUser) return;
    try {
      await api.certRequests.create(parseInt(currentUser.id), certId, evidence?.trim() || undefined);
      setEvidenceDraft('');
      await loadMyCerts();
    } catch (e: any) {
      // The server returns the specific reason (already held, active request,
      // or the level gate) — show it rather than a generic failure.
      toast.error(errorMessage(e, 'Failed to submit request.'));
    }
  };

  const handleClaimRequest = async (requestId: number) => {
    if (!currentUser) return;
    try {
      await api.certRequests.claim(requestId, parseInt(currentUser.id));
      await loadQueue();
    } catch (e: any) {
      toast.error(errorMessage(e, 'Failed to claim request.'));
    }
  };

  const openRequestDetail = (req: any) => {
    setRequestDetail(req);
    const items = req.certification?.checklistItems || [];
    const progress = req.checklistProgress || [];
    setChecklistProgress(items.map((item: string, idx: number) => ({
      item,
      completed: progress[idx]?.completed || false,
    })));
    setTrainerNotes(req.notes || '');
  };

  const handleSaveProgress = async () => {
    if (!requestDetail) return;
    setRequestActionLoading(true);
    try {
      await api.certRequests.updateProgress(requestDetail.id, checklistProgress, trainerNotes);
      await loadQueue();
      const updated = queueRequests.find(r => r.id === requestDetail.id);
      if (updated) setRequestDetail({ ...requestDetail, checklistProgress, notes: trainerNotes });
      toast.success('Progress saved.');
    } catch (e) {
      toast.error(errorMessage(e, 'Could not save progress.'));
    }
    setRequestActionLoading(false);
  };

  const handleCompleteRequest = async () => {
    if (!requestDetail || !currentUser) return;
    if (checklistProgress.length > 0 && !checklistProgress.every(p => p.completed)) {
      toast.error('Tick every checklist item before awarding the certification.');
      return;
    }
    setRequestActionLoading(true);
    try {
      await api.certRequests.complete(requestDetail.id, parseInt(currentUser.id));
      setRequestDetail(null);
      await loadQueue();
      await loadCertifications();
      await loadMyCerts();
    } catch (e: any) {
      toast.error(errorMessage(e, 'Failed to complete request.'));
    }
    setRequestActionLoading(false);
  };

  const handleRejectRequest = async () => {
    if (!requestDetail || !currentUser) return;
    if (!trainerNotes.trim()) {
      toast.error('Add trainer notes explaining the rejection first.');
      return;
    }
    if (!(await confirmDialog({ title: 'Reject this certification request?', confirmLabel: 'Reject', danger: true }))) return;
    setRequestActionLoading(true);
    try {
      await api.certRequests.reject(requestDetail.id, parseInt(currentUser.id), trainerNotes);
      setRequestDetail(null);
      await loadQueue();
    } catch (e: any) {
      toast.error(errorMessage(e, 'Failed to reject request.'));
    }
    setRequestActionLoading(false);
  };

  const resetCertForm = () => {
    setCertForm({
      name: '', description: '', equipment: '', safetyGuide: '',
      checklistItems: [], newChecklistItem: '',
      // A Department Head starts in their own department.
      department: isDeptHeadOnly ? (myDepts[0] || '') : '', level: 1, kind: 'tool', quiz: [], prerequisiteIds: [], links: [], newLinkLabel: '', newLinkUrl: '', newLinkType: 'doc',
    });
  };

  const openEditModal = (cert: any) => {
    setEditingCert(cert);
    setCertForm({
      name: cert.name || '',
      description: cert.description || '',
      equipment: cert.equipment || '',
      safetyGuide: cert.safetyGuide || '',
      checklistItems: cert.checklistItems || [],
      newChecklistItem: '',
      department: cert.department || '',
      level: cert.level || 1,
      kind: kindOf(cert),
      quiz: (cert.quiz || []).map((q: any) => ({ question: q.question, choices: [...q.choices], answerIndex: q.answerIndex ?? 0 })),
      prerequisiteIds: cert.prerequisiteIds || [],
      links: cert.links || [],
      newLinkLabel: '', newLinkUrl: '', newLinkType: 'doc',
    });
    setShowEditModal(true);
  };

  // Per-cert state for the signed-in member, computed by the server (which
  // also enforces the prerequisite gate) so the two can never disagree.
  const stateById = useMemo(
    () => new Map<number, { state: CertState; missing: number[] }>((progress?.certs ?? []).map((c: any) => [c.id, c])),
    [progress],
  );
  const stateOf = (certId: number): CertState => stateById.get(certId)?.state ?? 'available';
  const missingOf = (certId: number): number[] => stateById.get(certId)?.missing ?? [];
  /** A skill with a quiz the student hasn't passed yet. */
  const quizDue = (certId: number): boolean => {
    const p: any = stateById.get(certId);
    return !!p?.quizRequired && !p?.quizPassed;
  };

  const openQuiz = (cert: any) => {
    setQuizCert(cert);
    setQuizAnswers((cert.quiz || []).map(() => null));
    setQuizResult(null);
    setQuizError('');
  };

  const submitQuiz = async () => {
    if (!quizCert) return;
    setQuizSubmitting(true);
    setQuizError('');
    try {
      const result = await api.certifications.submitQuiz(quizCert.id, quizAnswers.map(a => (a ?? -1)));
      setQuizResult(result);
      if (result.passed) await loadMyCerts();
    } catch (e: any) {
      setQuizError(errorMessage(e, 'Could not submit the quiz.'));
    } finally {
      setQuizSubmitting(false);
    }
  };

  /** Coaches, Captains, and that department's heads: who gives a skill's verbal test. */
  const skillSigners = (department: string | null) =>
    allUsers.filter(u => !u.archived && canSignOffSkill(u.roles || [], u.departments || [], department));
  const certById = useMemo(() => new Map<number, any>(certifications.map(c => [c.id, c])), [certifications]);
  const activeRequestFor = (certId: number) =>
    myRequests.find(r => r.certificationId === certId && ['pending', 'in_progress'].includes(r.status));

  const matchesFilter = (certId: number, f: StateFilter) => {
    const st = stateOf(certId);
    if (f === 'all') return true;
    if (f === 'progress') return st === 'requested' || st === 'in_training';
    return st === f;
  };
  const filterCounts = useMemo(() => {
    const out: Record<StateFilter, number> = { all: 0, available: 0, progress: 0, held: 0, locked: 0 };
    for (const c of certifications) {
      out.all++;
      for (const f of ['available', 'progress', 'held', 'locked'] as StateFilter[]) if (matchesFilter(c.id, f)) out[f]++;
    }
    return out;
  }, [certifications, stateById]);

  const filteredCerts = useMemo(() => {
    const s = certSearch.trim().toLowerCase();
    return certifications.filter(c =>
      matchesFilter(c.id, stateFilter) &&
      (kindFilter === 'all' || kindOf(c) === kindFilter) &&
      (!s || c.name?.toLowerCase().includes(s) || c.equipment?.toLowerCase().includes(s))
    );
  }, [certifications, certSearch, stateFilter, kindFilter, stateById]);

  const getUserName = (userId: number) => allUsers.find(u => u.id === userId)?.name || `User #${userId}`;

  /** Lock state for a (department, level) set, from the server-computed progress. */
  const levelInfo = (department: string | null, level: number) =>
    progress?.levels?.find((l: any) => (l.department ?? null) === department && l.level === level);

  const heldCertIds = useMemo(() => new Set<number>(progress?.held ?? []), [progress]);

  const deptColor = (department: string | null) =>
    (department ? settings.departments.find(d => d.name === department)?.color : null) || '#475569';

  /** Certifications grouped into tracks, then levels — the page's main layout. */
  const groupedCerts = useMemo(() => {
    const tracks = certificationTracks(filteredCerts as any[]);
    return tracks.map(department => ({
      department,
      color: deptColor(department),
      levels: LEVELS.map(level => ({
        level,
        info: levelInfo(department, level),
        certs: filteredCerts.filter(
          (c: any) => (c.department ?? null) === department && c.level === level,
        ),
      })).filter(l => l.certs.length > 0),
    }));
  }, [filteredCerts, progress, settings.departments]);

  const renderInline = (text: string): React.ReactNode[] => {
    const parts: React.ReactNode[] = [];
    let remaining = text;
    let k = 0;
    while (remaining) {
      const bold = remaining.match(/^(.*?)\*\*(.*?)\*\*(.*)/s);
      if (bold) {
        if (bold[1]) parts.push(<span key={k++}>{bold[1]}</span>);
        parts.push(<strong key={k++} className="font-black">{bold[2]}</strong>);
        remaining = bold[3]; continue;
      }
      const italic = remaining.match(/^(.*?)_(.*?)_(.*)/s);
      if (italic) {
        if (italic[1]) parts.push(<span key={k++}>{italic[1]}</span>);
        parts.push(<em key={k++}>{italic[2]}</em>);
        remaining = italic[3]; continue;
      }
      parts.push(<span key={k++}>{remaining}</span>);
      break;
    }
    return parts;
  };

  const renderMarkdown = (text: string, tone: 'amber' | 'slate' = 'amber') => {
    const heading = tone === 'amber' ? 'text-amber-900 dark:text-amber-200' : 'text-slate-900 dark:text-white';
    const bullet = tone === 'amber' ? 'text-amber-600' : 'text-teamColor';
    return text.split('\n').map((line, i) => {
      if (line.startsWith('# '))  return <p key={i} className={`font-black text-base ${heading} mt-2 mb-0.5`}>{line.slice(2)}</p>;
      if (line.startsWith('## ')) return <p key={i} className={`font-black text-sm ${heading} mt-1.5 mb-0.5`}>{line.slice(3)}</p>;
      if (line.startsWith('- ') || line.startsWith('• ')) {
        return <div key={i} className="flex gap-1.5 ml-2"><span className={`${bullet} font-black flex-shrink-0`}>•</span><span>{renderInline(line.slice(2))}</span></div>;
      }
      if (!line.trim()) return <div key={i} className="h-1.5" />;
      return <p key={i}>{renderInline(line)}</p>;
    });
  };

  const statusBadge = (status: string) => {
    switch (status) {
      case 'pending': return <span className="px-2 py-0.5 bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-400 text-[9px] font-black rounded-full uppercase">Pending</span>;
      case 'in_progress': return <span className="px-2 py-0.5 bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-400 text-[9px] font-black rounded-full uppercase">In Progress</span>;
      case 'completed': return <span className="px-2 py-0.5 bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-400 text-[9px] font-black rounded-full uppercase">Completed</span>;
      case 'rejected': return <span className="px-2 py-0.5 bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-400 text-[9px] font-black rounded-full uppercase">Rejected</span>;
      default: return null;
    }
  };

  const renderCertFormFields = () => (
    <div className="space-y-5">
      <div>
        <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">Type</label>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Certification type">
          {([
            ['tool', 'Tool / equipment', 'Clears students to use something. A trainer watches them do it.', <Wrench size={14} />],
            ['skill', 'Skill', 'Built up over time. Ends with a short quiz, then a verbal test with a Coach, Captain, or Dept Head.', <Lightbulb size={14} />],
          ] as [CertKind, string, string, React.ReactNode][]).map(([key, label, hint, icon]) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={certForm.kind === key}
              onClick={() => setCertForm({ ...certForm, kind: key })}
              className={`text-left p-3 rounded-2xl border-2 transition-all ${certForm.kind === key ? 'border-teamColor bg-teamColor/5' : 'border-slate-100 dark:border-slate-600 hover:border-slate-300 dark:hover:border-slate-500'}`}
            >
              <span className="flex items-center gap-1.5 text-xs font-black uppercase tracking-tight text-slate-900 dark:text-white">{icon} {label}</span>
              <span className="block text-[10px] text-slate-500 dark:text-slate-400 font-medium mt-1 leading-snug">{hint}</span>
            </button>
          ))}
        </div>
      </div>
      <div>
        <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">Name *</label>
        <input
          value={certForm.name}
          onChange={(e) => setCertForm({ ...certForm, name: e.target.value })}
          placeholder={certForm.kind === 'skill' ? 'e.g. Training a Vision Model' : 'e.g. Drill Press Operation'}
          className="w-full p-4 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-2xl outline-none focus:border-teamColor font-black uppercase tracking-tight dark:text-white transition-all"
        />
      </div>
      {certForm.kind === 'tool' && (
        <div>
          <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">Equipment / Tool</label>
          <input
            value={certForm.equipment}
            onChange={(e) => setCertForm({ ...certForm, equipment: e.target.value })}
            placeholder="e.g. Drill Press, CNC Router"
            className="w-full p-4 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-2xl outline-none focus:border-teamColor font-medium dark:text-white transition-all"
          />
        </div>
      )}
      <div>
        <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">Description</label>
        <textarea
          value={certForm.description}
          onChange={(e) => setCertForm({ ...certForm, description: e.target.value })}
          placeholder={certForm.kind === 'skill' ? 'What can someone with this skill do?' : 'What does this certification cover?'}
          rows={3}
          className="w-full p-4 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-2xl outline-none focus:border-teamColor font-medium dark:text-white resize-none transition-all"
        />
      </div>
      <div>
        <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">
          {certForm.kind === 'skill' ? 'Guide / How to learn it' : 'Safety Guide / Instructions'}
        </label>
        <textarea
          value={certForm.safetyGuide}
          onChange={(e) => setCertForm({ ...certForm, safetyGuide: e.target.value })}
          placeholder={certForm.kind === 'skill' ? 'Steps, resources, and practice projects...' : 'Safety procedures, rules, and guidelines...'}
          rows={4}
          className="w-full p-4 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-2xl outline-none focus:border-teamColor font-medium dark:text-white resize-none transition-all"
        />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">Department</label>
          <select
            value={certForm.department}
            onChange={(e) => setCertForm({ ...certForm, department: e.target.value })}
            className="w-full p-4 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-2xl outline-none focus:border-teamColor font-bold dark:text-white transition-all"
          >
            <option value="">General</option>
            {settings.departments
              .filter(d => !isDeptHeadOnly || canAuthorCertIn(myRoles, myDepts, d.name))
              .map(d => (
                <option key={d.name} value={d.name}>{d.name}</option>
              ))}
          </select>
        </div>
        <div>
          <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">Level</label>
          <select
            value={certForm.level}
            onChange={(e) => setCertForm({ ...certForm, level: parseInt(e.target.value) })}
            className="w-full p-4 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-2xl outline-none focus:border-teamColor font-bold dark:text-white transition-all"
          >
            {LEVELS.map(l => <option key={l} value={l}>Level {l}</option>)}
          </select>
        </div>
        <p className="col-span-2 text-[10px] text-slate-400 dark:text-slate-500 font-medium -mt-2">
          The level groups this cert with others and counts toward that level's badge. It doesn't lock anything; prerequisites do.
        </p>
      </div>

      <div>
        <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">Prerequisites</label>
        <div className="flex flex-wrap gap-2 mb-2">
          {certForm.prerequisiteIds.length === 0 && (
            <span className="text-xs text-slate-400 dark:text-slate-500 font-medium">None. Anyone can request this.</span>
          )}
          {certForm.prerequisiteIds.map(id => {
            const p = certById.get(id);
            if (!p) return null;
            return (
              <span key={id} className="flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-lg border text-[10px] font-black uppercase tracking-tight"
                style={{ backgroundColor: deptColor(p.department ?? null) + '12', color: deptColor(p.department ?? null), borderColor: deptColor(p.department ?? null) + '40' }}>
                {p.name}
                <span className="opacity-60 normal-case font-bold">L{p.level}</span>
                <button
                  onClick={() => setCertForm({ ...certForm, prerequisiteIds: certForm.prerequisiteIds.filter(x => x !== id) })}
                  className="p-0.5 hover:text-red-600 transition-colors"
                  aria-label={`Remove ${p.name}`}
                >
                  <X size={11} />
                </button>
              </span>
            );
          })}
        </div>
        <select
          value=""
          onChange={(e) => {
            const id = parseInt(e.target.value);
            if (id) setCertForm({ ...certForm, prerequisiteIds: [...certForm.prerequisiteIds, id] });
          }}
          className="w-full p-3 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-xl outline-none focus:border-teamColor text-sm font-bold dark:text-white transition-all"
        >
          <option value="">Add a prerequisite…</option>
          {certificationTracks(certifications as any[]).map(dept => {
            const options = certifications.filter(c =>
              (c.department ?? null) === dept &&
              c.id !== editingCert?.id &&
              !certForm.prerequisiteIds.includes(c.id));
            if (options.length === 0) return null;
            return (
              <optgroup key={dept ?? '__general'} label={dept ?? 'General'}>
                {options.map(c => <option key={c.id} value={c.id}>L{c.level} · {c.name}</option>)}
              </optgroup>
            );
          })}
        </select>
        <p className="text-[10px] text-slate-400 dark:text-slate-500 font-medium mt-1.5">
          Students must hold every prerequisite before they can request this. Prerequisites can come from any department or level.
        </p>
      </div>

      <div>
        <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">Links</label>
        <div className="space-y-2 mb-3">
          {certForm.links.map((link, idx) => (
            <div key={link.id} className="flex items-center gap-2 p-3 bg-slate-50 dark:bg-slate-700 border border-slate-100 dark:border-slate-600 rounded-xl">
              <span className="text-slate-400 flex-shrink-0">{linkIcon(link.type, 13)}</span>
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-bold text-slate-700 dark:text-slate-300 truncate">{link.label || link.url}</span>
                <span className="block text-[10px] text-slate-400 truncate">{link.url}</span>
              </span>
              <button
                onClick={() => setCertForm({ ...certForm, links: certForm.links.filter((_, i) => i !== idx) })}
                className="p-1 text-slate-400 hover:text-red-600 transition-colors"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            value={certForm.newLinkLabel}
            onChange={(e) => setCertForm({ ...certForm, newLinkLabel: e.target.value })}
            placeholder="Label"
            className="w-32 p-3 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-xl outline-none focus:border-teamColor text-sm font-medium dark:text-white transition-all"
          />
          <input
            value={certForm.newLinkUrl}
            onChange={(e) => setCertForm({ ...certForm, newLinkUrl: e.target.value })}
            placeholder="https://..."
            className="flex-1 p-3 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-xl outline-none focus:border-teamColor text-sm font-medium dark:text-white transition-all"
          />
          <select
            value={certForm.newLinkType}
            onChange={(e) => setCertForm({ ...certForm, newLinkType: e.target.value })}
            className="p-3 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-xl outline-none focus:border-teamColor text-sm font-bold dark:text-white transition-all"
          >
            {LINK_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
          <button
            onClick={() => {
              if (!certForm.newLinkUrl.trim()) return;
              setCertForm({
                ...certForm,
                links: [...certForm.links, {
                  id: `${Date.now()}-${certForm.links.length}`,
                  label: certForm.newLinkLabel.trim(),
                  url: normalizeUrl(certForm.newLinkUrl),
                  type: certForm.newLinkType,
                }],
                newLinkLabel: '', newLinkUrl: '', newLinkType: 'doc',
              });
            }}
            className="p-3 bg-slate-900 dark:bg-slate-600 text-white rounded-xl hover:bg-red-600 transition-all"
          >
            <Plus size={16} />
          </button>
        </div>
      </div>

      <div>
        <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-1">
          {certForm.kind === 'skill' ? 'Verbal test topics' : 'Checklist Items'}
        </label>
        <p className="text-[10px] text-slate-400 dark:text-slate-500 font-medium mb-2">
          {certForm.kind === 'skill'
            ? 'What the student must explain in person, e.g. “Why we hold out a test set, and what overfitting looks like”.'
            : 'Steps the trainer watches the student do.'}
        </p>
        <div className="space-y-2 mb-3">
          {certForm.checklistItems.map((item, idx) => (
            <div key={idx} className="flex items-center gap-2 p-3 bg-slate-50 dark:bg-slate-700 border border-slate-100 dark:border-slate-600 rounded-xl">
              <div className="flex flex-col gap-0.5 flex-shrink-0">
                <button
                  onClick={() => {
                    if (idx === 0) return;
                    const next = [...certForm.checklistItems];
                    [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                    setCertForm({ ...certForm, checklistItems: next });
                  }}
                  disabled={idx === 0}
                  className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30 transition-colors"
                >
                  <ChevronUp size={11} />
                </button>
                <button
                  onClick={() => {
                    if (idx === certForm.checklistItems.length - 1) return;
                    const next = [...certForm.checklistItems];
                    [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                    setCertForm({ ...certForm, checklistItems: next });
                  }}
                  disabled={idx === certForm.checklistItems.length - 1}
                  className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30 transition-colors"
                >
                  <ChevronDown size={11} />
                </button>
              </div>
              <Check size={12} className="text-green-500 flex-shrink-0" />
              <span className="flex-1 text-sm font-medium text-slate-700 dark:text-slate-300">{item}</span>
              <button
                onClick={() => setCertForm({ ...certForm, checklistItems: certForm.checklistItems.filter((_, i) => i !== idx) })}
                className="p-1 text-slate-400 hover:text-red-600 transition-colors"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            value={certForm.newChecklistItem}
            onChange={(e) => setCertForm({ ...certForm, newChecklistItem: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && certForm.newChecklistItem.trim()) {
                setCertForm({ ...certForm, checklistItems: [...certForm.checklistItems, certForm.newChecklistItem.trim()], newChecklistItem: '' });
              }
            }}
            placeholder={certForm.kind === 'skill' ? 'Add a topic (press Enter)' : 'Add checklist item (press Enter)'}
            className="flex-1 p-3 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-xl outline-none focus:border-teamColor text-sm font-medium dark:text-white transition-all"
          />
          <button
            onClick={() => {
              if (certForm.newChecklistItem.trim()) {
                setCertForm({ ...certForm, checklistItems: [...certForm.checklistItems, certForm.newChecklistItem.trim()], newChecklistItem: '' });
              }
            }}
            className="p-3 bg-slate-900 dark:bg-slate-600 text-white rounded-xl hover:bg-red-600 transition-all"
          >
            <Plus size={16} />
          </button>
        </div>
      </div>
      {certForm.kind === 'skill' && (() => {
        const setQuiz = (quiz: QuizDraft[]) => setCertForm({ ...certForm, quiz });
        const patchQ = (qi: number, patch: Partial<QuizDraft>) =>
          setQuiz(certForm.quiz.map((q, i) => (i === qi ? { ...q, ...patch } : q)));
        return (
          <div>
            <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-1">Quiz</label>
            <p className="text-[10px] text-slate-400 dark:text-slate-500 font-medium mb-3">
              Students must score {QUIZ_PASS_PERCENT}% before they can request the verbal test. 3–8 short questions works well. Mark the correct answer with the circle.
            </p>
            <div className="space-y-3">
              {certForm.quiz.map((q, qi) => (
                <div key={qi} className="p-3 bg-slate-50 dark:bg-slate-700 border border-slate-100 dark:border-slate-600 rounded-2xl space-y-2">
                  <div className="flex items-start gap-2">
                    <span className="text-[10px] font-black text-slate-400 mt-2.5 w-4 flex-shrink-0">{qi + 1}.</span>
                    <input
                      value={q.question}
                      onChange={(e) => patchQ(qi, { question: e.target.value })}
                      placeholder="Question"
                      aria-label={`Question ${qi + 1}`}
                      className="flex-1 min-w-0 p-2.5 bg-white dark:bg-slate-800 border-2 border-slate-100 dark:border-slate-600 rounded-xl outline-none focus:border-teamColor text-sm font-bold dark:text-white transition-all"
                    />
                    <button
                      onClick={() => setQuiz(certForm.quiz.filter((_, i) => i !== qi))}
                      className="p-2 text-slate-400 hover:text-red-600 transition-colors"
                      aria-label={`Remove question ${qi + 1}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                  {q.choices.map((choice, ci) => (
                    <div key={ci} className="flex items-center gap-2 pl-6">
                      <input
                        type="radio"
                        name={`quiz-edit-${qi}`}
                        checked={q.answerIndex === ci}
                        onChange={() => patchQ(qi, { answerIndex: ci })}
                        aria-label={`Mark answer ${ci + 1} correct`}
                        className="accent-green-600 flex-shrink-0"
                      />
                      <input
                        value={choice}
                        onChange={(e) => patchQ(qi, { choices: q.choices.map((c, i) => (i === ci ? e.target.value : c)) })}
                        placeholder={`Answer ${ci + 1}`}
                        className={`flex-1 min-w-0 p-2 bg-white dark:bg-slate-800 border-2 rounded-lg outline-none focus:border-teamColor text-sm font-medium dark:text-white transition-all ${q.answerIndex === ci ? 'border-green-300 dark:border-green-700' : 'border-slate-100 dark:border-slate-600'}`}
                      />
                      {q.choices.length > 2 && (
                        <button
                          onClick={() => patchQ(qi, {
                            choices: q.choices.filter((_, i) => i !== ci),
                            answerIndex: q.answerIndex === ci ? 0 : q.answerIndex > ci ? q.answerIndex - 1 : q.answerIndex,
                          })}
                          className="p-1 text-slate-400 hover:text-red-600 transition-colors"
                          aria-label={`Remove answer ${ci + 1}`}
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>
                  ))}
                  {q.choices.length < QUIZ_MAX_CHOICES && (
                    <button
                      onClick={() => patchQ(qi, { choices: [...q.choices, ''] })}
                      className="ml-6 text-[10px] font-black text-teamColor uppercase tracking-wider hover:underline"
                    >
                      + Answer
                    </button>
                  )}
                </div>
              ))}
            </div>
            {certForm.quiz.length < QUIZ_MAX_QUESTIONS && (
              <button
                onClick={() => setQuiz([...certForm.quiz, blankQuestion()])}
                className="mt-3 w-full py-2.5 border-2 border-dashed border-slate-200 dark:border-slate-600 rounded-xl text-[10px] font-black text-slate-500 dark:text-slate-400 uppercase tracking-wider hover:border-teamColor hover:text-teamColor transition-all flex items-center justify-center gap-1.5"
              >
                <Plus size={12} /> Add question
              </button>
            )}
          </div>
        );
      })()}
    </div>
  );

  return (
    <div className="h-full flex flex-col gap-4 md:gap-6 animate-in fade-in duration-500">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="pb-tabs flex bg-slate-100 dark:bg-slate-700/50 p-1 rounded-xl border border-slate-200 dark:border-slate-600" role="tablist">
          <button
            role="tab"
            aria-selected={activeTab === 'certs'}
            onClick={() => setActiveTab('certs')}
            className={`px-4 py-2 rounded-lg text-[9px] md:text-[10px] font-black uppercase tracking-widest transition-all ${activeTab === 'certs' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300'}`}
          >
            Certifications
          </button>
          {canSeeQueue && (
            <button
              role="tab"
              aria-selected={activeTab === 'queue'}
              onClick={() => setActiveTab('queue')}
              className={`px-4 py-2 rounded-lg text-[9px] md:text-[10px] font-black uppercase tracking-widest transition-all flex items-center gap-1 ${activeTab === 'queue' ? 'bg-amber-500 text-white shadow-sm' : 'text-slate-400 hover:text-amber-600 dark:text-slate-500 dark:hover:text-amber-400'}`}
            >
              Trainer Queue
              {queueRequests.filter(r => r.status === 'pending').length > 0 && (
                <span className="bg-white text-amber-600 px-1.5 rounded-full text-[8px]">
                  {queueRequests.filter(r => r.status === 'pending').length}
                </span>
              )}
            </button>
          )}
        </div>
        {canManageCerts && activeTab === 'certs' && (
          <button
            onClick={() => { resetCertForm(); setShowCreateModal(true); }}
            className="flex items-center gap-2 px-5 py-2.5 bg-teamColor text-white font-black rounded-xl hover:opacity-90 shadow-lg shadow-teamColor/20 transition-all uppercase text-[10px] tracking-wider"
          >
            <Plus size={15} /> New Certification
          </button>
        )}
      </div>

      {error && (
        <div className="p-3 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-700 rounded-xl text-red-600 dark:text-red-400 text-sm font-bold">
          {error}
        </div>
      )}

      {activeTab === 'certs' && (
        <div className="flex-1 flex flex-col lg:flex-row gap-4 min-h-0 overflow-hidden">
          <div className={`${selectedCert ? 'lg:w-80 xl:w-96' : 'w-full'} flex flex-col min-h-0`}>
            {/* My standing doubles as the filter: one tap shows what I can request next. */}
            <div className="flex flex-wrap gap-1.5 mb-3">
              {([
                ['all', 'All'],
                ['available', 'Ready to request'],
                ['progress', 'In progress'],
                ['held', 'Certified'],
                ['locked', 'Locked'],
              ] as [StateFilter, string][]).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setStateFilter(key)}
                  className={`px-3 py-1.5 rounded-xl text-[9px] font-black uppercase tracking-wider border-2 transition-all flex items-center gap-1.5 ${
                    stateFilter === key
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                      : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-100 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-500'
                  }`}
                >
                  {label}
                  <span className={`px-1.5 rounded-full text-[8px] ${stateFilter === key ? 'bg-white/20 dark:bg-slate-900/10' : 'bg-slate-100 dark:bg-slate-700'}`}>
                    {filterCounts[key]}
                  </span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2 mb-3">
              <div className="relative flex-1 min-w-[12rem]">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={certSearch}
                  onChange={(e) => setCertSearch(e.target.value)}
                  placeholder="Search certifications or equipment..."
                  className="w-full pl-9 pr-4 py-2.5 bg-white dark:bg-slate-800 border-2 border-slate-100 dark:border-slate-700 rounded-xl text-sm font-medium outline-none focus:border-red-600 transition-all dark:text-white"
                />
              </div>
              <div className="flex flex-shrink-0 min-h-[2.75rem] bg-slate-100 dark:bg-slate-700/50 p-1 rounded-xl border border-slate-200 dark:border-slate-600" role="group" aria-label="Show tools or skills">
                {([['all', 'All'], ['tool', 'Tools'], ['skill', 'Skills']] as ['all' | CertKind, string][]).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setKindFilter(key)}
                    aria-pressed={kindFilter === key}
                    className={`px-2.5 rounded-lg text-[9px] font-black uppercase tracking-wider transition-all ${kindFilter === key ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex-1 overflow-auto space-y-2 pr-1">
              {loading ? (
                <SkeletonCards label="Loading certifications" />
              ) : filteredCerts.length === 0 ? (
                <div className="py-12 text-center">
                  <ShieldCheck size={40} className="text-slate-200 dark:text-slate-700 mx-auto mb-3" />
                  <p className="text-slate-400 dark:text-slate-500 font-black text-sm uppercase">
                    {certifications.length === 0 ? 'No certifications yet' : 'Nothing matches'}
                  </p>
                  {certifications.length === 0 && canManageCerts && <p className="text-slate-400 dark:text-slate-600 text-xs mt-1">Create one to get started</p>}
                  {certifications.length > 0 && stateFilter !== 'all' && (
                    <button onClick={() => setStateFilter('all')} className="text-xs font-bold text-teamColor mt-2 hover:underline">Show all</button>
                  )}
                </div>
              ) : (
                groupedCerts.map(track => (
                  <div key={track.department ?? '__general'} className="mb-5">
                    <div className="flex items-center gap-2 mb-2 px-1">
                      <div className="w-1 h-4 rounded-full flex-shrink-0" style={{ backgroundColor: track.color }} />
                      <h3 className="text-[10px] font-black uppercase tracking-widest" style={{ color: track.color }}>
                        {track.department ?? 'General'}
                      </h3>
                    </div>
                    {track.levels.map(({ level, info, certs }) => (
                      <div key={level} className="mb-3">
                        <div className="flex items-center gap-2 mb-1.5 px-1">
                          <span className="text-[9px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">
                            Level {level}
                          </span>
                          {info && (
                            <span className="text-[9px] font-bold text-slate-400 dark:text-slate-500" title="Certs you hold in this level, toward its badge">
                              {info.heldCount}/{info.total}
                            </span>
                          )}
                          {info?.earned && (
                            <span className="px-1.5 py-0.5 rounded-full text-[8px] font-black uppercase flex items-center gap-1"
                              style={{ backgroundColor: track.color + '18', color: track.color }}>
                              <Award size={8} /> Badge earned
                            </span>
                          )}
                          <div className="flex-1 h-px bg-slate-100 dark:bg-slate-700" />
                        </div>
                        <div className="space-y-2">
                          {certs.map((cert: any) => {
                            const st = stateOf(cert.id);
                            const meta = STATE_META[st];
                            const kind = kindOf(cert);
                            const missingNames = missingOf(cert.id).map(id => certById.get(id)?.name).filter(Boolean);
                            return (
                              <div
                                key={cert.id}
                                role="button"
                                tabIndex={0}
                                onClick={() => loadCertDetail(cert)}
                                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); loadCertDetail(cert); } }}
                                className={`w-full text-left p-4 rounded-2xl border-2 cursor-pointer transition-all outline-none focus-visible:ring-2 focus-visible:ring-teamColor ${
                                  selectedCert?.id === cert.id
                                    ? 'bg-teamColor/5 border-teamColor/40'
                                    : 'bg-white dark:bg-slate-800 border-slate-100 dark:border-slate-700 hover:border-teamColor/30'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-start gap-3 min-w-0">
                                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 ${meta.tile}`}>
                                      {stateIcon(st, 16, kind)}
                                    </div>
                                    <div className="min-w-0">
                                      <p className={`font-black text-xs uppercase tracking-tight truncate ${st === 'locked' ? 'text-slate-500 dark:text-slate-400' : 'text-slate-900 dark:text-white'}`}>{cert.name}</p>
                                      {kind === 'tool' && cert.equipment ? (
                                        <p className="text-[10px] text-slate-500 dark:text-slate-400 font-medium mt-0.5 truncate">{cert.equipment}</p>
                                      ) : kind === 'skill' && cert.description ? (
                                        <p className="text-[10px] text-slate-500 dark:text-slate-400 font-medium mt-0.5 truncate">{cert.description}</p>
                                      ) : null}
                                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5">
                                        <span className={`px-1.5 py-0.5 rounded-md text-[8px] font-black uppercase tracking-wide ${meta.chip}`}>{stateLabel(st, kind, quizDue(cert.id))}</span>
                                        {kind === 'skill' && (
                                          <span className="px-1.5 py-0.5 rounded-md text-[8px] font-black uppercase tracking-wide bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300 flex items-center gap-1">
                                            <Lightbulb size={8} /> Skill
                                          </span>
                                        )}
                                        {st === 'locked' && missingNames.length > 0 && (
                                          <span className="text-[9px] text-slate-500 dark:text-slate-400 font-bold truncate max-w-full">
                                            Needs {missingNames.join(', ')}
                                          </span>
                                        )}
                                        {st !== 'locked' && (
                                          <>
                                            <span className="text-[9px] text-slate-400 dark:text-slate-500 font-bold flex items-center gap-1">
                                              <Users size={9} /> {cert.certifiedCount ?? 0}
                                            </span>
                                            {kind === 'tool' && (
                                              <span className="text-[9px] text-amber-600 dark:text-amber-400 font-bold flex items-center gap-1" title="People who can train you">
                                                <User size={9} /> {cert.trainerCount ?? 0} trainers
                                              </span>
                                            )}
                                          </>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                  {st === 'available' && currentUser ? (
                                    <button
                                      // A skill request usually carries a link to the work, so
                                      // open the detail (where that goes) rather than firing blind.
                                      onClick={(e) => { e.stopPropagation(); if (kind === 'skill') loadCertDetail(cert); else handleRequestCert(cert.id); }}
                                      className={`flex-shrink-0 px-3 py-1.5 text-white font-black text-[9px] rounded-xl hover:opacity-90 transition-all uppercase tracking-wider ${kind === 'skill' && quizDue(cert.id) ? 'bg-violet-600' : 'bg-teamColor'}`}
                                    >
                                      {kind === 'skill' && quizDue(cert.id) ? 'Take quiz' : 'Request'}
                                    </button>
                                  ) : (
                                    <ChevronRight size={14} className="text-slate-300 dark:text-slate-600 flex-shrink-0 mt-1" />
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                ))
              )}

              {!loading && certifications.length > 0 && (
                <div className="space-y-3 pt-2 pb-4">
                  <p className="text-[10px] text-slate-400 dark:text-slate-500 font-medium flex items-start gap-1.5 px-1">
                    <Award size={11} className="flex-shrink-0 mt-px" />
                    <span>Level badges are automatic: hold every cert in a department’s level and the badge is yours. Coaches can also award other badges by hand.</span>
                  </p>
                  {myRequests.some(r => ['completed', 'rejected'].includes(r.status)) && (
                    <div className="bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-100 dark:border-slate-700">
                      <button
                        onClick={() => setShowHistory(v => !v)}
                        className="w-full flex items-center justify-between px-4 py-3 text-[9px] font-black text-slate-500 dark:text-slate-400 uppercase tracking-widest"
                      >
                        My request history ({myRequests.filter(r => ['completed', 'rejected'].includes(r.status)).length})
                        {showHistory ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                      </button>
                      {showHistory && (
                        <div className="px-3 pb-3 space-y-2">
                          {myRequests.filter(r => ['completed', 'rejected'].includes(r.status)).map((req: any) => (
                            <div key={req.id} className="flex items-center justify-between gap-3 p-3 bg-white dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700">
                              <div className="min-w-0">
                                <p className="font-black text-[10px] text-slate-700 dark:text-slate-300 uppercase tracking-tight truncate">{req.certification?.name}</p>
                                {req.notes && <p className="text-[9px] text-slate-500 dark:text-slate-400 mt-0.5">{req.notes}</p>}
                              </div>
                              {statusBadge(req.status)}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {selectedCert && (() => {
            const st = stateOf(selectedCert.id);
            const meta = STATE_META[st];
            const kind = kindOf(selectedCert);
            const missing = new Set(missingOf(selectedCert.id));
            const prereqs = ((selectedCert.prerequisiteIds ?? []) as number[]).map(id => certById.get(id)).filter(Boolean);
            const dependents = certifications.filter(c => (c.prerequisiteIds ?? []).includes(selectedCert.id));
            const activeReq = activeRequestFor(selectedCert.id);
            const hasQuiz = kind === 'skill' && (selectedCert.quiz?.length ?? 0) > 0;
            const quizNext = quizDue(selectedCert.id);
            const canGrantHere = kind === 'skill'
              ? canSignOffSkill(myRoles, myDepts, selectedCert.department ?? null)
              : !!(isCoach || isTrainer);
            // The skill path, so a student can see where they are in it.
            const held = st === 'held';
            const skillSteps = kind === 'skill' ? [
              ...(prereqs.length > 0 ? [{ label: 'Prerequisites', done: held || st !== 'locked' }] : []),
              ...(hasQuiz ? [{ label: 'Quiz', done: held || (st !== 'locked' && !quizNext) }] : []),
              { label: 'Verbal test', done: held },
            ] : [];
            const hasLearn = !!(selectedCert.description || selectedCert.safetyGuide || selectedCert.links?.length);
            const sectionHead = (icon: React.ReactNode, title: string, hint?: string) => (
              <div className="mb-3">
                <p className="text-[10px] font-black text-slate-900 dark:text-white uppercase tracking-widest flex items-center gap-1.5">{icon} {title}</p>
                {hint && <p className="text-[10px] text-slate-400 dark:text-slate-500 font-medium mt-0.5">{hint}</p>}
              </div>
            );
            const certLink = (c: any, met?: boolean) => (
              <button
                key={c.id}
                onClick={() => loadCertDetail(c)}
                className="w-full flex items-center gap-3 p-3 bg-slate-50 dark:bg-slate-700/60 rounded-xl border border-slate-100 dark:border-slate-600 hover:border-teamColor/40 text-left transition-all"
              >
                {met !== undefined && (
                  <div className={`w-6 h-6 rounded-lg flex items-center justify-center flex-shrink-0 ${met ? STATE_META.held.tile : STATE_META.locked.tile}`}>
                    {met ? <Check size={12} /> : <Lock size={11} />}
                  </div>
                )}
                <span className="flex-1 min-w-0">
                  <span className="block text-xs font-black text-slate-800 dark:text-slate-200 uppercase tracking-tight truncate">{c.name}</span>
                  <span className="block text-[9px] font-bold text-slate-400 dark:text-slate-500">{c.department ?? 'General'} · Level {c.level}</span>
                </span>
                <ChevronRight size={13} className="text-slate-300 dark:text-slate-600 flex-shrink-0" />
              </button>
            );
            return (
            <div className="flex-1 bg-white dark:bg-slate-800 rounded-2xl border-2 border-slate-100 dark:border-slate-700 overflow-auto p-6 space-y-6 min-h-0">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-4 min-w-0">
                  <div className={`w-12 h-12 rounded-2xl flex items-center justify-center flex-shrink-0 ${meta.tile}`}>
                    {stateIcon(st, 22, kind)}
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-xl font-black text-slate-900 dark:text-white uppercase tracking-tight">{selectedCert.name}</h2>
                    {kind === 'tool' && selectedCert.equipment && (
                      <p className="text-sm text-slate-500 dark:text-slate-400 font-medium mt-0.5">{selectedCert.equipment}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-2 mt-2">
                      <span className={`px-2 py-0.5 rounded-lg text-[9px] font-black uppercase tracking-tighter flex items-center gap-1 ${kind === 'skill' ? 'bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'}`}>
                        {kind === 'skill' ? <><Lightbulb size={9} /> Skill</> : <><Wrench size={9} /> Tool</>}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg text-[9px] font-black uppercase tracking-tighter border"
                        style={{
                          backgroundColor: deptColor(selectedCert.department ?? null) + '18',
                          color: deptColor(selectedCert.department ?? null),
                          borderColor: deptColor(selectedCert.department ?? null) + '50',
                        }}>
                        {selectedCert.department ?? 'General'}
                      </span>
                      <span className="px-2 py-0.5 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-lg text-[9px] font-black uppercase tracking-tighter">
                        Level {selectedCert.level ?? 1}
                      </span>
                      <span className={`px-2 py-0.5 rounded-lg text-[9px] font-black uppercase tracking-tighter ${meta.chip}`}>{stateLabel(st, kind, quizDue(selectedCert.id))}</span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  {canManageCerts && canEditCert(selectedCert) && (
                    <>
                      <button
                        onClick={() => openEditModal(selectedCert)}
                        className="p-2 bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400 rounded-xl hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30 transition-all"
                        title="Edit"
                      >
                        <Edit3 size={15} />
                      </button>
                      {canDeleteCerts && <button
                        onClick={() => handleDeleteCert(selectedCert.id)}
                        className="p-2 bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400 rounded-xl hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30 transition-all"
                        title="Delete"
                      >
                        <Trash2 size={15} />
                      </button>}
                    </>
                  )}
                  <button onClick={() => setSelectedCert(null)} className="p-2 bg-slate-100 dark:bg-slate-700 rounded-xl hover:text-red-600 transition-all dark:text-slate-400">
                    <X size={15} />
                  </button>
                </div>
              </div>

              {kind === 'skill' && (
                <ol className="flex items-center gap-1.5" aria-label="Steps to earn this skill">
                  {skillSteps.map((step, i) => (
                    <li key={step.label} className="flex items-center gap-1.5 flex-1 min-w-0">
                      <span className={`w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 text-[9px] font-black ${step.done ? 'bg-green-500 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400'}`}>
                        {step.done ? <Check size={11} /> : i + 1}
                      </span>
                      <span className={`text-[10px] font-black uppercase tracking-wider truncate ${step.done ? 'text-green-700 dark:text-green-400' : 'text-slate-500 dark:text-slate-400'}`}>{step.label}</span>
                      {i < skillSteps.length - 1 && <span className="flex-1 h-px bg-slate-200 dark:bg-slate-700 min-w-[8px]" />}
                    </li>
                  ))}
                </ol>
              )}

              {/* Your status and the one thing to do next. */}
              {st === 'held' && (
                <div className="flex items-center gap-2 px-4 py-3 bg-green-50 dark:bg-green-900/30 border border-green-200 dark:border-green-700 rounded-2xl">
                  <Check size={14} className="text-green-600 flex-shrink-0" />
                  <span className="text-sm font-black text-green-700 dark:text-green-300">You’re certified for this.</span>
                </div>
              )}
              {st === 'in_training' && (
                <div className="flex items-start gap-2 px-4 py-3 bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-700 rounded-2xl">
                  <ClipboardList size={14} className="text-blue-600 flex-shrink-0 mt-0.5" />
                  <span className="text-sm font-bold text-blue-800 dark:text-blue-200">
                    {kind === 'skill'
                      ? <>Verbal test{activeReq?.trainerId ? ` with ${getUserName(activeReq.trainerId)}` : ''}. Be ready to explain the topics below in your own words.</>
                      : <>In training{activeReq?.trainerId ? ` with ${getUserName(activeReq.trainerId)}` : ''}. They’ll sign off the checklist below with you.</>}
                  </span>
                </div>
              )}
              {st === 'requested' && (
                <div className="flex items-start gap-2 px-4 py-3 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-700 rounded-2xl">
                  <Clock size={14} className="text-amber-600 flex-shrink-0 mt-0.5" />
                  <span className="text-sm font-bold text-amber-800 dark:text-amber-200">
                    {kind === 'skill'
                      ? 'Requested. A Coach, Captain, or Department Head will pick it up and set a time for your verbal test.'
                      : 'Requested. A trainer will claim it from their queue; read the Learn section while you wait.'}
                  </span>
                </div>
              )}
              {st === 'available' && currentUser && kind === 'skill' && quizNext && (
                <div className="p-4 bg-violet-50 dark:bg-violet-900/20 border border-violet-200 dark:border-violet-700 rounded-2xl">
                  <p className="text-sm font-bold text-violet-900 dark:text-violet-100 mb-3">
                    Next: a {selectedCert.quiz.length}-question quiz. Score {QUIZ_PASS_PERCENT}% or more to unlock the verbal test.
                  </p>
                  <button
                    onClick={() => openQuiz(selectedCert)}
                    className="w-full py-3 bg-violet-600 text-white font-black rounded-2xl hover:bg-violet-700 transition-all uppercase tracking-widest text-xs flex items-center justify-center gap-2"
                  >
                    <ListChecks size={14} /> Take the quiz
                  </button>
                </div>
              )}
              {st === 'available' && currentUser && !(kind === 'skill' && quizNext) && (
                <div className="space-y-2">
                  {kind === 'skill' && hasQuiz && (
                    <p className="text-xs font-bold text-green-700 dark:text-green-400 flex items-center gap-1.5"><Check size={12} /> Quiz passed</p>
                  )}
                  {kind === 'skill' && (
                    <div>
                      <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-1.5" htmlFor="cert-evidence">
                        Anything to show? (optional)
                      </label>
                      <textarea
                        id="cert-evidence"
                        value={evidenceDraft}
                        onChange={(e) => setEvidenceDraft(e.target.value.slice(0, MAX_EVIDENCE_LENGTH))}
                        rows={2}
                        placeholder="Link to your notebook, repo, model or write-up, or a short note"
                        className="w-full p-3 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-xl outline-none focus:border-teamColor text-sm font-medium dark:text-white resize-none transition-all"
                      />
                    </div>
                  )}
                  <button
                    onClick={async () => { await handleRequestCert(selectedCert.id, kind === 'skill' ? evidenceDraft : undefined); await loadCertDetail(selectedCert); }}
                    className="w-full py-3 bg-teamColor text-white font-black rounded-2xl hover:opacity-90 shadow-lg shadow-teamColor/20 transition-all uppercase tracking-widest text-xs flex items-center justify-center gap-2"
                  >
                    {kind === 'skill' ? <><MessageSquare size={14} /> Request verbal test</> : <><ClipboardList size={14} /> Request training</>}
                  </button>
                </div>
              )}
              {activeReq?.evidence && <EvidenceView evidence={activeReq.evidence} />}
              {st === 'locked' && (
                <div className="p-4 bg-slate-50 dark:bg-slate-700/50 border border-slate-200 dark:border-slate-600 rounded-2xl">
                  <p className="text-sm font-black text-slate-700 dark:text-slate-200 flex items-center gap-2 mb-3">
                    <Lock size={14} className="text-slate-500" /> Needs first
                    <span className="text-[10px] font-bold text-slate-400 dark:text-slate-500">
                      {prereqs.length - missing.size} of {prereqs.length} done
                    </span>
                  </p>
                  <div className="space-y-2">
                    {prereqs.map((p: any) => certLink(p, !missing.has(p.id)))}
                  </div>
                </div>
              )}

              <div>
                {sectionHead(<BookOpen size={12} className="text-teamColor" />, 'Learn',
                  kind === 'skill' ? 'How to build this skill, and where to practise.' : 'Read this before your training session.')}
                {!hasLearn && <p className="text-sm text-slate-400 dark:text-slate-500 font-medium">No learning material yet. Ask a trainer.</p>}
                <div className="space-y-4">
                  {selectedCert.description && (
                    <p className="text-sm text-slate-700 dark:text-slate-300 font-medium leading-relaxed">{selectedCert.description}</p>
                  )}
                  {selectedCert.safetyGuide && (kind === 'skill' ? (
                    <div className="p-4 bg-slate-50 dark:bg-slate-700/50 border border-slate-200 dark:border-slate-600 rounded-2xl">
                      <p className="text-[9px] font-black text-slate-500 dark:text-slate-400 uppercase tracking-widest mb-2 flex items-center gap-1.5">
                        <BookOpen size={11} /> Guide
                      </p>
                      <div className="text-sm text-slate-800 dark:text-slate-200 font-medium leading-relaxed space-y-0.5">{renderMarkdown(selectedCert.safetyGuide, 'slate')}</div>
                    </div>
                  ) : (
                    <div className="p-4 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-2xl">
                      <p className="text-[9px] font-black text-amber-700 dark:text-amber-400 uppercase tracking-widest mb-2 flex items-center gap-1.5">
                        <AlertTriangle size={11} /> Safety Guide
                      </p>
                      <div className="text-sm text-amber-900 dark:text-amber-200 font-medium leading-relaxed space-y-0.5">{renderMarkdown(selectedCert.safetyGuide)}</div>
                    </div>
                  ))}
                  {selectedCert.links?.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {selectedCert.links.map((link: any) => (
                        <ProjectLinkChip key={link.id} link={link} />
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div>
                {sectionHead(kind === 'skill' ? <MessageSquare size={12} className="text-teamColor" /> : <ClipboardList size={12} className="text-teamColor" />,
                  kind === 'skill' ? 'Verbal test' : 'Check',
                  kind === 'skill' ? 'Topics you’ll be asked to explain in person to a Coach, Captain, or Department Head.' : 'What your trainer will watch you do before signing you off.')}
                {selectedCert.checklistItems?.length > 0 ? (
                  <div className="space-y-2">
                    {selectedCert.checklistItems.map((item: string, idx: number) => (
                      <div key={idx} className="flex items-center gap-3 p-3 bg-slate-50 dark:bg-slate-700 rounded-xl border border-slate-100 dark:border-slate-600">
                        <div className="w-5 h-5 rounded-full border-2 border-slate-300 dark:border-slate-500 flex items-center justify-center flex-shrink-0">
                          <span className="text-[8px] font-black text-slate-400">{idx + 1}</span>
                        </div>
                        <span className="text-sm font-medium text-slate-700 dark:text-slate-300">{item}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-slate-400 dark:text-slate-500 font-medium">
                    {kind === 'skill' ? 'No set topics. The tester will ask about the guide above.' : 'No checklist. The trainer signs you off directly.'}
                  </p>
                )}
              </div>

              {prereqs.length > 0 && st !== 'locked' && (
                <div>
                  {sectionHead(<GitBranch size={12} className="text-teamColor" />, 'Needs first', 'Hold all of these before you can request this one.')}
                  <div className="space-y-2">
                    {prereqs.map((p: any) => certLink(p, !missing.has(p.id)))}
                  </div>
                </div>
              )}

              <div>
                {sectionHead(<Wrench size={12} className="text-teamColor" />, 'Unlocks')}
                {!(kind === 'tool' && selectedCert.equipment) && unlockTasks.length === 0 && dependents.length === 0 && !detailLoading && (
                  <p className="text-sm text-slate-400 dark:text-slate-500 font-medium">Nothing linked to this yet.</p>
                )}
                <div className="space-y-3">
                  {kind === 'tool' && selectedCert.equipment && (
                    <p className="text-sm text-slate-700 dark:text-slate-300 font-medium">
                      <span className="font-black">Cleared to use:</span> {selectedCert.equipment}
                    </p>
                  )}
                  {unlockTasks.length > 0 && (
                    <div>
                      <p className="text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-1.5">Open tasks that need it ({unlockTasks.length})</p>
                      <div className="flex flex-wrap gap-1.5">
                        {unlockTasks.map(t => (
                          <span key={t.id} className="px-2 py-1 bg-slate-50 dark:bg-slate-700 border border-slate-100 dark:border-slate-600 rounded-lg text-[10px] font-bold text-slate-600 dark:text-slate-300">
                            {t.title}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {dependents.length > 0 && (
                    <div>
                      <p className="text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-1.5">Leads to</p>
                      <div className="space-y-2">{dependents.map((c: any) => certLink(c))}</div>
                    </div>
                  )}
                </div>
              </div>

              {detailLoading ? (
                <SkeletonList rows={3} label="Loading certification details" />
              ) : (
                <>
                  <div>
                    {kind === 'skill' ? (() => {
                      const signers = skillSigners(selectedCert.department ?? null);
                      return (
                        <>
                          {sectionHead(<MessageSquare size={12} className="text-amber-500" />, `Who gives the verbal test (${signers.length})`,
                            `Any Coach or Team Captain, or a ${selectedCert.department ?? 'General'} Department Head.`)}
                          <div className="flex flex-wrap gap-2">
                            {signers.map((u: any) => (
                              <div key={u.id} className="flex items-center gap-2 px-3 py-1.5 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-700 rounded-xl">
                                <div className="w-6 h-6 rounded-lg bg-amber-500 text-white flex items-center justify-center text-[9px] font-black">{u.name?.[0]}</div>
                                <span className="text-[10px] font-bold text-amber-800 dark:text-amber-300 uppercase">{u.name}</span>
                              </div>
                            ))}
                          </div>
                        </>
                      );
                    })() : <>
                    {sectionHead(<ShieldCheck size={12} className="text-amber-500" />, `Who can train you (${certTrainers.length})`)}
                    {certTrainers.length === 0 ? (
                      <p className="text-sm text-slate-400 dark:text-slate-500 font-medium">No trainers set up for {selectedCert.department ?? 'General'} Level {selectedCert.level ?? 1} yet. Ask a coach.</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {certTrainers.map((u: any) => (
                          <div key={u.id} className="flex items-center gap-2 px-3 py-1.5 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-700 rounded-xl">
                            <div className="w-6 h-6 rounded-lg bg-amber-500 text-white flex items-center justify-center text-[9px] font-black">{u.name?.[0]}</div>
                            <span className="text-[10px] font-bold text-amber-800 dark:text-amber-300 uppercase">{u.name}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    </>}
                  </div>

                  <div>
                    {sectionHead(<Users size={12} className="text-green-600" />, `Certified members (${certifiedUsers.length})`)}
                    {certifiedUsers.length === 0 ? (
                      <p className="text-sm text-slate-400 dark:text-slate-500 font-medium">No certified members yet.</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {certifiedUsers.map((u: any) => (
                          <div key={u.id} className="flex items-center gap-2 px-3 py-1.5 bg-green-50 dark:bg-green-900/30 border border-green-200 dark:border-green-700 rounded-xl">
                            <div className="w-6 h-6 rounded-lg bg-green-600 text-white flex items-center justify-center text-[9px] font-black">{u.name?.[0]}</div>
                            <span className="text-[10px] font-bold text-green-800 dark:text-green-300 uppercase">{u.name}</span>
                            {(isCoachOrCaptain || (isTrainer && certTrainers.some(t => t.id === parseInt(currentUser?.id || '0')))) && (
                              <button
                                onClick={() => handleRevokeUser(u.id)}
                                className="p-0.5 text-green-400 hover:text-red-600 transition-colors"
                                title="Revoke"
                              >
                                <X size={11} />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {canGrantHere && (
                    <div className="pt-4 border-t border-slate-100 dark:border-slate-700">
                      <p className="text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-1">Grant Certification</p>
                      <p className="text-[10px] text-slate-400 dark:text-slate-500 font-medium mb-3 flex items-center gap-1">
                        <Info size={10} />
                        {kind === 'skill'
                          ? 'Members must meet the prerequisites and pass the quiz. Coaches can override.'
                          : 'Trainers can only grant to members who meet the prerequisites. Coaches can override.'}
                      </p>
                      {grantError && <p className="text-red-600 text-xs font-bold mb-2">{grantError}</p>}
                      <div className="flex gap-2">
                        <select
                          value={grantUserId}
                          onChange={(e) => setGrantUserId(e.target.value)}
                          className="flex-1 min-w-0 p-3 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-xl text-sm font-medium outline-none focus:border-teamColor transition-all dark:text-white"
                        >
                          <option value="">Select user...</option>
                          {allUsers
                            .filter(u => !u.archived && !certifiedUsers.some(cu => cu.id === u.id))
                            .map(u => <option key={u.id} value={u.id}>{u.name} (@{u.username})</option>)
                          }
                        </select>
                        <button
                          onClick={handleGrantUser}
                          disabled={!grantUserId || grantLoading}
                          className="px-4 py-3 bg-green-600 text-white font-black text-xs rounded-xl hover:bg-green-700 transition-all disabled:opacity-50 flex items-center gap-1.5 uppercase"
                        >
                          <Check size={14} /> Grant
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
            );
          })()}
        </div>
      )}

      {activeTab === 'queue' && canSeeQueue && (
        <div className="flex-1 overflow-auto space-y-4">
          <div className="flex items-center gap-3 mb-2">
            <div className="flex items-center gap-2">
              <span className="px-3 py-1 bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-400 text-[10px] font-black rounded-full uppercase">
                {queueRequests.filter(r => r.status === 'pending').length} Pending
              </span>
              <span className="px-3 py-1 bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-400 text-[10px] font-black rounded-full uppercase">
                {queueRequests.filter(r => r.status === 'in_progress').length} In Progress
              </span>
            </div>
            <button onClick={loadQueue} className="ml-auto px-3 py-1.5 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl text-[10px] font-black uppercase hover:bg-slate-200 dark:hover:bg-slate-600 transition-all">
              Refresh
            </button>
          </div>

          {queueRequests.length === 0 ? (
            <div className="py-16 text-center bg-white dark:bg-slate-800 rounded-2xl border-2 border-slate-100 dark:border-slate-700">
              <Check size={40} className="text-slate-200 dark:text-slate-700 mx-auto mb-3" />
              <p className="text-slate-400 dark:text-slate-500 font-black text-sm uppercase">Queue is clear</p>
              <p className="text-slate-400 dark:text-slate-600 text-xs mt-1">No pending certification requests.</p>
            </div>
          ) : (
            <>
              {(() => {
                const pendingReqs = queueRequests.filter(r => r.status === 'pending');
                const inProgressReqs = queueRequests.filter(r => r.status === 'in_progress');
                const renderCard = (req: any) => {
                  const claimedByOther = req.status === 'in_progress' &&
                    req.trainerId &&
                    req.trainerId !== parseInt(currentUser?.id || '0') &&
                    !isCoachOrCaptain;
                  return (
                  <div key={req.id} className={`rounded-2xl border-2 p-5 transition-all ${claimedByOther ? 'bg-slate-50 dark:bg-slate-800/50 border-slate-100 dark:border-slate-700/50 opacity-60' : 'bg-white dark:bg-slate-800 border-slate-100 dark:border-slate-700'}`}>
                    <div className="flex items-start justify-between gap-4 mb-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${req.status === 'pending' ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400' : 'bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400'}`}>
                          <ClipboardList size={16} />
                        </div>
                        <div className="min-w-0">
                          <p className="font-black text-sm text-slate-900 dark:text-white uppercase tracking-tight">{req.certification?.name}</p>
                          <div className="flex items-center gap-1.5 mt-1">
                            <span className="px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-tighter border"
                              style={{
                                backgroundColor: deptColor(req.certification?.department ?? null) + '18',
                                color: deptColor(req.certification?.department ?? null),
                                borderColor: deptColor(req.certification?.department ?? null) + '50',
                              }}>
                              {req.certification?.department ?? 'General'}
                            </span>
                            <span className="px-1.5 py-0.5 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded text-[8px] font-black uppercase tracking-tighter">
                              Lvl {req.certification?.level ?? 1}
                            </span>
                            {kindOf(req.certification) === 'skill' && (
                              <span className="px-1.5 py-0.5 bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300 rounded text-[8px] font-black uppercase tracking-tighter flex items-center gap-0.5">
                                <MessageSquare size={8} /> Verbal test
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400 font-medium mt-0.5">
                            Requester: {getUserName(req.userId)} • {fmtDate(req.requestedAt, { month: 'short', day: 'numeric', year: 'numeric' })}
                          </p>
                          {req.trainerId && (
                            <p className="text-[10px] text-blue-600 dark:text-blue-400 font-bold mt-0.5">
                              Claimed by: {getUserName(req.trainerId)}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        {statusBadge(req.status)}
                        {req.status === 'pending' && (
                          <button
                            onClick={() => handleClaimRequest(req.id)}
                            className="px-3 py-1.5 bg-blue-600 text-white font-black text-[9px] rounded-xl hover:bg-blue-700 transition-all uppercase tracking-wider"
                          >
                            Claim
                          </button>
                        )}
                        {req.status === 'in_progress' && (req.trainerId === parseInt(currentUser?.id || '0') || isCoachOrCaptain) && (
                          <button
                            onClick={() => openRequestDetail(req)}
                            className="px-3 py-1.5 bg-slate-900 dark:bg-slate-600 text-white font-black text-[9px] rounded-xl hover:bg-red-600 transition-all uppercase tracking-wider"
                          >
                            Process
                          </button>
                        )}
                      </div>
                    </div>
                    {req.evidence && <div className="mt-2"><EvidenceView evidence={req.evidence} /></div>}
                    {req.certification?.checklistItems?.length > 0 && req.status === 'in_progress' && (
                      <div className="mt-2 pt-3 border-t border-slate-100 dark:border-slate-700">
                        <div className="flex gap-1.5 flex-wrap">
                          {(req.checklistProgress || []).map((p: any, idx: number) => (
                            <div key={idx} className={`px-2 py-0.5 rounded-lg text-[8px] font-black ${p.completed ? 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-400' : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400'}`}>
                              {idx + 1}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                  );
                };
                return (
                  <>
                    {pendingReqs.length > 0 && (
                      <div className="space-y-3">
                        <h4 className="text-[10px] font-black text-amber-700 dark:text-amber-400 uppercase tracking-widest flex items-center gap-2">
                          <Clock size={12} /> Pending Requests ({pendingReqs.length})
                        </h4>
                        {pendingReqs.map(renderCard)}
                      </div>
                    )}
                    {inProgressReqs.length > 0 && (
                      <div className="space-y-3 mt-4">
                        <h4 className="text-[10px] font-black text-blue-700 dark:text-blue-400 uppercase tracking-widest flex items-center gap-2">
                          <ClipboardList size={12} /> In Progress ({inProgressReqs.length})
                        </h4>
                        {inProgressReqs.map(renderCard)}
                      </div>
                    )}
                  </>
                );
              })()}
            </>
          )}
        </div>
      )}

      {(showCreateModal || showEditModal) && (
        <Modal onClose={closeCertForm} z={200} label={showCreateModal ? 'New certification' : 'Edit certification'}>
          <div className="bg-white dark:bg-slate-800 rounded-3xl w-full max-w-xl shadow-2xl border-t-8 border-teamColor max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between p-6 border-b border-slate-100 dark:border-slate-700">
              <div>
                <h2 className="text-xl font-black text-slate-900 dark:text-white uppercase tracking-tight">
                  {showCreateModal ? 'New Certification' : 'Edit Certification'}
                </h2>
                <p className="text-[10px] text-teamColor font-bold uppercase tracking-widest mt-0.5">
                  {certForm.kind === 'skill' ? 'A skill students build over time' : 'Equipment sign-off'}
                </p>
              </div>
              <button
                onClick={closeCertForm}
                className="p-2 bg-slate-100 dark:bg-slate-700 rounded-xl hover:text-red-600 transition-all dark:text-slate-400"
              >
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6">
              {renderCertFormFields()}
            </div>
            <div className="p-6 border-t border-slate-100 dark:border-slate-700 flex gap-3">
              <button
                onClick={closeCertForm}
                className="flex-1 py-3 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-black rounded-2xl hover:bg-slate-200 dark:hover:bg-slate-600 transition-all uppercase tracking-widest text-xs"
              >
                Cancel
              </button>
              <button
                onClick={showCreateModal ? handleCreateCert : handleEditCert}
                disabled={!certForm.name.trim()}
                className="flex-1 py-3 bg-teamColor text-white font-black rounded-2xl hover:opacity-90 shadow-lg shadow-teamColor/20 transition-all uppercase tracking-widest text-xs disabled:opacity-50"
              >
                {showCreateModal ? 'Create Certification' : 'Save Changes'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {quizCert && (
        <Modal onClose={closeQuiz} z={200} labelledBy="quiz-title">
          <div className="bg-white dark:bg-slate-800 rounded-3xl w-full max-w-xl shadow-2xl border-t-8 border-violet-600 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between p-6 border-b border-slate-100 dark:border-slate-700">
              <div className="min-w-0">
                <h2 id="quiz-title" className="text-lg font-black text-slate-900 dark:text-white uppercase tracking-tight truncate">{quizCert.name} quiz</h2>
                <p className="text-[10px] text-violet-600 dark:text-violet-400 font-bold uppercase tracking-widest mt-0.5">
                  {quizCert.quiz.length} questions · pass mark {QUIZ_PASS_PERCENT}%
                </p>
              </div>
              <button onClick={closeQuiz} className="p-2 bg-slate-100 dark:bg-slate-700 rounded-xl hover:text-red-600 transition-all dark:text-slate-400" aria-label="Close quiz">
                <X size={18} />
              </button>
            </div>

            {quizResult ? (
              <div className="flex-1 overflow-y-auto p-6 space-y-4 text-center">
                <div className={`w-16 h-16 mx-auto rounded-2xl flex items-center justify-center ${quizResult.passed ? 'bg-green-100 dark:bg-green-900/40 text-green-600' : 'bg-amber-100 dark:bg-amber-900/40 text-amber-600'}`}>
                  {quizResult.passed ? <Check size={30} /> : <Clock size={28} />}
                </div>
                <p className="text-3xl font-black text-slate-900 dark:text-white">{quizResult.score}/{quizResult.total}</p>
                {quizResult.passed ? (
                  <p className="text-sm font-bold text-green-700 dark:text-green-400">Passed. You can now request your verbal test.</p>
                ) : (
                  <>
                    <p className="text-sm font-bold text-amber-700 dark:text-amber-400">
                      Not quite. You missed question{quizResult.missed.length === 1 ? '' : 's'} {quizResult.missed.map(i => i + 1).join(', ')}.
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                      Re-read the guide, then try again{quizResult.retryAt ? ` after ${new Date(quizResult.retryAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}.
                    </p>
                  </>
                )}
                <button
                  onClick={() => setQuizCert(null)}
                  className="w-full py-3 bg-slate-900 dark:bg-slate-600 text-white font-black rounded-2xl hover:opacity-90 transition-all uppercase tracking-widest text-xs"
                >
                  {quizResult.passed ? 'Continue' : 'Back to the guide'}
                </button>
              </div>
            ) : (
              <>
                <div className="flex-1 overflow-y-auto p-6 space-y-5">
                  {quizCert.quiz.map((q: any, qi: number) => (
                    <fieldset key={qi}>
                      <legend className="text-sm font-black text-slate-900 dark:text-white mb-2">{qi + 1}. {q.question}</legend>
                      <div className="space-y-1.5">
                        {q.choices.map((choice: string, ci: number) => {
                          const picked = quizAnswers[qi] === ci;
                          return (
                            <label key={ci} className={`flex items-center gap-3 p-3 rounded-xl border-2 cursor-pointer transition-all ${picked ? 'border-violet-500 bg-violet-50 dark:bg-violet-900/30' : 'border-slate-100 dark:border-slate-600 hover:border-violet-300'}`}>
                              <input
                                type="radio"
                                name={`quiz-q${qi}`}
                                checked={picked}
                                onChange={() => setQuizAnswers(prev => prev.map((a, i) => (i === qi ? ci : a)))}
                                className="accent-violet-600"
                              />
                              <span className="text-sm font-medium text-slate-700 dark:text-slate-200">{choice}</span>
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>
                  ))}
                </div>
                <div className="p-6 border-t border-slate-100 dark:border-slate-700 space-y-2">
                  {quizError && <p className="text-xs font-bold text-red-600 text-center">{quizError}</p>}
                  <button
                    onClick={submitQuiz}
                    disabled={quizSubmitting || quizAnswers.some(a => a === null)}
                    className="w-full py-3 bg-violet-600 text-white font-black rounded-2xl hover:bg-violet-700 transition-all uppercase tracking-widest text-xs disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {quizSubmitting ? 'Checking…' : 'Submit answers'}
                  </button>
                  {quizAnswers.some(a => a === null) && (
                    <p className="text-[10px] text-slate-400 font-bold text-center">
                      {quizAnswers.filter(a => a !== null).length}/{quizAnswers.length} answered
                    </p>
                  )}
                </div>
              </>
            )}
          </div>
        </Modal>
      )}

      {requestDetail && (
        <Modal onClose={closeRequestDetail} z={200} label="Review request">
          <div className="bg-white dark:bg-slate-800 rounded-3xl w-full max-w-xl shadow-2xl border-t-8 border-amber-500 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between p-6 border-b border-slate-100 dark:border-slate-700">
              <div>
                <h2 className="text-lg font-black text-slate-900 dark:text-white uppercase tracking-tight">{requestDetail.certification?.name}</h2>
                <p className="text-[10px] text-amber-600 font-bold uppercase tracking-widest mt-0.5">
                  {kindOf(requestDetail.certification) === 'skill' ? 'Verbal test · ' : 'Requester: '}{getUserName(requestDetail.userId)}
                </p>
              </div>
              <button onClick={closeRequestDetail} aria-label="Close" className="p-2 bg-slate-100 dark:bg-slate-700 rounded-xl hover:text-red-600 transition-all dark:text-slate-400">
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {requestDetail.evidence && <EvidenceView evidence={requestDetail.evidence} />}
              {requestDetail.certification?.safetyGuide && kindOf(requestDetail.certification) === 'tool' && (
                <div className="p-4 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-2xl">
                  <p className="text-[9px] font-black text-amber-700 dark:text-amber-400 uppercase tracking-widest mb-2 flex items-center gap-1.5">
                    <AlertTriangle size={11} /> Safety Guide
                  </p>
                  <div className="text-sm text-amber-900 dark:text-amber-200 font-medium leading-relaxed space-y-0.5">{renderMarkdown(requestDetail.certification.safetyGuide)}</div>
                </div>
              )}

              {checklistProgress.length > 0 && (
                <div>
                  <p className="text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-3">
                    {kindOf(requestDetail.certification) === 'skill' ? 'Topics covered' : 'Checklist Progress'}
                  </p>
                  {kindOf(requestDetail.certification) === 'skill' && (
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 font-medium -mt-2 mb-3">
                      They’ve passed the quiz. Ask them to explain each topic in their own words, and tick it once they clearly understand it.
                    </p>
                  )}
                  <div className="space-y-2">
                    {checklistProgress.map((item, idx) => (
                      <button
                        key={idx}
                        onClick={() => setChecklistProgress(prev => prev.map((p, i) => i === idx ? { ...p, completed: !p.completed } : p))}
                        className={`w-full flex items-center gap-3 p-3 rounded-xl border-2 text-left transition-all ${item.completed ? 'bg-green-50 dark:bg-green-900/30 border-green-200 dark:border-green-700' : 'bg-slate-50 dark:bg-slate-700 border-slate-100 dark:border-slate-600 hover:border-green-300 dark:hover:border-green-600'}`}
                      >
                        <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center flex-shrink-0 ${item.completed ? 'bg-green-500 border-green-500' : 'border-slate-300 dark:border-slate-500'}`}>
                          {item.completed && <Check size={11} className="text-white" />}
                        </div>
                        <span className={`text-sm font-medium ${item.completed ? 'text-green-700 dark:text-green-300 line-through' : 'text-slate-700 dark:text-slate-300'}`}>{item.item}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mb-2">Trainer Notes</label>
                <textarea
                  value={trainerNotes}
                  onChange={(e) => setTrainerNotes(e.target.value)}
                  placeholder={kindOf(requestDetail.certification) === 'skill' ? 'How the verbal test went, and what to work on...' : 'Add notes about the training session...'}
                  rows={3}
                  className="w-full p-3 bg-slate-50 dark:bg-slate-700 border-2 border-slate-100 dark:border-slate-600 rounded-xl outline-none focus:border-amber-500 font-medium dark:text-white resize-none transition-all"
                />
              </div>
            </div>
            <div className="p-6 border-t border-slate-100 dark:border-slate-700 space-y-2">
              <button
                onClick={handleSaveProgress}
                disabled={requestActionLoading}
                className="w-full py-2.5 bg-blue-600 text-white font-black rounded-2xl hover:bg-blue-700 transition-all uppercase tracking-widest text-xs disabled:opacity-50"
              >
                Save Progress
              </button>
              <div className="flex gap-2">
                <button
                  onClick={handleRejectRequest}
                  disabled={requestActionLoading || !trainerNotes.trim()}
                  title={!trainerNotes.trim() ? 'Add trainer notes before rejecting' : ''}
                  className="flex-1 py-2.5 bg-slate-100 dark:bg-slate-700 text-red-600 dark:text-red-400 font-black rounded-2xl hover:bg-red-50 dark:hover:bg-red-900/30 transition-all uppercase tracking-widest text-xs disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Reject
                </button>
                <button
                  onClick={handleCompleteRequest}
                  disabled={requestActionLoading || (checklistProgress.length > 0 && !checklistProgress.every(p => p.completed))}
                  title={(checklistProgress.length > 0 && !checklistProgress.every(p => p.completed)) ? 'Complete all checklist items first' : ''}
                  className="flex-1 py-2.5 bg-green-600 text-white font-black rounded-2xl hover:bg-green-700 transition-all uppercase tracking-widest text-xs disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
                >
                  <Check size={13} /> {kindOf(requestDetail.certification) === 'skill' ? 'Passed, award skill' : 'Award Certification'}
                </button>
              </div>
              {!trainerNotes.trim() && <p className="text-[9px] text-amber-600 dark:text-amber-400 font-bold text-center">Notes required to reject</p>}
              {checklistProgress.length > 0 && !checklistProgress.every(p => p.completed) && (
                <p className="text-[9px] text-amber-600 dark:text-amber-400 font-bold text-center">
                  {checklistProgress.filter(p => p.completed).length}/{checklistProgress.length} checklist items done
                </p>
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};

export default Certifications;
