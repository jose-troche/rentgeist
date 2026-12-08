import { defineConfig, devices } from '@playwright/test';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:8787';
const CI = !!process.env.CI;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 30_000 },
  retries: CI ? 1 : 0,
  workers: CI ? 2 : 1,
  reporter: CI ? [['github'], ['html', { open: 'never' }], ['list']] : [['list']],
  use: { baseURL: BASE_URL, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] }, grep: /@core/ },
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, grep: /@core/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, grep: /@core|@mobile/ },
  ],
  webServer: process.env.BASE_URL
    ? undefined
    : {
        command: 'CLOUDFLARE_ENV=e2e pnpm build && pnpm seed:local && CLOUDFLARE_ENV=e2e pnpm exec vite preview --port 8787 --strictPort',
        url: 'http://localhost:8787/api/health',
        reuseExistingServer: !CI,
        timeout: 600_000,

      },
});
