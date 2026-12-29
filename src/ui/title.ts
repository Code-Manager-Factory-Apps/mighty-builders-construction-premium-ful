import type { RouteView } from '../contracts';
import { closeSettingsDialog, createSettingsDialog, showSettingsDialog } from './settings';

export function createTitleView(go: (route: { kind: 'map' }) => void): RouteView {
  const element = document.createElement('section'); element.className = 'screen title-screen';
  const scene = document.createElement('div'); scene.className = 'title-diorama'; scene.setAttribute('role', 'img');
  scene.setAttribute('aria-label', 'A sunny construction town with hills, a road, and friendly yellow building machines');
  const sun = document.createElement('span'); sun.className = 'diorama-sun'; sun.setAttribute('aria-hidden', 'true');
  const hill = document.createElement('span'); hill.className = 'diorama-hill'; hill.setAttribute('aria-hidden', 'true');
  const truck = document.createElement('span'); truck.className = 'diorama-truck'; truck.textContent = '🚜'; truck.setAttribute('aria-hidden', 'true');
  scene.append(sun, hill, truck);
  const panel = document.createElement('div'); panel.className = 'panel title-panel';
  const eyebrow = document.createElement('p'); eyebrow.className = 'eyebrow'; eyebrow.textContent = 'A little town with big plans';
  const title = document.createElement('h1'); title.textContent = 'Mighty Builders Construction';
  const intro = document.createElement('p'); intro.className = 'title-intro'; intro.textContent = 'Choose a machine, roll into town, and help every neighborhood shine.';
  const start = document.createElement('button'); start.type = 'button'; start.className = 'primary-action'; start.textContent = 'Start building';
  start.addEventListener('click', () => go({ kind: 'map' }));
  const settings = document.createElement('button'); settings.type = 'button'; settings.className = 'secondary'; settings.textContent = 'Settings';
  const nav = document.createElement('div'); nav.className = 'title-actions'; nav.append(start, settings);
  panel.append(eyebrow, title, intro, nav);
  const dialog = createSettingsDialog(() => settings.focus());
  element.append(scene, panel, dialog);
  const showSettings = (): void => showSettingsDialog(dialog);
  settings.addEventListener('click', showSettings);
  return { element, dispose: () => closeSettingsDialog(dialog) };
}
