/**
 * Deterministic fixture generator (FR-D3). Writes raw files in the SAME formats the real sources produce,
 * so fixture runs exercise the real transforms. Zillow-shaped series are SYNTHETIC (ZC8): never real Zillow data.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Real county FIPS and names (public geographic facts); all rent values below are synthetic.
const COUNTIES: Array<[fips: string, name: string, state: string, stateName: string, metro: string | null]> = [
  ['24031', 'Montgomery County', 'MD', 'Maryland', 'Washington, DC'], ['24033', "Prince George's County", 'MD', 'Maryland', 'Washington, DC'],
  ['24005', 'Baltimore County', 'MD', 'Maryland', 'Baltimore, MD'], ['24510', 'Baltimore city', 'MD', 'Maryland', 'Baltimore, MD'],
  ['24003', 'Anne Arundel County', 'MD', 'Maryland', 'Baltimore, MD'], ['24027', 'Howard County', 'MD', 'Maryland', 'Baltimore, MD'],
  ['24021', 'Frederick County', 'MD', 'Maryland', 'Washington, DC'], ['24001', 'Allegany County', 'MD', 'Maryland', null],
  ['11001', 'District of Columbia', 'DC', 'District of Columbia', 'Washington, DC'],
  ['51059', 'Fairfax County', 'VA', 'Virginia', 'Washington, DC'], ['51013', 'Arlington County', 'VA', 'Virginia', 'Washington, DC'],
  ['51107', 'Loudoun County', 'VA', 'Virginia', 'Washington, DC'], ['51153', 'Prince William County', 'VA', 'Virginia', 'Washington, DC'],
  ['51510', 'Alexandria city', 'VA', 'Virginia', 'Washington, DC'], ['51760', 'Richmond city', 'VA', 'Virginia', null],
  ['51710', 'Norfolk city', 'VA', 'Virginia', null], ['51003', 'Albemarle County', 'VA', 'Virginia', null],
  ['36061', 'New York County', 'NY', 'New York', 'New York, NY'], ['36047', 'Kings County', 'NY', 'New York', 'New York, NY'],
  ['36081', 'Queens County', 'NY', 'New York', 'New York, NY'], ['36005', 'Bronx County', 'NY', 'New York', 'New York, NY'],
  ['36085', 'Richmond County', 'NY', 'New York', 'New York, NY'], ['36119', 'Westchester County', 'NY', 'New York', 'New York, NY'],
  ['36059', 'Nassau County', 'NY', 'New York', 'New York, NY'], ['36029', 'Erie County', 'NY', 'New York', null],
  ['34003', 'Bergen County', 'NJ', 'New Jersey', 'New York, NY'], ['34017', 'Hudson County', 'NJ', 'New Jersey', 'New York, NY'],
  ['34013', 'Essex County', 'NJ', 'New Jersey', 'New York, NY'], ['34023', 'Middlesex County', 'NJ', 'New Jersey', 'New York, NY'],
  ['48201', 'Harris County', 'TX', 'Texas', 'Houston, TX'], ['48157', 'Fort Bend County', 'TX', 'Texas', 'Houston, TX'],
  ['48339', 'Montgomery County', 'TX', 'Texas', 'Houston, TX'], ['48039', 'Brazoria County', 'TX', 'Texas', 'Houston, TX'],
  ['48453', 'Travis County', 'TX', 'Texas', null], ['48491', 'Williamson County', 'TX', 'Texas', null],
  ['48113', 'Dallas County', 'TX', 'Texas', null], ['48439', 'Tarrant County', 'TX', 'Texas', null],
  ['48029', 'Bexar County', 'TX', 'Texas', null], ['48141', 'El Paso County', 'TX', 'Texas', null],
  ['06037', 'Los Angeles County', 'CA', 'California', 'Los Angeles, CA'], ['06059', 'Orange County', 'CA', 'California', 'Los Angeles, CA'],
  ['06073', 'San Diego County', 'CA', 'California', null], ['06075', 'San Francisco County', 'CA', 'California', null],
  ['06001', 'Alameda County', 'CA', 'California', null], ['06085', 'Santa Clara County', 'CA', 'California', null],
  ['06065', 'Riverside County', 'CA', 'California', 'Los Angeles, CA'], ['06071', 'San Bernardino County', 'CA', 'California', 'Los Angeles, CA'],
  ['12086', 'Miami-Dade County', 'FL', 'Florida', null], ['12011', 'Broward County', 'FL', 'Florida', null],
  ['12095', 'Orange County', 'FL', 'Florida', null], ['12057', 'Hillsborough County', 'FL', 'Florida', null],
  ['12031', 'Duval County', 'FL', 'Florida', null], ['12103', 'Pinellas County', 'FL', 'Florida', null],
  ['04013', 'Maricopa County', 'AZ', 'Arizona', null], ['04019', 'Pima County', 'AZ', 'Arizona', null],
  ['17031', 'Cook County', 'IL', 'Illinois', null], ['53033', 'King County', 'WA', 'Washington', null],
  ['13121', 'Fulton County', 'GA', 'Georgia', null], ['37119', 'Mecklenburg County', 'NC', 'North Carolina', null],
  ['30111', 'Yellowstone County', 'MT', 'Montana', null],
];
const METROS: Array<[id: number, name: string, rank: number, state: string]> = [
  [102001, 'United States', 0, ''], [394913, 'New York, NY', 1, 'NY'], [753899, 'Los Angeles, CA', 2, 'CA'],
  [395209, 'Washington, DC', 6, 'VA'], [394692, 'Houston, TX', 5, 'TX'], [394358, 'Baltimore, MD', 20, 'MD'],
];
const START = { y: 2023, m: 7 };
export const FIXTURE_MONTHS = 40;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
function hash(s: string): number {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}
function monthEnds(): string[] {
  const out: string[] = [];
  for (let i = 0; i < FIXTURE_MONTHS; i++) {
    const y = START.y + Math.floor((START.m - 1 + i) / 12);
    const m = ((START.m - 1 + i) % 12) + 1;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    out.push(`${y}-${String(m).padStart(2, '0')}-${String(last).padStart(2, '0')}`);
  }
  return out;
}
function series(key: string, base: number, months: number): Array<number | null> {
  const r = rng(hash(key));
  const trend = (r() - 0.35) * 0.08; // annual drift between about -3% and +5%
  const out: Array<number | null> = [];
  let level = base;
  for (let i = 0; i < months; i++) {
    level *= 1 + trend / 12 + (r() - 0.5) * 0.004 + Math.sin((i / 12) * 2 * Math.PI) * 0.0015;
    out.push(Math.round(level * 100) / 100);
  }
  return out;
}
const csvCell = (v: string | number | null) => (v === null ? '' : typeof v === 'string' && /[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : String(v));
const csv = (rows: Array<Array<string | number | null>>) => rows.map(r => r.map(csvCell).join(',')).join('\n') + '\n';

/** Only the synthetic ACS files (used by the check-only pipeline run when no Census key is configured). */
export function writeFixtureAcsOnly(dir: string): void {
  const tmp = join(dir, '.acs-fixture');
  writeFixtureRaw(tmp);
  for (let year = 2019; year <= 2024; year++) writeFileSync(join(dir, `acs_${year}.json`), readFileSync(join(tmp, `acs_${year}.json`)));
}

export function writeFixtureRaw(dir: string): void {
  mkdirSync(dir, { recursive: true });
  const months = monthEnds();
  const baseFor = (fips: string) => 1100 + (hash(fips) % 2300);

  // Zillow-shaped county file (SYNTHETIC values). Two small counties have gaps to exercise coverage logic.
  const county: Array<Array<string | number | null>> = [['RegionID', 'SizeRank', 'RegionName', 'RegionType', 'StateName', 'State', 'Metro', 'StateCodeFIPS', 'MunicipalCodeFIPS', ...months]];
  COUNTIES.forEach(([fips, name, st, , metro], i) => {
    const s = series(`county-${fips}`, baseFor(fips), months.length);
    if (fips === '30111') s.fill(null, 0, 20); // starts late
    if (fips === '24001') s.fill(null); // no coverage at all
    county.push([1000 + i, i, name, 'county', st, st, metro, Number(fips.slice(0, 2)), Number(fips.slice(2)), ...s]);
  });
  writeFileSync(join(dir, 'County_zori_SYNTHETIC.csv'), csv(county));

  const metro: Array<Array<string | number | null>> = [['RegionID', 'SizeRank', 'RegionName', 'RegionType', 'StateName', ...months]];
  for (const [id, name, rank, st] of METROS) {
    metro.push([id, rank, name, rank === 0 ? 'country' : 'msa', st, ...series(`metro-${id}`, 1500 + (id % 900), months.length)]);
  }
  writeFileSync(join(dir, 'Metro_zori_SYNTHETIC.csv'), csv(metro));

  // ZIPs: 3 per county for 24 counties (synthetic ZIP-like codes; values synthetic).
  const zip: Array<Array<string | number | null>> = [['RegionID', 'SizeRank', 'RegionName', 'RegionType', 'StateName', 'State', 'City', 'Metro', 'CountyName', ...months]];
  COUNTIES.slice(0, 24).forEach(([fips, name, st, , metro], i) => {
    for (let k = 0; k < 3; k++) {
      const z = String(10000 + ((hash(fips) + k * 7919) % 89999)).padStart(5, '0');
      zip.push([5000 + i * 3 + k, i * 3 + k, z, 'zip', st, st, 'City', metro, name, ...series(`zip-${z}`, baseFor(fips) * (0.85 + k * 0.12), months.length)]);
    }
  });
  writeFileSync(join(dir, 'Zip_zori_SYNTHETIC.csv'), csv(zip));

  // Census ACS API format, one file per year.
  for (let year = 2019; year <= 2024; year++) {
    const rows: string[][] = [['NAME', 'B25064_001E', 'B25003_001E', 'B25003_003E', 'B19013_001E', 'B25070_001E', 'B25070_007E', 'B25070_008E', 'B25070_009E', 'B25070_010E', 'state', 'county']];
    for (const [fips, name, , stateName] of COUNTIES) {
      const r = rng(hash(`acs-${fips}-${year}`));
      const rent = Math.round(baseFor(fips) * 0.82 * (1 + (year - 2019) * 0.045));
      const hh = Math.round((20000 + (hash(fips) % 900000)) * (1 + (year - 2019) * 0.008));
      const renters = Math.round(hh * (0.25 + r() * 0.4));
      const income = Math.round(52000 + (hash(fips) % 90000) * (1 + (year - 2019) * 0.03));
      const total = renters;
      const burden = 0.35 + r() * 0.25;
      const b = (f: number) => String(Math.round(total * f * burden / 0.48));
      rows.push([`${name}, ${stateName}`, String(rent), String(hh), String(renters), String(income), String(total), b(0.08), b(0.07), b(0.09), b(0.24), fips.slice(0, 2), fips.slice(2)]);
    }
    writeFileSync(join(dir, `acs_${year}.json`), JSON.stringify(rows));
  }

  // HUD FMR, normalized CSV (the real fetcher writes the same columns).
  const fmr: Array<Array<string | number>> = [['fiscal_year', 'fips_code', 'county_name', 'fmr_0br', 'fmr_1br', 'fmr_2br', 'fmr_3br', 'fmr_4br']];
  for (let fy = 2023; fy <= 2027; fy++) {
    for (const [fips, name] of COUNTIES) {
      const two = Math.round(baseFor(fips) * 0.95 * (1 + (fy - 2023) * 0.05));
      fmr.push([fy, `${fips}99999`, name, Math.round(two * 0.78), Math.round(two * 0.86), two, Math.round(two * 1.3), Math.round(two * 1.52)]);
    }
  }
  writeFileSync(join(dir, 'hud_fmr.csv'), csv(fmr));

  // BLS API v2 format.
  const data = (id: string, base: number, g: number) => {
    const out: Array<{ year: string; period: string; value: string }> = [];
    let v = base;
    for (let y = 2019; y <= 2026; y++) for (let m = 1; m <= 12; m++) {
      if (y === 2026 && m > 10) break;
      v *= 1 + g / 12;
      if (y === 2025 && m === 10) continue; // BLS did not publish Oct 2025 CPI
      out.push({ year: String(y), period: `M${String(m).padStart(2, '0')}`, value: v.toFixed(3) });
    }
    return { seriesID: id, data: out.reverse() };
  };
  writeFileSync(join(dir, 'bls_cpi.json'), JSON.stringify({ status: 'REQUEST_SUCCEEDED', Results: { series: [data('CUUR0000SA0', 252, 0.031), data('CUUR0000SEHA', 330, 0.052)] } }));
}
