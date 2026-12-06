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
      for (const mesh of meshes) {
        if (mesh instanceof SkinnedMesh) mesh.skeleton.update();
        for (let vertex = 0; vertex < mesh.geometry.attributes.position.count; vertex++) {
          mesh.getVertexPosition(vertex, point).applyMatrix4(mesh.matrixWorld);
          skinBounds.expandByPoint(point);
        }
      }
    }
    if (process.env.HABBIT_POSE_METRICS) console.log('POSE_METRICS', JSON.stringify({
      model: file, pose: name, samples: times.size, hipsMinY, hipsMaxY,
      boneMinY: joints.min.y, boneMaxY: joints.max.y,
      meshMin: skinBounds.min.toArray(), meshMax: skinBounds.max.toArray(),
    }));
    expect(maxMotion, `${name} breathing`).toBeGreaterThan(0.0001);
    expect(joints.min.y, `${name} lowest joint`).toBeGreaterThanOrEqual(-0.02);
    expect(skinBounds.min.y, `${name} lowest vertex`).toBeGreaterThanOrEqual(-0.02);
    expect(shortestForwardFoot, `${name} feet in front of hips`).toBeGreaterThan(0);
    if (name === 'SitGround') {
      expect(hipsMaxY, 'seated pelvis').toBeLessThanOrEqual(0.2);
    } else {
      expect(joints.max.y, 'supine skeleton').toBeLessThanOrEqual(0.35);
      expect(shortestBackwardHead, 'supine head behind hips').toBeGreaterThan(0);
    }
    action.stop();
  }
  mixer.uncacheRoot(scene);
});
