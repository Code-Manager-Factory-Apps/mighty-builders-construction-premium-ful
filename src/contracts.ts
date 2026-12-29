export const SITE_IDS = ['quarry', 'road', 'skyline', 'snow', 'gold'] as const;
export type SiteId = (typeof SITE_IDS)[number];

export type ActionId =
  | 'forward' | 'reverse' | 'left' | 'right' | 'action' | 'modifier'
  | 'switchMachine' | 'cameraLeft' | 'cameraRight' | 'cameraUp' | 'cameraDown';

export type JobCounter = Readonly<{ id: string; label: string; value: number; target?: number }>;
export type JobSnapshot = Readonly<{
  siteId: SiteId;
  counters: readonly JobCounter[];
  machine: string;
  availableActions: readonly ActionId[];
  hint: string;
  checkpoint?: Readonly<Record<string, string | number | boolean>>;
  complete: boolean;
}>;

export type CompletionEvent = Readonly<{
  siteId: SiteId;
  profileId: string;
  generation: number;
  snapshot: JobSnapshot;
}>;

export type JobContext = Readonly<{
  siteId: SiteId;
  profileId: string;
  generation: number;
  root: HTMLElement;
  services: GameServices;
  onComplete: (snapshot: JobSnapshot) => void;
}>;

export interface JobSession {
  readonly siteId: SiteId;
  step(dt: number, actions: ReadonlySet<ActionId>): void;
  snapshot(): JobSnapshot;
  reset(): void;
  dispose(): void;
}

export interface JobFactory { (context: JobContext): JobSession }
export interface JobDefinition {
  readonly id: SiteId;
  readonly label: string;
  readonly icon: string;
  readonly illustration: string;
  readonly hints: readonly string[];
  readonly createJob: JobFactory;
}

export interface InputService {
  readActions(): ReadonlySet<ActionId>;
  subscribe(listener: (actions: ReadonlySet<ActionId>) => void): () => void;
  dispose(): void;
}

export interface RenderService {
  readonly canvas: HTMLCanvasElement;
  attach(parent: HTMLElement): void;
  detach(): void;
  render(dt: number): void;
  dispose(): void;
}

export interface SaveService {
  currentProfileId(): string;
  markComplete(event: CompletionEvent): Promise<void>;
  isComplete(profileId: string, siteId: SiteId): boolean;
}

export interface GameServices {
  readonly input: InputService;
  readonly render: RenderService;
  readonly saves: SaveService;
  readonly now: () => Date;
}

export type Route = Readonly<{ kind: 'title' }> | Readonly<{ kind: 'map' }> | Readonly<{ kind: 'job'; siteId: SiteId }>;
export interface RouteView {
  readonly element: HTMLElement;
  dispose(): void;
}
