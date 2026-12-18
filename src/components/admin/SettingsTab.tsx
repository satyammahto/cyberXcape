import React, { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import type { BrandingConfigDoc } from '../../types/cyberxcape';
import { type AdminTabProps, Field, Panel, btnPrimary, inputCls, monoInputCls } from './shared';

export const SettingsTab: React.FC<AdminTabProps & { onBrandingUpdated: (b: BrandingConfigDoc) => void }> = ({
  snap,
  api,
  notify,
  fail,
  onBrandingUpdated,
}) => {
  const cfg = snap.eventConfig;
  const live = cfg.phase === 'stage1' || cfg.phase === 'stage2';
  const fromCfg = () => ({
    accessCode: cfg.accessCode || '',
    stage1DurationMin: String(Math.round(cfg.stage1DurationSec / 60)),
    stage2DurationMin: String(Math.round(cfg.stage2DurationSec / 60)),
    stage1CutoffScore: String(cfg.stage1CutoffScore ?? 100),
    maxTeams: String(cfg.maxTeams ?? 0),
    shuffleQuestions: cfg.shuffleQuestions !== false,
    shuffleOptions: cfg.shuffleOptions !== false,
    shuffleChallenges: cfg.shuffleChallenges !== false,
    maxStrikes: String(cfg.maxStrikes ?? 3),
    stage1SpeedBonus: String(cfg.stage1SpeedBonus ?? 150),
    stage2SpeedBonus: String(cfg.stage2SpeedBonus ?? 200),
  });
  const [form, setForm] = useState(fromCfg);
  const [dirty, setDirty] = useState(false);
  const [college, setCollege] = useState(snap.branding.collegeLogoUrl || '');
  const [spca, setSpca] = useState(snap.branding.spcaLogoUrl || '');

  useEffect(() => {
    if (!dirty) setForm(fromCfg());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg.updatedAt]);

  const set = (patch: Partial<ReturnType<typeof fromCfg>>) => {
    setDirty(true);
    setForm((f) => ({ ...f, ...patch }));
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/admin/settings', {
        method: 'POST',
        body: {
          ...form,
          stage1DurationMin: Number(form.stage1DurationMin),
          stage2DurationMin: Number(form.stage2DurationMin),
          stage1CutoffScore: Number(form.stage1CutoffScore),
          maxTeams: Number(form.maxTeams),
          maxStrikes: Number(form.maxStrikes),
          stage1SpeedBonus: Number(form.stage1SpeedBonus),
          stage2SpeedBonus: Number(form.stage2SpeedBonus),
        },
      });
      setDirty(false);
      notify('Event settings saved.');
    } catch (err) {
      fail(err);
    }
  };

  const saveLogos = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const data = await api<{ branding: BrandingConfigDoc }>('/api/admin/branding', {
        method: 'POST',
        body: { collegeLogoUrl: college.trim() || null, spcaLogoUrl: spca.trim() || null },
      });
      onBrandingUpdated(data.branding);
      notify('Logos updated on every screen.');
    } catch (err) {
      fail(err);
    }
  };

  return (
    <div className="grid lg:grid-cols-[1.4fr_1fr] gap-5 items-start">
      <Panel
        title="Event & stage settings"
        subtitle={live ? 'A stage is live: a new duration applies to the running timer too.' : 'Applies to the next stage you start.'}
      >
        <form onSubmit={saveSettings} className="space-y-5">
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label="Access code (shared with participants)" htmlFor="s-code">
              <input id="s-code" value={form.accessCode} onChange={(e) => set({ accessCode: e.target.value.toUpperCase() })} className={`${monoInputCls} uppercase tracking-widest`} />
            </Field>
            <Field label="Max squads" htmlFor="s-max" hint="0 = no limit">
              <input id="s-max" type="number" min={0} value={form.maxTeams} onChange={(e) => set({ maxTeams: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Max anti-cheat strikes" htmlFor="s-strikes" hint="1 to 20 (default 3)">
              <input id="s-strikes" type="number" min={1} max={20} value={form.maxStrikes} onChange={(e) => set({ maxStrikes: e.target.value })} className={inputCls} />
            </Field>
          </div>

          <fieldset className="p-4 rounded-lg border border-[#22C55E]/15 space-y-4">
            <legend className="px-2 text-xs font-mono uppercase text-[#4ADE80]">Stage 1 · Quiz</legend>
            <div className="grid sm:grid-cols-3 gap-4">
              <Field label="Duration (minutes)" htmlFor="s-d1">
                <input id="s-d1" type="number" min={1} value={form.stage1DurationMin} onChange={(e) => set({ stage1DurationMin: e.target.value })} className={inputCls} />
              </Field>
              <Field label="Qualify cutoff (pts)" htmlFor="s-cut" hint="Score needed for Stage 2">
                <input id="s-cut" type="number" value={form.stage1CutoffScore} onChange={(e) => set({ stage1CutoffScore: e.target.value })} className={inputCls} />
              </Field>
              <Field label="Max speed bonus" htmlFor="s-b1" hint="0 turns it off">
                <input id="s-b1" type="number" min={0} value={form.stage1SpeedBonus} onChange={(e) => set({ stage1SpeedBonus: e.target.value })} className={inputCls} />
              </Field>
            </div>
            <div className="space-y-2">
              <label className={`flex items-center gap-2 text-sm ${cfg.phase === 'stage1' ? 'text-[#6B7C72] cursor-not-allowed' : 'text-[#CBD5CE]'}`}>
                <input
                  type="checkbox"
                  disabled={cfg.phase === 'stage1'}
                  checked={form.shuffleQuestions}
                  onChange={(e) => set({ shuffleQuestions: e.target.checked })}
                  className="accent-[#22C55E] disabled:opacity-50"
                />
                Shuffle question order for each squad
              </label>
              <label className={`flex items-center gap-2 text-sm ${cfg.phase === 'stage1' ? 'text-[#6B7C72] cursor-not-allowed' : 'text-[#CBD5CE]'}`}>
                <input
                  type="checkbox"
                  disabled={cfg.phase === 'stage1'}
                  checked={form.shuffleOptions}
                  onChange={(e) => set({ shuffleOptions: e.target.checked })}
                  className="accent-[#22C55E] disabled:opacity-50"
                />
                Shuffle answer options for each squad
              </label>
              {cfg.phase === 'stage1' && (
                <p className="text-[11px] text-amber-300/90">
                  Shuffling toggles are locked while Stage 1 is live so open participant screens keep consistent answer mapping.
                </p>
              )}
            </div>
          </fieldset>

          <fieldset className="p-4 rounded-lg border border-[#22C55E]/15 space-y-4">
            <legend className="px-2 text-xs font-mono uppercase text-[#4ADE80]">Stage 2 · Programs</legend>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Duration (minutes)" htmlFor="s-d2">
                <input id="s-d2" type="number" min={1} value={form.stage2DurationMin} onChange={(e) => set({ stage2DurationMin: e.target.value })} className={inputCls} />
              </Field>
              <Field label="Max speed bonus" htmlFor="s-b2" hint="0 turns it off">
                <input id="s-b2" type="number" min={0} value={form.stage2SpeedBonus} onChange={(e) => set({ stage2SpeedBonus: e.target.value })} className={inputCls} />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm text-[#CBD5CE]">
              <input type="checkbox" checked={form.shuffleChallenges} onChange={(e) => set({ shuffleChallenges: e.target.checked })} className="accent-[#22C55E]" />
              Shuffle program order for each squad
            </label>
          </fieldset>

          <button type="submit" className={btnPrimary}>
            <Save className="w-3.5 h-3.5" /> Save settings
          </button>
        </form>
      </Panel>

      <Panel title="Logos" subtitle="Image URLs (https). Leave blank for the built-in crests.">
        <form onSubmit={saveLogos} className="space-y-4">
          <Field label="College logo URL" htmlFor="s-college">
            <input id="s-college" type="url" value={college} onChange={(e) => setCollege(e.target.value)} placeholder="https://example.edu/logo.png" className={inputCls} />
          </Field>
          <Field label="SPCA / department logo URL" htmlFor="s-spca">
            <input id="s-spca" type="url" value={spca} onChange={(e) => setSpca(e.target.value)} placeholder="https://example.edu/spca.png" className={inputCls} />
          </Field>
          <button type="submit" className={btnPrimary}>
            Save logos
          </button>
        </form>
      </Panel>
    </div>
  );
};
