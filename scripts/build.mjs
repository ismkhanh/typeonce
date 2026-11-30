// Builds the extension into dist/. Run: npm run build (or npm run watch).
import * as esbuild from 'esbuild';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const dist = resolve(root, 'dist');
const watch = process.argv.includes('--watch');

// Firebase config lives in typeonce.config.json (git-ignored). Copy the example to start.
const configPath = resolve(root, 'typeonce.config.json');
let config = null;
if (existsSync(configPath)) {
  config = JSON.parse(readFileSync(configPath, 'utf8'));
} else {
  console.warn('\n[typeonce] No typeonce.config.json found. The build works, but AI calls will fail.');
  console.warn('[typeonce] Copy typeonce.config.example.json to typeonce.config.json and fill it in.\n');
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(resolve(root, 'static'), dist, { recursive: true });
cpSync(
  resolve(root, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),
  resolve(dist, 'pdf.worker.min.mjs'),
);

const define = {
  __TYPEONCE_CONFIG__: JSON.stringify(config),
};

const common = {
  bundle: true,
  target: 'chrome139',
  sourcemap: watch ? 'inline' : false,
  minify: !watch,
  define,
  logLevel: 'info',
  legalComments: 'none',
};

const builds = [
  { ...common, entryPoints: { background: 'src/background/index.ts' }, format: 'esm', outdir: dist },
  { ...common, entryPoints: { offscreen: 'src/offscreen/index.ts' }, format: 'esm', outdir: dist },
  { ...common, entryPoints: { sidepanel: 'src/sidepanel/index.ts' }, format: 'esm', outdir: dist },
  // Content scripts cannot be ES modules, so this one is an IIFE.
  { ...common, entryPoints: { content: 'src/content/index.ts' }, format: 'iife', outdir: dist },
];

if (watch) {
  for (const b of builds) {
    const ctx = await esbuild.context(b);
    await ctx.watch();
  }
  console.log('[typeonce] Watching for changes. Reload the extension in chrome://extensions after each build.');
} else {
  await Promise.all(builds.map((b) => esbuild.build(b)));
  console.log('[typeonce] Built to dist/. Load it in chrome://extensions with "Load unpacked".');
}
