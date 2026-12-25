/**
 * P1-1：train 引擎纯状态机与计分纯函数单测（Node 22 原生 type-strip 直接 import .ts，零 DOM 依赖）。
 * 覆盖验收指标 ②：开局 → 答题 → 揭晓 → 结算 → 重开 reset 全链路，以及连击/末题倍率与降级结算敏感性。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBattleState, battleReducer } from '../src/train/state.ts';
import {
  TOTAL_ROUNDS, PER_QUESTION_MS, STREAK_MULT, streakMult, streakStep,
  scoreAt, isFinalRound, localStreakBefore, computePracticeResult,
} from '../src/train/score.ts';

function makeQuestions(n = 12) {
  return Array.from({ length: n }, (_, i) => ({
    q: '题干' + (i + 1), options: ['A' + i, 'B' + i, 'C' + i, 'D' + i], ans: i % 4, diff: 1,
  }));
}
function makeBot(n = 10) {
  return Array.from({ length: n }, (_, i) => ({ thinkMs: 1000, option: i % 4, gained: i % 2 === 0 ? 10 : 0 }));
}

test('P1-1 状态机：初始状态与 START_BATTLE 开局（不可变更新）', () => {
  const s0 = createBattleState();
  assert.equal(s0.phase, 'idle');
  assert.equal(s0.questions.length, 0);
  const s1 = battleReducer(s0, {
    type: 'START_BATTLE',
    cfg: { questions: makeQuestions(12), bot: makeBot(10), duelId: 'D1', practice: false, hintMax: 2, hintCost: 20 },
  });
  assert.equal(s0.phase, 'idle', 'reducer 不得修改入参 state');
  assert.equal(s1.phase, 'question');
  assert.equal(s1.questions.length, TOTAL_ROUNDS, '开局截断到 10 题');
  assert.equal(s1.duelId, 'D1');
  assert.equal(s1.idx, 0);
  assert.equal(s1.answered, false);
  assert.equal(s1.botAnswered, false);
  assert.equal(s1.youScore, 0);
  assert.equal(s1.hintMax, 2);
  assert.equal(s1.hintCost, 20);
  assert.equal(s1.answers.length, 10);
});

test('P1-1 状态机：答题防双答幂等、bot 作答与推进排程只触发一次', () => {
  let s = battleReducer(createBattleState(), {
    type: 'START_BATTLE', cfg: { questions: makeQuestions(10), bot: makeBot(10), duelId: 'D2' },
  });
  // 未双方答完不可排程
  assert.equal(battleReducer(s, { type: 'SCHEDULE_ADVANCE' }).advanceScheduled, false);

  const a1 = battleReducer(s, { type: 'USER_ANSWER', option: 2, ms: 1500 });
  assert.equal(a1.answered, true);
  assert.deepEqual(a1.answers[0], { option: 2, ms: 1500 });
  const a2 = battleReducer(a1, { type: 'USER_ANSWER', option: 0, ms: 50 });
  assert.strictEqual(a2, a1, '已答题重复点击必须原样返回（防双答）');
  assert.deepEqual(a2.answers[0], { option: 2, ms: 1500 });

  const b1 = battleReducer(a2, { type: 'BOT_ANSWER', gained: 12 });
  assert.equal(b1.botScore, 12);
  assert.equal(b1.botAnswered, true);
  assert.strictEqual(battleReducer(b1, { type: 'BOT_ANSWER', gained: 99 }), b1, 'bot 重复作答幂等');

  const sch = battleReducer(b1, { type: 'SCHEDULE_ADVANCE' });
  assert.equal(sch.advanceScheduled, true);
  assert.strictEqual(battleReducer(sch, { type: 'SCHEDULE_ADVANCE' }), sch, '重复排程幂等');

  const n1 = battleReducer(sch, { type: 'NEXT_ROUND' });
  assert.equal(n1.idx, 1);
  assert.equal(n1.answered, false);
  assert.equal(n1.botAnswered, false);
  assert.equal(n1.advanceScheduled, false);
  assert.equal(n1.phase, 'question');
});

test('P1-1 状态机：10 题完整流转（开局→答题→揭晓→结算→重开 reset 清零）', () => {
  const qs = makeQuestions(10);
  const bot = makeBot(10);
  let s = battleReducer(createBattleState(), { type: 'START_BATTLE', cfg: { questions: qs, bot, duelId: 'D3' } });
  for (let i = 0; i < 10; i++) {
    s = battleReducer(s, { type: 'USER_ANSWER', option: 0, ms: 2000 });
    s = battleReducer(s, { type: 'APPLY_REVEAL', reveal: { round: i, yourOption: 0, correctOption: 0, correct: i % 2 === 0, yourGained: i % 2 === 0 ? 12 : 0 } });
    s = battleReducer(s, { type: 'BOT_ANSWER', gained: 10 });
    s = battleReducer(s, { type: 'SCHEDULE_ADVANCE' });
    if (i < 9) s = battleReducer(s, { type: 'NEXT_ROUND' });
  }
  assert.equal(s.youScore, 5 * 12, '累计 5 题答对得分');
  assert.equal(s.botScore, 100);
  assert.equal(Object.keys(s.revealCache).length, 10, '10 题揭晓全部进入复盘缓存');
  assert.equal(s.idx, 9, '最后一题后停在本题等待提交');

  const sub1 = battleReducer(s, { type: 'SUBMIT_START' });
  assert.equal(sub1.submitting, true);
  assert.equal(sub1.phase, 'settling');
  assert.strictEqual(battleReducer(sub1, { type: 'SUBMIT_START' }), sub1, '重复提交幂等');

  const fail = battleReducer(sub1, { type: 'SUBMIT_FAIL' });
  assert.equal(fail.submitting, false, '提交失败释放锁允许重试');
  const sub2 = battleReducer(fail, { type: 'SUBMIT_START' });
  const shown = battleReducer(sub2, { type: 'SHOW_RESULT' });
  assert.equal(shown.phase, 'result');

  const reset = battleReducer(shown, { type: 'RESET_FOR_RESTART' });
  assert.deepEqual(reset, createBattleState(), '重开 reset 必须彻底清零分数/duelId/缓存/题目状态');
});

test('P1-1 纯计分：连击倍率 × 末题倍率与本地派生连击敏感性', () => {
  assert.equal(scoreAt(false, 100, 9, 10, 4), 0);
  assert.equal(scoreAt(true, 0, 0, 10, 0), 15, '秒答基础 15');
  assert.equal(scoreAt(true, PER_QUESTION_MS, 0, 10, 0), 5, '压线最低 5');
  assert.equal(scoreAt(true, 0, 9, 10, 0), 30, '末题 ×2');
  assert.equal(scoreAt(true, 0, 9, 10, 2), 36, '末题 ×2 × 连击2倍率1.2 = 36');
  assert.equal(scoreAt(true, 0, 9, 10, 3), 45, '末题 ×2 × 连击3倍率1.5 = 45');
  assert.equal(isFinalRound(9, 10), true);
  assert.equal(isFinalRound(8, 10), false);
  assert.deepEqual(STREAK_MULT, [1, 1, 1.2, 1.5]);
  assert.equal(streakMult(NaN), 1);
  assert.deepEqual(streakStep(5, false), { streak: 0, mult: 1 });

  // 参数敏感性：答题速度改变得分，连击改变后续题目倍率
  assert.ok(scoreAt(true, 1000, 3, 10, 0) > scoreAt(true, 12000, 3, 10, 0), '越快越高分');
  const qs = makeQuestions(10).map((q, i) => ({ ...q, ans: 0 }));
  const list = [{ option: 0, ms: 100 }, { option: 0, ms: 100 }, { option: 1, ms: 100 }];
  assert.equal(localStreakBefore(qs, list, 2), 2, '前两题连对');
  assert.equal(localStreakBefore(qs, list, 3), 0, '第 3 题答错连击清零');
});

test('P1-1 纯函数结算 computePracticeResult：确定性、零金币/段位、缺失作答补超时', () => {
  const qs = makeQuestions(10).map(() => ({ q: 'Q', options: ['A', 'B', 'C', 'D'], ans: 0 }));
  const bot = makeBot(10).map(() => ({ thinkMs: 3000, option: 1, gained: 8 }));
  const answers = qs.map(() => ({ option: 0, ms: 1500 })); // 全对，末题前 9 题连击拉满
  const r1 = computePracticeResult(qs, bot, answers);
  assert.equal(r1.practice, true);
  assert.equal(r1.outcome, 'win');
  assert.equal(r1.rating, null);
  assert.equal(r1.coinsEarned, 0);
  assert.equal(r1.perQuestion.length, 10);
  assert.equal(r1.perQuestion[9].mult, 2);
  assert.equal(r1.perQuestion[9].streakMult, 1.5);
  assert.equal(r1.perQuestion[9].totalMult, 3);
  assert.deepEqual(r1, computePracticeResult(qs, bot, answers), '纯函数结果确定性');

  const withGap = computePracticeResult(qs, bot, [answers[0]]);
  assert.equal(withGap.perQuestion[1].yourOption, -1, '缺失作答按超时 -1 补齐');
  const allWrong = computePracticeResult(qs, bot, qs.map(() => ({ option: 1, ms: 1000 })));
  assert.equal(allWrong.outcome, 'lose');
});
