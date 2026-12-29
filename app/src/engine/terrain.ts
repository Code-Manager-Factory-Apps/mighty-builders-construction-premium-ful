import * as THREE from 'three';

export interface TerrainBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export type HeightFunction = (x: number, z: number) => number;

export interface TerrainPose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly normal: THREE.Vector3;
  readonly clamped: boolean;
}

export interface TerrainConfig {
  readonly bounds?: TerrainBounds;
  readonly heightAt?: HeightFunction;
  readonly segmentsX?: number;
  readonly segmentsZ?: number;
  readonly baseColor?: number;
  readonly accentColor?: number;
  readonly borderColor?: number;
  readonly showBorder?: boolean;
}

export const DEFAULT_TERRAIN_BOUNDS: TerrainBounds = {
  minX: -24,
  maxX: 24,
  minZ: -24,
  maxZ: 24,
};

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return (min + max) * 0.5;
  if (min > max) return (min + max) * 0.5;
  return Math.min(max, Math.max(min, value));
}

export class TerrainSampler {
  readonly bounds: TerrainBounds;
  private readonly heightFn: HeightFunction;

  constructor(bounds: TerrainBounds = DEFAULT_TERRAIN_BOUNDS, heightAt: HeightFunction = () => 0) {
    this.bounds = { ...bounds };
    this.heightFn = heightAt;
  }

  clampPosition(x: number, z: number, radius = 0): { x: number; z: number; clamped: boolean } {
    const safeRadius = Math.max(0, radius);
    const minX = Math.min(this.bounds.minX + safeRadius, (this.bounds.minX + this.bounds.maxX) * 0.5);
    const maxX = Math.max(this.bounds.maxX - safeRadius, (this.bounds.minX + this.bounds.maxX) * 0.5);
    const minZ = Math.min(this.bounds.minZ + safeRadius, (this.bounds.minZ + this.bounds.maxZ) * 0.5);
    const maxZ = Math.max(this.bounds.maxZ - safeRadius, (this.bounds.minZ + this.bounds.maxZ) * 0.5);

    const clampedX = clampNumber(x, minX, maxX);
    const clampedZ = clampNumber(z, minZ, maxZ);
    const clamped = clampedX !== x || clampedZ !== z;
    return { x: clampedX, z: clampedZ, clamped };
  }

  heightAt(x: number, z: number): number {
    const { x: cx, z: cz } = this.clampPosition(x, z, 0);
    const y = this.heightFn(cx, cz);
    return Number.isFinite(y) ? y : 0;
  }

  normalAt(x: number, z: number, step = 0.5): THREE.Vector3 {
    const hL = this.heightAt(x - step, z);
    const hR = this.heightAt(x + step, z);
    const hD = this.heightAt(x, z - step);
    const hU = this.heightAt(x, z + step);
    return new THREE.Vector3(hL - hR, 2 * step, hD - hU).normalize();
  }

  resolvePose(x: number, z: number, radius = 0): TerrainPose {
    const { x: cx, z: cz, clamped } = this.clampPosition(x, z, radius);
    const y = this.heightAt(cx, cz);
    const normal = this.normalAt(cx, cz);
    return { x: cx, y, z: cz, normal, clamped };
  }
}

export interface TerrainWorld {
  readonly group: THREE.Group;
  readonly sampler: TerrainSampler;
  dispose(): void;
}

export function createTerrainWorld(config: TerrainConfig = {}): TerrainWorld {
  const bounds = config.bounds ?? DEFAULT_TERRAIN_BOUNDS;
  const heightFn = config.heightAt ?? (() => 0);
  const sampler = new TerrainSampler(bounds, heightFn);

  const width = Math.max(1, bounds.maxX - bounds.minX);
  const depth = Math.max(1, bounds.maxZ - bounds.minZ);
  const centerX = (bounds.minX + bounds.maxX) * 0.5;
  const centerZ = (bounds.minZ + bounds.maxZ) * 0.5;
  const segX = config.segmentsX ?? 32;
  const segZ = config.segmentsZ ?? 32;

  const geometry = new THREE.PlaneGeometry(width, depth, segX, segZ);
  geometry.rotateX(-Math.PI / 2);

  const positions = geometry.attributes.position;
  const colors = new Float32Array(positions.count * 3);
  const baseColor = new THREE.Color(config.baseColor ?? 0xd8b27c);
  const accentColor = new THREE.Color(config.accentColor ?? 0xc49860);
  const workColor = new THREE.Color();

  for (let i = 0; i < positions.count; i += 1) {
    const worldX = positions.getX(i) + centerX;
    const worldZ = positions.getZ(i) + centerZ;
    const worldY = sampler.heightAt(worldX, worldZ);
    positions.setY(i, worldY);

    const blend = Math.min(1, Math.max(0, (worldY + 1) * 0.2));
    workColor.copy(baseColor).lerp(accentColor, blend);
    colors[i * 3] = workColor.r;
    colors[i * 3 + 1] = workColor.g;
    colors[i * 3 + 2] = workColor.b;
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.04,
    flatShading: true,
  });

  const ground = new THREE.Mesh(geometry, material);
  ground.position.set(centerX, 0, centerZ);
  ground.receiveShadow = true;

  const group = new THREE.Group();
  group.name = 'terrain-world';
  group.add(ground);

  const disposables: Array<{ dispose(): void }> = [geometry, material];

  if (config.showBorder !== false) {
    const borderMat = new THREE.MeshStandardMaterial({
      color: config.borderColor ?? 0x8d6e4c,
      roughness: 0.85,
      flatShading: true,
    });
    disposables.push(borderMat);

    const wallThickness = 0.8;
    const wallHeight = 0.65;
    const northSouthGeo = new THREE.BoxGeometry(width + wallThickness * 2, wallHeight, wallThickness);
    const eastWestGeo = new THREE.BoxGeometry(wallThickness, wallHeight, depth);
    disposables.push(northSouthGeo, eastWestGeo);

    const borders: Array<[THREE.BufferGeometry, number, number]> = [
      [northSouthGeo, centerX, bounds.minZ - wallThickness * 0.5],
      [northSouthGeo, centerX, bounds.maxZ + wallThickness * 0.5],
      [eastWestGeo, bounds.minX - wallThickness * 0.5, centerZ],
      [eastWestGeo, bounds.maxX + wallThickness * 0.5, centerZ],
    ];

    for (const [geo, bx, bz] of borders) {
      const wall = new THREE.Mesh(geo, borderMat);
      wall.position.set(bx, sampler.heightAt(bx, bz) + wallHeight * 0.4, bz);
      wall.castShadow = true;
      wall.receiveShadow = true;
      group.add(wall);
    }
  }

  return {
    group,
    sampler,
    dispose(): void {
      for (const item of disposables) {
        item.dispose();
      }
    },
  };
}
