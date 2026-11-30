import test from 'node:test';
import assert from 'node:assert/strict';
import type { NetworkInterfaceInfo } from 'node:os';
import { get } from 'node:http';
import { lanUrls } from '../src/server/lan.js';
import { createGameServer } from '../src/server/app.js';

function ipv4(address: string, internal = false): NetworkInterfaceInfo {
  return { address, internal, family: 'IPv4', netmask: '255.255.255.0', mac: '00:00:00:00:00:00', cidr: `${address}/24` };
}
const interfaces = {
  WLAN: [ipv4('192.168.10.8'), ipv4('192.168.10.8')],
  '本地连接* 11': [ipv4('192.168.137.1')],
  Ethernet: [ipv4('10.0.0.8'), ipv4('172.16.0.8')],
  'vEthernet (WSL)': [ipv4('172.21.48.1')],
  Loopback: [ipv4('127.0.0.1', true)],
  Other: [ipv4('203.0.113.5'), ipv4('169.254.1.2'), ipv4('172.32.0.1')],
};
const listener = { address: '0.0.0.0', family: 'IPv4', port: 3000 };

test('LAN invitations include Wi-Fi, Ethernet and hotspot addresses, without duplicates or virtual adapters', () => {
  assert.deepEqual(lanUrls(listener, 'localhost', interfaces), [
    'http://192.168.10.8:3000', 'http://192.168.137.1:3000', 'http://10.0.0.8:3000', 'http://172.16.0.8:3000',
  ]);
  assert.deepEqual(lanUrls(listener, '192.168.10.8', interfaces), lanUrls(listener, 'localhost', interfaces));
});

test('loopback-only and specific-interface listeners never advertise unreachable addresses', () => {
  assert.deepEqual(lanUrls({ ...listener, address: '127.0.0.1' }, 'localhost', interfaces), []);
  assert.deepEqual(lanUrls({ ...listener, address: '192.168.10.8', port: 4567 }, 'localhost', interfaces), ['http://192.168.10.8:4567']);
  assert.deepEqual(lanUrls(null, 'localhost', interfaces), []);
  assert.deepEqual(lanUrls(listener, 'localhost', {}), []);
});

test('public domain requests cannot discover local network addresses', () => {
  for (const hostname of ['example.com', 'example-tunnel.trycloudflare.com', '192.168.99.99']) {
    assert.deepEqual(lanUrls(listener, hostname, interfaces), []);
  }
});

test('LAN discovery endpoint identifies the game, disables caching and hides addresses on public hosts', async t => {
  const server = createGameServer({ dbPath: ':memory:' });
  t.after(() => server.close());
  const port = await server.listen(0, '0.0.0.0');
  const base = `http://127.0.0.1:${port}`;
  assert.deepEqual(await (await fetch(`${base}/healthz`)).json(), { ok: true, service: 'invisible-war' });
  const response = await fetch(`${base}/api/lan`);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { urls: lanUrls(server.httpServer.address(), 'localhost') });
  const publicBody = await new Promise<string>((resolve, reject) => {
    get(`${base}/api/lan`, { headers: { host: 'example.com' } }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve(body));
      response.on('error', reject);
    }).on('error', reject);
  });
  assert.deepEqual(JSON.parse(publicBody), { urls: [] });
});
