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
import { Component, System, type Entity, type EventBus } from '@babylonjsmarket/ecs'
import { vizStore, Slider } from '@babylonjsmarket/arcade/viz'
import { createSignal } from 'solid-js'
import { FooComponent } from './Foo.defs'

const PANEL_ID = 'foo-debugger'

interface FooDebuggerInput { visible?: boolean; activationKey?: string }

export class FooDebuggerComponent extends Component {
  static componentType = 'FooDebugger'
  visible: boolean
  activationKey: string
  constructor(data: FooDebuggerInput = {}) {
    super()
    this.visible = data.visible ?? false
    this.activationKey = data.activationKey ?? ''
  }
  serialize(): FooDebuggerInput {
    return { visible: this.visible, activationKey: this.activationKey }
  }
}

function FooPanel(props: { foo: FooComponent }) {
  const [speed, setSpeed] = createSignal(vizStore.getPanelData<number>(PANEL_ID, 'speed', props.foo.speed))
  const change = (value: number) => {
    setSpeed(value)
    props.foo.speed = value
    vizStore.setPanelData(PANEL_ID, 'speed', value)   // survives a reload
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
      position: 'top-right',
      visible: settings.visible,
      activationKey: settings.activationKey,
      content: () => <FooPanel foo={foo} />,
    })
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
- **Start sliders from `getPanelData`.** `createSignal(sceneDefault)` forgets the person's tuning on every reload.
- **Take the panel out in `onShutdown`.**
- **Keep engine code out of panels.** Send an event or set a field on the component.

`vizStore` also has `showPanel`, `hidePanel`, `togglePanel` and `isVisible`. `@babylonjsmarket/arcade/viz` also has `Section`, `ColorControl` and `ResetButton`.
