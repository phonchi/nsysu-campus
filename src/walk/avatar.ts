import type { GestureId } from '../world/v12-types';
import {configureCharacterCoverage} from '../render/character-surface';
import * as T from 'three';
import { ChairPose, type Seat } from '../world/seats';
import { RideRig, soleSide, type RideDiagnostics } from './ride-rig';

import { resolveAvatarClips, ONE_SHOT, type AvatarState } from './avatar-clips';
import { isGroundPose, type GroundPoseId } from './ground-pose';
export type { AvatarState } from './avatar-clips';

const damp = (k: number, dt: number) => 1 - Math.exp(-k * dt);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export interface AvatarInput {
  foot: T.Vector3;
  onGround: boolean;
  /** Seconds airborne (controller); short gaps over seams never show a fall pose. */
  airborneFor: number;
  /** Horizontal speed actually achieved this frame. */
  speed: number;
  /** Speed the input asked for. */
  intendedSpeed: number;
  /** World-space movement direction the input asked for (unnormalised is fine). */
  heading?: T.Vector3;
  jumped: boolean;
  runSpeed: number;
  surfaceHeight?: number;
  rideContacts?: { front:number; rear:number };
  supportAt?: (x:number,z:number,referenceY:number)=>number|undefined;
}

/** The visible character: animation state machine, smoothed facing and smoothed visual height.
 * It only reads controller state; nothing here feeds back into physics. */
export class Avatar {
  readonly root = new T.Group();
  state: AvatarState = 'idle';
  constructor(){this.root.rotation.order='YXZ';}
  externalPose?:{position:[number,number,number];heading:number;clip:'Swim'|'Tread'|'PaddleStand'|'PaddleSit'|'Sit'|'Walk'|'Run'|'Ride'|'Idle'};
  private palms:Partial<Record<'L'|'R',T.Object3D>>={};
  palm(side:'L'|'R'){return this.palms[side];}
  private mixer?: T.AnimationMixer;
  private actions = new Map<AvatarState, T.AnimationAction>();
  private current?: T.AnimationAction;
  private facing = 0;
  private visualY?: number;
  private animSpeed = 0;
  private wasGround = true;
  private oneShotLeft = 0;
  private materials: T.Material[] = [];
  private vehicleMaterials: T.Material[] = [];
  private hullsVisible = true;
  private squash = 0;
  private model?: T.Object3D;
  private vehicle?: T.Object3D;
  private rideRig?: RideRig;
  private wasRiding=false;
  private wasExternal=false;
  private helmSeatOffset?:number;
  private lastFrame?: AvatarInput;
  /** On the rental bike: seated pose, raised onto the saddle, the bike drawn under the avatar. */
  riding = false;
  seated = false;
  private seatedHeading?:number;
  private chair?:ChairPose;
  private seat?:Seat;
  get seatView(){return this.chair?.view;}
  get seatDiagnostics(){return this.chair?.diagnostics;}
  /** v20 隨地坐下、躺下: a lasting pose on the ground, apart from `seated` (a bench or chair). The root stays
   * at the footpoint; the clip itself lowers the body. A model without the clip shows Idle. */
  groundPose?:GroundPoseId;
  /** Midpoint of the eyes in the Head bone's own coordinates (HEAD_EYE_OFFSET of the body shown). */
  eyeOffset?:T.Vector3;
  private head?:T.Object3D;
  /** World position of the eyes in the pose of this frame (after `update`); undefined for a figure without a Head bone. */
  eyePoint(out=new T.Vector3()):T.Vector3|undefined {
    if(!this.head||!this.eyeOffset)return undefined;
    this.head.updateWorldMatrix(true,false);
    return this.head.localToWorld(out.copy(this.eyeOffset));
  }
  /** Seconds left of the blend out of a ground pose: ground-foot IK would pin a half-lying leg into a squat. */
  private poseBlend=0;
  setGroundPose(pose?:GroundPoseId):boolean {
    if(pose===this.groundPose)return true;
    if(pose&&(this.seated||this.riding||this.externalPose))return false;
    this.groundPose=pose;this.oneShotLeft=0;
    if(pose){this.state=pose;this.play(pose,.3);}
    else {this.poseBlend=.35;this.state='idle';this.play('idle',.3);}
    return true;
  }
  /** Both shipped student rigs have Sit. State is paired and never changes the physics footpoint. */
  setSeated(value:boolean,heading?:number,seat?:Seat) {
    if(value===this.seated)return;
    this.chair?.release();this.seat=value?seat:undefined;
    if(value)this.groundPose=undefined;
    this.seated=value;
    this.seatedHeading=value?heading:undefined;
    this.oneShotLeft=0;
    if(value){this.riding=false;this.wasRiding=false;this.rideRig?.reset();this.mixer?.stopAllAction();this.current=undefined;this.setState('sit');}
    else {this.mixer?.stopAllAction();this.current=undefined;this.setState('idle');this.mixer?.update(0);if(this.model)this.model.position.y=0;}
  }

  /** Replace the model; animations are optional (a static fallback figure still turns and bobs). */
  setModel(model: T.Object3D, clips: T.AnimationClip[] = []) {
    this.disposeModel();this.helmSeatOffset=undefined;
    this.root.add(model); this.model = model;this.chair=new ChairPose(model,this.root);this.head=model.getObjectByName('Head');
    model.traverse(o => {
      if (o instanceof T.Mesh) {
        o.castShadow = true;
        if (o.userData.outlineHull) return; // shared with other characters; hidden while fading instead
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {configureCharacterCoverage(m);this.materials.push(m);}
      }
    });
    if (clips.length) {
      this.mixer = new T.AnimationMixer(model);
      for (const [state, clip] of resolveAvatarClips(clips)) {
        const action = this.mixer.clipAction(clip);
        if (ONE_SHOT.includes(state)) { action.setLoop(T.LoopOnce, 1); action.clampWhenFinished = true; }
        this.actions.set(state, action);
      }
    }
    for(const side of ['L','R'] as const)this.palms[side]=model.getObjectByName('Palm.'+side)??model.getObjectByName('Palm'+side)??model.getObjectByName('Palm_'+side);
    this.current = undefined;
    this.play(this.state, 0);
    this.mixer?.update(0);this.rebuildRide();if(this.seated){this.mixer?.stopAllAction();this.current=undefined;this.play('sit',0);}
  }

  get rideReady() { return this.rideRig?.ready ?? false; }
  get rideDiagnostics(): RideDiagnostics | undefined { return this.rideRig?.diagnostics; }
  private rebuildRide() { this.rideRig?.reset();this.mixer?.stopAllAction();const idle=this.actions.get('idle');idle?.reset().play();this.mixer?.update(0);this.current=idle;this.rideRig = this.model && this.vehicle ? new RideRig(this.model,this.vehicle,this.root) : undefined;if(this.riding){idle?.stop();this.current=undefined;} }

  get footDiagnostics() {
    this.root.updateMatrixWorld(true);const points:{L:T.Vector3[];R:T.Vector3[]}={L:[],R:[]};
    this.model?.traverse(o=>{if(!(o instanceof T.SkinnedMesh)||o.userData.outlineHull)return;o.skeleton.update();const uv=o.geometry.attributes.uv;if(!uv)return;for(let i=0;i<uv.count;i++){if(Math.abs(uv.getX(i)-.4375)>.004||Math.abs(uv.getY(i)-.1875)>.004)continue;const side=soleSide(o,i);if(side)points[side].push(o.getVertexPosition(i,new T.Vector3()).applyMatrix4(o.matrixWorld));}});
    return {onGround:this.lastFrame?.onGround??false,state:this.state,feet:Object.entries(points).filter(([,ps])=>ps.length).map(([name,ps])=>{
      const centre=ps.reduce((a,b)=>a.add(b),new T.Vector3()).divideScalar(ps.length);
      const samples=ps.map(v=>{const support=this.lastFrame?.supportAt ? this.lastFrame.supportAt(v.x,v.z,this.lastFrame.foot.y) : this.lastFrame?.surfaceHeight;return {position:v.toArray(),support,clearance:support===undefined?undefined:v.y-support};});
      const known=samples.filter((s):s is {position:T.Vector3Tuple;support:number;clearance:number}=>s.support!==undefined&&s.clearance!==undefined).sort((a,b)=>a.clearance-b.clearance);
      const contact=known[0];
      return {name,centre:centre.toArray(),sole:contact?.position??centre.toArray(),support:contact?.support,clearance:contact?.clearance,minVertexClearance:contact?.clearance,vertexClearances:samples.map(s=>s.clearance),vertexSamples:samples};
    })};
  }

  get hasAnimations() { return this.actions.size > 0; }
  get headBone() { return this.head; }
  get heading() { return this.facing; }

  /** Instantly face a direction (after teleports or cut-scenes). */
  face(angle: number) { this.facing = angle; this.root.rotation.y = angle; }

  /** Play a gesture (wave/talk) until movement resumes. */
  gesture(state: GestureId | 'talk') { if(!this.seated&&!this.riding){this.groundPose=undefined;if(this.state===state){this.current?.stop();this.current=undefined;}this.setState(state);} }
  cancelGesture(){if(['wave','bow','thumbsUp','clap'].includes(this.state)){this.oneShotLeft=0;this.setState('idle');}}

  setOpacity(alpha: number) {
    this.root.visible = alpha > .02;
    this.fadeMaterials(this.materials, alpha);
    this.fadeMaterials(this.vehicleMaterials, alpha);
    // Without depth writes a hull's dark back faces would paint over the body.
    const hullVisible = alpha >= .999;
    if (!hullVisible || !this.hullsVisible) this.root.traverse(o => { if (o.userData.outlineHull) o.visible = hullVisible; });
    this.hullsVisible = hullVisible;
  }

  private fadeMaterials(materials: T.Material[], alpha: number) {
    for (const m of materials) {
      const coverage=m.userData.characterCoverage===true;
      const want = !coverage&&alpha < .999;
      if (m.transparent !== want) { m.transparent = want; m.needsUpdate = true; }
      m.opacity = alpha;
      m.depthWrite = coverage||!want;
    }
  }

  update(dt: number, f: AvatarInput) {
    this.chair?.release();
    this.rideRig?.releaseGround();
    this.lastFrame=f;
    if(this.externalPose){
      // Water/craft/equipment take over from the bike: that ride has ended, and its exit
      // (current=undefined below) must not later orphan the swim clip at full weight.
      if(this.wasRiding){this.rideRig?.reset();this.wasRiding=false;}
      this.wasExternal=true;this.groundPose=undefined;
      const pose=this.externalPose;this.root.position.fromArray(pose.position);this.visualY=pose.position[1];this.facing=pose.heading;this.root.rotation.set(0,pose.heading,0);this.root.scale.set(1,1,1);
      if(this.vehicle)this.vehicle.visible=pose.clip==='Ride';
      if(pose.clip==='Ride'&&this.rideRig){this.state='ride';this.mixer?.stopAllAction();this.current=undefined;this.rideRig.apply(new T.Vector3(...pose.position),{front:pose.position[1],rear:pose.position[1]});}
      else if(pose.clip==='Sit'){
        // The helm is a seat-surface anchor. Each body has a different origin-to-pelvis
        // distance; sample the actual Sit pose once after replacing a model.
        if(this.state!=='sit'||this.current!==this.actions.get('sit')){
          this.mixer?.stopAllAction();this.current=undefined;this.state='sit';this.play('sit',0);
        }
        this.mixer?.update(dt);
        this.helmSeatOffset??=this.chair?.seatedContactOffset()??0;
        this.root.position.y-=this.helmSeatOffset;
      }
      else {const state=({Swim:'swim',Tread:'tread',PaddleStand:'paddleStand',PaddleSit:'paddleSit',Walk:'walk',Run:'run',Idle:'idle',Ride:'sit'} as const)[pose.clip];this.setState(state);this.mixer?.update(dt);}
      this.wasGround=true;return;
    }
    // Leaving the water/equipment is a teleport onto the shore: cut to the ground clips instead of
    // crossfading a prone/treading pose whose feet the ground IK would pin into a deep squat.
    if(this.wasExternal){this.wasExternal=false;this.rideRig?.reset();this.mixer?.stopAllAction();this.current=undefined;}

    // Visual height: follows the feet closely, but filters millimetre contact noise and stair-step pops.
    // The grounded capsule can retain a small collision offset above its support.
    // Place the visible feet on that support instead of pulling the animated torso
    // down separately on whichever swing foot happens to be lowest this frame.
    const targetY=f.onGround&&f.surfaceHeight!==undefined&&Math.abs(f.foot.y-f.surfaceHeight)<.15?f.surfaceHeight:f.foot.y;
    if (this.visualY === undefined || !f.onGround || Math.abs(targetY - this.visualY) > .6) this.visualY = targetY;
    else this.visualY += (targetY - this.visualY) * damp(30, dt);
    if(f.surfaceHeight!==undefined&&f.onGround)this.visualY=Math.max(this.visualY,f.surfaceHeight);
    this.root.position.set(f.foot.x, this.visualY, f.foot.z);

    // Facing: toward the requested direction, never snapping (S turns the character around smoothly).
    if (f.heading && f.heading.x * f.heading.x + f.heading.z * f.heading.z > 1e-6 && f.intendedSpeed > .05) {
      const target = Math.atan2(-f.heading.x, -f.heading.z);
      this.facing = wrap(this.facing + wrap(target - this.facing) * damp(12, dt));
    }
    if(this.seated && this.seat)this.facing=this.seat.spec.yaw;
    else if(this.seated && this.seatedHeading!==undefined)this.facing=wrap(this.facing+wrap(this.seatedHeading-this.facing)*damp(6,dt));
    this.root.rotation.y = this.facing;

    // Sitting uses the authored pose; normal locomotion and ground-foot IK must not undo it.
    if(this.seated) {
      this.setState('sit');this.root.scale.set(1,1,1);this.root.rotation.x=0;
      if(this.vehicle)this.vehicle.visible=false;
      this.mixer?.update(dt);if(this.seat)this.chair?.apply(this.seat,f.foot,f.supportAt??(()=>f.surfaceHeight??f.foot.y));this.wasGround=f.onGround;return;
    }
    // State machine.
    const moving = Math.min(f.speed, f.intendedSpeed) > .25;
    if(f.intendedSpeed>.05)this.cancelGesture();
    if(this.riding&&!this.rideReady)this.riding=false;
    if(this.riding){
      this.groundPose=undefined;
      if(!this.wasRiding){this.mixer?.stopAllAction();this.current=undefined;this.rideRig?.reset();this.oneShotLeft=0;}
      this.state='ride';this.root.scale.set(1,1,1);
      let contacts=f.rideContacts;
      if(f.supportAt){const dx=-Math.sin(this.facing)*.52,dz=-Math.cos(this.facing)*.52,front=f.supportAt(f.foot.x+dx,f.foot.z+dz,f.foot.y),rear=f.supportAt(f.foot.x-dx,f.foot.z-dz,f.foot.y);if(front===undefined||rear===undefined){this.riding=false;this.rideRig?.reset();if(this.vehicle)this.vehicle.visible=false;return;}contacts={front,rear};}
      if(contacts){const pitch=Math.atan2(contacts.front-contacts.rear,1.04);this.root.position.y=(contacts.front+contacts.rear)/2+.365-.35*Math.cos(pitch);}
      if(!this.rideRig?.apply(f.foot,contacts)){this.riding=false;this.rideRig?.reset();if(this.vehicle)this.vehicle.visible=false;return;}this.wasRiding=true;this.wasGround=f.onGround;if(this.vehicle)this.vehicle.visible=true;return;
    }
    if(this.wasRiding){this.rideRig?.reset();this.wasRiding=false;this.current=undefined;this.root.rotation.x=0;}
    if(this.vehicle)this.vehicle.visible=false;
    if(this.model)this.model.position.y=0;
    // A ground pose is authored whole: no locomotion state machine and no ground-foot IK while it lasts.
    // Leaving the ground (a jump, a ledge) ends it here even if the runtime has not yet said so.
    if(this.groundPose&&(f.jumped||(!f.onGround&&f.airborneFor>.15)))this.setGroundPose(undefined);
    if(this.groundPose){
      if(this.state!==this.groundPose||!this.current){this.state=this.groundPose;this.play(this.groundPose,.3);}
      this.root.scale.set(1,1,1);this.squash=0;this.mixer?.update(dt);this.wasGround=f.onGround;return;
    }
    if (f.jumped) this.setState('jump');
    else if (!f.onGround && f.airborneFor > .15 && this.state !== 'jump') this.setState('fall');
    else if (f.onGround && !this.wasGround && f.airborneFor === 0 && (this.state === 'fall' || this.state === 'jump')) {
      this.setState(moving ? (f.intendedSpeed > f.runSpeed * .8 ? 'run' : 'walk') : 'land');
      this.squash = 1;
    } else if ((f.onGround || (f.airborneFor <= .15 && this.state !== 'jump')) && !(this.oneShotLeft > 0 && !moving) && !((this.state === 'talk') && !moving)) {
      this.setState(moving ? (f.intendedSpeed > f.runSpeed * .8 ? 'run' : 'walk') : 'idle');
    }
    this.wasGround = f.onGround;
    this.oneShotLeft -= dt;

    // Landing squash (procedural, independent of clips).
    this.squash = Math.max(0, this.squash - dt * 6);
    const s = Math.sin(this.squash * Math.PI) * .08;
    this.root.scale.set(1 + s * .5, 1 - s, 1 + s * .5);

    // Playback speed from the intended speed, smoothed, so wall-sliding never flickers the gait.
    this.animSpeed += (Math.min(f.speed + .3, f.intendedSpeed) - this.animSpeed) * damp(8, dt);
    const walk = this.actions.get('walk'), run = this.actions.get('run');
    if (walk) walk.timeScale = T.MathUtils.clamp(this.animSpeed / 3.6, .7, 1.5);
    if (run) run.timeScale = T.MathUtils.clamp(this.animSpeed / f.runSpeed, .8, 1.3);
    this.mixer?.update(dt);
    if(this.poseBlend>0)this.poseBlend-=dt;
    else if(f.onGround&&f.supportAt)this.rideRig?.groundFeet(f.supportAt,f.foot.y,!moving,dt);
  }

  /** Attach the bike (shown only while riding); wheels named /wheel/i spin with speed. */
  setVehicle(bike: T.Object3D) {
    this.vehicle?.removeFromParent();
    for (const m of this.vehicleMaterials) m.dispose();
    this.vehicleMaterials = [];
    bike.traverse(o => {
      if (!(o instanceof T.Mesh)) return;
      const clone = (source: T.Material) => {
        const material = source.clone();
        material.onBeforeCompile = source.onBeforeCompile;
        material.customProgramCacheKey = source.customProgramCacheKey;
        if(!o.userData.outlineHull)configureCharacterCoverage(material);
        this.vehicleMaterials.push(material); return material;
      };
      o.material = Array.isArray(o.material) ? o.material.map(clone) : clone(o.material);
    });
    this.vehicle = bike; bike.visible = this.riding; this.root.add(bike); this.rebuildRide();
  }
  private spinWheels(speed: number, dt: number) {
    this.vehicle?.traverse(o => { if (/wheel/i.test(o.name)) o.rotation.x -= speed * dt / .34; });
  }

  private setState(next: AvatarState) {
    if (next === this.state && this.current) return;
    this.state = next;
    this.play(next, ONE_SHOT.includes(next) ? .12 : .2);
  }

  private play(state: AvatarState, fade: number) {
    const action = this.actions.get(state) ?? (ONE_SHOT.includes(state) || state === 'talk' || isGroundPose(state) ? this.actions.get('idle') : undefined);
    this.oneShotLeft = ONE_SHOT.includes(state) ? action?.getClip().duration ?? 1.2 : 0;
    if (!action || action === this.current) return;
    action.reset().setEffectiveWeight(1).play();
    if (this.current && fade > 0) this.current.crossFadeTo(action, fade, false);
    else this.current?.stop();
    this.current = action;
  }

  private disposeModel() {
    this.chair?.dispose();this.chair=undefined;
    this.rideRig?.reset();this.rideRig=undefined;
    this.mixer?.stopAllAction();
    if (this.mixer) this.mixer.uncacheRoot(this.mixer.getRoot());
    this.mixer = undefined; this.actions.clear(); this.current = undefined; this.materials = [];
    // Only the character model is ours to free; the bike (shared with the rental stand) stays attached.
    this.model?.traverse(o => {
      if (o instanceof T.Mesh) {
        o.geometry.dispose();
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) { (m as T.MeshStandardMaterial).map?.dispose(); m.dispose(); }
      }
    });
    for (const c of [...this.root.children]) if (c !== this.vehicle) this.root.remove(c);
    this.model = undefined;this.head=undefined;
  }

  dispose() { this.disposeModel(); for (const m of this.vehicleMaterials) m.dispose(); this.vehicleMaterials = []; }
}
