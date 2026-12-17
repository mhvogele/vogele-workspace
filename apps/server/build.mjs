// Bündelt den Server mit allen Modulen in eine Datei (dist/server.js).
// Fremdpakete bleiben in node_modules, nur eigener Code wird gebündelt.
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const root = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url)));
await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/server.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  external: Object.keys(root.dependencies ?? {}),
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  define: { 'process.env.VW_BUILD_VERSION': JSON.stringify(root.version) }
});
console.log('Server gebaut: apps/server/dist/server.js');
