import { defineConfig, devices } from '@playwright/test';
export default defineConfig({ testDir: '.', timeout: 240_000, reporter: [['list']], use: { baseURL: process.env.BASE_URL, ...devices['Desktop Chrome'], deviceScaleFactor: 2 } });
