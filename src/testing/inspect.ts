/**
 * Reading a running game back.
 *
 * `arcade play --shot` sends the SOURCE of these functions into Chrome and runs
 * them there, so each one must stand alone: no imports, no helpers from outside
 * its own body.
 */

/** One entity, as `arcade play --json` prints it. */
export interface EntityReport {
  id: string;
  name: string;
  tags: string[];
  active: boolean;
  /** Where it is, or null for things with no place (a light, a score). */
  position: [number, number, number] | null;
}

interface Bus {
  emit(type: string, data?: unknown): void;
  emitImmediate(type: string, data?: unknown): void;
}

/** Count every event the bus sends, by name, into `counts`. */
export function countEvents(bus: Bus, counts: Record<string, number>): void {
  for (const method of ['emit', 'emitImmediate'] as const) {
    const send = bus[method];
    bus[method] = function (this: Bus, type: string, data?: unknown) {
      counts[type] = (counts[type] ?? 0) + 1;
      send.call(this, type, data);
    };
  }
}

/** Every entity in the world and where it is. The debug panels' own (`__debugger`) are left out. */
export function listEntities(
  world: { getEntities(): unknown[] },
  renderer: object,
): EntityReport[] {
  type Loose = Record<string, any>;
  const vec = (v: any): [number, number, number] | null => {
    const a = Array.isArray(v) ? v : v && typeof v === 'object' ? [v.x, v.y, v.z] : [];
    if (a.length < 3 || ![0, 1, 2].every((i) => Number.isFinite(a[i]))) return null;
    const round = (n: number) => Math.round(n * 1000) / 1000 || 0;
    return [round(a[0]), round(a[1]), round(a[2])];
  };
  const r = renderer as Loose;
  return (world.getEntities() as Loose[]).filter((e) => !String(e.id).startsWith('__')).map((e) => {
    const parts = e.getComponents() as Loose[];
    let position: [number, number, number] | null = null;
    // The mesh the renderer drew is the truth: physics moves it, not the component.
    for (const c of parts) {
      const type = (c.constructor as Loose).componentType;
      if ((type !== 'MeshPrimitive' && type !== 'Mesh') || !c.handle) continue;
      // The mock renderer answers [0, 0, 0] for a mesh it was never told to move.
      if (r.meshWorldPositions instanceof Map && !r.meshWorldPositions.has(c.handle)) continue;
      try {
        position ??= vec(r.getMeshWorldPosition(c.handle, [0, 0, 0]));
      } catch {
        /* the mesh is gone; use the component's own numbers */
      }
    }
    for (const c of parts) position ??= vec(c.position) ?? vec(c.params?.position) ?? vec(c);
    return { id: String(e.id), name: e.name || String(e.id), tags: [...e.getTags()], active: !!e.active, position };
  });
}
