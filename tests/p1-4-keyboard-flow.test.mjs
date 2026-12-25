/**
 * P1-4：键盘流与可访问性基线测试。
 * 1) 纯函数意图矩阵（1-4/A-D 映射、输入框/IME/修饰键/弹层守卫、按钮原生激活防双触发）；
 * 2) 真实构建压缩 bundle 在 JSDOM 中端到端键盘验收（选选项、防双答、Enter/Space 下一题与再来一局、
 *    ? 帮助弹层开关与 Esc 焦点归还、按钮聚焦不双触发、输入框聚焦不劫持）；
 * 3) 对比度与静态契约检查。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';
import * as M from '../public/js/duel-result.mjs';
import { optionIndexFromEvent, isTextEntryTarget, isEnabledControlTarget, resolveKeyIntent } from '../src/train/keyboard.ts';
import { renderOptionsHtml } from '../src/train/render.ts';
import { loadTrainBundle, trainHtmlWithoutScripts } from './helpers/train-bundle.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, ms = 10000, step = 15) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await sleep(step); }
  return false;
}

const BASE_CTX = {
  helpOpen: false, modalOpen: false, stageActive: true, battleCardVisible: true,
  canPickOption: true, optionCount: 4, canAdvance: false, canRestart: false,
  targetIsTextEntry: false, targetIsEnabledControl: false,
};

test('P1-4 纯函数：1–4 / A–D 映射与 IME/修饰键守卫', () => {
  assert.deepEqual([1, 2, 3, 4].map((n) => optionIndexFromEvent({ key: String(n) })), [0, 1, 2, 3]);
  assert.deepEqual(['a', 'b', 'c', 'd'].map((k) => optionIndexFromEvent({ key: k })), [0, 1, 2, 3]);
  assert.deepEqual(['A', 'B', 'C', 'D'].map((k) => optionIndexFromEvent({ key: k })), [0, 1, 2, 3]);
  assert.equal(optionIndexFromEvent({ key: '1', code: 'Numpad3' }), 0, 'key 优先');
  assert.equal(optionIndexFromEvent({ key: 'Process', code: 'Numpad2' }), -1);
  assert.equal(optionIndexFromEvent({ key: 'Unidentified', code: 'Numpad2' }), 1, '小键盘 Numpad2 支持');
  for (const k of ['5', '0', 'e', 'Enter', ' ', '/', '?', 'Escape', '中']) assert.equal(optionIndexFromEvent({ key: k }), -1, '非选项键 ' + k);
  assert.equal(optionIndexFromEvent({ key: '1', ctrlKey: true }), -1);
  assert.equal(optionIndexFromEvent({ key: 'a', metaKey: true }), -1);
  assert.equal(optionIndexFromEvent({ key: 'b', altKey: true }), -1);
  assert.equal(optionIndexFromEvent({ key: 'a', isComposing: true }), -1);
  assert.equal(optionIndexFromEvent({ key: 'a', keyCode: 229 }), -1);
});

test('P1-4 纯函数：输入框/富文本与原生按钮判定', () => {
  assert.equal(isTextEntryTarget({ tagName: 'INPUT' }), true);
  assert.equal(isTextEntryTarget({ tagName: 'TEXTAREA' }), true);
  assert.equal(isTextEntryTarget({ tagName: 'SELECT' }), true);
  assert.equal(isTextEntryTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isTextEntryTarget({ tagName: 'SPAN', closest: (s) => (s.includes('contenteditable') ? { tagName: 'DIV' } : null) }), true);
  assert.equal(isTextEntryTarget({ tagName: 'DIV' }), false);
  assert.equal(isTextEntryTarget({ tagName: 'BODY' }), false);
  assert.equal(isTextEntryTarget(null), false);

  assert.equal(isEnabledControlTarget({ tagName: 'BUTTON' }), true);
  assert.equal(isEnabledControlTarget({ tagName: 'BUTTON', disabled: true }), false, '禁用按钮不拦截 Enter（鼠标点选项后焦点可能还在按钮上）');
  assert.equal(isEnabledControlTarget({ tagName: 'BUTTON', getAttribute: (n) => (n === 'aria-disabled' ? 'true' : null) }), false);
  assert.equal(isEnabledControlTarget({ tagName: 'A', getAttribute: (n) => (n === 'href' ? '/x' : null), closest: () => ({ tagName: 'A', getAttribute: (n) => (n === 'href' ? '/x' : null) }) }), true);
  assert.equal(isEnabledControlTarget({ tagName: 'DIV' }), false);
});

test('P1-4 纯函数：resolveKeyIntent 全守卫矩阵', () => {
  assert.deepEqual(resolveKeyIntent({ key: '1' }, BASE_CTX), { type: 'option', index: 0 });
  assert.deepEqual(resolveKeyIntent({ key: 'D' }, BASE_CTX), { type: 'option', index: 3 });
  assert.deepEqual(resolveKeyIntent({ key: '1' }, { ...BASE_CTX, stageActive: false }), { type: 'none' }, '未进对战舞台数字不选选项');
  assert.deepEqual(resolveKeyIntent({ key: '1' }, { ...BASE_CTX, canPickOption: false }), { type: 'none' }, '已作答禁用时不再选选项');
  assert.deepEqual(resolveKeyIntent({ key: '1' }, { ...BASE_CTX, modalOpen: true }), { type: 'none' }, '其他弹层打开不选选项');

  // 输入框聚焦与 IME
  for (const k of ['1', 'a', 'Enter', ' ', '?']) {
    assert.deepEqual(resolveKeyIntent({ key: k }, { ...BASE_CTX, targetIsTextEntry: true }), { type: 'none' }, '输入框聚焦忽略 ' + k);
  }
  assert.deepEqual(resolveKeyIntent({ key: '?', isComposing: true }, BASE_CTX), { type: 'none' });
  assert.deepEqual(resolveKeyIntent({ key: '?', ctrlKey: true }, BASE_CTX), { type: 'none' }, 'Ctrl+/ 浏览器查找不被劫持');

  // 帮助弹层开关与 Tab 圈定
  assert.deepEqual(resolveKeyIntent({ key: '?' }, BASE_CTX), { type: 'open-help' });
  assert.deepEqual(resolveKeyIntent({ key: '/' , shiftKey: true }, BASE_CTX), { type: 'open-help' });
  assert.deepEqual(resolveKeyIntent({ key: 'Escape' }, { ...BASE_CTX, helpOpen: true }), { type: 'close-help' });
  assert.deepEqual(resolveKeyIntent({ key: '?' }, { ...BASE_CTX, helpOpen: true }), { type: 'close-help' });
  assert.deepEqual(resolveKeyIntent({ key: 'Tab', shiftKey: true }, { ...BASE_CTX, helpOpen: true }), { type: 'trap-tab' });
  assert.deepEqual(resolveKeyIntent({ key: '1' }, { ...BASE_CTX, helpOpen: true }), { type: 'none' });

  // Enter/Space：下一题优先、结果页再来一局、按钮聚焦防双触发
  const advCtx = { ...BASE_CTX, canPickOption: false, canAdvance: true };
  assert.deepEqual(resolveKeyIntent({ key: 'Enter' }, advCtx), { type: 'advance' });
  assert.deepEqual(resolveKeyIntent({ key: ' ' }, advCtx), { type: 'advance' });
  assert.deepEqual(resolveKeyIntent({ key: 'Enter' }, { ...advCtx, targetIsEnabledControl: true }), { type: 'none' }, '聚焦按钮时交给原生 click');
  const resCtx = { ...BASE_CTX, canPickOption: false, canAdvance: false, canRestart: true };
  assert.deepEqual(resolveKeyIntent({ key: 'Enter' }, resCtx), { type: 'restart' });
  assert.deepEqual(resolveKeyIntent({ key: ' ' }, resCtx), { type: 'restart' });
  assert.deepEqual(resolveKeyIntent({ key: 'Enter' }, { ...resCtx, canRestart: false }), { type: 'none' }, '在线结算无再来一局时 Enter 不误触');
});

test('P1-4 渲染与样式静态契约：角标、aria-keyshortcuts、Esc 与隐藏样式、对比度色值', () => {
  const html = renderOptionsHtml(['<b>A1</b>', 'B2', 'C3', 'D4']);
  assert.ok(html.includes('aria-keyshortcuts="1"') && html.includes('aria-keyshortcuts="4"'));
  assert.ok(html.includes('<kbd class="opt-num" aria-hidden="true">1</kbd>'));
  assert.ok(!html.includes('<b>A1</b>'), '选项文本仍全部转义');
  assert.ok(!/\son\w+\s*=/i.test(html), '无内联事件属性');

  const th = read('public/train.html');
  assert.ok(th.includes('id="kbdHelpBtn"') && th.includes('aria-haspopup="dialog"'));
  assert.ok(th.includes('.kbd-help-modal[hidden]{display:none!important}'), '防 display:flex 覆盖 hidden 属性导致弹层常显');
  const homeCss = read('src/styles/home-arena.css');
  assert.ok(!homeCss.includes('color:#7B8199') && !homeCss.includes('color:#9298AD'), '首页浅灰低对比色已替换');
  assert.ok(homeCss.includes('font:700 12px var(--mono);color:#5B6079}'), 'Step 编号对比度修复');
  const lobCss = read('src/styles/knowledge-lobby.css');
  assert.ok(lobCss.includes('text-align:center;color:#B8C0DC;font-size:13px'), '大厅 kb-foot 深色底浅字色');
  assert.ok(th.includes('.battle-explain b.ex-ok{color:#166534}') && th.includes('.battle-result .rv-badge.ok{color:#166534}') && th.includes('.battle-result.win h2{color:#166534}'), '对局/复盘答对徽标与胜利标题浅色底深绿字');
  assert.ok(th.includes('.battle-explain b.ex-bad{color:#B91C1C}') && th.includes('.battle-result .rv-badge.bad{color:#B91C1C}'), '对局/复盘答错徽标浅色底深红字');
  assert.ok(th.includes('html[data-theme="dark"] .battle-explain b.ex-ok,html[data-theme="dark"] .battle-result .rv-badge.ok') && th.includes('color:#4ADE80'), '暗色答对徽标浅绿字');
  assert.ok(th.includes('html[data-theme="dark"] .battle-explain b.ex-bad,html[data-theme="dark"] .battle-result .rv-badge.bad') && th.includes('color:#F87171'), '暗色答错徽标浅红字');
  assert.ok(th.includes('html[data-theme="dark"] .battle-result .res-chip,html[data-theme="dark"] .battle-result .res-review summary{color:#A5B4FC}'), '暗色结算 chip 与复盘 summary 浅靛字');
  assert.ok(homeCss.includes('html[data-theme="dark"] body.home-arena .ar-step-n{color:#A5B4FC}'), '首页暗色 Step 编号浅靛字');
  assert.ok(lobCss.includes('html[data-theme="dark"] .kb-hero h1 em{color:#818CF8}') && lobCss.includes('html[data-theme="dark"] .kb-tag.is-gold{color:#A5B4FC}'), '大厅暗色 em 与 is-gold 标签对比度修复');
  const homeHtml = read('index.html');
  assert.ok(homeHtml.includes('html[data-theme="dark"] .ar-daily-cta:not(.done){color:#0E1026}'), '首页暗色 daily CTA 深字压提亮底');
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.scripts.test.includes('tests/p1-4-keyboard-flow.test.mjs'));
});

test('P1-4 真实 bundle JSDOM：数字/字母选选项、Enter/Space 推进与重开、帮助弹层、输入框防劫持', { timeout: 60000 }, async () => {
  const BUNDLE = loadTrainBundle();
  assert.ok(BUNDLE.html.includes('id="kbdHelpBtn"'), '构建产物含帮助按钮');
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(e.message));
  const calls = [];
  let startCount = 0;

  const dom = new JSDOM(trainHtmlWithoutScripts(BUNDLE.html), {
    runScripts: 'outside-only', pretendToBeVisual: true,
    url: 'https://www.memoryduel.com/train?mode=ai&cat=science&lang=en',
    virtualConsole: vc,
    beforeParse(window) {
      window.MDDuelResult = M;
      window.alert = () => {};
      window.prompt = () => null;
      try { window.localStorage.setItem('md_session', JSON.stringify({ pid: 'kb-pid', token: 'tok' })); } catch (e) {}
      window.setTimeout = ((orig) => (fn, ms, ...a) => orig(fn, Number(ms) >= 200 ? 5 : Number(ms), ...a))(window.setTimeout.bind(window));
      window.fetch = async (url, opt = {}) => {
        const u = String(url);
        const body = opt.body ? JSON.parse(opt.body) : null;
        calls.push({ url: u, body });
        let data = null;
        if (u.includes('/api/md/session')) data = { ok: true, data: { pid: 'kb-pid', token: 'tok' } };
        else if (u.includes('/api/md/duel/start')) {
          startCount++;
          const tag = 'KB-G' + startCount;
          const qs = Array.from({ length: 10 }, (_, i) => ({
            qid: `${tag}-q${i}`, q: `${tag} Question ${i + 1}`, options: [`${tag}-A${i}`, `${tag}-B${i}`, `${tag}-C${i}`, `${tag}-D${i}`], difficulty: 'easy',
          }));
          data = { ok: true, data: { duelId: `${tag}-duel`, questions: qs, bot: qs.map(() => ({ thinkMs: 5, option: 1, gained: 8 })) } };
        } else if (u.includes('/api/md/duel/reveal')) {
          const ok = body.option === 0;
          data = { ok: true, data: { round: body.round, yourOption: body.option, correctOption: 0, correct: ok, yourGained: ok ? 12 : 0, mult: body.round === 9 ? 2 : 1, streakMult: 1, streak: 1, explain: `${body.duelId} explain ${body.round + 1}` } };
        } else if (u.includes('/api/md/duel/result')) {
          data = {
            ok: true, data: {
              youScore: 100, botScore: 80, outcome: 'win', practice: false, rating: 1000, ratingDelta: 0, coinsEarned: 0,
              perQuestion: body.answers.map((a, i) => ({ round: i, yourOption: a.option, correctOption: 0, correct: a.option === 0, yourGained: a.option === 0 ? 12 : 0, botGained: 8 })),
            },
          };
        } else {
          throw new Error('unexpected fetch ' + u);
        }
        return { ok: true, status: 200, json: async () => data };
      };
    },
  });

  const { window } = dom;
  const doc = window.document;
  const $ = (id) => doc.getElementById(id);
  const press = (key, opts = {}, target = null) => {
    const ev = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...opts });
    (target || doc.body).dispatchEvent(ev);
    return ev;
  };

  try {
    window.eval(BUNDLE.code);
    assert.ok(await until(() => {
      const b = doc.querySelectorAll('#battleOptions .battle-opt');
      return b.length === 4 && !b[0].disabled && $('battleQuestion').textContent.includes('KB-G1');
    }), 'G1 首题就绪');

    // 1) 数字 1 选 A 选项，连按第二次防双答；Enter 推进到第 2 题
    press('1');
    assert.ok(await until(() => $('battleExplain').classList.contains('show')), '按 1 后揭晓出现');
    press('1');
    assert.equal(calls.filter((c) => c.url.includes('/duel/reveal')).length, 1, '已作答后连按不重复 reveal');
    const advEv = press('Enter');
    assert.equal(advEv.defaultPrevented, true, '处理后的 Enter preventDefault 防原生按钮二次触发');
    assert.ok(await until(() => $('battleCur').textContent === '2' && !$('battleExplain').classList.contains('show') || ($('battleCur').textContent === '2' && doc.querySelectorAll('#battleOptions .battle-opt:not(:disabled)').length === 4)), 'Enter 推进到第 2 题');

    // 2) 第 2 题：输入框聚焦时不劫持 1/a/?/Enter
    const inp = doc.createElement('input');
    inp.type = 'text';
    doc.body.appendChild(inp);
    inp.focus();
    press('1', {}, inp);
    press('a', {}, inp);
    press('Enter', {}, inp);
    press('?', {}, inp);
    assert.equal($('battleExplain').classList.contains('show'), false, '输入框内按键未答题');
    assert.equal($('battleCur').textContent, '2', '输入框内 Enter 未跳题');
    assert.ok(!$('kbdHelpModal') || $('kbdHelpModal').hidden, '输入框内 ? 未弹帮助');
    inp.remove();

    // 3) IME 组合态按键不选选项
    press('a', { isComposing: true });
    assert.equal($('battleExplain').classList.contains('show'), false, 'IME 组合输入不误触答题');

    // 4) ? 打开帮助弹层 → 弹层内按键不答题 → Esc 关闭并归还焦点
    doc.body.focus();
    press('?', {}, doc.body);
    assert.ok($('kbdHelpModal') && !$('kbdHelpModal').hidden, '按 ? 帮助弹层打开');
    assert.equal(doc.activeElement && doc.activeElement.id, 'kbdHelpClose', '帮助弹层打开聚焦关闭按钮');
    press('b', {}, doc.body);
    assert.equal($('battleExplain').classList.contains('show'), false, '帮助弹层内按字母不选选项');
    press('Tab', {}, doc.body);
    assert.equal(doc.activeElement && doc.activeElement.id, 'kbdHelpClose', 'Tab 焦点圈定在弹层关闭按钮');
    press('Escape', {}, doc.body);
    assert.equal($('kbdHelpModal').hidden, true, 'Esc 关闭帮助弹层');
    press('?', {}, doc.body);
    assert.equal($('kbdHelpModal').hidden, false, '再次 ? 打开帮助');
    press('?', {}, doc.body);
    assert.equal($('kbdHelpModal').hidden, true, '再次 ? 切换关闭帮助');

    // 5) 第 2 题用字母 B（key b）选选项 → 按钮聚焦时 Enter 不手动跳题（防双触发）→ 点击下一题
    press('b', {}, doc.body);
    assert.ok(await until(() => $('battleExplain').classList.contains('show')), '按 b 后第 2 题揭晓');
    assert.ok(doc.querySelectorAll('#battleOptions .battle-opt')[1].classList.contains('picked'), 'B 对应下标 1 按钮 picked');
    assert.ok(await until(() => !!$('battleNext')), '#battleNext 已渲染');
    $('battleNext').focus();
    const btnEv = press('Enter', {}, $('battleNext'));
    assert.equal(btnEv.defaultPrevented, false, '聚焦按钮时 Enter 不 preventDefault，交原生激活');
    assert.equal($('battleCur').textContent, '2', '聚焦按钮按 Enter 全局处理器未手动跳题');

    // 剩余题目混用数字与字母键作答、Space/Enter 推进到结算
    for (let r = 1; r < 10; r++) {
      // r=1 已完成第 2 题，点 Next 进第 3 题；后续直接键盘
      if (r === 1) { $('battleNext').click(); continue; }
      assert.ok(await until(() => {
        const opts = doc.querySelectorAll('#battleOptions .battle-opt');
        return opts.length === 4 && !opts[0].disabled && $('battleCur').textContent === String(r + 1);
      }), `第 ${r + 1} 题键盘就绪`);
      press(['1', '2', '3', '4'][r % 4]);
      assert.ok(await until(() => $('battleExplain').classList.contains('show') && !!$('battleNext')), `第 ${r + 1} 题揭晓`);
      press(' ');
    }
    assert.ok(await until(() => doc.querySelectorAll('#resReviewSlot .rv-item').length === 10), '10 题打完出复盘');
    assert.ok($('resPlayAgain'), 'AI 结算有再来一局按钮');

    // 结算页 body 聚焦按 Enter → 客户端重开第二局（不整页刷新）
    doc.body.focus();
    press('Enter', {}, doc.body);
    assert.ok(await until(() => $('battleQuestion').textContent.includes('KB-G2') && doc.querySelectorAll('#battleOptions .battle-opt:not(:disabled)').length === 4), 'Enter 触发再来一局进入 G2');
    const resDuelIds = calls.filter((c) => c.url.includes('/duel/result')).map((c) => c.body.duelId);
    assert.deepEqual(resDuelIds, ['KB-G1-duel'], '第一局只提交一次 result，重开只拉新局');
    assert.deepEqual(errors, [], '零 jsdomError（若发生 location.reload 必报错）');
  } finally {
    window.close();
  }
});
