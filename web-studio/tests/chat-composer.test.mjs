import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { Script } from 'node:vm';
import ts from 'typescript';

// 无浏览器依赖：按声明名取出页面实际处理函数，只替换 React 状态和异步接口。
const page = new URL('../src/pages/AgentChatPage.tsx', import.meta.url);
const tree = ts.createSourceFile(page.pathname, readFileSync(page, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const handlers = [
  'setComposerText', 'recoverDraft', 'handleUploadAttachment', 'handleLargeTextPaste', 'handleSendComposer', 'restoreSavedDraft',
  'closeHistoryPreview', 'handleRewindFromMessage', 'handleResumeAction', 'handleConvertLocalPathToAttachment',
];
const bindings = [
  'draftSessionKey', 'composerText', 'uploadingHere', 'pendingUploads', 'savedDrafts', 'canSwapDraft', ...handlers,
];
const streamBindings = ['flushEventBatch', 'enqueueEvent', 'handlePayload', 'reconcileMissedEvents', 'namedEvents'];
const extraDecls = [
  'dispatchMessage', 'loadSessionDetail', 'prefetchSessionDetail', 'verifySessionStillExists', 'loadSessions',
  'applySessionLlmStateLocal', 'handleSelectSessionProfile', 'handleQuickSwitchPinnedModel',
  'handleResetSessionModel', 'handleChangeSessionReasoningEffort', 'purgeDeletedSessionLocally',
  'handleEnqueueSideQuestion', 'handleSendSideQuestion', 'handleClearSideQuestions',
];
const declarations = new Map();
function visit(node) {
  if (ts.isVariableDeclaration(node)) {
    const name = node.name.getText(tree);
    if (bindings.includes(name) || streamBindings.includes(name) || extraDecls.includes(name)) {
      declarations.set(name, node.getText(tree));
    }
  }
  ts.forEachChild(node, visit);
}
visit(tree);
const code = bindings.map((name) => {
  assert.ok(declarations.has(name), `未找到页面声明 ${name}`);
  return `const ${declarations.get(name)};`;
}).join('\n');
const script = new Script(ts.transpileModule(`(() => { ${code} return { ${handlers.join(',')} }; })();`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText);
const dispatchScript = new Script(ts.transpileModule(
  `(() => { const ${declarations.get('dispatchMessage')}; return dispatchMessage; })();`,
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
).outputText);
const replayScript = new Script(ts.transpileModule(`(() => {
  ${streamBindings.map((name) => 'const ' + declarations.get(name) + ';').join('\n')}
  return { handlePayload, flushEventBatch, reconcileMissedEvents, namedEvents };
})()`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText);
const detailScript = new Script(ts.transpileModule(
  `(() => { const ${declarations.get('loadSessionDetail')}; const ${declarations.get('prefetchSessionDetail')};
    return { read: loadSessionDetail, prefetch: prefetchSessionDetail }; })();`,
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
).outputText);
const profileScript = new Script(ts.transpileModule(
  `(() => {
    const ${declarations.get('applySessionLlmStateLocal')};
    const ${declarations.get('handleSelectSessionProfile')};
    const ${declarations.get('handleQuickSwitchPinnedModel')};
    const ${declarations.get('handleResetSessionModel')};
    const ${declarations.get('handleChangeSessionReasoningEffort')};
    return {
      applySessionLlmStateLocal,
      handleSelectSessionProfile,
      handleQuickSwitchPinnedModel,
      handleResetSessionModel,
      handleChangeSessionReasoningEffort,
    };
  })();`,
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
).outputText);
const loadSessionsScript = new Script(ts.transpileModule(
  `(() => {
    const ${declarations.get('verifySessionStillExists')};
    const ${declarations.get('loadSessions')};
    return { verifySessionStillExists, loadSessions };
  })();`,
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
).outputText);
const clearSideScript = new Script(ts.transpileModule(
  `(() => { const ${declarations.get('handleClearSideQuestions')}; return handleClearSideQuestions; })();`,
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
).outputText);
// 同步提取 onGlobalSessionEvent 订阅回调中的 sessions_replaced 真实逻辑，保证两个列表入口均由真实源码执行验证
const globalEventSrc = readFileSync(page, 'utf8');
const sessionsReplacedAnchor = "return onGlobalSessionEvent((ev) => {";
const gsStart = globalEventSrc.indexOf(sessionsReplacedAnchor);
assert.ok(gsStart > 0, '未找到 onGlobalSessionEvent 订阅块');
const gsEnd = globalEventSrc.indexOf("  }, [cacheDetail, loadSessionDetail, purgeDeletedSessionLocally, verifySessionStillExists]);", gsStart);
assert.ok(gsEnd > gsStart, '未找到 onGlobalSessionEvent 结束边界');
const globalEventHandlerCode = globalEventSrc
  .slice(gsStart + "return onGlobalSessionEvent(".length, gsEnd)
  .trim()
  .replace(/\);\s*$/, '');
const globalSessionEventScript = new Script(ts.transpileModule(
  `(${globalEventHandlerCode})`,
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
).outputText);
const btwSendScript = new Script(ts.transpileModule(
  `(() => {
    const ${declarations.get('handleEnqueueSideQuestion')};
    const ${declarations.get('handleSendSideQuestion')};
    return { handleEnqueueSideQuestion, handleSendSideQuestion };
  })();`,
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
).outputText);
const btwHelpers = {};
new Script(ts.transpileModule(readFileSync(new URL('../src/lib/btwHelpers.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText).runInNewContext({ exports: btwHelpers });
const purgeScript = new Script(ts.transpileModule(
  `(() => { const ${declarations.get('purgeDeletedSessionLocally')}; return purgeDeletedSessionLocally; })();`,
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
).outputText);
const outcome = {};
new Script(ts.transpileModule(readFileSync(new URL('../src/lib/agentOutcome.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText).runInNewContext({ exports: outcome });
const mobileHelpers = {};
new Script(ts.transpileModule(readFileSync(new URL('../src/lib/mobileChatHelpers.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText).runInNewContext({ exports: mobileHelpers });

function composer() {
  const upload = Promise.withResolvers();
  const sends = [];
  const noop = () => {};
  const state = {
    File, Error, TypeError, ApiError: class extends Error {}, isEn: false, t: (zh) => zh, push: noop,
    activeSessionIdRef: { current: 'A' }, NEW_SESSION_DRAFT_KEY: '__welcome__',
    deletedSessionIdsRef: { current: new Set() },
    composerBySessionRef: { current: { A: 'first draft', B: 'other draft' } },
    draftMetaBySessionRef: { current: {} },
    useCallback: (callback) => callback,
    setComposerBySession(update) {
      state.composerBySessionRef.current = update(state.composerBySessionRef.current);
    },
    failedDraftsBySession: {},
    setFailedDraftsBySession(update) {
      state.failedDraftsBySession = update(state.failedDraftsBySession);
    },
    pendingUploadsBySession: {},
    get pendingUploadsBySessionRef() { return { current: state.pendingUploadsBySession }; },
    historyEdit: null, setHistoryEdit(value) { state.historyEdit = value; },
    sessionDetailRef: { current: null }, cacheDetail: noop, setSessions: noop,
    detailCacheRef: { current: {} }, lastSeqRef: { current: -1 }, detailFetchSeqRef: { current: 0 },
    inFlightDetailReqRef: { current: null },
    sessionLlmPatchQueueRef: { current: { syncConfirmed: noop, enqueue: noop, clear: noop } },
    shouldResetLiveStreamOnDetailRefresh: mobileHelpers.shouldResetLiveStreamOnDetailRefresh,
    stripLocalPathFromText: mobileHelpers.stripLocalPathFromText,
    normalizeSessionReasoningEffort: (v) => String(v || ''),
    pendingPathConvertRef: { current: null },
    fileInputRef: { current: { click: noop } },
    localPathHint: null,
    sendingRef: { current: false },
    compacting: false,
    isWaitingApprovalStatus: false,
    activeStatusRef: { current: 'idle' },
    isAwaitingApprovalRef: { current: false },
    resumeBannerKey: '',
    setDismissedResumeKeys: noop,
    handleCompactSession: async () => true,
    lastUserSendTsRef: { current: new Map() }, deleteCachedSessionDetail: noop,
    rewindFloorRef: { current: new Map() }, prefetchInFlightRef: { current: new Map() },
    readCachedSessionDetail: () => null, setViewCache: noop,
    setPreviewShot(update) { state.previewShot = typeof update === 'function' ? update(state.previewShot) : update; },
    setTextPreview(update) { state.textPreview = typeof update === 'function' ? update(state.textPreview) : update; },
    isBusyRef: { current: false }, normalizeMessageImages: (images) => images,
    window: { requestAnimationFrame: noop },
    setPendingUploadsBySession(update) {
      state.pendingUploadsBySession = update(state.pendingUploadsBySession);
    },
    uploadingAttachment: false, uploadOwner: '', uploadOwnerRef: { current: '' },
    setUploadOwner(value) {
      state.uploadOwner = value;
      state.uploadingAttachment = Boolean(value);
    },
    loadPrefs: () => ({ pasteSaveFormat: 'txt' }), MAX_ATTACHMENT_BYTES: 5 * 1024 * 1024,
    readFileAsBase64: async () => '',
    apiFetch(url) {
      state.uploadTarget = url;
      return upload.promise;
    },
    buildSessionFileUrl: (sid, path) => sid + '/' + path, isImageUpload: () => false,
    composerRef: { current: null }, setSessionDetail: noop, revokePreviewPaths: noop, setDraftMetaBySession: noop,
    setSlashDismissed: noop, goalModeArmed: false, isBusy: false, sending: false,
    setSending: (value) => { state.sending = value; },
    selectedProfileId: 'global', FOLLOW_GLOBAL_VALUE: 'global', resolvedSelectedProfileId: '',
    creatingFromWelcome: false, migrateNewDraftToSession: noop,
    async handleCreateSession() {
      state.activeSessionIdRef.current = 'created';
      return { id: 'created' };
    },
    selectedModelOverride: '', selectedReasoningEffort: '',
    dispatchMessage(sid, text) {
      sends.push({ sid, text });
      return Promise.resolve({});
    },
  };
  // 模拟事件之间 React 重新渲染，按当前会话重算本轮的草稿和附件。
  const render = () => {
    state.activeSessionId = state.activeSessionIdRef.current;
    state.composerBySession = state.composerBySessionRef.current;
    return script.runInNewContext(state);
  };
  return { ...render(), render, state, upload, sends, drafts: () => state.composerBySessionRef.current };
}

const longText = 'x'.repeat(500);

function outbox(busy) {
  const c = composer();
  const s = c.state;
  const snapshot = { id: 'A', status: busy ? 'running' : 'done', messages: [], last_seq: 8 };
  Object.assign(s, {
    isBusy: busy, isBusyRef: { current: busy }, busySendMode: 'queue',
    sessionDetail: snapshot, sessionDetailRef: { current: snapshot }, detailCacheRef: { current: { A: snapshot } },
    sseStateRef: { current: 'connected' }, activeStatusRef: { current: snapshot.status },
    lastUserSendTsRef: { current: new Map() }, detailFetchSeqRef: { current: 0 },
    stoppedGuardRef: { current: null }, stoppedIdsGuardRef: { current: new Map() },
    liveStreamStore: { markTurnStart() {} }, stickBottomRef: { current: true },
    loadSessions() {}, loadSessionDetail() {},
    setSessionDetail(update) { s.sessionDetailRef.current = update(s.sessionDetailRef.current); },
    apiFetch(url) { c.sends.push(url); return c.upload.promise; },
  });
  s.dispatchMessage = dispatchScript.runInNewContext(s);
  return c;
}

for (const busy of [false, true]) {
  test((busy ? '排队' : '普通发送') + '：失败或跨会话回执保留文字和附件，不代为重发', async () => {
    for (const receipt of [
      {}, { ok: false, session: { id: 'A' } }, { ok: true, session: { id: 'B' } },
      { ok: true, session_id: 'B', session: { id: 'A' } },
      { ok: true, session: { id: 'A' }, queued: true, steered: true },
    ]) {
      const c = outbox(busy);
      c.state.pendingUploadsBySession.A = [attachment('note.md')];
      const sending = c.render().handleSendComposer();
      assert.equal(c.sends.length, 1);
      c.state.activeSessionIdRef.current = 'B';
      c.upload.resolve(receipt);
      await sending;
      assert.equal(c.drafts().A, 'first draft');
      assert.equal(c.drafts().B, 'other draft');
      assert.equal(c.state.pendingUploadsBySession.A[0].name, 'note.md');
      assert.equal(c.sends.length, 1);
    }
  });
}

test('失败回滚只移除本地气泡，不覆盖更高序号的停止或审批事件', async () => {
  for (const status of ['stopped', 'waiting_approval', 'done']) {
    const c = outbox(true);
    const sending = c.state.dispatchMessage('A', 'next', { mode: 'steer' });
    const detail = c.state.sessionDetailRef;
    assert.equal(detail.current.messages.length, 1);
    detail.current = { ...detail.current, last_seq: 9, status };
    c.upload.reject(new Error('offline'));
    await assert.rejects(sending, /offline/);
    assert.equal(detail.current.messages.length, 0);
    assert.equal(detail.current.status, status);
    assert.equal(detail.current.last_seq, 9);
  }
});

test('回溯时继续编辑并切到 B，A 的撤回文字和图片不能覆盖新草稿或进入 B', async () => {
  const c = composer();
  const request = c.handleRewindFromMessage('m1');
  c.setComposerText('draft after rewind click');
  c.state.activeSessionIdRef.current = 'B';
  c.upload.resolve({
    ok: true, session: { id: 'A', status: 'idle', messages: [] }, rewound_text: 'old prompt',
    rewound_images: [{ name: 'old.png', subpath: 'uploads/old.png' }],
  });
  await request;
  assert.equal(c.drafts().A, 'draft after rewind click');
  assert.equal(c.drafts().B, 'other draft');
  assert.equal(c.state.failedDraftsBySession.A[0].text, 'old prompt');
  assert.equal(c.state.failedDraftsBySession.A[0].uploads[0].subpath, 'uploads/old.png');
  assert.equal(c.sends.length, 0);
});

test('只发过图片的消息回溯后仍有附件，可在输入框编辑', async () => {
  const c = composer();
  c.setComposerText('');
  const request = c.handleRewindFromMessage('m1');
  c.upload.resolve({
    ok: true, session: { id: 'A', status: 'idle', messages: [] }, rewound_text: '',
    rewound_images: [{ name: 'old.png', subpath: 'uploads/old.png' }],
  });
  await request;
  assert.equal(c.state.pendingUploadsBySession.A[0].subpath, 'uploads/old.png');
  assert.equal(c.state.pendingUploadsBySession.A[0].is_image, true);
  assert.equal(c.sends.length, 0);
});

test('回溯没有可靠回执时不伪造草稿或报告成功', async () => {
  for (const reply of [
    {}, 'not json', { ok: true, session: { id: 'A' } },
    { ok: true, session: { id: 'B', messages: [] } },
    { ok: true, session: { id: 'A', messages: [{ id: 'm1' }] } },
  ]) {
    const c = composer();
    const notices = [];
    c.state.push = (_, kind) => notices.push(kind);
    c.state.sessionDetailRef.current = { id: 'A', messages: [{ id: 'm1', content: 'old text' }] };
    c.upload.resolve(reply);
    await c.render().handleRewindFromMessage('m1');
    assert.equal(c.drafts().A, 'first draft');
    assert.equal(c.state.failedDraftsBySession.A, undefined);
    assert.deepEqual(notices, ['error']);
  }
});

function observer() {
  const c = composer();
  const s = c.state;
  const old = { id: 'A', last_seq: 8, status: 'done', messages: [{ id: 'm1', role: 'user', images: [{ name: 'later.png' }] }] };
  Object.assign(s, {
    streamSid: 'A', closed: false, lastSeqRef: { current: 8 }, activeStatusRef: { current: 'done' },
    closeHistoryPreview: c.closeHistoryPreview,
    sessionDetailRef: { current: old }, detailCacheRef: { current: { A: old } }, cached: old,
    sessionEventCursor: outcome.sessionEventCursor, refreshAfterLoad: false, subscribedSeq: -1, batchTimer: null,
    pendingBatch: [], reconcileInFlight: false, SESSION_EVENT_PAGE_SIZE: 200, reloads: [],
    window: { setTimeout: () => 1, clearTimeout() {}, requestAnimationFrame() {} },
    sideClearGenBySessionRef: { current: new Map() },
    sideClearedEventCountBySessionRef: { current: new Map() },
    verifyingMissingSessionRef: { current: new Set() },
    stoppedGuardRef: { current: null }, prevNotifyStatusRef: { current: null }, tr: (zh) => zh,
    liveStreamStore: { getSnapshot: () => ({ text: '' }) }, notices: [],
    push(text, kind) { s.notices.push({ text, kind }); },
    mergeSessionDetailSnapshot: (oldState, next) => next, latestSession: outcome.latestSession,
    markConnected() {}, cancelTerminalReload() {}, resetLiveStreamTracking() {}, loadSessions() {},
    setViewCache() {}, setSessions() {}, setDetailLoading() {}, isStopGuarded: () => false,
    cacheDetail(d) { s.cached = s.detailCacheRef.current[d.id] = d; },
    deleteCachedSessionDetail(sid) { if (s.cached?.id === sid) s.cached = null; },
    setSessionDetail(update) {
      s.sessionDetailRef.current = typeof update === 'function' ? update(s.sessionDetailRef.current) : update;
    },
    loadSessionDetail(...args) { s.reloads.push(args); },
  });
  return { ...c, ...replayScript.runInNewContext(s) };
}

for (const mode of ['live', 'named', 'replay']) {
  test('其他标签回溯立即失效旧消息和附件，仅回读一次，不动草稿：' + mode, async () => {
    const c = observer();
    const s = c.state;
    const idle = { type: 'status', status: 'idle', seq: 9 };
    const rewind = { type: 'session_rewound', session_id: 'A', message_id: 'm1' };
    if (mode === 'replay') {
      // 服务端持久化的是 idle；掉线重放时未必会收到临时的 session_rewound。
      c.upload.resolve({ events: [idle] });
      await c.reconcileMissedEvents('manual');
    } else if (mode === 'named') {
      assert.ok(c.namedEvents.includes('session_rewound'));
      c.handlePayload('session_rewound', JSON.stringify({ ...rewind, type: undefined, seq: 9 }));
    } else {
      c.handlePayload('message', JSON.stringify(idle));
      c.handlePayload('message', JSON.stringify(rewind));
    }
    c.flushEventBatch();
    assert.deepEqual(s.reloads, [['A']]);
    assert.equal(s.rewindFloorRef.current.get('A'), 9);
    assert.equal(s.sessionDetailRef.current, null);
    assert.equal(s.detailCacheRef.current.A, undefined);
    assert.equal(s.cached, null);
    assert.equal(c.drafts().A, 'first draft');
    assert.equal(c.drafts().B, 'other draft');
  });
}

test('回溯后同批的新事件暂存，较早的回读不会把撤回的记录重新写入', async () => {
  const c = observer();
  const s = c.state;
  c.handlePayload('message', JSON.stringify({ type: 'status', status: 'idle', seq: 9 }));
  c.handlePayload('message', JSON.stringify({ type: 'session_rewound', session_id: 'A', message_id: 'm1' }));
  c.handlePayload('message', JSON.stringify({ type: 'assistant_msg', id: 'm2', content: 'new', seq: 10 }));
  c.flushEventBatch();
  assert.equal(s.pendingBatch.length, 1);
  assert.equal(s.pendingBatch[0].ev.id, 'm2');
  assert.equal(s.lastSeqRef.current, 10);
  const { read } = detailScript.runInNewContext(s);
  c.upload.resolve({ session: { id: 'A', last_seq: 8, messages: [{ id: 'm1' }] } });
  await read(...s.reloads[0]);
  assert.equal(s.cached, null);
  assert.equal(s.sessionDetailRef.current, null);
  assert.equal(s.notices[0].kind, 'error');
  await read('A'); // 与“重新加载会话记录”按钮一致，不显式传入边界。
  assert.equal(s.cached, null);
  assert.equal(s.sessionDetailRef.current, null);
  assert.equal(s.notices[1].kind, 'error');
  s.apiFetch = async () => ({ session: { id: 'A', last_seq: 10, messages: [{ id: 'm2' }] } });
  await read('A');
  assert.equal(s.rewindFloorRef.current.has('A'), false);
  c.flushEventBatch();
  assert.equal(s.pendingBatch.length, 0);
  assert.equal(s.cached.messages.length, 1);
  assert.equal(s.cached.messages[0].id, 'm2');
  assert.equal(c.drafts().A, 'first draft');
});

test('悬停后立即打开只发一次请求，详情到达后仍可正常刷新', async () => {
  const c = observer();
  const s = c.state;
  let calls = 0;
  s.apiFetch = () => { calls++; return c.upload.promise; };
  const { read, prefetch } = detailScript.runInNewContext(s);
  prefetch('B');
  prefetch('B');
  s.activeSessionIdRef.current = 'B';
  s.lastSeqRef.current = -1;
  const clicked = read('B');
  c.upload.resolve({ session: { id: 'B', last_seq: 1, messages: [] } });
  await clicked;
  assert.equal(calls, 1);
  assert.equal(s.sessionDetailRef.current.id, 'B');
  await read('B', true);
  assert.equal(calls, 2);
});

for (const switched of [false, true]) {
  test('预取请求失败只为当前会话重试一次：切换=' + switched, async () => {
    const c = observer();
    const s = c.state;
    const { read, prefetch } = detailScript.runInNewContext(s);
    prefetch('B');
    s.activeSessionIdRef.current = 'B';
    let retries = 0;
    s.apiFetch = async () => {
      retries++;
      return { session: { id: 'B', last_seq: 9, messages: [] } };
    };
    const clicked = read('B');
    if (switched) s.activeSessionIdRef.current = 'A';
    c.upload.reject(Object.assign(new s.ApiError('offline'), { status: 503 }));
    await clicked;
    assert.equal(retries, switched ? 0 : 1);
    assert.equal(s.sessionDetailRef.current.id, switched ? 'A' : 'B');
  });
}

test('冷启动按订阅序号核对预取快照，只有落后时才补读', () => {
  for (const early of [true, false]) {
    for (const seq of [8, 9]) {
      const c = observer();
      const s = c.state;
      if (early) s.sessionDetailRef.current = null;
      c.handlePayload('message', JSON.stringify({ type: 'connected', session_id: 'A', snapshot_seq: seq }));
      if (early) {
        assert.equal(s.reloads.length, 0);
        s.sessionDetailRef.current = s.cached;
      }
      c.flushEventBatch();
      assert.equal(s.lastSeqRef.current, 8);
      assert.deepEqual(s.reloads, seq === 9 ? [['A', true]] : []);
    }
  }
});

test('快速 A 到 B 再回 A，迟到的 B 不能替换 A', async () => {
  const c = observer();
  const s = c.state;
  const { read, prefetch } = detailScript.runInNewContext(s);
  prefetch('B');
  s.activeSessionIdRef.current = 'B';
  const clicked = read('B');
  s.activeSessionIdRef.current = 'A';
  c.upload.resolve({ session: { id: 'B', last_seq: 2, messages: [] } });
  await clicked;
  assert.equal(s.sessionDetailRef.current.id, 'A');
  assert.equal(s.lastSeqRef.current, 8);
});

test('预取遇到回溯必须发新请求，前一份数据不能覆盖回溯结果', async () => {
  const c = observer();
  const s = c.state;
  const { read, prefetch } = detailScript.runInNewContext(s);
  prefetch('B');
  s.rewindFloorRef.current.set('B', 10);
  s.activeSessionIdRef.current = 'B';
  s.apiFetch = async () => ({ session: { id: 'B', last_seq: 10, messages: [] } });
  const clicked = read('B');
  c.upload.resolve({ session: { id: 'B', last_seq: 9, messages: [{ id: 'old' }] } });
  await clicked;
  assert.equal(s.sessionDetailRef.current.last_seq, 10);
  assert.equal(s.sessionDetailRef.current.messages.length, 0);
});

test('切换会话预取时不允许旧附件回到缓存，切回 A 才接纳最新详情', async () => {
  const c = observer();
  const s = c.state;
  c.handlePayload('message', JSON.stringify({ type: 'status', status: 'idle', seq: 9 }));
  c.flushEventBatch();
  const { read, prefetch } = detailScript.runInNewContext(s);
  s.activeSessionIdRef.current = 'B';
  c.upload.resolve({ session: { id: 'A', last_seq: 8, messages: [{ id: 'm1' }] } });
  prefetch('A');
  await flush();
  assert.equal(s.detailCacheRef.current.A, undefined);
  s.activeSessionIdRef.current = 'A';
  s.lastSeqRef.current = -1;
  await read('A');
  assert.equal(s.sessionDetailRef.current, null);
  s.apiFetch = async () => ({ session: { id: 'A', last_seq: 9, messages: [] } });
  await read('A');
  assert.equal(s.cached.last_seq, 9);
  assert.equal(s.rewindFloorRef.current.has('A'), false);
});

for (const historySid of ['A', 'B', undefined]) {
  test('回溯只关闭同一会话的历史预览：' + (historySid || '本地草稿'), () => {
    const c = observer();
    const s = c.state;
    const image = { title: 'attachment', url: 'mock', historySid };
    const text = { title: 'note', subpath: 'uploads/note.md', sid: historySid || 'A', historySid };
    s.previewShot = image;
    s.textPreview = text;
    c.handlePayload('message', JSON.stringify({ type: 'session_rewound', session_id: 'A', seq: 9 }));
    c.flushEventBatch();
    assert.equal(s.previewShot, historySid === 'A' ? null : image);
    assert.equal(s.textPreview, historySid === 'A' ? null : text);
    assert.equal(c.drafts().A, 'first draft');
  });
}

test('旧标签的错会话事件或切页前未处理的回溯都不动当前历史', () => {
  const c = observer();
  const s = c.state;
  c.handlePayload('message', JSON.stringify({ type: 'session_rewound', session_id: 'B', seq: 30 }));
  c.flushEventBatch();
  assert.equal(s.lastSeqRef.current, 8);
  c.handlePayload('message', JSON.stringify({ type: 'session_rewound', session_id: 'A', seq: 9 }));
  s.activeSessionIdRef.current = 'B';
  c.flushEventBatch();
  assert.deepEqual(s.reloads, []);
  assert.equal(s.cached.last_seq, 8);
});

test('晚到的回溯快照只恢复草稿，不倒退已读到的下一轮消息与序号', async () => {
  const c = observer();
  const s = c.state;
  const request = c.render().handleRewindFromMessage('m1');
  const newer = { id: 'A', status: 'running', last_seq: 11, messages: [{ id: 'm2', role: 'user' }] };
  s.sessionDetailRef.current = newer;
  s.cacheDetail(newer);
  s.lastSeqRef.current = 11;
  s.setSessions = (update) => { s.summary = update([newer])[0]; };
  s.summary = newer;
  c.upload.resolve({ ok: true, session: { id: 'A', status: 'idle', last_seq: 8, messages: [] }, rewound_text: 'old' });
  await request;
  assert.equal(s.sessionDetailRef.current, newer);
  assert.equal(s.cached, newer);
  assert.equal(s.summary, newer);
  assert.equal(s.failedDraftsBySession.A[0].text, 'old');
});

test('正在压缩期间不提交回溯，不触碰已有草稿', async () => {
  const c = composer();
  c.state.historyEdit = { sid: 'A', kind: 'compact' };
  c.upload.resolve({});
  await c.handleRewindFromMessage('m1');
  assert.equal(c.state.uploadTarget, undefined);
  assert.equal(c.drafts().A, 'first draft');
});

test('A 粘贴长文，在上传返回前切换到 B，失败时只还原 A 的草稿', async () => {
  const c = composer();
  const paste = c.handleLargeTextPaste(longText);
  await flush();
  assert.equal(c.state.uploadingAttachment, true);
  c.state.activeSessionIdRef.current = 'B';
  c.upload.reject(new Error('offline'));
  await paste;
  assert.equal(c.drafts().B, 'other draft');
  assert.equal(c.drafts().A, 'first draft\n' + longText);
});

test('欢迎页粘贴触发创建会话，再切换到 B，上传失败只还原到新建会话', async () => {
  const c = composer();
  c.state.activeSessionIdRef.current = '';
  const paste = c.handleLargeTextPaste(longText);
  await flush();
  assert.equal(c.state.uploadTarget, '/api/agent/sessions/created/upload');
  c.state.activeSessionIdRef.current = 'B';
  c.upload.reject(new Error('offline'));
  await paste;
  assert.equal(c.drafts().created, longText);
  assert.equal(c.drafts().__welcome__, undefined);
  assert.equal(c.drafts().B, 'other draft');
});

test('读取 Markdown 文件头期间切换会话，仍向原会话上传附件', async () => {
  const c = composer();
  const header = Promise.withResolvers();
  const file = new File(['test note'], 'note.md', { type: 'text/markdown' });
  file.slice = () => ({ text: () => header.promise });
  const uploading = c.handleUploadAttachment(file);
  await flush();
  assert.equal(c.state.uploadTarget, undefined);
  c.state.activeSessionIdRef.current = 'B';
  header.resolve('test note');
  c.upload.resolve({ file: { name: 'note.md', path: 'uploads/note.md', is_image: false } });
  await uploading;
  assert.equal(c.state.uploadTarget, '/api/agent/sessions/A/upload');
  assert.equal(c.state.pendingUploadsBySession.A?.[0]?.path, 'uploads/note.md');
  assert.equal(c.state.pendingUploadsBySession.B, undefined);
});

test('上传未完成就发送，不可提前发出没有附件的正文', async () => {
  const c = composer();
  const paste = c.handleLargeTextPaste(longText);
  await flush();
  assert.equal(c.state.uploadingAttachment, true);
  const send = c.handleSendComposer();
  await flush();
  const sentBeforeUpload = c.sends.length;
  c.upload.resolve({ file: { name: 'note.txt', path: 'uploads/note.txt', is_image: false } });
  await Promise.all([paste, send]);
  assert.equal(sentBeforeUpload, 0);
  if (!c.sends.length) await c.render().handleSendComposer();
  assert.equal(c.sends.length, 1);
  assert.equal(c.sends[0].sid, 'A');
  assert.match(c.sends[0].text, /uploads\/note\.txt/);
  assert.match(c.sends[0].text, /first draft/);
  assert.equal(c.state.pendingUploadsBySession.A?.length ?? 0, 0);
});

test('切换未发草稿时正文和附件成组往返，不拼接也不提交', () => {
  const c = composer();
  const oldFile = { name: 'old.txt', path: 'uploads/old.txt' };
  const newFile = { name: 'new.txt', path: 'uploads/new.txt' };
  c.state.failedDraftsBySession.A = [{ text: 'saved draft', uploads: [oldFile] }];
  c.state.pendingUploadsBySession.A = [newFile];
  function check(active, file, saved, savedFile) {
    assert.equal(c.drafts().A, active);
    assert.equal(c.drafts().B, 'other draft');
    assert.equal(c.state.pendingUploadsBySession.A.length, 1);
    assert.equal(c.state.pendingUploadsBySession.A[0].path, file.path);
    const queue = c.state.failedDraftsBySession.A;
    assert.equal(queue.length, 1);
    assert.equal(queue[0].text, saved);
    assert.equal(queue[0].uploads.length, 1);
    assert.equal(queue[0].uploads[0].path, savedFile.path);
    assert.equal(c.sends.length, 0);
  }
  c.render().restoreSavedDraft();
  check('saved draft', oldFile, 'first draft', newFile);
  c.render().restoreSavedDraft();
  check('first draft', newFile, 'saved draft', oldFile);
});

test('发送请求失败时保留原文和等待期间键入的下一条草稿', async () => {
  const c = composer();
  const attachment = { name: 'note.txt', path: 'uploads/note.txt', subpath: 'uploads/note.txt' };
  c.state.pendingUploadsBySession.A = [attachment];
  const request = Promise.withResolvers();
  c.state.dispatchMessage = () => request.promise;
  const send = c.handleSendComposer();
  await flush();
  assert.equal(c.state.sending, true);
  c.setComposerText('second draft');
  request.reject(new Error('offline'));
  await send;
  assert.equal(c.drafts().A, 'second draft');
  assert.equal(c.drafts().B, 'other draft');
  assert.equal(c.state.failedDraftsBySession.A?.length, 1);
  const [failed] = c.state.failedDraftsBySession.A;
  assert.equal(failed.text, 'first draft');
  assert.equal(failed.uploads[0].path, attachment.path);
  assert.equal(c.state.pendingUploadsBySession.A?.length ?? 0, 0);
});

const draftModule = new Script(ts.transpileModule(
  readFileSync(new URL('../src/lib/agentDrafts.ts', import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
).outputText);

function draftStorage() {
  const storage = new Map();
  const memory = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  return { memory, storage };
}

function draftTab(localStorage, sessionStorage) {
  const cache = new Map();
  const exports = {};
  draftModule.runInNewContext({
    exports, localStorage, sessionStorage,
    require(name) {
      assert.equal(name, './cache');
      return {
        getViewCache: (key) => cache.get(key) ?? null,
        setViewCache: (key, value) => cache.set(key, value),
      };
    },
  });
  return exports;
}

function refreshDrafts(drafts) {
  const { memory, storage } = draftStorage();
  draftTab(memory).saveAgentDrafts(drafts);
  // 刷新后仅 localStorage 保留，模块状态和内存缓存均不复用。
  const restored = draftTab(memory).loadAgentDrafts();
  assert.doesNotMatch([...storage.values()].join(''), /blob:preview|payload-not-for-storage/);
  return restored;
}

function attachment(name) {
  return {
    name, path: 'uploads/' + name, subpath: 'uploads/' + name, size_bytes: 12,
    url: 'blob:preview-' + name, content: 'payload-not-for-storage',
  };
}

test('两个标签在同一会话编辑，回溯与刷新不覆盖对方的文字或附件', () => {
  const shared = draftStorage();
  const left = draftStorage();
  const right = draftStorage();
  const a = draftTab(shared.memory, left.memory);
  const b = draftTab(shared.memory, right.memory);
  a.loadAgentDrafts();
  b.loadAgentDrafts();
  b.saveAgentDrafts({ composer: { A: 'local unsent' }, uploads: { A: [attachment('B.txt')] } });
  a.saveAgentDrafts({ composer: { A: 'rewound' }, uploads: { A: [attachment('A.txt')] } });
  const reloadB = draftTab(shared.memory, right.memory);
  const rightState = reloadB.loadAgentDrafts();
  assert.equal(rightState.composer.A, 'local unsent');
  assert.equal(rightState.uploads.A[0].name, 'B.txt');
  reloadB.saveAgentDrafts(rightState);
  const reloadA = draftTab(shared.memory, left.memory).loadAgentDrafts();
  assert.equal(reloadA.composer.A, 'rewound');
  assert.equal(reloadA.uploads.A[0].name, 'A.txt');
  assert.equal(draftTab(shared.memory).loadAgentDrafts().composer.A, 'rewound');
  for (const s of [left, right, shared]) assert.doesNotMatch([...s.storage.values()].join(''), /blob:preview|payload-not-for-storage/);
});

test('不同会话的改动可在新标签同时找回，主动清空只影响当前会话', () => {
  const local = draftStorage().memory;
  const tab = draftStorage().memory;
  const a = draftTab(local, tab);
  const b = draftTab(local, draftStorage().memory);
  a.loadAgentDrafts();
  b.loadAgentDrafts();
  a.saveAgentDrafts({ composer: { A: 'alpha' } });
  b.saveAgentDrafts({ composer: { B: 'beta' } });
  const both = draftTab(local).loadAgentDrafts();
  assert.equal(both.composer.A, 'alpha');
  assert.equal(both.composer.B, 'beta');
  a.saveAgentDrafts({ composer: {} });
  assert.equal(draftTab(local).loadAgentDrafts().composer.B, 'beta');
  b.saveAgentDrafts({ composer: { A: 'new alpha', B: 'beta' } });
  assert.equal(draftTab(local, tab).loadAgentDrafts().composer.A, undefined);
});

for (const sideFirst of [false, true]) {
  test('同会话旁路草稿和主输入互不清除，旁路先写：' + sideFirst, () => {
    const shared = draftStorage().memory;
    const a = draftTab(shared, draftStorage().memory);
    const b = draftTab(shared, draftStorage().memory);
    a.loadAgentDrafts();
    b.loadAgentDrafts();
    const saveSide = () => a.saveAgentDrafts({ btw: { A: 'aside' } });
    const saveMain = () => b.saveAgentDrafts({
      composer: { A: 'question' }, uploads: { A: [attachment('source.txt')] },
      saved: { A: [{ text: 'older', uploads: [] }] },
    });
    for (const save of sideFirst ? [saveSide, saveMain] : [saveMain, saveSide]) save();
    const both = draftTab(shared).loadAgentDrafts();
    assert.equal(both.composer.A, 'question');
    assert.equal(both.uploads.A[0].name, 'source.txt');
    assert.equal(both.saved.A[0].text, 'older');
    assert.equal(both.btw.A, 'aside');
    a.saveAgentDrafts({});
    const cleared = draftTab(shared).loadAgentDrafts();
    assert.equal(cleared.btw.A, undefined);
    assert.equal(cleared.composer.A, 'question');
  });
}

test('已损坏的共享草稿不被覆盖，当前标签刷新仍可找回自己的新稿', () => {
  const local = draftStorage().memory;
  const tab = draftStorage().memory;
  local.setItem('ar_agent_drafts_v1', '{');
  const page = draftTab(local, tab);
  page.loadAgentDrafts();
  page.saveAgentDrafts({ composer: { A: 'next draft' } });
  assert.equal(local.getItem('ar_agent_drafts_v1'), '{');
  assert.equal(draftTab(local, tab).loadAgentDrafts().composer.A, 'next draft');
});

test('草稿数量超出本地缓存预算时，不能剩下缺失正文或附件的半份草稿', () => {
  for (const field of ['uploads', 'composer']) {
    const state = {
      composer: { A: 'paired', __welcome__: 'keep' },
      uploads: { A: [attachment('paired.txt')], __welcome__: [attachment('welcome.txt')] },
    };
    for (let i = 0; i < 82; i++) {
      state[field]['s' + i] = field === 'uploads' ? [attachment('only.txt')] : 'only';
    }
    const loaded = refreshDrafts(state);
    assert.equal(Boolean(loaded.composer.A), Boolean(loaded.uploads.A));
    assert.equal(loaded.composer.__welcome__, 'keep');
    assert.equal(loaded.uploads.__welcome__[0].name, 'welcome.txt');
    assert.ok(loaded[field].s81);
  }
});

test('切换草稿后刷新，发送当前正文时只携带对应文件，另一组仍可恢复', async () => {
  const c = composer();
  c.state.pendingUploadsBySession.A = [attachment('first.txt')];
  c.state.failedDraftsBySession.A = [{ text: 'second draft', uploads: [attachment('second.txt')] }];
  c.render().restoreSavedDraft();
  const stored = refreshDrafts({
    composer: c.drafts(), btw: {}, meta: {},
    uploads: c.state.pendingUploadsBySession, saved: c.state.failedDraftsBySession,
  });
  const fresh = composer();
  fresh.state.composerBySessionRef.current = stored.composer;
  fresh.state.pendingUploadsBySession = stored.uploads;
  fresh.state.failedDraftsBySession = stored.saved;
  assert.equal(stored.uploads?.A?.[0]?.subpath, 'uploads/second.txt');
  assert.equal(stored.saved.A[0].uploads[0].subpath, 'uploads/first.txt');
  await fresh.render().handleSendComposer();
  assert.equal(fresh.sends.length, 1);
  assert.match(fresh.sends[0].text, /uploads\/second\.txt/);
  assert.match(fresh.sends[0].text, /second draft/);
  assert.doesNotMatch(fresh.sends[0].text, /first/);
  fresh.render().restoreSavedDraft();
  assert.equal(fresh.drafts().A, 'first draft');
  assert.equal(fresh.state.pendingUploadsBySession.A[0].name, 'first.txt');
});

test('只有待发附件也能跨刷新保留，且不同会话互不覆盖', () => {
  const stored = refreshDrafts({
    composer: {}, btw: {}, meta: {},
    uploads: { A: [attachment('a.txt')], B: [attachment('b.txt')] },
  });
  assert.equal(stored.uploads?.A?.[0]?.name, 'a.txt');
  assert.equal(stored.uploads?.B?.[0]?.name, 'b.txt');
});

/* ---------- Phase-3 Audit Behavioral Regressions (#01, #06, #07, #08, #09, #11, #12) ---------- */

test('#01 续跑按钮不携带暂存附件且不清空草稿（普通续跑、压缩期间打字、请求失败均保留）', async () => {
  // 1) 普通续跑：保留已有草稿和暂存附件，发出消息仅含续跑提示词
  const c1 = composer();
  c1.state.pendingUploadsBySession.A = [attachment('staged.log')];
  c1.state.draftMetaBySessionRef.current = { A: { targetUrl: 'https://example.invalid/keep' } };
  await c1.render().handleResumeAction({
    id: 'continue_next_round',
    labelZh: '继续跑下一轮',
    labelEn: 'Continue',
    prompt: '继续上一轮未完成的步骤',
  });
  assert.equal(c1.sends.length, 1);
  assert.equal(c1.sends[0].text, '继续上一轮未完成的步骤');
  assert.doesNotMatch(c1.sends[0].text, /staged\.log/);
  assert.equal(c1.drafts().A, 'first draft');
  assert.equal(c1.state.pendingUploadsBySession.A?.length, 1);
  assert.equal(c1.state.pendingUploadsBySession.A[0].name, 'staged.log');

  // 2) 压缩后续跑 + 压缩等待期间用户继续打字：压缩完成后发送续跑词不清空新打字草稿与附件
  const c2 = composer();
  const compactGate = Promise.withResolvers();
  c2.state.pendingUploadsBySession.A = [attachment('keep_after_compact.har')];
  c2.state.handleCompactSession = () => compactGate.promise;
  const resuming = c2.render().handleResumeAction({
    id: 'compact_and_resume',
    labelZh: '先压缩再续跑',
    labelEn: 'Compact & resume',
    prompt: '上下文已压缩，请继续',
    compact: true,
  });
  await flush();
  c2.setComposerText('typed while compacting');
  compactGate.resolve(true);
  await resuming;
  assert.equal(c2.sends.length, 1);
  assert.equal(c2.sends[0].text, '上下文已压缩，请继续');
  assert.equal(c2.drafts().A, 'typed while compacting');
  assert.equal(c2.state.pendingUploadsBySession.A?.[0]?.name, 'keep_after_compact.har');

  // 3) 续跑请求失败：保留原草稿与附件，不把续跑提示词塞进 failedDraftsBySession
  const c3 = composer();
  const notices = [];
  c3.state.push = (text, kind) => notices.push({ text, kind });
  c3.state.pendingUploadsBySession.A = [attachment('keep_on_err.txt')];
  c3.state.dispatchMessage = async () => { throw new Error('network failed'); };
  await c3.render().handleResumeAction({
    id: 'continue_next_round',
    labelZh: '继续跑下一轮',
    labelEn: 'Continue',
    prompt: '继续上一轮',
  });
  assert.equal(c3.drafts().A, 'first draft');
  assert.equal(c3.state.pendingUploadsBySession.A?.[0]?.name, 'keep_on_err.txt');
  assert.equal(c3.state.failedDraftsBySession.A, undefined);
  assert.equal(notices.some((n) => n.kind === 'error'), true);
});

test('#06 重选同一渠道无操作，保留独立模型与思考强度；真正切渠道正常发 PATCH', async () => {
  const patches = [];
  const state = {
    FOLLOW_GLOBAL_VALUE: '__follow_global__',
    activeSessionIdRef: { current: 'S1' },
    selectedProfileIdRef: { current: 'prov_a' },
    selectedModelOverrideRef: { current: 'custom/model-x' },
    selectedReasoningEffortRef: { current: 'high' },
    detailCacheRef: { current: { S1: { id: 'S1', llm_profile_id: 'prov_a', llm_model: 'custom/model-x', llm_reasoning_effort: 'high' } } },
    sessions: [{ id: 'S1', llm_profile_id: 'prov_a', llm_model: 'custom/model-x', llm_reasoning_effort: 'high' }],
    detail: { id: 'S1', llm_profile_id: 'prov_a', llm_model: 'custom/model-x', llm_reasoning_effort: 'high' },
    useCallback: (fn) => fn,
    normalizeSessionReasoningEffort: (v) => String(v || ''),
    tr: (zh) => zh,
    push() {},
    cacheDetail(d) { state.detailCacheRef.current[d.id] = d; },
    setSelectedProfileId(v) { state.selectedProfileIdRef.current = v; },
    setSelectedModelOverride(v) { state.selectedModelOverrideRef.current = v; },
    setSelectedReasoningEffort(v) { state.selectedReasoningEffortRef.current = v; },
    setSessionDetail(fn) { state.detail = typeof fn === 'function' ? fn(state.detail) : fn; },
    setSessions(fn) { state.sessions = typeof fn === 'function' ? fn(state.sessions) : fn; },
    sessionLlmPatchQueueRef: {
      current: mobileHelpers.createSessionLlmPatchQueue(async (sid, payload) => {
        patches.push({ sid, payload });
      }),
    },
  };
  const { handleSelectSessionProfile } = profileScript.runInNewContext(state);

  // 重选当前已选渠道：不发请求，模型与思考档位原封不动
  handleSelectSessionProfile('prov_a');
  await flush();
  assert.equal(patches.length, 0);
  assert.equal(state.selectedModelOverrideRef.current, 'custom/model-x');
  assert.equal(state.selectedReasoningEffortRef.current, 'high');

  // 切换到新渠道 prov_b：重置独立模型与思考档位并落盘 PATCH
  handleSelectSessionProfile('prov_b');
  await flush();
  assert.equal(patches.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(patches[0])), {
    sid: 'S1',
    payload: { llm_profile_id: 'prov_b', llm_model: '', llm_reasoning_effort: '' },
  });
  assert.equal(state.selectedProfileIdRef.current, 'prov_b');
  assert.equal(state.selectedModelOverrideRef.current, '');
  assert.equal(state.selectedReasoningEffortRef.current, '');
});

test('#07 连续切渠道 A->B->C：旧失败不回滚新成功；两次都成功但乱序时服务端最终必为 C', async () => {
  // 场景 1：B 失败、C 成功 -> UI、详情、列表、缓存与服务端全部保持 C
  {
    const reqB = Promise.withResolvers();
    const reqC = Promise.withResolvers();
    const serverWrites = [];
    const notices = [];
    const state = {
      FOLLOW_GLOBAL_VALUE: '__follow_global__',
      activeSessionIdRef: { current: 'S1' },
      selectedProfileIdRef: { current: 'prov_a' },
      selectedModelOverrideRef: { current: '' },
      selectedReasoningEffortRef: { current: '' },
      detailCacheRef: { current: { S1: { id: 'S1', llm_profile_id: 'prov_a', llm_model: '', llm_reasoning_effort: '' } } },
      sessions: [{ id: 'S1', llm_profile_id: 'prov_a', llm_model: '', llm_reasoning_effort: '' }],
      detail: { id: 'S1', llm_profile_id: 'prov_a', llm_model: '', llm_reasoning_effort: '' },
      useCallback: (fn) => fn,
      normalizeSessionReasoningEffort: (v) => String(v || ''),
      tr: (zh) => zh,
      push(msg, kind) { notices.push({ msg, kind }); },
      cacheDetail(d) { state.detailCacheRef.current[d.id] = d; },
      setSelectedProfileId(v) { state.selectedProfileIdRef.current = v; },
      setSelectedModelOverride(v) { state.selectedModelOverrideRef.current = v; },
      setSelectedReasoningEffort(v) { state.selectedReasoningEffortRef.current = v; },
      setSessionDetail(fn) { state.detail = typeof fn === 'function' ? fn(state.detail) : fn; },
      setSessions(fn) { state.sessions = typeof fn === 'function' ? fn(state.sessions) : fn; },
      sessionLlmPatchQueueRef: {
        current: mobileHelpers.createSessionLlmPatchQueue(async (_sid, payload) => {
          if (payload.llm_profile_id === 'prov_b') return reqB.promise;
          await reqC.promise;
          serverWrites.push(payload.llm_profile_id);
        }),
      },
    };
    const { handleSelectSessionProfile } = profileScript.runInNewContext(state);
    handleSelectSessionProfile('prov_b');
    handleSelectSessionProfile('prov_c');
    assert.equal(state.selectedProfileIdRef.current, 'prov_c');

    reqB.reject(new Error('B failed late'));
    await flush();
    // B 失败绝不能把 C 回滚回 A
    assert.equal(state.selectedProfileIdRef.current, 'prov_c');
    assert.equal(state.detail.llm_profile_id, 'prov_c');
    assert.equal(state.detailCacheRef.current.S1.llm_profile_id, 'prov_c');
    assert.equal(notices.length, 0);

    reqC.resolve({ ok: true });
    await flush();
    assert.deepEqual(serverWrites, ['prov_c']);
    assert.equal(state.selectedProfileIdRef.current, 'prov_c');
    assert.equal(state.sessions[0].llm_profile_id, 'prov_c');
  }

  // 场景 2：B 与 C 都成功且 B 慢于 C -> 串行队列确保服务端写入严格为 [B, C]，刷新后仍为最后选择 C
  {
    const reqB = Promise.withResolvers();
    const serverHistory = [];
    let serverDbProfile = 'prov_a';
    const queue = mobileHelpers.createSessionLlmPatchQueue(async (_sid, payload) => {
      if (payload.llm_profile_id === 'prov_b') {
        await reqB.promise;
      }
      serverHistory.push(payload.llm_profile_id);
      serverDbProfile = payload.llm_profile_id;
    });
    const state = {
      FOLLOW_GLOBAL_VALUE: '__follow_global__',
      activeSessionIdRef: { current: 'S1' },
      selectedProfileIdRef: { current: 'prov_a' },
      selectedModelOverrideRef: { current: '' },
      selectedReasoningEffortRef: { current: '' },
      detailCacheRef: { current: { S1: { id: 'S1', llm_profile_id: 'prov_a', llm_model: '', llm_reasoning_effort: '' } } },
      sessions: [{ id: 'S1', llm_profile_id: 'prov_a', llm_model: '', llm_reasoning_effort: '' }],
      detail: { id: 'S1', llm_profile_id: 'prov_a', llm_model: '', llm_reasoning_effort: '' },
      useCallback: (fn) => fn,
      normalizeSessionReasoningEffort: (v) => String(v || ''),
      tr: (zh) => zh,
      push() {},
      cacheDetail(d) { state.detailCacheRef.current[d.id] = d; },
      setSelectedProfileId(v) { state.selectedProfileIdRef.current = v; },
      setSelectedModelOverride(v) { state.selectedModelOverrideRef.current = v; },
      setSelectedReasoningEffort(v) { state.selectedReasoningEffortRef.current = v; },
      setSessionDetail(fn) { state.detail = typeof fn === 'function' ? fn(state.detail) : fn; },
      setSessions(fn) { state.sessions = typeof fn === 'function' ? fn(state.sessions) : fn; },
      sessionLlmPatchQueueRef: { current: queue },
    };
    const { handleSelectSessionProfile } = profileScript.runInNewContext(state);
    handleSelectSessionProfile('prov_b');
    handleSelectSessionProfile('prov_c');
    // 在 B 未返回前，C 不会抢跑写入服务端
    assert.deepEqual(serverHistory, []);
    reqB.resolve();
    await flush();
    await flush();
    assert.deepEqual(serverHistory, ['prov_b', 'prov_c']);
    assert.equal(serverDbProfile, 'prov_c');
    assert.equal(state.detail.llm_profile_id, 'prov_c');
  }

  // 场景 3：混合操作（pinned model B 在途 -> 切渠道 C -> 改思考档位 high）：保留完整最终意图 (C, '', high) 且释放忙标志
  {
    const reqB = Promise.withResolvers();
    const reqFinal = Promise.withResolvers();
    const sentPayloads = [];
    let switchingBusy = false;
    let reasoningBusy = false;
    const state = {
      FOLLOW_GLOBAL_VALUE: '__follow_global__',
      isEn: false,
      t: (zh) => zh,
      tr: (zh) => zh,
      activeSessionIdRef: { current: 'S1' },
      selectedProfileIdRef: { current: 'prov_a' },
      selectedModelOverrideRef: { current: '' },
      selectedReasoningEffortRef: { current: '' },
      switchingPinnedModelCountRef: { current: 0 },
      savingReasoningEffortCountRef: { current: 0 },
      detailCacheRef: { current: { S1: { id: 'S1', llm_profile_id: 'prov_a', llm_model: '', llm_reasoning_effort: '' } } },
      sessionDetailRef: { current: { id: 'S1', llm_profile_id: 'prov_a', llm_model: '', llm_reasoning_effort: '' } },
      sessions: [{ id: 'S1', llm_profile_id: 'prov_a', llm_model: '', llm_reasoning_effort: '' }],
      detail: { id: 'S1', llm_profile_id: 'prov_a', llm_model: '', llm_reasoning_effort: '' },
      useCallback: (fn) => fn,
      normalizeSessionReasoningEffort: (v) => String(v || ''),
      resolveModelContextK: () => null,
      formatContextWindowLabel: () => '',
      push() {},
      cacheDetail(d) { state.detailCacheRef.current[d.id] = d; },
      setSelectedProfileId(v) { state.selectedProfileIdRef.current = v; },
      setSelectedModelOverride(v) { state.selectedModelOverrideRef.current = v; },
      setSelectedReasoningEffort(v) { state.selectedReasoningEffortRef.current = v; },
      setSwitchingPinnedModel(v) { switchingBusy = v; },
      setSavingReasoningEffort(v) { reasoningBusy = v; },
      setSessionDetail(fn) {
        state.detail = typeof fn === 'function' ? fn(state.detail) : fn;
        state.sessionDetailRef.current = state.detail;
      },
      setSessions(fn) { state.sessions = typeof fn === 'function' ? fn(state.sessions) : fn; },
      sessionLlmPatchQueueRef: {
        current: mobileHelpers.createSessionLlmPatchQueue(async (_sid, payload) => {
          sentPayloads.push({ ...payload });
          if (sentPayloads.length === 1) return reqB.promise;
          return reqFinal.promise;
        }),
      },
    };
    const fns = profileScript.runInNewContext(state);
    await fns.handleQuickSwitchPinnedModel({ id: 'prov_b', model: 'model-b-default' }, 'model-b-1');
    assert.equal(switchingBusy, true);
    assert.equal(sentPayloads.length, 1);

    // B 尚未返回时连续切渠道 C + 改思考档位 high
    fns.handleSelectSessionProfile('prov_c');
    await fns.handleChangeSessionReasoningEffort('high');
    assert.equal(reasoningBusy, true);
    assert.equal(state.selectedProfileIdRef.current, 'prov_c');
    assert.equal(state.selectedReasoningEffortRef.current, 'high');

    // B 返回后：模型切换忙状态必须解除，思考档位忙状态仍保持，第二笔请求必须带完整 C + high 意图
    reqB.resolve({ ok: true });
    await flush();
    await flush();
    assert.equal(switchingBusy, false, 'superseded pinned model job must release switchingPinnedModel');
    assert.equal(reasoningBusy, true, 'newer reasoning job must still be busy while in flight');
    assert.equal(sentPayloads.length, 2);
    assert.equal(sentPayloads[1].llm_profile_id, 'prov_c', 'mixed ops must NOT drop channel switch C');
    assert.equal(sentPayloads[1].llm_model, '__follow_profile__');
    assert.equal(sentPayloads[1].llm_reasoning_effort, 'high');

    reqFinal.resolve({ ok: true });
    await flush();
    assert.equal(reasoningBusy, false);
    assert.equal(state.detail.llm_profile_id, 'prov_c');
    assert.equal(state.detail.llm_model, '');
    assert.equal(state.detail.llm_reasoning_effort, 'high');
  }

  // 场景 4：连续两次模型切换 B1 -> B2，B1 完成时绝不能提前解除 B2 的忙状态
  {
    const req1 = Promise.withResolvers();
    const req2 = Promise.withResolvers();
    let callIdx = 0;
    let switchingBusy = false;
    const state = {
      FOLLOW_GLOBAL_VALUE: '__follow_global__',
      isEn: false,
      t: (zh) => zh,
      tr: (zh) => zh,
      activeSessionIdRef: { current: 'S1' },
      selectedProfileIdRef: { current: 'prov_a' },
      selectedModelOverrideRef: { current: '' },
      selectedReasoningEffortRef: { current: '' },
      switchingPinnedModelCountRef: { current: 0 },
      savingReasoningEffortCountRef: { current: 0 },
      detailCacheRef: { current: { S1: { id: 'S1', llm_profile_id: 'prov_a', llm_model: '', llm_reasoning_effort: '' } } },
      sessionDetailRef: { current: { id: 'S1', llm_profile_id: 'prov_a', llm_model: '', llm_reasoning_effort: '' } },
      sessions: [{ id: 'S1', llm_profile_id: 'prov_a', llm_model: '', llm_reasoning_effort: '' }],
      detail: { id: 'S1', llm_profile_id: 'prov_a', llm_model: '', llm_reasoning_effort: '' },
      useCallback: (fn) => fn,
      normalizeSessionReasoningEffort: (v) => String(v || ''),
      resolveModelContextK: () => null,
      formatContextWindowLabel: () => '',
      push() {},
      cacheDetail(d) { state.detailCacheRef.current[d.id] = d; },
      setSelectedProfileId(v) { state.selectedProfileIdRef.current = v; },
      setSelectedModelOverride(v) { state.selectedModelOverrideRef.current = v; },
      setSelectedReasoningEffort(v) { state.selectedReasoningEffortRef.current = v; },
      setSwitchingPinnedModel(v) { switchingBusy = v; },
      setSavingReasoningEffort() {},
      setSessionDetail(fn) {
        state.detail = typeof fn === 'function' ? fn(state.detail) : fn;
        state.sessionDetailRef.current = state.detail;
      },
      setSessions(fn) { state.sessions = typeof fn === 'function' ? fn(state.sessions) : fn; },
      sessionLlmPatchQueueRef: {
        current: mobileHelpers.createSessionLlmPatchQueue(async () => (++callIdx === 1 ? req1.promise : req2.promise)),
      },
    };
    const fns = profileScript.runInNewContext(state);
    await fns.handleQuickSwitchPinnedModel({ id: 'prov_a', model: 'm0' }, 'm1');
    await fns.handleQuickSwitchPinnedModel({ id: 'prov_a', model: 'm0' }, 'm2');
    assert.equal(switchingBusy, true);
    req1.resolve({ ok: true });
    await flush();
    assert.equal(switchingBusy, true, 'finishing B1 must NOT clear busy flag while B2 is pending/in-flight');
    req2.reject(new Error('m2 failed'));
    await flush();
    assert.equal(switchingBusy, false);
    assert.equal(state.detail.llm_model, 'm1', 'failed B2 rolls back to last server-confirmed m1');
  }

  // 场景 5（#07 补齐）：旧详情刷新先读到 A，随后切到 B；以及先切 B 在途期间开始刷新再由 B 先成功；且保存完成后新发起的刷新正常采纳服务端更新
  for (const order of [
    'detail_before_patch',
    'detail_after_patch',
    'switch_first_refresh_during_inflight_then_patch_succeeds',
    'control_refresh_then_switch',
  ]) {
    const detailReq = Promise.withResolvers();
    const patchReq = Promise.withResolvers();
    const c = observer();
    const s = c.state;
    const initDetail = {
      id: 'S1',
      status: 'idle',
      last_seq: 5,
      steps_count: 3,
      llm_profile_id: 'prov_a',
      llm_model: '',
      llm_reasoning_effort: '',
      messages: [{ id: 'm1', role: 'user', content: 'old' }],
    };
    s.activeSessionIdRef.current = 'S1';
    s.sessionDetailRef.current = initDetail;
    s.detailCacheRef.current = { S1: initDetail };
    s.sessions = [{ id: 'S1', last_seq: 5, llm_profile_id: 'prov_a', llm_model: '', llm_reasoning_effort: '' }];
    s.FOLLOW_GLOBAL_VALUE = '__follow_global__';
    s.selectedProfileIdRef = { current: 'prov_a' };
    s.selectedModelOverrideRef = { current: '' };
    s.selectedReasoningEffortRef = { current: '' };
    s.setSelectedProfileId = (v) => { s.selectedProfileIdRef.current = v; };
    s.setSelectedModelOverride = (v) => { s.selectedModelOverrideRef.current = v; };
    s.setSelectedReasoningEffort = (v) => { s.selectedReasoningEffortRef.current = v; };
    s.setSessions = (fn) => { s.sessions = typeof fn === 'function' ? fn(s.sessions) : fn; };
    s.sessionLlmPatchQueueRef = {
      current: mobileHelpers.createSessionLlmPatchQueue(async () => patchReq.promise),
    };
    let nextReadPromise = detailReq.promise;
    s.apiFetch = async () => nextReadPromise;

    const { read } = detailScript.runInNewContext(s);
    const { handleSelectSessionProfile } = profileScript.runInNewContext(s);

    const staleDetailPayload = {
      session: {
        ...initDetail,
        last_seq: 8,
        steps_count: 9,
        llm_profile_id: 'prov_a',
        messages: [
          { id: 'm1', role: 'user', content: 'old' },
          { id: 'm2', role: 'assistant', content: 'fresh answer from server' },
        ],
      },
    };

    if (order === 'control_refresh_then_switch') {
      const pRead = read('S1', false);
      detailReq.resolve(staleDetailPayload);
      await pRead;
      assert.equal(s.sessionDetailRef.current.llm_profile_id, 'prov_a');
      handleSelectSessionProfile('prov_b');
      patchReq.resolve({ ok: true });
      await flush();
      assert.equal(s.sessionDetailRef.current.llm_profile_id, 'prov_b');
      assert.equal(s.detailCacheRef.current.S1.llm_profile_id, 'prov_b');
      assert.equal(s.sessions[0].llm_profile_id, 'prov_b');
      assert.equal(s.selectedProfileIdRef.current, 'prov_b');
    } else if (order === 'detail_before_patch') {
      const pRead = read('S1', false);
      handleSelectSessionProfile('prov_b');
      // 旧详情在 B 保存成功前返回 -> 保留新消息与 steps_count，但配置保持 B
      detailReq.resolve(staleDetailPayload);
      await pRead;
      assert.equal(s.sessionDetailRef.current.llm_profile_id, 'prov_b');
      assert.equal(s.detailCacheRef.current.S1.llm_profile_id, 'prov_b');
      assert.equal(s.sessions[0].llm_profile_id, 'prov_b');
      assert.equal(s.sessionDetailRef.current.messages.length, 2);
      assert.equal(s.sessionDetailRef.current.steps_count, 9);
      patchReq.resolve({ ok: true });
      await flush();
      assert.equal(s.sessionDetailRef.current.llm_profile_id, 'prov_b');
      assert.equal(s.detailCacheRef.current.S1.llm_profile_id, 'prov_b');
    } else if (order === 'switch_first_refresh_during_inflight_then_patch_succeeds') {
      // 先切 B 使保存在途 -> 保存尚未完成时发起详情刷新（服务端读到 A）-> B 先保存成功 -> 读到 A 的详情后返回
      handleSelectSessionProfile('prov_b');
      const pRead = read('S1', false);
      patchReq.resolve({ ok: true });
      await flush();
      detailReq.resolve(staleDetailPayload);
      await pRead;
      assert.equal(s.sessionDetailRef.current.llm_profile_id, 'prov_b');
      assert.equal(s.detailCacheRef.current.S1.llm_profile_id, 'prov_b');
      assert.equal(s.sessions[0].llm_profile_id, 'prov_b');
      assert.equal(s.sessionDetailRef.current.messages.length, 2);
      assert.equal(s.sessionDetailRef.current.steps_count, 9);

      // 保存完成后新发起的有效刷新不得被永久屏蔽（服务端已切为 prov_d）
      nextReadPromise = Promise.resolve({
        session: {
          ...initDetail,
          last_seq: 12,
          steps_count: 12,
          llm_profile_id: 'prov_d',
          messages: [
            { id: 'm1', role: 'user', content: 'old' },
            { id: 'm2', role: 'assistant', content: 'fresh answer from server' },
            { id: 'm3', role: 'assistant', content: 'later turn' },
          ],
        },
      });
      await read('S1', false);
      assert.equal(s.sessionDetailRef.current.llm_profile_id, 'prov_d');
      assert.equal(s.detailCacheRef.current.S1.llm_profile_id, 'prov_d');
      assert.equal(s.sessions[0].llm_profile_id, 'prov_d');
      assert.equal(s.sessionDetailRef.current.messages.length, 3);
    } else {
      const pRead = read('S1', false);
      handleSelectSessionProfile('prov_b');
      // B 先保存成功，旧详情后返回 -> 仍保持 B 且保留合法新消息与统计
      patchReq.resolve({ ok: true });
      await flush();
      detailReq.resolve(staleDetailPayload);
      await pRead;
      assert.equal(s.sessionDetailRef.current.llm_profile_id, 'prov_b');
      assert.equal(s.detailCacheRef.current.S1.llm_profile_id, 'prov_b');
      assert.equal(s.sessions[0].llm_profile_id, 'prov_b');
      assert.equal(s.sessionDetailRef.current.messages.length, 2);
      assert.equal(s.sessionDetailRef.current.steps_count, 9);
    }
  }
});

test('#08 未缓存运行中会话首载详情期间排队，正确落地详情并解除加载中，切会话不串入', async () => {
  const c = observer();
  const s = c.state;
  const detailReq = Promise.withResolvers();
  const queueReq = Promise.withResolvers();
  s.activeSessionIdRef.current = 'R1';
  s.sessionDetailRef.current = null;
  s.detailCacheRef.current = {};
  s.isBusyRef.current = true;
  s.sseStateRef = { current: 'connected' };
  s.stoppedIdsGuardRef = { current: new Map() };
  s.detailLoading = false;
  s.setDetailLoading = (v) => { s.detailLoading = v; };
  s.apiFetch = (url, opts) => {
    if (opts?.method === 'POST') return queueReq.promise;
    return detailReq.promise;
  };
  const { read } = detailScript.runInNewContext(s);
  const dispatchMessage = dispatchScript.runInNewContext(s);

  const loadingP = read('R1', false);
  assert.equal(s.detailLoading, true);

  const queuingP = dispatchMessage('R1', 'follow up task', { mode: 'queue' });
  queueReq.resolve({
    ok: true,
    queued: true,
    queued_messages: [{ id: 'q1', content: 'follow up task' }],
    session: {
      id: 'R1',
      status: 'running',
      last_seq: 12,
      messages: [{ id: 'm1', role: 'user', content: 'first' }],
      queued_messages: [{ id: 'q1', content: 'follow up task' }],
    },
  });
  await queuingP;
  assert.equal(s.detailLoading, false);
  assert.equal(s.sessionDetailRef.current?.id, 'R1');
  assert.equal(s.sessionDetailRef.current?.messages?.length, 1);
  assert.equal(s.sessionDetailRef.current?.queued_messages?.length, 1);

  // 延迟的首次详情响应到达后不得卡回加载中，也不得回退队列
  detailReq.resolve({
    session: { id: 'R1', status: 'running', last_seq: 11, messages: [{ id: 'm1', role: 'user', content: 'first' }] },
  });
  await loadingP;
  assert.equal(s.detailLoading, false);
  assert.equal(s.sessionDetailRef.current?.queued_messages?.length, 1);
});

test('#09 远端 session_deleted 清理活动详情、缓存、流槽与本会话草稿，不误删其他会话草稿', () => {
  const aborted = [];
  const clearedTails = [];
  const revoked = [];
  const notices = [];
  const deletedCached = [];
  let resetLiveCount = 0;
  let activeSid = 'A';
  let detail = { id: 'A', status: 'idle', messages: [] };
  let sessions = [{ id: 'A', title: 'S-A' }, { id: 'B', title: 'S-B' }];
  const deferredSessionUpdaters = [];
  let composerBySession = { A: 'draft A', B: 'draft B' };
  let btwDraftBySession = { A: 'btw A', B: 'btw B' };
  let pendingUploads = { A: [attachment('a.txt')], B: [attachment('b.txt')] };
  const state = {
    useCallback: (fn) => fn,
    tr: (zh) => zh,
    sessionsRef: { get current() { return sessions; }, set current(v) { sessions = v; } },
    deletedSessionIdsRef: { current: new Set() },
    rewindFloorRef: { current: new Map([['A', 5]]) },
    prefetchInFlightRef: { current: new Map([['A', {}]]) },
    sideClearGenBySessionRef: { current: new Map() },
    sideClearedEventCountBySessionRef: { current: new Map() },
    verifyingMissingSessionRef: { current: new Set() },
    sessionLlmPatchQueueRef: { current: { clear() {} } },
    renamingSessionIdRef: { current: 'A' },
    btwStreamsRef: { current: new Map([['A', { clearing: false, manualStop: false, abort: { abort: () => aborted.push('A') } }]]) },
    pendingUploadsBySessionRef: { get current() { return pendingUploads; } },
    failedDraftsBySessionRef: { current: { A: [{ text: 'f', uploads: [] }], B: [{ text: 'keep', uploads: [] }] } },
    btwPendingImagesBySessionRef: { current: { A: [attachment('imgA.png')], B: [attachment('imgB.png')] } },
    detailCacheRef: { current: { A: detail, B: { id: 'B', messages: [] } } },
    activeSessionIdRef: { get current() { return activeSid; }, set current(v) { activeSid = v; } },
    sessionDetailRef: { get current() { return detail; }, set current(v) { detail = v; } },
    detailFetchSeqRef: { current: 1 },
    inFlightDetailReqRef: { current: { sid: 'A', reqId: 1 } },
    lastRealSessionIdRef: { current: 'A' },
    closeHistoryPreview() {},
    setRenamingSessionId() {},
    setRenameDraft() {},
    setRenameSaving() {},
    clearBtwFlushTimerForSession() {},
    setBtwStreamingSlot() {},
    clearToolTail: (sid) => clearedTails.push(sid),
    setToolTailCollapsedBySession() {},
    revokePreviewPaths: (paths) => revoked.push(...paths),
    setFailedDraftsBySession(fn) { state.failedDraftsBySessionRef.current = fn(state.failedDraftsBySessionRef.current); },
    setComposerBySession(fn) { composerBySession = fn(composerBySession); },
    setDraftMetaBySession() {},
    setPendingUploadsBySession(fn) { pendingUploads = fn(pendingUploads); },
    setBtwDraftBySession(fn) { btwDraftBySession = fn(btwDraftBySession); },
    setBtwPendingImagesBySession(fn) { state.btwPendingImagesBySessionRef.current = fn(state.btwPendingImagesBySessionRef.current); },
    deleteCachedSessionDetail: (sid) => deletedCached.push(sid),
    setSessions(fn) { deferredSessionUpdaters.push(fn); },
    setViewCache() {},
    resetLiveStreamTracking: () => { resetLiveCount += 1; },
    setDetailLoading() {},
    setSessionDetail(v) { detail = v; },
    setActiveSessionId(v) { activeSid = v; },
    saveLastActiveSession() {},
    push: (msg, kind) => notices.push({ msg, kind }),
  };
  const purge = purgeScript.runInNewContext(state);
  purge('A', { notifyRemote: true });
  // 模拟 React 18 批处理：在 purge 返回后才执行 setSessions updater，activeSid 仍须立即切到 B
  assert.equal(activeSid, 'B');
  for (const fn of deferredSessionUpdaters) sessions = fn(sessions);

  assert.deepEqual(sessions.map((x) => x.id), ['B']);
  assert.equal(activeSid, 'B');
  assert.equal(detail, null);
  assert.equal(state.detailCacheRef.current.A, undefined);
  assert.ok(state.detailCacheRef.current.B);
  assert.deepEqual(deletedCached, ['A']);
  assert.deepEqual(aborted, ['A']);
  assert.deepEqual(clearedTails, ['A']);
  assert.equal(resetLiveCount, 1);
  assert.equal(composerBySession.A, undefined);
  assert.equal(composerBySession.B, 'draft B');
  assert.equal(btwDraftBySession.A, undefined);
  assert.equal(btwDraftBySession.B, 'btw B');
  assert.equal(pendingUploads.A, undefined);
  assert.equal(pendingUploads.B[0].name, 'b.txt');
  assert.ok(state.deletedSessionIdsRef.current.has('A'));
  assert.equal(notices.length, 1);
});

test('#09 补齐：200/201 截断对照（loadSessions 与 sessions_replaced）、缺字段响应、单查失败/切会话保护、404 真删不复活', async () => {
  class TestApiError extends Error {
    constructor(status, msg) {
      super(msg);
      this.status = status;
    }
  }
  const make200List = (startIdx, count) =>
    Array.from({ length: count }, (_, i) => ({ id: `S_${startIdx + i}`, title: `Session ${startIdx + i}` }));

  const makeHarness = (entryMode) => {
    let sessions = make200List(1, 200);
    const viewCache = new Map();
    let activeSid = 'S_200';
    let detail = { id: 'S_200', status: 'idle', messages: [] };
    let composerBySession = { S_200: 'unsent draft on 200th session', S_1: 'draft S1', S_2: 'draft S2' };
    const deletedIds = new Set();
    let listApiReply = async () => ({ sessions: make200List(1, 200) });
    let singleSessionReply = async (sid) => ({ session: { id: sid, status: 'idle', messages: [] } });
    const singleProbeCalls = [];
    const state = {
      ApiError: TestApiError,
      useCallback: (fn) => fn,
      tr: (zh) => zh,
      listFetchSeqRef: { current: 0 },
      sessionsRef: { get current() { return sessions; }, set current(v) { sessions = v; } },
      deletedSessionIdsRef: { current: deletedIds },
      stoppedIdsGuardRef: { current: new Map() },
      lastUserSendTsRef: { current: new Map() },
      lastSessionCreateTsRef: { current: 0 },
      suppressAutoSelectRef: { current: false },
      activeSessionIdRef: { get current() { return activeSid; }, set current(v) { activeSid = v; } },
      sessionDetailRef: { get current() { return detail; }, set current(v) { detail = v; } },
      detailCacheRef: { current: { S_200: detail, S_1: { id: 'S_1', messages: [] } } },
      rewindFloorRef: { current: new Map() },
      prefetchInFlightRef: { current: new Map() },
      sideClearGenBySessionRef: { current: new Map() },
      sideClearedEventCountBySessionRef: { current: new Map() },
      verifyingMissingSessionRef: { current: new Set() },
      sessionLlmPatchQueueRef: { current: { clear() {} } },
      renamingSessionIdRef: { current: null },
      btwStreamsRef: { current: new Map() },
      pendingUploadsBySessionRef: { current: {} },
      failedDraftsBySessionRef: { current: {} },
      btwPendingImagesBySessionRef: { current: {} },
      detailFetchSeqRef: { current: 1 },
      inFlightDetailReqRef: { current: null },
      lastRealSessionIdRef: { current: 'S_200' },
      activeStatusRef: { current: 'idle' },
      flushOnDetailRef: { current: null },
      mergeSessionListItem: outcome.mergeSessionListItem,
      mergePartialSessionUpdate: outcome.mergePartialSessionUpdate,
      resolveActivePendingApprovalId: () => '',
      cacheDetail(d) { state.detailCacheRef.current[d.id] = d; },
      loadSessionDetail() {},
      closeHistoryPreview() {},
      setRenamingSessionId() {},
      setRenameDraft() {},
      setRenameSaving() {},
      clearBtwFlushTimerForSession() {},
      setBtwStreamingSlot() {},
      clearToolTail() {},
      setToolTailCollapsedBySession() {},
      revokePreviewPaths() {},
      setFailedDraftsBySession() {},
      setComposerBySession(fn) { composerBySession = fn(composerBySession); },
      setDraftMetaBySession() {},
      setPendingUploadsBySession() {},
      setBtwDraftBySession() {},
      setBtwPendingImagesBySession() {},
      deleteCachedSessionDetail() {},
      resetLiveStreamTracking() {},
      setDetailLoading() {},
      setSessionDetail(v) { detail = typeof v === 'function' ? v(detail) : v; },
      setActiveSessionId(v) { activeSid = v; },
      setSessionsLoading() {},
      saveLastActiveSession() {},
      push() {},
      setViewCache: (k, v) => viewCache.set(k, v),
      setSessions(fn) { sessions = fn(sessions); },
      apiFetch: async (url) => {
        if (url === '/api/agent/sessions') return listApiReply();
        const m = /^\/api\/agent\/sessions\/([^/]+)$/.exec(url);
        if (m) {
          const sid = decodeURIComponent(m[1]);
          singleProbeCalls.push(sid);
          return singleSessionReply(sid);
        }
        throw new Error(`Unexpected url ${url}`);
      },
    };
    const purge = purgeScript.runInNewContext(state);
    state.purgeDeletedSessionLocally = purge;
    state.purgeDeletedSessionLocallyRef = { current: purge };
    const { verifySessionStillExists, loadSessions } = loadSessionsScript.runInNewContext(state);
    state.verifySessionStillExists = verifySessionStillExists;
    const onGlobalEv = globalSessionEventScript.runInNewContext(state);
    const deliverList = async (listPayload) => {
      if (entryMode === 'loadSessions') {
        listApiReply = async () => listPayload;
        await loadSessions(false);
      } else {
        const arr = Array.isArray(listPayload) ? listPayload : listPayload?.sessions;
        onGlobalEv({ type: 'sessions_replaced', sessions: arr, fetchedAt: Date.now() });
      }
      await flush();
      await flush();
    };
    return {
      state,
      purge,
      loadSessions,
      deliverList,
      setSingleReply: (fn) => { singleSessionReply = fn; },
      getActiveSid: () => activeSid,
      setActiveSid: (v) => { activeSid = v; },
      getDetail: () => detail,
      getSessions: () => sessions,
      getDrafts: () => composerBySession,
      getCache: () => viewCache.get('agent:sessions') || [],
      singleProbeCalls,
    };
  };

  for (const mode of ['loadSessions', 'sessions_replaced']) {
    // 1) 对照：活跃会话排第 200 -> 在列表中，不发单查，保留草稿
    const h = makeHarness(mode);
    await h.deliverList({ sessions: make200List(1, 200) });
    assert.equal(h.singleProbeCalls.length, 0);
    assert.equal(h.getActiveSid(), 'S_200');
    assert.equal(h.getDrafts().S_200, 'unsent draft on 200th session');

    // 2) 另一设备新增第 201 条把 S_200 挤出最近 200 条 -> 单会话查询返回 200，绝不标记已删、绝不清草稿
    const top200AfterNew = [{ id: 'S_NEW', title: 'New 201st' }, ...make200List(1, 199)];
    await h.deliverList({ sessions: top200AfterNew });
    assert.deepEqual(h.singleProbeCalls, ['S_200']);
    assert.equal(h.getActiveSid(), 'S_200');
    assert.equal(h.state.deletedSessionIdsRef.current.has('S_200'), false);
    assert.equal(h.getDrafts().S_200, 'unsent draft on 200th session');

    // 3) 缺少 sessions 字段的畸形响应 -> 忽略，不清列表也不清草稿
    await h.deliverList({ ok: true });
    assert.equal(h.getActiveSid(), 'S_200');
    assert.equal(h.getDrafts().S_200, 'unsent draft on 200th session');
    assert.equal(h.getSessions().length, 200);

    // 4) 单会话查询 500 失败 -> 保守处理，不清草稿
    h.setSingleReply(async () => { throw new TestApiError(500, 'temporary error'); });
    await h.deliverList({ sessions: top200AfterNew });
    assert.equal(h.getActiveSid(), 'S_200');
    assert.equal(h.state.deletedSessionIdsRef.current.has('S_200'), false);
    assert.equal(h.getDrafts().S_200, 'unsent draft on 200th session');

    // 5) 单会话查询在途时用户切走会话到 S_1，随后旧查询迟到返回 404 -> 不得清 S_200 草稿或打断 S_1
    const slow404 = Promise.withResolvers();
    h.setSingleReply(() => slow404.promise);
    const pMissing = h.deliverList({ sessions: top200AfterNew });
    await flush();
    h.setActiveSid('S_1');
    slow404.reject(new TestApiError(404, 'Not found'));
    await pMissing;
    await flush();
    assert.equal(h.getActiveSid(), 'S_1');
    assert.equal(h.getDrafts().S_200, 'unsent draft on 200th session');

    // 6) 用户回到 S_200 且单会话查询明确返回 404 -> 确认真删除并退出清理 S_200，保留其他草稿，且旧列表不复活
    h.setActiveSid('S_200');
    h.setSingleReply(async () => { throw new TestApiError(404, 'Session deleted'); });
    await h.deliverList({ sessions: top200AfterNew });
    assert.equal(h.getActiveSid(), 'S_NEW');
    assert.equal(h.getDetail(), null);
    assert.equal(h.state.deletedSessionIdsRef.current.has('S_200'), true);
    assert.equal(h.getDrafts().S_200, undefined);
    assert.equal(h.getDrafts().S_1, 'draft S1');
    assert.equal(h.getDrafts().S_2, 'draft S2');

    // 迟到的旧列表包含 S_200 -> 侧栏与缓存均不得复活 S_200
    await h.deliverList({ sessions: make200List(1, 200) });
    assert.equal(h.getSessions().some((x) => x.id === 'S_200'), false);
    assert.equal(h.getCache().some((x) => x.id === 'S_200'), false);
  }
});

test('#03 前端 clear_gen 过滤（回答/失败/队列/状态）与清空 HTTP 迟到回执不二次清空新数据', async () => {
  const pushedNotices = [];
  const statusEvents = [];
  let detail = {
    id: 'S1',
    status: 'running',
    messages: [],
    side_questions: [{ id: 'old1', question: 'Q0', answer: 'A0' }],
    side_question_queue: [{ id: 'q0', question: 'old queued' }],
  };
  const c = observer();
  const s = c.state;
  s.streamSid = 'S1';
  s.activeSessionIdRef.current = 'S1';
  s.sessionDetailRef.current = detail;
  s.sideClearGenBySessionRef = { current: new Map() };
  s.sideClearedEventCountBySessionRef = { current: new Map() };
  s.normalizeBtwQueue = btwHelpers.normalizeBtwQueue;
  s.normalizeBtwFileNames = btwHelpers.normalizeBtwFileNames;
  s.normalizeSideQuestionTools = () => undefined;
  s.normalizeMessageImages = () => undefined;
  s.imageListSignature = () => '';
  s.handleBtwStatusEvent = (sid, running, ev) => statusEvents.push({ sid, running, clear_gen: ev.clear_gen });
  s.setSessionDetail = (fn) => { detail = typeof fn === 'function' ? fn(detail) : fn; s.sessionDetailRef.current = detail; };
  s.push = (msg, kind) => pushedNotices.push({ msg, kind });
  const { handlePayload, flushEventBatch } = replayScript.runInNewContext(s);

  handlePayload('side_questions_cleared', JSON.stringify({ type: 'side_questions_cleared', clear_gen: 1, seq: 10 }));
  handlePayload('side_question', JSON.stringify({
    type: 'side_question',
    clear_gen: 0,
    seq: 11,
    item: { id: 'stale_ok', question: 'Q0', answer: 'STALE_ANSWER' },
  }));
  handlePayload('side_question_error', JSON.stringify({
    type: 'side_question_error',
    clear_gen: 0,
    seq: 12,
    item_id: 'stale_err',
    question: 'Q0',
    error: 'stale upstream 502',
    item: { id: 'stale_err', question: 'Q0', status: 'failed', failed: true, error: 'stale upstream 502' },
  }));
  handlePayload('side_question_queue', JSON.stringify({
    type: 'side_question_queue',
    clear_gen: 0,
    seq: 13,
    queue: [{ id: 'stale_q', question: 'STALE_QUEUE_C' }],
  }));
  handlePayload('side_question_status', JSON.stringify({
    type: 'side_question_status',
    clear_gen: 0,
    seq: 14,
    running: true,
    item_id: 'stale_b',
  }));
  flushEventBatch();

  assert.equal(detail.side_questions.length, 0);
  assert.equal(detail.side_question_queue.length, 0);
  assert.equal(statusEvents.length, 0, 'stale clear_gen side_question_status must be dropped');
  assert.equal(pushedNotices.length, 0, 'stale side_question_error must not toast after clear');

  // 新代次 clear_gen=1 的新回答、新排队与新运行态正常接纳
  handlePayload('side_question', JSON.stringify({
    type: 'side_question',
    clear_gen: 1,
    seq: 15,
    item: { id: 'fresh_1', question: 'Q1', answer: 'FRESH_ANSWER' },
  }));
  handlePayload('side_question_queue', JSON.stringify({
    type: 'side_question_queue',
    clear_gen: 1,
    seq: 16,
    queue: [{ id: 'fresh_q1', question: 'Q2' }],
  }));
  handlePayload('side_question_status', JSON.stringify({
    type: 'side_question_status',
    clear_gen: 1,
    seq: 17,
    running: true,
  }));
  flushEventBatch();
  assert.equal(detail.side_questions.length, 1);
  assert.equal(detail.side_questions[0].id, 'fresh_1');
  assert.equal(detail.side_question_queue.length, 1);
  assert.equal(statusEvents.length, 1);

  // 反向顺序：DELETE 已确认，同代清空通知晚于新问题到达。
  let clearedAgain = false;
  s.handleBtwClearedEvent = () => { clearedAgain = true; };
  handlePayload('side_questions_cleared', JSON.stringify({ type: 'side_questions_cleared', clear_gen: 1, seq: 18 }));
  flushEventBatch();
  assert.equal(clearedAgain, false);
  assert.equal(detail.side_questions[0].id, 'fresh_1');
  assert.equal(detail.side_question_queue[0].id, 'fresh_q1');

  // 同次清空的 HTTP DELETE 回执晚于 SSE side_questions_cleared(gen=1) 与新数据到达 -> 绝不二次清空新回答、新排队与缓存
  const deleteGate = Promise.withResolvers();
  let sessionsList = [{ id: 'S1', side_question_queue: [{ id: 'old_q', question: 'OLD' }] }];
  const clearState = {
    activeSessionIdRef: { current: 'S1' },
    btwClearing: false,
    confirm: async () => true,
    t: (zh) => zh,
    setBtwClearing(v) { clearState.btwClearing = v; },
    btwStreamsRef: { current: new Map() },
    btwStreamingBySessionRef: { current: {} },
    clearBtwFlushTimerForSession() {},
    setBtwStreamingSlot() {},
    sideClearGenBySessionRef: { current: new Map() },
    sideClearedEventCountBySessionRef: { current: new Map() },
    detailCacheRef: {
      current: {
        S1: { id: 'S1', side_questions: [{ id: 'old1', question: 'Q0', answer: 'A0' }], side_question_queue: [{ id: 'old_q', question: 'OLD' }] },
      },
    },
    cacheDetail(d) { clearState.detailCacheRef.current[d.id] = d; },
    setSessionDetail(fn) { clearState.detailCacheRef.current.S1 = fn(clearState.detailCacheRef.current.S1); },
    setSessions(fn) { sessionsList = fn(sessionsList); },
    push() {},
    apiFetch: async (url, opts) => {
      if (opts?.method === 'POST') return { ok: true };
      return deleteGate.promise;
    },
  };
  const handleClear = clearSideScript.runInNewContext(clearState);
  const clearP = handleClear();
  await flush();
  // 在 DELETE HTTP 返回前，SSE 已完成 clear_gen=1 清空，随后又收到 1 条新回答和 1 条新排队
  clearState.sideClearGenBySessionRef.current.set('S1', 1);
  clearState.sideClearedEventCountBySessionRef.current.set('S1', 1);
  clearState.detailCacheRef.current.S1 = {
    id: 'S1',
    side_questions: [{ id: 'post_clear_ans', question: 'NEW_Q', answer: 'NEW_A' }],
    side_question_queue: [{ id: 'post_clear_q', question: 'NEW_QUEUED' }],
  };
  sessionsList = [{ id: 'S1', side_question_queue: [{ id: 'post_clear_q', question: 'NEW_QUEUED' }] }];

  deleteGate.resolve({ ok: true, cleared: true, clear_gen: 1 });
  await clearP;
  assert.equal(clearState.detailCacheRef.current.S1.side_questions.length, 1, 'late DELETE receipt must not wipe new answer');
  assert.equal(clearState.detailCacheRef.current.S1.side_question_queue.length, 1, 'late DELETE receipt must not wipe new queue');
  assert.equal(sessionsList[0].side_question_queue.length, 1);
});

test('#02 补齐：恢复失败项与两条发送路径均显式拦截超 3 个文本附件，不静默丢文件或破坏草稿', async () => {
  const existing = [
    { name: 'a.txt', path: 'uploads/a.txt', subpath: 'uploads/a.txt', is_image: false, size_bytes: 10 },
    { name: 'b.txt', path: 'uploads/b.txt', subpath: 'uploads/b.txt', is_image: false, size_bytes: 10 },
  ];
  const incoming2 = [
    { name: 'c.txt', path: 'uploads/c.txt', subpath: 'uploads/c.txt', is_image: false, size_bytes: 10 },
    { name: 'd.txt', path: 'uploads/d.txt', subpath: 'uploads/d.txt', is_image: false, size_bytes: 10 },
  ];
  const overPlan = btwHelpers.planBtwRestoreAttachments(existing, incoming2, btwHelpers.BTW_MAX_TEXT_FILES);
  assert.equal(overPlan.ok, false);
  assert.equal(overPlan.totalTextCount, 4);

  const okPlan = btwHelpers.planBtwRestoreAttachments(existing, [incoming2[0], existing[0]], btwHelpers.BTW_MAX_TEXT_FILES);
  assert.equal(okPlan.ok, true);
  assert.equal(okPlan.totalTextCount, 3);

  // 两条前端发送路径（排队 + 直发）遇到 4 个文本附件均阻止发送、报错并保留原草稿与附件
  const fourFiles = [...existing, ...incoming2];
  let apiCalls = 0;
  const notices = [];
  const state = {
    activeSessionIdRef: { current: 'S1' },
    NEW_SESSION_DRAFT_KEY: '__welcome__',
    btwQueueing: false,
    btwUploadingImage: false,
    btwInput: 'keep my btw draft',
    btwBusyMode: 'queue',
    creatingFromWelcome: false,
    isEn: false,
    BTW_MAX_TEXT_FILES: btwHelpers.BTW_MAX_TEXT_FILES,
    splitBtwUploads: btwHelpers.splitBtwUploads,
    btwPendingImagesBySessionRef: { current: { S1: fourFiles } },
    btwStreamsRef: { current: new Map() },
    btwStreamingBySessionRef: { current: {} },
    btwReqTokenRef: { current: 0 },
    setBtwQueueing() {},
    setBtwInput(v) { state.btwInput = v; },
    setBtwPendingImagesBySession() { throw new Error('must not clear staged attachments on limit violation'); },
    apiFetch: async () => { apiCalls += 1; return {}; },
    push: (msg, kind) => notices.push({ msg, kind }),
  };
  const { handleEnqueueSideQuestion, handleSendSideQuestion } = btwSendScript.runInNewContext(state);
  await handleEnqueueSideQuestion('queue');
  await handleSendSideQuestion();
  assert.equal(apiCalls, 0);
  assert.equal(state.btwInput, 'keep my btw draft');
  assert.equal(state.btwPendingImagesBySessionRef.current.S1.length, 4);
  assert.equal(notices.length, 2);
  assert.match(notices[0].msg, /最多 3 个/);
  assert.match(notices[1].msg, /最多 3 个/);
});

test('#11 手动刷新保留未落盘回复前缀；旧轮次同前缀不误判；新回答落盘后重置仅显示一次', async () => {
  const c = observer();
  const s = c.state;
  const repeatedPrefix = '正在分析目标站点注册接口并校验响应字段与状态码';
  const prevMsgs = [
    { id: 'u1', role: 'user', content: '第一轮' },
    { id: 'a1', role: 'assistant', content: repeatedPrefix + '（第一轮完整回答）' },
    { id: 'u2', role: 'user', content: '第二轮继续' },
  ];
  const runningSnap = { id: 'A', status: 'running', last_seq: 10, messages: prevMsgs };
  s.sessionDetailRef.current = runningSnap;
  s.detailCacheRef.current.A = runningSnap;
  s.lastSeqRef.current = 10;
  let resetCalls = 0;
  s.resetLiveStreamTracking = () => { resetCalls += 1; };
  s.liveStreamStore = { getSnapshot: () => ({ text: repeatedPrefix }) };
  s.apiFetch = async () => ({ session: { ...runningSnap, messages: [...prevMsgs] } });

  const { read } = detailScript.runInNewContext(s);
  // 1) 手动刷新 (silent=false)，服务端尚未保存第二轮正式回答，但第一轮有相同 24+ 字符前缀 -> 绝不清空流式气泡
  await read('A', false);
  assert.equal(resetCalls, 0);

  // 2) 短 11 字前缀手动刷新同样保留
  s.liveStreamStore = { getSnapshot: () => ({ text: '已输出十一个字符前缀啦' }) };
  await read('A', false);
  assert.equal(resetCalls, 0);

  // 3) 第二轮正式回答落盘后刷新 -> 触发一次重置，避免重复渲染
  s.apiFetch = async () => ({
    session: {
      id: 'A',
      status: 'running',
      last_seq: 11,
      messages: [...prevMsgs, { id: 'a2', role: 'assistant', content: '已输出十一个字符前缀啦，完整结论如下。' }],
    },
  });
  await read('A', false);
  assert.equal(resetCalls, 1);
});

test('#12 转为附件取消与失败均保留原路径；上传成功仅移除目标路径并保留新增文字', async () => {
  const pathStr = 'C:\\logs\\sample.log';
  const c = composer();
  let clickCount = 0;
  c.state.fileInputRef = { current: { click: () => { clickCount += 1; } } };
  c.state.composerBySessionRef.current = { A: pathStr, B: 'other draft' };
  c.state.localPathHint = { path: pathStr, basename: 'sample.log' };

  // 1) 点击转为附件（未选文件/取消选择）：打开文件选择器前绝不清空原路径
  c.render().handleConvertLocalPathToAttachment();
  assert.equal(clickCount, 1);
  assert.equal(c.drafts().A, pathStr);
  assert.equal(c.state.pendingPathConvertRef.current?.key, 'A');
  assert.equal(c.state.pendingPathConvertRef.current?.path, pathStr);

  // 2) 上传失败：原路径完好保留
  const failFile = new File(['abc'], 'sample.log', { type: 'text/plain' });
  let strippedOnSuccess = false;
  const failP = c.render().handleUploadAttachment([failFile], undefined, () => {
    strippedOnSuccess = true;
  });
  await flush();
  c.upload.reject(new Error('upload failed'));
  const okFail = await failP;
  assert.equal(okFail, false);
  assert.equal(strippedOnSuccess, false);
  assert.equal(c.drafts().A, pathStr);

  // 3) 上传成功且期间追加了说明文字：仅移除目标路径，保留新增文字且不动 B 会话
  const c2 = composer();
  c2.state.composerBySessionRef.current = { A: `请分析 ${pathStr} 中的报错`, B: pathStr };
  const okFile = new File(['abc'], 'sample.log', { type: 'text/plain' });
  const okP = c2.render().handleUploadAttachment([okFile], undefined, (uploadedSid) => {
    c2.setComposerText((curr) => mobileHelpers.stripLocalPathFromText(curr, pathStr), uploadedSid);
  });
  await flush();
  c2.upload.resolve({ file: { name: 'sample.log', path: 'uploads/sample.log', is_image: false } });
  const okRes = await okP;
  assert.equal(okRes, true);
  assert.equal(c2.drafts().A, '请分析 中的报错');
  assert.equal(c2.drafts().B, pathStr);

  // 4) 上传期间把路径编辑为 D:\folder\readme.txt.bak -> 绝不能误删前缀留下 .bak
  const orig = 'D:\\folder\\readme.txt';
  assert.equal(mobileHelpers.stripLocalPathFromText('D:\\folder\\readme.txt.bak', orig), 'D:\\folder\\readme.txt.bak');
  assert.equal(mobileHelpers.stripLocalPathFromText('请看 D:\\folder\\readme.txt.bak 详情', orig), '请看 D:\\folder\\readme.txt.bak 详情');
  assert.equal(mobileHelpers.stripLocalPathFromText('请看 D:\\folder\\readme.txt 详情', orig), '请看 详情');

  // 5) 文件框选择了其他文件名（other.log != readme.txt）-> matchesConvertedLocalFile 返回 false，保留原输入路径
  assert.equal(mobileHelpers.matchesConvertedLocalFile(['other.log'], 'readme.txt'), false);
  assert.equal(mobileHelpers.matchesConvertedLocalFile(['README.TXT'], 'readme.txt'), true);

  // 6) #12 补齐：服务端同名重命名 a.txt -> a-1.txt 时，必须按原始 File.name 判断（a.txt 移除，a-1.txt 保留）
  const cRename1 = composer();
  const pathA = 'D:\\folder\\a.txt';
  cRename1.state.composerBySessionRef.current = { A: pathA };
  const fileA = new File(['hello'], 'a.txt', { type: 'text/plain' });
  const pRename1 = cRename1.render().handleUploadAttachment([fileA], undefined, (uploadedSid, sourceNames) => {
    if (mobileHelpers.matchesConvertedLocalFile(sourceNames, 'a.txt')) {
      cRename1.setComposerText((curr) => mobileHelpers.stripLocalPathFromText(curr, pathA), uploadedSid);
    }
  });
  await flush();
  cRename1.upload.resolve({ file: { name: 'a-1.txt', path: 'uploads/a-1.txt', is_image: false } });
  assert.equal(await pRename1, true);
  assert.equal(cRename1.drafts().A || '', '', 'original a.txt path must be removed even when server renamed to a-1.txt');

  const cRename2 = composer();
  const pathA1 = 'D:\\folder\\a-1.txt';
  cRename2.state.composerBySessionRef.current = { A: pathA1 };
  const fileA2 = new File(['hello'], 'a.txt', { type: 'text/plain' });
  const pRename2 = cRename2.render().handleUploadAttachment([fileA2], undefined, (uploadedSid, sourceNames) => {
    if (mobileHelpers.matchesConvertedLocalFile(sourceNames, 'a-1.txt')) {
      cRename2.setComposerText((curr) => mobileHelpers.stripLocalPathFromText(curr, pathA1), uploadedSid);
    }
  });
  await flush();
  cRename2.upload.resolve({ file: { name: 'a-1.txt', path: 'uploads/a-1.txt', is_image: false } });
  assert.equal(await pRename2, true);
  assert.equal(cRename2.drafts().A, pathA1, 'a-1.txt in draft must NOT be falsely stripped when user selected a.txt');
});
