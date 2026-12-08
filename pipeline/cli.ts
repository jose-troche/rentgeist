/**
 * Rentgeist data pipeline.
 *   pnpm pipeline --fixture --out .fixture-data       # synthetic fixtures, offline
 *   pnpm pipeline --out out                           # real sources (CI)
 * Flags: --no-zillow, --zillow-from <dir>, --snapshot YYYY-MM-DD, --raw <dir>
 * Env: CENSUS_API_KEY, BLS_API_KEY, HUD_API_TOKEN, PREVIOUS_MANIFEST_URL
 */
import { DuckDBInstance } from '@duckdb/node-api';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { writeFixtureRaw, writeFixtureAcsOnly } from './fixtures';
import { ensureDir, fetchAcs, fetchBls, fetchHud, fetchZillow } from './sources/fetch';
import { normalizeAcs, normalizeBls } from './normalize';
import { transform, type RawPaths } from './transform';
import { runChecks } from './checks';
import { writeSnapshot } from './publish';
import type { Manifest } from '../shared/catalog';

export interface PipelineOptions {
  fixture: boolean; out: string; raw: string; zillow: boolean; zillowFrom?: string; snapshot: string; history: string[];
  previousCounts?: Record<string, number>;
  acsFixture?: boolean;
}

export async function runPipeline(o: PipelineOptions): Promise<Manifest> {
  ensureDir(o.raw);
  let zillow: RawPaths['zillow'] = null;
  if (o.fixture) {
    writeFixtureRaw(o.raw);
    if (o.zillow) zillow = { county: join(o.raw, 'County_zori_SYNTHETIC.csv'), metro: join(o.raw, 'Metro_zori_SYNTHETIC.csv'), zip: join(o.raw, 'Zip_zori_SYNTHETIC.csv') };
  } else {
    if (o.zillow) zillow = await fetchZillow(o.raw, o.zillowFrom);
    await fetchBls(o.raw, 2014, process.env.BLS_API_KEY);
    await fetchHud(o.raw, process.env.HUD_API_TOKEN);
    if (process.env.CENSUS_API_KEY) {
      await fetchAcs(o.raw, 2015, process.env.CENSUS_API_KEY);
    } else if (o.acsFixture) {
      // Check-only mode (pipeline-check workflow): synthetic ACS so the real Zillow/BLS transforms can be validated. Never published.
      writeFixtureAcsOnly(o.raw);
    } else {
      throw new Error('CENSUS_API_KEY is required: the Census API now rejects keyless requests. Get a free key at https://api.census.gov/data/key_signup.html');
    }
  }
  const raw: RawPaths = { zillow, acsCsv: normalizeAcs(o.raw), cpiCsv: normalizeBls(o.raw), hudCsv: join(o.raw, 'hud_fmr.csv') };

  const db = await DuckDBInstance.create(':memory:');
  const con = await db.connect();
  const tables = await transform(con, raw);
  const checks = await runChecks(con, tables, o.previousCounts);
  const gha = !!process.env.GITHUB_ACTIONS;
  checks.warnings.forEach(w => { console.warn('[check] warning:', w); if (gha) console.log(`::warning title=data check::${w}`); });
  if (checks.failures.length) {
    checks.failures.forEach(f => { console.error('[check] FAIL:', f); if (gha) console.log(`::error title=data check::${f}`); });
    throw new Error(`${checks.failures.length} data-quality check(s) failed; nothing published.`);
  }
  rmSync(o.out, { recursive: true, force: true });
  const manifest = await writeSnapshot(con, tables, o.out, o.snapshot, { fixture: o.fixture, history: o.history });
  console.log(`[pipeline] snapshot ${o.snapshot}: ${tables.length} tables -> ${o.out}`);
  if (gha) {
    const counts = Object.entries(manifest.tables).map(([t, k]) => `${t}=${k.length}f`).join(' ');
    console.log(`::notice title=pipeline::snapshot ${o.snapshot} published locally: ${counts}`);
  }
  return manifest;
}

async function main() {
  const a = process.argv.slice(2);
  const flag = (n: string) => a.includes(n);
  const val = (n: string) => (a.includes(n) ? a[a.indexOf(n) + 1] : undefined);
  const fixture = flag('--fixture');
  let history: string[] = [];
  let previousCounts: Record<string, number> | undefined;
  if (process.env.PREVIOUS_MANIFEST_URL) {
    try {
      const prev = (await (await fetch(process.env.PREVIOUS_MANIFEST_URL)).json()) as Manifest;
      history = prev.history ?? [];
    } catch (e) {
      console.warn('[pipeline] could not read previous manifest:', String(e));
    }
  }
  await runPipeline({
    fixture,
    out: val('--out') ?? (fixture ? '.fixture-data' : 'out'),
    raw: val('--raw') ?? (fixture ? join('.fixture-data-raw') : join('pipeline', '.cache')),
    zillow: !flag('--no-zillow'),
    zillowFrom: val('--zillow-from'),
    snapshot: val('--snapshot') ?? (fixture ? '2026-11-18' : new Date().toISOString().slice(0, 10)),
    history,
    previousCounts,
    acsFixture: flag('--acs-fixture'),
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(e => {
    console.error(e);
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=pipeline::${String((e as Error)?.message ?? e).replace(/\n/g, ' ')}`);
    process.exit(1);
  });
}
