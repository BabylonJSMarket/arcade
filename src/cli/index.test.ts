import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PACKAGE_ROOT = path.resolve(__dirname, "..", "..");
const CLI_PATH = path.join(PACKAGE_ROOT, "dist", "cli", "index.js");

// The scaffold downloads the core components into src/components. Tests never
// touch the network: in the monorepo they copy from the local CodeLibrary
// (ARCADE_CORE_FROM), and anywhere else they point the download at a closed
// local port, which exercises the "could not download" path instead.
const LIBRARY_DIR = path.resolve(PACKAGE_ROOT, "..", "..", "CodeLibrary");
const HAVE_LIBRARY = fs.existsSync(path.join(LIBRARY_DIR, "Components"));
const UNREACHABLE_API = "http://127.0.0.1:9";
const CORE_ENV: Record<string, string> = HAVE_LIBRARY
  ? { ARCADE_CORE_FROM: LIBRARY_DIR }
  : { BJS_API_URL: UNREACHABLE_API };

interface RunResult {
  stdout: string;
  stderr: string;
  code: number;
}

async function runCli(
  args: string[],
  cwd: string,
  extraEnv: Record<string, string> = CORE_ENV,
): Promise<RunResult> {
  try {
    const env: NodeJS.ProcessEnv = { ...process.env, CI: "true", ...extraEnv };
    // An explicit env for one run replaces the default core source entirely.
    if (extraEnv !== CORE_ENV) {
      if (!("ARCADE_CORE_FROM" in extraEnv)) delete env.ARCADE_CORE_FROM;
    }
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [CLI_PATH, ...args],
      { cwd, env },
    );
    return { stdout, stderr, code: 0 };
  } catch (err) {
    const e = err as NodeJS.ErrnoException & {
      stdout?: string;
      stderr?: string;
      code?: number;
    };
    return {
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? "",
      code: typeof e.code === "number" ? e.code : 1,
    };
  }
}

describe("arcade CLI", () => {
  let tmpDir: string;

  beforeAll(async () => {
    if (!fs.existsSync(CLI_PATH)) {
      await execFileAsync("npm", ["run", "build"], {
        cwd: PACKAGE_ROOT,
        env: { ...process.env, CI: "true" },
      });
    }
    expect(fs.existsSync(CLI_PATH)).toBe(true);
  }, 120_000);

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arcade-cli-test-"));
  });

  afterEach(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  describe("--help", () => {
    it("prints usage and exits 0", async () => {
      const { stdout, code } = await runCli(["--help"], tmpDir);
      expect(code).toBe(0);
      expect(stdout).toContain("Usage: arcade init");
    });

    it("describes the multigame arcade scaffold (no template choice)", async () => {
      const { stdout } = await runCli(["--help"], tmpDir);
      expect(stdout).toContain("arcade room");
      expect(stdout).not.toContain("--template");
    });

    it("documents the @babylonjsmarket/ecs + arcade stack", async () => {
      const { stdout } = await runCli(["--help"], tmpDir);
      expect(stdout).toContain("@babylonjsmarket/ecs");
      expect(stdout).toContain("@babylonjsmarket/arcade");
    });
  });

  // The scaffold is a single multigame arcade — no template flag. It ships:
  //   src/main.ts             — tiny boot (loads the default scene)
  //   src/scenes/index.ts     — the scene map (the multigame seam)
  //   src/scenes/arcade-room.ts — the starter room scene (pure data)
  //   src/registry.ts         — shared component resolvers
  // Plus the standard package.json/vite.config.js/tsconfig.json/index.html/README/.gitignore.
  const COMMON_FILES = [
    "package.json",
    "vite.config.js",
    "tsconfig.json",
    "index.html",
    "src/main.ts",
    "src/scenes/index.ts",
    "src/scenes/arcade-room.ts",
    "src/registry.ts",
    "src/vite-env.d.ts",
    "README.md",
    ".gitignore",
  ];

  describe("scaffold", () => {
    const dir = "my-arcade";

    it("creates every expected file", async () => {
      const { code } = await runCli([dir, "--overwrite"], tmpDir);
      expect(code).toBe(0);
      const projectRoot = path.join(tmpDir, dir);
      for (const file of COMMON_FILES) {
        expect(
          fs.existsSync(path.join(projectRoot, file)),
          `expected ${file} to exist in the arcade scaffold`,
        ).toBe(true);
      }
      // No legacy single-scene layout the old CLI used.
      expect(fs.existsSync(path.join(projectRoot, "src", "scene.ts"))).toBe(false);
    }, 60_000);

    it("generates a package.json with the expected name, type, and dependencies", async () => {
      await runCli([dir, "--overwrite"], tmpDir);
      const pkg = JSON.parse(
        fs.readFileSync(path.join(tmpDir, dir, "package.json"), "utf-8"),
      );
      expect(pkg.name).toBe(dir);
      expect(pkg.type).toBe("module");
      expect(pkg.scripts.dev).toBe("vite");
      expect(pkg.scripts.build).toContain("vite build");
      expect(pkg.scripts.preview).toBe("vite preview");
      expect(pkg.dependencies).toMatchObject({
        "@babylonjsmarket/ecs": expect.any(String),
        "@babylonjsmarket/arcade": expect.any(String),
        // viz must be a real dep: main.ts boots arcade/viz, which pulls in
        // @babylonjsmarket/viz + every component panel. Without it a fresh
        // scaffold fails to load (the panels' viz imports go unresolved).
        "@babylonjsmarket/viz": expect.any(String),
        "@babylonjs/core": expect.any(String),
        // NeonSign's downloaded adapter plugin extrudes text with earcut.
        earcut: expect.any(String),
      });
    }, 60_000);

    it("ships `npm test`: a vitest script, vitest devDep, and an example test", async () => {
      await runCli([dir, "--overwrite"], tmpDir);
      const root = path.join(tmpDir, dir);
      const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf-8"));
      expect(pkg.scripts.test).toBe("vitest run");
      expect(pkg.devDependencies.vitest).toMatch(/^\^4\./);
      const testTs = fs.readFileSync(path.join(root, "src", "scenes", "scenes.test.ts"), "utf-8");
      // Plays the default scene on the headless harness: no GPU, no browser.
      expect(testTs).toContain("import { bootGame } from '@babylonjsmarket/arcade/testing'");
      expect(testTs).toContain("import { SCENES, DEFAULT_SCENE } from './index'");
      expect(testTs).toContain("game.dispose()");
      // bootGame and `arcade play` run the game in jsdom.
      expect(pkg.devDependencies.jsdom).toMatch(/^\^27\./);
      expect(pkg.scripts.play).toBe("arcade play");
      // Vitest reads `@vitest-environment <name>` from ANY comment in the file,
      // so a prose mention would silently change where this test runs.
      expect(testTs).not.toContain("@vitest-environment");
    }, 60_000);

    it("installs clean: no parse5 7 (high advisory), and a ruling on fsevents' install script", async () => {
      await runCli([dir, "--overwrite"], tmpDir);
      const pkg = JSON.parse(fs.readFileSync(path.join(tmpDir, dir, "package.json"), "utf-8"));
      expect(pkg.overrides).toEqual({ "babel-plugin-jsx-dom-expressions": { parse5: "^8.1.1" } });
      expect(pkg.allowScripts).toEqual({ fsevents: false });
    }, 60_000);

    it("pins vite 8 + typescript 6 with a vite-8-ready solid plugin", async () => {
      await runCli([dir, "--overwrite"], tmpDir);
      const root = path.join(tmpDir, dir);
      const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf-8"));
      expect(pkg.devDependencies.vite).toMatch(/^\^8\./);
      expect(pkg.devDependencies.typescript).toMatch(/^~6\.0\./);
      expect(pkg.devDependencies["vite-plugin-solid"]).toBe("^2.11.14");
      expect(pkg.devDependencies.eslint).toMatch(/^\^10\./);
      const viteConfig = fs.readFileSync(path.join(root, "vite.config.js"), "utf-8");
      // Vite 8 transforms with oxc; an `esbuild` key only earns a warning.
      expect(viteConfig).not.toMatch(/^\s*esbuild:/m);
      expect(viteConfig).toContain("build: { target: 'esnext' }");
      // Tests run in Node (bootGame brings its own page) and inline our packages,
      // whose dist uses extensionless imports Node's ESM loader can't follow.
      expect(viteConfig).toContain("environment: 'node'");
      expect(viteConfig).toContain("inline: [/@babylonjsmarket\\//]");
    }, 60_000);

    it("ships a tiny main.ts that loads the default scene (and honors ?scene=)", async () => {
      await runCli([dir, "--overwrite"], tmpDir);
      const mainTs = fs.readFileSync(
        path.join(tmpDir, dir, "src", "main.ts"),
        "utf-8",
      );
      expect(mainTs).toContain("from '@babylonjsmarket/arcade'");
      expect(mainTs).toContain("from '@babylonjsmarket/ecs/babylon'");
      expect(mainTs).toContain("mountArcadeViz");
      // The Esc gear/FPS menu + themed panels come from the viz renderer; the
      // scaffold must mount it (and pull a theme) or panels render bare.
      expect(mainTs).toContain("mountViz");
      expect(mainTs).toContain("import('@babylonjsmarket/viz/solid')");
      expect(mainTs).toContain("@babylonjsmarket/viz/themes/");
      // …but only in dev. The panels load through dynamic imports inside the
      // DEV check, which a production build drops; one static import of a viz
      // package would put the debug UI in front of players.
      expect(mainTs).toContain("if (import.meta.env.DEV) {");
      expect(mainTs).toContain("import('@babylonjsmarket/arcade/viz')");
      expect(mainTs).not.toMatch(/^import [^\n]*'@babylonjsmarket\/(arcade\/)?viz[/']/m);
      // The key-hint box is for players: it comes from the package root, so it
      // stays in production without the viz barrel.
      expect(mainTs).toMatch(/^import \{[^}]*mountControlsHud[^}]*\} from '@babylonjsmarket\/arcade'$/m);
      // The hotkeys the comments promise are the ones viz hands out.
      expect(mainTs).toContain("F1 Entities");
      expect(mainTs).not.toMatch(/` for Entities|F4 for/);
      expect(mainTs).toContain("from './scenes'");
      expect(mainTs).toContain("from './registry'");
      // Core symbols come from the downloaded components, not the package.
      expect(mainTs).toContain(
        "import { CabinetLinkEvents } from './components/CabinetLink/CabinetLink.events'",
      );
      expect(mainTs).not.toMatch(/CabinetLinkEvents[^\n]*from '@babylonjsmarket\/arcade'/);
      expect(mainTs).toContain("loadScene(scene");
      // ?scene=<url> override — how `bjs download` previews a downloaded asset.
      expect(mainTs).toContain("loadSceneFromUrl");
      expect(mainTs).toContain("'scene'");
    }, 60_000);

    it("ships a scenes/index.ts exposing the scene map (multigame seam)", async () => {
      await runCli([dir, "--overwrite"], tmpDir);
      const indexTs = fs.readFileSync(
        path.join(tmpDir, dir, "src", "scenes", "index.ts"),
        "utf-8",
      );
      expect(indexTs).toContain("export const SCENES");
      expect(indexTs).toContain("DEFAULT_SCENE");
      expect(indexTs).toContain("'arcade-room'");
      expect(indexTs).toContain("from './arcade-room'");
    }, 60_000);

    it("ships a registry.ts that auto-discovers downloaded components", async () => {
      await runCli([dir, "--overwrite"], tmpDir);
      const registryTs = fs.readFileSync(
        path.join(tmpDir, dir, "src", "registry.ts"),
        "utf-8",
      );
      expect(registryTs).toContain("export const REGISTRY");
      // Auto-glob: components dropped by `bjs download` into
      // src/components/<Name>/<Name>.ts are registered with zero manual wiring,
      // and a legacy src/Components/ still is.
      expect(registryTs).toContain("'./components/*/*.ts'");
      expect(registryTs).toContain("'./Components/*/*.ts'");
      // ONE glob call for both spellings: two calls each match the same files
      // on a case-insensitive disk and bundle every component twice.
      expect(registryTs).not.toContain("import.meta.glob('./Components/*/*.ts')");
      expect(registryTs).not.toContain("import.meta.glob('./components/*/*.ts')");
      // Downloaded tests never become production chunks.
      expect(registryTs).toContain("'!**/*.test.ts'");
      // Debugger panels register in dev only.
      expect(registryTs).toMatch(/import\.meta\.env\.DEV\s*\?\s*import\.meta\.glob\(\[/);
      // No hand-maintained literal object body to keep in sync.
      expect(registryTs).not.toContain("export const REGISTRY = {}");
    }, 60_000);

    it("keeps tests out of tsc, so a download's tests can't fail `npm run build`", async () => {
      await runCli([dir, "--overwrite"], tmpDir);
      const tsconfig = JSON.parse(
        fs.readFileSync(path.join(tmpDir, dir, "tsconfig.json"), "utf-8"),
      );
      expect(tsconfig.include).toEqual(["src"]);
      expect(tsconfig.exclude).toEqual(["src/**/*.test.ts", "src/**/*.test.tsx"]);
      // Still the strict settings a reader's own code is held to.
      expect(tsconfig.compilerOptions.strict).toBe(true);
      expect(tsconfig.compilerOptions.noUnusedLocals).toBe(true);
    }, 60_000);
  });

  describe("arcade-room scene content", () => {
    it("includes a textured carpet floor, walls, cabinets, lighting, and a walk camera", async () => {
      await runCli(["my-arcade", "--overwrite"], tmpDir);
      const sceneTs = fs.readFileSync(
        path.join(tmpDir, "my-arcade", "src", "scenes", "arcade-room.ts"),
        "utf-8",
      );
      expect(sceneTs).toContain("export const ARCADE_ROOM");
      expect(sceneTs).toMatch(/entities\s*:/);
      // Textured PBR floor — the capability the arcade package adds.
      expect(sceneTs).toContain("Floor");
      expect(sceneTs).toContain("albedoTexture");
      // Assets are pulled locally via `bjs download` — no remote host dependency.
      expect(sceneTs).not.toContain("babylonjsgames.com");
      expect(sceneTs).toContain("/arcade/");
      // Room shell + cabinets + first-person walk camera.
      for (const wall of ["Wall_N", "Wall_S", "Wall_E", "Wall_W"]) {
        expect(sceneTs).toContain(wall);
      }
      expect(sceneTs).toContain("Cabinet_1");
      expect(sceneTs).toContain("FirstPersonCamera");
    }, 60_000);
  });

  describe("--demo (renderer-adapter comparison)", () => {
    const dir = "my-demo";

    it("documents the --demo flag in --help", async () => {
      const { stdout } = await runCli(["--help"], tmpDir);
      expect(stdout).toContain("--demo");
    });

    it("scaffolds the comparison scene instead of the arcade room", async () => {
      const { code } = await runCli([dir, "--demo", "--overwrite"], tmpDir);
      expect(code).toBe(0);
      const root = path.join(tmpDir, dir);
      expect(fs.existsSync(path.join(root, "src", "scenes", "compare.ts"))).toBe(true);
      // The demo replaces the arcade room.
      expect(fs.existsSync(path.join(root, "src", "scenes", "arcade-room.ts"))).toBe(false);
    }, 60_000);

    it("adds the Three (Rapier) + Babylon Lite engine deps", async () => {
      await runCli([dir, "--demo", "--overwrite"], tmpDir);
      const pkg = JSON.parse(fs.readFileSync(path.join(tmpDir, dir, "package.json"), "utf-8"));
      expect(pkg.dependencies).toMatchObject({
        "@babylonjs/lite": expect.any(String),
        "@dimforge/rapier3d-compat": expect.any(String),
      });
      // three loads from a CDN (import map); only its types are local.
      expect(pkg.devDependencies).toMatchObject({ "@types/three": expect.any(String) });
    }, 60_000);

    it("boots all three adapters into three labelled canvases", async () => {
      await runCli([dir, "--demo", "--overwrite"], tmpDir);
      const root = path.join(tmpDir, dir);
      const mainTs = fs.readFileSync(path.join(root, "src", "main.ts"), "utf-8");
      expect(mainTs).toContain("from '@babylonjsmarket/ecs/babylon'");
      expect(mainTs).toContain("from '@babylonjsmarket/ecs/three'");
      expect(mainTs).toContain("from '@babylonjsmarket/ecs/babylon-lite'");
      const html = fs.readFileSync(path.join(root, "index.html"), "utf-8");
      for (const id of ["cv-babylon", "cv-three", "cv-lite"]) {
        expect(html).toContain(`id="${id}"`);
      }
      // Three's runtime import resolves via the import map (CDN).
      expect(html).toContain("importmap");
      expect(html).toContain("esm.sh/three");
    }, 60_000);

    it("extends vite dedupe/optimize for the extra engines", async () => {
      await runCli([dir, "--demo", "--overwrite"], tmpDir);
      const vite = fs.readFileSync(path.join(tmpDir, dir, "vite.config.js"), "utf-8");
      expect(vite).toContain("@dimforge/rapier3d-compat");
      expect(vite).toContain("@babylonjs/lite");
      // It runs ThreeAdapter, so ecs must not be pre-bundled (see --renderer three); Babylon still is.
      expect(vite).toMatch(/exclude: \[[^\]]*'@babylonjsmarket\/ecs'/);
      expect(vite).toContain("include: ['@babylonjs/core'");
      const main = fs.readFileSync(path.join(tmpDir, dir, "src", "main.ts"), "utf-8");
      expect(main).toContain(".get('scene')"); // `arcade play <scene> --shot` opens it that way
    }, 60_000);
  });

  // Plugins come only from the downloaded components' adapter/register.ts
  // files (the core set's included). No renderer's main.ts names a Babylon
  // plugin or the old arcade/babylon entry, which no longer carries them.
  function expectPluginsFromComponents(main: string): void {
    expect(main).not.toMatch(/registerBabylon\w+|registerArcadePlugins/);
    expect(main).not.toContain("@babylonjsmarket/arcade/babylon");
    expect(main).toContain("'./components/*/adapter/register.ts'");
    // Adapter construction, one blank line, then the auto-wire comment.
    expect(main).toMatch(/Adapter\(\)\n\n\/\/ Auto-wire adapter plugins/);
  }

  describe("--renderer (engine choice)", () => {
    it("documents --renderer in --help", async () => {
      const { stdout } = await runCli(["--help"], tmpDir);
      expect(stdout).toContain("--renderer");
      expect(stdout).toContain("babylon-lite");
      expect(stdout).toContain("three");
    });

    it("defaults to Babylon (Havok) with no flag", async () => {
      await runCli(["d", "--overwrite"], tmpDir);
      const main = fs.readFileSync(path.join(tmpDir, "d", "src", "main.ts"), "utf-8");
      expect(main).toContain("new BabylonAdapter()");
      expect(main).toContain("from '@babylonjsmarket/ecs/babylon'");
      // The core components' plugins (NeonSign's text, Physics' casts, …)
      // arrive with the downloaded components and the auto-wire installs them.
      expectPluginsFromComponents(main);
      const pkg = JSON.parse(fs.readFileSync(path.join(tmpDir, "d", "package.json"), "utf-8"));
      expect(pkg.dependencies).toHaveProperty("@babylonjs/core");
      expect(pkg.dependencies).toHaveProperty("@babylonjs/havok");
    }, 60_000);

    it("--renderer three wires the Three adapter + Rapier + a three import map", async () => {
      await runCli(["d", "--renderer", "three", "--overwrite"], tmpDir);
      const root = path.join(tmpDir, "d");
      const main = fs.readFileSync(path.join(root, "src", "main.ts"), "utf-8");
      expect(main).toContain("new ThreeAdapter()");
      expect(main).toContain("from '@babylonjsmarket/ecs/three'");
      expect(main).not.toContain("BabylonAdapter");
      expectPluginsFromComponents(main);
      const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf-8"));
      expect(pkg.dependencies).toHaveProperty("@dimforge/rapier3d-compat");
      // Three itself is CDN-loaded, but the downloaded core plugins import
      // @babylonjs/core (each registrar skips a non-Babylon adapter), so it
      // must resolve for tsc and Vite.
      expect(pkg.dependencies).toHaveProperty("@babylonjs/core");
      expect(pkg.dependencies).toHaveProperty("earcut");
      expect(pkg.devDependencies).toHaveProperty("@types/three");
      const html = fs.readFileSync(path.join(root, "index.html"), "utf-8");
      expect(html).toContain("esm.sh/three");
      const vite = fs.readFileSync(path.join(root, "vite.config.js"), "utf-8");
      expect(vite).toContain("@dimforge/rapier3d-compat");
      // Vite 8 pre-bundling ecs breaks ThreeAdapter's @vite-ignore three/addons imports.
      expect(vite).toMatch(/exclude: \[[^\]]*'@babylonjsmarket\/ecs'/);
      expect(vite).not.toContain("include: ['@babylonjs/core'");
    }, 60_000);

    it("--renderer babylon-lite wires the Lite adapter + Havok, no three import map", async () => {
      await runCli(["d", "--renderer", "babylon-lite", "--overwrite"], tmpDir);
      const root = path.join(tmpDir, "d");
      const main = fs.readFileSync(path.join(root, "src", "main.ts"), "utf-8");
      expect(main).toContain("new BabylonLiteAdapter()");
      expect(main).toContain("from '@babylonjsmarket/ecs/babylon-lite'");
      expectPluginsFromComponents(main);
      const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf-8"));
      expect(pkg.dependencies).toHaveProperty("@babylonjs/lite");
      expect(pkg.dependencies).toHaveProperty("@babylonjs/havok");
      const html = fs.readFileSync(path.join(root, "index.html"), "utf-8");
      expect(html).not.toContain("esm.sh/three");
    }, 60_000);

    it("rejects an unknown --renderer without scaffolding", async () => {
      const { code } = await runCli(["d", "--renderer", "unreal", "--overwrite"], tmpDir);
      expect(code).not.toBe(0);
      expect(fs.existsSync(path.join(tmpDir, "d", "package.json"))).toBe(false);
    }, 60_000);
  });

  describe("--kind (game vs arcade)", () => {
    it("documents --kind in --help", async () => {
      const { stdout } = await runCli(["--help"], tmpDir);
      expect(stdout).toContain("--kind");
      expect(stdout).toContain("game");
      expect(stdout).toContain("arcade");
    });

    it("defaults to the arcade room (no flag) — the multigame seam", async () => {
      await runCli(["d", "--overwrite"], tmpDir);
      const root = path.join(tmpDir, "d");
      expect(fs.existsSync(path.join(root, "src", "scenes", "arcade-room.ts"))).toBe(true);
      expect(fs.existsSync(path.join(root, "src", "scenes", "game.ts"))).toBe(false);
      const idx = fs.readFileSync(path.join(root, "src", "scenes", "index.ts"), "utf-8");
      expect(idx).toContain("ARCADE_ROOM");
      expect(idx).toContain("'arcade-room'");
    }, 60_000);

    it("--kind game scaffolds a single starter game scene instead of the room", async () => {
      const { code } = await runCli(["d", "--kind", "game", "--overwrite"], tmpDir);
      expect(code).toBe(0);
      const root = path.join(tmpDir, "d");
      // The single game replaces the arcade room.
      expect(fs.existsSync(path.join(root, "src", "scenes", "game.ts"))).toBe(true);
      expect(fs.existsSync(path.join(root, "src", "scenes", "arcade-room.ts"))).toBe(false);

      const sceneTs = fs.readFileSync(path.join(root, "src", "scenes", "game.ts"), "utf-8");
      expect(sceneTs).toContain("export const GAME");
      expect(sceneTs).toMatch(/entities\s*:/);
      expect(sceneTs).toContain("Hero");
      expect(sceneTs).toContain("ArcCamera");
      // The single game is asset-free (no remote streaming, no cabinets).
      expect(sceneTs).not.toContain("babylonjsgames.com");
      expect(sceneTs).not.toContain("Cabinet");

      const idx = fs.readFileSync(path.join(root, "src", "scenes", "index.ts"), "utf-8");
      expect(idx).toContain("GAME");
      expect(idx).toContain("DEFAULT_SCENE");
      expect(idx).toContain("'game'");

      // Shared framework wiring is identical to the arcade kind.
      expect(fs.existsSync(path.join(root, "src", "registry.ts"))).toBe(true);
      // main.ts (shared by both kinds) imports GAMES from ./games, so a single
      // game needs the (empty) games registry too or `tsc` fails.
      expect(fs.existsSync(path.join(root, "src", "games", "index.ts"))).toBe(true);
      expect(fs.existsSync(path.join(root, "src", "scenes", "scenes.test.ts"))).toBe(true);
      const main = fs.readFileSync(path.join(root, "src", "main.ts"), "utf-8");
      expect(main).toContain("new BabylonAdapter()");
    }, 60_000);

    it("--kind arcade is explicit-equivalent to the default", async () => {
      await runCli(["d", "--kind", "arcade", "--overwrite"], tmpDir);
      const root = path.join(tmpDir, "d");
      expect(fs.existsSync(path.join(root, "src", "scenes", "arcade-room.ts"))).toBe(true);
      expect(fs.existsSync(path.join(root, "src", "scenes", "game.ts"))).toBe(false);
    }, 60_000);

    it("--kind game composes with --renderer three", async () => {
      await runCli(["d", "--kind", "game", "--renderer", "three", "--overwrite"], tmpDir);
      const root = path.join(tmpDir, "d");
      expect(fs.existsSync(path.join(root, "src", "scenes", "game.ts"))).toBe(true);
      const main = fs.readFileSync(path.join(root, "src", "main.ts"), "utf-8");
      expect(main).toContain("new ThreeAdapter()");
    }, 60_000);

    it("the game README reflects the single-game kind", async () => {
      await runCli(["d", "--kind", "game", "--overwrite"], tmpDir);
      const readme = fs.readFileSync(path.join(tmpDir, "d", "README.md"), "utf-8");
      expect(readme).toContain("src/scenes/game.ts");
      expect(readme).not.toContain("row of\ncabinets");
      // The real dev hotkeys, and the production build that drops them.
      expect(readme).toContain("`F1`\nEntities, `F2` EventBus, `F3` State Stepper");
      expect(readme).not.toContain("`F4`");
      expect(readme).toContain("npm run build");
      expect(readme).toContain("npm run preview");
    }, 60_000);

    it("rejects an unknown --kind without scaffolding", async () => {
      const { code } = await runCli(["d", "--kind", "platformer", "--overwrite"], tmpDir);
      expect(code).not.toBe(0);
      expect(fs.existsSync(path.join(tmpDir, "d", "package.json"))).toBe(false);
    }, 60_000);
  });

  describe("core components (downloaded at create time)", () => {
    const listFiles = (dir: string): string[] =>
      fs.existsSync(dir)
        ? fs.readdirSync(dir, { recursive: true, withFileTypes: true })
            .filter((e) => e.isFile())
            .map((e) => path.relative(dir, path.join(e.parentPath, e.name)))
        : [];

    it.skipIf(!HAVE_LIBRARY)("copies the core set into src/components, runtime files only", async () => {
      const { code, stdout } = await runCli(["d", "--overwrite"], tmpDir);
      expect(code).toBe(0);
      expect(stdout).toMatch(/Added \d+ core components to src\/components/);
      const comps = path.join(tmpDir, "d", "src", "components");
      // What the starter scenes and main.ts name.
      for (const rel of [
        "MeshPrimitive/MeshPrimitive.ts",
        "DirectionalLight/DirectionalLight.ts",
        "FirstPersonCamera/FirstPersonCamera.ts",
        "NeonSign/NeonSign.ts",
        "NeonSign/adapter/register.ts",
        "CabinetLink/CabinetLink.events.ts",
        "ArcCamera/ArcCamera.ts",
      ]) {
        expect(fs.existsSync(path.join(comps, rel)), rel).toBe(true);
      }
      // Tests, panels and viz never land in a project (they break its tsc).
      const files = listFiles(comps);
      expect(files.filter((f) => /\.(test|spec)\.|\.(panel|viz)\.tsx?$/.test(f))).toEqual([]);
      // Only builtin + free components: nothing from the paid catalogue.
      expect(fs.existsSync(path.join(comps, "PokerAI"))).toBe(false);
      // A shared helper a core component imports from outside its folder.
      expect(fs.existsSync(path.join(tmpDir, "d", "src", "inputEvents.ts"))).toBe(true);
    }, 60_000);

    it("--no-core skips the download and says how to get it", async () => {
      const { code, stdout } = await runCli(["d", "--no-core", "--overwrite"], tmpDir);
      expect(code).toBe(0);
      expect(fs.existsSync(path.join(tmpDir, "d", "src", "components"))).toBe(false);
      expect(stdout).toContain("npx arcade core");
    }, 60_000);

    it("a failed download still scaffolds, and prints the next step", async () => {
      const { code, stdout } = await runCli(["d", "--overwrite"], tmpDir, {
        BJS_API_URL: UNREACHABLE_API,
      });
      expect(code).toBe(0);
      expect(fs.existsSync(path.join(tmpDir, "d", "src", "main.ts"))).toBe(true);
      expect(stdout).toContain("Could not download the core components");
      expect(stdout).toContain("npx arcade core");
    }, 60_000);

    it.skipIf(!HAVE_LIBRARY)("`arcade core <dir>` fills in a project, and never overwrites", async () => {
      await runCli(["d", "--no-core", "--overwrite"], tmpDir);
      const root = path.join(tmpDir, "d");
      const first = await runCli(["core", "d"], tmpDir);
      expect(first.code).toBe(0);
      const mp = path.join(root, "src", "components", "MeshPrimitive", "MeshPrimitive.ts");
      expect(fs.existsSync(mp)).toBe(true);
      fs.writeFileSync(mp, "// edited\n");
      const again = await runCli(["core", "d"], tmpDir);
      expect(again.code).toBe(0);
      expect(again.stdout).toContain("already in src/components");
      expect(fs.readFileSync(mp, "utf-8")).toBe("// edited\n");
    }, 60_000);

    it("`arcade core` outside a project fails clearly", async () => {
      const { code, stdout, stderr } = await runCli(["core"], tmpDir);
      expect(code).not.toBe(0);
      expect(stdout + stderr).toContain("No package.json");
    }, 60_000);
  });

  describe("files for AI tools", () => {
    const SKILLS = [".claude/skills/babylonjsmarket", ".agents/skills/babylonjsmarket"];

    it.each(["arcade", "game", "demo"])("a new %s has AGENTS.md, both skill folders and no CLAUDE.md", async (kind) => {
      const flags = kind === "demo" ? ["--demo"] : ["--kind", kind];
      const { code } = await runCli(["d", "--no-core", "--overwrite", ...flags], tmpDir);
      expect(code).toBe(0);
      const root = path.join(tmpDir, "d");
      const agents = fs.readFileSync(path.join(root, "AGENTS.md"));
      expect(agents.length).toBeGreaterThan(500);
      expect(agents.length).toBeLessThanOrEqual(8 * 1024);
      for (const dir of SKILLS) {
        expect(fs.existsSync(path.join(root, dir, "SKILL.md")), dir).toBe(true);
        expect(fs.readdirSync(path.join(root, dir, "references")).length, dir).toBeGreaterThan(5);
      }
      expect(fs.existsSync(path.join(root, "CLAUDE.md"))).toBe(false);
    }, 60_000);

    it("`arcade agents` refreshes an older project and leaves edited files alone", async () => {
      const root = path.join(tmpDir, "old");
      fs.mkdirSync(root);
      const missing = await runCli(["agents", "old"], tmpDir);
      expect(missing.code).toBe(1);
      fs.writeFileSync(path.join(root, "package.json"), "{}");
      fs.writeFileSync(path.join(root, "CLAUDE.md"), "# Mine\n");

      const first = await runCli(["agents", "old"], tmpDir);
      expect(first.code).toBe(0);
      expect(first.stdout).toContain("Added:");
      expect(first.stdout).toContain("@AGENTS.md");
      expect(fs.readFileSync(path.join(root, "CLAUDE.md"), "utf-8")).toBe("# Mine\n");

      const agentsMd = path.join(root, "AGENTS.md");
      fs.writeFileSync(agentsMd, "my rules");
      const again = await runCli(["agents"], root);
      expect(again.stdout).toContain("Left alone");
      expect(fs.readFileSync(agentsMd, "utf-8")).toBe("my rules");

      await runCli(["agents", "--overwrite"], root);
      expect(fs.readFileSync(agentsMd, "utf-8")).not.toBe("my rules");
    }, 60_000);
  });

  describe("play subcommand", () => {
    it("passes its exit code and its help through", async () => {
      const help = await runCli(["play", "--help"], tmpDir);
      expect(help.code).toBe(0);
      expect(help.stdout).toContain("Usage: arcade play");
      const outside = await runCli(["play", "--json"], tmpDir);
      expect(outside.code).toBe(2);
      expect(JSON.parse(outside.stdout).ok).toBe(false);
    });
  });

  describe("init subcommand", () => {
    it("accepts `init <name>` as a synonym for the bare positional form", async () => {
      const { code } = await runCli(
        ["init", "my-project2", "--overwrite"],
        tmpDir,
      );
      expect(code).toBe(0);
      const projectRoot = path.join(tmpDir, "my-project2");
      expect(fs.existsSync(path.join(projectRoot, "package.json"))).toBe(true);
      expect(fs.existsSync(path.join(projectRoot, "src", "main.ts"))).toBe(true);
    }, 60_000);
  });

  describe("package name sanitization", () => {
    it("sanitizes a directory name with spaces into a valid package.json name", async () => {
      const proc = spawn(
        process.execPath,
        [CLI_PATH, "Invalid Name", "--overwrite"],
        { cwd: tmpDir, env: { ...process.env, CI: "true", ...CORE_ENV } },
      );
      const exitCode = await new Promise<number>((resolve) => {
        proc.stdout.on("data", () => {});
        proc.stderr.on("data", () => {});
        setTimeout(() => proc.stdin.write("\r"), 500);
        setTimeout(() => proc.stdin.end(), 1500);
        proc.on("exit", (c) => resolve(c ?? 0));
      });
      expect(exitCode).toBe(0);

      const projectRoot = path.join(tmpDir, "Invalid Name");
      const pkg = JSON.parse(
        fs.readFileSync(path.join(projectRoot, "package.json"), "utf-8"),
      );
      expect(pkg.name).toMatch(/^[a-z0-9][a-z0-9\-._~]*$/);
      expect(pkg.name).not.toContain(" ");
      expect(pkg.name).not.toMatch(/[A-Z]/);
    }, 30_000);
  });
});
