import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as T from 'three';
import type { CampusStructure, Point2 } from '../src/walk-types';
import { OutdoorRoutes } from '../src/walk/route';
import { RapierController, initPhysics } from '../src/walk/controller';
import { followRoute, planRoute, validateRoutes } from '../src/walk/autopilot';
import { ObstacleField } from '../src/walk/obstacles';
import { overlappingTrailTrees } from '../src/world/backhill-vegetation';
import type { TreeSpot } from '../src/render/foliage';
import { BackhillTrail } from '../src/world/backhill-trail';
import { loadTerrain } from './terrain-fixture';

const read = (path: string) => JSON.parse(readFileSync('public/data/' + path, 'utf8'));
const graph = read('walkthrough/outdoor-graph.json');
const context = (read('walkthrough/campus-structure.json') as CampusStructure).context;
const card = read('campus-info.json').buildings['backhill-trail'];
const terrain = loadTerrain();
const ground = (x: number, z: number) => terrain.heightAt(x, z);
const foot = ([x,z]: Point2) => new T.Vector3(x, ground(x,z), z);
const field = new ObstacleField();
let trail: BackhillTrail, blockers: RapierController, gateWorld: RapierController;
let gate: T.Vector3, across: T.Vector3, outward: T.Vector3;

beforeAll(async () => {
  // Only canvas paint calls are stubbed. Meshes, shader materials, instance matrices and colliders are real.
  const paint = { save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, ellipse() {}, fill() {},
    stroke() {}, moveTo() {}, lineTo() {}, arc() {}, fillRect() {}, fillText() {},
    measureText: (s: string) => ({ width: 26 * [...s].length }) };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => paint }) });
  try { trail = new BackhillTrail(context, terrain); }
  finally { vi.unstubAllGlobals(); }
  field.add(trail.obstacles);
  await initPhysics();
  blockers = new RapierController(new T.Group());
  blockers.addObstacles(trail.obstacles);
  const gateSegment = trail.layout.barriers.find(b => b.kind === 'gate')!;
  gate = foot(gateSegment.a).lerp(foot(gateSegment.b), .5);
  across = foot(gateSegment.b).sub(foot(gateSegment.a)).setY(0).normalize();
  outward = foot(trail.layout.wallTrail.at(-1)!).sub(foot(trail.layout.wallTrail.at(-2)!)).setY(0).normalize();
  const patch = terrain.mesh([gate.x-18,gate.z-18,gate.x+18,gate.z+18]);
  gateWorld = new RapierController(new T.Mesh(patch)); patch.dispose();
  gateWorld.addObstacles(trail.obstacles);
});

afterAll(() => { blockers?.dispose(); gateWorld?.dispose(); });

describe('backhill trail', () => {
  it('keeps every existing graph edge clear and guides from both trailheads to the searchable card', () => {
    const routes = new OutdoorRoutes(graph);
    const removed = validateRoutes(routes, (a,b,r) => blockers.sweep(a,b,r), ground);
    expect(removed).toBe(0);
    const id = 'backhill-trail', entry = routes.anchor(id)!;
    expect(routes.label(id)).toContain('情人道'); expect(routes.label(id)).toContain('萬里長城');
    expect(card.poi.approach).toEqual(graph.nodes[graph.anchors[id].node].p);
    expect(read('campus-map.json').campusPlaces.find((p: {id:string}) => p.id === id)?.name).toBe(card.name);
    for (const start of [trail.signs.find(s=>s.id==='east-entry')!,trail.signs.find(s=>s.id==='gate')!]) {
      const from = new T.Vector3(...start.position);
      const route = planRoute(from,entry,undefined,routes);
      expect(route.length).toBeGreaterThan(2);
      expect(route.at(-1)!.distanceTo(entry)).toBeLessThan(.01);
      expect(route.slice(1).every((p,i)=>field.clear(route[i],p,.30))).toBe(true);
      if(start.id==='gate') expect(route.slice(1).reduce((sum,p,i)=>sum+p.distanceTo(route[i]),0)).toBeGreaterThan(1300);
    }
    const beyond = gate.clone().addScaledVector(outward, 5);
    beyond.y = ground(beyond.x,beyond.z);
    expect(routes.path(entry, beyond)).toEqual([]);
  });

  it('walks the mapped route from the gate to the card over the shipped terrain triangles', () => {
    const routes = new OutdoorRoutes(graph), goal = routes.anchor('backhill-trail')!;
    const start = new T.Vector3(...trail.signs.find(s => s.id === 'gate')!.position);
    const path = planRoute(start, goal, undefined, routes);
    // Keep only DEM cells beneath and either side of the path. These are the same
    // triangles used for the ground in buildWalkWorld; the rest of campus is irrelevant.
    const cells = new Set<number>(), {origin,cell,cols} = terrain.meta;
    const key = (x: number, z: number) => Math.floor((z-origin[1])/cell)*cols + Math.floor((x-origin[0])/cell);
    for(let i=1;i<path.length;i++) {
      const n = Math.max(1,Math.ceil(path[i-1].distanceTo(path[i])/cell));
      for(let j=0;j<=n;j++){
        const p = path[i-1].clone().lerp(path[i],j/n), k = key(p.x,p.z);
        for(let z=-2;z<=2;z++) for(let x=-2;x<=2;x++) cells.add(k+z*cols+x);
      }
    }
    const groundMesh = terrain.mesh([-585,-1030,340,-200], undefined, 1, [], (x,z) => cells.has(key(x,z)));
    const player = new RapierController(new T.Mesh(groundMesh));
    try {
      player.addObstacles(trail.obstacles); player.teleport(start);
      const direction = new T.Vector3(), dt = 1/15, speed = 5;
      let index = 0;
      for(let frame=0;frame<7000;frame++){
        const step = followRoute(path,index,player.position,direction,.34,speed*dt);
        if(step.arrived) break;
        index = step.index; player.step(direction,dt,false,speed*step.speedScale);
      }
      expect(player.position.distanceTo(goal), 'last waypoint '+index+' of '+path.length+' at '+player.position.toArray()).toBeLessThan(.55);
    } finally { player.dispose(); groundMesh.dispose(); }
  }, 15000);

  it('clears existing trees at new boards and on the trail without affecting distant trees', () => {
    const tree = ([x,z]: Point2): TreeSpot => ({x,z,y:ground(x,z),s:1.6,f:'hill'});
    const onBoard = tree(trail.layout.signs[0].position), onPath = tree(trail.layout.wallTrail[6]);
    const distant = tree([0,0]);
    const trees=[onBoard,onPath,distant];
    expect(overlappingTrailTrees(trees,context.roads)).toEqual(new Set([onBoard,onPath]));
    expect(overlappingTrailTrees(trees,[]).size).toBe(0);
  });

  it('places both entry boards and five cited readings within reach, with correctly oriented faces on each side', () => {
    expect(new Set(trail.signs.map(s=>s.id))).toEqual(new Set(['east-entry','west-entry','macaque','forest','limestone','boundary','no-feeding','gate']));
    const faces = trail.group.getObjectByName('Backhill two-sided printed signs') as T.Mesh;
    const p = faces.geometry.getAttribute('position'), uv = faces.geometry.getAttribute('uv');
    expect(p.count).toBe(trail.signs.length * 8);
    trail.signs.forEach((s,i)=>{
      const stand = new T.Vector3(...s.position), at = new T.Vector3(...s.face);
      expect(s.sources.length).toBeGreaterThan(0);
      expect(s.sources.every(ref=>ref.url.startsWith('https://'))).toBe(true);
      expect(field.clear(stand,stand,.34)).toBe(true);
      const dx=stand.x-at.x, dz=stand.z-at.z;
      expect(Math.hypot(dx,dz)).toBeLessThan(3.5);
      for(const dir of [0,1]){
        const first=i*8+dir*4, n=faces.geometry.getAttribute('normal');
        expect((n.getX(first)*dx+n.getZ(first)*dz)*(dir?-1:1)).toBeGreaterThan(0);
        const right=new T.Vector3().fromBufferAttribute(p,first+1).sub(new T.Vector3().fromBufferAttribute(p,first));
        expect(right.x*n.getZ(first)-right.z*n.getX(first)).toBeGreaterThan(0);
        expect(uv.getX(first+1)).toBeGreaterThan(uv.getX(first));
      }
    });
    expect(trail.signs.find(s=>s.id==='gate')?.title).toBe('校界・前方軍事管制區　請勿進入');
  });

  it('stops body-height Rapier sweeps along the wall, through the gate and around its ends', () => {
    for(const segment of trail.layout.barriers){
      const a=foot(segment.a), b=foot(segment.b), normal=b.clone().sub(a).setY(0).normalize();
      normal.set(-normal.z,0,normal.x);
      const length=a.distanceTo(b), samples=Math.max(2,Math.ceil(length/1.8));
      for(let i=0;i<=samples;i++){
        const at=a.clone().lerp(b,i/samples);
        const from=at.clone().addScaledVector(normal,-1), to=at.clone().addScaledVector(normal,1);
        from.y=to.y=ground(at.x,at.z)+.9;
        expect(blockers.sweep(from,to,.28)).toBeLessThan(1.5);
      }
    }
    const wings=trail.layout.barriers.filter(b=>b.kind==='wing');
    expect(wings).toHaveLength(2);
    expect(wings[0].a).toEqual(trail.layout.barriers[0].a);
    expect(wings[1].a).toEqual(trail.layout.barriers.find(b=>b.kind==='gate')!.b);
  });

  it('stops a jumping player at the closed gate on the shipped DEM', () => {
    for(const offset of [-2,0,2]){
      const start=gate.clone().addScaledVector(across,offset).addScaledVector(outward,-2.1);
      start.y=ground(start.x,start.z)+.04; gateWorld.teleport(start);
      for(let i=0;i<36;i++) gateWorld.step(new T.Vector3(),1/60,false);
      for(let i=0;i<100;i++) gateWorld.step(outward,1/60,i===11);
      const advance=gateWorld.position.clone().sub(start).dot(outward);
      expect(advance).toBeGreaterThan(.5);
      expect(gateWorld.position.clone().sub(gate).dot(outward)).toBeLessThan(-.20);
    }
  });

  it('fits the tier-C budget with all signs, fence and vegetation visible', () => {
    let calls=0, triangles=0, plants=0;
    trail.group.traverse(o=>{
      if(!(o instanceof T.Mesh)) return;
      expect(Array.isArray(o.material)).toBe(false);
      expect(o.castShadow).toBe(false);
      const count=o instanceof T.InstancedMesh ? o.count : 1;
      triangles+=(o.geometry.index?.count??o.geometry.getAttribute('position').count)/3*count;
      calls++;
      if(o.name.startsWith('Tree crowns ')) plants+=count;
    });
    expect(plants).toBeGreaterThan(100); expect(calls).toBeLessThanOrEqual(15); expect(triangles).toBeLessThanOrEqual(22000);
    process.stdout.write(`Backhill static world: ${calls} calls, ${triangles} triangles, ${plants} plants, ${trail.obstacles.length} obstacles\n`);
  });
});
