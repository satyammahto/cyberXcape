import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Code2,
  FileQuestion,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Settings,
  Shield,
  Trophy,
  Users,
  ListOrdered,
} from 'lucide-react';
import type { BrandingConfigDoc } from '../types/cyberxcape';
import { type AdminApi, type AdminSnapshot, type PendingConfirmAction, PHASE_LABELS } from './admin/shared';
import { DashboardTab } from './admin/DashboardTab';
import { ParticipantsTab } from './admin/ParticipantsTab';
import { QuestionsTab } from './admin/QuestionsTab';
import { ProgramsTab } from './admin/ProgramsTab';
import { ResultsTab, WinnersTab } from './admin/ResultsTab';
import { SettingsTab } from './admin/SettingsTab';

interface AdminConsoleViewProps {
  onBackToPublic: () => void;
  onBrandingUpdated: (branding: BrandingConfigDoc) => void;
}

type AdminTab = 'dashboard' | 'participants' | 'questions' | 'programs' | 'results' | 'winners' | 'settings';

const NAV: Array<{ id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'participants', label: 'Participants', icon: Users },
  { id: 'questions', label: 'Stage 1 · Quiz', icon: FileQuestion },
  { id: 'programs', label: 'Stage 2 · Programs', icon: Code2 },
  { id: 'results', label: 'Results', icon: ListOrdered },
  { id: 'winners', label: 'Winners', icon: Trophy },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const EMPTY_SNAPSHOT: AdminSnapshot = {
  eventConfig: {
    phase: 'waiting',
    stage1DurationSec: 1800,
    stage2DurationSec: 2700,
    shuffleQuestions: true,
    shuffleOptions: true,
    shuffleChallenges: true,
    maxStrikes: 3,
  },
  branding: {},
  teams: [],
  results: [],
  verificationMap: {},
  questions: [],
  challenges: [],
  storage: 'file',
  serverNowMs: Date.now(),
  onlineByStage: { waiting: 0, stage1: 0, stage2: 0, total: 0 },
  dbStatus: { kind: 'file', pendingWrites: 0, lastError: null },
  multiInstanceConflict: { active: false, otherInstanceId: null, detectedAt: null },
};

export const AdminConsoleView: React.FC<AdminConsoleViewProps> = ({ onBackToPublic, onBrandingUpdated }) => {
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminId, setAdminId] = useState('ADMIN');
  const [password, setPassword] = useState('');
  const [authedId, setAuthedId] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const [tab, setTab] = useState<AdminTab>(() => {
    const saved = sessionStorage.getItem('arena-admin-tab') as AdminTab | null;
    return saved && NAV.some((n) => n.id === saved) ? saved : 'dashboard';
  });
  const [snap, setSnap] = useState<AdminSnapshot>(EMPTY_SNAPSHOT);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const toastTimer = useRef<number | null>(null);

  useEffect(() => {
    sessionStorage.setItem('arena-admin-tab', tab);
  }, [tab]);

  const brandingRef = useRef(onBrandingUpdated);
  brandingRef.current = onBrandingUpdated;

  const applySnapshot = useCallback((snapshot: Partial<AdminSnapshot>) => {
    setSnap((prev) => ({ ...prev, ...snapshot }));
    if (typeof snapshot.serverNowMs === 'number') setServerOffsetMs(snapshot.serverNowMs - Date.now());
    if (snapshot.branding) brandingRef.current(snapshot.branding);
  }, []);

  // Recover existing admin session from HttpOnly cookie
  useEffect(() => {
    let active = true;
    const checkSession = async () => {
      try {
        const res = await fetch('/api/admin/session');
        if (!res.ok) return;
        const data = await res.json();
        if (!active || !data.authenticated) return;
        setAuthedId(data.adminId || 'ADMIN');
        if (data.snapshot) applySnapshot(data.snapshot);
      } catch {
        // Not signed in
      }
    };
    void checkSession();
    return () => {
      active = false;
    };
  }, [applySnapshot]);

  // Admin live SSE stream with auto-reconnect
  useEffect(() => {
    if (!authedId) return;
    let closed = false;
    let es: EventSource | null = null;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (closed) return;
      es = new EventSource('/api/admin/stream', { withCredentials: true });
      es.onmessage = (ev) => {
        try {
          applySnapshot(JSON.parse(ev.data));
        } catch {
          // ignore malformed event
        }
      };
      es.onerror = () => {
        es?.close();
        if (!closed && reconnectTimer === null) {
          reconnectTimer = window.setTimeout(() => {
            reconnectTimer = null;
            connect();
          }, 2500);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      es?.close();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    };
  }, [adminToken, authedId, applySnapshot]);

  const api: AdminApi = useCallback(
    async (endpoint, options = {}) => {
      const headers: Record<string, string> = {};
      if (options.body !== undefined) headers['Content-Type'] = 'application/json';
      if (adminToken) headers.Authorization = `Bearer ${adminToken}`;
      const res = await fetch(endpoint, {
        method: options.method || (options.body !== undefined ? 'POST' : 'GET'),
        headers,
        credentials: 'same-origin',
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        setAuthedId(null);
        throw new Error('Session expired. Sign in again.');
      }
      if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status}).`);
      return data;
    },
    [adminToken]
  ) as AdminApi;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setSigningIn(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adminId: adminId.trim(), password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Authentication failed.');
      setAdminToken(data.token);
      setAuthedId(data.adminId);
      setPassword('');
      if (data.snapshot) applySnapshot(data.snapshot);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to authenticate.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await fetch('/api/admin/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAdminToken(null);
    setAuthedId(null);
  };

  const clearToastLater = () => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => {
      setActionMsg(null);
      setActionErr(null);
    }, 6000);
  };

  const notify = useCallback((msg: string) => {
    setActionErr(null);
    setActionMsg(msg);
    clearToastLater();
  }, []);

  const fail = useCallback((err: unknown) => {
    setActionMsg(null);
    setActionErr(err instanceof Error ? err.message : 'Action failed.');
    clearToastLater();
  }, []);

  if (!authedId) {
    return (
      <div className="min-h-screen bg-[#050806] text-[#F1F5F2] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#09110D] border border-[#22C55E]/30 rounded-xl p-7 space-y-6 shadow-[0_24px_64px_rgba(0,0,0,0.65)]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-[#0F2417] border border-[#22C55E]/35 flex items-center justify-center text-[#22C55E]">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#4ADE80]">
                  Organizer Gate
                </div>
                <h1 className="font-display text-2xl font-bold uppercase tracking-wide">
                  Admin Console Login
                </h1>
              </div>
            </div>
            <button
              type="button"
              onClick={onBackToPublic}
              className="text-xs text-[#9FB0A6] hover:text-[#F1F5F2] inline-flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Public
            </button>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label htmlFor="admin-id-input" className="block text-xs font-medium text-[#9FB0A6] mb-1.5">
                Admin ID
              </label>
              <input
                id="admin-id-input"
                type="text"
                value={adminId}
                onChange={(e) => setAdminId(e.target.value)}
                placeholder="ADMIN"
                className="w-full px-3.5 py-2.5 bg-[#050806] border border-[#22C55E]/25 rounded-lg text-sm font-mono text-[#F1F5F2] focus:outline-none focus:border-[#22C55E]"
                autoComplete="username"
              />
            </div>

            <div>
              <label
                htmlFor="admin-password-input"
                className="block text-xs font-medium text-[#9FB0A6] mb-1.5"
              >
                Admin Password
              </label>
              <input
                id="admin-password-input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter Admin Password"
                className="w-full px-3.5 py-2.5 bg-[#050806] border border-[#22C55E]/25 rounded-lg text-sm text-[#F1F5F2] focus:outline-none focus:border-[#22C55E]"
                autoComplete="current-password"
              />
            </div>

            {authError && (
              <div className="p-3 rounded-lg bg-red-950/50 border border-red-500/40 text-xs text-red-300">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={signingIn}
              className="w-full py-3 px-4 bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-60 text-[#050806] font-bold text-sm rounded-lg transition-colors cursor-pointer"
            >
              {signingIn ? 'Verifying Credentials...' : 'Unlock Admin Console'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const tabProps = { snap, api, adminToken, notify, fail, confirm: setConfirmAction, serverOffsetMs };

  return (
    <div className="min-h-screen bg-[#050806] text-[#F1F5F2] flex flex-col">
      {confirmAction && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-confirm-title"
          className="fixed inset-0 z-50 bg-[#050806]/85 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="max-w-md w-full bg-[#09110D] border border-[#22C55E]/35 rounded-xl p-6 space-y-4 shadow-[0_24px_64px_rgba(0,0,0,0.8)]">
            <h2 id="admin-confirm-title" className="font-display text-xl font-bold uppercase text-[#F1F5F2]">
              {confirmAction.title}
            </h2>
            <p className="text-xs sm:text-sm text-[#CBD5CE] leading-relaxed">
              {confirmAction.description}
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmAction(null)}
                className="px-4 py-2 rounded-lg border border-[#22C55E]/25 text-xs font-semibold text-[#9FB0A6] hover:text-[#F1F5F2] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={async () => {
                  setConfirmBusy(true);
                  try {
                    await confirmAction.onConfirm();
                    setConfirmAction(null);
                  } finally {
                    setConfirmBusy(false);
                  }
                }}
                className={`px-4 py-2 rounded-lg text-xs font-bold cursor-pointer ${
                  confirmAction.danger
                    ? 'bg-red-600 hover:bg-red-500 text-white'
                    : 'bg-[#22C55E] hover:bg-[#16A34A] text-[#050806]'
                }`}
              >
                {confirmBusy ? 'Applying...' : confirmAction.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
      <header className="border-b border-[#22C55E]/20 bg-[#09110D]/95 backdrop-blur-md sticky top-0 z-30">
        <div className="px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Shield className="w-5 h-5 text-[#22C55E] shrink-0" />
            <span className="font-display text-base sm:text-lg font-bold uppercase tracking-widest truncate">
              Tech Arena Admin
            </span>
            <span className="hidden sm:inline text-xs font-mono text-[#86EFAC] bg-[#0F2417] border border-[#22C55E]/35 px-2.5 py-0.5 rounded">
              {PHASE_LABELS[snap.eventConfig.phase]}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden md:inline text-xs font-mono text-[#9FB0A6]">ID: {authedId}</span>
            <button
              type="button"
              onClick={onBackToPublic}
              className="hidden sm:inline-block text-xs text-[#9FB0A6] hover:text-[#F1F5F2] px-3 py-1.5 rounded border border-[#22C55E]/20 cursor-pointer"
            >
              Participant view
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="text-xs text-red-300 hover:text-red-200 px-3 py-1.5 rounded border border-red-500/30 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 flex flex-col md:flex-row">
        <nav
          aria-label="Admin sections"
          className="md:w-56 shrink-0 border-b md:border-b-0 md:border-r border-[#22C55E]/15 bg-[#07100B] p-3 flex md:flex-col gap-1 overflow-x-auto"
        >
          {NAV.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            const badge =
              item.id === 'participants'
                ? snap.teams.length
                : item.id === 'questions'
                  ? snap.questions.filter((q) => q.isActive).length
                  : item.id === 'programs'
                    ? snap.challenges.filter((c) => c.isActive).length
                    : null;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setTab(item.id)}
                className={`px-3 py-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-2.5 whitespace-nowrap transition-colors cursor-pointer ${
                  active ? 'bg-[#22C55E] text-[#050806]' : 'text-[#9FB0A6] hover:text-[#F1F5F2] hover:bg-[#0F1E15]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="flex-1 text-left">{item.label}</span>
                {badge !== null && (
                  <span className={`font-mono text-[10px] ${active ? 'text-[#050806]' : 'text-[#6B7C72]'}`}>{badge}</span>
                )}
              </button>
            );
          })}
        </nav>

        <main className="flex-1 min-w-0 p-4 sm:p-6 space-y-4">
          {snap.multiInstanceConflict?.active && (
            <div
              role="alert"
              className="p-3.5 rounded-xl border border-red-500/60 bg-red-950/70 text-red-200 text-xs flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold uppercase tracking-wide text-red-100">
                  Two servers are running, data will conflict
                </div>
                <div className="text-red-200/90 mt-0.5">
                  Another active server instance{snap.multiInstanceConflict.otherInstanceId ? ` (${snap.multiInstanceConflict.otherInstanceId})` : ''} updated the runtime lock. Set Cloud Run max-instances to 1 so SSE and grading stay in a single process.
                </div>
              </div>
            </div>
          )}

          {snap.dbStatus?.lastError && (
            <div
              role="alert"
              className="p-3.5 rounded-xl border border-red-500/60 bg-red-950/60 text-red-200 text-xs flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold uppercase tracking-wide text-red-100">
                  Database sync error
                </div>
                <div className="text-red-200/90 mt-0.5">
                  {snap.dbStatus.lastError} ({snap.dbStatus.pendingWrites} pending writes)
                </div>
              </div>
            </div>
          )}

          {(actionMsg || actionErr) && (
            <div
              role="status"
              className={`p-3 rounded-lg border text-xs ${
                actionErr ? 'bg-red-950/50 border-red-500/40 text-red-300' : 'bg-[#0C1D13] border-[#22C55E]/35 text-[#86EFAC]'
              }`}
            >
              {actionErr || actionMsg}
            </div>
          )}

          {tab === 'dashboard' && <DashboardTab {...tabProps} />}
          {tab === 'participants' && <ParticipantsTab {...tabProps} />}
          {tab === 'questions' && <QuestionsTab {...tabProps} />}
          {tab === 'programs' && <ProgramsTab {...tabProps} />}
          {tab === 'results' && <ResultsTab {...tabProps} />}
          {tab === 'winners' && <WinnersTab {...tabProps} />}
          {tab === 'settings' && <SettingsTab {...tabProps} onBrandingUpdated={onBrandingUpdated} />}
        </main>
      </div>
    </div>
  );
};
