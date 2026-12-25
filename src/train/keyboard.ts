/**
 * P1-4：train 键盘流与可访问性基线。
 * 设计原则：
 *  - 纯函数（optionIndexFromEvent / isTextEntryTarget / isEnabledControlTarget / resolveKeyIntent）
 *    不依赖 DOM，可在裸 Node 下直接单测。
 *  - DOM 副作用层只通过真实按钮 .click() 触发动作（与鼠标/触屏完全同一条业务路径，零重复提交风险）。
 *  - 输入框聚焦、IME 组合输入、Ctrl/Meta/Alt 修饰键、其他模态弹层打开时不劫持按键。
 *  - 帮助文案内置六语映射，不改动 dictVersion=94 的公共字典 JSON。
 */
import { escHtml, getLang } from './i18n.ts';

export interface KeyEventLike {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
}

export type KeyIntent =
  | { type: 'none' }
  | { type: 'option'; index: number }
  | { type: 'advance' }
  | { type: 'restart' }
  | { type: 'open-help' }
  | { type: 'close-help' }
  | { type: 'trap-tab' };

export interface KeyContext {
  helpOpen: boolean;
  modalOpen: boolean;
  stageActive: boolean;
  battleCardVisible: boolean;
  canPickOption: boolean;
  optionCount: number;
  canAdvance: boolean;
  canRestart: boolean;
  targetIsTextEntry: boolean;
  targetIsEnabledControl: boolean;
}

/** 最小 DOM 节点结构接口：纯函数单测可传普通对象替身 */
export interface ElementLike {
  tagName?: string;
  isContentEditable?: boolean;
  disabled?: boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => ElementLike | null;
}

function isHelpTriggerKey(e: KeyEventLike): boolean {
  return e.key === '?' || (e.key === '/' && !!e.shiftKey);
}

/** 1–4 / A–D 映射到选项下标 0–3；非选项键或修饰/组合输入返回 -1 */
export function optionIndexFromEvent(e: KeyEventLike): number {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.keyCode === 229 || e.key === 'Process') return -1;
  const k = String(e.key || '');
  if (k.length === 1 && k >= '1' && k <= '4') return k.charCodeAt(0) - 49;
  if (e.code && /^Numpad[1-4]$/.test(e.code)) return Number(e.code.slice(6)) - 1;
  const lk = k.toLowerCase();
  if (k.length === 1) {
    if (lk === 'a') return 0;
    if (lk === 'b') return 1;
    if (lk === 'c') return 2;
    if (lk === 'd') return 3;
  }
  return -1;
}

/** 输入框 / 文本域 / 下拉框 / 富文本区聚焦时不劫持任何按键 */
export function isTextEntryTarget(t: ElementLike | null | undefined): boolean {
  if (!t) return false;
  const tag = String(t.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (t.isContentEditable === true) return true;
  const ce = t.getAttribute ? t.getAttribute('contenteditable') : null;
  if (ce === '' || ce === 'true') return true;
  if (t.closest && t.closest('[contenteditable="true"], [contenteditable=""]')) return true;
  return false;
}

/** 焦点在可原生用 Enter/Space 激活的按钮或链接上时，不重复触发 click */
export function isEnabledControlTarget(t: ElementLike | null | undefined): boolean {
  if (!t) return false;
  let el: ElementLike | null = t;
  if (t.closest) {
    el = t.closest('button, a[href], [role="button"], summary');
  }
  if (!el) return false;
  const tag = String(el.tagName || '').toUpperCase();
  if (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY' || (el.getAttribute && el.getAttribute('role') === 'button')) {
    if (el.disabled === true || (el.getAttribute && el.getAttribute('disabled') !== null)) return false;
    if (el.getAttribute && el.getAttribute('aria-disabled') === 'true') return false;
    return true;
  }
  return false;
}

/** 纯按键意图决策：所有守卫条件集中一处，可脱离 DOM 全面单测 */
export function resolveKeyIntent(e: KeyEventLike, ctx: KeyContext): KeyIntent {
  if (e.ctrlKey || e.metaKey || e.altKey) return { type: 'none' };
  if (e.isComposing || e.keyCode === 229 || e.key === 'Process') return { type: 'none' };

  if (ctx.helpOpen) {
    if (e.key === 'Escape' || isHelpTriggerKey(e)) return { type: 'close-help' };
    if (e.key === 'Tab') return { type: 'trap-tab' };
    return { type: 'none' };
  }

  // 其他模态弹层（邀请卡、分享成绩卡等）打开时，按键交还给弹层自身
  if (ctx.modalOpen) return { type: 'none' };
  if (ctx.targetIsTextEntry) return { type: 'none' };

  if (isHelpTriggerKey(e)) return { type: 'open-help' };

  const idx = optionIndexFromEvent(e);
  if (idx >= 0) {
    if (ctx.stageActive && ctx.battleCardVisible && ctx.canPickOption && idx < ctx.optionCount) {
      return { type: 'option', index: idx };
    }
    return { type: 'none' };
  }

  if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
    if (ctx.targetIsEnabledControl) return { type: 'none' };
    if (ctx.stageActive && ctx.battleCardVisible && ctx.canAdvance) return { type: 'advance' };
    if (ctx.canRestart) return { type: 'restart' };
  }

  return { type: 'none' };
}

/* ───────── 六语帮助弹层文案（不碰公共 i18n JSON，dictVersion 保持 94） ───────── */

interface KbStrings {
  title: string;
  close: string;
  btnLabel: string;
  pickDesc: string;
  nextDesc: string;
  againDesc: string;
  helpDesc: string;
  escDesc: string;
  footer: string;
}

const KB_STRINGS: Record<string, KbStrings> = {
  en: {
    title: 'Keyboard shortcuts',
    close: 'Close keyboard shortcuts help',
    btnLabel: 'Keyboard shortcuts (press ?)',
    pickDesc: 'Choose option A / B / C / D',
    nextDesc: 'Next question / see result',
    againDesc: 'Play again (AI result screen)',
    helpDesc: 'Open or close this help',
    escDesc: 'Close this help dialog',
    footer: 'Shortcuts pause while typing in an input box or when a dialog is open.',
  },
  zh: {
    title: '键盘快捷键',
    close: '关闭键盘快捷键帮助',
    btnLabel: '键盘快捷键（按 ? 打开）',
    pickDesc: '选择 A / B / C / D 选项',
    nextDesc: '下一题 / 查看结算',
    againDesc: '再来一局（AI 结算页）',
    helpDesc: '打开或关闭本帮助',
    escDesc: '关闭本帮助弹窗',
    footer: '输入框聚焦或弹窗打开时，对局快捷键自动暂停。',
  },
  ja: {
    title: 'キーボードショートカット',
    close: 'ショートカットヘルプを閉じる',
    btnLabel: 'キーボードショートカット（? キー）',
    pickDesc: '選択肢 A / B / C / D を選ぶ',
    nextDesc: '次の問題 / 結果を見る',
    againDesc: 'もう一度プレイ（AI 結果画面）',
    helpDesc: 'このヘルプを開閉する',
    escDesc: 'このヘルプを閉じる',
    footer: '入力欄のフォーカス中やダイアログ表示中はショートカットを無効化します。',
  },
  es: {
    title: 'Atajos de teclado',
    close: 'Cerrar ayuda de atajos',
    btnLabel: 'Atajos de teclado (tecla ?)',
    pickDesc: 'Elegir opción A / B / C / D',
    nextDesc: 'Siguiente pregunta / ver resultado',
    againDesc: 'Jugar de nuevo (pantalla de resultado IA)',
    helpDesc: 'Abrir o cerrar esta ayuda',
    escDesc: 'Cerrar esta ventana de ayuda',
    footer: 'Los atajos se pausan al escribir en un campo o con un diálogo abierto.',
  },
  fr: {
    title: 'Raccourcis clavier',
    close: 'Fermer l’aide des raccourcis',
    btnLabel: 'Raccourcis clavier (touche ?)',
    pickDesc: 'Choisir l’option A / B / C / D',
    nextDesc: 'Question suivante / voir le résultat',
    againDesc: 'Rejouer (écran de résultat IA)',
    helpDesc: 'Ouvrir ou fermer cette aide',
    escDesc: 'Fermer cette fenêtre d’aide',
    footer: 'Raccourcis suspendus dans les champs de saisie ou lorsqu’une fenêtre est ouverte.',
  },
  de: {
    title: 'Tastaturkürzel',
    close: 'Tastaturkürzel-Hilfe schließen',
    btnLabel: 'Tastaturkürzel (Taste ?)',
    pickDesc: 'Option A / B / C / D wählen',
    nextDesc: 'Nächste Frage / Ergebnis ansehen',
    againDesc: 'Nochmal spielen (KI-Ergebnis)',
    helpDesc: 'Diese Hilfe öffnen oder schließen',
    escDesc: 'Dieses Hilfefenster schließen',
    footer: 'Kürzel pausieren bei Fokus in Eingabefeldern oder geöffnetem Dialog.',
  },
};

function kbStrings(): KbStrings {
  return KB_STRINGS[getLang()] || KB_STRINGS.en;
}

/* ───────── DOM 副作用层 ───────── */

let initialized = false;
let prevFocusBeforeHelp: HTMLElement | null = null;

function ensureHelpModal(): HTMLElement {
  let modal = document.getElementById('kbdHelpModal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.className = 'kbd-help-modal';
  modal.id = 'kbdHelpModal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'kbdHelpTitle');
  modal.hidden = true;
  document.body.appendChild(modal);
  modal.addEventListener('click', (e: MouseEvent) => {
    const t = e.target as HTMLElement | null;
    if (!t || !t.closest) return;
    if (t.getAttribute('data-kbd-help-close') || t.closest('#kbdHelpClose')) closeTrainHelpModal();
  });
  return modal;
}

export function isTrainHelpOpen(): boolean {
  const m = document.getElementById('kbdHelpModal');
  return !!(m && !m.hidden);
}

export function openTrainHelpModal(): void {
  const modal = ensureHelpModal() as HTMLElement;
  const s = kbStrings();
  modal.innerHTML =
    '<div class="kbd-help-backdrop" data-kbd-help-close="1"></div>' +
    '<div class="kbd-help-box">' +
      '<div class="kbd-help-head">' +
        '<h2 id="kbdHelpTitle">' + escHtml(s.title) + '</h2>' +
        '<button type="button" class="kbd-help-close" id="kbdHelpClose" aria-label="' + escHtml(s.close) + '">×</button>' +
      '</div>' +
      '<ul class="kbd-help-list">' +
        '<li><span class="kbd-keys"><kbd>1</kbd>–<kbd>4</kbd> <em>/</em> <kbd>A</kbd>–<kbd>D</kbd></span><span>' + escHtml(s.pickDesc) + '</span></li>' +
        '<li><span class="kbd-keys"><kbd>Enter</kbd> / <kbd>Space</kbd></span><span>' + escHtml(s.nextDesc) + '</span></li>' +
        '<li><span class="kbd-keys"><kbd>Enter</kbd></span><span>' + escHtml(s.againDesc) + '</span></li>' +
        '<li><span class="kbd-keys"><kbd>?</kbd></span><span>' + escHtml(s.helpDesc) + '</span></li>' +
        '<li><span class="kbd-keys"><kbd>Esc</kbd></span><span>' + escHtml(s.escDesc) + '</span></li>' +
      '</ul>' +
      '<p class="kbd-help-foot">' + escHtml(s.footer) + '</p>' +
    '</div>';
  prevFocusBeforeHelp = (document.activeElement && document.activeElement !== document.body)
    ? document.activeElement as HTMLElement : null;
  modal.hidden = false;
  const closeBtn = document.getElementById('kbdHelpClose') as HTMLButtonElement | null;
  if (closeBtn) { try { closeBtn.focus({ preventScroll: true }); } catch (e) { try { closeBtn.focus(); } catch (e2) {} } }
}

export function closeTrainHelpModal(): void {
  const modal = document.getElementById('kbdHelpModal');
  if (modal) modal.hidden = true;
  const pf = prevFocusBeforeHelp;
  prevFocusBeforeHelp = null;
  if (pf && (pf as any).isConnected !== false) {
    try { pf.focus({ preventScroll: true }); } catch (e) { try { pf.focus(); } catch (e2) {} }
  }
}

/** 为顶栏/弹层动态挂载的 identity.js 昵称输入框补 aria-label（identity.js 属 fe-shared 锁不改） */
export function ensureIdentityInputAriaLabels(): void {
  if (typeof document === 'undefined') return;
  const inputs = document.querySelectorAll('input.idt-in');
  for (let i = 0; i < inputs.length; i++) {
    const el = inputs[i] as HTMLInputElement;
    if (!el.getAttribute('aria-label')) {
      const label = el.getAttribute('placeholder') || el.getAttribute('title') || 'Player name';
      el.setAttribute('aria-label', label);
    }
  }
}

function isElementVisibleForShortcut(el: HTMLElement | null): boolean {
  if (!el) return false;
  let cur: HTMLElement | null = el;
  while (cur) {
    if (cur.hidden || cur.getAttribute('hidden') !== null) return false;
    if (cur.style && cur.style.display === 'none') return false;
    try {
      const cs = window.getComputedStyle(cur);
      if (cs.display === 'none') return false;
      if (cur === el && cs.visibility === 'hidden') return false;
    } catch (e) { /* 忽略样式计算异常 */ }
    if (cur === document.body || cur === document.documentElement) break;
    cur = cur.parentElement;
  }
  return true;
}

function findAdvanceButton(): HTMLButtonElement | null {
  const host = document.getElementById('battleActions');
  if (!host || !isElementVisibleForShortcut(host)) return null;
  const btn = host.querySelector('#battleNext, #olNext') as HTMLButtonElement | null;
  if (!btn || btn.disabled || !isElementVisibleForShortcut(btn)) return null;
  return btn;
}

function findRestartButton(): HTMLButtonElement | null {
  const btn = document.getElementById('resPlayAgain') as HTMLButtonElement | null;
  if (!btn || btn.disabled || !isElementVisibleForShortcut(btn)) return null;
  return btn;
}

function isOtherModalOpen(): boolean {
  const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"], #resCardModal');
  for (let i = 0; i < dialogs.length; i++) {
    const el = dialogs[i] as HTMLElement;
    if (el.id === 'kbdHelpModal') continue;
    if (el.classList.contains('fc-invite-overlay') && !el.classList.contains('show')) continue;
    if (isElementVisibleForShortcut(el)) return true;
  }
  return false;
}

function buildDomContext(eTarget: EventTarget | null): KeyContext {
  const t = eTarget as ElementLike | null;
  const stage = document.getElementById('battleStage');
  const card = document.getElementById('battleCard');
  const stageActive = !!(stage && stage.classList.contains('active'));
  const battleCardVisible = !!(card && isElementVisibleForShortcut(card));
  const allOpts = document.querySelectorAll('#battleOptions .battle-opt');
  const enabledOpts = document.querySelectorAll('#battleOptions .battle-opt:not(:disabled)');
  const helpOpen = isTrainHelpOpen();
  const modalOpen = !helpOpen && isOtherModalOpen();
  return {
    helpOpen,
    modalOpen,
    stageActive,
    battleCardVisible,
    canPickOption: stageActive && battleCardVisible && enabledOpts.length > 0,
    optionCount: allOpts.length,
    canAdvance: !!(stageActive && battleCardVisible && findAdvanceButton()),
    canRestart: !!(stageActive && battleCardVisible && findRestartButton()),
    targetIsTextEntry: isTextEntryTarget(t),
    targetIsEnabledControl: isEnabledControlTarget(t),
  };
}

/** 挂载全局键盘流（main.ts 调用一次） */
export function initTrainKeyboard(): void {
  if (initialized || typeof document === 'undefined') return;
  initialized = true;

  let composing = false;
  document.addEventListener('compositionstart', () => { composing = true; });
  document.addEventListener('compositionend', () => { composing = false; });

  document.addEventListener('keydown', (e: KeyboardEvent) => {
    const ctx = buildDomContext(e.target);
    // 注意：KeyboardEvent 的 key/code/修饰键是原型 getter，不能用 {...e} 展开，必须显式取值
    const keyEv: KeyEventLike = {
      key: e.key,
      code: e.code,
      keyCode: e.keyCode,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      altKey: e.altKey,
      shiftKey: e.shiftKey,
      isComposing: e.isComposing || composing,
    };
    const intent = resolveKeyIntent(keyEv, ctx);
    if (intent.type === 'none') return;

    if (intent.type === 'option') {
      const opts = document.querySelectorAll('#battleOptions .battle-opt');
      const btn = opts[intent.index] as HTMLButtonElement | undefined;
      // 额外防御：双答窗口或已禁用按钮直接不点
      if (btn && !btn.disabled) { e.preventDefault(); btn.click(); }
      return;
    }
    if (intent.type === 'advance') {
      const btn = findAdvanceButton();
      if (btn) { e.preventDefault(); btn.click(); }
      return;
    }
    if (intent.type === 'restart') {
      const btn = findRestartButton();
      if (btn) { e.preventDefault(); btn.click(); }
      return;
    }
    if (intent.type === 'open-help') {
      e.preventDefault();
      openTrainHelpModal();
      return;
    }
    if (intent.type === 'close-help') {
      e.preventDefault();
      e.stopPropagation();
      closeTrainHelpModal();
      return;
    }
    if (intent.type === 'trap-tab') {
      e.preventDefault();
      const closeBtn = document.getElementById('kbdHelpClose') as HTMLButtonElement | null;
      if (closeBtn) { try { closeBtn.focus({ preventScroll: true }); } catch (err) { closeBtn.focus(); } }
    }
  });

  // 顶栏可点击 ? 帮助入口（与键盘 ? 等价）
  const helpBtn = document.getElementById('kbdHelpBtn') as HTMLButtonElement | null;
  const syncHelpBtnLabel = () => {
    const b = document.getElementById('kbdHelpBtn');
    if (!b) return;
    const label = kbStrings().btnLabel;
    b.setAttribute('aria-label', label);
    b.setAttribute('title', label);
  };
  if (helpBtn) {
    syncHelpBtnLabel();
    helpBtn.addEventListener('click', () => {
      if (isTrainHelpOpen()) closeTrainHelpModal();
      else openTrainHelpModal();
    });
  }

  // identity.js 由 site-header.js 动态加载/挂载：MutationObserver 兜底补 aria-label
  ensureIdentityInputAriaLabels();
  try {
    if (document.body && typeof MutationObserver !== 'undefined') {
      const mo = new MutationObserver(() => ensureIdentityInputAriaLabels());
      mo.observe(document.body, { childList: true, subtree: true });
    }
  } catch (e) { /* 无 MutationObserver 环境时忽略 */ }
}
