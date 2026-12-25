
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function loadTrainBundle() {
  const htmlPath = path.join(ROOT, 'dist/train.html');
  if (!fs.existsSync(htmlPath)) {
    throw new Error('缺少 dist/train.html —— 请先运行 pnpm build（CI 与容器均先 build 后 test）');
  }
  const html = fs.readFileSync(htmlPath, 'utf8');
  const m = html.match(/<script type="module" crossorigin src="(\/assets\/train\/train-[A-Za-z0-9_-]+\.js)"><\/script>/);
  if (!m) throw new Error('dist/train.html 未找到注入的带 hash train module script');
  const bundlePath = path.join(ROOT, 'dist', m[1].replace(/^\//, ''));
  if (!fs.existsSync(bundlePath)) throw new Error('bundle 文件不存在: ' + m[1]);
  const code = fs.readFileSync(bundlePath, 'utf8');
  return { html, src: m[1], bundlePath, code };
}

export function trainHtmlWithoutScripts(html) {
  return html.replace(/<script(?:\s[^>]*)?>[\s\S]*?<\/script>/gi, '');
}

export function readTrainSources() {
  const dir = path.join(ROOT, 'src/train');
  return fs.readdirSync(dir).filter((f) => f.endsWith('.ts')).sort()
    .map((f) => '\n/* === src/train/' + f + ' === */\n' + fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
}
