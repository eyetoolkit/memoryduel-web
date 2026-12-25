/**
 * P1-1：train 引擎共享类型定义（仅类型声明，编译后完全擦除）。
 * 全部使用 erasable TypeScript 语法，Node 22 可直接 type-strip 运行单测。
 */

export interface QuestionItem {
  q?: string;
  qn?: Record<string, string>;
  op?: Record<string, string[]>;
  options?: string[];
  _rawLang?: string;
  _qid?: string;
  ans?: number;
  diff?: number;
  ex?: string | null;
  explain?: string | null;
  [key: string]: unknown;
}

export interface BotStep {
  thinkMs: number;
  option: number;
  gained: number;
  correct?: boolean;
  streak?: number;
}

export interface AnswerRecord {
  option: number;
  ms: number;
}

export interface RevealData {
  round: number;
  yourOption?: number;
  correctOption?: number | null;
  correct?: boolean;
  yourGained?: number;
  mult?: number;
  streakMult?: number;
  totalMult?: number;
  streak?: number;
  explain?: string | null;
  [key: string]: unknown;
}

export type BattlePhase = 'idle' | 'question' | 'settling' | 'result';

export interface BattleState {
  questions: QuestionItem[];
  idx: number;
  youScore: number;
  botScore: number;
  answered: boolean;
  botAnswered: boolean;
  duelId: string;
  botPlan: BotStep[];
  answers: Array<AnswerRecord | undefined>;
  practiceMode: boolean;
  hintUsed: number;
  hintMax: number;
  hintCost: number;
  submitting: boolean;
  revealCache: Record<number, RevealData>;
  advanceScheduled: boolean;
  phase: BattlePhase;
}

export interface StartBattleCfg {
  questions: QuestionItem[];
  bot?: BotStep[];
  duelId?: string;
  practice?: boolean;
  hintMax?: number;
  hintCost?: number;
  category?: string;
}

export type BattleAction =
  | { type: 'START_BATTLE'; cfg: StartBattleCfg }
  | { type: 'NEXT_ROUND' }
  | { type: 'USER_ANSWER'; option: number; ms: number }
  | { type: 'BOT_ANSWER'; gained: number }
  | { type: 'APPLY_REVEAL'; reveal: RevealData }
  | { type: 'SCHEDULE_ADVANCE' }
  | { type: 'USE_HINT'; hintsUsed?: number }
  | { type: 'SUBMIT_START' }
  | { type: 'SUBMIT_FAIL' }
  | { type: 'SHOW_RESULT' }
  | { type: 'RESET_FOR_RESTART' };

export interface SessionInfo {
  pid: string;
  token: string;
}

export interface ApiError extends Error {
  code?: string;
  msg?: string;
}

export interface OnlineAnswerItem {
  code: string;
  round: number;
  option?: number;
  ms: number;
  timeout?: boolean;
  ts: number;
  rateLimited?: boolean;
}

export interface OnlineState {
  code: string;
  category: string;
  totalRounds: number;
  questions: QuestionItem[];
  idx: number;
  myScore: number;
  oppScore: number;
  oppName: string;
  reviewCache: Record<number, RevealData>;
  settling: boolean;
  isHost: boolean;
}

export interface ResultBindOptions {
  ai: boolean;
  questions: QuestionItem[];
  revealCache: Record<number, RevealData>;
  perQuestion: RevealData[] | null;
  answers: Array<AnswerRecord | undefined> | null;
  youScore: number;
  botScore: number;
  category: string;
  totalRounds: number;
  lang?: string;
}

export interface ResultActionHooks {
  onPlayAgain: () => void;
  getRoomCode: () => string;
}
