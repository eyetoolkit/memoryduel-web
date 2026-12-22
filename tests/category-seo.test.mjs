/* P1-3：分类聚合页 SEO 深化契约守卫
   验证 8 个分类页含 200+ 字导语、FAQ 结构、可抓取题干/解析、FAQPage JSON-LD，
   且生成器幂等、样题来自真实 topic 页 qz-data。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CATS = ['science', 'history', 'tech', 'culture', 'general', 'games', 'nature', 'arts'];
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const proseWords = (h) =>
  [...h.matchAll(/<p class="qz-prose">([\s\S]*?)<\/p>/g)]
    .map((m) => m[1].replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, ' '))
    .join(' ').trim().split(/\s+/).length;

test('P1-3 每个分类页导语 ≥200 词', () => {
  for (const c of CATS) {
    const h = read(`public/quiz/${c}/index.html`);
    const w = proseWords(h);
    assert.ok(w >= 200, `${c} 导语仅 ${w} 词，应 ≥200`);
  }
});

test('P1-3 每个分类页含 FAQ 结构（≥3 条）与 FAQPage JSON-LD', () => {
  for (const c of CATS) {
    const h = read(`public/quiz/${c}/index.html`);
    assert.ok((h.match(/class="qz-faq-item"/g) || []).length >= 3, `${c} FAQ 应 ≥3 条`);
    assert.ok(h.includes('FAQPage'), `${c} 应含 FAQPage 结构化数据`);
    assert.match(h, /"@type":"Question"/, `${c} FAQ JSON-LD 应有 Question 节点`);
  }
});

test('P1-3 每个分类页含可抓取样题（题干 + 正确答案 + 解析）', () => {
  for (const c of CATS) {
    const h = read(`public/quiz/${c}/index.html`);
    const samples = [...h.matchAll(/<li class="qz-sample">([\s\S]*?)<\/li>/g)].map((m) => m[1]);
    assert.ok(samples.length >= 1, `${c} 应含至少 1 道可抓取样题`);
    for (const s of samples) {
      assert.match(s, /Answer:/, `${c} 样题应含正确答案`);
      assert.ok(s.length > 80, `${c} 样题应含题干与解析文本，非仅链接`);
    }
  }
});

test('P1-3 样题来自真实 topic 页 qz-data（非编造）', () => {
  const science = read('public/quiz/science/index.html');
  const qm = read('public/quiz/quantum-mechanics/index.html');
  const data = JSON.parse(qm.match(/<script type="application\/json" id="qz-data">([\s\S]*?)<\/script>/)[1]);
  const firstQ = data.q[0][0];
  // 样题区应含真实题干（已 esc，这里只比前半段避免 HTML 实体干扰）
  assert.ok(science.includes(firstQ.slice(0, 40)), 'science 分类页样题应引用 quantum-mechanics 真实题干');
});

test('P1-3 增强区块有配套 CSS（含暗色主题）', () => {
  const css = read('public/quiz/quiz.css');
  for (const c of ['qz-prose', 'qz-samples', 'qz-sample-list', 'qz-sample', 'qz-faq-item']) {
    assert.ok(css.includes('.' + c), 'quiz.css 应定义 .' + c);
  }
  assert.ok(css.includes('html[data-theme="dark"] .qz-sample'), '应有暗色主题适配');
});

test('P1-3 生成器幂等：重跑字节一致（日期固定）', () => {
  const before = read('public/quiz/science/index.html');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/quiz/gen-category-pages.mjs'), '--date', '2026-12-22'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, '生成器应成功');
  const after = read('public/quiz/science/index.html');
  assert.equal(after, before, '固定日期重跑应字节一致（幂等）');
});
