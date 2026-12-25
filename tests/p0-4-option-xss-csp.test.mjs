/* P0-4：选项 XSS 转义 + CSP script-src-attr 'none' + 内联事件/javascript: 清理
   1) _headers 静态契约：全局 /* 与两处 embed 覆盖 CSP 均含 script-src-attr 'none'，frame-ancestors 契约不变
   2) 源码静态契约：train.html / sidebar.js / 404.html 无内联事件与可执行 javascript:，public 全局兜底扫描
   3) jsdom 行为：本地练习选项注入 <img onerror> 按纯文本渲染不执行、答题揭晓与复盘全链路无注入节点
   4) jsdom 行为：sidebar 站点切换事件委托、404 返回按钮 history.back */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';
import * as M from '../public/js/duel-result.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const HTML = read('public/train.html');
const HEADERS = read('public/_headers');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, ms = 8000, step = 10) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await sleep(step); }
  return false;
}

function mainInlineScript(html) {
  const blocks = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  return blocks.filter((s) => s.includes('function renderResult(') && s.includes('function bootBattle(')).join('\n');
}

function stripToMainScript(html) {
  const main = mainInlineScript(html);
  assert.ok(main, 'train.html 应含主对战 inline script');
  return html.replace(/<script(?:\s[^>]*)?>[\s\S]*?<\/script>/g, '') + `<script>${main}</script>`;
}

test('P0-4 _headers CSP：全部 CSP（含 embed 覆盖块）带 script-src-attr none，防 clickjacking 指令不变', () => {
  const cspLines = HEADERS.split('\n').filter((l) => /^\s*Content-Security-Policy:/.test(l));
  assert.equal(cspLines.length, 3, '应有全局 + /embed/daily + /embed/daily/ 三条 CSP');
  for (const line of cspLines) {
    assert.ok(line.includes("script-src-attr 'none';"), `CSP 缺 script-src-attr 'none': ${line.trim()}`);
    assert.ok(line.includes("script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com;"), 'script-src 指令需保留以支持现有内联脚本');
  }
  const blocks = HEADERS.split(/\n(?=\S)/);
  const star = blocks.find((b) => b.startsWith('/*\n'));
  assert.ok(star && star.includes("frame-ancestors 'self'") && star.includes('X-Frame-Options: SAMEORIGIN'), '全局 /* 防嵌套指令不变');
  for (const p of ['/embed/daily\n', '/embed/daily/\n']) {
    const b = blocks.find((x) => x.startsWith(p));
    assert.ok(b && b.includes('frame-ancestors *') && b.includes("script-src-attr 'none';"), `${p.trim()} 块契约完整`);
  }
});

test('P0-4 静态契约：内联事件属性与 javascript: 协议清零，选项渲染统一 escHtml', () => {
  assert.equal(HTML.includes('onclick='), false, 'train.html 不得含 onclick=');
  const main = mainInlineScript(HTML);
  assert.ok(main.includes("'<span>' + escHtml(options[i]) + '</span>'"), '本地练习选项必须 escHtml');
  assert.ok(main.includes('escHtml(options[i]) + \'</span></button>\''), '在线选项必须 escHtml');
  assert.ok(HTML.includes('dictVersion:94,'), 'dictVersion 保持 94');

  for (const f of ['public/js/sidebar.js', 'public/css/js/sidebar.js', 'public/404.html']) {
    const s = read(f);
    assert.ok(!s.includes('javascript:'), `${f} 不得含 javascript: URL`);
    assert.ok(!/\son\w+\s*=\s*["']/i.test(s), `${f} 不得含内联事件属性`);
  }
  assert.ok(HTML.includes('/js/sidebar.js?v=sb36'), 'train.html 引用新版 sidebar');
  assert.ok(read('public/terms/index.html').includes('/js/sidebar.js?v=sb36'), 'terms 引用 bump 后的 sidebar');

  // 全站 public/ 兜底门禁：防任何后续回潮。
  // 注：public/shared/site-header.js 是 eyetoolkit/fe-shared 跨站同步契约文件（CI sync:shared:check 锁定），
  // 其语言项保留 javascript:void(0) no-op——实测 script-src-attr 'none' 不拦 javascript: URL（归 script-src 管），
  // 故放行无负载的 javascript:void(0)，严禁一切可执行 javascript: 代码体与内联事件属性。
  const handlerRe = /\son(?:click|dblclick|error|load|mouseover|mouseout|focus|blur|input|change|submit|keydown|keyup|keypress)\s*=\s*["']/i;
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (/\.(html|js|mjs)$/.test(ent.name)) {
        const s = fs.readFileSync(p, 'utf8');
        assert.equal(handlerRe.test(s), false, `禁止新增内联事件属性: ${path.relative(ROOT, p)}`);
        assert.equal(s.replace(/javascript:void\(0\)/g, '').includes('javascript:'), false, `禁止新增可执行 javascript: URL: ${path.relative(ROOT, p)}`);
      }
    }
  };
  walk(path.join(ROOT, 'public'));
});

test('P0-4 jsdom 本地练习 XSS：恶意选项纯文本显示不执行，10 题作答与复盘全链路无注入节点', { timeout: 20000 }, async () => {
  const XSS_IMG = '<img src=x onerror="window.__xss=1">';
  const XSS_SVG = '<svg onload="window.__xss2=1"></svg>';
  const XSS_ATTR = '"><script>window.__xss3=1</script>';
  const ERR_STR = '<img src=x onerror="window.__xss=9"> 正确答案';

  const localPool = Array.from({ length: 12 }, (_, i) => ({
    qid: `xss${i}`, _rawLang: 'zh',
    q: `安全测试题干${i + 1}`,
    options: [XSS_IMG, XSS_SVG, XSS_ATTR, `正常选项D${i}`],
    ans: 0, explain: i === 0 ? ERR_STR : `解析${i + 1}`, diff: 1,
  }));

  const html = stripToMainScript(HTML);
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(e.message));
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true,
    url: 'https://www.memoryduel.com/train.html?mode=ai&cat=science&lang=zh',
    virtualConsole: vc,
    beforeParse(window) {
      window.MDDuelResult = M;
      window.alert = () => {};
      window.prompt = () => null;
      const realST = window.setTimeout.bind(window);
      window.setTimeout = (fn, ms, ...a) => realST(fn, ms >= 200 ? 5 : ms, ...a);
      window.MemoryDuelQuiz = {
        ready: true, setLang() {}, getLang: () => 'zh',
        byCategory: () => localPool,
        fetchBundle: async () => localPool.slice(),
      };
      window.fetch = async (url) => {
        const u = String(url);
        if (u.includes('/api/md/session')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { pid: 'pid-p04', token: 'tok-p04' } }) };
        if (u.includes('/api/md/duel/start')) return { ok: false, status: 503, json: async () => ({ ok: false, error: { code: 'DOWN', msg: 'mock down for local practice' } }) };
        return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) };
      };
    },
  });
  const { window } = dom;
  const doc = window.document;
  const $ = (id) => doc.getElementById(id);
  try {
    assert.ok(await until(() => $('battleOptions') && $('battleOptions').querySelectorAll('.battle-opt').length === 4), '本地练习降级成功并渲染首题选项');
    for (let round = 0; round < 10; round++) {
      assert.ok(await until(() => {
        const opts = $('battleOptions') ? $('battleOptions').querySelectorAll('.battle-opt') : [];
        return opts.length === 4 && !opts[0].disabled && $('battleCur') && Number($('battleCur').textContent) === round + 1;
      }), `第 ${round + 1} 题就绪`);

      const optsEl = $('battleOptions');
      assert.equal(optsEl.querySelector('img'), null, '选项区绝不能出现真实 <img> 节点');
      assert.equal(optsEl.querySelector('script, svg'), null, '选项区绝不能出现 <script>/<svg> 节点');
      const spans = [...optsEl.querySelectorAll('.battle-opt span:last-child')].map((el) => el.textContent);
      assert.equal(spans.length, 4);
      assert.ok(spans.includes(XSS_IMG) && spans.includes(XSS_SVG) && spans.includes(XSS_ATTR), '恶意串必须原样作为 textContent 显示');
      assert.ok(spans.some((s) => /^正常选项D\d+$/.test(s)), '正常选项文本保留');

      optsEl.querySelectorAll('.battle-opt')[0].click();
      assert.ok(await until(() => $('battleExplain') && $('battleExplain').classList.contains('show') && $('battleNext')), `第 ${round + 1} 题正常进入揭晓且 Next 按钮渲染`);
      assert.equal($('battleCard').querySelector('img[src="x"]'), null, '揭晓区同样不能注入 <img>');
      $('battleNext').click();
      await sleep(5);
    }
    assert.ok(await until(() => doc.querySelectorAll('#resReviewSlot .rv-item').length === 10), '练习结算复盘渲染 10 条');
    const reviewBox = doc.getElementById('resReviewSlot');
    assert.equal(reviewBox.querySelector('img, script, svg'), null, '复盘区无注入节点');
    assert.ok(reviewBox.innerHTML.includes('&lt;img src=x'), '复盘里恶意选项与解析均以转义文本存在');
    assert.equal(window.__xss, undefined, '__xss 从未被执行');
    assert.equal(window.__xss2, undefined, '__xss2 从未被执行');
    assert.equal(window.__xss3, undefined, '__xss3 从未被执行');
    assert.deepEqual(errors, [], '零未捕获 jsdomError');
  } finally {
    window.close();
  }
});

test('P0-4 jsdom sidebar.js：站点切换按钮去 onclick 改事件委托且点击生效', async () => {
  const code = read('public/js/sidebar.js');
  const vc = new VirtualConsole();
  const jsdomErrors = [];
  vc.on('jsdomError', (e) => jsdomErrors.push(e.message));
  const dom = new JSDOM('<!doctype html><html data-site="memory"><body><main><p>content</p></main></body></html>', {
    runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://www.memoryduel.com/train.html', virtualConsole: vc,
  });
  try {
    dom.window.eval(code);
    const doc = dom.window.document;
    assert.ok(doc.getElementById('triSidebar'), '侧栏注入成功');
    const items = [...doc.querySelectorAll('#sbSwitcher .sb-site-item')];
    assert.equal(items.length, 3, '三个站点切换按钮');
    for (const it of items) {
      assert.equal(it.getAttribute('onclick'), null, '不得有 onclick 属性');
      assert.ok(it.getAttribute('data-site-url'), '必须有 data-site-url');
    }
    const brandBtn = doc.getElementById('sbBrandBtn');
    brandBtn.click();
    assert.ok(doc.getElementById('sbSwitcher').classList.contains('show'), '品牌下拉按钮仍能正常展开');

    const cur = items.find((it) => it.getAttribute('data-site-url') === '#');
    assert.ok(cur, '当前站点按钮 data-site-url 为 #');
    cur.click(); // 同源 hash 跳转不触发 jsdom navigation 错误

    const other = items.find((it) => it.getAttribute('data-site-url') !== '#');
    other.click();
    assert.ok(await until(() => jsdomErrors.some((m) => /Not implemented: navigation/.test(m))), '点击他站按钮触发跳转逻辑（jsdom 记录 navigation 尝试）');
  } finally {
    dom.window.close();
  }
});

test('P0-4 jsdom 404.html：返回按钮改 href=/ 与 history.back，无 javascript:history', async () => {
  const nf = read('public/404.html');
  assert.ok(!nf.includes('javascript:'), '404 无 javascript:');
  const btnHtml = nf.match(/<a href="\/" id="nfBack"[^>]*>[\s\S]*?<\/a>/)[0];
  const inlineScripts = [...nf.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((s) => s.includes('nfBack'));
  assert.equal(inlineScripts.length, 1, '404 有 nfBack 绑定脚本');
  const dom2 = new JSDOM(`<!doctype html><body>${btnHtml}</body>`, {
    runScripts: 'dangerously', url: 'https://www.memoryduel.com/nonexistent-page',
    beforeParse(w) {
      Object.defineProperty(w.history, 'length', { configurable: true, get: () => 3 });
      w.__backCalled = 0;
      w.history.back = () => { w.__backCalled++; };
    },
  });
  try {
    dom2.window.eval(inlineScripts[0]);
    const a = dom2.window.document.getElementById('nfBack');
    assert.equal(a.getAttribute('href'), '/');
    const ev = new dom2.window.MouseEvent('click', { bubbles: true, cancelable: true });
    a.dispatchEvent(ev);
    assert.equal(dom2.window.__backCalled, 1, 'history.length>1 时调用 history.back()');
    assert.equal(dom2.window.location.pathname, '/nonexistent-page', '未发生默认跳转');
  } finally {
    dom2.window.close();
  }
});
