export type SfxKind =
  | 'crush'
  | 'dump'
  | 'clunk'
  | 'chime'
  | 'thud'
  | 'click'
  | 'win';

export interface GainParamLike {
  value: number;
  setValueAtTime(value: number, startTime: number): unknown;
  linearRampToValueAtTime?(value: number, endTime: number): unknown;
  exponentialRampToValueAtTime(value: number, endTime: number): unknown;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike): AudioNodeLike;
  disconnect(): void;
}

export interface GainNodeLike extends AudioNodeLike {
  readonly gain: GainParamLike;
}

export interface OscillatorNodeLike extends AudioNodeLike {
  type: OscillatorType;
  readonly frequency: GainParamLike;
  onended: (() => void) | null;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface BiquadFilterNodeLike extends AudioNodeLike {
  type: BiquadFilterType;
  readonly frequency: GainParamLike;
}

export interface AudioContextLike {
  readonly currentTime: number;
  readonly state: AudioContextState;
  readonly destination: AudioNodeLike;
  resume?(): Promise<void>;
  close?(): Promise<void>;
  createGain(): GainNodeLike;
  createOscillator(): OscillatorNodeLike;
  createBiquadFilter?(): BiquadFilterNodeLike;
}

export interface AudioControllerOptions {
  readonly createContext?: () => AudioContextLike | null;
  readonly initialMuted?: boolean;
  readonly musicStepMs?: number;
}

export interface AudioController {
  isMuted(): boolean;
  setMuted(muted: boolean): void;
  toggleMute(): boolean;
  isMusicPlaying(): boolean;
  startMusic(): void;
  stopMusic(): void;
  setEngineActive(active: boolean, intensity?: number): void;
  playSfx(kind: SfxKind): void;
  getChannelGains(): Readonly<{ master: number; music: number; sfx: number }>;
  getActiveNodeCount(): number;
  dispose(): void;
}

const MUSIC_NOTES_HZ = [
  261.63, // C4
  329.63, // E4
  392.0,  // G4
  440.0,  // A4
  392.0,  // G4
  329.63, // E4
  293.66, // D4
  392.0,  // G4
] as const;

const DEFAULT_MUSIC_STEP_MS = 420;
const MUSIC_GAIN_LEVEL = 0.14;
const SFX_GAIN_LEVEL = 0.45;
const ENGINE_BASE_HZ = 68;

function defaultCreateContext(): AudioContextLike | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) {
    return null;
  }
  return new Ctor() as unknown as AudioContextLike;
}

export function createAudioController(options?: AudioControllerOptions): AudioController {
  const createContext = options?.createContext ?? defaultCreateContext;
  const musicStepMs = options?.musicStepMs ?? DEFAULT_MUSIC_STEP_MS;

  let ctx: AudioContextLike | null = null;
  let masterGain: GainNodeLike | null = null;
  let musicGain: GainNodeLike | null = null;
  let sfxGain: GainNodeLike | null = null;

  let muted = options?.initialMuted ?? false;
  let musicPlaying = false;
  let musicTimer: ReturnType<typeof setInterval> | null = null;
  let musicStepIndex = 0;

  let engineOsc: OscillatorNodeLike | null = null;
  let engineGain: GainNodeLike | null = null;

  const activeNodes = new Set<AudioNodeLike>();
  let disposed = false;

  function ensureGraph(): AudioContextLike | null {
    if (disposed) {
      return null;
    }
    if (!ctx) {
      ctx = createContext();
      if (!ctx) {
        return null;
      }
      masterGain = ctx.createGain();
      musicGain = ctx.createGain();
      sfxGain = ctx.createGain();

      musicGain.connect(masterGain);
      sfxGain.connect(masterGain);
      masterGain.connect(ctx.destination);

      applyChannelGains();
    }
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function applyChannelGains(): void {
    const now = ctx?.currentTime ?? 0;
    const masterLevel = muted ? 0 : 1;
    const musicLevel = muted ? 0 : MUSIC_GAIN_LEVEL;
    const sfxLevel = muted ? 0 : SFX_GAIN_LEVEL;

    if (masterGain) {
      masterGain.gain.setValueAtTime(masterLevel, now);
    }
    if (musicGain) {
      musicGain.gain.setValueAtTime(musicLevel, now);
    }
    if (sfxGain) {
      sfxGain.gain.setValueAtTime(sfxLevel, now);
    }
    if (engineGain) {
      engineGain.gain.setValueAtTime(muted ? 0 : 0.12, now);
    }
  }

  function trackOscillator(osc: OscillatorNodeLike, targetGain: GainNodeLike): void {
    activeNodes.add(osc);
    activeNodes.add(targetGain);
    osc.onended = () => {
      activeNodes.delete(osc);
      activeNodes.delete(targetGain);
      try {
        osc.disconnect();
        targetGain.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
    };
  }

  function scheduleTone(
    freqHz: number,
    durationSec: number,
    type: OscillatorType,
    peakGain: number,
    destination: GainNodeLike,
    endFreqHz?: number,
    delaySec = 0,
  ): void {
    const context = ensureGraph();
    if (!context || muted) {
      return;
    }
    const start = context.currentTime + delaySec;
    const stop = start + durationSec;

    const osc = context.createOscillator();
    const env = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqHz), start);
    if (endFreqHz !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreqHz), stop);
    }

    env.gain.setValueAtTime(0.0001, start);
    if (typeof env.gain.linearRampToValueAtTime === 'function') {
      env.gain.linearRampToValueAtTime(Math.max(0.0001, peakGain), start + Math.min(0.02, durationSec * 0.25));
    } else {
      env.gain.setValueAtTime(Math.max(0.0001, peakGain), start);
    }
    env.gain.exponentialRampToValueAtTime(0.0001, stop);

    osc.connect(env);
    env.connect(destination);
    trackOscillator(osc, env);

    osc.start(start);
    osc.stop(stop);
  }

  function playMusicStep(): void {
    if (!musicPlaying || disposed || muted || !musicGain) {
      return;
    }
    const note = MUSIC_NOTES_HZ[musicStepIndex % MUSIC_NOTES_HZ.length];
    musicStepIndex += 1;
    scheduleTone(note, 0.28, 'triangle', 0.35, musicGain);
    if (musicStepIndex % 2 === 1) {
      scheduleTone(note * 0.5, 0.34, 'sine', 0.2, musicGain);
    }
  }

  function stopEngineInternal(): void {
    if (engineOsc) {
      activeNodes.delete(engineOsc);
      try {
        engineOsc.stop();
        engineOsc.disconnect();
      } catch {
        // Ignore stop errors on already-stopped nodes
      }
      engineOsc = null;
    }
    if (engineGain) {
      activeNodes.delete(engineGain);
      try {
        engineGain.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      engineGain = null;
    }
  }

  return {
    isMuted(): boolean {
      return muted;
    },

    setMuted(nextMuted: boolean): void {
      muted = nextMuted;
      applyChannelGains();
      if (muted) {
        stopEngineInternal();
      }
    },

    toggleMute(): boolean {
      this.setMuted(!muted);
      return muted;
    },

    isMusicPlaying(): boolean {
      return musicPlaying;
    },

    startMusic(): void {
      if (disposed || musicPlaying) {
        return;
      }
      const context = ensureGraph();
      musicPlaying = true;
      if (context && !muted) {
        playMusicStep();
      }
      musicTimer = setInterval(() => {
        playMusicStep();
      }, musicStepMs);
    },

    stopMusic(): void {
      musicPlaying = false;
      if (musicTimer !== null) {
        clearInterval(musicTimer);
        musicTimer = null;
      }
      musicStepIndex = 0;
    },

    setEngineActive(active: boolean, intensity = 0.5): void {
      if (disposed || !active || muted) {
        stopEngineInternal();
        return;
      }
      const context = ensureGraph();
      if (!context || !sfxGain) {
        return;
      }
      const clamped = Math.max(0, Math.min(1, intensity));
      const freq = ENGINE_BASE_HZ + clamped * 44;
      const gainLevel = 0.08 + clamped * 0.08;

      if (engineOsc && engineGain) {
        engineOsc.frequency.setValueAtTime(freq, context.currentTime);
        engineGain.gain.setValueAtTime(gainLevel, context.currentTime);
        return;
      }

      const osc = context.createOscillator();
      const gain = context.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, context.currentTime);
      gain.gain.setValueAtTime(gainLevel, context.currentTime);

      osc.connect(gain);
      gain.connect(sfxGain);
      activeNodes.add(osc);
      activeNodes.add(gain);
      osc.start(context.currentTime);

      engineOsc = osc;
      engineGain = gain;
    },

    playSfx(kind: SfxKind): void {
      if (disposed || muted) {
        return;
      }
      const context = ensureGraph();
      if (!context || !sfxGain) {
        return;
      }

      switch (kind) {
        case 'crush':
          scheduleTone(160, 0.16, 'sawtooth', 0.45, sfxGain, 55);
          scheduleTone(95, 0.18, 'square', 0.25, sfxGain, 42, 0.02);
          break;
        case 'dump':
          scheduleTone(210, 0.22, 'triangle', 0.35, sfxGain, 80);
          break;
        case 'clunk':
          scheduleTone(320, 0.11, 'square', 0.3, sfxGain, 140);
          break;
        case 'chime':
          scheduleTone(659.25, 0.18, 'sine', 0.35, sfxGain);
          scheduleTone(880, 0.24, 'sine', 0.32, sfxGain, undefined, 0.08);
          break;
        case 'thud':
          scheduleTone(120, 0.14, 'sine', 0.42, sfxGain, 48);
          break;
        case 'click':
          scheduleTone(520, 0.05, 'triangle', 0.22, sfxGain, 380);
          break;
        case 'win':
          scheduleTone(523.25, 0.16, 'triangle', 0.32, sfxGain, undefined, 0);
          scheduleTone(659.25, 0.16, 'triangle', 0.32, sfxGain, undefined, 0.11);
          scheduleTone(783.99, 0.18, 'triangle', 0.34, sfxGain, undefined, 0.22);
          scheduleTone(1046.5, 0.32, 'sine', 0.38, sfxGain, undefined, 0.34);
          break;
      }
    },

    getChannelGains(): Readonly<{ master: number; music: number; sfx: number }> {
      return {
        master: muted ? 0 : (masterGain?.gain.value ?? 1),
        music: muted ? 0 : (musicGain?.gain.value ?? MUSIC_GAIN_LEVEL),
        sfx: muted ? 0 : (sfxGain?.gain.value ?? SFX_GAIN_LEVEL),
      };
    },

    getActiveNodeCount(): number {
      return activeNodes.size;
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      this.stopMusic();
      stopEngineInternal();
      disposed = true;
      for (const node of activeNodes) {
        try {
          node.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      }
      activeNodes.clear();
      try {
        masterGain?.disconnect();
        musicGain?.disconnect();
        sfxGain?.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      if (ctx && typeof ctx.close === 'function') {
        void ctx.close().catch(() => {});
      }
      ctx = null;
      masterGain = null;
      musicGain = null;
      sfxGain = null;
    },
  };
}
