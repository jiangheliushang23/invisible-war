import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { io, type Socket } from 'socket.io-client';
import { createGameServer } from '../src/server/app.js';
import {
  REGIONS, emptyAllocation, emptyOwnership, TROOP_SCALE,
  type ActionEnvelope, type ClientToServerEvents, type Command, type EnterResult,
  type Reply, type RoleId, type RoomView, type ServerToClientEvents, type Session,
} from '../src/shared/protocol.js';

interface Client {
  socket: Socket<ServerToClientEvents, ClientToServerEvents>;
  session: Session;
  view: RoomView;
  received: RoomView[];
}
type GameServer = ReturnType<typeof createGameServer>;
async function connect(port: number): Promise<Client['socket']> {
  const socket: Client['socket'] = io(`http://127.0.0.1:${port}`, { transports: ['websocket'], reconnection: false, timeout: 3000 });
  await new Promise<void>((done, reject) => { socket.once('connect', done); socket.once('connect_error', reject); });
  return socket;
}
function unwrap<T>(reply: Reply<T>): T {
  if (!reply.ok) assert.fail(`${reply.error.code}: ${reply.error.message}`);
  return reply.data;
}
async function resume(client: Client): Promise<RoomView> {
  const reply = await client.socket.timeout(3000).emitWithAck('room:resume', client.session);
  client.view = unwrap(reply); return client.view;
}
function watch(socket: Client['socket'], result: EnterResult): Client {
  const client: Client = { socket, ...result, received: [result.view] };
  socket.on('room:state', view => { client.view = view; client.received.push(view); });
  return client;
}
async function setup(t: TestContext, dbPath = ':memory:') {
  let server = createGameServer({ dbPath });
  let port = await server.listen();
  const sockets: Client['socket'][] = [];
  const first = await connect(port); sockets.push(first);
  const host = watch(first, unwrap(await first.timeout(3000).emitWithAck('room:create', { nickname: '甲', requestToken: randomBytes(32).toString('base64url') })));
  const clients = [host];
  for (const name of ['乙', '丙']) {
    const socket = await connect(port); sockets.push(socket);
    clients.push(watch(socket, unwrap(await socket.timeout(3000).emitWithAck('room:join', { nickname: name, code: host.session.code, requestToken: randomBytes(32).toString('base64url') }))));
  }
  t.after(async () => { for (const socket of sockets) socket.close(); await server.close(); });
  return {
    clients, sockets, get server() { return server; }, get port() { return port; },
    async restart() {
      for (const client of clients) client.socket.close();
      await server.close();
      server = createGameServer({ dbPath }); port = await server.listen();
      for (const client of clients) {
        const socket = await connect(port); sockets.push(socket); client.socket = socket;
        socket.on('room:state', view => { client.view = view; client.received.push(view); });
        await resume(client);
      }
    },
  };
}
function envelope(view: RoomView, command: Command, actionId = randomUUID()): ActionEnvelope {
  return { actionId, gameId: view.gameId, round: view.round, phase: view.phase, command };
}
async function raw(client: Client, action: ActionEnvelope): Promise<Reply<RoomView | null>> {
  return client.socket.timeout(3000).emitWithAck('room:action', action);
}
async function act(client: Client, command: Command): Promise<RoomView | null> {
  const result = unwrap(await raw(client, envelope(await resume(client), command)));
  if (result) client.view = result;
  return result;
}
async function start(clients: Client[], roles: RoleId[]) {
  for (const [i, client] of clients.entries()) {
    await act(client, { type: 'selectRole', roleId: roles[i]! });
    await act(client, { type: 'ready', ready: true });
  }
  await act(clients[0]!, { type: 'start' });
}
function deploy(client: Client, region: typeof REGIONS[number] = 'A'): Command {
  return { type: 'deploy', allocation: { ...emptyAllocation(), [region]: client.view.me.baseIncome } };
}
async function finish(clients: Client[], useSkills = true) {
  for (let step = 0; step < 100; step++) {
    const state = await resume(clients[0]!);
    if (state.phase === 'finished') return state;
    for (const [index, client] of clients.entries()) {
      const view = await resume(client);
      if (view.phase !== state.phase || view.round !== state.round) break;
      if (view.players.find(p => p.id === client.session.playerId)!.submitted) continue;
      switch (view.phase) {
        case 'poison': await act(client, { type: 'poison', regions: ['D', 'E'] }); break;
        case 'deployment': await act(client, deploy(client, REGIONS[index]!)); break;
        case 'gamble': await act(client, { type: 'guess', use: true, predictions: view.announcement }); break;
        case 'fog': await act(client, { type: 'fog', edits: useSkills ? { D: client.session.playerId } : {} }); break;
        case 'thief': await act(client, useSkills ? { type: 'swap', use: true, regions: ['D', 'E'] } : { type: 'swap', use: false }); break;
        case 'seer': await act(client, { type: 'peek', use: useSkills }); break;
        default: assert.fail(`Unexpected phase ${view.phase}`);
      }
    }
  }
  assert.fail('Game did not finish within expected phase count');
}
function privateProjection(view: RoomView) {
  assert.equal(Object.hasOwn(view, 'board'), false);
  assert.equal(Object.hasOwn(view, 'roundData'), false);
  assert.equal(Object.hasOwn(view, 'processed'), false);
  assert.equal(Object.hasOwn(view, 'submissions'), false);
  assert.equal(Object.hasOwn(view, 'final'), view.phase === 'finished');
  for (const player of view.players) {
    assert.deepEqual(Object.keys(player).sort(), ['id', 'name', 'online', 'ready', 'role', 'submitted']);
  }
  assert.equal(JSON.stringify(view).includes('tokenHash'), false);
  assert.equal(Object.hasOwn(view.me, 'fogTruth'), view.phase === 'fog' && view.players.find(p => p.id === view.me.id)?.role === 'zhuge');
}

test('three independent identities finish ten rounds, duplicate roles and rematch are supported', async t => {
  const { clients } = await setup(t);
  await start(clients, ['gangster', 'gangster', 'gangster']);
  const initialGame = clients[0]!.view.gameId;
  const result = await finish(clients);
  assert.equal(result.round, 10);
  assert.equal(result.history.length, 10);
  assert.deepEqual(result.final!.ranking.map(p => p.rank), [1, 1, 1]);
  assert.ok(result.final!.ranking.every(p => p.troops === 120 * TROOP_SCALE && p.regions === 1));
  const rematch = envelope(await resume(clients[0]!), { type: 'rematch' });
  const fresh = unwrap(await raw(clients[0]!, rematch))!;
  assert.equal(fresh.phase, 'lobby');
  assert.notEqual(fresh.gameId, initialGame);
  assert.ok(fresh.players.every(p => !p.ready && p.role === null));
  assert.equal(fresh.me.seerUses, 3);
  assert.equal(fresh.me.thiefUses, 2);
  assert.deepEqual(fresh.history, []);
  assert.equal(unwrap(await raw(clients[0]!, rematch))!.gameId, fresh.gameId, 'lost rematch acknowledgements must be replayable');
  for (const client of clients) for (const view of client.received) privateProjection(view);
});

test('validations reject fourth identity, invalid deployments, forged phases and duplicate locks', async t => {
  const { clients, sockets, port } = await setup(t);
  const fourth = await connect(port); sockets.push(fourth);
  const full = await fourth.timeout(3000).emitWithAck('room:join', { nickname: '丁', code: clients[0]!.session.code });
  assert.equal(full.ok, false);
  if (!full.ok) assert.equal(full.error.code, 'ROOM_FULL');
  const unauthorized = await raw(clients[1]!, envelope(await resume(clients[1]!), { type: 'start' }));
  assert.equal(unauthorized.ok, false);
  if (!unauthorized.ok) assert.equal(unauthorized.error.code, 'HOST_ONLY');
  await start(clients, ['gangster', 'gangster', 'gangster']);
  const player = clients[0]!;
  for (const amount of [-1, 0.5, 11, 13, Number.MAX_SAFE_INTEGER]) {
    const invalid = await raw(player, envelope(await resume(player), { type: 'deploy', allocation: { ...emptyAllocation(), A: amount } }));
    assert.equal(invalid.ok, false, `allocation ${amount} must fail`);
    assert.equal((await resume(player)).me.submission, null);
  }
  const stale = envelope(await resume(player), deploy(player)); stale.round++;
  assert.equal((await raw(player, stale)).ok, false);
  const first = envelope(await resume(player), deploy(player));
  const accepted = unwrap(await raw(player, first))!;
  const replay = unwrap(await raw(player, first))!;
  assert.equal(replay.version, accepted.version);
  const changed = structuredClone(first); changed.command = { type: 'deploy', allocation: { ...emptyAllocation(), B: 12 } };
  const conflict = await raw(player, changed); assert.equal(conflict.ok, false);
  if (!conflict.ok) assert.equal(conflict.error.code, 'ACTION_ID_REUSED');
  const locked = await raw(player, envelope(await resume(player), deploy(player)));
  assert.equal(locked.ok, false);
  if (!locked.ok) assert.equal(locked.error.code, 'ALREADY_SUBMITTED');
  await act(clients[1]!, deploy(clients[1]!, 'B'));
  await act(clients[2]!, deploy(clients[2]!, 'C'));
  const afterTransition = unwrap(await raw(player, first))!;
  assert.equal(afterTransition.round, 2, 'replay after stage advancement returns current view without advancing twice');
});

test('all skill phases, exhausted resources and automatic skipping work for ten rounds', async t => {
  for (const roles of [
    ['poison', 'investor', 'tactician'],
    ['gambler', 'zhuge', 'hanxin'],
    ['thief', 'thief', 'seer'],
    ['cao', 'cao', 'cao'],
  ] as RoleId[][]) {
    await t.test(roles.join(' / '), async subtest => {
      const { clients } = await setup(subtest);
      await start(clients, roles);
      const finished = await finish(clients);
      assert.equal(finished.phase, 'finished');
      assert.equal(finished.history.length, 10);
      for (const client of clients) {
        const view = await resume(client);
        if (view.players.find(p => p.id === view.me.id)!.role === 'seer') {
          assert.equal(view.me.seerUses, 0); assert.equal(view.me.peekHistory.length, 3);
        }
        if (view.players.find(p => p.id === view.me.id)!.role === 'thief') assert.equal(view.me.thiefUses, 0);
        for (const received of client.received) privateProjection(received);
      }
    });
  }
});

test('lost entrance acknowledgements recover the same identity without occupying another seat', async t => {
  const { clients, sockets, port } = await setup(t);
  const retry = await connect(port); sockets.push(retry);
  const created = unwrap<EnterResult>(await retry.timeout(3000).emitWithAck('room:create', { nickname: '甲', requestToken: clients[0]!.session.token }));
  assert.deepEqual(created.session, clients[0]!.session);
  assert.equal(created.view.players.length, 3);
  const repeated = unwrap<EnterResult>(await retry.timeout(3000).emitWithAck('room:create', { nickname: '甲', requestToken: clients[0]!.session.token }));
  assert.equal(repeated.view.version, created.view.version);
  const joinRetry = await connect(port); sockets.push(joinRetry);
  const joined = unwrap<EnterResult>(await joinRetry.timeout(3000).emitWithAck('room:join', { nickname: '乙', code: clients[1]!.session.code, requestToken: clients[1]!.session.token }));
  assert.deepEqual(joined.session, clients[1]!.session);
  assert.equal(joined.view.players.length, 3);
  await start(clients, ['gangster', 'gangster', 'gangster']);
  const activeRetry = unwrap<EnterResult>(await joinRetry.timeout(3000).emitWithAck('room:join', { nickname: '乙', code: clients[1]!.session.code, requestToken: clients[1]!.session.token }));
  assert.equal(activeRetry.view.phase, 'deployment');
  assert.equal(activeRetry.view.players.length, 3);
});

test('gambler secrets stay hidden until every prediction locks and fog is replayed after swaps', async t => {
  const { clients } = await setup(t);
  await start(clients, ['gambler', 'gambler', 'zhuge']);
  for (const [index, client] of clients.entries()) await act(client, deploy(client, REGIONS[index]!));
  const first = clients[0]!;
  assert.equal((await resume(first)).phase, 'gamble');
  const predictions = { ...emptyOwnership(), A: first.session.playerId, B: clients[1]!.session.playerId, C: clients[2]!.session.playerId };
  await act(first, { type: 'guess', use: true, predictions });
  for (const client of clients) {
    const view = await resume(client);
    assert.equal(view.phase, 'gamble');
    assert.deepEqual(view.gamblerHits, {});
    assert.deepEqual(view.announcement, emptyOwnership());
    if (client !== first) assert.equal(view.me.submission, null);
  }
  await act(clients[1]!, { type: 'guess', use: false });
  const zhuge = await resume(clients[2]!);
  assert.equal(zhuge.phase, 'fog');
  assert.deepEqual(zhuge.me.fogTruth, predictions);
  assert.equal((await resume(first)).me.fogTruth, undefined);
  assert.deepEqual((await resume(first)).gamblerHits, {});
  await act(clients[2]!, { type: 'fog', edits: { A: null, E: clients[2]!.session.playerId } });
  const announced = await resume(first);
  assert.equal(announced.phase, 'deployment');
  assert.equal(announced.round, 2);
  assert.equal(announced.gamblerHits[first.session.playerId], 5);
  assert.equal(announced.me.baseIncome, 17);
  assert.equal(announced.announcement.A, null);
  assert.equal(announced.announcement.E, clients[2]!.session.playerId);
  assert.deepEqual((await resume(clients[1]!)).me.baseIncome, 9);

  await act(first, { type: 'abort' });
  const aborted = await resume(first);
  assert.equal(aborted.phase, 'aborted'); assert.equal(aborted.final, undefined);
  await act(first, { type: 'rematch' });
  await start(clients, ['zhuge', 'thief', 'gangster']);
  for (const [index, client] of clients.entries()) await act(client, deploy(client, REGIONS[index]!));
  await act(first, { type: 'fog', edits: { B: first.session.playerId } });
  const beforeSwap = await resume(clients[1]!);
  assert.equal(beforeSwap.phase, 'thief'); assert.equal(beforeSwap.announcement.B, first.session.playerId);
  await act(clients[1]!, { type: 'swap', use: true, regions: ['B', 'D'] });
  const afterSwap = await resume(first);
  assert.equal(afterSwap.announcement.B, first.session.playerId, 'locked fog edit must be replayed after the true region was cleared');
  assert.equal(afterSwap.announcement.D, null);
});

test('private poison, seer readings, duplicate sockets and disconnect recovery retain isolation', async t => {
  const { clients, sockets, port } = await setup(t);
  await start(clients, ['poison', 'seer', 'investor']);
  await act(clients[0]!, { type: 'poison', regions: ['A', 'E'] });
  assert.deepEqual((await resume(clients[0]!)).me.poisonRegions, ['A', 'E']);
  assert.deepEqual((await resume(clients[1]!)).me.poisonRegions, []);
  for (const [index, client] of clients.entries()) await act(client, deploy(client, REGIONS[index]!));
  assert.equal((await resume(clients[1]!)).phase, 'seer');
  await act(clients[1]!, { type: 'peek', use: true });
  const seer = await resume(clients[1]!);
  assert.equal(seer.me.peekHistory.length, 1);
  assert.equal((await resume(clients[0]!)).me.peekHistory.length, 0);
  assert.deepEqual(seer.me.peekHistory[0]!.counts, { A: 9 * TROOP_SCALE, B: 11 * TROOP_SCALE, C: 10 * TROOP_SCALE, D: 0, E: 0 });
  const duplicateSocket = await connect(port); sockets.push(duplicateSocket);
  const duplicateView = unwrap<RoomView>(await duplicateSocket.timeout(3000).emitWithAck('room:resume', clients[1]!.session));
  assert.equal(duplicateView.me.id, clients[1]!.session.playerId);
  clients[1]!.socket.close();
  assert.equal(unwrap<RoomView>(await duplicateSocket.timeout(3000).emitWithAck('room:resume', clients[1]!.session)).players.find(p => p.id === clients[1]!.session.playerId)!.online, true);
  const wrong = { ...clients[0]!.session, token: clients[2]!.session.token };
  const stolen = await duplicateSocket.timeout(3000).emitWithAck('room:resume', wrong);
  assert.equal(stolen.ok, false);
  for (const client of clients) for (const view of client.received) privateProjection(view);
});

test('SQLite restores locked submissions and processes a resend only once after a server restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'invisible-war-server-'));
  const harness = await setup(t, join(directory, 'game.sqlite'));
  t.after(async () => { await harness.server.close(); await rm(directory, { recursive: true, force: true }); });
  const { clients } = harness;
  await start(clients, ['tactician', 'seer', 'thief']);
  const tactician = clients[0]!;
  const attack = envelope(await resume(tactician), { type: 'deploy', stance: 'attack', copy: 'backwater', allocation: { ...emptyAllocation(), A: 15 } });
  // Simulate an acknowledgement lost by the browser, then a process restart.
  const saved = unwrap(await raw(tactician, attack))!;
  assert.equal(saved.me.tacticToken, 'defend');
  await harness.restart();
  const restored = await resume(tactician);
  assert.equal(restored.version, saved.version);
  assert.deepEqual(restored.me.submission, attack.command);
  const replay = unwrap(await raw(tactician, attack))!;
  assert.equal(replay.version, saved.version);
  assert.equal(replay.me.tacticToken, 'defend');
  await act(clients[1]!, deploy(clients[1]!, 'B'));
  await act(clients[2]!, deploy(clients[2]!, 'C'));
  const final = await finish(clients);
  assert.equal(final.phase, 'finished');
  assert.equal(final.history.length, 10);
});

test('leaving transfers the host and abort never publishes the unfinished battlefield', async t => {
  const { clients } = await setup(t);
  const originalHost = clients[0]!;
  assert.equal(await act(originalHost, { type: 'leave' }), null);
  assert.equal((await resume(clients[1]!)).hostId, clients[1]!.session.playerId);
  const rejoined = unwrap<EnterResult>(await originalHost.socket.timeout(3000).emitWithAck('room:join', { nickname: '甲回来', code: clients[1]!.session.code }));
  originalHost.session = rejoined.session; originalHost.view = rejoined.view;
  const reordered = [clients[1]!, clients[2]!, originalHost];
  await start(reordered, ['gangster', 'gangster', 'gangster']);
  const activeLeave = await raw(originalHost, envelope(await resume(originalHost), { type: 'leave' }));
  assert.equal(activeLeave.ok, false);
  await act(reordered[0]!, { type: 'abort' });
  for (const client of reordered) { const view = await resume(client); assert.equal(view.phase, 'aborted'); assert.equal(view.final, undefined); }
});
