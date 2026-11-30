import {mkdir, unlink} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createGameServer} from '../dist/server/server/app.js';

const directory = fileURLToPath(new URL('../tmp/', import.meta.url));
await mkdir(directory, {recursive: true});
const database = fileURLToPath(new URL('../tmp/browser-test.sqlite', import.meta.url));
for (const suffix of ['', '-wal', '-shm']) {
  try { await unlink(database + suffix); } catch (error) { if (error.code !== 'ENOENT') throw error; }
}
const server = createGameServer({dbPath: database});
await server.listen(3101, '0.0.0.0');
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void server.close().then(() => process.exit(0)));
