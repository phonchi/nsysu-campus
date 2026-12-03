import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import type {V12Data} from './v12-data';
import type {CraftRack, SeaSwimDomain, WaterCraft, WaterRouteV14} from '../world/water-v14-types';
import type {JournalEntry} from '../story/quests';
import {WaterEvents, type WaterEventFrame} from './water-events';
import {WaterEventScene, waterEventHudLines} from './water-event-view';
import {WaterEventProgress} from './water-event-save';
import {dailyWindDirection} from './water-v14-data';

const CRAFT_NAMES = {sup:'SUP', kayak:'獨木舟', sail:'雷射型帆船'} as const;
const WIND_POINTS = ['北','東北','東','東南','南','西南','西','西北'];
// The arrow points downwind on a north-up compass; the name denotes where the wind comes from.
const WIND_ARROWS = ['↓','↙','←','↖','↑','↗','→','↘'];
import type {MotionMode,P3,SeaActivity,WaterBodySpec,WaterRouteSpec,WaterDecision,EquipmentSpec} from '../world/v12-types';
import type {Avatar} from './avatar';
import type {RapierController} from './controller';
import type {ActorBody,Obstacle} from './obstacles';
import {SeaPolicyClock,evaluateSea,waterReasons} from './water-policy';
import {SwimRuntime} from './swim';
import {WatercraftRuntime,attachPaddle} from './watercraft';
import {supportedStopPoint} from './bus';
import {BusService,busLineName,BUS_RIDE_SECONDS,type BusPhase} from './bus-call';
/** Calling/boarding reach around a stop's boarding point; covers the alighting points (≈5.5 m) so a
 * rider who just got off can call the bus back without walking. */
const BUS_REACH=6;
import {TimedSports,FitnessRuntime} from './sports-activity';
import {SailingShow} from '../world/sailing-show';
import {SEA_RENTAL_DISPLAY,SEA_RENTAL_SIGN,seaRentalFrame} from '../world/v12-surfaces';
import {inside,distance,nearestOnPolygon,SHORE_REACH,validLanding,motionDt} from './v12-geometry';
import {safe,makeDoorSign} from './hud';
import {disposeObject} from '../world/npc';
export interface V12Action {id:string;label:string;point:T.Vector3;run:()=>void;priority?:number}
export interface V12PresentationContext {
 readonly mode: MotionMode;
 readonly busPhase?: BusPhase;
 readonly busDestination?: string;
 readonly craft?: WaterCraft;
 readonly swimPhase?: SwimRuntime['phase'];
 readonly waterId?: string;
 readonly fitnessPortalId?: string;
 readonly interiorSceneId?: string;
 readonly equipmentKind?: EquipmentSpec['kind'];
 readonly surfActive?: boolean;
}
interface Dependencies {
 waterBusy?:(onShore:boolean)=>boolean;
 waterRecord?:(entry:Omit<JournalEntry,'at'>)=>void;
 waterStamp?:(id:string)=>void;
 markDiscontinuity?:()=>void;host:HTMLElement;scene:T.Scene;data:V12Data;physics:RapierController;avatar:Avatar;asset:(p:string)=>string;say:(s:string)=>void;cue:(id:string)=>void;modeChanged:()=>void;params:URLSearchParams;ground?:(x:number,z:number)=>number;
 /** Inside the 哈瑪星 street district: the Sizihwan beach wave line is not shown there. */
 inTown?:(x:number,z:number)=>boolean}
/** Runtime adapter owns optional modes; legacy walking remains the only other position writer. */
export class V12Runtime {
 readonly waterEvents?:WaterEvents;
 private readonly eventScene?:WaterEventScene;
 private readonly buoyBatches:T.InstancedMesh[]=[];
 private readonly waterProgress:WaterEventProgress;
 private eventsPaused=false;
 readonly group=new T.Group();readonly swim:SwimRuntime;readonly craft=new WatercraftRuntime();readonly bus?:BusService;readonly fitness:FitnessRuntime;readonly timer:TimedSports;readonly policy:SeaPolicyClock;
 private assets=new Map<string,T.Object3D>();private vehicles=new Map<string,T.Object3D>();private ride:HTMLDivElement;private lastRide='';private sailing?:SailingShow;private alive=true;private panel:HTMLDivElement;private status:HTMLDivElement;private lastPanel='';private rentals=new Set<string>();
 private craftGroup=new T.Group();private paddleGroup=new T.Group();private surfGroup=new T.Group();surfActive=false;private surfTime=0;
 private readonly routes:(WaterRouteSpec|WaterRouteV14)[];
 private readonly rack?:CraftRack;
 readonly seaSwim?:SeaSwimDomain;
 private fade:HTMLDivElement;
 private fadePhase?:'home'|'rescue'|'reveal';
 private fadeAlpha=0;
 private windDay=-1;
 private windFrom=0;
 private period:'day'|'sunset'|'night'='day';private visibility=()=>this.policy.update(this.period);
 constructor(private d:Dependencies){
  const extra=d.data.seaExtras, graphs=extra?.returnGraph?.domains;
  const routes=extra?.routes.filter(r=>graphs?.some(g=>g.id===r.craft)
    && extra.softZones.some(z=>z.kind==='regatta' && z.crafts.includes(r.craft))
    && (r.craft!=='sail' || extra.wind))??[];
  // Old cached data retains both v12 rentals. A partial v14 overlay only enables usable routes.
  this.seaSwim=graphs?.some(g=>g.id==='swim') ? extra?.swim : undefined;
  this.routes=routes.length || this.seaSwim ? routes : d.data.sea?.routes??[];
  this.rack=routes.length?extra?.craftRack:undefined;
  this.group.name='v12 水域與交通';d.scene.add(this.group);this.group.add(this.craftGroup,this.paddleGroup,this.surfGroup);
  this.policy=new SeaPolicyClock(d.params);this.swim=new SwimRuntime(()=>{d.cue('whistle');d.say('救生員吹哨召回，正沿救援路線返回岸上。');this.timer.invalidate('救援召回');
   this.waterEvents?.cancel(this.period==='night'?'night':!evaluateSea('swim',this.policy.conditions).allowed?'sea':'recall');},p=>this.safe(p),p=>this.supported(p),extra);this.fitness=new FitnessRuntime(p=>this.safe(p));
  let storage:Storage|undefined;try{storage=localStorage;}catch{}this.timer=new TimedSports(storage);
  this.waterProgress=new WaterEventProgress(storage);
  if(d.data.waterEvents && extra && this.seaSwim){
   this.waterEvents=new WaterEvents(d.data.waterEvents,extra,this.waterProgress,{
    record:entry=>d.waterRecord?.(entry),stamp:id=>d.waterStamp?.(id),say:d.say
   });
  }
  const surface=extra?.swim?.surfaceY??d.data.sea?.waterBodies.find(w=>w.kind==='sea')?.surfaceY;
  if(extra && surface!==undefined && (extra.pois.length || extra.farLandmarks.length)){
   this.eventScene=new WaterEventScene(this.group,extra,surface);
  }
  if(d.data.bus){this.bus=new BusService(d.data.bus.routes,d.data.bus.stops,d.ground);const qa=d.params.get('qa')==='1'?d.params.get('qaBus'):null;if(qa)this.bus.qaPark(qa);}
  this.panel=document.createElement('div');this.panel.className='walk-v12-panel';this.panel.hidden=true;this.panel.setAttribute('role','dialog');this.panel.setAttribute('aria-label','公車目的地');d.host.append(this.panel);
  this.ride=document.createElement('div');this.ride.className='walk-v12-busride';this.ride.hidden=true;this.ride.setAttribute('role','status');d.host.append(this.ride);
  this.panel.addEventListener('click',e=>{const id=(e.target as HTMLElement).closest<HTMLElement>('[data-bus-dest]')?.dataset.busDest;if(id)this.busChoose(id);});
  this.fade=document.createElement('div');this.fade.className='walk-water-fade';this.fade.hidden=true;this.fade.setAttribute('aria-hidden','true');d.host.append(this.fade);
  this.status=document.createElement('div');this.status.className='walk-v12-status';this.status.setAttribute('role','status');d.host.append(this.status);document.addEventListener('visibilitychange',this.visibility);
 }
 private supported(p:P3){return this.d.physics.supportAt?supportedStopPoint(p,(x,z,y)=>this.d.physics.supportAt(x,z,y),this.d.ground):p;}
 private safe(p:P3){return this.d.physics.canStand(new T.Vector3(...p));}
 private relocated(){this.d.markDiscontinuity?.();this.changed();}
 private changed(){this.timer.invalidate('移動模式切換');this.d.modeChanged();}
 get mode():MotionMode {
  if(this.bus?.onBoard)return this.bus.motion;
  if(this.swim.water)return {kind:this.swim.phase==='rescue'?'rescue':'swim',waterId:this.swim.water.id};
  if(this.craft.route)return {kind:'watercraft',craftId:this.craft.route.id,type:this.craft.route.craft};
  if(this.fitness.equipment)return {kind:'exercise',equipmentId:this.fitness.equipment.id};return {kind:'walk'};
 }
 /** Settled local presentation only. A blocked alight clears trip but keeps the rider at the destination stop. */
 presentationContext():V12PresentationContext {
  const bus=this.bus;
  return {
   mode:this.mode,
   busPhase:bus?.phase,
   busDestination:bus?.trip?.stopId ?? (bus?.onBoard && bus.notice ? bus.stop?.id : undefined),
   craft:this.craft.route?.craft, swimPhase:this.swim.phase, waterId:this.swim.water?.id ?? this.craft.water?.id,
   fitnessPortalId:this.fitness.portal?.id, interiorSceneId:this.fitness.portal?.interiorSceneId,
   equipmentKind:this.fitness.equipment?.kind, surfActive:this.surfActive,
  };
 }
 /** Borrow the authored boat mesh; clone nodes own their transforms, V12 owns geometry and materials. */
 clonePartyCraft(kind:'sup'|'kayak'|'sail'):T.Object3D|undefined {
  return this.asset(kind==='sup'?'sup_board':kind==='kayak'?'kayak':'laser_dinghy');
 }
 clonePartyPaddle(kind:'sup'|'kayak'):T.Object3D|undefined {
  return this.asset(kind==='sup'?'sup_paddle':'kayak_paddle');
 }
 get onOpenWater(){return !!this.craft.route || (this.swim.phase==='swim' && this.swim.water?.kind==='sea');}
 updateWaterLabels(camera:T.PerspectiveCamera, hudVisible:boolean, time:number){
  if(!this.eventScene)return;
  const view=this.d.data.sea?.viewingPoint, foot=this.d.physics.position;
  const nearLookout=!!view && Math.hypot(foot.x-view[0],foot.z-view[2])<=25 && Math.abs(foot.y-view[1])<5;
  const fog=this.d.scene.fog;
  this.eventScene.updateLabels(this.d.host,camera,hudVisible && (this.onOpenWater||nearLookout),
   fog instanceof T.Fog?Math.min(fog.far,camera.far):camera.far,time);
 }
 get ownsMotion(){return this.mode.kind!=='walk';}
 get locked(){return !!this.fadePhase || ['carried','rescue','exercise'].includes(this.mode.kind);}
 get hideAvatar(){return !!this.bus?.onBoard;}
 get onBus(){return !!this.bus?.onBoard;}
 /** Heading of the bus the player rides (model front = local +Z), for a forward-facing seat view. */
 get busYaw(){return this.bus?.onBoard?this.bus.yaw:undefined;}
 allowsWater(x:number,z:number){
  const region=this.swim.activeRegion??this.craft.route?.corridor;
  return !!region&&inside([x,z],region);
 }
 private decision(w:WaterBodySpec,activity:SeaActivity):WaterDecision {if(w.kind!=='pool')return evaluateSea(activity,this.policy.conditions);const reasons:WaterDecision['reasons']=[];if(w.open===false)reasons.push('operator');if(this.policy.conditions.period==='night')reasons.push('night');return {allowed:!reasons.length,recall:!!reasons.length,reasons};}
 async load(){
  const sea=this.d.data.sea,center=sea?.center;
  const kiosk=center?.kiosk ? seaRentalFrame(center.kiosk,this.d.ground) : undefined;
  if(kiosk){
   const sign=makeDoorSign('海域中心 SUP・獨木舟租借');
   sign.position.fromArray(SEA_RENTAL_SIGN);sign.rotation.y=Math.PI;sign.scale.set(2.45,1.3,1);
   kiosk.name='Sea rental sign and equipment';kiosk.add(sign);this.group.add(kiosk);
  }else if(center)this.sign('海域中心 位置示意・租借 E',center.rentalDesk??center.position);
  const names=new Set<string>();if(this.d.data.bus){names.add('bus_campus');names.add('bus_orange1');names.add('bus_stop');}
  if(sea){for(const n of ['sup_board','sup_paddle','kayak','kayak_paddle','surfboard','swim_buoy','lifeguard_chair'])names.add(n);if(sea.sailingShow||this.routes.some(r=>r.craft==='sail'))names.add('laser_dinghy');}
  if(this.d.data.sports||this.d.data.fitness)for(const n of ['treadmill','fitness_station','start_gate'])names.add(n);
  const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  // Sequential asset loads keep memory bounded while other startup jobs run.
  for(const name of names)try{const g=await loader.loadAsync(this.d.asset(`models/props/${name}.glb`));if(!this.alive){disposeObject(g.scene);return;}this.assets.set(name,g.scene);}catch(error){this.d.data.issues.push(`${name}.glb: ${String(error)}`);}
  if(!this.alive)return;
  if(kiosk)for(const item of SEA_RENTAL_DISPLAY){
   const gear=this.asset(item.model);
   if(!gear)continue;
   gear.position.fromArray(item.position);gear.rotation.x=-Math.PI/2;gear.scale.setScalar(item.scale);
   gear.traverse(o=>{if(o instanceof T.Mesh){o.castShadow=true;o.receiveShadow=true;}});
   kiosk.add(gear);
  }
  if(this.rack){
   this.sign('沙灘器材架 直接租船',this.rack.position);
   const [x,y,z]=this.rack.position;
   const railGeometry=new T.BoxGeometry(1.2,.32,.15);
   const wood=new T.MeshStandardMaterial({color:0x936e48});
   for(const offset of [-.65,.65]){
    const rail=new T.Mesh(railGeometry,wood);
    rail.position.set(x+1.45,y+.16,z+offset);
    this.group.add(rail);
   }
   this.place('sup_board',[x+1.45,y+.32,z]);
   for(const r of this.routes)this.sign(CRAFT_NAMES[r.craft]+' 下水點',r.launchPoint);
  }
  if(this.craft.route)this.mountCraft(this.craft.route);
  if(this.bus)for(const name of ['bus_campus','bus_orange1']){const m=this.asset(name);if(m){m.visible=false;this.group.add(m);this.vehicles.set(name,m);}}
  for(const s of this.d.data.bus?.stops??[]){const p=this.supported(s.sign);if(p){this.place('bus_stop',p);const label=s.id==='hamasen-campus-stop'?'校園公車（站位示意）':s.id==='hamasen-orange-stop'?'橘1延往校':s.name;this.sign(`${label}・隨時可叫車 E`,p);}}
  if(sea){if(sea.sailingShow&&this.assets.has('laser_dinghy')){this.sailing=new SailingShow(sea.sailingShow,this.assets.get('laser_dinghy')!,text=>{const plate=makeDoorSign(text,76),sprite=new T.Sprite(new T.SpriteMaterial({map:plate.material.map}));sprite.scale.set(1.35,.38,1);plate.geometry.dispose();plate.material.dispose();return sprite;});this.group.add(this.sailing.group);}this.placeBuoys(this.seaSwim?.buoys??sea.buoys??[]);if(sea.lifeguardChair)this.place('lifeguard_chair',sea.lifeguardChair);if(sea.sailingShow&&sea.viewingPoint)this.sign('帆船賽 情境重現',sea.viewingPoint);for(const w of sea.waterBodies)for(const p of w.entryPoints){this.sign(w.kind==='pool'?'游泳池・下水 E':'游泳區・下水 E',p);if(w.kind==='sea'){this.sign('夜間、颱風、打雷關閉',[p[0],p[1]-.4,p[2]]);this.sign('浪高達1m 衝浪課／核准訓練',[p[0],p[1]-.8,p[2]]);this.sign('浪高達2m 全面關閉',[p[0],p[1]-1.2,p[2]]);}}}
  for(const p of this.d.data.sports?.portals??[])this.sign('體適能中心・示意 E',p.exteriorTrigger);
  for(const e of this.equipment())this.place(e.kind==='treadmill'?'treadmill':'fitness_station',e.position,e.yaw);
  for(const c of this.d.data.sports?.courses??[]){const g=c.gates[0];this.place('start_gate',g.a.map((n,i)=>(n+g.b[i])/2) as P3);}
 }
 private placeBuoys(positions:P3[]){
  const model=this.assets.get('swim_buoy');
  if(!model||!positions.length)return;
  model.updateMatrixWorld(true);
  model.traverse(part=>{
   if(!(part instanceof T.Mesh))return;
   const batch=new T.InstancedMesh(part.geometry,part.material,positions.length);
   const transform=new T.Matrix4();
   positions.forEach(([x,y,z],i)=>batch.setMatrixAt(i,transform.makeTranslation(x,y,z).multiply(part.matrixWorld)));
   batch.name='Swim boundary buoys';batch.computeBoundingSphere();
   this.buoyBatches.push(batch);this.group.add(batch);
  });
 }
 private asset(name:string){return this.assets.get(name)?.clone(true);}
 private place(name:string,p:P3,yaw=0){const m=this.asset(name);if(m){m.position.fromArray(p);m.rotation.y=yaw;this.group.add(m);}return m;}
 private sign(text:string,p:P3){const m=makeDoorSign(text);m.position.fromArray(p).y+=2;this.group.add(m);}
 /** Player-facing names for the story-zone anchors above (never show raw data ids). */
 anchorLabel(id:string):string|undefined{
  const sea=this.d.data.sea;
  if(id===(sea?.center?.id??'sea-center'))return '海域運動中心（位置示意）';
  const w=sea?.waterBodies.find(w=>w.id===id);if(w)return (w as {name?:string}).name??(w.kind==='pool'?'游泳池':'游泳區');
  const r=this.routes.find(r=>r.id===id);if(r)return CRAFT_NAMES[r.craft]+' 下水點';
  if(id==='surf-zone')return '衝浪區';
  if(id===sea?.sailingShow?.viewingAnchorId||id==='sail-view')return '帆船賽觀賞點';
  if(this.d.data.sports?.portals.some(p=>p.id===id))return '體適能中心';
  return undefined;
 }
 anchors():Record<string,P3>{
  const sea=this.d.data.sea,out:Record<string,P3>={...sea?.anchors};
  if(sea?.center)out[sea.center.id??'sea-center']=sea.center.rentalDesk??sea.center.position;
  for(const w of sea?.waterBodies??[])out[w.id]=w.entryPoints[0];for(const r of this.routes)out[r.id]=r.launchPoint;
  if(sea?.surfZone?.position)out['surf-zone']=sea.surfZone.position;
  if(sea?.sailingShow&&sea.viewingPoint)out[sea.sailingShow.viewingAnchorId]=sea.viewingPoint;
  for(const p of this.d.data.sports?.portals??[])out[p.id]=p.exteriorTrigger;return out;
 }
 private equipment():EquipmentSpec[]{return [...this.d.data.sports?.equipment??[],...this.d.data.fitness?.scenes.flatMap(s=>s.equipment)??[]];}
 private move(p:P3){if(!this.safe(p))return false;this.d.physics.carry(new T.Vector3(...p));this.relocated();return true;}
 private mountCraft(route:WaterRouteSpec|WaterRouteV14){
  this.craftGroup.clear();this.paddleGroup.clear();
  const model=this.asset('model' in route?route.model:route.craft==='sup'?'sup_board':'kayak');
  if(model)this.craftGroup.add(model);
  if(route.craft!=='sail'){
   const paddle=this.asset(route.craft==='sup'?'sup_paddle':'kayak_paddle');
   if(paddle)this.paddleGroup.add(paddle);
  }
 }
 private get windDirection(){
  const spec=this.d.data.seaExtras?.wind;
  if(!spec)return 0;
  const now=Date.now(),day=Math.floor((now+8*3600_000)/86400_000);
  if(day!==this.windDay){
   this.windDay=day;
   const qa=this.d.params.get('qa')==='1'?this.d.params.get('qaWind'):null;
   this.windFrom=qa!==null && /^\d{1,3}$/.test(qa) && Number(qa)<360
    ?Number(qa):dailyWindDirection(new Date(now),spec);
  }
  return this.windFrom;
 }
 private dockCraft(fast:boolean):T.Vector3|undefined{
  const route=this.craft.route;if(!route)return;
  const shore=this.supported(route.returnPoint);
  if(!shore||!this.safe(shore)){this.d.say('岸上落點暫時受阻，請稍後再試。');return;}
  if(!this.craft.returnToShore(fast))return;
  this.waterEvents?.cancel('leave');
  if('dock' in route)this.rentals.delete(route.craft);
  this.craftGroup.clear();this.paddleGroup.clear();
  const foot=new T.Vector3(...shore);
  this.d.physics.carry(foot);this.relocated();
  return foot;
 }
 private advanceFade(dt:number){
  if(!this.fadePhase)return;
  this.fadeAlpha=T.MathUtils.clamp(this.fadeAlpha+(this.fadePhase==='reveal'?-1:1)*motionDt(dt)*4,0,1);
  this.fade.hidden=false;
  this.fade.style.opacity=String(this.fadeAlpha);
  if(this.fadePhase==='reveal' && this.fadeAlpha===0){this.fadePhase=undefined;this.fade.hidden=true;}
 }
 private swimExitTrigger(foot:T.Vector3):P3|undefined{
  if(this.swim.explicitTransfers){
   const p=this.swim.exitWaterPoint;
   return p && [p[0],foot.y,p[2]];
  }
  const w=this.swim.water!, open=this.swim.exitPoint();
  const points=open?[...w.exitPoints,open]:w.exitPoints;
  const edges=points.filter(p=>validLanding(p,w.polygon)).map(p=>nearestOnPolygon([p[0],p[2]],w.polygon));
  const dist=(p:[number,number])=>Math.hypot(p[0]-foot.x,p[1]-foot.z);
  const edge=edges.sort((a,b)=>dist(a)-dist(b))[0];
  return edge && [edge[0],foot.y,edge[1]];
 }
 private eventFrame(foot:T.Vector3):WaterEventFrame {
  const swimmer=this.swim.phase==='swim' && this.swim.explicitTransfers;
  const route=this.craft.route, craft=route && 'dock' in route ? route.craft : undefined;
  const onShore=!this.ownsMotion && !this.fitness.portal && !this.surfActive;
  return {
   p:[foot.x,foot.z], heading:craft?this.craft.heading:this.swim.heading,
   speed:craft?this.craft.actualSpeed:swimmer?this.swim.speed:0,
   actor:craft??(swimmer?'swim':onShore?'shore':'other'), conditions:this.policy.conditions,
   busy:!!this.d.waterBusy?.(onShore), paused:this.eventsPaused || !!this.fadePhase,
   anchor:id=>{
    const p=id==='lifeguard-chair'?this.d.data.sea?.lifeguardChair:this.d.data.sea?.anchors?.[id];
    return p && [p[0],p[2]];
   },
   show:id=>this.sailing?.group.visible && this.d.data.sea?.sailingShow?.id===id
    ?this.sailing.group.children.map(b=>[b.position.x,b.position.z]):[],
   landmark:id=>this.eventScene?.landmark(id),
  };
 }
 clearWaterProgress(){
  if(this.waterEvents)this.waterEvents.clearProgress();
  else this.waterProgress.clearProgress();
 }
 actions(foot:T.Vector3):V12Action[]{
  const out:V12Action[]=[],at=foot.toArray() as P3;
  const add=(id:string,label:string,p:P3,run:()=>void,reach=3,priority=85)=>{
   if(distance(at,p)<reach)out.push({id:`v12:${id}`,label,point:new T.Vector3(...p),run,priority});
  };
  if(this.bus?.onBoard||this.swim.phase==='rescue'||this.fadePhase)return out;
  if(this.waterEvents){
   for(const action of this.waterEvents.actions(this.eventFrame(foot))){
    out.push({id:'v12:water:'+action.id,label:action.label,
     point:new T.Vector3(action.point[0],foot.y,action.point[1]),run:action.run,
     priority:action.id.endsWith('-leave')||action.id.startsWith('decline-')?75:90});
   }
   if(this.waterEvents.blocking)return out;
  }
  if(this.fitness.equipment){out.push({id:'v12:stop',label:'停止運動',point:foot.clone(),run:()=>this.stopEquipment()});return out;}
  if(this.swim.water){
   const trigger=this.swimExitTrigger(foot);
   if(trigger)add('exit-water','上岸 E',trigger,()=>{
    const shore=this.swim.exit();
    if(shore){this.waterEvents?.cancel('leave');this.d.physics.carry(new T.Vector3(...shore));this.relocated();}
    else this.d.say('上岸位置暫時受阻，請稍候或使用選單回到起點。');
   },SHORE_REACH,95);
  }
  else if(this.craft.route){
   const route=this.craft.route, dock='dock' in route?route.dock.water:route.returnPoint;
   add('return-craft','歸還船具',[dock[0],foot.y,dock[2]],()=>this.dockCraft(false),'dock' in route?3:15,95);
   const engaged=this.waterEvents?.hasActivityOrOffer;
   // While event actions are suspended, do not leave fast return as the sole E target.
   if('dock' in route && (!engaged || out.length>0))add('return-home','一鍵回航（遊戲設定）',at,()=>{
    this.d.say(this.d.data.seaExtras?.lines.returnHome??'啟動快速回航。');this.fadePhase='home';
   },3,engaged?74:84);
   return out;
  }
  else if(this.fitness.portal){const s=this.d.data.fitness?.scenes.find(s=>s.id===this.fitness.portal!.interiorSceneId);if(s)add('exit-fitness','離開體適能中心',s.exitPoint,()=>{const p=this.fitness.exit();if(p)this.move(p);else this.d.say('出口暫時受阻，可從選單回到起點。');});for(const e of this.equipment())add(e.id,e.kind==='treadmill'?'使用跑步機':'使用健身車',e.approach,()=>{if(this.fitness.use(e,at))this.relocated();});return out;}
  else {
   for(const w of this.d.data.sea?.waterBodies??[])for(const p of w.entryPoints)add(w.id,`${w.kind==='pool'?'泳池':'海域'}下水`,p,()=>{const allowed=this.decision(w,'swim');if(!allowed.allowed){this.d.say('目前不開放游泳：'+waterReasons(allowed));return;}if(this.swim.enter(w,at,allowed)){this.d.physics.carry(this.swim.foot);this.relocated();}else this.d.say('目前沒有安全的下水／返回位置。');});
   const center=this.d.data.sea?.center;
   for(const r of this.routes){
    const name=CRAFT_NAMES[r.craft];
    const rent=()=>{
     if(!evaluateSea(r.craft,this.policy.conditions).allowed){this.d.say('目前海況不開放租借。');return;}
     this.rentals.add(r.craft);this.d.say(`已借好${name}，請到沙灘的下水點。`);
    };
    if(center)add(`rent-${r.craft}`,`租借 ${name}`,center.rentalDesk??center.position,rent);
    if(this.rack?.crafts.includes(r.craft))add(`rent-${r.craft}`,`租借 ${name}`,this.rack.position,rent,this.rack.reach);
    if(this.rentals.has(r.craft)||!center)add(r.id,`${name}下水`,r.launchPoint,()=>{
     const water=this.d.data.sea?.waterBodies.find(w=>w.id===r.waterId);
     if(!water)return;
     const decision=this.decision(water,r.craft);
     if(!decision.allowed){this.d.say('目前不開放下水：'+waterReasons(decision));return;}
     if(this.craft.rent(r,water,at,decision,this.d.data.seaExtras)){
      this.d.physics.carry(this.craft.position.clone().add(new T.Vector3(0,.8,0)));
      this.mountCraft(r);this.relocated();
     }
    });
   }
   if(this.bus)for(const stop of this.d.data.bus?.stops??[]){const p=this.supported(stop.boardingPoint);if(!p)continue;const b=this.bus,here=b.stop?.id===stop.id;
    if(here&&b.phase==='boardable')add(`bus-board-${stop.id}`,`上車（${busLineName(b.route!.id)}）E`,p,()=>{if(b.board())this.relocated();},BUS_REACH);
    else if(!(here&&b.phase==='arriving'))add(`bus-call-${stop.id}`,`叫公車 E`,p,()=>{if(b.call(stop.id))this.d.say('已叫車，公車約 3 秒後進站。');},BUS_REACH);}
   for(const p of this.d.data.sports?.portals??[])if(this.d.data.fitness?.scenes.some(s=>s.id===p.interiorSceneId))add(p.id,'進入體適能中心（示意）',p.exteriorTrigger,()=>{const q=this.fitness.enter(p,at);if(q)this.move(q);else this.d.say('室內尚未有安全落點。');});
  }
  for(const c of this.d.data.sports?.courses??[]){const g=c.gates.find(g=>g.id===c.requiredGateSequence[0]);if(!g)continue;const p=g.a.map((n,i)=>(n+g.b[i])/2) as P3;if(c.mode==='run'&&Math.abs(foot.y-p[1])>1.5)continue;if(c.mode==='swim'?this.swim.water?.id===c.waterId:!this.ownsMotion)add(c.id,`${c.mode==='run'?'跑圈':'泳池'}計時${this.timer.best[c.id]?`・最佳 ${this.timer.best[c.id].toFixed(1)} 秒`:''}`,[p[0],foot.y,p[2]],()=>{if(!this.timer.start(c,this.swim.water?this.swim.position.toArray():at))this.d.say('請站在賽道內、起跑線後方再開始。');},5);}
  return out;
 }
 key(k:string){if(this.bus?.onBoard){if(this.bus.phase==='onboard'){if(/^[1-9]$/.test(k)){const d=this.bus.destinations()[+k-1];if(d)this.busChoose(d.name);}else if(k==='escape'||k==='e')this.busChoose('__exit');}return true;}if(this.fitness.equipment&&(k==='e'||k==='escape')){const stopped=this.stopEquipment();return k==='escape'?stopped:true;}return this.swim.phase==='rescue'||!!this.fadePhase;}
 private busAlight=(stop:{alightingPoints:P3[];boardingPoint:P3}):P3|undefined=>[...stop.alightingPoints,stop.boardingPoint].map(p=>this.supported(p)).find((p):p is P3=>!!p&&this.safe(p)&&!this.insideBus(p));
 private insideBus(p:P3){const b=this.bus;if(!b?.route)return false;const v=b.route.vehicle,x=p[0]-b.position.x,z=p[2]-b.position.z,c=Math.cos(b.yaw),s=Math.sin(b.yaw);return Math.abs(c*x-s*z)<=v.widthM/2+.4&&Math.abs(s*x+c*z)<=v.lengthM/2+.4;}
 private busChoose(name:string){const b=this.bus;if(!b||b.phase!=='onboard')return;
  if(name==='__exit'){const p=b.alightHere(this.busAlight);if(p){this.d.physics.carry(new T.Vector3(...p));this.relocated();}return;}
  if(b.choose(name))this.changed();
 }
 private stopEquipment(){const p=this.fitness.stop();if(p)return this.move(p);this.d.say('器材出口暫時受阻；按 Esc 開啟選單，可回到起點。');return false;}
 beginSurf(foot:T.Vector3){if(!this.d.data.sea||!evaluateSea('surf-class',this.policy.conditions).allowed)return false;this.endSurf();this.surfActive=true;this.surfTime=0;const board=this.asset('surfboard');if(board)this.surfGroup.add(board);this.surfGroup.position.copy(foot);const wave=new T.Mesh(new T.PlaneGeometry(6,5,24,20).rotateX(-Math.PI/2),new T.MeshStandardMaterial({color:'#66a8b6',transparent:true,opacity:.65}));wave.userData.v12Owned=true;wave.position.y=-.15;this.surfGroup.add(wave);return true;}
 endSurf(){this.surfActive=false;for(const c of this.surfGroup.children)if(c.userData.v12Owned)disposeObject(c);this.surfGroup.clear();}
 update(dt:number,direction:T.Vector3,bodies:ActorBody[],period:'day'|'sunset'|'night',external:MotionMode,paused=false,playerDt=motionDt(dt),running=false):T.Vector3|undefined {
  this.eventsPaused=paused;this.period=period;this.policy.update(period);this.eventScene?.advance(paused?0:dt,period);const foot=this.d.physics.position;
  const riding=this.bus?.update(paused?0:dt,foot.toArray() as P3,this.busAlight);
  for(const [name,m] of this.vehicles){const b=this.bus!;m.visible=b.visible&&b.vehicleModel===name&&!b.onBoard; // on board: hide own shell so the seat view sees out
   if(m.visible){m.position.copy(b.position);m.rotation.set(-b.pitch,b.yaw,0,'YXZ');}}
  if(this.sailing){this.sailing.group.visible=evaluateSea('sailing-show',this.policy.conditions).allowed;if(this.sailing.group.visible)this.sailing.update(dt);
  // Team labels only near the seawall viewing point; elsewhere they would crowd the skyline (QA v12.1 final OBS-2).
  if(this.sailing?.group.visible){const vp=this.d.data.sea?.viewingPoint,near=!vp||Math.hypot(foot.x-vp[0],foot.z-vp[2])<120;for(const g of this.sailing.group.children){const l=g.getObjectByName('team-label');if(l)l.visible=near;}}}
  if(this.surfActive){if(!evaluateSea('surf-class',this.policy.conditions).allowed)this.endSurf();else{this.surfTime+=dt;for(const child of this.surfGroup.children){if(child.userData.v12Owned&&child instanceof T.Mesh){const p=child.geometry.attributes.position;for(let i=0;i<p.count;i++)p.setY(i,Math.sin(p.getZ(i)*1.8-this.surfTime*2)*.18);p.needsUpdate=true;child.geometry.computeVertexNormals();}else{child.rotation.z=Math.sin(this.surfTime*2)*.08;child.position.y=Math.sin(-this.surfTime*2)*.18;}}}}
  const input=paused?new T.Vector3():direction;let out:T.Vector3|undefined;
  if(this.swim.needsFade && !this.fadePhase)this.fadePhase='rescue';
  this.advanceFade(paused?0:dt);
  if(this.fadePhase==='home' && this.fadeAlpha===1 && !paused){
   out=this.dockCraft(true);
   this.fadePhase='reveal';
  }
  let beganTow=false;
  if(this.craft.route){
   const route=this.craft.route, water=this.craft.water!;
   const wind=route.craft==='sail'?this.windDirection:0;
   if(!this.fadePhase && !paused && this.craft.update(playerDt,input,this.decision(water,route.craft),running,wind)==='recall'){
    this.swim.adoptForRescue(water,this.craft.position.toArray(),this.craft.domain);
    beganTow=true;if('dock' in route)this.rentals.delete(route.craft);
    this.craft.clear();this.craftGroup.clear();this.paddleGroup.clear();this.changed();
   }
  }
  if(this.swim.water){
   const rescue=this.swim.phase==='rescue', opaque=this.fadePhase==='rescue'&&this.fadeAlpha===1;
   const exit=!paused?this.swim.update(beganTow?0:rescue?dt:playerDt,input,this.decision(this.swim.water,'swim'),!!this.timer.course,running,opaque,this.waterEvents?.speedFactor??1):undefined;
   out=exit?new T.Vector3(...exit):this.swim.foot;
   if(exit){this.d.physics.carry(out);this.relocated();}
   if(this.fadePhase==='rescue' && (exit||!this.swim.needsFade))this.fadePhase='reveal';
  }else if(this.craft.route){
   out=this.craft.position.clone().add(new T.Vector3(0,.8,0));
   this.craftGroup.position.copy(this.craft.position);
   this.craftGroup.rotation.set(0,this.craft.heading+Math.PI,this.craft.heel,'YXZ');
  }
  if(riding){out=new T.Vector3(...riding.foot);if(riding.exit){this.d.physics.carry(out);this.d.markDiscontinuity?.();this.d.modeChanged();}}
  if(this.fitness.equipment)out=new T.Vector3(...this.fitness.equipment.position);
  this.d.avatar.externalPose=undefined;
  const frame=this.swim.frame??this.craft.frame;if(frame)this.d.avatar.externalPose={position:frame.renderRootWorld,heading:frame.heading,clip:frame.clip};
  if(this.fitness.equipment){const e=this.fitness.equipment;this.d.avatar.externalPose={position:e.position,heading:e.yaw,clip:e.kind==='treadmill'?'Run':'Ride'};}
  if(this.surfActive)this.d.avatar.externalPose={position:[foot.x,foot.y+.08+Math.sin(-this.surfTime*2)*.18,foot.z],heading:this.d.avatar.heading,clip:'Idle'};
  this.ui();return out;
 }
 afterMovement(dt:number,external:MotionMode){
  this.timer.update(dt,this.swim.water?this.swim.position.toArray():this.d.physics.position.toArray(),this.ownsMotion?this.mode:external);
  if(this.waterEvents){
   this.waterEvents.update(dt,this.eventFrame(this.d.physics.position));
   this.eventScene?.update(this.waterEvents.view);
  }
 }
 afterAvatar(){const l=this.d.avatar.palm('L'),r=this.d.avatar.palm('R'),p=this.paddleGroup.children[0];if(l&&r&&p&&this.craft.route&&this.craft.route.craft!=='sail')attachPaddle(p,l,r,this.paddleGroup,this.craft.route.craft);}
 private townAt?:{x:number;z:number;inside:boolean};
 /** District test, re-evaluated only after the player has moved a metre. */
 private inTown(){
  const test=this.d.inTown;if(!test)return false;
  const p=this.d.physics.position,last=this.townAt;
  if(!last||Math.abs(p.x-last.x)+Math.abs(p.z-last.z)>1)this.townAt={x:p.x,z:p.z,inside:test(p.x,p.z)};
  return this.townAt!.inside;
 }
 private ui(){
  const c=this.policy.conditions,water=this.d.data.sea,near=this.d.data.bus?.stops.filter(s=>distance(s.sign,this.d.physics.position.toArray())<12)??[];
  const lines:string[]=[];if(water?.viewingPoint&&distance(water.viewingPoint,this.d.physics.position.toArray())<25)lines.push('帆船賽（情境重現）・金色旗：中山隊・藍色旗：日本隊');if(water&&!this.inTown())lines.push(`今日遊戲浪高 ${c.waveHeightM.toFixed(1)} m${c.qaOverride?'（QA）':''}・${evaluateSea('swim',c).allowed?'游泳開放':'游泳關閉'}`);
  const bus=this.bus;if(bus&&!bus.onBoard&&near.length){const here=near.some(s=>s.id===bus.stop?.id);lines.push(here&&bus.phase==='arriving'?`公車進站中・約 ${Math.ceil(bus.arrivingIn)} 秒`:here&&bus.phase==='boardable'?'公車已到站・靠近站牌按 E 上車':'公車站・隨時可叫車（E），約 3 秒進站');}
  if(this.swim.water)lines.push(this.swim.phase==='rescue'?(this.swim.waitingForReturn?'救援已啟動，等待岸上安全落點；可由選單回到起點':'救生員召回中'):`體力 ${Math.round(this.swim.stamina*100)}%`);
  if(this.swim.explicitTransfers && this.swim.phase==='swim')lines.push('Shift／跑步鍵快游，停下踩水回復體力。');
  if(this.craft.route){
   const route=this.craft.route;
   if(route.craft==='sail'){
    const index=Math.round(this.windDirection/45)%8;
    lines.push(`${WIND_ARROWS[index]} ${WIND_POINTS[index]}風・${this.craft.windLabel}・${this.craft.speed.toFixed(1)} m/s`);
   }else if('dock' in route){
    lines.push(`${CRAFT_NAMES[route.craft]}・快槳體力 ${Math.round(this.craft.stamina*100)}%・Shift／跑步鍵快槳`);
   }
   lines.push('dock' in route?'靠近水端可歸還船具，海上可選一鍵回航。':'方向鍵／WASD 划行・回到下水點附近按 E 歸還（15 m 內）');
  }
  if(this.bus?.notice)lines.push(this.bus.notice);
  if(this.timer.course)lines.push(`計時 ${this.timer.elapsed.toFixed(1)} 秒・gate ${this.timer.next}/${this.timer.course.requiredGateSequence.length}`);
  else if(this.timer.result)lines.push(this.timer.result.valid?`完成 ${this.timer.result.seconds.toFixed(1)} 秒`:`成績作廢：${this.timer.result.reason}`);
  if(this.fitness.portal)lines.push('體適能中心・示意室內'+(this.fitness.equipment?'・E 停止運動':''));
  if(this.waterEvents)lines.push(...waterEventHudLines(this.waterEvents.view));
  const text=lines.map(line=>line.trim()).filter(Boolean).join('\n');if(this.status.dataset.text!==text){this.status.dataset.text=text;this.status.textContent=text;}
  if(this.swim.water){let meter=this.status.querySelector('meter');if(!meter){meter=document.createElement('meter');meter.min=0;meter.max=1;meter.setAttribute('aria-label','游泳體力');this.status.append(meter);}meter.value=this.swim.stamina;}
  this.status.hidden=!text;
  const b=this.bus,choosing=b?.phase==='onboard';this.panel.hidden=!choosing;
  if(b&&choosing){const dests=b.destinations(),key=b.stop?.id+':'+b.notice;if(key!==this.lastPanel){this.lastPanel=key;this.panel.innerHTML=`<strong>${safe(b.stop?.name??'')}・選擇目的地</strong>${b.notice?`<p class="walk-v12-note">${safe(b.notice)}</p>`:''}<div>${dests.map((d,i)=>`<button type="button" data-bus-dest="${safe(d.name)}">${i<9?i+1+' · ':''}${safe(d.name)}<small>${d.transferAt?safe(d.transferAt)+'轉乘 ':''}${busLineName(d.routeId)}・${d.via.length} 站</small></button>`).join('')}<button type="button" data-bus-dest="__exit">在本站下車（Esc）</button></div>`;}}
  else this.lastPanel='';
  const r=b?.phase==='riding'&&b.trip?b:undefined;this.ride.hidden=!r;
  if(r){const t=r.trip!,stops=[r.stop?.name??'',...t.via],at=Math.min(stops.length-1,Math.floor(r.rideProgress*(stops.length-1)+.0001)),key=`${t.name}:${at}`;
   this.ride.style.setProperty('--progress',String(r.rideProgress));
   if(key!==this.lastRide){this.lastRide=key;this.ride.innerHTML=`<div class="walk-v12-busride-card"><strong>${t.transferAt?`往${safe(t.name)}・${safe(t.transferAt)}轉乘`:`${busLineName(t.routeId)}・往${safe(t.name)}`}</strong><ol>${stops.map((n,i)=>`<li class="${i<at?'passed':i===at?'here':''}">${safe(n)}</li>`).join('')}</ol><div class="walk-v12-busride-bar"><span></span></div><small>行車過程以示意呈現（約 ${BUS_RIDE_SECONDS} 秒）</small></div>`;}}
  else this.lastRide='';
 }
 busObstacles():Obstacle[]{const b=this.bus;if(!b?.route||!b.parked||b.onBoard)return [];const v=b.route.vehicle;return [{id:'bus:service',shape:'box',center:[b.position.x,b.position.y+v.heightM/2,b.position.z],half:[v.widthM/2,v.heightM/2,v.lengthM/2],yaw:b.yaw,navigation:false}];}
 reset(){this.waterEvents?.cancel('leave');this.eventScene?.update(undefined);this.fadePhase=undefined;this.fadeAlpha=0;this.fade.hidden=true;this.swim.clear();this.craft.clear();this.bus?.reset();this.fitness.clear();this.timer.invalidate('重設位置');this.endSurf();this.craftGroup.clear();this.paddleGroup.clear();this.d.avatar.externalPose=undefined;this.panel.hidden=true;this.ride.hidden=true;this.d.modeChanged();}
 dispose(){this.alive=false;document.removeEventListener('visibilitychange',this.visibility);this.eventScene?.dispose();
  for(const batch of this.buoyBatches){batch.removeFromParent();batch.dispose();} // The source GLB owns its material and geometry.
  disposeObject(this.group);this.sailing?.dispose();this.group.removeFromParent();this.panel.remove();this.ride.remove();this.fade.remove();this.status.remove();for(const asset of this.assets.values())disposeObject(asset);this.assets.clear();}
}
