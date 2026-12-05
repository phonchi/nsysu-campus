import { expect, it, vi } from 'vitest';
import { Box3, Group, Vector3 } from 'three';
import { TalkDirector, type NpcData, type NpcDef, type TalkWorld } from '../src/story/talk';
import type { StoryUi } from '../src/story/ui';
import type { Campus } from '../src/story/collection';
import type { StoryEngine } from '../src/story/engine';
import { toggleDoorById } from '../src/walk/interaction';
import type { WalkWorld, WorldDoor } from '../src/walk-world';

it('offers every NPC within 3 m; pressId never switches to a nearer person and rechecks presence/reach/busy',()=>{
 const positions=new Map([['a',new Vector3(1,0,0)],['b',new Vector3(2,0,0)],['c',new Vector3(3,0,0)]]), absent=new Set<string>();
 const player=new Vector3(), toast=vi.fn();
 const data={npcs:['a','b','c'].map(id=>({id,name:id,role:'student',observe:true} as NpcDef)),trees:{}} as NpcData;
 const world={nearest:()=> 'a',position:id=>positions.get(id),present:id=>!absent.has(id),playerPosition:()=>player,toast,setTalking:()=>{},timeOfDay:()=>'day',cue:()=>{},play:async()=>true} as TalkWorld;
 const talk=new TalkDirector(data,{version:1,items:[],stamps:[],achievements:[]},{} as StoryUi,{} as Campus,{} as StoryEngine,world);
 expect(talk.candidate(player).map(n=>n.id)).toEqual(['a','b','c']);
 expect(talk.pressId('b')).toBe(true);expect(toast.mock.lastCall![0]).toMatch(/^b：/);
 absent.add('b');expect(talk.pressId('b')).toBe(false);
 absent.delete('b');positions.get('b')!.x=3.01;expect(talk.pressId('b')).toBe(false);
 expect(talk.pressId('missing')).toBe(false);
 Object.assign(talk,{busy:true});expect(talk.pressId('a')).toBe(false);
 expect(toast).toHaveBeenCalledTimes(1);
});
const door=(id:string,x:number):WorldDoor=>({id,position:new Vector3(x,0,0),outside:new Vector3(x,0,1),inside:new Vector3(x,0,-1),group:new Group(),panel:new Group(),closedBox:new Box3(new Vector3(x-.5,0,-.1),new Vector3(x+.5,2.2,.1)),open:0,target:0,label:id,buildingId:'BI',floorId:'BI-1F'});
it('toggles the selected door, rejects stale state/out-of-range IDs, and cannot close on the player',()=>{
 const a=door('a',.3),b=door('b',1.4),world={doors:[a,b]} as WalkWorld,p=new Vector3(0,0,1);
 expect(toggleDoorById(world,p,'b',0).kind).toBe('opened');expect(a.target).toBe(0);expect(b.target).toBe(1);
 expect(toggleDoorById(world,p,'b',0).kind).toBe('none');
 expect(toggleDoorById(world,new Vector3(20,0,0),'b').kind).toBe('none');
 expect(toggleDoorById(world,p,'missing').kind).toBe('none');
 expect(toggleDoorById(world,new Vector3(1.4,0,0),'b',1).kind).toBe('blocked');expect(b.target).toBe(1);
});

// v17 生活互動: amenity rows join the same ordered list as people, doors and landmark cards.
import { Amenities } from '../src/walk/amenities';
import { orderInteractions, revalidateInteraction, interactionPriority } from '../src/walk/interaction-choice';
import { benchSeatSpec, SeatRegistry } from '../src/world/seats';
it('amenity rows rank under people, quests and doors but above the landmark card, and revalidate by point',()=>{
 const registry=new SeatRegistry({},(_x,_z,y)=>y,()=>0),seat=benchSeatSpec(0,0,0);
 const amenities=new Amenities({say:()=>{},seats:()=>registry,ground:()=>0,pose:()=>{},poseTarget:()=>undefined});
 amenities.register('g',[{id:'bench',kind:'sit',label:'坐下・長椅',position:seat.foot,seat,entry:{id:'sit:bench',kind:'sit',title:'校園長椅'}},
  {id:'cart',kind:'order',label:'買咖啡・咖啡車',position:[0,1],radius:2.5,entry:{id:'order:coffee-cart',kind:'order',title:'長廊咖啡車'}}]);
 const foot=new Vector3(0,0,.9),rows=amenities.candidates(foot).map(a=>({...a,distance:foot.distanceTo(a.point)}));
 expect(rows.map(r=>[r.id,r.targetId,r.actionId])).toEqual(expect.arrayContaining([['amenity:g/bench','amenity:g/bench','sit'],['amenity:g/cart','amenity:g/cart','order']]));
 const other=(id:string,priority:number)=>({id,targetId:id,actionId:id,label:id,priority,distance:5,point:foot,run:()=>{}});
 // The quest rows carry the priorities the runtime gives them (interactionCandidates): tracked step, offer, active step.
 const ordered=orderInteractions([...rows,other('landmark:IL',40),other('door:a',50),other('talk:a',interactionPriority.talk),other('history',45),
  other('quest:tracked',interactionPriority.tracked),other('accept:new',interactionPriority.acceptable),other('quest:active',interactionPriority.active)]).map(r=>r.id);
 expect(ordered).toEqual(['quest:tracked','accept:new','quest:active','talk:a','door:a','amenity:g/cart','history','amenity:g/bench','landmark:IL']);
 for(const quest of [interactionPriority.tracked,interactionPriority.newlyUnlocked,interactionPriority.acceptable,interactionPriority.active])for(const row of rows)expect(row.priority).toBeLessThan(quest);
 // A row shown a moment ago is only run while the same point still offers the same action.
 const shown=rows.find(r=>r.actionId==='sit')!;expect(revalidateInteraction(rows,shown)?.id).toBe(shown.id);
 registry.claim('amenity:g/bench','npc');
 expect(revalidateInteraction(amenities.candidates(foot).map(a=>({...a,distance:0})),shown)).toBeUndefined();
});
