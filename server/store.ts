import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  BrandingConfigDoc,
  ChallengeDoc,
  EventConfigDoc,
  McqQuestionDoc,
  StageResultDoc,
  TeamDoc,
} from '../src/types/cyberxcape.ts';

/**
 * Persistence for the arena.
 *
 * The server keeps the live state in memory (fast, single source of truth while
 * running) and writes every change through to a store:
 *   - SupabaseStore: Postgres tables arena_* (see supabase/schema.sql). Used when
 *     SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set. Survives restarts and
 *     redeploys, and you can browse/export the data in the Supabase dashboard.
 *   - FileStore: a local JSON file. Fine for local dev; on Cloud Run / AI Studio
 *     the file is wiped on every restart.
 *
 * Run ONE server instance per event: state lives in that process's memory.
 */

export interface PersistedState {
  eventConfig: EventConfigDoc;
  branding: BrandingConfigDoc;
  teams: Record<string, TeamDoc>;
  results: Record<string, StageResultDoc>;
  questions: McqQuestionDoc[];
  challenges: ChallengeDoc[];
}

export interface StateStore {
  readonly kind: 'file' | 'supabase';
  /** Returns null when nothing has been saved yet. */
  load(): Promise<Partial<PersistedState> | null>;
  loadSync?(): Partial<PersistedState> | null;
  /** Saves now (file) or soon (supabase, debounced). */
  save(state: PersistedState, opts?: { immediate?: boolean }): void;
  /** Resolves once every pending write has reached the store. */
  flush(): Promise<void>;
}

// ---------------------------------------------------------------- file store

export class FileStore implements StateStore {
  readonly kind = 'file' as const;
  private timer: NodeJS.Timeout | null = null;
  private latest: PersistedState | null = null;
  private readonly file: string;

  constructor(file: string) {
    this.file = file;
  }

  loadSync(): Partial<PersistedState> | null {
    try {
      if (!fs.existsSync(this.file)) return null;
      return JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<PersistedState>;
    } catch {
      return null;
    }
  }

  async load(): Promise<Partial<PersistedState> | null> {
    return this.loadSync();
  }

  private writeNow(state: PersistedState): void {
    const tmp = `${this.file}.tmp`;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  save(state: PersistedState, opts: { immediate?: boolean } = {}): void {
    if (opts.immediate) {
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      this.writeNow(state);
      return;
    }
    this.latest = state;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.latest) return;
      const tmp = `${this.file}.tmp`;
      const payload = JSON.stringify(this.latest, null, 2);
      void fs.promises
        .writeFile(tmp, payload, 'utf8')
        .then(() => fs.promises.rename(tmp, this.file))
        .catch(() => {});
    }, 500);
    this.timer.unref();
  }

  async flush(): Promise<void> {
    if (this.timer && this.latest) {
      clearTimeout(this.timer);
      this.timer = null;
      this.writeNow(this.latest);
    }
  }
}

// ------------------------------------------------------------ supabase store

const camelToSnake = (k: string) => k.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);
const snakeToCamel = (k: string) => k.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());

function toRow(doc: object): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc)) row[camelToSnake(k)] = v === undefined ? null : v;
  return row;
}

function fromRow<T>(row: Record<string, unknown>): T {
  const doc: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) doc[snakeToCamel(k)] = v;
  return doc as T;
}

interface TableSpec {
  table: string;
  key: string; // snake_case primary key column
}

const SETTINGS: TableSpec = { table: 'arena_settings', key: 'id' };
const QUESTIONS: TableSpec = { table: 'arena_questions', key: 'id' };
const CHALLENGES: TableSpec = { table: 'arena_challenges', key: 'id' };
const TEAMS: TableSpec = { table: 'arena_teams', key: 'team_code' };
const RESULTS: TableSpec = { table: 'arena_results', key: 'team_code' };
// Write order matters: results reference teams.
const WRITE_ORDER = [SETTINGS, QUESTIONS, CHALLENGES, TEAMS, RESULTS];

function stateToRows(state: PersistedState): Map<string, Record<string, unknown>[]> {
  const settings = {
    id: 1,
    ...toRow(state.eventConfig),
    college_logo_url: state.branding.collegeLogoUrl ?? null,
    spca_logo_url: state.branding.spcaLogoUrl ?? null,
    branding_updated_at: state.branding.updatedAt ?? null,
  };
  return new Map([
    [SETTINGS.table, [settings]],
    [QUESTIONS.table, state.questions.map(toRow)],
    [CHALLENGES.table, state.challenges.map(toRow)],
    [TEAMS.table, Object.values(state.teams).map(toRow)],
    [RESULTS.table, Object.values(state.results).map(toRow)],
  ]);
}

export class SupabaseStore implements StateStore {
  readonly kind = 'supabase' as const;
  private readonly db: SupabaseClient;
  /** table -> (primary key -> JSON of the row last written) */
  private saved = new Map<string, Map<string, string>>();
  private latest: PersistedState | null = null;
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<void> | null = null;
  private pending = false;
  private lastError: Error | null = null;

  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  async load(): Promise<Partial<PersistedState> | null> {
    const fetchAll = async (spec: TableSpec) => {
      const rows: Record<string, unknown>[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await this.db
          .from(spec.table)
          .select('*')
          .order(spec.key)
          .range(from, from + 999);
        if (error) throw new Error(`Supabase load ${spec.table}: ${error.message}`);
        rows.push(...(data || []));
        if (!data || data.length < 1000) break;
      }
      return rows;
    };

    const [settingsRows, questionRows, challengeRows, teamRows, resultRows] = await Promise.all(
      WRITE_ORDER.map(fetchAll)
    );

    if (
      settingsRows.length === 0 &&
      questionRows.length === 0 &&
      challengeRows.length === 0 &&
      teamRows.length === 0
    ) {
      return null;
    }

    const out: Partial<PersistedState> = {};
    if (settingsRows[0]) {
      const {
        id: _id,
        collegeLogoUrl,
        spcaLogoUrl,
        brandingUpdatedAt,
        ...eventConfig
      } = fromRow<Record<string, unknown>>(settingsRows[0]);
      out.eventConfig = stripNulls(eventConfig) as unknown as EventConfigDoc;
      out.branding = {
        collegeLogoUrl: (collegeLogoUrl as string | null) ?? null,
        spcaLogoUrl: (spcaLogoUrl as string | null) ?? null,
        updatedAt: (brandingUpdatedAt as string | undefined) ?? undefined,
      };
    }
    if (questionRows.length > 0) out.questions = questionRows.map((r) => fromRow<McqQuestionDoc>(r));
    if (challengeRows.length > 0) out.challenges = challengeRows.map((r) => fromRow<ChallengeDoc>(r));
    out.teams = Object.fromEntries(teamRows.map((r) => [String(r.team_code), fromRow<TeamDoc>(r)]));
    out.results = Object.fromEntries(
      resultRows.map((r) => [String(r.team_code), fromRow<StageResultDoc>(r)])
    );
    return out;
  }

  save(state: PersistedState, opts: { immediate?: boolean } = {}): void {
    this.latest = state;
    this.pending = true;
    this.schedule(opts.immediate ? 0 : 300);
  }

  async flush(): Promise<void> {
    for (let i = 0; i < 20 && (this.pending || this.inFlight); i += 1) {
      this.clearTimer();
      if (this.inFlight) await this.inFlight;
      this.clearTimer();
      if (this.pending) await this.runFlush();
    }
    if (this.lastError) throw this.lastError;
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private schedule(delayMs: number): void {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.runFlush();
    }, delayMs);
  }

  private runFlush(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    if (!this.pending || !this.latest) return Promise.resolve();
    this.pending = false;
    let failed = false;
    this.inFlight = this.writeDiff(this.latest)
      .then(() => {
        this.lastError = null;
      })
      .catch((err) => {
        console.error('[store] Supabase write failed, retrying in 2s:', err);
        this.lastError = err instanceof Error ? err : new Error(String(err));
        this.pending = true;
        failed = true;
      })
      .finally(() => {
        this.inFlight = null;
        // Changes made while writing (or a failed write) go out in the next pass.
        if (this.pending) this.schedule(failed ? 2000 : 50);
      });
    return this.inFlight;
  }

  private async writeDiff(state: PersistedState): Promise<void> {
    const rowsByTable = stateToRows(state);
    const pendingSaved = new Map<string, Map<string, string>>();
    const deletes: Array<{ spec: TableSpec; keys: string[] }> = [];

    for (const spec of WRITE_ORDER) {
      const rows = rowsByTable.get(spec.table) || [];
      const prev = this.saved.get(spec.table) || new Map<string, string>();
      const next = new Map<string, string>();
      const changed: Record<string, unknown>[] = [];
      for (const row of rows) {
        const key = String(row[spec.key]);
        const json = JSON.stringify(row);
        next.set(key, json);
        if (prev.get(key) !== json) changed.push(row);
      }
      if (changed.length > 0) {
        for (let i = 0; i < changed.length; i += 500) {
          const { error } = await this.db
            .from(spec.table)
            .upsert(changed.slice(i, i + 500), { onConflict: spec.key });
          if (error) throw new Error(`upsert ${spec.table}: ${error.message}`);
        }
      }
      const removed = [...prev.keys()].filter((k) => !next.has(k));
      if (removed.length > 0) deletes.push({ spec, keys: removed });
      pendingSaved.set(spec.table, next);
    }

    // Delete children (results) before parents (teams).
    for (const { spec, keys } of deletes.reverse()) {
      for (let i = 0; i < keys.length; i += 200) {
        const { error } = await this.db
          .from(spec.table)
          .delete()
          .in(spec.key, keys.slice(i, i + 200));
        if (error) throw new Error(`delete ${spec.table}: ${error.message}`);
      }
    }

    this.saved = pendingSaved;
  }
}

function stripNulls(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null) out[k] = v;
  }
  return out;
}

export function createStoreFromEnv(stateFile: string, env = process.env): StateStore {
  const url = env.SUPABASE_URL?.trim();
  const key = (env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY)?.trim();
  const isPlaceholder = !url || !key || url.includes('YOUR-PROJECT') || key.startsWith('MY_');
  if (!isPlaceholder) return new SupabaseStore(url!, key!);
  return new FileStore(stateFile);
}
