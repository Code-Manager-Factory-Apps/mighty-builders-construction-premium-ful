import * as THREE from 'three';
import type { RenderService } from '../contracts';
import { ParticlePool } from './effects';

export type QualityLevel = 'high' | 'medium' | 'low';

export interface QualityPreset {
  readonly pixelRatioCap: number;
  readonly shadows: boolean;
  readonly shadowMapSize: number;
  readonly particleScale: number;
}

export const QUALITY_PRESETS: Record<QualityLevel, QualityPreset> = {
  high: { pixelRatioCap: 2, shadows: true, shadowMapSize: 1024, particleScale: 1.0 },
  medium: { pixelRatioCap: 1.25, shadows: true, shadowMapSize: 512, particleScale: 0.65 },
  low: { pixelRatioCap: 1.0, shadows: false, shadowMapSize: 256, particleScale: 0.35 },
};

export interface QualityScalerOptions {
  readonly initialQuality?: QualityLevel;
  readonly minFps?: number;
  readonly sustainSeconds?: number;
  readonly onChange?: (quality: QualityLevel) => void;
}

export class QualityScaler {
  private quality: QualityLevel;
  private readonly minFps: number;
  private readonly sustainSeconds: number;
  private readonly onChange?: (quality: QualityLevel) => void;
  private subThresholdSeconds = 0;

  constructor(options: QualityScalerOptions = {}) {
    this.quality = options.initialQuality ?? 'high';
    this.minFps = options.minFps ?? 40;
    this.sustainSeconds = options.sustainSeconds ?? 2.0;
    this.onChange = options.onChange;
  }

  currentQuality(): QualityLevel {
    return this.quality;
  }

  setQuality(quality: QualityLevel): void {
    this.subThresholdSeconds = 0;
    if (this.quality === quality) return;
    this.quality = quality;
    this.onChange?.(quality);
  }

  recordFrame(dt: number): QualityLevel {
    if (!Number.isFinite(dt) || dt <= 0) return this.quality;

    // Only High auto-drops to Medium; Low always stays Low.
    if (this.quality !== 'high') {
      this.subThresholdSeconds = 0;
      return this.quality;
    }

    const maxFrameDt = 1 / this.minFps;
    if (dt > maxFrameDt) {
      this.subThresholdSeconds += Math.min(dt, 0.25);
      if (this.subThresholdSeconds >= this.sustainSeconds - 1e-6) {
        this.setQuality('medium');
      }
    } else {
      this.subThresholdSeconds = 0;
    }

    return this.quality;
  }
}

export class FixedStepClock {
  readonly fixedDt: number;
  readonly maxFrameDt: number;
  private accumulator = 0;

  constructor(fixedDt = 1 / 60, maxFrameDt = 0.1) {
    this.fixedDt = fixedDt;
    this.maxFrameDt = maxFrameDt;
  }

  advance(rawDt: number, stepFn: (dt: number) => void): number {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return 0;
    this.accumulator += Math.min(rawDt, this.maxFrameDt);
    let steps = 0;
    while (this.accumulator >= this.fixedDt - 1e-7) {
      stepFn(this.fixedDt);
      this.accumulator = Math.max(0, this.accumulator - this.fixedDt);
      steps += 1;
      if (steps >= 12) {
        this.accumulator = 0;
        break;
      }
    }
    return steps;
  }

  reset(): void {
    this.accumulator = 0;
  }
}

export interface RendererLike {
  shadowMap: { enabled: boolean };
  setPixelRatio(ratio: number): void;
  setClearColor(color: number): void;
  setSize(width: number, height: number, updateStyle?: boolean): void;
  render(scene: THREE.Scene, camera: THREE.Camera): void;
  dispose(): void;
}

export interface EngineRuntimeOptions {
  readonly initialQuality?: QualityLevel;
  readonly onQualityChange?: (quality: QualityLevel) => void;
  readonly createRenderer?: (canvas: HTMLCanvasElement) => RendererLike;
}

export class EngineRuntime implements RenderService {
  readonly canvas = document.createElement('canvas');
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(45, 1, 0.1, 180);
  readonly particles = new ParticlePool(180);
  readonly sun: THREE.DirectionalLight;
  readonly scaler: QualityScaler;

  private readonly renderer: RendererLike;
  private observer?: ResizeObserver;
  private disposed = false;

  constructor(options: EngineRuntimeOptions = {}) {
    this.renderer = options.createRenderer
      ? options.createRenderer(this.canvas)
      : new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: false });

    this.renderer.setClearColor(0xcce8f1);
    this.scene.fog = new THREE.Fog(0xcce8f1, 38, 120);

    const hemi = new THREE.HemisphereLight(0xfff5d6, 0x7c989c, 1.85);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.1);
    this.sun.position.set(-10, 18, 12);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 65;
    this.sun.shadow.camera.left = -26;
    this.sun.shadow.camera.right = 26;
    this.sun.shadow.camera.top = 26;
    this.sun.shadow.camera.bottom = -26;

    this.scene.add(hemi, this.sun, this.particles.mesh);
    this.camera.position.set(0, 8, 14);
    this.camera.lookAt(0, 0, 0);

    this.scaler = new QualityScaler({
      initialQuality: options.initialQuality ?? 'high',
      onChange: (quality) => {
        this.applyQuality(quality);
        options.onQualityChange?.(quality);
      },
    });
    this.applyQuality(this.scaler.currentQuality());
  }

  quality(): QualityLevel {
    return this.scaler.currentQuality();
  }

  setQuality(quality: QualityLevel): void {
    this.scaler.setQuality(quality);
  }

  attach(parent: HTMLElement): void {
    if (this.disposed) return;
    if (this.canvas.parentElement !== parent) {
      parent.append(this.canvas);
    }
    this.observer?.disconnect();
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => this.resize());
      this.observer.observe(parent);
    }
    this.resize();
  }

  detach(): void {
    this.observer?.disconnect();
    this.observer = undefined;
    this.canvas.remove();
  }

  render(dt: number): void {
    if (this.disposed) return;
    this.scaler.recordFrame(dt);
    this.particles.update(dt);
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detach();
    this.particles.dispose();
    this.renderer.dispose();
  }

  private applyQuality(quality: QualityLevel): void {
    const preset = QUALITY_PRESETS[quality];
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    this.renderer.setPixelRatio(Math.min(dpr, preset.pixelRatioCap));
    this.renderer.shadowMap.enabled = preset.shadows;
    this.sun.castShadow = preset.shadows;
    this.sun.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
  }

  private resize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const width = Math.max(1, parent.clientWidth || 1280);
    const height = Math.max(1, parent.clientHeight || 800);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }
}
