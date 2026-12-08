/** Exact @duckdb/duckdb-wasm version. Engine files are served from Workers KV at /engine/<version>/ (they exceed the 25 MiB static-asset limit). */
export const DUCKDB_WASM_VERSION = '1.33.1-dev57.0';
/** DuckDB engine major.minor that both the browser build and the pipeline (@duckdb/node-api) must share (DR3). */
export const DUCKDB_ENGINE_MINOR = '1.5';
export const ENGINE_FILES = [
  'duckdb-mvp.wasm',
  'duckdb-eh.wasm',
  'duckdb-browser-mvp.worker.js',
  'duckdb-browser-eh.worker.js',
] as const;
/** Exact DuckDB version embedded in the pinned duckdb-wasm build (checked at boot and in CI). */
export const DUCKDB_WASM_ENGINE = 'v1.5.4';
/** Extensions the app needs, self-hosted in Workers KV at /engine/ext/<engine>/<platform>/<name>.duckdb_extension.wasm */
export const WASM_EXTENSIONS = ['parquet', 'json'] as const;
export const WASM_PLATFORMS = ['wasm_eh', 'wasm_mvp'] as const;
