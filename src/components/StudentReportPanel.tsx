import { AlertTriangle, CheckCircle2, RotateCcw } from 'lucide-react';
import type {
  AttemptHistoryRow,
  ConceptMasteryDetail,
  CycleHistoryRow,
  StudentMisconceptionRecord,
} from '../shared/types';

interface StudentReportPanelProps {
  conceptMastery: ConceptMasteryDetail[];
  misconceptions: StudentMisconceptionRecord[];
  attempts: AttemptHistoryRow[];
  cycles: CycleHistoryRow[];
}

function masteryStatusLabel(status: ConceptMasteryDetail['status']): {
  label: string;
  barClass: string;
  textClass: string;
} {
  switch (status) {
    case 'mastered':
      return { label: 'Mastered', barClass: 'bg-emerald-600', textClass: 'text-emerald-700' };
    case 'developing':
      return { label: 'Developing', barClass: 'bg-blue-600', textClass: 'text-blue-700' };
    case 'needs_focus':
      return { label: 'Needs focus', barClass: 'bg-amber-600', textClass: 'text-amber-800' };
    default:
      return { label: 'Unstarted', barClass: 'bg-slate-300', textClass: 'text-slate-500' };
  }
}

export function StudentReportPanel({
  conceptMastery,
  misconceptions,
  attempts,
  cycles,
}: StudentReportPanelProps) {
  const activeMiscs = misconceptions.filter((m) => m.status === 'active');

  return (
    <div className="space-y-8">
      {/* Concept Mastery (BKT) */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-2 pb-4 border-b border-slate-200">
          <div>
            <h3 className="font-display text-lg font-semibold text-slate-900">
              Bayesian Knowledge Tracing Mastery
            </h3>
            <p className="text-sm text-slate-600">
              Posterior mastery probability per concept across all completed cycles.
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
            {conceptMastery.filter((c) => c.status === 'mastered').length} of {conceptMastery.length} mastered (≥80%)
          </span>
        </div>

        <div className="mt-4 divide-y divide-slate-100">
          {conceptMastery.map((c) => {
            const pct = Math.round(c.pMastery * 100);
            const meta = masteryStatusLabel(c.status);
            return (
              <div
                key={c.conceptId}
                className="py-3.5 grid grid-cols-1 md:grid-cols-12 gap-3 items-center"
              >
                <div className="md:col-span-5 min-w-0">
                  <div className="text-sm font-medium text-slate-900 truncate">
                    {c.conceptName}
                  </div>
                  <div className="text-xs text-slate-500 truncate">
                    {c.topicName} · {c.attempts} attempts
                    {c.attempts > 0 ? ` · ${Math.round(c.accuracy * 100)}% accuracy` : ''}
                  </div>
                </div>
                <div className="md:col-span-5 flex items-center gap-3">
                  <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${meta.barClass}`}
                      style={{
                        width: `${Math.max(2, pct)}%`,
                        transition: 'width 200ms cubic-bezier(0.16, 1, 0.3, 1)',
                      }}
                    />
                  </div>
                  <span className="font-mono text-sm font-medium text-slate-900 tabular-nums w-12 text-right">
                    {pct}%
                  </span>
                </div>
                <div className={`md:col-span-2 text-xs font-medium md:text-right whitespace-nowrap ${meta.textClass}`}>
                  {meta.label}
                </div>
              </div>
            );
          })}
          {conceptMastery.length === 0 && (
            <p className="py-8 text-sm text-slate-500 text-center">No concepts found for this filter.</p>
          )}
        </div>
      </section>

      {/* Misconceptions + Completed Cycles */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
          <div className="pb-4 border-b border-slate-200 flex items-baseline justify-between gap-4">
            <h3 className="font-display text-lg font-semibold text-slate-900">
              Misconception Tracking
            </h3>
            <span className="font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
              {activeMiscs.length} active repeated
            </span>
          </div>

          {misconceptions.length === 0 ? (
            <p className="py-8 text-sm text-slate-500">
              No recurring conceptual errors detected yet. Wrong answers with tagged misconceptions will appear here.
            </p>
          ) : (
            <div className="mt-2 divide-y divide-slate-100">
              {misconceptions.map((m) => (
                <div key={m.id} className="py-4 flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span>{m.subjectName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{m.conceptName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{m.occurrences}x seen</span>
                    </div>
                    <p className="mt-1 text-sm font-medium text-slate-900 font-mono">
                      {m.tag}
                    </p>
                    <p className="mt-0.5 text-sm text-slate-600">{m.description}</p>
                  </div>
                  <div className="shrink-0 flex items-center gap-1.5 text-xs font-medium whitespace-nowrap pt-1">
                    {m.status === 'active' ? (
                      <>
                        <AlertTriangle className="w-3.5 h-3.5 text-rose-700" />
                        <span className="text-rose-700">Active</span>
                      </>
                    ) : m.status === 'resolved' ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                        <span className="text-emerald-700">Resolved</span>
                      </>
                    ) : (
                      <span className="text-amber-700">Monitoring</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
          <div className="pb-4 border-b border-slate-200 flex items-baseline justify-between gap-4">
            <h3 className="font-display text-lg font-semibold text-slate-900">
              Completed Cycles
            </h3>
            <span className="font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
              {cycles.length} archived
            </span>
          </div>

          {cycles.length === 0 ? (
            <p className="py-8 text-sm text-slate-500">
              No question cycles completed yet. Completing every approved question in a subject archives that cycle here before Cycle 2 begins.
            </p>
          ) : (
            <div className="mt-2 divide-y divide-slate-100">
              {cycles.map((cy) => (
                <div key={cy.id} className="py-3.5 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 flex items-center gap-2">
                      <RotateCcw className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                      <span>
                        {cy.subjectName} — Cycle {cy.cycleNumber}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                      {cy.questionsCompleted} questions · {new Date(cy.completedAt).toLocaleDateString()}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                      {Math.round(cy.accuracy * 100)}%
                    </div>
                    <div className="text-xs text-slate-500 font-mono tabular-nums">
                      {cy.correctCount}/{cy.questionsCompleted}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Preserved Historical Attempt Log */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-baseline justify-between gap-4">
          <div>
            <h3 className="font-display text-lg font-semibold text-slate-900">
              Learning & Attempt History
            </h3>
            <p className="text-sm text-slate-600">
              Permanent record across all cycles; starting a new cycle never erases prior attempts.
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
            {attempts.length} attempts shown
          </span>
        </div>

        {attempts.length === 0 ? (
          <p className="px-6 py-10 text-sm text-slate-500 text-center">
            No attempts recorded yet. Select a subject to begin Cycle 1.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-4 whitespace-nowrap">Date</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Subject</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Question</th>
                  <th className="py-2.5 px-4 whitespace-nowrap text-right">Cycle</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Result</th>
                  <th className="py-2.5 px-4 whitespace-nowrap text-right">BKT Shift</th>
                  <th className="py-2.5 px-4 whitespace-nowrap text-right">EIG</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {attempts.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
                      {new Date(a.attemptedAt).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="py-2.5 px-4 text-slate-900 whitespace-nowrap">
                      {a.subjectName}
                    </td>
                    <td className="py-2.5 px-4 max-w-xs">
                      <div className="font-mono text-xs text-slate-500">{a.questionId} · {a.conceptName}</div>
                      <div className="text-slate-800 truncate">{a.prompt}</div>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-700 tabular-nums text-right whitespace-nowrap">
                      C{a.cycleNumber}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      {a.isCorrect ? (
                        <span className="text-xs font-medium text-emerald-700">Correct</span>
                      ) : (
                        <span className="text-xs font-medium text-rose-700">Incorrect</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-700 tabular-nums text-right whitespace-nowrap">
                      {Math.round(a.bktBefore * 100)}% → {Math.round(a.bktAfter * 100)}%
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-600 tabular-nums text-right whitespace-nowrap">
                      {a.eigScore.toFixed(3)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
