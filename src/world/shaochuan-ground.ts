import * as T from 'three';
import type { ContextRoad, Point2 } from '../walk-types';
import { SHAOCHUAN_BRIDGE, SHAOCHUAN_CELLS, SHAOCHUAN_GROUND, SHAOCHUAN_RAILS } from './shaochuan';
import type { Terrain } from './terrain';

// Each run lists whole native DTM cells intersected by the pocket. A narrow path
// can cross a cell without containing any corner; corner tests would miss it.
const [left, north, right, south] = SHAOCHUAN_GROUND;
const cell = 4;
const columns = (right-left)/cell;
const cells = new Uint8Array(columns*(south-north)/cell);
for (const [z, start, end] of SHAOCHUAN_CELLS) {
  const row = (z-north)/cell*columns;
  cells.fill(1, row+(start-left)/cell, row+(end-left)/cell);
}

export function pocketCell(x:number, z:number) {
  return x>=left && x<right && z>=north && z<south &&
    cells[Math.floor((z-north)/cell)*columns+Math.floor((x-left)/cell)]===1;
}
export const touchesPocket = (x:number,z:number) =>
  pocketCell(x,z) || pocketCell(x+4,z) || pocketCell(x,z+4) || pocketCell(x+4,z+4);

export function addPocketTerrain(display:T.Group, collision:T.Group, terrain:Terrain, material:T.Material, shoreline:Point2[][]) {
  const [x0,z0,x1,z1] = SHAOCHUAN_GROUND;
  // Across the open hillside, only the tiles immediately around the camera
  // need their metre subdivisions. Both levels lie on the same DTM planes.
  const tile = 48;
  for (let z=z0; z<z1; z+=tile) for (let x=x0; x<x1; x+=tile) {
    const bounds:[number,number,number,number] = [x,z,Math.min(x+tile,x1),Math.min(z+tile,z1)];
    const native = terrain.mesh(bounds, undefined, 1, shoreline, pocketCell);
    if (!native.index?.count) { native.dispose(); continue; }
    const detail = terrain.mesh(bounds, undefined, 1 / terrain.meta.cell, shoreline, pocketCell);
    const fine = new T.Mesh(detail,material), far = new T.Mesh(native,material);
    collision.add(fine.clone());
    // The 1 m grid subdivides the same native triangles, including their diagonal.
    // The distant level is geometrically identical, with fewer triangles.
    const lod = new T.LOD();
    const cx=(bounds[0]+bounds[2])/2, cz=(bounds[1]+bounds[3])/2;
    lod.position.set(cx,terrain.heightAt(cx,cz),cz);
    for (const mesh of [fine,far]) {
      mesh.position.copy(lod.position).negate();
      mesh.name = 'DEM terrain · 哨船頭';
      mesh.receiveShadow = true;
      mesh.userData.keepSeparate = true;
    }
    lod.addLevel(fine,0); lod.addLevel(far,52,.08);
    display.add(lod);
  }
}

/** Town clipping can split an OSM way into IDs such as osm-35164847-outside-0-w6. */
export function mappedOsmWays(roads:readonly ContextRoad[]){
  const byWay=new Map<string,ContextRoad>();
  for(const road of roads){
    const match=/^osm-(\d+)(?:-outside|$)/.exec(road.id);
    if(match)byWay.set('shaochuan-'+match[1],road);
  }
  return byWay;
}

export const bridgeWidth = 3.6;

function onRailSegment([x,z]:Point2, a:Point2, b:Point2) {
  const dx=b[0]-a[0], dz=b[1]-a[1], length=Math.hypot(dx,dz);
  if (!length) return false;
  const along=((x-a[0])*dx+(z-a[1])*dz)/length;
  return along>=-.001 && along<=length+.001 && Math.abs((x-a[0])*dz-(z-a[1])*dx)<=length*.001;
}

/** The legacy quay leaves the bridge entrance open and the pocket's guarded west bank to its own rail. */
export function openBridgeMouth(a:Point2,b:Point2): [Point2,Point2][] {
  if (Math.min(a[1],b[1]) >= SHAOCHUAN_GROUND[1] && SHAOCHUAN_RAILS.some(line => line.some((q,i) =>
    i>0 && onRailSegment(a,line[i-1],q) && onRailSegment(b,line[i-1],q)))) return [];
  const [west,east] = SHAOCHUAN_BRIDGE;
  if (Math.max(a[0],b[0]) < west[0] || Math.min(a[0],b[0]) > east[0]) return [[a,b]];
  const dx=east[0]-west[0], dz=east[1]-west[1], length=Math.hypot(dx,dz);
  const across = ([x,z]:Point2) => ((z-west[1])*dx-(x-west[0])*dz)/length;
  const d0=across(a), d1=across(b), half=bridgeWidth/2;
  if (Math.min(d0,d1)>=half || Math.max(d0,d1)<=-half) return [[a,b]];
  const cuts=[0,1];
  for (const d of [-half,half]) {
    const t=(d-d0)/(d1-d0);
    if(t>0&&t<1) cuts.push(t);
  }
  cuts.sort((s,t)=>s-t);
  const at=(t:number):Point2=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
  const result:[Point2,Point2][]=[];
  for(let i=1;i<cuts.length;i++) {
    const t=(cuts[i]+cuts[i-1])/2;
    if(Math.abs(d0+(d1-d0)*t)>half) result.push([at(cuts[i-1]),at(cuts[i])]);
  }
  return result;
}
