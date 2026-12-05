/**
 * Landmarks beyond the walkable district, drawn as one vertex-coloured mesh: the Pier-2 Penglai warehouses and
 * the C13 light-rail stop to the east, and the former British consulate (residence on its hill, office at the
 * foot) to the south-west. Outlines are OSM footprints in world metres (artifacts/v15/w1/landmark-coords.json).
 */
import * as T from 'three';
import type { Point2 } from '../walk-types';
import type { Terrain } from './terrain';

type HeightAt=(x:number,z:number)=>number|null;
/** Penglai warehouses B3, B4 and B6–B10: OSM way and outline. The two long sheds are grey rendered, the rest brick. */
const WAREHOUSES:{osmId:number;grey?:true;outline:Point2[]}[]=[
 {osmId:203314724,grey:true,outline:[[1171.51,684.83],[1236.55,717.96],[1228.11,735.32],[1162.96,702.62]]},
 {osmId:203314721,grey:true,outline:[[1171.53,683.29],[1182.25,663.75],[1248.67,696.33],[1238.19,717.13]]},
 {osmId:203315640,outline:[[1267.92,624.35],[1285.92,633.59],[1267.85,668.35],[1249.83,659.1]]},
 {osmId:1248239050,outline:[[1246.65,613.64],[1264.66,622.89],[1246.59,657.64],[1228.56,648.39]]},
 {osmId:1248239051,outline:[[1225.4,602.85],[1243.4,612.09],[1225.33,646.85],[1207.32,637.6]]},
 {osmId:1248239052,outline:[[1204.19,592.27],[1222.2,601.51],[1204.13,636.26],[1186.12,627.02]]},
 {osmId:1248239053,outline:[[1183.1,581.28],[1201.11,590.52],[1183.03,625.27],[1165.02,616.03]]},
];
/** The two platform canopies of light-rail stop C13 (駁二蓬萊). */
const C13_ROOFS:{osmId:number;outline:Point2[]}[]=[
 {osmId:1056803930,outline:[[1368.77,665.84],[1366.8,669.79],[1381.79,677.18],[1383.75,673.23]]},
 {osmId:1056803931,outline:[[1371.77,659.61],[1369.8,663.54],[1384.78,670.93],[1386.75,666.99]]},
];
const RESIDENCE:Point2[]=[[48.92,837.13],[57.04,841.1],[51.64,852.02],[60,856.1],[55.7,864.8],[49.07,861.56],[39.22,856.76]];
const OFFICE:Point2[]=[[81.98,971.37],[76.94,947.66],[86.16,945.73],[88.59,957.21],[98.43,955.15],[101.02,967.38],[91.51,969.36]];
/** The railway backdrop leaves these footprints to this module, so that nothing is drawn twice. */
export const FAR_LANDMARK_OSM_IDS:ReadonlySet<number>=new Set([...WAREHOUSES,...C13_ROOFS].map(b=>b.osmId));

/**
 * Schematic ground south of the terrain grid (示意): the drawn terrain ends at z = 752 halfway up Shaochuantou hill, and
 * no elevation data reaches the consulate. The slope continues the grid's last row, levels off about 30 m up
 * where the residence stands, and falls to a low shore terrace at the office.
 */
const HILL={x0:-20,x1:196,z0:752,z1:990,top:30};
function consulateHill(terrain:Terrain,x:number,z:number){
 const crest=Math.min(HILL.top,34*Math.exp(-(((x-52)/75)**2+((z-850)/62)**2)));
 const terrace=3*T.MathUtils.clamp(1.6-(((x-88)/40)**2+((z-960)/30)**2),0,1);
 const inside=T.MathUtils.smoothstep(x,HILL.x0,HILL.x0+30)*(1-T.MathUtils.smoothstep(x,HILL.x1-25,HILL.x1))*(1-T.MathUtils.smoothstep(z,HILL.z1-20,HILL.z1));
 const mound=Math.max(crest,terrace)*inside;
 const drawn=mound<.4?terrain.seaLevel-.8:mound;
 return T.MathUtils.lerp(terrain.heightAt(x,HILL.z0-.1)-.25,drawn,T.MathUtils.smoothstep(z,HILL.z0,HILL.z0+54));
}

export function hamasenFarLandmarks(terrain:Terrain,eastGround:HeightAt):T.Group{
 const group=new T.Group();
 group.name='Hamasen · far landmarks';
 group.userData.visualOnly=true;
 group.userData.terrainSeated=true;
 const positions:number[]=[],colours:number[]=[];
 type P=[number,number,number];
 const tri=(a:P,b:P,c:P,tint:T.Color)=>{positions.push(...a,...b,...c);for(let i=0;i<3;i++)colours.push(tint.r,tint.g,tint.b);};
 const quad=(a:P,b:P,c:P,d:P,tint:T.Color)=>{tri(a,b,c,tint);tri(a,c,d,tint);};
 const colour=(hex:string)=>new T.Color(hex);
 const centroid=(p:readonly Point2[]):Point2=>[p.reduce((n,q)=>n+q[0],0)/p.length,p.reduce((n,q)=>n+q[1],0)/p.length];
 /** Edges with their outward normal. */
 const edges=(outline:readonly Point2[])=>{
  const [cx,cz]=centroid(outline);
  return outline.map((a,i)=>{
   const b=outline[(i+1)%outline.length],length=Math.hypot(b[0]-a[0],b[1]-a[1])||1,tx=(b[0]-a[0])/length,tz=(b[1]-a[1])/length;
   let nx=-tz,nz=tx;
   if(nx*((a[0]+b[0])/2-cx)+nz*((a[1]+b[1])/2-cz)<0){nx=-nx;nz=-nz;}
   return {a,b,length,tx,tz,nx,nz};
  });
 };
 type Edge=ReturnType<typeof edges>[number];
 /** A flat panel standing on an edge, `out` metres proud of the wall. */
 const plate=(e:Edge,from:number,to:number,y0:number,y1:number,out:number,tint:T.Color)=>{
  const at=(s:number,y:number):P=>[e.a[0]+e.tx*s+e.nx*out,y,e.a[1]+e.tz*s+e.nz*out];
  quad(at(from,y0),at(to,y0),at(to,y1),at(from,y1),tint);
 };
 const seat=(outline:readonly Point2[],ground:HeightAt)=>{
  const heights=outline.map(p=>ground(p[0],p[1])).filter((y):y is number=>y!==null);
  return heights.length?Math.min(...heights)-.15:undefined;
 };

 // Penglai warehouses: long gabled sheds (切妻), dark tile roof, brick or grey rendered walls, about 8.5 m to the ridge.
 const tile=colour('#3b3e40'),door=colour('#4a3a33'),glass=colour('#59636a');
 for(const shed of WAREHOUSES){
  const y=seat(shed.outline,eastGround);
  if(y===undefined)continue;
  const wall=colour(shed.grey?'#a9a69c':'#a2573f'),eave=5.6,ridge=8.6;
  const sides=edges(shed.outline),long=Math.max(...sides.map(e=>e.length));
  for(const e of sides){
   plate(e,0,e.length,y,y+eave,0,wall);
   if(e.length>long*.7){
    // Roof slope from the eave (half a metre of overhang) up to the ridge over the shed's middle line.
    const other=sides.find(o=>o!==e&&o.length>long*.7)!;
    const mid=(p:Point2,q:Point2):P=>[(p[0]+q[0])/2,y+ridge,(p[1]+q[1])/2];
    const low=(p:Point2):P=>[p[0]+e.nx*.5,y+eave-.12,p[1]+e.nz*.5];
    // The opposite long side runs the other way round the outline: its end faces this side's start.
    quad(low(e.a),low(e.b),mid(e.b,other.a),mid(e.a,other.b),tile);
    plate(e,e.length*.06,e.length*.94,y+eave-1.5,y+eave-.6,.05,glass);
   }else{
    tri([e.a[0],y+eave,e.a[1]],[e.b[0],y+eave,e.b[1]],[(e.a[0]+e.b[0])/2,y+ridge,(e.a[1]+e.b[1])/2],wall);
    plate(e,e.length/2-2.2,e.length/2+2.2,y,y+4.2,.05,door);
   }
  }
 }

 // C13: a low platform under a white vaulted canopy on a row of posts.
 const white=colour('#eef0ee'),deck=colour('#b9b6ad'),post=colour('#dfe2e0');
 for(const roof of C13_ROOFS){
  const y=seat(roof.outline,eastGround);
  if(y===undefined)continue;
  const sides=edges(roof.outline),long=sides.reduce((a,b)=>a.length>b.length?a:b),width=Math.min(...sides.map(e=>e.length));
  const at=(along:number,across:number,h:number):P=>[long.a[0]+long.tx*along-long.nx*across,y+h,long.a[1]+long.tz*along-long.nz*across];
  quad(at(0,0,.35),at(long.length,0,.35),at(long.length,width,.35),at(0,width,.35),deck);
  quad(at(0,0,0),at(long.length,0,0),at(long.length,0,.35),at(0,0,.35),deck);
  quad(at(0,width,0),at(long.length,width,0),at(long.length,width,.35),at(0,width,.35),deck);
  const steps=5,arc=(k:number)=>3.5+.95*Math.sin(Math.PI*k/steps);
  for(let k=0;k<steps;k++)quad(at(-.6,width*k/steps,arc(k)),at(long.length+.6,width*k/steps,arc(k)),
   at(long.length+.6,width*(k+1)/steps,arc(k+1)),at(-.6,width*(k+1)/steps,arc(k+1)),white);
  for(const along of [.12,.5,.88].map(t=>t*long.length))for(const [du,dv] of [[1,0],[0,1]] as const){
   // Two crossed panels read as a post from every side.
   quad(at(along-.22*du,width/2-.22*dv,.35),at(along+.22*du,width/2+.22*dv,.35),at(along+.22*du,width/2+.22*dv,4.4),at(along-.22*du,width/2-.22*dv,4.4),post);
  }
 }

 // Consulate hill: a vegetated slope (示意, see consulateHill).
 const grass=colour('#5f8a4c'),scrub=colour('#4c7440'),shore=colour('#9a9482'),mix=new T.Color();
 const cols=18,rows=10;
 const hill=(i:number,j:number):P=>{
  const x=HILL.x0+(HILL.x1-HILL.x0)*i/cols,z=HILL.z0+(HILL.z1-HILL.z0)*j/rows;
  return [x,consulateHill(terrain,x,z),z];
 };
 for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
  const a=hill(i,j),b=hill(i+1,j),c=hill(i+1,j+1),d=hill(i,j+1),top=Math.max(a[1],b[1],c[1],d[1]);
  if(top<terrain.seaLevel)continue;
  const tint=top<2.2?shore:mix.copy(grass).lerp(scrub,.5+.5*Math.sin(i*1.7+j*2.3)).clone();
  quad(a,d,c,b,tint);
 }

 // Former British consulate: red brick with continuous round-arched verandas, hipped roofs.
 const brick=colour('#a8553f'),stone=colour('#ded8c8'),shade=colour('#3d302b'),roofTile=colour('#7c4f41');
 const consulate=(outline:Point2[],base:number,storeys:number,storey:number)=>{
  const [cx,cz]=centroid(outline),top=base+storeys*storey;
  for(const e of edges(outline)){
   plate(e,0,e.length,base-1.5,top,0,brick);
   plate(e,0,e.length,top-.3,top,.05,stone);
   const bays=Math.max(1,Math.floor(e.length/3.1)),bay=e.length/bays;
   for(let level=0;level<storeys;level++){
    const floor=base+level*storey;
    if(level)plate(e,0,e.length,floor-.18,floor+.18,.05,stone);
    for(let n=0;n<bays;n++){
     // Arch: a tall opening closed by a half round.
     const mid=(n+.5)*bay,half=bay*.34,spring=floor+storey*.52,point=(s:number,y:number):P=>[e.a[0]+e.tx*s+e.nx*.07,y,e.a[1]+e.tz*s+e.nz*.07];
     plate(e,mid-half,mid+half,floor+.35,spring,.07,shade);
     for(let k=0;k<4;k++){
      const a0=Math.PI*k/4,a1=Math.PI*(k+1)/4;
      tri(point(mid,spring),point(mid+half*Math.cos(a0),spring+half*Math.sin(a0)),point(mid+half*Math.cos(a1),spring+half*Math.sin(a1)),shade);
     }
    }
   }
  }
  // Hipped roof: eaves 0.7 m out, rising to a small flat at the middle.
  const eaveOf=(p:Point2):P=>[p[0]+(p[0]-cx)*.09,top,p[1]+(p[1]-cz)*.09],crown=(p:Point2):P=>[cx+(p[0]-cx)*.28,top+2.6,cz+(p[1]-cz)*.28];
  outline.forEach((p,i)=>{
   const q=outline[(i+1)%outline.length];
   quad(eaveOf(p),eaveOf(q),crown(q),crown(p),roofTile);
   tri(crown(p),crown(q),[cx,top+2.6,cz],roofTile);
  });
 };
 const [rx,rz]=centroid(RESIDENCE),[ox,oz]=centroid(OFFICE);
 consulate(RESIDENCE,consulateHill(terrain,rx,rz)-.3,2,4.3);
 consulate(OFFICE,consulateHill(terrain,ox,oz)-.3,1,5.2);

 const geometry=new T.BufferGeometry();
 geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
 geometry.setAttribute('color',new T.Float32BufferAttribute(colours,3));
 geometry.computeVertexNormals();
 // Seen from one side only at a distance: both faces are lit, so a panel's winding does not matter.
 const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial({vertexColors:true,roughness:.92,side:T.DoubleSide}));
 mesh.name='Hamasen · far landmark silhouettes';
 group.add(mesh);
 return group;
}
