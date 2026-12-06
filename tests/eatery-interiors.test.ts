/** v17 W4 餐廳室內: 18 schematic rooms that can be entered from the shop door and left again. */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as T from 'three';
import { buildRuntimeWorld } from './world-fixture';
import { RapierController, initPhysics } from '../src/walk/controller';
import { CameraRig } from '../src/walk/camera-rig';
import { PhotoMode } from '../src/games/photo';
import { WORLD_BOUNDS } from '../src/world/bounds';
import { normalizeSample } from '../src/multiplayer/protocol';
import { buildEateryDisplay, disposeEateryDisplay, eateryCollision, eateryContains, eateryPoint, parseEateries, type EaterySpec } from '../src/world/eatery-rooms';
import { EATERY_SEAT_ENTRY, EateryInteriors, eateryAmenityPoints, eateryGroupId, eateryOrderEntry } from '../src/walk/eatery-interiors';
import type { AmenityPoint } from '../src/walk/amenities';

const specs = parseEateries(JSON.parse(fs.readFileSync('public/data/interiors/eateries.json', 'utf8')));
const info = JSON.parse(fs.readFileSync('public/data/campus-info.json', 'utf8')).buildings as Record<string, { name: string; kind: string; summary: string; facts: string[]; poi?: { approach?: number[] } }>;
const CAMPUS = ['campus-poi-shanhai-lou', 'campus-poi-cuiheng-e-canteen', 'campus-poi-wuling-milo', 'campus-poi-louisa-coffee'];

describe('eatery interior data', () => {
  it('is what the generator writes', () => {
    expect(execFileSync('python3', ['tools/build_eatery_interiors.py', '--check'], { encoding: 'utf8' })).toContain('ok: 18 間');
  });

  it('covers the 14 哈瑪星 shop interiors and the 4 campus dining places, at their doors', () => {
    // 九色香雞排是路邊攤，在戶外點餐，沒有可進入的室內。
    const stall = 'hamasen-poi-jiuse-chicken-steak';
    const shops = Object.keys(info).filter(id => id.startsWith('hamasen-poi-') && info[id].kind === 'shop');
    expect(shops).toContain(stall);
    const wanted = [...shops.filter(id => id !== stall), ...CAMPUS].sort();
    expect(wanted).toHaveLength(18);
    const roomIds = specs.map(s => s.id).sort();
    expect(roomIds).not.toContain(stall);
    expect(roomIds).toEqual(wanted);
    for (const s of specs) { expect(s.door, s.id).toEqual(info[s.id].poi!.approach); expect(s.name).toBe(info[s.id].name); }
  });

  it('lists only items the shop card already names, without prices', () => {
    // Items come from the card's summary and first fact. The one approved exception: three of 路易莎's items are
    // named in facts[2] of the same card.
    const exceptions: Record<string, Record<string, number>> = { 'campus-poi-louisa-coffee': { 茶飲: 2, 三明治: 2, 甜點: 2 } };
    let excepted = 0;
    for (const s of specs) {
      const strict = info[s.id].summary + info[s.id].facts[0];
      expect(s.items.length, s.id).toBeGreaterThanOrEqual(2); expect(s.items.length, s.id).toBeLessThanOrEqual(4);
      for (const item of s.items) {
        expect(item).not.toMatch(/[0-9０-９元]/);
        const fact = exceptions[s.id]?.[item];
        if (fact === undefined) { expect(strict, `${s.id} ${item}`).toContain(item); continue; }
        expect(strict, `${s.id} ${item}: no longer needs the exception`).not.toContain(item);
        expect(info[s.id].facts[fact], `${s.id} ${item}`).toContain(item); excepted++;
      }
    }
    expect(excepted).toBe(3);
    const generator = fs.readFileSync('tools/build_eatery_interiors.py', 'utf8');
    expect(generator).toContain("ITEM_SOURCE_EXCEPTIONS = {'campus-poi-louisa-coffee': {'茶飲': 2, '三明治': 2, '甜點': 2}}");
    expect(generator).not.toContain("card['summary'] + ''.join(card['facts'])");
  });

  it('keeps the rooms 40 m apart, inside the world bounds and inside the multiplayer envelope', () => {
    const [x0, z0, x1, z1] = WORLD_BOUNDS;
    specs.forEach((a, i) => {
      for (const b of specs.slice(i + 1)) expect(Math.hypot(a.origin[0] - b.origin[0], a.origin[2] - b.origin[2]), `${a.id} ${b.id}`).toBeGreaterThanOrEqual(40);
      expect(a.origin[0] - a.size[0]).toBeGreaterThan(x0); expect(a.origin[0] + a.size[0]).toBeLessThan(x1);
      expect(a.origin[2] - a.size[1]).toBeGreaterThan(z0); expect(a.origin[2] + a.size[1]).toBeLessThan(z1);
      // A sample from the floor of the room is accepted with its own space, so players in other places are hidden.
      const sample = normalizeSample({ t: 1, p: [a.origin[0], a.origin[1], a.origin[2]], yaw: 0, anim: 'idle', mode: 'walk', space: a.space });
      expect(sample?.space, a.id).toBe(a.space);
      expect(a.space).toBe(`eatery-${a.slug}`);
    });
    expect(new Set(specs.map(s => s.space)).size).toBe(18);
  });

  it('gives every room an ordering point, and every dine-in room at least four seats', () => {
    for (const s of specs) {
      const points = eateryAmenityPoints(s), orders = points.filter(p => p.kind === 'order'), seats = points.filter(p => p.kind === 'sit');
      expect(orders.length, s.id).toBeGreaterThanOrEqual(1);
      expect(orders[0].entry).toEqual(eateryOrderEntry(s)); expect(orders[0].entry.id).toBe(`order:${s.id}`);
      expect(orders[0].items).toEqual(s.items); expect(orders[0].text).toContain('示意');
      if (s.dineIn) expect(seats.length, s.id).toBeGreaterThanOrEqual(4); else expect(seats.length, s.id).toBeGreaterThanOrEqual(1);
      for (const seat of seats) { expect(seat.seat!.y).toBe(s.origin[1]); expect(seat.entry).toBe(EATERY_SEAT_ENTRY); expect(eateryContains(s, new T.Vector3(seat.seat!.foot[0], s.origin[1], seat.seat!.foot[1]))).toBe(true); }
      expect(new Set(points.map(p => p.id)).size).toBe(points.length);
    }
    expect(specs.filter(s => !s.dineIn).map(s => s.template).sort()).toEqual(['fried', 'tea', 'tea', 'tea']);
  });

  it('draws a room with two meshes and shared materials', () => {
    const a = buildEateryDisplay(specs[0]), b = buildEateryDisplay(specs[1]);
    for (const g of [a, b]) { expect(g.children.length).toBeLessThanOrEqual(25); expect(g.children.length).toBe(2); expect(g.userData.drawCalls).toBe(2); }
    expect((a.children[0] as T.Mesh).material).toBe((b.children[0] as T.Mesh).material);
    expect((a.children[1] as T.Mesh).material).toBe((b.children[1] as T.Mesh).material);
    disposeEateryDisplay(a); disposeEateryDisplay(b);
  });

  it('turns the camera to the counter on entering: spawnYaw is a CameraRig yaw', () => {
    for (const s of specs) {
      // The rig looks along `forward` = -(sin yaw, cos yaw); WASD and the view follow it.
      const rig = new CameraRig(new T.PerspectiveCamera(), () => 100); rig.yaw = s.spawnYaw;
      const toCounter = new T.Vector3(s.order[0] - s.spawn[0], 0, s.order[1] - s.spawn[1]).normalize();
      expect(rig.forward.dot(toCounter), s.id).toBeGreaterThan(.999);
      // The menu board is on the wall behind the counter, and the door is behind the player.
      expect(rig.forward.dot(new T.Vector3(s.menu.at[0] - s.spawn[0], 0, s.menu.at[2] - s.spawn[1]).normalize()), s.id).toBeGreaterThan(.99);
      expect(rig.forward.dot(new T.Vector3(s.exit[0] - s.spawn[0], 0, s.exit[1] - s.spawn[1]).normalize()), s.id).toBeLessThan(-.99);
    }
  });

  it('rejects a broken file', () => {
    expect(() => parseEateries({})).toThrow();
    expect(() => parseEateries({ eateries: [{ ...specs[0], space: 'campus' }] })).toThrow();
    expect(() => parseEateries({ eateries: [specs[0], specs[0]] })).toThrow();
  });
});

describe('eatery interiors in the runtime world', () => {
  let physics: RapierController, root: T.Group, rooms: EateryInteriors, baseline: number, home: T.Vector3;
  let jammed = false, rescued = 0, fenced = 0;
  /** The runtime's `clear` port: nothing solid between the two points at body height. */
  const clear = (a: T.Vector3, b: T.Vector3) => { const from = a.clone().setY(a.y + 1), to = b.clone().setY(b.y + 1); return physics.sweep(from, to, .15) >= from.distanceTo(to) - .05; };
  const groups = new Map<string, readonly AmenityPoint[]>(), said: string[] = [];
  let moves = 0; const faced: number[] = [];
  beforeAll(async () => {
    const w = buildRuntimeWorld(); await initPhysics();
    // Outdoors nothing of the eateries is displayed: the builder adds no object to the world.
    baseline = 0; w.world.display.traverse(() => { baseline++; });
    physics = new RapierController(w.world.collision); home = w.world.spawn.clone();
    const stats = physics.addStatic(eateryCollision(specs));
    expect(stats.triangles).toBeLessThan(6000);
    let after = 0; w.world.display.traverse(() => { after++; }); expect(after).toBe(baseline);
    root = new T.Group();
    rooms = new EateryInteriors(specs, {
      root, say: text => { said.push(text); }, place: (p, radius, accept) => !jammed && physics.safeTeleport(p.clone(), radius, accept), moved: () => { moves++; },
      rescue: () => { rescued++; physics.safeTeleport(home.clone(), 4); }, clear: (a, b) => { const ok = clear(a, b); if (!ok) fenced++; return ok; },
      register: (id, points) => { groups.set(id, points); }, unregister: id => { groups.delete(id); }, face: yaw => { faced.push(yaw); },
    });
  }, 180000);
  const settle = () => { for (let i = 0; i < 12; i++) physics.step(new T.Vector3(), 1 / 30, false); };
  /** Walk from a local floor point in a direction for up to `metres`; returns the local end point. */
  const walk = (s: EaterySpec, from: [number, number], dir: [number, number], metres = 14) => {
    physics.teleport(eateryPoint(s, from, .05)); settle();
    const d = new T.Vector3(dir[0], 0, dir[1]).normalize();
    for (let i = 0; i < 30 * metres / 3.6 + 30; i++) physics.step(d, 1 / 30, false, 3.6);
    return new T.Vector3(physics.position.x - s.origin[0], physics.position.y - s.origin[1], physics.position.z - s.origin[2]);
  };

  it('enters each of the 18 rooms from its door and comes back within 3 m of it', () => {
    for (const s of specs) {
      const door = new T.Vector3(...s.door);
      expect(physics.safeTeleport(door.clone(), 2.5), `${s.id}: a place to stand at the door`).toBe(true); settle();
      rooms.update(physics.position);
      expect(rooms.active).toBeUndefined(); expect(root.children).toHaveLength(0); expect(groups.size).toBe(0);
      const enter = rooms.doorActions(physics.position);
      expect(enter.map(a => a.label), s.id).toContain(`進入${s.short}（示意）`);
      const before = moves; enter.find(a => a.id === `eatery:enter:${s.slug}`)!.run(); settle();
      expect(moves).toBe(before + 1); expect(faced.at(-1)).toBe(s.spawnYaw);
      rooms.update(physics.position);
      expect(rooms.active, s.id).toBe(s); expect(rooms.space).toBe(s.space); expect(rooms.mapPosition).toEqual(door); expect(rooms.floor).toBe(s.origin[1]);
      expect(physics.onGround, s.id).toBe(true); expect(Math.abs(physics.position.y - s.origin[1])).toBeLessThan(.1);
      expect(root.children).toHaveLength(1); expect(root.children[0].children.length).toBeLessThanOrEqual(25);
      expect([...groups.keys()]).toEqual([eateryGroupId(s)]);
      expect(rooms.doorActions(physics.position)).toHaveLength(0);
      const leave = rooms.roomActions(physics.position);
      expect(leave.map(a => a.label)).toEqual([`離開${s.short}`]);
      leave[0].run(); settle(); rooms.update(physics.position);
      expect(rooms.active, s.id).toBeUndefined(); expect(root.children).toHaveLength(0); expect(groups.size).toBe(0);
      expect(Math.hypot(physics.position.x - door.x, physics.position.z - door.z), `${s.id}: back at the door`).toBeLessThan(3);
      expect(Math.abs(physics.position.y - door.y), s.id).toBeLessThan(2.5);
      expect(clear(door, physics.position), `${s.id}: lands on the door's side`).toBe(true);
    }
  }, 240000);

  it('seals every room: walking from the centre in eight directions never leaves the floor', () => {
    for (const s of specs) {
      const hw = s.size[0] / 2, hd = s.size[1] / 2;
      for (const dir of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]] as [number, number][]) {
        const end = walk(s, [0, 0], dir);
        expect(Math.abs(end.x), `${s.id} ${dir}`).toBeLessThan(hw); expect(Math.abs(end.z), `${s.id} ${dir}`).toBeLessThan(hd);
        expect(Math.abs(end.y), `${s.id} ${dir}`).toBeLessThan(.1);
        expect(eateryContains(s, physics.position)).toBe(true);
      }
      // From the door mat straight at the door, and a jump under the ceiling.
      expect(walk(s, s.spawn, [0, 1]).z).toBeLessThan(hd);
      // The ceiling board is really there: a sweep straight up from 1 m above the floor stops under it. (Without
      // it the next thing above is the hill, a hundred metres up.) Probed over the door mat and the exit mat.
      for (const at of [s.spawn, s.exit]) {
        const from = eateryPoint(s, at, 1), free = physics.sweep(from, from.clone().setY(from.y + 12), .15);
        expect(free, `${s.id}: ceiling`).toBeGreaterThan(s.height - 1 - .15 - .08); expect(free, `${s.id}: ceiling`).toBeLessThan(s.height - 1 - .15 + .08);
      }
    }
  }, 240000);

  it('has a free place to stand at the counter and next to every seat', () => {
    const near = (s: EaterySpec, x: number, z: number, radius: number) => {
      for (let r = 0; r <= radius; r += .2) for (let k = 0; k < 12; k++) {
        const p = new T.Vector3(x + Math.cos(k * Math.PI / 6) * r, s.origin[1] + .03, z + Math.sin(k * Math.PI / 6) * r);
        if (eateryContains(s, p) && physics.canStand(p)) return true;
      }
      return false;
    };
    for (const s of specs) for (const p of eateryAmenityPoints(s)) {
      const [x, , z] = p.position as [number, number, number];
      expect(near(s, x, z, p.seat ? p.seat.approachRadius - .1 : (p.radius ?? 1.6) - .1), `${s.id} ${p.id}`).toBe(true);
    }
    for (const s of specs) { expect(physics.canStand(eateryPoint(s, s.spawn, .03)), s.id).toBe(true); expect(physics.canStand(eateryPoint(s, s.exit, .03)), s.id).toBe(true); }
  }, 120000);

  it('gets out in the same session when both exit targets fail: a 回到起點 row leads the list', () => {
    const s = specs[5], door = new T.Vector3(...s.door);
    expect(physics.safeTeleport(door.clone(), 2.5)).toBe(true); settle(); rooms.update(physics.position);
    rooms.doorActions(physics.position).find(a => a.id === `eatery:enter:${s.slug}`)!.run(); settle(); rooms.update(physics.position);
    expect(rooms.active).toBe(s); expect(rooms.roomActions(physics.position).map(a => a.label)).toEqual([`離開${s.short}`]);
    jammed = true; const before = said.length;
    expect(rooms.exit()).toBe(false); // the remembered spot and the door both refused
    expect(rooms.active).toBe(s); expect(said.slice(before).join()).toContain('回到起點');
    const rows = rooms.roomActions(physics.position).sort((a, b) => b.priority - a.priority);
    expect(rows.map(a => a.label)).toEqual(['回到起點', `離開${s.short}`]);
    expect(rooms.exit()).toBe(false); expect(rescued).toBe(0);
    rows[0].run(); settle(); rooms.update(physics.position);
    expect(rescued).toBe(1); expect(rooms.active).toBeUndefined(); expect(root.children).toHaveLength(0); expect(groups.size).toBe(0);
    expect(physics.position.distanceTo(home)).toBeLessThan(4.5); expect(physics.position.y).toBeGreaterThan(-20);
    jammed = false;
    // The row does not outlive the trouble: the next visit starts with 「離開」 only.
    rooms.update(eateryPoint(s, s.spawn, .03)); expect(rooms.roomActions(physics.position).map(a => a.label)).toEqual([`離開${s.short}`]);
    rooms.update(home);
  }, 60000);

  it('lands within 3 m of the door even when it was entered from the edge and that spot is taken on the way back', () => {
    // Entered 2.9 m from the door; on leaving, someone stands on that spot. Around it the nearest free place can be
    // further from the door than 3 m: the plain search (control) takes it, the exit must not.
    let cases = 0;
    for (const s of specs) {
      const door = new T.Vector3(...s.door);
      for (let k = 0; k < 8 && cases < 3; k++) {
        const edge = new T.Vector3(door.x + Math.cos(k * Math.PI / 4) * 2.9, door.y, door.z + Math.sin(k * Math.PI / 4) * 2.9), y = physics.supportAt(edge.x, edge.z, door.y);
        if (y === undefined || Math.abs(y - door.y) > 2.4) continue; edge.y = y + .025; if (!physics.canStand(edge)) continue;
        physics.teleport(edge); settle(); rooms.update(physics.position);
        const from = physics.position.clone(), enter = rooms.doorActions(from).find(a => a.id === `eatery:enter:${s.slug}`);
        if (!enter || Math.hypot(from.x - door.x, from.z - door.z) < 2.7) continue;
        enter.run(); settle(); rooms.update(physics.position); expect(rooms.active).toBe(s);
        const inside = physics.position.clone();
        physics.setActors([{ id: 'in-the-way', position: from.clone(), radius: .3, height: 1.7 }]);
        // Control: the search the exit used before, around the remembered spot with no condition.
        const control = physics.safeTeleport(from.clone(), 2.5) ? Math.hypot(physics.position.x - door.x, physics.position.z - door.z) : 0;
        physics.teleport(inside); settle(); rooms.update(physics.position); expect(rooms.active).toBe(s);
        if (control <= 3) { rooms.exit(); settle(); rooms.update(physics.position); physics.setActors([]); continue; }
        expect(rooms.exit(), `${s.id} ${k}`).toBe(true); settle(); rooms.update(physics.position);
        expect(rooms.active).toBeUndefined();
        expect(Math.hypot(physics.position.x - door.x, physics.position.z - door.z), `${s.id} ${k}: control landed ${control.toFixed(2)} m away`).toBeLessThanOrEqual(3.05);
        expect(Math.abs(physics.position.y - door.y)).toBeLessThanOrEqual(2.5);
        expect(physics.position.distanceTo(from)).toBeGreaterThan(.3); // not on the person
        expect(clear(door, physics.position), `${s.id} ${k}: lands on the door's side`).toBe(true);
        expect(rooms.doorActions(physics.position).map(a => a.id)).toContain(`eatery:enter:${s.slug}`); // 「進入」 is offered again
        physics.setActors([]); cases++;
      }
    }
    console.info('v17 edge exits with the old search landing beyond 3 m', cases, 'candidates refused for a blocked line so far', fenced);
    expect(cases).toBeGreaterThanOrEqual(1);
  }, 240000);

  it('prefers a landing spot with nothing between it and the door, and still gets out when there is none', () => {
    const s = specs[0], door = new T.Vector3(...s.door), tried: string[] = [];
    const wallSide = new T.Vector3(door.x + 2, door.y, door.z), doorSide = new T.Vector3(door.x - 1, door.y, door.z);
    let open = true, landed: T.Vector3 | undefined;
    const lone = new EateryInteriors(specs, {
      root: new T.Group(), say() {}, clear: (_from, to) => open && to.x < door.x, // a wall just east of the door
      place: (wanted, radius, accept) => { for (const p of [wallSide, doorSide]) if (p.distanceTo(wanted) <= radius + 1e-9 && (!accept || accept(p))) { tried.push(p === wallSide ? 'wall' : 'door'); landed = p; return true; } return false; },
    });
    lone.update(eateryPoint(s, s.spawn, .03)); expect(lone.active).toBe(s);
    expect(lone.exit()).toBe(true); expect(landed).toBe(doorSide); expect(tried).toEqual(['door']); // the nearer-listed spot behind the wall was passed over
    // Nothing on the door's side at all: the spot behind the wall is still better than staying locked in.
    lone.update(eateryPoint(s, s.spawn, .03)); open = false; landed = undefined;
    expect(lone.exit()).toBe(true); expect(landed).toBe(wallSide);
    // Further than 3 m from the door is never accepted, with or without a clear line.
    const far = new EateryInteriors(specs, { root: new T.Group(), say() {}, clear: () => true, place: (_w, _r, accept) => !accept || accept(new T.Vector3(door.x + 3.2, door.y, door.z)) });
    far.update(eateryPoint(s, s.spawn, .03)); expect(far.exit()).toBe(false); expect(far.roomActions(eateryPoint(s, s.spawn))).toHaveLength(1); // no rescue port: no extra row
    lone.dispose(); far.dispose();
  });

  it('recovers a fall above a visited room to an outdoor foothold, never back into the room', () => {
    const s = specs[2], door = new T.Vector3(...s.door);
    expect(physics.safeTeleport(door.clone(), 2.5)).toBe(true); settle(); for (let i = 0; i < 20; i++) physics.step(new T.Vector3(), 1 / 30, false);
    rooms.update(physics.position);
    rooms.doorActions(physics.position).find(a => a.id === `eatery:enter:${s.slug}`)!.run(); settle();
    // Walk about so the foothold history really holds points of the room (a teleport records none).
    for (const dir of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) for (let i = 0; i < 30; i++) physics.step(new T.Vector3(dir[0], 0, dir[1]), 1 / 30, false, 3.6);
    rooms.update(physics.position); expect(rooms.active).toBe(s); expect(physics.onGround).toBe(true);
    const roomSpot = physics.position.clone();
    expect(rooms.exit()).toBe(true); settle(); for (let i = 0; i < 20; i++) physics.step(new T.Vector3(1, 0, 0), 1 / 30, false, 1); settle();
    rooms.update(physics.position); expect(rooms.active).toBeUndefined();
    // Outdoors, falling at the room's XZ (the runtime's trigger is y < -20 outside any room).
    const falling = new T.Vector3(roomSpot.x, -25, roomSpot.z);
    expect(s.origin[1] + s.height + .5).toBeLessThan(-25); rooms.update(falling); expect(rooms.active).toBeUndefined();
    // Control: unrestricted, the nearest foothold is the one in the room.
    physics.teleport(falling); expect(physics.recoverSafe()).toBe(true);
    expect(Math.abs(physics.position.y - s.origin[1])).toBeLessThan(.2); expect(eateryContains(s, physics.position)).toBe(true);
    // The runtime's call.
    physics.teleport(falling); expect(physics.recoverSafe(p => p.y > -20)).toBe(true); settle(); rooms.update(physics.position);
    expect(physics.position.y).toBeGreaterThan(-20); expect(rooms.active).toBeUndefined(); expect(root.children).toHaveLength(0);
    expect(specs.some(e => eateryContains(e, physics.position))).toBe(false);
    // With nothing acceptable it reports failure and the runtime falls back to the start.
    physics.teleport(falling); expect(physics.recoverSafe(() => false)).toBe(false);
  }, 60000);

  it('shows the room at its door on the campus map: the player, the centre and a teammate share one projection', () => {
    const s = specs.find(e => e.slug.includes('louisa')) ?? specs[0], door = new T.Vector3(...s.door), exit = eateryPoint(s, s.exit);
    rooms.update(home); expect(rooms.mapPoint(home)).toBeUndefined(); // outdoors: positions are used as they are
    rooms.update(eateryPoint(s, s.spawn, .03)); expect(rooms.active).toBe(s);
    expect(rooms.mapPoint(exit)!.distanceTo(door)).toBeLessThan(1e-9);
    const me = eateryPoint(s, [1, -2], .03), mate = eateryPoint(s, [-2, 1], .03), a = rooms.mapPoint(me)!, b = rooms.mapPoint({ x: mate.x, z: mate.z })!;
    // Offsets in the room are kept, so two people in one shop are apart by their real distance, and both are at the door.
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeCloseTo(Math.hypot(me.x - mate.x, me.z - mate.z), 9);
    for (const p of [a, b]) { expect(Math.hypot(p.x - door.x, p.z - door.z)).toBeLessThan(Math.hypot(s.size[0], s.size[1])); expect(p.y).toBe(door.y); }
    for (const [lx, lz] of [[-s.size[0] / 2, -s.size[1] / 2], [s.size[0] / 2, s.size[1] / 2]]) { const q = rooms.mapPoint(eateryPoint(s, [lx, lz]))!; expect(q.x).toBeGreaterThan(WORLD_BOUNDS[0]); expect(q.x).toBeLessThan(WORLD_BOUNDS[2]); expect(q.z).toBeGreaterThan(WORLD_BOUNDS[1]); expect(q.z).toBeLessThan(WORLD_BOUNDS[3]); }
    // The underground coordinates themselves are hundreds of metres from the door: that was the bug.
    expect(Math.hypot(me.x - door.x, me.z - door.z)).toBeGreaterThan(100);
    rooms.update(home);
  });

  it('photo mode inside a room orbits the player under the ceiling, and uses the terrain again outdoors', () => {
    const element = (): Record<string, unknown> => ({ hidden: false, className: '', innerHTML: '', textContent: '', dataset: {}, append() {}, addEventListener() {}, setAttribute() {}, querySelectorAll: () => [], querySelector: () => element(), classList: { add() {}, remove() {}, toggle() {} } });
    const s = specs[7], hill = 113, camera = new T.PerspectiveCamera();
    const player = eateryPoint(s, s.spawn, .03); rooms.update(player); expect(rooms.active).toBe(s);
    vi.stubGlobal('document', { createElement: element }); // PhotoMode builds its button bar; nothing else runs under the stub
    try {
      const mode = (ground: () => number) => new PhotoMode({ host: element(), camera, canvas: element(), sweep: (a: T.Vector3, b: T.Vector3, r: number) => physics.sweep(a, b, r), ground, sky: () => 'day', setSky() {}, cue() {}, saved: () => 0, recordShot: () => () => {}, exited() {} } as never);
      const run = (photo: PhotoMode) => {
        const ys: number[] = []; photo.enter(player, s.spawnYaw);
        for (let i = 0; i < 40; i++) { photo.look(25, i < 20 ? -4 : 4); photo.update(1 / 30, new Set(i % 3 ? ['w'] : [])); ys.push(camera.position.y); expect(eateryContains(s, camera.position.clone().setY(s.origin[1] + .1)), `frame ${i}`).toBe(true); }
        const target = camera.getWorldDirection(new T.Vector3()).multiplyScalar(camera.position.distanceTo(new T.Vector3(player.x, camera.position.y, player.z))).add(camera.position);
        photo.exit(); return { ys, pivot: target.y };
      };
      // The runtime's port: the room floor while inside.
      const inside = run(mode(() => rooms.floor ?? hill));
      expect(Math.min(...inside.ys)).toBeGreaterThanOrEqual(s.origin[1] + .3 - 1e-6); expect(Math.max(...inside.ys)).toBeLessThan(s.origin[1] + s.height);
      expect(inside.ys[0] - s.origin[1]).toBeLessThan(2.4); // first frame: at head height behind the player, not under the ceiling
      // Control: the old port (terrain above the room) pins every frame under the ceiling board.
      const lifted = run(mode(() => hill));
      expect(Math.min(...lifted.ys) - s.origin[1]).toBeGreaterThan(s.height - .6);
    } finally { vi.unstubAllGlobals(); }
    // Outdoors the same port gives the terrain again.
    rooms.update(home); expect(rooms.floor).toBeUndefined();
    const port = () => rooms.floor ?? hill; expect(port()).toBe(hill);
  }, 60000);

  it('follows the position: any other teleport out of a room clears it, and a fall under the floor is caught', () => {
    const s = specs[3];
    rooms.update(eateryPoint(s, [0, 0], .03));
    expect(rooms.active).toBe(s); expect(root.children).toHaveLength(1);
    const before = moves; rooms.update(eateryPoint(s, [0, 0], -2));
    expect(moves).toBe(before + 1); expect(Math.abs(physics.position.y - s.origin[1])).toBeLessThan(.2);
    rooms.update(new T.Vector3(0, 0, 0)); // 回到起點
    expect(rooms.active).toBeUndefined(); expect(root.children).toHaveLength(0); expect(groups.size).toBe(0);
    // Without a remembered spot the exit is the shop door itself.
    rooms.update(eateryPoint(s, [0, 0], .03)); rooms.exit(); settle();
    expect(Math.hypot(physics.position.x - s.door[0], physics.position.z - s.door[2])).toBeLessThan(3);
    rooms.dispose(); expect(root.children).toHaveLength(0);
  }, 60000);
});

describe('eatery wiring in the walk runtime', () => {
  const runtime = fs.readFileSync('src/walk/runtime.ts', 'utf8');
  it('keeps the fall recovery, the bike and navigation out of the rooms, and sends the room as the multiplayer space', () => {
    expect(runtime).toContain('physics.position.y < -20 && !v12?.fitness.portal && !eateries?.active');
    expect(runtime).toContain('v12?.fitness.portal||eateries?.active)return;');
    expect(runtime).toContain('interiorSceneId: eaterySpace');
    expect(runtime).toContain('eateries?.update(physics.position);');
    expect(runtime).toContain('face:yaw=>{rig.yaw=yaw;avatar.face(yaw);}');
    expect(runtime).toContain('physics.addStatic(eateryCollision(eaterySpecs))');
    // The room rows come before the v12 rows, which would otherwise be offered for the ground far above.
    const roomRows = runtime.indexOf('eateries.roomActions(p)'), v12Rows = runtime.indexOf('for(const a of v12?.actions(p)??[])');
    expect(roomRows).toBeGreaterThanOrEqual(0); expect(v12Rows).toBeGreaterThanOrEqual(0); expect(roomRows).toBeLessThan(v12Rows);
    // ...and that branch returns before any outdoor row is added.
    expect(runtime).toContain('if(eateries?.active){for(const a of eateries.roomActions(p))add(a.id,a.label,a.priority,a.point,a.run);for(const a of amenities?.candidates(p)??[])add(a.id,a.label,a.priority,a.point,a.run,a.targetId,a.actionId);return orderInteractions(out);}');
  });

  it('asks the shop check at every guiding entry before the route state is touched', () => {
    const helper = "function inShop() { if (!eateries?.active) return false; if (menuOpen()) setMenu(false); say('先離開店內，再開始帶路。', 3000); return true; }";
    expect(runtime).toContain(helper);
    // walkOutdoor: first statement, before the anchor is resolved, `routes.avoid` cleared or a navigation wait queued.
    expect(runtime).toContain('function walkOutdoor(anchor: string) {\n    if (inShop()) return;\n');
    // Search (Enter) and the map's 「前往」 drop `navIntent` themselves: the check comes first.
    expect(runtime).toContain("e.preventDefault();if(inShop())return;navIntent=undefined;");
    expect(runtime).toContain('if (inShop()) return; // before navIntent: a pick made inside a shop changes nothing\n    navIntent = undefined; // the map pick is the newest request');
    // Search result rows, building cards.
    expect(runtime).toContain('if (place) { if (inShop()) return; setMenu(false); walkOutdoor(place); return; }');
    expect(runtime).toContain('if (destination) { if (inShop()) return; const d =');
    expect(runtime).toContain('goToBuilding: id => { if (inShop()) return; const d =');
    // Every caller of walkOutdoor other than itself and the start-up deep link sits behind the check.
    const calls = runtime.split('\n').filter(l => /walkOutdoor\(/.test(l) && !l.includes('function walkOutdoor') && !l.includes('waitForNavigation(() => walkOutdoor(anchor)') && !l.includes('const wait = () =>')
      && !l.includes('if (picked.poi) {')); // guarded on the line above it, asserted just above
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const line of calls) expect(line, line.trim().slice(0, 80)).toMatch(/inShop\(\)/);
  });

  it('offers 回到起點 on every device, uses one map projection, the room floor for photos and outdoor footholds for a fall', () => {
    const hud = fs.readFileSync('src/walk/hud.ts', 'utf8'), more = hud.slice(hud.indexOf('<div class="walk-menu-more">'), hud.indexOf('<section data-pane="map"'));
    expect(hud.indexOf('<div class="walk-menu-more">')).toBeGreaterThanOrEqual(0);
    expect(more).toContain('<button class="walk-button" data-action="reset">回到起點</button>');
    expect(runtime).toContain("case 'reset': if (menuOpen()) setMenu(false); resetToSpawn(); break;");
    expect(runtime).toContain('rescue:()=>resetToSpawn()');
    expect(runtime).toContain('clear:(a,b)=>{const from=a.clone().setY(a.y+1),to=b.clone().setY(b.y+1);return physics.sweep(from,to,.15)>=from.distanceTo(to)-.05;}');
    // goTo and walkToPoint keep their own check; in goTo only the gesture wheel is closed before it.
    expect(runtime).toContain("if(passenger.carried||v12?.ownsMotion)return;gestures.close();\n    if(eateries?.active){say('先離開店內，再開始帶路。',3000);return;}");
    expect(runtime).toContain("function walkToPoint(goal: T.Vector3, label: string) {\n    if(eateries?.active){say('先離開店內，再開始帶路。',3000);return false;}");
    expect(runtime).toContain('place:(p,radius,accept)=>physics.safeTeleport(p.clone(),radius,accept)');
    expect(runtime).toContain('const onMap = (p: T.Vector3) => eateries?.mapPoint(p) ?? p;');
    expect(runtime).toContain('mapSelected?.id, onMap(physics.position), rig.yaw,');
    expect(runtime).toContain('x0: onMap(physics.position).x - mapFrame.width / scale / 2, z0: onMap(physics.position).z - mapFrame.height / scale / 2');
    expect(runtime).toContain('const foot = onMap(physics.position);');
    expect(runtime).toContain('if (party) out.push(...mateMarkers());'); expect(runtime).toContain('const mates = party ? mateMarkers() : undefined;');
    expect(runtime.match(/party\??\.markers\(\)/g)).toHaveLength(1); // only inside mateMarkers
    expect(runtime).toContain('ground: (x, z) => eateries?.floor ?? (terrainRef ? terrainRef.heightAt(x, z) : -.055),');
    expect(runtime).toContain('physics.recoverSafe(p=>p.y>-20) || moveSafely(world.spawn)');
  });
});
