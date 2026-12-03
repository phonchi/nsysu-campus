import * as T from 'three';
import registry from '../../public/data/v12-sources.json';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {LABEL_HUD_SELECTOR,placeLabel,type LabelBox} from '../walk-labels';
import type {FarLandmark,SeaExtras} from '../world/water-v14-types';

const namedSources:Readonly<Record<string,string>>={'旗津旗後山':'S18','高雄燈塔':'S18','新海研3號':'S17'};
const verifiedUrls=new Map(registry.sources.map(source=>[source.id,source.url]));

/** A named feature must carry the registered source ID and its approved URL. */
export function farLandmarkLabel(mark:FarLandmark):string {
  if(!mark.named?.length)return mark.label;
  const verified=mark.named.every(name=>{
    const source=namedSources[name],url=verifiedUrls.get(source);
    return !!url&&mark.sources.includes(url)&&mark.sourceIds.some(id=>id===source);
  });
  return verified?mark.label:mark.labelFallback;
}

// A low coastal ridge falls more steeply on one flank. The summit has a small flat
// patch centred under the tower. All rings stay inside the verified footprint.
function hillGeometry(r:number) {
  const pos:number[]=[], colors:number[]=[], indices:number[]=[];
  const sides=12;
  for(const [tier,[radius,height,tint]] of [
    [1,-.045,0x756f61],[.94,.14,0x8c8874],[.68,.42,0x627768],[.36,.60,0x557260],[.20,.68,0x708065],
  ].entries()){
    const color=new T.Color(tint);
    for(let i=0;i<sides;i++){
      const a=i*2*Math.PI/sides;
      const ridge=1-.08*(1+Math.cos(3*a+.4))-.035*(1+Math.sin(5*a));
      const x=radius*ridge*Math.cos(a)+.08*Math.sin(tier*Math.PI/4);
      const z=.73*radius*ridge*Math.sin(a);
      pos.push(x*r, r*(height+(tier===0||tier===4?0:.045*Math.sin(a*2+.6))), z*r);
      colors.push(color.r,color.g,color.b);
      if(tier){
        const low=(tier-1)*sides+i,next=(tier-1)*sides+(i+1)%sides;
        indices.push(low,low+sides,next, next,low+sides,next+sides);
      }
    }
  }
  for(let i=1;i<sides-1;i++)indices.push(4*sides,4*sides+i+1,4*sides+i);
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  geo.setIndex(indices);geo.computeVertexNormals();geo.computeBoundingBox();
  return geo;
}

/** Octagonal stonework and gallery cut from one revolved cross-section. */
function towerGeometry(radius:number) {
  const profile=[
    [.86,0],[.86,.24],[.7,.25],[.57,2.93],[.79,2.96],[.79,3.12],
    [.49,3.16],[.49,3.59],[.64,3.63],[.64,3.70],[.09,3.98],[0,4.02],
  ];
  const geo=new T.LatheGeometry(profile.map(([x,y])=>new T.Vector2(x*radius,y*radius)),8);
  const paint=new T.Color(),colors:number[]=[];
  const pos=geo.getAttribute('position');
  for(let i=0;i<pos.count;i++){
    const h=pos.getY(i)/radius;
    paint.setHex(h>3.6?0x4e6260:h<.22?0xc7c5b5:0xfff5dc);
    colors.push(paint.r,paint.g,paint.b);
  }
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  geo.computeBoundingBox();
  return geo;
}

interface LabelAnchor {
  text:string;
  anchor:T.Vector3;
  limit:number;
  object?:T.Object3D;
  node?:HTMLSpanElement;
  width:number;
}

/** The labels share campus HUD collision rules and add no WebGL draw calls. */
export class WaterLabels {
  private readonly labels:LabelAnchor[]=[];
  private root?:HTMLDivElement;
  private readonly projected=new T.Vector3();
  private obstacles:LabelBox[]=[];
  private lastLayout=-Infinity;
  private bounds={left:0,top:0,width:0,height:0};

  add(text:string,anchor:T.Vector3,limit=Infinity,object?:T.Object3D){
    this.labels.push({text,anchor,limit,object,width:0});
  }

  update(host:HTMLElement,camera:T.PerspectiveCamera,enabled:boolean,far:number,now:number){
    if(!enabled){if(this.root && !this.root.hidden)this.root.hidden=true;return;}
    if(!this.root){
      this.root=document.createElement('div');
      this.root.className='walk-labels walk-water-labels';
      host.append(this.root);
      for(const item of this.labels){
        const node=document.createElement('span');
        node.className='walk-label';node.style.pointerEvents='none';node.style.cursor='default';
        node.textContent=item.text;this.root.append(node);item.node=node;
        // Conservative width works before the custom font is ready and avoids per-frame layout reads.
        item.width=Math.ceil(item.text.length*15.5+28);node.hidden=true;
      }
    }
    if(this.root.hidden){this.root.hidden=false;this.lastLayout=-Infinity;}
    if(now-this.lastLayout>180){
      this.lastLayout=now;
      const bounds=host.getBoundingClientRect();this.bounds=bounds;
      const selector=LABEL_HUD_SELECTOR+',.walk-label:not([hidden]),.walk-party-nameplate:not([hidden]),.q-objective,.walk-joystick';
      this.obstacles=[...host.querySelectorAll<HTMLElement>(selector)].filter(el=>!this.root!.contains(el)&&el.offsetParent)
        .map(el=>{const r=el.getBoundingClientRect();return {x0:r.left-bounds.left,y0:r.top-bounds.top,x1:r.right-bounds.left,y1:r.bottom-bounds.top};});
    }
    camera.updateMatrixWorld();
    const {width,height}=this.bounds;
    const placed=[...this.obstacles], hud=placed.length;
    // Show the moving vessel labels only during their authored visible periods.
    for(const item of this.labels){
      const node=item.node!;
      this.projected.copy(item.anchor);
      if(item.object)item.object.localToWorld(this.projected);
      const distance=this.projected.distanceTo(camera.position);
      if(item.object?.visible===false||distance>=Math.min(far,item.limit)){if(!node.hidden)node.hidden=true;continue;}
      this.projected.project(camera);
      const {x,y,z}=this.projected;
      if(z< -1||z>1||Math.abs(x)>.985||Math.abs(y)>.94||item.width>width-8){if(!node.hidden)node.hidden=true;continue;}
      const left=T.MathUtils.clamp((x*.5+.5)*width-item.width/2,4,width-item.width-4);
      const natural=(.5-y*.5)*height-32;
      let top:number|undefined;
      for(const offset of [0,-35,35]){
        const candidate=natural+offset;
        if(candidate<4||candidate+32>height-40)continue;
        top=placeLabel(left,candidate,item.width,30,placed,hud,height);
        if(top!==undefined)break;
      }
      if(top===undefined){if(!node.hidden)node.hidden=true;continue;}
      if(node.hidden)node.hidden=false;
      const transform=`translate(${Math.round(left)}px,${Math.round(top)}px)`;
      if(node.style.transform!==transform)node.style.transform=transform;
      placed.push({x0:left-4,y0:top-4,x1:left+item.width+4,y1:top+34});
    }
  }
  dispose(){this.root?.remove();this.labels.length=0;}
}

export class WaterLandmarks {
  private readonly group=new T.Group();
  private readonly solid=new T.MeshStandardMaterial({vertexColors:true,flatShading:true,roughness:.91});
  private readonly pulse:{lamp:T.MeshStandardMaterial;period:number}[]=[];
  private readonly geometries:T.BufferGeometry[]=[];
  private readonly materials:T.Material[]=[this.solid];

  constructor(parent:T.Group,extras:SeaExtras,labels:WaterLabels){
    parent.add(this.group);
    const tops=new Map<string,number>();
    for(const mark of extras.farLandmarks.filter(m=>m.kind==='hill')){
      const geo=hillGeometry(mark.footprintRadiusM);
      const mesh=this.mesh(mark.id,geo,this.solid);
      mesh.position.fromArray(mark.position);mesh.rotation.y=mark.yaw;mesh.scale.setScalar(mark.scale??1);
      const summit=mesh.position.y+geo.boundingBox!.max.y*mesh.scale.y;
      tops.set(mark.id,summit);
      labels.add(farLandmarkLabel(mark),new T.Vector3(mesh.position.x,summit+1,mesh.position.z));
    }
    for(const mark of extras.farLandmarks.filter(m=>m.kind==='lighthouse')){
      const top=mark.placement?.heightMode==='model-top'?tops.get(mark.placement.anchor):undefined;
      if(top===undefined)continue;
      const r=mark.footprintRadiusM, scale=mark.scale??1;
      const mesh=this.mesh(mark.id,towerGeometry(r),this.solid);
      mesh.position.set(mark.position[0],top,mark.position[2]);mesh.scale.setScalar(scale);mesh.rotation.y=mark.yaw;
      const lamp=this.light(mark.light?.color??'#fff4d0');
      const lens=this.mesh(mark.id+'-lens',new T.CylinderGeometry(.53*r,.53*r,.40*r,8),lamp);
      lens.position.copy(mesh.position);lens.position.y+=3.38*r*scale;lens.scale.setScalar(scale);lens.rotation.y=mark.yaw;
      if(mark.light?.periodS)this.pulse.push({lamp,period:mark.light.periodS});
      labels.add(farLandmarkLabel(mark),new T.Vector3(mesh.position.x,top+4.02*r*scale+2,mesh.position.z));
    }
    const lenses:T.BufferGeometry[]=[];
    for(const mark of extras.farLandmarks.filter(m=>m.kind==='beacon')){
      const r=mark.footprintRadiusM,scale=mark.scale??1;
      const mesh=this.mesh(mark.id,new T.CylinderGeometry(.30*r,.47*r,3.6*r,8),
        // One neutral colour: the sources do not support real breakwater light colours (spec §3).
        this.paint(0xd9d4c7));
      mesh.position.fromArray(mark.position);mesh.position.y+=1.8*r*scale;mesh.scale.setScalar(scale);
      const height=mark.position[1]+3.6*r*scale;
      // Both schematic beacons share one draw for their steady warm lenses.
      lenses.push(new T.CylinderGeometry(.35*r*scale,.35*r*scale,.42*r*scale,8)
        .translate(mesh.position.x,height+.21*r*scale,mesh.position.z));
      labels.add(farLandmarkLabel(mark),new T.Vector3(mesh.position.x,height+2,mesh.position.z));
    }
    if(lenses.length){
      const merged=mergeGeometries(lenses)!;
      lenses.forEach(g=>g.dispose());
      this.mesh('harbor-beacon-lenses',merged,this.light('#fff1bb'));
    }
  }
  private paint(color:number){
    const m=new T.MeshStandardMaterial({color,roughness:.85});this.materials.push(m);return m;
  }
  private light(color:string){
    const m=new T.MeshStandardMaterial({color,emissive:color,emissiveIntensity:1.8});
    this.materials.push(m);return m;
  }
  private mesh(name:string,geometry:T.BufferGeometry,material:T.Material){
    const mesh=new T.Mesh(geometry,material);
    this.geometries.push(geometry);mesh.name=name;this.group.add(mesh);return mesh;
  }
  advance(t:number){
    for(const {lamp,period} of this.pulse){
      // A brief bright pass once per turn. The lens stays dimly visible between passes.
      const beam=Math.max(0,Math.cos(2*Math.PI*t/period));
      lamp.emissiveIntensity=.08+2.4*Math.pow(beam,8);
    }
  }
  dispose(){
    this.group.removeFromParent();this.geometries.forEach(g=>g.dispose());this.materials.forEach(m=>m.dispose());
  }
}
