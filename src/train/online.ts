/**
 * P1-1：在线房间对战编排（服务端房间/作答队列/轮询/结算副作用层）。
 * 从原 train.html 内联引擎 1:1 抽离，行为保持不变。
 */
import { $id, T, getLang, escHtml } from './i18n.ts';
import { arenaEnabled, cat } from './config.ts';
import { playSfx } from '../shared/sfx.ts';
import { PER_QUESTION_MS } from './score.ts';
import { markTier, flushTiers } from './state.ts';
import { mdApi, ensureSession, getPid, setPid } from './net.ts';
import { showError, renderOptionsHtml, bindOptionButtons } from './render.ts';
import { buildResultActionsHtml, bindResultActions, runtimeImport } from './result.ts';
import { createAdaptivePoll } from '../shared/poll-gate.ts';
import type { AdaptivePollHandle } from '../shared/poll-gate.ts';
import type { QuestionItem, OnlineAnswerItem, RevealData } from './types.ts';

interface OnlineRoomState {
  code: string;
  category: string;
  totalRounds: number;
  questions: QuestionItem[];
  idx: number;
  myScore: number;
  oppScore: number;
  oppName: string;
  reviewCache: Record<number, RevealData>;
  timer: any;
  timerStart: number;
  answered: boolean;
  pollTimer: any;
  statusTimer: any;
  waitIv: any;
  queueTimer: any;
  settling: boolean;
  isHost: boolean;
}

const OL: OnlineRoomState = {
  code: '', category: 'general', totalRounds: 10,
  questions: [], idx: 0, myScore: 0, oppScore: 0, oppName: '',
  reviewCache: {},
  timer: null, timerStart: 0, answered: false,
  pollTimer: null, statusTimer: null, waitIv: null, queueTimer: null, settling: false, isHost: false,
};

export function getOnlineState(): OnlineRoomState {
  return OL;
}

export function startOnlineRoom(roomCode: string): void {
  const code = String(roomCode || '').trim().toUpperCase();
  // 只接受服务端房间码格式(6 位大写字母/数字),伪造房间码直接报错
  if (!/^[A-Z2-9]{6}$/.test(code)) {
    olShowError(T('lobby.invalid_room_code', 'Invalid room code (must be 6 uppercase letters or digits).'));
    return;
  }
  OL.code = code;
  ensureSession().then((s) => { setPid(s.pid); joinRoomFlow(); })
    .catch(() => { olShowError(T('lobby.session_init_failed', 'Session init failed. Please refresh and retry.')); });
}

// 在线路径报错:先清理等待卡/轮询,再走通用 showError
function olShowError(msg: string): void {
  olCleanup();
  showError(msg);
}

/* B11B：OL.statusTimer / pollTimer / waitIv 统一存放 AdaptivePollHandle（truthy/null 语义与原 timer id 完全一致）。
   隐藏标签页自动降频、回前台立即补拉，停止时 removeEventListener 清理 visibilitychange 监听。 */
function stopOlPoll(key: 'statusTimer' | 'pollTimer' | 'waitIv'): void {
  const h = OL[key] as unknown as AdaptivePollHandle | null;
  if (h && typeof h.stop === 'function') h.stop();
  else if (h) clearInterval(h as any);
  OL[key] = null;
}
function olCleanup(): void {
  stopOlPoll('statusTimer');
  stopOlPoll('pollTimer');
  stopOlPoll('waitIv');
  if (OL.queueTimer) { clearTimeout(OL.queueTimer); OL.queueTimer = null; }
  if (OL.timer) { clearInterval(OL.timer); OL.timer = null; }
  const wc = document.getElementById('olWaitingCard');
  if (wc && wc.parentNode) wc.parentNode.removeChild(wc);
  const bc = document.getElementById('battleCard') as HTMLElement | null;
  if (bc) bc.style.display = '';
}

/** T7 守卫确认离开在线对局时停轮询与计时器（不清未确认作答队列，留给下次进房补交） */
export function leaveOnlineMatch(): void {
  OL.settling = false;
  olCleanup();
}

// 全站曾经一律叫 'Player'：排行榜上一片同名，服务端又按名字复用座位。
// 现在取账号名；还没取名就生成一个唯一的，绝不回落成 'Player'。
function mdName(): string {
  const I = (window as any).Identity;
  let n = (I && I.current && I.current()) || '';
  if (!n) { try { n = localStorage.getItem('mm_name') || ''; } catch (e) { /* ignore */ } }
  if (n) return n;
  n = 'Player-' + Math.random().toString(36).slice(2, 6);
  try { localStorage.setItem('mm_name', n); } catch (e) { /* ignore */ }
  return n;
}

function joinRoomFlow(): void {
  mdApi('POST', '/api/md/room/join', { code: OL.code, name: mdName() })
    .then((r: any) => { showWaiting(r); })
    .catch((err: any) => {
      // join 失败 → 查状态:已开局则断线重连拉题;已在房间(预加入)则进等待室;否则报错
      mdApi('GET', '/api/md/room/status?code=' + encodeURIComponent(OL.code))
        .then((st: any) => {
          if (st.status === 'playing') return fetchQuestions();
          const mine = (st.players || []).some((p: any) => p.pid === getPid());
          if (mine) return showWaiting(st);
          throw err;
        })
        .catch(() => { olShowError(T('lobby.room_not_found', 'Room not found, full, or expired.') + ' (' + err.message + ')'); });
    });
}

function showWaiting(room: any): void {
  OL.isHost = !!(room.players[0] && room.players[0].pid === getPid());
  OL.category = room.category || 'general';
  OL.totalRounds = room.rounds || room.totalRounds || 10;
  let opp: any = null;
  room.players.forEach((p: any) => { if (p.pid !== getPid() && !opp) opp = p; });
  if (opp) OL.oppName = opp.name;
  const stage = $id('battleStage');
  stage.classList.add('active');
  // 隐藏对战面板(其子元素是渲染必需的,不能销毁),等待室用独立卡片
  ($id('battleCard') as HTMLElement).style.display = 'none';
  let waitEl = document.getElementById('olWaitingCard');
  if (!waitEl) {
    waitEl = document.createElement('div');
    waitEl.className = 'battle-card';
    waitEl.id = 'olWaitingCard';
    stage.appendChild(waitEl);
  }
  const namesHtml = room.players.map((p: any) => {
    return '<div class="score-card ' + (p.pid === getPid() ? 'you' : 'bot') + '"><div class="score-name">' +
      escHtml(p.name) + (p.host ? ' 👑' : '') + '</div><div class="score-val">' +
      (p.pid === getPid() ? T('train.you_label', 'You') : 'P2') + '</div></div>';
  }).join('<div class="vs-badge">VS</div>');
  const startBox = OL.isHost
    ? '<button class="btn" id="olStart">▶ ' + T('room.start_battle', 'Start Battle') + '</button>'
    : '<p style="color:#5b6079">' + T('room.waiting_host', 'Waiting for host to start…') + '</p>';
  waitEl.innerHTML =
    '<div style="text-align:center;padding:30px 16px">' +
      '<h2 style="margin-bottom:8px">🌐 Room ' + escHtml(OL.code) + '</h2>' +
      '<h3 style="margin-bottom:16px">' + T('room.room_ready', 'Room Ready') + '</h3>' +
      '<div class="battle-scores">' + namesHtml + '</div>' +
      '<div id="olWaitBox" style="margin-top:18px">' + startBox + '</div>' +
      '<div class="battle-actions" style="margin-top:16px">' +
        (OL.isHost ? '<button class="btn ghost" id="olInvite">✉ ' + T('md.share_invite_title', 'Invite a friend') + '</button>' : '') +
        '<button class="btn ghost" data-go-lobby="1">← ' + T('battle.back_lobby', 'Back to Lobby') + '</button></div>' +
    '</div>';
  const sb = document.getElementById('olStart');
  if (sb) sb.addEventListener('click', hostStart);
  const ib = document.getElementById('olInvite');
  if (ib) ib.addEventListener('click', () => { openKnowledgeInvite(OL.code); });
  /* host 进等待页自动弹一次邀请卡；guest 不弹。 */
  if (OL.isHost) openKnowledgeInvite(OL.code);
  // 轮询:开局后自动进入对局（B11B：前台 2s / 后台 15s 自适应，回前台立即补拉，30 分钟墙钟超时保护）
  stopOlPoll('statusTimer');
  OL.statusTimer = createAdaptivePoll({
    visibleMs: 2000,
    hiddenMs: 15000,
    maxDurationMs: 30 * 60 * 1000,
    run: () => mdApi('GET', '/api/md/room/status?code=' + encodeURIComponent(OL.code)).then((st: any) => {
      if (st && st.status === 'playing') {
        stopOlPoll('statusTimer');
        fetchQuestions();
      }
    }).catch(() => { /* ignore */ }),
    onTimeout: () => {
      stopOlPoll('statusTimer');
      olShowError(T('lobby.room_not_found', 'Room not found, full, or expired.'));
    },
  }) as unknown as typeof OL.statusTimer;
}

function kbGameName(): string {
  return getLang() === 'zh' ? '知识对决' : 'Knowledge Battle';
}
function kbInviteCfg(code: string): Record<string, any> {
  const codeU = String(code || '').toUpperCase();
  return {
    title: T('md.share_invite_title', 'Invite a friend'),
    subtitle: kbGameName() + ' · ' + codeU,
    big: codeU,
    bigLabel: T('md.share_room_code', 'Room code'),
    stats: [
      [T('md.share_stat_game', 'Game'), kbGameName()],
      [T('md.share_stat_status', 'Status'), T('md.share_stat_waiting', 'Waiting')],
      [T('md.share_stat_mode', 'Mode'), T('md.share_stat_1v1', '1 v 1')],
    ],
    url: location.origin + '/train?room=' + codeU,
    qrSrc: '/api/md/qr?game=quiz&code=' + encodeURIComponent(codeU) + '&size=220&cb=' + Date.now(),
    tone: 'indigo',
    brand: 'MemoryDuel',
    domain: 'memoryduel.com',
    scanText: T('md.share_scan', 'Scan to join the same duel'),
    ctaText: T('md.share_cta', 'Play a free game'),
    noQrText: T('md.share_free', 'Free to play — no sign-up'),
    fileBase: 'memoryduel',
    texts: {
      copy: T('md.share_copy', 'Copy'),
      copied: T('md.share_copied', 'Link copied'),
      copyFailed: T('md.share_copy_failed', 'Copy failed'),
      save: T('md.share_save', 'Save Image'),
      saved: T('md.share_saved', 'Image saved'),
      share: T('md.share_sys', 'Share'),
      close: T('md.share_close', 'Close'),
      linkAria: T('md.share_link_aria', 'Share link'),
      qrMain: T('md.share_scan_tap', 'Scan or tap the link'),
      qrSub: T('md.share_scan_sub', 'Invite a friend to your duel'),
    },
  };
}
function openKnowledgeInvite(code: string): void {
  runtimeImport('/shared/invite-card.mjs').then((m) => {
    return m.openInviteCard(kbInviteCfg(code));
  }).catch(() => { /* 引擎加载失败静默——房码仍在页面上可见 */ });
}

function hostStart(): void {
  mdApi('POST', '/api/md/room/start', { code: OL.code, category: OL.category, lang: getLang(), rounds: OL.totalRounds })
    .then((d: any) => { beginOnlineBattle(d.questions); })
    .catch((err: any) => { olShowError(T('room.start_failed', 'Start failed: ') + err.message); });
}

function fetchQuestions(): void {
  mdApi('GET', '/api/md/room/questions?code=' + encodeURIComponent(OL.code))
    .then((d: any) => { beginOnlineBattle(d.questions); })
    .catch((err: any) => { olShowError(T('room.fetch_questions_failed', 'Failed to load questions: ') + err.message); });
}

function beginOnlineBattle(questions: QuestionItem[]): void {
  stopOlPoll('statusTimer');
  if (!questions || !questions.length) { olShowError(T('room.bank_empty', 'Quiz bank is empty. Cannot start.')); return; }
  // 收起等待室,恢复对战面板
  const wc = document.getElementById('olWaitingCard');
  if (wc && wc.parentNode) wc.parentNode.removeChild(wc);
  ($id('battleCard') as HTMLElement).style.display = '';
  OL.questions = questions;
  OL.idx = 0; OL.myScore = 0; OL.oppScore = 0; OL.answered = false;
  OL.settling = false;
  OL.reviewCache = {};
  $id('battleTitle').innerHTML = '🌐 Room ' + escHtml(OL.code);
  $id('battleTotal').textContent = String(questions.length);
  $id('battleYouName').textContent = T('train.you_label', 'You');
  $id('battleBotName').textContent = OL.oppName || 'Opponent';
  ($id('battleBotThinking') as HTMLElement).style.display = 'none';
  updateOnlineScores();
  if (arenaEnabled) playSfx('start');
  renderOnlineQuestion();
  startOppPolling();
}

function updateOnlineScores(): void {
  $id('battleYouScore').textContent = String(OL.myScore);
  $id('battleBotScore').textContent = String(OL.oppScore);
  $id('battleCur').textContent = String(OL.idx + 1);
}

function renderOnlineQuestion(): void {
  if (OL.idx >= OL.questions.length) { finishOnline(false); return; }
  OL.answered = false;
  const q = OL.questions[OL.idx];
  const options: string[] = (q.options as string[]) || [];
  $id('battleQuestion').textContent = q.q || '';
  $id('battleExplain').classList.remove('show');
  $id('battleExplain').innerHTML = '';
  ($id('battleBotThinking') as HTMLElement).style.display = 'none';
  $id('battleActions').innerHTML = '';
  $id('battleOptions').innerHTML = renderOptionsHtml(options);
  bindOptionButtons(onOnlineAnswer);
  startOnlineTimer();
}

function startOnlineTimer(): void {
  OL.timerStart = Date.now();
  if (OL.timer) clearInterval(OL.timer);
  const fill = $id('battleTimerFill') as HTMLElement;
  const val = $id('battleTimerVal');
  OL.timer = setInterval(() => {
    const left = Math.max(0, PER_QUESTION_MS - (Date.now() - OL.timerStart));
    fill.style.width = (left / PER_QUESTION_MS * 100) + '%';
    val.textContent = String(Math.ceil(left / 1000));
    if (left <= 0) { clearInterval(OL.timer); if (!OL.answered) onOnlineTimeout(); }
  }, 100);
}

/* ── G0-2：可靠作答补交队列 ── */
const ANS_Q_KEY = 'md_room_ans_queue_v1';
const olInflight: Record<string, Promise<any> | undefined> = {};
const OL_TXT: Record<string, Record<string, string>> = {
  syncing:       { en: 'Saving answer…', zh: '正在保存作答…', ja: '回答を保存中…', es: 'Guardando respuesta…', fr: 'Enregistrement…', de: 'Antwort wird gespeichert…' },
  queued:        { en: 'Saved on this device — syncing in the background.', zh: '已保存在本机，正在后台补交。', ja: '端末に保存済み・自動送信中…', es: 'Guardado en este dispositivo; sincronizando.', fr: 'Sauvegardé, envoi en arrière-plan.', de: 'Gespeichert — wird im Hintergrund gesendet.' },
  expiredTitle:  { en: 'Room expired', zh: '房间已超时关闭', ja: 'ルームの有効期限切れ', es: 'Sala expirada', fr: 'Salon expiré', de: 'Raum abgelaufen' },
  expiredBody:   { en: 'This room did not finish in time. No win, loss or rating change was recorded.', zh: '房间未在规定时间内完成，未记录胜负或段位变动。', ja: '時間内に完了しなかったため、勝敗・レーティングは記録されません。', es: 'La sala no terminó a tiempo. No se registra victoria, derrota ni rating.', fr: 'Le salon n’a pas terminé à temps. Aucun résultat ni classement enregistré.', de: 'Der Raum wurde nicht rechtzeitig beendet. Keine Wertung oder Rating-Änderung.' },
  settleErr:     { en: 'Result not confirmed yet', zh: '结算尚未确认', ja: '結果はまだ確定していません', es: 'Resultado aún no confirmado', fr: 'Résultat non confirmé', de: 'Ergebnis noch nicht bestätigt' },
  settleErrBody: { en: 'Do not assume a win or loss yet. Retry settlement to check the final server result.', zh: '请先不要当作已分胜负。点击重试以查询服务端最终结果。', ja: '勝敗は未確定です。再試行して最終結果を確認してください。', es: 'Aún no hay ganador. Reintenta para consultar el resultado final.', fr: 'Aucun vainqueur confirmé. Réessayez pour obtenir le résultat final.', de: 'Noch kein Sieger. Erneut versuchen, um das Endergebnis abzufragen.' },
  retry:         { en: 'Retry result', zh: '重试查询结果', ja: '結果を再確認', es: 'Reintentar resultado', fr: 'Réessayer', de: 'Ergebnis prüfen' },
  waitLong:      { en: 'Still waiting — rooms settle automatically by timeout after idle or 30 minutes.', zh: '仍在等待对手——房间会在超时规则触发后自动收敛结算。', ja: '対戦相手の完了を待機中。タイムアウト規則で自動決着します。', es: 'Esperando al rival; la sala se cerrará por tiempo si no termina.', fr: 'En attente de l’adversaire ; règlement automatique par délai.', de: 'Warte auf Gegner — automatische Zeitlimit-Wertung.' },
};
function olMsg(k: string): string {
  const lg = getLang();
  const m = OL_TXT[k] || {};
  return m[lg] || m.en || k;
}
function loadAnsQueue(): OnlineAnswerItem[] {
  const now = Date.now();
  try {
    const q = JSON.parse(localStorage.getItem(ANS_Q_KEY) || '[]');
    if (!Array.isArray(q)) return [];
    // 45 分钟前的陈旧项丢弃（房间早已收敛，避免无限重试死单）
    return q.filter((x) => x && x.code && typeof x.round === 'number' && (now - (x.ts || now)) < 45 * 60 * 1000);
  } catch (e) { return []; }
}
function saveAnsQueue(list: OnlineAnswerItem[]): void {
  try { localStorage.setItem(ANS_Q_KEY, JSON.stringify(list)); } catch (e) { /* ignore */ }
}
function roomQueueItems(code: string): OnlineAnswerItem[] {
  const c = String(code || OL.code || '').toUpperCase();
  return loadAnsQueue().filter((x) => x.code === c).sort((a, b) => a.round - b.round);
}
function clearRoomQueue(code: string): void {
  const c = String(code || '').toUpperCase();
  saveAnsQueue(loadAnsQueue().filter((x) => x.code !== c));
}
function enqueueOnlineItem(item: OnlineAnswerItem): void {
  const list = loadAnsQueue();
  let found = false;
  for (let i = 0; i < list.length; i++) {
    if (list[i].code === item.code && list[i].round === item.round) {
      if (!item.timeout && list[i].timeout) list[i] = item;
      found = true;
      break;
    }
  }
  if (!found) list.push(item);
  saveAnsQueue(list);
}
function removeOnlineItem(code: string, round: number): void {
  saveAnsQueue(loadAnsQueue().filter((x) => !(x.code === code && x.round === round)));
}
function isTerminalAnswerErr(err: any): boolean {
  const ec = err && err.code;
  return ec === 'BAD_PARAM' || ec === 'NOT_IN_ROOM' || ec === 'FORBIDDEN' ||
         ec === 'ROOM_NOT_FOUND' || ec === 'NOT_FOUND' || ec === 'WRONG_TURN' ||
         ec === 'ROOM_EXPIRED';
}
function applyAnswerConfirmed(r: any, item: OnlineAnswerItem): void {
  if (r && typeof r.score === 'number') OL.myScore = Math.max(OL.myScore || 0, r.score);
  /* P0-2：只记录服务端 /answer 已确认返回的判定（answerKey/correct/explain），不伪造未知字段 */
  if (r && item && typeof item.round === 'number') {
    OL.reviewCache[item.round] = {
      round: item.round,
      yourOption: item.timeout ? -1 : (typeof item.option === 'number' ? item.option : -1),
      correctOption: (r.answerKey !== undefined && r.answerKey !== null && r.answerKey !== '') ? Number(r.answerKey) : null,
      correct: r.correct === true,
      explain: r.explain || r.ex || null,
    };
  }
  updateOnlineScores();
  if (OL.idx === item.round && r && !item.timeout) {
    markTier(OL.idx, r && r.correct);
    if (arenaEnabled) playSfx(r.correct === true ? 'win' : 'lose');
    const btns = document.querySelectorAll('#battleOptions .battle-opt');
    const key = (r.answerKey !== undefined && r.answerKey !== null) ? r.answerKey : -1;
    if (btns[key]) btns[key].classList.add('correct');
    if (!r.correct && item.option !== undefined && btns[item.option]) btns[item.option].classList.add('wrong');
  }
}
function sendOnlineItem(item: OnlineAnswerItem): Promise<any> {
  const k = item.code + ':' + item.round;
  if (olInflight[k]) return olInflight[k];
  const body: Record<string, any> = { code: item.code, round: item.round, ms: item.ms || 0 };
  if (item.timeout) body.timeout = true; else body.option = item.option;
  olInflight[k] = mdApi('POST', '/api/md/answer', body).then((r: any) => {
    removeOnlineItem(item.code, item.round);
    applyAnswerConfirmed(r, item);
    return { ok: true, r: r };
  }, (err: any) => {
    if (isTerminalAnswerErr(err)) {
      removeOnlineItem(item.code, item.round);
    } else if (err && err.code === 'RATE_LIMITED') {
      const list = loadAnsQueue();
      for (let i = 0; i < list.length; i++) {
        if (list[i].code === item.code && list[i].round === item.round) list[i].rateLimited = true;
      }
      saveAnsQueue(list);
    }
    return { ok: false, err: err };
  }).then((res: any) => {
    delete olInflight[k];
    return res;
  });
  return olInflight[k];
}
function flushOnlineQueue(): Promise<OnlineAnswerItem[]> {
  const items = roomQueueItems(OL.code);
  let chain: Promise<any> = Promise.resolve();
  items.forEach((it) => {
    chain = chain.then(() => sendOnlineItem(it));
  });
  return chain.then(() => roomQueueItems(OL.code));
}
function scheduleQueueRetry(): void {
  if (OL.queueTimer) return;
  const left = roomQueueItems(OL.code);
  if (!left.length) return;
  const delay = left.some((x) => x.rateLimited) ? 5000 : 2000;
  OL.queueTimer = setTimeout(() => {
    OL.queueTimer = null;
    flushOnlineQueue().then((rem) => {
      if (rem.length) scheduleQueueRetry();
    });
  }, delay);
}
function setSyncNote(text: string): void {
  const elN = document.getElementById('olSyncNote') as HTMLElement | null;
  if (!elN) return;
  elN.textContent = text || '';
  elN.hidden = !text;
}

function onOnlineAnswer(idx: number): void {
  if (OL.answered) return;
  OL.answered = true;
  if (arenaEnabled) playSfx('place');
  clearInterval(OL.timer);
  const ms = Date.now() - OL.timerStart;
  const btns = document.querySelectorAll('#battleOptions .battle-opt');
  Array.prototype.forEach.call(btns, (b: HTMLButtonElement) => { b.disabled = true; });
  const item: OnlineAnswerItem = { code: OL.code, round: OL.idx, option: idx, ms: ms, timeout: false, ts: Date.now() };
  enqueueOnlineItem(item);
  showOnlineNext(olMsg('syncing'));
  sendOnlineItem(item).then((res) => {
    if (!res.ok) { setSyncNote(olMsg('queued')); scheduleQueueRetry(); }
  });
}

function onOnlineTimeout(): void {
  OL.answered = true;
  if (OL.timer) { clearInterval(OL.timer); OL.timer = null; }
  /* G0-2：超时向服务端上报 timeout:true（0 分占位），闭合全员完成判定。 */
  markTier(OL.idx, false);
  const btns = document.querySelectorAll('#battleOptions .battle-opt');
  Array.prototype.forEach.call(btns, (b: HTMLButtonElement) => { b.disabled = true; });
  $id('battleExplain').innerHTML =
    '<b>⏰ ' + T('duel.timeout', 'Time up') + '</b> · ' + T('battle.timeout_no_score', 'No score for this question.');
  $id('battleExplain').classList.add('show');
  const item: OnlineAnswerItem = { code: OL.code, round: OL.idx, timeout: true, ms: PER_QUESTION_MS, ts: Date.now() };
  enqueueOnlineItem(item);
  showOnlineNext(olMsg('syncing'));
  sendOnlineItem(item).then((res) => {
    if (!res.ok) { setSyncNote(olMsg('queued')); scheduleQueueRetry(); }
  });
}

function showOnlineNext(noteText: string): void {
  const isLast = OL.idx >= OL.questions.length - 1;
  let html = '<p id="olSyncNote" style="color:#b45309;font-size:13px;margin:0 0 8px"' +
    (noteText ? '' : ' hidden') + '>' + escHtml(noteText || '') + '</p>';
  html += '<button class="btn" id="olNext">' + (isLast ? T('battle.see_result', 'See Result') : T('battle.next', 'Next →')) + '</button>';
  $id('battleActions').innerHTML = html;
  $id('olNext').addEventListener('click', () => {
    OL.idx++;
    updateOnlineScores();
    renderOnlineQuestion();
  });
}

function startOppPolling(): void {
  // B11B：前台 2.5s 比分同步，隐藏标签页降到 15s（/room/status 只读不续命，后台无界面可看故无需高频），回前台立即补拉
  stopOlPoll('pollTimer');
  OL.pollTimer = createAdaptivePoll({
    visibleMs: 2500,
    hiddenMs: 15000,
    run: () => mdApi('GET', '/api/md/room/status?code=' + encodeURIComponent(OL.code)).then((st: any) => {
      if (st && st.status === 'expired') { renderOnlineExpired(); return; }
      const ps = (st && st.players) || [];
      let opp: any = null;
      ps.forEach((p: any) => { if (p.pid !== getPid() && !opp) opp = p; });
      if (opp) {
        OL.oppScore = opp.score || 0;
        if (opp.name) $id('battleBotName').textContent = opp.name;
      }
      updateOnlineScores();
    }).catch(() => { /* ignore */ }),
  }) as unknown as typeof OL.pollTimer;
}

function finishOnline(isRetry?: boolean): void {
  clearInterval(OL.timer);
  flushTiers();
  stopOlPoll('pollTimer');
  if (OL.settling && !isRetry) return;
  OL.settling = true;
  /* G0-2：先补交所有未确认作答（含超时），再请求服务端结算。 */
  flushOnlineQueue().then(() => {
    return mdApi('POST', '/api/md/room/finish', { code: OL.code });
  }).then((d: any) => {
    if (d && (d.expired || d.status === 'expired')) { renderOnlineExpired(); return; }
    finishOnlineShowResult(null, d);
  }).catch((err: any) => {
    const code = err && err.code;
    const msg = (err && err.msg) || '';
    if (code === 'WAITING_FOR_OPPONENT') {
      OL.settling = false;
      finishOnlineWaitOpponent();
      return;
    }
    if (code === 'ROOM_EXPIRED' || msg === 'room_expired') { renderOnlineExpired(); return; }
    if (code === 'BAD_PARAM' && /ALREADY_FINISHED/i.test(msg || '')) {
      finishOnlineShowResult(null, { status: 'finished' });
      return;
    }
    /* 非预期结算失败绝不展示胜负假标题 —— 诚实错误卡 + 重试 */
    OL.settling = false;
    renderOnlineFinishError(err);
  });
}

function renderOnlineFinishError(err: any): void {
  olCleanup();
  const card = document.getElementById('battleCard');
  if (!card) return;
  card.innerHTML =
    '<div class="battle-result draw">' +
      '<h2>⏳ ' + olMsg('settleErr') + '</h2>' +
      '<p style="color:#5b6079;margin-top:10px;font-size:13px">' + olMsg('settleErrBody') + '</p>' +
      '<p style="color:#dc2626;margin-top:8px;font-size:12px">' + escHtml((err && err.message) || 'finish_failed') + '</p>' +
      '<div class="battle-actions">' +
        '<button class="btn" id="olRetryFinish">↻ ' + olMsg('retry') + '</button>' +
        '<button class="btn ghost" data-go-lobby="1">🏠 ' + T('battle.back_lobby', 'Back to Lobby') + '</button>' +
      '</div>' +
    '</div>';
  const rb = document.getElementById('olRetryFinish');
  if (rb) rb.addEventListener('click', () => { finishOnline(true); });
}

function renderOnlineExpired(): void {
  olCleanup();
  clearRoomQueue(OL.code);
  const card = document.getElementById('battleCard');
  if (!card) return;
  card.innerHTML =
    '<div class="battle-result draw">' +
      '<h2>⏰ ' + olMsg('expiredTitle') + '</h2>' +
      '<p style="color:#5b6079;margin-top:12px;font-size:14px">' + olMsg('expiredBody') + '</p>' +
      '<div class="battle-actions">' +
        '<button class="btn" data-go-lobby="1">🏠 ' + T('battle.back_lobby', 'Back to Lobby') + '</button>' +
      '</div>' +
    '</div>';
}

/** 等待对手界面：延长轮询到 35 分钟，并每 15s 主动 POST finish 触发超时收敛 */
function finishOnlineWaitOpponent(): void {
  const card = document.getElementById('battleCard');
  if (!card) return;
  stopOlPoll('waitIv');
  card.innerHTML =
    '<div class="battle-result draw">' +
      '<h2>' + (getLang() === 'zh' ? '⏳ 等待对手完成' : '⏳ Waiting for your opponent') + '</h2>' +
      '<p style="color:#5b6079;margin-top:10px;font-size:13px">' +
        (getLang() === 'zh' ? '你的作答已全部提交，等对方答完后会自动结算并显示最终比分。'
            : 'All your answers are in. The result will be settled automatically once your opponent finishes.') +
      '</p>' +
      '<p id="olWaitHint" style="color:#9ca3af;margin-top:10px;font-size:12px">' +
        (getLang() === 'zh' ? '正在检查结算状态…' : 'Checking settlement status…') +
      '</p>' +
      '<div class="score-big" style="margin-top:16px">' + (OL.myScore || 0) + ' : ' + (OL.oppScore || 0) + '</div>' +
    '</div>';

  // B11B：按真实墙钟限制总时长 35 分钟（原按 tick 计数在降频后会拉长到数小时）；
  // 前台 3s / 后台 15s 轮询状态；每 15s 仅在前台补发一次 finish 触发服务端超时收敛。
  const startedWall = Date.now();
  let lastFinishPost = startedWall;
  OL.waitIv = createAdaptivePoll({
    visibleMs: 3000,
    hiddenMs: 15000,
    maxDurationMs: 35 * 60 * 1000,
    onTimeout: () => {
      stopOlPoll('waitIv');
      renderOnlineFinishError(new Error('still_waiting_timeout'));
    },
    run: async () => {
      const nowMs = Date.now();
      if (nowMs - startedWall >= 35 * 60 * 1000) {
        stopOlPoll('waitIv');
        renderOnlineFinishError(new Error('still_waiting_timeout'));
        return;
      }
      const hint = document.getElementById('olWaitHint');
      if (hint && nowMs - startedWall >= 120000) hint.textContent = olMsg('waitLong');
      try {
        const st = await mdApi('GET', '/api/md/room/status?code=' + encodeURIComponent(OL.code));
        if (!OL.waitIv) return;
        if (st && st.status === 'expired') {
          stopOlPoll('waitIv');
          renderOnlineExpired();
          return;
        }
        if (st && st.status === 'finished') {
          stopOlPoll('waitIv');
          finishOnlineShowResult(null, st);
          return;
        }
        if (st && Array.isArray(st.players)) {
          let opp: any = null, me: any = null;
          for (let i = 0; i < st.players.length; i++) {
            if (st.players[i].pid === getPid()) me = st.players[i]; else opp = st.players[i];
          }
          if (me) OL.myScore = me.score || 0;
          if (opp) OL.oppScore = opp.score || 0;
          const big = card.querySelector('.score-big');
          if (big) big.textContent = OL.myScore + ' : ' + OL.oppScore;
        }
      } catch (_) { /* 网络抖动：下一拍再试 */ }
      // 每 15 秒（仅前台标签页）重试一次 finish，触发服务端 30 分钟 / 10 分钟静默收敛
      if (nowMs - lastFinishPost >= 15000 && !(typeof document !== 'undefined' && document.hidden)) {
        lastFinishPost = nowMs;
        try {
          const d = await mdApi('POST', '/api/md/room/finish', { code: OL.code });
          if (d && (d.expired || d.status === 'expired')) {
            stopOlPoll('waitIv');
            renderOnlineExpired();
          } else if (d && d.status === 'finished') {
            stopOlPoll('waitIv');
            finishOnlineShowResult(null, d);
          }
        } catch (_) { /* ignore */ }
      }
    },
  }) as unknown as typeof OL.waitIv;
}

function finishOnlineShowResult(finishErr: any, finishData: any): void {
  if (finishErr) { renderOnlineFinishError(new Error(finishErr)); return; }
  olCleanup();
  clearRoomQueue(OL.code);
  /* 结算后重新拉取服务端权威比分，避免本地缓存分差导致误判胜负 */
  Promise.all([
    mdApi('GET', '/api/md/room/status?code=' + encodeURIComponent(OL.code)).catch(() => null),
    finishData && finishData.ranked === true
      ? mdApi('GET', '/api/md/me').catch(() => null)
      : Promise.resolve(null),
  ]).then((rs) => {
    const st = rs[0], meInfo = rs[1];
    if (st && st.status === 'expired') { renderOnlineExpired(); return; }
    let youVal = OL.myScore, botVal = OL.oppScore;
    let botName = document.getElementById('battleBotName') ? $id('battleBotName').textContent : '';
    if (st && Array.isArray(st.players) && st.players.length) {
      st.players.forEach((p: any) => {
        if (p.pid === getPid()) youVal = p.score || 0;
        else { botVal = p.score || 0; if (p.name) botName = p.name; }
      });
    }
    OL.myScore = youVal; OL.oppScore = botVal;
    const total = OL.questions.length;
    let outcome: string, title: string;
    if (youVal > botVal) { outcome = 'win'; title = T('battle.you_win', '🎉 You win!'); }
    else if (youVal < botVal) { outcome = 'lose'; title = T('battle.you_lose', '😔 You lose. Try again!'); }
    else { outcome = 'draw'; title = T('battle.draw', '🤝 Draw!'); }
    let chips = '';
    if (finishData && (finishData.practice === true || finishData.ranked === false)) {
      chips = '<div class="res-meta"><span class="res-chip">' + T('duel.practice_note', 'Practice mode · no rank or coins') + '</span></div>';
    } else if (meInfo && typeof meInfo.rating === 'number') {
      chips = '<div class="res-meta"><span class="res-chip">' + T('duel.rating', 'Rating') + ' ' + meInfo.rating + '</span></div>';
    }
    const card = $id('battleCard');
    card.innerHTML =
      '<div class="battle-result ' + outcome + '">' +
        '<h2>' + title + '</h2>' +
        '<div class="battle-scores">' +
          '<div class="score-card you"><div class="score-name">' + T('train.you_label', 'You') + '</div><div class="score-val">' + youVal + '</div></div>' +
          '<div class="vs-badge">VS</div>' +
          '<div class="score-card bot"><div class="score-name">' + escHtml(botName || 'Opponent') + '</div><div class="score-val">' + botVal + '</div></div>' +
        '</div>' +
        '<div class="score-big">' + youVal + ' : ' + botVal + '</div>' +
        chips +
        '<p style="color:#5b6079;margin-top:8px">' + T('train.summary_p1', 'Total ') + total + T('train.summary_p2', ' questions · You scored <b style="color:#4f46e5">') + youVal + '</b></p>' +
        '<div id="resReviewSlot"></div>' +
        '<div class="battle-actions">' + buildResultActionsHtml(false) + '</div>' +
        '<p class="res-share-note" id="resShareNote" role="status" aria-live="polite"></p>' +
      '</div>';
    bindResultActions({
      ai: false, questions: OL.questions, revealCache: OL.reviewCache,
      perQuestion: null, answers: null,
      youScore: Number(youVal) || 0, botScore: Number(botVal) || 0,
      category: OL.category || cat || 'general', totalRounds: total,
    }, { onPlayAgain: () => { /* 在线房不重复开局 */ }, getRoomCode: () => OL.code });
  });
}

export function initOnlineResync(): void {
  window.addEventListener('online', function () {
    if (roomQueueItems(OL.code).length) {
      flushOnlineQueue().then(function (rem) { if (rem.length) scheduleQueueRetry(); });
    }
  });
}
