/**
 * MemoryDuel · Train Arena 返回守卫纯函数判定（无 DOM / 网络副作用，可裸 Node 单测）
 */
export interface ArenaGuardInput {
  arenaOn: boolean;
  allowLeave: boolean;
  stageActive: boolean;
  cardVisible: boolean;
  cardHasResult: boolean;
  onlineMode: boolean;
  onlineQuestions: number;
  onlineIdx: number;
  onlineSettling: boolean;
  aiPhase: string;
}

export type ArenaGuardReason =
  | 'guard-ai'
  | 'guard-online'
  | 'free-disabled'
  | 'free-leaving'
  | 'free-inactive'
  | 'free-hidden-card'
  | 'free-result'
  | 'free-waiting'
  | 'free-idle';

/** 区分 AI / 在线对局与等待室 / 结算复盘态：仅对局进行中拦截，其余放行 */
export function decideArenaGuard(i: ArenaGuardInput): { guard: boolean; reason: ArenaGuardReason } {
  if (!i.arenaOn) return { guard: false, reason: 'free-disabled' };
  if (i.allowLeave) return { guard: false, reason: 'free-leaving' };
  if (!i.stageActive) return { guard: false, reason: 'free-inactive' };
  if (!i.cardVisible) return { guard: false, reason: 'free-hidden-card' };
  if (i.cardHasResult) return { guard: false, reason: 'free-result' };
  if (i.onlineMode) {
    if (i.onlineQuestions > 0 && i.onlineIdx < i.onlineQuestions && !i.onlineSettling) {
      return { guard: true, reason: 'guard-online' };
    }
    return { guard: false, reason: 'free-waiting' };
  }
  if (i.aiPhase === 'question' || i.aiPhase === 'settling') return { guard: true, reason: 'guard-ai' };
  return { guard: false, reason: 'free-idle' };
}
