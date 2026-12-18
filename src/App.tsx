import { useCallback, useEffect, useRef, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingView } from './components/LandingView';
import { WaitingRoomView } from './components/WaitingRoomView';
import { VaultTransitionOverlay } from './components/VaultTransitionOverlay';
import { Stage1Terminal } from './components/Stage1Terminal';
import { AdminConsoleView } from './components/AdminConsoleView';
import type {
  BrandingConfigDoc,
  EventConfigDoc,
  EventPhase,
  TeamDoc,
  TeamMode,
} from './types/cyberxcape';

type AppRoute = 'landing' | 'waiting' | 'stage1' | 'stage2' | 'admin';

export interface EnterArenaPayload {
  accessCode: string;
  teamName: string;
  memberName?: string;
  teamMode?: TeamMode;
  joinPin?: string;
}

export class EnterArenaError extends Error {
  readonly needsPin?: boolean;
  constructor(message: string, needsPin?: boolean) {
    super(message);
    this.needsPin = needsPin;
  }
}

function computeTargetRoute(team: TeamDoc | null, eventConfig: EventConfigDoc): AppRoute {
  const maxStrikes = eventConfig.maxStrikes ?? 3;
  if (!team) return 'landing';
  if (!team.accessGranted) return 'waiting';
  if (team.qualificationStatus === 'DISQUALIFIED' || team.strikeCount >= maxStrikes) {
    return 'waiting';
  }
  if (eventConfig.phase === 'waiting') return 'waiting';
  if (eventConfig.phase === 'stage1') {
    return team.stage1SubmittedAtMs ? 'waiting' : 'stage1';
  }
  if (eventConfig.phase === 'stage1_ended') return 'waiting';
  if (eventConfig.phase === 'stage2') {
    return team.qualificationStatus === 'QUALIFIED' && !team.stage2SubmittedAtMs
      ? 'stage2'
      : 'waiting';
  }
  return 'waiting';
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() =>
    window.location.hash === '#admin' ? 'admin' : 'landing'
  );
  const [participantToken, setParticipantToken] = useState<string | null>(null);
  const [team, setTeam] = useState<TeamDoc | null>(null);
  const [eventConfig, setEventConfig] = useState<EventConfigDoc>({
    phase: 'waiting',
    stage1DurationSec: 1800,
    stage2DurationSec: 2700,
  });
  const [branding, setBranding] = useState<BrandingConfigDoc>({});
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [transitionStage, setTransitionStage] = useState<1 | 2 | null>(null);
  const [pendingRoute, setPendingRoute] = useState<AppRoute | null>(null);
  const [createdPinNotice, setCreatedPinNotice] = useState<string | null>(null);
  const routeRef = useRef<AppRoute>(route);
  routeRef.current = route;

  // Hash navigation support (#admin)
  useEffect(() => {
    const onHashChange = () => {
      if (window.location.hash === '#admin') {
        setRoute('admin');
      } else if (routeRef.current === 'admin') {
        setRoute(computeTargetRoute(team, eventConfig));
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [eventConfig, team]);

  // Initial branding + phase + server clock offset + HttpOnly session recovery
  useEffect(() => {
    let active = true;
    const initApp = async () => {
      try {
        const [timeRes, brandRes] = await Promise.all([fetch('/api/time'), fetch('/api/branding')]);
        if (timeRes.ok) {
          const td = await timeRes.json();
          if (active && typeof td.serverNowMs === 'number') {
            setServerOffsetMs(td.serverNowMs - Date.now());
          }
        }
        if (brandRes.ok) {
          const bd = await brandRes.json();
          if (active) {
            if (bd.branding) setBranding(bd.branding);
            if (bd.phase) {
              setEventConfig((prev) => ({ ...prev, phase: bd.phase as EventPhase }));
            }
          }
        }

        if (window.location.hash !== '#admin') {
          const sessRes = await fetch('/api/participant/session');
          if (sessRes.ok) {
            const data = await sessRes.json();
            if (!active || !data.authenticated) return;
            if (typeof data.serverNowMs === 'number') {
              setServerOffsetMs(data.serverNowMs - Date.now());
            }
            if (data.branding) setBranding(data.branding);
            if (data.eventConfig) setEventConfig(data.eventConfig);
            if (data.team) {
              setTeam(data.team);
              const next = computeTargetRoute(data.team, data.eventConfig);
              setRoute(next);
            }
          }
        }
      } catch {
        // ignore startup network error
      }
    };
    void initApp();
    return () => {
      active = false;
    };
  }, []);

  // Live participant SSE stream (uses HttpOnly cookie or in-memory Bearer token)
  useEffect(() => {
    if (!team) return;
    let closed = false;
    let es: EventSource | null = null;
    let retryTimer: number | null = null;

    const connect = () => {
      if (closed) return;
      es = new EventSource('/api/participant/stream', { withCredentials: true });
      es.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.removed) {
            // Squad was removed or the event was wiped by the admin: back to the entry screen.
            closed = true;
            es?.close();
            setTeam(null);
            setParticipantToken(null);
            setRoute('landing');
            return;
          }
          if (typeof data.serverNowMs === 'number') {
            setServerOffsetMs(data.serverNowMs - Date.now());
          }
          if (data.eventConfig) setEventConfig(data.eventConfig);
          if (data.branding) setBranding(data.branding);
          if (data.team) setTeam(data.team);
        } catch {
          // ignore malformed SSE event
        }
      };
      es.onerror = () => {
        es?.close();
        if (!closed && retryTimer === null) {
          retryTimer = window.setTimeout(() => {
            retryTimer = null;
            connect();
          }, 2500);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      es?.close();
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [participantToken, Boolean(team)]);

  // Strict Admin-gated route synchronization + VaultTransitionOverlay on stage entry
  useEffect(() => {
    if (route === 'admin' || transitionStage !== null) return;
    const target = computeTargetRoute(team, eventConfig);
    if (target === route) return;

    if ((target === 'stage1' || target === 'stage2') && route === 'waiting') {
      setTransitionStage(target === 'stage1' ? 1 : 2);
      setPendingRoute(target);
      return;
    }

    setRoute(target);
  }, [eventConfig, route, team, transitionStage]);

  const handleEnterArena = useCallback(
    async (payload: EnterArenaPayload) => {
      const res = await fetch('/api/participant/enter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new EnterArenaError(data.error || 'Vault entry rejected.', Boolean(data.needsPin));
      }
      if (typeof data.serverNowMs === 'number') {
        setServerOffsetMs(data.serverNowMs - Date.now());
      }
      if (data.branding) setBranding(data.branding);
      setEventConfig(data.eventConfig);
      setTeam(data.team);
      setParticipantToken(data.token);
      setCreatedPinNotice(data.created && data.joinPin ? String(data.joinPin) : null);

      const target = computeTargetRoute(data.team, data.eventConfig);
      if (target === 'stage1' || target === 'stage2') {
        setTransitionStage(target === 'stage1' ? 1 : 2);
        setPendingRoute(target);
        setRoute('waiting');
      } else {
        setRoute(target);
      }
    },
    []
  );

  const handleStageSubmitted = useCallback((updatedTeam: TeamDoc) => {
    setTeam(updatedTeam);
    setRoute('waiting');
  }, []);

  const handleTransitionComplete = useCallback(() => {
    setTransitionStage(null);
    if (pendingRoute) {
      setRoute(pendingRoute);
      setPendingRoute(null);
    }
  }, [pendingRoute]);

  const handleOpenAdmin = useCallback(() => {
    window.location.hash = '#admin';
    setRoute('admin');
  }, []);

  const handleBackToPublic = useCallback(() => {
    if (window.location.hash === '#admin') {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    setRoute(computeTargetRoute(team, eventConfig));
  }, [eventConfig, team]);

  return (
    <ErrorBoundary>
      <VaultTransitionOverlay
        active={transitionStage !== null}
        stageNumber={transitionStage || 1}
        durationMin={Math.round(
          ((transitionStage === 2 ? eventConfig.stage2DurationSec : eventConfig.stage1DurationSec) || 0) / 60
        )}
        onComplete={handleTransitionComplete}
      />

      {route === 'admin' && (
        <AdminConsoleView onBackToPublic={handleBackToPublic} onBrandingUpdated={setBranding} />
      )}

      {route === 'landing' && (
        <LandingView
          onEnterArena={handleEnterArena}
          onOpenAdmin={handleOpenAdmin}
          phase={eventConfig.phase}
          collegeLogoUrl={branding.collegeLogoUrl}
          spcaLogoUrl={branding.spcaLogoUrl}
        />
      )}

      {route === 'waiting' && team && (
        <WaitingRoomView
          team={team}
          phase={eventConfig.phase}
          maxStrikes={eventConfig.maxStrikes ?? 3}
          createdPin={createdPinNotice}
          onDismissCreatedPin={() => setCreatedPinNotice(null)}
          collegeLogoUrl={branding.collegeLogoUrl}
          spcaLogoUrl={branding.spcaLogoUrl}
        />
      )}

      {route === 'stage1' && team && (
        <Stage1Terminal
          key="stage1"
          stage={1}
          participantToken={participantToken || ''}
          team={team}
          eventConfig={eventConfig}
          serverOffsetMs={serverOffsetMs}
          onTeamUpdated={setTeam}
          onStageSubmitted={handleStageSubmitted}
        />
      )}

      {route === 'stage2' && team && (
        <Stage1Terminal
          key="stage2"
          stage={2}
          participantToken={participantToken || ''}
          team={team}
          eventConfig={eventConfig}
          serverOffsetMs={serverOffsetMs}
          onTeamUpdated={setTeam}
          onStageSubmitted={handleStageSubmitted}
        />
      )}
    </ErrorBoundary>
  );
}
