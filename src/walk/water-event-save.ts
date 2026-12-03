import {readSave, removeSave, writeSave, type SaveStorage} from '../story/save-guard';

export const WATER_EVENT_KEY = 'habbit-water-v14';
const strings = (value:unknown):string[] => Array.isArray(value) && value.every(v=>typeof v==='string')
  ? [...new Set<string>(value)].slice(-128) : [];

/** Best times survive a deliberate progress wipe. Offers and unfinished runs are session-local. */
export class WaterEventProgress {
  done:string[]=[];
  pois:string[]=[];
  best:Record<string,number>=Object.create(null);

  constructor(private storage?:SaveStorage) {
    try {
      const raw=readSave(storage,WATER_EVENT_KEY).value;
      if (!raw || typeof raw!=='object') return;
      const data=raw as Record<string,unknown>;
      this.done=strings(data.done);
      this.pois=strings(data.pois);
      if (data.best && typeof data.best==='object' && !Array.isArray(data.best)) {
        for (const [id,time] of Object.entries(data.best).filter(([,t])=>typeof t==='number'&&Number.isFinite(t)&&t>0).slice(-32)) {
          this.best[id]=time;
        }
      }
    } catch { /* A storage-denied tab can still play. */ }
  }
  private save(){
    try { writeSave(this.storage,WATER_EVENT_KEY,{version:1,best:this.best,done:this.done,pois:this.pois}); }
    catch { /* Keep progress for this visit if storage is full. */ }
  }
  discover(id:string) {
    if (this.pois.includes(id)) return false;
    this.pois=[...this.pois,id].slice(-128); this.save(); return true;
  }
  finish(id:string,courseId?:string,seconds?:number) {
    const first=!this.done.includes(id);
    const improved=courseId!==undefined && seconds!==undefined && Number.isFinite(seconds) && seconds>0 &&
      seconds<(this.best[courseId]??Infinity);
    if(first)this.done=[...this.done,id].slice(-128);
    if(improved){
      if(!(courseId in this.best) && Object.keys(this.best).length>=32)delete this.best[Object.keys(this.best)[0]];
      this.best[courseId]=seconds;
    }
    if(first||improved)this.save();
    return first;
  }
  clearProgress(){
    this.done=[];this.pois=[];
    try {
      removeSave(this.storage,WATER_EVENT_KEY);
      if(Object.keys(this.best).length)this.save();
    } catch { /* The in-memory wipe still takes effect. */ }
  }
}
