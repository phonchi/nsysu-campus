/** v21: storeys are closed from below (slab soffits, basement lids) and a basement floor has no pit.
 * The display checks read triangle facing straight from the geometry: the node world has no walk-art
 * materials, and in the game those are one-sided, so only a face that looks down is a ceiling. */
import { beforeAll, afterAll, expect, it } from 'vitest';
import * as T from 'three';
import { buildRuntimeWorld } from './world-fixture';
import { RapierController, initPhysics } from '../src/walk/controller';
import { effectiveRooms, floorY, storey, FLOOR_HEIGHT, SOFFIT_GAP, BASEMENT_LID } from '../src/walk-world';
import { normalizeLift } from '../src/walk/lift';
import { CampusLod } from '../src/walk-lod';
import type { CampusStructure, Point2, StairCore, WalkBuilding, WalkFloor } from '../src/walk-types';

let physics:RapierController,world:ReturnType<typeof buildRuntimeWorld>['world'],structure:CampusStructure,data:WalkBuilding[];
beforeAll(async()=>{await initPhysics();({world,structure,data}=buildRuntimeWorld());physics=new RapierController(world.collision);world.display.updateMatrixWorld(true);},60000);
afterAll(()=>physics?.dispose());

const inside=(p:Point2,poly:Point2[])=>{let c=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const a=poly[i],b=poly[j];if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])c=!c;}return c;};
const edgeDistance=(p:Point2,poly:Point2[])=>Math.min(...poly.map((a,i)=>{const b=poly[(i+1)%poly.length],dx=b[0]-a[0],dz=b[1]-a[1],l=dx*dx+dz*dz,t=l?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dz)/l)):0;return Math.hypot(p[0]-a[0]-dx*t,p[1]-a[1]-dz*t);}));
/** Inside the polygon, or within `pad` of its edge. */
const near=(p:Point2,poly:Point2[],pad:number)=>inside(p,poly)||edgeDistance(p,poly)<pad;
const coreRect=(c:StairCore):Point2[]=>{const ux=Math.cos(c.angle),uz=Math.sin(c.angle),vx=-uz,vz=ux,hl=c.length/2,hw=c.width/2,[cx,cz]=c.center;return [[cx-ux*hl-vx*hw,cz-uz*hl-vz*hw],[cx+ux*hl-vx*hw,cz+uz*hl-vz*hw],[cx+ux*hl+vx*hw,cz+uz*hl+vz*hw],[cx-ux*hl+vx*hw,cz-uz*hl+vz*hw]];};
const building=(id:string)=>data.find(b=>b.id===id)!;
const levelY=(b:WalkBuilding,f:WalkFloor)=>floorY(storey(f,Math.max(...b.floors.filter(f=>f.level!==99).map(f=>f.level))));
const ordered=(b:WalkBuilding)=>[...b.floors].sort((x,y)=>levelY(b,x)-levelY(b,y));
const toWorld=(id:string,[x,z]:Point2,y:number)=>new T.Vector3(x,y,z).applyMatrix4(world.frames.get(id)!);
/** Vertical openings on a floor: stair cores and lift shafts that pass through it. */
const shafts=(id:string,f:WalkFloor):Point2[][]=>[
 ...(structure.stairCores[id]??[]).filter(c=>c.levels.some(l=>l.floorId===f.id)).map(coreRect),
 ...(structure.lifts[id]??[]).map(l=>normalizeLift(l,id)).filter(l=>l.stops.some(s=>s.floorId===f.id)).map(l=>l.shaftPolygon)];
function* grid(f:WalkFloor,step:number):Generator<Point2>{
 const [x0,z0,x1,z1]=f.bounds,outline=f.access?.walkOutline??f.outline;
 for(let x=x0+step/2;x<x1;x+=step)for(let z=z0+step/2;z<z1;z+=step){const p:Point2=[x,z];if(inside(p,outline)&&edgeDistance(p,outline)>.35)yield p;}
}
/** Corridors and halls: not in a room, a service shaft, a stair core or a lift shaft. */
function publicPoints(id:string,f:WalkFloor,step:number){
 const rooms=effectiveRooms(f,structure).map(r=>r.polygon).filter(p=>p.length>=3);
 const blocked=[...rooms,...(f.verticalServices??[]).map(s=>s.polygon),...shafts(id,f)];
 return [...grid(f,step)].filter(p=>!blocked.some(poly=>near(p,poly,.35)));
}
/** Down-facing, near-horizontal display triangles of a floor group, in world space. */
function ceilings(floorId:string){
 const group=world.floors.find(f=>f.data.id===floorId)!.group,out:{a:T.Vector3;b:T.Vector3;c:T.Vector3}[]=[];
 group.traverse(o=>{
  if(!(o instanceof T.Mesh))return;
  const g=o.geometry as T.BufferGeometry,pos=g.attributes.position,ix=g.index,count=ix?ix.count:pos.count;
  for(let n=0;n<count;n+=3){
   const [a,b,c]=[0,1,2].map(k=>new T.Vector3().fromBufferAttribute(pos,ix?ix.getX(n+k):n+k).applyMatrix4(o.matrixWorld));
   const normal=b.clone().sub(a).cross(c.clone().sub(a));
   if(normal.lengthSq()>1e-10&&normal.normalize().y<-.9)out.push({a,b,c});
  }
 });
 return out;
}
const covers=(t:{a:T.Vector3;b:T.Vector3;c:T.Vector3},p:T.Vector3)=>{
 const s=(u:T.Vector3,v:T.Vector3)=>(v.x-u.x)*(p.z-u.z)-(v.z-u.z)*(p.x-u.x),d1=s(t.a,t.b),d2=s(t.b,t.c),d3=s(t.c,t.a);
 return !((d1<0||d2<0||d3<0)&&(d1>0||d2>0||d3>0));
};
/** Height of the lowest ceiling face over the point, between head height and one storey up. */
function ceilingOver(faces:ReturnType<typeof ceilings>,p:T.Vector3){
 let best:number|undefined;
 for(const t of faces)if(covers(t,p)&&t.a.y>p.y+1.9&&t.a.y<p.y+FLOOR_HEIGHT+.05&&(best===undefined||t.a.y<best))best=t.a.y;
 return best;
}
const unsupported=(id:string,f:WalkFloor,points:Point2[])=>{
 const y=levelY(building(id),f);
 return points.filter(p=>{const w=toWorld(id,p,y),s=physics.supportAt(w.x,w.z,y);return s===undefined||Math.abs(s-y)>.3;});
};

it('SC B1 and 1F public floors are supported everywhere (no pit to fall into)',()=>{
 for(const floorId of ['SC-B1','SC-1F']){
  const f=building('SC').floors.find(f=>f.id===floorId)!;
  // 1F atria sit on the campus ground, 0.135 m under the slab; the basement must have no opening at all.
  const points=publicPoints('SC',f,.5);
  expect(points.length,floorId).toBeGreaterThan(2000);
  expect(unsupported('SC',f,points),floorId).toEqual([]);
 }
});
it('every source void in a lowest basement is floor',()=>{
 const seen:string[]=[];
 for(const b of data){
  const lowest=ordered(b)[0];if(lowest.level>=0)continue;
  for(const hole of lowest.holes??[]){
   const pts=[...grid(lowest,.4)].filter(p=>inside(p,hole)&&edgeDistance(p,hole)>.3&&!shafts(b.id,lowest).some(s=>near(p,s,.3)));
   expect(pts.length,lowest.id).toBeGreaterThan(5);
   expect(unsupported(b.id,lowest,pts),lowest.id).toEqual([]);seen.push(lowest.id);
  }
 }
 expect(seen).toContain('SC-B1');
});
/** Edges of a void (1 m or longer) that a 0.2 m ball cannot cross at chest height, out of those tried. */
function sealedEdges(id:string,f:WalkFloor,hole:Point2[]){
 const y=levelY(building(id),f)+1;let tried=0,sealed=0;
 hole.forEach((a,i)=>{
  const b=hole[(i+1)%hole.length],dx=b[0]-a[0],dz=b[1]-a[1],L=Math.hypot(dx,dz);if(L<1)return;
  const mid:Point2=[(a[0]+b[0])/2,(a[1]+b[1])/2],n:Point2=[-dz/L*.7,dx/L*.7];
  let within:Point2=[mid[0]+n[0],mid[1]+n[1]],outside:Point2=[mid[0]-n[0],mid[1]-n[1]];
  if(!inside(within,hole))[within,outside]=[outside,within];
  if(!inside(within,hole)||inside(outside,hole))return;
  const from=toWorld(id,outside,y),to=toWorld(id,within,y);tried++;
  if(physics.sweep(from,to,.2)<from.distanceTo(to)-.01)sealed++;
 });
 return {tried,sealed};
}
it('a void listed in enclosedVoids is floor inside but cannot be walked into; SC B1 stays open',()=>{
 expect(structure.enclosedVoids).toEqual({'EN-B1':[0]});
 const en=building('EN').floors.find(f=>f.id==='EN-B1')!,hole=en.holes![0];
 const within=[...grid(en,.5)].filter(p=>inside(p,hole)&&edgeDistance(p,hole)>.4);
 expect(within.length).toBeGreaterThan(400);expect(unsupported('EN',en,within)).toEqual([]);
 const sealed=sealedEdges('EN',en,hole);
 expect(sealed.tried).toBeGreaterThanOrEqual(8);expect(sealed.sealed).toBe(sealed.tried);
 // The wall shows too: display faces stand on every long edge, up to the lid.
 const group=world.floors.find(f=>f.data.id==='EN-B1')!.group,box=new T.Box3();
 for(const p of hole)box.expandByPoint(toWorld('EN',p,levelY(building('EN'),en)));
 box.min.y+=BASEMENT_LID-.05;box.max.y+=BASEMENT_LID+.05;box.expandByVector(new T.Vector3(.2,0,.2));
 let tall=0;group.traverse(o=>{if(!(o instanceof T.Mesh))return;const pos=o.geometry.attributes.position,v=new T.Vector3();for(let i=0;i<pos.count;i++)if(box.containsPoint(v.fromBufferAttribute(pos,i).applyMatrix4(o.matrixWorld)))tall++;});
 expect(tall).toBeGreaterThan(40);
 // SC B1: the bottom of the north void is open corridor.
 const sc=building('SC').floors.find(f=>f.id==='SC-B1')!,open=sealedEdges('SC',sc,sc.holes![0]);
 expect(open.tried).toBeGreaterThanOrEqual(3);expect(open.sealed).toBeLessThan(open.tried);
});
it('basements are closed overhead by their own lid, open only at stairs and lifts',()=>{
 const seen:string[]=[];
 for(const b of data)for(const f of b.floors.filter(f=>f.level<0)){
  const y=levelY(b,f),faces=ceilings(f.id),points=publicPoints(b.id,f,1);
  expect(points.length,f.id).toBeGreaterThan(40);
  const open=points.filter(p=>ceilingOver(faces,toWorld(b.id,p,y))===undefined);
  expect(open.length?`${open.length} open, x ${Math.min(...open.map(p=>p[0])).toFixed(1)}..${Math.max(...open.map(p=>p[0])).toFixed(1)} z ${Math.min(...open.map(p=>p[1])).toFixed(1)}..${Math.max(...open.map(p=>p[1])).toFixed(1)}`:'',f.id).toBe('');
  // The lid is under the ground plane (-0.055) and above the 3.2 m room ceilings.
  const lid=ceilingOver(faces,toWorld(b.id,points[0],y))!;
  expect(lid-y,f.id).toBeCloseTo(BASEMENT_LID,2);expect(lid,f.id).toBeLessThan(-.1);
  // Stairs that climb out stay open.
  for(const core of (structure.stairCores[b.id]??[]).filter(c=>c.levels.some(l=>l.floorId===f.id)&&Math.max(...c.levels.map(l=>l.storey))>storey(f))){
   expect(ceilingOver(faces,toWorld(b.id,core.center,y)),core.id).toBeUndefined();
  }
  seen.push(f.id);
 }
 expect(seen.sort()).toEqual(['EC-B1','EN-B1','SC-B1']);
});
it('upper slabs have an underside: corridors under the next storey are closed overhead',()=>{
 // SC throughout, plus one building without a basement.
 for(const id of ['SC','CH']){
  const b=building(id),floors=ordered(b);
  for(let i=1;i<floors.length-1;i++){
   const f=floors[i],above=floors[i+1],y=levelY(b,f),slab=above.access?.walkOutline??above.outline;
   const openings=[...(above.holes??[]),...shafts(id,above)];
   const faces=ceilings(above.id);
   const points=publicPoints(id,f,1).filter(p=>inside(p,slab)&&edgeDistance(p,slab)>.4&&!openings.some(h=>near(p,h,.4)));
   expect(points.length,f.id).toBeGreaterThan(20);
   const open=points.filter(p=>{const top=ceilingOver(faces,toWorld(id,p,y));return top===undefined||Math.abs(top-(levelY(b,above)-SOFFIT_GAP))>.01;});
   expect(open,`${f.id} under ${above.id}`).toEqual([]);
  }
 }
});
it('the underside joins the room-ceiling batch and stays out of collision',()=>{
 for(const floorId of ['SC-B1','SC-1F','SC-2F','CH-2F']){
  const group=world.floors.find(f=>f.data.id===floorId)!.group;
  const meshes:T.Mesh[]=[];group.traverse(o=>{if(o instanceof T.Mesh&&(o.material as T.MeshStandardMaterial).color?.getHexString()==='e6e1d4')meshes.push(o);});
  expect(meshes.length,floorId).toBe(1);
 }
 // Collision: a ray cast up from the SC B1 corridor finds nothing below the 1F slab.
 const p=toWorld('SC',[-26,12.6],floorY(-1));
 const from=p.clone().setY(p.y+1.2),to=p.clone().setY(p.y+BASEMENT_LID+.1);
 expect(physics.sweep(from,to,.05)).toBeGreaterThan(from.distanceTo(to)-.01);
});
it('the overview cutaway of a basement lifts the lid off with the ceilings',()=>{
 // Last: the LOD adds shell groups to the shared world.
 const lod=new CampusLod(world,structure),group=world.floors.find(f=>f.data.id==='SC-B1')!.group;
 const lids:T.Mesh[]=[];group.traverse(o=>{if(o instanceof T.Mesh&&(o.material as T.MeshStandardMaterial).color?.getHexString()==='e6e1d4')lids.push(o);});
 try{
  lod.update(toWorld('SC',[-26,12.6],floorY(-1)),{overview:true,buildingId:'SC',floorId:'SC-B1'});
  expect(group.visible).toBe(true);expect(lids.length).toBe(1);expect(lids.every(m=>!m.visible)).toBe(true);
  lod.update(toWorld('SC',[-26,12.6],floorY(-1)),{overview:false,buildingId:'SC',floorId:'all'});
  expect(group.visible).toBe(true);expect(lids.every(m=>m.visible)).toBe(true);
  // From 1F the basement stays in detail, so its lid and the 2F underside are both drawn.
  lod.update(toWorld('SC',[-26,12.6],floorY(1)),{overview:false,buildingId:'SC',floorId:'all'});
  for(const id of ['SC-B1','SC-1F','SC-2F'])expect(world.floors.find(f=>f.data.id===id)!.group.visible,id).toBe(true);
 }finally{lod.dispose();}
});
