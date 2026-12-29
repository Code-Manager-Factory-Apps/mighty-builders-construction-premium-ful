import { describe, expect, it, vi } from 'vitest';
import type { ActionId, GameServices, JobContext, JobSnapshot } from '../contracts';
import {
  BAY_ANGLES,
  CRANE_BOOM_RADIUS,
  SKYLINE_BAYS,
  SKYLINE_FLOORS,
  SKYLINE_TARGET_GIRDERS,
  SUPPLY_ANGLE,
  SUPPLY_PICKUP_Y,
  createSkylineJob,
  getFloorY,
  type SkylineJobSession,
} from './skyline';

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
      siteId: 'skyline',
      profileId: 'test-profile',
      generation: 1,
      root: document.createElement('div'),
      services,
      onComplete,
    },
  };
}

function pressAction(session: SkylineJobSession): void {
  session.step(0.05, new Set<ActionId>(['action']));
  session.step(0.05, new Set<ActionId>());
}

function moveCraneTo(
  session: SkylineJobSession,
  targetAngle: number,
  targetY: number,
): void {
  for (let i = 0; i < 300; i += 1) {
    const state = session.getState();
    const angleDiff = targetAngle - state.boomAngle;
    const yDiff = targetY - state.hookY;

    if (Math.abs(angleDiff) <= 0.03 && Math.abs(yDiff) <= 0.15) {
      return;
    }

    const actions = new Set<ActionId>();
    if (angleDiff > 0.02) actions.add('right');
    else if (angleDiff < -0.02) actions.add('left');

    if (yDiff > 0.1) actions.add('forward');
    else if (yDiff < -0.1) actions.add('reverse');

    if (Math.abs(angleDiff) < 0.08 || Math.abs(yDiff) < 0.3) {
      actions.add('modifier');
    }

    session.step(0.05, actions);
  }
  const state = session.getState();
  throw new Error(
    `Crane failed to reach (angle=${targetAngle}, y=${targetY}); stopped at (angle=${state.boomAngle.toFixed(3)}, y=${state.hookY.toFixed(3)})`,
  );
}

function pickupFromSupply(session: SkylineJobSession): number {
  moveCraneTo(session, SUPPLY_ANGLE, SUPPLY_PICKUP_Y);
  pressAction(session);
  const held = session.getState().heldGirder;
  if (!held) {
    throw new Error('Expected crane to pick up a girder from supply yard');
  }
  return held.id;
}

describe('Skyline crane job', () => {
  it('places the supply yard and all three bays along the crane hook arc', () => {
    const { context } = createTestContext();
    const session = createSkylineJob(context);

    const supply = session.getSupplyPosition();
    expect(Math.hypot(supply.x, supply.z)).toBeCloseTo(CRANE_BOOM_RADIUS, 4);

    for (let bay = 0; bay < SKYLINE_BAYS; bay += 1) {
      for (let floor = 0; floor < SKYLINE_FLOORS; floor += 1) {
        const pos = session.getSlotPosition(bay, floor);
        expect(Math.hypot(pos.x, pos.z)).toBeCloseTo(CRANE_BOOM_RADIUS, 4);
        expect(pos.y).toBeCloseTo(getFloorY(floor), 4);
      }
    }
    session.dispose();
  });

  it('returns the exact same girder to hand on misses, unsupported drops, and occupied drops', () => {
    const { context } = createTestContext();
    const session = createSkylineJob(context);

    const girderId = pickupFromSupply(session);
    expect(session.getState().heldGirder?.id).toBe(girderId);

    // 1. Miss: drop in open air between supply and bay 0
    moveCraneTo(session, -0.38, 4.0);
    pressAction(session);
    expect(session.getState().lastDropOutcome).toBe('miss');
    expect(session.getState().returnCount).toBe(1);
    expect(session.getState().heldGirder?.id).toBe(girderId);
    expect(session.getState().placedCount).toBe(0);

    // 2. Unsupported: try dropping on bay 0, floor 2 while floor 0 & 1 are empty
    moveCraneTo(session, BAY_ANGLES[0], getFloorY(2));
    pressAction(session);
    expect(session.getState().lastDropOutcome).toBe('unsupported');
    expect(session.getState().returnCount).toBe(2);
    expect(session.getState().heldGirder?.id).toBe(girderId);
    expect(session.getState().placedCount).toBe(0);

    // Place the girder validly on bay 0, floor 0
    moveCraneTo(session, BAY_ANGLES[0], getFloorY(0));
    pressAction(session);
    expect(session.getState().lastDropOutcome).toBe('snapped');
    expect(session.getState().heldGirder).toBeNull();
    expect(session.getState().placedCount).toBe(1);

    // 3. Occupied: pick up a second girder and try dropping on bay 0, floor 0 again
    const secondGirderId = pickupFromSupply(session);
    expect(secondGirderId).not.toBe(girderId);

    moveCraneTo(session, BAY_ANGLES[0], getFloorY(0));
    pressAction(session);
    expect(session.getState().lastDropOutcome).toBe('occupied');
    expect(session.getState().returnCount).toBe(3);
    expect(session.getState().heldGirder?.id).toBe(secondGirderId);
    expect(session.getState().placedCount).toBe(1);

    session.dispose();
  });

  it('reaches all 18 supported slots, does not win at 17, and raises flag + confetti once on the 18th', () => {
    const { context, onComplete } = createTestContext();
    const session = createSkylineJob(context);

    // Build floor-by-floor across all 3 bays (17 girders first)
    for (let floor = 0; floor < SKYLINE_FLOORS; floor += 1) {
      for (let bay = 0; bay < SKYLINE_BAYS; bay += 1) {
        if (floor === SKYLINE_FLOORS - 1 && bay === SKYLINE_BAYS - 1) {
          continue; // Hold back the 18th girder to verify no win at 17
        }
        pickupFromSupply(session);
        moveCraneTo(session, BAY_ANGLES[bay], getFloorY(floor));
        pressAction(session);
        expect(session.getState().lastDropOutcome).toBe('snapped');
      }
    }

    // Verify state at 17 girders
    expect(session.getState().placedCount).toBe(17);
    expect(session.snapshot().complete).toBe(false);
    expect(session.getState().flagRaised).toBe(false);
    expect(session.getActiveConfettiCount()).toBe(0);
    expect(onComplete).not.toHaveBeenCalled();

    // Place the 18th girder at bay 2, floor 5
    pickupFromSupply(session);
    moveCraneTo(session, BAY_ANGLES[2], getFloorY(5));
    pressAction(session);

    expect(session.getState().placedCount).toBe(SKYLINE_TARGET_GIRDERS);
    expect(session.snapshot().complete).toBe(true);
    expect(session.getState().flagRaised).toBe(true);
    expect(session.getActiveConfettiCount()).toBeGreaterThan(0);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete.mock.calls[0]?.[0].complete).toBe(true);

    // Step further to animate flag raise and verify onComplete still fires only once
    for (let i = 0; i < 30; i += 1) {
      session.step(0.05, new Set());
    }
    expect(session.getState().flagProgress).toBe(1);
    expect(onComplete).toHaveBeenCalledTimes(1);

    session.dispose();
  });

  it('resets cleanly and stops stepping after dispose', () => {
    const { context, onComplete } = createTestContext();
    const session = createSkylineJob(context);

    pickupFromSupply(session);
    moveCraneTo(session, BAY_ANGLES[1], getFloorY(0));
    pressAction(session);
    expect(session.getState().placedCount).toBe(1);

    session.reset();
    expect(session.getState().placedCount).toBe(0);
    expect(session.getState().heldGirder).toBeNull();
    expect(session.getState().flagRaised).toBe(false);
    expect(session.snapshot().complete).toBe(false);
    expect(onComplete).not.toHaveBeenCalled();

    const angleBeforeDispose = session.getState().boomAngle;
    session.dispose();
    session.step(0.1, new Set<ActionId>(['right']));
    expect(session.getState().boomAngle).toBe(angleBeforeDispose);
  });
});
