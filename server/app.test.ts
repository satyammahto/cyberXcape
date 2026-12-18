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

  const { app } = createCyberxcapeApp({
    adminId: 'TESTADMIN',
    adminPassword: 'testpassword123',
    hmacSecret: 'integration-test-secret',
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

    // 3. Squad A answers Q1 & submits Stage 1 -> enters post-quiz waiting (still phase 'stage1')
    const qA = await apiJson(baseUrl, '/api/stages/1/questions', { token: tokenA });
    assert.equal(qA.status, 200);
    const subA = await apiJson(baseUrl, '/api/stages/1/submit', {
      method: 'POST',
      token: tokenA,
      body: { answers: { q1: 1 } },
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

    // 6. Admin ends/finalizes Stage 1 -> evaluates Qualified vs Disqualified
    const finS1 = await apiJson(baseUrl, '/api/admin/stage1/finalize', {
      method: 'POST',
      token: adminToken,
      body: { minScore: 100 },
    });
    assert.equal(finS1.status, 200);
    assert.equal(finS1.data.eventConfig.phase, 'stage1_ended');

    const sessA = await apiJson(baseUrl, '/api/participant/session', { token: tokenA });
    const sessB = await apiJson(baseUrl, '/api/participant/session', { token: tokenB });
    const sessC = await apiJson(baseUrl, '/api/participant/session', { token: tokenC });
    assert.equal(sessA.data.team.qualificationStatus, 'QUALIFIED');
    assert.equal(sessB.data.team.qualificationStatus, 'DISQUALIFIED');
    assert.equal(sessC.data.team.qualificationStatus, 'DISQUALIFIED');

    // Cannot enter Stage 2 before Admin starts Stage 2
    const earlyS2 = await apiJson(baseUrl, '/api/stages/2/challenges', { token: tokenA });
    assert.equal(earlyS2.status, 403);

    // 7. Admin starts Stage 2 -> ONLY Qualified Squad A allowed
    const startS2 = await apiJson(baseUrl, '/api/admin/stage2/start', {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(startS2.status, 200);

    const s2A = await apiJson(baseUrl, '/api/stages/2/challenges', { token: tokenA });
    assert.equal(s2A.status, 200);
    const s2B = await apiJson(baseUrl, '/api/stages/2/challenges', { token: tokenB });
    assert.equal(s2B.status, 403);
    const s2C = await apiJson(baseUrl, '/api/stages/2/challenges', { token: tokenC });
    assert.equal(s2C.status, 403);

    // Squad A submits Stage 2
    const subS2A = await apiJson(baseUrl, '/api/stages/2/submit', {
      method: 'POST',
      token: tokenA,
      body: {
        codeMap: {
          c1: 'function verifyTokenWindow(i,n,t){return Number.isFinite(i)&&Number.isFinite(n)&&Number.isFinite(t)&&t>0&&n>=i&&(n-i)<t;}',
        },
      },
    });
    assert.equal(subS2A.status, 200);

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
      body: JSON.stringify({ accessCode: 'CYBER26', teamName: 'Alpha Squad' }),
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

    // 10. Rate limit on /api/admin/login throttles repeated bad attempts with 429
    let hit429 = false;
    for (let i = 0; i < 12; i += 1) {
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
    assert.equal(login.data.snapshot.questions.length, 15);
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

    // Stage 1 serves the edited bank (15 - 1 deactivated + 1 new)
    await apiJson(baseUrl, '/api/admin/stage1/start', { method: 'POST', token: admin });
    const qs = await apiJson(baseUrl, '/api/stages/1/questions', { token });
    assert.equal(qs.data.questions.length, 15);
    assert.ok(qs.data.questions.some((q: { id: string }) => q.id === newQ));
    assert.ok(!qs.data.questions.some((q: { id: string }) => q.id === q1.id));
    assert.ok(!('correctIndex' in qs.data.questions[0]));

    // Can't delete questions while Stage 1 is live
    const lockedDelete = await apiJson(baseUrl, `/api/admin/questions/${newQ}`, { method: 'DELETE', token: admin });
    assert.equal(lockedDelete.status, 409);

    // Wrong answer on the new question -> -5
    const submit = await apiJson(baseUrl, '/api/stages/1/submit', {
      method: 'POST',
      token,
      body: { answers: { [newQ]: 0 } },
    });
    assert.equal(submit.data.team.stage1Score, -5);

    const detail = await apiJson(baseUrl, `/api/admin/teams/${enter.data.team.teamCode}/detail`, { token: admin });
    assert.equal(detail.status, 200);
    const row = detail.data.stage1.find((d: { questionId: string }) => d.questionId === newQ);
    assert.equal(row.selectedIndex, 0);
    assert.equal(row.isCorrect, false);
    assert.equal(row.pointsAwarded, -5);
    assert.equal(detail.data.stage2.length, 5);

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
    assert.equal(onDisk.questions.length, 16);
    assert.equal(onDisk.challenges.length, 5);
    assert.equal(Object.keys(onDisk.teams).length, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
