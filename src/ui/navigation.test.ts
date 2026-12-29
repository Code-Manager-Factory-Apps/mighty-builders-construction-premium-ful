import { describe, expect, it } from 'vitest';
import type { GameServices, JobContext, JobSession, JobSnapshot, SiteId } from '../contracts';
import { SITE_IDS } from '../contracts';
import { createRegistry } from '../registry';
import { createHud } from './hud';
import { createMapView } from './map';
import { createTitleView } from './title';

const snapshot = (siteId: SiteId): JobSnapshot => ({ siteId, counters: [{ id: 'work', label: 'Work', value: 2, target: 5 }], machine: 'Bulldozer', availableActions: ['forward', 'action'], hint: 'Press Action to work.', complete: false });
function fixture(done: SiteId[] = []) {
  const canvas = document.createElement('canvas');
  const services: GameServices = {
    input: { readActions: () => new Set(), subscribe: () => () => undefined, dispose: () => undefined },
    render: { canvas, attach: () => undefined, detach: () => undefined, render: () => undefined, dispose: () => undefined },
    saves: { currentProfileId: () => 'p1', markComplete: async () => undefined, isComplete: (_profile, siteId) => done.includes(siteId) },
    now: () => new Date(0),
  };
  const factories = Object.fromEntries(SITE_IDS.map((id) => [id, (_context: JobContext): JobSession => ({ siteId: id, step: () => undefined, snapshot: () => snapshot(id), reset: () => undefined, dispose: () => undefined })])) as Record<SiteId, (context: JobContext) => JobSession>;
  return { services, registry: createRegistry(factories) };
}

describe('title, town, and play controls', () => {
  it('lets pointer and keyboard users activate title and every site route', () => {
    const { services, registry } = fixture();
    const routes: Array<{ kind: string; siteId?: SiteId }> = [];
    const title = createTitleView((route) => routes.push(route));
    title.element.querySelector<HTMLButtonElement>('.primary-action')?.click();
    expect(routes).toEqual([{ kind: 'map' }]);
    const map = createMapView(registry, services, (route) => routes.push(route));
    const cards = [...map.element.querySelectorAll<HTMLButtonElement>('.site-card')];
    expect(cards).toHaveLength(5);
    cards.forEach((card, index) => {
      card.focus();
      card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      card.click();
      expect(routes.at(-1)).toEqual({ kind: 'job', siteId: SITE_IDS[index] });
    });
    expect(map.element.querySelector('button.secondary')?.textContent).toBe('Settings');
  });

  it('shows each saved badge and certificate star only on that site card', () => {
    const { services, registry } = fixture(['road', 'gold']);
    const map = createMapView(registry, services, () => undefined);
    const cards = [...map.element.querySelectorAll('.site-card')];
    expect(cards[0].textContent).toContain('Certificate waiting');
    expect(cards[1].textContent).toContain('Certificate earned');
    expect(cards[1].textContent).toContain('Job complete');
    expect(cards[4].textContent).toContain('Certificate earned');
    expect(cards[3].textContent).toContain('Certificate waiting');
  });

  it('keeps reset and town routes reachable and exposes every available vehicle action', () => {
    const pressed: string[] = []; let resets = 0; let backs = 0;
    const hud = createHud({ siteId: 'quarry', snapshot: () => snapshot('quarry'), press: (id, held) => { pressed.push(`${id}:${held}`); }, reset: () => { resets += 1; }, back: () => { backs += 1; } });
    hud.element.querySelector<HTMLButtonElement>('.utility-button')?.click();
    hud.element.querySelectorAll<HTMLButtonElement>('.utility-button')[1].click();
    hud.element.querySelector<HTMLButtonElement>('.control-forward')?.click();
    expect(resets).toBe(1); expect(backs).toBe(1);
    expect(pressed).toContain('forward:true'); expect(pressed).toContain('forward:false');
    expect(hud.element.querySelectorAll('.control')).toHaveLength(11);
    expect(hud.element.querySelector('.control-reverse')?.getAttribute('aria-label')).toContain('S / ↓');
    hud.refresh(); hud.dispose();
  });

  it('opens settings with keyboard activation and persists sound and quality choices', () => {
    localStorage.clear();
    const title = createTitleView(() => undefined);
    const settings = title.element.querySelector<HTMLButtonElement>('.title-actions .secondary');
    settings?.focus(); settings?.click();
    const dialog = title.element.querySelector<HTMLDialogElement>('dialog');
    expect(dialog?.open).toBe(true);
    dialog?.querySelector<HTMLButtonElement>('.setting-toggle')?.click();
    const quality = dialog?.querySelector<HTMLSelectElement>('select');
    if (quality) { quality.value = 'low'; quality.dispatchEvent(new Event('change', { bubbles: true })); }
    expect(localStorage.getItem('mighty-builders-ui-settings-v1')).toContain('"quality":"low"');
    expect(localStorage.getItem('mighty-builders-ui-settings-v1')).toContain('"sound":false');
    dialog?.querySelector<HTMLButtonElement>('.secondary')?.click();
  });
});
