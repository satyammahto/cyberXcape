import React from 'react';
import { ShieldAlert, Maximize2, AlertTriangle, X } from 'lucide-react';
import type { AntiCheatWarning } from '../hooks/useAntiCheat';

interface AntiCheatOverlayProps {
  warning: AntiCheatWarning | null;
  quickSwitchToast?: string | null;
  onDismissQuickSwitchToast?: () => void;
  needsFullscreenReturn?: boolean;
  fullscreenRequired?: boolean;
  onReturnFullscreen?: () => void;
  onAcknowledge: () => void;
}

export const AntiCheatOverlay: React.FC<AntiCheatOverlayProps> = ({
  warning,
  quickSwitchToast = null,
  onDismissQuickSwitchToast,
  needsFullscreenReturn = false,
  fullscreenRequired = true,
  onReturnFullscreen,
  onAcknowledge,
}) => {
  const toastNode =
    quickSwitchToast && !warning ? (
      <div
        className="fixed top-20 left-1/2 -translate-x-1/2 z-[60] max-w-md w-[calc(100%-2rem)] pointer-events-none"
        role="status"
        aria-live="polite"
      >
        <div className="pointer-events-auto bg-[#171207]/95 border border-amber-500/60 text-amber-200 rounded-xl px-4 py-3 shadow-[0_14px_40px_rgba(0,0,0,0.75)] flex items-start gap-3">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <p className="text-xs sm:text-sm font-medium leading-snug flex-1">{quickSwitchToast}</p>
          {onDismissQuickSwitchToast && (
            <button
              type="button"
              onClick={onDismissQuickSwitchToast}
              aria-label="Dismiss warning"
              className="text-amber-300/80 hover:text-amber-200 p-0.5 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    ) : null;

  if (!warning && !needsFullscreenReturn) return toastNode;

  if (!warning && needsFullscreenReturn) {
    return (
      <>
        {toastNode}
        <div
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-6"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="fullscreen-return-title"
        >
          <div className="max-w-md w-full bg-[#09110D] border-2 border-[#22C55E]/60 rounded-xl p-6 sm:p-7 space-y-5 shadow-[0_24px_64px_rgba(0,0,0,0.85)]">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-lg bg-[#22C55E]/15 border border-[#22C55E]/40 flex items-center justify-center text-[#4ADE80] shrink-0">
                <Maximize2 className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <div className="text-[11px] font-mono uppercase tracking-wider text-[#4ADE80]">
                  Proctored Terminal
                </div>
                <h2
                  id="fullscreen-return-title"
                  className="font-display text-2xl font-bold uppercase tracking-wide text-[#F1F5F2]"
                >
                  Enter fullscreen to start
                </h2>
              </div>
            </div>

            <p className="text-xs sm:text-sm text-[#CBD5CE] leading-relaxed">
              Fullscreen mode is required while competing on desktop. Click below to enter fullscreen and access the questions — the stage timer continues running.
            </p>

            <button
              type="button"
              onClick={onReturnFullscreen || onAcknowledge}
              className="w-full py-3 px-4 bg-[#22C55E] hover:bg-[#16A34A] text-[#050806] font-bold text-sm rounded-lg transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Maximize2 className="w-4 h-4" />
              Enter Fullscreen
            </button>
          </div>
        </div>
      </>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-6"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="anticheat-title"
    >
      <div className="max-w-md w-full bg-[#140B0B] border-2 border-amber-500/70 rounded-xl p-6 sm:p-7 space-y-5 shadow-[0_24px_64px_rgba(0,0,0,0.85)]">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-lg bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <div className="inline-flex items-center px-2.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-xs font-mono font-bold text-amber-300">
              Strike {warning!.strikeCount} of {warning!.maxStrikes}
            </div>
            <h2
              id="anticheat-title"
              className="font-display text-2xl font-bold uppercase tracking-wide text-[#F1F5F2]"
            >
              Proctoring Violation Recorded
            </h2>
          </div>
        </div>

        <div className="bg-[#090505] border border-amber-500/30 rounded-lg p-3.5 space-y-1">
          <div className="text-[11px] font-mono uppercase tracking-wider text-amber-400">
            Detected Reason
          </div>
          <div className="text-sm font-semibold text-[#F1F5F2]">{warning!.reason}</div>
        </div>

        <p className="text-xs sm:text-sm text-[#CBD5CE] leading-relaxed">
          Switching tabs, losing window focus, or exiting fullscreen is prohibited. Reaching{' '}
          <strong className="text-red-400">{warning!.maxStrikes} strikes</strong> will result in
          immediate permanent disqualification.
        </p>

        <button
          type="button"
          onClick={onAcknowledge}
          className="w-full py-3 px-4 bg-amber-500 hover:bg-amber-400 text-[#050806] font-bold text-sm rounded-lg transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <Maximize2 className="w-4 h-4" />
          {fullscreenRequired ? 'Acknowledge & Return to Fullscreen' : 'Acknowledge & Continue'}
        </button>
      </div>
    </div>
  );
};
