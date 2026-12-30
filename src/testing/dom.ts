/**
 * A stand-in browser for running a game in Node: jsdom for the page, plus the
 * few things a game touches that jsdom leaves out (canvas painting, sound,
 * pointer lock). It draws nothing and plays nothing.
 */
import fs from 'node:fs';
import path from 'node:path';

type Loose = Record<string, any>;
const globals = globalThis as unknown as Loose;

/** Names Node has too, where the page's own version must win. */
const PAGE_WINS = new Set([
  'Event', 'EventTarget', 'CustomEvent', 'MessageEvent', 'AbortController', 'AbortSignal',
  'navigator', 'localStorage', 'sessionStorage', 'Storage',
]);

export const NO_JSDOM =
  'jsdom is not installed, and running a game with no browser needs it. In your project, run: npm install -D jsdom';

/**
 * Make sure there is a page. Does nothing when a test already runs in jsdom.
 * Otherwise it puts one jsdom page on the globals and leaves it there: modules
 * hold on to the `document` they first saw, so swapping it later breaks them.
 */
export async function ensureDom(load: () => Promise<unknown> = () => import('jsdom')): Promise<void> {
  if (typeof document !== 'undefined') return;
  let jsdom: Loose;
  try {
    const mod = (await load()) as Loose;
    jsdom = mod.JSDOM ? mod : mod.default;
  } catch {
    throw new Error(NO_JSDOM);
  }
  const virtualConsole = new jsdom.VirtualConsole();
  // An error thrown in a page event handler lands here, not on the caller.
  // Something jsdom cannot do is not the game's fault, so that only warns.
  virtualConsole.on('jsdomError', (e: Loose) => {
    if (String(e.type).startsWith('not')) console.warn(e.message);
    else console.error(e.cause ?? e.detail ?? e);
  });
  const page = new jsdom.JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'http://localhost:3000/',
    pretendToBeVisual: true,
    virtualConsole,
  });
  const win = page.window as Loose;
  // Every page global, plus the three a window inherits.
  const names = [...Object.getOwnPropertyNames(win), 'addEventListener', 'removeEventListener', 'dispatchEvent'];
  for (const key of names) {
    if (key in globalThis && !PAGE_WINS.has(key)) continue;
    const value = win[key];
    // Window's own methods (addEventListener) must be called on the window.
    const bound = typeof value === 'function' && /^[a-z]/.test(key) ? value.bind(win) : value;
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: bound });
  }
  win.fetch = globals.fetch;
}

/** Fill in what jsdom leaves out. Safe to call again. */
export function stubBrowser(width: number, height: number): void {
  const win = window as unknown as Loose;
  win.innerWidth = width;
  win.innerHeight = height;
  if (win.__arcadeStubbed) return;
  win.__arcadeStubbed = true;

  const nothing = () => {};
  const gradient = () => ({ addColorStop: nothing });
  // A 2D context that accepts every call and paints nothing.
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string) {
    if (kind !== '2d') return null;
    const known: Loose = {
      canvas: this,
      measureText: () => ({ width: 10 }),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      createLinearGradient: gradient,
      createRadialGradient: gradient,
    };
    return new Proxy(known, { get: (t, k: string) => (k in t ? t[k] : nothing) });
  } as never;
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,';

  HTMLMediaElement.prototype.play = async () => {};
  HTMLMediaElement.prototype.pause = nothing;
  HTMLMediaElement.prototype.load = nothing;

  const el = Element.prototype as unknown as Loose;
  el.requestPointerLock ??= nothing;
  el.setPointerCapture ??= nothing;
  el.releasePointerCapture ??= nothing;

  class NoObserver {
    observe = nothing;
    unobserve = nothing;
    disconnect = nothing;
  }
  const missing: Loose = {
    ResizeObserver: NoObserver,
    IntersectionObserver: NoObserver,
    matchMedia: (media: string) => ({ media, matches: false, addEventListener: nothing, removeEventListener: nothing }),
  };
  for (const [name, value] of Object.entries(missing)) {
    win[name] ??= value;
    globals[name] ??= value;
  }
}

/**
 * Answer page-relative fetches (`/games/x/scene.json`) from the project's
 * public folder, the way the dev server does. Returns the undo. Requests that
 * go out to the network are in `loading` until they are answered.
 */
export function servePublic(dir: string, loading: Set<{ url: string }> = new Set()): () => void {
  const real = globals.fetch as typeof fetch;
  const win = window as unknown as Loose;
  const winReal = win.fetch;
  const origin = window.location.origin;
  const fake = async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = new URL(String((input as Loose)?.url ?? input), window.location.href);
    if (url.origin !== origin) {
      const request = { url: url.href };
      loading.add(request);
      return real(input as RequestInfo, init).finally(() => loading.delete(request));
    }
    const file = path.join(dir, path.normalize(decodeURIComponent(url.pathname)));
    try {
      return new Response(new Uint8Array(fs.readFileSync(file)));
    } catch {
      return new Response(`no such file: ${url.pathname}`, { status: 404, statusText: 'Not Found' });
    }
  };
  globals.fetch = fake;
  win.fetch = fake;
  return () => {
    globals.fetch = real;
    win.fetch = winReal;
  };
}
