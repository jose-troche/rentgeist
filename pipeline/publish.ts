/** Writes Parquet (DR2), catalog.json, pulse.json and manifest.json (last, FR-D4). */
import type { DuckDBConnection } from '@duckdb/node-api';
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { CITATIONS, type Catalog, type Manifest } from '../shared/catalog';
import { DUCKDB_WASM_ENGINE } from '../shared/versions';
import { TABLES } from './descriptions';

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const SORT: Record<string, string> = {
  dim_county: 'county_fips', acs_county: 'county_fips, acs_year', fmr_county: 'county_fips, fiscal_year', cpi_monthly: 'ref_month',
  rent_county_monthly: 'county_fips, month', rent_metro_monthly: 'metro_id, month', dim_metro: 'size_rank', county_metro: 'county_fips',
  rent_zip_monthly: 'zip, month', county_features: 'county_fips',
};

function walk(d: string): string[] {
  return readdirSync(d).flatMap(n => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
}

export async function writeSnapshot(con: DuckDBConnection, tables: string[], outDir: string, snapshot: string, opts: { fixture: boolean; history: string[] }): Promise<Manifest> {
  const snapDir = join(outDir, 'snapshots', snapshot);
  mkdirSync(join(snapDir, 'zillow'), { recursive: true });
  const keyOf = (p: string) => relative(outDir, p).split(sep).join('/');
  const manifestTables: Record<string, string[]> = {};
  const catalog: Catalog = { snapshot, tables: [] };

  for (const t of tables) {
    const meta = TABLES[t];
    const isZillow = meta.source === 'zillow';
    const base = isZillow ? join(snapDir, 'zillow') : snapDir;
    const kv = `KV_METADATA {source: ${lit(CITATIONS[meta.source])}}`;
    if (t === 'rent_zip_monthly') {
      const dir = join(base, t);
      await con.run(`COPY (FROM ${t} ORDER BY ${SORT[t]}) TO ${lit(dir)}
        (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 100000, PARTITION_BY (state_abbr), OVERWRITE_OR_IGNORE, ${kv})`);
      manifestTables[t] = walk(dir).filter(f => f.endsWith('.parquet')).sort().map(keyOf);
    } else {
      const file = join(base, `${t}.parquet`);
      await con.run(`COPY (FROM ${t} ORDER BY ${SORT[t] ?? '1'}) TO ${lit(file)} (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 100000, ${kv})`);
      manifestTables[t] = [keyOf(file)];
    }
    const cols = (await con.runAndReadAll(`SELECT column_name, data_type FROM information_schema.columns WHERE table_name = ${lit(t)} ORDER BY ordinal_position`)).getRowObjectsJson();
    const rowCount = Number((await con.runAndReadAll(`SELECT count(*) AS n FROM ${t}`)).getRowObjectsJson()[0].n);
    catalog.tables.push({
      name: t, description: meta.description, source: meta.source, citation: CITATIONS[meta.source], rowCount,
      columns: cols.map(c => ({ name: String(c.column_name), type: String(c.data_type), description: meta.columns[String(c.column_name)] ?? '' })),
    });
  }

  const zillow = tables.includes('rent_county_monthly');
  const catalogPath = join(snapDir, 'catalog.json');
  writeFileSync(catalogPath, JSON.stringify(catalog, null, 1));
  let pulseKey = '';
  if (zillow) {
    const pulsePath = join(snapDir, 'zillow', 'pulse.json');
    writeFileSync(pulsePath, JSON.stringify(await buildPulse(con, snapshot)));
    pulseKey = keyOf(pulsePath);
  }
  const version = String((await con.runAndReadAll('SELECT version() AS v')).getRowObjectsJson()[0].v);
  const sizes: Record<string, number> = {};
  for (const f of walk(outDir)) if (!f.endsWith('manifest.json')) sizes[keyOf(f)] = statSync(f).size;
  const manifest: Manifest = {
    snapshot, createdAt: new Date().toISOString(), fixture: opts.fixture, zillowEnabled: zillow,
    engine: { duckdb: DUCKDB_WASM_ENGINE, pipeline: version },
    sizes,
    tables: manifestTables, files: { catalog: keyOf(catalogPath), pulse: pulseKey },
    history: [snapshot, ...opts.history.filter(h => h !== snapshot)].slice(0, 6),
  };
  writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 1));
  return manifest;
}

export interface Pulse {
  snapshot: string;
  latestMonth: string;
  kpis: { zori: number; yoy: number; realYoy: number | null; shareFalling: number; medianFmrGap: number | null; counties: number };
  national: Array<{ month: string; zori: number; yoy: number | null }>;
  topMetros: Array<{ metro_name: string; yoy: number; zori: number }>;
}

async function rows(con: DuckDBConnection, sql: string): Promise<Array<Record<string, unknown>>> {
  return (await con.runAndReadAll(sql)).getRowObjectsJson() as Array<Record<string, unknown>>;
}

export async function buildPulse(con: DuckDBConnection, snapshot: string): Promise<Pulse> {
  const [k] = await rows(con, `
    WITH nat AS (SELECT r.* FROM rent_metro_monthly r JOIN dim_metro d USING (metro_id) WHERE d.is_national),
    latest AS (SELECT max(month) AS m FROM nat),
    real AS (
      SELECT n.month, n.zori / c.cpi_all AS real_zori
      FROM nat n ASOF JOIN cpi_monthly c ON n.month >= c.release_date)
    SELECT strftime(l.m, '%Y-%m-%d') AS latest_month,
      (SELECT zori FROM nat WHERE month = l.m) AS zori,
      (SELECT yoy FROM nat WHERE month = l.m) AS yoy,
      (SELECT a.real_zori / b.real_zori - 1 FROM real a, real b WHERE a.month = l.m AND b.month = l.m - INTERVAL 12 MONTH) AS real_yoy,
      (SELECT avg((yoy < 0)::INTEGER) FROM rent_county_monthly WHERE month = l.m AND yoy IS NOT NULL) AS share_falling,
      (SELECT count(*) FROM rent_county_monthly WHERE month = l.m) AS counties,
      (SELECT median(r.zori / f.fmr_2br - 1) FROM rent_county_monthly r
         ASOF JOIN fmr_county f ON r.county_fips = f.county_fips AND r.month >= f.effective_date
         WHERE r.month = l.m) AS median_fmr_gap
    FROM latest l`);
  const national = await rows(con, `
    SELECT strftime(month, '%Y-%m-%d') AS month, zori, yoy
    FROM rent_metro_monthly JOIN dim_metro USING (metro_id) WHERE is_national
    ORDER BY month DESC LIMIT 24`);
  const topMetros = await rows(con, `
    SELECT d.metro_name, r.yoy, r.zori FROM rent_metro_monthly r JOIN dim_metro d USING (metro_id)
    WHERE NOT d.is_national AND d.size_rank <= 50 AND r.month = (SELECT max(month) FROM rent_metro_monthly) AND r.yoy IS NOT NULL
    ORDER BY r.yoy DESC LIMIT 10`);
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    snapshot,
    latestMonth: String(k.latest_month),
    kpis: {
      zori: Number(k.zori), yoy: Number(k.yoy), realYoy: num(k.real_yoy), shareFalling: Number(k.share_falling),
      medianFmrGap: num(k.median_fmr_gap), counties: Number(k.counties),
    },
    national: national.reverse().map(r => ({ month: String(r.month), zori: Number(r.zori), yoy: num(r.yoy) })),
    topMetros: topMetros.map(r => ({ metro_name: String(r.metro_name), yoy: Number(r.yoy), zori: Number(r.zori) })),
  };
}
