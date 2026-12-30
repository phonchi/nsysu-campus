import {loadV12Data,type V12Data} from './v12-data';
import {prepareBusRoutes} from './bus';
import {inside as insideWater} from './v12-geometry';
import {V12Runtime} from './v12-runtime';
import {prepareV12Terrain,buildV12Surfaces} from '../world/v12-surfaces';
import { GestureMenu } from './gestures';
import { GroundPoses, GROUND_POSE_SHAPE, HEAD_EYE_OFFSET, groundPoseSpace, isGroundPose } from './ground-pose';
import { searchDestinations, isRestroomSearch } from './search';
import { LiftPassenger, insideLift, liftDoorOccupied, liftObstacles, syncLift } from './lift-world';
import type { WorldLift } from '../walk-world';
import {seatApproach,withinSeatApproach,type Seat} from '../world/seats';
import {Amenities,LifeLog} from './amenities';
import {propPoints,entranceBenchPoints,storySeatPoints,interiorPoints,roomChairPoints,diningPoints,libraryDeskPoints,LIFE_ENTRIES,type RoomChair} from './amenity-points';
import {createAmenityScreen,lifePanelHtml} from './amenity-ui';
import {NightMarket,nightLifeEntries,nightSites} from '../world/night-market';
import {Festival} from '../festival/festival';
import {seaSeats} from '../festival/scenery';
import type {Head} from '../festival/costume';
import {BackhillTrail} from '../world/backhill-trail';
import {MacaqueTroops,MACAQUE,MACAQUE_ENTRY,backhillTrailLines,planMacaqueTroops} from '../world/macaque-troops';
import {READING_GROUP,readingEntries,readingPoints} from './backhill-life';
import {templeForecourt} from '../world/hamasen-art';
import {EateryInteriors,EATERY_SEAT_ENTRY,eateryOrderEntry} from './eatery-interiors';
import {parseEateries,eateryCollision,disposeEateryShared,type EaterySpec} from '../world/eatery-rooms';
import type {InteriorLayout} from '../world/science-interiors';
import {dialogueLinks,journalLinks} from '../story/content-links';
import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { CampusLod } from '../walk-lod';
import { decorateCampus, addCampusProps, animateCampus } from '../walk-art';
import { hamasenEastPortalDetails, hamasenStationBoard, hamasenStreetDetails, hamasenStreetProps, streetPropsEnabled } from './hamasen-street-details';
import { cardSightView } from './hamasen-street-props';
import { campusLifeSigns } from '../world/campus-life-signs';
import { hamasenStationDetails } from './hamasen-station-detail';
import { backdropGround, hamasenRailDetails } from './hamasen-rail-detail';
import { hamasenFarLandmarks } from '../world/hamasen-far-landmarks';
import { CampusSky, PRESET_LABEL, type SkyPreset } from '../walk-sky';
import { NIGHT_MATERIALS, NIGHT_FADE } from '../walk-materials';
import { CampusUi, type CampusInfo } from '../walk-campus-ui';
import { buildWalkWorld, type WalkWorld, type WorldDoor } from '../walk-world';
import { wouldEnterDoor } from '../walk-door';
import type { CampusStructure, WalkBuilding, WalkDestination } from '../walk-types';
import { RapierController, initPhysics } from './controller';
import { doorConstraint, animateDoors } from './doors';
import { shoreConstraint } from './shore-constraint';
import { CameraRig, CAMERA_MODE_LABEL, cameraFollowTarget } from './camera-rig';
import { CharacterQa } from './character-qa';
import { Avatar } from './avatar';
import { surfaceRouteSegments } from './surface-route';
import { WalkInput } from './input';
import { CampusEventEngine, type CampusEventWorld } from '../story/campus-events';
import { EventCommandQueue, EventCompletionStorage, EventPlayerPose, activityPresentation, campusActivityGuide, eventSeatHeading, submitRhythmResult, routeEventE, connectNpcPathStart, type RhythmCommand, type RuntimeEventWorld, campusEventAction, campusEventWorld, campusEventsPaused } from './interaction-events';
import type { RhythmPerformance } from '../audio/rhythm-performance';
import { npcQuestStatuses } from './interaction-status';
import { doorSignPose, buildDoorSignWalls } from './door-sign';
import { selectInteraction, cycleInteraction, encounterReach, orderInteractions, numberedInteractions, revalidateInteraction, interactionPriority, type InteractionAction } from './interaction-choice';
import { liftWins, toggleDoorById, nearestDoor, continueQuestAtTarget, npcPresentAt } from './interaction';
import { hudTemplate, drawFloorMinimap, makeDoorSign, safe } from './hud';
import { ContextTips, FirstRunGuide, helpShortcut, type TipId } from './help';
import { startLoadingTips } from './loading-tips';
import { showInAppBrowserNotice } from './in-app-browser';
import { loadConfirmedParty, partyInviteUrl, rememberHostedInvite, type PartyLaunch } from '../app/walk-party-launch';
import { partyConfirmationCopy } from '../app/walk-party-copy';
import type { WalkParty } from '../multiplayer/party';
import { lockedSaves } from '../story/save-guard';
import { toonify, toonMaterial } from '../render/toon';
import { PostPipeline, POST_LOOKS, lerpLook } from '../render/post';
import { AdaptiveQuality, TIERS, initialTier, type Tier } from '../render/quality';
import { addOutlines, OUTLINE_UNIFORMS } from '../render/outline';
import { mergeParts } from '../render/merge-parts';
import { mergeStatic } from '../render/batch';
import { CampusSound } from '../audio/sound';
import { CampusMinimap, waterMapExtent, fitCampusFrame, markerVisible, pickMarker, type MapMarker, type MapMarkerKind, type MapLabel } from './minimap';
import { HAMASEN_MAP_ALIASES, hamasenCardCategory } from '../map/map-landmarks';
import { actualPlaceText, coalesceMapDraw, bindMapGestures, bindMinimapOpen, busStopMarkers, clampFrame, pointAt, polygonCenter, zoomFrame, type MapPoint } from './campus-map-view';
import { Terrain } from '../world/terrain';
import { GrowableSurfaceField, campusVegetationVolumes } from '../world/growable-surface';
import { gateBarrierObstacles } from '../world/gate-barriers';
import { loadPlacements, landmarkCarves, landmarkLevels, landmarkTransforms, loadLandmarks, REPLACES, isHamasenModelFootprint } from '../world/landmarks';
import { OutdoorRoutes } from './route';
import { fullTunnelProfile, tunnelBores, type TunnelProfile } from '../world/tunnel-surface';
import { Campus, clearCampus, type Body } from '../story/collection';
import { clearProgress } from '../story/engine';
import { GrassTufts, type GroundMask } from '../render/ground';
import { buildClouds } from '../render/clouds';
import { Album } from '../story/album';
import {placementPolicy} from '../world/placement-policy';
import { planProps, addProps, addSeatProps, propsForTier, loadPropGeometry } from '../world/props';
import { QuestSpotField, activeSpotIds } from '../world/quest-spots';
import { PhotoMode } from '../games/photo';
import { Bike, RIDE_SPEED } from './bike';
import { Quiz, Chase, judgeSunset, type Question } from '../games/minigames';
import { TalkDirector, type NpcData, type CollectionData } from '../story/talk';
import { PALETTES, modelFor, recolor } from './player-look';
import { crossesHamasenHandoff, planRoute as plan, followRoute, validateRoutes as validatePaths, sightLine } from './autopilot';
import { NpcManager, disposeObject, NPC_CAP, type CharacterWarmupSamples, type StoryZones, type Preset } from '../world/npc';
import { StoryDirector, type GuideOverride } from '../story/director';
import { trackedTarget } from '../story/guide-goal';
import { nextFocus, storyPriority, destinationDistance, findDestination, floorLabel, walkResumes } from '../story/focus';
import type { StoryData } from '../story/schema';
import bundledQuests from '../../public/data/quests.json';
import type { Facts } from '../story/dialogue';
import { nearbyQuestOffers, questGrants, questAvailability, questOfferLabel, questWaitReason, nextQuestRecommendation, syncQuestWorks, type QuestPresentationEngine } from './interaction-quests';
import { QuestEngine, QUEST_KEY, type QuestData, type QuestDefinition, type QuestStep, type QuestWorld } from '../story/quests';
import { EncounterEngine, type EncounterData } from '../story/encounters';
import { EncounterScene } from '../world/encounter-scene';
import { ObstacleField, doorCameraObstacles, type ActorBody, type Obstacle } from './obstacles';
import { JournalView, type JournalModel } from '../story/journal';
import { campusClues } from '../story/clues';
import '../walkthrough.css';

const WALK_SPEED = 3.6, RUN_SPEED = 7.2;
/** An auto-walk to a person stops this far from them, inside every talk radius (the tightest is 2.5 m). */
const NPC_ARRIVE = 1.8, ARRIVAL_OFFSET = .32;
/** Frame time cap. `?qa=1` lets slow software-rendered test browsers keep real-time simulation (physics still
 * sub-steps at 1/120 s, so movement and collisions are identical, only fewer frames are drawn). */
const QA = new URLSearchParams(typeof location==='undefined'?'':location.search).get('qa') === '1';
const maxFrame = QA ? .25 : .065;
const base = import.meta.env.BASE_URL;
const asset = (s: string) => base + s.replace(/^\//, '');
const vegetationBoxes = (specs: readonly Obstacle[]) => specs.map(spec => {
  const o = new T.Object3D(); o.position.set(...spec.center); o.rotation.y = spec.yaw ?? 0; o.updateMatrix();
  const box = new T.Box3(new T.Vector3(...spec.half).negate(), new T.Vector3(...spec.half)).applyMatrix4(o.matrix);
  box.min.y = -Infinity; return box;
});

async function loadJson<T>(path: string, what: string): Promise<T> {
  if(QA && new URLSearchParams(location.search).get('qaFail')?.split(',').some(name=>path===`data/${name}.json`)) throw Error(`QA simulated failure: ${path}`);
  const r = await fetch(asset(path));
  if (!r.ok) throw Error(`${what}尚未就緒`);
  return r.json() as Promise<T>;
}

/** Fallback figure while (or if) the character GLB fails to load. */
function capsuleFigure() {
  const g = new T.Group(), m = (c: string) => new T.MeshStandardMaterial({ color: c, roughness: .8 });
  const trunk = new T.Mesh(new T.CapsuleGeometry(.25, .48, 4, 8), m('#e5ca81')); trunk.position.y = 1.05;
  const head = new T.Mesh(new T.SphereGeometry(.22, 12, 8), m('#d9b697')); head.position.y = 1.62;
  g.add(trunk, head);
  for (const side of [-1, 1]) { const leg = new T.Mesh(new T.CapsuleGeometry(.09, .44, 3, 6), m('#3b5559')); leg.position.set(side * .13, .42, 0); g.add(leg); }
  return g;
}

export interface WalkOptions { target?: string; story?: boolean; overview?: boolean; party?: PartyLaunch }

export function configureShaderChecks(renderer:{debug:Pick<T.WebGLRenderer['debug'],'checkShaderErrors'>},dev=import.meta.env.DEV) {
  renderer.debug.checkShaderErrors=dev;
}

/** Some scene jobs (story -> props) enqueue more work after awaiting their own data. */
export async function waitForSceneAssets(jobs:Promise<unknown>[]) {
  for(let taken=0;taken<jobs.length;) {
    const end=jobs.length;await Promise.allSettled(jobs.slice(taken,end));taken=end;
  }
}

type WarmupRenderer=Pick<T.WebGLRenderer,'compile'|'render'|'getRenderTarget'|'setRenderTarget'|'getActiveCubeFace'|'getActiveMipmapLevel'|'getViewport'|'setViewport'|'getScissor'|'setScissor'|'getScissorTest'|'setScissorTest'|'shadowMap'> & {
  compileAsync?:(scene:T.Object3D,camera:T.Camera)=>Promise<unknown>;
  info?:Pick<T.WebGLRenderer['info'],'programs'>;
};
export interface ShaderWarmupTiming {compileMs:number;firstUseMs:number;renderPasses:number}
/** Run only while normal rendering is stopped. Keep hidden material samples alive afterwards:
 * disposing their last material reference would evict the very programs we just warmed. */
export async function warmupWalkScene(renderer:WarmupRenderer,scene:T.Scene,camera:T.Camera,postprocessed=true,prepareTierC=false) {
  const target=new T.WebGLRenderTarget(1,1,{stencilBuffer:true}),oldTarget=renderer.getRenderTarget();
  const face=renderer.getActiveCubeFace(),mip=renderer.getActiveMipmapLevel();
  const viewport=renderer.getViewport(new T.Vector4()),scissor=renderer.getScissor(new T.Vector4()),scissorTest=renderer.getScissorTest();
  const restore:(()=>void)[]=[];
  const materials=new Set<T.Material>();
  const shadowLights: (T.DirectionalLight | T.SpotLight | T.PointLight)[] = [];
  const timing:ShaderWarmupTiming={compileMs:0,firstUseMs:0,renderPasses:0};
  const shadowAuto=renderer.shadowMap.autoUpdate,shadowNeeds=renderer.shadowMap.needsUpdate;
  try {
    scene.traverse(object=>{
      const visible=object.visible,culled=object.frustumCulled;
      restore.push(()=>{object.visible=visible;object.frustumCulled=culled;});
      object.visible=true;object.frustumCulled=false;
      if(object instanceof T.LOD){const auto=object.autoUpdate;restore.push(()=>{object.autoUpdate=auto;});object.autoUpdate=false;}
      if(object instanceof T.Mesh || object instanceof T.Line || object instanceof T.Points){
        for(const material of [object.material].flat())if(!materials.has(material)){
          materials.add(material);const visible=material.visible;restore.push(()=>{material.visible=visible;});material.visible=true;
        }
      }
      if((object instanceof T.DirectionalLight || object instanceof T.SpotLight || object instanceof T.PointLight) && object.castShadow){
        shadowLights.push(object);
        const shadow=object.shadow,size=shadow.mapSize.clone(),map=shadow.map,mapPass=shadow.mapPass,auto=shadow.autoUpdate,needs=shadow.needsUpdate;
        restore.push(()=>{shadow.map?.dispose();shadow.mapPass?.dispose();shadow.map=map;shadow.mapPass=mapPass;shadow.mapSize.copy(size);shadow.autoUpdate=auto;shadow.needsUpdate=needs||!map;});
        shadow.map=null;shadow.mapPass=null;shadow.mapSize.set(1,1);shadow.autoUpdate=true;shadow.needsUpdate=true;
      }
    });
    renderer.shadowMap.autoUpdate=true;renderer.shadowMap.needsUpdate=true;
    renderer.setRenderTarget(target);renderer.setScissorTest(false);
    const compile=async()=>{
      const at=performance.now();
      if(typeof renderer.compileAsync==='function')await renderer.compileAsync(scene,camera);else renderer.compile(scene,camera);
      timing.compileMs+=performance.now()-at;
    };
    const firstUse=()=>{
      const at=performance.now();renderer.render(scene,camera);timing.renderPasses++;
      // Zero-count/empty drawables can be compiled without reaching renderBufferDirect. Initialize
      // reflection for their cached programs too; r186 lazily queries uniforms/attributes here.
      for(const program of renderer.info?.programs??[]){program.getUniforms();program.getAttributes();}
      timing.firstUseMs+=performance.now()-at;
    };
    // Use the full scene: preserve every material group, draw range and instance count.
    // Linear offscreen output matches PostPipeline; rendering also initializes shadow programs.
    await compile();firstUse();
    if(!postprocessed || prepareTierC){
      // Direct-screen shaders have different output defines. Compiling alone leaves their uniform
      // reflection lazy; draw them into one covered canvas pixel as well, never the full viewport.
      renderer.setRenderTarget(null);renderer.setViewport(new T.Vector4(0,0,1,1));renderer.setScissor(new T.Vector4(0,0,1,1));renderer.setScissorTest(true);
      renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=false;
      if (prepareTierC) {
        const enabled = renderer.shadowMap.enabled;
        restore.push(() => {
          renderer.shadowMap.enabled = enabled;
          for (const light of shadowLights) light.castShadow = true;
        });
        renderer.shadowMap.enabled = false;
        for (const light of shadowLights) light.castShadow = false;
      }
      await compile();firstUse();
    }
    return timing;
  } finally {
    for(const undo of restore.reverse())undo();
    renderer.shadowMap.autoUpdate=shadowAuto;renderer.shadowMap.needsUpdate=shadowNeeds;
    renderer.setRenderTarget(oldTarget,face,mip);renderer.setViewport(viewport);renderer.setScissor(scissor);renderer.setScissorTest(scissorTest);
    target.dispose();
  }
}

/** Same constructors/flags as the deferred drawables. Badges and edge arrows are DOM, not shaders. */
function warmupSamples() {
  const group=new T.Group();group.name='Shader warmup samples';group.visible=false;
  group.add(makeDoorSign('SC2001 普通教室'));
  const plain=new T.Mesh(new T.BoxGeometry(.1,.1,.1),new T.MeshToonMaterial());plain.castShadow=true;group.add(plain);
  const colored=new T.BoxGeometry(.1,.1,.1);colored.setAttribute('color',new T.Float32BufferAttribute(new Float32Array(colored.attributes.position.count*3).fill(1),3));
  const spot=new T.Mesh(colored,toonMaterial({vertexColors:true,name:'quest-spots'}));spot.castShadow=spot.receiveShadow=true;group.add(spot);
  for(const transparent of [false,true])group.add(new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(),new T.Vector3(1,0,0)]),new T.LineBasicMaterial({transparent,opacity:transparent?.85:1,depthWrite:false})));
  return group;
}

import type { MotionMode } from '../world/v12-types';
const BIKE_MOTION:MotionMode={kind:'bike'},WALK_MOTION:MotionMode={kind:'walk'};
export async function openWalkthrough(opts: WalkOptions = {}) {
  if (document.querySelector('.walkthrough')) return;
  const host = document.createElement('section');
  host.className = 'walkthrough'; host.setAttribute('aria-label', '中山校園可步行3D導覽');
  host.innerHTML = hudTemplate(asset, base);
  document.body.append(host); document.body.style.overflow = 'hidden';
  const get = <E extends HTMLElement>(s: string) => host.querySelector<E>(s)!;
  /** Writing the same text still dirties layout; the HUD refreshes many times a second. */
  const setText = (el: HTMLElement, text: string) => { if (el.textContent !== text) el.textContent = text; };
  let party: WalkParty | undefined;
  let partyBikeSource: T.Object3D | undefined;
  // Keep only the ownership-registry reader so QA can inspect the room after disposal.
  let readPartyResources: WalkParty['resources'] | undefined;
  let cancelPendingParty = () => {};
  showInAppBrowserNotice(host, navigator.userAgent, () => party?.inviteLink ?? partyInviteUrl(opts.party));
  const stopLoadingTips = startLoadingTips(get('.walk-loading'), async () => ({
    chapters: await loadJson<{ dialogues: Record<string, { text: string }[]> }>('data/chapters.json', '故事資料').catch(() => undefined),
    campus: await loadJson<{ stories: { text: string; sources?: unknown[] }[] }>('data/campus-info.json', '校園資訊').catch(() => undefined),
  }));
  const status = get('.walk-status'); let statusTimer = 0;
  let encounters: EncounterEngine | undefined;
  let zoneLabels: Record<string,string> = {};
  let spotField: QuestSpotField | undefined;
  let rhythm:RhythmPerformance|undefined,rhythmOwner:string|undefined,movementRequested=false,playerMoved=false;
  let campusEvents: CampusEventEngine | undefined, eventStorage: EventCompletionStorage | undefined, eventCommitted: ReturnType<CampusEventEngine['snapshot']> | undefined, miniGameActive=false;
  let amenities: Amenities | undefined, stopLifeSync: (() => void) | undefined, nightMarket: NightMarket | undefined, festival: Festival | undefined, backhill: BackhillTrail | undefined, macaques: MacaqueTroops | undefined;
  // v17 W4 餐廳室內: schematic rooms under the hill; `eateries.active` is derived from the player's position.
  let eateries: EateryInteriors | undefined, eaterySpecs: EaterySpec[] = [];
  let quests: (QuestEngine & QuestPresentationEngine) | undefined, notebook: JournalView | undefined, npcDefinitions: NpcData | undefined, storageNotice = '';
  let refreshNotebook = () => {};
  const pocket = document.createElement('button'); pocket.className = 'quest-pocket'; pocket.hidden = true; host.append(pocket);
  pocket.addEventListener('click', () => openNotebook());
  /** Tour placement on start (gate / current goal); not for map arrivals, nor with ?spawn=arcade (QA tools). */
  const placeTour = !opts.target && new URLSearchParams(location.search).get('spawn') !== 'arcade';
  const say = (text: string, ms = 5000) => { status.textContent = text.trim(); clearTimeout(statusTimer); if (ms) statusTimer = window.setTimeout(() => status.textContent = '', ms); };
  const storageFailed = () => { storageNotice = '目前無法保存進度；此頁關閉後，部分進度可能遺失。'; say(storageNotice,9000); };
  window.addEventListener('campus-storage-error',storageFailed);
  const exitToMap = () => { host.remove(); document.body.style.overflow = ''; window.dispatchEvent(new Event('walkthrough-exit')); };

  let renderer: T.WebGLRenderer;
  /** QA only: a fixed eye for screenshots, applied after every camera rule. */
  let qaEye: { at: [number, number, number]; to: [number, number, number] } | undefined;
  let tier: Tier = initialTier();
  try { renderer = new T.WebGLRenderer({ stencil:true, antialias: !TIERS[tier].post, powerPreference: 'high-performance' }); }
  catch { exitToMap(); return; }
  configureShaderChecks(renderer);
  const coarse = matchMedia('(pointer:coarse)').matches;
  renderer.setSize(innerWidth, innerHeight);
  renderer.localClippingEnabled = true; renderer.shadowMap.enabled = true;
  // Count every pass of a frame (shadow, scene, bloom, composite) in one total.
  renderer.info.autoReset = false;
  renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.03;
  get('.walk-canvas').append(renderer.domElement);
  const scene = new T.Scene(); scene.background = new T.Color('#c4d8d8'); scene.fog = new T.Fog('#c4d8d8', 180, 600);
  const camera = new T.PerspectiveCamera(58, innerWidth / innerHeight, .075, 1100);
  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enabled = false; orbit.minDistance = 12; orbit.maxDistance = 650; orbit.maxPolarAngle = Math.PI * .48; orbit.enableDamping = true;
  const sun = new T.DirectionalLight('#fff0d0', 2.3); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -.0001; sun.shadow.normalBias = .12; scene.add(sun, sun.target);
  const sky = new CampusSky(scene, sun, renderer);
  // Night fill that travels with the player so characters never turn into silhouettes after dark.
  const fill = new T.PointLight('#d8e2ff', 0, 9, .5); scene.add(fill); // cool moonlit fill (art-direction-v4 §2.2)
  let post = TIERS[tier].post ? new PostPipeline(renderer, TIERS[tier].samples) : undefined;
  /** Tier changes touch DPR, post chain, bloom, shadows and outline reach together. */
  let tufts: GrassTufts | undefined, clouds: T.InstancedMesh | undefined;
  let growable: GrowableSurfaceField | undefined;
  /** Tier changes adjust grass and clouds live; tree leaf density and prop sets are chosen at load. */
  function applyTier(t: Tier) {
    if (clouds) clouds.count = Math.min(24, TIERS[t].detail.clouds);
    if (npcs) npcs.cap = NPC_CAP[t];
    if (tufts) tufts.limit = TIERS[t].detail.tufts;
    tier = t; const q = TIERS[t];
    const dpr = Math.min(devicePixelRatio, q.dprCap);
    if (dpr !== renderer.getPixelRatio()) renderer.setPixelRatio(dpr); // also resizes the canvas at its current logical size
    const { x: width, y: height } = renderer.getSize(new T.Vector2());
    if (width !== innerWidth || height !== innerHeight) renderer.setSize(innerWidth, innerHeight);
    if (q.post) {
      // MSAA samples are fixed per target. Size the replacement chain once.
      if (post?.samples !== Math.min(q.samples, renderer.capabilities.maxSamples)) {
        post?.dispose();
        post = new PostPipeline(renderer, q.samples);
      }
      post.setSize(innerWidth * dpr, innerHeight * dpr);
      post.bloomLayers = q.bloomLayers;
    } else if (post) {
      post.dispose();
      post = undefined;
    }
    renderer.shadowMap.enabled = q.shadows !== 'off'; sun.castShadow = q.shadows !== 'off';
    renderer.shadowMap.type = T.PCFShadowMap; // r186 dropped PCFSoft; soft tiers keep the larger map
    sun.shadow.radius = q.shadows === 'soft' ? 3 : 1;
    if (sun.shadow.mapSize.x !== q.shadowMap) { sun.shadow.mapSize.set(q.shadowMap, q.shadowMap); sun.shadow.map?.dispose(); sun.shadow.map = null; }
    renderer.shadowMap.needsUpdate = true;
    OUTLINE_UNIFORMS.uViewportH.value = innerHeight * renderer.getPixelRatio();
    for (const h of buildingHulls) h.visible = q.outlines === 'all';
    host.dataset.tier = t; lastShadowOverview = undefined;
  }
  const quality = new AdaptiveQuality(tier, t => { applyTier(t); say(`畫質自動調整為 ${t} 級以維持流暢`, 2500); });

  let v12:V12Runtime|undefined,v12Data:V12Data={issues:[]};
  let world: WalkWorld, physics: RapierController, lod: CampusLod, alive = true,sceneLoading=true;
  const startupJobs:Promise<unknown>[]=[];
  let shaderWarmupMs=0;
  let shaderWarmupStages:ShaderWarmupTiming|undefined,shaderWarmupPostMs=0;
  let characterWarmup:CharacterWarmupSamples|undefined,characterWarmupPrepareMs=0;
  const buildingHulls: T.Mesh[] = [];
  const obstacleField = new ObstacleField(); let propsReady = false, legacyPropsReady = false, bikeStandReady = false;
  const featureStatus: Record<string,string> = { props:'loading', legacyProps:'loading', quests:'loading', encounters:'loading', landmarks:'loading', bike:'loading',warmup:'loading' };
  let failEncounterScene = false;
  let terrainRef: Terrain | undefined, replacedOsm = new Set<string>(), landmarksReady = false;
  let campusData: WalkBuilding[] = [], structure: CampusStructure, uiStructure: CampusStructure, campusInfo: CampusInfo | undefined;
  let uiPlacements: Awaited<ReturnType<typeof loadPlacements>> | undefined;
  const landmarkBounds = new Map<string,T.Box3>(), landmarkAnchors: Record<string,T.Vector3> = {};
  let refreshLandmarkUi = () => {};
  try {
    const nav = await import('../walk-nav');
    const [buildings, access, s, terrain] = await Promise.all([
      nav.loadWalkBuildings(base),
      loadJson<{ floors: Record<string, WalkBuilding['floors'][number]['access']> }>('data/walkthrough/access-plan.json', '入口資料'),
      loadJson<CampusStructure>('data/walkthrough/campus-structure.json', '校園結構資料'),
      Terrain.load(asset),
      initPhysics(),
    ]);
    v12Data=await loadV12Data(asset);if(v12Data.issues.length)console.warn('v12 optional data',v12Data.issues);
    const placements = await loadPlacements(asset).catch(() => undefined);
    uiPlacements = placements; uiStructure = s;
    if (placements) {
      terrain.carves = landmarkCarves(placements, (x,z)=>terrain.heightAt(x,z));
      terrain.levels.push(...landmarkLevels(placements));
      // OSM blocks that a hand-modelled landmark replaces are never built (display or collision).
      const gone = new Set(Object.keys(placements).map(id => REPLACES[id]).filter(Boolean));
      replacedOsm = gone;
    }
    prepareV12Terrain(terrain,v12Data);
    if(v12Data.bus){const prepared=prepareBusRoutes(v12Data.bus.routes,(x,z)=>terrain.heightAt(x,z));v12Data.bus.routes=prepared.routes;for(const stop of v12Data.bus.stops)stop.berth.position[1]=terrain.heightAt(stop.berth.position[0],stop.berth.position[2]);console.info('v12 bus surface diagnostics',prepared.diagnostics);}
    campusData = buildings; structure = { ...s, context: { ...s.context, landmarks: s.context.landmarks.filter(l => !replacedOsm.has(l.id)) } };
    campusInfo = await loadJson<CampusInfo>('data/campus-info.json', '校園資訊').catch(() => undefined);
    eaterySpecs = await loadJson<unknown>('data/interiors/eateries.json', '餐廳室內').then(parseEateries).catch(e => { console.warn('eateries', e); return []; });
    for (const b of campusData) for (const f of b.floors) f.access = access.floors[f.id];
    world = buildWalkWorld(campusData, structure, terrain);
    const sports=buildV12Surfaces(terrain,v12Data);world.display.add(sports.display);world.collision.add(sports.collision);
    world.display.userData.sportsPolygons=[...(v12Data.sports?.facilities??[]).filter(f=>!f.id.includes('candidate')).map(f=>f.polygon),...(v12Data.bus?.forecourt?[v12Data.bus.forecourt.polygon]:[])];
    world.display.userData.placementAllowed=placementPolicy(terrain,v12Data);
    world.display.userData.roadExclusions = s.context.landmarks.filter(l => replacedOsm.has(l.id)).map(l => l.polygon);
    if (placements?.tunnel) {
      const profile=fullTunnelProfile(placements.tunnel,(x,z)=>terrain.heightAt(x,z));
      world.display.userData.treeBores=tunnelBores(profile);
      world.display.userData.hamasenTunnelProfile=profile;
    }
    decorateCampus(world, structure, terrain, TIERS[tier].detail.leaf);
    // v19 後山步道: signs, the boundary fence and gate, trail-side planting. Static; toonified with the rest of the display.
    try{backhill=new BackhillTrail(structure.context,terrain);world.display.add(backhill.group);}catch(error){console.warn('backhill trail',error);}
    if(structure.context.hamasen)world.display.add(
      hamasenStreetDetails(structure.context,terrain),
      hamasenStationDetails(structure.context.background,terrain),
      hamasenRailDetails(structure.context,terrain),
      hamasenFarLandmarks(terrain,backdropGround(terrain)),
    );
    lod = new CampusLod(world, structure);
    scene.add(world.display);
    clouds = buildClouds(24, world.spawn); clouds.count = TIERS[tier].detail.clouds; scene.add(clouds);
    const mask = world.display.userData.groundMask as GroundMask | undefined;
    if (mask) {
      growable = new GrowableSurfaceField(terrain, mask);
      growable.setRoads(structure.context.roads);
      // Include closed building interiors and artificial floors, even when an upper
      // storey is hidden in the inspector. Only explicit terrain/pad is growable.
      growable.setVolumes('campus', campusVegetationVolumes(world.display, world.frames.keys()));
      tufts = new GrassTufts(6000, growable); scene.add(tufts.mesh);
    }
    world.display.traverse(o => { if (o.name === 'Campus roads · OSM' || o.name === 'Landmark features') mergeStatic(o); });
    toonify(world.display);
    // Outline only building shells and landmark extrusions; never trees, props, ground or interiors.
    world.display.traverse(o => { if (/^Campus LOD |^Campus exterior /.test(o.name)) buildingHulls.push(...addOutlines(o, 'building')); });
    physics = new RapierController(world.collision);
    if (eaterySpecs.length) physics.addStatic(eateryCollision(eaterySpecs)); // collision only: a room is displayed while the player is inside
    const obstacles = (world.display.userData.obstacles ?? []) as Obstacle[];
    physics.addObstacles(obstacles); obstacleField.add(obstacles);
    // Before the outdoor paths are validated: the fence and the gate are part of what a route must respect.
    if(backhill){physics.addObstacles(backhill.obstacles);obstacleField.add(backhill.obstacles);}
    for(const lift of world.lifts)syncLift(lift);physics.setLiftObstacles(liftObstacles(world.lifts));
    const doors = doorConstraint(world.doors);
    const shore = shoreConstraint(terrain, (x,z,y)=>physics.supportAt(x,z,y),(x,z)=>v12?.allowsWater(x,z)??false,(x,z)=>v12Data.sea?.waterBodies.some(w=>insideWater([x,z],w.kind==='sea' ? v12?.seaSwim?.polygon??w.polygon : w.polygon))??false);
    physics.constrain = (position,velocity,h)=>{ doors(position,velocity,h); shore(position,velocity,h); };
    physics.teleport(world.spawn);
    terrainRef = terrain;
    startupJobs.push(addCampusProps(world, url => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url), asset, () => alive, (x,z,y)=>physics.supportAt(x,z,y), v12Data.seaExtras?.decorBoats)
      .then(specs => { if (!alive) return; physics.addObstacles(specs ?? []); obstacleField.add(specs ?? []); growable?.setVolumes('legacy-props', vegetationBoxes(specs ?? [])); toonify(world.display); featureStatus.legacyProps='ready'; })
      .catch(e => { featureStatus.legacyProps='degraded'; console.warn('campus props',e); })
      .finally(()=>{ legacyPropsReady=true;validateRoutes(); }));
    if (!placements) { landmarksReady = true; featureStatus.landmarks='degraded'; growable?.setReady(true); }
    if (placements) startupJobs.push(loadLandmarks(asset, placements, terrain).then(lm => {
      if (!alive) { disposeObject(lm.display); disposeObject(lm.collision); return; }
      const profile=world.display.userData.hamasenTunnelProfile as TunnelProfile | undefined;
      if(structure.context.hamasen && profile)hamasenEastPortalDetails(profile,lm.display);
      // Hand-modelled landmarks replace the OSM blocks and the v2 procedural features at those sites.
      world.display.traverse(o => { if (o.name.startsWith('Landmark features')) o.visible = false; });
      scene.add(lm.display); physics.addStatic(lm.collision);
      lm.display.traverse(object => {
        const landmarkId = object.userData.landmarkId as string | undefined;
        if (!landmarkId || (object.userData.portal && object.userData.portal !== 'west')) return;
        const id = REPLACES[landmarkId] ?? ({gate:'GATE',tunnel:'TUNNEL'} as Record<string,string>)[landmarkId] ?? landmarkId;
        const bounds = new T.Box3().setFromObject(object);
        if (bounds.isEmpty()) return;
        landmarkBounds.set(id,bounds);
        const anchor = bounds.getCenter(new T.Vector3()); anchor.y = bounds.max.y + 2;
        if (id === 'GATE') anchor.x = (uiPlacements?.gate?.centroid[0] ?? anchor.x) - 7.5;
        landmarkAnchors[id] = anchor;
      });
      refreshLandmarkUi();
      // Gate boom arms live in the merged visual GLB. Register their actual asset
      // bounds before announcing landmark readiness or validating outdoor routes.
      const barriers = gateBarrierObstacles(lm.display);
      physics.addObstacles(barriers); obstacleField.add(barriers);
      growable?.setVolumes('landmarks', lm.vegetationVolumes);
      growable?.setReady(true);
      landmarksReady = true; featureStatus.landmarks='ready'; validateRoutes();
    }).catch(e => { console.warn('landmarks', e); landmarksReady = true; featureStatus.landmarks='degraded'; validateRoutes(); }));
  } catch (e) {
    stopLoadingTips();
    get('.walk-loading').textContent = '校園圖資暫時無法開啟，請回到校園地圖。';
    get('.walk-welcome').hidden = true;
    get('[data-action=exit]').addEventListener('click', () => { alive = false; renderer.dispose(); orbit.dispose(); exitToMap(); }, { once: true });
    console.error(e); return;
  }

  // ---- character -------------------------------------------------------------------------
  const avatar = new Avatar(); scene.add(avatar.root);
  const fallback = capsuleFigure(); toonify(fallback); addOutlines(fallback, 'character'); avatar.setModel(fallback); avatar.face(-Math.PI / 2);
  const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const campus = new Campus();
  const look = () => campus.progress.player;
  const markChar = () => {
    host.querySelectorAll<HTMLElement>('[data-body]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.body === look().body)));
    const pal = get('.walk-palettes');
    pal.innerHTML = PALETTES[look().body].map((p, i) => `<button data-palette="${i}" role="radio" aria-checked="${i === look().palette}" title="${p.name}" aria-label="${p.name}" style="--c1:${p.look.top};--c2:${p.look.bottom}"></button>`).join('');
  };
  let loading = '';
  const loadCharacter = () => {
    const body = look().body, key = modelFor(body), palette = look().palette, token = `${key}:${palette}`;
    loading = token;
    return gltf.loadAsync(asset(`models/characters/${key}.glb`)).then(g => {
      if (!alive || loading !== token) { disposeObject(g.scene); return; }
      // glTF characters face +Z; the avatar's facing math assumes -Z.
      g.scene.rotation.y = Math.PI;
      toonify(g.scene); recolor(g.scene, PALETTES[look().body][palette].look, true); addOutlines(g.scene, 'character');
      avatar.eyeOffset = new T.Vector3(...HEAD_EYE_OFFSET[body]); // first person on the ground follows this body's eyes
      avatar.setModel(g.scene, g.animations);
    }).catch(() => say('角色模型載入失敗，改用簡易人物。', 3000));
  };
  const nick = get<HTMLInputElement>('.walk-nick input');
  nick.value = look().nickname;
  nick.addEventListener('change', () => { campus.setPlayer({ nickname: nick.value }); nick.value = look().nickname; });
  markChar(); startupJobs.push(loadCharacter());

  // ---- camera & modes --------------------------------------------------------------------
  const rig = new CameraRig(camera, (a, b, r) => physics.sweep(a, b, r));
  rig.touch = coarse; rig.settleFov();
  rig.yaw = -Math.PI / 2; rig.snap(physics.position);
  let walking = false, overview = true, inspectedBuilding = 'SC';
  const buildingSelect = get<HTMLSelectElement>('[data-building]'), floorSelect = get<HTMLSelectElement>('[data-floor]');

  function chooseMode(isOverview: boolean, campusBuilding = false) {
    if(sceneLoading)return;
    if(isOverview)navIntent = undefined; // looking around in overview: do not yank the player back when the navmesh lands
    if (isOverview) festival?.closePanel();
    overview = isOverview; walking = true;
    host.classList.toggle('is-overview', isOverview); get('.walk-welcome').hidden = true;
    orbit.enabled = isOverview;
    get('[data-action="walk"]').classList.toggle('is-active', !isOverview);
    get('[data-action="overview"]').classList.toggle('is-active', isOverview);
    if (document.pointerLockElement) document.exitPointerLock();
    if (isOverview) {
      const district=structure.context.hamasen?.polygon,foot=physics.position;
      if(!campusBuilding&&district&&insideWater([foot.x,foot.z],district)){
        orbit.target.copy(foot).y+=3;
        camera.position.copy(orbit.target).add(new T.Vector3(-36,56,44));
      }else{
        const group = campusData.find(b => b.id === inspectedBuilding) ?? campusData[0];
        const f = group.floors.find(f => f.level === 1) ?? group.floors[0];
        orbit.target.set((f.bounds[0]+f.bounds[2])/2,3,(f.bounds[1]+f.bounds[3])/2).applyMatrix4(world.frames.get(group.id)!);
        camera.position.copy(orbit.target).add(new T.Vector3(-70,80,75));
      }
      orbit.update();
    } else { floorSelect.value = 'all'; rig.snap(physics.position); startStoryWhenReady(); }
    updateUi();
  }
  function refreshCameraMode(){
    const label=`視角 V・${CAMERA_MODE_LABEL[rig.mode]}`;
    host.querySelectorAll<HTMLElement>('[data-action=camera]').forEach(button=>{
      // The phone button (in .walk-actions) has no V key, and the short label keeps it on one line.
      const text=button.closest('.walk-actions')?`視角・${CAMERA_MODE_LABEL[rig.mode]}`:label;
      button.textContent=text;button.setAttribute('aria-label',`${text}，按下切換視角`);
    });
  }
  function cycleCameraMode() {
    rig.cycleMode();refreshCameraMode();
    if(rig.firstPerson && !coarse && !cameraBlocked()){
      try { const request=renderer.domElement.requestPointerLock?.();request?.catch(()=>{}); } catch { /* dragging still works */ }
    } else if(document.pointerLockElement)document.exitPointerLock();
    say(rig.mode==='follow'?'跟隨視角：向前移動時轉回背後；拖曳後 1.5 秒暫停跟隨。':rig.mode==='free'?'自由視角：只由拖曳轉動，帶路也保持角度。':'第一人稱：由人物眼前看校園，可拖曳轉頭。',3500);
  }
  refreshCameraMode(); // Restoring first person never requests pointer lock.
  function toggleLock() {
    const locked = rig.toggleLock();
    get('[data-action=lock]').setAttribute('aria-pressed', String(locked)); get('[data-action=lock]').classList.toggle('is-active', locked);
    get('.walk-lock-badge').hidden = !locked;
    say(locked ? '視角已鎖定：角度與距離固定，再按 L 解除。' : '視角已解除鎖定，可拖曳轉動。', 2500);
  }
  const sound = new CampusSound();
  const soundVisibility = () => {sound.setHidden(document.hidden);if(!sceneLoading)lastTime=performance.now();};
  document.addEventListener('visibilitychange', soundVisibility);
  const soundLabel = () => host.querySelectorAll<HTMLElement>('[data-action=sound]').forEach(b => { if (!b.classList.contains('walk-icon')) b.textContent = sound.enabled ? '音樂 開' : '音樂 關'; b.setAttribute('aria-pressed', String(sound.enabled)); });
  soundLabel();
  host.addEventListener('pointerdown', () => sound.resumeIfEnabled(), { once: true });
  // Coast samples for the sea ambience (OSM water polygons, world metres).
  const coast = structure.context.water.filter(w => w.kind === 'coastline').flatMap(w => w.points);
  const seaProximity = (p: T.Vector3) => { let d = Infinity; for (const [x, z] of coast) d = Math.min(d, Math.hypot(x - p.x, z - p.z)); return T.MathUtils.clamp(1 - (d - 20) / 180, 0, 1); };
  let seaMix = 0, lastSea = 0;
  function cycleSky() {
    const order: SkyPreset[] = ['day', 'sunset', 'night'];
    const next = order[(order.indexOf(sky.preset) + 1) % order.length];
    if (festival?.active && next === festival.state.sky && !festival.skyLocked) { setSky(next); return; } // back to the room's own
    // In a festival the time of day belongs to everybody in the room; a countdown and its fireworks keep the night.
    if (festival?.active) { if (festival.skyLocked) say('倒數與煙火期間固定在夜晚。', 2500); else festival.request({ op: 'sky', sky: next }); return; }
    setSky(next); say(`時段：${PRESET_LABEL[next]}`, 2000);
  }
  /** The one place that changes the time of day. */
  function setSky(p: SkyPreset) {
    // A quest or the story asked during the fireworks: it gets its light when they are over.
    if (festival?.skyLocked) { laterSky = p; if (p !== 'night') say('倒數與煙火期間固定在夜晚，結束後會換成需要的時段。', 3000); return; }
    applySky(p);
  }
  let laterSky: SkyPreset | undefined;
  function applySky(p: SkyPreset) { sky.set(p); get('[data-action=sky]').textContent = `${PRESET_LABEL[p]} N`; }

  // ---- routes ----------------------------------------------------------------------------
  let festiveMood: 'xmas' | 'newyear' | undefined;
  const routeLine = new T.Group(); scene.add(routeLine);
  let navigation: { findPath: (a: T.Vector3, b: T.Vector3) => T.Vector3[]; dispose: () => void } | undefined;
  let navigationError = '導航網格載入中';
  // The navmesh (28.7 MB, 10 MB gzip) loads in the background and on a slow link is ready well after the
  // loading cover. A classroom (goTo) or cross-tunnel place (walkOutdoor) picked meanwhile is kept and run
  // once it is ready; any newer route request replaces it. A failed load is retried by the next such pick.
  let navigationStarted = false, navigationFailed = false, navIntent: (() => void) | undefined;
  const startNavigation = () => {
    if (navigationStarted || !alive) return; navigationStarted = true; navigationFailed = false; navigationError = '導航網格載入中';
    void import('../walk-nav').then(m => m.loadWalkNavigation(base, 'campus-science-engineering-v2', terrainRef?.surfaceVersion)).then(n => {
      if (!alive) { n.dispose(); return; } navigation = n; navigationError = '';
      refreshRestroomSearch();
      const wanted = navIntent; navIntent = undefined; wanted?.();
    }).catch(e => {
      navigationStarted = false; navigationFailed = true; navigationError = '自動帶路暫時未就緒；仍可自由探索。';
      if (navIntent) { navIntent = undefined; say(navigationError, 5000); }
      refreshRestroomSearch();
      console.warn('walk nav', String(e));
    });
  };
  startNavigation();
  /** Restroom search ranks by route length: redraw a restroom query still on screen when the navmesh settles. */
  const refreshRestroomSearch = () => { if (isRestroomSearch(normQuery(searchInput.value)) && searchInput.offsetParent && !get('.walk-results').hidden) searchInput.dispatchEvent(new Event('input')); };
  /** Only when the navmesh is missing: stop the current walk and keep this request until it is ready. */
  const waitForNavigation = (retry: () => void, message: string) => {
    if (navigation) return false;
    clearAuto(); navIntent = retry; startNavigation(); say(message, 5000); return true;
  };
  let guideOverride: GuideOverride | undefined, pocketAt = 0;
  const tipsFrom = performance.now() + 25000;
  let autoPath: T.Vector3[] = [], pathIndex = 0, autoDestination: WalkDestination | undefined, pendingDestination: WalkDestination | undefined;
  let progressTime = 0, replans = 0; const progressPosition = new T.Vector3();
  /** G set off and has not been called off: after each dialogue the walk carries on to the next goal. */
  let autoFollow = false, autoTarget: string | undefined, wasBlocking = false, autoCheckAt = 0;
  const disposeTree = (root: T.Object3D) => root.traverse(o => {
    if (o instanceof T.Mesh || o instanceof T.Line) { o.geometry.dispose(); for (const m of [o.material].flat()) m.dispose(); }
  });
  function clearRoute() { disposeTree(routeLine); routeLine.clear(); }
  function clearAuto(manual = false) {
    const was = autoPath.length > 0;
    autoPath = []; autoDestination = undefined; pendingDestination = undefined; autoTarget = undefined; navIntent = undefined; clearRoute();
    if (manual) autoFollow = false;
    if (manual && was) say('已暫停帶路，可自由探索。', 2500);
  }
  function drawRoute(path: T.Vector3[]) {
    clearRoute();
    for (const points of surfaceRouteSegments(path, routeSurface)) {
      routeLine.add(new T.Line(new T.BufferGeometry().setFromPoints(points), new T.LineBasicMaterial({ color: '#f2c94c', depthTest: true, depthWrite: false })));
    }
  }
  const routeSurface = {
    support: (x: number, z: number, y: number) => physics.supportAt(x, z, y),
    clear: (a: T.Vector3, b: T.Vector3) => physics.sweep(a.clone().add(new T.Vector3(0, .2, 0)), b.clone().add(new T.Vector3(0, .2, 0)), .04) >= a.distanceTo(b) - .02,
  };
  /** Auto-walk along the outdoor path network to a named anchor (non-walkable landmarks, story places). */
  /** Guiding starts outdoors. Every entry (search, map 「前往」, cards, G) asks this first and, inside a shop, leaves
   * the route, `autoPath` and `navIntent` as they are. */
  function inShop() { if (!eateries?.active) return false; if (menuOpen()) setMenu(false); say('先離開店內，再開始帶路。', 3000); return true; } // the menu would cover the hint
  function walkOutdoor(anchor: string) {
    if (inShop()) return;
    anchor = ({AD:'admin',IL:'library',GATE:'gate',TUNNEL:'tunnel-west'} as Record<string,string>)[anchor] ?? anchor;
    // A card whose place is indoors (the SC B1 coop) routes into that room through the building, not to an outdoor stop.
    const indoor = (campusInfo?.buildings?.[anchor]?.poi as { destination?: string } | undefined)?.destination;
    const room = indoor ? world.destinations.find(d => d.id === indoor) : undefined;
    if (room) { goTo(room); return; }
    if(!routesValidated) { say('場景碰撞與步道仍在準備，請稍候再開始帶路。');return; }
    routes?.avoid.splice(0);
    const tunnel = uiPlacements?.tunnel && terrainRef ? fullTunnelProfile(uiPlacements.tunnel,(x,z)=>terrainRef!.heightAt(x,z)) : undefined;
    const point = v12?.anchors()[anchor];
    const goal = anchor==='tunnel-east' ? tunnel?.east : anchor==='tunnel-west' ? tunnel?.west
      : routes?.anchor(anchor) ?? (point ? new T.Vector3(...point) : npcs?.anchorPoint(anchor));
    const p = goal ? planRoute(goal) : [];
    // Cross-tunnel routes need the navmesh, which may still be downloading: walk there once it is ready.
    if (!p.length && goal && crossesHamasenHandoff(physics.position, goal, hamasenEast) && waitForNavigation(() => walkOutdoor(anchor), '跨隧道路線需要導航資料，準備好會自動帶你走。')) return;
    if (!p.length) { say('找不到通往這裡的步道；請從地圖查看位置。', 5000); return; }
    clearAuto(); autoPath = p; pathIndex = 0; replans = 0; progressTime = performance.now(); progressPosition.copy(physics.position);
    autoDestination = { id: anchor, label: v12?.anchorLabel(anchor) ?? routes?.label(anchor) ?? anchor, position: p[p.length - 1].toArray() as [number, number, number], buildingId: anchor, floorId: 'outdoor' } as WalkDestination;
    chooseMode(false); drawRoute(p); say(`沿校園步道走到 ${autoDestination.label}`, 6000);
  }
  function goTo(destination: WalkDestination) {
    if(passenger.carried||v12?.ownsMotion)return;gestures.close();
    if(eateries?.active){say('先離開店內，再開始帶路。',3000);return;}
    routes?.avoid.splice(0);
    get('.walk-results').hidden = true; get<HTMLInputElement>('.walk-search input').blur(); clearAuto();
    if (!routesValidated) { say('場景碰撞與步道仍在準備，請稍候再開始帶路。'); return; }
    if (waitForNavigation(() => goTo(destination), '室內導航準備中，好了會自動帶你走過去。')) return;
    if (!physics.onGround) { pendingDestination = destination; chooseMode(false); say('落地後開始帶路。'); return; }
    const p = planRoute(new T.Vector3(...destination.position));
    if (!p.length) { say('找不到通往這裡的路線；請先走到道路上，或按「回到起點」再試。', 7000); return; }
    autoPath = p; pathIndex = 0; replans = 0; autoDestination = destination; progressTime = performance.now(); progressPosition.copy(physics.position);
    chooseMode(false); drawRoute(p); say(`帶你走到 ${destination.label}｜虛擬導覽，含示意路段`, 7000);
  }

  // ---- interaction -----------------------------------------------------------------------
  const liftPanel = get('.walk-lift');
  const passenger=new LiftPassenger();
  let panelLift:WorldLift|undefined;
  let carriedCamera:{yaw:number;pitch:number;distance:number;locked:boolean;doorYaw?:number}|undefined;
  const liftPoses=new WeakMap<WorldLift,string>();
  let cachedLiftObstacles=liftObstacles(world.lifts),lastBusObstacleKey='';
  const cabinLift=()=>world.lifts.find(l=>insideLift(l,physics.position));
  function clearPassenger(){passenger.clear();panelLift=undefined;liftPanel.hidden=true;if(carriedCamera){rig.yaw=carriedCamera.yaw;rig.pitch=carriedCamera.pitch;rig.distance=carriedCamera.distance;rig.locked=carriedCamera.locked;carriedCamera=undefined;}input.release();rig.protect();}
  function showLift(lift:WorldLift) {
    const state=lift.runtime.snapshot;
    if(panelLift!==lift||liftPanel.hidden){
      liftPanel.innerHTML = `<strong>${safe(lift.buildingId)} 電梯</strong><p data-lift-status role="status" aria-live="polite"></p><div>${lift.stops.map((s,i) => `<button type="button" data-stop="${safe(s.floorId)}">${i<9?`${i+1} · `:''}${safe(s.label)}</button>`).join('')}<button type="button" data-lift-hold>開門</button></div>`;
    }
    panelLift=lift;liftPanel.hidden=false;
    const label=lift.stops.find(s=>s.floorId===(state.atFloorId??state.targetFloorId))?.label??'';
    setText(liftPanel.querySelector('[data-lift-status]')!,`${state.phase==='moving'?'前往':state.phase==='open'?'已開門':'停靠'} ${label}・可繼續選層`);
    liftPanel.querySelectorAll<HTMLButtonElement>('[data-stop]').forEach(b=>{b.setAttribute('aria-pressed',String(state.requestedFloorIds.includes(b.dataset.stop!)));if(state.atFloorId===b.dataset.stop)b.setAttribute('aria-current','true');else b.removeAttribute('aria-current');});
    liftPanel.querySelector<HTMLButtonElement>('[data-lift-hold]')!.disabled=state.phase==='moving';
  }
  function selectLiftFloor(id:string){const lift=cabinLift();if(!lift)return;clearAuto(true);lift.runtime.select(id);showLift(lift);}
  function liftKey(k:string){const lift=cabinLift();if(!lift)return false;if(/^[1-9]$/.test(k)){const stop=lift.stops[Number(k)-1];if(stop)selectLiftFloor(stop.floorId);return true;}if(k==='e'){lift.runtime.holdOpen();showLift(lift);return true;}return false;}
  liftPanel.addEventListener('click', e => {
    const target=e.target as HTMLElement,id=target.closest<HTMLElement>('[data-stop]')?.dataset.stop;
    if(id)selectLiftFloor(id);else if(target.closest('[data-lift-hold]'))cabinLift()?.runtime.holdOpen();
  });
  // v20 隨地坐下、躺下: a lasting pose from the gesture menu (5, 6). `tick()` in the frame ends it when anything
  // else takes the player (walk, route, bike, lift, bus, water, bench, activity, teleport).
  const groundEye=new T.Vector3();
  const groundPoses=new GroundPoses({
    context:()=>({walking:walking&&!overview,onGround:physics.onGround||physics.airborneFor<=.15,ownsMotion:!!v12?.ownsMotion||!!v12?.locked||!!v12?.hideAvatar,riding:bike.riding,
      carried:passenger.carried||!!cabinLift(),seated:avatar.seated||eventPose.requested||eventPose.sitting,activity:!!rhythm||!!quiz?.open,
      // Photo mode moves its own camera with the same keys: the pose stays for the picture.
      moving:!photo.active&&(input.stick.lengthSq()>.01||['w','a','s','d','arrowup','arrowdown','arrowleft','arrowright'].some(k=>input.keys.has(k))),
      routing:autoPath.length>0||!!pendingDestination,position:physics.position,heading:avatar.heading}),
    space:(id,foot,heading)=>groundPoseSpace(GROUND_POSE_SHAPE[id],foot,heading,{sweep:(a,b,r)=>physics.sweep(a,b,r),supportAt:(x,z,y)=>physics.supportAt(x,z,y),fieldClear:(a,b,r)=>obstacleField.clear(a,b,r)}),
    apply:id=>{avatar.setGroundPose(id);rig.setGroundView(id?{...GROUND_POSE_SHAPE[id],heading:avatar.heading,eye:()=>avatar.eyePoint(groundEye)}:undefined);},
    say,
  });
  const gestures=new GestureMenu(host,id=>{
    if(isGroundPose(id)){groundPoses.choose(id);return;}
    groundPoses.stand();
    avatar.gesture(id);
    party?.gesture(id);
    npcs?.reactToGesture(id,physics.position,avatar.heading,target=>{
      const from=physics.position.clone().add(new T.Vector3(0,1.3,0)),to=target.clone().add(new T.Vector3(0,1.3,0));
      return physics.sweep(from,to,.04)>=from.distanceTo(to)-.45;
    });
  },()=>{input.release();input.mode=gestures.open?'menu':director?.ui.dialogueOpen?'dialogue':menuOpen()?'menu':photo.active?'photo':'walk';});
  function toggleGestures(){if(v12?.ownsMotion||passenger.carried||overview||!walking||bike.riding||avatar.seated||rhythm||quiz?.open||guide.open||notebook?.open||menuOpen()||(!!director?.blocking&&!director?.ui.dialogueOpen))return;clearAuto(true);gestures.toggle();if(gestures.open&&document.pointerLockElement)document.exitPointerLock();}
  type Candidate = InteractionAction & { label:string; targetLabel?:string; point:T.Vector3; run:()=>void };
  let selectedInteraction: string | undefined;
  let shownInteractions: Candidate[] = [];
  function interactionCandidates(): Candidate[] {
    if (passenger.carried || gestures.open || (eventPose.sitting && !amenities?.freeSitting) || rhythm || notebook?.open || menuOpen() || overview || !walking || photo.active || quiz?.open || director?.blocking || guide.open) return [];
    const p=physics.position, out:Candidate[]=[];
    const add=(id:string,label:string,priority:number,point:T.Vector3|undefined,run:()=>void,targetId=id,actionId=id)=>{if(point)out.push({id,targetId,actionId,targetLabel:targetId.startsWith('npc:')?npcs?.displayName(targetId.slice(4)):undefined,label,priority,point:point.clone(),distance:p.distanceTo(point),run});};
    // v17 free seat: only its own rows (站起來、看書、下一頁) while seated.
    if(eventPose.sitting){for(const a of amenities?.seatedCandidates()??[])add(a.id,a.label,a.priority,a.point,a.run,a.targetId,a.actionId);return orderInteractions(out);}
    // v17 W4: inside an eatery only its own rows, like the fitness room. The room lies under unrelated ground.
    if(eateries?.active){for(const a of eateries.roomActions(p))add(a.id,a.label,a.priority,a.point,a.run);for(const a of amenities?.candidates(p)??[])add(a.id,a.label,a.priority,a.point,a.run,a.targetId,a.actionId);return orderInteractions(out);}
    for(const a of v12?.actions(p)??[])add(a.id,a.label,a.priority??85,a.point,a.run);
    if(v12?.ownsMotion||v12?.fitness.portal||v12?.waterEvents?.blocking)return orderInteractions(out);
    const focused=quests?.progress.tracked;
    const action=campusEvents && campusEventAction(campusEvents,eventWorld(),eventPaused() || eventQueue.busy);
    if(action)add(action.id,action.label,115,p,()=>{if(campusEvents && campusEventAction(campusEvents,eventWorld(),eventPaused())?.actionId===action.actionId){eventQueue.push(campusEvents.act(action.actionId));eventQueue.flush();}},action.targetId,action.actionId);
    if (director?.canInteract) add('story','繼續新生導覽',storyPriority(!!focused,director.blocking),director.goal()??p,()=>{director?.press();},director.goalTarget??'story',`story:${director.engine.progress.active??''}:${(director.engine.progress.fired[director.engine.progress.active??'']??[]).join(',')}`);
    const monkey=npcs?.get('m3-thief');
    if(chase.active && monkey && Math.hypot(p.x-monkey.position.x,p.z-monkey.position.z)<2.2) add('chase','拿回便當',95,monkey.position,()=>{chase.press(p);},'npc:m3-thief','retrieve');
    const encounter=encounters?.active;
    if(encounter && p.distanceTo(encounterTarget())<=encounterReach(encounter.phase)) add('encounter',encounter.phase==='offered'?'參與偶遇':'完成偶遇互動',90,encounterTarget(),()=>{pressEncounter();},`encounter:${encounter.instance}`,encounter.phase);
    for (const { definition: q, availability, disabled } of quests ? nearbyQuestOffers(quests, questWorld()) : []) {
      add(`accept:${q.id}`, questOfferLabel(q.title, availability), q.accept.chapterDone && q.accept.chapterDone === director?.engine.progress.done.at(-1) ? interactionPriority.newlyUnlocked : interactionPriority.acceptable, questPoint(q.accept.near), () => { void acceptSideQuest(q.id); }, q.accept.near, 'accept');
      const row = out.find(c => c.id === `accept:${q.id}`); if (row) row.disabled = disabled;
    }
    for(const v of quests?.list()??[]) {
      const step=v.step; if(!step || step.kind==='photo' || (step.when && step.when!==sky.preset))continue;
      const point=questPoint(step.target);if(!point || questDistance(step.target)>(step.radius??4))continue;
      add(`quest:${v.definition.id}`,step.target.startsWith('spot:')?spotField?.label(step.target.slice(5))??v.definition.title:v.definition.title,v.definition.id===focused?interactionPriority.tracked:interactionPriority.active,point,()=>{void sideQuestDialogue(v.definition.id);},step.target,`step:${step.id}`);
    }
    for (const person of talk?.candidate(p) ?? []) add(`talk:${person.id}`,`交談・${person.name}`,interactionPriority.talk,npcs?.get(person.id)?.position,()=>{talk?.pressId(person.id);},`npc:${person.id}`,'talk');
    if(bike.atStand(p)) add('bike','租腳踏車',70,bike.stand,()=>{ if (avatar.rideReady) bike.press(p); else say('腳踏車與人物姿勢仍在準備，請稍候。', 2500); });
    const lift=liftWins(world,p);
    if(lift) add('lift',insideLift(lift.lift,p)?'電梯面板':'呼叫電梯',60,lift.stop.approach,()=>{clearAuto(true);if(insideLift(lift.lift,p))showLift(lift.lift);else{lift.lift.runtime.call(lift.stop.floorId);say('已呼叫電梯，請等候開門後進入。');}},`lift:${lift.lift.id}`,lift.stop.floorId);
    for (const door of world.doors.filter(d=>d.position.distanceTo(p)<2.15)) {
      const expected=door.target;
      add(`door:${door.id}`,`${door.target?'關門':'開門'}・${door.label}`,50,door.position,()=>{
        const r=toggleDoorById(world,physics.position,door.id,expected);if(r.kind==='blocked')say('請先離開門口，再關門。');else if(r.kind!=='none')say(`${r.kind==='opened'?'打開':'關上'} ${r.door.label}｜室內配置為示意`,3000);
      },`door:${door.id}`,expected?'close':'open');
    }
    const nearbyLandmark=campusUi?.nearbyLandmark(p);
    if(nearbyLandmark) add(`landmark:${nearbyLandmark.id}`,`${nearbyLandmark.name}資訊`,40,nearbyLandmark.position,()=>{campusUi?.openCard(nearbyLandmark.id);faceCardSubject(nearbyLandmark.id,true);});
    if(!bike.riding)for(const a of festival?.actions(p)??[])add(a.id,a.label,a.priority,a.point,a.run);
    for(const a of amenities?.candidates(p)??[])add(a.id,a.label,a.priority,a.point,a.run,a.targetId,a.actionId);
    if(!bike.riding&&!campusEvents?.activity&&!eventQueue.busy&&!rhythm&&!chase.active)for(const a of eateries?.doorActions(p)??[])add(a.id,a.label,a.priority,a.point,a.run);
    if(campusUi?.nearStory) { const story=campusUi.nearStory; add('history','校園故事',45,p,()=>{if(campusUi.nearStory?.id===story.id)campusUi.interact(p);},`history:${story.id}`,'read'); }
    return orderInteractions(out);
  }
  let pickedByHand=false;
  function selectedCandidate() { return selectInteraction(interactionCandidates(),selectedInteraction,pickedByHand); }
  function cycleTarget(direction = 1) {
    const choices=interactionCandidates(), selected=cycleInteraction(choices,selectedInteraction,direction);
    selectedInteraction=selected?.id; pickedByHand=!!selected;
    shownInteractions=choices;
    input.release(); clearAuto(true);
  }
  function executeInteraction(shown: Candidate) {
    if (director?.blocking) return;
    const current=revalidateInteraction(interactionCandidates(),shown);
    if (current) { selectedInteraction=current.id; groundPoses.stand(); current.run(); }
    else say('這個項目已不在互動範圍或狀態已改變，請重新選擇。',2500);
  }
  function interact(eventTimestamp?:number) {
    if(v12?.key('e')){groundPoses.stand();return;} // a bus call, a water entry: an interaction like any other
    routeEventE(!!rhythm,()=>clapRhythm(eventTimestamp),interactNormally);
  }
  function interactNormally() {
    if(eventPose.sitting&&!amenities?.freeSitting)return;
    if(director?.blocking) { director.press(); return; }
    const candidate=shownInteractions.find(c=>c.id===selectedInteraction);
    if(candidate) executeInteraction(candidate);
    else say('靠近人物或互動物件後按 E；多個項目可點清單或按數字鍵。',2500);
  }
  function resetToSpawn() { clearAuto(); if(!moveSafely(world.spawn)) { say('起點附近沒有安全落點，請稍後再試或返回校園地圖。',7000); return; } party?.markDiscontinuity();clearPassenger();v12?.reset();gestures.close();recoveryFailed=false; avatar.face(-Math.PI / 2); rig.yaw = -Math.PI / 2; rig.pitch = -.18; rig.snap(physics.position); chooseMode(false); say('已回到理工長廊前的安全位置。'); }

  // ---- menu (Esc) ------------------------------------------------------------------------
  const menu = get('.walk-menu');
  get('.walk-menu-search').append(get('.walk-search')); get('.walk-menu-tools').append(get('.walk-toolbar'));
  const menuOpen = () => !menu.hidden;
  let openPartyConfirmation: (() => void) | undefined;
  function setMenu(open: boolean, tab?: string) {
    menu.hidden = !open;
    if (open) { festival?.closePanel(); notebook?.close(); input.release(); /* the map is a glance: guidance stays and resumes on close (motion is paused while the menu is open) */ if (tab !== 'map') { clearAuto(); autoFollow = false; } if (tab) showTab(tab); menu.querySelector<HTMLElement>('[data-tab][aria-selected=true]')?.focus(); }
    get('[data-action=menu]').setAttribute('aria-pressed', String(open));
  }
  function showTab(tab: string) {
    menu.classList.toggle('is-map', tab === 'map');
    if (tab === 'map' && document.pointerLockElement) document.exitPointerLock();
    menu.querySelectorAll<HTMLElement>('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    menu.querySelectorAll<HTMLElement>('[data-pane]').forEach(p => { p.hidden = p.dataset.pane !== tab; });
    if (tab === 'album') renderAlbum();
    if (tab === 'life') get('[data-pane=life]').innerHTML = amenities ? lifePanelHtml(amenities) : '';
    if (tab === 'map') renderMap();
  }
  let renderAlbum = () => {};
  let renderMap = () => {};
  menu.addEventListener('click', e => {
    const t = e.target as HTMLElement, tab = t.closest<HTMLElement>('[data-tab]')?.dataset.tab;
    if (tab) { showTab(tab); return; }
    if (t === menu) setMenu(false);
    // Mode buttons act and close the menu so the player sees the result.
    const a = t.closest<HTMLElement>('[data-action]')?.dataset.action;
    if (a && ['walk', 'overview', 'camera', 'lock', 'sky', 'reset', 'character'].includes(a)) window.setTimeout(() => setMenu(false), 0);
  });

  if (opts.party) {
    const launch = opts.party;
    const play = get('[data-pane=play]'), more = get('.walk-menu-more');
    const entry = document.createElement('button');
    entry.type = 'button'; entry.className = 'walk-button'; entry.textContent = '同行';
    more.prepend(entry);
    const form = document.createElement('form');
    form.hidden = true;
    form.className = 'walk-party-confirm';
    let storedFragment = launch.fragment;
    const copy = partyConfirmationCopy(launch.fragment !== '#mp');
    // Static copy only. Player-supplied text is assigned through the input value or textContent.
    form.innerHTML = `<h3>${copy.title}</h3><p>${copy.privacy}</p><p>${copy.storage}</p>
      <label>${copy.label}<input type="text" autocomplete="off" aria-describedby="walk-party-name-hint" placeholder="${copy.placeholder}"></label>
      <small id="walk-party-name-hint">${copy.nameHint}</small>
      <div><button class="walk-button primary" type="submit">${copy.confirm}</button>
      <button class="walk-button" type="button" data-party-cancel>${copy.cancel}</button></div>`;
    const mount = document.createElement('div');
    mount.className = 'walk-party-panel';
    const feedback = document.createElement('p');
    feedback.className = 'walk-menu-note'; feedback.setAttribute('role', 'status'); feedback.hidden = true;
    play.prepend(feedback, form, mount);
    const nickname = form.querySelector('input')!, submit = form.querySelector('button')!;
    let generation = 0;
    const resetEntry = () => {
      generation++;
      form.hidden = true; entry.hidden = false; submit.disabled = false;
    };
    cancelPendingParty = resetEntry;
    openPartyConfirmation = () => {
      if (party || !form.hidden) return;
      setMenu(true, 'play');
      feedback.hidden = true;
      nickname.value = look().nickname;
      entry.hidden = true; form.hidden = false;
      form.scrollIntoView({block: 'nearest'});
      // Focusing a button avoids raising the phone keyboard before the user asks to edit.
      submit.focus();
    };
    entry.addEventListener('click', openPartyConfirmation);
    form.querySelector('[data-party-cancel]')!.addEventListener('click', () => {
      resetEntry(); setMenu(false);
      get(walking ? '.walk-hudbar [data-action=menu]' : '.walk-welcome [data-action=start]').focus();
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (form.hidden || submit.disabled || party || !alive) return;
      const ticket = ++generation, profile = { ...look(), nickname: nickname.value };
      submit.disabled = true;
      try {
        const module = await loadConfirmedParty(launch);
        if (!module || !alive || ticket !== generation) return;
        const room = await module.prepareParty({
          host, scene, loadCharacter: body => gltf.loadAsync(asset(`models/characters/${modelFor(body)}.glb`)),
          locate: module.floorLookup(world.floors, inverseFrames, structure.stairCores),
          cloneVehicle: kind => kind === 'bike' ? partyBikeSource?.clone(true) : v12?.clonePartyCraft(kind),
          clonePaddle: kind => v12?.clonePartyPaddle(kind),
          seatAt: p => npcs?.seats.at(p),
          festival: change => festival?.roomChanged(change),
          destinationLabel: (carrier, id) => {
            if (carrier === 'bus') return v12Data.bus?.stops.find(stop => stop.id === id)?.name;
            const floor = floorById.get(id);
            if (!floor) return;
            const name = campusData.find(b => b.id === floor.buildingId)?.name ?? floor.buildingId;
            return `${name} ${floor.data.label}`;
          },
          floorLabel: (building, floor, sameBuilding) => {
            const name = campusData.find(b => b.id === building)?.name;
            const record = floor && floorById.get(floor);
            if (!record || record.buildingId !== building) return name;
            return sameBuilding || !name ? record.data.label : `${name} ${record.data.label}`;
          },
          hosted: fragment => {
            if (alive && ticket === generation && rememberHostedInvite(fragment, storedFragment)) storedFragment = fragment;
          },
          finished: message => {
            if (ticket !== generation) return;
            party?.dispose();
            party = undefined; festival?.leave();
            resetEntry();
            const text = message ?? '已離開同行房間，繼續單人導覽。';
            feedback.textContent = text; feedback.hidden = false;
            if (!menuOpen()) say(text, 6500);
          },
        }, launch, profile);
        if (!alive || ticket !== generation) { room.dispose(); return; }
        form.hidden = true;
        party = room; festival?.join(room.festivalRoom);
        readPartyResources = room.resources;
        room.join();
      } catch {
        if (!alive || ticket !== generation) return;
        party?.dispose(); party = undefined; festival?.leave(); resetEntry();
        const text = '無法開啟同行房間，仍可繼續單人導覽。';
        feedback.textContent = text; feedback.hidden = false;
        if (!menuOpen()) say(text, 6500);
      }
    });
  }

  // ---- photo mode (P) --------------------------------------------------------------------
  const photo = new PhotoMode({
    host, camera, canvas: renderer.domElement,
    sweep: (a, b, r) => physics.sweep(a, b, r),
    // Inside a shop the floor is the room's: the hill above it would lift the camera into the ceiling.
    ground: (x, z) => eateries?.floor ?? (terrainRef ? terrainRef.heightAt(x, z) : -.055),
    setSky: p => { if (festival?.skyLocked) say('倒數與煙火期間固定在夜晚。', 2500); else setSky(p); }, caption: () => festival?.caption(),
    sky: () => sky.preset, cue: id => sound.cue(id),
    saved: () => campus.count('photo.saved'),
    recordShot: () => {
      // Measured from where the player stands: the photo camera orbits 4.5 m out and can roam 15 m, a viewpoint is a place to stand on.
      const at = physics.position.clone(), preset = sky.preset;
      const distances = new Map((quests?.data.quests ?? []).flatMap(q=>q.steps.map(step=>[step.target,questPoint(step.target)?.distanceTo(at) ?? Infinity] as const)));
      const snapshot: QuestWorld = { distanceTo:t=>distances.get(t)??Infinity, timeOfDay:()=>preset };
      return () => { const before=quests?.progress.journal.length; quests?.notifyPhoto(snapshot); if (quests && quests.progress.journal.length !== before) say('照片已收進手帳，拍攝任務完成這一步。'); };
    },
    exited: () => rig.snap(physics.position),
  });
  function enterPhoto() {
    if (v12?.ownsMotion || passenger.carried || overview || !walking || director?.blocking) return;
    gestures.close();setMenu(false); clearAuto(); autoFollow = false; photo.enter(physics.position, rig.yaw);
  }

  // ---- rental bike (gate → campus on wheels) ---------------------------------------------
  const occAt = (x: number, z: number) => (world.display.userData.occupancy as { at(x: number, z: number): number } | undefined)?.at(x, z) ?? 0;
  /** Open ground near the gate for the rental stand (first free cell spiralling out from a spot beside it). */
  const standSpot = (() => {
    const gx = -78, gz = 603; // across the gate from where a fresh tour starts, so it never blocks the first view
    for (let r = 0; r < 14; r++) for (let a = 0; a < 16; a++) {
      const x = gx + Math.cos(a / 16 * Math.PI * 2) * r, z = gz + Math.sin(a / 16 * Math.PI * 2) * r;
      if (occAt(x, z) === 0 && occAt(x + 2, z) === 0 && occAt(x - 2, z) === 0) return new T.Vector3(x, terrainRef ? terrainRef.heightAt(x, z) : 0, z);
    }
    return new T.Vector3(gx, terrainRef ? terrainRef.heightAt(gx, gz) : 0, gz);
  })();
  const bike = new Bike({
    stand: standSpot,
    rented: () => campus.progress.flags.includes('v4.bike'),
    rent: () => campus.setFlag('v4.bike'),
    outdoors: p => occAt(p.x, p.z) !== 1 && p.y < (terrainRef ? terrainRef.heightAt(p.x, p.z) : 0) + 1.2,
    say, cue: id => sound.cue(id),
  });
  function toggleBike() {
    if(v12?.ownsMotion||v12?.fitness.portal||eateries?.active)return;
    if (!bike.riding && !avatar.rideReady) { say('腳踏車與人物姿勢仍在準備，請稍候。', 2500); return; }
    groundPoses.stand();bike.toggle(physics.position);
    if(bike.riding && (eventPose.requested || rhythm))cancelCampusActivity();
  }
  scene.add(bike.standGroup);
  startupJobs.push(new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(asset('models/campus/bicycle.glb')).then(g => {
    if (!alive) { disposeObject(g.scene); return; }
    toonify(g.scene);
    // Stand: three parked bikes and a sign; the ridden bike is a fourth copy under the avatar.
    partyBikeSource = g.scene;
    const parked:T.Object3D[]=[];
    for (let k = 0; k < 3; k++) { const c = g.scene.clone(); c.position.set(k * .7 - .7, 0, 0); c.rotation.y = Math.PI / 2; bike.standGroup.add(c); parked.push(c); }
    const sign = makeDoorSign('租借腳踏車 E'); sign.position.set(0, 1.6, -.6); sign.rotation.y = Math.PI; bike.standGroup.add(sign); parked.push(sign);
    const parkedBounds=parked.map(part=>new T.Box3().setFromObject(part));
    // Three bikes of 15 parts each are one draw; the parts above only gave their bounds.
    bike.standGroup.remove(...parked.slice(0,3));for(const m of mergeParts(parked.slice(0,3),true)){m.name='Parked bikes';bike.standGroup.add(m);}
    const obstacles:Obstacle[]=parkedBounds.map((bounds,i)=>{const center=bounds.getCenter(new T.Vector3()),half=bounds.getSize(new T.Vector3()).multiplyScalar(.5);return {id:`rental:${i}`,shape:'box',center:center.toArray(),half:[Math.max(.06,half.x),Math.max(.06,half.y),Math.max(.06,half.z)]};});
    physics.addObstacles(obstacles);obstacleField.add(obstacles);featureStatus.bike='ready';
    growable?.setVolumes('bike-stand', vegetationBoxes(obstacles));
    const ride = g.scene.clone(); ride.rotation.y = 0; ride.position.y = 0;
    const holder = new T.Group(); holder.name = 'Ridden bike'; holder.add(ride); avatar.setVehicle(holder);
  }).catch(e => {featureStatus.bike='degraded';console.warn('bike', e);}).finally(()=>{bikeStandReady=true;validateRoutes();}));

  // ---- input -----------------------------------------------------------------------------
  // H / the `?` icon: open the menu's 操作說明 tab, or close the menu when that tab is already showing.
  const toggleHelp = () => { if (helpShortcut(menuOpen(), menu.querySelector('[data-tab=help]')?.getAttribute('aria-selected') === 'true') === 'close') setMenu(false); else setMenu(true, 'help'); };
  // First-run guide (spec-v7 Lane C): waits until the player is walking with no dialogue, card, menu, journal, quiz or photo mode up.
  const guide = new FirstRunGuide(host, {
    walking: () => walking && !overview && !!get('.walk-welcome').hidden && !!get('.walk-loading').hidden,
    blocked: () => !!director?.blocking || menuOpen() || !!notebook?.open || photo.active || !!quiz?.open,
    help: () => setMenu(true, 'help'),
  }, { coarse });
  const tips = new ContextTips(host, coarse);
  get('[data-action=tips-reset]').addEventListener('click', () => { tips.reset(); say('提示已重設，用得到時會再出現。', 3000); });
  // Register before WalkInput's capture listener, which owns/stops the event. Keep input.ts untouched.
  let rhythmKeyTimestamp:number|undefined;
  const captureRhythmKey=(event:KeyboardEvent)=>{if(event.key.toLowerCase()==='e')rhythmKeyTimestamp=event.timeStamp;};
  window.addEventListener('keydown',captureRhythmKey,{capture:true});
  // Esc with a locked mouse goes to the browser, not to the page: in 觀賞模式 losing the lock brings the interface back.
  let restoredAt=-Infinity;
  const lockLost=()=>{if(!document.pointerLockElement&&festival?.watching&&input.mode==='walk'&&document.hasFocus()){restoredAt=performance.now();festival.showUi();}};
  document.addEventListener('pointerlockchange',lockLost);
  const input = new WalkInput(renderer.domElement, get('.walk-joystick'), get('.walk-stick'), {
    modal(k, mode) {
      if(festival?.wishOpen){festival.wishKey(k);return;}
      if (menuOpen() && (k === 'k' || (k === 'escape' && menu.classList.contains('is-map')))) {
        setMenu(k === 'k' && !menu.classList.contains('is-map'), 'map'); return;
      }
      if (k === 'k' && mode === 'carried') { setMenu(true, 'map'); return; }
      if(v12?.locked&&k==='escape'){if((v12.fitness.equipment||v12.onBus)&&v12.key(k))return;setMenu(!menuOpen(),'play');return;}
      if(v12?.key(k))return;
      if(passenger.carried){liftKey(k);return;}
      if(gestures.open){gestures.key(k);return;}
      if(k==='t'){toggleGestures();return;}
      if (guide.open) { guide.key(k); return; }
      if (notebook?.open) { notebook.key(k); return; }
      if (mode === 'dialogue') director?.ui.key(k);
      else if (mode === 'photo') photo.key(k);
      else if (mode === 'menu' && quiz?.open) quiz.key(k);
      else if (mode === 'menu') { if (k === 'j') { openNotebook(); return; } if (k === 'h') { toggleHelp(); return; } if (k === 'escape') setMenu(false); else if (k === '/') { setMenu(true, 'play'); get<HTMLInputElement>('.walk-search input').focus(); } }
    },
    press(k) {
      if(k==='escape'&&performance.now()-restoredAt<400)return; // the same Esc that let go of the mouse
      if(k==='escape'&&festival?.watching){festival.showUi();return;}
      if(k==='escape'&&festival?.panelOpen){festival.closePanel();return;}
      if(v12?.locked&&k==='escape'){if((v12.fitness.equipment||v12.onBus)&&v12.key(k))return;setMenu(!menuOpen(),'play');return;}
      if(v12?.key(k))return;
      if(passenger.carried){liftKey(k);return;}
      if(gestures.open){gestures.key(k);return;}
      if(k==='t'){toggleGestures();return;}
      if(liftKey(k))return;
      if (k === 'f') { if (!overview) festival?.togglePanel(); return; }
      if (k === 'x') { festival?.quick(); return; }
      if (k === 'j') { openNotebook(); return; }
      if (k === 'h') { toggleHelp(); return; }
      if (k === 'escape' && campusEvents?.activity && !eventPaused()) { cancelCampusActivity(); return; }
      if (k === 'escape' && encounters?.active?.phase === 'active') { encounters.giveUp(); say('這次先放過它，下次再遇見！'); return; }
      if (k === 'escape' && chase.active) { chase.cancel(); say('放棄追逐。', 2500); return; }
      if (k === 'escape' && !autoPath.length && get('.walk-results').hidden) { setMenu(true, 'play'); return; }
      if (k === 'escape') { get('.walk-results').hidden = true; get<HTMLInputElement>('.walk-search input').blur(); input.release(); clearAuto(); autoFollow = false; say('已暫停帶路'); return; }
      if (k === '/') { setMenu(true, 'play'); get<HTMLInputElement>('.walk-search input').focus(); return; }
      if (k === 'k') { setMenu(true, 'map'); return; }
      if (k === 'm') { chooseMode(walking ? !overview : true); return; }
      if (k === 'v') { cycleCameraMode(); return; }
      if (k === 'l') { toggleLock(); return; }
      if (k === 'e') { interact(rhythmKeyTimestamp);rhythmKeyTimestamp=undefined;return; }
      if (k === 'n') cycleSky();
      if (k === 'p') enterPhoto();
      if (k === 'b') toggleBike();
      if (k === 'g') toggleFollow();
      if (k === 'q') switchLine();
      if (k === 'r') cycleTarget();
      if (/^[1-4]$/.test(k)) { const row=numberedInteractions(shownInteractions,selectedInteraction)[Number(k)-1]; if(row)executeInteraction(row); }
    },
    interactionListOpen: () => shownInteractions.length > 1,
    moveStarted() { avatar.cancelGesture();groundPoses.stand();movementRequested=true;eventPose.update(true,false);if(rhythm)cancelCampusActivity();if (!walking || overview) chooseMode(false); clearAuto(true); },
    look(dx, dy) { if(v12?.locked||passenger.carried||gestures.open)return; if (photo.active) photo.look(dx, dy); else rig.rotate(dx, dy); },
    zoom(d) { if(v12?.locked||passenger.carried||gestures.open)return; if (photo.active) photo.zoom(d); else rig.zoom(d); },
    canLook: () => !overview && !v12?.locked && !passenger.carried && !gestures.open,
  });
  v12=new V12Runtime({host,scene,data:v12Data,physics,avatar,asset,say,
    waterBusy:onShore=>!!(menuOpen()||overview||!walking||guide.open||notebook?.open||photo.active||director?.blocking||talk?.talking||
      quiz?.open||miniGameActive||!quests||onShore&&(chase.active||campusEvents?.activity||eventQueue.busy||encounters?.active||passenger.carried||bike.riding)),
    waterRecord:entry=>{quests?.record(entry);refreshNotebook();},
    waterStamp:id=>campus.stamp(id),markDiscontinuity:()=>party?.markDiscontinuity(),ground:(x,z)=>terrainRef!.heightAt(x,z),cue:id=>sound.cue(id),params:new URLSearchParams(location.search),inTown:(x,z)=>{const d=structure.context.hamasen?.polygon;return !!d&&insideWater([x,z],d);},modeChanged:()=>{
    if(document.pointerLockElement)document.exitPointerLock();if(campusEvents?.activity)cancelCampusActivity();clearAuto(true);input.release();bike.riding=false;avatar.riding=false;avatar.setSeated(false);physics.setRiding(false);passenger.clear();rig.snap(physics.position);rig.protect();
  }});
  startupJobs.push(v12.load());
  input.mode='menu';
  renderer.domElement.addEventListener('click', () => { if (rig.firstPerson && !overview && !coarse && !document.pointerLockElement && !cameraBlocked()) void renderer.domElement.requestPointerLock?.()?.catch(()=>{}); });
  host.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') { host.classList.add('has-touch'); if (!rig.touch) { rig.touch = true; rig.settleFov(); } } });
  if (coarse) {
    get('.walk-help').textContent = '左搖桿移動 · 右側拖曳轉頭 · 按鈕奔跑／互動／手勢／跳躍';
    // Phone players read touch controls first; the key tables stay below for keyboards on tablets.
    const pane = get('[data-pane=help]'), heading = [...pane.querySelectorAll('h3')].find(h => h.textContent === '手機操作');
    if (heading) pane.prepend(heading, heading.nextElementSibling!);
  }

  const searchInput = get<HTMLInputElement>('.walk-search input');
  // The last input's result is reused by Enter: a restroom search plans a route to every restroom.
  let lastSearch:{term:string;matches:WalkDestination[]}|undefined;
  const searchMatches=(term:string)=>lastSearch?.term===term?lastSearch.matches:(lastSearch={term,matches:searchDestinations(world.destinations,term,d=>{
    if(!routesValidated||!navigation)return Infinity;
    const path=planRoute(new T.Vector3(...d.position));
    return path.length?path.reduce((sum,p,i)=>sum+(i?p.distanceTo(path[i-1]):physics.position.distanceTo(p)),0):Infinity;
  })}).matches;
  const normQuery=(s:string)=>s.normalize('NFKC').toUpperCase().replace(/\s/g,'').replace(/露易莎/g,'路易莎').replace(/山海婁/g,'山海樓');
  const placeMatches=(term:string)=>(routes?.anchorIds ?? []).filter(id => normQuery(routes!.label(id)).includes(term)).slice(0, 8);
  searchInput.addEventListener('keydown',e=>{if(e.key!=='Enter')return;e.preventDefault();if(inShop())return;navIntent=undefined;const term=normQuery(searchInput.value);const first=searchMatches(term)[0];const firstPlace=placeMatches(term)[0];lastSearch=undefined;if(firstPlace&&!first){setMenu(false);walkOutdoor(firstPlace);}else if(first){setMenu(false);goTo(first);}});
  searchInput.addEventListener('input', () => {
    const term = normQuery(searchInput.value), results = get('.walk-results');
    if (!term) { results.hidden = true; return; }
    lastSearch = undefined; const matches = searchMatches(term);
    const places = placeMatches(term);
    results.innerHTML = matches.length || places.length ? places.map(id => `<button data-place="${safe(id)}"><strong>${safe(routes!.label(id))}</strong><small>校園步道 · 帶我走過去 →</small></button>`).join('') + matches.map(d => `<button data-destination="${safe(d.id)}"><strong>${safe(d.displayName && d.displayName !== d.label ? `${d.label} ${d.displayName}` : d.label)}</strong><small>${safe(d.floorId)} · 帶我走到門口 →</small></button>`).join('')
      : !navigation && isRestroomSearch(term) ? `<div class="walk-empty">${navigationFailed ? '導航資料暫時無法載入；選一間教室帶路可重試。' : '室內導航準備中，稍候會列出最近的廁所。'}</div>`
      : '<div class="walk-empty">找不到這個名稱。可試房號前綴，或選擇上方大樓與樓層探索。</div>';
    results.hidden = false;
  });
  host.addEventListener('click', e => {
    const target = e.target as HTMLElement;
    if((passenger.carried||v12?.locked)&&!target.closest('[data-stop],[data-bus-dest],[data-lift-hold],[data-action=door],[data-action=exit],[data-action=reset],[data-action=menu],[data-action=menu-close]'))return;
    const bodyBtn = target.closest<HTMLElement>('[data-body]'), palBtn = target.closest<HTMLElement>('[data-palette]');
    if (bodyBtn) { if (bodyBtn.dataset.body !== look().body) { campus.setPlayer({ body: bodyBtn.dataset.body as Body, palette: 0 }); markChar(); loadCharacter(); party?.appearance(look().body, look().palette); } return; }
    if (palBtn) { campus.setPlayer({ palette: Number(palBtn.dataset.palette) }); markChar(); loadCharacter(); party?.appearance(look().body, look().palette); return; }
    const place = target.closest<HTMLElement>('[data-place]')?.dataset.place;
    if (place) { if (inShop()) return; setMenu(false); walkOutdoor(place); return; }
    const destination = target.closest<HTMLElement>('[data-destination]')?.dataset.destination;
    if (destination) { if (inShop()) return; const d = world.destinations.find(d => d.id === destination); if (d) { setMenu(false); goTo(d); } return; }
    const action = target.closest<HTMLElement>('[data-action]')?.dataset.action;
    if((passenger.carried||v12?.locked)&&action!=='exit'&&action!=='reset'&&action!=='door'&&action!=='menu'&&action!=='menu-close')return;
    switch (action) {
      case 'start': case 'walk': chooseMode(false); break;
      case 'overview': chooseMode(true); break;
      case 'gesture': toggleGestures();break;
      case 'run': input.runToggle = !input.runToggle; break;
      case 'camera': cycleCameraMode(); break;
      case 'lock': toggleLock(); break;
      case 'door': interact(); break;
      case 'sky': cycleSky(); break;
      case 'sound': void sound.toggle().then(soundLabel); break;
      case 'jump': avatar.cancelGesture();groundPoses.stand();gestures.close();clearAuto(true); input.jump = true; break;
      case 'reset': if (menuOpen()) setMenu(false); resetToSpawn(); break;
      case 'menu': setMenu(!menuOpen(), 'play'); break;
      case 'festival': if(!menuOpen()&&!overview)festival?.togglePanel(); target.closest<HTMLElement>('button')?.blur(); break;
      case 'help': toggleHelp(); break;
      case 'journal': openNotebook(); break;
      case 'photo': enterPhoto(); break;
      case 'bike': toggleBike(); break;
      case 'menu-close': setMenu(false); break;
      // Back to walking first (chooseMode hides the welcome card), then reopen the card for body, colours and nickname.
      case 'character': chooseMode(false); markChar(); get('.walk-welcome').hidden = false; get<HTMLInputElement>('.walk-nick input').value = look().nickname; break;
      case 'restart-tour': if (confirm('重新開始新生導覽？保留角色、收藏、支線與校園手帳。')) { clearProgress(); location.reload(); } break;
      case 'clear-all': if (confirm('清除全部導覽、收藏、支線與手帳紀錄？此操作無法復原，角色與暱稱保留。')) { clearProgress(); clearCampus(true); quests?.clear(); campusEvents?.clear(); v12?.clearWaterProgress(); amenities?.log.clear(); localStorage.removeItem(QUEST_KEY); location.reload(); } break;
      case 'exit': close(); break;
    }
  });
  buildingSelect.innerHTML = campusData.map(b => `<option value="${safe(b.id)}">${safe(b.name)}</option>`).join(''); buildingSelect.value = 'SC';
  const floorOptions = () => { floorSelect.innerHTML = '<option value="all">全棟</option>' + world.floors.filter(f => f.buildingId === inspectedBuilding).map(f => `<option value="${safe(f.data.id)}">${safe(f.data.label)}</option>`).join(''); };
  floorOptions();
  buildingSelect.addEventListener('change', () => { inspectedBuilding = buildingSelect.value; floorOptions(); chooseMode(true, true); });
  floorSelect.addEventListener('change', () => { if (!overview) chooseMode(true, true); });
  const campusUi = campusInfo ? new CampusUi(host, scene, world, uiStructure, campusData, campusInfo, {
    goToBuilding: id => { if (inShop()) return; const d = world.destinations.find(d => d.id === `${id}-1F-entrance`); if (d) { chooseMode(false); goTo(d); } else { chooseMode(false); walkOutdoor(({AD:'admin',IL:'library',GATE:'gate'} as Record<string,string>)[id] ?? id); } },
    inspectBuilding: id => { chooseMode(true); buildingSelect.value = id; buildingSelect.dispatchEvent(new Event('change')); },
    focusLandmark: id => {
      const bounds = landmarkBounds.get(id);
      if (!bounds) { say('地標模型仍在載入，請稍候再查看。'); return; }
      clearAuto(); chooseMode(true);
      const center = bounds.getCenter(new T.Vector3()), size = bounds.getSize(new T.Vector3());
      const distance = Math.max(size.y, size.x / camera.aspect, size.z) / (2 * Math.tan(camera.fov * Math.PI / 360)) * 1.6;
      orbit.target.copy(center); const view=id==='AD'?new T.Vector3(0,.28,1):new T.Vector3(-.55,.30,1); camera.position.copy(center).add(view.normalize().multiplyScalar(distance)); orbit.update();campusUi?.focusLandmarkLabel(id);
      say(`查看全貌：${campusInfo?.buildings[id]?.name ?? (id==='GATE'?'校門校碑':id)}（拖曳旋轉，滾輪遠近）`,6000);
    },
    say,
  }, {ground:(x,z)=>physics.supportAt(x,z,terrainRef?.heightAt(x,z)??0)??terrainRef?.heightAt(x,z)??-.055,placements:uiPlacements,anchors:landmarkAnchors}) : undefined;
  refreshLandmarkUi = () => campusUi?.updateLandmarkAnchors(landmarkAnchors);
  refreshLandmarkUi();
  // Rotation re-bases the FOV even in modes that bypass the walking rig (photo, lift, bus, overview).
  const resize = () => { camera.aspect = innerWidth / innerHeight; rig.settleFov(); camera.updateProjectionMatrix(); applyTier(tier); };
  window.addEventListener('resize', resize);

  // ---- HUD refresh (7 Hz) ----------------------------------------------------------------
  const minimap = get<HTMLCanvasElement>('.walk-minimap'), ctx = minimap.getContext('2d')!;
  const minimapSheet = new CampusMinimap(v12Data.seaExtras, () => v12?.waterEvents?.view.points ?? []);
  const mapCanvas = get<HTMLCanvasElement>('.walk-map-canvas'), mapPick = get('.walk-map-pick'), mapGo = get('[data-map-go]'), mapInfo = get('[data-map-info]');
  const mapHidden = new Set<MapMarkerKind>();
  let collectionData: CollectionData | undefined;
  let mapMarkers: MapMarker[] = [], mapSelected: MapMarker | undefined, mapFrame = fitCampusFrame(1, 1);
  // v17 W4: inside a shop the campus map shows the room at its door. The player, the map centre and teammates in
  // the same room share this one projection; physics keeps the underground coordinates.
  const onMap = (p: T.Vector3) => eateries?.mapPoint(p) ?? p;
  const mateMarkers = (): MapMarker[] => { const all = party?.markers() ?? []; return eateries?.active ? all.map(m => { const q = eateries!.mapPoint(m)!; return { ...m, x: q.x, y: q.y, z: q.z }; }) : all; };
  let mapNotice = '', mapLoadFailed = false;
  let currentPlaceText = '中山・理工校園';
  let mapInitialized = false, mapTimer: ReturnType<typeof setTimeout> | undefined;
  const mapVisible = () => alive && menuOpen() && !get('[data-pane=map]').hidden;
  const mapPlaces: MapLabel[] = [];
  const landmarkIds: Record<string, string> = { ...REPLACES, 'liberal-arts': 'LA', gate: 'gate', tunnel: 'tunnel-west', seawall: 'sunset', 'sci-eng-arcade': 'arcade' };
  const landmarkNames: Record<string, string> = { LA: '文學院', gate: '校門', 'tunnel-west': '西子灣隧道', sunset: '海堤', arcade: '理工長廊' };
  const placeMarkers: MapMarker[] = [];
  for (const [key, placement] of Object.entries(uiPlacements ?? {})) {
    if (!placement.centroid) continue;
    const id = landmarkIds[key]; if (!id) continue;
    const [x, z] = placement.centroid;
    const label = campusInfo?.buildings[id]?.name ?? landmarkNames[id] ?? id;
    mapPlaces.push({ id: `building:${id}`, x, z, label, priority: 8 });
    placeMarkers.push({ id: `place:${id}`, kind: 'place', buildingId: id, x, y: terrainRef?.heightAt(x, z) ?? 0, z, label });
  }
  for (const facility of v12Data.sports?.facilities ?? []) {
    if (facility.id.includes('candidate')) continue;
    const [x, z] = polygonCenter(facility.polygon);
    mapPlaces.push({ id: facility.id, x, z, label: facility.name ?? facility.id, priority: 3, minScale: .45 });
  }
  const sea = v12Data.sea;
  for (const water of sea?.waterBodies ?? []) {
    const [x, z] = polygonCenter(water.kind==='sea' ? v12Data.seaExtras?.swim?.polygon ?? water.polygon : water.polygon);
    mapPlaces.push({ id: water.id, x, z, label: 'name' in water && typeof water.name === 'string' ? water.name : '游泳區', priority: 7 });
  }
  const seaCenter = sea?.center;
  const seaDesk = seaCenter && (seaCenter.rentalDesk ?? seaCenter.position);
  const seaPlace: MapMarker | undefined = seaDesk && {
    id: 'building:sea-center', kind: 'place', buildingId: 'sea-center',
    x: seaDesk[0], y: seaDesk[1], z: seaDesk[2], label: seaCenter?.name ?? '海域中心',
  };
  if (seaPlace) mapPlaces.push({ id: seaPlace.id, x: seaPlace.x, z: seaPlace.z, label: seaPlace.label, priority: 8 });
  const restroomMarkers: MapMarker[] = [];
  for (const floor of [...world.floors].sort((a, b) => a.y - b.y)) {
    if (restroomMarkers.some(m => m.buildingId === floor.buildingId)) continue;
    const room = floor.data.rooms.find(r => r.kind === 'restroom'), frame = world.frames.get(floor.buildingId);
    if (!room || !frame) continue;
    const [x, z] = polygonCenter(room.polygon), p = new T.Vector3(x, floor.y, z).applyMatrix4(frame);
    restroomMarkers.push({ id: `restroom:${floor.buildingId}`, kind: 'restroom', buildingId: floor.buildingId, x: p.x, y: p.y, z: p.z, label: `${campusData.find(b => b.id === floor.buildingId)?.name ?? floor.buildingId}・廁所` });
  }
  const busMarkers = busStopMarkers(v12Data.bus?.stops ?? []);
  const mapExtentPoints: MapPoint[] = [
    ...mapPlaces.map(p => [p.x, p.z] as const), ...busMarkers.map(p => [p.x, p.z] as const),
    ...(v12Data.sports?.facilities.flatMap(f => f.polygon) ?? []),
    ...waterMapExtent(sea, v12Data.seaExtras),
  ];
  const collectMarkers = () => {
    const out: MapMarker[] = [{ id: 'bike', kind: 'bike', x: bike.stand.x, y: bike.stand.y, z: bike.stand.z, label: '租車點' }, ...busMarkers, ...restroomMarkers,
      ...minimapSheet.destinationMarkers,
      ...placeMarkers.filter(m => !minimapSheet.buildings.some(b => b.id === m.buildingId))];
    if (seaPlace) out.push(seaPlace);
    const state = questWorld();
    for (const v of quests?.list() ?? []) {
      if (v.state?.status === 'completed' || (!v.state && !quests!.unlocked(v.definition, state))) continue;
      const point = questPoint(trackedTarget(v));
      if (point) out.push({ id: `quest:${v.definition.id}`, kind: 'quest', x: point.x, y: point.y, z: point.z, label: v.definition.title });
    }
    // Several stamps share one place; a single marker per place lists them all.
    const places = new Map<string, MapMarker>();
    for (const stamp of collectionData?.stamps ?? []) {
      if (stamp.grant === 'event' || campus.progress.stamps.includes(stamp.id)) continue;
      const place = String(stamp.at), known = places.get(place);
      if (known) { known.label += `、${stamp.name}`; continue; }
      const point = Array.isArray(stamp.at) ? new T.Vector3(stamp.at[0], physics.position.y, stamp.at[1]) : routes?.anchor(stamp.at) ?? npcs?.anchorPoint(stamp.at);
      if (point) places.set(place, { id: `stamp:${place}`, kind: 'stamp', x: point.x, y: point.y, z: point.z, label: `章戳・${stamp.name}` });
    }
    out.push(...places.values());
    if (party) out.push(...mateMarkers());
    return out;
  };
  renderMap = coalesceMapDraw(() => {
    clearTimeout(mapTimer); mapTimer = undefined;
    if (!mapVisible()) return;
    const box = mapCanvas.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
    if (!box.width || !box.height) return;
    const width = Math.round(box.width * dpr), height = Math.round(box.height * dpr);
    if (mapCanvas.width !== width || mapCanvas.height !== height) { mapCanvas.width = width; mapCanvas.height = height; }
    const ctx = mapCanvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!mapInitialized && minimapSheet.ready) {
      mapFrame = clampFrame(fitCampusFrame(box.width, box.height, minimapSheet.defaultView(mapExtentPoints)), minimapSheet.sheetBounds);
      mapInitialized = true;
    } else if (box.width !== mapFrame.width || box.height !== mapFrame.height) {
      const center = pointAt(mapFrame, mapFrame.width / 2, mapFrame.height / 2);
      mapFrame = clampFrame({ ...mapFrame, width: box.width, height: box.height, x0: center[0] - box.width / mapFrame.scale / 2, z0: center[1] - box.height / mapFrame.scale / 2 }, minimapSheet.sheetBounds);
    }
    mapMarkers = collectMarkers().filter(m => !mapHidden.has(m.kind) && markerVisible(m, mapFrame.scale));
    if (mapSelected && mapSelected.kind !== 'building' && !mapMarkers.some(m => m.id === mapSelected!.id)) { mapSelected = undefined; mapNotice = ''; }
    minimapSheet.drawOverview(ctx, mapFrame, mapMarkers, mapSelected?.id, onMap(physics.position), rig.yaw, guideOverride?.point ?? director?.goal(), mapPlaces.map(p => ({ ...p, label: minimapSheet.buildings.find(b => `building:${b.id}` === p.id)?.name ?? p.label })));
    const selectionText = mapSelected?.poi ? `${mapSelected.label}・${hamasenCardCategory(mapSelected.poi.kind, mapSelected.poi.category)}` : mapSelected?.label;
    setText(mapPick.querySelector('span')!, mapNotice || selectionText || (mapLoadFailed ? '地圖暫時無法載入，請重新進入校園。' : minimapSheet.ready ? '點選標記或建築，再按「帶我去」。' : '地圖載入中…'));
    mapInfo.hidden = !mapSelected?.poi || !campusUi;
    get('[data-map-place]').textContent = `你在：${currentPlaceText}`;
    get('[data-map-place]').title = `你在：${currentPlaceText}`;
    mapGo.hidden = !mapSelected;
    // No map work on the animation loop. This timer stops on close/disposal; a visible map updates at 3 Hz.
    mapTimer = setTimeout(renderMap, 350);
  });
  void minimapSheet.load(asset).then(() => renderMap()).catch(e => { console.warn('minimap', e); mapLoadFailed = true; renderMap(); });
  bindMinimapOpen(minimap, () => {
    if (photo.active || director?.blocking || notebook?.open || guide.open || quiz?.open || gestures.open) return;
    setMenu(true, 'map');
  });
  bindMapGestures(mapCanvas, {
    frame: () => mapFrame, bounds: () => minimapSheet.sheetBounds,
    change: frame => { mapFrame = frame; renderMap(); },
    pick: (x, y) => {
      mapNotice = '';
      mapSelected = minimapSheet.pickPlaceLabel(x, y, mapMarkers) ?? pickMarker(mapMarkers, mapFrame, x, y, 16);
      if (!mapSelected) {
        const b = minimapSheet.pickBuilding(mapFrame, x, y);
        if (b) {
          const [x, z] = polygonCenter(b.polygon);
          mapSelected = mapMarkers.find(m => m.id === HAMASEN_MAP_ALIASES[b.id]) ??
            { id: `building:${b.id}`, kind: 'building', buildingId: b.id, label: b.name, x, y: 0, z };
        }
      }
      renderMap();
    },
  });
  host.querySelectorAll<HTMLElement>('[data-map-zoom]').forEach(button => button.addEventListener('click', () => {
    mapFrame = zoomFrame(mapFrame, Number(button.dataset.mapZoom), mapFrame.width / 2, mapFrame.height / 2, minimapSheet.sheetBounds); renderMap();
  }));
  get('[data-map-center]').addEventListener('click', () => {
    const scale = Math.max(1, mapFrame.scale);
    mapFrame = clampFrame({ ...mapFrame, scale, x0: onMap(physics.position).x - mapFrame.width / scale / 2, z0: onMap(physics.position).z - mapFrame.height / scale / 2 }, minimapSheet.sheetBounds); renderMap();
  });
  host.querySelectorAll<HTMLElement>('[data-map-kind]').forEach(button => button.addEventListener('click', () => {
    const kind = button.dataset.mapKind as MapMarkerKind, show = mapHidden.has(kind);
    if (show) mapHidden.delete(kind); else mapHidden.add(kind);
    button.setAttribute('aria-pressed', String(show)); renderMap();
  }));
  mapInfo.addEventListener('click', () => {
    if (!mapSelected?.poi) return;
    setMenu(false);
    campusUi?.openCard(mapSelected.id);
  });
  mapGo.addEventListener('click', () => {
    const picked = mapSelected;
    if (!picked) return;
    if (inShop()) return; // before navIntent: a pick made inside a shop changes nothing
    navIntent = undefined; // the map pick is the newest request
    if (picked.poi) { setMenu(false); walkOutdoor(picked.id); return; }
    if (picked.kind === 'restroom') {
      // Reuse the route-aware restroom search, restricted to the building the player picked.
      const destination = searchDestinations(world.destinations.filter(d => d.buildingId === picked.buildingId), '廁所', d => {
        if (!routesValidated || !navigation) return Infinity;
        const path = planRoute(new T.Vector3(...d.position));
        return path.length ? path.reduce((sum, p, i) => sum + p.distanceTo(i ? path[i - 1] : physics.position), 0) : Infinity;
      })[0];
      if (!destination) { mapNotice = '目前找不到通往這棟廁所的路線。'; renderMap(); return; }
      setMenu(false); goTo(destination); return;
    }
    if (picked.kind === 'building' || picked.kind === 'place') {
      const id = picked.buildingId!;
      if (id === 'sea-center' && seaDesk) { setMenu(false); walkToPoint(new T.Vector3(...seaDesk), picked.label); return; }
      const anchorId = ({ AD: 'admin', IL: 'library', GATE: 'gate', TUNNEL: 'tunnel-west' } as Record<string, string>)[id] ?? id;
      const anchor = routes?.anchor(anchorId);
      if (anchor) { setMenu(false); walkToPoint(anchor, picked.label); return; }
      const entrances = world.destinations.filter(d => d.buildingId === id && d.category === 'entrance' && d.level === 1);
      const reachable = entrances.map(d => {
        const path = routesValidated ? planRoute(new T.Vector3(...d.position)) : [];
        return { d, length: path.length ? path.reduce((sum, p, i) => sum + p.distanceTo(i ? path[i - 1] : physics.position), 0) : Infinity };
      }).filter(v => Number.isFinite(v.length)).sort((a, b) => a.length - b.length);
      if (reachable[0]) { setMenu(false); walkToPoint(new T.Vector3(...reachable[0].d.position), picked.label); return; }
      mapNotice = `${picked.label}：目前沒有可用的步行入口。`; renderMap(); return;
    }
    setMenu(false);
    if (picked.kind === 'quest') { quests?.track(picked.id.slice(6), questWorld()); refreshNotebook(); followQuest(); }
    else walkToPoint(new T.Vector3(picked.x, picked.y, picked.z), picked.label);
  });
  let currentFloor = world.floors.find(f => f.buildingId === 'SC' && f.data.level === 1)!;
  const inverseFrames = new Map([...world.frames].map(([id, m]) => [id, m.clone().invert()]));
  const floorById = new Map(world.floors.map(f => [f.data.id, f]));
  const signWalls = buildDoorSignWalls(world, campusData, structure);
  const signs = new Map<string, T.Mesh>();
  let placeIndoors = false;
  const hamasenStreets = structure.context.roads.filter(r => r.id.startsWith('hamasen-') && r.name && !r.tunnel);
  function hamasenPlaceText(foot: T.Vector3) {
    let street: string | undefined, distance = 45 ** 2;
    for (const road of hamasenStreets) for (let i = 1; i < road.points.length; i++) {
      const [x, z] = road.points[i-1], dx = road.points[i][0] - x, dz = road.points[i][1] - z;
      const t = T.MathUtils.clamp(((foot.x-x)*dx + (foot.z-z)*dz) / (dx*dx + dz*dz || 1), 0, 1);
      const squared = (foot.x-x-t*dx)**2 + (foot.z-z-t*dz)**2;
      if (squared < distance) { distance = squared; street = road.name ?? undefined; }
    }
    return street?.startsWith('哈瑪星') ? street : street ? `哈瑪星・${street}` : '哈瑪星';
  }
  function updateUi() {
    const foot = onMap(physics.position); let nearestBuilding = 'SC', best = Infinity; // inside an eatery the map shows the shop door
    for (const b of campusData) {
      const p = foot.clone().applyMatrix4(inverseFrames.get(b.id)!), fs = world.floors.filter(f => f.buildingId === b.id);
      const box = (fs.find(f => f.data.level === 1) ?? fs[0]).data.bounds;
      const score = Math.hypot(Math.max(box[0] - p.x, 0, p.x - box[2]), Math.max(box[1] - p.z, 0, p.z - box[3])) * (world.scales.get(b.id) ?? 1);
      if (score < best) { best = score; nearestBuilding = b.id; }
    }
    currentFloor = world.floors.filter(f => f.buildingId === nearestBuilding && f.y <= foot.y + .65).sort((a, b) => b.y - a.y)[0] ?? world.floors.find(f => f.buildingId === nearestBuilding)!;
    const selected = floorById.get(floorSelect.value);
    const partyFloor = party?.localPlace.floor;
    const floorRecord = overview && selected ? selected : (!overview && partyFloor && floorById.get(partyFloor)) || currentFloor;
    const buildingName = campusData.find(b => b.id === nearestBuilding)!.name;
    placeIndoors = best < .5;
    const district=structure.context.hamasen?.polygon;
    const inHamasen = district ? insideWater([foot.x,foot.z],district) : hamasenEast !== undefined && foot.x >= hamasenEast && foot.z >= 100;
    currentPlaceText = actualPlaceText(buildingName, currentFloor.data.label, best, inHamasen ? hamasenPlaceText(foot) : director?.zoneLabel);
    if (eateries?.active) currentPlaceText = `${eateries.active.short}・室內示意`;
    setText(get('#walk-place'), autoDestination ? `前往 ${autoDestination.label}` : currentPlaceText);
    lod.update(foot, { overview, buildingId: inspectedBuilding, floorId: floorSelect.value });
    const runBtn = get('[data-action=run]'); runBtn.classList.toggle('is-running', input.running); runBtn.setAttribute('aria-pressed', String(input.running));
    for (const door of world.doors) {
      const distanceSq = door.position.distanceToSquared(foot);
      const visible = distanceSq < 75 ** 2 && floorById.get(door.floorId)?.group.visible !== false;
      door.group.visible = visible;
      let sign = signs.get(door.id);
      if (distanceSq < 19 ** 2 && visible) {
        if (!sign) { sign = placeSign(door); if (sign) signs.set(door.id, sign); }
        if (sign) sign.visible = true;
      } else if (sign) {
        sign.visible = false;
        if (distanceSq > 65 ** 2) { scene.remove(sign); disposeTree(sign); signs.delete(door.id); }
      }
    }
    const minimapGoal = (autoPath.length ? autoPath.at(-1) : undefined) ?? guideOverride?.point ?? director?.goal();
    const mates = party ? mateMarkers() : undefined;
    let drewCampusMap = false;
    if ((overview && floorSelect.value === 'all') || (!overview && (party ? !partyFloor : best >= 4))) {
      const center = overview ? orbit.target : foot, heading = overview ? Math.atan2(camera.position.x - orbit.target.x, camera.position.z - orbit.target.z) : rig.yaw;
      drewCampusMap = minimapSheet.draw(ctx, center, heading, minimapGoal, undefined, undefined, mates?.length ? [...busMarkers, ...mates] : busMarkers);
      if (!drewCampusMap && campusUi) {
        campusUi.drawMinimap(ctx, center, heading, undefined, undefined, mates);
        drewCampusMap = true;
      }
    }
    if (!drewCampusMap) drawFloorMinimap(ctx, world, floorRecord, foot, rig.yaw, autoPath, inverseFrames.get(floorRecord.buildingId)!, minimapGoal, mates);
    const lift=cabinLift();if(lift&&!photo.active&&!gestures.open)showLift(lift);else {liftPanel.hidden=true;panelLift=undefined;}
  }
  function placeSign(door: WorldDoor) {
    const pose = doorSignPose(door, signWalls.get(door.id));
    if (!pose) return undefined;
    const mesh = makeDoorSign(door.label);
    mesh.position.copy(pose.position); mesh.quaternion.copy(pose.quaternion);
    scene.add(mesh); return mesh;
  }

  function close() {
    cancelPendingParty();
    party?.dispose(); party = undefined;
    clearPassenger();stopLifeSync?.();nightMarket?.dispose();festival?.dispose();macaques?.dispose();v12?.dispose();eateries?.dispose();disposeEateryShared();gestures.dispose();alive = false; stopLoadingTips(); campusUi?.dispose(); clearTimeout(statusTimer); cancelAnimationFrame(frameId);
    characterQa.dispose(); input.dispose(); document.removeEventListener('pointerlockchange',lockLost); window.removeEventListener('keydown',captureRhythmKey,{capture:true});document.removeEventListener('visibilitychange', soundVisibility); window.removeEventListener('campus-storage-error',storageFailed); window.removeEventListener('resize', resize); orbit.dispose(); navigation?.dispose();
    eventQueue.clear(); npcs?.releaseAllBorrowed(); eventInvite.remove();
    encounterScene.dispose();
    notebook?.dispose(); director?.dispose(); characterWarmup?.dispose();npcs?.dispose(); photo.dispose(); spotField?.dispose();
    lod.dispose(); physics.dispose(); avatar.dispose(); post?.dispose(); sound.dispose(); renderer.dispose();
    for (const sign of signs.values()) disposeTree(sign); signs.clear();
    Reflect.deleteProperty(window, 'campusWalk'); sky.dispose();
    const seen = new Set<unknown>();
    scene.traverse(o => {
      if (!(o instanceof T.Mesh || o instanceof T.Line || o instanceof T.Points || o instanceof T.Sprite)) return;
      if (!(o instanceof T.Sprite)) o.geometry.dispose();
      for (const m of [o.material].flat() as T.Material[]) {
        if (seen.has(m)) continue; seen.add(m);
        for (const v of Object.values(m)) if (v instanceof T.Texture && !seen.has(v)) { seen.add(v); v.dispose(); }
        // Textures held in shader uniforms (sea heights, cloud puffs, lawn mask and detail) are not material fields.
        const uniforms = { ...((m as T.ShaderMaterial).uniforms ?? {}), ...(m.userData.lawn ?? {}) } as Record<string, { value: unknown }>;
        for (const u of Object.values(uniforms)) if (u?.value instanceof T.Texture && !seen.has(u.value)) { seen.add(u.value); u.value.dispose(); }
        m.dispose();
      }
    });
    NIGHT_MATERIALS.clear(); NIGHT_FADE.clear(); exitToMap();
    const url = new URL(location.href); url.searchParams.delete('view'); history.replaceState(null, '', url);
  }

  const encounterScene = new EncounterScene(scene, { asset, ground:(x,z,y)=>physics.supportAt(x,z,y??physics.position.y), sweep:(a,b,r)=>physics.sweep(a,b,r), actorSweep:(id,a,b,r,h)=>physics.sweepActor(id,a,b,r,h) });
  const encounterTarget = () => encounterScene.getTarget() ?? physics.position.clone().addScalar(1e6);
  const encounterPanel = document.createElement('div'); encounterPanel.className = 'encounter-card'; encounterPanel.hidden = true; host.append(encounterPanel);
  let encounterInstance = '', encounterHits = 0, encounterPhotoBaseline = 0;
  function syncEncounter() {
    const a = encounters?.active;
    encounterPanel.hidden = !a; host.classList.toggle('has-encounter',!!a);
    if (!a) { encounterScene.reset(); return; }
    if (a.instance !== encounterInstance) {
      encounterInstance = a.instance; encounterHits = 0; encounterPhotoBaseline = campus.progress.counters['photo.saved'] ?? 0;
      if (failEncounterScene || !encounterScene.start(a.definition,physics.position.clone())) { failEncounterScene=false; encounters?.offerSceneFailed(); say('附近空間不足，這次偶遇先留到下次。'); return; }
      say(`${a.definition.title}：${a.definition.description}`,6000); sound.cue('chime');
    }
    encounterPanel.innerHTML = `<strong>${safe(a.definition.title)}</strong><p>${safe(a.definition.description)}</p>${a.phase === 'offered' ? '<button data-encounter="accept">來幫忙！</button><button data-encounter="skip">下次吧</button>' : '<small>靠近場景目標按 E · Esc 放棄</small><button data-encounter="skip">先離開</button>'}`;
  }
  encounterPanel.addEventListener('click', e => {
    const action = (e.target as HTMLElement).closest<HTMLElement>('[data-encounter]')?.dataset.encounter;
    if (action === 'accept') { encounters?.accept(); input.release(); }
    if (action === 'skip') encounters?.giveUp();
  });
  function encounterWorld(): QuestWorld {
    const world = questWorld();
    return { ...world, distanceTo: target => encounters?.active?.phase === 'active' && target === encounters.active.definition.target ? physics.position.distanceTo(encounterTarget()) : world.distanceTo(target) };
  }
  function animateEncounter(dt:number,_time:number,paused:boolean) {
    encounterScene.update(dt,physics.position,paused,encounters?.active?.phase === 'active');
  }
  function pressEncounter() {
    const a = encounters?.active; if (!a || director?.blocking) return false;
    if (physics.position.distanceTo(encounterTarget()) > encounterReach(a.phase)) return false;
    if (a.phase === 'offered') { encounters?.accept(); return true; }
    if (a.definition.id === 'group-photo' && (campus.progress.counters['photo.saved'] ?? 0) <= encounterPhotoBaseline) { say('一起留張合照吧！拍好後靠近按 E。'); enterPhoto(); return true; }
    if (['wind-flyer','pop-up-song'].includes(a.definition.id) && ++encounterHits < 3) { sound.cue('pop'); say(a.definition.id === 'wind-flyer' ? `接到傳單 ${encounterHits}/3，再接一張！` : `跟著拍手 ${encounterHits}/3，再按 E！`); return true; }
    const success = a.definition.success;
    if (encounters?.interact(encounterWorld())) { sound.cue('fanfare'); say(success,6000); }
    return true;
  }

  // Campus events own temporary NPC walks; authored schedules resume only after release.
  const eventInvite=document.createElement('div');
  eventInvite.className='encounter-card campus-event-invite';eventInvite.hidden=true;
  eventInvite.setAttribute('role','group');eventInvite.setAttribute('aria-label','校園活動邀請');host.append(eventInvite);
  let playerSeat:Seat|undefined;
  const eventPose=new EventPlayerPose(sitting=>{
    if(sitting){bike.riding=false;avatar.riding=false;physics.setRiding(false,avatar.heading);clearAuto();autoFollow=false;}
    if(sitting&&playerSeat){avatar.setSeated(true,playerSeat.spec.yaw,playerSeat);if(playerSeat.id.startsWith('amenity:festival-seats/'))rig.setSeated(true,playerSeat.spec.yaw,.27);else rig.setSeated(true);}
    else {if(playerSeat)npcs?.seats.release(playerSeat.id,'player');playerSeat=undefined;avatar.setSeated(false);rig.setSeated(false);rig.poseView=undefined;}
  });
  // v17 生活互動: free sitting shares eventPose; its target is `seat:<registry id>`.
  let lifeStorage:Storage|undefined;try{lifeStorage=localStorage;}catch{/* private mode: the 生活圖鑑 lasts for this visit */}
  amenities=new Amenities({
    say,seats:()=>npcs?.seats,ground:(x,z)=>terrainRef?terrainRef.heightAt(x,z):-.055,
    pose:(pose,target)=>eventPose.request(pose,target),poseTarget:()=>eventPose.target,
    busy:()=>!!campusEvents?.activity||eventQueue.busy||bike.riding||!!rhythm||chase.active,riding:()=>bike.riding,taken:p=>party?.seated(p)??false,
    gesture:id=>{if(!avatar.seated){avatar.gesture(id);party?.gesture(id);}},cue:id=>sound.cue(id),screen:(()=>{const show=createAmenityScreen(host);return view=>{show(view);if(view?.links?.length&&document.pointerLockElement)document.exitPointerLock();};})(), // a sign's sources are links: free the mouse to click them
  },new LifeLog(lifeStorage));
  amenities.declare(Object.values(LIFE_ENTRIES)); // listed (greyed) before their points are loaded
  // Another tab unlocked or cleared entries: take them over, and redraw the 生活圖鑑 page if it is open.
  stopLifeSync=amenities.log.listen(window,()=>{const pane=get('[data-pane=life]');if(amenities&&!pane.hidden)pane.innerHTML=lifePanelHtml(amenities);});
  if(eaterySpecs.length){
    // The visible room is added straight to the scene and removed on leaving: outdoors the scene is unchanged.
    eateries=new EateryInteriors(eaterySpecs,{root:scene,say,place:(p,radius,accept)=>physics.safeTeleport(p.clone(),radius,accept),rescue:()=>resetToSpawn(),
      clear:(a,b)=>{const from=a.clone().setY(a.y+1),to=b.clone().setY(b.y+1);return physics.sweep(from,to,.15)>=from.distanceTo(to)-.05;},
      moved:()=>{clearAuto(true);autoFollow=false;pendingDestination=undefined;input.release();selectedInteraction=undefined;party?.markDiscontinuity();rig.snap(physics.position);rig.protect();},
      face:yaw=>{rig.yaw=yaw;avatar.face(yaw);},register:(group,points)=>amenities?.register(group,points),unregister:group=>amenities?.unregister(group)});
    amenities.declare([EATERY_SEAT_ENTRY,...eaterySpecs.map(eateryOrderEntry)]);
  }
  // v18 夜間: the temple forecourt market and the night-only street carts. Made on entering the night, released on leaving it.
  if(structure.context.hamasen){
    const sites=nightSites({forecourt:templeForecourt(structure.context.hamasen),buildings:[...structure.context.background,...structure.context.landmarks],cards:campusInfo?.buildings??{}});
    nightMarket=new NightMarket(sites,{root:scene,ground:(x,z)=>terrainRef?terrainRef.heightAt(x,z):-.055,
      addObstacles:specs=>{physics.addObstacles(specs);obstacleField.add(specs);},removeObstacles:ids=>{physics.removeObstacles(ids);obstacleField.remove(ids);},
      register:(group,points)=>amenities?.register(group,points),unregister:group=>amenities?.unregister(group),prepare:toonify});
    amenities.declare(nightLifeEntries(sites));
  }
  // v22 節慶: snow, fireworks and scenery exist only while a theme is on.
  festival=new Festival({host,pane:get('[data-pane=festival]'),scene,tier:()=>tier,ground:(x,z)=>terrainRef?terrainRef.heightAt(x,z):-.055,prepare:toonify,
    addObstacles:specs=>{physics.addObstacles(specs);obstacleField.add(specs);},removeObstacles:ids=>{physics.removeObstacles(ids);obstacleField.remove(ids);},
    say,toast:text=>{if(director)director.ui.toast('item',text);else say(text,3000);},cue:id=>sound.cue(id),mood:theme=>{festiveMood=theme==='off'?undefined:theme;},
    sky:()=>sky.preset,setSky:applySky,onWater:()=>!!v12?.ownsMotion&&!v12.onBus,goTo:(x,z,label)=>{walkToPoint(new T.Vector3(x,terrainRef?terrainRef.heightAt(x,z):0,z),label);},
    palette:()=>look().palette,fact:id=>{const card=campusInfo?.buildings[{admin:'AD',library:'IL',seawall:'GALLERY'}[id]];return card?.summary&&`${card.name}：${card.summary}`;},
    seats:on=>{if(on)amenities?.register('festival-seats',seaSeats().map(({id,seat})=>({id,kind:'sit' as const,label:'坐下・看煙火',position:seat.foot,seat,entry:LIFE_ENTRIES.bench})));else amenities?.unregister('festival-seats');},
    heads:()=>{
      const out:Head[]=[],me=avatar.headBone;
      if(me)out.push({id:'me',name:'你',me:true,bone:me,shown:!rig.firstPerson&&rig.avatarOpacity>.95&&avatar.root.visible});
      for(const h of party?.heads()??[])out.push({...h,shown:true});
      for(const h of npcs?.heads(physics.position,40)??[])out.push({...h,shown:true});
      return out;
    },
    throwFrom:()=>{
      if(!walking||overview||photo.active||menuOpen()||bike.riding||passenger.carried||avatar.seated||v12?.ownsMotion||director?.blocking)return;
      const yaw=rig.yaw,p=physics.position;avatar.face(yaw);avatar.gesture('wave');party?.gesture('wave');
      return {x:+(p.x-Math.sin(yaw)*.45+Math.cos(yaw)*.2).toFixed(2),y:+(p.y+1.35).toFixed(2),z:+(p.z-Math.cos(yaw)*.45-Math.sin(yaw)*.2).toFixed(2),yaw:+yaw.toFixed(3)};
    },
    cheer:()=>{const far=festival?.state.theme==='newyear',p=physics.position;npcs?.celebrate(p,45,far?new T.Vector3(p.x-200,p.y,p.z+40):new T.Vector3(-49,p.y,107));},
    free:()=>walking&&!overview&&!!terrainRef&&!menuOpen()&&!notebook?.open&&!director?.blocking&&!photo.active&&!guide.open&&!festival?.wishOpen,
    busy:()=>!walking||overview||passenger.carried||!!v12?.ownsMotion||!!v12?.locked||chase.active||!!rhythm||!!quiz?.open||miniGameActive||!!eateries?.active||encounters?.active?.phase==='active',
    nickname:()=>look().nickname,touch:()=>coarse||host.classList.contains('has-touch')});
  host.addEventListener('festival-menu',()=>setMenu(true,'festival'));host.addEventListener('festival-close',()=>setMenu(false));
  const underRoof={at:0,value:false},roofFrom=new T.Vector3(),roofTo=new T.Vector3();
  function updateFestival(dt:number,time:number){
    if(!festival||!terrainRef)return;
    if(festival.active&&time-underRoof.at>250){
      underRoof.at=time;roofFrom.copy(physics.position).y+=1.8;roofTo.copy(roofFrom).y+=24;
      underRoof.value=physics.sweep(roofFrom,roofTo,.15)<23.5||physics.sweep(roofFrom.copy(camera.position),roofTo.copy(camera.position).setY(camera.position.y+24),.1)<23.5;
    }
    rig.skyView=festival.state.theme==='newyear';
    const placed=festival.update(dt,{camera,foot:physics.position,bufferHeight:renderer.domElement.height,sheltered:underRoof.value,overview,elsewhere:!!eateries?.active||!!v12?.fitness.portal});
    if(laterSky&&!festival.skyLocked){const p=laterSky;laterSky=undefined;applySky(p);}
    if(!placed)return;
    const foot=physics.position,out=festival.blockedAt(foot.x,foot.z);
    if(out&&!bike.riding&&!passenger.carried&&Math.abs(foot.y-terrainRef.heightAt(out[0],out[1]))<2.5&&physics.safeTeleport(new T.Vector3(out[0],foot.y,out[1]),2)){rig.snap(physics.position);rig.protect();party?.markDiscontinuity();}
  }
  /** Every way the time of day changes (N, the menu, a quest, the photo task) ends here: the frame compares the preset. */
  function syncNightMarket(){
    if(!nightMarket||!terrainRef||!nightMarket.sync(sky.preset)||!nightMarket.active)return;
    // A cart may have appeared where the player stands: step out to the free spot in front of it.
    const foot=physics.position,out=nightMarket.blockedAt(foot.x,foot.z);
    if(out&&!bike.riding&&!passenger.carried&&Math.abs(foot.y-terrainRef.heightAt(out[0],out[1]))<2.5&&physics.safeTeleport(new T.Vector3(out[0],foot.y,out[1]),2)){rig.snap(physics.position);rig.protect();party?.markDiscontinuity();}
  }
  const freeSeatId=()=>eventPose.target?.startsWith('seat:')?eventPose.target.slice(5):undefined;
  /** Points that exist once the world and the story zones are loaded. Placed props register when their models arrive. */
  function registerAmenities(zones:StoryZones) {
    if(!amenities)return;
    // v19: 閱讀 at every sign of the back-hill trail; the rows of the 生活圖鑑 are listed from the start.
    if(backhill){amenities.declare(readingEntries(backhill.signs));amenities.register(READING_GROUP,readingPoints(backhill.signs));}
    amenities.register('story-seats',storySeatPoints(zones.seats??{}));
    amenities.register('entrance-benches',entranceBenchPoints((world.display.getObjectByName('Campus art')?.userData.benchSpots??[]) as [number,number][]));
    const frame=world.frames.get('SC'),scale=world.scales.get('SC');
    const interiors=frame&&scale?interiorPoints(world.floors.filter(f=>f.buildingId==='SC').flatMap(f=>((f.group.userData.interiors??[]) as InteriorLayout[]).map(layout=>({layout,floorY:f.y}))),frame,scale):[];
    amenities.register('sc-interiors',interiors);
    // Desk chairs that walk-world built in the rooms of the other buildings.
    amenities.register('room-chairs',world.floors.filter(f=>f.buildingId!=='SC').flatMap(f=>{const at=world.frames.get(f.buildingId);return at?roomChairPoints((f.group.userData.chairs??[]) as RoomChair[],f.y,at).map(p=>({...p,id:`${f.buildingId}/${p.id}`})):[];}));
    // The shop in the SC basement has its own counter; the outdoor sign then only points the way.
    amenities.register('dining',diningPoints(campusInfo?.buildings??{},interiors.some(p=>p.entry.id==='order:sc-shop')?['campus-poi-sc-coop']:[]));
    amenities.register('library',libraryDeskPoints(zones.zones['library-door']));
  }
  const questChoice=(quest:string,step:string)=>quests?.progress.quests[quest]?.choices[step];
  const eventSpeech=new Map<string,{text:string;until:number}>();
  let eventMoveFailed=false,eventWalkSeconds=0;
  const eventQueue=new EventCommandQueue({
    banner:(text,title)=>director?.ui.banner(text,title),sound:id=>sound.cue(id),
    journal:entry=>{quests?.record(entry);refreshNotebook();},
    move:(id,target)=>{
      if(!eventNpcAvailable(id))return false;
      const npc=npcs?.get(id),to=questPoint(target);if(!npc || !to || !routesValidated)return false;
      const clear=(a:T.Vector3,b:T.Vector3)=>{
        const from=a.clone().add(new T.Vector3(0,.35,0)),end=b.clone().add(new T.Vector3(0,.35,0));
        return physics.sweepActor(id,from,end,.24,.65)>=from.distanceTo(end)-.02;
      };
      const start=npc.position.clone();
      const planned=plan(start.clone(),to.clone(),navigation,routes,clear);
      const path=obstacleField.route(connectNpcPathStart(start,planned,clear),.24,clear,(x,z,y)=>physics.supportAt(x,z,y));
      if(!path.length || path.at(-1)!.distanceTo(to)>.75)return false;
      return npcs!.borrowPath(id,path);
    },
    moving:()=>npcs?.borrowedMoving??false,
    release:id=>{if(npcs?.releaseBorrowed(id))scheduleNpcs(true);},
    say:(id,text)=>{if(npcs && !npcs.isAbsent(id))eventSpeech.set(id,{text,until:performance.now()+7000});},
    invite:c=>{eventInvite.innerHTML=`<strong>${safe(npcs?.displayName(c.host)??c.host)}</strong><p>${safe(c.text)}</p><button type="button" data-event-answer="yes">${safe(c.accept)}</button><button type="button" data-event-answer="no">${safe(c.decline)}</button>`;},
    objective:text=>director?.ui.eventObjective(text,()=>cancelCampusActivity()),
    pose:(pose,at)=>{amenities?.stand();eventPose.request(pose,at);}, // an activity's pose ends a free seat first
    rhythm:command=>startRhythm(command),stopRhythm:()=>stopRhythm(),questChoice,
    achievement:id=>{
      const fresh=!campus.progress.achievements.includes(id);campus.achieve(id);
      // Album already listens to Campus.achieve and owns the normal toast and fanfare.
      if(fresh&&!album)director?.ui.toast('achievement',id==='silence'?'一分鐘':id==='audience'?'聽眾':id);
    },
    counter:id=>{campus.count(id);album?.evaluate();},reward:id=>director?.ui.toast('stamp',id),
    moveFailed:()=>{eventMoveFailed=true;say('步道暫時不通，這次活動先停下，稍後再來。',4000);},
  });
  function storyUsesNpc(id:string) {
    if(director?.goalTarget===`npc:${id}`)return true;
    const chapter=director?.engine.active;
    return !!chapter && chapter.steps.some(step=>!(director!.engine.progress.fired[chapter.id]??[]).includes(step.id) &&
      (JSON.stringify(step).includes(`"${id}"`) || JSON.stringify(step).includes(`"npc:${id}"`) || step.then.some(a=>'dialogue' in a && director!.engine.data.dialogues[a.dialogue]?.some(l=>l.who===id))));
  }
  function eventNpcAvailable(id:string) {
    return !!npcs && !npcs.isAbsent(id) && !npcs.get(id)?.talking && !storyUsesNpc(id) && !(id==='m3-thief' && (chase.active || miniGameActive));
  }
  function eventPaused() {
    return !!festival?.wishOpen || !!v12?.ownsMotion || !!v12?.waterEvents?.blocking || document.hidden || campusEventsPaused({walking:walking && storyStarted && routesValidated,overview,dialogue:!!director?.ui.dialogueOpen,
      menu:menuOpen(),notebook:!!notebook?.open,photo:photo.active,game:miniGameActive||chase.active||!!quiz?.open,
      blocking:!!director?.blocking,encounter:!!encounters?.active,guide:guide.open});
  }
  function eventWorld():RuntimeEventWorld {
    return campusEventWorld({playerMoving:()=>movementRequested||playerMoved||movementIntent()||(eventPose.requested&&!eventPose.sitting),questChoice,timeOfDay:()=>sky.preset,distanceTo:questDistance,hasItem:id=>campus.progress.items.includes(id),npcPresent:id=>!!npcs&&!npcs.isAbsent(id)},npcDefinitions?.events??[],eventNpcAvailable);
  }
  function cancelCampusActivity() {
    eventQueue.clear();eventStorage?.discard();if(eventCommitted)campusEvents?.restore(eventCommitted);
    npcs?.cancelBorrowedMoves();eventQueue.push(campusEvents?.leave()??false);eventQueue.flush();
    npcs?.releaseAllBorrowed();eventInvite.hidden=true;host.classList.remove('has-campus-event-invite');director?.ui.eventObjective();eventWalkSeconds=0;
    scheduleNpcs(true);
  }
  eventInvite.addEventListener('click',e=>{
    const answer=(e.target as HTMLElement).closest<HTMLElement>('[data-event-answer]')?.dataset.eventAnswer;
    if(!answer || eventPaused() || !campusEvents?.activity || !eventNpcAvailable(campusEvents.activity.definition.host))return;
    if(answer==='yes' && activityPresentation(campusEvents)?.definition.steps.some(s=>s.kind==='rhythm'))sound.prepareActivity();
    eventQueue.push(campusEvents.respond(answer==='yes'));eventQueue.flush();eventInvite.hidden=true;
  });
  function updateCampusActivity(dt:number,time:number) {
    if(!campusEvents || !quests || !director || !npcs)return;
    const a=campusEvents.activity,quiet=!!festival?.watching&&(!a||a.phase==='invited'); // no invitation over the fireworks
    if(a && (a.event.when!==sky.preset || (!eventPaused() && (questDistance(a.event.anchor)>(a.event.radius??25)+10 || !eventNpcAvailable(a.definition.host) ||
      (a.definition.prepare??[]).some(r=>r.kind==='move'&&!eventNpcAvailable(r.npc))))))cancelCampusActivity();
    const paused=eventPaused();
    eventWalkSeconds=paused?eventWalkSeconds:npcs.borrowedMoving?eventWalkSeconds+dt:0;
    if(eventMoveFailed || eventWalkSeconds>90) {eventMoveFailed=false;cancelCampusActivity();}
    eventQueue.flush(paused);
    eventQueue.push(campusEvents.update(dt,eventWorld(),paused || quiet || eventQueue.busy));eventQueue.flush(paused);
    if(eventMoveFailed){eventMoveFailed=false;cancelCampusActivity();return;}
    updateActivityPresentation(paused);
    if(!eventQueue.busy && !campusEvents.activity) {try{eventStorage?.commit();eventCommitted=campusEvents.snapshot();}catch{eventStorage?.discard();storageFailed();}}
    eventInvite.hidden=paused || quiet || campusEvents.activity?.phase!=='invited';
    host.classList.toggle('has-campus-event-invite',!eventInvite.hidden);
    director.ui.root.classList.toggle('event-paused',paused);
    void time;
  }
  function movementIntent() {
    return input.stick.lengthSq()>.01 || input.jump || ['w','a','s','d','arrowup','arrowdown','arrowleft','arrowright'].some(k=>input.keys.has(k)) || autoPath.length>0;
  }
  function updatePlayerPose() {
    const zone=eventPose.target?.startsWith('zone:')?eventPose.target.slice(5):undefined;
    const seatId=zone?storySeatZones[zone]:freeSeatId();
    const seat=playerSeat??(seatId?npcs?.seats.get(seatId):undefined);
    const moving=movementRequested||playerMoved||movementIntent()||!physics.onGround;
    const near=!!seat&&withinSeatApproach(seat,physics.position)&&!!npcs?.seats.available(seat.id,'player');
    if(eventPose.requested&&!moving&&near&&seat&&npcs?.seats.claim(seat.id,'player'))playerSeat=seat;
    eventPose.update(moving,near);
    amenities?.tick(eventPose.sitting,movementRequested||movementIntent());
    if(rhythm && moving)cancelCampusActivity();
  }
  function startRhythm(command:RhythmCommand) {
    clearAuto();autoFollow=false;
    if(command.presentation==='surf'&&!v12?.beginSurf(physics.position)){say('目前海況或場景尚未開放衝浪課。');cancelCampusActivity();return;}
    rhythmOwner=campusEvents?.activity?.instance;
    rhythm=sound.startRhythm(command);
    director?.ui.rhythm(rhythm.round.sample(),clapRhythm,rhythm.round.spec.presentation);
  }
  function stopRhythm() { v12?.endSurf();sound.stopRhythm();rhythm=undefined;rhythmOwner=undefined;director?.ui.rhythm(null); }
  function clapRhythm(eventTimestamp?:number) {
    if(!rhythm)return;
    const at=rhythm.captureTime(eventTimestamp),paused=eventPaused();
    sound.prepareActivity();sound.updateRhythm(paused,at);
    if(!paused)rhythm.clap(at);
    director?.ui.rhythm(rhythm.round.sample(),clapRhythm,rhythm.round.spec.presentation);
  }
  function updateActivityPresentation(paused:boolean) {
    const activity=campusEvents && activityPresentation(campusEvents);
    director?.ui.stayProgress(activity?.stepProgress);
    if(rhythm) {
      if(!activity || activity.instance!==rhythmOwner){stopRhythm();}
      else {
        const frame=sound.updateRhythm(paused)!;
        director?.ui.rhythm(frame,clapRhythm,rhythm.round.spec.presentation);
        if(frame.done&&!paused) {
          const id=rhythm.round.spec.id,hits=frame.hits;stopRhythm();
          eventQueue.push(submitRhythmResult(campusEvents!,id,hits));eventQueue.flush();
        }
      }
    }
    if(!campusEvents?.activity && !eventQueue.busy){if(!freeSeatId())eventPose.request('stand');sound.stopRhythm();director?.ui.stayProgress();}
  }

  function updateEventSpeech(time:number) {
    const bubbles:Parameters<NonNullable<typeof director>['ui']['npcSpeech']>[0][number][]=[];
    for(const [id,line] of eventSpeech) {
      if(time>line.until){eventSpeech.delete(id);continue;}
      const npc=npcs?.get(id);if(!npc || !npc.root.visible || eventPaused() || npc.position.distanceTo(physics.position)>35)continue;
      const p=npc.position.clone().add(new T.Vector3(0,npc.monkey?1.4:2.5,0)).project(camera);
      if(p.z>=-1&&p.z<1&&Math.abs(p.x)<1&&Math.abs(p.y)<1)bubbles.push({id,text:`${npcs?.displayName(id)??id}：${line.text}`,x:(p.x+1)/2*innerWidth,y:(1-p.y)/2*innerHeight});
    }
    director?.ui.npcSpeech(bubbles);
  }

  const trackedQuest = () => quests?.list().find(v => v.definition.id === quests?.progress.tracked);
  const questerName = (near: string) => npcDefinitions?.npcs.find(n => `npc:${n.id}` === near)?.name ?? '委託人';
  const trackedGuide = (): GuideOverride | undefined => { const v = trackedQuest(); if (!v) return undefined; const target = trackedTarget(v); return { target, point: questPoint(target), title: v.definition.title, text: v.step?.text ?? `到${questerName(v.definition.accept.near)}面前按 E 接取任務。`, floor: target.startsWith('dest:') ? floorLabel(findDestination(world.destinations, target.slice(5))?.floorId ?? '') : undefined }; };
  /** The side quests the switch cycles through, in journal order; a tracked offer not accepted yet counts too. */
  const sideLines = () => (quests?.list() ?? []).filter(v => v.state?.status === 'active' || v.definition.id === quests?.progress.tracked).map(v => v.definition.id);
  const sideSummary = () => { const active = (quests?.list() ?? []).filter(v => v.state?.status === 'active'); return !active.length ? '' : active.length === 1 ? active[0].definition.title : `${active[0].definition.title} 等 ${active.length} 件`; };
  function focusLine(id: string | undefined) {
    if (!quests || id === quests.progress.tracked) return;
    if (!quests.track(id, questWorld())) return;
    clearAuto(); autoFollow = false; selectedInteraction = undefined; sound.cue('page');
    const v = trackedQuest();
    say(v ? `專注支線：${v.definition.title}。主線暫停，切回後接續。` : '回到主線。', 3000);
    syncFocus(); refreshNotebook();
  }
  /** Q: main → each side quest in progress → main. With nothing on the side there is nothing to switch to: the journal lists what can be taken. */
  function switchLine() {
    if (!quests || director?.blocking) return;
    const lines = sideLines();
    if (!lines.length) { say('目前沒有進行中的支線，可以在手帳挑一件。', 3500); openNotebook(); return; }
    focusLine(nextFocus(lines, quests.progress.tracked));
  }
  /** Tapping 主線｜支線 on the card; tapping 支線 again moves on to the next side quest. */
  function pickLine(which: 'main' | 'side') {
    if (director?.blocking) return; // Q waits for the end of a dialogue or chapter card; so does the card
    if (which === 'main') { focusLine(undefined); return; }
    if (!quests) return;
    const lines = sideLines();
    if (!lines.length) { say('目前沒有進行中的支線，可以在手帳挑一件。', 3500); openNotebook(); return; }
    focusLine(nextFocus(lines, quests.progress.tracked) ?? lines[0]);
  }
  /** Active-step objects and completed works share one field, once collision can resolve their floor. */
  function syncSpots() { if (routesValidated && quests && spotField) syncQuestWorks(spotField, activeSpotIds(quests.list()), quests, questWorld()); }
  let activityGuideTarget:string|undefined;
  function syncFocus() {
    const activityGuide=campusActivityGuide(campusEvents?.activity,questPoint,target=>seatForTarget(target)?.spec.approachRadius!==undefined?.08:undefined);
    if(activityGuide?.target!==activityGuideTarget && autoFollow && (activityGuide || autoTarget===activityGuideTarget)){clearAuto();autoFollow=false;}
    activityGuideTarget=activityGuide?.target;
    guideOverride = activityGuide ?? trackedGuide(); director?.setGuideOverride(guideOverride, sideSummary());
    const tracked = trackedQuest();
    director?.ui.waitReason(!activityGuide && tracked && quests ? questWaitReason(quests, tracked.definition, questWorld()) : '');
    director?.ui.eventGuidance(activityGuide?toggleFollow:undefined,autoFollow&&autoTarget===activityGuide?.target,!!activityGuide&&questDistance(activityGuide.target)<=activityGuide.max);
    const target = guideOverride?.target ?? director?.goalTarget;
    npcs?.setFocus(target?.startsWith('npc:') ? target.slice(4) : undefined,campusEvents?.activity?[campusEvents.activity.definition.host]:[]);
  }
  function seatForTarget(target:string){const id=target.startsWith('zone:')?storySeatZones[target.slice(5)]:undefined;return id?npcs?.seats.get(id):undefined;}
  function questPoint(target: string): T.Vector3 | undefined {
    const [kind, id] = target.split(':');
    const seat=seatForTarget(target);if(seat)return seatApproach(seat);
    if (kind === 'npc') return npcs && !npcs.isAbsent(id) ? npcs.get(id)?.position.clone() : undefined;
    if (kind === 'spot') return spotField?.point(id);
    if (kind === 'dest') { const d = findDestination(world.destinations, id); return d ? new T.Vector3(...d.position) : undefined; }
    return npcs?.anchorPoint(id) ?? routes?.anchor(id);
  }
  const questDistance = (t: string) => {
    if (t.startsWith('dest:')) { const d = findDestination(world.destinations, t.slice(5)); return d ? destinationDistance(d.position, physics.position) : Infinity; }
    const p = questPoint(t); return p ? physics.position.distanceTo(p) : Infinity;
  };
  function questWorld(): QuestWorld & Facts & { npcPresent(npcId: string): boolean; questChoice(quest: string, step: string): string | undefined } {
    return { questChoice,
      flag: id => talk?.facts.flag(id) ?? (quests?.flag?.(id) === true || campus.progress.flags.includes(id) || director?.engine.progress.flags.includes(id) === true),
      hasItem: id => talk?.facts.hasItem(id) ?? (campus.progress.items.includes(id) || questGrants(quests).some(g => g.itemId === id)),
      stamps: () => talk?.facts.stamps() ?? campus.progress.stamps.length,
      count: id => campus.progress.counters[id] ?? 0,
      npcPresent: id => !!npcs && !npcs.isAbsent(id), npcPresentAt:(id,time)=>npcPresentAt(npcDefinitions?.npcs??[],id,time), distanceTo: questDistance, timeOfDay: () => sky.preset, photoCount: campus.progress.counters['photo.saved'] ?? 0, chapterDone: id => director?.engine.progress.done.includes(id) ?? false };
  }
  function notebookModel(): JournalModel {
    const names = new Map((npcDefinitions?.npcs ?? []).map(n => [n.id, n.name]));
    return {
      notice: storageNotice,
      clues: director ? campusClues(director.engine.progress.sideQuests, campusUi?.collectedStoryIds ?? [], director.engine.data) : [],
      tasks: (quests?.list() ?? []).map(v => {
        const availability = questAvailability(quests!, v.definition, questWorld());
        const unlocked = availability.state !== 'locked';
        const chapter = director?.engine.data.chapters.find(c => c.id === v.definition.accept.chapterDone)?.title;
        const target = v.step?.target ?? v.definition.accept.near;
        const missing = target.startsWith('npc:') && !questPoint(target);
        const qw = questWorld();
        const unavailable = availability.state === 'wrong-time' || availability.state === 'npc-away';
        const timeHint = questWaitReason(quests!, v.definition, qw);
        const name = names.get(target.slice(4)) ?? names.get(v.definition.npc) ?? v.definition.npc;
        return { id: v.definition.id, title: v.definition.title,links:journalLinks(v.definition),
          subtitle: `${v.state?.status === 'completed' ? '已完成' : v.state ? '進行中' : unlocked ? unavailable ? '等待可接時段' : '可接任務' : '尚未解鎖'}・${zoneLabels[v.definition.zone] ?? '校園'}`,
          text: v.definition.description + '\n\n' + (v.step?.text ?? (v.state ? '這段故事已收進手帳。' : unlocked ? `到${name}面前按 E 接取任務。` : `完成「${chapter ?? '新生導覽'}」後，才能向${name}接取任務。`)) + (timeHint ? `\n\n${timeHint}` : ''),
          meta: `委託人物：${names.get(v.definition.npc) ?? v.definition.npc}\n紀念：${v.definition.reward}`,
          actions: v.state?.status === 'completed' ? [] : [...(unlocked || v.state ? [v.definition.id === quests?.progress.tracked ? { id: 'untrack', label: '追蹤中・切回主線' } : { id: 'track', label: '追蹤這件事' }] : []), { id: 'go', label: `帶我去找${v.step && !target.startsWith('npc:') ? '任務地點' : name}` },
            ...((v.step?.when || missing || timeHint) ? [{ id: 'time', label: '切換至人物出現時段' }] : [])] };
      }),
      events: [...(quests?.progress.journal ?? [])].reverse().map(e => ({ id: e.id, title: e.title, subtitle: `${new Date(e.at).toLocaleString('zh-TW')} · ${zoneLabels[e.zone] ?? '校園'}`, text: [e.text, e.choice && `我的選擇：${e.choice}`, e.result, e.reward && `獲得紀念：${e.reward}`].filter(Boolean).join('\n\n'), meta: names.get(e.npc) })),
      people: (npcDefinitions?.npcs ?? []).filter(n => campus.progress.talked.includes(n.id)).map(n => ({ id: n.id, title: n.name, subtitle: n.role, text: `在校園裡認識了${n.name}。\n\n${(quests?.progress.journal ?? []).filter(e => e.npc === n.id).map(e => e.result ?? e.text).join('\n\n') || '還有更多故事，等下次相遇慢慢聊。'}` })),
    };
  }
  function openNotebook() {
    if (director?.blocking || photo.active || quiz?.open) return;
    if (!quests) { say('校園手帳正在準備中。'); return; }
    setMenu(false); clearAuto(); autoFollow = false; notebook?.show(notebookModel());
  }
  notebook = new JournalView(host, (id, action) => {
    const v = quests?.list().find(v => v.definition.id === id); if (!v || !quests) return;
    if (action === 'track') focusLine(id);
    if (action === 'untrack') focusLine(undefined);
    if (action === 'time') {
      const target = v.step?.target ?? v.definition.accept.near;
      const npc = npcDefinitions?.npcs.find(n => `npc:${n.id}` === target);
      const preset = v.step?.when ?? (!v.state ? questAvailability(quests,v.definition,questWorld()).times[0] : undefined) ?? (['day','sunset','night'] as const).find(p => npc?.schedule[p]);
      if (preset && ['day','sunset','night'].includes(preset)) { setSky(preset as Preset); scheduleNpcs(true); }
    }
    if (action === 'go' && v.state?.status !== 'completed') {
      notebook?.close();
      // A locked quest's giver can be visited, but not tracked: walking there does not make it the focus.
      if (quests.track(id, questWorld())) followQuest();
      else { const point = questPoint(v.definition.accept.near); if (point) walkToPoint(point, v.definition.title); else say('這位人物目前不在校園；請切換時段再來。', 5000); }
    }
    refreshNotebook();
  }, open => { input.release(); if (open) clearAuto(); });
  const pocketDistance = (point: T.Vector3 | undefined) => point ? `${Math.round(physics.position.distanceTo(point))} m` : '不在校園';
  refreshNotebook = () => {
    notebook?.update(notebookModel());
    syncFocus(); scheduleNpcs(true);
    const v = trackedQuest();
    pocket.hidden = !v?.step;
    if (v?.step) pocket.innerHTML = `<strong>${safe(v.definition.title)} <em data-pocket-distance>${pocketDistance(guideOverride?.point)}</em></strong><small>${safe(v.step.text)} · J 手帳</small>`;
  };
  /** Said once the step is really done: the card has already moved on, so a tap of feedback is all that is left. */
  function questStepDone(q: QuestDefinition, next: QuestStep | undefined) {
    if (next) { director?.ui.toast('item', `${q.title}：完成一步`, `接下來：${next.text}`); sound.cue('chime'); return; }
    autoFollow = false;
    director?.ui.toast('recommendation', `完成支線「${q.title}」`, `${q.reward}。${quests ? nextQuestRecommendation(q, quests, questWorld(), z => zoneLabels[z] ?? z) : ''}`); sound.cue('fanfare');
    // The queued toast waits for the result dialogue; it never changes time or accepts a quest.
  }
  async function acceptSideQuest(id: string) {
    const ui = director?.ui;
    if (!quests || !ui || director?.blocking || !quests.accept(id, questWorld())) return;
    const q = quests.data.quests.find(q => q.id === id)!;
    // The NPC asks first: a first step at this NPC is the request itself, otherwise accept.lines carries it.
    if (q.steps[0].target === q.accept.near) { await sideQuestDialogue(id); return; }
    clearAuto(); npcs?.setTalking(q.npc); campus.talked(q.npc); ui.begin();
    try { await ui.say(q.accept.lines ?? [{ who: q.npc, text: q.description }],false,{links:dialogueLinks(q,q.steps[0])}); }
    finally { npcs?.setTalking(undefined); ui.end(); refreshNotebook(); }
  }
  async function sideQuestDialogue(id: string) {
    let v = quests?.list().find(v => v.definition.id === id);
    const ui = director?.ui;
    if (!v?.step || !quests || !ui || director?.blocking || questDistance(v.step.target) > (v.step.radius ?? 4) || (v.step.when && v.step.when !== sky.preset)) return;
    // Pause only the NPC this step actually targets; retain its path and story ownership.
    const targetNpc = v.step.target.startsWith('npc:') ? v.step.target.slice(4) : undefined;
    if (targetNpc) { npcs?.setTalking(targetNpc); campus.talked(targetNpc); }
    clearAuto(); ui.begin();
    try {
      while(v?.step) {
        const previousStep=v.step;
        let advanced=false;
        await ui.say(v.step.lines ?? [{ who: targetNpc ?? 'player', text: v.step.text }], !!v.step.choices?.length,{links:dialogueLinks(v.definition,v.step)});
        if (v.step.choices?.length) {
          const options = v.step.choices;
          const choice = await ui.choose(options.map(c => ({ text: c.label, next: c.id })));
          const c = options[choice];
          if (c) {
            advanced=quests.choose(id,c.id,questWorld());
            if (advanced) await ui.say([{who:targetNpc ?? 'player',text:c.result}],false,{links:dialogueLinks(v.definition,previousStep)});
            else say('對象已離開互動範圍，這次選擇尚未提交；請靠近後再按 E 繼續。',6000);
          }
        } else { advanced=quests.interact(id,questWorld()); if(!advanced)say(v.step.kind === 'photo' ? '請在這個地點拍一張照片，再繼續。' : '請再靠近目標，或切換至指定時段。'); }
        const next=quests.list().find(v=>v.definition.id===id);
        if(!advanced || !continueQuestAtTarget(previousStep,next?.step,questWorld()))break;
        v=next;
      }
    } finally { if (targetNpc) npcs?.setTalking(undefined); ui.end(); refreshNotebook(); }
  }

  // ---- story, NPCs and outdoor routes --------------------------------------------------------
  let seatProps:T.Group|undefined;
  let storySeatZones:Record<string,string>={};
  let routes: OutdoorRoutes | undefined, npcs: NpcManager | undefined, director: StoryDirector | undefined, storyStarted = false, talk: TalkDirector | undefined;
  let hamasenEast: number | undefined;
  let scheduledKey = '', album: Album | undefined;
  /** Re-place NPCs when the light preset or story progress changes (spec-v4 §15.1). */
  function scheduleNpcs(force = false) {
    if (!npcs || !director || !routesValidated) return;
    const p = director.engine.progress, key = `${sky.preset}|${p.done.length}|${JSON.stringify(p.npcAt)}`;
    if (!force && key === scheduledKey) return;
    scheduledKey = key;
    npcs.schedule(sky.preset as Preset, director.engine.finished, p.npcAt, physics.position, questWorld());
    syncSpots();
    album?.evaluate(); // chapters count toward achievements
  }
  function startStoryWhenReady() {
    if(sceneLoading || !director || storyStarted || !routesValidated || !(opts.story || (walking && !overview)))return;
    storyStarted=true;director.start(placeTour);scheduleNpcs(true);
  }
  /** Once both the path network and the landmark collision exist, remove path edges the real world blocks. */
  let routesValidated = false;
  function validateRoutes() {
    if (!alive || routesValidated || !routes || !landmarksReady || !propsReady || !legacyPropsReady || !bikeStandReady) return;
    const removed = validatePaths(routes, (p, q, r) => physics.sweep(p, q, r), (x, z) => terrainRef ? terrainRef.heightAt(x, z) : -1e9);
    routesValidated = true;
    console.info('outdoor paths blocked by geometry:', removed);
    syncSpots();
    startStoryWhenReady();
  }
  const planRoute = (to: T.Vector3) => {
    if (!routesValidated) return [];
    const clear = sightLine((a, b, r) => physics.sweep(a, b, r)), around = (path: T.Vector3[]) => obstacleField.route(path, bike.riding ? {radius:.38,halfLength:.57} : .30, clear, (x,z,referenceY) => physics.supportAt(x,z,referenceY));
    const direct = around(plan(physics.position, to, navigation, routes, clear));
    // Cross-district walks require the tunnel. The general fallbacks use the
    // outdoor graph across the hill and cannot replace the bore.
    if (direct.length || crossesHamasenHandoff(physics.position, to, hamasenEast)) return direct;
    // A long navmesh leg across a planted plaza can exhaust the local detour; the path network has shorter legs.
    const outdoor = routes?.path(physics.position, to) ?? [];
    const network = outdoor.length ? around(outdoor) : [];
    if (network.length || !routes || !navigation) return network;
    // Either end may sit off the network with no straight link to it (a door beside a building): navmesh to and from the nearest stops, network between.
    for (const start of routes.stopsNear(physics.position, 3)) for (const stop of routes.stopsNear(to, 3)) {
      const lead = navigation.findPath(physics.position, start), middle = lead.length ? routes.path(start, stop) : [], tail = middle.length ? navigation.findPath(stop, to) : [];
      const joined = tail.length ? around([...lead, ...middle.slice(1, -1), ...tail]) : [];
      if (joined.length) return joined;
    }
    return [];
  };
  /** Auto-walk to the current quest goal: indoor navmesh where it reaches, else the outdoor path network. */
  function followQuest() {
    if(!routesValidated) { say('場景碰撞與步道仍在準備，請稍候再開始帶路。');return; }
    syncFocus(); // A G press can arrive between respond() and the next animation frame.
    routes?.avoid.splice(0); // stuck spots only matter within one auto-walk
    const activityGuide=campusActivityGuide(campusEvents?.activity,questPoint,target=>seatForTarget(target)?.spec.approachRadius!==undefined?.08:undefined);
    if(activityGuide && questDistance(activityGuide.target)<=activityGuide.max){clearAuto();autoFollow=false;say('已抵達活動地點。',2500);return;}
    const tracked = trackedQuest(), target = activityGuide?.target ?? (tracked ? trackedTarget(tracked) : director?.goalTarget ?? undefined);
    const goal = target ? walkGoal(target) : undefined;
    if(tracked && !goal) { autoFollow = false; say(target?.startsWith('npc:') ? '這位人物目前不在校園；請在手帳選擇『切換至人物出現時段』後再前往。' : '這個地點目前還沒有路線。',6000);return; }
    if (!goal || director?.blocking) { autoFollow = false; say('目前沒有需要前往的地點。', 2500); return; }
    autoFollow = walkToPoint(goal, activityGuide?.title ?? tracked?.definition.title ?? (director!.objectiveText || '任務地點'));
    if (autoFollow) autoTarget = target;
  }
  /** G and the objective card: set off, or call off the walk under way. */
  function toggleFollow() {
    if(passenger.carried||v12?.ownsMotion)return;gestures.close();
    if (autoPath.length && autoDestination?.id === 'quest' && autoFollow) { clearAuto(); autoFollow = false; say('已停止帶路；再按一次可繼續。', 2500); return; }
    followQuest();
  }
  /** Where a walk heads for a target: a walking person's destination, or the target itself. */
  function walkGoal(target: string) {
    const [kind, id] = target.split(':');
    if (kind === 'spot') return spotField?.stand(id);
    if (kind !== 'npc') return questPoint(target) ?? director?.pointOf(target);
    const n = npcs && !npcs.isAbsent(id) ? npcs.get(id) : undefined;
    return n ? (n.path.at(-1) ?? n.position).clone() : undefined;
  }
  function walkToPoint(goal: T.Vector3, label: string) {
    if(eateries?.active){say('先離開店內，再開始帶路。',3000);return false;}
    navIntent = undefined; // a newer request replaces a waiting classroom / cross-tunnel pick
    const p = planRoute(goal);
    if (!p.length) { say('找不到通往任務地點的路，請跟著金色箭頭走。', 4000); return false; }
    clearAuto(); autoPath = p; pathIndex = 0; replans = 0; progressTime = performance.now(); progressPosition.copy(physics.position);
    autoDestination = { id: 'quest', label, position: goal.toArray() as [number, number, number], buildingId: 'quest', floorId: 'quest' } as WalkDestination;
    chooseMode(false); drawRoute(p); say(`自動前往：${autoDestination.label}（再按 G 或方向鍵可中斷）`, 4000);
    return true;
  }
  let recoveryFailed=false;
  function moveSafely(wanted:T.Vector3,face?:T.Vector3):boolean {
    const accept=face&&routesValidated?(candidate:T.Vector3)=>{
      const line=sightLine((a,b,r)=>physics.sweep(a,b,r));
      const raw=plan(candidate,face,navigation,routes,line);
      if(!raw.length || !line(candidate,raw[0]))return false;
      const path=candidate.distanceToSquared(raw[0])>1e-6?[candidate.clone(),...raw]:raw;
      return obstacleField.route(path,.30,line,(x,z,y)=>physics.supportAt(x,z,y)).length>0;
    }:undefined;
    const support=physics.supportAt(wanted.x,wanted.z,wanted.y);
    if(physics.safeTeleport(wanted.clone().setY(support??wanted.y),4,accept)) return true;
    const nearby=(routes?.anchorIds??[]).map(id=>routes!.anchor(id)).filter((p):p is T.Vector3=>!!p&&Math.hypot(p.x-wanted.x,p.z-wanted.z)<25&&Math.abs(p.y-wanted.y)<2).sort((a,b)=>a.distanceToSquared(wanted)-b.distanceToSquared(wanted));
    return nearby.some(point=>physics.safeTeleport(point,4,accept));
  }
  function teleportTo(p:T.Vector3,face?:T.Vector3,keepY=false):boolean {
    clearAuto();
    const reference=keepY?p.y:(physics.supportAt(p.x,p.z,p.y)??terrainRef?.heightAt(p.x,p.z)??p.y);
    if(!moveSafely(p.clone().setY(reference+.15),face)) { say('目的地附近沒有安全落點，這次移動尚未完成；請改用步道前往。',7000);return false; }
    clearPassenger();v12?.reset();gestures.close();recoveryFailed=false;if(bike.riding)rig.protect();bike.riding=false;
    const yaw=face?Math.atan2(-(face.x-p.x),-(face.z-p.z)):rig.yaw;
    party?.markDiscontinuity();
    avatar.face(yaw);rig.yaw=yaw;rig.snap(physics.position);return true;
  }
  startupJobs.push((async () => {
    try {
      const [graph, zones, story, npcData, collection, quizData] = await Promise.all([
        OutdoorRoutes.load(asset('data/walkthrough/outdoor-graph.json')),
        loadJson<StoryZones>('data/story-zones.json', '故事地點'),
        loadJson<StoryData>('data/chapters.json', '故事章節'),
        loadJson<NpcData>('data/npcs.json', '校園人物').catch(e => { console.warn('npcs', e); return undefined; }),
        loadJson<CollectionData>('data/collection.json', '收集資料').catch(e => { console.warn('collection', e); return undefined; }),
        loadJson<{ questions: Question[] }>('data/quiz.json', '校史題庫').catch(e => { console.warn('quiz', e); return undefined; }),
      ]);
      collectionData = collection;
      if (!alive) return;
      for(const [id,p]of Object.entries(v12?.anchors()??{}))if(!zones.zones[id])zones.zones[id]={label:v12?.anchorLabel(id)??id,p:[p[0],p[2]],y:p[1],r:8};
      routes = graph;storySeatZones=Object.fromEntries(Object.entries(zones.zones).filter(([,z])=>z.seat).map(([id,z])=>[id,z.seat!]));
      hamasenEast = graph.anchor('hamasen-east-link')?.x;
      for (const station of structure.context.background) {
        const exit=station.stationExit;
        if(exit!==1&&exit!==2)continue;
        if (isHamasenModelFootprint(station.id)) continue; // The landmark GLB already carries its station sign.
        const entrance = graph.anchor(`hamasen-exit-${exit}`);
        if (!entrance) continue;
        const ring=station.polygon,center=polygonCenter(ring);
        const edges=ring.map((a,i)=>{
          const b=ring[(i+1)%ring.length], dx=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dx,dz);
          const along=len?T.MathUtils.clamp(((entrance.x-a[0])*dx+(entrance.z-a[1])*dz)/len,0,len):0;
          return { i, a, len, dx, dz, distance:len?Math.hypot(entrance.x-a[0]-dx*along/len,entrance.z-a[1]-dz*along/len):Infinity };
        }).filter(edge=>edge.len>1.5).sort((a,b)=>a.distance-b.distance);
        const front=edges.find(edge=>edge.i===station.frontage?.edge)??edges[0];
        if(!front)continue;
        const {a,dx,dz,len}=front, x=a[0]+dx/2,z=a[1]+dz/2;
        const normal=new T.Vector3(-dz/len,0,dx/len);
        if(normal.x*(x-center[0])+normal.z*(z-center[1])<0)normal.negate();
        const firstExit=exit===1;
        const curb=terrainRef?Math.max(terrainRef.heightAt(x+normal.x*.16,z+normal.z*.16),...ring.map(([px,pz])=>terrainRef!.heightAt(px,pz))):entrance.y;
        const fascia=Math.min(3.35,.8*(station.heightM??4.4))+(firstExit?.045:-.07);
        const plate=hamasenStationBoard(exit,Math.min(firstExit?4.1:4.35,len*.72),firstExit?.51:.58);
        plate.name=`Hamasen exit ${exit} sign`;
        plate.rotation.y=Math.atan2(normal.x,normal.z);
        plate.position.set(x,curb+fascia,z).addScaledVector(normal,firstExit?2.24:1.06);
        scene.add(plate);
      }
      zoneLabels = Object.fromEntries(Object.entries(zones.zones).map(([id,z]) => [id,z.label]));
      // v19 後山獼猴群: two troops beside the trail, planned from the trail lines of the network (before its edges are
      // validated) and kept off everything that stands there (signs, the fence, tree trunks). Scenery only: no NPC, no body.
      if(terrainRef){
        const ground=(x:number,z:number)=>terrainRef!.heightAt(x,z),lines=backhillTrailLines((a,b)=>graph.path(a,b),ground);
        const near=(x:number,z:number,r:number)=>lines.some(l=>l.points.some(q=>Math.hypot(q[0]-x,q[1]-z)<r));
        const solid=[...((world.display.userData.obstacles??[]) as Obstacle[]),...(backhill?.obstacles??[])].filter(o=>near(o.center[0],o.center[2],30)).map(o=>({x:o.center[0],z:o.center[2],r:Math.max(o.half[0],o.half[2])+.3}));
        const campusPlaces=graph.anchorIds.filter(id=>/^(campus-|[A-Z]{2,}$)/.test(id)).map(id=>{const q=graph.anchor(id)!;return [q.x,q.z] as const;});
        const troops=planMacaqueTroops({trails:lines,ground,pathDistance:(x,z)=>graph.edgeDistance(x,z),campus:campusPlaces,avoid:solid});
        const close=solid.filter(o=>troops.some(t=>Math.hypot(o.x-t.centre[0],o.z-t.centre[1])<MACAQUE.leash+o.r+1));
        macaques=new MacaqueTroops(troops,{root:scene,ground,blocked:(x,z)=>close.some(o=>Math.hypot(o.x-x,o.z-z)<o.r),
          load:()=>gltf.loadAsync(asset('models/characters/monkey.glb')).then(g=>{toonify(g.scene);return {scene:g.scene,animations:g.animations};}),
          register:(group,points)=>amenities?.register(group,points),unregister:group=>amenities?.unregister(group)});
        amenities?.declare([MACAQUE_ENTRY]);
        if(troops.length<2)console.warn('macaque troops planned:',troops.map(t=>t.id));
      }
      validateRoutes();
      const hamasenWest = Math.min(...(structure.context.hamasen?.polygon ?? []).map(([x]) => x));
      npcs = new NpcManager(zones, routes, terrainRef, asset, npcData, hamasenWest);npcs.seatPropsReady(false); scene.add(npcs.group);
      if(structure.context.hamasen&&terrainRef&&streetPropsEnabled())world.display.add(hamasenStreetProps(structure.context,terrainRef,{npcData,stops:v12Data.bus?.stops,tier:()=>quality.tier,portal:world.display.userData.hamasenTunnelProfile,isLandmark:isHamasenModelFootprint,pathDistance:(x,z)=>graph.edgeDistance(x,z),views:hamasenCardViews(campusInfo)}));
      world.display.add(campusLifeSigns(terrainRef));
      registerAmenities(zones);
      startupJobs.push(addSeatProps(world.display.getObjectByName('Campus art')??scene,npcs.seats,asset,()=>alive).then(group=>{
        if(!alive)return;seatProps=group;const specs=group.userData.obstacles as Obstacle[];physics.addObstacles(specs);obstacleField.add(specs);npcs?.seatPropsReady(specs.length>0);
      }));
      const characterWarmupAt=performance.now();
      startupJobs.push(npcs.prepareWarmupSamples().then(samples=>{
        characterWarmupPrepareMs=performance.now()-characterWarmupAt;
        if(!alive){samples.dispose();return;}characterWarmup=samples;
      }));
      startupJobs.push((async()=>{try {
      // Rendering and simplified collisions register together, independently of story feature loads.
      const occ = world.display.userData.occupancy as { at(x: number, z: number): number } | undefined;
      const keep = [...Object.values(zones.zones).map(z => ({ x: z.p[0], z: z.p[1], r: 2.5 })),
        ...(npcData?.npcs ?? []).flatMap(d => Object.values(d.schedule).flatMap(sc => { const q = sc ? npcs!.anchorPoint(sc.at, sc.offset) : undefined; return q ? [{ x: q.x, z: q.z, r: 1.6 }] : []; }))];
      const g = routes!;
      await addProps(world.display.getObjectByName('Campus art') ?? scene, propsForTier(planProps({
        zone: id => { const z = zones.zones[id]; return z ? { x: z.p[0], z: z.p[1], r: z.r } : undefined; },
        open: (x, z) => !occ || occ.at(x, z) !== 1,
        pathDistance: (x, z) => g.edgeDistance(x, z),
        ground: (x, z) => terrainRef ? terrainRef.heightAt(x, z) : -.055,
        seaLevel: terrainRef?.seaLevel ?? -.4, keepClear: keep,allowed:world.display.userData.placementAllowed,tetrapodZones:v12Data.sea?.hazards?.filter(h=>h.kind==='breakwater').map(h=>h.polygon),
      }), TIERS[tier].detail.props), asset, (x, z) => terrainRef ? terrainRef.heightAt(x, z) : -.055, () => alive).then(group => { if (!alive) return; amenities?.register('props',propPoints(group.userData.spots ?? [])); const specs = (group.userData.obstacles ?? []) as Obstacle[]; physics.addObstacles(specs); obstacleField.add(specs); growable?.setVolumes('campus-props', vegetationBoxes(specs)); featureStatus.props='ready'; });
      } catch(e) { featureStatus.props='degraded'; console.warn('props',e); }
      finally { propsReady=true;validateRoutes(); } })());
      npcDefinitions = npcData;
      npcs.setCollision((id,a,b,r,h) => physics.sweepActor(id,a,b,r,h), (x,z,y) => physics.supportAt(x,z,y),body=>physics.setActor(body),(id,from,to)=>{
        const radius=npcs?.get(id)?.monkey?.24:.32,height=npcs?.get(id)?.monkey?.65:1.7;
        const clear=(a:T.Vector3,b:T.Vector3)=>{const start=a.clone().add(new T.Vector3(0,height/2+.025,0)),end=b.clone().add(new T.Vector3(0,height/2+.025,0));return physics.sweepActor(id,start,end,radius,height)+1e-4>=start.distanceTo(end);};
        const raw=routes?.path(from,to)??[];return obstacleField.route(connectNpcPathStart(from,raw,clear),radius,clear,(x,z,y)=>physics.supportAt(x,z,y));
      });
      npcs.cap = NPC_CAP[tier];
      await npcs.load();
      if (!alive) return;
      director = new StoryDirector({
        host, scene, camera, player: () => physics.position, destinations: world.destinations,
        navPath: (_a, b) => planRoute(b), routeSurface, routes, npcs, zones,
        timeOfDay: () => sky.preset, setSky: p => { if (p === 'day' || p === 'sunset' || p === 'night') setSky(p); },
        cue: id => sound.cue(id), say, teleport: teleportTo, autoWalking: () => autoPath.length > 0, questsLoading: () => featureStatus.quests === 'loading',
      }, story);
      director.ui.onObjectiveClick(toggleFollow, pickLine);
      director.ui.player = () => {
        const l = look(), pal = PALETTES[l.body][l.palette].look;
        return { name: l.nickname || '新生', portrait: { hair: pal.hair, hairStyle: l.body === 'f' ? 'ponytail' : 'messy', top: pal.top, topStyle: l.body === 'f' ? 'hoodie' : 'tee', accessory: l.body === 'f' ? 'hairclip' : undefined } };
      };
      if (npcData && collection) {
        const n = npcs;
        talk = new TalkDirector(npcData, collection, director.ui, campus, director.engine, {
          nearest: (p, r) => n.nearest(p, r), position: id => n.get(id)?.position, present: id => !n.isAbsent(id) && !n.isBorrowed(id), playerPosition: () => physics.position, setTalking: id => n.setTalking(id),
          timeOfDay: () => sky.preset, cue: id => sound.cue(id), toast: t => director!.ui.toast('item', t),
          play: async game => {
            miniGameActive=true;
            try {
              const won = await (game === 'history-quiz' ? playQuiz(quizData?.questions ?? []) : game === 'monkey-chase' ? playChase() : playSunset());
              campus.game(game, won ? 1 : 0, won); album?.evaluate();return won;
            } finally { miniGameActive=false; }
          },
        }, () => quests);
      }
      if (collection) {
        const ui = director.ui, eng = director.engine, n = npcs;
        album = new Album(collection, npcData, campus, {
          place: at => n.anchorPoint(at), chaptersDone: () => eng.progress.done.length,
          toast: (k, t, sub) => ui.toast(k, t, sub), cue: id => sound.cue(id),
          storiesFound: () => campusUi?.storyProgress ?? { found: 0, total: 8 },
        }, () => quests);
        album.evaluate();
        renderAlbum = () => { get('[data-pane=album]').innerHTML = album!.html(); };
      }
      scheduleNpcs(true);
      const questReady = (async()=>{
        try {
          const questData = await loadJson<QuestData>('data/quests.json','支線任務').catch(e=>{ featureStatus.quests='degraded';console.warn('quests',e); return bundledQuests as QuestData; });
          if(!alive)return;
          quests=new QuestEngine(questData,{onChange:()=>refreshNotebook(),onStep:questStepDone,onStorageError:()=>{storageNotice='目前無法保存進度；請勿關閉此頁，並檢查瀏覽器儲存空間。';say(storageNotice,9000);}});
          try { eventStorage=new EventCompletionStorage(localStorage); } catch { storageFailed(); }
          campusEvents=new CampusEventEngine(npcDefinitions?.events??[],{storage:eventStorage,onStorageError:storageFailed});
          eventCommitted=campusEvents.snapshot();
          quests.importLegacy(director!.engine.progress.done,campus.progress.talked);
          quests.settle(questWorld());
          spotField=new QuestSpotField({spots:questData.spots??{},support:(x,z,y)=>physics.supportAt(x,z,y),terrain:(x,z)=>terrainRef?terrainRef.heightAt(x,z):-.055,alive:()=>alive,loadProp:kind=>loadPropGeometry(new GLTFLoader().setMeshoptDecoder(MeshoptDecoder),asset,kind)});
          scene.add(spotField.group);
          if(featureStatus.quests!=='degraded')featureStatus.quests='ready';refreshNotebook();
          if(lockedSaves().length){storageNotice='這份進度來自較新的版本，已安全保留；請重新整理頁面。在那之前，這次的變更不會保存。';say(storageNotice,0);}
        } catch(e) { featureStatus.quests='failed'; console.warn('quests',e);say('手帳暫時無法載入；主線與自由探索仍可使用。'); }
      })();
      void (async()=>{
        try {
          const data=await loadJson<EncounterData>('data/encounters.json','校園偶遇');
          await questReady;if(!alive)return;
          if(!quests) { featureStatus.encounters='unavailable';return; }
          encounters=new EncounterEngine(data,{record:e=>quests?.record(e),onChange:()=>{syncEncounter();refreshNotebook();}});featureStatus.encounters='ready';
        } catch(e) { featureStatus.encounters='degraded';console.warn('encounters',e);say('偶遇活動暫時未開放；主線與支線仍可繼續。'); }
      })();
      // The tour begins when the player starts walking (or straight away from the map's 'start the tour').
      // A fresh tour starts at the school gate beside 阿灣 (not 475 m away at the arcade); arrivals from the
      // map's "take me there" keep their place.
      await questReady;startStoryWhenReady();
    } catch (e) { if (!alive) return; console.warn('story', e); say('故事模式暫時無法載入；仍可自由探索。', 4000); }
  })());

  // ---- mini-games (spec-v4 §9.3–9.5) --------------------------------------------------------
  let quiz: Quiz | undefined;
  function playQuiz(bank: Question[]) {
    if (!bank.length) return Promise.resolve(false);
    quiz ??= new Quiz(host, bank, id => sound.cue(id));
    return quiz.play();
  }
  const chase = new Chase({
    monkey: () => npcs?.get('m3-thief'),
    flee: (from, away) => {
      const dir = new T.Vector3(from.x - away.x, 0, from.z - away.z).normalize(), goal = from.clone().addScaledVector(dir, 26);
      goal.y = terrainRef ? terrainRef.heightAt(goal.x, goal.z) : -.055;
      const p = routes?.path(from, goal) ?? [];
      return p.length ? p.slice(1) : [goal];
    },
    say, cue: id => sound.cue(id), timer: t => director?.ui.timer(t, () => { chase.cancel(); say('放棄追逐。', 2500); }),
  });
  async function playChase() {
    cancelCampusActivity();npcs?.reserveForGame('m3-thief',true);
    try { return await chase.play(); }
    finally { npcs?.reserveForGame('m3-thief',false);scheduleNpcs(true); }
  }
  function playSunset() {
    return new Promise<boolean>(resolve => {
      let done = false;
      const finish = (win: boolean) => { if (done) return; done = true; photo.onShot = undefined; photo.onExit = undefined; resolve(win); };
      if (sky.preset !== 'sunset') setSky('sunset');
      const sea = npcs?.anchorPoint('seawall');
      photo.onShot = cam => {
        const at = !!sea && Math.hypot(physics.position.x - sea.x, physics.position.z - sea.z) < 34;
        const r = judgeSunset(cam, sky.sunDir, sky.preset, at, (from, dir) => new T.Raycaster(from, dir, .5, 400).intersectObject(world.collision, true).length > 0);
        if (r.ok) window.setTimeout(() => { finish(true); photo.exit(); }, 900);
        return r.msg;
      };
      photo.onExit = () => finish(false);
      setMenu(false); clearAuto(); photo.enter(physics.position, rig.yaw, '拍下西子灣夕陽：讓太陽落在畫面中間');
    });
  }

  // ---- frame loop ------------------------------------------------------------------------
  const direction = new T.Vector3(), previous = new T.Vector3();
  const characterQa=new CharacterQa(QA,scene,camera,avatar.root,id=>npcs?.get(id));
  let journalAt = 0, journalKey = '', qaRing: ActorBody[] = [];
  let lastTime = performance.now(), frameId = 0, lastUi = 0, lastShadowOverview: boolean | undefined, jumped = false;
  /** A walking person's destination moved: plan again rather than walk to where they used to be headed. Checked about once a second. */
  function followMovedTarget(time: number) {
    if (!autoTarget?.startsWith('npc:') || time - autoCheckAt < 1000) return;
    autoCheckAt = time;
    if (npcs?.isAbsent(autoTarget.slice(4))) { clearAuto(); autoFollow = false; say('這位人物目前不在校園；請在手帳選擇『切換至人物出現時段』後再前往。', 5000); return; }
    const goal = walkGoal(autoTarget), end = autoPath.at(-1);
    if (!goal || !end || Math.hypot(goal.x - end.x, goal.z - end.z) <= 2) return;
    const p = planRoute(goal);
    if (p.length) { autoPath = p; pathIndex = 0; drawRoute(p); }
  }
  /** Close enough to talk to the person being walked to: stop short rather than lean on them. */
  const atAutoPerson = () => { if (!autoTarget?.startsWith('npc:')) return false; const n = npcs?.get(autoTarget.slice(4)); return !!n && Math.hypot(n.position.x - physics.position.x, n.position.z - physics.position.z) < NPC_ARRIVE && Math.abs(n.position.y - physics.position.y) < 1.2; };
  /** At the end of a walk, turn to what the walk was for, so it is in the picture without the player hunting for it. */
  function cameraBlocked(){return !!festival?.wishOpen || !!v12?.locked || passenger.carried || gestures.open || !walking || overview || !!notebook?.open || menuOpen() || !!director?.blocking || photo.active || !!quiz?.open || guide.open || chase.active || recoveryFailed;}
  /** A 哈瑪星 card opened at its landing, or a walk that ends there: turn to the shop or landmark itself.
   * The desktop card covers the left of the view and the phone sheet the lower half, so the subject is
   * set right of centre or a little higher. Free, locked and first-person cameras keep their own view. */
  function faceCardSubject(id: string, cardOpen: boolean) {
    const poi = campusInfo?.buildings[id]?.poi, at = poi?.labelPosition ?? poi?.position;
    if (!at) return;
    const p = physics.position, dx = at[0] - p.x, dz = at[1] - p.z, sheet = innerWidth <= 700;
    const yaw = Math.atan2(-dx, -dz) + Math.max(Math.hypot(dx, dz) < 6 ? ARRIVAL_OFFSET : 0, cardOpen && !sheet ? .2 : 0);
    avatar.face(yaw);
    const turned = !cameraBlocked() && rig.faceRoute(yaw);
    if (turned && cardOpen) rig.pitch = sheet ? 0 : -.06;
    lastCardFace = { id, yaw, turned };
  }
  let lastCardFace: { id: string; yaw: number; turned: boolean } | undefined;
  /** Card subjects and landings for the street furniture's sightlines; landmarks also keep their street open. */
  function hamasenCardViews(info: CampusInfo | undefined) {
    return Object.entries(info?.buildings ?? {}).flatMap(([id, b]) => id.startsWith('hamasen-poi-') && b.poi ? [cardSightView(b.poi, b.kind === 'landmark')] : []);
  }
  function faceTarget(target: string | undefined) {
    if (!target) return;
    const [kind, id] = target.split(':'), door = kind === 'dest' ? world.doors.find(d => d.id === findDestination(world.destinations, id)?.doorId) : undefined;
    const at = kind === 'spot' ? spotField?.look(id) : door?.position ?? questPoint(target);
    if (!at) return;
    // A little off-centre for anything close, or the player's own back would hide it; a far view stays square on.
    const p = physics.position, yaw = Math.atan2(-(at.x - p.x), -(at.z - p.z)) + (Math.hypot(at.x - p.x, at.z - p.z) < 6 ? ARRIVAL_OFFSET : 0);
    avatar.face(yaw); if(!cameraBlocked())rig.faceRoute(yaw);
  }
  function steer(time: number, dt: number) {
    input.direction(rig.forward, direction);
    if (autoPath.length && pathIndex < autoPath.length) {
      followMovedTarget(time);
      const arrivalRadius = autoTarget && seatForTarget(autoTarget) ? .08 : .34;
      const step = followRoute(autoPath, pathIndex, physics.position, direction, arrivalRadius, bike.riding ? RIDE_SPEED * dt : 0);
      pathIndex = step.index;
      if (atAutoPerson()) { step.arrived = true; direction.set(0, 0, 0); }
      if (step.arrived) {
        if (trackedQuest()?.step?.kind === 'photo') autoFollow = false; // the walk ends at the viewpoint: the shot is the player's
        const arrivalId=autoDestination?.id;
        faceTarget(autoTarget);
        if (arrivalId?.startsWith('hamasen-poi-')) faceCardSubject(arrivalId, false);
        const label = autoDestination?.label, indoor = !['quest', 'outdoor'].includes(autoDestination?.floorId ?? ''); clearAuto(); direction.set(0, 0, 0);
        if ((arrivalId==='tunnel-west'||arrivalId==='TUNNEL'||arrivalId==='tunnel-east') && uiPlacements?.tunnel && terrainRef) {
          const profile=fullTunnelProfile(uiPlacements.tunnel,(x,z)=>terrainRef!.heightAt(x,z));
          if(!cameraBlocked()&&rig.faceRoute(arrivalId==='tunnel-east'?profile.eastYaw:profile.westYaw)){rig.pitch=-.08;rig.distance=4.6;}rig.snap(physics.position);
        }
        say(indoor ? `已抵達 ${label ?? '目的地'} 門口，按 E 開門後可走入。` : `已抵達：${label ?? '目的地'}`, 6000);
      }
      if (autoPath.length && time - progressTime > 3500) {
        if (physics.position.distanceTo(progressPosition) < .4) {
          // Stuck: route around this spot and try again (a few times) before handing control back.
          const goal = autoPath[autoPath.length - 1]?.clone(), dest = autoDestination;
          if (goal && dest && routes && replans < 3) {
            // Mark the blockage ahead (where the walker was heading), not the spot it stands on.
            replans++; routes.avoid.push(physics.position.clone().addScaledVector(direction.lengthSq() > 1e-6 ? direction.clone().normalize() : new T.Vector3(), 2.5));
            const p = planRoute(goal);
            if (p.length) { autoPath = p; pathIndex = 0; drawRoute(p); say('前方不通，改走另一條路。', 2500); }
            else { clearAuto(); autoFollow = false; say('人物暫時無法前進，已停止帶路；可手動調整位置後再試。'); }
          } else { clearAuto(); autoFollow = false; say('人物暫時無法前進，已停止帶路；可手動調整位置後再試。'); }
        }
        progressTime = time; progressPosition.copy(physics.position);
      }
      // Auto-walk opens doors it is about to pass through, as a person would.
      for (const d of world.doors) if (d.target === 0 && d.position.distanceToSquared(physics.position) < 13 && wouldEnterDoor(d, physics.position, direction, 1 / 30, WALK_SPEED)) d.target = 1;
      return step.speedScale;
    }
    return 1;
  }
  function animate(time: number) {
    if (!alive) return;
    frameId = requestAnimationFrame(animate);
    if(document.hidden){lastTime=time;return;}
    // rAF time can precede a lastTime reset (resume, QA stepping); never pass a negative dt
    const rawDt = time - lastTime, realDt=Math.max(0,rawDt/1000),dt = Math.min(realDt, maxFrame); lastTime = time;
    // Resize the drawing buffer before submitting this frame's draw commands.
    quality.frame(rawDt, time);
    renderer.info.reset();
    syncNightMarket();
    // The troops are out by day and at sunset; only the one near the player is drawn and moved.
    if(macaques){macaques.sync(sky.preset);macaques.update(dt,physics.position);}
    previous.copy(physics.position); direction.set(0, 0, 0); jumped = false;
    guide.update();
    if(wasBlocking&&!director?.blocking)rig.protect();
    const wasRiding=bike.riding;
    const externalMode=passenger.carried?passenger.motion:bike.riding?BIKE_MOTION:WALK_MOTION;
    const actorBodies=npcs?.bodies(physics.position)??[];
    const motionPaused=!walking||overview||menuOpen()||!!notebook?.open||!!director?.blocking||photo.active||guide.open||!!quiz?.open||gestures.open||!!festival?.wishOpen;
    const extraFoot=v12?.update(realDt,input.direction(rig.forward),actorBodies,sky.preset,externalMode,motionPaused,dt,input.running);
    if(extraFoot && !physics.position.equals(extraFoot))physics.carry(extraFoot);
    if(rhythm?.round.spec.presentation==='surf'&&!v12?.surfActive)cancelCampusActivity();
    const feet=[physics.position,...actorBodies.map(b=>b.position)];
    // Observe the car before it moves, so the anchor is captured at its old pose.
    passenger.update(world,physics.position,walking&&!overview&&!bike.riding&&!v12?.ownsMotion);
    let liftsChanged=false;
    for(const lift of world.lifts){
      const cabin=insideLift(lift,physics.position);
      if(cabin&&(photo.active||!!director?.blocking||gestures.open||menuOpen()||!!notebook?.open||guide.open||!!quiz?.open))lift.runtime.holdOpen();
      const s=lift.runtime.update(dt,{doorway:liftDoorOccupied(lift,feet),cabin}),key=`${s.phase}|${s.carPositionWorld[1]}|${s.doorOpen01}|${s.atFloorId}|${s.targetFloorId}`;
      if(liftPoses.get(lift)!==key){liftPoses.set(lift,key);syncLift(lift);liftsChanged=true;}
    }
    if(liftsChanged)cachedLiftObstacles=liftObstacles(world.lifts);
    const busObstacles=v12?.busObstacles()??[],busKey=JSON.stringify(busObstacles);
    if(liftsChanged||busKey!==lastBusObstacleKey){physics.setLiftObstacles([...cachedLiftObstacles,...busObstacles]);lastBusObstacleKey=busKey;}
    const carried=passenger.update(world,physics.position,walking&&!overview&&!bike.riding&&!v12?.ownsMotion);
    if(carried){
      physics.carry(carried);clearAuto(true);avatar.cancelGesture();
      if(!carriedCamera){carriedCamera={yaw:rig.yaw,pitch:rig.pitch,distance:rig.distance,locked:rig.locked};gestures.close();if(photo.active)photo.exit();if(document.pointerLockElement)document.exitPointerLock();}
      rig.locked=true;carriedCamera.doorYaw=passenger.doorYaw()??carriedCamera.doorYaw;
    }
    // On arrival face the open door (not the back wall the rider walked in facing), so W walks out.
    if(!passenger.carried&&carriedCamera){rig.yaw=carriedCamera.doorYaw??carriedCamera.yaw;rig.pitch=carriedCamera.pitch;rig.distance=carriedCamera.distance;rig.locked=carriedCamera.locked;carriedCamera=undefined;rig.snap(physics.position);rig.protect();}
    // Publish this frame's passenger state before accepting input between frames. The opening
    // frame must already accept walking; a one-frame lag discards the first exit key/pointerdown.
    input.mode = passenger.carried||v12?.locked?'carried':gestures.open?'menu':director?.ui.dialogueOpen ? 'dialogue' : guide.open || notebook?.open || menuOpen() || quiz?.open || festival?.wishOpen ? 'menu' : photo.active ? 'photo' : 'walk';
    scheduleNpcs();
    const pausedEvents = !!festival?.wishOpen || !!v12?.ownsMotion || !!v12?.waterEvents?.blocking || passenger.carried || gestures.open || !walking || overview || !!notebook?.open || menuOpen() || !!director?.blocking || photo.active || !!quiz?.open || chase.active || autoPath.length > 0;
    encounters?.update(dt, encounterWorld(), pausedEvents || !!campusEvents?.activity || eventQueue.busy || !!festival?.watching&&encounters.active?.phase!=='active');
    animateEncounter(dt, time, pausedEvents);
    if (!notebook?.open && !menuOpen() && !director?.blocking) quests?.update(questWorld());
    // The avatar ends a pose by itself when it leaves the ground; keep the camera and the menu's toggle in step.
    if(groundPoses.current&&avatar.groundPose!==groundPoses.current)groundPoses.stand();
    groundPoses.tick();
    if (walking && !overview && !recoveryFailed && !carried && !passenger.carried && !extraFoot && !v12?.ownsMotion) {
      const speedScale = gestures.open || photo.active || notebook?.open || menuOpen() || festival?.wishOpen ? 1 : steer(time, dt);
      // Dialogue and chapter cards hold the player; Space advances like E.
      if (director?.blocking) { direction.set(0, 0, 0); if (input.takeJump()) director.press(); }
      // A dialogue ends the walk under way (its goal may be out of date by the end); G's walk resumes to whatever is next.
      if (director?.blocking && autoPath.length) clearAuto();
      if (walkResumes({ wasBlocking, blocking: !!director?.blocking, follow: autoFollow, walking: autoPath.length > 0 })) followQuest();
      wasBlocking = !!director?.blocking;
      const jump = input.takeJump() && !bike.riding; if (jump) {movementRequested=true;clearAuto(true);groundPoses.stand();}
      const wasGround = physics.onGround;
      bike.update(physics.position);
      if (bike.riding && !avatar.rideReady) { bike.riding = false; say('腳踏車與人物姿勢仍在準備，請稍候。', 2500); }
      if (!physics.setRiding(bike.riding, avatar.heading)) { bike.riding = false; physics.setRiding(false,avatar.heading); say('前方空間不足，請下車步行。',2500); }
      avatar.riding = bike.riding;
      physics.step(direction, dt, jump, bike.riding ? RIDE_SPEED * speedScale : input.running && !autoPath.length ? RUN_SPEED : WALK_SPEED);
      jumped = jump && wasGround && !physics.onGround;
      if (pendingDestination && physics.onGround) { const d = pendingDestination; pendingDestination = undefined; goTo(d); }
      if (physics.position.y < -20 && !v12?.fitness.portal && !eateries?.active) { clearAuto();if(physics.recoverSafe(p=>p.y>-20) || moveSafely(world.spawn)) {party?.markDiscontinuity();rig.snap(physics.position);say('已回到最近的安全位置。');}else{recoveryFailed=true;setMenu(true,'play');say('目前找不到安全落點，已暫停移動；請使用回到起點或返回校園地圖。',0);} }
    }
    eateries?.update(physics.position);
    v12?.afterMovement(motionPaused?0:dt,externalMode);
    const speed = Math.hypot(physics.position.x - previous.x, physics.position.z - previous.z) / Math.max(dt, 1e-3);
    const surfaceHeight = physics.supportAt(physics.position.x, physics.position.z, physics.position.y);
    playerMoved=speed>.05 || Math.abs(physics.position.y-previous.y)>.03;
    updatePlayerPose();
    avatar.update(dt, { foot: physics.position, onGround: physics.onGround, airborneFor: physics.airborneFor, speed, intendedSpeed: physics.intendedSpeed, heading: direction, jumped, runSpeed: RUN_SPEED, surfaceHeight, supportAt: routeSurface.support });
    v12?.afterAvatar();
    if (bike.riding && !avatar.riding) { bike.riding = false; physics.setRiding(false, avatar.heading); say('前後輪無法同時貼住路面，已下車步行。', 2500); }
    if(wasRiding&&!bike.riding)rig.protect();
    if (party) {
      const v12Context = v12?.presentationContext(), eaterySpace = eateries?.space;
      const context = eaterySpace ? {...(v12Context ?? {mode: WALK_MOTION}), interiorSceneId: eaterySpace} : v12Context;
      const lift = passenger.presentation(world, physics.position, !bike.riding && (!context || context.mode.kind === 'walk') && !context?.interiorSceneId);
      party.present(time, avatar, physics.position, lift.mode, {
        v12: context, riding: bike.riding, talking: !!director?.ui.dialogueOpen, liftDestination: lift.destination,
        seat: eventPose.sitting ? playerSeat?.foot : undefined, // teammates see the sitter on the seat, not at the standing spot
      });
    }
    animateDoors(world.doors, physics.position, dt);
    physics.setCameraObstacles(doorCameraObstacles(world.doors,physics.position));
    if(routesValidated)npcs?.update(dt, physics.position,eventPaused(),party?.footprints());
    physics.setActors([...(npcs?.bodies(physics.position) ?? []),...encounterScene.bodies(),...(spotField?.bodies() ?? []),...qaRing]);
    tufts?.update(physics.position);
    chase.update(dt, physics.position);
    // Waits for the tour placement: the player still stands on the default spawn (the arcade) until then.
    if (!overview && walking && storyStarted) album?.update(time, physics.position);
    updateCampusActivity(dt,time);movementRequested=false;
    syncFocus();
    if (guideOverride && !pocket.hidden && time - pocketAt > 500) {
      pocketAt = time;
      const label = pocket.querySelector<HTMLElement>('[data-pocket-distance]');
      if (label) setText(label, pocketDistance(guideOverride.point));
    }
    // The journal keeps up while it is open: a change of time or of the chapters changes what it says. Rebuilt only on a real change.
    if (notebook?.open && time - journalAt > 1000) {
      journalAt = time;
      const model = notebookModel(), key = JSON.stringify(model);
      if (key !== journalKey) { journalKey = key; notebook.update(model); }
    }
    if (!v12?.ownsMotion && !v12?.waterEvents?.blocking && !passenger.carried && !gestures.open && !overview && storyStarted && !photo.active && !notebook?.open && !menuOpen()) director?.update(time, dt);
    else director?.ui.badge(null);
    if(eventPose.sitting || rhythm){director?.ui.badge(null);director?.ui.pointer(null);}
    updateEventSpeech(time);
    // This is exactly the candidate that E and the touch button will execute.
    if (director) {
      const candidates=interactionCandidates();
      if(pickedByHand && !candidates.some(c=>c.id===selectedInteraction))pickedByHand=false;
      const chosen=selectInteraction(candidates,selectedInteraction,pickedByHand);
      shownInteractions=candidates; selectedInteraction=chosen?.id;
      const badges:Parameters<typeof director.ui.npcBadges>[0][number][]=[];
      if(quests && npcs && !eventPose.sitting && !rhythm && !overview && walking && !director.blocking && !menuOpen() && !notebook?.open && !photo.active && !guide.open) {
        for(const [id,status] of npcQuestStatuses(quests,questWorld())) {
          const npc=npcs.get(id);if(!npc || npcs.isAbsent(id) || !npc.root.visible || npc.position.distanceTo(physics.position)>25)continue;
          const point=npc.position.clone().add(new T.Vector3(0,2.5,0)).project(camera);
          if(point.z>=-1 && point.z<1 && Math.abs(point.x)<1 && Math.abs(point.y)<1)badges.push({id,status,name:npcs.displayName(id)??id,x:(point.x+1)/2*innerWidth+((guideOverride?.target??director.goalTarget)===`npc:${id}`?28:0),y:(1-point.y)/2*innerHeight});
        }
      }
      director.ui.npcBadges(badges);
      const wanted: TipId[] = [];
      if (candidates.some(c => c.id.startsWith('accept:'))) wanted.push('accept');
      if (candidates.length > 1) wanted.push('switch');
      if (candidates.some(c => c.id === 'bike')) wanted.push('bike');
      if (trackedQuest()?.step?.kind === 'photo') wanted.push('photo');
      if (time > tipsFrom && (guideOverride?.point ?? director.goal())) wanted.push('goal');
      if (time > tipsFrom && sideLines().length) wanted.push('line');
      tips.update(time, overview || !walking || !get('.walk-welcome').hidden || guide.open || !!director.blocking || menuOpen() || !!notebook?.open || photo.active || !!quiz?.open, wanted);
      const anchor = chosen ?? candidates[0];
      if(anchor && !director.blocking) {
        const projected=anchor.point.clone();projected.y+=2;projected.project(camera);
        director.ui.hint({x:projected.z<1?(projected.x+1)/2*innerWidth:innerWidth/2,y:projected.z<1?(1-projected.y)/2*innerHeight:innerHeight*.55,text:chosen ? `E ${chosen.label}` : anchor.label,
          choices:candidates.length>1 || candidates.some(c=>c.disabled)?candidates:undefined,selectedId:chosen?.id ?? '',onSelect:id=>{const row=candidates.find(c=>c.id===id);if(row)executeInteraction(row);}});
      } else director.ui.hint(null);
      setText(get('[data-action=door]'),chosen?`${chosen.label} E`:'互動 E');

    }
    if (sound.enabled) {
      if (time - lastSea > 1000) { lastSea = time; seaMix = seaProximity(physics.position); }
      const indoors = physics.position.y > 1.5 || placeIndoors || !!eateries?.active;
      sound.ambience(seaMix, sky.preset === 'night' ? 0 : sky.preset === 'sunset' ? .4 : 1, indoors);
      if (walking && !overview && physics.onGround && !v12?.ownsMotion) sound.footsteps(speed, dt, indoors ? 'hard' : 'soft');
    }
    if (photo.active) { photo.update(dt, input.keys); avatar.setOpacity(1); }
    else if(passenger.carried){
      passenger.updateCamera(camera);
      avatar.setOpacity(0);
    }
    else if(v12?.hideAvatar){
      // A fixed eye anchor (bus seat) cannot lag through a floor or keep an arm outside the vehicle.
      camera.position.copy(physics.position).y+=1.55;
      // On the bus look out of the windscreen (QA: the free orbit yaw often faced a side wall).
      const busYaw=v12?.busYaw,viewYaw=busYaw===undefined?rig.yaw:busYaw+Math.PI,viewPitch=busYaw===undefined?rig.pitch:-.06;
      camera.lookAt(camera.position.clone().add(new T.Vector3(-Math.sin(viewYaw)*Math.cos(viewPitch),Math.sin(viewPitch),-Math.cos(viewYaw)*Math.cos(viewPitch))));
      avatar.setOpacity(0);
    }
    else if (!overview) {
      rig.poseView=avatar.seatView;
      const boat=v12?.craft.route ? v12.craft : undefined;
      const swim=v12?.swim.water ? v12.swim : undefined;
      const water=boat??swim, pace=boat?.actualSpeed??speed;
      const running=water ? !!water.sprinting && !motionPaused : input.running;
      const blocked=cameraBlocked();
      rig.update(dt, { foot:boat ? avatar.root.position : physics.position, running, moving:pace>.25,
        gait:water?'water':bike.riding?'ride':running?'run':'walk', blocked,
        follow:cameraFollowTarget({mode:rig.mode,axes:input.axes,speed:pace,heading:water?.heading??avatar.heading,
          route:!water&&autoPath.length>0,blocked}) });
      // The centered avatar covers the speaker in a narrow portrait view.
      const portraitPhone = innerWidth < 760 && innerWidth < innerHeight && (coarse || host.classList.contains('has-touch'));
      const dialogue = !!director?.ui.dialogueOpen && (portraitPhone || rig.avatarOpacity < 1);
      avatar.setOpacity(rig.firstPerson || dialogue ? 0 : rig.avatarOpacity);
    } else { avatar.setOpacity(1); orbit.update(); }
    characterQa.update();
    npcs?.updateCamera(camera.position);
    if (time - lastUi > 140) { lastUi = time; updateUi(); }
    if (lastShadowOverview !== overview) {
      lastShadowOverview = overview;
      // Bird's-eye shadows cover 240 m: trees stop casting there (triangle budget), and cast again when walking.
      world.display.getObjectByName('Campus trees (foliage)')?.traverse(o => { if (o instanceof T.InstancedMesh) o.castShadow = !overview; });
      const extent = overview ? 240 : tier === 'A' ? 70 : 42, cam = sun.shadow.camera;
      cam.left = -extent; cam.right = extent; cam.top = extent; cam.bottom = -extent; cam.far = 900; cam.updateProjectionMatrix();
      sky.shadowTexel = 2 * extent / sun.shadow.mapSize.x;
    }
    sky.update(dt, overview ? orbit.target : physics.position, overview, v12?.onOpenWater);
    v12?.updateWaterLabels(camera, !overview && !motionPaused && !v12.locked, time);
    if (sound.enabled) { sound.setMood(festiveMood ?? sky.preset); sound.duck(!!director?.ui.dialogueOpen); }
    fill.intensity += ((sky.preset === 'night' ? 1.9 : sky.preset === 'sunset' ? .6 : 0) - fill.intensity) * Math.min(1, dt * 2);
    animateCampus(world, time);
    updateFestival(dt, time);
    party?.render(time, dt, camera, !overview && !menuOpen() && !notebook?.open && !photo.active);
    campusUi?.update(camera, overview, physics.position, time);
    const look = lerpLook(POST_LOOKS[sky.fromPreset], POST_LOOKS[sky.preset], sky.progress);
    if (qaEye) { camera.position.set(...qaEye.at); camera.lookAt(...qaEye.to); camera.updateMatrixWorld(); }
    // Beside the camera at chest height, so it reaches a face from the front: from overhead it lit the brow and left the chin black.
    { const dx = camera.position.x - physics.position.x, dz = camera.position.z - physics.position.z, d = Math.hypot(dx, dz), k = d < .3 ? 0 : 2.2 / d;
      fill.position.set(physics.position.x + dx * k, physics.position.y + (k ? 1.35 : 1.9), physics.position.z + dz * k); }
    if (post) { post.look = look; post.render(scene, camera); }
    else { renderer.toneMappingExposure = look.exposure; renderer.setRenderTarget(null); renderer.render(scene, camera); }
    photo.afterRender();
  }

  // Sync camera aspect/FOV with the current window too: a rotation while the scene loaded fired before
  // the resize listener existed (yt-opt batch 1 review).
  resize();
  host.classList.add('is-overview'); orbit.enabled = true;
  camera.position.set(-560, 260, 330); orbit.target.set(-40, 0, 20); orbit.update();
  get('[data-action=walk]').classList.remove('is-active'); get('[data-action=overview]').classList.add('is-active');
  // Read-only acceptance hooks: observations and real input paths, never hidden teleport navigation.
  (window as unknown as { campusWalk: unknown }).campusWalk = {
    get position() { return physics.position.toArray(); },
    get party() {
      return party?.qa() ?? { phase: 'offline', members: [],
        resources: readPartyResources?.() ?? Object.freeze({mixers: 0, skeletons: 0, paletteTextures: 0, sourceLeases: 0}) };
    },
    get dataIssues(){return QA ? [...v12Data.issues] : undefined;},
    get lifts(){return world.lifts.map(l=>l.runtime.snapshot);},
    get motion(){return v12?.ownsMotion?v12.mode:passenger.carried?passenger.motion:bike.riding?BIKE_MOTION:WALK_MOTION;},
    get water(){return {conditions:v12?.policy.conditions,stamina:v12?.swim.stamina,phase:v12?.swim.phase};},
    get bus(){const b=v12?.bus;return b&&{phase:b.phase,stop:b.stop?.id,route:b.route?.id,position:b.position.toArray(),visible:b.visible,progress:b.rideProgress,notice:b.notice,destinations:b.phase==='onboard'?b.destinations().map(d=>({name:d.name,route:d.routeId,via:d.via})):[]};},
    get mode() { return { overview, cameraMode:rig.mode, firstPerson: rig.firstPerson, walking, running: input.running, locked: rig.locked, tier }; },
    get heading() { return rig.yaw; },
    get groundPose() { return { current: groundPoses.current, avatar: avatar.state, view: rig.groundView }; },
    qaGroundPose: (id: 'sitGround' | 'lie') => QA ? groundPoses.choose(id) : undefined,
    get onGround() { return physics.onGround; },
    get animState() { return avatar.state; },
    get avatarY() { return avatar.root.position.y; },
    get grass() { return QA ? tufts?.diagnostics : undefined; },
    get rideContact() { return QA ? avatar.rideDiagnostics : undefined; },
    get footContact() { return QA ? avatar.footDiagnostics : undefined; },
    surfaceAt: (x: number, z: number, referenceY: number) => QA ? { soil: terrainRef?.surfaceAt(x, z), support: physics.supportAt(x, z, referenceY), surfaceVersion: terrainRef?.surfaceVersion } : undefined,
    get routeSurfaces() { return QA ? { story: director?.routeDiagnostics, automatic: routeLine.children.filter((o): o is T.Line => o instanceof T.Line).map(line => Array.from(line.geometry.attributes.position.array)) } : undefined; },
    get camera() { return { position: camera.position.toArray(), arm: rig.arm, distance: rig.distance, yaw: rig.yaw, pitch: rig.pitch, locked: rig.locked, blocked: cameraBlocked(), autoTurn: rig.canAutoTurn('route'), cardFace: lastCardFace }; },
    get physicsStats() { return physics.stats; },
    probe: (dx: number, dz: number) => physics.probe(dx, dz),
    /** Diagnostics only, and only with ?qa=1: place the player (never used by acceptance runs). */
    /** Names what the camera sees at a screen point (NDC), including back faces. QA only. */
    qaSeats:()=>{
      if(!QA||!seatProps)return undefined;
      const bounds=new T.Box3().setFromObject(seatProps);
      return {tier,ids:seatProps.userData.seatIds,visible:seatProps.visible,cells:seatProps.children.length,bounds:{min:bounds.min.toArray(),max:bounds.max.toArray()},
        seats:Object.keys(npcs?.seats.specs??{}).map(id=>{const seat=npcs!.seats.get(id);return {id,foot:seat?.foot.toArray(),surface:seat?seat.foot.y+seat.spec.surfaceHeight:undefined};})};
    },
    qaCharacterRender:(id:string)=>{
      if(!QA)return undefined;
      const root=id==='player'?avatar.root:npcs?.get(id)?.root;if(!root)return undefined;
      const meshes:unknown[]=[];root.traverse(o=>{if(o instanceof T.Mesh)meshes.push({hull:!!o.userData.outlineHull,visible:o.visible,order:o.renderOrder,materials:[o.material].flat().map(m=>({opacity:m.opacity,transparent:m.transparent,depthWrite:m.depthWrite,coverage:!!m.userData.characterCoverage,stencil:m.stencilWrite,stencilFunc:m.stencilFunc,key:m.customProgramCacheKey()}))});});
      return {stencil:renderer.getContext().getContextAttributes()?.stencil,meshes};
    },
    qaOutlines:(on:boolean)=>characterQa.qaOutlines(on),
    qaCloseup:(npcId:string|null,dist:number,height:number,angleDeg:number)=>characterQa.qaCloseup(npcId,dist,height,angleDeg),
    qaNpcFade:(npcId:string,alpha:number|null)=>characterQa.qaNpcFade(npcId,alpha),
    qaPick: (nx: number, ny: number) => {
      if (!QA) return [];
      const ray = new T.Raycaster(); ray.setFromCamera(new T.Vector2(nx, ny), camera);
      const hulls: T.Intersection[] = [];
      scene.traverseVisible(o => { if (o.userData.outlineHull) T.Mesh.prototype.raycast.call(o as T.Mesh, ray, hulls); });
      return [...hulls.sort((a, b) => a.distance - b.distance).slice(0, 3), ...ray.intersectObjects(scene.children, true).filter(h => h.object.visible && !(h.object instanceof T.Sprite)).slice(0, 3)].map(h => {
        let top: T.Object3D = h.object; const trail = [h.object.name]; while (top.parent && top.parent !== scene) { top = top.parent; if (top.name) trail.push(top.name); }
        const m = [h.object as T.Mesh].flatMap(o => o.material as T.Material)[0];
        return { trail: trail.slice(0, 4), landmark: top.userData.landmarkId, distance: +h.distance.toFixed(2), point: h.point.toArray().map(v => +v.toFixed(2)), hull: !!h.object.userData.outlineHull, side: m?.side, color: (m as T.MeshBasicMaterial)?.color?.getHexString?.(), triangle: h.face ? [h.face.a, h.face.b, h.face.c].map(i => new T.Vector3().fromBufferAttribute((h.object as T.Mesh).geometry.getAttribute('position') as T.BufferAttribute, i).applyMatrix4(h.object.matrixWorld).toArray().map(v => +v.toFixed(1))) : undefined };
      });
    },
    qaObstacles: (x: number, z: number, r: number) => QA ? obstacleField.obstacles.filter(o => Math.hypot(o.center[0] - x, o.center[2] - z) < r + Math.max(o.half[0], o.half[2])).map(o => ({ id: o.id, shape: o.shape, center: o.center, half: o.half, yaw: o.yaw ?? 0 })) : [],
    /** QA only: the navmesh path between two points, as [x, y, z] triples. */
    qaNavPath: (a: number[], b: number[]) => QA && navigation ? navigation.findPath(new T.Vector3(a[0], a[1], a[2]), new T.Vector3(b[0], b[1], b[2])).map(p => p.toArray()) : [],
    get qaMap() { return QA ? { frame: mapFrame, markers: mapMarkers.map(m => ({id:m.id,x:m.x,z:m.z})), labels: minimapSheet.overviewLabelIds, selected: mapSelected?.id } : undefined; },
    /** QA only (?qa=1): move the rented craft on open water for screenshots; logic is covered by vitest. */
    qaCraftPlace: (x: number, z: number, heading?: number) => {
      if (!QA || !v12?.craft.route) return false;
      v12.craft.position.set(x, v12.craft.position.y, z);
      if (heading !== undefined) v12.craft.heading = heading;
      return true;
    },
    get qaWaterHud() { return QA ? { craft: v12?.craft.route?.craft, motion: v12?.mode, status: document.querySelector<HTMLElement>('.walk-v12-status')?.textContent ?? null } : undefined; },
    qaPlace: (x: number, z: number, y?: number, face?: [number, number]) => QA ? teleportTo(new T.Vector3(x, y ?? 0, z), face && new T.Vector3(face[0], y ?? 0, face[1]), y !== undefined) : false,
    qaEye(at?: [number, number, number], to?: [number, number, number]) { qaEye = QA && at && to ? { at, to } : undefined; },
    /** Puts a person somewhere and sends them along points, to watch how they get past the player. */
    qaNpcWalk(id: string, points: [number, number, number][]) { const n = QA ? npcs?.get(id) : undefined; if (!n) return false; const [at, ...path] = points.map(p => new T.Vector3(...p)); n.root.position.copy(at); n.path = path; n.speed = 1.4; return true; },
    /** Every registered free seat, and the ordinary 坐下 action of one of them (the player must stand in its reach). */
    get qaFreeSeats() { return QA ? (amenities?.groupIds() ?? []).flatMap(g => amenities!.points(g).flatMap(p => { const s = p.seat ?? (p.seatId ? npcs?.seats.get(p.seatId)?.spec : undefined); return s ? [{ gid: `${g}/${p.id}`, label: p.label, foot: s.foot, y: s.y ?? terrainRef?.heightAt(...s.foot), yaw: s.yaw, surface: s.surfaceHeight }] : []; })) : undefined; },
    /** The seat offered where the player stands. */
    qaSeatOffered: () => QA ? amenities?.candidates(physics.position).find(c => c.actionId === 'sit')?.id : undefined,
    qaSit(gid: string) { const c = QA ? amenities?.candidates(physics.position).find(c => c.id === `amenity:${gid}`) : undefined; c?.run(); return !!c; },
    qaArms(yaw: number) { const v = rig.poseView; if (!QA || !v) return; const o = physics.position.clone().add(new T.Vector3(v.offsetX, v.pivotHeight, v.offsetZ)); return { pivot: v.pivotHeight, free: [0, 45, 90, 135, 180, 225, 270, 315].map(d => +rig.freeArm(o, yaw + d * Math.PI / 180).toFixed(2)) }; },
    get qaSeated() { return QA ? { sitting: eventPose.sitting, seat: playerSeat?.id, root: avatar.root.position.toArray(), diagnostics: avatar.seatDiagnostics, opacity: rig.avatarOpacity, arm: rig.arm } : undefined; },
    /** Draw calls of the next frame by object (nearest named ancestor chain), to see where a view's cost is. */
    qaDraws: () => QA ? new Promise<Record<string, [number, number]>>(done => {
      const out: Record<string, [number, number]> = {}, own = renderer.renderBufferDirect;
      renderer.renderBufferDirect = function (this: T.WebGLRenderer, ...a: Parameters<typeof own>) {
        const names: string[] = []; for (let o: T.Object3D | null = a[4]; o; o = o.parent) if (o.name) names.unshift(o.name);
        const key = names.join(' > ') || a[4].type, row = out[key] ??= [0, 0], before = renderer.info.render.triangles; own.apply(renderer, a); row[0]++; row[1] += renderer.info.render.triangles - before;
      } as typeof own;
      requestAnimationFrame(() => requestAnimationFrame(() => { renderer.renderBufferDirect = own; done(out); }));
    }) : undefined,
    plan(to?: string) {
      const g = to ? walkGoal(to) : director?.goal(); const nav = g && navigation ? navigation.findPath(physics.position, g).length : -1; const out = g && routes ? routes.path(physics.position, g).length : -1;
      const clear = sightLine((a, b, r) => physics.sweep(a, b, r)), raw = g ? plan(physics.position, g, navigation, routes, clear) : [], support = (x: number, z: number, y: number) => physics.supportAt(x, z, y);
      let failsAt = -1; for (let k = 2; k <= raw.length && failsAt < 0; k++) if (!obstacleField.route(raw.slice(0, k), .30, clear, support).length) failsAt = k - 1;
      return { goal: g?.toArray(), plan: g ? planRoute(g).length : -1, nav, outdoor: out, nearest: routes ? routes.nearest(physics.position) : -1, raw: raw.length, failsAt, failing: failsAt > 0 ? [raw[failsAt - 1].toArray(), raw[failsAt].toArray()] : undefined };
    },
    get autoFollow() { return autoFollow; },
    /** QA only: a ring of colliders round the player, to force an auto-walk to give up; false lifts it. */
    qaRing: (on: boolean) => {
      if (!QA) return false;
      qaRing = on ? Array.from({ length: 10 }, (_, i) => ({ id: `qa-ring:${i}`, position: physics.position.clone().add(new T.Vector3(Math.cos(i / 10 * Math.PI * 2) * 1.5, 0, Math.sin(i / 10 * Math.PI * 2) * 1.5)), radius: .55, height: 2.4 })) : [];
      return true;
    },
    /** QA only: put the save on one step of one quest, nothing else active (sets the scene; playing it needs real input). */
    qaSetQuest: (id: string, step: number) => {
      if (!QA || !quests) return false;
      for (const key of Object.keys(quests.progress.quests)) delete quests.progress.quests[key];
      quests.progress.quests[id] = { status: 'active', step, choices: {}, photoBaseline: 0 };
      return quests.track(id);
    },
    get questSpots() { return spotField?.shown.map(id => ({ id, position: spotField!.point(id)!.toArray(), stand: spotField!.stand(id)!.toArray(), bodies: spotField!.bodies().filter(b => b.id.startsWith(`spot:${id}:`)).length })) ?? []; },
    /** QA only: is what this target means on screen and unobstructed? Rays at three heights; nothing but it may come before it. */
    qaTargetView: (target: string) => {
      if (!QA) return undefined;
      const [kind, id] = target.split(':');
      const object: T.Object3D | undefined = kind === 'spot' ? spotField?.mesh(id) : kind === 'npc' ? npcs?.get(id)?.root : kind === 'dest' ? world.doors.find(d => d.id === findDestination(world.destinations, id)?.doorId)?.group : undefined;
      const point = kind === 'npc' ? npcs?.get(id)?.position.clone() : questPoint(target);
      if (!point) return { found: false, reason: 'no point' };
      const shown = (o: T.Object3D | null) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
      const box = object ? new T.Box3().setFromObject(object) : undefined, heights = box && !box.isEmpty() ? [.2, .5, .8].map(t => box.min.y + (box.max.y - box.min.y) * t) : [point.y + 1];
      const rays = heights.map(y => {
        const at = new T.Vector3(box && !box.isEmpty() ? (box.min.x + box.max.x) / 2 : point.x, y, box && !box.isEmpty() ? (box.min.z + box.max.z) / 2 : point.z), ndc = at.clone().project(camera);
        const inFrame = ndc.z < 1 && Math.abs(ndc.x) < .98 && Math.abs(ndc.y) < .98;
        const ray = new T.Raycaster(camera.position, at.clone().sub(camera.position).normalize());
        const isAvatar = (o: T.Object3D | null) => { for (; o; o = o.parent) if (o === avatar.root) return true; return false; };
        const hits = ray.intersectObjects(scene.children, true).filter(h => shown(h.object) && !h.object.userData.outlineHull && !(h.object instanceof T.Sprite) && !isAvatar(h.object) && ![(h.object as T.Mesh).material].flat().some(m => m?.transparent) && !h.object.name.startsWith('Story route'));
        const first = hits[0], targetDistance = camera.position.distanceTo(at); let mine = !first || first.distance > targetDistance - .15; if (first && object) for (let o: T.Object3D | null = first.object; o; o = o.parent) if (o === object) mine = true;
        let top: T.Object3D | null = first?.object ?? null; const trail: string[] = []; for (; top && trail.length < 3; top = top.parent) if (top.name) trail.push(top.name);
        return { ndc: [+ndc.x.toFixed(3), +ndc.y.toFixed(3)], inFrame, mine, first: trail.join(' < '), firstDistance: first ? +first.distance.toFixed(2) : null, targetDistance: +camera.position.distanceTo(at).toFixed(2) };
      });
      return { found: !!object, visibleFlag: object ? shown(object) : false, rays, seen: rays.some(r => r.inFrame && r.mine), inFrame: rays.some(r => r.inFrame), distance: +physics.position.distanceTo(point).toFixed(2) };
    },
    get steering() { return { direction: direction.toArray(), intended: physics.intendedSpeed, pathIndex, target: autoPath[pathIndex]?.toArray(), onGround: physics.onGround, blocking: director?.blocking ?? false }; },
    get story() { return director ? { active: director.engine.active?.id, done: director.engine.progress.done, flags: director.engine.progress.flags, fired: director.engine.progress.fired, dialogue: director.ui.dialogueOpen, blocking: director.blocking } : undefined; },
    get npcs() { return npcs ? npcs.ids().map(id => ({ id, position: npcs!.get(id)?.position.toArray(), absent: npcs!.isAbsent(id), visible: npcs!.get(id)?.root.visible, animation:QA?npcs!.get(id)?.animationState:undefined, target: npcs!.targets.get(id)?.toArray() })) : []; },
    get talk() { return talk ? { busy: talk.talking, mode: input.mode, choices: [...host.querySelectorAll('.q-choices:not([hidden]) button')].map(b => b.textContent), line: host.querySelector('.q-dialog:not([hidden]) .text')?.textContent ?? null, name: host.querySelector('.q-dialog:not([hidden]) .name')?.textContent ?? null } : undefined; },
    get campus() { return campus.progress; },
    get encounterClock() { return encounters?.diagnostics; },
    get encounter() { const a = encounters?.active; return a ? { id:a.definition.id,phase:a.phase,remaining:a.remaining,target:encounterTarget().toArray(),hits:encounterHits } : undefined; },
    qaEncounter: (id:string,failScene=false) => { if(!QA)return false;failEncounterScene=failScene;return encounters?.offer(id); },
    get journal() { return quests?.progress; },
    get interaction() { const c=selectedCandidate();return {selected:c?.id,label:c?.label,candidates:interactionCandidates().map(x=>({id:x.id,label:x.label,distance:x.distance}))}; },
    get questList() { return quests?.list(); },
    get guideBeacon() { return director?.beaconState; },
    get guide() { return guideOverride && { target: guideOverride.target, point: guideOverride.point?.toArray() }; },
    get focus() { const e = host.querySelector('.q-objective'); return { line: guideOverride ? 'side' : 'main', quest: quests?.progress.tracked, shown: !!e && !(e as HTMLElement).hidden, small: e?.querySelector('small')?.textContent, text: e?.querySelector('strong')?.textContent, distance: e?.querySelector('.q-dist')?.textContent, other: e?.querySelector('.q-other')?.textContent, hint: e?.querySelector('em')?.textContent, goal: (guideOverride?.point ?? director?.goal())?.toArray() }; },
    /** QA only: hide scene groups by name prefix to measure their draw cost. */
    qaHide: (prefix: string, hidden = true) => { if (!QA) return 0; let n = 0; scene.traverse(o => { if (o.name.startsWith(prefix)) { o.visible = !hidden; n++; } }); return n; },
    get photo() { return { active: photo.active, yaw: photo.yaw, pitch: photo.pitch, goal: host.querySelector('.photo-goal:not([hidden])')?.textContent ?? null, sun: sky.sunDir.toArray() }; },
    get eatery() { return {rooms:eaterySpecs.length,active:eateries?.active?.id,space:eateries?.space,shown:scene.children.filter(o=>o.name.startsWith('Eatery ')).length}; },
    get festival() { return festival?.qa(); },
    get qaRows() { return QA ? shownInteractions.map(c => c.label) : []; },
    qaFestival: (op: import('../festival/state').FestivalOp) => { if (QA) festival?.request(op); },
    get nightMarket() { return nightMarket?{...nightMarket.stats(),stalls:nightMarket.sites.flatMap(s=>s.stalls.map(c=>({site:s.id,id:c.id,name:c.name,x:c.x,z:c.z,yaw:c.yaw,stand:c.stand}))),banner:nightMarket.sites.find(s=>s.banner)?.banner}:undefined; },
    get macaques() { return macaques?{...macaques.stats(),members:macaques.members(),troopSites:macaques.troops.map(t=>({id:t.id,name:t.name,watch:t.watch,centre:t.centre}))}:undefined; },
    get backhill() { return backhill?{signs:backhill.signs.map(s=>({id:s.id,title:s.title,position:s.position,face:s.face,sources:s.sources.length})),obstacles:backhill.obstacles.length}:undefined; },
    get amenities() { return {counts:amenities?.counts(),groups:Object.fromEntries((amenities?.groupIds()??[]).map(id=>[id,amenities!.points(id).length])),freeSitting:!!amenities?.freeSitting,life:amenities?.log.snapshot()}; },
    get campusEvents() { return {seated:eventPose.sitting,rhythm:rhythm?.round.sample(),activity:campusEvents?.activity,progress:campusEvents?.snapshot(),commandsPending:eventQueue.busy}; },
    get game() { return { quiz: quiz?.open ?? false, chase: chase.active, timer: host.querySelector('.q-timer:not([hidden])')?.textContent ?? null, monkey: npcs?.get('m3-thief')?.position.toArray() }; },
    get sound() { return { enabled: sound.enabled, state: sound.state, music: sound.musicPlaying }; },
    get destinations() { return world.destinations; },
    get doors() { return world.doors.map(d => ({ id: d.id, label: d.label, position: d.position.toArray(), open: d.open })); },
    goTo: (code: string) => { const d = world.destinations.find(d => d.label === code); if (d) goTo(d); },
    get route() { return autoPath.map(p => p.toArray()); },
    get chapterCard() { return !!host.querySelector('.q-chapter'); },
    get navReady() { return !sceneLoading && !!navigation && routesValidated; },
    get worldReady() { return !sceneLoading && routesValidated; },
    get shaderWarmup() { return {status:featureStatus.warmup,ms:shaderWarmupMs,loading:sceneLoading,...shaderWarmupStages,postMs:shaderWarmupPostMs,
      characterPrepareMs:characterWarmupPrepareMs,characterModels:characterWarmup?.modelIds??[],characterVariants:characterWarmup?.variants.length??0,characterMissing:characterWarmup?.failedModels??[],characterSamplesAttached:!!characterWarmup?.group.parent}; },
    get featureStatus() { return {...featureStatus}; },
    get landmarkUi() { return QA ? campusUi?.landmarkDiagnostics : undefined; },
    get tunnelProfile() { if (!QA || !uiPlacements?.tunnel || !terrainRef) return undefined; const p=fullTunnelProfile(uiPlacements.tunnel,(x,z)=>terrainRef!.heightAt(x,z)); return {length:p.length,sections:p.sections.map(s=>({position:s.position.toArray(),tangent:s.tangent.toArray(),right:s.right.toArray(),distance:s.distance}))}; },
    get tunnel() { if (!QA || !uiPlacements?.tunnel || !terrainRef) return undefined; const p=fullTunnelProfile(uiPlacements.tunnel,(x,z)=>terrainRef!.heightAt(x,z)); return {length:p.length,west:p.west.toArray(),east:p.east.toArray(),westYaw:p.westYaw,eastYaw:p.eastYaw}; },
    get readiness() { return {...featureStatus,worldReady:routesValidated,routesValidated,propsReady,legacyPropsReady,bikeStandReady,landmarksReady,vegetationReady:growable?.ready ?? false,rideReady:avatar.rideReady}; },
    get renderStats() { return { programs:renderer.info.programs?.length??0, calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures }; },
    /** Visible drawables grouped by their nearest named ancestor, for draw-call budgeting. */
    drawBreakdown() {
      const groups = new Map<string, { draws: number; tris: number }>();
      scene.traverseVisible(o => {
        if (!(o instanceof T.Mesh || o instanceof T.Line || o instanceof T.Points)) return;
        let key = '', p: T.Object3D | null = o;
        while (p && !key) { key = p.name; p = p.parent; }
        const g = groups.get(key || '(unnamed)') ?? { draws: 0, tris: 0 };
        const mats = Array.isArray(o.material) ? o.material.length : 1, idx = o.geometry.index?.count ?? o.geometry.attributes.position?.count ?? 0;
        g.draws += mats; g.tris += Math.round(idx / 3) * ((o as T.InstancedMesh).count ?? 1);
        groups.set(key || '(unnamed)', g);
      });
      return [...groups].sort((a, b) => b[1].draws - a[1].draws).slice(0, 40);
    },
  };
  // Keep the loading cover until all existing concurrent scene jobs (including nested props) settle.
  await waitForSceneAssets(startupJobs);
  if(!alive)return;
  const warmupAt=performance.now();
  try {
    lod.update(physics.position,{overview,buildingId:inspectedBuilding,floorId:floorSelect.value});
    scene.add(warmupSamples());
    if(characterWarmup)scene.add(characterWarmup.group);
    shaderWarmupStages=await warmupWalkScene(renderer,scene,camera,!!post,!!post&&!quality.locked);
    characterWarmup?.removeFromScene();
    if(!alive)return;
    if(post){
      // Warm the small post-processing shader set as well, behind the loading cover.
      post.setSize(1,1);const postAt=performance.now();
      try {post.render(scene,camera);} finally {shaderWarmupPostMs=performance.now()-postAt;post.setSize(innerWidth*renderer.getPixelRatio(),innerHeight*renderer.getPixelRatio());}
    }
    featureStatus.warmup=characterWarmup?.failedModels.length?'degraded':'ready';
    if(characterWarmup?.failedModels.length)console.warn('character shader warmup: unavailable models',characterWarmup.failedModels);
  } catch(error) {featureStatus.warmup='degraded';console.warn('shader warmup',error);}
  finally {characterWarmup?.removeFromScene();shaderWarmupMs=performance.now()-warmupAt;}
  if(!alive)return;
  sceneLoading=false;stopLoadingTips();get('.walk-loading').hidden=true;input.release();input.mode='walk';
  lastTime=performance.now();
  frameId = requestAnimationFrame(animate);
  // Arrivals from the campus map.
  if (opts.target) {
    const d = world.destinations.find(d => d.id === `${opts.target}-1F-entrance`);
    chooseMode(false);
    // One waiter until navigation / routes are ready; runs once at entry, never per frame.
    // Building arrivals go through goTo, which waits for the navmesh itself; cross-tunnel places wait in walkOutdoor.
    const wait = () => { if (!alive) return; if (routesValidated && (d || routes)) { if (d) goTo(d); else walkOutdoor(opts.target!); } else window.setTimeout(wait, 300); };
    wait();
  } else if (opts.overview) chooseMode(true);
  else if (opts.story) chooseMode(false);
  if (opts.party && opts.party.fragment !== '#mp') {
    openPartyConfirmation?.();
  }
}
