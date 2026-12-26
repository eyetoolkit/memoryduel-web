/* B11B（2026-12-26）：有界自适应轮询器（隐藏标签页降频 + 回前台立即补拉 + 墙钟超时上限）
   设计要点：
   1. 自调度 setTimeout 链（非固定 setInterval）+ inFlight 去重：慢请求绝不叠加并发轮询。
   2. loopId 代数令牌：visibilitychange / kick / stop 会递增代数并清理旧定时器，
      旧在途请求回来后不会覆盖新排程，也不会产生双定时器链。
   3. stop() 清除定时器并移除全部 document/pagehide 事件监听（防跨路由/多次进房泄漏监听器）。
   4. 后端 /room/status 为只读接口，不写 updated_at，隐藏降频不会干扰服务端 10min/30min 超时结算。 */

export interface AdaptivePollDoc {
  hidden?: boolean;
  visibilityState?: string;
  addEventListener(type: string, fn: (...args: any[]) => void): void;
  removeEventListener(type: string, fn: (...args: any[]) => void): void;
}

export interface AdaptivePollOptions {
  run: () => void | Promise<unknown>;
  visibleMs: number;
  hiddenMs: number;
  maxDurationMs?: number;
  immediate?: boolean;
  immediateOnVisible?: boolean;
  onTimeout?: () => void;
  doc?: AdaptivePollDoc | null;
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null;
  now?: () => number;
  setTimerFn?: (fn: () => void, ms: number) => any;
  clearTimerFn?: (id: any) => void;
}

export interface AdaptivePollHandle {
  readonly active: boolean;
  stop(): void;
  kick(): void;
}

export function createAdaptivePoll(opts: AdaptivePollOptions): AdaptivePollHandle {
  const doc: AdaptivePollDoc | null = opts.doc !== undefined
    ? opts.doc
    : (typeof document !== 'undefined' ? (document as unknown as AdaptivePollDoc) : null);
  const win = opts.win !== undefined
    ? opts.win
    : (typeof window !== 'undefined' ? window : null);
  const now = opts.now || (() => Date.now());
  const setT = opts.setTimerFn || ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearT = opts.clearTimerFn || ((id: any) => clearTimeout(id));

  let timer: any = null;
  let stopped = false;
  let inFlight = false;
  let loopId = 0;
  const startedAt = now();
  const maxDur = Number(opts.maxDurationMs || 0);
  const visMs = Math.max(1, Number(opts.visibleMs) || 1000);
  const hidMs = Math.max(visMs, Number(opts.hiddenMs) || visMs);
  const kickOnVisible = opts.immediateOnVisible !== false;

  function clearTimer(): void {
    if (timer !== null && timer !== undefined) {
      clearT(timer);
      timer = null;
    }
  }
  function isHidden(): boolean {
    if (!doc) return false;
    return doc.hidden === true || (doc.hidden === undefined && doc.visibilityState === 'hidden');
  }
  function currentDelay(): number {
    return isHidden() ? hidMs : visMs;
  }
  function expired(): boolean {
    return maxDur > 0 && (now() - startedAt) >= maxDur;
  }
  function schedule(ms: number): void {
    clearTimer();
    if (stopped) return;
    timer = setT(() => { void tick(); }, ms);
  }
  function finishTimeout(): void {
    stop();
    if (typeof opts.onTimeout === 'function') opts.onTimeout();
  }
  async function tick(): Promise<void> {
    timer = null;
    if (stopped) return;
    if (expired()) { finishTimeout(); return; }
    const myLoop = loopId;
    if (!inFlight) {
      inFlight = true;
      try { await opts.run(); } catch (_) { /* 网络抖动不杀死轮询链 */ } finally { inFlight = false; }
    }
    if (stopped || myLoop !== loopId) return;
    if (expired()) { finishTimeout(); return; }
    schedule(currentDelay());
  }
  function kick(): void {
    if (stopped) return;
    loopId++;
    clearTimer();
    void tick();
  }

  const onVisibility = () => {
    if (stopped) return;
    if (isHidden()) {
      loopId++;
      clearTimer();
      schedule(hidMs);
    } else if (kickOnVisible) {
      kick();
    } else {
      loopId++;
      schedule(currentDelay());
    }
  };
  const onPageHide = () => { stop(); };

  function stop(): void {
    if (stopped) return;
    stopped = true;
    loopId++;
    clearTimer();
    if (doc) doc.removeEventListener('visibilitychange', onVisibility);
    if (win) win.removeEventListener('pagehide', onPageHide);
  }

  if (doc) doc.addEventListener('visibilitychange', onVisibility);
  if (win) win.addEventListener('pagehide', onPageHide);
  if (opts.immediate) kick();
  else schedule(currentDelay());

  return {
    get active() { return !stopped; },
    stop,
    kick,
  };
}
