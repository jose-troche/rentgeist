import { defineConfig } from 'vitest/config';
import { cloudflareTest } from '@cloudflare/vitest-plugin';

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      remoteBindings: false,
      miniflare: {
        bindings: { CHAT_PROVIDER: 'mock', DAILY_LLM_CALL_BUDGET: '5', SESSION_CALLS_PER_HOUR: '3', SESSION_HMAC_KEY: 'test-key' },
      },
    }),
  ],
  test: { include: ['tests/worker/**/*.test.ts'] },
});
