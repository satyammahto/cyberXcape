import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import {
  type BrandingConfigDoc,
  type ChallengeDoc,
  type ChallengeTestCase,
  type EventConfigDoc,
  type McqQuestionDoc,
  type TeamDetail,
  type EventPhase,
  type QualificationStatus,
  SCHEMA_LIMITS,
  type StageResultDoc,
  type TeamDoc,
  type TeamMode,
} from '../src/types/cyberxcape.ts';
import {
  DEFAULT_STAGE1_QUESTIONS,
  DEFAULT_STAGE2_CHALLENGES,
  activeChallenges,
  activeQuestions,
  getSanitizedStage1Questions,
  getSanitizedStage2Challenges,
  shuffleForTeam,
} from './challenges.ts';
import { type PersistedState, type StateStore, FileStore, SupabaseStore, createStoreFromEnv } from './store.ts';
import {
  type AdminTokenPayload,
  type ParticipantTokenPayload,
  applyAntiCheatStrike,
  buildStageResultRecord,
  countStage2Cases,
  createSlidingWindowRateLimiter,
  evaluateTeamStage1Qualification,
  gradeStage1,
  gradeStage2,
  isStageDeadlineExceeded,
  runJsChallengeTests,
  signHmacToken,
  signStageScore,
  sortLeaderboard,
  validateStage1Answers,
  validateStage2CodeMap,
  verifyHmacToken,
  verifyStageScore,
} from './engine.ts';

export interface CyberxcapeAppOptions {
  adminId?: string;
  adminPassword?: string;
  hmacSecret?: string;
  stateFile?: string;
  /** Override the persistence layer (defaults to Supabase if env is set, else the state file). */
  store?: StateStore;
}

const cloneQuestions = (qs: McqQuestionDoc[]) => qs.map((q) => ({ ...q, options: [...q.options] }));
const cloneChallenges = (cs: ChallengeDoc[]) =>
  cs.map((c) => ({ ...c, cases: c.cases.map((tc) => ({ ...tc })) }));

const DEFAULT_ACCESS_CODE = 'CYBER26';
const DEFAULT_STAGE1_CUTOFF = 100;
const PARTICIPANT_COOKIE = 'cyberxcape_participant';
const ADMIN_COOKIE = 'cyberxcape_admin';

function createDefaultState(): PersistedState {
  const nowIso = new Date().toISOString();
  return {
    eventConfig: {
      phase: 'waiting',
      stage1DurationSec: 1800,
      stage2DurationSec: 2700,
      stage1CutoffScore: DEFAULT_STAGE1_CUTOFF,
      accessCode: DEFAULT_ACCESS_CODE,
      stage1StartedAtMs: null,
      stage2StartedAtMs: null,
      maxTeams: 0,
      shuffleQuestions: false,
      stage1SpeedBonus: 150,
      stage2SpeedBonus: 200,
      updatedAt: nowIso,
    },
    branding: {
      collegeLogoUrl: null,
      spcaLogoUrl: null,
      updatedAt: nowIso,
    },
    teams: {},
    results: {},
    questions: cloneQuestions(DEFAULT_STAGE1_QUESTIONS),
    challenges: cloneChallenges(DEFAULT_STAGE2_CHALLENGES),
  };
}

function hydrateTeamDefaults(raw: Partial<TeamDoc>): TeamDoc {
  return {
    teamCode: String(raw.teamCode || ''),
    teamName: String(raw.teamName || ''),
    teamMode: raw.teamMode === 'duo' ? 'duo' : 'solo',
    memberNames: Array.isArray(raw.memberNames) ? raw.memberNames : [],
    accessGranted: Boolean(raw.accessGranted ?? true),
    qualificationStatus: raw.qualificationStatus || 'PENDING',
    disqualificationReason: raw.disqualificationReason ?? null,
    strikeCount: typeof raw.strikeCount === 'number' ? raw.strikeCount : 0,
    violations: Array.isArray(raw.violations) ? raw.violations : [],
    stage1StartedAtMs: raw.stage1StartedAtMs ?? null,
    stage2StartedAtMs: raw.stage2StartedAtMs ?? null,
    stage1SubmittedAtMs: raw.stage1SubmittedAtMs ?? null,
    stage2SubmittedAtMs: raw.stage2SubmittedAtMs ?? null,
    stage1Score: raw.stage1Score ?? null,
    stage2Score: raw.stage2Score ?? null,
    stage1Draft: raw.stage1Draft || {},
    stage2Draft: raw.stage2Draft || {},
    createdAt: raw.createdAt || new Date().toISOString(),
  };
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const map: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        map[key] = decodeURIComponent(val);
      } catch {
        map[key] = val;
      }
    }
  }
  return map;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return proto.split(',')[0]?.trim() === 'https';
}

function appendAuthCookie(
  req: Request,
  res: Response,
  name: string,
  value: string,
  maxAgeSec: number
): void {
  const securityFlags = isHttpsRequest(req)
    ? 'HttpOnly; Secure; SameSite=None; Partitioned'
    : 'HttpOnly; SameSite=Lax';
  const cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSec}; ${securityFlags}`;
  res.append('Set-Cookie', cookie);
}

function clearAuthCookie(req: Request, res: Response, name: string): void {
  const securityFlags = isHttpsRequest(req)
    ? 'HttpOnly; Secure; SameSite=None; Partitioned'
    : 'HttpOnly; SameSite=Lax';
  const cookie = `${name}=; Path=/; Max-Age=0; ${securityFlags}`;
  res.append('Set-Cookie', cookie);
}

function extractToken(req: Request, cookieName: string): string {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    const bearer = auth.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookies = parseCookies(req);
  return cookies[cookieName] || '';
}

function normalizeTeamName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function createCyberxcapeApp(options: CyberxcapeAppOptions = {}): {
  app: Express;
  /** Resolves once saved state has been loaded from the store. */
  ready: Promise<void>;
  store: StateStore;
} {
  const STATE_FILE = options.stateFile
    ? path.resolve(options.stateFile)
    : path.resolve(process.cwd(), '.cyberxcape-state.json');
  const ADMIN_ID = (options.adminId ?? process.env.ADMIN_ID ?? 'ADMIN').trim();
  const isProduction = process.env.NODE_ENV === 'production';
  const envAdminPassword = options.adminPassword ?? process.env.ADMIN_PASSWORD;
  // In production there is no default password: admin login stays locked until ADMIN_PASSWORD is set.
  const ADMIN_PASSWORD =
    envAdminPassword && envAdminPassword !== 'MY_ADMIN_PASSWORD'
      ? envAdminPassword
      : isProduction
        ? ''
        : 'cyberxcape2026';
  if (!ADMIN_PASSWORD) {
    console.error('[security] ADMIN_PASSWORD is not set. Admin login is disabled until you set it.');
  }
  if (!options.hmacSecret && !process.env.CYBERXCAPE_HMAC_SECRET && isProduction) {
    console.warn(
      '[security] CYBERXCAPE_HMAC_SECRET is not set. Sessions will reset and saved score proofs will show as Unverified after every restart.'
    );
  }
  const HMAC_SECRET =
    options.hmacSecret ??
    process.env.CYBERXCAPE_HMAC_SECRET ??
    crypto.randomBytes(32).toString('hex');

  const store: StateStore =
    options.store ?? (options.stateFile ? new FileStore(STATE_FILE) : createStoreFromEnv(STATE_FILE));

  const hydrate = (parsed: Partial<PersistedState> | null): PersistedState => {
    const def = createDefaultState();
    if (!parsed) return def;
    const teams: Record<string, TeamDoc> = {};
    if (parsed.teams && typeof parsed.teams === 'object') {
      for (const [code, t] of Object.entries(parsed.teams)) {
        teams[code] = hydrateTeamDefaults(t);
      }
    }
    return {
      eventConfig: { ...def.eventConfig, ...(parsed.eventConfig || {}) },
      branding: { ...def.branding, ...(parsed.branding || {}) },
      teams,
      results: parsed.results && typeof parsed.results === 'object' ? parsed.results : {},
      questions:
        Array.isArray(parsed.questions) && parsed.questions.length > 0
          ? parsed.questions.map((q) => ({ ...q, negativePoints: q.negativePoints ?? 0, explanation: q.explanation ?? '', isActive: q.isActive ?? true }))
          : def.questions,
      challenges:
        Array.isArray(parsed.challenges) && parsed.challenges.length > 0
          ? parsed.challenges.map((c) => ({ ...c, referenceSolution: c.referenceSolution ?? '', isActive: c.isActive ?? true }))
          : def.challenges,
    };
  };

  // File store loads synchronously (tests and local dev); Supabase loads async before `ready`.
  const state: PersistedState = hydrate(store.loadSync ? store.loadSync() : null);
  let isReady = store.kind === 'file';

  const ready: Promise<void> = isReady
    ? Promise.resolve()
    : store.load().then((loaded) => {
        const next = hydrate(loaded);
        Object.assign(state, next);
        if (store instanceof SupabaseStore) {
          // First write upserts everything (seeds default questions/programs on first boot);
          // after that only changed rows are written.
          store.save(state, { immediate: true });
        }
        isReady = true;
      });

  /** Write-through after an important change (stage transitions, submits, admin edits). */
  const persistState = (): void => {
    store.save(state, { immediate: true });
  };

  /** Debounced write for high-frequency changes (answer / code drafts). */
  const schedulePersistState = (): void => {
    store.save(state);
  };

  const generateTeamCode = (): string => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i += 1) {
      code += chars[crypto.randomInt(0, chars.length)];
    }
    return state.teams[code] ? generateTeamCode() : code;
  };

  const computeVerificationMap = (): Record<string, boolean> => {
    const map: Record<string, boolean> = {};
    for (const res of Object.values(state.results)) {
      const s1Valid = verifyStageScore(
        1,
        res.teamCode,
        res.stage1Score,
        res.stage1ElapsedMs,
        res.stage1Proof,
        HMAC_SECRET
      );
      const s2Valid =
        res.stage2SubmittedAtMs === null
          ? true
          : verifyStageScore(
              2,
              res.teamCode,
              res.stage2Score,
              res.stage2ElapsedMs,
              res.stage2Proof,
              HMAC_SECRET
            );
      map[res.teamCode] = s1Valid && s2Valid;
    }
    return map;
  };

  interface SseClient {
    res: Response;
    teamCode?: string;
  }

  const participantStreams = new Set<SseClient>();
  const adminStreams = new Set<Response>();

  const writeSse = (res: Response, payload: unknown): void => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  const sanitizeEventConfigForParticipant = () => ({
    phase: state.eventConfig.phase,
    stage1DurationSec: state.eventConfig.stage1DurationSec,
    stage2DurationSec: state.eventConfig.stage2DurationSec,
    stage1StartedAtMs: state.eventConfig.stage1StartedAtMs,
    stage2StartedAtMs: state.eventConfig.stage2StartedAtMs,
    updatedAt: state.eventConfig.updatedAt,
  });

  const broadcastTeamState = (teamCode: string): void => {
    const team = state.teams[teamCode];
    if (!team) return;
    const eventConfig = sanitizeEventConfigForParticipant();
    for (const client of participantStreams) {
      if (client.teamCode !== teamCode) continue;
      writeSse(client.res, {
        eventConfig,
        branding: state.branding,
        team,
        serverNowMs: Date.now(),
      });
    }
  };

  const broadcastParticipantState = (): void => {
    const eventConfig = sanitizeEventConfigForParticipant();
    for (const client of participantStreams) {
      if (!client.teamCode) continue;
      const team = state.teams[client.teamCode] || null;
      writeSse(client.res, {
        eventConfig,
        branding: state.branding,
        team,
        serverNowMs: Date.now(),
      });
    }
  };

  const buildAdminSnapshot = () => ({
    eventConfig: state.eventConfig,
    branding: state.branding,
    teams: Object.values(state.teams).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    results: sortLeaderboard(Object.values(state.results)),
    verificationMap: computeVerificationMap(),
    questions: [...state.questions].sort((a, b) => a.position - b.position),
    challenges: [...state.challenges].sort((a, b) => a.position - b.position),
    storage: store.kind,
    serverNowMs: Date.now(),
  });

  const broadcastAdminState = (): void => {
    const snapshot = buildAdminSnapshot();
    for (const res of adminStreams) {
      writeSse(res, snapshot);
    }
  };

  const broadcastAll = (): void => {
    broadcastParticipantState();
    broadcastAdminState();
  };

  const requireParticipant = (
    req: Request,
    res: Response
  ): { payload: ParticipantTokenPayload; team: TeamDoc } | null => {
    const token = extractToken(req, PARTICIPANT_COOKIE);
    const payload = verifyHmacToken<ParticipantTokenPayload>(token, HMAC_SECRET, 'participant');
    if (!payload) {
      res.status(401).json({ error: 'Invalid or expired participant session token.' });
      return null;
    }
    const team = state.teams[payload.teamCode];
    if (!team) {
      res.status(401).json({ error: 'Team session not found.' });
      return null;
    }
    return { payload, team };
  };

  const requireAdmin = (req: Request, res: Response): AdminTokenPayload | null => {
    const token = extractToken(req, ADMIN_COOKIE);
    const payload = verifyHmacToken<AdminTokenPayload>(token, HMAC_SECRET, 'admin');
    if (!payload) {
      res.status(401).json({ error: 'Invalid or expired admin session.' });
      return null;
    }
    return payload;
  };

  const sealStage1ForTeam = (
    team: TeamDoc,
    answers: Record<string, number>,
    nowMs: number
  ): void => {
    if (team.stage1SubmittedAtMs) return;
    const startMs = team.stage1StartedAtMs || state.eventConfig.stage1StartedAtMs || nowMs;
    const elapsedMs = Math.max(0, nowMs - startMs);
    const { score, correctCount } = gradeStage1(
      answers,
      elapsedMs,
      state.eventConfig.stage1DurationSec,
      state.questions,
      state.eventConfig.stage1SpeedBonus ?? 150
    );
    const proof = signStageScore(1, team.teamCode, score, elapsedMs, HMAC_SECRET);

    team.stage1Draft = answers;
    team.stage1SubmittedAtMs = nowMs;
    team.stage1Score = score;

    state.results[team.teamCode] = buildStageResultRecord(
      team,
      {
        score,
        correctCount,
        elapsedMs,
        submittedAtMs: nowMs,
        proof,
      },
      undefined,
      countStage2Cases(state.challenges)
    );
  };

  // Squads whose Stage 2 grading is running (grading is async: code runs in a sandbox process).
  const stage2Grading = new Set<string>();

  const sealStage2ForTeam = async (
    team: TeamDoc,
    codeMap: Record<string, string>,
    nowMs: number
  ): Promise<void> => {
    if (!team.stage1SubmittedAtMs || team.stage2SubmittedAtMs) return;
    if (stage2Grading.has(team.teamCode)) return;
    stage2Grading.add(team.teamCode);
    const startMs = team.stage2StartedAtMs || state.eventConfig.stage2StartedAtMs || nowMs;
    const elapsedMs = Math.max(0, nowMs - startMs);
    let graded: Awaited<ReturnType<typeof gradeStage2>>;
    try {
      graded = await gradeStage2(
        codeMap,
        elapsedMs,
        state.eventConfig.stage2DurationSec,
        state.challenges,
        state.eventConfig.stage2SpeedBonus ?? 200
      );
    } finally {
      stage2Grading.delete(team.teamCode);
    }
    if (team.stage2SubmittedAtMs) return;
    const proof = signStageScore(2, team.teamCode, graded.score, elapsedMs, HMAC_SECRET);

    team.stage2Draft = codeMap;
    team.stage2SubmittedAtMs = nowMs;
    team.stage2Score = graded.score;

    const existing = state.results[team.teamCode];
    const s1Elapsed = existing?.stage1ElapsedMs ?? 0;
    const s1Correct = existing?.stage1CorrectCount ?? 0;
    const s1Submitted = existing?.stage1SubmittedAtMs ?? team.stage1SubmittedAtMs;
    const s1Score = team.stage1Score ?? existing?.stage1Score ?? 0;
    const s1Proof =
      existing?.stage1Proof || signStageScore(1, team.teamCode, s1Score, s1Elapsed, HMAC_SECRET);

    state.results[team.teamCode] = buildStageResultRecord(
      team,
      {
        score: s1Score,
        correctCount: s1Correct,
        elapsedMs: s1Elapsed,
        submittedAtMs: s1Submitted,
        proof: s1Proof,
      },
      {
        score: graded.score,
        passedCount: graded.passedCount,
        totalCases: graded.totalCases,
        elapsedMs,
        submittedAtMs: nowMs,
        proof,
      },
      countStage2Cases(state.challenges)
    );
  };

  const assertStage1Allowed = (team: TeamDoc, res: Response): boolean => {
    if (state.eventConfig.phase !== 'stage1') {
      res.status(403).json({ error: 'Stage 1 has not been started by the Admin or has ended.' });
      return false;
    }
    if (!team.accessGranted) {
      res.status(403).json({ error: 'Squad admission is paused by the Admin.' });
      return false;
    }
    if (team.strikeCount >= SCHEMA_LIMITS.maxStrikes || team.qualificationStatus === 'DISQUALIFIED') {
      res.status(403).json({
        error: team.disqualificationReason || 'Disqualified: Anti-cheat limit reached (3 strikes).',
      });
      return false;
    }
    const startedAtMs = team.stage1StartedAtMs ?? state.eventConfig.stage1StartedAtMs;
    if (isStageDeadlineExceeded(startedAtMs, state.eventConfig.stage1DurationSec, Date.now())) {
      res.status(403).json({ error: 'Stage 1 time limit has expired.' });
      return false;
    }
    return true;
  };

  const assertStage2Allowed = (team: TeamDoc, res: Response): boolean => {
    if (state.eventConfig.phase !== 'stage2') {
      res.status(403).json({ error: 'Stage 2 has not been started by the Admin or has ended.' });
      return false;
    }
    if (!team.accessGranted) {
      res.status(403).json({ error: 'Squad admission is paused by the Admin.' });
      return false;
    }
    if (team.strikeCount >= SCHEMA_LIMITS.maxStrikes || team.qualificationStatus === 'DISQUALIFIED') {
      res.status(403).json({
        error: team.disqualificationReason || 'Disqualified from competition.',
      });
      return false;
    }
    if (team.qualificationStatus !== 'QUALIFIED') {
      res.status(403).json({ error: 'Only Stage 1 QUALIFIED squads may access Stage 2.' });
      return false;
    }
    const startedAtMs = team.stage2StartedAtMs ?? state.eventConfig.stage2StartedAtMs;
    if (isStageDeadlineExceeded(startedAtMs, state.eventConfig.stage2DurationSec, Date.now())) {
      res.status(403).json({ error: 'Stage 2 time limit has expired.' });
      return false;
    }
    return true;
  };

  const loginRateLimiter = createSlidingWindowRateLimiter({ maxAttempts: 10, windowMs: 60_000 });
  const enterRateLimiter = createSlidingWindowRateLimiter({ maxAttempts: 20, windowMs: 60_000 });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(
    helmet({
      contentSecurityPolicy: false,
      frameguard: false,
      crossOriginResourcePolicy: false,
    })
  );
  app.use(express.json({ limit: '256kb' }));

  // Hold API calls until the database has loaded.
  app.use('/api', (_req, res, next) => {
    if (isReady) {
      next();
      return;
    }
    res.status(503).json({ error: 'Server is starting up. Try again in a moment.' });
  });

  app.get('/api/time', (_req, res) => {
    res.json({ serverNowMs: Date.now() });
  });

  app.get('/api/branding', (_req, res) => {
    res.json({
      branding: state.branding,
      phase: state.eventConfig.phase,
    });
  });

  app.post('/api/participant/enter', (req, res) => {
    const rate = enterRateLimiter.check(req.ip || 'unknown');
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        error: `Too many room entry attempts. Try again in ${rate.retryAfterSec}s.`,
      });
      return;
    }
    const body = (req.body || {}) as {
      accessCode?: string;
      teamName?: string;
      memberName?: string;
      teamMode?: TeamMode;
    };

    const accessCode = String(body.accessCode || '').trim().toUpperCase();
    const teamName = String(body.teamName || '').trim().replace(/\s+/g, ' ');
    const memberName = String(body.memberName || '').trim().replace(/\s+/g, ' ');
    const requestedMode: TeamMode = body.teamMode === 'duo' ? 'duo' : 'solo';

    if (
      !accessCode ||
      accessCode !== (state.eventConfig.accessCode || DEFAULT_ACCESS_CODE).toUpperCase()
    ) {
      res.status(403).json({ error: 'Invalid vault Access Code. Check with the organizer desk.' });
      return;
    }
    if (!teamName || teamName.length > SCHEMA_LIMITS.teamNameMaxLength) {
      res.status(400).json({ error: 'Enter a valid Team Name (max 40 characters).' });
      return;
    }
    if (memberName.length > SCHEMA_LIMITS.memberNameMaxLength) {
      res.status(400).json({ error: 'Member Name exceeds 40 characters.' });
      return;
    }

    const normalizedTarget = normalizeTeamName(teamName);
    let team = Object.values(state.teams).find((t) => normalizeTeamName(t.teamName) === normalizedTarget);

    if (!team) {
      const maxTeams = state.eventConfig.maxTeams ?? 0;
      if (maxTeams > 0 && Object.keys(state.teams).length >= maxTeams) {
        res.status(403).json({ error: 'The arena is full. Contact the organizer desk.' });
        return;
      }
      const nowMs = Date.now();
      const teamCode = generateTeamCode();
      team = {
        teamCode,
        teamName,
        teamMode: requestedMode,
        memberNames: memberName ? [memberName] : [],
        accessGranted: true,
        qualificationStatus: 'PENDING',
        disqualificationReason: null,
        strikeCount: 0,
        violations: [],
        stage1StartedAtMs:
          state.eventConfig.phase === 'stage1'
            ? state.eventConfig.stage1StartedAtMs || nowMs
            : null,
        stage2StartedAtMs: null,
        stage1SubmittedAtMs: null,
        stage2SubmittedAtMs: null,
        stage1Score: null,
        stage2Score: null,
        stage1Draft: {},
        stage2Draft: {},
        createdAt: new Date(nowMs).toISOString(),
      };
      state.teams[teamCode] = team;
      persistState();
      broadcastAll();
    } else if (
      memberName &&
      !team.memberNames.some((m) => m.toLowerCase() === memberName.toLowerCase())
    ) {
      team.memberNames.push(memberName);
      persistState();
      broadcastAll();
    }

    const sessionMemberName = memberName || team.teamName;
    const now = Date.now();
    const token = signHmacToken(
      {
        kind: 'participant',
        teamCode: team.teamCode,
        memberName: sessionMemberName,
        iat: now,
        exp: now + 12 * 60 * 60 * 1000,
      },
      HMAC_SECRET
    );
    appendAuthCookie(req, res, PARTICIPANT_COOKIE, token, 12 * 3600);

    res.json({
      token,
      team,
      memberName: sessionMemberName,
      eventConfig: sanitizeEventConfigForParticipant(),
      branding: state.branding,
      serverNowMs: now,
    });
  });

  app.post('/api/participant/logout', (req, res) => {
    clearAuthCookie(req, res, PARTICIPANT_COOKIE);
    res.json({ ok: true });
  });

  app.get('/api/participant/session', (req, res) => {
    const token = extractToken(req, PARTICIPANT_COOKIE);
    const payload = verifyHmacToken<ParticipantTokenPayload>(token, HMAC_SECRET, 'participant');
    const team = payload ? state.teams[payload.teamCode] : undefined;
    if (!payload || !team) {
      res.json({ authenticated: false });
      return;
    }
    res.json({
      authenticated: true,
      team,
      memberName: payload.memberName,
      eventConfig: sanitizeEventConfigForParticipant(),
      branding: state.branding,
      serverNowMs: Date.now(),
    });
  });

  app.get('/api/participant/stream', (req, res) => {
    const auth = requireParticipant(req, res);
    if (!auth) return;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const client: SseClient = { res, teamCode: auth.team.teamCode };
    participantStreams.add(client);

    writeSse(res, {
      eventConfig: sanitizeEventConfigForParticipant(),
      branding: state.branding,
      team: auth.team,
      serverNowMs: Date.now(),
    });

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 20_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      participantStreams.delete(client);
    });
  });

  app.post('/api/anti-cheat/strike', (req, res) => {
    const auth = requireParticipant(req, res);
    if (!auth) return;
    const team = auth.team;

    if (team.strikeCount >= SCHEMA_LIMITS.maxStrikes || team.qualificationStatus === 'DISQUALIFIED') {
      res.json({
        strikeCount: team.strikeCount,
        maxStrikes: SCHEMA_LIMITS.maxStrikes,
        disqualified: true,
        team,
      });
      return;
    }

    const body = (req.body || {}) as { stage?: number; reason?: string };
    const stage: 1 | 2 = body.stage === 2 ? 2 : 1;

    if (stage === 1 && (state.eventConfig.phase !== 'stage1' || team.stage1SubmittedAtMs)) {
      res.status(409).json({ error: 'Stage 1 is not active for strike logging.' });
      return;
    }
    if (
      stage === 2 &&
      (state.eventConfig.phase !== 'stage2' ||
        team.qualificationStatus !== 'QUALIFIED' ||
        team.stage2SubmittedAtMs)
    ) {
      res.status(409).json({ error: 'Stage 2 is not active for strike logging.' });
      return;
    }

    const updated = applyAntiCheatStrike(team, stage, body.reason || 'Proctoring violation', Date.now());
    team.strikeCount = updated.strikeCount;
    team.violations = updated.violations;
    team.qualificationStatus = updated.qualificationStatus;
    team.disqualificationReason = updated.disqualificationReason;

    if (state.results[team.teamCode]) {
      state.results[team.teamCode].strikeCount = team.strikeCount;
      state.results[team.teamCode].qualificationStatus = team.qualificationStatus;
      state.results[team.teamCode].disqualificationReason = team.disqualificationReason;
    }

    persistState();
    broadcastAll();

    res.json({
      strikeCount: team.strikeCount,
      maxStrikes: SCHEMA_LIMITS.maxStrikes,
      disqualified: updated.disqualified,
      team,
    });
  });

  app.get('/api/stages/1/questions', (req, res) => {
    const auth = requireParticipant(req, res);
    if (!auth) return;
    if (!assertStage1Allowed(auth.team, res)) return;

    if (!auth.team.stage1StartedAtMs) {
      auth.team.stage1StartedAtMs = state.eventConfig.stage1StartedAtMs || Date.now();
      persistState();
      broadcastAll();
    }
    res.json({
      questions: state.eventConfig.shuffleQuestions
        ? shuffleForTeam(getSanitizedStage1Questions(state.questions), auth.team.teamCode)
        : getSanitizedStage1Questions(state.questions),
      draftAnswers: auth.team.stage1Draft || {},
      stageStartedAtMs: auth.team.stage1StartedAtMs,
      durationSec: state.eventConfig.stage1DurationSec,
      serverNowMs: Date.now(),
    });
  });

  app.post('/api/stages/1/draft', (req, res) => {
    const auth = requireParticipant(req, res);
    if (!auth) return;
    if (!assertStage1Allowed(auth.team, res)) return;
    if (auth.team.stage1SubmittedAtMs) {
      res.status(409).json({ error: 'Stage 1 is already locked for your squad.' });
      return;
    }

    const body = (req.body || {}) as {
      questionId?: unknown;
      optionIndex?: unknown;
      answers?: unknown;
    };

    const incoming: Record<string, unknown> = {};
    if (body.questionId !== undefined || body.optionIndex !== undefined) {
      if (typeof body.questionId !== 'string') {
        res.status(400).json({ error: 'Invalid Stage 1 questionId.' });
        return;
      }
      incoming[body.questionId] = body.optionIndex;
    }
    if (body.answers !== undefined) {
      const checkBatch = validateStage1Answers(body.answers, state.questions);
      if (!checkBatch.ok) {
        res.status(400).json({ error: checkBatch.error });
        return;
      }
      Object.assign(incoming, checkBatch.answers);
    }

    const validated = validateStage1Answers(incoming, state.questions);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const nextDraft: Record<string, number> = {
      ...(auth.team.stage1Draft || {}),
      ...validated.answers,
    };

    auth.team.stage1Draft = nextDraft;
    schedulePersistState();
    broadcastTeamState(auth.team.teamCode);
    res.json({ ok: true, draftAnswers: nextDraft });
  });

  app.post('/api/stages/1/submit', (req, res) => {
    const auth = requireParticipant(req, res);
    if (!auth) return;
    if (!assertStage1Allowed(auth.team, res)) return;

    const team = auth.team;
    if (team.stage1SubmittedAtMs) {
      res.json({ ok: true, alreadySubmitted: true, team });
      return;
    }

    const body = (req.body || {}) as { answers?: unknown };
    let submittedAnswers: Record<string, number> = {};
    if (body.answers !== undefined) {
      const validated = validateStage1Answers(body.answers, state.questions);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      submittedAnswers = validated.answers;
    }

    const mergedAnswers: Record<string, number> = {
      ...(team.stage1Draft || {}),
      ...submittedAnswers,
    };

    sealStage1ForTeam(team, mergedAnswers, Date.now());
    persistState();
    broadcastAll();
    res.json({ ok: true, team });
  });

  app.get('/api/stages/2/challenges', (req, res) => {
    const auth = requireParticipant(req, res);
    if (!auth) return;
    if (!assertStage2Allowed(auth.team, res)) return;

    if (!auth.team.stage2StartedAtMs) {
      auth.team.stage2StartedAtMs = state.eventConfig.stage2StartedAtMs || Date.now();
      persistState();
      broadcastAll();
    }
    res.json({
      challenges: getSanitizedStage2Challenges(state.challenges),
      draftCode: auth.team.stage2Draft || {},
      stageStartedAtMs: auth.team.stage2StartedAtMs,
      durationSec: state.eventConfig.stage2DurationSec,
      serverNowMs: Date.now(),
    });
  });

  app.post('/api/stages/2/draft', (req, res) => {
    const auth = requireParticipant(req, res);
    if (!auth) return;
    if (!assertStage2Allowed(auth.team, res)) return;
    if (auth.team.stage2SubmittedAtMs) {
      res.status(409).json({ error: 'Stage 2 is already locked for your squad.' });
      return;
    }

    const body = (req.body || {}) as {
      challengeId?: unknown;
      code?: unknown;
      codeMap?: unknown;
    };

    const incoming: Record<string, unknown> = {};
    if (body.challengeId !== undefined || body.code !== undefined) {
      if (typeof body.challengeId !== 'string') {
        res.status(400).json({ error: 'Invalid Stage 2 challengeId.' });
        return;
      }
      incoming[body.challengeId] = body.code;
    }
    if (body.codeMap !== undefined) {
      const checkBatch = validateStage2CodeMap(body.codeMap, undefined, state.challenges);
      if (!checkBatch.ok) {
        res.status(400).json({ error: checkBatch.error });
        return;
      }
      Object.assign(incoming, checkBatch.codeMap);
    }

    const validated = validateStage2CodeMap(incoming, undefined, state.challenges);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const nextDraft: Record<string, string> = {
      ...(auth.team.stage2Draft || {}),
      ...validated.codeMap,
    };

    auth.team.stage2Draft = nextDraft;
    schedulePersistState();
    broadcastTeamState(auth.team.teamCode);
    res.json({ ok: true, draftCode: nextDraft });
  });

  const testRateLimiter = createSlidingWindowRateLimiter({ maxAttempts: 30, windowMs: 60_000 });

  app.post('/api/stages/2/test', async (req, res, next) => {
    try {
      const auth = requireParticipant(req, res);
      if (!auth) return;
      if (!assertStage2Allowed(auth.team, res)) return;
      const rate = testRateLimiter.check(auth.team.teamCode);
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        res.status(429).json({ error: `Too many test runs. Try again in ${rate.retryAfterSec}s.` });
        return;
      }

      const body = (req.body || {}) as { challengeId?: string; code?: string };
      const challenge = activeChallenges(state.challenges).find((c) => c.id === body.challengeId);
      if (!challenge) {
        res.status(404).json({ error: 'Challenge not found.' });
        return;
      }
      const outcome = await runJsChallengeTests(challenge, String(body.code || ''), true);
      res.json(outcome);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/stages/2/submit', async (req, res, next) => {
    try {
    const auth = requireParticipant(req, res);
    if (!auth) return;
    if (!assertStage2Allowed(auth.team, res)) return;

    const team = auth.team;
    if (team.stage2SubmittedAtMs) {
      res.json({ ok: true, alreadySubmitted: true, team });
      return;
    }

    const body = (req.body || {}) as { codeMap?: unknown };
    let submittedCode: Record<string, string> = {};
    if (body.codeMap !== undefined) {
      const validated = validateStage2CodeMap(body.codeMap, undefined, state.challenges);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      submittedCode = validated.codeMap;
    }

    const mergedCode: Record<string, string> = {
      ...(team.stage2Draft || {}),
      ...submittedCode,
    };

    await sealStage2ForTeam(team, mergedCode, Date.now());
    persistState();
    broadcastAll();
    res.json({ ok: true, team });
    } catch (err) {
      next(err);
    }
  });

  // ---- Admin Routes (Admin ID + Password Auth) ----
  app.post('/api/admin/login', (req, res) => {
    const rate = loginRateLimiter.check(req.ip || 'unknown');
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        error: `Too many Admin login attempts. Try again in ${rate.retryAfterSec}s.`,
      });
      return;
    }

    const body = (req.body || {}) as { adminId?: string; password?: string };
    const adminId = String(body.adminId || '').trim();
    const password = String(body.password || '');

    if (!ADMIN_PASSWORD) {
      res.status(503).json({ error: 'Admin login is disabled: set ADMIN_PASSWORD on the server.' });
      return;
    }
    if (!constantTimeEquals(adminId, ADMIN_ID) || !constantTimeEquals(password, ADMIN_PASSWORD)) {
      res.status(401).json({ error: 'Invalid Admin ID or Password.' });
      return;
    }

    const now = Date.now();
    const token = signHmacToken(
      {
        kind: 'admin',
        adminId: ADMIN_ID,
        iat: now,
        exp: now + 12 * 60 * 60 * 1000,
      },
      HMAC_SECRET
    );
    appendAuthCookie(req, res, ADMIN_COOKIE, token, 12 * 3600);

    res.json({
      token,
      adminId: ADMIN_ID,
      snapshot: buildAdminSnapshot(),
    });
  });

  app.post('/api/admin/logout', (req, res) => {
    clearAuthCookie(req, res, ADMIN_COOKIE);
    res.json({ ok: true });
  });

  app.get('/api/admin/session', (req, res) => {
    const token = extractToken(req, ADMIN_COOKIE);
    const admin = verifyHmacToken<AdminTokenPayload>(token, HMAC_SECRET, 'admin');
    if (!admin) {
      res.json({ authenticated: false });
      return;
    }
    res.json({
      authenticated: true,
      adminId: admin.adminId,
      snapshot: buildAdminSnapshot(),
    });
  });

  app.get('/api/admin/stream', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    adminStreams.add(res);
    writeSse(res, buildAdminSnapshot());

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 20_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      adminStreams.delete(res);
    });
  });

  app.post('/api/admin/access-code', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const body = (req.body || {}) as { accessCode?: string };
    const code = String(body.accessCode || '')
      .trim()
      .toUpperCase()
      .slice(0, SCHEMA_LIMITS.accessCodeMaxLength);
    if (code.length < 4) {
      res.status(400).json({ error: 'Access code must be at least 4 characters.' });
      return;
    }
    state.eventConfig.accessCode = code;
    state.eventConfig.updatedAt = new Date().toISOString();
    persistState();
    broadcastAll();
    res.json({ ok: true, accessCode: code });
  });

  app.post('/api/admin/teams/:teamCode/admission', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const team = state.teams[req.params.teamCode];
    if (!team) {
      res.status(404).json({ error: 'Squad not found.' });
      return;
    }
    const body = (req.body || {}) as { accessGranted?: boolean };
    team.accessGranted = Boolean(body.accessGranted);
    persistState();
    broadcastAll();
    res.json({ ok: true, team });
  });

  app.post('/api/admin/teams/:teamCode/qualification', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const team = state.teams[req.params.teamCode];
    if (!team) {
      res.status(404).json({ error: 'Squad not found.' });
      return;
    }
    const body = (req.body || {}) as {
      qualificationStatus?: QualificationStatus;
      reason?: string;
    };
    const valid: QualificationStatus[] = ['PENDING', 'QUALIFIED', 'DISQUALIFIED'];
    if (!body.qualificationStatus || !valid.includes(body.qualificationStatus)) {
      res.status(400).json({ error: 'Invalid qualification status.' });
      return;
    }

    team.qualificationStatus = body.qualificationStatus;
    if (body.qualificationStatus === 'DISQUALIFIED') {
      team.disqualificationReason = body.reason?.trim() || 'Disqualified by Admin.';
    } else {
      team.disqualificationReason = null;
      if (body.qualificationStatus === 'QUALIFIED' && team.strikeCount >= SCHEMA_LIMITS.maxStrikes) {
        team.strikeCount = 0;
        team.violations = [];
      }
    }

    if (state.results[team.teamCode]) {
      state.results[team.teamCode].qualificationStatus = team.qualificationStatus;
      state.results[team.teamCode].strikeCount = team.strikeCount;
      state.results[team.teamCode].disqualificationReason = team.disqualificationReason;
    }

    persistState();
    broadcastAll();
    res.json({ ok: true, team });
  });

  app.post('/api/admin/stage1/start', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const nowMs = Date.now();
    state.eventConfig.phase = 'stage1';
    state.eventConfig.stage1StartedAtMs = nowMs;
    state.eventConfig.updatedAt = new Date(nowMs).toISOString();

    for (const team of Object.values(state.teams)) {
      if (
        team.accessGranted &&
        team.qualificationStatus !== 'DISQUALIFIED' &&
        team.strikeCount < SCHEMA_LIMITS.maxStrikes &&
        !team.stage1StartedAtMs
      ) {
        team.stage1StartedAtMs = nowMs;
      }
    }

    persistState();
    broadcastAll();
    res.json({ ok: true, eventConfig: state.eventConfig });
  });

  app.post('/api/admin/stage1/finalize', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const body = (req.body || {}) as { minScore?: number };
    const minScore =
      typeof body.minScore === 'number' && Number.isFinite(body.minScore) && body.minScore >= 0
        ? Math.round(body.minScore)
        : state.eventConfig.stage1CutoffScore ?? DEFAULT_STAGE1_CUTOFF;

    const nowMs = Date.now();
    state.eventConfig.stage1CutoffScore = minScore;
    state.eventConfig.phase = 'stage1_ended';
    state.eventConfig.updatedAt = new Date(nowMs).toISOString();

    for (const team of Object.values(state.teams)) {
      if (
        !team.stage1SubmittedAtMs &&
        team.qualificationStatus !== 'DISQUALIFIED' &&
        team.strikeCount < SCHEMA_LIMITS.maxStrikes &&
        team.stage1Draft &&
        Object.keys(team.stage1Draft).length > 0
      ) {
        sealStage1ForTeam(team, team.stage1Draft, nowMs);
      }

      const stage1Score = team.stage1Score ?? 0;
      const verdict = evaluateTeamStage1Qualification(team, stage1Score, minScore);
      team.qualificationStatus = verdict.status;
      team.disqualificationReason = verdict.reason;

      if (state.results[team.teamCode]) {
        state.results[team.teamCode].qualificationStatus = team.qualificationStatus;
        state.results[team.teamCode].strikeCount = team.strikeCount;
        state.results[team.teamCode].disqualificationReason = team.disqualificationReason;
      }
    }

    persistState();
    broadcastAll();
    res.json({ ok: true, eventConfig: state.eventConfig });
  });

  app.post('/api/admin/stage2/start', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const nowMs = Date.now();
    state.eventConfig.phase = 'stage2';
    state.eventConfig.stage2StartedAtMs = nowMs;
    state.eventConfig.updatedAt = new Date(nowMs).toISOString();

    for (const team of Object.values(state.teams)) {
      if (
        team.accessGranted &&
        team.qualificationStatus === 'QUALIFIED' &&
        team.strikeCount < SCHEMA_LIMITS.maxStrikes &&
        !team.stage2StartedAtMs
      ) {
        team.stage2StartedAtMs = nowMs;
      }
    }

    persistState();
    broadcastAll();
    res.json({ ok: true, eventConfig: state.eventConfig });
  });

  app.post('/api/admin/stage2/end', async (req, res, next) => {
    try {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const nowMs = Date.now();
    state.eventConfig.phase = 'completed';
    state.eventConfig.updatedAt = new Date(nowMs).toISOString();
    broadcastAll();

    const pending: Promise<void>[] = [];
    for (const team of Object.values(state.teams)) {
      if (
        team.qualificationStatus === 'QUALIFIED' &&
        team.strikeCount < SCHEMA_LIMITS.maxStrikes &&
        team.stage1SubmittedAtMs &&
        !team.stage2SubmittedAtMs &&
        team.stage2Draft &&
        Object.keys(team.stage2Draft).length > 0
      ) {
        pending.push(sealStage2ForTeam(team, team.stage2Draft, nowMs));
      }
    }
    await Promise.all(pending);

    persistState();
    broadcastAll();
    res.json({ ok: true, eventConfig: state.eventConfig });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/phase', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const body = (req.body || {}) as { phase?: EventPhase };
    const validPhases: EventPhase[] = ['waiting', 'stage1', 'stage1_ended', 'stage2', 'completed'];
    if (!body.phase || !validPhases.includes(body.phase)) {
      res.status(400).json({ error: 'Invalid competition phase.' });
      return;
    }
    const nowMs = Date.now();
    state.eventConfig.phase = body.phase;
    if (body.phase === 'waiting') {
      state.eventConfig.stage1StartedAtMs = null;
      state.eventConfig.stage2StartedAtMs = null;
    }
    state.eventConfig.updatedAt = new Date(nowMs).toISOString();
    persistState();
    broadcastAll();
    res.json({ ok: true, eventConfig: state.eventConfig });
  });

  app.post('/api/admin/branding', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const body = (req.body || {}) as {
      collegeLogoUrl?: string | null;
      spcaLogoUrl?: string | null;
    };
    if ('collegeLogoUrl' in body) {
      const val = body.collegeLogoUrl ? String(body.collegeLogoUrl).trim() : '';
      if (val && !isValidHttpUrl(val)) {
        res.status(400).json({ error: 'College Logo URL must use http:// or https://.' });
        return;
      }
      state.branding.collegeLogoUrl = val || null;
    }
    if ('spcaLogoUrl' in body) {
      const val = body.spcaLogoUrl ? String(body.spcaLogoUrl).trim() : '';
      if (val && !isValidHttpUrl(val)) {
        res.status(400).json({ error: 'SPCA Logo URL must use http:// or https://.' });
        return;
      }
      state.branding.spcaLogoUrl = val || null;
    }
    state.branding.updatedAt = new Date().toISOString();
    persistState();
    broadcastAll();
    res.json({ ok: true, branding: state.branding });
  });

  // ---- Admin: question bank (Stage 1 quiz) ----
  const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
  const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]{0,60}$/;
  const clampInt = (raw: unknown, min: number, max: number, fallback: number): number => {
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  };
  const str = (raw: unknown, max: number): string => String(raw ?? '').slice(0, max);
  const newId = (prefix: string, taken: Set<string>): string => {
    let id = '';
    do {
      id = `${prefix}${crypto.randomBytes(4).toString('hex')}`;
    } while (taken.has(id));
    return id;
  };

  const parseQuestion = (
    raw: Record<string, unknown>,
    existing?: McqQuestionDoc
  ): { ok: true; doc: McqQuestionDoc } | { ok: false; error: string } => {
    const prompt = str(raw.prompt, 2000).trim();
    if (!prompt) return { ok: false, error: 'Question text is required.' };
    const options = Array.isArray(raw.options)
      ? raw.options.map((o) => str(o, 500).trim()).filter((o) => o.length > 0)
      : [];
    if (options.length < 2 || options.length > 6) {
      return { ok: false, error: 'A question needs 2 to 6 non-empty options.' };
    }
    const correctIndex = Number(raw.correctIndex);
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
      return { ok: false, error: 'Pick which option is correct.' };
    }
    const maxPos = state.questions.reduce((m, q) => Math.max(m, q.position), 0);
    return {
      ok: true,
      doc: {
        id: existing?.id ?? newId('q_', new Set(state.questions.map((q) => q.id))),
        position: clampInt(raw.position, 1, 10_000, existing?.position ?? maxPos + 1),
        category: str(raw.category, 80).trim(),
        prompt,
        options,
        correctIndex,
        points: clampInt(raw.points, 0, 10_000, 50),
        negativePoints: clampInt(raw.negativePoints, 0, 10_000, 0),
        explanation: str(raw.explanation, 2000),
        isActive: raw.isActive === undefined ? (existing?.isActive ?? true) : Boolean(raw.isActive),
      },
    };
  };

  const parseChallenge = (
    raw: Record<string, unknown>,
    existing?: ChallengeDoc
  ): { ok: true; doc: ChallengeDoc } | { ok: false; error: string } => {
    const title = str(raw.title, 160).trim();
    if (!title) return { ok: false, error: 'Program title is required.' };
    const functionName = str(raw.functionName, 61).trim();
    if (!IDENT_RE.test(functionName)) {
      return { ok: false, error: 'Function name must be a valid JavaScript identifier (e.g. sumDigits).' };
    }
    if (!Array.isArray(raw.cases) || raw.cases.length === 0) {
      return { ok: false, error: 'Add at least one test case.' };
    }
    if (raw.cases.length > SCHEMA_LIMITS.maxCasesPerChallenge) {
      return { ok: false, error: `At most ${SCHEMA_LIMITS.maxCasesPerChallenge} test cases per program.` };
    }
    const cases: ChallengeTestCase[] = [];
    for (const [idx, c] of raw.cases.entries()) {
      const tc = (c || {}) as Record<string, unknown>;
      if (!Array.isArray(tc.args)) {
        return { ok: false, error: `Test case ${idx + 1}: arguments must be a JSON array, e.g. [1, 2].` };
      }
      if (!('expected' in tc)) {
        return { ok: false, error: `Test case ${idx + 1}: expected output is missing.` };
      }
      cases.push({
        name: str(tc.name, 160).trim() || `Case ${idx + 1}`,
        args: tc.args,
        expected: tc.expected,
        isSample: Boolean(tc.isSample),
      });
    }
    const starterCode = str(raw.starterCode, SCHEMA_LIMITS.codeSubmissionMaxBytes);
    const referenceSolution = str(raw.referenceSolution, SCHEMA_LIMITS.codeSubmissionMaxBytes);
    const maxPos = state.challenges.reduce((m, c) => Math.max(m, c.position), 0);
    return {
      ok: true,
      doc: {
        id: existing?.id ?? newId('c_', new Set(state.challenges.map((c) => c.id))),
        position: clampInt(raw.position, 1, 10_000, existing?.position ?? maxPos + 1),
        title,
        category: str(raw.category, 80).trim(),
        description: str(raw.description, 4000),
        functionName,
        starterCode,
        referenceSolution,
        points: clampInt(raw.points, 0, 100_000, 200),
        sampleCaseDescription: str(raw.sampleCaseDescription, 1000),
        cases,
        isActive: raw.isActive === undefined ? (existing?.isActive ?? true) : Boolean(raw.isActive),
      },
    };
  };

  const bankLockedReason = (kind: 'question' | 'challenge'): string | null => {
    if (kind === 'question' && state.eventConfig.phase === 'stage1') {
      return 'Stage 1 is live. You can edit text, but adding, removing or (de)activating questions must wait until it ends.';
    }
    if (kind === 'challenge' && state.eventConfig.phase === 'stage2') {
      return 'Stage 2 is live. You can edit text, but adding, removing or (de)activating programs must wait until it ends.';
    }
    return null;
  };

  app.post('/api/admin/questions', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const raw = (req.body || {}) as Record<string, unknown>;
    const existing = typeof raw.id === 'string' ? state.questions.find((q) => q.id === raw.id) : undefined;
    if (!existing) {
      const locked = bankLockedReason('question');
      if (locked) {
        res.status(409).json({ error: locked });
        return;
      }
      if (state.questions.length >= SCHEMA_LIMITS.maxQuestions) {
        res.status(400).json({ error: `At most ${SCHEMA_LIMITS.maxQuestions} questions.` });
        return;
      }
    }
    const parsed = parseQuestion(raw, existing);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    if (existing && existing.isActive !== parsed.doc.isActive && bankLockedReason('question')) {
      res.status(409).json({ error: bankLockedReason('question') });
      return;
    }
    if (existing && state.eventConfig.phase === 'stage1' && existing.options.length !== parsed.doc.options.length) {
      res.status(409).json({ error: 'Stage 1 is live: you can reword options but not add or remove them.' });
      return;
    }
    if (existing) Object.assign(existing, parsed.doc);
    else state.questions.push(parsed.doc);
    persistState();
    broadcastAdminState();
    res.json({ ok: true, question: parsed.doc });
  });

  app.delete('/api/admin/questions/:id', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const locked = bankLockedReason('question');
    if (locked) {
      res.status(409).json({ error: locked });
      return;
    }
    const before = state.questions.length;
    state.questions = state.questions.filter((q) => q.id !== req.params.id);
    if (state.questions.length === before) {
      res.status(404).json({ error: 'Question not found.' });
      return;
    }
    persistState();
    broadcastAdminState();
    res.json({ ok: true });
  });

  app.post('/api/admin/questions/import', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const locked = bankLockedReason('question');
    if (locked) {
      res.status(409).json({ error: locked });
      return;
    }
    const body = (req.body || {}) as { questions?: unknown; replace?: boolean };
    if (!Array.isArray(body.questions) || body.questions.length === 0) {
      res.status(400).json({ error: 'Paste a JSON array of questions.' });
      return;
    }
    const base = body.replace ? [] : state.questions;
    if (base.length + body.questions.length > SCHEMA_LIMITS.maxQuestions) {
      res.status(400).json({ error: `At most ${SCHEMA_LIMITS.maxQuestions} questions.` });
      return;
    }
    const added: McqQuestionDoc[] = [];
    const taken = new Set(base.map((q) => q.id));
    let pos = base.reduce((m, q) => Math.max(m, q.position), 0);
    for (const [idx, item] of body.questions.entries()) {
      const parsed = parseQuestion({ ...(item as Record<string, unknown>), position: undefined });
      if (!parsed.ok) {
        res.status(400).json({ error: `Question ${idx + 1}: ${parsed.error}` });
        return;
      }
      pos += 1;
      const id = newId('q_', taken);
      taken.add(id);
      added.push({ ...parsed.doc, id, position: pos });
    }
    state.questions = [...base, ...added];
    persistState();
    broadcastAdminState();
    res.json({ ok: true, added: added.length });
  });

  // ---- Admin: programs (Stage 2) ----
  app.post('/api/admin/challenges', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const raw = (req.body || {}) as Record<string, unknown>;
    const existing = typeof raw.id === 'string' ? state.challenges.find((c) => c.id === raw.id) : undefined;
    if (!existing) {
      const locked = bankLockedReason('challenge');
      if (locked) {
        res.status(409).json({ error: locked });
        return;
      }
      if (state.challenges.length >= SCHEMA_LIMITS.maxChallenges) {
        res.status(400).json({ error: `At most ${SCHEMA_LIMITS.maxChallenges} programs.` });
        return;
      }
    }
    const parsed = parseChallenge(raw, existing);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    if (existing && existing.isActive !== parsed.doc.isActive && bankLockedReason('challenge')) {
      res.status(409).json({ error: bankLockedReason('challenge') });
      return;
    }
    if (existing) Object.assign(existing, parsed.doc);
    else state.challenges.push(parsed.doc);
    persistState();
    broadcastAdminState();
    res.json({ ok: true, challenge: parsed.doc });
  });

  app.delete('/api/admin/challenges/:id', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const locked = bankLockedReason('challenge');
    if (locked) {
      res.status(409).json({ error: locked });
      return;
    }
    const before = state.challenges.length;
    state.challenges = state.challenges.filter((c) => c.id !== req.params.id);
    if (state.challenges.length === before) {
      res.status(404).json({ error: 'Program not found.' });
      return;
    }
    persistState();
    broadcastAdminState();
    res.json({ ok: true });
  });

  /** Runs code (e.g. the reference solution) against a program's cases, before saving if needed. */
  app.post('/api/admin/challenges/test', async (req, res, next) => {
    try {
      if (!requireAdmin(req, res)) return;
      const raw = (req.body || {}) as Record<string, unknown>;
      const parsed = parseChallenge(raw);
      if (!parsed.ok) {
        res.status(400).json({ error: parsed.error });
        return;
      }
      const code = str(raw.code ?? parsed.doc.referenceSolution, SCHEMA_LIMITS.codeSubmissionMaxBytes);
      if (!code.trim()) {
        res.status(400).json({ error: 'Write a reference solution (or paste code) to test against.' });
        return;
      }
      res.json(await runJsChallengeTests(parsed.doc, code, false));
    } catch (err) {
      next(err);
    }
  });

  // ---- Admin: event settings ----
  app.post('/api/admin/settings', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const cfg = state.eventConfig;
    if ('stage1DurationMin' in body) cfg.stage1DurationSec = clampInt(body.stage1DurationMin, 1, 600, 30) * 60;
    if ('stage2DurationMin' in body) cfg.stage2DurationSec = clampInt(body.stage2DurationMin, 1, 600, 45) * 60;
    if ('stage1CutoffScore' in body) cfg.stage1CutoffScore = clampInt(body.stage1CutoffScore, -100_000, 1_000_000, 100);
    if ('maxTeams' in body) cfg.maxTeams = clampInt(body.maxTeams, 0, 10_000, 0);
    if ('shuffleQuestions' in body) cfg.shuffleQuestions = Boolean(body.shuffleQuestions);
    if ('stage1SpeedBonus' in body) cfg.stage1SpeedBonus = clampInt(body.stage1SpeedBonus, 0, 100_000, 150);
    if ('stage2SpeedBonus' in body) cfg.stage2SpeedBonus = clampInt(body.stage2SpeedBonus, 0, 100_000, 200);
    if ('accessCode' in body) {
      const code = str(body.accessCode, SCHEMA_LIMITS.accessCodeMaxLength).trim().toUpperCase();
      if (code.length < 4) {
        res.status(400).json({ error: 'Access code must be at least 4 characters.' });
        return;
      }
      cfg.accessCode = code;
    }
    cfg.updatedAt = new Date().toISOString();
    persistState();
    broadcastAll();
    res.json({ ok: true, eventConfig: cfg });
  });

  // ---- Admin: participant drill-down, removal, reset ----
  app.get('/api/admin/teams/:teamCode/detail', async (req, res, next) => {
    try {
      if (!requireAdmin(req, res)) return;
      const team = state.teams[req.params.teamCode];
      if (!team) {
        res.status(404).json({ error: 'Squad not found.' });
        return;
      }
      const answers = team.stage1Draft || {};
      const stage1 = activeQuestions(state.questions).map((q) => {
        const picked = answers[q.id];
        const selectedIndex = typeof picked === 'number' ? picked : null;
        const isCorrect = selectedIndex === q.correctIndex;
        return {
          questionId: q.id,
          position: q.position,
          prompt: q.prompt,
          options: q.options,
          selectedIndex,
          correctIndex: q.correctIndex,
          isCorrect,
          pointsAwarded: selectedIndex === null ? 0 : isCorrect ? q.points : -Math.max(0, q.negativePoints || 0),
        };
      });

      const codeMap = team.stage2Draft || {};
      const runCode = req.query.run === '1';
      const challenges = activeChallenges(state.challenges);
      const stage2 = await Promise.all(
        challenges.map(async (c) => {
          const code = codeMap[c.id] || '';
          if (!runCode || !code) {
            return { challengeId: c.id, title: c.title, code, passedCount: null, totalCases: c.cases.length, results: null };
          }
          const out = await runJsChallengeTests(c, code, false);
          return { challengeId: c.id, title: c.title, code, passedCount: out.passedCount, totalCases: out.totalCases, results: out.results };
        })
      );

      const detail: TeamDetail = { team, result: state.results[team.teamCode] || null, stage1, stage2 };
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/admin/teams/:teamCode', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const code = req.params.teamCode;
    if (!state.teams[code]) {
      res.status(404).json({ error: 'Squad not found.' });
      return;
    }
    delete state.teams[code];
    delete state.results[code];
    for (const client of participantStreams) {
      if (client.teamCode === code) {
        writeSse(client.res, { removed: true });
        client.res.end();
        participantStreams.delete(client);
      }
    }
    persistState();
    broadcastAll();
    res.json({ ok: true });
  });

  app.post('/api/admin/reset', (req, res) => {
    if (!requireAdmin(req, res)) return;
    const body = (req.body || {}) as { removeTeams?: boolean };
    const nowIso = new Date().toISOString();
    state.eventConfig.phase = 'waiting';
    state.eventConfig.stage1StartedAtMs = null;
    state.eventConfig.stage2StartedAtMs = null;
    state.eventConfig.updatedAt = nowIso;
    state.results = {};
    if (body.removeTeams) {
      state.teams = {};
      for (const client of participantStreams) {
        writeSse(client.res, { removed: true });
        client.res.end();
      }
      participantStreams.clear();
    } else {
      for (const team of Object.values(state.teams)) {
        Object.assign(team, {
          qualificationStatus: 'PENDING',
          disqualificationReason: null,
          strikeCount: 0,
          violations: [],
          stage1StartedAtMs: null,
          stage2StartedAtMs: null,
          stage1SubmittedAtMs: null,
          stage2SubmittedAtMs: null,
          stage1Score: null,
          stage2Score: null,
          stage1Draft: {},
          stage2Draft: {},
        } satisfies Partial<TeamDoc>);
      }
    }
    persistState();
    broadcastAll();
    res.json({ ok: true });
  });

  app.get('/api/admin/storage', (req, res) => {
    if (!requireAdmin(req, res)) return;
    res.json({ storage: store.kind });
  });

  app.post('/api/admin/verify-leaderboard', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    res.json({ verifiedMap: computeVerificationMap() });
  });

  // JSON error handler for malformed JSON or API body parse errors (prevents HTML error pages)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    const status =
      typeof err === 'object' &&
      err !== null &&
      'status' in err &&
      typeof (err as { status?: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 500;
    res.status(status >= 400 && status < 600 ? status : 500).json({
      error: status === 413 ? 'Request payload too large.' : 'Unexpected server error.',
    });
  });

  return { app, ready, store };
}
