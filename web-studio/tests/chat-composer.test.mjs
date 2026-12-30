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
  'closeHistoryPreview', 'handleRewindFromMessage',
];
const bindings = [
  'draftSessionKey', 'composerText', 'uploadingHere', 'pendingUploads', 'savedDrafts', 'canSwapDraft', ...handlers,
];
const streamBindings = ['flushEventBatch', 'enqueueEvent', 'handlePayload', 'reconcileMissedEvents', 'namedEvents'];
const declarations = new Map();
function visit(node) {
  if (ts.isVariableDeclaration(node)) {
    const name = node.name.getText(tree);
    if (bindings.includes(name) || streamBindings.includes(name) || name === 'dispatchMessage' ||
        name === 'loadSessionDetail' || name === 'prefetchSessionDetail') {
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
const outcome = {};
new Script(ts.transpileModule(readFileSync(new URL('../src/lib/agentOutcome.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText).runInNewContext({ exports: outcome });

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
