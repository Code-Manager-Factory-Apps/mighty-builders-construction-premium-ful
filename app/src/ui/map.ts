import type { GameServices, JobDefinition, RouteView, SiteId } from '../contracts';
import { closeSettingsDialog, createSettingsDialog, showSettingsDialog } from './settings';

const descriptions: Readonly<Record<SiteId, string>> = {
  quarry: 'Crush big rocks and haul gravel.', road: 'Smooth a winding road for the town.', skyline: 'Lift girders to build a tall tower.',
  snow: 'Clear the ridge and help a delivery truck.', gold: 'Dig for nuggets and bring them home.',
};

export function createMapView(registry: readonly JobDefinition[], services: GameServices, go: (route: { kind: 'title' } | { kind: 'job'; siteId: SiteId }) => void): RouteView {
  const element = document.createElement('section'); element.className = 'screen town-screen';
  const panel = document.createElement('div'); panel.className = 'panel town-panel';
  const top = document.createElement('header'); top.className = 'town-heading';
  const copy = document.createElement('div');
  const eyebrow = document.createElement('p'); eyebrow.className = 'eyebrow'; eyebrow.textContent = 'Your next big adventure';
  const title = document.createElement('h1'); title.textContent = 'Town Job Board';
  const intro = document.createElement('p'); intro.textContent = 'Choose a worksite and lend a hand.';
  copy.append(eyebrow, title, intro);
  const settings = document.createElement('button'); settings.type = 'button'; settings.className = 'secondary'; settings.textContent = 'Settings';
  top.append(copy, settings);
  const cards = document.createElement('div'); cards.className = 'site-grid'; cards.setAttribute('aria-label', 'Construction sites');
  const profile = services.saves.currentProfileId();
  for (const job of registry) {
    const done = services.saves.isComplete(profile, job.id);
    const card = document.createElement('button'); card.type = 'button'; card.className = 'site-card';
    card.setAttribute('aria-label', `${job.label}. ${done ? 'Completed, certificate earned.' : 'Not completed yet.'} ${descriptions[job.id]}`);
    const art = document.createElement('span'); art.className = 'site-art'; art.style.setProperty('--site-art', `url("${job.illustration.replace(/["\\\n\r]/g, '')}")`); art.setAttribute('aria-hidden', 'true');
    const artIcon = document.createElement('span'); artIcon.className = 'site-emoji'; artIcon.textContent = job.icon; art.append(artIcon);
    const content = document.createElement('span'); content.className = 'site-card-copy';
    const name = document.createElement('strong'); name.textContent = job.label;
    const description = document.createElement('span'); description.textContent = descriptions[job.id];
    const status = document.createElement('span'); status.className = done ? 'site-status complete' : 'site-status';
    status.textContent = done ? '✓ Job complete' : 'Ready to visit';
    content.append(name, description, status);
    const star = document.createElement('span'); star.className = 'certificate-star'; star.textContent = done ? '★ Certificate earned' : 'Certificate waiting';
    star.setAttribute('aria-label', done ? 'Certificate earned' : 'No certificate yet');
    card.append(art, content, star);
    card.addEventListener('click', () => go({ kind: 'job', siteId: job.id }));
    cards.append(card);
  }
  const footer = document.createElement('footer'); footer.className = 'town-footer';
  const back = document.createElement('button'); back.type = 'button'; back.className = 'secondary'; back.textContent = 'Back to title'; back.addEventListener('click', () => go({ kind: 'title' }));
  footer.append(back);
  const dialog = createSettingsDialog(() => settings.focus());
  settings.addEventListener('click', () => showSettingsDialog(dialog));
  panel.append(top, cards, footer); element.append(panel, dialog);
  return { element, dispose: () => closeSettingsDialog(dialog) };
}
