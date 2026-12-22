/**
 * P1-1 阶段 B 契约测试：精写文案 → 精选页级 topic 页
 * 守卫：文案数据六语完整、生成器消费路径、英文页升级、
 *       完整区块（多段 intro / covers / faq / FAQPage JSON-LD）、无占位符残留。
 * 数据驱动：自动发现 data/quiz-topic-copy/*.json，新增批次无需改测试。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const LANGS = ['en', 'de', 'es', 'fr', 'zh', 'ja'];
const COPY_DIR = 'data/quiz-topic-copy';

const SLUGS = fs.readdirSync(path.join(root, COPY_DIR))
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace(/\.json$/, ''))
  .sort();
assert.ok(SLUGS.length >= 3, '精写文案至少应含 3 个试点 topic');
for (const p of ['festival', 'internet', 'video-games']) {
  assert.ok(SLUGS.includes(p), `缺少试点 topic ${p}`);
}

// 1) 生成器必须消费精写文案目录、渲染 FAQPage、升级英文页
const gen = read('scripts/quiz/gen-topic-locales.mjs');
assert.ok(gen.includes('data/quiz-topic-copy'), '生成器应读取精写文案目录');
assert.ok(gen.includes("'FAQPage'"), '生成器应输出 FAQPage JSON-LD');
assert.ok(gen.includes('upgradeEnglish'), '生成器应升级英文页');
assert.ok(gen.includes('PLAY_HEADING') && gen.includes('JUMP_COVERS') && gen.includes('JUMP_FAQ'), '精写区 UI 标签缺失');
assert.ok(gen.includes('qz-covers') && gen.includes('qz-faq'), '精写区 CSS 类未使用');

// 2) 文案数据六语、字段齐全
for (const slug of SLUGS) {
  const data = JSON.parse(read(`${COPY_DIR}/${slug}.json`));
  assert.equal(data.slug, slug, `${slug} slug 不符`);
  for (const lang of LANGS) {
    const c = data.copy[lang];
    assert.ok(c, `${slug}/${lang} 缺文案`);
    for (const k of ['title', 'desc', 'eyebrow', 'crumb', 'h1', 'coversTitle', 'faqTitle']) {
      assert.ok(typeof c[k] === 'string' && c[k].length > 0, `${slug}/${lang} 缺 ${k}`);
    }
    assert.ok(c.title.includes('{n}'), `${slug}/${lang} title 应含 {n} 占位`);
    assert.ok(c.desc.includes('{n}'), `${slug}/${lang} desc 应含 {n} 占位`);
    assert.ok(Array.isArray(c.intro) && c.intro.length >= 3, `${slug}/${lang} intro 段落不足`);
    assert.ok(c.intro.every((p) => p.length >= 40), `${slug}/${lang} intro 段落过短`);
    assert.ok(Array.isArray(c.coversProse) && c.coversProse.length >= 2, `${slug}/${lang} coversProse 不足`);
    assert.ok(Array.isArray(c.covers) && c.covers.length >= 5, `${slug}/${lang} covers 不足 5 条`);
    assert.ok(Array.isArray(c.faq) && c.faq.length >= 4, `${slug}/${lang} faq 不足 4 条`);
    for (const [q, a] of c.faq) {
      assert.ok(q.length >= 6 && a.length >= 20, `${slug}/${lang} FAQ 过短`);
    }
  }
}

// 3) 无混语占位符残留（各语正文不应出现调试标记或另一语种的连接词）
const BAD = [/_history/, /neither lesen/, /Mincrafts/, /outer space 玩/, /\{n\}\}/];
for (const slug of SLUGS) {
  const raw = read(`${COPY_DIR}/${slug}.json`);
  for (const re of BAD) assert.ok(!re.test(raw), `${slug} 残留 ${re}`);
}

// 4) 本地化页 + 英文页均已升级为精选页结构（按实际生成的页面检查）
const pagePath = (lang, slug) => (lang === 'en'
  ? path.join(root, 'public', 'quiz', slug, 'index.html')
  : path.join(root, 'public', lang, 'quiz', slug, 'index.html'));

let checkedPages = 0;
for (const slug of SLUGS) {
  let localized = 0;
  for (const lang of LANGS) {
    const f = pagePath(lang, slug);
    if (!fs.existsSync(f)) {
      assert.notEqual(lang, 'en', `${slug} 缺英文页`);
      continue;
    }
    if (lang !== 'en') localized += 1;
    checkedPages += 1;
    const h = read(path.relative(root, f));
    assert.ok(h.includes('id="covers"'), `${lang}/${slug} 缺 covers 区块`);
    assert.ok(h.includes('id="faq"'), `${lang}/${slug} 缺 faq 区块`);
    assert.ok((h.match(/class="qz-lead"/g) || []).length >= 3, `${lang}/${slug} intro 段落不足`);
    assert.ok((h.match(/<dt>/g) || []).length >= 4, `${lang}/${slug} FAQ 条目不足`);
    assert.ok(h.includes('"@type":"FAQPage"'), `${lang}/${slug} 缺 FAQPage JSON-LD`);
    const ld = JSON.parse(h.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    const faqNode = ld['@graph'].find((x) => x['@type'] === 'FAQPage');
    assert.ok(faqNode && faqNode.mainEntity.length >= 4, `${lang}/${slug} FAQPage mainEntity 不足`);
    const dtCount = (h.match(/<dt>/g) || []).length;
    assert.equal(dtCount, faqNode.mainEntity.length, `${lang}/${slug} FAQ 可见内容与 JSON-LD 不一致`);
  }
  assert.ok(localized >= 1, `${slug} 未生成任何本地化页`);
}

// 5) title/desc 已套用精写文案（{n} 已替换为真实题数），非模板句
for (const lang of LANGS) {
  for (const slug of SLUGS) {
    const f = pagePath(lang, slug);
    if (!fs.existsSync(f)) continue;
    const h = read(path.relative(root, f));
    assert.ok(!h.includes('{n}'), `${lang}/${slug} 残留 {n} 占位`);
    const title = h.match(/<title>([\s\S]*?)<\/title>/)[1];
    assert.ok(!title.includes('Questions with Answers | MemoryDuel') || lang === 'en',
      `${lang}/${slug} 似乎仍是阶段 A 模板 title`);
  }
}

console.log(`topic-copy contract: all checks passed (${SLUGS.length} topics · ${checkedPages} pages)`);
