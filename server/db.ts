import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  buildSemanticSignature,
  checkDuplicateQuestion,
  selectBestAdaptiveQuestion,
  updateBktMastery,
  type BktParams,
} from './adaptive.ts';
import {
  SEED_CONCEPTS,
  SEED_QUESTIONS,
  SEED_REFERENCES,
  SEED_SUBJECTS,
  SEED_TOPICS,
} from './seedData.ts';
import type {
  AttemptHistoryRow,
  AttemptResultResponse,
  ConceptMasteryDetail,
  CycleHistoryRow,
  CycleState,
  DifficultyLevel,
  MisconceptionOptionMap,
  NextQuestionResponse,
  QuestionRecord,
  QuestionStatus,
  ReferenceMaterialRecord,
  SafeUser,
  StudentMisconceptionRecord,
  StudentSubjectProgress,
  SubjectDetail,
  SubjectSummary,
  TeacherDashboardOverview,
  TeacherStudentCycleRow,
  UserRole,
} from '../src/shared/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DEFAULT_DB_PATH = path.join(DATA_DIR, 'scholara.sqlite');

let activeDb: DatabaseSync | null = null;
let activeDbPath: string = DEFAULT_DB_PATH;

export function getDb(): DatabaseSync {
  if (!activeDb) {
    initDatabase(activeDbPath);
  }
  return activeDb!;
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, hex] = storedHash.split(':');
  if (!salt || !hex) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hex, 'hex');
  if (candidate.length !== expected.length) return false;
  return timingSafeEqual(candidate, expected);
}

function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

function nowIso(): string {
  return new Date().toISOString();
}

function uid(prefix: string): string {
  return `${prefix}-${randomBytes(6).toString('hex')}`;
}

function withTransaction<T>(fn: () => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback failure if already rolled back
    }
    throw err;
  }
}

export function initDatabase(dbPath: string = DEFAULT_DB_PATH): DatabaseSync {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  if (activeDb) {
    try {
      activeDb.close();
    } catch {
      // ignore close errors
    }
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL COLLATE NOCASE,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('student', 'teacher')),
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      description TEXT NOT NULL,
      accent_hex TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS topics (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      order_index INTEGER NOT NULL,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS concepts (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL,
      topic_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      p_l0 REAL NOT NULL DEFAULT 0.25,
      p_t REAL NOT NULL DEFAULT 0.14,
      p_s REAL NOT NULL DEFAULT 0.12,
      p_g REAL NOT NULL DEFAULT 0.25,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE,
      FOREIGN KEY (topic_id) REFERENCES topics(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reference_materials (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL,
      title TEXT NOT NULL,
      file_name TEXT,
      mime_type TEXT NOT NULL,
      source_label TEXT NOT NULL,
      content_text TEXT NOT NULL,
      questions_generated INTEGER NOT NULL DEFAULT 0,
      uploaded_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS questions (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL,
      topic_id TEXT NOT NULL,
      concept_id TEXT NOT NULL,
      difficulty INTEGER NOT NULL CHECK (difficulty BETWEEN 1 AND 5),
      prompt TEXT NOT NULL,
      options_json TEXT NOT NULL,
      correct_index INTEGER NOT NULL CHECK (correct_index BETWEEN 0 AND 3),
      misconceptions_json TEXT NOT NULL DEFAULT '{}',
      explanation TEXT NOT NULL,
      source_reference TEXT NOT NULL,
      semantic_signature TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('approved', 'pending', 'rejected')),
      origin TEXT NOT NULL CHECK (origin IN ('starter', 'ai_generated', 'manual')),
      review_note TEXT,
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE,
      FOREIGN KEY (topic_id) REFERENCES topics(id) ON DELETE CASCADE,
      FOREIGN KEY (concept_id) REFERENCES concepts(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_questions_subject_status ON questions(subject_id, status);
    CREATE INDEX IF NOT EXISTS idx_questions_concept ON questions(concept_id);

    CREATE TABLE IF NOT EXISTS student_subject_cycles (
      student_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      current_cycle INTEGER NOT NULL DEFAULT 1,
      started_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (student_id, subject_id),
      FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS question_attempts (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      question_id TEXT NOT NULL,
      cycle_number INTEGER NOT NULL,
      attempt_status TEXT NOT NULL DEFAULT 'attempted' CHECK (attempt_status = 'attempted'),
      selected_index INTEGER NOT NULL,
      is_correct INTEGER NOT NULL CHECK (is_correct IN (0, 1)),
      predicted_correct REAL NOT NULL,
      eig_score REAL NOT NULL,
      bkt_before REAL NOT NULL,
      bkt_after REAL NOT NULL,
      misconception_tag TEXT,
      attempted_at TEXT NOT NULL,
      UNIQUE (student_id, subject_id, question_id, cycle_number),
      FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE,
      FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_attempts_student_subject_cycle
      ON question_attempts(student_id, subject_id, cycle_number);
    CREATE INDEX IF NOT EXISTS idx_attempts_student_time
      ON question_attempts(student_id, attempted_at DESC);

    CREATE TABLE IF NOT EXISTS cycle_history (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      cycle_number INTEGER NOT NULL,
      questions_completed INTEGER NOT NULL,
      correct_count INTEGER NOT NULL,
      accuracy REAL NOT NULL,
      completed_at TEXT NOT NULL,
      UNIQUE (student_id, subject_id, cycle_number),
      FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS student_concept_mastery (
      student_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      concept_id TEXT NOT NULL,
      p_mastery REAL NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      correct_count INTEGER NOT NULL DEFAULT 0,
      last_updated TEXT NOT NULL,
      PRIMARY KEY (student_id, concept_id),
      FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE,
      FOREIGN KEY (concept_id) REFERENCES concepts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS student_misconceptions (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      concept_id TEXT NOT NULL,
      tag TEXT NOT NULL,
      description TEXT NOT NULL,
      occurrences INTEGER NOT NULL DEFAULT 1,
      correct_streak INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK (status IN ('active', 'improving', 'resolved')),
      last_seen TEXT NOT NULL,
      UNIQUE (student_id, concept_id, tag),
      FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE,
      FOREIGN KEY (concept_id) REFERENCES concepts(id) ON DELETE CASCADE
    );
  `);

  activeDb = db;
  activeDbPath = dbPath;
  seedInitialCurriculum();
  return db;
}

function seedInitialCurriculum(): void {
  const db = getDb();
  const timestamp = nowIso();

  const insertSubject = db.prepare(`
    INSERT OR IGNORE INTO subjects (id, name, code, description, accent_hex)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const s of SEED_SUBJECTS) {
    insertSubject.run(s.id, s.name, s.code, s.description, s.accentHex);
  }

  const insertTopic = db.prepare(`
    INSERT OR IGNORE INTO topics (id, subject_id, name, description, order_index)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const t of SEED_TOPICS) {
    insertTopic.run(t.id, t.subjectId, t.name, t.description, t.orderIndex);
  }

  const insertConcept = db.prepare(`
    INSERT OR IGNORE INTO concepts (id, subject_id, topic_id, name, description, p_l0, p_t, p_s, p_g)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const c of SEED_CONCEPTS) {
    insertConcept.run(c.id, c.subjectId, c.topicId, c.name, c.description, c.pL0, c.pT, c.pS, c.pG);
  }

  const insertRef = db.prepare(`
    INSERT OR IGNORE INTO reference_materials
      (id, subject_id, title, file_name, mime_type, source_label, content_text, questions_generated, uploaded_by, created_at)
    VALUES (?, ?, ?, NULL, 'text/plain', ?, ?, 12, 'System Curriculum Seed', ?)
  `);
  for (const r of SEED_REFERENCES) {
    insertRef.run(r.id, r.subjectId, r.title, r.sourceLabel, r.contentText, timestamp);
  }

  const insertQuestion = db.prepare(`
    INSERT OR IGNORE INTO questions (
      id, subject_id, topic_id, concept_id, difficulty, prompt, options_json,
      correct_index, misconceptions_json, explanation, source_reference,
      semantic_signature, status, origin, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const q of SEED_QUESTIONS) {
    const sig = buildSemanticSignature(q.prompt, q.options[q.correctIndex]);
    insertQuestion.run(
      q.id,
      q.subjectId,
      q.topicId,
      q.conceptId,
      q.difficulty,
      q.prompt,
      JSON.stringify(q.options),
      q.correctIndex,
      JSON.stringify(q.misconceptions),
      q.explanation,
      q.sourceReference,
      sig,
      q.status,
      q.origin,
      timestamp
    );
  }
}

/* ---------- Auth & Sessions ---------- */

export function hasTeacherAccount(): boolean {
  const row = getDb()
    .prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'teacher'")
    .get() as { cnt: number };
  return row.cnt > 0;
}

export function isTeacherPasscodeConfigured(): boolean {
  return Boolean(process.env.TEACHER_PASSCODE && process.env.TEACHER_PASSCODE.trim().length > 0);
}

export function getAuthBootstrapStatus(): {
  needsTeacherSetup: boolean;
  teacherPasscodeConfigured: boolean;
  hasTeacher: boolean;
} {
  const hasTeacher = hasTeacherAccount();
  const passcodeConfigured = isTeacherPasscodeConfigured();
  return {
    needsTeacherSetup: !hasTeacher && !passcodeConfigured,
    teacherPasscodeConfigured: passcodeConfigured,
    hasTeacher,
  };
}

export function createUser(params: {
  email: string;
  fullName: string;
  password: string;
  role: UserRole;
}): SafeUser {
  const db = getDb();
  const id = uid(params.role === 'teacher' ? 'tch' : 'stu');
  const email = params.email.trim().toLowerCase();
  const fullName = params.fullName.trim();
  const createdAt = nowIso();
  const passwordHash = hashPassword(params.password);

  db.prepare(`
    INSERT INTO users (id, email, full_name, role, password_hash, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, email, fullName, params.role, passwordHash, createdAt);

  return { id, email, fullName, role: params.role, createdAt };
}

export function claimFirstTeacherAccount(params: {
  email: string;
  fullName: string;
  password: string;
}): SafeUser {
  return withTransaction(() => {
    const existing = getDb()
      .prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'teacher'")
      .get() as { cnt: number };
    if (existing.cnt > 0) {
      throw new Error('TEACHER_ALREADY_CLAIMED');
    }
    return createUser({ ...params, role: 'teacher' });
  });
}

export function verifyUserCredentials(email: string, password: string): SafeUser | null {
  const normalized = email.trim().toLowerCase();
  const row = getDb()
    .prepare(
      'SELECT id, email, full_name, role, password_hash, created_at FROM users WHERE email = ?'
    )
    .get(normalized) as
    | {
        id: string;
        email: string;
        full_name: string;
        role: UserRole;
        password_hash: string;
        created_at: string;
      }
    | undefined;

  if (!row) return null;
  if (!verifyPassword(password, row.password_hash)) return null;
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    createdAt: row.created_at,
  };
}

export function ensurePasscodeTeacherUser(): SafeUser {
  const db = getDb();
  const existing = db
    .prepare("SELECT id, email, full_name, role, created_at FROM users WHERE role = 'teacher' ORDER BY created_at ASC LIMIT 1")
    .get() as
    | { id: string; email: string; full_name: string; role: UserRole; created_at: string }
    | undefined;
  if (existing) {
    return {
      id: existing.id,
      email: existing.email,
      fullName: existing.full_name,
      role: existing.role,
      createdAt: existing.created_at,
    };
  }
  const randomPlaceholderHash = hashPassword(randomBytes(32).toString('hex'));
  const id = uid('tch');
  const createdAt = nowIso();
  const email = 'faculty@scholara.local';
  const fullName = 'Lead Instructor';
  db.prepare(`
    INSERT INTO users (id, email, full_name, role, password_hash, created_at)
    VALUES (?, ?, ?, 'teacher', ?, ?)
  `).run(id, email, fullName, randomPlaceholderHash, createdAt);
  return { id, email, fullName, role: 'teacher', createdAt };
}

export function createSession(userId: string): string {
  const rawToken = randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  getDb()
    .prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(tokenHash, userId, createdAt, expiresAt);
  return rawToken;
}

export function getUserBySessionToken(rawToken: string): SafeUser | null {
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const row = getDb()
    .prepare(`
      SELECT u.id, u.email, u.full_name, u.role, u.created_at, s.expires_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
    `)
    .get(tokenHash) as
    | {
        id: string;
        email: string;
        full_name: string;
        role: UserRole;
        created_at: string;
        expires_at: string;
      }
    | undefined;

  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    deleteSession(rawToken);
    return null;
  }
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    createdAt: row.created_at,
  };
}

export function deleteSession(rawToken: string): void {
  if (!rawToken) return;
  getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(rawToken));
}

/* ---------- Curriculum & Subjects ---------- */

export function listSubjects(): SubjectSummary[] {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT
        s.id,
        s.name,
        s.code,
        s.description,
        s.accent_hex,
        (SELECT COUNT(*) FROM topics t WHERE t.subject_id = s.id) AS topic_count,
        (SELECT COUNT(*) FROM concepts c WHERE c.subject_id = s.id) AS concept_count,
        (SELECT COUNT(*) FROM questions q WHERE q.subject_id = s.id AND q.status = 'approved') AS approved_count,
        (SELECT COUNT(*) FROM questions q WHERE q.subject_id = s.id AND q.status = 'pending') AS pending_count,
        (SELECT COUNT(*) FROM questions q WHERE q.subject_id = s.id AND q.status = 'rejected') AS rejected_count,
        (SELECT COUNT(*) FROM reference_materials r WHERE r.subject_id = s.id) AS reference_count
      FROM subjects s
      ORDER BY s.rowid ASC
    `)
    .all() as Array<{
    id: string;
    name: string;
    code: string;
    description: string;
    accent_hex: string;
    topic_count: number;
    concept_count: number;
    approved_count: number;
    pending_count: number;
    rejected_count: number;
    reference_count: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    code: r.code,
    description: r.description,
    accentHex: r.accent_hex,
    topicCount: Number(r.topic_count),
    conceptCount: Number(r.concept_count),
    approvedCount: Number(r.approved_count),
    pendingCount: Number(r.pending_count),
    rejectedCount: Number(r.rejected_count),
    referenceCount: Number(r.reference_count),
  }));
}

export function getSubjectDetail(subjectId: string): SubjectDetail | null {
  const summary = listSubjects().find((s) => s.id === subjectId);
  if (!summary) return null;
  const db = getDb();
  const topicRows = db
    .prepare('SELECT id, subject_id, name, description, order_index FROM topics WHERE subject_id = ? ORDER BY order_index ASC')
    .all(subjectId) as Array<{
    id: string;
    subject_id: string;
    name: string;
    description: string;
    order_index: number;
  }>;
  const conceptRows = db
    .prepare('SELECT id, subject_id, topic_id, name, description, p_l0, p_t, p_s, p_g FROM concepts WHERE subject_id = ?')
    .all(subjectId) as Array<{
    id: string;
    subject_id: string;
    topic_id: string;
    name: string;
    description: string;
    p_l0: number;
    p_t: number;
    p_s: number;
    p_g: number;
  }>;

  return {
    ...summary,
    topics: topicRows.map((t) => ({
      id: t.id,
      subjectId: t.subject_id,
      name: t.name,
      description: t.description,
      orderIndex: t.order_index,
      concepts: conceptRows
        .filter((c) => c.topic_id === t.id)
        .map((c) => ({
          id: c.id,
          subjectId: c.subject_id,
          topicId: c.topic_id,
          name: c.name,
          description: c.description,
          pL0: c.p_l0,
          pT: c.p_t,
          pS: c.p_s,
          pG: c.p_g,
        })),
    })),
  };
}

/* ---------- Question Cycle & Strict No-Repetition ---------- */

function ensureCycleRow(studentId: string, subjectId: string): number {
  const db = getDb();
  const ts = nowIso();
  db.prepare(`
    INSERT OR IGNORE INTO student_subject_cycles (student_id, subject_id, current_cycle, started_at, updated_at)
    VALUES (?, ?, 1, ?, ?)
  `).run(studentId, subjectId, ts, ts);
  const row = db
    .prepare('SELECT current_cycle FROM student_subject_cycles WHERE student_id = ? AND subject_id = ?')
    .get(studentId, subjectId) as { current_cycle: number };
  return row.current_cycle;
}

function buildCycleStateInternal(
  studentId: string,
  subjectId: string,
  extra?: { cycleJustAdvanced?: boolean; lastCompletedCycle?: number | null }
): CycleState {
  const db = getDb();
  const currentCycle = ensureCycleRow(studentId, subjectId);

  const eligibleRow = db
    .prepare("SELECT COUNT(*) as cnt FROM questions WHERE subject_id = ? AND status = 'approved'")
    .get(subjectId) as { cnt: number };
  const eligibleTotal = Number(eligibleRow.cnt);

  // Only count distinct approved questions attempted in the current cycle
  const attemptedRow = db
    .prepare(`
      SELECT COUNT(DISTINCT qa.question_id) as cnt
      FROM question_attempts qa
      JOIN questions q ON q.id = qa.question_id
      WHERE qa.student_id = ? AND qa.subject_id = ? AND qa.cycle_number = ? AND q.status = 'approved'
    `)
    .get(studentId, subjectId, currentCycle) as { cnt: number };
  const attemptedInCycle = Number(attemptedRow.cnt);
  const remainingInCycle = Math.max(0, eligibleTotal - attemptedInCycle);

  const completedRow = db
    .prepare('SELECT COUNT(*) as cnt FROM cycle_history WHERE student_id = ? AND subject_id = ?')
    .get(studentId, subjectId) as { cnt: number };

  const histRow = db
    .prepare(`
      SELECT COUNT(*) as total, COALESCE(SUM(is_correct), 0) as correct
      FROM question_attempts
      WHERE student_id = ? AND subject_id = ?
    `)
    .get(studentId, subjectId) as { total: number; correct: number };

  const totalHistoricalAttempts = Number(histRow.total);
  const totalHistoricalCorrect = Number(histRow.correct);

  return {
    studentId,
    subjectId,
    currentCycle,
    eligibleTotal,
    attemptedInCycle,
    remainingInCycle,
    completionRatio: eligibleTotal > 0 ? Number((attemptedInCycle / eligibleTotal).toFixed(4)) : 0,
    completedCycles: Number(completedRow.cnt),
    totalHistoricalAttempts,
    totalHistoricalCorrect,
    historicalAccuracy:
      totalHistoricalAttempts > 0
        ? Number((totalHistoricalCorrect / totalHistoricalAttempts).toFixed(4))
        : 0,
    cycleJustAdvanced: extra?.cycleJustAdvanced ?? false,
    lastCompletedCycle: extra?.lastCompletedCycle ?? null,
  };
}

function recordCycleCompletionAndAdvance(
  studentId: string,
  subjectId: string,
  completedCycle: number
): number {
  const db = getDb();
  const stats = db
    .prepare(`
      SELECT COUNT(*) as total, COALESCE(SUM(is_correct), 0) as correct
      FROM question_attempts
      WHERE student_id = ? AND subject_id = ? AND cycle_number = ?
    `)
    .get(studentId, subjectId, completedCycle) as { total: number; correct: number };

  const total = Number(stats.total);
  const correct = Number(stats.correct);
  const accuracy = total > 0 ? Number((correct / total).toFixed(4)) : 0;
  const ts = nowIso();

  db.prepare(`
    INSERT OR IGNORE INTO cycle_history
      (id, student_id, subject_id, cycle_number, questions_completed, correct_count, accuracy, completed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(uid('cyc'), studentId, subjectId, completedCycle, total, correct, accuracy, ts);

  const nextCycle = completedCycle + 1;
  db.prepare(`
    UPDATE student_subject_cycles
    SET current_cycle = ?, updated_at = ?
    WHERE student_id = ? AND subject_id = ?
  `).run(nextCycle, ts, studentId, subjectId);

  return nextCycle;
}

export function getNextAdaptiveQuestion(
  studentId: string,
  subjectId: string
): NextQuestionResponse {
  return withTransaction(() => {
    const db = getDb();
    const subject = db
      .prepare('SELECT id, name FROM subjects WHERE id = ?')
      .get(subjectId) as { id: string; name: string } | undefined;
    if (!subject) {
      throw new Error('SUBJECT_NOT_FOUND');
    }

    let currentCycle = ensureCycleRow(studentId, subjectId);
    const approvedRows = db
      .prepare(`
        SELECT q.id, q.subject_id, q.topic_id, q.concept_id, q.difficulty, q.prompt,
               q.options_json, q.source_reference, q.origin,
               t.name AS topic_name, c.name AS concept_name
        FROM questions q
        JOIN topics t ON t.id = q.topic_id
        JOIN concepts c ON c.id = q.concept_id
        WHERE q.subject_id = ? AND q.status = 'approved'
      `)
      .all(subjectId) as Array<{
      id: string;
      subject_id: string;
      topic_id: string;
      concept_id: string;
      difficulty: DifficultyLevel;
      prompt: string;
      options_json: string;
      source_reference: string;
      origin: 'starter' | 'ai_generated' | 'manual';
      topic_name: string;
      concept_name: string;
    }>;

    if (approvedRows.length === 0) {
      const cycle = buildCycleStateInternal(studentId, subjectId);
      return {
        emptyBank: true,
        message: 'No teacher-approved questions are available for this subject yet.',
        question: null,
        cycle,
        adaptive: null,
      };
    }

    let attemptedIds = new Set(
      (
        db
          .prepare(
            'SELECT question_id FROM question_attempts WHERE student_id = ? AND subject_id = ? AND cycle_number = ?'
          )
          .all(studentId, subjectId, currentCycle) as Array<{ question_id: string }>
      ).map((r) => r.question_id)
    );

    // PRIORITY 1: Filter strictly to unattempted questions in current cycle
    let eligible = approvedRows.filter((q) => !attemptedIds.has(q.id));
    let cycleJustAdvanced = false;
    let lastCompletedCycle: number | null = null;

    // PRIORITY 4: If no eligible questions remain, automatically advance cycle
    if (eligible.length === 0) {
      lastCompletedCycle = currentCycle;
      currentCycle = recordCycleCompletionAndAdvance(studentId, subjectId, currentCycle);
      cycleJustAdvanced = true;
      attemptedIds = new Set();
      eligible = approvedRows;
    }

    // Load concept BKT parameters and student mastery
    const conceptRows = db
      .prepare('SELECT id, p_l0, p_t, p_s, p_g FROM concepts WHERE subject_id = ?')
      .all(subjectId) as Array<{
      id: string;
      p_l0: number;
      p_t: number;
      p_s: number;
      p_g: number;
    }>;
    const paramsByConcept = new Map<string, BktParams>();
    for (const c of conceptRows) {
      paramsByConcept.set(c.id, { pL0: c.p_l0, pT: c.p_t, pS: c.p_s, pG: c.p_g });
    }

    const masteryRows = db
      .prepare('SELECT concept_id, p_mastery, attempts FROM student_concept_mastery WHERE student_id = ? AND subject_id = ?')
      .all(studentId, subjectId) as Array<{
      concept_id: string;
      p_mastery: number;
      attempts: number;
    }>;
    const masteryByConcept = new Map<string, { pMastery: number; attempts: number }>();
    for (const m of masteryRows) {
      masteryByConcept.set(m.concept_id, {
        pMastery: m.p_mastery,
        attempts: m.attempts,
      });
    }

    const activeMiscRows = db
      .prepare(
        "SELECT DISTINCT concept_id FROM student_misconceptions WHERE student_id = ? AND subject_id = ? AND status = 'active'"
      )
      .all(studentId, subjectId) as Array<{ concept_id: string }>;
    const activeMisconceptionConcepts = new Set(activeMiscRows.map((r) => r.concept_id));

    const recentAttempt = db
      .prepare(`
        SELECT q.concept_id
        FROM question_attempts qa
        JOIN questions q ON q.id = qa.question_id
        WHERE qa.student_id = ? AND qa.subject_id = ?
        ORDER BY qa.attempted_at DESC
        LIMIT 1
      `)
      .get(studentId, subjectId) as { concept_id: string } | undefined;

    // PRIORITY 2 & 3: Select highest-EIG question strictly from the unattempted eligible pool
    const best = selectBestAdaptiveQuestion(
      eligible.map((q) => ({ id: q.id, conceptId: q.concept_id, difficulty: q.difficulty })),
      masteryByConcept,
      paramsByConcept,
      activeMisconceptionConcepts,
      recentAttempt?.concept_id ?? null
    )!;

    const chosen = eligible.find((q) => q.id === best.questionId)!;
    const cycle = buildCycleStateInternal(studentId, subjectId, {
      cycleJustAdvanced,
      lastCompletedCycle,
    });

    return {
      emptyBank: false,
      question: {
        id: chosen.id,
        subjectId: chosen.subject_id,
        subjectName: subject.name,
        topicId: chosen.topic_id,
        topicName: chosen.topic_name,
        conceptId: chosen.concept_id,
        conceptName: chosen.concept_name,
        difficulty: chosen.difficulty,
        prompt: chosen.prompt,
        options: JSON.parse(chosen.options_json) as string[],
        sourceReference: chosen.source_reference,
        origin: chosen.origin,
      },
      cycle,
      adaptive: {
        priorMastery: best.priorMastery,
        predictedCorrect: best.predictedCorrect,
        eigScore: best.eigScore,
        selectionReason: best.selectionReason,
        eligiblePoolSize: eligible.length,
        filteredOutInCycle: approvedRows.length - eligible.length,
        activeMisconceptionOnConcept: best.activeMisconceptionOnConcept,
      },
    };
  });
}

export function submitQuestionAttempt(params: {
  studentId: string;
  subjectId: string;
  questionId: string;
  selectedIndex: number;
  eigScore?: number;
}): AttemptResultResponse {
  return withTransaction(() => {
    const db = getDb();
    const { studentId, subjectId, questionId, selectedIndex } = params;

    if (!Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex > 3) {
      throw new Error('INVALID_OPTION');
    }

    const question = db
      .prepare(`
        SELECT q.id, q.subject_id, q.concept_id, q.difficulty, q.options_json,
               q.correct_index, q.misconceptions_json, q.explanation, q.source_reference, q.status,
               c.p_l0, c.p_t, c.p_s, c.p_g
        FROM questions q
        JOIN concepts c ON c.id = q.concept_id
        WHERE q.id = ? AND q.subject_id = ?
      `)
      .get(questionId, subjectId) as
      | {
          id: string;
          subject_id: string;
          concept_id: string;
          difficulty: DifficultyLevel;
          options_json: string;
          correct_index: number;
          misconceptions_json: string;
          explanation: string;
          source_reference: string;
          status: QuestionStatus;
          p_l0: number;
          p_t: number;
          p_s: number;
          p_g: number;
        }
      | undefined;

    if (!question) {
      throw new Error('QUESTION_NOT_FOUND');
    }
    if (question.status !== 'approved') {
      throw new Error('QUESTION_NOT_APPROVED');
    }

    const currentCycle = ensureCycleRow(studentId, subjectId);

    // Pre-check current BKT state
    const masteryRow = db
      .prepare('SELECT p_mastery, attempts, correct_count FROM student_concept_mastery WHERE student_id = ? AND concept_id = ?')
      .get(studentId, question.concept_id) as
      | { p_mastery: number; attempts: number; correct_count: number }
      | undefined;

    const bktParams: BktParams = {
      pL0: question.p_l0,
      pT: question.p_t,
      pS: question.p_s,
      pG: question.p_g,
    };
    const priorMastery = masteryRow ? masteryRow.p_mastery : bktParams.pL0;
    const isCorrect = selectedIndex === question.correct_index;

    const bkt = updateBktMastery(priorMastery, bktParams, question.difficulty, isCorrect);
    const eigScore = typeof params.eigScore === 'number' && Number.isFinite(params.eigScore)
      ? Number(params.eigScore.toFixed(5))
      : 0;

    // Identify distractor misconception if wrong
    const misconceptionMap = JSON.parse(question.misconceptions_json || '{}') as MisconceptionOptionMap;
    const matchedMisc = !isCorrect ? misconceptionMap[String(selectedIndex)] ?? null : null;
    const attemptId = uid('att');
    const ts = nowIso();

    // Atomic insert guarded by UNIQUE(student_id, subject_id, question_id, cycle_number)
    try {
      db.prepare(`
        INSERT INTO question_attempts (
          id, student_id, subject_id, question_id, cycle_number, attempt_status,
          selected_index, is_correct, predicted_correct, eig_score,
          bkt_before, bkt_after, misconception_tag, attempted_at
        ) VALUES (?, ?, ?, ?, ?, 'attempted', ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        attemptId,
        studentId,
        subjectId,
        questionId,
        currentCycle,
        selectedIndex,
        isCorrect ? 1 : 0,
        bkt.predictedCorrect,
        eigScore,
        bkt.priorMastery,
        bkt.updatedMastery,
        matchedMisc?.tag ?? null,
        ts
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('UNIQUE constraint failed')) {
        throw new Error('DUPLICATE_ATTEMPT_IN_CYCLE');
      }
      throw err;
    }

    // Update persistent BKT mastery
    const newAttempts = (masteryRow?.attempts ?? 0) + 1;
    const newCorrect = (masteryRow?.correct_count ?? 0) + (isCorrect ? 1 : 0);
    db.prepare(`
      INSERT INTO student_concept_mastery
        (student_id, subject_id, concept_id, p_mastery, attempts, correct_count, last_updated)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (student_id, concept_id) DO UPDATE SET
        p_mastery = excluded.p_mastery,
        attempts = excluded.attempts,
        correct_count = excluded.correct_count,
        last_updated = excluded.last_updated
    `).run(studentId, subjectId, question.concept_id, bkt.updatedMastery, newAttempts, newCorrect, ts);

    // Update misconception detection tracker
    let misconceptionResult: AttemptResultResponse['misconception'] = null;
    if (!isCorrect && matchedMisc) {
      const existingMisc = db
        .prepare('SELECT id, occurrences, status FROM student_misconceptions WHERE student_id = ? AND concept_id = ? AND tag = ?')
        .get(studentId, question.concept_id, matchedMisc.tag) as
        | { id: string; occurrences: number; status: string }
        | undefined;

      if (existingMisc) {
        const nextOcc = existingMisc.occurrences + 1;
        const nextStatus = nextOcc >= 2 ? 'active' : 'improving';
        db.prepare(`
          UPDATE student_misconceptions
          SET occurrences = ?, correct_streak = 0, status = ?, description = ?, last_seen = ?
          WHERE id = ?
        `).run(nextOcc, nextStatus, matchedMisc.description, ts, existingMisc.id);
        misconceptionResult = {
          tag: matchedMisc.tag,
          description: matchedMisc.description,
          occurrences: nextOcc,
          isRepeated: nextOcc >= 2,
        };
      } else {
        db.prepare(`
          INSERT INTO student_misconceptions
            (id, student_id, subject_id, concept_id, tag, description, occurrences, correct_streak, status, last_seen)
          VALUES (?, ?, ?, ?, ?, ?, 1, 0, 'improving', ?)
        `).run(uid('msc'), studentId, subjectId, question.concept_id, matchedMisc.tag, matchedMisc.description, ts);
        misconceptionResult = {
          tag: matchedMisc.tag,
          description: matchedMisc.description,
          occurrences: 1,
          isRepeated: false,
        };
      }
    } else if (isCorrect) {
      // Advance correct streak on active/improving misconceptions for this concept
      const conceptMiscs = db
        .prepare("SELECT id, correct_streak, status FROM student_misconceptions WHERE student_id = ? AND concept_id = ? AND status != 'resolved'")
        .all(studentId, question.concept_id) as Array<{
        id: string;
        correct_streak: number;
        status: string;
      }>;
      for (const m of conceptMiscs) {
        const nextStreak = m.correct_streak + 1;
        const nextStatus = nextStreak >= 2 ? 'resolved' : 'improving';
        db.prepare('UPDATE student_misconceptions SET correct_streak = ?, status = ?, last_seen = ? WHERE id = ?').run(
          nextStreak,
          nextStatus,
          ts,
          m.id
        );
      }
    }

    // Check if this attempt finished all approved questions in the current cycle
    const preAdvanceState = buildCycleStateInternal(studentId, subjectId);
    let cycleCompletedByThisAttempt = false;
    let nextCycleNumber = currentCycle;
    let finalCycleState = preAdvanceState;

    if (preAdvanceState.eligibleTotal > 0 && preAdvanceState.remainingInCycle === 0) {
      cycleCompletedByThisAttempt = true;
      nextCycleNumber = recordCycleCompletionAndAdvance(studentId, subjectId, currentCycle);
      finalCycleState = buildCycleStateInternal(studentId, subjectId, {
        cycleJustAdvanced: true,
        lastCompletedCycle: currentCycle,
      });
    }

    return {
      attemptId,
      questionId,
      cycleNumber: currentCycle,
      selectedIndex,
      correctIndex: question.correct_index,
      isCorrect,
      explanation: question.explanation,
      sourceReference: question.source_reference,
      bktBefore: bkt.priorMastery,
      bktAfter: bkt.updatedMastery,
      predictedCorrect: bkt.predictedCorrect,
      eigScore,
      misconception: misconceptionResult,
      cycle: finalCycleState,
      cycleCompletedByThisAttempt,
      nextCycleNumber,
    };
  });
}

/* ---------- Student Reports ---------- */

export function getStudentDashboard(studentId: string): StudentSubjectProgress[] {
  const db = getDb();
  const subjects = listSubjects();
  return subjects.map((subject) => {
    const cycle = buildCycleStateInternal(studentId, subject.id);
    const concepts = db
      .prepare('SELECT id, p_l0 FROM concepts WHERE subject_id = ?')
      .all(subject.id) as Array<{ id: string; p_l0: number }>;
    const masteries = db
      .prepare('SELECT concept_id, p_mastery FROM student_concept_mastery WHERE student_id = ? AND subject_id = ?')
      .all(studentId, subject.id) as Array<{ concept_id: string; p_mastery: number }>;
    const masteryMap = new Map(masteries.map((m) => [m.concept_id, m.p_mastery]));

    let sum = 0;
    let mastered = 0;
    for (const c of concepts) {
      const val = masteryMap.get(c.id) ?? c.p_l0;
      sum += val;
      if (val >= 0.8) mastered++;
    }
    const miscRow = db
      .prepare("SELECT COUNT(*) as cnt FROM student_misconceptions WHERE student_id = ? AND subject_id = ? AND status = 'active'")
      .get(studentId, subject.id) as { cnt: number };

    return {
      subject,
      cycle,
      averageMastery: concepts.length > 0 ? Number((sum / concepts.length).toFixed(4)) : 0,
      masteredConcepts: mastered,
      totalConcepts: concepts.length,
      activeMisconceptions: Number(miscRow.cnt),
    };
  });
}

export function getStudentReports(
  studentId: string,
  subjectId?: string
): {
  conceptMastery: ConceptMasteryDetail[];
  misconceptions: StudentMisconceptionRecord[];
  attempts: AttemptHistoryRow[];
  cycles: CycleHistoryRow[];
} {
  const db = getDb();
  const subjectFilter = subjectId && subjectId !== 'all' ? subjectId : null;

  const conceptRows = db
    .prepare(`
      SELECT c.id, c.name, c.topic_id, t.name AS topic_name, c.p_l0,
             m.p_mastery, m.attempts, m.correct_count, m.last_updated
      FROM concepts c
      JOIN topics t ON t.id = c.topic_id
      LEFT JOIN student_concept_mastery m ON m.concept_id = c.id AND m.student_id = ?
      ${subjectFilter ? 'WHERE c.subject_id = ?' : ''}
      ORDER BY c.subject_id, t.order_index, c.name
    `)
    .all(...(subjectFilter ? [studentId, subjectFilter] : [studentId])) as Array<{
    id: string;
    name: string;
    topic_id: string;
    topic_name: string;
    p_l0: number;
    p_mastery: number | null;
    attempts: number | null;
    correct_count: number | null;
    last_updated: string | null;
  }>;

  const conceptMastery: ConceptMasteryDetail[] = conceptRows.map((r) => {
    const pMastery = r.p_mastery ?? r.p_l0;
    const attempts = Number(r.attempts ?? 0);
    const correctCount = Number(r.correct_count ?? 0);
    const status =
      attempts === 0
        ? 'unstarted'
        : pMastery >= 0.8
          ? 'mastered'
          : pMastery >= 0.5
            ? 'developing'
            : 'needs_focus';
    return {
      conceptId: r.id,
      conceptName: r.name,
      topicId: r.topic_id,
      topicName: r.topic_name,
      pMastery: Number(pMastery.toFixed(4)),
      attempts,
      correctCount,
      accuracy: attempts > 0 ? Number((correctCount / attempts).toFixed(4)) : 0,
      status,
      lastUpdated: r.last_updated,
    };
  });

  const miscRows = db
    .prepare(`
      SELECT m.id, m.subject_id, s.name AS subject_name, m.concept_id, c.name AS concept_name,
             m.tag, m.description, m.occurrences, m.correct_streak, m.status, m.last_seen
      FROM student_misconceptions m
      JOIN subjects s ON s.id = m.subject_id
      JOIN concepts c ON c.id = m.concept_id
      WHERE m.student_id = ? ${subjectFilter ? 'AND m.subject_id = ?' : ''}
      ORDER BY CASE m.status WHEN 'active' THEN 0 WHEN 'improving' THEN 1 ELSE 2 END, m.occurrences DESC, m.last_seen DESC
    `)
    .all(...(subjectFilter ? [studentId, subjectFilter] : [studentId])) as Array<{
    id: string;
    subject_id: string;
    subject_name: string;
    concept_id: string;
    concept_name: string;
    tag: string;
    description: string;
    occurrences: number;
    correct_streak: number;
    status: 'active' | 'improving' | 'resolved';
    last_seen: string;
  }>;

  const attemptRows = db
    .prepare(`
      SELECT qa.id, qa.question_id, qa.subject_id, s.name AS subject_name,
             t.name AS topic_name, c.name AS concept_name, qa.cycle_number,
             q.prompt, q.options_json, qa.selected_index, q.correct_index,
             qa.is_correct, qa.bkt_before, qa.bkt_after, qa.predicted_correct,
             qa.eig_score, qa.misconception_tag, qa.attempted_at
      FROM question_attempts qa
      JOIN questions q ON q.id = qa.question_id
      JOIN subjects s ON s.id = qa.subject_id
      JOIN topics t ON t.id = q.topic_id
      JOIN concepts c ON c.id = q.concept_id
      WHERE qa.student_id = ? ${subjectFilter ? 'AND qa.subject_id = ?' : ''}
      ORDER BY qa.attempted_at DESC
      LIMIT 150
    `)
    .all(...(subjectFilter ? [studentId, subjectFilter] : [studentId])) as Array<{
    id: string;
    question_id: string;
    subject_id: string;
    subject_name: string;
    topic_name: string;
    concept_name: string;
    cycle_number: number;
    prompt: string;
    options_json: string;
    selected_index: number;
    correct_index: number;
    is_correct: number;
    bkt_before: number;
    bkt_after: number;
    predicted_correct: number;
    eig_score: number;
    misconception_tag: string | null;
    attempted_at: string;
  }>;

  const cycleRows = db
    .prepare(`
      SELECT ch.id, ch.subject_id, s.name AS subject_name, ch.cycle_number,
             ch.questions_completed, ch.correct_count, ch.accuracy, ch.completed_at
      FROM cycle_history ch
      JOIN subjects s ON s.id = ch.subject_id
      WHERE ch.student_id = ? ${subjectFilter ? 'AND ch.subject_id = ?' : ''}
      ORDER BY ch.completed_at DESC
    `)
    .all(...(subjectFilter ? [studentId, subjectFilter] : [studentId])) as Array<{
    id: string;
    subject_id: string;
    subject_name: string;
    cycle_number: number;
    questions_completed: number;
    correct_count: number;
    accuracy: number;
    completed_at: string;
  }>;

  return {
    conceptMastery,
    misconceptions: miscRows.map((m) => ({
      id: m.id,
      subjectId: m.subject_id,
      subjectName: m.subject_name,
      conceptId: m.concept_id,
      conceptName: m.concept_name,
      tag: m.tag,
      description: m.description,
      occurrences: m.occurrences,
      correctStreak: m.correct_streak,
      status: m.status,
      lastSeen: m.last_seen,
    })),
    attempts: attemptRows.map((a) => {
      const options = JSON.parse(a.options_json) as string[];
      return {
        id: a.id,
        questionId: a.question_id,
        subjectId: a.subject_id,
        subjectName: a.subject_name,
        topicName: a.topic_name,
        conceptName: a.concept_name,
        cycleNumber: a.cycle_number,
        prompt: a.prompt,
        selectedOption: options[a.selected_index] ?? '—',
        correctOption: options[a.correct_index] ?? '—',
        isCorrect: a.is_correct === 1,
        bktBefore: a.bkt_before,
        bktAfter: a.bkt_after,
        predictedCorrect: a.predicted_correct,
        eigScore: a.eig_score,
        misconceptionTag: a.misconception_tag,
        attemptedAt: a.attempted_at,
      };
    }),
    cycles: cycleRows.map((c) => ({
      id: c.id,
      subjectId: c.subject_id,
      subjectName: c.subject_name,
      cycleNumber: c.cycle_number,
      questionsCompleted: c.questions_completed,
      correctCount: c.correct_count,
      accuracy: c.accuracy,
      completedAt: c.completed_at,
    })),
  };
}

/* ---------- Teacher Management & Questions ---------- */

export function listQuestionsForTeacher(filters: {
  subjectId?: string;
  status?: string;
  search?: string;
}): QuestionRecord[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (filters.subjectId && filters.subjectId !== 'all') {
    clauses.push('q.subject_id = ?');
    params.push(filters.subjectId);
  }
  if (filters.status && filters.status !== 'all') {
    clauses.push('q.status = ?');
    params.push(filters.status);
  }
  if (filters.search && filters.search.trim()) {
    const pattern = `%${filters.search.trim().toLowerCase()}%`;
    clauses.push(
      '(LOWER(q.prompt) LIKE ? OR LOWER(q.id) LIKE ? OR LOWER(c.name) LIKE ? OR LOWER(t.name) LIKE ? OR LOWER(q.source_reference) LIKE ?)'
    );
    params.push(pattern, pattern, pattern, pattern, pattern);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`
      SELECT q.*, t.name AS topic_name, c.name AS concept_name
      FROM questions q
      JOIN topics t ON t.id = q.topic_id
      JOIN concepts c ON c.id = q.concept_id
      ${where}
      ORDER BY
        CASE q.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
        q.created_at DESC,
        q.id ASC
    `)
    .all(...params) as Array<{
    id: string;
    subject_id: string;
    topic_id: string;
    concept_id: string;
    topic_name: string;
    concept_name: string;
    difficulty: DifficultyLevel;
    prompt: string;
    options_json: string;
    correct_index: number;
    misconceptions_json: string;
    explanation: string;
    source_reference: string;
    status: QuestionStatus;
    origin: 'starter' | 'ai_generated' | 'manual';
    review_note: string | null;
    reviewed_by: string | null;
    reviewed_at: string | null;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    subjectId: r.subject_id,
    topicId: r.topic_id,
    conceptId: r.concept_id,
    topicName: r.topic_name,
    conceptName: r.concept_name,
    difficulty: r.difficulty,
    prompt: r.prompt,
    options: JSON.parse(r.options_json) as string[],
    correctIndex: r.correct_index,
    misconceptions: JSON.parse(r.misconceptions_json || '{}') as MisconceptionOptionMap,
    explanation: r.explanation,
    sourceReference: r.source_reference,
    status: r.status,
    origin: r.origin,
    reviewNote: r.review_note,
    reviewedBy: r.reviewed_by,
    reviewedAt: r.reviewed_at,
    createdAt: r.created_at,
  }));
}

export function reviewQuestion(params: {
  questionId: string;
  status: 'approved' | 'rejected' | 'pending';
  reviewNote?: string;
  reviewerName: string;
}): QuestionRecord | null {
  const db = getDb();
  const ts = nowIso();
  const res = db
    .prepare(`
      UPDATE questions
      SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?
      WHERE id = ?
    `)
    .run(params.status, params.reviewNote?.trim() || null, params.reviewerName, ts, params.questionId);
  if (res.changes === 0) return null;
  const rows = listQuestionsForTeacher({ search: params.questionId });
  return rows.find((q) => q.id === params.questionId) ?? null;
}

export function getExistingSubjectQuestionsForDedup(subjectId: string): Array<{
  id: string;
  prompt: string;
  correctAnswer: string;
  semanticSignature: string;
}> {
  const rows = getDb()
    .prepare('SELECT id, prompt, options_json, correct_index, semantic_signature FROM questions WHERE subject_id = ?')
    .all(subjectId) as Array<{
    id: string;
    prompt: string;
    options_json: string;
    correct_index: number;
    semantic_signature: string;
  }>;
  return rows.map((r) => {
    const opts = JSON.parse(r.options_json) as string[];
    return {
      id: r.id,
      prompt: r.prompt,
      correctAnswer: opts[r.correct_index] ?? '',
      semanticSignature: r.semantic_signature,
    };
  });
}

export function insertQuestionWithDedup(input: {
  subjectId: string;
  topicId: string;
  conceptId: string;
  difficulty: DifficultyLevel;
  prompt: string;
  options: [string, string, string, string];
  correctIndex: 0 | 1 | 2 | 3;
  misconceptions?: MisconceptionOptionMap;
  explanation: string;
  sourceReference: string;
  origin: 'ai_generated' | 'manual';
  status?: QuestionStatus;
}): { inserted: QuestionRecord | null; skippedReason?: string; matchedQuestionId?: string } {
  return withTransaction(() => {
    const db = getDb();
    const existing = getExistingSubjectQuestionsForDedup(input.subjectId);
    const dup = checkDuplicateQuestion(
      input.prompt,
      input.options[input.correctIndex],
      existing
    );
    if (dup.isDuplicate) {
      return {
        inserted: null,
        skippedReason: dup.reason ?? 'Duplicate question detected',
        matchedQuestionId: dup.matchedQuestionId ?? undefined,
      };
    }

    const prefix = input.subjectId.toUpperCase();
    const countRow = db
      .prepare('SELECT COUNT(*) as cnt FROM questions WHERE subject_id = ?')
      .get(input.subjectId) as { cnt: number };
    let seq = Number(countRow.cnt) + 1;
    let id = `${prefix}-Q${String(seq).padStart(3, '0')}`;
    while (db.prepare('SELECT 1 FROM questions WHERE id = ?').get(id)) {
      seq++;
      id = `${prefix}-Q${String(seq).padStart(3, '0')}`;
    }

    const sig = buildSemanticSignature(input.prompt, input.options[input.correctIndex]);
    const status: QuestionStatus = input.status ?? 'pending';
    const ts = nowIso();

    db.prepare(`
      INSERT INTO questions (
        id, subject_id, topic_id, concept_id, difficulty, prompt, options_json,
        correct_index, misconceptions_json, explanation, source_reference,
        semantic_signature, status, origin, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      input.subjectId,
      input.topicId,
      input.conceptId,
      input.difficulty,
      input.prompt.trim(),
      JSON.stringify(input.options.map((o) => o.trim())),
      input.correctIndex,
      JSON.stringify(input.misconceptions ?? {}),
      input.explanation.trim(),
      input.sourceReference.trim(),
      sig,
      status,
      input.origin,
      ts
    );

    const created = listQuestionsForTeacher({ search: id }).find((q) => q.id === id) ?? null;
    return { inserted: created };
  });
}

export function saveReferenceMaterial(input: {
  subjectId: string;
  title: string;
  fileName: string | null;
  mimeType: string;
  sourceLabel: string;
  contentText: string;
  uploadedBy: string;
  questionsGenerated: number;
}): ReferenceMaterialRecord {
  const db = getDb();
  const id = uid('ref');
  const ts = nowIso();
  db.prepare(`
    INSERT INTO reference_materials
      (id, subject_id, title, file_name, mime_type, source_label, content_text, questions_generated, uploaded_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.subjectId,
    input.title.trim(),
    input.fileName,
    input.mimeType,
    input.sourceLabel.trim(),
    input.contentText,
    input.questionsGenerated,
    input.uploadedBy,
    ts
  );
  return {
    id,
    subjectId: input.subjectId,
    title: input.title.trim(),
    fileName: input.fileName,
    mimeType: input.mimeType,
    sourceLabel: input.sourceLabel.trim(),
    charCount: input.contentText.length,
    contentPreview: input.contentText.slice(0, 220),
    questionsGenerated: input.questionsGenerated,
    uploadedBy: input.uploadedBy,
    createdAt: ts,
  };
}

export function listReferenceMaterials(subjectId?: string): ReferenceMaterialRecord[] {
  const db = getDb();
  const filter = subjectId && subjectId !== 'all' ? subjectId : null;
  const rows = db
    .prepare(`
      SELECT r.id, r.subject_id, s.name AS subject_name, r.title, r.file_name,
             r.mime_type, r.source_label, r.content_text, r.questions_generated,
             r.uploaded_by, r.created_at
      FROM reference_materials r
      JOIN subjects s ON s.id = r.subject_id
      ${filter ? 'WHERE r.subject_id = ?' : ''}
      ORDER BY r.created_at DESC
    `)
    .all(...(filter ? [filter] : [])) as Array<{
    id: string;
    subject_id: string;
    subject_name: string;
    title: string;
    file_name: string | null;
    mime_type: string;
    source_label: string;
    content_text: string;
    questions_generated: number;
    uploaded_by: string;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    subjectId: r.subject_id,
    subjectName: r.subject_name,
    title: r.title,
    fileName: r.file_name,
    mimeType: r.mime_type,
    sourceLabel: r.source_label,
    charCount: r.content_text.length,
    contentPreview: r.content_text.slice(0, 220),
    questionsGenerated: r.questions_generated,
    uploadedBy: r.uploaded_by,
    createdAt: r.created_at,
  }));
}

export function getTeacherOverview(): TeacherDashboardOverview {
  const db = getDb();
  const subjects = listSubjects();

  const totalsRow = db
    .prepare(`
      SELECT
        (SELECT COUNT(*) FROM users WHERE role = 'student') AS students,
        (SELECT COUNT(*) FROM questions WHERE status = 'approved') AS approved_questions,
        (SELECT COUNT(*) FROM questions WHERE status = 'pending') AS pending_questions,
        (SELECT COUNT(*) FROM questions WHERE status = 'rejected') AS rejected_questions,
        (SELECT COUNT(*) FROM question_attempts) AS total_attempts,
        (SELECT COUNT(*) FROM reference_materials) AS reference_materials
    `)
    .get() as {
    students: number;
    approved_questions: number;
    pending_questions: number;
    rejected_questions: number;
    total_attempts: number;
    reference_materials: number;
  };

  const students = db
    .prepare("SELECT id, full_name, email FROM users WHERE role = 'student' ORDER BY created_at DESC")
    .all() as Array<{ id: string; full_name: string; email: string }>;

  const studentCycles: TeacherStudentCycleRow[] = [];
  for (const stu of students) {
    for (const sub of subjects) {
      const cycle = buildCycleStateInternal(stu.id, sub.id);
      const conceptIds = db
        .prepare('SELECT id, p_l0 FROM concepts WHERE subject_id = ?')
        .all(sub.id) as Array<{ id: string; p_l0: number }>;
      const masteryRows = db
        .prepare('SELECT concept_id, p_mastery FROM student_concept_mastery WHERE student_id = ? AND subject_id = ?')
        .all(stu.id, sub.id) as Array<{ concept_id: string; p_mastery: number }>;
      const mMap = new Map(masteryRows.map((m) => [m.concept_id, m.p_mastery]));
      const avgMastery =
        conceptIds.length > 0
          ? conceptIds.reduce((acc, c) => acc + (mMap.get(c.id) ?? c.p_l0), 0) / conceptIds.length
          : 0;

      const miscCount = (
        db
          .prepare("SELECT COUNT(*) as cnt FROM student_misconceptions WHERE student_id = ? AND subject_id = ? AND status = 'active'")
          .get(stu.id, sub.id) as { cnt: number }
      ).cnt;

      const lastRow = db
        .prepare('SELECT MAX(attempted_at) as last_at FROM question_attempts WHERE student_id = ? AND subject_id = ?')
        .get(stu.id, sub.id) as { last_at: string | null };

      studentCycles.push({
        studentId: stu.id,
        fullName: stu.full_name,
        email: stu.email,
        subjectId: sub.id,
        subjectName: sub.name,
        currentCycle: cycle.currentCycle,
        eligibleTotal: cycle.eligibleTotal,
        attemptedInCycle: cycle.attemptedInCycle,
        remainingInCycle: cycle.remainingInCycle,
        completedCycles: cycle.completedCycles,
        totalAttempts: cycle.totalHistoricalAttempts,
        totalCorrect: cycle.totalHistoricalCorrect,
        accuracy: cycle.historicalAccuracy,
        averageMastery: Number(avgMastery.toFixed(4)),
        activeMisconceptions: Number(miscCount),
        lastAttemptAt: lastRow.last_at,
      });
    }
  }

  return {
    subjects,
    totals: {
      students: Number(totalsRow.students),
      approvedQuestions: Number(totalsRow.approved_questions),
      pendingQuestions: Number(totalsRow.pending_questions),
      rejectedQuestions: Number(totalsRow.rejected_questions),
      totalAttempts: Number(totalsRow.total_attempts),
      referenceMaterials: Number(totalsRow.reference_materials),
    },
    studentCycles,
  };
}
