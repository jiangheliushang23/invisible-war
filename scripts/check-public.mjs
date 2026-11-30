import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { io } from 'socket.io-client';

assert.ok(process.argv[2], 'Usage: node scripts/check-public.mjs <extracted portable directory> [--failures-only]');
assert.equal(process.platform, 'win32');
const source = resolve(process.argv[2]);
const project = fileURLToPath(new URL('../', import.meta.url));
await mkdir(join(project, 'tmp'), { recursive: true });
const scratch = await mkdtemp(join(project, 'tmp', '公网 便携验收-'));
const failuresOnly = process.argv.includes('--failures-only');
const actual = join(scratch, '中文 空格', '真实 隧道');
await mkdir(dirname(actual), { recursive: true });
if (!failuresOnly) await cp(source, actual, { recursive: true });
const checks = [];
const runs = [];
const sockets = new Set();
let failure;

async function check(name, work) {
  const started = Date.now();
  console.log(`CHECK ${name}`);
  try { await work(); checks.push({ name, status: 'passed', milliseconds: Date.now() - started }); console.log(`PASS ${name}`); }
  catch (error) { checks.push({ name, status: 'failed', error: error.message }); throw error; }
}
async function freePort() {
  const server = createServer();
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '0.0.0.0', done); });
  const port = server.address().port;
  await new Promise(done => server.close(done)); return port;
}
function launch(root, port) {
  const windows = process.env.SystemRoot ?? 'C:\\Windows';
  const child = spawn(join(root, 'runtime', 'node.exe'), [join(root, 'app', 'launcher.cjs'), 'public'], {
    cwd: scratch, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, PORT: String(port), INVISIBLE_WAR_NO_BROWSER: '1', NODE_OPTIONS: '', NODE_PATH: '', PATH: `${windows}\\System32;${windows}` },
  });
  const run = { child, root, port, output: '', ended: false };
  const collect = chunk => { run.output = (run.output + chunk.toString('utf8')).slice(-64000); };
  child.stdout.on('data', collect); child.stderr.on('data', collect);
  run.exit = new Promise(done => {
    child.once('exit', (code, signal) => { run.ended = true; done({ code, signal }); });
    child.once('error', error => { run.ended = true; done({ error: error.message }); });
  });
  runs.push(run); return run;
}
async function exitOf(run, timeout = 10000) {
  let timer;
  try { return await Promise.race([run.exit, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Launcher did not exit.\n${run.output}`)), timeout); })]); }
  finally { clearTimeout(timer); }
}
async function record(root) {
  try { return JSON.parse(await readFile(join(root, 'data', 'instance.json'), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
async function ready(run) {
  const deadline = Date.now() + 75000;
  while (Date.now() < deadline) {
    if (run.ended) throw new Error(`Public launcher exited before readiness.\n${run.output}`);
    const value = await record(run.root);
    if (value?.state === 'running') {
      assert.equal(value.pid, run.child.pid);
      assert.match(value.publicUrl, /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/);
      assert.ok(Number.isSafeInteger(value.tunnelPid));
      return value;
    }
    await delay(150);
  }
  throw new Error(`Public startup timed out.\n${run.output}`);
}
function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; }
}
async function stop(run, instance) {
  run.child.stdin.write('Q\r\n');
  const result = await exitOf(run);
  assert.equal(result.code, 0, run.output);
  assert.equal(await record(run.root), null, 'The stopped instance left its lock.');
  assert.equal(alive(instance.tunnelPid), false, 'The stopped launcher left its cloudflared process.');
  let listening = false;
  try { listening = (await fetch(`http://127.0.0.1:${run.port}/healthz`, { signal: AbortSignal.timeout(1000) })).ok; } catch { /* Expected: listener is closed. */ }
  assert.equal(listening, false);
}
function unwrap(reply) {
  assert.equal(reply?.ok, true, reply?.error ? `${reply.error.code}: ${reply.error.message}` : 'Missing server acknowledgement');
  return reply.data;
}
async function connect(base) {
  const socket = io(base, { transports: ['websocket'], reconnection: false, timeout: 10000, extraHeaders: { Origin: base } });
  sockets.add(socket);
  await new Promise((done, reject) => { socket.once('connect', done); socket.once('connect_error', reject); });
  return socket;
}
async function resume(client) {
  client.view = unwrap(await client.socket.timeout(10000).emitWithAck('room:resume', client.session));
  for (const secret of ['board', 'roundData', 'submissions', 'processed']) assert.equal(Object.hasOwn(client.view, secret), false);
  return client.view;
}
async function act(client, command) {
  const view = await resume(client);
  const action = { actionId: randomUUID(), gameId: view.gameId, round: view.round, phase: view.phase, command };
  client.view = unwrap(await client.socket.timeout(10000).emitWithAck('room:action', action)); return client.view;
}
function deployment(region) { return { type: 'deploy', allocation: { A: 0, B: 0, C: 0, D: 0, E: 0, [region]: 12 } }; }
async function logs(root) {
  const directory = join(root, 'data', 'logs');
  const files = await readdir(directory);
  assert.ok(files.some(file => file.endsWith('.log')), 'No diagnostic log was saved.');
  return (await Promise.all(files.filter(file => file.endsWith('.log')).map(file => readFile(join(directory, file), 'utf8')))).join('\n');
}

async function publicGame() {
  const port = await freePort();
  let run;
  let instance;
  const clients = [];
  let finished;
  await check('Real Cloudflare public startup, HTTPS page and matching instance', async () => {
    run = launch(actual, port); instance = await ready(run);
    const response = await fetch(instance.publicUrl, { signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, 200); assert.match(await response.text(), /<html[\s>]/i);
    const health = await (await fetch(`${instance.publicUrl}/healthz`, { signal: AbortSignal.timeout(10000) })).json();
    assert.equal(health.instanceId, instance.instanceId);
    assert.equal(health.ok, true); assert.equal(health.service, 'invisible-war');
  });
  await check('Public duplicate startup preserves the exact URL and cloudflared process', async () => {
    const duplicate = launch(actual, port);
    assert.equal((await exitOf(duplicate)).code, 0, duplicate.output);
    assert.ok(duplicate.output.includes(instance.publicUrl));
    const current = await record(actual);
    assert.equal(current.instanceId, instance.instanceId); assert.equal(current.tunnelPid, instance.tunnelPid);
  });
  await check('Three browser-origin WebSocket identities create/join and refresh a locked action', async () => {
    for (const nickname of ['公网甲', '公网乙', '公网丙']) {
      const socket = await connect(instance.publicUrl);
      const input = { nickname, requestToken: randomBytes(32).toString('base64url') };
      if (clients.length) input.code = clients[0].session.code;
      clients.push({ socket, ...unwrap(await socket.timeout(10000).emitWithAck(clients.length ? 'room:join' : 'room:create', input)) });
    }
    assert.equal(new Set(clients.map(client => client.session.playerId)).size, 3);
    for (const client of clients) { await act(client, { type: 'selectRole', roleId: 'gangster' }); await act(client, { type: 'ready', ready: true }); }
    await act(clients[0], { type: 'start' });
    const locked = await act(clients[0], deployment('A'));
    clients[0].socket.close(); clients[0].socket = await connect(instance.publicUrl);
    const refreshed = await resume(clients[0]);
    assert.equal(refreshed.version, locked.version); assert.deepEqual(refreshed.me.submission, deployment('A'));
    await act(clients[1], deployment('B')); await act(clients[2], deployment('C'));
  });
  await check('Public three-player game completes all ten rounds with exact ranking', async () => {
    for (let round = 2; round <= 10; round++) {
      assert.equal((await resume(clients[0])).round, round);
      for (const [index, client] of clients.entries()) await act(client, deployment(['A', 'B', 'C'][index]));
      console.log(`  Public round ${round}/10 completed`);
    }
    finished = await resume(clients[0]);
    assert.equal(finished.phase, 'finished'); assert.equal(finished.history.length, 10);
    assert.deepEqual(finished.final.ranking.map(player => player.rank), [1, 1, 1]);
    assert.ok(finished.final.ranking.every(player => player.regions === 1 && player.troops === 120 * 1024));
    for (const client of clients) assert.deepEqual((await resume(client)).final, finished.final);
  });
  await check('Public Q shutdown removes its tunnel, game listener and instance lock', async () => {
    for (const client of clients) client.socket.close();
    await stop(run, instance);
  });
  await check('A new real tunnel can restart the saved game; explicit session resume retains identity', async () => {
    run = launch(actual, port); instance = await ready(run);
    for (const client of clients) {
      client.socket = await connect(instance.publicUrl);
      const restored = await resume(client);
      assert.equal(restored.gameId, finished.gameId); assert.equal(restored.version, finished.version);
      assert.deepEqual(restored.final, finished.final);
      client.socket.close();
    }
    await stop(run, instance);
  });
}

try {
  if (!failuresOnly) {
    try { await publicGame(); }
    catch (error) { failure = error; }
  }
  for (const kind of ['missing', 'invalid']) {
    try { await check(`Public ${kind} cloudflared fails clearly, saves diagnostics and releases the port`, async () => {
      const root = join(scratch, `隧道 ${kind}`);
      await cp(source, root, { recursive: true });
      const executable = join(root, 'runtime', 'cloudflared.exe');
      if (kind === 'missing') await rename(executable, `${executable}.unavailable`);
      else await writeFile(executable, 'Portable integration check: invalid Windows executable.\r\n');
      const attempt = launch(root, await freePort());
      assert.equal((await exitOf(attempt)).code, 1, attempt.output);
      assert.match(attempt.output, /失败/); assert.match(attempt.output, /诊断日志/);
      const diagnostic = await logs(root);
      if (kind === 'missing') { assert.match(attempt.output, /缺少 runtime\/cloudflared\.exe/); assert.match(diagnostic, /cloudflared/); }
      else assert.match(diagnostic, /spawn|无法启动公网隧道|ENOEXEC|EINVAL|UNKNOWN/i);
      assert.equal(await record(root), null);
      const portProbe = createServer();
      await new Promise((done, reject) => { portProbe.once('error', reject); portProbe.listen(attempt.port, '0.0.0.0', done); });
      await new Promise(done => portProbe.close(done));
    }); } catch (error) { failure ??= error; }
  }
} catch (error) { failure ??= error; }
finally {
  for (const socket of sockets) socket.close();
  for (const run of runs) if (!run.ended) {
    try { if (run.child.connected) { run.child.send({ type: 'stop' }); await exitOf(run); } } catch { /* Kill only this test-owned launcher if graceful cleanup fails. */ }
    if (!run.ended) { run.child.kill(); await exitOf(run).catch(() => {}); }
  }
  const report = { ok: !failure, createdAt: new Date().toISOString(), source, scratch, checks,
    unverified: ['Physical phones and independent mobile networks', 'Real WAN disconnection and restoration', 'Automatic browser identity migration across changed URLs is intentionally unsupported'],
    runs: runs.map(run => ({ port: run.port, output: run.output })), ...(failure ? { error: failure.stack } : {}),
  };
  const path = join(scratch, 'public-check.json');
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`); console.log(`Report: ${path}`);
}
if (failure) { console.error(failure.stack); process.exitCode = 1; }
