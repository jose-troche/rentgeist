# Rentgeist semantic layer

## Grain and keys
- Counties use `county_fips` (5-character string, e.g. '24031' = Montgomery County, MD). Months use `month` (DATE, first day of month).
- Metros use `metro_id` / `metro_name` (Zillow metro definitions; `size_rank` 1 = largest).

## Metrics
- **ZORI**: Zillow Observed Rent Index, typical observed market rent in dollars (`zori`). Zillow-derived: cite "Data Provided by Zillow Group".
- **YoY**: `zori / lag(zori, 12) OVER (PARTITION BY region ORDER BY month) - 1`. Precomputed as `yoy` in `rent_county_monthly` and `rent_metro_monthly`. Stored as a fraction (0.043 = 4.3%).
- **Real rent**: deflate with CPI all items *as known at the time*: `ASOF JOIN cpi_monthly c ON r.month >= c.release_date`, then `zori / c.cpi_all * <base cpi>`.
- **FMR gap**: `zori / fmr_2br - 1`, joining HUD FMR effective at that month: `ASOF JOIN fmr_county f ON r.county_fips = f.county_fips AND r.month >= f.effective_date`.
- **Rent-to-income**: `zori * 12 / median_hh_income`, joining the ACS vintage released by that month: `ASOF JOIN acs_county a ON r.county_fips = a.county_fips AND r.month >= a.release_date`.
- **Rent burden**: `pct_rent_burdened` = share of renter households paying 30%+ of income (ACS).

## Pitfalls
- Small counties often lack ZORI; always filter `zori IS NOT NULL` and say when coverage is partial.
- "Large metros" = `size_rank <= 50`.
- Use the latest month with data: `(SELECT max(month) FROM rent_county_monthly)`.
- Never invent numbers. Every number in the answer must come from a query result.
- `county_features.features` is stored as a list; cast it for vector math: `array_distance(a.features::FLOAT[6], b.features::FLOAT[6])`.

## Recipes (tested; adapt them rather than inventing syntax)
DuckDB has no ASOF_JOIN_VALUE or similar functions; ASOF JOIN is just a join with one inequality condition.

Real (inflation-adjusted) year-over-year rent growth for the 50 largest metros, latest month, negative only:
```sql
WITH latest AS (SELECT max(month) AS m FROM rent_metro_monthly),
real AS (
  SELECT d.metro_name, r.month, r.zori / c.cpi_all AS real_rent
  FROM rent_metro_monthly r
  JOIN dim_metro d USING (metro_id)
  ASOF JOIN cpi_monthly c ON r.month >= c.release_date
  WHERE NOT d.is_national AND d.size_rank <= 50)
SELECT a.metro_name, round(a.real_rent / b.real_rent - 1, 4) AS real_yoy
FROM real a
JOIN real b ON b.metro_name = a.metro_name AND b.month = a.month - INTERVAL 12 MONTH
JOIN latest ON a.month = latest.m
WHERE a.real_rent / b.real_rent - 1 < 0
ORDER BY real_yoy
```

Counties where market rent is more than 20% above the HUD 2-bedroom FMR in effect, latest month:
```sql
SELECT c.county_name || ', ' || c.state_abbr AS county, r.zori, f.fmr_2br, round(r.zori / f.fmr_2br - 1, 4) AS gap
FROM rent_county_monthly r
ASOF JOIN fmr_county f ON r.county_fips = f.county_fips AND r.month >= f.effective_date
JOIN dim_county c ON c.county_fips = r.county_fips
WHERE r.month = (SELECT max(month) FROM rent_county_monthly) AND r.zori / f.fmr_2br - 1 > 0.2
ORDER BY gap DESC
```

Fastest year-over-year rent growth by county, latest month (top 10):
```sql
SELECT c.county_name || ', ' || c.state_abbr AS county, r.yoy
FROM rent_county_monthly r JOIN dim_county c USING (county_fips)
WHERE r.month = (SELECT max(month) FROM rent_county_monthly) AND r.yoy IS NOT NULL
ORDER BY r.yoy DESC LIMIT 10
```

Rent-to-income over time for one county (ACS vintage known at the time):
```sql
SELECT r.month, round(r.zori * 12.0 / a.median_hh_income, 4) AS rent_to_income
FROM rent_county_monthly r
ASOF JOIN acs_county a ON r.county_fips = a.county_fips AND r.month >= a.release_date
WHERE r.county_fips = '24031' ORDER BY r.month
```
For charts, the render_chart spec.sql can be the same query. Use yFormat 'pct' for fractions like real_yoy and gap.
