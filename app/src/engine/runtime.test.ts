// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createInputService } from './input';
import { TerrainSampler, createTerrainWorld } from './terrain';
import {
  applyVehicleStateToRig,
  createMachineRig,
  createVehicleState,
  stepVehicleMotion,
  type MachineKind,
} from './machines';
import { FollowCameraRig, OrbitCameraRig } from './camera';
import { ParticlePool } from './effects';
import { EngineRuntime, FixedStepClock, QualityScaler, type RendererLike } from './runtime';

function makeMockRenderer(): RendererLike & { rendered: number } {
  return {
    rendered: 0,
    shadowMap: { enabled: false },
    setPixelRatio: vi.fn(),
    setClearColor: vi.fn(),
    setSize: vi.fn(),
    render() {
      this.rendered += 1;
    },
    dispose: vi.fn(),
  };
}

describe('EngineInputService', () => {
  it('supports held and simultaneous inputs across keyboard and multi-touch pointers', () => {
    const input = createInputService();
    const forwardBtn = document.createElement('button');
    const actionBtn = document.createElement('button');
    const cleanA = input.bindControl(forwardBtn, 'forward');
    const cleanB = input.bindControl(actionBtn, 'action');

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA' }));

    forwardBtn.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, button: 0 }));
    actionBtn.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2, button: 0 }));

    const active = input.readActions();
    expect(active.has('forward')).toBe(true);
    expect(active.has('left')).toBe(true);
    expect(active.has('action')).toBe(true);

    // Releasing pointer 1 keeps forward active because KeyW is still held.
    forwardBtn.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, button: 0 }));
    expect(input.readActions().has('forward')).toBe(true);
    expect(input.readActions().has('action')).toBe(true);

    // Releasing KeyW clears forward, while action remains held.
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
    expect(input.readActions().has('forward')).toBe(false);
    expect(input.readActions().has('action')).toBe(true);

    // pointercancel clears pointer 2.
    actionBtn.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 2 }));
    expect(input.readActions().has('action')).toBe(false);

    cleanA();
    cleanB();
    input.dispose();
  });

  it('clears all held inputs on blur and visibility hidden, and avoids duplicate Space on focused buttons', () => {
    const input = createInputService();
    const btn = document.createElement('button');
    document.body.append(btn);

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft' }));
    expect(input.readActions().has('forward')).toBe(true);
    expect(input.readActions().has('modifier')).toBe(true);

    window.dispatchEvent(new Event('blur'));
    expect(input.readActions().size).toBe(0);

    // Space dispatched from a focused button must not trigger game 'action'.
    btn.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
    expect(input.readActions().has('action')).toBe(false);

    // Space from non-button target triggers game 'action', then clears on visibility hidden.
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
    expect(input.readActions().has('action')).toBe(true);

    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(input.readActions().size).toBe(0);

    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    btn.remove();
    input.dispose();
  });
});

describe('Bounded terrain motion and articulated fleet', () => {
  it('holds bounds and elevation at boost speed and after large frame stalls', () => {
    const bounds = { minX: -12, maxX: 12, minZ: -12, maxZ: 12 };
    const heightAt = (x: number, z: number) => 1.5 + Math.sin(x * 0.25) * 0.8 + z * 0.05;
    const terrain = new TerrainSampler(bounds, heightAt);
    const state = createVehicleState(0, 0, 0, terrain);

    const boostForward = new Set(['forward', 'modifier'] as const);
    for (let i = 0; i < 160; i += 1) {
      stepVehicleMotion(state, boostForward, terrain, 1 / 60);
    }

    expect(state.x).toBeGreaterThanOrEqual(bounds.minX);
    expect(state.x).toBeLessThanOrEqual(bounds.maxX);
    expect(state.z).toBeGreaterThanOrEqual(bounds.minZ);
    expect(state.z).toBeLessThanOrEqual(bounds.maxZ);
    expect(state.y).toBeCloseTo(terrain.heightAt(state.x, state.z), 5);
    expect(state.clamped).toBe(true);

    // Simulate extreme frame stalls and non-finite dt.
    stepVehicleMotion(state, boostForward, terrain, 5.0);
    stepVehicleMotion(state, boostForward, terrain, Number.NaN);
    expect(state.x).toBeGreaterThanOrEqual(bounds.minX);
    expect(state.x).toBeLessThanOrEqual(bounds.maxX);
    expect(state.z).toBeGreaterThanOrEqual(bounds.minZ);
    expect(state.z).toBeLessThanOrEqual(bounds.maxZ);
    expect(state.y).toBeCloseTo(terrain.heightAt(state.x, state.z), 5);
  });

  it('builds terrain world and every articulated yellow machine rig cleanly', () => {
    const world = createTerrainWorld({
      bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 10 },
      heightAt: (x) => x * 0.1,
    });
    expect(world.group.children.length).toBeGreaterThan(1);

    const kinds: MachineKind[] = ['bulldozer', 'dumptruck', 'roller', 'crane', 'plow', 'excavator'];
    for (const kind of kinds) {
      const rig = createMachineRig(kind);
      const state = createVehicleState(0, 0, 0.3, world.sampler);
      state.actionAmount = 0.75;
      state.squash = 0.2;
      applyVehicleStateToRig(state, rig, world.sampler);
      expect(rig.root.position.y).toBeCloseTo(world.sampler.heightAt(state.x, state.z), 5);
      rig.dispose();
    }

    world.dispose();
  });
});

describe('Quality scaling, runtime, cameras, and pooled effects', () => {
  it('drops High to Medium after 2 seconds of sustained sub-40 fps, while Low stays Low', () => {
    const changes: string[] = [];
    const scaler = new QualityScaler({
      initialQuality: 'high',
      onChange: (q) => changes.push(q),
    });

    // 1.5s of 25fps (dt = 0.04) followed by a 60fps frame resets the sustain timer.
    for (let i = 0; i < 38; i += 1) scaler.recordFrame(0.04);
    expect(scaler.currentQuality()).toBe('high');
    scaler.recordFrame(0.016);
    expect(scaler.currentQuality()).toBe('high');

    // Sustained 2.0s of 25fps (50 * 0.04 = 2.0s) drops High -> Medium.
    for (let i = 0; i < 50; i += 1) scaler.recordFrame(0.04);
    expect(scaler.currentQuality()).toBe('medium');
    expect(changes).toEqual(['medium']);

    // Low stays Low regardless of sustained sub-40 fps.
    const lowScaler = new QualityScaler({ initialQuality: 'low' });
    for (let i = 0; i < 120; i += 1) lowScaler.recordFrame(0.05);
    expect(lowScaler.currentQuality()).toBe('low');
  });

  it('clamps stalls in FixedStepClock and runs EngineRuntime lifecycle cleanly', () => {
    const clock = new FixedStepClock(1 / 60, 0.1);
    let steps = 0;
    clock.advance(5.0, () => {
      steps += 1;
    });
    expect(steps).toBe(6);

    const mockRenderer = makeMockRenderer();
    const runtime = new EngineRuntime({
      initialQuality: 'high',
      createRenderer: () => mockRenderer,
    });
    const host = document.createElement('div');
    runtime.attach(host);

    for (let i = 0; i < 55; i += 1) {
      runtime.render(0.04);
    }
    expect(runtime.quality()).toBe('medium');
    expect(mockRenderer.rendered).toBe(55);

    runtime.detach();
    runtime.dispose();
  });

  it('updates follow/orbit cameras and recycles pooled particles without exceeding capacity', () => {
    const camera = new THREE.PerspectiveCamera(45, 1.6, 0.1, 100);
    const follow = new FollowCameraRig(camera);
    follow.update(0.016, new Set(['cameraLeft', 'cameraUp']), {
      position: new THREE.Vector3(2, 1, 3),
      yaw: 0.5,
    });
    expect(camera.position.y).toBeGreaterThanOrEqual(2.2);
    follow.dispose();

    const orbit = new OrbitCameraRig(camera);
    const canvas = document.createElement('canvas');
    const detachDrag = orbit.attachDrag(canvas);
    orbit.update(0.016, new Set(['cameraRight']), { position: new THREE.Vector3(0, 2, 0) });
    detachDrag();
    orbit.dispose();

    const pool = new ParticlePool(20);
    pool.emit('dust', new THREE.Vector3(0, 0, 0), 15);
    pool.emit('confetti', new THREE.Vector3(0, 1, 0), 15);
    expect(pool.activeCount()).toBe(20);
    pool.update(0.1);
    expect(pool.activeCount()).toBe(20);
    for (let i = 0; i < 30; i += 1) {
      pool.update(0.1);
    }
    expect(pool.activeCount()).toBe(0);
    pool.dispose();
  });
});
