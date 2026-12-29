import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadCertificate, exportCertificate, isTauriDesktop, openCertificateFolder, toggleFullscreen } from './bridge';

describe('platform bridge browser fallback', () => {
  afterEach(() => { delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__; vi.restoreAllMocks(); });

  it('detects a standalone browser without Tauri globals', async () => {
    expect(isTauriDesktop()).toBe(false);
    expect(await exportCertificate('certificate.png', new Uint8Array())).toBe(false);
    expect(await openCertificateFolder()).toBe(false);
  });

  it('uses the browser download path without native globals', () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:certificate');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    downloadCertificate(new Blob(['png']), 'certificate.png');
    expect(click).toHaveBeenCalledOnce();
  });

  it('uses browser fullscreen APIs when available', async () => {
    const request = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(document.documentElement, 'requestFullscreen', { configurable: true, value: request });
    const result = await toggleFullscreen();
    expect(request).toHaveBeenCalledOnce();
    expect(result).toBe(false);
  });
});
