import { test, expect } from '@playwright/test';
import { gotoReady } from './helpers';

test('@core @FR-P1 @FR-A2 KPIs render from pulse.json first, then from the engine', async ({ page }) => {
  await page.goto('/?test=1');
  await expect(page.getByTestId('kpi-rent-value')).toHaveText(/\$\d/);
  await expect(page.getByTestId('kpis')).toHaveAttribute('data-source', 'engine', { timeout: 60_000 });
  for (const id of ['kpi-yoy', 'kpi-real', 'kpi-falling', 'kpi-fmr']) await expect(page.getByTestId(`${id}-value`)).toHaveText(/\d/);
});

test('@FR-P2 metro race plays, pauses and scrubs', async ({ page }) => {
  await gotoReady(page, '/');
  const month = page.getByTestId('race-month');
  await expect(month).toHaveText(/\w{3} \d{4}/);
  const last = await month.textContent();
  await page.getByTestId('race-scrubber').fill('0');
  await expect(month).not.toHaveText(last!);
  const first = await month.textContent();
  await page.getByTestId('race-play').click();
  await expect(month).not.toHaveText(first!, { timeout: 5000 });
  await page.getByTestId('race-play').click();
});

test('@FR-P3 @FR-P4 heat grid sorts and CPI vintage toggles', async ({ page }) => {
  await gotoReady(page, '/');
  await expect(page.getByTestId('chart-heat').locator('canvas').first()).toBeVisible();
  await page.getByTestId('heat-sort').selectOption('volatility');
  await page.getByTestId('cpi-mode').selectOption('revised');
  await expect(page.getByTestId('chart-real').locator('canvas').first()).toBeVisible();
  await expect(page.getByTestId('chart-real').getByRole('alert')).toHaveCount(0);
});
