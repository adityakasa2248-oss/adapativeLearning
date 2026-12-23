import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { CycleRing } from './CycleRing';
import { StudentReportPanel } from './StudentReportPanel';
import type {
  AttemptHistoryRow,
  AttemptResultResponse,
  ConceptMasteryDetail,
  CycleHistoryRow,
  NextQuestionResponse,
  SafeUser,
  StudentMisconceptionRecord,
  StudentSubjectProgress,
} from '../shared/types';

interface StudentWorkspaceProps {
  user: SafeUser;
  onSignOut: () => void;
}

type StudentTab = 'subjects' | 'assessment' | 'reports';

export function StudentWorkspace({ user, onSignOut }: StudentWorkspaceProps) {
  const [tab, setTab] = useState<StudentTab>('subjects');
  const [dashboard, setDashboard] = useState<StudentSubjectProgress[]>([]);
  const [loadingDash, setLoadingDash] = useState(true);
  const [dashError, setDashError] = useState<string | null>(null);

  const [activeSubjectId, setActiveSubjectId] = useState<string>('math');
  const [nextPayload, setNextPayload] = useState<NextQuestionResponse | null>(null);
  const [loadingQuestion, setLoadingQuestion] = useState(false);
  const [questionError, setQuestionError] = useState<string | null>(null);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<AttemptResultResponse | null>(null);

  const [reportSubjectId, setReportSubjectId] = useState<string>('all');
  const [reports, setReports] = useState<{
    conceptMastery: ConceptMasteryDetail[];
    misconceptions: StudentMisconceptionRecord[];
    attempts: AttemptHistoryRow[];
    cycles: CycleHistoryRow[];
  } | null>(null);
  const [loadingReports, setLoadingReports] = useState(false);

  const loadDashboard = useCallback(async () => {
    setLoadingDash(true);
    setDashError(null);
    try {
      const data = await api.studentDashboard();
      setDashboard(data.subjects);
    } catch (err) {
      setDashError(err instanceof ApiError ? err.message : 'Could not load subject progress.');
    } finally {
      setLoadingDash(false);
    }
  }, []);

  const fetchNext = useCallback(async (subjectId: string) => {
    setLoadingQuestion(true);
    setQuestionError(null);
    setSelectedOption(null);
    setFeedback(null);
    try {
      const data = await api.nextQuestion(subjectId);
      setNextPayload(data);
    } catch (err) {
      setQuestionError(err instanceof ApiError ? err.message : 'Unable to fetch the next question.');
    } finally {
      setLoadingQuestion(false);
    }
  }, []);

  const loadReports = useCallback(async (subjectId: string) => {
    setLoadingReports(true);
    try {
      const data = await api.studentReports(subjectId);
      setReports(data);
    } finally {
      setLoadingReports(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    if (tab === 'reports') {
      loadReports(reportSubjectId);
    }
  }, [tab, reportSubjectId, loadReports]);

  function startAssessment(subjectId: string) {
    setActiveSubjectId(subjectId);
    setTab('assessment');
    fetchNext(subjectId);
  }

  async function handleSubmitAnswer() {
    if (!nextPayload?.question || selectedOption === null || submitting) return;
    setSubmitting(true);
    setQuestionError(null);
    try {
      const result = await api.submitAttempt(activeSubjectId, {
        questionId: nextPayload.question.id,
        selectedIndex: selectedOption,
        eigScore: nextPayload.adaptive?.eigScore ?? 0,
      });
      setFeedback(result);
      // Update dashboard counts in background
      loadDashboard();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setQuestionError(err.message);
        await fetchNext(activeSubjectId);
      } else {
        setQuestionError(err instanceof ApiError ? err.message : 'Unable to submit answer.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  const activeProgress = dashboard.find((d) => d.subject.id === activeSubjectId);
  const totalAttemptsAll = dashboard.reduce((s, d) => s + d.cycle.totalHistoricalAttempts, 0);
  const totalCorrectAll = dashboard.reduce((s, d) => s + d.cycle.totalHistoricalCorrect, 0);
  const totalCompletedCycles = dashboard.reduce((s, d) => s + d.cycle.completedCycles, 0);
  const avgMasteryAll =
    dashboard.length > 0
      ? dashboard.reduce((s, d) => s + d.averageMastery, 0) / dashboard.length
      : 0;

  return (
    <div className="min-h-screen bg-[#F6F8FB] flex flex-col">
      {/* Strict 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setTab('subjects')}
            className="font-display text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Scholara
          </button>

          <nav className="flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => setTab('subjects')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                tab === 'subjects'
                  ? 'border-blue-700 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Subjects
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('assessment');
                if (!nextPayload || nextPayload.question?.subjectId !== activeSubjectId) {
                  fetchNext(activeSubjectId);
                }
              }}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                tab === 'assessment'
                  ? 'border-blue-700 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Assessment
            </button>
            <button
              type="button"
              onClick={() => setTab('reports')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                tab === 'reports'
                  ? 'border-blue-700 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Reports
            </button>
          </nav>

          <button
            type="button"
            onClick={onSignOut}
            className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            Sign Out
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-6 py-8">
        {/* ==================== SUBJECTS OVERVIEW ==================== */}
        {tab === 'subjects' && (
          <div className="space-y-8">
            <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
              <div>
                <p className="text-xs text-slate-500">
                  Student Workspace · {user.fullName}
                </p>
                <h1 className="mt-1 font-display text-3xl font-semibold text-slate-900 tracking-tight">
                  Five-Subject Adaptive Curriculum
                </h1>
              </div>
              <p className="text-sm text-slate-600 max-w-md">
                Every subject enforces an independent question cycle. Approved questions never repeat until the full bank is completed.
              </p>
            </div>

            {/* Clean KPI summary strip */}
            <div className="grid grid-cols-2 md:grid-cols-4 bg-white border border-slate-200 rounded-xl divide-y md:divide-y-0 md:divide-x divide-slate-200">
              <div className="p-5">
                <div className="text-xs text-slate-500">Average BKT mastery</div>
                <div className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  {Math.round(avgMasteryAll * 100)}%
                </div>
              </div>
              <div className="p-5">
                <div className="text-xs text-slate-500">Total attempts</div>
                <div className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  {totalAttemptsAll}
                </div>
              </div>
              <div className="p-5">
                <div className="text-xs text-slate-500">Overall accuracy</div>
                <div className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  {totalAttemptsAll > 0 ? Math.round((totalCorrectAll / totalAttemptsAll) * 100) : 0}%
                </div>
              </div>
              <div className="p-5">
                <div className="text-xs text-slate-500">Completed cycles</div>
                <div className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  {totalCompletedCycles}
                </div>
              </div>
            </div>

            {dashError && (
              <div className="px-4 py-3 text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-lg">
                {dashError}
              </div>
            )}

            {loadingDash ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="h-60 bg-white border border-slate-200 rounded-xl animate-pulse" />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {dashboard.map(({ subject, cycle, averageMastery, masteredConcepts, totalConcepts, activeMisconceptions }) => {
                  const pctCycle = Math.round(cycle.completionRatio * 100);
                  return (
                    <article
                      key={subject.id}
                      className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5"
                    >
                      <div>
                        <div className="text-xs text-slate-500 font-mono">
                          {subject.code} · {subject.topicCount} topics · {subject.conceptCount} concepts
                        </div>
                        <h2 className="mt-1.5 font-display text-xl font-semibold text-slate-900">
                          {subject.name}
                        </h2>
                        <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
                          {subject.description}
                        </p>
                      </div>

                      <div className="space-y-3">
                        <div>
                          <div className="flex items-baseline justify-between text-xs mb-1.5">
                            <span className="font-medium text-slate-700">
                              Cycle {cycle.currentCycle} progress
                            </span>
                            <span className="font-mono text-slate-600 tabular-nums">
                              {cycle.attemptedInCycle} / {cycle.eligibleTotal} attempted ({cycle.remainingInCycle} left)
                            </span>
                          </div>
                          <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${pctCycle}%`,
                                backgroundColor: subject.accentHex,
                                transition: 'width 200ms cubic-bezier(0.16, 1, 0.3, 1)',
                              }}
                            />
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-xs text-slate-600 pt-1">
                          <span className="font-mono tabular-nums">
                            Mastery {Math.round(averageMastery * 100)}% ({masteredConcepts}/{totalConcepts})
                          </span>
                          {activeMisconceptions > 0 ? (
                            <span className="inline-flex items-center gap-1 text-rose-700 font-medium">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              {activeMisconceptions} misconception{activeMisconceptions > 1 ? 's' : ''}
                            </span>
                          ) : (
                            <span className="font-mono tabular-nums text-slate-500">
                              {cycle.completedCycles} completed
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            setReportSubjectId(subject.id);
                            setTab('reports');
                          }}
                          className="text-sm font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0"
                        >
                          View report
                        </button>
                        <button
                          type="button"
                          onClick={() => startAssessment(subject.id)}
                          disabled={subject.approvedCount === 0}
                          className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          {cycle.attemptedInCycle > 0 ? 'Continue Cycle' : 'Start Practice'}
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ==================== ADAPTIVE ASSESSMENT STAGE ==================== */}
        {tab === 'assessment' && (
          <div className="space-y-6">
            {/* Subject selector bar */}
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
              {dashboard.map((d) => (
                <button
                  key={d.subject.id}
                  type="button"
                  onClick={() => startAssessment(d.subject.id)}
                  className={`px-3.5 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    activeSubjectId === d.subject.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {d.subject.name}
                </button>
              ))}
            </div>

            {questionError && (
              <div className="px-4 py-3 text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-lg">
                {questionError}
              </div>
            )}

            {nextPayload?.cycle.cycleJustAdvanced && !feedback && (
              <div className="px-5 py-3.5 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center gap-3 text-sm text-emerald-900">
                <RotateCcw className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>
                  Cycle {nextPayload.cycle.lastCompletedCycle} completed with zero repeated questions. Cycle {nextPayload.cycle.currentCycle} has begun and your full learning history is preserved.
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Main question canvas */}
              <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
                {loadingQuestion ? (
                  <div className="space-y-4 py-8">
                    <div className="h-4 w-48 bg-slate-100 rounded animate-pulse" />
                    <div className="h-8 w-full bg-slate-100 rounded animate-pulse" />
                    <div className="space-y-3 pt-4">
                      {[0, 1, 2, 3].map((i) => (
                        <div key={i} className="h-14 bg-slate-100 rounded-lg animate-pulse" />
                      ))}
                    </div>
                  </div>
                ) : nextPayload?.emptyBank ? (
                  <div className="py-12 text-center space-y-3">
                    <h2 className="font-display text-xl font-semibold text-slate-900">
                      No approved questions available
                    </h2>
                    <p className="text-sm text-slate-600 max-w-md mx-auto">
                      {nextPayload.message} Ask a teacher to review and approve pending questions for this subject.
                    </p>
                  </div>
                ) : nextPayload?.question ? (
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-5 border-b border-slate-200">
                      <div className="text-xs text-slate-500">
                        <span>{nextPayload.question.subjectName}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{nextPayload.question.topicName}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="text-slate-800 font-medium">
                          {nextPayload.question.conceptName}
                        </span>
                      </div>
                      <div className="font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {nextPayload.question.id} · Difficulty {nextPayload.question.difficulty}/5
                      </div>
                    </div>

                    <h2 className="mt-6 font-display text-xl sm:text-2xl font-medium text-slate-900 leading-snug">
                      {nextPayload.question.prompt}
                    </h2>

                    <div className="mt-6 space-y-3" role="radiogroup" aria-label="Answer choices">
                      {nextPayload.question.options.map((opt, idx) => {
                        const letter = String.fromCharCode(65 + idx);
                        const isSelected = selectedOption === idx;
                        const isCorrectOpt = feedback?.correctIndex === idx;
                        const isWrongSelection = feedback && isSelected && !feedback.isCorrect;

                        let styleClass =
                          'border-slate-200 bg-white text-slate-900 hover:border-slate-400';
                        if (feedback) {
                          if (isCorrectOpt) {
                            styleClass = 'border-emerald-600 bg-emerald-50 text-emerald-950';
                          } else if (isWrongSelection) {
                            styleClass = 'border-rose-600 bg-rose-50 text-rose-950';
                          } else {
                            styleClass = 'border-slate-200 bg-slate-50 text-slate-500';
                          }
                        } else if (isSelected) {
                          styleClass = 'border-blue-700 bg-blue-50/70 text-slate-900';
                        }

                        return (
                          <button
                            key={idx}
                            type="button"
                            disabled={Boolean(feedback)}
                            onClick={() => setSelectedOption(idx)}
                            className={`w-full text-left px-4 py-3.5 rounded-lg border transition-colors flex items-start gap-3.5 ${styleClass}`}
                          >
                            <span className="font-mono text-xs font-semibold mt-0.5 w-6 h-6 rounded border border-current/25 flex items-center justify-center shrink-0">
                              {letter}
                            </span>
                            <span className="text-sm leading-relaxed flex-1">{opt}</span>
                            {feedback && isCorrectOpt && (
                              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                            )}
                            {feedback && isWrongSelection && (
                              <XCircle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {!feedback ? (
                      <div className="mt-7 flex items-center justify-between gap-4">
                        <span className="text-xs text-slate-500">
                          Source: {nextPayload.question.sourceReference}
                        </span>
                        <button
                          type="button"
                          onClick={handleSubmitAnswer}
                          disabled={selectedOption === null || submitting}
                          className="px-5 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                        >
                          {submitting ? 'Recording...' : 'Submit Answer'}
                        </button>
                      </div>
                    ) : (
                      <div className="mt-7 pt-6 border-t border-slate-200 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2 text-sm font-semibold">
                            {feedback.isCorrect ? (
                              <>
                                <CheckCircle2 className="w-5 h-5 text-emerald-700" />
                                <span className="text-emerald-800">Correct response</span>
                              </>
                            ) : (
                              <>
                                <XCircle className="w-5 h-5 text-rose-700" />
                                <span className="text-rose-800">
                                  Incorrect — correct option is {String.fromCharCode(65 + feedback.correctIndex)}
                                </span>
                              </>
                            )}
                          </div>
                          <div className="font-mono text-xs text-slate-600 tabular-nums">
                            BKT Mastery: {Math.round(feedback.bktBefore * 100)}% → {Math.round(feedback.bktAfter * 100)}%
                          </div>
                        </div>

                        <p className="text-sm text-slate-700 leading-relaxed">
                          {feedback.explanation}
                        </p>

                        {feedback.misconception && (
                          <div className="px-4 py-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-950 flex items-start gap-2.5">
                            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                            <div>
                              <div className="font-medium">
                                {feedback.misconception.isRepeated
                                  ? `Repeated misconception detected (${feedback.misconception.occurrences} times)`
                                  : 'Conceptual error noted'}
                              </div>
                              <div className="text-xs text-amber-900 mt-0.5">
                                <span className="font-mono">{feedback.misconception.tag}</span> — {feedback.misconception.description}
                              </div>
                            </div>
                          </div>
                        )}

                        {feedback.cycleCompletedByThisAttempt && (
                          <div className="px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-900 flex items-start gap-2.5">
                            <RotateCcw className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                            <div>
                              <span className="font-medium">
                                Cycle {feedback.cycleNumber} completed.
                              </span>{' '}
                              You attempted every approved question in this subject. Cycle {feedback.nextCycleNumber} will start with your next question while keeping all previous scores and mastery intact.
                            </div>
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-4 pt-2">
                          <span className="text-xs text-slate-500">
                            Source: {feedback.sourceReference}
                          </span>
                          <button
                            type="button"
                            onClick={() => fetchNext(activeSubjectId)}
                            className="px-5 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                          >
                            Next Question
                            <ArrowRight className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>

              {/* Right adaptive engine & cycle panel */}
              <aside className="lg:col-span-4 space-y-5">
                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <h3 className="font-display text-base font-semibold text-slate-900">
                        Cycle Progress
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {activeProgress?.subject.name ?? 'Selected Subject'} · No repetition
                      </p>
                    </div>
                    <CycleRing
                      attempted={
                        feedback?.cycle.attemptedInCycle ??
                        nextPayload?.cycle.attemptedInCycle ??
                        activeProgress?.cycle.attemptedInCycle ??
                        0
                      }
                      total={
                        feedback?.cycle.eligibleTotal ??
                        nextPayload?.cycle.eligibleTotal ??
                        activeProgress?.cycle.eligibleTotal ??
                        0
                      }
                      cycleNumber={
                        feedback?.cycle.currentCycle ??
                        nextPayload?.cycle.currentCycle ??
                        activeProgress?.cycle.currentCycle ??
                        1
                      }
                      accentHex={activeProgress?.subject.accentHex ?? '#1D4ED8'}
                      size={100}
                    />
                  </div>

                  <dl className="mt-5 pt-4 border-t border-slate-100 space-y-2.5 text-sm">
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Remaining in cycle</dt>
                      <dd className="font-mono font-medium text-slate-900 tabular-nums">
                        {feedback?.cycle.remainingInCycle ?? nextPayload?.cycle.remainingInCycle ?? 0}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Completed cycles</dt>
                      <dd className="font-mono font-medium text-slate-900 tabular-nums">
                        {feedback?.cycle.completedCycles ?? nextPayload?.cycle.completedCycles ?? 0}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Historical attempts</dt>
                      <dd className="font-mono font-medium text-slate-900 tabular-nums">
                        {feedback?.cycle.totalHistoricalAttempts ?? nextPayload?.cycle.totalHistoricalAttempts ?? 0}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Historical accuracy</dt>
                      <dd className="font-mono font-medium text-slate-900 tabular-nums">
                        {Math.round(
                          (feedback?.cycle.historicalAccuracy ?? nextPayload?.cycle.historicalAccuracy ?? 0) * 100
                        )}
                        %
                      </dd>
                    </div>
                  </dl>
                </div>

                {nextPayload?.adaptive && (
                  <div className="bg-white border border-slate-200 rounded-xl p-6">
                    <h3 className="font-display text-base font-semibold text-slate-900">
                      Adaptive Selection
                    </h3>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                      {nextPayload.adaptive.selectionReason}
                    </p>

                    <dl className="mt-4 pt-4 border-t border-slate-100 space-y-2.5 text-sm">
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-500">BKT prior mastery</dt>
                        <dd className="font-mono font-medium text-slate-900 tabular-nums">
                          {Math.round(nextPayload.adaptive.priorMastery * 100)}%
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-500">Predicted P(correct)</dt>
                        <dd className="font-mono font-medium text-slate-900 tabular-nums">
                          {Math.round(nextPayload.adaptive.predictedCorrect * 100)}%
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-500">Expected info gain</dt>
                        <dd className="font-mono font-medium text-slate-900 tabular-nums">
                          {nextPayload.adaptive.eigScore.toFixed(4)} bits
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-500">Eligible pool</dt>
                        <dd className="font-mono font-medium text-slate-900 tabular-nums">
                          {nextPayload.adaptive.eligiblePoolSize} ({nextPayload.adaptive.filteredOutInCycle} filtered)
                        </dd>
                      </div>
                    </dl>
                  </div>
                )}
              </aside>
            </div>
          </div>
        )}

        {/* ==================== REPORTS & HISTORY ==================== */}
        {tab === 'reports' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h1 className="font-display text-3xl font-semibold text-slate-900 tracking-tight">
                  Progress & Mastery Reports
                </h1>
                <p className="mt-1 text-sm text-slate-600">
                  Full cross-cycle history of attempts, BKT mastery estimates, and detected misconceptions.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="report-subject" className="text-sm text-slate-600 whitespace-nowrap">
                  Subject
                </label>
                <select
                  id="report-subject"
                  value={reportSubjectId}
                  onChange={(e) => setReportSubjectId(e.target.value)}
                  className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                >
                  <option value="all">All five subjects</option>
                  {dashboard.map((d) => (
                    <option key={d.subject.id} value={d.subject.id}>
                      {d.subject.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {loadingReports || !reports ? (
              <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
            ) : (
              <StudentReportPanel
                conceptMastery={reports.conceptMastery}
                misconceptions={reports.misconceptions}
                attempts={reports.attempts}
                cycles={reports.cycles}
              />
            )}
          </div>
        )}
      </main>
    </div>
  );
}
