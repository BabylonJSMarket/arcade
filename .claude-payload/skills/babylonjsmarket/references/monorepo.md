# Only for the BabylonJS Market source repo

**Stop here if you are building a game in a normal project.** This page is for people who work in the umbrella repo that holds the packages, `CodeLibrary`, and the tools. Paths below start at that repo's root.

## Where the truth is

| Thing | Source |
|---|---|
| ECS classes | `packages/ecs/src/ECS/`; exports in `packages/ecs/src/ECS/index.ts` |
| Renderer interface | `packages/ecs/src/Renderer/types.ts` |
| The adapters | `packages/ecs/src/Renderer/BabylonAdapter.ts`, `packages/ecs/src/Renderer/BabylonLiteAdapter.ts`, `packages/ecs/src/Renderer/ThreeAdapter.ts`, `packages/ecs/src/Renderer/MockRendererAdapter.ts` |
| Arcade and its command | `packages/arcade/src/`, `packages/arcade/templates/` |
| Panels | `packages/viz/src/` |
| Lint rules | `packages/eslint-plugin/src/rules/` |
| Components, scenes | `CodeLibrary/Components/`, `CodeLibrary/Scenes/` |
| The `bjs` command | `tools/cli/src/` |
| This skill | `packages/claude-plugin-arcade-ecs/skills/babylonjsmarket/` |

`ref/CodeLibrary` is an old copy. Never build there.

## Changing this skill

1. Edit it in the plugin repo. Nowhere else.
2. Run `node packages/claude-plugin-arcade-ecs/scripts/check-skill.mjs`. It fails when the skill names something the source does not have.
3. Run `scripts/sync-plugin-skill.sh`. It copies the skill into the arcade package, which ships it to new projects.

When you add or change a public method, a hook or an event in the packages, update the skill in the same piece of work.

## Fast loop

`npm run play` serves every scene in `CodeLibrary/Scenes` straight from source at port 5180. No build, no download. Edit, save, reload. It does not prove that a part ships. For that, make a real project with `bjs create` and download the part into it.

Restart it after you add a new `adapter/register.ts`. It lists them only when it starts.

## Packages are built

- Apps import a package's `dist`. After you change `packages/<name>/src`, run `npm run build -w @babylonjsmarket/<name>` and reload the page.
- Still old? Restart the dev server. A change to `astro.config` always needs a restart.
- **Never alias a package to its `src` in an app.** The code loads twice, there are two copies of every class, and Systems stop matching with no error. The playground does run from source, but it is set up for that.
- CodeLibrary's type check and tests also read arcade's `dist`.

## Event names

- A component's names go in its own `Components/<Name>/<Name>.events.ts`. No arcade release is needed.
- `packages/arcade/src/events.ts` holds only the names arcade's own code uses: keyboard, mouse, bullets, SkeletonAnimator. `npm run audit:events` checks this.
- Never add to `events.legacy.ts`. It may only shrink.

## Renderer method, or plugin?

**Can you name the second caller, in this same change?**

| | New method on `RendererAdapter` | Plugin in the component's `adapter/` |
|---|---|---|
| When | Two or more components will call it, and you can name both now | Everything else, including "something will want this later" |
| Cost | The interface, four adapters and `runRendererAdapterContract` | Files in the component's own folder |
| Ships in | The free `ecs` package, for good | The component |

"It is a general thing" is not a reason. Everyone says that, and the interface grew to 152 methods, 64 of them used by one component or none.

`npm run audit:adapter` fails when a new method has too few callers. `scripts/adapter-surface-backlog.json` lists the old ones that still need to move out. It may only get shorter.

Plugins to copy: `NebulaSky` (a sky made in core, uploaded by the plugin), `AnimateMeshy` (skeletons), `ToneMapping` (small), `AmbientOcclusion` (post effects in all three engines).

## Tests

- Run only the tests for what you changed. Two whole suites at once make each other fail on time.
- `--maxWorkers=3` also needs `--minWorkers=1` with vitest 2.1.9. In CodeLibrary you can set `VITEST_MIN_FORKS=1 VITEST_MAX_FORKS=3` instead.
- A CodeLibrary test that needs a page must be listed for jsdom in `CodeLibrary/vitest.config.ts`.
- `CodeLibrary/Scenes/scene.harness.ts` runs a whole scene with no browser: `bootScene('TitanTown')`. `bootGame` in the arcade package is the same idea for normal projects.
- A component folder needs a contract test. Lint asks for it.

## Two old habits to drop

- There is no `packages/arcade/src/Components/`. Arcade has shipped no components since 0.13.0.
- The template list in `packages/arcade/scripts/sync-templates.js` is empty, so there is nothing to sync after a scene edit.
