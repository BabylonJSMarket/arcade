/**
 * `arcade play` — run a scene and say what happened, with nobody watching.
 *
 * Without `--shot` the game runs in Node on `bootGame`: fast, no browser, no
 * drawing and no physics. With `--shot` the same steps run in a real Chrome
 * against the project's dev server, and the report comes from there.
 */
import fs from "node:fs";
import path from "node:path";
import mri from "mri";
import { ensureDom } from "../testing/dom.js";
import type { BootOptions, HeadlessGame, SceneLike } from "../testing/bootGame.js";
import type { EntityReport } from "../testing/inspect.js";
import { findChrome, NO_CHROME, playInChrome } from "./chrome.js";
import {
  checkProject, findScene, importFrom, lastLoad, missingFiles, openForChrome, openForNode, realNow, serveScene, toSourceLines,
  type FoundScene, type ViteServer,
} from "./project.js";
import { parseScript, parseSteps, UsageError, type Step } from "./steps.js";

export const PLAY_HELP = `\
Usage: arcade play [SCENE] [OPTION]...

Run a scene with no browser, and report what happened. Run it in your project.
SCENE is a name in src/scenes/index.ts, or a path to a scene JSON. Without one
it plays the default scene.

Options:
      --do "<steps>"      what to do, in order. Without it: wait 2
                            wait 1            run 1 second of game time
                            hold KeyD 1.5     hold a key for 1.5 seconds
                            press Space       tap a key
                            click 640 400     click there (the view is 1280 x 720)
                          Example: --do "wait 1; hold KeyD 1.5; press Space"
      --script <file>     the same steps from a JSON file:
                            [{ "wait": 1 }, { "hold": "KeyD", "seconds": 1.5 },
                             { "press": "Space" }, { "click": [640, 400] }]
      --shot <file.png>   play it in Chrome instead, and save a picture
      --json              print one JSON document and nothing else
  -h, --help              print this help

Without --shot nothing is drawn and there is no physics engine: a body does not
fall or bounce. Use --shot to check those. Timers (setTimeout) run on game time.

Exit codes: 0 all good, 1 errors or missing components, 2 wrong use.`;

export interface PlayReport {
  ok: boolean;
  scene: string;
  /** Seconds of play the steps took. */
  seconds: number;
  missing: string[];
  errors: string[];
  warnings: string[];
  events: Record<string, number>;
  entities: EntityReport[];
  /** The picture, when `--shot` saved one. */
  shot?: string;
}

export interface PlayIO {
  cwd?: string;
  /** Where the report goes. */
  out?: (text: string) => void;
  /** Where everything else goes. */
  say?: (line: string) => void;
  /** How long to wait at the end for fetches still running, in ms. Default 5000. */
  loadTimeout?: number;
}

interface PlayArgs {
  scene?: string;
  steps: Step[];
  shot?: string;
}

const FLAGS = ["_", "do", "script", "shot", "json", "help", "h"];

function readArgs(argv: mri.Argv, cwd: string): PlayArgs {
  for (const name of Object.keys(argv)) {
    if (!FLAGS.includes(name)) throw new UsageError(`No option --${name}. See: arcade play --help`);
  }
  for (const name of ["do", "script", "shot"]) {
    const v = argv[name] as unknown;
    if (v !== undefined && (typeof v !== "string" || !v)) throw new UsageError(`--${name} needs one value. See: arcade play --help`);
  }
  if (argv._.length > 1) throw new UsageError(`Play one scene at a time, not ${argv._.length}. Put the steps in quotes: --do "wait 1; press Space"`);
  if (argv.do && argv.script) throw new UsageError("Use --do or --script, not both.");
  let steps: Step[] = [{ wait: 2 }];
  if (argv.do) steps = parseSteps(argv.do as string);
  if (argv.script) {
    const file = path.resolve(cwd, argv.script as string);
    if (!fs.existsSync(file)) throw new UsageError(`No script file at ${file}`);
    steps = parseScript(fs.readFileSync(file, "utf8"));
  }
  return {
    scene: argv._[0] === undefined ? undefined : String(argv._[0]),
    steps,
    shot: argv.shot ? path.resolve(cwd, argv.shot as string) : undefined,
  };
}

/** An error as one line: what it says, and the first place in the project it came from. */
export function errorLine(value: unknown, root: string, fix: (e: Error) => void = () => {}): string {
  const e = value as Error | null;
  if (typeof e !== "object" || e === null || typeof e.message !== "string") {
    return typeof value === "object" ? JSON.stringify(value) : String(value);
  }
  try {
    fix(e);
  } catch {
    /* no source map for it; the raw stack will do */
  }
  const src = `${root.split(path.sep).join("/")}/src/`;
  const frame = String(e.stack).split("\n").find((l) => /^\s*at /.test(l) && l.includes(src));
  if (!frame) return `${e.name}: ${e.message}`;
  const from = /at (?:async )?([\w$.]+) \(/.exec(frame)?.[1];
  const place = frame.slice(frame.indexOf(src) + src.length - "src/".length).replace(/\?[^:)]*/, "").replace(/\)$/, "");
  return `${e.name}: ${e.message} (${from ? `${from}, ` : ""}${place})`;
}

/** The same line sixty times a second is one problem, not sixty. */
export function collapse(lines: string[]): string[] {
  const seen = new Map<string, number>();
  for (const l of lines) seen.set(l, (seen.get(l) ?? 0) + 1);
  return [...seen].map(([l, n]) => (n > 1 ? `${l} (${n} times)` : l));
}

const QUIET_MS = 150;
const later = globalThis.setTimeout; // the real one: the game's run on game time

/**
 * Loading takes real time, and game time goes by much faster. Wait until no
 * fetch or module has been busy for a moment, so its errors are in the report.
 * Returns whether anything was.
 */
async function finishLoading(game: HeadlessGame, giveUpAfter: number): Promise<boolean> {
  const start = realNow();
  let busy = -Infinity;
  while (realNow() - Math.max(start, busy) < QUIET_MS && realNow() - start < giveUpAfter) {
    await new Promise((done) => later(done, 10));
    if (game.loading.length) busy = realNow();
    if (lastLoad() > start) busy = Math.max(busy, lastLoad());
  }
  return busy > 0;
}

/** Run the steps on a headless game. Stops at the first error a System throws. */
async function runSteps(game: HeadlessGame, steps: Step[], loadTimeout: number): Promise<void> {
  const tap = 1 / 60;
  for (const s of steps) {
    if ("wait" in s) {
      await game.wait(s.wait);
    } else if ("click" in s) {
      game.pointerDown(...s.click);
      await game.wait(tap);
      game.pointerUp(...s.click);
    } else {
      const code = "hold" in s ? s.hold : s.press;
      game.keyDown(code);
      await game.wait("hold" in s ? s.seconds : tap);
      game.keyUp(code);
    }
  }
  await game.wait(tap); // so the last step has a frame to show in
  if (await finishLoading(game, loadTimeout)) await game.wait(tap); // and so has what just arrived
}

type Played = Omit<PlayReport, "ok" | "scene">;

async function playInNode(root: string, server: ViteServer, found: FoundScene, steps: Step[], loadTimeout: number): Promise<Played> {
  const describe = (v: unknown) => errorLine(v, root, (e) => server.ssrFixStacktrace(e));
  const loose: string[] = [];
  const onLoose = (e: unknown) => { loose.push(describe(e)); };
  process.on("unhandledRejection", onLoose);
  process.on("uncaughtException", onLoose);
  let game: HeadlessGame | undefined;
  try {
    const { bootGame } = (await server.ssrLoadModule("@babylonjsmarket/arcade/testing")) as {
      bootGame(scene: SceneLike, opts: BootOptions): Promise<HeadlessGame>;
    };
    const { REGISTRY } = await server.ssrLoadModule("/src/registry.ts");
    try {
      game = await bootGame(found.scene, { registry: REGISTRY, publicDir: path.join(root, "public"), describe, gameTimers: true });
      await runSteps(game, steps, loadTimeout);
    } catch (e) {
      loose.push(describe(e) + (game ? ` — stopped after ${game.seconds} s` : " — the scene did not load"));
    }
    // Before closing the game, which sends more events and empties the world.
    const seen = {
      seconds: game?.seconds ?? 0,
      missing: game?.missing ?? [],
      events: { ...game?.events },
      entities: game?.entities() ?? [],
    };
    const warnings = [
      // The stand-in renderer "loads" any model, so look on disk for it.
      ...missingFiles(root, found.scene).map((f) => `File not found: ${f}`),
      ...(game?.loading ?? []).map((url) => `Still loading when the play ended, so not checked: ${url}`),
    ];
    try {
      game?.dispose();
    } catch (e) {
      loose.push(`${describe(e)} — while closing the game`);
    }
    await new Promise((done) => later(done, 0)); // a rejection from closing it lands here
    return { ...seen, errors: [...(game?.errors ?? []), ...loose], warnings: [...(game?.warnings ?? []), ...warnings] };
  } finally {
    process.off("unhandledRejection", onLoose);
    process.off("uncaughtException", onLoose);
  }
}

const SCENE_URL = "/__arcade_play/scene.json";

async function shoot(server: ViteServer, found: FoundScene, steps: Step[], shot: string, chrome: string): Promise<Played> {
  await server.listen();
  const base = server.resolvedUrls!.local[0];
  let url = base;
  if (!found.isDefault) {
    serveScene(server, SCENE_URL, found.scene);
    url = `${base}?scene=${SCENE_URL}`;
  }
  const components = Object.values(found.scene.entities ?? {}).flatMap((e) => Object.keys(e.components ?? {}));
  const { otherScene, ...seen } = await playInChrome({ chrome, url, steps, shot, components: [...new Set(components)] });
  const seconds = steps.reduce((sum, s) => sum + ("wait" in s ? s.wait : "hold" in s ? s.seconds : 0), 0);
  const errors = await toSourceLines(server, seen.errors);
  if (otherScene && !found.isDefault) {
    seen.missing = []; // compared with the wrong scene
    errors.push(
      `src/main.ts did not load "${found.label}", so the picture and this report show another scene. ` +
      "It has to load the scene named by ?scene= in the page address, as the main.ts of a new project does.",
    );
  }
  return { seconds, ...seen, errors, shot };
}

/** The report as JSON: one entity or error to a line, so it is short to read and easy to grep. */
export function asJson(r: PlayReport): string {
  const fields = Object.entries(r).map(([k, v]) => {
    const list = Array.isArray(v) && v.length ? `[\n    ${v.map((x) => JSON.stringify(x)).join(",\n    ")}\n  ]` : JSON.stringify(v);
    return `  ${JSON.stringify(k)}: ${list}`;
  });
  return `{\n${fields.join(",\n")}\n}\n`;
}

/** The report for a person. */
export function asText(r: PlayReport): string {
  const lines = [`${r.ok ? "OK" : "FAILED"}  scene "${r.scene}", ${r.seconds} s played`];
  const list = (title: string, items: string[]) => {
    if (items.length) lines.push("", `${title} (${items.length})`, ...items.map((i) => `  ${i}`));
  };
  list("Missing components", r.missing.map((m) => `${m}  (npx arcade core, or bjs download ${m})`));
  list("Errors", r.errors);
  list("Warnings", r.warnings);
  list("Events", Object.entries(r.events).sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name}  ${n}`));
  list("Entities", r.entities.map((e) =>
    [e.name, e.tags.length ? `[${e.tags.join(", ")}]` : "", e.active ? "" : "(off)", e.position ? e.position.join(", ") : ""]
      .filter(Boolean).join("  ")));
  if (r.shot) lines.push("", `Picture: ${r.shot}`);
  return lines.join("\n") + "\n";
}

/** Run the command. Returns the exit code. */
export async function runPlay(args: string[], io: PlayIO = {}): Promise<number> {
  const cwd = io.cwd ?? process.cwd();
  const toStdout = process.stdout.write.bind(process.stdout);
  const out = io.out ?? ((text: string) => void toStdout(text));
  const say = io.say ?? ((line: string) => void process.stderr.write(`${line}\n`));
  const argv = mri(args, { boolean: ["json", "help"], string: ["do", "script", "shot"], alias: { h: "help" } });
  if (argv.help) {
    out(`${PLAY_HELP}\n`);
    return 0;
  }

  const report: PlayReport = {
    ok: false, scene: String(argv._[0] ?? ""), seconds: 0,
    missing: [], errors: [], warnings: [], events: {}, entities: [],
  };
  let code = 1;
  let server: ViteServer | undefined;
  const unplug = plugStdout();
  try {
    const { scene, steps, shot } = readArgs(argv, cwd);
    checkProject(cwd);
    const chrome = shot ? findChrome() : null;
    if (shot && !chrome) throw new Error(NO_CHROME);
    if (!shot) await ensureDom(() => importFrom(cwd, "jsdom"));
    server = await (shot ? openForChrome : openForNode)(cwd, say);
    const found = await findScene(server, cwd, scene, cwd);
    report.scene = found.label;
    Object.assign(report, shot ? await shoot(server, found, steps, shot, chrome!) : await playInNode(cwd, server, found, steps, io.loadTimeout ?? 5000));
    if (!Object.keys(found.scene.entities!).length) report.warnings.push("The scene has no entities, so nothing was tested.");
    report.errors = collapse(report.errors);
    report.warnings = collapse(report.warnings);
    report.ok = !report.errors.length && !report.missing.length;
    code = report.ok ? 0 : 1;
  } catch (e) {
    if (e instanceof UsageError) code = 2;
    report.errors.push(e instanceof UsageError ? e.message : errorLine(e, cwd, (x) => server?.ssrFixStacktrace(x)).replace(/^Error: /, ""));
  } finally {
    // A page Chrome left open can hold the server's sockets; do not wait for them.
    await Promise.race([server?.close(), new Promise((done) => setTimeout(done, 3000).unref())]);
    unplug();
  }

  if (argv.json) out(asJson(report));
  else if (code === 2) say(report.errors.join("\n"));
  else out(asText(report));
  return code;
}

/** Send anything the game prints to stderr, so stdout holds only the report. */
function plugStdout(): () => void {
  const real = process.stdout.write;
  process.stdout.write = process.stderr.write.bind(process.stderr) as typeof real;
  return () => {
    process.stdout.write = real;
  };
}
