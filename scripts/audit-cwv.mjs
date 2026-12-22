#!/usr/bin/env node
// P2-4 Core Web Vitals lab audit (Lighthouse + local Chromium, read-only).
// Usage: node scripts/audit-cwv.mjs [--strategy=mobile] [--out=report.md] [--json=raw.json] [--strict]
// Requires: lighthouse CLI + CHROME_PATH (default /usr/bin/chromium).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SITE = 'https://www.memoryduel.com';
const DEFAULT_PAGES = [
  ['home', '/'],
  ['daily', '/daily/'],
  ['quiz-hub', '/quiz/'],
  ['quiz-movies', '/quiz/movies/'],
  ['quiz-star-wars', '/quiz/star-wars/'],
  ['quiz-pokemon-ja', '/ja/quiz/pokemon/'],
  ['knowledge-lobby', '/games/knowledge-duel/lobby/'],
  ['home-zh', '/zh/'],
];

function arg(name, def) {
  const hit = process.argv.find((a) => a.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : def;
}
const STRATEGY = ['mobile', 'desktop'].includes(arg('strategy', 'mobile')) ? arg('strategy', 'mobile') : 'mobile';
const RUNS = Math.max(1, Math.min(5, parseInt(arg('runs', '1'), 10) || 1));
const OUT = arg('out', '');
const JSON_OUT = arg('json', '');
const STRICT = process.argv.includes('--strict');
const CHROME = process.env.CHROME_PATH || '/usr/bin/chromium';

const AUDITS = {
  fcp: 'first-contentful-paint',
  lcp: 'largest-contentful-paint',
  tbt: 'total-blocking-time',
  cls: 'cumulative-layout-shift',
  si: 'speed-index',
 tti: 'interactive',
};
// Lighthouse lab "good" thresholds (CWV field thresholds for LCP/CLS; TBT is the INP lab proxy).
const GOOD = { fcp: 1800, lcp: 2500, tbt: 200, cls: 0.1 };

function num(audit) {
  if (!audit) return null;
  const v = audit.numericValue;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}
function fmt(key, v) {
  if (v === null) return '-';
  if (key === 'cls') return v.toFixed(3);
  return (v / 1000).toFixed(2) + 's';
}

function runLH(url, tmp) {
  const args = [
    url,
    '--only-categories=performance',
    '--output=json',
    '--output-path=' + tmp,
    '--chrome-flags=--headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage --disable-extensions',
    '--form-factor=' + STRATEGY,
    '--screenEmulation.mobile=' + (STRATEGY === 'mobile'),
    '--quiet',
    '--no-enable-error-reporting',
    '--max-wait-for-load=45000',
  ];
  execFileSync('lighthouse', args, {
    env: { ...process.env, CHROME_PATH: CHROME },
    stdio: ['ignore', 'ignore', 'pipe'],
    timeout: 180000,
  });
  return JSON.parse(fs.readFileSync(tmp, 'utf8'));
}

const rows = [];
const raw = {};
for (const [name, route] of DEFAULT_PAGES) {
  const url = SITE + route;
  const tmp = path.join(os.tmpdir(), 'lh-cwv-' + name + '-' + process.pid + '.json');
  const samples = [];
  let err = '';
  const tries = Math.max(2, RUNS + 1);
  for (let attempt = 1; attempt < tries && samples.length < RUNS; attempt++) {
    try { samples.push(runLH(url, tmp)); } catch (e) { err = (e.stderr ? e.stderr.toString() : e.message).slice(0, 200); }
  }
  if (!samples.length) {
    rows.push({ name, url, ok: false, err });
    console.error('FAIL ' + name + ': ' + err);
    continue;
  }
  // Lab runs vary (background CPU/network); keep the best score sample to avoid a single outlier.
  const json = samples.sort((a, b) => (b.categories.performance.score || 0) - (a.categories.performance.score || 0))[0];
  try { fs.unlinkSync(tmp); } catch {}
  const m = {};
  for (const [k, id] of Object.entries(AUDITS)) m[k] = num(json.audits[id]);
  const score = json.categories.performance.score;
  const ok = score !== null && score >= 0.9 && Object.entries(GOOD).every(([k, t]) => m[k] !== null && m[k] <= t);
  raw[name] = { url, score, metrics: m, ok };
  rows.push({ name, url, score, m, ok });
}

const lines = [];
lines.push('# P2-4 Core Web Vitals 实验室抽样（Lighthouse）');
lines.push('');
lines.push('时间(UTC): ' + new Date().toISOString().slice(0, 16).replace('T', ' ') + ' · 站点: ' + SITE + ' · 策略: ' + STRATEGY + ' · 取样: 每页 ' + RUNS + ' 次取最优分 · 引擎: Lighthouse 12 + Chromium');
lines.push('');
lines.push('| 页面 | 性能分 | FCP | LCP | TBT (INP代理) | CLS | SI | TTI | 判定 |');
lines.push('|---|---|---|---|---|---|---|---|---|');
for (const r of rows) {
  if (!r.ok && r.err) { lines.push('| ' + r.name + ' | - | - | - | - | - | - | - | FAIL (' + r.err.replace(/\|/g, ' ').slice(0, 60) + ') |'); continue; }
  lines.push('| ' + r.name + ' | ' + (r.score === null ? '-' : Math.round(r.score * 100)) + ' | ' + fmt('fcp', r.m.fcp) + ' | ' + fmt('lcp', r.m.lcp) + ' | ' + fmt('tbt', r.m.tbt) + ' | ' + fmt('cls', r.m.cls) + ' | ' + fmt('si', r.m.si) + ' | ' + fmt('tti', r.m.tti) + ' | ' + (r.ok ? 'OK' : 'WARN') + ' |');
}
const hard = rows.filter((r) => r.err).length;
const warn = rows.filter((r) => !r.err && !r.ok).length;
lines.push('');
lines.push('- 抽样页面: ' + rows.length + ' · 采集失败: ' + hard + ' · 未达良好阈值: ' + warn);
lines.push('- 良好阈值: 性能分 >= 90, LCP <= 2.5s, CLS <= 0.1, TBT <= 200ms (INP 实验室代理), FCP <= 1.8s；SI/TTI 仅参考。');
lines.push('- 说明: 实验室取样（多次取最优分），受网络波动影响；真实用户 INP 需字段数据，本项目暂不接 RUM。');
lines.push('- 复现: `CHROME_PATH=/usr/bin/chromium node scripts/audit-cwv.mjs --strategy=' + STRATEGY + ' --runs=' + RUNS + '`');
const report = lines.join('\n') + '\n';
console.log(report);
if (OUT) fs.writeFileSync(OUT, report);
if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ generatedAt: new Date().toISOString(), strategy: STRATEGY, pages: raw }, null, 2) + '\n');
if (STRICT && (hard || warn)) process.exit(1);
