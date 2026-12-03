import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import * as T from 'three';
import { addCampusProps, animateCampus } from '../src/walk-art';
import type { Point2 } from '../src/walk-types';
import type { WalkWorld } from '../src/walk-world';
import { inside, nearestOnPolygon } from '../src/walk/v12-geometry';
import { parseSeaExtras } from '../src/walk/water-v14-data';
import type { DecorBoat } from '../src/world/water-v14-types';
import { loadRideAsset } from '../tools/ride-assets';

const raw=JSON.parse(readFileSync('public/data/sea.json','utf8'));
const sea=parseSeaExtras(raw);
const orbits=sea.decorBoats!;

it('五艘裝飾船的整個漂移橢圓與船殼都在實際可航外框之外',()=>{
  expect(sea.decorBoats).toHaveLength(5);
  expect(sea.routes).toHaveLength(3);
  const regions=[sea.swim!.polygon,...sea.routes.map(route=>route.corridor)];
  for(const boat of orbits)for(const region of regions){
    // In ellipse-normalized space the filled orbit is the unit disk. A hull
    // disk of radius h is contained in a disk of radius h / min(semiaxes).
    const [x,z]=boat.center, minor=boat.r*.5;
    const normalized:Point2[]=region.map(p=>[(p[0]-x)/boat.r,(p[1]-z)/minor]);
    expect(inside([0,0],normalized),boat.id).toBe(false);
    const nearest=nearestOnPolygon([0,0],normalized);
    expect(Math.hypot(...nearest),boat.id).toBeGreaterThan(1+boat.hullRadiusM/minor);
  }
});

async function loadBoats(orbits?:readonly DecorBoat[],useShippedModel=false) {
  const art=new T.Group(), display=new T.Group();
  art.name='Campus art';display.add(art);
  const world={display} as WalkWorld;
  let sailLoads=0;
  const obstacles=await addCampusProps(world,async path=>{
    if(path.endsWith('/sailboat.glb')){
      sailLoads++;
      if(useShippedModel)return loadRideAsset('public/'+path);
    }
    const scene=new T.Group();
    scene.add(new T.Mesh(new T.BoxGeometry(1,1,1),new T.MeshStandardMaterial()));
    return {scene};
  },p=>p,()=>true,undefined,orbits);
  const group=display.getObjectByName('Sailboats');
  const mesh=group?.children[0] as T.InstancedMesh | undefined;
  return {world,group,mesh,sailLoads,obstacles};
}

it('只載一次實際 GLB；起始相位、逐幀位置與完整可見範圍使用同一組航跡',async()=>{
  const {world,group,mesh,sailLoads,obstacles}=await loadBoats(orbits,true);
  expect(sailLoads).toBe(1);
  expect(group?.children).toHaveLength(1);
  expect(mesh).toBeInstanceOf(T.InstancedMesh);
  expect(mesh!.count).toBe(5);
  expect(Array.isArray(mesh!.material)).toBe(false);
  expect(obstacles.some(o=>o.id.includes('Sailboats'))).toBe(false);

  const matrix=new T.Matrix4(), point=new T.Vector3(), vertices=mesh!.geometry.getAttribute('position');
  // Verify the production culling bounds with real decoded model vertices.
  const verify=(time:number)=>{
    for(const [i,orbit] of orbits.entries()){
      mesh!.getMatrixAt(i,matrix);
      const angle=time*.00004+orbit.phase;
      const origin=new T.Vector3().setFromMatrixPosition(matrix);
      expect(origin.x).toBeCloseTo(orbit.center[0]+orbit.r*Math.cos(angle),4);
      expect(origin.z).toBeCloseTo(orbit.center[1]+orbit.r*.5*Math.sin(angle),4);
      for(let v=0;v<vertices.count;v++){
        point.fromBufferAttribute(vertices,v).applyMatrix4(matrix);
        if(!mesh!.boundingSphere!.containsPoint(point) || !mesh!.boundingBox!.containsPoint(point))
          throw new Error(orbit.id+' 的可見範圍未涵蓋模型');
        if(Math.hypot(point.x-origin.x,point.z-origin.z)>orbit.hullRadiusM+1e-5)
          throw new Error(orbit.id+' 的模型伸出預留的船身淨空');
      }
    }
  };
  verify(0);
  for(let k=0;k<24;k++){const time=2*Math.PI/.00004*k/24;animateCampus(world,time);verify(time);}
});

it('缺少 v14 資料沿用原五條航跡，明確為空時不在新航道放入舊船',async()=>{
  const old={...raw};
  delete old.decorBoats;
  expect(parseSeaExtras(old).decorBoats).toBeUndefined();
  const {world,mesh}=await loadBoats(parseSeaExtras(old).decorBoats);
  animateCampus(world,3500);
  const matrix=new T.Matrix4(), p=new T.Vector3();
  for(let i=0;i<5;i++){
    mesh!.getMatrixAt(i,matrix);p.setFromMatrixPosition(matrix);
    const angle=3500*.00004+i*1.3, r=30+8*i;
    expect(p.x).toBeCloseTo(-420-i*110+r*Math.cos(angle),4);
    expect(p.z).toBeCloseTo(40+i*85+r*.5*Math.sin(angle),4);
  }
  const empty=await loadBoats(parseSeaExtras({...raw,decorBoats:[]}).decorBoats);
  expect(empty.mesh).toBeUndefined();expect(empty.sailLoads).toBe(0);
});
