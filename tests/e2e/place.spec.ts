import { test, expect } from '@playwright/test';
import { gotoReady, openInspector } from './helpers';

test('@core @FR-L1 @FR-L2 @FR-L3 @FR-L4 place page renders header and charts', async ({ page }) => {
  await gotoReady(page, '/place/24031');
  await expect(page.getByTestId('place-header')).toContainText('Montgomery County, MD');
  for (const id of ['chart-history', 'chart-fmr', 'chart-afford', 'chart-zips']) {
    await expect(page.getByTestId(id).locator('canvas').first()).toBeVisible();
  }
  await expect(page.getByTestId('chart-history')).toContainText('arg_max');
});

test('@FR-L5 bytes meter proves hive partition pruning', async ({ page }) => {
  await gotoReady(page, '/place/24031');
  await expect(page.getByTestId('chart-zips').locator('canvas').first()).toBeVisible();
  const inspector = await openInspector(page, 'chart-zips');
  const stats = inspector.locator('[data-bytes-total]');
  await expect(stats).toBeVisible();
  const fetched = Number(await stats.getAttribute('data-bytes-fetched'));
  const total = Number(await stats.getAttribute('data-bytes-total'));
  expect(total).toBeGreaterThan(0);
  expect(fetched).toBeGreaterThan(0);
  expect(fetched / total).toBeLessThan(0.5);
});
