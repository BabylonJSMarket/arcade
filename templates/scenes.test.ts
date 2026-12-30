/**
 * Example test — run it with `npm test`.
 *
 * `bootGame` plays a scene the way the game does: your registry, your
 * components, every System. It swaps the 3D engine for a stand-in that draws
 * nothing, so the test needs no browser and no GPU. (It has no physics engine
 * either: a dynamic body stays where it is.)
 *
 * Copy this file to test your own scenes. To drive one:
 *
 *   game.hold('KeyD', 1.5)       hold a key for 1.5 seconds of game time
 *   game.press('Space')          tap a key
 *   game.click(640, 400)         click the canvas
 *   game.entities()              every entity: id, tags, active, position
 *   game.events['score.changed'] how many times an event was sent
 */
import { describe, it, expect } from 'vitest'
import { bootGame } from '@babylonjsmarket/arcade/testing'
import { SCENES, DEFAULT_SCENE } from './index'

describe('default scene', () => {
  it('plays for two seconds with nothing missing and no errors', async () => {
    const scene = SCENES[DEFAULT_SCENE]
    const game = await bootGame(scene)
    try {
      game.step(2)

      expect(game.missing).toEqual([])
      expect(game.errors).toEqual([])
      const ids = game.entities().map((e) => e.id)
      expect(ids).toEqual(expect.arrayContaining(Object.keys(scene.entities)))
    } finally {
      game.dispose()
    }
  })
})
