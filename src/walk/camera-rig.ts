import { MathUtils, PerspectiveCamera, Vector3 } from 'three';
import type { SeatView } from '../world/seats';
import { isForwardMove, type MoveAxes } from './input';

/** Free distance from `from` toward `to` for a small sphere (the controller's Rapier sweep). */
export type Sweep = (from: Vector3, to: Vector3, radius: number) => number;

export const EYE = 1.55, PIVOT = 1.45;
const PITCH_MIN = -.75, PITCH_MAX = .5;
const damp = (k: number, dt: number) => 1 - Math.exp(-k * dt);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const PIVOT_HORIZONTAL_RATE = 14;
const PIVOT_REFERENCE_DT = 1 / 60;
const PIVOT_REFERENCE_BLEND = damp(PIVOT_HORIZONTAL_RATE, PIVOT_REFERENCE_DT);
const PIVOT_REFERENCE_LAG = PIVOT_REFERENCE_DT * (1 - PIVOT_REFERENCE_BLEND) / PIVOT_REFERENCE_BLEND;
const PIVOT_CLEARANCE = .01;
/** Arm length that shows a seated person whole (the body starts to fade below 1.2 m). */
const SEATED_ARM = 2.4;

export type CameraMode = 'follow' | 'free' | 'firstPerson';
export const CAMERA_MODE_KEY = 'nsysu-walk-camera-mode-v11';
export const CAMERA_MODE_LABEL: Record<CameraMode,string> = {follow:'跟隨',free:'自由',firstPerson:'第一人稱'};
export interface CameraStorage { getItem(key:string):string|null; setItem(key:string,value:string):void }
function defaultStorage(): CameraStorage | undefined {
  try { return typeof localStorage === 'undefined' ? undefined : localStorage; } catch { return {getItem(){throw Error('Storage unavailable');},setItem(){throw Error('Storage unavailable');}}; }
}
export function readCameraMode(storage:CameraStorage|undefined):CameraMode {
  try { const mode=storage?.getItem(CAMERA_MODE_KEY); return mode==='free'||mode==='firstPerson'?mode:'follow'; } catch { return 'follow'; }
}
export const nextCameraMode=(mode:CameraMode):CameraMode=>mode==='follow'?'free':mode==='free'?'firstPerson':'follow';
export interface CameraFollowTarget { yaw:number; source:'manual'|'route' }
/** Runtime uses raw intent and measured movement, never the already-turned avatar to infer W/S. */
export function cameraFollowTarget(f:{mode:CameraMode;axes:MoveAxes;speed:number;heading:number;route:boolean;blocked:boolean}):CameraFollowTarget|undefined {
  if(f.blocked||f.mode==='free')return undefined;
  if(f.route)return {yaw:f.heading,source:'route'};
  if(f.mode==='follow'&&isForwardMove(f.axes,f.speed))return {yaw:f.heading,source:'manual'};
  return undefined;
}

export interface RigFrame {
  /** Character feet this frame. */
  foot: Vector3;
  running: boolean;
  moving: boolean;
  /** Heading to ease toward while auto-walking a route; undefined leaves the view alone. */
  followHeading?: number;
  follow?: CameraFollowTarget;
  gait?: 'walk'|'run'|'ride'|'water';
  blocked?: boolean;
}

/** Third-person follow camera with a damped pivot, a collision-safe arm and a hard lock.
 * Every automatic turn shares mode, lock, posture and recent-manual-input guards. */
/** Portrait phones: 58° vertical is only ~28° across at 412×915, so widen toward 72° as the screen
 * narrows (yt-opt batch 1). 0 for landscape. */
export function portraitFovBoost(aspect: number): number { return MathUtils.clamp((.75 - aspect) / .3, 0, 1) * 14; }

/** v20 坐在地上／躺下: where the eye and the follow pivot are while the pose lasts. `…Back` is metres behind the
 * root along the character's heading (negative = in front). `pitch` is where the first-person view settles on
 * entering (lying: the sky); `pitchMax` lets it look further up than the standing limit. */
export interface GroundView {
  eyeHeight:number; pivotHeight:number; eyeBack:number; pivotBack:number; heading:number; pitch?:number; pitchMax?:number;
  /** World position of the character's eyes this frame (the Head bone). When it answers, first person follows it
   * and `eyeHeight`/`eyeBack` are not used: the bodies differ and the head moves with the breathing. */
  eye?():Vector3|undefined;
}

export class CameraRig {
  private ground?:GroundView;
  /** Eased difference from the standing view, so sitting down, lying down and getting up never jump. */
  private groundDelta={eye:0,pivot:0,eyeX:0,eyeZ:0,pivotX:0,pivotZ:0};
  private groundActive=false;
  private pitchGoal?:number;
  private pitchBefore=0;
  get groundView(){return this.ground;}
  /** Take or leave a ground pose's view. The first-person pitch eases to the pose's own (and back on leaving)
   * until the player turns the view; yaw is never touched. */
  setGroundView(view?:GroundView){
    const old=this.ground;
    if(view){
      if(!old)this.pitchBefore=this.pitch;
      this.ground=view;this.groundActive=true;
      if(this.firstPerson)this.pitchGoal=view.pitch??(old?.pitch!==undefined?Math.min(this.pitchBefore,PITCH_MAX):this.pitchGoal);
    } else if(old){
      this.ground=undefined;
      // Up from looking at the sky: back to the view held before. A view already within the standing range stays.
      this.pitchGoal=this.pitch>PITCH_MAX?Math.min(this.pitchBefore,PITCH_MAX):undefined;
    }
  }
  private get pitchMax(){return this.firstPerson&&this.ground?.pitchMax!==undefined?this.ground.pitchMax:PITCH_MAX;}
  private easeGround(dt:number,foot:Vector3){
    if(!this.groundActive)return;
    const v=this.ground,d=this.groundDelta,k=damp(6,dt),bx=v?Math.sin(v.heading):0,bz=v?Math.cos(v.heading):0;
    const target=v?{eye:v.eyeHeight-EYE,pivot:v.pivotHeight-PIVOT,eyeX:bx*v.eyeBack,eyeZ:bz*v.eyeBack,pivotX:bx*v.pivotBack,pivotZ:bz*v.pivotBack}:{eye:0,pivot:0,eyeX:0,eyeZ:0,pivotX:0,pivotZ:0};
    // The real head of this frame. While the clip blends in it is still on its way down, and the easing below
    // smooths that; once settled the 1 mm snap makes the camera sit exactly on the eyes, breathing included.
    const eye=v?.eye?.();
    if(eye){target.eye=eye.y-foot.y-EYE;target.eyeX=eye.x-foot.x;target.eyeZ=eye.z-foot.z;}
    let rest=!v;
    for(const key of Object.keys(d) as (keyof typeof d)[]){d[key]+=(target[key]-d[key])*k;if(Math.abs(target[key]-d[key])<1e-3)d[key]=target[key];else rest=false;}
    if(rest)this.groundActive=false; // standing again: exactly the standing view
  }
  private easePitch(dt:number){
    if(this.pitchGoal!==undefined){
      this.pitch+=(this.pitchGoal-this.pitch)*damp(5,dt);
      if(Math.abs(this.pitchGoal-this.pitch)<.004){this.pitch=this.pitchGoal;this.pitchGoal=undefined;}
    } else if(this.pitch>this.pitchMax){
      // The wider lying range ended (stood up, or left first person): come back under the standing limit.
      this.pitch+=(this.pitchMax-this.pitch)*damp(8,dt);if(this.pitch-this.pitchMax<.004)this.pitch=this.pitchMax;
    }
  }
  seated = false;
  private seatedHeading?:number;
  /** Fireworks are overhead (跨年): an arm that has come down to the ground keeps looking up, not back at the player. */
  skyView=false;
  /** `heading` and `pitch`: a seat with a view of its own. The view eases there once; any drag takes over. */
  setSeated(seated:boolean,heading?:number,pitch?:number){
    if(seated&&pitch!==undefined&&!this.locked&&this.mode!=='free')this.pitchGoal=pitch;
    if(this.seated&&!seated)this.protect();
    this.seated=seated;this.seatedHeading=seated?heading:undefined;this.pickSeatedView=seated&&heading===undefined;
  }
  private pickSeatedView=false;
  /** Camera arm that is free around `origin` when looking along `yaw` with the current pitch. */
  freeArm(origin:Vector3,yaw:number,wanted=this.distance){
    const c=Math.cos(this.pitch),end=origin.clone().add(new Vector3(Math.sin(yaw)*c,-Math.sin(this.pitch),Math.cos(yaw)*c).multiplyScalar(wanted));
    const wide=this.sweep(origin,end,.2);
    return Math.max(0,(wide>.001?wide:this.sweep(origin,end,.1))-.05);
  }
  /** A chair by a wall or a desk leaves no room behind the sitter, and a camera that close hides the body. On sitting down,
   * turn as little as needed to a side with room; a view that already has it is kept. Dragging takes over as always. */
  private chooseSeatedView(foot:Vector3){
    this.pickSeatedView=false;if(this.mode!=='follow'||this.locked)return;
    const origin=foot.clone();origin.y+=this.pivotHeight;
    const wanted=Math.min(this.distance,SEATED_ARM);let best=this.yaw,room=this.freeArm(origin,this.yaw);const before=room;
    for(let step=1;step<=12&&room<wanted;step++){
      const yaw=wrap(this.yaw+(step%2?1:-1)*Math.ceil(step/2)*Math.PI/6),free=this.freeArm(origin,yaw);
      if(free>room+.05){best=yaw;room=free;}
    }
    if(best===this.yaw)return;
    // The body is hidden in the old view: cut to the new one. Sweeping there past the wall would keep it hidden for a second.
    if(before<1.2){this.yaw=best;this.arm=room;this.pivot.copy(origin);}
    else {this.seatedHeading=best;this.manualUntil=Math.min(this.manualUntil,this.now());}
  }
  /** Pose-derived eye/pivot; the physical foot never receives a second height offset. */
  poseView?:SeatView;
  private get pivotHeight(){return (this.seated&&this.poseView?this.poseView.pivotHeight:PIVOT)+this.groundDelta.pivot;}
  private get eyeHeight(){return (this.seated&&this.poseView?this.poseView.eyeHeight:EYE)+this.groundDelta.eye;}
  yaw = -Math.PI / 2;
  pitch = -.18;
  /** Arm length the player asked for (wheel / pinch). */
  distance = 4.6;
  locked = false;
  private _mode: CameraMode;
  get mode(){return this._mode;}
  get firstPerson(){return this._mode==='firstPerson';}
  setMode(mode:CameraMode){
    try { this.storage?.setItem(CAMERA_MODE_KEY,mode);if(mode==='firstPerson'&&this._mode!==mode){this.pitch=-Math.PI/60;this.pitchGoal=this.ground?.pitch;}this._mode=mode; }
    catch { this._mode='follow'; }
    return this._mode;
  }
  cycleMode(){return this.setMode(nextCameraMode(this.mode));}
  private manualUntil=0;
  protect(){this.manualUntil=this.now()+1500;}
  canAutoTurn(source:'manual'|'route', allowSeated=false){
    return !this.locked && (!this.seated||allowSeated) && this.now()>=this.manualUntil &&
      (this.mode==='follow'||(this.firstPerson&&source==='route'));
  }
  /** Route arrivals use this too, so free/lock/drag cannot be bypassed. */
  faceRoute(yaw:number){if(!this.canAutoTurn('route'))return false;this.yaw=wrap(yaw);return true;}
  /** Arm length actually used this frame (after occlusion). */
  arm = 4.6;
  /** 1 = avatar fully visible, 0 = hidden because the camera is inside its head. */
  avatarOpacity = 1;
  private pivot = new Vector3();
  private placed = false;
  private fov = 58;
  /** Touch device (coarse pointer or a real touch seen): only these get the portrait widening. */
  touch = false;
  /** Resting vertical FOV for the current screen: 58°, widened toward 72° on a portrait phone. */
  baseFov(aspect = this.camera.aspect): number { return 58 + (this.touch ? portraitFovBoost(aspect) : 0); }
  private appliedBase = 58;
  /** Re-base the FOV at once after a resize/rotation, also in modes that bypass update() (photo, lift, bus,
   * overview). Only the orientation part changes: a running bonus already applied is kept. */
  settleFov(): void {
    const base = this.baseFov();this.fov += base - this.appliedBase;this.appliedBase = base;
    if (Math.abs(this.camera.fov - this.fov) > .01) { this.camera.fov = this.fov; this.camera.updateProjectionMatrix(); }
  }
  private readonly look = new Vector3();
  private readonly want = new Vector3();
  private readonly anchor = new Vector3();
  private readonly previousFoot = new Vector3();

  constructor(private camera: PerspectiveCamera, private sweep: Sweep,
    private storage:CameraStorage|undefined=defaultStorage(),private now:()=>number=()=>performance.now()) {
    this._mode=readCameraMode(storage);
  }

  /** Direction the camera faces on the ground plane; WASD is relative to this. */
  get forward() { return new Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); }

  rotate(dx: number, dy: number) {
    if (this.locked || (!dx && !dy)) return;
    this.protect();
    this.seatedHeading=undefined; // A deliberate camera drag takes over after sitting down.
    this.pitchGoal=undefined;
    this.yaw = wrap(this.yaw - dx * .004);
    this.pitch = MathUtils.clamp(this.pitch - dy * .003, PITCH_MIN, Math.max(this.pitchMax, Math.min(this.pitch, 1.5)));
  }

  zoom(delta: number) {
    if (this.locked || this.firstPerson) return;
    this.distance = MathUtils.clamp(this.distance * Math.exp(delta * .001), 2.2, 9);
  }

  toggleLock() { this.locked = !this.locked; if(!this.locked)this.protect(); return this.locked; }

  /** Snap the pivot after a teleport so the camera does not sweep across the campus. */
  snap(foot: Vector3) {
    this.pivot.copy(foot).y += this.pivotHeight;
    this.previousFoot.copy(foot);
    this.arm = this.distance;
    this.placed = true;
  }

  update(dt: number, f: RigFrame) {
    const cam = this.camera;
    if(this.seated&&this.poseView)f={...f,foot:f.foot.clone().add(new Vector3(this.poseView.offsetX,0,this.poseView.offsetZ))};
    if(this.pickSeatedView&&this.poseView)this.chooseSeatedView(f.foot);
    this.easeGround(dt,f.foot);this.easePitch(dt);
    const g=this.groundDelta;
    if(this.groundActive)f={...f,foot:f.foot.clone().add(new Vector3(g.pivotX,0,g.pivotZ))};
    if (!this.placed) this.snap(f.foot);
    const kx = damp(PIVOT_HORIZONTAL_RATE, dt), ky = damp(7, dt);
    // Follow the foot's motion during this frame. With steady movement the lag
    // approaches speed × the 60 Hz reference delay at any frame cadence.
    const motionWeight = dt > 0 ? 1 - kx - kx * PIVOT_REFERENCE_LAG / dt : 0;
    this.pivot.x += (f.foot.x - this.pivot.x) * kx + (f.foot.x - this.previousFoot.x) * motionWeight;
    this.pivot.z += (f.foot.z - this.pivot.z) * kx + (f.foot.z - this.previousFoot.z) * motionWeight;
    this.pivot.y += (f.foot.y + this.pivotHeight - this.pivot.y) * ky;
    this.previousFoot.copy(f.foot);
    // A smoothed pivot can cut across a corner even while the player's capsule is safe.
    // Keep the pivot on the player's side of the wall before sweeping the camera arm.
    this.anchor.copy(f.foot).y += this.pivotHeight;
    const offset = this.want.copy(this.pivot).sub(this.anchor), span = offset.length();
    if (span > 1e-5) {
      const clearance = this.sweep(this.anchor, this.pivot, .16);
      // A clear sweep returns its full length. Scale the old inset by the
      // follow blend there, while keeping a fixed safety margin at actual hits.
      const inset = clearance < span ? PIVOT_CLEARANCE : PIVOT_CLEARANCE * kx / PIVOT_REFERENCE_BLEND;
      const free = Math.max(0, clearance - inset);
      if (free < span) this.pivot.copy(this.anchor).addScaledVector(offset, free / span);
    }
    const follow=f.follow??(f.followHeading===undefined?undefined:{yaw:f.followHeading,source:'route' as const});
    if(!f.blocked && this.seated && this.seatedHeading!==undefined && this.canAutoTurn('route',true))
      this.yaw=wrap(this.yaw+wrap(this.seatedHeading-this.yaw)*damp(6,dt));
    else if(!f.blocked && follow && this.canAutoTurn(follow.source)) {
      const gait=f.gait??(f.running?'run':'walk');
      const [k,limit]=follow.source==='route'?[2,Infinity]:(gait==='ride'||gait==='water')?[4,150]:gait==='run'?[3.5,110]:[2.5,90];
      const delta=wrap(follow.yaw-this.yaw);
      if(Math.abs(delta)>MathUtils.degToRad(3)) {
        const step=MathUtils.clamp(delta*damp(k,dt),-MathUtils.degToRad(limit)*dt,MathUtils.degToRad(limit)*dt);
        this.yaw=wrap(this.yaw+step);
      }
    }
    this.look.set(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
    this.appliedBase = this.baseFov(cam.aspect);
    const waterSprint = f.gait === 'water' && f.running && f.moving;
    const targetFov = this.appliedBase + (waterSprint ? 4 : f.gait !== 'water' && f.running && f.moving && !this.firstPerson ? 6 : 0);
    this.fov += (targetFov - this.fov) * damp(4, dt);
    if (Math.abs(cam.fov - this.fov) > .01) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
    if (this.firstPerson) {
      // The eye follows the head: on the ground it is not above the footpoint (lying: behind it).
      cam.position.set(f.foot.x + g.eyeX - g.pivotX, this.pivot.y - this.pivotHeight + this.eyeHeight, f.foot.z + g.eyeZ - g.pivotZ);
      const delta = this.want.copy(cam.position).sub(this.anchor), length = delta.length();
      if (length > 1e-5) {
        const free = Math.max(0, this.sweep(this.anchor, cam.position, .16) - .01);
        if (free < length) cam.position.copy(this.anchor).addScaledVector(delta, free / length);
      }
      cam.lookAt(this.want.copy(cam.position).add(this.look));
      this.avatarOpacity = 0;
      return;
    }
    // Arm: pull in instantly to the free distance, ease back out slowly; never through a wall.
    const desiredArm = this.distance + (waterSprint ? 1.2 : 0);
    this.want.copy(this.pivot).addScaledVector(this.look, -desiredArm);
    // Pressed against a door or wall the wide ball starts overlapping it and reports no room at all; a thin one still finds the way back.
    const wide = this.sweep(this.pivot, this.want, .2), free = Math.max(0, (wide > .001 ? wide : this.sweep(this.pivot, this.want, .1)) - .05);
    const eased = this.arm + (desiredArm - this.arm) * damp(3, dt);
    this.arm = Math.max(0, Math.min(eased, free, desiredArm));
    cam.position.copy(this.pivot).addScaledVector(this.look, -this.arm);
    // Low steps and kerbs have no collider that stops the arm; stay above them and keep the player framed.
    const floor = f.foot.y + .5;
    if (cam.position.y < floor) { cam.position.y = floor; cam.lookAt(this.skyView ? this.want.copy(cam.position).add(this.look) : this.pivot); }
    else cam.lookAt(this.want.copy(this.pivot).addScaledVector(this.look, 2));
    // Solid until the camera is nearly at the body: in a small room the player would otherwise stay half dissolved.
    this.avatarOpacity = MathUtils.clamp((this.arm - .55) / .35, 0, 1);
  }
}
