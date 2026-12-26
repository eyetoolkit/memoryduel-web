/**
 * MemoryDuel · Train Arena 舞台增强层（非锁模块）
 * ------------------------------------------------------------
 * 职责（全部不改引擎计分/状态机契约）：
 *   1. 给 <body> 挂 md-arena-on 作用域，点亮沉浸舞台与顶栏 HUD（#battleStage 立即可见，零白闪）；
 *   2. 在顶栏（#battleCard 之外，客户端重开 innerHTML 还原也冲不掉）挂载音效开关（线性 SVG 图标）；
 *   3. 自建 Esc / popstate 返回守卫：
 *      - 仅对局进行中（AI question/settling 且无结算卡、在线题目进行中且非等待室）拦截；
 *      - 结算页 / 复盘态（.battle-result 或 phase=result）完全放行：自动收回历史哨兵，不弹窗；
 *      - 结算分享卡（#resCardModal）、键盘帮助（#kbdHelpModal）、其他弹窗、输入框编辑态、IME 组合态全部避让；
 *      - 绝不注册 beforeunload，绝不用原生 confirm，绝不碰 /j/ 跳转与 ?room= 启动路径。
 */
import { arenaEnabled, mode, room } from './config.ts';
import { getBattleSnapshot } from './ai.ts';
import { getOnlineState, leaveOnlineMatch } from './online.ts';
import { homeUrl, getLang } from './i18n.ts';
import { isTrainHelpOpen, isTextEntryTarget } from './keyboard.ts';
import { sfxOn, setSfx, unlockSfx, playSfx, installSfxUnlock } from '../shared/sfx.ts';
import { decideArenaGuard } from './arena-guard.ts';
import type { ArenaGuardReason } from './arena-guard.ts';

export { decideArenaGuard } from './arena-guard.ts';
export type { ArenaGuardInput, ArenaGuardReason } from './arena-guard.ts';

interface ArenaStrings {
  leaveTitle: string;
  leaveDesc: string;
  stay: string;
  leave: string;
  sfxOnLabel: string;
  sfxOffLabel: string;
}

const STRINGS: Record<string, ArenaStrings> = {
  en: {
    leaveTitle: 'Leave this duel?',
    leaveDesc: 'The match is still in progress. Leaving now will forfeit your current run.',
    stay: 'Stay in game',
    leave: 'Leave',
    sfxOnLabel: 'Sound effects: on',
    sfxOffLabel: 'Sound effects: off',
  },
  zh: {
    leaveTitle: '退出本场对决？',
    leaveDesc: '对局仍在进行，现在离开将放弃当前进度与成绩。',
    stay: '继续对局',
    leave: '离开对局',
    sfxOnLabel: '音效：已开启',
    sfxOffLabel: '音效：已关闭',
  },
  ja: {
    leaveTitle: 'この対戦を終了しますか？',
    leaveDesc: '対戦はまだ進行中です。離れると現在のプレイが中断されます。',
    stay: '対戦を続ける',
    leave: '退出する',
    sfxOnLabel: '効果音：オン',
    sfxOffLabel: '効果音：オフ',
  },
  es: {
    leaveTitle: '¿Salir del duelo?',
    leaveDesc: 'La partida sigue en curso. Si sales ahora perderás el progreso actual.',
    stay: 'Seguir jugando',
    leave: 'Salir',
    sfxOnLabel: 'Efectos de sonido: activados',
    sfxOffLabel: 'Efectos de sonido: desactivados',
  },
  fr: {
    leaveTitle: 'Quitter ce duel ?',
    leaveDesc: 'La partie est toujours en cours. Quitter maintenant abandonnera votre progression.',
    stay: 'Continuer',
    leave: 'Quitter',
    sfxOnLabel: 'Effets sonores : activés',
    sfxOffLabel: 'Effets sonores : désactivés',
  },
  de: {
    leaveTitle: 'Dieses Duell verlassen?',
    leaveDesc: 'Das Spiel läuft noch. Beim Verlassen geht dein aktueller Fortschritt verloren.',
    stay: 'Weiterspielen',
    leave: 'Verlassen',
    sfxOnLabel: 'Soundeffekte: an',
    sfxOffLabel: 'Soundeffekte: aus',
  },
};

export function arenaStrings(lang = getLang()): ArenaStrings {
  return STRINGS[lang] || STRINGS.en;
}

const SPEAKER_ON_SVG =
  '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>';
const SPEAKER_OFF_SVG =
  '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="m16 9 5 5M21 9l-5 5"/></svg>';

let initialized = false;
let allowLeave = false;
let sentinelArmed = false;
let poppingSentinel = false;
let modalOpen = false;
let prevFocus: HTMLElement | null = null;

function isElementShown(el: HTMLElement | null): boolean {
  if (!el || el.hidden || el.getAttribute('hidden') !== null) return false;
  if (el.style && el.style.display === 'none') return false;
  try {
    const cs = window.getComputedStyle(el);
    if (cs && cs.display === 'none') return false;
  } catch (e) { /* 无样式环境忽略 */ }
  return true;
}

function computeGuard(): { guard: boolean; reason: ArenaGuardReason } {
  const stage = document.getElementById('battleStage');
  const card = document.getElementById('battleCard');
  const OL = getOnlineState();
  const B = getBattleSnapshot();
  const onlineMode = (mode !== 'ai' && !!room) || OL.questions.length > 0;
  return decideArenaGuard({
    arenaOn: arenaEnabled,
    allowLeave,
    stageActive: !!(stage && stage.classList.contains('active')),
    cardVisible: !!card && card.style.display !== 'none',
    cardHasResult: !!(card && card.querySelector('.battle-result')),
    onlineMode,
    onlineQuestions: OL.questions ? OL.questions.length : 0,
    onlineIdx: OL.idx || 0,
    onlineSettling: !!OL.settling,
    aiPhase: B.phase || 'idle',
  });
}

export function shouldGuardArenaExit(): boolean {
  return computeGuard().guard;
}

function otherModalBlockingEsc(): boolean {
  if (isTrainHelpOpen()) return true;
  const rcm = document.getElementById('resCardModal') as HTMLElement | null;
  if (rcm && !rcm.hidden) return true;
  const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
  for (let i = 0; i < dialogs.length; i++) {
    const el = dialogs[i] as HTMLElement;
    if (el.id === 'arenaLeaveModal' || el.id === 'kbdHelpModal') continue;
    if (isElementShown(el)) return true;
  }
  return false;
}

function syncSentinel(): void {
  if (allowLeave) return;
  const want = computeGuard().guard;
  if (want && !sentinelArmed) {
    try {
      history.pushState({ mdArenaSentinel: 1 }, '', location.href);
      sentinelArmed = true;
    } catch (e) { /* 某些沙箱禁 pushState 时仍保留 Esc/返回按钮守卫 */ }
  } else if (!want && sentinelArmed) {
    /* 对局结束进入复盘/结算：自动收回压栈哨兵，保证复盘页一次 Back 直接回上一页且不弹窗 */
    sentinelArmed = false;
    poppingSentinel = true;
    try { history.back(); } catch (e) { poppingSentinel = false; }
  }
}

function focusSafe(el: HTMLElement | null): void {
  if (!el || typeof el.focus !== 'function') return;
  try { el.focus({ preventScroll: true }); } catch (e) { try { el.focus(); } catch (e2) { /* noop */ } }
}

function ensureLeaveModal(): HTMLElement {
  let modal = document.getElementById('arenaLeaveModal') as HTMLElement | null;
  if (modal) return modal;
  modal = document.createElement('div');
  modal.id = 'arenaLeaveModal';
  modal.className = 'arena-leave-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'arenaLeaveTitle');
  modal.hidden = true;
  modal.innerHTML =
    '<div class="arena-leave-backdrop" data-arena-leave-close="1"></div>' +
    '<div class="arena-leave-box" role="document">' +
      '<h2 class="arena-leave-title" id="arenaLeaveTitle"></h2>' +
      '<p class="arena-leave-desc" id="arenaLeaveDesc"></p>' +
      '<div class="arena-leave-actions">' +
        '<button type="button" class="arena-leave-stay" id="arenaLeaveStay"></button>' +
        '<button type="button" class="arena-leave-go" id="arenaLeaveConfirm"></button>' +
      '</div>' +
    '</div>';
  document.body.appendChild(modal);
  renderLeaveModalText();
  modal.addEventListener('click', (e: MouseEvent) => {
    const t = e.target as HTMLElement | null;
    if (!t || !t.closest) return;
    if (t.getAttribute('data-arena-leave-close') || t.closest('#arenaLeaveStay')) { closeLeaveModal(); return; }
    if (t.closest('#arenaLeaveConfirm')) { confirmLeave(); }
  });
  return modal;
}

function renderLeaveModalText(): void {
  const s = arenaStrings();
  const title = document.getElementById('arenaLeaveTitle');
  const desc = document.getElementById('arenaLeaveDesc');
  const stay = document.getElementById('arenaLeaveStay');
  const go = document.getElementById('arenaLeaveConfirm');
  if (title) title.textContent = s.leaveTitle;
  if (desc) desc.textContent = s.leaveDesc;
  if (stay) stay.textContent = s.stay;
  if (go) go.textContent = s.leave;
}

function openLeaveModal(): void {
  if (modalOpen || allowLeave) return;
  /* 确保哨兵已在栈顶，Leave 时 history.go(-2) 才能干净越过原 /train 与哨兵两层 */
  syncSentinel();
  const modal = ensureLeaveModal();
  renderLeaveModalText();
  prevFocus = (document.activeElement && document.activeElement !== document.body)
    ? document.activeElement as HTMLElement : null;
  modal.hidden = false;
  modalOpen = true;
  focusSafe(document.getElementById('arenaLeaveStay') as HTMLElement | null);
}

function closeLeaveModal(): void {
  const modal = document.getElementById('arenaLeaveModal');
  if (modal) modal.hidden = true;
  modalOpen = false;
  const pf = prevFocus;
  prevFocus = null;
  if (pf && pf.isConnected !== false) focusSafe(pf);
}

function confirmLeave(): void {
  allowLeave = true;
  modalOpen = false;
  sentinelArmed = false;
  const modal = document.getElementById('arenaLeaveModal');
  if (modal) modal.hidden = true;
  if ((mode !== 'ai' && !!room) || getOnlineState().questions.length > 0) leaveOnlineMatch();

  /* 确认离开即确定性回大厅：不用 history.go(-2)（历史栈里上一条也可能是旧 /train 局，且新标签页层数不足会静默失效） */
  try { location.replace(homeUrl()); } catch (e) { /* noop */ }
}

function mountSfxButton(): void {
  const top = document.querySelector('.battle-top') as HTMLElement | null;
  if (!top || document.getElementById('arenaSfxBtn')) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'arenaSfxBtn';
  btn.className = 'arena-sfx-btn';
  btn.setAttribute('aria-pressed', sfxOn() ? 'true' : 'false');
  const helpBtn = document.getElementById('kbdHelpBtn');
  if (helpBtn && helpBtn.parentElement === top) top.insertBefore(btn, helpBtn);
  else top.appendChild(btn);
  syncSfxButton();
  btn.addEventListener('click', () => {
    const next = !sfxOn();
    setSfx(next);
    syncSfxButton();
    if (next) { unlockSfx(); playSfx('place'); }
  });
}

function syncSfxButton(): void {
  const btn = document.getElementById('arenaSfxBtn');
  if (!btn) return;
  const on = sfxOn();
  btn.innerHTML = on ? SPEAKER_ON_SVG : SPEAKER_OFF_SVG;
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  const label = on ? arenaStrings().sfxOnLabel : arenaStrings().sfxOffLabel;
  btn.setAttribute('aria-label', label);
  btn.setAttribute('title', label);
}

/** 组合根调用一次；由 main.ts 包裹在 try/catch 内调用，绝不阻断对局启动 */
export function initArenaTrain(): void {
  if (initialized || !arenaEnabled || typeof document === 'undefined' || !document.body) return;
  initialized = true;
  document.body.classList.add('md-arena-on');
  const stage = document.getElementById('battleStage');
  if (stage) stage.classList.add('active');

  installSfxUnlock();
  mountSfxButton();

  window.addEventListener('i18n:change', () => { syncSfxButton(); renderLeaveModalText(); });
  window.addEventListener('i18n:ready', () => { syncSfxButton(); renderLeaveModalText(); });

  /* 顶栏原生返回链接（href="/"）在对局进行中交给守卫确认；复盘/等待态保持原生直达 */
  const backLink = document.querySelector('.battle-back') as HTMLElement | null;
  if (backLink) {
    backLink.addEventListener('click', (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (computeGuard().guard) {
        e.preventDefault();
        openLeaveModal();
      }
    });
  }

  /* Esc 捕获阶段守卫：先于 bubble 层 keyboard.ts 判定，避开帮助/分享卡/其他弹窗/输入态 */
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    if (modalOpen) {
      e.preventDefault();
      e.stopPropagation();
      closeLeaveModal();
      return;
    }
    if (otherModalBlockingEsc()) return;
    if (e.target && isTextEntryTarget(e.target as unknown as Parameters<typeof isTextEntryTarget>[0])) return;
    if (computeGuard().guard) {
      e.preventDefault();
      e.stopPropagation();
      openLeaveModal();
    }
  }, true);

  /* 守卫弹窗打开时的 Tab 焦点圈定 */
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (!modalOpen || e.key !== 'Tab') return;
    e.preventDefault();
    const stay = document.getElementById('arenaLeaveStay');
    const go = document.getElementById('arenaLeaveConfirm');
    const active = document.activeElement;
    if (e.shiftKey) focusSafe(active === stay ? go : stay);
    else focusSafe(active === go ? stay : go);
  }, true);

  window.addEventListener('popstate', () => {
    if (poppingSentinel) {
      poppingSentinel = false;
      return;
    }
    if (allowLeave || !computeGuard().guard) {
      sentinelArmed = false;
      if (modalOpen) closeLeaveModal();
      return;
    }
    /* 对局进行中按浏览器后退：重新压入哨兵留在当前页并弹自建确认层 */
    try {
      history.pushState({ mdArenaSentinel: 1 }, '', location.href);
      sentinelArmed = true;
    } catch (e) { sentinelArmed = false; }
    if (modalOpen) closeLeaveModal();
    openLeaveModal();
  });

  /* 轻量轮询同步哨兵与提示槽可见性（纯状态读取，不修改引擎 DOM） */
  setInterval(() => {
    syncSentinel();
    const slot = document.getElementById('arenaHintSlot') as HTMLElement | null;
    if (slot && slot.hidden === false && !slot.querySelector('.battle-hint')) slot.hidden = true;
  }, 300);

  syncSentinel();
}
