import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

function loadTsModule(relPath) {
  const url = new URL(relPath, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(url, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const mod = { exports: {} };
  new Function('exports', 'module', outputText)(mod.exports, mod);
  return mod.exports;
}

const qrApi = loadTsModule('../src/lib/qrSvg.ts');

/* ---------- Independent ISO/IEC 18004 QR Verification Decoder ---------- */

const VERSION_SPECS_M = [
  null,
  { v: 1, total: 26, ecc: 10, g1: 1, d1: 16, g2: 0, d2: 0, align: [] },
  { v: 2, total: 44, ecc: 16, g1: 1, d1: 28, g2: 0, d2: 0, align: [6, 18] },
  { v: 3, total: 70, ecc: 26, g1: 1, d1: 44, g2: 0, d2: 0, align: [6, 22] },
  { v: 4, total: 100, ecc: 18, g1: 2, d1: 32, g2: 0, d2: 0, align: [6, 26] },
  { v: 5, total: 134, ecc: 24, g1: 2, d1: 43, g2: 0, d2: 0, align: [6, 30] },
  { v: 6, total: 172, ecc: 16, g1: 4, d1: 27, g2: 0, d2: 0, align: [6, 34] },
  { v: 7, total: 196, ecc: 18, g1: 4, d1: 31, g2: 0, d2: 0, align: [6, 22, 38] },
  { v: 8, total: 242, ecc: 22, g1: 2, d1: 38, g2: 2, d2: 39, align: [6, 24, 42] },
  { v: 9, total: 292, ecc: 22, g1: 3, d1: 36, g2: 2, d2: 37, align: [6, 26, 46] },
  { v: 10, total: 346, ecc: 26, g1: 4, d1: 43, g2: 1, d2: 44, align: [6, 28, 50] },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function assertFinderAt(matrix, top, left) {
  for (let dr = 0; dr < 7; dr++) {
    for (let dc = 0; dc < 7; dc++) {
      const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
      const expected = dist !== 2;
      assert.equal(
        matrix[top + dr][left + dc],
        expected,
        `Finder mismatch at (${top + dr},${left + dc})`
      );
    }
  }
}

function maskPredicate(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: throw new Error(`Invalid mask ${mask}`);
  }
}

function decodeAndVerifyQrMatrix(matrix) {
  const n = matrix.length;
  assert.equal((n - 17) % 4, 0, `Invalid QR dimension: ${n}`);
  const version = (n - 17) / 4;
  assert.ok(version >= 1 && version <= 10, `Version out of range: ${version}`);
  for (const row of matrix) {
    assert.equal(row.length, n, 'QR matrix must be square');
  }

  // 1. Finder patterns (7x7 corners) + fixed dark module + timing patterns
  assertFinderAt(matrix, 0, 0);
  assertFinderAt(matrix, 0, n - 7);
  assertFinderAt(matrix, n - 7, 0);
  assert.equal(matrix[n - 8][8], true, 'Fixed dark module must be dark');
  for (let i = 8; i < n - 8; i++) {
    assert.equal(matrix[6][i], i % 2 === 0, `Horizontal timing mismatch at col ${i}`);
    assert.equal(matrix[i][6], i % 2 === 0, `Vertical timing mismatch at row ${i}`);
  }

  // 2. Format information Copy 1 & Copy 2 must agree and pass BCH(15,5) with Level M (00)
  let fmt1 = 0;
  for (let i = 0; i <= 5; i++) fmt1 |= (matrix[i][8] ? 1 : 0) << i;
  fmt1 |= (matrix[7][8] ? 1 : 0) << 6;
  fmt1 |= (matrix[8][8] ? 1 : 0) << 7;
  fmt1 |= (matrix[8][7] ? 1 : 0) << 8;
  for (let i = 9; i < 15; i++) fmt1 |= (matrix[8][14 - i] ? 1 : 0) << i;

  let fmt2 = 0;
  for (let i = 0; i < 8; i++) fmt2 |= (matrix[8][n - 1 - i] ? 1 : 0) << i;
  for (let i = 8; i < 15; i++) fmt2 |= (matrix[n - 15 + i][8] ? 1 : 0) << i;

  assert.equal(fmt1, fmt2, 'Format info Copy 1 and Copy 2 must match');
  const unmaskedFmt = fmt1 ^ 0x5412;
  const eccBits = (unmaskedFmt >>> 13) & 3;
  const mask = (unmaskedFmt >>> 10) & 7;
  assert.equal(eccBits, 0b00, 'ECC level must be M (00)');
  // Verify BCH(15,5) remainder modulo 0x537 is 0
  let fmtCheck = unmaskedFmt;
  for (let bit = 14; bit >= 10; bit--) {
    if ((fmtCheck >>> bit) & 1) fmtCheck ^= 0x537 << (bit - 10);
  }
  assert.equal(fmtCheck, 0, 'Format info BCH(15,5) check failed');

  // 3. Version information (V7..V10) must agree and pass BCH(18,6)
  if (version >= 7) {
    let v1 = 0;
    let v2 = 0;
    for (let i = 0; i < 18; i++) {
      const a = Math.floor(i / 3);
      const b = n - 11 + (i % 3);
      if (matrix[a][b]) v1 |= 1 << i;
      if (matrix[b][a]) v2 |= 1 << i;
    }
    assert.equal(v1, v2, 'Version info copies must match');
    assert.equal(v1 >>> 12, version, 'Decoded version bits mismatch');
    let vCheck = v1;
    for (let bit = 17; bit >= 12; bit--) {
      if ((vCheck >>> bit) & 1) vCheck ^= 0x1f25 << (bit - 12);
    }
    assert.equal(vCheck, 0, 'Version info BCH(18,6) check failed');
  }

  // 4. Mark function modules to read codewords in zig-zag order
  const spec = VERSION_SPECS_M[version];
  const isFn = Array.from({ length: n }, () => new Array(n).fill(false));
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) isFn[r][c] = true;
  for (let r = 0; r < 9; r++) for (let c = n - 8; c < n; c++) isFn[r][c] = true;
  for (let r = n - 8; r < n; r++) for (let c = 0; c < 9; c++) isFn[r][c] = true;
  for (let i = 0; i < n; i++) { isFn[6][i] = true; isFn[i][6] = true; }
  const centers = spec.align;
  const last = centers.length - 1;
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          isFn[centers[i] + dr][centers[j] + dc] = true;
        }
      }
    }
  }
  if (version >= 7) {
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 3; j++) {
        isFn[i][n - 11 + j] = true;
        isFn[n - 11 + j][i] = true;
      }
    }
  }

  const bits = [];
  let upward = true;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (!isFn[r][c]) {
          const val = matrix[r][c] !== maskPredicate(mask, r, c);
          bits.push(val ? 1 : 0);
        }
      }
    }
    upward = !upward;
  }

  const rawCW = new Uint8Array(spec.total);
  for (let i = 0; i < spec.total; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k];
    rawCW[i] = b;
  }

  // 5. De-interleave blocks & verify every GF(256) Reed-Solomon syndrome == 0
  const blockCount = spec.g1 + spec.g2;
  const dataBlocks = [];
  for (let i = 0; i < spec.g1; i++) dataBlocks.push(new Uint8Array(spec.d1));
  for (let i = 0; i < spec.g2; i++) dataBlocks.push(new Uint8Array(spec.d2));
  const eccBlocks = Array.from({ length: blockCount }, () => new Uint8Array(spec.ecc));

  let idx = 0;
  const maxD = Math.max(spec.d1, spec.d2);
  for (let col = 0; col < maxD; col++) {
    for (let b = 0; b < blockCount; b++) {
      if (col < dataBlocks[b].length) dataBlocks[b][col] = rawCW[idx++];
    }
  }
  for (let col = 0; col < spec.ecc; col++) {
    for (let b = 0; b < blockCount; b++) {
      eccBlocks[b][col] = rawCW[idx++];
    }
  }

  for (let b = 0; b < blockCount; b++) {
    const full = new Uint8Array(dataBlocks[b].length + eccBlocks[b].length);
    full.set(dataBlocks[b], 0);
    full.set(eccBlocks[b], dataBlocks[b].length);
    for (let rootIdx = 0; rootIdx < spec.ecc; rootIdx++) {
      const alpha = GF_EXP[rootIdx];
      let evalVal = 0;
      for (let p = 0; p < full.length; p++) {
        evalVal = gfMul(evalVal, alpha) ^ full[p];
      }
      assert.equal(evalVal, 0, `RS syndrome non-zero for V${version} block ${b} root ${rootIdx}`);
    }
  }

  // 6. Reassemble data bitstream and decode Byte-mode UTF-8 payload
  const dataBits = [];
  for (const blk of dataBlocks) {
    for (const byte of blk) {
      for (let k = 7; k >= 0; k--) dataBits.push((byte >>> k) & 1);
    }
  }
  const readBits = (offset, len) => {
    let v = 0;
    for (let i = 0; i < len; i++) v = (v << 1) | dataBits[offset + i];
    return v;
  };
  const mode = readBits(0, 4);
  assert.equal(mode, 0b0100, 'Mode indicator must be Byte mode (0100)');
  const countBits = version <= 9 ? 8 : 16;
  const byteLen = readBits(4, countBits);
  const payload = new Uint8Array(byteLen);
  let bitPos = 4 + countBits;
  for (let i = 0; i < byteLen; i++) {
    payload[i] = readBits(bitPos, 8);
    bitPos += 8;
  }
  return { version, text: new TextDecoder().decode(payload) };
}

/* ---------- 1. QR Matrix & SVG Tests ---------- */

test('encodeQrMatrix 在短 URL、长 HTTPS 快捷链接、UTF-8 中文与 V10 上限下均可通过完整 ISO/IEC 18004 校验与 RS 解码还原', () => {
  const cases = [
    { label: 'empty', text: '', expectedVersion: 1 },
    { label: 'short-v1', text: 'https://a.co', expectedVersion: 1 },
    {
      label: 'lan-quick-login',
      text: 'http://192.168.1.10:18888/?ql=ABCD-1234-EFGH-5678',
      expectedVersion: 4,
    },
    {
      label: 'long-https-quick-login',
      text: 'https://studio-console.internal.example.com:8443/mother/?ql=ABCD-EFGH-2345-6789&from=mobile-qr-v2&keep=30',
      expectedVersion: 6,
    },
    {
      label: 'version-7-plus-with-version-info',
      text: 'https://mother-console.example.org:18888/auth/callback/?ql=WXYZ-9876-QRST-5432&device=iphone-safari&remember=30&nonce=0123456789abcdef',
      expectedVersion: 8,
    },
    {
      label: 'utf8-multibyte',
      text: 'https://example.com/?ql=AB12-CD34-EF56-GH78#控制台手机扫码登录',
      expectedVersion: 5,
    },
    {
      label: 'v10-max-213-bytes',
      text: 'https://example.com/?ql=ABCD-1234-EFGH-5678&pad=' + 'a'.repeat(213 - 48),
      expectedVersion: 10,
    },
  ];

  for (const tc of cases) {
    const matrix = qrApi.encodeQrMatrix(tc.text);
    const decoded = decodeAndVerifyQrMatrix(matrix);
    assert.equal(decoded.text, tc.text, `Round-trip payload mismatch for ${tc.label}`);
    assert.equal(decoded.version, tc.expectedVersion, `Unexpected QR version for ${tc.label}`);
    assert.equal(matrix.length, 4 * tc.expectedVersion + 17);
  }

  assert.throws(() => qrApi.encodeQrMatrix('x'.repeat(214)), RangeError);
});

test('renderQrSvg 生成单路径 crispEdges 黑白 SVG 且绝不包含任何外部图片或第三方接口 URL', () => {
  const url = 'https://console.example.com/?ql=ABCD-1234-EFGH-5678';
  const svg = qrApi.renderQrSvg(url, { margin: 4, size: 176 });
  assert.ok(svg.startsWith('<svg '), 'SVG should start with <svg');
  assert.ok(svg.endsWith('</svg>'), 'SVG should end with </svg>');
  assert.ok(svg.includes('shape-rendering="crispEdges"'), 'SVG must specify crispEdges');
  assert.ok(svg.includes('width="176"') && svg.includes('height="176"'));
  const pathCount = (svg.match(/<path\b/g) || []).length;
  assert.equal(pathCount, 1, 'SVG must render dark modules in a single <path>');
  assert.ok(!/<image\b/i.test(svg), 'SVG must not embed <image>');
  assert.ok(!/(?:href|src)\s*=\s*["']https?:/i.test(svg), 'SVG must not reference external http(s) assets');
  assert.ok(!/qrserver|googleapis|quickchart/i.test(svg), 'SVG must not reference third-party QR APIs');

  const matrix = qrApi.encodeQrMatrix(url);
  const expectedView = matrix.length + 8;
  assert.ok(svg.includes(`viewBox="0 0 ${expectedView} ${expectedView}"`));
});

/* ---------- 2. Quick-Login URL & Search Helpers ---------- */

test('buildQuickLoginUrl 校验协议、保留端口、去除尾部斜杠并拒绝危险协议与非法地址', () => {
  assert.equal(
    qrApi.buildQuickLoginUrl('https://console.example.com:8443/', 'abcd-1234-efgh-5678'),
    'https://console.example.com:8443/?ql=ABCD-1234-EFGH-5678'
  );
  assert.equal(
    qrApi.buildQuickLoginUrl('http://192.168.1.10:18888///', 'AB12CD34EF56GH78'),
    'http://192.168.1.10:18888/?ql=AB12-CD34-EF56-GH78'
  );
  assert.equal(
    qrApi.buildQuickLoginUrl('https://example.com/studio/', 'ABCD-1234-EFGH-5678'),
    'https://example.com/studio/?ql=ABCD-1234-EFGH-5678'
  );

  for (const badOrigin of [
    '',
    '   ',
    'javascript:alert(1)',
    'JAVASCRIPT:void(0)',
    'data:text/html,<script>alert(1)</script>',
    'ftp://192.168.1.10:21',
    'not-a-valid-url',
    'http://user:pass@192.168.1.10:18888',
  ]) {
    assert.throws(
      () => qrApi.buildQuickLoginUrl(badOrigin, 'ABCD-1234-EFGH-5678'),
      `Expected origin rejection: ${badOrigin}`
    );
  }
  assert.throws(() => qrApi.buildQuickLoginUrl('https://example.com', 'bad!'));
});

test('normalizeQuickLoginCode 仅接受精确 16 位字母数字码并限制超长原始输入', () => {
  assert.equal(qrApi.normalizeQuickLoginCode('abcd1234efgh5678'), 'ABCD-1234-EFGH-5678');
  assert.equal(qrApi.normalizeQuickLoginCode('  abcd-1234-efgh-5678  '), 'ABCD-1234-EFGH-5678');
  assert.equal(qrApi.normalizeQuickLoginCode('ab12 cd34 ef56 gh78'), 'AB12-CD34-EF56-GH78');

  for (const invalid of [
    '',
    '   ',
    'ABCD1234EFGH', // 12 chars (must reject; backend requires exact 16)
    'ABCD-1234-EFGH-567', // 15 chars
    'ABCD-1234-EFGH-56789', // 17 chars
    'ABCD-1234-EFGH-5678-IJKL', // 20 chars
    'A'.repeat(32),
    'A'.repeat(64),
    '-'.repeat(70) + 'ABCD1234EFGH5678', // trimmed > 64
    ' '.repeat(130) + 'ABCD-1234-EFGH-5678', // raw > 128
    'ABCD-1234-EFGH-567!',
    null,
    undefined,
  ]) {
    assert.equal(
      qrApi.normalizeQuickLoginCode(invalid),
      '',
      `Expected empty normalization for: ${String(invalid).slice(0, 32)}`
    );
  }
});

test('extractQuickLoginCodeFromSearch 正确提取归一化 ql 参数并过滤缺失与非法值', () => {
  assert.equal(
    qrApi.extractQuickLoginCodeFromSearch('?ql=abcd-1234-efgh-5678'),
    'ABCD-1234-EFGH-5678'
  );
  assert.equal(
    qrApi.extractQuickLoginCodeFromSearch('?tab=access&ql=abcd1234efgh5678&foo=1'),
    'ABCD-1234-EFGH-5678'
  );
  assert.equal(
    qrApi.extractQuickLoginCodeFromSearch('ql=ab12%20cd34%20ef56%20gh78'),
    'AB12-CD34-EF56-GH78'
  );

  for (const badSearch of [
    '',
    '?',
    '?tab=config',
    '?ql=',
    '?ql=short',
    '?ql=ABCD-1234-EFGH-567',
    '?ql=ABCD-1234-EFGH-56789',
    '?ql=<script>alert(1)</script>',
    '?ql=ABCD-1234-EFGH-5678!',
  ]) {
    assert.equal(
      qrApi.extractQuickLoginCodeFromSearch(badSearch),
      '',
      `Expected empty result for ${badSearch}`
    );
  }
});

/* ---------- 3. Source-Level Frontend Contract Checks ---------- */

test('App.tsx 启动时提取并立即通过 replaceState 剥离 ?ql=，校验本地存储、重置陈旧错误并按权限门控初始密码横幅', () => {
  const appSrc = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.ok(appSrc.includes('extractQuickLoginCodeFromSearch'), 'App.tsx must use extractQuickLoginCodeFromSearch');
  assert.ok(appSrc.includes('window.history.replaceState'), 'App.tsx must strip ?ql= with history.replaceState');
  assert.ok(appSrc.includes("params.delete('ql')"), 'App.tsx must delete ql param before replaceState');
  assert.ok(appSrc.includes("'/api/auth/exchange-quick-code'"), 'App.tsx must exchange quick code');
  assert.ok(appSrc.includes('remember_days: 30'), 'App.tsx quick-login exchange must send remember_days: 30');
  assert.ok(appSrc.includes('getAuthToken() !== res.token'), 'App.tsx must verify localStorage persisted token after ?ql= exchange');
  assert.ok(
    appSrc.includes('浏览器本地存储不可用，无法保存登录会话，请关闭无痕模式或检查存储权限。'),
    'App.tsx must report clear storage error when localStorage fails'
  );
  assert.ok(appSrc.includes('if (!bootQlCode)'), 'App.tsx must clear quickLoginError when !bootQlCode');
  assert.ok(appSrc.includes('must_change_password'), 'App.tsx must track must_change_password');
  assert.ok(
    appSrc.includes("access === 'password'") && appSrc.includes('meta.features.password_change === true'),
    'App.tsx must gate bootstrap password banner to password mode with password_change enabled'
  );
  assert.ok(appSrc.includes('ConsoleAccessNoticeContext.Provider'), 'App.tsx must pass mustChangePassword notice context');
});

test('LoginScreen.tsx 为三端正式版（正式版全系，排除 Demo）开放快捷登录码与 30 天记住本设备并保留移动端 100dvh 布局', () => {
  const loginSrc = readFileSync(new URL('../src/components/LoginScreen.tsx', import.meta.url), 'utf8');
  assert.ok(
    loginSrc.includes("['mother', 'pro', 'community'].includes(meta.edition) && !meta.features?.demo_mode"),
    'LoginScreen must enable managedEdition for mother/pro/community excluding demo_mode'
  );
  assert.ok(
    loginSrc.includes('const allowQuickCode = managedEdition && !unavailable && !isSetup;'),
    'LoginScreen must gate allowQuickCode to managedEdition'
  );
  assert.ok(loginSrc.includes('remember_days'), 'LoginScreen must send remember_days');
  assert.ok(loginSrc.includes('记住本设备（30 天免登录）'), 'LoginScreen must display remember-device checkbox label');
  assert.ok(loginSrc.includes('rememberDevice ? 30 : 7'), 'LoginScreen must map checkbox to 30 or 7 days');
  assert.ok(
    loginSrc.includes('{managedEdition && (\n              <label\n                htmlFor="console-login-remember"'),
    'LoginScreen must gate remember-device checkbox visibility to managedEdition'
  );
  assert.ok(
    loginSrc.includes('? { password, remember_days: rememberDays }') && loginSrc.includes(': { password }'),
    'LoginScreen must gate remember_days payload to managedEdition'
  );
  assert.ok(loginSrc.includes("'/api/auth/exchange-quick-code'"), 'LoginScreen must support manual quick-login code exchange');
  assert.ok(loginSrc.includes('confirmAccess(res, previous'), 'LoginScreen must reuse confirmAccess flow');
  assert.ok(loginSrc.includes('min-h-[100dvh]'), 'LoginScreen must use min-h-[100dvh] for mobile viewports');
  assert.ok(!/\bh-screen\b/.test(loginSrc), 'LoginScreen should not use rigid h-screen');
});

test('ConsoleAccessPage.tsx 接入本地二维码、清理失效票据、响应式防溢出、竞态守卫、404 同步与容量错误区分', () => {
  const pageSrc = readFileSync(new URL('../src/pages/ConsoleAccessPage.tsx', import.meta.url), 'utf8');
  assert.ok(pageSrc.includes("'/api/auth/quick-login-code'"), 'ConsoleAccessPage must call /api/auth/quick-login-code');
  assert.ok(pageSrc.includes("'/api/auth/sessions'"), 'ConsoleAccessPage must call GET /api/auth/sessions');
  assert.ok(pageSrc.includes("'/api/auth/sessions/revoke-all'"), 'ConsoleAccessPage must call POST /api/auth/sessions/revoke-all');
  assert.ok(pageSrc.includes('keep_current: true'), 'Revoke-all must send keep_current: true');
  assert.ok(pageSrc.includes('/api/auth/sessions/${encodeURIComponent(session.id)}'), 'Per-device revoke must call DELETE /api/auth/sessions/{id}');
  assert.ok(pageSrc.includes('useConfirm'), 'Revoke-all must confirm via useConfirm');
  assert.ok(pageSrc.includes('renderQrSvg(') && pageSrc.includes('buildQuickLoginUrl('), 'QR code must use local pure-TS renderQrSvg + buildQuickLoginUrl');
  assert.ok(pageSrc.includes('bg-white p-3 rounded-lg') || pageSrc.includes('rounded-lg border border-zinc-200 bg-white p-3'), 'QR must have white quiet zone container');
  assert.ok(pageSrc.includes("'/api/auth/change-password'"), 'Existing change-password flow must remain intact');
  assert.ok(pageSrc.includes("'/api/auth/logout'"), 'Existing logout flow must remain intact');
  assert.ok(pageSrc.includes('showBootstrapWarning && editable'), 'ConsoleAccessPage must gate bootstrap warning to editable mode');
  assert.ok(pageSrc.includes('xl:grid-cols-2'), 'Outer 2-column grid must use xl:grid-cols-2 to prevent 1024px-1140px overflow');
  assert.ok(pageSrc.includes('sm:flex-row xl:flex-col 2xl:flex-row'), 'QR flex container must switch to column at xl to prevent horizontal overflow');
  assert.ok((pageSrc.match(/setQuickTicket\(null\)/g) || []).length >= 3, 'Must clear quickTicket on password change, revoke-all, and unprotected mode');
  assert.ok(pageSrc.includes('err instanceof RangeError'), 'Must distinguish QR capacity RangeError from invalid origin URL');
  assert.ok(pageSrc.includes('访问地址过长，超出二维码容量上限，请缩短域名或路径'), 'Must display QR capacity limit message on RangeError');
  assert.ok(pageSrc.includes('err instanceof ApiError && err.status === 404'), 'Must refresh sessions list on 404 during single-session revoke');
  assert.ok(pageSrc.includes('sessionsReqRef'), 'loadSessions must use monotonic sequence guard sessionsReqRef');
  assert.ok(!/qrserver|googleapis|quickchart/i.test(pageSrc), 'ConsoleAccessPage must never call third-party QR URLs');
});

test('types.ts 声明 must_change_password、AuthSessionDevice 与 QuickLoginCodeResponse', () => {
  const typesSrc = readFileSync(new URL('../src/types.ts', import.meta.url), 'utf8');
  assert.ok(typesSrc.includes('must_change_password?: boolean'));
  assert.ok(typesSrc.includes('export interface AuthSessionDevice'));
  assert.ok(typesSrc.includes('export interface QuickLoginCodeResponse'));
  assert.ok(typesSrc.includes('server_now?: number'));
});

/* ---------- 4. Phase-3 Audit Behavioral Regressions (#10, #15, #16) ---------- */

test('#10 手输快捷码确认中断恢复：瞬时失败内存暂存并重检确认不重放；拒绝/校验失败/改输入/卸载清理；迟到旧确认不覆盖新登录', async () => {
  // 加载真实 consoleAccess.ts + api.ts 校验 confirmAccess 与 shouldCommit 守卫
  const storage = new Map();
  const prevLS = globalThis.localStorage;
  const prevFetch = globalThis.fetch;
  globalThis.localStorage = {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };

  const loadModule = (rel, mocks = {}) => {
    const { outputText } = ts.transpileModule(readFileSync(new URL(rel, import.meta.url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    });
    const mod = { exports: {} };
    new Function('exports', 'module', 'require', outputText)(mod.exports, mod, (spec) => {
      if (Object.prototype.hasOwnProperty.call(mocks, spec)) return mocks[spec];
      throw new Error(`Unexpected import: ${spec}`);
    });
    return mod.exports;
  };

  try {
    const apiMod = loadModule('../src/lib/api.ts', {
      './i18n': { getCurrentLang: () => 'zh' },
    });
    const accessMod = loadModule('../src/lib/consoleAccess.ts', {
      './api': apiMod,
    });

    // 1) 提取 LoginScreen 实际 finishAuthResponse / handleRecheckClick / handleSubmit / clearPendingReceipt
    const loginUrl = new URL('../src/components/LoginScreen.tsx', import.meta.url);
    const loginSrc = readFileSync(loginUrl, 'utf8');
    const loginTree = ts.createSourceFile(loginUrl.pathname, loginSrc, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const wanted = ['clearPendingReceipt', 'finishAuthResponse', 'handleRecheckClick', 'handleSubmit'];
    const decls = new Map();
    const walk = (n) => {
      if (ts.isVariableDeclaration(n)) {
        const nm = n.name.getText(loginTree);
        if (wanted.includes(nm)) decls.set(nm, n.getText(loginTree));
      }
      ts.forEachChild(n, walk);
    };
    walk(loginTree);
    for (const nm of wanted) assert.ok(decls.has(nm), `Missing LoginScreen decl ${nm}`);

    let exchangeCalls = 0;
    let confirmMode = 'transient_503';
    let slowGate = null;
    const okJson = (obj) => new Response(JSON.stringify(obj), { status: 200, headers: { 'content-type': 'application/json' } });
    globalThis.fetch = async (url, init) => {
      const path = String(url);
      if (path === '/api/auth/exchange-quick-code') {
        exchangeCalls += 1;
        return okJson({ ok: true, token: `tok_quick_${exchangeCalls}` });
      }
      if (path === '/api/auth/login') {
        return okJson({ ok: true, token: 'tok_password_newer' });
      }
      if (confirmMode === 'transient_503' && path === '/api/auth/me') {
        return new Response(JSON.stringify({ detail: 'upstream unavailable' }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (confirmMode === 'reject_401' && path === '/api/auth/me') {
        return new Response(JSON.stringify({ detail: 'expired' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (confirmMode === 'slow_then_ok' && path === '/api/auth/me' && slowGate) {
        await slowGate.promise;
      }
      if (path === '/api/auth/status') {
        return okJson({ auth_required: true, initialized: true, env_managed: false });
      }
      if (path === '/api/auth/me') {
        const auth = String(new Headers(init?.headers || {}).get('authorization') || '');
        return okJson({ authenticated: auth.startsWith('Bearer tok_') });
      }
      if (path === '/api/console/meta') {
        return okJson({ edition: 'mother', features: { demo_mode: false, password_change: true } });
      }
      throw new Error(`Unexpected fetch: ${path}`);
    };

    const makeHarness = () => {
      const successes = [];
      let parentRechecks = 0;
      const st = {
        managedEdition: true,
        unavailable: false,
        isSetup: false,
        allowQuickCode: true,
        loginMethod: 'quick',
        quickCode: 'ABCD-1234-EFGH-5678',
        password: '',
        confirmPw: '',
        rememberDevice: true,
        loading: false,
        error: '',
        pendingReceiptRef: { current: null },
        authAttemptSeqRef: { current: 0 },
        mountedRef: { current: true },
        useCallback: (fn) => fn,
        t: (zh) => zh,
        localizeText: (s) => s,
        resolveManualQuickCode: (s) => qrApi.normalizeQuickLoginCode(s),
        apiFetch: apiMod.apiFetch,
        getAuthToken: apiMod.getAuthToken,
        setAuthToken: apiMod.setAuthToken,
        confirmAccess: accessMod.confirmAccess,
        isTransientAccessConfirmError: accessMod.isTransientAccessConfirmError,
        setLoading: (v) => { st.loading = v; },
        setError: (v) => { st.error = v; },
        onSuccess: (v) => { successes.push(v); },
        onRecheck: () => { parentRechecks += 1; },
      };
      const compiled = ts.transpileModule(
        `${wanted.map((n) => 'const ' + decls.get(n) + ';').join('\n')}\nreturn { ${wanted.join(',')} };`,
        { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
      ).outputText;
      const fns = new Function('st', `with (st) {\n${compiled}\n}`)(st);
      return { st, fns, successes, getParentRechecks: () => parentRechecks };
    };

    // 场景 A：瞬时 503 中断 -> 不持久化、不进入控制台；点「重新检查」只重试确认（不重放码），成功后持久化进入
    const h1 = makeHarness();
    await h1.fns.handleSubmit({ preventDefault() {} });
    assert.equal(exchangeCalls, 1);
    assert.equal(apiMod.getAuthToken(), '');
    assert.equal(h1.successes.length, 0);
    assert.ok(h1.st.pendingReceiptRef.current, 'transient confirm failure must keep receipt in memory');

    confirmMode = 'ok';
    await h1.fns.handleRecheckClick();
    assert.equal(exchangeCalls, 1, 'recheck must NOT re-exchange spent quick code');
    assert.equal(apiMod.getAuthToken(), 'tok_quick_1');
    assert.equal(h1.successes.length, 1);
    assert.equal(h1.st.pendingReceiptRef.current, null);
    assert.equal(h1.getParentRechecks(), 0);

    // 场景 A2：瞬时 503 中断后，原输入不变直接按 Enter / 点主提交按钮 -> 也只重新确认，不重复兑换一次性码
    apiMod.setAuthToken('');
    confirmMode = 'transient_503';
    const h1b = makeHarness();
    await h1b.fns.handleSubmit({ preventDefault() {} });
    const exchangeBeforeEnter = exchangeCalls;
    assert.equal(apiMod.getAuthToken(), '');
    assert.ok(h1b.st.pendingReceiptRef.current);
    confirmMode = 'ok';
    await h1b.fns.handleSubmit({ preventDefault() {} });
    assert.equal(exchangeCalls, exchangeBeforeEnter, 'Enter / primary submit must NOT re-exchange spent quick code');
    assert.equal(apiMod.getAuthToken(), `tok_quick_${exchangeBeforeEnter}`);
    assert.equal(h1b.successes.length, 1);
    assert.equal(h1b.st.pendingReceiptRef.current, null);

    // 场景 A3：源码守卫确保重复点击已选页签不会清掉待确认回执
    assert.match(loginSrc, /if\s*\(loginMethod\s*===\s*'quick'\)\s*return;/);
    assert.match(loginSrc, /if\s*\(loginMethod\s*===\s*'password'\)\s*return;/);

    // 场景 B：401 拒绝 -> 清理待确认回执，不持久化，提示重新获取
    apiMod.setAuthToken('');
    confirmMode = 'reject_401';
    const h2 = makeHarness();
    await h2.fns.handleSubmit({ preventDefault() {} });
    assert.equal(apiMod.getAuthToken(), '');
    assert.equal(h2.st.pendingReceiptRef.current, null);
    assert.match(h2.st.error, /重新获取/);

    // 场景 C：输入/方式变更与组件卸载清理回执，且迟到的旧确认绝不覆盖新登录
    apiMod.setAuthToken('');
    confirmMode = 'slow_then_ok';
    slowGate = Promise.withResolvers();
    const h3 = makeHarness();
    const staleSubmit = h3.fns.handleSubmit({ preventDefault() {} });
    await Promise.resolve();
    await Promise.resolve();
    // 模拟用户在旧确认返回前切换到密码登录并完成新登录
    h3.fns.clearPendingReceipt();
    assert.equal(h3.st.pendingReceiptRef.current, null);
    confirmMode = 'ok';
    h3.st.loginMethod = 'password';
    h3.st.password = 'new-valid-pass';
    await h3.fns.handleSubmit({ preventDefault() {} });
    assert.equal(apiMod.getAuthToken(), 'tok_password_newer');
    assert.equal(h3.successes.length, 1);

    // 放行旧的快捷码确认响应 -> 必须被 shouldCommit 拦截，不能覆盖 tok_password_newer，也不能二次 onSuccess
    slowGate.resolve();
    await staleSubmit;
    assert.equal(apiMod.getAuthToken(), 'tok_password_newer');
    assert.equal(h3.successes.length, 1);
  } finally {
    globalThis.localStorage = prevLS;
    globalThis.fetch = prevFetch;
  }
});

test('#15 computeQuickCodeDeadline 与倒计时：10s 延迟、+-30s 时钟偏移、过期响应、字段缺失、旧响应与休眠恢复', () => {
  const { outputText } = ts.transpileModule(
    readFileSync(new URL('../src/lib/consoleAccess.ts', import.meta.url), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }
  );
  const accessMod = { exports: {} };
  new Function('exports', 'module', 'require', outputText)(accessMod.exports, accessMod, () => ({
    ApiError: class extends Error {},
    apiFetch: async () => ({}),
    getAuthToken: () => '',
    setAuthToken: () => {},
  }));
  const { computeQuickCodeDeadline } = accessMod.exports;

  // 1) 响应延迟 10 秒：以请求开始时刻起算，120s 码只剩 110s
  const delayed = computeQuickCodeDeadline(
    { expires_in: 120, expires_at: 1_700_000_120, server_now: 1_700_000_000 },
    1_700_000_000_000,
    1_700_000_010_000
  );
  assert.equal(delayed.kind, 'active');
  assert.equal(delayed.remainingSec, 110);

  // 2) 设备时钟快 30 秒：有 server_now 时不受客户端偏移影响，仍约 120s
  const ahead30 = computeQuickCodeDeadline(
    { expires_in: 120, expires_at: 1_700_000_120, server_now: 1_700_000_000 },
    1_700_000_030_000,
    1_700_000_030_000
  );
  assert.equal(ahead30.kind, 'active');
  assert.equal(ahead30.remainingSec, 120);

  // 3) 设备时钟慢 30 秒：有 server_now 时仍为 120s
  const behind30 = computeQuickCodeDeadline(
    { expires_in: 120, expires_at: 1_700_000_120, server_now: 1_700_000_000 },
    1_699_999_970_000,
    1_699_999_970_000
  );
  assert.equal(behind30.kind, 'active');
  assert.equal(behind30.remainingSec, 120);

  // 4) 服务端剩余时长超过 expires_in 上限时，最多计到原有效期 expires_in
  const capped = computeQuickCodeDeadline(
    { expires_in: 120, expires_at: 1_700_000_300, server_now: 1_700_000_000 },
    1_700_000_000_000,
    1_700_000_000_000
  );
  assert.equal(capped.kind, 'active');
  assert.equal(capped.remainingSec, 120);

  // 5) 已过期响应：下限为 0，明确归类 expired
  const expiredByServer = computeQuickCodeDeadline(
    { expires_in: 120, expires_at: 1_700_000_000, server_now: 1_700_000_005 },
    1_700_000_000_000,
    1_700_000_000_000
  );
  assert.equal(expiredByServer.kind, 'expired');
  assert.equal(expiredByServer.remainingSec, 0);

  const expiredZeroIn = computeQuickCodeDeadline(
    { expires_in: 0 },
    1_700_000_000_000,
    1_700_000_000_000
  );
  assert.equal(expiredZeroIn.kind, 'expired');
  assert.equal(expiredZeroIn.remainingSec, 0);

  // 6) 字段缺失：与已过期明确区分，返回 missing
  const missing = computeQuickCodeDeadline({ ok: true, code: 'ABCD-1234-EFGH-5678' }, 1_700_000_000_000, 1_700_000_000_000);
  assert.equal(missing.kind, 'missing');

  // 7) 兼容旧后端（无 server_now）：10s 延迟同样保守为 110s，且不高于 expires_at
  const legacyDelayed = computeQuickCodeDeadline(
    { expires_in: 120, expires_at: 1_700_000_120 },
    1_700_000_000_000,
    1_700_000_010_000
  );
  assert.equal(legacyDelayed.kind, 'active');
  assert.equal(legacyDelayed.remainingSec, 110);

  // 8) 休眠 95s 后切回前台重算：剩余立即从 120s 降至 25s；休眠 130s 降至 0s
  const pageSrc = readFileSync(new URL('../src/pages/ConsoleAccessPage.tsx', import.meta.url), 'utf8');
  assert.ok(pageSrc.includes('computeQuickCodeDeadline(res, reqStartedAt'), 'ConsoleAccessPage must compute deadline from reqStartedAt');
  assert.ok(pageSrc.includes("document.addEventListener('visibilitychange', onWake)"), 'Countdown must recalculate on visibilitychange');
  assert.ok(pageSrc.includes("window.addEventListener('focus', onWake)"), 'Countdown must recalculate on focus');
  const afterSleep95 = Math.max(0, Math.ceil((ahead30.deadlineMs - (1_700_000_030_000 + 95_000)) / 1000));
  const afterSleep130 = Math.max(0, Math.ceil((ahead30.deadlineMs - (1_700_000_030_000 + 130_000)) / 1000));
  assert.equal(afterSleep95, 25);
  assert.equal(afterSleep130, 0);
});

test('#16 ConsoleAccessPage 踢出设备 A 进行中时，设备 B 与批量踢出按钮均禁用且结束后恢复', async () => {
  const pageUrl = new URL('../src/pages/ConsoleAccessPage.tsx', import.meta.url);
  const pageSrc = readFileSync(pageUrl, 'utf8');
  assert.ok(pageSrc.includes('const revokeBusy = Boolean(revokingId) || revokingAll;'));
  assert.ok(pageSrc.includes('disabled={revokeBusy}'), 'All device revoke buttons must disable while revokingId or revokingAll');
  assert.ok(pageSrc.includes('disabled={revokeBusy || otherSessionCount === 0}'), 'Batch revoke button must also disable during single revoke');

  const tree = ts.createSourceFile(pageUrl.pathname, pageSrc, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const wanted = ['revokeSession', 'revokeAllOtherSessions'];
  const decls = new Map();
  const walk = (n) => {
    if (ts.isVariableDeclaration(n)) {
      const nm = n.name.getText(tree);
      if (wanted.includes(nm)) decls.set(nm, n.getText(tree));
    }
    ts.forEachChild(n, walk);
  };
  walk(tree);

  const reqA = Promise.withResolvers();
  const reqB = Promise.withResolvers();
  const deleteCalls = [];
  const state = {
    revokingId: null,
    revokingAll: false,
    otherSessionCount: 2,
    ApiError: class extends Error {},
    t: (zh) => zh,
    localizeText: (s) => s,
    push() {},
    confirm: async () => true,
    loadSessions: async () => {},
    setQuickTicket() {},
    setQuickError() {},
    setRevokingId(v) { state.revokingId = v; },
    setRevokingAll(v) { state.revokingAll = v; },
    apiFetch(url) {
      deleteCalls.push(url);
      if (url.includes('dev_a')) return reqA.promise;
      return reqB.promise;
    },
  };
  const compiledRevoke = ts.transpileModule(
    `const revokeBusy = Boolean(revokingId) || revokingAll;\n${wanted.map((n) => 'const ' + decls.get(n) + ';').join('\n')}\nreturn { revokeSession, revokeAllOtherSessions, revokeBusy };`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }
  ).outputText;
  const renderHandlers = () => new Function('state', `with (state) {\n${compiledRevoke}\n}`)(state);

  const h0 = renderHandlers();
  assert.equal(h0.revokeBusy, false);
  const pA = h0.revokeSession({ id: 'dev_a', is_current: false });
  assert.equal(state.revokingId, 'dev_a');

  // A 请求进行中：设备 B 按钮和批量踢出按钮均处于 disabled (revokeBusy=true)，强行调用也不会发第二个请求
  const hBusy = renderHandlers();
  assert.equal(hBusy.revokeBusy, true);
  await hBusy.revokeSession({ id: 'dev_b', is_current: false });
  await hBusy.revokeAllOtherSessions();
  assert.deepEqual(deleteCalls, ['/api/auth/sessions/dev_a']);

  // A 完成后恢复可用，再点设备 B 正常发起请求
  reqA.resolve({ ok: true });
  await pA;
  const hAfter = renderHandlers();
  assert.equal(hAfter.revokeBusy, false);
  const pB = hAfter.revokeSession({ id: 'dev_b', is_current: false });
  reqB.resolve({ ok: true });
  await pB;
  assert.deepEqual(deleteCalls, ['/api/auth/sessions/dev_a', '/api/auth/sessions/dev_b']);
});
