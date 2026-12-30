import { describe, it, expect, afterEach } from 'vitest';
import { Component, System, type EventBus } from '@babylonjsmarket/ecs';
import { bootGame, pickRegistry, sceneComponents, type HeadlessGame, type SceneLike } from './bootGame';

/** Walks right while D is down, and polls Space once a frame. */
class MoverComponent extends Component {
  static componentType = 'Mover';
  position = [0, 0, 0];
}
class MoverSystem extends System {
  protected query = { required: [MoverComponent] };
  down = new Set<string>();
  jumps = 0;
  private onKey = (e: KeyboardEvent) => { if (e.type === 'keydown') this.down.add(e.code); else this.down.delete(e.code); };
  constructor(bus: EventBus) { super(bus); }
  protected onInitialize() { for (const t of ['keydown', 'keyup'] as const) window.addEventListener(t, this.onKey); }
  protected onShutdown() { for (const t of ['keydown', 'keyup'] as const) window.removeEventListener(t, this.onKey); }
  protected onUpdate(dt: number) {
    if (this.down.has('Space')) { this.jumps++; this.eventBus.emit('mover.jumped', {}); }
    for (const e of this.entities) if (this.down.has('KeyD')) (e.get(MoverComponent) as MoverComponent).position[0] += dt * 2;
  }
}
class BoomComponent extends Component { static componentType = 'Boom'; }
class BoomSystem extends System {
  protected query = { required: [BoomComponent] };
  constructor(bus: EventBus) { super(bus); }
  protected onUpdate() { throw new Error('boom'); }
}
/** Works on a page timer, and fails when closed if told to. */
class TimedComponent extends Component { static componentType = 'Timed'; }
class TimedSystem extends System {
  static failClosing = false;
  protected query = { required: [TimedComponent] };
  constructor(bus: EventBus) { super(bus); }
  protected onInitialize() { setTimeout(() => { throw new Error('boss spawn failed'); }, 1000); }
  protected onUpdate() {}
  protected onShutdown() { if (TimedSystem.failClosing) throw new Error('bad shutdown'); }
}
const registry = {
  Timed: async () => {
    await new Promise((done) => setTimeout(done, 30)); // a module that waits on a timer to load
    return { TimedComponent, TimedSystem };
  },
  Mover: async () => ({ MoverComponent, MoverSystem }),
  Boom: async () => ({ BoomComponent, BoomSystem }),
  Broken: async () => { throw new Error('bad import'); },
  Empty: async () => ({}),
};
const scene = (components: object): SceneLike => ({ entities: { Hero: { tags: ['player'], components } } } as never);

describe('bootGame', () => {
  let game: HeadlessGame | undefined;
  const boot = async (components: object, opts = {}) => (game = await bootGame(scene(components), { registry, ...opts }));
  afterEach(() => { game?.dispose(); game = undefined; });

  it('plays: keys move things, time passes, events are counted', async () => {
    const g = await boot({ Mover: {} });
    expect([g.missing, g.errors]).toEqual([[], []]);
    g.step(1);
    expect(g.entities()[0].position).toEqual([0, 0, 0]);
    g.hold('KeyD', 1.5);
    expect(g.entities()[0]).toEqual({ id: 'Hero', name: 'Hero', tags: ['player'], active: true, position: [3, 0, 0] });
    expect(g.seconds).toBe(2.5);
    g.step(1);
    expect(g.entities()[0].position).toEqual([3, 0, 0]); // the key came back up
    expect(g.events['world.update.start']).toBe(210);
  });

  it('keeps a tapped key down for one frame, so a polling System sees it once', async () => {
    const g = await boot({ Mover: {} });
    g.press('Space');
    g.step(0.5);
    expect(g.system<MoverSystem>('MoverSystem').jumps).toBe(1);
    expect(g.events['mover.jumped']).toBe(1);
  });

  it('clicks the canvas the way a browser does', async () => {
    const g = await boot({ Mover: {} });
    const seen: string[] = [];
    for (const t of ['pointermove', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      g.canvas.addEventListener(t, (e) => seen.push(`${t} ${(e as MouseEvent).clientX},${(e as MouseEvent).clientY}`));
    }
    g.click(640, 400);
    expect(seen).toEqual(['pointermove', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map((t) => `${t} 640,400`));
    expect(g.canvas.getBoundingClientRect().width).toBe(1280);
    expect(g.canvas.getBoundingClientRect().toJSON()).toEqual({});
  });

  it('lets promises finish between frames with wait', async () => {
    const g = await boot({ Mover: {} });
    let done = false;
    void Promise.resolve().then(() => { done = true; });
    await g.wait(0.1);
    expect(done).toBe(true);
    expect(g.seconds).toBe(0.1);
  });

  it('lists what is missing, and an import that throws as an error', async () => {
    const g = await boot({ Nope: {}, Empty: {}, Broken: {}, Mover: {} });
    expect(g.missing.sort()).toEqual(['Empty', 'Nope']);
    expect(g.errors).toEqual(['Could not load component "Broken": Error: bad import']);
    expect(g.warnings.join()).toContain('Nope');
  });

  it('throws what a System throws', async () => {
    const g = await boot({ Boom: {} });
    expect(() => g.step(1)).toThrow('boom');
  });

  it('collects console errors and warnings, and gives the console back', async () => {
    const { error, warn } = console;
    const g = await boot({ Mover: {} });
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    console.error('bad', { a: 1 }, new Error('x'));
    console.warn('odd', undefined, loop);
    expect(g.errors).toEqual(['bad {"a":1} Error: x']);
    expect(g.warnings).toEqual(['odd undefined [object Object]']);
    g.dispose();
    game = undefined;
    expect([console.error, console.warn]).toEqual([error, warn]);
    expect(document.querySelector('canvas')).toBeNull();
  });

  it('puts everything back when the scene cannot load', async () => {
    const { error } = console;
    const bad = { Bad: async () => ({ BadComponent: class { constructor() { throw new Error('no data'); } } }) };
    await expect(bootGame(scene({ Bad: {} }), { registry: bad as never })).rejects.toThrow('no data');
    expect(console.error).toBe(error);
    expect(document.querySelector('canvas')).toBeNull();
  });

  it('runs timers on game time when asked, from boot on', async () => {
    const real = setTimeout;
    const g = await boot({ Timed: {} }, { gameTimers: true });
    g.step(0.5);
    expect(g.errors).toEqual([]);
    g.step(0.6);
    expect(g.errors).toEqual(['Error: boss spawn failed']);
    g.dispose();
    expect(setTimeout).toBe(real);
  });

  it('gives everything back when a System fails to close, and passes the error on', async () => {
    const { error, warn } = console;
    const real = [setTimeout, fetch];
    const g = await boot({ Timed: {} }, { gameTimers: true });
    game = undefined;
    TimedSystem.failClosing = true;
    try {
      expect(() => g.dispose()).toThrow('bad shutdown');
    } finally {
      TimedSystem.failClosing = false;
    }
    expect([console.error, console.warn, setTimeout, fetch]).toEqual([error, warn, ...real]);
    expect(document.querySelector('canvas')).toBeNull();
  });

  it('says why a scene did not load, even if it cannot be closed either', async () => {
    const { error } = console;
    class BadComponent { constructor() { throw new Error('no data'); } }
    class BadSystem extends System {
      protected query = { required: [] };
      constructor(bus: EventBus) { super(bus); }
      protected onUpdate() {}
      protected onShutdown() { throw new Error('bad shutdown'); }
    }
    await expect(bootGame(scene({ Bad: {} }), { registry: { Bad: async () => ({ BadComponent, BadSystem }) } as never })).rejects.toThrow('no data');
    expect(console.error).toBe(error);
  });

  it('lists what is still being fetched', async () => {
    const before = globalThis.fetch;
    let answer = (_: Response) => {};
    globalThis.fetch = (() => new Promise((done) => { answer = done; })) as never;
    try {
      const g = await boot({ Mover: {} });
      const got = fetch('https://example.com/scores');
      expect(g.loading).toEqual(['https://example.com/scores']);
      answer(new Response('ok'));
      await got;
      expect(g.loading).toEqual([]);
      g.dispose();
      game = undefined;
    } finally {
      globalThis.fetch = before;
    }
  });

  it('names what is running when asked for a System that is not', async () => {
    const g = await boot({ Mover: {} });
    expect(() => g.system('ScoreSystem')).toThrow('No ScoreSystem is running. Running: MoverSystem');
    g.dispose();
    game = await bootGame({ name: 'empty' }, { registry });
    expect(() => game!.system('ScoreSystem')).toThrow('Running: none');
  });

  it('refuses a key code no keyboard has', async () => {
    const g = await boot({ Mover: {} });
    expect(() => g.press('D')).toThrow('"D" is not a key code');
  });

  it('projects a world point through the scene camera', async () => {
    const g = await boot({ Mover: {} });
    expect(g.project(0, 0, 5)).toBeNull();
    g.renderer.createPerspectiveCamera('cam', { fov: 1 } as never);
    expect(g.project(0, 0, 5)).toEqual({ x: 640, y: 360 });
  });

  it('finds the project registry by itself, or says how to pass one', async () => {
    // This package has no /src/registry.ts, so the lookup comes back empty.
    await expect(bootGame(scene({ Mover: {} }))).rejects.toThrow('bootGame(scene, { registry: REGISTRY })');
    await expect(pickRegistry(undefined, () => { throw new TypeError('glob is not a function'); })).rejects.toThrow('REGISTRY');
    expect(await pickRegistry(undefined, () => ({ '/src/registry.ts': async () => ({ REGISTRY: registry }) }))).toBe(registry);
  });
});

describe('sceneComponents', () => {
  it('names each component once, sorted', () => {
    expect(sceneComponents({ entities: { a: { components: { B: {}, A: {} } }, b: { components: { A: {} } }, c: {} } })).toEqual(['A', 'B']);
    expect(sceneComponents({})).toEqual([]);
  });
});
