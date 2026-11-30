import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';
import type { AddressInfo } from 'node:net';

function privateIPv4(address: string): boolean {
  const parts = address.split('.').map(Number);
  return parts.length === 4 && parts.every(n => Number.isInteger(n) && n >= 0 && n <= 255)
    && (parts[0] === 10 || (parts[0] === 172 && parts[1]! >= 16 && parts[1]! <= 31) || (parts[0] === 192 && parts[1] === 168));
}

/** Share only addresses the server actually listens on; keep local addresses off public pages. */
export function lanUrls(
  listener: AddressInfo | string | null,
  hostname: string,
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces(),
): string[] {
  if (!listener || typeof listener === 'string') return [];
  const wildcard = listener.address === '0.0.0.0' || listener.address === '::';
  const addresses = [...new Set(Object.entries(interfaces).flatMap(([name, entries]) => {
    if (/vEthernet|WSL|Loopback|Docker|VirtualBox|VMware/i.test(name)) return [];
    return (entries ?? []).filter(entry => entry.family === 'IPv4' && !entry.internal && privateIPv4(entry.address)
      && (wildcard || listener.address === entry.address)).map(entry => entry.address);
  }))];
  const localPage = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname.toLowerCase()) || addresses.includes(hostname);
  return localPage ? addresses.map(address => `http://${address}:${listener.port}`) : [];
}
