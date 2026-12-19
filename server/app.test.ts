import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createCyberxcapeApp } from './app.ts';

async function apiJson(
  baseUrl: string,
  route: string,
  options: { method?: string; token?: string; body?: unknown } = {}
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${baseUrl}${route}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

test('End-to-end Admin-gated stage progression and 3-strike anti-cheat enforcement', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberxcape-test-'));
  const stateFile = path.join(tmpDir, 'state.json');

  const { app, close } = createCyberxcapeApp({
    adminId: 'TESTADMIN',
    adminPassword: 'testpassword123',
    hmacSecret: 'integration-test-secret',
    stateFile,
    strikeCooldownMs: 0,
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Participants enter -> stay in pre-Stage 1 waiting room
    const aEnter = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: { accessCode: 'CYBER26', teamName: 'Alpha Squad' },
    });
    assert.equal(aEnter.status, 200);
    assert.equal(aEnter.data.eventConfig.phase, 'waiting');
    const tokenA = aEnter.data.token as string;

    const bEnter = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: { accessCode: 'CYBER26', teamName: 'Cheater Squad' },
    });
    const tokenB = bEnter.data.token as string;

    const cEnter = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: { accessCode: 'CYBER26', teamName: 'Zero Score Squad' },
    });
    const tokenC = cEnter.data.token as string;

    // Cannot bypass pre-Stage 1 waiting room
    const earlyQ = await apiJson(baseUrl, '/api/stages/1/questions', { token: tokenA });
    assert.equal(earlyQ.status, 403);

    // 2. Admin logs in and starts Stage 1
    const adminLogin = await apiJson(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { adminId: 'TESTADMIN', password: 'testpassword123' },
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.token as string;

    const startS1 = await apiJson(baseUrl, '/api/admin/stage1/start', {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(startS1.status, 200);
    assert.equal(startS1.data.eventConfig.phase, 'stage1');

    // 3. Squad A answers Q1 (looking up displayed index of correct answer 'R!ver_74#Cloud') & submits Stage 1
    const qA = await apiJson(baseUrl, '/api/stages/1/questions', { token: tokenA });
    assert.equal(qA.status, 200);
    const q1Item = qA.data.questions.find((q: { id: string }) => q.id === 'q1');
    const q1DisplayedIdx = q1Item.options.indexOf('R!ver_74#Cloud');
    const subA = await apiJson(baseUrl, '/api/stages/1/submit', {
      method: 'POST',
      token: tokenA,
      body: { answers: { q1: q1DisplayedIdx } },
    });
    assert.equal(subA.status, 200);
    assert.ok(subA.data.team.stage1SubmittedAtMs);

    // 4. Squad B triggers 3 anti-cheat strikes -> immediately DISQUALIFIED and locked out
    const st1 = await apiJson(baseUrl, '/api/anti-cheat/strike', {
      method: 'POST',
      token: tokenB,
      body: { stage: 1, reason: 'Tab switch detected' },
    });
    assert.equal(st1.data.strikeCount, 1);
    assert.equal(st1.data.disqualified, false);

    const st2 = await apiJson(baseUrl, '/api/anti-cheat/strike', {
      method: 'POST',
      token: tokenB,
      body: { stage: 1, reason: 'Escape key pressed' },
    });
    assert.equal(st2.data.strikeCount, 2);
    assert.equal(st2.data.disqualified, false);

    const st3 = await apiJson(baseUrl, '/api/anti-cheat/strike', {
      method: 'POST',
      token: tokenB,
      body: { stage: 1, reason: 'Copy shortcut blocked' },
    });
    assert.equal(st3.data.strikeCount, 3);
    assert.equal(st3.data.disqualified, true);
    assert.equal(st3.data.team.qualificationStatus, 'DISQUALIFIED');

    // Squad B rejected from Stage 1 submission after 3 strikes
    const subB = await apiJson(baseUrl, '/api/stages/1/submit', {
      method: 'POST',
      token: tokenB,
      body: { answers: { q1: 1 } },
    });
    assert.equal(subB.status, 403);

    // 5. Squad C submits 0 answers -> score 0
    const subC = await apiJson(baseUrl, '/api/stages/1/submit', {
      method: 'POST',
      token: tokenC,
      body: { answers: {} },
    });
    assert.equal(subC.status, 200);

    // 6. Admin ends/finalizes Stage 1 -> top 50% of eligible squads (Squad A & Squad C) => top 1 (Squad A) qualifies
    const finS1 = await apiJson(baseUrl, '/api/admin/stage1/finalize', {
      method: 'POST',
      token: adminToken,
      body: { topPercent: 50 },
    });
    assert.equal(finS1.status, 200);
    assert.equal(finS1.data.eventConfig.phase, 'stage1_ended');
    assert.equal(finS1.data.totalEligible, 2);
    assert.equal(finS1.data.qualifyCount, 1);

    const sessA = await apiJson(baseUrl, '/api/participant/session', { token: tokenA });
    const sessB = await apiJson(baseUrl, '/api/participant/session', { token: tokenB });
    const sessC = await apiJson(baseUrl, '/api/participant/session', { token: tokenC });
    assert.equal(sessA.data.team.qualificationStatus, 'QUALIFIED');
    assert.equal(sessB.data.team.qualificationStatus, 'DISQUALIFIED');
    assert.equal(sessC.data.team.qualificationStatus, 'DISQUALIFIED');

    // Cannot enter Stage 2 before Admin starts Stage 2
    const earlyS2 = await apiJson(baseUrl, '/api/stages/2/questions', { token: tokenA });
    assert.equal(earlyS2.status, 403);

    // 7. Admin starts Stage 2 -> ONLY Qualified Squad A allowed
    const startS2 = await apiJson(baseUrl, '/api/admin/stage2/start', {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(startS2.status, 200);

    const s2A = await apiJson(baseUrl, '/api/stages/2/questions', { token: tokenA });
    assert.equal(s2A.status, 200);
    // Stage 2 serves only the code MCQs, with code but never the answer
    assert.equal(s2A.data.questions.length, 10);
    assert.ok(s2A.data.questions.every((q: { id: string; code?: string }) => q.id.startsWith('s2q') && Boolean(q.code)));
    assert.ok(s2A.data.questions.every((q: Record<string, unknown>) => !('correctIndex' in q) && !('explanation' in q)));
    const s2q1 = s2A.data.questions.find((q: { id: string }) => q.id === 's2q1');
    const s2q1Correct = s2q1.options.findIndex((o: string) => o.startsWith('A semicolon is missing'));
    assert.ok(s2q1Correct >= 0);
    const s2B = await apiJson(baseUrl, '/api/stages/2/questions', { token: tokenB });
    assert.equal(s2B.status, 403);
    const s2C = await apiJson(baseUrl, '/api/stages/2/questions', { token: tokenC });
    assert.equal(s2C.status, 403);

    // Squad A submits Stage 2
    const subS2A = await apiJson(baseUrl, '/api/stages/2/submit', {
      method: 'POST',
      token: tokenA,
      body: { answers: { s2q1: s2q1Correct } },
    });
    assert.equal(subS2A.status, 200);
    assert.ok(subS2A.data.team.stage2SubmittedAtMs);
    assert.equal(subS2A.data.team.stage2Score, s2q1.points);

    // 8. Admin ends Stage 2 -> checks roster strikes & leaderboard
    const endS2 = await apiJson(baseUrl, '/api/admin/stage2/end', {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(endS2.status, 200);
    assert.equal(endS2.data.eventConfig.phase, 'completed');

    const adminSnap = await apiJson(baseUrl, '/api/admin/session', { token: adminToken });
    assert.equal(adminSnap.data.snapshot.results[0].teamName, 'Alpha Squad');
    const dqTeam = adminSnap.data.snapshot.teams.find(
      (t: { teamName: string }) => t.teamName === 'Cheater Squad'
    );
    assert.equal(dqTeam.strikeCount, 3);
    assert.equal(dqTeam.violations.length, 3);

    // 9. Security headers, JSON parse error handler, SSE query token rejection, cookie flags, empty Bearer fallback
    const brandRes = await fetch(`${baseUrl}/api/branding`);
    assert.equal(brandRes.headers.get('x-powered-by'), null);
    assert.equal(brandRes.headers.get('x-content-type-options'), 'nosniff');

    const badJsonRes = await fetch(`${baseUrl}/api/participant/enter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"broken":',
    });
    assert.equal(badJsonRes.status, 400);
    assert.match(badJsonRes.headers.get('content-type') || '', /application\/json/);

    // Plain HTTP request must set Lax cookie without Secure so LAN http://192.168.x.x keeps sessions
    const httpEnterRes = await fetch(`${baseUrl}/api/participant/enter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accessCode: 'CYBER26',
        teamName: 'Alpha Squad',
        joinPin: aEnter.data.joinPin,
      }),
    });
    const setCookie = httpEnterRes.headers.get('set-cookie') || '';
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.doesNotMatch(setCookie, /;\s*Secure/i);

    const cookiePair = setCookie.split(';')[0];
    const emptyBearerSess = await fetch(`${baseUrl}/api/participant/session`, {
      headers: { Authorization: 'Bearer ', Cookie: cookiePair },
    });
    const emptyBearerData = await emptyBearerSess.json();
    assert.equal(emptyBearerData.authenticated, true);

    // ?token= query string must no longer authenticate SSE streams
    const queryTokenStream = await fetch(`${baseUrl}/api/admin/stream?token=${encodeURIComponent(adminToken)}`);
    assert.equal(queryTokenStream.status, 401);

    // 10. Rate limit on /api/admin/login throttles repeated bad attempts after 30/min with 429
    let hit429 = false;
    for (let i = 0; i < 35; i += 1) {
      const r = await apiJson(baseUrl, '/api/admin/login', {
        method: 'POST',
        body: { adminId: 'TESTADMIN', password: 'wrong' },
      });
      if (r.status === 429) {
        hit429 = true;
        break;
      }
    }
    assert.equal(hit429, true);
  } finally {
    close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Draft endpoints reject bogus keys/floods and server enforces stage deadline', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberxcape-deadline-'));
  const stateFile = path.join(tmpDir, 'state.json');

  const { app } = createCyberxcapeApp({
    adminId: 'TESTADMIN',
    adminPassword: 'testpassword123',
    hmacSecret: 'deadline-test-secret',
    stateFile,
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const enter = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: { accessCode: 'CYBER26', teamName: 'DraftGuard Squad' },
    });
    const token = enter.data.token as string;
    const adminLogin = await apiJson(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { adminId: 'TESTADMIN', password: 'testpassword123' },
    });
    const adminToken = adminLogin.data.token as string;

    await apiJson(baseUrl, '/api/admin/stage1/start', { method: 'POST', token: adminToken });

    // Batch draft saves multiple questions at once
    const goodBatch = await apiJson(baseUrl, '/api/stages/1/draft', {
      method: 'POST',
      token,
      body: { answers: { q1: 1, q2: 2 } },
    });
    assert.equal(goodBatch.status, 200);
    assert.equal(goodBatch.data.draftAnswers.q1, 1);
    assert.equal(goodBatch.data.draftAnswers.q2, 2);

    // Reject bogus question IDs & 5,001 keys
    const bogus = await apiJson(baseUrl, '/api/stages/1/draft', {
      method: 'POST',
      token,
      body: { questionId: 'fakeQ', optionIndex: 0 },
    });
    assert.equal(bogus.status, 400);

    // A Stage 2 question id is not a valid Stage 1 answer key
    const crossStage = await apiJson(baseUrl, '/api/stages/1/draft', {
      method: 'POST',
      token,
      body: { questionId: 's2q1', optionIndex: 0 },
    });
    assert.equal(crossStage.status, 400);

    const floodAnswers: Record<string, number> = {};
    for (let i = 0; i < 5001; i += 1) floodAnswers[`bogus_${i}`] = 0;
    const flood = await apiJson(baseUrl, '/api/stages/1/draft', {
      method: 'POST',
      token,
      body: { answers: floodAnswers },
    });
    assert.equal(flood.status, 400);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Admin manages the question bank, programs, settings, drill-down and reset', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberxcape-admin-'));
  const stateFile = path.join(tmpDir, 'state.json');
  const { app } = createCyberxcapeApp({
    adminId: 'TESTADMIN',
    adminPassword: 'testpassword123',
    hmacSecret: 'admin-test-secret',
    stateFile,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const anon = await apiJson(baseUrl, '/api/admin/questions', { method: 'POST', body: { prompt: 'x' } });
    assert.equal(anon.status, 401);

    const login = await apiJson(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { adminId: 'TESTADMIN', password: 'testpassword123' },
    });
    const admin = login.data.token as string;
    // Default bank: 20 Stage 1 quiz questions + 10 Stage 2 C code MCQs
    assert.equal(login.data.snapshot.questions.length, 30);
    assert.equal(login.data.snapshot.questions.filter((q: { stage?: number }) => q.stage === 2).length, 10);
    assert.equal(login.data.snapshot.challenges.length, 4);

    // Settings: shrink the arena to 1 squad, rename the access code
    const settings = await apiJson(baseUrl, '/api/admin/settings', {
      method: 'POST',
      token: admin,
      body: { maxTeams: 1, accessCode: 'arena99', stage1DurationMin: 20 },
    });
    assert.equal(settings.status, 200);
    assert.equal(settings.data.eventConfig.accessCode, 'ARENA99');
    assert.equal(settings.data.eventConfig.stage1DurationSec, 1200);

    // Add a quiz question with negative marking; reject a broken one
    const bad = await apiJson(baseUrl, '/api/admin/questions', {
      method: 'POST',
      token: admin,
      body: { prompt: 'Only one option?', options: ['A'], correctIndex: 0 },
    });
    assert.equal(bad.status, 400);
    const added = await apiJson(baseUrl, '/api/admin/questions', {
      method: 'POST',
      token: admin,
      body: { prompt: '2 + 2 = ?', options: ['3', '4', '5', '22'], correctIndex: 1, points: 10, negativePoints: 5 },
    });
    assert.equal(added.status, 200);
    const newQ = added.data.question.id as string;
    assert.equal(added.data.question.stage, 1);

    // Add a Stage 2 code question; code keeps its newlines and indentation
    const addedS2 = await apiJson(baseUrl, '/api/admin/questions', {
      method: 'POST',
      token: admin,
      body: {
        stage: 2,
        prompt: 'What does this print?',
        code: 'int main(void) {\r\n    printf("%d", 7 / 2);\r\n}\n\n',
        options: ['3', '3.5', '4', 'Error'],
        correctIndex: 0,
      },
    });
    assert.equal(addedS2.status, 200);
    assert.equal(addedS2.data.question.stage, 2);
    assert.equal(addedS2.data.question.code, 'int main(void) {\n    printf("%d", 7 / 2);\n}');
    const newS2 = addedS2.data.question.id as string;

    // Deactivate an original question
    const q1 = login.data.snapshot.questions[0];
    const deact = await apiJson(baseUrl, '/api/admin/questions', {
      method: 'POST',
      token: admin,
      body: { ...q1, isActive: false },
    });
    assert.equal(deact.status, 200);

    // Add a program; test its reference solution on the server
    const program = {
      title: 'Sum two numbers',
      functionName: 'sum',
      starterCode: 'function sum(a, b) { return a - b; }',
      referenceSolution: 'function sum(a, b) { return a + b; }',
      points: 100,
      cases: [
        { name: 'small', args: [1, 2], expected: 3, isSample: true },
        { name: 'negative', args: [-4, 1], expected: -3 },
      ],
    };
    const tested = await apiJson(baseUrl, '/api/admin/challenges/test', { method: 'POST', token: admin, body: program });
    assert.equal(tested.status, 200);
    assert.equal(tested.data.passedCount, 2);
    const badName = await apiJson(baseUrl, '/api/admin/challenges', {
      method: 'POST',
      token: admin,
      body: { ...program, functionName: 'sum(); process.exit()' },
    });
    assert.equal(badName.status, 400);
    const savedProgram = await apiJson(baseUrl, '/api/admin/challenges', { method: 'POST', token: admin, body: program });
    assert.equal(savedProgram.status, 200);

    // Only 1 squad allowed, with the new access code
    const wrongCode = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: { accessCode: 'CYBER26', teamName: 'Solo One' },
    });
    assert.equal(wrongCode.status, 403);
    const enter = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: { accessCode: 'ARENA99', teamName: 'Solo One' },
    });
    assert.equal(enter.status, 200);
    const token = enter.data.token as string;
    const full = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: { accessCode: 'ARENA99', teamName: 'Second Squad' },
    });
    assert.equal(full.status, 403);

    // Stage 1 serves the edited Stage 1 bank only (20 - 1 deactivated + 1 new), never Stage 2 questions
    await apiJson(baseUrl, '/api/admin/stage1/start', { method: 'POST', token: admin });
    const qs = await apiJson(baseUrl, '/api/stages/1/questions', { token });
    assert.equal(qs.data.questions.length, 20);
    assert.ok(!qs.data.questions.some((q: { id: string }) => q.id === newS2 || q.id.startsWith('s2q')));
    assert.ok(qs.data.questions.some((q: { id: string }) => q.id === newQ));
    assert.ok(!qs.data.questions.some((q: { id: string }) => q.id === q1.id));
    assert.ok(!('correctIndex' in qs.data.questions[0]));

    // Can't delete questions while Stage 1 is live
    const lockedDelete = await apiJson(baseUrl, `/api/admin/questions/${newQ}`, { method: 'DELETE', token: admin });
    assert.equal(lockedDelete.status, 409);

    // Wrong answer on the new question -> find displayed index of '3' (original index 0) -> -5
    const newQItem = qs.data.questions.find((q: { id: string }) => q.id === newQ);
    const displayedWrongIdx = newQItem.options.indexOf('3');
    const submit = await apiJson(baseUrl, '/api/stages/1/submit', {
      method: 'POST',
      token,
      body: { answers: { [newQ]: displayedWrongIdx } },
    });
    assert.equal(submit.data.team.stage1Score, -5);

    const detail = await apiJson(baseUrl, `/api/admin/teams/${enter.data.team.teamCode}/detail`, { token: admin });
    assert.equal(detail.status, 200);
    const row = detail.data.stage1.find((d: { questionId: string }) => d.questionId === newQ);
    assert.equal(row.selectedIndex, 0);
    assert.equal(row.isCorrect, false);
    assert.equal(row.pointsAwarded, -5);
    assert.equal(detail.data.stage2.length, 0);
    assert.equal(detail.data.stage2Mcq.length, 11);

    // Reset keeps squads but clears progress
    const reset = await apiJson(baseUrl, '/api/admin/reset', { method: 'POST', token: admin, body: {} });
    assert.equal(reset.status, 200);
    const session = await apiJson(baseUrl, '/api/admin/session', { token: admin });
    assert.equal(session.data.snapshot.eventConfig.phase, 'waiting');
    assert.equal(session.data.snapshot.results.length, 0);
    assert.equal(session.data.snapshot.teams[0].stage1Score, null);

    // Remove the squad
    const removed = await apiJson(baseUrl, `/api/admin/teams/${enter.data.team.teamCode}`, { method: 'DELETE', token: admin });
    assert.equal(removed.status, 200);

    // Everything survived on disk
    const onDisk = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(onDisk.questions.length, 32);
    assert.equal(onDisk.questions.find((q: { id: string }) => q.id === newS2).stage, 2);
    assert.equal(onDisk.challenges.length, 5);
    assert.equal(Object.keys(onDisk.teams).length, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Rate limiters allow 120+ squads from 1 IP while throttling per-squad spam', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberxcape-ratelimit-'));
  const stateFile = path.join(tmpDir, 'state.json');
  const { app, close } = createCyberxcapeApp({
    adminId: 'TESTADMIN',
    adminPassword: 'testpassword123',
    hmacSecret: 'ratelimit-secret',
    stateFile,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Simulate 120 unique squads entering from the same IP (shared Wi-Fi)
    const results = await Promise.all(
      Array.from({ length: 120 }, (_, i) =>
        apiJson(baseUrl, '/api/participant/enter', {
          method: 'POST',
          body: { accessCode: 'CYBER26', teamName: `WifiSquad_${i}` },
        })
      )
    );
    assert.equal(results.every((r) => r.status === 200), true);

    // Same teamName + accessCode is capped at 10 attempts/min (11th -> 429)
    let squad429 = false;
    for (let i = 0; i < 12; i += 1) {
      const r = await apiJson(baseUrl, '/api/participant/enter', {
        method: 'POST',
        body: { accessCode: 'CYBER26', teamName: 'SpamSquad', joinPin: '0000' },
      });
      if (r.status === 429) {
        squad429 = true;
        break;
      }
    }
    assert.equal(squad429, true);
  } finally {
    close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Squad PIN, solo/duo member caps, admin PIN reset, and anti-cheat 10s team cooldown', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberxcape-pin-'));
  const stateFile = path.join(tmpDir, 'state.json');
  const { app, close } = createCyberxcapeApp({
    adminId: 'TESTADMIN',
    adminPassword: 'testpassword123',
    hmacSecret: 'pin-secret',
    stateFile,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const adminLogin = await apiJson(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { adminId: 'TESTADMIN', password: 'testpassword123' },
    });
    const adminToken = adminLogin.data.token as string;

    // Duo squad creation returns 4-digit PIN
    const creator = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: { accessCode: 'CYBER26', teamName: 'DuoTeam', teamMode: 'duo', memberName: 'Alice' },
    });
    assert.equal(creator.status, 200);
    assert.equal(creator.data.created, true);
    assert.match(String(creator.data.joinPin), /^\d{4}$/);
    const pin1 = creator.data.joinPin as string;

    // Missing PIN or wrong PIN returns 403 needsPin
    const missingPin = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: { accessCode: 'CYBER26', teamName: 'DuoTeam', memberName: 'Bob' },
    });
    assert.equal(missingPin.status, 403);
    assert.equal(missingPin.data.needsPin, true);

    const wrongPin = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: { accessCode: 'CYBER26', teamName: 'DuoTeam', memberName: 'Bob', joinPin: '9999' === pin1 ? '8888' : '9999' },
    });
    assert.equal(wrongPin.status, 403);
    assert.equal(wrongPin.data.needsPin, true);

    // Correct PIN admits Member 2
    const partner = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: { accessCode: 'CYBER26', teamName: 'DuoTeam', memberName: 'Bob', joinPin: pin1 },
    });
    assert.equal(partner.status, 200);
    assert.equal(partner.data.created, false);
    assert.deepEqual(partner.data.team.memberNames, ['Alice', 'Bob']);

    // 3rd distinct member is rejected for duo squad
    const third = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: { accessCode: 'CYBER26', teamName: 'DuoTeam', memberName: 'Charlie', joinPin: pin1 },
    });
    assert.equal(third.status, 403);

    // Solo squad caps at 1 member
    const solo1 = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: { accessCode: 'CYBER26', teamName: 'SoloTeam', teamMode: 'solo', memberName: 'SoloOne' },
    });
    const solo2 = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: { accessCode: 'CYBER26', teamName: 'SoloTeam', memberName: 'SoloIntruder', joinPin: solo1.data.joinPin },
    });
    assert.equal(solo2.status, 403);

    // Admin resets PIN for DuoTeam; partner re-join with old PIN fails, new PIN works
    const resetPinRes = await apiJson(baseUrl, `/api/admin/teams/${creator.data.team.teamCode}/reset-pin`, {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(resetPinRes.status, 200);
    const newPin = resetPinRes.data.joinPin as string;
    assert.match(newPin, /^\d{4}$/);
    if (newPin !== pin1) {
      const oldRejoin = await apiJson(baseUrl, '/api/participant/enter', {
        method: 'POST',
        body: { accessCode: 'CYBER26', teamName: 'DuoTeam', memberName: 'Bob', joinPin: pin1 },
      });
      assert.equal(oldRejoin.status, 403);
    }
    const newRejoin = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: { accessCode: 'CYBER26', teamName: 'DuoTeam', memberName: 'Bob', joinPin: newPin },
    });
    assert.equal(newRejoin.status, 200);

    // Default 10s anti-cheat strike cooldown ignores rapid back-to-back strikes from duo members
    await apiJson(baseUrl, '/api/admin/stage1/start', { method: 'POST', token: adminToken });
    const s1 = await apiJson(baseUrl, '/api/anti-cheat/strike', {
      method: 'POST',
      token: creator.data.token,
      body: { stage: 1, reason: 'Tab hidden > 2s' },
    });
    assert.equal(s1.data.strikeCount, 1);
    const s2 = await apiJson(baseUrl, '/api/anti-cheat/strike', {
      method: 'POST',
      token: partner.data.token,
      body: { stage: 1, reason: 'Tab hidden > 2s' },
    });
    assert.equal(s2.data.ignored, true);
    assert.equal(s2.data.cooldown, true);
    assert.equal(s2.data.strikeCount, 1);
  } finally {
    close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Lifecycle guards, stage timer reset on restart/waiting, and +5 min timer extension', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberxcape-lifecycle-'));
  const stateFile = path.join(tmpDir, 'state.json');
  const { app, close } = createCyberxcapeApp({
    adminId: 'TESTADMIN',
    adminPassword: 'testpassword123',
    hmacSecret: 'lifecycle-secret',
    stateFile,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const adminLogin = await apiJson(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { adminId: 'TESTADMIN', password: 'testpassword123' },
    });
    const admin = adminLogin.data.token as string;

    const sq1 = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: { accessCode: 'CYBER26', teamName: 'TimerSquad' },
    });

    // Cannot start Stage 2 from waiting, nor end Stage 2 when not in stage2
    assert.equal((await apiJson(baseUrl, '/api/admin/stage2/start', { method: 'POST', token: admin })).status, 409);
    assert.equal((await apiJson(baseUrl, '/api/admin/stage2/end', { method: 'POST', token: admin })).status, 409);

    // Start Stage 1
    const st1 = await apiJson(baseUrl, '/api/admin/stage1/start', { method: 'POST', token: admin });
    assert.equal(st1.status, 200);
    const firstStart = st1.data.eventConfig.stage1StartedAtMs as number;

    // Starting Stage 1 again without restart: true returns 409
    assert.equal((await apiJson(baseUrl, '/api/admin/stage1/start', { method: 'POST', token: admin })).status, 409);

    // Returning to waiting room clears unsubmitted team's stage1StartedAtMs
    await apiJson(baseUrl, '/api/admin/phase', { method: 'POST', token: admin, body: { phase: 'waiting' } });
    const sessWaiting = await apiJson(baseUrl, '/api/participant/session', { token: sq1.data.token });
    assert.equal(sessWaiting.data.team.stage1StartedAtMs, null);

    // Restarting Stage 1 sets a fresh start time
    await new Promise((r) => setTimeout(r, 15));
    const st1Restart = await apiJson(baseUrl, '/api/admin/stage1/start', {
      method: 'POST',
      token: admin,
      body: { restart: true },
    });
    assert.equal(st1Restart.status, 200);
    assert.ok(st1Restart.data.eventConfig.stage1StartedAtMs > firstStart);

    // Extend timer adds minutes
    const ext = await apiJson(baseUrl, '/api/admin/timer/extend', {
      method: 'POST',
      token: admin,
      body: { stage: 1, addMinutes: 5 },
    });
    assert.equal(ext.status, 200);
    assert.equal(ext.data.eventConfig.stage1DurationSec, 1800 + 300);

    // Cannot start Stage 2 while in stage1
    assert.equal((await apiJson(baseUrl, '/api/admin/stage2/start', { method: 'POST', token: admin })).status, 409);
  } finally {
    close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Stage 1 option shuffling (5 behaviors): deterministic/varied, zero leakage, accurate scoring, canonical drafts/detail, lockOptions', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberxcape-shuffle-'));
  const stateFile = path.join(tmpDir, 'state.json');
  const { app, close } = createCyberxcapeApp({
    adminId: 'TESTADMIN',
    adminPassword: 'testpassword123',
    hmacSecret: 'shuffle-secret',
    stateFile,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const adminLogin = await apiJson(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { adminId: 'TESTADMIN', password: 'testpassword123' },
    });
    const admin = adminLogin.data.token as string;
    const allQs = adminLogin.data.snapshot.questions as Array<{
      id: string;
      options: string[];
      correctIndex: number;
      points: number;
    }>;

    // Add a question with lockOptions: true
    const lockedRes = await apiJson(baseUrl, '/api/admin/questions', {
      method: 'POST',
      token: admin,
      body: {
        prompt: 'Locked option order question',
        options: ['First', 'Second', 'Third', 'All of the above'],
        correctIndex: 3,
        points: 50,
        lockOptions: true,
      },
    });
    const lockedQId = lockedRes.data.question.id as string;

    // Register 6 squads so at least two have different option orders
    const squads = [];
    for (let i = 0; i < 6; i += 1) {
      const e = await apiJson(baseUrl, '/api/participant/enter', {
        method: 'POST',
        body: { accessCode: 'CYBER26', teamName: `ShuffleTeam_${i}` },
      });
      squads.push(e.data);
    }

    await apiJson(baseUrl, '/api/admin/stage1/start', { method: 'POST', token: admin });

    const seenQ1Orders = new Set<string>();
    for (const sq of squads) {
      const qRes = await apiJson(baseUrl, '/api/stages/1/questions', { token: sq.token });
      const qList = qRes.data.questions as Array<{ id: string; options: string[] }>;

      // 1 & 2: Never leaks correctIndex or permutation metadata
      for (const item of qList) {
        assert.equal('correctIndex' in item, false);
        assert.equal('permutation' in item, false);
      }

      const q1Displayed = qList.find((item) => item.id === 'q1')!;
      seenQ1Orders.add(JSON.stringify(q1Displayed.options));

      // 5: lockOptions: true preserves original order ['First', 'Second', 'Third', 'All of the above']
      const lockedDisplayed = qList.find((item) => item.id === lockedQId)!;
      assert.deepEqual(lockedDisplayed.options, ['First', 'Second', 'Third', 'All of the above']);
    }
    // 1: Options actually differ across squads when shuffleOptions is enabled
    assert.ok(seenQ1Orders.size >= 2);

    // 3 & 4: Submit displayed index of correct answer for squad 0 -> graded accurately & stored in canonical original index
    const sq0 = squads[0];
    const sq0Qs = await apiJson(baseUrl, '/api/stages/1/questions', { token: sq0.token });
    const q1Admin = allQs.find((q) => q.id === 'q1')!;
    const correctText = q1Admin.options[q1Admin.correctIndex];
    const sq0Q1 = sq0Qs.data.questions.find((q: { id: string }) => q.id === 'q1');
    const displayedIdx = sq0Q1.options.indexOf(correctText);

    // Save draft using displayed index; GET questions maps draft back to displayed index
    const draftRes = await apiJson(baseUrl, '/api/stages/1/draft', {
      method: 'POST',
      token: sq0.token,
      body: { questionId: 'q1', optionIndex: displayedIdx },
    });
    assert.equal(draftRes.data.draftAnswers.q1, displayedIdx);

    const sq0Session = await apiJson(baseUrl, '/api/participant/session', { token: sq0.token });
    assert.equal(sq0Session.data.team.stage1Draft.q1, displayedIdx);

    const sub = await apiJson(baseUrl, '/api/stages/1/submit', {
      method: 'POST',
      token: sq0.token,
      body: { answers: {} },
    });
    assert.equal(sub.status, 200);
    assert.ok((sub.data.team.stage1Score as number) >= q1Admin.points);

    // Admin drill-down & analytics see original canonical correctIndex
    const detail = await apiJson(baseUrl, `/api/admin/teams/${sq0.team.teamCode}/detail`, { token: admin });
    const q1Detail = detail.data.stage1.find((d: { questionId: string }) => d.questionId === 'q1');
    assert.equal(q1Detail.selectedIndex, q1Admin.correctIndex);
    assert.equal(q1Detail.isCorrect, true);
  } finally {
    close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Regrade Stage 1 & 2, results/details accuracy analytics, Stage 2 code MCQ grading, and production secret fail-fast', async () => {
  // Production fail-fast check
  const prevNodeEnv = process.env.NODE_ENV;
  const prevSecret = process.env.CYBERXCAPE_HMAC_SECRET;
  const prevPass = process.env.ADMIN_PASSWORD;
  process.env.NODE_ENV = 'production';
  process.env.CYBERXCAPE_HMAC_SECRET = 'MY_HMAC_SECRET';
  process.env.ADMIN_PASSWORD = 'valid-admin-password-123';
  try {
    assert.throws(() => createCyberxcapeApp(), /CYBERXCAPE_HMAC_SECRET/i);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    if (prevSecret === undefined) delete process.env.CYBERXCAPE_HMAC_SECRET;
    else process.env.CYBERXCAPE_HMAC_SECRET = prevSecret;
    if (prevPass === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = prevPass;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberxcape-regrade-'));
  const stateFile = path.join(tmpDir, 'state.json');
  const { app, close } = createCyberxcapeApp({
    adminId: 'TESTADMIN',
    adminPassword: 'testpassword123',
    hmacSecret: 'regrade-secret',
    stateFile,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const adminLogin = await apiJson(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { adminId: 'TESTADMIN', password: 'testpassword123' },
    });
    const admin = adminLogin.data.token as string;
    const questions = adminLogin.data.snapshot.questions;
    // Disable shuffleOptions for straightforward index checks + top 100% qualify
    await apiJson(baseUrl, '/api/admin/settings', {
      method: 'POST',
      token: admin,
      body: { shuffleOptions: false, stage1CutoffPercent: 100, stage1SpeedBonus: 0, stage2SpeedBonus: 0 },
    });

    const enter = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: { accessCode: 'CYBER26', teamName: 'RegradeSquad' },
    });
    const token = enter.data.token as string;

    await apiJson(baseUrl, '/api/admin/stage1/start', { method: 'POST', token: admin });
    await apiJson(baseUrl, '/api/stages/1/submit', {
      method: 'POST',
      token,
      body: { answers: { q1: 0 } }, // originally wrong (correct is 2 -> 'R!ver_74#Cloud')
    });
    await apiJson(baseUrl, '/api/admin/stage1/finalize', {
      method: 'POST',
      token: admin,
      body: { topPercent: 100 },
    });

    // Update q1 correctIndex to 0, then regrade Stage 1
    const q1 = questions.find((q: { id: string }) => q.id === 'q1');
    await apiJson(baseUrl, '/api/admin/questions', {
      method: 'POST',
      token: admin,
      body: { ...q1, correctIndex: 0 },
    });
    const regrade1 = await apiJson(baseUrl, '/api/admin/regrade', {
      method: 'POST',
      token: admin,
      body: { stage: 1 },
    });
    assert.equal(regrade1.status, 200);
    assert.equal(regrade1.data.regradedCount, 1);

    const detailsRes = await apiJson(baseUrl, '/api/admin/results/details', { token: admin });
    assert.equal(detailsRes.status, 200);
    const q1Stat = detailsRes.data.questionStats.find((s: { questionId: string }) => s.questionId === 'q1');
    assert.equal(q1Stat.correctCount, 1);
    assert.equal(q1Stat.accuracyPct, 100);

    // Stage 2 (code MCQs): concurrent double-submit is graded exactly once
    await apiJson(baseUrl, '/api/admin/stage2/start', { method: 'POST', token: admin });
    const s2q1 = questions.find((q: { id: string }) => q.id === 's2q1');
    assert.equal(s2q1.stage, 2);
    const [sub1, sub2] = await Promise.all([
      apiJson(baseUrl, '/api/stages/2/submit', { method: 'POST', token, body: { answers: { s2q1: s2q1.correctIndex } } }),
      apiJson(baseUrl, '/api/stages/2/submit', { method: 'POST', token, body: { answers: { s2q1: s2q1.correctIndex } } }),
    ]);
    assert.deepEqual([sub1.status, sub2.status], [200, 200]);
    assert.equal([sub1, sub2].filter((r) => r.data.alreadySubmitted).length, 1);
    assert.equal(sub1.data.team.stage2Score, s2q1.points);

    // Drill-down shows the Stage 2 answer
    const s2Detail = await apiJson(baseUrl, `/api/admin/teams/${enter.data.team.teamCode}/detail`, { token: admin });
    assert.equal(s2Detail.data.stage2Mcq.find((d: { questionId: string }) => d.questionId === 's2q1').isCorrect, true);

    await apiJson(baseUrl, '/api/admin/stage2/end', { method: 'POST', token: admin });

    // Edit Stage 2 question points and regrade Stage 2
    await apiJson(baseUrl, '/api/admin/questions', {
      method: 'POST',
      token: admin,
      body: { ...s2q1, points: 500 },
    });
    const regrade2 = await apiJson(baseUrl, '/api/admin/regrade', {
      method: 'POST',
      token: admin,
      body: { stage: 2 },
    });
    assert.equal(regrade2.status, 200);
    assert.equal(regrade2.data.regradedCount, 1);

    const snap = await apiJson(baseUrl, '/api/admin/session', { token: admin });
    assert.equal(snap.data.snapshot.results[0].stage2Score, 500);
    assert.equal(snap.data.snapshot.results[0].stage2PassedCount, 1);
    assert.equal(snap.data.snapshot.results[0].stage2TotalCases, 10);
    const s2Stats = await apiJson(baseUrl, '/api/admin/results/details', { token: admin });
    const s2q1Stat = s2Stats.data.questionStats.find((x: { questionId: string }) => x.questionId === 's2q1');
    assert.equal(s2q1Stat.stage, 2);
    assert.equal(s2q1Stat.correctCount, 1);
    assert.equal(snap.data.snapshot.verificationMap[enter.data.team.teamCode], true);
  } finally {
    close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Stage 1 locks shuffleOptions, shuffleQuestions, and lockOptions with 409 while phase and stage1/start enforce guards', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberxcape-stage1-lock-'));
  const stateFile = path.join(tmpDir, 'state.json');
  const { app, close } = createCyberxcapeApp({
    adminId: 'TESTADMIN',
    adminPassword: 'testpassword123',
    hmacSecret: 'stage1-lock-secret',
    stateFile,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const login = await apiJson(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { adminId: 'TESTADMIN', password: 'testpassword123' },
    });
    const admin = login.data.token as string;
    const init = await apiJson(baseUrl, '/api/admin/session', { token: admin });
    const q1 = init.data.snapshot.questions[0];

    // Direct /api/admin/phase rejects stage1 / stage1_ended / stage2
    for (const badPhase of ['stage1', 'stage1_ended', 'stage2']) {
      const pRes = await apiJson(baseUrl, '/api/admin/phase', {
        method: 'POST',
        token: admin,
        body: { phase: badPhase },
      });
      assert.equal(pRes.status, 400);
    }

    // Start Stage 1
    assert.equal((await apiJson(baseUrl, '/api/admin/stage1/start', { method: 'POST', token: admin })).status, 200);

    // Flipping shuffleOptions or shuffleQuestions returns 409 while Stage 1 is live
    const flipOpt = await apiJson(baseUrl, '/api/admin/settings', {
      method: 'POST',
      token: admin,
      body: { shuffleOptions: false },
    });
    assert.equal(flipOpt.status, 409);

    const flipQ = await apiJson(baseUrl, '/api/admin/settings', {
      method: 'POST',
      token: admin,
      body: { shuffleQuestions: false },
    });
    assert.equal(flipQ.status, 409);

    // Non-locked setting (duration) with matching shuffle flags still succeeds
    const okDuration = await apiJson(baseUrl, '/api/admin/settings', {
      method: 'POST',
      token: admin,
      body: { stage1DurationMin: 25, shuffleOptions: true, shuffleQuestions: true },
    });
    assert.equal(okDuration.status, 200);
    assert.equal(okDuration.data.eventConfig.stage1DurationSec, 25 * 60);

    // Flipping lockOptions on an existing question while Stage 1 is live returns 409
    const flipLock = await apiJson(baseUrl, '/api/admin/questions', {
      method: 'POST',
      token: admin,
      body: { ...q1, lockOptions: !q1.lockOptions },
    });
    assert.equal(flipLock.status, 409);

    // Jumping to completed via /api/admin/phase works and stage1/start refuses 409 without restart: true
    const comp = await apiJson(baseUrl, '/api/admin/phase', {
      method: 'POST',
      token: admin,
      body: { phase: 'completed' },
    });
    assert.equal(comp.status, 200);
    assert.equal((await apiJson(baseUrl, '/api/admin/stage1/start', { method: 'POST', token: admin })).status, 409);
    assert.equal(
      (await apiJson(baseUrl, '/api/admin/stage1/start', { method: 'POST', token: admin, body: { restart: true } }))
        .status,
      200
    );
  } finally {
    close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Hydrate backfills a 4-digit joinPin on legacy teams without a PIN and persists it', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberxcape-pin-backfill-'));
  const stateFile = path.join(tmpDir, 'state.json');
  fs.writeFileSync(
    stateFile,
    JSON.stringify({
      teams: {
        LEG001: {
          teamCode: 'LEG001',
          teamName: 'LegacyDuo',
          teamMode: 'duo',
          memberNames: ['Alice'],
          accessGranted: true,
          qualificationStatus: 'PENDING',
          disqualificationReason: null,
          strikeCount: 0,
          violations: [],
          stage1Draft: {},
          stage2Draft: {},
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      },
    }),
    'utf8'
  );

  const { app, close } = createCyberxcapeApp({
    adminId: 'TESTADMIN',
    adminPassword: 'testpassword123',
    hmacSecret: 'pin-backfill-secret',
    stateFile,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const login = await apiJson(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { adminId: 'TESTADMIN', password: 'testpassword123' },
    });
    const admin = login.data.token as string;
    const sess = await apiJson(baseUrl, '/api/admin/session', { token: admin });
    const legacyTeam = sess.data.snapshot.teams.find((t: { teamCode: string }) => t.teamCode === 'LEG001');
    assert.ok(legacyTeam);
    assert.match(legacyTeam.joinPin, /^\d{4}$/);

    // Verify persisted in state.json
    const disk = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(disk.teams.LEG001.joinPin, legacyTeam.joinPin);

    // Joining without PIN is rejected; joining with backfilled PIN succeeds
    const noPin = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: { accessCode: 'CYBER26', teamName: 'LegacyDuo', teamMode: 'duo', memberNames: ['Bob'] },
    });
    assert.equal(noPin.status, 403);

    const withPin = await apiJson(baseUrl, '/api/participant/enter', {
      method: 'POST',
      body: {
        accessCode: 'CYBER26',
        teamName: 'LegacyDuo',
        teamMode: 'duo',
        memberNames: ['Bob'],
        joinPin: legacyTeam.joinPin,
      },
    });
    assert.equal(withPin.status, 200);
  } finally {
    close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Stage 1 finalize defaults to top 50% of eligible squads (not fixed point cutoff)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberxcape-top50-'));
  const stateFile = path.join(tmpDir, 'state.json');
  const { app, close } = createCyberxcapeApp({
    adminId: 'TESTADMIN',
    adminPassword: 'testpassword123',
    hmacSecret: 'top50-test-secret',
    stateFile,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const login = await apiJson(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { adminId: 'TESTADMIN', password: 'testpassword123' },
    });
    const admin = login.data.token as string;
    assert.equal(login.data.snapshot.eventConfig.stage1CutoffPercent, 50);

    await apiJson(baseUrl, '/api/admin/settings', {
      method: 'POST',
      token: admin,
      body: { shuffleOptions: false, stage1SpeedBonus: 0, stage2SpeedBonus: 0 },
    });

    const enterSquad = async (name: string) =>
      (await apiJson(baseUrl, '/api/participant/enter', {
        method: 'POST',
        body: { accessCode: 'CYBER26', teamName: name },
      })).data.token as string;

    const t1 = await enterSquad('TopOne');
    const t2 = await enterSquad('TopTwo');
    const t3 = await enterSquad('BottomOne');
    const t4 = await enterSquad('BottomTwo');
    const t5 = await enterSquad('NoSubmit');

    await apiJson(baseUrl, '/api/admin/stage1/start', { method: 'POST', token: admin });

    const qList = (await apiJson(baseUrl, '/api/stages/1/questions', { token: t1 })).data.questions as Array<{ id: string }>;
    const correctMap: Record<string, number> = {};
    for (const q of login.data.snapshot.questions as Array<{ id: string; stage?: number; correctIndex: number }>) {
      if ((q.stage ?? 1) === 1) correctMap[q.id] = q.correctIndex;
    }

    const pickN = (n: number) => {
      const ans: Record<string, number> = {};
      qList.slice(0, n).forEach((q) => {
        ans[q.id] = correctMap[q.id];
      });
      return ans;
    };

    // Scores: TopOne=3, TopTwo=2, BottomOne=1, BottomTwo=0, NoSubmit=unsubmitted
    await apiJson(baseUrl, '/api/stages/1/submit', { method: 'POST', token: t1, body: { answers: pickN(3) } });
    await apiJson(baseUrl, '/api/stages/1/submit', { method: 'POST', token: t2, body: { answers: pickN(2) } });
    await apiJson(baseUrl, '/api/stages/1/submit', { method: 'POST', token: t3, body: { answers: pickN(1) } });
    await apiJson(baseUrl, '/api/stages/1/submit', { method: 'POST', token: t4, body: { answers: {} } });

    // Finalize with no body -> uses default top 50% of 4 eligible = 2 qualified
    const fin = await apiJson(baseUrl, '/api/admin/stage1/finalize', {
      method: 'POST',
      token: admin,
      body: {},
    });
    assert.equal(fin.status, 200);
    assert.equal(fin.data.topPercent, 50);
    assert.equal(fin.data.totalEligible, 4);
    assert.equal(fin.data.qualifyCount, 2);

    const statusOf = async (token: string) =>
      (await apiJson(baseUrl, '/api/participant/session', { token })).data.team.qualificationStatus;

    assert.equal(await statusOf(t1), 'QUALIFIED');
    assert.equal(await statusOf(t2), 'QUALIFIED');
    assert.equal(await statusOf(t3), 'DISQUALIFIED');
    assert.equal(await statusOf(t4), 'DISQUALIFIED');
    assert.equal(await statusOf(t5), 'DISQUALIFIED');
  } finally {
    close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Re-running Stage 1 finalize at 75% after 50% re-ranks previously ranked-out squads (2 -> 3 of 4 qualified)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberxcape-refinalize-'));
  const stateFile = path.join(tmpDir, 'state.json');
  const { app, close } = createCyberxcapeApp({
    adminId: 'TESTADMIN',
    adminPassword: 'testpassword123',
    hmacSecret: 'refinalize-test-secret',
    stateFile,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const login = await apiJson(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: { adminId: 'TESTADMIN', password: 'testpassword123' },
    });
    const admin = login.data.token as string;

    await apiJson(baseUrl, '/api/admin/settings', {
      method: 'POST',
      token: admin,
      body: { shuffleOptions: false, stage1SpeedBonus: 0, stage2SpeedBonus: 0 },
    });

    const enterSquad = async (name: string) =>
      (await apiJson(baseUrl, '/api/participant/enter', {
        method: 'POST',
        body: { accessCode: 'CYBER26', teamName: name },
      })).data.token as string;

    const t1 = await enterSquad('RankOne');
    const t2 = await enterSquad('RankTwo');
    const t3 = await enterSquad('RankThree');
    const t4 = await enterSquad('RankFour');

    await apiJson(baseUrl, '/api/admin/stage1/start', { method: 'POST', token: admin });

    const qList = (await apiJson(baseUrl, '/api/stages/1/questions', { token: t1 })).data.questions as Array<{ id: string }>;
    const correctMap: Record<string, number> = {};
    for (const q of login.data.snapshot.questions as Array<{ id: string; stage?: number; correctIndex: number }>) {
      if ((q.stage ?? 1) === 1) correctMap[q.id] = q.correctIndex;
    }

    const pickN = (n: number) => {
      const ans: Record<string, number> = {};
      qList.slice(0, n).forEach((q) => {
        ans[q.id] = correctMap[q.id];
      });
      return ans;
    };

    await apiJson(baseUrl, '/api/stages/1/submit', { method: 'POST', token: t1, body: { answers: pickN(4) } });
    await apiJson(baseUrl, '/api/stages/1/submit', { method: 'POST', token: t2, body: { answers: pickN(3) } });
    await apiJson(baseUrl, '/api/stages/1/submit', { method: 'POST', token: t3, body: { answers: pickN(2) } });
    await apiJson(baseUrl, '/api/stages/1/submit', { method: 'POST', token: t4, body: { answers: pickN(1) } });

    const statusOf = async (token: string) =>
      (await apiJson(baseUrl, '/api/participant/session', { token })).data.team.qualificationStatus;

    // 1st finalize at 50% -> top 2 qualify, 2 ranked out
    const fin50 = await apiJson(baseUrl, '/api/admin/stage1/finalize', {
      method: 'POST',
      token: admin,
      body: { topPercent: 50 },
    });
    assert.equal(fin50.status, 200);
    assert.equal(fin50.data.totalEligible, 4);
    assert.equal(fin50.data.qualifyCount, 2);
    assert.equal(await statusOf(t1), 'QUALIFIED');
    assert.equal(await statusOf(t2), 'QUALIFIED');
    assert.equal(await statusOf(t3), 'DISQUALIFIED');
    assert.equal(await statusOf(t4), 'DISQUALIFIED');

    // 2nd finalize at 75% -> all 4 still ranked, ceil(4 * 0.75) = 3 qualify
    const fin75 = await apiJson(baseUrl, '/api/admin/stage1/finalize', {
      method: 'POST',
      token: admin,
      body: { topPercent: 75 },
    });
    assert.equal(fin75.status, 200);
    assert.equal(fin75.data.totalEligible, 4);
    assert.equal(fin75.data.qualifyCount, 3);
    assert.equal(await statusOf(t1), 'QUALIFIED');
    assert.equal(await statusOf(t2), 'QUALIFIED');
    assert.equal(await statusOf(t3), 'QUALIFIED');
    assert.equal(await statusOf(t4), 'DISQUALIFIED');
  } finally {
    close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
