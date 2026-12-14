import {readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import react from '@vitejs/plugin-react';
import {build} from 'vite';

// Use the real board in a single file that also works with file:// and no server.
const buildOutput = await build({
  configFile: false,
  plugins: [react()],
  define: {'process.env.NODE_ENV': '"production"'},
  build: {
    write: false,
    license: {fileName: 'licenses.json'},
    lib: {entry: resolve('src/preview/main.tsx'), formats: ['iife'], name: 'SandboxPreview', cssFileName: 'offline'},
    rollupOptions: {output: {inlineDynamicImports: true}},
  },
});
const files = [buildOutput].flat().flatMap(output => output.output);
const script = files.find(file => file.type === 'chunk').code;
if (!script.includes('base64,Z2xURg')) throw new Error('The preview is missing its embedded GLB.');
const style = files.find(file => file.fileName.endsWith('.css')).source;
const licenses = JSON.parse(files.find(file => file.fileName === 'licenses.json').source);
const notices = await Promise.all(['NOTICE', 'LICENSE', 'portable/third-party/kaykit-medieval-LICENSE.txt']
  .map(file => readFile(file, 'utf8')));
for (const item of licenses) {
  const id = `${item.name}@${item.version}`;
  if (id === '@react-three/fiber@9.8.2') item.text ??= await readFile('portable/third-party/react-three-fiber-9.8.2-LICENSE.txt', 'utf8');
  if (!item.text) throw new Error(`Missing license for ${id}`);
  notices.push(`${id}\n${item.text}`);
}
const escapeScript = text => text.replace(/<\/script/gi, '<\\/script');
const content = `<!doctype html>
<html lang="zh-CN"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#101514"><title>隐形战争 · 3D 沙盘预览</title>
<style>${style}</style></head><body><div id="root"></div>
<script type="text/plain" id="licenses">${escapeScript(notices.join('\n\n'))}</script>
<script>${escapeScript(script)}</script></body></html>`;
await writeFile('3D沙盘预览.html', content);
console.log(`Created 3D沙盘预览.html (${Buffer.byteLength(content)} bytes)`);
