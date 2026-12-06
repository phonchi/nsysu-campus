import { Vector3 } from 'three';

/** v20 隨地坐下、躺下: lasting poses chosen from the gesture menu. The names are the avatar states and the
 * `anim` words of a multiplayer sample; they are not gestures (no gesture event, no NPC reaction). */
export type GroundPoseId = 'sitGround' | 'lie';
export const GROUND_POSES: readonly GroundPoseId[] = ['sitGround', 'lie'];
export const isGroundPose = (v: unknown): v is GroundPoseId => v === 'sitGround' || v === 'lie';

/** Body of a pose in the character's own frame, metres from the root (the capsule's footpoint, which never
 * moves): `front` toward the facing (the feet), `back` behind it (backpack when sitting, head when lying).
 * Body extents are the union of the two player bodies over the whole breathing loop, rounded outward
 * (artifacts/v20/briefs/astra-report.md): Lie head side 0.90, feet side 0.65, 0.31 to each side;
 * SitGround z −0.259…+0.294, x −0.290…+0.304 (artifacts/v21/briefs/astra-report.md).
 * `eyeHeight`/`eyeBack` are NOT what first person uses on a real model: there the eye follows the Head bone
 * every frame (HEAD_EYE_OFFSET, Avatar.eyePoint), because the two bodies differ (lying: 0.336 m vs 0.286 m).
 * They are only the stand-in for a figure without a Head bone (the capsule shown before the model loads). */
export interface GroundPoseShape {
  front: number; back: number; halfWidth: number;
  eyeHeight: number; eyeBack: number;
  pivotHeight: number; pivotBack: number;
  /** First person: where the view settles on entering, and how far up it may look (radians). */
  pitch?: number; pitchMax?: number;
}
export const GROUND_POSE_SHAPE: Record<GroundPoseId, GroundPoseShape> = {
  sitGround: { front: .30, back: .26, halfWidth: .31, eyeHeight: .79, eyeBack: -.16, pivotHeight: .7, pivotBack: 0 },
  lie: { front: .65, back: .9, halfWidth: .31, eyeHeight: .31, eyeBack: .7, pivotHeight: .5, pivotBack: .12, pitch: Math.PI / 3, pitchMax: 1.45 },
};
/** Midpoint of the two pupils in the Head bone's own (unscaled) coordinates, per player body. `Head.localToWorld`
 * of it is the eye of the current frame, whatever the clip, the facing and the breathing (astra-report.md). */
export const HEAD_EYE_OFFSET: Record<'f' | 'm', readonly [number, number, number]> = {
  f: [.000015861, .002215979, .004126945],
  m: [.000014905, .002205507, .00424545],
};

export const GROUND_POSE_TEXT = {
  sitGround: { entered: '坐在地上了；移動或再選一次就會起身。', unavailable: '這裡不能坐下', narrow: '這裡太窄，坐不下', uneven: '這裡不夠平，坐不下' },
  lie: { entered: '躺下了；移動或再選一次就會起身。', unavailable: '這裡不能躺下', narrow: '這裡太窄，躺不下', uneven: '這裡不夠平，躺不下' },
} as const;

export type PoseSpace = 'ok' | 'narrow' | 'uneven';
export interface PoseSpacePorts {
  /** Free distance of a small sphere through the collision world (walls, buildings, furniture). */
  sweep(from: Vector3, to: Vector3, radius: number): number;
  /** Walkable surface near a height; undefined where there is none (an edge, a void). */
  supportAt(x: number, z: number, referenceY: number): number | undefined;
  /** Props, trunks and fences of the obstacle field. */
  fieldClear?(a: Vector3, b: Vector3, radius: number): boolean;
}
/** Height the lying body may differ from the footpoint along its length; the clip is flat. */
export const POSE_LEVEL = .18;
const SWEEP_RADIUS = .28, SWEEP_LIFT = .12, STEP = .3;

/** Whether the body of a pose fits on the ground around `foot`, both toward the feet and toward the head. */
export function groundPoseSpace(shape: Pick<GroundPoseShape, 'front' | 'back' | 'halfWidth'>, foot: Vector3, heading: number, ports: PoseSpacePorts): PoseSpace {
  const fx = -Math.sin(heading), fz = -Math.cos(heading), r = Math.min(shape.halfWidth, SWEEP_RADIUS);
  const at = (d: number) => new Vector3(foot.x + fx * d, foot.y, foot.z + fz * d);
  const base = ports.supportAt(foot.x, foot.z, foot.y) ?? foot.y;
  const from = at(0); from.y = base + r + SWEEP_LIFT;
  for (const reach of [shape.front, -shape.back]) {
    const sign = Math.sign(reach), length = Math.abs(reach);
    for (let d = Math.min(STEP, length); ; d = Math.min(d + STEP, length)) {
      const p = at(sign * d), y = ports.supportAt(p.x, p.z, base);
      if (y === undefined || Math.abs(y - base) > POSE_LEVEL) return 'uneven';
      if (d >= length) break;
    }
    // The swept ball's own radius covers the last part of the body: its centre stops short of the end.
    const centre = Math.max(0, length - r);
    if (centre < 1e-3) continue;
    const end = at(sign * centre), y = ports.supportAt(end.x, end.z, base) ?? base; end.y = y + r + SWEEP_LIFT;
    const span = from.distanceTo(end);
    if (ports.sweep(from, end, r) < span - .02) return 'narrow';
    const a = at(0), b = at(sign * centre); a.y = base; b.y = y;
    if (ports.fieldClear && !ports.fieldClear(a, b, r)) return 'narrow';
  }
  return 'ok';
}

/** What the runtime knows this frame. Every field true/false is a plain fact, not a decision. */
export interface GroundPoseContext {
  /** Walking mode on the campus (not the bird's-eye overview). */
  walking: boolean;
  onGround: boolean;
  /** Swimming, on a craft, rescue, fitness equipment, bus: anything that owns the motion. */
  ownsMotion: boolean;
  riding: boolean;
  /** In a lift car or carried by one. */
  carried: boolean;
  /** On a bench/chair, or walking to one that was asked for. */
  seated: boolean;
  /** A campus activity (rhythm round, quiz) holds the player. */
  activity: boolean;
  /** Movement input held (keys, stick). Photo-mode camera keys are not movement. */
  moving: boolean;
  /** An auto-walk (帶路) is under way. */
  routing: boolean;
  position: Vector3;
  heading: number;
}
/** Why a pose cannot be taken or kept; undefined when it can. */
export function groundPoseBlocked(c: GroundPoseContext): string | undefined {
  if (!c.walking) return 'mode';
  if (c.ownsMotion) return 'motion';
  if (c.carried) return 'carried';
  if (c.riding) return 'riding';
  if (c.seated) return 'seated';
  if (c.activity) return 'activity';
  if (!c.onGround) return 'air';
}

export interface GroundPosePorts {
  context(): GroundPoseContext;
  space(id: GroundPoseId, foot: Vector3, heading: number): PoseSpace;
  /** Show the pose (avatar, camera); undefined stands up. */
  apply(id: GroundPoseId | undefined): void;
  say(text: string, ms?: number): void;
}
/** A footpoint further than this from where the pose began was moved by something else (teleport, lift, shop door). */
const ANCHOR_SLACK = .12;

/** The lasting pose of the local player. `current` is the only truth; the avatar and camera follow `apply`. */
export class GroundPoses {
  current?: GroundPoseId;
  private anchor = new Vector3();
  constructor(private ports: GroundPosePorts) {}

  /** A menu pick: enter, switch between the two, or stand when it is the pose already held. */
  choose(id: GroundPoseId): boolean {
    if (this.current === id) { this.stand(); return false; }
    const c = this.ports.context(), text = GROUND_POSE_TEXT[id];
    if (groundPoseBlocked(c) || c.routing) { this.ports.say(text.unavailable, 2500); return false; }
    // Sitting is allowed anywhere one can stand; only the lying body is checked against walls and ledges.
    const space = id === 'lie' ? this.ports.space(id, c.position, c.heading) : 'ok';
    if (space !== 'ok') { this.ports.say(text[space], 2500); return false; }
    this.current = id; this.anchor.copy(c.position);
    this.ports.apply(id); this.ports.say(text.entered, 3500);
    return true;
  }

  /** Stand up (movement, jump, bike, interaction, a gesture, a bench…). */
  stand(): boolean {
    if (!this.current) return false;
    this.current = undefined; this.ports.apply(undefined);
    return true;
  }

  /** Every frame: a pose ends as soon as the conditions it was taken under no longer hold. */
  tick() {
    if (!this.current) return;
    const c = this.ports.context();
    if (groundPoseBlocked(c) || c.moving || c.routing ||
        Math.hypot(c.position.x - this.anchor.x, c.position.z - this.anchor.z) > ANCHOR_SLACK ||
        Math.abs(c.position.y - this.anchor.y) > ANCHOR_SLACK * 2) this.stand();
  }
}
