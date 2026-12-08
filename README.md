# Rentgeist

**Rentgeist is a browser-based analytics app for the U.S. rental market. DuckDB-WASM queries Zillow, HUD, Census and BLS data on Cloudflare's free tier, and an AI analyst writes the SQL.**

There is no database server and no compute bill. DuckDB runs in your browser and reads Parquet files with HTTP range requests, fetching only the bytes each query needs. The files live in Workers KV, stored in 1 MiB chunks so the Worker can answer byte ranges, which keeps everything on the free plan with no card on file.

- **Pulse:** KPIs, an animated metro rent race, nominal vs real rent (ASOF join on CPI release dates), a growth heat grid, and biggest movers (QUALIFY).
- **Map:** a county choropleth with a timeline (YoY, FMR gap, 3-year growth, rent-to-income).
- **Place pages:** rent history with peaks (arg_max), market rent vs HUD FMR, affordability, and ZIP breakdown (hive partition pruning).
- **Compare:** comp sets by `array_distance` over 6-dimensional feature vectors, plus radar, indexed lines and slope charts.
- **SQL Lab:** an editor with autocomplete, a 13-query showcase gallery, a bytes-read meter, chart suggestions, and CSV/Parquet export.
- **Ask Rentgeist:** Claude, or free Workers AI, writes DuckDB SQL; your browser runs it; the model fixes its own errors and answers with a chart and the SQL.

See [`REQUIREMENTS.md`](./REQUIREMENTS.md) and [`DEPLOYMENT.md`](./DEPLOYMENT.md).

## Architecture

```
Browser: React + ECharts + DuckDB-WASM (Web Worker)
   │  static assets (free, unlimited)         HEAD/Range GET /data/*, /engine/*         POST /api/chat (SSE, piped)
   ▼                                           ▼                                         ▼
Cloudflare Worker "rentgeist" ──────────► Workers KV rentgeist-data (1 MiB chunks)         QuotaCounter (Durable Object, SQLite) ─► Anthropic / Workers AI
                                           snapshots/<date>/*.parquet, manifest.json, engine/<ver>/*.wasm, engine/ext/…
GitHub Actions: CI (unit, Worker, Playwright) · deploy · monthly refresh (native DuckDB pipeline → KV)
```

Everything is self-hosted: the DuckDB-WASM engine (about 36 MB, over the 25 MiB static-asset limit) and its Parquet and JSON extensions are streamed from KV through the Worker, so there is no third-party host at runtime.

## Run locally

```bash
pnpm install
pnpm pipeline:fixture                 # synthetic fixture data (offline)
npx tsx scripts/fetch-extensions.ts   # DuckDB-WASM parquet/json extensions (needs internet)
pnpm seed:local                       # fixture data + engine -> local KV (Miniflare)
pnpm dev                              # http://localhost:5173
```

Tests:

```bash
pnpm test          # pipeline, SQL (every page and gallery query in native DuckDB), formatting
pnpm test:worker   # Worker: range proxy, Zillow guard, sessions, chat, quota DO
pnpm test:e2e      # Playwright (builds with CLOUDFLARE_ENV=e2e: mock LLM, local KV)
```

## Deploy (Cloudflare free tier)

Add these repository secrets, then push to `main` or run the **deploy** workflow:

| Secret | Required | Purpose |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | yes | "Edit Cloudflare Workers" template (includes Workers KV). No R2 and no card needed |
| `CLOUDFLARE_ACCOUNT_ID` | yes | Your account ID |
| `CENSUS_API_KEY` | yes | Free from api.census.gov (the API rejects keyless requests) |
| `HUD_API_TOKEN` | recommended | Free from huduser.gov. Without it, Fair Market Rent charts are empty |
| `ANTHROPIC_API_KEY` | optional | Claude powers Ask. Without it, Workers AI (free) is used |
| `BLS_API_KEY`, `TURNSTILE_SECRET` | optional | Higher BLS limits; Turnstile bot check for Ask (also set repo variable `TURNSTILE_SITE_KEY`) |

The deploy workflow creates the KV namespace, deploys the Worker, generates the session signing key, uploads the engine and extensions, publishes the first real-data snapshot if none exists, and runs a smoke test against the live URL. **refresh-data** publishes a new snapshot monthly.

## Data and attribution

Rent index: Zillow Observed Rent Index (ZORI). **Data Provided by Zillow Group.** Also: HUD Fair Market Rents, U.S. Census Bureau ACS 5-year estimates, and BLS CPI-U. County boundaries come from [us-atlas](https://github.com/topojson/us-atlas).

Rentgeist is an independent, non-commercial educational project. It is not affiliated with, sponsored by or endorsed by Zillow Group. It shows analysis of Zillow data, not the data itself: Zillow-derived files are served only to the app, exports are capped, and nothing from Zillow is committed to this repository (test fixtures are synthetic). See REQUIREMENTS §3.4. This is not financial or real-estate advice.

## License

MIT for the code. Data remains subject to each source's terms.
