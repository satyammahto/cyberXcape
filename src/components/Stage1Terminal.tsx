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
}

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
}) => {
  const [questions, setQuestions] = useState<SanitizedMcqQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>(() => team.stage1Draft || {});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(() => soundEngine.isMuted());
  const [stageStartMs, setStageStartMs] = useState<number>(
    () => team.stage1StartedAtMs || eventConfig.stage1StartedAtMs || Date.now()
  );
  const [durationSec, setDurationSec] = useState<number>(eventConfig.stage1DurationSec || 1800);
  const [remainingSec, setRemainingSec] = useState<number>(durationSec);

  const answersRef = useRef(answers);
  answersRef.current = answers;
  const dirtyAnswersRef = useRef<Record<string, number>>({});
  const draftTimeoutRef = useRef<number | null>(null);
  const autoSubmittedRef = useRef(false);

  const proctoringEnabled =
    !submitting &&
    !team.stage1SubmittedAtMs &&
    team.strikeCount < 3 &&
    team.qualificationStatus !== 'DISQUALIFIED';

  const { activeWarning, isFullscreen, requestFullscreen, dismissWarningAndResume } = useAntiCheat({
    enabled: proctoringEnabled,
    stage: 1,
    participantToken,
    initialStrikeCount: team.strikeCount,
    onTeamUpdated,
  });

  // Protect against accidental browser refresh/close
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  // Load sanitized Stage 1 questions + persisted draft
  useEffect(() => {
    let active = true;
    const loadQuestions = async () => {
      try {
        const res = await fetch('/api/stages/1/questions', {
          headers: participantToken ? { Authorization: `Bearer ${participantToken}` } : {},
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load Stage 1 questions.');
        if (!active) return;
        setQuestions(data.questions || []);
        if (data.draftAnswers) {
          setAnswers((prev) => ({ ...data.draftAnswers, ...prev }));
        }
        if (typeof data.stageStartedAtMs === 'number') setStageStartMs(data.stageStartedAtMs);
        if (typeof data.durationSec === 'number') setDurationSec(data.durationSec);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to initialize Stage 1.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadQuestions();
    return () => {
      active = false;
    };
  }, [participantToken]);

  // Sync remote draft updates via SSE while preserving any unsaved local edits
  useEffect(() => {
    if (team.stage1Draft) {
      setAnswers((prev) => ({
        ...prev,
        ...team.stage1Draft,
        ...dirtyAnswersRef.current,
      }));
    }
  }, [team.stage1Draft]);

  const handleSubmitStage1 = useCallback(
    async (isAuto = false) => {
      if (submitting) return;
      if (draftTimeoutRef.current !== null) {
        window.clearTimeout(draftTimeoutRef.current);
        draftTimeoutRef.current = null;
      }

      setSubmitting(true);
      setError(null);
      try {
        const res = await fetch('/api/stages/1/submit', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(participantToken ? { Authorization: `Bearer ${participantToken}` } : {}),
          },
          body: JSON.stringify({ answers: answersRef.current }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Failed to submit Stage 1.');
        }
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

  const submitRef = useRef(handleSubmitStage1);
  submitRef.current = handleSubmitStage1;

  // Authoritative countdown timer using ref-stabilized submit handler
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

  const flushDirtyDrafts = useCallback(
    (keepalive = false) => {
      const pending = dirtyAnswersRef.current;
      const keys = Object.keys(pending);
      if (keys.length === 0) return;
      const snapshot = { ...pending };
      dirtyAnswersRef.current = {};
      void fetch('/api/stages/1/draft', {
        method: 'POST',
        keepalive,
        headers: {
          'Content-Type': 'application/json',
          ...(participantToken ? { Authorization: `Bearer ${participantToken}` } : {}),
        },
        body: JSON.stringify({ answers: snapshot }),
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
      flushDirtyDrafts(true);
    };
  }, [flushDirtyDrafts]);

  const selectOption = (questionId: string, optionIndex: number) => {
    setAnswers((prev) => ({ ...prev, [questionId]: optionIndex }));
    dirtyAnswersRef.current[questionId] = optionIndex;
    if (draftTimeoutRef.current !== null) {
      window.clearTimeout(draftTimeoutRef.current);
    }
    draftTimeoutRef.current = window.setTimeout(() => {
      draftTimeoutRef.current = null;
      flushDirtyDrafts(false);
    }, 250);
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

  const safeIdx = Math.min(currentIdx, Math.max(0, questions.length - 1));
  const currentQuestion = questions[safeIdx];

  return (
    <div className="min-h-screen bg-[#050806] text-[#F1F5F2] flex flex-col select-none">
      <AntiCheatOverlay
        warning={activeWarning}
        onAcknowledge={() => void dismissWarningAndResume()}
      />

      {/* Header Bar */}
      <header className="border-b border-[#22C55E]/20 bg-[#09110D]/95 backdrop-blur-md sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="font-display text-sm sm:text-base font-bold uppercase tracking-widest text-[#4ADE80] truncate">
              Stage 01 · Cyber &amp; Networks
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

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 grid lg:grid-cols-12 gap-6 items-start">
        {/* Question Navigator Sidebar */}
        <aside className="lg:col-span-3 bg-[#09110D] border border-[#22C55E]/25 rounded-xl p-5 space-y-5">
          <div className="flex items-center justify-between text-xs font-mono">
            <span className="text-[#9FB0A6] uppercase">Progress</span>
            <span className="text-[#4ADE80] font-semibold">
              {answeredCount} / {questions.length} Answered
            </span>
          </div>

          <div className="grid grid-cols-5 gap-2">
            {questions.map((q, idx) => {
              const isAnswered = typeof answers[q.id] === 'number';
              const isCurrent = idx === safeIdx;
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setCurrentIdx(idx)}
                  className={`h-9 rounded-lg font-mono text-xs font-semibold border transition-all cursor-pointer ${
                    isCurrent
                      ? 'bg-[#22C55E] border-[#22C55E] text-[#050806]'
                      : isAnswered
                        ? 'bg-[#12261A] border-[#22C55E]/55 text-[#86EFAC]'
                        : 'bg-[#050806] border-[#22C55E]/20 text-[#9FB0A6] hover:border-[#22C55E]/50'
                  }`}
                >
                  {String(idx + 1).padStart(2, '0')}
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
            <span>{submitting ? 'Sealing Stage 1...' : 'Submit Stage 1'}</span>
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
              Decrypting Stage 01 MCQ Payload...
            </div>
          ) : currentQuestion ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                <span className="text-[#4ADE80] uppercase tracking-wider">
                  Question {String(safeIdx + 1).padStart(2, '0')} of {questions.length} ·{' '}
                  {currentQuestion.category}
                </span>
                <span className="text-[#9FB0A6]">{currentQuestion.points} Base Points</span>
              </div>

              <h2 className="text-xl sm:text-2xl font-semibold text-[#F1F5F2] leading-snug">
                {currentQuestion.prompt}
              </h2>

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
