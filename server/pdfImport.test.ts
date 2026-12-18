import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  PdfImportError,
  extractQuestionsFromPdfBuffer,
  isPdfMagicBytes,
  parseQuizText,
} from './pdfImport.ts';
import { createCyberxcapeApp } from './app.ts';

/** Builds a valid minimal PDF-1.4 document containing the given plain-text lines. */
function buildTestPdfBuffer(lines: string[]): Buffer {
  const escapePdfText = (s: string) =>
    s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const textOps = [
    'BT',
    '/F1 11 Tf',
    '50 750 Td',
    '14 TL',
    ...lines.map((line, idx) =>
      idx === 0 ? `(${escapePdfText(line)}) Tj` : `T* (${escapePdfText(line)}) Tj`
    ),
    'ET',
  ].join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(textOps, 'utf8')} >>\nstream\n${textOps}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let out = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, 'utf8'));
    out += obj;
  }
  const xrefPos = Buffer.byteLength(out, 'utf8');
  out += `xref\n0 ${objects.length + 1}\n`;
  out += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(out, 'utf8');
}

test('isPdfMagicBytes validates %PDF- header', () => {
  assert.equal(isPdfMagicBytes(Buffer.from('%PDF-1.7\n...')), true);
  assert.equal(isPdfMagicBytes(Buffer.from('  %PDF-1.4\n...')), true);
  assert.equal(isPdfMagicBytes(Buffer.from('PK\x03\x04not-a-pdf')), false);
  assert.equal(isPdfMagicBytes(Buffer.from('<html></html>')), false);
});

test('parseQuizText parses numbered MCQs, inline answers, trailing answer keys, and flags missing answers or duplicates', async () => {
  const sampleText = `
1. Which protocol runs on TCP port 443?
A) HTTP
B) HTTPS
C) SSH
D) DNS
Answer: B

Q2) What does CIA stand for in security?
(a) Confidentiality, Integrity, Availability
(b) Control, Identity, Access
(c) Cyber, Internet, Audit
d) Cache, Input, Auth

3. Which command sends ICMP echo requests?
a. traceroute
b. netstat
c. ping
d. dig

Answer Key:
1-B, 2-A
`;
  const rawQuestions = parseQuizText(sampleText);
  assert.equal(rawQuestions.length, 3);
  assert.equal(rawQuestions[0].correctIndex, 1);
  assert.equal(rawQuestions[1].correctIndex, 0);
  assert.equal(rawQuestions[2].correctIndex, null);

  const existing = [
    {
      id: 'q1',
      position: 1,
      category: 'Networking',
      prompt: 'Which protocol runs on TCP port 443?',
      options: ['HTTP', 'HTTPS', 'SSH', 'DNS'],
      correctIndex: 1,
      points: 50,
      negativePoints: 0,
      explanation: '',
      isActive: true,
    },
  ];
  const dummyPdf = buildTestPdfBuffer(['dummy']);
  const annotated = await extractQuestionsFromPdfBuffer(dummyPdf, existing, {
    geminiApiKey: '',
    parsePdfBuffer: async () => sampleText,
  });
  assert.equal(annotated.questions.length, 3);
  assert.match(annotated.questions[0].warning || '', /duplicate/i);
  assert.match(annotated.questions[2].warning || '', /missing/i);
  assert.ok(annotated.warnings.some((w) => /no detected correct answer/i.test(w)));
});

test('extractQuestionsFromPdfBuffer uses injected Gemini Interactions API when available and handles errors cleanly', async () => {
  const pdfBuf = buildTestPdfBuffer([
    '1. Default HTTPS port?',
    'A) 80',
    'B) 443',
    'C) 22',
    'D) 53',
    'Answer: B',
  ]);

  // Rule-based fallback without Gemini key
  const ruleOut = await extractQuestionsFromPdfBuffer(pdfBuf, [], { geminiApiKey: '' });
  assert.equal(ruleOut.source, 'rule-based');
  assert.equal(ruleOut.questions.length, 1);
  assert.equal(ruleOut.questions[0].correctIndex, 1);

  // Gemini Interactions API mocked path
  const geminiOut = await extractQuestionsFromPdfBuffer(pdfBuf, [], {
    geminiApiKey: 'fake-key-for-mock',
    aiClient: {
      interactions: {
        create: async () => ({
          outputs: [
            {
              type: 'text',
              text: JSON.stringify({
                questions: [
                  {
                    category: 'Networking',
                    prompt: 'Which port does HTTPS use?',
                    options: ['80', '443', '22', '53'],
                    correctIndex: 1,
                  },
                ],
              }),
            },
          ],
        }),
      },
    },
  });
  assert.equal(geminiOut.source, 'gemini');
  assert.equal(geminiOut.questions.length, 1);
  assert.equal(geminiOut.questions[0].category, 'Networking');
  assert.equal(geminiOut.questions[0].correctIndex, 1);

  // Rejects non-PDF magic bytes
  await assert.rejects(
    () => extractQuestionsFromPdfBuffer(Buffer.from('not a pdf'), [], { geminiApiKey: '' }),
    (err: unknown) => err instanceof PdfImportError && err.status === 400
  );

  // Empty/scanned image-only PDF without Gemini key returns friendly 400
  const emptyPdfBuf = buildTestPdfBuffer([]);
  await assert.rejects(
    () => extractQuestionsFromPdfBuffer(emptyPdfBuf, [], { geminiApiKey: '' }),
    (err: unknown) =>
      err instanceof PdfImportError && err.status === 400 && /scanned|gemini_api_key/i.test(err.message)
  );
});

test('POST /api/admin/questions/import-pdf enforces auth, Stage 1 lock, MIME/magic validation, size limit, and extracts questions', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberxcape-pdf-'));
  const stateFile = path.join(tmpDir, 'state.json');
  const { app, close } = createCyberxcapeApp({
    adminId: 'TESTADMIN',
    adminPassword: 'testpassword123',
    hmacSecret: 'pdf-test-secret',
    stateFile,
    pdfExtractOptions: { geminiApiKey: '' },
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', reject);
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Unauthenticated rejected with 401
    const unauth = await fetch(`${baseUrl}/api/admin/questions/import-pdf`, { method: 'POST' });
    assert.equal(unauth.status, 401);

    const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminId: 'TESTADMIN', password: 'testpassword123' }),
    });
    const loginData = await loginRes.json();
    const adminToken = loginData.token as string;

    // Non-PDF MIME rejected with 400
    const badMimeForm = new FormData();
    badMimeForm.append('file', new Blob(['hello'], { type: 'text/plain' }), 'notes.txt');
    const badMimeRes = await fetch(`${baseUrl}/api/admin/questions/import-pdf`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: badMimeForm,
    });
    assert.equal(badMimeRes.status, 400);

    // Fake .pdf without %PDF- magic bytes rejected with 400
    const fakePdfForm = new FormData();
    fakePdfForm.append('file', new Blob(['<html>fake</html>'], { type: 'application/pdf' }), 'fake.pdf');
    const fakePdfRes = await fetch(`${baseUrl}/api/admin/questions/import-pdf`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: fakePdfForm,
    });
    assert.equal(fakePdfRes.status, 400);

    // >15 MB upload rejected with 413
    const hugeBuf = Buffer.alloc(15 * 1024 * 1024 + 1024, 0x20);
    Buffer.from('%PDF-1.4\n').copy(hugeBuf);
    const hugeForm = new FormData();
    hugeForm.append('file', new Blob([hugeBuf], { type: 'application/pdf' }), 'huge.pdf');
    const hugeRes = await fetch(`${baseUrl}/api/admin/questions/import-pdf`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: hugeForm,
    });
    assert.equal(hugeRes.status, 413);

    // Valid PDF returns extracted preview questions
    const validPdf = buildTestPdfBuffer([
      '1. Which OSI layer handles routing?',
      'A) Physical',
      'B) Data Link',
      'C) Network',
      'D) Transport',
      'Answer: C',
      '2. Which port does SSH use?',
      'A) 21',
      'B) 22',
      'C) 23',
      'D) 25',
      'Answer: B',
    ]);
    const validForm = new FormData();
    validForm.append('file', new Blob([new Uint8Array(validPdf)], { type: 'application/pdf' }), 'quiz.pdf');
    const validRes = await fetch(`${baseUrl}/api/admin/questions/import-pdf`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: validForm,
    });
    assert.equal(validRes.status, 200);
    const validJson = await validRes.json();
    assert.equal(validJson.source, 'rule-based');
    assert.equal(validJson.questions.length, 2);
    assert.equal(validJson.questions[0].correctIndex, 2);
    assert.equal(validJson.questions[1].correctIndex, 1);

    // Locked with 409 while Stage 1 is live
    await fetch(`${baseUrl}/api/admin/stage1/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    });
    const liveForm = new FormData();
    liveForm.append('file', new Blob([new Uint8Array(validPdf)], { type: 'application/pdf' }), 'quiz.pdf');
    const liveRes = await fetch(`${baseUrl}/api/admin/questions/import-pdf`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: liveForm,
    });
    assert.equal(liveRes.status, 409);
  } finally {
    close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
