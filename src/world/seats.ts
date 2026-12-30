import * as T from 'three';
import {soleSide,solveLimb} from '../walk/ride-rig';
import type {SupportAt} from '../walk/obstacles';
export interface SeatSpec {
 foot:[number,number];y?:number;yaw:number;pose:'chair';surfaceHeight:number;approachRadius:number;
 /** How far in front of `foot` the seated body is drawn (m, default SEAT_FORWARD). It clears the backrest and brings the
  * thighs to the seat's front edge; `foot` stays the anchor for approach, routes, props and the multiplayer sample. */
 forward?:number;
 /** Authored seats spawn their own bench. Free seats (existing benches, chairs, lecture seats) leave it out. */
 prop?:{kind:'bench';offset:[number,number,number];yaw:number;scale?:number};
}
export const SEAT_FORWARD=.1;
/** How far the knees are below the hips on a seat too high for the feet to reach the floor (m). */
const THIGH_DROP=.08;
/** A skirt spreads into the cushion: its hem is not what carries the body. */
const SKIRT_SINK=.04;
export interface Seat {id:string;spec:SeatSpec;foot:T.Vector3}
export interface SeatView {eyeHeight:number;pivotHeight:number;offsetX:number;offsetZ:number}
/** Shared occupancy for NPCs and player. A claim can only be released by its owner. */
export class SeatRegistry {
 enabled=true;
 private owners=new Map<string,string>();
 /** Seats added at run time (v17 amenities). Kept out of `specs`, which lists the authored seats that spawn a bench. */
 private extra=new Map<string,SeatSpec>();
 constructor(readonly specs:Record<string,SeatSpec>,private support:SupportAt,private terrain:(x:number,z:number)=>number){}
 add(id:string,spec:SeatSpec){if(this.specs[id])return false;this.extra.set(id,spec);return true;}
 remove(id:string){if(this.extra.delete(id))this.owners.delete(id);}
 /** `enabled` waits for the bench models of the authored seats; seats without a prop of their own do not. */
 private open(id:string){return this.enabled||this.extra.has(id);}
 get(id:string):Seat|undefined{const spec=this.specs[id]??this.extra.get(id);if(!spec)return;const [x,z]=spec.foot,reference=spec.y??this.terrain(x,z),y=spec.y??this.support(x,z,reference);return y===undefined?undefined:{id,spec,foot:new T.Vector3(x,y,z)};}
 /** The registered seat whose anchor is at `p` (a teammate's sample carries exactly that point). */
 at(p:readonly [number,number,number],radius=.3):Seat|undefined{
  let best:string|undefined,near=radius;
  const test=(id:string,s:SeatSpec)=>{const d=Math.hypot(s.foot[0]-p[0],s.foot[1]-p[2]);if(d<near&&(s.y===undefined||Math.abs(s.y-p[1])<1)){near=d;best=id;}};
  for(const id of Object.keys(this.specs))test(id,this.specs[id]);
  for(const [id,s] of this.extra)test(id,s);
  const seat=best===undefined?undefined:this.get(best);
  return seat&&Math.abs(seat.foot.y-p[1])<.6?seat:undefined;
 }
 claim(id:string,owner:string){if(!this.open(id))return false;const who=this.owners.get(id);if(who&&who!==owner)return false;if(!this.get(id))return false;this.owners.set(id,owner);return true;}
 release(id:string,owner:string){if(this.owners.get(id)===owner)this.owners.delete(id);}
 available(id:string,owner:string){return this.open(id)&&(!this.owners.has(id)||this.owners.get(id)===owner);}
}
export function withinSeatApproach(seat:Seat,foot:T.Vector3){return Math.hypot(foot.x-seat.foot.x,foot.z-seat.foot.z)<=seat.spec.approachRadius&&Math.abs(foot.y-seat.foot.y)<.2;}
export function seatApproach(seat:Seat){return seat.foot.clone().add(new T.Vector3(-Math.sin(seat.spec.yaw)*.48,0,-Math.cos(seat.spec.yaw)*.48));}
// Fable's zero offsets are provisional. Once written into the data, the explicit offset wins.
export function calibratedBenchOffset(spec:SeatSpec):T.Vector3{const offset=spec.prop?.offset;return new T.Vector3(...(!offset||offset.every(v=>v===0)?[0,0,.22]:offset));}
/** Where someone sits on a bench that already stands in the world: the inverse of the bench placement in
 * `addSeatProps`. `front` is the yaw of the bench's open side (glTF +Z, i.e. PropSpot.ry). */
export function benchSeatSpec(x:number,z:number,front:number,options:{surfaceHeight?:number;approachRadius?:number;depth?:number;y?:number}={}):SeatSpec{
 const depth=options.depth??.22;
 return {foot:[x+Math.sin(front)*depth,z+Math.cos(front)*depth],y:options.y,yaw:Math.atan2(-Math.sin(front),-Math.cos(front)),pose:'chair',surfaceHeight:options.surfaceHeight??.475,approachRadius:options.approachRadius??1.1};
}
const pos=(o:T.Object3D)=>o.getWorldPosition(new T.Vector3());
const setWorld=(o:T.Object3D,p:T.Vector3)=>{o.position.copy(o.parent?o.parent.worldToLocal(p.clone()):p);o.updateWorldMatrix(false,true);};
/** A skirt is skinned to the pelvis alone, so on a chair the thighs would come through its front. This is the same
 * geometry (shared buffers) with the front of the skirt handed to the thighs; it is worn only while seated. */
const draped=new WeakMap<T.BufferGeometry,T.BufferGeometry>();
function drapedSkirt(mesh:T.SkinnedMesh){
 const g=mesh.geometry,hit=draped.get(g);if(hit)return hit;
 const names=mesh.skeleton.bones.map(b=>b.name.replace(/\./g,'')),hips=names.indexOf('Hips'),L=names.indexOf('UpperLegL'),R=names.indexOf('UpperLegR');if(hips<0||L<0||R<0)return g;
 const {position:p,skinIndex:si,skinWeight:sw}=g.attributes,n=p.count,index=new Uint16Array(n*4),weight=new Float32Array(n*4);
 // Where the thighs are, from their own vertices: half their distance is the scale of everything below.
 const at=(bone:number)=>{const c=new T.Vector3();let top=-Infinity,m=0;for(let i=0;i<n;i++)for(let k=0;k<4;k++)if(si.getComponent(i,k)===bone&&sw.getComponent(i,k)>.6){c.x+=p.getX(i);c.z+=p.getZ(i);top=Math.max(top,p.getY(i));m++;}return c.divideScalar(m||1).setY(top);};
 const l=at(L),r=at(R),size=Math.abs(l.x-r.x)/2,smooth=T.MathUtils.smoothstep;
 for(let i=0;i<n;i++){
  let own=0;for(let k=0;k<4;k++){index[i*4+k]=si.getComponent(i,k);weight[i*4+k]=sw.getComponent(i,k);if(si.getComponent(i,k)===hips)own+=sw.getComponent(i,k);}
  if(own<.99)continue;
  const down=(l.y-p.getY(i))/size,t=smooth((p.getZ(i)-l.z)/size,-.5,1)*(.3*smooth(down,-.6,-.2)+.32*smooth(down,.1,1));if(!t)continue;
  const s=smooth((p.getX(i)-r.x)/(l.x-r.x),.2,.8);
  index.set([hips,L,R,0],i*4);weight.set([1-t,t*s,t*(1-s),0],i*4);
 }
 const out=new T.BufferGeometry();out.name=g.name;out.index=g.index;Object.assign(out.attributes,g.attributes);out.groups=g.groups;out.boundingBox=g.boundingBox;out.boundingSphere=g.boundingSphere;out.userData=g.userData;
 out.setAttribute('skinIndex',new T.BufferAttribute(index,4));out.setAttribute('skinWeight',new T.BufferAttribute(weight,4));draped.set(g,out);
 g.addEventListener('dispose',()=>{draped.delete(g);out.dispose();}); // its own two attributes go with the body it was made from
 return out;
}
/** Contact correction applied after Sit sampling, restored before the next mixer tick.
 * Body/pelvis shifts; independent foot targets and leg IK keep the soles on support. */
export class ChairPose {
 private bones=new Map<string,T.Object3D>();
 private ankles=new Map<string,T.Object3D>();
 private sink=0;
 private worn?:[T.SkinnedMesh,T.BufferGeometry][];
 /** Seated: the front of a skirt lies on the thighs. */
 private drape(on:boolean){
  if(on&&this.sink&&!this.worn){this.worn=[];this.model.traverse(o=>{if(o instanceof T.SkinnedMesh){this.worn!.push([o,o.geometry]);o.geometry=drapedSkirt(o);}});}
  else if(!on&&this.worn){for(const[o,g]of this.worn)o.geometry=g;this.worn=undefined;}
 }
 private samples:{mesh:T.SkinnedMesh;hips:number[];feet:{L:number[];R:number[]}}[]=[];
 private restore?:Map<T.Object3D,{p:T.Vector3;q:T.Quaternion}>;
 view?:SeatView;
 diagnostics?:{lift:number;contact:number;surface:number;feet:number[];legErrors:number[];eyeHeight:number;contactPoint:number[]};
 constructor(private model:T.Object3D,private root:T.Object3D){
  model.updateWorldMatrix(true,true);model.traverse(o=>{if(o instanceof T.Bone)this.bones.set(o.name.replace(/\./g,''),o);});
  for(const side of ['L','R']){const lower=this.bones.get('LowerLeg'+side),foot=this.bones.get('Foot'+side);if(lower&&foot){const ankle=new T.Object3D();ankle.position.copy(lower.worldToLocal(pos(foot)));lower.add(ankle);this.ankles.set(side,ankle);}}
  model.traverse(o=>{
   if(!(o instanceof T.SkinnedMesh)||o.userData.outlineHull)return;
   const hips:number[]=[],feet:{L:number[];R:number[]}={L:[],R:[]},a=o.geometry.attributes;
   if(!a.skinIndex||!a.skinWeight)return;
   for(let i=0;i<a.position.count;i++){
    const ids=[a.skinIndex.getX(i),a.skinIndex.getY(i),a.skinIndex.getZ(i),a.skinIndex.getW(i)],weights=[a.skinWeight.getX(i),a.skinWeight.getY(i),a.skinWeight.getZ(i),a.skinWeight.getW(i)];
    if(o.skeleton.bones[ids[weights.indexOf(Math.max(...weights))]]?.name==='Hips')hips.push(i);
    const side=soleSide(o,i);if(side)feet[side].push(i);
   }
   this.samples.push({mesh:o,hips,feet});
  });
  const pelvis=this.bones.get('Hips'),points=pelvis?this.points('hips'):[];
  if(pelvis&&points.length){const c=pos(pelvis),low=(p:T.Vector3[])=>Math.min(...p.map(v=>v.y)),core=points.filter(p=>Math.hypot(p.x-c.x,p.z-c.z)<.12);if(core.length&&low(core)-low(points)>.08)this.sink=SKIRT_SINK;}
 }
 release(){this.drape(false);if(this.restore){for(const[o,v]of this.restore){o.position.copy(v.p);o.quaternion.copy(v.q);}this.restore=undefined;this.model.updateWorldMatrix(true,true);}this.view=undefined;}
 private points(kind:'hips'|'L'|'R'){
  this.root.updateMatrixWorld(true); // SkinnedMesh updates bindMatrixInverse here (updateWorldMatrix alone does not).
  const points:T.Vector3[]=[];
  for(const s of this.samples){s.mesh.skeleton.update();for(const i of kind==='hips'?s.hips:s.feet[kind])points.push(s.mesh.getVertexPosition(i,new T.Vector3()).applyMatrix4(s.mesh.matrixWorld));}
  return points;
 }
 /** Height of the seated contact patch above the character origin, sampled on the Sit clip. */
 seatedContactOffset(){
  const hips=this.points('hips');
  return hips.length ? Math.min(...hips.map(p=>p.y))-this.root.position.y : 0;
 }
 apply(seat:Seat,physicalFoot:T.Vector3,support:SupportAt){
  const body=this.bones.get('Body'),head=this.bones.get('Head');if(!body||!head)return;
  this.restore=new Map();this.model.traverse(o=>this.restore!.set(o,{p:o.position.clone(),q:o.quaternion.clone()}));
  const forward=seat.spec.forward??SEAT_FORWARD,anchor=seat.foot.clone().add(new T.Vector3(-Math.sin(seat.spec.yaw)*forward,0,-Math.cos(seat.spec.yaw)*forward));
  const delta=anchor.clone().sub(this.root.position);delta.y=0;
  setWorld(this.model,pos(this.model).add(delta));this.model.updateWorldMatrix(true,true);
  const hips=this.points('hips');if(!hips.length){this.release();return;}
  const surface=seat.foot.y+seat.spec.surfaceHeight-this.sink;let lift=surface-Math.min(...hips.map(p=>p.y));
  const facing=new T.Vector3(-Math.sin(seat.spec.yaw),0,-Math.cos(seat.spec.yaw));
  const targets=['L','R'].map(side=>{const foot=this.bones.get('Foot'+side)!,points=this.points(side as 'L'|'R'),p=pos(foot);const y=support(p.x,p.z,seat.foot.y)??seat.foot.y;return {side,foot,target:p.add(new T.Vector3(0,y-Math.min(...points.map(p=>p.y)),0))};});
  setWorld(body,pos(body).add(new T.Vector3(0,lift,0)));
  let errors:number[]=[];
  for(let iteration=0;iteration<4;iteration++){
   if(iteration){const correction=surface-Math.min(...this.points('hips').map(p=>p.y));lift+=correction;setWorld(body,pos(body).add(new T.Vector3(0,correction,0)));}
   errors=[];
  for(const {side,foot,target}of targets){const upper=this.bones.get('UpperLeg'+side),lower=this.bones.get('LowerLeg'+side),end=this.ankles.get(side);if(!upper||!lower||!end)continue;
   // These bodies have short legs: with the soles on the floor an ordinary chair would leave them half standing at its
   // edge. The thighs lie on the seat and the shins hang down; the soles touch the floor only where the seat is low.
   const hip=pos(upper),knee=pos(lower),thigh=hip.distanceTo(knee),shin=knee.distanceTo(pos(end)),hang=hip.y-THIGH_DROP-shin;
   if(hang>target.y){const reach=Math.sqrt(thigh*thigh-THIGH_DROP*THIGH_DROP)-.01,side=target.clone().sub(hip),ahead=side.dot(facing);target.addScaledVector(facing,reach-ahead).setY(hang);}
   const pole=anchor.clone().add(new T.Vector3(side==='L'?-.2:.2,.35,-1).applyAxisAngle(new T.Vector3(0,1,0),seat.spec.yaw));
   solveLimb(upper,lower,end,target,pole);const reached=pos(end),error=reached.distanceTo(target);errors.push(error);
   // A seat too high for this body: the foot hangs from the shin instead of staying on the floor without it.
   setWorld(foot,error>.004?reached:target);
  }
  this.model.updateWorldMatrix(true,true);
  }
  const eye=pos(head);eye.y+=.14;
  this.drape(true);
  this.view={eyeHeight:eye.y-physicalFoot.y,pivotHeight:eye.y-physicalFoot.y-.1,offsetX:eye.x-physicalFoot.x,offsetZ:eye.z-physicalFoot.z};
  const contactPoint=this.points('hips').sort((a,b)=>a.y-b.y)[0];
  this.diagnostics={contactPoint:contactPoint.clone().sub(anchor).applyAxisAngle(new T.Vector3(0,1,0),-seat.spec.yaw).toArray(),lift,contact:Math.min(...this.points('hips').map(p=>p.y))+this.sink,surface:surface+this.sink,feet:['L','R'].map(side=>Math.min(...this.points(side as 'L'|'R').map(p=>p.y))),legErrors:errors,eyeHeight:this.view.eyeHeight};
 }
 /** Someone who sits still: put the hips and legs back where the last `apply` left them, without solving again (0.7 ms on
  * a desktop, several on a phone, for every seated teammate). The upper body keeps following its clip. */
 private solved?:Map<T.Object3D,{p:T.Vector3;q:T.Quaternion}>;
 keep(){this.solved=new Map();for(const o of [this.model,...['Body','UpperLegL','LowerLegL','FootL','UpperLegR','LowerLegR','FootR'].map(n=>this.bones.get(n))])if(o)this.solved.set(o,{p:o.position.clone(),q:o.quaternion.clone()});}
 reapply(){
  if(!this.solved)return;this.drape(true);this.restore=new Map();
  for(const[o,v]of this.solved){this.restore.set(o,{p:o.position.clone(),q:o.quaternion.clone()});o.position.copy(v.p);o.quaternion.copy(v.q);}
 }
 dispose(){this.release();for(const a of this.ankles.values())a.removeFromParent();}
}
