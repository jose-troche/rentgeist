/**
 * Uploads a built data directory and/or the DuckDB-WASM engine + extensions to Workers KV,
 * in the chunked layout of shared/blobs.ts, using `wrangler kv bulk put` (few API calls).
 *   tsx scripts/seed-data.ts --local .fixture-data             # Miniflare local KV (dev + e2e)
 *   tsx scripts/seed-data.ts --remote out --no-engine          # production (needs KV_NAMESPACE_ID)
 *   tsx scripts/seed-data.ts --remote --engine-only --if-missing
 * The manifest is written in a final batch, after every other object, so a partial upload never goes live (FR-D4).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { createRequire } from 'node:module';
import { DUCKDB_WASM_VERSION, ENGINE_FILES } from '../shared/versions';
import { chunkObject, metaKey } from '../shared/blobs';

const args = process.argv.slice(2);
const remote = args.includes('--remote');
const dir = args.find(a => !a.startsWith('--'));
const skipEngine = args.includes('--no-engine');
const onlyEngine = args.includes('--engine-only');
const ifMissing = args.includes('--if-missing');
const EXT_DIR = process.env.DUCKDB_EXT_DIR ?? 'vendor/duckdb-ext';
const nsId = process.env.KV_NAMESPACE_ID;
if (remote && !nsId) throw new Error('KV_NAMESPACE_ID is required with --remote');
const target = remote ? ['--namespace-id', nsId!, '--remote'] : ['--binding', 'DATA', '--local'];
const require = createRequire(import.meta.url);
const tmp = mkdtempSync(join(tmpdir(), 'rg-kv-'));
const MAX_BATCH_BYTES = 40 * 1024 * 1024; // base64 payload per bulk request

type Entry = { key: string; value: string; base64?: boolean };

function wrangler(argv: string[], capture = false): string {
  return execFileSync('npx', ['wrangler', ...argv], { stdio: capture ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'ignore', 'inherit'], encoding: 'utf8' }) ?? '';
}

function bulkPut(entries: Entry[], label: string) {
  let batch: Entry[] = [];
  let size = 0;
  let n = 0;
  const flush = () => {
    if (!batch.length) return;
    const f = join(tmp, `batch-${label}-${n++}.json`);
    writeFileSync(f, JSON.stringify(batch));
    wrangler(['kv', 'bulk', 'put', f, ...target]);
    console.log(`  ${remote ? 'remote' : 'local'} KV: ${batch.length} entries (${label})`);
    batch = [];
    size = 0;
  };
  for (const e of entries) {
    if (size + e.value.length > MAX_BATCH_BYTES) flush();
    batch.push(e);
    size += e.value.length;
  }
  flush();
}

function entriesFor(key: string, file: string): Entry[] {
  const { meta, chunks } = chunkObject(key, new Uint8Array(readFileSync(file)));
  return [
    ...chunks.map(c => ({ key: c.key, value: Buffer.from(c.bytes).toString('base64'), base64: true })),
    { key: metaKey(key), value: JSON.stringify(meta) }, // meta after its chunks
  ];
}

function walk(d: string): string[] {
  return readdirSync(d).flatMap(n => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
}

function engineAlreadyUploaded(): boolean {
  if (!remote) return false;
  try {
    const out = wrangler(['kv', 'key', 'get', metaKey(`engine/${DUCKDB_WASM_VERSION}/duckdb-eh.wasm`), '--namespace-id', nsId!, '--remote', '--text'], true);
    return out.includes('"size"');
  } catch {
    return false;
  }
}

if (!skipEngine) {
  if (ifMissing && engineAlreadyUploaded()) {
    console.log(`  engine ${DUCKDB_WASM_VERSION} already in KV; skipping`);
  } else {
    const dist = join(require.resolve('@duckdb/duckdb-wasm'), '..');
    const entries = ENGINE_FILES.flatMap(f => entriesFor(`engine/${DUCKDB_WASM_VERSION}/${f}`, join(dist, f)));
    if (existsSync(EXT_DIR)) {
      for (const f of walk(EXT_DIR)) entries.push(...entriesFor(`engine/ext/${relative(EXT_DIR, f).split(sep).join('/')}`, f));
    } else {
      console.warn(`  (no ${EXT_DIR}; run scripts/fetch-extensions.ts to self-host DuckDB extensions)`);
    }
    bulkPut(entries, 'engine');
  }
}

if (!onlyEngine) {
  if (!dir || !existsSync(dir)) throw new Error(`data dir not found: ${dir}`);
  const files = walk(dir);
  const manifest = files.find(f => relative(dir, f) === 'manifest.json');
  const rest = files.filter(f => f !== manifest);
  bulkPut(rest.flatMap(f => entriesFor(relative(dir, f).split(sep).join('/'), f)), 'data');
  if (manifest) bulkPut(entriesFor('manifest.json', manifest), 'manifest');
}
