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
  onTeamUpdated: (team: TeamDoc) => void;
}

export function useAntiCheat({
  enabled,
  stage,
  participantToken,
  initialStrikeCount,
  onTeamUpdated,
}: UseAntiCheatOptions) {
  const [activeWarning, setActiveWarning] = useState<AntiCheatWarning | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );

  const lastStrikeAtRef = useRef<number>(0);
  const blurTimerRef = useRef<number | null>(null);
  const enteredFullscreenRef = useRef<boolean>(false);
  const inFlightRef = useRef<boolean>(false);
  const strikeCountRef = useRef<number>(initialStrikeCount);
  strikeCountRef.current = initialStrikeCount;

  const onTeamUpdatedRef = useRef(onTeamUpdated);
  onTeamUpdatedRef.current = onTeamUpdated;

  const requestFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Browsers may reject fullscreen outside direct user interaction
    }
  }, []);

  const recordViolation = useCallback(
    async (reason: string) => {
      if (!enabled || inFlightRef.current || strikeCountRef.current >= 3) return;
      const now = Date.now();
      if (now - lastStrikeAtRef.current < 800) {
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
        if (!data.disqualified) {
          setActiveWarning({
            reason,
            strikeCount: data.strikeCount,
            maxStrikes: data.maxStrikes || 3,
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
      return;
    }

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (blurTimerRef.current !== null) {
          window.clearTimeout(blurTimerRef.current);
          blurTimerRef.current = null;
        }
        void recordViolation('Tab switch or window minimized detected');
      }
    };

    const handleWindowBlur = () => {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
      }
      blurTimerRef.current = window.setTimeout(() => {
        blurTimerRef.current = null;
        if (!document.hidden && !document.hasFocus()) {
          void recordViolation('Window focus lost');
        }
      }, 500);
    };

    const handleWindowFocus = () => {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
    };

    const handleFullscreenChange = () => {
      const fsActive = Boolean(document.fullscreenElement);
      setIsFullscreen(fsActive);
      if (fsActive) {
        enteredFullscreenRef.current = true;
      } else if (enteredFullscreenRef.current) {
        void recordViolation('Fullscreen exited');
      }
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      void recordViolation('Right-click context menu blocked');
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const keyLower = e.key.toLowerCase();
      if (e.key === 'Escape') {
        e.preventDefault();
        void recordViolation('Escape key / fullscreen exit attempted');
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && keyLower === 'c') {
        e.preventDefault();
        void recordViolation('Copy shortcut (Ctrl/Cmd+C) blocked');
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && keyLower === 'v') {
        e.preventDefault();
        void recordViolation('Paste shortcut (Ctrl/Cmd+V) blocked');
        return;
      }
      if (
        e.key === 'F12' ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && (keyLower === 'i' || keyLower === 'j' || keyLower === 'c'))
      ) {
        e.preventDefault();
        void recordViolation('Developer tools shortcut blocked');
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('contextmenu', handleContextMenu);
    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('contextmenu', handleContextMenu);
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
    requestFullscreen,
    dismissWarningAndResume,
  };
}
