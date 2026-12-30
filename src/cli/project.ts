/**
 * Loading a person's project from the `arcade` command.
 *
 * The project is TypeScript behind a Vite config, so Vite loads it: a dev
 * server in middleware mode (no port, no file watching) and `ssrLoadModule`.
 * Everything comes from the PROJECT's own node_modules, so the game and the
 * harness share one copy of `@babylonjsmarket/ecs`.
 */
import fs from "node:fs";
import { SourceMap } from "node:module";
import net from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { SceneLike } from "../testing/bootGame.js";
import { SCENE_MARK } from "./chrome.js";
import { UsageError } from "./steps.js";

type Json = Record<string, any>;

/** The few parts of a Vite dev server used here (the same from Vite 5 to 8). */
export interface ViteServer {
  ssrLoadModule(url: string): Promise<Json>;
  ssrFixStacktrace(e: Error): void;
  transformRequest(url: string): Promise<{ map?: unknown } | null>;
  listen(): Promise<unknown>;
  close(): Promise<void>;
  resolvedUrls: { local: string[] } | null;
  middlewares: { stack: { route: string; handle: (req: Json, res: Json, next: () => void) => void }[] };
}

/** The folder of an installed package, looking up from `root` as Node does. */
export function packageDir(root: string, name: string): string | null {
  let dir = path.resolve(root);
  let at = path.join(dir, "node_modules", name);
  while (!fs.existsSync(path.join(at, "package.json"))) {
    if (dir === path.dirname(dir)) return null;
    dir = path.dirname(dir);
    at = path.join(dir, "node_modules", name);
  }
  return at;
}

/** The file `import "<name>"` means, from its package.json. */
export function entryFile(dir: string): string {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")) as Json;
  let main = pkg.exports?.["."] ?? pkg.exports;
  while (main && typeof main === "object") main = main.import ?? main.node ?? main.default;
  return path.join(dir, main ?? pkg.module ?? pkg.main ?? "index.js");
}

/** `import(name)` as if from inside the project. */
export async function importFrom(root: string, name: string): Promise<Json> {
  const dir = packageDir(root, name);
  if (!dir) throw new Error(`${name} is not installed in ${root}. Run \`npm install\` there first.`);
  return import(/* @vite-ignore */ pathToFileURL(entryFile(dir)).href);
}

/** Vite's own chatter must not land on stdout, where the JSON goes. */
export function quietLogger(say: (line: string) => void): Json {
  const warned = new Set<string>();
  return {
    hasWarned: false,
    info: () => {},
    warn: (m: string) => say(m),
    warnOnce: (m: string) => {
      if (!warned.has(m)) say(m);
      warned.add(m);
    },
    error: (m: string) => say(m),
    clearScreen: () => {},
    hasErrorLogged: () => false,
  };
}

/**
 * Our packages go through Vite, not Node: their files import each other without
 * extensions, which Node will not load.
 */
const OURS = /^@babylonjsmarket\//;

/** Milliseconds on a clock no game timer can touch. */
export const realNow = (): number => process.uptime() * 1000;
let loadedAt = 0;
/** When Vite was last asked for a module, on `realNow`. */
export const lastLoad = (): number => loadedAt;

/**
 * In Node, `solid-js` means its server build, which throws as soon as a HUD
 * tries to draw. Hand out the browser build instead: there is a page here.
 */
export function solidForThePage(root: string): Json {
  const dir = packageDir(root, "solid-js");
  return {
    name: "arcade-play",
    enforce: "pre",
    config(config: Json) {
      // No pre-bundling: it is for browsers, is slow, and would write into the
      // cache a running `npm run dev` is using.
      config.optimizeDeps = { noDiscovery: true, include: [] };
      return { ssr: { noExternal: [OURS, /^solid-js/] } };
    },
    transform() {
      loadedAt = realNow();
    },
    resolveId(id: string) {
      loadedAt = realNow();
      const sub = /^solid-js(\/web|\/store)?$/.exec(id);
      if (!sub || !dir) return null;
      const file = path.join(dir, sub[1] ?? "", "dist", "dev.js");
      return fs.existsSync(file) ? file : null;
    },
  };
}

/** Is this folder an arcade project? Says what is wrong if not. */
export function checkProject(root: string): void {
  for (const file of ["package.json", "src/registry.ts", "src/scenes/index.ts"]) {
    if (!fs.existsSync(path.join(root, file))) {
      throw new UsageError(`No ${file} in ${root}. Run this inside a project made by \`npm create @babylonjsmarket/arcade\`.`);
    }
  }
}

/** A Vite that only loads modules: no port, no watching, no pre-bundling. */
export async function openForNode(root: string, say: (line: string) => void): Promise<ViteServer> {
  const vite = await importFrom(root, "vite");
  return vite.createServer({
    root,
    appType: "custom",
    clearScreen: false,
    customLogger: quietLogger(say),
    plugins: [solidForThePage(root)],
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
}

const freePort = () =>
  new Promise<number>((done, fail) => {
    const probe = net.createServer().once("error", fail);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => done(port));
    });
  });

/** The project's dev server on a free port, exactly as `npm run dev` sets it up. */
export async function openForChrome(root: string, say: (line: string) => void): Promise<ViteServer> {
  const vite = await importFrom(root, "vite");
  const server: ViteServer = await vite.createServer({
    root,
    clearScreen: false,
    customLogger: quietLogger(say),
    ssr: { noExternal: [OURS] }, // for findScene; the page itself is not affected
    server: { port: await freePort(), strictPort: true, host: "127.0.0.1", open: false },
  });
  return server;
}

/** Answer `url` with this scene, ahead of everything else the server does. */
export function serveScene(server: ViteServer, url: string, scene: SceneLike): void {
  server.middlewares.stack.unshift({
    route: "",
    handle: (req, res, next) => {
      if (String(req.url).split("?")[0] !== url) return next();
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ ...scene, [SCENE_MARK]: true }));
    },
  });
}

/**
 * Chrome counts lines in the JavaScript Vite served. Turn `(src/a.ts:14:20)`
 * at the end of an error back into the line of the TypeScript file.
 */
export async function toSourceLines(server: ViteServer, errors: string[]): Promise<string[]> {
  return Promise.all(errors.map(async (text) => {
    const m = /\((src\/[^()]+):(\d+):(\d+)\)$/.exec(text);
    if (!m) return text;
    const served = await server.transformRequest(`/${m[1]}`).catch(() => null);
    const at = served?.map ? new SourceMap(served.map as never).findEntry(Number(m[2]) - 1, Number(m[3]) - 1) : null;
    // Without a map the line would be a wrong one, so name only the file.
    const line = at && "originalLine" in at ? `:${Number(at.originalLine) + 1}` : "";
    return `${text.slice(0, m.index)}(${m[1]}${line})`;
  }));
}

export interface FoundScene {
  /** What to call it in the report. */
  label: string;
  scene: SceneLike;
  /** True when the game opens on it by itself. */
  isDefault: boolean;
}

/** A name in SCENES, a game in public/games, or a path to a scene JSON. */
export async function findScene(server: ViteServer, root: string, wanted: string | undefined, cwd: string): Promise<FoundScene> {
  const found = await lookUpScene(server, root, wanted, cwd);
  // Without this, any other JSON (or a misspelled key) plays as an empty world and passes.
  const { entities } = (found.scene ?? {}) as Json;
  if (!entities || typeof entities !== "object" || Array.isArray(entities)) {
    throw new UsageError(`${found.label} is not a scene: it needs "entities": { "<name>": { "components": { … } } }.`);
  }
  return found;
}

async function lookUpScene(server: ViteServer, root: string, wanted: string | undefined, cwd: string): Promise<FoundScene> {
  const { SCENES = {}, DEFAULT_SCENE } = await server.ssrLoadModule("/src/scenes/index.ts");
  const label = wanted ?? DEFAULT_SCENE;
  if (Object.hasOwn(SCENES, label)) return { label, scene: SCENES[label], isDefault: label === DEFAULT_SCENE };

  const paths = [path.resolve(cwd, String(label)), path.join(root, "public", "games", String(label), "scene.json")];
  const file = paths.find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
  if (!file) {
    throw new UsageError(`No scene "${label}". Scenes here: ${Object.keys(SCENES).join(", ") || "none"}. A path to a scene JSON works too.`);
  }
  try {
    return { label, scene: JSON.parse(fs.readFileSync(file, "utf8")), isDefault: false };
  } catch (e) {
    throw new UsageError(`${label} is not a scene JSON: ${(e as Error).message}`);
  }
}

/** Files the scene points at (`/models/ship.glb`) that are not in `public/`. */
export function missingFiles(root: string, scene: SceneLike): string[] {
  const found = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === "string") {
      if (/^\/[^/?#:][^?#]*\.[a-z0-9]{2,5}$/i.test(v) && !fs.existsSync(path.join(root, "public", v))) found.add(v);
    } else if (v && typeof v === "object") {
      Object.values(v).forEach(walk);
    }
  };
  walk(scene.entities);
  return [...found];
}
