import * as THREE from 'three';
import type { ActionId, GameServices, InputService, RenderService, SaveService, JobContext, JobDefinition, JobSession, JobSnapshot, Route, RouteView, SiteId } from './contracts';
import { createRegistry } from './registry';
import { GameRouter } from './router';

class BrowserInput implements InputService {
  readActions(): ReadonlySet<ActionId> { return new Set(); }
  subscribe(): () => void { return () => undefined; }
  dispose(): void { /* no global listeners installed by the composition shell */ }
}

class ThreeRender implements RenderService {
  readonly canvas = document.createElement('canvas');
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
  private observer?: ResizeObserver;

  constructor() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setClearColor(0xcce8f1);
    this.scene.add(new THREE.HemisphereLight(0xfff4d1, 0x7d9ca0, 2));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(-5, 9, 7);
    this.scene.add(sun);
    this.camera.position.set(0, 6, 11);
    this.camera.lookAt(0, 0, 0);
  }
  attach(parent: HTMLElement): void {
    if (this.canvas.parentElement !== parent) parent.append(this.canvas);
    this.observer?.disconnect();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(parent);
    this.resize();
  }
  detach(): void { this.observer?.disconnect(); this.observer = undefined; this.canvas.remove(); }
  render(): void { this.renderer.render(this.scene, this.camera); }
  dispose(): void { this.detach(); this.renderer.dispose(); }
  private resize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const width = Math.max(1, parent.clientWidth);
    const height = Math.max(1, parent.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }
}

class LocalSaveService implements SaveService {
  currentProfileId(): string { return 'local-player'; }
  async markComplete(): Promise<void> { /* award storage is supplied by the save slice */ }
  isComplete(): boolean { return false; }
}

function shellJob(context: JobContext): JobSession {
  let done = false;
  let disposed = false;
  const snapshot = (): JobSnapshot => ({
    siteId: context.siteId, counters: [], machine: 'Ready to build', availableActions: ['forward', 'reverse', 'left', 'right', 'action'],
    hint: 'Use the job controls to get started.', complete: done,
  });
  return {
    siteId: context.siteId,
    step: () => { if (!disposed) void snapshot(); },
    snapshot,
    reset: () => { done = false; },
    dispose: () => { disposed = true; },
  };
}

const factories = Object.fromEntries(
  (['quarry', 'road', 'skyline', 'snow', 'gold'] as const).map((id) => [id, shellJob]),
) as Record<SiteId, (context: JobContext) => JobSession>;
const registry = createRegistry(factories);

function button(label: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  element.addEventListener('click', onClick);
  return element;
}

function makeView(route: Route, controls: { go: (route: Route) => void; registry: readonly JobDefinition[] }): RouteView {
  const element = document.createElement('section');
  element.className = route.kind === 'job' ? 'screen' : 'screen';
  const panel = document.createElement('div');
  panel.className = route.kind === 'job' ? 'panel' : 'panel';
  element.append(panel);
  const cleanups: (() => void)[] = [];
  if (route.kind === 'title') {
    const title = document.createElement('h1');
    title.textContent = 'Mighty Builders Construction';
    const intro = document.createElement('p');
    intro.textContent = 'Choose a job, learn the controls, and build something wonderful.';
    panel.append(title, intro, button('Start building', () => controls.go({ kind: 'map' })));
  } else if (route.kind === 'map') {
    const title = document.createElement('h1');
    title.textContent = 'Town Job Board';
    const intro = document.createElement('p');
    intro.textContent = 'Pick a construction site to visit.';
    const jobs = document.createElement('div');
    jobs.className = 'jobs';
    for (const job of controls.registry) {
      jobs.append(button(`${job.icon} ${job.label}`, () => controls.go({ kind: 'job', siteId: job.id })));
    }
    panel.append(title, intro, jobs, button('Back to title', () => controls.go({ kind: 'title' })));
  } else {
    const title = document.createElement('h1');
    title.textContent = controls.registry.find((job) => job.id === route.siteId)?.label ?? 'Job site';
    const detail = document.createElement('p');
    detail.textContent = 'Your worksite is ready.';
    const actions = document.createElement('div');
    actions.className = 'jobs';
    actions.append(button('Reset job', () => controls.go({ kind: 'job', siteId: route.siteId })));
    actions.append(button('Back to map', () => controls.go({ kind: 'map' })));
    panel.append(title, detail, actions);
  }
  return { element, dispose: () => { for (const cleanup of cleanups) cleanup(); } };
}

const root = document.querySelector<HTMLElement>('#app');
if (!root) throw new Error('Missing app root');
const services: GameServices = { input: new BrowserInput(), render: new ThreeRender(), saves: new LocalSaveService(), now: () => new Date() };
const router = new GameRouter({ root, registry, services, createView: makeView });
router.start();
window.addEventListener('pagehide', () => { router.dispose(); services.input.dispose(); services.render.dispose(); }, { once: true });
