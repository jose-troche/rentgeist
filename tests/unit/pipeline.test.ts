import { describe, it, expect, beforeAll } from 'vitest';
import { DuckDBInstance, type DuckDBConnection } from '@duckdb/node-api';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runPipeline } from '../../pipeline/cli';
import type { Manifest } from '../../shared/catalog';
import { DUCKDB_ENGINE_MINOR, DUCKDB_WASM_ENGINE } from '../../shared/versions';

let out: string;
let manifest: Manifest;
let con: DuckDBConnection;

beforeAll(async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'rg-'));
  out = join(tmp, 'out');
  manifest = await runPipeline({ fixture: true, out, raw: join(tmp, 'raw'), zillow: true, snapshot: '2026-11-18', history: [] });
  con = await (await DuckDBInstance.create(':memory:')).connect();
  for (const [t, keys] of Object.entries(manifest.tables)) {
    const files = keys.map(k => `'${join(out, k)}'`).join(',');
    await con.run(`CREATE VIEW ${t} AS SELECT * FROM read_parquet([${files}], hive_partitioning = true)`);
  }
});

const q = async (sql: string) => (await con.runAndReadAll(sql)).getRowObjectsJson();

describe('pipeline (fixture mode) @FR-D3 @DR4', () => {
  it('publishes all tables, catalog and pulse, manifest last', () => {
    expect(Object.keys(manifest.tables).sort()).toEqual([
      'acs_county', 'county_features', 'county_metro', 'cpi_monthly', 'dim_county', 'dim_metro', 'fmr_county',
      'rent_county_monthly', 'rent_metro_monthly', 'rent_zip_monthly',
    ]);
    expect(existsSync(join(out, manifest.files.catalog))).toBe(true);
    expect(existsSync(join(out, manifest.files.pulse))).toBe(true);
    expect(manifest.zillowEnabled).toBe(true);
    expect(manifest.engine.duckdb).toBe(DUCKDB_WASM_ENGINE);
  });

  it('puts every Zillow-derived object under zillow/ (DR6) and nothing else there', () => {
    const catalog = JSON.parse(readFileSync(join(out, manifest.files.catalog), 'utf8')) as { tables: Array<{ name: string; source: string }> };
    for (const t of catalog.tables) {
      for (const key of manifest.tables[t.name]) expect(key.includes('/zillow/')).toBe(t.source === 'zillow');
    }
    expect(manifest.files.pulse).toContain('/zillow/');
  });

  it('embeds the source citation in Parquet metadata (ZC1)', async () => {
    const [r] = await q(`SELECT value::VARCHAR AS v FROM parquet_kv_metadata('${join(out, manifest.tables.rent_county_monthly[0])}') WHERE key::VARCHAR = 'source'`);
    expect(r.v).toContain('Data Provided by Zillow Group');
  });

  it('partitions ZIP data by state (hive) for pruning', () => {
    expect(manifest.tables.rent_zip_monthly.length).toBeGreaterThan(1);
    expect(manifest.tables.rent_zip_monthly.every(k => /state_abbr=[A-Z]{2}\//.test(k))).toBe(true);
  });

  it('uses DATE months, integer dollars and fractional yoy (ZC5)', async () => {
    const cols = await q(`SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'rent_county_monthly'`);
    expect(Object.fromEntries(cols.map(c => [c.column_name, c.data_type]))).toEqual({ county_fips: 'VARCHAR', month: 'DATE', zori: 'INTEGER', yoy: 'DOUBLE' });
  });

  it('YoY matches the value 12 months earlier', async () => {
    const [r] = await q(`
      SELECT max(abs(a.yoy - (a.zori / b.zori - 1))) AS err FROM rent_county_monthly a
      JOIN rent_county_monthly b ON a.county_fips = b.county_fips AND b.month = a.month - INTERVAL 12 MONTH
      WHERE a.yoy IS NOT NULL`);
    expect(Number(r.err)).toBeLessThan(0.002); // rounding of integer dollars
  });

  it('pipeline DuckDB shares the browser engine minor version (DR3 / TR7)', async () => {
    const [r] = await q(`SELECT version() AS v`);
    expect(String(r.v).slice(1, 4)).toBe(DUCKDB_ENGINE_MINOR);
    expect(DUCKDB_WASM_ENGINE.slice(1, 4)).toBe(DUCKDB_ENGINE_MINOR);
  });

  it('pulse KPIs are internally consistent', () => {
    const pulse = JSON.parse(readFileSync(join(out, manifest.files.pulse), 'utf8'));
    expect(pulse.national).toHaveLength(24);
    expect(pulse.kpis.shareFalling).toBeGreaterThanOrEqual(0);
    expect(pulse.kpis.shareFalling).toBeLessThanOrEqual(1);
    expect(pulse.national.at(-1).zori).toBe(pulse.kpis.zori);
  });

  it('no-zillow mode publishes only public-domain tables (ZC11)', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'rg-nz-'));
    const m = await runPipeline({ fixture: true, out: join(tmp, 'out'), raw: join(tmp, 'raw'), zillow: false, snapshot: '2026-11-18', history: [] });
    expect(Object.keys(m.tables).sort()).toEqual(['acs_county', 'cpi_monthly', 'dim_county', 'fmr_county']);
    expect(m.zillowEnabled).toBe(false);
    expect(m.files.pulse).toBe('');
  });
});

describe('CPI gaps', () => {
  it('fills the unpublished Oct 2025 CPI by interpolation and flags it', async () => {
    const rows = await q(`SELECT ref_month, cpi_all, imputed FROM cpi_monthly WHERE ref_month BETWEEN '2025-09-01' AND '2025-11-01' ORDER BY ref_month`);
    expect(rows.map(r => r.imputed)).toEqual([false, true, false]);
    const [a, b, c] = rows.map(r => Number(r.cpi_all));
    expect(b).toBeGreaterThan(a);
    expect(b).toBeLessThan(c);
  });
});
