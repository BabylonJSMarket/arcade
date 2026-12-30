/**
 * Play the game in a real Chrome and take its picture.
 *
 * Chrome is driven over its DevTools protocol through a pipe
 * (`--remote-debugging-pipe`), so there is no browser package to install and no
 * debugging port left open on the machine. The pipe also ties its life to ours:
 * if this process dies, Chrome loses the pipe and quits.
 *
 * It always uses a throwaway profile folder, and only ever stops the process it
 * started.
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { countEvents, listEntities, type EntityReport } from "../testing/inspect.js";
import { keyInfo } from "../testing/keys.js";
import type { Step } from "./steps.js";

type Json = Record<string, any>;

export const NO_CHROME =
  "No Chrome found, so there is no picture. Install Google Chrome (Chromium, Edge and Brave work too), " +
  "or set CHROME_PATH to its program file.";

/** The browsers we can drive, best first. */
export function chromeCandidates(platform: string, env: NodeJS.ProcessEnv, home: string): string[] {
  if (platform === "darwin") {
    const apps = ["Google Chrome", "Chromium", "Microsoft Edge", "Brave Browser"];
    return ["/Applications", path.join(home, "Applications")].flatMap((dir) =>
      apps.map((app) => path.join(dir, `${app}.app`, "Contents", "MacOS", app)),
    );
  }
  if (platform === "win32") {
    const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter((r): r is string => !!r);
    return roots.flatMap((r) => [
      path.join(r, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(r, "Microsoft", "Edge", "Application", "msedge.exe"),
    ]);
  }
  const names = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"];
  const dirs = (env.PATH ?? "").split(path.delimiter).filter(Boolean);
  return names.flatMap((n) => dirs.map((d) => path.join(d, n)));
}

/** An installed Chrome, or null. `CHROME_PATH` wins when it is set. */
export function findChrome(
  env: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
  home: string = os.homedir(),
): string | null {
  if (env.CHROME_PATH) return fs.existsSync(env.CHROME_PATH) ? env.CHROME_PATH : null;
  return chromeCandidates(platform, env, home).find((p) => fs.existsSync(p)) ?? null;
}

/** DevTools messages over the pipe: JSON, one per NUL byte. */
class Devtools {
  onEvent: (method: string, params: Json) => void = () => {};
  private id = 0;
  private waiting = new Map<number, { done(v: Json): void; fail(e: Error): void }>();
  private dead: Error | null = null;

  constructor(private readonly out: Writable, input: Readable, private readonly answerTimeout: number) {
    let rest = "";
    input.setEncoding("utf8");
    input.on("data", (chunk: string) => {
      const parts = (rest + chunk).split("\0");
      rest = parts.pop()!;
      for (const p of parts) this.receive(JSON.parse(p) as Json);
    });
    // Chrome quitting shows up on the pipe first; `stop` reports it properly.
    for (const s of [out, input]) s.on("error", () => {});
  }

  private receive(msg: Json): void {
    if (msg.id === undefined) return this.onEvent(msg.method, msg.params);
    const w = this.waiting.get(msg.id);
    if (msg.error) w?.fail(new Error(`Chrome: ${msg.error.message}`));
    else w?.done(msg.result);
  }

  send(method: string, params: Json = {}, sessionId?: string): Promise<Json> {
    if (this.dead) return Promise.reject(this.dead);
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      // A game stuck in an endless loop never answers.
      const late = setTimeout(
        () => this.waiting.get(id)!.fail(new Error("Chrome stopped answering. Is the game stuck in a loop?")),
        this.answerTimeout,
      );
      const settle = <T>(then: (v: T) => void) => (v: T) => {
        clearTimeout(late);
        this.waiting.delete(id);
        then(v);
      };
      this.waiting.set(id, { done: settle(resolve), fail: settle(reject) });
      this.out.write(JSON.stringify({ id, method, params, sessionId }) + "\0");
    });
  }

  /** Chrome is gone: nothing asked of it will be answered. */
  stop(why: Error): void {
    this.dead = why;
    for (const w of [...this.waiting.values()]) w.fail(why);
  }
}

export interface ChromeRun {
  chrome: string;
  /** The page to open. */
  url: string;
  steps: Step[];
  /** Where the picture goes. `.jpg` and `.webp` work too. */
  shot: string;
  /** Component names the scene uses, to tell which ones never registered. */
  components: string[];
  width?: number;
  height?: number;
  /** How long the game may take to start, in ms. */
  startTimeout?: number;
  /** How long a file may load without a sign of life before the steps begin anyway, in ms. */
  stallTimeout?: number;
  /** How long one request to Chrome may take, in ms. */
  answerTimeout?: number;
}

export interface ChromeResult {
  missing: string[];
  errors: string[];
  warnings: string[];
  events: Record<string, number>;
  entities: EntityReport[];
  /** The game runs, but it never loaded the scene we served it (see `SCENE_MARK`). */
  otherScene: boolean;
}

/** A key in the scene JSON we serve, so the page can tell it from the game's own scenes. */
export const SCENE_MARK = "__arcadePlay";

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const TAP_MS = 60;
const QUIET_MS = 600;
/** A file that has sent nothing for this long is stuck, or a stream. */
const STALL_MS = 10_000;

/**
 * Runs in the page, before the page's own code: remembers the first game made,
 * counts its events, and notes if it loads our scene. The game is running once
 * its world updates, whoever drives the loop.
 */
export function watchGame(): string {
  return `globalThis.__ARCADE_PLAY__ = {
  events: {},
  get running() { return !!this.events["world.update.start"]; },
  created(game) {
    if (this.game) return;
    this.game = game;
    (${countEvents.toString()})(game.eventBus, this.events);
    const load = game.loadScene;
    game.loadScene = (scene, ...rest) => {
      if (scene?.${SCENE_MARK}) this.sawOurs = true;
      return load.call(game, scene, ...rest);
    };
  },
};`;
}

/** Runs in the page, at the end: what `arcade play --json` prints. */
export function readGame(components: string[]): string {
  return `(() => {
  const play = globalThis.__ARCADE_PLAY__;
  const game = play?.game;
  if (!game) return null;
  return {
    events: play.events,
    otherScene: play.running && !play.sawOurs,
    missing: ${JSON.stringify(components)}.filter((c) => !game.sceneLoader.getComponentClass(c)),
    entities: (${listEntities.toString()})(game.world, game.renderer),
  };
})()`;
}

/** A console argument as text. An error keeps its message and the first place in the project it came from. */
function argText(arg: Json): string {
  if (arg.value !== undefined) return typeof arg.value === "object" ? JSON.stringify(arg.value) : String(arg.value);
  return errorText(String(arg.description ?? arg.type));
}

function errorText(stack: string): string {
  const [message, ...frames] = stack.split("\n");
  const at = frames.map((f) => /https?:\/\/[^/]+\/(src\/[^?:)]+)[^:)]*:(\d+:\d+)/.exec(f)).find(Boolean);
  return at ? `${message} (${at[1]}:${at[2]})` : message;
}

/**
 * Start Chrome, open the page, run the steps, save the picture, stop Chrome.
 * Chrome is stopped and its profile deleted however this ends.
 */
export async function playInChrome(run: ChromeRun): Promise<ChromeResult> {
  const width = run.width ?? 1280;
  const height = run.height ?? 720;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "arcade-play-chrome-"));
  const child = spawn(
    run.chrome,
    [
      "--headless=new",
      "--remote-debugging-pipe",
      `--user-data-dir=${profile}`,
      `--window-size=${width},${height}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-sync",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--hide-scrollbars",
      "--mute-audio",
      "--password-store=basic",
      "--use-mock-keychain",
      "--autoplay-policy=no-user-gesture-required",
      // Without a GPU (a server, CI) Chrome only draws 3D if told it may do it slowly.
      "--enable-unsafe-swiftshader",
      "--enable-unsafe-webgpu",
      // Chrome refuses to start as root with its sandbox on (most containers).
      ...(process.getuid?.() === 0 ? ["--no-sandbox"] : []),
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
  const gone = new Promise<void>((done) => {
    child.once("exit", () => done());
    child.once("error", () => done());
  });
  const deleteProfile = () => {
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* a last helper process still holds a file; the OS clears its temp folder */
    }
  };
  // Anything that ends this process while Chrome is up. A signal (Ctrl+C, a
  // timeout) does not fire "exit" by itself, so turn it into one.
  const lastResort = () => {
    child.kill("SIGKILL");
    deleteProfile();
  };
  const quit = () => process.exit(130);
  process.once("exit", lastResort);
  for (const signal of SIGNALS) process.once(signal, quit);

  const tools = new Devtools(child.stdio[3] as Writable, child.stdio[4] as Readable, run.answerTimeout ?? 60_000);
  child.once("error", (e) => tools.stop(new Error(`Chrome could not start: ${e.message}`)));
  child.once("exit", () => tools.stop(new Error("Chrome closed before the picture was taken.")));

  try {
    return await drive(tools, { ...run, width, height });
  } finally {
    await stopChild(child, gone);
    deleteProfile();
    // Last, so a Ctrl+C while Chrome is still closing cleans up too.
    process.off("exit", lastResort);
    for (const signal of SIGNALS) process.off(signal, quit);
  }
}

/** Ask Chrome to stop, then make it. */
async function stopChild(child: ChildProcess, gone: Promise<void>): Promise<void> {
  child.kill("SIGTERM");
  const force = setTimeout(() => child.kill("SIGKILL"), 3000);
  await gone;
  clearTimeout(force);
}

async function drive(tools: Devtools, run: ChromeRun & { width: number; height: number }): Promise<ChromeResult> {
  const { targetId } = await tools.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await tools.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (method: string, params?: Json) => tools.send(method, params, sessionId);

  let errors: string[] = [];
  let warnings: string[] = [];
  let page = 0; // goes up each time the page loads
  let crashed = false; // an uncaught error, or a file that would not load, since the page loaded
  let busyAt = Date.now();
  const loading = new Map<string, string>(); // request id to address

  tools.onEvent = (method, p) => {
    if (method === "Page.frameNavigated" && !p.frame.parentId) {
      page++;
      errors = [];
      warnings = [];
      crashed = false;
    } else if (method === "Runtime.consoleAPICalled") {
      const text = () => (p.args as Json[]).map(argText).join(" ");
      if (p.type === "error" || p.type === "assert") errors.push(text());
      else if (p.type === "warning") warnings.push(text());
    } else if (method === "Runtime.exceptionThrown") {
      const d = p.exceptionDetails as Json;
      crashed = true;
      errors.push(errorText(String(d.exception?.description ?? d.exception?.value ?? d.text)));
    } else if (method === "Log.entryAdded") {
      const { level, text, url = "" } = p.entry as Json;
      if (level === "error" && !url.endsWith("/favicon.ico")) warnings.push(`${text} ${url}`.trim());
    } else if (method === "Network.responseReceived") {
      // The dev server answers a missing file with the page itself, and a 200,
      // so a model that is not there fails without a word.
      const { pathname } = new URL(p.response.url);
      // A module Vite cannot build (a typo in main.ts) throws nothing in the page.
      if (p.type === "Script" && p.response.status >= 500) {
        crashed = true;
        errors.push(`Could not load ${decodeURIComponent(pathname)}. The dev server's message on stderr says why.`);
      } else if (p.type !== "Document" && p.response.mimeType === "text/html" && !pathname.endsWith(".html")) {
        warnings.push(`File not found: ${decodeURIComponent(pathname)}`);
      }
    } else if (method === "Network.requestWillBeSent") {
      const url = String(p.request?.url ?? "");
      // Chrome tells the worker, not the page, when a worker's script has loaded.
      // Babylon's model decoder is a blob; Vite marks the others `worker_file`.
      if (/^(blob|data):|[?&]worker_file\b/.test(url)) return;
      loading.set(p.requestId, url);
      busyAt = Date.now();
    } else if (method === "Network.loadingFinished" || method === "Network.loadingFailed") {
      loading.delete(p.requestId);
      busyAt = Date.now();
    }
  };

  for (const domain of ["Page", "Runtime", "Log", "Network"]) await send(`${domain}.enable`);
  await send("Emulation.setDeviceMetricsOverride", {
    width: run.width, height: run.height, deviceScaleFactor: 1, mobile: false,
  });
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: watchGame() });

  const evaluate = async (expression: string): Promise<any> => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(errorText(String(r.exceptionDetails.exception?.description)));
    return r.result.value;
  };

  /** Wait until the game loop runs and nothing is still loading. False if it never starts. */
  const ready = async (): Promise<boolean> => {
    const giveUp = Date.now() + (run.startTimeout ?? 90_000);
    for (;;) {
      await sleep(50);
      const idle = Date.now() - busyAt;
      const stalled = loading.size > 0 && idle > (run.stallTimeout ?? STALL_MS);
      const quiet = stalled || (loading.size === 0 && idle > QUIET_MS);
      // The page may be between two loads; that just means "not yet".
      const running = await evaluate("!!globalThis.__ARCADE_PLAY__?.running").catch(() => false);
      if (running && quiet) {
        if (stalled) warnings.push(`Still loading when the steps began: ${[...loading.values()].join(", ")}`);
        return true;
      }
      if (crashed && !running && quiet) return false;
      // Something keeps loading (a stream). The game is up, so go on.
      if (Date.now() > giveUp) return running;
    }
  };

  const navigated = await send("Page.navigate", { url: run.url });
  if (navigated.errorText) throw new Error(`Chrome could not open ${run.url}: ${navigated.errorText}`);

  // The dev server reloads the page when it finds a package it had not prepared
  // yet, which throws away what the steps did. Then do them again.
  for (let tries = 0; ; tries++) {
    if (!(await ready())) {
      errors.push("The game never started, so no steps were run. The picture shows how far it got.");
      break;
    }
    const before = page;
    await playSteps(run.steps, send);
    if (page === before) break;
    if (tries === 2) {
      errors.push("The page kept reloading while the steps ran.");
      break;
    }
  }

  // Two frames, so the picture holds what the last step did.
  await evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))");
  const ext = path.extname(run.shot).slice(1).toLowerCase();
  const format = ext === "jpg" || ext === "jpeg" ? "jpeg" : ext === "webp" ? "webp" : "png";
  const { data } = await send("Page.captureScreenshot", { format });
  fs.mkdirSync(path.dirname(run.shot), { recursive: true });
  fs.writeFileSync(run.shot, Buffer.from(data, "base64"));

  const seen = (await evaluate(readGame(run.components))) ?? { missing: [], events: {}, entities: [], otherScene: false };
  return { ...seen, errors, warnings };
}

async function playSteps(steps: Step[], send: (method: string, params?: Json) => Promise<Json>): Promise<void> {
  const keyEvent = (type: "keyDown" | "keyUp", code: string) => {
    const k = keyInfo(code)!; // parseSteps checked it
    const text = k.key === "Enter" ? "\r" : k.key;
    return send("Input.dispatchKeyEvent", {
      type, code, key: k.key, windowsVirtualKeyCode: k.keyCode,
      ...(type === "keyDown" && text.length === 1 ? { text } : {}),
    });
  };
  const mouse = (type: string, [x, y]: [number, number], buttons: number) =>
    send("Input.dispatchMouseEvent", {
      type, x, y, buttons, ...(type === "mouseMoved" ? {} : { button: "left", clickCount: 1 }),
    });
  for (const s of steps) {
    if ("wait" in s) {
      await sleep(s.wait * 1000);
    } else if ("click" in s) {
      await mouse("mouseMoved", s.click, 0);
      await mouse("mousePressed", s.click, 1);
      await sleep(TAP_MS);
      await mouse("mouseReleased", s.click, 0);
    } else {
      const code = "hold" in s ? s.hold : s.press;
      await keyEvent("keyDown", code);
      await sleep("hold" in s ? s.seconds * 1000 : TAP_MS);
      await keyEvent("keyUp", code);
    }
  }
}
