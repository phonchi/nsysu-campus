import {readFileSync} from 'node:fs';
import {Box3, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, PerspectiveCamera, Vector3} from 'three';
import {expect,it,vi} from 'vitest';
import {inside,nearestOnPolygon} from '../src/walk/v12-geometry';
import {WaterEventScene} from '../src/walk/water-event-view';
import {farLandmarkLabel,WaterLabels} from '../src/walk/water-landmarks';
import {parseSeaExtras} from '../src/walk/water-v14-data';
import type {Point2} from '../src/walk-types';

const extras=parseSeaExtras(JSON.parse(readFileSync('public/data/sea.json','utf8')));
const parentScene=()=>{
  const parent=new Group(),scene=new WaterEventScene(parent,extras,extras.swim!.surfaceY);
  return {parent,scene};
};

it('十四處 POI 各有常駐標示，北岬觀測點外有礁影，港口有成列浮標',()=>{
  const {parent,scene}=parentScene();
  const centres:Vector3[]=[],m=new Matrix4();
  try{
    parent.updateMatrixWorld(true);
    parent.traverse(o=>{
      if(!(o instanceof InstancedMesh))return;
      for(let i=0;i<o.count;i++){
        o.getMatrixAt(i,m);centres.push(new Vector3().setFromMatrixPosition(m).applyMatrix4(o.matrixWorld));
      }
    });
    for(const poi of extras.pois){
      const [x,,z]=poi.position;
      expect(centres.some(c=>Math.hypot(c.x-x,c.z-z)<.01),poi.id).toBe(true);
    }
    expect(centres.filter(c=>c.x>=-526&&c.x<=-517&&c.z<-470&&c.z>=-474).length).toBeGreaterThanOrEqual(3);
    const coast=extras.routes.find(r=>r.craft==='kayak')!.corridor;
    const warningFloats=centres.filter(c=>Math.abs(c.y-extras.swim!.surfaceY-.22)<.001&&
      Math.hypot(c.x+718,c.z-346)<80&&distance([c.x,c.z],nearestOnPolygon([c.x,c.z],coast))<.01);
    expect(warningFloats.length).toBe(5);
  }finally{scene.dispose();}
});

it('DOM 名牌只在正面且霧距內顯示，會避開 HUD，離開模式會收起',()=>{
  const elements:{hidden:boolean;textContent:string;style:Record<string,string>}[]=[];
  const elem=()=>Object.assign({hidden:false,textContent:'',style:{} as Record<string,string>,className:''},
    {append(){},remove(){},contains(){return false;}});
  vi.stubGlobal('document',{createElement(){const e=elem();elements.push(e);return e;}});
  const overlay={offsetParent:{},getBoundingClientRect:()=>({left:0,top:190,right:800,bottom:260})};
  const host={append(){},querySelectorAll:()=>[overlay],getBoundingClientRect:()=>({width:800,height:480,left:0,top:0})} as unknown as HTMLElement;
  const labels=new WaterLabels(),camera=new PerspectiveCamera(60,800/480,.1,1100);
  labels.add('測試燈塔',new Vector3(0,0,-250));
  try{
    labels.update(host,camera,true,800,0);
    expect(elements[1].textContent).toBe('測試燈塔');
    expect(elements[1].hidden).toBe(false);
    expect(Number(elements[1].style.transform.match(/,(-?\d+)px/)![1])).toBeGreaterThan(260);
    labels.update(host,camera,true,200,20);expect(elements[1].hidden).toBe(true);
    camera.rotation.y=Math.PI;
    labels.update(host,camera,true,800,40);expect(elements[1].hidden).toBe(true);
    labels.update(host,camera,false,800,60);expect(elements[0].hidden).toBe(true);
  }finally{labels.dispose();vi.unstubAllGlobals();}
});

it('塔身的正八角底面坐落在實際山形幾何頂面，燈頭依每四秒一次的資料閃爍',()=>{
  const {parent,scene}=parentScene();
  try{
    const mark=extras.farLandmarks.find(m=>m.kind==='lighthouse')!;
    const hill=parent.getObjectByName(mark.placement!.anchor) as Mesh;
    const tower=parent.getObjectByName(mark.id) as Mesh;
    const lamp=parent.getObjectByName(mark.id+'-lens') as Mesh;
    const hillBox=new Box3().setFromObject(hill,true),towerBox=new Box3().setFromObject(tower,true);
    expect(towerBox.min.y).toBeCloseTo(hillBox.max.y,5);
    const vertices=tower.geometry.getAttribute('position'),base=new Set<string>();
    for(let i=0;i<vertices.count;i++)if(Math.abs(vertices.getY(i))<.0001){
      base.add([vertices.getX(i),vertices.getZ(i)].map(n=>Math.round(n*1000)).join(','));
    }
    expect(base.size).toBe(8);
    const light=lamp.material as MeshStandardMaterial, peak=light.emissiveIntensity;
    expect(light.emissive.getHex()).not.toBe(0);
    scene.advance(mark.light!.periodS!/2,'sunset');
    expect(light.emissiveIntensity).toBeLessThan(peak*.1);
    scene.advance(mark.light!.periodS!/2,'sunset');
    expect(light.emissiveIntensity).toBeCloseTo(peak);
    expect((parent.getObjectByName('harbor-beacon-lenses') as Mesh).material).toHaveProperty('emissiveIntensity',1.8);
  }finally{scene.dispose();}
});

it('專名需要對應的已核實來源與網址，缺一項即用資料內的備用標籤',()=>{
  for(const mark of extras.farLandmarks){
    expect(farLandmarkLabel(mark)).toBe(mark.label);
    if(mark.named?.length){
      expect(farLandmarkLabel({...mark,sourceIds:[]})).toBe(mark.labelFallback);
      expect(farLandmarkLabel({...mark,sources:['https://invalid.local/']})).toBe(mark.labelFallback);
    }
  }
});

const xz=(p:number[]):Point2=>[p[0],p[2]];
const distance=(a:Point2,b:Point2)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function pointSegmentGap(p:Point2,a:Point2,b:Point2){
  const vx=b[0]-a[0],vz=b[1]-a[1];
  const t=Math.max(0,Math.min(1,((p[0]-a[0])*vx+(p[1]-a[1])*vz)/(vx*vx+vz*vz||1)));
  return distance(p,[a[0]+vx*t,a[1]+vz*t]);
}
function turn(a:Point2,b:Point2,c:Point2){return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);}
function segmentToPolygon(a:Point2,b:Point2,ring:Point2[]){
  if(inside(a,ring)||inside(b,ring))return 0;
  let d=Math.min(distance(a,nearestOnPolygon(a,ring)),distance(b,nearestOnPolygon(b,ring)));
  for(let i=0;i<ring.length;i++){
    const p=ring[i],q=ring[(i+1)%ring.length];
    if(turn(a,b,p)*turn(a,b,q)<0&&turn(p,q,a)*turn(p,q,b)<0)return 0;
    d=Math.min(d,pointSegmentGap(p,a,b));
  }
  return d;
}

it('六個遠景的完整足跡與航區分離，含兩艘船的整段掃掠及渲染模型',()=>{
  const {parent,scene}=parentScene();
  const rings=[extras.swim!.polygon,...extras.routes.map(r=>r.corridor)];
  try{
    expect(extras.farLandmarks).toHaveLength(6);
    for(const mark of extras.farLandmarks){
      const path=(mark.motion?.path??[mark.position]).map(xz);
      for(let i=0;i<path.length;i++){
        const next=path[i+1]??path[i];
        for(const ring of rings){
          expect(segmentToPolygon(path[i],next,ring)-mark.footprintRadiusM,mark.id).toBeGreaterThan(mark.kind==='vessel-research'?60:0);
        }
      }
      // Inspect transformed vertices, including the instanced hull and superstructure.
      const model=parent.getObjectByName(mark.id)!;
      model.updateWorldMatrix(true,true);
      let maxRadius=0;
      model.traverse(o=>{
        if(!(o instanceof Mesh))return;
        const positions=o.geometry.getAttribute('position');
        for(let i=0;i<positions.count;i++){
          const v=new Vector3().fromBufferAttribute(positions,i);
          if(o instanceof InstancedMesh){
            const instances=o;
            for(let j=0;j<instances.count;j++){
              const m=instances.matrixWorld.clone();instances.getMatrixAt(j,m);
              const q=v.clone().applyMatrix4(m).applyMatrix4(instances.matrixWorld);
              maxRadius=Math.max(maxRadius,Math.hypot(q.x-mark.position[0],q.z-mark.position[2]));
            }
          }else{
            v.applyMatrix4(o.matrixWorld);
            maxRadius=Math.max(maxRadius,Math.hypot(v.x-mark.position[0],v.z-mark.position[2]));
          }
        }
      });
      expect(maxRadius).toBeGreaterThan(0);
      expect(maxRadius,mark.id).toBeLessThanOrEqual(mark.footprintRadiusM+1e-5);
    }
  }finally{scene.dispose();}
});

it('全部 POI、六個遠景與進行中事件在十四個單材質 mesh 內，留一批給泳區浮球',()=>{
  const {parent,scene}=parentScene();
  try{
    expect(extras.pois).toHaveLength(14);
    scene.update({title:'',hint:'',points:[
      {kind:'gate',p:[-480,40],active:true},{kind:'dummy',p:[-435,82],active:true},
      {kind:'raft',p:[-366,60],active:true},{kind:'target',p:[-500,83],active:true},
    ]});
    let draws=0;
    parent.traverseVisible(o=>{if(o instanceof Mesh){
      expect(Array.isArray(o.material)).toBe(false);
      expect(o.castShadow).toBe(false);
      draws++;
    }});
    expect(draws).toBe(14);
  }finally{scene.dispose();}
});
