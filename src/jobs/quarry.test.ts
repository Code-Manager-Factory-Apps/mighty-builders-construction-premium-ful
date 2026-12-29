import { describe, expect, it, vi } from 'vitest';
import type { ActionId, GameServices, JobContext, JobSnapshot } from '../contracts';
import {
  CRUSHER_ZONE,
  QUARRY_BOUNDS,
  QUARRY_TARGET_LOADS,
  QUARRY_TARGET_ROCKS,
  createQuarryJob,
  getQuarryHeight,
  type QuarryJobSession,
} from './quarry';

function createTestContext(onComplete = vi.fn<(snapshot: JobSnapshot) => void>()): {
  context: JobContext;
  onComplete: typeof onComplete;
} {
  const services: GameServices = {
    input: {
      readActions: () => new Set(),
      subscribe: () => () => undefined,
      dispose: () => undefined,
    },
    render: {
      canvas: document.createElement('canvas'),
      attach: () => undefined,
      detach: () => undefined,
      render: () => undefined,
      dispose: () => undefined,
    },
    saves: {
      currentProfileId: () => 'test-profile',
      markComplete: async () => undefined,
      isComplete: () => false,
    },
    now: () => new Date(0),
  };

  return {
    onComplete,
    context: {
      siteId: 'quarry',
      profileId: 'test-profile',
      generation: 1,
      root: document.createElement('div'),
      services,
      onComplete,
    },
  };
}

function stepMany(session: QuarryJobSession, actions: readonly ActionId[], steps: number, dt = 0.05): void {
  const actionSet = new Set<ActionId>(actions);
  for (let i = 0; i < steps; i += 1) {
    session.step(dt, actionSet);
  }
}

function switchMachine(session: QuarryJobSession): void {
  session.step(0.05, new Set<ActionId>(['switchMachine']));
  session.step(0.05, new Set<ActionId>());
}

function driveActiveMachineTo(
  session: QuarryJobSession,
  targetX: number,
  targetZ: number,
  stopRadius = 0.8,
  extraActions: readonly ActionId[] = [],
): void {
  for (let iter = 0; iter < 400; iter += 1) {
    const state = session.getState();
    const vehicle = state.machine === 'bulldozer' ? state.bulldozer : state.dumpTruck;
    const dx = targetX - vehicle.x;
    const dz = targetZ - vehicle.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= stopRadius) return;

    const desiredHeading = Math.atan2(dx, dz);
    let diff = desiredHeading - vehicle.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    const actions = new Set<ActionId>(extraActions);
    if (diff > 0.08) actions.add('left');
    else if (diff < -0.08) actions.add('right');
    if (Math.abs(diff) < 0.7) actions.add('forward');

    session.step(0.05, actions);
  }
  const state = session.getState();
  const vehicle = state.machine === 'bulldozer' ? state.bulldozer : state.dumpTruck;
  throw new Error(
    `Failed to reach (${targetX}, ${targetZ}); stopped at (${vehicle.x.toFixed(2)}, ${vehicle.z.toFixed(2)})`,
  );
}

function crushRockById(session: QuarryJobSession, rockId: number): void {
  const rock = session.getState().rocks[rockId];
  driveActiveMachineTo(session, rock.x, rock.z, 2.2);
  // Face the rock directly and lower the blade
  for (let i = 0; i < 60 && !session.getState().rocks[rockId].crushed; i += 1) {
    const state = session.getState();
    const dx = rock.x - state.bulldozer.x;
    const dz = rock.z - state.bulldozer.z;
    const desired = Math.atan2(dx, dz);
    let diff = desired - state.bulldozer.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    const actions = new Set<ActionId>(['action', 'forward']);
    if (diff > 0.05) actions.add('left');
    else if (diff < -0.05) actions.add('right');
    session.step(0.05, actions);
  }
  session.step(0.05, new Set<ActionId>());
}

function haulPileToCrusher(session: QuarryJobSession, rockId: number): void {
  const rock = session.getState().rocks[rockId];
  driveActiveMachineTo(session, rock.x, rock.z, 1.5);
  expect(session.getState().carryingCargo).toBe(true);
  driveActiveMachineTo(session, CRUSHER_ZONE.x, CRUSHER_ZONE.z, 2.0);
  session.step(0.05, new Set<ActionId>(['action']));
  session.step(0.05, new Set<ActionId>());
}

describe('Quarry haul cycle job', () => {
  it('provides connected terraces and keeps every rock and crusher within drivable bounds', () => {
    const { context } = createTestContext();
    const session = createQuarryJob(context);

    // Verify smooth terrace heights across lower, ramps, middle, and upper
    expect(getQuarryHeight(0, 14)).toBe(0);
    expect(getQuarryHeight(0, 7)).toBeCloseTo(0.75, 5);
    expect(getQuarryHeight(0, 0)).toBe(1.5);
    expect(getQuarryHeight(0, -7)).toBeCloseTo(2.25, 5);
    expect(getQuarryHeight(0, -14)).toBe(3.0);

    const state = session.getState();
    expect(state.rocks).toHaveLength(QUARRY_TARGET_ROCKS);
    for (const rock of state.rocks) {
      expect(rock.x).toBeGreaterThanOrEqual(QUARRY_BOUNDS.minX);
      expect(rock.x).toBeLessThanOrEqual(QUARRY_BOUNDS.maxX);
      expect(rock.z).toBeGreaterThanOrEqual(QUARRY_BOUNDS.minZ);
      expect(rock.z).toBeLessThanOrEqual(QUARRY_BOUNDS.maxZ);
      expect(rock.y).toBe(getQuarryHeight(rock.x, rock.z));
    }

    // Drive bulldozer from lower terrace up both ramps to upper terrace
    driveActiveMachineTo(session, 0, -14, 1.2, ['modifier']);
    expect(session.getState().bulldozer.y).toBe(3.0);
    session.dispose();
  });

  it('requires blade contact to crush, spawns dust/chunks + crunch, and rejects repeated contact', () => {
    const { context } = createTestContext();
    const session = createQuarryJob(context);
    const rock0 = session.getState().rocks[0];

    // Drive into rock0 WITHOUT lowering the blade
    driveActiveMachineTo(session, rock0.x, rock0.z, 1.2);
    expect(session.getState().crushedCount).toBe(0);
    expect(session.getState().rocks[0].crushed).toBe(false);

    // Lower blade and crush rock0
    crushRockById(session, 0);
    expect(session.getState().crushedCount).toBe(1);
    expect(session.getState().rocks[0].crushed).toBe(true);
    expect(session.getState().rocks[0].gravelAvailable).toBe(true);
    expect(session.getState().crunchCount).toBe(1);
    expect(session.getActiveParticleCount()).toBeGreaterThan(0);

    // Repeated contact on already-crushed rock0 must NOT increment crushedCount
    stepMany(session, ['action', 'forward'], 10);
    expect(session.getState().crushedCount).toBe(1);
    expect(session.getState().crunchCount).toBe(1);
    session.dispose();
  });

  it('preserves cargo when switching machines and keeps remaining piles reachable', () => {
    const { context } = createTestContext();
    const session = createQuarryJob(context);

    crushRockById(session, 0);
    crushRockById(session, 1);

    switchMachine(session);
    expect(session.snapshot().machine).toBe('Dump Truck');

    // Pick up pile 0
    const pile0 = session.getState().rocks[0];
    driveActiveMachineTo(session, pile0.x, pile0.z, 1.5);
    expect(session.getState().carryingCargo).toBe(true);
    expect(session.getState().rocks[0].gravelAvailable).toBe(false);

    // Driving over pile 1 while already carrying cargo must NOT consume pile 1
    const pile1 = session.getState().rocks[1];
    driveActiveMachineTo(session, pile1.x, pile1.z, 1.5);
    expect(session.getState().carryingCargo).toBe(true);
    expect(session.getState().rocks[1].gravelAvailable).toBe(true);

    // Switch to Bulldozer and back to Dump Truck -> cargo must be preserved
    switchMachine(session);
    expect(session.snapshot().machine).toBe('Bulldozer');
    expect(session.getState().carryingCargo).toBe(true);

    switchMachine(session);
    expect(session.snapshot().machine).toBe('Dump Truck');
    expect(session.getState().carryingCargo).toBe(true);
    session.dispose();
  });

  it('rejects empty dumps at the crusher', () => {
    const { context, onComplete } = createTestContext();
    const session = createQuarryJob(context);

    switchMachine(session);
    driveActiveMachineTo(session, CRUSHER_ZONE.x, CRUSHER_ZONE.z, 1.8);
    expect(session.getState().carryingCargo).toBe(false);

    // Attempt empty dump multiple times
    for (let i = 0; i < 4; i += 1) {
      session.step(0.05, new Set<ActionId>(['action']));
      session.step(0.05, new Set<ActionId>());
    }

    expect(session.getState().deliveredLoads).toBe(0);
    expect(session.snapshot().complete).toBe(false);
    expect(onComplete).not.toHaveBeenCalled();
    session.dispose();
  });

  it('rejects 9/3 and 10/2 and completes only on 10 distinct crushes AND 3 unloaded trips', () => {
    const { context, onComplete } = createTestContext();
    const session = createQuarryJob(context);

    // Crush 9 rocks (0..8)
    for (let i = 0; i < 9; i += 1) {
      crushRockById(session, i);
    }
    expect(session.getState().crushedCount).toBe(9);

    // Switch to dump truck and deliver 3 loads -> 9/3 must NOT win
    switchMachine(session);
    haulPileToCrusher(session, 0);
    haulPileToCrusher(session, 1);
    haulPileToCrusher(session, 2);
    expect(session.getState().deliveredLoads).toBe(3);
    expect(session.snapshot().complete).toBe(false);
    expect(onComplete).not.toHaveBeenCalled();

    // Reset and test 10/2 -> must NOT win
    session.reset();
    expect(session.getState().crushedCount).toBe(0);
    expect(session.getState().deliveredLoads).toBe(0);

    for (let i = 0; i < QUARRY_TARGET_ROCKS; i += 1) {
      crushRockById(session, i);
    }
    expect(session.getState().crushedCount).toBe(10);

    switchMachine(session);
    haulPileToCrusher(session, 0);
    haulPileToCrusher(session, 1);
    expect(session.getState().deliveredLoads).toBe(2);
    expect(session.snapshot().complete).toBe(false);
    expect(onComplete).not.toHaveBeenCalled();

    // Deliver 3rd load -> 10/3 MUST win and notify onComplete once
    haulPileToCrusher(session, 9);
    expect(session.getState().deliveredLoads).toBe(QUARRY_TARGET_LOADS);
    const snap = session.snapshot();
    expect(snap.complete).toBe(true);
    expect(snap.counters).toEqual([
      { id: 'rocks', label: 'Rocks Crushed', value: 10, target: 10 },
      { id: 'loads', label: 'Loads Hauled', value: 3, target: 3 },
    ]);
    expect(onComplete).toHaveBeenCalledTimes(1);

    // Additional steps after completion do not re-trigger onComplete
    stepMany(session, ['action'], 5);
    expect(onComplete).toHaveBeenCalledTimes(1);

    session.dispose();
  });
});
