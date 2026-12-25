/**
 * P1-1：AI/练习对局纯状态机（battleReducer + createBattleState）与分品类段位闸门。
 * 纯函数：不读写 DOM、不读写定时器/Promise、不改入参对象，方便单测直接验证状态迁移。
 */
import type { BattleAction, BattleState, StartBattleCfg } from './types.ts';
import type { QuestionItem } from './types.ts';
import { TOTAL_ROUNDS } from './score.ts';

export function createBattleState(): BattleState {
  return {
    questions: [],
    idx: 0,
    youScore: 0,
    botScore: 0,
    answered: false,
    botAnswered: false,
    duelId: '',
    botPlan: [],
    answers: [],
    practiceMode: false,
    hintUsed: 0,
    hintMax: 2,
    hintCost: 20,
    submitting: false,
    revealCache: {},
    advanceScheduled: false,
    phase: 'idle',
  };
}

export function battleReducer(state: BattleState, action: BattleAction): BattleState {
  switch (action.type) {
    case 'START_BATTLE': {
      const cfg: StartBattleCfg = action.cfg;
      const questions = (cfg.questions || []).slice(0, TOTAL_ROUNDS);
      return {
        ...createBattleState(),
        questions,
        botPlan: (cfg.bot || []).slice(0, questions.length),
        duelId: cfg.duelId || '',
        practiceMode: !!cfg.practice,
        hintMax: cfg.hintMax || 2,
        hintCost: cfg.hintCost || 20,
        answers: new Array(questions.length),
        idx: 0,
        phase: 'question',
      };
    }
    case 'NEXT_ROUND':
      return {
        ...state,
        idx: state.idx + 1,
        answered: false,
        botAnswered: false,
        advanceScheduled: false,
        phase: 'question',
      };
    case 'USER_ANSWER': {
      if (state.answered) return state; // 幂等：同一题重复点击不产生二次作答
      const answers = state.answers.slice();
      answers[state.idx] = { option: action.option, ms: action.ms };
      return { ...state, answered: true, answers };
    }
    case 'BOT_ANSWER':
      if (state.botAnswered) return state;
      return { ...state, botAnswered: true, botScore: state.botScore + (Number(action.gained) || 0) };
    case 'APPLY_REVEAL': {
      const r = action.reveal;
      if (!r || typeof r.round !== 'number') return state;
      const revealCache = { ...state.revealCache, [r.round]: r };
      return { ...state, revealCache, youScore: state.youScore + (Number(r.yourGained) || 0) };
    }
    case 'SCHEDULE_ADVANCE':
      if (!state.answered || !state.botAnswered || state.advanceScheduled) return state;
      return { ...state, advanceScheduled: true };
    case 'USE_HINT':
      return { ...state, hintUsed: Number(action.hintsUsed) || (state.hintUsed + 1) };
    case 'SUBMIT_START':
      if (state.submitting) return state;
      return { ...state, submitting: true, phase: 'settling' };
    case 'SUBMIT_FAIL':
      return { ...state, submitting: false };
    case 'SHOW_RESULT':
      return { ...state, phase: 'result' };
    case 'RESET_FOR_RESTART':
      return createBattleState();
    default:
      return state;
  }
}

/** 运行时上下文由 main.ts 注入，保持 state.ts 可在无 DOM/location 的 Node 环境直接单测 */
export const tierRuntime: { getMode: () => string | null; getCat: () => string; getOnlineCategory: () => string } = {
  getMode: () => 'ai',
  getCat: () => 'general',
  getOnlineCategory: () => 'general',
};

/* ===== 分品类段位（规则实现只在 /js/category-tiers.mjs） ===== */
let TIER_MARKS: boolean[] = [];
let TIERS_FLUSHED = false;

export function runCategory(): string {
  if (tierRuntime.getMode() === 'online') return tierRuntime.getOnlineCategory() || 'general';
  return tierRuntime.getCat() || 'general';
}

export function markTier(round: number, correct: boolean): void {
  if (TIERS_FLUSHED) return;
  const r = Number(round);
  if (!(r >= 0) || r >= TOTAL_ROUNDS) return;
  TIER_MARKS[r] = correct === true;
}

export function flushTiers(): void {
  if (TIERS_FLUSHED) return;
  TIERS_FLUSHED = true;
  const api = (window as any).CategoryTiers;
  if (!api) return;
  const c = runCategory();
  const pairs: Array<{ cat: string; ok: boolean }> = [];
  for (let i = 0; i < TIER_MARKS.length; i++) {
    if (typeof TIER_MARKS[i] !== 'boolean') continue;
    pairs.push({ cat: c, ok: TIER_MARKS[i] });
  }
  if (!pairs.length) return;
  try { api.record(pairs); } catch (e) { /* 装饰性数据，失败即放弃 */ }
}

export function resetTiers(): void {
  TIER_MARKS = [];
  TIERS_FLUSHED = false;
}

/** 测试专用只读快照：检查当前段位标记 */
export function getTierSnapshot(): { marks: boolean[]; flushed: boolean } {
  return { marks: TIER_MARKS.slice(), flushed: TIERS_FLUSHED };
}

export type { QuestionItem };
