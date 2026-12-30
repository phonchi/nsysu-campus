import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Plain Float32 copy: GLB attributes may be quantised or interleaved, which cannot be baked or merged. */
function decoded(a: T.BufferAttribute | T.InterleavedBufferAttribute) {
  const out = new Float32Array(a.count * a.itemSize);
  for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
  return new T.BufferAttribute(out, a.itemSize);
}

/** One mesh per material for a set of static parts, baked into the space above `roots`. Sources are left untouched.
 * `flatten` also folds untextured materials into one, with their colours as vertex colours. */
export function mergeParts(roots: readonly T.Object3D[], flatten = false): T.Mesh[] {
  const batches = new Map<T.Material, { parts: T.BufferGeometry[]; cast: boolean; receive: boolean }>();
  let flat: T.Material | undefined;
  for (const root of roots) {
    const above = new T.Matrix4(); root.updateWorldMatrix(true, true); if (root.parent) above.copy(root.parent.matrixWorld).invert();
    root.traverse(o => {
      if (!(o instanceof T.Mesh)) return;
      const source = [o.material].flat()[0] as T.MeshToonMaterial, geometry = new T.BufferGeometry(), bake = flatten && !source.map;
      for (const [name, a] of Object.entries((o.geometry as T.BufferGeometry).attributes)) if (!bake || name === 'position' || name === 'normal') geometry.setAttribute(name, decoded(a));
      const index = (o.geometry as T.BufferGeometry).index;
      geometry.setIndex(index ? Array.from(index.array) : Array.from({ length: geometry.attributes.position.count }, (_, i) => i));
      geometry.applyMatrix4(new T.Matrix4().multiplyMatrices(above, o.matrixWorld));
      let material: T.Material = source;
      if (bake) {
        const c = source.color, n = geometry.attributes.position.count, colors = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3);
        geometry.setAttribute('color', new T.BufferAttribute(colors, 3));
        if (!flat) { const m = source.clone(); m.color.set('#ffffff'); m.vertexColors = true; flat = m; }
        material = flat;
      }
      const batch = batches.get(material) ?? batches.set(material, { parts: [], cast: false, receive: false }).get(material)!;
      batch.parts.push(geometry); batch.cast ||= o.castShadow; batch.receive ||= o.receiveShadow;
    });
  }
  const out: T.Mesh[] = [];
  for (const [material, { parts, cast, receive }] of batches) {
    const geometry = mergeGeometries(parts); for (const p of parts) p.dispose();
    if (!geometry) throw new Error('mergeParts: parts with different attributes');
    geometry.computeBoundingSphere();
    const mesh = new T.Mesh(geometry, material); mesh.castShadow = cast; mesh.receiveShadow = receive; out.push(mesh);
  }
  return out;
}
