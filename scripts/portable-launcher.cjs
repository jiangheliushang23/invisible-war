'use strict';

const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const readline = require('node:readline');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const dataDir = path.join(root, 'data');
const lockPath = path.join(dataDir, 'instance.json');
const instanceId = randomUUID();
const mode = process.argv[2];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let record;
let logPath;
let server;
let reservation;
let tunnel;
let input;
let monitor;
let stopping = false;
let cleanupPromise;

function log(message) {
  if (logPath) fs.appendFileSync(logPath, `${new Date().toISOString()} ${message}\n`, 'utf8');
}
function readRecord() {
  try { return JSON.parse(fs.readFileSync(lockPath, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
}
function updateRecord(changes) {
  if (readRecord()?.instanceId !== instanceId) throw new Error('启动记录已被更改，请结束当前窗口后重新启动。');
  record = { ...record, ...changes };
  const pendingPath = `${lockPath}.${instanceId}.tmp`;
  fs.writeFileSync(pendingPath, JSON.stringify(record, null, 2), { flag: 'wx' });
  fs.renameSync(pendingPath, lockPath);
}
async function textRequest(url, init = {}, deadline = Date.now() + 5000) {
  const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(Math.max(1, Math.min(7000, deadline - Date.now()))) });
  const text = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}：${text.replace(/\s+/g, ' ').slice(0, 180)}`);
  return text;
}
async function ownedHealth(existing) {
  if (!Number.isSafeInteger(existing.port) || existing.port < 1 || existing.port > 65535 || typeof existing.instanceId !== 'string') return false;
  try {
    const health = JSON.parse(await textRequest(`http://127.0.0.1:${existing.port}/healthz`, {}, Date.now() + 1200));
    return health.ok === true && health.service === 'invisible-war' && health.instanceId === existing.instanceId;
  } catch { return false; }
}
function openBrowser(url) {
  if (process.env.INVISIBLE_WAR_NO_BROWSER === '1') return;
  // The URL is built from our validated local port; no command text comes from players.
  const browser = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { stdio: 'ignore', windowsHide: true });
  browser.on('error', error => { log(`打开浏览器失败：${error.message}`); console.log(`请在浏览器打开：${url}`); });
}
function showAddresses(existing) {
  console.log(`\n本机打开：${existing.localUrl}`);
  if (existing.mode === 'public') console.log(`邀请网址：${existing.publicUrl}`);
  else if (existing.lanUrls?.length) existing.lanUrls.forEach(url => console.log(`手机打开：${url}`));
  else console.log('未找到 Wi-Fi／热点的局域网地址。请连接网络后，结束本窗口并重新启动。');
}
async function acquireLock(port) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      record = { instanceId, pid: process.pid, serverPid: process.pid, mode, port, state: 'starting', localUrl: `http://localhost:${port}`, startedAt: new Date().toISOString() };
      try { fs.writeFileSync(fd, JSON.stringify(record, null, 2)); fs.fsyncSync(fd); }
      finally { fs.closeSync(fd); }
      return true;
    } catch (error) { if (error.code !== 'EEXIST') throw error; }
    let existing;
    try { existing = readRecord(); }
    catch {
      await sleep(250);
      try { existing = readRecord(); }
      catch { throw new Error(`启动记录无法读取。请先关闭所有本游戏启动窗口，再删除 ${lockPath} 后重试。`); }
    }
    if (!existing) continue;
    let owned = await ownedHealth(existing);
    if (existing.mode !== mode && (owned || alive(existing.pid))) {
      throw new Error(`这份游戏已经以${existing.mode === 'public' ? '异地' : '局域网'}方式运行。请在原启动窗口输入 Q 后回车，结束后再切换联机方式。`);
    }
    if ((!owned || existing.state !== 'running') && alive(existing.pid)) {
      console.log('检测到本游戏正在启动，等待现有入口……');
      const deadline = Date.now() + 60000;
      while ((!owned || existing.state !== 'running') && alive(existing.pid) && Date.now() < deadline) {
        await sleep(500);
        const current = readRecord();
        if (!current || current.instanceId !== existing.instanceId) break;
        existing = current;
        owned = existing.state === 'running' && await ownedHealth(existing);
      }
    }
    if (owned && existing.state === 'running') {
      console.log('游戏已经运行，请继续使用现有网址。');
      showAddresses(existing);
      openBrowser(existing.mode === 'public' ? existing.publicUrl : existing.localUrl);
      return false;
    }
    if (alive(existing.pid)) throw new Error('现有启动窗口仍在运行，但游戏没有响应。请在原窗口结束后重试；本程序不会结束其他进程。');
    // A dead owner can leave a lock after a power loss. Recheck identity before removing it.
    if (readRecord()?.instanceId === existing.instanceId && !alive(existing.pid)) fs.unlinkSync(lockPath);
  }
  throw new Error('同时有其他启动操作，请稍后再试。');
}
async function reservePort(port) {
  reservation = net.createServer(socket => socket.destroy());
  await new Promise((resolve, reject) => {
    reservation.once('error', reject);
    reservation.listen(port, '0.0.0.0', () => { reservation.removeListener('error', reject); resolve(); });
  });
}
async function closeReservation() {
  if (reservation?.listening) await new Promise(resolve => reservation.close(resolve));
  reservation = undefined;
}
function startTunnel(port, deadline) {
  const executable = path.join(root, 'runtime', 'cloudflared.exe');
  if (!fs.existsSync(executable)) throw new Error('缺少 runtime/cloudflared.exe，请重新完整解压游玩包。');
  const configPath = path.join(dataDir, 'cloudflared-empty.yml');
  fs.writeFileSync(configPath, '# 本文件由隐形战争启动器生成，隔离电脑上的其他隧道配置。\n{}\n', 'utf8');
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (/^(TUNNEL_|CLOUDFLARED_|NO_AUTOUPDATE$|NO_TLS_VERIFY$)/i.test(name)) delete env[name];
  tunnel = spawn(executable, ['tunnel', '--config', configPath, '--no-autoupdate', '--protocol', 'http2', '--metrics', '127.0.0.1:0', '--management-diagnostics=false', '--url', `http://127.0.0.1:${port}`], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  updateRecord({ tunnelPid: tunnel.pid });
  return new Promise((resolve, reject) => {
    let found = false;
    let buffer = '';
    const pendingLines = new Map();
    let lastError = '';
    const diagnostic = fallback => lastError || fallback;
    const considerErrorLine = line => {
      const trimmed = line.replace(/\x1b\[[0-9;]*m/g, '').trim();
      if (/\b(?:ERR|ERROR|FAILED|FATAL)\b|\b429\b|Tunnelstore/i.test(trimmed)) {
        const concise = trimmed.replace(/^\d{4}-\d{2}-\d{2}T\S+\s+(?:ERR|ERROR|FATAL)\s+/i, '');
        lastError = concise.length > 300 ? concise.slice(-300) : concise;
      }
    };
    const timer = setTimeout(() => reject(new Error(`60秒内未获得临时公网网址。${diagnostic('请检查互联网连接；本次未捕获到具体隧道错误。')}`)), Math.max(1, deadline - Date.now()));
    for (const stream of [tunnel.stdout, tunnel.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', chunk => {
        log(`cloudflared: ${chunk.trimEnd()}`);
        const lines = `${pendingLines.get(stream) ?? ''}${chunk}`.split(/\r\n|\n|\r/);
        pendingLines.set(stream, lines.at(-1));
        for (const line of lines) considerErrorLine(line);
        buffer = (buffer + chunk).slice(-8192);
        const match = buffer.match(/https:\/\/[a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com\b/);
        if (!found && match) { found = true; clearTimeout(timer); resolve(match[0]); }
      });
    }
    tunnel.on('error', error => { clearTimeout(timer); reject(new Error(`无法启动公网隧道：${error.message}`)); });
    tunnel.on('exit', (code, signal) => {
      clearTimeout(timer);
      for (const stream of [tunnel.stdout, tunnel.stderr]) considerErrorLine(pendingLines.get(stream) ?? '');
      const detail = diagnostic('未捕获到具体隧道错误，请查看诊断日志。');
      const error = new Error(`公网隧道已经退出（退出码 ${code ?? signal ?? '未知'}）。原因：${detail}`);
      if (!found) reject(error);
      else if (!stopping) void fail(error);
    });
  });
}
async function verifySocket(url, deadline) {
  const base = `${url}/socket.io/?EIO=4&transport=polling`;
  const headers = { Origin: url };
  const opened = await textRequest(`${base}&t=${Date.now()}`, { headers }, deadline);
  if (!opened.startsWith('0')) throw new Error('实时连接握手未返回有效数据。');
  const sid = JSON.parse(opened.slice(1)).sid;
  if (typeof sid !== 'string') throw new Error('实时连接缺少会话标识。');
  const session = `${base}&sid=${encodeURIComponent(sid)}`;
  try {
    await textRequest(session, { method: 'POST', headers: { ...headers, 'Content-Type': 'text/plain;charset=UTF-8' }, body: '40' }, deadline);
    const connected = await textRequest(session, { headers }, deadline);
    if (!connected.split('\x1e').some(packet => packet.startsWith('40'))) throw new Error('Socket.IO连接未确认。');
  } finally {
    try { await textRequest(session, { method: 'POST', headers: { ...headers, 'Content-Type': 'text/plain;charset=UTF-8' }, body: '1' }, Math.min(deadline, Date.now() + 1000)); } catch { /* It also expires automatically after a failed handshake. */ }
  }
}
async function verifyPublic(url, deadline) {
  let reason = '尚未连接';
  while (Date.now() < deadline && !stopping) {
    try {
      const page = await textRequest(`${url}/`, {}, deadline);
      if (!/<html[\s>]/i.test(page)) throw new Error('公网页面未返回游戏页面。');
      const health = JSON.parse(await textRequest(`${url}/healthz`, {}, deadline));
      if (health.instanceId !== instanceId || health.ok !== true) throw new Error('公网入口未连接到本次游戏。');
      await verifySocket(url, deadline);
      return;
    } catch (error) { reason = error.message; log(`公网检查重试：${reason}`); }
    await sleep(Math.min(1500, Math.max(0, deadline - Date.now())));
  }
  throw new Error(`公网连接检查失败：${reason}。请检查网络后重试，或改用局域网开局。`);
}
async function cleanup() {
  if (cleanupPromise) return cleanupPromise;
  stopping = true;
  cleanupPromise = (async () => {
    clearInterval(monitor);
    input?.close();
    if (tunnel && tunnel.exitCode === null && tunnel.signalCode === null) {
      await new Promise(resolve => {
        const timer = setTimeout(resolve, 4000);
        tunnel.once('exit', () => { clearTimeout(timer); resolve(); });
        tunnel.kill();
      });
    }
    await closeReservation();
    if (server) await server.close();
    try { if (readRecord()?.instanceId === instanceId) fs.unlinkSync(lockPath); }
    catch (error) { log(`移除启动记录失败：${error.message}`); }
    log('本次游戏已停止。');
  })();
  return cleanupPromise;
}
async function stop(code = 0) {
  if (stopping) return;
  console.log('\n正在保存并停止游戏……');
  try { await cleanup(); }
  catch (error) { console.error(`停止时出现错误：${error.message}`); code = 1; }
  console.log('游戏已停止。');
  process.exit(code);
}
async function fail(error) {
  if (stopping) return;
  const message = error.code === 'EADDRINUSE' ? `端口 ${record?.port ?? process.env.PORT ?? 3000} 已被其他程序占用。请先关闭占用它的程序，或设置 PORT 后重试；本程序不会结束其他进程。` : error.message;
  console.error(`\n启动／运行失败：${message}`);
  try { log(error.stack ?? message); } catch { /* Still report the original error when the disk is unavailable. */ }
  if (logPath) console.error(`诊断日志：${logPath}`);
  await stop(1);
}
function watchPublic(url) {
  let checking = false;
  let online = true;
  monitor = setInterval(async () => {
    if (checking || stopping) return;
    checking = true;
    try {
      const health = JSON.parse(await textRequest(`${url}/healthz`));
      if (health.instanceId !== instanceId) throw new Error('实例不匹配');
      if (!online) console.log('\n公网连接已恢复，请继续使用原邀请网址。');
      online = true;
    } catch (error) {
      log(`公网连接暂不可用：${error.message}`);
      if (online) console.log('\n暂时无法访问公网入口，请检查网络并保持本窗口打开。连接恢复后仍使用原网址。');
      online = false;
    } finally { checking = false; }
  }, 20000);
}
async function main() {
  if (!['lan', 'public'].includes(mode)) throw new Error('请双击“局域网开局.cmd”或“异地开局.cmd”启动游戏。');
  const portText = process.env.PORT ?? '3000';
  if (!/^\d{1,5}$/.test(portText) || Number(portText) < 1 || Number(portText) > 65535) throw new Error('PORT必须是1到65535之间的整数。');
  const port = Number(portText);
  fs.mkdirSync(dataDir, { recursive: true });
  if (!await acquireLock(port)) { if (process.connected) process.disconnect(); return; }
  const logsDir = path.join(dataDir, 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  logPath = path.join(logsDir, `launch-${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}.log`);
  log(`开始启动，模式=${mode}，端口=${port}，实例=${instanceId}`);
  console.log('\n隐形战争 · Windows便携版\n原作：isin ，R');
  console.log('停止方式：输入 Q 后回车，或按 Ctrl+C。试玩期间请保持电脑开机、不休眠。');
  input = readline.createInterface({ input: process.stdin });
  input.on('line', line => { if (line.trim().toLowerCase() === 'q') void stop(); });
  await reservePort(port);
  const deadline = Date.now() + 60000;
  let publicUrl;
  if (mode === 'public') {
    console.log('\n正在建立免费临时公网连接，最多等待约60秒……');
    publicUrl = await startTunnel(port, deadline);
  }
  process.env.ALLOWED_ORIGINS = publicUrl ?? '';
  const { createGameServer, lanUrls } = require('./server.cjs');
  if (!fs.existsSync(path.join(root, 'web', 'index.html'))) throw new Error('缺少预构建游戏页面，请重新完整解压游玩包。');
  await closeReservation();
  if (stopping) return;
  server = createGameServer({ dbPath: path.join(dataDir, 'game.sqlite'), webRoot: path.join(root, 'web'), instanceId });
  await server.listen(port, '0.0.0.0');
  if (!await ownedHealth(record)) throw new Error('本机游戏健康检查失败。');
  if (publicUrl) await verifyPublic(publicUrl, deadline);
  if (stopping) return;
  updateRecord({ state: 'running', publicUrl, lanUrls: lanUrls(server.httpServer.address(), 'localhost') });
  console.log('\n游戏已就绪。');
  showAddresses(record);
  if (publicUrl) {
    console.log('\n把邀请网址发给朋友。三位玩家都请使用这个网址进入和恢复对局。');
    console.log('临时网址只在本次运行期间有效；重新启动后可能变化，浏览器身份无法自动迁移到新网址。');
    watchPublic(publicUrl);
  } else {
    console.log('\n手机连接与电脑相同的 Wi-Fi／热点，打开上方“手机打开”地址。');
    console.log('首次出现防火墙提示时，请允许本游戏访问专用网络。');
  }
  console.log('填写昵称后创建房间，把六位房间码告诉另外两位玩家。\n');
  openBrowser(publicUrl ?? record.localUrl);
  log('启动检查已通过。');
}

process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
process.on('SIGHUP', () => void stop());
if (process.connected) process.on('message', message => { if (message?.type === 'stop') void stop(); });
process.on('uncaughtException', error => void fail(error));
process.on('unhandledRejection', error => void fail(error instanceof Error ? error : new Error(String(error))));
main().catch(fail);
