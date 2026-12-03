import type { Point2 } from '../walk-types';
import type { SeaData } from '../world/v12-types';
import type { SeaExtras } from '../world/water-v14-types';
import type { WaterEventPoint } from './water-events';
import type { MapFrame, MapLabel } from './minimap';

/** Water input to the initial campus frame. Offshore routes and event locations can be panned to. */
export function waterMapExtent(legacy?:SeaData, extras?:SeaExtras): Point2[] {
  const shore = extras?.swim?.polygon ?? legacy?.waterBodies.find(w=>w.kind==='sea')?.polygon ?? [];
  return [...shore, ...(legacy?.waterBodies.filter(w=>w.kind==='pool').flatMap(w=>w.polygon) ?? [])];
}

type WaterZone = {kind:'swim'|'coastal'|'offshore'|'regatta'; polygon:Point2[]};
type Poi = SeaExtras['pois'][number];

function sameRing(a:Point2[], b:Point2[]) {
  return a.length === b.length && a.every(([x,z],i)=>x===b[i][0] && z===b[i][1]);
}

/** Static geometry is painted on the metre-resolution base sheet once, before either map crops it. */
export function waterMapZones(extras?:SeaExtras): WaterZone[] {
  if(!extras)return [];
  const zones:WaterZone[]=[];
  for(const route of extras.routes) {
    if(zones.some(z=>sameRing(z.polygon,route.corridor)))continue;
    zones.push({kind:route.craft==='sup'?'coastal':'offshore',polygon:route.corridor});
  }
  if(extras.swim)zones.push({kind:'swim',polygon:extras.swim.polygon});
  for(const s of extras.softZones)if(s.kind==='regatta')zones.push({kind:'regatta',polygon:s.polygon});
  return zones;
}

export function paintWaterZones(ctx:CanvasRenderingContext2D,zones:readonly WaterZone[]) {
  if(!zones.length)return;
  ctx.save();
  ctx.lineJoin='round';
  for(const {kind,polygon} of zones) {
    ctx.beginPath();
    polygon.forEach(([x,z],i)=>i ? ctx.lineTo(x,z) : ctx.moveTo(x,z));
    ctx.closePath();
    ctx.setLineDash(kind==='offshore'?[12,6]:kind==='coastal'?[4,3]:[]);
    ctx.lineWidth=kind==='regatta'?2:2.5;
    ctx.strokeStyle={swim:'#136758',coastal:'#215d9d',offshore:'#45407e',regatta:'#a35a23'}[kind];
    if(kind==='swim'){ctx.fillStyle='rgba(91,209,174,.32)';ctx.fill();}
    if(kind==='regatta'){
      ctx.fillStyle='rgba(255,209,119,.35)';ctx.fill();
      ctx.stroke();
      ctx.save();ctx.clip();
      const xs=polygon.map(p=>p[0]), zs=polygon.map(p=>p[1]);
      const left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...zs),bottom=Math.max(...zs);
      const height=bottom-top;
      ctx.lineWidth=1.4;
      ctx.beginPath();
      for(let x=left-height;x<=right;x+=9){ctx.moveTo(x,top);ctx.lineTo(x+height,bottom);}
      ctx.stroke();ctx.restore();
    }else ctx.stroke();
  }
  ctx.restore();
}

export function waterPoiLabels(pois:readonly Poi[]): MapLabel[] {
  return pois.map(p=>({id:p.id, label:p.label, x:p.position[0], z:p.position[2], priority:3, minScale:.65}));
}

const px=(frame:MapFrame,p:readonly number[])=>({x:(p[0]-frame.x0)*frame.scale,y:(p[1]-frame.z0)*frame.scale});
const inFrame=(x:number,y:number,f:MapFrame,pad=0)=>x>=pad && y>=pad && x<=f.width-pad && y<=f.height-pad;

export function drawWaterPois(ctx:CanvasRenderingContext2D,frame:MapFrame,pois:readonly Poi[]) {
  if(!pois.length)return;
  ctx.save();
  ctx.strokeStyle='#fffdf8';ctx.lineWidth=1.4;
  for(const p of pois){
    const {x,y}=px(frame,[p.position[0],p.position[2]]);
    if(!inFrame(x,y,frame))continue;
    ctx.fillStyle=p.kind==='start'?'#aa4f25':p.kind==='marker'?'#8d531e':'#12655e';
    ctx.beginPath();
    if(p.kind==='raft'||p.kind==='drop')ctx.rect(x-4,y-4,8,8);
    else if(p.kind==='start'){
      ctx.moveTo(x,y-5.5);ctx.lineTo(x+5,y+4);ctx.lineTo(x-5,y+4);ctx.closePath();
    }else ctx.arc(x,y,4,0,Math.PI*2);
    ctx.fill();ctx.stroke();
  }
  ctx.restore();
}

/** A gate has two flag tips; its target is the opening between them. A towed dummy follows the player. */
export function waterMapTargets(points:readonly WaterEventPoint[]): Point2[] {
  const active=points.filter(p=>p.active);
  const gates=active.filter(p=>p.kind==='gate');
  if(gates.length===2)return [[(gates[0].p[0]+gates[1].p[0])/2,(gates[0].p[1]+gates[1].p[1])/2]];
  const destinations=active.filter(p=>p.kind==='target'||p.kind==='raft');
  return (destinations.length?destinations:active).map(p=>p.p);
}

export function drawWaterTargets(ctx:CanvasRenderingContext2D,frame:MapFrame,points:readonly WaterEventPoint[],edgeHint:boolean) {
  const targets=waterMapTargets(points).map(p=>px(frame,p));
  if(!targets.length)return;
  ctx.save();ctx.strokeStyle='#392917';ctx.fillStyle='#ffce54';ctx.lineWidth=2;
  const visible=targets.filter(p=>inFrame(p.x,p.y,frame,8));
  for(const {x,y} of visible){
    ctx.beginPath();ctx.moveTo(x,y-7);ctx.lineTo(x+7,y);ctx.lineTo(x,y+7);ctx.lineTo(x-7,y);ctx.closePath();ctx.fill();ctx.stroke();
  }
  // On the cropped HUD point toward the nearest off-screen goal, even on the long offshore legs.
  if(edgeHint && !visible.length && frame.width>24 && frame.height>24){
    const cx=frame.width/2,cy=frame.height/2;
    const nearest=targets.reduce((a,b)=>Math.hypot(a.x-cx,a.y-cy)<=Math.hypot(b.x-cx,b.y-cy)?a:b);
    const dx=nearest.x-cx,dy=nearest.y-cy,t=Math.min((cx-12)/Math.abs(dx),(cy-12)/Math.abs(dy));
    ctx.translate(cx+dx*t,cy+dy*t);ctx.rotate(Math.atan2(dy,dx));
    ctx.beginPath();ctx.moveTo(7,0);ctx.lineTo(-5,-5);ctx.lineTo(-5,5);ctx.closePath();ctx.fill();ctx.stroke();
  }
  ctx.restore();
}
