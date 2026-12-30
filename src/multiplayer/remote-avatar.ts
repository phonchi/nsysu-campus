import * as T from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { cloneCharacterMaterial } from '../world/npc';
import { addOutlines } from '../render/outline';
import { configureCharacterCoverage } from '../render/character-surface';
import { toonify } from '../render/toon';
import { resolveAvatarClips, ONE_SHOT, type AvatarState } from '../walk/avatar-clips';
import { attachPaddle } from '../walk/watercraft';
import { PALETTES, recolor } from '../walk/player-look';
import { ChairPose, type Seat } from '../world/seats';
import type { GestureId, Profile, Sample } from './protocol';

type Body = Profile['body'];
type Character = { scene: T.Object3D; animations: T.AnimationClip[] };
type CharacterLoader = (body: Body) => Promise<Character>;
type Palette = { users: number; maps: Map<T.Texture, T.Texture> };
interface Source {
  users: number;
  ready: Promise<Character>;
  palettes: Map<number, Palette>;
  textures: Set<T.Texture>;
}

function skeletons(model: T.Object3D) {
  const owned = new Set<T.Skeleton>();
  model.traverse(node => { if (node instanceof T.SkinnedMesh) owned.add(node.skeleton); });
  return owned;
}

/** Textures collected from the original GLB exclude the campus-wide ramp added by toonify(). */
function disposeSource(source: Source, scene: T.Object3D) {
  const geometries = new Set<T.BufferGeometry>(), materials = new Set<T.Material>();
  scene.traverse(node => {
    if (!(node instanceof T.Mesh)) return;
    geometries.add(node.geometry);
    for (const material of [node.material].flat()) materials.add(material);
  });
  for (const item of [...skeletons(scene), ...geometries, ...materials, ...source.textures]) item.dispose();
}

function makeFigure(source: Character, profile: Profile, palette: Palette) {
  const model = cloneSkinned(source.scene);
  model.rotation.y = Math.PI; // The student rigs face +Z; locomotion yaw uses -Z.
  const owned = new Map<T.Material, T.Material>();
  function material(original: T.Material) {
    let copy = owned.get(original);
    if (!copy) {
      copy = cloneCharacterMaterial(original);
      owned.set(original, copy);
      configureCharacterCoverage(copy);
    }
    return copy;
  }
  const bones = skeletons(model);
  const mixer = new T.AnimationMixer(model);
  function dispose() {
    mixer.stopAllAction();
    mixer.uncacheRoot(model);
    model.removeFromParent();
    for (const skeleton of bones) skeleton.dispose();
    for (const copy of owned.values()) copy.dispose();
  }
  try {
    model.traverse(node => {
      if (!(node instanceof T.Mesh)) return;
      node.material = Array.isArray(node.material) ? node.material.map(material) : material(node.material);
      node.castShadow = false;
    });
    // Repaint each unique source atlas only once, even when several meshes use
    // the same material. The per-peer materials keep their own shader hooks.
    const originals = new Map<T.Texture, T.Material>();
    for (const [original, copy] of owned) {
      const map = (original as T.MeshToonMaterial).map;
      if (map?.image && !palette.maps.has(map)) originals.set(map, copy);
    }
    if (originals.size) {
      const swatches = new T.Mesh(undefined, [...originals.values()]);
      try {
        recolor(swatches, PALETTES[profile.body][profile.palette].look, false);
      } finally {
        // Also capture partially generated textures if canvas allocation failed.
        for (const [map, copy] of originals) {
          const next = (copy as T.MeshToonMaterial).map;
          if (next && next !== map) palette.maps.set(map, next);
        }
        swatches.geometry.dispose();
      }
    }
    for (const [original, copy] of owned) {
      const map = (original as T.MeshToonMaterial).map;
      if (map && palette.maps.has(map)) (copy as T.MeshToonMaterial).map = palette.maps.get(map)!;
    }
    // Add hulls after cloning. Each skinned hull binds to this peer's skeleton,
    // sharing geometry and the global outline material without owning either.
    addOutlines(model, 'character');
    const actions = new Map<string, T.AnimationAction>();
    for (const [state, clip] of resolveAvatarClips(source.animations)) actions.set(state, mixer.clipAction(clip));
    const palm = (side: string) => model.getObjectByName('Palm.' + side) ??
      model.getObjectByName('Palm' + side) ?? model.getObjectByName('Palm_' + side);
    return { model, mixer, actions, bones, hips: model.getObjectByName('Hips'), left: palm('L'), right: palm('R'),
      origin: model.position.clone(), dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

type Figure = ReturnType<typeof makeFigure>;
interface Lease {
  ready: Promise<Figure | undefined>;
  active(): boolean;
  release(): void;
}

export interface RemoteAvatarResources {
  readonly mixers: number;
  readonly skeletons: number;
  readonly paletteTextures: number;
  readonly sourceLeases: number;
}

/** A retained QA reader only needs the two ownership registries, never the room or GLB loader. */
function resourceReader(leases: ReadonlyMap<() => void, Figure | undefined>, sources: ReadonlyMap<Body, Source>) {
  return (): RemoteAvatarResources => {
    let mixers = 0, paletteTextures = 0;
    const bones = new Set<T.Skeleton>();
    for (const figure of leases.values()) {
      if (!figure) continue; // The GLB is still loading.
      mixers++;
      for (const skeleton of figure.bones) bones.add(skeleton);
    }
    for (const source of sources.values()) {
      for (const palette of source.palettes.values()) paletteTextures += palette.maps.size;
    }
    return Object.freeze({ mixers, skeletons: bones.size, paletteTextures, sourceLeases: leases.size });
  };
}

/** Owns GLB geometry and repainted atlases while peers of that body/palette exist. */
export class RemoteAvatarAssets {
  private readonly sources = new Map<Body, Source>();
  private readonly leases = new Map<() => void, Figure | undefined>();
  readonly resources = resourceReader(this.leases, this.sources);
  private closed = false;
  private readonly load: CharacterLoader;
  constructor(load: CharacterLoader) { this.load = load; }

  private source(body: Body): Source {
    const cached = this.sources.get(body);
    if (cached) return cached;
    const textures = new Set<T.Texture>();
    const ready = (async () => {
      const character = await this.load(body);
      character.scene.traverse(node => {
        if (!(node instanceof T.Mesh)) return;
        for (const material of [node.material].flat()) {
          for (const value of Object.values(material)) if (value instanceof T.Texture) textures.add(value);
        }
      });
      toonify(character.scene);
      return character;
    })();
    const source = {users: 0, ready, palettes: new Map<number, Palette>(), textures};
    this.sources.set(body, source);
    return source;
  }

  acquire(profile: Profile): Lease {
    if (this.closed) throw new Error('Remote avatar assets are closed');
    const {body, palette: index} = profile, source = this.source(body);
    const palette = source.palettes.get(index) ?? {users: 0, maps: new Map<T.Texture, T.Texture>()};
    source.palettes.set(index, palette);
    source.users++;
    palette.users++;
    const release = () => {
      const figure = this.leases.get(release);
      if (!this.leases.delete(release)) return;
      figure?.dispose();
      if (--palette.users === 0) {
        for (const texture of palette.maps.values()) texture.dispose();
        source.palettes.delete(index);
      }
      if (--source.users === 0) {
        this.sources.delete(body);
        void source.ready.then(s => disposeSource(source, s.scene), () => {});
      }
    };
    this.leases.set(release, undefined);
    const ready = source.ready.then(character => {
      if (!this.leases.has(release)) return;
      const figure = makeFigure(character, profile, palette);
      this.leases.set(release, figure);
      return figure;
    });
    return {ready, active: () => this.leases.has(release), release};
  }

  dispose() {
    this.closed = true;
    for (const release of this.leases.keys()) release();
  }
}

const gestures = new Set<string>(['wave', 'bow', 'thumbsUp', 'clap']);
export type RemoteVehicleKind = 'bike' | 'sup' | 'kayak' | 'sail';
type CraftKind = 'sup' | 'kayak';
type CloneProp<K extends RemoteVehicleKind> = (kind: K) => T.Object3D | undefined;

/** A local asset provider returns a detached node clone. Its shared GPU resources stay with the campus. */
function borrowProp<K extends RemoteVehicleKind>(clone: CloneProp<K>, kind: K): T.Object3D | undefined {
  let copy: T.Object3D | undefined;
  try { copy = clone(kind); } catch { return; }
  if (!copy || copy.parent) return;
  copy.visible = true;
  copy.traverse(node => { node.castShadow = false; });
  return copy;
}

function vehicleFor(sample: Sample): RemoteVehicleKind | undefined {
  switch (sample.mode) {
    case 'bike': case 'sup': case 'kayak': case 'sail': return sample.mode;
    case 'watercraft':
      if (sample.anim === 'paddleSit') return 'kayak';
      if (sample.anim === 'paddleStand') return 'sup';
  }
}

function poseClip(sample: Sample, vehicle?: RemoteVehicleKind): string {
  if (vehicle === 'bike') return 'ride';
  if (vehicle === 'sup') return 'paddleStand';
  if (vehicle === 'kayak') return 'paddleSit';
  if (vehicle === 'sail') return 'sit';
  switch (sample.mode) {
    case 'rescue': return 'tread';
    case 'swim': return sample.anim === 'swim' ? 'swim' : 'tread';
    case 'exercise':
      if (sample.anim === 'ride' || sample.anim === 'sit') return 'ride';
      return sample.anim === 'run' ? 'run' : 'idle';
    case 'walk': return gestures.has(sample.anim) ? 'idle' : sample.anim;
    default: return 'idle';
  }
}

/** The world and input remain local. This object owns only presentation of one room member. */
/** The registered seat at a sample's position; undefined when this client does not know one there. */
export type SeatLookup = (p: readonly [number, number, number]) => Seat | undefined;

export class RemoteAvatar {
  readonly root = new T.Group();
  private readonly assets: RemoteAvatarAssets;
  private lease?: Lease;
  private profileKey = '';
  private loading?: Promise<void>;
  private figure?: Figure;
  private headBone?: T.Object3D;
  /** v22 節慶: where a hat goes; undefined while the figure is not drawn. */
  get head() { return this.root.visible && this.figure ? this.headBone ??= this.figure.model.getObjectByName('Head') : undefined; }
  private current?: T.AnimationAction;
  private currentState?: string;
  private fallback?: T.Mesh<T.CapsuleGeometry, T.MeshBasicMaterial>;
  private readonly samples: Sample[] = [];
  private offset = Infinity;
  private epoch = -1;
  private eventSeq = 0;
  private gesturePlayback?: { id: GestureId; elapsed: number; started: boolean };
  private disposed = false;
  private inTransit = false;
  private readonly cloneVehicle?: CloneProp<RemoteVehicleKind>;
  private readonly clonePaddle?: CloneProp<CraftKind>;
  private vehicle?: T.Group;
  private paddle?: T.Object3D;
  private kind?: RemoteVehicleKind;
  private retryVehicleAt = 0;
  private retryPaddleAt = 0;
  /** Seated pelvis height of this figure on the Sit clip; the sender lowered its root by the same amount. */
  private helmOffset?: number;
  private sitSeconds = 0;
  /** Contact correction of a teammate on a bench or chair, the same one the local player and the NPCs use. */
  private chair?: ChairPose;
  private held?: { at: string; seconds: number; kept?: boolean };
  private readonly seatPoint = new T.Vector3();
  private chairSeat?: { key: string; seat: Seat };
  private readonly seatAt?: SeatLookup;
  // bicycle.glb saddle marker, plus the same 7 cm pelvis clearance as RideRig.
  private readonly seatTarget = new T.Vector3(0, .815, .02);
  private readonly hipPoint = new T.Vector3();

  constructor(assets: RemoteAvatarAssets, cloneVehicle?: CloneProp<RemoteVehicleKind>, clonePaddle?: CloneProp<CraftKind>, seatAt?: SeatLookup) {
    this.seatAt = seatAt;
    this.assets = assets;
    this.cloneVehicle = cloneVehicle;
    this.clonePaddle = clonePaddle;
  }

  setProfile(profile: Profile): Promise<void> {
    const key = profile.body + ':' + profile.palette;
    if (this.disposed || key === this.profileKey) return this.loading ?? Promise.resolve();
    // Keep the source referenced while switching palettes on the same body.
    const next = this.assets.acquire(profile);
    this.clearFigure();
    this.lease = next;
    this.profileKey = key;
    this.loading = next.ready.then(figure => {
      if (!figure || !next.active() || this.lease !== next || this.disposed) return;
      this.figure = figure;
      this.root.add(figure.model);
    }).catch(() => {
      if (!next.active() || this.lease !== next || this.disposed) return;
      next.release();
      this.lease = undefined;
      const color = PALETTES[profile.body][profile.palette].look.top;
      this.fallback = new T.Mesh(new T.CapsuleGeometry(.24, 1.05, 3, 8), new T.MeshBasicMaterial({color}));
      this.fallback.position.y = .77;
      this.root.add(this.fallback);
    });
    return this.loading;
  }

  push(epoch: number, samples: readonly Sample[], receivedAt: number) {
    if (this.disposed || epoch < this.epoch || (this.inTransit && epoch === this.epoch) || !samples.length) return;
    if (epoch !== this.epoch) {
      this.epoch = epoch;
      this.inTransit = false;
      this.resetPlayback();
    }
    let accepted = false;
    for (const sample of samples) {
      const last = this.samples.at(-1);
      if (last) {
        const deltaMs = sample.t - last.t;
        if (deltaMs <= 0) continue;
        const distance = Math.hypot(sample.p[0]-last.p[0], sample.p[1]-last.p[1], sample.p[2]-last.p[2]);
        if (deltaMs > 1000 || distance > 15 * deltaMs / 1000 || sample.space !== last.space ||
            sample.floor !== last.floor || sample.building !== last.building || sample.mode !== last.mode) this.resetInterpolation();
      }
      if (!this.samples.length) {
        this.root.position.fromArray(sample.p);
        this.root.rotation.y = sample.yaw;
      }
      this.samples.push(sample);
      accepted = true;
    }
    if (accepted) {
      // Use the newest sample in the packet, even for batches. A late packet
      // must not wind the playhead back. Clocks need not have the same origin.
      this.offset = Math.min(this.offset, receivedAt - this.samples.at(-1)!.t);
      if (this.samples.length > 64) this.samples.splice(0, this.samples.length - 64);
    }
  }

  private resetInterpolation() {
    this.samples.length = 0;
    this.offset = Infinity;
  }

  private resetPlayback() {
    this.resetInterpolation();
    this.gesturePlayback = undefined;
    this.figure?.mixer.stopAllAction();
    this.current = undefined;
    this.currentState = undefined;
  }

  enterTransit(epoch: number) {
    if (this.disposed || epoch < this.epoch || (epoch === this.epoch && (this.inTransit || this.samples.length))) return;
    this.epoch = epoch;
    this.inTransit = true;
    this.root.visible = false;
    this.resetPlayback();
    this.clearVehicle();
  }

  gesture(epoch: number, eventSeq: number, gestureId: GestureId): boolean {
    if (this.disposed || this.inTransit || epoch !== this.epoch || eventSeq <= this.eventSeq) return false;
    this.eventSeq = eventSeq;
    this.gesturePlayback = { id: gestureId, elapsed: 0, started: false };
    return true;
  }

  private play(state: string, restart = false) {
    if (!this.figure) return;
    const {actions} = this.figure;
    // Both shipped student GLBs have Sit and no Ride. Avoid the local rider's IK.
    const seated = state === 'ride' || state === 'paddleSit';
    const action = actions.get(state) ?? (seated ? actions.get('sit') : undefined) ??
      (state === 'swim' ? actions.get('tread') : undefined) ?? (restart ? undefined : actions.get('idle'));
    if (!action) return;
    if (state !== this.currentState || restart) {
      if (ONE_SHOT.includes(state as AvatarState)) { action.setLoop(T.LoopOnce, 1); action.clampWhenFinished = true; }
      else { action.setLoop(T.LoopRepeat, Infinity); action.clampWhenFinished = false; }
      const old = this.current;
      action.reset().setEffectiveWeight(1).play();
      if (old && old !== action) old.crossFadeTo(action, .12, false);
      this.current = action;
      this.currentState = state;
    }
  }

  private clearVehicle() {
    // Only the cloned node tree belongs to the peer. The local campus owns its GPU resources.
    this.vehicle?.removeFromParent();
    this.vehicle?.clear();
    this.vehicle = undefined;
    this.kind = undefined;
    this.retryVehicleAt = 0;
    this.seatTarget.set(0, .815, .02);
    this.clearPaddle();
  }

  private clearPaddle() {
    this.paddle?.removeFromParent();
    this.paddle = undefined;
    this.retryPaddleAt = 0;
  }

  private presentVehicle(kind: RemoteVehicleKind | undefined, now: number) {
    if (kind !== this.kind) {
      this.clearVehicle();
      this.kind = kind;
    }
    const hasRider = !!(this.figure || this.fallback);
    if (this.vehicle) {
      this.vehicle.visible = hasRider;
      return;
    }
    if (!kind || !this.cloneVehicle || now < this.retryVehicleAt || !this.root.visible || !hasRider) return;
    this.retryVehicleAt = now + 500;
    const copy = borrowProp(this.cloneVehicle, kind);
    if (!copy) return;
    const mount = new T.Group();
    if (kind === 'sail') {
      // The sender's root is the Laser helm anchor lowered by its own seated-pelvis height
      // (WatercraftRuntime.frame, Avatar Sit). Hull centre from helm: (0.35, -0.4, -1.2) in
      // rider-local axes; the pelvis lift is added in render once the Sit pose is sampled.
      mount.position.set(.35, -.4, -1.2);
      mount.rotation.y = Math.PI;
    } else if (kind !== 'bike') {
      // WatercraftRuntime.frame sends the rendered rider root, not the higher carried capsule.
      mount.position.y = kind === 'sup' ? -.13 : -.22;
      mount.rotation.y = Math.PI;
    }
    mount.add(copy);
    this.root.add(mount);
    this.vehicle = mount;
    if (kind === 'bike') {
      const saddle = copy.getObjectByName('saddle');
      if (saddle) {
        this.root.worldToLocal(saddle.getWorldPosition(this.seatTarget));
        this.seatTarget.y += .07;
      }
    }
  }

  private presentPaddle(kind: CraftKind, now: number, figure: Figure) {
    if (!this.clonePaddle || !figure.left || !figure.right) return;
    if (!this.paddle) {
      if (now < this.retryPaddleAt) return;
      this.retryPaddleAt = now + 500;
      this.paddle = borrowProp(this.clonePaddle, kind);
      if (!this.paddle) return;
      this.root.add(this.paddle);
    }
    attachPaddle(this.paddle, figure.left, figure.right, this.root, kind);
  }

  render(now: number, dt: number, sendIntervalMs: number) {
    if (this.disposed || !this.samples.length) return;
    const target = now - this.offset - Math.max(250, 1.25 * sendIntervalMs);
    while (this.samples.length > 1 && this.samples[1].t <= target) this.samples.shift();
    const [a, b] = this.samples;
    this.root.position.fromArray(a.p);
    this.root.rotation.y = a.yaw;
    if (b && target > a.t) {
      const f = (target - a.t) / (b.t - a.t);
      this.root.position.x += (b.p[0] - a.p[0]) * f;
      this.root.position.y += (b.p[1] - a.p[1]) * f;
      this.root.position.z += (b.p[2] - a.p[2]) * f;
      const turn = b.yaw - a.yaw;
      this.root.rotation.y += Math.atan2(Math.sin(turn), Math.cos(turn)) * f;
    }
    const kind = vehicleFor(a);
    this.presentVehicle(kind, now);
    if (!this.root.visible || !this.figure) return;
    const clip = poseClip(a, kind);
    // A gesture is timed by its event and clip, independently of pose packet gaps.
    const gesture = this.gesturePlayback;
    const action = gesture && this.figure.actions.get(gesture.id);
    if (gesture && action && gesture.elapsed < action.getClip().duration) {
      if (a.mode === 'walk' && (!gesture.started || this.current !== action)) {
        this.play(gesture.id, true);
        action.time = gesture.elapsed;
        gesture.started = true;
      }
      gesture.elapsed += dt;
    } else {
      this.gesturePlayback = undefined;
    }
    this.chair?.release(); // the mixer must start from the untouched skeleton
    if (!this.gesturePlayback || a.mode !== 'walk') this.play(clip);
    this.figure.mixer.update(dt);
    const {model, origin, hips} = this.figure;
    if (kind === 'bike' && hips) {
      // Translate the animated pelvis to the saddle in rider-local coordinates.
      // Legs and arms keep the authored clip. The replicated world root stays exact.
      this.root.worldToLocal(hips.getWorldPosition(this.hipPoint));
      model.position.add(this.hipPoint.subVectors(this.seatTarget, this.hipPoint));
    } else model.position.copy(origin);
    // 'sit' is also the stand-in clip of the bike and the dinghy: only someone on foot is on a chair.
    if (!kind && a.mode === 'walk' && a.anim === 'sit' && this.currentState === 'sit') {
      const seat = this.seatFor(a);
      const chair = this.chair ??= new ChairPose(model, this.root), at = `${this.chairSeat!.key}:${a.yaw}`;
      // Solve while the cross-fade into Sit and the last step last; then hold the result.
      if (this.held?.at !== at) this.held = { at, seconds: 0 };
      this.held.seconds += dt;
      if (this.held.kept) chair.reapply();
      else {
        chair.apply(seat, seat.foot, (_x, _z, y) => y);
        if (this.held.seconds > .5 && this.root.position.distanceToSquared(this.seatPoint.fromArray(a.p)) < 1e-6) { chair.keep(); this.held.kept = true; }
      }
    } else this.held = undefined;
    if (kind === 'sup' || kind === 'kayak') this.presentPaddle(kind, now, this.figure);
    if (kind !== 'sail') this.sitSeconds = 0;
    if (kind === 'sail' && this.vehicle) {
      // Measure only once the 0.12 s cross-fade into Sit has settled; a blended walk/stand
      // pose would leave the hull floating. Until then use the shipped bodies' typical lift.
      this.sitSeconds = this.currentState === 'sit' ? this.sitSeconds + dt : 0;
      if (this.helmOffset === undefined && this.sitSeconds >= .25)
        this.helmOffset = new ChairPose(model, this.root).seatedContactOffset();
      this.vehicle.position.y = (this.helmOffset ?? .28) - .4;
    }
  }

  private seatFor(a: Sample): Seat {
    const key = a.p.join();
    if (this.chairSeat?.key !== key) {
      const seat = this.seatAt?.(a.p) ?? { id: '', foot: new T.Vector3(...a.p),
        spec: { foot: [a.p[0], a.p[2]] as [number, number], y: a.p[1], yaw: a.yaw, pose: 'chair' as const, surfaceHeight: .475, approachRadius: 1 } };
      this.chairSeat = { key, seat };
    }
    return this.chairSeat.seat;
  }

  private clearFigure() {
    this.chair?.dispose();
    this.chair = undefined;
    this.held = this.headBone = undefined;
    this.clearPaddle();
    this.helmOffset = undefined;
    this.sitSeconds = 0;
    this.current = undefined;
    this.currentState = undefined;
    this.figure = undefined;
    this.lease?.release();
    this.lease = undefined;
    this.loading = undefined;
    if (this.fallback) {
      this.fallback.removeFromParent();
      this.fallback.geometry.dispose();
      this.fallback.material.dispose();
      this.fallback = undefined;
    }
  }

  dispose() {
    this.disposed = true;
    this.clearFigure();
    this.clearVehicle();
    this.resetPlayback();
    this.root.removeFromParent();
  }
}
