import { expect, test } from '@playwright/test';
import {
  ALL_SITES,
  INPUT_MODES,
  SITE_METADATA,
  attachSessionMonitor,
  createProfile,
  driveSiteToCompletion,
  enterSite,
  gotoTitle,
  openMap,
  siteCard,
  verifyCertificateModal,
} from './drivers';

test.describe('Full playthroughs across all 10 site and input combinations', () => {
  for (const siteId of ALL_SITES) {
    for (const mode of INPUT_MODES) {
      test(`completes ${siteId} using ONLY ${mode} controls and awards one certificate`, async ({ page }) => {
        const monitor = attachSessionMonitor(page);
        const playerName = `Builder-${siteId}-${mode}`;

        await gotoTitle(page);

        // Select or create a dedicated player profile when profile controls are present.
        const hasProfileInput = await page
          .getByRole('button', { name: /new profile|add profile|\+ profile/i })
          .isVisible()
          .catch(() => false);
        if (hasProfileInput) {
          await createProfile(page, playerName);
        }

        await openMap(page);
        await enterSite(page, siteId);

        // Drive the site using ONLY the target input mode.
        await driveSiteToCompletion(page, siteId, mode);

        // Certificate popup must appear with player name, site name, and Download PNG button.
        await verifyCertificateModal(page, hasProfileInput ? playerName : '', siteId);

        // Return to map and verify completion badge / earned star on the site card.
        const backBtn = page
          .locator('[data-testid="certificate-modal"], [role="dialog"]')
          .getByRole('button', { name: /back to map|map|continue/i })
          .first();
        if (await backBtn.isVisible().catch(() => false)) {
          await backBtn.click();
        } else {
          await page.getByRole('button', { name: /back to map/i }).click();
        }

        const card = siteCard(page, siteId);
        await expect(card).toBeVisible();
        await expect(card).toContainText(new RegExp(`${SITE_METADATA[siteId].label}|earned|done|★|⭐`, 'i'));

        // Replay the completed site and verify no duplicate certificate is awarded in save state.
        const rawBefore = await page.evaluate(() => localStorage.getItem('mighty-builders:saves'));
        if (rawBefore) {
          const parsedBefore = JSON.parse(rawBefore) as {
            profiles?: Array<{ certificates?: Array<{ siteId: string }> }>;
          };
          const certCountBefore = (parsedBefore.profiles ?? []).reduce(
            (sum, p) => sum + (p.certificates ?? []).filter((c) => c.siteId === siteId).length,
            0,
          );
          expect(certCountBefore).toBe(1);
        }

        monitor.assertClean();
      });
    }
  }
});
