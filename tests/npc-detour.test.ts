import {beforeAll,afterEach,describe,expect,it,vi} from 'vitest';
import {BoxGeometry,Group,Mesh,MeshBasicMaterial,Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {NpcManager,type StoryZones} from '../src/world/npc';
import {RapierController,initPhysics} from '../src/walk/controller';
import {OutdoorRoutes} from '../src/walk/route';

// Someone sitting (or standing still) in the way: walkers go round, they never walk on the spot.
beforeAll(()=>initPhysics());afterEach(()=>vi.restoreAllMocks());
const box=(w:number,h:number,d:number,x:number,y:number,z:number)=>{const o=new Mesh(new BoxGeometry(w,h,d),new MeshBasicMaterial());o.position.set(x,y,z);return o;};
async function fixture(player:Vector3,walls:number[]=[],ambient=false){
  vi.spyOn(GLTFLoader.prototype,'loadAsync').mockImplementation(async()=>({scene:new Group(),animations:[]} as never));
  const floor=new Group();floor.add(box(40,1,40,0,-.5,0));
  for(const x of walls)floor.add(box(.1,3,12,x,1.5,0));
  const physics=new RapierController(floor);physics.teleport(player);
  const zones:StoryZones={zones:{a:{label:'a',p:[ambient?12:0,-6],r:1}},npcs:{a:{model:'student-m',at:'a'}}};
  const routes=new OutdoorRoutes({nodes:[{id:0,p:[0,.055,-6]},{id:1,p:[0,.055,6]}],edges:[[0,1,12]],edgeKind:['path'],anchors:{}});
  const data=ambient?{npcs:[],ambient:{hamasen:[{id:'p',model:'student-m',route:[[0,-6],[0,6]]}]}}:undefined;
  const manager=new NpcManager(zones,routes,undefined,x=>x,data as never);
  manager.setCollision((...args)=>physics.sweepActor(...args),(x,z,y)=>physics.supportAt(x,z,y),body=>physics.setActor(body));
  await manager.load();physics.setActors(manager.bodies(physics.position));
  return {manager,physics,done(){manager.dispose();physics.dispose();}};
}
/** Walks `a` along `path`; reports seconds taken, longest time without 15 cm of travel, closest pass and turning back and forth. */
function walk(f:Awaited<ReturnType<typeof fixture>>,path:Vector3[],dt:number,limit=30,move?:(t:number)=>Vector3,friends:(t:number)=>Vector3[]=()=>[]){
  const a=f.manager.get('a')!;a.path=path.map(p=>p.clone());a.speed=1.4;
  let t=0,still=0,longest=0,near=Infinity,reversals=0,side=0,was=0,swaps=0;const mark=a.position.clone();let last:Vector3|undefined;
  while(a.path.length&&t<limit){
    if(move){const to=move(t);if(to.distanceTo(a.position)>.63||to.distanceTo(a.position)>f.physics.position.distanceTo(a.position))f.physics.teleport(to);} // people block the player
    const before=a.position.clone(),mates=friends(t);f.manager.update(dt,f.physics.position,false,mates);f.physics.setActors(f.manager.bodies(f.physics.position));t+=dt;
    const went=a.position.clone().sub(before).setY(0);
    if(last&&went.length()>1e-4&&last.length()>1e-4&&went.dot(last)<0)reversals++;
    last=went;side=Math.sign(a.position.x-f.physics.position.x);if(near<1.6&&side&&was&&side!==was)swaps++;was=side||was;near=Math.min(near,...[f.physics.position,...mates].map(p=>a.position.distanceTo(p)));
    if(a.position.distanceTo(mark)>.15){mark.copy(a.position);still=0;}else{still+=dt;longest=Math.max(longest,still);}
  }
  return {t,longest,near,reversals,swaps,left:a.path.length,at:a.position.clone()};
}
const start=new Vector3(0,.055,-6),goal=new Vector3(0,.055,6);
describe('walkers and a player who stays put',()=>{
  for(const fps of [20,60,120])for(const x of [0,.02,-.3,.7])it(`goes round at ${fps} fps, player ${x} m off the line`,async()=>{
    const f=await fixture(new Vector3(x,.055,0));const r=walk(f,[start,goal],1/fps);
    expect(r).toMatchObject({left:0,reversals:0});expect(r.t).toBeLessThan(10.5);expect(r.longest).toBeLessThan(.4);expect(r.near).toBeGreaterThan(.63);f.done();
  });
  const V=(x:number,z:number)=>new Vector3(x,.055,z);
  for(const [name,move,limit] of [
    ['walks straight at them',t=>V(0,6-1.8*t),10.5],
    ['strolls ahead the same way',t=>V(0,-4.8+.7*t),12],
    ['crosses their line from the left',t=>V(-4+1*t,0),11],
    ['crosses their line from the right',t=>V(5-1.2*t,0),11],
    ['weaves a little on the spot',t=>V(.35*Math.sin(t*2),0),12],
  ] as [string,(t:number)=>Vector3,number][])for(const fps of [30,60])it(`copes when the player ${name} at ${fps} fps`,async()=>{
    const f=await fixture(move(0));const r=walk(f,[start,goal],1/fps,30,move);
    expect(r).toMatchObject({left:0,reversals:0});expect(r.swaps).toBeLessThanOrEqual(1);expect(r.t).toBeLessThan(limit);expect(r.longest).toBeLessThan(.6);expect(r.near).toBeGreaterThan(.6);f.done();
  });
  for(const [x,z] of [[0,.7],[0,.9],[.1,.75],[-.6,.5],[.75,0]])it(`gets away when the player sits down right in front, ${x}/${z} m`,async()=>{
    const f=await fixture(V(x,-6+z));const r=walk(f,[goal],1/60);
    expect(r).toMatchObject({left:0,reversals:0});expect(r.t).toBeLessThan(11);expect(r.longest).toBeLessThan(.5);expect(r.near).toBeGreaterThan(.63);f.done();
  });
  const far=V(15,15);
  for(const [name,mates,player] of [
    ['one friend',[V(0,0)],far],['a friend slightly off the line',[V(.2,0)],far],['a friend with the player beside them',[V(.9,0)],V(0,0)],
    ['two friends with a gap too small to use',[V(-.7,0),V(.7,0)],far],['three in a row across the line',[V(-1,0),V(0,0),V(1,0)],far],
    ['a circle of four',[V(0,-.8),V(.8,0),V(-.8,0)],V(0,.8)],['two people one behind the other',[V(.1,-1),V(-.1,1)],far],
  ] as [string,Vector3[],Vector3][])for(const fps of [20,60])it(`goes round ${name} at ${fps} fps`,async()=>{
    const f=await fixture(player);const r=walk(f,[start,goal],1/fps,30,undefined,()=>mates);
    expect(r).toMatchObject({left:0,reversals:0});expect(r.t).toBeLessThan(12);expect(r.longest).toBeLessThan(.4);expect(r.near).toBeGreaterThan(.63);f.done();
  });
  it('walks between two friends who leave room',async()=>{
    const f=await fixture(far);const r=walk(f,[start,goal],1/60,30,undefined,()=>[V(-1.2,0),V(1.2,0)]);
    expect(r).toMatchObject({left:0,reversals:0});expect(Math.abs(r.at.x)).toBeLessThan(.3);expect(r.t).toBeLessThan(9);f.done();
  });
  for(const [name,mate] of [['towards them',t=>V(0,6-1.8*t)],['across their line',t=>V(-4+t,0)]] as [string,(t:number)=>Vector3][])it(`copes with a friend walking ${name}`,async()=>{
    const f=await fixture(far);const r=walk(f,[start,goal],1/60,30,undefined,t=>[mate(t)]);
    expect(r).toMatchObject({left:0,reversals:0});expect(r.t).toBeLessThan(11);expect(r.longest).toBeLessThan(.6);f.done();
  });
  it('stops beside a friend on the destination, and ignores one on another floor',async()=>{
    const f=await fixture(far);const r=walk(f,[start,goal],1/60,30,undefined,()=>[goal]);
    expect(r.left).toBe(0);expect(r.at.distanceTo(goal)).toBeGreaterThan(.63);expect(r.at.distanceTo(goal)).toBeLessThan(1.5);f.done();
    const g=await fixture(far);const u=walk(g,[start,goal],1/60,30,undefined,()=>[new Vector3(0,4,0)]);expect(u.t).toBeLessThan(8.6);expect(Math.abs(u.at.x)).toBeLessThan(.01);g.done();
  });
  // People with a place of their own (a seat, a spot in an event) next to, or under, somebody else.
  const seat=(f:Awaited<ReturnType<typeof fixture>>)=>{f.manager.seats.add('s',{foot:[0,6],yaw:Math.PI,pose:'chair',surfaceHeight:.475,approachRadius:.6});const a=f.manager.get('a')!;expect(f.manager.seats.claim('s','a')).toBe(true);a.seat=f.manager.seats.get('s')!;return new Vector3(0,.055,6.48);};
  for(const [name,mate] of [['beside',V(.6,6)],['beside, a little further',V(-.9,6)],['on the ground in front',V(.5,7.1)]] as [string,Vector3][])it(`still sits down with a friend ${name}`,async()=>{
    const f=await fixture(far),to=seat(f);const r=walk(f,[start,V(0,4),to],1/60,30,undefined,()=>[mate]);
    expect(r).toMatchObject({left:0,reversals:0});expect(r.t).toBeLessThan(13);expect(f.manager.get('a')!.animationState.seated).toBe(true);expect(r.near).toBeGreaterThan(.42);f.done();
  });
  it('waits, standing still, while a friend sits on their seat',async()=>{
    const f=await fixture(far),to=seat(f);let mates=[V(0,6)];const r=walk(f,[start,to],1/60,12,undefined,()=>mates);
    expect(r.left).toBe(1);expect(r.near).toBeGreaterThan(.63);expect(r.longest).toBeGreaterThan(2);
    mates=[];expect(walk(f,[to],1/60,6).left).toBe(0);f.done();
  });
  it('arrives off screen on a seat beside a friend',async()=>{
    const f=await fixture(far),to=seat(f),m=f.manager as unknown as {friends:Vector3[];place(n:unknown,d:Vector3,p:Vector3):boolean};
    m.friends=[V(.6,6)];expect(m.place(f.manager.get('a'),to,far)).toBe(true);f.done();
  });
  for(const [name,d] of [['on',0],['near',.6],['close to',.9]] as [string,number][])it(`a borrowed person reaches their spot with a friend ${name} it`,async()=>{
    const f=await fixture(far),a=f.manager.get('a')!,mates=[V(d,6)];expect(f.manager.borrowPath('a',[a.position.clone(),V(0,0),goal])).toBe(true);
    for(let i=0;i<60*14&&a.path.length;i++)f.manager.update(1/60,far,false,mates);
    expect(a.path).toHaveLength(0);expect(a.position.distanceTo(goal)).toBeLessThan(.45);expect(f.manager.releaseBorrowed('a')).toBe(true);f.done();
  });
  it('a borrowed person waits still for the player to leave their spot, never circling',async()=>{
    const f=await fixture(goal.clone()),a=f.manager.get('a')!;f.manager.borrowPath('a',[a.position.clone(),goal]);
    for(let i=0;i<60*12;i++)f.manager.update(1/60,goal);const at=a.position.clone();for(let i=0;i<60*3;i++)f.manager.update(1/60,goal);
    expect(a.position.distanceTo(at)).toBeLessThan(.05);expect(a.path).toHaveLength(1);
    f.physics.teleport(far);for(let i=0;i<60*4;i++)f.manager.update(1/60,far);expect(a.path).toHaveLength(0);f.done();
  });
  it('skips a corner the player is sitting on',async()=>{
    const f=await fixture(new Vector3(0,.055,0));const r=walk(f,[start,new Vector3(0,.055,0),new Vector3(6,.055,0)],1/60);
    expect(r.left).toBe(0);expect(r.at.x).toBeGreaterThan(5);expect(r.t).toBeLessThan(11);expect(r.longest).toBeLessThan(.4);f.done();
  });
  it('stops beside the player when the destination itself is taken',async()=>{
    const f=await fixture(goal.clone());const r=walk(f,[start,goal],1/60);
    expect(r.left).toBe(0);expect(r.t).toBeLessThan(12);expect(r.at.distanceTo(goal)).toBeLessThan(1.5);expect(r.near).toBeGreaterThan(.63);f.done();
  });
  for(const [name,walls] of [['a wall on the left',[-.6]],['a wall on the right',[.6]],['a tight passage',[-1.15,1.15]]] as const)it(`finds the open side with ${name}`,async()=>{
    const f=await fixture(new Vector3(0,.055,0),[...walls]);const r=walk(f,[start,goal],1/60);
    expect(r.left).toBe(0);expect(r.t).toBeLessThan(13);expect(r.longest).toBeLessThan(1);expect(r.near).toBeGreaterThan(.63);f.done();
  });
  it('a fully blocked passage never pushes through and clears once the player leaves',async()=>{
    const f=await fixture(new Vector3(0,.055,0),[-.75,.75]);const r=walk(f,[start,goal],1/60,12);
    expect(r.left).toBeGreaterThan(0);expect(r.near).toBeGreaterThan(.6);
    f.physics.teleport(new Vector3(8,.055,0));const next=walk(f,[goal],1/60);expect(next.left).toBe(0);f.done();
  });
  it('a fixed patrol goes round as well, on both legs',async()=>{
    const f=await fixture(new Vector3(0,.055,0),[],true);const p=(f.manager as unknown as {ambient:{position:Vector3}[]}).ambient[0];
    let north=0,south=0;for(let i=0;i<60*45;i++){f.manager.update(1/60,f.physics.position);f.physics.setActors(f.manager.bodies(f.physics.position));if(p.position.z>5.5)north=1;if(north&&p.position.z<-5.5)south=1;}
    expect([north,south]).toEqual([1,1]);f.done();
  });
});
