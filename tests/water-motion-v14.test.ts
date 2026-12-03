import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, SkinnedMesh, Scene, Vector3 } from 'three';
import type { Point2 } from '../src/walk-types';
import type { P3, SportsData, WaterDecision } from '../src/world/v12-types';
import type { ReturnDomain, WaterCraft } from '../src/world/water-v14-types';
import type { RapierController } from '../src/walk/controller';
import { CameraRig } from '../src/walk/camera-rig';
import { loadRideAsset } from '../tools/ride-assets';
import { Avatar } from '../src/walk/avatar';
import { SwimRuntime } from '../src/walk/swim';
import { inside } from '../src/walk/v12-geometry';
import { WatercraftRuntime } from '../src/walk/watercraft';
import { TimedSports } from '../src/walk/sports-activity';
import { parseSeaExtras } from '../src/walk/water-v14-data';
import { sailWind, sweepWater, waterSegmentVisible } from '../src/walk/water-motion-v14';
import { parseV12, type V12Data } from '../src/walk/v12-data';
import { V12Runtime } from '../src/walk/v12-runtime';

const json = (name: string) => JSON.parse(readFileSync('public/data/' + name + '.json', 'utf8'));
const raw = json('sea');
const sea = parseV12('sea', raw) as NonNullable<V12Data['sea']>;
const extras = parseSeaExtras(raw);
const ocean = sea.waterBodies.find(w => w.kind === 'sea')!;
const allowed: WaterDecision = { allowed: true, recall: false, reasons: [] };
const north = new Vector3(0, 0, -1), west = new Vector3(-1, 0, 0), rest = new Vector3();
const xz = (position: Vector3): Point2 => [position.x, position.z];
const dockFor = (craft: WaterCraft) => extras.routes.find(r => r.craft === craft)!;
const graphFor = (actor: ReturnDomain['id']) => extras.returnGraph!.domains.find(d => d.id === actor)!;

function launch(craft: WaterCraft) {
  const boat = new WatercraftRuntime(), route = dockFor(craft);
  expect(boat.rent(route, ocean, route.dock.shore, allowed, extras)).toBe(true);
  expect(boat.position.toArray()).toEqual(route.dock.water);
  return boat;
}

function atSea() {
  const swimmer = new SwimRuntime(undefined, undefined, undefined, extras);
  const entry = extras.swim!.transfers[1];
  expect(swimmer.enter(ocean, entry.shore, allowed)).toBe(true);
  expect(swimmer.position.toArray()).toEqual(entry.water);
  return swimmer;
}

describe('W2 海泳與船具手感', () => {
  it('海泳衝刺以時間常數加速；30 與 60 fps 的距離、速度及體力相同', () => {
    function trace(fps: number) {
      const s = atSea(), startX = s.position.x, dt = 1 / fps;
      for (let i = 0; i < 2 * fps; ++i) s.update(dt, west, allowed, false, true);
      return { distance: startX - s.position.x, speed: s.speed, stamina: s.stamina };
    }
    const { sprint, tauS } = extras.speeds.swimSea;
    const a = trace(30), b = trace(60);
    expect(a.speed).toBeCloseTo(sprint * (1 - Math.exp(-2 / tauS)), 4);
    expect(a.distance).toBeCloseTo(sprint * (2 - tauS * (1 - Math.exp(-2 / tauS))), 3);
    expect(a.stamina).toBeCloseTo(1 - 2 / 45, 5);
    expect(a.distance).toBeCloseTo(b.distance, 4);
    expect(a.stamina).toBeCloseTo(b.stamina, 5);
  });

  it('海泳巡航獨立扣體力；由靜止開始踩水，滿兩秒後才回復', () => {
    const s = atSea();
    for (let i = 0; i < 120; ++i) s.update(1 / 60, west, allowed);
    expect(s.stamina).toBeCloseTo(1 - 2 / 240, 5);
    const treading = atSea();
    treading.stamina = .5;
    for (let i = 0; i < 120; ++i) treading.update(1 / 60, rest, allowed);
    expect(treading.stamina).toBeCloseTo(.5, 4);
    for (let i = 0; i < 120; ++i) treading.update(1 / 60, rest, allowed);
    expect(treading.stamina).toBeCloseTo(.5 + 2 / 40, 4);
  });

  it.each(['sup', 'kayak'] as const)('%s 船身轉向有上限，位移沿船頭；快槳十二秒後回巡航，再攢回體力', craft => {
    function trace(fps: number) {
      const boat = launch(craft);
      boat.position.set(-550, ocean.surfaceY, -95);
      boat.heading = 0;
      for (let i = 0; i < fps; ++i) boat.update(1 / fps, north, allowed, true);
      const start = boat.position.clone();
      for (let i = 0; i < fps / 6; ++i) boat.update(1 / fps, west, allowed, true);
      expect(boat.heading).toBeCloseTo(extras.speeds[craft].turnDegPerS * Math.PI / (180 * 6), 4);
      expect(boat.position.x).toBeLessThan(start.x);
      expect(boat.position.z).toBeLessThan(start.z);
      return boat;
    }
    const a = trace(30), b = trace(60);
    expect(a.position.distanceTo(b.position)).toBeLessThan(.035);
    expect(a.speed).toBeCloseTo(b.speed, 4);
    expect(a.stamina).toBeCloseTo(1 - (1 + 1 / 6) / 12, 4);

    const boat = launch(craft);
    boat.position.set(-550, ocean.surfaceY, -90);
    for (let i = 0; i < 12 * 60; ++i) boat.update(1 / 60, north, allowed, true);
    expect(boat.stamina).toBeCloseTo(0, 4);
    for (let i = 0; i < 8 * 60; ++i) boat.update(1 / 60, rest, allowed, false);
    expect(boat.stamina).toBeCloseTo(1, 4);
    expect(boat.route?.craft).toBe(craft);
  });

  it('Laser 轉舵穿過各來風角時，30 與 60 fps 走同一航線', () => {
    function trace(fps:number) {
      const boat=launch('sail');
      boat.position.set(-700,ocean.surfaceY,-100); boat.heading=Math.PI;
      for(const direction of [west,north,rest]){
        for(let i=0;i<fps;i++)boat.update(1/fps,direction,allowed,false,90);
      }
      return boat;
    }
    const slow=trace(30),fast=trace(60);
    expect(slow.position.distanceTo(fast.position)).toBeLessThan(.001);
    expect(slow.heading).toBeCloseTo(fast.heading,6);
    expect(slow.speed).toBeCloseTo(fast.speed,6);
    expect(slow.heel).toBeCloseTo(fast.heel,6);
  });

  it('北風下的 Laser 順／橫／逆風分別為 9／7／2.5 m/s，乘坐時不消耗快槳體力', () => {
    const speeds = extras.speeds.sail;
    expect(sailWind(Math.PI, 0, speeds).speed).toBeCloseTo(9);
    expect(sailWind(Math.PI / 2, 0, speeds).speed).toBeCloseTo(7);
    expect(sailWind(Math.PI / 4, 0, speeds).speed).toBeCloseTo(2.5);
    expect(sailWind(0, 0, speeds).speed).toBeCloseTo(2.5);
    const boat = launch('sail');
    boat.position.set(-700, ocean.surfaceY, 0);
    boat.heading = Math.PI / 2;
    for (let i = 0; i < 5 * 60; ++i) boat.update(1 / 60, west, allowed, true, 0);
    expect(boat.speed).toBeCloseTo(7 * (1 - Math.exp(-5 / speeds.tauS)), 3);
    expect(boat.stamina).toBe(1);
    expect(boat.windLabel).toContain('橫');
    expect(boat.frame?.clip).toBe('Sit');
    expect(Math.abs(boat.heel)).toBeGreaterThan(0);
    expect(Math.abs(boat.heel)).toBeLessThanOrEqual(7 * Math.PI / 180 + 1e-8);
  });
});

function box(x0: number, z0: number, x1: number, z1: number): Point2[] {
  return [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
}

describe('整段掃描', () => {
  const region = box(-5, -5, 5, 5), thin = box(-.025, -4, .025, 4);
  it('以 0.25 秒、8.2 m/s 穿越窄帶，兩端都合法仍須在第一次接觸處召回／滑行', () => {
    const a: Point2 = [-1, 0], b: Point2 = [-1 + .25 * 8.2, .5];
    const hard = sweepWater(a, b, region, [], [thin]);
    expect(hard.recall).toBe(true);
    expect(hard.position[0]).toBeLessThanOrEqual(-.025 + 1e-6);
    const soft = sweepWater(a, b, region, [thin], []);
    expect(soft.recall).toBe(false);
    expect(soft.position[0]).toBeCloseTo(-.025, 3);
    expect(soft.position[1]).toBeCloseTo(.5, 3);
    const outer = sweepWater([4.5, 0], [5.5, 1], region, [], []);
    expect(outer.recall).toBe(false);
    expect(outer.position[0]).toBeCloseTo(5, 3);
    expect(outer.position[1]).toBeCloseTo(1, 3);
  });
  it.each(['soft', 'hard'] as const)('槳艇 update(.25) 依有效域的 %s 窄帶選擇滑行或召回', kind => {
    const craft = 'kayak', east = new Vector3(1, 0, 0);
    const wall = box(-550.025, -115, -549.975, -85);
    const route = {...dockFor(craft), exclusions: kind === 'hard' ? [wall] : []};
    const original = graphFor(craft);
    const domain = {...original, exclusions: [wall]};
    const data = {
      ...extras,
      softZones: kind === 'soft' ? [{...extras.softZones[0], polygon: wall}] : [],
      returnGraph: {...extras.returnGraph!, domains: [domain]},
    };
    const boat = new WatercraftRuntime();
    expect(boat.rent(route, ocean, route.dock.shore, allowed, data)).toBe(true);
    boat.position.set(-595, ocean.surfaceY, -100);
    boat.heading = -Math.PI / 2;
    for (let i = 0; i < 60; ++i) boat.update(1 / 30, east, allowed, true);
    boat.position.x = -550.8;
    const result = boat.update(.25, east, allowed, true);
    expect(result).toBe(kind === 'hard' ? 'recall' : undefined);
    expect(boat.position.x).toBeGreaterThan(-550.8);
    expect(boat.position.x).toBeLessThanOrEqual(-550.025 + 1e-6);
  });
});

describe('返航與安全轉場', () => {
  it.each(['swim', 'sup', 'kayak', 'sail'] as const)('%s 從東西南北端均能沿本活動的圖回到合法岸端', actor => {
    const domain = graphFor(actor);
    const extremes = new Set([[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, z]) =>
      domain.nodes.reduce((a, b) => x * (a.p[0] - b.p[0]) + z * (a.p[1] - b.p[1]) > 0 ? a : b)));
    for (const start of extremes) {
      const swimmer = new SwimRuntime(undefined, undefined, undefined, extras);
      swimmer.adoptForRescue(ocean, [start.p[0], ocean.surfaceY, start.p[1]], domain);
      expect(swimmer.phase).toBe('rescue');
      let arrived: P3 | undefined;
      for (let step = 0; step < 44 && !swimmer.needsFade && !arrived; ++step) {
        const before = swimmer.position.clone();
        arrived = swimmer.update(.25, rest, allowed);
        if (!arrived) {
          expect(swimmer.position.distanceTo(before)).toBeLessThanOrEqual(13 * .25 + 1e-7);
          const here = xz(swimmer.position);
          expect(waterSegmentVisible(here, here, domain)).toBe(true);
        }
      }
      if (!arrived) {
        expect(swimmer.needsFade).toBe(true);
        arrived = swimmer.update(.1, rest, allowed, false, false, true);
      }
      const landings = domain.nodes.filter(n => n.next === null).map(n => n.landing);
      expect(landings).toContainEqual(arrived);
      expect(swimmer.phase).toBe('dry');
    }
  });

  it('船心起於泳圈內 5 m 時投影至外擴邊界外半公尺再拖行', () => {
    const s=new SwimRuntime(undefined,undefined,undefined,extras), domain=graphFor('kayak');
    expect(inside([-472,110],extras.swim!.polygon)).toBe(true);
    s.adoptForRescue(ocean,[-472,ocean.surfaceY,110],domain); // swim west edge x=-477
    expect(s.update(0,rest,allowed)).toBeUndefined();
    expect(s.position.x).toBeCloseTo(-480.5,5);
    expect(waterSegmentVisible(xz(s.position),xz(s.position),domain)).toBe(true);
    expect(s.needsFade).toBe(false);
  });

  it('起於航區外的 hazard 內 5 m 時改走安全淡出，岸端被占則等待', () => {
    const hazard=extras.hazards.find(h=>h.id==='north-breakwater')!.polygon;
    const [a,b]=hazard, dx=b[0]-a[0], dz=b[1]-a[1], len=Math.hypot(dx,dz);
    // The polygon runs east-to-west here; its interior is south of the edge.
    const x=(a[0]+b[0])/2+5*dz/len, z=(a[1]+b[1])/2-5*dx/len;
    expect(inside([x,z],hazard)).toBe(true);
    let free=true;
    const s=new SwimRuntime(undefined,()=>free,undefined,extras);
    s.adoptForRescue(ocean,[x,ocean.surfaceY,z],graphFor('kayak'));
    expect(s.update(0,rest,allowed)).toBeUndefined();
    expect(s.needsFade).toBe(true);
    free=false;
    expect(s.update(.25,rest,allowed,false,false,true)).toBeUndefined();
    free=true;
    expect(s.update(.25,rest,allowed,false,false,true)).toEqual(dockFor('kayak').dock.shore);
  });
  it('救援從賽區西側繞回碼頭，前十秒不抄過賽區的直線捷徑', () => {
    const domain = graphFor('kayak'), start: Point2 = [-618, 204];
    const water = dockFor('kayak').dock.water;
    expect(waterSegmentVisible(start, start, domain)).toBe(true);
    expect(waterSegmentVisible(start, [water[0], water[2]], domain)).toBe(false);
    const swimmer = new SwimRuntime(undefined, undefined, undefined, extras);
    swimmer.adoptForRescue(ocean, [start[0], ocean.surfaceY, start[1]], domain);
    let length = 0;
    for (let i = 0; i < 80; ++i) {
      const before = swimmer.position.clone();
      expect(swimmer.update(.125, rest, allowed)).toBeUndefined();
      length += swimmer.position.distanceTo(before);
      const here = xz(swimmer.position);
      expect(waterSegmentVisible(here, here, domain)).toBe(true);
    }
    expect(length).toBeGreaterThan(100);
    expect(swimmer.needsFade).toBe(true);
  });

  it('最西側以 13 m/s 起拖，十秒後等待黑幕與可站立岸端，放行才完成', () => {
    let free = true;
    const whistle = vi.fn();
    const swimmer = new SwimRuntime(whistle, () => free, undefined, extras), domain = graphFor('sail');
    const origin: P3 = [-876, ocean.surfaceY, -450];
    swimmer.adoptForRescue(ocean, origin, domain);
    swimmer.update(.25, rest, allowed);
    expect(swimmer.position.distanceTo(new Vector3(...origin))).toBeCloseTo(13 * .25, 3);
    for (let i = 1; i < 39; ++i) swimmer.update(.25, rest, allowed);
    expect(swimmer.needsFade).toBe(false);
    swimmer.update(.25, rest, allowed);
    expect(swimmer.needsFade).toBe(true);
    expect(swimmer.update(.25, rest, allowed)).toBeUndefined();
    free = false;
    expect(swimmer.update(.25, rest, allowed, false, false, true)).toBeUndefined();
    expect(swimmer.phase).toBe('rescue');
    free = true;
    expect(swimmer.update(.25, rest, allowed, false, false, true)).toEqual(dockFor('sail').dock.shore);
    expect(swimmer.phase).toBe('dry');
    expect(whistle).toHaveBeenCalledTimes(1);
  });

  it('泳池按著衝刺仍是 1.65 m/s，原第四水道折返計時有效且保留既有較佳紀錄', () => {
    const swimmer = new SwimRuntime(undefined, undefined, undefined, extras);
    const pool = sea.waterBodies.find(w => w.id === 'pool-main')!;
    const race = (parseV12('sports', json('sports')) as SportsData).courses.find(c => c.waterId === pool.id)!;
    const oldRecord = '{"pool-50-return":54.5,"campus-run":150}';
    const storage = new Map([['habbit-sports-v12', oldRecord]]);
    const timer = new TimedSports({getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v)});
    expect(swimmer.enter(pool, pool.entryPoints[0], allowed)).toBe(true);
    swimmer.position.set(-248, pool.surfaceY, 439.65);
    expect(timer.start(race, swimmer.position.toArray())).toBe(true);
    const east = new Vector3(1, 0, 0), turnX = race.gates.find(g => g.id === 'turn')!.a[0];
    for (let i = 0; i < 65 * 30 && timer.course; i++) {
      const dir = timer.next < 2 ? west : east;
      swimmer.update(1 / 30, dir, allowed, true, true);
      timer.update(1 / 30, swimmer.position.toArray(), { kind: 'swim', waterId: pool.id });
      if (i === 29) expect(swimmer.position.x).toBeCloseTo(-248 - 1.65, 5);
    }
    const finishX = race.gates.find(g => g.id === 'finish')!.a[0];
    const idealTime = (Math.abs(-248 - turnX) + Math.abs(finishX - turnX)) / 1.65;
    expect(timer.result?.valid).toBe(true);
    expect(Math.abs(timer.result!.seconds - idealTime)).toBeLessThan(2 / 30);
    expect(storage.get('habbit-sports-v12')).toBe(oldRecord);
  });
});

it('跟船頭轉鏡，水上衝刺擴視角四度、拉遠 1.2 m，收槳後回到巡航鏡位', () => {
  const camera = new PerspectiveCamera(58, 1.6);
  const rig = new CameraRig(camera, (a, b) => a.distanceTo(b));
  const foot = new Vector3(-700, .2, 30);
  rig.setMode('follow');
  rig.yaw = 0;
  function frames(running: boolean, moving: boolean, yaw: number) {
    for (let i = 0; i < 4 * 60; ++i) rig.update(1 / 60, { foot, gait: 'water', running, moving,
      follow: {yaw, source: 'manual'} });
  }
  frames(false, true, Math.PI / 2);
  expect(Math.abs(rig.yaw - Math.PI / 2)).toBeLessThan(.06);
  const cruiseFov = camera.fov, cruiseArm = rig.arm;
  frames(true, true, Math.PI / 2);
  expect(camera.fov - cruiseFov).toBeCloseTo(4, 1);
  expect(rig.arm - cruiseArm).toBeCloseTo(1.2, 2);
  rig.locked = true;
  const lockedYaw = rig.yaw;
  frames(true, false, 0);
  expect(rig.yaw).toBe(lockedYaw);
  expect(camera.fov).toBeCloseTo(cruiseFov, 1);
  expect(rig.arm).toBeCloseTo(cruiseArm, 2);
});

afterEach(() => vi.unstubAllGlobals());

function elementStub() {
  return Object.assign(new EventTarget(), { className: '', hidden: false, dataset: {}, style: { opacity: '', setProperty() {} },
    textContent: '', setAttribute() {}, append() {}, remove() {}, querySelector() { return null; } });
}

function runtimeAt(start:P3) {
  const elements: ReturnType<typeof elementStub>[]=[];
  vi.stubGlobal('document', Object.assign(new EventTarget(), {createElement: () => {
    const el=elementStub(); elements.push(el); return el;
  }}));
  const avatar = new Avatar(), position = new Vector3(...start), epoch = vi.fn();
  const canStand=vi.fn(()=>true);
  const physics = { position, canStand, supportAt: (_x: number, _z: number, y: number) => y,
    carry: (foot: Vector3) => position.copy(foot) } as unknown as RapierController;
  const runtime = new V12Runtime({host: elementStub() as unknown as HTMLElement, scene: new Scene(),
    data: { sea, seaExtras: extras, issues: [] }, physics, avatar, asset: p => p, say: vi.fn(), cue: vi.fn(),
    modeChanged: vi.fn(), markDiscontinuity: epoch, params: new URLSearchParams('qa=1&qaWave=.5&qaWind=0')});
  function act(id: string) {
    const action = runtime.actions(position).find(a => a.id === 'v12:' + id);
    expect(action, id).toBeDefined();
    action!.run();
  }
  function tick(dir = rest, period:'day'|'night'='day', running=false, paused=false) {
    const foot = runtime.update(.125, dir, [], period, {kind: 'walk'}, paused, .125, running);
    if (foot) position.copy(foot);
  }
  return {runtime, position, epoch, canStand, act, tick, elements, dispose(){runtime.dispose(); avatar.dispose();}};
}

it('從器材架租帆船，在碼頭下水，一鍵回航受阻能重試；每次成功轉場只加一個 epoch', () => {
  const {runtime,position,epoch,canStand,act,tick,dispose,elements}=runtimeAt(extras.craftRack!.position);
  try {
    const rents = runtime.actions(position).filter(a => a.id.startsWith('v12:rent-')).map(a => a.id);
    expect(rents.sort()).toEqual(['v12:rent-kayak', 'v12:rent-sail', 'v12:rent-sup']);
    act('rent-sail');
    expect(epoch).not.toHaveBeenCalled();
    const dock = dockFor('sail').dock;
    position.fromArray(dock.shore);
    act('sail-loop');
    expect(runtime.mode).toMatchObject({ kind: 'watercraft', type: 'sail' });
    expect(xz(position)).toEqual([dock.water[0], dock.water[2]]);
    expect(epoch).toHaveBeenCalledTimes(1);
    runtime.craft.position.set(-700, ocean.surfaceY, 0);
    tick();
    expect(elements.find(el=>el.className==='walk-v12-status')?.textContent).toMatch(/↓ 北風・(橫風|逆風|順風)/);
    canStand.mockReturnValue(false);
    act('return-home');
    for (let i = 0; i < 8; ++i) tick();
    expect(runtime.mode.kind).toBe('watercraft');
    expect(epoch).toHaveBeenCalledTimes(1);
    canStand.mockReturnValue(true);
    act('return-home');
    for (let i = 0; i < 8; ++i) tick();
    expect(runtime.mode.kind).toBe('walk');
    expect(position.toArray()).toEqual(dock.shore);
    expect(epoch).toHaveBeenCalledTimes(2);
  } finally {
    dispose();
  }
});


it.each(['m','f'])('%s：實際 Sit 動畫的骨盆坐在舵位，物理腳點留在船中心', async body => {
  const glb = await loadRideAsset(`public/models/characters/student-${body}.glb`);
  const avatar = new Avatar(), boat = launch('sail');
  glb.scene.rotation.y = Math.PI;
  avatar.setModel(glb.scene, glb.animations);
  const seat = boat.frame!, deck = seat.renderRootWorld[1];
  avatar.externalPose = {position: seat.renderRootWorld, heading: seat.heading, clip: 'Sit'};
  const foot = boat.position.clone().add(new Vector3(0,.8,0));
  try {
    for (let i=0;i<30;i++) avatar.update(1/30,{foot,onGround:true,airborneFor:0,speed:0,intendedSpeed:0,jumped:false,runSpeed:7.2});
    let contact=Infinity;
    avatar.root.updateMatrixWorld(true);
    glb.scene.traverse(mesh=>{
      if (!(mesh instanceof SkinnedMesh)) return;
      const {skinIndex,skinWeight,position}=mesh.geometry.attributes;
      mesh.skeleton.update();
      for(let i=0;i<position.count;i++){
        const w=[0,1,2,3].map(j=>skinWeight.getComponent(i,j));
        const dominant=skinIndex.getComponent(i,w.indexOf(Math.max(...w)));
        if(mesh.skeleton.bones[dominant]?.name==='Hips'){
          const vertex=mesh.getVertexPosition(i,new Vector3()).applyMatrix4(mesh.matrixWorld);
          contact=Math.min(contact,vertex.y);
        }
      }
    });
    expect(contact-deck).toBeCloseTo(0,1);
    expect(xz(foot)).toEqual(xz(boat.position));
  } finally {avatar.dispose();}
});


it('在實際水端歸還，或切夜於十秒拖行後黑幕上岸；逐幀 carry 不改 epoch',()=>{
  const {runtime,position,epoch,act,tick,dispose,elements}=runtimeAt(extras.craftRack!.position);
  try{
    const route=dockFor('kayak');
    act('rent-kayak');position.fromArray(route.dock.shore);act(route.id);
    act('return-craft');
    expect(position.toArray()).toEqual(route.dock.shore);
    expect(epoch).toHaveBeenCalledTimes(2);
    position.fromArray(extras.craftRack!.position);act('rent-kayak');
    position.fromArray(route.dock.shore);act(route.id);
    runtime.craft.position.set(-818,ocean.surfaceY,75);
    tick(west,'day',true);
    expect(runtime.craft.sprinting).toBe(true);
    const start=runtime.craft.position.clone();
    tick(rest,'night');
    expect(runtime.swim.phase).toBe('rescue');
    expect(runtime.swim.position.equals(start)).toBe(true);
    for(let i=0;i<30;i++)tick(rest,'night',false,true);
    expect(runtime.swim.position.equals(start)).toBe(true);
    for(let i=0;i<80;i++)tick(rest,'night');
    expect(runtime.swim.needsFade).toBe(true);
    expect(epoch).toHaveBeenCalledTimes(3);
    tick(rest,'night');
    const fade=elements.find(el=>el.className==='walk-water-fade')!;
    expect(Number(fade.style.opacity)).toBeCloseTo(.5);
    tick(rest,'night');
    expect(Number(fade.style.opacity)).toBe(1);
    expect(position.toArray()).toEqual(route.dock.shore);
    expect(epoch).toHaveBeenCalledTimes(4);
    tick(rest,'night');tick(rest,'night');
    expect(fade.hidden).toBe(true);
  }finally{dispose();}
});
