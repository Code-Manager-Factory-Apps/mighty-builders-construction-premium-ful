import type { CompletionEvent, GameServices, JobDefinition, JobSession, Route, RouteView, SiteId } from './contracts';
import { findJob } from './registry';

export interface RouterOptions {
  root: HTMLElement;
  registry: readonly JobDefinition[];
  services: GameServices;
  createView(route: Route, controls: { go: (route: Route) => void; registry: readonly JobDefinition[]; services: GameServices }): RouteView;
  requestFrame?: (callback: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
}

export class GameRouter {
  private route: Route = { kind: 'title' };
  private view?: RouteView;
  private job?: JobSession;
  private generation = 0;
  private disposed = false;
  private frameId?: number;
  private previousFrame = 0;
  private completeRequested = false;
  private readonly requestFrame: (callback: FrameRequestCallback) => number;
  private readonly cancelFrame: (id: number) => void;

  constructor(private readonly options: RouterOptions) {
    this.requestFrame = options.requestFrame ?? ((callback) => requestAnimationFrame(callback));
    this.cancelFrame = options.cancelFrame ?? ((id) => cancelAnimationFrame(id));
  }

  start(): void { this.navigate({ kind: 'title' }); }
  currentRoute(): Route { return this.route; }
  sessionGeneration(): number { return this.generation; }

  navigate(route: Route): void {
    if (this.disposed) return;
    this.teardownRoute();
    this.generation += 1;
    this.completeRequested = false;
    this.route = route;
    const generation = this.generation;
    this.view = this.options.createView(route, {
      go: (next) => this.navigate(next), registry: this.options.registry, services: this.options.services,
    });
    this.options.root.replaceChildren(this.view.element);
    if (route.kind === 'job') this.mountJob(route.siteId, generation);
    this.ensureLoop();
  }

  resetJob(): void {
    if (this.route.kind === 'job') this.navigate({ kind: 'job', siteId: this.route.siteId });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.frameId !== undefined) this.cancelFrame(this.frameId);
    this.frameId = undefined;
    this.teardownRoute();
    this.generation += 1;
    this.options.root.replaceChildren();
  }

  private mountJob(siteId: SiteId, generation: number): void {
    const profileId = this.options.services.saves.currentProfileId();
    const definition = findJob(this.options.registry, siteId);
    const session = definition.createJob({
      siteId, profileId, generation, root: this.options.root, services: this.options.services,
      onComplete: (snapshot) => this.completeIfCurrent({ siteId, profileId, generation, snapshot }),
    });
    this.job = session;
    this.options.services.render.attach(this.options.root);
  }

  private completeIfCurrent(event: CompletionEvent): void {
    const job = this.job;
    if (this.disposed || this.route.kind !== 'job' || this.route.siteId !== event.siteId ||
        this.generation !== event.generation || !job || job.siteId !== event.siteId ||
        this.completeRequested || !event.snapshot.complete) return;
    this.completeRequested = true;
    void this.options.services.saves.markComplete(event).catch(() => {
      if (!this.disposed && this.generation === event.generation) this.completeRequested = false;
    });
  }

  private ensureLoop(): void {
    if (this.frameId !== undefined || this.disposed) return;
    const tick: FrameRequestCallback = (now) => {
      this.frameId = undefined;
      if (this.disposed) return;
      const dt = this.previousFrame === 0 ? 0 : Math.min((now - this.previousFrame) / 1000, 0.05);
      this.previousFrame = now;
      if (this.job) {
        this.job.step(dt, this.options.services.input.readActions());
        this.options.services.render.render(dt);
      }
      this.ensureLoop();
    };
    this.frameId = this.requestFrame(tick);
  }

  private teardownRoute(): void {
    this.job?.dispose();
    this.job = undefined;
    this.options.services.render.detach();
    this.view?.dispose();
    this.view = undefined;
  }
}
