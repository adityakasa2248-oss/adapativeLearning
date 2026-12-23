import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Check,
  FileText,
  Plus,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { StudentReportPanel } from './StudentReportPanel';
import type {
  AttemptHistoryRow,
  ConceptMasteryDetail,
  CycleHistoryRow,
  QuestionRecord,
  ReferenceMaterialRecord,
  SafeUser,
  StudentMisconceptionRecord,
  SubjectDetail,
  TeacherDashboardOverview,
} from '../shared/types';

interface TeacherWorkspaceProps {
  user: SafeUser;
  onSignOut: () => void;
}

type TeacherTab = 'overview' | 'questions' | 'references' | 'cycles';

export function TeacherWorkspace({ user, onSignOut }: TeacherWorkspaceProps) {
  const [tab, setTab] = useState<TeacherTab>('overview');
  const [overview, setOverview] = useState<TeacherDashboardOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Question bank state
  const [qSubjectFilter, setQSubjectFilter] = useState<string>('all');
  const [qStatusFilter, setQStatusFilter] = useState<string>('pending');
  const [qSearch, setQSearch] = useState<string>('');
  const [questions, setQuestions] = useState<QuestionRecord[]>([]);
  const [loadingQuestions, setLoadingQuestions] = useState(false);
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  // Manual question modal state
  const [showAddForm, setShowAddForm] = useState(false);
  const [manualSubjectId, setManualSubjectId] = useState<string>('math');
  const [manualSubjectDetail, setManualSubjectDetail] = useState<SubjectDetail | null>(null);
  const [manualTopicId, setManualTopicId] = useState<string>('');
  const [manualConceptId, setManualConceptId] = useState<string>('');
  const [manualDifficulty, setManualDifficulty] = useState<number>(2);
  const [manualPrompt, setManualPrompt] = useState('');
  const [manualOptions, setManualOptions] = useState(['', '', '', '']);
  const [manualCorrectIndex, setManualCorrectIndex] = useState(0);
  const [manualExplanation, setManualExplanation] = useState('');
  const [manualSource, setManualSource] = useState('');
  const [manualApproveNow, setManualApproveNow] = useState(false);
  const [manualFeedback, setManualFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [savingManual, setSavingManual] = useState(false);

  // Reference materials & AI generator state
  const [references, setReferences] = useState<ReferenceMaterialRecord[]>([]);
  const [refSubjectFilter, setRefSubjectFilter] = useState<string>('all');
  const [genSubjectId, setGenSubjectId] = useState<string>('math');
  const [genTitle, setGenTitle] = useState('');
  const [genSourceLabel, setGenSourceLabel] = useState('');
  const [genText, setGenText] = useState('');
  const [genCount, setGenCount] = useState(4);
  const [genFileName, setGenFileName] = useState<string | null>(null);
  const [genDocBase64, setGenDocBase64] = useState<string | undefined>(undefined);
  const [genDocMime, setGenDocMime] = useState<string | undefined>(undefined);
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [genResult, setGenResult] = useState<{
    generatedCount: number;
    addedPendingQuestions: QuestionRecord[];
    skippedDuplicates: Array<{ prompt: string; reason: string; matchedQuestionId?: string }>;
  } | null>(null);

  // Student cycle filter & report drawer
  const [cycleSubjectFilter, setCycleSubjectFilter] = useState<string>('all');
  const [inspectedStudent, setInspectedStudent] = useState<{
    studentId: string;
    fullName: string;
    subjectId: string;
  } | null>(null);
  const [inspectedReport, setInspectedReport] = useState<{
    conceptMastery: ConceptMasteryDetail[];
    misconceptions: StudentMisconceptionRecord[];
    attempts: AttemptHistoryRow[];
    cycles: CycleHistoryRow[];
  } | null>(null);
  const [loadingInspected, setLoadingInspected] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    setErrorBanner(null);
    try {
      const data = await api.teacherOverview();
      setOverview(data);
    } catch (err) {
      setErrorBanner(err instanceof ApiError ? err.message : 'Unable to load teacher overview.');
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const loadQuestions = useCallback(async () => {
    setLoadingQuestions(true);
    try {
      const data = await api.teacherQuestions({
        subjectId: qSubjectFilter,
        status: qStatusFilter,
        search: qSearch,
      });
      setQuestions(data.questions);
    } catch (err) {
      setErrorBanner(err instanceof ApiError ? err.message : 'Unable to load question bank.');
    } finally {
      setLoadingQuestions(false);
    }
  }, [qSubjectFilter, qStatusFilter, qSearch]);

  const loadReferences = useCallback(async () => {
    try {
      const data = await api.teacherReferences(refSubjectFilter);
      setReferences(data.references);
    } catch (err) {
      setErrorBanner(err instanceof ApiError ? err.message : 'Unable to load reference materials.');
    }
  }, [refSubjectFilter]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (tab === 'questions') loadQuestions();
  }, [tab, loadQuestions]);

  useEffect(() => {
    if (tab === 'references') loadReferences();
  }, [tab, loadReferences]);

  useEffect(() => {
    if (!showAddForm) return;
    let active = true;
    api
      .getSubjectDetail(manualSubjectId)
      .then((res) => {
        if (!active) return;
        setManualSubjectDetail(res.subject);
        const firstTopic = res.subject.topics[0];
        setManualTopicId(firstTopic?.id ?? '');
        setManualConceptId(firstTopic?.concepts[0]?.id ?? '');
      })
      .catch(() => {
        // leave current
      });
    return () => {
      active = false;
    };
  }, [showAddForm, manualSubjectId]);

  async function handleReview(questionId: string, status: 'approved' | 'rejected' | 'pending') {
    setReviewingId(questionId);
    setErrorBanner(null);
    try {
      await api.reviewQuestion(questionId, { status });
      await Promise.all([loadQuestions(), loadOverview()]);
    } catch (err) {
      setErrorBanner(err instanceof ApiError ? err.message : 'Unable to update question status.');
    } finally {
      setReviewingId(null);
    }
  }

  async function handleCreateManualQuestion(e: FormEvent) {
    e.preventDefault();
    setSavingManual(true);
    setManualFeedback(null);
    try {
      const res = await api.createManualQuestion({
        subjectId: manualSubjectId,
        topicId: manualTopicId,
        conceptId: manualConceptId,
        difficulty: manualDifficulty,
        prompt: manualPrompt,
        options: manualOptions,
        correctIndex: manualCorrectIndex,
        explanation: manualExplanation,
        sourceReference: manualSource,
        approveImmediately: manualApproveNow,
      });
      setManualFeedback({
        type: 'ok',
        text: `Added ${res.question.id} (${res.question.status}).`,
      });
      setManualPrompt('');
      setManualOptions(['', '', '', '']);
      setManualExplanation('');
      await Promise.all([loadQuestions(), loadOverview()]);
    } catch (err) {
      setManualFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to add question.',
      });
    } finally {
      setSavingManual(false);
    }
  }

  function handleReferenceFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setGenError(null);
    setGenFileName(file.name);
    if (!genTitle) setGenTitle(file.name.replace(/\.[^.]+$/, ''));
    if (!genSourceLabel) setGenSourceLabel(file.name);

    const lower = file.name.toLowerCase();
    if (file.type === 'application/pdf' || lower.endsWith('.pdf')) {
      if (file.size > 5 * 1024 * 1024) {
        setGenError('Please upload a PDF smaller than 5 MB.');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = result.indexOf(',');
        setGenDocBase64(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
        setGenDocMime('application/pdf');
      };
      reader.readAsDataURL(file);
    } else {
      setGenDocBase64(undefined);
      setGenDocMime(undefined);
      const reader = new FileReader();
      reader.onload = () => {
        setGenText(typeof reader.result === 'string' ? reader.result : '');
      };
      reader.readAsText(file);
    }
  }

  async function handleGenerateFromRef(e: FormEvent) {
    e.preventDefault();
    setGenerating(true);
    setGenError(null);
    setGenResult(null);
    try {
      const res = await api.generateFromReference({
        subjectId: genSubjectId,
        title: genTitle,
        sourceLabel: genSourceLabel || genTitle,
        contentText: genText,
        fileName: genFileName,
        documentBase64: genDocBase64,
        documentMimeType: genDocMime,
        count: genCount,
      });
      setGenResult({
        generatedCount: res.generatedCount,
        addedPendingQuestions: res.addedPendingQuestions,
        skippedDuplicates: res.skippedDuplicates,
      });
      await Promise.all([loadReferences(), loadOverview()]);
    } catch (err) {
      setGenError(
        err instanceof ApiError ? err.message : 'Unable to generate questions from reference material.'
      );
    } finally {
      setGenerating(false);
    }
  }

  async function openStudentReport(studentId: string, fullName: string, subjectId: string) {
    setInspectedStudent({ studentId, fullName, subjectId });
    setLoadingInspected(true);
    try {
      const data = await api.teacherStudentReports(studentId, subjectId);
      setInspectedReport(data);
    } finally {
      setLoadingInspected(false);
    }
  }

  const subjects = overview?.subjects ?? [];
  const filteredStudentCycles = (overview?.studentCycles ?? []).filter((row) =>
    cycleSubjectFilter === 'all' ? true : row.subjectId === cycleSubjectFilter
  );

  const selectedManualTopic = manualSubjectDetail?.topics.find((t) => t.id === manualTopicId);

  return (
    <div className="min-h-screen bg-[#F6F8FB] flex flex-col">
      {/* Strict 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setTab('overview')}
            className="font-display text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Scholara
          </button>

          <nav className="flex items-center gap-6 text-sm font-medium overflow-x-auto">
            <button
              type="button"
              onClick={() => setTab('overview')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                tab === 'overview'
                  ? 'border-blue-700 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Overview
            </button>
            <button
              type="button"
              onClick={() => setTab('questions')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                tab === 'questions'
                  ? 'border-blue-700 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Question Bank
            </button>
            <button
              type="button"
              onClick={() => setTab('references')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                tab === 'references'
                  ? 'border-blue-700 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Reference AI
            </button>
            <button
              type="button"
              onClick={() => setTab('cycles')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                tab === 'cycles'
                  ? 'border-blue-700 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Student Cycles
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
        {errorBanner && (
          <div className="mb-6 px-4 py-3 text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-lg flex items-center justify-between gap-4">
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="text-rose-700 hover:text-rose-900"
              aria-label="Dismiss error"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* ==================== OVERVIEW ==================== */}
        {tab === 'overview' && (
          <div className="space-y-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <p className="text-xs text-slate-500">
                  Teacher Console · {user.fullName}
                </p>
                <h1 className="mt-1 font-display text-3xl font-semibold text-slate-900 tracking-tight">
                  Curriculum & Question Governance
                </h1>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setQStatusFilter('pending');
                    setTab('questions');
                  }}
                  className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  Review Pending ({overview?.totals.pendingQuestions ?? 0})
                </button>
              </div>
            </div>

            {loadingOverview || !overview ? (
              <div className="h-48 bg-white border border-slate-200 rounded-xl animate-pulse" />
            ) : (
              <>
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 bg-white border border-slate-200 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
                  <div className="p-5">
                    <div className="text-xs text-slate-500">Approved</div>
                    <div className="mt-1 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
                      {overview.totals.approvedQuestions}
                    </div>
                  </div>
                  <div className="p-5">
                    <div className="text-xs text-slate-500">Pending review</div>
                    <div className="mt-1 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
                      {overview.totals.pendingQuestions}
                    </div>
                  </div>
                  <div className="p-5">
                    <div className="text-xs text-slate-500">Rejected</div>
                    <div className="mt-1 font-mono text-2xl font-semibold text-rose-700 tabular-nums">
                      {overview.totals.rejectedQuestions}
                    </div>
                  </div>
                  <div className="p-5">
                    <div className="text-xs text-slate-500">Students</div>
                    <div className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                      {overview.totals.students}
                    </div>
                  </div>
                  <div className="p-5">
                    <div className="text-xs text-slate-500">Total attempts</div>
                    <div className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                      {overview.totals.totalAttempts}
                    </div>
                  </div>
                  <div className="p-5">
                    <div className="text-xs text-slate-500">Reference docs</div>
                    <div className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                      {overview.totals.referenceMaterials}
                    </div>
                  </div>
                </div>

                <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-6 py-4 border-b border-slate-200 flex items-baseline justify-between gap-4">
                    <div>
                      <h2 className="font-display text-lg font-semibold text-slate-900">
                        All Five Subjects — Question Bank Status
                      </h2>
                      <p className="text-sm text-slate-600">
                        Only approved questions are served to students inside their adaptive cycles.
                      </p>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                          <th className="py-3 px-6">Subject</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">Topics</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">Concepts</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">Approved</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">Pending</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">Rejected</th>
                          <th className="py-3 px-4 text-right whitespace-nowrap">References</th>
                          <th className="py-3 px-6 text-right whitespace-nowrap">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-sm">
                        {overview.subjects.map((s) => (
                          <tr key={s.id} className="hover:bg-slate-50/70">
                            <td className="py-3.5 px-6">
                              <div className="font-medium text-slate-900">{s.name}</div>
                              <div className="text-xs text-slate-500 font-mono">{s.code}</div>
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700">
                              {s.topicCount}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700">
                              {s.conceptCount}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono font-semibold tabular-nums text-emerald-700">
                              {s.approvedCount}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono font-semibold tabular-nums text-amber-700">
                              {s.pendingCount}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-600">
                              {s.rejectedCount}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700">
                              {s.referenceCount}
                            </td>
                            <td className="py-3.5 px-6 text-right whitespace-nowrap space-x-3">
                              <button
                                type="button"
                                onClick={() => {
                                  setQSubjectFilter(s.id);
                                  setQStatusFilter(s.pendingCount > 0 ? 'pending' : 'all');
                                  setTab('questions');
                                }}
                                className="text-xs font-medium text-blue-700 hover:text-blue-900"
                              >
                                Manage bank
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setGenSubjectId(s.id);
                                  setRefSubjectFilter(s.id);
                                  setTab('references');
                                }}
                                className="text-xs font-medium text-slate-600 hover:text-slate-900"
                              >
                                Add material
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </>
            )}
          </div>
        )}

        {/* ==================== QUESTION BANK & APPROVAL ==================== */}
        {tab === 'questions' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h1 className="font-display text-3xl font-semibold text-slate-900 tracking-tight">
                  Question Bank & Review
                </h1>
                <p className="mt-1 text-sm text-slate-600">
                  Approve or reject generated questions before they enter student assessment cycles.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAddForm((v) => !v);
                  setManualFeedback(null);
                }}
                className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                Add Question
              </button>
            </div>

            {showAddForm && (
              <form
                onSubmit={handleCreateManualQuestion}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
              >
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <h2 className="font-display text-lg font-semibold text-slate-900">
                    Add Question (with duplicate detection)
                  </h2>
                  <button
                    type="button"
                    onClick={() => setShowAddForm(false)}
                    className="text-slate-500 hover:text-slate-800"
                    aria-label="Close form"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {manualFeedback && (
                  <div
                    className={`px-4 py-2.5 text-sm rounded-lg border ${
                      manualFeedback.type === 'ok'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                  >
                    {manualFeedback.text}
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Subject</label>
                    <select
                      value={manualSubjectId}
                      onChange={(e) => setManualSubjectId(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    >
                      {subjects.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Topic</label>
                    <select
                      value={manualTopicId}
                      onChange={(e) => {
                        setManualTopicId(e.target.value);
                        const t = manualSubjectDetail?.topics.find((x) => x.id === e.target.value);
                        setManualConceptId(t?.concepts[0]?.id ?? '');
                      }}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    >
                      {manualSubjectDetail?.topics.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Concept</label>
                    <select
                      value={manualConceptId}
                      onChange={(e) => setManualConceptId(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    >
                      {selectedManualTopic?.concepts.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Difficulty (1–5)
                    </label>
                    <select
                      value={manualDifficulty}
                      onChange={(e) => setManualDifficulty(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    >
                      {[1, 2, 3, 4, 5].map((d) => (
                        <option key={d} value={d}>
                          Level {d}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Question prompt
                  </label>
                  <textarea
                    required
                    rows={2}
                    value={manualPrompt}
                    onChange={(e) => setManualPrompt(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {manualOptions.map((opt, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="manual-correct"
                        checked={manualCorrectIndex === idx}
                        onChange={() => setManualCorrectIndex(idx)}
                        aria-label={`Mark option ${String.fromCharCode(65 + idx)} correct`}
                      />
                      <input
                        required
                        type="text"
                        value={opt}
                        onChange={(e) => {
                          const copy = [...manualOptions];
                          copy[idx] = e.target.value;
                          setManualOptions(copy);
                        }}
                        placeholder={`Option ${String.fromCharCode(65 + idx)}`}
                        className="flex-1 px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                      />
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Explanation
                    </label>
                    <input
                      required
                      type="text"
                      value={manualExplanation}
                      onChange={(e) => setManualExplanation(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Source reference
                    </label>
                    <input
                      required
                      type="text"
                      value={manualSource}
                      onChange={(e) => setManualSource(e.target.value)}
                      placeholder="Chapter 3, Section 3.2"
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                  <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      checked={manualApproveNow}
                      onChange={(e) => setManualApproveNow(e.target.checked)}
                    />
                    Approve immediately for student cycles
                  </label>
                  <button
                    type="submit"
                    disabled={savingManual}
                    className="px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50"
                  >
                    {savingManual ? 'Checking & Saving...' : 'Save Question'}
                  </button>
                </div>
              </form>
            )}

            {/* Filters */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                  {(['all', 'pending', 'approved', 'rejected'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setQStatusFilter(st)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap shrink-0 ${
                        qStatusFilter === st
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>

                <select
                  value={qSubjectFilter}
                  onChange={(e) => setQSubjectFilter(e.target.value)}
                  className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                >
                  <option value="all">All five subjects</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={qSearch}
                  onChange={(e) => setQSearch(e.target.value)}
                  placeholder="Search prompt, ID, concept..."
                  className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {loadingQuestions ? (
              <div className="space-y-3">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-36 bg-white border border-slate-200 rounded-xl animate-pulse" />
                ))}
              </div>
            ) : questions.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-600">
                No questions match the current filter.
              </div>
            ) : (
              <div className="space-y-4">
                {questions.map((q) => (
                  <article
                    key={q.id}
                    className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="text-xs text-slate-500 font-mono">
                          {q.id} · {q.subjectId.toUpperCase()} · {q.topicName} · {q.conceptName} · Difficulty {q.difficulty}/5 · {q.origin.replace('_', ' ')}
                        </div>
                        <h3 className="text-base font-medium text-slate-900 leading-snug">
                          {q.prompt}
                        </h3>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`text-xs font-medium capitalize mr-2 ${
                            q.status === 'approved'
                              ? 'text-emerald-700'
                              : q.status === 'pending'
                                ? 'text-amber-700'
                                : 'text-rose-700'
                          }`}
                        >
                          {q.status}
                        </span>
                        {q.status !== 'approved' && (
                          <button
                            type="button"
                            disabled={reviewingId === q.id}
                            onClick={() => handleReview(q.id, 'approved')}
                            className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Approve
                          </button>
                        )}
                        {q.status !== 'rejected' && (
                          <button
                            type="button"
                            disabled={reviewingId === q.id}
                            onClick={() => handleReview(q.id, 'rejected')}
                            className="px-3 py-1.5 text-xs font-medium text-rose-700 border border-rose-200 bg-rose-50 rounded-lg hover:bg-rose-100 disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <X className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-sm">
                      {q.options.map((opt, idx) => (
                        <div
                          key={idx}
                          className={`px-3 py-2 rounded-lg border ${
                            idx === q.correctIndex
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-950 font-medium'
                              : 'border-slate-100 bg-slate-50 text-slate-700'
                          }`}
                        >
                          <span className="font-mono text-xs mr-2">
                            {String.fromCharCode(65 + idx)}.
                          </span>
                          {opt}
                        </div>
                      ))}
                    </div>

                    <div className="pt-3 border-t border-slate-100 text-xs text-slate-600 flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
                      <p className="leading-relaxed">
                        <span className="font-medium text-slate-800">Explanation:</span> {q.explanation}
                      </p>
                      <span className="text-slate-500 whitespace-nowrap shrink-0">
                        Source: {q.sourceReference}
                      </span>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ==================== REFERENCE MATERIALS & AI GENERATOR ==================== */}
        {tab === 'references' && (
          <div className="space-y-8">
            <div>
              <h1 className="font-display text-3xl font-semibold text-slate-900 tracking-tight">
                Reference Materials & Question Generation
              </h1>
              <p className="mt-1 text-sm text-slate-600 max-w-2xl">
                Upload PDF, TXT, or Markdown materials—or paste study notes—for any of the five subjects. Generated questions pass semantic deduplication and enter the pending queue for your approval.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <form
                onSubmit={handleGenerateFromRef}
                className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
              >
                <div className="pb-3 border-b border-slate-100 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-blue-700" />
                  <h2 className="font-display text-lg font-semibold text-slate-900">
                    Process Reference Material
                  </h2>
                </div>

                {genError && (
                  <div className="px-4 py-3 text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-lg">
                    {genError}
                  </div>
                )}

                {genResult && (
                  <div className="px-4 py-3 text-sm text-emerald-950 bg-emerald-50 border border-emerald-200 rounded-lg space-y-1.5">
                    <div className="font-medium">
                      Generated {genResult.generatedCount} draft(s): {genResult.addedPendingQuestions.length} added to Pending Review, {genResult.skippedDuplicates.length} duplicate(s) skipped.
                    </div>
                    {genResult.skippedDuplicates.length > 0 && (
                      <ul className="text-xs text-amber-900 list-disc pl-5 space-y-0.5">
                        {genResult.skippedDuplicates.map((d, i) => (
                          <li key={i}>
                            Skipped near-duplicate ({d.matchedQuestionId ?? 'existing'}): {d.reason}
                          </li>
                        ))}
                      </ul>
                    )}
                    {genResult.addedPendingQuestions.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setQSubjectFilter(genSubjectId);
                          setQStatusFilter('pending');
                          setTab('questions');
                        }}
                        className="text-xs font-semibold text-blue-800 underline"
                      >
                        Open pending queue to review & approve
                      </button>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Target subject
                    </label>
                    <select
                      value={genSubjectId}
                      onChange={(e) => setGenSubjectId(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    >
                      {subjects.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.code})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Draft questions to generate
                    </label>
                    <select
                      value={genCount}
                      onChange={(e) => setGenCount(Number(e.target.value))}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    >
                      {[2, 3, 4, 5, 6, 8].map((n) => (
                        <option key={n} value={n}>
                          {n} questions
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Document title
                    </label>
                    <input
                      required
                      type="text"
                      value={genTitle}
                      onChange={(e) => setGenTitle(e.target.value)}
                      placeholder="Week 4 Lecture Notes: Eigenvalues"
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Source citation label
                    </label>
                    <input
                      type="text"
                      value={genSourceLabel}
                      onChange={(e) => setGenSourceLabel(e.target.value)}
                      placeholder="MATH-201 Lecture 4 PDF"
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Upload file (.pdf, .txt, .md)
                  </label>
                  <label className="flex items-center justify-center gap-2 px-4 py-3 border border-dashed border-slate-300 rounded-lg text-sm text-slate-600 hover:bg-slate-50 cursor-pointer">
                    <Upload className="w-4 h-4" />
                    <span className="truncate">
                      {genFileName ? `Selected: ${genFileName}` : 'Choose reference document'}
                    </span>
                    <input
                      type="file"
                      accept=".pdf,.txt,.md,.csv"
                      onChange={handleReferenceFileChange}
                      className="hidden"
                    />
                  </label>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Or paste reference content
                  </label>
                  <textarea
                    rows={7}
                    value={genText}
                    onChange={(e) => setGenText(e.target.value)}
                    placeholder="Paste textbook excerpts, lecture notes, formulas, or syllabus definitions here..."
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="flex items-center justify-between gap-4 pt-2">
                  <span className="text-xs text-slate-500">
                    All generated questions enter Pending status first.
                  </span>
                  <button
                    type="submit"
                    disabled={generating}
                    className="px-5 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {generating ? 'Extracting & Generating...' : 'Generate Draft Questions'}
                  </button>
                </div>
              </form>

              <aside className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100">
                  <h2 className="font-display text-lg font-semibold text-slate-900">
                    Reference Library
                  </h2>
                  <select
                    value={refSubjectFilter}
                    onChange={(e) => setRefSubjectFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="all">All subjects</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="divide-y divide-slate-100">
                  {references.map((r) => (
                    <div key={r.id} className="py-3.5 space-y-1">
                      <div className="flex items-start gap-2">
                        <FileText className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900">{r.title}</div>
                          <div className="text-xs text-slate-500 font-mono">
                            {r.subjectName} · {r.questionsGenerated} questions · {r.sourceLabel}
                          </div>
                          <p className="text-xs text-slate-600 mt-1 line-clamp-2">
                            {r.contentPreview}
                          </p>
                        </div>
                      </div>
                    </div>
                  ))}
                  {references.length === 0 && (
                    <p className="py-6 text-sm text-slate-500 text-center">
                      No reference materials yet for this filter.
                    </p>
                  )}
                </div>
              </aside>
            </div>
          </div>
        )}

        {/* ==================== STUDENT CYCLES MONITOR ==================== */}
        {tab === 'cycles' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h1 className="font-display text-3xl font-semibold text-slate-900 tracking-tight">
                  Student Question-Cycle Progress
                </h1>
                <p className="mt-1 text-sm text-slate-600">
                  Independent cycle tracking per student and per subject. Inspect any student to view full BKT mastery and preserved attempt history.
                </p>
              </div>
              <select
                value={cycleSubjectFilter}
                onChange={(e) => setCycleSubjectFilter(e.target.value)}
                className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              >
                <option value="all">All five subjects</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              {filteredStudentCycles.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-600">
                  No student accounts have registered yet. Once students sign up and practice, their independent cycle progress appears here.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                        <th className="py-3 px-5">Student</th>
                        <th className="py-3 px-4">Subject</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Cycle</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Attempted / Pool</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Completed</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Total Hist.</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Accuracy</th>
                        <th className="py-3 px-4 text-right whitespace-nowrap">Mastery</th>
                        <th className="py-3 px-5 text-right whitespace-nowrap">Report</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {filteredStudentCycles.map((row) => (
                        <tr
                          key={`${row.studentId}-${row.subjectId}`}
                          className="hover:bg-slate-50/70"
                        >
                          <td className="py-3 px-5">
                            <div className="font-medium text-slate-900">{row.fullName}</div>
                            <div className="text-xs text-slate-500">{row.email}</div>
                          </td>
                          <td className="py-3 px-4 text-slate-800 whitespace-nowrap">
                            {row.subjectName}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                            C{row.currentCycle}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                            {row.attemptedInCycle} / {row.eligibleTotal}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                            {row.completedCycles}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                            {row.totalAttempts}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                            {Math.round(row.accuracy * 100)}%
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                            {Math.round(row.averageMastery * 100)}%
                          </td>
                          <td className="py-3 px-5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                openStudentReport(row.studentId, row.fullName, row.subjectId)
                              }
                              className="text-xs font-medium text-blue-700 hover:text-blue-900"
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {inspectedStudent && (
              <div className="space-y-4 pt-4">
                <div className="flex items-center justify-between gap-4">
                  <h2 className="font-display text-xl font-semibold text-slate-900">
                    Detailed Report: {inspectedStudent.fullName}
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setInspectedStudent(null);
                      setInspectedReport(null);
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                  >
                    Close Report
                  </button>
                </div>
                {loadingInspected || !inspectedReport ? (
                  <div className="h-48 bg-white border border-slate-200 rounded-xl animate-pulse" />
                ) : (
                  <StudentReportPanel
                    conceptMastery={inspectedReport.conceptMastery}
                    misconceptions={inspectedReport.misconceptions}
                    attempts={inspectedReport.attempts}
                    cycles={inspectedReport.cycles}
                  />
                )}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
