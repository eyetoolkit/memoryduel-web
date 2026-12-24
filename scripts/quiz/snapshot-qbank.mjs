#!/usr/bin/env node
/**
 * snapshot-qbank.mjs — 把 D1 题库（MD_MAIN.questions）按页拉成本地 JSONL 快照
 * ─────────────────────────────────────────────────────────────────────
 * 用途：给 audit-accuracy.mjs 做全库离线巡检。只读，不写库。
 * 为什么不用 wrangler：仓库里没有 wrangler.toml（D1 绑定在 worker 侧），
 * 这里直接走 Cloudflare REST（D1 query API）。
 * 鉴权优先用 CLOUDFLARE_API_TOKEN（建议配 D1:Read 只读最小权限 Token，Header: Authorization Bearer），
 * 未设置时回退兼容旧的 CLOUDFLARE_API_KEY + CLOUDFLARE_EMAIL（Global Key）。
 *
 * 用法（凭据从 /run/secrets/.env 读，脚本不打印、不落盘任何密钥）：
 *   set -a; . /run/secrets/.env; set +a
 *   node scripts/quiz/snapshot-qbank.mjs --db 177c911f-1945-43a6-8026-bc652fcb0537 \
 *        --out /tmp/qbank-snapshot.jsonl --langs en,zh,ja,es,fr,de
 *
 * 输出字段：qid, logic_id, lang, cat, q, options_json, correct_index, explain_len, explain_head, difficulty, status
 */

import fs from 'node:fs';
import readline from 'node:readline';

const argv = process.argv.slice(2);
function arg(n, d) { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; }
const DB = arg('db', '177c911f-1945-43a6-8026-bc652fcb0537');
const OUT = arg('out', '/tmp/qbank-snapshot.jsonl');
const LANGS = arg('langs', 'en,zh,ja,es,fr,de').split(',').filter(Boolean);
const CHUNK = Number(arg('chunk', '2000'));
const STATUS = arg('status', 'verified');

const ACCT = process.env.CLOUDFLARE_ACCOUNT_ID;
const EMAIL = process.env.CLOUDFLARE_EMAIL;
const KEY = process.env.CLOUDFLARE_API_KEY;
const TOKEN = process.env.CLOUDFLARE_API_TOKEN || '';
if (!ACCT || (!TOKEN && !(EMAIL && KEY))) {
  console.error('缺少 CLOUDFLARE_ACCOUNT_ID 及鉴权（优先 CLOUDFLARE_API_TOKEN，或回退 CLOUDFLARE_EMAIL + CLOUDFLARE_API_KEY；先 source /run/secrets/.env）');
  process.exit(2);
}
const AUTH_HEADERS = TOKEN
  ? { Authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }
  : { 'X-Auth-Email': EMAIL, 'X-Auth-Key': KEY, 'content-type': 'application/json' };

const ENDPOINT = `https://api.cloudflare.com/client/v4/accounts/${ACCT}/d1/database/${DB}/query`;

/* 重试收敛（Batch 1）：默认最多 1 次重试（共 2 次尝试）。
   - 仅网络断开（TypeError）或 HTTP 429/5xx 可重试；
   - 60s 客户端超时（AbortError）不重试 —— 服务端查询可能仍在跑，立即重发会把扫描量翻倍；
   - SQL/API 4xx 业务错误（j.success=false 且非 429）不重试，直接抛错定位。 */
async function d1(sql, params, tries = 2) {
  for (let a = 1; a <= tries; a++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 60000);
    let r;
    try {
      r = await fetch(ENDPOINT, {
        method: 'POST',
        signal: ctrl.signal,
        headers: AUTH_HEADERS,
        body: JSON.stringify({ sql, params }),
      });
    } catch (e) {
      clearTimeout(t);
      if (e && e.name === 'AbortError') throw e;
      if (a === tries) throw e;
      await new Promise((res) => setTimeout(res, 800 * a));
      continue;
    }
    clearTimeout(t);
    let j;
    try {
      j = await r.json();
    } catch (e) {
      if (r.status >= 500 && a < tries) { await new Promise((res) => setTimeout(res, 800 * a)); continue; }
      throw new Error(`D1 HTTP ${r.status} 非 JSON 响应`);
    }
    if (!r.ok || !j.success) {
      const err = new Error(`D1 HTTP ${r.status}: ` + JSON.stringify(j.errors || j).slice(0, 400));
      if ((r.status === 429 || r.status >= 500) && a < tries) {
        await new Promise((res) => setTimeout(res, 800 * a));
        continue;
      }
      throw err;
    }
    return j.result[0].results || [];
  }
  throw new Error('D1 query failed unexpectedly');
}

const COLS = `qid, logic_id, lang, master_cat AS cat, q, options_json, correct_index,
              length(COALESCE(explain_text,'')) AS explain_len,
              substr(COALESCE(explain_text,''),1,200) AS explain_head,
              difficulty, status`;

const langMarks = LANGS.map(() => '?').join(',');
const cols = (r) => `{"qid":${JSON.stringify(r.qid)},"logic_id":${JSON.stringify(r.logic_id)},"lang":${JSON.stringify(r.lang)},"cat":${JSON.stringify(r.cat)},"q":${JSON.stringify(r.q)},"options_json":${JSON.stringify(r.options_json)},"correct_index":${r.correct_index},"explain_len":${r.explain_len},"explain_head":${JSON.stringify(r.explain_head)},"difficulty":${JSON.stringify(r.difficulty)},"status":${JSON.stringify(r.status)}}`;

const out = fs.createWriteStream(OUT);
let total = 0;
const t0 = Date.now();
let lastId = 0;
for (;;) {
  const rows = await d1(
    // NOT INDEXED：强制走 INTEGER PRIMARY KEY(rowid>?) 顺序扫，消除多 status/lang 下误选 idx_q_status_cat_diff
    // 导致每页扫 59~74 万行 + TEMP B-TREE 排序；实测改为 rowid 后每 2000 行仅读 ~2002 行、2~3ms 返回。
    `SELECT id, ${COLS} FROM questions NOT INDEXED
      WHERE id > ? AND status IN (${STATUS.split(',').map(() => '?').join(',')}) AND lang IN (${langMarks})
      ORDER BY id ASC LIMIT ?`,
    [lastId, ...STATUS.split(','), ...LANGS, CHUNK]
  );
  if (!rows.length) break;
  for (const r of rows) out.write(cols(r) + '\n');
  total += rows.length;
  lastId = rows[rows.length - 1].id;
  process.stderr.write(`\r[sync] ${total} rows (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  if (rows.length < CHUNK) break;
}
out.end();
await new Promise((res) => out.on('finish', res));
console.log(`\n快照写入 ${OUT}：${total} 行，${LANGS.join(',')}，status=${STATUS}`);
