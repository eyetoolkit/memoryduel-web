#!/usr/bin/env node
/**
 * build-launch-kit.mjs — W11-2 社区冷启动第一轮「可玩游戏链接 + UTM」物料生成器
 * ════════════════════════════════════════════════════════════════
 * 依据：v2 方案 §6.4 / W11-2「只发可玩链接、带 UTM；遵守各版规与 self-promo 限制」
 *
 * 本工具只生成「待人工发布的链接与文案草稿」，不登录、不发帖、不自动发布、不伪造战绩：
 *   · 所有链接复用 W1-6 scripts/utm-link.mjs 的 buildUtmUrl/validateUtm 生成并校验；
 *   · 文案中的分数一律为 [your score] 占位符，由真实玩家跑完一局后自行填写，绝不代填；
 *   · 明确提醒各社区 self-promo 规则与「不发广告贴」纪律。
 *
 * 用法：
 *   node scripts/community/build-launch-kit.mjs [--out <file>] [--json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildUtmUrl, validateUtm, CHANNELS } from '../utm-link.mjs';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const JSON_OUT = argv.includes('--json');

/** 第一轮渠道清单（channel_key, utm_content, 平台/版块说明） */
const ROUND1 = [
  { channel: 'reddit_trivia', content: 'r_trivia', label: 'r/trivia' },
  { channel: 'reddit_quiz', content: 'r_quiz', label: 'r/quiz' },
  { channel: 'reddit_puzzles', content: 'r_puzzles', label: 'r/puzzles' },
  { channel: 'producthunt', content: 'ph_first', label: 'Product Hunt' },
  { channel: 'local_community', source: 'zh_community', content: 'zh_round1', label: '中文本地社区', lang: 'zh' },
  { channel: 'local_community', source: 'ja_community', content: 'ja_round1', label: '日本語ローカルコミュニティ', lang: 'ja' },
  { channel: 'local_community', source: 'de_community', content: 'de_round1', label: 'Deutsche Lokalcommunity', lang: 'de' },
  { channel: 'local_community', source: 'es_community', content: 'es_round1', label: 'Comunidad local ES', lang: 'es' },
  { channel: 'local_community', source: 'fr_community', content: 'fr_round1', label: 'Communauté locale FR', lang: 'fr' },
];

/** 六语「可玩挑战」文案模板（占位符 [your score] 必须由真人实测后替换） */
const COPY = {
  en: {
    title: "I scored [your score]/100 on today's 90-second Knowledge Battle — beat me",
    body: 'Free, no sign-up, 6 languages. One 90-second duel: {url}',
    rules: 'Fill in [your score] only after actually playing. Follow each subreddit self-promo rules; no ad-speak, no fake scores.',
  },
  zh: {
    title: '我刚在 90 秒知识对决拿了 [your score]/100 分，来挑战我',
    body: '免费、免注册、6 种语言。一局 90 秒：{url}',
    rules: '请务必亲自玩过一局后再填 [your score]；遵守各社区 self-promo 版规，不发广告贴、不编造成绩。',
  },
  ja: {
    title: '90秒ナレッジバトルで [your score]/100 点でした — 挑戦してみませんか？',
    body: '無料・登録不要・6言語。90秒の1対戦：{url}',
    rules: '実際にプレイした後のみ [your score] を入力してください。各コミュニティの自己宣伝ルールを守り、広告投稿・虚偽スコアは禁止です。',
  },
  de: {
    title: 'Ich habe [your score]/100 im 90-Sekunden-Wissensduel geschafft — schlag mich!',
    body: 'Kostenlos, ohne Anmeldung, 6 Sprachen. Ein 90-Sekunden-Duell: {url}',
    rules: '[your score] erst nach echtem Spielen eintragen. Self-Promo-Regeln der Communities beachten; keine Werbung, keine erfundenen Ergebnisse.',
  },
  es: {
    title: 'Saqué [your score]/100 en el Duelo de Conocimientos de 90 s — ¿me superas?',
    body: 'Gratis, sin registro, 6 idiomas. Un duelo de 90 segundos: {url}',
    rules: 'Rellena [your score] solo tras jugar de verdad. Respeta las normas de autopromoción; sin anuncios ni puntuaciones falsas.',
  },
  fr: {
    title: "J'ai eu [your score]/100 au Duel de Connaissances de 90 s — battez-moi !",
    body: 'Gratuit, sans inscription, 6 langues. Un duel de 90 secondes : {url}',
    rules: "Remplissez [your score] uniquement après avoir joué. Respectez les règles d'autopromotion ; pas de pub ni de scores inventés.",
  },
};

export function buildLaunchKit() {
  const items = ROUND1.map((r) => {
    const base = CHANNELS[r.channel];
    if (!base) throw new Error('未知渠道 ' + r.channel);
    const utm = {
      utm_source: r.source || base.utm_source,
      utm_medium: base.utm_medium,
      utm_campaign: base.utm_campaign,
      utm_content: r.content,
    };
    const errs = validateUtm(utm);
    if (errs.length) throw new Error(`${r.channel}: ${errs.join('; ')}`);
    const url = buildUtmUrl(base.path, utm);
    const lang = r.lang || 'en';
    return {
      label: r.label, lang, utm, url,
      title: COPY[lang].title,
      body: COPY[lang].body.replace('{url}', url),
      rules: COPY[lang].rules,
    };
  });
  return {
    phase: 'W11-2',
    round: 1,
    discipline: '只发可玩链接、带 UTM；分数占位符 [your score] 由真人实测后填写；不发广告贴、不伪造战绩、遵守各版 self-promo 规则。',
    items,
  };
}

function renderMarkdown(kit) {
  const L = [];
  L.push('# MemoryDuel W11-2 · 社区冷启动第一轮物料包');
  L.push('');
  L.push(`> ${kit.discipline}`);
  L.push('> 本文件是**待人工发布的草稿**，不含任何自动发帖或伪造战绩；发布后请到 W11-3 报告核对单帖开局数（≥30 才复投）。');
  L.push('', '| 渠道/版块 | 语言 | UTM 可玩链接 |', '|---|---|---|');
  for (const it of kit.items) L.push(`| ${it.label} | ${it.lang} | ${it.url} |`);
  L.push('', '## 逐渠道可复制文案草稿');
  for (const it of kit.items) {
    L.push('', `### ${it.label} (${it.lang})`, '', `**标题**：${it.title}`, '', `**正文**：${it.body}`, '', `> ⚠️ ${it.rules}`);
  }
  return L.join('\n') + '\n';
}

if (process.argv[1] && /build-launch-kit\.mjs$/.test(process.argv[1])) {
  const kit = buildLaunchKit();
  const text = JSON_OUT ? JSON.stringify(kit, null, 2) + '\n' : renderMarkdown(kit);
  const out = arg('out', '');
  if (out) { fs.writeFileSync(out, text, 'utf8'); console.log('written', out, '| items', kit.items.length); }
  else process.stdout.write(text);
}
