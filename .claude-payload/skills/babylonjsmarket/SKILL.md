---
name: babylonjsmarket
description: Build and review games made with Arcade ECS - the @babylonjsmarket/ecs, /arcade and /viz packages (World, System, Entity, Component, EventBus, SceneLoader, ArcadeGame), scene JSON, the components in src/components, the `arcade` command and the `bjs` marketplace command. Use when writing or reviewing a System or Component, a scene, an event name, a pool, a camera, a debug panel (.viz.tsx), an adapter plugin, or a test for one of these; when looking for a ready-made component to download; when a System never matches its entities or a mesh flickers or does not show; and when checking that a game really works.
---

# Arcade ECS

A game is a `World` of entities. Components hold data. Systems hold behavior. Systems talk through an event bus. A scene is data that names the components. A renderer adapter draws it in BabylonJS, Babylon Lite or three.js, and game code never touches the engine.

This page has the rules that stop most bugs, and a list of longer guides. Open a guide only when the job needs it. In a project made with `npm create @babylonjsmarket/arcade`, the root `AGENTS.md` has the short version of this page.

## First: what is installed

Projects install different packages. From the project root, run the script in this skill's folder:

```bash
bash .agents/skills/babylonjsmarket/scripts/detect-packages.sh
```

Use the path where this skill really lives: `.claude/skills/babylonjsmarket/`, or `${CLAUDE_PLUGIN_ROOT}/skills/babylonjsmarket/` when it came as a Claude Code plugin. It prints `name@version` lines, or `NONE`.

| Installed | You may use |
|---|---|
| `@babylonjsmarket/ecs` | World, System, Entity, Component, EventBus, SceneLoader, adapters, `@babylonjsmarket/ecs/testing` |
| `@babylonjsmarket/arcade` | ArcadeGame, the `arcade` command, `@babylonjsmarket/arcade/viz`, `@babylonjsmarket/arcade/testing` |
| `@babylonjsmarket/viz` | the panel renderer and its themes |

`NONE` means this project does not use Arcade ECS. Say so. Do not write code for it.

Components are not in any package. They are source files in `src/components/<Name>/`.

## Never guess a name

A wrong event string or an invented method often builds clean and then does nothing. Before you use a name you have not seen in this project, look it up:

| Looking for | Look in |
|---|---|
| A World, Entity, System or EventBus method | `node_modules/@babylonjsmarket/ecs/dist/ECS/` |
| A renderer method | `node_modules/@babylonjsmarket/ecs/dist/Renderer/types.d.ts` |
| An event name | `src/components/<Name>/<Name>.events.ts` |
| What a component accepts in a scene | the constructor in `src/components/<Name>/<Name>.defs.ts` |
| A BabylonJS or three.js method (adapter plugins only) | that package's own `.d.ts` files |

Those files win over this skill. If they disagree with it, follow them and say so.

These do not exist, though many examples use them: `entity.getComponent`, `entity.hasComponent`, `entity.addComponent`, `entity.removeComponent`, `entity.getOrThrow`, `world.getAllEntities`, `renderer.getActiveCamera`. `world.eventBus` is protected; call `world.getEventBus()`. The real ones are in [ecs-api](references/ecs-api.md).

## The rules that stop most bugs

1. **Components are data.** No mesh handles, `Set`, `Map` or one-time flags. Keep those on the System in a `WeakMap` keyed by the component.
2. **Hooks belong to one class.** System: `onInitialize`, `onUpdate(dt)`, `onEntityAdded`, `onEntityRemoved`, `onShutdown`. Component: `onAttachOverride`, `onDetachOverride`.
3. **Query as a class field.** `protected query = { required: [A, B] }`. The System's constructor takes only `eventBus`.
4. **Listen with `this.listen(NAME, fn)` in `onInitialize`.** It cleans up after itself. `emit` is not queued: listeners finish before it returns.
5. **Import event names, never type them.** From `../Other/Other.events`. Import component classes from `../Other/Other.defs`, never from `../Other/Other`.
6. **No engine imports in a component or System.** Use `this.world.renderer`. If it cannot do the job, write an adapter plugin.
7. **One System writes each mesh property each frame.** Two writers flicker. In development the console prints `[ArcadeECS race]` and names both.
8. **Pool what spawns and dies.** Bullets, enemies, sparks. Never `createEntity` for each shot.
9. **Everything in the game is a System on an entity.** Input, rounds and spawning too. Game-wide parts sit on one entity tagged `world`. No loose code in `src/main.ts`.
10. **`this.entities` is a `Set`.** Use `this.world.getEntity(id)` to find one. Entities waiting in a pool are never in it, but `getEntitiesByTag` returns them, so filter on `entity.active`.
11. **A mesh or a physics body may not exist yet.** Skip the frame when `handle` is missing and try again on the next.
12. **A dynamic physics body owns its mesh.** Push the body with `physics.setVelocity`. Do not move the mesh.

## Work in this order

1. Look for a part that already does it: `src/components/`, then `bjs search`. See [finding-parts](references/finding-parts.md).
2. Change data before code. Many jobs are only a scene edit.
3. Write the smallest System that does the rest.
4. Check it:

```bash
npm run lint
npm test
npx arcade play --do "wait 1; hold KeyD 1.5; press Space" --json
npx arcade play --shot shot.png     # then look at the picture
```

5. Read the result, not only the exit code. Did the event you expect fire? Did the entity move? See [testing](references/testing.md).

Never tell the person it works on the strength of a type check. Never spend their cheddar without a yes.

## Which guide to open

| Job | Guide |
|---|---|
| Exact World, Entity, System, EventBus and SceneLoader methods; time scale; frame order | [references/ecs-api.md](references/ecs-api.md) |
| Write a new component, or check how its files split and import each other | [references/components.md](references/components.md) |
| Pick or check an event name; see the real names and the common wrong ones | [references/events.md](references/events.md) |
| Spawn bullets, enemies, pickups or effects | [references/pooling.md](references/pooling.md) |
| Meshes, lights, cameras, rays from the pointer, clicks | [references/renderer.md](references/renderer.md) |
| Physics bodies, aim lines, fixed steps, goals and portals | [references/physics.md](references/physics.md) |
| Scene JSON, a new project, a second game, page HUDs | [references/scenes-and-projects.md](references/scenes-and-projects.md) |
| Debug panels, sliders, hotkeys | [references/debug-panels.md](references/debug-panels.md) |
| Find, price and download components, scenes and models with `bjs` | [references/finding-parts.md](references/finding-parts.md) |
| Test with no person watching: `arcade play`, `bootGame`, contract tests, pictures | [references/testing.md](references/testing.md) |
| Reach an engine feature the renderer does not have | [references/adapter-plugins.md](references/adapter-plugins.md) |
| It runs but is wrong; review someone's code | [references/troubleshooting.md](references/troubleshooting.md) |
| Work inside the BabylonJS Market source repo only | [references/monorepo.md](references/monorepo.md) |
