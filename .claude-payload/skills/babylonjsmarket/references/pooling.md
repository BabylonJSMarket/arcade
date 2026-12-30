# Pools: things that spawn and die

Making and destroying entities during play is the biggest avoidable cause of a slow, stuttering game. Bullets, enemies, pickups, sparks and damage numbers all come from a pool. A pool makes its entities once. After that it parks them and hands them out.

Parked means `entity.active === false`. No System's query sees it. It keeps its components, tags and mesh.

## The easy way: a blueprint in the scene

```json
"Bullets": {
  "tags": ["bullet"],
  "components": {
    "Pool": { "name": "bullet", "size": 40 },
    "MeshPrimitive": { "primitive": "sphere", "diameter": 0.3 },
    "Shot": { "speed": 30 }
  }
}
```

Every component on the blueprint must have a `serialize()` that returns its settings. The pool copies them that way.

```ts
protected onInitialize(): void {
  this.listen<{ pool: string }>(PoolEvents.READY, ({ pool }) => {
    if (pool === 'bullet') this.ready = true
  })
}

private fire(x: number, y: number, z: number): void {
  if (!this.ready) return
  const bullet = this.world?.acquire('bullet', { x, y, z })
  if (!bullet) return
  bullet.get(ShotComponent)!.owner = this.playerId   // set the rest after acquire
}
```

You can also send `pool.spawn` with `{ pool, x, y, z }` and never touch the World. To put one back, call `world.removeEntity(entity)` or send `pool.release` with `{ entityId }`.

## The direct way

```ts
world.registerPool('spark', {
  size: 64,
  build: (entity) => { entity.addTag('spark'); entity.add(new SparkComponent()) },
  reset: (entity, data) => { entity.get(SparkComponent)!.life = data.life },
})
const spark = world.acquire('spark', { life: 0.5 })
```

`build` runs once for each slot. `reset` runs on every `acquire`: put every value back there, or the last life leaks into the next. Slots are named after the pool: `spark-0`, `spark-1`.

## Rules

1. **Size is the most you will ever have alive at once.** A full pool takes back its oldest live entity and gives it out again.
2. **Wait for `pool.ready`.** Scene pools are made on the first frame, not before. `acquire` returns `null` for a pool it does not know.
3. **Filter lookups.** `getEntitiesByTag` and `getEntitiesWithComponent` also return parked slots, and the blueprint on the first frame:

   ```ts
   const enemies = world.getEntitiesByTag('enemy').filter((e) => e.active && !e.has(PoolComponent))
   ```

4. **Leave the blueprint alone.** It carries the same components as its copies, so your System sees it on frame one. Add `excluded: [PoolComponent]` to the query.
5. **Set the pose on the component, not the mesh.** `acquire` places it at `x, y, z`. For a turn, set `MeshPrimitive.rotation` right after. `MeshPrimitiveSystem` writes both to the mesh the next time it runs. Its priority is 0, so give the System that calls `acquire` a positive one. If it runs after `MeshPrimitiveSystem`, the thing shows up one frame late. If you call `setMeshPosition` too, two Systems write one mesh.
6. **Skip your own mesh write on the first frame.** See below.
7. **`world.removeAllEntities()` really destroys pooled entities.** `removeEntity` only parks them.
8. **Ids come back.** `bullet-3` may be a new bullet. When you store something by id, starting again must be safe.

## Skipping the first frame

A System that moves its mesh every frame must not do so on the frame an entity comes out of the pool:

```ts
private parked = new Set<string>()
private justBack = new Set<string>()

protected onEntityRemoved(entity: Entity): void {
  if (!entity.active) this.parked.add(entity.id)
}

protected onEntityAdded(entity: Entity): void {
  // Only an entity that was parked gets its mesh placed for it.
  if (this.parked.delete(entity.id)) this.justBack.add(entity.id)
}

protected onUpdate(dt: number): void {
  for (const entity of this.entities) {
    const mesh = entity.get(MeshPrimitiveComponent)!
    mesh.position[0] += this.speed * dt                 // always move the data
    if (this.justBack.has(entity.id) || !mesh.handle) continue
    this.world!.renderer!.setMeshPosition(mesh.handle, mesh.position[0], mesh.position[1], mesh.position[2])
  }
  this.justBack.clear()
}
```

Do not use `isCreated` or `handle` to tell the two apart. An entity that was never in a pool often has its mesh by the time your `onEntityAdded` runs.

Scale is not restored by anyone. `setMeshScale` is safe on any frame, and you must reset it yourself.

## If your System owns something

A mesh, a label, a sound or a light that belongs to a pooled entity must survive parking:

- In `onEntityRemoved`, look at `entity.active`. `false` means parked: keep it and hide it. `true` means gone: dispose it.
- In `onEntityAdded`, show the one you already have.
- `setMeshVisible` hides one mesh, not its children. Hide extra meshes yourself.

**Hide with a different method than the one you use each frame.** A bullet that kills an enemy parks it inside the bullet's own update. So your `onEntityRemoved` runs in the middle of another System. The health bar once called `setMeshScale` both to hide and to lay itself out, and it flickered. Now it hides with `setMeshVisible`.

**The same slot can be parked and handed out in one frame.** The pool gives back the last slot it took. If you hide on park and show in `onUpdate`, you fight yourself. Write down that it was parked. Hide it in your own `onUpdate`, and skip any that are active again.

## Four bugs that passed every other check

- **`NaN` as "not set yet".** `Math.abs(next - NaN) > 0.01` is always false, so the first write never happens. Test it: `Number.isNaN(last) || Math.abs(next - last) > 0.01`.
- **Skipping the first write on an entity that is not pooled.** Nothing restores a fresh entity, so its first change is lost. That is why the code above asks whether the entity was parked.
- **A zone that pays every frame.** "Is it inside?" is true again next frame. Remember who is inside, and act only when someone enters. Forget them when they leave or go out of play.
- **Holding something that left play.** A dragged or selected entity can be parked while held. Let go in `onEntityRemoved`, and send your "ended" event from your next `onUpdate`. If not, the next entity to use that slot looks held.
