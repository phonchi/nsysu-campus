import * as T from 'three';
import type {Point2} from '../walk-types';
import type {WaterRouteSpec,WaterBodySpec,WaterDecision,P3,WaterAvatarFrame} from '../world/v12-types';
import type {ReturnDomain,SeaExtras,WaterRouteV14,WaterSpeeds} from '../world/water-v14-types';
import {inside,nearestOnPolygon,distance,motionDt} from './v12-geometry';
import {accelerateWater,isPaddedSoftZone,sailWind,sweepWater,waterSegmentVisible} from './water-motion-v14';

export class WatercraftRuntime {
 route?: WaterRouteSpec | WaterRouteV14;
 water?: WaterBodySpec;
 domain?: ReturnDomain;
 readonly position = new T.Vector3();
 heading = 0;
 speed = 0;
 actualSpeed = 0;
 sprinting = false;
 stamina = 1;
 heel = 0;
 windLabel: '順風' | '橫風' | '逆風' = '逆風';
 private exhausted = false;
 private soft: Point2[][] = [];
 private hard: Point2[][] = [];
 private speeds?: WaterSpeeds;

 rent(route: WaterRouteSpec | WaterRouteV14, water: WaterBodySpec, from: P3, decision: WaterDecision, extras?: SeaExtras) {
  if (this.route || !decision.allowed || distance(from,route.launchPoint) > 4 || !route.waypoints.length) return false;
  let spawn = route.waypoints[0];
  if ('dock' in route) {
   const domain = extras?.returnGraph?.domains.find(d => d.id === route.craft);
   if (!domain || !extras || (route.craft === 'sail' && !extras.wind) ||
       !waterSegmentVisible(route.spawn,route.spawn,domain)) return false;
   const softRings = extras.softZones.filter(z => z.crafts.includes(route.craft)).map(z => z.polygon);
   for (const hole of domain.exclusions) {
    (isPaddedSoftZone(hole,softRings) ? this.soft : this.hard).push(hole);
   }
   this.domain = domain;
   this.speeds = extras.speeds;
   spawn = route.spawn;
   const next = route.waypoints[1];
   if (next) this.heading = Math.atan2(spawn[0] - next[0], spawn[1] - next[1]);
  }
  this.route = route;
  this.water = water;
  this.position.set(spawn[0],water.surfaceY,spawn[1]);
  return true;
 }

 update(dt: number, direction: T.Vector3, decision: WaterDecision, running = false, windFromDeg = 0): 'recall' | undefined {
  if (!this.route || !this.water) return;
  if (!decision.allowed) return 'recall';
  dt = motionDt(dt);
  if (!this.domain || !this.speeds) return this.legacyUpdate(dt,direction);
  if (dt <= 0) return;
  const magnitude = Math.min(1, Math.hypot(direction.x,direction.z));
  const targetYaw = magnitude > .001 ? Math.atan2(-direction.x,-direction.z) : this.heading;
  const craft = this.route.craft, config = this.speeds[craft];
  // Small steering increments follow a curved course at low frame rates. Each increment
  // sweeps its entire length, even when the input or a wind change causes a sharp turn.
  const count = Math.max(1,Math.ceil(dt*60 - 1e-9)), step = dt/count;
  let distanceMoved = 0;
  for (let i=0; i<count; i++) {
   const delta = Math.atan2(Math.sin(targetYaw - this.heading), Math.cos(targetYaw - this.heading));
   const limit = config.turnDegPerS * Math.PI / 180 * step;
   const turn = T.MathUtils.clamp(delta,-limit,limit);
   const midYaw = this.heading + turn/2;
   this.heading += turn;
   let targetSpeed: number;
   if (craft === 'sail') {
    const wind = sailWind(midYaw,windFromDeg,this.speeds.sail);
    const final = sailWind(this.heading,windFromDeg,this.speeds.sail);
    this.heel = final.heel;
    this.windLabel = final.label;
    targetSpeed = wind.speed;
   } else {
    this.sprinting = running && magnitude > .001 && !this.exhausted;
    const {drainS,refillS} = this.speeds.craftSprint;
    if (this.sprinting) {
     this.stamina = Math.max(0,this.stamina - step/drainS);
     if (this.stamina < 1e-9) { this.stamina = 0; this.exhausted = true; }
    } else {
     this.stamina = Math.min(1,this.stamina + step/refillS);
     if (this.stamina >= 1 - 1e-9) { this.stamina = 1; this.exhausted = false; }
    }
    targetSpeed = this.sprinting ? this.speeds[craft].sprint : this.speeds[craft].cruise;
    if (this.exhausted) this.sprinting = false;
   }
   const move = accelerateWater(this.speed,targetSpeed*magnitude,config.tauS,step);
   this.speed = move.speed;
   if (move.distance <= 0) continue;
   const start: Point2 = [this.position.x,this.position.z];
   const end: Point2 = [start[0]-Math.sin(midYaw)*move.distance,start[1]-Math.cos(midYaw)*move.distance];
   const result = sweepWater(start,end,this.domain.region,this.soft,this.hard);
   distanceMoved += Math.hypot(result.position[0]-start[0],result.position[1]-start[1]);
   this.position.set(result.position[0],this.water.surfaceY,result.position[1]);
   if (result.recall) return 'recall';
  }
  this.actualSpeed = distanceMoved/dt;
 }

 private legacyUpdate(dt: number,direction: T.Vector3): 'recall' | undefined {
  const route = this.route!, water = this.water!;
  const dir = direction.clone().setY(0).clampLength(0,1), cruise = route.craft === 'sup' ? 2.1 : 2.8;
  const next = this.position.clone().addScaledVector(dir,cruise*dt);
  if (inside([next.x,next.z],route.corridor)) this.position.copy(next);
  else {
   const p = nearestOnPolygon([next.x,next.z],route.corridor);
   this.position.set(p[0],water.surfaceY,p[1]);
  }
  if (route.exclusions.some(poly => inside([this.position.x,this.position.z],poly))) return 'recall';
  if (dir.lengthSq()>.01) this.heading = Math.atan2(-dir.x,-dir.z);
  this.actualSpeed = this.speed = cruise*dir.length();
 }

 returnToShore(fast = false): P3 | undefined {
  const route = this.route;
  if (!route) return;
  const dock = 'dock' in route ? route.dock : undefined;
  const trigger = dock?.water ?? route.returnPoint;
  if (!fast && Math.hypot(this.position.x-trigger[0], this.position.z-trigger[2]) > (dock ? 3 : 15)) return;
  this.clear();
  return [...(dock?.shore ?? route.returnPoint)];
 }

 get frame(): WaterAvatarFrame | undefined {
  const craft = this.route?.craft;
  if (!craft) return;
  if (craft === 'sail') {
   // Helm anchor from README-v12.json in the boat's +Z-forward model coordinates.
   // Apply roll then yaw, matching craftGroup's YXZ rotation.
   const rollX = .35*Math.cos(this.heel) - .4*Math.sin(this.heel);
   const rollY = .35*Math.sin(this.heel) + .4*Math.cos(this.heel);
   const yaw = this.heading + Math.PI;
   return { renderRootWorld: [this.position.x + rollX*Math.cos(yaw) - 1.2*Math.sin(yaw),
    this.position.y + rollY, this.position.z - rollX*Math.sin(yaw) - 1.2*Math.cos(yaw)], heading:this.heading, clip:'Sit' };
  }
  return { renderRootWorld:[this.position.x,this.position.y+(craft==='sup'?.13:.22),this.position.z],
   heading:this.heading,clip:craft==='sup'?'PaddleStand':'PaddleSit' };
 }

 clear() {
  this.route = undefined;
  this.water = undefined;
  this.domain = undefined;
  this.speeds = undefined;
  this.soft = [];
  this.hard = [];
  this.heel = this.speed = this.actualSpeed = 0;
  this.exhausted = this.sprinting = false;
  this.stamina = 1;
  this.windLabel = '逆風';
 }
}
/** Apply after the mixer; asset axes and grip segment come from README-v12.json. */
export function attachPaddle(paddle:T.Object3D,left:T.Object3D,right:T.Object3D,parent:T.Object3D,craft:'sup'|'kayak'){
 parent.updateWorldMatrix(true,false);left.updateWorldMatrix(true,false);right.updateWorldMatrix(true,false);
 const l=parent.worldToLocal(left.getWorldPosition(new T.Vector3())),r=parent.worldToLocal(right.getWorldPosition(new T.Vector3())),axis=l.clone().sub(r).normalize();
 paddle.quaternion.setFromUnitVectors(craft==='sup'?new T.Vector3(0,1,0):new T.Vector3(1,0,0),axis);
 if(craft==='sup')paddle.position.copy(r).addScaledVector(axis,-1.05);else paddle.position.copy(l).add(r).multiplyScalar(.5);
}
