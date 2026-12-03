import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { Group, InstancedMesh } from 'three';
import { parseWaterEventData } from '../src/walk/water-event-data';
import { WaterEventScene, waterEventHudLines } from '../src/walk/water-event-view';
import { parseSeaExtras } from '../src/walk/water-v14-data';

const source = (name:string) => JSON.parse(readFileSync('public/data/'+name+'.json','utf8'));
const extras = parseSeaExtras(source('sea'));

describe('water-events.json 載入',()=>{
  it('完整讀取產生的資料、七種步驟、三條賽道與兩枚事件章',()=>{
    const parsed=parseWaterEventData(source('water-events'));
    expect(parsed.issues).toEqual([]);
    expect(parsed.data?.courses).toHaveLength(3);
    expect(parsed.data?.events).toHaveLength(11);
    expect(new Set(parsed.data?.events.flatMap(e=>e.steps.map(s=>s.kind)))).toEqual(new Set(['reach','gates','collect','hold','follow','tow','quiz']));
    expect(parsed.data?.stamps.map(s=>s.id)).toEqual(['sea-voyager','sea-master']);
  });

  it('局部壞資料只停用該筆以及引用壞賽道的活動',()=>{
    const raw=source('water-events');
    raw.courses[0].gates[0].a=[null,100];
    raw.events.find((e:{id:string})=>e.id==='we-wave-quiz').steps[0].questions[1].answer=8;
    raw.stamps.push(raw.stamps[0]);
    const {data,issues}=parseWaterEventData(raw);
    expect(data?.courses).toHaveLength(2);
    expect(data?.events).toHaveLength(9);
    expect(data?.events.map(e=>e.id)).not.toContain('we-buoy-race-sup');
    expect(data?.events.map(e=>e.id)).toContain('we-buoy-race-sail');
    expect(data?.stamps).toHaveLength(2);
    expect(issues).toHaveLength(4);
    expect(parseWaterEventData({version:8}).data).toBeUndefined();
  });
});

it('研究船與貨輪依同一條可見路徑移動，夜間隱藏；活動結束和離開時釋放資源',()=>{
  const parent=new Group(), scene=new WaterEventScene(parent,extras,extras.swim!.surfaceY);
  const mark=extras.farLandmarks.find(l=>l.kind==='vessel-research')!;
  const cargo=extras.farLandmarks.find(l=>l.kind==='vessel-cargo')!;
  const cargoStart=scene.landmark(cargo.id);
  const [a,b]=mark.motion!.path;
  expect(scene.landmark(mark.id)).toEqual([a[0],a[2]]);
  scene.advance(mark.motion!.periodS/2,'sunset');
  expect(scene.landmark(mark.id)?.[0]).toBeCloseTo(b[0],6);
  expect(scene.landmark(mark.id)?.[1]).toBeCloseTo(b[2],6);
  expect(scene.landmark(cargo.id)).not.toEqual(cargoStart);
  const model=parent.getObjectByName(mark.id)!;
  expect(model.visible).toBe(true);
  expect(scene.landmark(mark.id)).toEqual([model.position.x,model.position.z]);
  scene.advance(0,'night');
  expect(model.visible).toBe(false);
  expect(scene.landmark(mark.id)).toBeUndefined();
  expect(scene.landmark(cargo.id)).toBeUndefined();

  const meshes=():InstancedMesh[]=>{
    const found:InstancedMesh[]=[];
    parent.traverse(o=>{if(o instanceof InstancedMesh)found.push(o);});
    return found;
  };
  const instances=()=>meshes().reduce((n,m)=>n+m.count,0);
  const staticCount=instances(), raft=extras.pois.find(p=>p.kind==='drop')!;
  const view={title:'北岬淨海',hint:'把浮標送回回收浮台。',timer:125.9,points:[{
    kind:'raft' as const,p:[raft.position[0],raft.position[2]] as [number,number],active:true,
  }]};
  expect(waterEventHudLines(view)).toEqual(['北岬淨海','把浮標送回回收浮台。','計時 2:05']);
  scene.update(view);
  expect(instances()-staticCount).toBe(2); // one active flag only; the existing raft deck is retained
  scene.update(undefined);
  expect(instances()).toBe(staticCount);
  const all=meshes(), geometries=new Set(all.map(m=>m.geometry)), materials=new Set(all.map(m=>m.material));
  expect(geometries.size).toBe(2);
  expect(materials.size).toBe(1);
  const dispose=vi.fn();
  for(const g of geometries)g.addEventListener('dispose',dispose);
  for(const m of all)m.addEventListener('dispose',dispose);
  for(const material of materials){
    if(!Array.isArray(material))material.addEventListener('dispose',dispose);
  }
  scene.dispose();
  expect(parent.children).toHaveLength(0);
  expect(dispose).toHaveBeenCalledTimes(all.length+3);
});
