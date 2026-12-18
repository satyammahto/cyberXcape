import React, { useState } from 'react';
import { Lock, ArrowRight, KeyRound } from 'lucide-react';
import { SCHEMA_LIMITS, type TeamMode } from '../types/cyberxcape';
import type { EnterArenaPayload } from '../App';

interface DirectAccessPanelProps {
  onEnterArena: (payload: EnterArenaPayload) => Promise<void>;
}

export const DirectAccessPanel: React.FC<DirectAccessPanelProps> = ({ onEnterArena }) => {
  const [accessCode, setAccessCode] = useState('');
  const [teamName, setTeamName] = useState('');
  const [memberName, setMemberName] = useState('');
  const [teamMode, setTeamMode] = useState<TeamMode>('solo');
  const [joinPin, setJoinPin] = useState('');
  const [showPinField, setShowPinField] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!accessCode.trim()) {
      setError('Enter the Access Code shared by the organizer.');
      return;
    }
    if (!teamName.trim()) {
      setError('Enter your Team Name.');
      return;
    }

    setSubmitting(true);
    try {
      await onEnterArena({
        accessCode: accessCode.trim().toUpperCase(),
        teamName: teamName.trim(),
        memberName: memberName.trim() || undefined,
        teamMode,
        joinPin: joinPin.trim() || undefined,
      });
    } catch (err) {
      const maybePinErr = err as { needsPin?: boolean };
      if (maybePinErr?.needsPin) {
        setShowPinField(true);
      }
      setError(err instanceof Error ? err.message : 'Unable to enter the competition room.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="bg-[#09110D]/92 backdrop-blur-md border border-[#22C55E]/30 rounded-xl p-6 sm:p-7 shadow-[0_24px_64px_rgba(0,0,0,0.65)]">
      <div className="flex items-center justify-between mb-6">
        <div>
          <span className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#4ADE80]">
            Locked Participant Entry
          </span>
          <h2 className="font-display text-2xl sm:text-3xl font-bold uppercase tracking-wide text-[#F1F5F2] mt-1">
            Enter Room Credentials
          </h2>
        </div>
        <div className="w-10 h-10 rounded-lg bg-[#0F1E15] border border-[#22C55E]/30 flex items-center justify-center text-[#22C55E]">
          <Lock className="w-5 h-5" />
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="vault-access-code"
              className="block text-xs font-medium text-[#9FB0A6] mb-1.5"
            >
              Access Code
            </label>
            <input
              id="vault-access-code"
              type="text"
              value={accessCode}
              maxLength={SCHEMA_LIMITS.accessCodeMaxLength}
              onChange={(e) => setAccessCode(e.target.value.toUpperCase())}
              placeholder="e.g. CYBER26"
              className="w-full px-3.5 py-2.5 bg-[#050806] border border-[#22C55E]/25 rounded-lg text-sm font-mono uppercase tracking-widest text-[#F1F5F2] placeholder:text-[#52665A] placeholder:tracking-wider focus:outline-none focus:border-[#22C55E]"
              autoComplete="off"
            />
          </div>

          <div>
            <span className="block text-xs font-medium text-[#9FB0A6] mb-1.5">
              Squad Format
            </span>
            <div className="grid grid-cols-2 gap-2">
              {(['solo', 'duo'] as TeamMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setTeamMode(mode)}
                  className={`py-2.5 rounded-lg border text-xs font-mono uppercase font-semibold cursor-pointer transition-colors ${
                    teamMode === mode
                      ? 'bg-[#12261A] border-[#22C55E] text-[#86EFAC]'
                      : 'bg-[#050806] border-[#22C55E]/20 text-[#9FB0A6] hover:border-[#22C55E]/50'
                  }`}
                >
                  {mode === 'solo' ? 'Solo (1)' : 'Duo (2)'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="vault-team-name"
              className="block text-xs font-medium text-[#9FB0A6] mb-1.5"
            >
              Team Name
            </label>
            <input
              id="vault-team-name"
              type="text"
              value={teamName}
              maxLength={SCHEMA_LIMITS.teamNameMaxLength}
              onChange={(e) => setTeamName(e.target.value)}
              placeholder="e.g. ZeroDay Sentinels"
              className="w-full px-3.5 py-2.5 bg-[#050806] border border-[#22C55E]/25 rounded-lg text-sm text-[#F1F5F2] placeholder:text-[#52665A] focus:outline-none focus:border-[#22C55E]"
              autoComplete="off"
            />
          </div>

          <div>
            <label
              htmlFor="vault-member-name"
              className="block text-xs font-medium text-[#9FB0A6] mb-1.5"
            >
              Your Name
            </label>
            <input
              id="vault-member-name"
              type="text"
              value={memberName}
              maxLength={SCHEMA_LIMITS.memberNameMaxLength}
              onChange={(e) => setMemberName(e.target.value)}
              placeholder="e.g. Aarav"
              className="w-full px-3.5 py-2.5 bg-[#050806] border border-[#22C55E]/25 rounded-lg text-sm text-[#F1F5F2] placeholder:text-[#52665A] focus:outline-none focus:border-[#22C55E]"
              autoComplete="off"
            />
          </div>
        </div>

        {!showPinField ? (
          <button
            type="button"
            onClick={() => setShowPinField(true)}
            className="text-[11px] font-mono text-[#4ADE80] hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <KeyRound className="w-3 h-3" />
            Joining an existing squad? Enter Squad PIN
          </button>
        ) : (
          <div>
            <label
              htmlFor="vault-join-pin"
              className="block text-xs font-medium text-[#9FB0A6] mb-1.5"
            >
              4-Digit Squad PIN (required to join an existing squad)
            </label>
            <input
              id="vault-join-pin"
              type="text"
              inputMode="numeric"
              maxLength={4}
              value={joinPin}
              onChange={(e) => setJoinPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="4-digit PIN from squad creator"
              className="w-full px-3.5 py-2.5 bg-[#050806] border border-[#22C55E]/35 rounded-lg text-sm font-mono tracking-[0.35em] text-[#F1F5F2] placeholder:text-[#52665A] placeholder:tracking-normal focus:outline-none focus:border-[#22C55E]"
              autoComplete="off"
            />
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-red-950/50 border border-red-500/40 text-xs text-red-300">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full py-3 px-4 bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-60 text-[#050806] font-bold text-sm rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
        >
          <span>{submitting ? 'Entering Room...' : 'Enter Room'}</span>
          {!submitting && <ArrowRight className="w-4 h-4" />}
        </button>

        <p className="text-[11px] text-[#7D9186] text-center leading-relaxed pt-1">
          New squads receive a 4-digit PIN to share with teammates or use for reconnecting.
        </p>
      </form>
    </div>
  );
};
