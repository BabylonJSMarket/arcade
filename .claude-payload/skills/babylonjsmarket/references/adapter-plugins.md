# Adapter plugins: when the renderer cannot do it

Sometimes a component needs an engine trick the renderer does not have: a special shader, a post effect, an engine's own particle system. That code goes in the component's `adapter/` folder. It is the only place in a component that may import `@babylonjs/*` or `three`.

First check that you need one. Read the method list in `node_modules/@babylonjsmarket/ecs/dist/Renderer/types.d.ts`, and look for a component that already does it.

## The parts

```
src/components/Sparkle/
  Sparkle.defs.ts              the plugin's name and its interface, with no engine types
  Sparkle.core.ts              the math
  Sparkle.ts                   the System; asks for the plugin by name
  adapter/
    register.ts                picks the file for the engine that is running
    Sparkle.babylon.ts         BabylonJS calls
    Sparkle.three.ts           three.js calls
    Sparkle.lite.ts            Babylon Lite calls
```

```ts
// Sparkle.defs.ts
import type { MeshHandle } from '@babylonjsmarket/ecs/renderer-types'
export const SPARKLE_EXTENSION = 'sparkle'
export interface SparkleExtension {
  attach(mesh: MeshHandle, amount: number): void
  detach(mesh: MeshHandle): void
}
```

```ts
// Sparkle.ts, inside the System
const sparkle = this.world?.renderer?.extension<SparkleExtension>(SPARKLE_EXTENSION)
if (!sparkle) {
  if (!this.warned) { console.warn('Sparkle: no plugin for this engine'); this.warned = true }
  return
}
```

```ts
// adapter/register.ts
import { SPARKLE_EXTENSION } from '../Sparkle.defs'

interface Host { readonly kind: string; registerExtension(name: string, impl: object): void }

export async function registerSparkleExtension(host: Host): Promise<void> {
  switch (host.kind) {
    case 'babylon': {
      const { createBabylonSparkle } = await import('./Sparkle.babylon')
      host.registerExtension(SPARKLE_EXTENSION, createBabylonSparkle(host as never))
      return
    }
    case 'three': {
      const { createThreeSparkle } = await import('./Sparkle.three')
      host.registerExtension(SPARKLE_EXTENSION, createThreeSparkle(host as never))
      return
    }
    case 'babylon-lite': {
      const { createLiteSparkle } = await import('./Sparkle.lite')
      host.registerExtension(SPARKLE_EXTENSION, createLiteSparkle(host as never))
      return
    }
    default:
      return
  }
}
```

`src/main.ts` finds every `src/components/*/adapter/register.ts` and calls each export named `register...Extension` before the first scene. You add nothing. **Restart `npm run dev` after adding a new one.** The list is made when the server starts.

`ToneMapping` in `src/components/` is a small, complete example.

## Rules

- **Import each engine file with `await import`**, inside its `case`. Then a three.js game never downloads BabylonJS.
- **Cover all three engines**, or fall back to something plainer and say so.
- **Warn once, then carry on.** The game must run without the plugin. That is also what happens in tests.
- **Keep math out of the plugin.** Where things go, colors, timing: that belongs in `.core.ts`, where a test can reach it.
- **Dispose what you make**, and hide it when the entity is parked.
- **Plugin calls are not watched for races.** Take care that only one System uses each one.

## Getting at the engine

The adapter hands plugins the real engine objects:

| Engine | Useful methods on the adapter |
|---|---|
| BabylonJS | `getScene`, `getMeshObject`, `getMeshRoot`, `getBabylonCamera`, `getOrbitCamera`, `getPhysicsBody`, `getHavokPlugin`, `getBone`, `getAnimationGroup`, `addAnimationGroups`, `getRenderPipeline`, `getTextureObject` |
| three.js | `getSceneObject`, `getMeshObject`, `getMeshRootObject`, `getMixer`, `getBone`, `getRapierBackend`, `getRenderCameraObject`, `getRendererObject`, `addPostPass`, `removePostPass` |
| Babylon Lite | `getScene`, `getEngine`, `getMeshObject`, `getMeshRoot`, `getOrbitCamera`, `getPhysicsBody`, `getHavokWorld`, `getAnimationGroup` |

These belong to one adapter class each. They are not in the shared `RendererAdapter` type, so only plugins may use them. In three.js the scene is `getSceneObject`, not `getScene`.

Check every engine call against that engine's own `.d.ts` files in `node_modules`.

## Things that cost people hours

- **Extra meshes:** make them children of the component's mesh. They then follow its position and its `setMeshScale`. In BabylonJS, a billboard child ignores its parent's turn.
- **BabylonJS glow only lights meshes on its list.** Find the layer with `scene.effectLayers.find((l) => l.getClassName() === 'GlowLayer')`, then call `addIncludedOnlyMesh(mesh)`. A `ShaderMaterial` also needs `referenceMeshToUseItsOwnMaterial(mesh)`. The layer may arrive after your mesh, so try each frame until it is there.
- **three.js post effects:** `addPostPass(pass, { before: 'bloom' })` or `{ before: 'output' }`. It resolves to `true` once it is running. A pass with a `camera` field is given the active camera each frame. You own the pass: take it out with `removePostPass` and dispose it.
- **Babylon Lite is left-handed inside.** The adapter's own methods hide that. Your plugin does not get that help: flip z on points and directions, and turn a spin `(x, y, z)` into `(-x, -y, z)`.
- **Do not write a plain `import ... from '@babylonjs/lite'`.** Projects on another engine may not have it, and their build would fail. Put the package name in a variable and load that: `import(/* @vite-ignore */ name)`.
- **Babylon Lite post effects** go through the scene's frame graph. A task cannot be removed, and one added after the scene is registered is not recorded. Add it early and switch it on and off.
- **Is it even installed?** In the browser console, ask `game.renderer.extension('sparkle')` before you debug pixels. (`game` must be put on `window` first.)
