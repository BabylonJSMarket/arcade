/**
 * bootGame — run a whole scene in Node, the way the game runs it.
 *
 * It loads the scene through a real `ArcadeGame` with the project's own
 * registry, on `MockRendererAdapter`. No browser, no GPU: you drive it with
 * keys, clicks and time, and read the world back. `arcade play` runs on this.
 *
 * ```ts
 * const game = await bootGame(SCENES[DEFAULT_SCENE]);
 * game.hold('KeyD', 1.5);
 * expect(game.errors).toEqual([]);
 * game.dispose();
 * ```
 *
 * What is not here: the engine. Nothing is drawn, no physics body falls, and
 * adapter plugins (`adapter/register.ts`) are not installed.
 */
import path from 'node:path';
import { MockRendererAdapter } from '@babylonjsmarket/ecs';
import type { EventBus, System, World } from '@babylonjsmarket/ecs';
import { ArcadeGame, type LazyComponentResolver } from '../ArcadeGame.js';
import { startGameClock } from './clock.js';
import { ensureDom, servePublic, stubBrowser } from './dom.js';
import { countEvents, listEntities, type EntityReport } from './inspect.js';
import { keyInfo } from './keys.js';

/** A scene as data: what `src/scenes/*.ts` exports, or a parsed scene JSON. */
export interface SceneLike {
  name?: string;
  entities?: Record<string, { components?: Record<string, unknown> }>;
}

export interface BootOptions {
  /** Name → import, i.e. `REGISTRY` from `src/registry.ts`, which is the default. */
  registry?: Registry;
  /** Canvas size in CSS pixels. Default 1280 × 720. */
  width?: number;
  height?: number;
  /** Folder that answers `fetch('/…')`. Default `public` in the current folder. */
  publicDir?: string;
  /**
   * Run setTimeout, setInterval, requestAnimationFrame, performance.now and
   * Date.now on game time, so `step(2)` fires a one-second timer. `arcade play`
   * does. Off by default: they only move while the game steps, so a test that
   * awaits its own setTimeout would wait forever.
   */
  gameTimers?: boolean;
  /** How a logged value becomes text in `errors` and `warnings`. */
  describe?: (value: unknown) => string;
}

export interface HeadlessGame {
  game: ArcadeGame;
  world: World;
  eventBus: EventBus;
  renderer: MockRendererAdapter;
  canvas: HTMLCanvasElement;
  /** Components the scene names that the project does not have. */
  missing: string[];
  /** Everything sent to console.error and console.warn since boot. */
  errors: string[];
  warnings: string[];
  /** How many times each event was sent, by name. */
  events: Record<string, number>;
  /** Game time run so far. */
  readonly seconds: number;
  /** Addresses being fetched from the network right now. */
  readonly loading: string[];
  /** Run `seconds` of game time, one `dt` at a time (1/60 by default). */
  step(seconds: number, dt?: number): void;
  /** The same, but promises and fetches get to finish between frames. */
  wait(seconds: number, dt?: number): Promise<void>;
  keyDown(code: string): void;
  keyUp(code: string): void;
  /** Hold a key for `seconds` of game time, then let go. */
  hold(code: string, seconds: number): void;
  /** Tap a key. It is down for one frame, so a System that polls keys sees it. */
  press(code: string): void;
  pointerDown(x: number, y: number): void;
  pointerUp(x: number, y: number): void;
  /** Click the canvas at CSS pixel (x, y). Down for one frame. */
  click(x: number, y: number): void;
  /** Where a world point lands on the canvas, or null if it is not in view. */
  project(x: number, y: number, z: number): { x: number; y: number } | null;
  /** A running System by class name, e.g. 'ScoreSystem'. */
  system<T extends System = System>(name: string): T;
  /** Every entity: id, name, tags, active, position. */
  entities(): EntityReport[];
  /** Stop the game and put the page and the console back. Always call it. */
  dispose(): void;
}

const FRAME = 1 / 60;
// Taken now, so a test's fake timers cannot stall a boot.
const later = globalThis.setTimeout;
const breathe = () => new Promise<void>((done) => later(done, 0));

type Registry = Record<string, LazyComponentResolver>;
type Found = Record<string, () => Promise<unknown>>;

/**
 * The project's own registry. Vite (so vitest and `arcade play`) rewrites this
 * glob into an import of `/src/registry.ts`; plain Node cannot run it.
 */
const findRegistry = (): Found =>
  (import.meta as unknown as { glob(p: string): Found }).glob('/src/registry.ts');

/** The registry a scene's names resolve through: the one passed in, or the project's. */
export async function pickRegistry(given?: Registry, find: () => Found = findRegistry): Promise<Registry> {
  if (given) return given;
  let load: Found[string] | undefined;
  try {
    [load] = Object.values(find());
  } catch {
    load = undefined; // not running under Vite
  }
  if (!load) throw new Error('bootGame found no src/registry.ts. Pass one: bootGame(scene, { registry: REGISTRY })');
  return ((await load()) as { REGISTRY: Registry }).REGISTRY;
}

/** Every component name a scene uses. */
export function sceneComponents(scene: SceneLike): string[] {
  const names = new Set<string>();
  for (const e of Object.values(scene.entities ?? {})) for (const c of Object.keys(e?.components ?? {})) names.add(c);
  return [...names].sort();
}

const plain = (v: unknown): string => (typeof v === 'object' && v !== null && !('message' in v) ? JSON.stringify(v) ?? '' : String(v));

export async function bootGame(scene: SceneLike, opts: BootOptions = {}): Promise<HeadlessGame> {
  const width = opts.width ?? 1280;
  const height = opts.height ?? 720;
  const describe = opts.describe ?? plain;
  const text = (args: unknown[]): string => {
    try {
      return args.map(describe).join(' ');
    } catch {
      return args.map(String).join(' '); // a value that points at itself
    }
  };

  await ensureDom();
  const registry = await pickRegistry(opts.registry);
  stubBrowser(width, height);
  const loading = new Set<{ url: string }>();
  const stopServing = servePublic(opts.publicDir ?? path.resolve('public'), loading);

  const errors: string[] = [];
  const warnings: string[] = [];
  const events: Record<string, number> = {};
  const realError = console.error;
  const realWarn = console.warn;
  console.error = (...a: unknown[]) => { errors.push(text(a)); };
  console.warn = (...a: unknown[]) => { warnings.push(text(a)); };
  const clock = opts.gameTimers ? startGameClock((e) => { errors.push(text([e])); }) : undefined;

  const canvas = document.createElement('canvas');
  canvas.id = 'renderCanvas';
  canvas.width = width;
  canvas.height = height;
  canvas.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: width, bottom: height, width, height, x: 0, y: 0, toJSON: () => ({}) });
  Object.defineProperty(canvas, 'clientWidth', { value: width });
  Object.defineProperty(canvas, 'clientHeight', { value: height });
  document.body.appendChild(canvas);

  const renderer = new MockRendererAdapter();
  renderer.renderWidth = width;
  renderer.renderHeight = height;

  const missing: string[] = [];
  const resolvers: Record<string, LazyComponentResolver> = {};
  for (const name of sceneComponents(scene)) {
    const load = registry[name];
    if (!load) {
      missing.push(name);
      continue;
    }
    resolvers[name] = async () => {
      try {
        const mod = await load();
        if (!mod[`${name}Component`]) missing.push(name);
        return mod;
      } catch (e) {
        errors.push(`Could not load component "${name}": ${text([e])}`);
        return {};
      }
    };
  }

  const game = new ArcadeGame(renderer, { componentRegistry: resolvers });
  countEvents(game.eventBus, events);

  const dispose = () => {
    try {
      game.world.shutdown(); // a System's onShutdown may throw
    } finally {
      clock?.restore();
      canvas.remove();
      document.body.innerHTML = '';
      stopServing();
      console.error = realError;
      console.warn = realWarn;
    }
  };

  // There are no frames yet to move the clock, and loading may wait on a timer.
  let booting = true;
  const tick = () => {
    if (!booting) return;
    clock!.advance(10);
    later(tick, 10);
  };
  if (clock) later(tick, 10);

  try {
    await game.init(canvas);
    await game.loadScene({ ...scene, name: scene.name ?? 'scene', entities: scene.entities ?? {} });
    await breathe(); // meshes and models arrive a moment after their entity
  } catch (e) {
    try {
      dispose();
    } catch {
      /* half a game may not close cleanly; why it did not load matters more */
    }
    throw e;
  } finally {
    booting = false;
  }

  const keyEvent = (type: 'keydown' | 'keyup', code: string) => {
    const k = keyInfo(code);
    if (!k) throw new Error(`"${code}" is not a key code. Use browser names: KeyD, ArrowLeft, Space, Digit1.`);
    // A real key press starts at the focused element and bubbles up to window.
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent(type, { code, key: k.key, keyCode: k.keyCode, bubbles: true, cancelable: true }),
    );
  };
  const pointer = (type: string, x: number, y: number, buttons: number) => {
    const e = new MouseEvent(type, { clientX: x, clientY: y, button: 0, buttons, bubbles: true, cancelable: true });
    Object.defineProperties(e, {
      pointerId: { value: 1 }, pointerType: { value: 'mouse' }, isPrimary: { value: true },
      offsetX: { value: x }, offsetY: { value: y },
    });
    canvas.dispatchEvent(e);
  };

  let seconds = 0;
  const frame = (dt: number) => {
    clock?.advance(dt * 1000);
    game.world.update(dt);
    seconds += dt;
  };

  const self: HeadlessGame = {
    game, world: game.world, eventBus: game.eventBus, renderer, canvas,
    missing, errors, warnings, events,
    get seconds() {
      return Math.round(seconds * 1000) / 1000;
    },
    get loading() {
      return [...loading].map((r) => r.url);
    },
    step(s, dt = FRAME) {
      for (let n = Math.round(s / dt); n > 0; n--) frame(dt);
    },
    async wait(s, dt = FRAME) {
      for (let n = Math.round(s / dt); n > 0; n--) {
        frame(dt);
        await breathe();
      }
    },
    keyDown: (code) => keyEvent('keydown', code),
    keyUp: (code) => keyEvent('keyup', code),
    hold(code, s) {
      self.keyDown(code);
      self.step(s);
      self.keyUp(code);
    },
    press(code) {
      self.hold(code, FRAME);
    },
    // The order a browser sends them in.
    pointerDown(x, y) {
      for (const type of ['pointermove', 'mousemove']) pointer(type, x, y, 0);
      for (const type of ['pointerdown', 'mousedown']) pointer(type, x, y, 1);
    },
    pointerUp(x, y) {
      for (const type of ['pointerup', 'mouseup', 'click']) pointer(type, x, y, 0);
    },
    click(x, y) {
      self.pointerDown(x, y);
      self.step(FRAME);
      self.pointerUp(x, y);
    },
    project(x, y, z) {
      const out = { x: 0, y: 0 };
      return renderer.worldToScreen(x, y, z, out) ? { x: out.x, y: out.y } : null;
    },
    system<T extends System = System>(name: string): T {
      const all = game.world.getSystems();
      const found = all.find((s) => s.constructor.name === name);
      if (!found) throw new Error(`No ${name} is running. Running: ${all.map((s) => s.constructor.name).join(', ') || 'none'}`);
      return found as T;
    },
    entities: () => listEntities(game.world, renderer),
    dispose,
  };
  return self;
}
