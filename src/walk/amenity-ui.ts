/** DOM for the v17 生活互動: the computer's static screen and the 生活圖鑑 page of the menu.
 * Both reuse existing styles (`encounter-card`, `album`); nothing here is drawn in the 3D scene. */
import type { Amenities, AmenityScreenView } from './amenities';

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
/** 生活圖鑑: every known entry by kind; the ones not done yet stay greyed (`.album .achv li` without `.got`). */
export function lifePanelHtml(amenities: Pick<Amenities, 'catalog'>) {
  const groups = amenities.catalog(), done = groups.reduce((n, g) => n + g.entries.filter(e => e.at !== undefined).length, 0), total = groups.reduce((n, g) => n + g.entries.length, 0);
  return `<div class="album life-album"><p class="album-note">第一次坐下、借書、用電腦、點餐，或在步道上觀察、讀解說牌，都會記在這裡。室內與店家內容為示意。已完成 ${done}／${total}。</p>${groups.map(g =>
    `<h3>${esc(g.title)} <b>${g.entries.filter(e => e.at !== undefined).length}／${g.entries.length}</b></h3><ol class="achv">${g.entries.length ? g.entries.map(e =>
      `<li class="${e.at !== undefined ? 'got' : ''}"><strong>${esc(e.title)}</strong><small>${e.at !== undefined ? `${esc(new Date(e.at).toLocaleDateString('zh-TW'))} 第一次完成` : '還沒試過'}</small></li>`).join('') : '<li><small>這一類還沒有可以互動的地方。</small></li>'}</ol>`).join('')}</div>`;
}
/** The small static screen shown while using a computer. Returns the setter the Amenities port calls. */
export function createAmenityScreen(host: HTMLElement) {
  const card = document.createElement('div');
  card.className = 'encounter-card amenity-screen'; card.hidden = true;
  card.setAttribute('role', 'status'); card.setAttribute('aria-live', 'polite'); host.append(card);
  return (view: AmenityScreenView | undefined) => {
    card.hidden = !view; if (!view) { card.replaceChildren(); return; }
    // Every source of a sign is listed, each as its own link (opened in a new tab; only http(s) addresses).
    const links = (view.links ?? []).filter(l => /^https?:\/\//.test(l.url)).map(l => `<a data-content-link href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" style="display:block;pointer-events:auto;color:inherit;text-decoration:underline;margin:2px 0">${esc(l.label)}</a>`).join('');
    card.innerHTML = `<strong>${esc(view.title)}${view.sourced ? '' : '（示意）'}</strong><p><b>${esc(view.page)}</b>${view.count > 1 ? `　${view.index + 1}／${view.count}` : ''}</p>${view.lines.map(l => `<p>${esc(l)}</p>`).join('')}${links ? `<p><small>資料來源</small></p>${links}` : ''}<p><small>${view.seated ? '移動或選「站起來」就會離開。' : '走開就會關閉。'}</small></p>`;
  };
}
