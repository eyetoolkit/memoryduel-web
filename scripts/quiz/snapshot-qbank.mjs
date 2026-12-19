#!/usr/bin/env node
/**
 * snapshot-qbank.mjs — 把 D1 题库（MD_MAIN.questions）按页拉成本地 JSONL 快照
 * ─────────────────────────────────────────────────────────────────────
 * 用途：给 audit-accuracy.mjs 做全库离线巡检。只读，不写库。
 * 为什么不用 wrangler：仓库里没有 wrangler.toml（D1 绑定在 worker 侧），
 * 这里直接走 Cloudflare REST（D1 query API），只需要全局 API Key + email。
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
if (!ACCT || !EMAIL || !KEY) {
  console.error('缺少 CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_EMAIL / CLOUDFLARE_API_KEY（先 source /run/secrets/.env）');
  process.exit(2);
}

const ENDPOINT = `https://api.cloudflare.com/client/v4/accounts/${ACCT}/d1/database/${DB}/query`;

async function d1(sql, params, tries = 3) {
  for (let a = 1; a <= tries; a++) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 60000);
      const r = await fetch(ENDPOINT, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'X-Auth-Email': EMAIL, 'X-Auth-Key': KEY, 'content-type': 'application/json' },
        body: JSON.stringify({ sql, params }),
      });
      clearTimeout(t);
      const j = await r.json();
      if (!j.success) throw new Error(JSON.stringify(j.errors).slice(0, 400));
      return j.result[0].results || [];
    } catch (e) {
      if (a === tries) throw e;
      await new Promise((res) => setTimeout(res, 800 * a));
    }
  }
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
    `SELECT id, ${COLS} FROM questions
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
