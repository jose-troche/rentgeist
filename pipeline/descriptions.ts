import type { Source } from '../shared/catalog';

export const TABLES: Record<string, { source: Source; description: string; columns: Record<string, string> }> = {
  dim_county: { source: 'census', description: 'One row per county: names and state.', columns: {
    county_fips: '5-character county FIPS code (key)', county_name: 'County name', state_abbr: 'USPS state code', state_name: 'State name' } },
  acs_county: { source: 'census', description: 'ACS 5-year county estimates by vintage. Join as-known-at with ASOF on release_date.', columns: {
    county_fips: 'County FIPS', acs_year: 'ACS 5-year vintage (end year)', release_date: 'Approximate public release date of the vintage',
    median_gross_rent: 'Median gross rent, dollars', total_hh: 'Occupied housing units', renter_hh: 'Renter-occupied housing units',
    median_hh_income: 'Median household income, dollars', pct_rent_burdened: 'Share of renter households paying 30%+ of income (fraction)' } },
  fmr_county: { source: 'hud', description: 'HUD Fair Market Rents by county and fiscal year. Effective Oct 1 of the prior calendar year.', columns: {
    county_fips: 'County FIPS', fiscal_year: 'HUD fiscal year', effective_date: 'Date the FMR takes effect',
    fmr_0br: 'FMR, efficiency', fmr_1br: 'FMR, 1 bedroom', fmr_2br: 'FMR, 2 bedrooms', fmr_3br: 'FMR, 3 bedrooms', fmr_4br: 'FMR, 4 bedrooms' } },
  cpi_monthly: { source: 'bls', description: 'CPI-U (not seasonally adjusted), U.S. city average, with approximate release dates for as-known-at joins.', columns: {
    ref_month: 'Reference month (first day)', release_date: 'Approximate BLS release date', cpi_all: 'CPI-U all items (1982-84=100)', cpi_rent: 'CPI-U rent of primary residence', imputed: 'True for months BLS did not publish (filled by interpolation)' } },
  rent_county_monthly: { source: 'zillow', description: 'Typical observed market rent by county and month (ZORI), with year-over-year change.', columns: {
    county_fips: 'County FIPS', month: 'Month (first day)', zori: 'Observed rent index, dollars (rounded)', yoy: 'Year-over-year change (fraction)' } },
  rent_metro_monthly: { source: 'zillow', description: 'ZORI by metro and month. metro_id 102001 is the United States.', columns: {
    metro_id: 'Metro id (see dim_metro)', month: 'Month (first day)', zori: 'Observed rent index, dollars (rounded)', yoy: 'Year-over-year change (fraction)' } },
  dim_metro: { source: 'zillow', description: 'Metro areas as defined in the rent index. size_rank 1 = largest.', columns: {
    metro_id: 'Metro id (key)', metro_name: 'Metro name', size_rank: 'Population rank (0 = national)', is_national: 'True for the United States row' } },
  county_metro: { source: 'zillow', description: 'County to metro membership.', columns: { county_fips: 'County FIPS', metro_id: 'Metro id' } },
  rent_zip_monthly: { source: 'zillow', description: 'ZORI by ZIP code and month. Hive-partitioned by state_abbr: filter on state_abbr to prune files.', columns: {
    zip: 'ZIP code', county_fips: 'County FIPS (may be NULL)', month: 'Month (first day)', zori: 'Observed rent index, dollars (rounded)', state_abbr: 'USPS state code (partition key)' } },
  county_features: { source: 'zillow', description: 'Latest-month county metrics and a z-scored 6-value feature vector for comp sets (cast to FLOAT[6] for array_distance).', columns: {
    county_fips: 'County FIPS', month: 'Month', zori: 'Rent index, dollars', yoy: 'Year-over-year change', cagr3: '3-year compound annual growth',
    rent_to_income: 'Annual rent / median household income', renter_share: 'Renter share of households', pct_rent_burdened: 'Share of renters paying 30%+ of income',
    features: 'z-scored [log rent, yoy, cagr3, rent_to_income, renter_share, rent burden]' } },
};
