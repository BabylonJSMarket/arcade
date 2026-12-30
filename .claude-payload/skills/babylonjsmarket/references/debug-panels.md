# Debug panels

Needs `@babylonjsmarket/arcade`. Panels are for the person building the game. A new project loads them in `npm run dev` and leaves them out of the release build.

## What is there already

`src/main.ts` calls `mountArcadeViz(game.world, { sceneName })`, which gives:

- **F1** Entities, **F2** EventBus, **F3** State Stepper, **Esc** a menu of every panel.
- A small frames-per-second counter. Turn it off with `fpsOverlay: false`.

F-keys go out in the order panels are made. A scene's own panels get F4 and up, unless they name a key.

`sceneName` keeps each scene's panel places and slider values apart in the browser's storage.

## Files

| File | Exports | Name in the scene |
|---|---|---|
| `Foo.viz.tsx` | `FooDebuggerComponent`, `FooDebuggerSystem` | `FooDebugger` |
| `Foo.panel.tsx` | `FooPanelComponent`, `FooPanelSystem` | `FooPanel` |

`src/registry.ts` finds both, in development only. Put the panel in the scene like any other part:

```json
"FooDebugger": { "visible": false, "activationKey": "Digit5", "position": "top-left" }
```

## A panel

The panel body is Solid JSX.

```tsx
// src/components/Foo/Foo.viz.tsx
import { Component, System, type EventBus } from '@babylonjsmarket/ecs'
import { vizStore, Slider } from '@babylonjsmarket/arcade/viz'
import { createSignal } from 'solid-js'
import { FooComponent } from './Foo.defs'

const PANEL_ID = 'foo-debugger'

type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
interface FooDebuggerInput { visible?: boolean; activationKey?: string; position?: Corner }

export class FooDebuggerComponent extends Component {
  static componentType = 'FooDebugger'
  visible: boolean
  activationKey: string
  position: Corner
  constructor(data: FooDebuggerInput = {}) {
    super()
    this.visible = data.visible ?? false
    this.activationKey = data.activationKey ?? ''
    this.position = data.position ?? 'top-right'
  }
  serialize(): FooDebuggerInput {
    return { visible: this.visible, activationKey: this.activationKey, position: this.position }
  }
}

function FooPanel(props: { foo: FooComponent }) {
  const [speed, setSpeed] = createSignal(props.foo.speed)
  const change = (value: number) => {
    setSpeed(value)
    props.foo.speed = value
    vizStore.setPanelData(PANEL_ID, 'speed', value)   // saved for the next reload
  }
  return <Slider label="Speed" value={speed()} min={0} max={50} step={1} onChange={change} />
}

export class FooDebuggerSystem extends System {
  protected query = { required: [FooDebuggerComponent] }
  private registered = false

  constructor(eventBus: EventBus) {
    super(eventBus)
    this.pauseable = false
  }

  protected onUpdate(): void {
    if (this.registered) return
    const settings = [...this.entities][0]?.get(FooDebuggerComponent)
    const foo = this.world?.getEntitiesWithComponent(FooComponent)[0]?.get(FooComponent)
    if (!settings || !foo) return            // try again next frame
    vizStore.registerPanel({
      id: PANEL_ID,
      title: 'Foo',
      position: settings.position,
      visible: settings.visible,
      activationKey: settings.activationKey,
      content: () => <FooPanel foo={foo} />,
    })
    // Put the saved value back into the game, even if the panel is never opened.
    foo.speed = vizStore.getPanelData<number>(PANEL_ID, 'speed', foo.speed)
    this.registered = true
  }

  protected onShutdown(): void {
    vizStore.unregisterPanel(PANEL_ID)
    this.registered = false
  }
}
```

## Rules

- **Register once.** A panel often needs something that is not there yet, such as a player or a camera. Try each frame until it works, then stop. Registering every frame moves the panel and doubles its listeners.
- **Pass `activationKey` to `registerPanel`.** The panel layer listens for the key. You do not add a `keydown` handler.
- **Put saved values back into the component.** Right after `registerPanel`, read each one with `getPanelData` and set it on the component. If only the slider reads it, the slider says 40 while the game runs at the scene's 10. `getPanelData` knows nothing before `registerPanel`.
- **Take the panel out in `onShutdown`.**
- **Keep engine code out of panels.** Send an event or set a field on the component.

`vizStore` also has `showPanel`, `hidePanel`, `togglePanel` and `isVisible`. `@babylonjsmarket/arcade/viz` also has `Section`, `ColorControl` and `ResetButton`.
