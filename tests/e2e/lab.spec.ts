import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { gotoReady } from './helpers';
import { GALLERY } from '../../web/src/sql/gallery';

test('@core @FR-S4 every gallery query runs without error', async ({ page }) => {
  await gotoReady(page, '/lab');
  for (const g of GALLERY) {
    await page.getByTestId(`gallery-${g.id}`).click();
    await expect(page.getByTestId('lab-results'), g.title).toBeVisible();
    await expect(page.getByTestId('lab-error'), g.title).toHaveCount(0);
  }
});

test('@FR-S6 @ZC5 Zillow-derived CSV export is capped at 1,000 rows and carries the citation', async ({ page }) => {
  await gotoReady(page, '/lab?q=' + encodeURIComponent('SELECT * FROM rent_county_monthly'));
  await expect(page.getByTestId('lab-results')).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-csv').click()]);
  const text = readFileSync((await download.path())!, 'utf8');
  const lines = text.trim().split('\n');
  expect(lines[0]).toContain('Data Provided by Zillow Group');
  expect(lines.length).toBe(1000 + 3);
  await expect(page.getByTestId('lab-error')).toContainText('1000 rows');
});

test('@FR-S1 the Lab refuses statements that change the session', async ({ page }) => {
  await gotoReady(page, '/lab?q=' + encodeURIComponent('DROP VIEW rent_county_monthly'));
  await page.getByTestId('run-sql').click();
  await expect(page.getByTestId('lab-error')).toContainText('read-only');
});

test('@FR-S3 a one-click chart is suggested from the result', async ({ page }) => {
  await gotoReady(page, '/lab?q=' + encodeURIComponent("SELECT month, zori FROM rent_county_monthly WHERE county_fips = '24031' ORDER BY month"));
  await expect(page.getByTestId('lab-chart').locator('canvas').first()).toBeVisible();
});

test('@mobile @core tapping a gallery card brings its chart into view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoReady(page, '/lab');
  const card = page.getByTestId('gallery-argmax');
  await card.scrollIntoViewIfNeeded();
  await card.click();
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  // arg_max returns a date + numbers, so a line chart is suggested; the page scrolls to it.
  await expect(page.getByTestId('lab-chart')).toBeInViewport({ ratio: 0.2 });
  await expect(card).not.toBeInViewport();
});
