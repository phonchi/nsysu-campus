/** 濱海一路 in front of 鼓山輪渡站 lies south of PLAY_BOUNDS (z 744). It must be walkable, and sealed on its south side. */
import { buildRuntimeWorld } from './world-fixture';
import { beforeAll, describe, expect, it } from 'vitest';
import * as T from 'three';
import { RapierController, initPhysics } from '../src/walk/controller';
import { FERRY_FRONT_POCKET, SOUTH_SEAL, SOUTH_SEAL_RAILS } from '../src/world/ferry-front';
import { inPolygon } from '../src/world/terrain';

let physics: RapierController; let terrain: ReturnType<typeof buildRuntimeWorld>['terrain'];
beforeAll(async () => { const w = buildRuntimeWorld(); terrain = w.terrain; await initPhysics(); physics = new RapierController(w.world.collision); }, 120000);

/** Walk in a straight line for up to `metres`; returns where the capsule ends up. */
const walk = (from: [number, number], to: [number, number], metres = Math.hypot(to[0] - from[0], to[1] - from[1])) => {
  physics.teleport(new T.Vector3(from[0], terrain.heightAt(from[0], from[1]) + .1, from[1]));
  for (let i = 0; i < 10; i++) physics.step(new T.Vector3(), 1 / 30, false);
  const dir = new T.Vector3(to[0] - from[0], 0, to[1] - from[1]).normalize(), start = physics.position.clone();
  for (let i = 0; i < 30 * 30 && physics.position.distanceTo(start) < metres; i++) physics.step(dir, 1 / 30, false, 3.6);
  return physics.position.clone();
};

describe('ferry front (濱海一路 south of PLAY_BOUNDS)', () => {
  it('walks the whole street from the in-bounds end to the ferry forecourt', () => {
    const end = walk([470, 741], [380, 752]);
    expect(Math.hypot(end.x - 380, end.z - 752)).toBeLessThan(1.5);
    expect(end.y).toBeGreaterThan(-1);
  }, 60000);

  it('steps south past the old z 743.4 stop onto the street, then meets the seal', () => {
    // Start north of the old seal line on open street (at x 456 the 渡船頭海之冰 block reaches z 739, so start on the carriageway).
    for (const [x, z] of [[372, 738], [390, 738], [425, 738], [445, 738], [456, 745]]) {
      const end = walk([x, z], [x, 775], 775 - z);
      expect(end.z, `x ${x}`).toBeGreaterThan(748);
      expect(inPolygon([end.x, end.z], FERRY_FRONT_POCKET), `x ${x} stays in the pocket`).toBe(true);
      expect(end.y, `x ${x}`).toBeGreaterThan(-1);
    }
  }, 60000);

  it('keeps the seal east of the pocket and at the ferry hall', () => {
    for (const x of [600, 700, 760]) expect(walk([x, 732], [x, 775], 43).z, `x ${x}`).toBeLessThan(744);
    // The hall's south part (x 357.4–364.6, z 744–752.5) is not entered from the forecourt.
    expect(walk([370, 750], [340, 750], 30).x).toBeGreaterThan(364.6);
  }, 60000);

  it('rails only open stretches of the seal', () => {
    expect(SOUTH_SEAL[0]).toEqual([346, 743.82]);
    expect(SOUTH_SEAL.at(-1)).toEqual([796, 743.82]);
    const onSeal = ([x, z]: [number, number]) => SOUTH_SEAL.some((a, i) => i > 0 && new T.Line3(new T.Vector3(SOUTH_SEAL[i - 1][0], 0, SOUTH_SEAL[i - 1][1]), new T.Vector3(a[0], 0, a[1])).closestPointToPoint(new T.Vector3(x, 0, z), true, new T.Vector3()).distanceTo(new T.Vector3(x, 0, z)) < .01);
    for (const [a, b] of SOUTH_SEAL_RAILS) { expect(onSeal(a)).toBe(true); expect(onSeal(b)).toBe(true); }
    // The open frontage between 延平街 and 濱海一路 58巷 carries a railing.
    expect(SOUTH_SEAL_RAILS.some(([a, b]) => a[0] < 450 && b[0] > 460)).toBe(true);
  });
});
