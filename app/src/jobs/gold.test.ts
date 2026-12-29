// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { ActionId, GameServices, JobContext, JobSnapshot } from '../contracts';
import {
  GOLD_BOUNDS,
  GOLD_ROCK_COUNT,
  GOLD_SPOT_COUNT,
  GOLD_TARGET_NUGGETS,
  SORTING_TABLE_ZONE,
  createGoldJob,
  getGoldHillHeight,
  type GoldJobSession,
} from './gold';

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
      siteId: 'gold',
      profileId: 'test-profile',
      generation: 1,
      root: document.createElement('div'),
      services,
      onComplete,
    },
  };
}

function switchMachine(session: GoldJobSession): void {
  session.step(0.05, new Set<ActionId>(['switchMachine']));
  session.step(0.05, new Set<ActionId>());
}

function driveActiveMachineTo(
  session: GoldJobSession,
  targetX: number,
  targetZ: number,
  stopRadius = 1.2,
  extraActions: readonly ActionId[] = [],
): void {
  for (let iter = 0; iter < 500; iter += 1) {
    const state = session.getState();
    const vehicle = state.machine === 'excavator' ? state.excavator : state.hauler;
    const dx = targetX - vehicle.x;
    const dz = targetZ - vehicle.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= stopRadius) return;

    const desiredYaw = Math.atan2(dx, dz);
    let yawDiff = desiredYaw - vehicle.yaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;

    const actions = new Set<ActionId>(extraActions);
    if (yawDiff > 0.08) actions.add('left');
    else if (yawDiff < -0.08) actions.add('right');
    if (Math.abs(yawDiff) < 0.7) actions.add('forward');

    session.step(0.05, actions);
  }
  const state = session.getState();
  const vehicle = state.machine === 'excavator' ? state.excavator : state.hauler;
  throw new Error(
    `Failed to reach (${targetX}, ${targetZ}); stopped at (${vehicle.x.toFixed(2)}, ${vehicle.z.toFixed(2)})`,
  );
}

function pressActionOnce(session: GoldJobSession): void {
  session.step(0.05, new Set<ActionId>(['action']));
  session.step(0.05, new Set<ActionId>());
}

function digSpotTwoStages(session: GoldJobSession, spotId: number): void {
  const spot = session.getState().spots[spotId];
  driveActiveMachineTo(session, spot.x, spot.z, 1.8);
  pressActionOnce(session);
  expect(session.getState().spots[spotId].stage).toBe('dirt');
  pressActionOnce(session);
  expect(session.getState().spots[spotId].stage).toBe('revealed');
}

function haulSpotNuggetToTable(session: GoldJobSession, spotId: number): void {
  const spot = session.getState().spots[spotId];
  driveActiveMachineTo(session, spot.x, spot.z, 1.6);
  expect(session.getState().carryingNugget).toBe(true);
  driveActiveMachineTo(session, SORTING_TABLE_ZONE.x, SORTING_TABLE_ZONE.z, 2.2);
  pressActionOnce(session);
  expect(session.getState().carryingNugget).toBe(false);
}

describe('Gold Hill digging job', () => {
  it('guarantees nine reachable spots with six nuggets and three rocks', () => {
    const { context } = createTestContext();
    const session = createGoldJob(context);
    const state = session.getState();

    expect(state.spots).toHaveLength(GOLD_SPOT_COUNT);
    const nuggets = state.spots.filter((s) => s.outcome === 'nugget');
    const rocks = state.spots.filter((s) => s.outcome === 'rock');
    expect(nuggets).toHaveLength(GOLD_TARGET_NUGGETS);
    expect(rocks).toHaveLength(GOLD_ROCK_COUNT);

    for (const spot of state.spots) {
      expect(spot.x).toBeGreaterThanOrEqual(GOLD_BOUNDS.minX);
      expect(spot.x).toBeLessThanOrEqual(GOLD_BOUNDS.maxX);
      expect(spot.z).toBeGreaterThanOrEqual(GOLD_BOUNDS.minZ);
      expect(spot.z).toBeLessThanOrEqual(GOLD_BOUNDS.maxZ);
      expect(spot.y).toBeCloseTo(getGoldHillHeight(spot.x, spot.z), 5);
      expect(spot.stage).toBe('undug');
      driveActiveMachineTo(session, spot.x, spot.z, 1.8, ['modifier']);
    }

    // Hauler can also reach the sorting table and spots.
    switchMachine(session);
    driveActiveMachineTo(session, SORTING_TABLE_ZONE.x, SORTING_TABLE_ZONE.z, 2.0);
    session.dispose();
  });

  it('requires two-stage digs and produces sparkle/chime for nuggets and thud for rocks', () => {
    const { context } = createTestContext();
    const session = createGoldJob(context);

    const nuggetSpot = session.getState().spots.find((s) => s.outcome === 'nugget')!;
    const rockSpot = session.getState().spots.find((s) => s.outcome === 'rock')!;

    // Holding action continuously only advances one stage until released and pressed again.
    driveActiveMachineTo(session, nuggetSpot.x, nuggetSpot.z, 1.8);
    session.step(0.05, new Set<ActionId>(['action']));
    session.step(0.05, new Set<ActionId>(['action']));
    expect(session.getState().spots[nuggetSpot.id].stage).toBe('dirt');
    expect(session.getState().discoveredNuggets).toBe(0);
    expect(session.getState().chimeCount).toBe(0);

    // Release and press again to reveal the nugget.
    session.step(0.05, new Set<ActionId>());
    pressActionOnce(session);
    expect(session.getState().spots[nuggetSpot.id].stage).toBe('revealed');
    expect(session.getState().spots[nuggetSpot.id].nuggetAvailable).toBe(true);
    expect(session.getState().discoveredNuggets).toBe(1);
    expect(session.getState().chimeCount).toBe(1);
    expect(session.getActiveParticleCount()).toBeGreaterThan(0);

    // Digging a rock spot in two stages triggers a thud.
    digSpotTwoStages(session, rockSpot.id);
    expect(session.getState().discoveredRocks).toBe(1);
    expect(session.getState().thudCount).toBe(1);
    expect(session.getState().spots[rockSpot.id].nuggetAvailable).toBe(false);
    session.dispose();
  });

  it('prevents revisits and empty dumps from creating extra loot or deliveries', () => {
    const { context } = createTestContext();
    const session = createGoldJob(context);

    const nuggetSpot = session.getState().spots.find((s) => s.outcome === 'nugget')!;
    const rockSpot = session.getState().spots.find((s) => s.outcome === 'rock')!;

    digSpotTwoStages(session, nuggetSpot.id);
    digSpotTwoStages(session, rockSpot.id);

    // Revisit both spots with excavator and try digging again.
    driveActiveMachineTo(session, nuggetSpot.x, nuggetSpot.z, 1.8);
    pressActionOnce(session);
    driveActiveMachineTo(session, rockSpot.x, rockSpot.z, 1.8);
    pressActionOnce(session);

    expect(session.getState().discoveredNuggets).toBe(1);
    expect(session.getState().discoveredRocks).toBe(1);
    expect(session.getState().chimeCount).toBe(1);
    expect(session.getState().thudCount).toBe(1);

    // Switch to hauler; empty dump at sorting table cannot count.
    switchMachine(session);
    driveActiveMachineTo(session, SORTING_TABLE_ZONE.x, SORTING_TABLE_ZONE.z, 2.0);
    pressActionOnce(session);
    expect(session.getState().deliveredNuggets).toBe(0);

    // Pick up the nugget, deliver it, then revisit the same spot — no extra loot.
    haulSpotNuggetToTable(session, nuggetSpot.id);
    expect(session.getState().deliveredNuggets).toBe(1);
    driveActiveMachineTo(session, nuggetSpot.x, nuggetSpot.z, 1.6);
    expect(session.getState().carryingNugget).toBe(false);
    driveActiveMachineTo(session, SORTING_TABLE_ZONE.x, SORTING_TABLE_ZONE.z, 2.0);
    pressActionOnce(session);
    expect(session.getState().deliveredNuggets).toBe(1);
    session.dispose();
  });

  it('does not win at six discoveries or five deliveries', () => {
    const { context, onComplete } = createTestContext();
    const session = createGoldJob(context);

    const nuggetSpots = session.getState().spots.filter((s) => s.outcome === 'nugget');
    for (const spot of nuggetSpots) {
      digSpotTwoStages(session, spot.id);
    }

    // 6 discoveries alone cannot win.
    expect(session.getState().discoveredNuggets).toBe(6);
    expect(session.getState().deliveredNuggets).toBe(0);
    expect(session.getState().complete).toBe(false);
    expect(session.snapshot().complete).toBe(false);
    expect(onComplete).not.toHaveBeenCalled();

    // 5 deliveries cannot win.
    switchMachine(session);
    for (let i = 0; i < 5; i += 1) {
      haulSpotNuggetToTable(session, nuggetSpots[i].id);
    }
    expect(session.getState().deliveredNuggets).toBe(5);
    expect(session.getState().complete).toBe(false);
    expect(session.snapshot().complete).toBe(false);
    expect(onComplete).not.toHaveBeenCalled();
    session.dispose();
  });

  it('completes on the sixth unique delivery even with rocks left undug and resets cleanly', () => {
    const { context, onComplete } = createTestContext();
    const session = createGoldJob(context);

    const nuggetSpots = session.getState().spots.filter((s) => s.outcome === 'nugget');
    const rockSpots = session.getState().spots.filter((s) => s.outcome === 'rock');

    // Dig only the 6 nugget spots, leaving all 3 rocks undug.
    for (const spot of nuggetSpots) {
      digSpotTwoStages(session, spot.id);
    }

    switchMachine(session);
    for (const spot of nuggetSpots) {
      haulSpotNuggetToTable(session, spot.id);
    }

    expect(session.getState().deliveredNuggets).toBe(6);
    expect(session.getState().complete).toBe(true);
    expect(session.snapshot().complete).toBe(true);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete.mock.calls[0][0].complete).toBe(true);

    // All 3 rock spots are still undug.
    for (const rock of rockSpots) {
      expect(session.getState().spots[rock.id].stage).toBe('undug');
    }

    // Reset restores initial state.
    session.reset();
    expect(session.getState().complete).toBe(false);
    expect(session.getState().deliveredNuggets).toBe(0);
    expect(session.getState().discoveredNuggets).toBe(0);
    expect(session.getState().spots.every((s) => s.stage === 'undug')).toBe(true);
    session.dispose();
  });
});
