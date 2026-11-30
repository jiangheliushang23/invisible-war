import type {Board, Command, Deployment, Ownership, PeekReading, Phase, PlayerId, RegionId, RoleId, RoundSummary} from './protocol.js';
export interface PlayerState {id:PlayerId;name:string;tokenHash:string;role:RoleId|null;ready:boolean;poison:RegionId[];seerUses:number;thiefUses:number;tacticToken:'attack'|'defend';income:number;peekHistory:PeekReading[]}
export interface RoundData {
 deployments:Record<PlayerId,Deployment>;
 guesses:Record<PlayerId,{use:boolean;predictions?:Ownership}>;
 fog:Record<PlayerId,Partial<Ownership>>;
 swaps:Record<PlayerId,{use:boolean;regions?:[RegionId,RegionId]}>;
 peeks:Record<PlayerId,boolean>;
}
export interface RoomState {
 code:string;hostId:PlayerId;gameId:string;version:number;createdAt:number;updatedAt:number;
 players:PlayerState[];round:number;phase:Phase;order:PlayerId[];board:Board;announcement:Ownership;
 roundData:RoundData;history:RoundSummary[];gamblerHits:Record<PlayerId,number>;
 submissions:Record<PlayerId,Command>;
 processed:Record<string,{fingerprint:string;version:number}>;
}
