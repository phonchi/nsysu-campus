import {expect,it,vi} from 'vitest';
import * as T from 'three';
import {buildWalkWorld} from '../src/walk-world';
import {normalizeLift} from '../src/walk/lift';
import {decorateCampus} from '../src/walk-art';
import {CampusLod} from '../src/walk-lod';
import type {CampusStructure,WalkBuilding,WalkFloor} from '../src/walk-types';
// Tree texture painting is unrelated to lift culling and needs a DOM.
vi.mock('../src/render/foliage',async original=>({...await original<typeof import('../src/render/foliage')>(),buildTrees:()=>new T.Group()}));
const floor=(level:number):WalkFloor=>({id:`SC-${level}F`,level,label:`${level}F`,sourceId:'fixture',page:1,crop:null,bounds:[-5,-5,5,5],outline:[[-5,-5],[5,-5],[5,5],[-5,5]],rooms:[],stairs:[]});
const structure=():CampusStructure=>({version:12,placements:{SC:{x:0,z:0,scale:1,rotation:0,basis:'schematic'}},lifts:{},stairCores:{},roomOverrides:{},connectors:[],context:{landmarks:[],background:[],roads:[],water:[],sport:[]}});

it('hides a building\'s unmerged lift only while the whole building is drawn as its merged shell',()=>{
 const data:WalkBuilding[]=[{id:'SC',name:'理學院',floors:[floor(1),floor(2)]}],s=structure();
 s.lifts.SC=[normalizeLift({id:'fixture-lift',center:[0,0],size:2,angle:0,basis:'schematic',stops:data[0].floors.map(f=>({floorId:f.id,level:f.level,storey:f.level}))},'SC')];
 const world=buildWalkWorld(data,s);decorateCampus(world,s,undefined,0);
 const lift=world.display.getObjectByName('Lift fixture-lift')!;expect(lift).toBeTruthy();
 const lod=new CampusLod(world,s),opts={overview:false,buildingId:'SC',floorId:'all' as const};
 lod.update(new T.Vector3(500,0,500),opts);
 expect(world.display.getObjectByName('Campus LOD SC (merged)')!.visible).toBe(true);
 expect(lift.visible).toBe(false);
 // Walking up to the building restores the lift with the storey detail.
 lod.update(new T.Vector3(0,0,0),opts);
 expect(world.display.getObjectByName('Campus LOD SC (merged)')!.visible).toBe(false);
 expect(lift.visible).toBe(true);
 // Overview with this building selected keeps its lift for the cutaway.
 lod.update(new T.Vector3(500,0,500),{overview:true,buildingId:'SC',floorId:'SC-2F'});
 expect(lift.visible).toBe(true);
 lod.update(new T.Vector3(500,0,500),opts);lod.dispose();
 expect(lift.visible).toBe(true);
});
