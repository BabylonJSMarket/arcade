# Scenes and projects

## A scene

```json
{
  "name": "level-1",
  "gameTitle": "My Game",
  "sceneTitle": "Level 1",
  "clearColor": [0.02, 0.02, 0.05, 1],
  "entities": {
    "World": { "tags": ["world"], "components": { "Score": {} } },
    "Camera": { "components": { "ArcCamera": { "distance": 8, "targetOffset": [0, 1, 0] } } },
    "Sun": { "components": { "DirectionalLight": { "direction": [-0.3, -0.85, -0.4], "intensity": 1.1 } } },
    "Floor": { "components": { "MeshPrimitive": { "primitive": "ground", "width": 20, "depth": 20 } } },
    "Player": {
      "tags": ["player"],
      "components": { "MeshPrimitive": { "primitive": "capsule", "height": 2, "position": [0, 1, 0] } }
    }
  }
}
```

- Give every scene its own `name`. Scenes are remembered by name, so two with the same name mix up.
- The key (`"Player"`) is the entity's id. Other components point at it by that id.
- A component's name is its folder in `src/components/`. Its settings are what the constructor in `<Name>.defs.ts` takes.
- Positions are `[x, y, z]`, y is up, angles are radians, colors run from 0 to 1.
- No camera means a black screen. No light means dark shapes.
- **Only components the scene names get their System.** If code adds a component of a type the scene never mentions, nothing runs it, and nothing warns you. Name it somewhere in the scene, even as `{}` on the world entity.
- An unknown name prints a console warning and is skipped. `npx arcade play --json` lists it under `missing`.
- In a project, scenes are usually `.ts` files that export this same object, listed in `src/scenes/index.ts`. JSON files work too, in `public/`.

## A new project

```bash
npm create @babylonjsmarket/arcade my-game -- --kind game
```

| Flag | Means |
|---|---|
| `--kind game` | one game, one starter scene |
| `--kind arcade` | a room you walk around, with a cabinet for each game (the default) |
| `--renderer babylon`, `babylon-lite` or `three` | the engine |
| `--no-core` | do not download the free components |
| `--overwrite` | write over files that are already there |

`bjs create my-game --kind game` does the same and remembers the project for later `bjs download` calls.

The free core components are downloaded into `src/components/` when the project is made. They are yours to edit. `npx arcade core` fetches any that are missing. There is nothing to "eject": `arcade eject` and `registerArcadePlugins` are gone.

Run `npx arcade init` inside an arcade project and it adds another game instead: `public/games/<name>/scene.json`, `src/games/<name>/index.ts` and a cabinet.

`npx arcade agents` adds `AGENTS.md` and this skill to a project that does not have them, or brings them up to date. It leaves files a person changed alone unless you pass `--overwrite`.

## What each file does

| File | Job |
|---|---|
| `src/main.ts` | starts the renderer, installs adapter plugins, loads the first scene |
| `src/registry.ts` | finds every folder in `src/components/` by name |
| `src/scenes/index.ts` | `SCENES` and `DEFAULT_SCENE` |
| `src/games/index.ts` | `GAMES`, in an arcade project |
| `vite.config.js`, `eslint.config.js` | build, test and lint settings |

`?scene=/path/to/scene.json` in the address loads that scene instead.

## ArcadeGame

```ts
import { ArcadeGame } from '@babylonjsmarket/arcade'
import { BabylonAdapter } from '@babylonjsmarket/ecs/babylon'

const game = new ArcadeGame(new BabylonAdapter(), { componentRegistry: REGISTRY })
await game.init(canvas)
await game.loadScene(scene)
game.start()
```

- For three.js use `ThreeAdapter` from `@babylonjsmarket/ecs/three`. For Lite use `BabylonLiteAdapter` from `@babylonjsmarket/ecs/babylon-lite`. Choose once, here.
- To change scenes, `await game.loadScene(next, { replace: true })`. Without `replace`, the new scene is added to the old one.
- `loadScene` starts the Systems **before** it adds the entities. So `this.entities` is empty in `onInitialize`. Set things up in `onEntityAdded` or in the first `onUpdate`.
- A System can also be added to a running world. Then it is given the entities that are already there. Write Systems that work both ways.

## Controls help

A scene may list its keys, and the arcade's help overlay shows them:

```json
"controls": [{ "key": "WASD", "label": "Move" }, { "key": "Space", "label": "Jump" }]
```

## Page HUDs

Health numbers, menus and score lines can be plain HTML over the canvas. Make them a System too.

- Check `typeof document !== 'undefined'` first. Tests have no page.
- Build the elements when the entity arrives, not in `onInitialize`.
- Add one `<style>` with an id, and only once.
- Remove your root element in `onShutdown`.
- Set `this.pauseable = false` if it must work while the game is paused.
- Only listen and send events. Never call another System from a HUD.
- Give the root `pointer-events: none`, and turn it on for buttons only. If not, the HUD eats clicks meant for the game.
