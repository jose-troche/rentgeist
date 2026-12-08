/** Converts API JSON payloads (ACS, BLS) into flat CSVs DuckDB can read directly. */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function normalizeAcs(rawDir: string): string {
  const out = ['acs_year,state,county,name,median_gross_rent,total_hh,renter_hh,median_hh_income,burden_total,b30_35,b35_40,b40_50,b50_plus'];
  const files = readdirSync(rawDir).filter(f => /^acs_\d{4}\.json$/.test(f)).sort();
  for (const f of files) {
    const year = f.slice(4, 8);
    const rows = JSON.parse(readFileSync(join(rawDir, f), 'utf8')) as string[][];
    const h = rows[0];
    const ix = (n: string) => h.indexOf(n);
    for (const r of rows.slice(1)) {
      const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
      out.push([
        year, r[ix('state')], r[ix('county')], q(r[ix('NAME')]), r[ix('B25064_001E')], r[ix('B25003_001E')], r[ix('B25003_003E')],
        r[ix('B19013_001E')], r[ix('B25070_001E')], r[ix('B25070_007E')], r[ix('B25070_008E')], r[ix('B25070_009E')], r[ix('B25070_010E')],
      ].join(','));
    }
  }
  const path = join(rawDir, 'acs.csv');
  writeFileSync(path, out.join('\n') + '\n');
  return path;
}

export function normalizeBls(rawDir: string): string {
  const j = JSON.parse(readFileSync(join(rawDir, 'bls_cpi.json'), 'utf8')) as {
    Results: { series: Array<{ seriesID: string; data: Array<{ year: string; period: string; value: string }> }> };
  };
  const out = ['series_id,year,month,value'];
  const seen = new Set<string>();
  for (const s of j.Results.series) {
    for (const d of s.data) {
      if (!/^M(0[1-9]|1[0-2])$/.test(d.period)) continue; // skip M13 annual averages
      const k = `${s.seriesID}-${d.year}-${d.period}`;
      if (seen.has(k) || d.value === '-') continue;
      seen.add(k);
      out.push([s.seriesID, d.year, Number(d.period.slice(1)), d.value].join(','));
    }
  }
  const path = join(rawDir, 'cpi.csv');
  writeFileSync(path, out.join('\n') + '\n');
  return path;
}
