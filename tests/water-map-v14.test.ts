import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { Vector3 } from 'three';
import { CampusMinimap, waterMapExtent } from '../src/walk/minimap';
import { drawWaterTargets, paintWaterZones, waterMapTargets, waterMapZones, waterPoiLabels } from '../src/walk/water-map';
import { parseV12 } from '../src/walk/v12-data';
import { parseSeaExtras } from '../src/walk/water-v14-data';
import type { SeaData } from '../src/world/v12-types';
import type { WaterEventPoint } from '../src/walk/water-events';

const raw=JSON.parse(fs.readFileSync('public/data/sea.json','utf8'));
const legacy=parseV12('sea',raw) as SeaData, sea=parseSeaExtras(raw);

function context() {
  const calls = {
    clip:vi.fn(), rect:vi.fn(), moveTo:vi.fn(), lineTo:vi.fn(), setLineDash:vi.fn(),
    translate:vi.fn(), rotate:vi.fn(), stroke:vi.fn(), fillText:vi.fn(), measureText:()=>({width:20}),
  };
  const ctx=new Proxy(calls, {get:(target,key)=>Reflect.has(target,key)?Reflect.get(target,key):()=>{}}) as unknown as CanvasRenderingContext2D;
  return {calls,ctx};
}

describe('水域地圖',()=>{
  it('初始視框納入三個水域，西界由放大的海泳圈決定，平移後才見外海航道',()=>{
    const map=new CampusMinimap(sea), extent=waterMapExtent(legacy,sea), old=waterMapExtent(legacy);
    expect(old).toEqual(legacy.waterBodies.flatMap(w=>w.polygon));
    expect(extent).toEqual([...sea.swim!.polygon,...legacy.waterBodies.filter(w=>w.kind==='pool').flatMap(w=>w.polygon)]);
    expect(Math.min(...extent.map(p=>p[0]))).toBe(-477);
    expect(map.defaultView(extent).x0).toBe(-537);
    expect(map.defaultView(extent).x0).toBeGreaterThan(-876);
    expect(map.sheetBounds.x0).toBeLessThanOrEqual(-876);
  });

  it('泳圈、兩條不同的船具外框、帆船賽斜線和 14 個地點都取自有效資料',()=>{
    const zones=waterMapZones(sea);
    expect(zones.map(z=>z.kind)).toEqual(['coastal','offshore','swim','regatta']);
    expect(zones[1].polygon).toEqual(sea.routes.find(r=>r.craft==='sail')!.corridor);
    expect(zones[3].polygon).toEqual(sea.softZones[0].polygon);
    const {calls,ctx}=context();
    paintWaterZones(ctx,zones);
    expect(calls.clip).toHaveBeenCalledTimes(1);
    expect(calls.lineTo.mock.calls.length).toBeGreaterThan(zones.reduce((n,z)=>n+z.polygon.length,0));
    expect(waterPoiLabels(sea.pois).map(l=>l.id)).toEqual(sea.pois.map(p=>p.id));
    expect(sea.pois).toHaveLength(14);
    expect(waterMapZones(parseSeaExtras({}))).toEqual([]);
    expect(waterMapZones()).toEqual([]);
  });

  it('計時門標在兩旗之間；拖帶選水端；收集標示隨數量和取消立即更新',()=>{
    const points:WaterEventPoint[]=[
      {kind:'gate',active:true,p:[-11,10]},{kind:'gate',active:true,p:[-1,22]},
      {kind:'gate',active:false,p:[55,16]},
    ];
    expect(waterMapTargets(points)).toEqual([[-6,16]]);
    expect(waterMapTargets([{kind:'dummy',p:[1,0],active:true},{kind:'target',p:[9,5],active:true}])).toEqual([[9,5]]);
    expect(waterMapTargets([{kind:'litter',p:[1,0],active:true},{kind:'litter',p:[4,3],active:true}])).toEqual([[1,0],[4,3]]);
    let current:WaterEventPoint[]=[{kind:'target',p:[24,25],active:true}];
    const map=new CampusMinimap(sea,()=>current);
    Object.assign(map,{sheet:{width:100,height:100}});
    const frame={x0:0,z0:0,scale:1,width:100,height:90},foot=new Vector3();
    let c=context();
    map.drawOverview(c.ctx,frame,[],undefined,foot,0);
    expect(c.calls.moveTo).toHaveBeenCalledWith(24,18);
    current=[{kind:'raft',p:[6,8],active:true}];c=context();
    map.draw(c.ctx,foot,0,undefined,100,90);
    expect(c.calls.moveTo).toHaveBeenCalledWith(50+6*1.4,45+8*1.4-7);
    current=[];c=context();
    map.drawOverview(c.ctx,frame,[],undefined,foot,0);
    expect(c.calls.moveTo).not.toHaveBeenCalledWith(24,18);
    expect(map.destinationMarkers).toEqual([]); // water POIs are not terrestrial navigation destinations
  });

  it('HUD 視框外以單一方向箭頭提示最近的目標；總覽不把目標貼到假位置',()=>{
    const frame={x0:0,z0:0,scale:1,width:100,height:100};
    const points:WaterEventPoint[]=[
      {kind:'paddle',p:[175,50],active:true},{kind:'paddle',p:[-200,200],active:true},
    ];
    let c=context();
    drawWaterTargets(c.ctx,frame,points,true);
    expect(c.calls.translate).toHaveBeenCalledWith(88,50);
    expect(c.calls.rotate).toHaveBeenCalledTimes(1);
    c=context();
    drawWaterTargets(c.ctx,frame,points,false);
    expect(c.calls.translate).not.toHaveBeenCalled();
  });
});
