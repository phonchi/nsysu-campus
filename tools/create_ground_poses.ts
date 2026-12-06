// Usage: tsx tools/create_ground_poses.ts [--skirt] fresh-v4.glb [...]
// Append after meshopt so pose changes preserve the shipped meshes, atlas and older tracks.
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { Bone, MathUtils, Quaternion, SkinnedMesh, Vector3 } from 'three';
import { loadRideAsset } from './ride-assets.ts';

const vec = (x: number, y: number, z: number) => new Vector3(x, y, z);
const world = (b: Bone) => b.getWorldPosition(new Vector3());
const orientation = (b: Bone) => b.getWorldQuaternion(new Quaternion()).normalize();
function worldRotation(b: Bone, rotation: Quaternion) {
  const parent = b.parent!.getWorldQuaternion(new Quaternion()).normalize();
  b.quaternion.copy(parent.invert().multiply(rotation)).normalize();
}
function turn(b: Bone, rotation: Quaternion) {
  worldRotation(b, rotation.clone().multiply(orientation(b)));
}
const pitch = (degrees: number) => new Quaternion().setFromAxisAngle(vec(1, 0, 0), MathUtils.degToRad(degrees));
function place(b: Bone, p: Vector3) { b.position.copy(b.parent!.worldToLocal(p.clone())); }
function aim(b: Bone, from: Vector3, to: Vector3) {
  turn(b, new Quaternion().setFromUnitVectors(from.normalize(), to.normalize()));
}

async function appendPoses(file: string, skirt: boolean) {
  const bytes = readFileSync(file);
  const jsonLength = bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString());
  if (doc.animations.some((a: { name: string }) => ['Lie', 'SitGround'].includes(a.name))) {
    throw new Error('Expected a freshly exported character without ground poses: ' + file);
  }
  const binary = [bytes.subarray(28 + jsonLength)];
  let size = binary[0].length;
  function accessor(type: string, values: number[], width: number) {
    const data = Buffer.from(Float32Array.from(values).buffer);
    const bufferView = doc.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: data.length }) - 1;
    binary.push(data);
    size += data.length;
    const range = type === 'SCALAR' ? { min: [values[0]], max: [values.at(-1)] } : {};
    return doc.accessors.push({ bufferView, componentType: 5126, type, count: values.length / width, ...range }) - 1;
  }

  const { scene } = await loadRideAsset(file);
  const bones = new Map<string, Bone>();
  scene.traverse(node => { if (node instanceof Bone) bones.set(node.userData.name, node); });
  const bone = (name: string) => {
    const b = bones.get(name);
    if (!b) throw new Error('Missing ' + name + ' in ' + file);
    return b;
  };
  const rest = new Map([...bones.values()].map(b => [b, {
    p: b.position.clone(), q: b.quaternion.clone(), s: b.scale.clone(), wp: world(b), wq: orientation(b),
  }]));
  const hips = bone('Hips'), body = bone('Body');
  const unit = rest.get(hips)!.wp.distanceTo(rest.get(bone('Head'))!.wp) / .69;
  // Fitted clothes and the backpack are part of the original skin. Use the actual
  // supporting vertices on this character when settling pelvis, back and heels.
  const groups = new Map<string, [SkinnedMesh, number][]>();
  scene.traverse(mesh => {
    if (!(mesh instanceof SkinnedMesh)) return;
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i = 0; i < skinIndex.count; i++) {
      let k = 0;
      for (let j = 1; j < 4; j++) if (skinWeight.getComponent(i, j) > skinWeight.getComponent(i, k)) k = j;
      const key = mesh.skeleton.bones[skinIndex.getComponent(i, k)].userData.name;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push([mesh, i]);
    }
  });
  function minimum(...names: string[]) {
    scene.updateMatrixWorld(true);
    let low = Infinity;
    const p = new Vector3();
    for (const name of names) for (const [mesh, index] of groups.get(name) ?? []) {
      low = Math.min(low, mesh.getVertexPosition(index, p).applyMatrix4(mesh.matrixWorld).y);
    }
    return low;
  }
  for (const name of ['SitGround', 'Lie']) {
    const seated = name === 'SitGround';
    const channels = [], samplers = [];
    // Two quiet seconds per inhalation/exhalation. A cosine sampled at eighths has
    // eased turning points and exactly matching end poses.
    const times = Array.from({ length: 9 }, (_, i) => i * .5);
    const input = accessor('SCALAR', times, 1);
    const keyed = new Map<Bone, { translation: number[], rotation: number[], scale: number[] }>();
    for (const b of bones.values()) keyed.set(b, { translation: [], rotation: [], scale: [] });
    let pelvisHeight = 0, waistAngle = 0, chestPitch = seated ? 12 : -94;
    // Settle the dressed pelvis after folding the thighs. A trial at t=0
    // measures the trouser seat before writing the nine animation samples.
    let seatLift: number | undefined;
    for (const t of seated ? [0, ...times] : times) {
      for (const [b, base] of rest) { b.position.copy(base.p); b.quaternion.copy(base.q); b.scale.copy(base.s); }
      const breath = (1 - Math.cos(t * Math.PI / 2)) / 2;
      // The skirt follows Hips. Tip its hem along the thighs and let the lower
      // back open independently. The body root remains above the player's feet.
      turn(body, pitch(-78));
      const hipPitch = seated && !skirt ? -32 : skirt ? -93 : -86;
      turn(hips, pitch(hipPitch + 78));
      place(body, world(body).sub(world(hips)));
      const abdomen = bone('Abdomen'), torso = bone('Torso');
      if (skirt) {
        // The model has a closed skirt rigid to Hips. Flatten its depth as the
        // fabric rests on the thighs. Counter-scale at the next joint before
        // rotating the chest so the rest of the character keeps its proportions.
        // Equal sagittal scales commute with the spine's pitch.
        hips.scale.y *= .68;
        hips.scale.z *= .68;
        abdomen.scale.y /= .68;
        abdomen.scale.z /= .68;
      }
      const spine = (angle: number) => {
        abdomen.quaternion.copy(rest.get(abdomen)!.q);
        torso.quaternion.copy(rest.get(torso)!.q);
        if (skirt) place(abdomen, world(hips).add(vec(0, seated ? .051 : .011, seated ? -.035 : -.095).multiplyScalar(unit)));
        turn(abdomen, pitch(angle - hipPitch));
        turn(torso, pitch(chestPitch - angle + breath * 1.25));
      };
      spine(seated ? 16 : -65);
      if (t === 0) pelvisHeight = .002 - minimum('Hips');
      place(body, world(body).add(vec(0, pelvisHeight + (seatLift ?? 0), 0)));
      if (t === 0 && !seated) {
        // A backpack is rigid to the torso, while hair is attached to the head.
        // Recline until either support meets the floor.
        // Two independent angles let both the back (or backpack) and the
        // back of the head rest against the ground across different outfits.
        let flat = -98, raised = -82;
        for (let tilt = 0; tilt < 7; tilt++) {
          chestPitch = (flat + raised) / 2;
          let low = -100, high = 0;
          for (let step = 0; step < 11; step++) {
            const mid = (low + high) / 2;
            spine(mid);
            if (minimum('Head', 'Torso', 'Abdomen') > .002) high = mid;
            else low = mid;
          }
          waistAngle = high;
          spine(waistAngle);
          if (minimum('Head') < minimum('Torso')) flat = chestPitch;
          else raised = chestPitch;
        }
      }
      spine(seated ? 16 : waistAngle);
      turn(bone('Neck'), pitch(seated ? -6 : 0));
      for (const [side, sign] of [['L', 1], ['R', -1]] as const) {
        const leg = bone('UpperLeg.' + side), shin = bone('LowerLeg.' + side);
        const foot = bone('Foot.' + side), pole = bone('PoleTarget.' + side);
        // These shoes are rigged to independent foot controls. Set their
        // orientation first to determine how high the bound ankle sits above the heel.
        const ankleOffset = vec(0, .085, .019).multiplyScalar(unit);
        const shinVector = rest.get(foot)!.wp.clone().add(ankleOffset).sub(rest.get(shin)!.wp);
        // Turn the instep toward the opposite knee and rest the outer edge on the floor.
        const footTurn = seated
          ? new Quaternion().setFromAxisAngle(vec(0, 1, 0), -sign * Math.PI * .48)
            .multiply(new Quaternion().setFromAxisAngle(vec(0, 0, 1), -sign * .85))
          : pitch(-72);
        worldRotation(foot, footTurn.clone().multiply(rest.get(foot)!.wq));
        ankleOffset.applyQuaternion(footTurn);
        const ankleY = world(foot).y + ankleOffset.y - minimum(foot.userData.name) + .002;
        const kneeY = seated ? .163 * unit : Math.max(ankleY, world(leg).y) - .021 * unit;
        const direct = (length: number, rise: number, spread: number) => {
          const forward = Math.sqrt(Math.max(0, length * length - rise * rise));
          return vec(sign * spread, 0, 1).normalize().multiplyScalar(forward).add(vec(0, rise, 0));
        };
        const thigh = world(shin).sub(world(leg));
        const thighTarget = direct(thigh.length(), kneeY - world(leg).y, seated ? .86 : .11);
        // A little fore-aft stagger makes room for both shoes at the crossing.
        const shinTarget = seated
          ? vec(-sign, 0, side === 'L' ? .48 : .02).normalize()
            .multiplyScalar(Math.sqrt(shinVector.lengthSq() - (ankleY - kneeY) ** 2))
            .add(vec(0, ankleY - kneeY, 0))
          : undefined;
        aim(leg, thigh, thighTarget.clone());
        if (shinTarget) {
          // Aim the kneecap away from the folding calf. The thigh's roll also
          // orients the bound trouser leg before the knee hinge is flexed.
          const axis = thighTarget.clone().normalize();
          const cap = vec(0, 0, 1).applyQuaternion(orientation(leg).multiply(rest.get(leg)!.wq.clone().invert()))
            .projectOnPlane(axis).normalize();
          const outward = shinTarget.clone().negate().projectOnPlane(axis).normalize();
          const roll = Math.atan2(axis.dot(cap.clone().cross(outward)), cap.dot(outward));
          turn(leg, new Quaternion().setFromAxisAngle(axis, roll));
        }
        const shinDelta = orientation(shin).multiply(rest.get(shin)!.wq.clone().invert());
        aim(shin, shinVector.clone().applyQuaternion(shinDelta), shinTarget ?? direct(shinVector.length(), ankleY - world(shin).y, .08));
        const ankleNow = shinVector.applyQuaternion(orientation(shin).multiply(rest.get(shin)!.wq.clone().invert())).add(world(shin));
        place(foot, ankleNow.sub(ankleOffset));
        place(pole, world(shin).add(vec(0, .03 * unit, 0)));

        const upper = bone('UpperArm.' + side), lower = bone('LowerArm.' + side), palm = bone('Palm.' + side);
        // Bent elbows foreshorten the silhouette of the stylized arms. Keep
        // the exposed forearm from folding back into the short sleeve.
        if (!seated) upper.scale.multiplyScalar(.85);
        // The mitten is bound to the forearm, so solve shoulder to fingertip as a
        // two-link chain. A lateral elbow keeps the forearm outside the face.
        const shoulder = world(upper);
        // The bare-arm mesh has a long decimated strip from the sleeve to the
        // wrist. Put its hinge at the cuff, where the mesh has a ring of vertices.
        const cuffFraction = seated ? (skirt ? .97 : .74) : .68;
        const hinge = shoulder.clone().lerp(world(lower), cuffFraction);
        const armLength = shoulder.distanceTo(hinge);
        const handLength = .104 * unit * upper.scale.y;
        const fullForeLength = world(lower).distanceTo(hinge) + world(lower).distanceTo(world(palm)) + handLength;
        const goal = seated ? world(shin).add(vec(-sign * .021, .035, .01).multiplyScalar(unit))
          : world(bone('Head')).add(vec(sign * .06, -.10, -.198).multiplyScalar(unit));
        const distance = shoulder.distanceTo(goal);
        const line = goal.clone().sub(shoulder).normalize();
        // With a short sleeve, its edge and the wrist share long skin triangles.
        // Keep a slight elbow bend and tuck the proximal forearm into the sleeve.
        const foreLength = seated && !skirt
          ? Math.min(fullForeLength, Math.sqrt(distance ** 2 + armLength ** 2 - 2 * distance * armLength * Math.cos(.19)))
          : fullForeLength;
        const sleeveOverlap = fullForeLength - foreLength;
        const reach = MathUtils.clamp(distance, Math.abs(armLength - foreLength) + .001, armLength + foreLength - .001);
        const along = (reach * reach + armLength * armLength - foreLength * foreLength) / (2 * reach);
        const elbowOut = seated ? vec(sign * .48, -.70, -.56) : vec(sign, .08, -.42);
        elbowOut.addScaledVector(line, -line.dot(elbowOut)).normalize();
        const elbow = shoulder.clone().addScaledVector(line, along)
          .addScaledVector(elbowOut, Math.sqrt(Math.max(0, armLength * armLength - along * along)));
        aim(upper, world(lower).sub(shoulder), elbow.sub(shoulder));
        const pivot = shoulder.clone().lerp(world(lower), cuffFraction);
        const lowerStart = world(lower).sub(pivot);
        const foreTurn = new Quaternion().setFromUnitVectors(world(palm).sub(world(lower)).normalize(), goal.sub(pivot).normalize());
        turn(lower, foreTurn);
        const wristDirection = world(palm).sub(world(lower)).normalize();
        place(lower, lowerStart.applyQuaternion(foreTurn).add(pivot).addScaledVector(wristDirection, -sleeveOverlap));
        if (seated) {
          // Lay the fingers over the knee toward the folded shin.
          aim(palm, world(bone('Fingers.' + side)).sub(world(palm)), vec(-sign * .40, -.36, .75));
        }
      }
      if (seated && seatLift === undefined) {
        seatLift = Math.max(0, .002 - minimum('Hips', 'UpperLeg.L', 'UpperLeg.R'));
        continue;
      }
      for (const [b, track] of keyed) {
        track.translation.push(...b.position.toArray());
        track.rotation.push(...b.quaternion.toArray());
        track.scale.push(...b.scale.toArray());
      }
    }
    for (const [b, track] of keyed) for (const path of ['translation', 'rotation', 'scale'] as const) {
      const width = path === 'rotation' ? 4 : 3;
      const values = track[path];
      const base = rest.get(b)!;
      const neutral = path === 'rotation' ? base.q.toArray() : (path === 'scale' ? base.s : base.p).toArray();
      if (values.every((v, i) => Math.abs(v - neutral[i % width]) < 1e-8)) continue;
      const output = accessor(path === 'rotation' ? 'VEC4' : 'VEC3', values, width);
      const sampler = samplers.push({ input, output, interpolation: 'LINEAR' }) - 1;
      channels.push({ sampler, target: { node: doc.nodes.findIndex((n: { name: string }) => n.name === b.userData.name), path } });
    }
    doc.animations.push({ name, channels, samplers });
  }
  doc.buffers[0].byteLength = size;
  const json = Buffer.from(JSON.stringify(doc));
  const padded = Buffer.alloc((json.length + 3) & ~3, 0x20);
  json.copy(padded);
  const header = Buffer.from(bytes.subarray(0, 20)), binHeader = Buffer.from(bytes.subarray(20 + jsonLength, 28 + jsonLength));
  header.writeUInt32LE(28 + padded.length + size, 8);
  header.writeUInt32LE(padded.length, 12);
  binHeader.writeUInt32LE(size, 0);
  writeFileSync(file + '.tmp', Buffer.concat([header, padded, binHeader, ...binary]));
  renameSync(file + '.tmp', file);
}

const args = process.argv.slice(2);
const skirt = args.includes('--skirt');
for (const file of args.filter(arg => arg !== '--skirt')) await appendPoses(file, skirt);
