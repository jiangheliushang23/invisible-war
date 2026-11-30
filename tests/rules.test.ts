import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyFog, applySwap, deploymentIncome, emptyBoard, ownershipOf, rankPlayers,
  resolveBattle, resolveRound,
} from '../src/rules/engine.js';
import { ROLE_MAP } from '../src/shared/roles.js';
import {
  emptyAllocation, TROOP_SCALE, type Board, type Deployment, type RegionId, type RoleId,
} from '../src/shared/protocol.js';
import type { PlayerState } from '../src/shared/internal.js';

const units = (soldiers: number): number => soldiers * TROOP_SCALE;
const force = (playerId: string, soldiers: number, skill?: 'backwater' | 'chaos') => ({
  playerId, troops: units(soldiers), ...(skill ? { [skill]: true } : {}),
});
const winner = (owner: string | null, soldiers: number) => ({ owner, troops: units(soldiers) });

function player(id: string, role: RoleId, extra: Partial<PlayerState> = {}): PlayerState {
  return {
    id, role, name: id, tokenHash: '', ready: true, poison: [], seerUses: 3, thiefUses: 2,
    tacticToken: 'attack', income: ROLE_MAP[role].income, peekHistory: [], ...extra,
  };
}

function deploy(allocation: Partial<Record<RegionId, number>> = {}, extra: Partial<Deployment> = {}): Deployment {
  return { allocation: { ...emptyAllocation(), ...allocation }, ...extra };
}

function boardWith(entries: Partial<Record<RegionId, [string, number]>>): Board {
  const board = emptyBoard();
  for (const [region, [owner, soldiers]] of Object.entries(entries)) {
    board[region as RegionId] = winner(owner, soldiers);
  }
  return board;
}

test('direct duels apply Backwater, including fractional survivors and ties', () => {
  const cases = [
    { forces: [force('h', 2, 'backwater'), force('b', 5)], result: winner('b', 1) },
    { forces: [force('h', 5, 'backwater'), force('b', 3, 'backwater')], result: winner('h', 2) },
    { forces: [force('h', 4, 'backwater'), force('b', 7)], result: winner('h', 0.5) },
    { forces: [force('h', 10, 'backwater'), force('b', 12)], result: winner('h', 4) },
    { forces: [force('h', 2, 'backwater'), force('b', 4)], result: winner(null, 0) },
    { forces: [force('h', 2, 'backwater'), force('b', 2, 'backwater')], result: winner(null, 0) },
    { forces: [force('a', 5), force('b', 5)], result: winner(null, 0) },
    { forces: [force('a', 5), force('b', 3)], result: winner('a', 2) },
    { forces: [force('a', 0), force('b', 3)], result: winner('b', 3) },
    { forces: [force('a', 0)], result: winner(null, 0) },
  ];
  for (const { forces, result } of cases) assert.deepEqual(resolveBattle(forces), result);
});

test('mixed battle subtracts equally and never enables Backwater in its indirect duel', () => {
  const cases = [
    { forces: [force('h', 10, 'backwater'), force('b', 12), force('c', 1)], result: winner('b', 2) },
    { forces: [force('a', 2), force('b', 2), force('c', 5)], result: winner('c', 3) },
    { forces: [force('a', 2), force('b', 2), force('c', 2)], result: winner(null, 0) },
    { forces: [force('a', 10), force('b', 6), force('c', 6)], result: winner('a', 4) },
    { forces: [force('a', 10), force('b', 6), force('c', 0)], result: winner('a', 4) },
  ];
  for (const { forces, result } of cases) assert.deepEqual(resolveBattle(forces), result);
});

test('one, two, and three Chaos participants each follow the specified mixed battle rule', () => {
  assert.deepEqual(resolveBattle([
    force('cao', 3, 'chaos'), force('hanxin', 3, 'backwater'), force('normal', 5),
  ]), winner('cao', 1));
  assert.deepEqual(resolveBattle([
    force('first', 1, 'chaos'), force('second', 2, 'chaos'), force('normal', 100),
  ]), winner('second', 1));
  assert.deepEqual(resolveBattle([
    force('first', 3, 'chaos'), force('second', 5, 'chaos'), force('third', 8, 'chaos'),
  ]), winner('third', 3));
  assert.deepEqual(resolveBattle([
    force('first', 2, 'chaos'), force('second', 2, 'chaos'), force('normal', 100),
  ]), winner(null, 0));
  assert.deepEqual(resolveBattle([
    force('first', 3, 'chaos'), force('second', 5, 'chaos'),
  ]), winner('second', 2));
});

test('the original five-region example has the same unique result', () => {
  const players = [player('甲', 'gangster'), player('乙', 'gangster'), player('丙', 'gangster')];
  const result = resolveRound(emptyBoard(), players, {
    甲: deploy({ A: 3, B: 7 }),
    乙: deploy({ B: 2, C: 5, D: 3 }),
    丙: deploy({ B: 3, C: 4, D: 3 }),
  });
  assert.deepEqual(result, boardWith({ A: ['甲', 3], B: ['甲', 4], C: ['乙', 1] }));
});

test('poison stacks independently, damages its caster, and persists without occupation', () => {
  const players = [
    player('p', 'poison', { poison: ['A', 'B'] }),
    player('q', 'poison', { poison: ['A', 'B'] }),
    player('n', 'gangster'),
  ];
  for (const [owner, expected] of [['p', 6], ['q', 6], ['n', 4]] as const) {
    const board = boardWith({ A: [owner, 10] });
    assert.deepEqual(resolveRound(board, players, {}).A, winner(owner, expected));
  }
  const threePoison = [...players.slice(0, 2), player('r', 'poison', { poison: ['A', 'B'] })];
  for (const owner of ['p', 'q', 'r']) {
    assert.deepEqual(resolveRound(boardWith({ A: [owner, 10] }), threePoison, {}).A, winner(owner, 3));
  }
});

test('poison consumes new troops first, then old garrison, with a floor of zero', () => {
  const players = [player('p', 'poison', { poison: ['A', 'B'] }), player('n', 'gangster')];
  assert.deepEqual(resolveRound(boardWith({ A: ['n', 5] }), players, { n: deploy({ A: 2 }) }).A,
    winner('n', 4));
  assert.deepEqual(resolveRound(boardWith({ A: ['n', 0.5] }), players, { n: deploy({ A: 1 }) }).A,
    winner(null, 0));
  assert.deepEqual(resolveRound(emptyBoard(), players, { n: deploy({ A: 2 }) }).A, winner(null, 0));
});

test('investor grows only surviving new troops in previously owned regions, rounding each region', () => {
  const players = [player('i', 'investor'), player('p', 'poison', { poison: ['A', 'B'] })];
  const result = resolveRound(boardWith({ A: ['i', 5] }), players, {
    i: deploy({ A: 5, C: 5 }),
  });
  assert.deepEqual(result.A, winner('i', 8));
  assert.deepEqual(result.C, winner('i', 5));

  const fourRegions = boardWith({ A: ['i', 1], B: ['i', 1], C: ['i', 1], D: ['i', 1] });
  const grown = resolveRound(fourRegions, [player('i', 'investor')], {
    i: deploy({ A: 1, B: 1, C: 1, D: 7 }),
  });
  assert.deepEqual(grown, boardWith({ A: ['i', 3], B: ['i', 3], C: ['i', 3], D: ['i', 11] }));
  assert.deepEqual(resolveRound(fourRegions, [player('i', 'investor')], {}), fourRegions);
});

test('defend adds six permanent troops only to actual start-of-round holdings before poison', () => {
  const players = [player('t', 'tactician', { tacticToken: 'attack' }), player('n', 'gangster')];
  const result = resolveRound(boardWith({ A: ['t', 1], B: ['t', 2] }), players, {
    t: deploy({}, { stance: 'defend' }), n: deploy({ A: 3, C: 4 }),
  });
  assert.deepEqual(result, boardWith({ A: ['t', 4], B: ['t', 8], C: ['n', 4] }));
  const poisoned = resolveRound(boardWith({ A: ['t', 0.5] }), [
    players[0]!, player('p', 'poison', { poison: ['A', 'B'] }),
  ], { t: deploy({}, { stance: 'defend' }) });
  assert.deepEqual(poisoned.A, winner('t', 3.5));
});

test('tactician attack copies each skill even after the server has changed its token', () => {
  const players = [player('t', 'tactician', { tacticToken: 'defend' }), player('n', 'gangster')];
  assert.deepEqual(resolveRound(emptyBoard(), players, {
    t: deploy({ A: 10 }, { stance: 'attack', copy: 'backwater' }), n: deploy({ A: 12 }),
  }).A, winner('t', 4));
  const mixed = [...players, player('c', 'cao')];
  assert.deepEqual(resolveRound(emptyBoard(), mixed, {
    t: deploy({ A: 1 }, { stance: 'attack', copy: 'chaos' }),
    n: deploy({ A: 100 }), c: deploy({ A: 2 }),
  }).A, winner('c', 1));
  assert.deepEqual(resolveRound(emptyBoard(), players, {
    t: deploy({ A: 10 }, { stance: 'normal', copy: 'backwater' }), n: deploy({ A: 12 }),
  }).A, winner('n', 2));
});

test('poison can remove the third participant and make the resulting battle a direct duel', () => {
  const players = [player('h', 'hanxin'), player('n', 'gangster'), player('p', 'poison', { poison: ['A', 'B'] })];
  assert.deepEqual(resolveRound(emptyBoard(), players, {
    h: deploy({ A: 7 }), n: deploy({ A: 10 }), p: deploy({ A: 1 }),
  }).A, winner('h', 0.5));
});

test('swapping numbers with empty land immediately clears the incoming troops and ownership', () => {
  assert.deepEqual(applySwap(boardWith({ A: ['a', 100] }), ['A', 'B']), emptyBoard());
  const result = applySwap(boardWith({ A: ['a', 10], B: ['b', 2] }), ['A', 'B']);
  assert.deepEqual(result, boardWith({ A: ['a', 2], B: ['b', 10] }));
});

test('overlapping swaps run sequentially and cannot restore troops already cleared', () => {
  const board = boardWith({ A: ['a', 10], B: ['b', 2] });
  assert.deepEqual(applySwap(applySwap(board, ['A', 'B']), ['B', 'C']), boardWith({ A: ['a', 2] }));
  assert.deepEqual(applySwap(applySwap(board, ['B', 'C']), ['A', 'B']), emptyBoard());
});

test('fog applies ordered sparse edits including empty ownership and can replay after a swap', () => {
  const board = boardWith({ A: ['a', 10], B: ['b', 2] });
  const actual = ownershipOf(board);
  const edits = [{ A: 'b', C: 'a' }, { A: null, B: 'a' }];
  assert.deepEqual(applyFog(actual, edits), { A: null, B: 'a', C: 'a', D: null, E: null });
  const swapped = applySwap(board, ['A', 'C']);
  assert.deepEqual(applyFog(ownershipOf(swapped), edits), { A: null, B: 'a', C: 'a', D: null, E: null });
  assert.deepEqual(actual, { A: 'a', B: 'b', C: null, D: null, E: null });
});

test('ranking uses region count, then exact garrison, and stable competition ranks', () => {
  const board = boardWith({ A: ['a', 1], B: ['a', 1], C: ['b', 100], D: ['c', 100] });
  assert.deepEqual(rankPlayers(board, ['c', 'b', 'a']), [
    { playerId: 'a', rank: 1, regions: 2, troops: units(2) },
    { playerId: 'c', rank: 2, regions: 1, troops: units(100) },
    { playerId: 'b', rank: 2, regions: 1, troops: units(100) },
  ]);
  assert.deepEqual(rankPlayers(boardWith({ A: ['a', 0.5], B: ['b', 0.5] }), ['a', 'b', 'c']).map(p => p.rank), [1, 1, 3]);
  const end = applySwap(boardWith({ A: ['a', 100], B: ['b', 1] }), ['A', 'C']);
  assert.equal(rankPlayers(end, ['a', 'b', 'c'])[0]?.playerId, 'b');
});

test('1024-unit representation preserves ten consecutive halvings exactly', () => {
  let troops = TROOP_SCALE;
  for (let round = 1; round <= 10; round += 1) {
    const result = resolveBattle([{ playerId: 'h', troops, backwater: true }, { playerId: 'n', troops }]);
    assert.equal(result.owner, 'h');
    troops = result.troops;
    assert.ok(Number.isInteger(troops));
    assert.equal(troops, TROOP_SCALE / 2 ** round);
  }
  assert.equal(troops, 1);
});

test('deployment income includes gambler carryover and tactician stances', () => {
  assert.equal(deploymentIncome(player('g', 'gambler', { income: 17 }), deploy()), 17);
  assert.equal(deploymentIncome(player('t', 'tactician'), deploy()), 9);
  assert.equal(deploymentIncome(player('t', 'tactician'), deploy({}, { stance: 'attack' })), 15);
  assert.equal(deploymentIncome(player('t', 'tactician'), deploy({}, { stance: 'defend' })), 0);
});

test('engine functions do not mutate caller-owned boards, players, deployments, edits, or forces', () => {
  const board = boardWith({ A: ['i', 5], B: ['p', 2] });
  const players = [player('i', 'investor'), player('p', 'poison', { poison: ['A', 'B'] })];
  const deployments = { i: deploy({ A: 5, B: 5 }), p: deploy({ A: 3, C: 7 }) };
  const actual = ownershipOf(board);
  const edits = [{ A: null, B: 'i' }];
  const forces = [force('a', 3, 'chaos'), force('b', 5), force('c', 3)];
  const before = structuredClone({ board, players, deployments, actual, edits, forces });
  resolveRound(board, players, deployments);
  applySwap(board, ['A', 'B']);
  applyFog(actual, edits);
  rankPlayers(board, ['p', 'i']);
  resolveBattle(forces);
  deploymentIncome(players[0]!, deployments.i);
  assert.deepEqual({ board, players, deployments, actual, edits, forces }, before);
  const newBoard = emptyBoard();
  newBoard.A.troops = 1;
  assert.equal(newBoard.B.troops, 0);
  assert.equal(emptyBoard().A.troops, 0);
});
