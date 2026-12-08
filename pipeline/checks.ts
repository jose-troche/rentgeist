/** DR4 data-quality suite. Returns a list of failures (empty = pass) and warnings. */
import type { DuckDBConnection } from '@duckdb/node-api';

export interface CheckResult { failures: string[]; warnings: string[] }

async function scalar(con: DuckDBConnection, sql: string): Promise<number> {
  const r = await con.runAndReadAll(sql);
  return Number(Object.values(r.getRowObjectsJson()[0] ?? { v: 0 })[0] ?? 0);
}

export async function runChecks(con: DuckDBConnection, tables: string[], previousCounts?: Record<string, number>): Promise<CheckResult> {
  const failures: string[] = [];
  const warnings: string[] = [];
  const has = (t: string) => tables.includes(t);
  const keys: Record<string, string[]> = {
    dim_county: ['county_fips'], acs_county: ['county_fips', 'acs_year'], fmr_county: ['county_fips', 'fiscal_year'], cpi_monthly: ['ref_month'],
    rent_county_monthly: ['county_fips', 'month'], rent_metro_monthly: ['metro_id', 'month'], dim_metro: ['metro_id'],
    county_metro: ['county_fips', 'metro_id'], rent_zip_monthly: ['zip', 'month'], county_features: ['county_fips'],
  };

  for (const t of tables) {
    const n = await scalar(con, `SELECT count(*) FROM ${t}`);
    if (n === 0) (t === 'fmr_county' ? warnings : failures).push(`${t}: no rows`);
    const prev = previousCounts?.[t];
    if (prev && Math.abs(n - prev) / prev > 0.1) warnings.push(`${t}: row count ${n} differs >10% from previous ${prev}`);
    const k = keys[t];
    if (k) {
      const dups = await scalar(con, `SELECT count(*) FROM (SELECT ${k.join(', ')} FROM ${t} GROUP BY ALL HAVING count(*) > 1)`);
      if (dups) failures.push(`${t}: ${dups} duplicate keys on (${k.join(', ')})`);
    }
    const cols = (await con.runAndReadAll(`SELECT column_name FROM information_schema.columns WHERE table_name = '${t}'`)).getRowObjectsJson().map(r => String(r.column_name));
    if (cols.includes('county_fips')) {
      const bad = await scalar(con, `SELECT count(*) FROM ${t} WHERE county_fips IS NOT NULL AND NOT regexp_full_match(county_fips, '\\d{5}')`);
      if (bad) failures.push(`${t}: ${bad} invalid county_fips values`);
    }
  }

  if (has('cpi_monthly')) {
    const gaps = await scalar(con, `SELECT count(*) FROM (SELECT ref_month, lag(ref_month) OVER (ORDER BY ref_month) AS p FROM cpi_monthly) WHERE p IS NOT NULL AND ref_month <> p + INTERVAL 1 MONTH`);
    if (gaps) failures.push(`cpi_monthly: ${gaps} gaps in monthly series`);
    const imputed = await scalar(con, `SELECT count(*) FROM cpi_monthly WHERE imputed`);
    const unfilled = await scalar(con, `SELECT count(*) FROM cpi_monthly WHERE cpi_all IS NULL`);
    if (imputed) warnings.push(`cpi_monthly: ${imputed} unpublished month(s) filled by interpolation`);
    if (unfilled) failures.push(`cpi_monthly: ${unfilled} month(s) could not be filled (gap longer than one month)`);
  }
  if (has('rent_county_monthly')) {
    const coverage = await scalar(con, `
      WITH latest AS (SELECT max(month) m FROM rent_county_monthly),
      recent AS (SELECT DISTINCT county_fips FROM rent_county_monthly, latest WHERE month >= m - INTERVAL 12 MONTH)
      SELECT count(*) FILTER (r.county_fips IS NOT NULL) / count(*)::DOUBLE
      FROM recent c LEFT JOIN (SELECT county_fips FROM rent_county_monthly, latest WHERE month = m) r USING (county_fips)`);
    if (coverage < 0.95) failures.push(`rent_county_monthly: only ${(coverage * 100).toFixed(1)}% of recently covered counties have the latest month`);
    const national = await scalar(con, `SELECT count(*) FROM dim_metro WHERE is_national`);
    if (!national) failures.push('dim_metro: no national (United States) row');
  }
  return { failures, warnings };
}
