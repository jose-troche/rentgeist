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
