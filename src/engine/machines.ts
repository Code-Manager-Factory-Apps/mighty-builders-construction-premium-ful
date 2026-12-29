import * as THREE from 'three';
import type { ActionId } from '../contracts';
import type { TerrainSampler } from './terrain';

export type MachineKind = 'bulldozer' | 'dumptruck' | 'roller' | 'crane' | 'plow' | 'excavator';

export interface MachineMaterials {
  readonly yellow: THREE.MeshStandardMaterial;
  readonly dark: THREE.MeshStandardMaterial;
  readonly cabGlass: THREE.MeshStandardMaterial;
  readonly accent: THREE.MeshStandardMaterial;
  readonly steel: THREE.MeshStandardMaterial;
}

export interface MachineRig {
  readonly kind: MachineKind;
  readonly root: THREE.Group;
  readonly body: THREE.Group;
  readonly wheels: readonly THREE.Object3D[];
  setActionProgress(amount: number): void;
  setWheelSpin(radians: number): void;
  setSquash(amount: number): void;
  dispose(): void;
}

export interface VehicleMotionConfig {
  readonly maxSpeed?: number;
  readonly reverseSpeed?: number;
  readonly boostMultiplier?: number;
  readonly turnSpeed?: number;
  readonly acceleration?: number;
  readonly friction?: number;
  readonly radius?: number;
  readonly maxStepDt?: number;
}

export interface VehicleState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  wheelSpin: number;
  actionAmount: number;
  squash: number;
  clamped: boolean;
}

const DEFAULT_MOTION_CONFIG: Required<VehicleMotionConfig> = {
  maxSpeed: 8.5,
  reverseSpeed: 5.0,
  boostMultiplier: 1.65,
  turnSpeed: 2.6,
  acceleration: 22,
  friction: 14,
  radius: 1.35,
  maxStepDt: 0.05,
};

export function createVehicleState(x = 0, z = 0, yaw = 0, terrain?: TerrainSampler): VehicleState {
  const pose = terrain ? terrain.resolvePose(x, z, DEFAULT_MOTION_CONFIG.radius) : null;
  return {
    x: pose ? pose.x : x,
    y: pose ? pose.y : 0,
    z: pose ? pose.z : z,
    yaw,
    speed: 0,
    wheelSpin: 0,
    actionAmount: 0,
    squash: 0,
    clamped: pose ? pose.clamped : false,
  };
}

/**
 * Advances vehicle kinematics with strict dt clamping, terrain bounds clamping,
 * and elevation locking so boost or frame stalls can never escape the map or fall through.
 */
export function stepVehicleMotion(
  state: VehicleState,
  actions: ReadonlySet<ActionId>,
  terrain: TerrainSampler,
  rawDt: number,
  config: VehicleMotionConfig = {},
): VehicleState {
  const cfg = { ...DEFAULT_MOTION_CONFIG, ...config };
  const dt = Number.isFinite(rawDt) ? Math.min(Math.max(0, rawDt), cfg.maxStepDt) : 0;

  if (dt > 0) {
    const boosting = actions.has('modifier');
    const maxFwd = cfg.maxSpeed * (boosting ? cfg.boostMultiplier : 1);
    const maxRev = cfg.reverseSpeed * (boosting ? cfg.boostMultiplier : 1);

    const throttle = (actions.has('forward') ? 1 : 0) - (actions.has('reverse') ? 1 : 0);
    const steer = (actions.has('left') ? 1 : 0) - (actions.has('right') ? 1 : 0);

    if (throttle !== 0) {
      const targetSpeed = throttle > 0 ? maxFwd : -maxRev;
      const delta = targetSpeed - state.speed;
      const maxDelta = cfg.acceleration * (boosting ? 1.35 : 1) * dt;
      state.speed += Math.sign(delta) * Math.min(Math.abs(delta), maxDelta);
    } else {
      const decel = cfg.friction * dt;
      if (Math.abs(state.speed) <= decel) {
        state.speed = 0;
      } else {
        state.speed -= Math.sign(state.speed) * decel;
      }
    }

    const turnScale = Math.abs(state.speed) > 0.25 ? (state.speed >= 0 ? 1 : -1) : boosting ? 1.15 : 0.85;
    state.yaw += steer * cfg.turnSpeed * turnScale * dt;

    const nextX = state.x + Math.sin(state.yaw) * state.speed * dt;
    const nextZ = state.z + Math.cos(state.yaw) * state.speed * dt;
    const pose = terrain.resolvePose(nextX, nextZ, cfg.radius);

    state.x = pose.x;
    state.y = pose.y;
    state.z = pose.z;
    state.clamped = pose.clamped;
    if (pose.clamped) {
      state.speed *= 0.25;
    }

    state.wheelSpin += state.speed * dt * 1.4;

    const targetAction = actions.has('action') ? 1 : 0;
    const actionRate = 6 * dt;
    if (targetAction > state.actionAmount) {
      state.actionAmount = Math.min(1, state.actionAmount + actionRate);
    } else {
      state.actionAmount = Math.max(0, state.actionAmount - actionRate);
    }

    state.squash = Math.max(0, state.squash - 4.5 * dt);
  } else {
    const pose = terrain.resolvePose(state.x, state.z, cfg.radius);
    state.x = pose.x;
    state.y = pose.y;
    state.z = pose.z;
    state.clamped = pose.clamped;
  }

  return state;
}

export function applyVehicleStateToRig(state: VehicleState, rig: MachineRig, terrain?: TerrainSampler): void {
  rig.root.position.set(state.x, state.y, state.z);
  rig.root.rotation.set(0, state.yaw, 0);

  if (terrain) {
    const normal = terrain.normalAt(state.x, state.z);
    const forward = new THREE.Vector3(Math.sin(state.yaw), 0, Math.cos(state.yaw));
    const pitch = Math.asin(Math.max(-0.45, Math.min(0.45, -forward.dot(normal))));
    rig.body.rotation.x = pitch;
  }

  rig.setWheelSpin(state.wheelSpin);
  rig.setActionProgress(state.actionAmount);
  rig.setSquash(state.squash);
}

function createPalette(): { materials: MachineMaterials; dispose: () => void } {
  const materials: MachineMaterials = {
    yellow: new THREE.MeshStandardMaterial({ color: 0xf7b500, roughness: 0.42, metalness: 0.14 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x2a2d34, roughness: 0.78, metalness: 0.12 }),
    cabGlass: new THREE.MeshStandardMaterial({ color: 0x8ad4f5, roughness: 0.2, metalness: 0.15 }),
    accent: new THREE.MeshStandardMaterial({ color: 0xe65100, roughness: 0.48, metalness: 0.1 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x9aa3ad, roughness: 0.35, metalness: 0.55 }),
  };
  return {
    materials,
    dispose: () => {
      materials.yellow.dispose();
      materials.dark.dispose();
      materials.cabGlass.dispose();
      materials.accent.dispose();
      materials.steel.dispose();
    },
  };
}

function makeBox(
  w: number,
  h: number,
  d: number,
  material: THREE.Material,
  geometries: THREE.BufferGeometry[],
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  geometries.push(geo);
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function addStandardCab(
  body: THREE.Group,
  mat: MachineMaterials,
  geometries: THREE.BufferGeometry[],
  x: number,
  y: number,
  z: number,
): void {
  const cab = makeBox(1.25, 0.95, 1.15, mat.yellow, geometries);
  cab.position.set(x, y, z);
  const glass = makeBox(1.05, 0.48, 1.2, mat.cabGlass, geometries);
  glass.position.set(x, y + 0.12, z);
  const roof = makeBox(1.32, 0.14, 1.22, mat.accent, geometries);
  roof.position.set(x, y + 0.52, z);
  body.add(cab, glass, roof);
}

function addWheels(
  body: THREE.Group,
  mat: MachineMaterials,
  geometries: THREE.BufferGeometry[],
  positions: ReadonlyArray<[number, number, number]>,
  radius = 0.42,
  width = 0.34,
): THREE.Object3D[] {
  const geo = new THREE.CylinderGeometry(radius, radius, width, 14);
  geo.rotateZ(Math.PI / 2);
  geometries.push(geo);

  const wheels: THREE.Object3D[] = [];
  for (const [wx, wy, wz] of positions) {
    const wheel = new THREE.Mesh(geo, mat.dark);
    wheel.position.set(wx, wy, wz);
    wheel.castShadow = true;
    body.add(wheel);
    wheels.push(wheel);
  }
  return wheels;
}

export function createMachineRig(kind: MachineKind): MachineRig {
  const { materials, dispose: disposeMaterials } = createPalette();
  const geometries: THREE.BufferGeometry[] = [];
  const root = new THREE.Group();
  root.name = `machine-${kind}`;
  const body = new THREE.Group();
  root.add(body);

  let wheels: THREE.Object3D[] = [];
  let onAction: (amount: number) => void = () => undefined;

  if (kind === 'bulldozer' || kind === 'plow') {
    const chassis = makeBox(1.5, 0.65, 2.2, materials.yellow, geometries);
    chassis.position.set(0, 0.68, 0);
    body.add(chassis);
    addStandardCab(body, materials, geometries, 0, 1.42, -0.25);

    if (kind === 'bulldozer') {
      const trackGeo = new THREE.BoxGeometry(0.42, 0.62, 2.35);
      geometries.push(trackGeo);
      for (const sx of [-0.88, 0.88]) {
        const track = new THREE.Mesh(trackGeo, materials.dark);
        track.position.set(sx, 0.34, 0);
        track.castShadow = true;
        body.add(track);
      }
    } else {
      wheels = addWheels(body, materials, geometries, [
        [-0.85, 0.42, 0.72],
        [0.85, 0.42, 0.72],
        [-0.85, 0.42, -0.72],
        [0.85, 0.42, -0.72],
      ]);
    }

    const bladePivot = new THREE.Group();
    bladePivot.position.set(0, 0.55, 1.35);
    const blade = makeBox(2.25, 0.78, 0.24, kind === 'plow' ? materials.accent : materials.steel, geometries);
    blade.position.set(0, -0.05, 0.22);
    if (kind === 'plow') {
      blade.rotation.y = 0.16;
    }
    bladePivot.add(blade);
    body.add(bladePivot);

    onAction = (amount) => {
      bladePivot.position.y = 0.55 - amount * 0.24;
      bladePivot.rotation.x = amount * 0.22;
    };
  } else if (kind === 'dumptruck') {
    const chassis = makeBox(1.5, 0.5, 2.6, materials.dark, geometries);
    chassis.position.set(0, 0.55, 0);
    body.add(chassis);
    addStandardCab(body, materials, geometries, 0, 1.25, 0.75);
    wheels = addWheels(body, materials, geometries, [
      [-0.88, 0.42, 0.88],
      [0.88, 0.42, 0.88],
      [-0.88, 0.42, -0.25],
      [0.88, 0.42, -0.25],
      [-0.88, 0.42, -1.0],
      [0.88, 0.42, -1.0],
    ]);

    const bedPivot = new THREE.Group();
    bedPivot.position.set(0, 0.85, -1.15);
    const bed = makeBox(1.65, 0.75, 1.65, materials.yellow, geometries);
    bed.position.set(0, 0.35, 0.65);
    bedPivot.add(bed);
    body.add(bedPivot);

    onAction = (amount) => {
      bedPivot.rotation.x = -amount * 0.68;
    };
  } else if (kind === 'roller') {
    const chassis = makeBox(1.35, 0.55, 1.9, materials.yellow, geometries);
    chassis.position.set(0, 0.7, -0.2);
    body.add(chassis);
    addStandardCab(body, materials, geometries, 0, 1.4, -0.45);
    wheels = addWheels(body, materials, geometries, [
      [-0.82, 0.42, -0.78],
      [0.82, 0.42, -0.78],
    ]);

    const drumGeo = new THREE.CylinderGeometry(0.56, 0.56, 1.9, 18);
    drumGeo.rotateZ(Math.PI / 2);
    geometries.push(drumGeo);
    const drum = new THREE.Mesh(drumGeo, materials.steel);
    drum.position.set(0, 0.56, 0.98);
    drum.castShadow = true;
    body.add(drum);
    wheels.push(drum);

    onAction = (amount) => {
      drum.position.y = 0.56 - amount * 0.06;
    };
  } else if (kind === 'excavator') {
    const base = makeBox(1.75, 0.45, 2.0, materials.dark, geometries);
    base.position.set(0, 0.28, 0);
    body.add(base);

    const turret = new THREE.Group();
    turret.position.set(0, 0.65, 0);
    const house = makeBox(1.45, 0.7, 1.55, materials.yellow, geometries);
    house.position.set(0, 0.35, -0.15);
    turret.add(house);
    addStandardCab(turret, materials, geometries, -0.25, 1.15, 0.1);

    const boomPivot = new THREE.Group();
    boomPivot.position.set(0.35, 0.65, 0.45);
    const boom = makeBox(0.32, 1.35, 0.32, materials.yellow, geometries);
    boom.position.set(0, 0.65, 0.2);
    boom.rotation.x = 0.45;
    boomPivot.add(boom);

    const stickPivot = new THREE.Group();
    stickPivot.position.set(0, 1.15, 0.55);
    const stick = makeBox(0.26, 1.05, 0.26, materials.yellow, geometries);
    stick.position.set(0, -0.42, 0.3);
    stick.rotation.x = -0.5;
    const bucket = makeBox(0.56, 0.38, 0.48, materials.steel, geometries);
    bucket.position.set(0, -0.92, 0.52);
    stickPivot.add(stick, bucket);
    boomPivot.add(stickPivot);
    turret.add(boomPivot);
    body.add(turret);

    onAction = (amount) => {
      boomPivot.rotation.x = amount * 0.45;
      stickPivot.rotation.x = -amount * 0.65;
    };
  } else {
    // Tower crane
    const mast = makeBox(0.75, 6.2, 0.75, materials.accent, geometries);
    mast.position.set(0, 3.1, 0);
    body.add(mast);

    const boomPivot = new THREE.Group();
    boomPivot.position.set(0, 6.2, 0);
    const jib = makeBox(0.5, 0.45, 7.2, materials.yellow, geometries);
    jib.position.set(0, 0.22, 2.2);
    const counter = makeBox(0.95, 0.65, 1.1, materials.dark, geometries);
    counter.position.set(0, 0.2, -1.2);
    const hoist = makeBox(0.12, 2.2, 0.12, materials.steel, geometries);
    hoist.position.set(0, -1.0, 4.4);
    const hook = makeBox(0.55, 0.32, 0.55, materials.accent, geometries);
    hook.position.set(0, -2.1, 4.4);
    boomPivot.add(jib, counter, hoist, hook);
    body.add(boomPivot);

    onAction = (amount) => {
      hoist.scale.y = 0.5 + amount * 0.9;
      hoist.position.y = -0.55 - amount * 0.9;
      hook.position.y = -1.1 - amount * 1.8;
    };
  }

  return {
    kind,
    root,
    body,
    wheels,
    setActionProgress(amount: number): void {
      const clamped = Math.max(0, Math.min(1, amount));
      onAction(clamped);
    },
    setWheelSpin(radians: number): void {
      for (const wheel of wheels) {
        wheel.rotation.x = radians;
      }
    },
    setSquash(amount: number): void {
      const s = Math.max(0, Math.min(0.4, amount));
      body.scale.set(1 + s * 0.45, 1 - s * 0.55, 1 + s * 0.45);
    },
    dispose(): void {
      for (const geo of geometries) {
        geo.dispose();
      }
      disposeMaterials();
    },
  };
}
