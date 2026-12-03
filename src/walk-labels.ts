/** Screen-space building labels (art-direction.md §7): pill + faculty underline, greedy de-overlap. */
import * as T from 'three';
import { FACULTY, BUILDING_FACULTY } from './walk-materials';

export interface CampusLabel {
 id:string;name:string;sub?:string;position:T.Vector3;priority:number;faculty?:string;
 accent?:string; distance?:number; overviewDistance?:number; approach?:T.Vector3; reach?:number;
}
export function prioritizeCampusLabels<T extends {l:CampusLabel;d:number}>(candidates:readonly T[],focused?:string):T[]{return [...candidates].sort((a,b)=>Number(b.l.id===focused)-Number(a.l.id===focused)||a.l.priority-b.l.priority||a.d-b.d);}
const safe=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));

export type LabelBox={x0:number;y0:number;x1:number;y1:number};
// Both building labels and companion nameplates respect the same fixed HUD.
export const LABEL_HUD_SELECTOR = '.walk-topbar,.walk-location,.walk-v12-status:not([hidden]),.q-hint:not([hidden]),.walk-floor-label,.walk-minimap,.walk-actions,.walk-stories,.walk-card:not([hidden]),.walk-welcome:not([hidden])';
const labelBox=(left:number,top:number,w:number,h:number):LabelBox=>({x0:left-4,y0:top-4,x1:left+w+4,y1:top+h+4});
const overlaps=(a:LabelBox,b:LabelBox)=>!(a.x1<b.x0||a.x0>b.x1||a.y1<b.y0||a.y0>b.y1);
/** Top edge for a w×h label whose natural top is `top`, or undefined when it cannot be shown. `placed` starts
 * with the `hud` HUD rectangles, then the labels already shown. Under a HUD element the label drops just below
 * it (up to 4 times) instead of vanishing; another label in the way still wins (priority order), and the label
 * must keep 40 px clear of the bottom edge. */
export function placeLabel(left:number,top:number,w:number,h:number,placed:readonly LabelBox[],hud:number,height:number):number|undefined{
 let box=labelBox(left,top,w,h),blocker=placed.findIndex(p=>overlaps(box,p));
 for(let tries=0;blocker>=0&&blocker<hud&&tries<4;tries++){
  top=placed[blocker].y1+8;box=labelBox(left,top,w,h);
  blocker=top+h>height-40?placed.length:placed.findIndex(p=>overlaps(box,p));
 }
 return blocker>=0?undefined:top;
}
export class LabelLayer {
 readonly root:HTMLDivElement;
 private readonly nodes=new Map<string,HTMLButtonElement>();
 private readonly sizes=new Map<string,{width:number;height:number}>();
 private readonly measure=new ResizeObserver(entries=>{
  for(const entry of entries){
   const size=entry.borderBoxSize[0],id=(entry.target as HTMLButtonElement).dataset.label!;
   if(size?.inlineSize&&size.blockSize)this.sizes.set(id,{width:size.inlineSize,height:size.blockSize});
  }
 });
 private readonly v=new T.Vector3();
 private focused?:string;
 setFocused(id?:string){this.focused=id;}
 constructor(host:HTMLElement,private readonly labels:CampusLabel[],onSelect:(id:string)=>void){
  this.root=document.createElement('div');this.root.className='walk-labels';this.root.setAttribute('aria-label','建築名牌');host.append(this.root);
  for(const l of labels){
   const b=document.createElement('button');b.className='walk-label';b.type='button';b.dataset.label=l.id;
   const fac=FACULTY[l.faculty??BUILDING_FACULTY[l.id]??'admin'];b.style.setProperty('--accent',l.accent??fac.ui);
   b.innerHTML=`<span>${safe(l.name)}</span>${l.sub?`<small>${safe(l.sub)}</small>`:''}`;b.hidden=true;
   b.addEventListener('click',e=>{e.stopPropagation();onSelect(l.id);});this.root.append(b);this.nodes.set(l.id,b);this.measure.observe(b);
  }
 }
 /** maxDistance limits labels in first/third-person walking; bird view shows the whole campus. */
 private occluders:T.Object3D[]=[];private readonly ray=new T.Raycaster();private occluded=new Set<string>();private lastOcclusion=-1e9;
 setOccluders(list:T.Object3D[]){this.occluders=list;}
 private refreshOcclusion(camera:T.PerspectiveCamera,ids:CampusLabel[]){
  this.occluded.clear();
  for(const l of ids){const dir=l.position.clone().sub(camera.position),d=dir.length();this.ray.set(camera.position,dir.normalize());this.ray.far=d-4;
   if(this.ray.intersectObjects(this.occluders,true).some(h=>{for(let o:T.Object3D|null=h.object;o;o=o.parent)if(!o.visible)return false;return true;}))this.occluded.add(l.id);}
 }
 update(camera:T.PerspectiveCamera,width:number,height:number,overview:boolean,avoid:DOMRect[]=[],now=performance.now()){
  const max=overview?(width<700?8:14):(width<700?3:5),limit=overview?2600:140,placed:LabelBox[]=avoid.map(r=>({x0:r.left,y0:r.top,x1:r.right,y1:r.bottom}));
  const hud=placed.length;
  const order=prioritizeCampusLabels(this.labels.map(l=>({l,d:camera.position.distanceTo(l.position)})).filter(({l,d})=>d<(overview?l.overviewDistance??limit:l.distance??limit*.6)),this.focused);
  if(overview)this.occluded.clear();else if(now-this.lastOcclusion>150){this.lastOcclusion=now;this.refreshOcclusion(camera,order.slice(0,10).map(o=>o.l));}
  const shown=new Set<string>();
  for(const {l,d} of order){
   if(shown.size>=max)break;
   if(this.occluded.has(l.id))continue;
   this.v.copy(l.position).project(camera);if(this.v.z>1||this.v.z<-1)continue;
   const x=(this.v.x*.5+.5)*width,y=(-this.v.y*.5+.5)*height;if(x<8||x>width-8||y<70||y>height-40)continue;
   const node=this.nodes.get(l.id)!,size=this.sizes.get(l.id),w=size?.width??Math.max(l.name.length*15,(l.sub?.length??0)*13)+28,h=size?.height??(l.sub?51:35);
   if(w>width-8)continue;
   const left=T.MathUtils.clamp(x-w/2,4,width-w-4);
   const top=placeLabel(left,y-h,w,h,placed,hud,height);
   if(top===undefined)continue;
   placed.push(labelBox(left,top,w,h));shown.add(l.id);
   const transform=`translate(${Math.round(left)}px,${Math.round(top)}px)`;
   const opacity=overview?T.MathUtils.clamp(1.15-d/limit,.6,1).toFixed(2):'1';
   if(node.style.transform!==transform)node.style.transform=transform;
   if(node.style.opacity!==opacity)node.style.opacity=opacity;
  }
  for(const [id,node] of this.nodes){const on=shown.has(id);if(node.hidden===on)node.hidden=!on;}
 }
 dispose(){this.measure.disconnect();this.root.remove();this.nodes.clear();this.sizes.clear();}
}
