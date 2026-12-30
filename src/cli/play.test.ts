// @vitest-environment node
/**
 * `arcade play` against a small real project: its own TypeScript, its own Vite
 * config, loaded through Vite, with this package's built dist as its arcade.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import http from 'node:http';
import { asText, collapse, errorLine, runPlay, type PlayReport } from './play';
import { entryFile, findScene, importFrom, missingFiles, openForChrome, packageDir, quietLogger, solidForThePage, toSourceLines } from './project';
import * as chrome from './chrome';

const PACKAGE = path.resolve(__dirname, '../..');
const packages = (...names: string[]) => names.map((n) => [n, fs.realpathSync(packageDir(PACKAGE, n)!)] as const);

const FILES: Record<string, string> = {
  'package.json': '{ "name": "tiny", "type": "module" }',
  'vite.config.js': "export default { resolve: { dedupe: ['@babylonjsmarket/ecs'] }, optimizeDeps: { include: ['no-such-package'] } }",
  'index.html': '<script type="module" src="/src/main.ts"></script>',
  'public/level.json': '{ "name": "level", "entities": { "A": { "components": { "Walker": {} } } } }',
  'public/games/maze/scene.json': '{ "entities": { "M": { "components": { "Walker": {} } } } }',
  'public/typo.json': '{ "name": "l", "entites": { "A": {} } }',
  'public/empty.json': '{ "entities": {} }',
  // Installed for real, not linked, and importing its own files as our packages do.
  'node_modules/@babylonjsmarket/parts/package.json': '{ "name": "@babylonjsmarket/parts", "type": "module", "exports": "./index.js" }',
  'node_modules/@babylonjsmarket/parts/index.js': "export * from './names'",
  'node_modules/@babylonjsmarket/parts/names.js': "export const PLAYER = 'player'",
  'src/registry.ts': `
    const modules = import.meta.glob(['./components/*/*.ts']) as Record<string, () => Promise<Record<string, unknown>>>
    export const REGISTRY = Object.fromEntries(Object.entries(modules).map(([p, load]) => [p.split('/')[2], load]))`,
  'src/scenes/index.ts': `
    import { PLAYER } from '@babylonjsmarket/parts'
    const one = (name: string, components: object) => ({ name, entities: { Hero: { tags: [PLAYER], components } } })
    export const SCENES = {
      walk: one('walk', { Walker: {} }),
      gap: one('gap', { Walker: {}, Nope: {} }),
      boom: one('boom', { Boom: { how: 'throw' } }),
      event: one('event', { Boom: { how: 'event' } }),
      reject: one('reject', { Boom: { how: 'reject' } }),
      noisy: one('noisy', { Boom: { how: 'noise' } }),
      build: one('build', { Boom: { how: 'build' } }),
      hud: one('hud', { Hud: {} }),
      typo: one('typo', { Typo: {} }),
      timer: one('timer', { Slow: { how: 'timer' } }),
      late: one('late', { Slow: { how: 'late' } }),
      import: one('import', { Slow: { how: 'import' } }),
      net: one('net', { Slow: { how: 'net' } }),
      close: one('close', { Walker: {}, Slow: { how: 'close' } }),
    }
    export const DEFAULT_SCENE = 'walk'`,
  'src/components/Walker/Walker.ts': `
    import { Component, System, type EventBus } from '@babylonjsmarket/ecs'
    export class WalkerComponent extends Component { static componentType = 'Walker'; position = [0, 0, 0] }
    export class WalkerSystem extends System {
      protected query = { required: [WalkerComponent] }
      private right = false
      constructor(eventBus: EventBus) { super(eventBus) }
      protected onInitialize() {
        window.addEventListener('keydown', (e) => { if (e.code === 'KeyD') this.right = true })
        window.addEventListener('keyup', (e) => { if (e.code === 'KeyD') this.right = false })
        document.getElementById('renderCanvas')!.addEventListener('pointerdown', (e) =>
          this.eventBus.emit('walker.clicked', { x: e.clientX, y: e.clientY }))
        void fetch('/level.json').then((r) => r.json()).then((l) => this.eventBus.emit('walker.fetched.' + l.name))
      }
      protected onUpdate(dt: number) {
        for (const e of this.entities) if (this.right) e.get(WalkerComponent)!.position[0] += 2 * dt
      }
    }`,
  'src/components/Boom/Boom.ts': `
    import { Component, System, type EventBus } from '@babylonjsmarket/ecs'
    export class BoomComponent extends Component {
      static componentType = 'Boom'
      how: string
      constructor(d: { how: string }) { super(); this.how = d.how; if (d.how === 'build') throw new Error('bad data') }
    }
    export class BoomSystem extends System {
      protected query = { required: [BoomComponent] }
      constructor(eventBus: EventBus) { super(eventBus) }
      protected onInitialize() { this.eventBus.on('go', () => { throw new Error('in a listener') }) }
      protected onUpdate() {
        for (const e of this.entities) {
          const { how } = e.get(BoomComponent)!
          if (how === 'throw') throw new TypeError('boom')
          if (how === 'event') this.eventBus.emit('go')
          if (how === 'reject') { e.get(BoomComponent)!.how = ''; void Promise.reject(new Error('nobody caught me')) }
          if (how === 'noise') { console.log('printed'); process.stdout.write('written'); console.warn('hm', { a: 1 }, 2) }
        }
      }
    }`,
  // Work that is not done when the frame is.
  'src/components/Slow/Slow.ts': `
    import { Component, System, type EventBus } from '@babylonjsmarket/ecs'
    export class SlowComponent extends Component {
      static componentType = 'Slow'
      how: string
      constructor(d: { how: string }) { super(); this.how = d.how }
    }
    export class SlowSystem extends System {
      protected query = { required: [SlowComponent] }
      private how = ''
      constructor(eventBus: EventBus) { super(eventBus) }
      protected onEntityAdded(e: any) {
        this.how = e.get(SlowComponent)!.how
        if (this.how === 'timer') setTimeout(() => { throw new Error('boss spawn failed') }, 1000)
        if (this.how === 'late') void new Promise((_, no) => window.setTimeout(() => no(new Error('gave up')), 1900))
        if (this.how === 'import') void import('./Level').then((m) => m.start())
        if (this.how === 'net') void fetch((globalThis as any).SLOW_URL).then(() => { throw new Error('bad answer') })
      }
      protected onShutdown() {
        if (this.how !== 'close') return
        console.error('closing')
        void Promise.reject(new Error('nobody waits'))
        throw new Error('bad shutdown')
      }
      protected onUpdate() {}
    }`,
  'src/components/Slow/Level.ts': "export const start = () => { throw new Error('bad level') }",
  // Solid's server build throws here; the page build draws.
  'src/components/Hud/Hud.ts': `
    import { Component } from '@babylonjsmarket/ecs'
    import { createSignal } from 'solid-js'
    import { template, render } from 'solid-js/web'
    export class HudComponent extends Component { static componentType = 'Hud' }
    const [n] = createSignal(1)
    render(() => template('<p>hud</p>')(), document.body)
    if (!document.body.textContent!.includes('hud') || n() !== 1) throw new Error('no hud')`,
  'src/components/Typo/Typo.ts': 'export class TypoComponent { oops oops }',
};

let dir: string, root: string;
const say = vi.fn();

async function play(...args: string[]) {
  const printed: string[] = [];
  const code = await runPlay(args, { cwd: root, out: (t) => printed.push(t), say });
  const text = printed.join('');
  const report = () => { expect(printed).toHaveLength(1); return JSON.parse(text) as PlayReport; };
  return { code, text, report };
}
const project = (name: string, files: Record<string, string>, deps: readonly (readonly [string, string])[]) => {
  const at = path.join(dir, name);
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(at, file)), { recursive: true });
    fs.writeFileSync(path.join(at, file), text);
  }
  for (const [dep, target] of deps) {
    const link = path.join(at, 'node_modules', dep);
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(target, link, 'dir');
  }
  return at;
};

beforeAll(async () => {
  if (!fs.existsSync(path.join(PACKAGE, 'dist/testing/index.js'))) {
    await promisify(execFile)('npm', ['run', 'build'], { cwd: PACKAGE });
  }
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arcade-play-test-')));
  root = project('tiny', FILES, [
    ...packages('vite', 'jsdom', 'solid-js', '@babylonjsmarket/ecs'), ['@babylonjsmarket/arcade', PACKAGE],
  ]);
}, 120_000);
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
afterEach(() => { say.mockClear(); vi.restoreAllMocks(); });

describe('arcade play', () => {
  it('plays the default scene: keys and clicks reach the game', async () => {
    const { code, report } = await play('--json', '--do', 'wait 1; hold KeyD 1.5; press Space; click 640 400; wait 0.5');
    const r = report();
    expect(r).toMatchObject({ ok: true, scene: 'walk', missing: [], errors: [], warnings: [] });
    expect(r.entities).toEqual([{ id: 'Hero', name: 'Hero', tags: ['player'], active: true, position: [3, 0, 0] }]);
    expect(r.events['walker.clicked']).toBe(1);
    expect(r.events).not.toHaveProperty(['world.shutdown']); // closing is not part of the play
    expect(r.events['walker.fetched.level']).toBe(1); // fetch('/level.json') came from public/
    expect(r.seconds).toBeCloseTo(3.05, 2);
    expect(code).toBe(0);
    expect(Object.keys(r)).toEqual(['ok', 'scene', 'seconds', 'missing', 'errors', 'warnings', 'events', 'entities']);
  }, 30_000);

  it('reports a component the project does not have, exit 1', async () => {
    const { code, report } = await play('gap', '--json');
    expect(report()).toMatchObject({ ok: false, scene: 'gap', missing: ['Nope'], errors: [] });
    expect(code).toBe(1);
  }, 30_000);

  it.each([
    ['boom', /^TypeError: boom \(BoomSystem\.onUpdate, src\/components\/Boom\/Boom\.ts:\d+:\d+\) — stopped after 0 s$/],
    ['event', /^Error in event listener for 'go': Error: in a listener \(.*src\/components\/Boom\/Boom\.ts:\d+:\d+\) \(121 times\)$/],
    ['reject', /^Error: nobody caught me \(/],
    ['build', /^Error: bad data \(.*Boom\.ts.*— the scene did not load$/],
    ['typo', /^Could not load component "Typo": /],
  ])('reports an error in a component: %s', async (scene, line) => {
    const { code, report } = await play(scene, '--json');
    const r = report();
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatch(line);
    expect(r.ok).toBe(false);
    expect(code).toBe(1);
  }, 30_000);

  it.each([
    ['timer', /^Error: boss spawn failed \(.*src\/components\/Slow\/Slow\.ts:14:\d+\)$/],
    ['late', /^Error: gave up \(.*Slow\.ts:15:\d+\)$/],
    ['import', /^Error: bad level \(.*Level\.ts:1:\d+\)$/],
  ])('reports an error that comes later: %s', async (scene, line) => {
    const { code, report } = await play(scene, '--json');
    expect(report().errors).toEqual([expect.stringMatching(line)]);
    expect(code).toBe(1);
  }, 30_000);

  it('waits for a slow fetch, and warns about one that never ends', async () => {
    const waiting: http.ServerResponse[] = [];
    const slow = http.createServer((req, res) => {
      if (req.url === '/never') waiting.push(res);
      else setTimeout(() => res.end('ok'), 700);
    });
    await new Promise<void>((done) => slow.listen(0, '127.0.0.1', done));
    const at = `http://127.0.0.1:${(slow.address() as { port: number }).port}`;
    const g = globalThis as { SLOW_URL?: string };
    try {
      g.SLOW_URL = `${at}/slow`;
      expect((await play('net', '--json')).report().errors).toEqual([expect.stringMatching(/^Error: bad answer /)]);
      g.SLOW_URL = `${at}/never`;
      let report = {} as PlayReport;
      await runPlay(['net', '--json'], { cwd: root, out: (t) => { report = JSON.parse(t); }, say, loadTimeout: 300 });
      expect(report).toMatchObject({ ok: true, warnings: [`Still loading when the play ended, so not checked: ${at}/never`] });
    } finally {
      delete g.SLOW_URL;
      const unhandled = () => {};
      process.once('unhandledRejection', unhandled); // the fetch we cut off
      slow.closeAllConnections();
      await new Promise((done) => slow.close(done));
      await new Promise((done) => setTimeout(done, 50));
      process.off('unhandledRejection', unhandled);
    }
  }, 30_000);

  it('keeps the report when a System fails to close', async () => {
    const { code, report } = await play('close', '--json', '--do', 'hold KeyD 1');
    const r = report();
    expect(r.errors).toEqual([
      'closing',
      expect.stringMatching(/^Error: bad shutdown \(SlowSystem\.onShutdown, src\/components\/Slow\/Slow\.ts:23:\d+\) — while closing the game$/),
      expect.stringMatching(/^Error: nobody waits /),
    ]);
    expect(r.entities[0]).toMatchObject({ id: 'Hero', position: [2, 0, 0] });
    expect(r.events['world.update.start']).toBeGreaterThan(50);
    expect(r.seconds).toBeCloseTo(1.017, 2);
    expect(code).toBe(1);
  }, 30_000);

  it('warns that a scene with no entities tests nothing', async () => {
    expect((await play('public/empty.json', '--json')).report()).toMatchObject({ ok: true, warnings: [expect.stringContaining('no entities')] });
  }, 30_000);

  it('keeps what the game prints off stdout', async () => {
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const real = process.stdout.write;
    const { report } = await play('noisy', '--json', '--do', 'wait 0.05');
    expect(report()).toMatchObject({ ok: true, warnings: ['hm {"a":1} 2 (4 times)'] });
    expect(err.mock.calls.flat().join('')).toContain('written');
    expect(process.stdout.write).toBe(real);
  }, 30_000);

  it('runs a HUD drawn with Solid', async () => {
    expect((await play('hud', '--json', '--do', 'wait 0')).report().errors).toEqual([]);
  }, 30_000);

  it('takes steps from a script file, a scene from a path or public/games, and writes for people', async () => {
    fs.writeFileSync(path.join(root, 'steps.json'), '[{ "hold": "KeyD", "seconds": 1 }]');
    const byPath = await play('public/level.json', '--script', 'steps.json');
    expect(byPath.code).toBe(0);
    expect(byPath.text).toContain('OK  scene "public/level.json"');
    expect(byPath.text).toMatch(/A {2}2, 0, 0/);
    expect((await play('maze', '--json')).report().entities[0].id).toBe('M');
  }, 30_000);

  it.each([
    [['--jump'], 'No option --jump'],
    [['--do'], '--do needs one value'],
    [['--do', 'press D'], '"D" is not a key code'],
    [['--do', 'wait 1', '--script', 'x'], 'not both'],
    [['--script', 'none.json'], 'No script file'],
    [['walk', 'KeyD'], 'one scene at a time'],
    [['nowhere'], 'No scene "nowhere". Scenes here: walk, gap'],
    [['vite.config.js'], 'is not a scene JSON'],
    [['package.json'], 'package.json is not a scene: it needs "entities"'],
    [['public/typo.json'], 'is not a scene: it needs "entities"'],
  ])('exits 2 for wrong use: %j', async (args, why) => {
    const { code, text } = await play(...args);
    expect(code).toBe(2);
    expect(text).toBe('');
    expect(say.mock.calls.flat().join()).toContain(why);
    const json = await play(...args, '--json');
    expect(json.code).toBe(2);
    expect(json.report()).toMatchObject({ ok: false, errors: [expect.stringContaining(why)] });
  }, 30_000);

  it('prints help', async () => {
    const { code, text } = await play('--help');
    expect(code).toBe(0);
    expect(text).toContain('Usage: arcade play');
  });

  it('says what is wrong outside a project, and before npm install', async () => {
    const run = (cwd: string) => runPlay(['--json'], { cwd, out: (t) => say(JSON.parse(t).errors[0]), say });
    expect(await run(dir)).toBe(2);
    expect(say).toHaveBeenLastCalledWith(expect.stringContaining('Run this inside a project'));
    // The page is already up in this process, so Vite is the first thing found missing.
    const bare = project('bare', FILES, []);
    expect(await run(bare)).toBe(1);
    expect(say).toHaveBeenLastCalledWith(expect.stringContaining('vite is not installed'));
  });

  it('exits 1 with a clear message when there is no Chrome', async () => {
    vi.stubEnv('CHROME_PATH', '/no/such/chrome');
    const { code, report } = await play('--shot', 'a.png', '--json');
    vi.unstubAllEnvs();
    expect(code).toBe(1);
    expect(report().errors).toEqual([chrome.NO_CHROME]);
  });

  it.each([[undefined, ''], ['gap', '?scene=/__arcade_play/scene.json']])(
    '--shot plays %s in Chrome on the dev server, and closes the server', async (scene, query) => {
      let url = '';
      vi.spyOn(chrome, 'findChrome').mockReturnValue('/chrome');
      const run = vi.spyOn(chrome, 'playInChrome').mockImplementation(async (r) => {
        url = r.url;
        expect(await (await fetch(new URL('/', r.url))).text()).toContain('/src/main.ts');
        if (query) expect((await (await fetch(new URL('/__arcade_play/scene.json', r.url))).json()).name).toBe('gap');
        return { missing: [], errors: ['x', 'x'], warnings: [], events: {}, entities: [], otherScene: false };
      });
      const { code, report } = await play(...(scene ? [scene] : []), '--json', '--shot', 'out/a.png', '--do', 'wait 1; hold KeyD 0.5; press Space');
      expect(report()).toMatchObject({ ok: false, seconds: 1.5, errors: ['x (2 times)'], shot: path.join(root, 'out/a.png') });
      expect(code).toBe(1);
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\//);
      expect(url.endsWith(`/${query}`)).toBe(true);
      expect(run.mock.calls[0][0].components).toEqual(scene ? ['Walker', 'Nope'] : ['Walker']);
      await expect(fetch(url)).rejects.toThrow();
    }, 30_000);

  it('--shot fails when main.ts played another scene than the one asked for', async () => {
    vi.spyOn(chrome, 'findChrome').mockReturnValue('/chrome');
    vi.spyOn(chrome, 'playInChrome').mockImplementation(async (r) => {
      if (r.url.includes('?scene=')) {
        const served = await (await fetch(new URL('/__arcade_play/scene.json', r.url))).json();
        expect(served[chrome.SCENE_MARK]).toBe(true);
      }
      return { missing: ['Nope'], errors: [], warnings: [], events: {}, entities: [], otherScene: true };
    });
    const { code, report } = await play('gap', '--json', '--shot', 'out/a.png', '--do', 'wait 0');
    expect(report()).toMatchObject({ ok: false, missing: [], errors: [expect.stringContaining('src/main.ts did not load "gap"')] });
    expect(code).toBe(1);
    // The default scene is main.ts's own to load, so there is no mark to look for.
    expect((await play('--json', '--shot', 'out/a.png', '--do', 'wait 0')).report().errors).toEqual([]);
  }, 30_000);

  it('writes to the real stdout and stderr by default', async () => {
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    expect(await runPlay(['--help'])).toBe(0);
    expect(await runPlay(['--nope'])).toBe(2);
    expect(out).toHaveBeenCalledTimes(1);
    expect(err.mock.calls.flat().join('')).toContain('No option --nope');
  });
});

describe('the report', () => {
  const report: PlayReport = {
    ok: false, scene: 's', seconds: 1, missing: ['Nope'], errors: ['bad'], warnings: ['hm'], events: { a: 1, b: 2 }, shot: '/a.png',
    entities: [{ id: 'x', name: 'X', tags: ['t', 'u'], active: false, position: null }],
  };
  it('reads well as text', () => {
    expect(asText(report)).toBe(`FAILED  scene "s", 1 s played

Missing components (1)
  Nope  (npx arcade core, or bjs download Nope)

Errors (1)
  bad

Warnings (1)
  hm

Events (2)
  b  2
  a  1

Entities (1)
  X  [t, u]  (off)

Picture: /a.png
`);
  });

  it('folds repeats', () => {
    expect(collapse(['a', 'b', 'a'])).toEqual(['a (2 times)', 'b']);
  });

  it('puts an error on one line with the first place in the project', () => {
    const e = new RangeError('far');
    e.stack = 'RangeError: far\n    at x (/other/y.js:1:1)\n    at async Foo.bar (/p/src/a.ts?t=1:3:4)';
    expect(errorLine(e, '/p')).toBe('RangeError: far (Foo.bar, src/a.ts:3:4)');
    e.stack = 'RangeError: far\n    at /p/src/a.ts:3:4';
    expect(errorLine(e, '/p')).toBe('RangeError: far (src/a.ts:3:4)');
    expect(errorLine(e, '/q', () => { throw new Error('no map'); })).toBe('RangeError: far');
    expect(errorLine('text', '/p')).toBe('text');
    expect(errorLine({ a: 1 }, '/p')).toBe('{"a":1}');
    expect(errorLine(null, '/p')).toBe('null');
  });
});

describe('loading from the project', () => {
  it('finds the file an import means', () => {
    const at = (pkg: object) => path.relative('/p', entryFile(fakePackage(pkg)).replace(dir, '/p')).split('/').slice(1).join('/');
    expect(at({ exports: { '.': { import: { types: 'x', default: './a.js' } } } })).toBe('a.js');
    expect(at({ exports: './b.js' })).toBe('b.js');
    expect(at({ main: 'c.js' })).toBe('c.js');
    expect(at({})).toBe('index.js');
  });
  const fakePackage = (pkg: object) => {
    const p = fs.mkdtempSync(path.join(dir, 'pkg'));
    fs.writeFileSync(path.join(p, 'package.json'), JSON.stringify(pkg));
    return p;
  };

  it('asks for npm install when a package is not there', async () => {
    await expect(importFrom(root, 'no-such-package-here')).rejects.toThrow('Run `npm install`');
  });

  it('leaves solid-js alone when the project has none', () => {
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'no-solid-'));
    expect(solidForThePage(bare).resolveId('solid-js')).toBeNull();
    fs.rmSync(bare, { recursive: true });
    expect(solidForThePage(root).resolveId('solid-js/store')).toMatch(/store\/dist\/dev\.js$/);
    expect(solidForThePage(root).resolveId('other')).toBeNull();
  });

  it("turns Chrome's line numbers back into the TypeScript file's", async () => {
    const server = await openForChrome(root, say);
    try {
      const file = 'src/components/Boom/Boom.ts';
      const served = (await server.transformRequest(`/${file}`)) as { code: string };
      const lineOf = (code: string) => code.split('\n').findIndex((l) => l.includes("TypeError")) + 1;
      const [there, here] = [lineOf(served.code), lineOf(FILES[file])];
      expect(there).not.toBe(here);
      const column = served.code.split('\n')[there - 1].indexOf('new TypeError') + 1;
      expect(await toSourceLines(server, [`Error: x (${file}:${there}:${column})`, 'plain', 'Error: y (src/none.ts:1:1)']))
        .toEqual([`Error: x (${file}:${here})`, 'plain', 'Error: y (src/none.ts)']);
    } finally {
      await server.close();
    }
  }, 30_000);

  it('loads scenes that import our packages, installed for real, on the --shot server too', async () => {
    const server = await openForChrome(root, say);
    try {
      expect((await findScene(server, root, undefined, root)).scene.entities).toHaveProperty('Hero.tags', ['player']);
    } finally {
      await server.close();
    }
  }, 30_000);

  it('lists files a scene points at that are not in public/', () => {
    const scene = { entities: { a: { components: { Mesh: { url: '/none.glb', also: ['/none.glb', '/level.json', '/#x', 'a.png', '//cdn.x/a.png', 3, null] } } } } };
    expect(missingFiles(root, scene)).toEqual(['/none.glb']);
    expect(missingFiles(root, {})).toEqual([]);
  });

  it('passes on what Vite says, once', () => {
    const log = quietLogger(say);
    log.info('x'); log.clearScreen(); log.warn('a'); log.warnOnce('b'); log.warnOnce('b'); log.error('c');
    expect(say.mock.calls.flat()).toEqual(['a', 'b', 'c']);
    expect(log.hasErrorLogged()).toBe(false);
  });
});
