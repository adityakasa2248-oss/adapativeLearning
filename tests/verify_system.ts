import assert from 'node:assert/strict';
import {
  claimFirstTeacherAccount,
  createUser,
  getNextAdaptiveQuestion,
  getStudentReports,
  getTeacherOverview,
  initDatabase,
  insertQuestionWithDedup,
  listSubjects,
  reviewQuestion,
  submitQuestionAttempt,
} from '../server/db.ts';
import { checkDuplicateQuestion } from '../server/adaptive.ts';

function runAllTests(): void {
  console.log('Running Scholara Intelligent Learning System verification suite...');
  initDatabase(':memory:');

  const subjects = listSubjects();
  assert.equal(subjects.length, 5, 'Should have all 5 subjects integrated');
  for (const s of subjects) {
    assert.ok(s.approvedCount >= 10, `${s.name} should have approved starter questions`);
    assert.ok(s.pendingCount >= 2, `${s.name} should have pending questions awaiting teacher review`);
  }
  console.log('  [PASS] 5 subjects loaded with topics, concepts, approved & pending banks');

  const teacher = claimFirstTeacherAccount({
    email: 'teacher@test.edu',
    fullName: 'Dr. Rivera',
    password: 'StrongPassword!123',
  });
  const studentA = createUser({
    email: 'alice@test.edu',
    fullName: 'Alice Student',
    password: 'password123',
    role: 'student',
  });
  const studentB = createUser({
    email: 'bob@test.edu',
    fullName: 'Bob Student',
    password: 'password123',
    role: 'student',
  });

  // 1. Test No-Repetition within a full cycle for Student A in Mathematics
  const mathTotal = subjects.find((s) => s.id === 'math')!.approvedCount;
  const seenCycle1 = new Set<string>();
  let lastResult = null;
  for (let i = 0; i < mathTotal; i++) {
    const next = getNextAdaptiveQuestion(studentA.id, 'math');
    assert.equal(next.emptyBank, false);
    assert.ok(next.question, 'Expected an eligible question');
    assert.equal(next.cycle.currentCycle, 1, `Should remain on cycle 1 at question ${i + 1}`);
    assert.ok(
      !seenCycle1.has(next.question.id),
      `Duplicate question ${next.question.id} returned inside Cycle 1!`
    );
    assert.ok(next.adaptive && next.adaptive.eigScore >= 0, 'EIG score should be computed');
    seenCycle1.add(next.question.id);

    // Pick wrong option on first two chain-rule items if encountered to test misconceptions
    const wrongIdx = 0;
    lastResult = submitQuestionAttempt({
      studentId: studentA.id,
      subjectId: 'math',
      questionId: next.question.id,
      selectedIndex: wrongIdx,
      eigScore: next.adaptive.eigScore,
    });
  }
  assert.equal(seenCycle1.size, mathTotal, 'Student A must see every approved math question exactly once in Cycle 1');
  assert.equal(lastResult!.cycleCompletedByThisAttempt, true, 'Last question should complete Cycle 1');
  assert.equal(lastResult!.nextCycleNumber, 2, 'Cycle should automatically advance to 2');
  console.log(`  [PASS] Strict no-repetition verified across all ${mathTotal} Mathematics questions in Cycle 1`);

  // 2. Database constraint prevents duplicate attempt inside same cycle (even forced directly)
  const csNext = getNextAdaptiveQuestion(studentA.id, 'cs');
  submitQuestionAttempt({
    studentId: studentA.id,
    subjectId: 'cs',
    questionId: csNext.question!.id,
    selectedIndex: 1,
    eigScore: csNext.adaptive!.eigScore,
  });
  let dupBlocked = false;
  try {
    submitQuestionAttempt({
      studentId: studentA.id,
      subjectId: 'cs',
      questionId: csNext.question!.id,
      selectedIndex: 2,
    });
  } catch (err) {
    dupBlocked = err instanceof Error && err.message === 'DUPLICATE_ATTEMPT_IN_CYCLE';
  }
  assert.equal(dupBlocked, true, 'Duplicate attempt in same cycle must be blocked by UNIQUE constraint');
  console.log('  [PASS] Duplicate attempt in same cycle blocked at database layer');

  // 3. Independent cycles across students (Bob is still on Math Cycle 1 with 0 attempts)
  const bobMath = getNextAdaptiveQuestion(studentB.id, 'math');
  assert.equal(bobMath.cycle.currentCycle, 1, 'Student B cycle must be independent from Student A');
  assert.equal(bobMath.cycle.attemptedInCycle, 0, 'Student B must have 0 attempts');
  assert.equal(bobMath.cycle.eligibleTotal, mathTotal);
  console.log('  [PASS] Different students have completely independent question cycles');

  // 4. Independent cycles across subjects (Alice is on Math Cycle 2, CS Cycle 1, Physics Cycle 1)
  const aliceMathC2 = getNextAdaptiveQuestion(studentA.id, 'math');
  assert.equal(aliceMathC2.cycle.currentCycle, 2, 'Alice Math should now be in Cycle 2');
  assert.equal(aliceMathC2.cycle.attemptedInCycle, 0, 'Cycle 2 should begin fresh with 0 attempts');
  assert.equal(aliceMathC2.cycle.eligibleTotal, mathTotal);
  const alicePhys = getNextAdaptiveQuestion(studentA.id, 'physics');
  assert.equal(alicePhys.cycle.currentCycle, 1, 'Alice Physics should still be in Cycle 1');
  console.log('  [PASS] Different subjects have completely independent question cycles');

  // 5. History preserved across cycle transition
  const aliceMathReport = getStudentReports(studentA.id, 'math');
  assert.equal(aliceMathReport.attempts.length, mathTotal, 'All Cycle 1 attempts must remain preserved');
  assert.equal(aliceMathReport.cycles.length, 1, 'Completed Cycle 1 summary should be archived');
  assert.equal(aliceMathReport.cycles[0].cycleNumber, 1);
  assert.equal(aliceMathReport.cycles[0].questionsCompleted, mathTotal);
  console.log('  [PASS] Full learning history and completed cycle record preserved across cycle rollover');

  // 6. Teacher approval strictly controls student access
  const pendingMathId = 'MATH-Q011';
  let blockedPending = false;
  try {
    submitQuestionAttempt({
      studentId: studentB.id,
      subjectId: 'math',
      questionId: pendingMathId,
      selectedIndex: 1,
    });
  } catch (err) {
    blockedPending = err instanceof Error && err.message === 'QUESTION_NOT_APPROVED';
  }
  assert.equal(blockedPending, true, 'Students must not be able to attempt pending questions');

  const approved = reviewQuestion({
    questionId: pendingMathId,
    status: 'approved',
    reviewNote: 'Verified accurate',
    reviewerName: teacher.fullName,
  });
  assert.equal(approved?.status, 'approved');
  const bobAfterApproval = getNextAdaptiveQuestion(studentB.id, 'math');
  assert.equal(
    bobAfterApproval.cycle.eligibleTotal,
    mathTotal + 1,
    'Approving a pending question must immediately expand the eligible student pool'
  );
  console.log('  [PASS] Teacher approval strictly gates question visibility and eligible pool size');

  // 7. Semantic deduplication detects near-duplicate phrasing
  const dupCheck = checkDuplicateQuestion(
    'What is the derivative of f(x) = (3x^2 + 1)^4?',
    '24x(3x^2 + 1)^3',
    [
      {
        id: 'MATH-Q001',
        prompt: 'What is the derivative of f(x) = (3x^2 + 1)^4 with respect to x?',
        correctAnswer: '24x(3x^2 + 1)^3',
      },
    ]
  );
  assert.equal(dupCheck.isDuplicate, true, 'Near-duplicate paraphrased question must be flagged');

  const insertDupResult = insertQuestionWithDedup({
    subjectId: 'math',
    topicId: 'math-diff',
    conceptId: 'math-c-chain',
    difficulty: 2,
    prompt: 'Find the derivative of f(x) = (3x^2 + 1)^4 with respect to x.',
    options: ['4(3x^2 + 1)^3', '24x(3x^2 + 1)^3', '12x(3x^2 + 1)^3', '4(6x)^3'],
    correctIndex: 1,
    explanation: 'Duplicate check test',
    sourceReference: 'Test',
    origin: 'manual',
  });
  assert.equal(insertDupResult.inserted, null, 'Duplicate insertion must be rejected');
  console.log('  [PASS] Semantic deduplication blocks exact and paraphrased duplicates');

  // 8. Teacher overview reports accurate cross-student cycle counts
  const overview = getTeacherOverview();
  assert.equal(overview.totals.students, 2);
  const aliceMathRow = overview.studentCycles.find(
    (r) => r.studentId === studentA.id && r.subjectId === 'math'
  )!;
  assert.equal(aliceMathRow.currentCycle, 2);
  assert.equal(aliceMathRow.completedCycles, 1);
  assert.equal(aliceMathRow.totalAttempts, mathTotal);
  console.log('  [PASS] Teacher overview accurately reports student cycle progress & historical attempts');

  console.log('ALL 8 VERIFICATION CHECKS PASSED.');
}

runAllTests();
