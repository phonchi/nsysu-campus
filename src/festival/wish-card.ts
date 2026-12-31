/** v22.1 許願卡: the wooden plaque that comes down on its cord, turns over and shows a picture and the wish; the page to
 * write one's own; the wishes of the room; and the small slip that says a friend has made one. Text from players is only
 * ever set with `textContent`. */
import './wish-card.css';
import { cleanWish, WISH_LENGTH } from './state';
import { firstPicture, LOOKS, picture, type Look } from './wish-looks';

export interface WishView { by?: string; who: string; mine: boolean; written: boolean; text: string; index: number; look: Look }
export interface WishPorts {
  host: HTMLElement; calm(): boolean; cue(id: string): void;
  draw(): void; hang(text: string, picture: number): void; remove(): void;
  /** Own wishes hanging on the board, newest first. */
  list(): WishView[];
  /** In a room friends can read it; alone it stays in this browser. */
  shared(): boolean;
  /** The dress of the page now, and the year on the seal of 跨年. */
  look(): Look; year(): number;
}
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const button = (act: string, text: string, cls = '') => { const b = make('button', `walk-button ${cls}`.trim(), text); b.type = 'button'; b.dataset.wish = act; return b; };
/** What the card hangs from: a bow of ribbon at 聖誕, a knot with tassels at 跨年. */
const BOWS: Record<Look, string> = {
  xmas: '<path d="M60 30L30 62L44 60L50 70L68 34ZM60 30L90 62L76 60L70 70L52 34Z" fill="#1f6b4c"/><path d="M58 28Q30-4 10 12Q0 30 16 42Q36 46 58 32ZM62 28Q90-4 110 12Q120 30 104 42Q84 46 62 32Z" fill="#d8322a"/><path d="M56 29Q34 14 20 22Q18 32 28 35ZM64 29Q86 14 100 22Q102 32 92 35Z" fill="#a3201b"/><rect x="49" y="19" width="22" height="21" rx="7" fill="#ef5a48"/>',
  newyear: '<path d="M46 40V70M54 42V78M60 42V74M66 42V78M74 40V70" stroke="#c8322a" stroke-width="4" stroke-linecap="round"/><path d="M60 2L82 24L60 46L38 24Z" fill="none" stroke="#e9b949" stroke-width="6" stroke-linejoin="round"/><path d="M38 24Q16 2 12 20Q12 38 38 24ZM82 24Q104 2 108 20Q108 38 82 24Z" fill="none" stroke="#e9b949" stroke-width="6"/><circle cx="60" cy="24" r="9" fill="#c8322a"/>',
};
const ENTRANCE_MS = 5200;

export class WishCard {
  private readonly root = make('div', 'wish-card'); private readonly slip = make('button', 'wish-slip');
  private page?: 'card' | 'write' | 'all'; private view?: WishView; private friend?: WishView;
  private timer = 0; private slipTimer = 0; private shown = ''; private art = 0; private draft = ''; private from?: HTMLElement;
  constructor(private readonly p: WishPorts) {
    this.root.hidden = this.slip.hidden = true; this.slip.type = 'button';
    this.root.setAttribute('role', 'dialog'); this.root.setAttribute('aria-modal', 'true'); this.root.setAttribute('aria-label', '許願卡');
    p.host.append(this.root, this.slip);
    this.root.addEventListener('click', e => this.click(e.target as HTMLElement));
    this.root.addEventListener('submit', e => { e.preventDefault(); this.hang(); });
    this.slip.addEventListener('click', () => { const v = this.friend; this.hideSlip(); if (v) this.show(v); });
  }
  get open() { return !!this.page; }

  /** The whole card. The first part takes about five seconds; a press on it shows everything at once. */
  show(view: WishView) {
    this.view = view; const look = LOOKS[view.look], pic = picture(view.index), stage = make('div', 'wish-stage'), plaque = make('div', 'wish-plaque'), back = make('div', 'wish-back'), front = make('div', 'wish-front'), art = make('div', 'wish-art'), words = make('div', 'wish-words'), text = make('p', 'wish-text');
    art.innerHTML = pic.draw(); art.setAttribute('role', 'img'); art.setAttribute('aria-label', pic.name);
    // One span for each character: they appear one after the other, as if written. Screen readers get the sentence.
    const chars = [...view.text]; text.setAttribute('aria-label', view.text); text.classList.toggle('is-long', chars.length > 26);
    chars.forEach((c, i) => { const s = make('span', '', c); s.setAttribute('aria-hidden', 'true'); s.style.setProperty('--i', String(Math.round(i * 22 / Math.max(22, chars.length) * 10) / 10)); text.append(s); });
    const who = make('p', 'wish-who', view.written ? `${view.who}　敬上` : `${view.who}${look.drawn}`), seal = make('span', 'wish-seal', look.seal(this.p.year())); seal.setAttribute('aria-hidden', 'true');
    words.append(text, who, seal); front.append(art, words); back.append(make('b', '', look.back), make('small', '', '國立中山大學・校園漫步')); back.setAttribute('aria-hidden', 'true');
    const bow = make('i', 'wish-bow'); bow.setAttribute('aria-hidden', 'true'); bow.innerHTML = `<svg viewBox="0 0 120 82">${BOWS[view.look]}</svg>`;
    plaque.append(back, front, bow); stage.append(make('i', 'wish-cord'), plaque);
    const row = make('div', 'wish-actions');
    if (view.written && view.mine) row.append(button('all', '看大家的願望'), button('write', '改寫'), button('remove', '收回'), button('close', '收起', 'primary'));
    else row.append(button('draw', look.again), button('write', `寫下${LOOKS[this.p.look()].title}`), button('all', '看大家的願望'), button('close', '收起', 'primary'));
    this.turn('card', view.look, stage, row);
    clearTimeout(this.timer); this.root.classList.toggle('is-coming', !this.p.calm()); this.root.classList.toggle('is-calm', this.p.calm());
    this.timer = window.setTimeout(() => this.settle(), ENTRANCE_MS); this.p.cue('page');
  }
  private settle() { clearTimeout(this.timer); this.root.classList.remove('is-coming'); }
  write() {
    const own = this.p.list().find(w => w.mine), now = this.p.look(), look = LOOKS[now]; if (own && !this.draft) this.draft = own.text; this.art = firstPicture(now, own?.index);
    const form = make('form', 'wish-sheet'), label = make('label', '', look.title), input = make('input'), left = make('span', 'wish-left'), warn = make('p', 'wish-warn'), pics = make('div', 'wish-pics'), row = make('div', 'wish-actions');
    input.type = 'text'; input.maxLength = WISH_LENGTH * 2; input.autocomplete = 'off'; input.enterKeyHint = 'done'; input.placeholder = look.example; input.value = this.draft; label.append(input);
    const count = () => { const n = [...input.value.trim()].length; left.textContent = `${n}／${WISH_LENGTH} 字`; left.classList.toggle('is-over', n > WISH_LENGTH); };
    input.addEventListener('input', () => { this.draft = input.value; warn.textContent = ''; count(); }); count(); warn.setAttribute('role', 'alert');
    pics.setAttribute('role', 'group'); pics.setAttribute('aria-label', '插圖');
    look.own.forEach(i => { const a = picture(i), b = make('button'); b.type = 'button'; b.dataset.wish = `art:${i}`; b.setAttribute('aria-pressed', String(i === this.art)); b.setAttribute('aria-label', a.name); b.title = a.name; b.innerHTML = a.draw(); pics.append(b); });
    const hang = button('hang', own ? '換上這張' : '掛上許願板', 'primary'); hang.type = 'submit'; hang.removeAttribute('data-wish'); row.append(hang, ...(own ? [button('remove', '收回')] : []), button('close', '收起'));
    form.append(make('h2', '', `寫下${look.title}`), label, left, warn, pics, make('p', 'wish-note', this.p.shared() ? '同房的朋友都看得到，請不要填電話、帳號等個人資料。每人掛一張，可以改寫或收回（關掉這個分頁後就不能再收回）；所有人離開房間約 10 分鐘後刪除。' : '只存在這台裝置，別人看不到。進入同行房間後再掛一次，朋友才看得到。'), row);
    this.turn('write', now, form); if (!matchMedia('(pointer:coarse)').matches) input.focus();
  }
  private hang() {
    const raw = this.draft.trim(), warn = this.root.querySelector<HTMLElement>('.wish-warn')!, text = cleanWish(raw);
    const why = !raw ? '先寫一句話再掛上。' : [...raw].length > WISH_LENGTH ? `最多 ${WISH_LENGTH} 個字。` : !text ? '這句話不能掛上：請拿掉網址、電話、帳號或不適當的字。' : '';
    warn.textContent = why; if (why) { this.root.querySelector('input')?.focus(); return; }
    this.p.hang(text, this.art);
  }
  /** The board refused the wish or cannot be reached: say so where the player is looking. */
  warn(text: string) { const e = this.root.querySelector<HTMLElement>('.wish-warn'); if (this.page === 'write' && e) e.textContent = text; return this.page === 'write'; }
  all() {
    const sheet = make('div', 'wish-sheet is-all'), list = make('div', 'wish-list'), wishes = this.p.list(), row = make('div', 'wish-actions'), now = this.p.look(), look = LOOKS[now];
    this.shown = JSON.stringify(wishes);
    wishes.forEach((w, i) => { const b = make('button', 'wish-item'), art = make('span', 'wish-thumb'), t = make('span', '', w.text), who = make('small', '', w.mine && w.who !== '我' ? `${w.who}（我）` : w.who); b.type = 'button'; b.dataset.wish = `open:${i}`; art.innerHTML = picture(w.index).draw(); b.append(art, t, who); list.append(b); });
    row.append(button('write', wishes.some(w => w.mine) ? '改寫我的願望' : `寫下${look.title}`, 'primary'), button('draw', look.drawAction), button('close', '收起'));
    sheet.append(make('h2', '', '許願板'), wishes.length ? list : make('p', 'wish-note', '還沒有人掛上自己的願望。'), row); this.turn('all', now, sheet);
  }
  /** The wishes changed while a page is open. A card being read, or a text being written, is left as it is. */
  refresh() {
    const wishes = this.p.list(), gone = (v?: WishView) => !!v?.written && !wishes.some(w => w.by === v.by && w.text === v.text);
    if (gone(this.friend)) this.hideSlip();
    if (this.page === 'card' && gone(this.view)) this.close(); // taken down by its writer: nobody reads on
    if (this.page === 'all' && this.shown !== JSON.stringify(wishes)) this.all();
  }
  /** After a friend's wish: a slip at the side for a while. */
  announce(view: WishView) {
    if (this.open) return; this.friend = view; this.slip.dataset.look = view.look; this.slip.replaceChildren(make('strong', '', view.written ? `${view.who}掛上了願望` : `${view.who}${LOOKS[view.look].slip}`), make('span', '', view.text)); this.slip.hidden = false;
    clearTimeout(this.slipTimer); this.slipTimer = window.setTimeout(() => this.hideSlip(), 9000);
  }
  hideSlip() { clearTimeout(this.slipTimer); this.slip.hidden = true; this.friend = undefined; }
  private turn(page: 'card' | 'write' | 'all', look: Look, ...content: HTMLElement[]) {
    if (!this.page) { this.from = document.activeElement as HTMLElement; if (document.pointerLockElement) document.exitPointerLock(); }
    this.settle(); this.hideSlip(); this.page = page; this.root.dataset.page = page; this.root.dataset.look = look; this.root.replaceChildren(...content); this.root.hidden = false; this.root.scrollTop = 0;
    if (page !== 'write') this.root.querySelector<HTMLElement>('.primary')?.focus({ preventScroll: true });
  }
  close() { if (!this.page) return; this.settle(); this.page = this.view = undefined; this.draft = ''; this.root.hidden = true; this.root.replaceChildren(); if (this.from?.isConnected && this.from !== document.body) this.from.focus({ preventScroll: true }); }
  key(k: string) { if (k === 'escape') this.close(); }
  private click(t: HTMLElement) {
    if (t === this.root) { if (this.page === 'card' && this.root.classList.contains('is-coming')) this.settle(); else if (this.page !== 'write') this.close(); return; }
    const [act, n = ''] = t.closest<HTMLElement>('[data-wish]')?.dataset.wish?.split(':') ?? [];
    if (!act) { if (t.closest('.wish-stage')) this.settle(); return; }
    if (act === 'close') this.close(); if (act === 'draw') this.p.draw(); if (act === 'write') this.write(); if (act === 'all') this.all(); if (act === 'remove') this.p.remove();
    if (act === 'open') { const w = (JSON.parse(this.shown) as WishView[])[+n]; if (w) this.show(w); }
    if (act === 'art') { this.art = +n; this.root.querySelectorAll('.wish-pics button').forEach(b => b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.wish === act + ':' + n))); }
  }
  qa() { return { page: this.page, coming: this.root.classList.contains('is-coming'), slip: this.slip.hidden ? null : this.slip.textContent, text: this.view?.text, look: this.page && this.root.dataset.look }; }
  dispose() { this.settle(); this.hideSlip(); this.root.remove(); this.slip.remove(); }
}
