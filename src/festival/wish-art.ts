/** v22.1 許願卡: five pictures of the campus, drawn as flat colour prints on 360 × 400. Schematic, like the rest. */
const f = (n: number) => +n.toFixed(1);
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const svg = (body: string) => `<svg viewBox="0 0 360 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">${body}</svg>`;
const rect = (x: number, y: number, w: number, h: number, fill: string, more = '') => `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${fill}"${more}/>`;
const path = (d: string, fill: string, more = '') => `<path d="${d}" fill="${fill}"${more}/>`;
const line = (d: string, stroke: string, width: number, more = '') => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${more}/>`;
const dot = (x: number, y: number, r: number, fill: string, more = '') => `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${fill}"${more}/>`;
/** Someone seen from behind, standing (or sitting) with the feet at (x, y). */
const person = (x: number, y: number, s: number, coat: string, sit = false) => `<g transform="translate(${x} ${y}) scale(${s})">${sit ? '' : line('M-4-18V0M4-18V0', '#26324a', 6)}${path(sit ? 'M-11 0Q-12-26 0-27Q12-26 11 0Z' : 'M-10-14Q-11-42 0-43Q11-42 10-14Z', coat)}${dot(0, sit ? -34 : -50, 8.5, '#2a2230')}</g>`;

function sunset() {
  const bands = ['#f6b98a', '#f8c795', '#fad6a5', '#fbe2b6'].map((c, i) => rect(0, 60 + i * 44, 360, 50, c)).join('');
  const sea = range(9).map(i => rect(0, 236 + i * 19, 360, 20, ['#c9705a', '#b9644f', '#a85a57', '#94525d', '#7e4a61', '#684263', '#553c62', '#46375e', '#3a3258'][i])).join('');
  const glitter = range(11).map(i => rect(180 - 58 + i * 3.4 + (i % 2 ? 9 : -7), 242 + i * 12, 116 - i * 7, 4.5, '#ffe3a6', ` rx="2.2" opacity="${f(.95 - i * .06)}"`)).join('');
  const cloud = (x: number, y: number, w: number, c: string) => rect(x, y, w, 9, c, ' rx="4.5"') + rect(x + w * .2, y - 8, w * .5, 9, c, ' rx="4.5"');
  const gull = (x: number, y: number, s: number) => line(`M${x - 11 * s} ${y - 4 * s}Q${x - 5 * s} ${y - 7 * s} ${x} ${y}Q${x + 5 * s} ${y - 7 * s} ${x + 11 * s} ${y - 4 * s}`, '#5a3b52', 2.4 * s);
  return svg(rect(0, 0, 360, 70, '#ee9f7d') + bands + dot(180, 226, 78, '#fff0c4', ' opacity=".55"') + dot(180, 226, 56, '#f2603f') + cloud(34, 96, 110, '#fff1d8') + cloud(232, 134, 96, '#fff1d8') + cloud(18, 168, 60, '#fbd9b4')
    + path('M360 238V148Q338 150 322 168Q306 174 298 190Q280 198 270 214Q258 222 246 238Z', '#6d4a5c') + path('M360 238V182Q340 186 330 204Q314 212 304 238Z', '#553b56') + sea + glitter
    + rect(0, 229, 88, 9, '#4d3754') + path('M70 229L73 196H83L86 229Z', '#fff4e0') + rect(71.5, 208, 13, 7, '#c8402f') + rect(72, 189, 12, 8, '#c8402f') + dot(78, 186, 4, '#ffd46a')
    + gull(116, 128, 1.1) + gull(140, 144, .8) + gull(254, 100, .9)
    + path('M0 400V352Q90 338 190 346T360 340V400Z', '#2a2742') + rect(112, 334, 92, 7, '#7d4f3c', ' rx="2"') + line('M122 341V356M194 341V355', '#5b3930', 6) + person(142, 335, 1.05, '#2f7c8c', true) + person(174, 335, 1.05, '#e9b949', true));
}
function corridor() {
  // The same arch, seven times, nearer and nearer.
  const vx = 180, vy = 214, frame = (k: number, brick: string, edge: string) => {
    const x = (v: number) => f(vx + v * k), y = (v: number) => f(vy + v * k), wall = `M${x(-260)} ${y(-300)}H${x(260)}V${y(140)}H${x(-260)}Z`, hole = `M${x(-82)} ${y(140)}V${y(-58)}A${f(82 * k)} ${f(82 * k)} 0 0 1 ${x(82)} ${y(-58)}V${y(140)}Z`;
    return path(wall + hole, brick, ' fill-rule="evenodd"') + line(`M${x(-88)} ${y(140)}V${y(-58)}A${f(88 * k)} ${f(88 * k)} 0 0 1 ${x(88)} ${y(-58)}V${y(140)}`, edge, f(11 * k)) + range(3).map(i => line(`M${x(-260)} ${y(-190 + i * 74)}H${x(-100)}M${x(100)} ${y(-190 + i * 74)}H${x(260)}`, '#00000022', f(2.4 * k))).join('');
  };
  const steps = [.3, .42, .58, .8, 1.1, 1.52], bricks = ['#e6a383', '#dc8f6e', '#cf7a5b', '#bf664a', '#a9533c', '#8f4331'];
  const floor = path(`M${vx - 30} ${vy + 42}H${vx + 30}L392 400H-32Z`, '#f0d3ac') + range(7).map(i => { const t = (i / 7) ** 1.7; return line(`M${f(vx - 30 - 182 * t)} ${f(vy + 42 + 144 * t)}H${f(vx + 30 + 182 * t)}`, '#b98a63', f(1 + 2 * t)); }).join('') + [-.5, 0, .5].map(k => line(`M${vx + 30 * k} ${vy + 42}L${180 + 424 * k} 400`, '#b98a63', 1.6)).join('');
  return svg(rect(0, 0, 360, 400, '#bfe3e6') + rect(0, 196, 360, 60, '#4d9fb0') + rect(150, 204, 40, 2.5, '#d9f1ee') + rect(172, 214, 32, 2.5, '#d9f1ee') + dot(196, 176, 10, '#fff3c9')
    + steps.slice(0, 3).map((k, i) => frame(k, bricks[i], '#fbe9cf')).join('') + floor + steps.slice(3).map((k, i) => frame(k, bricks[i + 3], '#f8dfc0')).join('')
    + path('M196 358L262 372L240 384L176 366Z', '#8d5f45', ' opacity=".35"') + person(188, 362, 1.62, '#2f7c8c') + rect(176, 303, 24, 27, '#e9b949', ' rx="6"') + rect(181, 316, 14, 9, '#c8942c', ' rx="2"')
    + person(156, 298, .72, '#f7efe0') + [[60, 70], [310, 104], [40, 150]].map(([x, y]) => path(`M${x} ${y}q9-13 18 0q-9 9-18 0`, '#f2b84b')).join(''));
}
function library() {
  const windows = range(5).map(r => range(5).map(c => rect(118 + c * 26, 92 + r * 27, 15, 17, (r * 3 + c) % 4 ? '#ffe9ad' : '#7fb7bd', ' rx="1.5"')).join('')).join('');
  const leaf = (x: number, y: number, a: number, s: number, c = '#fffaf0') => `<g transform="translate(${x} ${y}) rotate(${a}) scale(${s})">${path('M0 0Q-15-13-31-4L-27 14Q-13 6 0 16Q13 6 27 14L31-4Q15-13 0 0Z', c)}${line('M0 0V16', '#c9b48c', 1.6)}</g>`;
  const text = (side: number) => range(5).map(i => line(`M${180 + side * 24} ${308 + i * 11}Q${180 + side * 72} ${290 + i * 11} ${180 + side * (124 - i * 4)} ${306 + i * 11}`, '#c9b48c', 2.4)).join('');
  return svg(rect(0, 0, 360, 400, '#2f6f7f') + dot(180, 176, 158, '#3d8490') + dot(180, 176, 122, '#56a0a4', ' opacity=".7"') + range(22).map(i => dot((i * 83) % 352 + 4, (i * 47) % 210 + 8, i % 3 ? 1.6 : 2.6, '#fff3c9')).join('')
    + path('M96 288V96L180 58L264 96V288Z', '#b9573f') + path('M88 98L180 54L272 98L266 107L180 67L94 107Z', '#f6e3c1') + windows + rect(112, 84, 136, 4, '#8f3f2e') + path('M160 288V250A20 20 0 0 1 200 250V288Z', '#5a2c26') + rect(178.5, 232, 3, 56, '#e9b949')
    + path('M180 372Q100 326 22 352V288Q104 262 180 304Q256 262 338 288V352Q260 326 180 372Z', '#e4cfa3') + path('M180 358Q102 312 28 338V280Q108 256 180 298Z', '#fffaf0') + path('M180 358Q258 312 332 338V280Q252 256 180 298Z', '#f8eed8') + line('M180 298V358', '#c9b48c', 3) + text(-1) + text(1)
    + path('M22 352Q100 326 180 372Q260 326 338 352V362Q260 338 180 386Q100 338 22 362Z', '#b3352c')
    + leaf(62, 196, -18, .9) + leaf(304, 164, 16, 1.05) + leaf(276, 46, 24, .62, '#f6e3c1') + leaf(70, 72, -10, .66, '#f6e3c1') + leaf(36, 130, 12, .5));
}
function macaque() {
  const leaf = (x: number, y: number, a: number, s: number, c: string) => `<g transform="translate(${x} ${y}) rotate(${a}) scale(${s})">${path('M0 0Q14-16 40-6Q24 14 0 0Z', c)}${line('M2 0Q18-4 34-5', '#ffffff55', 1.4)}</g>`, greens = ['#2f6b4f', '#3f8560', '#58a072', '#86bf7f'];
  const leaves = range(26).map(i => leaf((i * 71) % 380 - 14, 8 + (i * 29) % 74, (i * 53) % 150 - 40, .85 + (i % 4) * .18, greens[i % 4])).join('') + range(7).map(i => leaf(296 + (i * 19) % 44, 226 + i * 15, 150 + i * 14, .9, greens[(i + 1) % 4])).join('');
  const fur = '#9a7352', dark = '#7a573d', skin = '#f3b9a0';
  return svg(rect(0, 0, 360, 400, '#f3dfb4') + dot(248, 128, 66, '#f9c95f') + path('M0 276Q70 208 142 240T286 222T360 250V400H0Z', '#a9cda0') + path('M0 318Q96 264 190 300T360 288V400H0Z', '#7fb48a') + rect(0, 262, 74, 5, '#4d9fb0') + leaves
    + [54, 92, 318].map((x, i) => line(`M${x} 40Q${x + (i % 2 ? 12 : -10)} 150 ${x + (i % 2 ? -4 : 6)} ${226 - i * 22}`, '#8a6b4c', 3)).join('')
    + path('M-6 346Q110 322 220 336T366 306V338Q276 366 186 362T-6 378Z', '#6b4a35') + line('M12 356Q120 336 214 348T350 322', '#8a6248', 4)
    + line('M214 318Q286 336 274 384Q268 398 252 390', dark, 13) // tail
    + path('M126 338Q104 250 150 214Q186 194 218 222Q250 262 228 338Z', fur) + path('M150 336Q142 268 176 252Q208 262 204 336Z', '#e9cfa8')
    + dot(130, 176, 15, fur) + dot(222, 176, 15, fur) + dot(130, 176, 8, skin) + dot(222, 176, 8, skin) + path('M176 112Q230 112 228 172Q222 226 176 226Q130 226 124 172Q122 112 176 112Z', fur) + path('M166 110Q176 92 188 110Q180 118 166 110Z', dark)
    + path('M176 148Q190 134 206 146Q218 162 208 184Q206 214 176 214Q146 214 144 184Q134 162 146 146Q162 134 176 148Z', skin) + dot(158, 168, 6.4, '#2a2230') + dot(194, 168, 6.4, '#2a2230') + dot(160, 166, 2, '#fff') + dot(196, 166, 2, '#fff') + dot(172, 184, 2, '#a8604f') + dot(180, 184, 2, '#a8604f') + line('M162 196Q176 208 190 196', '#a8604f', 3) + dot(146, 186, 7, '#ee8f7c', ' opacity=".6"') + dot(206, 186, 7, '#ee8f7c', ' opacity=".6"')
    + line('M140 250Q112 280 142 296', fur, 20) + line('M214 250Q242 280 212 296', fur, 20) // arms round the plaque
    + line('M160 262Q177 246 194 262', '#c8402f', 3.4) + path('M150 276L177 258L204 276V324H150Z', '#d9a765') + path('M145 279L177 256L209 279L206 285L177 264L148 285Z', '#a8653a') + path('M177 312Q160 300 163 290Q170 282 177 291Q184 282 191 290Q194 300 177 312Z', '#c8402f') + dot(146, 298, 9, skin) + dot(208, 298, 9, skin)
    + path('M122 338Q124 318 148 322L154 346H124Z', dark) + path('M232 338Q230 318 206 322L200 344H230Z', dark));
}
function fireworks() {
  const burst = (x: number, y: number, r: number, c: string, c2: string, rays: number) => range(rays).map(i => { const a = i / rays * Math.PI * 2, u = Math.cos(a), v = Math.sin(a), k = i % 2 ? 1 : .78; return line(`M${f(x + u * r * .3)} ${f(y + v * r * .3)}L${f(x + u * r * .82 * k)} ${f(y + v * r * .82 * k)}`, i % 2 ? c : c2, 3) + dot(x + u * r * k, y + v * r * k, 3.6, i % 2 ? c : c2); }).join('') + range(8).map(i => dot(x + Math.cos(i * .785 + .3) * r * .2, y + Math.sin(i * .785 + .3) * r * .2, 2.4, '#fff6dc')).join('');
  const tail = (x: number, y: number) => line(`M${x} 262Q${x + 5} ${(262 + y) / 2} ${x} ${y}`, '#ffdf9a', 2.4, ' stroke-dasharray="2 8"');
  const sea = range(8).map(i => rect(0, 264 + i * 18, 360, 19, ['#28507a', '#244870', '#204066', '#1c385c', '#183152', '#152a48', '#12243f', '#0f1f37'][i])).join('');
  const shine = ([[122, '#ffd46a'], [250, '#ff8d7a'], [186, '#9fe0d8']] as const).map(([x, c]) => range(6).map(i => rect(x - 26 + i * 3 + (i % 2 ? 6 : -4), 272 + i * 14, 50 - i * 5, 4, c, ` rx="2" opacity="${f(.8 - i * .1)}"`)).join('')).join('');
  return svg(rect(0, 0, 360, 270, '#16294f') + rect(0, 150, 360, 116, '#1f3b68') + rect(0, 218, 360, 48, '#2d5583') + range(34).map(i => dot((i * i * 53 + i * 31) % 356 + 2, (i * i * 29 + i * 83) % 226 + 4, i % 4 ? 1.1 : 2, '#dfe9ff')).join('')
    + tail(122, 146) + tail(250, 116) + tail(186, 226) + burst(122, 116, 78, '#ffd46a', '#ff9d5c', 20) + burst(252, 78, 62, '#ff8d7a', '#ffc3d0', 18) + burst(196, 200, 38, '#9fe0d8', '#e6fff6', 14)
    + path('M360 266V206Q334 210 318 228Q296 236 284 266Z', '#101d36') + sea + shine + path('M48 300H104L94 314H58Z', '#f6e3c1') + path('M74 298V270L98 296Z', '#c8402f') + path('M71 298V278L56 296Z', '#fff6dc')
    + path('M0 400V356Q100 342 206 352T360 346V400Z', '#0a1428') + ([[132, '#c8402f'], [160, '#2f7c8c'], [190, '#e9b949'], [220, '#f7efe0']] as const).map(([x, c], i) => person(x, 366, .98 - (i % 2) * .08, c)).join('') + line('M170 326L178 306M182 326L178 306', '#26324a', 0));
}
export const WISH_ART = [
  { name: '西子灣夕陽', draw: sunset }, { name: '理工長廊', draw: corridor }, { name: '圖資大樓與書頁', draw: library }, { name: '柴山獼猴', draw: macaque }, { name: '海上煙火', draw: fireworks },
] as const;
