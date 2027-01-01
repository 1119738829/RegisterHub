import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Eye, EyeOff, KeyRound, Layers, QrCode, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import { apiFetch, getAuthToken, setAuthToken } from '../lib/api';
import { accessMode, confirmAccess, isTransientAccessConfirmError, type VerifiedAccess } from '../lib/consoleAccess';
import { localizeMetaSubtitle, useI18n } from '../lib/i18n';
import { extractQuickLoginCodeFromSearch, normalizeQuickLoginCode } from '../lib/qrSvg';
import type { AuthStatus, ConsoleMeta } from '../types';
import { Button } from './UiPrimitives';

function resolveManualQuickCode(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return extractQuickLoginCodeFromSearch(parsed.search);
    } catch {
      return '';
    }
  }
  return normalizeQuickLoginCode(trimmed);
}

export function LoginScreen({
  meta,
  authStatus,
  onSuccess,
  onRecheck,
  initialError = '',
}: {
  meta: ConsoleMeta | null;
  authStatus: AuthStatus;
  onSuccess: (verified?: VerifiedAccess) => void;
  onRecheck: () => void;
  initialError?: string;
}) {
  const { t, lang, localizeText } = useI18n();
  const managedEdition = Boolean(
    meta && ['mother', 'pro', 'community'].includes(meta.edition) && !meta.features?.demo_mode
  );
  const unavailable = managedEdition && !['password', 'managed'].includes(accessMode(meta, authStatus));
  const isSetup = !managedEdition && !authStatus.initialized;
  const allowQuickCode = managedEdition && !unavailable && !isSetup;
  const [loginMethod, setLoginMethod] = useState<'password' | 'quick'>('password');
  const [password, setPassword] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [quickCode, setQuickCode] = useState('');
  const [rememberDevice, setRememberDevice] = useState(true);
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(initialError);
  const pendingReceiptRef = useRef<{
    res: { ok: boolean; token: string };
    previous: string;
    fromQuickCode: boolean;
    normalizedCode?: string;
    rememberDays?: number;
  } | null>(null);
  const authAttemptSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const clearPendingReceipt = useCallback(() => {
    pendingReceiptRef.current = null;
    authAttemptSeqRef.current += 1;
    setLoading(false);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pendingReceiptRef.current = null;
      authAttemptSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (initialError) {
      setError(initialError);
    }
  }, [initialError]);

  const finishAuthResponse = async (
    res: { ok: boolean; token: string },
    previous: string,
    opts?: { fromQuickCode?: boolean; normalizedCode?: string; rememberDays?: number; attemptSeq?: number }
  ) => {
    const fromQuickCode = Boolean(opts?.fromQuickCode);
    const attemptSeq = opts?.attemptSeq ?? authAttemptSeqRef.current;
    const isCurrentAttempt = () => mountedRef.current && authAttemptSeqRef.current === attemptSeq;

    if (managedEdition) {
      try {
        const verified = await confirmAccess(res, previous, false, isCurrentAttempt);
        if (!isCurrentAttempt()) return;
        pendingReceiptRef.current = null;
        onSuccess(verified);
      } catch (err) {
        if (!isCurrentAttempt()) return;
        if (fromQuickCode && isTransientAccessConfirmError(err)) {
          pendingReceiptRef.current = {
            res,
            previous,
            fromQuickCode: true,
            normalizedCode: opts?.normalizedCode,
            rememberDays: opts?.rememberDays,
          };
          setError(
            t(
              '快捷登录已提交但状态确认中断，请点击「重新检查」重试验证。',
              'Quick sign-in exchanged, but status verification was interrupted. Click Recheck to retry.'
            )
          );
          return;
        }
        pendingReceiptRef.current = null;
        if (fromQuickCode) {
          setError(
            t(
              '快捷登录验证失效，请重新获取快捷登录码或改用密码登录。',
              'Quick sign-in verification failed. Generate a new quick code or sign in with password.'
            )
          );
        } else {
          setError(t('未能确认登录状态，请重新检查。', 'Could not confirm sign-in. Recheck access.'));
        }
      }
    } else if (res?.token) {
      if (!isCurrentAttempt()) return;
      setAuthToken(res.token);
      onSuccess();
    } else {
      setError(t('服务器未返回有效会话令牌', 'Server did not return a valid session token'));
    }
  };

  const handleRecheckClick = async () => {
    if (loading) return;
    const pending = pendingReceiptRef.current;
    if (!pending) {
      onRecheck();
      return;
    }
    const attemptSeq = ++authAttemptSeqRef.current;
    setLoading(true);
    setError('');
    try {
      await finishAuthResponse(pending.res, pending.previous, {
        fromQuickCode: pending.fromQuickCode,
        normalizedCode: pending.normalizedCode,
        rememberDays: pending.rememberDays,
        attemptSeq,
      });
    } finally {
      if (mountedRef.current && authAttemptSeqRef.current === attemptSeq) {
        setLoading(false);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (unavailable || loading) return;
    const rememberDays = rememberDevice ? 30 : 7;

    if (allowQuickCode && loginMethod === 'quick') {
      const normalizedCode = resolveManualQuickCode(quickCode);
      const pending = pendingReceiptRef.current;
      // 确认中断后若输入与记住设备选项未变，按 Enter 或点主按钮直接复检内存回执，绝不重复兑换一次性登录码
      if (
        pending &&
        pending.fromQuickCode &&
        normalizedCode &&
        pending.normalizedCode === normalizedCode &&
        pending.rememberDays === rememberDays
      ) {
        await handleRecheckClick();
        return;
      }
      clearPendingReceipt();
      const attemptSeq = authAttemptSeqRef.current;
      setError('');
      if (!normalizedCode) {
        setError(
          t(
            '请输入有效的 16 位快捷登录码（例如 XXXX-XXXX-XXXX-XXXX）',
            'Enter a valid 16-character quick-login code (e.g. XXXX-XXXX-XXXX-XXXX).'
          )
        );
        return;
      }
      setLoading(true);
      try {
        const previous = getAuthToken();
        const res = await apiFetch<{ ok: boolean; token: string }>('/api/auth/exchange-quick-code', {
          method: 'POST',
          body: JSON.stringify({ code: normalizedCode, remember_days: rememberDays }),
          skipAuthRedirect: true,
        });
        if (!mountedRef.current || authAttemptSeqRef.current !== attemptSeq) return;
        await finishAuthResponse(res, previous, {
          fromQuickCode: true,
          normalizedCode,
          rememberDays,
          attemptSeq,
        });
      } catch (err) {
        if (!mountedRef.current || authAttemptSeqRef.current !== attemptSeq) return;
        setError(
          err instanceof Error
            ? localizeText(err.message)
            : t('快捷登录码无效、已过期或已被使用', 'Quick-login code is invalid, expired, or already used.')
        );
      } finally {
        if (mountedRef.current && authAttemptSeqRef.current === attemptSeq) {
          setLoading(false);
        }
      }
      return;
    }

    clearPendingReceipt();
    const attemptSeq = authAttemptSeqRef.current;
    setError('');

    if (!password.trim()) {
      setError(t('请输入访问密码', 'Please enter your access password'));
      return;
    }
    if (isSetup && password.length < 4) {
      setError(t('初始化访问密码至少需要 4 位字符', 'Initial access password must be at least 4 characters'));
      return;
    }
    if (isSetup && password !== confirmPw) {
      setError(t('两次输入的密码不一致', 'Passwords do not match'));
      return;
    }

    setLoading(true);
    try {
      const previous = getAuthToken();
      const endpoint = isSetup ? '/api/auth/setup' : '/api/auth/login';
      const bodyPayload = managedEdition
        ? { password, remember_days: rememberDays }
        : { password };
      const res = await apiFetch<{ ok: boolean; token: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(bodyPayload),
        skipAuthRedirect: true,
      });
      if (!mountedRef.current || authAttemptSeqRef.current !== attemptSeq) return;
      await finishAuthResponse(res, previous, { fromQuickCode: false, attemptSeq });
    } catch (err) {
      if (!mountedRef.current || authAttemptSeqRef.current !== attemptSeq) return;
      setError(err instanceof Error ? localizeText(err.message) : t('认证失败', 'Authentication failed'));
    } finally {
      if (mountedRef.current && authAttemptSeqRef.current === attemptSeq) {
        setLoading(false);
      }
    }
  };

  const brand = meta?.brand || 'AutoRegister Studio';
  const subtitle = meta?.subtitle
    ? localizeMetaSubtitle(meta?.edition, meta.subtitle, lang)
    : t('自动化注册舰队控制台', 'Automated Registration Fleet Console');

  return (
    <div className="grid min-h-[100dvh] w-full grid-cols-1 overflow-x-hidden overflow-y-auto bg-zinc-50 dark:bg-zinc-950 lg:h-[100dvh] lg:grid-cols-2 lg:overflow-hidden">
      {/* 左侧品牌宣言面（极简双栏风格） */}
      <div className="hidden flex-col justify-between border-r border-zinc-200 bg-zinc-950 p-10 text-zinc-100 dark:border-zinc-800 lg:flex">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-zinc-950">
            <Layers className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight">{brand}</div>
            <div className="text-[11px] text-zinc-400">
              v{meta?.version || '3.1.1'} ·{' '}
              {meta?.edition === 'pro'
                ? t('PRO 商业版', 'PRO Edition')
                : meta?.edition === 'community'
                  ? t('开源社区版', 'Community Edition')
                  : t('母港旗舰版', 'Mother Ship Edition')}
            </div>
          </div>
        </div>

        <div className="max-w-md space-y-6">
          <h1 className="text-3xl font-semibold leading-tight tracking-tight text-white">
            {t(
              '服务探活、舰队编排、API Key 验活与复利资产的一体化中枢。',
              'Unified control plane for service health, fleet orchestration, API key verification, and compounding playbooks.'
            )}
          </h1>
          <div className="space-y-3 text-xs text-zinc-400">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <span>
                {t(
                  '控制台访问与会话管理',
                  'Console access and session management'
                )}
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <KeyRound className="h-4 w-4 text-sky-400" />
              <span>
                {t(
                  'API Key 全景资产金库 · SSE 实时在线验活与 One-API 一键交付',
                  'Full-spectrum API Key vault · Live SSE verification & one-click One-API export'
                )}
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <Sparkles className="h-4 w-4 text-violet-400" />
              <span>
                {t(
                  '跨站重复失败「1记→2抽→3锁」复利升级引擎与战例检索墙',
                  'Cross-site 1-Log → 2-Extract → 3-Lock compounding engine & case study wall'
                )}
              </span>
            </div>
          </div>
        </div>

        <div className="text-[11px] text-zinc-500">
          {subtitle}
        </div>
      </div>

      {/* 右侧认证卡片 */}
      <div className="flex min-h-full flex-col items-center justify-center overflow-y-auto p-4 sm:p-6">
        <div className="my-auto w-full max-w-sm space-y-5 rounded-xl border border-zinc-200 bg-white p-5 shadow-sm sm:p-7 dark:border-zinc-800 dark:bg-zinc-900/70">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-[11px] font-medium text-zinc-600 dark:border-zinc-800 dark:bg-zinc-800/80 dark:text-zinc-300">
              <span>
                {meta?.edition === 'pro'
                  ? 'PRO Studio'
                  : meta?.edition === 'community'
                    ? 'RegisterHub Lite'
                    : 'Mother Ship'}
              </span>
            </div>
            <h2 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
              {unavailable ? t('控制台暂未开放', 'Console unavailable')
                : isSetup ? t('初始化控制台访问密码', 'Initialize Console Access Password') : t('登录控制台', 'Sign In to Console')}
            </h2>
            <p className="text-xs leading-5 text-zinc-500 dark:text-zinc-400">
              {unavailable
                ? t('请先在服务器上以仅本机模式启动控制台，再到「系统设置 → 访问密码」完成初始化。', 'Start the console in local-only mode on the server, then set the password under Settings → Access.')
                : loginMethod === 'quick' && allowQuickCode
                ? t(
                    '输入或粘贴电脑端生成的 16 位一次性快捷登录码（2 分钟有效）。',
                    'Enter or paste the 16-character one-time quick-login code generated on desktop (valid for 2 minutes).'
                  )
                : managedEdition
                ? authStatus.env_managed
                  ? t('访问密码由服务器环境配置管理。', 'Server configuration manages the access password.')
                  : t('此工作台已启用访问密码。', 'This console requires a password.')
                : isSetup
                ? t(
                    '首次启动请设置本地管理员口令（使用 PBKDF2-SHA256 落盘，绝不明文保存）。',
                    'Set a local admin password for first launch (stored with PBKDF2-SHA256, never in plaintext).'
                  )
                : t(
                    '输入已初始化的本地访问密码或环境变量访问令牌。',
                    'Enter your initialized local access password or environment access token.'
                  )}
            </p>
          </div>

          {allowQuickCode && (
            <div
              role="tablist"
              aria-label={t('登录方式', 'Sign-in method')}
              className="grid grid-cols-2 rounded-lg border border-zinc-200 bg-zinc-100/80 p-0.5 dark:border-zinc-800 dark:bg-zinc-950"
            >
              <button
                type="button"
                role="tab"
                aria-selected={loginMethod === 'password'}
                onClick={() => {
                  if (loginMethod === 'password') return;
                  clearPendingReceipt();
                  setLoginMethod('password');
                  setError('');
                }}
                className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  loginMethod === 'password'
                    ? 'bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50'
                    : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>{t('密码登录', 'Password')}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={loginMethod === 'quick'}
                onClick={() => {
                  if (loginMethod === 'quick') return;
                  clearPendingReceipt();
                  setLoginMethod('quick');
                  setError('');
                }}
                className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  loginMethod === 'quick'
                    ? 'bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50'
                    : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
              >
                <QrCode className="h-3.5 w-3.5" />
                <span>{t('快捷登录码', 'Quick Code')}</span>
              </button>
            </div>
          )}

          {unavailable ? (
            <Button type="button" onClick={onRecheck} className="w-full">
              <RefreshCw className="h-4 w-4" />{t('重新检查', 'Recheck')}
            </Button>
          ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {allowQuickCode && loginMethod === 'quick' ? (
              <div className="space-y-1.5">
                <label htmlFor="console-login-quick-code" className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  {t('16 位快捷登录码', '16-Character Quick-Login Code')}
                </label>
                <input
                  id="console-login-quick-code"
                  type="text"
                  autoComplete="one-time-code"
                  autoCapitalize="characters"
                  spellCheck={false}
                  autoFocus
                  value={quickCode}
                  onChange={(e) => {
                    clearPendingReceipt();
                    setQuickCode(e.target.value);
                  }}
                  placeholder="XXXX-XXXX-XXXX-XXXX"
                  className="h-10 w-full rounded-lg border border-zinc-200 bg-white px-3 font-mono text-sm tracking-wider text-zinc-900 uppercase placeholder:tracking-normal placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
                <p className="text-[11px] leading-4 text-zinc-500 dark:text-zinc-400">
                  {t(
                    '在已登录设备的「系统设置 → 访问密码」生成，也可直接粘贴完整扫码链接。',
                    'Generate under Settings → Access on a signed-in device, or paste the full QR link.'
                  )}
                </p>
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <label htmlFor="console-login-password" className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    {isSetup ? t('设置访问密码', 'Set Access Password') : t('访问密码', 'Access password')}
                  </label>
                  <div className="relative">
                    <input
                      id="console-login-password"
                      autoComplete={isSetup ? 'new-password' : 'current-password'}
                      type={showPw ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => {
                        clearPendingReceipt();
                        setPassword(e.target.value);
                      }}
                      autoFocus
                      placeholder={isSetup ? t('至少 4 位字符', 'At least 4 characters') : t('输入访问密码', 'Enter access password')}
                      className="h-10 w-full rounded-lg border border-zinc-200 bg-white pr-10 pl-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPw((s) => !s)}
                      aria-label={showPw ? t('隐藏密码', 'Hide password') : t('显示密码', 'Show password')}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                    >
                      {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {isSetup && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      {t('确认访问密码', 'Confirm Access Password')}
                    </label>
                    <input
                      type={showPw ? 'text' : 'password'}
                      value={confirmPw}
                      onChange={(e) => {
                        clearPendingReceipt();
                        setConfirmPw(e.target.value);
                      }}
                      placeholder={t('再次输入以确认', 'Re-enter password to confirm')}
                      className="h-10 w-full rounded-lg border border-zinc-200 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                )}
              </>
            )}

            {managedEdition && (
              <label
                htmlFor="console-login-remember"
                className="flex items-center gap-2 select-none text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer"
              >
                <span className="relative inline-flex h-4 w-4 shrink-0 items-center justify-center">
                  <input
                    id="console-login-remember"
                    type="checkbox"
                    checked={rememberDevice}
                    onChange={(e) => {
                      clearPendingReceipt();
                      setRememberDevice(e.target.checked);
                    }}
                    className="peer sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className={`flex h-4 w-4 items-center justify-center rounded border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-zinc-400/70 ${
                      rememberDevice
                        ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                        : 'border-zinc-300 bg-white dark:border-zinc-700 dark:bg-zinc-950'
                    }`}
                  >
                    {rememberDevice && <Check className="h-3 w-3 stroke-[2.75]" />}
                  </span>
                </span>
                <span>{t('记住本设备（30 天免登录）', 'Remember this device (30 days)')}</span>
              </label>
            )}

            {error && (
              <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
                {error}
                {managedEdition && <button type="button" disabled={loading} className="ml-2 cursor-pointer underline disabled:opacity-50" onClick={() => void handleRecheckClick()}>
                  {t('重新检查', 'Recheck')}
                </button>}
              </div>
            )}

            <Button type="submit" variant="primary" disabled={loading} className="h-10 w-full">
              <span>
                {loading
                  ? t('验证中…', 'Verifying...')
                  : isSetup
                    ? t('完成初始化并进入', 'Initialize & Enter')
                    : allowQuickCode && loginMethod === 'quick'
                      ? t('使用快捷登录码进入', 'Sign In with Quick Code')
                      : t('进入控制台', 'Enter Console')}
              </span>
              {!loading && <ArrowRight className="h-4 w-4" />}
            </Button>
          </form>
          )}
        </div>
      </div>
    </div>
  );
}
