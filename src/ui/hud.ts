import type { ActionId, JobSnapshot, RouteView, SiteId } from '../contracts';
import { closeSettingsDialog, createSettingsDialog, showSettingsDialog } from './settings';

const controls: ReadonlyArray<Readonly<{ id: ActionId; label: string; key: string }>> = [
  { id: 'forward', label: 'Forward', key: 'W / ↑' }, { id: 'reverse', label: 'Reverse', key: 'S / ↓' },
  { id: 'left', label: 'Steer left', key: 'A / ←' }, { id: 'right', label: 'Steer right', key: 'D / →' },
  { id: 'action', label: 'Action', key: 'Space' }, { id: 'modifier', label: 'Boost / turn mode', key: 'Shift' },
  { id: 'switchMachine', label: 'Switch machine', key: 'V / Tab' }, { id: 'cameraLeft', label: 'Camera left', key: 'Q' },
  { id: 'cameraRight', label: 'Camera right', key: 'E' }, { id: 'cameraUp', label: 'Camera up', key: 'R' }, { id: 'cameraDown', label: 'Camera down', key: 'F' },
];

export type HudOptions = Readonly<{
  siteId: SiteId;
  snapshot: () => JobSnapshot;
  press: (action: ActionId, held: boolean) => void;
  reset: () => void;
  back: () => void;
}>;

export interface HudView extends RouteView { refresh(): void }

export function createHud(options: HudOptions): HudView {
  const element = document.createElement('section'); element.className = 'play-hud';
  const status = document.createElement('header'); status.className = 'play-status';
  const title = document.createElement('h1'); title.textContent = options.siteId;
  const machine = document.createElement('p'); machine.className = 'machine-label';
  const counters = document.createElement('ul'); counters.className = 'objective-list'; counters.setAttribute('aria-label', 'Job progress');
  const hint = document.createElement('p'); hint.className = 'play-hint'; hint.setAttribute('aria-live', 'polite');
  status.append(title, machine, counters, hint);
  const deck = document.createElement('nav'); deck.className = 'action-deck'; deck.setAttribute('aria-label', 'Vehicle controls');
  const actionButtons = new Map<ActionId, HTMLButtonElement>();
  for (const control of controls) {
    const button = document.createElement('button'); button.type = 'button'; button.className = `control control-${control.id}`;
    button.textContent = control.label; button.setAttribute('aria-label', `${control.label}, ${control.key}`); button.title = control.key;
    const down = (event: PointerEvent): void => { if (!button.disabled) { event.preventDefault(); button.setPointerCapture?.(event.pointerId); options.press(control.id, true); } };
    const up = (): void => options.press(control.id, false);
    button.addEventListener('pointerdown', down); button.addEventListener('pointerup', up); button.addEventListener('pointercancel', up); button.addEventListener('lostpointercapture', up);
    button.addEventListener('click', () => { options.press(control.id, true); options.press(control.id, false); });
    actionButtons.set(control.id, button); deck.append(button);
  }
  const toolbar = document.createElement('div'); toolbar.className = 'play-toolbar';
  const reset = document.createElement('button'); reset.type = 'button'; reset.className = 'utility-button'; reset.textContent = 'Reset job'; reset.addEventListener('click', options.reset);
  const back = document.createElement('button'); back.type = 'button'; back.className = 'utility-button'; back.textContent = 'Town map'; back.addEventListener('click', options.back);
  const settings = document.createElement('button'); settings.type = 'button'; settings.className = 'utility-button'; settings.textContent = 'Settings';
  toolbar.append(reset, back, settings);
  const dialog = createSettingsDialog(() => settings.focus());
  settings.addEventListener('click', () => showSettingsDialog(dialog));
  element.append(status, deck, toolbar, dialog);
  const refresh = (): void => {
    const snapshot = options.snapshot();
    title.textContent = options.siteId.replace(/^./, (letter) => letter.toUpperCase());
    machine.textContent = snapshot.machine;
    hint.textContent = snapshot.hint;
    counters.replaceChildren(...snapshot.counters.map((counter) => {
      const item = document.createElement('li'); item.textContent = counter.target === undefined ? `${counter.label}: ${counter.value}` : `${counter.label}: ${counter.value} / ${counter.target}`; return item;
    }));
    for (const [id, button] of actionButtons) button.disabled = snapshot.availableActions.length > 0 && !snapshot.availableActions.includes(id);
  };
  refresh();
  return { element, refresh, dispose: () => { for (const id of actionButtons.keys()) options.press(id, false); closeSettingsDialog(dialog); } };
}
