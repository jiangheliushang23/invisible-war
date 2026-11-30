import {
  REGIONS,
  TROOP_SCALE,
  type Board,
  type Deployment,
  type Ownership,
  type Ranking,
  type RegionId,
} from '../shared/protocol.js';
import type { PlayerState } from '../shared/internal.js';

interface Force {
  playerId: string;
  troops: number;
  backwater?: boolean;
  chaos?: boolean;
}

interface BattleResult {
  owner: string | null;
  troops: number;
}

export function emptyBoard(): Board {
  return {
    A: { owner: null, troops: 0 },
    B: { owner: null, troops: 0 },
    C: { owner: null, troops: 0 },
    D: { owner: null, troops: 0 },
    E: { owner: null, troops: 0 },
  };
}

export function ownershipOf(board: Board): Ownership {
  return Object.fromEntries(REGIONS.map(region => [region, board[region].owner])) as Ownership;
}

function ordinaryBattle(forces: Force[]): BattleResult {
  const sorted = forces.filter(force => force.troops > 0).toSorted((a, b) => b.troops - a.troops);
  const first = sorted[0];
  if (!first) return { owner: null, troops: 0 };
  const remaining = first.troops - (sorted[1]?.troops ?? 0);
  return remaining > 0
    ? { owner: first.playerId, troops: remaining }
    : { owner: null, troops: 0 };
}

/** Troops are scaled integer units. Backwater only applies to an initial two-party duel. */
export function resolveBattle(forces: Force[]): BattleResult {
  const present = forces.filter(force => force.troops > 0);
  if (present.length !== 2 && present.length !== 3) return ordinaryBattle(present);

  if (present.length === 2) {
    const backwater = present.filter(force => force.backwater);
    if (backwater.length !== 1) return ordinaryBattle(present);
    const enhanced = backwater[0]!;
    const ordinary = present.find(force => force !== enhanced)!;
    const difference = enhanced.troops * 2 - ordinary.troops;
    if (difference === 0) return { owner: null, troops: 0 };
    return difference > 0
      ? { owner: enhanced.playerId, troops: difference / 2 }
      : { owner: ordinary.playerId, troops: -difference };
  }

  const immune = present.filter(force => force.chaos);
  // When every participant is immune, the exception restores an ordinary mixed battle.
  if (immune.length === 0 || immune.length === 3) return ordinaryBattle(present);
  if (immune.length === 2) return ordinaryBattle(immune);

  const damage = Math.min(...present.filter(force => !force.chaos).map(force => force.troops));
  return ordinaryBattle(present.map(force => ({
    ...force,
    troops: force.chaos ? force.troops : force.troops - damage,
  })));
}

export function deploymentIncome(player: PlayerState, deployment: Deployment): number {
  if (player.role !== 'tactician') return player.income;
  if (deployment.stance === 'attack') return 15;
  if (deployment.stance === 'defend') return 0;
  return 9;
}

/** Apply defense, stacked poison, investor growth, then battle without changing the inputs. */
export function resolveRound(
  board: Board,
  players: PlayerState[],
  deployments: Record<string, Deployment>,
): Board {
  const result = emptyBoard();
  for (const region of REGIONS) {
    const forces = players.map(player => {
      const deployment = deployments[player.id];
      const ownedAtStart = board[region].owner === player.id;
      let oldTroops = ownedAtStart ? board[region].troops : 0;
      let newTroops = (deployment?.allocation[region] ?? 0) * TROOP_SCALE;

      if (player.role === 'tactician' && deployment?.stance === 'defend' && ownedAtStart) {
        oldTroops += 6 * TROOP_SCALE;
      }

      const poisonDamage = players.reduce((damage, source) => {
        if (source.role !== 'poison' || !source.poison.includes(region)) return damage;
        return damage + (source.id === player.id ? 1 : 3) * TROOP_SCALE;
      }, 0);
      const poisonToOld = Math.max(0, poisonDamage - newTroops);
      newTroops = Math.max(0, newTroops - poisonDamage);
      oldTroops = Math.max(0, oldTroops - poisonToOld);

      if (player.role === 'investor' && ownedAtStart) {
        newTroops = Math.ceil(newTroops * 13 / (TROOP_SCALE * 10)) * TROOP_SCALE;
      }

      const copying = player.role === 'tactician' && deployment?.stance === 'attack';
      return {
        playerId: player.id,
        troops: oldTroops + newTroops,
        backwater: player.role === 'hanxin' || (copying && deployment.copy === 'backwater'),
        chaos: player.role === 'cao' || (copying && deployment.copy === 'chaos'),
      };
    });
    result[region] = resolveBattle(forces);
  }
  return result;
}

/** Exchange numbers only. Normalize empty/zero regions immediately after each exchange. */
export function applySwap(board: Board, regions: [RegionId, RegionId]): Board {
  const result = Object.fromEntries(REGIONS.map(region => [region, { ...board[region] }])) as Board;
  const [first, second] = regions;
  for (const [destination, source] of [[first, second], [second, first]] as const) {
    const owner = board[destination].owner;
    const troops = owner === null ? 0 : board[source].troops;
    result[destination] = { owner: troops > 0 ? owner : null, troops };
  }
  return result;
}

export function applyFog(actual: Ownership, edits: Partial<Ownership>[]): Ownership {
  const result = { ...actual };
  for (const edit of edits) {
    for (const region of REGIONS) {
      if (Object.hasOwn(edit, region) && edit[region] !== undefined) result[region] = edit[region];
    }
  }
  return result;
}

export function rankPlayers(board: Board, playerIds: string[]): Ranking[] {
  const result = playerIds.map(playerId => {
    const owned = REGIONS.filter(region => board[region].owner === playerId);
    return {
      playerId,
      rank: 0,
      regions: owned.length,
      troops: owned.reduce((sum, region) => sum + board[region].troops, 0),
    };
  }).toSorted((a, b) => b.regions - a.regions || b.troops - a.troops);
  for (const [index, player] of result.entries()) {
    const previous = result[index - 1];
    player.rank = previous && player.regions === previous.regions && player.troops === previous.troops
      ? previous.rank
      : index + 1;
  }
  return result;
}
