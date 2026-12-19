import React, { useEffect, useState } from 'react';
import { Flag, Play, RotateCcw, Timer, Trash2, Database, HardDrive, Plus, Radio } from 'lucide-react';
import {
  type AdminTabProps,
  Badge,
  PHASE_LABELS,
  Panel,
  StatCard,
  btnDanger,
  btnGhost,
  formatClock,
  inputCls,
  qualificationBadgeClasses,
  useStageCountdown,
} from './shared';

export const DashboardTab: React.FC<AdminTabProps> = ({ snap, api, notify, fail, confirm, serverOffsetMs }) => {
  const { eventConfig: cfg, teams, results, questions } = snap;
  const [topPercentInput, setTopPercentInput] = useState(String(cfg.stage1CutoffPercent ?? 50));
  useEffect(() => setTopPercentInput(String(cfg.stage1CutoffPercent ?? 50)), [cfg.stage1CutoffPercent]);

  // Stage 1 quiz and Stage 2 code MCQs share one question bank, split by `stage`.
  const activeQ = questions.filter((q) => q.isActive && q.stage !== 2);
  const activeS2 = questions.filter((q) => q.isActive && q.stage === 2);
  const s1Max = activeQ.reduce((a, q) => a + q.points, 0);
  const s2Max = activeS2.reduce((a, q) => a + q.points, 0);
  const maxStrikes = cfg.maxStrikes ?? 3;
  const online = snap.onlineByStage ?? { waiting: 0, stage1: 0, stage2: 0, total: 0 };

  const s1Remaining = useStageCountdown(
    cfg.stage1StartedAtMs,
    cfg.stage1DurationSec,
    cfg.phase === 'stage1',
    serverOffsetMs
  );
  const s2Remaining = useStageCountdown(
    cfg.stage2StartedAtMs,
    cfg.stage2DurationSec,
    cfg.phase === 'stage2',
    serverOffsetMs
  );
  const remaining = cfg.phase === 'stage1' ? s1Remaining : cfg.phase === 'stage2' ? s2Remaining : null;

  const count = (fn: (t: (typeof teams)[number]) => boolean) => teams.filter(fn).length;
  const s1Submitted = count((t) => Boolean(t.stage1SubmittedAtMs));
  const s1Answering = count((t) => Object.keys(t.stage1Draft || {}).length > 0 && !t.stage1SubmittedAtMs);
  const qualified = count((t) => t.qualificationStatus === 'QUALIFIED');
  const dq = count((t) => t.qualificationStatus === 'DISQUALIFIED');
  const s2Submitted = count((t) => Boolean(t.stage2SubmittedAtMs));
  const struck = count((t) => t.strikeCount > 0);

  const run = async (endpoint: string, body: unknown, msg: string) => {
    try {
      await api(endpoint, { method: 'POST', body });
      notify(msg);
    } catch (err) {
      fail(err);
    }
  };

  const steps: Array<{
    key: string;
    step: string;
    title: string;
    desc: string;
    icon: React.ComponentType<{ className?: string }>;
    active: boolean;
    disabled?: boolean;
    disabledReason?: string;
    onClick: () => void;
  }> = [
    {
      key: 'stage1',
      step: '01',
      title: 'Start Stage 1 · Quiz',
      desc: `${activeQ.length} questions · ${Math.round(cfg.stage1DurationSec / 60)} min`,
      icon: Play,
      active: cfg.phase === 'stage1',
      disabled: cfg.phase === 'stage1' || cfg.phase === 'stage2' || cfg.phase === 'completed',
      disabledReason:
        cfg.phase === 'stage1'
          ? 'Already running (use Restart Stage 1 below)'
          : cfg.phase === 'stage2' || cfg.phase === 'completed'
            ? 'Return to Waiting room first (or reset)'
            : undefined,
      onClick: () => {
        if (activeQ.length === 0) {
          fail(new Error('Add at least one active quiz question first.'));
          return;
        }
        void run('/api/admin/stage1/start', {}, 'Stage 1 started. Squads in the waiting room are now in the quiz.');
      },
    },
    {
      key: 'stage1_ended',
      step: '02',
      title: 'End Stage 1 & qualify',
      desc: `Seal answers, qualify top ${Math.max(0, Math.min(100, Math.round(Number(topPercentInput) || 0)))}%, publish verdicts`,
      icon: Flag,
      active: cfg.phase === 'stage1_ended',
      onClick: () => {
        const parsed = Number(topPercentInput);
        const topPercent = Number.isFinite(parsed) ? Math.max(0, Math.min(100, Math.round(parsed))) : 50;
        const eligibleNow = teams.filter(
          (t) =>
            t.accessGranted &&
            (t.qualificationStatus !== 'DISQUALIFIED' || Boolean(t.disqualifiedByRank)) &&
            t.strikeCount < maxStrikes &&
            (Boolean(t.stage1SubmittedAtMs) || Object.keys(t.stage1Draft || {}).length > 0)
        ).length;
        const estQualify = topPercent <= 0 ? 0 : Math.ceil((eligibleNow * topPercent) / 100);
        confirm({
          title: 'End Stage 1?',
          description: `Open quiz sessions are sealed and graded. The top ${topPercent}% of eligible squads (about ${estQualify} of ${eligibleNow}, ties broken by completion time) are QUALIFIED for Stage 2; the rest, unsubmitted, paused, or struck-out squads are disqualified.`,
          confirmLabel: 'End Stage 1',
          danger: true,
          onConfirm: async () => {
            try {
              const res = await api<{ topPercent: number; qualifyCount: number; totalEligible: number }>(
                '/api/admin/stage1/finalize',
                { method: 'POST', body: { topPercent } }
              );
              notify(
                `Stage 1 finalized: ${res.qualifyCount} of ${res.totalEligible} eligible squads qualified (top ${res.topPercent}%).`
              );
            } catch (err) {
              fail(err);
            }
          },
        });
      },
    },
    {
      key: 'stage2',
      step: '03',
      title: 'Start Stage 2 · Code Breaker',
      desc: `${activeS2.length} code questions · ${Math.round(cfg.stage2DurationSec / 60)} min · qualified only`,
      icon: Play,
      active: cfg.phase === 'stage2',
      disabled: cfg.phase !== 'stage1_ended',
      disabledReason:
        cfg.phase !== 'stage1_ended'
          ? cfg.phase === 'stage2'
            ? 'Stage 2 is already live'
            : 'Finalize Stage 1 first'
          : undefined,
      onClick: () => {
        if (activeS2.length === 0) {
          fail(new Error('Add at least one active Stage 2 question first.'));
          return;
        }
        void run('/api/admin/stage2/start', {}, 'Stage 2 started for qualified squads.');
      },
    },
    {
      key: 'completed',
      step: '04',
      title: 'End Stage 2',
      desc: 'Seal and grade all answers, finish event',
      icon: Flag,
      active: cfg.phase === 'completed',
      disabled: cfg.phase !== 'stage2',
      disabledReason: cfg.phase !== 'stage2' ? 'Start Stage 2 first' : undefined,
      onClick: () =>
        confirm({
          title: 'End Stage 2 and finish the event?',
          description: 'All open Stage 2 answer sheets are sealed and graded on the server. Squads move to the completion screen.',
          confirmLabel: 'End Stage 2',
          danger: true,
          onConfirm: () => run('/api/admin/stage2/end', {}, 'Stage 2 ended. All answers graded.'),
        }),
    },
  ];

  const recentViolations = teams
    .flatMap((t) => (t.violations || []).map((v) => ({ ...v, teamName: t.teamName, teamCode: t.teamCode })))
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 8);

  return (
    <div className="space-y-6">
      <div className="grid lg:grid-cols-[1.3fr_1fr] gap-5">
        <Panel
          title="Live control"
          subtitle={
            <>
              Phase: <span className="font-mono text-[#4ADE80]">{PHASE_LABELS[cfg.phase]}</span>
            </>
          }
          actions={
            <div className="flex items-center gap-2">
              <Badge className="bg-[#0F2417] border-[#22C55E]/35 text-[#86EFAC]">
                <span className="inline-flex items-center gap-1.5">
                  <Radio className="w-3 h-3 text-[#4ADE80]" />
                  Online: {online.total} (W:{online.waiting} · S1:{online.stage1} · S2:{online.stage2})
                </span>
              </Badge>
              <Badge className="bg-[#050806] border-[#22C55E]/25 text-[#9FB0A6]">
                {snap.storage === 'supabase' ? (
                  <span className="inline-flex items-center gap-1">
                    <Database className="w-3 h-3" /> Supabase
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <HardDrive className="w-3 h-3" /> Local file
                  </span>
                )}
              </Badge>
            </div>
          }
        >
          <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
            <div className="flex items-center gap-3">
              <Timer className="w-6 h-6 text-[#22C55E]" />
              <div>
                <div className="text-[11px] font-mono uppercase text-[#9FB0A6]">Stage timer</div>
                <div className="flex items-center gap-2.5">
                  <div
                    className={`font-mono text-3xl font-bold ${
                      remaining !== null && remaining < 60_000 ? 'text-red-300' : 'text-[#F1F5F2]'
                    }`}
                  >
                    {remaining === null ? '--:--' : formatClock(remaining)}
                  </div>
                  {(cfg.phase === 'stage1' || cfg.phase === 'stage2') && (
                    <button
                      type="button"
                      className={btnGhost}
                      onClick={() =>
                        void run(
                          '/api/admin/timer/extend',
                          { stage: cfg.phase === 'stage1' ? 1 : 2, addMinutes: 5 },
                          `Added 5 minutes to Stage ${cfg.phase === 'stage1' ? 1 : 2}.`
                        )
                      }
                    >
                      <Plus className="w-3.5 h-3.5" /> +5 min
                    </button>
                  )}
                </div>
              </div>
            </div>
            <div className="w-48">
              <label htmlFor="cutoff" className="block text-[11px] font-mono uppercase text-[#9FB0A6] mb-1">
                Stage 1 qualify (top %)
              </label>
              <input
                id="cutoff"
                type="number"
                min={0}
                max={100}
                value={topPercentInput}
                onChange={(e) => setTopPercentInput(e.target.value)}
                className={`${inputCls} font-mono`}
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            {steps.map((s) => {
              const Icon = s.icon;
              return (
                <button
                  key={s.key}
                  type="button"
                  disabled={s.disabled}
                  title={s.disabledReason}
                  onClick={s.onClick}
                  className={`p-4 rounded-xl border text-left transition-all ${
                    s.disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                  } ${
                    s.active
                      ? 'bg-[#12261A] border-[#22C55E]'
                      : s.disabled
                        ? 'bg-[#050806] border-[#22C55E]/15'
                        : 'bg-[#050806] border-[#22C55E]/25 hover:border-[#22C55E]/60'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-mono text-[#4ADE80] mb-1">
                    <span>STEP {s.step}</span>
                    <Icon className="w-3.5 h-3.5" />
                  </div>
                  <div className="text-sm font-bold text-[#F1F5F2]">{s.title}</div>
                  <div className="text-xs text-[#9FB0A6] mt-1">{s.desc}</div>
                  {s.disabled && s.disabledReason && (
                    <div className="text-[11px] font-mono text-amber-300/90 mt-1.5">{s.disabledReason}</div>
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-5 pt-4 border-t border-[#22C55E]/15 flex flex-wrap gap-2">
            {cfg.phase === 'stage1' && (
              <button
                type="button"
                className={btnGhost}
                onClick={() =>
                  confirm({
                    title: 'Restart Stage 1 timers?',
                    description:
                      'Resets the Stage 1 start timestamp to now for all eligible squads who have not submitted yet.',
                    confirmLabel: 'Restart Stage 1',
                    danger: true,
                    onConfirm: () =>
                      run(
                        '/api/admin/stage1/start',
                        { restart: true },
                        'Stage 1 restarted with fresh timers.'
                      ),
                  })
                }
              >
                <RotateCcw className="w-3.5 h-3.5" /> Restart Stage 1
              </button>
            )}
            <button
              type="button"
              className={btnGhost}
              onClick={() =>
                confirm({
                  title: 'Back to the waiting room?',
                  description: 'Open stage screens lock and everyone returns to the waiting room. Unsubmitted stage timers reset.',
                  confirmLabel: 'Set waiting room',
                  danger: true,
                  onConfirm: () => run('/api/admin/phase', { phase: 'waiting' }, 'Phase set to waiting room.'),
                })
              }
            >
              <RotateCcw className="w-3.5 h-3.5" /> Waiting room
            </button>
            <button
              type="button"
              className={btnDanger}
              onClick={() =>
                confirm({
                  title: 'Reset the event (keep squads)?',
                  description:
                    'Clears every answer, score, strike and result, and goes back to the waiting room. Registered squads stay so they can play again.',
                  confirmLabel: 'Reset scores',
                  danger: true,
                  onConfirm: () => run('/api/admin/reset', { removeTeams: false }, 'Event reset. Squads kept.'),
                })
              }
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset scores
            </button>
            <button
              type="button"
              className={btnDanger}
              onClick={() =>
                confirm({
                  title: 'Wipe everything for a new event?',
                  description:
                    'Deletes ALL squads, answers and results. Questions and settings stay. This cannot be undone.',
                  confirmLabel: 'Wipe all squads',
                  danger: true,
                  onConfirm: () => run('/api/admin/reset', { removeTeams: true }, 'All squads and results removed.'),
                })
              }
            >
              <Trash2 className="w-3.5 h-3.5" /> Wipe squads
            </button>
          </div>
        </Panel>

        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3">
            <StatCard
              label="Squads"
              value={`${teams.length}${cfg.maxTeams ? ` / ${cfg.maxTeams}` : ''}`}
            />
            <StatCard label="Access code" value={<span className="font-mono">{cfg.accessCode}</span>} tone="green" />
            <StatCard label="S1 answering" value={s1Answering} tone="amber" />
            <StatCard label="S1 submitted" value={s1Submitted} tone="green" />
            <StatCard label="Qualified" value={qualified} tone="green" />
            <StatCard label="Disqualified" value={dq} tone="red" />
            <StatCard label="S2 submitted" value={s2Submitted} tone="green" />
            <StatCard label="With strikes" value={struck} tone={struck ? 'amber' : 'plain'} />
          </div>
          <div className="text-[11px] font-mono text-[#6B7C72]">
            Max raw score: Stage 1 {s1Max} pts
            {(cfg.stage1SpeedBonus ?? 0) > 0 ? ` + speed bonus ${cfg.stage1SpeedBonus}` : ''} · Stage 2 {s2Max} pts
            {(cfg.stage2SpeedBonus ?? 0) > 0 ? ` + speed bonus ${cfg.stage2SpeedBonus}` : ''}
          </div>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-5">
        <Panel title="Top 5 right now" padded={false}>
          {results.length === 0 ? (
            <div className="p-6 text-sm text-[#9FB0A6]">No submissions yet.</div>
          ) : (
            <ul className="divide-y divide-[#22C55E]/10">
              {results.slice(0, 5).map((r, i) => (
                <li key={r.teamCode} className="px-5 py-3 flex items-center justify-between gap-3 text-sm">
                  <span className="flex items-center gap-3">
                    <span className="font-mono text-[#4ADE80] w-6">#{i + 1}</span>
                    <span className="font-semibold">{r.teamName}</span>
                    <Badge className={qualificationBadgeClasses(r.qualificationStatus)}>{r.qualificationStatus}</Badge>
                  </span>
                  <span className="font-mono font-bold text-[#86EFAC]">{r.totalScore}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Proctoring feed" subtitle="Latest anti-cheat strikes" padded={false}>
          {recentViolations.length === 0 ? (
            <div className="p-6 text-sm text-[#9FB0A6]">No violations logged.</div>
          ) : (
            <ul className="divide-y divide-[#22C55E]/10">
              {recentViolations.map((v, i) => (
                <li key={`${v.teamCode}-${v.timestamp}-${i}`} className="px-5 py-2.5 text-xs flex flex-wrap gap-x-3 gap-y-1">
                  <span className="font-mono text-[#9FB0A6]">{new Date(v.timestamp).toLocaleTimeString()}</span>
                  <span className="font-semibold text-[#F1F5F2]">{v.teamName}</span>
                  <span className="text-amber-200">
                    S{v.stage} · {v.reason}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
};
