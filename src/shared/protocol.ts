export const REGIONS = ['A', 'B', 'C', 'D', 'E'] as const;
export type RegionId = typeof REGIONS[number];
export type PlayerId = string;
export const ROLE_IDS = ['gangster','hanxin','cao','seer','poison','investor','zhuge','gambler','thief','tactician'] as const;
export type RoleId = typeof ROLE_IDS[number];
export type Phase = 'lobby' | 'poison' | 'deployment' | 'gamble' | 'fog' | 'thief' | 'seer' | 'finished' | 'aborted';
export type Ownership = Record<RegionId, PlayerId | null>;
export type Allocation = Record<RegionId, number>;
export type Board = Record<RegionId, {owner: PlayerId | null; troops: number}>;
export type Stance = 'normal' | 'attack' | 'defend';
export type CopySkill = 'backwater' | 'chaos';
/** Troop counts on the wire use integer units: 1024 units = one soldier. */
export const TROOP_SCALE = 1024;
export interface Deployment { allocation: Allocation; stance?: Stance; copy?: CopySkill }
export type Command =
 | {type:'selectRole'; roleId:RoleId}
 | {type:'ready'; ready:boolean}
 | {type:'start'} | {type:'rematch'} | {type:'abort'} | {type:'leave'}
 | {type:'poison'; regions:RegionId[]}
 | ({type:'deploy'} & Deployment)
 | {type:'guess'; use:boolean; predictions?:Ownership}
 | {type:'fog'; edits:Partial<Ownership>}
 | {type:'swap'; use:boolean; regions?:[RegionId,RegionId]}
 | {type:'peek'; use:boolean};
export interface ActionEnvelope { actionId:string; gameId:string; round:number; phase:Phase; command:Command }
export interface Session {code:string; playerId:PlayerId; token:string}
export interface PeekReading {round:number; counts:Allocation}
export interface RoundSummary {round:number; announcement:Ownership; gamblerHits:Record<PlayerId,number>}
export interface Ranking {playerId:PlayerId; rank:number; regions:number; troops:number}
export interface RoomView {
 code:string; hostId:PlayerId; gameId:string; version:number; round:number; phase:Phase; order:PlayerId[];
 players:{id:PlayerId; name:string; role:RoleId|null; ready:boolean; online:boolean; submitted:boolean}[];
 announcement:Ownership; history:RoundSummary[]; gamblerHits:Record<PlayerId,number>;
 me:{id:PlayerId; baseIncome:number; tacticToken:'attack'|'defend'; seerUses:number; thiefUses:number;
   poisonRegions:RegionId[]; submission:Command|null; peekHistory:PeekReading[]; fogTruth?:Ownership};
 final?:{board:Board; ranking:Ranking[]};
}
export type Reply<T = undefined> = {ok:true; data:T} | {ok:false; error:{code:string;message:string}};
export interface EnterResult {session:Session; view:RoomView}
export interface ServerToClientEvents {'room:state':(view:RoomView)=>void; 'room:removed':()=>void}
export interface ClientToServerEvents {
 'room:create':(input:{nickname:string;requestToken?:string},ack:(reply:Reply<EnterResult>)=>void)=>void;
 'room:join':(input:{nickname:string;code:string;requestToken?:string},ack:(reply:Reply<EnterResult>)=>void)=>void;
 'room:resume':(input:Session,ack:(reply:Reply<RoomView>)=>void)=>void;
 'room:action':(input:ActionEnvelope,ack:(reply:Reply<RoomView|null>)=>void)=>void;
}
export function emptyAllocation():Allocation {return {A:0,B:0,C:0,D:0,E:0};}
export function emptyOwnership():Ownership {return {A:null,B:null,C:null,D:null,E:null};}
export function formatTroops(units:number):string {return String(units/TROOP_SCALE);}
