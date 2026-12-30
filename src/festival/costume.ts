/** v22 節慶: a hat on every head in sight (one draw call) and the snowballs people throw at each other (one more, only
 * while one flies). Nothing here is kept: each browser works from the heads it draws and the throws it hears of. */
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Theme } from './state';

export interface Head { id: string; name: string; me?: boolean; bone: T.Object3D; /** Drawn at all: not the first-person player, nor someone faded out. */ shown: boolean }
const MAX_HATS = 24, MAX_BALLS = 12;
/** All characters share one skeleton and head size: the crown is .25 m over the head bone. */
function hatGeometry(theme: Theme) {
  const list: T.BufferGeometry[] = [], add = (g: T.BufferGeometry, color: string, x = 0, y = 0, z = 0, rz = 0) => {
    const f = g.index ? g.toNonIndexed() : g; f.deleteAttribute('uv'); if (rz) f.rotateZ(rz); f.translate(x, y, z);
    const c = new T.Color(color), n = f.getAttribute('position').count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.toArray(a, i * 3);
    f.setAttribute('color', new T.BufferAttribute(a, 3)); list.push(f);
  };
  if (theme === 'newyear') {
    for (let i = 0; i < 4; i++) add(new T.CylinderGeometry(.115 - (i + 1) * .027, .115 - i * .027, .075, 12, 1, true), i % 2 ? '#fff0d0' : ['#e0463c', '#3f8fd0'][i / 2], .02, .23 + i * .075, -.02);
    add(new T.IcosahedronGeometry(.045, 1), '#ffd23f', .02, .54, -.02);
  } else {
    add(new T.TorusGeometry(.158, .04, 7, 18).rotateX(Math.PI / 2), '#fbfbf6', 0, .175, -.03);
    add(new T.CylinderGeometry(.095, .165, .13, 14, 1, true), '#d2362c', 0, .24, -.03);
    add(new T.CylinderGeometry(.05, .1, .13, 12, 1, true), '#d2362c', .035, .34, -.03, -.55);
    add(new T.CylinderGeometry(.02, .054, .13, 10, 1, true), '#c22f26', .125, .385, -.03, -1.25);
    add(new T.IcosahedronGeometry(.052, 2), '#fbfbf6', .2, .37, -.03);
  }
  const out = mergeGeometries(list, false)!; list.forEach(g => g.dispose()); return out;
}

interface Ball { by: string; at: number; p: T.Vector3; v: T.Vector3 }
export interface Hit { by: string; point: T.Vector3; head?: Head }
export class Costume {
  readonly hats: T.InstancedMesh; readonly balls: T.InstancedMesh;
  private flying: Ball[] = [];
  private readonly m = new T.Matrix4(); private readonly q = new T.Quaternion(); private readonly v = new T.Vector3(); private readonly one = new T.Vector3(1, 1, 1);
  constructor(theme: Theme) {
    this.hats = new T.InstancedMesh(hatGeometry(theme), new T.MeshStandardMaterial({ name: 'Festival hats', vertexColors: true, roughness: .9, side: T.DoubleSide }), MAX_HATS); this.hats.name = 'Festival hats';
    this.balls = new T.InstancedMesh(new T.IcosahedronGeometry(.1, 1), new T.MeshStandardMaterial({ name: 'Festival snowballs', color: '#f7fafc', emissive: '#8a98a8', roughness: .9 }), MAX_BALLS); this.balls.name = 'Festival snowballs';
    for (const x of [this.hats, this.balls]) { x.count = 0; x.visible = false; x.frustumCulled = false; x.castShadow = false; }
  }
  dress(heads: readonly Head[]) {
    let n = 0;
    for (const h of heads) { if (!h.shown || n >= MAX_HATS) continue; h.bone.updateWorldMatrix(true, false); h.bone.getWorldPosition(this.v); h.bone.getWorldQuaternion(this.q); this.hats.setMatrixAt(n++, this.m.compose(this.v, this.q, this.one)); }
    this.hats.count = n; this.hats.visible = n > 0; this.hats.instanceMatrix.needsUpdate = true;
  }
  throw(by: string, x: number, y: number, z: number, yaw: number) {
    if (this.flying.length >= MAX_BALLS) this.flying.shift();
    this.flying.push({ by, at: 0, p: new T.Vector3(x, y, z), v: new T.Vector3(-Math.sin(yaw) * 11, 2.6, -Math.cos(yaw) * 11) });
  }
  /** Moves the balls on; returns those that struck a person or the ground. */
  fly(dt: number, heads: readonly Head[], ground: (x: number, z: number) => number): Hit[] {
    const hits: Hit[] = [];
    for (let left = Math.min(dt, .1); left > 0; left -= .02) {
      const step = Math.min(left, .02);
      this.flying = this.flying.filter(b => {
        b.at += step; b.v.y -= 9.8 * step; b.p.addScaledVector(b.v, step);
        for (const h of heads) {
          if (h.id === b.by) continue;
          h.bone.getWorldPosition(this.v); const up = this.v.y - b.p.y; // the bone is at the chin: the body hangs 1.3 m below it
          if (up > -.4 && up < 1.25 && Math.hypot(this.v.x - b.p.x, this.v.z - b.p.z) < .34) { hits.push({ by: b.by, point: b.p.clone(), head: h }); return false; }
        }
        if (b.p.y > ground(b.p.x, b.p.z) + .05 && b.at < 3) return true;
        hits.push({ by: b.by, point: b.p.clone() }); return false;
      });
    }
    this.flying.forEach((b, i) => this.balls.setMatrixAt(i, this.m.makeTranslation(b.p)));
    this.balls.count = this.flying.length; this.balls.visible = this.flying.length > 0; this.balls.instanceMatrix.needsUpdate = true;
    return hits;
  }
  dispose() { for (const x of [this.hats, this.balls]) { x.removeFromParent(); x.geometry.dispose(); (Array.isArray(x.material) ? x.material : [x.material]).forEach(m => m.dispose()); x.dispose(); } }
}
