import type { Vector3 } from 'three';
import type { Point2 } from '../walk-types';
import type { P3 } from '../world/v12-types';
import type { ReturnDomain, ReturnNode, WaterSpeeds } from '../world/water-v14-types';
import { waterSegmentVisible } from './water-motion-v14';

type ShoreResolver = (shore: P3) => P3 | undefined;
interface TowPath {
  shore: P3;
  points: Point2[];
  index: number;
  remaining: number;
}

// Integrate d(distance)/dt = -clamp(distance/targetS, min, max) across all three regimes.
function remainingAfter(seconds: number, distance: number, cfg: WaterSpeeds['rescue']) {
  const fast = cfg.max * cfg.targetS;
  const slow = cfg.min * cfg.targetS;
  if (distance > fast) {
    const dt = Math.min(seconds, (distance - fast) / cfg.max);
    distance -= cfg.max * dt;
    seconds -= dt;
  }
  if (distance > slow && seconds > 0) {
    const dt = Math.min(seconds, Math.log(distance / slow) * cfg.targetS);
    distance *= Math.exp(-dt / cfg.targetS);
    seconds -= dt;
  }
  return Math.max(0, distance - cfg.min * seconds);
}

/** Each next hop was verified offline in the original activity's centre-position domain. */
export class WaterRescue {
  private readonly nodes: Map<string, ReturnNode>;
  private readonly terminals = new Map<string, ReturnNode>();
  private path?: TowPath;
  private directReturn = false;
  private elapsed = 0;
  needsFade = false;
  waiting = false;

  constructor(
    readonly domain: ReturnDomain,
    private readonly settings: WaterSpeeds['rescue'],
    private readonly resolve: ShoreResolver,
    private readonly shoreTransfers: P3[] = [],
  ) {
    this.nodes = new Map(domain.nodes.map(n => [n.id, n]));
    // The loader removes broken or cyclic chains. Cache the landing of each validated chain.
    for (const n of [...domain.nodes].sort((a, b) => a.dist - b.dist)) {
      const terminal = n.next === null ? n : this.terminals.get(n.next);
      if (terminal?.landing) this.terminals.set(n.id, terminal);
    }
  }

  private choosePath(from: Point2, requireFreeShore = true): TowPath | undefined {
    const options = this.domain.nodes.map(node => ({
      node, total: node.dist + Math.hypot(from[0] - node.p[0], from[1] - node.p[1]),
    })).sort((a, b) => a.total - b.total);
    const checked = new Map<string, boolean>();
    for (const { node } of options) {
      const goal = this.terminals.get(node.id);
      if (!goal?.landing) continue;
      if (requireFreeShore) {
        if (!checked.has(goal.id)) checked.set(goal.id, !!this.resolve(goal.landing));
        if (!checked.get(goal.id)) continue;
      }
      if (!waterSegmentVisible(from, node.p, this.domain)) continue;
      const points = [node.p];
      let next = node.next;
      while (next !== null) {
        const hop = this.nodes.get(next)!;
        points.push(hop.p);
        next = hop.next;
      }
      let previous = from;
      let remaining = 0;
      for (const p of points) {
        remaining += Math.hypot(p[0] - previous[0], p[1] - previous[1]);
        previous = p;
      }
      return { shore: goal.landing, points, index: 0, remaining };
    }
  }

  /** Recover corrupt/off-domain starts. Try the nearest edge on its navigable side.
   * A landward hazard outside the corridor may have no usable projection. */
  private projectStart(from: Point2): Point2 | undefined {
    let nearest = Infinity;
    let projected: Point2 | undefined;
    for (const ring of [this.domain.region, ...this.domain.exclusions]) {
      for (let i=0,j=ring.length-1;i<ring.length;j=i++) {
        const a=ring[j], b=ring[i], dx=b[0]-a[0], dz=b[1]-a[1], length=Math.hypot(dx,dz);
        if (!length) continue;
        const t=Math.max(0,Math.min(1,((from[0]-a[0])*dx+(from[1]-a[1])*dz)/(length*length)));
        const x=a[0]+dx*t, z=a[1]+dz*t, distance=Math.hypot(from[0]-x,from[1]-z);
        if (distance > nearest+1e-7) continue;
        if (distance < nearest-1e-7) {nearest=distance; projected=undefined;}
        for (const sign of [-1,1]) {
          const candidate: Point2=[x+sign*.5*dz/length,z-sign*.5*dx/length];
          if (waterSegmentVisible(candidate,candidate,this.domain)) {projected=candidate;break;}
        }
      }
    }
    return projected;
  }

  private fadeToLanding(opaque: boolean) {
    const shores=this.shoreTransfers.length ? this.shoreTransfers :
      this.domain.nodes.flatMap(n=>n.landing?[n.landing]:[]);
    for (const target of shores) {
      const shore=this.resolve(target);
      if (!shore) continue;
      this.waiting=false; this.needsFade=true;
      return opaque ? shore : undefined;
    }
    this.waiting=true; this.needsFade=false;
  }

  private advance(position: Vector3, path: TowPath, seconds: number) {
    // The budget is horizontal; capsule and animated root keep their own surface offsets.
    const rest = remainingAfter(seconds, path.remaining, this.settings);
    let budget = path.remaining - rest;
    while (path.index < path.points.length) {
      const [x, z] = path.points[path.index];
      const dx = x - position.x, dz = z - position.z;
      const length = Math.hypot(dx, dz);
      if (rest > 0 && length > budget) {
        position.x += dx * budget / length;
        position.z += dz * budget / length;
        break;
      }
      position.x = x;
      position.z = z;
      budget = Math.max(0, budget - length);
      path.index++;
    }
    path.remaining = rest;
  }

  /** A returned point is approved right now. The adapter owns the single shore teleport/epoch. */
  update(dt: number, position: Vector3, fadeOpaque: boolean): P3 | undefined {
    if (this.directReturn) return this.fadeToLanding(fadeOpaque);
    const seconds = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    const travelTime = Math.min(seconds, Math.max(0, this.settings.fadeAfterS - this.elapsed));
    this.elapsed = Math.min(this.settings.fadeAfterS, this.elapsed + seconds);
    const from: Point2 = [position.x, position.z];
    if (!this.path) {
      // Even when every shore is occupied, towing to its water end is safe.
      this.path = this.choosePath(from) ?? this.choosePath(from, false);
      if (!this.path) {
        const p=this.projectStart(from);
        if (p) {
          this.path=this.choosePath(p) ?? this.choosePath(p,false);
          if (this.path) position.set(p[0],position.y,p[1]);
        }
        if (!this.path) {
          this.directReturn=true;
          return this.fadeToLanding(fadeOpaque);
        }
      }
    } else if (!this.resolve(this.path.shore) && this.domain.id === 'swim') {
      this.path = this.choosePath(from) ?? this.path;
    }
    if (travelTime > 0) this.advance(position, this.path, travelTime);
    const landing = this.resolve(this.path.shore);
    const timedOut = this.elapsed >= this.settings.fadeAfterS - 1e-8;
    this.waiting = !landing && (timedOut || this.path.index === this.path.points.length);
    this.needsFade = timedOut && !!landing;
    if (timedOut ? !fadeOpaque : this.path.index < this.path.points.length) return;
    return landing;
  }
}
