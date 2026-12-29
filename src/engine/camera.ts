import * as THREE from 'three';
import type { ActionId } from '../contracts';

export interface CameraTarget {
  readonly position: THREE.Vector3;
  readonly yaw?: number;
}

export interface CameraController {
  update(dt: number, actions: ReadonlySet<ActionId>, target?: CameraTarget): void;
  dispose(): void;
}

export interface FollowCameraOptions {
  readonly distance?: number;
  readonly height?: number;
  readonly lookAhead?: number;
  readonly stiffness?: number;
  readonly minElevation?: number;
}

export class FollowCameraRig implements CameraController {
  private readonly distance: number;
  private readonly height: number;
  private readonly lookAhead: number;
  private readonly stiffness: number;
  private readonly minElevation: number;
  private yawOffset = 0;
  private pitchOffset = 0;
  private readonly currentPos = new THREE.Vector3();
  private readonly currentLook = new THREE.Vector3();
  private initialized = false;

  constructor(private readonly camera: THREE.PerspectiveCamera, options: FollowCameraOptions = {}) {
    this.distance = options.distance ?? 10.5;
    this.height = options.height ?? 6.2;
    this.lookAhead = options.lookAhead ?? 2.0;
    this.stiffness = options.stiffness ?? 6.5;
    this.minElevation = options.minElevation ?? 1.2;
  }

  update(rawDt: number, actions: ReadonlySet<ActionId>, target?: CameraTarget): void {
    const dt = Number.isFinite(rawDt) ? Math.min(Math.max(0, rawDt), 0.1) : 0;
    const nudgeSpeed = 1.6;
    if (actions.has('cameraLeft')) this.yawOffset += nudgeSpeed * dt;
    if (actions.has('cameraRight')) this.yawOffset -= nudgeSpeed * dt;
    if (actions.has('cameraUp')) this.pitchOffset = Math.min(4.5, this.pitchOffset + nudgeSpeed * 2 * dt);
    if (actions.has('cameraDown')) this.pitchOffset = Math.max(-2.2, this.pitchOffset - nudgeSpeed * 2 * dt);

    const targetPos = target?.position ?? new THREE.Vector3(0, 0, 0);
    const yaw = (target?.yaw ?? 0) + this.yawOffset;

    const desiredPos = new THREE.Vector3(
      targetPos.x - Math.sin(yaw) * this.distance,
      Math.max(targetPos.y + this.minElevation, targetPos.y + this.height + this.pitchOffset),
      targetPos.z - Math.cos(yaw) * this.distance,
    );
    const desiredLook = new THREE.Vector3(
      targetPos.x + Math.sin(yaw) * this.lookAhead,
      targetPos.y + 1.0,
      targetPos.z + Math.cos(yaw) * this.lookAhead,
    );

    if (!this.initialized || dt === 0) {
      this.currentPos.copy(desiredPos);
      this.currentLook.copy(desiredLook);
      this.initialized = true;
    } else {
      const alpha = 1 - Math.exp(-this.stiffness * dt);
      this.currentPos.lerp(desiredPos, alpha);
      this.currentLook.lerp(desiredLook, alpha);
    }

    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);
  }

  reset(): void {
    this.yawOffset = 0;
    this.pitchOffset = 0;
    this.initialized = false;
  }

  dispose(): void {
    // No external listeners owned by FollowCameraRig.
  }
}

export interface OrbitCameraOptions {
  readonly distance?: number;
  readonly azimuth?: number;
  readonly polar?: number;
  readonly minPolar?: number;
  readonly maxPolar?: number;
}

export class OrbitCameraRig implements CameraController {
  private distance: number;
  private azimuth: number;
  private polar: number;
  private readonly minPolar: number;
  private readonly maxPolar: number;
  private readonly focus = new THREE.Vector3();
  private dragCleanup?: () => void;

  constructor(private readonly camera: THREE.PerspectiveCamera, options: OrbitCameraOptions = {}) {
    this.distance = options.distance ?? 15;
    this.azimuth = options.azimuth ?? 0.65;
    this.polar = options.polar ?? 0.92;
    this.minPolar = options.minPolar ?? 0.35;
    this.maxPolar = options.maxPolar ?? 1.38;
  }

  attachDrag(element: HTMLElement): () => void {
    this.dragCleanup?.();
    let activePointerId: number | null = null;
    let lastX = 0;
    let lastY = 0;

    const onDown = (event: PointerEvent): void => {
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      activePointerId = event.pointerId;
      lastX = event.clientX;
      lastY = event.clientY;
      try {
        element.setPointerCapture?.(event.pointerId);
      } catch {
        // Ignore in synthetic environments.
      }
    };

    const onMove = (event: PointerEvent): void => {
      if (activePointerId !== event.pointerId) return;
      const dx = event.clientX - lastX;
      const dy = event.clientY - lastY;
      lastX = event.clientX;
      lastY = event.clientY;
      this.azimuth -= dx * 0.007;
      this.polar = Math.max(this.minPolar, Math.min(this.maxPolar, this.polar - dy * 0.006));
    };

    const onEnd = (event: PointerEvent): void => {
      if (activePointerId === event.pointerId) {
        activePointerId = null;
      }
    };

    element.addEventListener('pointerdown', onDown);
    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerup', onEnd);
    element.addEventListener('pointercancel', onEnd);
    element.addEventListener('lostpointercapture', onEnd);

    const cleanup = (): void => {
      element.removeEventListener('pointerdown', onDown);
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', onEnd);
      element.removeEventListener('pointercancel', onEnd);
      element.removeEventListener('lostpointercapture', onEnd);
      activePointerId = null;
    };

    this.dragCleanup = cleanup;
    return cleanup;
  }

  update(rawDt: number, actions: ReadonlySet<ActionId>, target?: CameraTarget): void {
    const dt = Number.isFinite(rawDt) ? Math.min(Math.max(0, rawDt), 0.1) : 0;
    const nudgeSpeed = 1.4;
    if (actions.has('cameraLeft')) this.azimuth += nudgeSpeed * dt;
    if (actions.has('cameraRight')) this.azimuth -= nudgeSpeed * dt;
    if (actions.has('cameraUp')) this.polar = Math.max(this.minPolar, this.polar - nudgeSpeed * 0.7 * dt);
    if (actions.has('cameraDown')) this.polar = Math.min(this.maxPolar, this.polar + nudgeSpeed * 0.7 * dt);

    if (target) {
      this.focus.copy(target.position);
    }

    const sinP = Math.sin(this.polar);
    this.camera.position.set(
      this.focus.x + this.distance * sinP * Math.sin(this.azimuth),
      this.focus.y + this.distance * Math.cos(this.polar),
      this.focus.z + this.distance * sinP * Math.cos(this.azimuth),
    );
    this.camera.lookAt(this.focus);
  }

  dispose(): void {
    this.dragCleanup?.();
    this.dragCleanup = undefined;
  }
}
