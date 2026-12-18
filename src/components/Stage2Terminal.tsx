import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Play,
  Send,
  Volume2,
  VolumeX,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ShieldAlert,
  Maximize2,
} from 'lucide-react';
import type {
  DiagnosticCaseResult,
  EventConfigDoc,
  SanitizedDebugChallenge,
  TeamDoc,
} from '../types/cyberxcape';
import { soundEngine } from '../lib/sound';
import { useAntiCheat } from '../hooks/useAntiCheat';
import { AntiCheatOverlay } from './AntiCheatOverlay';

interface Stage2TerminalProps {
  participantToken: string;
  team: TeamDoc;
  eventConfig: EventConfigDoc;
  serverOffsetMs: number;
  onTeamUpdated: (updatedTeam: TeamDoc) => void;
  onStageSubmitted: (updatedTeam: TeamDoc) => void;
}

function formatTimer(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const Stage2Terminal: React.FC<Stage2TerminalProps> = ({
  participantToken,
  team,
  eventConfig,
  serverOffsetMs,
  onTeamUpdated,
  onStageSubmitted,
}) => {
  const [challenges, setChallenges] = useState<SanitizedDebugChallenge[]>([]);
  const [codeMap, setCodeMap] = useState<Record<string, string>>(() => team.stage2Draft || {});
  const [activeIdx, setActiveIdx] = useState(0);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [diagnosticError, setDiagnosticError] = useState<string | null>(null);
  const [diagnosticMap, setDiagnosticMap] = useState<
    Record<string, { passedCount: number; totalCases: number; results: DiagnosticCaseResult[] }>
  >({});
  const [muted, setMuted] = useState(() => soundEngine.isMuted());
  const [stageStartMs, setStageStartMs] = useState<number>(
    () => team.stage2StartedAtMs || eventConfig.stage2StartedAtMs || Date.now()
  );
  const [durationSec, setDurationSec] = useState<number>(eventConfig.stage2DurationSec || 2700);
  const [remainingSec, setRemainingSec] = useState<number>(durationSec);

  const codeMapRef = useRef(codeMap);
  codeMapRef.current = codeMap;
  const dirtyCodeRef = useRef<Record<string, string>>({});
  const draftTimeoutRef = useRef<number | null>(null);
  const autoSubmittedRef = useRef(false);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);

  const proctoringEnabled =
    !submitting &&
    !team.stage2SubmittedAtMs &&
    team.strikeCount < 3 &&
    team.qualificationStatus === 'QUALIFIED';

  const { activeWarning, isFullscreen, requestFullscreen, dismissWarningAndResume } = useAntiCheat({
    enabled: proctoringEnabled,
    stage: 2,
    participantToken,
    initialStrikeCount: team.strikeCount,
    onTeamUpdated,
  });

  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  useEffect(() => {
    let active = true;
    const loadChallenges = async () => {
      try {
        const res = await fetch('/api/stages/2/challenges', {
          headers: participantToken ? { Authorization: `Bearer ${participantToken}` } : {},
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load Stage 2 challenges.');
        if (!active) return;
        const list = (data.challenges || []) as SanitizedDebugChallenge[];
        setChallenges(list);

        setCodeMap((prev) => {
          const next: Record<string, string> = { ...(data.draftCode || {}), ...prev };
          for (const ch of list) {
            if (!next[ch.id]) next[ch.id] = ch.starterCode;
          }
          return next;
        });

        if (typeof data.stageStartedAtMs === 'number') setStageStartMs(data.stageStartedAtMs);
        if (typeof data.durationSec === 'number') setDurationSec(data.durationSec);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to load Stage 2.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadChallenges();
    return () => {
      active = false;
    };
  }, [participantToken]);

  useEffect(() => {
    if (team.stage2Draft) {
      setCodeMap((prev) => ({
        ...prev,
        ...team.stage2Draft,
        ...dirtyCodeRef.current,
      }));
    }
  }, [team.stage2Draft]);

  const handleSubmitStage2 = useCallback(
    async (isAuto = false) => {
      if (submitting) return;
      if (draftTimeoutRef.current !== null) {
        window.clearTimeout(draftTimeoutRef.current);
        draftTimeoutRef.current = null;
      }

      setSubmitting(true);
      setError(null);
      try {
        const res = await fetch('/api/stages/2/submit', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(participantToken ? { Authorization: `Bearer ${participantToken}` } : {}),
          },
          body: JSON.stringify({ codeMap: codeMapRef.current }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to seal Stage 2.');
        soundEngine.playConfirmChime();
        if (data.team) {
          onStageSubmitted(data.team);
        }
      } catch (err) {
        if (isAuto) autoSubmittedRef.current = false;
        setError(err instanceof Error ? err.message : 'Submission error. Please retry.');
        setSubmitting(false);
      }
    },
    [onStageSubmitted, participantToken, submitting]
  );

  const submitRef = useRef(handleSubmitStage2);
  submitRef.current = handleSubmitStage2;

  useEffect(() => {
    const computeRemaining = () => {
      const approxServerNow = Date.now() + serverOffsetMs;
      const elapsedSec = Math.max(0, (approxServerNow - stageStartMs) / 1000);
      const rem = Math.max(0, Math.ceil(durationSec - elapsedSec));
      setRemainingSec(rem);
      if (rem <= 0 && !autoSubmittedRef.current && !loading) {
        autoSubmittedRef.current = true;
        void submitRef.current(true);
      }
    };
    computeRemaining();
    const interval = window.setInterval(computeRemaining, 500);
    return () => window.clearInterval(interval);
  }, [durationSec, loading, serverOffsetMs, stageStartMs]);

  const flushDirtyCode = useCallback(
    (keepalive = false) => {
      const pending = dirtyCodeRef.current;
      const keys = Object.keys(pending);
      if (keys.length === 0) return;
      const snapshot = { ...pending };
      dirtyCodeRef.current = {};
      void fetch('/api/stages/2/draft', {
        method: 'POST',
        keepalive,
        headers: {
          'Content-Type': 'application/json',
          ...(participantToken ? { Authorization: `Bearer ${participantToken}` } : {}),
        },
        body: JSON.stringify({ codeMap: snapshot }),
      }).catch(() => {});
    },
    [participantToken]
  );

  useEffect(() => {
    return () => {
      if (draftTimeoutRef.current !== null) {
        window.clearTimeout(draftTimeoutRef.current);
        draftTimeoutRef.current = null;
      }
      flushDirtyCode(true);
    };
  }, [flushDirtyCode]);

  const updateCode = (challengeId: string, nextCode: string) => {
    setCodeMap((prev) => ({ ...prev, [challengeId]: nextCode }));
    dirtyCodeRef.current[challengeId] = nextCode;
    if (draftTimeoutRef.current !== null) {
      window.clearTimeout(draftTimeoutRef.current);
    }
    draftTimeoutRef.current = window.setTimeout(() => {
      draftTimeoutRef.current = null;
      flushDirtyCode(false);
    }, 350);
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Tab') return;
    e.preventDefault();
    const el = e.currentTarget;
    if (document.execCommand('insertText', false, '  ')) {
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const val = el.value;
    const updated = `${val.slice(0, start)}  ${val.slice(end)}`;
    if (activeChallenge) {
      updateCode(activeChallenge.id, updated);
    }
    requestAnimationFrame(() => {
      if (editorRef.current) {
        editorRef.current.selectionStart = start + 2;
        editorRef.current.selectionEnd = start + 2;
      }
    });
  };

  const runDiagnostic = async () => {
    if (!activeChallenge || testing) return;
    setTesting(true);
    setDiagnosticError(null);
    try {
      const res = await fetch('/api/stages/2/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(participantToken ? { Authorization: `Bearer ${participantToken}` } : {}),
        },
        body: JSON.stringify({
          challengeId: activeChallenge.id,
          code: codeMap[activeChallenge.id] ?? activeChallenge.starterCode,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Diagnostic run failed.');
      setDiagnosticMap((prev) => ({ ...prev, [activeChallenge.id]: data }));
    } catch (err) {
      setDiagnosticError(err instanceof Error ? err.message : 'Diagnostic server unavailable.');
    } finally {
      setTesting(false);
    }
  };

  const toggleMute = () => {
    const next = !muted;
    soundEngine.setMuted(next);
    setMuted(next);
  };

  const safeIdx = Math.min(activeIdx, Math.max(0, challenges.length - 1));
  const activeChallenge = challenges[safeIdx];
  const activeCode = activeChallenge
    ? codeMap[activeChallenge.id] ?? activeChallenge.starterCode
    : '';
  const lineCount = useMemo(() => Math.max(12, activeCode.split('\n').length), [activeCode]);
  const activeDiag = activeChallenge ? diagnosticMap[activeChallenge.id] : undefined;

  return (
    <div className="min-h-screen bg-[#050806] text-[#F1F5F2] flex flex-col">
      <AntiCheatOverlay
        warning={activeWarning}
        onAcknowledge={() => void dismissWarningAndResume()}
      />

      <header className="border-b border-[#22C55E]/20 bg-[#09110D]/95 backdrop-blur-md sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="font-display text-sm sm:text-base font-bold uppercase tracking-widest text-[#4ADE80] truncate">
              Stage 02 · Code Debugging
            </span>
            <span className="hidden sm:inline-block text-xs font-mono text-[#9FB0A6] bg-[#050806] border border-[#22C55E]/25 px-2.5 py-0.5 rounded truncate">
              {team.teamName} ({team.teamCode})
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <div
              className={`px-2.5 py-1.5 rounded-lg border font-mono text-xs font-semibold flex items-center gap-1.5 ${
                team.strikeCount > 0
                  ? 'bg-amber-950/60 border-amber-500/50 text-amber-300'
                  : 'bg-[#050806] border-[#22C55E]/25 text-[#9FB0A6]'
              }`}
              title="Proctoring strike count (3 strikes = disqualification)"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Strikes: {team.strikeCount}/3</span>
            </div>

            {!isFullscreen && (
              <button
                type="button"
                onClick={() => void requestFullscreen()}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#050806] border border-[#22C55E]/25 text-xs font-mono text-[#86EFAC] hover:border-[#22C55E] cursor-pointer"
                title="Enter proctored fullscreen"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Fullscreen</span>
              </button>
            )}

            <div
              className={`px-3 py-1.5 rounded-lg border font-mono text-sm font-bold flex items-center gap-2 ${
                remainingSec <= 120
                  ? 'bg-red-950/60 border-red-500/50 text-red-300'
                  : 'bg-[#050806] border-[#22C55E]/35 text-[#86EFAC]'
              }`}
            >
              <Clock className="w-4 h-4" />
              <span>{formatTimer(remainingSec)}</span>
            </div>

            <button
              type="button"
              onClick={toggleMute}
              aria-label={muted ? 'Unmute terminal audio' : 'Mute terminal audio'}
              className="p-2 rounded-lg bg-[#050806] border border-[#22C55E]/25 text-[#9FB0A6] hover:text-[#F1F5F2] hover:border-[#22C55E] transition-colors cursor-pointer"
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 grid lg:grid-cols-12 gap-6 items-start">
        {/* Left Challenge List */}
        <aside className="lg:col-span-4 bg-[#09110D] border border-[#22C55E]/25 rounded-xl p-5 space-y-4">
          <div className="text-xs font-mono uppercase tracking-wider text-[#9FB0A6]">
            Debugging Modules ({challenges.length})
          </div>

          <div className="space-y-2">
            {challenges.map((ch, idx) => {
              const diag = diagnosticMap[ch.id];
              const isCurrent = idx === safeIdx;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => {
                    setActiveIdx(idx);
                    setDiagnosticError(null);
                  }}
                  className={`w-full text-left p-3.5 rounded-lg border transition-all cursor-pointer ${
                    isCurrent
                      ? 'bg-[#12261A] border-[#22C55E] text-[#F1F5F2]'
                      : 'bg-[#050806] border-[#22C55E]/20 text-[#9FB0A6] hover:border-[#22C55E]/50'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] font-mono mb-1">
                    <span className="text-[#4ADE80]">
                      0{idx + 1} · {ch.category}
                    </span>
                    <span className="text-[#9FB0A6]">{ch.points} pts</span>
                  </div>
                  <div className="text-sm font-semibold text-[#F1F5F2]">{ch.title}</div>
                  {diag && (
                    <div className="text-[11px] font-mono mt-1 text-[#86EFAC]">
                      Sample Check: {diag.passedCount}/{diag.totalCases} Passed
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={submitting || loading}
            onClick={() => void handleSubmitStage2(false)}
            className="w-full py-2.5 px-4 bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-60 text-[#050806] font-bold text-sm rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span>{submitting ? 'Sealing Stage 2...' : 'Submit Stage 2'}</span>
          </button>
        </aside>

        {/* Right Code Editor + Diagnostic Panel */}
        <section className="lg:col-span-8 space-y-5">
          {error && (
            <div className="p-3.5 rounded-lg bg-red-950/50 border border-red-500/40 text-xs text-red-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {loading ? (
            <div className="bg-[#09110D] border border-[#22C55E]/25 rounded-xl p-12 text-center font-mono text-sm text-[#9FB0A6]">
              Initializing Isolated Sandbox Terminal...
            </div>
          ) : activeChallenge ? (
            <div className="bg-[#09110D] border border-[#22C55E]/25 rounded-xl p-5 sm:p-6 space-y-5">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                  <span className="text-[#4ADE80] uppercase">
                    Function: {activeChallenge.functionName}
                  </span>
                  <span className="text-[#9FB0A6]">{activeChallenge.points} Points</span>
                </div>
                <h2 className="font-display text-2xl font-bold uppercase tracking-wide text-[#F1F5F2]">
                  {activeChallenge.title}
                </h2>
                <p className="text-sm text-[#CBD5CE] leading-relaxed">
                  {activeChallenge.description}
                </p>
                <div className="text-xs font-mono text-[#86EFAC] bg-[#050806] border border-[#22C55E]/20 rounded-lg px-3 py-2">
                  Sample: {activeChallenge.sampleCaseDescription}
                </div>
              </div>

              {/* Editor with Scroll-Synced Line Number Gutter */}
              <div className="rounded-xl overflow-hidden border border-[#22C55E]/30 bg-[#040705]">
                <div className="px-4 py-2 bg-[#0B140F] border-b border-[#22C55E]/20 flex items-center justify-between text-xs font-mono">
                  <span className="text-[#9FB0A6]">solution.js · JavaScript (Node VM)</span>
                  <button
                    type="button"
                    disabled={testing}
                    onClick={() => void runDiagnostic()}
                    className="px-3 py-1 rounded bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-60 text-[#050806] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{testing ? 'Running...' : 'Run Diagnostic'}</span>
                  </button>
                </div>

                <div className="flex h-72 relative">
                  <div
                    ref={gutterRef}
                    aria-hidden="true"
                    className="w-11 py-3 pr-2.5 bg-[#070D0A] border-r border-[#22C55E]/15 text-right font-mono text-xs leading-6 text-[#52665A] select-none overflow-hidden shrink-0"
                  >
                    {Array.from({ length: lineCount }, (_, idx) => (
                      <div key={idx}>{idx + 1}</div>
                    ))}
                  </div>
                  <textarea
                    ref={editorRef}
                    aria-label={`Code editor for ${activeChallenge.title}`}
                    value={activeCode}
                    onChange={(e) => updateCode(activeChallenge.id, e.target.value)}
                    onKeyDown={handleEditorKeyDown}
                    onScroll={(e) => {
                      if (gutterRef.current) {
                        gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                      }
                    }}
                    spellCheck={false}
                    className="flex-1 h-full p-3 bg-transparent text-[#E6F4EA] font-mono text-xs leading-6 resize-none focus:outline-none overflow-auto"
                  />
                </div>
              </div>

              {diagnosticError && (
                <div className="p-3 rounded-lg bg-red-950/50 border border-red-500/40 text-xs text-red-300">
                  {diagnosticError}
                </div>
              )}

              {activeDiag && (
                <div className="space-y-2.5">
                  <div className="text-xs font-mono text-[#86EFAC]">
                    Diagnostic Result: {activeDiag.passedCount}/{activeDiag.totalCases} Passed
                  </div>
                  <div className="space-y-2">
                    {activeDiag.results.map((tc, idx) => (
                      <div
                        key={idx}
                        className={`p-3 rounded-lg border text-xs font-mono flex items-start gap-2.5 ${
                          tc.passed
                            ? 'bg-[#0C1D13] border-[#22C55E]/35 text-[#86EFAC]'
                            : 'bg-red-950/40 border-red-500/35 text-red-300'
                        }`}
                      >
                        {tc.passed ? (
                          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        )}
                        <div className="space-y-0.5 min-w-0">
                          <div className="font-semibold">{tc.name}</div>
                          <div className="text-[11px] opacity-85 break-all">
                            Expected: {tc.expected} · Actual: {tc.actual}
                            {tc.error ? ` (${tc.error})` : ''}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </section>
      </main>
    </div>
  );
};
