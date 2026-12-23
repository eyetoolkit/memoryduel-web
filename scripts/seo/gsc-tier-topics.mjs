#!/usr/bin/env node
/**
 * W7-3 基于 GSC 真实曝光数据的 A/B/C 主题分层工具链
 * ────────────────────────────────────────────────────────────────
 * 唯一真相源：Google Search Console 导出的真实性能数据（CSV 或 API JSON）。
 * 🔴 绝不凭主观清单 / corpus 题量回填：若真实曝光 >0 的主题不足 30 个，
 *    只输出实际有信号的主题并显式告警，不补凑到 30。
 *
 * 输入（二选一，必填）：
 *   --csv <path>   GSC「效果 → 搜索结果 → 下载 CSV」导出的文件（页面级或页面+查询级）
 *   --json <path>  GSC Search Analytics API 返回 JSON（rows[]，keys 含 page URL）
 *
 * 输出：
 *   --signals    默认 data/gsc-topic-signals.json   （每 slug / 每语种聚合信号）
 *   --shortlist  默认 data/gsc-a-level-30.json      （真实曝光排序的 A 级清单，≤30）
 *   --report     默认 outputs/memoryduel-gsc-a-level.md（可读报告）
 *   --top        取前 N 个（默认 30）
 *   --dry-run    只打印，不写文件
 *
 * 用法示例：
 *   node scripts/seo/gsc-tier-topics.mjs --csv /path/to/gsc-pages.csv
 */
import { readFile, writeFile, mkdir, readdir, access } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const LANGS = ['en', 'zh', 'ja', 'es', 'fr', 'de'];
const HL = { en: 'en', zh: 'zh-CN', ja: 'ja', es: 'es', fr: 'fr', de: 'de' };

function parseArgs(argv) {
  const a = argv.slice(2);
  const get = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
  return {
    csv: get('--csv', null),
    json: get('--json', null),
    top: Math.max(1, Number(get('--top', '30')) || 30),
    signals: resolve(ROOT, get('--signals', 'data/gsc-topic-signals.json')),
    shortlist: resolve(ROOT, get('--shortlist', 'data/gsc-a-level-30.json')),
    report: resolve(ROOT, get('--report', 'outputs/memoryduel-gsc-a-level.md')),
    dryRun: a.includes('--dry-run'),
  };
}

/** 极简 RFC4180 CSV 解析（支持引号内逗号与双引号转义），零依赖。 */
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const s = text.replace(/^﻿/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

function normCol(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '').trim();
}

/** 从 GSC CSV/JSON 行提取 {page, clicks, impressions, position}。 */
export function extractRows(records) {
  if (!Array.isArray(records) || !records.length) return [];
  // JSON 模式：GSC API rows: [{keys:[page, ...], clicks, impressions, position}]
  if (typeof records[0] === 'object' && !Array.isArray(records[0])) {
    return records.map((r) => {
      const keys = Array.isArray(r.keys) ? r.keys : [];
      const page = r.page || keys.find((k) => /^https?:\/\//.test(String(k))) || '';
      return {
        page: String(page || ''),
        clicks: Number(r.clicks) || 0,
        impressions: Number(r.impressions) || 0,
        position: Number(r.position) || 0,
      };
    }).filter((r) => r.page);
  }
  // CSV 模式：第一行为表头
  const header = records[0].map(normCol);
  const idx = (names) => header.findIndex((h) => names.includes(h));
  const iPage = idx(['toppages', 'page', 'url', 'pageurl', 'landingpage']);
  const iClick = idx(['clicks']);
  const iImp = idx(['impressions']);
  const iPos = idx(['position', 'avgposition', 'averageposition']);
  if (iPage < 0 || iImp < 0) {
    throw new Error('CSV 缺少页面列（Top pages / Page / URL）或 Impressions 列；请导出页面级或页面+查询级报告');
  }
  return records.slice(1).map((r) => ({
    page: String(r[iPage] || ''),
    clicks: Number(String(r[iClick] || '0').replace(/,/g, '')) || 0,
    impressions: Number(String(r[iImp] || '0').replace(/,/g, '')) || 0,
    position: Number(String(r[iPos >= 0 ? iPos : 0] || '0').replace(/,/g, '')) || 0,
  })).filter((r) => r.page);
}

/** URL → {lang, slug}；只认 /quiz/<slug>/ 与 /<lang>/quiz/<slug>/。 */
export function parseTopicUrl(url) {
  let path;
  try { path = new URL(url).pathname; } catch (_) { return null; }
  const m = /^\/(?:(de|es|fr|ja|zh)\/)?quiz\/([a-z0-9-]+)\/?$/i.exec(path);
  if (!m) return null;
  const lang = (m[1] || 'en').toLowerCase();
  if (!LANGS.includes(lang)) return null;
  return { lang, slug: m[2].toLowerCase() };
}

/** 列出仓库中真实存在的专题 slug（689 个），防止清单出现不存在的页。 */
export async function knownSlugs(root = ROOT) {
  const out = new Set();
  const walk = async (d) => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = resolve(d, e.name);
      if (e.isDirectory()) {
        if (e.name === 'quiz') {
          for (const s of await readdir(p, { withFileTypes: true })) {
            if (s.isDirectory() && await access(resolve(p, s.name, 'index.html')).then(() => true, () => false)) {
              try {
                const html = await readFile(resolve(p, s.name, 'index.html'), 'utf8');
                if (html.includes('id="qz-data"')) out.add(s.name);
              } catch (_) { /* ignore */ }
            }
          }
        } else if (!['node_modules', 'dist', '.git'].includes(e.name)) {
          await walk(p);
        }
      }
    }
  };
  await walk(resolve(root, 'public'));
  return out;
}

/** 聚合真实 GSC 信号；纯函数，可单测。 */
export function aggregate(rows, validSlugs, top = 30) {
  const bySlug = new Map();
  const byLangSlug = new Map();
  let matchedRows = 0, totalClicks = 0, totalImpressions = 0;
  const add = (map, key, r) => {
    const cur = map.get(key) || { key, clicks: 0, impressions: 0, posWeighted: 0, rows: 0 };
    cur.clicks += r.clicks;
    cur.impressions += r.impressions;
    cur.posWeighted += r.position * r.impressions;
    cur.rows += 1;
    map.set(key, cur);
  };
  for (const r of rows) {
    totalClicks += r.clicks;
    totalImpressions += r.impressions;
    const hit = parseTopicUrl(r.page);
    if (!hit || (validSlugs && !validSlugs.has(hit.slug))) continue;
    matchedRows += 1;
    add(bySlug, hit.slug, r);
    add(byLangSlug, `${hit.lang}|${hit.slug}`, { ...r, position: r.position });
  }
  const finish = (o) => ({
    key: o.key,
    slug: o.key.includes('|') ? o.key.split('|')[1] : o.key,
    lang: o.key.includes('|') ? o.key.split('|')[0] : undefined,
    clicks: o.clicks,
    impressions: o.impressions,
    ctr: o.impressions ? Number((o.clicks / o.impressions).toFixed(4)) : 0,
    avg_position: o.impressions ? Number((o.posWeighted / o.impressions).toFixed(1)) : 0,
    rows: o.rows,
  });
  const slugs = [...bySlug.values()].map(finish)
    .sort((a, b) => (b.impressions - a.impressions)
      || (b.clicks - a.clicks)
      || (a.avg_position - b.avg_position)
      || (a.slug < b.slug ? -1 : 1));
  const langSlugs = [...byLangSlug.values()].map(finish)
    .sort((a, b) => (b.impressions - a.impressions) || (b.clicks - a.clicks) || (a.key < b.key ? -1 : 1));

  // A 级：仅取真实曝光 >0 的前 top 名，绝不回填
  const shortlist = slugs.filter((s) => s.impressions > 0).slice(0, top)
    .map((s, i) => ({ rank: i + 1, ...s }));
  const shortlistSet = new Set(shortlist.map((s) => s.slug));
  // 分类：A=shortlist，B=有曝光未进 A，C=0 曝光（不删、降内链权重）
  const tiers = { A: shortlist.length, B: 0, C: 0 };
  for (const s of slugs) {
    if (shortlistSet.has(s.slug)) continue;
    if (s.impressions > 0) tiers.B++; else tiers.C++;
  }
  const zeroSlugs = (validSlugs ? [...validSlugs] : [])
    .filter((s) => !bySlug.has(s)).sort();
  tiers.C += zeroSlugs.length;

  return {
    totals: {
      gsc_rows: rows.length,
      matched_topic_rows: matchedRows,
      all_clicks: totalClicks,
      all_impressions: totalImpressions,
      known_topic_pages: validSlugs ? validSlugs.size : null,
    },
    tiers,
    shortlist,
    bySlug: slugs,
    byLangSlug: langSlugs,
    zero_impression_slugs: zeroSlugs,
    sufficient_signal: shortlist.length >= top,
  };
}

function renderReport(agg, sourceLabel) {
  const lines = [
    '# MemoryDuel A/B/C 主题分层（GSC 真实曝光驱动）',
    '',
    `> 数据源：${sourceLabel} ｜ 生成：${new Date().toISOString().slice(0, 10)}`,
    '> 🔴 本清单完全由真实 GSC 曝光排序产生；若曝光 >0 的主题不足 30 个，不回填主观清单。',
    '',
    '## 信号概况',
    '',
    '| 指标 | 值 |',
    '|---|---|',
    `| GSC 原始行数 | ${agg.totals.gsc_rows} |`,
    `| 命中专题页行数 | ${agg.totals.matched_topic_rows} |`,
    `| 全站点击 / 曝光 | ${agg.totals.all_clicks} / ${agg.totals.all_impressions} |`,
    `| 有曝光主题 / 0 曝光主题 | ${agg.tiers.A + agg.tiers.B} / ${agg.tiers.C} |`,
    `| A 级短名单（真实曝光 Top ${agg.shortlist.length}） | ${agg.tiers.A} |`,
    `| 信号是否充足（≥30） | ${agg.sufficient_signal ? '是' : '否 — 需持续积累 GSC 数据，禁止主观补凑'} |`,
    '',
    '## A 级精修队列（按真实曝光降序）',
    '',
    '| # | 主题 slug | 曝光 | 点击 | CTR | 平均位次 | 精修动作 |',
    '|---|---|---|---|---|---|---|',
  ];
  for (const s of agg.shortlist) {
    lines.push(`| ${s.rank} | [${s.slug}](https://www.memoryduel.com/quiz/${s.slug}/) | ${s.impressions} | ${s.clicks} | ${(s.ctr * 100).toFixed(1)}% | ${s.avg_position} | 首屏已上线 W7-1；补唯一数据/FAQ 3 问/审校署名/内链 5 条/本地化质检 |`);
  }
  if (!agg.shortlist.length) {
    lines.push('| — | （暂无真实曝光 >0 的专题页） | — | — | — | — | 不启动主观精修；先解决收录与站外分发 |');
  }
  lines.push('', '## 语言维度（de/ja/zh 优先质检参考）', '',
    '| 语种 | slug | 曝光 | 点击 |', '|---|---|---|---|');
  for (const r of agg.byLangSlug.filter((x) => ['de', 'ja', 'zh'].includes(x.lang)).slice(0, 30)) {
    lines.push(`| ${HL[r.lang] || r.lang} | ${r.slug} | ${r.impressions} | ${r.clicks} |`);
  }
  lines.push('', '## C 级（0 曝光）处置纪律', '',
    '- 不删页；降低站内内链权重；上线 60 天后仍 0 曝光再评估 `noindex, follow` 或合并到分类页。',
    '- 本工具只输出信号与队列，不自动改任何页面或 sitemap。', '');
  return lines.join('\n');
}

export async function main() {
  const a = parseArgs(process.argv);
  if (a.csv && a.json) throw new Error('请二选一：--csv 或 --json');
  if (!a.csv && !a.json) {
    throw new Error('缺少 GSC 真实数据输入：--csv <GSC 导出 CSV> 或 --json <API JSON>；本工具拒绝无数据生成主观清单');
  }
  const raw = await readFile(a.csv || a.json, 'utf8');
  const records = a.csv ? parseCsv(raw) : JSON.parse(raw);
  const rows = extractRows(records);
  if (!rows.length) throw new Error('未从输入中解析出任何 GSC 数据行');
  const valid = await knownSlugs();
  const agg = aggregate(rows, valid, a.top);
  const sourceLabel = a.csv || a.json;
  if (a.dryRun) {
    console.log(`[gsc-tier] DRY-RUN | 原始 ${rows.length} 行 / 命中专题 ${agg.totals.matched_topic_rows} 行 | A=${agg.tiers.A} B=${agg.tiers.B} C=${agg.tiers.C} | 信号充足=${agg.sufficient_signal}`);
    console.log(agg.shortlist.map((s) => `${s.rank}. ${s.slug} (${s.impressions} imp / ${s.clicks} clicks)`).join('\n'));
    return agg;
  }
  const signals = {
    source: sourceLabel,
    generated_at: new Date().toISOString(),
    top: a.top,
    ...agg,
  };
  const shortlist = {
    source: sourceLabel,
    generated_at: signals.generated_at,
    criterion: 'GSC 真实曝光降序，仅取 impressions>0，禁止主观回填',
    top: a.top,
    sufficient_signal: agg.sufficient_signal,
    items: agg.shortlist,
  };
  for (const [p, content] of [
    [a.signals, JSON.stringify(signals, null, 2) + '\n'],
    [a.shortlist, JSON.stringify(shortlist, null, 2) + '\n'],
    [a.report, renderReport(agg, sourceLabel)],
  ]) {
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, content, 'utf8');
  }
  console.log(`[gsc-tier] 原始 ${rows.length} 行 / 命中专题 ${agg.totals.matched_topic_rows} 行 | A=${agg.tiers.A} B=${agg.tiers.B} C=${agg.tiers.C} | 信号充足=${agg.sufficient_signal}`);
  console.log(`[gsc-tier] → ${a.signals} / ${a.shortlist} / ${a.report}`);
  return agg;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error('[gsc-tier] 失败:', e.message); process.exit(1); });
}
