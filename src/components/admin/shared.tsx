import React from 'react';
import type {
  BrandingConfigDoc,
  ChallengeDoc,
  DbStatus,
  EventConfigDoc,
  McqQuestionDoc,
  MultiInstanceConflict,
  OnlineByStage,
  QualificationStatus,
  StageResultDoc,
  TeamDoc,
} from '../../types/cyberxcape';

export interface AdminSnapshot {
  eventConfig: EventConfigDoc;
  branding: BrandingConfigDoc;
  teams: TeamDoc[];
  results: StageResultDoc[];
  verificationMap: Record<string, boolean>;
  questions: McqQuestionDoc[];
  challenges: ChallengeDoc[];
  storage: 'file' | 'supabase';
  serverNowMs: number;
  onlineByStage?: OnlineByStage;
  dbStatus?: DbStatus;
  multiInstanceConflict?: MultiInstanceConflict;
}

export interface PendingConfirmAction {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
}

export type AdminApi = <T = Record<string, unknown>>(
  endpoint: string,
  options?: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown }
) => Promise<T>;

export interface AdminTabProps {
  snap: AdminSnapshot;
  api: AdminApi;
  adminToken?: string | null;
  notify: (msg: string) => void;
  fail: (err: unknown) => void;
  confirm: (action: PendingConfirmAction) => void;
  serverOffsetMs: number;
}

export const PHASE_LABELS: Record<EventConfigDoc['phase'], string> = {
  waiting: 'Waiting room',
  stage1: 'Stage 1 live · Quiz',
  stage1_ended: 'Stage 1 ended',
  stage2: 'Stage 2 live · Code Breaker',
  completed: 'Completed',
};

export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function strikeBadgeClasses(strikeCount: number, dq: boolean, maxStrikes = 3): string {
  if (dq || strikeCount >= maxStrikes) return 'bg-red-950/70 border-red-500/60 text-red-300';
  if (strikeCount > 0) return 'bg-amber-950/70 border-amber-500/60 text-amber-300';
  return 'bg-[#0C1D13] border-[#22C55E]/35 text-[#86EFAC]';
}

export function qualificationBadgeClasses(status: QualificationStatus): string {
  if (status === 'QUALIFIED') return 'bg-[#0F2417] border-[#22C55E]/50 text-[#4ADE80]';
  if (status === 'DISQUALIFIED') return 'bg-red-950/70 border-red-500/50 text-red-300';
  return 'bg-[#050806] border-[#22C55E]/20 text-[#9FB0A6]';
}

export function sanitizeCsvCell(raw: string): string {
  const str = String(raw ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function downloadText(filename: string, text: string, type = 'text/csv;charset=utf-8;') {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Live remaining time for a stage, using the server clock offset. */
export function useStageCountdown(
  startedAtMs: number | null | undefined,
  durationSec: number,
  active: boolean,
  serverOffsetMs: number
): number | null {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [active]);
  if (!active || typeof startedAtMs !== 'number') return null;
  return startedAtMs + durationSec * 1000 - (now + serverOffsetMs);
}

// ---------- small UI building blocks ----------

export const inputCls =
  'w-full px-3 py-2 bg-[#050806] border border-[#22C55E]/25 rounded-lg text-sm text-[#F1F5F2] focus:outline-none focus:border-[#22C55E] placeholder:text-[#5B6B61]';
export const monoInputCls = `${inputCls} font-mono`;
export const btnPrimary =
  'px-4 py-2 bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-50 text-[#050806] font-bold text-xs rounded-lg cursor-pointer inline-flex items-center gap-1.5';
export const btnGhost =
  'px-3 py-2 rounded-lg border border-[#22C55E]/25 bg-[#050806] hover:border-[#22C55E] text-xs font-semibold text-[#9FB0A6] hover:text-[#F1F5F2] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer';
export const btnDanger =
  'px-3 py-2 rounded-lg border border-red-500/35 bg-[#050806] hover:bg-red-950/40 text-xs font-semibold text-red-300 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer';

export const Panel: React.FC<{
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  padded?: boolean;
}> = ({ title, subtitle, actions, children, className = '', padded = true }) => (
  <section className={`bg-[#09110D] border border-[#22C55E]/25 rounded-xl overflow-hidden ${className}`}>
    {(title || actions) && (
      <div className="px-5 py-4 border-b border-[#22C55E]/15 flex flex-wrap items-center justify-between gap-3">
        <div>
          {title && <h2 className="font-display text-lg font-bold uppercase tracking-wide">{title}</h2>}
          {subtitle && <p className="text-xs text-[#9FB0A6] mt-0.5">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    )}
    <div className={padded ? 'p-5' : ''}>{children}</div>
  </section>
);

export const Field: React.FC<{ label: string; hint?: string; htmlFor?: string; children: React.ReactNode }> = ({
  label,
  hint,
  htmlFor,
  children,
}) => (
  <div>
    <label htmlFor={htmlFor} className="block text-xs font-medium text-[#9FB0A6] mb-1.5">
      {label}
    </label>
    {children}
    {hint && <p className="text-[11px] text-[#6B7C72] mt-1">{hint}</p>}
  </div>
);

export const StatCard: React.FC<{ label: string; value: React.ReactNode; tone?: 'green' | 'amber' | 'red' | 'plain' }> = ({
  label,
  value,
  tone = 'plain',
}) => {
  const toneCls =
    tone === 'green'
      ? 'text-[#4ADE80]'
      : tone === 'amber'
        ? 'text-amber-300'
        : tone === 'red'
          ? 'text-red-300'
          : 'text-[#F1F5F2]';
  return (
    <div className="bg-[#09110D] border border-[#22C55E]/20 rounded-xl p-4">
      <div className="text-[11px] font-mono uppercase tracking-wider text-[#9FB0A6]">{label}</div>
      <div className={`mt-1.5 font-display text-2xl font-bold ${toneCls}`}>{value}</div>
    </div>
  );
};

export const Badge: React.FC<{ className: string; children: React.ReactNode }> = ({ className, children }) => (
  <span className={`inline-block px-2 py-0.5 rounded border font-mono text-[11px] font-semibold ${className}`}>
    {children}
  </span>
);

export const EmptyState: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="p-8 text-center text-sm text-[#9FB0A6]">{children}</div>
);
