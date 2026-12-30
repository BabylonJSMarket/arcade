# Play and test with nobody watching

A type check cannot tell you that a coin gives no points or that a level is black. `arcade play` runs the real game, presses the keys you name, and reports what happened. It is made for tests, for scripts, and for AI coding tools.

## Run a scene

Inside a project:

```bash
npx arcade play                      # the default scene, for 2 seconds
npx arcade play level-2              # a name in src/scenes/index.ts
npx arcade play public/games/frogger/scene.json
npx arcade play --do "wait 1; hold KeyD 1.5; press Space; click 640 400; wait 2"
```

| Step | In a script file | What it does |
| --- | --- | --- |
| `wait 1` | `{ "wait": 1 }` | Runs 1 second of game time |
| `hold KeyD 1.5` | `{ "hold": "KeyD", "seconds": 1.5 }` | Holds a key |
| `press Space` | `{ "press": "Space" }` | Taps a key |
| `click 640 400` | `{ "click": [640, 400] }` | Clicks the canvas. The view is 1280 × 720 |

Keys use the browser's code names: `KeyD`, `ArrowLeft`, `Space`, `Digit1`. For a long list of steps, use `--script steps.json`.

## Read the report

`--json` prints one JSON document and nothing else. Anything the game prints goes to stderr.

```json
{
  "ok": true,
  "scene": "game",
  "seconds": 2.017,
  "missing": [],
  "errors": [],
  "warnings": [],
  "events": {"world.update.start":121,"score.changed":1},
  "entities": [
    {"id":"Hero","name":"Hero","tags":["player"],"active":true,"position":[3,1,0]}
  ]
}
```

| Field | Meaning |
| --- | --- |
| `missing` | Components the scene names that are not in `src/components/` |
| `errors` | Every `console.error`, and anything a component threw, with the file and line |
| `warnings` | Every `console.warn`, and files the scene points at that are not in `public/` |
| `events` | How many times each event was sent |
| `entities` | Everything in the world and where it ended up |

Play stops at the first error a System throws, because that System would throw again on every frame. The error says when it happened.

| Exit code | Meaning |
| --- | --- |
| 0 | No errors, nothing missing |
| 1 | Errors, missing components, or it could not run |
| 2 | Wrong use: an unknown option, step, key or scene, or a file that is not a scene |

`ok: true` means nothing broke. It does not mean the game does what you wanted. Read `events` and `entities` for that.

## Take a picture

```bash
npx arcade play --do "hold KeyW 1" --shot shot.png
```

`--shot` plays the same steps in the Chrome on your machine, against the project's own dev server, and saves a picture. The report comes from that run too, so it includes real physics. If you name a scene, `src/main.ts` has to load it from `?scene=` in the page address, as a new project's does. If it plays another scene, that is an error. It uses a fresh, temporary Chrome profile, never yours, and closes Chrome and the server when it is done.

Edge, Brave and Chromium work as well. If yours is somewhere unusual, set `CHROME_PATH`.

## What each one can see

| | `arcade play` | `arcade play --shot` |
| --- | --- | --- |
| Speed | About a second | 5 to 15 seconds |
| Your components and Systems | Yes | Yes |
| Keys and clicks | Yes | Yes |
| Physics bodies fall and collide | No | Yes |
| Engine plugins (`adapter/register.ts`) | No | Yes |
| How it looks | No | Yes |

Without `--shot`, seconds are game time and pass much faster than real ones. `setTimeout`, `setInterval`, `requestAnimationFrame`, `performance.now` and `Date.now` run on game time too, so a one-second timer fires one second into the play. A timer set for later than the play lasts never fires, so `wait` long enough to see it.

Loading takes real time. At the end, play waits up to 5 seconds for fetches that are still running. If one is not done by then, a warning names it.

A click without `--shot` always lands on the canvas, never on an HTML button over it.

## Your own tests

`arcade play` runs on `bootGame`, and so can your tests. A new project has one to copy, in `src/scenes/scenes.test.ts`.

```ts
import { expect, it } from 'vitest';
import { bootGame } from '@babylonjsmarket/arcade/testing';
import { SCENES } from './index';

it('walks right while D is held', async () => {
  const game = await bootGame(SCENES['level-1']);
  try {
    const x = () => game.entities().find((e) => e.id === 'Hero')!.position![0];
    const start = x();
    game.hold('KeyD', 1);
    expect(x()).toBeGreaterThan(start);
    expect(game.errors).toEqual([]);
  } finally {
    game.dispose();
  }
});
```

It finds `src/registry.ts` by itself. Outside a scaffold, pass your own: `bootGame(scene, { registry: REGISTRY })`.

| Member | What it does |
| --- | --- |
| `step(seconds)` | Runs game time, 60 frames a second |
| `wait(seconds)` | The same, but `await` it: promises and fetches finish between frames |
| `hold(code, seconds)`, `press(code)`, `click(x, y)` | Input. A tap or a click lasts one frame |
| `keyDown`, `keyUp`, `pointerDown`, `pointerUp` | The halves of those, to hold two keys at once or to drag |
| `entities()`, `events`, `seconds` | What the report shows |
| `loading` | Addresses still being fetched from the network |
| `system(name)` | A running System by class name |
| `project(x, y, z)` | Where a world point lands on the canvas, or `null`. It only knows perspective cameras, not `ArcCamera` |
| `world`, `eventBus`, `renderer`, `canvas`, `game` | The real objects |
| `missing`, `errors`, `warnings` | What went wrong |
| `dispose()` | Stops the game. Always call it |

`step` throws what a System throws, so the test fails there.

In a test, `setTimeout` is the real one, so `step(2)` does not fire a one-second timer. To run timers on game time, as `arcade play` does, use `bootGame(scene, { gameTimers: true })`. They stop between steps, so do not await your own `setTimeout` before `dispose()`.

## A project made before this

```bash
npm install -D jsdom       # the page the game runs in
npx arcade agents          # AGENTS.md and the skill, for AI tools
```

## Files for AI tools

A new project has `AGENTS.md`, a short file AI coding tools read first, and the full `babylonjsmarket` skill in `.claude/skills/` and `.agents/skills/`. `npx arcade agents` adds them to an older project, or brings them up to date. It leaves a file you changed alone, unless you add `--overwrite`.

There is no `CLAUDE.md`, because Claude Code reads `AGENTS.md` when there isn't one. If you have a `CLAUDE.md`, add this line to it: `@AGENTS.md`.
