import React from 'react';
import { ShieldAlert, Maximize2 } from 'lucide-react';
import type { AntiCheatWarning } from '../hooks/useAntiCheat';

interface AntiCheatOverlayProps {
  warning: AntiCheatWarning | null;
  needsFullscreenReturn?: boolean;
  onReturnFullscreen?: () => void;
  onAcknowledge: () => void;
}

export const AntiCheatOverlay: React.FC<AntiCheatOverlayProps> = ({
  warning,
  needsFullscreenReturn = false,
  onReturnFullscreen,
  onAcknowledge,
}) => {
  if (!warning && !needsFullscreenReturn) return null;

  if (!warning && needsFullscreenReturn) {
    return (
      <div
        className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-6"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="fullscreen-return-title"
      >
        <div className="max-w-md w-full bg-[#09110D] border-2 border-amber-500/70 rounded-xl p-6 sm:p-7 space-y-5 shadow-[0_24px_64px_rgba(0,0,0,0.85)]">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-lg bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0">
              <Maximize2 className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <div className="text-[11px] font-mono uppercase tracking-wider text-amber-300">
                Proctored Terminal
              </div>
              <h2
                id="fullscreen-return-title"
                className="font-display text-2xl font-bold uppercase tracking-wide text-[#F1F5F2]"
              >
                Return to Fullscreen
              </h2>
            </div>
          </div>

          <p className="text-xs sm:text-sm text-[#CBD5CE] leading-relaxed">
            Fullscreen mode is required while competing. Click below to return to fullscreen and continue.
          </p>

          <button
            type="button"
            onClick={onReturnFullscreen || onAcknowledge}
            className="w-full py-3 px-4 bg-[#22C55E] hover:bg-[#16A34A] text-[#050806] font-bold text-sm rounded-lg transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Maximize2 className="w-4 h-4" />
            Return to Fullscreen
          </button>
        </div>
      </div>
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
          Acknowledge &amp; Return to Fullscreen
        </button>
      </div>
    </div>
  );
};
