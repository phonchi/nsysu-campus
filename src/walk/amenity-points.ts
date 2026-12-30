/** Where the v17 生活互動 points come from. Every builder reads positions that the scene already uses
 * (placed props, built benches, the SC room layouts, campus-info POIs); none of them writes coordinates of its own. */
import { Matrix4, Vector3 } from 'three';
import { benchSeatSpec, type SeatSpec } from '../world/seats';
import type { InteriorItem, InteriorLayout } from '../world/science-interiors';
import type { AmenityPoint, AmenityScreen, LifeEntry } from './amenities';

export const LIFE_ENTRIES = {
  bench: { id: 'sit:bench', kind: 'sit', title: '校園長椅' },
  entranceBench: { id: 'sit:entrance-bench', kind: 'sit', title: '館舍門口的長椅' },
  chair: { id: 'sit:chair', kind: 'sit', title: '教室與研究室的椅子' },
  lecture: { id: 'sit:lecture', kind: 'sit', title: '階梯教室的座位' },
  sofa: { id: 'sit:sofa', kind: 'sit', title: '沙發' },
  parasol: { id: 'sit:parasol', kind: 'sit', title: '陽傘桌的座位' },
  lounger: { id: 'sit:lounger', kind: 'sit', title: '沙灘的躺椅' },
  reading: { id: 'sit:reading', kind: 'sit', title: '數學圖書室的閱覽座' },
  read: { id: 'book:read-SC4009', kind: 'book', title: '在數學圖書室看書' },
  borrow: { id: 'book:borrow-SC4009', kind: 'book', title: '在數學圖書室借書' },
  libraryDesk: { id: 'book:library-desk', kind: 'book', title: '圖資大樓借還書櫃台' },
  returnBox: { id: 'book:return-box', kind: 'book', title: '圖資大樓前的還書箱' },
  courses: { id: 'pc:SC2004', kind: 'computer', title: '電腦教室・查選課' },
  catalogue: { id: 'pc:SC4009', kind: 'computer', title: '數學圖書室・查館藏' },
  shopTill: { id: 'order:sc-shop', kind: 'order', title: '翠理商行・結帳' },
  shopFridge: { id: 'order:sc-shop-drink', kind: 'order', title: '翠理商行・拿飲料' },
  coffeeCart: { id: 'order:coffee-cart', kind: 'order', title: '長廊咖啡車' },
  vending: { id: 'order:vending', kind: 'order', title: '販賣機' },
} as const satisfies Record<string, LifeEntry>;

const BOOKS = ['《微積分》', '《線性代數》', '《高等微積分》', '《機率論》', '《代數學》', '《微分方程》', '《離散數學》', '《數論》'];
export const COURSE_SCREEN: AmenityScreen = { title: '選課系統', pages: [
  { title: '查選課', lines: ['畫面為示意，沒有連到校務系統。', '選課與加退選的時間，請看教務處公告。', '排課時留意教室在哪一棟、哪一層。'] },
  { title: '看課表', lines: ['週一到週五，一格是一節課。', '把教室代碼記下來，例如 SC2004。', '代碼開頭是館舍，接著是樓層。'] },
] };
export const CATALOGUE_SCREEN: AmenityScreen = { title: '館藏查詢', pages: [
  { title: '查館藏', lines: ['畫面為示意，沒有連到圖書館系統。', '輸入書名或作者，查到索書號。', '照索書號到書架上找書。'] },
  { title: '借閱說明', lines: ['借還書的規定，請看圖書館公告。', '這間圖書室的書架可以借書（示意）。'] },
] };

interface Spot { kind: string; x: number; z: number; ry: number; s?: number }
/** Props that were really placed (`addProps` group.userData.spots): benches, vending machines, the coffee cart, the return box. */
export function propPoints(spots: readonly Spot[]): AmenityPoint[] {
  const out: AmenityPoint[] = [];
  spots.forEach((s, i) => {
    const scale = s.s ?? 1, id = `${s.kind}:${i}`, position: [number, number] = [s.x, s.z];
    if (s.kind === 'bench') { const seat = benchSeatSpec(s.x, s.z, s.ry, { depth: .22 * scale, surfaceHeight: .475 * scale }); out.push({ id, kind: 'sit', label: '坐下・長椅', position: seat.foot, seat, entry: LIFE_ENTRIES.bench }); }
    else if (s.kind === 'parasol_table') {
      // Four stools around the table (models/props/parasol_table.glb: 0.9 m out, top 0.46 m), each facing the table.
      [[-.9, 0], [.9, 0], [0, -.9], [0, .9]].forEach(([lx, lz], k) => out.push(propSeat(s, `${id}:${k}`, lx, lz, -lx / .9, -lz / .9, .46, '坐下・陽傘桌', LIFE_ENTRIES.parasol, FORWARD.stool)));
    } else if (s.kind === 'umbrella_set') {
      // Two loungers beside the pole (boards 0.6 m wide at x ±0.9, top 0.34 m): sit on the outer edge, feet on the sand.
      [-1, 1].forEach((side, k) => out.push(propSeat(s, `${id}:${k}`, side * 1.02, -.2, side, 0, .34, '坐下・躺椅', LIFE_ENTRIES.lounger, FORWARD.lounger)));
    }
    else if (s.kind === 'vending') out.push({ id, kind: 'order', label: '買飲料・販賣機', position, radius: 1.9, entry: LIFE_ENTRIES.vending, items: ['一瓶飲料'], text: '投幣買了{item}。（示意）' });
    else if (s.kind === 'coffee_cart') out.push({ id, kind: 'order', label: '買咖啡・咖啡車', position, radius: 2.5, entry: LIFE_ENTRIES.coffeeCart, items: ['一杯咖啡'], text: '在咖啡車買了{item}。（示意）' });
    else if (s.kind === 'return_box') out.push({ id, kind: 'book', label: '還書・還書箱', position, radius: 1.7, entry: LIFE_ENTRIES.returnBox, returnText: '把{item}投進還書箱。（示意）' });
  });
  return out;
}
/** Drawn offsets of the seated body (SeatSpec.forward), chosen with tests/seat-clipping.test.ts for both bodies. */
const FORWARD = { chair: .1, bench: .1, entrance: .1, sofa: .2, stool: .12, lounger: 0 } as const;
/** A seat that is part of a placed prop. (lx, lz) are the hips in the prop's frame, (fx, fz) the way the sitter looks;
 * the prop is turned by `ry` about Y and scaled by `s`, exactly as `addProps` places its model. */
function propSeat(s: Spot, id: string, lx: number, lz: number, fx: number, fz: number, top: number, label: string, entry: LifeEntry, forward: number): AmenityPoint {
  const scale = s.s ?? 1, c = Math.cos(s.ry), n = Math.sin(s.ry), turn = (x: number, z: number): [number, number] => [x * c + z * n, -x * n + z * c];
  const [hx, hz] = turn(lx * scale, lz * scale), [wx, wz] = turn(fx, fz);
  const seat: SeatSpec = { foot: [s.x + hx + wx * .22, s.z + hz + wz * .22], yaw: Math.atan2(-wx, -wz), pose: 'chair', surfaceHeight: top * scale, approachRadius: 1.3, forward };
  return { id, kind: 'sit', label, position: seat.foot, seat, entry };
}
/** Entrance benches of walk-art (`art.userData.benchSpots`): board centre, open side on +Z, board top .51 m. */
export function entranceBenchPoints(spots: readonly (readonly [number, number])[]): AmenityPoint[] {
  return spots.map(([x, z], i) => { const seat: SeatSpec = { ...benchSeatSpec(x, z, 0, { depth: .3, surfaceHeight: .51 }), forward: FORWARD.entrance }; return { id: `bench:${i}`, kind: 'sit', label: '坐下・長椅', position: seat.foot, seat, entry: LIFE_ENTRIES.entranceBench }; });
}
/** The authored seats that are already in the registry. NPCs keep their claim: an occupied seat is not offered. */
export function storySeatPoints(specs: Readonly<Record<string, SeatSpec>>): AmenityPoint[] {
  return Object.entries(specs).map(([id, spec]) => ({ id, kind: 'sit', label: '坐下・長椅', position: spec.foot, radius: spec.approachRadius, seatId: id, entry: LIFE_ENTRIES.bench }));
}

export interface InteriorSource { layout: InteriorLayout; floorY: number }
/** Seats, computers, shelves and shop counters of the SC rooms, from the same layout that renders and collides.
 * `frame` and `scale` are the building's (WalkWorld.frames／scales). */
export function interiorPoints(sources: readonly InteriorSource[], frame: Matrix4, scale: number): AmenityPoint[] {
  const out: AmenityPoint[] = [];
  for (const { layout, floorY } of sources) {
    const world = (x: number, y: number, z: number) => new Vector3(x / scale, floorY + y, z / scale).applyMatrix4(frame);
    /** The room outline in world XZ: a point is used from inside its own room, not through a wall. */
    const room = layout.polygon.map(([x, z]): [number, number] => { const p = world(x, 0, z); return [p.x, p.z]; }), first = out.length;
    /** Seat whose sitter's hips are at local (lx, lz) of the item; the sitter looks along the item's local -Z. */
    const seatOf = (item: InteriorItem, lx: number, lz: number, surfaceHeight: number, approachRadius: number, forward: number = FORWARD.chair): SeatSpec => {
      const a = item.turn * Math.PI / 2, c = Math.cos(a), s = Math.sin(a), fz = lz - .22; // feet are .22 m in front of the hips
      const foot = world(item.x + lx * c + fz * s, item.y, item.z - lx * s + fz * c), back = new Vector3(s, 0, c).transformDirection(frame);
      return { foot: [foot.x, foot.z], y: foot.y, yaw: Math.atan2(back.x, back.z), pose: 'chair', surfaceHeight, approachRadius, forward };
    };
    const sit = (item: InteriorItem, seat: SeatSpec, label: string, entry: LifeEntry, extra: Partial<AmenityPoint> = {}, suffix = '') =>
      out.push({ id: item.id + suffix, kind: 'sit', label, position: [seat.foot[0], seat.y!, seat.foot[1]], seat, entry, ...extra });
    const cats = layout.items.filter(i => i.kind === 'plush-cat'), computers = layout.items.filter(i => i.kind === 'computer');
    for (const item of layout.items) {
      const at = world(item.x, item.y, item.z), position: [number, number, number] = [at.x, at.y, at.z];
      if (item.kind === 'chair') {
        const seat = seatOf(item, 0, 0, .5, 1.3), a = item.turn * Math.PI / 2;
        // The desk this chair faces: .75–.95 m along the chair's local -Z.
        const faces = (desk: InteriorItem) => Math.hypot(desk.x - (item.x - Math.sin(a) * .85), desk.z - (item.z - Math.cos(a) * .85)) < .45;
        if (layout.use === 'computer-classroom' && computers.some(faces)) sit(item, seat, '用電腦・查選課', LIFE_ENTRIES.courses, { kind: 'computer', screen: COURSE_SCREEN });
        else if (layout.use === 'math-library') sit(item, seat, '坐下・閱覽座', LIFE_ENTRIES.reading, { seated: { label: '看書', entry: LIFE_ENTRIES.read, items: BOOKS, text: '翻開{item}，安靜讀一會兒。（示意）' } });
        else sit(item, seat, '坐下・椅子', LIFE_ENTRIES.chair);
      } else if (item.kind === 'lecture-seat') sit(item, seatOf(item, 0, .12, .505, 3.2), '坐下・階梯座', LIFE_ENTRIES.lecture);
      else if (item.kind === 'sofa-back' || item.kind === 'sofa-wing' || item.kind === 'sofa') {
        // The lounge's long sofa: one place on each side of the coffee table. Its corners belong to the side sofas (no room for legs).
        const xs = item.kind === 'sofa-back' ? [-.64, .64] : item.kind === 'sofa' ? [-item.w / 4, item.w / 4] : [0];
        xs.forEach((lx, k) => {
          const a = item.turn * Math.PI / 2, x = item.x + lx * Math.cos(a), z = item.z - lx * Math.sin(a);
          if (cats.some(cat => Math.hypot(cat.x - x, cat.z - z) < .5)) return; // the plush cat keeps its cushion
          sit(item, seatOf(item, lx, -.055, .475, 1.6, FORWARD.sofa), '坐下・沙發', LIFE_ENTRIES.sofa, {}, `:${k}`);
        });
      } else if (layout.use === 'math-library' && item.kind === 'bookcase') out.push({ id: item.id, kind: 'book', label: '借書・書架', position, radius: 1.5, entry: LIFE_ENTRIES.borrow, items: BOOKS, text: '從書架借到{item}。（示意）' });
      else if (layout.use === 'math-library' && item.kind === 'computer') out.push({ id: item.id, kind: 'computer', label: '用電腦・查館藏', position, radius: 1.6, entry: LIFE_ENTRIES.catalogue, screen: CATALOGUE_SCREEN });
      else if (layout.use === 'campus-shop' && item.kind === 'counter') out.push({ id: item.id, kind: 'order', label: '結帳・翠理商行', position, radius: 1.9, entry: LIFE_ENTRIES.shopTill, items: ['便當', '麵包', '零食', '文具'], text: '在櫃台結帳，買了{item}。（示意）' });
      else if (layout.use === 'campus-shop' && item.kind === 'fridge') out.push({ id: item.id, kind: 'order', label: '拿飲料・冷藏櫃', position, radius: 1.5, entry: LIFE_ENTRIES.shopFridge, items: ['一瓶飲料'], text: '從冷藏櫃拿了{item}，記得去結帳。（示意）' });
    }
    for (let i = first; i < out.length; i++) out[i].room = room;
  }
  return out;
}

/** Desk chairs of the other buildings' rooms, exactly where walk-world built them (`floor.group.userData.chairs`):
 * seat board centre in building-local units, back on local +Z, board top 0.49 m above the floor. */
export interface RoomChair { id: string; x: number; z: number; polygon: readonly (readonly [number, number])[] }
export function roomChairPoints(chairs: readonly RoomChair[], floorY: number, frame: Matrix4): AmenityPoint[] {
  const back = new Vector3(0, 0, 1).transformDirection(frame), yaw = Math.atan2(back.x, back.z);
  return chairs.map(chair => {
    const hips = new Vector3(chair.x, floorY, chair.z).applyMatrix4(frame), foot: [number, number] = [hips.x - back.x * .22, hips.z - back.z * .22];
    const room = chair.polygon.map(([x, z]): [number, number] => { const p = new Vector3(x, 0, z).applyMatrix4(frame); return [p.x, p.z]; });
    return { id: chair.id, kind: 'sit', label: '坐下・椅子', position: [foot[0], floorY, foot[1]], entry: LIFE_ENTRIES.chair, room,
      seat: { foot, y: floorY, yaw, pose: 'chair', surfaceHeight: .49, approachRadius: 1.3, forward: FORWARD.chair } };
  });
}

/** Items a place itself publishes (campus-info summary／facts). No prices, and every sentence says 示意. */
export const DINING_MENU: Readonly<Record<string, { label: string; items: readonly string[] }>> = {
  'campus-poi-shanhai-lou': { label: '點餐・山海樓', items: ['自助餐', '便當', '蓋飯', '麵食', '鍋燒'] },
  'campus-poi-sc-coop': { label: '結帳・翠理商行', items: ['便當', '麵包', '飲料', '零食'] },
  'campus-poi-cuiheng-e-canteen': { label: '點餐・翠亨 E 餐', items: ['早餐', '自助餐', '麵食', '越南河粉'] },
  'campus-poi-wuling-milo': { label: '點餐・武嶺米羅', items: ['自助餐', '麵食', '鍋貼', '宵夜'] },
  'campus-poi-louisa-coffee': { label: '點餐・路易莎', items: ['咖啡', '茶飲', '三明治', '甜點'] },
};
interface DiningCard { name: string; poi?: { approach?: readonly number[] } }
/** One ordering point at the approach of each campus dining POI. `skip` leaves out places that have an interior of their own. */
export function diningPoints(buildings: Readonly<Record<string, DiningCard>>, skip: readonly string[] = []): AmenityPoint[] {
  const out: AmenityPoint[] = [];
  for (const [id, menu] of Object.entries(DINING_MENU)) {
    const card = buildings[id], at = card?.poi?.approach;
    if (!card || !at || at.length < 3 || !at.every(Number.isFinite) || skip.includes(id)) continue;
    out.push({ id, kind: 'order', label: menu.label, position: [at[0], at[1], at[2]], radius: 3, entry: { id: `order:${id}`, kind: 'order', title: card.name }, items: menu.items, text: `在${card.name}點了{item}。（示意）` });
  }
  return out;
}
/** 借還書櫃台 at the library entrance (story zone `library-door`). */
export function libraryDeskPoints(door?: { p: readonly [number, number] }): AmenityPoint[] {
  return door ? [{ id: 'desk', kind: 'book', label: '借還書・櫃台', position: [door.p[0], door.p[1]], radius: 4, entry: LIFE_ENTRIES.libraryDesk, items: ['一本小說', '一本攝影集', '一本科普書'], text: '在櫃台借到{item}。（示意）', returnText: '在櫃台還了{item}。（示意）' }] : [];
}
