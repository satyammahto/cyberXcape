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
export const SHORT_TAB_SWITCH_STRIKE_EVERY = 3;
export const SHORT_TAB_SWITCH_WARNING =
  'Tab switch detected. Repeated switching counts as a strike.';
export const SHORT_TAB_SWITCH_REASON = 'Repeated quick tab switching';

export function hasExceededGrace(
  startedAtMs: number | null,
  nowMs: number,
  graceMs: number
): boolean {
  return startedAtMs !== null && nowMs - startedAtMs >= graceMs;
}

export function classifyHiddenReturn(
  hiddenAtMs: number | null,
  nowMs: number,
  alreadyStruck: boolean,
  shortSwitchCount: number,
  graceMs: number = TAB_HIDDEN_GRACE_MS,
  strikeEvery: number = SHORT_TAB_SWITCH_STRIKE_EVERY
): {
  outcome: 'none' | 'long_strike' | 'short_warning' | 'short_strike';
  nextShortSwitchCount: number;
} {
  if (hiddenAtMs === null || alreadyStruck) {
    return { outcome: 'none', nextShortSwitchCount: shortSwitchCount };
  }
  if (nowMs - hiddenAtMs >= graceMs) {
    return { outcome: 'long_strike', nextShortSwitchCount: shortSwitchCount };
  }
  const nextCount = shortSwitchCount + 1;
  if (nextCount % strikeEvery === 0) {
    return { outcome: 'short_strike', nextShortSwitchCount: nextCount };
  }
  return { outcome: 'short_warning', nextShortSwitchCount: nextCount };
}

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
};

type FullscreenRoot = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

export interface FullscreenRequirementEnv {
  hasDocument: boolean;
  fullscreenEnabled: boolean;
  hasRequestFullscreen: boolean;
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
  coarsePointerOnly: boolean;
}

export function shouldRequireFullscreen(env?: FullscreenRequirementEnv): boolean {
  if (!env) {
    if (typeof document === 'undefined' || typeof window === 'undefined') return false;
    const doc = document as FullscreenDocument;
    const root = document.documentElement as FullscreenRoot | null;
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    const coarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
    const fine = window.matchMedia?.('(pointer: fine)')?.matches ?? false;
    return shouldRequireFullscreen({
      hasDocument: true,
      fullscreenEnabled: Boolean(doc.fullscreenEnabled || doc.webkitFullscreenEnabled),
      hasRequestFullscreen: Boolean(root && (root.requestFullscreen || root.webkitRequestFullscreen)),
      userAgent: nav?.userAgent || '',
      platform: nav?.platform || '',
      maxTouchPoints: nav?.maxTouchPoints ?? 0,
      coarsePointerOnly: coarse && !fine,
    });
  }

  if (!env.hasDocument || !env.fullscreenEnabled || !env.hasRequestFullscreen) {
    return false;
  }
  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet/i.test(env.userAgent)) {
    return false;
  }
  if (env.platform === 'MacIntel' && env.maxTouchPoints > 1) {
    return false;
  }
  if (env.coarsePointerOnly) {
    return false;
  }
  return true;
}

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
  const [shortSwitchWarning, setShortSwitchWarning] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => isFullscreenActive());
  const [fullscreenRequired] = useState<boolean>(() => shouldRequireFullscreen());

  const lastStrikeAtRef = useRef<number>(0);
  const lastFsStrikeAtRef = useRef<number>(0);
  const hiddenTimerRef = useRef<number | null>(null);
  const hiddenAtRef = useRef<number | null>(null);
  const hiddenStruckRef = useRef<boolean>(false);
  const shortSwitchCountRef = useRef<number>(0);
  const shortSwitchToastTimerRef = useRef<number | null>(null);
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

  const dismissShortSwitchWarning = useCallback(() => {
    if (shortSwitchToastTimerRef.current !== null) {
      window.clearTimeout(shortSwitchToastTimerRef.current);
      shortSwitchToastTimerRef.current = null;
    }
    setShortSwitchWarning(null);
  }, []);

  const requestFullscreen = useCallback(async () => {
    try {
      const root = document.documentElement as FullscreenRoot;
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
    shortSwitchCountRef.current = 0;
    if (!enabled) {
      setActiveWarning(null);
      dismissShortSwitchWarning();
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

    const showShortSwitchToast = () => {
      if (shortSwitchToastTimerRef.current !== null) {
        window.clearTimeout(shortSwitchToastTimerRef.current);
      }
      setShortSwitchWarning(SHORT_TAB_SWITCH_WARNING);
      shortSwitchToastTimerRef.current = window.setTimeout(() => {
        shortSwitchToastTimerRef.current = null;
        setShortSwitchWarning(null);
      }, 5000);
    };

    const strikeFullscreenExit = () => {
      if (!fullscreenRequired) return;
      const now = Date.now();
      if (now - lastFsStrikeAtRef.current < 500) return;
      lastFsStrikeAtRef.current = now;
      void recordViolation('Exited fullscreen mode');
    };

    const checkPendingReturnViolations = () => {
      const now = Date.now();
      const classified = classifyHiddenReturn(
        hiddenAtRef.current,
        now,
        hiddenStruckRef.current,
        shortSwitchCountRef.current
      );
      if (classified.outcome !== 'none') {
        shortSwitchCountRef.current = classified.nextShortSwitchCount;
        hiddenAtRef.current = null;
        if (classified.outcome === 'long_strike') {
          hiddenStruckRef.current = true;
          dismissShortSwitchWarning();
          void recordViolation('Tab hidden for more than 2 seconds');
          return;
        }
        if (classified.outcome === 'short_strike') {
          hiddenStruckRef.current = true;
          dismissShortSwitchWarning();
          void recordViolation(SHORT_TAB_SWITCH_REASON);
          return;
        }
        if (classified.outcome === 'short_warning') {
          showShortSwitchToast();
          return;
        }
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
          dismissShortSwitchWarning();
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
      } else if (enteredFullscreenRef.current) {
        strikeFullscreenExit();
      }
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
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
      if (fullscreenRequired && e.key === 'Escape') {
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
    document.addEventListener('contextmenu', handleContextMenu, true);
    document.addEventListener('copy', handleCopyOrCut, true);
    document.addEventListener('cut', handleCopyOrCut, true);
    document.addEventListener('paste', handlePaste, true);
    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      clearHiddenTimer();
      clearBlurTimer();
      clearEscapeFsTimer();
      dismissShortSwitchWarning();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.removeEventListener('contextmenu', handleContextMenu, true);
      document.removeEventListener('copy', handleCopyOrCut, true);
      document.removeEventListener('cut', handleCopyOrCut, true);
      document.removeEventListener('paste', handlePaste, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [dismissShortSwitchWarning, enabled, fullscreenRequired, recordViolation, stage]);

  const dismissWarningAndResume = useCallback(async () => {
    setActiveWarning(null);
    await requestFullscreen();
  }, [requestFullscreen]);

  const needsFullscreenReturn = Boolean(enabled && fullscreenRequired && !isFullscreen);

  return {
    activeWarning,
    shortSwitchWarning,
    dismissShortSwitchWarning,
    isFullscreen,
    fullscreenRequired,
    needsFullscreenReturn,
    requestFullscreen,
    dismissWarningAndResume,
  };
}
