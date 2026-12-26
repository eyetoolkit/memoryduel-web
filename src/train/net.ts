/**
 * P1-1：网络与会话层（/api/md/session 签发 + 带鉴权 mdApi 请求 + UNAUTHORIZED 自愈重试）。
 */
import type { ApiError, SessionInfo } from './types.ts';

let PID = ''; // 会话签发后由 ensureSession 填充(F-010,不再用客户端自造 id)
let sessionPromise: Promise<SessionInfo> | null = null;

export function getPid(): string {
  return PID;
}

export function setPid(v: string): void {
  PID = v;
}

// 会话(F-010): pid/token 由服务端签发并配对, 不再自造 Math.random 身份
export function ensureSession(): Promise<SessionInfo> {
  if (sessionPromise) return sessionPromise;
  sessionPromise = (() => {
    let s: SessionInfo | null = null;
    try { s = JSON.parse(localStorage.getItem('md_session') || 'null'); } catch (e) { /* ignore */ }
    if (s && s.pid && s.token) return Promise.resolve(s);
    return fetch(((window as any).API_BASE || '') + '/api/md/session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
    })
      .then((r) => r.json())
      .then((j) => {
        if (!j || !j.ok || !j.data || !j.data.pid) throw new Error('session failed');
        s = { pid: j.data.pid, token: j.data.token };
        try { localStorage.setItem('md_session', JSON.stringify(s)); } catch (e) { /* ignore */ }
        return s as SessionInfo;
      });
  })();
  return sessionPromise;
}

export function mdApi(method: string, path: string, body?: Record<string, unknown> | null, retry?: boolean): Promise<any> {
  return ensureSession().then((s) => {
    const headers: Record<string, string> = { 'X-Player-ID': s.pid, 'X-Player-Token': s.token };
    const opts: RequestInit = { method, headers };
    if (body) { headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    const apiPath = ((window as any).API_BASE ? (window as any).API_BASE + path : path);
    return fetch(apiPath, opts).then((r) => r.json()).then((j) => {
      // 会话失效(KV 过期/清库)→ 清缓存重新签发并重试一次
      if (!j || !j.ok) {
        // T7 修复：login_required（如匿名点提示）是账号权限信号而非会话失效；若据此清 md_session 换 pid，会把当前 duelId 变成「非本人对局」
        if (j && j.error && j.error.code === 'UNAUTHORIZED' && j.error.msg !== 'login_required' && !retry) {
          try { localStorage.removeItem('md_session'); } catch (e) { /* ignore */ }
          sessionPromise = null;
          // 重试用新签发 pid 前同步 PID，保证 p.pid === PID 比较不失配
          return ensureSession().then((s2) => { PID = s2.pid; return mdApi(method, path, body, true); });
        }
        // 把 code / msg 挂到错误对象上，结算层据此区分「等对手 / 已过期」
        const ecode = j && j.error && j.error.code;
        const emsg2 = j && j.error && j.error.msg;
        const err = new Error(emsg2 || ecode || 'api_error') as ApiError;
        err.code = ecode || '';
        err.msg = emsg2 || '';
        throw err;
      }
      return j.data;
    });
  });
}
