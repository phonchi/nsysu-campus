import type { ContextRoad, Point2 } from '../walk-types';
import { PLAY_BOUNDS } from './bounds';

export interface TrailBarrier {
  kind: 'wall' | 'gate' | 'wing';
  a: Point2;
  b: Point2;
}

export interface TrailSignPlacement {
  id: string;
  position: Point2;
  approach: Point2;
  /** Front normal is local +Z, in Three.js rotation.y radians. */
  yaw: number;
}

function offset(p: Point2, direction: Point2, metres: number): Point2 {
  return [p[0] + direction[0] * metres, p[1] + direction[1] * metres];
}

function tangent(a: Point2, b: Point2): Point2 {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const length = Math.hypot(dx, dz);
  return [dx / length, dz / length];
}

function normal([dx, dz]: Point2): Point2 {
  return [-dz, dx];
}

function routeLength(points: Point2[]) {
  return points.slice(1).reduce((s, b, i) => s + Math.hypot(b[0] - points[i][0], b[1] - points[i][1]), 0);
}

/** Place boards on the shoulder parallel to the path. The action point stays on its centreline. */
function signAlong(id: string, points: Point2[], distance: number, side: number): TrailSignPlacement {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (distance <= length) {
      const direction = tangent(a, b), n = normal(direction);
      const approach = offset(a, direction, distance);
      return { id, approach, position: offset(approach, n, side), yaw: Math.atan2(-Math.sign(side) * n[0], -Math.sign(side) * n[1]) };
    }
    distance -= length;
  }
  throw new Error('Backhill sign lies beyond the trail: ' + id);
}

/** Schematic game boundary. On the stored junction-to-terminus way every (-dz, dx)
 * normal faces uphill, away from the marine campus. Miter both incident offsets at
 * each turn so the fence has neither open seams nor chords across the bends. */
export function planBackhillLayout(roads: readonly ContextRoad[]) {
  function way(id: string) {
    const points = roads.find(r => r.id === id)?.points;
    if (!points || points.length < 2) throw new Error('Missing backhill trail: ' + id);
    return points;
  }
  const lover = way('osm-1000206349'), wallTrail = way('osm-263083090');
  const tangents = wallTrail.slice(1).map((p, i) => tangent(wallTrail[i], p));
  const normals = tangents.map(normal);
  const setback = 3.3;
  const fence = wallTrail.map((p, i) => {
    const prev = normals[Math.max(0, i - 1)], next = normals[Math.min(i, normals.length - 1)];
    const miter: Point2 = [prev[0] + next[0], prev[1] + next[1]];
    return offset(p, miter, setback / (1 + prev[0] * next[0] + prev[1] * next[1]));
  });
  const direction = tangents.at(-1)!, end = wallTrail.at(-1)!;
  const endNormal = normals.at(-1)!;
  // The last graph node is a dead end. Leave turning room on the legal side.
  const gateCentre = offset(end, direction, 2.5);
  const uphillPost = offset(gateCentre, endNormal, setback);
  const downhillPost = offset(gateCentre, endNormal, -setback);
  fence.push(uphillPost);
  const barriers: TrailBarrier[] = fence.slice(1).map((p, i) => ({ kind: 'wall', a: fence[i], b: p }));
  barriers.push({ kind: 'gate', a: uphillPost, b: downhillPost });

  // These two collision-only terrain limits close the polygon against the edge
  // of the walkable ground. They are gameplay limits, not mapped fences.
  const [west, north] = PLAY_BOUNDS;
  barriers.push({ kind: 'wing', a: fence[0], b: [fence[0][0], north - 12] });
  barriers.push({ kind: 'wing', a: downhillPost, b: [west - 12, downhillPost[1]] });

  const len = routeLength(wallTrail);
  const signs = [
    signAlong('east-entry', lover, 12, 2.5),
    signAlong('macaque', lover, 158, -2.4),
    signAlong('limestone', lover, 345, 2.4),
    signAlong('forest', wallTrail, 155, -2.4),
    signAlong('boundary', wallTrail, 385, -2.4),
    signAlong('no-feeding', wallTrail, 580, -2.4),
    signAlong('west-entry', wallTrail, len - 18, -2.5),
    { id: 'gate', position: gateCentre, approach: offset(end, direction, -0.7), yaw: Math.atan2(-direction[0], -direction[1]) },
  ];
  return { lover, wallTrail, barriers, signs };
}
