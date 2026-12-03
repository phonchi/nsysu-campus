import type { Point2 } from '../walk-types';
import type { ReturnDomain, WaterSpeeds } from '../world/water-v14-types';

const DEG = Math.PI / 180;
const EPS = 1e-7; // metres; graph nodes may lie on rounded polygon intersections

/** Integrate the exponential analytically so the distance, as well as the speed, is frame-rate independent. */
export function accelerateWater(speed: number, target: number, tauS: number, dt: number) {
  const gain = -Math.expm1(-dt / tauS);
  return { speed: speed + (target - speed) * gain, distance: target * dt + (speed - target) * tauS * gain };
}

export function sailWind(heading: number, fromDeg: number, polar: WaterSpeeds['sail']) {
  // Forward = (-sin(yaw), -cos(yaw)); downwind = (-sin(from), +cos(from)).
  const relative = heading + fromDeg * DEG;
  const angle = Math.acos(Math.max(-1, Math.min(1, -Math.cos(relative)))) / DEG;
  const noGoStart = 180 - polar.noGoDeg;
  const speed = angle <= 90 ? polar.run + (polar.reach - polar.run) * angle / 90
    : polar.reach + (polar.noGo - polar.reach) * Math.min(1, (angle - 90) / (noGoStart - 90));
  const label = angle < 45 ? '順風' : angle >= noGoStart - 1e-8 ? '逆風' : '橫風';
  return { speed, label, heel: -Math.sin(relative) * 7 * DEG } as const;
}

type Domain = Pick<ReturnDomain, 'region' | 'exclusions'>;
interface Hit { t: number; ring: Point2[]; hard: boolean }
const lerpPoint = (a: Point2, b: Point2, t: number): Point2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function onEdge(p: Point2, a: Point2, b: Point2) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  return p[0] >= Math.min(a[0], b[0]) - EPS && p[0] <= Math.max(a[0], b[0]) + EPS &&
         p[1] >= Math.min(a[1], b[1]) - EPS && p[1] <= Math.max(a[1], b[1]) + EPS &&
         Math.abs(dx * (p[1] - a[1]) - dz * (p[0] - a[0])) <= EPS * Math.hypot(dx, dz);
}

/** +1 inside, 0 on the ring, -1 outside. A hull centre can follow an already padded edge. */
function side(p: Point2, ring: Point2[]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j], b = ring[i];
    if (onEdge(p, a, b)) return 0;
    if ((a[1] > p[1]) !== (b[1] > p[1]) &&
        p[0] < a[0] + (p[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1])) inside = !inside;
  }
  return inside ? 1 : -1;
}

/** Partition at every edge intersection, including both ends of a collinear overlap.
 * Between two successive cuts a segment cannot change polygon membership. */
function firstBlocked(a: Point2, b: Point2, ring: Point2[], forbiddenSide: number): number | undefined {
  if (side(a, ring) === forbiddenSide) return 0;
  const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
  if (length <= EPS) return;
  const cuts = [0, 1];
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const c = ring[j], d = ring[i];
    if (Math.max(a[0], b[0]) + EPS < Math.min(c[0], d[0]) || Math.max(c[0], d[0]) + EPS < Math.min(a[0], b[0]) ||
        Math.max(a[1], b[1]) + EPS < Math.min(c[1], d[1]) || Math.max(c[1], d[1]) + EPS < Math.min(a[1], b[1])) continue;
    const ex = d[0] - c[0], ez = d[1] - c[1], qx = c[0] - a[0], qz = c[1] - a[1];
    const determinant = dx * ez - dz * ex;
    if (Math.abs(determinant) > 1e-12 * length * Math.hypot(ex, ez)) {
      const t = (qx * ez - qz * ex) / determinant, u = (qx * dz - qz * dx) / determinant;
      if (t > 0 && t < 1 && u >= -1e-10 && u <= 1 + 1e-10) cuts.push(t);
    } else if (Math.abs(dx * qz - dz * qx) <= EPS * length) {
      const axis = Math.abs(dx) >= Math.abs(dz) ? 0 : 1;
      for (const vertex of [c, d]) {
        const t = (vertex[axis] - a[axis]) / (b[axis] - a[axis]);
        if (t > 0 && t < 1) cuts.push(t);
      }
    }
  }
  cuts.sort((x, y) => x - y);
  for (let i = 1; i < cuts.length; i++) {
    if ((cuts[i] - cuts[i-1]) * length <= EPS) continue;
    if (side(lerpPoint(a, b, (cuts[i-1] + cuts[i]) / 2), ring) === forbiddenSide) return cuts[i-1];
  }
  return side(b, ring) === forbiddenSide ? 1 : undefined;
}

export function waterSegmentVisible(a: Point2, b: Point2, domain: Domain): boolean {
  return firstBlocked(a, b, domain.region, -1) === undefined &&
    domain.exclusions.every(ring => firstBlocked(a, b, ring, 1) === undefined);
}

/** Match generated hull-clearance rings to the original soft zones at launch, never per frame. */
export function isPaddedSoftZone(ring: Point2[], authored: Point2[][]): boolean {
  return authored.some(poly => poly.every(p => side(p, ring) >= 0));
}

function firstContact(a: Point2, b: Point2, region: Point2[], soft: Point2[][], hard: Point2[][]): Hit | undefined {
  let hit: Hit | undefined;
  const consider = (ring: Point2[], forbiddenSide: number, recall: boolean) => {
    const t = firstBlocked(a, b, ring, forbiddenSide);
    if (t !== undefined && (!hit || t < hit.t || (recall && t === hit.t))) hit = { t, ring, hard: recall };
  };
  consider(region, -1, false);
  for (const ring of soft) consider(ring, 1, false);
  for (const ring of hard) consider(ring, 1, true);
  return hit;
}

/** Sweep once to first contact, then sweep the remaining edge-tangent displacement as well.
 * At a vertex keep the legal tangent that advances farthest. A second corner stops this step. */
export function sweepWater(a: Point2, b: Point2, region: Point2[], soft: Point2[][], hard: Point2[][]) {
  const hit = firstContact(a, b, region, soft, hard);
  if (!hit) return { position: b, recall: false };
  const p = lerpPoint(a, b, hit.t);
  if (hit.hard) return { position: p, recall: true };
  let best = { position: p, recall: false }, bestAdvance = 0;
  for (let i = 0, j = hit.ring.length - 1; i < hit.ring.length; j = i++) {
    const u = hit.ring[j], v = hit.ring[i];
    if (!onEdge(p, u, v)) continue;
    const dx = v[0] - u[0], dz = v[1] - u[1], length2 = dx * dx + dz * dz;
    if (!length2) continue;
    const t = ((b[0] - p[0]) * dx + (b[1] - p[1]) * dz) / length2;
    const q: Point2 = [p[0] + t * dx, p[1] + t * dz];
    const nextHit = firstContact(p, q, region, soft, hard);
    const end = nextHit ? lerpPoint(p, q, nextHit.t) : q;
    const advance = (end[0] - p[0]) * (b[0] - p[0]) + (end[1] - p[1]) * (b[1] - p[1]);
    if (advance > bestAdvance) {
      best = { position: end, recall: !!nextHit?.hard };
      bestAdvance = advance;
    }
  }
  return best;
}
