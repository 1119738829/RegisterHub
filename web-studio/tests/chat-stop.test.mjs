import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Script } from 'node:vm';
import ts from 'typescript';

// 与草稿回归使用相同的页面声明提取方式。只替换请求和 React 状态，不启动真实任务。
const read = (file) => readFileSync(new URL('../src/' + file, import.meta.url), 'utf8');
const compile = (code) => new Script(ts.transpileModule(code, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText);
const outcomes = {};
compile(read('lib/agentOutcome.ts')).runInNewContext({ exports: outcomes });
const tree = ts.createSourceFile('page.tsx', read('pages/AgentChatPage.tsx'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const wanted = ['applyConfirmedStops', 'handleStopSession', 'handleStopAllSessions'];
const handlers = new Map();
function visit(node) {
  if (ts.isVariableDeclaration(node) && wanted.includes(node.name.getText(tree))) {
    handlers.set(node.name.getText(tree), node.getText(tree));
  }
  ts.forEachChild(node, visit);
}
visit(tree);
assert.equal(handlers.size, wanted.length);
const code = compile(`(() => {
  ${wanted.map((name) => 'const ' + handlers.get(name) + ';').join('\n')}
  return { handleStopSession, handleStopAllSessions };
})()`);

function sessionPage(isMother = true) {
  const response = Promise.withResolvers();
  const sessions = [{ id: 'A', status: 'running' }, { id: 'B', status: 'waiting_approval' }];
  const view = {
    isMother, sessions, stopping: false, stoppingAll: false, stoppingIds: new Set(),
    activeSessionId: 'A', activeSessionIdRef: { current: 'A' }, detail: sessions[0],
    activeStatusRef: { current: 'running' }, isBusyRef: { current: true },
    detailCacheRef: { current: { A: sessions[0], B: sessions[1] } },
    lastUserSendTsRef: { current: new Map() }, stoppedGuardRef: { current: null },
    stoppedIdsGuardRef: { current: new Map() }, notices: [], requests: [], resets: 0, reloads: [],
    confirmedStops: outcomes.confirmedStops, classifySession: (s) => outcomes.sessionOutcome(s, (zh) => zh),
    apiFetch(path) { view.requests.push(path); return response.promise; },
    setSessions(update) { view.sessions = update(view.sessions); },
    setSessionDetail(update) { view.detail = update(view.detail); },
    cacheDetail(value) { view.detailCacheRef.current[value.id] = value; },
    setStoppingAll(value) { view.stoppingAll = value; },
    setStoppingIds(update) { view.stoppingIds = update(view.stoppingIds); },
    resetLiveStreamTracking() { view.resets++; },
    loadSessionDetail(id) { view.reloads.push(id); },
    loadSessions() { view.reloads.push('list'); },
    t: (zh) => zh, push: (text) => view.notices.push(text), setViewCache() {},
  };
  return { view, response, ...code.runInNewContext(view) };
}

test('请求中不清空流，部分成功不误停其他会话', async () => {
  const { view, response, handleStopAllSessions } = sessionPage();
  const request = handleStopAllSessions();
  assert.equal(view.stoppingAll, true);
  assert.equal(view.detail.status, 'running');
  assert.equal(view.resets, 0);
  assert.equal(view.stoppedIdsGuardRef.current.size, 0);
  response.resolve({ ok: true, count: 2, stopped_ids: ['B', 'B'] });
  await request;
  assert.equal(view.stoppingAll, false);
  assert.deepEqual(view.sessions.map((row) => row.status), ['running', 'stopped']);
  assert.deepEqual([...view.stoppedIdsGuardRef.current.keys()], ['B']);
  assert.equal(view.resets, 0);
  assert.equal(view.detailCacheRef.current.B.status, 'stopped');
  assert.match(view.notices[0], /1 个待核实/);
  assert.deepEqual(view.reloads, ['A', 'list']);
});

test('停止失败、串号或收到自然结束都不推断已停止', async () => {
  for (const receipt of [{ ok: false }, { ok: true, status: 'done' }, { ok: true, status: 'stopped', id: 'B' }]) {
    const { view, response, handleStopSession } = sessionPage();
    const request = handleStopSession();
    assert.equal(view.stoppingIds.has('A'), true);
    response.resolve(receipt);
    await request;
    assert.equal(view.stoppingIds.size, 0);
    assert.equal(view.detail.status, 'running');
    assert.equal(view.resets, 0);
    assert.equal(view.stoppedGuardRef.current, null);
    assert.deepEqual(view.reloads, ['A', 'list']);
  }
});

test('停止返回前切到其他会话，不能清空新会话的流或抢回焦点', async () => {
  const { view, response, handleStopSession } = sessionPage();
  const request = handleStopSession();
  view.activeSessionIdRef.current = 'B';
  view.detail = view.sessions[1];
  response.resolve({ ok: true, status: 'stopped' });
  await request;
  assert.equal(view.detail.id, 'B');
  assert.equal(view.detail.status, 'waiting_approval');
  assert.equal(view.detailCacheRef.current.A.status, 'stopped');
  assert.equal(view.resets, 0);
  assert.deepEqual(view.reloads, ['list']);
});

test('旧停止回执不覆盖同会话的下一轮', async () => {
  const { view, response, handleStopSession } = sessionPage();
  const request = handleStopSession();
  view.lastUserSendTsRef.current.set('A', Date.now() + 1);
  response.resolve({ ok: true, status: 'stopped', cascaded_children: ['B'] });
  await request;
  assert.deepEqual(view.sessions.map((row) => row.status), ['running', 'stopped']);
  assert.equal(view.resets, 0);
  assert.equal(view.notices.length, 0);
});

test('缺少全停接口的分版不发请求', async () => {
  const { view, handleStopAllSessions } = sessionPage(false);
  await handleStopAllSessions();
  assert.equal(view.requests.length, 0);
});
