# Writing a component

## The files

```
src/components/Dash/
  Dash.defs.ts          DashComponent and its types
  Dash.events.ts        event names, nothing else
  Dash.core.ts          plain math and rules (optional)
  Dash.ts               DashSystem; re-exports the defs
  adapter/register.ts   engine code (optional), see adapter-plugins.md
  Dash.test.ts          tests of the System
  Dash.core.test.ts     tests of the math
  Dash.contract.test.ts the standard checks, see testing.md
  Dash.viz.tsx          debug panel (optional), see debug-panels.md
  Dash.panel.tsx        control panel (optional)
  meta.json             only for the marketplace
```

The folder name, the file name and the name in the scene are all the same word.

## Who may import what

| File | May import | Imported by |
|---|---|---|
| `Dash.events.ts` | nothing | anyone |
| `Dash.defs.ts` | `@babylonjsmarket/ecs`, types, its own `.core` types | anyone |
| `Dash.core.ts` | other plain math only; no ECS, no engine | its own files and tests |
| `Dash.ts` | all of the above, other components' `.defs` and `.events` | the scene loader |
| `adapter/*` | the engine | `src/main.ts`, once at start |

Why it matters: `../Health/Health` carries the whole `HealthSystem`. Import it just to name `HealthComponent` and you drag that System along, and nobody can use your part without the other one. `../Health/Health.defs` and `../Health/Health.events` are light. Lint checks this (`prefer-sibling-defs-import`, `no-cross-component-event-import`), and fixes the first by itself.

**No `.events.ts`?** Many older parts keep their event names in `.defs.ts`, and lint stops you importing them from there. The copy in `src/components/` is yours, so split it:

1. Move the `...Events` constants, and nothing else, into a new `<Name>.events.ts` in that part's folder.
2. In its `.defs.ts`, put `export { DashEvents, DashInputEvents } from './Dash.events'` (with its own names) where they were. The part's other files keep working.
3. Import the names from `../<Name>/<Name>.events`.

If the `.defs.ts` uses a constant itself, import it there too.

## Steps

1. Check it is not already in `src/components/` or on the market (`bjs search`). Extend a part that exists before you make a twin.
2. Pick a clear, whole name: `DashAbility`, not `Dash2`. All component names share one list.
3. Write the defs, events, core and System.
4. Name it in a scene. `src/registry.ts` finds the folder by itself.
5. Write a test, then run the loop: lint, test, `arcade play`, look.

## The defs

```ts
// Dash.defs.ts
import { Component } from '@babylonjsmarket/ecs'

export interface DashInput {
  /** Units per second while dashing. */
  speed?: number
  /** Seconds to wait between dashes. */
  cooldown?: number
}

export class DashComponent extends Component {
  static componentType = 'Dash'
  speed: number
  cooldown: number
  /** Seconds left before the next dash. */
  wait = 0

  constructor(data: DashInput = {}) {
    super()
    this.speed = data.speed ?? 20
    this.cooldown = data.cooldown ?? 1
  }

  serialize(): DashInput {
    return { speed: this.speed, cooldown: this.cooldown }
  }
}
```

A plain number like `wait` may live on the component. A mesh handle, a `Set`, a `Map` or a "done" flag may not: it breaks saving and pooling.

## The System

```ts
// Dash.ts
import { System, type EventBus } from '@babylonjsmarket/ecs'
import { DashComponent } from './Dash.defs'
import { DashEvents, DashInputEvents } from './Dash.events'

export { DashComponent, type DashInput } from './Dash.defs'
export { DashEvents, DashInputEvents } from './Dash.events'

interface DashRuntime { asked: boolean }

export class DashSystem extends System {
  protected query = { required: [DashComponent] }
  private runtime = new WeakMap<DashComponent, DashRuntime>()

  constructor(eventBus: EventBus) {
    super(eventBus)
  }

  protected onInitialize(): void {
    this.listen<{ entityId: string }>(DashInputEvents.START, ({ entityId }) => {
      const dash = this.world?.getEntity(entityId)?.get(DashComponent)
      if (dash) this.getRuntime(dash).asked = true
    })
  }

  protected onUpdate(dt: number): void {
    for (const entity of this.entities) {
      const dash = entity.get(DashComponent)!
      const run = this.getRuntime(dash)
      dash.wait = Math.max(0, dash.wait - dt)
      if (run.asked && dash.wait === 0) {
        dash.wait = dash.cooldown
        this.eventBus.emit(DashEvents.STARTED, { entityId: entity.id })
      }
      run.asked = false
    }
  }

  private getRuntime(dash: DashComponent): DashRuntime {
    let run = this.runtime.get(dash)
    if (!run) this.runtime.set(dash, (run = { asked: false }))
    return run
  }
}
```

One component may have more than one System. Every export of the entry file named `Dash...System` is started. The file must export `DashComponent`.

## Everything is a System on an entity

If you are about to write code in `src/main.ts` that reads input, starts rounds, spawns things or joins part A to part B, stop. Make it a component on one game-wide entity:

```json
"World": { "tags": ["world"], "components": { "RoundDirector": { "rounds": 5 } } }
```

Then it can be tested, saved, moved to another game and seen by the debug panels. A good check: every event has a component that sends it and a component that hears it. If one end is "the game", that part still needs a component.

## Speed

- Do not make new arrays or objects in `onUpdate`. Keep scratch values on the System and reuse them. Renderer getters take an array to fill, such as `renderer.getCameraForward(camera, this.scratch)`.
- Pool what spawns and dies. See [pooling](pooling.md).
- `world.profileSystems(true)` shows which System costs the most.
