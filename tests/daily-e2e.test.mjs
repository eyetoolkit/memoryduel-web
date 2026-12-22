/* P0-3：Daily 挑战浏览器级 E2E（jsdom 驱动真实 inline script）
   验证完整流程：today 装载 → 开局 → 逐题作答 → 交卷 → 成绩页复盘。
   不依赖 Windows/Edge CDP，可在容器/CI 用 node --test 自动跑。
   mock fetch 提供真实格式的 API 响应，并捕获 submit payload 做断言。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTML = fs.readFileSync(path.join(ROOT, 'public/daily/index.html'), 'utf8');
const N = 10;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 构造 10 题 mock：answer 为正确选项下标，全部答 A(index 0) 以便确定性断言
const QUESTIONS = Array.from({ length: N }, (_, i) => ({
  qid: `q${i + 1}`, cat: 'science', q: `第${i + 1}题？`,
  options: ['A0', 'B1', 'C2', 'D3'], answer: i % 4, explain: `解析${i + 1}`,
}));
const TODAY = {
  date: '2026-12-22', questions: QUESTIONS, windowMs: 15000,
  streak: 3, players: 42, rank: 7,
  top: [{ rank: 1, name: 'Alice', correct: 10, score: 120, me: false }],
};
const SUBMIT_RESULT = {
  score: 60, correct: 4, ms: 42000,
  marks: QUESTIONS.map((q, i) => ({ pick: 0, answer: q.answer, ok: 0 === q.answer, explain: q.explain })),
  streak: 4, players: 43, rank: 6, coins: 23,
  top: [{ rank: 6, name: 'You', correct: 4, score: 60, me: true }],
  replayed: false,
};

// 从 HTML 抽出主 inline script（含 boot/startRun/finish 的那段，跳过短的配置/主题脚本）
function mainInlineScript(html) {
  const blocks = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  return blocks.filter((s) => s.includes('function boot()') && s.includes('kdaily/submit')).join('\n');
}

async function until(fn, ms = 8000, step = 20) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await sleep(step); }
  return false;
}

// 清理页面里其它 script 标签，只留主脚本，避免外部 i18n.js 加载噪声
function stripScriptsToMain(html) {
  const main = mainInlineScript(html);
  assert.ok(main, '应在 daily/index.html 找到主 inline script（含 boot 与 kdaily/submit）');
  return html.replace(/<script(?:\s[^>]*)?>[\s\S]*?<\/script>/g, '') + `<script>${main}</script>`;
}

test('P0-3 daily 页存在可测的 inline script 与 3 个 API 端点', () => {
  const main = mainInlineScript(HTML);
  assert.ok(main.includes('/api/md/session'), '应调用 session');
  assert.ok(main.includes('/api/md/kdaily/today'), '应调用 today');
  assert.ok(main.includes('/api/md/kdaily/submit'), '应调用 submit');
});

test('P0-3 daily 完整流程：装载 → 开局 → 10 题作答 → 交卷 → 成绩复盘', { timeout: 20000 }, async () => {
  const calls = [];
  const html = stripScriptsToMain(HTML);
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(e.message));

  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://www.memoryduel.com/daily/',
    virtualConsole: vc,
    beforeParse(window) {
      window.scrollTo = () => {};
      window.fetch = async (url, opt = {}) => {
        calls.push({ url, method: opt.method || 'GET', body: opt.body ? JSON.parse(opt.body) : null });
        let data;
        if (url.includes('/api/md/session')) data = { ok: true, data: { pid: 'test-pid', token: 'test-token' } };
        else if (url.includes('/api/md/kdaily/today')) data = { ok: true, data: TODAY };
        else if (url.includes('/api/md/kdaily/submit')) data = { ok: true, data: SUBMIT_RESULT };
        else throw new Error('unexpected fetch ' + url);
        return { ok: true, status: 200, json: async () => data };
      };
      // 缩短每题推进延迟：320ms→5ms，超时跳过 220ms→5ms，环形动画 60ms→5ms
      const realST = window.setTimeout.bind(window);
      window.setTimeout = (fn, ms, ...a) => realST(fn, ms >= 200 ? 5 : ms, ...a);
    },
  });
  const { window } = dom;
  const doc = window.document;
  const $ = (id) => doc.getElementById(id);

  try {
    // 1) boot 完成：intro 视图可见、题号/日期/统计渲染
    assert.ok(await until(() => $('kdNo')?.textContent === '#356'), 'boot 应完成并计算 dayNo');
    assert.equal($('kdTotal').textContent, String(N), 'today 应渲染题量 10');
    assert.equal($('kdNo').textContent, '#356', 'dayNo 应据 2026-12-22 计算为 356');
    assert.equal($('kdPlayersTxt').textContent, '42');
    assert.equal($('kdStreakTxt').textContent, '3 days');
    assert.equal($('kdBoard').querySelectorAll('.kd-row').length, 1, '排行榜应渲染 1 行');
    assert.equal($('viewIntro').hidden, false, '未开局应显示 intro');
    assert.equal($('viewPlay').hidden, true);

    // 2) 开局：点 Start → play 视图、第一题渲染、4 个选项
    $('kdStart').click();
    assert.ok(await until(() => $('viewPlay').hidden === false), '开局应切到 play 视图');
    assert.equal($('kdIdx').textContent, '1');
    assert.equal($('kdQ').textContent, '第1题？');
    assert.equal($('kdOpts').children.length, 4, '应渲染 4 个选项');

    // 3) 逐题作答：每题点第一个选项（index 0），等待推进
    for (let i = 0; i < N; i++) {
      assert.ok(await until(() => $('kdIdx')?.textContent === String(i + 1)), `应推进到第 ${i + 1} 题`);
      assert.equal($('kdOpts').children.length, 4, `第 ${i + 1} 题应有 4 选项`);
      const btn = $('kdOpts').children[0];
      btn.click();
    }

    // 4) 交卷：submit 被调用一次，payload 含 10 个有效答案
    assert.ok(await until(() => $('viewResult').hidden === false), '交卷后应切到 result 视图');
    const submit = calls.filter((c) => c.url.includes('kdaily/submit'));
    assert.equal(submit.length, 1, 'submit 应恰好调用 1 次');
    assert.equal(submit[0].body.answers.length, N, 'payload 应含 10 个答案');
    assert.deepEqual(submit[0].body.answers.map((a) => a.qid), QUESTIONS.map((q) => q.qid), '答案 qid 顺序应一致');
    assert.ok(submit[0].body.answers.every((a) => a.pick === 0 && typeof a.ms === 'number'), '每题应记录 pick 与耗时');

    // 5) 成绩页：分数/复盘/十格/排行榜刷新
    assert.equal($('kdScore').textContent, '60', '成绩页应显示服务端返回分数');
    assert.equal($('kdGrid').querySelectorAll('i').length, N, '应渲染 10 格战绩');
    const expectOk = SUBMIT_RESULT.marks.filter((m) => m.ok).length;
    assert.equal($('kdGrid').querySelectorAll('i.ok').length, expectOk, '正确格数应与 marks.ok 一致');
    assert.equal($('kdReview').querySelectorAll('.kd-rv').length, N, '复盘应含 10 条');
    assert.equal($('kdPlayersTxt').textContent, '43', '交卷后玩家数应刷新');
    assert.equal($('kdStreakTxt').textContent, '4 days', '连击应更新为 4');
    assert.equal($('kdBoard').querySelector('.kd-row.me')?.querySelector('.sc')?.textContent, '60', '应在排行榜高亮自己');

    // 6) 网络错误：零 jsdomError（fetch 已 mock，不应有未捕获异常）
    assert.deepEqual(errors, [], '不应有未捕获的 jsdom 错误');
  } finally {
    window.close();
  }
});

test('P0-3 已提交重放（today.played）直接进成绩页，不重做题', { timeout: 8000 }, async () => {
  const html = stripScriptsToMain(HTML);
  const played = { ...TODAY, played: { score: 90, correct: 9, ms: 30000, marks: [], coins: 30 } };
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://www.memoryduel.com/daily/',
    beforeParse(window) {
      window.scrollTo = () => {};
      window.fetch = async (url, opt = {}) => {
        let data;
        if (url.includes('session')) data = { ok: true, data: { pid: 'u', token: 't' } };
        else if (url.includes('today')) data = { ok: true, data: played };
        else if (url.includes('submit')) data = { ok: true, data: played.played };
        return { ok: true, status: 200, json: async () => data };
      };
      const realST = window.setTimeout.bind(window);
      window.setTimeout = (fn, ms, ...a) => realST(fn, ms >= 200 ? 5 : ms, ...a);
    },
  });
  const { window } = dom;
  const $ = (id) => window.document.getElementById(id);
  try {
    assert.ok(await until(() => $('kdNo')?.textContent === '#356'), 'boot 应完成');
    assert.ok(await until(() => $('viewResult').hidden === false), '已提交应直接进 result');
    assert.equal($('kdScore').textContent, '90');
    assert.equal($('viewPlay').hidden, true, '不应进入 play 视图');
    assert.equal($('kdNextNote').textContent.includes('Already submitted') ||
                 $('kdNextNote').textContent.includes('明日') ||
                 $('kdNextNote').textContent.includes('tomorrow'), true, '应显示今日已提交提示');
  } finally { window.close(); }
});

test('P2-1 daily 分享回流闭环：首方 UV 像素 + 分享卡 PNG + 回流参数', () => {
  // 1) 接入第一方 /__uv 计数链路（此前 daily 页漏挂 analytics.js，日 UV 不可追踪）
  assert.match(HTML, /<script src="\/shared\/analytics\.js\?v=[^"]+" defer><\/script>/, 'daily 应加载 /shared/analytics.js（/__uv 计数）');
  assert.ok(HTML.includes('/shared/consent.css'), 'daily 应配 consent.css 样式');
  // 2) 分享卡：加载共用引擎、按钮、隐藏 canvas、memory 站点品牌
  assert.match(HTML, /<script src="\/shared\/share-card\.js\?v=[^"]+"><\/script>/, 'daily 应加载 /shared/share-card.js');
  assert.ok(HTML.includes('id="kdCard"') && HTML.includes('id="kdCardCanvas"'), '应存在分享卡按钮与 canvas');
  assert.ok(HTML.indexOf('/shared/share-card.js') < HTML.indexOf('function shareText()'), 'share-card 引擎需在主脚本前加载');
  assert.ok(HTML.includes("window.ShareCard.renderCard(cv, buildShareCard(), 'memory')"), '分享卡应使用 memory 站点品牌渲染');
  assert.ok(HTML.includes("window.ShareCard.downloadCard(cv, 'memoryduel-daily-'"), '分享卡应导出 PNG 文件');
  // 3) 回流路径带 ref=share，便于区分分享带来的访问
  assert.ok(HTML.includes('https://www.memoryduel.com/daily/?ref=share'), '分享链接应带 ref=share 回流参数');
  assert.ok(HTML.includes("$('kdCard').addEventListener('click', doCard)"), '分享卡按钮需绑定点击');
  // 4) 构建分享卡数据的关键字段存在（标题比分、连胜/fire、日期）
  for (const needle of ['buildShareCard', 'metaLines', 'DAY STREAK', 'card_cta']) {
    assert.ok(HTML.includes(needle), 'buildShareCard 应包含 ' + needle);
  }
});

