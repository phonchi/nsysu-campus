import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { AnimationMixer, Bone, Box3, LoopOnce, Mesh, Quaternion, SkinnedMesh, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { loadRideAsset } from '../tools/ride-assets';

const directory = 'public/models/characters';
const models = [
  'student-f.glb', 'student-m.glb',
  ...readdirSync(directory).filter(file => /^npc-.*\.glb$/.test(file)).sort(),
];
const originalClips = [
  'Idle', 'Walk', 'Run', 'Jump', 'Wave', 'Talk', 'Sit', 'Bow', 'ThumbsUp', 'Clap',
  'Swim', 'Tread', 'PaddleStand', 'PaddleSit',
];
const poses = ['SitGround', 'Lie'] as const;

it.each(models)('%s keeps the original clips and has two grounded breathing loops', async file => {
  const { scene, animations } = await loadRideAsset(join(directory, file));
  expect(animations.map(clip => clip.name).sort()).toEqual([...originalClips, ...poses].sort());

  const bones: Bone[] = [], meshes: Mesh[] = [];
  scene.traverse(node => {
    if (node instanceof Bone) bones.push(node);
    if (node instanceof Mesh) meshes.push(node);
  });
  expect(meshes.some(mesh => mesh instanceof SkinnedMesh)).toBe(true);
  const joint = (name: string) => {
    const bone = bones.find(node => node.name === name);
    if (!bone) throw new Error(`${file} missing joint ${name}`);
    return bone;
  };
  const hips = joint('Hips'), head = joint('Head'), feet = [joint('FootL'), joint('FootR')];
  // Dominant skin weights identify the two shoes and the dressed pelvis.
  const contactGroups = new Map<Mesh, string[]>();
  for (const mesh of meshes) {
    if (!(mesh instanceof SkinnedMesh)) continue;
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    contactGroups.set(mesh, Array.from({ length: skinIndex.count }, (_, i) => {
      let strongest = 0;
      for (let j = 1; j < 4; j++) if (skinWeight.getComponent(i, j) > skinWeight.getComponent(i, strongest)) strongest = j;
      return mesh.skeleton.bones[skinIndex.getComponent(i, strongest)].name;
    }));
  }
  const knees = [joint('LowerLegL'), joint('LowerLegR')];
  const up = new Vector3(0, 1, 0);
  const position = (b: Bone) => b.getWorldPosition(new Vector3());
  const mixer = new AnimationMixer(scene);
  // Keep the asset's +Z-facing frame (the runtime later turns the model by π).
  scene.updateMatrixWorld(true);
  const roots = scene.children.map(node => ({ node, rest: node.matrixWorld.clone() }));
  const point = new Vector3();

  for (const name of poses) {
    const clip = animations.find(clip => clip.name === name)!;
    expect(clip.duration).toBeGreaterThan(0);
    const action = mixer.clipAction(clip).setLoop(LoopOnce, 1);
    action.clampWhenFinished = true; // Evaluate the authored last frame, before it wraps.
    action.play();
    const frames = Math.ceil(clip.duration * 24);
    const times = new Set<number>([0, clip.duration]);
    for (let i = 1; i < frames; i++) times.add(clip.duration * i / frames);
    for (const track of clip.tracks) for (const time of track.times) times.add(time);

    const skinBounds = new Box3(), joints = new Box3();
    let hipsMinY = Infinity, hipsMaxY = -Infinity, maxMotion = 0;
    let shortestForwardFoot = Infinity, shortestBackwardHead = Infinity;
    let highestKnee = -Infinity, widestAnkle = -Infinity, kneeSpread = Infinity, maxSpineTilt = 0;
    let lowestShoe = Infinity, highestSeatGap = -Infinity;
    const rotation = new Quaternion();
    let firstPose: { position: Vector3; rotation: Quaternion }[] = [];
    for (const time of [...times].sort((a, b) => a - b)) {
      mixer.setTime(time);
      scene.updateMatrixWorld(true);
      for (const { node, rest } of roots) expect(node.matrixWorld.elements).toEqual(rest.elements);
      if (time === 0) firstPose = bones.map(bone => ({
        position: bone.getWorldPosition(new Vector3()),
        rotation: bone.getWorldQuaternion(new Quaternion()).normalize(),
      }));
      for (const [index, bone] of bones.entries()) {
        bone.getWorldPosition(point);
        joints.expandByPoint(point);
        const displacement = firstPose[index].position.distanceTo(point);
        maxMotion = Math.max(maxMotion, displacement);
        if (time === clip.duration) {
          const seam = `${name} seam at ${bone.name}`;
          expect(displacement, seam).toBeLessThan(0.0001);
          bone.getWorldQuaternion(rotation).normalize();
          expect(firstPose[index].rotation.angleTo(rotation), seam).toBeLessThan(0.0001);
        }
      }
      hips.getWorldPosition(point);
      hipsMinY = Math.min(hipsMinY, point.y);
      hipsMaxY = Math.max(hipsMaxY, point.y);
      const hipsZ = point.z;
      shortestBackwardHead = Math.min(shortestBackwardHead, hipsZ - head.getWorldPosition(point).z);
      for (const foot of feet) shortestForwardFoot = Math.min(shortestForwardFoot, foot.getWorldPosition(point).z - hipsZ);
      if (name === 'SitGround') {
        const pelvis = position(hips);
        const spine = position(head).sub(pelvis);
        maxSpineTilt = Math.max(maxSpineTilt, spine.angleTo(up) * 180 / Math.PI);
        for (const [i, knee] of knees.entries()) {
          const side = i === 0 ? 1 : -1;
          const k = position(knee), ankle = position(feet[i]);
          highestKnee = Math.max(highestKnee, k.y);
          kneeSpread = Math.min(kneeSpread, side * (k.x - pelvis.x));
          widestAnkle = Math.max(widestAnkle, side * (ankle.x - pelvis.x));
        }
      }
      let seatBottom = Infinity;
      for (const mesh of meshes) {
        const groups = contactGroups.get(mesh);
        if (mesh instanceof SkinnedMesh) mesh.skeleton.update();
        for (let vertex = 0; vertex < mesh.geometry.attributes.position.count; vertex++) {
          mesh.getVertexPosition(vertex, point).applyMatrix4(mesh.matrixWorld);
          skinBounds.expandByPoint(point);
          if (name === 'SitGround') {
            const group = groups?.[vertex];
            if (group === 'FootL' || group === 'FootR') lowestShoe = Math.min(lowestShoe, point.y);
            if (group === 'Hips' || group === 'UpperLegL' || group === 'UpperLegR') seatBottom = Math.min(seatBottom, point.y);
          }
        }
      }
      highestSeatGap = Math.max(highestSeatGap, seatBottom);
    }
    if (process.env.HABBIT_POSE_METRICS) console.log('POSE_METRICS', JSON.stringify({
      model: file, pose: name, samples: times.size, hipsMinY, hipsMaxY,
      boneMinY: joints.min.y, boneMaxY: joints.max.y,
      ...(name === 'SitGround' ? { highestKnee, kneeSpread, widestAnkle, maxSpineTilt, lowestShoe, highestSeatGap } : {}),
      meshMin: skinBounds.min.toArray(), meshMax: skinBounds.max.toArray(),
    }));
    expect(maxMotion, `${name} breathing`).toBeGreaterThan(0.0001);
    expect(joints.min.y, `${name} lowest joint`).toBeGreaterThanOrEqual(-0.02);
    expect(skinBounds.min.y, `${name} lowest vertex`).toBeGreaterThanOrEqual(-0.02);
    expect(shortestForwardFoot, `${name} feet in front of hips`).toBeGreaterThan(0);
    if (name === 'SitGround') {
      expect(hipsMinY, 'pelvis above floor').toBeGreaterThan(0);
      expect(hipsMaxY, 'seated pelvis').toBeLessThanOrEqual(.2);
      expect(highestKnee, 'knees low').toBeLessThan(.35);
      expect(kneeSpread, 'knees open to both sides').toBeGreaterThan(.15);
      expect(widestAnkle, 'both feet cross the midline').toBeLessThan(0);
      expect(maxSpineTilt, 'upright spine').toBeLessThanOrEqual(20);
      expect(lowestShoe, 'no shoe below the floor tolerance').toBeGreaterThanOrEqual(-.02);
      expect(highestSeatGap, 'dressed pelvis in ground contact throughout').toBeLessThanOrEqual(.02);
    } else {
      expect(joints.max.y, 'supine skeleton').toBeLessThanOrEqual(0.35);
      expect(shortestBackwardHead, 'supine head behind hips').toBeGreaterThan(0);
    }
    action.stop();
  }
  mixer.uncacheRoot(scene);
});
