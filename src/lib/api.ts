import type {
  AttemptHistoryRow,
  AttemptResultResponse,
  ConceptMasteryDetail,
  CycleHistoryRow,
  NextQuestionResponse,
  QuestionRecord,
  ReferenceMaterialRecord,
  SafeUser,
  StudentMisconceptionRecord,
  StudentSubjectProgress,
  SubjectDetail,
  SubjectSummary,
  TeacherDashboardOverview,
} from '../shared/types';

let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export class ApiError extends Error {
  status: number;
  data: unknown;

  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const res = await fetch(path, { ...init, headers });
  const text = await res.text();
  let json: unknown = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = {};
  }

  if (!res.ok) {
    const errObj = json as { error?: string };
    throw new ApiError(errObj.error || `Request failed (${res.status})`, res.status, json);
  }
  return json as T;
}

export const api = {
  authStatus: () =>
    request<{
      needsTeacherSetup: boolean;
      teacherPasscodeConfigured: boolean;
      hasTeacher: boolean;
    }>('/api/auth/status'),

  registerStudent: (payload: { fullName: string; email: string; password: string }) =>
    request<{ user: SafeUser; token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  setupTeacher: (payload: { fullName: string; email: string; password: string }) =>
    request<{ user: SafeUser; token: string }>('/api/auth/setup-teacher', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { email?: string; password?: string; passcode?: string }) =>
    request<{ user: SafeUser; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  me: () => request<{ user: SafeUser }>('/api/auth/me'),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  listSubjects: () => request<{ subjects: SubjectSummary[] }>('/api/subjects'),

  getSubjectDetail: (subjectId: string) =>
    request<{ subject: SubjectDetail }>(`/api/subjects/${encodeURIComponent(subjectId)}`),

  studentDashboard: () =>
    request<{ subjects: StudentSubjectProgress[] }>('/api/student/dashboard'),

  nextQuestion: (subjectId: string) =>
    request<NextQuestionResponse>(
      `/api/student/subjects/${encodeURIComponent(subjectId)}/next-question`
    ),

  submitAttempt: (
    subjectId: string,
    payload: { questionId: string; selectedIndex: number; eigScore?: number }
  ) =>
    request<AttemptResultResponse>(
      `/api/student/subjects/${encodeURIComponent(subjectId)}/attempt`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  studentReports: (subjectId?: string) => {
    const query = subjectId && subjectId !== 'all' ? `?subjectId=${encodeURIComponent(subjectId)}` : '';
    return request<{
      conceptMastery: ConceptMasteryDetail[];
      misconceptions: StudentMisconceptionRecord[];
      attempts: AttemptHistoryRow[];
      cycles: CycleHistoryRow[];
    }>(`/api/student/reports${query}`);
  },

  teacherOverview: () => request<TeacherDashboardOverview>('/api/teacher/overview'),

  teacherQuestions: (filters: { subjectId?: string; status?: string; search?: string }) => {
    const params = new URLSearchParams();
    if (filters.subjectId && filters.subjectId !== 'all') params.set('subjectId', filters.subjectId);
    if (filters.status && filters.status !== 'all') params.set('status', filters.status);
    if (filters.search?.trim()) params.set('search', filters.search.trim());
    const qs = params.toString();
    return request<{ questions: QuestionRecord[] }>(`/api/teacher/questions${qs ? `?${qs}` : ''}`);
  },

  reviewQuestion: (
    questionId: string,
    payload: { status: 'approved' | 'rejected' | 'pending'; reviewNote?: string }
  ) =>
    request<{ question: QuestionRecord }>(
      `/api/teacher/questions/${encodeURIComponent(questionId)}/review`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  createManualQuestion: (payload: {
    subjectId: string;
    topicId: string;
    conceptId: string;
    difficulty: number;
    prompt: string;
    options: string[];
    correctIndex: number;
    explanation: string;
    sourceReference: string;
    approveImmediately: boolean;
  }) =>
    request<{ question: QuestionRecord }>('/api/teacher/questions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  teacherReferences: (subjectId?: string) => {
    const qs = subjectId && subjectId !== 'all' ? `?subjectId=${encodeURIComponent(subjectId)}` : '';
    return request<{ references: ReferenceMaterialRecord[] }>(`/api/teacher/references${qs}`);
  },

  generateFromReference: (payload: {
    subjectId: string;
    title: string;
    sourceLabel: string;
    contentText?: string;
    fileName?: string | null;
    documentBase64?: string;
    documentMimeType?: string;
    count: number;
  }) =>
    request<{
      reference: ReferenceMaterialRecord;
      generatedCount: number;
      addedPendingQuestions: QuestionRecord[];
      skippedDuplicates: Array<{ prompt: string; reason: string; matchedQuestionId?: string }>;
    }>('/api/teacher/references/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  teacherStudentReports: (studentId: string, subjectId?: string) => {
    const qs = subjectId && subjectId !== 'all' ? `?subjectId=${encodeURIComponent(subjectId)}` : '';
    return request<{
      conceptMastery: ConceptMasteryDetail[];
      misconceptions: StudentMisconceptionRecord[];
      attempts: AttemptHistoryRow[];
      cycles: CycleHistoryRow[];
    }>(`/api/teacher/students/${encodeURIComponent(studentId)}/reports${qs}`);
  },
};
