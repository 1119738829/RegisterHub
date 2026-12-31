import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Script } from 'node:vm';
import ts from 'typescript';

function moduleFor(file, context) {
  const code = readFileSync(new URL('../src/lib/' + file, import.meta.url), 'utf8');
  const api = {};
  new Script(ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText).runInNewContext({ exports: api, ...context });
  return api;
}

const meta = { edition: 'mother', features: { password_change: true } };
const local = { auth_required: false, initialized: true, env_managed: false };
const enabled = { ...local, auth_required: true };
const managed = { ...enabled, env_managed: true };
const pending = { ...enabled, initialized: false };
const success = () => ({ ok: true, token: randomUUID() });

function accessFixture(overrides = {}) {
  const replies = {
    '/api/auth/status': enabled,
    '/api/auth/me': { authenticated: true },
    '/api/console/meta': meta,
    ...overrides,
  };
  let stored = '';
  const paths = [];
  const api = {
    getAuthToken: () => stored,
    setAuthToken: (value) => { stored = value; },
    apiFetch: async (path, options) => {
      paths.push(path);
      assert.equal(options.skipAuthRedirect, true);
      assert.notEqual(options.method, 'POST');
      if (path === '/api/auth/me') assert.ok(options.headers?.Authorization);
      return replies[path];
    },
  };
  const access = moduleFor('consoleAccess.ts', { require: () => api });
  return { access, api, paths };
}

test('本机未设密码和远端未初始化不是同一状态，服务端管理模式不可改密', () => {
  const { access: { accessMode } } = accessFixture();
  assert.equal(accessMode(meta, local), 'local');
  assert.equal(accessMode(meta, enabled), 'password');
  assert.equal(accessMode(meta, pending), 'unconfigured');
  assert.equal(accessMode(meta, managed), 'managed');
  assert.equal(accessMode({ ...meta, features: { demo_mode: true } }, local), 'demo');
  for (const value of [null, {}, { ...local, initialized: false }, { ...local, env_managed: true },
    { ...local, auth_required: 'false' }, { ...enabled, env_managed: 'true' }]) {
    assert.equal(accessMode(meta, value), 'unknown');
  }
});

test('验证登录回执要回读实际会话和访问状态，正确后才替换浏览器状态（支持多版本（含社区版））', async () => {
  for (const edition of ['mother', 'pro', 'community']) {
    const edMeta = { edition, features: { password_change: true } };
    const { access, api, paths } = accessFixture({ '/api/console/meta': edMeta });
    const reply = success();
    const verified = await access.confirmAccess(reply, '');
    assert.ok(api.getAuthToken() === reply.token);
    assert.equal(verified.status, enabled);
    assert.equal(verified.meta, edMeta);
    assert.deepEqual(paths.sort(), ['/api/auth/me', '/api/auth/status', '/api/console/meta']);
  }
});

test('缺凭证、失败、未启用、未认证或错误版本均不能宣称登录成功', async () => {
  for (const [reply, overrides] of [
    [null, {}], [{ ok: true }, {}], [{ ok: true, token: '  ' }, {}],
    [{ ...success(), ok: false }, {}], [success(), { '/api/auth/status': pending }],
    [success(), { '/api/auth/status': local }], [success(), { '/api/auth/me': { authenticated: false } }],
    [success(), { '/api/console/meta': { edition: 'unknown' } }],
  ]) {
    const { access, api } = accessFixture(overrides);
    await assert.rejects(access.confirmAccess(reply, ''));
    assert.ok(!api.getAuthToken());
  }
});

test('另一个标签已换过登录状态时，旧的确认不能覆盖新状态', async () => {
  const { access, api } = accessFixture();
  const current = randomUUID();
  api.setAuthToken(current);
  await assert.rejects(access.confirmAccess(success(), ''));
  assert.ok(api.getAuthToken() === current);
});

test('浏览器写入不可用时不能误报已经登录', async () => {
  const { access, api } = accessFixture();
  api.setAuthToken = () => {};
  await assert.rejects(access.confirmAccess(success(), ''));
});

function expiredSession() {
  const store = new Map();
  let count = 0;
  const api = moduleFor('api.ts', {
    require: () => ({ getCurrentLang: () => 'zh' }), Headers,
    localStorage: {
      getItem: (key) => store.get(key), setItem: (key, value) => store.set(key, value),
      removeItem: (key) => store.delete(key),
    },
    fetch: async () => Response.json({}, { status: 401 }),
  });
  api.onUnauthorized(() => { count++; });
  return { api, invalidations: () => count };
}

for (const stream of [false, true]) {
  test((stream ? '流式' : '普通') + '旧请求迟到的 401 不得清掉新的登录状态', async () => {
    const { api, invalidations } = expiredSession();
    const send = () => stream ? api.streamPostSSE('/local', {}, () => {}) : api.apiFetch('/local');
    const old = send();
    api.setAuthToken(randomUUID());
    await assert.rejects(old);
    assert.equal(invalidations(), 0);
    await assert.rejects(send());
    assert.equal(invalidations(), 1);
  });
}

for (const changed of [true, false]) {
  test('改密交接期收到后台失效响应，结束时只处理仍属于旧状态的通知：' + changed, async () => {
    const { api, invalidations } = expiredSession();
    api.setAuthToken(randomUUID());
    const transition = api.beginAccessChange();
    assert.equal(api.beginAccessChange(), null);
    await assert.rejects(api.apiFetch('/local'));
    await assert.rejects(api.streamPostSSE('/local', {}, () => {}));
    assert.equal(invalidations(), 0);
    if (changed) api.setAuthToken(randomUUID());
    transition.finish();
    transition.finish();
    assert.equal(invalidations(), changed ? 0 : 1);
    await assert.rejects(api.apiFetch('/local'));
    assert.equal(invalidations(), changed ? 1 : 2);
  });
}
