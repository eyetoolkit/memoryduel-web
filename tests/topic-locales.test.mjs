/**
 * P1-1 阶段 A 契约测试：多语 topic 页生成器
 * 守卫：题目映射逻辑、缺语跳过、UI 字典完整、生成器接线（不联网、不写库）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const LANGS = ['de', 'es', 'fr', 'zh', 'ja'];

// 1) 生成脚本存在且只读（不含 D1 写操作 / fetch 调用）
const gen = read('scripts/quiz/gen-topic-locales.mjs');
assert.ok(gen.includes('gen-topic-locales'), '生成器标识缺失');
assert.ok(!/fetch\(|https?:\/\/api\.cloudflare/.test(gen), '生成器不应联网（语料由 fetch-corpus-l10n 预拉）');
assert.ok(!/UPDATE |INSERT |DELETE FROM/.test(gen), '生成器不应写库');
assert.ok(gen.includes('--dry-run'), '应支持 --dry-run');

// 2) 拉语料脚本只读、参数化、确定性排序
const fetch = read('scripts/quiz/fetch-corpus-l10n.mjs');
assert.ok(fetch.includes('ORDER BY logic_id ASC'), '同题干映射须确定性排序，保证重跑字节一致');
assert.ok(fetch.includes('quiz-money'), '应跳过精选页（已有独立多语版本）');
assert.ok(/chunks\(enQuestions, \d+\)/.test(fetch), '题干查询须分批（D1 变量上限）');
assert.ok(!/UPDATE |INSERT |DELETE FROM/.test(fetch), '拉语料脚本不应写库');

// 3) UI 字典 5 语齐全（关键键）
for (const lang of LANGS) {
  assert.ok(gen.includes(`${lang}: {`), `生成器 UI 字典缺 ${lang}`);
}
for (const key of ['htmlLang', 'ogLocale', 'answerLabel', 'statsQuestions', 'metaUpdated', 'lead', 'desc']) {
  assert.ok(gen.includes(key), `UI 字典缺键 ${key}`);
}

// 4) 试点页已生成：结构、题目映射、hreflang、JSON-LD
const PILOT = ['festival', 'internet', 'video-games'];
for (const lang of LANGS) {
  for (const slug of PILOT) {
    const f = path.join(root, 'public', lang, 'quiz', slug, 'index.html');
    assert.ok(fs.existsSync(f), `缺 ${lang}/${slug} 页`);
    const h = fs.readFileSync(f, 'utf8');
    const m = h.match(/<script type="application\/json" id="qz-data">([\s\S]*?)<\/script>/);
    assert.ok(m, `${lang}/${slug} 缺 qz-data`);
    const d = JSON.parse(m[1]);
    assert.ok(d.q.length >= 10, `${lang}/${slug} 题量 ${d.q.length} < 10`);
    for (const it of d.q) {
      assert.ok(typeof it[0] === 'string' && it[0].length > 0, `${lang}/${slug} 空题干`);
      assert.ok(Array.isArray(it[1]) && it[1].length >= 2, `${lang}/${slug} 选项异常`);
      assert.ok(Number.isInteger(it[2]) && it[2] >= 0 && it[2] < it[1].length, `${lang}/${slug} 答案位越界`);
      assert.ok(typeof it[3] === 'string', `${lang}/${slug} 解析缺失`);
    }
    const alts = (h.match(/rel="alternate" hreflang=/g) || []).length;
    assert.ok(alts >= 7, `${lang}/${slug} hreflang 环不完整（${alts}）`);
    assert.ok(h.includes('"@type":"Quiz"'), `${lang}/${slug} 缺 Quiz JSON-LD`);
    assert.ok(h.includes(`<link rel="canonical" href="https://www.memoryduel.com/${lang}/quiz/${slug}/">`), `${lang}/${slug} canonical 错误`);
  }
}

// 5) 英文页 hreflang 已补环
for (const slug of PILOT) {
  const h = read(`public/quiz/${slug}/index.html`);
  const alts = (h.match(/rel="alternate" hreflang=/g) || []).length;
  assert.ok(alts >= 7, `英文页 ${slug} hreflang 环不完整（${alts}）`);
}

// 6) sitemap 收录试点多语 URL + 互链
const sm = read('public/sitemap-quiz.xml');
for (const lang of LANGS) {
  for (const slug of PILOT) {
    const loc = `https://www.memoryduel.com/${lang}/quiz/${slug}/`;
    assert.ok(sm.includes(`<loc>${loc}</loc>`), `sitemap 缺 ${loc}`);
  }
}

// 7) 未本地化普通 topic 页不应带 xhtml:link
const th = sm.split('\n').find((ln) => ln.includes('<loc>https://www.memoryduel.com/quiz/20th-century/</loc>'));
assert.ok(!th || !th.includes('xhtml:link'), '未本地化 topic 页不应带 xhtml:link');

console.log('topic-locales contract: all checks passed');
