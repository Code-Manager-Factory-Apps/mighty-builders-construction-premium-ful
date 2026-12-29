import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import {
  attachSessionMonitor,
  createProfile,
  driveSiteToCompletion,
  enterSite,
  gotoTitle,
  openMap,
  verifyCertificateModal,
} from './drivers';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

test.describe('Certificate PNG export (standalone web fallback)', () => {
  test('exports a valid non-empty PNG certificate without Tauri globals', async ({ page }) => {
    const monitor = attachSessionMonitor(page);

    await gotoTitle(page);

    const hasTauriGlobals = await page.evaluate(() => '__TAURI_INTERNALS__' in window);
    expect(hasTauriGlobals).toBe(false);

    const hasProfileInput = await page
      .getByRole('button', { name: /new profile|add profile|\+ profile/i })
      .isVisible()
      .catch(() => false);
    const playerName = hasProfileInput ? 'Fatema' : '';
    if (hasProfileInput) {
      await createProfile(page, playerName);
    }

    await openMap(page);
    await enterSite(page, 'road');
    await driveSiteToCompletion(page, 'road', 'keyboard');
    await verifyCertificateModal(page, playerName, 'road');

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /download png/i }).click();
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toMatch(/\.png$/i);
    const filePath = await download.path();
    expect(filePath).not.toBeNull();

    const bytes = await readFile(filePath!);
    expect(bytes.length).toBeGreaterThan(512);
    expect(bytes.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);

    // Parse IHDR chunk to verify valid non-trivial image dimensions.
    const ihdrType = bytes.subarray(12, 16).toString('ascii');
    expect(ihdrType).toBe('IHDR');
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    expect(width).toBeGreaterThanOrEqual(600);
    expect(height).toBeGreaterThanOrEqual(400);

    monitor.assertClean();
  });
});
