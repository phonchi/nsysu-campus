import { cleanNickname } from '../story/nickname';
import { LABEL_HUD_SELECTOR, placeLabel, type LabelBox } from '../walk-labels';
import './party.css';

export interface PartyMemberView {
  id: string;
  name: string;
  color: string;
  status: string;
  distance?: number;
}

interface PartyActions {
  leave(): void;
  copy(): Promise<boolean>;
}

/** Strip invisible controls before applying the existing eight-code-point limit. */
export function partyDisplayName(value: string, fallback = '同伴'): string {
  const visible = typeof value === 'string'
    ? value.replace(/[\p{Cc}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]/gu, '')
    : '';
  return cleanNickname(visible).trimEnd() || fallback;
}

export function partyErrorMessage(code?: string): string {
  switch (code) {
    case 'full': return '房間已滿 4 人，你可以留在原地繼續單人導覽，等同學離房後再加入。';
    case 'expired': return '邀請連結已過期，可以先單人導覽，再請同學傳新的邀請。';
    case 'invalid-invite': return '邀請連結不完整，可以先單人導覽，再請同學傳一次。';
    case 'invite': return '邀請連結無效或已過期，可以先單人導覽，再請同學傳新的邀請。';
    case 'clock': return '請建立房間的同學檢查裝置時間，開啟自動校時後再傳一次邀請。你可以先繼續單人導覽。';
    case 'version': return '同行版本不同，請先繼續單人導覽，下次開啟後再加入。';
    case 'rate': return '同行訊息傳送太頻繁，可以先單人導覽，稍後再加入。';
    case 'quota': return '今天的同行免費額度已用完，你可以留在原地繼續單人導覽。';
    case 'size':
    case 'protocol': return '同行資料格式不符，可以先單人導覽，或重新加入房間。';
    case 'timeout':
    case 'disconnected': return '同行中繼暫時連不上，可能是網路中斷或今日免費額度已滿。你可以留在原地繼續單人導覽。';
    case 'relay':
    case 'unavailable': return '同行服務暫時無法連線，可以繼續單人導覽。';
    default: return '暫時無法連上同行房間，可以繼續單人導覽。';
  }
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = '') {
  const el = document.createElement(tag);
  el.className = cls;
  if (text) el.textContent = text;
  return el;
}

function setText(el: HTMLElement, text: string) {
  if (el.textContent !== text) el.textContent = text;
}

function button(label: string) {
  const el = node('button', 'walk-button', label);
  el.type = 'button';
  return el;
}

interface MemberRow {
  row: HTMLLIElement;
  name: HTMLElement;
  details: HTMLElement;
  detailText: string;
  toggle: HTMLButtonElement;
  plate: HTMLElement;
  color: string;
  size?: { width: number; height: number };
  box?: LabelBox;
}

export class PartyUI {
  private readonly host: HTMLElement;
  private readonly panel = node('section', 'walk-party-room');
  private readonly status = node('p', 'walk-party-phase');
  private readonly code = node('strong', 'walk-party-code');
  private readonly self = node('li', 'walk-party-self');
  private readonly list = node('ul', 'walk-party-members');
  private readonly copy = button('複製邀請連結');
  private readonly nameplates = node('input', '');
  private readonly message = node('span', 'walk-party-feedback');
  private readonly rows = new Map<string, MemberRow>();
  private readonly hiddenPeers = new Set<string>();
  private readonly blockers: LabelBox[] = [];
  private lastLayout = -Infinity;
  private copying = false;
  private observer: ResizeObserver;

  constructor(host: HTMLElement, actions: PartyActions) {
    this.host = host;
    const mount = host.querySelector<HTMLElement>('.walk-party-panel');
    if (!mount) throw new Error('Missing walk-party-panel');
    this.observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.member;
        const row = id && this.rows.get(id);
        const size = entry.borderBoxSize?.[0];
        if (row && size?.inlineSize && size.blockSize) row.size = { width: size.inlineSize, height: size.blockSize };
      }
    });
    const heading = node('h3', 'walk-party-heading', '同行房間');
    const codeLabel = node('span', 'walk-party-code-label', '核對碼 ');
    codeLabel.append(this.code);
    const title = node('div', 'walk-party-title');
    title.append(heading, codeLabel);
    this.status.setAttribute('role', 'status');
    this.list.setAttribute('aria-label', '同行成員');
    this.list.append(this.self);
    const controls = node('div', 'walk-party-controls');
    const leave = button('離開房間');
    leave.addEventListener('click', () => actions.leave());
    this.message.setAttribute('role', 'status');
    this.copy.addEventListener('click', async () => {
      if (this.copying) return;
      this.copying = true;
      let copied = false;
      try { copied = await actions.copy(); } catch { /* permission denied */ }
      this.copying = false;
      this.message.textContent = copied ? '已複製連結' : '無法複製連結，請允許瀏覽器使用剪貼簿後再試一次。';
    });
    controls.append(this.copy, leave, this.message);
    this.nameplates.type = 'checkbox';
    this.nameplates.checked = true;
    const show = node('label', 'walk-party-show-names');
    show.append(this.nameplates, document.createTextNode('顯示名牌'));
    this.nameplates.addEventListener('change', () => {
      if (!this.nameplates.checked) for (const peer of this.rows.values()) this.hidePlate(peer);
    });
    this.panel.setAttribute('aria-label', '同行房間');
    const inviteHint = node('p', 'walk-party-invite-hint', '把邀請連結傳給同學，對方點開並確認後就能加入。用六碼核對是否在同一間房，所有人離房後本次同行就結束。');
    this.panel.append(title, this.status, this.list, show, controls, inviteHint);
    mount.append(this.panel);
  }

  update(phase: string, selfName: string, code: string, members: readonly PartyMemberView[]): void {
    const joined = phase === 'joined';
    setText(this.status, joined ? `${members.length + 1} / 4 人` :
      phase === 'connecting' ? '正在加入房間…' : phase === 'reconnecting' ? '正在重新連線…' : '已離開房間');
    this.copy.disabled = !joined;
    setText(this.code, /^\d{6}$/.test(code) ? code : '—');
    setText(this.self, `${partyDisplayName(selfName)}（你）`);
    for (const [id, peer] of this.rows) {
      if (members.some(member => member.id === id)) continue;
      this.observer.unobserve(peer.plate);
      peer.row.remove();
      peer.plate.remove();
      this.rows.delete(id);
    }
    for (const member of members) {
      const peer = this.rows.get(member.id) ?? this.addMember(member.id);
      const name = partyDisplayName(member.name);
      const color = /^#[0-9a-f]{6}$/i.test(member.color) ? member.color : '#2c7f91';
      if (peer.color !== color) {
        peer.color = color;
        peer.row.style.setProperty('--mate-color', color);
        peer.plate.style.setProperty('--mate-color', color);
      }
      setText(peer.name, name);
      setText(peer.plate, name);
      const hidden = this.isHidden(member.id);
      const distance = member.distance;
      const metres = typeof distance === 'number' && Number.isFinite(distance) && distance >= 0 ? `${Math.round(distance)} 公尺` : '';
      peer.detailText = [member.status, metres].filter(Boolean).join(' · ');
      setText(peer.details, hidden ? '已在此裝置隱藏' : peer.detailText);
      const label = (hidden ? '顯示' : '隱藏') + name;
      if (peer.toggle.getAttribute('aria-label') !== label) peer.toggle.setAttribute('aria-label', label);
      if (!joined || hidden) this.hidePlate(peer);
    }
  }

  private addMember(id: string): MemberRow {
    const row = node('li', 'walk-party-member');
    const info = node('div', 'walk-party-person');
    const name = node('strong', 'walk-party-name');
    const details = node('span', 'walk-party-details');
    info.append(name, details);
    const toggle = button(this.isHidden(id) ? '顯示隊友' : '隱藏隊友');
    row.append(info, toggle);
    const plate = node('span', 'walk-party-nameplate');
    plate.dataset.member = id;
    plate.setAttribute('aria-hidden', 'true');
    plate.hidden = true;
    const peer: MemberRow = { row, name, details, detailText: '', toggle, plate, color: '' };
    toggle.addEventListener('click', () => {
      if (this.isHidden(id)) this.hiddenPeers.delete(id);
      else this.hiddenPeers.add(id);
      const hidden = this.isHidden(id);
      setText(toggle, hidden ? '顯示隊友' : '隱藏隊友');
      toggle.setAttribute('aria-label', (hidden ? '顯示' : '隱藏') + name.textContent);
      setText(details, hidden ? '已在此裝置隱藏' : peer.detailText);
      if (hidden) this.hidePlate(peer);
    });
    this.rows.set(id, peer);
    this.list.append(row);
    this.host.append(plate);
    this.observer.observe(plate);
    return peer;
  }

  isHidden(id: string): boolean { return this.hiddenPeers.has(id); }

  private hidePlate(peer: MemberRow) {
    if (!peer.plate.hidden) peer.plate.hidden = true;
    peer.box = undefined;
  }

  /** x and y are the head anchor in CSS viewport pixels. */
  project(id: string, x: number, y: number, visible: boolean): void {
    const peer = this.rows.get(id);
    if (!peer) return;
    if (!visible || !this.nameplates.checked || this.isHidden(id) ||
        !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > innerWidth || y < 0 || y > innerHeight) {
      this.hidePlate(peer);
      return;
    }
    const now = performance.now();
    if (now - this.lastLayout > 500) {
      this.lastLayout = now;
      this.blockers.length = 0;
      const selector = LABEL_HUD_SELECTOR + ',.walk-hudbar,.q-objective,.walk-joystick,.walk-status:not([hidden])';
      for (const element of this.host.querySelectorAll<HTMLElement>(selector)) {
        if (!element.offsetParent) continue;
        const r = element.getBoundingClientRect();
        if (r.width && r.height) this.blockers.push({ x0: r.left, x1: r.right, y0: r.top, y1: r.bottom });
      }
    }
    const width = peer.size?.width ?? 30 + 14 * [...(peer.name.textContent ?? '')].length;
    const height = peer.size?.height ?? 28;
    const left = Math.round(Math.max(4, Math.min(x - width / 2, innerWidth - width - 4)));
    const boxes = this.blockers.slice();
    for (const earlier of this.rows.values()) {
      if (earlier === peer) break;
      if (earlier.box) boxes.push(earlier.box);
    }
    const top = placeLabel(left, Math.max(4, Math.round(y - height)), width, height, boxes, boxes.length, innerHeight);
    if (top === undefined || top + height > innerHeight - 4) {
      this.hidePlate(peer);
      return;
    }
    const transform = `translate(${left}px,${top}px)`;
    if (peer.plate.style.transform !== transform) peer.plate.style.transform = transform;
    if (peer.plate.hidden) peer.plate.hidden = false;
    peer.box = { x0: left, y0: top, x1: left + width, y1: top + height };
  }

  dispose(): void {
    this.observer.disconnect();
    for (const peer of this.rows.values()) peer.plate.remove();
    this.rows.clear();
    this.hiddenPeers.clear();
    this.panel.remove();
  }
}
