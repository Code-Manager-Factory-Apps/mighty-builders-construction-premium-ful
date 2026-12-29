import { describe, expect, it } from 'vitest';
import type { CompletionEvent, GameServices, JobContext, JobSession, JobSnapshot, Route, RouteView, SiteId } from './contracts';
import { SITE_IDS } from './contracts';
import { createRegistry } from './registry';
import { GameRouter } from './router';

function fixture() {
  const root = document.createElement('main');
  const canvas = document.createElement('canvas');
  const completeCallbacks: Array<(snapshot: JobSnapshot) => void> = [];
  let mounted = 0;
  let loops = 0;
  let frameCallback: FrameRequestCallback | undefined;
  const awarded: CompletionEvent[] = [];
  const services: GameServices = {
    input: { readActions: () => new Set(), subscribe: () => () => undefined, dispose: () => undefined },
    render: {
      canvas, attach(parent) { mounted += 1; if (canvas.parentElement !== parent) parent.append(canvas); },
      detach() { canvas.remove(); }, render: () => { loops += 1; }, dispose: () => undefined,
    },
    saves: { currentProfileId: () => 'p1', markComplete: async (event) => { awarded.push(event); }, isComplete: () => false },
    now: () => new Date(0),
  };
  const factories = Object.fromEntries(SITE_IDS.map((id) => [id, (context: JobContext): JobSession => {
    completeCallbacks.push(context.onComplete);
    let disposed = false;
    return { siteId: id, step: () => undefined, snapshot: () => ({ siteId: id, counters: [], machine: '', availableActions: [], hint: '', complete: false }), reset: () => undefined, dispose: () => { disposed = true; void disposed; } };
  }])) as Record<SiteId, (context: JobContext) => JobSession>;
  const registry = createRegistry(factories);
  const router = new GameRouter({
    root, registry, services,
    createView: (_route: Route): RouteView => ({ element: document.createElement('div'), dispose: () => undefined }),
    requestFrame: (callback) => { frameCallback = callback; return 1; }, cancelFrame: () => undefined,
  });
  return { root, canvas, completeCallbacks, awarded, mounted: () => mounted, loops: () => loops, getFrame: () => frameCallback, router };
}

const completeSnapshot = (siteId: SiteId): JobSnapshot => ({ siteId, counters: [], machine: '', availableActions: [], hint: '', complete: true });

describe('GameRouter composition', () => {
  it('registers every site, routes through them, and returns to title', () => {
    const f = fixture();
    f.router.start();
    f.router.navigate({ kind: 'map' });
    for (const siteId of SITE_IDS) {
      f.router.navigate({ kind: 'job', siteId });
      expect(f.router.currentRoute()).toEqual({ kind: 'job', siteId });
      f.router.navigate({ kind: 'map' });
    }
    f.router.navigate({ kind: 'title' });
    expect(f.router.currentRoute()).toEqual({ kind: 'title' });
  });

  it('keeps one canvas and one animation loop through repeated mount and reset', () => {
    const f = fixture();
    f.router.start();
    f.router.navigate({ kind: 'job', siteId: 'quarry' });
    for (let index = 0; index < 8; index += 1) f.router.resetJob();
    expect(f.root.querySelectorAll('canvas')).toHaveLength(1);
    expect(f.mounted()).toBe(9);
    const tick = f.getFrame();
    tick?.(16);
    expect(f.loops()).toBe(1);
    f.router.dispose();
    expect(f.root.querySelectorAll('canvas')).toHaveLength(0);
  });

  it('ignores a stale completion callback from a prior session', async () => {
    const f = fixture();
    f.router.navigate({ kind: 'job', siteId: 'quarry' });
    const stale = f.completeCallbacks[0];
    f.router.resetJob();
    stale(completeSnapshot('quarry'));
    expect(f.awarded).toHaveLength(0);
    f.completeCallbacks[1](completeSnapshot('quarry'));
    await Promise.resolve();
    expect(f.awarded).toHaveLength(1);
  });
});
