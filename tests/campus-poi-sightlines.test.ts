import * as T from 'three';
import { describe, expect, it, vi } from 'vitest';
import { campusSightlineWorld, clearance, read, sightline, type Poi } from './campus-sightline-fixture';
import type { Point2 } from '../src/walk-types';

// Campus dining and dorm POIs (companion to the 哈瑪星 check in tests/hamasen-street-fixes.test.ts).
// 1. Hard check: standing at the card landing, the POI's floating label is not hidden by a building. Campus labels
//    are DOM overlays that src/walk-labels.ts hides only behind the merged exteriors / LOD shells, so that is the
//    rule tested here, from eye height (landing + 1.6 m).
// 2. Report only: the 哈瑪星-style 2D line from subject to landing (+5 m camera) against campus trees and tall
//    props. Trees do not hide campus labels in game, so blocked lines are annotated, not failed
//    (see them with --reporter=verbose).

// Leaf-card textures need a DOM; record the real tree spots the campus planner hands to buildTrees.
const recorded = vi.hoisted(() => ({ trees: [] as { x: number; z: number; s: number }[] }));
vi.mock('../src/render/foliage', async original => ({
  ...await original<typeof import('../src/render/foliage')>(),
  buildTrees: (spots: typeof recorded.trees) => { recorded.trees = spots; return new T.Group(); },
}));

const info = read<{ buildings: Record<string, Omit<Poi, 'id'>> }>('campus-info.json').buildings;
const campusPois: Poi[] = Object.entries(info).filter(([id, b]) => b.poi && id.startsWith('campus-')).map(([id, b]) => ({ id, ...b }));
let world: Awaited<ReturnType<typeof campusSightlineWorld>> | undefined;
const campus = async () => world ??= await campusSightlineWorld(() => recorded.trees);

describe('campus POI sightlines', () => {
  it('covers the 12 campus dining and dorm POIs', () => {
    expect(campusPois).toHaveLength(12);
    expect(new Set(campusPois.map(b => b.kind))).toEqual(new Set(['dining', 'dorm']));
  });

  it('shows every campus label from its card landing, not hidden by a building', async () => {
    const { occluders, labelBlocker, ground } = await campus();
    expect(occluders.length).toBeGreaterThan(8);
    const hidden = campusPois.flatMap(b => {
      const [x, z] = b.poi!.position, [ax, ay, az] = b.poi!.approach;
      const hit = labelBlocker(new T.Vector3(ax, ay + 1.6, az), new T.Vector3(x, ground(x, z) + b.poi!.labelHeight, z));
      return hit ? [`${b.name}: ${hit.object.parent?.name ?? hit.object.name} ${hit.distance.toFixed(1)} m from the landing`] : [];
    });
    expect(hidden).toEqual([]);
  }, 60000);

  it('reports campus trees and tall props near each card line (informational)', async ({ annotate }) => {
    const { trees, props, tall, blockers } = await campus();
    expect(trees.length).toBeGreaterThan(100);
    expect(props.length).toBeGreaterThan(50);
    expect(tall.length).toBeGreaterThan(10);
    for (const b of campusPois) {
      const [ax, , az] = b.poi!.approach;
      const { hits } = clearance(sightline(b.poi!.position, [ax, az] as Point2), blockers);
      if (hits.length) await annotate(`${b.name}: ${hits.join('; ')}`, 'notice');
    }
  }, 60000);
});
