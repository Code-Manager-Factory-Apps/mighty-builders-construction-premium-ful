import type { ActionId, JobContext, JobSession, JobSnapshot } from '../contracts';

export type RoadSurface = 'dirt' | 'compacted' | 'fresh' | 'finished';
export type RoadMachine = 'roller' | 'truck' | 'finishing roller';

const SECTION_COUNT = 12;
const ROAD_LENGTH = SECTION_COUNT;
const SPEED = 2.4;
const MACHINE_ORDER: readonly RoadMachine[] = ['roller', 'truck', 'finishing roller'];
const SURFACE_COLOR: Readonly<Record<RoadSurface, string>> = {
  dirt: '#9a6037', compacted: '#c69a62', fresh: '#25282b', finished: '#42494b',
};

/** Winding mountain road pass simulation. Surfaces only move forward through the build stages. */
export class RoadJob implements JobSession {
  readonly siteId = 'road' as const;
  private readonly sections: RoadSurface[] = Array.from({ length: SECTION_COUNT }, () => 'dirt');
  private readonly svg: SVGSVGElement;
  private readonly paths: SVGPathElement[] = [];
  private position = 0;
  private machineIndex = 0;
  private completed = false;
  private disposed = false;
  private switchHeld = false;

  constructor(private readonly context: JobContext) {
    this.svg = this.createRoadView();
    context.root.append(this.svg);
  }

  step(dt: number, actions: ReadonlySet<ActionId>): void {
    if (this.disposed || this.completed) return;
    const switchHeld = actions.has('switchMachine');
    if (switchHeld && !this.switchHeld) this.machineIndex = (this.machineIndex + 1) % MACHINE_ORDER.length;
    this.switchHeld = switchHeld;
    const direction = Number(actions.has('forward')) - Number(actions.has('reverse'));
    if (direction === 0 || !Number.isFinite(dt) || dt <= 0) return;

    const previous = this.position;
    this.position = Math.max(0, Math.min(ROAD_LENGTH, previous + direction * Math.min(dt, 0.25) * SPEED));
    if (direction > 0) {
      const firstBoundary = Math.floor(previous) + 1;
      const lastBoundary = Math.floor(this.position + 1e-9);
      for (let boundary = firstBoundary; boundary <= lastBoundary; boundary += 1) {
        const sectionIndex = boundary - 1;
        if (sectionIndex >= 0 && sectionIndex < SECTION_COUNT) this.advanceSection(sectionIndex);
      }
    }
    this.updateView();
    if (this.sections.every((surface) => surface === 'finished')) {
      this.completed = true;
      this.context.onComplete(this.snapshot());
    }
  }

  snapshot(): JobSnapshot {
    const compacted = this.sections.filter((surface) => surface !== 'dirt').length;
    const fresh = this.sections.filter((surface) => surface === 'fresh' || surface === 'finished').length;
    const finished = this.sections.filter((surface) => surface === 'finished').length;
    return {
      siteId: 'road',
      counters: [
        { id: 'compacted', label: 'Base compacted', value: compacted, target: SECTION_COUNT },
        { id: 'fresh', label: 'Fresh asphalt', value: fresh, target: SECTION_COUNT },
        { id: 'finished', label: 'Road finished', value: finished, target: SECTION_COUNT },
      ],
      machine: MACHINE_ORDER[this.machineIndex],
      availableActions: ['forward', 'reverse', 'switchMachine'],
      hint: this.hint(compacted, fresh, finished),
      checkpoint: { position: this.position, sections: this.sections.join(','), machine: MACHINE_ORDER[this.machineIndex] },
      complete: this.completed,
    };
  }

  reset(): void {
    this.sections.fill('dirt');
    this.position = 0;
    this.machineIndex = 0;
    this.completed = false;
    this.switchHeld = false;
    this.updateView();
  }

  dispose(): void {
    this.disposed = true;
    this.svg.remove();
    this.paths.length = 0;
  }

  private advanceSection(index: number): void {
    const expected: RoadSurface = this.machineIndex === 0 ? 'compacted' : this.machineIndex === 1 ? 'fresh' : 'finished';
    const current = this.sections[index];
    const valid = (expected === 'compacted' && current === 'dirt')
      || (expected === 'fresh' && current === 'compacted')
      || (expected === 'finished' && current === 'fresh');
    if (valid) this.sections[index] = expected;
  }

  private hint(compacted: number, fresh: number, finished: number): string {
    if (finished === SECTION_COUNT) return 'All twelve sections are smooth and finished!';
    if (compacted < SECTION_COUNT) return 'Drive the roller forward over every dirt section.';
    if (fresh < SECTION_COUNT) return 'Switch to the asphalt truck and pour every compacted section.';
    return 'Switch to the finishing roller and smooth every fresh section.';
  }

  private createRoadView(): SVGSVGElement {
    const namespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(namespace, 'svg');
    svg.setAttribute('viewBox', '0 0 640 360');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Winding mountain road with twelve build sections');
    svg.setAttribute('data-road-view', '');
    svg.style.cssText = 'display:block;width:100%;max-height:360px;background:#b9d8e6;border-radius:18px';
    const hills = document.createElementNS(namespace, 'path');
    hills.setAttribute('d', 'M0 235 Q80 120 160 210 T320 180 T480 205 T640 150 V360 H0Z');
    hills.setAttribute('fill', '#668c5d');
    svg.append(hills);
    const farHills = document.createElementNS(namespace, 'path');
    farHills.setAttribute('d', 'M0 185 Q100 70 205 180 T410 140 T640 175 V270 H0Z');
    farHills.setAttribute('fill', '#8eae78');
    svg.append(farHills);

    // Each colored stroke is an independently observable road section.
    for (let index = 0; index < SECTION_COUNT; index += 1) {
      const x1 = 56 + index * 44;
      const y1 = 300 - Math.sin(index * 0.92) * 92;
      const x2 = 56 + (index + 1) * 44;
      const y2 = 300 - Math.sin((index + 1) * 0.92) * 92;
      const midX = (x1 + x2) / 2;
      const midY = (y1 + y2) / 2 + Math.cos(index * 0.72) * 34;
      const path = document.createElementNS(namespace, 'path');
      path.setAttribute('d', `M ${x1} ${y1} Q ${midX} ${midY} ${x2} ${y2}`);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', SURFACE_COLOR.dirt);
      path.setAttribute('stroke-width', '25');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('data-road-section', String(index + 1));
      path.setAttribute('data-surface', 'dirt');
      this.paths.push(path);
      svg.append(path);
    }
    return svg;
  }

  private updateView(): void {
    this.paths.forEach((path, index) => {
      const surface = this.sections[index];
      path.setAttribute('stroke', SURFACE_COLOR[surface]);
      path.setAttribute('data-surface', surface);
    });
  }
}

export function createRoadJob(context: JobContext): JobSession {
  return new RoadJob(context);
}
