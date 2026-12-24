#!/usr/bin/env node
/**
 * G2-2 Embed Widget 本地契约验证（jsdom，只读，不碰生产）
 * 用法（cf-games 容器内）：node /workspace/outputs/g2-2-embed-verify.mjs
 * 或：node /tmp/g2-2-embed-verify.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const ROOT = process.argv[2] || '/workspace/memoryduel';
const require = createRequire(path.join(ROOT, 'package.json'));
const { JSDOM } = require('jsdom');

const url = 'https://third-party.example.org/article?x=1';
const html = fs.readFileSync(path.join(ROOT, 'dist/embed/daily/index.html'), 'utf8');
const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
const w = dom.window;

const beacons = [];
w.Blob = class { constructor(parts) { this.text = parts.join(''); } };
w.navigator.sendBeacon = (u, blob) => { beacons.push({ url: u, body: blob.text }); return true; };
const questions = Array.from({ length: 5 }, (_, i) => ({
  q: 'Question ' + (i + 1),
  options: ['A', 'B', 'C', 'D'],
  correct_index: i % 4,
  explain: 'Explanation ' + (i + 1),
}));
let bundleUrl = '';
w.fetch = (u) => {
  if (String(u).includes('/api/md/quiz/bundle')) {
    bundleUrl = String(u);
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true, data: { questions } }) });
  }
  return Promise.reject(new Error('unexpected fetch ' + u));
};

const inline = [...w.document.querySelectorAll('script')].map(s => s.textContent).filter(Boolean).join('\n');
w.eval(inline);
await new Promise(r => setTimeout(r, 30));

assert.ok(bundleUrl.includes('category=general') && bundleUrl.includes('lang=en') && bundleUrl.includes('count=5'), 'bundle 参数错误: ' + bundleUrl);
assert.equal(beacons.length, 1, '首屏应只发 visit');
const visit = JSON.parse(beacons[0].body).events[0];
assert.equal(visit.event, 'visit');
assert.equal(visit.props.utm_source, 'embed');

const start = w.document.getElementById('start');
assert.match(start.textContent, /Start 5-Question Challenge/);
start.click();
assert.equal(beacons.length, 2, '点击 Start 应发 start_duel');
const startEv = JSON.parse(beacons[1].body).events[0];
assert.equal(startEv.event, 'start_duel');
assert.equal(startEv.sessionId, visit.sessionId);

for (let i = 0; i < 5; i++) {
  const opts = w.document.querySelectorAll('.opt');
  assert.equal(opts.length, 4, '第 ' + (i + 1) + ' 题选项数错');
  opts[i % 4].click();
  const next = w.document.querySelector('.actions .btn');
  assert.ok(next, '缺下一题按钮');
  next.click();
}
assert.equal(beacons.length, 3, '完局应发 finish_duel');
const finish = JSON.parse(beacons[2].body).events[0];
assert.equal(finish.event, 'finish_duel');
assert.equal(finish.props.correct, 5);
assert.equal(finish.props.total, 5);
assert.equal(finish.sessionId, visit.sessionId);
assert.equal(JSON.parse(beacons[2].body).events[0].props.utm_campaign, 'embed_widget');
assert.match(w.document.querySelector('.score').textContent, /5\/5/);

const cta = w.document.getElementById('cta').href;
assert.ok(cta.includes('utm_source=embed') && cta.includes('utm_medium=widget') && cta.includes('utm_campaign=embed_widget'), 'CTA UTM 缺失');

// 站长页 iframe 代码生成与参数切换
const idxHtml = fs.readFileSync(path.join(ROOT, 'dist/embed/index.html'), 'utf8');
const dom2 = new JSDOM(idxHtml, { url, runScripts: 'outside-only', pretendToBeVisual: true });
const w2 = dom2.window;
w2.eval([...w2.document.querySelectorAll('script')].map(s => s.textContent).filter(Boolean).join('\n'));
assert.ok(w2.document.getElementById('code').textContent.includes('cat=general&lang=en'));
w2.document.getElementById('cat').value = 'science';
w2.document.getElementById('lang').value = 'ja';
w2.document.getElementById('cat').dispatchEvent(new w2.Event('change'));
assert.ok(w2.document.getElementById('code').textContent.includes('cat=science&lang=ja'));

console.log('G2-2 EMBED VERIFY OK: visit/start_duel/finish_duel 3/3, 5/5 score, UTM consistent, iframe code switch OK');
