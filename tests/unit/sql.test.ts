/**
 * Runs every page query and every gallery query in native DuckDB 1.5 over the fixture Parquet,
 * with Zillow on and with the ACS fallback views (ZC11). Same dialect as the browser engine (DR3).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { DuckDBInstance, type DuckDBConnection } from '@duckdb/node-api';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runPipeline } from '../../pipeline/cli';
import { PULSE, MAP, PLACE, COMPARE } from '../../web/src/sql/queries';
import { GALLERY } from '../../web/src/sql/gallery';
import { FALLBACK_VIEW_SQL } from '../../web/src/db/views';
import { CHARTS_FOR_MOCK } from './mock-sql';

async function setup(zillow: boolean): Promise<DuckDBConnection> {
  const tmp = mkdtempSync(join(tmpdir(), 'rg-sql-'));
  const out = join(tmp, 'out');
  const m = await runPipeline({ fixture: true, out, raw: join(tmp, 'raw'), zillow, snapshot: '2026-11-18', history: [] });
  const con = await (await DuckDBInstance.create(':memory:')).connect();
  for (const [t, keys] of Object.entries(m.tables)) {
    const files = keys.map(k => `'${join(out, k)}'`).join(', ');
    await con.run(`CREATE VIEW ${t} AS SELECT * FROM read_parquet([${files}]${t === 'rent_zip_monthly' ? ', hive_partitioning = true' : ''})`);
  }
  if (!zillow) for (const sql of FALLBACK_VIEW_SQL) await con.run(sql);
  return con;
}

const anchor = '24031';
const pageQueries = (): Array<[string, string]> => [
  ['pulse.kpis', PULSE.kpis], ['pulse.spark', PULSE.spark], ['pulse.real(asKnown)', PULSE.real(true)], ['pulse.real(revised)', PULSE.real(false)],
  ['pulse.race', PULSE.race], ['pulse.heat', PULSE.heat], ['pulse.movers', PULSE.movers],
  ['map.yoy', MAP.yoy], ['map.fmr_gap', MAP.fmr_gap], ['map.cagr3', MAP.cagr3], ['map.rent_to_income', MAP.rent_to_income], ['map.names', MAP.names],
  ['place.header', PLACE.header(anchor)], ['place.history', PLACE.history(anchor)], ['place.peaks', PLACE.peaks(anchor)],
  ['place.fmr', PLACE.fmr(anchor)], ['place.afford', PLACE.afford(anchor)], ['place.zips', PLACE.zips(anchor, 'MD')],
  ['compare.counties', COMPARE.counties], ['compare.comps', COMPARE.comps(anchor)], ['compare.radar', COMPARE.radar(anchor, ['24033', '51059'])],
  ['compare.indexed', COMPARE.indexed([anchor, '24033'])], ['compare.slope', COMPARE.slope([anchor, '24033'])],
  ...CHARTS_FOR_MOCK.map((s, i) => [`mock-chart-${i}`, s] as [string, string]),
];

for (const zillow of [true, false]) {
  describe(`page + gallery SQL (${zillow ? 'Zillow on' : 'Zillow off, ACS fallback'})`, () => {
    let con: DuckDBConnection;
    beforeAll(async () => { con = await setup(zillow); });

    for (const [name, sql] of pageQueries()) {
      it(`runs ${name}`, async () => {
        const rows = (await con.runAndReadAll(sql)).getRowObjectsJson();
        expect(Array.isArray(rows)).toBe(true);
      });
    }
    for (const g of GALLERY) {
      it(`gallery: ${g.title} (${g.feature})`, async () => {
        const rows = (await con.runAndReadAll(g.sql)).getRowObjectsJson();
        if (zillow) expect(rows.length).toBeGreaterThan(0);
      });
    }
    if (zillow) {
      it('KPIs are populated', async () => {
        const [k] = (await con.runAndReadAll(PULSE.kpis)).getRowObjectsJson();
        for (const f of ['zori', 'yoy', 'real_yoy', 'share_falling', 'median_fmr_gap']) expect(k[f], f).not.toBeNull();
      });
      it('comp set returns 8 neighbours excluding the anchor @FR-C1', async () => {
        const rows = (await con.runAndReadAll(COMPARE.comps(anchor))).getRowObjectsJson();
        expect(rows).toHaveLength(8);
        expect(rows.map(r => r.county_fips)).not.toContain(anchor);
      });
      it('movers returns top and bottom 10 via QUALIFY @FR-P5', async () => {
        const rows = (await con.runAndReadAll(PULSE.movers)).getRowObjectsJson();
        expect(rows.length).toBeGreaterThan(10);
        expect(rows.length).toBeLessThanOrEqual(20);
      });
    } else {
      it('fallback still yields a national series and county rents', async () => {
        const [k] = (await con.runAndReadAll(PULSE.kpis)).getRowObjectsJson();
        expect(k.zori).not.toBeNull();
        const rows = (await con.runAndReadAll(MAP.yoy)).getRowObjectsJson();
        expect(rows.length).toBeGreaterThan(0);
      });
    }
  });
}

describe('semantic-layer recipes run as written', () => {
  let con: DuckDBConnection;
  beforeAll(async () => { con = await setup(true); });
  const md = readFileSync(new URL('../../shared/semantic.md', import.meta.url), 'utf8');
  const recipes = [...md.matchAll(/```sql\n([\s\S]*?)```/g)].map(m => m[1]);
  it('has recipes', () => expect(recipes.length).toBeGreaterThanOrEqual(4));
  recipes.forEach((sql, i) => {
    it(`recipe ${i + 1}`, async () => {
      await con.runAndReadAll(sql);
    });
  });
});
