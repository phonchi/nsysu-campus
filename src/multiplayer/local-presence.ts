import { Vector3 } from 'three';
import type { Matrix4 } from 'three';
import type { WorldFloor } from '../walk-world';
import type { Avatar } from '../walk/avatar';
import type { MotionMode } from '../world/v12-types';
import type { V12PresentationContext } from '../walk/v12-runtime';
import type { CampusStructure, Point2 } from '../walk-types';
import { inside } from '../walk/v12-geometry';
import type { Sample } from './protocol';

export type PartyPlace = Pick<Sample, 'space' | 'building' | 'floor'>;
const campus: PartyPlace = { space: 'campus' };

const walk: MotionMode = {kind: 'walk'}, bike: MotionMode = {kind: 'bike'};

/** Read after V12, the lift passenger and the bike rig have finished this frame. */
export function finalMotion(context: Pick<V12PresentationContext, 'mode'> | undefined, passenger: MotionMode, riding: boolean): MotionMode {
  if (context && context.mode.kind !== 'walk') return context.mode;
  if (passenger.kind === 'carried' && passenger.carrier === 'lift') return passenger;
  return riding ? bike : walk;
}

type FirstFloor = (building?: string, floor?: string) => boolean;

export interface PartyFloorLookup {
  (foot: Vector3): PartyPlace;
  reset(): void;
  isFirstFloor: FirstFloor;
}

/** The first-floor threshold is the only exception to matching campus floors. */
export function canSeePartyPlace(viewer: PartyPlace, peer: PartyPlace, distance: number, isFirstFloor: FirstFloor): boolean {
  if (viewer.space !== peer.space) return false;
  if (viewer.space !== 'campus') return true;
  const outside = !viewer.building && !viewer.floor, peerOutside = !peer.building && !peer.floor;
  if (outside && peerOutside) return true;
  if (!outside && !peerOutside) return !!viewer.floor && !!viewer.building && viewer.building === peer.building && viewer.floor === peer.floor;
  const indoor = outside ? peer : viewer;
  return distance <= 8 && isFirstFloor(indoor.building, indoor.floor);
}

function nearEdge(point: Point2, polygon: Point2[], radius: number) {
  const [x,z] = point;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [a,b] = polygon[j], dx = polygon[i][0] - a, dz = polygon[i][1] - b;
    const length2 = dx*dx + dz*dz;
    const t = length2 ? Math.min(1, Math.max(0, ((x-a)*dx + (z-b)*dz) / length2)) : 0;
    if ((x-a-t*dx)**2 + (z-b-t*dz)**2 <= radius*radius) return true;
  }
  return false;
}

interface StairArea {x: number; z: number; cos: number; sin: number; halfLength: number; halfWidth: number}
function onStair([x,z]: Point2, stair: StairArea, margin: number) {
  const dx = x-stair.x, dz = z-stair.z;
  return Math.abs(dx*stair.cos + dz*stair.sin) <= stair.halfLength + margin &&
    Math.abs(-dx*stair.sin + dz*stair.cos) <= stair.halfWidth + margin;
}

/** Test the actual walking polygon (including galleries), authored voids and connected stair flights. */
export function floorLookup(floors: readonly WorldFloor[], inverse: ReadonlyMap<string, Matrix4>,
  cores: CampusStructure['stairCores'] = {}): PartyFloorLookup {
  const firstFloors = new Map<string, string>();
  const byBuilding = new Map<string, {floor: WorldFloor; outline: Point2[]; bounds: number[]; stairs: StairArea[]}[]>();
  for (const floor of [...floors].sort((a,b) => b.y-a.y)) {
    const building = floor.buildingId;
    if (floor.data.level === 1) firstFloors.set(building, floor.data.id);
    const outline = floor.data.access?.walkOutline ?? floor.data.outline;
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x,z] of outline) {
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], z);
      box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], z);
    }
    const stairs = (cores[building] ?? []).filter(c => c.levels.some(s => s.floorId === floor.data.id)).map(c => ({
      x: c.center[0], z: c.center[1], cos: Math.cos(c.angle), sin: Math.sin(c.angle),
      halfLength: c.length/2, halfWidth: c.width/2,
    }));
    const entry = {floor, outline, bounds: box, stairs}, list = byBuilding.get(building);
    if (list) list.push(entry); else byBuilding.set(building, [entry]);
  }
  const point: Point2 = [0,0], local = new Vector3(), lastFoot = new Vector3(Infinity, Infinity, Infinity);
  let previous: WorldFloor | undefined, place: PartyPlace = campus;
  const locate = (foot: Vector3): PartyPlace => {
    if (foot.distanceToSquared(lastFoot) < .0025) return place;
    lastFoot.copy(foot);
    let best: WorldFloor | undefined, score = Infinity;
    for (const [building, list] of byBuilding) {
      const frame = inverse.get(building);
      if (!frame) continue;
      local.copy(foot).applyMatrix4(frame);
      point[0] = local.x; point[1] = local.z;
      // Convert the 20 cm horizontal exit margin from world metres into plan coordinates.
      const margin = .2 * Math.hypot(frame.elements[0], frame.elements[2]);
      for (const {floor, outline, bounds, stairs} of list) {
        const retained = previous === floor, rise = local.y - floor.y;
        // Switch up when almost level with the landing. Coming down, keep the
        // upper floor through the first shallow step to avoid alternating labels.
        if (rise < (retained ? -.5 : -.2) || rise > 3.8) continue;
        const cost = Math.abs(rise) - (retained ? .05 : 0);
        if (cost >= score) continue;
        const pad = retained ? margin : 0;
        const onFlight = stairs.some(s => onStair(point, s, pad));
        if (!onFlight) {
          const [x0,z0,x1,z1] = bounds;
          if (local.x < x0-pad || local.x > x1+pad || local.z < z0-pad || local.z > z1+pad) continue;
          if (!inside(point, outline) && !(retained && nearEdge(point, outline, margin))) continue;
          if (floor.data.holes?.some(hole => inside(point, hole))) continue;
        }
        score = cost;
        best = floor;
        break;
      }
    }
    if (previous !== best) place = best ? {space: 'campus', building: best.buildingId, floor: best.data.id} : campus;
    previous = best;
    return place;
  };
  return Object.assign(locate, {
    reset() { previous = undefined; place = campus; lastFoot.set(Infinity, Infinity, Infinity); },
    isFirstFloor(building?: string, floor?: string) { return !!building && !!floor && firstFloors.get(building) === floor; },
  });
}

/** `seat` is where a seated player's model actually is (ChairPose moves the model onto the seat, the root stays
 * at the standing spot). Same `p` and `sit` as before: no protocol change. */
export function sampleLocalPresentation(time: number, avatar: Avatar, motion: MotionMode, place: PartyPlace, talking: boolean, seat?: { toArray(): number[] }): Sample {
  return { t: time, p: (seat && avatar.state === 'sit' ? seat.toArray() : avatar.root.position.toArray()) as [number, number, number], yaw: avatar.heading,
    anim: talking && avatar.state === 'idle' ? 'talk' : avatar.state,
    mode: motion.kind === 'watercraft' ? motion.type : motion.kind,
    ...place };
}

/** A successful relocation applies to the first subsequent settled avatar frame. */
export class LocalPresence {
  private discontinuity = false;
  markDiscontinuity() { this.discontinuity = true; }
  takeDiscontinuity() {
    const changed = this.discontinuity;
    this.discontinuity = false;
    return changed;
  }
}
