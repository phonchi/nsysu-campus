import { Group, Vector3, type Camera, type Scene, type Object3D, type AnimationClip } from 'three';
import { createInvite, inviteFragment, parseInviteFragment, roomCode, type GestureId, type Profile, type Sample } from './protocol';
import { RoomSession, type RemoteMember } from './session';
import { WebSocketTransport, type RoomTransport } from './ws-transport';
import { RemoteAvatar, RemoteAvatarAssets, type RemoteVehicleKind, type SeatLookup } from './remote-avatar';
import { canSeePartyPlace, finalMotion, LocalPresence, sampleLocalPresentation, type PartyFloorLookup, type PartyPlace } from './local-presence';
import { PartyUI, partyDisplayName, partyErrorMessage } from './party-ui';
import { PALETTES } from '../walk/player-look';
import type { Avatar } from '../walk/avatar';
import type { FestivalChange, FestivalRoom } from '../festival/festival';
import { keepFormer, keepOverReload, takeFormer } from './former';
import type { MapMarker } from '../walk/minimap';
import type { MotionMode } from '../world/v12-types';
import type { V12PresentationContext } from '../walk/v12-runtime';
import type { PartyLaunch } from '../app/walk-party-launch';
export { floorLookup } from './local-presence';

interface PartyOptions {
  host: HTMLElement;
  scene: Scene;
  loadCharacter(body: Profile['body']): Promise<{scene: Object3D; animations: AnimationClip[]}>;
  locate: PartyFloorLookup;
  cloneVehicle?(kind: RemoteVehicleKind): Object3D | undefined;
  clonePaddle?(kind: 'sup'|'kayak'): Object3D | undefined;
  /** The seat a sitting teammate is on, from this client's own seat registry. */
  seatAt?: SeatLookup;
  destinationLabel?(carrier: 'bus'|'lift', id: string): string | undefined;
  floorLabel?(building: string, floor?: string, sameBuilding?: boolean): string | undefined;
  hosted?(fragment: string): void;
  finished(message?: string): void;
  /** The room's 節慶 state changed, or a request of this player was refused. */
  festival?(change: FestivalChange): void;
  makeTransport?: () => RoomTransport;
}
const walkingStates: Record<string,string> = {
  idle: '停留中', walk: '步行中', run: '跑步中', jump: '跳躍中', fall: '落下中', land: '落地',
  sit: '坐著', sitGround: '坐在地上', lie: '躺著', talk: '對話中', wave: '揮手', bow: '鞠躬', thumbsUp: '比讚', clap: '拍手',
};
const activity: Record<string,string> = {
  bike: '騎車中', swim: '水域中', rescue: '回岸中', sup: '水域中', kayak: '水域中',
  watercraft: '水域中', exercise: '活動中',
};
function status(m: RemoteMember) {
  if (m.away) return '暫離';
  if (m.transit) return m.transit.carrier === 'bus' ? '搭車中' : '搭電梯中';
  const s = m.sample;
  if (!s) return '等待位置';
  if (s.space === 'fitness-center-1') return s.mode === 'exercise' ? '活動中 · 在體適能中心' : '在體適能中心';
  if (s.space.startsWith('eatery-')) return s.anim === 'sit' ? '坐著 · 在餐飲店裡' : '在餐飲店裡';
  if (s.mode !== 'walk') return activity[s.mode] ?? '活動中';
  if (s.space !== 'campus') return '室內活動中';
  return walkingStates[s.anim] ?? '活動中';
}
/** The roster and name-tag words for a member (exported for tests). */
export { status as partyMemberStatus };
function teamColor(p: Profile) { return PALETTES[p.body][p.palette].look.top ?? '#2c7f91'; }

export async function prepareParty(options: PartyOptions, launch: PartyLaunch, profile: Profile) {
  const invite = launch.fragment === '#mp' ? createInvite() : parseInviteFragment(launch.fragment);
  if (!invite) throw new Error('invite');
  const publicProfile = { ...profile, nickname: partyDisplayName(profile.nickname, '') };
  return new WalkParty(options, launch.relay, invite, await roomCode(invite), publicProfile,
    launch.fragment === '#mp' ? options.hosted : undefined);
}

export class WalkParty {
  readonly inviteLink: string;
  readonly resources: RemoteAvatarAssets['resources'];
  private readonly session: RoomSession;
  private readonly local = new LocalPresence();
  private readonly group = new Group();
  private readonly assets: RemoteAvatarAssets;
  private readonly ghosts = new Map<string, RemoteAvatar>();
  private readonly ui: PartyUI;
  private readonly foot = new Vector3();
  private place: PartyPlace = {space: 'campus'};
  private inTransit = false;
  private readonly projected = new Vector3();
  private nextUI = 0;
  private disposed = false;
  private readonly visibilityChanged = () => this.session.setHidden(document.hidden);

  constructor(private options: PartyOptions, relay: string, private invite: ReturnType<typeof createInvite>,
              private code: string, private profile: Profile, private onHosted?: PartyOptions['hosted']) {
    const url = new URL(location.href);
    url.search = '?view=walk';
    url.hash = inviteFragment(invite);
    this.inviteLink = url.href;
    this.assets = new RemoteAvatarAssets(options.loadCharacter);
    this.resources = this.assets.resources;
    this.ui = new PartyUI(options.host, {
      leave: () => options.finished(),
      copy: async () => {
        try { await navigator.clipboard.writeText(this.inviteLink); return true; } catch { return false; }
      },
    });
    this.group.name = '同行隊友';
    options.scene.add(this.group);
    this.session = new RoomSession(options.makeTransport ?? (() => new WebSocketTransport(relay)), {
      changed: () => this.reconcile(),
      festival: change => { if (!this.disposed) options.festival?.(change); },
      update: (id, update) => {
        const ghost = this.ghosts.get(id);
        if (update.kind === 'pose') ghost?.push(update.epoch, update.samples, performance.now());
        if (update.kind === 'gesture') ghost?.gesture(update.epoch, update.eventSeq, update.gestureId);
      },
    });
  }

  join() {
    document.addEventListener('visibilitychange', this.visibilityChanged);
    this.visibilityChanged();
    this.stopKeeping = keepOverReload(() => this.session.identity);
    this.session.join(this.invite, this.profile, takeFormer(this.invite.key));
  }

  private reconcile() {
    if (this.disposed) return;
    if (this.session.phase === 'offline' && this.session.error) {
      this.options.finished(partyErrorMessage(this.session.error));
      return;
    }
    if (this.session.phase === 'joined' && this.onHosted) {
      const hosted = this.onHosted;
      this.onHosted = undefined;
      hosted(inviteFragment(this.invite));
    }
    for (const [id, ghost] of this.ghosts) if (!this.session.members.has(id)) {
      ghost.dispose(); this.ghosts.delete(id);
    }
    for (const [id, member] of this.session.members) {
      let ghost = this.ghosts.get(id);
      if (!ghost) {
        ghost = new RemoteAvatar(this.assets, this.options.cloneVehicle, this.options.clonePaddle, this.options.seatAt);
        ghost.root.visible = false;
        this.ghosts.set(id, ghost);
        this.group.add(ghost.root);
      }
      // The initial roster carries a full snapshot and generates no pose event.
      if (member.transit) ghost.enterTransit(member.epoch);
      if (member.sample) {
        ghost.push(member.epoch, [member.sample], performance.now());
        void ghost.setProfile(member.profile);
      }
      if (!member.sample || member.away || member.transit) {
        ghost.root.visible = false;
        this.ui.project(id, 0, 0, false);
      }
    }
    // Let rAF combine profile, roster and motion updates before touching DOM.
  }

  private stopKeeping?: () => void;

  /** 節慶: the room as the festival sees it. */
  readonly festivalRoom: FestivalRoom = (session => ({
    get festival() { return session().festival; }, get serverNow() { return session().serverNow; }, get size() { return session().members.size + 1; }, get self() { return session().id; },
    send: op => session().sendFestival(op),
    name: id => { const m = session().members.get(id); return m && partyDisplayName(m.profile.nickname); },
  } satisfies FestivalRoom))(() => this.session);

  /** A teammate sits on the seat at `foot`. */
  seated(foot: Vector3) {
    for (const { sample: s, away, transit } of this.session.members.values()) if (s && !away && !transit && s.mode === 'walk' && s.anim === 'sit' && Math.hypot(s.p[0] - foot.x, s.p[1] - foot.y, s.p[2] - foot.z) < .4) return true;
    return false;
  }

  /** Where the teammates in sight stand, sit or ride: people on campus walk round them. */
  footprints(): Vector3[] {
    return [...this.ghosts].filter(([id, g]) => g.root.visible && ['walk', 'bike'].includes(this.session.members.get(id)?.sample?.mode ?? '')).map(([, g]) => g.root.position);
  }

  /** v22 節慶: the teammates in sight. */
  *heads() { for (const [id, ghost] of this.ghosts) { const bone = ghost.head; if (bone) yield { id, name: this.festivalRoom.name(id) ?? '同行的朋友', bone }; } }

  markDiscontinuity() { this.local.markDiscontinuity(); this.options.locate.reset(); }
  get localPlace(): Readonly<PartyPlace> { return this.place; }
  gesture(id: GestureId) { this.session.gesture(id); }
  appearance(body: Profile['body'], palette: number) {
    this.profile = { ...this.profile, body, palette };
    this.session.setProfile(this.profile);
  }

  present(time: number, avatar: Avatar, foot: Vector3, passenger: MotionMode, frame?: {
    v12?: V12PresentationContext; riding: boolean; liftDestination?: string; talking: boolean;
    /** Seat the local player sits on: the sample is taken there, while the capsule keeps its standing spot. */
    seat?: Vector3;
  }) {
    const context = frame?.v12;
    const motion = finalMotion(context, passenger, !!frame?.riding);
    const transit = motion.kind === 'carried';
    if (this.inTransit !== transit) this.markDiscontinuity();
    this.inTransit = transit;
    this.foot.copy(foot);
    this.place = context?.interiorSceneId ? {space: context.interiorSceneId} : this.options.locate(foot);
    const cut = this.local.takeDiscontinuity();
    if (motion.kind === 'carried') {
      const destination = motion.carrier === 'bus' ? context?.busDestination : frame?.liftDestination;
      this.session.setTransit(motion.carrier, destination, cut);
      return;
    }
    const sample = sampleLocalPresentation(time, avatar, motion, this.place, !!frame?.talking, frame?.seat);
    if (context?.surfActive) sample.mode = 'exercise';
    this.session.setPose(sample, cut);
  }

  render(time: number, dt: number, camera: Camera, showLabels: boolean) {
    const members = this.session.members;
    if (time >= this.nextUI) {
      this.nextUI = time + 140;
      const rows = [...members].map(([id, m]) => ({
        id, name: partyDisplayName(m.profile.nickname), color: teamColor(m.profile), status: this.memberStatus(m),
        distance: m.sample && m.sample.space === this.place.space ? this.projected.fromArray(m.sample.p).distanceTo(this.foot) : undefined,
      }));
      this.ui.update(this.session.phase, this.session.selfProfile?.nickname ?? this.profile.nickname, this.code, rows);
    }
    if (members.size) camera.updateMatrixWorld();
    for (const [id, m] of members) {
      const ghost = this.ghosts.get(id);
      if (!ghost) continue;
      const s = m.sample;
      const distance = s ? this.projected.fromArray(s.p).distanceTo(this.foot) : Infinity;
      ghost.root.visible = !!s && !this.inTransit && !m.transit && !m.away && !this.ui.isHidden(id) && distance <= 120 &&
        canSeePartyPlace(this.place, s, distance, this.options.locate.isFirstFloor);
      ghost.render(time, dt, this.session.sendIntervalMs);
      let draw = showLabels && ghost.root.visible && distance <= 40;
      if (draw) {
        this.projected.copy(ghost.root.position).y += 2.1;
        this.projected.project(camera);
        draw = Math.abs(this.projected.x) < 1 && Math.abs(this.projected.y) < 1 && Math.abs(this.projected.z) <= 1;
      }
      this.ui.project(id, draw ? (1 + this.projected.x) * innerWidth / 2 : 0,
        draw ? (1 - this.projected.y) * innerHeight / 2 : 0, draw);
    }
  }

  private memberStatus(m: RemoteMember): string {
    if (!m.away && m.transit?.destination) {
      const label = this.options.destinationLabel?.(m.transit.carrier, m.transit.destination);
      if (label) return `${status(m)}（${label}）`;
    }
    const s = m.sample;
    if (s?.mode === 'walk' && s.space === 'campus' && !m.away && s.building &&
        (s.building !== this.place.building || s.floor !== this.place.floor)) {
      const where = this.options.floorLabel?.(s.building, s.floor, s.building === this.place.building);
      return where ? `在${where}` : '在其他樓層';
    }
    return status(m);
  }

  markers(): MapMarker[] {
    const markers: MapMarker[] = [];
    for (const [id, m] of this.session.members) {
      const s = m.sample;
      if (!s || m.away || m.transit || this.ui.isHidden(id) || s.space !== this.place.space) continue;
      markers.push({id: 'mate:' + id, kind: 'mate', label: partyDisplayName(m.profile.nickname),
        color: teamColor(m.profile), x: s.p[0], y: s.p[1], z: s.p[2], buildingId: s.building, floorId: s.floor});
    }
    return markers;
  }

  qa() {
    return { phase: this.session.phase, resources: this.resources(), members: [...this.session.members].map(([id, m]) => {
      const root = this.ghosts.get(id)?.root;
      const visible = !!root && root.visible && root.children.length > 0;
      return {id, name: partyDisplayName(m.profile.nickname), status: this.memberStatus(m), visible,
        epoch:m.epoch, mode:m.transit?.carrier ?? m.sample?.mode, anim:m.sample?.anim, destination:m.transit?.destination,
        space:m.sample?.space, floor:m.sample?.floor, away:m.away,
        position: m.sample ? [...m.sample.p] : null, renderPosition: visible ? root.position.toArray() : null};
    }) };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    document.removeEventListener('visibilitychange', this.visibilityChanged);
    this.session.leave(); this.stopKeeping?.(); keepFormer(this.session.former);
    for (const ghost of this.ghosts.values()) ghost.dispose();
    this.ghosts.clear();
    this.group.removeFromParent();
    this.assets.dispose();
    this.ui.dispose();
  }
}
