import React, { useState } from 'react';
import { AlertTriangle, Copy, FileText, Lock, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import type { McqQuestionDoc, PdfImportedQuestion, PdfImportPreviewResponse } from '../../types/cyberxcape';
import { type AdminTabProps, Badge, EmptyState, Field, Panel, btnGhost, btnPrimary, inputCls } from './shared';

type Draft = Omit<McqQuestionDoc, 'id'> & { id?: string };

const blankDraft = (position: number, stage: 1 | 2 = 1): Draft => ({
  position,
  stage,
  code: '',
  category: '',
  prompt: '',
  options: ['', '', '', ''],
  correctIndex: 0,
  points: stage === 1 ? 1 : 50,
  negativePoints: 0,
  explanation: '',
  lockOptions: false,
  isActive: true,
});

const IMPORT_EXAMPLE = `[
  {
    "category": "Networking",
    "prompt": "Which port does HTTPS use by default?",
    "options": ["80", "443", "22", "8080"],
    "correctIndex": 1,
    "points": 1,
    "negativePoints": 0,
    "stage": 1
  },
  {
    "stage": 2,
    "category": "C debugging",
    "prompt": "What does this program print?",
    "code": "#include <stdio.h>\nint main(void) {\n    printf(\"%d\", 7 / 2);\n    return 0;\n}",
    "options": ["3", "3.5", "4", "Compile error"],
    "correctIndex": 0
  }
]`;

const stageOf = (q: Pick<McqQuestionDoc, 'stage'>): 1 | 2 => (q.stage === 2 ? 2 : 1);

/** Tab inserts 4 spaces in code textareas instead of leaving the field. */
const handleCodeTab = (e: React.KeyboardEvent<HTMLTextAreaElement>, onChange: (v: string) => void) => {
  if (e.key !== 'Tab') return;
  e.preventDefault();
  const el = e.currentTarget;
  const { selectionStart: a, selectionEnd: b, value } = el;
  const next = `${value.slice(0, a)}    ${value.slice(b)}`;
  onChange(next);
  requestAnimationFrame(() => {
    el.selectionStart = el.selectionEnd = a + 4;
  });
};

export const QuestionsTab: React.FC<AdminTabProps> = ({ snap, api, adminToken, notify, fail, confirm }) => {
  const { questions, eventConfig } = snap;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importReplace, setImportReplace] = useState(false);

  // PDF import state
  const [pdfOpen, setPdfOpen] = useState(false);
  const [pdfParsing, setPdfParsing] = useState(false);
  const [pdfSubmitting, setPdfSubmitting] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfSource, setPdfSource] = useState<'gemini' | 'rule-based' | null>(null);
  const [pdfWarnings, setPdfWarnings] = useState<string[]>([]);
  const [pdfRows, setPdfRows] = useState<PdfImportedQuestion[]>([]);
  const [pdfPoints, setPdfPoints] = useState(1);
  const [pdfNegative, setPdfNegative] = useState(0);
  const [pdfReplace, setPdfReplace] = useState(false);
  const [pdfStage, setPdfStage] = useState<1 | 2>(1);
  const [stageFilter, setStageFilter] = useState<'all' | 1 | 2>('all');

  const live = eventConfig.phase === 'stage1' || eventConfig.phase === 'stage2';
  const liveStageNo = eventConfig.phase === 'stage1' ? 1 : 2;
  const nextPos = questions.reduce((m, q) => Math.max(m, q.position), 0) + 1;
  const visible = stageFilter === 'all' ? questions : questions.filter((q) => stageOf(q) === stageFilter);
  const active = visible.filter((q) => q.isActive);
  const totalPts = active.reduce((a, q) => a + q.points, 0);
  const countFor = (stage: 1 | 2) => questions.filter((q) => q.isActive && stageOf(q) === stage).length;
  const ptsFor = (stage: 1 | 2) =>
    questions.filter((q) => q.isActive && stageOf(q) === stage).reduce((a, q) => a + q.points, 0);

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      await api('/api/admin/questions', { method: 'POST', body: draft });
      notify(draft.id ? 'Question updated.' : 'Question added.');
      setDraft(null);
    } catch (err) {
      fail(err);
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (q: McqQuestionDoc) => {
    try {
      await api('/api/admin/questions', { method: 'POST', body: { ...q, isActive: !q.isActive } });
      notify(`Question ${q.isActive ? 'hidden' : 'shown'}.`);
    } catch (err) {
      fail(err);
    }
  };

  const runImport = async () => {
    try {
      const parsed = JSON.parse(importText);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const out = await api<{ added: number }>('/api/admin/questions/import', {
        method: 'POST',
        body: { questions: list, replace: importReplace },
      });
      notify(`Imported ${out.added} questions.`);
      setImportOpen(false);
      setImportText('');
    } catch (err) {
      fail(err instanceof SyntaxError ? new Error('That is not valid JSON.') : err);
    }
  };

  const handlePdfFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPdfError(null);
    setPdfParsing(true);
    setPdfRows([]);
    setPdfWarnings([]);
    setPdfSource(null);

    try {
      const form = new FormData();
      form.append('file', file);
      const headers: Record<string, string> = {};
      if (adminToken) headers.Authorization = `Bearer ${adminToken}`;
      const res = await fetch('/api/admin/questions/import-pdf', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: form,
      });
      const data = (await res.json().catch(() => ({}))) as Partial<PdfImportPreviewResponse> & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || `PDF upload failed (${res.status}).`);
      }
      setPdfSource(data.source ?? 'rule-based');
      setPdfWarnings(Array.isArray(data.warnings) ? data.warnings : []);
      setPdfRows(Array.isArray(data.questions) ? data.questions : []);
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Unable to extract questions from PDF.');
    } finally {
      setPdfParsing(false);
      e.target.value = '';
    }
  };

  const missingAnswerCount = pdfRows.filter(
    (r) =>
      r.correctIndex === null ||
      r.correctIndex < 0 ||
      r.correctIndex >= r.options.filter((o) => o.trim().length > 0).length
  ).length;
  const invalidOptionsCount = pdfRows.filter(
    (r) => !r.prompt.trim() || r.options.filter((o) => o.trim().length > 0).length < 2
  ).length;

  const confirmPdfImport = async () => {
    if (pdfRows.length === 0 || missingAnswerCount > 0 || invalidOptionsCount > 0) return;
    setPdfSubmitting(true);
    setPdfError(null);
    try {
      const payload = pdfRows.map((r) => ({
        category: r.category.trim() || 'General',
        prompt: r.prompt.trim(),
        options: r.options.map((o) => o.trim()).filter((o) => o.length > 0),
        correctIndex: r.correctIndex as number,
        points: r.points ?? pdfPoints,
        negativePoints: r.negativePoints ?? pdfNegative,
        explanation: r.explanation || '',
        lockOptions: Boolean(r.lockOptions),
        stage: pdfStage,
        code: r.code ?? null,
      }));
      const out = await api<{ added: number }>('/api/admin/questions/import', {
        method: 'POST',
        body: { questions: payload, replaceStage: pdfReplace ? pdfStage : undefined },
      });
      notify(`Imported ${out.added} questions into Stage ${pdfStage} from PDF.`);
      setPdfOpen(false);
      setPdfRows([]);
      setPdfWarnings([]);
      setPdfSource(null);
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setPdfSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        {([
          ['all', `All (${questions.length})`],
          [1, `Stage 1 · Quiz (${countFor(1)} active · ${ptsFor(1)} pts)`],
          [2, `Stage 2 · C code MCQs (${countFor(2)} active · ${ptsFor(2)} pts)`],
        ] as Array<['all' | 1 | 2, string]>).map(([key, label]) => (
          <button
            key={String(key)}
            type="button"
            onClick={() => setStageFilter(key)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-mono cursor-pointer ${
              stageFilter === key
                ? 'bg-[#0F2417] border-[#22C55E] text-[#86EFAC]'
                : 'bg-[#050806] border-[#22C55E]/20 text-[#9FB0A6] hover:border-[#22C55E]/50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <Panel
        title={`${
          stageFilter === 'all' ? 'All questions' : stageFilter === 1 ? 'Stage 1 · Quiz questions' : 'Stage 2 · C code MCQs'
        } (${active.length} active / ${visible.length})`}
        subtitle={`Multiple choice, graded on the server. Active total: ${totalPts} pts. Stage 2 questions can include a code snippet shown with line numbers. ${
          live ? `Stage ${liveStageNo} is live: you can fix wording, but not add, remove or hide questions.` : ''
        }`}
        padded={false}
        actions={
          <>
            <button
              type="button"
              className={btnGhost}
              onClick={() => {
                setPdfError(null);
                setPdfOpen(true);
              }}
              disabled={live}
            >
              <FileText className="w-3.5 h-3.5" /> Import from PDF
            </button>
            <button type="button" className={btnGhost} onClick={() => setImportOpen(true)} disabled={live}>
              <Upload className="w-3.5 h-3.5" /> Bulk import
            </button>
            <button
              type="button"
              className={btnPrimary}
              onClick={() => setDraft(blankDraft(nextPos, stageFilter === 2 ? 2 : 1))}
              disabled={live}
            >
              <Plus className="w-3.5 h-3.5" /> Add question
            </button>
          </>
        }
      >
        {visible.length === 0 ? (
          <EmptyState>No questions yet. Add one, import JSON, or import from a PDF.</EmptyState>
        ) : (
          <ul className="divide-y divide-[#22C55E]/10">
            {visible.map((q) => (
              <li key={q.id} className={`px-5 py-3.5 flex gap-4 ${q.isActive ? '' : 'opacity-50'}`}>
                <div className="font-mono text-xs text-[#4ADE80] w-8 pt-0.5">#{q.position}</div>
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <Badge
                      className={
                        stageOf(q) === 2
                          ? 'bg-sky-950/50 border-sky-500/40 text-sky-300'
                          : 'bg-[#050806] border-[#22C55E]/40 text-[#4ADE80]'
                      }
                    >
                      {stageOf(q) === 2 ? 'Stage 2 · Code' : 'Stage 1'}
                    </Badge>
                    {q.category && <Badge className="bg-[#050806] border-[#22C55E]/25 text-[#9FB0A6]">{q.category}</Badge>}
                    <Badge className="bg-[#0F2417] border-[#22C55E]/40 text-[#86EFAC]">+{q.points}</Badge>
                    {q.negativePoints > 0 && (
                      <Badge className="bg-red-950/50 border-red-500/40 text-red-300">-{q.negativePoints}</Badge>
                    )}
                    {q.lockOptions && (
                      <Badge className="bg-[#050806] border-[#22C55E]/25 text-[#86EFAC]">
                        <Lock className="w-2.5 h-2.5 inline mr-1" /> Locked options
                      </Badge>
                    )}
                    {!q.isActive && <Badge className="bg-[#050806] border-amber-500/40 text-amber-300">hidden</Badge>}
                  </div>
                  <div className="text-sm text-[#F1F5F2]">{q.prompt}</div>
                  {q.code && (
                    <pre
                      className="mt-1.5 max-h-28 overflow-auto rounded-md bg-[#050806] border border-[#22C55E]/15 px-3 py-2 text-[11px] leading-snug font-mono text-[#CBD5CE] whitespace-pre"
                      style={{ fontVariantLigatures: 'none', fontFeatureSettings: '"liga" 0, "calt" 0' }}
                    >
                      {q.code}
                    </pre>
                  )}
                  <div className="mt-1.5 grid sm:grid-cols-2 gap-x-4 gap-y-0.5 text-xs">
                    {q.options.map((o, i) => (
                      <div key={i} className={i === q.correctIndex ? 'text-[#4ADE80]' : 'text-[#9FB0A6]'}>
                        {String.fromCharCode(65 + i)}. {o}
                        {i === q.correctIndex && ' ✓'}
                      </div>
                    ))}
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row items-start gap-1.5 shrink-0">
                  <button
                    type="button"
                    title="Edit"
                    aria-label="Edit question"
                    className={btnGhost}
                    onClick={() =>
                      setDraft({
                        ...q,
                        options: [...q.options],
                        lockOptions: Boolean(q.lockOptions),
                        stage: stageOf(q),
                        code: q.code ?? '',
                      })
                    }
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Duplicate"
                    aria-label="Duplicate question"
                    className={btnGhost}
                    disabled={live}
                    onClick={() => {
                      const { id: _id, ...rest } = q;
                      setDraft({
                        ...rest,
                        options: [...q.options],
                        position: nextPos,
                        prompt: `${q.prompt} (copy)`,
                        lockOptions: Boolean(q.lockOptions),
                        stage: stageOf(q),
                        code: q.code ?? '',
                      });
                    }}
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button type="button" className={btnGhost} disabled={live} onClick={() => void toggleActive(q)}>
                    {q.isActive ? 'Hide' : 'Show'}
                  </button>
                  <button
                    type="button"
                    title="Delete"
                    aria-label="Delete question"
                    disabled={live}
                    className="p-2 rounded-lg border border-red-500/30 text-red-300 hover:bg-red-950/40 disabled:opacity-40 cursor-pointer"
                    onClick={() =>
                      confirm({
                        title: 'Delete this question?',
                        description: q.prompt,
                        confirmLabel: 'Delete',
                        danger: true,
                        onConfirm: async () => {
                          try {
                            await api(`/api/admin/questions/${encodeURIComponent(q.id)}`, { method: 'DELETE' });
                            notify('Question deleted.');
                          } catch (err) {
                            fail(err);
                          }
                        },
                      })
                    }
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {draft && (
        <Modal title={draft.id ? 'Edit question' : 'New question'} onClose={() => setDraft(null)}>
          <div className="space-y-4">
            <Field label="Stage" htmlFor="q-stage">
              <select
                id="q-stage"
                value={stageOf(draft)}
                disabled={live && Boolean(draft.id)}
                onChange={(e) => setDraft({ ...draft, stage: Number(e.target.value) === 2 ? 2 : 1 })}
                className={inputCls}
              >
                <option value={1}>Stage 1 · Quiz</option>
                <option value={2}>Stage 2 · C code MCQ</option>
              </select>
            </Field>
            <Field label="Question" htmlFor="q-prompt">
              <textarea
                id="q-prompt"
                rows={3}
                value={draft.prompt}
                onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
                className={inputCls}
              />
            </Field>
            <Field label="Code snippet (optional, shown with line numbers; spacing is kept)" htmlFor="q-code">
              <textarea
                id="q-code"
                rows={stageOf(draft) === 2 ? 12 : 4}
                spellCheck={false}
                value={draft.code ?? ''}
                placeholder={'#include <stdio.h>\nint main(void) {\n    ...\n}'}
                onKeyDown={(e) => handleCodeTab(e, (v) => setDraft({ ...draft, code: v }))}
                onChange={(e) => setDraft({ ...draft, code: e.target.value })}
                className={`${inputCls} font-mono text-xs whitespace-pre`}
                style={{ fontVariantLigatures: 'none', fontFeatureSettings: '"liga" 0, "calt" 0' }}
              />
            </Field>
            <div>
              <div className="text-xs font-medium text-[#9FB0A6] mb-1.5">Options (select the correct one)</div>
              <div className="space-y-2">
                {draft.options.map((opt, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="correct"
                      aria-label={`Option ${String.fromCharCode(65 + i)} is correct`}
                      checked={draft.correctIndex === i}
                      onChange={() => setDraft({ ...draft, correctIndex: i })}
                      className="accent-[#22C55E]"
                    />
                    <span className="font-mono text-xs text-[#6B7C72] w-4">{String.fromCharCode(65 + i)}</span>
                    <input
                      aria-label={`Option ${String.fromCharCode(65 + i)}`}
                      value={opt}
                      onChange={(e) => {
                        const options = [...draft.options];
                        options[i] = e.target.value;
                        setDraft({ ...draft, options });
                      }}
                      className={inputCls}
                    />
                    {draft.options.length > 2 && (
                      <button
                        type="button"
                        aria-label="Remove option"
                        className="text-[#6B7C72] hover:text-red-300 cursor-pointer"
                        onClick={() => {
                          const options = draft.options.filter((_, j) => j !== i);
                          const correctIndex =
                            draft.correctIndex === i ? 0 : draft.correctIndex > i ? draft.correctIndex - 1 : draft.correctIndex;
                          setDraft({ ...draft, options, correctIndex });
                        }}
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {draft.options.length < 6 && (
                <button
                  type="button"
                  className={`${btnGhost} mt-2`}
                  onClick={() => setDraft({ ...draft, options: [...draft.options, ''] })}
                >
                  <Plus className="w-3.5 h-3.5" /> Option
                </button>
              )}
            </div>
            <div className="space-y-1">
              <label
                className={`flex items-center gap-2 text-xs ${
                  live && Boolean(draft.id) ? 'text-[#6B7C72] cursor-not-allowed' : 'text-[#CBD5CE]'
                }`}
              >
                <input
                  type="checkbox"
                  disabled={live && Boolean(draft.id)}
                  checked={Boolean(draft.lockOptions)}
                  onChange={(e) => setDraft({ ...draft, lockOptions: e.target.checked })}
                  className="accent-[#22C55E] disabled:opacity-50"
                />
                Lock option order (disable per-squad shuffling for options like &ldquo;All of the above&rdquo;)
              </label>
              {live && Boolean(draft.id) && (
                <p className="text-[11px] text-amber-300/90 pl-5">
                  Locked while Stage {liveStageNo} is live so open participant screens keep consistent answer mapping.
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Field label="Category" htmlFor="q-cat">
                <input id="q-cat" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} className={inputCls} />
              </Field>
              <Field label="Points" htmlFor="q-pts">
                <input id="q-pts" type="number" min={0} value={draft.points} onChange={(e) => setDraft({ ...draft, points: Number(e.target.value) })} className={inputCls} />
              </Field>
              <Field label="Negative marks" htmlFor="q-neg">
                <input id="q-neg" type="number" min={0} value={draft.negativePoints} onChange={(e) => setDraft({ ...draft, negativePoints: Number(e.target.value) })} className={inputCls} />
              </Field>
              <Field label="Order" htmlFor="q-pos">
                <input id="q-pos" type="number" min={1} value={draft.position} onChange={(e) => setDraft({ ...draft, position: Number(e.target.value) })} className={inputCls} />
              </Field>
            </div>
            <Field label="Explanation (admin only)" htmlFor="q-exp">
              <textarea id="q-exp" rows={2} value={draft.explanation} onChange={(e) => setDraft({ ...draft, explanation: e.target.value })} className={inputCls} />
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" className={btnGhost} onClick={() => setDraft(null)}>
                Cancel
              </button>
              <button type="button" className={btnPrimary} disabled={saving} onClick={() => void save()}>
                {saving ? 'Saving...' : 'Save question'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {importOpen && (
        <Modal title="Bulk import questions" onClose={() => setImportOpen(false)}>
          <div className="space-y-3">
            <p className="text-xs text-[#9FB0A6]">
              Paste a JSON array. Each item needs <code>prompt</code>, <code>options</code> (2 to 6) and{' '}
              <code>correctIndex</code> (0 = first option). <code>points</code>, <code>negativePoints</code>,{' '}
              <code>category</code>, <code>stage</code> (1 or 2, default 1) and <code>code</code> (a code snippet, use{' '}
              <code>\n</code> for new lines) are optional.
            </p>
            <textarea
              aria-label="Questions JSON"
              rows={12}
              value={importText}
              placeholder={IMPORT_EXAMPLE}
              onChange={(e) => setImportText(e.target.value)}
              className={`${inputCls} font-mono text-xs`}
            />
            <label className="flex items-center gap-2 text-xs text-[#CBD5CE]">
              <input type="checkbox" checked={importReplace} onChange={(e) => setImportReplace(e.target.checked)} className="accent-[#22C55E]" />
              Replace all existing questions (both stages)
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" className={btnGhost} onClick={() => setImportOpen(false)}>
                Cancel
              </button>
              <button type="button" className={btnPrimary} disabled={!importText.trim()} onClick={() => void runImport()}>
                Import
              </button>
            </div>
          </div>
        </Modal>
      )}

      {pdfOpen && (
        <Modal title="Import quiz from PDF" wide onClose={() => setPdfOpen(false)}>
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-[#050806] border border-[#22C55E]/20 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-[#F1F5F2]">Upload PDF (max 15 MB)</div>
                  <div className="text-[11px] text-[#9FB0A6]">
                    Supports numbered questions (1., Q1)), options (A-D / a-d), inline Answer: lines, and trailing answer keys.
                  </div>
                </div>
                <label className={`${btnPrimary} cursor-pointer`}>
                  <Upload className="w-3.5 h-3.5" />
                  <span>{pdfParsing ? 'Extracting...' : 'Choose PDF file'}</span>
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    aria-label="Upload quiz PDF"
                    disabled={pdfParsing}
                    onChange={(e) => void handlePdfFileChange(e)}
                    className="sr-only"
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-[#22C55E]/10">
                <Field label="Import into" htmlFor="pdf-stage">
                  <select
                    id="pdf-stage"
                    value={pdfStage}
                    onChange={(e) => setPdfStage(Number(e.target.value) === 2 ? 2 : 1)}
                    className={inputCls}
                  >
                    <option value={1}>Stage 1 · Quiz</option>
                    <option value={2}>Stage 2 · C code MCQs</option>
                  </select>
                </Field>
                <Field label="Default points" htmlFor="pdf-pts">
                  <input
                    id="pdf-pts"
                    type="number"
                    min={0}
                    value={pdfPoints}
                    onChange={(e) => setPdfPoints(Number(e.target.value) || 0)}
                    className={inputCls}
                  />
                </Field>
                <Field label="Default negative marks" htmlFor="pdf-neg">
                  <input
                    id="pdf-neg"
                    type="number"
                    min={0}
                    value={pdfNegative}
                    onChange={(e) => setPdfNegative(Number(e.target.value) || 0)}
                    className={inputCls}
                  />
                </Field>
                <div className="flex items-end pb-2">
                  <label className="flex items-center gap-2 text-xs text-[#CBD5CE]">
                    <input
                      type="checkbox"
                      checked={pdfReplace}
                      onChange={(e) => setPdfReplace(e.target.checked)}
                      className="accent-[#22C55E]"
                    />
                    Replace this stage&apos;s questions
                  </label>
                </div>
              </div>
            </div>

            {pdfError && (
              <div className="p-3 rounded-lg bg-red-950/60 border border-red-500/40 text-xs text-red-200 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-400" />
                {pdfError}
              </div>
            )}

            {pdfWarnings.length > 0 && (
              <div className="p-3 rounded-lg bg-amber-950/50 border border-amber-500/40 text-xs text-amber-200 space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-300" />
                  Parser notices
                </div>
                <ul className="list-disc pl-5 space-y-0.5">
                  {pdfWarnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            {pdfRows.length > 0 && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="text-[#CBD5CE]">
                    Extracted <span className="font-mono font-bold text-[#86EFAC]">{pdfRows.length}</span> questions
                    {pdfSource && (
                      <Badge className="ml-2 bg-[#0F2417] border-[#22C55E]/35 text-[#86EFAC]">
                        {pdfSource === 'gemini' ? 'Gemini AI' : 'Rule-based parser'}
                      </Badge>
                    )}
                  </div>
                  {missingAnswerCount > 0 && (
                    <span className="text-amber-300 font-mono">
                      {missingAnswerCount} question{missingAnswerCount === 1 ? '' : 's'} need a correct answer selected
                    </span>
                  )}
                </div>

                <div className="max-h-[45vh] overflow-y-auto space-y-3 pr-1">
                  {pdfRows.map((row, idx) => {
                    const needsAnswer =
                      row.correctIndex === null ||
                      row.correctIndex < 0 ||
                      row.correctIndex >= row.options.length;
                    return (
                      <div
                        key={idx}
                        className={`p-3.5 rounded-xl border space-y-2.5 ${
                          needsAnswer
                            ? 'bg-amber-950/20 border-amber-500/50'
                            : 'bg-[#050806] border-[#22C55E]/20'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 flex-1">
                            <span className="font-mono text-xs text-[#4ADE80]">#{idx + 1}</span>
                            <input
                              aria-label={`Question ${idx + 1} category`}
                              value={row.category}
                              onChange={(e) => {
                                const next = [...pdfRows];
                                next[idx] = { ...row, category: e.target.value };
                                setPdfRows(next);
                              }}
                              placeholder="Category"
                              className={`${inputCls} w-36 py-1 text-xs`}
                            />
                            {needsAnswer && (
                              <Badge className="bg-amber-950/70 border-amber-500/60 text-amber-300">
                                Pick correct option
                              </Badge>
                            )}
                            {row.warning && (
                              <Badge className="bg-amber-950/60 border-amber-500/40 text-amber-200">
                                {row.warning}
                              </Badge>
                            )}
                          </div>
                          <button
                            type="button"
                            aria-label={`Remove extracted question ${idx + 1}`}
                            onClick={() => setPdfRows(pdfRows.filter((_, j) => j !== idx))}
                            className="p-1.5 rounded border border-red-500/30 text-red-300 hover:bg-red-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <textarea
                          rows={2}
                          aria-label={`Question ${idx + 1} prompt`}
                          value={row.prompt}
                          onChange={(e) => {
                            const next = [...pdfRows];
                            next[idx] = { ...row, prompt: e.target.value };
                            setPdfRows(next);
                          }}
                          className={`${inputCls} text-xs`}
                        />

                        <div className="grid sm:grid-cols-2 gap-2">
                          {row.options.map((opt, oi) => (
                            <div key={oi} className="flex items-center gap-2">
                              <input
                                type="radio"
                                name={`pdf-correct-${idx}`}
                                aria-label={`Q${idx + 1} option ${String.fromCharCode(65 + oi)} correct`}
                                checked={row.correctIndex === oi}
                                onChange={() => {
                                  const next = [...pdfRows];
                                  next[idx] = { ...row, correctIndex: oi };
                                  setPdfRows(next);
                                }}
                                className="accent-[#22C55E]"
                              />
                              <span className="font-mono text-xs text-[#6B7C72] w-4">{String.fromCharCode(65 + oi)}</span>
                              <input
                                aria-label={`Q${idx + 1} option ${String.fromCharCode(65 + oi)}`}
                                value={opt}
                                onChange={(e) => {
                                  const options = [...row.options];
                                  options[oi] = e.target.value;
                                  const next = [...pdfRows];
                                  next[idx] = { ...row, options };
                                  setPdfRows(next);
                                }}
                                className={`${inputCls} py-1 text-xs`}
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-[#22C55E]/15">
              <button type="button" className={btnGhost} onClick={() => setPdfOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className={btnPrimary}
                disabled={pdfRows.length === 0 || missingAnswerCount > 0 || invalidOptionsCount > 0 || pdfSubmitting}
                onClick={() => void confirmPdfImport()}
              >
                {pdfSubmitting ? 'Importing...' : `Import ${pdfRows.length} question${pdfRows.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};

export const Modal: React.FC<{ title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }> = ({
  title,
  onClose,
  children,
  wide,
}) => {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 bg-[#050806]/85 backdrop-blur-sm flex items-start sm:items-center justify-center p-4 overflow-y-auto">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`w-full ${wide ? 'max-w-4xl' : 'max-w-2xl'} bg-[#09110D] border border-[#22C55E]/35 rounded-xl p-6 shadow-[0_24px_64px_rgba(0,0,0,0.8)] my-8`}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-xl font-bold uppercase">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="text-[#9FB0A6] hover:text-[#F1F5F2] cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};
