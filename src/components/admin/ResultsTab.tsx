import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BarChart3, CheckCircle2, Crown, Download, Medal, RefreshCw } from 'lucide-react';
import type { AdminResultsDetailsResponse, StageResultDoc } from '../../types/cyberxcape';
import {
  type AdminTabProps,
  Badge,
  EmptyState,
  Panel,
  btnGhost,
  downloadText,
  formatDuration,
  qualificationBadgeClasses,
  sanitizeCsvCell,
  strikeBadgeClasses,
} from './shared';

type View = 'overall' | 'stage1' | 'stage2';

function rankFor(view: View, results: StageResultDoc[]): StageResultDoc[] {
  if (view === 'overall') return results;
  const key = view === 'stage1' ? 'stage1' : 'stage2';
  return [...results]
    .filter((r) => (view === 'stage2' ? r.stage2SubmittedAtMs !== null : true))
    .sort((a, b) => {
      const dqA = a.qualificationStatus === 'DISQUALIFIED' && view === 'stage2';
      const dqB = b.qualificationStatus === 'DISQUALIFIED' && view === 'stage2';
      if (dqA !== dqB) return dqA ? 1 : -1;
      const sa = key === 'stage1' ? a.stage1Score : a.stage2Score;
      const sb = key === 'stage1' ? b.stage1Score : b.stage2Score;
      if (sb !== sa) return sb - sa;
      const ta = key === 'stage1' ? a.stage1ElapsedMs : a.stage2ElapsedMs;
      const tb = key === 'stage1' ? b.stage1ElapsedMs : b.stage2ElapsedMs;
      return ta - tb;
    });
}

export const ResultsTab: React.FC<AdminTabProps> = ({ snap, api, notify, fail, confirm }) => {
  const { results, verificationMap, questions, eventConfig } = snap;
  const maxStrikes = eventConfig.maxStrikes ?? 3;
  const [view, setView] = useState<View>('overall');
  const [details, setDetails] = useState<AdminResultsDetailsResponse | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [regrading, setRegrading] = useState<1 | 2 | null>(null);
  const [exportingS2Tests, setExportingS2Tests] = useState(false);

  const rows = useMemo(() => rankFor(view, results), [view, results]);
  const activeQuestions = useMemo(() => questions.filter((q) => q.isActive), [questions]);
  const qCount = activeQuestions.length;

  const loadDetails = useCallback(async () => {
    setLoadingDetails(true);
    try {
      const res = await api<AdminResultsDetailsResponse>('/api/admin/results/details');
      setDetails(res);
    } catch (err) {
      fail(err);
    } finally {
      setLoadingDetails(false);
    }
  }, [api, fail]);

  useEffect(() => {
    if (results.length > 0) {
      void loadDetails();
    }
  }, [results.length, loadDetails]);

  const exportCsv = () => {
    const header = [
      'Rank', 'Team Code', 'Team Name', 'Mode', 'Members', 'Qualification', 'Strikes',
      'Stage 1 Score', 'Stage 1 Correct', 'Stage 1 Time (s)', 'Stage 2 Score', 'Stage 2 Tests Passed',
      'Stage 2 Time (s)', 'Total Score', 'Total Time (s)', 'Server Proof',
    ];
    const body = rows.map((r, i) =>
      [
        String(i + 1), r.teamCode, r.teamName, r.teamMode, r.memberNames.join('; '), r.qualificationStatus,
        `${r.strikeCount}/${maxStrikes}`, String(r.stage1Score), String(r.stage1CorrectCount),
        String(Math.round(r.stage1ElapsedMs / 1000)), String(r.stage2Score),
        `${r.stage2PassedCount}/${r.stage2TotalCases}`, String(Math.round(r.stage2ElapsedMs / 1000)),
        String(r.totalScore), String(Math.round(r.totalElapsedMs / 1000)),
        verificationMap[r.teamCode] ? 'VERIFIED' : 'UNVERIFIED',
      ].map(sanitizeCsvCell).join(',')
    );
    downloadText(`tech-arena-${view}-results-${Date.now()}.csv`, [header.join(','), ...body].join('\n'));
  };

  const exportAnswerMatrixCsv = async () => {
    try {
      const data = details ?? (await api<AdminResultsDetailsResponse>('/api/admin/results/details'));
      const header = [
        'Team Code',
        'Team Name',
        ...activeQuestions.map((q, i) => `Q${i + 1} (${String.fromCharCode(65 + q.correctIndex)})`),
      ];
      const body = data.stage1Matrix.map((row) =>
        [
          row.teamCode,
          row.teamName,
          ...activeQuestions.map((q) => {
            const idx = row.answers[q.id];
            if (typeof idx !== 'number') return '-';
            return `${String.fromCharCode(65 + idx)}${idx === q.correctIndex ? ' ✓' : ''}`;
          }),
        ]
          .map(sanitizeCsvCell)
          .join(',')
      );
      downloadText(`tech-arena-stage1-matrix-${Date.now()}.csv`, [header.map(sanitizeCsvCell).join(','), ...body].join('\n'));
    } catch (err) {
      fail(err);
    }
  };

  const exportStage2TestsCsv = async () => {
    setExportingS2Tests(true);
    try {
      const data = await api<AdminResultsDetailsResponse>('/api/admin/results/details?stage2=1');
      const header = ['Team Code', 'Team Name', 'Program', 'Test Case', 'Passed', 'Expected', 'Actual', 'Error'];
      const body = data.stage2PerTest.map((r) =>
        [
          r.teamCode,
          r.teamName,
          r.challengeTitle,
          r.caseName,
          r.passed ? 'PASS' : 'FAIL',
          r.expected,
          r.actual,
          r.error || '',
        ]
          .map(sanitizeCsvCell)
          .join(',')
      );
      downloadText(`tech-arena-stage2-tests-${Date.now()}.csv`, [header.map(sanitizeCsvCell).join(','), ...body].join('\n'));
    } catch (err) {
      fail(err);
    } finally {
      setExportingS2Tests(false);
    }
  };

  const handleRegrade = (stage: 1 | 2) => {
    confirm({
      title: `Regrade Stage ${stage}?`,
      description: `Recomputes Stage ${stage} scores and verification proofs for all submitted squads using the current question/program bank and duration.`,
      confirmLabel: `Regrade Stage ${stage}`,
      onConfirm: async () => {
        setRegrading(stage);
        try {
          const out = await api<{ regradedCount: number }>('/api/admin/regrade', {
            method: 'POST',
            body: { stage },
          });
          notify(`Regraded ${out.regradedCount} squad${out.regradedCount === 1 ? '' : 's'} for Stage ${stage}.`);
          await loadDetails();
        } catch (err) {
          fail(err);
        } finally {
          setRegrading(null);
        }
      },
    });
  };

  return (
    <div className="space-y-5">
      <Panel
        title="Results"
        subtitle="Hidden from participants. Overall ranks by status, then total score, then fastest total time."
        padded={false}
        actions={
          <>
            {(['overall', 'stage1', 'stage2'] as View[]).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                  view === v ? 'bg-[#22C55E] border-[#22C55E] text-[#050806]' : 'border-[#22C55E]/25 text-[#9FB0A6]'
                }`}
              >
                {v === 'overall' ? 'Overall' : v === 'stage1' ? 'Stage 1' : 'Stage 2'}
              </button>
            ))}
            <button
              type="button"
              className={btnGhost}
              disabled={regrading !== null || results.length === 0}
              onClick={() => handleRegrade(1)}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${regrading === 1 ? 'animate-spin' : ''}`} /> Regrade Stage 1
            </button>
            <button
              type="button"
              className={btnGhost}
              disabled={regrading !== null || results.length === 0}
              onClick={() => handleRegrade(2)}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${regrading === 2 ? 'animate-spin' : ''}`} /> Regrade Stage 2
            </button>
            <button type="button" className={btnGhost} onClick={exportCsv} disabled={rows.length === 0}>
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
            <button type="button" className={btnGhost} onClick={() => void exportAnswerMatrixCsv()} disabled={results.length === 0}>
              <Download className="w-3.5 h-3.5" /> Answer Matrix CSV
            </button>
            <button type="button" className={btnGhost} onClick={() => void exportStage2TestsCsv()} disabled={exportingS2Tests || results.length === 0}>
              <Download className="w-3.5 h-3.5" /> {exportingS2Tests ? 'Running...' : 'Stage 2 Tests CSV'}
            </button>
          </>
        }
      >
        {rows.length === 0 ? (
          <EmptyState>No submissions yet.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#050806] text-[#9FB0A6] font-mono uppercase">
                <tr>
                  <th className="px-4 py-3">Rank</th>
                  <th className="px-4 py-3">Squad</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Strikes</th>
                  {view !== 'stage2' && <th className="px-4 py-3">Stage 1</th>}
                  {view !== 'stage1' && <th className="px-4 py-3">Stage 2</th>}
                  {view === 'overall' && <th className="px-4 py-3">Total</th>}
                  <th className="px-4 py-3">Time</th>
                  <th className="px-4 py-3">Integrity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#22C55E]/10">
                {rows.map((r, idx) => {
                  const isDq = r.qualificationStatus === 'DISQUALIFIED' || r.strikeCount >= maxStrikes;
                  const time =
                    view === 'stage1' ? r.stage1ElapsedMs : view === 'stage2' ? r.stage2ElapsedMs : r.totalElapsedMs;
                  return (
                    <tr key={r.teamCode} className="hover:bg-[#0C1711]">
                      <td className="px-4 py-3 font-mono font-bold text-[#4ADE80]">#{idx + 1}</td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#F1F5F2]">{r.teamName}</div>
                        <div className="text-[11px] text-[#9FB0A6]">
                          {r.teamCode}
                          {r.memberNames.length > 0 ? ` · ${r.memberNames.join(', ')}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge className={qualificationBadgeClasses(r.qualificationStatus)}>{r.qualificationStatus}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        <Badge className={strikeBadgeClasses(r.strikeCount, isDq, maxStrikes)}>
                          {r.strikeCount}/{maxStrikes}
                        </Badge>
                      </td>
                      {view !== 'stage2' && (
                        <td className="px-4 py-3 font-mono">
                          {r.stage1Score} pts ({r.stage1CorrectCount}/{qCount})
                        </td>
                      )}
                      {view !== 'stage1' && (
                        <td className="px-4 py-3 font-mono">
                          {r.stage2SubmittedAtMs ? `${r.stage2Score} pts (${r.stage2PassedCount}/${r.stage2TotalCases})` : '-'}
                        </td>
                      )}
                      {view === 'overall' && (
                        <td className="px-4 py-3 font-mono font-bold text-[#86EFAC]">{r.totalScore}</td>
                      )}
                      <td className="px-4 py-3 font-mono text-[#9FB0A6]">{formatDuration(time)}</td>
                      <td className="px-4 py-3">
                        {verificationMap[r.teamCode] ? (
                          <span className="inline-flex items-center gap-1 text-[#4ADE80] font-mono">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-red-400 font-mono">
                            <AlertTriangle className="w-3.5 h-3.5" /> Unverified
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel
        title={
          <span className="inline-flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#22C55E]" /> Stage 1 Per-question accuracy
          </span>
        }
        subtitle="Accuracy rate across submitted Stage 1 squads."
        actions={
          <button type="button" className={btnGhost} disabled={loadingDetails} onClick={() => void loadDetails()}>
            <RefreshCw className={`w-3.5 h-3.5 ${loadingDetails ? 'animate-spin' : ''}`} /> Refresh
          </button>
        }
      >
        {!details || details.questionStats.length === 0 ? (
          <div className="text-xs text-[#9FB0A6]">
            {loadingDetails ? 'Loading question accuracy...' : 'No Stage 1 question data yet.'}
          </div>
        ) : (
          <div className="space-y-3">
            {details.questionStats.map((stat, idx) => (
              <div key={stat.questionId} className="p-3 rounded-lg bg-[#050806] border border-[#22C55E]/15 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-medium text-[#F1F5F2] flex-1 min-w-0">
                    <span className="font-mono text-[#4ADE80] mr-2">Q{idx + 1}</span>
                    <span className="text-[#9FB0A6] mr-2">[{stat.category || 'General'}]</span>
                    <span className="truncate">{stat.prompt}</span>
                  </div>
                  <div className="font-mono text-[#86EFAC] shrink-0">
                    {stat.accuracyPct}% ({stat.correctCount}/{stat.answeredCount} correct)
                  </div>
                </div>
                <div className="h-2 rounded-full bg-[#09110D] border border-[#22C55E]/15 overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      stat.accuracyPct >= 70 ? 'bg-[#22C55E]' : stat.accuracyPct >= 40 ? 'bg-amber-400' : 'bg-red-400'
                    }`}
                    style={{ width: `${stat.accuracyPct}%` }}
                  />
                </div>
                <div className="flex flex-wrap gap-3 text-[11px] font-mono text-[#9FB0A6]">
                  {stat.options.map((_, oi) => (
                    <span key={oi} className={oi === stat.correctIndex ? 'text-[#4ADE80] font-semibold' : ''}>
                      {String.fromCharCode(65 + oi)}: {stat.optionCounts[oi] ?? 0}
                      {oi === stat.correctIndex ? ' ✓' : ''}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
};

export const WinnersTab: React.FC<AdminTabProps> = ({ snap }) => {
  const { results, eventConfig } = snap;
  const maxStrikes = eventConfig.maxStrikes ?? 3;
  const eligible = results.filter((r) => r.qualificationStatus !== 'DISQUALIFIED' && r.strikeCount < maxStrikes);
  const [first, second, third] = eligible;
  const finished = eventConfig.phase === 'completed';

  const Podium: React.FC<{ r?: StageResultDoc; place: 1 | 2 | 3 }> = ({ r, place }) => {
    const heights = { 1: 'h-48', 2: 'h-36', 3: 'h-28' } as const;
    const colors = {
      1: 'from-amber-300/30 border-amber-300/70 text-amber-200',
      2: 'from-slate-300/25 border-slate-300/60 text-slate-200',
      3: 'from-orange-400/25 border-orange-400/60 text-orange-200',
    } as const;
    return (
      <div className="flex flex-col items-center justify-end flex-1 min-w-0">
        <div className="text-center mb-3 px-2">
          {place === 1 ? <Crown className="w-8 h-8 text-amber-300 mx-auto mb-1" /> : <Medal className="w-6 h-6 mx-auto mb-1 text-[#9FB0A6]" />}
          <div className="font-display text-lg sm:text-2xl font-bold uppercase truncate">{r?.teamName ?? '—'}</div>
          {r && (
            <div className="text-xs text-[#9FB0A6] truncate">
              {r.memberNames.join(' · ') || r.teamCode}
            </div>
          )}
          {r && <div className="mt-1 font-mono text-sm text-[#86EFAC]">{r.totalScore} pts · {formatDuration(r.totalElapsedMs)}</div>}
        </div>
        <div
          className={`w-full ${heights[place]} rounded-t-xl border-t-2 border-x bg-gradient-to-b to-transparent ${colors[place]} flex items-start justify-center pt-3`}
        >
          <span className="font-display text-4xl font-bold">{place}</span>
        </div>
      </div>
    );
  };

  return (
    <Panel
      title="Winners podium"
      subtitle={
        finished
          ? 'Final standings. Disqualified squads are excluded.'
          : 'Live preview. Standings are final once you end Stage 2.'
      }
    >
      {eligible.length === 0 ? (
        <EmptyState>No eligible results yet.</EmptyState>
      ) : (
        <div className="max-w-3xl mx-auto flex items-end gap-3 sm:gap-6 pt-6">
          <Podium r={second} place={2} />
          <Podium r={first} place={1} />
          <Podium r={third} place={3} />
        </div>
      )}
    </Panel>
  );
};
