import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  ChevronLeft,
  ChevronRight,
  Volume2,
  VolumeX,
  Send,
  AlertTriangle,
  ShieldAlert,
  Maximize2,
  Flag,
  Check,
  Loader2,
} from 'lucide-react';
import type { EventConfigDoc, SanitizedMcqQuestion, TeamDoc } from '../types/cyberxcape';
import { soundEngine } from '../lib/sound';
import { useAntiCheat } from '../hooks/useAntiCheat';
import { AntiCheatOverlay } from './AntiCheatOverlay';

interface Stage1TerminalProps {
  participantToken: string;
  team: TeamDoc;
  eventConfig: EventConfigDoc;
  serverOffsetMs: number;
  onTeamUpdated: (updatedTeam: TeamDoc) => void;
  onStageSubmitted: (updatedTeam: TeamDoc) => void;
  /** 1 = Stage 1 quiz (default), 2 = Stage 2 C debugging code MCQs. */
  stage?: 1 | 2;
}

/** Read-only code viewer with line numbers (Stage 2 C debugging questions). */
const CodeBlock: React.FC<{ code: string }> = ({ code }) => {
  const lines = code.replace(/\r\n/g, '\n').split('\n');
  const gutter = String(lines.length).length;
  return (
    <div
      className="rounded-xl border border-[#22C55E]/25 bg-[#050806] overflow-x-auto select-none"
      onCopy={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <pre
        className="py-3 text-[13px] leading-[1.55] font-mono text-[#D1FAE5] min-w-max"
        // No ligatures: "<=" must not render as "≤" in a debugging round.
        style={{ fontVariantLigatures: 'none', fontFeatureSettings: '"liga" 0, "calt" 0' }}
        aria-label="Program code"
      >
        {lines.map((line, i) => (
          <div key={i} className="flex">
            <span className="sticky left-0 bg-[#050806] text-right text-[#4B5F52] pl-3 pr-3 border-r border-[#22C55E]/15 select-none" style={{ width: `calc(${gutter}ch + 1.5rem + 1px)`, flex: 'none' }}>
              {i + 1}
            </span>
            <code className="pl-4 pr-6 whitespace-pre">{line || ' '}</code>
          </div>
        ))}
      </pre>
    </div>
  );
};

type SaveStatus = 'saved' | 'saving' | 'retrying';

function formatTimer(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const Stage1Terminal: React.FC<Stage1TerminalProps> = ({
  participantToken,
  team,
  eventConfig,
  serverOffsetMs,
  onTeamUpdated,
  onStageSubmitted,
  stage = 1,
}) => {
  const isS2 = stage === 2;
  const remoteDraft = isS2 ? team.stage2Answers : team.stage1Draft;
  const stageSubmittedAtMs = isS2 ? team.stage2SubmittedAtMs : team.stage1SubmittedAtMs;
  const stageLabel = `Stage ${stage}`;
  const [questions, setQuestions] = useState<SanitizedMcqQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>(() => (isS2 ? team.stage2Answers : team.stage1Draft) || {});
  const [flagged, setFlagged] = useState<Record<string, boolean>>(() => {
    try {
      const raw = sessionStorage.getItem(`s${stage}-flags-${team.teamCode}`);
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });
  const [currentIdx, setCurrentIdx] = useState(0);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(() => soundEngine.isMuted());
  const [fallbackStartMs, setFallbackStartMs] = useState<number>(() => Date.now());

  const durationSec = isS2 ? eventConfig.stage2DurationSec || 2700 : eventConfig.stage1DurationSec || 1800;
  const stageStartMs = isS2
    ? team.stage2StartedAtMs ?? eventConfig.stage2StartedAtMs ?? fallbackStartMs
    : team.stage1StartedAtMs ?? eventConfig.stage1StartedAtMs ?? fallbackStartMs;
  const [remainingSec, setRemainingSec] = useState<number>(durationSec);

  const maxStrikes = eventConfig.maxStrikes ?? 3;
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const dirtyAnswersRef = useRef<Record<string, number>>({});
  const localEditAtRef = useRef<Record<string, number>>({});
  const draftTimeoutRef = useRef<number | null>(null);
  const retryTimeoutRef = useRef<number | null>(null);
  const retryAttemptRef = useRef<number>(0);
  const autoSubmittedRef = useRef(false);

  const proctoringEnabled =
    !submitting &&
    !stageSubmittedAtMs &&
    team.strikeCount < maxStrikes &&
    team.qualificationStatus !== 'DISQUALIFIED';

  const {
    activeWarning,
    shortSwitchWarning,
    dismissShortSwitchWarning,
    isFullscreen,
    fullscreenRequired,
    needsFullscreenReturn,
    requestFullscreen,
    dismissWarningAndResume,
  } = useAntiCheat({
    enabled: proctoringEnabled,
    stage,
    participantToken,
    initialStrikeCount: team.strikeCount,
    maxStrikes,
    onTeamUpdated,
  });

  useEffect(() => {
    try {
      sessionStorage.setItem(`s${stage}-flags-${team.teamCode}`, JSON.stringify(flagged));
    } catch {
      // ignore storage errors
    }
  }, [flagged, stage, team.teamCode]);

  // Warn only while active or unsaved edits exist
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const hasDirty = Object.keys(dirtyAnswersRef.current).length > 0;
      if (hasDirty || (!stageSubmittedAtMs && !submitting)) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [submitting, stageSubmittedAtMs]);

  // Load sanitized Stage 1 questions + persisted draft
  useEffect(() => {
    let active = true;
    const loadQuestions = async () => {
      try {
        const res = await fetch(`/api/stages/${stage}/questions`, {
          headers: participantToken ? { Authorization: `Bearer ${participantToken}` } : {},
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `Failed to load ${stageLabel} questions.`);
        if (!active) return;
        setQuestions(data.questions || []);
        if (data.draftAnswers) {
          setAnswers((prev) => ({ ...data.draftAnswers, ...prev }));
        }
        if (typeof data.stageStartedAtMs === 'number') setFallbackStartMs(data.stageStartedAtMs);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : `Unable to initialize ${stageLabel}.`);
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadQuestions();
    return () => {
      active = false;
    };
  }, [participantToken, stage, stageLabel]);

  // Sync remote draft updates via SSE without overwriting recent local edits or changing currentIdx
  useEffect(() => {
    if (!remoteDraft) return;
    const now = Date.now();
    setAnswers((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const [qId, remoteVal] of Object.entries(remoteDraft || {})) {
        if (qId in dirtyAnswersRef.current) continue;
        if (now - (localEditAtRef.current[qId] || 0) < 5000) continue;
        if (next[qId] !== remoteVal) {
          next[qId] = remoteVal;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [remoteDraft]);

  const flushDirtyDrafts = useCallback(
    async (keepalive = false) => {
      if (retryTimeoutRef.current !== null) {
        window.clearTimeout(retryTimeoutRef.current);
        retryTimeoutRef.current = null;
      }
      const pending = dirtyAnswersRef.current;
      const keys = Object.keys(pending);
      if (keys.length === 0) {
        setSaveStatus('saved');
        return;
      }
      const snapshot = { ...pending };
      setSaveStatus('saving');
      try {
        const res = await fetch(`/api/stages/${stage}/draft`, {
          method: 'POST',
          keepalive,
          headers: {
            'Content-Type': 'application/json',
            ...(participantToken ? { Authorization: `Bearer ${participantToken}` } : {}),
          },
          body: JSON.stringify({ answers: snapshot }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        for (const [k, v] of Object.entries(snapshot)) {
          if (dirtyAnswersRef.current[k] === v) {
            delete dirtyAnswersRef.current[k];
          }
        }
        retryAttemptRef.current = 0;
        if (Object.keys(dirtyAnswersRef.current).length === 0) {
          setSaveStatus('saved');
        } else if (!keepalive) {
          void flushDirtyDrafts(false);
        }
      } catch {
        setSaveStatus('retrying');
        if (!keepalive) {
          retryAttemptRef.current = Math.min(4, retryAttemptRef.current + 1);
          const delay = Math.min(8000, 1000 * 2 ** (retryAttemptRef.current - 1));
          retryTimeoutRef.current = window.setTimeout(() => {
            retryTimeoutRef.current = null;
            void flushDirtyDrafts(false);
          }, delay);
        }
      }
    },
    [participantToken, stage]
  );

  const handleSubmitStage1 = useCallback(
    async (isAuto = false) => {
      if (submitting) return;
      if (draftTimeoutRef.current !== null) {
        window.clearTimeout(draftTimeoutRef.current);
        draftTimeoutRef.current = null;
      }
      if (retryTimeoutRef.current !== null) {
        window.clearTimeout(retryTimeoutRef.current);
        retryTimeoutRef.current = null;
      }

      setSubmitting(true);
      setError(null);
      try {
        const res = await fetch(`/api/stages/${stage}/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(participantToken ? { Authorization: `Bearer ${participantToken}` } : {}),
          },
          body: JSON.stringify({ answers: answersRef.current }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || `Failed to submit ${stageLabel}.`);
        }
        dirtyAnswersRef.current = {};
        setSaveStatus('saved');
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
    [onStageSubmitted, participantToken, stage, stageLabel, submitting]
  );

  const submitRef = useRef(handleSubmitStage1);
  submitRef.current = handleSubmitStage1;

  // Authoritative live countdown timer (recomputes whenever SSE eventConfig/duration/start moves)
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

  useEffect(() => {
    return () => {
      if (draftTimeoutRef.current !== null) {
        window.clearTimeout(draftTimeoutRef.current);
        draftTimeoutRef.current = null;
      }
      if (retryTimeoutRef.current !== null) {
        window.clearTimeout(retryTimeoutRef.current);
        retryTimeoutRef.current = null;
      }
      void flushDirtyDrafts(true);
    };
  }, [flushDirtyDrafts]);

  const selectOption = (questionId: string, optionIndex: number) => {
    setAnswers((prev) => ({ ...prev, [questionId]: optionIndex }));
    dirtyAnswersRef.current[questionId] = optionIndex;
    localEditAtRef.current[questionId] = Date.now();
    setSaveStatus('saving');
    if (draftTimeoutRef.current !== null) {
      window.clearTimeout(draftTimeoutRef.current);
    }
    draftTimeoutRef.current = window.setTimeout(() => {
      draftTimeoutRef.current = null;
      void flushDirtyDrafts(false);
    }, 250);
  };

  const toggleFlag = (questionId: string) => {
    setFlagged((prev) => ({ ...prev, [questionId]: !prev[questionId] }));
  };

  const toggleMute = () => {
    const next = !muted;
    soundEngine.setMuted(next);
    setMuted(next);
  };

  const answeredCount = useMemo(
    () => questions.filter((q) => typeof answers[q.id] === 'number').length,
    [answers, questions]
  );

  const flaggedCount = useMemo(
    () => questions.filter((q) => flagged[q.id]).length,
    [flagged, questions]
  );

  const safeIdx = Math.min(currentIdx, Math.max(0, questions.length - 1));
  const currentQuestion = questions[safeIdx];

  return (
    <div className="min-h-screen bg-[#050806] text-[#F1F5F2] flex flex-col select-none">
      <AntiCheatOverlay
        warning={activeWarning}
        quickSwitchToast={shortSwitchWarning}
        onDismissQuickSwitchToast={dismissShortSwitchWarning}
        needsFullscreenReturn={needsFullscreenReturn}
        fullscreenRequired={fullscreenRequired}
        onReturnFullscreen={() => void requestFullscreen()}
        onAcknowledge={() => void dismissWarningAndResume()}
      />

      {/* Header Bar */}
      <header className="border-b border-[#22C55E]/20 bg-[#09110D]/95 backdrop-blur-md sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="font-display text-sm sm:text-base font-bold uppercase tracking-widest text-[#4ADE80] truncate">
              {isS2 ? 'Stage 02 · Cyber Code Breaker (C)' : 'Stage 01 · Cyber & Networks'}
            </span>
            <span className="hidden sm:inline-block text-xs font-mono text-[#9FB0A6] bg-[#050806] border border-[#22C55E]/25 px-2.5 py-0.5 rounded truncate">
              {team.teamName} ({team.teamCode})
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <div
              className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-mono text-xs ${
                saveStatus === 'retrying'
                  ? 'bg-red-950/60 border-red-500/45 text-red-300'
                  : saveStatus === 'saving'
                    ? 'bg-amber-950/50 border-amber-500/40 text-amber-300'
                    : 'bg-[#050806] border-[#22C55E]/25 text-[#86EFAC]'
              }`}
            >
              {saveStatus === 'saving' ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" /> Saving...
                </>
              ) : saveStatus === 'retrying' ? (
                <>
                  <AlertTriangle className="w-3 h-3" /> Not saved, retrying
                </>
              ) : (
                <>
                  <Check className="w-3 h-3" /> Saved
                </>
              )}
            </div>

            <div
              className={`px-2.5 py-1.5 rounded-lg border font-mono text-xs font-semibold flex items-center gap-1.5 ${
                team.strikeCount > 0
                  ? 'bg-amber-950/60 border-amber-500/50 text-amber-300'
                  : 'bg-[#050806] border-[#22C55E]/25 text-[#9FB0A6]'
              }`}
              title={`Proctoring strike count (${maxStrikes} strikes = disqualification)`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>
                Strikes: {team.strikeCount}/{maxStrikes}
              </span>
            </div>

            {fullscreenRequired && !isFullscreen && (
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

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 grid lg:grid-cols-12 gap-6 items-start">
        {/* Question Navigator Sidebar */}
        <aside className="lg:col-span-3 bg-[#09110D] border border-[#22C55E]/25 rounded-xl p-5 space-y-5">
          <div className="space-y-1 text-xs font-mono">
            <div className="flex items-center justify-between">
              <span className="text-[#9FB0A6] uppercase">Progress</span>
              <span className="text-[#4ADE80] font-semibold">
                {answeredCount} / {questions.length} Answered
              </span>
            </div>
            {flaggedCount > 0 && (
              <div className="flex items-center justify-between text-amber-300">
                <span>Flagged</span>
                <span>{flaggedCount}</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-5 gap-2">
            {questions.map((q, idx) => {
              const isAnswered = typeof answers[q.id] === 'number';
              const isCurrent = idx === safeIdx;
              const isFlagged = Boolean(flagged[q.id]);
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setCurrentIdx(idx)}
                  aria-label={`Question ${idx + 1}${isFlagged ? ' (flagged for review)' : ''}`}
                  className={`relative h-9 rounded-lg font-mono text-xs font-semibold border transition-all cursor-pointer ${
                    isCurrent
                      ? 'bg-[#22C55E] border-[#22C55E] text-[#050806]'
                      : isFlagged
                        ? 'bg-amber-950/50 border-amber-500/60 text-amber-200'
                        : isAnswered
                          ? 'bg-[#12261A] border-[#22C55E]/55 text-[#86EFAC]'
                          : 'bg-[#050806] border-[#22C55E]/20 text-[#9FB0A6] hover:border-[#22C55E]/50'
                  }`}
                >
                  {String(idx + 1).padStart(2, '0')}
                  {isFlagged && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-400 border border-[#050806]"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={submitting || loading}
            onClick={() => void handleSubmitStage1(false)}
            className="w-full py-2.5 px-4 bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-60 text-[#050806] font-bold text-sm rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span>{submitting ? `Sealing ${stageLabel}...` : `Submit ${stageLabel}`}</span>
          </button>
        </aside>

        {/* Active MCQ Card */}
        <section className="lg:col-span-9 bg-[#09110D] border border-[#22C55E]/25 rounded-xl p-6 sm:p-8 space-y-6">
          {error && (
            <div className="p-3.5 rounded-lg bg-red-950/50 border border-red-500/40 text-xs text-red-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {loading ? (
            <div className="py-16 text-center text-sm font-mono text-[#9FB0A6]">
              {isS2 ? 'Decrypting Stage 02 Code Payload...' : 'Decrypting Stage 01 MCQ Payload...'}
            </div>
          ) : currentQuestion ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                <span className="text-[#4ADE80] uppercase tracking-wider">
                  Question {String(safeIdx + 1).padStart(2, '0')} of {questions.length} ·{' '}
                  {currentQuestion.category}
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => toggleFlag(currentQuestion.id)}
                    className={`px-2.5 py-1 rounded border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      flagged[currentQuestion.id]
                        ? 'bg-amber-950/60 border-amber-500/50 text-amber-300'
                        : 'bg-[#050806] border-[#22C55E]/25 text-[#9FB0A6] hover:text-[#F1F5F2]'
                    }`}
                  >
                    <Flag className="w-3 h-3" />
                    <span>{flagged[currentQuestion.id] ? 'Flagged' : 'Flag for review'}</span>
                  </button>
                  <span className="text-[#9FB0A6]">{currentQuestion.points} Base Points</span>
                </div>
              </div>

              <h2 className="text-xl sm:text-2xl font-semibold text-[#F1F5F2] leading-snug">
                {currentQuestion.prompt}
              </h2>

              {currentQuestion.code && <CodeBlock code={currentQuestion.code} />}

              <div className="space-y-3 pt-1">
                {currentQuestion.options.map((opt, optIdx) => {
                  const selected = answers[currentQuestion.id] === optIdx;
                  const letter = String.fromCharCode(65 + optIdx);
                  return (
                    <button
                      key={optIdx}
                      type="button"
                      onClick={() => selectOption(currentQuestion.id, optIdx)}
                      className={`w-full text-left p-4 rounded-xl border transition-all flex items-start gap-3.5 cursor-pointer ${
                        selected
                          ? 'bg-[#12261A] border-[#22C55E] text-[#F1F5F2]'
                          : 'bg-[#050806] border-[#22C55E]/20 text-[#CBD5CE] hover:border-[#22C55E]/55'
                      }`}
                    >
                      <span
                        className={`w-7 h-7 rounded-md font-mono text-xs font-bold flex items-center justify-center shrink-0 ${
                          selected
                            ? 'bg-[#22C55E] text-[#050806]'
                            : 'bg-[#0F1E15] text-[#86EFAC] border border-[#22C55E]/25'
                        }`}
                      >
                        {letter}
                      </span>
                      <span className="text-sm sm:text-base leading-relaxed pt-0.5">{opt}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between pt-4 border-t border-[#22C55E]/15">
                <button
                  type="button"
                  disabled={safeIdx === 0}
                  onClick={() => setCurrentIdx((idx) => Math.max(0, idx - 1))}
                  className="px-4 py-2 rounded-lg border border-[#22C55E]/25 text-xs font-semibold text-[#9FB0A6] hover:text-[#F1F5F2] hover:border-[#22C55E] disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  Previous
                </button>

                <button
                  type="button"
                  disabled={safeIdx >= questions.length - 1}
                  onClick={() => setCurrentIdx((idx) => Math.min(questions.length - 1, idx + 1))}
                  className="px-4 py-2 rounded-lg bg-[#12261A] border border-[#22C55E]/40 text-xs font-semibold text-[#86EFAC] hover:bg-[#193323] disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  Next Question
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </>
          ) : null}
        </section>
      </main>
    </div>
  );
};
