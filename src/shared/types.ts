export type UserRole = 'student' | 'teacher';

export type QuestionStatus = 'approved' | 'pending' | 'rejected';

export type DifficultyLevel = 1 | 2 | 3 | 4 | 5;

export interface SafeUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  createdAt: string;
}

export interface ConceptRecord {
  id: string;
  subjectId: string;
  topicId: string;
  name: string;
  description: string;
  pL0: number;
  pT: number;
  pS: number;
  pG: number;
}

export interface TopicRecord {
  id: string;
  subjectId: string;
  name: string;
  description: string;
  orderIndex: number;
  concepts: ConceptRecord[];
}

export interface SubjectSummary {
  id: string;
  name: string;
  code: string;
  description: string;
  accentHex: string;
  topicCount: number;
  conceptCount: number;
  approvedCount: number;
  pendingCount: number;
  rejectedCount: number;
  referenceCount: number;
}

export interface SubjectDetail extends SubjectSummary {
  topics: TopicRecord[];
}

export interface MisconceptionOptionMap {
  [optionIndex: string]: {
    tag: string;
    description: string;
  };
}

export interface QuestionRecord {
  id: string;
  subjectId: string;
  topicId: string;
  conceptId: string;
  topicName?: string;
  conceptName?: string;
  difficulty: DifficultyLevel;
  prompt: string;
  options: string[];
  correctIndex: number;
  misconceptions: MisconceptionOptionMap;
  explanation: string;
  sourceReference: string;
  status: QuestionStatus;
  origin: 'starter' | 'ai_generated' | 'manual';
  reviewNote?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
}

export interface StudentQuestionPayload {
  id: string;
  subjectId: string;
  subjectName: string;
  topicId: string;
  topicName: string;
  conceptId: string;
  conceptName: string;
  difficulty: DifficultyLevel;
  prompt: string;
  options: string[];
  sourceReference: string;
  origin: 'starter' | 'ai_generated' | 'manual';
}

export interface CycleState {
  studentId: string;
  subjectId: string;
  currentCycle: number;
  eligibleTotal: number;
  attemptedInCycle: number;
  remainingInCycle: number;
  completionRatio: number;
  completedCycles: number;
  totalHistoricalAttempts: number;
  totalHistoricalCorrect: number;
  historicalAccuracy: number;
  cycleJustAdvanced?: boolean;
  lastCompletedCycle?: number | null;
}

export interface AdaptiveSelectionMeta {
  priorMastery: number;
  predictedCorrect: number;
  eigScore: number;
  selectionReason: string;
  eligiblePoolSize: number;
  filteredOutInCycle: number;
  activeMisconceptionOnConcept: boolean;
}

export interface NextQuestionResponse {
  emptyBank: boolean;
  message?: string;
  question: StudentQuestionPayload | null;
  cycle: CycleState;
  adaptive: AdaptiveSelectionMeta | null;
}

export interface AttemptResultResponse {
  attemptId: string;
  questionId: string;
  cycleNumber: number;
  selectedIndex: number;
  correctIndex: number;
  isCorrect: boolean;
  explanation: string;
  sourceReference: string;
  bktBefore: number;
  bktAfter: number;
  predictedCorrect: number;
  eigScore: number;
  misconception: {
    tag: string;
    description: string;
    occurrences: number;
    isRepeated: boolean;
  } | null;
  cycle: CycleState;
  cycleCompletedByThisAttempt: boolean;
  nextCycleNumber: number;
}

export interface StudentSubjectProgress {
  subject: SubjectSummary;
  cycle: CycleState;
  averageMastery: number;
  masteredConcepts: number;
  totalConcepts: number;
  activeMisconceptions: number;
}

export interface ConceptMasteryDetail {
  conceptId: string;
  conceptName: string;
  topicId: string;
  topicName: string;
  pMastery: number;
  attempts: number;
  correctCount: number;
  accuracy: number;
  status: 'mastered' | 'developing' | 'needs_focus' | 'unstarted';
  lastUpdated: string | null;
}

export interface StudentMisconceptionRecord {
  id: string;
  subjectId: string;
  subjectName: string;
  conceptId: string;
  conceptName: string;
  tag: string;
  description: string;
  occurrences: number;
  correctStreak: number;
  status: 'active' | 'improving' | 'resolved';
  lastSeen: string;
}

export interface AttemptHistoryRow {
  id: string;
  questionId: string;
  subjectId: string;
  subjectName: string;
  topicName: string;
  conceptName: string;
  cycleNumber: number;
  prompt: string;
  selectedOption: string;
  correctOption: string;
  isCorrect: boolean;
  bktBefore: number;
  bktAfter: number;
  predictedCorrect: number;
  eigScore: number;
  misconceptionTag: string | null;
  attemptedAt: string;
}

export interface CycleHistoryRow {
  id: string;
  subjectId: string;
  subjectName: string;
  cycleNumber: number;
  questionsCompleted: number;
  correctCount: number;
  accuracy: number;
  completedAt: string;
}

export interface ReferenceMaterialRecord {
  id: string;
  subjectId: string;
  subjectName?: string;
  title: string;
  fileName: string | null;
  mimeType: string;
  sourceLabel: string;
  charCount: number;
  contentPreview: string;
  questionsGenerated: number;
  uploadedBy: string;
  createdAt: string;
}

export interface TeacherStudentCycleRow {
  studentId: string;
  fullName: string;
  email: string;
  subjectId: string;
  subjectName: string;
  currentCycle: number;
  eligibleTotal: number;
  attemptedInCycle: number;
  remainingInCycle: number;
  completedCycles: number;
  totalAttempts: number;
  totalCorrect: number;
  accuracy: number;
  averageMastery: number;
  activeMisconceptions: number;
  lastAttemptAt: string | null;
}

export interface TeacherDashboardOverview {
  subjects: SubjectSummary[];
  totals: {
    students: number;
    approvedQuestions: number;
    pendingQuestions: number;
    rejectedQuestions: number;
    totalAttempts: number;
    referenceMaterials: number;
  };
  studentCycles: TeacherStudentCycleRow[];
}
