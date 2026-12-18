#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCyberxcapeApp } from '../server/app.ts';

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function summarize(name, samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    step: name,
    count: sorted.length,
    avgMs: sorted.length ? Number((sum / sorted.length).toFixed(2)) : 0,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    maxMs: sorted.length ? Number(sorted[sorted.length - 1].toFixed(2)) : 0,
  };
}

async function timedJson(url, opts = {}) {
  const t0 = performance.now();
  const headers = { 'Content-Type': 'application/json' };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await fetch(url, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  const elapsedMs = performance.now() - t0;
  return { status: res.status, data, elapsedMs };
}

async function main() {
  const SQUAD_COUNT = 60;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberxcape-load-'));
  const stateFile = path.join(tmpDir, 'state.json');

  const { app, ready, close } = createCyberxcapeApp({
    adminId: 'LOADADMIN',
    adminPassword: 'load-test-admin-password',
    hmacSecret: 'load-test-hmac-secret',
    stateFile,
    strikeCooldownMs: 0,
  });
  await ready;

  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const metrics = {
    joinCreator: [],
    joinPartner: [],
    s1Fetch: [],
    s1Draft: [],
    s1Submit: [],
    s2Fetch: [],
    s2Draft: [],
    s2Submit: [],
  };
  const errors = [];

  try {
    // Admin login & configure 0 cutoff + fast grading defaults
    const login = await timedJson(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      body: { adminId: 'LOADADMIN', password: 'load-test-admin-password' },
    });
    if (login.status !== 200) throw new Error(`Admin login failed: ${login.status}`);
    const adminToken = login.data.token;
    const questions = login.data.snapshot.questions;
    const challenges = login.data.snapshot.challenges;

    await timedJson(`${baseUrl}/api/admin/settings`, {
      method: 'POST',
      token: adminToken,
      body: { stage1CutoffScore: 0, stage1DurationMin: 30, stage2DurationMin: 45 },
    });

    // 1. 60 creators join concurrently from 1 IP
    const creatorResults = await Promise.all(
      Array.from({ length: SQUAD_COUNT }, async (_, idx) => {
        const res = await timedJson(`${baseUrl}/api/participant/enter`, {
          method: 'POST',
          body: {
            accessCode: 'CYBER26',
            teamName: `LoadSquad_${String(idx + 1).padStart(2, '0')}`,
            teamMode: 'duo',
            memberName: `MemberA_${idx + 1}`,
          },
        });
        metrics.joinCreator.push(res.elapsedMs);
        if (res.status !== 200 || !res.data.joinPin) {
          errors.push(`creator[${idx}] status=${res.status} err=${res.data.error}`);
        }
        return {
          idx,
          teamName: `LoadSquad_${String(idx + 1).padStart(2, '0')}`,
          teamCode: res.data.team?.teamCode,
          joinPin: res.data.joinPin,
          tokenA: res.data.token,
        };
      })
    );

    // 2. 60 partners join concurrently using each squad's PIN
    const members = [];
    await Promise.all(
      creatorResults.map(async (sq) => {
        const res = await timedJson(`${baseUrl}/api/participant/enter`, {
          method: 'POST',
          body: {
            accessCode: 'CYBER26',
            teamName: sq.teamName,
            memberName: `MemberB_${sq.idx + 1}`,
            joinPin: sq.joinPin,
          },
        });
        metrics.joinPartner.push(res.elapsedMs);
        if (res.status !== 200) {
          errors.push(`partner[${sq.idx}] status=${res.status} err=${res.data.error}`);
        }
        members.push({ idx: sq.idx, member: 'A', token: sq.tokenA, teamCode: sq.teamCode });
        members.push({ idx: sq.idx, member: 'B', token: res.data.token, teamCode: sq.teamCode });
      })
    );

    // 3. Start Stage 1
    const s1Start = await timedJson(`${baseUrl}/api/admin/stage1/start`, {
      method: 'POST',
      token: adminToken,
    });
    if (s1Start.status !== 200) throw new Error(`Stage 1 start failed: ${s1Start.status}`);

    // 4. All 120 members fetch questions & save drafts concurrently
    await Promise.all(
      members.map(async (m) => {
        const qRes = await timedJson(`${baseUrl}/api/stages/1/questions`, { token: m.token });
        metrics.s1Fetch.push(qRes.elapsedMs);
        if (qRes.status !== 200) {
          errors.push(`s1Fetch[${m.idx}-${m.member}] status=${qRes.status}`);
          return;
        }
        const firstThree = {};
        for (const q of qRes.data.questions.slice(0, 3)) {
          const orig = questions.find((oq) => oq.id === q.id);
          const correctText = orig ? orig.options[orig.correctIndex] : q.options[0];
          const dispIdx = Math.max(0, q.options.indexOf(correctText));
          firstThree[q.id] = dispIdx;
        }
        const dRes = await timedJson(`${baseUrl}/api/stages/1/draft`, {
          method: 'POST',
          token: m.token,
          body: { answers: firstThree },
        });
        metrics.s1Draft.push(dRes.elapsedMs);
        if (dRes.status !== 200) {
          errors.push(`s1Draft[${m.idx}-${m.member}] status=${dRes.status} err=${dRes.data.error}`);
        }
      })
    );

    // 5. All 120 members submit Stage 1 concurrently
    await Promise.all(
      members.map(async (m) => {
        const subRes = await timedJson(`${baseUrl}/api/stages/1/submit`, {
          method: 'POST',
          token: m.token,
          body: {},
        });
        metrics.s1Submit.push(subRes.elapsedMs);
        if (subRes.status !== 200) {
          errors.push(`s1Submit[${m.idx}-${m.member}] status=${subRes.status} err=${subRes.data.error}`);
        }
      })
    );

    // 6. Admin finalizes Stage 1 & starts Stage 2
    const fin = await timedJson(`${baseUrl}/api/admin/stage1/finalize`, {
      method: 'POST',
      token: adminToken,
      body: { minScore: 0 },
    });
    if (fin.status !== 200) throw new Error(`Stage 1 finalize failed: ${fin.status}`);

    const s2Start = await timedJson(`${baseUrl}/api/admin/stage2/start`, {
      method: 'POST',
      token: adminToken,
    });
    if (s2Start.status !== 200) throw new Error(`Stage 2 start failed: ${s2Start.status}`);

    const solutionMap = {};
    for (const ch of challenges) {
      solutionMap[ch.id] = ch.referenceSolution;
    }

    // 7. All 120 members fetch Stage 2 & save code drafts concurrently
    await Promise.all(
      members.map(async (m) => {
        const cRes = await timedJson(`${baseUrl}/api/stages/2/challenges`, { token: m.token });
        metrics.s2Fetch.push(cRes.elapsedMs);
        if (cRes.status !== 200) {
          errors.push(`s2Fetch[${m.idx}-${m.member}] status=${cRes.status}`);
          return;
        }
        const dRes = await timedJson(`${baseUrl}/api/stages/2/draft`, {
          method: 'POST',
          token: m.token,
          body: { codeMap: solutionMap },
        });
        metrics.s2Draft.push(dRes.elapsedMs);
        if (dRes.status !== 200) {
          errors.push(`s2Draft[${m.idx}-${m.member}] status=${dRes.status} err=${dRes.data.error}`);
        }
      })
    );

    // 8. Submit Stage 2 for 60 squads (sending both creator & partner concurrently checks 200/202 safety)
    await Promise.all(
      members.map(async (m) => {
        const subRes = await timedJson(`${baseUrl}/api/stages/2/submit`, {
          method: 'POST',
          token: m.token,
          body: {},
        });
        metrics.s2Submit.push(subRes.elapsedMs);
        if (subRes.status !== 200 && subRes.status !== 202) {
          errors.push(`s2Submit[${m.idx}-${m.member}] status=${subRes.status} err=${subRes.data.error}`);
        }
      })
    );

    // 9. Admin ends Stage 2 & verifies results
    const endRes = await timedJson(`${baseUrl}/api/admin/stage2/end`, {
      method: 'POST',
      token: adminToken,
    });
    if (endRes.status !== 200) throw new Error(`Stage 2 end failed: ${endRes.status}`);

    const adminSnap = await timedJson(`${baseUrl}/api/admin/session`, { token: adminToken });
    const resultCount = adminSnap.data.snapshot?.results?.length ?? 0;

    const allJoin = [...metrics.joinCreator, ...metrics.joinPartner];
    const summary = [
      summarize('join (120 members / 1 IP)', allJoin),
      summarize('stage1 fetch (120)', metrics.s1Fetch),
      summarize('stage1 draft (120)', metrics.s1Draft),
      summarize('stage1 submit (120)', metrics.s1Submit),
      summarize('stage2 fetch (120)', metrics.s2Fetch),
      summarize('stage2 draft (120)', metrics.s2Draft),
      summarize('stage2 submit (120 / 60 grades)', metrics.s2Submit),
    ];

    console.log('\n=== TECH ARENA 2.0 Load Test (60 squads × 2 members = 120 clients, 1 IP) ===');
    console.table(summary);
    console.log(`Submitted results recorded: ${resultCount}/${SQUAD_COUNT}`);
    console.log(`Total errors: ${errors.length}`);
    if (errors.length > 0) {
      console.error('Errors:', errors.slice(0, 10));
    }

    const joinP95 = summarize('join', allJoin).p95Ms;
    const s1DraftP95 = summarize('s1Draft', metrics.s1Draft).p95Ms;
    const s1SubmitP95 = summarize('s1Submit', metrics.s1Submit).p95Ms;
    const s2DraftP95 = summarize('s2Draft', metrics.s2Draft).p95Ms;

    if (errors.length > 0 || resultCount !== SQUAD_COUNT) {
      process.exitCode = 1;
    } else if (Math.max(joinP95, s1DraftP95, s1SubmitP95, s2DraftP95) >= 500) {
      console.warn('Warning: p95 latency exceeded 500ms budget on fast endpoints.');
      process.exitCode = 1;
    }
  } finally {
    close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
