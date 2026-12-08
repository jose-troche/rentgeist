/** All transforms are SQL, run in native DuckDB (same 1.5 line as the browser engine, DR3). */
import type { DuckDBConnection } from '@duckdb/node-api';
import { STATE_ABBR } from '../shared/states';

export interface RawPaths {
  zillow: { county: string; metro: string; zip: string } | null;
  acsCsv: string;
  cpiCsv: string;
  hudCsv: string;
}

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const DATE_COLS = `COLUMNS('^\\d{4}-\\d{2}-\\d{2}$')`;

export async function transform(con: DuckDBConnection, raw: RawPaths): Promise<string[]> {
  const run = (sql: string) => con.run(sql);
  const tables: string[] = [];

  // --- Public-domain sources -------------------------------------------------
  await run(`CREATE OR REPLACE TABLE state_abbr AS SELECT * FROM (VALUES ${Object.entries(STATE_ABBR).map(([f, a]) => `(${lit(f)}, ${lit(a)})`).join(',')}) t(state_fips, state_abbr)`);

  await run(`CREATE OR REPLACE TABLE acs_raw AS
    SELECT * FROM read_csv(${lit(raw.acsCsv)}, header = true, all_varchar = true)`);
  // ACS uses large negative sentinels for missing values.
  await run(`CREATE OR REPLACE MACRO acs_num(x) AS CASE WHEN TRY_CAST(x AS DOUBLE) >= 0 THEN TRY_CAST(x AS DOUBLE) END`);
  await run(`CREATE OR REPLACE TABLE acs_county AS
    SELECT lpad(state, 2, '0') || lpad(county, 3, '0') AS county_fips,
           CAST(acs_year AS INTEGER) AS acs_year,
           make_date(CAST(acs_year AS INTEGER) + 1, 12, 10) AS release_date,
           CAST(acs_num(median_gross_rent) AS INTEGER) AS median_gross_rent,
           CAST(acs_num(total_hh) AS INTEGER) AS total_hh,
           CAST(acs_num(renter_hh) AS INTEGER) AS renter_hh,
           CAST(acs_num(median_hh_income) AS INTEGER) AS median_hh_income,
           round((acs_num(b30_35) + acs_num(b35_40) + acs_num(b40_50) + acs_num(b50_plus)) / nullif(acs_num(burden_total), 0), 4) AS pct_rent_burdened
    FROM acs_raw
    ORDER BY county_fips, acs_year`);
  tables.push('acs_county');

  await run(`CREATE OR REPLACE TABLE dim_county AS
    SELECT county_fips, split_part(name, ', ', 1) AS county_name, s.state_abbr, split_part(name, ', ', 2) AS state_name
    FROM acs_raw a JOIN state_abbr s ON s.state_fips = lpad(a.state, 2, '0')
    CROSS JOIN LATERAL (SELECT lpad(a.state, 2, '0') || lpad(a.county, 3, '0') AS county_fips)
    QUALIFY row_number() OVER (PARTITION BY county_fips ORDER BY CAST(acs_year AS INTEGER) DESC) = 1
    ORDER BY county_fips`);
  tables.push('dim_county');

  await run(`CREATE OR REPLACE TABLE fmr_county AS
    SELECT left(fips_code, 5) AS county_fips, CAST(fiscal_year AS INTEGER) AS fiscal_year,
           make_date(CAST(fiscal_year AS INTEGER) - 1, 10, 1) AS effective_date,
           CAST(round(avg(TRY_CAST(fmr_0br AS DOUBLE))) AS INTEGER) AS fmr_0br,
           CAST(round(avg(TRY_CAST(fmr_1br AS DOUBLE))) AS INTEGER) AS fmr_1br,
           CAST(round(avg(TRY_CAST(fmr_2br AS DOUBLE))) AS INTEGER) AS fmr_2br,
           CAST(round(avg(TRY_CAST(fmr_3br AS DOUBLE))) AS INTEGER) AS fmr_3br,
           CAST(round(avg(TRY_CAST(fmr_4br AS DOUBLE))) AS INTEGER) AS fmr_4br
    FROM read_csv(${lit(raw.hudCsv)}, header = true, all_varchar = true,
                  columns = {'fiscal_year': 'VARCHAR', 'fips_code': 'VARCHAR', 'county_name': 'VARCHAR', 'fmr_0br': 'VARCHAR',
                             'fmr_1br': 'VARCHAR', 'fmr_2br': 'VARCHAR', 'fmr_3br': 'VARCHAR', 'fmr_4br': 'VARCHAR'})
    WHERE length(fips_code) >= 5
    GROUP BY ALL
    ORDER BY county_fips, fiscal_year`);
  tables.push('fmr_county');

  // CPI: as-known-at release dates (approximation: ~13th of the following month).
  // Months BLS never published (e.g. Oct 2025, during the federal shutdown) are filled by geometric
  // interpolation between neighbours and flagged imputed = true.
  await run(`CREATE OR REPLACE TABLE cpi_monthly AS
    WITH raw AS (
      SELECT make_date(CAST(year AS INTEGER), CAST(month AS INTEGER), 1) AS ref_month, series_id, CAST(value AS DOUBLE) AS v
      FROM read_csv(${lit(raw.cpiCsv)}, header = true, all_varchar = true)),
    c AS (
      SELECT ref_month, max(v) FILTER (series_id = 'CUUR0000SA0') AS cpi_all, max(v) FILTER (series_id = 'CUUR0000SEHA') AS cpi_rent
      FROM raw GROUP BY ref_month),
    months AS (
      SELECT CAST(range AS DATE) AS ref_month
      FROM range((SELECT min(ref_month) FROM c), (SELECT max(ref_month) FROM c) + INTERVAL 1 MONTH, INTERVAL 1 MONTH)),
    j AS (SELECT m.ref_month, c.cpi_all, c.cpi_rent FROM months m LEFT JOIN c USING (ref_month))
    SELECT ref_month, CAST(ref_month + INTERVAL 1 MONTH + INTERVAL 12 DAY AS DATE) AS release_date,
           coalesce(cpi_all, round(sqrt(lag(cpi_all) OVER w * lead(cpi_all) OVER w), 3)) AS cpi_all,
           coalesce(cpi_rent, round(sqrt(lag(cpi_rent) OVER w * lead(cpi_rent) OVER w), 3)) AS cpi_rent,
           cpi_all IS NULL AS imputed
    FROM j WINDOW w AS (ORDER BY ref_month)
    ORDER BY ref_month`);
  tables.push('cpi_monthly');

  if (!raw.zillow) return tables;

  // --- Zillow-derived (ZC5: minimal fields; DR6: published under zillow/) ----
  const readWide = (path: string) => `read_csv(${lit(path)}, header = true, all_varchar = true, sample_size = -1)`;
  await run(`CREATE OR REPLACE TABLE z_county AS
    SELECT lpad(StateCodeFIPS, 2, '0') || lpad(MunicipalCodeFIPS, 3, '0') AS county_fips, RegionName AS county_name,
           State AS state_abbr, Metro AS metro_name,
           CAST(date_trunc('month', CAST(month AS DATE)) AS DATE) AS month, TRY_CAST(zori AS DOUBLE) AS zori
    FROM (UNPIVOT (FROM ${readWide(raw.zillow.county)}) ON ${DATE_COLS} INTO NAME month VALUE zori)
    WHERE TRY_CAST(zori AS DOUBLE) IS NOT NULL`);
  await run(`CREATE OR REPLACE TABLE rent_county_monthly AS
    SELECT z.county_fips, z.month, CAST(round(z.zori) AS INTEGER) AS zori, round(z.zori / p.zori - 1, 4) AS yoy
    FROM z_county z
    LEFT JOIN z_county p ON p.county_fips = z.county_fips AND p.month = z.month - INTERVAL 12 MONTH
    ORDER BY z.county_fips, z.month`);
  tables.push('rent_county_monthly');

  await run(`CREATE OR REPLACE TABLE z_metro AS
    SELECT CAST(RegionID AS INTEGER) AS metro_id, RegionName AS metro_name, CAST(SizeRank AS INTEGER) AS size_rank, RegionType AS region_type,
           CAST(date_trunc('month', CAST(month AS DATE)) AS DATE) AS month, TRY_CAST(zori AS DOUBLE) AS zori
    FROM (UNPIVOT (FROM ${readWide(raw.zillow.metro)}) ON ${DATE_COLS} INTO NAME month VALUE zori)
    WHERE TRY_CAST(zori AS DOUBLE) IS NOT NULL`);
  await run(`CREATE OR REPLACE TABLE dim_metro AS
    SELECT DISTINCT metro_id, metro_name, size_rank, region_type = 'country' AS is_national FROM z_metro ORDER BY size_rank`);
  tables.push('dim_metro');
  await run(`CREATE OR REPLACE TABLE rent_metro_monthly AS
    SELECT z.metro_id, z.month, CAST(round(z.zori) AS INTEGER) AS zori, round(z.zori / p.zori - 1, 4) AS yoy
    FROM z_metro z LEFT JOIN z_metro p ON p.metro_id = z.metro_id AND p.month = z.month - INTERVAL 12 MONTH
    ORDER BY z.metro_id, z.month`);
  tables.push('rent_metro_monthly');
  await run(`CREATE OR REPLACE TABLE county_metro AS
    SELECT DISTINCT c.county_fips, m.metro_id
    FROM z_county c JOIN dim_metro m ON m.metro_name = c.metro_name AND NOT m.is_national
    ORDER BY c.county_fips`);
  tables.push('county_metro');

  await run(`CREATE OR REPLACE TABLE rent_zip_monthly AS
    WITH z AS (
      SELECT RegionName AS zip, State AS state_abbr, CountyName AS county_name,
             CAST(date_trunc('month', CAST(month AS DATE)) AS DATE) AS month, TRY_CAST(zori AS DOUBLE) AS zori
      FROM (UNPIVOT (FROM ${readWide(raw.zillow.zip)}) ON ${DATE_COLS} INTO NAME month VALUE zori)
      WHERE TRY_CAST(zori AS DOUBLE) IS NOT NULL),
    cmap AS (SELECT DISTINCT state_abbr, county_name, county_fips FROM z_county)
    SELECT lpad(z.zip, 5, '0') AS zip, c.county_fips, z.state_abbr, z.month, CAST(round(z.zori) AS INTEGER) AS zori
    FROM z LEFT JOIN cmap c USING (state_abbr, county_name)
    ORDER BY zip, month`);
  tables.push('rent_zip_monthly');

  // Comp-set feature vectors for the latest month (FR-C1). z-scored, NULL-safe.
  await run(`CREATE OR REPLACE TABLE county_features AS
    WITH latest AS (SELECT max(month) AS m FROM rent_county_monthly),
    base AS (
      SELECT r.county_fips, r.month, r.zori, r.yoy,
             pow(r.zori / nullif(r3.zori, 0), 1 / 3.0) - 1 AS cagr3,
             r.zori * 12.0 / nullif(a.median_hh_income, 0) AS rent_to_income,
             a.renter_hh / nullif(a.total_hh, 0)::DOUBLE AS renter_share,
             a.pct_rent_burdened
      FROM rent_county_monthly r
      JOIN latest ON r.month = latest.m
      LEFT JOIN rent_county_monthly r3 ON r3.county_fips = r.county_fips AND r3.month = r.month - INTERVAL 36 MONTH
      ASOF LEFT JOIN acs_county a ON a.county_fips = r.county_fips AND r.month >= a.release_date),
    z AS (
      SELECT *,
        coalesce((ln(zori) - avg(ln(zori)) OVER ()) / nullif(stddev_pop(ln(zori)) OVER (), 0), 0) AS f1,
        coalesce((yoy - avg(yoy) OVER ()) / nullif(stddev_pop(yoy) OVER (), 0), 0) AS f2,
        coalesce((cagr3 - avg(cagr3) OVER ()) / nullif(stddev_pop(cagr3) OVER (), 0), 0) AS f3,
        coalesce((rent_to_income - avg(rent_to_income) OVER ()) / nullif(stddev_pop(rent_to_income) OVER (), 0), 0) AS f4,
        coalesce((renter_share - avg(renter_share) OVER ()) / nullif(stddev_pop(renter_share) OVER (), 0), 0) AS f5,
        coalesce((pct_rent_burdened - avg(pct_rent_burdened) OVER ()) / nullif(stddev_pop(pct_rent_burdened) OVER (), 0), 0) AS f6
      FROM base)
    SELECT county_fips, month, zori, yoy, round(cagr3, 4) AS cagr3, round(rent_to_income, 4) AS rent_to_income,
           round(renter_share, 4) AS renter_share, pct_rent_burdened,
           [f1, f2, f3, f4, f5, f6]::FLOAT[6] AS features
    FROM z ORDER BY county_fips`);
  tables.push('county_features');
  return tables;
}
