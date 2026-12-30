import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Script } from 'node:vm';
import ts from 'typescript';

const source = new URL('../src/lib/agentOutcome.ts', import.meta.url);
const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
});
const api = {};
new Script(outputText).runInNewContext({ exports: api });
const outcome = (fields) => api.sessionOutcome({ status: 'done', title: '会话', ...fields }, (zh) => zh);

for (const [kind, state] of [
  ['列表摘要', { goal_status: 'blocked' }],
  ['旧版详情', { goal_state: { active: false, status: 'blocked' } }],
]) {
  test(kind + '：本轮结束但目标受阻，旧的成功标题不能覆盖阻塞', () => {
    const result = outcome({ ...state, title: '示例 · 已跑通', title_source: 'auto', stop_code: 'completed' });
    assert.equal(result.label, '目标受阻');
    assert.equal(result.tone, 'amber');
    assert.equal(result.isPassed, false);
    assert.equal(result.isPending, true);
    assert.equal(result.isActive, false);
    assert.equal(result.attention, true);
  });
}

test('明确达成目标时，列表与详情都显示成功，不再归入续跑', () => {
  for (const state of [{ goal_status: 'achieved' }, { goal_state: { active: false, status: 'achieved' } }]) {
    const result = outcome({ ...state, title: '示例 · 待续跑' });
    assert.equal(result.label, '目标已达成');
    assert.equal(result.isPassed, true);
    assert.equal(result.isPending, false);
    assert.equal(result.attention, false);
  }
});

test('只有明确的步数停止码才显示步数用完；目标未达成不等于步数受限', () => {
  for (const goal of [
    { goal_status: 'limit_reached' },
    { goal_state: { active: false, status: 'limit_reached' } },
  ]) {
    assert.equal(outcome(goal).label, '目标未达成');
    assert.equal(outcome({ ...goal, stop_code: 'completed' }).label, '目标未达成');
    assert.equal(outcome({ ...goal, stop_code: 'max_steps_reached' }).label, '本轮步数已用完');
  }
  assert.equal(outcome({ stop_code: 'max_steps_reached' }).label, '本轮步数已用完');
  assert.equal(outcome({ goal_status: 'blocked', stop_code: 'max_steps_reached' }).label, '目标受阻');
});

test('本轮已结束但目标仍在运行，不能宣告达成', () => {
  const result = outcome({ goal_state: { active: true, status: 'running' }, stop_code: 'completed' });
  assert.equal(result.label, '目标未确认');
  assert.equal(result.isPassed, false);
  assert.equal(result.attention, true);
  assert.equal(outcome({ goal_state: { active: true, status: 'achieved' } }).isPassed, false);
});

test('历史自动标题不是本轮结果，只有显示副本收起过期状态', () => {
  const row = { title_source: 'auto', title: 'Demo · 已跑通', stop_code: 'completed' };
  const result = outcome(row);
  assert.equal(result.isPassed, false);
  assert.equal(result.title, 'Demo');
  assert.equal(outcome({ ...row, title_source: 'user' }).title, row.title);
  assert.equal(outcome({ ...row, status: 'running' }).isActive, true);
});

test('迟到的列表不能覆盖更新的受阻结果，不同会话或新一轮不继承旧状态', () => {
  const latest = { id: 'A', last_seq: 9, status: 'done', goal_status: 'blocked' };
  const stale = { id: 'A', last_seq: 8, status: 'running' };
  assert.equal(api.latestSession(latest, stale), latest);
  assert.equal(api.latestSession(stale, latest), latest);
  assert.equal(api.latestSession(latest, { ...stale, id: 'B' }).status, 'running');
  assert.equal(api.latestSession(latest, { ...stale, last_seq: 10 }).status, 'running');
});

test('社区版下一事件序号与详情对齐，同轮更新标题而不是冻结整个列表', () => {
  const previous = { id: 'A', status: 'done', last_seq: 8, title: 'old', goal_status: 'blocked' };
  const row = { id: 'A', title: 'new', archived: true, status: 'done', next_seq: 9 };
  const merged = api.mergeSessionListItem(previous, row);
  assert.equal(merged.last_seq, 8);
  assert.equal(merged.goal_status, 'blocked');
  assert.equal(merged.title, 'new');
  assert.equal(merged.archived, true);
  assert.equal(api.mergeSessionListItem(previous, { ...row, next_seq: 8 }), previous);
  assert.equal(api.mergeSessionListItem(previous, { ...row, next_seq: 10 }).goal_status, undefined);
  assert.equal(api.mergeSessionListItem(previous, { ...row, id: 'B' }).goal_status, undefined);
  assert.equal(api.mergeSessionListItem(previous, { ...row, goal_status: null }).goal_status, null);
  assert.equal(api.mergeSessionListItem(previous, { ...row, status: 'running' }).goal_status, undefined);
  assert.equal(api.mergeSessionListItem(previous, { ...row, goal_active: true }).goal_status, undefined);
  assert.equal(api.mergeSessionListItem(previous, { ...row, goal_state: { status: 'achieved' } }).goal_status, undefined);
  assert.equal(row.last_seq, undefined);
});

test('序号 0 是第一条，非法值不生成序号，原生 last_seq 优先', () => {
  const seq = (fields) => api.mergeSessionListItem(undefined, { id: 'A', ...fields }).last_seq;
  assert.equal(seq({ next_seq: 0 }), -1);
  assert.equal(seq({ next_seq: 1 }), 0);
  assert.equal(seq({ last_seq: 0, next_seq: 5 }), 0);
  for (const value of [null, -2, '8', true, NaN, 2.2, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(seq({ next_seq: value }), undefined);
  }
  const fresh = { id: 'A', status: 'running', last_seq: 9 };
  const stale = { id: 'A', status: 'stopped', last_seq: 8 };
  assert.equal(api.latestSession(fresh, stale).status, 'running');
  assert.equal(api.latestSession(stale, fresh).status, 'running');
});

test('单停只接受当前会话真正停止的回执，兼容三版返回值', () => {
  const ok = { ok: true, status: 'stopped' };
  for (const receipt of [ok, { ...ok, id: 'A' }, { ...ok, session_id: 'A' }]) {
    assert.deepEqual([...api.confirmedStops(receipt, 'A')], ['A']);
  }
  assert.deepEqual([...api.confirmedStops({ ...ok, cascaded_children: ['B', 'B', 'A', 1, '', ' '] }, 'A')], ['A', 'B']);
  for (const receipt of [null, {}, { ...ok, ok: false }, { ...ok, status: 'idle' },
    { ...ok, status: 'done' }, { ...ok, id: 'B' }, { ...ok, session_id: 'B', id: 'A' }]) {
    assert.equal(api.confirmedStops(receipt, 'A').size, 0);
  }
});

test('全部停止不按目标列表或 count 补全未确认的会话', () => {
  const receipt = { ok: true, stopped_ids: ['A', 'A', '', null, false, ' B '], count: 7 };
  assert.deepEqual([...api.confirmedStops(receipt)], ['A']);
  for (const value of [{ ...receipt, ok: false }, { count: 2 }, { ok: true, stopped_ids: 'AB' }]) {
    assert.equal(api.confirmedStops(value).size, 0);
  }
});

test('过期或重复消息不能改写新状态，临时片段不借用上一帧编号，EOF 不占下一条', () => {
  const cursor = api.sessionEventCursor;
  assert.equal(cursor(-1, { seq: 0 }), 0);
  assert.equal(cursor(9, { seq: 8 }), 'ignore');
  assert.equal(cursor(9, { seq: 9 }), 'ignore');
  assert.equal(cursor(9, { type: 'text_delta' }), null);
  assert.equal(cursor(9, { seq: 10 }), 10);
  assert.equal(cursor(9, { seq: 10, eof: true }), 'refresh');
  for (const seq of [false, '10', 1.9, -2, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(cursor(9, { seq }), 'ignore');
  }
});

test('普通结束和手动设置的成功标题均不能证明目标已达成', () => {
  for (const title of ['日常讨论', '示例 · 已跑通', 'Passed']) {
    const result = outcome({ title, title_source: 'user', stop_code: 'completed' });
    assert.equal(result.label, '本轮结束');
    assert.equal(result.tone, 'neutral');
    assert.equal(result.dotClass, 'bg-emerald-500');
    assert.equal(result.isPassed, false);
    assert.equal(result.attention, false);
  }
});

for (const reason of [
  'max_steps_reached', 'loop_guard_halted', 'llm_empty_response', 'max_tokens_truncated', 'limit_reached',
]) {
  test('异常收尾需要关注，不算成功：' + reason, () => {
    const result = outcome(reason === 'limit_reached'
      ? { goal_state: { active: false, status: reason } }
      : { stop_code: reason });
    assert.equal(result.isPassed, false);
    assert.equal(result.attention, true);
    assert.notEqual(result.tone, 'emerald');
  });
}

for (const status of ['running', 'waiting_approval', 'stopped', 'error', 'idle']) {
  test('上轮目标不覆盖当前状态：' + status, () => {
    const clean = outcome({ status });
    const result = outcome({ status, goal_status: 'achieved', goal_state: { status: 'blocked', active: false } });
    assert.equal(result.label, clean.label);
    assert.equal(result.tone, clean.tone);
    assert.equal(result.isPassed, false);
    assert.equal(result.isActive, status === 'running' || status === 'waiting_approval');
  });
}
