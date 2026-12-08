# Rentgeist — Requirements

> **Rentgeist:** a browser-based analytics app for the U.S. rental market. DuckDB-WASM queries Zillow, HUD, Census and BLS data on Cloudflare's free tier, and an AI analyst writes the SQL.

| | |
|---|---|
| Status | Draft v1.2 — 2026-12-07 (§3.4 Zillow data-use compliance; ZC12 optional) |
| Owner | Jose Troche |
| Companion | [`DEPLOYMENT.md`](./DEPLOYMENT.md): architecture, free-tier budget, configuration, CI/CD, runbook |
| Stack | TypeScript end to end · React + Vite · DuckDB-WASM · Apache ECharts · Cloudflare Workers (static assets + API) · R2 · Durable Objects · Turnstile · Playwright |

---

## 1. Vision

Rentgeist shows that a serious analytics product can run with **no database server and no cloud compute bill**. The query engine is DuckDB, running in the visitor's browser. It reads columnar Parquet files straight from object storage with HTTP range requests and fetches only the bytes each query needs.

The app is built in three layers:

1. **Explorer (base):** a rich, chart-first app for the U.S. rental market: a national pulse, a county map, place pages, comp sets and a SQL lab.
2. **Rent data (content):** a curated lakehouse that joins Zillow rent indices with HUD Fair Market Rents, Census ACS demographics and BLS CPI. It is built to show off DuckDB features that are hard to do elsewhere, such as ASOF joins, PIVOT/UNPIVOT, QUALIFY and window functions.
3. **Ask Rentgeist (chat):** an agentic analyst. You ask a question, Claude writes the SQL, your browser runs it, and Claude reads the result, fixes its own errors and answers with a chart and the SQL it used.

### 1.1 Goals
- **G1:** Everything runs on the Cloudflare free tier ($0/month). The only optional cost is LLM API usage, and it has a hard daily cap.
- **G2:** Every DuckDB capability the app relies on is visible to the user, through the query gallery, a "Show SQL" control on every chart, and a meter showing bytes read versus file size.
- **G3:** Charts are good enough to share as screenshots: a coherent visual system and smooth interaction, in both light and dark themes.
- **G4:** Every user-facing feature has at least one Playwright test. The data pipeline has data-quality tests.
- **G5:** The repo is clean and public enough to serve as a portfolio piece and a reference architecture.

### 1.2 Non-goals
- No user accounts, saved workspaces or server-side persistence of user queries (v1).
- No sub-county modeling or property-level data, and no proprietary datasets.
- Rentgeist is not a pricing or underwriting tool, and the UI must say so.
- No commercial use: no ads, no paid features, and no use for employer business (§3.4, ZC9).
- No republishing of Zillow datasets. Rentgeist shows analysis of Zillow data, not the data itself (§3.4, ZC5).
- No native or server-side DuckDB in production. Server-side DuckDB is out of scope on the free tier.

---

## 2. Users and key scenarios

| Persona | Scenario |
|---|---|
| **Curious renter / journalist** | "Where are rents rising fastest right now?" Opens the Pulse dashboard and scrubs the map timeline. |
| **Housing analyst** | "How far is the market rent from HUD's FMR for Montgomery County, MD?" Opens a place page and sees the FMR-gap chart. |
| **Exec / non-technical stakeholder** | Asks in plain English: "Which large metros have rents falling in real terms?" Gets a chart and a two-sentence answer with the SQL behind it. |
| **Engineer evaluating DuckDB** | Opens the SQL Lab, runs the showcase queries and watches the bytes-read meter show projection and filter pushdown over HTTP. |

---

## 3. Data scope

### 3.1 Sources

| Source | Series | Grain | Refresh | License / notes |
|---|---|---|---|---|
| Zillow Research | ZORI (Observed Rent Index, all homes + multifamily, smoothed) | County, Metro, ZIP × month | Monthly (Zillow updates on the 16th) | Zillow says the data is free for public use by consumers, media, analysts, academics and policymakers, under its Terms of Use, with clear attribution. **Use is governed by §3.4.** |
| HUD USER | Fair Market Rents (0–4 BR) | FMR area / county × fiscal year | Annual (effective Oct 1) | Public domain. API token or yearly file download. |
| U.S. Census ACS 5-year | B25064 median gross rent, B25003 tenure (renter households), B19013 median household income, B25070 rent burden | County × year | Annual (December) | Public domain. Free API key. |
| BLS CPI-U | CUUR0000SA0 (all items), CUUR0000SEHA (rent of primary residence) | National × month | Monthly | Public domain. Free API key. |
| BLS release calendar | CPI release date per reference month | Month | Annual | Kept in the repo as `pipeline/seeds/cpi_release_calendar.csv`. Needed for "as-known-at" ASOF joins. |
| Census delineation + cartographic boundaries | County→CBSA crosswalk, county polygons (1:20m) | County | Rarely | Public domain. |

### 3.2 Data model (published as Parquet)

All tables use **county FIPS (`county_fips`, 5-char)** as the backbone key and `month` (DATE, first of month) as the time key.

| Table | Columns (abridged) | Notes |
|---|---|---|
| `dim_county` | county_fips, county_name, state_abbr, cbsa_code, cbsa_name, lat, lon, land_area_sqmi | Built from Census crosswalks. |
| `dim_metro` | cbsa_code, cbsa_name, zillow_region_id, size_rank | Matches Zillow metro names to CBSA codes; manual overrides go in `seeds/metro_overrides.csv`. |
| `rent_county_monthly` | county_fips, month, zori, zori_mf | Long format (UNPIVOTed from Zillow's wide CSV). Sorted by (county_fips, month). |
| `rent_metro_monthly` | cbsa_code, month, zori | Same as above, by metro. |
| `rent_zip_monthly` | zip, county_fips, month, zori | The largest table. Partitioned by `state_abbr`. |
| `fmr_county` | county_fips, fiscal_year, effective_date, fmr_0br … fmr_4br | `effective_date` = Oct 1 of FY−1. |
| `acs_county` | county_fips, acs_year, release_date, median_gross_rent, renter_hh, median_hh_income, pct_rent_burdened | |
| `cpi_monthly` | ref_month, release_date, cpi_all, cpi_rent | `release_date` comes from the release calendar. |
| `county_features` | county_fips, month, features FLOAT[6] | Normalized feature vector (rent level, YoY, 3-yr CAGR, rent-to-income, renter share, density), used for comp sets. |
| `pulse.json` | — | A tiny (≤100 KB) precomputed JSON used for instant first paint before DuckDB loads. |

### 3.3 Data rules
- **DR1:** The pipeline publishes each refresh as an immutable snapshot under `snapshots/YYYY-MM-DD/`. A small `manifest.json` points to the current snapshot and lists every file URL, including partitions, because globbing doesn't work over plain HTTPS.
- **DR2:** Parquet is written with ZSTD compression, sorted by the primary access key, with row groups of about 100k rows so zone maps can prune row groups.
- **DR3:** Engine parity. The pipeline's native DuckDB must be the **same minor version as the DuckDB inside the pinned `@duckdb/duckdb-wasm` build**. The browser build trails native DuckDB: duckdb-wasm is currently on the 1.5 line while native is at 2.0, and 2.0's new storage format can't be read by older versions. CI checks this (see TR7).
- **DR4:** Every published table has a data-quality suite: row counts within ±10% of the previous snapshot, no duplicate keys, ≥95% of counties have a ZORI value in the latest month, CPI has no gaps, and FIPS codes are valid.
- **DR5:** Attribution for each source is shown in the footer and on `/about`. Zillow attribution has stricter, per-page rules (§3.4).
- **DR6:** All Zillow-derived objects are published under a dedicated `zillow/` prefix inside each snapshot (for example, `snapshots/2026-12-18/zillow/rent_county_monthly.parquet`). This applies to `rent_*_monthly`, `county_features` and the Zillow figures in `pulse.json`. The serving guard and the kill switch in §3.4 work by path, so the prefix is mandatory.

### 3.4 Zillow data-use compliance

Rentgeist is a **personal, non-commercial, educational** project that shows DuckDB analytics on real data. The Zillow-related design below is meant to fit Zillow's published terms as closely as possible.

**What the terms say** (reviewed 2026-12-07; Zillow Terms of Use dated October 28, 2025):

| Source | Provision | Effect on Rentgeist |
|---|---|---|
| Zillow Group public-data page | The data is "free for public use by consumers, media, analysts, academics and policymakers, consistent with our published Terms of Use." "Proper and clear attribution of all data to Zillow is required." | Rentgeist's use is analysis and education by an independent analyst, so it fits the stated audience. Attribution is mandatory everywhere. |
| ToU §4(C), Aggregate Data | Aggregate-level data may be used for non-personal uses such as real estate market analysis, and **derivative works such as graphs may be displayed and distributed**. Every page that displays the data must cite Zillow as the source, including the phrase **"Data Provided by Zillow Group"**. The citation may not include Zillow logos without written approval or imply any relationship beyond being the data's source. | This is the closest provision. Rentgeist's charts, maps and computed metrics are derivative analysis. The citation rules below are copied from this clause. |
| ToU §5, prohibited uses | Bars reproducing or distributing Services content except as permitted, automated scraping, and using the Services to build competing products. | No scraping, no bulk redistribution of Zillow series, and no listing, valuation or pricing features. |
| ToU §15–16 | The data is provided as is, with no warranty of accuracy. | Shown as a disclaimer. |

> **Interpretation note:** The Terms of Use don't name ZORI or the Research CSVs specifically. §4(C) covers "aggregate level data" on Zillow's Local-Info Pages. Rentgeist treats the Research downloads under the public-data statement and follows the stricter §4(C) rules as its standard. This is a good-faith reading, not legal advice. The terms require no permission or notice for this use; ZC12 describes an optional courtesy contact.

**Requirements**

- **ZC1, attribution on every page:** Any route, chart card, map, chat answer, tooltip-bearing view or exported image that shows Zillow-derived values must display the text **"Data Provided by Zillow Group"** next to the content, not only in the footer. The source line reads: *"Rent index: Zillow Observed Rent Index (ZORI). Data Provided by Zillow Group."*
- **ZC2, no logos and no implied relationship:** No Zillow logo, wordmark styling, colors or "Powered by Zillow" language anywhere. "Zillow" appears only in citations and on `/about`. The repo name, app name, domain, social preview images and meta tags contain no Zillow trademarks.
- **ZC3, independence disclaimer:** The footer on every page and `/about` say: *"Rentgeist is an independent, non-commercial educational project. It is not affiliated with, sponsored by or endorsed by Zillow Group."*
- **ZC4, accuracy disclaimer:** `/about` and the Ask panel say that third-party data is provided as is, may contain errors, and that Rentgeist is **not financial, investment or real-estate advice**.
- **ZC5, analysis, not redistribution:**
  - Zillow-derived tables contain only the fields the app's analysis needs (region keys, month, ZORI value rounded to whole dollars, and computed metrics). They are not a mirror of Zillow's CSV layout.
  - The UI never offers a full-table download of Zillow-derived data, and the README and `/about` send people who want the data to Zillow Research.
  - **FR-S6 exports:** results that include Zillow-derived columns are limited to **1,000 rows** of query output (derived analysis), and each export starts with the ZC1 citation as a header row (CSV) or key-value metadata (Parquet). Queries on non-Zillow tables have no such limit.
- **ZC6, same-origin serving:** The Worker serves objects under `*/zillow/*` only to the Rentgeist app. Requests whose `Sec-Fetch-Site` header is not `same-origin` get 403, so other websites and online shells can't use Rentgeist as a Zillow data mirror. Responses carry `X-Robots-Tag: noindex`. This is friction, not a security boundary, but it shows the data isn't being republished.
- **ZC7, no scraping:** The pipeline downloads **only the official CSV files listed on zillow.com/research/data**, from a pinned list of URLs, **once a month**, with an identifying `User-Agent` (`Rentgeist-pipeline (+https://github.com/jose-troche/rentgeist)`). It never crawls Zillow web pages. If a URL changes, the job fails and the URL list is updated by hand. A `--zillow-from <dir>` flag allows a manual download instead.
- **ZC8, nothing from Zillow in the public repo:** Raw downloads (`pipeline/.cache/`) and generated data are git-ignored. **Test fixtures use synthetic, clearly labeled ZORI-shaped values** (`zori_synthetic`) and never real Zillow numbers. Golden test outputs are generated from those synthetic fixtures. Zillow-derived Parquet lives only in R2.
- **ZC9, non-commercial:** No ads, paid tiers, sponsorships tied to the data, lead capture or data sales. **Rentgeist must not be deployed or used for employer business purposes** (for example, rent comps for a property company) without a separate agreement with Zillow. Within Vivmark, present it only as a technology demo of DuckDB and agentic analytics, not as a rent-analysis tool.
- **ZC10, not a competing product:** No property-level data, listings, valuations, rent estimates for individual units, Zillow forecasts (ZORF) or Zestimates. Rentgeist doesn't present itself as a tool for setting or comparing rent prices.
- **ZC11, kill switch:** A `ZILLOW_ENABLED` flag (Worker var + manifest field). When it is `false`, the Worker returns `410 Gone` for `*/zillow/*`, the app hides Zillow layers, and rent charts switch to the **HUD FMR + ACS median gross rent fallback** (annual, public domain). The fallback must keep every route working (tested).
- **ZC12, optional contact (not a launch gate):** Zillow's terms require no permission or notice for non-commercial, attributed use, so the app can launch publicly without contacting Zillow. Contact Zillow Research only if (a) Zillow reaches out, or (b) the use expands beyond §3.4 (for example, any commercial or employer use, or bulk data access). Record any correspondence in `docs/zillow-correspondence.md`. If Zillow objects at any point, turn on ZC11.
- **ZC13, AI answers:** The agent's system prompt tells it to cite Zillow per ZC1 whenever an answer uses Zillow-derived tables, and the UI adds the citation to the answer card automatically, whatever the model writes. `run_sql` results sent to the LLM stay capped at 50 rows, so the agent can't be used to dump tables.

---

## 4. Functional requirements

IDs are stable and referenced by tests (`@FR-xx` tags in Playwright titles).

### 4.1 App shell and engine (FR-A)
- **FR-A1:** The app is a single-page React app served as Cloudflare Worker static assets. Routes: `/` Pulse, `/map`, `/place/:fips`, `/compare`, `/lab`, `/ask`, `/about`.
- **FR-A2:** DuckDB-WASM boots in a Web Worker after first paint. A status pill shows *Loading engine → Ready (DuckDB vX.Y)*. Until the engine is ready, charts render from `pulse.json`.
- **FR-A3:** On boot, the app fetches `/data/manifest.json` and creates a DuckDB **VIEW** for each table that points at the snapshot's Parquet URLs (`read_parquet([...])`). Nothing is downloaded up front.
- **FR-A4:** Global filters (date range, geography, all-homes vs multifamily) live in the URL query string, so any view can be shared by link.
- **FR-A5:** There is a light/dark theme toggle that follows the system preference by default. Charts re-theme without re-querying.
- **FR-A6:** A query inspector drawer, available from every chart, shows the SQL, execution time, rows returned and **bytes fetched versus total file size**.
- **FR-A7:** Errors (CORS, network, engine) appear as friendly inline states with a retry button. The app never shows a blank page.

### 4.2 Pulse dashboard `/` (FR-P)
- **FR-P1:** KPI row with national ZORI, YoY %, real (CPI-adjusted) YoY %, share of counties with falling rent, and median gap to FMR 2BR. Each KPI has a 24-month sparkline.
- **FR-P2:** **Metro race:** an animated bar-chart race of the 15 large metros (size_rank ≤ 50) with the highest YoY rent growth, month by month, with play/pause and a scrubber.
- **FR-P3:** **Heat grid:** a metro × month matrix of YoY growth with a diverging palette, sortable by latest value, peak or volatility.
- **FR-P4:** **Nominal vs real:** a national ZORI line next to a CPI-deflated ZORI line, using *as-known-at* CPI (ASOF join on release date). There is a toggle for "revised" vs "as-known".
- **FR-P5:** "Biggest movers" table: top and bottom 10 counties by 3-month annualized change, computed with QUALIFY.

### 4.3 Map `/map` (FR-M)
- **FR-M1:** County choropleth (TopoJSON, about 3.1k polygons) colored by a selectable metric: YoY, 3-yr CAGR, rent-to-income or FMR gap.
- **FR-M2:** Timeline scrubber with play, which animates monthly frames from a single query that returns all months for the chosen metric.
- **FR-M3:** Hovering shows a tooltip with the county name, metric and a mini sparkline. Clicking goes to `/place/:fips`.
- **FR-M4:** A legend with a quantile or continuous scale. A "Zoom to metro" select.

### 4.4 Place page `/place/:fips` (FR-L)
- **FR-L1:** Header with county, metro, state and the latest ZORI with YoY.
- **FR-L2:** Rent history chart (all-homes and multifamily) with a 3-month rolling average band.
- **FR-L3:** **FMR gap** dumbbell chart: market rent vs HUD FMR 2BR by fiscal year (ASOF join on effective_date).
- **FR-L4:** **Affordability:** rent-to-income over time, joining the ACS year as known at each month (ASOF).
- **FR-L5:** ZIP breakdown: a ranked bar chart of the ZIPs in the county (latest month), loaded from the partitioned `rent_zip_monthly`. The bytes meter should show that only one state's partition was fetched.
- **FR-L6:** Peak and trough callouts computed with `arg_max` / `arg_min`.

### 4.5 Compare `/compare` (FR-C)
- **FR-C1:** **Comp-set builder:** pick an anchor county and the app returns the 8 most similar counties by `array_distance` on `county_features`, ranked with QUALIFY.
- **FR-C2:** Radar chart of the normalized features for the anchor vs its comps.
- **FR-C3:** Indexed rent lines (anchor = 100 at the start date) for up to 6 places.
- **FR-C4:** Slope chart: pre-pandemic (Jan 2020) vs latest month for the selected places.
- **FR-C5:** Users can add or remove comps manually. The comp set is stored in the URL.

### 4.6 SQL Lab `/lab` (FR-S)
- **FR-S1:** CodeMirror 6 editor with DuckDB SQL highlighting, table and column autocomplete from `information_schema`, and ⌘/Ctrl+Enter to run.
- **FR-S2:** A virtualized results grid (handles 100k rows) with column stats from `SUMMARIZE` available on demand.
- **FR-S3:** A **one-click chart** from the result set: the app suggests a chart type from column types, and the user can override it.
- **FR-S4:** **Showcase gallery:** 10–12 curated queries, each with a title, the DuckDB feature it shows, an explanation of what's notable and a "Run" button. At minimum:

  | Feature | Example |
  |---|---|
  | ASOF JOIN (as-known-at) | `FROM rent_county_monthly r ASOF JOIN cpi_monthly c ON r.month >= c.release_date` |
  | ASOF JOIN with equality key | `ASOF JOIN fmr_county f ON r.county_fips = f.county_fips AND r.month >= f.effective_date` |
  | QUALIFY | `... QUALIFY rank() OVER (PARTITION BY month ORDER BY yoy DESC) <= 10` |
  | Window functions | `zori / lag(zori, 12) OVER w - 1 AS yoy`, `avg(zori) OVER (w ROWS 2 PRECEDING)` |
  | PIVOT | `PIVOT metro_yoy ON year(month) USING avg(yoy) GROUP BY cbsa_name` |
  | UNPIVOT + COLUMNS regex | `UNPIVOT raw ON COLUMNS('^\d{4}-\d{2}-\d{2}$') INTO NAME month VALUE zori` (on a small raw sample file) |
  | Friendly SQL | `GROUP BY ALL`, `SELECT * EXCLUDE (...)`, `SELECT COLUMNS('fmr_.*')`, `FROM tbl` without SELECT |
  | SUMMARIZE / DESCRIBE | `SUMMARIZE rent_county_monthly` |
  | arg_max / arg_min | `arg_max(month, zori)` for the peak month per county |
  | Array distance | `array_distance(a.features, b.features)` for comp sets |
  | Hive partition pruning | `WHERE state_abbr = 'MD'` on `rent_zip_monthly`; the bytes meter proves the pruning |
  | Projection pushdown | Same file, 1 column vs `*`: compare bytes fetched |

- **FR-S5:** Queries can be cancelled, with a default 15 s timeout.
- **FR-S6:** Results export to CSV or Parquet, generated in the browser by DuckDB with `COPY ... TO` into the virtual filesystem, then downloaded. Exports that include Zillow-derived columns follow ZC5: at most 1,000 rows, with the citation embedded. The app detects Zillow-derived columns with DuckDB's `json_serialize_sql` table references plus the catalog's `source` field.

### 4.7 Ask Rentgeist `/ask` + side drawer (FR-Q)
- **FR-Q1:** A chat panel, available as a full page and as a drawer on every route. Each route provides context to the agent (for example, the current place or the current filters).
- **FR-Q2:** **Agent loop (client-executed tools):**
  1. The browser sends the conversation to `POST /api/chat`.
  2. The Worker adds the system prompt (data catalog, semantic notes, SQL rules, few-shot examples) and the tool definitions, calls the LLM, and **streams the response through unparsed**.
  3. When the model calls a tool, **the browser runs it**: `run_sql` against local DuckDB, or `render_chart` with a typed spec. The result goes back as a `tool_result` on the next request.
  4. The loop runs at most **8 tool steps** per user turn.
- **FR-Q3:** Tools:
  - `run_sql({ sql, purpose })` returns `{ columns, rows (≤50), row_count, truncated, elapsed_ms, error? }`. The agent receives DuckDB's binder and parser errors verbatim so it can correct itself.
  - `describe_table({ name })` returns columns, types and a `SUMMARIZE` digest.
  - `render_chart({ spec: ChartSpec })` returns `{ ok | validation_error }`.
- **FR-Q4:** **ChartSpec** is a closed, zod-validated union: `line | bar | scatter | heatmap | choropleth | slope | dumbbell`. Each type has fields for the SQL, x, y, series and format. The model never sends raw ECharts options.
- **FR-Q5:** Every answer shows the final chart, a short narrative, a source line (ZC13) and a **"Show SQL / Open in Lab"** affordance. Intermediate tool steps are collapsible ("Ran 3 queries, fixed 1 error").
- **FR-Q6:** **SQL guard:** before execution, the browser checks the statement with DuckDB's own `json_serialize_sql()`, which serializes only SELECT statements, and rejects anything else or multiple statements. It wraps the query with `LIMIT 1001` and applies the FR-S5 timeout.
- **FR-Q7:** **Abuse and cost controls:** Turnstile verification starts a session, and the Worker issues an HMAC-signed session token (1 h). A Durable Object enforces per-session (30 LLM calls/h) and **global daily** (`DAILY_LLM_CALL_BUDGET`, default 300) caps. When the cap is hit, the UI shows "Ask is resting until 00:00 UTC". Nothing else stops working.
- **FR-Q8:** **Provider abstraction:** `CHAT_PROVIDER = anthropic | workers-ai | mock`. Anthropic is the default, with the model set by `CHAT_MODEL`. Workers AI is the zero-cost fallback (a model with function calling). `mock` replays scripted SSE fixtures for tests.
- **FR-Q9:** Five suggested starter questions, chosen to show off the agent, for example: "Which of the 50 largest metros have negative real rent growth?" and "Find counties where market rent is more than 20% above FMR."
- **FR-Q10:** The system prompt includes a **semantic layer**: definitions (YoY, real rent, FMR gap, rent burden), join recipes (which ASOF key to use) and pitfalls (ZORI coverage gaps in small counties). It is versioned in `shared/semantic.md`.

### 4.8 Data pipeline (FR-D)
- **FR-D1:** A TypeScript CLI (`pnpm pipeline`) using `@duckdb/node-api`, pinned per DR3. It fetches sources, transforms them **in SQL** and writes Parquet **directly to R2** with `COPY ... TO 'r2://…'` and a DuckDB R2 secret.
- **FR-D2:** The pipeline is idempotent and resumable. Raw downloads are cached in `pipeline/.cache/` (git-ignored) locally and with `actions/cache` in CI. The cache is private to the repo's Actions. It is never uploaded as an artifact and never committed. Zillow files are fetched per ZC7.
- **FR-D3:** `--fixture` mode builds a deterministic mini-dataset (60 counties, 4 metros, 36 months) from CSVs checked into the repo. Unit and e2e tests use it. Public-domain sources (HUD, ACS, CPI) may use real sample rows. **Zillow-shaped series are synthetic** (ZC8).
- **FR-D4:** Publishing is atomic: write the snapshot, run DR4 checks against it, and **only then** overwrite `manifest.json`. A failed check leaves production untouched.
- **FR-D5:** County geometry is simplified with topology preserved (mapshaper) to TopoJSON (≤1.5 MB) and published alongside the snapshot.
- **FR-D6:** The pipeline emits `pulse.json` (FR-A2) and `catalog.json` (table and column descriptions, used by the Lab autocomplete and the agent prompt). Each table in `catalog.json` has a `source` field (`zillow | hud | census | bls`) and the exact citation text. FR-X5, FR-S6 and ZC13 use it to attach citations automatically.

### 4.9 Versioning and time travel (FR-V), stretch for M4
- **FR-V1:** A snapshot picker in `/about` loads any previous snapshot from the manifest history ("What did we know in March?").
- **FR-V2 (spike):** Replace snapshot folders with a **read-only DuckLake** on R2: the pipeline writes the lake and the browser `ATTACH`es it read-only and uses `AT (VERSION => n)`. The DuckLake docs describe serving a public read-only DuckLake from R2 and show browser access from shell.duckdb.org, which is DuckDB-WASM. This ships only if the spike passes on the pinned WASM version. Otherwise FR-V1 stays.

---

## 5. Visualization requirements (FR-X)

- **FR-X1:** Apache ECharts (latest major) is the single chart library, imported modularly from `echarts/core` so only the needed charts and components ship.
- **FR-X2:** One **design-token theme** (`web/src/charts/theme.ts`) drives every chart: categorical palette (≤8 hues, color-blind safe), a **diverging palette for growth** (cool = falling, warm = rising, neutral midpoint at 0%), a sequential palette for levels, and typography and grid spacing. Light and dark variants pass WCAG AA contrast for text.
- **FR-X3:** Number formats are consistent: `$1,842`, `+4.3%`, `−0.8 pp`. Months are shown as `Nov 2026`.
- **FR-X4:** Motion is purposeful: 300–600 ms transitions on data change, and animations are disabled when `prefers-reduced-motion` is set or `?test=1` is in the URL.
- **FR-X5:** Every chart has a title, a one-line subtitle stating the insight, a source line and an overflow menu with *Show SQL · Download PNG · Download CSV · View as table*. The source line is generated from the catalog's `source` field for each table the chart's SQL touches, so Zillow citations (ZC1) can't be left out. **Downloaded PNGs include the source line in the image itself.**
- **FR-X6:** Accessibility: each chart has an `aria-label` summary and an accessible table alternative. Choropleth colors are paired with a value in the tooltip and table.
- **FR-X7:** Responsive down to 375 px. The map becomes a ranked list on narrow screens, with the map available as an option.

---

## 6. Non-functional requirements

| ID | Requirement | Target |
|---|---|---|
| NFR-1 | First contentful paint (Pulse from `pulse.json`), Fast 4G, mid-range laptop | ≤ 1.5 s |
| NFR-2 | Engine ready (DuckDB-WASM instantiated + views created), cold cache | ≤ 4 s; warm ≤ 1.5 s |
| NFR-3 | Typical dashboard query (county-level, one metric, all months) | p50 ≤ 400 ms, p95 ≤ 1.5 s after engine ready |
| NFR-4 | App JS (excluding the DuckDB WASM binary), gzip | ≤ 350 KB initial route |
| NFR-5 | Worker CPU per request (free tier: 10 ms) | `/data/*` and `/api/chat` p99 ≤ 5 ms CPU. The chat stream is **piped, not parsed**. |
| NFR-6 | Monthly Cloudflare cost | **$0**, within the free tier (see `DEPLOYMENT.md` §2) |
| NFR-7 | Browsers | Latest 2 versions of Chrome, Edge, Firefox and Safari; iOS Safari 17+ |
| NFR-8 | Accessibility | WCAG 2.2 AA; zero serious or critical axe violations |
| NFR-9 | Security | Strict CSP (self + jsDelivr + DuckDB extension host only). No secrets in the client. LLM key held only in Worker secrets. Dependencies pinned to exact versions with a lockfile. Note that **`@duckdb/duckdb-wasm` had compromised versions published to npm in a past supply-chain incident**, so pin and verify. |
| NFR-10 | Privacy | No cookies except the Turnstile and session token, no third-party analytics, and chat content is not logged beyond Worker error logs. |
| NFR-11 | Observability | Workers Logs enabled. Client errors are counted per day in the Quota DO (no payloads). |
| NFR-12 | Data-use compliance | All §3.4 requirements (ZC1–ZC13) met and covered by `compliance.spec` before any public release |

---

## 7. Testing requirements (TR)

- **TR1, unit (Vitest):** chart-spec builders, formatters, the SQL guard (accept and reject corpus), the URL-state codec and the ChartSpec zod schemas.
- **TR2, Worker (Vitest + `@cloudflare/vitest-pool-workers`):** `/data/*` range semantics (HEAD, 200, 206, suffix ranges, 404, path traversal), chat proxy (Turnstile failure, quota exhaustion, request size limits, pass-through streaming) and the Quota DO rollover at 00:00 UTC.
- **TR3, pipeline:** run in `--fixture` mode in CI and assert DR4 checks plus **golden results** for each showcase query (snapshot of first N rows).
- **TR4, end-to-end (Playwright):** projects `chromium`, `firefox`, `webkit` and `mobile` (Pixel 7) against `wrangler dev` with fixture data in local R2. Required specs:
  - `boot.spec`: the engine reaches Ready, the version pill matches the pinned version, and no console errors appear.
  - `pulse.spec`: KPIs render from `pulse.json` before the engine is ready, then update. The metro race plays and pauses.
  - `map.spec`: the choropleth renders, the scrubber changes the frame, and a click navigates to the place page.
  - `place.spec`: FMR-gap and affordability charts render. The ZIP chart's bytes meter shows **< 50% of total file size**, which asserts partition pruning.
  - `compare.spec`: the comp set returns 8 rows and the radar renders. The URL round-trips.
  - `lab.spec`: every gallery query runs without error. Cancel works. CSV export downloads.
  - `ask.spec`: with `CHAT_PROVIDER=mock`, scripted conversations cover (a) a one-shot answer with a chart, (b) **self-correction after a binder error**, (c) the guard rejecting `DROP VIEW`, (d) the quota-exhausted state and (e) the step-limit stop.
  - `a11y.spec`: `@axe-core/playwright` on every route in both themes.
  - `compliance.spec` (§3.4):
    - every route and chat answer that shows Zillow-derived data contains "Data Provided by Zillow Group" in view;
    - the footer disclaimer is on every route;
    - no image or SVG asset matches the Zillow logo list;
    - a downloaded PNG includes the source line (checked through a test-mode hook that records text drawn on the export canvas);
    - CSV export of a Zillow table is capped at 1,000 rows with the citation header;
    - `fetch` of `*/zillow/*` with a cross-site `Sec-Fetch-Site` gets 403;
    - with `ZILLOW_ENABLED=false`, every route renders with the HUD/ACS fallback and no Zillow citation.
  - `visual.spec`: `toHaveScreenshot` for 8 key charts on chromium only, with animations off and fixture data.
- **TR5:** Tests reference requirement IDs in their titles (for example, `@FR-L5 bytes meter proves partition pruning`). CI publishes the Playwright HTML report and traces as artifacts.
- **TR6:** Performance smoke test: a Playwright trace measures NFR-1/2/3 on chromium and the job fails on a regression of more than 25%.
- **TR7:** Engine-parity test: CI fails if the major.minor of `SELECT version()` in the pipeline differs from the browser's.

---

## 8. Milestones

| Milestone | Scope | Exit criteria |
|---|---|---|
| **M0: Skeleton** | Repo, Worker + static assets, DuckDB-WASM boot, `/data/*` proxy, fixture pipeline, CI with `boot.spec` | Deployed to `*.workers.dev`; CI green |
| **M1: Data + Pulse** | Real pipeline → R2, manifest/snapshots, DR4 checks, Pulse dashboard, theme | Monthly refresh workflow succeeds end to end; FR-P complete |
| **M2: Explore** | Map, Place, Compare, SQL Lab + gallery, bytes meter | All FR-M/L/C/S specs green on 4 browser projects |
| **M3: Ask** | Chat proxy, Quota DO, Turnstile, agent loop, ChartSpec, mock provider | `ask.spec` green; live demo answers 5 starter questions correctly |
| **M4: Polish & launch** | A11y, perf budgets, visual tests, FR-V1 (+ DuckLake spike), README with GIFs, LinkedIn write-up | NFR table met; `compliance.spec` green; public launch |

---

## 9. Risks and open questions

| ID | Risk / question | Mitigation |
|---|---|---|
| R1 | Zillow could read the Terms of Use more strictly than §3.4 does (for example, treating the browser-readable Parquet as redistribution) | Same-origin serving, minimal fields and no bulk export (ZC5–6), and the ZC11 kill switch with a fully tested HUD/ACS fallback. Respond promptly if Zillow makes contact (ZC12). |
| R7 | Rentgeist gets mixed up with Jose's employer use (a home-rental company) | ZC9. Keep the repo, domain and deployment personal. Use it at work only as a technology demo. |
| R2 | DuckDB-WASM trails native DuckDB (2.0 features like VARIANT and NEAREST joins aren't available in the browser yet) | Design for the 1.5 feature set; enforce DR3 / TR7. Upgrade when duckdb-wasm moves to 2.x. |
| R3 | Zillow metro names don't map cleanly to CBSA codes | County is the primary key; metro mapping via a crosswalk plus a manual overrides seed, with coverage reported in data checks. |
| R4 | Worker free-tier 10 ms CPU limit on the chat proxy | Pipe the upstream body through without parsing; keep request validation light; cap request size at 64 KB. |
| R5 | LLM cost | Global daily cap (FR-Q7), prompt caching on the system prompt, Workers AI fallback. |
| R6 | jsDelivr or extension-host outage breaks engine boot | Self-host bundles under `/duckdb/` when under the static-asset size limit (feature flag); `pulse.json` keeps the home page useful. |
| Q1 | Custom domain available, or `workers.dev` for v1? | Default: `rentgeist.<subdomain>.workers.dev`. The custom domain becomes the scale-up path (`DEPLOYMENT.md` §8). |
| Q2 | Include ZIP-level data at launch, or county + metro only? | Default: include. It's the best partition-pruning demo. |
