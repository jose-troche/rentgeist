/**
 * Uploads a built data directory (and the DuckDB-WASM engine files) to R2.
 *   tsx scripts/seed-r2.ts --local .fixture-data      # Miniflare local R2 (dev + e2e)
 *   tsx scripts/seed-r2.ts --remote out/               # production bucket (CI)
 * Uses `wrangler r2 object put`, so only CLOUDFLARE_API_TOKEN is needed remotely.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createRequire } from 'node:module';
import { DUCKDB_WASM_VERSION, ENGINE_FILES } from '../shared/versions';

const EXT_DIR = process.env.DUCKDB_EXT_DIR ?? 'vendor/duckdb-ext';

const args = process.argv.slice(2);
const mode = args.includes('--remote') ? '--remote' : '--local';
const dir = args.find(a => !a.startsWith('--'));
const bucket = process.env.R2_BUCKET ?? 'rentgeist-data';
const skipEngine = args.includes('--no-engine');
const onlyEngine = args.includes('--engine-only');
const require = createRequire(import.meta.url);

const TYPES: Record<string, string> = {
  parquet: 'application/vnd.apache.parquet', json: 'application/json', topojson: 'application/json',
  wasm: 'application/wasm', js: 'text/javascript',
};

function put(key: string, file: string) {
  const ext = file.slice(file.lastIndexOf('.') + 1);
  execFileSync('npx', ['wrangler', 'r2', 'object', 'put', `${bucket}/${key}`, '--file', file, mode,
    '--content-type', TYPES[ext] ?? 'application/octet-stream'], { stdio: ['ignore', 'ignore', 'inherit'] });
  console.log(`  ${mode === '--local' ? 'local' : 'remote'}: ${key}`);
}

function walk(d: string): string[] {
  return readdirSync(d).flatMap(n => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

if (!onlyEngine) {
  if (!dir || !existsSync(dir)) throw new Error(`data dir not found: ${dir}`);
  // manifest.json goes last so a partial upload never becomes live (FR-D4).
  const files = walk(dir).sort((a, b) => Number(a.endsWith('manifest.json')) - Number(b.endsWith('manifest.json')));
  for (const f of files) put(relative(dir, f).split(sep).join('/'), f);
}
if (!skipEngine) {
  const dist = join(require.resolve('@duckdb/duckdb-wasm'), '..');
  for (const f of ENGINE_FILES) put(`engine/${DUCKDB_WASM_VERSION}/${f}`, join(dist, f));
  // Self-hosted extensions (fetched by scripts/fetch-extensions.ts).
  if (existsSync(EXT_DIR)) for (const f of walk(EXT_DIR)) put(`engine/ext/${relative(EXT_DIR, f).split(sep).join('/')}`, f);
  else console.warn(`  (no ${EXT_DIR}; run scripts/fetch-extensions.ts to self-host DuckDB extensions)`);
}
