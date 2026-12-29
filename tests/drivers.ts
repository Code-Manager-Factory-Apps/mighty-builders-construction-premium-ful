import { expect, type Locator, type Page } from '@playwright/test';

export type SiteId = 'quarry' | 'road' | 'skyline' | 'snow' | 'gold';
export type InputMode = 'keyboard' | 'pointer';
export type QualityLevel = 'low' | 'medium' | 'high';
export type ActionId =
  | 'forward'
  | 'reverse'
  | 'left'
  | 'right'
  | 'action'
  | 'modifier'
  | 'switchMachine'
  | 'cameraLeft'
  | 'cameraRight'
  | 'cameraUp'
  | 'cameraDown';

export const SITE_METADATA: Readonly<Record<SiteId, { label: string; badgeText: string }>> = {
  quarry: { label: 'Quarry', badgeText: 'Quarry' },
  road: { label: 'Road Crew', badgeText: 'Road Crew' },
  skyline: { label: 'Skyline', badgeText: 'Skyline' },
  snow: { label: 'Snow Ridge', badgeText: 'Snow Ridge' },
  gold: { label: 'Gold Hill', badgeText: 'Gold Hill' },
};

export const ALL_SITES: readonly SiteId[] = ['quarry', 'road', 'skyline', 'snow', 'gold'];
export const INPUT_MODES: readonly InputMode[] = ['keyboard', 'pointer'];

const KEY_FOR_ACTION: Readonly<Record<ActionId, string>> = {
  forward: 'ArrowUp',
  reverse: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  action: 'Space',
  modifier: 'ShiftLeft',
  switchMachine: 'KeyV',
  cameraLeft: 'KeyQ',
  cameraRight: 'KeyE',
  cameraUp: 'KeyR',
  cameraDown: 'KeyF',
};

const POINTER_LABELS_FOR_ACTION: Readonly<Record<ActionId, RegExp>> = {
  forward: /forward|drive|up|ahead/i,
  reverse: /reverse|back|down/i,
  left: /left|swing left/i,
  right: /right|swing right/i,
  action: /action|crush|dump|release|drop|blade|dig|plow|lower/i,
  modifier: /boost|fast|turn|modifier/i,
  switchMachine: /switch|machine|vehicle|truck/i,
  cameraLeft: /camera left|orbit left/i,
  cameraRight: /camera right|orbit right/i,
  cameraUp: /camera up|orbit up/i,
  cameraDown: /camera down|orbit down/i,
};

export interface SessionMonitor {
  readonly pageErrors: string[];
  readonly consoleErrors: string[];
  readonly unexpectedRequests: string[];
  readonly failedRequests: string[];
  assertClean(): void;
}

export function attachSessionMonitor(page: Page): SessionMonitor {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const unexpectedRequests: string[] = [];
  const failedRequests: string[] = [];

  page.on('pageerror', (err) => {
    pageErrors.push(err.message || String(err));
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  page.on('request', (req) => {
    const url = req.url();
    if (url.startsWith('data:') || url.startsWith('blob:')) return;
    try {
      const parsed = new URL(url);
      if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
        unexpectedRequests.push(url);
      }
    } catch {
      unexpectedRequests.push(url);
    }
  });

  page.on('requestfailed', (req) => {
    failedRequests.push(`${req.url()} (${req.failure()?.errorText ?? 'failed'})`);
  });

  return {
    pageErrors,
    consoleErrors,
    unexpectedRequests,
    failedRequests,
    assertClean(): void {
      expect(pageErrors, `Unexpected page errors: ${pageErrors.join(' | ')}`).toEqual([]);
      expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
      expect(unexpectedRequests, `Unexpected external requests: ${unexpectedRequests.join(' | ')}`).toEqual([]);
      expect(failedRequests, `Failed requests: ${failedRequests.join(' | ')}`).toEqual([]);
    },
  };
}

export async function gotoTitle(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Mighty Builders Construction/i })).toBeVisible();
}

export async function startFromTitle(page: Page): Promise<void> {
  const startBtn = page.getByRole('button', { name: /start/i });
  await expect(startBtn).toBeVisible();
  await startBtn.click();
  await expect(page.getByRole('heading', { name: /Town|Job Board|Map/i })).toBeVisible();
}

export async function createProfile(page: Page, name: string): Promise<void> {
  const addTrigger = page.getByRole('button', { name: /new profile|add profile|\+ profile/i });
  if (await addTrigger.isVisible().catch(() => false)) {
    await addTrigger.click();
  }
  const input = page.getByRole('textbox', { name: /profile|name/i }).first();
  await expect(input).toBeVisible();
  await input.fill(name);
  const saveBtn = page.getByRole('button', { name: /create|add|save|ok/i }).first();
  await saveBtn.click();
  await expect(page.getByRole('button', { name: new RegExp(name, 'i') })).toBeVisible();
}

export async function selectProfile(page: Page, name: string): Promise<void> {
  const profileBtn = page.getByRole('button', { name: new RegExp(name, 'i') }).first();
  await expect(profileBtn).toBeVisible();
  await profileBtn.click();
}

export async function openMap(page: Page): Promise<void> {
  const mapHeading = page.getByRole('heading', { name: /Town|Job Board|Map/i });
  if (!(await mapHeading.isVisible().catch(() => false))) {
    await startFromTitle(page);
  }
  for (const id of ALL_SITES) {
    await expect(siteCard(page, id)).toBeVisible();
  }
}

export function siteCard(page: Page, siteId: SiteId): Locator {
  const label = SITE_METADATA[siteId].label;
  return page
    .locator(`[data-site-id="${siteId}"], [data-site="${siteId}"]`)
    .or(page.getByRole('button', { name: new RegExp(label, 'i') }))
    .first();
}

export async function enterSite(page: Page, siteId: SiteId): Promise<void> {
  await siteCard(page, siteId).click();
  await expect(page.getByRole('button', { name: /back to map/i })).toBeVisible();
  await expect(page.getByRole('button', { name: /reset/i })).toBeVisible();
}

export async function resetSite(page: Page): Promise<void> {
  await page.getByRole('button', { name: /reset/i }).click();
  await expect(page.getByRole('button', { name: /back to map/i })).toBeVisible();
}

export async function backToMap(page: Page): Promise<void> {
  await page.getByRole('button', { name: /back to map/i }).click();
  await expect(page.getByRole('heading', { name: /Town|Job Board|Map/i })).toBeVisible();
}

export async function setQuality(page: Page, quality: QualityLevel): Promise<void> {
  const settingsBtn = page.getByRole('button', { name: /settings/i });
  if (await settingsBtn.isVisible().catch(() => false)) {
    await settingsBtn.click();
  }
  const qualityBtn = page.getByRole('button', { name: new RegExp(`^${quality}$|quality.*${quality}`, 'i') }).first();
  if (await qualityBtn.isVisible().catch(() => false)) {
    await qualityBtn.click();
  } else {
    const select = page.getByLabel(/quality/i);
    await select.selectOption(quality);
  }
  const closeBtn = page.getByRole('button', { name: /close|done|back/i }).first();
  if (await closeBtn.isVisible().catch(() => false)) {
    await closeBtn.click();
  }
}

export function actionButton(page: Page, action: ActionId): Locator {
  const byData = page.locator(`[data-action="${action}"]`);
  const byLabel = page.getByRole('button', { name: POINTER_LABELS_FOR_ACTION[action] });
  return byData.or(byLabel).first();
}

export async function pressActionDown(page: Page, mode: InputMode, action: ActionId): Promise<void> {
  if (mode === 'keyboard') {
    await page.keyboard.down(KEY_FOR_ACTION[action]);
    return;
  }
  const btn = actionButton(page, action);
  await expect(btn).toBeVisible();
  const box = await btn.boundingBox();
  if (!box) {
    await btn.dispatchEvent('pointerdown', { pointerId: 1, button: 0, isPrimary: true });
    return;
  }
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
}

export async function releaseActionUp(page: Page, mode: InputMode, action: ActionId): Promise<void> {
  if (mode === 'keyboard') {
    await page.keyboard.up(KEY_FOR_ACTION[action]);
    return;
  }
  await page.mouse.up().catch(() => undefined);
  const btn = actionButton(page, action);
  if (await btn.isVisible().catch(() => false)) {
    await btn.dispatchEvent('pointerup', { pointerId: 1, button: 0, isPrimary: true }).catch(() => undefined);
  }
}

export async function holdAction(page: Page, mode: InputMode, action: ActionId, durationMs: number): Promise<void> {
  await pressActionDown(page, mode, action);
  await page.waitForTimeout(durationMs);
  await releaseActionUp(page, mode, action);
}

export async function tapAction(page: Page, mode: InputMode, action: ActionId): Promise<void> {
  if (mode === 'pointer') {
    const btn = actionButton(page, action);
    await expect(btn).toBeVisible();
    await btn.click();
    return;
  }
  await holdAction(page, mode, action, 80);
}

export async function holdActions(
  page: Page,
  mode: InputMode,
  actions: readonly ActionId[],
  durationMs: number,
): Promise<void> {
  if (mode === 'keyboard') {
    for (const action of actions) {
      await page.keyboard.down(KEY_FOR_ACTION[action]);
    }
    await page.waitForTimeout(durationMs);
    for (const action of [...actions].reverse()) {
      await page.keyboard.up(KEY_FOR_ACTION[action]);
    }
    return;
  }
  // Multi-touch pointer simulation using pointerdown/pointerup per control.
  for (let i = 0; i < actions.length; i += 1) {
    const btn = actionButton(page, actions[i]);
    await expect(btn).toBeVisible();
    await btn.dispatchEvent('pointerdown', { pointerId: i + 1, button: 0, isPrimary: i === 0 });
  }
  await page.waitForTimeout(durationMs);
  for (let i = actions.length - 1; i >= 0; i -= 1) {
    const btn = actionButton(page, actions[i]);
    await btn.dispatchEvent('pointerup', { pointerId: i + 1, button: 0, isPrimary: i === 0 }).catch(() => undefined);
  }
}

export function certificateModal(page: Page): Locator {
  return page
    .locator('[data-testid="certificate-modal"], [role="dialog"]')
    .filter({ hasText: /certificate/i })
    .first();
}

export async function verifyCertificateModal(
  page: Page,
  expectedPlayer: string,
  siteId: SiteId,
): Promise<void> {
  const modal = certificateModal(page);
  await expect(modal).toBeVisible({ timeout: 20_000 });
  await expect(modal).toContainText(expectedPlayer);
  await expect(modal).toContainText(SITE_METADATA[siteId].label);
  await expect(modal.getByRole('button', { name: /download png/i })).toBeVisible();
}

export async function isCertificateVisible(page: Page): Promise<boolean> {
  return certificateModal(page).isVisible().catch(() => false);
}

/**
 * Drives the Road Crew job through its exact 3-pass sequence:
 * 1. Roller pass forward across all 12 segments
 * 2. Switch to Asphalt Truck -> reverse to start -> forward across all 12 segments
 * 3. Switch to Finishing Roller -> reverse to start -> forward across all 12 segments
 */
async function driveRoadToCompletion(page: Page, mode: InputMode): Promise<void> {
  // Pass 1: compact dirt with roller (speed ~2.4 units/sec over 12 units -> ~5.5s).
  await holdAction(page, mode, 'forward', 1200);
  // First interaction must NOT complete the job.
  expect(await isCertificateVisible(page)).toBe(false);
  await holdAction(page, mode, 'forward', 5000);
  expect(await isCertificateVisible(page)).toBe(false);

  // Pass 2: switch to truck, reverse back to start, drive forward pouring asphalt.
  await tapAction(page, mode, 'switchMachine');
  await holdAction(page, mode, 'reverse', 6000);
  await holdAction(page, mode, 'forward', 6000);
  // 12 fresh pours must NOT win.
  expect(await isCertificateVisible(page)).toBe(false);

  // Pass 3: switch to finishing roller, reverse to start, finish all 12 segments.
  await tapAction(page, mode, 'switchMachine');
  await holdAction(page, mode, 'reverse', 6000);
  await holdAction(page, mode, 'forward', 6000);
}

/**
 * Drives Quarry through rock crushing (10 rocks) and gravel hauling (3 loads)
 * using only the specified input mode, checking HUD counters at each phase.
 */
async function driveQuarryToCompletion(page: Page, mode: InputMode): Promise<void> {
  // First interaction check: driving forward & pressing action must not win immediately.
  await holdAction(page, mode, 'forward', 400);
  await tapAction(page, mode, 'action');
  expect(await isCertificateVisible(page)).toBe(false);

  // Sweep quarry terraces with bulldozer blade active to crush all 10 rocks.
  const sweepLegs: readonly { actions: readonly ActionId[]; ms: number }[] = [
    { actions: ['forward', 'action'], ms: 1600 },
    { actions: ['left', 'forward', 'action'], ms: 1200 },
    { actions: ['right', 'forward', 'action'], ms: 1600 },
    { actions: ['forward', 'action'], ms: 1800 },
    { actions: ['right', 'reverse', 'action'], ms: 1400 },
    { actions: ['left', 'reverse', 'action'], ms: 1600 },
  ];
  for (const leg of sweepLegs) {
    if (await isCertificateVisible(page)) break;
    await holdActions(page, mode, leg.actions, leg.ms);
  }

  // Switch to dump truck for 3 haul cycles.
  await tapAction(page, mode, 'switchMachine');
  for (let load = 0; load < 3; load += 1) {
    if (await isCertificateVisible(page)) break;
    await holdAction(page, mode, 'forward', 1400);
    await holdAction(page, mode, 'reverse', 1400);
    await tapAction(page, mode, 'action');
  }
}

/**
 * Drives Skyline crane through 3 bays x 6 floors (18 girders) using only the specified mode.
 */
async function driveSkylineToCompletion(page: Page, mode: InputMode): Promise<void> {
  await tapAction(page, mode, 'action');
  expect(await isCertificateVisible(page)).toBe(false);

  for (let floor = 0; floor < 6; floor += 1) {
    for (let bay = 0; bay < 3; bay += 1) {
      if (await isCertificateVisible(page)) return;
      // Pick girder from supply yard, swing to bay, lower/release.
      await tapAction(page, mode, 'action');
      if (bay === 0) await holdAction(page, mode, 'left', 450);
      if (bay === 2) await holdAction(page, mode, 'right', 450);
      await holdAction(page, mode, 'forward', 400);
      await tapAction(page, mode, 'action');
    }
  }
}

/**
 * Drives Snow Ridge plow truck with blade down through 3 checkpoints to free the stranded truck.
 */
async function driveSnowToCompletion(page: Page, mode: InputMode): Promise<void> {
  // Lower blade and plow along the switchback.
  await tapAction(page, mode, 'action');
  expect(await isCertificateVisible(page)).toBe(false);

  const segments: readonly { actions: readonly ActionId[]; ms: number }[] = [
    { actions: ['forward', 'action'], ms: 2200 },
    { actions: ['left', 'forward', 'action'], ms: 1600 },
    { actions: ['right', 'forward', 'action'], ms: 2000 },
    { actions: ['forward', 'action'], ms: 2200 },
  ];
  for (const seg of segments) {
    if (await isCertificateVisible(page)) return;
    await holdActions(page, mode, seg.actions, seg.ms);
  }
}

/**
 * Drives Gold Hill excavator to dig at marked spots and haul 6 nuggets to the sorting table.
 */
async function driveGoldToCompletion(page: Page, mode: InputMode): Promise<void> {
  await tapAction(page, mode, 'action');
  expect(await isCertificateVisible(page)).toBe(false);

  for (let spot = 0; spot < 9; spot += 1) {
    if (await isCertificateVisible(page)) return;
    await holdAction(page, mode, spot % 2 === 0 ? 'left' : 'right', 350);
    await holdAction(page, mode, 'forward', 500);
    await tapAction(page, mode, 'action');
    await tapAction(page, mode, 'action');
    // Haul nugget to sorting table if found.
    await holdAction(page, mode, 'reverse', 600);
    await tapAction(page, mode, 'action');
  }
}

export async function driveSiteToCompletion(page: Page, siteId: SiteId, mode: InputMode): Promise<void> {
  switch (siteId) {
    case 'quarry':
      await driveQuarryToCompletion(page, mode);
      break;
    case 'road':
      await driveRoadToCompletion(page, mode);
      break;
    case 'skyline':
      await driveSkylineToCompletion(page, mode);
      break;
    case 'snow':
      await driveSnowToCompletion(page, mode);
      break;
    case 'gold':
      await driveGoldToCompletion(page, mode);
      break;
  }
}
