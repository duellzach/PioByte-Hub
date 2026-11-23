import type { AvailableTask, GeneralTask, MemberProductivity, ProductivityDeepDive } from '../types';
import type { DepartmentUsageMap } from '../shared/departments';
import type { CrewOutcome } from '../shared/crew';

const API_BASE = '/api';

export async function apiRequest<T>(
  endpoint: string,
  options?: RequestInit
): Promise<T> {
  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    credentials: 'include', // send the session cookie
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
  });

  if (!response.ok) {
    let serverMessage: string | undefined;
    try {
      const body = await response.json();
      serverMessage = body?.error;
    } catch {}
    const err: any = new Error(serverMessage || `API error: ${response.status} ${response.statusText}`);
    err.status = response.status;
    throw err;
  }

  if (response.status === 204 || response.headers.get('content-length') === '0') {
    return undefined as T;
  }

  return response.json();
}

/** `?start=&end=`, omitting either bound when it isn't set. */
function rangeQuery(range?: { start?: string | null; end?: string | null }): string {
  const params = new URLSearchParams();
  if (range?.start) params.set('start', range.start);
  if (range?.end) params.set('end', range.end);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

// ---- Social media manager ----------------------------------------------------

export interface SocialMediaDto {
  id: number;
  kind: 'image' | 'video';
  contentType: string;
  bytes: number;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  url: string;
}

export interface SocialTargetDto {
  id: number;
  platform: 'instagram' | 'facebook';
  status: string;
  permalink: string | null;
  lastError: string | null;
  attempts: number;
  nextAttemptAt: string | null;
  publishedAt: string | null;
}

export interface SocialPostDto {
  id: number;
  authorId: number;
  authorName: string;
  caption: string;
  platforms: ('instagram' | 'facebook')[];
  status: string;
  scheduledAt: string | null;
  approvedBy: number | null;
  approvedByName: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  feedback: { comment: string; by: string | null; at: string } | null;
  media: SocialMediaDto[];
  targets: SocialTargetDto[];
}

export interface SocialPostDetailDto extends SocialPostDto {
  events: { id: number; action: string; comment: string | null; at: string; actorName: string | null }[];
}

export interface SocialAccountDto {
  id: number;
  platform: 'instagram' | 'facebook';
  externalId: string;
  name: string;
  needsReconnect: boolean;
  lastError: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
}

export interface SocialStatus {
  canSubmit: boolean;
  isCoach: boolean;
  metaConfigured: boolean;
  redirectUri?: string;
  accounts: SocialAccountDto[];
}

export interface SocialPostInput {
  caption?: string;
  platforms?: string[];
  scheduledAt?: string | null;
  mediaIds?: number[];
}

export const api = {
  push: {
    vapidPublicKey: () => apiRequest<{ publicKey: string; enabled: boolean }>('/push/vapid-public-key'),
    subscribe: (subscription: any) =>
      apiRequest<{ ok: boolean }>('/push/subscribe', { method: 'POST', body: JSON.stringify({ subscription }) }),
    unsubscribe: (endpoint: string) =>
      apiRequest<{ ok: boolean }>('/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint }) }),
  },
  auth: {
    login: (username: string, password: string) =>
      apiRequest<any>('/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      }),
    guestLogin: (pin: string) =>
      apiRequest<{ eventId: number; eventName: string; pin: string; label: string }>('/guest-login', {
        method: 'POST',
        body: JSON.stringify({ pin }),
      }),
    me: () => apiRequest<any>('/me'),
    logout: () => apiRequest<{ ok: boolean }>('/logout', { method: 'POST' }),
  },
  users: {
    getAll: () => apiRequest<any[]>('/users'),
    create: (user: any) =>
      apiRequest<any>('/users', { method: 'POST', body: JSON.stringify(user) }),
    update: (id: number, user: any) =>
      apiRequest<any>(`/users/${id}`, { method: 'PUT', body: JSON.stringify(user) }),
    delete: (id: number) =>
      apiRequest<void>(`/users/${id}`, { method: 'DELETE' }),
    archive: (id: number, archived: boolean) =>
      apiRequest<any>(`/users/${id}/archive`, { method: 'PATCH', body: JSON.stringify({ archived }) }),
  },
  projects: {
    getAll: () => apiRequest<any[]>('/projects'),
    get: (id: number) => apiRequest<any>(`/projects/${id}`),
    create: (project: any) =>
      apiRequest<any>('/projects', { method: 'POST', body: JSON.stringify(project) }),
    update: (id: number, project: any) =>
      apiRequest<any>(`/projects/${id}`, { method: 'PUT', body: JSON.stringify(project) }),
    delete: (id: number) =>
      apiRequest<void>(`/projects/${id}`, { method: 'DELETE' }),
  },
  tasks: {
    getAll: () => apiRequest<any[]>('/tasks'),
    get: (id: number) => apiRequest<any>(`/tasks/${id}`),
    create: (task: any) =>
      apiRequest<any>('/tasks', { method: 'POST', body: JSON.stringify(task) }),
    update: (id: number, task: any) =>
      apiRequest<any>(`/tasks/${id}`, { method: 'PUT', body: JSON.stringify(task) }),
    delete: (id: number) =>
      apiRequest<void>(`/tasks/${id}`, { method: 'DELETE' }),
    bulkCreate: (payload: { projectId: number; tasks: any[] }) =>
      apiRequest<{ created: number; tasks: any[]; errors: { row: number; message: string }[] }>(
        '/tasks/bulk', { method: 'POST', body: JSON.stringify(payload) }
      ),
  },
  events: {
    signup: (eventId: number, shiftIds?: number[]) => apiRequest<any>(`/calendar/${eventId}/signup`, { method: 'POST', body: JSON.stringify({ shiftIds }) }),
    withdraw: (eventId: number, shiftId?: number) => apiRequest<void>(`/calendar/${eventId}/signup${shiftId != null ? `?shiftId=${shiftId}` : ''}`, { method: 'DELETE' }),
    roster: (eventId: number) => apiRequest<any[]>(`/calendar/${eventId}/signups`),
    shifts: (eventId: number) => apiRequest<any[]>(`/calendar/${eventId}/shifts`),
    setSignupStatus: (signupId: number, status: string) => apiRequest<any>(`/signups/${signupId}`, { method: 'PUT', body: JSON.stringify({ status }) }),
    setSignupShiftStatus: (signupShiftId: number, status: string) => apiRequest<any>(`/signup-shifts/${signupShiftId}`, { method: 'PUT', body: JSON.stringify({ status }) }),
    addSignupShift: (signupId: number, shiftId: number) => apiRequest<any>(`/signups/${signupId}/shifts`, { method: 'POST', body: JSON.stringify({ shiftId }) }),
    addMemberToRoster: (eventId: number, userId: number, shiftId?: number) =>
      apiRequest<any>(`/calendar/${eventId}/manual-signup`, { method: 'POST', body: JSON.stringify({ userId, shiftId }) }),
    removeSignupShift: (signupShiftId: number) => apiRequest<void>(`/signup-shifts/${signupShiftId}`, { method: 'DELETE' }),
    myUpcoming: () => apiRequest<any[]>('/me/upcoming'),
    clockableEvents: () => apiRequest<any[]>('/me/clockable-events'),
    archive: (eventId: number, archived: boolean) =>
      apiRequest<any>(`/calendar/${eventId}/archive`, { method: 'PATCH', body: JSON.stringify({ archived }) }),
    checkin: (eventId: number, userId: number, time?: string) =>
      apiRequest<any>(`/calendar/${eventId}/checkin`, { method: 'POST', body: JSON.stringify({ userId, time, requestId: crypto.randomUUID() }) }),
    checkout: (eventId: number, signupId: number, time?: string) =>
      apiRequest<any>(`/calendar/${eventId}/checkout`, { method: 'POST', body: JSON.stringify({ signupId, time }) }),
    editAttendance: (signupId: number, data: { checkedInAt?: string | null; checkedOutAt?: string | null; reason?: string }) =>
      apiRequest<any>(`/signups/${signupId}/attendance`, { method: 'PATCH', body: JSON.stringify(data) }),
  },
  requirements: {
    mine: () => apiRequest<any>('/me/requirements'),
    forUser: (userId: number) => apiRequest<any>(`/users/${userId}/requirements`),
    team: () => apiRequest<any[]>('/requirements/team'),
    checklistItems: (includeArchived = false) =>
      apiRequest<any[]>(`/requirement-checklist${includeArchived ? '?includeArchived=true' : ''}`),
    createChecklistItem: (data: { label: string; description?: string; audience?: 'member' | 'mentor' }) =>
      apiRequest<any>('/requirement-checklist', { method: 'POST', body: JSON.stringify(data) }),
    updateChecklistItem: (id: number, data: { label?: string; description?: string; sortOrder?: number; archived?: boolean }) =>
      apiRequest<any>(`/requirement-checklist/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    setChecklist: (userId: number, itemId: number, completed: boolean) =>
      apiRequest<any>(`/users/${userId}/checklist/${itemId}`, { method: 'PUT', body: JSON.stringify({ completed }) }),
  },
  fundraising: {
    list: (params?: { userId?: number; status?: string }) => {
      const q = new URLSearchParams(params as any).toString();
      return apiRequest<any[]>(`/fundraising${q ? '?' + q : ''}`);
    },
    create: (entry: any) => apiRequest<any>('/fundraising', { method: 'POST', body: JSON.stringify(entry) }),
    update: (id: number, data: any) => apiRequest<any>(`/fundraising/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: number) => apiRequest<void>(`/fundraising/${id}`, { method: 'DELETE' }),
  },
  recurringTasks: {
    getAll: () => apiRequest<any[]>('/recurring-tasks'),
    create: (t: any) => apiRequest<any>('/recurring-tasks', { method: 'POST', body: JSON.stringify(t) }),
    update: (id: number, t: any) => apiRequest<any>(`/recurring-tasks/${id}`, { method: 'PUT', body: JSON.stringify(t) }),
    delete: (id: number) => apiRequest<void>(`/recurring-tasks/${id}`, { method: 'DELETE' }),
    generateNow: () => apiRequest<{ created: number }>('/recurring-tasks/generate-now', { method: 'POST' }),
  },
  notifications: {
    getAll: () => apiRequest<any[]>('/notifications'),
    create: (notification: any) =>
      apiRequest<any>('/notifications', { method: 'POST', body: JSON.stringify(notification) }),
    update: (id: number, notification: any) =>
      apiRequest<any>(`/notifications/${id}`, { method: 'PUT', body: JSON.stringify(notification) }),
    delete: (id: number) =>
      apiRequest<void>(`/notifications/${id}`, { method: 'DELETE' }),
  },
  announcements: {
    getAll: () => apiRequest<any[]>('/announcements'),
    create: (announcement: any) =>
      apiRequest<any>('/announcements', { method: 'POST', body: JSON.stringify(announcement) }),
    update: (id: number, announcement: any) =>
      apiRequest<any>(`/announcements/${id}`, { method: 'PUT', body: JSON.stringify(announcement) }),
    delete: (id: number) =>
      apiRequest<void>(`/announcements/${id}`, { method: 'DELETE' }),
  },
  ai: {
    suggestCriteria: (taskTitle: string, department: string) =>
      apiRequest<string[]>('/ai/suggest-criteria', {
        method: 'POST',
        body: JSON.stringify({ taskTitle, department }),
      }),
    summarizeProgress: (tasks: any[]) =>
      apiRequest<{ summary: string }>('/ai/summarize-progress', {
        method: 'POST',
        body: JSON.stringify({ tasks }),
      }),
  },
  scout: {
    getEvents: (activeOnly = false) => apiRequest<any[]>(`/scout-events${activeOnly ? '?active=true' : ''}`),
    createEvent: (event: any) => apiRequest<any>('/scout-events', { method: 'POST', body: JSON.stringify(event) }),
    updateEvent: (id: number, event: any) => apiRequest<any>(`/scout-events/${id}`, { method: 'PUT', body: JSON.stringify(event) }),
    deleteEvent: (id: number) => apiRequest<void>(`/scout-events/${id}`, { method: 'DELETE' }),
    getPitScouts: (eventId: number) => apiRequest<any[]>(`/scout-events/${eventId}/pit-scouts`),
    createPitScout: (eventId: number, scout: any) => apiRequest<any>(`/scout-events/${eventId}/pit-scouts`, { method: 'POST', body: JSON.stringify(scout) }),
    updatePitScout: (id: number, scout: any) => apiRequest<any>(`/pit-scouts/${id}`, { method: 'PUT', body: JSON.stringify(scout) }),
    deletePitScout: (id: number) => apiRequest<void>(`/pit-scouts/${id}`, { method: 'DELETE' }),
    getMatchScouts: (eventId: number) => apiRequest<any[]>(`/scout-events/${eventId}/match-scouts`),
    createMatchScout: (eventId: number, scout: any) => apiRequest<any>(`/scout-events/${eventId}/match-scouts`, { method: 'POST', body: JSON.stringify(scout) }),
    updateMatchScout: (id: number, scout: any) => apiRequest<any>(`/match-scouts/${id}`, { method: 'PUT', body: JSON.stringify(scout) }),
    deleteMatchScout: (id: number) => apiRequest<void>(`/match-scouts/${id}`, { method: 'DELETE' }),
    getTeamAllMatches: (teamNumber: number) => apiRequest<any[]>(`/scout/team/${teamNumber}/all-matches`),
    exportEvent: (eventId: number) => apiRequest<any>(`/scout-events/${eventId}/export`),
    importEvent: (eventId: number, data: any) => apiRequest<any>(`/scout-events/${eventId}/import`, { method: 'POST', body: JSON.stringify(data) }),
    getTeamClaims: (eventId: number) => apiRequest<any[]>(`/events/${eventId}/team-claims`),
    upsertTeamClaim: (eventId: number, data: { matchKey: string; teamNumber: number; userId: number; userName: string }) =>
      apiRequest<any>(`/events/${eventId}/team-claims`, { method: 'POST', body: JSON.stringify(data) }),
    deleteTeamClaim: (eventId: number, matchKey: string, teamNumber: number, userId: number) =>
      apiRequest<void>(`/events/${eventId}/team-claims`, { method: 'DELETE', body: JSON.stringify({ matchKey, teamNumber, userId }) }),
    getGuestPin: (eventId: number, userId: number) => apiRequest<any>(`/events/${eventId}/guest-pin?userId=${userId}`),
    createGuestPin: (eventId: number, label: string, createdBy: number) =>
      apiRequest<any>(`/events/${eventId}/guest-pin`, { method: 'POST', body: JSON.stringify({ label, createdBy }) }),
    deactivateGuestPin: (eventId: number, userId: number) =>
      apiRequest<void>(`/events/${eventId}/guest-pin?userId=${userId}`, { method: 'DELETE' }),
  },
  seasons: {
    getAll: () => apiRequest<any[]>('/seasons'),
    create: (data: { name: string; gameName?: string; year?: number | null; active?: boolean }) =>
      apiRequest<any>('/seasons', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) =>
      apiRequest<any>(`/seasons/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: number) => apiRequest<void>(`/seasons/${id}`, { method: 'DELETE' }),
    getTemplates: (seasonId: number) => apiRequest<any[]>(`/seasons/${seasonId}/templates`),
    getTemplate: (seasonId: number, kind: 'pit' | 'match') =>
      apiRequest<any>(`/seasons/${seasonId}/templates?kind=${kind}`),
    createTemplate: (seasonId: number, data: { kind: 'pit' | 'match'; name?: string; fields: any[] }) =>
      apiRequest<any>(`/seasons/${seasonId}/templates`, { method: 'POST', body: JSON.stringify(data) }),
    updateTemplate: (id: number, data: { name?: string; fields?: any[] }) =>
      apiRequest<any>(`/templates/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  },
  matchExceptions: {
    list: (eventId: number) => apiRequest<any[]>(`/events/${eventId}/match-exceptions`),
    upsert: (eventId: number, data: { userId: number; matchNumber: number; type?: string; createdBy: number }) =>
      apiRequest<any>(`/events/${eventId}/match-exceptions`, { method: 'POST', body: JSON.stringify(data) }),
    delete: (eventId: number, userId: number, matchNumber: number, requesterId: number) =>
      apiRequest<void>(`/events/${eventId}/match-exceptions`, { method: 'DELETE', body: JSON.stringify({ userId, matchNumber, requesterId }) }),
  },
  tba: {
    getEventMatches: (eventKey: string) => apiRequest<any[]>(`/tba/event/${eventKey}/matches`),
    getEventTeams: (eventKey: string) => apiRequest<any[]>(`/tba/event/${eventKey}/teams`),
    getEventRankings: (eventKey: string) => apiRequest<any>(`/tba/event/${eventKey}/rankings`),
    getTeamMatches: (teamKey: string, eventKey: string) => apiRequest<any[]>(`/tba/team/${teamKey}/event/${eventKey}/matches`),
    getTeamStatus: (teamKey: string, eventKey: string) => apiRequest<any>(`/tba/team/${teamKey}/event/${eventKey}/status`),
    getTeamYearEvents: (teamKey: string, year: number) => apiRequest<any[]>(`/tba/team/${teamKey}/events/${year}`),
    getTeamYearStatuses: (teamKey: string, year: number) => apiRequest<any>(`/tba/team/${teamKey}/events/${year}/statuses`),
    getMatchVideos: (matchKey: string) => apiRequest<any>(`/tba/match/${matchKey}`),
  },
  toa: {
    getEventMatches: (eventKey: string) => apiRequest<any[]>(`/toa/event/${eventKey}/matches`),
    getEventTeams: (eventKey: string) => apiRequest<any[]>(`/toa/event/${eventKey}/teams`),
    getEventRankings: (eventKey: string) => apiRequest<any[]>(`/toa/event/${eventKey}/rankings`),
    getTeamEvents: (teamKey: string, season: string) => apiRequest<any[]>(`/toa/team/${teamKey}/events/${season}`),
    getTeamMedia: (teamKey: string) => apiRequest<{ url: string; description: string }[]>(`/toa/team/${teamKey}/media`),
  },
  nexus: {
    getEvent: (eventKey: string) => apiRequest<any>(`/nexus/${eventKey}`),
    getPits: (eventKey: string) => apiRequest<any>(`/nexus/${eventKey}/pits`),
    getPitMap: (eventKey: string) => apiRequest<any>(`/nexus/${eventKey}/map`),
  },
  eventInfo: {
    get: (eventId: number) => apiRequest<any>(`/scout-events/${eventId}/info`),
    update: (eventId: number, data: any) =>
      apiRequest<any>(`/scout-events/${eventId}/info`, { method: 'PUT', body: JSON.stringify(data) }),
  },
  competitionAssignments: {
    list: (eventId: number) => apiRequest<any[]>(`/scout-events/${eventId}/assignments`),
    create: (eventId: number, data: any) =>
      apiRequest<any>(`/scout-events/${eventId}/assignments`, { method: 'POST', body: JSON.stringify(data) }),
    update: (eventId: number, id: number, data: any) =>
      apiRequest<any>(`/scout-events/${eventId}/assignments/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (eventId: number, id: number, requesterId: number) =>
      apiRequest<void>(`/scout-events/${eventId}/assignments/${id}?requesterId=${requesterId}`, { method: 'DELETE' }),
  },
  competitionCheckins: {
    listByEvent: (eventId: number) => apiRequest<any[]>(`/competition-checkins?eventId=${eventId}`),
    listByUser: (userId: number) => apiRequest<any[]>(`/competition-checkins?userId=${userId}`),
    checkOut: (id: number) =>
      apiRequest<any>(`/competition-checkins/${id}/check-out`, { method: 'POST', body: JSON.stringify({}) }),
    approve: (id: number, coachId: number, roundedMinutes?: number, reason?: string) =>
      apiRequest<any>(`/competition-checkins/${id}/approve`, { method: 'POST', body: JSON.stringify({ coachId, roundedMinutes, reason }) }),
    reject: (id: number, coachId: number) =>
      apiRequest<any>(`/competition-checkins/${id}/reject`, { method: 'POST', body: JSON.stringify({ coachId }) }),
    update: (id: number, actorId: number, data: any) =>
      apiRequest<any>(`/competition-checkins/${id}`, { method: 'PUT', body: JSON.stringify({ actorId, ...data }) }),
    delete: (id: number, actorId: number) =>
      apiRequest<void>(`/competition-checkins/${id}?actorId=${actorId}`, { method: 'DELETE' }),
    getAudit: (checkinId: number) => apiRequest<any[]>(`/competition-checkins/${checkinId}/audit`),
  },
  competitionAttendance: {
    manage: () => apiRequest<any>('/competition-attendance/manage'),
    link: (calendarEventId: number, scoutEventId: number) =>
      apiRequest<any>('/competition-attendance/links', { method: 'PUT', body: JSON.stringify({ calendarEventId, scoutEventId }) }),
    preview: () => apiRequest<any>('/competition-attendance/first-chance/preview'),
    previewDecisions: (decisions: { departure: 'calendar' | 'scout'; switch: 'preserve' | 'merge'; zero: 'keep' | 'remove' }) =>
      apiRequest<any>('/competition-attendance/first-chance/preview', { method: 'POST', body: JSON.stringify({ decisions }) }),
    apply: (payload: { fingerprint: string; reason: string; confirmed: true; linkConfirmed: true; decisions: { departure: 'calendar' | 'scout'; switch: 'preserve' | 'merge'; zero: 'keep' | 'remove' } }) =>
      apiRequest<any>('/competition-attendance/first-chance/apply', { method: 'POST', body: JSON.stringify(payload) }),
  },
  fullscreenAlerts: {
    list: (activeOnly = false) => apiRequest<any[]>(`/fullscreen-alerts${activeOnly ? '?active=true' : ''}`),
    create: (data: any) =>
      apiRequest<any>('/fullscreen-alerts', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, actorId: number, data: any) =>
      apiRequest<any>(`/fullscreen-alerts/${id}`, { method: 'PUT', body: JSON.stringify({ ...data, actorId }) }),
    delete: (id: number, actorId: number) =>
      apiRequest<void>(`/fullscreen-alerts/${id}?actorId=${actorId}`, { method: 'DELETE' }),
  },
  certifications: {
    getAll: () => apiRequest<any[]>('/certifications'),
    get: (id: number) => apiRequest<any>(`/certifications/${id}`),
    create: (data: any) => apiRequest<any>('/certifications', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, requesterId: number, data: any) =>
      apiRequest<any>(`/certifications/${id}`, { method: 'PUT', body: JSON.stringify({ ...data, requesterId }) }),
    delete: (id: number, requesterId: number) =>
      apiRequest<void>(`/certifications/${id}?requesterId=${requesterId}`, { method: 'DELETE' }),
    getCertifiedUsers: (id: number) => apiRequest<any[]>(`/certifications/${id}/certified-users`),
    getTrainers: (id: number) => apiRequest<any[]>(`/certifications/${id}/trainers`),
    submitQuiz: (id: number, answers: number[]) =>
      apiRequest<{ score: number; total: number; passed: boolean; missed: number[]; retryAt: string | null }>(
        `/certifications/${id}/quiz-attempts`, { method: 'POST', body: JSON.stringify({ answers }) }),
    getUnlocks: (id: number) =>
      apiRequest<{ tasks: { id: number; title: string; status: string; projectId: number }[] }>(`/certifications/${id}/unlocks`),
    // Server-computed lock state + badges. The gate is enforced server-side, so
    // the client reads it rather than re-deriving it.
    getProgress: (userId?: number) =>
      apiRequest<any>(`/certifications/progress${userId !== undefined ? `?userId=${userId}` : ''}`),
    getForUser: (userId: number) => apiRequest<any[]>(`/users/${userId}/certifications`),
    grantUser: (userId: number, certId: number, grantedBy: number) =>
      apiRequest<any>(`/users/${userId}/certifications`, { method: 'POST', body: JSON.stringify({ certId, grantedBy }) }),
    revokeUser: (userId: number, certId: number, requesterId: number) =>
      apiRequest<void>(`/users/${userId}/certifications/${certId}?requesterId=${requesterId}`, { method: 'DELETE' }),
  },
  trainerScopes: {
    getAll: () => apiRequest<any[]>('/trainer-scopes'),
    getForUser: (userId: number) => apiRequest<any[]>(`/users/${userId}/trainer-scopes`),
    setForUser: (userId: number, scopes: { department: string | null; maxLevel: number }[]) =>
      apiRequest<any[]>(`/users/${userId}/trainer-scopes`, { method: 'PUT', body: JSON.stringify({ scopes }) }),
  },
  badges: {
    getDefinitions: (includeArchived = false) =>
      apiRequest<any[]>(`/badge-definitions${includeArchived ? '?includeArchived=true' : ''}`),
    createDefinition: (data: { name: string; description?: string; icon?: string; color?: string }) =>
      apiRequest<any>('/badge-definitions', { method: 'POST', body: JSON.stringify(data) }),
    updateDefinition: (id: number, data: any) =>
      apiRequest<any>(`/badge-definitions/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteDefinition: (id: number) =>
      apiRequest<void>(`/badge-definitions/${id}`, { method: 'DELETE' }),
    // Keyed by user id, so the team page fetches once rather than per card.
    getAllByUser: () => apiRequest<Record<number, any[]>>('/badges'),
    getForUser: (userId: number) => apiRequest<any[]>(`/users/${userId}/badges`),
    setFeatured: (userId: number, badgeIds: number[]) =>
      apiRequest<{ userId: number; featuredBadgeIds: number[] }>(`/users/${userId}/featured-badges`, { method: 'PUT', body: JSON.stringify({ badgeIds }) }),
    award: (userId: number, badgeDefinitionId: number, note?: string) =>
      apiRequest<any>(`/users/${userId}/badges`, { method: 'POST', body: JSON.stringify({ badgeDefinitionId, note }) }),
    revoke: (userId: number, badgeId: number) =>
      apiRequest<void>(`/users/${userId}/badges/${badgeId}`, { method: 'DELETE' }),
  },
  certRequests: {
    getAll: (filters?: { requesterId?: number; targetUserId?: number; statuses?: string[] }) => {
      const params = new URLSearchParams();
      if (filters?.requesterId !== undefined) params.set('requesterId', String(filters.requesterId));
      if (filters?.targetUserId !== undefined) params.set('targetUserId', String(filters.targetUserId));
      if (filters?.statuses?.length) params.set('statuses', filters.statuses.join(','));
      const qs = params.toString();
      return apiRequest<any[]>(`/cert-requests${qs ? `?${qs}` : ''}`);
    },
    create: (userId: number, certId: number, evidence?: string) =>
      apiRequest<any>('/cert-requests', { method: 'POST', body: JSON.stringify({ userId, certId, evidence }) }),
    claim: (requestId: number, trainerId: number) =>
      apiRequest<any>(`/cert-requests/${requestId}/claim`, { method: 'POST', body: JSON.stringify({ trainerId }) }),
    updateProgress: (requestId: number, checklistProgress: any[], notes?: string) =>
      apiRequest<any>(`/cert-requests/${requestId}/progress`, { method: 'PUT', body: JSON.stringify({ checklistProgress, notes }) }),
    complete: (requestId: number, trainerId: number) =>
      apiRequest<any>(`/cert-requests/${requestId}/complete`, { method: 'POST', body: JSON.stringify({ trainerId }) }),
    reject: (requestId: number, trainerId: number, notes?: string) =>
      apiRequest<any>(`/cert-requests/${requestId}/reject`, { method: 'POST', body: JSON.stringify({ trainerId, notes }) }),
  },
  calendar: {
    getAll: (includeArchived = false) => apiRequest<any[]>(includeArchived ? '/calendar?includeArchived=true' : '/calendar'),
    create: (requesterId: number, data: any) =>
      apiRequest<any>('/calendar', { method: 'POST', body: JSON.stringify({ ...data, requesterId }) }),
    update: (id: number, requesterId: number, data: any) =>
      apiRequest<any>(`/calendar/${id}`, { method: 'PUT', body: JSON.stringify({ ...data, requesterId }) }),
    delete: (id: number, requesterId: number) =>
      apiRequest<void>(`/calendar/${id}?requesterId=${requesterId}`, { method: 'DELETE' }),
    // Change history (create/update/archive/delete/…), newest first. Omit
    // eventId for team-wide. Coaches, Captains and Department Heads only.
    audit: (eventId?: number) =>
      apiRequest<any[]>(eventId != null ? `/calendar/audit?eventId=${eventId}` : '/calendar/audit'),
    patchDeletedDates: (id: number, requesterId: number, deletedDates: string[]) =>
      apiRequest<any>(`/calendar/${id}/deleted-dates`, { method: 'PATCH', body: JSON.stringify({ requesterId, deletedDates }) }),
    addComment: (id: number, text: string) =>
      apiRequest<any>(`/calendar/${id}/comments`, { method: 'POST', body: JSON.stringify({ text }) }),
    deleteComment: (id: number, commentId: string) =>
      apiRequest<any>(`/calendar/${id}/comments/${commentId}`, { method: 'DELETE' }),
    tbaPreview: (requesterId: number) =>
      apiRequest<any[]>(`/calendar/tba-preview?requesterId=${requesterId}`),
    tbaImport: (requesterId: number, events: any[]) =>
      apiRequest<{ created: number; skipped: number }>('/calendar/tba-import', { method: 'POST', body: JSON.stringify({ requesterId, events }) }),
    toaPreview: (requesterId: number, season?: string) =>
      apiRequest<any[]>(`/calendar/toa-preview?requesterId=${requesterId}${season ? `&season=${season}` : ''}`),
    toaImport: (requesterId: number, events: any[]) =>
      apiRequest<{ created: number; skipped: number }>('/calendar/toa-import', { method: 'POST', body: JSON.stringify({ requesterId, events }) }),
    // Personal webcal/ICS subscription feed — see server/routes/calendarFeed.ts.
    getFeedToken: () => apiRequest<{ token: string; url: string; webcalUrl: string }>('/calendar/feed-token'),
    regenerateFeedToken: () => apiRequest<{ token: string; url: string; webcalUrl: string }>('/calendar/feed-token/regenerate', { method: 'POST' }),
  },
  settings: {
    get: () => apiRequest<any>('/settings'),
    update: (data: any) => apiRequest<any>('/settings', { method: 'PUT', body: JSON.stringify(data) }),
    reset: (requesterId: number) => apiRequest<any>('/settings/reset', { method: 'POST', body: JSON.stringify({ requesterId }) }),
    departmentUsage: () => apiRequest<DepartmentUsageMap>('/settings/department-usage'),
    fetchTbaLogo: (teamNumber: number) => apiRequest<{ logoUrl: string | null }>(`/settings/tba-logo?team=${teamNumber}`),
    fetchToaLogo: (teamNumber: number) => apiRequest<{ logoUrl: string | null }>(`/settings/toa-logo?team=${teamNumber}`),
    getApiStatus: () => apiRequest<{ tba: boolean; toa: boolean; nexus: boolean }>('/settings/api-status'),
    saveApiKeys: (data: { requesterId: number; tbaApiKey?: string | null; toaApiKey?: string | null; nexusApiKey?: string | null }) =>
      apiRequest<void>('/settings/api-keys', { method: 'PUT', body: JSON.stringify(data) }),
  },
  resources: {
    getAll: (category?: string) =>
      apiRequest<any[]>(`/resources${category ? `?category=${encodeURIComponent(category)}` : ''}`),
    create: (requesterId: number, data: any) =>
      apiRequest<any>('/resources', { method: 'POST', body: JSON.stringify({ ...data, requesterId }) }),
    update: (id: number, requesterId: number, data: any) =>
      apiRequest<any>(`/resources/${id}`, { method: 'PUT', body: JSON.stringify({ ...data, requesterId }) }),
    delete: (id: number, requesterId: number) =>
      apiRequest<void>(`/resources/${id}?requesterId=${requesterId}`, { method: 'DELETE' }),
  },
  seed: () =>
    apiRequest<{ success: boolean }>('/seed', { method: 'POST' }),
  changePassword: (userId: number, currentPassword: string, newPassword: string) =>
    apiRequest<{ success: boolean }>(`/users/${userId}/change-password`, {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  hours: {
    // Combined ledger — shop clock + competition check-ins, by category.
    mine: () => apiRequest<{ rows: any[]; totals: Record<string, number> }>('/me/hours'),
    totalsByUser: (range?: { start?: string; end?: string }) =>
      apiRequest<Record<string, Record<string, number>>>(
        `/hours/totals${range?.start || range?.end ? `?${new URLSearchParams(range as Record<string, string>).toString()}` : ''}`
      ),
    // Team-wide (everyone summed together) totals for a date window — powers
    // the Home "Team Hours" card. Omit range for all-time.
    teamTotals: (range?: { start?: string; end?: string }) =>
      apiRequest<Record<string, number> & { total: number }>(
        `/hours/team-totals${range?.start || range?.end ? `?${new URLSearchParams(range as Record<string, string>).toString()}` : ''}`
      ),
  },
  // Contribution/hours rollups scoped to a date window (team-local YYYY-MM-DD,
  // both bounds inclusive and optional). Backs the Team summary table and the
  // per-student deep dive.
  productivity: {
    team: (range?: { start?: string | null; end?: string | null }) =>
      apiRequest<MemberProductivity[]>(`/productivity/team${rangeQuery(range)}`),
    user: (userId: number, range?: { start?: string | null; end?: string | null }) =>
      apiRequest<ProductivityDeepDive>(`/productivity/users/${userId}${rangeQuery(range)}`),
  },
  timeEntries: {
    getAll: () => apiRequest<any[]>('/time-entries'),
    get: (id: number) => apiRequest<any>(`/time-entries/${id}`),
    checkIn: (userId: number, opts?: { kind?: string; calendarEventId?: number }) =>
      apiRequest<any>('/time-entries/check-in', { method: 'POST', body: JSON.stringify({ userId, requestId: crypto.randomUUID(), ...(opts || {}) }) }),
    checkOut: (id: number, userId: number, opts?: { taskHandoffNote?: string; markTaskComplete?: boolean }) =>
      apiRequest<any>(`/time-entries/${id}/check-out`, { method: 'POST', body: JSON.stringify({ userId, ...opts }) }),
    confirm: (id: number, coachId: number, confirmType: 'check_in' | 'check_out') =>
      apiRequest<any>(`/time-entries/${id}/confirm`, { method: 'POST', body: JSON.stringify({ coachId, confirmType }) }),
    update: (id: number, coachId: number, data: { checkInAt?: string; checkOutAt?: string; notes?: string }) =>
      apiRequest<any>(`/time-entries/${id}`, { method: 'PUT', body: JSON.stringify({ coachId, ...data }) }),
    delete: (id: number, coachId: number) =>
      apiRequest<void>(`/time-entries/${id}`, { method: 'DELETE', body: JSON.stringify({ coachId }) }),
    getAudit: (id: number) => apiRequest<any[]>(`/time-entries/${id}/audit`),
    bulkAdd: (coachId: number, userIds: number[], minutes: number, notes?: string, date?: string) =>
      apiRequest<any[]>('/time-entries/bulk-add', { 
        method: 'POST', 
        body: JSON.stringify({ coachId, userIds, minutes, notes, date }) 
      }),
    availableTasks: (userId: number) =>
      apiRequest<AvailableTask[]>(`/time-entries/available-tasks?userId=${userId}`),
    // `userId` is the SUBJECT of the change: pass the member whose session it
    // is. Leadership may pass someone else's; everyone else may only pass their
    // own. Valid at check-in and at any point during an open session.
    setWorkingOn: (id: number, userId: number, taskId?: number | null, generalTaskId?: number | null) =>
      apiRequest<Record<string, unknown>>(`/time-entries/${id}/set-working-on`, { method: 'PATCH', body: JSON.stringify({ userId, taskId, generalTaskId }) }),
    /** Leader puts a group on one task: checks in whoever isn't here, moves whoever is. */
    crew: (target: { taskId: number } | { generalTaskId: number }, userIds: number[]) =>
      apiRequest<{ title: string; outcomes: CrewOutcome[] }>('/time-entries/crew', { method: 'POST', body: JSON.stringify({ ...target, userIds }) }),
  },
  generalTasks: {
    getAll: (includeArchived = false, requesterId?: number) =>
      apiRequest<GeneralTask[]>(`/general-tasks${includeArchived ? `?includeArchived=true&requesterId=${requesterId ?? ''}` : ''}`),
    create: (name: string, description: string, createdBy: number, forLeadership = false) =>
      apiRequest<GeneralTask>('/general-tasks', { method: 'POST', body: JSON.stringify({ name, description, createdBy, forLeadership }) }),
    update: (id: number, data: { name?: string; description?: string; active?: boolean; forLeadership?: boolean }, updatedBy: number) =>
      apiRequest<GeneralTask>(`/general-tasks/${id}`, { method: 'PUT', body: JSON.stringify({ ...data, updatedBy }) }),
    delete: (id: number, deletedBy: number) =>
      apiRequest<void>(`/general-tasks/${id}`, { method: 'DELETE', body: JSON.stringify({ deletedBy }) }),
  },
  social: {
    status: () => apiRequest<SocialStatus>('/social/status'),
    list: (view: 'mine' | 'queue' | 'calendar') => apiRequest<SocialPostDto[]>(`/social/posts?view=${view}`),
    get: (id: number) => apiRequest<SocialPostDetailDto>(`/social/posts/${id}`),
    create: (data: SocialPostInput & { submit?: boolean }) =>
      apiRequest<{ id: number }>('/social/posts', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: SocialPostInput & { submit?: boolean }) =>
      apiRequest<{ ok: boolean }>(`/social/posts/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    withdraw: (id: number) => apiRequest<{ ok: boolean }>(`/social/posts/${id}/withdraw`, { method: 'POST' }),
    cancel: (id: number) => apiRequest<{ ok: boolean }>(`/social/posts/${id}/cancel`, { method: 'POST' }),
    approve: (id: number, scheduledAt: string | null) =>
      apiRequest<{ ok: boolean }>(`/social/posts/${id}/approve`, { method: 'POST', body: JSON.stringify({ scheduledAt }) }),
    sendBack: (id: number, comment: string) =>
      apiRequest<{ ok: boolean }>(`/social/posts/${id}/send-back`, { method: 'POST', body: JSON.stringify({ comment }) }),
    unschedule: (id: number) => apiRequest<{ ok: boolean }>(`/social/posts/${id}/unschedule`, { method: 'POST' }),
    retryTarget: (id: number) => apiRequest<{ ok: boolean }>(`/social/targets/${id}/retry`, { method: 'POST' }),
    disconnect: (accountId: number) => apiRequest<void>(`/social/accounts/${accountId}`, { method: 'DELETE' }),
    connectWithToken: (token: string) =>
      apiRequest<{ pages: number; instagram: number }>('/social/accounts/token', { method: 'POST', body: JSON.stringify({ token }) }),
    /** Multipart upload with progress (XHR — fetch can't report upload progress). */
    upload: (file: Blob, meta: { width?: number; height?: number; durationSec?: number; filename: string }, onProgress?: (fraction: number) => void) =>
      new Promise<SocialMediaDto>((resolve, reject) => {
        const form = new FormData();
        if (meta.width) form.append('width', String(meta.width));
        if (meta.height) form.append('height', String(meta.height));
        if (meta.durationSec) form.append('durationSec', String(meta.durationSec));
        form.append('file', file, meta.filename);
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${API_BASE}/social/uploads`);
        xhr.withCredentials = true;
        xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
        xhr.onload = () => {
          let body: any = null;
          try { body = JSON.parse(xhr.responseText); } catch {}
          if (xhr.status >= 200 && xhr.status < 300) resolve(body);
          else reject(new Error(body?.error || `Upload failed (${xhr.status})`));
        };
        xhr.onerror = () => reject(new Error('Upload failed — check your connection.'));
        xhr.send(form);
      }),
  },
};
