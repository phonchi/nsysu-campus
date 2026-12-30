import * as T from 'three';
import type { WalkWorld, WorldFloor } from '../walk-world';
import { drawMateMarker, type MapMarker } from './minimap';

export const safe = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** The walkthrough's DOM shell. Selectors here are relied on by tools/*_qa.py — rename with care. */
export function hudTemplate(asset: (p: string) => string, base: string) {
  return `<div class="walk-canvas"></div>
<div class="walk-topbar"><a class="walk-brand" href="${base}"><img src="${asset('assets/nsysu-logo.svg')}" alt="中山大學"><span><strong>山海之間</strong><small>WALK THROUGH SUN YAT-SEN</small></span></a>
<div class="walk-search"><input type="search" placeholder="找房號、廁所或大樓，例如 SC2001" aria-label="搜尋可步行房間" autocomplete="off"><div class="walk-results" hidden></div></div>
<div class="walk-toolbar"><button class="walk-button is-active" data-action="walk">步行</button><button class="walk-button" data-action="overview">鳥瞰 M</button><button class="walk-button" data-action="camera">視角 V・跟隨</button><button class="walk-button" data-action="lock" aria-pressed="false" title="固定視角角度與距離">視角 L</button><button class="walk-button" data-action="sky" aria-label="切換時段">白天 N</button><button class="walk-button" data-action="sound" aria-pressed="false" title="背景音樂、環境音與音效">音樂 關</button><button class="walk-button" data-action="exit">校園地圖 ↗</button></div></div>
<div class="walk-hudbar" aria-label="快捷"><button type="button" class="walk-icon" data-action="gesture" aria-label="手勢（T）" title="手勢 T"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 13V6a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v7-3a1.5 1.5 0 0 1 3 0v5a7 7 0 0 1-7 7h-1a6 6 0 0 1-5-3l-3-5a1.5 1.5 0 0 1 2.5-1.5L8 15"/></svg></button><button type="button" class="walk-icon" data-action="festival" aria-label="節慶（F）" title="節慶 F" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 13V21M12 3v4M12 13l-4-3M12 13l4-3M5 5l2.5 2.5M19 5l-2.5 2.5M3 12h3.5M17.5 12H21"/></svg></button><button class="walk-icon" data-action="journal" aria-label="校園手帳（J）" title="校園手帳 J"><svg viewBox="0 0 24 24"><path d="M4 4h13a3 3 0 0 1 3 3v13H7a3 3 0 0 1-3-3zM8 4v16M11 9h6M11 13h6"/></svg></button><button class="walk-icon" data-action="menu" aria-label="選單（Esc）" title="選單 Esc"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button><button class="walk-icon" data-action="sound" aria-label="音樂與音效" title="音樂與音效"><svg viewBox="0 0 24 24"><path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/></svg></button><button class="walk-icon" data-action="photo" aria-label="拍照模式（P）" title="拍照 P"><svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg></button><button class="walk-icon" data-action="help" aria-label="操作說明（H）" title="操作說明 H"><span aria-hidden="true">?</span></button></div>
<div class="walk-menu" role="dialog" aria-label="選單" hidden><div class="walk-menu-panel"><header><strong>山海之間</strong><small>Esc 關閉</small><button class="walk-icon" data-action="menu-close" aria-label="關閉選單"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header>
<nav class="walk-menu-tabs" role="tablist"><button role="tab" data-tab="play" aria-selected="true">導覽</button><button role="tab" data-tab="map" aria-selected="false">地圖</button><button role="tab" data-tab="album" aria-selected="false">集章冊</button><button role="tab" data-tab="life" aria-selected="false">生活圖鑑</button><button role="tab" data-tab="festival" aria-selected="false">節慶</button><button role="tab" data-tab="help" aria-selected="false">操作說明</button></nav>
<section data-pane="play"><div class="walk-menu-search"></div><div class="walk-menu-tools"></div><div class="walk-menu-more"><button class="walk-button" data-action="journal">校園手帳 J</button><button class="walk-button" data-action="reset">回到起點</button><button class="walk-button" data-action="clear-all">清除全部進度</button><button class="walk-button" data-action="character">換角色／暱稱</button><button class="walk-button" data-action="restart-tour">重新開始導覽</button></div></section>
<section data-pane="map" hidden><div class="walk-map-toolbar"><div class="walk-map-legend" role="group" aria-label="地圖圖例"><button type="button" data-map-kind="quest" aria-pressed="true"><i style="background:#e9b949">任</i>任務</button><button type="button" data-map-kind="stamp" aria-pressed="true"><i style="background:#c75f4a">章</i>未集章戳</button><button type="button" data-map-kind="bike" aria-pressed="true"><i style="background:#2c7f91">車</i>租車點</button><button type="button" data-map-kind="bus" aria-pressed="true"><i style="background:#4d9a44">公</i>公車站</button><button type="button" data-map-kind="restroom" aria-pressed="true"><i style="background:#2a2c4a">廁</i>廁所</button></div><span class="walk-map-place" data-map-place>你在：校園</span><div class="walk-map-tools"><button type="button" data-map-zoom="1.4" aria-label="放大地圖">＋</button><button type="button" data-map-zoom="0.714285714" aria-label="縮小地圖">−</button><button type="button" data-map-center>回到我的位置</button></div></div><canvas class="walk-map-canvas" aria-label="校園全圖，北朝上；拖曳移動、滾輪或雙指縮放，點選標記或建築可查看並前往"></canvas><div class="walk-map-pick" aria-live="polite"><span>點地圖上的標記查看地點。</span><button type="button" class="walk-button secondary" data-map-info hidden>資訊</button><button type="button" class="walk-button secondary" data-map-go hidden>帶我去</button></div></section>
<section data-pane="album" hidden></section>
<section data-pane="life" hidden></section>
<section data-pane="festival" hidden></section>
<section data-pane="help" hidden>
<h3>移動與視角</h3><dl class="walk-keys"><dt>WASD／方向鍵</dt><dd>移動；Shift 奔跑、Space 跳躍（騎車時不能跳）。自動前往時按任一方向鍵即可中斷。</dd><dt>滑鼠</dt><dd>拖曳畫面轉頭，滾輪拉遠拉近；第一人稱時點一下畫面可鎖定滑鼠，Esc 解除。</dd><dt>V</dt><dd>輪流切換跟隨 → 自由 → 第一人稱，設定會記住。跟隨視角只在向前移動或帶路時轉向；自由視角只由拖曳轉動，帶路也不自轉。拖曳後 1.5 秒暫停自動轉向。</dd><dt>M</dt><dd>切換鳥瞰：可選大樓並逐層查看，再按一次回到步行。</dd><dt>L</dt><dd>鎖定視角的角度與距離，再按一次解除；對話中改為開關對話紀錄。</dd><dt>N</dt><dd>切換時段：白天→西子灣夕陽→夜晚。有些人物只在特定時段出現。</dd></dl>
<h3>互動與對話</h3><dl class="walk-keys"><dt>E</dt><dd>靠近人物或物件時交談、開門、呼叫電梯；開門後走入車廂，按 1–9 或點面板選層。搭乘中可加選樓層，開門後走出車廂；對話中按 E 看下一句，Space、Enter 也可以。</dd><dt>生活互動</dt><dd>靠近長椅、椅子、書架、電腦或餐飲點，按 E 可以坐下、借書、用電腦或點餐；坐著時一移動就會站起來。第一次做的事會記在選單的「生活圖鑑」。餐飲店門口可以選「進入」走進店內點餐、坐下，在店內選「離開」回到門口。內容皆為示意。</dd><dt>T</dt><dd>開啟手勢選單：揮手、鞠躬、比讚、拍手。移動會中斷手勢；拍照時也可使用。附近的人會回應，坐著或交談中的人只點頭。選單的「坐下」「躺下」（5、6）可以隨地坐在地上或躺下，會一直維持到移動、跳或再選一次；躺下需要一小塊平坦的空地，第一人稱躺下會看向天空。</dd><dt>R</dt><dd>多個互動項目會自動列出；按 1–4 或點選直接執行，R 移動清單高亮、E 執行高亮項。</dd><dt>1–4</dt><dd>直接執行互動清單標號項目，也可點選；超過四項可捲動查看。對話開著時數字鍵只選對話選項，方向鍵或 W／S 移動對話選項，E 確認。</dd><dt>Tab</dt><dd>對話快轉到下一個選項或結尾（選項不會被跳過）。有官網連結時，Tab 移動焦點、Enter 開啟連結；快轉請點對話框的按鈕。</dd></dl>
<h3>任務與手帳</h3><dl class="walk-keys"><dt>J</dt><dd>打開校園手帳：查看可接與進行中的任務、事件經過與認識的人物；可追蹤任務或「帶我去找」。</dd><dt>地圖 K</dt><dd>按 K 或點右下角小地圖，開啟 Esc 選單的全螢幕「地圖」分頁；K 或 Esc 關閉。拖曳移動、滾輪或雙指縮放，也可用 ＋／− 與「回到我的位置」。點建築、任務、章戳、租車點、公車站或廁所後可「帶我去」。</dd><dt>Q</dt><dd>切換主線與進行中的支線，也可以點目標卡上的「主線｜支線」。專注支線時主線會暫停，切回後接續。</dd><dt>G</dt><dd>自動走到目前焦點的目標；對話後會接著走下一步。走動、到拍照步驟或再按一次 G 就停止。帶路走樓梯，不搭電梯。</dd><dt>接支線</dt><dd>走到 NPC 身旁，出現提示後按 E 就能接下任務；部分支線要先完成對應的導覽章節才會開放。</dd><dt>人物不在</dt><dd>NPC 這個時段不在時，提示會寫他去了哪裡；可在手帳直接切換到他出現的時段。</dd></dl>
<h3>腳踏車與拍照</h3><dl class="walk-keys"><dt>B</dt><dd>上下腳踏車。要先走到校門旁的租車點按 E 租車；只能在戶外騎，進建築會自動停在門口。</dd><dt>P</dt><dd>拍照模式：WASD 移動鏡頭、拖曳轉向、滾輪縮放，Space 或 Enter 拍照並下載，P 或 Esc 離開；按 T 或「手勢」選姿勢再拍。</dd><dt>拍照任務</dt><dd>鏡頭在任務指定地點附近（約 4 公尺內）、處於指定時段時拍下一張照片，那一步就算完成。</dd></dl>
<h3>其他</h3><dl class="walk-keys"><dt>/</dt><dd>搜尋教室或大樓，選取後由人物帶路到門口。</dd><dt>Esc</dt><dd>開關選單；帶路、搜尋、偶遇或追逐進行中時，先按一次會停止它。</dd><dt>H／?</dt><dd>打開這份操作說明；右上角的「?」按鈕也可以（手機在選單的「操作說明」）。</dd><dt>F</dt><dd>開關節慶面板：聖誕節或跨年、帶路、倒數與煙火圖案。右上角的煙火圖示也可以。</dd><dt>X</dt><dd>跨年時放煙火、聖誕節時丟雪球；滑鼠鎖定時也能用。倒數到煙火結束會自動收起介面，按 Esc 恢復。</dd></dl>
<h3>海域、公車與運動</h3><p class="walk-menu-note">海域入口按 E 下水，方向鍵或搖桿游泳；注意體力，靠近出口按 E 上岸。越界、體力耗盡或海況關閉會由救生員召回。SUP／獨木舟先在海域中心租借，再到下水點啟航；沿航點前進，左右輸入微調，靠近返回點按 E 歸還。公車隨時可搭：在站牌按 E 叫車，約 3 秒進站後按 E 上車，在面板選目的地（任一站都能到，Esc 在本站下車）；行車過程以約 3 秒的示意畫面呈現，和電梯一樣不必全程乘坐。跑圈／泳池計時由起點按 E 開始，依 gate 順序通過；離開賽道、騎車、搭載或救援會讓本次成績作廢。體適能中心按 E 進入示意室內，靠近器材按 E 使用、再按 E 停止。衝浪課依光圈節奏按 E 踏穩浪板。今日浪高是遊戲設定，不是即時海象。</p><h3>校園活動</h3><p class="walk-menu-note">校園事件會在現場出現，經過收進手帳。邀請卡可接受或拒絕；接受後照目標卡完成，清單中的行動可點選或按 E。與大膽共處時收好點心、退到 4 公尺外讓路；按 Esc、點「先離開」或走遠都可中止，不扣收藏。對話、選單、手帳、拍照、小遊戲與偶遇期間活動暫停。</p><h3>手機操作</h3><p class="walk-menu-note">左下搖桿移動，推到外圈（85% 以上）會奔跑並亮起金色外環，收回內圈恢復走路。在畫面上拖曳轉頭。右側「跑」鈕可切換持續奔跑：顯示「開」時輕推搖桿也會跑，再按變成「關」；放開搖桿即停止移動。按鈕亮起表示奔跑輸入生效；騎車速度不受奔跑影響。「視角」鈕輪流切換跟隨、自由與第一人稱；拖曳後 1.5 秒暫停跟隨。其他按鈕：手勢、互動 E、騎車 B、跳、回到起點。搭電梯先按「互動」外呼，走入後點樓層面板；拍照中也能按「手勢」。，多個項目時直接點清單；「互動」鈕執行高亮項。右上圖示：校園手帳、選單、音樂、拍照、操作說明。</p><p class="walk-menu-note"><button type="button" class="walk-button secondary" data-action="tips-reset">重新顯示提示</button></p></section></div></div>
<div class="walk-location"><strong id="walk-place">中山・理工院區</strong><span class="walk-evidence">理工八棟・虛擬導覽｜部分通道與內裝示意</span></div>
<div class="walk-floor-label"><label><select aria-label="鳥瞰建築" data-building></select></label><label>逐層看 <select aria-label="鳥瞰樓層" data-floor><option value="all">全棟</option></select></label></div>
<canvas class="walk-minimap" width="280" height="220" role="button" tabindex="0" aria-label="開啟校園大地圖（K）" title="點開大地圖 K"></canvas>
<div class="walk-help"><span><kbd>WASD</kbd>移動</span><span><kbd>Shift</kbd>奔跑</span><span><kbd>Space</kbd>跳躍</span><span><kbd>E</kbd>互動</span><span><kbd>G</kbd>任務自動前往</span><span><kbd>Q</kbd>切換主線／支線</span><span><kbd>L</kbd>鎖定視角</span><span><kbd>V</kbd>切換視角</span><span><kbd>M</kbd>鳥瞰</span><span><kbd>K</kbd>大地圖（也可點小地圖）</span><span><kbd>N</kbd>時段</span><span><kbd>H</kbd>說明</span><span>拖曳轉頭・滾輪遠近</span></div>
<div class="walk-lock-badge" hidden>視角已鎖定・按 L 解除</div>
<div class="walk-status" role="status" aria-live="polite"></div>
<div class="walk-attrib">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>、<a href="https://docs.overturemaps.org/attribution/" target="_blank" rel="noopener">Overture Maps Foundation</a>（ODbL）・建築配置與內裝為示意</div>
<div class="walk-lift" role="dialog" aria-label="選擇樓層" hidden></div>
<button type="button" class="walk-button walk-photo-gesture" data-action="gesture">手勢 T</button>
<div class="walk-joystick" aria-label="移動搖桿"><div class="walk-stick"></div></div>
<div class="walk-actions"><button class="walk-button" data-action="gesture">手勢 T</button><button class="walk-button" data-action="camera" aria-label="視角・跟隨，按下切換視角">視角・跟隨</button><button class="walk-button" data-action="run" data-toggle="off" aria-pressed="false" aria-label="持續奔跑：已關閉，按下開啟">跑 <span data-run-toggle-state aria-hidden="true">關</span></button><button class="walk-button" data-action="door">互動 E</button><button class="walk-button" data-action="bike">騎車 B</button><button class="walk-button" data-action="jump">跳</button><button class="walk-button" data-action="reset">回到起點</button></div>
<div class="walk-welcome"><div class="eyebrow">A CAMPUS YOU CAN WALK INTO</div><h1>山海之間，<br>走進中山。</h1><p>沿長廊穿過中庭，走進下一間教室。<br>自由探索，或搜尋目的地讓人物帶你走。</p>
<div class="walk-chars" aria-label="選擇角色"><div class="walk-bodies" role="radiogroup" aria-label="主角"><button data-body="m" role="radio">男學生</button><button data-body="f" role="radio">女學生</button></div><div class="walk-palettes" role="radiogroup" aria-label="服裝配色"></div><label class="walk-nick">暱稱<input type="text" maxlength="8" placeholder="新生" aria-label="暱稱（對話中使用）" autocomplete="off"></label></div>
<div class="actions"><button class="walk-button primary" data-action="start">開始探索 →</button><button class="walk-button" data-action="overview">先看鳥瞰</button></div>
<small class="meta">理工八棟・樓層探索・室內外連續步行。<br>依公開圖資重建；部分入口、服務梯與內裝為示意。</small></div>
<div class="walk-loading">正在展開中山校園…</div>`;
}

/** Floor-plan minimap of the storey the player stands on (or the one inspected from above). */
export function drawFloorMinimap(ctx: CanvasRenderingContext2D, world: WalkWorld, floorRecord: WorldFloor, foot: T.Vector3, yaw: number, route: T.Vector3[], inverse: T.Matrix4, goal?: T.Vector3, markers: readonly MapMarker[] = []) {
  const floor = floorRecord.data, b = floor.bounds, w = b[2] - b[0], d = b[3] - b[1];
  const scale = Math.min(254 / Math.max(w, 1), 185 / Math.max(d, 1)), cx = (b[0] + b[2]) / 2, cz = (b[1] + b[3]) / 2;
  const path = (pts: [number, number][]) => { ctx.beginPath(); pts.forEach(([x, z], i) => i ? ctx.lineTo(x, z) : ctx.moveTo(x, z)); ctx.closePath(); };
  ctx.clearRect(0, 0, 280, 220); ctx.fillStyle = '#183a40'; ctx.fillRect(0, 0, 280, 220);
  ctx.save(); ctx.translate(140, 108); ctx.scale(scale, scale); ctx.translate(-cx, -cz);
  ctx.fillStyle = '#e4dcca'; path(floor.outline); ctx.fill();
  for (const h of floor.holes ?? []) { ctx.fillStyle = '#34575a'; path(h); ctx.fill(); }
  ctx.strokeStyle = '#596f6c'; ctx.lineWidth = .15;
  for (const room of floor.rooms) { ctx.fillStyle = room.code ? '#b9a18b' : '#a4b5a7'; path(room.polygon); ctx.fill(); ctx.stroke(); }
  if (route.length) {
    ctx.strokeStyle = '#e7c36b'; ctx.lineWidth = .4; ctx.beginPath();
    route.forEach((p, i) => { const l = p.clone().applyMatrix4(inverse); i ? ctx.lineTo(l.x, l.z) : ctx.moveTo(l.x, l.z); });
    ctx.stroke();
  }
  ctx.restore();
  for (const marker of markers) {
    if (marker.kind !== 'mate' || marker.buildingId !== floorRecord.buildingId || marker.floorId !== floor.id) continue;
    const point = new T.Vector3(marker.x, marker.y, marker.z).applyMatrix4(inverse);
    const x = 140 + (point.x - cx) * scale, y = 108 + (point.z - cz) * scale;
    if (x < 8 || x > 272 || y < 8 || y > 195) continue;
    drawMateMarker(ctx, marker, x, y);
  }
  const local = foot.clone().applyMatrix4(inverse), e = world.frames.get(floorRecord.buildingId)!.elements, rotation = Math.atan2(e[8], e[0]);
  ctx.save(); ctx.translate(140 + (local.x - cx) * scale, 108 + (local.z - cz) * scale);
  ctx.scale(scale, scale); ctx.rotate(-(yaw - rotation));
  ctx.fillStyle = '#eecc7d'; ctx.beginPath(); ctx.moveTo(0, -1.4); ctx.lineTo(-.8, 1); ctx.lineTo(.8, 1); ctx.closePath(); ctx.fill();
  ctx.restore();
  // The goal pin stays on the map even when the goal is off this floor plan: it then sits on the edge, pointing the way.
  if (goal) {
    const l = goal.clone().applyMatrix4(inverse), x = T.MathUtils.clamp(140 + (l.x - cx) * scale, 10, 270), y = T.MathUtils.clamp(108 + (l.z - cz) * scale, 12, 186);
    ctx.fillStyle = '#e9b949'; ctx.strokeStyle = '#2a2c4a'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  ctx.font = '12px sans-serif'; ctx.fillStyle = '#faf4de';
  ctx.fillText(`${floorRecord.buildingId} ${floor.label} · 樓層小地圖`, 12, 205);
}

/** Wall sign above a room door, created lazily when the player is near. */
export function makeDoorSign(label: string, singleLinePixels = 37) {
  const c = document.createElement('canvas'); c.width = 384; c.height = 112;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#264c50'; ctx.fillRect(0, 0, 384, 112); ctx.fillStyle = '#eedcad'; ctx.fillRect(0, 0, 7, 112);
  ctx.textAlign = 'center';
  // A named room reads on two lines: its code, then its name fitted to the plate.
  const [code, name] = label.split(/ (.*)/s);
  if (name) { ctx.font = 'bold 34px sans-serif'; ctx.fillText(code, 192, 46); let size = 28; do { ctx.font = `bold ${size}px sans-serif`; } while (ctx.measureText(name).width > 360 && --size > 14); ctx.fillText(name, 192, 90); }
  else { ctx.font = `bold ${singleLinePixels}px sans-serif`; ctx.fillText(label.length > 12 ? label.slice(0, 12) : label, 192, 70); }
  const texture = new T.CanvasTexture(c); texture.colorSpace = T.SRGBColorSpace;
  return new T.Mesh(new T.PlaneGeometry(1.35, .38), new T.MeshBasicMaterial({ map: texture, side: T.DoubleSide }));
}
