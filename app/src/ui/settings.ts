export type GameSettings = Readonly<{ sound: boolean; quality: 'high' | 'medium' | 'low' }>;

const KEY = 'mighty-builders-ui-settings-v1';
const defaults: GameSettings = { sound: true, quality: 'high' };

export function readSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaults;
    const data: unknown = JSON.parse(raw);
    if (typeof data !== 'object' || data === null) return defaults;
    const value = data as Partial<GameSettings>;
    return { sound: typeof value.sound === 'boolean' ? value.sound : defaults.sound,
      quality: value.quality === 'medium' || value.quality === 'low' || value.quality === 'high' ? value.quality : defaults.quality };
  } catch { return defaults; }
}

export function writeSettings(settings: GameSettings): void {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* Settings remain usable for this visit. */ }
}

export function showSettingsDialog(dialog: HTMLDialogElement): void {
  if (dialog.open) return;
  if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
}

export function closeSettingsDialog(dialog: HTMLDialogElement): void {
  if (!dialog.open) return;
  if (typeof dialog.close === 'function') dialog.close(); else dialog.removeAttribute('open');
}

export function createSettingsDialog(onClose: () => void): HTMLDialogElement {
  const dialog = document.createElement('dialog');
  dialog.className = 'settings-dialog';
  dialog.setAttribute('aria-labelledby', 'settings-title');
  const heading = document.createElement('h2');
  heading.id = 'settings-title';
  heading.textContent = 'Settings';
  const state = readSettings();
  const sound = document.createElement('button');
  sound.type = 'button';
  sound.className = 'setting-toggle';
  sound.setAttribute('aria-pressed', String(state.sound));
  const updateSound = (): void => { sound.textContent = `Sound: ${state.sound ? 'On' : 'Off'}`; };
  updateSound();
  sound.addEventListener('click', () => {
    const next = { ...readSettings(), sound: sound.getAttribute('aria-pressed') !== 'true' };
    writeSettings(next); sound.setAttribute('aria-pressed', String(next.sound)); sound.textContent = `Sound: ${next.sound ? 'On' : 'Off'}`;
  });
  const label = document.createElement('label');
  label.htmlFor = 'quality-setting';
  label.textContent = 'Visual quality';
  const quality = document.createElement('select');
  quality.id = 'quality-setting';
  quality.name = 'quality';
  for (const value of ['high', 'medium', 'low'] as const) {
    const option = document.createElement('option'); option.value = value;
    option.textContent = value[0].toUpperCase() + value.slice(1); option.selected = state.quality === value; quality.append(option);
  }
  quality.addEventListener('change', () => writeSettings({ ...readSettings(), quality: quality.value as GameSettings['quality'] }));
  const close = document.createElement('button'); close.type = 'button'; close.className = 'secondary'; close.textContent = 'Done';
  close.addEventListener('click', () => { closeSettingsDialog(dialog); onClose(); });
  dialog.append(heading, sound, label, quality, close);
  dialog.addEventListener('click', (event) => { if (event.target === dialog) { closeSettingsDialog(dialog); onClose(); } });
  return dialog;
}
