import { describe, it, expect } from 'vitest';
import { countEvents, listEntities } from './inspect';

class MeshPrimitive { static componentType = 'MeshPrimitive'; constructor(public handle: unknown, public position?: unknown) {} }
class Other { static componentType = 'Other'; constructor(data: object) { Object.assign(this, data); } }
const entity = (components: object[], more: object = {}) => ({
  id: 'e', name: '', active: true, getTags: () => ['t'], getComponents: () => components, ...more,
});
const place = (components: object[], renderer: object = {}) =>
  listEntities({ getEntities: () => [entity(components)] }, renderer)[0].position;

describe('countEvents', () => {
  it('counts each name and still sends', () => {
    const sent: unknown[] = [];
    const bus = { emit: (t: string, d?: unknown) => { sent.push([t, d]); }, emitImmediate: (t: string) => { sent.push([t]); } };
    const counts = {};
    countEvents(bus, counts);
    bus.emit('a', 1);
    bus.emit('a', 2);
    bus.emitImmediate('b');
    expect(counts).toEqual({ a: 2, b: 1 });
    expect(sent).toEqual([['a', 1], ['a', 2], ['b']]);
  });
});

describe('listEntities', () => {
  it('reports id, name, tags and active', () => {
    const list = listEntities({ getEntities: () => [entity([], { id: 'x', name: 'Hero', active: false })] }, {});
    expect(list).toEqual([{ id: 'x', name: 'Hero', tags: ['t'], active: false, position: null }]);
    expect(listEntities({ getEntities: () => [entity([], { id: '__debugger' }), entity([])] }, {}).map((e) => e.name)).toEqual(['e']);
  });

  it('takes the drawn mesh over the component, rounded', () => {
    const renderer = { getMeshWorldPosition: () => [1.23456, 0, -2] };
    expect(place([new MeshPrimitive({}, [9, 9, 9])], renderer)).toEqual([1.235, 0, -2]);
  });

  it('uses the component when the mesh is not placed, gone or not there', () => {
    const gone = { getMeshWorldPosition: () => { throw new Error('disposed'); } };
    expect(place([new MeshPrimitive({}, [1, 2, 3])], gone)).toEqual([1, 2, 3]);
    const mock = { meshWorldPositions: new Map(), getMeshWorldPosition: () => [0, 0, 0] };
    expect(place([new MeshPrimitive({}, { x: 4, y: 5, z: 6 })], mock)).toEqual([4, 5, 6]);
    expect(place([new MeshPrimitive(null, [7, 8, 9])])).toEqual([7, 8, 9]);
  });

  it('finds a position in params or x, y, z, and skips things without one', () => {
    expect(place([new Other({ params: { position: [1, 1, 1] } })])).toEqual([1, 1, 1]);
    expect(place([new Other({ x: 1, y: 2, z: 3 })])).toEqual([1, 2, 3]);
    expect(place([new Other({ position: [1, NaN, 2] }), new Other({ intensity: 1 })])).toBeNull();
  });

  it('works from its source alone, as Chrome runs it', () => {
    const alone = new Function(`return (${listEntities.toString()})`)() as typeof listEntities;
    expect(alone({ getEntities: () => [entity([new Other({ x: 1, y: 2, z: 3 })])] }, {})[0].position).toEqual([1, 2, 3]);
  });
});
