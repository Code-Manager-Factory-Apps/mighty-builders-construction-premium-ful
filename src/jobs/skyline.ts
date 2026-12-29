import * as THREE from 'three';
import type { ActionId, JobContext, JobCounter, JobSession, JobSnapshot } from '../contracts';

export const SKYLINE_BAYS = 3;
export const SKYLINE_FLOORS = 6;
export const SKYLINE_TARGET_GIRDERS = SKYLINE_BAYS * SKYLINE_FLOORS; // 18

export const CRANE_BOOM_RADIUS = 12;
export const CRANE_BOOM_HEIGHT = 14.5;
export const MIN_BOOM_ANGLE = -0.85;
export const MAX_BOOM_ANGLE = 0.85;
export const MIN_HOOK_Y = 0.8;
export const MAX_HOOK_Y = 13.0;

export const SUPPLY_ANGLE = -0.60;
export const SUPPLY_PICKUP_Y = 1.0;
export const BAY_ANGLES: readonly [number, number, number] = [-0.15, 0.20, 0.55];

export const FLOOR_BASE_Y = 1.0;
export const FLOOR_HEIGHT = 1.8;

export const SUPPLY_PICKUP_ANGLE_TOL = 0.16;
export const SUPPLY_PICKUP_Y_TOL = 1.05;
export const SNAP_ANGLE_TOL = 0.13;
export const SNAP_Y_TOL = 0.95;

const SWING_SPEED = 0.95; // rad/s
const HOIST_SPEED = 4.5; // units/s
const FINE_MULTIPLIER = 0.45; // modifier (Shift) gives finer precision
const RETURN_BOUNCE_DURATION = 0.36;
const SNAP_PULSE_DURATION = 0.32;
const FLAG_RAISE_SPEED = 1.4;

export type DropOutcome = 'none' | 'snapped' | 'miss' | 'unsupported' | 'occupied';

export interface HeldGirder {
  readonly id: number;
}

export interface SkylineSlot {
  readonly bay: number;
  readonly floor: number;
  readonly angle: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  girderId: number | null;
}

export interface ConfettiPiece {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotSpeedX: number;
  rotSpeedY: number;
  life: number;
  maxLife: number;
  mesh: THREE.Mesh;
}

export interface SkylineState {
  boomAngle: number;
  hookY: number;
  heldGirder: HeldGirder | null;
  slots: SkylineSlot[][]; // [bay][floor]
  placedCount: number;
  pickupCount: number;
  snapCount: number;
  returnCount: number;
  lastDropOutcome: DropOutcome;
  returnTimer: number;
  snapTimer: number;
  flagRaised: boolean;
  flagProgress: number;
  complete: boolean;
}

export interface SkylineJobSession extends JobSession {
  readonly sceneGroup: THREE.Group;
  getState(): Readonly<SkylineState>;
  getHookPosition(): { x: number; y: number; z: number };
  getSupplyPosition(): { x: number; y: number; z: number };
  getSlotPosition(bay: number, floor: number): { x: number; y: number; z: number };
  isSlotSupported(bay: number, floor: number): boolean;
  getActiveConfettiCount(): number;
}

const AVAILABLE_ACTIONS: readonly ActionId[] = [
  'left',
  'right',
  'forward',
  'reverse',
  'action',
  'modifier',
  'cameraLeft',
  'cameraRight',
  'cameraUp',
  'cameraDown',
];

const CONFETTI_COLORS = [0xff4d4d, 0xffd23f, 0x3bceac, 0x4ea8de, 0xff70a6, 0x9bf6ff];

/** Convert a polar crane boom angle along the hook arc into world (x, z). */
export function arcToWorld(angle: number, radius = CRANE_BOOM_RADIUS): { x: number; z: number } {
  return {
    x: Math.sin(angle) * radius,
    z: Math.cos(angle) * radius,
  };
}

/** World Y center of a girder placed on the given 0-based floor. */
export function getFloorY(floor: number): number {
  return FLOOR_BASE_Y + floor * FLOOR_HEIGHT;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function createAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

function playTone(
  audioCtx: AudioContext | null,
  startFreq: number,
  endFreq: number,
  duration: number,
  type: OscillatorType,
  gainPeak = 0.2,
  delay = 0,
): void {
  if (!audioCtx) return;
  try {
    const now = audioCtx.currentTime + delay;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  } catch {
    // Ignore audio errors in headless/restricted environments.
  }
}

function playPickupCue(audioCtx: AudioContext | null): void {
  playTone(audioCtx, 330, 520, 0.14, 'triangle', 0.18);
}

function playSnapCue(audioCtx: AudioContext | null): void {
  playTone(audioCtx, 180, 95, 0.14, 'square', 0.22);
  playTone(audioCtx, 520, 780, 0.18, 'sine', 0.14, 0.04);
}

function playReturnCue(audioCtx: AudioContext | null): void {
  playTone(audioCtx, 280, 190, 0.16, 'sine', 0.16);
  playTone(audioCtx, 210, 320, 0.14, 'sine', 0.12, 0.12);
}

function playWinFanfare(audioCtx: AudioContext | null): void {
  playTone(audioCtx, 523.25, 523.25, 0.15, 'triangle', 0.2, 0);
  playTone(audioCtx, 659.25, 659.25, 0.15, 'triangle', 0.2, 0.12);
  playTone(audioCtx, 783.99, 783.99, 0.18, 'triangle', 0.2, 0.24);
  playTone(audioCtx, 1046.5, 1046.5, 0.38, 'triangle', 0.24, 0.36);
}

function disposeGroup(group: THREE.Object3D): void {
  group.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry && typeof mesh.geometry.dispose === 'function') {
      mesh.geometry.dispose();
    }
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      for (const m of mat) m.dispose();
    } else if (mat && typeof mat.dispose === 'function') {
      mat.dispose();
    }
  });
}

function createInitialSlots(): SkylineSlot[][] {
  const slots: SkylineSlot[][] = [];
  for (let bay = 0; bay < SKYLINE_BAYS; bay += 1) {
    const angle = BAY_ANGLES[bay];
    const { x, z } = arcToWorld(angle);
    const bayFloors: SkylineSlot[] = [];
    for (let floor = 0; floor < SKYLINE_FLOORS; floor += 1) {
      bayFloors.push({
        bay,
        floor,
        angle,
        x,
        y: getFloorY(floor),
        z,
        girderId: null,
      });
    }
    slots.push(bayFloors);
  }
  return slots;
}

function buildGirderMesh(material: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  const web = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.72, 0.7), material);
  const topFlange = new THREE.Mesh(new THREE.BoxGeometry(3.25, 0.22, 1.05), material);
  topFlange.position.y = 0.42;
  const bottomFlange = new THREE.Mesh(new THREE.BoxGeometry(3.25, 0.22, 1.05), material);
  bottomFlange.position.y = -0.42;
  group.add(web, topFlange, bottomFlange);
  return group;
}

function buildSiteEnvironment(sceneGroup: THREE.Group): void {
  const groundMat = new THREE.MeshStandardMaterial({ color: 0xd9c29c, roughness: 0.94 });
  const ground = new THREE.Mesh(new THREE.BoxGeometry(44, 0.8, 44), groundMat);
  ground.position.set(0, -0.4, 6);
  sceneGroup.add(ground);

  const padMat = new THREE.MeshStandardMaterial({ color: 0x8f9aa3, roughness: 0.85 });
  for (let bay = 0; bay < SKYLINE_BAYS; bay += 1) {
    const angle = BAY_ANGLES[bay];
    const { x, z } = arcToWorld(angle);
    const pad = new THREE.Mesh(new THREE.BoxGeometry(3.7, 0.25, 2.2), padMat);
    pad.position.set(x, 0.05, z);
    pad.rotation.y = angle;
    sceneGroup.add(pad);
  }

  // Supply yard platform + waiting girders
  const supplyPos = arcToWorld(SUPPLY_ANGLE);
  const supplyPadMat = new THREE.MeshStandardMaterial({ color: 0x6c757d, roughness: 0.88 });
  const supplyPad = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.3, 3.0), supplyPadMat);
  supplyPad.position.set(supplyPos.x, 0.1, supplyPos.z);
  supplyPad.rotation.y = SUPPLY_ANGLE;
  sceneGroup.add(supplyPad);

  const supplyGirderMat = new THREE.MeshStandardMaterial({ color: 0xf4a261, roughness: 0.45, metalness: 0.25 });
  for (let i = 0; i < 3; i += 1) {
    const stackGirder = buildGirderMesh(supplyGirderMat);
    stackGirder.position.set(supplyPos.x, 0.68 + i * 0.45, supplyPos.z);
    stackGirder.rotation.y = SUPPLY_ANGLE;
    stackGirder.scale.set(0.92, 0.55, 0.92);
    sceneGroup.add(stackGirder);
  }

  // Crane concrete base
  const base = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.9, 3.2), padMat);
  base.position.set(0, 0.45, 0);
  sceneGroup.add(base);

  // Crane vertical mast
  const mastMat = new THREE.MeshStandardMaterial({ color: 0xf7b801, roughness: 0.45, metalness: 0.2 });
  const mast = new THREE.Mesh(new THREE.BoxGeometry(1.1, CRANE_BOOM_HEIGHT + 0.5, 1.1), mastMat);
  mast.position.set(0, (CRANE_BOOM_HEIGHT + 0.5) / 2, 0);
  sceneGroup.add(mast);
}

/**
 * Creates the Skyline tower-crane job session.
 * Players swing the boom along the hook arc, hoist up/down, pick girders from
 * the supply yard, and place them onto a 3-bay x 6-floor grid.
 */
export function createSkylineJob(context: JobContext): SkylineJobSession {
  const sceneGroup = new THREE.Group();
  sceneGroup.name = 'skyline-site';

  const audioCtx = createAudioContext();

  const state: SkylineState = {
    boomAngle: -0.35,
    hookY: 7.0,
    heldGirder: null,
    slots: createInitialSlots(),
    placedCount: 0,
    pickupCount: 0,
    snapCount: 0,
    returnCount: 0,
    lastDropOutcome: 'none',
    returnTimer: 0,
    snapTimer: 0,
    flagRaised: false,
    flagProgress: 0,
    complete: false,
  };

  let nextGirderId = 1;
  let disposed = false;
  let completionNotified = false;
  let prevActionPressed = false;
  let elapsed = 0;

  buildSiteEnvironment(sceneGroup);

  // Rotating crane boom
  const boomPivot = new THREE.Group();
  boomPivot.position.set(0, CRANE_BOOM_HEIGHT, 0);
  sceneGroup.add(boomPivot);

  const craneYellowMat = new THREE.MeshStandardMaterial({ color: 0xffbe0b, roughness: 0.42, metalness: 0.2 });
  const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x343a40, roughness: 0.55, metalness: 0.35 });
  const cabBlueMat = new THREE.MeshStandardMaterial({ color: 0x3a86ff, roughness: 0.35 });

  const boomArm = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.75, CRANE_BOOM_RADIUS + 7), craneYellowMat);
  boomArm.position.set(0, 0.45, (CRANE_BOOM_RADIUS - 3) / 2);
  boomPivot.add(boomArm);

  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.35, 1.4), cabBlueMat);
  cab.position.set(0.7, 0.2, 0.6);
  boomPivot.add(cab);

  const counterweight = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.1, 2.0), darkMetalMat);
  counterweight.position.set(0, 0.2, -3.8);
  boomPivot.add(counterweight);

  // Trolley, cable, and hook at radius CRANE_BOOM_RADIUS
  const trolley = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.45, 0.9), darkMetalMat);
  trolley.position.set(0, -0.05, CRANE_BOOM_RADIUS);
  boomPivot.add(trolley);

  const cableMat = new THREE.MeshStandardMaterial({ color: 0x212529, roughness: 0.6 });
  const cableMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1, 8), cableMat);
  boomPivot.add(cableMesh);

  const hookGroup = new THREE.Group();
  hookGroup.position.set(0, -4, CRANE_BOOM_RADIUS);
  boomPivot.add(hookGroup);

  const hookBlock = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.6, 0.7), craneYellowMat);
  hookGroup.add(hookBlock);

  const heldGirderMat = new THREE.MeshStandardMaterial({ color: 0xf77f00, roughness: 0.4, metalness: 0.28 });
  const heldGirderMesh = buildGirderMesh(heldGirderMat);
  heldGirderMesh.position.set(0, -0.85, 0);
  heldGirderMesh.visible = false;
  hookGroup.add(heldGirderMesh);

  // Slot meshes & next-supported guide markers
  const placedGirderMat = new THREE.MeshStandardMaterial({ color: 0x2a9d8f, roughness: 0.42, metalness: 0.25 });
  const guideMat = new THREE.MeshStandardMaterial({
    color: 0x4cc9f0,
    transparent: true,
    opacity: 0.28,
    roughness: 0.5,
  });

  const slotMeshes: THREE.Group[][] = [];
  const guideMeshes: THREE.Mesh[][] = [];
  for (let bay = 0; bay < SKYLINE_BAYS; bay += 1) {
    const bayMeshes: THREE.Group[] = [];
    const bayGuides: THREE.Mesh[] = [];
    for (let floor = 0; floor < SKYLINE_FLOORS; floor += 1) {
      const slot = state.slots[bay][floor];
      const girder = buildGirderMesh(placedGirderMat);
      girder.position.set(slot.x, slot.y, slot.z);
      girder.rotation.y = slot.angle;
      girder.visible = false;
      sceneGroup.add(girder);
      bayMeshes.push(girder);

      const guide = new THREE.Mesh(new THREE.BoxGeometry(3.3, 1.05, 1.1), guideMat);
      guide.position.set(slot.x, slot.y, slot.z);
      guide.rotation.y = slot.angle;
      guide.visible = floor === 0;
      sceneGroup.add(guide);
      bayGuides.push(guide);
    }
    slotMeshes.push(bayMeshes);
    guideMeshes.push(bayGuides);
  }

  // Rooftop flagpole on center bay (Bay 1)
  const centerRoofPos = arcToWorld(BAY_ANGLES[1]);
  const roofTopY = getFloorY(SKYLINE_FLOORS - 1) + 0.55;
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xe9ecef, metalness: 0.5, roughness: 0.3 });
  const flagpole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3.6, 8), poleMat);
  flagpole.position.set(centerRoofPos.x, roofTopY + 1.8, centerRoofPos.z);
  flagpole.visible = false;
  sceneGroup.add(flagpole);

  const flagMat = new THREE.MeshStandardMaterial({ color: 0xe63946, roughness: 0.6, side: THREE.DoubleSide });
  const flagMesh = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.95, 0.08), flagMat);
  flagMesh.position.set(centerRoofPos.x + 0.85, roofTopY + 0.6, centerRoofPos.z);
  flagMesh.visible = false;
  sceneGroup.add(flagMesh);

  // Confetti pool
  const confettiGeo = new THREE.BoxGeometry(0.24, 0.14, 0.05);
  const confettiMats = CONFETTI_COLORS.map(
    (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.5, side: THREE.DoubleSide }),
  );
  const confetti: ConfettiPiece[] = [];
  let lastSnappedSlot: { bay: number; floor: number } | null = null;

  function clearConfetti(): void {
    for (const piece of confetti) {
      sceneGroup.remove(piece.mesh);
    }
    confetti.length = 0;
  }

  function spawnCelebrationConfetti(): void {
    const center = arcToWorld(BAY_ANGLES[1]);
    const originY = roofTopY + 2.5;
    for (let i = 0; i < 64; i += 1) {
      const mat = confettiMats[i % confettiMats.length];
      const mesh = new THREE.Mesh(confettiGeo, mat);
      const angle = (i / 64) * Math.PI * 2 + Math.random() * 0.3;
      const speed = 2.5 + Math.random() * 4.5;
      const piece: ConfettiPiece = {
        x: center.x + (Math.random() - 0.5) * 3.0,
        y: originY + Math.random() * 1.2,
        z: center.z + (Math.random() - 0.5) * 2.0,
        vx: Math.cos(angle) * speed,
        vy: 4.0 + Math.random() * 4.5,
        vz: Math.sin(angle) * speed,
        rotSpeedX: (Math.random() - 0.5) * 10,
        rotSpeedY: (Math.random() - 0.5) * 10,
        life: 3.5 + Math.random() * 1.5,
        maxLife: 5.0,
        mesh,
      };
      mesh.position.set(piece.x, piece.y, piece.z);
      sceneGroup.add(mesh);
      confetti.push(piece);
    }
  }

  function updateConfetti(dt: number): void {
    for (let i = confetti.length - 1; i >= 0; i -= 1) {
      const p = confetti[i];
      p.life -= dt;
      if (p.life <= 0 || p.y < 0.05) {
        sceneGroup.remove(p.mesh);
        confetti.splice(i, 1);
        continue;
      }
      p.vy -= 5.8 * dt;
      p.vx *= 0.99;
      p.vz *= 0.99;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.mesh.position.set(p.x, p.y, p.z);
      p.mesh.rotation.x += p.rotSpeedX * dt;
      p.mesh.rotation.y += p.rotSpeedY * dt;
    }
  }

  function isSlotSupported(bay: number, floor: number): boolean {
    if (bay < 0 || bay >= SKYLINE_BAYS || floor < 0 || floor >= SKYLINE_FLOORS) {
      return false;
    }
    if (floor === 0) return true;
    return state.slots[bay][floor - 1].girderId !== null;
  }

  function findClosestTargetSlot(): SkylineSlot | null {
    let bestSlot: SkylineSlot | null = null;
    let bestScore = Infinity;

    for (let bay = 0; bay < SKYLINE_BAYS; bay += 1) {
      for (let floor = 0; floor < SKYLINE_FLOORS; floor += 1) {
        const slot = state.slots[bay][floor];
        const angleDist = Math.abs(state.boomAngle - slot.angle);
        const yDist = Math.abs(state.hookY - slot.y);
        if (angleDist <= SNAP_ANGLE_TOL && yDist <= SNAP_Y_TOL) {
          const score = angleDist / SNAP_ANGLE_TOL + yDist / SNAP_Y_TOL;
          if (score < bestScore) {
            bestScore = score;
            bestSlot = slot;
          }
        }
      }
    }
    return bestSlot;
  }

  function handleActionPress(): void {
    if (state.heldGirder === null) {
      // Attempt pickup from supply yard
      if (state.placedCount >= SKYLINE_TARGET_GIRDERS) return;
      const angleDiff = Math.abs(state.boomAngle - SUPPLY_ANGLE);
      const yDiff = Math.abs(state.hookY - SUPPLY_PICKUP_Y);
      if (angleDiff <= SUPPLY_PICKUP_ANGLE_TOL && yDiff <= SUPPLY_PICKUP_Y_TOL) {
        state.heldGirder = { id: nextGirderId };
        nextGirderId += 1;
        state.pickupCount += 1;
        state.lastDropOutcome = 'none';
        playPickupCue(audioCtx);
      }
      return;
    }

    // Attempt release onto a slot
    const targetSlot = findClosestTargetSlot();
    if (!targetSlot) {
      // Miss: gentle return of the exact same girder to hand
      state.returnCount += 1;
      state.returnTimer = RETURN_BOUNCE_DURATION;
      state.lastDropOutcome = 'miss';
      playReturnCue(audioCtx);
      return;
    }

    if (targetSlot.girderId !== null) {
      // Occupied: gentle return of the exact same girder to hand
      state.returnCount += 1;
      state.returnTimer = RETURN_BOUNCE_DURATION;
      state.lastDropOutcome = 'occupied';
      playReturnCue(audioCtx);
      return;
    }

    if (!isSlotSupported(targetSlot.bay, targetSlot.floor)) {
      // Unsupported: gentle return of the exact same girder to hand
      state.returnCount += 1;
      state.returnTimer = RETURN_BOUNCE_DURATION;
      state.lastDropOutcome = 'unsupported';
      playReturnCue(audioCtx);
      return;
    }

    // Valid placement! Snap girder into slot
    targetSlot.girderId = state.heldGirder.id;
    state.heldGirder = null;
    state.placedCount += 1;
    state.snapCount += 1;
    state.snapTimer = SNAP_PULSE_DURATION;
    state.lastDropOutcome = 'snapped';
    lastSnappedSlot = { bay: targetSlot.bay, floor: targetSlot.floor };
    playSnapCue(audioCtx);

    if (state.placedCount >= SKYLINE_TARGET_GIRDERS && !state.complete) {
      state.flagRaised = true;
      state.complete = true;
      spawnCelebrationConfetti();
      playWinFanfare(audioCtx);
      if (!completionNotified) {
        completionNotified = true;
        context.onComplete(snapshot());
      }
    }
  }

  function syncVisuals(): void {
    boomPivot.rotation.y = state.boomAngle;

    const cableLength = Math.max(0.4, CRANE_BOOM_HEIGHT - state.hookY);
    cableMesh.scale.set(1, cableLength, 1);
    cableMesh.position.set(0, -cableLength / 2, CRANE_BOOM_RADIUS);

    const localHookY = state.hookY - CRANE_BOOM_HEIGHT;
    hookGroup.position.set(0, localHookY, CRANE_BOOM_RADIUS);

    heldGirderMesh.visible = state.heldGirder !== null;
    if (state.heldGirder !== null) {
      if (state.returnTimer > 0) {
        const t = 1 - state.returnTimer / RETURN_BOUNCE_DURATION;
        const bounce = Math.sin(t * Math.PI) * 0.65;
        heldGirderMesh.position.set(0, -0.85 - bounce, 0);
        heldGirderMesh.rotation.z = Math.sin(t * Math.PI * 3) * 0.12;
      } else {
        heldGirderMesh.position.set(0, -0.85, 0);
        heldGirderMesh.rotation.z = 0;
      }
    }

    for (let bay = 0; bay < SKYLINE_BAYS; bay += 1) {
      for (let floor = 0; floor < SKYLINE_FLOORS; floor += 1) {
        const slot = state.slots[bay][floor];
        const mesh = slotMeshes[bay][floor];
        const guide = guideMeshes[bay][floor];

        const occupied = slot.girderId !== null;
        mesh.visible = occupied;
        if (occupied) {
          const isJustSnapped =
            lastSnappedSlot?.bay === bay && lastSnappedSlot?.floor === floor && state.snapTimer > 0;
          if (isJustSnapped) {
            const pulse = Math.sin((state.snapTimer / SNAP_PULSE_DURATION) * Math.PI) * 0.12;
            mesh.scale.set(1 + pulse, 1 - pulse * 0.5, 1 + pulse);
          } else {
            mesh.scale.set(1, 1, 1);
          }
        }

        guide.visible = !occupied && isSlotSupported(bay, floor);
      }
    }

    flagpole.visible = state.flagRaised;
    flagMesh.visible = state.flagRaised;
    if (state.flagRaised) {
      const flagY = roofTopY + 0.6 + state.flagProgress * 2.4;
      flagMesh.position.set(centerRoofPos.x + 0.85, flagY, centerRoofPos.z);
      flagMesh.rotation.y = Math.sin(elapsed * 4.5) * 0.15;
    }
  }

  function getHint(): string {
    if (state.complete) {
      return 'Skyscraper complete! Look at that flag!';
    }
    if (state.returnTimer > 0) {
      if (state.lastDropOutcome === 'unsupported') {
        return 'Build floor by floor! Place a girder underneath first.';
      }
      if (state.lastDropOutcome === 'occupied') {
        return 'That spot already has a girder! Try an open spot.';
      }
      if (state.lastDropOutcome === 'miss') {
        return 'Line up the hook with a glowing slot before releasing!';
      }
    }
    if (state.heldGirder === null) {
      return 'Swing to the supply yard, lower the hook, and press Space to grab a girder.';
    }
    return 'Swing over a glowing bay slot and press Space to snap the girder in place.';
  }

  function snapshot(): JobSnapshot {
    const counters: readonly JobCounter[] = [
      { id: 'girders', label: 'Girders Placed', value: state.placedCount, target: SKYLINE_TARGET_GIRDERS },
    ];
    return {
      siteId: 'skyline',
      counters,
      machine: 'Tower Crane',
      availableActions: AVAILABLE_ACTIONS,
      hint: getHint(),
      checkpoint: {
        placedCount: state.placedCount,
        holdingGirder: state.heldGirder !== null,
        heldGirderId: state.heldGirder?.id ?? 0,
        boomAngle: Number(state.boomAngle.toFixed(3)),
        hookY: Number(state.hookY.toFixed(3)),
        flagRaised: state.flagRaised,
        complete: state.complete,
      },
      complete: state.complete,
    };
  }

  function step(dt: number, actions: ReadonlySet<ActionId>): void {
    if (disposed) return;
    const clampedDt = Math.max(0, Math.min(dt, 0.1));
    elapsed += clampedDt;

    const precision = actions.has('modifier') ? FINE_MULTIPLIER : 1;

    // Swing boom along the hook arc
    let swingDir = 0;
    if (actions.has('left')) swingDir -= 1;
    if (actions.has('right')) swingDir += 1;
    if (swingDir !== 0) {
      state.boomAngle = clamp(
        state.boomAngle + swingDir * SWING_SPEED * precision * clampedDt,
        MIN_BOOM_ANGLE,
        MAX_BOOM_ANGLE,
      );
    }

    // Hoist hook up / down
    let hoistDir = 0;
    if (actions.has('forward')) hoistDir += 1;
    if (actions.has('reverse')) hoistDir -= 1;
    if (hoistDir !== 0) {
      state.hookY = clamp(
        state.hookY + hoistDir * HOIST_SPEED * precision * clampedDt,
        MIN_HOOK_Y,
        MAX_HOOK_Y,
      );
    }

    if (state.returnTimer > 0) {
      state.returnTimer = Math.max(0, state.returnTimer - clampedDt);
    }
    if (state.snapTimer > 0) {
      state.snapTimer = Math.max(0, state.snapTimer - clampedDt);
    }

    if (state.flagRaised && state.flagProgress < 1) {
      state.flagProgress = Math.min(1, state.flagProgress + FLAG_RAISE_SPEED * clampedDt);
    }

    const actionPressed = actions.has('action');
    const actionJustPressed = actionPressed && !prevActionPressed;
    prevActionPressed = actionPressed;

    if (actionJustPressed) {
      handleActionPress();
    }

    updateConfetti(clampedDt);
    syncVisuals();
  }

  function reset(): void {
    if (disposed) return;
    state.boomAngle = -0.35;
    state.hookY = 7.0;
    state.heldGirder = null;
    state.slots = createInitialSlots();
    state.placedCount = 0;
    state.pickupCount = 0;
    state.snapCount = 0;
    state.returnCount = 0;
    state.lastDropOutcome = 'none';
    state.returnTimer = 0;
    state.snapTimer = 0;
    state.flagRaised = false;
    state.flagProgress = 0;
    state.complete = false;
    nextGirderId = 1;
    completionNotified = false;
    prevActionPressed = false;
    lastSnappedSlot = null;
    clearConfetti();
    syncVisuals();
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    clearConfetti();
    disposeGroup(sceneGroup);
    confettiGeo.dispose();
    for (const mat of confettiMats) {
      mat.dispose();
    }
    if (audioCtx && typeof audioCtx.close === 'function') {
      void audioCtx.close().catch(() => undefined);
    }
  }

  syncVisuals();

  return {
    siteId: 'skyline',
    sceneGroup,
    step,
    snapshot,
    reset,
    dispose,
    getState: () => state,
    getHookPosition: () => {
      const { x, z } = arcToWorld(state.boomAngle);
      return { x, y: state.hookY, z };
    },
    getSupplyPosition: () => {
      const { x, z } = arcToWorld(SUPPLY_ANGLE);
      return { x, y: SUPPLY_PICKUP_Y, z };
    },
    getSlotPosition: (bay: number, floor: number) => {
      const slot = state.slots[bay]?.[floor];
      if (!slot) throw new Error(`Invalid skyline slot (${bay}, ${floor})`);
      return { x: slot.x, y: slot.y, z: slot.z };
    },
    isSlotSupported,
    getActiveConfettiCount: () => confetti.length,
  };
}
