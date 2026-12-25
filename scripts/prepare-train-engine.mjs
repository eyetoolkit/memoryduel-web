import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const manifestPath = path.join(distDir, '.vite', 'manifest.json');
if (!fs.existsSync(manifestPath)) throw new Error('[train-engine] missing dist/.vite/manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const key = 'src/train/main.ts';
let entry = manifest[key];
if (!entry) {
  entry = Object.values(manifest).find((v) => v && (v.src === key || String(v.file || '').startsWith('assets/train/train-')));
}
if (!entry || !entry.isEntry || !/^assets\/train\/train-[A-Za-z0-9_-]+\.js$/.test(entry.file)) {
  throw new Error('[train-engine] unexpected trainEngine manifest entry: ' + JSON.stringify(entry));
}
if (Array.isArray(entry.imports) && entry.imports.length > 0) {
  throw new Error('[train-engine] train engine must be a single self-contained chunk, imports=' + JSON.stringify(entry.imports));
}
const bundlePath = path.join(distDir, entry.file);
if (!fs.existsSync(bundlePath)) throw new Error('[train-engine] bundle missing: ' + entry.file);
const code = fs.readFileSync(bundlePath, 'utf8');
if (/\bfrom\s*["']\.\.?\//.test(code) || /\bimport\s*["']\.\.?\//.test(code)) {
  throw new Error('[train-engine] bundle contains unbundled relative import');
}
const htmlPath = path.join(distDir, 'train.html');
let html = fs.readFileSync(htmlPath, 'utf8').replace(/\r\n/g, '\n');
const placeholder = '<!-- TRAIN_ENGINE_MODULE -->';
if (!html.includes(placeholder)) throw new Error('[train-engine] placeholder missing in dist/train.html');
const tag = '<script type="module" crossorigin src="/' + entry.file + '"></script>';
html = html.replace(placeholder, tag);
fs.writeFileSync(htmlPath, html, 'utf8');
console.log('[train-engine] injected ' + tag + ' (bundle ' + Buffer.byteLength(code) + ' bytes)');
