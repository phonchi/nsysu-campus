import { expect, it, vi } from 'vitest';
import fs from 'node:fs';
import * as T from 'three';
import { Amenities, LifeLog, LIFE_KEY, type AmenityPoint, type AmenityPorts, type AmenityScreenView } from '../src/walk/amenities';
import { propPoints, entranceBenchPoints, storySeatPoints, interiorPoints, diningPoints, libraryDeskPoints, LIFE_ENTRIES, DINING_MENU } from '../src/walk/amenity-points';
import { lifePanelHtml } from '../src/walk/amenity-ui';
import { EventPlayerPose } from '../src/walk/interaction-events';
import { SeatRegistry, benchSeatSpec, calibratedBenchOffset, seatApproach, withinSeatApproach, type Seat, type SeatSpec } from '../src/world/seats';
import { planScienceInterior } from '../src/world/science-interiors';
import { effectiveRooms, buildingFrame } from '../src/walk-world';
import type { WalkBuilding, CampusStructure } from '../src/walk-types';

const OLD_KEYS = ['nsysu-walk-guide-v7', 'nsysu-walk-tips-v8', 'nsysu-walk-webview-dismissed', 'habbit-water-v14', 'nsysu-story-v3', 'nsysu-campus-v4', 'nsysu-walk-camera-mode-v11', 'nsysu-campus-events-v1', 'nsysu-walk-sound', 'nsysu-campus-journal-v5'];
function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { data, getItem: vi.fn((k: string) => data.get(k) ?? null), setItem: vi.fn((k: string, v: string) => { data.set(k, v); }), removeItem: vi.fn((k: string) => { data.delete(k); }) };
}
/** The runtime's pose loop (runtime.ts updatePlayerPose) around the real EventPlayerPose and SeatRegistry. */
function harness(storage = memory(), clock = { t: 1000 }) {
  const foot = new T.Vector3(), said: string[] = [], screens: (AmenityScreenView | undefined)[] = [], gestures: string[] = [];
  const registry = new SeatRegistry({}, (_x, _z, y) => y, () => 0);
  let playerSeat: Seat | undefined, busy = false;
  const pose = new EventPlayerPose(sitting => { if (!sitting && playerSeat) { registry.release(playerSeat.id, 'player'); playerSeat = undefined; } });
  const ports: AmenityPorts = { say: text => said.push(text), seats: () => registry, ground: () => 0, pose: (p, target) => pose.request(p, target), poseTarget: () => pose.target, busy: () => busy,
    gesture: id => gestures.push(id), screen: view => screens.push(view), now: () => clock.t };
  const amenities = new Amenities(ports, new LifeLog(storage, () => clock.t));
  const frame = (moving = false, intent = moving) => {
    const id = pose.target?.startsWith('seat:') ? pose.target.slice(5) : undefined, seat = playerSeat ?? (id ? registry.get(id) : undefined);
    const near = !!seat && withinSeatApproach(seat, foot) && registry.available(seat.id, 'player');
    if (pose.requested && !moving && near && seat && registry.claim(seat.id, 'player')) playerSeat = seat;
    pose.update(moving, near); amenities.tick(pose.sitting, intent);
  };
  const rows = () => pose.sitting ? amenities.seatedCandidates() : amenities.candidates(foot);
  const press = (label: string | RegExp) => { const row = rows().find(r => typeof label === 'string' ? r.label === label : label.test(r.label)); expect(row, String(label)).toBeDefined(); row!.run(); };
  return { amenities, registry, pose, foot, said, screens, gestures, storage, clock, frame, rows, press, setBusy: (v: boolean) => { busy = v; }, seat: () => playerSeat };
}
const bench = (id: string, x: number, z: number): AmenityPoint => { const seat = benchSeatSpec(x, z, 0); return { id, kind: 'sit', label: '坐下・長椅', position: seat.foot, seat, entry: LIFE_ENTRIES.bench }; };

it('生活圖鑑 save: only the new key, exactly {"done":{id:ms}}, and bad data never throws', () => {
  const old = Object.fromEntries(OLD_KEYS.map((k, i) => [k, `old-${i}`])), storage = memory(old), log = new LifeLog(storage, () => 1234);
  expect(log.mark('sit:bench')).toBe(true); expect(log.mark('sit:bench')).toBe(false); expect(log.mark('')).toBe(false);
  expect(JSON.parse(storage.data.get(LIFE_KEY)!)).toEqual({ done: { 'sit:bench': 1234 } });
  expect(LIFE_KEY).toBe('nsysu-walk-life-v1');
  for (const call of [...storage.getItem.mock.calls, ...storage.setItem.mock.calls, ...storage.removeItem.mock.calls]) expect(call[0]).toBe(LIFE_KEY);
  log.clear(); expect(storage.data.has(LIFE_KEY)).toBe(false);
  for (const call of storage.removeItem.mock.calls) expect(call[0]).toBe(LIFE_KEY);
  for (const k of OLD_KEYS) expect(storage.data.get(k)).toBe(old[k]);
  // Reload keeps ids this build does not know (a W4 interior registers them later).
  const again = new LifeLog(memory({ [LIFE_KEY]: '{"done":{"w4:noodle":5,"sit:bench":7}}' }), () => 9);
  expect(again.has('w4:noodle')).toBe(true); again.mark('pc:SC2004'); expect(again.snapshot()).toEqual({ done: { 'w4:noodle': 5, 'sit:bench': 7, 'pc:SC2004': 9 } });
  for (const bad of ['', 'null', '[]', '{', '"x"', '42', '{"done":null}', '{"done":[1,2]}', '{"done":"x"}', '{"done":{"a":"1","b":-3,"c":null,"d":1e999,"e":{}}}', '{"other":1}']) {
    const s = memory({ [LIFE_KEY]: bad }); let l!: LifeLog;
    expect(() => { l = new LifeLog(s); }, bad).not.toThrow(); expect(l.count, bad).toBe(0); expect(l.mark('x')).toBe(true);
    expect(Object.keys(JSON.parse(s.data.get(LIFE_KEY)!))).toEqual(['done']);
  }
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); }, removeItem: () => { throw new Error('denied'); } };
  const session = new LifeLog(broken); expect(session.mark('x')).toBe(true); expect(session.has('x')).toBe(true); expect(() => session.clear()).not.toThrow();
  expect(new LifeLog().mark('y')).toBe(true);
});

it('sits on a free seat, offers 站起來 while seated, stands on movement and does not sit again by itself', () => {
  const h = harness(); h.amenities.register('benches', [bench('a', 0, 0)]);
  h.foot.set(0, 0, .9);
  expect(h.rows().map(r => r.label)).toEqual(['坐下・長椅']);
  h.press('坐下・長椅'); expect(h.pose.requested).toBe(true); expect(h.amenities.candidates(h.foot)).toEqual([]);
  h.frame(); expect(h.pose.sitting).toBe(true); expect(h.amenities.freeSitting).toBe(true); expect(h.seat()?.id).toBe('amenity:benches/a');
  expect(h.registry.available('amenity:benches/a', 'npc')).toBe(false);
  expect(h.said.at(-1)).toContain('生活圖鑑＋１：校園長椅'); expect(h.amenities.log.has('sit:bench')).toBe(true);
  expect(h.rows().map(r => r.label)).toEqual(['站起來']);
  // Movement stands up and clears the request: resting in range afterwards must not pull the player back down.
  h.frame(true); expect(h.pose.sitting).toBe(false); expect(h.pose.requested).toBe(false); expect(h.amenities.freeSitting).toBe(false);
  expect(h.registry.available('amenity:benches/a', 'npc')).toBe(true);
  h.frame(); h.frame(); expect(h.pose.sitting).toBe(false);
  // 站起來 from the list, then sitting a second time is not a second 圖鑑 entry.
  h.press('坐下・長椅'); h.frame(); expect(h.pose.sitting).toBe(true); expect(h.said.at(-1)).not.toContain('生活圖鑑');
  h.press('站起來'); expect(h.pose.sitting).toBe(false); expect(h.pose.requested).toBe(false); h.frame(); expect(h.rows().map(r => r.label)).toEqual(['坐下・長椅']);
  expect(JSON.parse(h.storage.data.get(LIFE_KEY)!)).toEqual({ done: { 'sit:bench': 1000 } });
});

it('a seat taken by an NPC is not offered; a request that cannot sit is dropped; an activity pose takes over', () => {
  const h = harness(); h.amenities.register('benches', [bench('a', 0, 0), bench('b', .8, 0)]);
  h.foot.set(.2, 0, .9);
  expect(h.rows()[0].id).toBe('amenity:benches/a');
  h.registry.claim('amenity:benches/a', 'npc-1');
  expect(h.rows().map(r => r.id)).toEqual(['amenity:benches/b']); // nearest free one, a single 坐下 row
  h.registry.release('amenity:benches/a', 'npc-1');
  const row = h.rows()[0]; h.registry.claim('amenity:benches/a', 'npc-1'); row.run(); // taken between showing and pressing
  h.frame(); expect(h.pose.sitting).toBe(false); h.clock.t += 1600; h.frame();
  expect(h.pose.requested).toBe(false); expect(h.said.at(-1)).toBe('這個位子現在坐不了，換一個試試。'); expect(h.amenities.log.count).toBe(0);
  // Still decelerating when E is pressed: the request waits instead of being cancelled.
  h.registry.release('amenity:benches/a', 'npc-1'); h.press('坐下・長椅'); h.frame(true, false); expect(h.pose.requested).toBe(true); h.frame(); expect(h.pose.sitting).toBe(true);
  // A campus activity asks for its own pose: the free seat ends without standing the activity up.
  h.amenities.stand(); h.pose.request('sit', 'zone:seawall-seat');
  h.frame(); expect(h.amenities.freeSeatRequested).toBe(false); expect(h.pose.target).toBe('zone:seawall-seat'); expect(h.pose.requested).toBe(true);
  h.pose.request('stand'); h.setBusy(true); expect(h.rows()).toEqual([]); // no sitting during an activity or a ride
  h.foot.set(.2, 3, .9); h.setBusy(false); expect(h.rows()).toEqual([]); // another storey
});

it('register / unregister at run time: rows, seats and 圖鑑 entries follow the group', () => {
  const h = harness(), noodle = { id: 'w4:noodle', kind: 'order', title: '麵店' } as const;
  const points: AmenityPoint[] = [bench('s1', 10, 10), { id: 'till', kind: 'order', label: '點餐・麵店', position: [10, 0, 12], entry: noodle, items: ['陽春麵', '餛飩湯'], text: '點了{item}。（示意）' }];
  expect(h.amenities.register('w4:noodle-shop', points)).toBe(2); h.foot.set(10, 0, 11);
  expect(h.rows().map(r => r.label).sort()).toEqual(['坐下・長椅', '點餐・麵店'].sort());
  expect(h.registry.get('amenity:w4:noodle-shop/s1')).toBeDefined();
  h.press('點餐・麵店'); expect(h.said.at(-1)).toBe('點了陽春麵。（示意）　生活圖鑑＋１：麵店'); h.press('點餐・麵店'); expect(h.said.at(-1)).toBe('點了餛飩湯。（示意）'); expect(h.gestures).toEqual(['thumbsUp', 'thumbsUp']);
  h.press('坐下・長椅'); h.frame(); expect(h.pose.sitting).toBe(true);
  expect(h.amenities.unregister('w4:noodle-shop')).toBe(true); // removing the room stands the player up
  expect(h.pose.requested).toBe(false); h.frame(); expect(h.pose.sitting).toBe(false);
  expect(h.rows()).toEqual([]); expect(h.registry.get('amenity:w4:noodle-shop/s1')).toBeUndefined(); expect(h.amenities.unregister('w4:noodle-shop')).toBe(false);
  expect(h.amenities.counts()).toEqual({ sit: 0, book: 0, computer: 0, order: 0, nature: 0 });
  // The entry stays listed and done; registering again replaces the group instead of doubling it.
  expect(h.amenities.catalog().find(g => g.kind === 'order')!.entries).toEqual([{ ...noodle, at: 1000 }]);
  h.amenities.register('w4:noodle-shop', points); h.amenities.register('w4:noodle-shop', points); expect(h.amenities.counts()).toEqual({ sit: 1, book: 0, computer: 0, order: 1, nature: 0 });
  expect(h.amenities.register('bad', [{ ...points[1], id: '' }, { ...points[1], position: [NaN, 0] }, points[1], points[1]])).toBe(1);
  // Seats registered before the registry exists are added once it does (the campus characters load later).
  let registry: SeatRegistry | undefined;
  // A seat with a teammate on it is not offered; the next one is.
  { const reg = new SeatRegistry({}, (_x, _z, y) => y, () => 0); let taken = -1; const am = new Amenities({ say: () => {}, seats: () => reg, ground: () => 0, pose: () => {}, poseTarget: () => undefined, taken: p => Math.abs(p.x - taken) < .4 });
    am.register('g', [bench('x', 0, 0), bench('y', 1, 0)]); const offered = () => am.candidates(new T.Vector3(.3, 0, .5)).map(c => c.id);
    expect(offered()).toEqual(['amenity:g/x']); taken = reg.get('amenity:g/x')!.foot.x; expect(offered()).toEqual(['amenity:g/y']); }
  const late = new Amenities({ say: () => {}, seats: () => registry, ground: () => 0, pose: () => {}, poseTarget: () => undefined });
  late.register('g', [bench('x', 0, 0)]); expect(late.candidates(new T.Vector3(0, 0, .5))).toEqual([]);
  registry = new SeatRegistry({}, (_x, _z, y) => y, () => 0); expect(registry.get('amenity:g/x')).toBeUndefined();
  expect(late.candidates(new T.Vector3(0, 0, .5)).map(r => r.id)).toEqual(['amenity:g/x']); expect(registry.get('amenity:g/x')).toBeDefined();
  late.register('later', [bench('y', 3, 0)]); expect(registry.get('amenity:later/y')).toBeDefined(); // and directly once it exists
  late.unregister('g'); expect(registry.get('amenity:g/x')).toBeUndefined();
});

it('existing benches: the seat is the inverse of the bench placement and faces away from the back', () => {
  for (const spec of Object.values(JSON.parse(fs.readFileSync('public/data/story-zones.json', 'utf8')).seats as Record<string, SeatSpec>)) {
    // addSeatProps: bench centre = foot + offset turned by yaw; bench front (glTF +Z) yaw = seat yaw + prop yaw.
    const offset = calibratedBenchOffset(spec).applyAxisAngle(new T.Vector3(0, 1, 0), spec.yaw), back = benchSeatSpec(spec.foot[0] + offset.x, spec.foot[1] + offset.z, spec.yaw + spec.prop!.yaw);
    expect(back.foot[0]).toBeCloseTo(spec.foot[0], 6); expect(back.foot[1]).toBeCloseTo(spec.foot[1], 6);
    expect(Math.cos(back.yaw - spec.yaw)).toBeCloseTo(1, 6); expect(back.surfaceHeight).toBe(spec.surfaceHeight); expect(back.prop).toBeUndefined();
  }
  // A prop bench at the origin whose open side faces +X: feet .22 m in front, the sitter walks up from +X.
  const [p] = propPoints([{ kind: 'bench', x: 0, z: 0, ry: Math.PI / 2 }]), registry = new SeatRegistry({}, (_x, _z, y) => y, () => 0);
  registry.add('s', p.seat!); const seat = registry.get('s')!, approach = seatApproach(seat);
  expect(seat.foot.x).toBeCloseTo(.22); expect(seat.foot.z).toBeCloseTo(0); expect(approach.x).toBeCloseTo(.7); expect(approach.z).toBeCloseTo(0);
  // walk-art entrance benches: board centre, back on -Z.
  const [e] = entranceBenchPoints([[5, 7]]); expect(e.seat!.foot).toEqual([5, 7.3]); registry.add('e', e.seat!); expect(seatApproach(registry.get('e')!).z).toBeCloseTo(7.78);
  // Free seats do not wait for the authored benches' models, and never spawn a bench of their own.
  registry.enabled = false; expect(registry.claim('s', 'player')).toBe(true); expect(registry.add('s2', p.seat!)).toBe(true); registry.remove('s'); expect(registry.get('s')).toBeUndefined(); expect(registry.available('s', 'npc')).toBe(false); expect(registry.available('s2', 'npc')).toBe(true);
  const authored = new SeatRegistry({ a: { ...p.seat!, prop: { kind: 'bench', offset: [0, 0, 0], yaw: Math.PI } } }, (_x, _z, y) => y, () => 0);
  authored.enabled = false; expect(authored.claim('a', 'player')).toBe(false); expect(authored.add('a', p.seat!)).toBe(false); expect(Object.keys(authored.specs)).toEqual(['a']);
});

const building = JSON.parse(fs.readFileSync('public/data/walkthrough/SC.json', 'utf8')) as WalkBuilding;
const structure = JSON.parse(fs.readFileSync('public/data/walkthrough/campus-structure.json', 'utf8')) as CampusStructure;
const access = JSON.parse(fs.readFileSync('public/data/walkthrough/access-plan.json', 'utf8'));
const scale = structure.placements.SC.scale, frame = buildingFrame(structure, 'SC');
const floorY = (level: number) => (level - 1) * 3.6;
const sources = building.floors.flatMap(f => { f.access = access.floors[f.id]; return effectiveRooms(f, structure).map(r => ({ layout: planScienceInterior(r, f, scale), floorY: floorY(f.level) })); });
const room = (code: string) => sources.filter(s => s.layout.code === code);
const local = (x: number, y: number, z: number) => new T.Vector3(x / scale, y, z / scale).applyMatrix4(frame);

it('SC rooms: seats and computers come from the room layout, and every chair faces its desk', () => {
  const pc = room('SC2004'), points = interiorPoints(pc, frame, scale), layout = pc[0].layout, y = pc[0].floorY;
  const desks = layout.items.filter(i => i.kind === 'computer'), chairs = layout.items.filter(i => i.kind === 'chair');
  expect(layout.seats).toBe(12); expect(points.filter(p => p.kind === 'computer').length).toBe(chairs.length); expect(chairs.length).toBe(desks.length);
  expect(points.every(p => p.kind === 'computer' && p.label === '用電腦・查選課' && p.entry.id === 'pc:SC2004' && p.screen!.pages.length === 2)).toBe(true);
  const registry = new SeatRegistry({}, () => undefined, () => 0);
  for (const p of points) {
    const chair = chairs.find(c => c.id === p.id)!, centre = local(chair.x, y, chair.z), desk = desks.map(d => local(d.x, y, d.z)).sort((a, b) => a.distanceTo(centre) - b.distanceTo(centre))[0];
    registry.add(p.id, p.seat!); const seat = registry.get(p.id)!; // explicit y: no support lookup on another storey
    expect(seat.foot.y).toBeCloseTo(y, 6); expect(seat.foot.distanceTo(centre)).toBeCloseTo(.22, 3);
    expect(seat.foot.distanceTo(desk)).toBeLessThan(centre.distanceTo(desk)); expect(seatApproach(seat).distanceTo(desk)).toBeLessThan(seat.foot.distanceTo(desk));
    expect(p.position).toEqual([seat.foot.x, seat.foot.y, seat.foot.z]);
  }
  const lib = room('SC4009'), libPoints = interiorPoints(lib, frame, scale), items = lib[0].layout.items;
  expect(libPoints.filter(p => p.label === '借書・書架').length).toBe(items.filter(i => i.kind === 'bookcase').length);
  expect(libPoints.filter(p => p.label === '坐下・閱覽座').length).toBe(items.filter(i => i.kind === 'chair').length);
  expect(libPoints.filter(p => p.label === '坐下・閱覽座').every(p => p.seated?.label === '看書' && p.seated.entry.id === 'book:read-SC4009')).toBe(true);
  const query = libPoints.filter(p => p.kind === 'computer'); expect(query.length).toBe(1); expect(query[0].seat).toBeUndefined(); expect(query[0].screen!.title).toBe('館藏查詢');
  // Tiered halls: one seat per lecture seat, raised with its platform row.
  for (const code of ['SC1005', 'SC1001', 'SC2001', 'SC3001']) {
    const hall = room(code), seats = interiorPoints(hall, frame, scale).filter(p => p.label === '坐下・階梯座'), source = hall[0].layout.items.filter(i => i.kind === 'lecture-seat');
    expect(seats.length, code).toBe(hall[0].layout.seats); expect(seats.length).toBeGreaterThan(20);
    expect(Math.max(...seats.map(p => p.seat!.y!)) - hall[0].floorY).toBeCloseTo(Math.max(...source.map(i => i.y)), 6);
  }
  // The plush cat keeps its cushion; the other sofa places can be sat on.
  const lounge = room('SC2002-4'), sofa = interiorPoints(lounge, frame, scale).filter(p => p.label === '坐下・沙發');
  expect(sofa.length).toBe(3); expect(new Set(sofa.map(p => p.id)).size).toBe(3);
  const all = interiorPoints(sources, frame, scale); expect(new Set(all.map(p => p.id)).size).toBe(all.length);
  expect(all.every(p => p.position.length === 3 && p.position.every(Number.isFinite) && (!p.seat || Number.isFinite(p.seat.yaw)))).toBe(true);
});

it('all four kinds appear at their places, with an animation cue, a sentence and a 生活圖鑑 entry', () => {
  const h = harness(), info = JSON.parse(fs.readFileSync('public/data/campus-info.json', 'utf8')), zones = JSON.parse(fs.readFileSync('public/data/story-zones.json', 'utf8'));
  const interiors = interiorPoints(sources, frame, scale), shop = interiors.some(p => p.entry.id === 'order:sc-shop');
  h.amenities.register('story-seats', storySeatPoints(zones.seats)); for (const [id, spec] of Object.entries(zones.seats as Record<string, SeatSpec>)) h.registry.specs[id] = spec;
  h.amenities.register('entrance-benches', entranceBenchPoints([[40, 40]]));
  h.amenities.register('props', propPoints([{ kind: 'bench', x: 60, z: 60, ry: 0 }, { kind: 'vending', x: 70, z: 60, ry: 0 }, { kind: 'coffee_cart', x: 80, z: 60, ry: 0 }, { kind: 'return_box', x: 90, z: 60, ry: 0 }, { kind: 'lamp', x: 95, z: 60, ry: 0 }]));
  h.amenities.register('sc-interiors', interiors);
  h.amenities.register('dining', diningPoints(info.buildings, shop ? ['campus-poi-sc-coop'] : []));
  h.amenities.register('library', libraryDeskPoints(zones.zones['library-door']));
  const counts = h.amenities.counts(); console.info('v17 amenity points', JSON.stringify(counts), 'story seats', Object.keys(zones.seats).length, 'SC interior points', interiors.length, 'shop', shop, 'by label', JSON.stringify(interiors.reduce<Record<string, number>>((n, p) => { n[p.label] = (n[p.label] ?? 0) + 1; return n; }, {})));
  expect(counts.sit).toBeGreaterThan(300); expect(counts.computer).toBeGreaterThanOrEqual(13); expect(counts.book).toBeGreaterThanOrEqual(8); expect(counts.order).toBeGreaterThanOrEqual(6);
  const at = (p: readonly number[], dx = 0) => { if (p.length > 2) h.foot.set(p[0] + dx, p[1], p[2]); else h.foot.set(p[0] + dx, 0, p[1]); };
  const labels = () => h.rows().map(r => r.label);
  // 坐下: story seat, entrance bench, placed bench, classroom chair.
  at((zones.seats['arcade-player'] as SeatSpec).foot, .3); expect(labels()).toEqual(['坐下・長椅']); expect(h.rows()[0].priority).toBeLessThan(50);
  at([40, 40.3], .5); expect(labels()).toEqual(['坐下・長椅']); at([60, 60.22], -.6); expect(labels()).toEqual(['坐下・長椅']);
  // 用電腦 seated in SC2004: the screen opens once seated, pages turn, standing closes it.
  const pc = interiors.find(p => p.entry.id === 'pc:SC2004')!; at(pc.position, .4); expect(labels()).toEqual(['用電腦・查選課']);
  h.press('用電腦・查選課'); expect(h.screens.at(-1)).toBeUndefined(); h.frame(); expect(h.pose.sitting).toBe(true);
  expect(h.screens.at(-1)).toMatchObject({ title: '選課系統', page: '查選課', index: 0, count: 2, seated: true }); expect(h.said.at(-1)).toContain('生活圖鑑＋１：電腦教室・查選課');
  expect(labels()).toEqual(['看下一頁', '站起來']); h.press('看下一頁'); expect(h.screens.at(-1)).toMatchObject({ page: '看課表', index: 1 });
  h.frame(true); expect(h.pose.sitting).toBe(false); expect(h.screens.at(-1)).toBeUndefined();
  // 借書 at a shelf, then 看書 at a reading seat reads the borrowed title; the standing 查館藏 computer closes when the player walks off.
  const shelf = interiors.find(p => p.entry.id === 'book:borrow-SC4009')!; at(shelf.position, .6); expect(labels()).toContain('借書・書架');
  h.press('借書・書架'); expect(h.said.at(-1)).toBe('從書架借到《微積分》。（示意）　生活圖鑑＋１：在數學圖書室借書'); expect(h.gestures.at(-1)).toBe('bow');
  const reading = interiors.find(p => p.entry.id === 'sit:reading')!; at(reading.position, .3); h.press('坐下・閱覽座'); h.frame();
  expect(labels()).toEqual(['看書', '站起來']); h.press('看書'); expect(h.said.at(-1)).toBe('翻開《微積分》，安靜讀一會兒。（示意）　生活圖鑑＋１：在數學圖書室看書'); h.press('站起來'); h.frame();
  const query = interiors.find(p => p.entry.id === 'pc:SC4009')!; at(query.position, .8); h.press('用電腦・查館藏');
  expect(h.screens.at(-1)).toMatchObject({ title: '館藏查詢', seated: false }); expect(h.pose.requested).toBe(false);
  at(query.position, 9); h.rows(); expect(h.screens.at(-1)).toBeUndefined();
  // 借還書 at the library entrance: the borrowed title goes back first, then the desk lends one; the return box takes it.
  at(zones.zones['library-door'].p, 1); h.press('借還書・櫃台'); expect(h.said.at(-1)).toBe('在櫃台還了《微積分》。（示意）　生活圖鑑＋１：圖資大樓借還書櫃台');
  h.press('借還書・櫃台'); expect(h.said.at(-1)).toBe('在櫃台借到一本小說。（示意）');
  at([90, 60], 1); h.press('還書・還書箱'); expect(h.said.at(-1)).toContain('把一本小說投進還書箱。（示意）'); h.press('還書・還書箱'); expect(h.said.at(-1)).toBe('手上沒有要還的書，先去借一本吧。');
  // 點餐: every campus dining POI at its approach, the coffee cart and the vending machine; no prices anywhere.
  for (const id of Object.keys(DINING_MENU)) {
    if (shop && id === 'campus-poi-sc-coop') continue;
    const card = info.buildings[id]; at(card.poi.approach, 1); const row = h.rows().find(r => r.actionId === 'order'); expect(row, id).toBeDefined(); row!.run();
    expect(h.said.at(-1)).toContain(`在${card.name}點了${DINING_MENU[id].items[0]}。（示意）`); expect(h.amenities.log.has(`order:${id}`)).toBe(true);
    for (const item of DINING_MENU[id].items) expect([card.summary, ...card.facts].join(''), `${id} ${item}`).toContain(item);
  }
  at([80, 60], 1.8); h.press('買咖啡・咖啡車'); at([70, 60], 1.3); h.press('買飲料・販賣機'); expect(h.gestures.at(-1)).toBe('thumbsUp');
  if (shop) { const till = interiors.find(p => p.entry.id === 'order:sc-shop')!; at(till.position, 1.2); h.press('結帳・翠理商行'); expect(h.said.at(-1)).toContain('（示意）'); }
  expect(h.said.every(s => !/[0-9０-９]\s*元|NT\$|\$/.test(s))).toBe(true); expect(h.said.filter(s => /買|點了|借|還了|打開|翻開/.test(s)).every(s => s.includes('示意') || s.includes('先去借'))).toBe(true);
  // 圖鑑 page: every kind listed, done rows marked, the rest greyed; only the new key was written.
  const html = lifePanelHtml(h.amenities), groups = h.amenities.catalog();
  expect(groups.map(g => g.title)).toEqual(['坐下', '借書／看書', '用電腦', '點餐／買東西']); expect(groups.every(g => g.entries.length > 0)).toBe(true);
  expect(html).toContain('<li class="got"><strong>電腦教室・查選課</strong>'); expect(html).toContain('<li class=""><strong>階梯教室的座位</strong><small>還沒試過</small>');
  expect(Object.keys(JSON.parse(h.storage.data.get(LIFE_KEY)!).done).sort()).toEqual(groups.flatMap(g => g.entries.filter(e => e.at !== undefined).map(e => e.id)).sort());
  for (const call of h.storage.setItem.mock.calls) expect(call[0]).toBe(LIFE_KEY);
});

// ---- W3 review fixes --------------------------------------------------------------------------------------
it('生活圖鑑 in two tabs: writes merge, a clear in one tab is not undone by the other, storage events keep both current', () => {
  const storage = memory(), clock = { t: 100 }, a = new LifeLog(storage, () => clock.t), b = new LifeLog(storage, () => clock.t);
  // Both tabs opened on an empty save: A borrows, B orders. Neither write may drop the other.
  expect(a.mark('book:borrow-SC4009')).toBe(true); clock.t = 200; expect(b.mark('order:coffee-cart')).toBe(true);
  expect(JSON.parse(storage.data.get(LIFE_KEY)!)).toEqual({ done: { 'book:borrow-SC4009': 100, 'order:coffee-cart': 200 } });
  expect(new LifeLog(storage).snapshot()).toEqual({ done: { 'book:borrow-SC4009': 100, 'order:coffee-cart': 200 } });
  // The first time stays the earlier one: B never saw A's entry, yet doing the same later is not a new entry.
  clock.t = 300; expect(b.mark('book:borrow-SC4009')).toBe(false); expect(b.at('book:borrow-SC4009')).toBe(100);
  // A clears everything; B still holds the old entries in memory and then unlocks a new one. The old ones stay gone.
  a.clear(); expect(storage.data.has(LIFE_KEY)).toBe(false);
  clock.t = 400; expect(b.mark('sit:bench')).toBe(true);
  expect(JSON.parse(storage.data.get(LIFE_KEY)!)).toEqual({ done: { 'sit:bench': 400 } });
  expect(b.snapshot()).toEqual({ done: { 'sit:bench': 400 } }); expect(b.has('order:coffee-cart')).toBe(false);
  // Interleaved: unlock, clear, unlock, from alternating tabs.
  clock.t = 500; a.mark('pc:SC2004'); b.clear(); clock.t = 600; a.mark('sit:chair'); clock.t = 700; b.mark('sit:sofa');
  expect(JSON.parse(storage.data.get(LIFE_KEY)!)).toEqual({ done: { 'sit:chair': 600, 'sit:sofa': 700 } });
  // storage events: the other tab's copy follows without a write of its own, and reports the change once.
  const listeners: ((e: { key: string | null }) => void)[] = [], target = { addEventListener: (_: 'storage', l: (e: { key: string | null }) => void) => { listeners.push(l); }, removeEventListener: (_: 'storage', l: (e: { key: string | null }) => void) => { listeners.splice(listeners.indexOf(l), 1); } };
  const changed = vi.fn(), stop = a.listen(target, changed);
  clock.t = 800; b.mark('sit:lecture'); expect(a.has('sit:lecture')).toBe(false);
  listeners[0]({ key: 'nsysu-campus-v4' }); expect(a.has('sit:lecture')).toBe(false); expect(changed).not.toHaveBeenCalled(); // another key
  listeners[0]({ key: LIFE_KEY }); expect(a.has('sit:lecture')).toBe(true); expect(changed).toHaveBeenCalledTimes(1);
  listeners[0]({ key: LIFE_KEY }); expect(changed).toHaveBeenCalledTimes(1); // nothing new
  b.clear(); listeners[0]({ key: LIFE_KEY }); expect(a.count).toBe(0); expect(changed).toHaveBeenCalledTimes(2);
  stop(); expect(listeners).toHaveLength(0);
  // A write that failed stays in this tab for the session and goes out with the next successful write.
  let full = true; const flaky = memory(), raw = flaky.setItem.getMockImplementation()!;
  flaky.setItem.mockImplementation((k: string, v: string) => { if (full) throw new Error('quota'); raw(k, v); });
  const c = new LifeLog(flaky, () => 5); expect(c.mark('x')).toBe(true); expect(flaky.data.has(LIFE_KEY)).toBe(false);
  expect(c.mark('x')).toBe(false); expect(c.has('x')).toBe(true); full = false; expect(c.mark('y')).toBe(true);
  expect(JSON.parse(flaky.data.get(LIFE_KEY)!)).toEqual({ done: { x: 5, y: 5 } });
  for (const call of [...storage.getItem.mock.calls, ...storage.setItem.mock.calls, ...storage.removeItem.mock.calls]) expect(call[0]).toBe(LIFE_KEY);
});

it('a point in a room is not offered through the wall: the SC4009 shelf from SC-4F-region-004', () => {
  const h = harness(), lib = room('SC4009'), y = lib[0].floorY, points = interiorPoints(lib, frame, scale);
  h.amenities.register('sc-interiors', points);
  // The shelf of the review (world XZ about [2.014, 113.673]) and the spot 1.05 m away in the next room.
  const shelves = points.filter(p => p.label === '借書・書架'), shelf = shelves.map(p => ({ p, d: Math.hypot(p.position[0] - 2.014, (p.position[2] as number) - 113.673) })).sort((a, b) => a.d - b.d)[0];
  expect(shelf.d).toBeLessThan(.05); expect(shelf.p.room!.length).toBeGreaterThanOrEqual(4);
  const inside = (x: number, z: number, poly: readonly (readonly [number, number])[]) => { let hit = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [ax, az] = poly[i], [bx, bz] = poly[j]; if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) hit = !hit; } return hit; };
  const next = sources.find(s => s.layout.roomId === 'SC-4F-region-004')!, nextRoom = next.layout.polygon.map(([x, z]): [number, number] => { const p = local(x, 0, z); return [p.x, p.z]; });
  expect(inside(2.012, 114.726, nextRoom)).toBe(true); expect(inside(2.012, 114.726, shelf.p.room!)).toBe(false);
  expect(Math.hypot(2.012 - shelf.p.position[0], 114.726 - (shelf.p.position[2] as number))).toBeLessThan(1.5); // in reach by distance alone
  h.foot.set(2.012, y, 114.726); expect(h.rows().map(r => r.label)).not.toContain('借書・書架'); expect(h.rows()).toEqual([]);
  // The same distance on the library side of the wall does offer it.
  const [sx, , sz] = shelf.p.position as [number, number, number]; let offered = 0, refused = 0;
  for (let k = 0; k < 24; k++) {
    const x = sx + Math.cos(k * Math.PI / 12) * 1.053, z = sz + Math.sin(k * Math.PI / 12) * 1.053, own = inside(x, z, shelf.p.room!);
    h.foot.set(x, y, z); const listed = h.rows().some(r => r.label === '借書・書架');
    if (own) { expect(listed, `inside ${k}`).toBe(true); offered++; } else if (!listed) refused++;
  }
  expect(offered).toBeGreaterThan(0); expect(refused).toBeGreaterThan(0);
  // Seats follow the same rule, and every SC point carries its room.
  const all = interiorPoints(sources, frame, scale); expect(all.every(p => p.room && p.room.length >= 3)).toBe(true);
  for (const p of all) { const [x, , z] = p.position as [number, number, number]; expect(inside(x, z, p.room!) , p.id).toBe(true); }
});

it('a large reach is found from any cell it touches, and leaves no trace when its group is removed', () => {
  const h = harness(), entry = { id: 'order:w4-big', kind: 'order', title: '大廳' } as const;
  const big: AmenityPoint = { id: 'hall', kind: 'order', label: '點餐・大廳', position: [16.1, 0, 0], radius: 12, entry };
  expect(h.amenities.register('big', [big])).toBe(1);
  h.foot.set(7.9, 0, 0); expect(h.rows().map(r => r.label)).toEqual(['點餐・大廳']); // 8.2 m away, two 8 m cells apart
  h.foot.set(16.1, 0, 11.9); expect(h.rows()).toHaveLength(1); h.foot.set(16.1, 0, -11.9); expect(h.rows()).toHaveLength(1); h.foot.set(27.9, 0, 0); expect(h.rows()).toHaveLength(1);
  h.foot.set(4, 0, 0); expect(h.rows()).toEqual([]); h.foot.set(16.1, 0, 12.2); expect(h.rows()).toEqual([]);
  h.amenities.unregister('big'); for (const x of [7.9, 16.1, 27.9]) { h.foot.set(x, 0, 0); expect(h.rows()).toEqual([]); }
  // A reach beyond the supported maximum is refused instead of being silently cut short.
  expect(h.amenities.register('too-big', [{ ...big, radius: 65 }, { ...big, id: 'ok', radius: 64 }, { ...big, id: 'zero', radius: 0 }])).toBe(1);
  h.foot.set(16.1 + 63, 0, 0); expect(h.rows()).toHaveLength(1);
});

it('on a bike nothing is offered, and a row shown before mounting does nothing', () => {
  let riding = false; const said: string[] = [], gestures: string[] = [], log = new LifeLog(memory());
  const amenities = new Amenities({ say: t => said.push(t), seats: () => undefined, ground: () => 0, pose: () => {}, poseTarget: () => undefined, riding: () => riding, gesture: id => gestures.push(id) }, log);
  amenities.register('props', propPoints([{ kind: 'coffee_cart', x: 0, z: 0, ry: 0 }, { kind: 'return_box', x: 1, z: 0, ry: 0 }]));
  const foot = new T.Vector3(.5, 0, .5), row = amenities.candidates(foot).find(r => r.label === '買咖啡・咖啡車')!;
  expect(amenities.candidates(foot).map(r => r.label).sort()).toEqual(['買咖啡・咖啡車', '還書・還書箱'].sort());
  riding = true; expect(amenities.candidates(foot)).toEqual([]);
  row.run(); expect(said).toEqual(['先下車，再過來。']); expect(gestures).toEqual([]); expect(log.count).toBe(0);
  riding = false; row.run(); expect(gestures).toEqual(['thumbsUp']); expect(log.has('order:coffee-cart')).toBe(true);
});

it('placed parasol tables and loungers are seats; the other buildings\' desk chairs are seats of their room', () => {
  // A parasol table at the origin turned a quarter: four stools 0.9 m out, each sitter looks at the table.
  const table = propPoints([{ kind: 'parasol_table', x: 10, z: 20, ry: Math.PI / 2 }]);
  expect(table.map(p => p.label)).toEqual(['坐下・陽傘桌', '坐下・陽傘桌', '坐下・陽傘桌', '坐下・陽傘桌']); expect(new Set(table.map(p => p.id)).size).toBe(4);
  for (const p of table) {
    const s = p.seat!, look = new T.Vector3(-Math.sin(s.yaw), 0, -Math.cos(s.yaw)), toTable = new T.Vector3(10 - s.foot[0], 0, 20 - s.foot[1]);
    expect(toTable.length()).toBeCloseTo(.9 - .22, 5); expect(look.dot(toTable.normalize())).toBeCloseTo(1, 5);
    expect(s.surfaceHeight).toBeCloseTo(.46); expect(s.y).toBeUndefined(); expect(p.entry).toBe(LIFE_ENTRIES.parasol);
  }
  // The stools are where the prop's own collision boxes are (props.ts propObstacles: ±0.9 on both axes).
  expect(table.map(p => [Math.round((p.seat!.foot[0] - 10) * 100) / 100, Math.round((p.seat!.foot[1] - 20) * 100) / 100]).sort()).toEqual([[-.68, 0], [0, -.68], [0, .68], [.68, 0]].sort());
  // Loungers: one seat on the outer edge of each board, looking away from the pole; a scaled prop scales the seat.
  const set = propPoints([{ kind: 'umbrella_set', x: 0, z: 0, ry: 0, s: 2 }]);
  expect(set.map(p => p.label)).toEqual(['坐下・躺椅', '坐下・躺椅']);
  expect(set.map(p => p.seat!.foot[0])).toEqual([-(1.02 * 2 + .22), 1.02 * 2 + .22]); expect(set.every(p => Math.abs(p.seat!.foot[1] + .4) < 1e-9 && p.seat!.surfaceHeight === .68 && p.entry === LIFE_ENTRIES.lounger)).toBe(true);
  expect(-Math.sin(set[0].seat!.yaw)).toBeCloseTo(-1); expect(-Math.sin(set[1].seat!.yaw)).toBeCloseTo(1);
  // Only props whose model loaded are passed in (addProps group.userData.spots), so nothing else becomes a seat.
  expect(propPoints([{ kind: 'lamp', x: 0, z: 0, ry: 0 }, { kind: 'tetrapod', x: 0, z: 0, ry: 0 }])).toEqual([]);
  const h = harness(); h.amenities.register('props', [...table, ...set]);
  h.foot.set(table[0].seat!.foot[0] + .5, 0, table[0].seat!.foot[1] + .5); h.press('坐下・陽傘桌'); h.frame(); expect(h.pose.sitting).toBe(true); expect(h.said.at(-1)).toContain('生活圖鑑＋１：陽傘桌的座位');
});

it('the computer card yields to photo mode and to an encounter card or activity invite in the same slot', () => {
  const css = fs.readFileSync('src/walkthrough.css', 'utf8'), runtime = fs.readFileSync('src/walk/runtime.ts', 'utf8');
  expect(css).toContain('.walkthrough.is-photo .amenity-screen,.encounter-card:not([hidden]):not(.amenity-screen)~.amenity-screen{display:none!important}');
  // The sibling rule needs the computer card after both other cards in the host.
  const screen = runtime.indexOf('createAmenityScreen(host)');
  expect(screen).toBeGreaterThan(runtime.indexOf("encounterPanel.className = 'encounter-card'")); expect(screen).toBeGreaterThan(runtime.indexOf("eventInvite.className='encounter-card campus-event-invite'"));
  expect(runtime.indexOf("encounterPanel.className = 'encounter-card'")).toBeGreaterThan(0); expect(runtime.indexOf("eventInvite.className='encounter-card campus-event-invite'")).toBeGreaterThan(0);
  // Teammates see a seated player on the seat; other tabs' 生活圖鑑 changes are followed; a bike blocks the points.
  expect(runtime).toContain('seat: eventPose.sitting ? playerSeat?.foot : undefined');
  expect(runtime).toContain('stopLifeSync=amenities.log.listen(window');
  expect(runtime).toContain('riding:()=>bike.riding');
});
