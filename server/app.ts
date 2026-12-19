import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import multer from 'multer';
import {
  type AdminResultsDetailsResponse,
  type BrandingConfigDoc,
  type ChallengeDoc,
  type ChallengeTestCase,
  type EventConfigDoc,
  type McqQuestionDoc,
  type MultiInstanceConflict,
  type OnlineByStage,
  type TeamDetail,
  type EventPhase,
  type QualificationStatus,
  type QuestionAccuracyStat,
  SCHEMA_LIMITS,
  type StageResultDoc,
  type TeamDoc,
  type TeamMode,
} from '../src/types/cyberxcape.ts';
import {
  DEFAULT_QUESTION_BANK,
  DEFAULT_STAGE2_CHALLENGES,
  activeChallenges,
  activeQuestions,
  questionStage,
  questionsForStage,
  getSanitizedStage1QuestionsForTeam,
  getSanitizedStage2ChallengesForTeam,
  mapStage1AnswersToDisplayed,
  mapStage1AnswersToOriginal,
} from './challenges.ts';
import { PdfImportError, type PdfExtractOptions, extractQuestionsFromPdfBuffer } from './pdfImport.ts';
import { type PersistedState, type StateStore, FileStore, SupabaseStore, createStoreFromEnv } from './store.ts';
import {
  type AdminTokenPayload,
  type ParticipantTokenPayload,
  applyAntiCheatStrike,
  buildStageResultRecord,
  createSlidingWindowRateLimiter,
  evaluateStage1TopPercentQualification,
  gradeStage1,
  isStageDeadlineExceeded,
  runJsChallengeTests,
  signHmacToken,
  signStageScore,
  sortLeaderboard,
  validateStage1Answers,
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
  /** Anti-cheat per-team strike cooldown in milliseconds (default 10_000). */
  strikeCooldownMs?: number;
  /** Optional overrides for PDF extraction (used in tests). */
  pdfExtractOptions?: PdfExtractOptions;
}

const cloneQuestions = (qs: McqQuestionDoc[]) => qs.map((q) => ({ ...q, options: [...q.options] }));
const cloneChallenges = (cs: ChallengeDoc[]) =>
  cs.map((c) => ({ ...c, cases: c.cases.map((tc) => ({ ...tc })) }));

const DEFAULT_ACCESS_CODE = 'CYBER26';
const DEFAULT_STAGE1_CUTOFF = 10;
const DEFAULT_STAGE1_CUTOFF_PERCENT = 50;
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
      stage1CutoffPercent: DEFAULT_STAGE1_CUTOFF_PERCENT,
      accessCode: DEFAULT_ACCESS_CODE,
      stage1StartedAtMs: null,
      stage2StartedAtMs: null,
      maxTeams: 0,
      shuffleQuestions: true,
      shuffleOptions: true,
      shuffleChallenges: true,
      maxStrikes: SCHEMA_LIMITS.maxStrikes,
      stage1SpeedBonus: 0,
      stage2SpeedBonus: 0,
      updatedAt: nowIso,
    },
    branding: {
      collegeLogoUrl: null,
      spcaLogoUrl: null,
      updatedAt: nowIso,
    },
    teams: {},
    results: {},
    questions: cloneQuestions(DEFAULT_QUESTION_BANK),
    challenges: cloneChallenges(DEFAULT_STAGE2_CHALLENGES),
  };
}

function hydrateTeamDefaults(raw: Partial<TeamDoc>): TeamDoc {
  return {
    teamCode: String(raw.teamCode || ''),
    teamName: String(raw.teamName || ''),
    teamMode: raw.teamMode === 'duo' ? 'duo' : 'solo',
    memberNames: Array.isArray(raw.memberNames) ? raw.memberNames : [],
    joinPin: typeof raw.joinPin === 'string' && raw.joinPin.trim() ? raw.joinPin.trim() : undefined,
    accessGranted: Boolean(raw.accessGranted ?? true),
    qualificationStatus: raw.qualificationStatus || 'PENDING',
    disqualificationReason: raw.disqualificationReason ?? null,
    disqualifiedByRank: Boolean(raw.disqualifiedByRank),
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
    stage2Answers: raw.stage2Answers || {},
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
  close: () => void;
  releaseLock: () => Promise<void>;
} {
  const STATE_FILE = options.stateFile
    ? path.resolve(options.stateFile)
    : path.resolve(process.cwd(), '.cyberxcape-state.json');
  const ADMIN_ID = (options.adminId ?? process.env.ADMIN_ID ?? 'ADMIN').trim();
  const isProduction = process.env.NODE_ENV === 'production';
  const envAdminPassword = options.adminPassword ?? process.env.ADMIN_PASSWORD;
  const hasRealAdminPassword = Boolean(envAdminPassword && envAdminPassword !== 'MY_ADMIN_PASSWORD');
  const ADMIN_PASSWORD = hasRealAdminPassword
    ? (envAdminPassword as string)
    : isProduction
      ? ''
      : 'cyberxcape2026';

  const envHmac = options.hmacSecret ?? process.env.CYBERXCAPE_HMAC_SECRET;
  const hasRealHmac = Boolean(envHmac && !envHmac.startsWith('MY_'));

  if (isProduction && (!ADMIN_PASSWORD || !hasRealHmac)) {
    const missing = [
      !ADMIN_PASSWORD ? 'ADMIN_PASSWORD' : null,
      !hasRealHmac ? 'CYBERXCAPE_HMAC_SECRET' : null,
    ]
      .filter(Boolean)
      .join(', ');
    throw new Error(
      `[security] Missing required production environment variable(s): ${missing}. Refusing to start in NODE_ENV=production without explicit secrets.`
    );
  }

  const HMAC_SECRET = hasRealHmac
    ? (envHmac as string)
    : crypto.randomBytes(32).toString('hex');

  const strikeCooldownMs = options.strikeCooldownMs ?? 10_000;
  const store: StateStore =
    options.store ?? (options.stateFile ? new FileStore(STATE_FILE) : createStoreFromEnv(STATE_FILE));
  const instanceId = crypto.randomBytes(6).toString('hex');
  let multiInstanceConflict: MultiInstanceConflict = {
    active: false,
    otherInstanceId: null,
    detectedAt: null,
  };
  let heartbeatTimer: NodeJS.Timeout | null = null;

  const generateJoinPin = (): string => String(crypto.randomInt(0, 10_000)).padStart(4, '0');
  let backfilledJoinPins = false;

  const hydrate = (parsed: Partial<PersistedState> | null): PersistedState => {
    const def = createDefaultState();
    if (!parsed) return def;
    const teams: Record<string, TeamDoc> = {};
    if (parsed.teams && typeof parsed.teams === 'object') {
      for (const [code, t] of Object.entries(parsed.teams)) {
        const hydrated = hydrateTeamDefaults(t);
        if (!hydrated.joinPin) {
          hydrated.joinPin = generateJoinPin();
          backfilledJoinPins = true;
        }
        teams[code] = hydrated;
      }
    }
    const ec: Partial<EventConfigDoc> = parsed.eventConfig || {};
    return {
      eventConfig: {
        ...def.eventConfig,
        ...ec,
        shuffleQuestions: ec.shuffleQuestions ?? def.eventConfig.shuffleQuestions,
        shuffleOptions: ec.shuffleOptions ?? def.eventConfig.shuffleOptions,
        shuffleChallenges: ec.shuffleChallenges ?? def.eventConfig.shuffleChallenges,
        maxStrikes: typeof ec.maxStrikes === 'number' && ec.maxStrikes >= 1 ? ec.maxStrikes : def.eventConfig.maxStrikes,
        stage1CutoffPercent:
          typeof ec.stage1CutoffPercent === 'number' &&
          Number.isFinite(ec.stage1CutoffPercent) &&
          ec.stage1CutoffPercent >= 0 &&
          ec.stage1CutoffPercent <= 100
            ? Math.round(ec.stage1CutoffPercent)
            : DEFAULT_STAGE1_CUTOFF_PERCENT,
      },
      branding: { ...def.branding, ...(parsed.branding || {}) },
      teams,
      results: parsed.results && typeof parsed.results === 'object' ? parsed.results : {},
      questions:
        Array.isArray(parsed.questions) && parsed.questions.length > 0
          ? parsed.questions.map((q) => ({
              ...q,
              negativePoints: q.negativePoints ?? 0,
              explanation: q.explanation ?? '',
              lockOptions: Boolean(q.lockOptions),
              stage: questionStage(q),
              code: typeof q.code === 'string' && q.code.length > 0 ? q.code : null,
              isActive: q.isActive ?? true,
            }))
          : def.questions,
      challenges:
        Array.isArray(parsed.challenges) && parsed.challenges.length > 0
          ? parsed.challenges.map((c) => ({ ...c, referenceSolution: c.referenceSolution ?? '', isActive: c.isActive ?? true }))
          : def.challenges,
    };
  };

  // File store loads synchronously (tests and local dev); Supabase loads async before `ready`.
  const state: PersistedState = hydrate(store.loadSync ? store.loadSync() : null);
  if (backfilledJoinPins) {
    store.save(state, { immediate: true });
    backfilledJoinPins = false;
  }
  let isReady = store.kind === 'file';

  const runHeartbeat = async () => {
    if (!store.checkAndBeatRuntimeLock) return;
    const outcome = await store.checkAndBeatRuntimeLock(instanceId);
    const prevActive = multiInstanceConflict.active;
    const prevOther = multiInstanceConflict.otherInstanceId;
    multiInstanceConflict = outcome.conflict
      ? {
          active: true,
          otherInstanceId: outcome.otherInstanceId,
          detectedAt: multiInstanceConflict.detectedAt || new Date().toISOString(),
        }
      : { active: false, otherInstanceId: null, detectedAt: null };
    if (outcome.conflict !== prevActive || outcome.otherInstanceId !== prevOther) {
      broadcastAdminState();
    }
  };

  const ready: Promise<void> = isReady
    ? Promise.resolve()
    : store.load().then(async (loaded) => {
        const next = hydrate(loaded);
        Object.assign(state, next);
        if (store instanceof SupabaseStore || backfilledJoinPins) {
          // First write upserts everything (seeds default questions/programs on first boot
          // and persists any backfilled joinPins); after that only changed rows are written.
          store.save(state, { immediate: true });
          backfilledJoinPins = false;
        }
        isReady = true;
        await runHeartbeat();
        if (store.checkAndBeatRuntimeLock && !heartbeatTimer) {
          heartbeatTimer = setInterval(() => {
            void runHeartbeat();
          }, 10_000);
          heartbeatTimer.unref?.();
        }
      });

  /** Write-through after an important change (stage transitions, submits, admin edits). */
  const persistState = (): void => {
    store.save(state, { immediate: true });
  };

  /** Debounced write for high-frequency changes (answer / code drafts). */
  const schedulePersistState = (): void => {
    store.save(state);
  };

  const getMaxStrikes = (): number =>
    Math.max(1, state.eventConfig.maxStrikes ?? SCHEMA_LIMITS.maxStrikes);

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
    lastEventConfigJson?: string;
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
    maxStrikes: getMaxStrikes(),
    updatedAt: state.eventConfig.updatedAt,
  });

  /** Stage 1 quiz questions and Stage 2 code-MCQ questions share one bank, split by `stage`. */
  const stage1Bank = (): McqQuestionDoc[] => questionsForStage(state.questions, 1);
  const stage2Bank = (): McqQuestionDoc[] => questionsForStage(state.questions, 2);
  /** Number of active Stage 2 questions (stored as stage2TotalCases in results). */
  const stage2Total = (): number => activeQuestions(stage2Bank()).length;

  const sanitizeTeamForParticipant = (team: TeamDoc): TeamDoc => {
    const shuffleOpts = Boolean(state.eventConfig.shuffleOptions ?? true);
    return {
      ...team,
      stage1Draft: mapStage1AnswersToDisplayed(
        team.stage1Draft || {},
        stage1Bank(),
        team.teamCode,
        shuffleOpts
      ),
      stage2Draft: {},
      stage2Answers: mapStage1AnswersToDisplayed(
        team.stage2Answers || {},
        stage2Bank(),
        team.teamCode,
        shuffleOpts
      ),
    };
  };

  const computeOnlineByStage = (): OnlineByStage => {
    let waiting = 0;
    let stage1 = 0;
    let stage2 = 0;
    const phase = state.eventConfig.phase;
    const maxStrikes = getMaxStrikes();
    for (const client of participantStreams) {
      const team = client.teamCode ? state.teams[client.teamCode] : undefined;
      if (!team) continue;
      const eligible = team.accessGranted && team.qualificationStatus !== 'DISQUALIFIED' && team.strikeCount < maxStrikes;
      if (phase === 'stage1' && eligible && !team.stage1SubmittedAtMs) {
        stage1 += 1;
      } else if (phase === 'stage2' && eligible && team.qualificationStatus === 'QUALIFIED' && !team.stage2SubmittedAtMs) {
        stage2 += 1;
      } else {
        waiting += 1;
      }
    }
    return { waiting, stage1, stage2, total: waiting + stage1 + stage2 };
  };

  const broadcastTeamState = (teamCode: string): void => {
    const team = state.teams[teamCode];
    if (!team) return;
    const sanitizedTeam = sanitizeTeamForParticipant(team);
    const eventConfig = sanitizeEventConfigForParticipant();
    const cfgJson = JSON.stringify(eventConfig);
    const nowMs = Date.now();
    for (const client of participantStreams) {
      if (client.teamCode !== teamCode) continue;
      const payload: Record<string, unknown> = {
        team: sanitizedTeam,
        serverNowMs: nowMs,
      };
      if (client.lastEventConfigJson !== cfgJson) {
        client.lastEventConfigJson = cfgJson;
        payload.eventConfig = eventConfig;
        payload.branding = state.branding;
      }
      writeSse(client.res, payload);
    }
  };

  let lastParticipantBroadcastMs = 0;
  let participantBroadcastTimer: NodeJS.Timeout | null = null;

  const flushParticipantBroadcast = (): void => {
    participantBroadcastTimer = null;
    lastParticipantBroadcastMs = Date.now();
    if (participantStreams.size === 0) return;
    const eventConfig = sanitizeEventConfigForParticipant();
    const cfgJson = JSON.stringify(eventConfig);
    const nowMs = Date.now();
    for (const client of participantStreams) {
      if (!client.teamCode) continue;
      const rawTeam = state.teams[client.teamCode] || null;
      client.lastEventConfigJson = cfgJson;
      writeSse(client.res, {
        eventConfig,
        branding: state.branding,
        team: rawTeam ? sanitizeTeamForParticipant(rawTeam) : null,
        serverNowMs: nowMs,
      });
    }
  };

  const broadcastParticipantState = (): void => {
    if (participantStreams.size === 0) return;
    const elapsed = Date.now() - lastParticipantBroadcastMs;
    if (elapsed >= 250) {
      if (participantBroadcastTimer) {
        clearTimeout(participantBroadcastTimer);
        participantBroadcastTimer = null;
      }
      flushParticipantBroadcast();
    } else if (!participantBroadcastTimer) {
      participantBroadcastTimer = setTimeout(flushParticipantBroadcast, 250 - elapsed);
      participantBroadcastTimer.unref?.();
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
    dbStatus: store.getStatus(),
    multiInstanceConflict,
    onlineByStage: computeOnlineByStage(),
    serverNowMs: Date.now(),
  });

  let lastAdminBroadcastMs = 0;
  let adminBroadcastTimer: NodeJS.Timeout | null = null;

  const flushAdminBroadcast = (): void => {
    adminBroadcastTimer = null;
    lastAdminBroadcastMs = Date.now();
    if (adminStreams.size === 0) return;
    const snapshot = buildAdminSnapshot();
    for (const res of adminStreams) {
      writeSse(res, snapshot);
    }
  };

  const broadcastAdminState = (): void => {
    if (adminStreams.size === 0) return;
    const elapsed = Date.now() - lastAdminBroadcastMs;
    if (elapsed >= 500) {
      if (adminBroadcastTimer) {
        clearTimeout(adminBroadcastTimer);
        adminBroadcastTimer = null;
      }
      flushAdminBroadcast();
    } else if (!adminBroadcastTimer) {
      adminBroadcastTimer = setTimeout(flushAdminBroadcast, 500 - elapsed);
      adminBroadcastTimer.unref?.();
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
      stage1Bank(),
      state.eventConfig.stage1SpeedBonus ?? 0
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
      stage2Total()
    );
  };

  /** Seals Stage 2 (code MCQ round): grades the answers on the server, same rules as Stage 1. */
  const sealStage2ForTeam = (
    team: TeamDoc,
    answers: Record<string, number>,
    nowMs: number
  ): void => {
    if (!team.stage1SubmittedAtMs || team.stage2SubmittedAtMs) return;
    const startMs = team.stage2StartedAtMs || state.eventConfig.stage2StartedAtMs || nowMs;
    const elapsedMs = Math.max(0, nowMs - startMs);
    const graded = gradeStage1(
      answers,
      elapsedMs,
      state.eventConfig.stage2DurationSec,
      stage2Bank(),
      state.eventConfig.stage2SpeedBonus ?? 0
    );
    const proof = signStageScore(2, team.teamCode, graded.score, elapsedMs, HMAC_SECRET);

    team.stage2Answers = answers;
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
        passedCount: graded.correctCount,
        totalCases: stage2Total(),
        elapsedMs,
        submittedAtMs: nowMs,
        proof,
      },
      stage2Total()
    );
  };

  const assertStage1Allowed = (team: TeamDoc, res: Response): boolean => {
    const maxStrikes = getMaxStrikes();
    if (state.eventConfig.phase !== 'stage1') {
      res.status(403).json({ error: 'Stage 1 has not been started by the Admin or has ended.' });
      return false;
    }
    if (!team.accessGranted) {
      res.status(403).json({ error: 'Squad admission is paused by the Admin.' });
      return false;
    }
    if (team.strikeCount >= maxStrikes || team.qualificationStatus === 'DISQUALIFIED') {
      res.status(403).json({
        error:
          team.disqualificationReason ||
          `Disqualified: Anti-cheat limit reached (${maxStrikes} strikes).`,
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
    const maxStrikes = getMaxStrikes();
    if (state.eventConfig.phase !== 'stage2') {
      res.status(403).json({ error: 'Stage 2 has not been started by the Admin or has ended.' });
      return false;
    }
    if (!team.accessGranted) {
      res.status(403).json({ error: 'Squad admission is paused by the Admin.' });
      return false;
    }
    if (team.strikeCount >= maxStrikes || team.qualificationStatus === 'DISQUALIFIED') {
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

  const loginRateLimiter = createSlidingWindowRateLimiter({ maxAttempts: 30, windowMs: 60_000 });
  const enterIpLimiter = createSlidingWindowRateLimiter({ maxAttempts: 600, windowMs: 60_000 });
  const enterSquadLimiter = createSlidingWindowRateLimiter({ maxAttempts: 10, windowMs: 60_000 });
  const lastTeamStrikeAt = new Map<string, number>();

  const pdfUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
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

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      storage: store.kind,
      phase: state.eventConfig.phase,
      sseClients: {
        participants: participantStreams.size,
        admins: adminStreams.size,
        onlineByStage: computeOnlineByStage(),
      },
      dbStatus: store.getStatus(),
      multiInstanceConflict,
      serverNowMs: Date.now(),
    });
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
    const ipRate = enterIpLimiter.check(req.ip || 'unknown');
    if (!ipRate.allowed) {
      res.setHeader('Retry-After', String(ipRate.retryAfterSec));
      res.status(429).json({
        error: `Too many room entry attempts. Try again in ${ipRate.retryAfterSec}s.`,
      });
      return;
    }
    const body = (req.body || {}) as {
      accessCode?: string;
      teamName?: string;
      memberName?: string;
      teamMode?: TeamMode;
      joinPin?: string;
    };

    const accessCode = String(body.accessCode || '').trim().toUpperCase();
    const teamName = String(body.teamName || '').trim().replace(/\s+/g, ' ');
    const memberName = String(body.memberName || '').trim().replace(/\s+/g, ' ');
    const requestedMode: TeamMode = body.teamMode === 'duo' ? 'duo' : 'solo';
    const providedPin = String(body.joinPin || '').trim();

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
    const squadRate = enterSquadLimiter.check(`${accessCode}:${normalizedTarget}`);
    if (!squadRate.allowed) {
      res.setHeader('Retry-After', String(squadRate.retryAfterSec));
      res.status(429).json({
        error: `Too many join attempts for this squad. Try again in ${squadRate.retryAfterSec}s.`,
      });
      return;
    }

    let team = Object.values(state.teams).find((t) => normalizeTeamName(t.teamName) === normalizedTarget);
    let created = false;

    if (!team) {
      const maxTeams = state.eventConfig.maxTeams ?? 0;
      if (maxTeams > 0 && Object.keys(state.teams).length >= maxTeams) {
        res.status(403).json({ error: 'The arena is full. Contact the organizer desk.' });
        return;
      }
      const nowMs = Date.now();
      const teamCode = generateTeamCode();
      const joinPin = generateJoinPin();
      team = {
        teamCode,
        teamName,
        teamMode: requestedMode,
        memberNames: memberName ? [memberName] : [],
        joinPin,
        accessGranted: true,
        qualificationStatus: 'PENDING',
        disqualificationReason: null,
        disqualifiedByRank: false,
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
      created = true;
      persistState();
      broadcastTeamState(team.teamCode);
      broadcastAdminState();
    } else {
      if (team.joinPin && (!providedPin || !constantTimeEquals(providedPin, team.joinPin))) {
        res.status(403).json({
          error: providedPin
            ? 'Invalid Squad PIN. Ask your squad creator or the organizer desk.'
            : 'This squad already exists. Enter the 4-digit Squad PIN to join.',
          needsPin: true,
        });
        return;
      }

      const maxMembers = team.teamMode === 'duo' ? 2 : 1;
      const alreadyListed =
        memberName &&
        team.memberNames.some((m) => m.toLowerCase() === memberName.toLowerCase());

      if (memberName && !alreadyListed) {
        if (team.memberNames.length >= maxMembers) {
          res.status(403).json({
            error:
              team.teamMode === 'duo'
                ? 'This Duo squad already has 2 members.'
                : 'This Solo squad already has 1 member.',
          });
          return;
        }
        team.memberNames.push(memberName);
        persistState();
        broadcastTeamState(team.teamCode);
        broadcastAdminState();
      }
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
      created,
      joinPin: team.joinPin ?? null,
      team: sanitizeTeamForParticipant(team),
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
      team: sanitizeTeamForParticipant(team),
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

    const eventConfig = sanitizeEventConfigForParticipant();
    const client: SseClient = {
      res,
      teamCode: auth.team.teamCode,
      lastEventConfigJson: JSON.stringify(eventConfig),
    };
    participantStreams.add(client);

    writeSse(res, {
      eventConfig,
      branding: state.branding,
      team: sanitizeTeamForParticipant(auth.team),
      serverNowMs: Date.now(),
    });
    broadcastAdminState();

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 20_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      participantStreams.delete(client);
      broadcastAdminState();
    });
  });

  app.post('/api/anti-cheat/strike', (req, res) => {
    const auth = requireParticipant(req, res);
    if (!auth) return;
    const team = auth.team;
    const maxStrikes = getMaxStrikes();

    if (team.strikeCount >= maxStrikes || team.qualificationStatus === 'DISQUALIFIED') {
      res.json({
        strikeCount: team.strikeCount,
        maxStrikes,
        disqualified: true,
        team: sanitizeTeamForParticipant(team),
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

    const nowMs = Date.now();
    const lastAt = lastTeamStrikeAt.get(team.teamCode) || 0;
    if (strikeCooldownMs > 0 && nowMs - lastAt < strikeCooldownMs) {
      res.json({
        ignored: true,
        cooldown: true,
        strikeCount: team.strikeCount,
        maxStrikes,
        disqualified: false,
        team: sanitizeTeamForParticipant(team),
      });
      return;
    }
    lastTeamStrikeAt.set(team.teamCode, nowMs);

    const updated = applyAntiCheatStrike(
      team,
      stage,
      body.reason || 'Proctoring violation',
      nowMs,
      maxStrikes
    );
    team.strikeCount = updated.strikeCount;
    team.violations = updated.violations;
    team.qualificationStatus = updated.qualificationStatus;
    team.disqualificationReason = updated.disqualificationReason;
    if (updated.disqualified) {
      team.disqualifiedByRank = false;
    }

    if (state.results[team.teamCode]) {
      state.results[team.teamCode].strikeCount = team.strikeCount;
      state.results[team.teamCode].qualificationStatus = team.qualificationStatus;
      state.results[team.teamCode].disqualificationReason = team.disqualificationReason;
    }

    persistState();
    broadcastTeamState(team.teamCode);
    broadcastAdminState();

    res.json({
      strikeCount: team.strikeCount,
      maxStrikes,
      disqualified: updated.disqualified,
      team: sanitizeTeamForParticipant(team),
    });
  });

  app.get('/api/stages/1/questions', (req, res) => {
    const auth = requireParticipant(req, res);
    if (!auth) return;
    if (!assertStage1Allowed(auth.team, res)) return;

    if (!auth.team.stage1StartedAtMs) {
      auth.team.stage1StartedAtMs = state.eventConfig.stage1StartedAtMs || Date.now();
      persistState();
      broadcastTeamState(auth.team.teamCode);
      broadcastAdminState();
    }
    const shuffleQuestions = Boolean(state.eventConfig.shuffleQuestions ?? true);
    const shuffleOptions = Boolean(state.eventConfig.shuffleOptions ?? true);
    res.json({
      questions: getSanitizedStage1QuestionsForTeam(stage1Bank(), auth.team.teamCode, {
        shuffleQuestions,
        shuffleOptions,
      }),
      draftAnswers: mapStage1AnswersToDisplayed(
        auth.team.stage1Draft || {},
        stage1Bank(),
        auth.team.teamCode,
        shuffleOptions
      ),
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
      const checkBatch = validateStage1Answers(body.answers, stage1Bank());
      if (!checkBatch.ok) {
        res.status(400).json({ error: checkBatch.error });
        return;
      }
      Object.assign(incoming, checkBatch.answers);
    }

    const validated = validateStage1Answers(incoming, stage1Bank());
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const shuffleOptions = Boolean(state.eventConfig.shuffleOptions ?? true);
    const originalIncoming = mapStage1AnswersToOriginal(
      validated.answers,
      stage1Bank(),
      auth.team.teamCode,
      shuffleOptions
    );

    const nextDraft: Record<string, number> = {
      ...(auth.team.stage1Draft || {}),
      ...originalIncoming,
    };

    auth.team.stage1Draft = nextDraft;
    schedulePersistState();
    broadcastTeamState(auth.team.teamCode);
    res.json({
      ok: true,
      draftAnswers: mapStage1AnswersToDisplayed(
        nextDraft,
        stage1Bank(),
        auth.team.teamCode,
        shuffleOptions
      ),
    });
  });

  app.post('/api/stages/1/submit', (req, res) => {
    const auth = requireParticipant(req, res);
    if (!auth) return;
    if (!assertStage1Allowed(auth.team, res)) return;

    const team = auth.team;
    if (team.stage1SubmittedAtMs) {
      res.json({ ok: true, alreadySubmitted: true, team: sanitizeTeamForParticipant(team) });
      return;
    }

    const body = (req.body || {}) as { answers?: unknown };
    let submittedAnswers: Record<string, number> = {};
    if (body.answers !== undefined) {
      const validated = validateStage1Answers(body.answers, stage1Bank());
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      submittedAnswers = mapStage1AnswersToOriginal(
        validated.answers,
        stage1Bank(),
        team.teamCode,
        Boolean(state.eventConfig.shuffleOptions ?? true)
      );
    }

    const mergedAnswers: Record<string, number> = {
      ...(team.stage1Draft || {}),
      ...submittedAnswers,
    };

    sealStage1ForTeam(team, mergedAnswers, Date.now());
    persistState();
    broadcastTeamState(team.teamCode);
    broadcastAdminState();
    res.json({ ok: true, team: sanitizeTeamForParticipant(team) });
  });

  // ---- Stage 2: C debugging code MCQs (same engine as Stage 1, separate question set) ----
  app.get('/api/stages/2/questions', (req, res) => {
    const auth = requireParticipant(req, res);
    if (!auth) return;
    if (!assertStage2Allowed(auth.team, res)) return;

    if (!auth.team.stage2StartedAtMs) {
      auth.team.stage2StartedAtMs = state.eventConfig.stage2StartedAtMs || Date.now();
      persistState();
      broadcastTeamState(auth.team.teamCode);
      broadcastAdminState();
    }
    const shuffleQuestions = Boolean(state.eventConfig.shuffleChallenges ?? true);
    const shuffleOptions = Boolean(state.eventConfig.shuffleOptions ?? true);
    res.json({
      questions: getSanitizedStage1QuestionsForTeam(stage2Bank(), auth.team.teamCode, {
        shuffleQuestions,
        shuffleOptions,
      }),
      draftAnswers: mapStage1AnswersToDisplayed(
        auth.team.stage2Answers || {},
        stage2Bank(),
        auth.team.teamCode,
        shuffleOptions
      ),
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
      questionId?: unknown;
      optionIndex?: unknown;
      answers?: unknown;
    };

    const incoming: Record<string, unknown> = {};
    if (body.questionId !== undefined || body.optionIndex !== undefined) {
      if (typeof body.questionId !== 'string') {
        res.status(400).json({ error: 'Invalid Stage 2 questionId.' });
        return;
      }
      incoming[body.questionId] = body.optionIndex;
    }
    if (body.answers !== undefined) {
      const checkBatch = validateStage1Answers(body.answers, stage2Bank());
      if (!checkBatch.ok) {
        res.status(400).json({ error: checkBatch.error });
        return;
      }
      Object.assign(incoming, checkBatch.answers);
    }

    const validated = validateStage1Answers(incoming, stage2Bank());
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const shuffleOptions = Boolean(state.eventConfig.shuffleOptions ?? true);
    const originalIncoming = mapStage1AnswersToOriginal(
      validated.answers,
      stage2Bank(),
      auth.team.teamCode,
      shuffleOptions
    );

    const nextDraft: Record<string, number> = {
      ...(auth.team.stage2Answers || {}),
      ...originalIncoming,
    };

    auth.team.stage2Answers = nextDraft;
    schedulePersistState();
    broadcastTeamState(auth.team.teamCode);
    res.json({
      ok: true,
      draftAnswers: mapStage1AnswersToDisplayed(
        nextDraft,
        stage2Bank(),
        auth.team.teamCode,
        shuffleOptions
      ),
    });
  });

  app.post('/api/stages/2/submit', (req, res) => {
    const auth = requireParticipant(req, res);
    if (!auth) return;
    if (!assertStage2Allowed(auth.team, res)) return;

    const team = auth.team;
    if (team.stage2SubmittedAtMs) {
      res.json({ ok: true, alreadySubmitted: true, team: sanitizeTeamForParticipant(team) });
      return;
    }

    const body = (req.body || {}) as { answers?: unknown };
    let submittedAnswers: Record<string, number> = {};
    if (body.answers !== undefined) {
      const validated = validateStage1Answers(body.answers, stage2Bank());
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      submittedAnswers = mapStage1AnswersToOriginal(
        validated.answers,
        stage2Bank(),
        team.teamCode,
        Boolean(state.eventConfig.shuffleOptions ?? true)
      );
    }

    const mergedAnswers: Record<string, number> = {
      ...(team.stage2Answers || {}),
      ...submittedAnswers,
    };

    sealStage2ForTeam(team, mergedAnswers, Date.now());
    persistState();
    broadcastTeamState(team.teamCode);
    broadcastAdminState();
    res.json({ ok: true, team: sanitizeTeamForParticipant(team) });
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

  app.post('/api/admin/teams/:teamCode/reset-pin', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const team = state.teams[req.params.teamCode];
    if (!team) {
      res.status(404).json({ error: 'Squad not found.' });
      return;
    }
    team.joinPin = generateJoinPin();
    persistState();
    broadcastTeamState(team.teamCode);
    broadcastAdminState();
    res.json({ ok: true, joinPin: team.joinPin, team });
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

    const maxStrikes = getMaxStrikes();
    team.qualificationStatus = body.qualificationStatus;
    team.disqualifiedByRank = false;
    if (body.qualificationStatus === 'DISQUALIFIED') {
      team.disqualificationReason = body.reason?.trim() || 'Disqualified by Admin.';
    } else {
      team.disqualificationReason = null;
      if (body.qualificationStatus === 'QUALIFIED' && team.strikeCount >= maxStrikes) {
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
    const body = (req.body || {}) as { restart?: boolean };
    if (state.eventConfig.phase === 'stage1' && !body.restart) {
      res.status(409).json({
        error: 'Stage 1 is already running. Use Restart Stage 1 to reset timers.',
      });
      return;
    }
    if (
      (state.eventConfig.phase === 'stage2' || state.eventConfig.phase === 'completed') &&
      !body.restart
    ) {
      res.status(409).json({
        error: `Cannot start Stage 1 from ${state.eventConfig.phase} phase. Return to Waiting room first or pass restart: true.`,
      });
      return;
    }

    const maxStrikes = getMaxStrikes();
    const nowMs = Date.now();
    state.eventConfig.phase = 'stage1';
    state.eventConfig.stage1StartedAtMs = nowMs;
    state.eventConfig.updatedAt = new Date(nowMs).toISOString();

    for (const team of Object.values(state.teams)) {
      if (
        team.accessGranted &&
        team.qualificationStatus !== 'DISQUALIFIED' &&
        team.strikeCount < maxStrikes &&
        !team.stage1SubmittedAtMs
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

    const body = (req.body || {}) as { topPercent?: number };
    const topPercent =
      typeof body.topPercent === 'number' && Number.isFinite(body.topPercent)
        ? Math.max(0, Math.min(100, Math.round(body.topPercent)))
        : state.eventConfig.stage1CutoffPercent ?? DEFAULT_STAGE1_CUTOFF_PERCENT;

    const maxStrikes = getMaxStrikes();
    const nowMs = Date.now();
    state.eventConfig.stage1CutoffPercent = topPercent;
    state.eventConfig.phase = 'stage1_ended';
    state.eventConfig.updatedAt = new Date(nowMs).toISOString();

    const allTeams = Object.values(state.teams);
    for (const team of allTeams) {
      if (
        !team.stage1SubmittedAtMs &&
        team.qualificationStatus !== 'DISQUALIFIED' &&
        team.strikeCount < maxStrikes &&
        team.stage1Draft &&
        Object.keys(team.stage1Draft).length > 0
      ) {
        sealStage1ForTeam(team, team.stage1Draft, nowMs);
      }
    }

    const verdicts = evaluateStage1TopPercentQualification(
      allTeams,
      topPercent,
      maxStrikes,
      state.eventConfig.stage1StartedAtMs
    );
    let totalEligible = 0;
    let qualifyCount = 0;

    for (const team of allTeams) {
      const verdict = verdicts.get(team.teamCode);
      if (!verdict) continue;
      totalEligible = verdict.totalEligible;
      qualifyCount = verdict.qualifyCount;
      team.qualificationStatus = verdict.status;
      team.disqualificationReason = verdict.reason;
      team.disqualifiedByRank = verdict.disqualifiedByRank;

      if (state.results[team.teamCode]) {
        state.results[team.teamCode].qualificationStatus = team.qualificationStatus;
        state.results[team.teamCode].strikeCount = team.strikeCount;
        state.results[team.teamCode].disqualificationReason = team.disqualificationReason;
      }
    }

    persistState();
    broadcastAll();
    res.json({ ok: true, eventConfig: state.eventConfig, topPercent, totalEligible, qualifyCount });
  });

  app.post('/api/admin/stage2/start', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    if (state.eventConfig.phase !== 'stage1_ended') {
      res.status(409).json({
        error: 'Finalize Stage 1 first before starting Stage 2.',
      });
      return;
    }
    if (stage2Total() === 0) {
      res.status(409).json({ error: 'Add at least one active Stage 2 question first.' });
      return;
    }

    const maxStrikes = getMaxStrikes();
    const nowMs = Date.now();
    state.eventConfig.phase = 'stage2';
    state.eventConfig.stage2StartedAtMs = nowMs;
    state.eventConfig.updatedAt = new Date(nowMs).toISOString();

    for (const team of Object.values(state.teams)) {
      if (
        team.accessGranted &&
        team.qualificationStatus === 'QUALIFIED' &&
        team.strikeCount < maxStrikes &&
        !team.stage2SubmittedAtMs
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
    if (state.eventConfig.phase !== 'stage2') {
      res.status(409).json({
        error: 'Stage 2 can only be ended while Stage 2 is active.',
      });
      return;
    }

    const maxStrikes = getMaxStrikes();
    const nowMs = Date.now();
    state.eventConfig.phase = 'completed';
    state.eventConfig.updatedAt = new Date(nowMs).toISOString();
    broadcastAll();

    for (const team of Object.values(state.teams)) {
      if (
        team.qualificationStatus === 'QUALIFIED' &&
        team.strikeCount < maxStrikes &&
        team.stage1SubmittedAtMs &&
        !team.stage2SubmittedAtMs &&
        team.stage2Answers &&
        Object.keys(team.stage2Answers).length > 0
      ) {
        sealStage2ForTeam(team, team.stage2Answers, nowMs);
      }
    }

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
    if (body.phase !== 'waiting' && body.phase !== 'completed') {
      res.status(400).json({
        error:
          'Direct phase override only supports waiting or completed. Use the Stage 1 / Stage 2 start and finalize endpoints to run stages.',
      });
      return;
    }
    const nowMs = Date.now();
    state.eventConfig.phase = body.phase;
    if (body.phase === 'waiting') {
      state.eventConfig.stage1StartedAtMs = null;
      state.eventConfig.stage2StartedAtMs = null;
      for (const team of Object.values(state.teams)) {
        if (!team.stage1SubmittedAtMs) team.stage1StartedAtMs = null;
        if (!team.stage2SubmittedAtMs) team.stage2StartedAtMs = null;
      }
    }
    state.eventConfig.updatedAt = new Date(nowMs).toISOString();
    persistState();
    broadcastAll();
    res.json({ ok: true, eventConfig: state.eventConfig });
  });

  app.post('/api/admin/timer/extend', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const body = (req.body || {}) as { stage?: number; addMinutes?: number };
    const stage: 1 | 2 = body.stage === 2 ? 2 : 1;
    const addMinutes = clampInt(body.addMinutes, 1, 60, 5);
    const addSec = addMinutes * 60;
    if (stage === 1) {
      state.eventConfig.stage1DurationSec = Math.min(
        600 * 60,
        (state.eventConfig.stage1DurationSec || 1800) + addSec
      );
    } else {
      state.eventConfig.stage2DurationSec = Math.min(
        600 * 60,
        (state.eventConfig.stage2DurationSec || 2700) + addSec
      );
    }
    state.eventConfig.updatedAt = new Date().toISOString();
    persistState();
    broadcastAll();
    res.json({ ok: true, eventConfig: state.eventConfig });
  });

  app.post('/api/admin/regrade', async (req, res, next) => {
    try {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      const body = (req.body || {}) as { stage?: number };
      if (body.stage !== 1 && body.stage !== 2) {
        res.status(400).json({ error: 'Specify stage: 1 or 2 to regrade.' });
        return;
      }

      let regradedCount = 0;
      const totalCasesDefault = stage2Total();

      if (body.stage === 1) {
        for (const team of Object.values(state.teams)) {
          if (!team.stage1SubmittedAtMs) continue;
          const existing = state.results[team.teamCode];
          const startMs = team.stage1StartedAtMs || state.eventConfig.stage1StartedAtMs || team.stage1SubmittedAtMs;
          const elapsedMs = existing?.stage1ElapsedMs ?? Math.max(0, team.stage1SubmittedAtMs - startMs);
          const { score, correctCount } = gradeStage1(
            team.stage1Draft || {},
            elapsedMs,
            state.eventConfig.stage1DurationSec,
            stage1Bank(),
            state.eventConfig.stage1SpeedBonus ?? 0
          );
          const proof = signStageScore(1, team.teamCode, score, elapsedMs, HMAC_SECRET);
          team.stage1Score = score;

          const stage2Part = existing?.stage2SubmittedAtMs
            ? {
                score: existing.stage2Score,
                passedCount: existing.stage2PassedCount,
                totalCases: existing.stage2TotalCases,
                elapsedMs: existing.stage2ElapsedMs,
                submittedAtMs: existing.stage2SubmittedAtMs,
                proof: existing.stage2Proof,
              }
            : undefined;

          state.results[team.teamCode] = buildStageResultRecord(
            team,
            {
              score,
              correctCount,
              elapsedMs,
              submittedAtMs: team.stage1SubmittedAtMs,
              proof,
            },
            stage2Part,
            totalCasesDefault
          );
          regradedCount += 1;
        }
      } else {
        for (const team of Object.values(state.teams)) {
          if (!team.stage2SubmittedAtMs) continue;
          const existing = state.results[team.teamCode];
          const startMs = team.stage2StartedAtMs || state.eventConfig.stage2StartedAtMs || team.stage2SubmittedAtMs;
          const elapsedMs = existing?.stage2ElapsedMs ?? Math.max(0, team.stage2SubmittedAtMs - startMs);
          const graded = gradeStage1(
            team.stage2Answers || {},
            elapsedMs,
            state.eventConfig.stage2DurationSec,
            stage2Bank(),
            state.eventConfig.stage2SpeedBonus ?? 0
          );
          const proof = signStageScore(2, team.teamCode, graded.score, elapsedMs, HMAC_SECRET);
          team.stage2Score = graded.score;

          const s1Score = team.stage1Score ?? existing?.stage1Score ?? 0;
          const s1Elapsed = existing?.stage1ElapsedMs ?? 0;
          const s1Correct = existing?.stage1CorrectCount ?? 0;
          const s1Submitted = existing?.stage1SubmittedAtMs ?? team.stage1SubmittedAtMs ?? team.stage2SubmittedAtMs;
          const s1Proof = existing?.stage1Proof || signStageScore(1, team.teamCode, s1Score, s1Elapsed, HMAC_SECRET);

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
              passedCount: graded.correctCount,
              totalCases: totalCasesDefault,
              elapsedMs,
              submittedAtMs: team.stage2SubmittedAtMs,
              proof,
            },
            totalCasesDefault
          );
          regradedCount += 1;
        }
      }

      persistState();
      broadcastAll();
      res.json({ ok: true, stage: body.stage, regradedCount });
    } catch (err) {
      next(err);
    }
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
    const resolvedStage: 1 | 2 =
      raw.stage === undefined
        ? existing
          ? questionStage(existing)
          : 1
        : Number(raw.stage) === 2
          ? 2
          : 1;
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
        points: clampInt(raw.points, 0, 10_000, resolvedStage === 1 ? 1 : 50),
        negativePoints: clampInt(raw.negativePoints, 0, 10_000, 0),
        explanation: str(raw.explanation, 2000),
        lockOptions: raw.lockOptions === undefined ? Boolean(existing?.lockOptions) : Boolean(raw.lockOptions),
        stage: resolvedStage,
        code:
          raw.code === undefined
            ? (existing?.code ?? null)
            : str(raw.code, SCHEMA_LIMITS.questionCodeMaxLength).replace(/\r\n/g, '\n').replace(/\s+$/, '') || null,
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
    if (kind === 'question' && (state.eventConfig.phase === 'stage1' || state.eventConfig.phase === 'stage2')) {
      const n = state.eventConfig.phase === 'stage1' ? 1 : 2;
      return `Stage ${n} is live. You can edit text, but adding, removing or (de)activating questions must wait until it ends.`;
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
    const liveStage = state.eventConfig.phase === 'stage1' ? 1 : state.eventConfig.phase === 'stage2' ? 2 : 0;
    if (existing && liveStage && existing.options.length !== parsed.doc.options.length) {
      res.status(409).json({ error: `Stage ${liveStage} is live: you can reword options but not add or remove them.` });
      return;
    }
    if (existing && liveStage && Boolean(existing.lockOptions) !== Boolean(parsed.doc.lockOptions)) {
      res.status(409).json({
        error: `Stage ${liveStage} is live: cannot change option-order locking until it ends.`,
      });
      return;
    }
    if (existing && liveStage && questionStage(existing) !== questionStage(parsed.doc)) {
      res.status(409).json({ error: `Stage ${liveStage} is live: cannot move a question to another stage until it ends.` });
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
    const body = (req.body || {}) as { questions?: unknown; replace?: boolean; replaceStage?: unknown };
    if (!Array.isArray(body.questions) || body.questions.length === 0) {
      res.status(400).json({ error: 'Paste a JSON array of questions.' });
      return;
    }
    // replace = wipe the whole bank; replaceStage = wipe only that stage's questions.
    const replaceStage = Number(body.replaceStage) === 1 ? 1 : Number(body.replaceStage) === 2 ? 2 : null;
    const base = body.replace
      ? []
      : replaceStage
        ? state.questions.filter((q) => questionStage(q) !== replaceStage)
        : state.questions;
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

  app.post('/api/admin/questions/import-pdf', (req, res, next) => {
    if (!requireAdmin(req, res)) return;
    const locked = bankLockedReason('question');
    if (locked) {
      res.status(409).json({ error: locked });
      return;
    }
    pdfUpload.single('file')(req, res, async (uploadErr) => {
      try {
        if (uploadErr) {
          if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
            res.status(413).json({ error: 'PDF file exceeds the 15 MB upload limit.' });
            return;
          }
          res.status(400).json({ error: uploadErr instanceof Error ? uploadErr.message : 'PDF upload failed.' });
          return;
        }
        const file = req.file;
        if (!file || !file.buffer || file.buffer.length === 0) {
          res.status(400).json({ error: 'Select a PDF file to upload (field name: file).' });
          return;
        }
        const mime = String(file.mimetype || '').toLowerCase();
        const isPdfMime =
          mime === 'application/pdf' ||
          mime === 'application/x-pdf' ||
          (mime === 'application/octet-stream' && String(file.originalname || '').toLowerCase().endsWith('.pdf'));
        if (!isPdfMime) {
          res.status(400).json({ error: 'Only PDF files (.pdf / application/pdf) are allowed.' });
          return;
        }
        const preview = await extractQuestionsFromPdfBuffer(
          file.buffer,
          state.questions,
          options.pdfExtractOptions
        );
        res.json(preview);
      } catch (err) {
        if (err instanceof PdfImportError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        next(err);
      }
    });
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
    if (cfg.phase === 'stage1' || cfg.phase === 'stage2') {
      const liveNo = cfg.phase === 'stage1' ? 1 : 2;
      if (
        'shuffleOptions' in body &&
        Boolean(body.shuffleOptions) !== Boolean(cfg.shuffleOptions ?? true)
      ) {
        res.status(409).json({
          error: `Cannot change option shuffling while Stage ${liveNo} is live.`,
        });
        return;
      }
      if (
        'shuffleQuestions' in body &&
        Boolean(body.shuffleQuestions) !== Boolean(cfg.shuffleQuestions ?? true)
      ) {
        res.status(409).json({
          error: `Cannot change question shuffling while Stage ${liveNo} is live.`,
        });
        return;
      }
    }
    let nextAccessCode: string | undefined;
    if ('accessCode' in body) {
      const code = str(body.accessCode, SCHEMA_LIMITS.accessCodeMaxLength).trim().toUpperCase();
      if (code.length < 4) {
        res.status(400).json({ error: 'Access code must be at least 4 characters.' });
        return;
      }
      nextAccessCode = code;
    }
    if ('stage1DurationMin' in body) cfg.stage1DurationSec = clampInt(body.stage1DurationMin, 1, 600, 30) * 60;
    if ('stage2DurationMin' in body) cfg.stage2DurationSec = clampInt(body.stage2DurationMin, 1, 600, 45) * 60;
    if ('stage1CutoffScore' in body) cfg.stage1CutoffScore = clampInt(body.stage1CutoffScore, -100_000, 1_000_000, DEFAULT_STAGE1_CUTOFF);
    if ('stage1CutoffPercent' in body) cfg.stage1CutoffPercent = clampInt(body.stage1CutoffPercent, 0, 100, DEFAULT_STAGE1_CUTOFF_PERCENT);
    if ('maxTeams' in body) cfg.maxTeams = clampInt(body.maxTeams, 0, 10_000, 0);
    if ('shuffleQuestions' in body) cfg.shuffleQuestions = Boolean(body.shuffleQuestions);
    if ('shuffleOptions' in body) cfg.shuffleOptions = Boolean(body.shuffleOptions);
    if ('shuffleChallenges' in body) cfg.shuffleChallenges = Boolean(body.shuffleChallenges);
    if ('maxStrikes' in body) cfg.maxStrikes = clampInt(body.maxStrikes, 1, 20, SCHEMA_LIMITS.maxStrikes);
    if ('stage1SpeedBonus' in body) cfg.stage1SpeedBonus = clampInt(body.stage1SpeedBonus, 0, 100_000, 0);
    if ('stage2SpeedBonus' in body) cfg.stage2SpeedBonus = clampInt(body.stage2SpeedBonus, 0, 100_000, 0);
    if (nextAccessCode !== undefined) cfg.accessCode = nextAccessCode;
    cfg.updatedAt = new Date().toISOString();
    persistState();
    broadcastAll();
    res.json({ ok: true, eventConfig: cfg });
  });

  app.get('/api/admin/results/details', (req, res, next) => {
    try {
      if (!requireAdmin(req, res)) return;
      const questions = activeQuestions(state.questions);
      const s1Questions = questions.filter((q) => questionStage(q) === 1);
      const teams = Object.values(state.teams).sort((a, b) => a.createdAt.localeCompare(b.createdAt));

      const questionStats: QuestionAccuracyStat[] = questions.map((q) => {
        const stage = questionStage(q);
        const optionCounts = Array.from({ length: q.options.length }, () => 0);
        let answeredCount = 0;
        let correctCount = 0;
        for (const t of teams) {
          const submitted = stage === 1 ? t.stage1SubmittedAtMs : t.stage2SubmittedAtMs;
          if (!submitted) continue;
          const picked = stage === 1 ? t.stage1Draft?.[q.id] : t.stage2Answers?.[q.id];
          if (typeof picked === 'number' && picked >= 0 && picked < q.options.length) {
            answeredCount += 1;
            optionCounts[picked] += 1;
            if (picked === q.correctIndex) correctCount += 1;
          }
        }
        return {
          questionId: q.id,
          stage,
          position: q.position,
          category: q.category,
          prompt: q.prompt,
          options: q.options,
          correctIndex: q.correctIndex,
          answeredCount,
          correctCount,
          accuracyPct: answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : 0,
          optionCounts,
        };
      });

      const stage1Matrix = teams.map((t) => {
        const answers: Record<string, number | null> = {};
        for (const q of s1Questions) {
          const val = t.stage1Draft?.[q.id];
          answers[q.id] = typeof val === 'number' ? val : null;
        }
        return {
          teamCode: t.teamCode,
          teamName: t.teamName,
          answers,
        };
      });

      const payload: AdminResultsDetailsResponse = {
        questionStats,
        stage1Matrix,
        stage2PerTest: [],
      };
      res.json(payload);
    } catch (err) {
      next(err);
    }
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
      const describe = (bank: McqQuestionDoc[], answers: Record<string, number>) =>
        activeQuestions(bank).map((q) => {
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
      const stage1 = describe(stage1Bank(), team.stage1Draft || {});
      const stage2Mcq = describe(stage2Bank(), team.stage2Answers || {});

      const detail: TeamDetail = { team, result: state.results[team.teamCode] || null, stage1, stage2: [], stage2Mcq };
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
          disqualifiedByRank: false,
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
          stage2Answers: {},
        } satisfies Partial<TeamDoc>);
      }
    }
    persistState();
    broadcastAll();
    res.json({ ok: true });
  });

  app.get('/api/admin/storage', (req, res) => {
    if (!requireAdmin(req, res)) return;
    res.json({ storage: store.kind, dbStatus: store.getStatus(), multiInstanceConflict });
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

  const close = () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (participantBroadcastTimer) {
      clearTimeout(participantBroadcastTimer);
      participantBroadcastTimer = null;
    }
    if (adminBroadcastTimer) {
      clearTimeout(adminBroadcastTimer);
      adminBroadcastTimer = null;
    }
    for (const c of participantStreams) c.res.end();
    participantStreams.clear();
    for (const r of adminStreams) r.end();
    adminStreams.clear();
  };

  const releaseLock = async () => {
    if (store.releaseRuntimeLock) {
      await store.releaseRuntimeLock(instanceId);
    }
  };

  return { app, ready, store, close, releaseLock };
}
