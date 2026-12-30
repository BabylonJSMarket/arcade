# Events

The event bus matches plain strings. If one System sends `score.changed` and another listens for a name that is one word off, nothing happens and nothing complains. That exact bug has shipped before. So never type an event name from memory.

## Before you use a name

1. Search for the noun: `grep -rn "score\." src/components --include='*.events.ts' --include='*.defs.ts'`.
2. Found it? Import the constant from the `.events.ts` file. If the part has only a `.defs.ts`, split it first: see [components](components.md).
3. Not there? Search the market: `bjs search score`, then read the guide in `bjs info`. When you download a part that listens to another part, that other part's `.events.ts` comes with it for free. You do not have to buy the sender to use its names.
4. Only then add a new name, in the `.events.ts` of the component that sends or hears it.

```ts
import { ScoreEvents } from '../Score/Score.events'
this.listen(ScoreEvents.CHANGED, (data) => { /* ... */ })
```

Keyboard names come from the arcade package: `import { KeyboardInputEvents } from '@babylonjsmarket/arcade'`. So do `MouseInputEvents` and `BulletEvents`. Downloaded parts may import them from a shared file such as `src/inputEvents.ts` or `src/components/_shared/`. The strings are the same.

## Naming

- Something happened: past tense. `score.changed`, `enemy.killed`, `physics.body.created`.
- Please do something: a command, or a name that ends in Request. `score.add`, `pool.spawn`, `score.resetRequest`.
- Start with the component's name in lower camel case, then a dot: `dash.started`.
- Letters and digits only between the dots. No dashes, underscores or spaces.
- `<Name>Events` holds what the component sends. `<Name>InputEvents` holds what it hears.

```ts
// Dash.events.ts
export const DashEvents = { STARTED: 'dash.started' } as const
export const DashInputEvents = { START: 'dash.start' } as const
```

## Names you will meet most

| Name | Sent by | Data |
|---|---|---|
| `score.add` | your code | `{ ownerEntity, points? }`. Ignored without `ownerEntity` |
| `score.changed`, `score.reset` | Score | |
| `score.resetRequest` | your code | `{}` |
| `health.damage` | your code | `{ entityId, damage }` |
| `health.heal` | your code | `{ entityId, amount }` |
| `health.damaged`, `health.healed`, `health.died`, `health.respawned` | Health | `{ entityId, ... }` |
| `enemy.killed` | TwinStickEnemy and other enemy parts | |
| `bullet.hit` | Bullet | `{ entityId, damage, x, z, dirX, dirZ, ownerId }` |
| `goal.scored` | Goal | |
| `bumper.hit` | Bumper | |
| `pool.spawn` | your code | `{ pool, x, y, z, ...more }` |
| `pool.release` | your code | `{ entityId }` |
| `pool.ready` | Pool | `{ pool, size }` |
| `pool.acquired` | Pool, each time a blueprint pool gives one out | `{ pool, entityId, data }` |
| `pool.spawned`, `pool.released` | Pool, only in answer to `pool.spawn` and `pool.release` | `{ pool, entityId }` |
| `physics.setVelocity` | your code | `{ entityId, vx, vy, vz }` |
| `physics.body.created`, `physics.body.disposed` | Physics | |
| `physics.pause`, `physics.resume`, `physics.setGravity`, `physics.setRestitution` | your code | |
| `arccamera.created` | ArcCamera | `{ entityId, handle, ... }` |
| `firstpersoncamera.created` | FirstPersonCamera | `{ entityId, handle }` |
| `keyboard.keydown`, `keyboard.keyup` | KeyboardInput, FirstPersonCamera | `{ code }`, such as `KeyD` or `Space` |
| `playerInput.actionPressed`, `playerInput.actionReleased`, `playerInput.moveChanged` | PlayerInput | |
| `world.entity.created`, `world.entity.removed` | World | |
| `world.paused`, `world.resumed`, `world.timeScale` | World | |

**`world.acquire` does not send `pool.spawned`, and `world.removeEntity` does not send `pool.released`.** So do not score a kill or play a sound on `pool.released`. Listen for what happened, such as `enemy.killed` or `health.died`. To clean up your own things when an entity is parked, use `onEntityRemoved`. A pool made in code with `world.registerPool` sends none of the pool events.

## Common wrong names

| Not real | Use |
|---|---|
| `enemy.hit`, `enemy.hurt`, `enemy.damaged` | `bullet.hit` to see a shot land, `health.damaged` to see health drop |
| `enemy.died` | `enemy.killed`, or `health.died` for anything with Health |
| `world.entity.spawned` | `world.entity.created` |
| `keyboard.down` | `keyboard.keydown` |

`score.updated` is real, but the Score component does not send it. Only PongDirector does. Listen for `score.changed`.

`Enemy` is only a marker component. It has no System and sends nothing.

## Things to know

- **Sending is instant.** `emit` runs every listener before it returns. A bullet can kill an enemy, park it and add score inside one `emit`. After an `emit`, check that what you hold is still `active`.
- **Send in the right order.** Bullet sends `bullet.hit` before `health.damage`, because the damage may kill the target and the death code reads the hit.
- **One System owns each event.** If two Systems send the same event for the same entity in one frame, the console warns with `[ArcadeECS race]`. The last one wins, and which is last can change.
- **Do not change a list the sender is looping over.** Note the event, and act in your own `onUpdate`.
- **Listeners in a System use `this.listen`.** It stops when the System does.
- **Both ends are components.** If a part listens for an event and nothing sends it, the missing piece is a component you still have to write or download.
- **Watch the traffic.** In `npm run dev`, F2 opens the event panel. With no browser, `npx arcade play --json` counts every event by name.
