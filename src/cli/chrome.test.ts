// @vitest-environment node
/**
 * Runs the real pipe, the real process handling and the real cleanup against a
 * stand-in Chrome: a small Node script that speaks the DevTools protocol.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MockRendererAdapter } from '@babylonjsmarket/ecs';
import { ArcadeGame } from '../ArcadeGame';
import { chromeCandidates, findChrome, playInChrome, readGame, SCENE_MARK, watchGame, type ChromeRun } from './chrome';

const FAKE = `#!${process.execPath}
const fs = require('fs'), path = require('path');
const log = (x) => fs.appendFileSync(path.join(__dirname, 'log'), JSON.stringify(x) + '\\n');
const plan = JSON.parse(fs.readFileSync(path.join(__dirname, 'plan.json'), 'utf8'));
log({ pid: process.pid, argv: process.argv.slice(2) });
if (plan.stubborn) process.on('SIGTERM', () => log({ method: 'SIGTERM' }));
const out = fs.createWriteStream(null, { fd: 4 });
const say = (m) => out.write(JSON.stringify(m) + '\\0');
const event = ([method, params]) => say({ method, params, sessionId: 's' });
const navigated = () => event(['Page.frameNavigated', { frame: { id: 'f' } }]);
let runs = 0, rest = '';
const answers = {
  'Target.createTarget': () => ({ targetId: 't' }),
  'Target.attachToTarget': () => ({ sessionId: 's' }),
  'Page.captureScreenshot': () => ({ data: Buffer.from('a picture').toString('base64') }),
  'Page.navigate': () => {
    navigated();
    event(['Network.requestWillBeSent', { requestId: 'r' }]);
    event(['Network.requestWillBeSent', { requestId: 'r2' }]);
    for (const e of plan.events ?? []) event(e);
    event(['Network.loadingFinished', { requestId: 'r' }]);
    event(['Network.loadingFailed', { requestId: 'r2' }]);
    return plan.navigateError ? { errorText: plan.navigateError } : {};
  },
  'Runtime.evaluate': ({ expression }) => {
    if (expression.includes('?.running')) {
      if (plan.neverStarts) return { result: { value: false } };
      return { result: { value: true } };
    }
    if (expression.includes('sceneLoader')) {
      if (plan.readFails) return { exceptionDetails: { exception: { description: 'TypeError: bad read' } } };
      return { result: { value: 'game' in plan ? plan.game : { missing: ['Nope'], events: { a: 1 }, entities: [] } } };
    }
    return { result: { value: 1 } };
  },
  'Input.dispatchKeyEvent': (p) => {
    if (p.type === 'keyDown' && runs++ < (plan.reloads ?? 0)) navigated();
    return {};
  },
};
fs.createReadStream(null, { fd: 3 }).on('data', (d) => {
  const parts = (rest + d).split('\\0');
  rest = parts.pop();
  for (const p of parts) {
    const m = JSON.parse(p);
    log({ method: m.method, params: m.params });
    if (plan.dieAt === m.method) process.exit(1);
    if (plan.hangAt === m.method) continue;
    if (plan.failAt === m.method) { say({ id: m.id, error: { message: 'refused' } }); continue; }
    say({ id: m.id, result: (answers[m.method] ?? (() => ({})))(m.params) });
  }
}).on('end', () => process.exit(0));
`;

let dir: string;
let run: ChromeRun;
const plan = (p: object) => fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(p));
const log = (): any[] => fs.readFileSync(path.join(dir, 'log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** The one promise that matters most: nothing is left behind. */
const expectCleanedUp = () => {
  const { pid, argv } = log()[0];
  expect(alive(pid)).toBe(false);
  const profile = argv.find((a: string) => a.startsWith('--user-data-dir=')).split('=')[1];
  expect(profile.startsWith(os.tmpdir())).toBe(true);
  expect(fs.existsSync(profile)).toBe(false);
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arcade-fake-chrome-'));
  fs.writeFileSync(path.join(dir, 'chrome.cjs'), FAKE, { mode: 0o755 });
  plan({});
  run = { chrome: path.join(dir, 'chrome.cjs'), url: 'http://127.0.0.1:1/', steps: [], shot: path.join(dir, 'out', 'shot.png'), components: ['Nope'] };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('playInChrome', () => {
  it('sends real key and mouse input, saves the picture, reports, and stops Chrome', async () => {
    const r = await playInChrome({ ...run, steps: [{ wait: 0.01 }, { hold: 'KeyD', seconds: 0.2 }, { press: 'Enter' }, { press: 'ArrowLeft' }, { click: [640, 400] }] });
    expect(r).toEqual({ missing: ['Nope'], events: { a: 1 }, entities: [], errors: [], warnings: [] }); // no `otherScene` in this stand-in
    expect(fs.readFileSync(run.shot, 'utf8')).toBe('a picture');

    const input = log().filter((l) => l.method?.startsWith('Input.')).map((l) => l.params);
    expect(input.slice(0, 3)).toEqual([
      { type: 'keyDown', code: 'KeyD', key: 'd', windowsVirtualKeyCode: 68, text: 'd' },
      { type: 'keyUp', code: 'KeyD', key: 'd', windowsVirtualKeyCode: 68 },
      { type: 'keyDown', code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
    ]);
    expect(input[4]).toEqual({ type: 'keyDown', code: 'ArrowLeft', key: 'ArrowLeft', windowsVirtualKeyCode: 37 });
    expect(input.slice(6).map((p) => [p.type, p.x, p.y])).toEqual([
      ['mouseMoved', 640, 400], ['mousePressed', 640, 400], ['mouseReleased', 640, 400],
    ]);
    // The watcher goes in before the page opens.
    const order = log().map((l) => l.method);
    expect(order.indexOf('Page.addScriptToEvaluateOnNewDocument')).toBeLessThan(order.indexOf('Page.navigate'));
    expectCleanedUp();
  });

  it.each([
    ['closes', { dieAt: 'Input.dispatchKeyEvent' }, 'Chrome closed before the picture'],
    ['refuses', { failAt: 'Input.dispatchKeyEvent' }, 'Chrome: refused'],
    ['stops answering', { hangAt: 'Input.dispatchKeyEvent' }, 'Chrome stopped answering'],
    ['cannot open the page', { navigateError: 'net::ERR_FAILED' }, 'could not open http://127.0.0.1:1/: net::ERR_FAILED'],
    ['cannot read the game', { readFails: true }, 'TypeError: bad read'],
  ])('stops Chrome when a step fails: it %s', async (_name, p, why) => {
    plan(p);
    await expect(playInChrome({ ...run, steps: [{ press: 'Space' }], answerTimeout: 1500 })).rejects.toThrow(why);
    expectCleanedUp();
  });

  it('stops a Chrome that ignores being asked', async () => {
    plan({ stubborn: true });
    await playInChrome(run);
    expectCleanedUp();
  }, 15_000);

  it('still cleans up if this process ends while Chrome is closing', async () => {
    plan({ stubborn: true });
    const before = process.listeners('exit');
    const going = playInChrome(run);
    await vi.waitFor(() => expect(log().some((l) => l.method === 'SIGTERM')).toBe(true), 5000);
    const ours = process.listeners('exit').filter((l) => !before.includes(l));
    expect(ours).toHaveLength(1);
    ours[0](0);
    const profile = log()[0].argv.find((a: string) => a.startsWith('--user-data-dir=')).split('=')[1];
    expect(fs.existsSync(profile)).toBe(false);
    await going;
    expect(process.listeners('exit')).toEqual(before);
    expectCleanedUp();
  }, 15_000);

  it('stops Chrome if this process ends first', async () => {
    plan({ hangAt: 'Page.navigate' });
    const before = process.listeners('exit');
    const going = playInChrome({ ...run, answerTimeout: 20_000 });
    await vi.waitFor(() => expect(log().some((l) => l.method === 'Page.navigate')).toBe(true), 5000);
    const ours = process.listeners('exit').filter((l) => !before.includes(l));
    expect(ours).toHaveLength(1);
    // Ctrl+C becomes a real exit, which is what runs that listener.
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as never);
    process.emit('SIGINT');
    expect(exit).toHaveBeenCalledWith(130);
    exit.mockRestore();
    ours[0](0);
    await expect(going).rejects.toThrow('Chrome closed');
    expect(process.listeners('exit')).toEqual(before);
    expectCleanedUp();
  }, 15_000);

  it('keeps the picture when the profile folder will not go away', async () => {
    const stuck = vi.spyOn(fs, 'rmSync').mockImplementation(() => { throw new Error('EBUSY'); });
    await playInChrome(run);
    const profile = stuck.mock.calls[0][0] as string;
    stuck.mockRestore();
    expect(fs.existsSync(run.shot)).toBe(true);
    fs.rmSync(profile, { recursive: true });
  });

  it('fails cleanly when the program is not a browser at all', async () => {
    await expect(playInChrome({ ...run, chrome: path.join(dir, 'plan.json') })).rejects.toThrow('Chrome could not start');
  });

  it('sorts what the page logged into errors and warnings', async () => {
    const at = '\n    at tick (http://127.0.0.1:1/@fs/x.js:1:1)\n    at BoomSystem.onUpdate (http://127.0.0.1:1/src/components/Boom/Boom.ts?t=1:12:9)';
    plan({ events: [
      ['Runtime.consoleAPICalled', { type: 'error', args: [{ value: 'bad' }, { value: { a: 1 } }, { type: 'object', description: 'Error: x' + at }] }],
      ['Runtime.consoleAPICalled', { type: 'warning', args: [{ value: 'odd' }, { type: 'undefined' }] }],
      ['Runtime.consoleAPICalled', { type: 'log', args: [{ value: 'hello' }] }],
      ['Runtime.exceptionThrown', { exceptionDetails: { exception: { description: 'Error: boom' } } }],
      ['Log.entryAdded', { entry: { level: 'error', text: '404', url: 'http://h/a.glb' } }],
      ['Log.entryAdded', { entry: { level: 'error', text: '404', url: 'http://h/favicon.ico' } }],
      ['Log.entryAdded', { entry: { level: 'info', text: 'hm' } }],
      ['Network.responseReceived', { type: 'Document', response: { url: 'http://h/', mimeType: 'text/html' } }],
      ['Network.responseReceived', { type: 'Fetch', response: { url: 'http://h/a%20b.glb?x=1', mimeType: 'text/html' } }],
      ['Network.responseReceived', { type: 'Image', response: { url: 'http://h/ok.png', mimeType: 'image/png' } }],
    ] });
    const r = await playInChrome(run);
    expect(r.errors).toEqual(['bad {"a":1} Error: x (src/components/Boom/Boom.ts:12:9)', 'Error: boom']);
    expect(r.warnings).toEqual(['odd undefined', '404 http://h/a.glb', 'File not found: /a b.glb']);
  });

  it('plays the steps again when the dev server reloads the page', async () => {
    plan({ reloads: 1 });
    const r = await playInChrome({ ...run, steps: [{ press: 'Space' }] });
    expect(r.errors).toEqual([]);
    expect(log().filter((l) => l.params?.type === 'keyDown')).toHaveLength(2);
  });

  it('gives up on a page that never stops reloading', async () => {
    plan({ reloads: 99 });
    const r = await playInChrome({ ...run, steps: [{ press: 'Space' }] });
    expect(r.errors).toEqual(['The page kept reloading while the steps ran.']);
  }, 15_000);

  it('still takes the picture when the game never starts, and runs no steps', async () => {
    plan({ neverStarts: true, game: null, events: [['Runtime.exceptionThrown', { exceptionDetails: { text: 'Uncaught' } }]] });
    const r = await playInChrome({ ...run, steps: [{ press: 'Space' }] });
    expect(r.errors).toEqual(['Uncaught', expect.stringContaining('The game never started')]);
    expect(r.entities).toEqual([]);
    expect(fs.existsSync(run.shot)).toBe(true);
    expect(log().some((l) => l.method === 'Input.dispatchKeyEvent')).toBe(false);
    plan({ neverStarts: true, game: null });
    expect((await playInChrome({ ...run, startTimeout: 300 })).errors).toHaveLength(1);
  });

  it('does not wait for a worker script or a data address, which Chrome never reports as loaded', async () => {
    plan({ events: [
      ['Network.requestWillBeSent', { requestId: 'w', type: 'Script', request: { url: 'blob:http://h/54634ecc' } }],
      ['Network.requestWillBeSent', { requestId: 'v', type: 'Script', request: { url: 'http://h/src/plan.worker.ts?worker_file&type=module' } }],
      ['Network.requestWillBeSent', { requestId: 'd', request: { url: 'data:image/png;base64,AA' } }],
    ] });
    const t = Date.now();
    expect((await playInChrome(run)).warnings).toEqual([]);
    expect(Date.now() - t).toBeLessThan(5000);
  });

  it('goes on when a file is stuck, and says which', async () => {
    plan({ events: [['Network.requestWillBeSent', { requestId: 'x', request: { url: 'http://h/slow.glb' } }]] });
    const r = await playInChrome({ ...run, stallTimeout: 700 });
    expect(r.warnings).toEqual(['Still loading when the steps began: http://h/slow.glb']);
  });

  it('does not wait for a game whose code will not load', async () => {
    plan({ neverStarts: true, game: null, events: [
      ['Network.responseReceived', { type: 'Script', response: { url: 'http://h/src/main.ts', mimeType: '', status: 500 } }],
    ] });
    const r = await playInChrome(run); // the default start timeout is 90 s
    expect(r.errors).toEqual([expect.stringContaining('Could not load /src/main.ts'), expect.stringContaining('The game never started')]);
  });

  it.each([['a.jpg', 'jpeg'], ['a.webp', 'webp'], ['a.png', 'png']])('saves %s as %s', async (name, format) => {
    await playInChrome({ ...run, shot: path.join(dir, name) });
    expect(log().find((l) => l.method === 'Page.captureScreenshot').params).toEqual({ format });
  });
});

describe('the code that runs in the page', () => {
  const page = globalThis as Record<string, any>;
  const read = (): any => (0, eval)(readGame(['Nope']));
  afterEach(() => { delete page.__ARCADE_PLAY__; });

  it('sees a game run whoever drives its loop, and only the first game', () => {
    expect(read()).toBeNull();
    (0, eval)(watchGame());
    expect(read()).toBeNull();
    const game = new ArcadeGame(new MockRendererAdapter());
    const second = new ArcadeGame(new MockRendererAdapter());
    second.world.update(1 / 60);
    expect(page.__ARCADE_PLAY__.running).toBe(false);
    game.world.update(1 / 60); // as the --demo main.ts does, without game.start()
    expect(page.__ARCADE_PLAY__.running).toBe(true);
    expect(read()).toMatchObject({ missing: ['Nope'], events: { 'world.update.start': 1 }, entities: [] });
  });

  it.each([[true, false], [false, true]])('knows whether the game loaded our scene: %s', async (ours, otherScene) => {
    (0, eval)(watchGame());
    const game = new ArcadeGame(new MockRendererAdapter());
    await game.loadScene({ name: 's', entities: { A: { components: {} } }, ...(ours ? { [SCENE_MARK]: true } : {}) });
    game.world.update(1 / 60);
    expect(read()).toMatchObject({ otherScene, entities: [{ id: 'A' }] });
  });
});

describe('findChrome', () => {
  it('takes CHROME_PATH, and nothing else when it is wrong', () => {
    expect(findChrome({ CHROME_PATH: run.chrome })).toBe(run.chrome);
    expect(findChrome({ CHROME_PATH: '/no/such/chrome' })).toBeNull();
  });

  it('looks along PATH on Linux', () => {
    fs.writeFileSync(path.join(dir, 'chromium'), '');
    expect(findChrome({ PATH: `/nowhere:${dir}` }, 'linux')).toBe(path.join(dir, 'chromium'));
    expect(findChrome({ PATH: '/nowhere' }, 'linux')).toBeNull();
    expect(findChrome({}, 'linux')).toBeNull();
  });

  it('knows where Mac and Windows keep it', () => {
    expect(chromeCandidates('darwin', {}, '/Users/x')[0]).toBe('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    expect(chromeCandidates('win32', { PROGRAMFILES: 'C:\\P' }, '')[0]).toContain('chrome.exe');
  });
});
