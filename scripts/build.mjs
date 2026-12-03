// Builds the extension into dist/.
// Content scripts cannot be ES modules, so each entry is bundled on its own:
//   content.js    – one self-contained IIFE (CSS inlined into it)
//   background.js – one self-contained module for the service worker
//   options.html  – a normal Vite page build
import { build } from 'vite';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const outDir = resolve(root, 'dist');
const common = { configFile: false, logLevel: 'warn', root };

const script = (entry, fileName, format) => ({
  ...common,
  publicDir: false,
  build: {
    outDir,
    emptyOutDir: false,
    minify: false, // keeps the shipped code reviewable; it is small anyway
    target: 'chrome116',
    lib: { entry: resolve(root, entry), formats: [format], name: 'ActionsLens', fileName: () => fileName },
  },
});

await build({
  ...common,
  root: resolve(root, 'src/options'),
  base: './',
  publicDir: resolve(root, 'public'),
  build: {
    outDir,
    emptyOutDir: true,
    target: 'chrome116',
    modulePreload: false,
    rollupOptions: { input: resolve(root, 'src/options/options.html') },
  },
});
await build(script('src/content/index.ts', 'content.js', 'iife'));
await build(script('src/background/index.ts', 'background.js', 'es'));
console.log('Built extension into dist/');
