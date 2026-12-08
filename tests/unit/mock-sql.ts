// SQL embedded in the mock LLM scripts (worker/mock.ts) must also run.
export const CHARTS_FOR_MOCK = [
  `SELECT max(month) AS latest FROM rent_county_monthly`,
  `SELECT c.county_name || ', ' || c.state_abbr AS county, r.yoy
FROM rent_county_monthly r JOIN dim_county c USING (county_fips)
WHERE r.month = (SELECT max(month) FROM rent_county_monthly) AND r.yoy IS NOT NULL
ORDER BY r.yoy DESC LIMIT 10`,
  `SELECT county_fips, zori FROM rent_county_monthly WHERE zori IS NOT NULL LIMIT 5`,
  `SELECT county_fips, month, zori FROM rent_county_monthly WHERE zori IS NOT NULL ORDER BY month DESC, county_fips LIMIT 10`,
];
