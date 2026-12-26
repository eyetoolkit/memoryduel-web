/**
 * P1-1：URL 参数与模式解析（从原内联 IIFE 开头原样迁移，含非法 mode 规范化）。
 */

export const params = new URLSearchParams(location.search);
export let mode = params.get('mode');     // 'ai' or 'online'
export let room = params.get('room');     // room code (online)
export const cat = params.get('cat') || 'general';

/* T7：沉浸对局舞台默认开启；?arena=0 一键回退原版皮肤与原位提示/返回行为 */
export const arenaEnabled = params.get('arena') !== '0';

// 防御性默认：裸 /train（侧栏/Header/书签/直接输入 URL）自动当 AI 训练启动。
if (!mode && !room) { mode = 'ai'; }
// 非法 mode（旧链接 ?mode=easy / hard / 拼写错误）统一回退到 ai 并把 URL 规范化。
if (mode && mode !== 'ai' && mode !== 'online') {
  console.warn('[train] 未知 mode=' + mode + '，已回退到 ai');
  mode = 'ai';
  try { const _u = new URL(location.href); _u.searchParams.set('mode', 'ai'); history.replaceState(null, '', _u); } catch (e) { /* ignore */ }
}
