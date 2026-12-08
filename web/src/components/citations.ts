import { CITATIONS, type Catalog } from '../../../shared/catalog';
import { referencedTables } from '../db/query';

/** ZC1/FR-X5: the source line is derived from the tables a chart's SQL touches, so citations can't be left out. */
export function sourceLine(sql: string, catalog: Catalog | null): { text: string; zillow: boolean } {
  const tables = referencedTables(sql);
  const sources = new Set(tables.map(t => catalog?.tables.find(c => c.name === t)?.source).filter(Boolean) as Array<keyof typeof CITATIONS>);
  // Fallback views (Zillow off) are built from ACS.
  const order: Array<keyof typeof CITATIONS> = ['zillow', 'hud', 'census', 'bls', 'derived'];
  const list = order.filter(s => sources.has(s));
  if (!list.length) list.push('derived');
  return { text: list.map(s => CITATIONS[s]).join(' '), zillow: sources.has('zillow') };
}
