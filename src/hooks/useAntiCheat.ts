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
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );

  const lastStrikeAtRef = useRef<number>(0);
  const hiddenTimerRef = useRef<number | null>(null);
  const blurTimerRef = useRef<number | null>(null);
  const enteredFullscreenRef = useRef<boolean>(false);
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
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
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
        if (!res.ok) return;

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
        // Ignore network transient failure during strike post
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
      return;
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

    const handleVisibilityChange = () => {
      if (document.hidden) {
        clearBlurTimer();
        clearHiddenTimer();
        hiddenTimerRef.current = window.setTimeout(() => {
          hiddenTimerRef.current = null;
          if (document.hidden) {
            void recordViolation('Tab hidden for more than 2 seconds');
          }
        }, 2000);
      } else {
        clearHiddenTimer();
      }
    };

    const handleWindowBlur = () => {
      clearBlurTimer();
      blurTimerRef.current = window.setTimeout(() => {
        blurTimerRef.current = null;
        if (!document.hidden && !document.hasFocus()) {
          void recordViolation('Window focus lost for more than 3 seconds');
        }
      }, 3000);
    };

    const handleWindowFocus = () => {
      clearBlurTimer();
    };

    const handleFullscreenChange = () => {
      const fsActive = Boolean(document.fullscreenElement);
      setIsFullscreen(fsActive);
      if (fsActive) {
        enteredFullscreenRef.current = true;
        setNeedsFullscreenReturn(false);
      } else if (enteredFullscreenRef.current) {
        setNeedsFullscreenReturn(true);
        void recordViolation('Exited fullscreen mode');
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
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('copy', handleCopyOrCut, true);
    document.addEventListener('cut', handleCopyOrCut, true);
    document.addEventListener('paste', handlePaste, true);
    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      clearHiddenTimer();
      clearBlurTimer();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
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
