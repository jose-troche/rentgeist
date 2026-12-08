import * as duckdb from '@duckdb/duckdb-wasm';
import { DUCKDB_WASM_VERSION, WASM_EXTENSIONS } from '../../../shared/versions';

export interface Engine {
  db: duckdb.AsyncDuckDB;
  conn: duckdb.AsyncDuckDBConnection;
  version: string;
}

let enginePromise: Promise<Engine> | null = null;

/** Boots DuckDB-WASM in a Web Worker. Engine files are served same-origin from R2 via /engine/<version>/. */
export function getEngine(): Promise<Engine> {
  if (!enginePromise) enginePromise = boot();
  return enginePromise;
}

async function boot(): Promise<Engine> {
  const base = `${location.origin}/engine/${DUCKDB_WASM_VERSION}/`;
  const bundles: duckdb.DuckDBBundles = {
    mvp: { mainModule: `${base}duckdb-mvp.wasm`, mainWorker: `${base}duckdb-browser-mvp.worker.js` },
    eh: { mainModule: `${base}duckdb-eh.wasm`, mainWorker: `${base}duckdb-browser-eh.worker.js` },
  };
  const bundle = await duckdb.selectBundle(bundles);
  const worker = new Worker(bundle.mainWorker!);
  const db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  await db.open({ query: { castBigIntToDouble: true, castTimestampToDate: true } });
  const conn = await db.connect();
  // Extensions are self-hosted in R2 (no third-party host at runtime).
  await conn.query(`SET custom_extension_repository = '${location.origin}/engine/ext'`);
  for (const ext of WASM_EXTENSIONS) {
    await conn.query(`LOAD ${ext}`);
  }
  const v = (await conn.query('SELECT version() AS v')).toArray()[0];
  return { db, conn, version: String(v.v) };
}
