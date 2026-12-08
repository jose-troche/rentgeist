/** Real-source fetchers. Each writes raw files in the same format as pipeline/fixtures.ts. Runs in CI (needs internet). */
import { existsSync, mkdirSync, writeFileSync, copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STATE_ABBR } from '../../shared/states';

const UA = 'Rentgeist-pipeline (+https://github.com/jose-troche/rentgeist)';
const gha = !!process.env.GITHUB_ACTIONS;
const log = (...a: unknown[]) => {
  console.log('[fetch]', ...a);
  if (gha) console.log(`::notice title=fetch::${a.map(String).join(' ')}`);
};

/** Reads a JSON body, or throws an error that names the source, status and the start of the body. */
async function jsonOrExplain<T>(r: Response, what: string): Promise<T> {
  const text = await r.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`${what}: HTTP ${r.status}, expected JSON but got: ${text.replace(/\s+/g, ' ').slice(0, 200)}`);
  }
}

async function get(url: string, init: RequestInit = {}): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(url, { ...init, headers: { 'user-agent': UA, ...(init.headers ?? {}) } });
    if (r.ok || attempt >= 3 || (r.status < 500 && r.status !== 429)) return r;
    await new Promise(res => setTimeout(res, 1500 * attempt));
  }
}

/** ZC7: only the pinned official CSV URLs, once per run; or files downloaded by hand (--zillow-from). */
export async function fetchZillow(dir: string, fromDir?: string): Promise<{ county: string; metro: string; zip: string }> {
  const urls = JSON.parse(readFileSync(new URL('./zillow-urls.json', import.meta.url), 'utf8')) as Record<'county' | 'metro' | 'zip', string>;
  const out = { county: join(dir, 'County_zori.csv'), metro: join(dir, 'Metro_zori.csv'), zip: join(dir, 'Zip_zori.csv') };
  for (const k of ['county', 'metro', 'zip'] as const) {
    if (fromDir) {
      const name = urls[k].split('/').pop()!;
      copyFileSync(join(fromDir, name), out[k]);
      continue;
    }
    const r = await get(urls[k]);
    if (!r.ok) throw new Error(`Zillow ${k} CSV returned ${r.status}. Update pipeline/sources/zillow-urls.json by hand (ZC7).`);
    const buf = Buffer.from(await r.arrayBuffer());
    writeFileSync(out[k], buf);
    log('zillow', k, `${(buf.length / 1e6).toFixed(1)} MB`, buf.subarray(0, 160).toString().split('\n')[0].slice(0, 160));
  }
  return out;
}

const ACS_VARS = ['NAME', 'B25064_001E', 'B25003_001E', 'B25003_003E', 'B19013_001E', 'B25070_001E', 'B25070_007E', 'B25070_008E', 'B25070_009E', 'B25070_010E'];

export async function fetchAcs(dir: string, firstYear: number, key?: string): Promise<number[]> {
  const years: number[] = [];
  const last = new Date().getUTCFullYear() - 1;
  for (let y = firstYear; y <= last; y++) {
    const file = join(dir, `acs_${y}.json`);
    if (existsSync(file)) { years.push(y); continue; }
    const url = `https://api.census.gov/data/${y}/acs/acs5?get=${ACS_VARS.join(',')}&for=county:*${key ? `&key=${key}` : ''}`;
    const r = await get(url);
    if (!r.ok) { log('acs', y, 'not available', r.status); continue; }
    const body = await jsonOrExplain<unknown[]>(r, `Census ACS ${y}`).catch(e => { log('acs', y, String(e).slice(0, 300)); return null; });
    if (!Array.isArray(body)) continue;
    writeFileSync(file, JSON.stringify(body));
    years.push(y);
    log('acs', y, 'ok');
  }
  if (years.length < 3) throw new Error(`Only ${years.length} ACS vintages fetched (set a CENSUS_API_KEY secret if the Census API is rate-limiting shared CI IPs)`);
  return years;
}

export async function fetchBls(dir: string, firstYear: number, key?: string): Promise<void> {
  const series = ['CUUR0000SA0', 'CUUR0000SEHA'];
  const merged = new Map<string, Array<{ year: string; period: string; value: string }>>(series.map(s => [s, []]));
  const now = new Date().getUTCFullYear();
  const span = key ? 20 : 10;
  for (let start = firstYear; start <= now; start += span) {
    const body = { seriesid: series, startyear: String(start), endyear: String(Math.min(now, start + span - 1)), ...(key ? { registrationkey: key } : {}) };
    const r = await get('https://api.bls.gov/publicAPI/v2/timeseries/data/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await jsonOrExplain<{ status: string; message?: string[]; Results?: { series: Array<{ seriesID: string; data: Array<{ year: string; period: string; value: string }> }> } }>(r, `BLS ${start}`);
    if (j.status !== 'REQUEST_SUCCEEDED' || !j.Results) throw new Error(`BLS: ${j.status} ${j.message?.join('; ')}`);
    for (const s of j.Results.series) merged.get(s.seriesID)!.push(...s.data);
    log('bls', start, j.Results.series.map(x => `${x.seriesID}:${x.data.length}`).join(' '));
  }
  writeFileSync(join(dir, 'bls_cpi.json'), JSON.stringify({ status: 'REQUEST_SUCCEEDED', Results: { series: [...merged].map(([seriesID, data]) => ({ seriesID, data })) } }));
}

/** HUD FMR via the HUD USER API (token required). Writes the normalized hud_fmr.csv; header-only if no token. */
export async function fetchHud(dir: string, token?: string): Promise<void> {
  const rows = ['fiscal_year,fips_code,county_name,fmr_0br,fmr_1br,fmr_2br,fmr_3br,fmr_4br'];
  if (!token) {
    log('hud', 'no HUD_API_TOKEN; FMR tables will be empty');
    writeFileSync(join(dir, 'hud_fmr.csv'), rows.join('\n') + '\n');
    return;
  }
  const now = new Date();
  const currentFy = now.getUTCFullYear() + (now.getUTCMonth() >= 9 ? 1 : 0);
  const q = (s: string) => `"${String(s).replace(/"/g, '""')}"`;
  for (let fy = currentFy - 4; fy <= currentFy; fy++) {
    let ok = 0;
    for (const st of Object.values(STATE_ABBR)) {
      const r = await get(`https://www.huduser.gov/hudapi/public/fmr/statedata/${st}?year=${fy}`, { headers: { authorization: `Bearer ${token}` } });
      if (!r.ok) continue;
      const j = await jsonOrExplain<{ data?: { counties?: Array<Record<string, string | number>> } }>(r, `HUD ${st} FY${fy}`).catch(e => { log('hud', String(e).slice(0, 200)); return {} as { data?: { counties?: Array<Record<string, string | number>> } }; });
      for (const c of j.data?.counties ?? []) {
        rows.push([fy, q(String(c.fips_code)), q(String(c.county_name ?? c.town_name ?? '')), c['Efficiency'], c['One-Bedroom'], c['Two-Bedroom'], c['Three-Bedroom'], c['Four-Bedroom']].join(','));
      }
      ok++;
      await new Promise(res => setTimeout(res, 120));
    }
    log('hud', fy, `${ok} states`);
  }
  writeFileSync(join(dir, 'hud_fmr.csv'), rows.join('\n') + '\n');
}

export function ensureDir(d: string): string {
  mkdirSync(d, { recursive: true });
  return d;
}
