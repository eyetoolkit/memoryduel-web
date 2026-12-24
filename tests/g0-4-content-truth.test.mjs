/**
 * G0-4 · 文案真实性、题库分层计数、/how-to-play/ 规范页与金币降级契约守卫
 * ────────────────────────────────────────────────────────────────
 * 本测试直接读 public/quiz/*\/index.html 的 qz-data 重新计算题数分布，
 * 首页与玩法页的「18 个 20–24 题 + 151 个 15 题 + 5 个 11–13 题」必须与真实产物一致，
 * 避免后续主题增删后文案再次悄悄失真。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'https://www.memoryduel.com';
const LANGS = ['en', 'zh', 'ja', 'de', 'es', 'fr'];
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function quizDistribution() {
  const dirs = fs.readdirSync(path.join(ROOT, 'public/quiz'))
    .filter((d) => fs.existsSync(path.join(ROOT, 'public/quiz', d, 'index.html')));
  const buckets = { deep: 0, mid15: 0, small: 0, other: [] };
  let qzPages = 0;
  for (const d of dirs) {
    const html = read(`public/quiz/${d}/index.html`);
    const m = html.match(/id="qz-data"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) continue; // 8 个分类索引页没有 qz-data，不计入 174 个专题测验
    qzPages++;
    const n = JSON.parse(m[1]).q.length;
    if (n >= 20 && n <= 24) buckets.deep++;
    else if (n === 15) buckets.mid15++;
    else if (n >= 11 && n <= 13) buckets.small++;
    else buckets.other.push(`${d}:${n}`);
  }
  return { qzPages, ...buckets };
}

test('题库分层计数实测：174 专题 = 18×(20–24) + 151×15 + 5×(11–13)，与首页及玩法页文案一致', () => {
  const dist = quizDistribution();
  assert.equal(dist.qzPages, 174, '含 qz-data 的英文专题页应为 174');
  assert.equal(dist.deep, 18);
  assert.equal(dist.mid15, 151);
  assert.equal(dist.small, 5);
  assert.deepEqual(dist.other, [], `出现未归类的题数：${dist.other.join(', ')}`);

  const home = read('index.html');
  const howto = read('public/how-to-play/index.html');
  assert.ok(home.includes('home_v4.quiz_sub') && home.includes('18 hand-checked deep-dives of 20–24'));
  assert.ok(howto.includes('151 with 15 questions and 5 with 11–13'));
  for (const l of LANGS) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    assert.ok(d.home_v4.quiz_sub.includes('174'), `${l} quiz_sub 缺 174`);
    assert.ok(d.howto.topics_body.includes('18'), `${l} topics_body 缺 18`);
    assert.ok(!/20 to 24 questions each|每页都是 ?20|20〜24問ずつ/.test(d.home_v4.quiz_sub), `${l} 仍一刀切写全部 20–24 题`);
  }
});

test('首页题库数静态兜底与文案对齐 7.1 万英文 / 41 万+ 六语口径，无 66,000 残留', () => {
  const home = read('index.html');
  assert.ok(!home.includes('66,000'), '首页仍有 66,000 旧口径');
  assert.ok(home.includes('<strong id="arQuestionCount">71,000<span>+</span></strong>'), '首页静态题数兜底不是 71,000+');
  const llms = read('public/llms.txt') + read('public/llms-full.txt');
  assert.ok(!llms.includes('39.7 万'), 'llms 仍写旧 39.7 万');
});

test('/how-to-play/ 规范页：canonical、7 条 hreflang、字典预渲染键齐全', () => {
  const html = read('public/how-to-play/index.html');
  assert.ok(html.includes(`rel="canonical" href="${ORIGIN}/how-to-play/"`));
  assert.equal((html.match(/hreflang="/g) || []).length, 7);
  assert.ok(!html.includes('/how-to-play/memory-match'), '新页仍引用旧 URL');
  assert.ok(html.includes('5 to 15 points') && html.includes('10 to 30 points') && html.includes('150 points'), '两张计分表数值缺失');
  assert.ok(!html.includes('172 topic') && !html.includes('final question scores double, so'), '残留 172 或末题双倍混写');

  const keys = new Set();
  for (const m of html.matchAll(/data-i18n="([^"]+)"/g)) keys.add(m[1]);
  for (const m of html.matchAll(/data-cta-i18n="([^"]+)"/g)) keys.add(m[1]);
  for (const l of LANGS) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    for (const k of keys) {
      const v = k.split('.').reduce((o, p) => (o == null ? undefined : o[p]), d);
      assert.ok(typeof v === 'string' && v.length > 0, `${l} 字典缺键 ${k}`);
    }
  }
  assert.ok(!fs.existsSync(path.join(ROOT, 'public/how-to-play/memory-match/index.html')), '旧模板源文件应已移除');
});

test('301 收敛：旧 how-to-play 路径（含五语前缀与 /en/）均指向 /how-to-play/ 且位于 /en/* 之前', () => {
  const red = read('public/_redirects');
  const enStarLine = /^\/en\/\*\s+\/:splat\s+301\s*$/m.exec(red);
  const enStarPos = enStarLine ? enStarLine.index : -1;
  assert.ok(enStarPos > 0);
  for (const p of ['/how-to-play/memory-match', '/how-to-play/memory-match/', '/zh/how-to-play/memory-match/', '/ja/how-to-play/memory-match/', '/de/how-to-play/memory-match/', '/es/how-to-play/memory-match/', '/fr/how-to-play/memory-match/', '/how-to-play']) {
    const m = red.match(new RegExp(`^${p.replace(/\//g, '\\/')}\\s+(\\S+)\\s+301\\s*$`, 'm'));
    assert.ok(m, `_redirects 缺 ${p} 的 301`);
    assert.ok(m[1].endsWith('/how-to-play/'), `${p} 跳转目标不是 /how-to-play/`);
    assert.ok(red.indexOf(m[0]) < enStarPos, `${p} 规则位于 /en/* 之后，会被先剥语言前缀`);
  }
  const sm = read('public/sitemap.xml');
  assert.ok(sm.includes(`<loc>${ORIGIN}/how-to-play/</loc>`), 'sitemap 未收录 /how-to-play/');
  assert.ok(!sm.includes('how-to-play/memory-match'), 'sitemap 仍含旧重定向 URL');
});

test('全站 G0-4 范围内无矛盾承诺残留：all-time no weekly reset / 金币会员暗示 / 首页注释残留', () => {
  const home = read('index.html');
  assert.ok(!home.includes('eight topics are fixed') && !home.includes('八个主题是固定的'), '首页仍残留构建说明注释块');
  assert.ok(!/home_v3\.rank_sub[^>]*>[^<]*all-time/.test(home), '首页 rank_sub 仍写 all-time 不重置');
  assert.ok(!/data-i18n="home_v2\.eco_sub_earn"[^>]*>[^<]*Earn coins/.test(home), '首页 eco_sub 仍写 Earn coins');
  assert.ok(!/href="\/how-to-play\/memory-match/.test(home), '首页页脚仍链接旧玩法 URL');
  assert.ok(home.includes('id="lbBoardLabel"'), '首页榜单标签容器缺失');

  const dailyHtml = read('public/daily/index.html');
  const en = JSON.parse(read('public/i18n/en.json'));
  assert.ok(en.daily.rule4.includes('5–15 points') && en.daily.rule4.includes('150'), 'daily.rule4 未改为真实计分');
  assert.ok(!dailyHtml.includes('pays 15&ndash;60 coins') && !dailyHtml.includes('Earn coins.</b>'), 'daily 页仍有旧金币承诺');

  for (const l of ['zh', 'ja', 'de', 'es', 'fr']) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    assert.notEqual(d.home_v3.rank_sub, en.home_v3.rank_sub, `${l} rank_sub 未翻译`);
    assert.notEqual(d.daily.rule4, en.daily.rule4, `${l} daily.rule4 未翻译`);
  }
});

test('首页榜单预览：优先周榜接口、回退 rating 榜、只读缓存会话不新建 session', () => {
  const ts = read('src/pages/home.ts');
  assert.ok(ts.includes('/api/md/leaderboard/weekly?scope=global&limit=6'), 'home.ts 未接入周榜预览');
  assert.ok(ts.includes('readCachedSession()'), 'home.ts 未使用只读会话读取');
  assert.ok(!ts.includes("fetch('/api/md/session'"), 'home.ts 仍在为访客新建 session');
});

test('双大厅心智一致：/play/ 与房码大厅互链并带玩法说明入口，/play/ 不为访客新建 session', () => {
  const play = read('public/play/index.html');
  const lobby = read('games/knowledge-duel/lobby/index.html');
  assert.ok(play.includes('href="/games/knowledge-duel/lobby/"') && play.includes('play.nav_full'), '/play/ 缺完整大厅入口');
  assert.ok(lobby.includes('href="/play/"') && lobby.includes('play.nav_quick'), '完整大厅缺快速开局视图入口');
  assert.ok(play.includes('href="/how-to-play/"') && lobby.includes('href="/how-to-play/"'), '两页均需有 /how-to-play/ 入口');
  assert.ok(!play.includes('/api/md/session'), '/play/ 仍在请求 session 接口');
});
