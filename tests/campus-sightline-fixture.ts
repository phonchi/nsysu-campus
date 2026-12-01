import fs from 'node:fs';
import * as T from 'three';
import { buildRuntimeWorld } from './world-fixture';
import { decorateCampus } from '../src/walk-art';
import { CampusLod } from '../src/walk-lod';
import { planProps, propsForTier, type PropSpot } from '../src/world/props';
import { OutdoorRoutes } from '../src/walk/route';
import { parseV12 } from '../src/walk/v12-data';
import type { SeaData } from '../src/world/v12-types';
import type { Point2 } from '../src/walk-types';
import { loadRideAsset } from '../tools/ride-assets';

/** Campus POI sightline inputs for tests/campus-poi-sightlines.test.ts. The caller mocks src/render/foliage
 * buildTrees (leaf textures need a DOM) and passes in the recorded tree spots.
 * - Label visibility mirrors src/walk-labels.ts: campus labels are DOM overlays hidden only when the merged
 *   campus exteriors or the campus LOD shells cross the ray to them (far = distance - 4 m). Trees never hide them.
 * - Tree/prop clearance mirrors the 哈瑪星 street-prop check (2D line, 0.9 m margin), as an informational report. */
export const read = <V>(p: string) => JSON.parse(fs.readFileSync('public/data/' + p, 'utf8')) as V;
export type Poi = { id: string; name: string; kind?: string; poi?: { position: Point2; approach: number[]; labelHeight: number } };
export interface Blocker { what: string; x: number; z: number; reach: number }

export const seg = (x: number, z: number, a: Point2, b: Point2) => {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz;
  const t = l ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l)) : 0;
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
};
/** Subject → card landing → 5 m further back (where the camera sits), as in the 哈瑪星 test. */
export const sightline = (subject: Point2, landing: Point2): [Point2, Point2] => {
  const l = Math.hypot(landing[0] - subject[0], landing[1] - subject[1]);
  return [subject, [landing[0] + (landing[0] - subject[0]) / l * 5, landing[1] + (landing[1] - subject[1]) / l * 5]];
};
/** Smallest clearance of a sightline to any blocker, and the blockers within the 0.9 m margin. */
export const clearance = (line: [Point2, Point2], blockers: readonly Blocker[]) => {
  let min = Infinity; const hits: string[] = [];
  for (const o of blockers) { const m = seg(o.x, o.z, line[0], line[1]) - o.reach; min = Math.min(min, m); if (m <= .9) hits.push(`${o.what} at ${o.x.toFixed(1)},${o.z.toFixed(1)} (margin ${m.toFixed(2)} m)`); }
  return { min, hits };
};

/** Footprint radius per prop kind, as planProps spaces them (src/world/props.ts SIZE). */
const SIZE: Record<string, number> = {
  lamp: .4, garden_lamp: .3, bench: 1.1, bins: .6, notice_board: 1, a_board: .5, planter: 1.2, vending: .7, booth: 1.6, barrier: 4, bus_stop: .4,
  coffee_cart: 1.4, stall: 1.1, monkey_sign: .5, tetrapod: 1, railing: 1.6, lifebuoy: .5, umbrella_set: 1.6, parasol_table: 1.5, return_box: .6,
  flagpole: .5, bollard: .25, wall_lamp: .2, motorbike: .7,
};
/** Only furniture that reaches eye/sign height can hide a card subject (benches, bins and bollards cannot). */
export const EYE_HEIGHT = 1.4;

export async function campusSightlineWorld(recordedTrees: () => readonly { x: number; z: number; s: number }[]) {
  const w = buildRuntimeWorld();
  decorateCampus(w.world, w.structure, w.terrain, 1);
  const trees = recordedTrees();
  // Same inputs as the runtime's planProps call (src/walk/runtime.ts), all tiers (level 3).
  const zones = read<{ zones: Record<string, { p: Point2; r: number }> }>('story-zones.json').zones;
  const npcs = read<{ npcs: { schedule: Record<string, { at: string | Point2; offset?: Point2 } | null> }[] }>('npcs.json').npcs;
  const graph = new OutdoorRoutes(read('walkthrough/outdoor-graph.json'));
  const sea = parseV12('sea', read('sea.json')) as SeaData;
  const anchor = (at: string | Point2, offset: Point2 = [0, 0]) => {
    if (Array.isArray(at)) return { x: at[0] + offset[0], z: at[1] + offset[1] };
    const z = zones[at], p = z ? { x: z.p[0], z: z.p[1] } : graph.anchor(at);
    return p ? { x: p.x + offset[0], z: p.z + offset[1] } : undefined;
  };
  const keep = [...Object.values(zones).map(z => ({ x: z.p[0], z: z.p[1], r: 2.5 })),
    ...npcs.flatMap(d => Object.values(d.schedule).flatMap(s => { const q = s ? anchor(s.at, s.offset) : undefined; return q ? [{ ...q, r: 1.6 }] : []; }))];
  const occupancy = w.world.display.userData.occupancy as { at(x: number, z: number): number };
  const props = propsForTier(planProps({
    zone: id => zones[id] ? { x: zones[id].p[0], z: zones[id].p[1], r: zones[id].r } : undefined,
    open: (x, z) => occupancy.at(x, z) !== 1,
    pathDistance: (x, z) => graph.edgeDistance(x, z),
    ground: (x, z) => w.terrain.heightAt(x, z),
    seaLevel: w.terrain.seaLevel, keepClear: keep, allowed: w.world.display.userData.placementAllowed,
    tetrapodZones: sea.hazards?.filter(h => h.kind === 'breakwater').map(h => h.polygon),
  }), 3);
  // Prop height from its real model, so the "tall" set follows the shipped assets.
  const height = new Map<string, number>();
  for (const kind of new Set(props.map(p => p.kind))) {
    const g = await loadRideAsset(`public/models/props/${kind}.glb`);
    height.set(kind, new T.Box3().setFromObject(g.scene).getSize(new T.Vector3()).y);
  }
  const tall = props.filter(p => height.get(p.kind)! * (p.s ?? 1) > EYE_HEIGHT);
  const blockers: Blocker[] = [
    // Crown radius at sign height, as in the 哈瑪星 test (1.2 m), scaled with the tree.
    ...trees.map(t => ({ what: `tree s=${t.s.toFixed(2)}`, x: t.x, z: t.z, reach: 1.2 * t.s })),
    ...tall.map((p: PropSpot) => ({ what: p.kind, x: p.x, z: p.z, reach: SIZE[p.kind] ?? .8 })),
  ];
  // Label occlusion exactly as src/walk-labels.ts refreshOcclusion, with the LOD updated for the viewer.
  const lod = new CampusLod(w.world, w.structure);
  const occluders: T.Object3D[] = [];
  w.world.display.traverse(o => { if (o.name === 'Campus exteriors (merged)' || o.userData.campusLod) occluders.push(o); });
  const ray = new T.Raycaster();
  const labelBlocker = (eye: T.Vector3, label: T.Vector3) => {
    lod.update(eye, { overview: false, buildingId: '', floorId: 'all' }); w.world.display.updateMatrixWorld(true);
    const dir = label.clone().sub(eye), d = dir.length(); ray.set(eye, dir.normalize()); ray.far = d - 4;
    return ray.intersectObjects(occluders, true).find(h => { for (let o: T.Object3D | null = h.object; o; o = o.parent) if (!o.visible) return false; return true; });
  };
  return { trees, props, tall, blockers, occupancy, occluders, labelBlocker, ground: (x: number, z: number) => w.terrain.heightAt(x, z) };
}
