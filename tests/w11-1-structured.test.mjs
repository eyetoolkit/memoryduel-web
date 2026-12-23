/**
 * W11-1 结构化数据（Organization/WebSite+SearchAction、每日挑战 QAPage 时间戳）契约测试
 * ────────────────────────────────────────────────────────────────
 * 覆盖：
 *  1. 首页 Organization + WebSite + SearchAction，@id 互引、目标指向真实 /search/?q=
 *  2. 74 个归档日页含 QAPage ISO 时间戳 + 每题 answerCount/answer.datePublished
 *  3. 保留 FAQPage + datePublished（W7-2 契约不回退），当天页 404/不生成（不泄题）
 *  4. 生成器幂等：同快照重跑字节一致
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const ldBlocks = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));

function graphOf(p) {
  const blocks = ldBlocks(read(p));
  return blocks.flatMap((b) => (b['@graph'] ? b['@graph'] : [b]));
}

function dayPages() {
  const out = [];
  for (const prefix of ['public', 'public/en', 'public/zh', 'public/ja', 'public/de', 'public/es', 'public/fr']) {
    const dir = path.join(ROOT, prefix, 'daily');
    if (!fs.existsSync(dir)) continue;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(e.name)) {
        out.push([path.posix.join(prefix, 'daily', e.name, 'index.html'), e.name]);
      }
    }
  }
  return out;
}

test('W11-1: 首页含 Organization + WebSite + SearchAction，且指向真实站内搜索', () => {
  const g = graphOf('index.html');
  const org = g.find((x) => x['@type'] === 'Organization');
  const site = g.find((x) => x['@type'] === 'WebSite');
  assert.ok(org && site, '缺 Organization 或 WebSite');
  assert.equal(org['@id'], 'https://www.memoryduel.com/#organization');
  assert.equal(site['@id'], 'https://www.memoryduel.com/#website');
  assert.equal(site.publisher['@id'], org['@id']);
  assert.equal(org.logo.url, 'https://www.memoryduel.com/assets/img/favicon.svg');
  assert.ok(fs.existsSync(path.join(ROOT, 'public/assets/img/favicon.svg')), 'logo 文件必须真实存在');
  const action = site.potentialAction;
  assert.equal(action['@type'], 'SearchAction');
  assert.equal(action.target['@type'], 'EntryPoint');
  assert.equal(action.target.urlTemplate, 'https://www.memoryduel.com/search/?q={search_term_string}');
  assert.equal(action['query-input'], 'required name=search_term_string');
  // 参数与站内搜索表单 name="q" 一致
  assert.match(read('public/search/index.html'), /name="q"/);
  assert.ok(site.inLanguage.length >= 6, 'WebSite 应声明 6 语');
});

test('W11-1: 全部归档日页含 QAPage ISO 时间戳 + 每题/答案时间戳，FAQPage 不回退，不泄当天题', () => {
  const pages = dayPages();
  assert.ok(pages.length >= 70, `归档日页应 ≥70，实际 ${pages.length}`);
  const today = new Date().toISOString().slice(0, 10);
  for (const [p, date] of pages) {
    assert.notEqual(date, today, `当天 ${date} 绝不能出现答案页`);
    const g = graphOf(p);
    const faq = g.find((x) => x['@type'] === 'FAQPage');
    const qa = g.find((x) => x['@type'] === 'QAPage');
    assert.ok(faq && qa, `${p} 缺 FAQPage 或 QAPage`);
    assert.equal(faq.datePublished, date, `${p} FAQPage.datePublished 应保持 YYYY-MM-DD`);
    assert.equal(qa.datePublished, date + 'T00:00:00Z', `${p} QAPage.datePublished 应为 ISO 时间戳`);
    assert.equal(qa.dateModified, date + 'T00:00:00Z');
    assert.equal(qa['@id'], qa.url + '#qa');
    assert.equal(qa.isPartOf['@id'], 'https://www.memoryduel.com/#website');
    assert.equal(qa.publisher['@id'], 'https://www.memoryduel.com/#organization');
    assert.equal(qa.mainEntity.length, 10, `${p} 应有 10 题`);
    for (const q of qa.mainEntity) {
      assert.equal(q['@type'], 'Question');
      assert.equal(q.datePublished, date + 'T00:00:00Z');
      assert.equal(q.answerCount, 1);
      assert.equal(q.acceptedAnswer['@type'], 'Answer');
      assert.equal(q.acceptedAnswer.datePublished, date + 'T00:00:00Z');
    }
  }
  const snapshot = JSON.parse(read('data/daily-archive.json'));
  assert.equal(fs.existsSync(path.join(ROOT, 'public/daily', snapshot.cutoff, 'index.html')), false, 'cutoff 当天页不得生成');
});

test('W11-1: 归档生成器幂等（同快照重跑字节一致）', () => {
  const sample = 'public/daily/2026-12-22/index.html';
  const before = read(sample);
  execFileSync(process.execPath, ['scripts/daily/gen-daily-archive.mjs'], { cwd: ROOT });
  assert.equal(read(sample), before, '重跑生成器不应改变已有日页内容');
});
