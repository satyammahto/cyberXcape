import React, { useMemo, useState } from 'react';
import { CheckCircle2, Eye, KeyRound, Play, Search, Trash2, X, XCircle } from 'lucide-react';
import type { QualificationStatus, TeamDetail } from '../../types/cyberxcape';
import {
  type AdminTabProps,
  Badge,
  EmptyState,
  Panel,
  btnGhost,
  btnPrimary,
  formatDuration,
  inputCls,
  qualificationBadgeClasses,
  strikeBadgeClasses,
} from './shared';

type Filter = 'all' | QualificationStatus | 'struck';

export const ParticipantsTab: React.FC<AdminTabProps> = ({ snap, api, notify, fail, confirm }) => {
  const { teams, eventConfig } = snap;
  const maxStrikes = eventConfig.maxStrikes ?? 3;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [openCode, setOpenCode] = useState<string | null>(null);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return teams.filter((t) => {
      if (filter === 'struck' && t.strikeCount === 0) return false;
      if (filter !== 'all' && filter !== 'struck' && t.qualificationStatus !== filter) return false;
      if (!q) return true;
      return (
        t.teamName.toLowerCase().includes(q) ||
        t.teamCode.toLowerCase().includes(q) ||
        t.memberNames.some((m) => m.toLowerCase().includes(q))
      );
    });
  }, [teams, query, filter]);

  const post = async (endpoint: string, body: unknown, msg: string) => {
    try {
      await api(endpoint, { method: 'POST', body });
      notify(msg);
    } catch (err) {
      fail(err);
    }
  };

  const setQualification = (code: string, status: QualificationStatus) =>
    post(`/api/admin/teams/${encodeURIComponent(code)}/qualification`, { qualificationStatus: status }, `Squad ${code} set to ${status}.`);

  return (
    <div className="space-y-5">
      <Panel
        title={`Participants (${teams.length})`}
        subtitle="Admit, pause, qualify or disqualify squads. Open a squad to see every answer and program."
        padded={false}
        actions={
          <>
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[#6B7C72]" />
              <input
                aria-label="Search squads"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search name, code, member"
                className={`${inputCls} pl-8 w-56 py-1.5 text-xs`}
              />
            </div>
            <select
              aria-label="Filter squads"
              value={filter}
              onChange={(e) => setFilter(e.target.value as Filter)}
              className={`${inputCls} w-40 py-1.5 text-xs`}
            >
              <option value="all">All</option>
              <option value="PENDING">Pending</option>
              <option value="QUALIFIED">Qualified</option>
              <option value="DISQUALIFIED">Disqualified</option>
              <option value="struck">Has strikes</option>
            </select>
          </>
        }
      >
        {shown.length === 0 ? (
          <EmptyState>{teams.length === 0 ? 'No squads have entered yet.' : 'No squads match.'}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#050806] text-[#9FB0A6] font-mono uppercase">
                <tr>
                  <th className="px-4 py-3">Squad</th>
                  <th className="px-4 py-3">Stage 1</th>
                  <th className="px-4 py-3">Stage 2</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Strikes</th>
                  <th className="px-4 py-3">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#22C55E]/10">
                {shown.map((t) => {
                  const isDq = t.qualificationStatus === 'DISQUALIFIED' || t.strikeCount >= maxStrikes;
                  const answered = Object.keys(t.stage1Draft || {}).length;
                  const coded = Object.values(t.stage2Draft || {}).filter((c) => c.trim()).length;
                  return (
                    <tr key={t.teamCode} className="hover:bg-[#0C1711]">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-sm text-[#F1F5F2]">{t.teamName}</span>
                          <span className="font-mono text-[#86EFAC] bg-[#050806] border border-[#22C55E]/25 px-1.5 py-0.5 rounded">
                            {t.teamCode}
                          </span>
                          <span className="text-[10px] uppercase text-[#6B7C72]">{t.teamMode}</span>
                        </div>
                        <div className="text-[11px] text-[#9FB0A6] mt-0.5">
                          {t.memberNames.length > 0 ? t.memberNames.join(' · ') : 'No member names'} · joined{' '}
                          {new Date(t.createdAt).toLocaleTimeString()}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[#9FB0A6]">
                        {t.stage1SubmittedAtMs ? (
                          <span className="text-[#86EFAC]">{t.stage1Score ?? 0} pts</span>
                        ) : answered > 0 ? (
                          `${answered} answered`
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-[#9FB0A6]">
                        {t.stage2SubmittedAtMs ? (
                          <span className="text-[#86EFAC]">{t.stage2Score ?? 0} pts</span>
                        ) : coded > 0 ? (
                          `${coded} edited`
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge className={qualificationBadgeClasses(t.qualificationStatus)}>{t.qualificationStatus}</Badge>
                        {t.disqualificationReason && (
                          <div className="text-[11px] text-red-300/90 mt-1 max-w-[220px]">{t.disqualificationReason}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge className={strikeBadgeClasses(t.strikeCount, isDq, maxStrikes)}>
                          {t.strikeCount}/{maxStrikes}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button type="button" className={btnGhost} onClick={() => setOpenCode(t.teamCode)}>
                            <Eye className="w-3.5 h-3.5" /> View
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void post(
                                `/api/admin/teams/${encodeURIComponent(t.teamCode)}/admission`,
                                { accessGranted: !t.accessGranted },
                                `Squad ${t.teamCode} ${t.accessGranted ? 'paused' : 'admitted'}.`
                              )
                            }
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                              t.accessGranted
                                ? 'bg-[#0F2417] border-[#22C55E]/40 text-[#86EFAC]'
                                : 'bg-red-950/50 border-red-500/40 text-red-300'
                            }`}
                          >
                            {t.accessGranted ? 'Admitted' : 'Paused'}
                          </button>
                          {t.qualificationStatus !== 'QUALIFIED' ? (
                            <button
                              type="button"
                              className={btnGhost}
                              onClick={() => void setQualification(t.teamCode, 'QUALIFIED')}
                            >
                              Qualify
                            </button>
                          ) : (
                            <button
                              type="button"
                              className={btnGhost}
                              onClick={() =>
                                confirm({
                                  title: `Disqualify ${t.teamName}?`,
                                  description: 'The squad is locked out of active and upcoming stages.',
                                  confirmLabel: 'Disqualify',
                                  danger: true,
                                  onConfirm: () => setQualification(t.teamCode, 'DISQUALIFIED'),
                                })
                              }
                            >
                              Disqualify
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`Remove ${t.teamName}`}
                            title="Remove squad"
                            className="p-1.5 rounded-lg border border-red-500/30 text-red-300 hover:bg-red-950/40 cursor-pointer"
                            onClick={() =>
                              confirm({
                                title: `Remove ${t.teamName}?`,
                                description: 'Deletes this squad, its answers, code and result. They can register again with the access code.',
                                confirmLabel: 'Remove squad',
                                danger: true,
                                onConfirm: async () => {
                                  try {
                                    await api(`/api/admin/teams/${encodeURIComponent(t.teamCode)}`, { method: 'DELETE' });
                                    notify(`Removed ${t.teamName}.`);
                                  } catch (err) {
                                    fail(err);
                                  }
                                },
                              })
                            }
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {openCode && (
        <TeamDrawer
          teamCode={openCode}
          maxStrikes={maxStrikes}
          api={api}
          notify={notify}
          fail={fail}
          onClose={() => setOpenCode(null)}
        />
      )}
    </div>
  );
};

const TeamDrawer: React.FC<{
  teamCode: string;
  maxStrikes: number;
  api: AdminTabProps['api'];
  notify: AdminTabProps['notify'];
  fail: AdminTabProps['fail'];
  onClose: () => void;
}> = ({ teamCode, maxStrikes, api, notify, fail, onClose }) => {
  const [detail, setDetail] = useState<TeamDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [resettingPin, setResettingPin] = useState(false);

  const load = React.useCallback(
    async (runCode: boolean) => {
      setLoading(true);
      try {
        const d = await api<TeamDetail>(
          `/api/admin/teams/${encodeURIComponent(teamCode)}/detail${runCode ? '?run=1' : ''}`
        );
        setDetail(d);
      } catch (err) {
        fail(err);
      } finally {
        setLoading(false);
      }
    },
    [api, fail, teamCode]
  );

  React.useEffect(() => {
    void load(false);
  }, [load]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleResetPin = async () => {
    setResettingPin(true);
    try {
      const res = await api<{ joinPin: string }>(
        `/api/admin/teams/${encodeURIComponent(teamCode)}/reset-pin`,
        { method: 'POST', body: {} }
      );
      notify(`New Squad PIN for ${detail?.team.teamName ?? teamCode}: ${res.joinPin}`);
      await load(false);
    } catch (err) {
      fail(err);
    } finally {
      setResettingPin(false);
    }
  };

  const team = detail?.team;
  const result = detail?.result;
  const answered = detail?.stage1.filter((a) => a.selectedIndex !== null).length ?? 0;
  const correct = detail?.stage1.filter((a) => a.isCorrect).length ?? 0;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-[#050806]/70 backdrop-blur-sm" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Squad details"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl h-full overflow-y-auto bg-[#09110D] border-l border-[#22C55E]/30 p-6 space-y-6"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-[11px] font-mono uppercase tracking-wider text-[#4ADE80]">Squad drill-down</div>
            <h2 className="font-display text-2xl font-bold uppercase">{team?.teamName ?? teamCode}</h2>
            {team && (
              <div className="text-xs text-[#9FB0A6] mt-1">
                {team.teamCode} · {team.teamMode} · {team.memberNames.join(', ') || 'no member names'}
              </div>
            )}
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className={btnGhost}>
            <X className="w-4 h-4" />
          </button>
        </div>

        {!detail ? (
          <div className="text-sm text-[#9FB0A6]">{loading ? 'Loading...' : 'No data.'}</div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
              <Info label="Status" value={team?.qualificationStatus} />
              <Info label="Strikes" value={`${team?.strikeCount ?? 0}/${maxStrikes}`} />
              <Info
                label="Squad PIN"
                value={
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[#86EFAC] tracking-widest">{team?.joinPin || '—'}</span>
                    <button
                      type="button"
                      disabled={resettingPin}
                      onClick={() => void handleResetPin()}
                      className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-[#22C55E]/30 text-[#9FB0A6] hover:text-[#F1F5F2] cursor-pointer"
                    >
                      <KeyRound className="w-3 h-3 inline mr-0.5" />
                      {resettingPin ? '...' : 'Reset'}
                    </button>
                  </div>
                }
              />
              <Info label="Stage 1" value={result ? `${result.stage1Score} pts · ${formatDuration(result.stage1ElapsedMs)}` : '-'} />
              <Info
                label="Stage 2"
                value={result?.stage2SubmittedAtMs ? `${result.stage2Score} pts · ${formatDuration(result.stage2ElapsedMs)}` : '-'}
              />
            </div>

            <section>
              <h3 className="font-display text-lg font-bold uppercase mb-2">
                Stage 1 answers <span className="text-xs font-mono text-[#9FB0A6]">({correct} correct of {answered} answered)</span>
              </h3>
              <ol className="space-y-2">
                {detail.stage1.map((a, i) => (
                  <li key={a.questionId} className="p-3 rounded-lg bg-[#050806] border border-[#22C55E]/15">
                    <div className="flex items-start justify-between gap-3">
                      <div className="text-sm text-[#F1F5F2]">
                        <span className="font-mono text-[#6B7C72] mr-2">Q{i + 1}</span>
                        {a.prompt}
                      </div>
                      {a.selectedIndex === null ? (
                        <span className="text-[11px] font-mono text-[#6B7C72] shrink-0">skipped</span>
                      ) : a.isCorrect ? (
                        <span className="text-[11px] font-mono text-[#4ADE80] shrink-0 inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" /> +{a.pointsAwarded}
                        </span>
                      ) : (
                        <span className="text-[11px] font-mono text-red-300 shrink-0 inline-flex items-center gap-1">
                          <XCircle className="w-3.5 h-3.5" /> {a.pointsAwarded}
                        </span>
                      )}
                    </div>
                    <div className="mt-2 grid sm:grid-cols-2 gap-1.5 text-xs">
                      {a.options.map((opt, oi) => (
                        <div
                          key={oi}
                          className={`px-2 py-1 rounded border ${
                            oi === a.correctIndex
                              ? 'border-[#22C55E]/50 text-[#86EFAC]'
                              : oi === a.selectedIndex
                                ? 'border-red-500/50 text-red-300'
                                : 'border-transparent text-[#9FB0A6]'
                          }`}
                        >
                          {String.fromCharCode(65 + oi)}. {opt}
                          {oi === a.selectedIndex && ' ← picked'}
                        </div>
                      ))}
                    </div>
                  </li>
                ))}
              </ol>
            </section>

            <section>
              <div className="flex items-center justify-between mb-2">
                <h3 className="font-display text-lg font-bold uppercase">Stage 2 programs</h3>
                <button type="button" className={btnPrimary} disabled={loading} onClick={() => void load(true)}>
                  <Play className="w-3.5 h-3.5" /> {loading ? 'Running...' : 'Run all tests'}
                </button>
              </div>
              <div className="space-y-3">
                {detail.stage2.map((p) => (
                  <div key={p.challengeId} className="rounded-lg bg-[#050806] border border-[#22C55E]/15">
                    <div className="px-3 py-2 flex items-center justify-between text-sm border-b border-[#22C55E]/10">
                      <span className="font-semibold">{p.title}</span>
                      <span className="font-mono text-xs text-[#9FB0A6]">
                        {p.passedCount === null ? `${p.totalCases} tests` : `${p.passedCount}/${p.totalCases} passed`}
                      </span>
                    </div>
                    <pre className="p-3 text-[11px] font-mono text-[#CBD5CE] overflow-x-auto max-h-64 whitespace-pre">
                      {p.code || '// no code written'}
                    </pre>
                    {p.results && (
                      <ul className="px-3 pb-3 space-y-1 text-[11px] font-mono">
                        {p.results.map((r, i) => (
                          <li key={i} className={r.passed ? 'text-[#86EFAC]' : 'text-red-300'}>
                            {r.passed ? '✓' : '✗'} {r.name} · expected {r.expected} · got {r.actual}
                            {r.error ? ` · ${r.error}` : ''}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </section>

            <section>
              <h3 className="font-display text-lg font-bold uppercase mb-2">Proctoring log</h3>
              {(team?.violations || []).length === 0 ? (
                <div className="text-xs text-[#9FB0A6]">No violations.</div>
              ) : (
                <ul className="space-y-1 text-xs font-mono">
                  {team!.violations.map((v, i) => (
                    <li key={i} className="text-amber-200">
                      #{i + 1} · Stage {v.stage} · {new Date(v.timestamp).toLocaleTimeString()} · {v.reason}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </aside>
    </div>
  );
};

const Info: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="p-3 rounded-lg bg-[#050806] border border-[#22C55E]/15">
    <div className="text-[10px] font-mono uppercase text-[#6B7C72]">{label}</div>
    <div className="mt-1 text-[#F1F5F2] font-semibold">{value ?? '-'}</div>
  </div>
);
