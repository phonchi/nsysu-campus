/** Street cross-section fields of spec v15 §8.3 and the layouts derived from them, shared by ground art and street props. */
import type { Point2 } from '../walk-types';

export type RoadMarking = 'none'|'edge'|'centre';
export type ParkingLane = 'none'|'scooter'|'car'|'mixed';
export type Trackbed = 'grass'|'paved'|'ballast';
/**
 * Read through this view until `ContextRoad` declares the fields itself.
 * `specialMarkings` is the corridor's list in facades.json; the generator has to copy it onto the road.
 */
export interface CorridorFields {
 corridorId?:string;
 kerbM?:{left:number;right:number};
 sidewalkM?:{left:number;right:number};
 marking?:RoadMarking;
 parkingLane?:{left:ParkingLane;right:ParkingLane};
 use?:'commercial'|'mixed'|'residential';
 specialMarkings?:readonly string[];
}
export interface GroundFields {stalls?:boolean;rowAxis?:[number,number];canopy?:'solar'}
export const corridorOf=(road:object)=>road as CorridorFields;
export const groundFields=(surface:object)=>surface as GroundFields;
export const trackbedOf=(rail:object)=>(rail as {trackbed?:Trackbed}).trackbed;
/** `side` is -1 for the left of the direction of `points` and +1 for the right, which is +(-dz, dx). */
export const sideKey=(side:number)=>side<0?'left' as const:'right' as const;
/** Centreline to kerb on one side. A road without a surveyed section is centred on its line. */
export const kerbOffset=(road:{width:number},side:number)=>corridorOf(road).kerbM?.[sideKey(side)]??road.width/2;
/** How far the middle of the carriageway lies to the right of the mapped centreline. */
export const centreShift=(road:object)=>{const kerb=corridorOf(road).kerbM;return kerb?(kerb.right-kerb.left)/2:0;};
export const hasMarking=(road:object,name:string)=>!!corridorOf(road).specialMarkings?.includes(name);
/**
 * Painted walking strip inside the kerb (標線型人行道). Parking shifts inward by this much.
 * A segment too narrow to keep a 3 m lane between two strips has none.
 */
export const greenStripWidth=(road:{width:number})=>
 hasMarking(road,'green-marked-sidewalk')&&kerbOffset(road,-1)+kerbOffset(road,1)-2*1.2-2*.3>=3?1.2:0;

export function offsetLine(line:readonly Point2[],metres:number):Point2[]{
 if(!metres)return line as Point2[];
 return line.map((p,i):Point2=>{
  const a=line[Math.max(0,i-1)],b=line[Math.min(line.length-1,i+1)],dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz)||1;
  return [p[0]-dz/length*metres,p[1]+dx/length*metres];
 });
}
/** Middle of the carriageway, for clearances and occupancy: `road.width / 2` either side of it are the kerbs. */
export const carriagewayLine=(road:{points:Point2[]})=>offsetLine(road.points,centreShift(road));

export const TRACKBED_TINT:Record<Trackbed,string>={grass:'#6f8a55',paved:'#a9a69d',ballast:'#88867b'};
export const TRACKBED_WIDTH=2.6;
export const RAIL_SEAT_TINT='#c9c5b8';

export interface ParkingLayout {
 /** Unit vector along a row of stalls, and across the rows. */
 axis:Point2;across:Point2;
 stalls:{centre:Point2;row:number;index:number}[];
 /** Painted lines: one between neighbouring stalls and one along the closed end of every run. */
 lines:[Point2,Point2][];
 /** Runs of neighbouring stalls in one row, for canopies: both ends of the row's middle line. */
 runs:{from:Point2;to:Point2;row:number}[];
}
export const STALL_WIDTH=2.5,STALL_DEPTH=5,AISLE_WIDTH=6;
const within=(p:Point2,poly:readonly Point2[])=>{
 let hit=false;
 for(let i=0,j=poly.length-1;i<poly.length;j=i++){
  const a=poly[i],b=poly[j];
  if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])hit=!hit;
 }
 return hit;
};
/**
 * Stall rows that fit the car park's own outline: rows run along `rowAxis` (or the longest edge),
 * a row against the edge, an aisle, then back-to-back pairs with an aisle between pairs. A stall is kept only when all four corners are inside the outline.
 */
export function parkingStalls(polygon:readonly Point2[],rowAxis?:readonly [number,number]):ParkingLayout{
 let ux=rowAxis?.[0]??0,uz=rowAxis?.[1]??0;
 if(!rowAxis||Math.hypot(ux,uz)<1e-6){
  let best=0;
  polygon.forEach((a,i)=>{const b=polygon[(i+1)%polygon.length],d=Math.hypot(b[0]-a[0],b[1]-a[1]);if(d>best){best=d;ux=b[0]-a[0];uz=b[1]-a[1];}});
 }
 const length=Math.hypot(ux,uz)||1;ux/=length;uz/=length;
 const nx=-uz,nz=ux;
 const us=polygon.map(p=>p[0]*ux+p[1]*uz),vs=polygon.map(p=>p[0]*nx+p[1]*nz);
 const u0=Math.min(...us),u1=Math.max(...us),v0=Math.min(...vs),v1=Math.max(...vs);
 const at=(u:number,v:number):Point2=>[ux*u+nx*v,uz*u+nz*v];
 const layout:ParkingLayout={axis:[ux,uz],across:[nx,nz],stalls:[],lines:[],runs:[]};
 let row=0;
 for(let v=v0+.6;v+STALL_DEPTH<=v1-.3;v+=STALL_DEPTH+(row%2?0:AISLE_WIDTH),row++){
  let run:number|undefined,index=0;
  const close=(end:number)=>{
   if(run===undefined)return;
   layout.lines.push([at(run,v),at(run,v+STALL_DEPTH)],[at(run,row%2?v+STALL_DEPTH:v),at(end,row%2?v+STALL_DEPTH:v)]);
   layout.runs.push({from:at(run,v+STALL_DEPTH/2),to:at(end,v+STALL_DEPTH/2),row});
   run=undefined;
  };
  for(let u=u0+.8;u+STALL_WIDTH<=u1-.8;u+=STALL_WIDTH){
   const corners=[at(u+.05,v+.05),at(u+STALL_WIDTH-.05,v+.05),at(u+STALL_WIDTH-.05,v+STALL_DEPTH-.05),at(u+.05,v+STALL_DEPTH-.05)];
   if(!corners.every(p=>within(p,polygon))){close(u);continue;}
   run??=u;
   layout.stalls.push({centre:at(u+STALL_WIDTH/2,v+STALL_DEPTH/2),row,index:index++});
   layout.lines.push([at(u+STALL_WIDTH,v),at(u+STALL_WIDTH,v+STALL_DEPTH)]);
   if(u+2*STALL_WIDTH>u1-.8)close(u+STALL_WIDTH);
  }
 }
 return layout;
}

// ---- Painted lines as geometry (spec v15 C3) ----
export const EDGE_LINE_WIDTH=.15,CENTRE_LINE_WIDTH=.12,CENTRE_LINE_GAP=.12;
/** Kerb to the kerb-side edge of the white edge line: the depth of the kerbside lane on that side. */
export const LANE_DEPTH:Record<ParkingLane,number>={car:2.0,mixed:2.0,scooter:1.8,none:.3};
/** A parallel-parked scooter still fits a band this deep. */
export const SCOOTER_STRIP=1.0;
/** Carriageway left between the edge lines: one lane always, two for a centre line. */
export const MIN_TRAVEL_WIDTH=3.0,MIN_CENTRE_LINE_TRAVEL=5.0;
/** A single dashed white centre line is also painted on narrow stretches (濱海一路), down to one lane. */
export const MIN_DASHED_CENTRE_TRAVEL=3.0;
const CARRIAGEWAY_KINDS=new Set(['tertiary','residential','living_street','unclassified','service']);
/**
 * Streets whose lines are drawn as fixed-width strips in the district's ground mesh instead of a texture
 * stretched over the road width. road-surface drops the texture layer for exactly these roads.
 */
export const paintsGeometry=(road:{kind:string;district?:string;tunnel?:boolean;bridge?:boolean})=>
 corridorOf(road).marking!==undefined&&road.district==='hamasen'&&CARRIAGEWAY_KINDS.has(road.kind)&&!road.tunnel&&!road.bridge;
export interface LaneBands {
 /** Kerbside lane depth per side, measured from the kerb (or from the inner edge of a painted walking strip). */
 left:number;right:number;
 /** Width between the two edge lines. */
 travel:number;
 /** True when a side had to give up depth so that one traffic lane is left. */
 narrowed:boolean;
}
/**
 * Depth of the kerbside lanes. On a street too narrow for both lanes and a 3 m carriageway the deeper side
 * steps down first: scooters park parallel (1.0 m), then the side keeps only the 0.3 m edge offset.
 */
export function laneBands(road:{width:number}):LaneBands{
 const lanes=corridorOf(road).parkingLane,green=greenStripWidth(road);
 const steps=(use:ParkingLane)=>use==='none'?[LANE_DEPTH.none]:use==='car'?[LANE_DEPTH.car,LANE_DEPTH.none]:[LANE_DEPTH[use],SCOOTER_STRIP,LANE_DEPTH.none];
 const left=steps(lanes?.left??'none'),right=steps(lanes?.right??'none');
 const across=kerbOffset(road,-1)+kerbOffset(road,1)-2*green;
 let l=0,r=0;
 while(across-left[l]-right[r]<MIN_TRAVEL_WIDTH){
  const canL=l<left.length-1,canR=r<right.length-1;
  if(!canL&&!canR)break;
  if(canL&&(!canR||left[l]>=right[r]))l++;else r++;
 }
 return {left:left[l],right:right[r],travel:across-left[l]-right[r],narrowed:l+r>0};
}
/** How scooters stand on one side of a surveyed street, or undefined where the survey has none. */
export function scooterPose(road:{width:number},side:number):'square'|'angled'|'parallel'|undefined{
 const fields=corridorOf(road),use=fields.parkingLane?.[sideKey(side)];
 if(use!=='scooter'&&use!=='mixed')return undefined;
 const depth=laneBands(road)[sideKey(side)];
 if(depth<SCOOTER_STRIP)return undefined;
 if(depth<LANE_DEPTH.scooter||fields.marking==='none')return 'parallel';
 return fields.marking==='centre'?'square':'angled';
}

// ---- Cross-section along a road, eased into the next segment of the same street ----
export interface RoadSection {
 /** The mapped centreline, with a vertex added where an easing starts. */
 points:Point2[];
 /** Kerb distance at every vertex. */
 left:number[];right:number[];
}
type SectionRoad={id:string;kind:string;width:number;points:Point2[];tunnel?:boolean;bridge?:boolean};
const FOOT_KINDS=new Set(['footway','path','steps','pedestrian','cycleway']);
/** Total length over which two different sections meet. */
export const SECTION_EASE=2;
const uniform=(road:SectionRoad):RoadSection=>({points:road.points,left:road.points.map(()=>kerbOffset(road,-1)),right:road.points.map(()=>kerbOffset(road,1))});
/**
 * Sections of the surveyed roads. Where a surveyed segment continues into a segment with other kerb distances
 * the two meet halfway, each easing over 1 m; next to an unsurveyed segment the surveyed one eases the whole
 * 2 m and the old road is left as it is. Roads without kerbM are not in the map.
 */
export function roadSections<R extends SectionRoad>(roads:readonly R[]):Map<R,RoadSection>{
 const out=new Map<R,RoadSection>();
 const through=roads.filter(r=>!FOOT_KINDS.has(r.kind)&&!r.tunnel&&r.points.length>1);
 const outward=(r:SectionRoad,end:0|1):Point2=>{
  const p=r.points,a=end?p[p.length-1]:p[0],b=end?p[p.length-2]:p[1],d=Math.hypot(a[0]-b[0],a[1]-b[1])||1;
  return [(a[0]-b[0])/d,(a[1]-b[1])/d];
 };
 // The segment a road end runs straight on into. At a fork both ends must choose each other.
 const onward=(road:SectionRoad,end:0|1)=>{
  const at=end?road.points[road.points.length-1]:road.points[0],dir=outward(road,end);
  let best:{road:SectionRoad;end:0|1}|undefined,straightest=-.7;
  for(const other of through)if(other!==road)for(const otherEnd of [0,1] as const){
   const q=otherEnd?other.points[other.points.length-1]:other.points[0];
   if(Math.hypot(q[0]-at[0],q[1]-at[1])>.3)continue;
   const facing=outward(other,otherEnd),dot=dir[0]*facing[0]+dir[1]*facing[1];
   if(dot<straightest){straightest=dot;best={road:other,end:otherEnd};}
  }
  return best;
 };
 for(const road of roads){
  // A generator that already gives the kerbs at every vertex has done the easing itself.
  const profile=(road as {widthProfile?:{kerbM:{left:number;right:number}}[]}).widthProfile;
  if(profile&&profile.length===road.points.length){
   out.set(road,{points:road.points,left:profile.map(p=>p.kerbM.left),right:profile.map(p=>p.kerbM.right)});
   continue;
  }
  if(!corridorOf(road).kerbM||road.points.length<2)continue;
  const own={left:kerbOffset(road,-1),right:kerbOffset(road,1)};
  const lengths=[0];
  for(let i=1;i<road.points.length;i++)lengths.push(lengths[i-1]+Math.hypot(road.points[i][0]-road.points[i-1][0],road.points[i][1]-road.points[i-1][1]));
  const total=lengths[lengths.length-1];
  const ends=([0,1] as const).map(end=>{
   const best=onward(road,end);
   if(!best||onward(best.road,best.end)?.road!==road)return undefined;
   // Head to head or tail to tail, the neighbour's left is this road's right.
   const flipped=best.end===end;
   const next={left:kerbOffset(best.road,flipped?1:-1),right:kerbOffset(best.road,flipped?-1:1)};
   if(Math.abs(next.left-own.left)<.02&&Math.abs(next.right-own.right)<.02)return undefined;
   const shared=!!corridorOf(best.road).kerbM;
   return {span:Math.min(shared?SECTION_EASE/2:SECTION_EASE,total/2),
    left:shared?(next.left+own.left)/2:next.left,right:shared?(next.right+own.right)/2:next.right};
  });
  if(!ends[0]&&!ends[1]){out.set(road,uniform(road));continue;}
  const cuts=[ends[0]?.span,ends[1]?total-ends[1].span:undefined].filter((s):s is number=>s!==undefined&&s>1e-3&&s<total-1e-3);
  const stops=[...new Set([...lengths,...cuts])].sort((a,b)=>a-b).filter((s,i,all)=>!i||s-all[i-1]>1e-4);
  const section:RoadSection={points:[],left:[],right:[]};
  for(const s of stops){
   let i=1;while(i<lengths.length-1&&lengths[i]<s)i++;
   const t=(s-lengths[i-1])/((lengths[i]-lengths[i-1])||1),a=road.points[i-1],b=road.points[i];
   section.points.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);
   let left=own.left,right=own.right;
   for(const [end,joint] of ends.entries()){
    if(!joint)continue;
    const along=end?total-s:s;
    if(along>=joint.span)continue;
    const k=along/joint.span;
    left=joint.left+(own.left-joint.left)*k;right=joint.right+(own.right-joint.right)*k;
   }
   section.left.push(left);section.right.push(right);
  }
  out.set(road,section);
 }
 return out;
}
/** Kerb distances at a point on (or clipped from) the section's centreline. */
export function sectionAt(section:RoadSection,p:Point2):{left:number;right:number}{
 let best=Infinity,left=section.left[0],right=section.right[0];
 for(let i=1;i<section.points.length;i++){
  const a=section.points[i-1],b=section.points[i],dx=b[0]-a[0],dz=b[1]-a[1],l=dx*dx+dz*dz;
  const t=l?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dz)/l)):0,d=Math.hypot(p[0]-a[0]-dx*t,p[1]-a[1]-dz*t);
  if(d<best){best=d;left=section.left[i-1]+(section.left[i]-section.left[i-1])*t;right=section.right[i-1]+(section.right[i]-section.right[i-1])*t;}
 }
 return {left,right};
}
/** Middle of an eased carriageway: the line a road is clipped and drawn along. */
export const sectionMiddle=(section:RoadSection)=>offsetLineBy(section.points,section.left.map((left,i)=>(section.right[i]-left)/2));
/** A line moved sideways by its own amount at every vertex (positive to the right). */
export function offsetLineBy(line:readonly Point2[],metres:readonly number[]):Point2[]{
 return line.map((p,i):Point2=>{
  const a=line[Math.max(0,i-1)],b=line[Math.min(line.length-1,i+1)],dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz)||1;
  return [p[0]-dz/length*metres[i],p[1]+dx/length*metres[i]];
 });
}
/** Distance of a point from a road's mapped centreline, positive on the right, on the nearest segment. */
export function lateral(points:readonly Point2[],x:number,z:number):{offset:number;inside:boolean;along:number}{
 let best=Infinity,offset=0,inside=false,along=0,run=0;
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i],dx=b[0]-a[0],dz=b[1]-a[1],l=Math.hypot(dx,dz);
  if(l<1e-6)continue;
  const raw=((x-a[0])*dx+(z-a[1])*dz)/(l*l),t=Math.max(0,Math.min(1,raw)),d=Math.hypot(x-a[0]-dx*t,z-a[1]-dz*t);
  if(d<best){best=d;offset=Math.sign((x-a[0])*-dz+(z-a[1])*dx)*d;inside=raw>=0&&raw<=1;along=run+l*t;}
  run+=l;
 }
 return {offset,inside,along};
}

/** Dashed white centre line (白虛線): 4 m painted, 6 m gap. */
export const DASH_PAINT=4,DASH_GAP=6;
/** The painted stretches of a dashed line. `start` is the distance already covered before the line's first point. */
export function dashes(line:readonly Point2[],start:number,paint=DASH_PAINT,gap=DASH_GAP):Point2[][]{
 const out:Point2[][]=[],period=paint+gap;let run:Point2[]=[],covered=start;
 for(let i=1;i<line.length;i++){
  const a=line[i-1],b=line[i],length=Math.hypot(b[0]-a[0],b[1]-a[1]);
  if(length<1e-6)continue;
  const point=(d:number):Point2=>[a[0]+(b[0]-a[0])*d/length,a[1]+(b[1]-a[1])*d/length];
  let d=0;
  while(d<length-1e-9){
   const phase=((covered+d)%period+period)%period,painted=phase<paint;
   const step=Math.min(length-d,(painted?paint:period)-phase);
   if(painted){if(!run.length)run.push(point(d));run.push(point(d+step));}
   // The stretch ends inside this segment: close it.
   if(painted&&d+step<length-1e-9||!painted){if(run.length>1)out.push(run);run=[];}
   d+=step;
  }
  covered+=length;
 }
 if(run.length>1)out.push(run);
 return out;
}
/**
 * Distance along the street before each road starts, so that a pattern runs on through the pieces a street is
 * cut into: the lengths of the pieces that lead, tail to head, into this one.
 */
export function streetMileage<R extends {id:string;name?:string|null;points:Point2[]}>(roads:readonly R[]):(road:R)=>number{
 const length=(r:R)=>{let n=0;for(let i=1;i<r.points.length;i++)n+=Math.hypot(r.points[i][0]-r.points[i-1][0],r.points[i][1]-r.points[i-1][1]);return n;};
 const cache=new Map<R,number>();
 return road=>{
  const known=cache.get(road);
  if(known!==undefined)return known;
  let total=0,at=road;
  const seen=new Set<R>([road]);
  for(;;){
   const head=at.points[0];
   const before=roads.find(r=>!seen.has(r)&&r.points.length>1&&r.name===road.name&&corridorOf(r).corridorId===corridorOf(road).corridorId
    &&Math.hypot(r.points[r.points.length-1][0]-head[0],r.points[r.points.length-1][1]-head[1])<.3);
   if(!before)break;
   seen.add(before);total+=length(before);at=before;
  }
  cache.set(road,total);
  return total;
 };
}
