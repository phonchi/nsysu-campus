import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { Point2 } from '../src/walk-types';
import type { CancelReason, WaterCategory, WaterCourse, WaterEventSpec, WaterEventsData, WaterQuestion, WaterStep } from '../src/world/water-event-types';
import { WaterEvents, type WaterEventFrame } from '../src/walk/water-events';
import { WaterEventProgress, WATER_EVENT_KEY as KEY } from '../src/walk/water-event-save';
import { parseSeaExtras } from '../src/walk/water-v14-data';
import type { SaveStorage } from '../src/story/save-guard';
import { parseWaterEventData } from '../src/walk/water-event-data';

const raw=(file:string)=>JSON.parse(readFileSync('public/data/'+file+'.json','utf8'));
const sea=parseSeaExtras(raw('sea'));
const origin:Point2=[-500,-55];
const conditions={period:'day' as const, waveHeightM:.6, thunder:false, typhoonWarning:false, operatorClosed:false,date:'20261203',qaOverride:false};
const q:WaterQuestion={q:'測驗',options:['甲','乙','丙'],answer:1,explain:'解說',sourceIds:['S1']};
const cancel={leave:'離開',night:'入夜',sea:'海象',recall:'召回',timeout:'超時'};
const race:WaterCourse={id:'wc-sup',craft:'sup',startPoi:'poi-start-sup',timeoutS:60,sequence:['a','b'],
  gates:[{id:'a',a:[-501,-57],b:[-499,-57],direction:[0,-1]},{id:'b',a:[-501,-62],b:[-499,-62],direction:[0,-1]}]};
const simple:WaterStep={kind:'reach',at:[-499,-58],radius:1,text:'到浮標'};
const event=(steps:WaterStep[],partial:Partial<WaterEventSpec>={}):WaterEventSpec=>({
  id:'we-test',category:'buoy-race',title:'測試',venue:'water',when:['day','sunset'],crafts:['sup'],trigger:{kind:'poi',poi:'poi-start-sup'},
  steps,timeoutS:200,cooldownS:0,repeatable:true,lines:{start:'開始',done:'完成',cancel},journal:{title:'完成',text:'紀錄',reward:'見聞'},
  basis:'schematic',designNote:'示意',sources:[],sourceIds:[],...partial,
});
function setup(events:WaterEventSpec[],random=()=>0){
  const progress=new WaterEventProgress(),record=vi.fn(),stamp=vi.fn(),say=vi.fn();
  const data:WaterEventsData={version:1,scheduler:{rollEveryS:45,chance:.4,globalCooldownS:150,eventCooldownS:600,offerTtlS:60},
    courses:[race], events,stamps:[{id:'sea-voyager',rule:{doneAny:true}},{id:'sea-master',rule:{doneAll:true}}]};
  const engine=new WaterEvents(data,sea,progress,{record,stamp,say,random});
  const frame:WaterEventFrame={p:[...origin],heading:0,speed:0,actor:'sup',conditions:{...conditions},busy:false};
  const act=(part:string)=>{const a=engine.actions(frame).find(a=>a.id.includes(part));expect(a,part).toBeDefined();a!.run();};
  const tick=(dt=1,p?:Point2)=>{if(p)frame.p=[...p];engine.update(dt,frame);};
  return {data,progress,record,stamp,say,engine,frame,act,tick};
}
type Fixture=ReturnType<typeof setup>;
function start(s:Fixture){s.act('start-we-test');}

describe('七種水上步驟',()=>{
  it('reach 到半徑內才完成，探索及活動日誌皆為 event；重玩不重複',()=>{
    const s=setup([event([simple])]);
    start(s);s.tick(1);expect(s.progress.done).toEqual([]);
    s.tick(1,[-499,-58]);expect(s.progress.done).toEqual(['we-test']);
    s.frame.p=[...origin];start(s);s.tick(1,[-499,-58]);
    expect(s.record.mock.calls.map(([entry])=>[entry.id,entry.kind])).toEqual([['water:poi-start-sup','event'],['water:we-test','event']]);
    expect(s.stamp.mock.calls).toEqual([['sea-voyager']]);
  });

  it('hold 只累計速度、方位、距離、可見遠景均正確的時間；暫停不累計',()=>{
    const s=setup([event([{kind:'hold',at:origin,radius:2,seconds:5,facing:[-1,0],maxSpeed:.5,landmark:'ship',text:'朝西停船'}])]);
    start(s);s.tick(10);s.frame.landmark=()=>[-510,-55];s.tick(1);
    s.frame.heading=Math.PI/2;s.frame.speed=1;s.tick(10);
    s.frame.speed=0;s.frame.paused=true;s.tick(10);
    s.frame.paused=false;s.tick(4);expect(s.progress.done).toEqual([]);
    s.tick();expect(s.progress.done).toEqual(['we-test']);
  });

  it('follow 超出寬限才重算；賽區內無法累計',()=>{
    const s=setup([event([{kind:'follow',target:{show:'show',boat:'nearest'},seconds:5,minM:2,maxM:10,graceS:2,
      outside:sea.softZones[0].id,text:'跟隨'}])]);
    s.frame.show=()=>[[s.frame.p[0]+3,s.frame.p[1]]];
    start(s);s.tick(4);s.tick(3,[-575,235]);s.tick(3,origin);expect(s.progress.done).toEqual([]);
    s.frame.show=()=>[];s.tick(1);s.frame.show=()=>[[-505,-55]];s.tick(2);expect(s.progress.done).toEqual(['we-test']);
  });

  it('gates 以實際前後位置線段過門，逆向及錯序取消，一幀跨多門仍依交點時間排序',()=>{
    const e=event([{kind:'gates',course:'wc-sup',text:'繞標'}]);
    const s=setup([e]);start(s);s.tick(10,[-500,-65]);expect(s.progress.best['wc-sup']).toBeCloseTo(5);
    const reverse=setup([e]);reverse.frame.p=[-500,-58];start(reverse);reverse.tick(1,origin);
    expect(reverse.progress.done).toEqual([]);expect(reverse.say).toHaveBeenLastCalledWith(expect.stringContaining('過門'));
    const wrong=setup([e]);wrong.frame.p=[-500,-60];start(wrong);wrong.tick(1,[-500,-65]);expect(wrong.engine.view.title).toBe('');
    expect(wrong.progress.best).toEqual({});
  });

  it('collect 要靠近並互動，攜帶收齊物品後在水上的回收浮台交付',()=>{
    const e=event([{kind:'collect',zone:[[-520,-90],[-500,-90],[-500,-70],[-520,-70]],count:2,pickupM:2,item:'litter',seed:'daily',text:'回收'},
      {kind:'reach',poi:'poi-recycle-raft',radius:3,carrying:true,text:'送回浮台'}]);
    const s=setup([e]);start(s);expect(s.engine.actions(s.frame).some(a=>a.id.endsWith('collect'))).toBe(false);
    const points=s.engine.view.points.map(p=>p.p);
    for(const p of points){s.tick(1,p);s.act('-collect');}
    expect(s.progress.done).toEqual([]);expect(s.engine.view.points[0].kind).toBe('raft');
    s.tick(1,s.engine.view.points[0].p);expect(s.progress.done).toEqual([e.id]);
  });

  it('tow 接起才降速，抵達水端完成；逾時復原速度',()=>{
    const s=setup([event([{kind:'tow',from:origin,to:'landing',radius:2,limitS:5,speedFactor:.6,text:'拖回岸口'}])]);
    start(s);expect(s.engine.speedFactor).toBe(1);
    s.act('-tow');expect(s.engine.speedFactor).toBe(.6);
    s.tick(6);expect(s.engine.speedFactor).toBe(1);expect(s.progress.done).toEqual([]);
    start(s);s.act('-tow');s.tick(1,s.engine.view.points.find(p=>p.kind==='target')!.p);
    expect(s.progress.done).toEqual(['we-test']);expect(s.engine.speedFactor).toBe(1);
  });

  it('shore quiz 忙碌時不可開始，三題全答完才結算；範圍與答對門檻皆生效',()=>{
    const e=event([{kind:'quiz',questions:[q,q,q],need:2,text:'海象問答'}],
      {venue:'shore',crafts:undefined,trigger:{kind:'anchor',anchor:'chair',radius:3},sea:{closedOnly:true},when:['day','night']});
    const s=setup([e]);s.frame.actor='shore';s.frame.anchor=()=>origin;s.frame.conditions.waveHeightM=1;s.frame.busy=true;
    expect(s.engine.actions(s.frame)).toEqual([]);s.frame.busy=false;start(s);expect(s.engine.blocking).toBe(true);
    s.tick(1,[-510,-55]);expect(s.engine.blocking).toBe(false);expect(s.say).toHaveBeenLastCalledWith(cancel.leave);
    s.frame.p=origin;start(s);
    for(let i=0;i<3;i++)s.act('answer-'+i+'-0');
    expect(s.progress.done).toEqual([]);expect(s.engine.blocking).toBe(false);
    start(s);for(let i=0;i<3;i++)s.act('answer-'+i+'-1');
    expect(s.progress.done).toEqual([e.id]);
  });
});

describe('排程、取消與授章',()=>{
  it('機率、邀約時限、全域與個別冷卻；同時只有一個活動',()=>{
    let roll=.9;
    const s=setup([event([simple],{trigger:{kind:'random',weight:2}})],()=>roll);
    s.tick(45);expect(s.engine.actions(s.frame)).toEqual([]);
    roll=0;s.tick(44);expect(s.engine.actions(s.frame)).toEqual([]);
    s.tick(1);expect(s.progress.done).toEqual([]);expect(s.engine.view.title).toBe('測試');
    s.tick(61);expect(s.engine.view.title).toBe('');expect(s.progress.done).toEqual([]);
    s.tick(150);expect(s.engine.view.title).toBe('');
    s.tick(600);start(s);
    expect(s.engine.actions(s.frame).some(a=>a.id.startsWith('start-'))).toBe(false);
    s.tick(1,[-499,-58]);expect(s.progress.done).toEqual(['we-test']);
    s.tick(151);expect(s.engine.view.title).toBe('');
  });

  it('同一玩家的另一個隨機活動仍須等 150 秒全域冷卻',()=>{
    const a=event([simple],{id:'we-a',trigger:{kind:'random',weight:1}});
    const b=event([simple],{id:'we-b',trigger:{kind:'random',weight:1}});
    const s=setup([a,b]);
    s.data.scheduler.rollEveryS=1;
    s.tick(45);s.act('decline-we-a');
    for(let i=0;i<149;i++)s.tick();
    expect(s.engine.actions(s.frame)).toEqual([]);
    s.tick();expect(s.engine.actions(s.frame).map(v=>v.id)).toContain('start-we-b');
  });

  it.each(['decline','expire'] as const)('婉拒或過期後600秒才能再邀，既有邀約仍可接受：%s', how=>{
    const s=setup([event([simple],{trigger:{kind:'random',weight:1}})]);
    // One-second polling isolates cooldown expiry from the 45-second roll cadence.
    s.data.scheduler.rollEveryS=1;
    s.tick(45);
    if(how==='decline')s.act('decline-');
    for(let t=1;t<=599;t++)s.tick();
    expect(s.engine.view.title).toBe('');
    s.tick();
    expect(s.engine.view.title).toBe('測試');
    start(s);expect(s.engine.view.hint).toContain('到浮標');
  });

  it('晴天入夜可在救生椅開始問答，其他 UI 開啟時凍結並隱藏互動',()=>{
    const e=event([{kind:'quiz',questions:[q,q,q],need:2,text:'問答'}],{
      venue:'shore',crafts:undefined,trigger:{kind:'anchor',anchor:'chair',radius:5},when:['night'],sea:{closedOnly:true},
    });
    const s=setup([e]);s.frame.actor='shore';s.frame.anchor=()=>origin;
    expect(s.engine.actions(s.frame)).toEqual([]);
    s.frame.conditions.period='night';start(s);s.frame.busy=true;
    s.tick(500);expect(s.engine.actions(s.frame)).toEqual([]);
    expect(s.engine.blocking).toBe(true);
    s.frame.busy=false;s.act('answer-0-1');s.tick(1);
    expect(s.engine.blocking).toBe(true);
  });

  it('黃昏限定活動在海況仍開放時切回白天，用離場原因取消',()=>{
    const s=setup([event([simple],{when:['sunset']})]);
    s.frame.conditions.period='sunset';start(s);
    s.frame.conditions.period='day';s.tick();
    expect(s.say).toHaveBeenLastCalledWith(cancel.leave);
    expect(s.engine.view.title).toBe('');
    expect(s.progress.done).toEqual([]);
  });

  it.each(['recall','night','sea','leave','timeout'] as const)('取消 %s 使用對應文案，未寫入 done', (reason:CancelReason)=>{
    const s=setup([event([simple])]);start(s);
    if(reason==='recall')s.engine.cancel(reason);
    if(reason==='night'){s.frame.conditions.period='night';s.tick();}
    if(reason==='sea'){s.frame.conditions.waveHeightM=1.1;s.tick();}
    if(reason==='leave'){s.frame.actor='kayak';s.tick();}
    if(reason==='timeout')s.tick(201);
    expect(s.say).toHaveBeenLastCalledWith(cancel[reason]);expect(s.progress.done).toEqual([]);
  });

  it('sea-master 以八類計算；同類繞標的不同分項不代替其他主題',()=>{
    const cats:WaterCategory[]=['buoy-race','buoy-race','sunset-chase','cape-cleanup','regatta-escort','wave-quiz','ship-watch','reef-view','random'];
    const s=setup(cats.map((category,i)=>event([simple],{id:'we-'+i,category})));
    for(let i=0;i<cats.length;i++){
      s.frame.p=origin;s.act('start-we-'+i);s.tick(1,[-499,-58]);
      expect(s.stamp.mock.calls.length).toBe(i===cats.length-1?2:1);
    }
    expect(s.stamp.mock.calls).toEqual([['sea-voyager'],['sea-master']]);
  });

  it('正式產物包含十一筆、八種主題、三條船具賽線，兩項隨機邀約',()=>{
    const {data,issues}=parseWaterEventData(raw('water-events'));
    expect(issues).toEqual([]);
    expect(data!.events).toHaveLength(11);expect(new Set(data!.events.map(e=>e.category)).size).toBe(8);
    expect(data!.courses).toHaveLength(3);
    expect(data!.events.filter(e=>e.trigger.kind==='random')).toHaveLength(2);
  });
});

describe('水上存檔',()=>{
  const memory=()=>{
    const values=new Map<string,string>();
    const storage:SaveStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>{values.set(k,v);},removeItem:k=>{values.delete(k);}};
    return {values,storage};
  };
  it('損壞主檔可讀備份，雙壞或無法讀寫時仍可在記憶體遊玩',()=>{
    const {values,storage}=memory();values.set(KEY,'{');values.set(KEY+':backup','{');
    expect(new WaterEventProgress(storage).done).toEqual([]);
    values.set(KEY+':backup',JSON.stringify({done:['e','e'],best:{old:5,invalid:-1},pois:['p']}));
    const recovered=new WaterEventProgress(storage);
    expect(recovered.done).toEqual(['e']);expect(recovered.best).toEqual({old:5});
    const denied=new WaterEventProgress({getItem(){throw Error();},setItem(){throw Error();}});
    denied.finish('new','c',4);expect(denied.done).toContain('new');expect(denied.best.c).toBe(4);
  });
  it('清除全部保留 best，刪主備份後舊紀錄不會復活，未改動其他 key',()=>{
    const {values,storage}=memory();values.set('foreign','byte-for-byte');
    const p=new WaterEventProgress(storage);p.discover('p');p.finish('e','c',8);p.finish('e','c',9);
    expect(values.has(KEY+':backup')).toBe(true);
    p.clearProgress();expect(values.has(KEY+':backup')).toBe(false);
    expect(new WaterEventProgress(storage)).toMatchObject({done:[],pois:[],best:{c:8}});
    expect(values.get('foreign')).toBe('byte-for-byte');
  });
  it('未來版存檔保持原字串，清除進度會解除寫入鎖',()=>{
    const {values,storage}=memory(),future='{"saveVersion":80}';values.set(KEY,future);
    const p=new WaterEventProgress(storage);p.finish('new');expect(values.get(KEY)).toBe(future);
    expect(p.done).toContain('new');
    p.clearProgress();p.finish('again');expect(JSON.parse(values.get(KEY)!).done).toEqual(['again']);
  });
});

it('用正式活動資料重播十一個分項，繞標、回收及泳區拖帶都能完成',()=>{
  const data=parseWaterEventData(raw('water-events')).data!;
  const poi=(id:string):Point2=>{
    const p=sea.pois.find(p=>p.id===id)!.position;
    return [p[0],p[2]];
  };
  for(const e of data.events){
    const progress=new WaterEventProgress(),record=vi.fn();
    const engine=new WaterEvents(data,sea,progress,{record,stamp:()=>{},say:()=>{},random:()=>0});
    const f:WaterEventFrame={
      p:e.trigger.kind==='poi'?poi(e.trigger.poi):[-320,160],
      actor:e.crafts?.[0]??'shore', heading:0, speed:0, busy:false,
      conditions:{...conditions,period:e.when[0],waveHeightM:e.venue==='shore'?1.2:.4},
      anchor:()=>[-320,160],show:()=>[[-602,249]],landmark:()=>[-742,555],
    };
    const tick=(p:Point2,dt=.25)=>{f.p=p;engine.update(dt,f);};
    const press=(suffix:string)=>{
      const a=engine.actions(f).find(a=>a.id.endsWith(suffix));
      expect(a,e.id+' '+suffix).toBeDefined();a!.run();
    };
    if(e.trigger.kind==='random') tick(f.actor==='swim'?[-360,160]:[-500,-110],45);
    press('start-'+e.id);
    for(const s of e.steps){
      switch(s.kind){
        case 'gates':{
          const course=data.courses.find(c=>c.id===s.course)!;
          for(const id of course.sequence){
            const g=course.gates.find(g=>g.id===id)!;
            const x=(g.a[0]+g.b[0])/2,z=(g.a[1]+g.b[1])/2;
            tick([x-g.direction[0],z-g.direction[1]]);
            tick([x+g.direction[0],z+g.direction[1]]);
          }
          expect(progress.best[course.id]).toBeGreaterThan(0);
          break;
        }
        case 'reach': tick('poi' in s?poi(s.poi):s.at);break;
        case 'hold':
          if(s.facing)f.heading=Math.atan2(-s.facing[0],-s.facing[1]);
          tick('poi' in s?poi(s.poi):s.at,s.seconds);break;
        case 'follow':tick([-633,249],s.seconds);break;
        case 'collect':
          for(const item of engine.view.points){tick(item.p);press('-collect');}
          break;
        case 'tow':
          tick(typeof s.from==='string'?poi(s.from):s.from);press('-tow');
          tick(engine.view.points.find(p=>p.kind==='target')!.p);break;
        case 'quiz':
          s.questions.forEach((q,i)=>press('answer-'+i+'-'+q.answer));break;
      }
    }
    e.lines.explain?.forEach((_,i)=>press('read-'+i));
    expect(progress.done,e.id).toEqual([e.id]);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({id:'water:'+e.id,kind:'event'}));
  }
});

describe('結束活動需確認；玩家自開的活動可立即重來',()=>{
  it('第一次按「結束本次活動」只提示，4 秒內再按才取消；逾時需重新確認',()=>{
    const s=setup([event([simple],{cooldownS:600})]);
    start(s);
    s.act('-leave');expect(s.engine.view.title).toBe('測試');
    expect(s.engine.actions(s.frame).find(a=>a.id.endsWith('-leave'))?.label).toBe('再按一次確認結束');
    s.tick(5);s.act('-leave');expect(s.engine.view.title).toBe('測試');
    s.tick(1);s.act('-leave');expect(s.engine.view.title).toBe('');
    expect(s.say).toHaveBeenCalledWith('離開');
  });

  it('POI 活動取消或完成後可立即再開始；隨機活動仍有 600 秒冷卻',()=>{
    const s=setup([event([simple],{cooldownS:600})]);
    start(s);s.act('-leave');s.act('-leave');
    start(s);s.tick(1,[-499,-58]);expect(s.progress.done).toEqual(['we-test']);
    s.frame.p=[...origin];start(s);expect(s.engine.view.title).toBe('測試');
  });
});
