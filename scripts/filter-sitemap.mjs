import { readFile, writeFile, access } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

/**
 * 让首页 index.html 的 data-stage 成为唯一真相源：
 * 生产构建时，从 sitemap.xml 中移除未上线（非 live）游戏的条目，
 * 避免搜索引擎抓到 404 死链。测试构建保留全部条目。
 */
if (process.env.VITE_SHOW_BETA === '1') {
  console.log('[sitemap] 测试构建，保留全部条目');
  process.exit(0);
}

const html = await readFile(resolve(root, 'index.html'), 'utf8');
// 首页的游戏入口一律指向 `/games/<id>/lobby/`，所以这里必须同时接受
// 根目录型与 lobby 型 href，否则 live 集合恒为空、已上线游戏被误判为未上线
// 而从 sitemap 中移除（2026-10-17 修复，与 boardduel 同源逻辑对齐）。
const live = new Set(
  [...html.matchAll(/href="\/games\/([a-z0-9-]+)\/(?:lobby\/)?"\s+data-stage="live"/g)].map(
    (m) => m[1],
  ),
);

const sitemapPath = resolve(root, 'dist', 'sitemap.xml');
const xml = await readFile(sitemapPath, 'utf8');
const removed = [];

let out = xml.replace(/<url>[\s\S]*?<\/url>\s*/g, (block) => {
  const m = block.match(/<loc>[^<]*\/games\/([a-z0-9-]+)\//);
  if (m && !live.has(m[1])) {
    removed.push(m[1]);
    return '';
  }
  return block;
});

/* 2026-11-04：以前 lastmod 是静态快照（9-11 / 10-22），11-04 大改版后
   搜索引擎没有重抓信号。构建时统一写当天，让每次发布都能被及时重抓。
   注意这不是「假装每天更新」：只有真的产生新部署才会跑这个脚本。 */
const today = new Date().toISOString().slice(0, 10);
out = out.replace(/<lastmod>[\d-]+<\/lastmod>/g, `<lastmod>${today}</lastmod>`);

await writeFile(sitemapPath, out, 'utf8');
console.log('[sitemap] lastmod=' + today + (removed.length ? ' | 已移除未上线游戏: ' + removed.join(', ') : ' | 无需移除'));

/* ─────────────────────────────────────────────────────────────────────
   Q1（2026-12-17）：sitemap 本地校验模式。
   逐条把 sitemap 的 <loc> 映射到 dist 产物，缺文件则 exit(1) 让 build-gate
   拦下——避免「sitemap 有 /quiz/tech/ 但产物 404」这类死链再次溜到线上。
   触发：命令行 --validate 或环境变量 SITEMAP_VALIDATE=1。
   只在生产构建生效（测试构建上面已 exit(0)）。
   映射规则（CF Pages pretty-URL：/x/ → dist/x/index.html；/x → dist/x.html）：
     · 域名根 https://www.memoryduel.com/        → dist/index.html
     · 以 / 结尾 /quiz/tech/                     → dist/quiz/tech/index.html
     · 无尾斜杠 /train /battle                   → dist/train.html
     · 语言页 /de/quiz/xxx/                      → dist/de/quiz/xxx/index.html
     · /j/* 短链、/games/color-recall* 等 301 由 _redirects 处理 → 跳过
   ───────────────────────────────────────────────────────────────────── */
const VALIDATE = process.argv.includes('--validate') || process.env.SITEMAP_VALIDATE === '1';
if (VALIDATE) {
  const distDir = resolve(root, 'dist');
  const maps = [
    { file: 'sitemap.xml', path: resolve(distDir, 'sitemap.xml') },
    { file: 'sitemap-quiz.xml', path: resolve(distDir, 'sitemap-quiz.xml') },
    { file: 'sitemap-daily.xml', path: resolve(distDir, 'sitemap-daily.xml') },
  ];
  // 这些路径由 _redirects / Worker 接管，或本来就是无文件的虚拟路由，不做产物校验。
  const SKIP = [
    /\/j\//,                    // 邀请短链 302
    /\/games\/color-recall/, /\/games\/daily-challenge/, /\/games\/emoji-ghost/,
    /\/games\/number-recall/, /\/games\/sequence-memory/, /\/games\/chimp-test/, /\/games\/word-recall/,
  ];

  async function exists(p) {
    try { await access(p); return true; } catch { return false; }
  }

  function locToCandidate(distRel) {
    if (!distRel || distRel === '' || distRel === '/') return 'index.html';
    if (distRel.endsWith('/')) return join(distRel, 'index.html');
    return distRel + '.html';
  }

  let checked = 0;
  const dead = [];
  for (const { file, path: sitemapFile } of maps) {
    if (!(await exists(sitemapFile))) {
      dead.push(`${file}: 文件不存在`);
      continue;
    }
    const content = await readFile(sitemapFile, 'utf8');
    const locs = [...content.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    for (const loc of locs) {
      if (SKIP.some((re) => re.test(loc))) continue;
      let url;
      try { url = new URL(loc); } catch { dead.push(`${file}: 非法 URL ${loc}`); continue; }
      // 只校验本站域名，外链跳过
      if (!/memoryduel\.com$/.test(url.hostname)) continue;
      const cand = locToCandidate(url.pathname.replace(/^\//, ''));
      checked++;
      if (!(await exists(resolve(distDir, cand)))) {
        // 尾斜杠页有时产物是同名 .html（pretty-URL 反向），再兜一次
        const alt = url.pathname.replace(/\/$/, '') + '.html';
        if (await exists(resolve(distDir, alt.replace(/^\//, '')))) continue;
        dead.push(`${file}: ${url.pathname} → 无产物 (${cand})`);
      }
    }
  }

  if (dead.length) {
    console.error(`[sitemap:validate] 校验失败，${dead.length} 条死链（共检查 ${checked} 个 <loc>）：`);
    for (const d of dead.slice(0, 40)) console.error('  - ' + d);
    process.exit(1);
  }
  console.log(`[sitemap:validate] 通过，${checked} 个 <loc> 均有对应产物`);
}
