/**
 * Downloads the official DuckDB-WASM extension binaries the app needs into vendor/duckdb-ext/,
 * so they can be self-hosted in R2 (no third-party host at runtime). Run in CI (needs internet).
 */
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DUCKDB_WASM_ENGINE, WASM_EXTENSIONS, WASM_PLATFORMS } from '../shared/versions';

const out = process.argv[2] ?? 'vendor/duckdb-ext';
for (const platform of WASM_PLATFORMS) {
  for (const ext of WASM_EXTENSIONS) {
    const dir = join(out, DUCKDB_WASM_ENGINE, platform);
    const file = join(dir, `${ext}.duckdb_extension.wasm`);
    if (existsSync(file)) continue;
    const url = `https://extensions.duckdb.org/${DUCKDB_WASM_ENGINE}/${platform}/${ext}.duckdb_extension.wasm`;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url} -> ${r.status}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    console.log(`fetched ${url}`);
  }
}
