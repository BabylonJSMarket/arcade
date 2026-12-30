# When it runs but is wrong

Read the browser console first. Errors inside event listeners are caught and printed, so the game keeps going.

## By what you see

| You see | Look at |
|---|---|
| Black screen | No camera or no light in the scene. A console error. A scene that names no mesh |
| One thing is missing | Its component is not in `src/components/`; `missing` in `npx arcade play --json` lists it. Or the mesh is there but hidden, tiny, or behind the camera |
| A System never runs | The scene does not name its component. Or the file does not export `<Name>System` |
| `this.entities` is empty | See below |
| Nothing hears an event | Wrong name, or the listener started after the send. F2 shows live events |
| `score.add` does nothing | `ownerEntity` is missing |
| A mesh flickers | Two Systems write it. Look for `[ArcadeECS race]` |
| A mesh does not move | You changed `position` but did not call `setMeshPosition`. Or it is a dynamic physics body |
| Pooled things show old values | `reset` or `serialize()` leaves a field out |
| Bullets hit things that are not there | The lookup did not filter on `entity.active` |
| `acquire` returns `null` | Wrong pool name, or before `pool.ready` |
| Works in dev, broken in the release build | `static componentType` is missing on a component |
| A new adapter plugin does nothing | Restart `npm run dev` |
| Slider goes back on reload, or does not match the game | After `registerPanel`, set the component from `vizStore.getPanelData` |
| A click never hits anything | `pickAtScreenPoint` is always `null` on Babylon Lite and in `arcade play`. See [renderer](renderer.md) |
| It runs differently on a fast screen | Something is not multiplied by `dt` |
| Jumps far after a hidden tab | One huge `dt`. Cap it |

## `this.entities` is empty

Check in this order:

1. **Is the component on the entity?** Print `world.getEntities()` and their components.
2. **Is the entity there at all?** Some other System may have removed it. See "marker entities" below.
3. **Is it active?** Parked entities never match.
4. **Are there two copies of the package?** Then the component's class and the query's class are different, and nothing matches, with no error. `npm ls @babylonjsmarket/ecs` must show one version. Never point a bundler alias at a package's `src`.

## Mistakes to look for in a review

| Mistake | Why it hurts | Fix |
|---|---|---|
| `this.entities.find(...)` | `entities` is a `Set` | `this.world.getEntity(id)`, then `this.entities.has(entity)` |
| `onAttachOverride` on a System, or `onUpdate` on a Component | Never called | Use the right hook. See [ecs-api](ecs-api.md) |
| `this.query = ...` in the constructor | Lint warning; easy to get wrong | A class field |
| `this.eventBus.on` in a System | Keeps listening after the System is gone | `this.listen` |
| An event name in quotes | A typo fails with no error | Import the constant |
| `import { XComponent } from '../X/X'` | Brings X's System along | `../X/X.defs` |
| `import ... from '@babylonjs/core'` or `'three'` in a System | Locks the part to one engine | `this.world.renderer`, or a plugin |
| `(renderer as any).scene` | Same thing in disguise | Same fix |
| A mesh handle, `Set` or "done" flag on a component | Breaks saves and pools | A `WeakMap` on the System |
| `createEntity` for every shot | Stutter | [A pool](pooling.md) |
| `setMeshPosition` right after `acquire` | Two writers | Set `position` on the component |
| A mesh write in a pointer or key handler | Runs outside every System | Store the value; act in `onUpdate` |
| No `excluded: [PoolComponent]` on a System whose entities are pooled | It runs on the blueprint | Add it |
| Game logic in `src/main.ts` | Cannot be tested, saved or re-used | A System on the `world` entity |
| `new` arrays or objects in `onUpdate` | Garbage, then stutter | Keep and re-use scratch values |
| Math inside an adapter plugin | Cannot be tested | Move it to `.core.ts` |

## Marker entities

An entity such as `"World": { "components": { "Flash": {} } }` may be there only so the scene loads `FlashSystem`. Two traps:

- **A System that removes entities** and asks for only one component also matches the marker, and removes it. Ask for a second real part: `required: [FlashComponent, MeshPrimitiveComponent]`.
- **Do not keep settings on an entity that may be removed.** When it goes, they go. Give settings their own entity.
