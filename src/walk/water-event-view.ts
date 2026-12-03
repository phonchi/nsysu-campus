import * as T from 'three';
import type { Point2 } from '../walk-types';
import type { FarLandmark, SeaExtras, WaterPeriod, WaterPoi } from '../world/water-v14-types';
import type { WaterEventView } from './water-events';
import { PathSampler } from './v12-geometry';
import {WaterLandmarks, WaterLabels, farLandmarkLabel} from './water-landmarks';

const orange=0xf48451, teal=0x188981, cream=0xffedbe, ink=0x214854, wood=0xaa7548, yellow=0xffcb45;
type Part = 'box'|'float';

interface Shapes {
  box:T.BufferGeometry;
  float:T.BufferGeometry;
  paint:T.Material;
}

/** One batch per shape. Gates, pickups, and static POIs all share the same GPU geometry and paint. */
class Parts {
  private readonly batches: Partial<Record<Part,T.InstancedMesh>> = {};
  private readonly pose=new T.Object3D();
  private readonly color=new T.Color();

  constructor(private parent:T.Group, private shapes:Shapes) {}

  begin(maxParts:number) {
    for(const kind of ['box','float'] as const) {
      let batch=this.batches[kind];
      if(!batch || batch.instanceMatrix.count<maxParts) {
        if(batch){batch.removeFromParent();batch.dispose();}
        batch=new T.InstancedMesh(this.shapes[kind],this.shapes.paint,Math.max(1,maxParts));
        this.batches[kind]=batch;
        this.parent.add(batch);
      }
      batch.count=0;
    }
  }

  add(kind:Part,x:number,y:number,z:number,sx:number,sy:number,sz:number,color:number,pitch=0,yaw=0,roll=0) {
    const batch=this.batches[kind]!;
    this.pose.position.set(x,y,z);
    this.pose.scale.set(sx,sy,sz);
    this.pose.rotation.set(pitch,yaw,roll);
    this.pose.updateMatrix();
    batch.setMatrixAt(batch.count,this.pose.matrix);
    batch.setColorAt(batch.count,this.color.setHex(color));
    batch.count++;
  }

  finish() {
    for(const batch of Object.values(this.batches)) {
      batch.visible=batch.count>0;
      if(!batch.visible)continue;
      batch.instanceMatrix.needsUpdate=true;
      if(batch.instanceColor)batch.instanceColor.needsUpdate=true;
      batch.computeBoundingSphere();
    }
  }

  dispose() {
    for(const batch of Object.values(this.batches)) {batch.removeFromParent();batch.dispose();}
  }
}

function buoy(parts:Parts,x:number,z:number,y:number,color:number,height:number) {
  parts.add('float',x,y+.22,z,.95,.55,.95,color);
  parts.add('box',x,y+.35+height/2,z,.1,height,.1,cream);
  parts.add('box',x+.28,y+.24+height,z,.56,.36,.07,color);
}

function raft(parts:Parts,x:number,z:number,y:number,collection:boolean) {
  parts.add('float',x-1.15,y+.03,z,.65,.55,3.6,teal);
  parts.add('float',x+1.15,y+.03,z,.65,.55,3.6,teal);
  parts.add('box',x,y+.32,z,3.15,.25,3.15,wood);
  if(collection) {
    parts.add('box',x,y+.83,z,1,.85,.88,teal);
    parts.add('box',x,y+1.29,z,1.1,.11,.97,cream);
  }
  buoy(parts,x-1.6,z+1.3,y,collection?yellow:teal,1.8);
}

/** Five floats trace the actual nearby navigation limit on either side of the port lookout. */
function warningLine(parts:Parts,x:number,z:number,y:number,region:Point2[]) {
  const loop=[...region,region[0]].map(([px,pz]):[number,number,number]=>[px,y,pz]);
  const path=new PathSampler(loop);
  let arc=0,nearest=Infinity,along=0;
  for(let i=1;i<loop.length;i++){
    const [ax,,az]=loop[i-1],dx=loop[i][0]-ax,dz=loop[i][2]-az,len=Math.hypot(dx,dz);
    if(!len)continue;
    const t=T.MathUtils.clamp(((x-ax)*dx+(z-az)*dz)/(len*len),0,1);
    const d=Math.hypot(x-ax-t*dx,z-az-t*dz);
    if(d<nearest){nearest=d;along=arc+t*len;}
    arc+=len;
  }
  for(const offset of [-18,-9,0,9,18]){
    const [px,,pz]=path.point(T.MathUtils.euclideanModulo(along+offset,path.length));
    buoy(parts,px,pz,y,yellow,1.25);
  }
}

function paintPoi(parts:Parts,poi:WaterPoi,route?:Point2[]) {
  const [x,y,z]=poi.position;
  if(poi.kind==='raft' || poi.kind==='drop')raft(parts,x,z,y,poi.kind==='drop');
  else if(poi.kind==='rock')parts.add('float',x,y+.3,z,3.6,1.4,2.2,ink);
  else buoy(parts,x,z,y,poi.kind==='start'?orange:poi.kind==='marker'?yellow:teal,poi.kind==='start'?2.8:2);
  if(poi.id==='poi-north-reef'){
    // The lookout buoy stays in the player domain; the rocks stand beyond it toward the north coast.
    parts.add('float',x+30,y+1.2,z-23,7,4.8,5,0x6c756a,.22,.35,.22);
    parts.add('float',x+34,y+.8,z-21,6,3.2,4.2,0x929182,-.14,.57,-.12);
    parts.add('float',x+37,y+.3,z-23,4,2.5,4,0x686c61,.12,.18,.2);
  }
  if(poi.id==='poi-port-marker' && route?.length)warningLine(parts,x,z,y,route);
}

type Marker=WaterEventView['points'][number];
function paintMarker(parts:Parts,{kind,p:[x,z],active}:Marker,y:number,index:number) {
  switch(kind){
    case 'gate':
      // Two top shapes identify opposite sides even without color vision.
      buoy(parts,x,z,y,active?yellow:teal,active?3.2:2);
      parts.add(index%2===0?'float':'box',x,y+(active?3.8:2.6),z,.65,.65,.65,active?orange:cream);
      break;
    case 'raft': // The collection deck is already in the static POI batch; highlight its flag.
      parts.add('box',x-1.6,y+3.0,z+1.3,.1,1.8,.1,cream);
      parts.add('box',x-1.16,y+3.62,z+1.3,.88,.5,.08,yellow);
      break;
    case 'litter':
      parts.add('float',x,y+.25,z,.47,.36,.95,orange,-.12,.42);
      parts.add('box',x+.22,y+.39,z+.36,.26,.28,.31,cream,-.12,.42);
      break;
    case 'paddle':
      parts.add('box',x,y+.12,z,.11,.13,1.8,wood);
      parts.add('float',x,y+.14,z-.92,.45,.14,.74,yellow);
      parts.add('float',x,y+.14,z+.92,.45,.14,.74,yellow);
      break;
    case 'dummy':
      parts.add('float',x,y+.20,z,.55,.37,1.05,orange);
      parts.add('float',x,y+.32,z+.58,.38,.33,.39,cream);
      parts.add('float',x-.38,y+.12,z+.22,.46,.21,.22,orange);
      parts.add('float',x+.38,y+.12,z+.22,.46,.21,.22,orange);
      break;
    case 'target':
      // This tall pin remains visible above the ordinary POI marker.
      parts.add('float',x,y+4.2,z,.76,.86,.76,yellow);
      parts.add('box',x,y+3.1,z,.12,1.6,.12,yellow);
      break;
  }
}

interface Vessel {
  mark:FarLandmark;
  group:T.Group;
  parts:Parts;
  route?:PathSampler;
  point:Point2;
}

function vesselParts(parts:Parts,mark:FarLandmark) {
  const research=mark.kind==='vessel-research';
  // The bow and stern fit within the swept disc verified by the W1 generator.
  const length=mark.footprintRadiusM*1.7,width=length*(research ? .23 : .19);
  const base=research?teal:0x813c2e;
  parts.add('float',0,.35,0,width,2.8,length,base);
  parts.add('box',0,1.25,0,width*.8,1.6,length*.78,base);
  parts.add('box',0,3.6,-length*.22,width*.68,4,length*.22,cream);
  parts.add('box',0,5.95,-length*.22,width*.65,.78,length*.2,ink);
  if(research) {
    parts.add('box',0,6.8,-length*.2,.28,3,.28,cream);
    for(const side of [-1,1])parts.add('box',side*width*.28,4.5,length*.14,.32,5,.35,yellow);
    parts.add('box',0,7.0,length*.14,width*.58,.36,.36,yellow);
  } else {
    for(let i=0;i<3;i++)parts.add('box',0,3.4,length*(-.05+.14*i),width*.76,2.4,length*.12,i%2?teal:orange);
  }
}

export function waterEventHudLines(view?:WaterEventView) {
  if(!view)return [];
  const result=[view.title,view.hint].filter(Boolean);
  if(view.timer!==undefined){
    const s=Math.max(0,Math.floor(view.timer));
    result.push(`計時 ${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`);
  }
  return result;
}

/** V12 owns this group. The event engine reads the same vessel position the player sees. */
export class WaterEventScene {
  private readonly group=new T.Group();
  private readonly shapes:Shapes={
    box:new T.BoxGeometry(1,1,1),
    float:new T.SphereGeometry(.5,8,5),
    paint:new T.MeshStandardMaterial({roughness:.85,flatShading:true}),
  };
  private readonly poiParts=new Parts(this.group,this.shapes);
  private readonly activeParts=new Parts(this.group,this.shapes);
  private readonly vessels=new Map<string,Vessel>();
  private readonly labels=new WaterLabels();
  private readonly backdrop:WaterLandmarks;
  private previous:Marker[]=[];
  private time=0;

  constructor(parent:T.Group,extras:SeaExtras,private surfaceY:number) {
    this.group.name='水上事件';
    parent.add(this.group);
    const outer=extras.routes.find(r=>r.craft==='kayak')?.corridor;
    this.poiParts.begin(extras.pois.length*8+15);
    for(const p of extras.pois){
      paintPoi(this.poiParts,p,outer);
      this.labels.add(p.label??p.name,new T.Vector3(p.position[0],p.position[1]+3.5,p.position[2]),75);
    }
    this.backdrop=new WaterLandmarks(this.group,extras,this.labels);
    this.poiParts.finish();
    for(const mark of extras.farLandmarks){
      if(mark.kind!=='vessel-research'&&mark.kind!=='vessel-cargo')continue;
      const group=new T.Group(),parts=new Parts(group,this.shapes);
      group.name=mark.id;
      parts.begin(12);
      vesselParts(parts,mark);
      parts.finish();
      group.position.fromArray(mark.position);
      group.rotation.y=mark.yaw;
      this.group.add(group);
      this.labels.add(farLandmarkLabel(mark),new T.Vector3(0,9,0),Infinity,group);
      this.vessels.set(mark.id,{mark,group,parts,route:mark.motion && new PathSampler(mark.motion.path),point:[mark.position[0],mark.position[2]]});
    }
    this.advance(0,'day');
  }

  advance(dt:number,period:WaterPeriod) {
    if(Number.isFinite(dt)&&dt>0)this.time+=dt;
    this.backdrop.advance(this.time);
    for(const ship of this.vessels.values()){
      const motion=ship.mark.motion;
      ship.group.visible=!motion||motion.when.includes(period);
      if(!ship.group.visible||!motion||!ship.route)continue;
      const phase=this.time%motion.periodS/motion.periodS;
      const fraction=phase>.5?2-2*phase:2*phase;
      const pose=ship.route.pose(fraction*ship.route.length);
      ship.group.position.fromArray(pose.position);
      ship.group.rotation.y=pose.yaw+(phase>.5?Math.PI:0);
      ship.point=[pose.position[0],pose.position[2]];
    }
  }

  updateLabels(host:HTMLElement,camera:T.PerspectiveCamera,enabled:boolean,maxDistance:number,nowMs:number) {
    this.labels.update(host,camera,enabled,maxDistance,nowMs);
  }

  landmark(id:string):Point2|undefined {
    const ship=this.vessels.get(id);
    return ship?.group.visible?ship.point:undefined;
  }

  update(view?:WaterEventView) {
    const points=view?.points??[];
    if(points.length===this.previous.length&&points.every((p,i)=>{
      const q=this.previous[i];
      return p.kind===q.kind&&p.active===q.active&&p.p[0]===q.p[0]&&p.p[1]===q.p[1];
    }))return;
    this.activeParts.begin(points.length*8);
    points.forEach((point,i)=>paintMarker(this.activeParts,point,this.surfaceY,i));
    this.activeParts.finish();
    this.previous=points.map(p=>({...p,p:[p.p[0],p.p[1]]}));
  }

  dispose() {
    this.group.removeFromParent();
    this.labels.dispose();this.backdrop.dispose();
    this.poiParts.dispose();
    this.activeParts.dispose();
    for(const ship of this.vessels.values())ship.parts.dispose();
    this.vessels.clear();
    this.shapes.box.dispose();
    this.shapes.float.dispose();
    this.shapes.paint.dispose();
  }
}
