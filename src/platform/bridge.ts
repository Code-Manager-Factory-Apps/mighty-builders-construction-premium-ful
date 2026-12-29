declare global {
  interface Window {
    __TAURI_INTERNALS__?: { invoke?: <T>(command: string, args?: Record<string, unknown>) => Promise<T> };
  }
}

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window && typeof window.__TAURI_INTERNALS__?.invoke === 'function';
}

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauriDesktop()) throw new Error('Native app bridge is unavailable.');
  return window.__TAURI_INTERNALS__!.invoke!<T>(command, args);
}

export async function exportCertificate(filename: string, bytes: Uint8Array): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  if (bytes.length < 8 || bytes[0] !== 137 || bytes[1] !== 80 || bytes[2] !== 78 || bytes[3] !== 71) throw new Error('Certificate data is not a PNG image.');
  await invoke<void>('export_certificate', { filename, bytes: Array.from(bytes) });
  return true;
}

export function downloadCertificate(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function openCertificateFolder(): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  await invoke<void>('open_certificate_folder');
  return true;
}

export async function toggleFullscreen(): Promise<boolean> {
  if (isTauriDesktop()) return invoke<boolean>('toggle_fullscreen');
  if (typeof document === 'undefined') return false;
  if (document.fullscreenElement) await document.exitFullscreen();
  else await document.documentElement.requestFullscreen();
  return Boolean(document.fullscreenElement);
}
