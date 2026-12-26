/**
 * B11B：createAdaptivePoll（隐藏标签页降频 / 回前台立即补拉 / 慢请求防重入 / 墙钟超时 / 监听器清理）行为测试。
 * 全部使用 DI 假时钟与假 EventTarget，确定性运行，不依赖真实 setTimeout。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdaptivePoll } from '../src/shared/poll-gate.ts';

function makeEnv({ hidden = false } = {}) {
  let clock = 10_000;
  let seq = 1;
  const timers = new Map();
  const docListeners = new Map();
  const winListeners = new Map();
  const doc = {
    hidden,
    visibilityState: hidden ? 'hidden' : 'visible',
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
  };
  const win = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
  };
  async function flushMicro() {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  }
  async function advance(ms) {
    const target = clock + ms;
    while (true) {
      let nextId = null;
      let nextAt = Infinity;
      for (const [id, t] of timers) {
        if (t.at <= target && t.at < nextAt) { nextAt = t.at; nextId = id; }
      }
      if (nextId === null) break;
      const t = timers.get(nextId);
      timers.delete(nextId);
      clock = t.at;
      t.fn();
      await flushMicro();
    }
    clock = target;
    await flushMicro();
  }
  function setHidden(v) {
    doc.hidden = v;
    doc.visibilityState = v ? 'hidden' : 'visible';
    for (const fn of [...(docListeners.get('visibilitychange') || [])]) fn();
  }
  function firePageHide() {
    for (const fn of [...(winListeners.get('pagehide') || [])]) fn();
  }
  function listenerCount() {
    let n = 0;
    for (const s of docListeners.values()) n += s.size;
    for (const s of winListeners.values()) n += s.size;
    return n;
  }
  return {
    doc, win,
    now: () => clock,
    setTimerFn: (fn, ms) => { const id = seq++; timers.set(id, { fn, at: clock + ms }); return id; },
    clearTimerFn: (id) => { timers.delete(id); },
    advance, setHidden, firePageHide, listenerCount,
    timerCount: () => timers.size,
  };
}

test('B11B-1：前台按 visibleMs 周期执行；隐藏后降频到 hiddenMs，回前台立即补拉', async () => {
  const env = makeEnv();
  let calls = 0;
  const h = createAdaptivePoll({
    run: () => { calls++; },
    visibleMs: 2000,
    hiddenMs: 15000,
    doc: env.doc, win: env.win, now: env.now,
    setTimerFn: env.setTimerFn, clearTimerFn: env.clearTimerFn,
  });
  try {
    assert.equal(env.timerCount(), 1, '创建后排一个定时器');
    await env.advance(1999);
    assert.equal(calls, 0);
    await env.advance(1);
    assert.equal(calls, 1, '前台满 2000ms 第 1 次');

    env.setHidden(true);
    await env.advance(2000 * 3);
    assert.equal(calls, 1, '隐藏 6s 内不再按前台频率拉取');
    await env.advance(9000);
    assert.equal(calls, 2, '隐藏满 15s 拉取 1 次');

    env.setHidden(false);
    await env.advance(0);
    assert.equal(calls, 3, '切回前台立即 kick 补拉一次');
    await env.advance(2000);
    assert.equal(calls, 4, '回到前台后继续按 2s 周期');
  } finally { h.stop(); }
});

test('B11B-2：hiddenMs 小于 visibleMs 时被钳制为不低于 visibleMs', async () => {
  const env = makeEnv({ hidden: true });
  let calls = 0;
  const h = createAdaptivePoll({
    run: () => { calls++; },
    visibleMs: 5000,
    hiddenMs: 1000, // 故意倒挂
    doc: env.doc, win: env.win, now: env.now,
    setTimerFn: env.setTimerFn, clearTimerFn: env.clearTimerFn,
  });
  try {
    await env.advance(1000);
    assert.equal(calls, 0);
    await env.advance(4000);
    assert.equal(calls, 1, '隐藏间隔被钳制为 5000ms');
  } finally { h.stop(); }
});

test('B11B-3：慢请求未返回时不并发重入，且 kick/可见性切换不制造重复定时器链', async () => {
  const env = makeEnv();
  let calls = 0;
  let release;
  let gate = new Promise((r) => { release = r; });
  const h = createAdaptivePoll({
    run: async () => { calls++; await gate; },
    visibleMs: 1000,
    hiddenMs: 8000,
    doc: env.doc, win: env.win, now: env.now,
    setTimerFn: env.setTimerFn, clearTimerFn: env.clearTimerFn,
    immediate: true,
  });
  try {
    await env.advance(0);
    assert.equal(calls, 1, 'immediate 立即发起第 1 次');
    h.kick();
    env.setHidden(true);
    env.setHidden(false);
    await env.advance(10000);
    assert.equal(calls, 1, '慢请求在途期间无论怎么推进/kick/切换可见性都不叠加并发');
    assert.ok(env.timerCount() <= 1, '任意时刻最多一条定时器链');

    release();
    await env.advance(0);
    assert.ok(env.timerCount() <= 1, '慢请求结束后仍只保留一条链');

    gate = Promise.resolve();
    await env.advance(1000);
    assert.equal(calls, 2, '恢复后正常继续下一次轮询');
  } finally { h.stop(); }
});

test('B11B-4：run 抛错/网络异常不会杀死轮询链', async () => {
  const env = makeEnv();
  let calls = 0;
  const h = createAdaptivePoll({
    run: async () => { calls++; if (calls === 1) throw new Error('network down'); },
    visibleMs: 1000,
    hiddenMs: 5000,
    doc: env.doc, win: env.win, now: env.now,
    setTimerFn: env.setTimerFn, clearTimerFn: env.clearTimerFn,
  });
  try {
    await env.advance(1000);
    assert.equal(calls, 1);
    await env.advance(1000);
    assert.equal(calls, 2, '第一次抛错后第二次仍按期执行');
  } finally { h.stop(); }
});

test('B11B-5：达到 maxDurationMs 墙钟上限触发一次 onTimeout 并自动停止清理', async () => {
  const env = makeEnv();
  let calls = 0;
  let timeouts = 0;
  const h = createAdaptivePoll({
    run: () => { calls++; },
    visibleMs: 1000,
    hiddenMs: 3000,
    maxDurationMs: 5000,
    onTimeout: () => { timeouts++; },
    doc: env.doc, win: env.win, now: env.now,
    setTimerFn: env.setTimerFn, clearTimerFn: env.clearTimerFn,
  });
  try {
    await env.advance(4999);
    assert.equal(timeouts, 0);
    await env.advance(1); // t = +5000，恰好到点或下一拍检查
    await env.advance(1000);
    assert.equal(timeouts, 1, 'onTimeout 恰好调用一次');
    assert.equal(h.active, false, '超时后 handle 自动失效');
    assert.equal(env.timerCount(), 0, '超时后无残留定时器');
    assert.equal(env.listenerCount(), 0, '超时后所有事件监听已移除');
    const snap = calls;
    await env.advance(60000);
    assert.equal(calls, snap, '超时后不再发起任何轮询');
  } finally { h.stop(); }
});

test('B11B-6：stop() 幂等并移除全部事件监听；pagehide 自动停止', async () => {
  const env = makeEnv();
  let calls = 0;
  const opts = {
    run: () => { calls++; },
    visibleMs: 1000,
    hiddenMs: 2000,
    doc: env.doc, win: env.win, now: env.now,
    setTimerFn: env.setTimerFn, clearTimerFn: env.clearTimerFn,
  };
  const h1 = createAdaptivePoll(opts);
  assert.ok(env.listenerCount() > 0);
  h1.stop();
  h1.stop();
  assert.equal(h1.active, false);
  assert.equal(env.listenerCount(), 0, 'stop 移除全部 visibilitychange/pagehide 监听');
  assert.equal(env.timerCount(), 0);
  env.setHidden(true);
  env.setHidden(false);
  await env.advance(10000);
  assert.equal(calls, 0, '停止后可见性变化不再触发请求');

  const h2 = createAdaptivePoll(opts);
  assert.ok(env.listenerCount() > 0);
  env.firePageHide();
  assert.equal(h2.active, false, 'pagehide 自动停止轮询');
  assert.equal(env.listenerCount(), 0);
});
