export type Source = 'zillow' | 'hud' | 'census' | 'bls' | 'derived';

export interface CatalogColumn { name: string; type: string; description: string }
export interface CatalogTable {
  name: string;
  description: string;
  source: Source;
  citation: string;
  columns: CatalogColumn[];
  rowCount: number;
}
export interface Catalog { snapshot: string; tables: CatalogTable[] }

export interface Manifest {
  snapshot: string;
  createdAt: string;
  /** true when built from synthetic fixtures (tests / local dev) */
  fixture?: boolean;
  zillowEnabled: boolean;
  engine: { duckdb: string; pipeline?: string };
  /** object key -> size in bytes (for the bytes-read meter) */
  sizes: Record<string, number>;
  /** table name -> list of object keys (relative to /data/) */
  tables: Record<string, string[]>;
  files: { catalog: string; pulse: string };
  history: string[];
}

export const CITATIONS: Record<Source, string> = {
  zillow: 'Rent index: Zillow Observed Rent Index (ZORI). Data Provided by Zillow Group.',
  hud: 'Fair Market Rents: U.S. Department of Housing and Urban Development (HUD).',
  census: 'Demographics: U.S. Census Bureau, American Community Survey 5-year estimates.',
  bls: 'Inflation: U.S. Bureau of Labor Statistics, CPI-U.',
  derived: 'Rentgeist calculations.',
};
export const ZILLOW_ATTRIBUTION = 'Data Provided by Zillow Group';
export const INDEPENDENCE_DISCLAIMER =
  'Rentgeist is an independent, non-commercial educational project. It is not affiliated with, sponsored by or endorsed by Zillow Group.';
