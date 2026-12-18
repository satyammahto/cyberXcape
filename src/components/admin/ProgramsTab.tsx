import React, { useState } from 'react';
import { Copy, FlaskConical, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { ChallengeDoc, DiagnosticCaseResult } from '../../types/cyberxcape';
import { type AdminTabProps, Badge, EmptyState, Field, Panel, btnGhost, btnPrimary, inputCls, monoInputCls } from './shared';
import { Modal } from './QuestionsTab';

interface CaseDraft {
  name: string;
  args: string; // JSON array text
  expected: string; // JSON text
  isSample: boolean;
}

interface ProgramDraft extends Omit<ChallengeDoc, 'id' | 'cases'> {
  id?: string;
  cases: CaseDraft[];
}

const toDraft = (c: ChallengeDoc): ProgramDraft => ({
  ...c,
  cases: c.cases.map((tc) => ({
    name: tc.name,
    args: JSON.stringify(tc.args),
    expected: JSON.stringify(tc.expected),
    isSample: Boolean(tc.isSample),
  })),
});

const blankDraft = (position: number): ProgramDraft => ({
  position,
  title: '',
  category: '',
  description: '',
  functionName: 'solve',
  starterCode: 'function solve(input) {\n  // BUG: fix me\n  return input;\n}',
  referenceSolution: '',
  points: 200,
  sampleCaseDescription: '',
  isActive: true,
  cases: [
    { name: 'Sample 1', args: '[1]', expected: '1', isSample: true },
    { name: 'Hidden 1', args: '[2]', expected: '2', isSample: false },
  ],
});

function toPayload(d: ProgramDraft) {
  const cases = d.cases.map((c, i) => {
    let args: unknown;
    let expected: unknown;
    try {
      args = JSON.parse(c.args);
    } catch {
      throw new Error(`Test case ${i + 1}: arguments are not valid JSON. Example: [1, "two", [3]]`);
    }
    if (!Array.isArray(args)) throw new Error(`Test case ${i + 1}: arguments must be a JSON array, e.g. [5] or [1, 2].`);
    try {
      expected = JSON.parse(c.expected);
    } catch {
      throw new Error(`Test case ${i + 1}: expected output is not valid JSON. Strings need quotes: "abc".`);
    }
    return { name: c.name, args, expected, isSample: c.isSample };
  });
  return { ...d, cases };
}

export const ProgramsTab: React.FC<AdminTabProps> = ({ snap, api, notify, fail, confirm }) => {
  const { challenges, eventConfig } = snap;
  const [draft, setDraft] = useState<ProgramDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testOut, setTestOut] = useState<{ passedCount: number; totalCases: number; results: DiagnosticCaseResult[] } | null>(null);
  const live = eventConfig.phase === 'stage2';
  const nextPos = challenges.reduce((m, c) => Math.max(m, c.position), 0) + 1;
  const active = challenges.filter((c) => c.isActive);

  const open = (d: ProgramDraft) => {
    setTestOut(null);
    setDraft(d);
  };

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      await api('/api/admin/challenges', { method: 'POST', body: toPayload(draft) });
      notify(draft.id ? 'Program updated.' : 'Program added.');
      setDraft(null);
    } catch (err) {
      fail(err);
    } finally {
      setSaving(false);
    }
  };

  const testReference = async () => {
    if (!draft) return;
    setTesting(true);
    try {
      const out = await api<{ passedCount: number; totalCases: number; results: DiagnosticCaseResult[] }>(
        '/api/admin/challenges/test',
        { method: 'POST', body: toPayload(draft) }
      );
      setTestOut(out);
    } catch (err) {
      fail(err);
    } finally {
      setTesting(false);
    }
  };

  const toggleActive = async (c: ChallengeDoc) => {
    try {
      await api('/api/admin/challenges', { method: 'POST', body: { ...c, isActive: !c.isActive } });
      notify(`Program ${c.isActive ? 'hidden' : 'shown'}.`);
    } catch (err) {
      fail(err);
    }
  };

  const updateCase = (i: number, patch: Partial<CaseDraft>) => {
    if (!draft) return;
    const cases = draft.cases.map((c, j) => (j === i ? { ...c, ...patch } : c));
    setDraft({ ...draft, cases });
  };

  return (
    <div className="space-y-5">
      <Panel
        title={`Stage 2 · Programs (${active.length} active / ${challenges.length})`}
        subtitle={`JavaScript functions with hidden test cases. Points are split by tests passed. Code runs in a locked-down sandbox process. ${
          live ? 'Stage 2 is live: you can fix wording, but not add, remove or hide programs.' : ''
        }`}
        padded={false}
        actions={
          <button type="button" className={btnPrimary} disabled={live} onClick={() => open(blankDraft(nextPos))}>
            <Plus className="w-3.5 h-3.5" /> Add program
          </button>
        }
      >
        {challenges.length === 0 ? (
          <EmptyState>No programs yet.</EmptyState>
        ) : (
          <ul className="divide-y divide-[#22C55E]/10">
            {challenges.map((c) => {
              const samples = c.cases.filter((tc) => tc.isSample).length;
              return (
                <li key={c.id} className={`px-5 py-3.5 flex gap-4 ${c.isActive ? '' : 'opacity-50'}`}>
                  <div className="font-mono text-xs text-[#4ADE80] w-8 pt-0.5">#{c.position}</div>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <span className="text-sm font-semibold text-[#F1F5F2]">{c.title}</span>
                      {c.category && <Badge className="bg-[#050806] border-[#22C55E]/25 text-[#9FB0A6]">{c.category}</Badge>}
                      <Badge className="bg-[#0F2417] border-[#22C55E]/40 text-[#86EFAC]">{c.points} pts</Badge>
                      <Badge className="bg-[#050806] border-[#22C55E]/25 text-[#9FB0A6]">
                        {c.cases.length} tests · {samples} visible
                      </Badge>
                      {!c.referenceSolution && (
                        <Badge className="bg-[#050806] border-amber-500/40 text-amber-300">no reference solution</Badge>
                      )}
                      {!c.isActive && <Badge className="bg-[#050806] border-amber-500/40 text-amber-300">hidden</Badge>}
                    </div>
                    <div className="text-xs text-[#9FB0A6] line-clamp-2">{c.description}</div>
                    <div className="text-[11px] font-mono text-[#6B7C72] mt-1">{c.functionName}(...)</div>
                  </div>
                  <div className="flex flex-col sm:flex-row items-start gap-1.5 shrink-0">
                    <button type="button" aria-label="Edit program" title="Edit" className={btnGhost} onClick={() => open(toDraft(c))}>
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Duplicate program"
                      title="Duplicate"
                      className={btnGhost}
                      disabled={live}
                      onClick={() => {
                        const { id: _id, ...rest } = toDraft(c);
                        open({ ...rest, position: nextPos, title: `${c.title} (copy)` });
                      }}
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" className={btnGhost} disabled={live} onClick={() => void toggleActive(c)}>
                      {c.isActive ? 'Hide' : 'Show'}
                    </button>
                    <button
                      type="button"
                      aria-label="Delete program"
                      title="Delete"
                      disabled={live}
                      className="p-2 rounded-lg border border-red-500/30 text-red-300 hover:bg-red-950/40 disabled:opacity-40 cursor-pointer"
                      onClick={() =>
                        confirm({
                          title: `Delete "${c.title}"?`,
                          description: 'Squads that already wrote code for it lose that draft.',
                          confirmLabel: 'Delete',
                          danger: true,
                          onConfirm: async () => {
                            try {
                              await api(`/api/admin/challenges/${encodeURIComponent(c.id)}`, { method: 'DELETE' });
                              notify('Program deleted.');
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
              );
            })}
          </ul>
        )}
      </Panel>

      {draft && (
        <Modal title={draft.id ? 'Edit program' : 'New program'} onClose={() => setDraft(null)} wide>
          <div className="space-y-4">
            <div className="grid sm:grid-cols-[2fr_1fr_1fr_1fr_0.7fr] gap-3">
              <Field label="Title" htmlFor="p-title">
                <input id="p-title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className={inputCls} />
              </Field>
              <Field label="Category" htmlFor="p-cat">
                <input id="p-cat" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} className={inputCls} />
              </Field>
              <Field label="Function name" htmlFor="p-fn">
                <input id="p-fn" value={draft.functionName} onChange={(e) => setDraft({ ...draft, functionName: e.target.value.trim() })} className={monoInputCls} />
              </Field>
              <Field label="Points" htmlFor="p-pts">
                <input id="p-pts" type="number" min={0} value={draft.points} onChange={(e) => setDraft({ ...draft, points: Number(e.target.value) })} className={inputCls} />
              </Field>
              <Field label="Order" htmlFor="p-pos">
                <input id="p-pos" type="number" min={1} value={draft.position} onChange={(e) => setDraft({ ...draft, position: Number(e.target.value) })} className={inputCls} />
              </Field>
            </div>
            <Field label="Task description (shown to squads)" htmlFor="p-desc">
              <textarea id="p-desc" rows={3} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Example line (shown to squads)" htmlFor="p-sample" hint='e.g. sum(1, 2) -> 3'>
              <input id="p-sample" value={draft.sampleCaseDescription} onChange={(e) => setDraft({ ...draft, sampleCaseDescription: e.target.value })} className={monoInputCls} />
            </Field>
            <div className="grid lg:grid-cols-2 gap-3">
              <Field label="Starter code (buggy version squads start from)" htmlFor="p-starter">
                <textarea id="p-starter" rows={9} spellCheck={false} value={draft.starterCode} onChange={(e) => setDraft({ ...draft, starterCode: e.target.value })} className={`${monoInputCls} text-xs`} />
              </Field>
              <Field label="Reference solution (admin only, used to check your tests)" htmlFor="p-ref">
                <textarea id="p-ref" rows={9} spellCheck={false} value={draft.referenceSolution} onChange={(e) => setDraft({ ...draft, referenceSolution: e.target.value })} className={`${monoInputCls} text-xs`} />
              </Field>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <div className="text-xs font-medium text-[#9FB0A6]">
                  Test cases · arguments as a JSON array, expected output as JSON. "Visible" cases run when squads press Test; all cases count for the score.
                </div>
              </div>
              <div className="space-y-2">
                {draft.cases.map((c, i) => {
                  const r = testOut?.results[i];
                  return (
                    <div key={i} className="grid grid-cols-[1.2fr_1.5fr_1fr_auto_auto] gap-2 items-center">
                      <input aria-label={`Case ${i + 1} name`} value={c.name} onChange={(e) => updateCase(i, { name: e.target.value })} className={`${inputCls} text-xs`} />
                      <input aria-label={`Case ${i + 1} arguments`} value={c.args} onChange={(e) => updateCase(i, { args: e.target.value })} className={`${monoInputCls} text-xs`} placeholder="[1, 2]" />
                      <input aria-label={`Case ${i + 1} expected`} value={c.expected} onChange={(e) => updateCase(i, { expected: e.target.value })} className={`${monoInputCls} text-xs ${r ? (r.passed ? 'border-[#22C55E]' : 'border-red-500') : ''}`} placeholder="3" />
                      <label className="flex items-center gap-1 text-[11px] text-[#9FB0A6]">
                        <input type="checkbox" checked={c.isSample} onChange={(e) => updateCase(i, { isSample: e.target.checked })} className="accent-[#22C55E]" />
                        Visible
                      </label>
                      <button
                        type="button"
                        aria-label="Remove case"
                        className="text-[#6B7C72] hover:text-red-300 cursor-pointer"
                        onClick={() => setDraft({ ...draft, cases: draft.cases.filter((_, j) => j !== i) })}
                      >
                        <X className="w-4 h-4" />
                      </button>
                      {r && !r.passed && (
                        <div className="col-span-5 text-[11px] font-mono text-red-300 -mt-1">
                          got {r.actual}
                          {r.error ? ` · ${r.error}` : ''}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <button
                type="button"
                className={`${btnGhost} mt-2`}
                onClick={() =>
                  setDraft({
                    ...draft,
                    cases: [...draft.cases, { name: `Hidden ${draft.cases.length + 1}`, args: '[]', expected: 'null', isSample: false }],
                  })
                }
              >
                <Plus className="w-3.5 h-3.5" /> Test case
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#22C55E]/15">
              <div className="flex items-center gap-3">
                <button type="button" className={btnGhost} disabled={testing} onClick={() => void testReference()}>
                  <FlaskConical className="w-3.5 h-3.5" /> {testing ? 'Running...' : 'Run reference solution'}
                </button>
                {testOut && (
                  <span className={`text-xs font-mono ${testOut.passedCount === testOut.totalCases ? 'text-[#4ADE80]' : 'text-red-300'}`}>
                    {testOut.passedCount}/{testOut.totalCases} passed
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <button type="button" className={btnGhost} onClick={() => setDraft(null)}>
                  Cancel
                </button>
                <button type="button" className={btnPrimary} disabled={saving} onClick={() => void save()}>
                  {saving ? 'Saving...' : 'Save program'}
                </button>
              </div>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};
