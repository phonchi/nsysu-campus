/** v17 W4 餐廳室內: 「進入〇〇」at a shop door teleports into its schematic room, 「離開〇〇」goes back to the door.
 * Which room the player is in follows from the position alone, so every other teleport (回到起點, a recovery,
 * a reload) leaves the room cleanly: `update` shows one room, registers its 生活互動 points and drops them again. */
import { Vector3, type Object3D } from 'three';
import { buildEateryDisplay, disposeEateryDisplay, eateryContains, eateryPoint, type EaterySpec } from '../world/eatery-rooms';
import type { AmenityPoint, LifeEntry } from './amenities';

export const EATERY_SEAT_ENTRY: LifeEntry = { id: 'sit:eatery', kind: 'sit', title: '餐飲店的座位' };
/** 點餐 entry of a shop. The four campus places keep the id of their outdoor ordering point (W3). */
export const eateryOrderEntry = (spec: EaterySpec): LifeEntry => ({ id: `order:${spec.id}`, kind: 'order', title: spec.name });
export const eateryGroupId = (spec: EaterySpec) => `eatery:${spec.slug}`;

/** The ordering point at the counter and the seats of one room. */
export function eateryAmenityPoints(spec: EaterySpec): AmenityPoint[] {
  const y = spec.origin[1], till = eateryPoint(spec, spec.order);
  const out: AmenityPoint[] = [{
    id: 'till', kind: 'order', label: `點餐・${spec.short}`, position: [till.x, y, till.z], radius: 1.9,
    entry: eateryOrderEntry(spec), items: spec.items, text: `在${spec.short}點了{item}。（示意）`,
  }];
  spec.seats.forEach(([x, z, yaw], i) => {
    const foot = eateryPoint(spec, [x, z]);
    out.push({
      id: `seat-${i}`, kind: 'sit', label: spec.dineIn ? '坐下・餐桌' : '坐下・等候椅', position: [foot.x, y, foot.z], entry: EATERY_SEAT_ENTRY,
      seat: { foot: [foot.x, foot.z], y, yaw, pose: 'chair', surfaceHeight: .49, approachRadius: 1.3, forward: spec.dineIn ? -.03 : .1 } /* a table base stands 2 cm from the toes: there the chair is drawn further back */,
    });
  });
  return out;
}

export interface EateryAction { id: string; label: string; priority: number; point: Vector3; run: () => void }
export interface EateryPorts {
  /** Parent of the one visible room. Empty whenever the player is outdoors. */
  root: Object3D;
  /** Teleport to a free, supported spot within `radius` of `wanted` that `accept` allows; false when there is none. */
  place(wanted: Vector3, radius: number, accept?: (candidate: Vector3) => boolean): boolean;
  /** Nothing solid between two points at body height (a wall, a fence, a building). Used to keep the landing spot
   * of 「離開」 on the door's side. */
  clear?(from: Vector3, to: Vector3): boolean;
  /** 回到起點: the way out when the exit is blocked. Offered as a row after a failed 「離開」. */
  rescue?(): void;
  /** After a successful teleport: stop routes, snap the camera, tell the party. */
  moved?(): void;
  /** Turn the camera after entering. `yaw` is the camera rig's: it looks along -(sin yaw, cos yaw). */
  face?(yaw: number): void;
  say(text: string, ms?: number): void;
  register?(group: string, points: readonly AmenityPoint[]): void;
  unregister?(group: string): void;
}
const DOOR_REACH = 3, DOOR_HEIGHT = 2.5;

export class EateryInteriors {
  /** The room the player stands in. */
  active?: EaterySpec;
  private display?: Object3D;
  /** Where 「進入」 was pressed, and for which room. */
  private back?: { id: string; foot: Vector3 };
  /** 「離開」 found no place to stand: the room also offers 「回到起點」 until the player is out. */
  private blocked = false;
  constructor(readonly specs: readonly EaterySpec[], private ports: EateryPorts) {}

  /** Multiplayer space while inside. */
  get space() { return this.active?.space; }
  /** Where the place label puts the player while inside: the shop door. */
  get mapPosition() { const d = this.active?.door; return d && new Vector3(d[0], d[1], d[2]); }
  /** Floor height of the room the player is in (photo mode keeps its camera above this, not above the hill). */
  get floor() { return this.active?.origin[1]; }
  /** The one projection of the room onto the campus map: the exit mat is the shop door, the rest of the room
   * keeps its offsets from it. The player, the map centre and teammates in the same room all go through this;
   * physical positions stay with the 3D scene and distances. Undefined outdoors. */
  mapPoint(p: { x: number; z: number }) {
    const s = this.active; if (!s) return undefined;
    const exit = eateryPoint(s, s.exit);
    return new Vector3(s.door[0] + p.x - exit.x, s.door[1], s.door[2] + p.z - exit.z);
  }

  /** Rows at shop doors, outdoors only. */
  doorActions(foot: Vector3): EateryAction[] {
    if (this.active) return [];
    const out: EateryAction[] = [];
    for (const spec of this.specs) {
      const [x, y, z] = spec.door;
      if (Math.hypot(foot.x - x, foot.z - z) > DOOR_REACH || Math.abs(foot.y - y) > DOOR_HEIGHT) continue;
      out.push({ id: `eatery:enter:${spec.slug}`, label: `進入${spec.short}（示意）`, priority: 49, point: new Vector3(x, y, z), run: () => { this.enter(spec, foot); } });
    }
    return out;
  }
  /** 「離開〇〇」, offered anywhere in the room; it leads the list only next to the door. */
  roomActions(foot: Vector3): EateryAction[] {
    const spec = this.active; if (!spec) return [];
    const point = eateryPoint(spec, spec.exit);
    const out: EateryAction[] = [{ id: `eatery:exit:${spec.slug}`, label: `離開${spec.short}`, priority: Math.hypot(foot.x - point.x, foot.z - point.z) < 1.6 ? 70 : 40, point, run: () => { this.exit(); } }];
    // After a blocked exit the recovery leads the list on every device (E, number key, click or tap).
    if (this.blocked && this.ports.rescue) out.unshift({ id: `eatery:rescue:${spec.slug}`, label: '回到起點', priority: 75, point: foot.clone(), run: () => { this.ports.rescue!(); } });
    return out;
  }

  enter(spec: EaterySpec, foot: Vector3) {
    if (this.active) return false;
    const from = foot.clone(), spawn = eateryPoint(spec, spec.spawn, .03);
    if (!this.ports.place(spawn, 1.5)) { this.ports.say('室內暫時沒有可以站的位置。', 3000); return false; }
    this.back = { id: spec.id, foot: from };
    this.ports.moved?.();
    this.ports.face?.(spec.spawnYaw); // look at the counter
    this.update(spawn);
    this.ports.say(`進入${spec.short}。室內為示意，不是實際店面。`, 4000);
    return true;
  }
  /** Back to where 「進入」 was pressed, else outwards from the shop door. Either way the landing spot is within 3 m
   * of the door and at its height, where 「進入」 is offered again. It is first looked for on the door's side:
   * with nothing solid between it and the door. Only when no such spot is free does any spot in reach do, so
   * that a prop parked in front of the door cannot lock the player in. */
  exit() {
    const spec = this.active; if (!spec) return false;
    const door = new Vector3(...spec.door), outside = (p: Vector3) => Math.hypot(p.x - door.x, p.z - door.z) <= DOOR_REACH && Math.abs(p.y - door.y) <= DOOR_HEIGHT;
    const targets: [Vector3, number][] = this.back?.id === spec.id ? [[this.back.foot, 2.5], [door, DOOR_REACH]] : [[door, DOOR_REACH]];
    const sameSide = (p: Vector3) => outside(p) && this.ports.clear!(door, p);
    for (const accept of this.ports.clear ? [sameSide, outside] : [outside]) for (const [target, radius] of targets) if (this.ports.place(target, radius, accept)) {
      this.back = undefined; this.blocked = false; this.ports.moved?.(); this.update(target);
      this.ports.say(`離開${spec.short}，回到店門口。`, 2500);
      return true;
    }
    this.blocked = true;
    this.ports.say(this.ports.rescue ? '出口暫時受阻。可按「回到起點」，選單裡也有。' : '出口暫時受阻，可從選單回到起點。', 6000);
    return false;
  }

  /** Once per frame with the player's feet. Shows and hides the room; catches a fall under the floor. */
  update(foot: Vector3) {
    const room = foot.y > -20 ? undefined : this.specs.find(s => eateryContains(s, foot));
    if (room !== this.active) {
      if (this.active) { this.ports.unregister?.(eateryGroupId(this.active)); if (this.display) disposeEateryDisplay(this.display); this.display = undefined; }
      this.active = room; this.blocked = false;
      if (room) { this.display = buildEateryDisplay(room); this.ports.root.add(this.display); this.ports.register?.(eateryGroupId(room), eateryAmenityPoints(room)); }
      else this.back = undefined;
    }
    // The multiplayer protocol stops at y -64: a fall through the floor goes back to the door mat.
    if (room && foot.y < room.origin[1] - 1 && this.ports.place(eateryPoint(room, room.spawn, .03), 1.5)) this.ports.moved?.();
  }
  dispose() {
    if (this.active) this.ports.unregister?.(eateryGroupId(this.active));
    if (this.display) disposeEateryDisplay(this.display);
    this.display = this.active = this.back = undefined; this.blocked = false;
  }
}
