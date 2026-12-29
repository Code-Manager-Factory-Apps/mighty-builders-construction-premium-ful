import type { ActionId, InputService } from '../contracts';

export interface KeyboardBindingMap {
  readonly [code: string]: ActionId;
}

export const DEFAULT_KEY_BINDINGS: KeyboardBindingMap = {
  KeyW: 'forward',
  ArrowUp: 'forward',
  KeyS: 'reverse',
  ArrowDown: 'reverse',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  Space: 'action',
  ShiftLeft: 'modifier',
  ShiftRight: 'modifier',
  KeyV: 'switchMachine',
  KeyQ: 'cameraLeft',
  KeyE: 'cameraRight',
  KeyR: 'cameraUp',
  KeyF: 'cameraDown',
};

const PREVENT_DEFAULT_CODES = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
]);

export interface InputServiceOptions {
  target?: Window & typeof globalThis;
  doc?: Document;
  bindings?: KeyboardBindingMap;
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) {
    return false;
  }
  return target.closest('button, input, textarea, select, [role="button"]') !== null;
}

function isTextInputTarget(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) {
    return false;
  }
  return target.closest('input, textarea, select, [contenteditable="true"]') !== null;
}

export class EngineInputService implements InputService {
  private readonly target: Window & typeof globalThis;
  private readonly doc: Document;
  private readonly bindings: KeyboardBindingMap;
  private readonly activeSources = new Map<ActionId, Set<string>>();
  private readonly listeners = new Set<(actions: ReadonlySet<ActionId>) => void>();
  private readonly boundControlCleanups = new Set<() => void>();
  private cachedActions: ReadonlySet<ActionId> = new Set();
  private disposed = false;

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (this.disposed || event.repeat) return;
    if (isTextInputTarget(event.target)) return;

    const action = this.bindings[event.code];
    if (!action) return;

    // Avoid duplicate Space activation when a UI button currently has focus.
    if (event.code === 'Space' && isInteractiveTarget(event.target)) {
      return;
    }

    if (PREVENT_DEFAULT_CODES.has(event.code)) {
      event.preventDefault();
    }

    this.pressAction(action, `key:${event.code}`);
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (this.disposed) return;
    const action = this.bindings[event.code];
    if (!action) return;
    this.releaseAction(action, `key:${event.code}`);
  };

  private readonly onWindowBlur = (): void => {
    this.releaseAll();
  };

  private readonly onVisibilityChange = (): void => {
    if (this.doc.hidden) {
      this.releaseAll();
    }
  };

  constructor(options: InputServiceOptions = {}) {
    this.target = options.target ?? window;
    this.doc = options.doc ?? document;
    this.bindings = options.bindings ?? DEFAULT_KEY_BINDINGS;

    this.target.addEventListener('keydown', this.onKeyDown);
    this.target.addEventListener('keyup', this.onKeyUp);
    this.target.addEventListener('blur', this.onWindowBlur);
    this.target.addEventListener('pagehide', this.onWindowBlur);
    this.doc.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  readActions(): ReadonlySet<ActionId> {
    return this.cachedActions;
  }

  subscribe(listener: (actions: ReadonlySet<ActionId>) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  pressAction(action: ActionId, sourceId = 'manual'): void {
    if (this.disposed) return;
    let sources = this.activeSources.get(action);
    if (!sources) {
      sources = new Set();
      this.activeSources.set(action, sources);
    }
    const hadAction = sources.size > 0;
    sources.add(sourceId);
    if (!hadAction) {
      this.rebuildAndNotify();
    }
  }

  releaseAction(action: ActionId, sourceId = 'manual'): void {
    const sources = this.activeSources.get(action);
    if (!sources || !sources.delete(sourceId)) return;
    if (sources.size === 0) {
      this.activeSources.delete(action);
      this.rebuildAndNotify();
    }
  }

  releaseSource(sourceId: string): void {
    let changed = false;
    for (const [action, sources] of this.activeSources) {
      if (sources.delete(sourceId) && sources.size === 0) {
        this.activeSources.delete(action);
        changed = true;
      }
    }
    if (changed) {
      this.rebuildAndNotify();
    }
  }

  releaseAll(): void {
    if (this.activeSources.size === 0) return;
    this.activeSources.clear();
    this.rebuildAndNotify();
  }

  /**
   * Binds an on-screen pointer/touch control element to an action with multi-touch
   * pointer capture and automatic cleanup on pointerup/cancel/lostpointercapture.
   */
  bindControl(element: HTMLElement, action: ActionId): () => void {
    const activePointers = new Set<number>();

    const releasePointer = (pointerId: number): void => {
      if (!activePointers.delete(pointerId)) return;
      this.releaseAction(action, `pointer:${pointerId}`);
    };

    const onPointerDown = (event: PointerEvent): void => {
      if (this.disposed) return;
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      event.preventDefault();
      activePointers.add(event.pointerId);
      try {
        element.setPointerCapture?.(event.pointerId);
      } catch {
        // Ignore if element cannot capture synthetic pointer events in tests.
      }
      this.pressAction(action, `pointer:${event.pointerId}`);
    };

    const onPointerEnd = (event: PointerEvent): void => {
      releasePointer(event.pointerId);
    };

    element.addEventListener('pointerdown', onPointerDown);
    element.addEventListener('pointerup', onPointerEnd);
    element.addEventListener('pointercancel', onPointerEnd);
    element.addEventListener('lostpointercapture', onPointerEnd);

    const cleanup = (): void => {
      element.removeEventListener('pointerdown', onPointerDown);
      element.removeEventListener('pointerup', onPointerEnd);
      element.removeEventListener('pointercancel', onPointerEnd);
      element.removeEventListener('lostpointercapture', onPointerEnd);
      for (const pointerId of activePointers) {
        this.releaseAction(action, `pointer:${pointerId}`);
      }
      activePointers.clear();
      this.boundControlCleanups.delete(cleanup);
    };

    this.boundControlCleanups.add(cleanup);
    return cleanup;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.target.removeEventListener('keydown', this.onKeyDown);
    this.target.removeEventListener('keyup', this.onKeyUp);
    this.target.removeEventListener('blur', this.onWindowBlur);
    this.target.removeEventListener('pagehide', this.onWindowBlur);
    this.doc.removeEventListener('visibilitychange', this.onVisibilityChange);

    for (const cleanup of [...this.boundControlCleanups]) {
      cleanup();
    }
    this.activeSources.clear();
    this.cachedActions = new Set();
    this.listeners.clear();
  }

  private rebuildAndNotify(): void {
    const next = new Set<ActionId>(this.activeSources.keys());
    this.cachedActions = next;
    for (const listener of this.listeners) {
      listener(next);
    }
  }
}

export function createInputService(options?: InputServiceOptions): EngineInputService {
  return new EngineInputService(options);
}
