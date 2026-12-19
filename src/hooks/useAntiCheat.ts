import { useCallback, useEffect, useRef, useState } from 'react';
import type { TeamDoc } from '../types/cyberxcape';

export interface AntiCheatWarning {
  reason: string;
  strikeCount: number;
  maxStrikes: number;
}

interface UseAntiCheatOptions {
  enabled: boolean;
  stage: 1 | 2;
  participantToken: string;
  initialStrikeCount: number;
  maxStrikes?: number;
  onTeamUpdated: (team: TeamDoc) => void;
}

export const TAB_HIDDEN_GRACE_MS = 2000;
export const WINDOW_BLUR_GRACE_MS = 3000;

export function hasExceededGrace(
  startedAtMs: number | null,
  nowMs: number,
  graceMs: number
): boolean {
  return startedAtMs !== null && nowMs - startedAtMs >= graceMs;
}

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
};

function isFullscreenActive(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as FullscreenDocument;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
}

function isViewportFullscreen(): boolean {
  if (typeof window === 'undefined' || !window.screen) return false;
  return (
    window.screen.height > 0 &&
    window.screen.width > 0 &&
    window.innerHeight >= window.screen.height - 8 &&
    window.innerWidth >= window.screen.width - 8
  );
}

function isInternalCodeTarget(target: EventTarget | null): HTMLTextAreaElement | null {
  if (!(target instanceof HTMLTextAreaElement)) return null;
  if (target.dataset.allowInternalCopy === 'true') return target;
  return null;
}

export function useAntiCheat({
  enabled,
  stage,
  participantToken,
  initialStrikeCount,
  maxStrikes = 3,
  onTeamUpdated,
}: UseAntiCheatOptions) {
  const [activeWarning, setActiveWarning] = useState<AntiCheatWarning | null>(null);
  const [needsFullscreenReturn, setNeedsFullscreenReturn] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => isFullscreenActive());

  const lastStrikeAtRef = useRef<number>(0);
  const lastFsStrikeAtRef = useRef<number>(0);
  const hiddenTimerRef = useRef<number | null>(null);
  const hiddenAtRef = useRef<number | null>(null);
  const hiddenStruckRef = useRef<boolean>(false);
  const blurTimerRef = useRef<number | null>(null);
  const blurAtRef = useRef<number | null>(null);
  const blurStruckRef = useRef<boolean>(false);
  const escapeFsTimerRef = useRef<number | null>(null);
  const enteredFullscreenRef = useRef<boolean>(isFullscreenActive());
  const inFlightRef = useRef<boolean>(false);
  const internalClipboardRef = useRef<string | null>(null);
  const strikeCountRef = useRef<number>(initialStrikeCount);
  strikeCountRef.current = initialStrikeCount;
  const maxStrikesRef = useRef<number>(maxStrikes);
  maxStrikesRef.current = Math.max(1, maxStrikes);

  const onTeamUpdatedRef = useRef(onTeamUpdated);
  onTeamUpdatedRef.current = onTeamUpdated;

  const requestFullscreen = useCallback(async () => {
    try {
      const root = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void> | void;
      };
      if (!isFullscreenActive()) {
        if (root.requestFullscreen) {
          await root.requestFullscreen();
        } else if (root.webkitRequestFullscreen) {
          await root.webkitRequestFullscreen();
        }
      }
      if (isFullscreenActive()) {
        enteredFullscreenRef.current = true;
        setIsFullscreen(true);
      }
      setNeedsFullscreenReturn(false);
    } catch {
      // Browsers may reject fullscreen outside direct user interaction
    }
  }, []);

  const recordViolation = useCallback(
    async (reason: string) => {
      if (!enabled || inFlightRef.current || strikeCountRef.current >= maxStrikesRef.current) return;
      const now = Date.now();
      if (now - lastStrikeAtRef.current < 1500) {
        return;
      }
      lastStrikeAtRef.current = now;
      inFlightRef.current = true;

      try {
        const res = await fetch('/api/anti-cheat/strike', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${participantToken}`,
          },
          body: JSON.stringify({ stage, reason }),
        });
        const data = await res.json();
        if (!res.ok) {
          lastStrikeAtRef.current = 0;
          return;
        }

        if (data.team) {
          onTeamUpdatedRef.current(data.team);
        }
        if (data.cooldown || data.ignored) {
          return;
        }
        if (!data.disqualified) {
          setActiveWarning({
            reason,
            strikeCount: data.strikeCount,
            maxStrikes: data.maxStrikes || maxStrikesRef.current,
          });
        }
      } catch {
        // Allow retry on next violation if network request failed
        lastStrikeAtRef.current = 0;
      } finally {
        inFlightRef.current = false;
      }
    },
    [enabled, participantToken, stage]
  );

  useEffect(() => {
    if (!enabled) {
      setActiveWarning(null);
      setNeedsFullscreenReturn(false);
      hiddenAtRef.current = null;
      hiddenStruckRef.current = false;
      blurAtRef.current = null;
      blurStruckRef.current = false;
      return;
    }

    if (isFullscreenActive()) {
      enteredFullscreenRef.current = true;
      setIsFullscreen(true);
    }

    const clearHiddenTimer = () => {
      if (hiddenTimerRef.current !== null) {
        window.clearTimeout(hiddenTimerRef.current);
        hiddenTimerRef.current = null;
      }
    };

    const clearBlurTimer = () => {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
    };

    const clearEscapeFsTimer = () => {
      if (escapeFsTimerRef.current !== null) {
        window.clearTimeout(escapeFsTimerRef.current);
        escapeFsTimerRef.current = null;
      }
    };

    const strikeFullscreenExit = () => {
      const now = Date.now();
      if (now - lastFsStrikeAtRef.current < 500) return;
      lastFsStrikeAtRef.current = now;
      setNeedsFullscreenReturn(true);
      void recordViolation('Exited fullscreen mode');
    };

    const checkPendingReturnViolations = () => {
      const now = Date.now();
      if (
        !hiddenStruckRef.current &&
        hasExceededGrace(hiddenAtRef.current, now, TAB_HIDDEN_GRACE_MS)
      ) {
        hiddenStruckRef.current = true;
        hiddenAtRef.current = null;
        void recordViolation('Tab hidden for more than 2 seconds');
        return;
      }
      if (
        !blurStruckRef.current &&
        hasExceededGrace(blurAtRef.current, now, WINDOW_BLUR_GRACE_MS)
      ) {
        blurStruckRef.current = true;
        blurAtRef.current = null;
        void recordViolation('Window focus lost for more than 3 seconds');
      }
    };

    const startHiddenTracking = () => {
      clearBlurTimer();
      blurAtRef.current = null;
      blurStruckRef.current = false;
      if (hiddenAtRef.current !== null) return;

      hiddenAtRef.current = Date.now();
      hiddenStruckRef.current = false;
      clearHiddenTimer();
      hiddenTimerRef.current = window.setTimeout(() => {
        hiddenTimerRef.current = null;
        if (document.hidden && !hiddenStruckRef.current) {
          hiddenStruckRef.current = true;
          hiddenAtRef.current = null;
          void recordViolation('Tab hidden for more than 2 seconds');
        }
      }, TAB_HIDDEN_GRACE_MS);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        startHiddenTracking();
      } else {
        clearHiddenTimer();
        checkPendingReturnViolations();
        hiddenAtRef.current = null;
        hiddenStruckRef.current = false;
      }
    };

    const handlePageHide = () => {
      if (hiddenAtRef.current === null) {
        hiddenAtRef.current = Date.now();
        hiddenStruckRef.current = false;
      }
    };

    const handlePageShow = () => {
      clearHiddenTimer();
      checkPendingReturnViolations();
      hiddenAtRef.current = null;
      hiddenStruckRef.current = false;
    };

    const handleWindowBlur = () => {
      if (document.hidden) return;
      if (blurAtRef.current !== null) return;
      blurAtRef.current = Date.now();
      blurStruckRef.current = false;
      clearBlurTimer();
      blurTimerRef.current = window.setTimeout(() => {
        blurTimerRef.current = null;
        if (!document.hidden && !document.hasFocus() && !blurStruckRef.current) {
          blurStruckRef.current = true;
          blurAtRef.current = null;
          void recordViolation('Window focus lost for more than 3 seconds');
        }
      }, WINDOW_BLUR_GRACE_MS);
    };

    const handleWindowFocus = () => {
      clearBlurTimer();
      if (!document.hidden) {
        clearHiddenTimer();
      }
      checkPendingReturnViolations();
      blurAtRef.current = null;
      blurStruckRef.current = false;
      if (!document.hidden) {
        hiddenAtRef.current = null;
        hiddenStruckRef.current = false;
      }
    };

    const handleFullscreenChange = () => {
      clearEscapeFsTimer();
      const fsActive = isFullscreenActive();
      setIsFullscreen(fsActive);
      if (fsActive) {
        enteredFullscreenRef.current = true;
        setNeedsFullscreenReturn(false);
      } else if (enteredFullscreenRef.current) {
        strikeFullscreenExit();
      }
    };

    const handleCopyOrCut = (e: ClipboardEvent) => {
      const editor = isInternalCodeTarget(e.target);
      if (!editor) {
        e.preventDefault();
        return;
      }
      const start = editor.selectionStart ?? 0;
      const end = editor.selectionEnd ?? 0;
      const selected = editor.value.slice(start, end);
      internalClipboardRef.current = selected;
    };

    const handlePaste = (e: ClipboardEvent) => {
      const editor = isInternalCodeTarget(e.target);
      if (!editor) {
        e.preventDefault();
        return;
      }
      const pasted = e.clipboardData?.getData('text') ?? '';
      if (internalClipboardRef.current === null || pasted !== internalClipboardRef.current) {
        // Silently block external paste (never strike for normal coding paste attempts)
        e.preventDefault();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const keyLower = e.key.toLowerCase();
      // Silently prevent DevTools shortcuts without striking
      if (
        e.key === 'F12' ||
        ((e.ctrlKey || e.metaKey) &&
          e.shiftKey &&
          (keyLower === 'i' || keyLower === 'j' || keyLower === 'c'))
      ) {
        e.preventDefault();
        return;
      }

      // Catch Escape exiting DOM fullscreen (or F11 fullscreen) even if fullscreenchange is delayed/missed
      if (e.key === 'Escape') {
        if (isFullscreenActive()) {
          enteredFullscreenRef.current = true;
          clearEscapeFsTimer();
          escapeFsTimerRef.current = window.setTimeout(() => {
            escapeFsTimerRef.current = null;
            if (!isFullscreenActive()) {
              setIsFullscreen(false);
              strikeFullscreenExit();
            }
          }, 150);
        } else if (isViewportFullscreen()) {
          const prevHeight = window.innerHeight;
          clearEscapeFsTimer();
          escapeFsTimerRef.current = window.setTimeout(() => {
            escapeFsTimerRef.current = null;
            if (!isViewportFullscreen() && window.innerHeight < prevHeight - 20) {
              strikeFullscreenExit();
            }
          }, 200);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    document.addEventListener('copy', handleCopyOrCut, true);
    document.addEventListener('cut', handleCopyOrCut, true);
    document.addEventListener('paste', handlePaste, true);
    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      clearHiddenTimer();
      clearBlurTimer();
      clearEscapeFsTimer();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.removeEventListener('copy', handleCopyOrCut, true);
      document.removeEventListener('cut', handleCopyOrCut, true);
      document.removeEventListener('paste', handlePaste, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [enabled, recordViolation]);

  const dismissWarningAndResume = useCallback(async () => {
    setActiveWarning(null);
    await requestFullscreen();
  }, [requestFullscreen]);

  return {
    activeWarning,
    isFullscreen,
    needsFullscreenReturn,
    requestFullscreen,
    dismissWarningAndResume,
  };
}
