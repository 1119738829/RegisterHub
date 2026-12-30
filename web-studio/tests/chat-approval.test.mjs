import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Script } from 'node:vm';
import ts from 'typescript';

const source = new URL('../src/lib/agentApproval.ts', import.meta.url);
const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
});
const api = {};
new Script(outputText).runInNewContext({ exports: api });
const { approvalView, approvalUpdate, approvalDecisionStatus } = api;
const id = 'review_01';
const zh = (text) => text;
const request = {
  approval_id: id, tool: 'review_notes', rule_name: '文稿复核',
  args: { page: 3 }, ts: '10:00:00',
};

test('过期的旧请求不能因为会话再次进入待审批状态就重新激活', () => {
  const old = { role: 'approval', id: 'old', status: 'pending' };
  const active = { role: 'approval', id: 'new', status: 'pending' };
  const row = { id: 'A', messages: [old, active], status: 'waiting_approval' };
  assert.equal(api.currentApprovalId(row), 'new');
  assert.equal(api.currentApprovalId({ ...row, status: 'stopped' }), '');
  assert.equal(api.currentApprovalId({ ...row, pending_approval: { ...active, session_id: 'B' } }), '');
  assert.equal(api.currentApprovalId({ ...row, messages: [old, { ...active, status: 'timeout' }] }), '');
  assert.equal(api.currentApprovalId({ ...row, messages: [old, { role: 'user', content: 'new turn' }] }), '');
});

test('审批结果不串编号，旧快照不会使终态恢复为待审批', () => {
  const done = { role: 'approval', id, status: 'cancelled', rule_name: '旧名' };
  assert.equal(approvalUpdate('approval_resolved', { id: 'another', status: 'approved' }, done), null);
  assert.equal(api.approvalIdOf({ id: 'old', approval_id: 'new' }), '');
  const merged = approvalUpdate('approval', { ...request, status: 'pending' }, done);
  assert.equal(merged.status, 'cancelled');
  assert.equal(merged.tool_name, request.tool);
  assert.equal(merged.rule_name, request.rule_name);
});

test('摘要指向上轮请求、消息重复或不同工具共用编号都不能放行', () => {
  const pending = { role: 'approval', id, status: 'pending', tool_name: 'note' };
  const row = { id: 'A', status: 'waiting_approval', pending_approval: pending };
  const messages = [pending, { role: 'user' }];
  assert.equal(api.currentApprovalId({ ...row, messages }), '');
  assert.equal(api.currentApprovalId({ ...row, messages: [pending, { ...pending }] }), '');
  assert.equal(api.currentApprovalId({ ...row, messages: [{ ...pending, tool_name: 'rename' }] }), '');
  assert.equal(api.currentApprovalId({ ...row, messages: [] }), id);
});

test('冲突终态保持未确认，前缀消息编号仍能关联原请求', () => {
  const approved = { role: 'approval', id: 'approval-' + id, approval_id: id, status: 'approved' };
  const stale = approvalUpdate('approval', { ...approved, status: 'pending' }, approved);
  assert.equal(stale.status, 'approved');
  const conflict = approvalUpdate('approval_resolved', { id, status: 'rejected' }, approved);
  assert.equal(conflict.status, 'unknown');
  assert.equal(approvalUpdate('approval_required', request, conflict).status, 'unknown');
  assert.equal(approvalUpdate('approval_resolved', { id, status: 'approved' }, conflict).status, 'unknown');
});

for (const [part, changed] of [
  ['工具', { tool_name: 'rename_note' }],
  ['规则', { rule: '其他规则' }],
  ['参数值', { tool_args: { page: 4 } }],
  ['参数类型', { arguments: { page: '3' } }],
  ['额外参数', { args: { page: 3, replace: true } }],
]) {
  test(`相同审批编号但${part}不同，消息、摘要和后续决议均不能消除冲突`, () => {
    const first = approvalUpdate('approval_needed', request);
    const row = { id: 'A', status: 'waiting_approval', pending_approval: { ...request, status: 'pending' } };
    const other = { id, status: 'pending', role: 'approval', ...changed };
    assert.equal(api.currentApprovalId({ ...row, messages: [other] }), '');
    const merged = approvalUpdate('approval', other, first);
    assert.equal(merged.status, 'unknown');
    assert.equal(merged.approval_conflict, true);
    assert.equal(merged.tool_name, first.tool_name);
    assert.equal(merged.rule_name, first.rule_name);
    assert.equal(merged.tool_args, first.tool_args);
    const resolved = approvalUpdate('approval_resolved', { id, status: 'approved' }, merged);
    assert.equal(resolved.status, 'unknown');
    assert.equal(resolved.approval_conflict, true);
    assert.equal(first.status, 'pending');
  });

  test(`嵌套请求与顶层${part}不一致时，首帧也不能生成可操作项`, () => {
    const event = { ...request, approval: { id, ...changed }, status: 'pending' };
    const update = approvalUpdate('approval_required', event);
    assert.equal(update.status, 'unknown');
    assert.equal(update.approval_conflict, true);
    assert.equal(approvalUpdate('approval_needed', request, update).status, 'unknown');
    assert.equal(api.currentApprovalId({ id: 'A', status: 'waiting_approval', pending_approval: event }), '');
    assert.equal(approvalDecisionStatus(id, { ...event, status: 'approved', ok: true }), 'unknown');
  });
}

test('同一行的多个参数别名不能掩盖矛盾，数组顺序有意义', () => {
  const event = { id, status: 'pending', args: { pages: [1, 2] }, arguments: { pages: [2, 1] } };
  assert.equal(api.approvalIdOf(event), '');
  assert.equal(approvalUpdate('approval_needed', event).approval_conflict, true);
});

test('对象键序变化、同内容 JSON 字符串或省略字段不会误报冲突', () => {
  const args = { page: 3, notes: [{ text: 'a', pinned: false }, null] };
  const previous = approvalUpdate('approval_needed', { ...request, args });
  const row = { id: 'A', status: 'waiting_approval', pending_approval: { ...request, args, status: 'pending' } };
  const reordered = { notes: [{ pinned: false, text: 'a' }, null], page: 3 };
  for (const partial of [{}, { tool_args: reordered }, { arguments: JSON.stringify(reordered) }]) {
    const message = { id, status: 'pending', role: 'approval', ...partial };
    assert.equal(api.currentApprovalId({ ...row, messages: [message] }), id);
    const updated = approvalUpdate('approval', message, previous);
    assert.equal(updated.status, 'pending');
    assert.equal(updated.tool_name, request.tool);
    assert.ok(!updated.approval_conflict);
    assert.equal(approvalUpdate('approval_resolved', { id, status: 'rejected' }, updated).status, 'rejected');
  }
});

test('过期的待批回放不能改写已处理操作的参数', () => {
  const original = approvalUpdate('approval_required', request);
  const done = approvalUpdate('approval_resolved', { id, status: 'cancelled' }, original);
  const replay = approvalUpdate('approval_needed', { ...request, args: { page: 8 } }, done);
  assert.equal(replay.status, 'cancelled');
  assert.equal(replay.tool_args.page, 3);
});

test('同名规则不同编号不能交换，空白补丁不能抹掉原参数', () => {
  const original = approvalUpdate('approval_required', { ...request, rule_id: 'first' });
  const partial = approvalUpdate('approval', { id, status: 'pending', args: '' }, original);
  assert.equal(partial.tool_args.page, 3);
  const changed = approvalUpdate('approval_required', { ...request, rule_id: 'second' }, partial);
  assert.equal(changed.approval_conflict, true);
  assert.equal(changed.status, 'unknown');
});

test('待审批必须同时有明确状态、真实编号、当前可操作权限', () => {
  assert.equal(approvalView('pending', id, zh).actionable, true);
  assert.equal(approvalView('pending', id, zh, false).actionable, false);
  for (const invalid of ['', '   ', undefined]) {
    assert.equal(approvalView('pending', invalid, zh).actionable, false);
  }
});

test('超时、取消、拒绝和待核实各有独立文案，均不能再操作', () => {
  const labels = new Set();
  for (const state of ['approved', 'rejected', 'timeout', 'cancelled', 'unknown']) {
    const view = approvalView(state, id, zh);
    assert.equal(view.state, state);
    assert.equal(view.actionable, false);
    assert.ok(view.label && view.tone);
    labels.add(view.label);
  }
  assert.equal(labels.size, 5);
  for (const status of [undefined, '', 'unexpected']) {
    assert.equal(approvalView(status, id, zh).state, 'unknown');
  }
});

test('非标准状态兼容大小写与历史拼写，不能变成可点击的待批项', () => {
  for (const alias of ['expired', 'timed_out', ' TIMEOUT ']) {
    const view = approvalView(alias, id, (_, en) => en);
    assert.equal(view.state, 'timeout');
    assert.equal(view.actionable, false);
    assert.equal(view.label, 'Timed out');
  }
  assert.equal(approvalView('canceled', id, zh).state, 'cancelled');
});

for (const event of ['approval_needed', 'approval_required']) {
  test(event + '：省略状态可识别为待批，但缺编号不生成可操作的卡片', () => {
    assert.equal(approvalUpdate(event, { tool: request.tool }), null);
    assert.equal(approvalUpdate(event, { approval_id: '   ' }), null);
    const pending = approvalUpdate(event, request);
    assert.equal(pending.role, 'approval');
    assert.equal(pending.approval_id || pending.id, id);
    assert.equal(pending.status, 'pending');
  });
}

test('嵌套事件与最小结果合并后仍保留原工具、规则、参数和时间', () => {
  const pending = approvalUpdate('approval_required', { approval: {
    id, tool_name: request.tool, tool_args: request.args, rule_name: request.rule_name, ts: request.ts,
  } });
  const denied = approvalUpdate('approval_resolved', { approval_id: id, status: 'rejected' }, pending);
  assert.equal(denied.status, 'rejected');
  assert.equal(denied.tool_name, request.tool);
  assert.equal(denied.rule_name, request.rule_name);
  assert.equal(denied.tool_args.page, request.args.page);
  assert.equal(denied.ts, request.ts);
  assert.equal(pending.status, 'pending');
});

test('结果缺失时不推断批准，旧待批事件不能重新打开已处理项', () => {
  const pending = approvalUpdate('approval_needed', request);
  const unknown = approvalUpdate('approval_resolved', { approval_id: id }, pending);
  assert.equal(unknown.status, 'unknown');
  assert.equal(approvalUpdate('approval_resolved', { id, status: 'pending' }, pending).status, 'unknown');
  for (const status of ['approved', 'rejected', 'timeout', 'cancelled']) {
    const terminal = approvalUpdate('approval_resolved', { approval_id: id, status }, pending);
    assert.equal(approvalUpdate('approval_needed', request, terminal).status, status);
    assert.equal(approvalUpdate('approval_resolved', { id }, terminal).status, status);
  }
});

test('只以同编号的服务端终态为准，兼容嵌套应答和重复提交', () => {
  assert.equal(approvalDecisionStatus(id, { ok: true, id, status: 'approved' }), 'approved');
  assert.equal(approvalDecisionStatus(id, {
    ok: true, id, status: 'timeout', already_resolved: true,
  }), 'timeout');
  assert.equal(approvalDecisionStatus(id, {
    ok: true, approval_id: id, decision: 'reject', approval: { id, status: 'rejected' },
  }), 'rejected');
});

test('无编号、串号、失败、仅有决策意向或互相矛盾的回执都应待核实', () => {
  for (const receipt of [
    null,
    { id, status: 'approved' },
    { ok: true, id, status: 'pending' },
    { ok: true, status: 'approved' },
    { ok: true, id: 'other', status: 'approved' },
    { ok: false, id, status: 'approved' },
    { ok: true, id, decision: 'approve' },
    { ok: true, id, status: 'approved', approval: { id, status: 'rejected' } },
    { ok: true, approval_id: id, approval: { id: 'other', status: 'approved' } },
  ]) {
    assert.equal(approvalDecisionStatus(id, receipt), 'unknown');
  }
});
