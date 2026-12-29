import { describe, expect, it } from 'vitest';
import type { CompletionEvent, GameServices, JobContext, JobSnapshot } from '../contracts';
import { RoadJob } from './road';

function fixture() {
  const root = document.createElement('main');
  const completed: JobSnapshot[] = [];
  const services: GameServices = {
    input: { readActions: () => new Set(), subscribe: () => () => undefined, dispose: () => undefined },
    render: {
      canvas: document.createElement('canvas'), attach: () => undefined, detach: () => undefined,
      render: () => undefined, dispose: () => undefined,
    },
    saves: { currentProfileId: () => 'p1', markComplete: async (_event: CompletionEvent) => undefined, isComplete: () => false },
    now: () => new Date(0),
  };
  const context: JobContext = {
    siteId: 'road', profileId: 'p1', generation: 1, root, services,
    onComplete: (snapshot) => completed.push(snapshot),
  };
  const job = new RoadJob(context);
  const move = (direction: 'forward' | 'reverse', ticks = 20) => {
    for (let index = 0; index < ticks; index += 1) job.step(0.25, new Set([direction]));
  };
  const switchMachine = () => {
    job.step(0, new Set(['switchMachine']));
    job.step(0, new Set());
  };
  const pass = (direction: 'forward' | 'reverse', ticks = 20) => move(direction, ticks);
  return { job, root, completed, move, switchMachine, pass };
}

function count(snapshot: JobSnapshot, id: string): number {
  return snapshot.counters.find((counter) => counter.id === id)?.value ?? -1;
}

describe('Mountain road passes', () => {
  it('only advances sections with the correct machine and pass', () => {
    const f = fixture();
    f.switchMachine(); // asphalt truck cannot compact dirt
    f.pass('forward');
    expect(count(f.job.snapshot(), 'compacted')).toBe(0);
    expect(f.root.querySelectorAll('[data-surface="dirt"]')).toHaveLength(12);

    f.pass('reverse');
    f.switchMachine();
    f.switchMachine(); // roller
    f.pass('forward');
    expect(count(f.job.snapshot(), 'compacted')).toBe(12);
    expect(count(f.job.snapshot(), 'fresh')).toBe(0);

    f.pass('reverse');
    f.switchMachine(); // truck
    f.pass('forward');
    expect(count(f.job.snapshot(), 'fresh')).toBe(12);
    expect(count(f.job.snapshot(), 'finished')).toBe(0);
    expect(f.completed).toHaveLength(0);
  });

  it('keeps crossed work when reversing and makes twelve distinct sections visible', () => {
    const f = fixture();
    expect(f.root.querySelectorAll('[data-road-section]')).toHaveLength(12);
    f.move('forward', 5);
    expect(count(f.job.snapshot(), 'compacted')).toBe(3);
    f.move('reverse', 5);
    expect(count(f.job.snapshot(), 'compacted')).toBe(3);
    expect([...f.root.querySelectorAll('[data-road-section]')].map((node) => node.getAttribute('data-surface')))
      .toEqual(['compacted', 'compacted', 'compacted', ...Array(9).fill('dirt')]);
  });

  it('does not win with eleven finished sections or twelve fresh pours, but wins at twelve finished', () => {
    const f = fixture();
    f.pass('forward'); // roller: all compacted
    f.pass('reverse');
    f.switchMachine(); // truck
    f.pass('forward'); // all fresh, still not complete
    expect(count(f.job.snapshot(), 'fresh')).toBe(12);
    expect(f.job.snapshot().complete).toBe(false);
    expect(f.completed).toHaveLength(0);

    f.pass('reverse');
    f.switchMachine(); // finishing roller
    f.pass('forward', 19); // finish only eleven sections
    expect(count(f.job.snapshot(), 'finished')).toBe(11);
    expect(f.job.snapshot().complete).toBe(false);
    expect(f.completed).toHaveLength(0);

    f.pass('forward'); // the last section is crossed
    expect(count(f.job.snapshot(), 'finished')).toBe(12);
    expect(f.job.snapshot().complete).toBe(true);
    expect(f.completed).toHaveLength(1);
    f.pass('reverse');
    f.pass('forward');
    expect(f.completed).toHaveLength(1);
  });
});
