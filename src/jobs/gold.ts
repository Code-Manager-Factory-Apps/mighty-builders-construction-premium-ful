import * as THREE from 'three';
import type { ActionId, JobContext, JobCounter, JobSession, JobSnapshot } from '../contracts';
import { ParticlePool } from '../engine/effects';
import {
  applyVehicleStateToRig,
  createMachineRig,
  createVehicleState,
  stepVehicleMotion,
  type VehicleState,
} from '../engine/machines';
import { TerrainSampler, createTerrainWorld, type TerrainBounds } from '../engine/terrain';

export const GOLD_SPOT_COUNT = 9;
export const GOLD_TARGET_NUGGETS = 6;
export const GOLD_ROCK_COUNT = 3;

export const GOLD_BOUNDS: TerrainBounds = {
  minX: -20,
  maxX: 20,
  minZ: -20,
  maxZ: 20,
};

export const SORTING_TABLE_ZONE = {
  x: 0,
  z: 14,
  radius: 3.4,
} as const;

export type GoldMachineId = 'excavator' | 'hauler';
export type DigSpotOutcome = 'nugget' | 'rock';
export type DigSpotStage = 'undug' | 'dirt' | 'revealed';

export interface GoldDigSpotState {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly outcome: DigSpotOutcome;
  stage: DigSpotStage;
  nuggetAvailable: boolean;
  collected: boolean;
  delivered: boolean;
}

export interface GoldState {
  machine: GoldMachineId;
  excavator: VehicleState;
  hauler: VehicleState;
  carryingNugget: boolean;
  carriedSpotId: number | null;
  digTimer: number;
  dumpTimer: number;
  discoveredNuggets: number;
  discoveredRocks: number;
  deliveredNuggets: number;
  chimeCount: number;
  thudCount: number;
  spots: GoldDigSpotState[];
  complete: boolean;
}

export interface GoldJobSession extends JobSession {
  readonly sceneGroup: THREE.Group;
  getState(): Readonly<GoldState>;
  getActiveParticleCount(): number;
}

const AVAILABLE_ACTIONS: readonly ActionId[] = [
  'forward',
  'reverse',
  'left',
  'right',
  'action',
  'modifier',
  'switchMachine',
  'cameraLeft',
  'cameraRight',
  'cameraUp',
  'cameraDown',
];

const SPOT_COORDINATES: readonly Readonly<{ x: number; z: number }>[] = [
  // Lower-mid ridge
  { x: -9, z: 4 },
  { x: 0, z: 3 },
  { x: 9, z: 4 },
  // Mid hill
  { x: -11, z: -3 },
  { x: 0, z: -4 },
  { x: 11, z: -3 },
  // Upper hill
  { x: -9, z: -11 },
  { x: 0, z: -12 },
  { x: 9, z: -11 },
];

// Guaranteed 6 nuggets and 3 rocks across the 9 marked spots.
const SPOT_OUTCOMES: readonly DigSpotOutcome[] = [
  'nugget',
  'rock',
  'nugget',
  'nugget',
  'nugget',
  'rock',
  'nugget',
  'rock',
  'nugget',
];

const EXCAVATOR_SPAWN = { x: -5, z: 12, yaw: Math.PI } as const;
const HAULER_SPAWN = { x: 6, z: 12, yaw: Math.PI } as const;

const EXCAVATOR_DIG_RADIUS = 2.85;
const HAULER_PICKUP_RADIUS = 2.4;
const ACTION_ANIM_DURATION = 0.4;

/**
 * Smooth, drivable elevation across Gold Hill:
 * - Sorting table flat (z >= 8): y = 0
 * - Gentle hill slope (z < 8): rises smoothly up to y = 2.4 at z = -16
 */
export function getGoldHillHeight(x: number, z: number): number {
  const mound = Math.sin(x * 0.14) * 0.12;
  if (z >= 8) return 0;
  const slope = Math.min(2.4, Math.max(0, (8 - z) * 0.1));
  return Math.max(0, slope + mound * Math.min(1, (8 - z) / 6));
}

function distance2D(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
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

function playChime(audioCtx: AudioContext | null): void {
  if (!audioCtx) return;
  try {
    const now = audioCtx.currentTime;
    const notes = [880, 1318.5];
    for (let i = 0; i < notes.length; i += 1) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notes[i], now + i * 0.08);
      gain.gain.setValueAtTime(0.001, now + i * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.2, now + i * 0.08 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.28);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + i * 0.08);
      osc.stop(now + i * 0.08 + 0.3);
    }
  } catch {
    // Ignore audio errors in restricted or headless environments.
  }
}

function playThud(audioCtx: AudioContext | null): void {
  if (!audioCtx) return;
  try {
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.18);
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.22);
  } catch {
    // Ignore audio errors in restricted or headless environments.
  }
}

interface SpotVisuals {
  readonly group: THREE.Group;
  readonly marker: THREE.Mesh;
  readonly dirt: THREE.Mesh;
  readonly nugget: THREE.Mesh;
  readonly rock: THREE.Mesh;
}

export function createGoldJob(context: JobContext): GoldJobSession {
  const terrainSampler = new TerrainSampler(GOLD_BOUNDS, getGoldHillHeight);
  const terrainWorld = createTerrainWorld({
    bounds: GOLD_BOUNDS,
    heightAt: getGoldHillHeight,
    baseColor: 0xd9b073,
    accentColor: 0xb88446,
    borderColor: 0x7a5938,
  });

  const sceneGroup = new THREE.Group();
  sceneGroup.name = 'gold-hill-job';
  sceneGroup.add(terrainWorld.group);

  const particles = new ParticlePool(180);
  sceneGroup.add(particles.mesh);

  const excavatorRig = createMachineRig('excavator');
  const haulerRig = createMachineRig('dumptruck');
  sceneGroup.add(excavatorRig.root, haulerRig.root);

  const disposables: Array<{ dispose(): void }> = [];

  // Nugget cargo visual inside the hauler bed
  const cargoGeo = new THREE.DodecahedronGeometry(0.45, 0);
  const cargoMat = new THREE.MeshStandardMaterial({
    color: 0xffd23f,
    emissive: 0x996600,
    emissiveIntensity: 0.35,
    roughness: 0.25,
    metalness: 0.75,
    flatShading: true,
  });
  const haulerCargoMesh = new THREE.Mesh(cargoGeo, cargoMat);
  haulerCargoMesh.position.set(0, 1.35, -0.45);
  haulerRig.body.add(haulerCargoMesh);
  disposables.push(cargoGeo, cargoMat);

  // Sorting table visual
  const tableGroup = new THREE.Group();
  const tableY = getGoldHillHeight(SORTING_TABLE_ZONE.x, SORTING_TABLE_ZONE.z);
  tableGroup.position.set(SORTING_TABLE_ZONE.x, tableY, SORTING_TABLE_ZONE.z);

  const woodGeo = new THREE.BoxGeometry(3.2, 0.22, 1.8);
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x8b5a2b, roughness: 0.85, flatShading: true });
  const legGeo = new THREE.BoxGeometry(0.24, 1.0, 0.24);
  const ringGeo = new THREE.RingGeometry(SORTING_TABLE_ZONE.radius - 0.2, SORTING_TABLE_ZONE.radius, 28);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshStandardMaterial({
    color: 0xffd23f,
    roughness: 0.5,
    side: THREE.DoubleSide,
  });

  const tableTop = new THREE.Mesh(woodGeo, woodMat);
  tableTop.position.set(0, 1.05, 0);
  tableGroup.add(tableTop);

  for (const [lx, lz] of [
    [-1.35, -0.7],
    [1.35, -0.7],
    [-1.35, 0.7],
    [1.35, 0.7],
  ]) {
    const leg = new THREE.Mesh(legGeo, woodMat);
    leg.position.set(lx, 0.5, lz);
    tableGroup.add(leg);
  }

  const dropRing = new THREE.Mesh(ringGeo, ringMat);
  dropRing.position.set(0, 0.04, 0);
  tableGroup.add(dropRing);

  const tableNuggetMeshes: THREE.Mesh[] = [];
  for (let i = 0; i < GOLD_TARGET_NUGGETS; i += 1) {
    const nuggetMesh = new THREE.Mesh(cargoGeo, cargoMat);
    nuggetMesh.scale.setScalar(0.65);
    const col = i % 3;
    const row = Math.floor(i / 3);
    nuggetMesh.position.set(-0.9 + col * 0.9, 1.35, -0.35 + row * 0.7);
    nuggetMesh.visible = false;
    tableGroup.add(nuggetMesh);
    tableNuggetMeshes.push(nuggetMesh);
  }

  sceneGroup.add(tableGroup);
  disposables.push(woodGeo, woodMat, legGeo, ringGeo, ringMat);

  // Spot visuals
  const markerGeo = new THREE.RingGeometry(0.75, 1.05, 18);
  markerGeo.rotateX(-Math.PI / 2);
  const markerMat = new THREE.MeshStandardMaterial({ color: 0xffb703, roughness: 0.6, side: THREE.DoubleSide });
  const dirtGeo = new THREE.CylinderGeometry(0.85, 1.15, 0.35, 10);
  const dirtMat = new THREE.MeshStandardMaterial({ color: 0x6f4e37, roughness: 0.95, flatShading: true });
  const rockGeo = new THREE.DodecahedronGeometry(0.65, 0);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x7b8087, roughness: 0.88, flatShading: true });
  disposables.push(markerGeo, markerMat, dirtGeo, dirtMat, rockGeo, rockMat);

  function createInitialSpots(): GoldDigSpotState[] {
    return SPOT_COORDINATES.map((coord, index) => ({
      id: index,
      x: coord.x,
      y: getGoldHillHeight(coord.x, coord.z),
      z: coord.z,
      outcome: SPOT_OUTCOMES[index],
      stage: 'undug',
      nuggetAvailable: false,
      collected: false,
      delivered: false,
    }));
  }

  const state: GoldState = {
    machine: 'excavator',
    excavator: createVehicleState(EXCAVATOR_SPAWN.x, EXCAVATOR_SPAWN.z, EXCAVATOR_SPAWN.yaw, terrainSampler),
    hauler: createVehicleState(HAULER_SPAWN.x, HAULER_SPAWN.z, HAULER_SPAWN.yaw, terrainSampler),
    carryingNugget: false,
    carriedSpotId: null,
    digTimer: 0,
    dumpTimer: 0,
    discoveredNuggets: 0,
    discoveredRocks: 0,
    deliveredNuggets: 0,
    chimeCount: 0,
    thudCount: 0,
    spots: createInitialSpots(),
    complete: false,
  };

  const spotVisuals: SpotVisuals[] = state.spots.map((spot) => {
    const group = new THREE.Group();
    group.position.set(spot.x, spot.y, spot.z);

    const marker = new THREE.Mesh(markerGeo, markerMat);
    marker.position.y = 0.04;

    const dirt = new THREE.Mesh(dirtGeo, dirtMat);
    dirt.position.y = 0.17;

    const nugget = new THREE.Mesh(cargoGeo, cargoMat);
    nugget.position.y = 0.55;

    const rock = new THREE.Mesh(rockGeo, rockMat);
    rock.position.y = 0.52;

    group.add(marker, dirt, nugget, rock);
    sceneGroup.add(group);
    return { group, marker, dirt, nugget, rock };
  });

  const audioCtx = createAudioContext();
  let disposed = false;
  let completionNotified = false;
  let prevSwitchPressed = false;
  let prevActionPressed = false;

  function syncVisuals(): void {
    const excState: VehicleState = {
      ...state.excavator,
      actionAmount: state.digTimer > 0 ? Math.max(state.excavator.actionAmount, state.digTimer / ACTION_ANIM_DURATION) : state.excavator.actionAmount,
    };
    const haulState: VehicleState = {
      ...state.hauler,
      actionAmount: state.dumpTimer > 0 ? Math.max(state.hauler.actionAmount, state.dumpTimer / ACTION_ANIM_DURATION) : state.hauler.actionAmount,
    };

    applyVehicleStateToRig(excState, excavatorRig, terrainSampler);
    applyVehicleStateToRig(haulState, haulerRig, terrainSampler);
    haulerCargoMesh.visible = state.carryingNugget;

    for (let i = 0; i < state.spots.length; i += 1) {
      const spot = state.spots[i];
      const vis = spotVisuals[i];
      vis.marker.visible = spot.stage === 'undug';
      vis.dirt.visible = spot.stage !== 'undug';
      vis.nugget.visible = spot.stage === 'revealed' && spot.outcome === 'nugget' && spot.nuggetAvailable;
      vis.rock.visible = spot.stage === 'revealed' && spot.outcome === 'rock';
    }

    for (let i = 0; i < tableNuggetMeshes.length; i += 1) {
      tableNuggetMeshes[i].visible = i < state.deliveredNuggets;
    }
  }

  function handleExcavatorDig(actionJustPressed: boolean): void {
    if (!actionJustPressed) return;
    state.digTimer = ACTION_ANIM_DURATION;

    // Find closest non-revealed spot within excavator dig reach.
    let target: GoldDigSpotState | null = null;
    let bestDist = Infinity;
    for (const spot of state.spots) {
      const dist = distance2D(state.excavator.x, state.excavator.z, spot.x, spot.z);
      if (dist <= EXCAVATOR_DIG_RADIUS && dist < bestDist) {
        bestDist = dist;
        target = spot;
      }
    }
    if (!target) return;

    // Revisiting a revealed spot never creates extra loot or counters.
    if (target.stage === 'revealed') {
      return;
    }

    const origin = new THREE.Vector3(target.x, target.y + 0.5, target.z);
    state.excavator.squash = 0.25;

    if (target.stage === 'undug') {
      target.stage = 'dirt';
      particles.emit('dust', origin, 10, 1);
      return;
    }

    // Stage 2: reveal nugget or rock.
    target.stage = 'revealed';
    if (target.outcome === 'nugget') {
      target.nuggetAvailable = true;
      state.discoveredNuggets += 1;
      state.chimeCount += 1;
      particles.emit('sparkle', origin, 16, 1.15);
      playChime(audioCtx);
    } else {
      target.nuggetAvailable = false;
      state.discoveredRocks += 1;
      state.thudCount += 1;
      particles.emit('gravel', origin, 12, 1);
      playThud(audioCtx);
    }
  }

  function handleHaulerPickup(): void {
    if (state.carryingNugget) return;
    for (const spot of state.spots) {
      if (spot.stage !== 'revealed' || spot.outcome !== 'nugget' || !spot.nuggetAvailable || spot.collected) {
        continue;
      }
      if (distance2D(state.hauler.x, state.hauler.z, spot.x, spot.z) <= HAULER_PICKUP_RADIUS) {
        spot.nuggetAvailable = false;
        spot.collected = true;
        state.carryingNugget = true;
        state.carriedSpotId = spot.id;
        particles.emit('sparkle', new THREE.Vector3(spot.x, spot.y + 0.6, spot.z), 8, 0.8);
        break;
      }
    }
  }

  function handleHaulerDelivery(actionJustPressed: boolean): void {
    if (!actionJustPressed) return;
    state.dumpTimer = ACTION_ANIM_DURATION;

    if (!state.carryingNugget || state.carriedSpotId === null) {
      return;
    }

    const atTable =
      distance2D(state.hauler.x, state.hauler.z, SORTING_TABLE_ZONE.x, SORTING_TABLE_ZONE.z) <=
      SORTING_TABLE_ZONE.radius;
    if (!atTable) return;

    const spot = state.spots[state.carriedSpotId];
    state.carryingNugget = false;
    state.carriedSpotId = null;

    if (!spot || spot.delivered) {
      return;
    }

    spot.delivered = true;
    state.deliveredNuggets += 1;
    state.chimeCount += 1;
    state.hauler.squash = 0.25;

    const tableOrigin = new THREE.Vector3(SORTING_TABLE_ZONE.x, tableY + 1.2, SORTING_TABLE_ZONE.z);
    particles.emit('sparkle', tableOrigin, 14, 1.1);
    if (state.deliveredNuggets >= GOLD_TARGET_NUGGETS) {
      particles.emit('confetti', tableOrigin, 28, 1.2);
    }
    playChime(audioCtx);
  }

  function buildHint(): string {
    if (state.complete) {
      return 'Gold Hill complete! All six nuggets delivered to the sorting table!';
    }
    if (state.machine === 'excavator') {
      const hasDirt = state.spots.some((s) => s.stage === 'dirt');
      if (hasDirt) {
        return 'Press Space again at the dirt mound to reveal what is underneath.';
      }
      if (state.discoveredNuggets < GOLD_TARGET_NUGGETS) {
        return 'Drive the excavator to a marked spot and press Space twice to dig.';
      }
      return 'All nuggets uncovered! Press V to switch to the Hauler.';
    }
    if (state.carryingNugget) {
      const atTable =
        distance2D(state.hauler.x, state.hauler.z, SORTING_TABLE_ZONE.x, SORTING_TABLE_ZONE.z) <=
        SORTING_TABLE_ZONE.radius;
      return atTable
        ? 'Press Space to deliver the gold nugget to the sorting table!'
        : 'Drive the Hauler to the sorting table to deliver your nugget.';
    }
    const availableNugget = state.spots.some((s) => s.stage === 'revealed' && s.nuggetAvailable);
    if (availableNugget) {
      return 'Drive the Hauler over a gleaming gold nugget to pick it up.';
    }
    return 'Press V to switch to the Excavator and dig for more nuggets.';
  }

  function snapshot(): JobSnapshot {
    const counters: readonly JobCounter[] = [
      { id: 'discovered', label: 'Nuggets Found', value: state.discoveredNuggets, target: GOLD_TARGET_NUGGETS },
      { id: 'delivered', label: 'Nuggets Delivered', value: state.deliveredNuggets, target: GOLD_TARGET_NUGGETS },
    ];
    return {
      siteId: 'gold',
      counters,
      machine: state.machine === 'excavator' ? 'Excavator' : 'Hauler',
      availableActions: AVAILABLE_ACTIONS,
      hint: buildHint(),
      checkpoint: {
        machine: state.machine,
        discoveredNuggets: state.discoveredNuggets,
        deliveredNuggets: state.deliveredNuggets,
        carryingNugget: state.carryingNugget,
        complete: state.complete,
      },
      complete: state.complete,
    };
  }

  function step(dt: number, actions: ReadonlySet<ActionId>): void {
    if (disposed) return;
    const clampedDt = Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.1)) : 0;

    const switchPressed = actions.has('switchMachine');
    if (switchPressed && !prevSwitchPressed) {
      state.machine = state.machine === 'excavator' ? 'hauler' : 'excavator';
    }
    prevSwitchPressed = switchPressed;

    const actionPressed = actions.has('action');
    const actionJustPressed = actionPressed && !prevActionPressed;
    prevActionPressed = actionPressed;

    if (state.digTimer > 0) {
      state.digTimer = Math.max(0, state.digTimer - clampedDt);
    }
    if (state.dumpTimer > 0) {
      state.dumpTimer = Math.max(0, state.dumpTimer - clampedDt);
    }

    if (state.machine === 'excavator') {
      stepVehicleMotion(state.excavator, actions, terrainSampler, clampedDt, { maxSpeed: 8.5 });
      handleExcavatorDig(actionJustPressed);
    } else {
      stepVehicleMotion(state.hauler, actions, terrainSampler, clampedDt, { maxSpeed: 10.5 });
      handleHaulerPickup();
      handleHaulerDelivery(actionJustPressed);
    }

    particles.update(clampedDt);
    syncVisuals();

    if (state.deliveredNuggets >= GOLD_TARGET_NUGGETS && !state.complete) {
      state.complete = true;
      if (!completionNotified) {
        completionNotified = true;
        context.onComplete(snapshot());
      }
    }
  }

  function reset(): void {
    if (disposed) return;
    state.machine = 'excavator';
    state.excavator = createVehicleState(EXCAVATOR_SPAWN.x, EXCAVATOR_SPAWN.z, EXCAVATOR_SPAWN.yaw, terrainSampler);
    state.hauler = createVehicleState(HAULER_SPAWN.x, HAULER_SPAWN.z, HAULER_SPAWN.yaw, terrainSampler);
    state.carryingNugget = false;
    state.carriedSpotId = null;
    state.digTimer = 0;
    state.dumpTimer = 0;
    state.discoveredNuggets = 0;
    state.discoveredRocks = 0;
    state.deliveredNuggets = 0;
    state.chimeCount = 0;
    state.thudCount = 0;
    state.spots = createInitialSpots();
    state.complete = false;
    completionNotified = false;
    prevSwitchPressed = false;
    prevActionPressed = false;
    particles.clear();
    syncVisuals();
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    particles.clear();
    particles.dispose();
    terrainWorld.dispose();
    excavatorRig.dispose();
    haulerRig.dispose();
    for (const item of disposables) {
      item.dispose();
    }
    if (audioCtx && typeof audioCtx.close === 'function') {
      void audioCtx.close().catch(() => undefined);
    }
  }

  syncVisuals();

  return {
    siteId: 'gold',
    sceneGroup,
    step,
    snapshot,
    reset,
    dispose,
    getState: () => state,
    getActiveParticleCount: () => particles.activeCount(),
  };
}
