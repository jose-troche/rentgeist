# Rentgeist — Deployment & Implementation Companion

This document goes with [`REQUIREMENTS.md`](./REQUIREMENTS.md). It covers how Rentgeist is built, tested and deployed **entirely on the Cloudflare free tier**, using TypeScript everywhere.

---

## 1. Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React SPA<br/>ECharts · CodeMirror]
    DDB[(DuckDB-WASM<br/>Web Worker)]
    UI <--> DDB
  end

  subgraph Cloudflare["Cloudflare (free tier)"]
    W[Worker: rentgeist<br/>static assets + /api/* + /data/*]
    R2[(R2: rentgeist-data<br/>snapshots/*.parquet<br/>manifest.json)]
    DO[(Durable Object<br/>QuotaCounter · SQLite)]
    TS[Turnstile]
  end

  LLM[Anthropic API<br/>or Workers AI]
  CDN[jsDelivr<br/>duckdb-wasm bundles]
  GHA[GitHub Actions<br/>pipeline · CI · deploy]

  UI -- "app shell (free static assets)" --> W
  DDB -- "HEAD + Range GET /data/*" --> W --> R2
  UI -- "POST /api/chat (SSE)" --> W
  W --> DO
  W --> TS
  W -- "piped stream" --> LLM
  DDB -. "wasm + worker" .-> CDN
  GHA -- "COPY ... TO r2://" --> R2
  GHA -- "wrangler deploy" --> W
```

**Key design decisions**

| Decision | Why |
|---|---|
| DuckDB runs **in the browser**, not in a Worker | Free Workers allow 10 ms CPU and a 3 MB script. Even trimmed DuckDB-WASM builds need the paid plan, so the browser is the only free compute big enough. |
| One Worker serves the SPA, the API and the data | Static-asset requests are free and unlimited. The Worker only runs for `/api/*` and `/data/*`, via `run_worker_first`. |
| Parquet is served **same-origin** at `/data/*` from an R2 binding | No custom domain needed, no CORS setup, and Resource Timing can measure bytes for the bytes-read meter (cross-origin requests would need `Timing-Allow-Origin`). Local dev and tests use the same code path with local R2. |
| The chat stream is **piped, never parsed** in the Worker | Keeps CPU per request well under 10 ms. Parsing SSE token by token could exceed it. |
| Tools execute in the browser | The data lives in the browser's DuckDB. The Worker stays stateless apart from the quota counter. |
| Pipeline runs in GitHub Actions with native DuckDB | Heavy ETL is free there (public repo). It writes straight to R2 via DuckDB's `r2://` support. |
| Zillow-derived files live under a `zillow/` prefix and are served same-origin only | Makes the Zillow data-use rules (REQUIREMENTS §3.4) enforceable by path: attribution lookup, the anti-hotlink guard (ZC6) and the kill switch (ZC11). |

---

## 2. Free-tier budget

| Resource | Free allowance | Rentgeist usage (estimate) | Headroom |
|---|---|---|---|
| Worker requests | 100,000 / day (static assets don't count) | ~25 `/data/*` range requests per engaged session + chat calls | ≈ 3,500 engaged sessions/day |
| Worker CPU | 10 ms / request | `/data/*` ≈ 1 ms; `/api/chat` ≈ 2–3 ms (validate + pipe) | ✅ |
| Worker script size | 3 MB | Worker bundle ≈ 100 KB (no DuckDB inside) | ✅ |
| R2 storage | 10 GB-month | Snapshot ≈ 150–400 MB; keep the last 6 snapshots | ✅ |
| R2 Class A (writes) | 1M / month | ~200 objects per monthly refresh | ✅ |
| R2 Class B (reads) | 10M / month | Each range GET counts as one | ≈ 400k sessions/month |
| R2 egress | Free | — | ✅ |
| Durable Objects (SQLite) | Free plan, SQLite-backed only | 1 global object + per-session counters | ✅ |
| Turnstile | Free | 1 verify per chat session | ✅ |
| GitHub Actions | Free for public repos | CI ~8 min/push; refresh ~10 min/month | ✅ |
| **LLM** | **Not free (Anthropic)**; Workers AI has a free daily allowance | Capped by `DAILY_LLM_CALL_BUDGET` | Set your own budget |

**When to move off `/data/*` via the Worker:** if traffic regularly exceeds about 60k Worker requests/day, switch data serving to an R2 custom domain (§8) so data reads stop counting against Worker requests.

---

## 3. Repository layout

A single package, managed with pnpm.

```
rentgeist/
├─ REQUIREMENTS.md
├─ DEPLOYMENT.md
├─ README.md
├─ package.json                 # scripts below
├─ pnpm-lock.yaml
├─ tsconfig.json                # project references
├─ wrangler.jsonc
├─ vite.config.ts               # React + @cloudflare/vite-plugin
├─ playwright.config.ts
├─ vitest.config.ts             # unit (web/shared/pipeline)
├─ vitest.workers.config.ts     # worker tests via @cloudflare/vitest-pool-workers
├─ shared/                      # imported by web, worker and pipeline
│  ├─ chart-spec.ts             # zod ChartSpec union (FR-Q4)
│  ├─ tools.ts                  # tool JSON schemas for the LLM (FR-Q3)
│  ├─ catalog.ts                # table/column descriptions type
│  ├─ semantic.md               # semantic layer for the system prompt (FR-Q10)
│  └─ versions.ts               # pinned DuckDB version constant (DR3)
├─ web/
│  ├─ index.html
│  └─ src/
│     ├─ main.tsx · App.tsx · routes/
│     ├─ db/                    # engine.ts, views.ts, guard.ts, bytes-meter.ts
│     ├─ charts/                # theme.ts, builders/*.ts, <Chart/>, <ChartCard/>
│     ├─ chat/                  # agent-loop.ts, providers/{anthropic,workersai}.ts (SSE adapters)
│     ├─ lab/                   # editor, results grid, gallery.ts
│     └─ state/                 # URL-state codec, zustand store
├─ worker/
│  ├─ index.ts                  # router
│  ├─ data.ts                   # /data/* R2 range proxy
│  ├─ chat.ts                   # /api/chat, /api/session
│  ├─ quota.ts                  # QuotaCounter Durable Object
│  ├─ prompt.ts                 # system prompt assembly
│  └─ mock/                     # scripted SSE fixtures for CHAT_PROVIDER=mock
├─ pipeline/
│  ├─ cli.ts                    # pnpm pipeline [--fixture] [--publish]
│  ├─ sources/                  # zillow.ts, hud.ts, acs.ts, bls.ts, geo.ts
│  ├─ sql/                      # *.sql transforms (UNPIVOT, joins, features)
│  ├─ checks.ts                 # DR4 data-quality suite
│  ├─ seeds/                    # cpi_release_calendar.csv, metro_overrides.csv
│  ├─ sources/zillow-urls.json  # pinned official CSV URLs (ZC7); no crawling
│  └─ fixtures/                 # tiny CSVs for --fixture mode; Zillow-shaped series are SYNTHETIC (ZC8)
├─ docs/
│  └─ zillow-correspondence.md  # ZC12 record of any Zillow correspondence (optional)
├─ tests/
│  ├─ e2e/                      # *.spec.ts (Playwright)
│  ├─ worker/                   # *.test.ts (pool-workers)
│  └─ golden/                   # showcase-query expected outputs
└─ .github/workflows/
   ├─ ci.yml
   ├─ deploy.yml
   └─ refresh-data.yml
```

### Core dependencies (pin exact versions)

| Area | Packages |
|---|---|
| Web | `react`, `react-dom`, `react-router`, `zustand`, `echarts`, `topojson-client`, `@codemirror/*` + `@codemirror/lang-sql`, `@tanstack/react-virtual`, `zod`, `tailwindcss` |
| Engine | `@duckdb/duckdb-wasm` (**exact version**, no `^`) |
| Worker | `wrangler`, `@cloudflare/vite-plugin`, `@cloudflare/workers-types` |
| Pipeline | `@duckdb/node-api` (same DuckDB minor as the WASM build), `mapshaper` |
| Test | `vitest`, `@cloudflare/vitest-pool-workers`, `@playwright/test`, `@axe-core/playwright` |

### `package.json` scripts

```jsonc
{
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "preview": "pnpm build && wrangler dev",
    "deploy": "pnpm build && wrangler deploy",
    "pipeline": "tsx pipeline/cli.ts",
    "pipeline:fixture": "tsx pipeline/cli.ts --fixture --out .fixture-data",
    "seed:local": "tsx scripts/seed-local-r2.ts .fixture-data",
    "test": "vitest run",
    "test:worker": "vitest run -c vitest.workers.config.ts",
    "test:e2e": "playwright test",
    "lint": "eslint . && prettier --check .",
    "typecheck": "tsc -b --noEmit"
  }
}
```

---

## 4. One-time setup

### 4.1 Accounts and tools
1. Node 22 LTS and pnpm 9+: `corepack enable`.
2. Cloudflare account, then `pnpm wrangler login`.
3. Enable R2 in the dashboard. Cloudflare may ask for a payment method to activate R2 even if usage stays in the free tier.
4. Create a Turnstile widget (Dashboard → Turnstile) for `*.workers.dev` and later your custom domain. Note the **site key** and **secret**.
5. Optional: an Anthropic API key for chat. Without one, set `CHAT_PROVIDER=workers-ai`.

### 4.2 Create resources

```bash
pnpm wrangler r2 bucket create rentgeist-data
pnpm wrangler r2 bucket create rentgeist-data-dev   # used by `wrangler dev --remote` and previews
```

Create an **R2 API token** (Dashboard → R2 → Manage API tokens) with *Object Read & Write* on `rentgeist-data*`. The pipeline uses it.

### 4.3 Secrets

```bash
pnpm wrangler secret put ANTHROPIC_API_KEY     # optional
pnpm wrangler secret put TURNSTILE_SECRET
pnpm wrangler secret put SESSION_HMAC_KEY      # 32+ random bytes, base64
```

GitHub repository secrets: `CLOUDFLARE_API_TOKEN` (Workers deploy + R2 edit), `CLOUDFLARE_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `HUD_API_TOKEN`, `CENSUS_API_KEY`, `BLS_API_KEY`.

---

## 5. Configuration

### 5.1 `wrangler.jsonc`

```jsonc
{
  "$schema": "./node_modules/wrangler/config-schema.json",
  "name": "rentgeist",
  "main": "worker/index.ts",
  "compatibility_date": "2026-12-01",
  "assets": {
    "directory": "./dist/client",
    "binding": "ASSETS",
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/api/*", "/data/*"]
  },
  "r2_buckets": [
    { "binding": "DATA", "bucket_name": "rentgeist-data", "preview_bucket_name": "rentgeist-data-dev" }
  ],
  "durable_objects": {
    "bindings": [{ "name": "QUOTA", "class_name": "QuotaCounter" }]
  },
  "migrations": [{ "tag": "v1", "new_sqlite_classes": ["QuotaCounter"] }],
  "ai": { "binding": "AI" },
  "vars": {
    "CHAT_PROVIDER": "anthropic",            // anthropic | workers-ai | mock
    "CHAT_MODEL": "claude-sonnet-5-5",
    "WORKERS_AI_MODEL": "<function-calling model id>",
    "DAILY_LLM_CALL_BUDGET": "300",
    "ZILLOW_ENABLED": "true",               // ZC11 kill switch: "false" serves 410 for */zillow/*
    "SESSION_CALLS_PER_HOUR": "30",
    "TURNSTILE_SITE_KEY": "<site key>"
  },
  "observability": { "enabled": true }
}
```

> When you use `@cloudflare/vite-plugin`, `vite build` writes the client to `dist/client` and generates the deploy config. Keep `assets.directory` consistent with the plugin's output.

### 5.2 Security headers (`web/public/_headers`)

```
/*
  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net blob:; worker-src 'self' blob:; connect-src 'self' https://cdn.jsdelivr.net https://extensions.duckdb.org https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'
  Referrer-Policy: strict-origin-when-cross-origin
  X-Content-Type-Options: nosniff
/assets/*
  Cache-Control: public, max-age=31536000, immutable
```

The CSP's `connect-src` also acts as the **exfiltration guard** for agent-written SQL: even if a query calls `read_csv('https://evil…')`, the browser blocks the fetch.

---

## 6. Implementation reference

### 6.1 DuckDB-WASM boot (`web/src/db/engine.ts`)

```ts
import * as duckdb from '@duckdb/duckdb-wasm';

export async function bootEngine() {
  const bundles = import.meta.env.VITE_DUCKDB_BUNDLE === 'local'
    ? localBundles()                      // served from /duckdb/ in dev/test
    : duckdb.getJsDelivrBundles();
  const bundle = await duckdb.selectBundle(bundles);
  const workerUrl = URL.createObjectURL(
    new Blob([`importScripts("${bundle.mainWorker!}");`], { type: 'text/javascript' }),
  );
  const db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), new Worker(workerUrl));
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  URL.revokeObjectURL(workerUrl);
  const conn = await db.connect();
  const [{ v }] = (await conn.query('SELECT version() AS v')).toArray();
  return { db, conn, version: String(v) };
}
```

### 6.2 Views from the manifest (`web/src/db/views.ts`)

```ts
type Manifest = { snapshot: string; tables: Record<string, string[]> }; // table -> file keys

export async function createViews(conn: AsyncDuckDBConnection) {
  const m: Manifest = await (await fetch('/data/manifest.json', { cache: 'no-cache' })).json();
  for (const [table, keys] of Object.entries(m.tables)) {
    const urls = keys.map(k => `'${location.origin}/data/${k}'`).join(', ');
    // Explicit file list: HTTP has no directory listing, so no globbing.
    await conn.query(
      `CREATE OR REPLACE VIEW ${table} AS SELECT * FROM read_parquet([${urls}], hive_partitioning = true)`,
    );
  }
  return m;
}
```

### 6.3 SQL guard (`web/src/db/guard.ts`)

```ts
export async function guardSql(conn: AsyncDuckDBConnection, sql: string) {
  const lit = `'${sql.replaceAll("'", "''")}'`;
  const [{ j }] = (await conn.query(`SELECT json_serialize_sql(${lit}) AS j`)).toArray();
  const parsed = JSON.parse(String(j));
  if (parsed.error) return { ok: false as const, reason: parsed.error_message ?? 'Only single SELECT statements are allowed' };
  if (parsed.statements.length !== 1) return { ok: false as const, reason: 'Exactly one statement allowed' };
  return { ok: true as const, wrapped: `SELECT * FROM (${sql.replace(/;\s*$/, '')}) LIMIT 1001` };
}
```

> `json_serialize_sql` serializes SELECT statements only, so DuckDB's own parser acts as the allowlist. Keep a test corpus of rejected statements: `DROP`, `CREATE`, `ATTACH`, `COPY`, `INSTALL`, `SET`, multiple statements, `PRAGMA`.

### 6.4 R2 range proxy (`worker/data.ts`)

DuckDB issues a `HEAD` to learn the file size, then `Range` GETs for the footer, metadata and the column chunks it needs.

```ts
const KEY_RE = /^[\w\-./=]+\.(parquet|json|topojson)$/;

export async function serveData(req: Request, env: Env, key: string): Promise<Response> {
  if (!KEY_RE.test(key) || key.includes('..')) return new Response('Bad key', { status: 400 });

  // Zillow data-use guard (REQUIREMENTS §3.4)
  if (key.includes('/zillow/')) {
    if (env.ZILLOW_ENABLED !== 'true') return new Response('Gone', { status: 410 });            // ZC11
    if (req.headers.get('sec-fetch-site') !== 'same-origin')                                    // ZC6
      return new Response('Zillow-derived data is only served to the Rentgeist app. ' +
        'For the source data, see Zillow Research.', { status: 403 });
  }
  const cache = key === 'manifest.json'
    ? 'public, max-age=60'
    : 'public, max-age=31536000, immutable';             // snapshot files never change

  if (req.method === 'HEAD') {
    const h = await env.DATA.head(key);
    if (!h) return new Response(null, { status: 404 });
    return new Response(null, { headers: headersFor(h, cache, h.size) });
  }

  const hasRange = req.headers.has('range');
  const obj = await env.DATA.get(key, hasRange ? { range: req.headers } : undefined);
  if (!obj) return new Response('Not found', { status: 404 });

  if (hasRange && obj.range) {
    const r = obj.range as { offset?: number; length?: number; suffix?: number };
    const start = r.suffix !== undefined ? Math.max(0, obj.size - r.suffix) : (r.offset ?? 0);
    const len = r.suffix !== undefined ? obj.size - start : (r.length ?? obj.size - start);
    const h = headersFor(obj, cache, len);
    h.set('content-range', `bytes ${start}-${start + len - 1}/${obj.size}`);
    return new Response(obj.body, { status: 206, headers: h });
  }
  return new Response(obj.body, { headers: headersFor(obj, cache, obj.size) });
}

function headersFor(o: R2Object, cache: string, length: number) {
  const h = new Headers();
  o.writeHttpMetadata(h);
  h.set('x-robots-tag', 'noindex');
  h.set('etag', o.httpEtag);
  h.set('accept-ranges', 'bytes');
  h.set('cache-control', cache);
  h.set('content-length', String(length));
  return h;
}
```

### 6.5 Chat proxy (`worker/chat.ts`), piped and not parsed

```ts
export async function chat(req: Request, env: Env): Promise<Response> {
  const session = await verifySession(req, env);                 // HMAC token from /api/session
  if (!session) return json({ error: 'session' }, 401);
  if (Number(req.headers.get('content-length') ?? 0) > 64_000) return json({ error: 'too_large' }, 413);

  const quota = env.QUOTA.get(env.QUOTA.idFromName('global'));
  const verdict = await quota.consume(session.id);               // RPC to the Durable Object
  if (!verdict.ok) return json({ error: 'quota', resetsAt: verdict.resetsAt }, 429);

  const { messages, context } = await req.json<ChatRequest>();
  if (env.CHAT_PROVIDER === 'mock') return mockStream(messages);
  if (env.CHAT_PROVIDER === 'workers-ai') return workersAiStream(env, messages, context);

  const upstream = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: env.CHAT_MODEL,
      max_tokens: 2048,
      stream: true,
      system: [{ type: 'text', text: buildSystemPrompt(context), cache_control: { type: 'ephemeral' } }],
      tools: TOOLS,
      messages,
    }),
  });
  // No TransformStream: the body passes straight through, so CPU stays near zero.
  return new Response(upstream.body, {
    status: upstream.status,
    headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
  });
}
```

The browser-side adapter (`web/src/chat/providers/anthropic.ts`) parses the SSE events, collects `tool_use` blocks, runs the tools locally, and calls `/api/chat` again with the `tool_result` blocks appended. It stops after 8 steps (FR-Q2).

### 6.6 Quota Durable Object (`worker/quota.ts`)

```ts
import { DurableObject } from 'cloudflare:workers';

export class QuotaCounter extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS calls (day TEXT, session TEXT, hour TEXT, n INTEGER,
                          PRIMARY KEY (day, session, hour))`);
  }
  async consume(session: string) {
    const now = new Date();
    const day = now.toISOString().slice(0, 10), hour = now.toISOString().slice(0, 13);
    const sql = this.ctx.storage.sql;
    const total = sql.exec(`SELECT coalesce(sum(n),0) AS t FROM calls WHERE day = ?`, day).one().t as number;
    const mine = sql.exec(`SELECT coalesce(sum(n),0) AS t FROM calls WHERE session = ? AND hour = ?`, session, hour).one().t as number;
    if (total >= Number(this.env.DAILY_LLM_CALL_BUDGET) || mine >= Number(this.env.SESSION_CALLS_PER_HOUR))
      return { ok: false, resetsAt: `${day}T24:00:00Z` };
    sql.exec(`INSERT INTO calls VALUES (?, ?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1`, day, session, hour);
    sql.exec(`DELETE FROM calls WHERE day < ?`, day);            // keep only today
    return { ok: true };
  }
}
```

### 6.7 Pipeline write to R2 (`pipeline/cli.ts` excerpt)

```ts
import { DuckDBInstance } from '@duckdb/node-api';

const db = await DuckDBInstance.create(':memory:');
const c = await db.connect();
await c.run(`INSTALL httpfs; LOAD httpfs;`);
await c.run(`CREATE SECRET r2 (TYPE r2, KEY_ID '${env.R2_ACCESS_KEY_ID}',
             SECRET '${env.R2_SECRET_ACCESS_KEY}', ACCOUNT_ID '${env.CLOUDFLARE_ACCOUNT_ID}')`);

// Wide Zillow CSV → long, in one statement
await c.run(`
  CREATE TABLE rent_county_monthly AS
  SELECT lpad(StateCodeFIPS::VARCHAR, 2, '0') || lpad(MunicipalCodeFIPS::VARCHAR, 3, '0') AS county_fips,
         month::DATE AS month, zori
  FROM (UNPIVOT read_csv('${raw}/zori_county.csv')
        ON COLUMNS('^\\d{4}-\\d{2}-\\d{2}$') INTO NAME month VALUE zori)
  WHERE zori IS NOT NULL`);

// Only the fields the analysis needs, rounded to whole dollars (ZC5). Zillow-derived → zillow/ prefix (DR6).
await c.run(`
  COPY (SELECT county_fips, month, round(zori)::INTEGER AS zori, round(zori_mf)::INTEGER AS zori_mf
        FROM rent_county_monthly ORDER BY county_fips, month)
  TO 'r2://rentgeist-data/snapshots/${snap}/zillow/rent_county_monthly.parquet'
  (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 100000,
   KV_METADATA { source: 'Zillow Observed Rent Index (ZORI). Data Provided by Zillow Group.' })`);

// Partitioned ZIP table → one file per state (file keys are listed in the manifest)
await c.run(`
  COPY (SELECT zip, county_fips, state_abbr, month, round(zori)::INTEGER AS zori
        FROM rent_zip_monthly ORDER BY zip, month)
  TO 'r2://rentgeist-data/snapshots/${snap}/zillow/rent_zip_monthly'
  (FORMAT parquet, COMPRESSION zstd, PARTITION_BY (state_abbr))`);

await runChecks(c, snap);           // DR4. Throws on failure.
await publishManifest(snap);        // last step = atomic publish (FR-D4)
```

> Check the exact Zillow column names against the current CSV header. They have changed over the years.

**Fetching Zillow sources (ZC7):** `pipeline/sources/zillow.ts` downloads only the URLs in `zillow-urls.json` (the official CSV links on zillow.com/research/data), at most once per monthly run. It sends `User-Agent: Rentgeist-pipeline (+https://github.com/jose-troche/rentgeist)` and stores the files in the git-ignored `pipeline/.cache/`. On a 404 it fails with a message to update the URL list by hand. It never crawls pages to find new links. `--zillow-from ./downloads` uses files you downloaded manually instead.

**`.gitignore` must include:** `pipeline/.cache/`, `.fixture-data/`, `*.parquet` (except `tests/**/synthetic/*.parquet`) and `downloads/`.

---

## 7. Testing setup

### 7.1 Local data for tests
`pnpm pipeline:fixture` builds the mini-dataset into `.fixture-data/`. `pnpm seed:local` then uploads it to **local** R2 (Miniflare) with `wrangler r2 object put rentgeist-data/<key> --file <path> --local`. Because the app always reads data through `/data/*`, the tests use the exact production code path.

### 7.2 `playwright.config.ts`

```ts
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  retries: process.env.CI ? 2 : 0,
  reporter: [['html', { open: 'never' }], ['github']],
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled' } },
  use: { baseURL: 'http://localhost:8787', trace: 'on-first-retry' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox',  use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit',   use: { ...devices['Desktop Safari'] } },
    { name: 'mobile',   use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'VITE_DUCKDB_BUNDLE=local pnpm build && pnpm seed:local && ' +
             'wrangler dev --port 8787 --var CHAT_PROVIDER:mock --var TURNSTILE_SITE_KEY:1x00000000000000000000AA',
    url: 'http://localhost:8787',
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
  },
});
```

- **Turnstile in tests:** use Cloudflare's documented test keys (site `1x00000000000000000000AA`, secret `1x0000000000000000000000000000000AA`), which always pass.
- **Mock chat:** `CHAT_PROVIDER=mock` makes the Worker replay `worker/mock/*.sse` fixtures, selected by a `x-mock-script` header that tests set with `page.setExtraHTTPHeaders`. This covers self-correction, guard rejection, step limits and quota states deterministically.
- **Bytes meter assertion (FR-L5):** the app exposes `data-bytes-fetched` and `data-bytes-total` attributes on the inspector, and the test asserts `fetched / total < 0.5`.
- **Deterministic visuals:** load with `?test=1` (no animation, fixed theme). Screenshot baselines run on the chromium project only and are committed under `tests/e2e/__screenshots__`.

### 7.3 Worker tests (`vitest.workers.config.ts`)

```ts
import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';
export default defineWorkersConfig({
  test: {
    include: ['tests/worker/**/*.test.ts'],
    poolOptions: { workers: { wrangler: { configPath: './wrangler.jsonc' }, miniflare: { bindings: { CHAT_PROVIDER: 'mock' } } } },
  },
});
```

---

## 8. CI/CD

### 8.1 `.github/workflows/ci.yml` (every push and PR)

```yaml
name: ci
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm lint && pnpm typecheck
      - run: pnpm test                 # unit + pipeline fixture + golden queries + engine parity (TR7)
      - run: pnpm test:worker
      - run: pnpm exec playwright install --with-deps
      - run: pnpm test:e2e
      - uses: actions/upload-artifact@v4
        if: always()
        with: { name: playwright-report, path: playwright-report }
```

### 8.2 `.github/workflows/deploy.yml` (on `main` after CI passes)

```yaml
name: deploy
on:
  workflow_run: { workflows: [ci], types: [completed], branches: [main] }
jobs:
  deploy:
    if: ${{ github.event.workflow_run.conclusion == 'success' }}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: pnpm }
      - run: pnpm install --frozen-lockfile && pnpm build
      - uses: cloudflare/wrangler-action@v3
        with:
          apiToken: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          accountId: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
          command: deploy
      - run: pnpm exec playwright test tests/e2e/boot.spec.ts --project=chromium
        env: { BASE_URL: https://rentgeist.${{ vars.WORKERS_SUBDOMAIN }}.workers.dev }   # post-deploy smoke test
```

(`playwright.config.ts` should prefer `process.env.BASE_URL` and skip `webServer` when it is set.)

### 8.3 `.github/workflows/refresh-data.yml` (monthly, after Zillow's mid-month update)

```yaml
name: refresh-data
on:
  schedule: [{ cron: '23 14 18 * *' }]   # 18th of each month, 14:23 UTC
  workflow_dispatch:
jobs:
  refresh:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - uses: actions/cache@v4
        with: { path: pipeline/.cache, key: raw-${{ github.run_id }}, restore-keys: raw- }
      - run: pnpm pipeline --publish
        env:
          CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
          R2_ACCESS_KEY_ID: ${{ secrets.R2_ACCESS_KEY_ID }}
          R2_SECRET_ACCESS_KEY: ${{ secrets.R2_SECRET_ACCESS_KEY }}
          HUD_API_TOKEN: ${{ secrets.HUD_API_TOKEN }}
          CENSUS_API_KEY: ${{ secrets.CENSUS_API_KEY }}
          BLS_API_KEY: ${{ secrets.BLS_API_KEY }}
```

### 8.4 Scale-up path: R2 custom domain (optional)
If Worker request volume gets close to the free limit:
1. Add a domain you own to Cloudflare, then go to R2 → `rentgeist-data` → *Custom Domains* → `data.<domain>`. Don't use `r2.dev` in production; it is rate-limited and meant for development.
2. Add an R2 CORS rule allowing your app origin, `GET`/`HEAD`, request header `Range`, and expose `Content-Range`, `Content-Length`, `ETag`, `Accept-Ranges`.
3. Add a Response Header Transform Rule `Timing-Allow-Origin: <app origin>` so the bytes meter keeps working.
4. Set `VITE_DATA_BASE=https://data.<domain>` and rebuild. Remove `/data/*` from `run_worker_first`, but **keep `*/zillow/*` served through the Worker**. A public custom domain can't enforce the same-origin guard (ZC6), so only the public-domain HUD, Census and BLS files move to the custom domain.

---

## 9. Runbook

| Situation | Action |
|---|---|
| **Monthly refresh failed** | Production is unaffected because the manifest wasn't updated (FR-D4). Read the DR4 failure in the Actions log, fix the source or the crosswalk, then rerun with `workflow_dispatch`. |
| **Bad data published** | Roll back by re-pointing the manifest: `pnpm pipeline --publish-manifest <previous-snapshot>`. Snapshots are immutable, so this is instant. |
| **Storage approaching 10 GB** | `pnpm pipeline --prune --keep 6` deletes old snapshot prefixes (deletes are free operations). |
| **Error 1102 (CPU/memory exceeded)** | Check `/api/chat`: something is parsing the stream or the request body is too big. `/data/*` should never do this. Profile with `wrangler dev` and DevTools. |
| **Engine won't boot** | Check jsDelivr reachability and the CSP. Flip `VITE_DUCKDB_BUNDLE=local` if the pinned wasm fits under the static-asset file size limit, otherwise host bundles in R2 under `/data/duckdb/`. |
| **"Ask is resting"** | The daily budget is exhausted. Raise `DAILY_LLM_CALL_BUDGET` with `wrangler deploy --var` or wait for 00:00 UTC. |
| **Zillow asks to stop, or raises concerns** | Set `ZILLOW_ENABLED=false` (`wrangler deploy --var ZILLOW_ENABLED:false`) and run `pnpm pipeline --publish-manifest <current> --no-zillow`. The app switches to the HUD/ACS fallback right away. Then delete the `*/zillow/*` prefixes from R2, record it in `docs/zillow-correspondence.md` and reply to Zillow. |
| **Zillow contact (ZC12, optional)** | Not required for launch. If Zillow reaches out, or you plan to expand use, reply with what Rentgeist is, that it's non-commercial, the attribution text, no bulk downloads and same-origin serving. Log it in `docs/zillow-correspondence.md`. |
| **Upgrading DuckDB** | Bump `@duckdb/duckdb-wasm` and `@duckdb/node-api` **together** to the same minor, update `shared/versions.ts`, re-run the pipeline in fixture mode, refresh the golden results and review the screenshot diffs. |

---

## 10. Definition of done (per milestone)

- [ ] CI green across all 4 Playwright projects. No new axe violations.
- [ ] `compliance.spec` green: Zillow attribution, disclaimers, the export cap, the same-origin guard and the `ZILLOW_ENABLED=false` fallback.
- [ ] The milestone's FR IDs each have at least one test referencing them.
- [ ] Free-tier dashboard check: Worker requests, R2 operations and DO usage are within 50% of their limits at expected traffic.
- [ ] `README.md` updated with screenshots or GIFs of new charts.
- [ ] Deployed to `rentgeist.<subdomain>.workers.dev` and the post-deploy smoke test passed.
