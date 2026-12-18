import React, { useState } from 'react';
import { Lock, ArrowRight } from 'lucide-react';
import { SCHEMA_LIMITS } from '../types/cyberxcape';

interface DirectAccessPanelProps {
  onEnterArena: (payload: {
    accessCode: string;
    teamName: string;
  }) => Promise<void>;
}

export const DirectAccessPanel: React.FC<DirectAccessPanelProps> = ({ onEnterArena }) => {
  const [accessCode, setAccessCode] = useState('');
  const [teamName, setTeamName] = useState('');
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
      });
    } catch (err) {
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
            placeholder="Ask organizer for Access Code"
            className="w-full px-3.5 py-2.5 bg-[#050806] border border-[#22C55E]/25 rounded-lg text-sm font-mono uppercase tracking-widest text-[#F1F5F2] placeholder:text-[#52665A] placeholder:tracking-wider focus:outline-none focus:border-[#22C55E]"
            autoComplete="off"
          />
        </div>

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
          Once inside, your session locks to the competition room until the round finishes.
        </p>
      </form>
    </div>
  );
};
