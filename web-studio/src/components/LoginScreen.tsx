import React, { useState } from 'react';
import { ArrowRight, Eye, EyeOff, KeyRound, Layers, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import { apiFetch, getAuthToken, setAuthToken } from '../lib/api';
import { accessMode, confirmAccess, type VerifiedAccess } from '../lib/consoleAccess';
import { localizeMetaSubtitle, useI18n } from '../lib/i18n';
import type { AuthStatus, ConsoleMeta } from '../types';
import { Button } from './UiPrimitives';

export function LoginScreen({
  meta,
  authStatus,
  onSuccess,
  onRecheck,
}: {
  meta: ConsoleMeta | null;
  authStatus: AuthStatus;
  onSuccess: (verified?: VerifiedAccess) => void;
  onRecheck: () => void;
}) {
  const { t, lang, localizeText } = useI18n();
  const mother = meta?.edition === 'mother';
  const unavailable = mother && !['password', 'managed'].includes(accessMode(meta, authStatus));
  const isSetup = !mother && !authStatus.initialized;
  const [password, setPassword] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (unavailable || loading) return;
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
      const res = await apiFetch<{ ok: boolean; token: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ password }),
        skipAuthRedirect: true,
      });
      if (mother) {
        try {
          onSuccess(await confirmAccess(res, previous));
        } catch {
          setError(t('未能确认登录状态，请重新检查。', 'Could not confirm sign-in. Recheck access.'));
        }
      } else if (res?.token) {
        setAuthToken(res.token);
        onSuccess();
      } else {
        setError(t('服务器未返回有效会话令牌', 'Server did not return a valid session token'));
      }
    } catch (err) {
      setError(err instanceof Error ? localizeText(err.message) : t('认证失败', 'Authentication failed'));
    } finally {
      setLoading(false);
    }
  };

  const brand = meta?.brand || 'AutoRegister Studio';
  const subtitle = meta?.subtitle
    ? localizeMetaSubtitle(meta?.edition, meta.subtitle, lang)
    : t('自动化注册舰队控制台', 'Automated Registration Fleet Console');

  return (
    <div className="grid h-screen min-h-screen w-screen grid-cols-1 overflow-y-auto bg-zinc-50 dark:bg-zinc-950 lg:grid-cols-2 lg:overflow-hidden">
      {/* 左侧品牌宣言面（极简双栏风格） */}
      <div className="hidden flex-col justify-between border-r border-zinc-200 bg-zinc-950 p-10 text-zinc-100 dark:border-zinc-800 lg:flex">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-zinc-950">
            <Layers className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight">{brand}</div>
            <div className="text-[11px] text-zinc-400">
              v{meta?.version || '3.1.0'} ·{' '}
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
      <div className="flex min-h-full flex-col items-center overflow-y-auto p-6">
        <div className="my-auto w-full max-w-sm space-y-6 rounded-lg border border-zinc-200 bg-white p-5 shadow-sm sm:p-7 dark:border-zinc-800 dark:bg-zinc-900/70">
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
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {unavailable
                ? t('请先在服务器上以仅本机模式启动控制台，再到「系统设置 → 访问密码」完成初始化。', 'Start the console in local-only mode on the server, then set the password under Settings → Access.')
                : mother
                ? authStatus.env_managed
                  ? t('访问密码由服务器环境配置管理。', 'Server configuration manages the access password.')
                  : t('此工作台已启用访问密码。', 'This console requires a password.')
                : isSetup
                ? t(
                    '首次启动请设置本地管理员口令（使用 PBKDF2-SHA256 落盘，绝不明文保存）。',
                    'Set a local admin password for first launch (stored with PBKDF2-SHA256, never in plaintext).'
                  )
                : meta?.edition === 'pro'
                ? t(
                    '输入环境变量 AUTOREGISTER_WEB_TOKEN 密码（未配置时默认 admin）。',
                    'Enter the AUTOREGISTER_WEB_TOKEN password (defaults to "admin" if unset).'
                  )
                : t(
                    '输入已初始化的本地访问密码或 MAIL_HUB_WEB_TOKEN 口令。',
                    'Enter your initialized local access password or MAIL_HUB_WEB_TOKEN.'
                  )}
            </p>
          </div>

          {unavailable ? (
            <Button type="button" onClick={onRecheck} className="w-full">
              <RefreshCw className="h-4 w-4" />{t('重新检查', 'Recheck')}
            </Button>
          ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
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
                  onChange={(e) => setPassword(e.target.value)}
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
                  onChange={(e) => setConfirmPw(e.target.value)}
                  placeholder={t('再次输入以确认', 'Re-enter password to confirm')}
                  className="h-10 w-full rounded-lg border border-zinc-200 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>
            )}

            {error && (
              <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
                {error}
                {mother && <button type="button" className="ml-2 cursor-pointer underline" onClick={onRecheck}>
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
