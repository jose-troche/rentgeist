/** SQL Lab showcase gallery (FR-S4). Each query shows off one DuckDB feature. */
export interface GalleryItem { id: string; title: string; feature: string; why: string; sql: string }

export const GALLERY: GalleryItem[] = [
  {
    id: 'asof-cpi', title: 'Real rent, as known at the time', feature: 'ASOF JOIN',
    why: 'Matches each month to the latest CPI release published before it, with no lookahead. Most databases need a correlated subquery for this.',
    sql: `SELECT r.county_fips, r.month, r.zori, c.ref_month AS cpi_month_known,
       round(r.zori / c.cpi_all * 100, 2) AS real_index
FROM rent_county_monthly r
ASOF JOIN cpi_monthly c ON r.month >= c.release_date
WHERE r.county_fips = '24031'
ORDER BY r.month DESC
LIMIT 12`,
  },
  {
    id: 'asof-fmr', title: 'Market rent vs the FMR in effect', feature: 'ASOF JOIN with an equality key',
    why: 'Equality on county plus inequality on date: each month picks up the HUD Fair Market Rent that was in force.',
    sql: `SELECT r.county_fips, r.month, r.zori, f.fiscal_year, f.fmr_2br,
       round(r.zori / f.fmr_2br - 1, 3) AS gap
FROM rent_county_monthly r
ASOF JOIN fmr_county f ON r.county_fips = f.county_fips AND r.month >= f.effective_date
WHERE r.month = (SELECT max(month) FROM rent_county_monthly)
ORDER BY gap DESC
LIMIT 15`,
  },
  {
    id: 'qualify', title: 'Top 3 counties per state', feature: 'QUALIFY',
    why: 'Filter on a window function without wrapping the query in a subquery.',
    sql: `SELECT c.state_abbr, c.county_name, r.yoy
FROM rent_county_monthly r JOIN dim_county c USING (county_fips)
WHERE r.month = (SELECT max(month) FROM rent_county_monthly) AND r.yoy IS NOT NULL
QUALIFY rank() OVER (PARTITION BY c.state_abbr ORDER BY r.yoy DESC) <= 3
ORDER BY c.state_abbr, r.yoy DESC`,
  },
  {
    id: 'windows', title: 'Rolling averages and momentum', feature: 'Window functions',
    why: 'Named WINDOW clause, lag() and a rolling frame in one pass.',
    sql: `SELECT month, zori,
       round(avg(zori) OVER (w ROWS BETWEEN 2 PRECEDING AND CURRENT ROW)) AS rolling_3m,
       round(zori / lag(zori, 1) OVER w - 1, 4) AS mom,
       round(zori / lag(zori, 12) OVER w - 1, 4) AS yoy
FROM rent_county_monthly
WHERE county_fips = '24031'
WINDOW w AS (ORDER BY month)
ORDER BY month DESC`,
  },
  {
    id: 'pivot', title: 'Metro growth by year', feature: 'PIVOT',
    why: 'Turns years into columns with no hand-written CASE expressions. The list of years comes from the data.',
    sql: `PIVOT (
  SELECT d.metro_name, year(r.month) AS year, r.yoy
  FROM rent_metro_monthly r JOIN dim_metro d USING (metro_id)
  WHERE d.size_rank <= 10 AND r.yoy IS NOT NULL
) ON year USING round(avg(yoy), 3)
ORDER BY metro_name`,
  },
  {
    id: 'unpivot', title: 'Wide to long with a column regex', feature: 'UNPIVOT + COLUMNS(regex)',
    why: 'Zillow publishes one column per month. This is the same move the pipeline makes, applied to a wide table built on the fly.',
    sql: `WITH latest AS (SELECT max(year(month)) AS y FROM rent_county_monthly),
wide AS (
  SELECT county_fips,
         round(avg(zori) FILTER (year(month) = (SELECT y FROM latest) - 2)) AS y_minus_2,
         round(avg(zori) FILTER (year(month) = (SELECT y FROM latest) - 1)) AS y_minus_1,
         round(avg(zori) FILTER (year(month) = (SELECT y FROM latest))) AS y_latest
  FROM rent_county_monthly GROUP BY ALL)
SELECT * FROM (UNPIVOT wide ON COLUMNS('^y_') INTO NAME period VALUE avg_rent)
ORDER BY county_fips, period
LIMIT 30`,
  },
  {
    id: 'friendly', title: 'Average FMR by state, every bedroom count', feature: 'GROUP BY ALL + COLUMNS(regex)',
    why: 'One aggregate applied to every column that matches a regex, and no GROUP BY list to maintain.',
    sql: `SELECT c.state_abbr, round(avg(COLUMNS('^fmr_\\dbr$'))) 
FROM fmr_county f JOIN dim_county c USING (county_fips)
WHERE f.fiscal_year = (SELECT max(fiscal_year) FROM fmr_county)
GROUP BY ALL
ORDER BY ALL`,
  },
  {
    id: 'from-first', title: 'FROM-first and EXCLUDE', feature: 'Friendly SQL',
    why: 'Start with FROM, and drop columns with EXCLUDE instead of listing the rest.',
    sql: `FROM dim_county
SELECT * EXCLUDE (state_name)
WHERE state_abbr = 'MD'
ORDER BY county_name`,
  },
  {
    id: 'summarize', title: 'Profile a table in one line', feature: 'SUMMARIZE',
    why: 'Min, max, approximate unique count, nulls and quartiles for every column.',
    sql: `SUMMARIZE rent_county_monthly`,
  },
  {
    id: 'argmax', title: 'Peak month for every county', feature: 'arg_max / arg_min',
    why: 'Returns the month at which rent peaked, with no self-join.',
    sql: `SELECT c.county_name || ', ' || c.state_abbr AS county,
       arg_max(r.month, r.zori) AS peak_month, max(r.zori) AS peak_rent,
       arg_min(r.month, r.zori) AS low_month, min(r.zori) AS low_rent
FROM rent_county_monthly r JOIN dim_county c USING (county_fips)
GROUP BY ALL
ORDER BY peak_rent DESC
LIMIT 20`,
  },
  {
    id: 'distance', title: 'Counties most like Montgomery County, MD', feature: 'Fixed-size arrays + array_distance',
    why: 'Each county has a FLOAT[6] feature vector. Similarity search is a join plus QUALIFY.',
    sql: `SELECT c.county_name || ', ' || c.state_abbr AS county,
       round(array_distance(a.features::FLOAT[6], b.features::FLOAT[6]), 3) AS distance
FROM county_features a
JOIN county_features b ON b.county_fips <> a.county_fips
JOIN dim_county c ON c.county_fips = b.county_fips
WHERE a.county_fips = '24031'
QUALIFY row_number() OVER (ORDER BY distance) <= 8
ORDER BY distance`,
  },
  {
    id: 'pruning', title: 'Read one state of ZIP data', feature: 'Hive partition pruning',
    why: 'rent_zip_monthly is split into one file per state. Filter on state_abbr and open the inspector: only that file is fetched.',
    sql: `SELECT count(*) AS rows, count(DISTINCT zip) AS zips, round(avg(zori)) AS avg_rent
FROM rent_zip_monthly
WHERE state_abbr = 'MD'`,
  },
  {
    id: 'projection', title: 'One column vs every column', feature: 'Projection pushdown over HTTP',
    why: 'Parquet is columnar: this reads one column chunk. Change max(month) to * and compare the bytes fetched.',
    sql: `SELECT max(month) AS latest_month FROM rent_county_monthly`,
  },
];
