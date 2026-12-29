import { expect, test } from '@playwright/test';
import {
  ALL_SITES,
  attachSessionMonitor,
  backToMap,
  enterSite,
  gotoTitle,
  openMap,
  resetSite,
  setQuality,
  siteCard,
} from './drivers';

const CREDIT_LINE = 'Fan-made original tribute inspired by classic 1996 construction games.';

test.describe('Navigation and layout', () => {
  test('opens at title, shows required credit line, and navigates all 5 sites cleanly', async ({ page }) => {
    const monitor = attachSessionMonitor(page);

    await gotoTitle(page);

    // Verify About credit line is present (either inline or via About modal).
    const aboutBtn = page.getByRole('button', { name: /about/i });
    if (await aboutBtn.isVisible().catch(() => false)) {
      await aboutBtn.click();
      await expect(page.getByText(CREDIT_LINE)).toBeVisible();
      const closeAbout = page.getByRole('button', { name: /close|back|done/i }).first();
      if (await closeAbout.isVisible().catch(() => false)) {
        await closeAbout.click();
      }
    } else {
      await expect(page.getByText(CREDIT_LINE)).toBeVisible();
    }

    // Verify sound toggle on title or settings.
    const muteBtn = page.getByRole('button', { name: /sound|mute|audio/i }).first();
    if (await muteBtn.isVisible().catch(() => false)) {
      await muteBtn.click();
      await muteBtn.click();
    }

    await setQuality(page, 'medium');
    await openMap(page);

    for (const siteId of ALL_SITES) {
      await expect(siteCard(page, siteId)).toBeVisible();
      await enterSite(page, siteId);

      // Single canvas and non-zero bounding box when mounted.
      const canvases = page.locator('canvas');
      const canvasCount = await canvases.count();
      expect(canvasCount).toBeLessThanOrEqual(1);
      if (canvasCount === 1) {
        const box = await canvases.first().boundingBox();
        expect(box).not.toBeNull();
        expect(box!.width).toBeGreaterThan(200);
        expect(box!.height).toBeGreaterThan(200);
      }

      // Reset site works cleanly without duplicating canvas or throwing errors.
      await resetSite(page);
      expect(await page.locator('canvas').count()).toBeLessThanOrEqual(1);

      await backToMap(page);
    }

    // Return to title via Back button if present.
    const backToTitle = page.getByRole('button', { name: /title|home|back/i }).first();
    if (await backToTitle.isVisible().catch(() => false)) {
      await backToTitle.click();
      await expect(page.getByRole('heading', { name: /Mighty Builders Construction/i })).toBeVisible();
    }

    monitor.assertClean();
  });

  test('supports keyboard-only menu navigation and avoids overlapping controls at narrow width', async ({ page }) => {
    const monitor = attachSessionMonitor(page);

    await page.setViewportSize({ width: 800, height: 600 });
    await gotoTitle(page);

    // Tab to Start button and activate with Enter.
    const startBtn = page.getByRole('button', { name: /start/i });
    await startBtn.focus();
    await expect(startBtn).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: /Town|Job Board|Map/i })).toBeVisible();

    // Check visible buttons on map do not overlap each other.
    const mapButtons = page.locator('button:visible');
    const count = await mapButtons.count();
    const boxes: Array<{ x: number; y: number; width: number; height: number }> = [];
    for (let i = 0; i < count; i += 1) {
      const box = await mapButtons.nth(i).boundingBox();
      if (box) boxes.push(box);
    }
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        expect(overlapX > 2 && overlapY > 2, `Buttons ${i} and ${j} overlap at 800x600`).toBe(false);
      }
    }

    monitor.assertClean();
  });
});
