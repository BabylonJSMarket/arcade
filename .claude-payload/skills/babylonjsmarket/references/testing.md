# Testing a game with no person watching

A clean type check does not mean the game works. Wrong event names, a System that never matches, and a mesh that never appears all build fine. Use these four, cheapest first.

| Check | Catches | Misses |
|---|---|---|
| `npm run lint` | names that do not exist, broken import rules | wrong behavior |
| `npm test` | wrong math, a System that ignores its input | whole-game problems |
| `npx arcade play` | missing components, errors, events that never fire, things that do not move | anything about how it looks; real physics |
| `npx arcade play --shot` | a black screen, wrong size, wrong place | things that need a longer look |

## `arcade play`

It runs a real scene with no browser and no graphics card. The 3D engine is swapped for a stand-in that only records calls.

```bash
npx arcade play                       # DEFAULT_SCENE
npx arcade play level-2 --json        # a name in SCENES
npx arcade play public/scenes/x/scene.json --json
npx arcade play --do "wait 1; hold KeyD 1.5; press Space; click 640 400; wait 2" --json
npx arcade play --script steps.json --json
```

| Step in `--do` | In a script file | Does |
|---|---|---|
| `wait 1` | `{ "wait": 1 }` | runs 1 second of game time |
| `hold KeyD 1.5` | `{ "hold": "KeyD", "seconds": 1.5 }` | holds a key while time runs |
| `press Space` | `{ "press": "Space" }` | taps a key |
| `click 640 400` | `{ "click": [640, 400] }` | clicks the canvas, in CSS pixels |

Keys use browser code names: `KeyD`, `ArrowLeft`, `Space`, `Digit1`.

`--json` prints one document:

```json
{
  "ok": true, "scene": "game", "seconds": 4.5,
  "missing": [], "errors": [], "warnings": [],
  "events": { "keyboard.keydown": 2, "score.changed": 1 },
  "entities": [{ "id": "Player", "name": "Player", "tags": ["player"], "active": true, "position": [3, 1, 0] }]
}
```

Exit codes: 0 clean, 1 errors or missing components, 2 wrong use.

`setTimeout`, `setInterval` and `Date.now` run on game time here. A timer set for 3 seconds needs `wait 3` or more to fire.

**Read it with a question in mind.** `ok: true` only says nothing crashed.

- Held `KeyD`? The player's `position` should have changed. Run once with the key and once without, and compare.
- Shot something? Look for `bullet.hit` and `enemy.killed` in `events`.
- An event you expected is missing? Then its sender never ran, or the name is wrong.
- A `[ArcadeECS race]` warning? Two Systems fight over one mesh. See [renderer](renderer.md).

**What it cannot show.** The stand-in has no physics engine, so a dynamic body does not fall, bounce or hit. It does not run adapter plugins, so effects do not appear. Use `--shot` for both. It also cannot tell what is under the mouse: `pickAtScreenPoint` always gives `null`, and `screenToWorldPoint` ignores where you clicked. Check aiming and picking with `--shot`.

## A picture

```bash
npx arcade play --do "wait 2; hold KeyW 1" --shot shot.png
```

This runs the same steps in the Chrome on this machine and saves a picture. Then open the picture and look. Ask: is the thing I made on screen, the right size, the right way up, lit, and not covered? The report then comes from that Chrome run too, with real physics, so check `entities` as well as the picture. Exit 1 with a message means Chrome was not found. In that case say you could not check how it looks.

## Your own tests: `bootGame`

`bootGame` is what `arcade play` runs on. Use it for behavior that must stay fixed.

```ts
import { describe, it, expect } from 'vitest'
import { bootGame } from '@babylonjsmarket/arcade/testing'
import { SCENES } from './index'

describe('level 1', () => {
  it('gives a point when the player reaches the coin', async () => {
    const game = await bootGame(SCENES['level-1'])
    try {
      game.hold('KeyD', 1.5)
      game.step(0.5)
      expect(game.missing).toEqual([])
      expect(game.errors).toEqual([])
    } finally {
      game.dispose()
    }
  })
})
```

| Member | Does |
|---|---|
| `step(seconds)` | runs game time |
| `hold(code, seconds)`, `press(code)`, `click(x, y)` | input |
| `project(x, y, z)` | where a world point lands on the canvas, for `click`. `null` when it is out of view, and always with an ArcCamera |
| `system(name)` | a running System by class name |
| `missing`, `errors`, `warnings` | what went wrong |
| `dispose()` | cleans up. Always call it |

To run `setTimeout` on game time in a test, pass `{ gameTimers: true }` as the second argument.

A new project has one example test to copy. If a type here differs from the installed `@babylonjsmarket/arcade/testing`, follow the installed one.

## Testing one component

```ts
import { World, MockRendererAdapter } from '@babylonjsmarket/ecs'

const renderer = new MockRendererAdapter()
const world = new World({ renderer })
world.addSystem(DashSystem)
const player = world.createEntity('Player')
player.add(new DashComponent({ speed: 10 }))
world.update(1 / 60)
```

- `renderer.calls` lists every renderer call, so you can check what a System asked for.
- Test the `.core.ts` math on its own. It is the easiest to test and the most worth testing.
- Test both orders: System first then entities, and entities first then System. Both happen in real games.
- Try uneven frame times, such as 1/30 and 1/144. The result should match.
- **Fake plugins only.** The mock says its `kind` is `'babylon'`, so a real `register...Extension` would load BabylonJS and crash. Give it a stand-in: `renderer.registerExtension(NAME, fake)`.
- Make a new World and a new bus for each test.
- A test that needs `document` can use `jsdom`, which a new project installs. `bootGame` starts its own page.

## Contract tests

`runMechanicContract` runs the standard checks on a component: it saves and loads, its event names are well formed, its System takes only the bus, and it cleans up.

```ts
import { runMechanicContract } from '@babylonjsmarket/ecs/testing'
import { ScoreEvents, ScoreInputEvents } from './Score.events'
import { ScoreComponent, ScoreSystem } from './Score'

runMechanicContract({
  name: 'Score',
  componentClass: ScoreComponent,
  systemClass: ScoreSystem,
  sampleInput: { defaultPoints: 3 },
  events: { input: [ScoreInputEvents.ADD], output: [ScoreEvents.CHANGED] },
  makeInputPayload: () => ({ ownerEntity: 'p1', points: 7 }),
})
```

## Reporting

Say what you ran and what it showed. If a check could not run, say which one and why. "Lint and tests pass; I could not take a picture because Chrome is not installed" is a good report. "It works" is not.
