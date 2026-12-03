import type { Point2 } from '../walk-types';
import type { SeaActivity } from './v12-types';
import type { WaterActor, WaterBinding, WaterCraft, WaterPeriod } from './water-v14-types';

export type CancelReason = 'recall' | 'night' | 'sea' | 'leave' | 'timeout';
export type WaterCategory = 'buoy-race' | 'sunset-chase' | 'cape-cleanup' | 'regatta-escort'
  | 'wave-quiz' | 'ship-watch' | 'reef-view' | 'random';
export interface WaterGate { id: string; a: Point2; b: Point2; direction: Point2 }
export interface WaterCourse {
  id: string; craft: WaterCraft; startPoi: string; gates: WaterGate[]; sequence: string[]; timeoutS: number;
}
export type WaterTarget = { poi: string } | { at: Point2 };
export type FollowTarget = { show: string; boat: 'nearest' } | { landmark: string } | { path: Point2[]; speed: number };
export interface WaterQuestion { q: string; options: [string,string,string]; answer: number; explain: string; sourceIds: string[] }
export type WaterStep =
  | ({kind:'reach'; radius:number; carrying?:boolean; text:string} & WaterTarget)
  | {kind:'gates'; course:string; text:string}
  | {kind:'collect'; zone:Point2[]; count:number; pickupM:number; item:'litter'|'paddle'; seed:'daily'|number; text:string}
  | ({kind:'hold'; radius:number; seconds:number; maxSpeed?:number; facing?:Point2; toleranceDeg?:number; landmark?:string; text:string} & WaterTarget)
  | {kind:'follow'; target:FollowTarget; minM:number; maxM:number; seconds:number; graceS:number; outside?:string; text:string}
  | {kind:'tow'; from:string|Point2; to:string; radius:number; speedFactor:number; limitS:number; text:string}
  | {kind:'quiz'; questions:WaterQuestion[]; need:number; text:string};
export interface WaterEventSpec extends WaterBinding {
  id:string; category:WaterCategory; title:string; label?:string; venue:'water'|'shore';
  trigger:{kind:'poi';poi:string}|{kind:'anchor';anchor:string;radius:number}|{kind:'random';weight:number};
  when:WaterPeriod[]; crafts?:WaterActor[];
  sea?:{minWaveM?:number; maxWaveM?:number; closedOnly?:boolean; activity?:SeaActivity};
  requires?:{show?:string;landmark?:string};
  steps:WaterStep[]; timeoutS:number; cooldownS:number; repeatable:boolean;
  lines:{offer?:string;start:string;done:string;explain?:string[];cancel:Record<CancelReason,string>};
  journal:{title:string;text:string;reward:string}; stamp?:string;
}
export interface WaterEventsData {
  version:1;
  scheduler:{rollEveryS:number;chance:number;globalCooldownS:number;eventCooldownS:number;offerTtlS:number};
  courses:WaterCourse[]; events:WaterEventSpec[];
  stamps:{id:string;rule:{doneAny:true}|{doneAll:true}}[];
}
