/**
 * MemoryDuel · 极简音效（同源 /sfx/*.wav 懒加载主通道 + WebAudio 实时合成兜底）
 * ------------------------------------------------------------
 * 参考 NumeriDuel / BoardDuel src/shared/sfx.ts 实现，MemoryDuel 独立命名空间 key。
 * 设计原则：
 *   · 主通道：<audio> + 同源 /sfx/*.wav，避开 CSP `default-src 'self'` 拦 data: 音频的坑
 *     （站点未单列 media-src，回落 default-src 'self'，同源 wav 合规且可被 CDN 缓存）；
 *     每种音效仅在首次播放/解锁时才创建 <audio>，实现按需懒加载，不预载音频；
 *   · 次通道：WebAudio 实时合成兜底（部分自带浏览器 <audio> 无声或播放被拒时顶上）；
 *   · 解锁监听必须 pointerdown + touchstart + mousedown + visibilitychange 常驻，
 *     不能 once —— iOS 中断后 AudioContext 会重新挂起，once 之后就永久静音；
 *   · 无音频引擎的环境（如无 AudioContext 的 DOM 测试容器）静默跳过，绝不抛出或污染异常。
 *
 * 用法：
 *   import { playSfx, sfxOn, setSfx, unlockSfx, installSfxUnlock } from '../shared/sfx.ts';
 *   installSfxUnlock();          // 组合根调用一次，常驻手势解锁
 *   playSfx('place');            // 点击选项 / 落子
 *   setSfx(false);               // 关（写 localStorage['md-sfx']，跨页记住）
 */

const LS_KEY = 'md-sfx';

export type SfxName = 'place' | 'win' | 'lose' | 'start';

let ctx: AudioContext | null = null;
let unlockedOnce = false;
let enabled = true;
let unlockInstalled = false;

try {
  const v = localStorage.getItem(LS_KEY);
  // 只认显式的 '0' —— 缺省即为开（用户没反对过就不要自作主张关掉）
  enabled = v !== '0';
} catch (e) {
  enabled = true;
}

export function sfxOn(): boolean {
  return enabled;
}

export function setSfx(on: boolean): void {
  enabled = on;
  try { localStorage.setItem(LS_KEY, on ? '1' : '0'); } catch (e) { /* 隐私模式 */ }
}

/**
 * 无真实媒体播放引擎的环境（如 JSDOM，其 HTMLMediaElement.play 只抛未实现占位）
 * 跳过 <audio> 调用，避免测试容器产生未实现媒体错误噪声。
 */
function hasRealMediaEngine(): boolean {
  try {
    if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '')) return false;
    return typeof Audio !== 'undefined';
  } catch (e) {
    return false;
  }
}

/**
 * 在真实用户手势里解锁音频（iOS Safari / 微信内置浏览器必需）。
 * 必须每次手势都调，不能 once：iOS 锁屏/切后台/来电后 AudioContext 会重新挂起。
 */
export function unlockSfx(): void {
  if (!enabled) return;
  if (!hasRealMediaEngine()) return;
  const c = ac();
  if (c) {
    if (c.state !== 'running') void c.resume().catch(() => {});
    unlockElements();          // 顺手把 <audio> 通道也在手势里解锁（兜底通道需要）
    if (!unlockedOnce) {
      try {
        const s = c.createBufferSource();
        s.buffer = c.createBuffer(1, 1, c.sampleRate);
        s.connect(c.destination);
        s.start(0);
        unlockedOnce = true;   // 静音采样只需播一次把 ctx 踢进 running
      } catch (e) { /* 解锁失败不影响对局 */ }
    }
  }
}

/** 常驻解锁监听（幂等安装一次）：pointer/touch/mouse + visibilitychange */
export function installSfxUnlock(): void {
  if (unlockInstalled || typeof window === 'undefined' || !hasRealMediaEngine()) return;
  unlockInstalled = true;
  const onGesture = (): void => { unlockSfx(); };
  window.addEventListener('pointerdown', onGesture, { passive: true });
  window.addEventListener('touchstart', onGesture, { passive: true });
  window.addEventListener('mousedown', onGesture, { passive: true });
  window.addEventListener('keydown', onGesture);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') unlockSfx();
  });
}

/* ══════════════════════════════════════════════════════════════
 * 主通道：<audio> 元素 + 同源 wav 文件（按 name 首次调用时才懒创建）
 * ══════════════════════════════════════════════════════════════ */

const SFX_URL: Record<SfxName, string> = {
  place: '/sfx/place.wav',
  win: '/sfx/win.wav',
  lose: '/sfx/lose.wav',
  start: '/sfx/start.wav',
};

const FALLBACK_VOL = 0.85;
const elCache: Partial<Record<SfxName, HTMLAudioElement>> = {};
let elUnlocked = false;
let elUnlocking = false;
let elBroken = false;      // 元素通道被浏览器明确拒绝过 → 之后改用 WebAudio

/** 取（必要时懒创建）某个音效的 <audio> 元素；失败返回 null */
function el(name: SfxName): HTMLAudioElement | null {
  if (elCache[name]) return elCache[name] || null;
  try {
    const a = new Audio(SFX_URL[name]);
    a.preload = 'auto';
    a.volume = FALLBACK_VOL;
    elCache[name] = a;
    return a;
  } catch (e) {
    return null;
  }
}

/** 走 <audio> 元素通道播放；返回是否真的发起了播放 */
function playViaElement(name: SfxName): boolean {
  const a = el(name);
  if (!a) return false;
  try {
    a.volume = FALLBACK_VOL;
    a.currentTime = 0;
    const pr = a.play();
    if (pr && typeof pr.catch === 'function') pr.catch(() => { elBroken = true; });
    return true;
  } catch (e) {
    elBroken = true;
    return false;
  }
}

/** 在手势里把 <audio> 通道也解锁（音量 0 偷播一次，听不见但能解锁） */
function unlockElements(): void {
  if (elUnlocked || elUnlocking) return;   // 幂等 + 防重入
  const a = el('place');
  if (!a) return;
  elUnlocking = true;
  const done = (): void => {
    try { a.pause(); a.currentTime = 0; } catch (e) { /* noop */ }
    a.volume = FALLBACK_VOL;
    elUnlocked = true; elUnlocking = false;
  };
  try {
    a.volume = 0;
    const pr = a.play();
    if (pr && typeof pr.then === 'function') pr.then(done, done);
    else done();
  } catch (e) {
    done();
  }
}

/** 取（必要时创建）AudioContext；创建失败（无 WebAudio）返回 null，全函数静默降级 */
function ac(): AudioContext | null {
  if (ctx && ctx.state === 'closed') { ctx = null; unlockedOnce = false; }
  if (ctx) return ctx;
  try {
    const Ctor: typeof AudioContext =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
  } catch (e) {
    return null;
  }
  return ctx;
}

function noiseBuffer(c: AudioContext): AudioBuffer {
  const n = Math.floor(c.sampleRate * 0.08);
  const buf = c.createBuffer(1, n, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

function ping(
  c: AudioContext,
  type: OscillatorType,
  f0: number,
  f1: number,
  dur: number,
  gain: number,
  delay = 0,
): void {
  const t = c.currentTime + delay;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function clack(c: AudioContext, dur: number, center: number, gain: number, delay = 0): void {
  const t = c.currentTime + delay;
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c);
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(center, t);
  bp.Q.value = 1.4;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(bp).connect(g).connect(c.destination);
  src.start(t);
  src.stop(t + dur + 0.02);
}

export function playSfx(name: SfxName): void {
  if (!enabled || !hasRealMediaEngine()) return;
  const c = ac();
  if (c && c.state !== 'running') void c.resume().catch(() => {});
  // 主通道：<audio> 元素（真机最稳）。发起成功就不再叠 WebAudio，避免重音。
  if (!elBroken && playViaElement(name)) return;
  if (!c) return;
  try {
    if (name === 'place') {
      clack(c, 0.075, 1750, 0.34);
      ping(c, 'triangle', 260, 130, 0.13, 0.30);
      ping(c, 'sine', 900, 620, 0.035, 0.14);
      return;
    }
    if (name === 'start') {
      ping(c, 'sine', 520, 660, 0.14, 0.12);
      return;
    }
    if (name === 'win') {
      ping(c, 'triangle', 523, 523, 0.16, 0.14, 0);
      ping(c, 'triangle', 659, 659, 0.16, 0.14, 0.11);
      ping(c, 'triangle', 784, 784, 0.28, 0.15, 0.22);
      return;
    }
    if (name === 'lose') {
      ping(c, 'sine', 392, 392, 0.20, 0.12, 0);
      ping(c, 'sine', 294, 262, 0.34, 0.12, 0.13);
      return;
    }
  } catch (e) {
    /* 音频失败绝不能影响对局 */
  }
}
