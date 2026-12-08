import { test, expect } from '@playwright/test';
import { gotoReady } from './helpers';

test('@core @FR-M1 @FR-M2 choropleth renders and the timeline changes frames', async ({ page }) => {
  await gotoReady(page, '/map');
  const card = page.getByTestId('chart-map');
  if ((page.viewportSize()?.width ?? 1200) >= 640) await expect(card.locator('canvas').first()).toBeVisible();
  else await expect(page.getByTestId('map-list').locator('li').first()).toBeVisible();
  const month = page.getByTestId('map-month');
  const latest = await month.textContent();
  await page.getByTestId('map-scrubber').fill('0');
  await expect(month).not.toHaveText(latest!);
  await expect(page).toHaveURL(/month=/);
});

test('@FR-M1 metric switch updates the URL and renders', async ({ page }) => {
  await gotoReady(page, '/map');
  await page.getByTestId('map-metric').selectOption('rent_to_income');
  await expect(page).toHaveURL(/metric=rent_to_income/);
  await expect(page.getByTestId('map-timeline')).toHaveCount(0);
  await expect(page.getByTestId('chart-map').locator('canvas').first()).toBeVisible();
});

test('@mobile @FR-X7 narrow screens get a ranked list that links to place pages', async ({ page }) => {
  await page.setViewportSize({ width: 380, height: 800 });
  await gotoReady(page, '/map');
  const list = page.getByTestId('map-list');
  await expect(list.locator('li').first()).toBeVisible();
  await list.locator('a').first().click();
  await expect(page).toHaveURL(/\/place\/\d{5}/);
  await expect(page.getByTestId('place-header')).toBeVisible();
});
