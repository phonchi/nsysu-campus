import fs from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import * as T from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { CampusSky, PRESETS } from '../src/walk-sky';
import { V12Runtime } from '../src/walk/v12-runtime';
import { parseV12, type V12Data } from '../src/walk/v12-data';
import { parseSeaExtras } from '../src/walk/water-v14-data';
import { Avatar } from '../src/walk/avatar';
import type { RapierController } from '../src/walk/controller';
import { loadRideAsset } from '../tools/ride-assets';

const raw=JSON.parse(fs.readFileSync('public/data/sea.json','utf8'));
const sea=parseV12('sea',raw) as NonNullable<V12Data['sea']>;
const extras=parseSeaExtras(raw);
const allowed={allowed:true,recall:false,reasons:[]};
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});

function runtime(data:V12Data){
  const element=()=>Object.assign(new EventTarget(),{hidden:false,style:{},dataset:{},setAttribute(){},append(){},remove(){}});
  vi.stubGlobal('document',Object.assign(new EventTarget(),{createElement:element}));
  const physics={position:new T.Vector3(),canStand:()=>true,
    supportAt:(_x:number,_z:number,reference:number)=>reference} as unknown as RapierController;
  return new V12Runtime({data, host:element() as unknown as HTMLElement,scene:new T.Scene(),physics,avatar:new Avatar(),
    asset:p=>p,say:()=>{},cue:()=>{},modeChanged:()=>{},params:new URLSearchParams()});
}

it('海泳和船具加長遠霧；上岸、救援、泳池與總覽採各自原霧距',()=>{
  const rt=runtime({sea,seaExtras:extras,issues:[]});
  const scene=new T.Scene(), fog=new T.Fog(0xffffff);scene.fog=fog;
  const sky=new CampusSky(scene,new T.DirectionalLight(),{setClearColor(){}} as unknown as T.WebGLRenderer);
  const centre=new T.Vector3();
  // One 1.2 s step settles the ~1 s land/water fog ease.
  const update=(overview=false)=>sky.update(1.2,centre,overview,rt.onOpenWater);
  try{
    update();expect(fog.far).toBe(620);
    const beach=sea.waterBodies.find(w=>w.kind==='sea')!;
    expect(rt.swim.enter(beach,extras.swim!.transfers[0].shore,allowed)).toBe(true);
    for(const period of ['day','sunset','night'] as const){
      sky.set(period,true);update();
      expect(fog.near).toBe(PRESETS[period].walk[0]);
      expect(fog.far).toBeCloseTo(PRESETS[period].walk[1]*800/620,6);
      update(true);expect(fog.far).toBe(PRESETS[period].bird[1]);
    }
    sky.set('day',true);
    expect(rt.swim.exit()).toBeDefined();update();expect(fog.far).toBe(620);
    const pool=sea.waterBodies.find(w=>w.kind==='pool')!;
    expect(rt.swim.enter(pool,pool.entryPoints[0],allowed)).toBe(true);update();expect(fog.far).toBe(620);
    rt.swim.clear();
    for(const route of extras.routes){
      expect(rt.craft.rent(route,beach,route.dock.shore,allowed,extras)).toBe(true);
      update();expect(fog.far).toBe(800);
      expect(rt.craft.returnToShore()).toBeDefined();update();expect(fog.far).toBe(620);
    }
    rt.swim.enter(beach,extras.swim!.transfers[0].shore,allowed);
    rt.swim.recall();update();expect(fog.far).toBe(620);
    rt.swim.clear();
    // The ease is gradual: half a second after boarding, fog is between the land and water distances.
    expect(rt.craft.rent(extras.routes[0],beach,extras.routes[0].dock.shore,allowed,extras)).toBe(true);
    sky.update(.5,centre,false,rt.onOpenWater);expect(fog.far).toBeGreaterThan(620);expect(fog.far).toBeLessThan(800);
    rt.craft.returnToShore();
  } finally {rt.dispose();sky.dispose();}
});

it('缺少活動檔仍可建立 v14 水域景觀，舊資料不建立',()=>{
  const modern=runtime({sea,seaExtras:extras,issues:[]});
  const old=runtime({sea,seaExtras:parseSeaExtras({}),issues:[]});
  try{
    expect(modern.waterEvents).toBeUndefined();
    expect(modern.group.getObjectByName('far-research-vessel')).toBeDefined();
    expect(old.group.getObjectByName('far-research-vessel')).toBeUndefined();
  }finally{modern.dispose();old.dispose();}
});

it('61 顆外圈浮球共用出貨 GLB 的同一網格，保留來源節點變換',async()=>{
  const glb=await loadRideAsset('public/models/props/swim_buoy.glb');
  vi.spyOn(GLTFLoader.prototype,'loadAsync').mockImplementation(async url=>url.endsWith('swim_buoy.glb')?glb:{scene:new T.Group()} as GLTF);
  const rt=runtime({sea:{waterBodies:[],routes:[]},seaExtras:{...extras,routes:[],craftRack:undefined},issues:[]});
  try{
    await rt.load();
    const batches=rt.group.children.filter(o=>o.name==='Swim boundary buoys') as T.InstancedMesh[];
    expect(batches).toHaveLength(1);
    expect(batches[0]).toBeInstanceOf(T.InstancedMesh);
    expect(batches[0].count).toBe(61);
    const part=glb.scene.getObjectByProperty('isMesh',true) as T.Mesh;
    expect(batches[0].geometry).toBe(part.geometry);
    expect(batches[0].material).toBe(part.material);
    const matrix=new T.Matrix4(), want=new T.Matrix4();
    for(const [i,p] of extras.swim!.buoys.entries()){
      batches[0].getMatrixAt(i,matrix);want.makeTranslation(...p).multiply(part.matrixWorld);
      for(let k=0;k<16;k++)expect(matrix.elements[k]).toBeCloseTo(want.elements[k],4);
    }
  }finally{rt.dispose();}
});
