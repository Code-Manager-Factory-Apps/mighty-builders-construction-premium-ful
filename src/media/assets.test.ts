// @ts-expect-error Node built-in available in Vitest runner without @types/node
import { readFileSync } from 'node:fs';
// @ts-expect-error Node built-in available in Vitest runner without @types/node
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getAtlasFrame,
  isLocalAssetUrl,
  loadArtBundle,
  loadManifest,
  resolveAssetUrl,
  validateManifest,
  type ArtManifest,
} from './assets';
import {
  createAudioController,
  type AudioContextLike,
  type AudioNodeLike,
  type GainNodeLike,
  type GainParamLike,
  type OscillatorNodeLike,
} from './audio';

const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
const ART_DIR = resolve(cwd, 'public/art');

function readAscii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.slice(start, end));
}

function readImageDimensions(buf: Uint8Array, mimeType: string): { width: number; height: number; colorType?: number } {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (mimeType === 'image/png') {
    const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    expect(Array.from(buf.slice(0, 8))).toEqual(pngMagic);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    const colorType = buf[25];
    return { width, height, colorType };
  }
  if (mimeType === 'image/webp') {
    expect(readAscii(buf, 0, 4)).toBe('RIFF');
    expect(readAscii(buf, 8, 12)).toBe('WEBP');
    const chunk = readAscii(buf, 12, 16);
    if (chunk === 'VP8 ') {
      const width = view.getUint16(26, true) & 0x3fff;
      const height = view.getUint16(28, true) & 0x3fff;
      return { width, height };
    }
    if (chunk === 'VP8L') {
      const bits = view.getUint32(21, true);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return { width, height };
    }
    if (chunk === 'VP8X') {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { width, height };
    }
  }
  throw new Error(`Unsupported image header for ${mimeType}`);
}

function createMockAudioContext() {
  const oscillators: Array<OscillatorNodeLike & { started: boolean; stopped: boolean; disconnected: boolean }> = [];
  const gains: Array<GainNodeLike & { disconnected: boolean }> = [];
  let closed = false;
  let currentTime = 1.0;

  function makeParam(initial: number): GainParamLike {
    const param: GainParamLike = {
      value: initial,
      setValueAtTime(v: number) {
        param.value = v;
      },
      linearRampToValueAtTime(v: number) {
        param.value = v;
      },
      exponentialRampToValueAtTime(v: number) {
        param.value = v;
      },
    };
    return param;
  }

  const destination: AudioNodeLike = {
    connect(dest) {
      return dest;
    },
    disconnect() {},
  };

  const context: AudioContextLike = {
    get currentTime() {
      return currentTime;
    },
    state: 'running',
    destination,
    async resume() {},
    async close() {
      closed = true;
    },
    createGain() {
      const node: GainNodeLike & { disconnected: boolean } = {
        gain: makeParam(1),
        disconnected: false,
        connect(dest) {
          return dest;
        },
        disconnect() {
          node.disconnected = true;
        },
      };
      gains.push(node);
      return node;
    },
    createOscillator() {
      const osc: OscillatorNodeLike & { started: boolean; stopped: boolean; disconnected: boolean } = {
        type: 'sine',
        frequency: makeParam(440),
        onended: null,
        started: false,
        stopped: false,
        disconnected: false,
        connect(dest) {
          return dest;
        },
        disconnect() {
          osc.disconnected = true;
        },
        start() {
          osc.started = true;
        },
        stop() {
          osc.stopped = true;
        },
      };
      oscillators.push(osc);
      return osc;
    },
  };

  return {
    context,
    oscillators,
    gains,
    isClosed: () => closed,
    advanceTime: (sec: number) => {
      currentTime += sec;
    },
  };
}

describe('art manifest and offline asset loader', () => {
  const rawManifest = JSON.parse(readFileSync(resolve(ART_DIR, 'manifest.json'), 'utf8')) as unknown;

  it('validates manifest and verifies every file decodes offline with exact dimensions', async () => {
    const manifest: ArtManifest = validateManifest(rawManifest);

    for (const [key, entry] of Object.entries(manifest.assets)) {
      const fileBuf = readFileSync(resolve(ART_DIR, entry.path));
      expect(fileBuf.byteLength, `${key} byteLength`).toBe(entry.bytes);
      const dims = readImageDimensions(fileBuf, entry.mimeType);
      expect(dims.width, `${key} width`).toBe(entry.width);
      expect(dims.height, `${key} height`).toBe(entry.height);
      if (entry.path === 'border.png' || entry.path === 'seal.png' || entry.path === 'icons.png') {
        expect(dims.colorType, `${key} must be RGBA PNG`).toBe(6);
      }
    }

    const fetchedUrls: string[] = [];
    const bundle = await loadArtBundle({
      fetcher: async (url) => {
        fetchedUrls.push(url);
        return new Response(JSON.stringify(manifest), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
      decodeImage: async (url) => {
        const filename = url.replace('./art/', '');
        const entry = Object.values(manifest.assets).find((item) => item.path === filename);
        if (!entry) throw new Error(`Missing manifest entry for ${url}`);
        const buf = readFileSync(resolve(ART_DIR, entry.path));
        const dims = readImageDimensions(buf, entry.mimeType);
        return {
          width: dims.width,
          height: dims.height,
          source: {} as HTMLImageElement,
        };
      },
    });

    expect(fetchedUrls).toEqual(['./art/manifest.json']);
    expect(bundle.assets.size).toBe(Object.keys(manifest.assets).length);
    expect(bundle.get('title').width).toBe(1280);
    expect(bundle.get('border').height).toBe(850);
    bundle.dispose();
  });

  it('rejects external URLs and resolves local asset paths safely', async () => {
    expect(isLocalAssetUrl('./art/title.webp')).toBe(true);
    expect(isLocalAssetUrl('https://cdn.example.com/title.webp')).toBe(false);
    expect(isLocalAssetUrl('//cdn.example.com/title.webp')).toBe(false);
    expect(() => resolveAssetUrl('https://cdn.example.com/evil.png')).toThrow();
    await expect(loadManifest(fetch, 'https://cdn.example.com/manifest.json')).rejects.toThrow();
  });

  it('crops every atlas icon frame cleanly without overlap or out-of-bounds', () => {
    const manifest = validateManifest(rawManifest);
    const frameNames = Object.keys(manifest.atlas.frames);
    expect(frameNames).toEqual([
      'sound-on',
      'sound-off',
      'star',
      'badge',
      'reset',
      'fullscreen',
      'gear',
      'folder',
    ]);

    const seenCells = new Set<string>();
    for (const name of frameNames) {
      const rect = getAtlasFrame(manifest, name);
      expect(rect.w).toBe(128);
      expect(rect.h).toBe(128);
      expect(rect.u0).toBeGreaterThanOrEqual(0);
      expect(rect.v0).toBeGreaterThanOrEqual(0);
      expect(rect.u1).toBeLessThanOrEqual(1);
      expect(rect.v1).toBeLessThanOrEqual(1);
      const cellKey = `${rect.x},${rect.y}`;
      expect(seenCells.has(cellKey)).toBe(false);
      seenCells.add(cellKey);
    }

    expect(() => getAtlasFrame(manifest, 'nonexistent')).toThrow();
  });
});

describe('procedural WebAudio controller', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not stack music or engine oscillators across repeated visits', () => {
    const mock = createMockAudioContext();
    const intervalSpy = vi.spyOn(globalThis, 'setInterval');
    const audio = createAudioController({
      createContext: () => mock.context,
      musicStepMs: 200,
    });

    // Simulate repeated visits calling startMusic() multiple times
    audio.startMusic();
    audio.startMusic();
    audio.startMusic();
    expect(audio.isMusicPlaying()).toBe(true);
    expect(intervalSpy).toHaveBeenCalledTimes(1);

    const oscCountAfterStart = mock.oscillators.length;
    vi.advanceTimersByTime(400);
    const oscInTwoSteps = mock.oscillators.length - oscCountAfterStart;
    expect(oscInTwoSteps).toBe(3);

    // Advancing another 400ms (2 steps) should produce the exact same count (no stacking)
    const beforeNextTwoSteps = mock.oscillators.length;
    vi.advanceTimersByTime(400);
    expect(mock.oscillators.length - beforeNextTwoSteps).toBe(oscInTwoSteps);

    // Repeated setEngineActive(true) reuses the same engine oscillator
    const beforeEngine = mock.oscillators.length;
    audio.setEngineActive(true, 0.2);
    audio.setEngineActive(true, 0.6);
    audio.setEngineActive(true, 0.9);
    expect(mock.oscillators.length - beforeEngine).toBe(1);

    audio.dispose();
    expect(audio.isMusicPlaying()).toBe(false);
    expect(audio.getActiveNodeCount()).toBe(0);
    expect(mock.isClosed()).toBe(true);
  });

  it('silences every channel when muted and blocks new sounds until unmuted', () => {
    const mock = createMockAudioContext();
    const audio = createAudioController({
      createContext: () => mock.context,
      musicStepMs: 200,
    });

    audio.startMusic();
    audio.setEngineActive(true, 0.5);
    const gainsBeforeMute = audio.getChannelGains();
    expect(gainsBeforeMute.master).toBeGreaterThan(0);
    expect(gainsBeforeMute.music).toBeGreaterThan(0);
    expect(gainsBeforeMute.sfx).toBeGreaterThan(0);

    audio.setMuted(true);
    expect(audio.isMuted()).toBe(true);
    expect(audio.getChannelGains()).toEqual({ master: 0, music: 0, sfx: 0 });

    const oscCountWhileMuted = mock.oscillators.length;
    audio.playSfx('win');
    audio.playSfx('crush');
    vi.advanceTimersByTime(600);
    expect(mock.oscillators.length).toBe(oscCountWhileMuted);

    audio.toggleMute();
    expect(audio.isMuted()).toBe(false);
    const gainsAfterUnmute = audio.getChannelGains();
    expect(gainsAfterUnmute.master).toBe(1);
    expect(gainsAfterUnmute.music).toBeGreaterThan(0);
    expect(gainsAfterUnmute.sfx).toBeGreaterThan(0);

    audio.playSfx('chime');
    expect(mock.oscillators.length).toBeGreaterThan(oscCountWhileMuted);

    audio.dispose();
  });
});
