# Rules for this project

This is a web game built with Arcade ECS (`@babylonjsmarket/ecs` and `@babylonjsmarket/arcade`).

- **Entity**: a thing in the game. It has an id, tags and components.
- **Component**: plain data on an entity.
- **System**: code that runs every frame on each entity that matches its query.
- **Event bus**: how systems talk to each other.
- **Scene**: data that lists entities and their components by name.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Play in a browser. Prints the address. |
| `npm run lint` | Finds wrong method names and broken rules. |
| `npm test` | Runs the tests once. |
| `npx arcade play --json` | Runs the default scene with no browser and reports. |
| `npx arcade play --do "wait 1; hold KeyD 1.5; press Space" --json` | Same, with input. |
| `npx arcade play --shot shot.png` | Saves a picture from real Chrome. |
| `npm run build` | Type-checks, then builds for release. |

## After every change

1. `npm run lint`, and fix every error.
2. `npm test`.
3. `npx arcade play --json`. `ok` must be true, and `missing` and `errors` must be empty. Use `--do` to press the keys your change is about, then read `events` and `entities` to see that it worked.
4. If the change can be seen, use `--shot` and look at the picture.

Do not say it works until you have done these. If a step could not run, say so. Step 3 has no real physics engine: a falling or bouncing body does not move there. Use `--shot` for that.

## Where things go

```
src/scenes/index.ts        SCENES and DEFAULT_SCENE
src/scenes/*.ts            scenes, as data
src/components/<Name>/     one folder per component, loaded by its folder name
src/games/ public/games/   extra games, if this project has them
public/                    models, sounds, pictures
src/main.ts                starts the game; you rarely edit it
```

Inside `src/components/<Name>/`:

| File | Holds |
|---|---|
| `<Name>.defs.ts` | the `<Name>Component` class and its types |
| `<Name>.events.ts` | event names, nothing else |
| `<Name>.core.ts` | plain math and rules, no ECS import (optional) |
| `<Name>.ts` | the `<Name>System`; also re-exports the defs |
| `adapter/` | the only place that may import an engine (optional) |
| `<Name>.test.ts` | tests |

Import another component's class from `../Other/Other.defs` and its event names from `../Other/Other.events`. Do not import them from `../Other/Other`: that file brings its System along. No `.events.ts` there? Move its event names into a new one, and re-export them from its `.defs.ts`.

The files in `src/components/` belong to this project. You may edit them. They are not exported by `@babylonjsmarket/arcade`.

## A component, start to finish

```ts
// src/components/Spin/Spin.defs.ts
import { Component } from '@babylonjsmarket/ecs'

export class SpinComponent extends Component {
  static componentType = 'Spin' // needed so release builds find it
  speed: number
  constructor(data: { speed?: number } = {}) {
    super()
    this.speed = data.speed ?? 1
  }
  serialize() { return { speed: this.speed } }
}
```

```ts
// src/components/Spin/Spin.ts
import { System, type EventBus } from '@babylonjsmarket/ecs'
import { MeshPrimitiveComponent } from '../MeshPrimitive/MeshPrimitive.defs'
import { SpinComponent } from './Spin.defs'
export { SpinComponent } from './Spin.defs'

export class SpinSystem extends System {
  protected query = { required: [SpinComponent, MeshPrimitiveComponent] }

  constructor(eventBus: EventBus) { super(eventBus) }

  protected onUpdate(dt: number): void {
    const renderer = this.world?.renderer
    if (!renderer) return
    for (const entity of this.entities) {
      const mesh = entity.get(MeshPrimitiveComponent)!
      if (!mesh.handle) continue // the mesh is made a moment later
      mesh.rotation[1] += entity.get(SpinComponent)!.speed * dt
      renderer.setMeshRotation(mesh.handle, mesh.rotation[0], mesh.rotation[1], mesh.rotation[2])
    }
  }
}
```

Use it in a scene:

```json
"Coin": { "tags": ["coin"], "components": { "MeshPrimitive": { "primitive": "sphere" }, "Spin": { "speed": 2 } } }
```

A System runs only if the scene names its component.

## Rules

1. Components hold data only. No mesh handles, `Set`, `Map` or "done once" flags on them. Keep those in the System, in a `WeakMap` keyed by the component.
2. A System takes only `eventBus` in its constructor. Set `query` as a class field.
3. Never import `@babylonjs/*` or `three` in a component or System. Use `this.world.renderer`.
4. Multiply movement by `dt`. Angles are radians.
5. Game logic goes in a System, not in `src/main.ts`. Game-wide state goes on one entity tagged `world`.
6. One System writes each mesh property. Two writers make it flicker.
7. A dynamic `Physics` body moves its own mesh. Push it with the `physics.setVelocity` event, not `setMeshPosition`.

## Names that do not exist

| Wrong | Right |
|---|---|
| `entity.getComponent(X)`, `entity.getOrThrow(X)` | `entity.get(X)` |
| `entity.hasComponent(X)` | `entity.has(X)` |
| `entity.addComponent(x)`, `entity.removeComponent(X)` | `entity.add(x)`, `entity.remove(X)` |
| `world.getAllEntities()` | `world.getEntities()` |
| `world.eventBus` | `world.getEventBus()`; in a System, `this.eventBus` |
| `this.entities.find(...)` | `this.world.getEntity(id)`; `entities` is a `Set` |
| `renderer.getActiveCamera()` | listen for `arccamera.created`; it carries `handle` |
| `onAttachOverride` on a System | `onInitialize`, `onShutdown` |
| `onUpdate` on a Component | put it on the System |

Never guess a name. Look it up (see the end of this file).

## Events

- Events are plain strings, so a wrong name fails with no error. Search `src/components` for the noun first (`score.`, `health.`) and use the constant from the `.events.ts` file.
- Listen in `onInitialize` with `this.listen(NAME, fn)`. It cleans up by itself. Do not use `this.eventBus.on` in a System.
- Send with `this.eventBus.emit(NAME, data)`. Listeners run right away, before `emit` returns.
- Names say what happened (`score.changed`) or ask for something (`score.add`).
- Real names people get wrong: `score.changed` when points move (`score.updated` is Pong's own), `health.damage` to hurt, `health.died`, `enemy.killed` (not `enemy.died`), `bullet.hit` (not `enemy.hit`), `keyboard.keydown` (not `keyboard.down`).
- `score.add` needs `ownerEntity` and `points`.

## Things that spawn and die

Bullets, enemies, pickups and sparks must come from a pool. Do not call `createEntity` for each one.

- Put a `Pool` component on a blueprint entity in the scene. Wait for `pool.ready`, then call `this.world.acquire('bullet', { x, y, z })`.
- `world.removeEntity(entity)` puts a pooled entity back.
- `getEntitiesByTag` also returns the ones waiting in the pool. Filter with `entity.active`.
- Do not move a mesh on the frame you acquire it. Set `position` on its `MeshPrimitive` component.

## Finding ready-made parts

Look before you build. First `src/components/`, then the market with the `bjs` tool:

```
bjs search health bar --json
bjs info HealthBar --json
bjs download HealthBar --project . --dry-run --json
bjs download HealthBar --project . --json
```

Always pass `--project .`. Without it the files go to the last project used with `bjs`, which may be another game.

Some parts cost cheddar, which the person paid for. Exit code 5 means "this would spend cheddar". Show the person the price and ask. Add `--yes` only after they agree. If `bjs` is missing or not signed in, ask the person to set it up.

## Where to look things up

1. `node_modules/@babylonjsmarket/ecs/dist/` has the `.d.ts` files. They are the truth for every method. The renderer's list is in `Renderer/types.d.ts`.
2. `src/components/` has working examples of everything above.
3. `.agents/skills/babylonjsmarket/` (the same files are in `.claude/skills/babylonjsmarket/`) has longer guides. Open its `SKILL.md` for the list.
