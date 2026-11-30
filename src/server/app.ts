import express from 'express';
import { createServer } from 'node:http';
import { randomBytes, randomInt, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Server, type Socket } from 'socket.io';
import {
  REGIONS, ROLE_IDS, emptyOwnership, type ActionEnvelope, type Command,
  type ClientToServerEvents, type ServerToClientEvents, type Session,
  type PlayerId, type Reply, type RoomView, type EnterResult, type Phase,
  type Ownership, type RegionId, type Deployment,
} from '../shared/protocol.js';
import type { PlayerState, RoomState, RoundData } from '../shared/internal.js';
import { ROLE_MAP } from '../shared/roles.js';
import { applyFog, applySwap, deploymentIncome, emptyBoard, ownershipOf, rankPlayers, resolveRound } from '../rules/engine.js';
import { lanUrls } from './lan.js';

interface Binding { code: string; playerId: string }
interface SocketData { binding?: Binding; requests?: number[] }
type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
interface ServerOptions { dbPath?: string; port?: number; host?: string; webRoot?: string; instanceId?: string }

class Rejected extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}
function requireThat(condition: unknown, code: string, message: string): asserts condition {
  if (!condition) throw new Rejected(code, message);
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function exact(value: unknown, required: string[], optional: string[] = []): asserts value is Record<string, unknown> {
  requireThat(record(value), 'INVALID_INPUT', '提交格式不正确。');
  requireThat(required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key)), 'INVALID_INPUT', '提交字段不正确。');
}
function nickname(value: unknown): string {
  requireThat(typeof value === 'string', 'INVALID_NAME', '请填写昵称。');
  const name = value.trim();
  requireThat(name.length >= 1 && name.length <= 16 && !/[\p{Cc}\p{Cf}]/u.test(name), 'INVALID_NAME', '昵称需要1—16个可见字符。');
  return name;
}
function hash(value: string): string { return createHash('sha256').update(value).digest('hex'); }
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (record(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
function freshRoundData(): RoundData { return { deployments: {}, guesses: {}, fog: {}, swaps: {}, peeks: {} }; }
function transition(room: RoomState, phase: Phase): void { room.phase = phase; room.submissions = {}; }
function participants(room: RoomState): PlayerState[] {
  switch (room.phase) {
    case 'poison': return room.players.filter(p => p.role === 'poison');
    case 'deployment': return room.players;
    case 'gamble': return room.round < 10 ? room.players.filter(p => p.role === 'gambler') : [];
    case 'fog': return room.players.filter(p => p.role === 'zhuge');
    case 'thief': return room.players.filter(p => p.role === 'thief' && p.thiefUses > 0);
    case 'seer': return room.players.filter(p => p.role === 'seer' && p.seerUses > 0);
    default: return [];
  }
}
function fogEdits(room: RoomState): Partial<Ownership>[] { return room.order.map(id => room.roundData.fog[id] ?? {}); }
function allSubmitted(room: RoomState): boolean { return participants(room).every(p => Object.hasOwn(room.submissions, p.id)); }

/** Run only after saving an accepted command to the candidate room. Empty phases skip automatically. */
function advance(room: RoomState): void {
  while (!['lobby', 'finished', 'aborted'].includes(room.phase) && allSubmitted(room)) {
    switch (room.phase) {
      case 'poison': transition(room, 'deployment'); break;
      case 'deployment':
        room.board = resolveRound(room.board, room.players, room.roundData.deployments);
        transition(room, 'gamble');
        break;
      case 'gamble': transition(room, 'fog'); break;
      case 'fog': {
        // Hold every score and the new announcement until every secret prediction and fog edit is locked.
        room.gamblerHits = {};
        for (const p of room.players.filter(p => p.role === 'gambler')) {
          const guess = room.roundData.guesses[p.id];
          p.income = ROLE_MAP.gambler.income;
          if (guess?.use && guess.predictions) {
            const hits = REGIONS.filter(region => guess.predictions![region] === room.board[region].owner).length;
            room.gamblerHits[p.id] = hits;
            p.income = [5, 7, 9, 12, 14, 17][hits]!;
          }
        }
        room.announcement = applyFog(ownershipOf(room.board), fogEdits(room));
        transition(room, 'thief');
        break;
      }
      case 'thief':
        for (const id of room.order) {
          const swap = room.roundData.swaps[id];
          if (swap?.use && swap.regions) {
            room.board = applySwap(room.board, swap.regions);
            room.players.find(p => p.id === id)!.thiefUses--;
          }
        }
        room.announcement = applyFog(ownershipOf(room.board), fogEdits(room));
        room.history.push({ round: room.round, announcement: structuredClone(room.announcement), gamblerHits: { ...room.gamblerHits } });
        transition(room, 'seer');
        break;
      case 'seer':
        for (const p of room.players) {
          if (room.roundData.peeks[p.id]) {
            p.seerUses--;
            p.peekHistory.push({ round: room.round, counts: Object.fromEntries(REGIONS.map(region => [region, room.board[region].troops])) as RoomView['me']['peekHistory'][number]['counts'] });
          }
        }
        if (room.round === 10) transition(room, 'finished');
        else {
          room.round++;
          room.order.push(room.order.shift()!);
          room.roundData = freshRoundData();
          transition(room, 'deployment');
        }
        break;
    }
  }
}

function regionPair(value: unknown): asserts value is [RegionId, RegionId] {
  requireThat(Array.isArray(value) && value.length === 2 && value.every(v => REGIONS.includes(v)) && value[0] !== value[1], 'INVALID_REGIONS', '请选择两个不同的战区。');
}
function ownership(value: unknown, room: RoomState, partial = false): asserts value is Ownership {
  requireThat(record(value), 'INVALID_OWNERSHIP', '归属选择不正确。');
  const keys = Object.keys(value);
  requireThat((partial ? keys.length <= 2 : keys.length === 5) && keys.every(key => REGIONS.includes(key as RegionId)) && (partial || REGIONS.every(region => Object.hasOwn(value, region))), 'INVALID_OWNERSHIP', partial ? '大雾最多修改两个战区。' : '请预测五个战区的归属。');
  requireThat(Object.values(value).every(id => id === null || room.players.some(p => p.id === id)), 'INVALID_OWNERSHIP', '只能选择本局玩家或无人占领。');
}
function resetGame(room: RoomState): void {
  room.gameId = randomUUID();
  room.round = 0;
  room.phase = 'lobby';
  room.board = emptyBoard();
  room.announcement = emptyOwnership();
  room.roundData = freshRoundData();
  room.submissions = {};
  room.processed = {};
  room.history = [];
  room.gamblerHits = {};
  room.order = room.players.map(p => p.id);
  for (const p of room.players) {
    p.role = null; p.ready = false; p.poison = [];
    p.seerUses = 3; p.thiefUses = 2; p.tacticToken = 'attack'; p.income = 0; p.peekHistory = [];
  }
}

/** Runtime validation and action execution share one transaction candidate. */
function command(room: RoomState, player: PlayerState, input: unknown): boolean {
  requireThat(record(input) && typeof input.type === 'string', 'INVALID_COMMAND', '无法识别的操作。');
  const host = () => requireThat(room.hostId === player.id, 'HOST_ONLY', '只有房主可以执行此操作。');
  const lobby = () => requireThat(room.phase === 'lobby', 'WRONG_PHASE', '现在无法更改选角或准备状态。');
  const submit = (phase: Phase) => {
    requireThat(room.phase === phase, 'WRONG_PHASE', '当前阶段不能执行此操作。');
    requireThat(participants(room).some(p => p.id === player.id), 'SKILL_UNAVAILABLE', '当前角色无法执行此技能，或次数已经用尽。');
    requireThat(!Object.hasOwn(room.submissions, player.id), 'ALREADY_SUBMITTED', '已经锁定，不能修改。');
  };
  switch (input.type) {
    case 'selectRole':
      exact(input, ['type', 'roleId']); lobby();
      requireThat(ROLE_IDS.includes(input.roleId as never), 'INVALID_ROLE', '请选择列表中的角色。');
      player.role = input.roleId as PlayerState['role']; player.income = ROLE_MAP[player.role!].income; player.ready = false;
      break;
    case 'ready':
      exact(input, ['type', 'ready']); lobby();
      requireThat(typeof input.ready === 'boolean' && player.role, 'ROLE_REQUIRED', '请先选择角色。');
      player.ready = input.ready;
      break;
    case 'start':
      exact(input, ['type']); host(); lobby();
      requireThat(room.players.length === 3 && room.players.every(p => p.role && p.ready), 'NOT_READY', '需要三名玩家全部选角并准备。');
      room.order = room.players.map(p => p.id);
      for (let i = room.order.length - 1; i > 0; i--) { const j = randomInt(i + 1); [room.order[i], room.order[j]] = [room.order[j]!, room.order[i]!]; }
      room.round = 1;
      transition(room, 'poison');
      advance(room);
      break;
    case 'abort':
      exact(input, ['type']); host();
      requireThat(!['lobby', 'finished', 'aborted'].includes(room.phase), 'WRONG_PHASE', '目前没有正在进行的对局。');
      transition(room, 'aborted');
      break;
    case 'rematch':
      exact(input, ['type']); host();
      requireThat(room.phase === 'finished' || room.phase === 'aborted', 'WRONG_PHASE', '请在本局结束后再开一局。');
      resetGame(room);
      break;
    case 'leave':
      exact(input, ['type']);
      requireThat(['lobby', 'finished', 'aborted'].includes(room.phase), 'GAME_ACTIVE', '请先由房主结束对局，再离开房间。');
      room.players = room.players.filter(p => p.id !== player.id);
      room.order = room.order.filter(id => id !== player.id);
      if (room.hostId === player.id) room.hostId = room.players[0]?.id ?? '';
      return true;
    case 'poison':
      exact(input, ['type', 'regions']); submit('poison'); regionPair(input.regions);
      player.poison = [...input.regions];
      room.submissions[player.id] = structuredClone(input) as Command;
      advance(room);
      break;
    case 'deploy': {
      exact(input, ['type', 'allocation'], ['stance', 'copy']); submit('deployment');
      exact(input.allocation, [...REGIONS]);
      requireThat(Object.values(input.allocation).every(n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 100), 'INVALID_ALLOCATION', '新兵数量必须是非负整数。');
      requireThat(input.stance === undefined || ['normal', 'attack', 'defend'].includes(input.stance as string), 'INVALID_STANCE', '姿态不正确。');
      requireThat(input.copy === undefined || input.copy === 'backwater' || input.copy === 'chaos', 'INVALID_COPY', '请选择背水或乱世枭雄。');
      if (player.role === 'tactician') {
        const stance = input.stance ?? 'normal';
        requireThat(stance === 'normal' || stance === player.tacticToken, 'WRONG_TOKEN', '目前没有该姿态的令牌。');
        requireThat(stance === 'attack' ? input.copy !== undefined : input.copy === undefined, 'INVALID_COPY', '攻势需要选择复制技能；其他姿态不复制技能。');
      } else requireThat((input.stance === undefined || input.stance === 'normal') && input.copy === undefined, 'SKILL_UNAVAILABLE', '只有矛与盾可以选择攻守姿态。');
      const deployment: Deployment = { allocation: structuredClone(input.allocation) as unknown as Deployment['allocation'] };
      if (input.stance !== undefined) deployment.stance = input.stance as Deployment['stance'];
      if (input.copy !== undefined) deployment.copy = input.copy as Deployment['copy'];
      const income = deploymentIncome(player, deployment);
      requireThat(Object.values(deployment.allocation).reduce((sum, n) => sum + n, 0) === income, 'WRONG_TOTAL', `本轮需要恰好分配${income}名新兵。`);
      room.roundData.deployments[player.id] = deployment;
      if (deployment.stance === 'attack') player.tacticToken = 'defend';
      if (deployment.stance === 'defend') player.tacticToken = 'attack';
      room.submissions[player.id] = structuredClone(input) as Command;
      advance(room);
      break;
    }
    case 'guess':
      exact(input, ['type', 'use'], ['predictions']); submit('gamble');
      requireThat(typeof input.use === 'boolean', 'INVALID_INPUT', '请选择发动或跳过。');
      if (input.use) ownership(input.predictions, room);
      else requireThat(input.predictions === undefined, 'INVALID_INPUT', '跳过时无需提交预测。');
      room.roundData.guesses[player.id] = structuredClone(input) as unknown as RoundData['guesses'][string];
      room.submissions[player.id] = structuredClone(input) as Command;
      advance(room);
      break;
    case 'fog':
      exact(input, ['type', 'edits']); submit('fog'); ownership(input.edits, room, true);
      room.roundData.fog[player.id] = structuredClone(input.edits);
      room.submissions[player.id] = structuredClone(input) as Command;
      advance(room);
      break;
    case 'swap':
      exact(input, ['type', 'use'], ['regions']); submit('thief');
      requireThat(typeof input.use === 'boolean', 'INVALID_INPUT', '请选择发动或跳过。');
      if (input.use) regionPair(input.regions);
      else requireThat(input.regions === undefined, 'INVALID_INPUT', '跳过时无需选择战区。');
      room.roundData.swaps[player.id] = structuredClone(input) as unknown as RoundData['swaps'][string];
      room.submissions[player.id] = structuredClone(input) as Command;
      advance(room);
      break;
    case 'peek':
      exact(input, ['type', 'use']); submit('seer');
      requireThat(typeof input.use === 'boolean', 'INVALID_INPUT', '请选择发动或跳过。');
      room.roundData.peeks[player.id] = input.use;
      room.submissions[player.id] = structuredClone(input) as Command;
      advance(room);
      break;
    default: throw new Rejected('INVALID_COMMAND', '无法识别的操作。');
  }
  return false;
}

export function createGameServer(options: ServerOptions = {}) {
  const dbPath = options.dbPath ?? process.env.DATABASE_PATH ?? resolve('data/game.sqlite');
  if (dbPath !== ':memory:') mkdirSync(dirname(resolve(dbPath)), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS rooms (code TEXT PRIMARY KEY, snapshot TEXT NOT NULL);');
  const saveStatement = db.prepare('INSERT INTO rooms(code,snapshot) VALUES (?,?) ON CONFLICT(code) DO UPDATE SET snapshot=excluded.snapshot');
  const deleteStatement = db.prepare('DELETE FROM rooms WHERE code=?');
  const rooms = new Map<string, RoomState>();
  for (const row of db.prepare('SELECT code,snapshot FROM rooms').all()) rooms.set(String(row.code), JSON.parse(String(row.snapshot)) as RoomState);
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'same-origin'); next(); });
  app.get('/healthz', (_req, res) => res.json({ ok: true, service: 'invisible-war', ...(options.instanceId ? { instanceId: options.instanceId } : {}) }));
  app.get('/api/lan', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ urls: lanUrls(httpServer.address(), req.hostname) });
  });
  const webRoot = resolve(options.webRoot ?? process.env.WEB_ROOT ?? 'dist/web');
  app.use(express.static(webRoot, {
    index: 'index.html', maxAge: '1h',
    setHeaders: (res, file) => { if (file.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache'); },
  }));
  app.get('/{*path}', (_req, res) => {
    if (existsSync(resolve(webRoot, 'index.html'))) res.sendFile(resolve(webRoot, 'index.html'));
    else res.status(404).json({ error: '前端尚未构建。请运行 pnpm build，或使用 pnpm dev。' });
  });
  const httpServer = createServer(app);
  const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean);
  const io = new Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>(httpServer, {
    serveClient: false,
    maxHttpBufferSize: 12 * 1024,
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      let allowed = !origin || allowedOrigins.includes(origin);
      if (origin && !allowed) { try { allowed = new URL(origin).host === req.headers.host; } catch { allowed = false; } }
      callback(null, allowed);
    },
    cors: { origin: allowedOrigins.length ? allowedOrigins : false, credentials: true },
  });
  function persist(room: RoomState): void { saveStatement.run(room.code, JSON.stringify(room)); rooms.set(room.code, room); }
  function online(code: string, playerId: string): boolean {
    return [...io.sockets.sockets.values()].some(socket => socket.data.binding?.code === code && socket.data.binding.playerId === playerId);
  }
  function view(room: RoomState, playerId: string): RoomView {
    const me = room.players.find(p => p.id === playerId)!;
    const eligible = participants(room);
    const result: RoomView = {
      code: room.code, hostId: room.hostId, gameId: room.gameId, version: room.version,
      round: room.round, phase: room.phase, order: [...room.order],
      players: room.players.map(p => ({ id: p.id, name: p.name, role: p.role, ready: p.ready, online: online(room.code, p.id), submitted: Object.hasOwn(room.submissions, p.id) || !eligible.some(q => q.id === p.id) })),
      announcement: structuredClone(room.announcement), history: structuredClone(room.history), gamblerHits: { ...room.gamblerHits },
      me: { id: me.id, baseIncome: me.income, tacticToken: me.tacticToken, seerUses: me.seerUses, thiefUses: me.thiefUses, poisonRegions: [...me.poison], submission: structuredClone(room.submissions[me.id] ?? null), peekHistory: structuredClone(me.peekHistory) },
    };
    if (room.phase === 'fog' && me.role === 'zhuge') result.me.fogTruth = ownershipOf(room.board);
    if (room.phase === 'finished') result.final = { board: structuredClone(room.board), ranking: rankPlayers(room.board, room.players.map(p => p.id)) };
    return result;
  }
  function broadcast(room: RoomState): void {
    for (const socket of io.sockets.sockets.values()) {
      const binding = socket.data.binding;
      if (binding?.code === room.code && room.players.some(p => p.id === binding.playerId)) socket.emit('room:state', view(room, binding.playerId));
    }
  }
  function bound(socket: GameSocket): { room: RoomState; player: PlayerState } {
    const binding = socket.data.binding;
    const room = binding && rooms.get(binding.code);
    const player = room?.players.find(p => p.id === binding?.playerId);
    requireThat(room && player, 'NOT_IN_ROOM', '请先进入房间。');
    return { room, player };
  }
  function bind(socket: GameSocket, room: RoomState, player: PlayerState): void {
    const old = socket.data.binding;
    requireThat(!old || (old.code === room.code && old.playerId === player.id), 'ALREADY_IN_ROOM', '请先离开当前房间。');
    socket.data.binding = { code: room.code, playerId: player.id };
  }
  function limit(socket: GameSocket): void {
    const now = Date.now();
    const requests = (socket.data.requests ?? []).filter(t => now - t < 10_000);
    requireThat(requests.length < 240, 'RATE_LIMIT', '操作过于频繁，请稍后重试。');
    requests.push(now); socket.data.requests = requests;
  }
  function safely<T>(socket: GameSocket, ack: (result: Reply<T>) => void, work: () => T): void {
    if (typeof ack !== 'function') return;
    try { limit(socket); ack({ ok: true, data: work() }); }
    catch (error) {
      if (error instanceof Rejected) ack({ ok: false, error: { code: error.code, message: error.message } });
      else { console.error('Game request failed:', error instanceof Error ? error.name : 'UnknownError'); ack({ ok: false, error: { code: 'SERVER_ERROR', message: '服务器暂时无法保存操作，请重试。' } }); }
    }
  }
  function entranceToken(value: unknown): string {
    if (value === undefined) return randomBytes(32).toString('base64url');
    requireThat(typeof value === 'string' && /^[A-Za-z0-9_-]{43,100}$/.test(value), 'INVALID_SESSION', '入房恢复标识不正确。');
    return value;
  }
  function addPlayer(name: string, token: string): { player: PlayerState; token: string } {
    return { token, player: { id: randomUUID(), name, tokenHash: hash(token), role: null, ready: false, poison: [], seerUses: 3, thiefUses: 2, tacticToken: 'attack', income: 0, peekHistory: [] } };
  }
  io.on('connection', socket => {
    socket.on('room:create', (input, ack) => safely<EnterResult>(socket, ack, () => {
      exact(input, ['nickname'], ['requestToken']);
      const name = nickname(input.nickname);
      const token = entranceToken(input.requestToken);
      if (input.requestToken !== undefined) {
        const tokenHash = hash(token);
        for (const room of rooms.values()) {
          const player = room.players.find(p => p.tokenHash === tokenHash);
          if (player) { bind(socket, room, player); broadcast(room); return { session: { code: room.code, playerId: player.id, token }, view: view(room, player.id) }; }
        }
      }
      requireThat(!socket.data.binding, 'ALREADY_IN_ROOM', '请先离开当前房间。');
      const { player } = addPlayer(name, token);
      let code: string;
      do { code = String(randomInt(100_000, 1_000_000)); } while (rooms.has(code));
      const now = Date.now();
      const room: RoomState = { code, hostId: player.id, gameId: randomUUID(), version: 1, createdAt: now, updatedAt: now, players: [player], round: 0, phase: 'lobby', order: [player.id], board: emptyBoard(), announcement: emptyOwnership(), roundData: freshRoundData(), history: [], gamblerHits: {}, submissions: {}, processed: {} };
      persist(room); bind(socket, room, player); broadcast(room);
      return { session: { code, playerId: player.id, token }, view: view(room, player.id) };
    }));
    socket.on('room:join', (input, ack) => safely<EnterResult>(socket, ack, () => {
      exact(input, ['nickname', 'code'], ['requestToken']);
      requireThat(typeof input.code === 'string' && /^\d{6}$/.test(input.code), 'INVALID_CODE', '请输入六位房间码。');
      const existing = rooms.get(input.code);
      requireThat(existing, 'ROOM_NOT_FOUND', '没有找到这个房间。');
      const name = nickname(input.nickname);
      const token = entranceToken(input.requestToken);
      if (input.requestToken !== undefined) {
        const recovered = existing.players.find(p => p.tokenHash === hash(token));
        if (recovered) { bind(socket, existing, recovered); broadcast(existing); return { session: { code: existing.code, playerId: recovered.id, token }, view: view(existing, recovered.id) }; }
      }
      requireThat(!socket.data.binding, 'ALREADY_IN_ROOM', '请先离开当前房间。');
      requireThat(existing.phase === 'lobby', 'GAME_ACTIVE', '房间已经开始，请等待下一局。');
      requireThat(existing.players.length < 3, 'ROOM_FULL', '房间已有三名玩家。');
      const room = structuredClone(existing);
      const { player } = addPlayer(name, token);
      room.players.push(player); room.order.push(player.id); room.version++; room.updatedAt = Date.now();
      persist(room); bind(socket, room, player); broadcast(room);
      return { session: { code: room.code, playerId: player.id, token }, view: view(room, player.id) };
    }));
    socket.on('room:resume', (input, ack) => safely<RoomView>(socket, ack, () => {
      exact(input, ['code', 'playerId', 'token']);
      requireThat(typeof input.code === 'string' && typeof input.playerId === 'string' && typeof input.token === 'string' && input.token.length >= 20 && input.token.length <= 100, 'INVALID_SESSION', '恢复身份失败，请重新进入房间。');
      const room = rooms.get(input.code);
      const player = room?.players.find(p => p.id === input.playerId);
      requireThat(room && player && timingSafeEqual(Buffer.from(player.tokenHash, 'hex'), Buffer.from(hash(input.token), 'hex')), 'INVALID_SESSION', '身份已失效，请重新进入房间。');
      bind(socket, room, player); broadcast(room); return view(room, player.id);
    }));
    socket.on('room:action', (input, ack) => safely<RoomView | null>(socket, ack, () => {
      const { room: existing, player: existingPlayer } = bound(socket);
      exact(input, ['actionId', 'gameId', 'round', 'phase', 'command']);
      requireThat(typeof input.actionId === 'string' && /^[A-Za-z0-9_-]{8,100}$/.test(input.actionId), 'INVALID_ACTION_ID', '操作标识不正确。');
      const fingerprint = hash(canonical(input));
      const processedKey = `${existingPlayer.id}:${input.actionId}`;
      const processed = existing.processed[processedKey];
      if (processed) {
        requireThat(processed.fingerprint === fingerprint, 'ACTION_ID_REUSED', '同一操作标识不能用于不同内容。');
        return view(existing, existingPlayer.id);
      }
      requireThat(input.gameId === existing.gameId, 'STALE_GAME', '对局已经变化，请使用最新状态。');
      requireThat(input.round === existing.round && input.phase === existing.phase, 'STALE_STATE', '当前回合或阶段已经变化，请使用最新状态。');
      const room = structuredClone(existing);
      const player = room.players.find(p => p.id === existingPlayer.id)!;
      const removed = command(room, player, input.command);
      room.version++; room.updatedAt = Date.now();
      room.processed[processedKey] = { fingerprint, version: room.version };
      if (room.players.length) persist(room);
      else { deleteStatement.run(room.code); rooms.delete(room.code); }
      if (removed) {
        for (const peer of io.sockets.sockets.values()) if (peer.data.binding?.code === room.code && peer.data.binding.playerId === player.id) { delete peer.data.binding; peer.emit('room:removed'); }
      }
      broadcast(room);
      return removed ? null : view(room, player.id);
    }));
    socket.on('disconnect', () => { const code = socket.data.binding?.code; delete socket.data.binding; const room = code && rooms.get(code); if (room) broadcast(room); });
  });
  let closed = false;
  return {
    httpServer, io,
    async listen(port = options.port ?? 0, host = options.host ?? '127.0.0.1'): Promise<number> {
      await new Promise<void>((done, reject) => { httpServer.once('error', reject); httpServer.listen(port, host, () => { httpServer.off('error', reject); done(); }); });
      const address = httpServer.address();
      return typeof address === 'object' && address ? address.port : port;
    },
    async close(): Promise<void> {
      if (closed) return; closed = true;
      await new Promise<void>(done => io.close(() => done()));
      if (httpServer.listening) await new Promise<void>((done, reject) => httpServer.close(error => error ? reject(error) : done()));
      db.close();
    },
  };
}
