import React from 'react';
import { Award, Clock, ShieldAlert, ShieldCheck, Ban, KeyRound, X } from 'lucide-react';
import type { EventPhase, TeamDoc } from '../types/cyberxcape';
import { CollegeCrest, SpcaCrest } from './InstitutionalCrests';

interface WaitingRoomViewProps {
  team: TeamDoc;
  phase: EventPhase;
  maxStrikes?: number;
  createdPin?: string | null;
  onDismissCreatedPin?: () => void;
  collegeLogoUrl?: string | null;
  spcaLogoUrl?: string | null;
}

export const WaitingRoomView: React.FC<WaitingRoomViewProps> = ({
  team,
  phase,
  maxStrikes = 3,
  createdPin,
  onDismissCreatedPin,
  collegeLogoUrl,
  spcaLogoUrl,
}) => {
  const isDisqualified =
    team.qualificationStatus === 'DISQUALIFIED' || team.strikeCount >= maxStrikes;
  const isQualified = team.qualificationStatus === 'QUALIFIED';

  let headline = 'Waiting Room — Awaiting Stage 1 Start';
  let subtitle =
    'Your squad is authenticated and locked inside the vault. Stage 1 will launch automatically once the Admin starts the round.';
  let tone: 'neutral' | 'qualified' | 'disqualified' | 'waiting' = 'waiting';

  if (!team.accessGranted) {
    headline = 'Awaiting Admin Admission';
    subtitle = 'Organizers will verify and admit your squad from the Admin Console momentarily.';
    tone = 'neutral';
  } else if (isDisqualified) {
    headline = 'Sorry — You Did Not Qualify / Disqualified';
    subtitle =
      team.disqualificationReason ||
      'Your squad has been disqualified and is permanently locked out of Stage 2.';
    tone = 'disqualified';
  } else if (phase === 'waiting') {
    headline = 'Waiting Room — Awaiting Stage 1 Start';
    subtitle =
      'Your squad is authenticated and locked inside the vault. Stage 1 will launch automatically once the Admin starts the round.';
    tone = 'waiting';
  } else if (phase === 'stage1' && team.stage1SubmittedAtMs) {
    headline = 'Stage 1 Complete — Awaiting Admin Finalization';
    subtitle =
      'Your Stage 1 answers are sealed. Qualification results will appear automatically once the Admin ends Stage 1.';
    tone = 'waiting';
  } else if (phase === 'stage1') {
    headline = 'Stage 1 In Progress';
    subtitle = 'Loading your Stage 1 terminal session. Stand by.';
    tone = 'waiting';
  } else if (phase === 'stage1_ended') {
    if (isQualified) {
      headline = 'Congratulations! You Qualified for Stage 2';
      subtitle =
        'Stand by in the vault — Stage 2 will launch automatically as soon as the Admin starts the C code-breaker round.';
      tone = 'qualified';
    } else {
      headline = 'Sorry — You Did Not Qualify / Disqualified';
      subtitle =
        team.disqualificationReason ||
        'Your squad did not meet the Stage 1 qualification threshold and is locked out of Stage 2.';
      tone = 'disqualified';
    }
  } else if (phase === 'stage2' && team.stage2SubmittedAtMs) {
    headline = 'Stage 2 Complete — Awaiting Admin Finalization';
    subtitle =
      'Your Stage 2 answers have been sealed on the server. Stand by for the official competition conclusion.';
    tone = 'qualified';
  } else if (phase === 'stage2') {
    headline = 'Stage 2 In Progress — Not Qualified';
    subtitle =
      'Stage 1 has concluded and Stage 2 is currently underway. Only Stage 1 qualified squads may enter Stage 2.';
    tone = 'disqualified';
  } else if (phase === 'completed') {
    headline = 'Stages 1 & 2 Completed';
    subtitle =
      'The CYBERXCAPE arena has concluded and all submissions are sealed. Stand by for organizer announcements.';
    tone = 'qualified';
  }

  const borderTone =
    tone === 'disqualified'
      ? 'border-red-500/45'
      : tone === 'qualified'
        ? 'border-[#22C55E]/50'
        : 'border-[#22C55E]/30';

  const iconBgTone =
    tone === 'disqualified'
      ? 'bg-red-950/60 border-red-500/50 text-red-400'
      : tone === 'qualified'
        ? 'bg-[#0F2417] border-[#22C55E]/50 text-[#4ADE80]'
        : 'bg-[#0F2417] border-[#22C55E]/35 text-[#22C55E]';

  return (
    <div className="min-h-screen bg-[#050806] text-[#F1F5F2] relative overflow-hidden flex flex-col">
      <div
        aria-hidden="true"
        className="fixed inset-0 pointer-events-none"
        style={{
          background:
            tone === 'disqualified'
              ? 'radial-gradient(circle at 50% 35%, rgba(239, 68, 68, 0.12) 0%, rgba(5, 8, 6, 0.96) 72%)'
              : 'radial-gradient(circle at 50% 35%, rgba(34, 197, 94, 0.14) 0%, rgba(5, 8, 6, 0.96) 72%)',
        }}
      />

      <header className="relative z-10 border-b border-[#22C55E]/20 bg-[#050806]/85 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="font-display text-lg font-bold uppercase tracking-widest text-[#F1F5F2]">
              CYBERXCAPE
            </span>
            <span className="text-xs font-mono text-[#86EFAC] bg-[#0F1E15] border border-[#22C55E]/30 px-2.5 py-0.5 rounded">
              {team.teamName}
            </span>
          </div>
          <div className="text-xs font-mono text-[#9FB0A6]">
            {isDisqualified ? 'Vault Locked · Disqualified' : 'Session Locked'}
          </div>
        </div>
      </header>

      <main className="relative z-10 flex-1 flex items-center justify-center p-6">
        <div
          className={`max-w-xl w-full bg-[#09110D]/92 border ${borderTone} rounded-xl p-8 text-center space-y-6 shadow-[0_24px_64px_rgba(0,0,0,0.65)]`}
        >
          <div className="flex items-center justify-center gap-3">
            <CollegeCrest customUrl={collegeLogoUrl} className="w-11 h-11" />
            <SpcaCrest customUrl={spcaLogoUrl} className="w-11 h-11" />
          </div>

          <div
            className={`w-14 h-14 mx-auto rounded-full border flex items-center justify-center ${iconBgTone}`}
          >
            {tone === 'disqualified' ? (
              team.strikeCount >= maxStrikes ? (
                <ShieldAlert className="w-7 h-7" />
              ) : (
                <Ban className="w-7 h-7" />
              )
            ) : tone === 'qualified' ? (
              <Award className="w-7 h-7" />
            ) : phase === 'waiting' || (phase === 'stage1' && team.stage1SubmittedAtMs) ? (
              <Clock className="w-7 h-7" />
            ) : (
              <ShieldCheck className="w-7 h-7" />
            )}
          </div>

          {createdPin && (
            <div className="bg-[#0F2417] border border-[#22C55E]/50 rounded-lg p-3.5 text-left flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs">
                <KeyRound className="w-4 h-4 text-[#4ADE80] shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-[#86EFAC]">
                    Squad registered! Your 4-digit Squad PIN is{' '}
                    <span className="font-mono text-sm text-[#F1F5F2] tracking-widest px-1.5 py-0.5 rounded bg-[#050806] border border-[#22C55E]/35">
                      {createdPin}
                    </span>
                  </div>
                  <div className="text-[#9FB0A6] mt-1">
                    Save this PIN and share it with your teammate ({team.teamMode === 'duo' ? 'Duo' : 'Solo'}) to join or reconnect.
                  </div>
                </div>
              </div>
              {onDismissCreatedPin && (
                <button
                  type="button"
                  aria-label="Dismiss PIN notice"
                  onClick={onDismissCreatedPin}
                  className="text-[#9FB0A6] hover:text-[#F1F5F2] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          )}

          <div className="space-y-2">
            <span
              className={`text-[11px] font-mono uppercase tracking-[0.22em] ${
                tone === 'disqualified' ? 'text-red-400' : 'text-[#4ADE80]'
              }`}
            >
              TECH ARENA 2.0 · SQUAD
            </span>
            <h1 className="font-display text-3xl sm:text-4xl font-bold uppercase tracking-wide text-[#F1F5F2]">
              {headline}
            </h1>
            <p className="text-sm text-[#9FB0A6] leading-relaxed">{subtitle}</p>
          </div>

          <div className="bg-[#050806] border border-[#22C55E]/20 rounded-lg p-4 text-left space-y-1.5 text-xs font-mono">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[#86EFAC]">
              <span>
                Team: {team.teamName} ({team.teamCode}) · {team.teamMode.toUpperCase()}
              </span>
              {team.joinPin && (
                <span className="px-2 py-0.5 rounded bg-[#0F2417] border border-[#22C55E]/35 text-[#86EFAC]">
                  PIN: {team.joinPin}
                </span>
              )}
            </div>
            {team.memberNames.length > 0 && (
              <div className="text-[#9FB0A6]">Operatives: {team.memberNames.join(' · ')}</div>
            )}
            <div className={team.strikeCount >= maxStrikes ? 'text-red-400' : 'text-[#9FB0A6]'}>
              Proctoring Strikes: {team.strikeCount}/{maxStrikes}
            </div>
            {phase === 'stage1' && team.stage1SubmittedAtMs && !isDisqualified && (
              <div className="text-[#4ADE80]">
                Stage 1 Sealed · Qualification Pending Admin Finalization
              </div>
            )}
            {phase === 'stage1_ended' && isQualified && (
              <div className="text-[#4ADE80]">Status: QUALIFIED FOR STAGE 2</div>
            )}
            {isDisqualified && (
              <div className="text-red-400">
                Status: DISQUALIFIED · Stage 2 Access Permanently Locked
              </div>
            )}
            {team.stage2SubmittedAtMs && !isDisqualified && (
              <div className="text-[#4ADE80]">Stage 2 Sealed · All Stages Finished</div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
