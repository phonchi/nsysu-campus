import type { RoomV12Fields, RestroomFields, DestinationV12Fields, LiftGeometryV12, LiftStopV12 } from './world/v12-types';
export type * from './world/v12-types';
export type Point2=[number,number];
export type Basis='map-derived'|'schematic';
export interface WalkPortal {id:string;position:Point2;width:number;roomIds:string[];nodeIds?:string[];clearancePositions?:Record<string,Point2>;basis:Basis;perRoomPosition?:Record<string,Point2>;cutDepth?:number;tangent?:Point2;}
export interface FloorAccess {walkOutline?:Point2[];portals:WalkPortal[];primaryPortalByRoom:Record<string,string>;entry:Point2;entryPortalId?:string;entryRoomId?:string;entryNodeId?:string;entryClearancePosition?:Point2;report?:unknown;}
export interface WalkRoom extends RoomV12Fields, Partial<Omit<RestroomFields, 'kind'>> {id:string;code?:string;name?:string;displayName?:string;nameSource?:string;kind:string;polygon:Point2[];door:{position:Point2;width:number;basis:Basis};basis:Basis;}
export interface WalkFloor {roofPatches?:Point2[][];enclosedWalls?:boolean;id:string;level:number;storeyIndex?:number;access?:FloorAccess;label:string;sourceId:string;page:number;crop:unknown;imageUrl?:string;imageWidth?:number;imageHeight?:number;bounds:[number,number,number,number];outline:Point2[];holes?:Point2[][];rooms:WalkRoom[];verticalServices?:{id?:string;kind:string;polygon:Point2[]}[];stairs:{id:string;position:Point2;basis:Basis}[];note?:string;transform?:unknown;reviewStatus?:string;detectionCoverage?:unknown;}
export interface WalkBuilding {id:string;name:string;floors:WalkFloor[];serviceStair?:{position:Point2;footprint?:Point2[];[key:string]:unknown};note?:string;}
export interface BuildingFrame {id:string;origin:Point2;rotation:number;scale:number;}
export interface SceneWaypoint {position:[number,number,number];buildingId?:string;floorId?:string;roomId?:string;basis:Basis;}
export interface SceneRoute {status:'ready'|'unavailable'|'loading';waypoints:SceneWaypoint[];basis:Basis;destination:string;note:string;}
export interface WalkDestination extends Partial<DestinationV12Fields> {id:string;label:string;displayName?:string;buildingId:string;floorId:string;roomId?:string;doorId?:string;position:[number,number,number];level:number;}
export interface StructurePlacement {rotation:number;scale:number;x:number;z:number;basis:Basis;}
export interface StairCoreLevel {floorId:string;level:number;storey:number;basis:Basis;}
export interface StairCore {id:string;center:Point2;angle:number;length:number;width:number;apron:number;levels:StairCoreLevel[];basis:Basis;evidence?:string;}
export interface LiftSpec extends Partial<Omit<LiftGeometryV12, 'id'|'center'|'angle'|'size'|'stops'|'basis'>> {id:string;center:Point2;angle:number;size:number;stops:({floorId:string;level:number;storey:number}&Partial<LiftStopV12>)[];basis:Basis;}
export interface JoinConnector {id:string;buildings:[string,string];floors:[string,string];storey:number;a:Point2;b:Point2;width:number;openings:Record<string,{p:Point2;width:number}[]>;rails:Point2[][];basis:Basis;}
export interface ContextBuilding {
 id:string;name:string|null;polygon:Point2[];storeys:number;tone?:string;heightM?:number;stationExit?:number;
 district?:'hamasen';holes?:Point2[][];roofTone?:string;roofShape?:'flat'|'gable'|'hip'|'shed';signText?:string;
 facade?:'shophouse'|'residential'|'commercial'|'civic'|'warehouse'|'temple'|'station'|'platform';
 facadeStyle?:'colonnade-bank'|'terrazzo-vertical'|'timber-clapboard'|'temple-wing';
 frontage?:{edge:number;arcadeDepth?:number;cornerEdge?:number;cornerArcadeDepth?:number;extraArcadeEdges?:{edge:number;depth:number}[];arcadeStyle?:'flat'|'arched';arcadeColumn?:'square'|'round';arcadeFinish?:'terrazzo'|'tile';commercial?:boolean};
 synthetic?:true;street?:string;sharedWalls?:Record<string,number>;visualOnly?:true;
 schematic?:true;storeysBasis?:'registry'|'osm'|'photo'|'shadow'|'neighbour'|'street-profile'|'schematic';
 shopfronts?:ContextShopfront[];
}
export interface ContextShopfront {id:string;name:string;category:string;edge:number;along:number;width:number;approach:Point2;}
export interface ContextRoad {
 id:string;kind:string;name?:string|null;width:number;tunnel?:boolean;bridge?:boolean;points:Point2[];sidewalk?:string;district?:'hamasen';visualOnly?:true;
 corridorId?:string;sourceRoadId?:string;sourceRange?:[number,number];kerbM?:{left:number;right:number};sidewalkM?:{left:number;right:number};
 widthProfile?:{normal:Point2;kerbM:{left:number;right:number};sidewalkM:{left:number;right:number}}[];
 marking?:'none'|'edge'|'centre';parkingLane?:{left:'none'|'scooter'|'car'|'mixed';right:'none'|'scooter'|'car'|'mixed'};
 use?:'commercial'|'mixed'|'residential';specialMarkings?:string[];
}
export interface HamasenContext {
 polygon:Point2[];
 rails?:{id:string;kind:string;points:Point2[];trackbed?:'grass'|'paved'|'ballast'}[];
 ground?:({kind:'paving'|'yard'|'grass'|'plaza'|'vacant';polygon:Point2[]}
   | {kind:'parking';polygon:Point2[];stalls?:boolean;rowAxis?:Point2;canopy?:'solar'})[];
 ferryVisualGround?:Point2[];
 ferryHarbor?:Point2[];
 ferryLand?:Point2[];
 trees?:Point2[];
 streetLights?:Point2[];
}
export interface CampusStructure {
 version:number;placements:Record<string,StructurePlacement>;stairCores:Record<string,StairCore[]>;lifts:Record<string,LiftSpec[]>;
 roomOverrides:Record<string,Record<string,Point2[]|null>>;connectors:JoinConnector[];railGaps?:Record<string,{p:Point2;width:number}[]>;
 /** Floor id -> indexes into that floor's `holes`: source voids of a lowest basement that are filled as floor but walled off on all sides, so no room appears that the plan does not have. */
 enclosedVoids?:Record<string,number[]>;
 context:{landmarks:ContextBuilding[];background:ContextBuilding[];roads:ContextRoad[];water:{id:string;kind:string;points:Point2[]}[];sport:{id:string;kind:string;sport?:string;polygon:Point2[]}[];hamasen?:HamasenContext};
}
