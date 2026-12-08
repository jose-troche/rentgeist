import { useApp } from '../state/app';
import { CITATIONS, INDEPENDENCE_DISCLAIMER } from '../../../shared/catalog';
import { fmtBytes } from '../charts/format';

export function About() {
  const { manifest, catalog, engine, zillowOn } = useApp();
  const totalBytes = Object.values(manifest?.sizes ?? {}).reduce((a, b) => a + b, 0);
  return (
    <div className="flex flex-col gap-5 max-w-3xl">
      <header>
        <h1 className="text-2xl font-semibold m-0">About Rentgeist</h1>
        <p className="ink-2 m-0 mt-1">An analytics app for the U.S. rental market with no database server and no cloud compute bill.</p>
      </header>

      <section className="card p-5 flex flex-col gap-2">
        <h2 className="text-lg font-semibold m-0">How it works</h2>
        <ol className="m-0 pl-5 flex flex-col gap-1 text-sm">
          <li>A monthly pipeline builds Parquet files with native DuckDB and publishes them to Cloudflare Workers KV as an immutable snapshot.</li>
          <li>Your browser runs DuckDB compiled to WebAssembly. Each table is a view over Parquet URLs, and nothing is downloaded up front.</li>
          <li>Every query fetches only the byte ranges it needs. Open <em>Show SQL</em> on any chart to see bytes fetched vs file size.</li>
          <li>Ask Rentgeist sends your question to an LLM, which writes SQL. Your browser runs it, and the model reads the results and fixes its own errors.</li>
        </ol>
        <p className="text-sm ink-2 m-0">
          Engine: {engine.state === 'ready' ? `DuckDB ${engine.version} (WebAssembly)` : engine.state}. Snapshot: {manifest?.snapshot ?? '—'}
          {manifest?.fixture ? ' (synthetic test data)' : ''} · {catalog?.tables.length ?? 0} tables · {fmtBytes(totalBytes)} total.
        </p>
        {manifest?.history && manifest.history.length > 1 && (
          <p className="text-sm ink-2 m-0">Previous snapshots kept: {manifest.history.slice(1).join(', ')}.</p>
        )}
      </section>

      <section className="card p-5 flex flex-col gap-2" data-testid="sources">
        <h2 className="text-lg font-semibold m-0">Data sources</h2>
        <ul className="m-0 pl-5 text-sm flex flex-col gap-1">
          {zillowOn && <li>{CITATIONS.zillow} Rent index data is shown as analysis and charts. For the source data itself, see Zillow Research (zillow.com/research/data).</li>}
          <li>{CITATIONS.hud}</li>
          <li>{CITATIONS.census}</li>
          <li>{CITATIONS.bls}</li>
          <li>County boundaries: us-atlas (derived from U.S. Census Bureau cartographic boundaries).</li>
        </ul>
        {!zillowOn && <p className="text-sm ink-2 m-0">The Zillow rent index is turned off. Rent views use Census ACS median gross rent (annual).</p>}
      </section>

      <section className="card p-5 flex flex-col gap-2 text-sm" data-testid="disclaimers">
        <h2 className="text-lg font-semibold m-0">Disclaimers</h2>
        <p className="m-0">{INDEPENDENCE_DISCLAIMER}</p>
        <p className="m-0">Third-party data is provided as is and may contain errors. Rentgeist is not financial, investment or real-estate advice, and is not a tool for setting or comparing rent prices.</p>
        <p className="m-0">Exports of Zillow-derived results are limited to 1,000 rows of query output and always include the citation.</p>
      </section>
    </div>
  );
}
