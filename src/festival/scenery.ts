/** v22 節慶 scenery: the tree in front of 行政大樓 and the dressing of three places. Positions are schematic.
 * One mesh and one set of light points for the tree, the same for the nearest dressed place, one mesh for the ornaments. */
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Obstacle } from '../walk/obstacles';
import { GIFTS, MAX_ORNAMENTS, taipeiDate, type Ornament, type Theme } from './state';
import { FESTIVE_COLORS } from './effects';
import { LAUNCH, random, TREE } from './show';
import { benchSeatSpec, type SeatSpec } from '../world/seats';
export { TREE };

type P2 = readonly [number, number];
export interface Place { id: 'admin' | 'library' | 'seawall'; name: string; centre: P2; gift: P2; poles: readonly P2[]; snowman?: P2; board?: P2; year?: { at: P2; yaw: number };
  /** Dressing: a second line of poles, arches of light to walk through, reindeer and sleigh drawn in lamps, candy canes, heaps of snow. */
  more?: readonly P2[]; arches?: readonly Turned[]; deer?: Turned; canes?: readonly P2[]; snow?: readonly (readonly [number, number, number])[] }
type Turned = readonly [x: number, z: number, yaw: number]
export const PLACES: readonly Place[] = [
  { id: 'admin', name: '行政大樓', centre: [TREE.x, TREE.z], gift: [-46.4, 103.2], poles: [], arches: [[-43.6, 107, Math.PI / 2], [-41.7, 107, Math.PI / 2]], deer: [-58, 114, 0], canes: [[-45.6, 109.4], [-45.6, 104.9]],
    snow: [[-50.8, 109, .9], [-47.2, 109.4, .7], [-51.2, 105.2, .8], [-59.8, 115, .8], [-56, 113.2, .6]] },
  { id: 'library', name: '圖資大樓', centre: [-47, -59], gift: [-44.6, -59.6], poles: [[-51, -58.6], [-43, -58.6]], board: [-47, -60.4], snowman: [-49.6, -60], more: [[-43, -55], [-38, -55]], arches: [[-41, -61.4, 0]], canes: [[-42.6, -61], [-39.4, -61]], snow: [[-50.6, -60.6, .8], [-48.4, -61, .6], [-38.6, -62, .8]] },
  { id: 'seawall', name: '海堤', centre: [-319, 475], gift: [-314, 474], poles: [[-323.8, 482.3], [-320.5, 482.5], [-316.6, 482]], snowman: [-322.6, 474.2], year: { at: [-320.5, 481.5], yaw: Math.PI }, more: [[-316.6, 482], [-311.4, 482], [-306.2, 482]], deer: [-336.5, 474.4, 0],
    canes: [[-325.6, 474.6], [-312.4, 475]], snow: [[-323.8, 473.6, .8], [-321.4, 474.8, .6], [-338.4, 475.2, .9], [-312.6, 473.4, .7]] },
];
const POLE = 3.3;
/** 跨年: two benches for two on the lawn west of the wall, turned to the fireworks. The year and the lanterns stand on
 * the bank below the lawn, so from every seat they stay under the sky (tests/festival-show.test.ts). */
export const SEA_BENCHES: readonly { at: P2; front: number }[] = ([[-327.1, 475.1], [-325.9, 477.3]] as const).map(at => ({ at, front: Math.atan2(LAUNCH[0].x - at[0], LAUNCH[0].z - at[1]) }));
const BENCH = { wide: 2.1, top: .475, apart: .48 };
export const seaSeats = (): { id: string; seat: SeatSpec }[] => SEA_BENCHES.flatMap(({ at: [x, z], front }, i) => [-1, 1].map(side => (
  { id: `sea:${i}:${side < 0 ? 0 : 1}`, seat: { ...benchSeatSpec(x + Math.cos(front) * BENCH.apart * side, z - Math.sin(front) * BENCH.apart * side, front, { approachRadius: 1.2 }), forward: .1 } })));
/** The year being welcomed: from July on, the next one. */
export const festiveYear = (now: number) => { const d = taipeiDate(now); return d.month >= 7 ? d.year + 1 : d.year; };

/** Sixteen branches on the side of the courtyard, at a height a person reaches. */
export const ornamentSpot = (i: number) => { const a = -.9 + (i % 8) * .37 + (i > 7 ? .18 : 0), y = 1.35 + (i % 2) * .55 + (i > 7 ? 1.15 : 0); return { a, y, r: treeRadius(y) + .06 }; };
const treeRadius = (y: number) => { const t = Math.min(1, Math.max(0, (y - .75) / (TREE.height - .95))); return TREE.radius * (1 - t) * .92 + .05; };

class Parts {
  readonly list: T.BufferGeometry[] = [];
  add(g: T.BufferGeometry, color: string, x: number, y: number, z: number, rotate?: T.Euler) {
    const flat = g.index ? g.toNonIndexed() : g; if (flat !== g) g.dispose();
    flat.deleteAttribute('uv'); if (rotate) flat.applyMatrix4(new T.Matrix4().makeRotationFromEuler(rotate)); flat.translate(x, y, z);
    const c = new T.Color(color), n = flat.getAttribute('position').count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.toArray(a, i * 3);
    flat.setAttribute('color', new T.BufferAttribute(a, 3)); flat.computeVertexNormals(); this.list.push(flat); return this;
  }
  mesh(name: string, emissive: string) {
    const g = mergeGeometries(this.list, false)!; this.list.forEach(x => x.dispose());
    const m = new T.Mesh(g, new T.MeshStandardMaterial({ name, vertexColors: true, roughness: .85, emissive })); m.name = name; m.castShadow = m.receiveShadow = false; return m;
  }
}
/** Lights as glowing points: `order` 0..1 is when a lamp comes on while the tree is lit from the ground up. */
class Lamps {
  private at: number[] = []; private color: number[] = []; private info: number[] = [];
  private readonly r = random(77);
  add(color: string, x: number, y: number, z: number, size: number, order = 0) { this.at.push(x, y, z); new T.Color(color).toArray(this.color, this.color.length); this.info.push(size, order, this.r()); }
  points(name: string) {
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(this.at, 3)); g.setAttribute('color', new T.Float32BufferAttribute(this.color, 3)); g.setAttribute('aInfo', new T.Float32BufferAttribute(this.info, 3));
    const p = new T.Points(g, new T.ShaderMaterial({
      name, transparent: true, depthWrite: false, fog: false, blending: T.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uScale: { value: 600 }, uLit: { value: 1 }, uGain: { value: 1 } },
      vertexShader: `attribute vec3 color; attribute vec3 aInfo; uniform float uTime,uScale,uLit; varying vec4 vC; void main(){ vec4 mv=modelViewMatrix*vec4(position,1.); float on=smoothstep(aInfo.y-.04,aInfo.y,uLit*1.04-.02);
 float d=-mv.z; vC=vec4(color,on*(.8+.2*sin(uTime*1.6+aInfo.z*40.))*(1.-smoothstep(240.,320.,d))); mv.xyz*=1.-min(.12/max(d,.2),.4); gl_Position=on<.01?vec4(2.,2.,2.,1.):projectionMatrix*mv; gl_PointSize=clamp(aInfo.x*uScale/max(d,.1),2.,72.); }`,
      fragmentShader: `uniform float uGain; varying vec4 vC; void main(){ float r=length(gl_PointCoord-.5)*2.; float core=1.-smoothstep(.12,.3,r); float a=vC.a*(core+.55*exp(-5.*r*r))*(1.-smoothstep(.85,1.,r)); if(a<.01)discard; gl_FragColor=vec4(mix(vC.rgb,vec3(1.,.97,.9),core*.3)*uGain,a);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`,
    })); p.name = name; p.renderOrder = 4; return p;
  }
}

export function buildTree(theme: Theme, ground: number) {
  const parts = new Parts(), lamps = new Lamps(), { x, z, height: H } = TREE, gold = theme === 'newyear';
  parts.add(new T.CylinderGeometry(.2, .26, .9, 8), '#6a4a33', x, ground + .45, z);
  for (let i = 0; i < 5; i++) {
    const y0 = .7 + i * (H - 1.5) / 5, h = 2.15 - i * .15, r = treeRadius(y0) + .14;
    parts.add(new T.ConeGeometry(r, h, 11), i % 2 ? '#2f6b45' : '#286040', x, ground + y0 + h / 2, z, new T.Euler(0, i * .7, 0));
    parts.add(new T.ConeGeometry(r * .55, h * .5, 11), '#eef4f6', x, ground + y0 + h * .765, z, new T.Euler(0, i * .7 + .3, 0));
  }
  const star = new T.Shape(); for (let i = 0; i < 10; i++) { const a = Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? .17 : .4; star[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
  parts.add(new T.ExtrudeGeometry(star, { depth: .12, bevelEnabled: false }), '#ffcf4a', x, ground + H + .2, z - .06);
  // Wrapped boxes round the trunk, dressing only; the three gifts to find are larger.
  for (let i = 0; i < 7; i++) { const a = i * .9 + .3, s = .3 + (i % 3) * .08, px = x + Math.cos(a) * 1.35, pz = z + Math.sin(a) * 1.35; parts.add(new T.BoxGeometry(s, s, s), FESTIVE_COLORS[i % 5], px, ground + s / 2, pz, new T.Euler(0, a, 0)).add(new T.BoxGeometry(s + .02, s + .02, .06), '#fff6dc', px, ground + s / 2, pz, new T.Euler(0, a, 0)); }
  for (let i = 0, n = 210; i < n; i++) { const t = i / (n - 1), y = .95 + t * (H - 1.35), a = t * 30, r = treeRadius(y) + .2; lamps.add(gold ? (i % 3 ? '#ffc65a' : '#fff0d0') : i % 2 ? '#ffd27a' : FESTIVE_COLORS[(i >> 1) % 5], x + Math.cos(a) * r, ground + y, z + Math.sin(a) * r, .42, t * .92); }
  for (let i = 0, n = 130; i < n; i++) { const t = i / (n - 1), y = 1.1 + t * (H - 1.9), a = 1.6 - t * 24, r = treeRadius(y) + .2; lamps.add(gold ? '#ff9a4a' : FESTIVE_COLORS[i % 5], x + Math.cos(a) * r, ground + y, z + Math.sin(a) * r, .4, t * .92); }
  lamps.add('#ffd75a', x, ground + H + .2, z, 2.4, .98);
  return { mesh: parts.mesh('Festival tree', '#24382f'), lights: lamps.points('Festival tree lights') };
}

/** Seven-segment strokes [x, y, wide] of a 1.0 × 1.8 m digit. */
const SEGMENTS: readonly (readonly [number, number, boolean])[] = [[0, 1.7, true], [.45, 1.3, false], [.45, .5, false], [0, .1, true], [-.45, .5, false], [-.45, 1.3, false], [0, .9, true]];
const DIGITS = ['012345', '12', '01346', '01236', '1256', '02356', '023456', '012', '0123456', '012356'];

export function buildPlace(place: Place, theme: Theme, gifts: number, year: number, ground: (x: number, z: number) => number, wishes = 0) {
  const parts = new Parts(), lamps = new Lamps(), index = PLACES.indexOf(place), xmas = theme === 'xmas';
  if (xmas) {
    const [x, z] = place.gift, y = ground(x, z), open = !!(gifts & 1 << index), color = FESTIVE_COLORS[[0, 3, 4][index]];
    parts.add(new T.BoxGeometry(.8, .62, .8), color, x, y + .31, z).add(new T.BoxGeometry(.82, .63, .16), '#fff2c8', x, y + .315, z).add(new T.BoxGeometry(.16, .63, .82), '#fff2c8', x, y + .315, z);
    const tilt = open ? new T.Euler(-1.15, 0, 0) : undefined, ly = open ? y + .5 : y + .69, lz = open ? z - .56 : z;
    parts.add(new T.BoxGeometry(.9, .15, .9), color, x, ly, lz, tilt);
    if (!open) parts.add(new T.TorusGeometry(.16, .05, 5, 10), '#fff2c8', x - .15, y + .88, z).add(new T.TorusGeometry(.16, .05, 5, 10), '#fff2c8', x + .15, y + .88, z);
    lamps.add('#ffe2a0', x, y + (open ? .75 : 1), z, open ? .5 : 1.1);
    if (place.snowman) {
      const [sx, sz] = place.snowman, sy = ground(sx, sz), face = place.id === 'seawall' ? -1 : 1, white = '#f4f8fb';
      parts.add(new T.IcosahedronGeometry(.48, 2), white, sx, sy + .42, sz).add(new T.IcosahedronGeometry(.34, 2), white, sx, sy + 1.08, sz).add(new T.IcosahedronGeometry(.25, 2), white, sx, sy + 1.56, sz)
        .add(new T.ConeGeometry(.05, .26, 6), '#f08a3c', sx, sy + 1.55, sz + face * .34, new T.Euler(face * Math.PI / 2, 0, 0)).add(new T.TorusGeometry(.24, .06, 6, 14), '#c8453a', sx, sy + 1.35, sz, new T.Euler(Math.PI / 2, 0, 0))
        .add(new T.CylinderGeometry(.18, .2, .24, 10), '#2f4a5a', sx, sy + 1.88, sz).add(new T.CylinderGeometry(.32, .32, .04, 12), '#2f4a5a', sx, sy + 1.76, sz);
      for (const side of [-1, 1]) parts.add(new T.IcosahedronGeometry(.035, 0), '#232a30', sx + side * .09, sy + 1.62, sz + face * .23).add(new T.CylinderGeometry(.02, .025, .55, 5), '#6a4a33', sx + side * .52, sy + 1.2, sz, new T.Euler(0, 0, side * -1.05));
    }
  }
  for (const line of [place.poles, place.more ?? []]) line.forEach(([x, z], i) => {
    const y = ground(x, z); parts.add(new T.CylinderGeometry(.045, .06, POLE, 7), '#4a5560', x, y + POLE / 2, z).add(new T.IcosahedronGeometry(.1, 1), '#ffcf4a', x, y + POLE + .05, z);
    const next = line[i + 1]; if (!next) return;
    const y1 = ground(...next), span = Math.hypot(next[0] - x, next[1] - z), n = Math.round(span / .42), wire: T.Vector3[] = [];
    for (let k = 0; k <= n; k++) { const t = k / n, p = new T.Vector3(x + (next[0] - x) * t, y + (y1 - y) * t + POLE - .08 - span * .085 * 4 * t * (1 - t), z + (next[1] - z) * t); wire.push(p); if (k && k < n) lamps.add(xmas ? FESTIVE_COLORS[k % 5] : k % 4 ? '#ffc65a' : '#ff6a4f', p.x, p.y - .07, p.z, .46); }
    parts.add(new T.TubeGeometry(new T.CatmullRomCurve3(wire), 14, .012, 3), '#2c3238', 0, 0, 0);
    // 跨年: red lanterns under the wire, each with its own light.
    if (!xmas) for (let k = 1; k < 6; k++) { const p = wire[Math.round(n * k / 6)], ly = p.y - .34; parts.add(new T.SphereGeometry(.2, 10, 7).scale(1, .82, 1), '#d8372c', p.x, ly, p.z).add(new T.CylinderGeometry(.1, .1, .05, 8), '#f2c04a', p.x, ly + .17, p.z).add(new T.CylinderGeometry(.1, .1, .05, 8), '#f2c04a', p.x, ly - .17, p.z).add(new T.CylinderGeometry(.02, .035, .16, 5), '#f2c04a', p.x, ly - .27, p.z); lamps.add('#ff7a4a', p.x, ly, p.z, 1.1); }
  });
  const place3 = ([x, z, yaw]: Turned) => { const y = ground(x, z), c = Math.cos(yaw), s = Math.sin(yaw); return (lx: number, ly: number, lz = 0) => new T.Vector3(x + lx * c + lz * s, y + ly, z - lx * s + lz * c); };
  /** A thin frame with lamps along it. */
  const drawn = (points: readonly T.Vector3[], colors: readonly string[], size: number, step = .17, thick = .018) => {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i], d = b.clone().sub(a), len = d.length(), q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.clone().normalize()), m = a.clone().add(b).multiplyScalar(.5);
      parts.add(new T.CylinderGeometry(thick, thick, len, 4), xmas ? '#e8dcc0' : '#c9a24a', m.x, m.y, m.z, new T.Euler().setFromQuaternion(q));
      for (let k = 0, n = Math.max(1, Math.round(len / step)); k < n; k++) { const p = a.clone().lerp(b, k / n); lamps.add(colors[(i + k) % colors.length], p.x, p.y, p.z, size); }
    }
  };
  const warm = xmas ? ['#ffe2a0', '#ffd27a', '#fff0d0'] : ['#ffc65a', '#ff8a5a', '#ffd27a'];
  for (const arch of place.arches ?? []) {
    const at = place3(arch), bow: T.Vector3[] = [at(-1.7, 0), at(-1.7, 1.7)];
    for (let k = 0; k <= 12; k++) { const a = Math.PI - k * Math.PI / 12; bow.push(at(Math.cos(a) * 1.7, 1.9 + Math.sin(a) * 1.35)); }
    bow.push(at(1.7, 1.7), at(1.7, 0)); drawn(bow, warm, .55, .2, .035);
    const top = at(0, 3.42); lamps.add(xmas ? '#ff6a5a' : '#ffd75a', top.x, top.y, top.z, 1.6);
  }
  if (place.deer && xmas) {
    const at = place3(place.deer), path = (dx: number, pts: readonly P2[], colors: readonly string[]) => drawn(pts.map(([px, py]) => at(px + dx, py)), colors, .34);
    for (const dx of [0, 1.75]) {
      path(dx, [[-.62, 0], [-.55, .62], [-.66, 1.05], [.3, 1.1], [.62, 1.55], [.98, 1.42], [.72, 1.72], [.52, 1.66], [.16, .82], [.2, .4], [.34, 0]], ['#ffe2a0', '#fff0d0']);
      path(dx, [[-.3, 0], [-.36, .66], [-.05, .74], [.05, 0]], ['#ffe2a0', '#fff0d0']);
      path(dx, [[.6, 1.72], [.46, 2.12], [.26, 2.2]], ['#ffd27a']); path(dx, [[.5, 2.02], [.68, 2.28]], ['#ffd27a']);
    }
    const nose = at(2.76, 1.42); lamps.add('#ff4a3a', nose.x, nose.y, nose.z, 1.5);
    path(0, [[-3.5, .12], [-1.35, .12], [-1.1, .34]], ['#ffd27a']); path(0, [[-3.3, .3], [-3.5, 1.3], [-3.05, 1.35], [-2.85, .8], [-1.9, .75], [-1.55, 1.1], [-1.4, .4], [-3.3, .3]], ['#ff6a5a', '#ff8a6a']);
    path(0, [[-1.4, .9], [-.6, 1], [1.1, 1]], ['#ffc83d']);
  }
  if (xmas) {
    for (const [x, z] of place.canes ?? []) {
      const y = ground(x, z), centre = (k: number) => k < 7 ? new T.Vector3(x, y + .09 + k * .2, z) : new T.Vector3(x + .2 - Math.cos((k - 6) * .62) * .2, y + 1.3 + Math.sin((k - 6) * .62) * .22, z);
      for (let k = 0; k < 12; k++) { const p = centre(k); parts.add(new T.CylinderGeometry(.075, .075, k < 7 ? .2 : .14, 8), k % 2 ? '#fff6ee' : '#d8372c', p.x, p.y, p.z, new T.Euler(0, 0, k < 7 ? 0 : -(k - 6) * .62)); }
      lamps.add('#ffd9c0', x + .2, y + 1.55, z, .8);
    }
    for (const [x, z, r] of place.snow ?? []) parts.add(new T.IcosahedronGeometry(r, 2).scale(1, .32, .8), '#f1f6fa', x, ground(x, z) - .02, z).add(new T.IcosahedronGeometry(r * .55, 1).scale(1, .42, 1), '#f7fafc', x + r * .5, ground(x, z), z + r * .35);
  }
  if (place.board) {
    const [x, z] = place.board, y = ground(x, z);
    for (const s of [-1, 1]) parts.add(new T.BoxGeometry(.1, 2.1, .1), '#7a5238', x + s * .95, y + 1.05, z);
    parts.add(new T.BoxGeometry(1.9, 1.15, .06), '#8a6244', x, y + 1.4, z).add(new T.BoxGeometry(2.3, .1, .4), '#b3352c', x, y + 2.14, z).add(new T.BoxGeometry(2, .07, .3), '#7a2a24', x, y + 2.06, z);
    for (let i = 0; i < 12; i++) parts.add(new T.BoxGeometry(.24, .32, .02), ['#f7e7c0', '#f3cfc2', '#cfe3d6', '#d3dff0'][i % 4], x - .75 + (i % 6) * .3, y + (i < 6 ? 1.65 : 1.17), z + .045, new T.Euler(0, 0, ((i * 7) % 5 - 2) * .05));
    // 自己寫的願望: larger, brighter cards hung by a red string in front of the others, one for each.
    for (let i = 0; i < Math.min(wishes, 8); i++) { const cx = x - .69 + (i % 4) * .46, cy = y + (i < 4 ? 1.72 : 1.2), lean = new T.Euler(0, 0, ((i * 5) % 3 - 1) * .06); parts.add(new T.BoxGeometry(.32, .36, .02), '#fffaf0', cx, cy, z + .075, lean).add(new T.BoxGeometry(.32, .06, .022), '#d9432f', cx, cy + .15, z + .077, lean).add(new T.BoxGeometry(.02, .12, .02), '#d9432f', cx, cy + .23, z + .07); }
    lamps.add('#ffdf9a', x - .95, y + 2, z + .2, .8); lamps.add('#ffdf9a', x + .95, y + 2, z + .2, .8);
  }
  if (place.id === 'seawall' && !xmas) for (const { at: [x, z], front } of SEA_BENCHES) {
    const y = ground(x, z), c = Math.cos(front), s = Math.sin(front), turn = new T.Euler(0, front, 0), box = (w: number, h: number, d: number, lx: number, ly: number, lz: number, color: string) => parts.add(new T.BoxGeometry(w, h, d), color, x + lx * c + lz * s, y + ly, z - lx * s + lz * c, turn);
    for (const lz of [-.13, 0, .13]) box(BENCH.wide, .05, .11, 0, BENCH.top - .025, lz, '#a4713f');
    for (const ly of [.68, .84]) box(BENCH.wide, .12, .04, 0, ly, -.25, '#a4713f');
    for (const lx of [-.9, .9]) { box(.07, BENCH.top - .05, .36, lx, (BENCH.top - .05) / 2, 0, '#2f3640'); box(.06, .5, .05, lx, .68, -.285, '#2f3640'); }
  }
  if (place.year && !xmas) {
    const { at: [x, z], yaw } = place.year, y = ground(x, z) + .85, c = Math.cos(yaw), s = Math.sin(yaw), put = (lx: number, lz = 0): P2 => [x + lx * c + lz * s, z - lx * s + lz * c];
    parts.add(new T.BoxGeometry(6, .85, .9), '#8e2a24', x, y - .425, z, new T.Euler(0, yaw, 0)).add(new T.BoxGeometry(6.1, .1, 1), '#f2c04a', x, y - .02, z, new T.Euler(0, yaw, 0));
    [...String(year)].forEach((d, i) => { const ox = (i - 1.5) * 1.42; for (const k of DIGITS[+d]) {
      const [sx, sy, wide] = SEGMENTS[+k], [px, pz] = put(ox + sx); parts.add(new T.BoxGeometry(wide ? 1.05 : .17, wide ? .17 : .85, .2), '#f2c04a', px, y + sy, pz, new T.Euler(0, yaw, 0));
      for (let b = -2; b <= 2; b++) { const [bx, bz] = put(ox + sx + (wide ? b * .2 : 0), .13); lamps.add('#ffd27a', bx, y + sy + (wide ? 0 : b * .18), bz, .3); }
    } });
  }
  return { mesh: parts.list.length ? parts.mesh(`Festival ${place.id}`, '#2a1c10') : undefined, lights: lamps.points(`Festival ${place.id} lights`) };
}

export function buildOrnaments(ground: number) {
  const mesh = new T.InstancedMesh(new T.IcosahedronGeometry(.21, 2), new T.MeshStandardMaterial({ name: 'Festival ornaments', roughness: .3, emissive: '#3a2a1a' }), MAX_ORNAMENTS);
  mesh.name = 'Festival ornaments'; mesh.count = 0; mesh.frustumCulled = false; mesh.position.set(TREE.x, ground, TREE.z); mesh.setColorAt(0, new T.Color()); return mesh;
}
export function setOrnaments(mesh: T.InstancedMesh, list: readonly Ornament[]) {
  const m = new T.Matrix4(), c = new T.Color();
  list.forEach((o, i) => { const { a, y, r } = ornamentSpot(i); m.makeScale(o.shape === 1 ? .7 : 1, o.shape === 1 ? 1.5 : 1, o.shape === 2 ? .55 : 1).setPosition(Math.sin(a) * r, y, Math.cos(a) * r); mesh.setMatrixAt(i, m); mesh.setColorAt(i, c.set(FESTIVE_COLORS[o.color])); });
  mesh.count = list.length; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

/** Solid things of a theme, for walking and for the routes. */
export function festivalObstacles(theme: Theme, ground: (x: number, z: number) => number): Obstacle[] {
  if (theme === 'off') return [];
  const out: Obstacle[] = [], add = (id: string, [x, z]: P2, hx: number, h: number, hz = hx, shape: Obstacle['shape'] = 'cylinder') => out.push({ id: `festival:${id}`, shape, center: [x, ground(x, z) + h / 2, z], half: [hx, h / 2, hz] });
  add('tree', [TREE.x, TREE.z], 1.95, 3);
  if (theme === 'newyear') SEA_BENCHES.forEach(({ at: [x, z], front }, i) => { for (const [part, y, lz, h, d] of [['board', .45, 0, .05, .36], ['back', .69, -.25, .36, .08]] as const)
    out.push({ id: `festival:seawall:bench${i}:${part}`, shape: 'box', center: [x + Math.sin(front) * lz, ground(x, z) + y, z + Math.cos(front) * lz], half: [BENCH.wide / 2, h / 2, d / 2], yaw: front }); });
  for (const p of PLACES) {
    [...p.poles, ...(p.more ?? []).filter(m => !p.poles.some(q => q[0] === m[0] && q[1] === m[1]))].forEach((at, i) => add(`${p.id}:pole${i}`, at, .08, POLE));
    p.arches?.forEach(([x, z, yaw], i) => { for (const side of [-1, 1]) add(`${p.id}:arch${i}${side}`, [x + side * 1.7 * Math.cos(yaw), z - side * 1.7 * Math.sin(yaw)], .1, 2); });
    if (theme === 'xmas') { p.canes?.forEach((at, i) => add(`${p.id}:cane${i}`, at, .12, 1.5)); if (p.deer) for (const k of [-2.4, 0, 1.75]) add(`${p.id}:deer${k}`, [p.deer[0] + k * Math.cos(p.deer[2]), p.deer[1] - k * Math.sin(p.deer[2])], .6, 1.5); }
    if (p.board) add(`${p.id}:board`, p.board, 1.05, 2.2, .14, 'box');
    if (theme === 'xmas') { add(`${p.id}:gift`, p.gift, .43, .8, .43, 'box'); if (p.snowman) add(`${p.id}:snowman`, p.snowman, .48, 1.9); }
    else if (p.year) add(`${p.id}:year`, p.year.at, 3, 2.7, .46, 'box');
  }
  return out;
}
export const GIFT_PLACES = PLACES.slice(0, GIFTS);
