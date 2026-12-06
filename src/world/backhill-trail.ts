import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import copy from '../../public/data/backhill-trail.json';
import type { CampusStructure } from '../walk-types';
import { artObstacles } from '../walk-art';
import type { Obstacle } from '../walk/obstacles';
import type { Terrain } from './terrain';
import { planBackhillLayout } from './backhill-layout';
import { buildTrailVegetation, planTrailVegetation } from './backhill-vegetation';

type Layout = ReturnType<typeof planBackhillLayout>;
type HeightAt = (x: number, z: number) => number;
type SignCopy = typeof copy.signs[number];
export interface BackhillReading extends SignCopy {
  /** Foot position on the walkable side, suitable for proximity / interaction. */
  position: [number, number, number];
  /** Centre of the printed panel for looking at it. */
  face: [number, number, number];
}

const STONE_TOP = .68, FENCE_TOP = 2.08, STONE_HALF = .24;
const signWidth = (id: string) => id === 'gate' ? 2.05 : 1.8;
const signHeight = .90, eye = 1.47;

function readings(layout: Layout, height: HeightAt): BackhillReading[] {
  return layout.signs.map(s => {
    const text = copy.signs.find(row => row.id === s.id);
    if (!text) throw new Error(`Missing backhill sign copy: ${s.id}`);
    const [x, z] = s.approach, [fx, fz] = s.position;
    return { ...text, position: [x, height(x, z), z], face: [fx, height(fx, fz) + eye, fz] };
  });
}

/** Two columns keep the atlas below the minimum WebGL2 texture size. */
function signAtlas(signs: readonly BackhillReading[]) {
  if (typeof document === 'undefined') return null;
  const w = 512, h = 256, rows = Math.ceil(signs.length / 2);
  const canvas = document.createElement('canvas');
  canvas.width = 2 * w; canvas.height = rows * h;
  const g = canvas.getContext('2d');
  if (!g) return null;
  signs.forEach((s, i) => {
    const x = (i % 2) * w, y = Math.floor(i / 2) * h;
    const ink = s.id === 'gate' ? '#933d28' : '#285141';
    g.fillStyle = '#f7f1df'; g.fillRect(x, y, w, h);
    g.fillStyle = ink; g.fillRect(x, y, w, 72);
    g.textBaseline = 'middle';
    g.fillStyle = '#fff9e9'; g.font = 'bold 40px "Noto Sans TC", sans-serif';
    g.fillText(s.title, x + 20, y + 38, w - 40);
    const lines: string[] = [];
    g.font = '26px "Noto Sans TC", sans-serif';
    let line = '';
    for (const ch of s.body) {
      if (line && g.measureText(line + ch).width > w - 44) { lines.push(line); line = ''; }
      line += ch;
    }
    if (line) lines.push(line);
    const leading = Math.min(34, 130 / Math.max(lines.length, 1));
    g.font = `${Math.min(26, leading * .88)}px "Noto Sans TC", sans-serif`;
    g.fillStyle = '#23352d';
    lines.forEach((part, j) => g.fillText(part, x + 22, y + 85 + leading * (j + .5), w - 44));
    g.fillStyle = ink; g.fillRect(x + 22, y + 220, w - 44, 2);
    g.font = '18px "Noto Sans TC", sans-serif';
    g.fillText(s.sources[0].title, x + 22, y + 238, w - 44);
  });
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 4;
  return tex;
}

interface Beam { from: T.Vector3; to: T.Vector3; width: number; depth: number; color: string }

/** All timber, posts and gate rails share one opaque draw. */
function uprightAndRailMesh(beams: Beam[]) {
  const mesh = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.MeshStandardMaterial({ roughness: .92 }), beams.length);
  const up = new T.Vector3(0, 1, 0), t = new T.Object3D();
  beams.forEach(({ from, to, width, depth, color }, i) => {
    const axis = to.clone().sub(from);
    t.position.copy(from).lerp(to, .5);
    t.scale.set(width, axis.length(), depth);
    t.quaternion.setFromUnitVectors(up, axis.normalize());
    t.updateMatrix(); mesh.setMatrixAt(i, t.matrix); mesh.setColorAt(i, new T.Color(color));
  });
  mesh.name = 'Backhill timber and fence posts'; mesh.computeBoundingSphere();
  return mesh;
}

function buildSigns(layout: Layout, signs: BackhillReading[], beams: Beam[], obstacles: Obstacle[], height: HeightAt) {
  const faces: T.PlaneGeometry[] = [], rows = Math.ceil(signs.length / 2);
  layout.signs.forEach((s, i) => {
    const center = new T.Vector3(...signs[i].face), yaw = s.yaw, w = signWidth(s.id);
    const right = new T.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const forward = new T.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    // Gate notice attaches directly to the gate frame.
    if (s.id !== 'gate') {
      let bottom = center.y - signHeight / 2;
      for (const side of [-1, 1]) {
        const top = center.clone().addScaledVector(right, side * w * .38);
        top.y += signHeight / 2 + .035;
        const foot = top.clone(); foot.y = height(foot.x, foot.z) - .20;
        bottom = Math.min(bottom, foot.y);
        beams.push({ from: foot, to: top, width: .09, depth: .09, color: '#69513e' });
      }
      const top = center.y + signHeight / 2;
      obstacles.push({ id: 'backhill:sign:' + s.id, shape: 'box', center: [center.x, (bottom + top) / 2, center.z],
        half: [w / 2, (top - bottom) / 2, .066], yaw });
    }
    // Distinct front-facing planes preserve reading order from either side.
    for (const direction of [1, -1]) {
      const face = new T.PlaneGeometry(w, signHeight);
      const uv = face.getAttribute('uv');
      for (let k = 0; k < uv.count; k++) {
        uv.setXY(k, (i % 2 + .003 + uv.getX(k) * .994) / 2,
          1 - (Math.floor(i / 2) + .005 + (1 - uv.getY(k)) * .99) / rows);
      }
      face.rotateY(yaw + (direction < 0 ? Math.PI : 0));
      const at = center.clone().addScaledVector(forward, direction * .065);
      faces.push(face.translate(at.x, at.y, at.z));
    }
  });
  const mesh = new T.Mesh(mergeGeometries(faces, false)!, new T.MeshBasicMaterial({ map: signAtlas(signs) }));
  mesh.name = 'Backhill two-sided printed signs'; faces.forEach(p => p.dispose());
  return mesh;
}

// Tileable diamond wire and staggered stone joints. Gauge and block size are in world metres via the UVs.
function fenceTexture(wire: boolean) {
  const n = 64, pixels = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y * n + x) * 4;
    if (wire) {
      const diagonal = Math.min((x + y) % n, (x - y + n) % n);
      pixels.set([106, 112, 96, diagonal < 6 ? 255 : 0], i);
    } else {
      const course = Math.floor(y / 16), joint = (x + course * 15) % 32;
      const shade = joint < 2 || y % 16 < 2 ? 106 : 151 + ((course * 7 + Math.floor((x + course * 15) / 32) * 5) % 19);
      pixels.set([shade, shade - 4, shade - 15, 255], i);
    }
  }
  const tex = new T.DataTexture(pixels, n, n);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.magFilter = T.LinearFilter; tex.minFilter = T.LinearMipmapLinearFilter;
  tex.generateMipmaps = true; tex.colorSpace = T.SRGBColorSpace; tex.needsUpdate = true;
  return tex;
}

class Quads {
  private pos: number[] = [];
  private uv: number[] = [];
  private indices: number[] = [];
  quad(a: T.Vector3, b: T.Vector3, c: T.Vector3, d: T.Vector3, u0: number, u1: number, v1: number) {
    const k = this.pos.length / 3;
    for (const p of [a, b, c, d]) this.pos.push(p.x, p.y, p.z);
    this.uv.push(u0, 0, u1, 0, u1, v1, u0, v1);
    this.indices.push(k, k+1, k+2, k, k+2, k+3);
  }
  mesh(wire: boolean) {
    const geo = new T.BufferGeometry();
    geo.setIndex(this.indices); geo.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2)); geo.computeVertexNormals();
    const mat = new T.MeshStandardMaterial({ map: fenceTexture(wire), roughness: .95,
      side: T.DoubleSide, alphaTest: wire ? .23 : 0 });
    const m = new T.Mesh(geo, mat);
    m.name = wire ? 'Backhill diamond wire' : 'Backhill low stone wall';
    return m;
  }
}

function buildBoundary(layout: Layout, height: HeightAt, beams: Beam[], obstacles: Obstacle[]) {
  const wall = new Quads(), wire = new Quads(), posts = new Set<string>();
  for (const [index, segment] of layout.barriers.entries()) {
    const { a, b, kind } = segment;
    const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
    const gate = kind === 'gate', base = gate ? .08 : STONE_TOP;
    const normal = new T.Vector3(-dz / length, 0, dx / length);
    const at = (t: number, h: number, lateral = 0) => {
      const x = a[0] + dx * t + normal.x * lateral, z = a[1] + dz * t + normal.z * lateral;
      return new T.Vector3(x, height(x, z) + h, z);
    };
    const visible = kind !== 'wing';
    const poleCount = visible ? Math.ceil(length / 5) : 0;
    for (let i = 0; visible && i <= poleCount; i++) {
      const t = i / poleCount, top = at(t, FENCE_TOP + .05);
      const key = top.x.toFixed(3) + ',' + top.z.toFixed(3);
      if (!posts.has(key)) {
        posts.add(key); beams.push({ from: at(t, gate ? -.16 : STONE_TOP - .18), to: top,
          width: gate ? .13 : .074, depth: gate ? .13 : .074, color: '#586147' });
      }
    }
    // Short strips follow the DEM, so the stone footing and the physical fence stay together on steep slopes.
    const count = Math.ceil(length / (visible ? 2 : 6));
    for (let i = 0; i < count; i++) {
      const start = i / count, end = (i + 1) / count;
      if (visible) wire.quad(at(start, base), at(end, base), at(end, FENCE_TOP), at(start, FENCE_TOP),
        length * start / .19, length * end / .19, (FENCE_TOP - base) / .20);
      if (visible && !gate) {
        const u0 = length * start / 1.22, u1 = length * end / 1.22;
        for (const side of [-STONE_HALF, STONE_HALF]) {
          wall.quad(at(start, -.22, side), at(end, -.22, side), at(end, STONE_TOP, side),
            at(start, STONE_TOP, side), u0, u1, 1.3);
        }
        wall.quad(at(start, STONE_TOP, -STONE_HALF), at(end, STONE_TOP, -STONE_HALF),
          at(end, STONE_TOP, STONE_HALF), at(start, STONE_TOP, STONE_HALF), u0, u1, .7);
      }
      const p = at(start, 0), q = at(end, 0), mid = at((start + end) / 2, 0);
      const bottom = Math.min(p.y, q.y, mid.y) - .38, top = Math.max(p.y, q.y, mid.y) + FENCE_TOP;
      obstacles.push({ id: `backhill:${kind}:${index}:${i}`, shape: 'box',
        center: [mid.x, (bottom + top) / 2, mid.z], half: [length / count / 2 + .04, (top-bottom) / 2, gate ? .09 : STONE_HALF],
        yaw: Math.atan2(-dz, dx) });
    }
    if (gate) {
      for (const h of [.16, FENCE_TOP]) beams.push({ from: at(0, h), to: at(1, h), width: .10, depth: .10, color: '#5d6554' });
      beams.push({ from: at(0, .16), to: at(1, FENCE_TOP), width: .08, depth: .08, color: '#5d6554' });
    }
  }
  return [wall.mesh(false), wire.mesh(true)];
}

/** Static terrain-seated world content. Register obstacles with both Rapier and the route obstacle field. */
export class BackhillTrail {
  readonly group = new T.Group();
  readonly obstacles: Obstacle[] = [];
  readonly layout: Layout;
  readonly signs: BackhillReading[];
  constructor(context: CampusStructure['context'], terrain: Terrain) {
    const height: HeightAt = (x, z) => terrain.heightAt(x, z);
    this.layout = planBackhillLayout(context.roads);
    this.signs = readings(this.layout, height);
    const beams: Beam[] = [];
    this.group.name = 'Backhill trail';
    this.group.add(...buildBoundary(this.layout, height, beams, this.obstacles));
    this.group.add(buildSigns(this.layout, this.signs, beams, this.obstacles, height), uprightAndRailMesh(beams));
    const trails = context.roads.filter(r => r.id === 'osm-1000206349' || r.id === 'osm-263083090');
    const clearSigns = this.layout.signs.flatMap(s => [s.position, s.approach]);
    const segments = this.layout.barriers.map(s => [s.a, s.b] as const);
    const plants = planTrailVegetation(trails, context, clearSigns, (x, z) => terrain.surfaceAt(x, z)?.height, undefined, segments);
    const foliage = buildTrailVegetation(plants);
    this.group.add(foliage);
    this.obstacles.push(...artObstacles(foliage));
  }
}
