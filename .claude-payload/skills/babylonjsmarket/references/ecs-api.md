# ECS methods

Everything here is exported by `@babylonjsmarket/ecs`. The installed `.d.ts` files in `node_modules/@babylonjsmarket/ecs/dist/ECS/` win if they disagree with this page. Checked against ecs 0.9.31; notes like "0.9.26" say which version first had something.

## Contents

1. Hooks
2. Entity
3. World
4. Time: pause and speed
5. System
6. Queries
7. The order of a frame
8. EventBus
9. SceneLoader
10. Component

## 1. Hooks

| Class | Hook | When it runs |
|---|---|---|
| `Component` | `onAttachOverride()` | After it joins an entity in a world |
| `Component` | `onDetachOverride()` | When it is removed or its entity is destroyed |
| `System` | `onInitialize()` | Once. Start listening here |
| `System` | `onUpdate(dt)` | Every frame. You must write it |
| `System` | `onEntityAdded(entity)` | An entity starts to match the query |
| `System` | `onEntityRemoved(entity)` | An entity stops matching |
| `System` | `onShutdown()` | Once. Let go of DOM listeners, handles and panels |

The two sets do not mix. A System hook on a Component is never called. The base classes print a warning, once per class, when they see one on the wrong side. They cannot see a misspelled hook. `setHookGuardEnabled(false)` turns the warning off.

## 2. Entity

```ts
entity.id                       // stable id
entity.name                     // get or set
entity.active                   // false = out of play, parked in a pool

entity.add(new Health())        // or entity.add(Health, ...args)
entity.get(Health)              // the component, or undefined
entity.has(Health)
entity.hasAll(A, B)
entity.hasAny(A, B)
entity.remove(Health)
entity.removeAll()
entity.getComponents()
entity.getComponentTypes()

entity.addTag('enemy')
entity.removeTag('enemy')
entity.hasTag('enemy')
entity.getTags()
entity.clearTags()

entity.clone()
entity.destroy()
entity.toJSON()
```

- An entity holds one component of each type. A second `add` of the same type is ignored with no error.
- When the query already requires `Health`, `entity.get(Health)!` is safe.
- Use `world.removeEntity(entity)` to take something out of the game. It knows about pools. `entity.destroy()` does not.

Not real: `getComponent`, `hasComponent`, `addComponent`, `removeComponent`, `getOrThrow`.

## 3. World

```ts
// find
world.getEntity(id)                       // fast; use this first
world.getEntities()
world.getEntitiesByTag('enemy')           // includes parked ones
world.getEntitiesWithComponent(Health)    // includes parked ones
world.getEntitiesWithComponents(A, B)     // includes parked ones
world.query({ required: [Health] })       // active ones only
world.getEntityCount()

// change
world.createEntity('Boss')                // throws if the id is taken
world.removeEntity(entityOrId)            // a pooled entity goes back to its pool
world.removeAllEntities()
world.addSystem(new HealthSystem(world.getEventBus()))
world.addSystem(HealthSystem)             // or the class; the bus is passed in
world.removeSystem(system)
world.getSystem(HealthSystem)
world.getSystems()

// pools: see pooling.md
world.registerPool(name, { size, build, reset })
world.acquire(name, data)
world.release(entity)

// run
world.initialize()
world.update(dt)
world.shutdown()
world.isRunning()
world.getEventBus()
world.renderer                            // the renderer adapter, if there is one

// measure
world.profileSystems(true)                // then read world.systemTimings (ms per System)
```

- `world.eventBus` is protected. Use `world.getEventBus()`. Inside a System, use `this.eventBus`.
- Not real: `getAllEntities`, `entitiesWith`.
- A world holds 10,000 entities unless you pass `maxEntities`.
- Do not share one event bus between two worlds. A world that was shut down can still hear it.

The World sends `world.entity.created`, `world.entity.removed`, `world.system.added`, `world.system.removed`, `world.initialized`, `world.shutdown`, `world.paused`, `world.resumed`, `world.timeScale`, `world.update.start` and `world.update.end`. The names are in `WorldEvents`.

## 4. Time: pause and speed

```ts
world.pause()
world.resume()
world.togglePause()
world.paused
world.timeScale = 0.25   // slow motion
world.timeScale = 1      // normal
```

- `timeScale` multiplies the `dt` every System gets (0.9.23). Zero, a negative number or `NaN` all mean 0.
- Physics follows it too (0.9.29).
- `pause()` skips Systems whose `pauseable` is true, which is the default. A menu, a HUD or an input System that must work while paused sets `this.pauseable = false` in its constructor.
- `timeScale = 0` still runs every System, with `dt` of 0. Never divide by `dt`.
- For a fade or a menu that should ignore slow motion, use your own clock.
- `dt` can be large after a stall or a hidden tab. The three.js and Babylon Lite adapters cap it at 0.1 s; the BabylonJS adapter does not. If one long step would throw a thing through a wall, cap it yourself: `const step = Math.min(dt, 0.1)`.

## 5. System

```ts
import { System, type EventBus } from '@babylonjsmarket/ecs'

export class HealthSystem extends System {
  protected query = { required: [HealthComponent] }

  constructor(eventBus: EventBus) {
    super(eventBus)
    this.priority = 40
  }

  protected onInitialize(): void {
    this.listen(HealthInputEvents.DAMAGE, (hit: { entityId: string; damage: number }) => { /* ... */ })
  }

  protected onUpdate(dt: number): void {
    for (const entity of this.entities) { /* ... */ }
  }
}
```

You get `this.eventBus`, `this.world` (may be undefined, so check it), `this.entities` (a `Set`), `this.enabled`, `this.priority` and `this.pauseable`.

- `this.listen(name, fn)`, `this.listenOnce(name, fn)` and `this.listenForEntity(name, entityId, fn)` stop by themselves at shutdown. Lint flags raw `this.eventBus.on` in a System.
- The constructor takes only `eventBus`. Settings come from a component.
- `this.entities.find(...)` does not work on a `Set`:

```ts
const entity = this.world?.getEntity(id)
if (!entity || !this.entities.has(entity)) return
```

**What `onEntityRemoved` can see.** When a component is removed from a living entity, `entity.get(ThatComponent)` still returns it inside the hook (0.9.22), so you can free what it owned. `entity.active` tells you why it was called:

- `false`: parked in a pool. Keep the mesh and hide it.
- `true`: destroyed, or it lost a component. Free everything.

## 6. Queries

```ts
protected query = {
  required: [MeshPrimitiveComponent],                    // all of these
  anyOf: [GravityBodyComponent, GravityMassComponent],   // at least one
  excluded: [PoolComponent],                             // none of these
  tags: ['enemy'],                                       // all of these tags
  excludedTags: ['dying'],                               // none of these tags
}
```

- Entities join and leave by themselves when components, tags or `active` change. The one exception is `entity.clearTags()`: it tells nobody, so the entity stays in every System that matched its tags. Use `removeTag` for each tag.
- An empty query matches every entity. You almost never want that.
- Let the query do the filtering. An `if` inside the loop that asks what kind of thing this is should be a component or a tag.
- Set it as a class field, not in the constructor.

## 7. The order of a frame

Higher `priority` runs first. The default is 0. In the free components, `PoolSystem` is 900 and `MeshPrimitiveSystem` is 0.

Priority does not make a mesh follow its component. `MeshPrimitiveSystem` copies `position` and `rotation` to the mesh only when it makes the mesh and when the entity comes out of a pool. On every other frame your System calls `setMeshPosition` itself. See [renderer](renderer.md). A System that takes things from a pool should have a positive priority. Then the mesh is placed in that same frame.

Events cut across this order. `emit` runs its listeners right there, even in the middle of another System's loop. Do not change a list that the sender is still walking through. Record the event and act in your own `onUpdate`.

`world.initialize()` sorts the Systems. A priority set in `onInitialize` counts.

## 8. EventBus

```ts
eventBus.on(name, fn)                 // returns a function that stops it
eventBus.once(name, fn)
eventBus.onForEntity(name, entityId, fn)
eventBus.off(name, fn)
eventBus.emit(name, data)             // runs every listener now
eventBus.emitImmediate(name, data)    // same, but the race checker does not see it
eventBus.emitChanged(name, data)      // only if data differs from last time
eventBus.hasListeners(name)
eventBus.getListenerCount(name)
eventBus.clear()
```

- There is no queue and no `processQueue`.
- An error thrown in a listener is caught and printed with `console.error`. The other listeners still run. So read the console: the game will not stop to tell you.
- `emitChanged` compares plain data with the last send of that name. Do not use it with functions in the data, or for one name shared by many entities.
- Outside a System (a component, a page script), use `on` and call the function it returns when you are done.
- A listener on `'*'` hears everything and slows every `emit`. Use it for debugging only.

## 9. SceneLoader

`ArcadeGame` drives this for you. You need it only in a custom setup or a test.

```ts
const loader = new SceneLoader(eventBus)
loader.registerComponent('Health', HealthComponent, HealthSystem)   // or an array of Systems
const data = loader.loadSceneFromData(scene)                        // or await loader.loadSceneFromUrl(url)
const { entities, systems } = loader.instantiateScene(data.name, world)
for (const system of systems) world.addSystem(system)
world.initialize()
```

A component the scene names but nobody registered is skipped with a console warning. `scene.name` matters: scenes are kept by name, so two scenes with one name collide.

## 10. Component

```ts
import { Component } from '@babylonjsmarket/ecs'

export class HealthComponent extends Component {
  static componentType = 'Health'
  hp: number
  constructor(data: { hp?: number } = {}) {
    super()
    this.hp = data.hp ?? 10
  }
  serialize() { return { hp: this.hp } }
}
```

- `static componentType` must equal the name used in scenes. A release build renames classes, and without it the scene cannot find them.
- `serialize()` returns what the constructor takes. Pools and saves depend on it.
- `this.entityId`, `this.enabled` and `clone()` come from the base class.
