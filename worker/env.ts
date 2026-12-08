export interface Env {
  ASSETS: Fetcher;
  /** Workers KV, chunked object layout (shared/blobs.ts). Free plan: no R2 needed. */
  DATA: KVNamespace;
  QUOTA: DurableObjectNamespace<import('./quota').QuotaCounter>;
  AI: Ai;
  CHAT_PROVIDER: string; // auto | anthropic | workers-ai | mock
  CHAT_MODEL: string;
  WORKERS_AI_MODEL: string;
  DAILY_LLM_CALL_BUDGET: string;
  SESSION_CALLS_PER_HOUR: string;
  ZILLOW_ENABLED: string;
  TURNSTILE_SITE_KEY: string;
  // secrets (optional)
  ANTHROPIC_API_KEY?: string;
  TURNSTILE_SECRET?: string;
  SESSION_HMAC_KEY?: string;
}
