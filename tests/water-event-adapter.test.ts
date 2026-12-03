import {readFileSync} from 'node:fs';
import {afterEach,expect,it,vi} from 'vitest';
import {Scene, Vector3} from 'three';
import type {RapierController} from '../src/walk/controller';
import {Avatar} from '../src/walk/avatar';
import {loadV12Data} from '../src/walk/v12-data';
import {V12Runtime} from '../src/walk/v12-runtime';
import {selectInteraction} from '../src/walk/interaction-choice';

afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});

async function waterTrip(){
  const data=await loadV12Data(p=>p,async p=>new Response(readFileSync('public/'+p,'utf8')));
  expect(data.issues).toEqual([]);
  const element=()=>Object.assign(new EventTarget(),{className:'',hidden:false,dataset:{},style:{},textContent:'',
    setAttribute(){},append(){},remove(){},querySelector(){return null;}});
  vi.stubGlobal('document',Object.assign(new EventTarget(),{createElement:element}));
  const avatar=new Avatar(), foot=new Vector3(), record=vi.fn(),stamp=vi.fn();
  const canStand=vi.fn(()=>true), say=vi.fn();
  const physics={position:foot,canStand,supportAt:(_x:number,_z:number,y:number)=>y,
    carry:(p:Vector3)=>foot.copy(p)} as unknown as RapierController;
  let busy=false;
  const rt=new V12Runtime({host:element() as unknown as HTMLElement,scene:new Scene(),data,physics,avatar,asset:p=>p,
    say,cue:vi.fn(),modeChanged:vi.fn(),waterBusy:()=>busy,waterRecord:record,waterStamp:stamp,
    params:new URLSearchParams('qa=1&qaWave=.5')});
  function action(id:string){
    const a=rt.actions(foot).find(v=>v.id==='v12:'+id);expect(a,id).toBeDefined();a!.run();
  }
  function tick(period:'day'|'night'='day',dt=.25){
    const p=rt.update(dt,new Vector3(),[],period,{kind:'walk'},false,dt);
    if(p)foot.copy(p);
    rt.afterMovement(dt,{kind:'walk'});
  }
  const route=data.seaExtras!.routes.find(r=>r.craft==='kayak')!;
  const launch=()=>{
    foot.fromArray(data.seaExtras!.craftRack!.position);action('rent-kayak');
    foot.fromArray(route.dock.shore);action(route.id);
  };
  const visit=(id:string)=>{
    rt.craft.position.fromArray(data.seaExtras!.pois.find(p=>p.id===id)!.position);tick();
  };
  const choices=()=>rt.actions(foot).map(a=>({...a,priority:a.priority??85,distance:foot.distanceTo(a.point)}));
  return {data,rt,foot,route,action,tick,visit,launch,choices,record,stamp,say,canStand,
    setBusy:(value:boolean)=>{busy=value;},dispose:()=>{rt.dispose();avatar.dispose();}};
}

it('正式資料經同一個 V12Runtime：在船上觸發探索、完成觀察，回岸後問答獨占互動', async()=>{
  const {rt,foot,route,launch,action,tick,visit,record,stamp,data,setBusy,dispose}=await waterTrip();
  try{
    launch();
    visit('poi-weather-buoy');
    expect(rt.ownsMotion).toBe(true);
    action('water:start-we-ship-watch');
    visit('poi-port-watch');
    for(let i=0;i<50;i++)tick();
    expect(record.mock.calls.map(([e])=>[e.kind,e.id])).toEqual(expect.arrayContaining([
      ['event','water:poi-weather-buoy'],['event','water:we-ship-watch']]));
    expect(stamp).toHaveBeenCalledWith('sea-voyager');
    rt.craft.position.fromArray(route.dock.water);tick();action('return-craft');
    foot.fromArray(data.sea!.lifeguardChair!);tick('night');
    setBusy(true);expect(rt.actions(foot).some(a=>a.id.includes('wave-quiz'))).toBe(false);
    setBusy(false);action('water:start-we-wave-quiz');
    expect(rt.waterEvents?.blocking).toBe(true);
    expect(rt.ownsMotion).toBe(false);
    for(const a of rt.actions(foot))expect(a.id).toContain('water:');
    foot.x+=20;tick('night');
    expect(rt.waterEvents?.blocking).toBe(false);
  }finally{dispose();}
});


it('外海按 E：平時可回航，有邀請優先接受，活動中沒有步驟互動也不預設回航',async()=>{
  const {rt,launch,foot,tick,choices,action,setBusy,dispose}=await waterTrip();
  try{
    launch();
    rt.craft.position.set(-700,-.6,0);tick();
    expect(selectInteraction(choices())?.id).toBe('v12:return-home');
    vi.spyOn(Math,'random').mockReturnValue(0);
    rt.afterMovement(45,{kind:'walk'});
    const offered=choices();
    expect(selectInteraction(offered)?.id).toBe('v12:water:start-we-lost-paddle');
    expect(offered.find(a=>a.id==='v12:return-home')!.priority)
      .toBeLessThan(offered.find(a=>a.id.includes('decline-'))!.priority);
    action('water:start-we-lost-paddle');
    expect(choices().map(a=>a.id).sort()).toEqual(['v12:return-home','v12:water:we-lost-paddle-0-leave']);
    expect(selectInteraction(choices())?.id).toBe('v12:water:we-lost-paddle-0-leave');
    setBusy(true);
    expect(selectInteraction(choices())?.id).not.toBe('v12:return-home');
    setBusy(false);
    expect(rt.actions(foot).some(a=>a.id==='v12:return-home')).toBe(true);
  }finally{dispose();}
});

it('一鍵回航受阻會保留步驟與計時；重試成功才取消一次並歸還船具',async()=>{
  const {rt,launch,visit,action,tick,canStand,say,data,dispose}=await waterTrip();
  try{
    launch();visit('poi-weather-buoy');action('water:start-we-ship-watch');
    visit('poi-port-watch');tick();
    const event=data.waterEvents!.events.find(e=>e.id==='we-ship-watch')!;
    const active=rt.waterEvents!, before=active.view;
    const leaveMessages=()=>say.mock.calls.filter(([text])=>text===event.lines.cancel.leave);
    action('return-home');
    canStand.mockReturnValue(false); // 岸點在變黑期間才被占用。
    tick('day',.125);tick('day',.125);
    expect(rt.craft.route?.craft).toBe('kayak');
    expect(active.view).toEqual(before);
    expect(leaveMessages()).toHaveLength(0);
    tick();tick();
    expect(active.view.title).toBe(before.title);
    expect(active.view.timer!).toBeLessThan(before.timer!);
    expect(active.progress.done).not.toContain(event.id);
    canStand.mockReturnValue(true);action('return-home');
    expect(leaveMessages()).toHaveLength(0);
    tick();
    expect(rt.craft.route).toBeUndefined();
    expect(active.view.title).toBe('');
    expect(leaveMessages()).toHaveLength(1);
  }finally{dispose();}
});
