import { beforeAll, expect, it } from 'vitest';
import * as T from 'three';
import { interiorPoints, roomChairPoints, type RoomChair } from '../src/walk/amenity-points';
import type { AmenityPoint } from '../src/walk/amenities';
import type { InteriorLayout } from '../src/world/science-interiors';
import { buildRuntimeWorld } from './world-fixture';
import { loadRideAsset } from '../tools/ride-assets';
import { propPoints } from '../src/walk/amenity-points';
import { RapierController, initPhysics } from '../src/walk/controller';

/** v17: every SC interaction point must have somewhere to stand within its reach, on the real floors,
 * platforms and furniture colliders (the world exactly as the runtime builds it). */
let physics: RapierController, points: AmenityPoint[], chairs: AmenityPoint[], world: ReturnType<typeof buildRuntimeWorld>['world'];
beforeAll(async () => {
  await initPhysics(); world = buildRuntimeWorld().world; physics = new RapierController(world.collision);
  // Same expression as runtime.ts registerAmenities.
  points = interiorPoints(world.floors.filter(f => f.buildingId === 'SC').flatMap(f => ((f.group.userData.interiors ?? []) as InteriorLayout[]).map(layout => ({ layout, floorY: f.y }))), world.frames.get('SC')!, world.scales.get('SC')!);
  // Same expression as runtime.ts registerAmenities ('room-chairs').
  chairs = world.floors.filter(f => f.buildingId !== 'SC').flatMap(f => roomChairPoints((f.group.userData.chairs ?? []) as RoomChair[], f.y, world.frames.get(f.buildingId)!).map(c => ({ ...c, id: `${f.buildingId}/${c.id}` })));
}, 60000);
const inside = (x: number, z: number, poly: readonly (readonly [number, number])[]) => { let hit = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [ax, az] = poly[i], [bx, bz] = poly[j]; if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) hit = !hit; } return hit; };
/** A supported, collision-free footpoint within `radius` of the point and (for seats) within .2 m of its height. */
function standable(p: AmenityPoint) {
  const [x, y, z] = p.position as [number, number, number], radius = p.seat?.approachRadius ?? p.radius ?? 1.6, level = p.seat ? .2 : 1.2;
  for (let r = .3; r <= radius - .02; r += .1) for (let k = 0; k < 24; k++) {
    const a = k * Math.PI / 12, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r, support = physics.supportAt(px, pz, y);
    if (support === undefined || Math.abs(support - y) >= level) continue;
    if (p.room && !inside(px, pz, p.room)) continue; // the point is only offered from inside its own room
    if (physics.canStand(new T.Vector3(px, support, pz))) return true;
  }
  return false;
}
it('SC seats, computers, shelves and the shop till can be reached from a place the player can stand', () => {
  const by: Record<string, { total: number; reachable: number; missed: string[] }> = {};
  for (const p of points) { const row = by[p.label] ??= { total: 0, reachable: 0, missed: [] }; row.total++; if (standable(p)) row.reachable++; else row.missed.push(p.id); }
  console.info('v17 reach', JSON.stringify(Object.fromEntries(Object.entries(by).map(([k, v]) => [k, `${v.reachable}/${v.total}`]))));
  for (const [label, row] of Object.entries(by)) if (row.missed.length) console.info('v17 unreachable', label, row.missed.slice(0, 12).join(' '));
  for (const [label, row] of Object.entries(by)) expect(row.reachable, label).toBe(row.total);
  for (const label of ['坐下・椅子', '坐下・階梯座', '用電腦・查選課', '用電腦・查館藏', '借書・書架', '坐下・閱覽座', '坐下・沙發']) expect(by[label]?.total, label).toBeGreaterThan(0);
});

it('desk chairs of the other buildings are the ones walk-world built, and can be stood next to in their room', () => {
  expect(chairs.length).toBeGreaterThan(50); expect(new Set(chairs.map(c => c.id)).size).toBe(chairs.length);
  expect(new Set(chairs.map(c => c.id.split('/')[0])).size).toBeGreaterThan(1); // more than one building
  let reachable = 0; for (const c of chairs) { expect(c.room!.length).toBeGreaterThanOrEqual(3); if (standable(c)) reachable++; }
  console.info('v17 room chairs', `${reachable}/${chairs.length}`);
  expect(reachable).toBe(chairs.length);
  // Every chair: a generated seat board under the hips, and a desk top (0.77 m, 0.75 units ahead) in front of it.
  // The vertices of each floor are bucketed once, so the 2001 chairs are checked without rescanning the meshes.
  let checked = 0;
  for (const floor of world.floors.filter(f => f.buildingId !== 'SC')) {
    const raw = (floor.group.userData.chairs ?? []) as RoomChair[]; if (!raw.length) continue;
    const frame = world.frames.get(floor.buildingId)!, scale = world.scales.get(floor.buildingId)!, tops = new Map<string, T.Vector3[]>();
    world.display.getObjectByName(floor.data.id)!.traverse(o => {
      if (!(o instanceof T.Mesh)) return; const pos = o.geometry.attributes.position; o.updateWorldMatrix(true, false);
      for (let i = 0; i < pos.count; i++) { const v = new T.Vector3().fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld), h = v.y - floor.y; if (Math.abs(h - .49) < .012 || Math.abs(h - .815) < .012) { const k = `${Math.round(v.x)},${Math.round(v.z)}`; (tops.get(k) ?? tops.set(k, []).get(k)!).push(v); } }
    });
    const near = (at: T.Vector3, height: number, reach: number) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const v of tops.get(`${Math.round(at.x) + i},${Math.round(at.z) + j}`) ?? []) if (Math.abs(v.y - floor.y - height) < .012 && Math.hypot(v.x - at.x, v.z - at.z) < reach) return true; return false; };
    for (const chair of raw) {
      const seat = roomChairPoints([chair], floor.y, frame)[0].seat!, hips = new T.Vector3(chair.x, floor.y, chair.z).applyMatrix4(frame), look = new T.Vector3(-Math.sin(seat.yaw), 0, -Math.cos(seat.yaw));
      expect(near(hips, .49, .32 * scale + .02), `${floor.data.id} ${chair.id}: seat board`).toBe(true); // 0.45 units square: corners 0.32 units out
      const desk = new T.Vector3(chair.x, floor.y, chair.z - .75).applyMatrix4(frame);
      expect(near(desk, .815, .71 * scale + .02), `${floor.data.id} ${chair.id}: desk top`).toBe(true);
      // Feet .22 m in front of the hips, looking at the desk.
      expect(new T.Vector3(seat.foot[0] - hips.x, 0, seat.foot[1] - hips.z).dot(look)).toBeCloseTo(.22, 5);
      expect(desk.clone().sub(hips).setY(0).normalize().dot(look)).toBeCloseTo(1, 5);
      checked++;
    }
  }
  expect(checked).toBe(chairs.length);
  // SC rooms have their own layouts (interiorPoints); walk-world writes no desk chairs there.
  expect(world.floors.filter(f => f.buildingId === 'SC').every(f => !f.group.userData.chairs)).toBe(true);
}, 60000);

it('sampled points are walked to from the door of their room', () => {
  /** Breadth-first over standable 0.25 m cells inside the room, then the path is walked with the real controller. */
  const walkTo = (p: AmenityPoint, roomId: string) => {
    const dest = world.destinations.find(d => d.roomId === roomId), door = world.doors.find(d => d.id === dest?.doorId);
    expect(door, roomId).toBeDefined();
    const [tx, ty, tz] = p.position as [number, number, number], reach = (p.seat?.approachRadius ?? p.radius ?? 1.6) - .1, room = p.room!, step = .25, y = door!.inside.y;
    const key = (i: number, j: number) => `${i},${j}`, at = (i: number, j: number) => new T.Vector3(door!.inside.x + i * step, y, door!.inside.z + j * step);
    const free = (i: number, j: number) => { const c = at(i, j); if (!inside(c.x, c.z, room)) return false; const support = physics.supportAt(c.x, c.z, y); return support !== undefined && Math.abs(support - y) < .2 && physics.canStand(c.setY(support)); };
    // The doorway itself may be on the outline: start from the nearest free cell inside the room.
    let start: [number, number] | undefined; for (let r = 0; r <= 6 && !start; r++) for (let i = -r; i <= r && !start; i++) for (let j = -r; j <= r && !start; j++) if (Math.max(Math.abs(i), Math.abs(j)) === r && free(i, j)) start = [i, j];
    expect(start, `${roomId}: a free cell at the door`).toBeDefined();
    const from = new Map<string, [number, number] | undefined>([[key(...start!), undefined]]), queue: [number, number][] = [start!]; let goal: [number, number] | undefined;
    while (queue.length && !goal) {
      const [i, j] = queue.shift()!, c = at(i, j);
      if (Math.hypot(c.x - tx, c.z - tz) <= reach && Math.abs(y - ty) < (p.seat ? .2 : 1.2)) { goal = [i, j]; break; }
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const k = key(i + di, j + dj); if (!from.has(k) && Math.abs(i + di) < 120 && Math.abs(j + dj) < 120 && free(i + di, j + dj)) { from.set(k, [i, j]); queue.push([i + di, j + dj]); } }
    }
    expect(goal, `${p.id}: a walkable way from the door of ${roomId}`).toBeDefined();
    const path: T.Vector3[] = []; for (let c: [number, number] | undefined = goal; c; c = from.get(key(...c))) path.unshift(at(...c));
    physics.teleport(path[0].clone().setY(y + .05)); for (let i = 0; i < 10; i++) physics.step(new T.Vector3(), 1 / 30, false);
    for (const target of path.slice(1)) for (let i = 0; i < 60 && Math.hypot(physics.position.x - target.x, physics.position.z - target.z) > .1; i++) physics.step(new T.Vector3(target.x - physics.position.x, 0, target.z - physics.position.z).normalize(), 1 / 30, false, 2);
    const end = physics.position;
    expect(Math.hypot(end.x - tx, end.z - tz), `${p.id}: within reach after walking ${path.length} cells`).toBeLessThanOrEqual(reach + .15);
    expect(inside(end.x, end.z, room), p.id).toBe(true); expect(physics.onGround).toBe(true);
    return path.length;
  };
  const sc = world.floors.filter(f => f.buildingId === 'SC').flatMap(f => ((f.group.userData.interiors ?? []) as InteriorLayout[]).map(layout => ({ layout, floorY: f.y })));
  const pick = (code: string, label: string, sort?: (a: AmenityPoint, b: AmenityPoint) => number) => {
    const source = sc.filter(s => s.layout.code === code || s.layout.roomId === code), list = interiorPoints(source, world.frames.get('SC')!, world.scales.get('SC')!).filter(p => p.label === label);
    expect(list.length, `${code} ${label}`).toBeGreaterThan(0); return { point: sort ? [...list].sort(sort)[0] : list[0], roomId: source[0].layout.roomId };
  };
  const lengths: Record<string, number> = {};
  // The shelf of the review (the one against the wall to SC-4F-region-004), a reading seat, a computer chair, the shop till.
  const shelf = pick('SC4009', '借書・書架', (a, b) => Math.hypot(a.position[0] - 2.014, (a.position[2] as number) - 113.673) - Math.hypot(b.position[0] - 2.014, (b.position[2] as number) - 113.673));
  for (const [name, target] of Object.entries({ 'SC4009 shelf': shelf, 'SC4009 reading seat': pick('SC4009', '坐下・閱覽座'), 'SC4009 catalogue': pick('SC4009', '用電腦・查館藏'), 'SC2004 computer': pick('SC2004', '用電腦・查選課'), 'shop till': pick('SC-B1-region-039', '結帳・翠理商行') }))
    lengths[name] = walkTo(target.point, target.roomId);
  // One generated desk chair in another building.
  const chair = chairs.find(c => world.destinations.some(d => d.roomId === c.id.split('/')[1].split(':')[0]))!; expect(chair).toBeDefined();
  lengths[`chair ${chair.id}`] = walkTo(chair, chair.id.split('/')[1].split(':')[0]);
  console.info('v17 walked from the door (cells of 0.25 m)', JSON.stringify(lengths));
}, 120000);

it('parasol-table stools and loungers sit on surfaces that the prop models really have', async () => {
  /** World-space vertices of a prop model as addProps places it at the origin (no turn, scale 1). */
  const vertices = async (kind: string) => {
    const glb = await loadRideAsset(`public/models/props/${kind}.glb`), out: T.Vector3[] = []; glb.scene.updateMatrixWorld(true);
    glb.scene.traverse(o => { if (!(o instanceof T.Mesh)) return; const pos = o.geometry.attributes.position; for (let i = 0; i < pos.count; i++) out.push(new T.Vector3().fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld)); });
    expect(out.length, kind).toBeGreaterThan(50); return out;
  };
  for (const [kind, top, search] of [['parasol_table', .46, .35], ['umbrella_set', .34, 1.2]] as const) {
    const model = await vertices(kind), seats = propPoints([{ kind, x: 0, z: 0, ry: 0 }]);
    expect(seats.length).toBe(kind === 'parasol_table' ? 4 : 2);
    for (const p of seats) {
      const s = p.seat!, look = new T.Vector3(-Math.sin(s.yaw), 0, -Math.cos(s.yaw)), hips = new T.Vector3(s.foot[0], 0, s.foot[1]).addScaledVector(look, -.22);
      expect(s.surfaceHeight).toBeCloseTo(top, 5);
      // The model has a flat surface at that height whose corners surround the hips (a stool top 0.42 m square;
      // a lounger board 0.6 × 1.7 m that only has corner vertices), and nothing above it in front of the sitter.
      const surface = model.filter(v => Math.abs(v.y - top) < .015 && Math.hypot(v.x - hips.x, v.z - hips.z) < search);
      expect(surface.length, `${kind} ${p.id}: a surface at ${top} m`).toBeGreaterThanOrEqual(4);
      for (const axis of ['x', 'z'] as const) { expect(Math.min(...surface.map(v => v[axis] - hips[axis])), `${kind} ${p.id} ${axis}`).toBeLessThan(-.05); expect(Math.max(...surface.map(v => v[axis] - hips[axis])), `${kind} ${p.id} ${axis}`).toBeGreaterThan(.05); }
      const ahead = model.filter(v => v.y > top + .05 && v.y < 1.2 && new T.Vector3(v.x - hips.x, 0, v.z - hips.z).dot(look) > .05 && Math.hypot(v.x - hips.x, v.z - hips.z) < .3);
      expect(ahead.length, `${kind} ${p.id}: nothing above the seat in front of the sitter`).toBe(0);
    }
  }
}, 60000);
