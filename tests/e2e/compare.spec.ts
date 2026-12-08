import { test, expect } from '@playwright/test';
import { gotoReady } from './helpers';

test('@core @FR-C1 @FR-C2 comp set returns 8 counties and the radar renders', async ({ page }) => {
  await gotoReady(page, '/compare');
  await expect(page.getByTestId('comp-row')).toHaveCount(8);
  await expect(page.getByTestId('chart-radar').locator('canvas').first()).toBeVisible();
  await expect(page.getByTestId('chart-indexed').locator('canvas').first()).toBeVisible();
  await expect(page.getByTestId('chart-slope').locator('canvas').first()).toBeVisible();
});

test('@FR-C5 comp selection round-trips through the URL', async ({ page }) => {
  await gotoReady(page, '/compare?anchor=36061');
  await expect(page.getByTestId('comp-row')).toHaveCount(8);
  await page.getByTestId('comp-row').first().getByRole('checkbox').click();
  await expect(page).toHaveURL(/comps=/);
  const url = page.url();
  await page.reload();
  await expect(page).toHaveURL(url);
  await expect(page.getByTestId('anchor-select')).toHaveValue('36061');
});
