/** v22 節慶模式: what the player sees and does. The state comes from `state.ts`, alone or through the 同行 relay. */
import * as T from 'three';
import './festival.css';
import type { Tier } from '../render/quality';
import type { Obstacle } from '../walk/obstacles';
import { applyFestival, emptyFestival, festivalSky, newYearMidnight, runningShow, season, SHOT_COOLDOWN_MS, SNOWBALL_COOLDOWN_MS, SHOW_MS, DUSK_MS, PARTY_MS, PATTERNS, taipeiDate,
  type FestivalOp, type FestivalSky, type FestivalState, type Pattern, type Refusal, type Theme } from './state';
import { CONFETTI, FOUNTAIN, jointWith, JOINT_MS, LAUNCH, RISE_S, shellsAt, SPLAT, type Shell } from './show';
import { Costume, type Head } from './costume';
import { COLOR_NAMES, FESTIVE_COLORS, Fireworks, pointScale, Snow } from './effects';
import { safe } from '../walk/hud';
import { buildOrnaments, buildPlace, buildTree, festivalObstacles, festiveYear, GIFT_PLACES, PLACES, setOrnaments, TREE, type Place } from './scenery';

export interface FestivalChange { state: FestivalState; by?: string; op?: FestivalOp; refused?: Refusal }
export interface FestivalRoom { readonly festival?: FestivalState; readonly serverNow?: number; readonly size: number; send(op: FestivalOp): boolean; name(id: string): string | undefined }
export interface FestivalPorts {
  host: HTMLElement; pane: HTMLElement; scene: T.Scene; tier(): Tier;
  ground(x: number, z: number): number;
  prepare?(root: T.Object3D): void;
  addObstacles(specs: Obstacle[]): void; removeObstacles(ids: string[]): void;
  say(text: string, ms?: number): void; toast(text: string): void;
  cue(id: string): void; mood(theme: Theme): void;
  sky(): FestivalSky; setSky(p: FestivalSky): void;
  /** In the sea or on a boat: the night will call the player back, so say so first. */
  onWater(): boolean;
  goTo(x: number, z: number, label: string): void;
  palette(): number;
  /** A building's name and summary from the campus cards, for the gift near it. */
  fact(place: Place['id']): string | undefined;
  /** Everybody in sight, for hats and snowballs. */
  heads(): readonly Head[];
  /** Where a snowball leaves the player's hand, with the movement shown to everybody; undefined while they cannot throw. */
  throwFrom(): { x: number; y: number; z: number; yaw: number } | undefined;
  /** The people of the campus nearby join in. */
  cheer(): void;
  /** Nothing covers the view: a good moment to ask whether to open the festival. */
  free(): boolean;
}
export interface FestivalAction { id: string; label: string; priority: number; point: T.Vector3; run(): void }

const TITLE: Record<Theme, string> = { off: '', xmas: '聖誕節', newyear: '跨年' };
const PATTERN_NAMES: Record<Pattern, string> = { peony: '圓形', star: '星形', heart: '愛心', willow: '柳葉' };
const REFUSED: Record<Refusal, string | undefined> = { stale: '同行的朋友剛換了主題，已更新成最新的狀態。', cooldown: '稍等幾秒再試一次。', busy: '倒數或煙火進行中，結束後再試。', theme: '目前的主題沒有這個活動。', date: '「對齊台北午夜」只在 12 月 31 日開放。', done: undefined };
export const WISHES = ['願你在西灣找到能一起看夕陽的朋友。', '願新學期的每一間教室都找得到，每一堂課都趕得上。', '願你的報告準時交出，靈感比海風先到。', '願迷路時總有人陪你走一段。', '願你選到喜歡的課，也遇見喜歡的自己。', '願忙碌的日子裡，仍記得抬頭看海。', '願期末平安，願宿舍的熱水剛剛好。', '願你勇敢問出第一個問題，也收到溫暖的回答。', '願你把陌生的校園，走成熟悉的家。', '願山與海都站在你這邊。'] as const;
const CALM_KEY = 'nsysu-festival-calm-v1', ASK_KEY = 'nsysu-festival-asked-v1';
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private mode: for this visit only */ } };

interface Live { theme: Theme; group: T.Group; ground: number; tree: ReturnType<typeof buildTree>; ornaments: T.InstancedMesh; costume: Costume; place?: { id: Place['id']; gifts: number; mesh?: T.Mesh; lights: T.Points }; obstacles: string[] }

export class Festival {
  state: FestivalState = emptyFestival();
  calm = read(CALM_KEY) === null ? matchMedia('(prefers-reduced-motion:reduce)').matches : read(CALM_KEY) === '1';
  private room?: FestivalRoom;
  /** The theme that was on here before a room was opened. */
  private bring?: Theme;
  private live?: Live;
  private snow?: Snow; private fireworks?: Fireworks; private tier?: Tier;
  private skyKey = ''; private skyAt?: number; private before: FestivalSky = 'day';
  private confetti: { at: number; x: number; y: number; z: number; splat?: boolean }[] = [];
  /** Snowballs heard of since the last frame (the scene of a new theme is built in the next one). */
  private readonly throws: [string, number, number, number, number][] = [];
  private hits = 0; private lastBall = 0; private friend?: { at: number; pattern: Pattern; color: number; name: string };
  private readonly heard = new Set<string>();
  private second = -1; private celebrated = 0; private lastShot = 0; private asked = false; private playing = 0; private wish = -1;
  private color = 1; private pattern: Pattern = 'peony'; private site = 0;
  private readonly count: HTMLElement; private readonly chip: HTMLButtonElement; private readonly ask: HTMLElement;
  private readonly foot = new T.Vector3();

  constructor(private readonly p: FestivalPorts) {
    this.count = Object.assign(document.createElement('div'), { className: 'fest-count', hidden: true }); this.count.setAttribute('role', 'timer'); this.count.setAttribute('aria-live', 'off');
    this.chip = Object.assign(document.createElement('button'), { className: 'walk-button fest-chip', type: 'button', hidden: true });
    this.ask = Object.assign(document.createElement('div'), { className: 'fest-ask', hidden: true }); this.ask.setAttribute('role', 'region'); this.ask.setAttribute('aria-label', '節慶提示');
    p.host.append(this.count, this.chip, this.ask);
    this.chip.addEventListener('click', () => { this.quick(); this.chip.blur(); });
    this.ask.addEventListener('click', e => { const t = (e.target as HTMLElement).closest<HTMLElement>('[data-ask]')?.dataset.ask; if (!t) return; this.ask.hidden = true; write(ASK_KEY, this.askKey()); if (t !== 'no') this.request({ op: 'theme', theme: t as Theme }); });
    p.pane.addEventListener('click', e => this.press(e)); p.pane.addEventListener('change', e => { const t = e.target as HTMLInputElement; if (t.dataset.fest === 'calm') { this.calm = t.checked; write(CALM_KEY, t.checked ? '1' : '0'); } });
    this.render();
  }
  get now() { return this.room?.serverNow ?? Date.now(); }
  get active() { return this.state.theme !== 'off'; }
  /** During a countdown and the show nobody changes the time of day. */
  get skyLocked() { return !!runningShow(this.state, this.now); }

  // ---- state ------------------------------------------------------------------------------------------------
  request(op: FestivalOp) {
    if (op.op === 'snowball') { const t = performance.now(); if (t - this.lastBall < SNOWBALL_COOLDOWN_MS) return; this.lastBall = t; }
    if (op.op === 'firework') { if (this.now - this.lastShot < SHOT_COOLDOWN_MS) return; this.lastShot = this.now; }
    if (this.room) { if (!this.room.send(op)) this.p.say('同行連線中，稍後再試一次。', 2500); return; }
    const r = applyFestival(this.state, op, { now: Date.now(), by: 'me', baseRev: this.state.rev, seed: Math.floor(Math.random() * 2 ** 32) });
    if ('refused' in r) this.refuse(r.refused, op); else this.take({ state: r.state, op, by: 'me' });
  }
  /** Entering a room: its state replaces this browser's own. A festival already on here opens in a room that has none. */
  join(room: FestivalRoom) {
    this.room = room; this.bring = this.active ? this.state.theme : undefined; this.render();
  }
  leave() { this.room = this.bring = undefined; this.render(); }
  roomChanged(change: FestivalChange) {
    if (!this.room) return;
    // The first state of the room: whoever opens one alone keeps the festival, a guest takes the room as it is.
    const mine = this.bring; this.bring = undefined;
    if (mine && !change.state.rev && this.room.size === 1 && this.room.send({ op: 'theme', theme: mine })) return;
    this.apply(change);
  }
  private apply(change: FestivalChange) { if (change.refused) this.refuse(change.refused, change.op); this.take(change); }
  private refuse(why: Refusal, op?: FestivalOp) { if (op?.op === 'snowball') return; const text = REFUSED[why]; if (text) this.p.say(text, 3500); }
  private take({ state, by, op, refused }: FestivalChange) {
    const old = this.state; this.state = state;
    if (op?.op !== 'firework' && op?.op !== 'snowball' || state.theme !== old.theme) this.render();
    if (state.theme !== old.theme) this.confetti.length = this.throws.length = 0;
    if (refused || !op) return;
    const who = by === undefined || by === 'me' ? '你' : this.room?.name(by) ?? '你';
    if (op.op === 'theme') this.p.toast(op.theme === 'off' ? `${who}關閉了節慶模式` : `${who}開啟了${TITLE[op.theme]}`);
    if (op.op === 'theme' && op.theme !== 'off') this.p.say(op.theme === 'xmas' ? '中庭的聖誕樹等人點亮。按右側「丟雪球」和朋友打雪仗。' : '海堤的視野最好。從選單的「節慶」帶路過去，再一起倒數。', 7000);
    if (op.op === 'light') { this.p.toast(`${who}點亮了聖誕樹`); this.p.cue('bell'); this.p.cheer(); }
    if (op.op === 'hide') this.p.toast(`${who}把三個禮物盒重新藏好了`);
    if (op.op === 'wish') { this.p.cue('page'); this.p.say(`${who}抽到許願牌：${WISHES[op.index]}`, 7000); }
    if (op.op === 'snowball') { if (this.throws.length < 12) this.throws.push([by && this.room?.name(by) ? by : 'me', op.x, op.y, op.z, op.yaw]); return; }
    if (op.op === 'firework') this.shot(state, by, who);
    if (op.op === 'ornament') { this.p.toast(`${who}掛上一個${COLOR_NAMES[op.color]}色吊飾`); this.p.cue('chime'); }
    if (op.op === 'gift') { const place = GIFT_PLACES[op.index], [x, z] = place.gift; this.confetti.push({ at: performance.now(), x, y: this.p.ground(x, z) + .9, z }); this.p.toast(`${who}打開了${place.name}的禮物盒（${bits(state.gifts)}／3）`); this.p.cue('fanfare'); const fact = this.p.fact(place.id); if (fact) this.p.say(`校園小卡：${fact.split(/[；。]/)[0].replace(/（[^）]*）/g, '')}。（全文在選單「節慶」）`, 9000); }
    if (op.op === 'countdown') this.p.toast(op.when === 'midnight' ? '已設定在台北午夜倒數' : `${who}開始倒數，望向海面`);
  }

  /** Someone's own firework: friends learn whose it is and that the same pattern makes it a joint one. */
  private shot(state: FestivalState, by: string | undefined, who: string) {
    const x = state.shots.filter(s => s.by === (by ?? 'me')).at(-1); if (!x) return;
    const first = jointWith(state.shots, x), other = by !== undefined && by !== 'me' && this.room?.name(by) !== undefined;
    if (first) { this.friend = undefined; this.p.say(`合體煙火！${who}和${this.room?.name(first.by) ?? '你'}一起放了${PATTERN_NAMES[x.pattern]}`, 5000); }
    else if (other) this.friend = { at: x.at, pattern: x.pattern, color: x.color, name: who };
  }
  private get joinable() { return this.friend && this.now - this.friend.at < JOINT_MS - 400 ? this.friend : undefined; }

  // ---- scenery ----------------------------------------------------------------------------------------------
  private open(theme: Theme) {
    const costume = new Costume(theme), group = new T.Group(); group.name = 'Festival'; group.userData.visualOnly = true;
    const ground = this.p.ground(TREE.x, TREE.z), tree = buildTree(theme, ground), ornaments = buildOrnaments(ground);
    group.add(tree.mesh, tree.lights, ornaments, costume.hats, costume.balls); this.p.prepare?.(group); this.p.scene.add(group);
    const obstacles = festivalObstacles(theme, this.p.ground); this.p.addObstacles(obstacles);
    this.live = { theme, group, ground, tree, ornaments, costume, obstacles: obstacles.map(o => o.id) };
  }
  private close() {
    const l = this.live; if (!l) return; this.live = undefined;
    this.p.removeObstacles(l.obstacles); l.group.removeFromParent(); l.group.traverse(free); l.ornaments.dispose(); l.costume.dispose();
  }
  private dropEffects() { this.snow?.dispose(); this.fireworks?.dispose(); this.snow = this.fireworks = undefined; }
  /** Someone standing where a thing has just appeared: a free spot beside it. */
  blockedAt(x: number, z: number, pad = .4): [number, number] | undefined {
    if (!this.live) return;
    const boxes = festivalObstacles(this.live.theme, () => 0);
    for (const o of boxes) if (Math.abs(x - o.center[0]) < o.half[0] + pad && Math.abs(z - o.center[2]) < o.half[2] + pad) {
      const south = o.id !== 'festival:seawall:year' ? 1 : -1; return [o.center[0], o.center[2] + south * (o.half[2] + pad + .5)];
    }
  }

  // ---- every frame ------------------------------------------------------------------------------------------
  /** `sheltered`: a roof over the camera or the player. Returns true when things have just been placed. */
  update(dt: number, view: { camera: T.PerspectiveCamera; foot: T.Vector3; bufferHeight: number; sheltered: boolean; overview: boolean; elsewhere: boolean }) {
    const now = this.now, s = this.state, show = runningShow(s, now); this.foot.copy(view.foot);
    this.followSky(now, show?.zeroAt);
    let placed = false;
    if (this.live?.theme !== (s.theme === 'off' ? undefined : s.theme)) { this.close(); if (this.active) { this.open(s.theme); placed = true; } this.p.mood(s.theme); if (!this.active) this.dropEffects(); }
    this.countdown(now, show); this.maybeAsk();
    if (!this.live) return placed;
    if (this.tier !== this.p.tier()) { this.dropEffects(); this.tier = this.p.tier(); }
    this.fireworks ??= this.add(new Fireworks(this.tier));
    if (s.theme === 'xmas') this.snow ??= this.add(new Snow(this.tier)); else { this.snow?.dispose(); this.snow = undefined; }
    view.camera.updateMatrixWorld();
    const scale = pointScale(view.camera, view.bufferHeight), shells = this.shells(now, view.elsewhere);
    this.snow?.update(dt, view.camera, scale, !view.sheltered && !view.overview && !view.elsewhere, this.calm);
    this.fireworks.update(shells, scale, this.calm); this.sounds(shells);
    this.dress(dt, now, scale, view); this.people(dt, view.elsewhere || view.overview);
    return placed;
  }
  private add<X extends { points: T.Points }>(x: X) { this.p.scene.add(x.points); return x; }
  private shells(now: number, elsewhere: boolean): Shell[] {
    this.confetti = this.confetti.filter(c => performance.now() - c.at < (c.splat ? 800 : 2600)).slice(-10);
    if (elsewhere) return [];
    const shells: Shell[] = this.confetti.map((c, i) => ({ id: `gift:${c.at}:${c.x}`, x: c.x, y: c.y, z: c.z, age: (performance.now() - c.at) / 1000, kind: c.splat ? SPLAT : CONFETTI, size: c.splat ? .55 : 2.4, color: i % 6, second: 1, seed: .5 }));
    return [...shells, ...shellsAt(this.state, now, this.calm)];
  }
  private people(dt: number, away: boolean) {
    const { costume } = this.live!, heads = away ? [] : this.p.heads(); costume.dress(heads); for (const t of this.throws.splice(0)) costume.throw(...t);
    for (const hit of costume.fly(dt, heads, this.p.ground)) {
      this.confetti.push({ at: performance.now(), ...hit.point, splat: true });
      const mine = hit.by === 'me' || !this.room?.name(hit.by), thrower = this.room?.name(hit.by) ?? '你'; if (!hit.head) continue;
      this.p.cue('puff');
      if (mine && !hit.head.me) { this.hits++; this.p.say(`打中${hit.head.name}了！`, 1800); } else if (hit.head.me) this.p.say(`${thrower}的雪球打中你了！`, 2200);
    }
  }
  private sounds(shells: readonly Shell[]) {
    for (const s of shells) if (s.kind < CONFETTI && s.age >= RISE_S && s.age < RISE_S + .5 && !this.heard.has(s.id)) { this.heard.add(s.id); this.p.cue('boom'); }
    if (this.heard.size > 300) this.heard.clear();
  }
  private dress(dt: number, now: number, scale: number, view: { foot: T.Vector3; elsewhere: boolean; overview: boolean }) {
    const l = this.live!, s = this.state, far = Math.hypot(view.foot.x - TREE.x, view.foot.z - TREE.z);
    l.group.visible = !view.elsewhere;
    l.tree.mesh.visible = l.ornaments.visible = far < 300 && !view.overview; l.tree.lights.visible = far < 320 || view.overview;
    if (l.ornaments.count !== s.ornaments.length || l.ornaments.userData.rev !== s.rev) { setOrnaments(l.ornaments, s.ornaments); l.ornaments.userData.rev = s.rev; }
    const lit = l.theme === 'newyear' ? 1 : s.litAt === undefined ? 0 : T.MathUtils.clamp((now - s.litAt) / 4000, 0, 1);
    let near: Place | undefined, best = 240;
    for (const p of PLACES) { const d = Math.hypot(view.foot.x - p.centre[0], view.foot.z - p.centre[1]) - (p.id === l.place?.id ? 8 : 0); if (d < best) { best = d; near = p; } }
    if (near?.id !== l.place?.id || l.place && l.place.gifts !== s.gifts) {
      if (l.place) for (const o of [l.place.mesh, l.place.lights]) if (o) { o.removeFromParent(); free(o); }
      l.place = undefined;
      if (near) { const built = buildPlace(near, l.theme, s.gifts, festiveYear(now), this.p.ground); const g = new T.Group(); if (built.mesh) g.add(built.mesh); this.p.prepare?.(g); if (built.mesh) l.group.add(built.mesh); l.group.add(built.lights); l.place = { id: near.id, gifts: s.gifts, ...built }; }
    }
    if (l.place?.mesh) l.place.mesh.visible = !view.overview;
    for (const [lamps, on] of [[l.tree.lights, lit], [l.place?.lights, 1]] as const) if (lamps) { const u = (lamps.material as T.ShaderMaterial).uniforms; u.uTime.value = this.calm ? 0 : u.uTime.value + dt; u.uScale.value = scale; u.uLit.value = on; }
  }

  private followSky(now: number, zeroAt?: number) {
    const want = festivalSky(this.state, now), key = want ? `${want}:${zeroAt ?? ''}` : '';
    if (key !== this.skyKey) {
      if (!this.skyKey) this.before = this.p.sky();
      const back = !want; this.skyKey = key; this.skyAt = undefined;
      const next = want ?? this.before;
      if (next !== this.p.sky()) {
        if (next === 'night' && this.p.onWater()) { this.skyAt = now + DUSK_MS; this.p.say('節慶即將入夜，5 秒後會送你回岸上。', DUSK_MS); }
        else this.p.setSky(next);
      }
      if (back) this.skyAt = undefined;
    }
    if (this.skyAt !== undefined && now >= this.skyAt) { this.skyAt = undefined; if (want) this.p.setSky(want); }
  }

  private countdown(now: number, show?: { zeroAt: number; phase: 'count' | 'show' }) {
    const left = show ? Math.ceil((show.zeroAt - now) / 1000) : -1, year = festiveYear(show ? show.zeroAt - 1000 : now);
    const chip = this.active ? this.state.theme === 'newyear' ? this.joinable ? `跟著放${PATTERN_NAMES[this.joinable.pattern]}` : '放煙火' : '丟雪球' : '';
    this.p.host.classList.toggle('is-festive-count', show?.phase === 'count' || !!show && now - show.zeroAt < 6000); if (this.chip.hidden !== !chip) this.chip.hidden = !chip; if (chip && this.chip.textContent !== chip) this.chip.textContent = chip;
    if (show?.phase === 'count') {
      if (left !== this.second) { this.second = left; this.count.hidden = false; this.count.className = 'fest-count'; this.count.innerHTML = left > 10 ? '<small>望向海面，準備倒數</small>' : `<small>${year} 倒數</small><b>${left}</b>`; if (left <= 10) this.p.cue('tick'); }
    } else if (show && this.celebrated !== show.zeroAt && now - show.zeroAt < 6000) {
      this.celebrated = show.zeroAt; this.second = 0; this.count.hidden = false; this.count.className = 'fest-count is-zero'; this.count.innerHTML = `<b>${year}</b><small>新年快樂</small>`; this.p.cue('fanfare'); this.p.cheer();
    } else if (!this.count.hidden && (!show || now - show.zeroAt >= 6000)) { this.count.hidden = true; this.second = -1; }
    const phase = show ? 1 : 0; if (phase !== this.playing) { this.playing = phase; this.render(); }
  }

  // ---- asking, once per season ----------------------------------------------------------------------------------
  private askKey() { const d = taipeiDate(Date.now()); return `${season(Date.now())}-${d.month === 1 ? d.year - 1 : d.year}`; }
  private maybeAsk() {
    if (this.active) { if (!this.ask.hidden) this.ask.hidden = true; return; }
    if (this.asked || !this.p.free()) return;
    this.asked = true; const which = season(Date.now()); if (!which || read(ASK_KEY) === this.askKey()) return;
    this.ask.innerHTML = `<strong>${which === 'xmas' ? '校園正在過聖誕節' : '校園正在準備跨年'}</strong><p>${which === 'xmas' ? '點亮聖誕樹、掛吊飾、找三個禮物盒。' : '到海堤一起倒數、放煙火。'}開啟後${this.room ? '全房' : '校園'}會進入夜晚，隨時能在選單的「節慶」關閉。</p><div><button type="button" class="walk-button primary" data-ask="${which}">開啟${TITLE[which]}</button><button type="button" class="walk-button" data-ask="no">先不要</button></div>`;
    this.ask.hidden = false;
  }

  // ---- things to do ---------------------------------------------------------------------------------------------
  actions(foot: T.Vector3): FestivalAction[] {
    if (!this.live) return [];
    const out: FestivalAction[] = [], near = (x: number, z: number, r: number) => { const y = this.p.ground(x, z); return Math.hypot(foot.x - x, foot.z - z) < r && Math.abs(foot.y - y) < 1.6 ? new T.Vector3(x, y + 1, z) : undefined; };
    const xmas = this.state.theme === 'xmas', add = (id: string, label: string, at: T.Vector3 | undefined, run: () => void, priority = 65) => { if (at) out.push({ id: `festival:${id}`, label, priority, point: at, run }); };
    if (xmas) {
      const at = near(TREE.x, TREE.z, TREE.radius + 3);
      if (this.state.litAt === undefined) add('light', '點亮聖誕樹', at, () => this.request({ op: 'light' }), 75); else add('ornament', '掛上吊飾', at, () => this.hang());
      if (this.state.foundAt !== undefined && this.now > this.state.foundAt + PARTY_MS) add('hide', '再藏一次三個禮物盒', at, () => this.request({ op: 'hide' }), 60);
      GIFT_PLACES.forEach((p, i) => { if (!(this.state.gifts & 1 << i)) add(`gift${i}`, `打開禮物盒・${p.name}`, near(...p.gift, 2), () => this.request({ op: 'gift', index: i }), 78); });
    } else if (!runningShow(this.state, this.now)) { const y = PLACES[2].year!.at; add('count', '開始跨年倒數', near(...y, 4.5), () => this.request({ op: 'countdown', when: 'now' })); }
    const board = PLACES[1].board!; add('wish', '抽一張新生許願牌', near(...board, 2.2), () => { this.wish = (this.wish + 1 + Math.floor(Math.random() * (WISHES.length - 1))) % WISHES.length; this.request({ op: 'wish', index: this.wish }); });
    return out;
  }
  private hang() { this.request({ op: 'ornament', color: (this.p.palette() + this.state.ornaments.length) % COLOR_NAMES.length, shape: this.state.ornaments.length % 3 }); }
  /** The button on the screen: fireworks at 跨年, a snowball at 聖誕. */
  private quick() {
    if (this.state.theme === 'xmas') { if (performance.now() - this.lastBall < SNOWBALL_COOLDOWN_MS) return; const from = this.p.throwFrom(); if (from) this.request({ op: 'snowball', ...from }); return; }
    const f = this.joinable; if (f) { this.request({ op: 'firework', color: f.color, pattern: f.pattern, site: this.site }); return; }
    this.fire(); this.color = (this.color + 1) % COLOR_NAMES.length; this.pattern = PATTERNS[(PATTERNS.indexOf(this.pattern) + 1) % PATTERNS.length]; this.render(); // the next press shows another one
  }
  private fire() { this.request({ op: 'firework', color: this.color, pattern: this.pattern, site: this.site }); }
  /** Second line of the photo's mark. */
  caption() { if (!this.active) return; const d = taipeiDate(Date.now()); return `${TITLE[this.state.theme]}・${d.year}/${d.month}/${d.day}・示意`; }

  // ---- the menu page --------------------------------------------------------------------------------------------
  private press(e: Event) {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button[data-fest]'), [what, value = ''] = t?.dataset.fest?.split(':') ?? []; if (!t) return;
    const close = () => this.p.host.dispatchEvent(new CustomEvent('festival-close'));
    if (what === 'theme') { this.request({ op: 'theme', theme: value as Theme }); if (value !== 'off') this.ask.hidden = true; }
    if (what === 'sky') this.request({ op: 'sky', sky: value as FestivalSky });
    if (what === 'countdown') { this.request({ op: 'countdown', when: value as 'now' | 'midnight' }); if (value === 'now') close(); }
    if (what === 'color') this.color = +value; if (what === 'pattern') this.pattern = value as Pattern; if (what === 'site') this.site = +value;
    if (what === 'color' || what === 'pattern' || what === 'site') this.render();
    if (what === 'fire') { this.fire(); close(); }
    if (what === 'go') { const v = VIEWS[+value]; close(); this.p.goTo(v.x, v.z, v.name); }
  }
  private render() {
    const s = this.state, now = this.now, pane = this.p.pane, focused = pane.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.fest : undefined;
    const b = (id: string, label: string, on?: boolean, extra = '') => `<button type="button" class="walk-button" data-fest="${id}"${on === undefined ? '' : ` aria-pressed="${on}"`}${extra}>${label}</button>`;
    const busy = !!runningShow(s, now), off = busy ? ' disabled' : '';
    pane.innerHTML = `<h3>節慶主題</h3><p class="walk-menu-note">${this.room ? '同行時全房同步，誰都能切換或觸發。' : '一個人也能玩；同行時會全房同步。'}布景與煙火為示意。</p>
<div class="fest-row">${b('theme:xmas', '聖誕節', s.theme === 'xmas', off)}${b('theme:newyear', '跨年', s.theme === 'newyear', off)}${b('theme:off', '關閉', s.theme === 'off', off)}</div>
${s.theme === 'off' ? '' : `<h3>時段</h3><div class="fest-row">${(['day', 'sunset', 'night'] as const).map(k => b(`sky:${k}`, { day: '白天', sunset: '夕陽', night: '夜晚' }[k], s.sky === k, off)).join('')}</div>`}
${s.theme === 'xmas' ? `<h3>聖誕活動</h3><ul class="fest-list"><li>${s.litAt === undefined ? '到行政大樓前的中庭點亮聖誕樹。' : '聖誕樹已點亮。'}</li><li>靠近聖誕樹掛上吊飾，目前 ${s.ornaments.length} 個。</li><li>找到三個禮物盒，已打開 ${bits(s.gifts)}／3：行政大樓、圖資大樓、海堤。</li><li>到圖資大樓旁抽一張新生許願牌，同行的朋友也看得到。</li><li>按畫面右側「丟雪球」打雪仗，已打中 ${this.hits} 次。</li></ul>${GIFT_PLACES.map((p, i) => s.gifts & 1 << i ? `<p class="walk-menu-note">校園小卡・${safe(this.p.fact(p.id) ?? p.name)}</p>` : '').join('')}<div class="fest-row">${b('go:0', '帶我去聖誕樹')}${b('go:1', '帶我去許願牌')}${b('go:2', '帶我去海堤')}</div>` : ''}
${s.theme === 'newyear' ? `<h3>倒數</h3><div class="fest-row">${b('countdown:now', '現在倒數（排練）', undefined, off)}${newYearMidnight(now) === undefined ? '' : b('countdown:midnight', s.midnightAt ? '已對齊台北午夜' : '對齊台北午夜', undefined, s.midnightAt ? ' disabled' : off)}</div><p class="walk-menu-note">倒數 10 秒後，海上會放約 ${Math.round(SHOW_MS / 1000)} 秒煙火；期間全房固定在夜晚。</p>
<h3>放自己的煙火</h3><div class="fest-row">${b('fire', '放煙火')}</div><div class="fest-row" role="group" aria-label="顏色">${FESTIVE_COLORS.map((c, i) => b(`color:${i}`, `<i style="background:${c}"></i>${COLOR_NAMES[i]}`, this.color === i)).join('')}</div><div class="fest-row" role="group" aria-label="圖案">${PATTERNS.map(k => b(`pattern:${k}`, PATTERN_NAMES[k], this.pattern === k)).join('')}</div><div class="fest-row" role="group" aria-label="施放地點">${LAUNCH.map((l, i) => b(`site:${i}`, l.name, this.site === i)).join('')}</div>
<p class="walk-menu-note">每 3 秒可放一發，同行的朋友都看得到。朋友放完 5 秒內跟著放同一款，會變成更大的合體煙火。</p><h3>觀賞地點</h3><div class="fest-row">${b('go:2', '帶我去海堤')}${b('go:3', '帶我去沙灘')}${b('go:1', '帶我去許願牌')}</div>` : ''}
<label class="fest-calm"><input type="checkbox" data-fest="calm"${this.calm ? ' checked' : ''}>減少動態（雪變少、煙火減半、燈不閃）</label>`;
    if (focused) pane.querySelector<HTMLElement>(`[data-fest="${focused}"]`)?.focus();
  }

  qa() { const s = this.state; return { state: s, now: this.now, room: !!this.room, place: this.live?.place?.id, snow: this.snow?.points.visible, fireworks: this.fireworks?.points.visible, shells: shellsAt(s, this.now, this.calm), obstacles: this.live?.obstacles.length ?? 0, count: this.count.hidden ? null : this.count.textContent, ask: !this.ask.hidden, calm: this.calm }; }
  dispose() { this.close(); this.dropEffects(); this.p.host.classList.remove('is-festive-count'); this.count.remove(); this.chip.remove(); this.ask.remove(); this.p.pane.replaceChildren(); }
}
const bits = (n: number) => (n & 1) + (n >> 1 & 1) + (n >> 2 & 1);
const VIEWS = [{ name: '中庭聖誕樹', x: -49, z: 111.4 }, { name: '圖資大樓許願牌', x: -47, z: -58 }, { name: '海堤', x: -317, z: 471.5 }, { name: '西子灣沙灘', x: -320, z: 160 }] as const;
function free(o: T.Object3D) { const m = o as T.Mesh; if (!m.geometry) return; m.geometry.dispose(); for (const x of Array.isArray(m.material) ? m.material : [m.material]) x.dispose(); }
