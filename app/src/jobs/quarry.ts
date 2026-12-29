import * as THREE from 'three';
import type { ActionId, JobContext, JobCounter, JobSession, JobSnapshot } from '../contracts';

export const QUARRY_TARGET_ROCKS = 10;
export const QUARRY_TARGET_LOADS = 3;
export const QUARRY_BOUNDS = { minX: -20, maxX: 20, minZ: -20, maxZ: 20 } as const;
export const CRUSHER_ZONE = { x: 0, z: 16, radius: 3.4 } as const;

export type QuarryMachineId = 'bulldozer' | 'dumpTruck';

export interface QuarryRockState {
  readonly id: number;
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly radius: number;
  crushed: boolean;
  gravelAvailable: boolean;
}

export interface QuarryVehicleState {
  x: number;
  z: number;
  y: number;
  heading: number;
  speed: number;
}

export interface QuarryParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  kind: 'dust' | 'chunk';
  mesh: THREE.Mesh;
}

export interface QuarryState {
  machine: QuarryMachineId;
  bulldozer: QuarryVehicleState;
  dumpTruck: QuarryVehicleState;
  carryingCargo: boolean;
  bladeDown: boolean;
  bladeTimer: number;
  dumpTimer: number;
  crushedCount: number;
  deliveredLoads: number;
  crunchCount: number;
  rocks: QuarryRockState[];
  complete: boolean;
}

export interface QuarryJobSession extends JobSession {
  readonly sceneGroup: THREE.Group;
  getState(): Readonly<QuarryState>;
  getBladePosition(): { x: number; y: number; z: number };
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

const ROCK_COORDINATES: readonly Readonly<{ x: number; z: number }>[] = [
  // Lower terrace approaches
  { x: -10, z: 11 },
  { x: 10, z: 11 },
  // Middle terrace
  { x: -13, z: 1 },
  { x: -4.5, z: -1 },
  { x: 4.5, z: -1 },
  { x: 13, z: 1 },
  // Upper terrace
  { x: -13, z: -13 },
  { x: -4.5, z: -14 },
  { x: 4.5, z: -14 },
  { x: 13, z: -13 },
];

const BULLDOZER_SPAWN: Readonly<Omit<QuarryVehicleState, 'y'>> = {
  x: -5,
  z: 14,
  heading: Math.PI,
  speed: 0,
};

const DUMP_TRUCK_SPAWN: Readonly<Omit<QuarryVehicleState, 'y'>> = {
  x: 6,
  z: 14,
  heading: Math.PI,
  speed: 0,
};

const BULLDOZER_SPEED = 9.5;
const DUMP_TRUCK_SPEED = 11.0;
const BOOST_MULTIPLIER = 1.45;
const TURN_SPEED = 2.4;
const BLADE_OFFSET = 1.85;
const BLADE_CONTACT_RADIUS = 1.15;
const PICKUP_RADIUS = 2.35;
const CRUSH_ACTION_WINDOW = 0.28;
const DUMP_ANIMATION_DURATION = 0.45;

/**
 * Continuous elevation across the three connected quarry terraces:
 * - Lower terrace (z >= 9): y = 0
 * - Ramp 1 (5 < z < 9): smooth slope 0 -> 1.5
 * - Middle terrace (-5 <= z <= 5): y = 1.5
 * - Ramp 2 (-9 < z < -5): smooth slope 1.5 -> 3.0
 * - Upper terrace (z <= -9): y = 3.0
 */
export function getQuarryHeight(x: number, z: number): number {
  void x;
  if (z >= 9) return 0;
  if (z > 5) return ((9 - z) / 4) * 1.5;
  if (z >= -5) return 1.5;
  if (z > -9) return 1.5 + ((-5 - z) / 4) * 1.5;
  return 3.0;
}

export function clampToQuarryBounds(x: number, z: number): { x: number; z: number } {
  return {
    x: Math.max(QUARRY_BOUNDS.minX, Math.min(QUARRY_BOUNDS.maxX, x)),
    z: Math.max(QUARRY_BOUNDS.minZ, Math.min(QUARRY_BOUNDS.maxZ, z)),
  };
}

function distance2D(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
}

function playProceduralCrunch(audioCtx: AudioContext | null): void {
  if (!audioCtx) return;
  try {
    const now = audioCtx.currentTime;
    const duration = 0.22;
    const bufferSize = Math.max(1, Math.floor(audioCtx.sampleRate * duration));
    const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i += 1) {
      const env = 1 - i / bufferSize;
      data[i] = (Math.random() * 2 - 1) * env * env * 0.45;
    }
    const noise = audioCtx.createBufferSource();
    noise.buffer = buffer;

    const filter = audioCtx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(680, now);
    filter.frequency.exponentialRampToValueAtTime(140, now + duration);

    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.35, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + duration);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(audioCtx.destination);
    noise.start(now);
    noise.stop(now + duration);
  } catch {
    // Ignore audio errors in restricted or headless environments.
  }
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

function buildTerraceGeometry(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'quarry-terraces';

  const groundMat = new THREE.MeshStandardMaterial({ color: 0xc99f6d, roughness: 0.92 });
  const rampMat = new THREE.MeshStandardMaterial({ color: 0xb88c58, roughness: 0.9 });
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x8f6b47, roughness: 0.95 });

  // Lower terrace: z in [9, 22] -> center z = 15.5, depth = 13
  const lower = new THREE.Mesh(new THREE.BoxGeometry(44, 1, 13), groundMat);
  lower.position.set(0, -0.5, 15.5);
  group.add(lower);

  // Middle terrace: z in [-5, 5] -> center z = 0, depth = 10
  const middle = new THREE.Mesh(new THREE.BoxGeometry(44, 2.5, 10), groundMat);
  middle.position.set(0, 0.25, 0);
  group.add(middle);

  // Upper terrace: z in [-22, -9] -> center z = -15.5, depth = 13
  const upper = new THREE.Mesh(new THREE.BoxGeometry(44, 4, 13), groundMat);
  upper.position.set(0, 1.0, -15.5);
  group.add(upper);

  // Ramp 1 connecting Lower (y=0, z=9) to Middle (y=1.5, z=5)
  const ramp1Len = Math.hypot(4, 1.5);
  const ramp1 = new THREE.Mesh(new THREE.BoxGeometry(42, 0.4, ramp1Len), rampMat);
  ramp1.position.set(0, 0.55, 7);
  ramp1.rotation.x = Math.atan2(1.5, 4);
  group.add(ramp1);

  // Ramp 2 connecting Middle (y=1.5, z=-5) to Upper (y=3.0, z=-9)
  const ramp2 = new THREE.Mesh(new THREE.BoxGeometry(42, 0.4, ramp1Len), rampMat);
  ramp2.position.set(0, 2.05, -7);
  ramp2.rotation.x = Math.atan2(1.5, 4);
  group.add(ramp2);

  // Perimeter boundary berms
  const bermLeft = new THREE.Mesh(new THREE.BoxGeometry(1.5, 4.5, 45), wallMat);
  bermLeft.position.set(-21.75, 2.0, 0);
  const bermRight = new THREE.Mesh(new THREE.BoxGeometry(1.5, 4.5, 45), wallMat);
  bermRight.position.set(21.75, 2.0, 0);
  group.add(bermLeft, bermRight);

  return group;
}

function buildCrusherHopper(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'crusher-hopper';
  group.position.set(CRUSHER_ZONE.x, getQuarryHeight(CRUSHER_ZONE.x, CRUSHER_ZONE.z), CRUSHER_ZONE.z);

  const frameMat = new THREE.MeshStandardMaterial({ color: 0x455a64, roughness: 0.6, metalness: 0.3 });
  const hopperMat = new THREE.MeshStandardMaterial({ color: 0xd9483b, roughness: 0.5 });

  const base = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.5, 4.6), frameMat);
  base.position.set(0, 0.25, 0);
  const funnel = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 1.1, 1.8, 6), hopperMat);
  funnel.position.set(0, 1.4, 0);
  group.add(base, funnel);

  return group;
}

function buildBulldozerMesh(): { root: THREE.Group; blade: THREE.Mesh } {
  const root = new THREE.Group();
  root.name = 'bulldozer';

  const yellow = new THREE.MeshStandardMaterial({ color: 0xf4b41a, roughness: 0.45 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2f3640, roughness: 0.8 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.1, 2.6), yellow);
  body.position.set(0, 0.75, 0);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.9, 1.3), yellow);
  cab.position.set(0, 1.65, -0.35);
  const blade = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.9, 0.35), dark);
  blade.position.set(0, 0.55, BLADE_OFFSET);

  root.add(body, cab, blade);
  return { root, blade };
}

function buildDumpTruckMesh(): { root: THREE.Group; bed: THREE.Group; cargo: THREE.Mesh } {
  const root = new THREE.Group();
  root.name = 'dump-truck';

  const yellow = new THREE.MeshStandardMaterial({ color: 0xf7c52d, roughness: 0.45 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2f3640, roughness: 0.8 });
  const gravelMat = new THREE.MeshStandardMaterial({ color: 0x8d8d8d, roughness: 0.95 });

  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.3, 1.2), yellow);
  cab.position.set(0, 0.9, 1.0);
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.45, 3.4), dark);
  chassis.position.set(0, 0.4, -0.1);

  const bed = new THREE.Group();
  bed.position.set(0, 0.75, -1.4);
  const bedBox = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.95, 2.2), yellow);
  bedBox.position.set(0, 0.45, 0.8);
  const cargo = new THREE.Mesh(new THREE.DodecahedronGeometry(0.85, 0), gravelMat);
  cargo.scale.set(1.05, 0.55, 1.15);
  cargo.position.set(0, 0.9, 0.8);
  cargo.visible = false;
  bed.add(bedBox, cargo);

  root.add(cab, chassis, bed);
  return { root, bed, cargo };
}

function disposeGroup(group: THREE.Object3D): void {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      if (Array.isArray(obj.material)) {
        for (const mat of obj.material) mat.dispose();
      } else {
        obj.material.dispose();
      }
    }
  });
}

export function createQuarryJob(context: JobContext): QuarryJobSession {
  const sceneGroup = new THREE.Group();
  sceneGroup.name = 'quarry-job-scene';

  const terraces = buildTerraceGeometry();
  const crusher = buildCrusherHopper();
  const bulldozerVisual = buildBulldozerMesh();
  const dumpTruckVisual = buildDumpTruckMesh();
  const particleGroup = new THREE.Group();
  particleGroup.name = 'quarry-particles';
  const rockGroup = new THREE.Group();
  rockGroup.name = 'quarry-rocks';

  sceneGroup.add(terraces, crusher, bulldozerVisual.root, dumpTruckVisual.root, rockGroup, particleGroup);

  const rockGeo = new THREE.DodecahedronGeometry(1.15, 0);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x7a746e, roughness: 0.9 });
  const gravelGeo = new THREE.ConeGeometry(1.2, 0.65, 7);
  const gravelMat = new THREE.MeshStandardMaterial({ color: 0x9b958e, roughness: 0.95 });
  const dustGeo = new THREE.SphereGeometry(0.28, 6, 6);
  const dustMat = new THREE.MeshStandardMaterial({ color: 0xd8c3a5, roughness: 1, transparent: true, opacity: 0.8 });
  const chunkGeo = new THREE.BoxGeometry(0.26, 0.26, 0.26);
  const chunkMat = new THREE.MeshStandardMaterial({ color: 0x6f6963, roughness: 0.9 });

  const rockMeshes: THREE.Mesh[] = [];
  const gravelMeshes: THREE.Mesh[] = [];
  const particles: QuarryParticle[] = [];
  const audioCtx = createAudioContext();

  let disposed = false;
  let completionNotified = false;
  let prevSwitchPressed = false;
  let prevActionPressed = false;

  const createInitialRocks = (): QuarryRockState[] =>
    ROCK_COORDINATES.map((coord, id) => ({
      id,
      x: coord.x,
      z: coord.z,
      y: getQuarryHeight(coord.x, coord.z),
      radius: 1.25,
      crushed: false,
      gravelAvailable: false,
    }));

  const state: QuarryState = {
    machine: 'bulldozer',
    bulldozer: { ...BULLDOZER_SPAWN, y: getQuarryHeight(BULLDOZER_SPAWN.x, BULLDOZER_SPAWN.z) },
    dumpTruck: { ...DUMP_TRUCK_SPAWN, y: getQuarryHeight(DUMP_TRUCK_SPAWN.x, DUMP_TRUCK_SPAWN.z) },
    carryingCargo: false,
    bladeDown: false,
    bladeTimer: 0,
    dumpTimer: 0,
    crushedCount: 0,
    deliveredLoads: 0,
    crunchCount: 0,
    rocks: createInitialRocks(),
    complete: false,
  };

  for (const rock of state.rocks) {
    const rMesh = new THREE.Mesh(rockGeo, rockMat);
    rMesh.position.set(rock.x, rock.y + 0.9, rock.z);
    rockMeshes.push(rMesh);

    const gMesh = new THREE.Mesh(gravelGeo, gravelMat);
    gMesh.position.set(rock.x, rock.y + 0.32, rock.z);
    gMesh.visible = false;
    gravelMeshes.push(gMesh);

    rockGroup.add(rMesh, gMesh);
  }

  function spawnBurst(x: number, y: number, z: number, chunks: number, dust: number): void {
    for (let i = 0; i < chunks; i += 1) {
      const angle = (Math.PI * 2 * i) / Math.max(1, chunks) + Math.random() * 0.4;
      const speed = 2.5 + Math.random() * 3.0;
      const mesh = new THREE.Mesh(chunkGeo, chunkMat);
      mesh.position.set(x, y + 0.6, z);
      particleGroup.add(mesh);
      particles.push({
        x,
        y: y + 0.6,
        z,
        vx: Math.cos(angle) * speed,
        vy: 3.5 + Math.random() * 2.5,
        vz: Math.sin(angle) * speed,
        life: 0,
        maxLife: 0.75,
        kind: 'chunk',
        mesh,
      });
    }

    for (let i = 0; i < dust; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 1.0 + Math.random() * 2.0;
      const mesh = new THREE.Mesh(dustGeo, dustMat);
      mesh.position.set(x, y + 0.4, z);
      particleGroup.add(mesh);
      particles.push({
        x,
        y: y + 0.4,
        z,
        vx: Math.cos(angle) * speed,
        vy: 1.5 + Math.random() * 1.5,
        vz: Math.sin(angle) * speed,
        life: 0,
        maxLife: 0.9,
        kind: 'dust',
        mesh,
      });
    }
  }

  function clearParticles(): void {
    for (const p of particles) {
      particleGroup.remove(p.mesh);
    }
    particles.length = 0;
  }

  function getBladePosition(): { x: number; y: number; z: number } {
    const bx = state.bulldozer.x + Math.sin(state.bulldozer.heading) * BLADE_OFFSET;
    const bz = state.bulldozer.z + Math.cos(state.bulldozer.heading) * BLADE_OFFSET;
    return { x: bx, y: getQuarryHeight(bx, bz), z: bz };
  }

  function syncVisuals(): void {
    bulldozerVisual.root.position.set(state.bulldozer.x, state.bulldozer.y, state.bulldozer.z);
    bulldozerVisual.root.rotation.y = state.bulldozer.heading;
    bulldozerVisual.blade.position.y = state.bladeDown ? 0.22 : 0.58;

    dumpTruckVisual.root.position.set(state.dumpTruck.x, state.dumpTruck.y, state.dumpTruck.z);
    dumpTruckVisual.root.rotation.y = state.dumpTruck.heading;
    dumpTruckVisual.bed.rotation.x = state.dumpTimer > 0 ? -0.55 : 0;
    dumpTruckVisual.cargo.visible = state.carryingCargo;

    for (let i = 0; i < state.rocks.length; i += 1) {
      const rock = state.rocks[i];
      rockMeshes[i].visible = !rock.crushed;
      gravelMeshes[i].visible = rock.crushed && rock.gravelAvailable;
    }
  }

  function updateParticles(dt: number): void {
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        particleGroup.remove(p.mesh);
        particles.splice(i, 1);
        continue;
      }
      if (p.kind === 'chunk') {
        p.vy -= 12 * dt;
      } else {
        p.vy += 0.4 * dt;
      }
      p.x += p.vx * dt;
      p.y = Math.max(getQuarryHeight(p.x, p.z) + 0.1, p.y + p.vy * dt);
      p.z += p.vz * dt;
      p.mesh.position.set(p.x, p.y, p.z);
      const scale = Math.max(0.1, 1 - p.life / p.maxLife);
      p.mesh.scale.setScalar(scale);
    }
  }

  function driveVehicle(vehicle: QuarryVehicleState, maxSpeed: number, dt: number, actions: ReadonlySet<ActionId>): void {
    const turnInput = (actions.has('left') ? 1 : 0) - (actions.has('right') ? 1 : 0);
    vehicle.heading += turnInput * TURN_SPEED * dt;

    const moveInput = (actions.has('forward') ? 1 : 0) - (actions.has('reverse') ? 1 : 0);
    const boost = actions.has('modifier') ? BOOST_MULTIPLIER : 1;
    vehicle.speed = moveInput * maxSpeed * boost;

    const nextX = vehicle.x + Math.sin(vehicle.heading) * vehicle.speed * dt;
    const nextZ = vehicle.z + Math.cos(vehicle.heading) * vehicle.speed * dt;
    const clamped = clampToQuarryBounds(nextX, nextZ);
    vehicle.x = clamped.x;
    vehicle.z = clamped.z;
    vehicle.y = getQuarryHeight(vehicle.x, vehicle.z);
  }

  function checkBladeCrushes(): void {
    if (!state.bladeDown) return;
    const blade = getBladePosition();
    for (const rock of state.rocks) {
      if (rock.crushed) continue;
      if (distance2D(blade.x, blade.z, rock.x, rock.z) <= rock.radius + BLADE_CONTACT_RADIUS) {
        rock.crushed = true;
        rock.gravelAvailable = true;
        state.crushedCount += 1;
        state.crunchCount += 1;
        spawnBurst(rock.x, rock.y, rock.z, 8, 6);
        playProceduralCrunch(audioCtx);
      }
    }
  }

  function checkGravelPickup(): void {
    if (state.carryingCargo) return;
    for (const rock of state.rocks) {
      if (!rock.crushed || !rock.gravelAvailable) continue;
      if (distance2D(state.dumpTruck.x, state.dumpTruck.z, rock.x, rock.z) <= PICKUP_RADIUS) {
        rock.gravelAvailable = false;
        state.carryingCargo = true;
        spawnBurst(rock.x, rock.y, rock.z, 2, 4);
        break;
      }
    }
  }

  function checkCrusherDelivery(actionJustPressed: boolean): void {
    if (!actionJustPressed) return;
    state.dumpTimer = DUMP_ANIMATION_DURATION;
    if (!state.carryingCargo) {
      // Empty dumps are rejected and do not count as unloaded trips.
      return;
    }
    const atCrusher =
      distance2D(state.dumpTruck.x, state.dumpTruck.z, CRUSHER_ZONE.x, CRUSHER_ZONE.z) <= CRUSHER_ZONE.radius;
    if (!atCrusher) return;

    state.carryingCargo = false;
    state.deliveredLoads += 1;
    state.crunchCount += 1;
    spawnBurst(CRUSHER_ZONE.x, getQuarryHeight(CRUSHER_ZONE.x, CRUSHER_ZONE.z) + 0.6, CRUSHER_ZONE.z, 6, 6);
    playProceduralCrunch(audioCtx);
  }

  function buildHint(): string {
    if (state.complete) {
      return 'Quarry complete! All 10 rocks crushed and 3 loads delivered!';
    }
    if (state.machine === 'bulldozer') {
      if (state.crushedCount < QUARRY_TARGET_ROCKS) {
        return 'Drive to a boulder and press Space to lower the blade and crush it.';
      }
      return 'All 10 rocks crushed! Press V to switch to the Dump Truck.';
    }
    if (state.carryingCargo) {
      const atCrusher =
        distance2D(state.dumpTruck.x, state.dumpTruck.z, CRUSHER_ZONE.x, CRUSHER_ZONE.z) <= CRUSHER_ZONE.radius;
      return atCrusher
        ? 'Press Space to dump your gravel load into the crusher!'
        : 'Drive your loaded Dump Truck to the red crusher hopper.';
    }
    const hasGravel = state.rocks.some((r) => r.crushed && r.gravelAvailable);
    if (hasGravel) {
      return 'Drive over a gravel pile to load the Dump Truck.';
    }
    return 'Press V to switch to the Bulldozer and crush rocks into gravel.';
  }

  function snapshot(): JobSnapshot {
    const counters: readonly JobCounter[] = [
      { id: 'rocks', label: 'Rocks Crushed', value: state.crushedCount, target: QUARRY_TARGET_ROCKS },
      { id: 'loads', label: 'Loads Hauled', value: state.deliveredLoads, target: QUARRY_TARGET_LOADS },
    ];
    return {
      siteId: 'quarry',
      counters,
      machine: state.machine === 'bulldozer' ? 'Bulldozer' : 'Dump Truck',
      availableActions: AVAILABLE_ACTIONS,
      hint: buildHint(),
      checkpoint: {
        rocksCrushed: state.crushedCount,
        loadsDelivered: state.deliveredLoads,
        machine: state.machine,
        carryingCargo: state.carryingCargo,
        complete: state.complete,
      },
      complete: state.complete,
    };
  }

  function step(dt: number, actions: ReadonlySet<ActionId>): void {
    if (disposed) return;
    const clampedDt = Math.max(0, Math.min(dt, 0.1));

    const switchPressed = actions.has('switchMachine');
    if (switchPressed && !prevSwitchPressed) {
      state.machine = state.machine === 'bulldozer' ? 'dumpTruck' : 'bulldozer';
    }
    prevSwitchPressed = switchPressed;

    const actionPressed = actions.has('action');
    const actionJustPressed = actionPressed && !prevActionPressed;
    prevActionPressed = actionPressed;

    if (state.dumpTimer > 0) {
      state.dumpTimer = Math.max(0, state.dumpTimer - clampedDt);
    }

    if (state.machine === 'bulldozer') {
      if (actionJustPressed) {
        state.bladeTimer = CRUSH_ACTION_WINDOW;
      } else if (state.bladeTimer > 0) {
        state.bladeTimer = Math.max(0, state.bladeTimer - clampedDt);
      }
      state.bladeDown = actionPressed || state.bladeTimer > 0;
      driveVehicle(state.bulldozer, BULLDOZER_SPEED, clampedDt, actions);
      checkBladeCrushes();
    } else {
      state.bladeDown = false;
      state.bladeTimer = 0;
      driveVehicle(state.dumpTruck, DUMP_TRUCK_SPEED, clampedDt, actions);
      checkGravelPickup();
      checkCrusherDelivery(actionJustPressed);
    }

    updateParticles(clampedDt);
    syncVisuals();

    const isComplete =
      state.crushedCount >= QUARRY_TARGET_ROCKS && state.deliveredLoads >= QUARRY_TARGET_LOADS;
    if (isComplete && !state.complete) {
      state.complete = true;
      if (!completionNotified) {
        completionNotified = true;
        context.onComplete(snapshot());
      }
    }
  }

  function reset(): void {
    if (disposed) return;
    state.machine = 'bulldozer';
    state.bulldozer = { ...BULLDOZER_SPAWN, y: getQuarryHeight(BULLDOZER_SPAWN.x, BULLDOZER_SPAWN.z) };
    state.dumpTruck = { ...DUMP_TRUCK_SPAWN, y: getQuarryHeight(DUMP_TRUCK_SPAWN.x, DUMP_TRUCK_SPAWN.z) };
    state.carryingCargo = false;
    state.bladeDown = false;
    state.bladeTimer = 0;
    state.dumpTimer = 0;
    state.crushedCount = 0;
    state.deliveredLoads = 0;
    state.crunchCount = 0;
    state.complete = false;
    state.rocks = createInitialRocks();
    completionNotified = false;
    prevSwitchPressed = false;
    prevActionPressed = false;
    clearParticles();
    syncVisuals();
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    clearParticles();
    disposeGroup(sceneGroup);
    rockGeo.dispose();
    rockMat.dispose();
    gravelGeo.dispose();
    gravelMat.dispose();
    dustGeo.dispose();
    dustMat.dispose();
    chunkGeo.dispose();
    chunkMat.dispose();
    if (audioCtx && typeof audioCtx.close === 'function') {
      void audioCtx.close().catch(() => undefined);
    }
  }

  syncVisuals();

  return {
    siteId: 'quarry',
    sceneGroup,
    step,
    snapshot,
    reset,
    dispose,
    getState: () => state,
    getBladePosition,
    getActiveParticleCount: () => particles.length,
  };
}
