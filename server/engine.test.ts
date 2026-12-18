import test from 'node:test';
import assert from 'node:assert/strict';
import {
  type AdminTokenPayload,
  type ParticipantTokenPayload,
  applyAntiCheatStrike,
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
import { STAGE1_QUESTIONS, STAGE2_CHALLENGES } from './challenges.ts';
import type { StageResultDoc, TeamDoc } from '../src/types/cyberxcape.ts';

const TEST_SECRET = 'unit-test-hmac-secret-key';

function makeTeam(overrides: Partial<TeamDoc> = {}): TeamDoc {
  return {
    teamCode: 'TEAM01',
    teamName: 'Test Squad',
    teamMode: 'solo',
    memberNames: ['Tester'],
    accessGranted: true,
    qualificationStatus: 'PENDING',
    disqualificationReason: null,
    strikeCount: 0,
    violations: [],
    stage1SubmittedAtMs: 1_700_000_010_000,
    stage1Score: 200,
    createdAt: '2026-12-17T00:00:00.000Z',
    ...overrides,
  };
}

test('HMAC tokens round-trip and reject tampering or wrong kind', () => {
  const now = 1_700_000_000_000;
  const adminToken = signHmacToken(
    { kind: 'admin', adminId: 'ADMIN', iat: now, exp: now + 60_000 },
    TEST_SECRET
  );
  const decoded = verifyHmacToken<AdminTokenPayload>(adminToken, TEST_SECRET, 'admin', now + 1000);
  assert.ok(decoded);
  assert.equal(decoded.adminId, 'ADMIN');

  assert.equal(
    verifyHmacToken<ParticipantTokenPayload>(adminToken, TEST_SECRET, 'participant', now + 1000),
    null
  );
  assert.equal(
    verifyHmacToken<AdminTokenPayload>(adminToken, TEST_SECRET, 'admin', now + 120_000),
    null
  );
  assert.equal(verifyHmacToken<AdminTokenPayload>(`${adminToken}tamper`, TEST_SECRET, 'admin', now + 1000), null);
});

test('Stage 1 grading calculates accuracy and speed bonus', () => {
  const allCorrect: Record<string, number> = {};
  for (const q of STAGE1_QUESTIONS) {
    allCorrect[q.id] = q.correctIndex;
  }
  const fastResult = gradeStage1(allCorrect, 60_000, 1800);
  const slowResult = gradeStage1(allCorrect, 1_740_000, 1800);

  assert.equal(fastResult.correctCount, 15);
  assert.equal(slowResult.correctCount, 15);
  assert.ok(fastResult.score > slowResult.score);

  const zeroResult = gradeStage1({}, 10_000, 1800);
  assert.equal(zeroResult.correctCount, 0);
  assert.equal(zeroResult.score, 0);
});

test('Stage 1 qualification evaluation enforces score cutoff, submission, and 3-strike DQ', () => {
  const qualified = evaluateTeamStage1Qualification(makeTeam({ stage1Score: 200 }), 200, 100);
  assert.equal(qualified.status, 'QUALIFIED');
  assert.equal(qualified.reason, null);

  const lowScore = evaluateTeamStage1Qualification(makeTeam({ stage1Score: 50 }), 50, 100);
  assert.equal(lowScore.status, 'DISQUALIFIED');

  const unsubmitted = evaluateTeamStage1Qualification(
    makeTeam({ stage1SubmittedAtMs: null, stage1Score: 0 }),
    0,
    100
  );
  assert.equal(unsubmitted.status, 'DISQUALIFIED');

  const cheaterHighScore = evaluateTeamStage1Qualification(
    makeTeam({ strikeCount: 3, qualificationStatus: 'DISQUALIFIED', stage1Score: 900 }),
    900,
    100
  );
  assert.equal(cheaterHighScore.status, 'DISQUALIFIED');
});

test('Anti-cheat strike engine increments strikes and disqualifies on 3rd strike', () => {
  let team = makeTeam();
  const s1 = applyAntiCheatStrike(team, 1, 'Tab switch detected', 1000);
  assert.equal(s1.strikeCount, 1);
  assert.equal(s1.disqualified, false);
  assert.equal(s1.qualificationStatus, 'PENDING');
  team = { ...team, ...s1 };

  const s2 = applyAntiCheatStrike(team, 1, 'Window focus lost', 2000);
  assert.equal(s2.strikeCount, 2);
  assert.equal(s2.disqualified, false);
  team = { ...team, ...s2 };

  const s3 = applyAntiCheatStrike(team, 2, 'Copy shortcut blocked', 3000);
  assert.equal(s3.strikeCount, 3);
  assert.equal(s3.disqualified, true);
  assert.equal(s3.qualificationStatus, 'DISQUALIFIED');
  assert.equal(s3.violations.length, 3);
  assert.match(s3.disqualificationReason || '', /3 strikes/i);
});

test('Stage 2 sandbox evaluates valid fix, syntax errors, and infinite loops safely', async () => {
  const c1 = STAGE2_CHALLENGES[0];
  const validCode = `function verifyTokenWindow(issuedAtMs, nowMs, ttlMs) {
    if (!Number.isFinite(issuedAtMs) || !Number.isFinite(nowMs) || !Number.isFinite(ttlMs) || ttlMs <= 0) return false;
    return nowMs >= issuedAtMs && (nowMs - issuedAtMs) < ttlMs;
  }`;
  const passRun = await runJsChallengeTests(c1, validCode, false);
  assert.equal(passRun.passedCount, c1.cases.length);

  const syntaxRun = await runJsChallengeTests(c1, 'function verifyTokenWindow( { broken', true);
  assert.equal(syntaxRun.passedCount, 0);
  assert.ok(syntaxRun.results[0]?.error);

  const loopRun = await runJsChallengeTests(c1, 'function verifyTokenWindow() { while(true){} }', true);
  assert.equal(loopRun.passedCount, 0);
  assert.ok(loopRun.results[0]?.error);
});

test('Stage 2 full grading and HMAC score verification work end to end', async () => {
  const solutions: Record<string, string> = {
    c1: `function verifyTokenWindow(issuedAtMs, nowMs, ttlMs) {
      if (!Number.isFinite(issuedAtMs) || !Number.isFinite(nowMs) || !Number.isFinite(ttlMs) || ttlMs <= 0) return false;
      return nowMs >= issuedAtMs && (nowMs - issuedAtMs) < ttlMs;
    }`,
    c2: `function isValidPrivateIPv4(ip) {
      if (typeof ip !== 'string') return false;
      const parts = ip.split('.');
      if (parts.length !== 4) return false;
      const nums = parts.map((p) => {
        if (!/^(0|[1-9]\\d{0,2})$/.test(p)) return -1;
        const n = Number(p);
        return n >= 0 && n <= 255 ? n : -1;
      });
      if (nums.some((n) => n < 0)) return false;
      return nums[0] === 10 || (nums[0] === 172 && nums[1] >= 16 && nums[1] <= 31) || (nums[0] === 192 && nums[1] === 168);
    }`,
    c3: `function shouldBlockIp(rules, targetIp) {
      for (const rule of rules) {
        if (rule.ip === targetIp || rule.ip === '*') {
          return rule.action === 'deny';
        }
      }
      return true;
    }`,
    c4: `function sanitizeRelativePath(inputPath) {
      if (typeof inputPath !== 'string' || inputPath.includes('\\\\') || inputPath.includes('\\0')) return null;
      const stack = [];
      for (const seg of inputPath.split('/')) {
        if (!seg || seg === '.') continue;
        if (seg === '..') {
          if (stack.length === 0) return null;
          stack.pop();
        } else {
          stack.push(seg);
        }
      }
      return stack.length > 0 ? stack.join('/') : null;
    }`,
  };

  const graded = await gradeStage2(solutions, 120_000, 2700);
  assert.equal(graded.passedCount, graded.totalCases);
  assert.ok(graded.score > 800);

  const proof = signStageScore(2, 'ALPHA1', graded.score, 120_000, TEST_SECRET);
  assert.equal(verifyStageScore(2, 'ALPHA1', graded.score, 120_000, proof, TEST_SECRET), true);
  assert.equal(verifyStageScore(2, 'ALPHA1', graded.score + 1, 120_000, proof, TEST_SECRET), false);
});

test('sortLeaderboard ranks active/qualified above disqualified, then totalScore desc, totalElapsedMs asc', () => {
  const base = {
    teamMode: 'solo' as const,
    memberNames: ['A'],
    qualificationStatus: 'QUALIFIED' as const,
    strikeCount: 0,
    disqualificationReason: null,
    stage1Score: 0,
    stage1CorrectCount: 0,
    stage1ElapsedMs: 0,
    stage1SubmittedAtMs: 0,
    stage1Proof: '',
    stage2Score: 0,
    stage2PassedCount: 0,
    stage2TotalCases: 0,
    stage2ElapsedMs: 0,
    stage2SubmittedAtMs: null,
    stage2Proof: '',
  };
  const list: StageResultDoc[] = [
    { ...base, teamCode: 'T1', teamName: 'Slow High', totalScore: 900, totalElapsedMs: 400_000 },
    {
      ...base,
      teamCode: 'T4',
      teamName: 'DQ High',
      qualificationStatus: 'DISQUALIFIED',
      strikeCount: 3,
      totalScore: 1500,
      totalElapsedMs: 100_000,
    },
    { ...base, teamCode: 'T2', teamName: 'Fast High', totalScore: 900, totalElapsedMs: 250_000 },
    { ...base, teamCode: 'T3', teamName: 'Top Score', totalScore: 1100, totalElapsedMs: 600_000 },
  ];
  const sorted = sortLeaderboard(list);
  assert.deepEqual(
    sorted.map((s) => s.teamCode),
    ['T3', 'T2', 'T1', 'T4']
  );
});

test('isStageDeadlineExceeded enforces duration plus grace window', () => {
  const start = 1_000_000;
  assert.equal(isStageDeadlineExceeded(start, 60, start + 60_000), false);
  assert.equal(isStageDeadlineExceeded(start, 60, start + 75_000), false);
  assert.equal(isStageDeadlineExceeded(start, 60, start + 75_001), true);
  assert.equal(isStageDeadlineExceeded(null, 60, start + 999_999), false);
});

test('validateStage1Answers and validateStage2CodeMap reject bogus keys and out-of-range options', () => {
  assert.equal(validateStage1Answers({ q1: 1, q2: 2 }).ok, true);
  assert.equal(validateStage1Answers({ bogus999: 0 }).ok, false);
  assert.equal(validateStage1Answers({ q1: 99 }).ok, false);
  assert.equal(validateStage1Answers({ q1: -1 }).ok, false);

  const flooded: Record<string, number> = {};
  for (let i = 0; i < 5001; i += 1) flooded[`k${i}`] = 0;
  assert.equal(validateStage1Answers(flooded).ok, false);

  assert.equal(validateStage2CodeMap({ c1: 'function verifyTokenWindow(){}' }).ok, true);
  assert.equal(validateStage2CodeMap({ unknownChallenge: 'x' }).ok, false);
  assert.equal(validateStage2CodeMap({ c1: 123 }).ok, false);
});

test('createSlidingWindowRateLimiter throttles bursts and resets after window', () => {
  const limiter = createSlidingWindowRateLimiter({ maxAttempts: 3, windowMs: 10_000 });
  assert.equal(limiter.check('1.2.3.4', 1000).allowed, true);
  assert.equal(limiter.check('1.2.3.4', 2000).allowed, true);
  assert.equal(limiter.check('1.2.3.4', 3000).allowed, true);

  const blocked = limiter.check('1.2.3.4', 4000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);

  assert.equal(limiter.check('1.2.3.4', 12_000).allowed, true);
});

test('Stage 1 negative marking subtracts for wrong answers only', () => {
  const bank = STAGE1_QUESTIONS.slice(0, 3).map((q) => ({ ...q, points: 10, negativePoints: 4 }));
  const answers: Record<string, number> = {
    [bank[0].id]: bank[0].correctIndex,
    [bank[1].id]: (bank[1].correctIndex + 1) % bank[1].options.length,
  };
  const graded = gradeStage1(answers, 0, 1800, bank, 0);
  assert.equal(graded.correctCount, 1);
  assert.equal(graded.wrongCount, 1);
  assert.equal(graded.score, 6);
});

test('Stage 2 sandbox has no secrets and cannot write files or spawn processes', async () => {
  process.env.SANDBOX_TEST_SECRET = 'should-not-leak';
  const challenge = {
    ...STAGE2_CHALLENGES[0],
    functionName: 'probe',
    cases: [{ name: 'probe', args: [], expected: 'safe' }],
  };
  // Even if code reaches the host realm, the process has an empty env and the permission model.
  const code = `function probe() {
    let p;
    try { p = (0, eval)('process'); } catch { return 'safe'; }
    if (!p) return 'safe';
    if (p.env && p.env.SANDBOX_TEST_SECRET) return 'leaked-env';
    try { p.getBuiltinModule('fs').writeFileSync('/tmp/sandbox-pwned', 'x'); return 'wrote-file'; } catch {}
    try { p.getBuiltinModule('child_process').execSync('true'); return 'spawned'; } catch {}
    return 'safe';
  }`;
  const run = await runJsChallengeTests(challenge, code, false);
  assert.equal(run.results[0]?.actual, JSON.stringify('safe'));
  delete process.env.SANDBOX_TEST_SECRET;
});

test('Default programs ship with reference solutions that pass every hidden test', async () => {
  for (const c of STAGE2_CHALLENGES) {
    const run = await runJsChallengeTests(c, c.referenceSolution, false);
    assert.equal(run.passedCount, c.cases.length, `${c.id} reference solution failed: ${JSON.stringify(run.results)}`);
  }
});
