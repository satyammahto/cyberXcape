import crypto from 'node:crypto';
import {
  type AntiCheatViolation,
  type ChallengeDoc,
  type DiagnosticCaseResult,
  type McqQuestionDoc,
  type QualificationStatus,
  SCHEMA_LIMITS,
  type StageResultDoc,
  type TeamDoc,
} from '../src/types/cyberxcape.ts';
import {
  DEFAULT_STAGE1_QUESTIONS,
  DEFAULT_STAGE2_CHALLENGES,
  activeChallenges,
  activeQuestions,
} from './challenges.ts';
import { runProgramJobs } from './runner.ts';

export interface ParticipantTokenPayload {
  kind: 'participant';
  teamCode: string;
  memberName: string;
  iat: number;
  exp: number;
}

export interface AdminTokenPayload {
  kind: 'admin';
  adminId: string;
  iat: number;
  exp: number;
}

export type TokenPayload = ParticipantTokenPayload | AdminTokenPayload;

export function signHmacToken(payload: TokenPayload, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyHmacToken<T extends TokenPayload>(
  token: string,
  secret: string,
  expectedKind?: T['kind'],
  nowMs: number = Date.now()
): T | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T;
    if (!parsed || typeof parsed.exp !== 'number' || nowMs > parsed.exp) return null;
    if (expectedKind && parsed.kind !== expectedKind) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function signStageScore(
  stage: 1 | 2,
  teamCode: string,
  score: number,
  elapsedMs: number,
  secret: string
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`stage${stage}:${teamCode}:${score}:${elapsedMs}`)
    .digest('hex');
}

export const STAGE_DEADLINE_GRACE_MS = 15_000;

export function isStageDeadlineExceeded(
  startedAtMs: number | null | undefined,
  durationSec: number,
  nowMs: number = Date.now(),
  graceMs: number = STAGE_DEADLINE_GRACE_MS
): boolean {
  if (typeof startedAtMs !== 'number' || !Number.isFinite(startedAtMs)) return false;
  const maxMs = Math.max(1, durationSec) * 1000;
  return nowMs > startedAtMs + maxMs + Math.max(0, graceMs);
}

export function validateStage1Answers(
  raw: unknown,
  bank: McqQuestionDoc[] = DEFAULT_STAGE1_QUESTIONS
): { ok: true; answers: Record<string, number> } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Answers payload must be a valid object.' };
  }
  const questions = activeQuestions(bank);
  const byId = new Map(questions.map((q) => [q.id, q]));
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > questions.length) {
    return { ok: false, error: `Too many answer keys (max ${questions.length}).` };
  }
  const clean: Record<string, number> = {};
  for (const [qId, opt] of entries) {
    const question = byId.get(qId);
    if (!question) {
      return { ok: false, error: `Unknown Stage 1 question ID: ${qId}` };
    }
    if (typeof opt !== 'number' || !Number.isInteger(opt) || opt < 0 || opt >= question.options.length) {
      return { ok: false, error: `Invalid option index for question ${qId}.` };
    }
    clean[qId] = opt;
  }
  return { ok: true, answers: clean };
}

export function validateStage2CodeMap(
  raw: unknown,
  maxBytes: number = SCHEMA_LIMITS.codeSubmissionMaxBytes,
  bank: ChallengeDoc[] = DEFAULT_STAGE2_CHALLENGES
): { ok: true; codeMap: Record<string, string> } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Code payload must be a valid object.' };
  }
  const challenges = activeChallenges(bank);
  const ids = new Set(challenges.map((c) => c.id));
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > challenges.length) {
    return { ok: false, error: `Too many challenge keys (max ${challenges.length}).` };
  }
  const clean: Record<string, string> = {};
  for (const [chId, code] of entries) {
    if (!ids.has(chId)) {
      return { ok: false, error: `Unknown Stage 2 challenge ID: ${chId}` };
    }
    if (typeof code !== 'string') {
      return { ok: false, error: `Code for challenge ${chId} must be a string.` };
    }
    clean[chId] = code.slice(0, maxBytes);
  }
  return { ok: true, codeMap: clean };
}

export function createSlidingWindowRateLimiter(options: {
  maxAttempts: number;
  windowMs: number;
}) {
  const hits = new Map<string, number[]>();
  const { maxAttempts, windowMs } = options;

  return {
    check(key: string, nowMs: number = Date.now()): { allowed: boolean; retryAfterSec: number } {
      const cutoff = nowMs - windowMs;
      const existing = (hits.get(key) || []).filter((ts) => ts > cutoff);

      if (hits.size > 500) {
        for (const [k, list] of hits.entries()) {
          if (list.every((ts) => ts <= cutoff)) hits.delete(k);
        }
      }

      if (existing.length >= maxAttempts) {
        const oldest = existing[0] ?? nowMs;
        const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
        hits.set(key, existing);
        return { allowed: false, retryAfterSec };
      }

      existing.push(nowMs);
      hits.set(key, existing);
      return { allowed: true, retryAfterSec: 0 };
    },
  };
}

export function verifyStageScore(
  stage: 1 | 2,
  teamCode: string,
  score: number,
  elapsedMs: number,
  proof: string,
  secret: string
): boolean {
  if (!proof || typeof proof !== 'string') return false;
  const expected = signStageScore(stage, teamCode, score, elapsedMs, secret);
  const a = Buffer.from(proof, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function speedBonus(elapsedMs: number, durationSec: number, maxBonus: number): number {
  const maxMs = Math.max(1000, durationSec * 1000);
  const clampedElapsed = Math.max(0, Math.min(elapsedMs, maxMs));
  const remainingRatio = Math.max(0, (maxMs - clampedElapsed) / maxMs);
  return Math.round(remainingRatio * Math.max(0, maxBonus));
}

/**
 * Stage 1: +points for a correct answer, -negativePoints for a wrong one,
 * 0 for unanswered (plus optional speed bonus if configured; defaults to 0 / raw points only).
 */
export function gradeStage1(
  answers: Record<string, number>,
  elapsedMs: number,
  durationSec: number,
  bank: McqQuestionDoc[] = DEFAULT_STAGE1_QUESTIONS,
  maxSpeedBonus: number = 0
): { score: number; correctCount: number; wrongCount: number } {
  let baseScore = 0;
  let correctCount = 0;
  let wrongCount = 0;
  for (const q of activeQuestions(bank)) {
    const picked = answers[q.id];
    if (picked === undefined) continue;
    if (picked === q.correctIndex) {
      baseScore += q.points;
      correctCount += 1;
    } else {
      baseScore -= Math.max(0, q.negativePoints || 0);
      wrongCount += 1;
    }
  }
  const bonus = correctCount > 0 ? speedBonus(elapsedMs, durationSec, maxSpeedBonus) : 0;
  return {
    score: baseScore + bonus,
    correctCount,
    wrongCount,
  };
}

export function evaluateTeamStage1Qualification(
  team: TeamDoc,
  stage1Score: number,
  minScore: number,
  maxStrikes: number = SCHEMA_LIMITS.maxStrikes
): { status: QualificationStatus; reason: string | null } {
  const limit = Math.max(1, maxStrikes);
  if (team.strikeCount >= limit || team.qualificationStatus === 'DISQUALIFIED') {
    return {
      status: 'DISQUALIFIED',
      reason:
        team.disqualificationReason || `Disqualified: Anti-cheat limit reached (${limit} strikes)`,
    };
  }
  if (!team.accessGranted) {
    return {
      status: 'DISQUALIFIED',
      reason: 'Squad admission was paused before Stage 1 finalization.',
    };
  }
  if (!team.stage1SubmittedAtMs) {
    return {
      status: 'DISQUALIFIED',
      reason: 'Did not submit Stage 1 before finalization.',
    };
  }
  if (stage1Score < minScore) {
    return {
      status: 'DISQUALIFIED',
      reason: `Score (${stage1Score} pts) below Stage 2 qualification threshold (${minScore} pts).`,
    };
  }
  return { status: 'QUALIFIED', reason: null };
}

export interface Stage1QualificationVerdict {
  status: QualificationStatus;
  reason: string | null;
  disqualifiedByRank: boolean;
  rank: number | null;
  totalEligible: number;
  qualifyCount: number;
}

export function evaluateStage1TopPercentQualification(
  teams: TeamDoc[],
  topPercent: number,
  maxStrikes: number = SCHEMA_LIMITS.maxStrikes,
  defaultStage1StartedAtMs?: number | null
): Map<string, Stage1QualificationVerdict> {
  const limit = Math.max(1, maxStrikes);
  const pct = Number.isFinite(topPercent)
    ? Math.max(0, Math.min(100, Math.round(topPercent)))
    : 50;

  const eligible: TeamDoc[] = [];
  const ineligible = new Map<string, { status: QualificationStatus; reason: string | null }>();

  for (const team of teams) {
    if (
      team.strikeCount >= limit ||
      (team.qualificationStatus === 'DISQUALIFIED' && !team.disqualifiedByRank)
    ) {
      ineligible.set(team.teamCode, {
        status: 'DISQUALIFIED',
        reason:
          team.disqualificationReason || `Disqualified: Anti-cheat limit reached (${limit} strikes)`,
      });
      continue;
    }
    if (!team.accessGranted) {
      ineligible.set(team.teamCode, {
        status: 'DISQUALIFIED',
        reason: 'Squad admission was paused before Stage 1 finalization.',
      });
      continue;
    }
    if (!team.stage1SubmittedAtMs) {
      ineligible.set(team.teamCode, {
        status: 'DISQUALIFIED',
        reason: 'Did not submit Stage 1 before finalization.',
      });
      continue;
    }
    eligible.push(team);
  }

  const elapsedFor = (t: TeamDoc): number => {
    const submitted = t.stage1SubmittedAtMs ?? 0;
    const started = t.stage1StartedAtMs ?? defaultStage1StartedAtMs ?? submitted;
    return Math.max(0, submitted - started);
  };

  eligible.sort((a, b) => {
    const scoreDiff = (b.stage1Score ?? 0) - (a.stage1Score ?? 0);
    if (scoreDiff !== 0) return scoreDiff;
    const elapsedDiff = elapsedFor(a) - elapsedFor(b);
    if (elapsedDiff !== 0) return elapsedDiff;
    const submittedDiff = (a.stage1SubmittedAtMs ?? 0) - (b.stage1SubmittedAtMs ?? 0);
    if (submittedDiff !== 0) return submittedDiff;
    return a.teamCode.localeCompare(b.teamCode);
  });

  const totalEligible = eligible.length;
  const qualifyCount = pct <= 0 ? 0 : Math.ceil((totalEligible * pct) / 100);
  const verdicts = new Map<string, Stage1QualificationVerdict>();

  for (const [code, v] of ineligible) {
    verdicts.set(code, {
      status: v.status,
      reason: v.reason,
      disqualifiedByRank: false,
      rank: null,
      totalEligible,
      qualifyCount,
    });
  }

  eligible.forEach((team, idx) => {
    const rank = idx + 1;
    if (idx < qualifyCount) {
      verdicts.set(team.teamCode, {
        status: 'QUALIFIED',
        reason: null,
        disqualifiedByRank: false,
        rank,
        totalEligible,
        qualifyCount,
      });
    } else {
      verdicts.set(team.teamCode, {
        status: 'DISQUALIFIED',
        reason: `Ranked #${rank} of ${totalEligible} in Stage 1 (outside top ${pct}%, ${qualifyCount} qualified).`,
        disqualifiedByRank: true,
        rank,
        totalEligible,
        qualifyCount,
      });
    }
  });

  return verdicts;
}

export function applyAntiCheatStrike(
  team: TeamDoc,
  stage: 1 | 2,
  reason: string,
  nowMs: number = Date.now(),
  maxStrikes: number = SCHEMA_LIMITS.maxStrikes
): {
  strikeCount: number;
  violations: AntiCheatViolation[];
  qualificationStatus: QualificationStatus;
  disqualificationReason: string | null;
  disqualified: boolean;
} {
  const limit = Math.max(1, maxStrikes);
  const sanitizedReason =
    String(reason || 'Proctoring rule violation')
      .trim()
      .slice(0, SCHEMA_LIMITS.violationReasonMaxLength) || 'Proctoring rule violation';

  const nextViolations: AntiCheatViolation[] = [
    ...(team.violations || []),
    {
      stage,
      reason: sanitizedReason,
      timestamp: nowMs,
      isoTime: new Date(nowMs).toISOString(),
    },
  ];
  const nextCount = Math.min(limit, (team.strikeCount || 0) + 1);
  const reachedLimit = nextCount >= limit;

  return {
    strikeCount: nextCount,
    violations: nextViolations,
    qualificationStatus: reachedLimit ? 'DISQUALIFIED' : team.qualificationStatus,
    disqualificationReason: reachedLimit
      ? `Disqualified: Anti-cheat limit reached (${limit} strikes)`
      : team.disqualificationReason ?? null,
    disqualified: reachedLimit,
  };
}

export interface ChallengeRunOutcome {
  passedCount: number;
  totalCases: number;
  results: DiagnosticCaseResult[];
}

function invalidSubmission(cases: ChallengeDoc['cases']): ChallengeRunOutcome {
  return {
    passedCount: 0,
    totalCases: cases.length,
    results: cases.map((tc) => ({
      name: tc.name,
      passed: false,
      expected: JSON.stringify(tc.expected),
      actual: 'Invalid submission size',
      error: `Code must be between 1 and ${SCHEMA_LIMITS.codeSubmissionMaxBytes} characters.`,
    })),
  };
}

function summarize(results: DiagnosticCaseResult[]): ChallengeRunOutcome {
  return {
    passedCount: results.filter((r) => r.passed).length,
    totalCases: results.length,
    results,
  };
}

/** Runs one program against its sample cases (participant "Test") or all cases (grading). */
export async function runJsChallengeTests(
  challenge: ChallengeDoc,
  userCode: string,
  onlySampleCases: boolean = false
): Promise<ChallengeRunOutcome> {
  const cases = onlySampleCases ? challenge.cases.filter((c) => c.isSample) : challenge.cases;
  const selectedCases = cases.length > 0 ? cases : challenge.cases.slice(0, 2);
  if (!userCode || typeof userCode !== 'string' || userCode.length > SCHEMA_LIMITS.codeSubmissionMaxBytes) {
    return invalidSubmission(selectedCases);
  }
  const [out] = await runProgramJobs([
    { id: challenge.id, code: userCode, functionName: challenge.functionName, cases: selectedCases },
  ]);
  return summarize(out?.results || []);
}

/**
 * Stage 2: each program earns points in proportion to hidden test cases passed,
 * plus a speed bonus (default up to 200) if any case passes. All of a squad's
 * programs run in one sandbox process.
 */
export async function gradeStage2(
  codeMap: Record<string, string>,
  elapsedMs: number,
  durationSec: number,
  bank: ChallengeDoc[] = DEFAULT_STAGE2_CHALLENGES,
  maxSpeedBonus: number = 0
): Promise<{
  score: number;
  passedCount: number;
  totalCases: number;
  perChallenge: Record<string, ChallengeRunOutcome>;
}> {
  const challenges = activeChallenges(bank);
  const perChallenge: Record<string, ChallengeRunOutcome> = {};
  const jobs = [];
  for (const ch of challenges) {
    const code = codeMap[ch.id] || '';
    if (!code || code.length > SCHEMA_LIMITS.codeSubmissionMaxBytes) {
      perChallenge[ch.id] = invalidSubmission(ch.cases);
    } else {
      jobs.push({ id: ch.id, code, functionName: ch.functionName, cases: ch.cases });
    }
  }
  if (jobs.length > 0) {
    const outputs = await runProgramJobs(jobs);
    for (const out of outputs) perChallenge[out.id] = summarize(out.results);
  }

  let score = 0;
  let passedCount = 0;
  let totalCases = 0;
  for (const ch of challenges) {
    const outcome = perChallenge[ch.id];
    totalCases += ch.cases.length;
    passedCount += outcome.passedCount;
    if (ch.cases.length > 0) {
      score += Math.round((outcome.passedCount / ch.cases.length) * ch.points);
    }
  }
  const bonus = passedCount > 0 ? speedBonus(elapsedMs, durationSec, maxSpeedBonus) : 0;
  return { score: score + bonus, passedCount, totalCases, perChallenge };
}

export function countStage2Cases(bank: ChallengeDoc[] = DEFAULT_STAGE2_CHALLENGES): number {
  return activeChallenges(bank).reduce((acc, c) => acc + c.cases.length, 0);
}

export function sortLeaderboard(results: StageResultDoc[]): StageResultDoc[] {
  return [...results].sort((a, b) => {
    if (a.qualificationStatus === 'DISQUALIFIED' && b.qualificationStatus !== 'DISQUALIFIED') return 1;
    if (b.qualificationStatus === 'DISQUALIFIED' && a.qualificationStatus !== 'DISQUALIFIED') return -1;
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    return a.totalElapsedMs - b.totalElapsedMs;
  });
}

export function buildStageResultRecord(
  team: TeamDoc,
  stage1: { score: number; correctCount: number; elapsedMs: number; submittedAtMs: number; proof: string },
  stage2?: {
    score: number;
    passedCount: number;
    totalCases: number;
    elapsedMs: number;
    submittedAtMs: number;
    proof: string;
  },
  stage2TotalCasesDefault: number = countStage2Cases()
): StageResultDoc {
  const s2Score = stage2?.score ?? 0;
  const s2Elapsed = stage2?.elapsedMs ?? 0;
  return {
    teamCode: team.teamCode,
    teamName: team.teamName,
    teamMode: team.teamMode,
    memberNames: team.memberNames,
    qualificationStatus: team.qualificationStatus,
    strikeCount: team.strikeCount || 0,
    disqualificationReason: team.disqualificationReason ?? null,
    stage1Score: stage1.score,
    stage1CorrectCount: stage1.correctCount,
    stage1ElapsedMs: stage1.elapsedMs,
    stage1SubmittedAtMs: stage1.submittedAtMs,
    stage1Proof: stage1.proof,
    stage2Score: s2Score,
    stage2PassedCount: stage2?.passedCount ?? 0,
    stage2TotalCases: stage2?.totalCases ?? stage2TotalCasesDefault,
    stage2ElapsedMs: s2Elapsed,
    stage2SubmittedAtMs: stage2?.submittedAtMs ?? null,
    stage2Proof: stage2?.proof ?? '',
    totalScore: stage1.score + s2Score,
    totalElapsedMs: stage1.elapsedMs + s2Elapsed,
  };
}
