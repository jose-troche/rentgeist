import * as duckdb from '@duckdb/duckdb-wasm';
import { DUCKDB_WASM_VERSION, WASM_EXTENSIONS } from '../../../shared/versions';
import { workerPrelude } from './io';

export interface Engine {
  db: duckdb.AsyncDuckDB;
  conn: duckdb.AsyncDuckDBConnection;
  version: string;
}

let enginePromise: Promise<Engine> | null = null;

/** Boots DuckDB-WASM in a Web Worker. Engine + extensions are self-hosted (Workers KV via /engine/). */
export function getEngine(): Promise<Engine> {
  if (!enginePromise) enginePromise = boot().catch(e => { enginePromise = null; throw e; });
  return enginePromise;
}

async function boot(): Promise<Engine> {
  const base = `${location.origin}/engine/${DUCKDB_WASM_VERSION}/`;
  const bundles: duckdb.DuckDBBundles = {
    mvp: { mainModule: `${base}duckdb-mvp.wasm`, mainWorker: `${base}duckdb-browser-mvp.worker.js` },
    eh: { mainModule: `${base}duckdb-eh.wasm`, mainWorker: `${base}duckdb-browser-eh.worker.js` },
  };
  const bundle = await duckdb.selectBundle(bundles);
  const blobUrl = URL.createObjectURL(new Blob([workerPrelude(bundle.mainWorker!)], { type: 'text/javascript' }));
  const worker = new Worker(blobUrl);
  const db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  URL.revokeObjectURL(blobUrl);
  await db.open({ query: { castBigIntToDouble: true, castTimestampToDate: true, castDecimalToDouble: true } });
  const conn = await db.connect();
  await conn.query(`SET custom_extension_repository = '${location.origin}/engine/ext'`);
  for (const ext of WASM_EXTENSIONS) await conn.query(`LOAD ${ext}`);
  const v = (await conn.query('SELECT version() AS v')).toArray()[0];
  return { db, conn, version: String(v.v) };
}
