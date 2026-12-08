import type * as arrowT from 'apache-arrow';
import { ioLog } from './io';
import type { Manifest, Catalog } from '../../../shared/catalog';

export interface Column { name: string; type: string }
export interface IoStats { fetched: number; total: number; requests: number; tables: string[] }
export interface QueryResult {
  sql: string;
  columns: Column[];
  rows: Array<Record<string, unknown>>;
  elapsedMs: number;
  io: IoStats;
}

let manifest: Manifest | null = null;
let catalog: Catalog | null = null;
let zillowOn = true;
export function setDataContext(m: Manifest | null, c: Catalog | null, zOn = true) {
  manifest = m;
  catalog = c;
  zillowOn = zOn;
}
export function isZillowOn(): boolean {
  return zillowOn;
}

/** Tables referenced by a query (word match against the catalog). */
export function referencedTables(sql: string): string[] {
  const names = catalog?.tables.map(t => t.name) ?? Object.keys(manifest?.tables ?? {});
  return names.filter(n => new RegExp(`\\b${n}\\b`, 'i').test(sql));
}
export function touchesZillow(sql: string): boolean {
  if (!zillowOn) return false;
  const z = new Set(catalog?.tables.filter(t => t.source === 'zillow').map(t => t.name) ?? []);
  return referencedTables(sql).some(t => z.has(t));
}

// Arrow Type ids (apache-arrow enum): Date = 8, Timestamp = 10. Avoids a static import of Arrow in the main bundle.
const ARROW_DATE = 8;
const ARROW_TIMESTAMP = 10;
const loadArrow = () => import('apache-arrow');
const loadEngine = () => import('./engine').then(m => m.getEngine());

function toPlain(v: unknown, type: arrowT.DataType): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'bigint') return Number(v);
  if (type.typeId === ARROW_DATE && typeof v === 'number') return new Date(v).toISOString().slice(0, 10);
  if (type.typeId === ARROW_TIMESTAMP && typeof v === 'number') return new Date(v).toISOString().slice(0, 19).replace('T', ' ');
  if (typeof v === 'object' && typeof (v as { toArray?: unknown }).toArray === 'function' && !ArrayBuffer.isView(v))
    return Array.from((v as { toArray: () => ArrayLike<unknown> }).toArray()).map(x => (typeof x === 'bigint' ? Number(x) : x));
  if (ArrayBuffer.isView(v)) return Array.from(v as unknown as ArrayLike<number>);
  return v;
}

export function tableToRows(t: arrowT.Table): { columns: Column[]; rows: Array<Record<string, unknown>> } {
  const fields = t.schema.fields;
  const columns = fields.map(f => ({ name: f.name, type: String(f.type) }));
  const rows: Array<Record<string, unknown>> = [];
  const vectors = fields.map((_, i) => t.getChildAt(i)!);
  for (let r = 0; r < t.numRows; r++) {
    const row: Record<string, unknown> = {};
    fields.forEach((f, i) => (row[f.name] = toPlain(vectors[i].get(r), f.type)));
    rows.push(row);
  }
  return { columns, rows };
}

let chain: Promise<unknown> = Promise.resolve();
const cache = new Map<string, QueryResult>();
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/**
 * Runs one query at a time (so the bytes meter can attribute HTTP reads), with a timeout + cancel (FR-S5).
 * Results are cached by SQL text.
 */
export function runQuery(sql: string, opts: { timeoutMs?: number; cache?: boolean } = {}): Promise<QueryResult> {
  const useCache = opts.cache !== false;
  if (useCache && cache.has(sql)) return Promise.resolve(cache.get(sql)!);
  const job = chain.then(async () => {
    const [{ conn }, arrow] = await Promise.all([loadEngine(), loadArrow()]);
    const start = ioLog.length;
    const t0 = performance.now();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      void conn.cancelSent();
    }, opts.timeoutMs ?? 15_000);
    let table: arrowT.Table;
    try {
      const reader = await conn.send(sql);
      const batches: arrowT.RecordBatch[] = [];
      for await (const b of reader) batches.push(b);
      table = batches.length ? new arrow.Table(batches) : new arrow.Table(reader.schema ?? new arrow.Schema([]));
    } catch (e) {
      throw new Error(timedOut ? 'Query cancelled after timeout.' : cleanError(e));
    } finally {
      clearTimeout(timer);
    }
    const elapsedMs = performance.now() - t0;
    await sleep(15); // let in-flight IO reports arrive
    const tables = referencedTables(sql);
    const events = ioLog.slice(start).filter(e => e.url.includes('/data/'));
    const total = tables.flatMap(t => manifest?.tables[t] ?? []).reduce((s, k) => s + (manifest?.sizes?.[k] ?? 0), 0);
    const result: QueryResult = {
      sql, elapsedMs, ...tableToRows(table),
      io: { fetched: events.reduce((s, e) => s + e.bytes, 0), total, requests: events.length, tables },
    };
    if (useCache) cache.set(sql, result);
    return result;
  });
  chain = job.catch(() => undefined);
  return job;
}

export function cancelRunning(): void {
  void loadEngine().then(e => e.conn.cancelSent());
}

export function cleanError(e: unknown): string {
  return String((e as Error)?.message ?? e).replace(/^Error:\s*/, '');
}

export function clearQueryCache(): void {
  cache.clear();
}
