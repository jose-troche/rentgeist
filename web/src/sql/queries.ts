/** All page SQL lives here so tests can run every query against native DuckDB over fixture Parquet. */

const NAT = `SELECT r.month, r.zori, r.yoy FROM rent_metro_monthly r JOIN dim_metro d USING (metro_id) WHERE d.is_national`;

export const PULSE = {
  kpis: `WITH nat AS (${NAT}),
latest AS (SELECT max(month) AS m FROM nat),
real AS (SELECT n.month, n.zori / c.cpi_all AS real_zori FROM nat n ASOF JOIN cpi_monthly c ON n.month >= c.release_date),
county_latest AS (SELECT max(month) AS m FROM rent_county_monthly)
SELECT
  (SELECT zori FROM nat JOIN latest ON month = m) AS zori,
  (SELECT yoy FROM nat JOIN latest ON month = m) AS yoy,
  (SELECT a.real_zori / b.real_zori - 1 FROM real a JOIN latest ON a.month = latest.m JOIN real b ON b.month = latest.m - INTERVAL 12 MONTH) AS real_yoy,
  (SELECT avg((yoy < 0)::INTEGER) FROM rent_county_monthly JOIN county_latest ON month = m WHERE yoy IS NOT NULL) AS share_falling,
  (SELECT median(r.zori / f.fmr_2br - 1) FROM rent_county_monthly r
     ASOF JOIN fmr_county f ON r.county_fips = f.county_fips AND r.month >= f.effective_date
     JOIN county_latest ON r.month = county_latest.m) AS median_fmr_gap,
  (SELECT count(*) FROM rent_county_monthly JOIN county_latest ON month = m) AS counties,
  (SELECT m FROM latest) AS latest_month`,
  spark: `SELECT month, zori, yoy FROM (${NAT}) ORDER BY month DESC LIMIT 24`,
  real: (asKnown: boolean) => `WITH nat AS (${NAT}),
joined AS (
  SELECT n.month, n.zori, c.cpi_all FROM nat n
  ${asKnown ? 'ASOF JOIN cpi_monthly c ON n.month >= c.release_date' : 'JOIN cpi_monthly c ON c.ref_month = n.month'}),
base AS (SELECT cpi_all AS b FROM joined ORDER BY month DESC LIMIT 1)
SELECT month, zori AS nominal, round(zori * (SELECT b FROM base) / cpi_all) AS real
FROM joined ORDER BY month`,
  race: `SELECT r.month, d.metro_name, r.yoy
FROM rent_metro_monthly r JOIN dim_metro d USING (metro_id)
WHERE NOT d.is_national AND d.size_rank <= 50 AND r.yoy IS NOT NULL
ORDER BY r.month, r.yoy DESC`,
  heat: `WITH m AS (
  SELECT d.metro_name, r.month, r.yoy FROM rent_metro_monthly r JOIN dim_metro d USING (metro_id)
  WHERE NOT d.is_national AND d.size_rank <= 25 AND r.yoy IS NOT NULL
    AND r.month > (SELECT max(month) FROM rent_metro_monthly) - INTERVAL 24 MONTH),
stats AS (SELECT metro_name, arg_max(yoy, month) AS latest, max(yoy) AS peak, stddev_pop(yoy) AS volatility FROM m GROUP BY ALL)
SELECT m.metro_name, m.month, m.yoy, s.latest, s.peak, s.volatility FROM m JOIN stats s USING (metro_name)`,
  movers: `WITH latest AS (SELECT max(month) AS m FROM rent_county_monthly),
change AS (
  SELECT r.county_fips, r.zori, pow(r.zori / p.zori, 4) - 1 AS annualized_3m
  FROM rent_county_monthly r JOIN latest ON r.month = latest.m
  JOIN rent_county_monthly p ON p.county_fips = r.county_fips AND p.month = latest.m - INTERVAL 3 MONTH)
SELECT c.county_name || ', ' || c.state_abbr AS county, county_fips, zori, annualized_3m
FROM change JOIN dim_county c USING (county_fips)
QUALIFY row_number() OVER (PARTITION BY annualized_3m >= 0 ORDER BY abs(annualized_3m) DESC) <= 10
ORDER BY annualized_3m DESC`,
};

export const MAP = {
  yoy: `SELECT county_fips, month, yoy AS value FROM rent_county_monthly
WHERE yoy IS NOT NULL AND month > (SELECT max(month) FROM rent_county_monthly) - INTERVAL 24 MONTH`,
  fmr_gap: `SELECT r.county_fips, r.month, r.zori / f.fmr_2br - 1 AS value
FROM rent_county_monthly r
ASOF JOIN fmr_county f ON r.county_fips = f.county_fips AND r.month >= f.effective_date
WHERE r.month > (SELECT max(month) FROM rent_county_monthly) - INTERVAL 24 MONTH`,
  cagr3: `SELECT county_fips, month, cagr3 AS value FROM county_features WHERE cagr3 IS NOT NULL`,
  rent_to_income: `SELECT county_fips, month, rent_to_income AS value FROM county_features WHERE rent_to_income IS NOT NULL`,
  names: `SELECT county_fips, county_name || ', ' || state_abbr AS name FROM dim_county`,
};

export const PLACE = {
  header: (fips: string) => `SELECT c.county_name, c.state_abbr, c.state_name, m.metro_name, r.month, r.zori, r.yoy
FROM dim_county c
LEFT JOIN county_metro cm USING (county_fips)
LEFT JOIN dim_metro m USING (metro_id)
LEFT JOIN rent_county_monthly r ON r.county_fips = c.county_fips
  AND r.month = (SELECT max(month) FROM rent_county_monthly WHERE county_fips = '${fips}')
WHERE c.county_fips = '${fips}'`,
  history: (fips: string) => `SELECT month, zori,
  round(avg(zori) OVER (ORDER BY month ROWS BETWEEN 2 PRECEDING AND CURRENT ROW)) AS rolling_3m
FROM rent_county_monthly WHERE county_fips = '${fips}' AND zori IS NOT NULL ORDER BY month`,
  peaks: (fips: string) => `SELECT arg_max(month, zori) AS peak_month, max(zori) AS peak, arg_min(month, zori) AS trough_month, min(zori) AS trough
FROM rent_county_monthly WHERE county_fips = '${fips}'`,
  fmr: (fips: string) => `SELECT f.fiscal_year, f.fmr_2br, round(avg(r.zori)) AS market_rent, round(avg(r.zori)) / f.fmr_2br - 1 AS gap
FROM rent_county_monthly r
ASOF JOIN fmr_county f ON r.county_fips = f.county_fips AND r.month >= f.effective_date
WHERE r.county_fips = '${fips}'
GROUP BY f.fiscal_year, f.fmr_2br ORDER BY f.fiscal_year`,
  afford: (fips: string) => `SELECT r.month, r.zori * 12.0 / a.median_hh_income AS rent_to_income, a.acs_year
FROM rent_county_monthly r
ASOF JOIN acs_county a ON r.county_fips = a.county_fips AND r.month >= a.release_date
WHERE r.county_fips = '${fips}' ORDER BY r.month`,
  zips: (fips: string, state: string) => `SELECT zip, zori FROM rent_zip_monthly
WHERE state_abbr = '${state}' AND county_fips = '${fips}'
  AND month = (SELECT max(month) FROM rent_zip_monthly WHERE state_abbr = '${state}')
ORDER BY zori DESC`,
};

export const COMPARE = {
  counties: `SELECT f.county_fips, c.county_name || ', ' || c.state_abbr AS name, f.zori
FROM county_features f JOIN dim_county c USING (county_fips) ORDER BY c.state_abbr, c.county_name`,
  comps: (anchor: string) => `SELECT b.county_fips, c.county_name || ', ' || c.state_abbr AS name,
  round(array_distance(a.features::FLOAT[6], b.features::FLOAT[6]), 3) AS distance, b.zori, b.yoy
FROM county_features a
JOIN county_features b ON b.county_fips <> a.county_fips
JOIN dim_county c ON c.county_fips = b.county_fips
WHERE a.county_fips = '${anchor}'
QUALIFY row_number() OVER (ORDER BY array_distance(a.features::FLOAT[6], b.features::FLOAT[6])) <= 8
ORDER BY distance`,
  radar: (anchor: string, comps: string[]) => `SELECT 'anchor' AS who, features FROM county_features WHERE county_fips = '${anchor}'
UNION ALL
SELECT 'comps', [avg(features[1]), avg(features[2]), avg(features[3]), avg(features[4]), avg(features[5]), avg(features[6])]::FLOAT[6]
FROM county_features WHERE county_fips IN (${comps.map(c => `'${c}'`).join(', ') || "''"})`,
  indexed: (ids: string[]) => `WITH s AS (
  SELECT r.county_fips, c.county_name || ', ' || c.state_abbr AS name, r.month, r.zori
  FROM rent_county_monthly r JOIN dim_county c USING (county_fips)
  WHERE r.county_fips IN (${ids.map(c => `'${c}'`).join(', ')}) AND r.zori IS NOT NULL
    AND r.month >= (SELECT max(month) FROM rent_county_monthly) - INTERVAL 36 MONTH)
SELECT county_fips, name, month, round(100.0 * zori / first(zori ORDER BY month) OVER (PARTITION BY county_fips), 1) AS indexed
FROM s ORDER BY month`,
  slope: (ids: string[]) => `WITH bounds AS (
  SELECT max(month) AS last, max(month) - INTERVAL 36 MONTH AS first FROM rent_county_monthly)
SELECT r.county_fips, c.county_name || ', ' || c.state_abbr AS name,
  max(r.zori) FILTER (r.month = (SELECT min(month) FROM rent_county_monthly, bounds WHERE month >= bounds.first AND county_fips = r.county_fips)) AS start_rent,
  max(r.zori) FILTER (r.month = bounds.last) AS end_rent
FROM rent_county_monthly r JOIN dim_county c USING (county_fips), bounds
WHERE r.county_fips IN (${ids.map(c => `'${c}'`).join(', ')})
GROUP BY ALL`,
};
