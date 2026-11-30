import { createGameServer } from './app.js';
import { lanUrls } from './lan.js';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer from 1 to 65535');
const server = createGameServer();
await server.listen(port, process.env.HOST ?? '0.0.0.0');
console.log(`隐形战争正在端口 ${port} 运行`);
console.log(`电脑入口：http://localhost:${port}`);
const urls = lanUrls(server.httpServer.address(), 'localhost');
if (urls.length) {
  console.log('手机与电脑连接同一 Wi-Fi 或同一热点，在手机浏览器打开：');
  for (const url of urls) console.log(`  ${url}`);
} else console.log('未发现可用的局域网 IPv4 地址，请连接 Wi-Fi 或热点后重新启动。');
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void server.close().then(() => process.exit(0)); });
