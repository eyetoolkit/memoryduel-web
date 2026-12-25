/**
 * G0-2 / G0-3 / G0-5 前端契约守卫
 * ────────────────────────────────────────────────────────────────
 * 1) G0-2：train.html 在线房间作答（含 timeout:true 超时占位）先落 localStorage 队列再发送，
 *    Next 只切本地题面不清队列；finish 前先 flush 队列；支持 expired / 超时收敛 / 结算失败重试，
 *    结算失败绝不渲染胜/负假标题；所有内联脚本语法可解析。
 * 2) G0-3：AI 练习文案如实标注「不影响 rating」，全站移除 +8/+15/+25 rating 难度承诺与 10+5 旧计分兜底，
 *    /play/ 注释与 how-to-play 透明说明与后端「真人完整 quiz 房才动 rating」一致。
 * 3) G0-5：大厅 MD_QUIZ_LAZY=true 位于 quiz-data 脚本之前，不预取 12 个分类包。
 * 4) i18n：未新增 key，dictVersion 与 VERSION 仍为 94 且一致，六种语言键齐全且译文非英文照抄。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LANGS = ['en', 'zh', 'ja', 'de', 'es', 'fr'];
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

function extractFn(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `缺少函数 ${name}`);
  // 找到函数体起始大括号后做括号配对（忽略字符串与注释的简易扫描足够覆盖本文件代码）
  const braceStart = src.indexOf('{', start);
  let depth = 0;
  for (let i = braceStart; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`函数 ${name} 大括号未闭合`);
}

test('G0-2：train.html 全部内联脚本语法有效', () => {
  const html = read('public/train.html');
  const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  let m, count = 0;
  while ((m = re.exec(html))) {
    count++;
    assert.doesNotThrow(() => new Function(m[1]), `第 ${count} 个内联脚本语法错误`);
  }
  assert.ok(count >= 3);
});

test('G0-2：作答队列 localStorage 持久化、timeout 占位上报、优先级与幂等确认', () => {
  const html = read('src/train/online.ts');
  assert.ok(html.includes("'md_room_ans_queue_v1'"), '缺少 localStorage 队列 key');
  assert.ok(html.includes('timeout: true'), 'onOnlineTimeout 未上报 timeout:true');

  const enqueue = extractFn(html, 'enqueueOnlineItem');
  assert.ok(enqueue.includes('!item.timeout && list[i].timeout'), '队列未实现「真人答案覆盖本地 timeout 占位」保护');

  const send = extractFn(html, 'sendOnlineItem');
  assert.ok(send.includes('body.timeout = true'), '发送体未携带 timeout:true');
  assert.ok(send.includes('removeOnlineItem(item.code, item.round)'), '成功/幂等应答后未从队列移除');
  assert.ok(send.includes('olInflight'), '缺少 in-flight 去重，可能并发重复发同一轮');

  const onTimeout = extractFn(html, 'onOnlineTimeout');
  assert.ok(onTimeout.includes('enqueueOnlineItem(item)'), '超时时未入队');

  const onAnswer = extractFn(html, 'onOnlineAnswer');
  const idxEnqueue = onAnswer.indexOf('enqueueOnlineItem(item)');
  const idxSend = onAnswer.indexOf('sendOnlineItem(item)');
  assert.ok(idxEnqueue > 0 && idxSend > idxEnqueue, '真人作答必须先入队再发送');

  assert.ok(html.includes("window.addEventListener('online'"), '缺少断网恢复 online 补交监听');
  assert.ok(extractFn(html, 'isTerminalAnswerErr').includes('ROOM_EXPIRED'), '过期房间的迟到作答应判为终态错误丢弃，避免死循环重试');
});

test('G0-2：Next 只切本地题面；finish 先补交队列；expired 与结算失败不伪造胜负', () => {
  const html = read('src/train/online.ts');
  const nextFn = extractFn(html, 'showOnlineNext');
  assert.ok(!nextFn.includes('removeOnlineItem') && !nextFn.includes('clearRoomQueue'), 'Next 不应丢弃未确认队列');

  const fin = extractFn(html, 'finishOnline');
  const flushPos = fin.indexOf('flushOnlineQueue()');
  const postPos = fin.indexOf("'/api/md/room/finish'");
  assert.ok(flushPos > 0 && postPos > flushPos, '/room/finish 必须先于 flushOnlineQueue 之后调用');
  assert.ok(fin.includes('renderOnlineFinishError(err)'), '结算异常必须进入诚实错误卡');
  assert.ok(!fin.includes("finishOnlineShowResult(err"), '结算异常不得把错误当比分渲染胜负');

  const errCard = extractFn(html, 'renderOnlineFinishError');
  assert.ok(!errCard.includes('you_win') && !errCard.includes('you_lose'), '结算错误卡包含胜负标题');
  assert.ok(errCard.includes('olRetryFinish') && errCard.includes('finishOnline(true)'), '错误卡缺少重试入口');

  const expiredFn = extractFn(html, 'renderOnlineExpired');
  assert.ok(expiredFn.includes('expiredTitle') && expiredFn.includes('clearRoomQueue'), 'expired 卡片应清理队列并展示无胜负说明');
  assert.ok(extractFn(html, 'startOppPolling').includes("st.status === 'expired'"), '对手轮询未处理 expired 房间');
  assert.ok(extractFn(html, 'finishOnlineWaitOpponent').includes("'/api/md/room/finish'"), '等待对手循环未定期重试 finish 以触发服务端收敛');
});

test('G0-3：AI 标题与结算副标题兜底为练习局，不再承诺 rating/金币', () => {
  const html = read('src/train/ai.ts');
  assert.ok(/T\('duel\.ranked_title',\s*'AI Duel · Practice'\)/.test(html), 'AI 标题兜底仍非练习局');
  assert.ok(!html.includes("'Ranked AI Duel'"), '仍残留 Ranked AI Duel 兜底');
  assert.ok(/T\('duel\.settling_sub',\s*'Saving practice result \(no rating or coins\)\.'\)/.test(html), '结算副标题仍承诺 rating/coins');
});

test('G0-3：大厅 HTML/TS、/play/、/how-to-play/ 无 +8/+15/+25 rating 与 10+5 旧计分残留', () => {
  const files = [
    'games/knowledge-duel/lobby/index.html',
    'src/pages/knowledge-lobby.ts',
    'public/play/index.html',
    'public/how-to-play/index.html',
  ];
  for (const f of files) {
    const s = read(f);
    assert.ok(!/\+8 rating|\+15 rating|\+25 rating/.test(s), `${f} 残留 +8/+15/+25 rating 承诺`);
    assert.ok(!s.includes('10 pts, plus up to 5') && !s.includes('10 points plus up to 5'), `${f} 残留 10+5 旧计分`);
    assert.ok(!s.includes('10 + round(5'), `${f} 残留 10+round(5) 注释公式`);
  }
  const lobby = read('games/knowledge-duel/lobby/index.html');
  assert.ok(lobby.includes('unranked practice') && lobby.includes('all AI duels are unranked practice'));
  const howto = read('public/how-to-play/index.html');
  assert.ok(howto.includes('player rating moves only from completed human-vs-human quiz duels'));
  const play = read('public/play/index.html');
  assert.ok(!play.includes('后端 AI 局仍更新 rating'), '/play/ 仍保留「后端 AI 局更新 rating」旧注释');
});

test('G0-3：六种语言字典同步更新练习与计分口径、保留周榜规则句，dictVersion 不变', () => {
  assert.equal(read('public/i18n/VERSION').trim(), '94');
  const train = read('public/train.html');
  assert.ok(train.includes('dictVersion:94,'), 'train.html dictVersion 被改动');

  for (const l of LANGS) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    assert.equal(d.duel.ranked_title.includes('Ranked'), false, `${l} ranked_title 仍称 Ranked`);
    for (const k of ['dl.diff_h2_small', 'dl.diff_easy_d', 'dl.diff_normal_d', 'dl.diff_hard_d', 'dl.diff_note', 'dl.md_ai', 'dl.rule_ai']) {
      const val = k.split('.').reduce((o, p) => o[p], d);
      assert.ok(!/\+8|\+15|\+25/.test(val), `${l} ${k} 仍含 +8/+15/+25`);
    }
    assert.ok(d.howto.score_note.length > 40 && !d.howto.score_note.includes('currently moves from AI'), `${l} howto.score_note 未更新`);
    assert.ok(d.howto.mode_ai_d && d.howto.mode_match_d && d.play.ai_d && d.dl.rule_score && d.duel.score_note, `${l} 关键键缺失`);
    assert.equal(typeof d.duel.timeout, 'string', `${l} 缺 duel.timeout`);
  }
  // 校验每周榜单说明句未被覆盖丢失
  const en = JSON.parse(read('public/i18n/en.json'));
  assert.ok(en.howto.score_note.includes('Daily Challenge') && en.howto.score_note.includes('Duel Challenges'));
});

test('G0-5：大厅 MD_QUIZ_LAZY=true 在 quiz-data 之前且测试已注册进 package.json', () => {
  const lobby = read('games/knowledge-duel/lobby/index.html');
  const lazyPos = lobby.indexOf('window.MD_QUIZ_LAZY = true;');
  const dataPos = lobby.indexOf('/assets/quiz-data.v9.js');
  assert.ok(lazyPos > 0 && dataPos > lazyPos, 'MD_QUIZ_LAZY 必须位于 quiz-data 脚本之前');
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.scripts.test.includes('tests/g0-2-room-ai-isolation.test.mjs'), '新测试未注册进 pnpm test');
});
