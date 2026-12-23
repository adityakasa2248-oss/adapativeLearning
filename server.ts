import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  claimFirstTeacherAccount,
  createSession,
  createUser,
  deleteSession,
  ensurePasscodeTeacherUser,
  getAuthBootstrapStatus,
  getExistingSubjectQuestionsForDedup,
  getNextAdaptiveQuestion,
  getStudentDashboard,
  getStudentReports,
  getSubjectDetail,
  getTeacherOverview,
  getUserBySessionToken,
  initDatabase,
  insertQuestionWithDedup,
  isTeacherPasscodeConfigured,
  listQuestionsForTeacher,
  listReferenceMaterials,
  listSubjects,
  reviewQuestion,
  saveReferenceMaterial,
  submitQuestionAttempt,
  verifyUserCredentials,
} from './server/db.ts';
import { generateQuestionsFromReference } from './server/gemini.ts';
import type { DifficultyLevel, SafeUser, UserRole } from './src/shared/types.ts';
import { timingSafeEqual } from 'node:crypto';

interface AuthedRequest extends Request {
  user?: SafeUser;
  sessionToken?: string;
}

const PORT = Number(process.env.PORT || 3000);
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length >= 20 ? token : null;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const user = getUserBySessionToken(token);
  if (!user) {
    res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
    return;
  }
  req.user = user;
  req.sessionToken = token;
  next();
}

function requireRole(role: UserRole) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (req.user.role !== role) {
      res.status(403).json({
        error: role === 'teacher' ? 'Teacher access is required for this action.' : 'Student access is required for this action.',
      });
      return;
    }
    next();
  };
}

function safeCompareSecret(input: string, configured: string): boolean {
  const a = Buffer.from(input, 'utf8');
  const b = Buffer.from(configured, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function startServer(): Promise<void> {
  initDatabase();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '12mb' }));

  /* ---------- Auth Routes ---------- */

  app.get('/api/auth/status', (_req: Request, res: Response) => {
    res.json(getAuthBootstrapStatus());
  });

  app.post('/api/auth/register', (req: Request, res: Response) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const fullName = String(req.body?.fullName ?? '').trim();
    const password = String(req.body?.password ?? '');

    if (!fullName || fullName.length < 2) {
      res.status(400).json({ error: 'Please enter your full name (at least 2 characters).' });
      return;
    }
    if (!EMAIL_REGEX.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters long.' });
      return;
    }

    try {
      const user = createUser({ email, fullName, password, role: 'student' });
      const token = createSession(user.id);
      res.status(201).json({ user, token });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('UNIQUE constraint failed')) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }
      res.status(500).json({ error: 'Unable to create student account.' });
    }
  });

  app.post('/api/auth/setup-teacher', (req: Request, res: Response) => {
    if (isTeacherPasscodeConfigured()) {
      res.status(403).json({
        error: 'Teacher access is managed via TEACHER_PASSCODE in server secrets.',
      });
      return;
    }
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const fullName = String(req.body?.fullName ?? '').trim();
    const password = String(req.body?.password ?? '');

    if (!fullName || fullName.length < 2) {
      res.status(400).json({ error: 'Please enter the teacher name (at least 2 characters).' });
      return;
    }
    if (!EMAIL_REGEX.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Teacher password must be at least 8 characters long.' });
      return;
    }

    try {
      const user = claimFirstTeacherAccount({ email, fullName, password });
      const token = createSession(user.id);
      res.status(201).json({ user, token });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'TEACHER_ALREADY_CLAIMED') {
        res.status(409).json({ error: 'A teacher account has already been configured. Please sign in.' });
        return;
      }
      if (msg.includes('UNIQUE constraint failed')) {
        res.status(409).json({ error: 'That email is already registered to another account.' });
        return;
      }
      res.status(500).json({ error: 'Unable to complete teacher setup.' });
    }
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const passcode = String(req.body?.passcode ?? '');

    if (passcode && isTeacherPasscodeConfigured()) {
      const configured = process.env.TEACHER_PASSCODE!.trim();
      if (!safeCompareSecret(passcode, configured)) {
        res.status(401).json({ error: 'Invalid teacher passcode.' });
        return;
      }
      const user = ensurePasscodeTeacherUser();
      const token = createSession(user.id);
      res.json({ user, token });
      return;
    }

    if (!EMAIL_REGEX.test(email) || !password) {
      res.status(400).json({ error: 'Please enter your email and password.' });
      return;
    }
    const user = verifyUserCredentials(email, password);
    if (!user) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    const token = createSession(user.id);
    res.json({ user, token });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
    res.json({ user: req.user });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res: Response) => {
    if (req.sessionToken) deleteSession(req.sessionToken);
    res.json({ ok: true });
  });

  /* ---------- Public / Shared Curriculum Summary ---------- */

  app.get('/api/subjects', requireAuth, (_req: AuthedRequest, res: Response) => {
    res.json({ subjects: listSubjects() });
  });

  app.get('/api/subjects/:subjectId', requireAuth, (req: AuthedRequest, res: Response) => {
    const detail = getSubjectDetail(String(req.params.subjectId));
    if (!detail) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    res.json({ subject: detail });
  });

  /* ---------- Student Adaptive Assessment & Reports ---------- */

  app.get(
    '/api/student/dashboard',
    requireAuth,
    requireRole('student'),
    (req: AuthedRequest, res: Response) => {
      const progress = getStudentDashboard(req.user!.id);
      res.json({ subjects: progress });
    }
  );

  app.get(
    '/api/student/subjects/:subjectId/next-question',
    requireAuth,
    requireRole('student'),
    (req: AuthedRequest, res: Response) => {
      try {
        const result = getNextAdaptiveQuestion(req.user!.id, String(req.params.subjectId));
        res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg === 'SUBJECT_NOT_FOUND') {
          res.status(404).json({ error: 'Subject not found.' });
          return;
        }
        res.status(500).json({ error: 'Unable to select the next adaptive question.' });
      }
    }
  );

  app.post(
    '/api/student/subjects/:subjectId/attempt',
    requireAuth,
    requireRole('student'),
    (req: AuthedRequest, res: Response) => {
      const subjectId = String(req.params.subjectId);
      const questionId = String(req.body?.questionId ?? '').trim();
      const selectedIndex = Number(req.body?.selectedIndex);
      const eigScore = typeof req.body?.eigScore === 'number' ? req.body.eigScore : undefined;

      if (!questionId) {
        res.status(400).json({ error: 'Question ID is required.' });
        return;
      }

      try {
        const result = submitQuestionAttempt({
          studentId: req.user!.id,
          subjectId,
          questionId,
          selectedIndex,
          eigScore,
        });
        res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg === 'INVALID_OPTION') {
          res.status(400).json({ error: 'Please select a valid answer option.' });
          return;
        }
        if (msg === 'QUESTION_NOT_FOUND') {
          res.status(404).json({ error: 'Question not found in this subject.' });
          return;
        }
        if (msg === 'QUESTION_NOT_APPROVED') {
          res.status(403).json({ error: 'Only teacher-approved questions can be attempted by students.' });
          return;
        }
        if (msg === 'DUPLICATE_ATTEMPT_IN_CYCLE') {
          res.status(409).json({
            error: 'This question has already been attempted in your current cycle. Requesting a new question.',
          });
          return;
        }
        res.status(500).json({ error: 'Unable to record attempt.' });
      }
    }
  );

  app.get(
    '/api/student/reports',
    requireAuth,
    requireRole('student'),
    (req: AuthedRequest, res: Response) => {
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId : undefined;
      res.json(getStudentReports(req.user!.id, subjectId));
    }
  );

  /* ---------- Teacher Dashboard, Question Approval & AI Reference Processing ---------- */

  app.get(
    '/api/teacher/overview',
    requireAuth,
    requireRole('teacher'),
    (_req: AuthedRequest, res: Response) => {
      res.json(getTeacherOverview());
    }
  );

  app.get(
    '/api/teacher/questions',
    requireAuth,
    requireRole('teacher'),
    (req: AuthedRequest, res: Response) => {
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId : undefined;
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      res.json({ questions: listQuestionsForTeacher({ subjectId, status, search }) });
    }
  );

  app.patch(
    '/api/teacher/questions/:questionId/review',
    requireAuth,
    requireRole('teacher'),
    (req: AuthedRequest, res: Response) => {
      const status = String(req.body?.status ?? '');
      const reviewNote = typeof req.body?.reviewNote === 'string' ? req.body.reviewNote : undefined;
      if (status !== 'approved' && status !== 'rejected' && status !== 'pending') {
        res.status(400).json({ error: 'Status must be approved, rejected, or pending.' });
        return;
      }
      const updated = reviewQuestion({
        questionId: String(req.params.questionId),
        status,
        reviewNote,
        reviewerName: req.user!.fullName,
      });
      if (!updated) {
        res.status(404).json({ error: 'Question not found.' });
        return;
      }
      res.json({ question: updated });
    }
  );

  app.post(
    '/api/teacher/questions',
    requireAuth,
    requireRole('teacher'),
    (req: AuthedRequest, res: Response) => {
      const subjectId = String(req.body?.subjectId ?? '').trim();
      const topicId = String(req.body?.topicId ?? '').trim();
      const conceptId = String(req.body?.conceptId ?? '').trim();
      const difficulty = Math.min(5, Math.max(1, Number(req.body?.difficulty ?? 2))) as DifficultyLevel;
      const prompt = String(req.body?.prompt ?? '').trim();
      const optionsRaw = req.body?.options;
      const correctIndex = Number(req.body?.correctIndex) as 0 | 1 | 2 | 3;
      const explanation = String(req.body?.explanation ?? '').trim();
      const sourceReference = String(req.body?.sourceReference ?? '').trim();
      const approveImmediately = Boolean(req.body?.approveImmediately);

      if (
        !subjectId ||
        !topicId ||
        !conceptId ||
        !prompt ||
        !Array.isArray(optionsRaw) ||
        optionsRaw.length !== 4 ||
        optionsRaw.some((o) => !String(o).trim()) ||
        !Number.isInteger(correctIndex) ||
        correctIndex < 0 ||
        correctIndex > 3 ||
        !explanation ||
        !sourceReference
      ) {
        res.status(400).json({ error: 'All question fields, four options, a valid answer index, explanation, and source reference are required.' });
        return;
      }

      const result = insertQuestionWithDedup({
        subjectId,
        topicId,
        conceptId,
        difficulty,
        prompt,
        options: optionsRaw.map((o) => String(o).trim()) as [string, string, string, string],
        correctIndex,
        explanation,
        sourceReference,
        origin: 'manual',
        status: approveImmediately ? 'approved' : 'pending',
      });

      if (!result.inserted) {
        res.status(409).json({
          error: `Duplicate question prevented: ${result.skippedReason}`,
          matchedQuestionId: result.matchedQuestionId,
        });
        return;
      }

      res.status(201).json({ question: result.inserted });
    }
  );

  app.get(
    '/api/teacher/references',
    requireAuth,
    requireRole('teacher'),
    (req: AuthedRequest, res: Response) => {
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId : undefined;
      res.json({ references: listReferenceMaterials(subjectId) });
    }
  );

  app.post(
    '/api/teacher/references/generate',
    requireAuth,
    requireRole('teacher'),
    async (req: AuthedRequest, res: Response) => {
      const subjectId = String(req.body?.subjectId ?? '').trim();
      const title = String(req.body?.title ?? '').trim();
      const sourceLabel = String(req.body?.sourceLabel ?? title).trim();
      const contentText = typeof req.body?.contentText === 'string' ? req.body.contentText.trim() : '';
      const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : null;
      const documentBase64 = typeof req.body?.documentBase64 === 'string' ? req.body.documentBase64 : undefined;
      const documentMimeType = typeof req.body?.documentMimeType === 'string' ? req.body.documentMimeType : undefined;
      const count = Math.min(8, Math.max(1, Number(req.body?.count ?? 4)));

      const subject = getSubjectDetail(subjectId);
      if (!subject) {
        res.status(404).json({ error: 'Selected subject was not found.' });
        return;
      }
      if (!title) {
        res.status(400).json({ error: 'Please provide a title for the reference material.' });
        return;
      }
      if (!contentText && !documentBase64) {
        res.status(400).json({ error: 'Please paste reference text or upload a supported document (.txt, .md, .pdf).' });
        return;
      }
      if (documentBase64 && documentBase64.length > 8 * 1024 * 1024) {
        res.status(400).json({ error: 'Uploaded file is too large. Please keep files under 6 MB.' });
        return;
      }

      const existing = getExistingSubjectQuestionsForDedup(subjectId);

      try {
        const drafts = await generateQuestionsFromReference({
          subject,
          sourceLabel,
          contentText,
          documentBase64,
          documentMimeType,
          count,
          existingPrompts: existing.map((e) => e.prompt),
        });

        const insertedQuestions = [];
        const skippedDuplicates: Array<{ prompt: string; reason: string; matchedQuestionId?: string }> = [];

        for (const draft of drafts) {
          const outcome = insertQuestionWithDedup({
            subjectId,
            topicId: draft.topicId,
            conceptId: draft.conceptId,
            difficulty: draft.difficulty,
            prompt: draft.prompt,
            options: draft.options,
            correctIndex: draft.correctIndex,
            misconceptions: draft.misconceptions,
            explanation: draft.explanation,
            sourceReference: draft.sourceReference,
            origin: 'ai_generated',
            status: 'pending',
          });
          if (outcome.inserted) {
            insertedQuestions.push(outcome.inserted);
          } else {
            skippedDuplicates.push({
              prompt: draft.prompt,
              reason: outcome.skippedReason ?? 'Duplicate detected',
              matchedQuestionId: outcome.matchedQuestionId,
            });
          }
        }

        const reference = saveReferenceMaterial({
          subjectId,
          title,
          fileName,
          mimeType: documentMimeType || 'text/plain',
          sourceLabel,
          contentText: contentText || `[Uploaded document: ${fileName ?? 'reference.pdf'}]`,
          uploadedBy: req.user!.fullName,
          questionsGenerated: insertedQuestions.length,
        });

        res.status(201).json({
          reference,
          generatedCount: drafts.length,
          addedPendingQuestions: insertedQuestions,
          skippedDuplicates,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to generate questions from reference material.';
        res.status(502).json({ error: message });
      }
    }
  );

  app.get(
    '/api/teacher/students/:studentId/reports',
    requireAuth,
    requireRole('teacher'),
    (req: AuthedRequest, res: Response) => {
      const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId : undefined;
      res.json(getStudentReports(String(req.params.studentId), subjectId));
    }
  );

  app.use('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  /* ---------- Frontend Static / Vite Integration ---------- */

  const distDir = path.resolve(process.cwd(), 'dist');
  const isProduction = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProduction) {
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Scholara Adaptive Learning server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
