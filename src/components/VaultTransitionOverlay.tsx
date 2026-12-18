import React, { useEffect, useRef, useState } from 'react';
import { soundEngine } from '../lib/sound';

interface VaultTransitionOverlayProps {
  active: boolean;
  stageNumber: 1 | 2;
  durationMin?: number;
  onComplete: () => void;
}

export const VaultTransitionOverlay: React.FC<VaultTransitionOverlayProps> = ({
  active,
  stageNumber,
  durationMin,
  onComplete,
}) => {
  const [visible, setVisible] = useState(false);
  const [doorsOpening, setDoorsOpening] = useState(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    if (!active) {
      setVisible(false);
      setDoorsOpening(false);
      return;
    }

    setVisible(true);
    setDoorsOpening(false);
    soundEngine.playVaultUnlock();

    const t1 = window.setTimeout(() => {
      setDoorsOpening(true);
    }, 150);

    const t2 = window.setTimeout(() => {
      setVisible(false);
      setDoorsOpening(false);
      onCompleteRef.current();
    }, 1550);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [active]);

  if (!visible) return null;

  return (
    <div
      className="fixed inset-0 z-50 overflow-hidden bg-[#050806] flex items-center justify-center"
      role="status"
      aria-live="assertive"
    >
      {/* Left Blast Door */}
      <div
        className={`absolute inset-y-0 left-0 w-1/2 border-r-2 border-[#22C55E]/50 bg-[#08100C] flex items-center justify-end pr-6 ${
          doorsOpening ? 'animate-vault-left' : ''
        }`}
      >
        <div className="w-20 h-40 border border-[#22C55E]/25 rounded-l-lg bg-[#0B1711]" />
      </div>

      {/* Right Blast Door */}
      <div
        className={`absolute inset-y-0 right-0 w-1/2 border-l-2 border-[#22C55E]/50 bg-[#08100C] flex items-center justify-start pl-6 ${
          doorsOpening ? 'animate-vault-right' : ''
        }`}
      >
        <div className="w-20 h-40 border border-[#22C55E]/25 rounded-r-lg bg-[#0B1711]" />
      </div>

      {/* Center Lock Badge */}
      <div className="relative z-10 text-center space-y-2 px-6 py-4 rounded-xl bg-[#050806]/90 border border-[#22C55E]/40 animate-vault-pulse">
        <div className="font-display text-2xl sm:text-3xl font-bold uppercase tracking-widest text-[#4ADE80]">
          Stage 0{stageNumber} Vault Opening
        </div>
        <p className="text-xs font-mono text-[#9FB0A6]">
          {stageNumber === 1
            ? `Quiz Round · ${durationMin || 30} Minutes`
            : `Program Round · ${durationMin || 45} Minutes`}
        </p>
      </div>
    </div>
  );
};
