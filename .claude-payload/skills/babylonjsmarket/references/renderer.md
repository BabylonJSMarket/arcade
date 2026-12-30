# The renderer: meshes, cameras, pointers

Game code never imports `@babylonjs/*` or `three`. It calls `this.world.renderer`, which is a `RendererAdapter`. The same component then runs on BabylonJS, Babylon Lite, three.js, and the mock used in tests.

Do not count on lint to catch an engine import. It checks `.core.ts`, `.viz.tsx` and `.panel.tsx` files, but may say nothing about `<Name>.ts` or `<Name>.defs.ts` in `src/components/`. Look for yourself. This should print nothing:

```bash
grep -rnE "from ['\"](@babylonjs/|three)" src/components | grep -v /adapter/
```

The full list of methods is in `node_modules/@babylonjsmarket/ecs/dist/Renderer/types.d.ts`. This page is a map of it, plus what the types do not say.

## What it can do

| Job | Methods |
|---|---|
| Make and move meshes | `createMesh`, `setMeshPosition`, `setMeshRotation`, `setMeshOrientation`, `setMeshScale`, `setMeshGeometry`, `getMeshWorldPosition`, `disposeMesh` |
| Change how they look | `setMeshColor`, `setMeshVisible`, `setMeshBillboardMode`, `setMeshSkin`, `setMeshEmissiveById`, `setMeshReceiveShadows`, `attachShadowCaster` |
| Load models | `loadMesh`, `loadModelTemplate`, `instantiateModel`, `setModelVisible`, `setModelAlpha`, `disposeModel` |
| Animate | `playAnimation`, `stopAnimation`, `setAnimationWeight`, `setAnimationSpeed` |
| Lights | `createDirectionalLight`, `createHemisphericLight`, `createPointLight`, `createSpotLight`, `updateLightIntensity`, `setLightPosition`, `setLightColor`, `disposeLight` |
| Cameras | `createArcCamera`, `createPerspectiveCamera`, `setActiveCamera`, `setCameraPose`, `getCameraPose`, `setCameraTarget`, `getCameraForward`, `getCameraRight`, `getCameraUp`, `setCameraFov`, `setCameraControlsEnabled` |
| Screen and world | `screenToWorldPoint`, `worldToScreen`, `pickAtScreenPoint`, `getRenderingCanvas` |
| Lines, text, cards, sparks | `createLineSystem`, `updateLineSystem`, `createLabel`, `setLabelText`, `createCardMesh`, `createParticleEmitter`, `createDynamicTexture` |
| Glow, fog, sky | `setGlowLayer`, `addGlowMesh`, `setFog`, `createSkybox`, `setEnvironmentTexture` |
| Physics | `physicsCreateBody`, `physicsSetBodyVelocity`, `physicsGetBodyState`, `physicsSetGravity` |
| Sound | `createSound`, `playSound`, `stopSound`, `setSoundVolume`, `attachSoundToMesh` |
| Speed checks | `getFrameTimings`, `getRenderStats`, `setRenderScale` |

Most of these already have a component: MeshPrimitive, Mesh, the lights, ArcCamera, Physics, Sound, GlowLayer. Use the component. Call the renderer yourself only for what your own System adds.

Not real, though often written: `getActiveCamera`, `physicsResizeBoxBody`, `replaceMeshGeometry`. To resize a physics box, use the Physics plugin's `resizeBoxBody` (see [physics](physics.md)). To change a shape, use `setMeshGeometry`.

## What Babylon Lite leaves out

These exist there and give no error, but do not do the job:

| Method | On Babylon Lite |
|---|---|
| `pickAtScreenPoint` | always `null`, so a click never hits. See "Pointers" for what to use |
| `worldToScreen` | always `false` with an ArcCamera. It works with a perspective camera |
| `createSkybox`, `setMeshBillboardMode`, `setMeshSkin` | nothing happens |
| `createSound`, `playSound` | silent |

`src/main.ts` shows which engine a project uses.

## Meshes

- **Handles are opaque.** Do not look inside one. Do not save one on a component.
- **A mesh may not exist yet.** `MeshPrimitiveComponent.handle` is empty until its System has run. Skip and try next frame.
- **Move both the data and the mesh.** Changing `MeshPrimitive.position` does not move the mesh by itself. A mover does both:

  ```ts
  mesh.position[0] += velocity * dt
  renderer.setMeshPosition(mesh.handle, mesh.position[0], mesh.position[1], mesh.position[2])
  ```

  The exception is the frame an entity leaves a pool. See [pooling](pooling.md).
- **Angles are radians.**
- **Turning on more than one axis: use `setMeshOrientation`** with a quaternion. The engines apply x, y and z in different orders, so `setMeshRotation` with two or three angles can look different in each.
- **To point a tall mesh (such as a cylinder) along a unit direction `d`** with `setMeshRotation` in BabylonJS: `x = Math.acos(d.y)`, `y = Math.atan2(d.x, d.z)`, `z = 0`.
- **`setMeshScale` changes only the picture.** The physics body and the bounding box stay the same size. There is no working scale event: `meshprimitive.scale.set` does nothing. Call `setMeshScale` from your System.
- **`setMeshVisible` hides one mesh, not its children.** For a loaded model, `setModelVisible` hides the whole thing.

## Cameras

- **There is no "get the active camera".** Camera components announce themselves. Listen for `arccamera.created` or `firstpersoncamera.created` and keep `handle`. Some downloaded cameras send `camera.active.changed` with `{ entityId, handle }` when they take over.
- **Every camera you create takes the screen.** To go back to an older one, call `setActiveCamera(handle)` (0.9.26).
- **Use one camera component in a scene** unless something switches between them on purpose.
- **ArcCamera moves on drag.** Set `controlsEnabled: false` when the game itself uses dragging.
- **Movement that follows the camera:** use `getCameraForward` and `getCameraRight`, drop the y part, and normalize. Do not work out left and right yourself; the engines differ and the adapter hides it.

If you build a camera orientation by hand: with no rotation it looks along +Z with +Y up, and world +X is on the **left** of the screen. The screen's right is `forward × up`. A top-down view with +X on the right has forward `(0, -1, 0)` and up `(0, 0, -1)`.

## Pointers

- **Listen for pointer events** (`pointerdown`, `pointermove`, `pointerup`) on `renderer.getRenderingCanvas()`. `mousedown` may never arrive there.
- **Only store values in the handler.** Move things in `onUpdate`. A handler runs between frames, so a mesh write from it fights the System that owns the mesh.
- **Remove the handlers in `onShutdown`.**
- **`pickAtScreenPoint(x, y)`** wants CSS pixels from the corner of the canvas:

  ```ts
  const box = canvas.getBoundingClientRect()
  const hit = renderer.pickAtScreenPoint(event.clientX - box.left, event.clientY - box.top)
  ```

  On Babylon Lite this is always `null`. There, and in any part meant for every engine, get a ray from `screenToWorldPoint` (next) and find the entity it passes closest to. For things with a Physics body, `raycast` from the near point to a far one does it: see [physics](physics.md).

- **`screenToWorldPoint(camera, nx, ny, distance, out)`** wants 0 to 1 across the canvas, from the top left. `distance` runs along the ray from the near plane, so one fixed distance gives a curved surface, not a flat one. To find a spot on the ground, get two points and cross the plane yourself:

  ```ts
  renderer.screenToWorldPoint(camera, nx, ny, 0, this.a)
  renderer.screenToWorldPoint(camera, nx, ny, 1, this.b)
  const t = (groundY - this.a[1]) / (this.b[1] - this.a[1])
  const x = this.a[0] + (this.b[0] - this.a[0]) * t
  const z = this.a[2] + (this.b[2] - this.a[2]) * t
  ```

- **`worldToScreen(x, y, z, out)`** gives CSS pixels, for placing page elements over the game. It returns `false` and leaves `out` alone when the point is behind the camera.
- **A click is a press and a release that stayed put.** Track the farthest the pointer moved, not only where it ended. If the press grabbed something, the release is not a click, even if that thing has since left play.

## Races

In development the World watches renderer calls whose names start with `set`, `update`, `attach`, `detach`, `dispose`, `replace` or `nudge`. When two Systems make the same one on the same mesh in one frame, the console prints:

```
[ArcadeECS race] Adapter race in frame: "setMeshPosition" on handle "Hero" was called by multiple systems [...]
```

That is a real bug, seen as flicker. Pick one System to own that property. `<external>` in the list means the call came from outside any System, such as a DOM handler.

No warning does not prove there is no race. Calls such as `physicsSetBodyVelocity` and `playAnimation` are not watched, and neither are calls made by adapter plugins.
