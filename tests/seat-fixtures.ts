/** One real example of every kind of seat: the furniture the game draws and the SeatSpec the game registers for it. */
import fs from 'node:fs';
import * as T from 'three';
import { loadRideAsset } from '../tools/ride-assets';
import { furnishScienceItem } from '../src/world/science-interior-models';
import type { InteriorItem, InteriorLayout } from '../src/world/science-interiors';
import { entranceBenchPoints, interiorPoints, propPoints, roomChairPoints } from '../src/walk/amenity-points';
import { eateryAmenityPoints } from '../src/walk/eatery-interiors';
import { parseEateries } from '../src/world/eatery-rooms';
import type { Seat, SeatSpec } from '../src/world/seats';
import type { Avatar } from '../src/walk/avatar';

export interface SeatFixture { name: string; seat: Seat; floor: number; furniture: T.Object3D }
const seatOf = (id: string, spec: SeatSpec, floor = 0): Seat => ({ id, spec, foot: new T.Vector3(spec.foot[0], spec.y ?? floor, spec.foot[1]) });
const unit = new T.BoxGeometry(1, 1, 1), plain = new T.MeshBasicMaterial();
const box = (g: T.Object3D, w: number, h: number, d: number, x: number, y: number, z: number) => { const m = new T.Mesh(unit, plain); m.scale.set(w, h, d); m.position.set(x, y, z); g.add(m); };
const item = (kind: string, w: number, d: number, h: number, x = 0, z = 0, turn = 0) => ({ id: `${kind}-${x}-${z}`, kind, x, y: 0, z, w, d, h, turn }) as unknown as InteriorItem;

function science(name: string, items: InteriorItem[], pick: string, luxury = false, extra: Partial<InteriorLayout> = {}): SeatFixture {
  const furniture = new T.Group();
  for (const i of items) furnishScienceItem(i, furniture, false, luxury);
  const layout = { roomId: 'r', code: luxury ? 'SC2002-4' : '', floorId: 'f', use: 'classroom', polygon: [[-9, -9], [9, -9], [9, 9], [-9, 9]], items, exclusions: [], protected: [], seats: 0, rows: 0, highestPlatform: 0, ...extra } as unknown as InteriorLayout;
  const point = interiorPoints([{ layout, floorY: 0 }], new T.Matrix4(), 1).find(p => p.id === pick)!;
  return { name, seat: seatOf(name, point.seat!), floor: 0, furniture };
}
export async function seatFixtures(): Promise<SeatFixture[]> {
  const out: SeatFixture[] = [];
  const chair = item('chair', .48, .5, .9), desk = item('desk', 1.3, .65, .74, 0, -.82);
  out.push(science('sc-chair', [chair, desk], chair.id));
  out.push(science('sc-chair-luxury', [chair, desk], chair.id, true));
  const lecture = item('lecture-seat', .56, .88, .98), ahead = item('lecture-seat', .56, .88, .98, 0, -1.05);
  out.push(science('lecture', [lecture, ahead], lecture.id));
  const back = item('sofa-back', 2.4, .85, .87), wing = item('sofa-wing', .85, .85, .87), sofa = item('sofa', 1.8, .85, .87);
  const table = (z: number) => item('coffee-table', 1.1, .55, .46, 0, z);
  out.push(science('sofa-back', [back, table(-1.1)], `${back.id}:1`, true));
  out.push(science('sofa-wing', [wing], `${wing.id}:0`, true));
  out.push(science('sofa-plain', [sofa], `${sofa.id}:0`));
  out.push(science('sofa-luxury', [sofa], `${sofa.id}:0`, true));
  const room = new T.Group(); // walk-world.ts: desk and chair of the other buildings' rooms
  box(room, 1.25, .09, .65, 0, .77, 0); for (const x of [-.48, .48]) box(room, .07, .7, .07, x, .35, 0); box(room, .45, .08, .45, 0, .45, .75); box(room, .45, .5, .06, 0, .68, .96);
  out.push({ name: 'room-chair', floor: 0, furniture: room, seat: seatOf('room-chair', roomChairPoints([{ id: 'c', x: 0, z: .75, polygon: [[-9, -9], [9, -9], [9, 9]] }], 0, new T.Matrix4())[0].seat!) });
  const entrance = new T.Group(); box(entrance, 1.8, .12, .5, 0, .45, 0); box(entrance, 1.8, .45, .08, 0, .75, -.22);
  out.push({ name: 'entrance-bench', floor: 0, furniture: entrance, seat: seatOf('entrance', entranceBenchPoints([[0, 0]])[0].seat!) });
  for (const kind of ['bench', 'parasol_table', 'umbrella_set']) {
    const furniture = (await loadRideAsset(`public/models/props/${kind}.glb`)).scene;
    const points = propPoints([{ kind, x: 0, z: 0, ry: 0 }]);
    points.slice(0, kind === 'parasol_table' ? 4 : 1).forEach((p, i) => out.push({ name: kind + (i || ''), floor: 0, furniture, seat: seatOf(p.id, p.seat!) }));
  }
  const eateries = parseEateries(JSON.parse(fs.readFileSync('public/data/interiors/eateries.json', 'utf8')));
  for (const [name, dine] of [['eatery-table', true], ['eatery-wait', false]] as const) {
    const spec = eateries.find(e => e.dineIn === dine)!, furniture = new T.Group();
    for (const [x, y, z, w, h, d] of spec.boxes) box(furniture, w, h, d, spec.origin[0] + x, spec.origin[1] + y, spec.origin[2] + z);
    const point = eateryAmenityPoints(spec).find(p => p.seat)!;
    out.push({ name, floor: spec.origin[1], furniture, seat: seatOf(point.id, point.seat!, spec.origin[1]) });
  }
  for (const f of out) f.furniture.updateMatrixWorld(true);
  return out;
}

/** Every modelled part is convex (box, rounded box, cylinder), so a point is inside when it is behind all of its faces. */
export interface Part { planes: T.Plane[]; box: T.Box3 }
export function convexParts(root: T.Object3D, near: T.Vector3, radius = 1.6): Part[] {
  const parts: Part[] = [];
  root.traverse(o => {
    if (!(o instanceof T.Mesh)) return;
    const g = o.geometry as T.BufferGeometry, a = g.attributes.position, n = g.index ? g.index.count : a.count;
    const at = (i: number) => new T.Vector3().fromBufferAttribute(a, g.index ? g.index.getX(i) : i).applyMatrix4(o.matrixWorld);
    const p = Array.from({ length: n }, (_, i) => at(i)), key = (v: T.Vector3) => v.toArray().map(c => Math.round(c * 2e3)).join();
    const parent = new Map<string, string>(), find = (k: string): string => { let q = k; while (parent.get(q) !== q) q = parent.get(q)!; parent.set(k, q); return q; };
    for (const v of p) { const k = key(v); if (!parent.has(k)) parent.set(k, k); }
    for (let i = 0; i < n; i += 3) { const r = find(key(p[i])); parent.set(find(key(p[i + 1])), r); parent.set(find(key(p[i + 2])), find(r)); }
    const groups = new Map<string, T.Vector3[]>();
    for (let i = 0; i < n; i += 3) { const r = find(key(p[i])); (groups.get(r) ?? groups.set(r, []).get(r)!).push(p[i], p[i + 1], p[i + 2]); }
    for (const tri of groups.values()) {
      const b = new T.Box3().setFromPoints(tri); if (b.distanceToPoint(near) > radius) continue;
      const c = tri.reduce((s, v) => s.add(v), new T.Vector3()).divideScalar(tri.length), planes: T.Plane[] = [];
      for (let i = 0; i < tri.length; i += 3) {
        const q = new T.Plane().setFromCoplanarPoints(tri[i], tri[i + 1], tri[i + 2]); if (!Number.isFinite(q.normal.x) || q.normal.lengthSq() < .5) continue;
        if (q.distanceToPoint(c) > 0) q.negate();
        if (!planes.some(k => k.normal.dot(q.normal) > .9999 && Math.abs(k.constant - q.constant) < 1e-4)) planes.push(q);
      }
      parts.push({ planes, box: b });
    }
  });
  return parts;
}
export const depthIn = (part: Part, p: T.Vector3) => part.box.containsPoint(p) ? Math.max(0, Math.min(...part.planes.map(q => -q.distanceToPoint(p)))) : 0;

export type Region = 'hips' | 'torso' | 'thigh' | 'shin' | 'foot' | 'arm' | 'head';
const REGION: [RegExp, Region][] = [[/Hips/, 'hips'], [/UpperLeg/, 'thigh'], [/LowerLeg/, 'shin'], [/Foot|Toe/, 'foot'], [/Arm|Hand|Shoulder|Palm|Wrist|Finger|Thumb|Index|Middle|Ring|Pinky/, 'arm'], [/Head|Neck|Hair|Eye/, 'head']];
/** World vertices of the posed body by the bone that moves them most. */
export function bodyPoints(avatar: { root: T.Object3D }) {
  const out: Record<Region, T.Vector3[]> = { hips: [], torso: [], thigh: [], shin: [], foot: [], arm: [], head: [] };
  avatar.root.updateMatrixWorld(true);
  avatar.root.traverse(o => {
    if (!(o instanceof T.SkinnedMesh) || o.userData.outlineHull) return;
    o.skeleton.update(); const { position, skinIndex, skinWeight } = o.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      let best = 0; for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, best)) best = k;
      const name = o.skeleton.bones[skinIndex.getComponent(i, best)].name;
      out[REGION.find(([re]) => re.test(name))?.[1] ?? 'torso'].push(o.getVertexPosition(i, new T.Vector3()).applyMatrix4(o.matrixWorld));
    }
  });
  return out;
}
/** Deepest penetration (m) and share of vertices deeper than 1 cm, per region. */
export function clipping(avatar: { root: T.Object3D }, f: SeatFixture) {
  const parts = convexParts(f.furniture, f.seat.foot), out = {} as Record<Region, { depth: number; share: number }>;
  for (const [region, points] of Object.entries(bodyPoints(avatar)) as [Region, T.Vector3[]][]) {
    let depth = 0, deep = 0;
    for (const p of points) { let d = 0; for (const part of parts) d = Math.max(d, depthIn(part, p)); depth = Math.max(depth, d); if (d > .01) deep++; }
    out[region] = { depth, share: points.length ? deep / points.length : 0 };
  }
  return out;
}
export function sitOn(avatar: Avatar, f: SeatFixture, seconds = .4) {
  const spec = f.seat.spec, foot = f.seat.foot.clone().add(new T.Vector3(-Math.sin(spec.yaw) * .3, 0, -Math.cos(spec.yaw) * .3));
  avatar.setSeated(false); avatar.setSeated(true, spec.yaw, f.seat);
  for (let t = 0; t < seconds; t += 1 / 20) avatar.update(1 / 20, { foot, onGround: true, airborneFor: 0, speed: 0, intendedSpeed: 0, jumped: false, runSpeed: 7.2, surfaceHeight: f.floor, supportAt: () => f.floor });
}
