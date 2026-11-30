import assert from 'node:assert/strict';
import test from 'node:test';
import { applySwap, deploymentIncome, emptyBoard, rankPlayers, resolveBattle, resolveRound } from '../src/rules/engine.js';
import { ROLE_MAP } from '../src/shared/roles.js';
import {
  REGIONS, ROLE_IDS, TROOP_SCALE, emptyAllocation,
  type Board, type Deployment, type RegionId,
} from '../src/shared/protocol.js';
import type { PlayerState } from '../src/shared/internal.js';

const PLAYER_IDS = ['甲', '乙', '丙'];

function random(seed: number) {
  let state = seed >>> 0;
  return (limit: number): number => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return Math.floor((state >>> 0) / 0x1_0000_0000 * limit);
  };
}

function freezeDeep<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

function checkPosition(position: { owner: string | null; troops: number }, ids: string[], context: string): void {
  assert.ok(Number.isSafeInteger(position.troops), `${context}: soldier units must be exact integers`);
  assert.ok(position.troops >= 0, `${context}: soldier units cannot be negative`);
  assert.equal(position.owner === null, position.troops === 0, `${context}: occupation requires positive troops`);
  assert.ok(position.owner === null || ids.includes(position.owner), `${context}: owner must be a participant`);
}

function checkBoard(board: Board, context: string): void {
  for (const region of REGIONS) checkPosition(board[region], PLAYER_IDS, `${context}/${region}`);
}

function regionPair(draw: (limit: number) => number): [RegionId, RegionId] {
  const first = draw(REGIONS.length);
  const second = (first + 1 + draw(REGIONS.length - 1)) % REGIONS.length;
  return [REGIONS[first]!, REGIONS[second]!];
}

function checkRanking(board: Board, context: string): void {
  const snapshot = structuredClone(board);
  const ranking = rankPlayers(freezeDeep(board), freezeDeep(PLAYER_IDS));
  assert.deepEqual(board, snapshot, `${context}: ranking cannot alter the board`);
  assert.deepEqual(ranking.map(row => row.playerId).toSorted(), PLAYER_IDS.toSorted());

  const holdings = new Map(PLAYER_IDS.map(id => [id,
    REGIONS.filter(region => board[region].owner === id).map(region => board[region].troops),
  ]));
  for (const row of ranking) {
    const garrisons = holdings.get(row.playerId)!;
    assert.equal(row.regions, garrisons.length, `${context}: regions must match actual holdings`);
    assert.equal(row.troops, garrisons.reduce((sum, count) => sum + count, 0), `${context}: troops must match actual holdings`);
    const better = ranking.filter(other => other.regions > row.regions
      || (other.regions === row.regions && other.troops > row.troops));
    assert.equal(row.rank, better.length + 1, `${context}: competition rank must count strictly better players`);
  }
  assert.equal(ranking.reduce((sum, row) => sum + row.regions, 0), REGIONS.filter(region => board[region].owner !== null).length);
  assert.equal(ranking.reduce((sum, row) => sum + row.troops, 0), REGIONS.reduce((sum, region) => sum + board[region].troops, 0));
  for (let i = 1; i < ranking.length; i += 1) {
    assert.ok(ranking[i - 1]!.rank <= ranking[i]!.rank, `${context}: rank order must be ascending`);
    if (ranking[i - 1]!.rank === ranking[i]!.rank) {
      assert.ok(PLAYER_IDS.indexOf(ranking[i - 1]!.playerId) < PLAYER_IDS.indexOf(ranking[i]!.playerId), `${context}: ties retain player order`);
    }
  }
}

test('fixed-seed legal battles preserve occupation, precision, bounds, input and order independence', () => {
  const draw = random(0x1a11ce55);
  for (let sample = 0; sample < 2000; sample += 1) {
    const round = 1 + draw(10);
    // An old garrison before round r has undergone at most r−1 halvings.
    const granularity = TROOP_SCALE / 2 ** (round - 1);
    const count = draw(4);
    const forces = Array.from({ length: count }, (_, index) => {
      const skill = draw(3);
      return {
        playerId: PLAYER_IDS[index]!, troops: draw(201) * granularity,
        backwater: skill === 1, chaos: skill === 2,
      };
    });
    const snapshot = structuredClone(forces);
    const result = resolveBattle(freezeDeep(forces));
    const context = `battle sample ${sample}, round ${round}`;
    checkPosition(result, forces.map(force => force.playerId), context);
    assert.ok(result.troops <= Math.max(0, ...forces.map(force => force.troops)), `${context}: combat cannot create troops`);
    assert.equal(result.troops % (granularity / 2), 0, `${context}: combat introduces at most one halving`);
    assert.deepEqual(forces, snapshot, `${context}: combat cannot alter submitted forces`);

    const permuted = [...forces];
    for (let index = permuted.length - 1; index > 0; index -= 1) {
      const other = draw(index + 1);
      [permuted[index], permuted[other]] = [permuted[other]!, permuted[index]!];
    }
    assert.deepEqual(resolveBattle(permuted), result, `${context}: simultaneous combat ignores submission order`);
  }
});

test('fixed-seed legal ten-round games and sequential swaps preserve board and ranking invariants', () => {
  const draw = random(0x60adbeef);
  const observedRoles = new Set<string>();
  let swapCount = 0;
  for (let game = 0; game < 120; game += 1) {
    const repeatedRole = ROLE_IDS[game % ROLE_IDS.length]!;
    let players: PlayerState[] = PLAYER_IDS.map(id => {
      const role = game % 3 === 0 ? repeatedRole : ROLE_IDS[draw(ROLE_IDS.length)]!;
      observedRoles.add(role);
      return {
        id, role, name: id, tokenHash: '', ready: true,
        poison: role === 'poison' ? regionPair(draw) : [],
        seerUses: 3, thiefUses: 2, tacticToken: 'attack', income: ROLE_MAP[role].income,
        peekHistory: [],
      };
    });
    let board = emptyBoard();
    for (let round = 1; round <= 10; round += 1) {
      const deployments: Record<string, Deployment> = {};
      for (const player of players) {
        const deployment: Deployment = { allocation: emptyAllocation() };
        if (player.role === 'tactician') {
          deployment.stance = draw(3) === 0 ? 'normal' : player.tacticToken;
          if (deployment.stance === 'attack') deployment.copy = draw(2) === 0 ? 'backwater' : 'chaos';
        }
        for (let soldier = 0; soldier < deploymentIncome(player, deployment); soldier += 1) {
          deployment.allocation[REGIONS[draw(REGIONS.length)]!] += 1;
        }
        deployments[player.id] = deployment;
      }
      // As in the server, accepted stances exchange the token before round resolution.
      players = players.map(player => ({
        ...player,
        tacticToken: deployments[player.id]!.stance === 'attack' ? 'defend'
          : deployments[player.id]!.stance === 'defend' ? 'attack' : player.tacticToken,
      }));
      const inputs = { board, players, deployments };
      const snapshot = structuredClone(inputs);
      freezeDeep(inputs);
      board = resolveRound(board, players, deployments);
      const context = `game ${game}, round ${round}`;
      assert.deepEqual(inputs, snapshot, `${context}: resolution cannot alter any submitted input`);
      checkBoard(board, context);
      for (const region of REGIONS) {
        assert.equal(board[region].troops % (TROOP_SCALE / 2 ** round), 0, `${context}/${region}: no excess denominator growth`);
      }
      checkRanking(board, context);

      const offset = (round - 1) % players.length;
      for (let index = 0; index < players.length; index += 1) {
        const player = players[(index + offset) % players.length]!;
        if (player.role !== 'thief' || player.thiefUses === 0 || (round !== 10 && draw(3) !== 0)) continue;
        const pair = regionPair(draw);
        const pairSnapshot = [...pair];
        const swapInput = board;
        const beforeSwap = structuredClone(board);
        const totalBefore = REGIONS.reduce((sum, region) => sum + board[region].troops, 0);
        board = applySwap(freezeDeep(swapInput), freezeDeep(pair));
        swapCount += 1;
        assert.deepEqual(swapInput, beforeSwap, `${context}: swapping cannot alter its input board`);
        assert.deepEqual(pair, pairSnapshot, `${context}: swapping cannot alter its input selection`);
        checkBoard(board, `${context}, swap ${swapCount}`);
        assert.ok(REGIONS.reduce((sum, region) => sum + board[region].troops, 0) <= totalBefore, `${context}: swapping can only preserve or delete troops`);
        for (const region of REGIONS) {
          assert.ok(board[region].owner === null || board[region].owner === beforeSwap[region].owner, `${context}: swapping cannot transfer ownership`);
          if (!pair.includes(region)) assert.deepEqual(board[region], beforeSwap[region], `${context}: uninvolved regions remain intact`);
          if (beforeSwap[region].owner === null) assert.deepEqual(board[region], { owner: null, troops: 0 }, `${context}: empty land cannot receive troops`);
        }
        checkRanking(board, `${context}, swap ${swapCount}`);
        players = players.map(candidate => candidate.id === player.id ? { ...candidate, thiefUses: candidate.thiefUses - 1 } : candidate);
      }
      players = players.map(player => ({
        ...player,
        income: player.role === 'gambler' ? [5, 7, 9, 12, 14, 17][draw(6)]! : player.income,
      }));
    }
  }
  assert.equal(observedRoles.size, ROLE_IDS.length, 'the corpus must exercise every character');
  assert.ok(swapCount > 20, 'the corpus must exercise repeated and overlapping swaps');
});
