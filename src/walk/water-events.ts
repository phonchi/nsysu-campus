import type { Point2 } from '../walk-types';
import type { JournalEntry } from '../story/quests';
import type { SeaConditions } from '../world/v12-types';
import type { SeaExtras, WaterActor } from '../world/water-v14-types';
import type {
  CancelReason, FollowTarget, WaterCourse, WaterEventSpec, WaterEventsData, WaterGate, WaterStep, WaterTarget,
} from '../world/water-event-types';
import type { WaterEventProgress } from './water-event-save';
import { inside } from './v12-geometry';
import { evaluateSea, rng } from './water-policy';

/** Seconds the first press of 結束本次活動 stays armed. */
const LEAVE_CONFIRM_S=4;
export interface WaterEventFrame {
  p:Point2; heading:number; speed:number; actor:WaterActor|'shore'|'other';
  conditions:SeaConditions; busy:boolean; paused?:boolean;
  anchor?:(id:string)=>Point2|undefined;
  show?:(id:string)=>Point2[];
  landmark?:(id:string)=>Point2|undefined;
}
export interface WaterEventPoint {
  kind:'gate'|'paddle'|'litter'|'dummy'|'target'|'raft'; p:Point2; active:boolean;
}
export interface WaterEventView {title:string; hint:string; timer?:number; points:WaterEventPoint[]}
export interface WaterEventAction {id:string; label:string; point:Point2; run:()=>void}
export interface WaterEventHooks {
  record:(entry:Omit<JournalEntry,'at'>)=>void; stamp:(id:string)=>void;
  say:(text:string)=>void; random?:()=>number;
}

interface Run {
  event:WaterEventSpec; actor:WaterEventFrame['actor']; index:number; elapsed:number;
  prev:Point2; held:number; grace:number; stepTime:number; carrying:boolean;
  items:Point2[]; gate:number; raceStart?:number; raceSeconds?:number;
  towGoal?:Point2; question:number; correct:number; page:number;
}
const distance=(a:Point2,b:Point2)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const compass=(dx:number,dz:number)=>['北','東北','東','東南','南','西南','西','西北'][Math.round(Math.atan2(dx,-dz)*4/Math.PI+8)%8];
const nearest=(p:Point2,points:Point2[])=>points.reduce<Point2|undefined>((a,b)=>!a||distance(p,b)<distance(p,a)?b:a,undefined);

function scatter(step:Extract<WaterStep,{kind:'collect'}>,date:string):Point2[] {
  const random=rng(step.seed==='daily'?Number(date):step.seed);
  const xs=step.zone.map(p=>p[0]),zs=step.zone.map(p=>p[1]);
  const x0=Math.min(...xs), z0=Math.min(...zs), w=Math.max(...xs)-x0, h=Math.max(...zs)-z0;
  const result:Point2[]=[];
  for(let i=0;i<4096&&result.length<step.count;i++){
    const p:Point2=[x0+random()*w,z0+random()*h];
    if(inside(p,step.zone)&&result.every(q=>distance(p,q)>step.pickupM))result.push(p);
  }
  return result;
}

/** Crossing time within this frame; a point on the line at the start has already been counted. */
function crossGate(from:Point2,to:Point2,g:WaterGate){
  const dx=to[0]-from[0],dz=to[1]-from[1],gx=g.b[0]-g.a[0],gz=g.b[1]-g.a[1];
  const den=dx*gz-dz*gx;
  if(Math.abs(den)<1e-9)return;
  const ax=g.a[0]-from[0],az=g.a[1]-from[1];
  const t=(ax*gz-az*gx)/den,u=(ax*dz-az*dx)/den;
  if(t>1e-8&&t<=1&&u>=0&&u<=1)return {id:g.id,t,forward:dx*g.direction[0]+dz*g.direction[1]>0};
}

function pointOnLoop(path:Point2[],travel:number):Point2|undefined {
  if(!path.length)return;
  const distances=path.map((p,i)=>distance(p,path[(i+1)%path.length]));
  const total=distances.reduce((a,b)=>a+b,0);
  if(total<=0)return path[0];
  let left=travel%total;
  for(let i=0;i<path.length;i++){
    const length=distances[i];
    if(length>0&&left<=length){
      const a=path[i],b=path[(i+1)%path.length],t=left/length;
      return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
    }
    left-=length;
  }
  return path[0];
}

export class WaterEvents {
  private run?:Run;
  private frame?:WaterEventFrame;
  private clock=0;
  private rollIn:number;
  private randomAfter=0;
  private cooldowns=new Map<string,number>();
  private leaveArmedUntil=0;
  private nextOffer=new Map<string,number>();
  private offer?:{event:WaterEventSpec; expires:number};
  private readonly poi;
  private readonly courses;

  constructor(readonly data:WaterEventsData, private readonly extras:SeaExtras,
    readonly progress:WaterEventProgress, private readonly hooks:WaterEventHooks){
    this.rollIn=data.scheduler.rollEveryS;
    this.poi=new Map(extras.pois.map(p=>[p.id,p]));
    this.courses=new Map(data.courses.map(c=>[c.id,c]));
  }

  get blocking(){return this.run?.event.venue==='shore';}
  get hasActivityOrOffer(){return !!(this.run || this.offer);}
  get speedFactor(){
    const run=this.run, step=run?.event.steps[run.index];
    return step?.kind==='tow'&&run?.towGoal?step.speedFactor:1;
  }
  private target(t:WaterTarget):Point2|undefined {
    if('at' in t)return t.at;
    const p=this.poi.get(t.poi)?.position;
    return p&&[p[0],p[2]];
  }
  private towStart(s:Extract<WaterStep,{kind:'tow'}>){
    return typeof s.from==='string'?this.target({poi:s.from}):s.from;
  }
  private follow(target:FollowTarget,run:Run,f:WaterEventFrame){
    if('show' in target)return nearest(f.p,f.show?.(target.show)??[]);
    if('landmark' in target)return f.landmark?.(target.landmark);
    return pointOnLoop(target.path,run.stepTime*target.speed);
  }
  private environmentReason(e:WaterEventSpec,f:WaterEventFrame):CancelReason|undefined{
    const conditions=f.conditions;
    if(!e.when.includes(conditions.period))return conditions.period==='night'?'night':'leave';
    const activity=e.sea?.activity??(f.actor==='shore'||f.actor==='other'?'swim':f.actor);
    const open=evaluateSea(activity,conditions).allowed;
    const permitted=e.sea?.closedOnly?!open:e.venue==='shore'||open;
    if(!permitted)return conditions.period==='night'?'night':'sea';
    if(conditions.waveHeightM < (e.sea?.minWaveM??0) || conditions.waveHeightM >= (e.sea?.maxWaveM??Infinity))return 'sea';
  }
  private available(e:WaterEventSpec,f:WaterEventFrame){
    if(f.busy||f.paused||this.clock<(this.cooldowns.get(e.id)??0)||(!e.repeatable&&this.progress.done.includes(e.id)))return false;
    if(e.venue==='shore'?f.actor!=='shore':f.actor==='shore'||f.actor==='other'||!e.crafts?.includes(f.actor))return false;
    return !this.environmentReason(e,f) && (!e.requires?.show||!!f.show?.(e.requires.show)?.length) &&
      (!e.requires?.landmark||!!f.landmark?.(e.requires.landmark));
  }
  private triggerPoint(e:WaterEventSpec,f:WaterEventFrame):Point2|undefined {
    const t=e.trigger;
    if(t.kind==='random')return this.offer?.event===e?f.p:undefined;
    const point=t.kind==='poi'?this.target({poi:t.poi}):f.anchor?.(t.anchor);
    const radius=t.kind==='poi'?this.poi.get(t.poi)?.radius:t.radius;
    return point&&radius!==undefined&&distance(f.p,point)<=radius?point:undefined;
  }
  private start(e:WaterEventSpec,f:WaterEventFrame){
    if(this.run||!this.available(e,f)||!this.triggerPoint(e,f))return;
    this.offer=undefined;
    this.frame=f;
    const run:Run={event:e,actor:f.actor,index:0,prev:[...f.p],elapsed:0,stepTime:0,held:0,
      grace:0,carrying:false,items:[],gate:0,question:0,correct:0,page:0};
    this.run=run;
    this.prepare(run,f);
    if(this.run)this.hooks.say(e.lines.start);
  }
  private prepare(run:Run,f:WaterEventFrame){
    const step=run.event.steps[run.index];
    run.stepTime=run.held=run.grace=0;
    run.prev=[...f.p];
    if(step?.kind==='collect'){
      run.items=scatter(step,f.conditions.date);
      if(run.items.length!==step.count)this.stop('目前找不到足夠的回收位置。');
    }
  }
  private next(run:Run,f:WaterEventFrame,feedback?:string){
    run.index++;
    if(run.index<run.event.steps.length)this.prepare(run,f);
    else if(!run.event.lines.explain?.length){this.finish(run,feedback);return;}
    if(feedback)this.hooks.say(feedback);
  }
  private cooldown(e:WaterEventSpec){
    // Spec: the per-event cooldown paces the random scheduler. A POI activity the player starts
    // (races, sunset, cleanup…) can be retried at once, so a time trial can be run again.
    if(e.trigger.kind!=='random')return;
    const gap=Math.max(this.data.scheduler.eventCooldownS,e.cooldownS);
    this.cooldowns.set(e.id,this.clock+gap);
    if(e.trigger.kind==='random')this.randomAfter=this.clock+this.data.scheduler.globalCooldownS;
  }
  private finish(run:Run,feedback?:string){
    const e=run.event, first=!this.progress.done.includes(e.id);
    const categories=()=>new Set(this.data.events.filter(v=>this.progress.done.includes(v.id)).map(v=>v.category)).size;
    const before=categories();
    const race=e.steps.find(s=>s.kind==='gates');
    this.progress.finish(e.id,race?.course,run.raceSeconds);
    if(first){
      this.hooks.record({id:'water:'+e.id,kind:'event',zone:e.title,npc:'',...e.journal});
      if(e.stamp)this.hooks.stamp(e.stamp);
      const completed=categories();
      for(const s of this.data.stamps){
        if(('doneAny' in s.rule&&before===0)||('doneAll' in s.rule&&before<8&&completed===8))this.hooks.stamp(s.id);
      }
    }
    const score=race && run.raceSeconds!==undefined
      ? `　本次 ${run.raceSeconds.toFixed(1)} 秒，最佳 ${this.progress.best[race.course].toFixed(1)} 秒` : '';
    this.stop([feedback,e.lines.done+score].filter(Boolean).join('\n'));
  }
  private stop(text:string){
    this.leaveArmedUntil=0;
    if(this.run)this.cooldown(this.run.event);
    this.run=undefined;
    this.hooks.say(text);
  }
  cancel(reason:CancelReason){
    this.offer=undefined;
    if(this.run)this.stop(this.run.event.lines.cancel[reason]);
  }
  clearProgress(){
    this.run=undefined;this.offer=undefined;this.clock=0;this.rollIn=this.data.scheduler.rollEveryS;
    this.randomAfter=0;this.cooldowns.clear();this.nextOffer.clear();this.progress.clearProgress();
  }

  actions(f:WaterEventFrame):WaterEventAction[] {
    const actions:WaterEventAction[]=[];
    if(f.paused||f.busy||f.actor==='other')return actions;
    const run=this.run;
    if(!run){
      for(const e of this.data.events){
        if(!this.available(e,f))continue;
        const point=this.triggerPoint(e,f);
        if(point)actions.push({id:'start-'+e.id,label:e.title,point,run:()=>this.start(e,f)});
      }
      if(this.offer)actions.push({id:'decline-'+this.offer.event.id,label:'略過這次邀請',point:f.p,run:()=>{this.offer=undefined;}});
      return actions;
    }
    if(f.actor!==run.actor || this.environmentReason(run.event,f))return actions;
    const step=run.event.steps[run.index], token=run.index;
    const add=(id:string,label:string,point:Point2,perform:()=>void)=>{
      actions.push({id:`${run.event.id}-${token}-${id}`,label,point,run:()=>{
        if(this.run===run && run.index===token)perform();
      }});
    };
    if(!step){
      const pages=run.event.lines.explain??[], page=run.page;
      add('read-'+page,page+1===pages.length?'完成觀察':'繼續閱讀',f.p,()=>{
        if(run.page===page && ++run.page>=pages.length)this.finish(run);
      });
    }else if(step.kind==='quiz'){
      const index=run.question,q=step.questions[index];
      q?.options.forEach((label,i)=>add(`answer-${index}-${i}`,label,f.p,()=>{
        if(run.question!==index)return;
        run.correct+=Number(i===q.answer);run.question++;
        if(run.question===step.questions.length){
          if(run.correct>=step.need)this.next(run,f,q.explain);
          else this.stop(q.explain+'\n答對題數不足，熟悉告示後再挑戰。');
        }else this.hooks.say(q.explain);
      }));
    }else if(step.kind==='collect'){
      const p=nearest(f.p,run.items);
      if(p&&distance(f.p,p)<=step.pickupM)add('collect',step.item==='paddle'?'撈起船槳':'撿起漂浮物',p,()=>{
        const i=run.items.indexOf(p);
        if(i<0)return;
        run.items.splice(i,1);
        if(!run.items.length){run.carrying=true;this.next(run,f);}
      });
    }else if(step.kind==='tow'&&!run.towGoal){
      const p=this.towStart(step);
      if(p&&distance(p,f.p)<=step.radius)add('tow','接起練習假人',p,()=>{
        if(run.towGoal)return;
        const actor=run.actor;
        const docks=actor==='swim'?this.extras.swim?.transfers.map(t=>t.water)
          :this.extras.routes.filter(r=>r.craft===actor).map(r=>r.dock.water);
        run.towGoal=step.to==='landing'?nearest(f.p,(docks??[]).map(([x,,z])=>[x,z])):this.target({poi:step.to});
        run.stepTime=0;
      });
    }
    // E often lands here mid-activity (no other action in reach): the first press only arms it.
    const armed=this.clock<this.leaveArmedUntil;
    add('leave',armed?'再按一次確認結束':'結束本次活動',f.p,()=>{
      if(this.clock<this.leaveArmedUntil){this.leaveArmedUntil=0;this.cancel('leave');return;}
      this.leaveArmedUntil=this.clock+LEAVE_CONFIRM_S;this.hooks.say('再按一次才會結束本次活動。');
    });
    return actions;
  }

  private roll(f:WaterEventFrame){
    const scheduler=this.data.scheduler,draw=this.hooks.random??Math.random;
    if(this.clock<this.randomAfter||draw()>=scheduler.chance)return;
    const choices=this.data.events.filter(e=>e.trigger.kind==='random'&&this.available(e,f)&&this.clock>=(this.nextOffer.get(e.id)??0));
    const weights=choices.map(e=>e.trigger.kind==='random'?e.trigger.weight:0);
    let pick=draw()*weights.reduce((a,b)=>a+b,0);
    for(let i=0;i<choices.length;i++){
      pick-=weights[i];if(pick>=0)continue;
      const e=choices[i];
      this.offer={event:e,expires:this.clock+scheduler.offerTtlS};
      this.randomAfter=this.clock+scheduler.globalCooldownS;
      this.nextOffer.set(e.id,this.clock+Math.max(scheduler.eventCooldownS,e.cooldownS));
      this.hooks.say(e.lines.offer??e.title);
      return;
    }
  }
  private updateRace(run:Run,course:WaterCourse,f:WaterEventFrame,dt:number){
    if(run.stepTime>course.timeoutS){this.cancel('timeout');return;}
    const hits=course.gates.flatMap(g=>crossGate(run.prev,f.p,g)??[]).sort((a,b)=>a.t-b.t);
    for(const hit of hits){
      if(hit.id!==course.sequence[run.gate]||!hit.forward){this.stop('過門方向或順序有誤，這趟不計時。');return;}
      const at=run.elapsed-dt+dt*hit.t;
      run.raceStart??=at;
      if(++run.gate===course.sequence.length){
        run.raceSeconds=Math.max(.001,at-run.raceStart);
        this.next(run,f);return;
      }
    }
  }
  update(dt:number,f:WaterEventFrame){
    this.frame=f;
    if(f.paused||(f.busy&&this.blocking)||!Number.isFinite(dt)||dt<=0){if(this.run)this.run.prev=[...f.p];return;}
    this.clock+=dt;
    if(this.offer && (this.offer.expires<=this.clock||!this.available(this.offer.event,f)))this.offer=undefined;
    if(f.actor!=='other'&&f.actor!=='shore'&&!f.busy){
      for(const p of this.extras.pois){
        if(!p.discover||!p.crafts.includes(f.actor)||distance(f.p,[p.position[0],p.position[2]])>p.radius||
            this.progress.pois.includes(p.id)||!this.progress.discover(p.id))continue;
        this.hooks.record({id:'water:'+p.id,kind:'event',zone:p.name,npc:'',...p.discover});
      }
      this.rollIn-=dt;
      if(this.rollIn<=0){
        this.rollIn=this.data.scheduler.rollEveryS;
        if(!this.run&&!this.offer)this.roll(f);
      }
    }
    const run=this.run;
    if(!run)return;
    const e=run.event;
    const reason=this.environmentReason(e,f);
    if(reason){this.cancel(reason);return;}
    if(run.actor!==f.actor){this.cancel('leave');return;}
    if(e.trigger.kind==='anchor'){
      const p=f.anchor?.(e.trigger.anchor);
      if(!p||distance(f.p,p)>e.trigger.radius*2){this.cancel('leave');return;}
    }
    run.elapsed+=dt; run.stepTime+=dt;
    if(run.elapsed>e.timeoutS){this.cancel('timeout');return;}
    const step=e.steps[run.index];
    if(!step)return;
    switch(step.kind){
      case 'reach':{
        const p=this.target(step);
        if(p&&distance(f.p,p)<=step.radius&&(!step.carrying||run.carrying))this.next(run,f);
        break;
      }
      case 'hold':{
        const p=this.target(step),facing=step.facing;
        const aligned=!facing||(-Math.sin(f.heading)*facing[0]-Math.cos(f.heading)*facing[1])>=Math.cos((step.toleranceDeg??30)*Math.PI/180)-1e-9;
        if(p&&distance(f.p,p)<=step.radius&&aligned&&f.speed<=(step.maxSpeed??Infinity)&&
          (!step.landmark||f.landmark?.(step.landmark)))run.held+=dt;
        if(run.held>=step.seconds)this.next(run,f);
        break;
      }
      case 'follow':{
        const p=this.follow(step.target,run,f),d=p?distance(f.p,p):Infinity;
        const zone=step.outside?this.extras.softZones.find(z=>z.id===step.outside):undefined;
        if(d>=step.minM&&d<=step.maxM&&(!zone||!inside(f.p,zone.polygon))){run.grace=0;run.held+=dt;}
        else{run.grace+=dt;if(run.grace>step.graceS)run.held=0;}
        if(run.held>=step.seconds)this.next(run,f);
        break;
      }
      case 'gates':{
        const course=this.courses.get(step.course);
        if(course)this.updateRace(run,course,f,dt);
        else this.cancel('leave');
        break;
      }
      case 'tow':
        if(run.towGoal){
          if(run.stepTime>step.limitS)this.cancel('timeout');
          else if(distance(run.towGoal,f.p)<=step.radius)this.next(run,f);
        }
        break;
    }
    run.prev=[...f.p];
  }

  get view():WaterEventView{
    const run=this.run;
    const view:WaterEventView={title:'',hint:'',points:[]};
    if(!run){
      if(this.offer){view.title=this.offer.event.title;view.hint=this.offer.event.lines.offer??'可按互動鍵接受邀請。';}
      return view;
    }
    const e=run.event,step=e.steps[run.index],f=this.frame;
    view.title=e.title;
    view.timer=Math.max(0,e.timeoutS-run.elapsed);
    if(!step){view.hint=e.lines.explain?.[run.page]??'';return view;}
    view.hint=step.text;
    let target:Point2|undefined;
    switch(step.kind){
      case 'gates':{
        const course=this.courses.get(step.course);
        if(!course)break;
        view.timer=run.raceStart===undefined?0:run.elapsed-run.raceStart;
        view.hint+=`　${run.gate}／${course.sequence.length} 門`;
        for(const gate of course.gates){
          const active=course.sequence[run.gate]===gate.id;
          view.points.push({kind:'gate',p:gate.a,active},{kind:'gate',p:gate.b,active});
          if(active){
            target=[(gate.a[0]+gate.b[0])/2,(gate.a[1]+gate.b[1])/2];
            view.hint+='・朝'+compass(...gate.direction)+'穿門';
          }
        }
        break;
      }
      case 'reach':case 'hold':
        target=this.target(step);
        if(step.kind==='hold')view.hint+=`　${Math.floor(run.held)}／${step.seconds} 秒`;
        if(target)view.points.push({kind:'poi' in step&&this.poi.get(step.poi)?.kind==='drop'?'raft':'target',p:target,active:true});
        break;
      case 'follow':
        target=f&&this.follow(step.target,run,f);
        if(target)view.points.push({kind:'target',p:target,active:true});
        view.hint+=`　${Math.floor(run.held)}／${step.seconds} 秒`;
        break;
      case 'collect':
        for(const p of run.items)view.points.push({kind:step.item,p,active:true});
        target=f&&nearest(f.p,run.items);
        view.hint+=`　${step.count-run.items.length}／${step.count} 件`;
        break;
      case 'tow':{
        const dummy=run.towGoal&&f?[f.p[0]+1.4*Math.sin(f.heading),f.p[1]+1.4*Math.cos(f.heading)] as Point2:this.towStart(step);
        if(dummy)view.points.push({kind:'dummy',p:dummy,active:true});
        target=run.towGoal??dummy;
        if(run.towGoal){
          view.timer=Math.max(0,Math.min(view.timer,step.limitS-run.stepTime));
          view.points.push({kind:'target',p:run.towGoal,active:true});
        }
        break;
      }
      case 'quiz':
        view.hint=step.questions[run.question]?.q??'';
        break;
    }
    if(f&&target){
      const dx=target[0]-f.p[0],dz=target[1]-f.p[1];
      view.hint+=`　${compass(dx,dz)}方 ${Math.round(Math.hypot(dx,dz))} m`;
    }
    return view;
  }
}
