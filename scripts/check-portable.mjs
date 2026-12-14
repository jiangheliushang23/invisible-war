import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { io } from 'socket.io-client';

// Run with the development dependencies installed; only the server under test
// uses the bundled runtime. No generated identities or results enter the ZIP.
const source = resolve(process.argv[2] ?? '');
assert.ok(process.argv[2], 'Usage: node scripts/check-portable.mjs <extracted portable directory>');
assert.equal(process.platform, 'win32', 'This check exercises the Windows portable package.');
const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const tmpRoot = join(projectRoot, 'tmp');
await mkdir(tmpRoot, { recursive: true });
const scratch = await mkdtemp(join(tmpRoot, '便携 验收-'));
const firstRoot = join(scratch, '中文 有空格', '主机 一');
const migratedRoot = join(scratch, '中文 有空格', '迁移 主机');
const unrelatedCwd = join(scratch, '其他 工作目录');
await mkdir(unrelatedCwd, { recursive: true });
const checks = [];
const launches = [];
const sockets = new Set();
let foreign;
let failure;
const reportPath = join(scratch, 'portable-check.json');

async function exists(path) {
  try { await lstat(path); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}
async function check(name, work) {
  const started = Date.now();
  try {
    await work();
    checks.push({ name, status: 'passed', milliseconds: Date.now() - started });
    console.log(`PASS ${name}`);
  } catch (error) {
    checks.push({ name, status: 'failed', error: error.message });
    throw error;
  }
}
async function until(work, message, timeout = 15000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try { const result = await work(); if (result) return result; }
    catch (error) { last = error; }
    await delay(100);
  }
  throw new Error(`${message}${last ? `: ${last.message}` : ''}`);
}
async function freePort() {
  const server = createTcpServer();
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '0.0.0.0', done); });
  const port = server.address().port;
  await new Promise((done, reject) => server.close(error => error ? reject(error) : done()));
  return port;
}
function minimalEnvironment(port) {
  const env = {};
  for (const key of ['SystemRoot', 'WINDIR', 'ComSpec', 'TEMP', 'TMP', 'PATHEXT']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const windows = process.env.SystemRoot ?? 'C:\\Windows';
  return { ...env, PATH: `${windows}\\System32;${windows}`, PORT: String(port), INVISIBLE_WAR_NO_BROWSER: '1' };
}
function launch(root, port, mode = 'lan') {
  const child = spawn(join(root, 'runtime', 'node.exe'), [join(root, 'app', 'launcher.cjs'), mode], {
    cwd: unrelatedCwd, env: minimalEnvironment(port), windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
  });
  const run = { child, root, port, mode, output: '', ended: false, wrapper: false };
  const collect = chunk => { run.output = (run.output + chunk.toString('utf8')).slice(-64000); };
  child.stdout.on('data', collect); child.stderr.on('data', collect);
  run.exit = new Promise(done => {
    child.once('error', error => { run.ended = true; done({ error }); });
    child.once('exit', (code, signal) => { run.ended = true; done({ code, signal }); });
  });
  launches.push(run);
  return run;
}
function launchWrapper(root, port) {
  const windows = process.env.SystemRoot ?? 'C:\\Windows';
  const child = spawn(join(windows, 'System32', 'cmd.exe'), ['/d', '/c', '局域网开局.cmd'], {
    cwd: root, env: minimalEnvironment(port), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const run = { child, root, port, mode: 'lan-cmd', output: '', ended: false, wrapper: true };
  const collect = chunk => { run.output = (run.output + chunk.toString('utf8')).slice(-64000); };
  child.stdout.on('data', collect); child.stderr.on('data', collect);
  run.exit = new Promise(done => {
    child.once('error', error => { run.ended = true; done({ error }); });
    child.once('exit', (code, signal) => { run.ended = true; done({ code, signal }); });
  });
  launches.push(run);
  return run;
}
async function exitOf(run, timeout = 12000) {
  let timer;
  try {
    return await Promise.race([
      run.exit,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Launcher did not exit.\n${run.output}`)), timeout); }),
    ]);
  } finally { clearTimeout(timer); }
}
async function health(base) {
  const response = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(1200) });
  assert.equal(response.status, 200);
  const value = await response.json();
  assert.equal(value.ok, true); assert.equal(value.service, 'invisible-war');
  return value;
}
async function ready(run) {
  return until(async () => {
    if (run.ended) throw new Error(`Launcher exited before readiness.\n${run.output}`);
    const value = await health(`http://127.0.0.1:${run.port}`);
    const instance = JSON.parse(await readFile(join(run.root, 'data', 'instance.json'), 'utf8'));
    assert.equal(instance.pid, run.child.pid);
    assert.equal(instance.instanceId, value.instanceId);
    assert.equal(instance.state, 'running');
    return instance;
  }, 'Portable server failed to become ready');
}
async function wrapperReady(run) {
  return until(async () => {
    if (run.ended) throw new Error(`CMD wrapper exited before readiness.\n${run.output}`);
    const value = await health(`http://127.0.0.1:${run.port}`);
    const instance = JSON.parse(await readFile(join(run.root, 'data', 'instance.json'), 'utf8'));
    assert.equal(instance.state, 'running');
    return { ...instance, healthInstanceId: value.instanceId };
  }, 'Chinese CMD wrapper did not reach readiness');
}
async function stopWrapper(run) {
  assert.equal(run.ended, false, `CMD wrapper already exited.\n${run.output}`);
  run.child.stdin.write('Q\r\n');
  await until(() => run.output.includes('游戏已停止。'), `CMD wrapper did not stop normally.\n${run.output}`);
  await until(async () => !await exists(join(run.root, 'data', 'instance.json')), 'CMD wrapper left an instance lock');
  await until(async () => {
    try { await health(`http://127.0.0.1:${run.port}`); return false; }
    catch { return true; }
  }, 'CMD wrapper left the game server listening');
  run.child.stdin.write('\r\n'); // dismiss the wrapper's final PAUSE prompt
  const result = await exitOf(run);
  assert.equal(result.code, 0, run.output);
}
async function stop(run, method = 'ipc') {
  assert.equal(run.ended, false, `Launcher already exited.\n${run.output}`);
  assert.equal(run.child.connected, true, 'Launcher IPC stop channel was lost.');
  if (method === 'stdin') run.child.stdin.write('Q\r\n');
  else run.child.send({ type: 'stop' });
  const result = await exitOf(run);
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.code, 0, run.output);
  await until(async () => !await exists(join(run.root, 'data', 'instance.json')), 'Normal shutdown left an instance lock');
  await until(async () => {
    try { await health(`http://127.0.0.1:${run.port}`); return false; }
    catch { return true; }
  }, 'Normal shutdown left the game server listening');
}
async function scanCleanTree(root) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    assert.equal(entry.isSymbolicLink(), false, `Portable package contains a link: ${path}`);
    assert.doesNotMatch(entry.name, /^(?:\.env(?:\..*)?|node_modules|\.git|data|logs?)$/i, `Unexpected private/build directory: ${path}`);
    assert.doesNotMatch(entry.name, /\.(?:sqlite(?:-shm|-wal)?|log|map)$/i, `Unexpected runtime/test file: ${path}`);
    if (entry.isDirectory()) await scanCleanTree(path);
    else if (/\.(?:cjs|mjs|js|json|cmd|html|css)$/i.test(entry.name)) {
      const text = await readFile(path, 'utf8');
      for (const absolute of [projectRoot, projectRoot.replaceAll('\\', '/'), projectRoot.replaceAll('\\', '\\\\')]) {
        assert.equal(text.includes(absolute), false, `Machine-specific project path embedded in ${path}`);
      }
      assert.doesNotMatch(text, /[A-Za-z]:[\\/]+Users[\\/]/i, `Personal home path embedded in ${path}`);
    }
  }
}
function unwrap(reply) {
  assert.equal(reply?.ok, true, reply?.error ? `${reply.error.code}: ${reply.error.message}` : 'Missing server reply');
  return reply.data;
}
function privateView(view) {
  for (const secret of ['board', 'roundData', 'processed', 'submissions']) assert.equal(Object.hasOwn(view, secret), false);
  assert.equal(Object.hasOwn(view, 'final'), view.phase === 'finished');
  for (const player of view.players) {
    assert.deepEqual(Object.keys(player).sort(), ['id', 'name', 'online', 'ready', 'role', 'submitted']);
  }
  assert.equal(JSON.stringify(view).includes('tokenHash'), false);
}
async function connect(base) {
  const socket = io(base, { transports: ['websocket'], reconnection: false, timeout: 4000 });
  sockets.add(socket);
  await new Promise((done, reject) => { socket.once('connect', done); socket.once('connect_error', reject); });
  return socket;
}
async function resume(client) {
  client.view = unwrap(await client.socket.timeout(4000).emitWithAck('room:resume', client.session));
  privateView(client.view);
  return client.view;
}
function envelope(view, command) {
  return { actionId: randomUUID(), gameId: view.gameId, round: view.round, phase: view.phase, command };
}
async function raw(client, action) {
  const view = unwrap(await client.socket.timeout(4000).emitWithAck('room:action', action));
  if (view) { privateView(view); client.view = view; }
  return view;
}
async function act(client, command) { return raw(client, envelope(await resume(client), command)); }
function deployment(region) { return { type: 'deploy', allocation: { A: 0, B: 0, C: 0, D: 0, E: 0, [region]: 12 } }; }
async function reconnect(clients, base) {
  for (const client of clients) { client.socket.close(); client.socket = await connect(base); await resume(client); }
}
async function lanBase(port) {
  const local = `http://127.0.0.1:${port}`;
  const response = await fetch(`${local}/api/lan`, { signal: AbortSignal.timeout(2000) });
  assert.equal(response.status, 200);
  const { urls } = await response.json();
  assert.ok(Array.isArray(urls));
  if (!urls.length) {
    checks.push({ name: 'Private IPv4 interface connection', status: 'skipped', reason: 'This computer has no eligible private IPv4 interface.' });
    return local;
  }
  let last;
  for (const url of urls) {
    try { assert.equal(Number(new URL(url).port), port); await health(url); return url; }
    catch (error) { last = error; }
  }
  throw new Error(`None of the advertised private IPv4 addresses responds: ${last?.message}`);
}

try {
  await check('Clean package without data, logs, links or machine paths', async () => {
    for (const path of ['runtime/node.exe', 'runtime/cloudflared.exe', 'app/launcher.cjs', 'app/server.cjs', 'web/index.html', '3D沙盘预览.html', 'invisible-war.ico', '局域网开局.cmd', '异地开局.cmd']) {
      assert.equal((await lstat(join(source, path))).isFile(), true, `Missing package file ${path}`);
    }
    const version = JSON.parse(await readFile(join(source, 'version.json'), 'utf8'));
    const project = JSON.parse(await readFile(join(projectRoot, 'package.json'), 'utf8'));
    assert.equal(version.version, project.version);
    const preview = await readFile(join(source, '3D沙盘预览.html'), 'utf8');
    assert.ok(preview.includes('base64,Z2xURg'), 'Missing embedded preview model');
    await scanCleanTree(source);
    await mkdir(dirname(firstRoot), { recursive: true });
    await cp(source, firstRoot, { recursive: true, errorOnExist: true, force: false });
  });
  const port = await freePort();
  let run;
  let base;
  let instance;
  await check('Bundled Node starts from a Chinese/spaced path with no development tools in PATH', async () => {
    run = launch(firstRoot, port);
    instance = await ready(run);
    assert.equal(instance.serverPid, run.child.pid);
    base = await lanBase(port);
    const response = await fetch(base, { signal: AbortSignal.timeout(4000) });
    assert.equal(response.status, 200);
    const models = (await readdir(join(source, 'web', 'assets'))).filter(name => /^kaykit-medieval-.*\.glb$/.test(name));
    assert.equal(models.length, 1);
    const terrain = await fetch(new URL(`/assets/${models[0]}`, base), { signal: AbortSignal.timeout(4000) });
    assert.equal(terrain.status, 200);
    assert.deepEqual(Buffer.from(await terrain.arrayBuffer()), await readFile(join(projectRoot, 'src/client/assets/kaykit-medieval.glb')));
    const html = await response.text();
    assert.match(html, /<html[\s>]/i);
    for (const match of html.matchAll(/(?:src|href)="([^\"]+\.(?:js|css))"/g)) {
      const asset = await fetch(new URL(match[1], base), { signal: AbortSignal.timeout(4000) });
      assert.equal(asset.status, 200, `Packaged asset did not load: ${match[1]}`);
    }
    assert.equal(await exists(join(firstRoot, 'data', 'game.sqlite')), true);
  });
  await check('Duplicate LAN startup reuses the instance; public mode cannot replace it', async () => {
    const duplicate = launch(firstRoot, port);
    assert.equal((await exitOf(duplicate)).code, 0, duplicate.output);
    assert.ok(duplicate.output.includes(`:${port}`), 'Duplicate startup did not display the existing entry.');
    const otherMode = launch(firstRoot, port, 'public');
    assert.equal((await exitOf(otherMode)).code, 1, otherMode.output);
    const current = JSON.parse(await readFile(join(firstRoot, 'data', 'instance.json'), 'utf8'));
    assert.equal(current.instanceId, instance.instanceId);
    assert.equal(current.pid, instance.pid);
    assert.equal((await health(base)).instanceId, instance.instanceId);
    assert.equal(run.ended, false);
    assert.equal(current.tunnelPid, undefined, 'Refusing a mode switch must not start a tunnel.');
  });
  const clients = [];
  await check('Three independent Socket.IO identities join and select duplicate roles', async () => {
    for (const nickname of ['便携甲', '便携乙', '便携丙']) {
      const socket = await connect(base);
      const input = { nickname, requestToken: randomBytes(32).toString('base64url') };
      if (clients.length) input.code = clients[0].session.code;
      const entered = unwrap(await socket.timeout(4000).emitWithAck(clients.length ? 'room:join' : 'room:create', input));
      clients.push({ socket, ...entered });
    }
    assert.equal(new Set(clients.map(client => client.session.playerId)).size, 3);
    for (const client of clients) { await act(client, { type: 'selectRole', roleId: 'gangster' }); await act(client, { type: 'ready', ready: true }); }
    await act(clients[0], { type: 'start' });
  });
  const regions = ['A', 'B', 'C'];
  await check('Locked deployment survives a refresh and a complete launcher restart without replaying twice', async () => {
    for (let round = 1; round < 4; round++) {
      for (const [index, client] of clients.entries()) await act(client, deployment(regions[index]));
    }
    const host = clients[0];
    assert.equal((await resume(host)).round, 4);
    const locked = envelope(host.view, deployment('A'));
    // Ignore the acknowledgement, as a phone may disconnect before using it.
    const saved = await new Promise((done, reject) => {
      const timer = setTimeout(() => { host.socket.off('room:state', observe); reject(new Error('Locked action was not broadcast.')); }, 4000);
      const observe = view => {
        if (view.round === 4 && view.me.submission?.type === 'deploy') {
          clearTimeout(timer); host.socket.off('room:state', observe); done(view);
        }
      };
      host.socket.on('room:state', observe);
      host.socket.emit('room:action', locked, () => {});
    });
    host.socket.close(); host.socket = await connect(base);
    assert.deepEqual((await resume(host)).me.submission, locked.command);
    assert.equal(host.view.version, saved.version);
    for (const client of clients) client.socket.close();
    await stop(run);
    run = launch(firstRoot, port); await ready(run);
    await reconnect(clients, base);
    assert.deepEqual(host.view.me.submission, locked.command);
    assert.equal(host.view.version, saved.version);
    assert.equal((await raw(host, locked)).version, saved.version);
    await act(clients[1], deployment('B')); await act(clients[2], deployment('C'));
    assert.equal((await resume(host)).round, 5);
  });
  let final;
  await check('Ten rounds finish with exact troops and all three identities retain privacy', async () => {
    for (let round = 5; round <= 10; round++) {
      assert.equal((await resume(clients[0])).round, round);
      for (const [index, client] of clients.entries()) await act(client, deployment(regions[index]));
    }
    final = await resume(clients[0]);
    assert.equal(final.phase, 'finished'); assert.equal(final.round, 10); assert.equal(final.history.length, 10);
    assert.deepEqual(final.final.ranking.map(player => player.rank), [1, 1, 1]);
    assert.ok(final.final.ranking.every(player => player.regions === 1 && player.troops === 120 * 1024));
    for (const client of clients) assert.deepEqual((await resume(client)).final, final.final);
  });
  await check('Normal shutdown releases the instance lock and listening port', async () => {
    for (const client of clients) client.socket.close();
    await stop(run, 'stdin');
  });
  const wrapperRoot = join(scratch, 'CMD入口');
  const wrapperPort = await freePort();
  await check('Chinese LAN CMD wrapper runs from its own extraction path and stops with Q', async () => {
    await cp(source, wrapperRoot, { recursive: true, errorOnExist: true, force: false });
    assert.equal(wrapperRoot.includes(' '), true, 'The temporary parent path should include spaces.');
    assert.equal(wrapperRoot.split(/[\\/]/).at(-1).includes(' '), false, 'The package directory name should not contain spaces.');
    run = launchWrapper(wrapperRoot, wrapperPort);
    const wrapped = await wrapperReady(run);
    assert.equal(wrapped.mode, 'lan');
    assert.equal(wrapped.healthInstanceId, wrapped.instanceId);
    assert.match(run.output, /局域网开局|手机打开/);
    await stopWrapper(run);
  });
  const migratedPort = await freePort();
  await check('Copying only data to another clean extraction restores the game and permits a rematch', async () => {
    await cp(source, migratedRoot, { recursive: true, errorOnExist: true, force: false });
    await cp(join(firstRoot, 'data'), join(migratedRoot, 'data'), { recursive: true });
    await rename(firstRoot, `${firstRoot} 已停用`);
    run = launch(migratedRoot, migratedPort); await ready(run);
    await reconnect(clients, await lanBase(migratedPort));
    for (const client of clients) {
      assert.equal(client.view.gameId, final.gameId);
      assert.equal(client.view.version, final.version);
      assert.deepEqual(client.view.final, final.final);
      assert.deepEqual(client.view.history, final.history);
    }
    const rematch = await act(clients[0], { type: 'rematch' });
    assert.equal(rematch.phase, 'lobby'); assert.notEqual(rematch.gameId, final.gameId);
    assert.ok(rematch.players.every(player => player.role === null && !player.ready));
    for (const client of clients) client.socket.close();
    await stop(run);
  });
  await check('A foreign occupied port is reported and its listener is left running', async () => {
    foreign = createServer((_request, response) => response.end('foreign-port-sentinel'));
    await new Promise((done, reject) => { foreign.once('error', reject); foreign.listen(migratedPort, '0.0.0.0', done); });
    const blocked = launch(migratedRoot, migratedPort);
    const result = await exitOf(blocked);
    assert.equal(result.code, 1, blocked.output);
    assert.ok(blocked.output.includes(String(migratedPort)), 'Port conflict did not identify the port.');
    assert.match(blocked.output, /占用|EADDRINUSE/, 'Port conflict did not explain why startup failed.');
    assert.equal(await exists(join(migratedRoot, 'data', 'instance.json')), false);
    assert.equal(foreign.listening, true);
    assert.equal(await (await fetch(`http://127.0.0.1:${migratedPort}`)).text(), 'foreign-port-sentinel');
  });
} catch (error) {
  failure = error;
} finally {
  for (const socket of sockets) socket.close();
  for (const run of launches) {
    if (!run.ended) {
      try {
        if (run.wrapper) {
          run.child.stdin.write('Q\r\n');
          await until(() => run.output.includes('游戏已停止。'), `CMD wrapper did not stop during cleanup.\n${run.output}`, 8000);
          run.child.stdin.write('\r\n'); await exitOf(run, 8000);
        } else if (run.child.connected) { run.child.send({ type: 'stop' }); await exitOf(run, 8000); }
      }
      catch { /* Keep the test failure, then terminate only this test-owned process. */ }
      if (!run.ended) { run.child.kill(); await exitOf(run, 5000).catch(() => {}); }
    }
  }
  if (foreign?.listening) await new Promise(done => foreign.close(done));
  const report = {
    ok: !failure, createdAt: new Date().toISOString(), source, scratch, checks,
    unverified: ['Physical phone connections', 'Windows 10 compatibility', 'LAN with the Internet physically disconnected', 'Public Cloudflare tunnel; verified separately'],
    launches: launches.map(run => ({ mode: run.mode, port: run.port, output: run.output })),
    ...(failure ? { error: failure.stack } : {}),
  };
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
}
console.log(`Report: ${reportPath}`);
if (failure) { console.error(failure.stack); process.exitCode = 1; }
