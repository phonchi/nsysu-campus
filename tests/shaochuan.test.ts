import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Line3, LOD, Mesh, Raycaster, Vector3 } from 'three';
import { initPhysics, RapierController } from '../src/walk/controller';
import { shoreConstraint } from '../src/walk/shore-constraint';
import type { Point2 } from '../src/walk-types';
import { SHAOCHUAN_BRIDGE, SHAOCHUAN_EDGE_FENCE, SHAOCHUAN_GROUND, SHAOCHUAN_POCKET, SHAOCHUAN_RAILS, SHAOCHUAN_ROADS, SHAOCHUAN_CAMPUS_APPROACH } from '../src/world/shaochuan';
import { inPolygon } from '../src/world/terrain';
import { buildRuntimeWorld } from './world-fixture';

let terrain: ReturnType<typeof buildRuntimeWorld>['terrain'];
let physics: RapierController;
let display: ReturnType<typeof buildRuntimeWorld>['world']['display'];
const still = new Vector3();

beforeAll(async () => {
  const built = buildRuntimeWorld();
  terrain = built.terrain;
  display = built.world.display;
  display.updateWorldMatrix(true,true);
  await initPhysics();
  physics = new RapierController(built.world.collision);
  physics.constrain = shoreConstraint(terrain,(x,z,y)=>physics.supportAt(x,z,y));
}, 120_000);
afterAll(() => physics?.dispose());

function startAt([x, z]: Point2, y = terrain.heightAt(x, z)) {
  physics.teleport(new Vector3(x, y + .06, z));
  for (let i = 0; i < 12; i++) physics.step(still, 1/30, false);
  expect(physics.onGround, `starting support at ${x},${z}`).toBe(true);
}

// Each leg steers the same capsule onwards at normal outdoor speed. Corners
// follow the mapped roads, including the campus-side approach to the canal bridge.
function walkTo([x, z]: Point2) {
  const { position: p } = physics;
  const distance = () => Math.hypot(p.x - x, p.z - z);
  const budget = Math.ceil((distance() + 3) * 15);
  const direction = new Vector3();
  for (let frame = 0; frame < budget && distance() > .23; frame++) {
    direction.set(x - p.x, 0, z - p.z).normalize();
    physics.step(direction, 1/30, false, 3.6);
    if (physics.airborneFor > .75) break;
  }
  expect(distance(), `walking to (${x}, ${z}), stopped at (${p.toArray().map(n => n.toFixed(2)).join(', ')})`).toBeLessThan(.24);
}
function inPocket(p: Point2) {
  return SHAOCHUAN_POCKET.some(([outer, ...holes]) => inPolygon(p,outer) && !holes.some(hole => inPolygon(p,hole)));
}
function road(id: number | string) {
  const segment = SHAOCHUAN_ROADS.find(r => r.id === 'shaochuan-' + id);
  if (!segment) throw new Error(`Missing mapped road ${id}`);
  return segment.points;
}
function follow(points: Point2[]) { points.forEach(walkTo); }

function pathDistance([x,z]: Point2, points: readonly Point2[], closest?: Vector3) {
  const point = new Vector3(x,0,z), nearest = new Vector3(), segment = new Line3();
  let distance = Infinity;
  for (let i=1; i<points.length; i++) {
    segment.start.set(points[i-1][0],0,points[i-1][1]);
    segment.end.set(points[i][0],0,points[i][1]);
    const d = segment.closestPointToPoint(point,true,nearest).distanceTo(point);
    if (d < distance) {
      distance = d;
      closest?.copy(nearest);
    }
  }
  return distance;
}

const stepsFoot: Point2 = [46.17, 863.45];
const veranda: Point2 = [48.02, 859.68];

describe('哨船頭 walking loop', () => {
  it('walks from the ferry over the canal and climbs via 哨船街、安船街、安船街30巷 and 景觀步道 to the ground-floor arcade', () => {
    startAt([385,752]);
    const [west, east] = SHAOCHUAN_BRIDGE;
    follow([[374,752.8],[371,701],[368.5,687],east,west,[277,688],
      [276.46,712.56],[275,738],[274.5,748],[274.5,757],[277.31,770.72],[276.8,787.1],[275.8,799.8],[273.3,810],[268.4,823.5],[262.2,836.4],
      [238,874.9],[230.9,885.7], // west turn onto 安船街
      [222.7,827.1],[217,764.5],[213,763.8],[212.7,774.6],[181.6,763.1],[170.5,772.8],
      [158,781.7],[147.5,782.2],[144.9,784.6],[134.5,813.2], // 安船街30巷
      [118.6,795.6],[111.5,791.1],[105.5,790.5],[97.9,787.8],[96.5,779.6],[90.2,774],[73.7,771.7],
      [65.3,776.5],[57.6,778.5],[43.5,786.3],[41.2,793.5],[36.1,803.3],[33.1,811.8],
      [46.9,829.6],...road(205060858),...road('garden'),stepsFoot,veranda]);
    expect(physics.position.y).toBeCloseTo(26.75,1);
  }, 120_000);

  it('descends via 行人步道 and 哨船街 to the office, then climbs the historic trail back to the arcade', () => {
    const toGarden: Point2[] = [[118.586,795.624],[111.5,791.1],[105.5,790.5],...road(81160497).slice().reverse(),
      ...road(81160507).slice().reverse(),...road(61229239).slice(12),...road(205060858),...road('garden')];
    const toOffice: Point2[] = [...road('east-footpath'),...road(1332606340).slice().reverse(),...road(34048659).slice(3),
      [162.6,974],[160.7,977.3],[157.4,980.1],[154,981.5],[129.7,987],...road('office-gate').slice().reverse()];
    startAt(veranda,26.75);
    follow([stepsFoot,...toGarden.reverse(),...toOffice]);
    // Pass the southeast corner of OSM office way 263949136 (101.02, 967.38).
    walkTo([102.1,967]);
    expect(Math.hypot(physics.position.x - 101.02, physics.position.z - 967.38)).toBeLessThan(1.5);
    expect(physics.position.y).toBeLessThan(2);
    follow([...road(459137018).slice(2),...road(263949128).slice().reverse(),
      ...road('historic-trail').slice().reverse(),stepsFoot,veranda]);
    expect(physics.position.y).toBeCloseTo(26.75,1);
  }, 120_000);

  it('returns from the arcade by the campus hillside path to 蓮海路', () => {
    startAt(veranda,26.75);
    follow([stepsFoot,...SHAOCHUAN_CAMPUS_APPROACH.slice().reverse()]);
    expect(physics.position.z).toBeLessThan(700);
  }, 120_000);

  const hillsideTrips: {name:string; way:number; from:Point2; to:Point2}[] = [
    {name:'安船街30巷',way:81160515,from:[147.500,782.223],to:[137,772]},
    {name:'前英國領事館景觀步道',way:81160497,from:[90.175,773.996],to:[80,785]},
    {name:'蓮海路',way:239205293,from:[-34.442,879.782],to:[-19,880]},
  ];
  it.each(hillsideTrips)('walks off $name and up the open hillside', ({way,from,to}) => {
    expect(pathDistance(from,road(way))).toBeLessThan(.02);
    const clearance = Math.min(...SHAOCHUAN_ROADS.map(r=>pathDistance(to,r.points)-r.width/2));
    expect(clearance).toBeGreaterThan(10);
    expect(inPocket(to)).toBe(true);
    // At 0.5 m spacing a decorative rail crossing this walk would pass within
    // 0.25 m of a probe, even if somebody had removed just its collider.
    const intervals = Math.ceil(Math.hypot(to[0]-from[0],to[1]-from[1])/.5);
    const visibleBarriers = [...SHAOCHUAN_RAILS,...SHAOCHUAN_EDGE_FENCE];
    for (let i=0; i<=intervals; i++) {
      const t = i/intervals;
      const p:Point2 = [from[0]+t*(to[0]-from[0]),from[1]+t*(to[1]-from[1])];
      expect(Math.min(...visibleBarriers.map(line=>pathDistance(p,line)))).toBeGreaterThan(.25);
    }
    startAt(from);
    const startY = physics.position.y;
    walkTo(to);
    expect(physics.onGround).toBe(true);
    expect(physics.position.y-startY).toBeGreaterThan(.8);
    expect(physics.position.y).toBeCloseTo(terrain.heightAt(physics.position.x,physics.position.z),0);
  });

  it('supports every sampled square metre inside the pocket at DTM grade', () => {
    const [x0,z0,x1,z1] = SHAOCHUAN_GROUND;
    const missing: Point2[] = [];
    let sampled = 0;
    for (let z=z0+.5; z<z1; z++) for (let x=x0+.5; x<x1; x++) {
      if (!inPocket([x,z])) continue;
      sampled++;
      if (physics.supportAt(x,z,terrain.heightAt(x,z)) === undefined) missing.push([x,z]);
    }
    expect(sampled).toBeGreaterThan(24_846); // the original road ribbons covered this many grid centres
    expect(missing.slice(0,12), `${missing.length} unsupported grid points`).toEqual([]);
  }, 60_000);

  it('draws one 1 m terrain surface under the residence approach at close range', () => {
    const [x,z] = [45.18,864.39];
    const ray = new Raycaster(new Vector3(x,50,z),new Vector3(0,-1,0));
    const surface = display.getObjectByName('DEM terrain')!;
    const meshes: Mesh[] = [];
    surface.traverse(child => {
      if (!(child instanceof Mesh)) return;
      if (child.parent instanceof LOD && child !== child.parent.levels[0].object) return;
      meshes.push(child);
    });
    const hits = ray.intersectObjects(meshes,false);
    expect(hits).toHaveLength(1);
    const [hit] = hits;
    expect(hit.point.y).toBeCloseTo(terrain.heightAt(x,z),4);
    const mesh = hit.object as Mesh;
    const corners = [hit.face!.a,hit.face!.b,hit.face!.c].map(i => new Vector3()
      .fromBufferAttribute(mesh.geometry.attributes.position,i).applyMatrix4(mesh.matrixWorld));
    expect(Math.max(...corners.map(p => p.x))-Math.min(...corners.map(p => p.x))).toBeCloseTo(1,5);
    expect(Math.max(...corners.map(p => p.z))-Math.min(...corners.map(p => p.z))).toBeCloseTo(1,5);
  });

  const edges: {name:string; from:Point2; to:Point2; barrier:readonly Point2[][]; displayName:string}[] = [
    {name:'the sea coast',from:[-58,949],to:[-75,949],barrier:SHAOCHUAN_RAILS,displayName:'哨船頭步道欄杆'},
    {name:'the canal bank',from:[274,746],to:[288,746],barrier:SHAOCHUAN_RAILS,displayName:'哨船頭步道欄杆'},
    {name:'the steep hillside',from:[1.5,707.5],to:[1.5,714],barrier:SHAOCHUAN_RAILS,displayName:'哨船頭步道欄杆'},
    {name:'the dry southern map edge',from:[48,997],to:[48,1008],barrier:SHAOCHUAN_EDGE_FENCE,displayName:'哨船頭外緣石牆'},
  ];
  it.each(edges)('stops the walker at the marked boundary of $name', ({from,to,barrier,displayName}) => {
    expect(inPocket(from)).toBe(true);
    expect(inPocket(to)).toBe(false);
    startAt(from);
    const d = new Vector3(to[0]-from[0],0,to[1]-from[1]).normalize();
    for (let frame=0; frame<180; frame++) physics.step(d,1/30,false,3.6);
    const stopped:Point2 = [physics.position.x,physics.position.z];
    expect(Math.hypot(stopped[0]-from[0],stopped[1]-from[1])).toBeGreaterThan(.5);
    expect(inPocket(stopped)).toBe(true);
    expect(physics.onGround).toBe(true);
    const closest = new Vector3(), next = new Vector3();
    let distance = Infinity;
    for (const line of barrier) {
      const d = pathDistance(stopped,line,next);
      if (d < distance) { distance = d; closest.copy(next); }
    }
    expect(distance).toBeLessThan(.8);
    const markerMeshes: Mesh[] = [];
    display.traverse(child => {
      if (child instanceof LOD && child.name===displayName) {
        child.levels[0].object.traverse(part=>{ if (part instanceof Mesh) markerMeshes.push(part); });
      }
    });
    closest.y = terrain.heightAt(closest.x,closest.z)+2;
    const down = new Raycaster(closest,new Vector3(0,-1,0),0,2);
    expect(down.intersectObjects(markerMeshes,false).length,displayName).toBeGreaterThan(0);
  });

  it('crosses the dry northern seam in both directions, including the former guard at z=704', () => {
    for (const x of [0,240]) {
      startAt([x,698]);
      walkTo([x,710]);
      expect(inPocket([physics.position.x,physics.position.z])).toBe(true);
      walkTo([x,698]);
      expect(physics.position.y).toBeCloseTo(terrain.heightAt(physics.position.x,physics.position.z),0);
      expect(physics.onGround).toBe(true);
    }
  });

  it('climbs the front stairs and stops at the closed wall behind the arcade', () => {
    expect(inPocket(veranda)).toBe(true);
    expect(inPocket([49.62,856.40])).toBe(false); // residence front room
    expect(inPocket([84,957])).toBe(false); // office west wing
    startAt(stepsFoot);
    walkTo(veranda);
    expect(physics.position.y).toBeCloseTo(26.75,1);
    const inside = new Vector3(49.62,26.75,856.40);
    const direction = inside.clone().sub(physics.position).setY(0).normalize();
    for (let i=0; i<60; i++) physics.step(direction,1/30,false,3.6);
    expect(physics.position.y).toBeCloseTo(26.75,1);
    expect(physics.position.distanceTo(inside)).toBeGreaterThan(2.4);
    expect(physics.position.distanceTo(new Vector3(veranda[0],26.75,veranda[1]))).toBeGreaterThan(.4);
  });

  it.each(['residence','office'])('keeps the shipped consulate %s within its own 4,500-triangle budget', suffix => {
    const bytes = readFileSync(`public/models/landmarks/hamasen-consulate-${suffix}.glb`);
    const gltf = JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12))) as {
      meshes: {primitives: {indices?: number; attributes: {POSITION:number}; mode?: number}[]}[];
      accessors: {count:number}[];
    };
    expect(gltf.meshes).toHaveLength(1);
    let triangles = 0;
    for (const primitive of gltf.meshes[0].primitives) {
      expect(primitive.mode ?? 4).toBe(4);
      triangles += gltf.accessors[primitive.indices ?? primitive.attributes.POSITION].count / 3;
    }
    expect(triangles).toBeGreaterThan(0);
    expect(triangles).toBeLessThanOrEqual(4500);
  });
});
