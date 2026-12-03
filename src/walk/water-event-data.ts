import { SEA_BOUNDS } from '../world/bounds';
import type { Point2 } from '../walk-types';
import type { WaterCourse, WaterEventsData, WaterEventSpec, WaterGate, WaterQuestion, WaterStep } from '../world/water-event-types';

type Row = Record<string, unknown>;
const row = (v: unknown): v is Row => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const positive = (v: unknown): v is number => finite(v) && v > 0;
const range = (v: unknown, low: number, high: number) => finite(v) && v >= low && v <= high;
const optional = (v: unknown, test: (x: unknown) => boolean) => v === undefined || test(v);
const oneOf = (v: unknown, set: readonly string[]) => typeof v === 'string' && set.includes(v);
const list = (v: unknown, test: (x: unknown) => boolean, min = 0) => Array.isArray(v) && v.length >= min && v.every(test);
const source = (v: unknown) => text(v) && /^S\d+$/.test(v);
const craft = (v: unknown) => oneOf(v, ['sup', 'kayak', 'sail']);
const period = (v: unknown) => oneOf(v, ['day','sunset','night']);
const p2 = (v: unknown): v is Point2 => Array.isArray(v) && v.length === 2 && v.every(finite);
const coord = (v: unknown): v is Point2 => p2(v) && range(v[0], SEA_BOUNDS[0], SEA_BOUNDS[2]) && range(v[1], SEA_BOUNDS[1], SEA_BOUNDS[3]);
const unit = (v: unknown) => p2(v) && Math.abs(Math.hypot(...v) - 1) < .05;
const target = (v: Row) => text(v.poi) ? v.at === undefined : coord(v.at) && v.poi === undefined;

function gate(v: unknown): v is WaterGate {
  return row(v) && text(v.id) && coord(v.a) && coord(v.b) && unit(v.direction) &&
    Math.hypot(v.a[0] - v.b[0], v.a[1] - v.b[1]) >= 8;
}

function course(v: unknown): v is WaterCourse {
  if (!row(v) || !text(v.id) || !craft(v.craft) || !text(v.startPoi) || !positive(v.timeoutS) ||
      !Array.isArray(v.gates) || !v.gates.length || !v.gates.every(gate)) return false;
  const ids = new Set(v.gates.map(g => g.id));
  return ids.size === v.gates.length && list(v.sequence, id => text(id) && ids.has(id), 1);
}

function question(v: unknown): v is WaterQuestion {
  return row(v) && text(v.q) && text(v.explain) && Array.isArray(v.options) && v.options.length === 3 &&
    v.options.every(text) && Number.isInteger(v.answer) && range(v.answer, 0, 2) && list(v.sourceIds, source, 1);
}

function step(v: unknown): v is WaterStep {
  if (!row(v) || !text(v.text)) return false;
  switch (v.kind) {
    case 'gates': return text(v.course);
    case 'reach': return target(v) && positive(v.radius) && optional(v.carrying, x => typeof x === 'boolean');
    case 'hold': return target(v) && positive(v.radius) && range(v.seconds, 5, 90) &&
      optional(v.maxSpeed, x => finite(x) && x >= 0) && optional(v.facing, unit) &&
      optional(v.toleranceDeg, x => range(x, 0, 180)) && optional(v.landmark, text);
    case 'collect': return list(v.zone, coord, 3) && Number.isInteger(v.count) && range(v.count, 1, 10) &&
      positive(v.pickupM) && oneOf(v.item, ['paddle','litter']) && (v.seed === 'daily' || Number.isInteger(v.seed));
    case 'follow': {
      const t = v.target;
      return row(t) && (text(t.show) && t.boat === 'nearest' || text(t.landmark) || list(t.path, coord, 2) && positive(t.speed)) &&
        finite(v.minM) && v.minM >= 0 && positive(v.maxM) && v.maxM > v.minM && positive(v.seconds) &&
        finite(v.graceS) && v.graceS >= 0 && optional(v.outside, text);
    }
    case 'tow': return (text(v.from) || coord(v.from)) && text(v.to) && positive(v.radius) && range(v.speedFactor,.4,1) && positive(v.limitS);
    case 'quiz': return Array.isArray(v.questions) && v.questions.length === 3 && v.questions.every(question) &&
      Number.isInteger(v.need) && range(v.need,1,3);
    default: return false;
  }
}

function event(v: unknown): v is WaterEventSpec {
  if (!row(v) || !text(v.id) || !v.id.startsWith('we-') || !text(v.title) ||
      !oneOf(v.category,['buoy-race','sunset-chase','cape-cleanup','regatta-escort','wave-quiz','ship-watch','reef-view','random']) ||
      !list(v.when,period,1) || !list(v.steps,step,1) || !positive(v.timeoutS) || !finite(v.cooldownS) || v.cooldownS < 0 ||
      typeof v.repeatable !== 'boolean' || !text(v.designNote) || !oneOf(v.basis,['schematic','map-derived']) ||
      !list(v.sources,text) || !list(v.sourceIds,source) || !optional(v.named, x => list(x,text)) ||
      !optional(v.sourceFiles,x => list(x,text)) || !optional(v.label,text) || !optional(v.stamp,text)) return false;
  const trigger = v.trigger, lines = v.lines, journal = v.journal;
  if (!row(trigger) || !row(lines) || !row(lines.cancel) || !row(journal)) return false;
  const reasons = lines.cancel;
  if (!text(lines.start) || !text(lines.done) || !optional(lines.offer,text) || !optional(lines.explain,x=>list(x,text)) ||
      !['recall','night','sea','leave','timeout'].every(k=>text(reasons[k])) ||
      ![journal.title,journal.text,journal.reward].every(text)) return false;
  if (!optional(v.sea, s => row(s) && optional(s.minWaveM, finite) && optional(s.maxWaveM, finite) &&
      optional(s.closedOnly, x=>typeof x === 'boolean') &&
      optional(s.activity,x=>craft(x)||oneOf(x,['swim','surf-class','supervised-training','sailing-show']))) ||
      !optional(v.requires, r => row(r) && optional(r.show,text) && optional(r.landmark,text))) return false;
  if (v.venue === 'shore') return v.crafts === undefined && trigger.kind === 'anchor' && text(trigger.anchor) && positive(trigger.radius);
  return v.venue === 'water' && list(v.crafts,x=>craft(x)||x==='swim',1) &&
    (trigger.kind === 'poi' && text(trigger.poi) || trigger.kind === 'random' && positive(trigger.weight));
}

function scheduler(v: unknown): v is WaterEventsData['scheduler'] {
  return row(v) && positive(v.rollEveryS) && range(v.chance,0,1) && finite(v.globalCooldownS) && v.globalCooldownS>=0 &&
    finite(v.eventCooldownS) && v.eventCooldownS>=0 && positive(v.offerTtlS);
}

function stamp(v: unknown): v is WaterEventsData['stamps'][number] {
  return row(v) && text(v.id) && row(v.rule) &&
    ((v.rule.doneAny === true && v.rule.doneAll === undefined) || (v.rule.doneAll === true && v.rule.doneAny === undefined));
}

/** Bad rows disable only their own activity. Course references are resolved after filtering courses. */
export function parseWaterEventData(raw: unknown): {data?: WaterEventsData; issues: string[]} {
  const issues: string[] = [];
  if (!row(raw) || raw.version !== 1 || !scheduler(raw.scheduler)) return {issues:['water-events.json：版本或排程無效']};
  function rows<T extends {id:string}>(items:unknown, key:string, valid:(item:unknown)=>item is T): T[] {
    if (!Array.isArray(items)) { issues.push('water-events.json：缺少 '+key); return []; }
    const result:T[] = [], ids = new Set<string>();
    for(const [i,item] of items.entries()) {
      if (!valid(item) || ids.has(item.id)) { issues.push(`water-events.json：${key}[${i}] 格式、參照或識別碼無效`); continue; }
      ids.add(item.id);
      result.push(item);
    }
    return result;
  }
  const courses=rows(raw.courses,'courses',course);
  const events=rows(raw.events,'events',(v):v is WaterEventSpec=>event(v) && v.steps.every(s =>
    s.kind !== 'gates' || courses.some(c=>c.id===s.course && v.crafts?.includes(c.craft))));
  return {data:{version:1,scheduler:raw.scheduler,courses,events,stamps:rows(raw.stamps,'stamps',stamp)},issues};
}
