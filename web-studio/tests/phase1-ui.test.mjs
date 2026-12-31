import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Script } from 'node:vm';
import ts from 'typescript';

function loadTsModule(relPath, mocks = {}) {
  const url = new URL(relPath, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(url, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const mod = { exports: {} };
  const req = (spec) => {
    if (Object.prototype.hasOwnProperty.call(mocks, spec)) return mocks[spec];
    throw new Error(`Unexpected module import in test: ${spec}`);
  };
  new Function('exports', 'module', 'require', outputText)(mod.exports, mod, req);
  return mod.exports;
}

const outcomeApi = loadTsModule('../src/lib/agentOutcome.ts');
const approvalApi = loadTsModule('../src/lib/agentApproval.ts');
const btwApi = loadTsModule('../src/lib/btwHelpers.ts');
const cacheMap = new Map();
const liveStoreApi = loadTsModule('../src/lib/sessionLiveStore.ts', {
  './agentOutcome': outcomeApi,
  './api': { apiFetch: async () => [], openAuthedEventSource: async () => { throw new Error('offline'); } },
  './cache': {
    getViewCache: (k) => cacheMap.get(k) ?? null,
    setViewCache: (k, v) => cacheMap.set(k, v),
  },
});

const zh = (text) => text;

/* ---------- 1. Sidebar status indicator states ---------- */

test('agentOutcome 为不同会话状态返回独立指示器形状且保持 ended 兼容契约', () => {
  const running = outcomeApi.sessionOutcome({ status: 'running', title: 'S1' }, zh);
  assert.equal(running.indicator, 'spinner');
  assert.equal(running.state, 'running');
  assert.equal(running.isActive, true);

  const waiting = outcomeApi.sessionOutcome({ status: 'waiting_approval', title: 'S2' }, zh);
  assert.equal(waiting.indicator, 'approval');
  assert.equal(waiting.state, 'waiting_approval');
  assert.equal(waiting.isActive, true);

  const ended = outcomeApi.sessionOutcome({ status: 'done', stop_code: 'completed', title: 'S3' }, zh);
  assert.equal(ended.indicator, 'dot');
  assert.equal(ended.dotClass, 'bg-emerald-500');
  assert.equal(ended.tone, 'neutral');
  assert.equal(ended.isPassed, false);

  for (const row of [
    { status: 'done', goal_status: 'achieved' },
    { status: 'done', stop_code: 'max_steps_reached' },
    { status: 'done', goal_status: 'blocked' },
    { status: 'done', goal_status: 'limit_reached' },
    { status: 'error' },
    { status: 'stopped' },
    { status: 'idle' },
  ]) {
    assert.equal(outcomeApi.sessionOutcome({ title: 'X', ...row }, zh).indicator, 'dot');
  }
});

/* ---------- 2. 3-button approval linkage (approve / approve_all / reject) ---------- */

test('完全批准回执可同步切到 full_access，仅批准本次与拒绝不提权', () => {
  const id = 'apr_phase1_01';

  const fullReceipt = approvalApi.resolveApprovalActionResult(id, 'approve_all', {
    ok: true,
    id,
    status: 'approved',
    decision: 'approve_all',
    permission_mode: 'full_access',
  });
  assert.equal(fullReceipt.status, 'approved');
  assert.equal(fullReceipt.permissionMode, 'full_access');

  const minimalApproveAll = approvalApi.resolveApprovalActionResult(id, 'approve_all', {
    ok: true,
    decision: 'approve_all',
    permission_mode: 'full_access',
  });
  assert.equal(minimalApproveAll.status, 'approved');
  assert.equal(minimalApproveAll.permissionMode, 'full_access');

  const implicitApproveAll = approvalApi.resolveApprovalActionResult(id, 'approve_all', {
    ok: true,
    decision: 'approve_all',
  });
  assert.equal(implicitApproveAll.status, 'approved');
  assert.equal(implicitApproveAll.permissionMode, 'full_access');

  const singleApprove = approvalApi.resolveApprovalActionResult(id, 'approve', {
    ok: true,
    decision: 'approve',
  });
  assert.equal(singleApprove.status, 'approved');
  assert.equal(singleApprove.permissionMode, null);

  const rejected = approvalApi.resolveApprovalActionResult(id, 'reject', {
    ok: true,
    decision: 'reject',
  });
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.permissionMode, null);
});

test('异常、串号或服务端已拒的审批回执绝不提权为 full_access', () => {
  const id = 'apr_phase1_02';
  for (const bad of [
    null,
    { ok: false, decision: 'approve_all', permission_mode: 'full_access' },
    { ok: true, id: 'other_id', decision: 'approve_all', permission_mode: 'full_access' },
    { ok: true, id, status: 'rejected', decision: 'approve_all', permission_mode: 'full_access' },
    { ok: true, id, status: 'timeout', decision: 'approve_all', permission_mode: 'full_access' },
    { ok: true, decision: 'reject', permission_mode: 'full_access' },
  ]) {
    const res = approvalApi.resolveApprovalActionResult(id, 'approve_all', bad);
    assert.equal(res.permissionMode, null);
  }
  // 保持既有 approvalDecisionStatus 契约不被破坏
  assert.equal(approvalApi.approvalDecisionStatus(id, { ok: true, id, decision: 'approve' }), 'unknown');
});

/* ---------- 3. /btw helpers: file allowlist, queue, bridge ---------- */

test('/btw 文件过滤放行图片与代码/HAR/日志文本，拒绝可执行与压缩包', () => {
  const allowed = [
    { name: 'shot.png', type: 'image/png' },
    { name: 'photo.JPEG', type: '' },
    { name: 'adapter.py', type: 'text/x-python' },
    { name: 'trace.har', type: 'application/json' },
    { name: 'run.log', type: 'text/plain' },
    { name: 'notes.md', type: '' },
    { name: 'config.yaml', type: '' },
    { name: 'config.yml', type: '' },
    { name: 'App.tsx', type: '' },
    { name: 'util.ts', type: '' },
    { name: 'script.js', type: '' },
    { name: 'export.csv', type: '' },
    { name: 'data.json', type: '' },
    { name: 'readme.txt', type: '' },
  ];
  for (const f of allowed) {
    assert.equal(btwApi.isBtwAllowedFile(f), true, `Expected allowed: ${f.name}`);
  }
  for (const denied of [
    { name: 'payload.exe', type: 'application/octet-stream' },
    { name: 'archive.zip', type: 'application/zip' },
    { name: 'doc.pdf', type: 'application/pdf' },
    { name: 'blob.bin', type: '' },
  ]) {
    assert.equal(btwApi.isBtwAllowedFile(denied), false, `Expected denied: ${denied.name}`);
  }
});

test('/btw 文件名归一化兼容字符串与后端对象数组并自动去重', () => {
  const names = btwApi.normalizeBtwFileNames([
    { name: 'capture.har', subpath: 'uploads/capture.har', size_bytes: 1204, truncated: false },
    { subpath: 'uploads/nested/trace.log', size_bytes: 512, truncated: true },
    '  worker.py  ',
    { name: 'capture.har', subpath: 'uploads/capture.har' },
    'worker.py',
    { name: '   ' },
    null,
    42,
    '',
  ]);
  assert.deepEqual(names, ['capture.har', 'trace.log', 'worker.py']);
  assert.deepEqual(btwApi.normalizeBtwFileNames(undefined), []);
  assert.deepEqual(btwApi.normalizeBtwFileNames('not-array'), []);
});

test('/btw 附件分流与待执行队列归一化/移除行为准确', () => {
  const mixed = [
    { name: 'a.png', path: 'uploads/a.png', is_image: true },
    { name: 'capture.har', path: 'uploads/capture.har', is_image: false },
    { name: 'worker.py', path: 'uploads/worker.py' },
    { name: 'b.webp', path: 'uploads/b.webp' },
  ];
  const split = btwApi.splitBtwUploads(mixed);
  assert.deepEqual(split.images.map((x) => x.name), ['a.png', 'b.webp']);
  assert.deepEqual(split.files.map((x) => x.name), ['capture.har', 'worker.py']);

  const q = btwApi.normalizeBtwQueue([
    { id: 'q1', question: '检查 token 刷新逻辑', files: ['capture.har', ''] },
    { id: 'q1', question: '重复项应丢弃' },
    { id: 'q2', question: '', files: [{ name: 'worker.py', subpath: 'uploads/worker.py', size_bytes: 88 }] },
    { id: 'empty', question: '   ' },
    { id: '', question: '无 id' },
  ]);
  assert.equal(q.length, 2);
  assert.deepEqual(q[0], { id: 'q1', question: '检查 token 刷新逻辑', files: ['capture.har'] });
  assert.deepEqual(q[1], { id: 'q2', question: '', files: ['worker.py'] });

  const afterDel = btwApi.removeBtwQueueItem(q, 'q1');
  assert.deepEqual(afterDel.map((x) => x.id), ['q2']);
});

test('/btw 一键桥接主聊剥离思考标签、按上限截断并支持中英文', () => {
  const zhMsg = btwApi.buildBtwBridgeMessage(
    {
      question: '这个 403 怎么解？',
      answer: '<think>internal reasoning</think>需要在请求头补充 Origin 字段。',
    },
    false
  );
  assert.ok(!zhMsg.includes('internal reasoning'));
  assert.ok(zhMsg.includes('[旁路提问参考结论]'));
  assert.ok(zhMsg.includes('这个 403 怎么解？'));
  assert.ok(zhMsg.includes('需要在请求头补充 Origin 字段。'));

  const enMsg = btwApi.buildBtwBridgeMessage(
    { question: 'Why 403?', answer: 'A'.repeat(120) },
    true,
    40
  );
  assert.ok(enMsg.includes('[Side Q&A Reference]'));
  assert.ok(enMsg.includes('A'.repeat(40) + '\n...'));
});

/* ---------- 4. Global live store helpers: counts, title, elapsed, delta apply ---------- */

test('全局计数、动态标题优先级（待审批 > 运行中 > 默认）与实时计时格式化正确', () => {
  const counts = liveStoreApi.computeSessionCounts([
    { id: 's1', status: 'running' },
    { id: 's2', status: 'waiting_approval' },
    { id: 's3', status: 'running' },
    { id: 's4', status: 'done' },
  ]);
  assert.deepEqual(counts, { runningCount: 2, waitingApprovalCount: 1, activeCount: 3 });

  assert.equal(
    liveStoreApi.buildDynamicDocumentTitle('AutoRegister Studio', { runningCount: 2, waitingApprovalCount: 1 }, 'zh'),
    '[待审批 1] AutoRegister Studio'
  );
  assert.equal(
    liveStoreApi.buildDynamicDocumentTitle('AutoRegister Studio', { runningCount: 2, waitingApprovalCount: 0 }, 'zh'),
    '[运行中 2] AutoRegister Studio'
  );
  assert.equal(
    liveStoreApi.buildDynamicDocumentTitle('AutoRegister Studio', { runningCount: 0, waitingApprovalCount: 0 }, 'zh'),
    'AutoRegister Studio'
  );
  assert.equal(
    liveStoreApi.buildDynamicDocumentTitle('AutoRegister Studio', { runningCount: 1, waitingApprovalCount: 3 }, 'en'),
    '[Approval 3] AutoRegister Studio'
  );
  assert.equal(
    liveStoreApi.buildDynamicDocumentTitle('AutoRegister Studio', { runningCount: 2, waitingApprovalCount: 0 }, 'en'),
    '[Running 2] AutoRegister Studio'
  );

  assert.equal(liveStoreApi.formatLiveElapsed(1000, 1000), '0s');
  assert.equal(liveStoreApi.formatLiveElapsed(1000, 1045), '45s');
  assert.equal(liveStoreApi.formatLiveElapsed(1000, 1072), '1m12s');
  assert.equal(liveStoreApi.formatLiveElapsed(undefined, 1072, 65), '1m05s');
  assert.equal(liveStoreApi.formatLiveElapsed(undefined, 1072, undefined), '');
});

test('全局会话增量更新与删除遵循 last_seq 单调语义并保留完整富字段', () => {
  const initial = [
    {
      id: 's1',
      title: 'One',
      title_source: 'user',
      status: 'running',
      last_seq: 5,
      target_url: 'https://example.com/signup',
      tags: ['turnstile', 'oauth'],
      plan_steps: [{ title: 'Probe endpoint', status: 'done' }],
      input_tokens: 1200,
      output_tokens: 450,
      cache_read_tokens: 600,
      context_tokens: 900,
      last_tok_s: 38.4,
      created_at: '2026-12-30T10:00:00Z',
      queued_count: 2,
      goal_active: true,
      goal_status: 'running',
      stop_code: '',
      resumable: true,
      external_running: true,
      live_activity: 'probe_site',
    },
  ];
  const added = liveStoreApi.applyGlobalSessionUpdate(initial, {
    id: 's2',
    title: 'Two',
    status: 'waiting_approval',
    pending_approval_tool: 'run_scratch_python',
    permission_mode: 'standard',
    last_seq: 2,
  });
  assert.deepEqual(added.map((s) => s.id), ['s2', 's1']);
  assert.equal(added[0].pending_approval_tool, 'run_scratch_python');

  // 概览 SSE 仅携带部分列与实况字段，合并后不能抹掉 target_url / tags / plan_steps 等富字段
  const updated = liveStoreApi.applyGlobalSessionUpdate(added, {
    id: 's1',
    title: 'One',
    status: 'running',
    last_seq: 6,
    live_activity: 'run_adapter',
    permission_mode: 'full_access',
  });
  const s1 = updated.find((s) => s.id === 's1');
  assert.equal(s1.live_activity, 'run_adapter');
  assert.equal(s1.permission_mode, 'full_access');
  assert.equal(s1.target_url, 'https://example.com/signup');
  assert.equal(s1.title_source, 'user');
  assert.deepEqual(s1.tags, ['turnstile', 'oauth']);
  assert.deepEqual(s1.plan_steps, [{ title: 'Probe endpoint', status: 'done' }]);
  assert.equal(s1.input_tokens, 1200);
  assert.equal(s1.output_tokens, 450);
  assert.equal(s1.cache_read_tokens, 600);
  assert.equal(s1.context_tokens, 900);
  assert.equal(s1.last_tok_s, 38.4);
  assert.equal(s1.created_at, '2026-12-30T10:00:00Z');
  assert.equal(s1.queued_count, 2);
  assert.equal(s1.goal_active, true);
  assert.equal(s1.goal_status, 'running');
  assert.equal(s1.resumable, true);
  assert.equal(s1.external_running, true);

  // 迟到旧帧不能覆盖更新的会话记录
  const stale = liveStoreApi.applyGlobalSessionUpdate(updated, {
    id: 's1',
    title: 'Stale',
    status: 'idle',
    last_seq: 4,
  });
  assert.equal(stale.find((s) => s.id === 's1').status, 'running');
  assert.equal(stale, updated);

  const removed = liveStoreApi.applyGlobalSessionDelete(updated, 's2');
  assert.deepEqual(removed.map((s) => s.id), ['s1']);
});

test('approvalUpdate 在 approval_resolved 中保留拒绝改向意见 note', () => {
  const pending = approvalApi.approvalUpdate('approval_needed', {
    approval_id: 'apr_note_01',
    tool: 'run_scratch_python',
    rule_name: '脚本执行',
    args: { script: 'test.py' },
  });
  const rejected = approvalApi.approvalUpdate(
    'approval_resolved',
    { approval_id: 'apr_note_01', status: 'rejected', note: '请改用协议接口，不要起浏览器' },
    pending
  );
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.note, '请改用协议接口，不要起浏览器');
  assert.equal(rejected.tool_name, 'run_scratch_python');
});

/* ---------- 5. Per-session SSE events wiring in AgentChatPage.tsx ---------- */

test('AgentChatPage SSE 处理新事件 permission_mode / tool_tail / side_question_queue', () => {
  const pageUrl = new URL('../src/pages/AgentChatPage.tsx', import.meta.url);
  const src = readFileSync(pageUrl, 'utf8');
  const tree = ts.createSourceFile(pageUrl.pathname, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const wanted = ['flushEventBatch', 'enqueueEvent', 'handlePayload', 'namedEvents'];
  const decls = new Map();
  function walk(node) {
    if (ts.isVariableDeclaration(node)) {
      const name = node.name.getText(tree);
      if (wanted.includes(name)) decls.set(name, node.getText(tree));
    }
    ts.forEachChild(node, walk);
  }
  walk(tree);
  for (const name of wanted) {
    assert.ok(decls.has(name), `Missing declaration ${name}`);
  }

  const tailCalls = [];
  const clearedTails = [];
  const btwStatusEvents = [];
  const btwClearedEvents = [];
  let currentDetail = { id: 'S1', status: 'running', last_seq: 1, messages: [], permission_mode: 'standard' };
  let currentSessions = [{ id: 'S1', status: 'running', last_seq: 1, permission_mode: 'standard' }];
  const noop = () => {};

  const ctx = {
    JSON, Number, String, Boolean, Array, Object, Math, Date, Map, Set,
    streamSid: 'S1',
    closed: false,
    activeSessionIdRef: { current: 'S1' },
    activeStatusRef: { current: 'running' },
    isBusyRef: { current: true },
    lastSeqRef: { current: 1 },
    sessionDetailRef: { get current() { return currentDetail; }, set current(v) { currentDetail = v; } },
    detailCacheRef: { current: { S1: currentDetail } },
    stoppedGuardRef: { current: null },
    stoppedIdsGuardRef: { current: new Map() },
    rewindFloorRef: { current: new Map() },
    batchTimer: null,
    pendingBatch: [],
    refreshAfterLoad: false,
    subscribedSeq: -1,
    SESSION_EVENT_PAGE_SIZE: 200,
    window: { setTimeout: () => 1, clearTimeout: noop },
    performance: { now: () => 1000 },
    liveStreamStore: { peekLiveThinking: () => '', markTurnStart: noop },
    markConnected: noop,
    cancelTerminalReload: noop,
    scheduleTerminalReload: noop,
    resetLiveStreamTracking: noop,
    closeHistoryPreview: noop,
    deleteCachedSessionDetail: noop,
    loadSessionDetail: noop,
    loadSessions: noop,
    reconcileMissedEvents: noop,
    setViewCache: noop,
    push: noop,
    tr: zh,
    isStopGuarded: () => false,
    sessionEventCursor: outcomeApi.sessionEventCursor,
    normalizeBtwQueue: btwApi.normalizeBtwQueue,
    normalizeBtwFileNames: btwApi.normalizeBtwFileNames,
    normalizeSideQuestionTools: (x) => (Array.isArray(x) && x.length ? x : undefined),
    normalizeMessageImages: () => undefined,
    imageListSignature: () => '',
    approvalUpdate: approvalApi.approvalUpdate,
    approvalIdOf: approvalApi.approvalIdOf,
    handleBtwStatusEvent: (sid, running, ev) => btwStatusEvents.push({ sid, running, ev }),
    handleBtwClearedEvent: (sid) => btwClearedEvents.push(sid),
    cacheDetail: (d) => { currentDetail = d; ctx.detailCacheRef.current.S1 = d; },
    setSessionDetail: (updater) => {
      currentDetail = typeof updater === 'function' ? updater(currentDetail) : updater;
    },
    setSessions: (updater) => {
      currentSessions = typeof updater === 'function' ? updater(currentSessions) : updater;
    },
    updateToolTail: (sid, toolName, lines, elapsedS, append) => {
      tailCalls.push({ sid, toolName, lines, elapsedS, append });
    },
    clearToolTail: (sid) => clearedTails.push(sid),
  };

  const runner = new Script(
    ts.transpileModule(
      `(() => { ${wanted.map((n) => 'const ' + decls.get(n) + ';').join('\n')} return { handlePayload, flushEventBatch, namedEvents }; })()`,
      { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
    ).outputText
  ).runInNewContext(ctx);

  assert.ok(runner.namedEvents.includes('permission_mode'));
  assert.ok(runner.namedEvents.includes('tool_tail'));
  assert.ok(runner.namedEvents.includes('side_question_queue'));
  assert.ok(runner.namedEvents.includes('side_questions_cleared'));
  assert.ok(runner.namedEvents.includes('side_question_status'));

  // tool_tail event
  runner.handlePayload(
    'tool_tail',
    JSON.stringify({ type: 'tool_tail', tool_name: 'run_adapter', lines: ['line 1', 'line 2'], elapsed_s: 12 })
  );
  assert.equal(tailCalls.length, 1);
  assert.deepEqual(tailCalls[0], {
    sid: 'S1',
    toolName: 'run_adapter',
    lines: ['line 1', 'line 2'],
    elapsedS: 12,
    append: false,
  });

  // permission_mode + side_question_queue ({ queue: [...] } 后端主键) + side_question (仅文件对象数组) + side_question_status
  runner.handlePayload(
    'permission_mode',
    JSON.stringify({ type: 'permission_mode', seq: 2, session_id: 'S1', permission_mode: 'full_access' })
  );
  runner.handlePayload(
    'side_question_queue',
    JSON.stringify({
      type: 'side_question_queue',
      seq: 3,
      queue: [{ id: 'bq1', question: 'check headers', files: [{ name: 'req.har', subpath: 'uploads/req.har' }] }],
    })
  );
  runner.handlePayload(
    'side_question',
    JSON.stringify({
      type: 'side_question',
      seq: 4,
      item: {
        id: 'sq_file_only',
        question: '',
        files: [{ name: 'trace.har', subpath: 'uploads/trace.har', size_bytes: 2048, truncated: false }],
        answer: '分析完毕：缺少 Origin 头。',
      },
    })
  );
  runner.handlePayload(
    'side_question_status',
    JSON.stringify({ type: 'side_question_status', running: true, question: 'next queued item' })
  );
  runner.flushEventBatch();

  assert.equal(currentDetail.permission_mode, 'full_access');
  assert.equal(currentSessions[0].permission_mode, 'full_access');
  assert.equal(currentDetail.side_question_queue.length, 1);
  assert.equal(currentDetail.side_question_queue[0].id, 'bq1');
  assert.deepEqual(currentDetail.side_question_queue[0].files, ['req.har']);
  assert.equal(currentDetail.side_questions.length, 1);
  assert.equal(currentDetail.side_questions[0].id, 'sq_file_only');
  assert.deepEqual(currentDetail.side_questions[0].files, ['trace.har']);
  assert.equal(btwStatusEvents.length, 1);
  assert.equal(btwStatusEvents[0].running, true);

  // side_questions_cleared 清空旁路历史与队列
  runner.handlePayload(
    'side_questions_cleared',
    JSON.stringify({ type: 'side_questions_cleared', seq: 5, session_id: 'S1' })
  );
  runner.flushEventBatch();
  assert.equal(currentDetail.side_questions.length, 0);
  assert.equal(currentDetail.side_question_queue.length, 0);
  assert.deepEqual(btwClearedEvents, ['S1']);

  // 兼容旧 items 字段
  runner.handlePayload(
    'side_question_queue',
    JSON.stringify({ type: 'side_question_queue', seq: 6, items: [{ id: 'bq2', question: 'legacy items key' }] })
  );
  runner.flushEventBatch();
  assert.equal(currentDetail.side_question_queue.length, 1);
  assert.equal(currentDetail.side_question_queue[0].id, 'bq2');

  // stream_reset、tool_start 与 waiting_approval 均清理旧 tool_tail
  const prevClears = clearedTails.length;
  runner.handlePayload('stream_reset', JSON.stringify({ type: 'stream_reset' }));
  runner.handlePayload('tool_start', JSON.stringify({ type: 'tool_start', seq: 7, call_id: 'tc1', tool_name: 'probe_site' }));
  runner.handlePayload('status', JSON.stringify({ type: 'status', seq: 8, status: 'waiting_approval' }));
  runner.flushEventBatch();
  assert.ok(clearedTails.length >= prevClears + 3);
});
