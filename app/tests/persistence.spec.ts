import { expect, test } from '@playwright/test';
import {
  attachSessionMonitor,
  createProfile,
  driveSiteToCompletion,
  enterSite,
  gotoTitle,
  openMap,
  selectProfile,
  setQuality,
  siteCard,
  verifyCertificateModal,
} from './drivers';

const SAVE_KEY = 'mighty-builders:saves';

test.describe('Persistence, multi-profile isolation, and save safety', () => {
  test('persists progress, certificates, and settings across reload and isolates up to 4 profiles', async ({ page }) => {
    const monitor = attachSessionMonitor(page);

    await gotoTitle(page);
    await createProfile(page, 'Fatema');
    await createProfile(page, 'Zayd');
    await createProfile(page, 'Amina');
    await createProfile(page, 'Omar');

    // Attempt to create a 5th profile: must be rejected (max 4 profiles).
    const addTrigger = page.getByRole('button', { name: /new profile|add profile|\+ profile/i });
    if (await addTrigger.isVisible().catch(() => false)) {
      const disabled = await addTrigger.isDisabled().catch(() => false);
      if (!disabled) {
        await addTrigger.click();
        const input = page.getByRole('textbox', { name: /profile|name/i }).first();
        if (await input.isVisible().catch(() => false)) {
          await input.fill('FifthPlayer');
          await page.getByRole('button', { name: /create|add|save|ok/i }).first().click();
        }
      }
      await expect(page.getByRole('button', { name: /FifthPlayer/i })).toHaveCount(0);
    }

    // Complete Road Crew as Fatema and persist Low quality setting.
    await selectProfile(page, 'Fatema');
    await setQuality(page, 'low');
    await openMap(page);
    await enterSite(page, 'road');
    await driveSiteToCompletion(page, 'road', 'keyboard');
    await verifyCertificateModal(page, 'Fatema', 'road');

    // Reload the app and verify Fatema's progress + certificate + settings survive.
    await page.reload();
    await expect(page.getByRole('heading', { name: /Mighty Builders Construction/i })).toBeVisible();
    await selectProfile(page, 'Fatema');
    await openMap(page);
    await expect(siteCard(page, 'road')).toContainText(/earned|done|★|⭐/i);

    // Switch to Zayd and verify Zayd's map is completely clean (isolated save).
    await page.goto('/');
    await selectProfile(page, 'Zayd');
    await openMap(page);
    const zaydRoadText = await siteCard(page, 'road').textContent();
    expect(zaydRoadText ?? '').not.toMatch(/earned|★|⭐/i);

    // Verify saved JSON structure holds at most 4 profiles and Fatema has 1 road certificate.
    const savedRaw = await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY);
    expect(savedRaw).not.toBeNull();
    const saved = JSON.parse(savedRaw!) as {
      version: number;
      profiles: Array<{ name: string; certificates: Array<{ siteId: string }> }>;
      settings: { quality: string };
    };
    expect(saved.profiles.length).toBeLessThanOrEqual(4);
    expect(saved.settings.quality).toBe('low');
    const fatema = saved.profiles.find((p) => p.name === 'Fatema');
    expect(fatema?.certificates.filter((c) => c.siteId === 'road').length).toBe(1);

    monitor.assertClean();
  });

  test('handles malformed and newer-version save payloads safely without crashing', async ({ page }) => {
    const monitor = attachSessionMonitor(page);

    await page.addInitScript((key) => {
      localStorage.setItem(key, '{not-valid-json');
    }, SAVE_KEY);

    await gotoTitle(page);
    await openMap(page);

    // Verify newer-version payload does not crash the app.
    await page.evaluate((key) => {
      localStorage.setItem(
        key,
        JSON.stringify({ version: 999, profiles: [], settings: { sound: true, quality: 'high' }, currentProfileId: 'future' }),
      );
    }, SAVE_KEY);

    await page.reload();
    await expect(page.getByRole('heading', { name: /Mighty Builders Construction/i })).toBeVisible();

    monitor.assertClean();
  });
});
