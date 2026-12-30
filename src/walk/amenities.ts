/** v17 生活互動：坐下、借書／看書、用電腦、點餐；v19 加上步道與自然（觀察獼猴、讀解說牌）。
 * No DOM and no scene objects here: the runtime supplies ports, so the rules can be checked with fixtures.
 * Interaction points live in groups that can be registered and removed while the game runs (W4 interiors). */
import { Vector3 } from 'three';
import type { SeatSpec } from '../world/seats';

export type AmenityKind = 'sit' | 'book' | 'computer' | 'order' | 'nature';
export const AMENITY_KINDS: readonly { kind: AmenityKind; title: string }[] = [
  { kind: 'sit', title: '坐下' }, { kind: 'book', title: '借書／看書' }, { kind: 'computer', title: '用電腦' }, { kind: 'order', title: '點餐／買東西' }, { kind: 'nature', title: '步道與自然' },
];
/** Kinds whose 生活圖鑑 group is left out while it has no row (v19: the save and the four v17 groups stay as they were). */
const OPTIONAL_KINDS: readonly AmenityKind[] = ['nature'];
/** One row of the 生活圖鑑. `id` is what the save stores, so it must stay the same between sessions. */
export interface LifeEntry { id: string; kind: AmenityKind; title: string }
export interface AmenityLink { label: string; url: string }
/** `sourced`: the text is quoted from public sources (a trail sign), so the screen is not marked 示意 and lists every source as a link. */
export interface AmenityScreen { title: string; sourced?: boolean; pages: readonly { title: string; lines: readonly string[]; links?: readonly AmenityLink[] }[] }
export interface AmenityPoint {
  /** Unique inside its group. Never saved, so index-based ids are fine. */
  id: string;
  kind: AmenityKind;
  /** Row label in the interaction list, e.g. 「坐下・長椅」. */
  label: string;
  /** World metres: [x, z], or [x, y, z]. Without y the terrain height at (x, z) is used. */
  position: readonly [number, number] | readonly [number, number, number];
  /** Horizontal reach in metres (default 1.6; a seat uses its approachRadius). At most MAX_RADIUS. */
  radius?: number;
  /** Outline of the room the point is in, world [x, z]. The player must stand in it (or in its doorway). */
  room?: readonly (readonly [number, number])[];
  entry: LifeEntry;
  /** A new seat for this point (bench, chair, lecture seat). The point is then something to sit on. */
  seat?: SeatSpec;
  /** Or a seat that is already in the registry (the authored story seats). */
  seatId?: string;
  /** What the action can say, one per press in turn: book titles, menu items. `{item}` in `text` takes it. */
  items?: readonly string[];
  /** Sentence shown when the action is done. Defaults depend on the kind. */
  text?: string;
  /** 還書: when the player holds a borrowed title (or the point lends none), it is handed back with this sentence. */
  returnText?: string;
  /** Static screen of a computer. With a seat it opens once seated; without one it opens standing. */
  screen?: AmenityScreen;
  /** A second action offered while seated here (看書 at a reading table). */
  seated?: { label: string; entry: LifeEntry; items?: readonly string[]; text?: string };
}
export interface AmenityCandidate { id: string; label: string; priority: number; point: Vector3; run: () => void; targetId: string; actionId: string }
export interface AmenitySeats {
  add(id: string, spec: SeatSpec): boolean;
  remove(id: string): void;
  get(id: string): { id: string; foot: Vector3; spec: SeatSpec } | undefined;
  available(id: string, owner: string): boolean;
}
export interface AmenityScreenView { title: string; page: string; lines: readonly string[]; index: number; count: number; seated: boolean; links?: readonly AmenityLink[]; sourced?: boolean }
export interface AmenityPorts {
  say(text: string, ms?: number): void;
  /** Seat occupancy shared with the NPCs; undefined while the campus characters are not loaded. */
  seats(): AmenitySeats | undefined;
  ground(x: number, z: number): number;
  /** The runtime's EventPlayerPose: `target` is `seat:<registry id>` for a free seat. */
  pose(pose: 'sit' | 'stand', target?: string): void;
  poseTarget(): string | undefined;
  /** A campus activity, a ride or anything else that must not be interrupted by sitting down. */
  busy?(): boolean;
  /** On the bike: no point is offered and none can be used; the gestures of ordering and borrowing need both feet down. */
  /** A teammate sits here already: two bodies never share a chair. */
  taken?(foot: Vector3): boolean;
  riding?(): boolean;
  gesture?(id: 'wave' | 'bow' | 'thumbsUp'): void;
  cue?(id: string): void;
  screen?(view: AmenityScreenView | undefined): void;
  /** Called after the 生活圖鑑 gained an entry. */
  logged?(entry: LifeEntry): void;
  now?(): number;
}

export const LIFE_KEY = 'nsysu-walk-life-v1';
type LifeStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
/** `{"done":{"<entry id>": <first epoch ms>}}` and nothing else. Ids this build does not know are kept:
 * groups registered later (W4 interiors) own them.
 * Several tabs share the key. Every write starts from what the storage holds now and adds only the new id, so a
 * tab never writes back entries that another tab added or cleared; `listen` keeps the tab's own copy current. */
export class LifeLog {
  private done: Record<string, number> = {};
  /** Entries whose write failed (full or blocked storage): kept for this session and retried with the next write. */
  private unsaved = new Map<string, number>();
  constructor(private storage?: LifeStorage, private now: () => number = Date.now) { this.sync(); }
  /** What the storage holds now. Undefined when it cannot be read at all; damaged data counts as empty. */
  private read(): Record<string, number> | undefined {
    if (!this.storage) return undefined;
    let raw: string | null;
    try { raw = this.storage.getItem(LIFE_KEY); } catch { return undefined; }
    const out: Record<string, number> = {};
    try {
      const data = raw ? JSON.parse(raw) : undefined, done = data && typeof data === 'object' ? (data as { done?: unknown }).done : undefined;
      if (done && typeof done === 'object' && !Array.isArray(done)) for (const [id, at] of Object.entries(done)) if (id && typeof at === 'number' && Number.isFinite(at) && at > 0) out[id] = at;
    } catch { /* damaged: empty */ }
    return out;
  }
  /** Take over the stored state (another tab may have added or cleared entries). Returns whether anything changed. */
  sync() {
    const latest = this.read(); if (!latest) return false;
    for (const [id, at] of this.unsaved) latest[id] = Math.min(at, latest[id] ?? Infinity);
    const before = JSON.stringify(Object.entries(this.done).sort()), changed = before !== JSON.stringify(Object.entries(latest).sort());
    this.done = latest;
    return changed;
  }
  /** Follow other tabs: `storage` events for this key (or a full clear) re-read the state. Returns the remover. */
  listen(target: { addEventListener(type: 'storage', listener: (e: { key: string | null }) => void): void; removeEventListener(type: 'storage', listener: (e: { key: string | null }) => void): void }, changed?: () => void) {
    const listener = (e: { key: string | null }) => { if (e.key === LIFE_KEY || e.key === null) { if (e.key === null) this.unsaved.clear(); if (this.sync()) changed?.(); } };
    target.addEventListener('storage', listener);
    return () => target.removeEventListener('storage', listener);
  }
  has(id: string) { return Object.hasOwn(this.done, id); }
  at(id: string): number | undefined { return this.has(id) ? this.done[id] : undefined; }
  get count() { return Object.keys(this.done).length; }
  snapshot(): { done: Record<string, number> } { return { done: { ...this.done } }; }
  /** True only the first time, in any tab. A full or blocked storage keeps the entry for this session. */
  mark(id: string) {
    if (!id) return false;
    this.sync(); // the newest stored state: only this id is added to it, and an earlier first time is kept
    if (this.has(id)) return false;
    this.done[id] = this.now();
    try { if (!this.storage) throw 0; this.storage.setItem(LIFE_KEY, JSON.stringify({ done: this.done })); this.unsaved.clear(); } catch { this.unsaved.set(id, this.done[id]); }
    return true;
  }
  /** Clears for every tab: the key is removed, and the other tabs drop their copy on the storage event or their next write. */
  clear() { this.done = {}; this.unsaved.clear(); try { this.storage?.removeItem(LIFE_KEY); } catch { /* nothing saved */ } }
}

/** Largest reach a point may ask for; a larger one is refused at registration. */
export const MAX_RADIUS = 64;
const CELL = 8, PRIORITY: Record<AmenityKind, number> = { order: 48, book: 47, computer: 46, sit: 44, nature: 42 };
const key = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
/** Inside a polygon, or within `slack` metres of its outline (someone standing in the doorway). */
function within(x: number, z: number, polygon: readonly (readonly [number, number])[], slack: number) {
  let inside = false, near = Infinity;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, az] = polygon[i], [bx, bz] = polygon[j], dx = bx - ax, dz = bz - az;
    if ((az > z) !== (bz > z) && x < dx * (z - az) / dz + ax) inside = !inside;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    near = Math.min(near, Math.hypot(x - ax - t * dx, z - az - t * dz));
  }
  return inside || near <= slack;
}
interface Placed { gid: string; group: string; point: AmenityPoint; x: number; z: number; y?: number; ground?: number; radius: number; seatId?: string; turn: number; cells: string[] }
const ROOM_SLACK = .15;
const fill = (text: string, item?: string) => text.replace('{item}', item ?? '');

export class Amenities {
  private groups = new Map<string, Placed[]>();
  private cells = new Map<string, Placed[]>();
  private entries = new Map<string, LifeEntry>();
  private synced?: AmenitySeats;
  /** A free seat the player asked for: waiting to sit, or seated. */
  private free?: { placed: Placed; target: string; at: number; seated: boolean };
  /** A computer used standing; closes when the player walks off. */
  private standing?: Placed;
  private page = 0;
  /** Titles borrowed in this session, newest last. Never saved. */
  private borrowed: string[] = [];
  constructor(private ports: AmenityPorts, readonly log: LifeLog = new LifeLog()) {}

  // ---- registration ---------------------------------------------------------------------------------------
  /** Add or replace a group of interaction points. Safe to call at any time. */
  register(groupId: string, points: readonly AmenityPoint[]) {
    this.unregister(groupId);
    const placed: Placed[] = [], seen = new Set<string>();
    for (const point of points) {
      let x = point.position[0], z = point.position.length > 2 ? point.position[2]! : point.position[1]!;
      if (!point.id || seen.has(point.id) || !Number.isFinite(x) || !Number.isFinite(z) || !point.entry?.id) continue;
      seen.add(point.id);
      const gid = `${groupId}/${point.id}`, y = point.seat ? point.seat.y : point.position.length > 2 ? point.position[1] : undefined;
      // A seat is reached exactly as `withinSeatApproach` decides it, so its own foot and radius win.
      const seat = point.seat, radius = seat ? seat.approachRadius : point.radius ?? 1.6;
      if (seat) { x = seat.foot[0]; z = seat.foot[1]; }
      if (!(radius > 0) || radius > MAX_RADIUS) continue;
      // Every 8 m cell the reach touches, so the lookup needs the player's own cell only, whatever the radius.
      const cells: string[] = [];
      for (let i = Math.floor((x - radius) / CELL); i <= Math.floor((x + radius) / CELL); i++) for (let j = Math.floor((z - radius) / CELL); j <= Math.floor((z + radius) / CELL); j++) cells.push(`${i},${j}`);
      placed.push({ gid, group: groupId, point, x, z, y: Number.isFinite(y) ? y : undefined, radius, seatId: point.seatId ?? (seat ? `amenity:${gid}` : undefined), turn: 0, cells });
      this.declare([point.entry, ...(point.seated ? [point.seated.entry] : [])]);
    }
    this.groups.set(groupId, placed);
    for (const p of placed) { for (const k of p.cells) (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(p); if (p.point.seat && this.synced) this.synced.add(p.seatId!, p.point.seat); }
    return placed.length;
  }
  unregister(groupId: string) {
    const placed = this.groups.get(groupId); if (!placed) return false;
    if (this.free && this.free.placed.group === groupId) this.stand();
    if (this.standing?.group === groupId) this.closeScreen();
    for (const p of placed) {
      for (const k of p.cells) { const cell = this.cells.get(k)?.filter(q => q !== p); if (cell?.length) this.cells.set(k, cell); else this.cells.delete(k); }
      if (p.point.seat) this.synced?.remove(p.seatId!);
    }
    this.groups.delete(groupId);
    return true;
  }
  /** 生活圖鑑 rows that should be listed even while their points are not registered. */
  declare(entries: readonly LifeEntry[]) { for (const e of entries) if (e?.id && !this.entries.has(e.id)) this.entries.set(e.id, { id: e.id, kind: e.kind, title: e.title }); }
  /** Points per kind, for reports and QA. */
  counts() { const out: Record<AmenityKind, number> = { sit: 0, book: 0, computer: 0, order: 0, nature: 0 }; for (const g of this.groups.values()) for (const p of g) out[p.point.kind]++; return out; }
  groupIds() { return [...this.groups.keys()]; }
  points(groupId: string) { return (this.groups.get(groupId) ?? []).map(p => p.point); }

  // ---- 生活圖鑑 --------------------------------------------------------------------------------------------
  catalog() {
    return AMENITY_KINDS.map(({ kind, title }) => ({ kind, title, entries: [...this.entries.values()].filter(e => e.kind === kind).map(e => ({ ...e, at: this.log.at(e.id) })) }))
      .filter(g => g.entries.length > 0 || !OPTIONAL_KINDS.includes(g.kind));
  }
  private record(entry: LifeEntry) { if (this.log.mark(entry.id)) { this.declare([entry]); this.ports.logged?.(entry); return true; } return false; }

  // ---- interaction list -----------------------------------------------------------------------------------
  private seats() {
    const seats = this.ports.seats();
    if (seats && seats !== this.synced) { this.synced = seats; for (const g of this.groups.values()) for (const p of g) if (p.point.seat) seats.add(p.seatId!, p.point.seat); }
    return seats;
  }
  private height(p: Placed) { return p.y ?? (p.ground ??= this.ports.ground(p.x, p.z)); }
  /** Rows for the player's position: the nearest usable point of each kind (each place for 點餐). */
  candidates(foot: Vector3): AmenityCandidate[] {
    if (this.free) return [];
    const seats = this.seats(), best = new Map<string, { placed: Placed; distance: number; point: Vector3 }>(), busy = !!this.ports.busy?.(), riding = !!this.ports.riding?.();
    for (const p of riding ? [] : this.cells.get(key(foot.x, foot.z)) ?? []) { // on a bike nothing is offered: get off first
      const distance = Math.hypot(foot.x - p.x, foot.z - p.z); if (distance > p.radius) continue;
      // A point inside a room is used from that room (or its doorway), never through the wall.
      if (p.point.room && !within(foot.x, foot.z, p.point.room, ROOM_SLACK)) continue;
      const slot = p.point.kind === 'order' || p.point.kind === 'nature' ? `${p.point.kind}:${p.point.entry.id}` : p.seatId ? `${p.point.kind}:seat` : `${p.point.kind}:${p.point.entry.id}`;
      const current = best.get(slot); if (current && current.distance <= distance) continue;
      let point: Vector3;
      if (p.seatId) {
        if (busy || !seats?.available(p.seatId, 'player')) continue;
        const seat = seats.get(p.seatId); if (!seat || Math.abs(foot.y - seat.foot.y) >= .2 || this.ports.taken?.(seat.foot)) continue;
        point = seat.foot.clone();
      } else {
        // An authored height is exact (a storey is 3.6 m); a terrain height may sit under a plaza or steps.
        const exact = p.y !== undefined, y = this.height(p); if (!Number.isFinite(y) || Math.abs(foot.y - y) > (exact ? 1.2 : 2.5)) continue;
        point = new Vector3(p.x, y, p.z);
      }
      best.set(slot, { placed: p, distance, point });
    }
    if (this.standing && ![...best.values()].some(b => b.placed === this.standing)) this.closeScreen();
    return [...best.values()].map(({ placed, point }) => ({ id: `amenity:${placed.gid}`, targetId: `amenity:${placed.gid}`, actionId: placed.seatId ? 'sit' : placed.point.kind, label: placed.point.label, priority: PRIORITY[placed.point.kind], point, run: () => this.use(placed) }));
  }
  /** Rows while seated on a free seat. Empty when the seat belongs to a campus activity. */
  seatedCandidates(): AmenityCandidate[] {
    const free = this.free; if (!free?.seated) return [];
    const p = free.placed, point = this.seats()?.get(p.seatId!)?.foot.clone() ?? new Vector3(p.x, this.height(p), p.z), id = `amenity:${p.gid}`, out: AmenityCandidate[] = [];
    const row = (action: string, label: string, priority: number, run: () => void) => out.push({ id: `${id}:${action}`, targetId: id, actionId: action, label, priority, point, run });
    if (p.point.seated) row('extra', p.point.seated.label, 62, () => this.act(p, p.point.seated!.entry, p.point.seated!.text ?? '{item}', p.point.seated!.items, 'read'));
    if (p.point.screen && p.point.screen.pages.length > 1) row('page', '看下一頁', 61, () => { this.page = (this.page + 1) % p.point.screen!.pages.length; this.showScreen(p, true); });
    row('stand', '站起來', 60, () => this.stand());
    return out;
  }
  get freeSitting() { return !!this.free?.seated; }
  get freeSeatRequested() { return !!this.free; }

  // ---- actions --------------------------------------------------------------------------------------------
  private use(p: Placed) {
    if (this.ports.riding?.()) { this.ports.say('先下車，再過來。', 2500); return; }
    if (p.seatId) { this.sit(p); return; }
    // 觀察、閱讀: looking only, so no gesture; the point's own sentence (or its `items`, one per press) is what is said.
    // A sign opens its text as a standing screen, which closes when the reader walks off.
    if (p.point.kind === 'nature') {
      if (p.point.screen) { this.page = this.standing === p ? this.page + 1 : 0; this.standing = p; this.showScreen(p, false); this.ports.cue?.('pop'); this.finish(p.point.entry, p.point.text ?? `讀了「${p.point.screen.title}」。`); }
      else this.act(p, p.point.entry, p.point.text ?? '{item}', p.point.items);
      return;
    }
    if (p.point.screen) { this.page = this.standing === p ? this.page + 1 : 0; this.standing = p; this.showScreen(p, false); this.ports.gesture?.('wave'); this.ports.cue?.('pop'); this.finish(p.point.entry, p.point.text ?? `打開${p.point.screen.title}。（示意）`); return; }
    this.ports.gesture?.(p.point.kind === 'order' ? 'thumbsUp' : 'bow');
    this.act(p, p.point.entry, p.point.text ?? (p.point.kind === 'order' ? '買了{item}。（示意）' : '借到{item}。（示意）'), p.point.items);
  }
  private act(p: Placed, entry: LifeEntry, text: string, items?: readonly string[], mode: 'use' | 'read' = 'use') {
    const next = () => items?.length ? items[p.turn++ % items.length] : undefined;
    let item: string | undefined;
    if (entry.kind !== 'book') item = next();
    else if (mode === 'read') item = this.borrowed.at(-1) ?? next(); // the borrowed book first, else one from the table
    else if (p.point.returnText && (this.borrowed.length || !items?.length)) {
      const title = this.borrowed.pop();
      if (!title) { this.ports.say('手上沒有要還的書，先去借一本吧。', 3000); return; }
      item = title; text = p.point.returnText;
    } else { item = next(); if (item) this.borrowed.push(item); }
    this.ports.cue?.('pop');
    this.finish(entry, fill(text, item ?? (entry.kind === 'book' ? '一本書' : '')));
  }
  private finish(entry: LifeEntry, text: string) {
    const first = this.record(entry);
    this.ports.say(first ? `${text}　生活圖鑑＋１：${entry.title}` : text, first ? 5000 : 3500);
    if (first) this.ports.cue?.('chime');
  }
  private sit(p: Placed) {
    if (this.ports.busy?.()) { this.ports.say('現在先不坐，等活動告一段落。', 2500); return; }
    this.closeScreen();
    const target = `seat:${p.seatId}`;
    this.free = { placed: p, target, at: (this.ports.now ?? Date.now)(), seated: false };
    this.ports.pose('sit', target);
  }
  /** Stand up from a free seat. Does nothing to a seat that a campus activity asked for. */
  stand() {
    const free = this.free; if (!free) return;
    this.free = undefined; this.closeScreen();
    if (this.ports.poseTarget() === free.target) this.ports.pose('stand');
  }
  /** Once per frame, after the pose was updated. `intent` is a movement key, stick, jump or route. */
  tick(sitting: boolean, intent: boolean) {
    const free = this.free; if (!free) return;
    if (this.ports.poseTarget() !== free.target) { this.free = undefined; this.closeScreen(); return; } // a campus activity took the pose over
    if (sitting) { if (!free.seated) { free.seated = true; this.seated(free.placed); } return; }
    const waited = (this.ports.now ?? Date.now)() - free.at;
    if (free.seated || intent || waited > 1500) { const failed = !free.seated && !intent; this.stand(); if (failed) this.ports.say('這個位子現在坐不了，換一個試試。', 3000); }
  }
  private seated(p: Placed) {
    this.ports.cue?.('pop');
    if (p.point.screen) { this.page = 0; this.showScreen(p, true); }
    this.finish(p.point.entry, p.point.text ?? (p.point.screen ? `坐下來，打開${p.point.screen.title}。（示意）` : '坐下來歇一會兒。一移動就會站起來。'));
  }
  private showScreen(p: Placed, seated: boolean) {
    const screen = p.point.screen; if (!screen?.pages.length) return;
    const page = screen.pages[this.page % screen.pages.length];
    this.ports.screen?.({ title: screen.title, page: page.title, lines: page.lines, index: this.page % screen.pages.length, count: screen.pages.length, seated, links: page.links, sourced: screen.sourced });
  }
  private closeScreen() { this.standing = undefined; this.ports.screen?.(undefined); }
}
