/**
 * P1-1：纯计分与降级结算计算模块（零 DOM / 零网络 / 零全局状态）。
 * 与服务端 lib/duel-tiers.js 口径严格对齐：
 * 答对 = round(15 × (0.35 + 0.65 × speed))，末题 ×2；连击第 2 题 ×1.2、第 3 题起 ×1.5。
 */
import type { AnswerRecord, BotStep, QuestionItem, RevealData } from './types.ts';

export const TOTAL_ROUNDS = 10;
export const PER_QUESTION_MS = 15000;      // 15 秒 / 题
export const SCORE_MAX = 15, SCORE_FLOOR = 0.35, FINAL_MULT = 2;
export const STREAK_MULT = [1, 1, 1.2, 1.5];
export const STREAK_FIRE_AT = 3;

export interface StreakStepResult {
  streak: number;
  mult: number;
}

export function streakMult(n: number): number {
  const v = Number(n);
  if (!isFinite(v) || v <= 0) return 1;
  return STREAK_MULT[Math.min(Math.floor(v), STREAK_MULT.length - 1)];
}

export function streakStep(prev: number, correct: boolean): StreakStepResult {
  const p = Number(prev);
  const safe = isFinite(p) && p > 0 ? Math.floor(p) : 0;
  if (!correct) return { streak: 0, mult: 1 };
  const streak = safe + 1;
  return { streak, mult: streakMult(streak) };
}

/** 纯函数版：轮数由调用方显式给。第 5 参 streakBefore 是本题作答前的连对数。 */
export function scoreAt(correct: boolean, ms: number, round: number, total: number, streakBefore?: number): number {
  if (!correct) return 0;
  const n = Number(total) || TOTAL_ROUNDS;
  const speed = Math.max(0, Math.min(1, 1 - ms / PER_QUESTION_MS));
  const base = Math.round(SCORE_MAX * (SCORE_FLOOR + (1 - SCORE_FLOOR) * speed));
  const roundM = n > 1 && round === n - 1 ? FINAL_MULT : 1;
  return Math.round(base * roundM * streakMult(streakBefore || 0));
}

export function isFinalRound(round: number, total: number): boolean {
  const n = total || TOTAL_ROUNDS;
  return n > 1 && round === n - 1;
}

export function scoreLocal(correct: boolean, ms: number, round: number, total: number, streakBefore?: number): number {
  return scoreAt(correct, ms, round, total || TOTAL_ROUNDS, streakBefore);
}

/** 本地练习的连击从已作答序列派生，不额外存状态（纯函数，显式传 questions） */
export function localStreakBefore(questions: QuestionItem[], list: Array<AnswerRecord | undefined>, round: number): number {
  let s = 0;
  for (let i = 0; i < round; i++) {
    const a = list && list[i], q = questions[i];
    if (!a || !q || typeof q.ans !== 'number') break;
    s = (a.option === q.ans) ? s + 1 : 0;
  }
  return s;
}

export interface PracticeSummary {
  youScore: number;
  botScore: number;
  outcome: 'win' | 'lose' | 'draw';
  practice: boolean;
  perQuestion: RevealData[];
  rating: null;
  ratingDelta: number;
  coinsEarned: number;
}

/** 降级本地练习纯结算函数：输入题目/bot 节奏/玩家作答，输出确定性结算数据 */
export function computePracticeResult(
  questions: QuestionItem[],
  botPlan: BotStep[],
  answers: Array<AnswerRecord | undefined>,
): PracticeSummary {
  let you = 0, bot = 0;
  const per: RevealData[] = [];
  let youStreak = 0;
  for (let i = 0; i < questions.length; i++) {
    const q = questions[i], a = (answers[i] || { option: -1, ms: PER_QUESTION_MS }) as AnswerRecord;
    const correct = a.option === q.ans;
    const before = youStreak;
    const step = streakStep(before, correct);
    youStreak = step.streak;
    const roundM = isFinalRound(i, questions.length) ? FINAL_MULT : 1;
    const gained = scoreAt(correct, a.ms, i, questions.length, before);
    const p = botPlan[i] || { gained: 0, option: -1, thinkMs: 0 };
    you += gained; bot += Number(p.gained) || 0;
    per.push({
      round: i, yourOption: a.option, correctOption: q.ans as number, correct,
      mult: roundM, streak: step.streak, streakMult: step.mult, totalMult: roundM * step.mult,
      botOption: p.option, botCorrect: p.option === q.ans, botStreak: p.streak || 0,
      yourGained: gained, botGained: Number(p.gained) || 0,
    });
  }
  return {
    youScore: you, botScore: bot,
    outcome: you > bot ? 'win' : (you < bot ? 'lose' : 'draw'),
    practice: true, perQuestion: per, rating: null, ratingDelta: 0, coinsEarned: 0,
  };
}
