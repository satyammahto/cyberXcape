import React from 'react';
import { CollegeCrest, SpcaCrest } from './InstitutionalCrests';
import { DirectAccessPanel } from './DirectAccessPanel';
import type { EventPhase } from '../types/cyberxcape';
import type { EnterArenaPayload } from '../App';

interface LandingViewProps {
  onEnterArena: (payload: EnterArenaPayload) => Promise<void>;
  onOpenAdmin: () => void;
  phase: EventPhase;
  collegeLogoUrl?: string | null;
  spcaLogoUrl?: string | null;
}

const PHASE_TEXT: Record<EventPhase, string> = {
  waiting: 'Waiting Room Open',
  stage1: 'Stage 1 Active',
  stage1_ended: 'Stage 1 Results Published',
  stage2: 'Stage 2 Active',
  completed: 'Competition Concluded',
};

export const LandingView: React.FC<LandingViewProps> = ({
  onEnterArena,
  onOpenAdmin,
  phase,
  collegeLogoUrl,
  spcaLogoUrl,
}) => {
  return (
    <div className="min-h-screen bg-[#050806] text-[#F1F5F2] relative overflow-hidden flex flex-col">
      {/* Atmospheric Emerald Cyber Skyline Backdrop */}
      <div
        aria-hidden="true"
        className="fixed inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(ellipse 75% 55% at 50% 15%, rgba(34, 197, 94, 0.16) 0%, rgba(12, 27, 19, 0.55) 45%, rgba(5, 8, 6, 1) 100%)',
        }}
      />
      <div
        aria-hidden="true"
        className="fixed inset-0 pointer-events-none opacity-20"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(34,197,94,0.14) 1px, transparent 1px), linear-gradient(to bottom, rgba(34,197,94,0.12) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      />

      {/* Minimal Top Bar */}
      <header className="relative z-20 border-b border-[#22C55E]/15 bg-[#050806]/75 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between">
          <span className="font-display text-xl font-bold uppercase tracking-widest text-[#F1F5F2]">
            CYBERXCAPE
          </span>
          <button
            type="button"
            onClick={onOpenAdmin}
            className="text-xs font-medium text-[#86EFAC] border border-[#22C55E]/30 hover:border-[#22C55E] hover:bg-[#12261A] px-3.5 py-1.5 rounded transition-colors cursor-pointer"
          >
            Admin Gate
          </button>
        </div>
      </header>

      {/* Main Split Stage */}
      <main className="relative z-20 flex-1 flex items-center">
        <div className="max-w-7xl mx-auto w-full px-6 py-12 lg:py-16 grid lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Left Hero Column */}
          <div className="lg:col-span-7 space-y-5">
            <div className="flex items-center gap-3.5">
              <CollegeCrest customUrl={collegeLogoUrl} className="w-11 h-11" />
              <SpcaCrest customUrl={spcaLogoUrl} className="w-11 h-11" />
              <div>
                <div className="text-sm font-semibold text-[#F1F5F2]">
                  St. John College of Engineering and Management
                </div>
                <div className="text-xs text-[#9FB0A6]">
                  Department of Computer Engineering · SPCA
                </div>
              </div>
            </div>

            <div className="text-xs font-mono uppercase tracking-[0.22em] text-[#22C55E]">
              TECH ARENA 2.0 · Cybersecurity &amp; Networks
            </div>

            <h1 className="font-display text-5xl sm:text-7xl font-bold uppercase tracking-tight leading-[0.95] text-[#F1F5F2]">
              CYBERXCAPE
            </h1>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs sm:text-sm text-[#9FB0A6] pt-1">
              <span>19 December 2026</span>
              <span aria-hidden="true" className="text-[#22C55E]">
                ·
              </span>
              <span>10:00 AM onwards</span>
              <span aria-hidden="true" className="text-[#22C55E]">
                ·
              </span>
              <span>1st Floor, A Wing</span>
              <span aria-hidden="true" className="text-[#22C55E]">
                ·
              </span>
              <span className="text-[#4ADE80] font-medium">{PHASE_TEXT[phase]}</span>
            </div>
          </div>

          {/* Right Locked Login Card */}
          <div className="lg:col-span-5">
            <DirectAccessPanel onEnterArena={onEnterArena} />
          </div>
        </div>
      </main>
    </div>
  );
};
