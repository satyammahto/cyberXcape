import test from 'node:test';
import assert from 'node:assert/strict';
import {
  type AdminTokenPayload,
  type ParticipantTokenPayload,
  applyAntiCheatStrike,
  createSlidingWindowRateLimiter,
  evaluateStage1TopPercentQualification,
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
import {
  STAGE1_QUESTIONS,
  STAGE2_CHALLENGES,
  getOptionPermutation,
  getSanitizedStage1QuestionsForTeam,
  mapStage1AnswersToDisplayed,
  mapStage1AnswersToOriginal,
} from './challenges.ts';
import { SupabaseStore, normalizeSupabaseUrl, parseMissingColumnError } from './store.ts';
import {
  classifyHiddenReturn,
  shouldRequireFullscreen,
} from '../src/hooks/useAntiCheat.ts';
import type { EventConfigDoc, McqQuestionDoc, StageResultDoc, TeamDoc } from '../src/types/cyberxcape.ts';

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

test('Stage 1 grading defaults to raw points only and supports explicit speed bonus', () => {
  const allCorrect: Record<string, number> = {};
  for (const q of STAGE1_QUESTIONS) {
    allCorrect[q.id] = q.correctIndex;
  }
  const rawFast = gradeStage1(allCorrect, 60_000, 1800);
  const rawSlow = gradeStage1(allCorrect, 1_740_000, 1800);
  assert.equal(rawFast.correctCount, 20);
  assert.equal(rawFast.score, 20);
  assert.equal(rawSlow.score, 20);

  const bonusFast = gradeStage1(allCorrect, 60_000, 1800, STAGE1_QUESTIONS, 150);
  const bonusSlow = gradeStage1(allCorrect, 1_740_000, 1800, STAGE1_QUESTIONS, 150);
  assert.ok(bonusFast.score > bonusSlow.score);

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

test('Stage 1 top-percent qualification ranks eligible squads with speed tie-break and excludes DQ/unsubmitted/paused', () => {
  const baseStart = 1_000_000;
  const teams = [
    makeTeam({ teamCode: 'T1', stage1Score: 15, stage1StartedAtMs: baseStart, stage1SubmittedAtMs: baseStart + 60_000 }),
    makeTeam({ teamCode: 'T2', stage1Score: 10, stage1StartedAtMs: baseStart, stage1SubmittedAtMs: baseStart + 30_000 }), // faster tie-break
    makeTeam({ teamCode: 'T3', stage1Score: 10, stage1StartedAtMs: baseStart, stage1SubmittedAtMs: baseStart + 90_000 }), // slower tie-break
    makeTeam({ teamCode: 'T4', stage1Score: 5, stage1StartedAtMs: baseStart, stage1SubmittedAtMs: baseStart + 20_000 }),
    makeTeam({ teamCode: 'T_DQ', stage1Score: 20, strikeCount: 3, qualificationStatus: 'DISQUALIFIED', stage1StartedAtMs: baseStart, stage1SubmittedAtMs: baseStart + 10_000 }),
    makeTeam({ teamCode: 'T_NOSUB', stage1Score: 0, stage1StartedAtMs: baseStart, stage1SubmittedAtMs: null }),
    makeTeam({ teamCode: 'T_PAUSED', stage1Score: 18, accessGranted: false, stage1StartedAtMs: baseStart, stage1SubmittedAtMs: baseStart + 10_000 }),
  ];

  // Top 50% of 4 eligible -> 2 qualify (T1, T2)
  const v50 = evaluateStage1TopPercentQualification(teams, 50, 3, baseStart);
  assert.equal(v50.get('T1')?.status, 'QUALIFIED');
  assert.equal(v50.get('T1')?.rank, 1);
  assert.equal(v50.get('T2')?.status, 'QUALIFIED');
  assert.equal(v50.get('T2')?.rank, 2);
  assert.equal(v50.get('T3')?.status, 'DISQUALIFIED');
  assert.match(v50.get('T3')?.reason || '', /Ranked #3 of 4.*top 50%/i);
  assert.equal(v50.get('T4')?.status, 'DISQUALIFIED');
  assert.equal(v50.get('T_DQ')?.status, 'DISQUALIFIED');
  assert.equal(v50.get('T_NOSUB')?.status, 'DISQUALIFIED');
  assert.equal(v50.get('T_PAUSED')?.status, 'DISQUALIFIED');

  // Odd count: 3 eligible at 50% -> ceil(1.5) = 2 qualify
  const vOdd = evaluateStage1TopPercentQualification(teams.slice(0, 3), 50, 3, baseStart);
  assert.equal(vOdd.get('T1')?.status, 'QUALIFIED');
  assert.equal(vOdd.get('T2')?.status, 'QUALIFIED');
  assert.equal(vOdd.get('T3')?.status, 'DISQUALIFIED');
  assert.equal(vOdd.get('T3')?.qualifyCount, 2);

  // Single eligible at 50% -> ceil(0.5) = 1 qualifies
  const vOne = evaluateStage1TopPercentQualification([teams[3]], 50, 3, baseStart);
  assert.equal(vOne.get('T4')?.status, 'QUALIFIED');
  assert.equal(vOne.get('T4')?.qualifyCount, 1);

  // 0% qualifies none, 100% qualifies all eligible
  const v0 = evaluateStage1TopPercentQualification(teams.slice(0, 4), 0, 3, baseStart);
  assert.equal([...v0.values()].filter((x) => x.status === 'QUALIFIED').length, 0);
  const v100 = evaluateStage1TopPercentQualification(teams.slice(0, 4), 100, 3, baseStart);
  assert.equal([...v100.values()].filter((x) => x.status === 'QUALIFIED').length, 4);

  // Re-running finalize: rank-DQ teams are re-ranked while admin/anti-cheat DQ stays ineligible
  const reRunTeams = [
    makeTeam({ teamCode: 'R1', stage1Score: 20, qualificationStatus: 'QUALIFIED', disqualifiedByRank: false, stage1StartedAtMs: baseStart, stage1SubmittedAtMs: baseStart + 10_000 }),
    makeTeam({ teamCode: 'R2', stage1Score: 15, qualificationStatus: 'QUALIFIED', disqualifiedByRank: false, stage1StartedAtMs: baseStart, stage1SubmittedAtMs: baseStart + 20_000 }),
    makeTeam({ teamCode: 'R3', stage1Score: 10, qualificationStatus: 'DISQUALIFIED', disqualifiedByRank: true, disqualificationReason: 'Ranked #3 of 4 in Stage 1 (outside top 50%, 2 qualified).', stage1StartedAtMs: baseStart, stage1SubmittedAtMs: baseStart + 30_000 }),
    makeTeam({ teamCode: 'R4', stage1Score: 5, qualificationStatus: 'DISQUALIFIED', disqualifiedByRank: true, disqualificationReason: 'Ranked #4 of 4 in Stage 1 (outside top 50%, 2 qualified).', stage1StartedAtMs: baseStart, stage1SubmittedAtMs: baseStart + 40_000 }),
    makeTeam({ teamCode: 'R_ADMIN_DQ', stage1Score: 19, qualificationStatus: 'DISQUALIFIED', disqualifiedByRank: false, disqualificationReason: 'Disqualified by Admin.', stage1StartedAtMs: baseStart, stage1SubmittedAtMs: baseStart + 15_000 }),
  ];
  const v75 = evaluateStage1TopPercentQualification(reRunTeams, 75, 3, baseStart);
  assert.equal(v75.get('R1')?.status, 'QUALIFIED');
  assert.equal(v75.get('R2')?.status, 'QUALIFIED');
  assert.equal(v75.get('R3')?.status, 'QUALIFIED');
  assert.equal(v75.get('R3')?.disqualifiedByRank, false);
  assert.equal(v75.get('R4')?.status, 'DISQUALIFIED');
  assert.equal(v75.get('R4')?.disqualifiedByRank, true);
  assert.equal(v75.get('R_ADMIN_DQ')?.status, 'DISQUALIFIED');
  assert.equal(v75.get('R_ADMIN_DQ')?.disqualifiedByRank, false);
  assert.equal(v75.get('R1')?.totalEligible, 4);
  assert.equal(v75.get('R1')?.qualifyCount, 3);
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
  assert.equal(graded.score, 800);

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

test('normalizeSupabaseUrl strips trailing slashes and paths to origin', () => {
  assert.equal(normalizeSupabaseUrl('https://abc.supabase.co/'), 'https://abc.supabase.co');
  assert.equal(normalizeSupabaseUrl('  https://abc.supabase.co/rest/v1  '), 'https://abc.supabase.co');
  assert.throws(() => normalizeSupabaseUrl('ftp://abc.supabase.co'), /Invalid SUPABASE_URL protocol/i);
  assert.throws(() => normalizeSupabaseUrl('not-a-url'));
});

test('Option shuffling permutation is deterministic, respects lockOptions, and maps indices cleanly', () => {
  const q: McqQuestionDoc = {
    id: 'q_perm',
    position: 1,
    category: 'Security',
    prompt: 'Pick B',
    options: ['Alpha', 'Bravo', 'Charlie', 'Delta'],
    correctIndex: 1,
    points: 50,
    negativePoints: 0,
    explanation: '',
    lockOptions: false,
    isActive: true,
  };
  const p1a = getOptionPermutation('SQUAD01', q, true);
  const p1b = getOptionPermutation('SQUAD01', q, true);
  assert.deepEqual(p1a, p1b);
  assert.equal(p1a.displayedToOriginal.length, 4);
  assert.deepEqual([...p1a.displayedToOriginal].sort(), [0, 1, 2, 3]);

  const lockedPerm = getOptionPermutation('SQUAD01', { ...q, lockOptions: true }, true);
  assert.deepEqual(lockedPerm.displayedToOriginal, [0, 1, 2, 3]);

  const sanitized = getSanitizedStage1QuestionsForTeam([q], 'SQUAD01', {
    shuffleQuestions: false,
    shuffleOptions: true,
  });
  assert.equal(sanitized.length, 1);
  assert.equal('correctIndex' in sanitized[0], false);
  const displayedBravoIdx = sanitized[0].options.indexOf('Bravo');
  assert.notEqual(displayedBravoIdx, -1);

  const orig = mapStage1AnswersToOriginal({ q_perm: displayedBravoIdx }, [q], 'SQUAD01', true);
  assert.equal(orig.q_perm, 1);
  const roundTrip = mapStage1AnswersToDisplayed(orig, [q], 'SQUAD01', true);
  assert.equal(roundTrip.q_perm, displayedBravoIdx);
});

test('applyAntiCheatStrike and qualification respect configurable maxStrikes', () => {
  let team = makeTeam();
  for (let i = 1; i <= 4; i += 1) {
    const res = applyAntiCheatStrike(team, 1, `Strike ${i}`, i * 1000, 5);
    assert.equal(res.disqualified, false);
    assert.equal(res.strikeCount, i);
    team = { ...team, ...res };
  }
  const verdictAt4 = evaluateTeamStage1Qualification(team, 200, 100, 5);
  assert.equal(verdictAt4.status, 'QUALIFIED');

  const fifth = applyAntiCheatStrike(team, 1, 'Strike 5', 5000, 5);
  assert.equal(fifth.disqualified, true);
  assert.equal(fifth.strikeCount, 5);
  assert.match(fifth.disqualificationReason || '', /5 strikes/i);
});

test('parseMissingColumnError extracts PostgREST PGRST204 and Postgres 42703 column names', () => {
  assert.deepEqual(
    parseMissingColumnError(
      "Could not find the 'max_strikes' column of 'arena_settings' in the schema cache"
    ),
    { table: 'arena_settings', column: 'max_strikes' }
  );
  assert.deepEqual(
    parseMissingColumnError('column "join_pin" of relation "arena_teams" does not exist'),
    { table: 'arena_teams', column: 'join_pin' }
  );
  assert.deepEqual(
    parseMissingColumnError('column "lock_options" does not exist', 'arena_questions'),
    { table: 'arena_questions', column: 'lock_options' }
  );
  assert.equal(parseMissingColumnError('network timeout'), null);
});

test('SupabaseStore gracefully strips missing schema columns so remaining columns and tables still save', async () => {
  const missingByTable: Record<string, Set<string>> = {
    arena_settings: new Set(['max_strikes', 'shuffle_options']),
    arena_teams: new Set(['join_pin']),
  };
  const writtenTables: Array<{ table: string; cols: string[] }> = [];

  const mockClient = {
    from(table: string) {
      return {
        async upsert(rows: Record<string, unknown>[]) {
          const disallowed = missingByTable[table];
          if (disallowed && rows.length > 0) {
            for (const col of disallowed) {
              if (rows.some((r) => col in r)) {
                return {
                  error: {
                    message: `Could not find the '${col}' column of '${table}' in the schema cache`,
                  },
                };
              }
            }
          }
          writtenTables.push({ table, cols: rows[0] ? Object.keys(rows[0]) : [] });
          return { error: null };
        },
      };
    },
  };

  const store = new SupabaseStore(
    'https://example.supabase.co',
    'service-key',
    mockClient as unknown as ConstructorParameters<typeof SupabaseStore>[2]
  );

  const eventConfig: EventConfigDoc = {
    phase: 'waiting',
    stage1DurationSec: 1800,
    stage2DurationSec: 2700,
    stage1CutoffScore: 100,
    accessCode: 'CYBER26',
    maxTeams: 0,
    shuffleQuestions: true,
    shuffleOptions: true,
    shuffleChallenges: true,
    maxStrikes: 3,
    stage1SpeedBonus: 150,
    stage2SpeedBonus: 200,
    stage1StartedAtMs: null,
    stage2StartedAtMs: null,
  };

  const team = makeTeam({ joinPin: '4821' });
  store.save(
    {
      eventConfig,
      branding: { collegeLogoUrl: null, spcaLogoUrl: null },
      teams: { [team.teamCode]: team },
      results: {},
      questions: [],
      challenges: [],
    },
    { immediate: true }
  );

  await store.flush();

  const status = store.getStatus();
  assert.equal(status.pendingWrites, 0);
  assert.match(status.lastError || '', /arena_settings\.max_strikes/);
  assert.match(status.lastError || '', /arena_teams\.join_pin/);
  assert.ok(writtenTables.some((w) => w.table === 'arena_settings' && !w.cols.includes('max_strikes')));
  assert.ok(writtenTables.some((w) => w.table === 'arena_teams' && !w.cols.includes('join_pin')));
});

test('All default Stage 1 questions are worth 1 point', () => {
  assert.equal(STAGE1_QUESTIONS.length, 20);
  for (const q of STAGE1_QUESTIONS) {
    assert.equal(q.points, 1, `Expected ${q.id} to be worth 1 point, got ${q.points}`);
  }
});

test('SupabaseStore.releaseRuntimeLock deletes only matching instance_id row', async () => {
  const filters: Array<[string, unknown]> = [];
  let deleted = false;
  const mockClient = {
    from(table: string) {
      assert.equal(table, 'arena_runtime');
      return {
        delete() {
          deleted = true;
          const chain = {
            eq(col: string, val: unknown) {
              filters.push([col, val]);
              return chain;
            },
          };
          return chain;
        },
      };
    },
  };
  const store = new SupabaseStore(
    'https://example.supabase.co',
    'service-key',
    mockClient as unknown as ConstructorParameters<typeof SupabaseStore>[2]
  );
  await store.releaseRuntimeLock('abc123def456');
  assert.equal(deleted, true);
  assert.deepEqual(filters, [
    ['id', 1],
    ['instance_id', 'abc123def456'],
  ]);
});

test('shouldRequireFullscreen enforces fullscreen only on desktop browsers supporting the Fullscreen API', () => {
  const baseDesktop = {
    hasDocument: true,
    fullscreenEnabled: true,
    hasRequestFullscreen: true,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
    platform: 'Win32',
    maxTouchPoints: 0,
    coarsePointerOnly: false,
  };
  assert.equal(shouldRequireFullscreen(baseDesktop), true);
  // Unsupported browser (e.g. iPhone Safari without fullscreenEnabled)
  assert.equal(shouldRequireFullscreen({ ...baseDesktop, fullscreenEnabled: false }), false);
  assert.equal(shouldRequireFullscreen({ ...baseDesktop, hasRequestFullscreen: false }), false);
  // Phone / Android / iOS / Tablet UAs
  assert.equal(
    shouldRequireFullscreen({ ...baseDesktop, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' }),
    false
  );
  assert.equal(
    shouldRequireFullscreen({ ...baseDesktop, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile' }),
    false
  );
  assert.equal(
    shouldRequireFullscreen({ ...baseDesktop, platform: 'MacIntel', maxTouchPoints: 5 }),
    false
  );
  assert.equal(shouldRequireFullscreen({ ...baseDesktop, coarsePointerOnly: true }), false);
});

test('classifyHiddenReturn warns on 1st and 2nd short switch (<2s) and strikes on every 3rd short switch', () => {
  // 1st short switch (<2000ms) -> warning toast
  const r1 = classifyHiddenReturn(1000, 2200, false, 0);
  assert.deepEqual(r1, { outcome: 'short_warning', nextShortSwitchCount: 1 });

  // 2nd short switch -> warning toast
  const r2 = classifyHiddenReturn(3000, 4800, false, r1.nextShortSwitchCount);
  assert.deepEqual(r2, { outcome: 'short_warning', nextShortSwitchCount: 2 });

  // 3rd short switch -> strike
  const r3 = classifyHiddenReturn(5000, 5900, false, r2.nextShortSwitchCount);
  assert.deepEqual(r3, { outcome: 'short_strike', nextShortSwitchCount: 3 });

  // 4th short switch -> warning again, 6th -> strike again
  const r4 = classifyHiddenReturn(7000, 7500, false, r3.nextShortSwitchCount);
  assert.deepEqual(r4, { outcome: 'short_warning', nextShortSwitchCount: 4 });

  // >= 2000ms -> immediate long_strike without incrementing short counter
  const rLong = classifyHiddenReturn(1000, 3000, false, 1);
  assert.deepEqual(rLong, { outcome: 'long_strike', nextShortSwitchCount: 1 });
});


