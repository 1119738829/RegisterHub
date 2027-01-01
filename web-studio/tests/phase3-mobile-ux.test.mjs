import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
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

const helpers = loadTsModule('../src/lib/mobileChatHelpers.ts');
const EMOJI_RE = /\p{Emoji_Presentation}/u;

/* ---------- 1. QUICK_COMMAND_PRESETS ---------- */

test('QUICK_COMMAND_PRESETS 包含 5 个克制单色高频指令且零 Emoji', () => {
  assert.equal(helpers.QUICK_COMMAND_PRESETS.length, 5);
  const ids = helpers.QUICK_COMMAND_PRESETS.map((p) => p.id);
  assert.deepEqual(ids, ['continue', 'single_run', 'autofix', 'compound', 'compact']);

  for (const preset of helpers.QUICK_COMMAND_PRESETS) {
    assert.ok(preset.labelZh.trim().length > 0);
    assert.ok(preset.labelEn.trim().length > 0);
    assert.equal(EMOJI_RE.test(preset.labelZh), false, `Emoji found in labelZh: ${preset.labelZh}`);
    assert.equal(EMOJI_RE.test(preset.labelEn), false, `Emoji found in labelEn: ${preset.labelEn}`);
    assert.equal(EMOJI_RE.test(preset.text), false, `Emoji found in text: ${preset.text}`);
    if (preset.id === 'compact') {
      assert.equal(preset.action, 'compact');
      assert.equal(preset.text, '');
    } else {
      assert.equal(preset.action, 'send');
      assert.ok(preset.text.trim().length > 0);
    }
  }
});

/* ---------- 2. filterChatMessages ---------- */

test('filterChatMessages: all 原样返回，summary 隐藏工具调用，errors 精准保留报错与关联结论', () => {
  const messages = [
    { id: 'm1', role: 'user', content: '请探测目标站' },
    { id: 'm2', role: 'tool', tool_name: 'probe_site', ok: true, status: 'done' },
    { id: 'm3', role: 'assistant', content: '已探测完成，准备下一步' },
    { id: 'm4', role: 'tool', tool_name: 'run_adapter', ok: false, status: 'failed', error: 'HTTP 403 Forbidden' },
    { id: 'm5', role: 'assistant', content: '我先切换代理端口再检查一下响应头。' },
    { id: 'm6', role: 'assistant', content: '当前队列已准备完毕，继续执行。' },
    { id: 'm7', role: 'llm_notice', level: 'info', detail: '自动切换至备用节点' },
    { id: 'm8', role: 'llm_notice', level: 'warn', detail: '429 rate limit, retrying' },
    { id: 'm9', role: 'approval', status: 'approved', tool_name: 'write_file' },
    { id: 'm10', role: 'approval', status: 'rejected', tool_name: 'run_scratch_python', reason: '拒绝执行' },
    { id: 'm11', role: 'approval', status: 'pending', approval_conflict: true, tool_name: 'edit_file' },
    { id: 'm12', role: 'compaction', tokens_before: 80000, tokens_after: 12000 },
    { id: 'm13', role: 'system', content: 'session resumed' },
    { id: 'm14', role: 'assistant', content: '请求被拦截并返回 403，无法继续 [GOAL_BLOCKED: Cloudflare]' },
    { id: 'm15', role: 'tool', tool_name: 'verify_key', status: 'error' },
    { id: 'm16', role: 'approval', status: 'pending', tool_name: 'write_file' },
  ];

  // all -> exact same array
  assert.strictEqual(helpers.filterChatMessages(messages, 'all'), messages);

  // summary -> keeps user, assistant, approval, compaction, llm_notice; hides tool & system
  const summaryIds = helpers.filterChatMessages(messages, 'summary').map((m) => m.id);
  assert.deepEqual(summaryIds, ['m1', 'm3', 'm5', 'm6', 'm7', 'm8', 'm9', 'm10', 'm11', 'm12', 'm14', 'm16']);

  // errors -> failed tools, error/warn llm_notice, rejected/conflict/pending approval,
  // assistant immediately after failed tool (m5) and assistant with error keywords (m14),
  // excluding unrelated healthy assistant (m3, m6), ok tool (m2), info notice (m7), approved (m9)
  const errorIds = helpers.filterChatMessages(messages, 'errors').map((m) => m.id);
  assert.deepEqual(errorIds, ['m4', 'm5', 'm8', 'm10', 'm11', 'm14', 'm15', 'm16']);
});

/* ---------- 3. detectLocalFilePathPaste ---------- */

test('detectLocalFilePathPaste 正确识别 Windows/Unix 路径并忽略 URL 与普通文本', () => {
  // Windows unquoted
  assert.deepEqual(
    helpers.detectLocalFilePathPaste('D:\\projects\\registerhub\\main.py'),
    { path: 'D:\\projects\\registerhub\\main.py', basename: 'main.py' }
  );

  // Windows quoted with spaces
  assert.deepEqual(
    helpers.detectLocalFilePathPaste('  "C:\\Users\\alice\\My Logs\\capture.har"  '),
    { path: 'C:\\Users\\alice\\My Logs\\capture.har', basename: 'capture.har' }
  );

  // Windows single-quoted & forward slashes
  assert.deepEqual(
    helpers.detectLocalFilePathPaste("'D:/work/captures/screen.png'"),
    { path: 'D:/work/captures/screen.png', basename: 'screen.png' }
  );

  // Unix /Users and /home paths
  assert.deepEqual(
    helpers.detectLocalFilePathPaste('/Users/alice/projects/config.yaml'),
    { path: '/Users/alice/projects/config.yaml', basename: 'config.yaml' }
  );
  assert.deepEqual(
    helpers.detectLocalFilePathPaste('/home/dev/logs/error.log'),
    { path: '/home/dev/logs/error.log', basename: 'error.log' }
  );

  // All supported extensions check
  for (const ext of ['py', 'json', 'har', 'log', 'txt', 'md', 'csv', 'png', 'jpg', 'jpeg', 'webp', 'yaml', 'yml', 'ts', 'js']) {
    const hit = helpers.detectLocalFilePathPaste(`C:\\tmp\\sample.${ext}`);
    assert.deepEqual(hit, { path: `C:\\tmp\\sample.${ext}`, basename: `sample.${ext}` });
  }

  // Must ignore URLs, normal prose, multiline, prose-embedded paths, and unsupported extensions
  for (const rejected of [
    '',
    '   ',
    'https://example.com/test.json',
    'http://127.0.0.1:8080/logs/app.log',
    'file:///C:/Users/alice/a.py',
    '请帮我读取 D:\\projects\\registerhub\\main.py',
    'D:\\a.py 和 D:\\b.py 都看一下',
    'hello world this is normal text',
    'D:\\a.py\nD:\\b.py',
    'C:\\Users\\alice\\installer.exe',
    '/etc/passwd',
    '/Users/dev/a.py;cat /Users/dev/b.py',
    'C:\\a.py,b.py',
  ]) {
    assert.equal(helpers.detectLocalFilePathPaste(rejected), null, `Should reject: ${rejected}`);
  }
});

/* ---------- 4. detectInterruptedResumeBanner ---------- */

test('detectInterruptedResumeBanner 精准识别步数上限与防死循环熔断，运行中与待审批返回 null', () => {
  // Null & active sessions always return null even with matching markers
  assert.equal(helpers.detectInterruptedResumeBanner(null), null);
  assert.equal(
    helpers.detectInterruptedResumeBanner({
      status: 'running',
      stop_code: 'max_steps_reached',
      messages: [{ role: 'llm_notice', detail: '已达到单轮最大步数' }],
    }),
    null
  );
  assert.equal(
    helpers.detectInterruptedResumeBanner({
      status: 'waiting_approval',
      stop_code: 'loop_guard',
      messages: [{ role: 'llm_notice', detail: '防死循环熔断' }],
    }),
    null
  );

  // Step limit via stop_code
  const stepByCode = helpers.detectInterruptedResumeBanner({
    status: 'done',
    stop_code: 'max_steps_reached',
    messages: [{ role: 'assistant', content: '暂停' }],
  });
  assert.ok(stepByCode);
  assert.equal(stepByCode.kind, 'step_limit');
  assert.ok(stepByCode.actions.some((a) => a.labelZh === '继续跑下一轮' && !a.compact));
  assert.ok(stepByCode.actions.some((a) => a.labelZh === '先压缩再续跑' && a.compact === true));

  // Step limit via recent notice message
  const stepByMsg = helpers.detectInterruptedResumeBanner({
    status: 'stopped',
    messages: [{ role: 'llm_notice', level: 'warn', detail: '已达到单轮最大步数限制 (40)' }],
  });
  assert.ok(stepByMsg);
  assert.equal(stepByMsg.kind, 'step_limit');

  // Loop guard via notice message
  const loopByMsg = helpers.detectInterruptedResumeBanner({
    status: 'done',
    messages: [{ role: 'llm_notice', level: 'error', detail: '触发防死循环熔断：同一工具连续失败' }],
  });
  assert.ok(loopByMsg);
  assert.equal(loopByMsg.kind, 'loop_guard');
  const switchAct = loopByMsg.actions.find((a) => a.labelZh === '换思路继续');
  assert.ok(switchAct);
  assert.equal(switchAct.prompt, '不要原样重试，请换一条排查路线或检查参数根因后继续');
  assert.ok(loopByMsg.actions.some((a) => a.labelZh === '读黑匣子自修'));

  // Loop guard via stop_code
  const loopByCode = helpers.detectInterruptedResumeBanner({
    status: 'idle',
    stop_code: 'failure_guard',
    messages: [],
  });
  assert.ok(loopByCode);
  assert.equal(loopByCode.kind, 'loop_guard');

  // Normal completed session returns null
  assert.equal(
    helpers.detectInterruptedResumeBanner({
      status: 'done',
      stop_code: 'completed',
      messages: [{ role: 'assistant', content: '全部完成，已验证 1 个可用凭据' }],
    }),
    null
  );

  // Stale marker older than last 5 messages is ignored
  assert.equal(
    helpers.detectInterruptedResumeBanner({
      status: 'done',
      stop_code: 'completed',
      messages: [
        { role: 'llm_notice', detail: '已达到单轮最大步数' },
        { role: 'user', content: '继续' },
        { role: 'tool', ok: true },
        { role: 'tool', ok: true },
        { role: 'tool', ok: true },
        { role: 'assistant', content: '已完成' },
      ],
    }),
    null
  );

  // Assistant or tool prose mentioning max_steps / loop_guard must NOT trigger banner
  assert.equal(
    helpers.detectInterruptedResumeBanner({
      status: 'done',
      messages: [
        { role: 'user', content: '帮我读一下 agent 配置' },
        { role: 'tool', ok: true, content: 'max_steps = 40; loop_guard = True' },
        { role: 'assistant', content: '已查看，默认配置包含 max_steps 与 loop_guard 保护逻辑。' },
      ],
    }),
    null
  );

  // Stale last_error on done/idle session must NOT trigger banner
  assert.equal(
    helpers.detectInterruptedResumeBanner({
      status: 'done',
      last_error: 'max_steps reached earlier',
      messages: [{ role: 'assistant', content: '重试已成功完成' }],
    }),
    null
  );
  assert.equal(
    helpers.detectInterruptedResumeBanner({
      status: 'idle',
      last_error: 'loop_guard triggered earlier',
      messages: [],
    }),
    null
  );

  // Earlier llm_notice superseded by a newer user turn (even within last 5 messages) returns null
  assert.equal(
    helpers.detectInterruptedResumeBanner({
      status: 'done',
      messages: [
        { role: 'llm_notice', level: 'warn', detail: '已达到单轮最大步数限制 (40)' },
        { role: 'user', content: '继续完成收尾' },
        { role: 'assistant', content: '收尾已完成。' },
      ],
    }),
    null
  );
});

/* ---------- 5. PWA Manifest & index.html ---------- */

test('PWA manifest.webmanifest 与 index.html 配置合法完整', () => {
  const manifestUrl = new URL('../public/manifest.webmanifest', import.meta.url);
  assert.ok(existsSync(manifestUrl), 'manifest.webmanifest must exist');
  const manifest = JSON.parse(readFileSync(manifestUrl, 'utf8'));

  assert.equal(manifest.name, 'RegisterHub Lite');
  assert.equal(manifest.short_name, 'RegisterHub');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.background_color, '#09090b');
  assert.equal(manifest.theme_color, '#09090b');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 1);
  const svgIcon = manifest.icons.find((ic) => ic.src === '/logo-community.svg');
  assert.deepEqual(svgIcon, {
    src: '/logo-community.svg',
    sizes: 'any',
    type: 'image/svg+xml',
  });
  for (const ic of manifest.icons) {
    assert.ok(typeof ic.src === 'string' && ic.src.startsWith('/'));
    assert.ok(existsSync(new URL(`../public${ic.src}`, import.meta.url)), `Icon file must exist: ${ic.src}`);
  }

  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /<link\s+rel="manifest"\s+href="\.\/manifest\.webmanifest"\s*\/>/);
  assert.match(html, /<meta\s+name="theme-color"\s+content="#09090b"\s*\/>/);
  assert.match(html, /<meta\s+name="apple-mobile-web-app-capable"\s+content="yes"\s*\/>/);
  assert.match(html, /<meta\s+name="mobile-web-app-capable"\s+content="yes"\s*\/>/);
});

/* ---------- 6. Source-level checks for mobile UX, scroll, tables & zero emojis ---------- */

test('全局样式与页面源码包含 100dvh、pb-safe、视图过滤、快捷指令与响应表格且零 Emoji', () => {
  const readRel = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

  const indexCss = readRel('../src/index.css');
  assert.match(indexCss, /100dvh/);
  assert.match(indexCss, /\.pb-safe\s*\{[\s\S]*env\(safe-area-inset-bottom\)/);
  assert.match(indexCss, /\.no-scrollbar\s*\{/);

  const appShell = readRel('../src/components/AppShell.tsx');
  assert.match(appShell, /h-\[100dvh\]/);
  assert.doesNotMatch(appShell, /\bh-screen\b/);
  assert.match(appShell, /pb-safe/);
  assert.match(appShell, /min-h-\[40px\]/);

  const agentChat = readRel('../src/pages/AgentChatPage.tsx');
  assert.match(agentChat, /chatViewFilter/);
  assert.match(agentChat, /QUICK_COMMAND_PRESETS/);
  assert.match(agentChat, /detectLocalFilePathPaste/);
  assert.match(agentChat, /detectInterruptedResumeBanner/);
  assert.match(agentChat, /data-user-turn-index=/);
  assert.match(agentChat, /distFromBottom\s*>\s*120/);
  assert.match(agentChat, /pb-safe/);
  assert.match(agentChat, /text-\[16px\]\s+leading-[56][\s\S]*sm:text-\[13\.5px\]/);
  assert.match(agentChat, /mobileFilterOpen/);
  assert.match(agentChat, /mobileStatsOpen/);
  assert.match(agentChat, /min-h-\[40px\]\s+w-full\s+justify-center/);
  assert.match(agentChat, /w-full\s+max-w-full[\s\S]*sm:w-\[360px\]/);

  const dashboard = readRel('../src/pages/DashboardPage.tsx');
  assert.match(dashboard, /overflow-y-auto\s+lg:overflow-hidden/);

  const tokenUsage = readRel('../src/pages/TokenUsagePage.tsx');
  assert.match(tokenUsage, /overflow-y-auto\s+lg:overflow-hidden/);

  const fleet = readRel('../src/pages/FleetPage.tsx');
  assert.match(fleet, /overflow-x-auto/);
  assert.match(fleet, /min-w-\[760px\]/);
  assert.match(fleet, /md:hidden/);

  const keysVault = readRel('../src/pages/KeysVaultPage.tsx');
  assert.match(keysVault, /overflow-x-auto/);
  assert.match(keysVault, /min-w-\[780px\]/);
  assert.match(keysVault, /md:hidden/);

  const touchedFiles = [
    '../index.html',
    '../public/manifest.webmanifest',
    '../src/index.css',
    '../src/components/AppShell.tsx',
    '../src/components/agent/AgentReasoningPicker.tsx',
    '../src/components/llm/LlmUsagePanel.tsx',
    '../src/lib/mobileChatHelpers.ts',
    '../src/pages/AgentChatPage.tsx',
    '../src/pages/BuiltinProxiesPage.tsx',
    '../src/pages/DashboardPage.tsx',
    '../src/pages/TokenUsagePage.tsx',
    '../src/pages/FleetPage.tsx',
    '../src/pages/KeysVaultPage.tsx',
  ];
  for (const rel of touchedFiles) {
    const src = readRel(rel);
    assert.equal(EMOJI_RE.test(src), false, `Found prohibited emoji in ${rel}`);
  }
});

test('移动端弹窗防软键盘 resize 闪关、ToolLiveTailBox 浅色主题适配与流式防跳屏守卫锁', () => {
  const readRel = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

  const agentChat = readRel('../src/pages/AgentChatPage.tsx');
  const uiPrimitives = readRel('../src/components/UiPrimitives.tsx');
  const prefsPopover = readRel('../src/components/PreferencesPopover.tsx');
  const reasoningPicker = readRel('../src/components/agent/AgentReasoningPicker.tsx');
  const appTsx = readRel('../src/App.tsx');

  // 1. 禁止任何浮层/下拉菜单在 window.resize 时直接关闭（手机软键盘/地址栏变动会触发 resize 导致秒关）
  const resizeCloseRe = /onResize\s*=\s*\(\)\s*=>\s*(?:\{\s*)?(?:set\w*Open|closeMenu)\s*\(\s*false\s*\)/;
  assert.doesNotMatch(agentChat, resizeCloseRe, 'AgentChatPage popovers must reposition on resize instead of closing');
  assert.doesNotMatch(uiPrimitives, resizeCloseRe, 'UiPrimitives SelectMenu/ActionMenu must reposition on resize instead of closing');
  assert.doesNotMatch(prefsPopover, resizeCloseRe, 'PreferencesPopover must reposition on resize instead of closing');

  // 2. AgentModelPicker 仅桌面精准指针自动聚焦搜索框、移动端 16px 防 iOS 缩放、使用 pointerdown 与 visualViewport
  assert.match(agentChat, /canAutoFocus[\s\S]*\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)/);
  assert.match(agentChat, /text-\[16px\]\s+text-\[var\(--text-primary\)\][\s\S]*sm:text-xs/);
  assert.match(agentChat, /document\.addEventListener\('pointerdown',\s*onDown\)/);
  assert.match(reasoningPicker, /document\.addEventListener\('pointerdown',\s*onDown\)/);

  // 3. ToolLiveTailBox 不得在浅色模式下硬编码 pitch-black bg-zinc-950，须走语义变量
  const tailIdx = agentChat.indexOf('data-tool-live-tail="true"');
  assert.ok(tailIdx > 0, 'ToolLiveTailBox marker must exist');
  const tailBlock = agentChat.slice(tailIdx, tailIdx + 1600);
  assert.doesNotMatch(tailBlock, /(?<!dark:)bg-zinc-950/, 'ToolLiveTailBox must not hardcode dark bg-zinc-950 in light mode');
  assert.match(tailBlock, /bg-\[var\(--bg-surface\)\]/);

  // 4. 流式与输入防跳屏关键守卫：lazyWithPreload 锁挂载路径、方向滞回滚屏、滑窗锁顶与 pagehide 草稿落盘
  assert.match(appTsx, /const useDirectRef = useRef<boolean>\(resolved !== null\)/);
  assert.doesNotMatch(appTsx, /\bh-screen\b/);
  assert.match(agentChat, /const scrollingUp = el\.scrollTop < lastScrollTopRef\.current - 2/);
  assert.match(agentChat, /shouldHoldWindowPin/);
  assert.match(agentChat, /window\.addEventListener\('pagehide',\s*flushPendingDrafts\)/);
});

test('#14 刷新模型目录后失效分组立即回落 all，有效分组保持不重置', () => {
  // 场景 1：原目录含 A/1 与 B/3（2 个分组），选中 B 后刷新目录只剩 A/1（侧栏隐藏）-> 自动回落 all 显示 A/1
  assert.equal(helpers.resolveEffectiveModelPrefix('B', [['A', 1]], 1, 1), 'all');
  // 场景 2：多分组仍在，但所选分组 C 消失 -> 回落 all
  assert.equal(helpers.resolveEffectiveModelPrefix('C', [['A', 2], ['B', 1]], 0, 3), 'all');
  // 场景 3：所选分组 B 刷新后依然存在 -> 保持 B 不无故重置
  assert.equal(helpers.resolveEffectiveModelPrefix('B', [['A', 1], ['B', 2]], 1, 3), 'B');
  // 场景 4：置顶分组在全部置顶、零置顶或分组降为不足 2 组（侧栏/退出入口隐藏）时回落 all，多分组且部分置顶时保留 __pinned__
  assert.equal(helpers.resolveEffectiveModelPrefix('__pinned__', [['A', 2], ['B', 2]], 0, 4), 'all');
  assert.equal(helpers.resolveEffectiveModelPrefix('__pinned__', [['A', 2], ['B', 2]], 4, 4), 'all');
  assert.equal(helpers.resolveEffectiveModelPrefix('__pinned__', [['A', 2]], 1, 2), 'all');
  assert.equal(helpers.resolveEffectiveModelPrefix('__pinned__', [['A', 2], ['B', 2]], 2, 4), '__pinned__');
});
