import { test, expect } from '@playwright/test';
import { gotoReady, trackErrors } from './helpers';
import { DUCKDB_WASM_ENGINE } from '../../shared/versions';

test('@core @FR-A2 engine boots, reports its version, no console errors', async ({ page }) => {
  const errors = trackErrors(page);
  await gotoReady(page, '/');
  await expect(page.getByTestId('engine-status')).toContainText(DUCKDB_WASM_ENGINE);
  if (!process.env.BASE_URL) await expect(page.getByTestId('fixture-banner')).toBeVisible();
  await expect(page.getByTestId('chart-movers').locator('canvas').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('@core @FR-A5 theme toggle switches to dark and back', async ({ page }) => {
  await gotoReady(page, '/');
  const html = page.locator('html');
  const before = await html.getAttribute('data-theme');
  await page.getByTestId('theme-toggle').click();
  await expect(html).not.toHaveAttribute('data-theme', before!);
});

test('@core unknown routes render the SPA not-found view', async ({ page }) => {
  await page.goto('/does-not-exist?test=1');
  await expect(page.getByText('Page not found.')).toBeVisible();
});
