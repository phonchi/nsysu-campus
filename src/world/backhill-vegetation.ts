import { buildTrees, type Family, type TreeSpot } from '../render/foliage';
import type { CampusStructure, ContextRoad, Point2 } from '../walk-types';
import { inside } from '../walk/v12-geometry';
import { planBackhillLayout } from './backhill-layout';

type Segment = readonly [Point2, Point2];
type Plant = 'hill' | 'coast';
type Context = Pick<CampusStructure['context'], 'roads' | 'landmarks' | 'background'>;

// Enclose the entire rotated leaf card, including its wind sway at the largest wind setting.
function crownRadius(family: Family, scale: number) {
  return (family === 'coast' ? 3 : family === 'hill' ? 6 : 7) * scale;
}

/** Original hillside planting predates the trail shoulder and its signs. Keep those
 * same candidates and their random stream, omitting only occupied trail clearances. */
export function overlappingTrailTrees(spots: readonly TreeSpot[], roads: readonly ContextRoad[]) {
  const removed = new Set<TreeSpot>();
  const lover = roads.find(r => r.id === 'osm-1000206349');
  const wall = roads.find(r => r.id === 'osm-263083090');
  if (!lover || !wall) return removed;
  const layout = planBackhillLayout(roads);
  const barriers = layout.barriers.filter(b => b.kind !== 'wing');
  const paths = [lover, wall].flatMap(r => r.points.slice(1).map((b, i) => ({
    a: r.points[i], b, half: r.width / 2,
  })));
  for (const spot of spots) {
    const { x, z, f, s } = spot, radius = crownRadius(f, s);
    // Low shrubs occupy the walking envelope at head height. Tree trunks use the
    // widest campus trunk radius; high foliage can still arch over a clear trail.
    const foot = f === 'coast' ? radius : .45 * s;
    if (paths.some(p => nearSegment(x, z, p.a, p.b, p.half + foot + .5)) ||
        barriers.some(b => nearSegment(x, z, b.a, b.b, radius + .45)) ||
        layout.signs.some(sign => nearSegment(x, z, sign.approach, sign.position, radius + 3))) {
      removed.add(spot);
    }
  }
  return removed;
}

function nearSegment(x: number, z: number, a: Point2, b: Point2, radius: number) {
  if (x < Math.min(a[0], b[0]) - radius || x > Math.max(a[0], b[0]) + radius ||
      z < Math.min(a[1], b[1]) - radius || z > Math.max(a[1], b[1]) + radius) return false;
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return (x - a[0] - t * dx) ** 2 + (z - a[1] - t * dz) ** 2 <= radius * radius;
}

/** Deterministic world-space roots. The two planting bands follow arc length continuously through bends.
 * 'hill' is the same Shoushan canopy as decorateCampus; 'coast' is the existing low shrub geometry. */
export function planTrailVegetation(
  trails: readonly ContextRoad[], context: Context, signs: readonly Point2[],
  ground: (x: number, z: number) => number | undefined,
  routeDistance?: (x: number, z: number) => number, exclusionSegments: readonly Segment[] = [],
): TreeSpot[] {
  const spots: TreeSpot[] = [];
  const roadSegments = context.roads.flatMap(road => road.points.slice(1).map((b, i) => ({
    a: road.points[i], b, halfWidth: road.width / 2,
  })));
  const buildings = [...context.background, ...context.landmarks].map(({ polygon }) => ({
    polygon,
    minX: Math.min(...polygon.map(p => p[0])), maxX: Math.max(...polygon.map(p => p[0])),
    minZ: Math.min(...polygon.map(p => p[1])), maxZ: Math.max(...polygon.map(p => p[1])),
  }));
  let seed = 190713;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  function plant(x: number, z: number, f: Plant, s: number, radius: number) {
    if (signs.some(p => Math.hypot(x - p[0], z - p[1]) < radius + 3)) return;
    if (exclusionSegments.some(([a, b]) => nearSegment(x, z, a, b, radius + .45))) return;
    if (roadSegments.some(({ a, b, halfWidth }) => nearSegment(x, z, a, b, radius + halfWidth + .5))) return;
    for (const { polygon, minX, maxX, minZ, maxZ } of buildings) {
      if (x < minX - radius || x > maxX + radius || z < minZ - radius || z > maxZ + radius) continue;
      if (inside([x, z], polygon) ||
          polygon.some((a, i) => nearSegment(x, z, a, polygon[(i + 1) % polygon.length], radius))) return;
    }
    if (routeDistance && routeDistance(x, z) < radius + 1) return;
    const y = ground(x, z);
    if (y === undefined || !Number.isFinite(y)) return;
    spots.push({ x, y, z, s, f });
  }

  for (const trail of trails) {
    for (const side of [-1, 1]) {
      for (const family of ['hill', 'coast'] as const) {
        let next = 3 + random() * 9;
        for (let i = 1; i < trail.points.length; i++) {
          const [ax, az] = trail.points[i - 1], [bx, bz] = trail.points[i];
          const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
          while (next < length) {
            const scale = family === 'hill' ? 1.0 + .65 * random() : .70 + .50 * random();
            const radius = crownRadius(family, scale);
            const offset = side * (trail.width / 2 + radius + 1.4 + random() * 5);
            plant(ax + (next * dx - offset * dz) / length,
                  az + (next * dz + offset * dx) / length, family, scale, radius);
            next += 13 + random() * 7;
          }
          next -= length;
        }
      }
    }
  }
  return spots;
}

export function buildTrailVegetation(spots: TreeSpot[]) {
  // Both 640 m plant-family batches can be culled independently along the trail.
  const group = buildTrees(spots, .5, false, 640);
  group.name = 'Backhill trail vegetation';
  group.userData.terrainSeated = true;
  // artObstacles reads the family prefix and uses the whole name as collider ID.
  for (const mesh of group.children) mesh.name += ' backhill';
  return group;
}
