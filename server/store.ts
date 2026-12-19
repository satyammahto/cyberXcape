import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  BrandingConfigDoc,
  ChallengeDoc,
  DbStatus,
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

export interface RuntimeLockOutcome {
  conflict: boolean;
  otherInstanceId: string | null;
  missingTable?: boolean;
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
  /** Current write queue / error telemetry. */
  getStatus(): DbStatus;
  /** Optional single-instance heartbeat check (SupabaseStore). */
  checkAndBeatRuntimeLock?(instanceId: string): Promise<RuntimeLockOutcome>;
  /** Optional lock cleanup on graceful shutdown (prevents false conflicts on restart/redeploy). */
  releaseRuntimeLock?(instanceId: string): Promise<void>;
}

export function normalizeSupabaseUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('SUPABASE_URL must not be empty.');
  }
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid SUPABASE_URL protocol: ${parsed.protocol}`);
  }
  return parsed.origin;
}

// ---------------------------------------------------------------- file store

export class FileStore implements StateStore {
  readonly kind = 'file' as const;
  private timer: NodeJS.Timeout | null = null;
  private latest: PersistedState | null = null;
  private readonly file: string;
  private lastError: string | null = null;
  private pendingCount = 0;

  constructor(file: string) {
    this.file = file;
  }

  getStatus(): DbStatus {
    return {
      kind: this.kind,
      pendingWrites: this.pendingCount,
      lastError: this.lastError,
    };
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
    this.pendingCount = 0;
    this.lastError = null;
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
    this.pendingCount += 1;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.latest) return;
      const tmp = `${this.file}.tmp`;
      const payload = JSON.stringify(this.latest, null, 2);
      void fs.promises
        .writeFile(tmp, payload, 'utf8')
        .then(() => fs.promises.rename(tmp, this.file))
        .then(() => {
          this.pendingCount = 0;
          this.lastError = null;
        })
        .catch((err) => {
          this.lastError = err instanceof Error ? err.message : String(err);
        });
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

export function parseMissingColumnError(
  message: string,
  fallbackTable?: string
): { table: string; column: string } | null {
  const postgrest = message.match(
    /Could not find the '([^']+)' column of '([^']+)' in the schema cache/i
  );
  if (postgrest) {
    return { column: postgrest[1], table: postgrest[2] };
  }
  const pg = message.match(/column "([^"]+)"(?: of relation "([^"]+)")? does not exist/i);
  if (pg && (pg[2] || fallbackTable)) {
    return { column: pg[1], table: pg[2] || fallbackTable! };
  }
  return null;
}

function omitColumns(
  row: Record<string, unknown>,
  cols: ReadonlySet<string> | undefined
): Record<string, unknown> {
  if (!cols || cols.size === 0) return row;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (!cols.has(k)) out[k] = v;
  }
  return out;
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
  private pendingCount = 0;
  private lastError: Error | null = null;
  private schemaMismatchWarning: string | null = null;
  private missingColumns = new Map<string, Set<string>>();
  private warnedMissingColumns = new Set<string>();
  private lastSchemaProbeMs = 0;
  private missingRuntimeTableWarned = false;

  constructor(url: string, serviceKey: string, clientOverride?: SupabaseClient) {
    this.db =
      clientOverride ||
      createClient(normalizeSupabaseUrl(url), serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
  }

  getStatus(): DbStatus {
    return {
      kind: this.kind,
      pendingWrites:
        this.pendingCount > 0
          ? this.pendingCount
          : this.pending || this.inFlight
            ? 1
            : 0,
      lastError: this.lastError ? this.lastError.message : this.schemaMismatchWarning,
    };
  }

  async checkAndBeatRuntimeLock(instanceId: string): Promise<RuntimeLockOutcome> {
    try {
      const { data, error } = await this.db
        .from('arena_runtime')
        .select('instance_id, heartbeat_at')
        .eq('id', 1)
        .maybeSingle();

      if (error) {
        const msg = error.message || '';
        const code = (error as { code?: string }).code || '';
        if (code === '42P01' || code === 'PGRST205' || msg.includes('arena_runtime')) {
          if (!this.missingRuntimeTableWarned) {
            this.missingRuntimeTableWarned = true;
            console.warn(
              '[store] arena_runtime table missing in Supabase. Re-run supabase/schema.sql to enable multi-instance conflict detection.'
            );
          }
          return { conflict: false, otherInstanceId: null, missingTable: true };
        }
        throw new Error(`runtime lock read: ${error.message}`);
      }

      let conflict = false;
      let otherInstanceId: string | null = null;
      if (data && typeof data.instance_id === 'string' && data.instance_id !== instanceId) {
        const beatMs = Date.parse(String(data.heartbeat_at || ''));
        if (Number.isFinite(beatMs) && Date.now() - beatMs < 30_000) {
          conflict = true;
          otherInstanceId = data.instance_id;
        }
      }

      const { error: upsertErr } = await this.db
        .from('arena_runtime')
        .upsert(
          { id: 1, instance_id: instanceId, heartbeat_at: new Date().toISOString() },
          { onConflict: 'id' }
        );
      if (upsertErr) {
        throw new Error(`runtime lock beat: ${upsertErr.message}`);
      }

      return { conflict, otherInstanceId };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!this.lastError) this.lastError = new Error(msg);
      return { conflict: false, otherInstanceId: null };
    }
  }

  async releaseRuntimeLock(instanceId: string): Promise<void> {
    try {
      await this.db
        .from('arena_runtime')
        .delete()
        .eq('id', 1)
        .eq('instance_id', instanceId);
    } catch {
      // Best-effort cleanup during shutdown.
    }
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
    this.pendingCount += 1;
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
    this.timer.unref?.();
  }

  private runFlush(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    if (!this.pending || !this.latest) return Promise.resolve();
    this.pending = false;
    const countSnapshot = this.pendingCount;
    let failed = false;
    this.inFlight = this.writeDiff(this.latest)
      .then(() => {
        this.lastError = null;
        this.pendingCount = Math.max(0, this.pendingCount - countSnapshot);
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

  private updateSchemaWarning(): void {
    const missingList: string[] = [];
    for (const [table, cols] of this.missingColumns.entries()) {
      for (const col of cols) missingList.push(`${table}.${col}`);
    }
    if (missingList.length === 0) {
      this.schemaMismatchWarning = null;
      this.warnedMissingColumns.clear();
    } else {
      this.schemaMismatchWarning = `Supabase schema migration needed (missing: ${missingList.join(', ')}). Run the ALTER TABLE SQL from supabase/schema.sql in Supabase SQL Editor; other columns are still saving.`;
    }
  }

  private async writeDiff(state: PersistedState): Promise<void> {
    const rowsByTable = stateToRows(state);
    const pendingSaved = new Map<string, Map<string, string>>();
    const deletes: Array<{ spec: TableSpec; keys: string[] }> = [];

    // Re-probe missing columns every 60s so running the SQL migration clears warnings automatically.
    let priorMissing: Map<string, Set<string>> | null = null;
    if (this.missingColumns.size > 0 && Date.now() - this.lastSchemaProbeMs >= 60_000) {
      this.lastSchemaProbeMs = Date.now();
      priorMissing = this.missingColumns;
      this.missingColumns = new Map();
    }

    for (const spec of WRITE_ORDER) {
      const rawRows = rowsByTable.get(spec.table) || [];
      const prev = this.saved.get(spec.table) || new Map<string, string>();

      const buildFiltered = () => {
        const strippedCols = this.missingColumns.get(spec.table);
        const next = new Map<string, string>();
        const changed: Record<string, unknown>[] = [];
        for (const rawRow of rawRows) {
          const row = omitColumns(rawRow, strippedCols);
          const key = String(row[spec.key]);
          const json = JSON.stringify(row);
          next.set(key, json);
          if (prev.get(key) !== json) changed.push(row);
        }
        return { next, changed };
      };

      let { next, changed } = buildFiltered();
      let attempts = 0;
      while (changed.length > 0 && attempts < 16) {
        attempts += 1;
        let retriedMissingCol = false;
        for (let i = 0; i < changed.length; i += 500) {
          const { error } = await this.db
            .from(spec.table)
            .upsert(changed.slice(i, i + 500), { onConflict: spec.key });
          if (error) {
            const missing = parseMissingColumnError(error.message, spec.table);
            if (
              missing &&
              missing.table === spec.table &&
              rawRows.some((r) => missing.column in r)
            ) {
              let set = this.missingColumns.get(spec.table);
              if (!set) {
                set = new Set<string>();
                this.missingColumns.set(spec.table, set);
              }
              const restored = priorMissing?.get(spec.table);
              if (restored && restored.has(missing.column)) {
                for (const c of restored) set.add(c);
              }
              set.add(missing.column);
              this.lastSchemaProbeMs = Date.now();
              const warnKey = `${spec.table}.${missing.column}`;
              if (!this.warnedMissingColumns.has(warnKey)) {
                this.warnedMissingColumns.add(warnKey);
                console.warn(
                  `[store] Supabase column ${warnKey} missing in database schema — saving remaining columns. Run supabase/schema.sql migrations in Supabase SQL Editor.`
                );
              }
              ({ next, changed } = buildFiltered());
              retriedMissingCol = true;
              break;
            }
            throw new Error(`upsert ${spec.table}: ${error.message}`);
          }
        }
        if (!retriedMissingCol) break;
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
    this.updateSchemaWarning();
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
  const rawUrl = env.SUPABASE_URL?.trim();
  const key = (env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY)?.trim();
  const isPlaceholder = !rawUrl || !key || rawUrl.includes('YOUR-PROJECT') || key.startsWith('MY_');
  if (!isPlaceholder) {
    return new SupabaseStore(normalizeSupabaseUrl(rawUrl!), key!);
  }
  return new FileStore(stateFile);
}
