import type { AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import type { Manifest } from '../../../shared/catalog';

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * Creates one VIEW per table over the snapshot's Parquet URLs (FR-A3). Nothing is downloaded up front.
 * With Zillow disabled (ZC11), the same view names are backed by public-domain ACS data so every page keeps working.
 */
export async function createViews(conn: AsyncDuckDBConnection, manifest: Manifest, zillowOn: boolean): Promise<void> {
  for (const [table, keys] of Object.entries(manifest.tables)) {
    if (!zillowOn && keys.some(k => k.includes('/zillow/'))) continue;
    const urls = keys.map(k => lit(`${location.origin}/data/${k}`)).join(', ');
    const hive = table === 'rent_zip_monthly' ? ', hive_partitioning = true' : '';
    await conn.query(`CREATE OR REPLACE VIEW ${table} AS SELECT * FROM read_parquet([${urls}]${hive})`);
  }
  if (!zillowOn || !manifest.tables.rent_county_monthly) await createFallbackViews(conn);
}

export const FALLBACK_VIEW_SQL: string[] = [
  `CREATE OR REPLACE VIEW rent_county_monthly AS
    SELECT county_fips, make_date(acs_year, 7, 1) AS month, median_gross_rent AS zori,
           round(median_gross_rent / lag(median_gross_rent) OVER (PARTITION BY county_fips ORDER BY acs_year) - 1, 4) AS yoy
    FROM acs_county WHERE median_gross_rent IS NOT NULL`,
  `CREATE OR REPLACE VIEW dim_metro AS SELECT 0 AS metro_id, 'United States' AS metro_name, 0 AS size_rank, true AS is_national`,
  `CREATE OR REPLACE VIEW county_metro AS SELECT NULL::VARCHAR AS county_fips, NULL::INTEGER AS metro_id WHERE false`,
  `CREATE OR REPLACE VIEW rent_metro_monthly AS
    WITH n AS (
      SELECT make_date(acs_year, 7, 1) AS month, sum(median_gross_rent * renter_hh) / sum(renter_hh) AS zori
      FROM acs_county WHERE median_gross_rent IS NOT NULL AND renter_hh > 0 GROUP BY acs_year)
    SELECT 0 AS metro_id, month, CAST(round(zori) AS INTEGER) AS zori, round(zori / lag(zori) OVER (ORDER BY month) - 1, 4) AS yoy FROM n`,
  `CREATE OR REPLACE VIEW rent_zip_monthly AS
    SELECT NULL::VARCHAR AS zip, NULL::VARCHAR AS county_fips, NULL::DATE AS month, NULL::INTEGER AS zori, NULL::VARCHAR AS state_abbr WHERE false`,
  `CREATE OR REPLACE VIEW county_features AS
    WITH latest AS (SELECT max(acs_year) y FROM acs_county),
    b AS (
      SELECT a.county_fips, make_date(a.acs_year, 7, 1) AS month, a.median_gross_rent AS zori,
             a.median_gross_rent / nullif(p.median_gross_rent, 0) - 1 AS yoy,
             pow(a.median_gross_rent / nullif(p3.median_gross_rent, 0), 1 / 3.0) - 1 AS cagr3,
             a.median_gross_rent * 12.0 / nullif(a.median_hh_income, 0) AS rent_to_income,
             a.renter_hh / nullif(a.total_hh, 0)::DOUBLE AS renter_share, a.pct_rent_burdened
      FROM acs_county a JOIN latest ON a.acs_year = latest.y
      LEFT JOIN acs_county p ON p.county_fips = a.county_fips AND p.acs_year = a.acs_year - 1
      LEFT JOIN acs_county p3 ON p3.county_fips = a.county_fips AND p3.acs_year = a.acs_year - 3
      WHERE a.median_gross_rent IS NOT NULL)
    SELECT county_fips, month, zori, yoy, cagr3, rent_to_income, renter_share, pct_rent_burdened,
      [coalesce((ln(zori) - avg(ln(zori)) OVER ()) / nullif(stddev_pop(ln(zori)) OVER (), 0), 0),
       coalesce((yoy - avg(yoy) OVER ()) / nullif(stddev_pop(yoy) OVER (), 0), 0),
       coalesce((cagr3 - avg(cagr3) OVER ()) / nullif(stddev_pop(cagr3) OVER (), 0), 0),
       coalesce((rent_to_income - avg(rent_to_income) OVER ()) / nullif(stddev_pop(rent_to_income) OVER (), 0), 0),
       coalesce((renter_share - avg(renter_share) OVER ()) / nullif(stddev_pop(renter_share) OVER (), 0), 0),
       coalesce((pct_rent_burdened - avg(pct_rent_burdened) OVER ()) / nullif(stddev_pop(pct_rent_burdened) OVER (), 0), 0)]::FLOAT[6] AS features
    FROM b`,
];

async function createFallbackViews(conn: AsyncDuckDBConnection): Promise<void> {
  for (const sql of FALLBACK_VIEW_SQL) await conn.query(sql);
}
