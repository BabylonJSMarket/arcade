# Physics, prediction and fixed steps

## The Physics component

```json
"Ball": {
  "components": {
    "MeshPrimitive": { "primitive": "sphere", "diameter": 1, "position": [0, 5, 0] },
    "Physics": { "shapeType": "sphere", "motionType": "dynamic", "mass": 1, "restitution": 0.6 }
  }
}
```

| `motionType` | Means | Who moves it |
|---|---|---|
| `dynamic` (default) | falls, bounces, is pushed | the engine |
| `static` | never moves: floors, walls | nobody |
| `kinematic` | moves by code and pushes others: lifts, paddles | your System |

`shapeType` is `sphere` (default), `box`, `capsule` or `mesh`. A dynamic `mesh` body is wrapped in its outer hull, so hollows are filled in (0.9.31).

- **Do not call `setMeshPosition` on a dynamic body.** The engine puts it back. Send `physics.setVelocity` with `{ entityId, vx, vy, vz }`.
- **The body comes later than the mesh.** Physics engines load a few frames after the scene. Wait for `physics.body.created`. If you call `physicsCreateBody` yourself, it returns `false` until the mesh is there; ask again next frame.
- **`setMeshScale` does not resize the body.** Set the size on the MeshPrimitive.
- **A parked entity loses its body** and gets a new one when it comes back out of the pool.
- **Slow motion works.** Bodies follow `world.timeScale` (0.9.29).
- **Fast, small things pass through thin walls.** Raise `simulationHz` (pinball uses about 240), or sweep a line from the old spot to the new one, as Bullet does.
- **Many games need no physics engine.** Simple movers and distance checks are steadier, and `arcade play` can test them.

## Rays and joints

The Physics component ships a plugin for questions the renderer has no method for:

```ts
import { PHYSICS_EXTENSION, type PhysicsExtension } from '../Physics/Physics.defs'

const physics = this.world?.renderer?.extension<PhysicsExtension>(PHYSICS_EXTENSION)
if (physics?.canQuery()) {
  const hit = physics.raycast([x, 1, z], [x, -10, z])
}
```

It has `raycast`, `sphereCast`, `resizeBoxBody`, `setBodyAngularVelocity` and `setBodyDrivenByMesh`. Some engines also have joints and groups: `joinBodies`, `setBodyGroup`, `setBodyDamping`. Those are optional, so check before you call.

Ask `canQuery()` each time until it is true. Before that, "no hit" means "not ready", not "nothing there".

## An aim line that tells the truth

If the game draws where a shot will go, the line and the shot must do the same math in the same order.

1. **Share the step function.** Put it in a `.core.ts`. The System and the aim line both call it.
2. **Share the step size.** Run the game at a fixed step. Collect `dt` and spend it in equal pieces:

   ```ts
   this.left += Math.min(dt, 0.1)
   while (this.left >= STEP) {
     stepBody(body, STEP)
     this.left -= STEP
   }
   ```

   With a changing `dt`, two paths past a heavy planet end up far apart.
3. **Do everything that touches the body inside that step.** Pulls, hits, portals and goals, in one fixed order, for both. A System that checks a portal or a goal once a frame will disagree with the line just when it matters. In SpaceGolf the line said "on target" and a black hole beside the portal ate the rock.
4. **Stop the body on the step it reaches a goal.** Then the once-a-frame goal System finds it there. Before this fix, 34 of 281 test shots did not match the line at 60 fps, and 77 did not at 30 fps. Only stop a body that comes in. One that starts the frame inside may fly on.

The part that steps the body owns all of this. Other components give it data and plain functions, and react to its events.

**Prove it with a test.** Fire a fan of shots through the real Systems at 30, 60 and 120 frames a second. The end of each must match the line.

## Small things worth knowing

- **Pushing is pulling with a minus sign.** If your pull is `mass * d / (r² + e²)^1.5`, a negative mass pushes. You need no new code.
- **Check levels with a script.** Levels are data. A test can load the core math, try thousands of random setups and count how many win. That found a level nobody could win, and one that won by itself.
