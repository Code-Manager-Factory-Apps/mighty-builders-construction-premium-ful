import * as THREE from 'three';

export type EffectKind = 'dust' | 'gravel' | 'snow' | 'sparkle' | 'confetti';

interface ParticleSlot {
  active: boolean;
  age: number;
  life: number;
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  size: number;
  spin: number;
  rx: number;
  ry: number;
}

const EFFECT_COLORS: Record<EffectKind, readonly number[]> = {
  dust: [0xd9be93, 0xc7a77a, 0xe8d5b7],
  gravel: [0x7e8287, 0x62666b, 0x999ea4],
  snow: [0xffffff, 0xe3f4ff, 0xcde9ff],
  sparkle: [0xffe066, 0xfff3b0, 0xffc300],
  confetti: [0xff4d6d, 0x4cc9f0, 0xffbe0b, 0x8ac926],
};

export class ParticlePool {
  readonly mesh: THREE.InstancedMesh;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.MeshStandardMaterial;
  private readonly slots: ParticleSlot[];
  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();
  private nextCursor = 0;
  private seed = 1337;

  constructor(readonly capacity = 180) {
    this.geometry = new THREE.IcosahedronGeometry(0.18, 0);
    this.material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.75,
      metalness: 0.05,
      flatShading: true,
    });

    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    this.slots = Array.from({ length: capacity }, () => ({
      active: false,
      age: 0,
      life: 1,
      px: 0,
      py: -999,
      pz: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      gravity: 9.8,
      size: 1,
      spin: 0,
      rx: 0,
      ry: 0,
    }));

    this.clear();
  }

  emit(kind: EffectKind, origin: THREE.Vector3, count = 10, scale = 1): void {
    const palette = EFFECT_COLORS[kind];
    const clampedCount = Math.max(1, Math.round(count * scale));

    for (let i = 0; i < clampedCount; i += 1) {
      const idx = this.allocateSlot();
      const slot = this.slots[idx];
      const angle = this.rand() * Math.PI * 2;
      const spread = kind === 'confetti' ? 4.5 : kind === 'gravel' ? 3.5 : 2.2;
      const speed = (0.35 + this.rand() * 0.85) * spread;

      slot.active = true;
      slot.age = 0;
      slot.life = kind === 'confetti' ? 1.4 + this.rand() * 0.7 : 0.45 + this.rand() * 0.45;
      slot.px = origin.x + (this.rand() - 0.5) * 0.5;
      slot.py = origin.y + this.rand() * 0.35;
      slot.pz = origin.z + (this.rand() - 0.5) * 0.5;
      slot.vx = Math.cos(angle) * speed;
      slot.vy = kind === 'confetti' ? 4.5 + this.rand() * 3.5 : 1.8 + this.rand() * 2.8;
      slot.vz = Math.sin(angle) * speed;
      slot.gravity = kind === 'sparkle' ? 2.5 : kind === 'dust' ? 3.2 : 9.8;
      slot.size = kind === 'dust' ? 1.15 + this.rand() * 0.6 : 0.65 + this.rand() * 0.55;
      slot.spin = (this.rand() - 0.5) * 8;
      slot.rx = this.rand() * Math.PI;
      slot.ry = this.rand() * Math.PI;

      const hex = palette[Math.floor(this.rand() * palette.length)];
      this.color.setHex(hex);
      this.mesh.setColorAt(idx, this.color);
    }

    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  update(rawDt: number): void {
    const dt = Number.isFinite(rawDt) ? Math.min(Math.max(0, rawDt), 0.1) : 0;
    let anyUpdated = false;

    for (let i = 0; i < this.capacity; i += 1) {
      const slot = this.slots[i];
      if (!slot.active) continue;

      anyUpdated = true;
      slot.age += dt;
      if (slot.age >= slot.life) {
        slot.active = false;
        this.hideInstance(i);
        continue;
      }

      slot.vy -= slot.gravity * dt;
      slot.px += slot.vx * dt;
      slot.py += slot.vy * dt;
      slot.pz += slot.vz * dt;
      slot.rx += slot.spin * dt;
      slot.ry += slot.spin * 0.7 * dt;

      const t = slot.age / slot.life;
      const scale = slot.size * (1 - t * 0.85);
      this.dummy.position.set(slot.px, slot.py, slot.pz);
      this.dummy.rotation.set(slot.rx, slot.ry, 0);
      this.dummy.scale.setScalar(Math.max(0.01, scale));
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }

    if (anyUpdated) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  activeCount(): number {
    let count = 0;
    for (const slot of this.slots) {
      if (slot.active) count += 1;
    }
    return count;
  }

  clear(): void {
    for (let i = 0; i < this.capacity; i += 1) {
      this.slots[i].active = false;
      this.hideInstance(i);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }

  private allocateSlot(): number {
    for (let n = 0; n < this.capacity; n += 1) {
      const idx = (this.nextCursor + n) % this.capacity;
      if (!this.slots[idx].active) {
        this.nextCursor = (idx + 1) % this.capacity;
        return idx;
      }
    }
    const idx = this.nextCursor;
    this.nextCursor = (this.nextCursor + 1) % this.capacity;
    return idx;
  }

  private hideInstance(index: number): void {
    this.dummy.position.set(0, -999, 0);
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    this.mesh.setMatrixAt(index, this.dummy.matrix);
  }

  private rand(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }
}
