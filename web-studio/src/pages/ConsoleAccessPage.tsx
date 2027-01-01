import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogOut,
  Monitor,
  MonitorSmartphone,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { Badge, Button, CopyButton, useConfirm, useToast } from '../components/UiPrimitives';
import { ApiError, apiFetch, beginAccessChange, getAuthToken, setAuthToken } from '../lib/api';
import { accessLabel, computeQuickCodeDeadline, confirmAccess, type AccessMode, type VerifiedAccess } from '../lib/consoleAccess';
import { useI18n } from '../lib/i18n';
import { buildQuickLoginUrl, normalizeQuickLoginCode, renderQrSvg } from '../lib/qrSvg';
import type { AuthSessionDevice, QuickLoginCodeResponse } from '../types';

export const ConsoleAccessNoticeContext = createContext<{ mustChangePassword: boolean }>({
  mustChangePassword: false,
});

function toEpochMs(ts: number): number {
  if (!Number.isFinite(ts) || ts <= 0) return 0;
  return ts < 1e12 ? Math.round(ts * 1000) : Math.round(ts);
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin.trim());
    const host = parsed.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]' || host === '0.0.0.0';
  } catch {
    return false;
  }
}

function isMobileLabel(label: string): boolean {
  return /iphone|ipad|android|mobile|ios|harmony|pixel/i.test(label);
}

function formatLastSeen(ts: number, t: (zh: string, en: string) => string): string {
  const ms = toEpochMs(ts);
  if (!ms) return t('未知时间', 'Unknown');
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 45) return t('刚刚', 'Just now');
  if (diffSec < 3600) {
    const mins = Math.floor(diffSec / 60);
    return t(`${mins} 分钟前`, `${mins}m ago`);
  }
  if (diffSec < 86400) {
    const hrs = Math.floor(diffSec / 3600);
    return t(`${hrs} 小时前`, `${hrs}h ago`);
  }
  const d = new Date(ms);
  const pad = (v: number) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function PasswordField({ name, label, disabled }: { name: string; label: string; disabled: boolean }) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  const current = name === 'current_password';
  const title = visible ? t('隐藏密码', 'Hide password') : t('显示密码', 'Show password');
  return (
    <div className="space-y-1.5">
      <label className="block text-[13px] font-medium text-[var(--text-primary)]" htmlFor={name}>{label}</label>
      <div className="relative">
        <input
          id={name}
          name={name}
          type={visible ? 'text' : 'password'}
          autoComplete={current ? 'current-password' : 'new-password'}
          required
          disabled={disabled}
          placeholder={current ? t('当前控制台密码', 'Current console password') : t('4 至 256 个字符', '4 to 256 characters')}
          className="h-10 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] pl-3 pr-11 text-sm text-[var(--text-primary)] focus:border-[var(--accent-text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-border)]/40"
        />
        <button
          type="button"
          disabled={disabled}
          aria-label={title + ' · ' + label}
          title={title}
          aria-pressed={visible}
          onClick={() => setVisible((v) => !v)}
          className="absolute top-0 right-0 inline-flex h-10 w-10 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}

export function ConsoleAccessPage({
  mode,
  canChange,
  mustChangePassword,
  onVerified,
  onRecheck,
}: {
  mode: AccessMode;
  canChange: boolean;
  mustChangePassword?: boolean;
  onVerified: (access: VerifiedAccess) => void;
  onRecheck: () => void;
}) {
  const { t, localizeText } = useI18n();
  const { push } = useToast();
  const confirm = useConfirm();
  const noticeCtx = useContext(ConsoleAccessNoticeContext);
  const showBootstrapWarning = mustChangePassword ?? noticeCtx.mustChangePassword;

  const [busy, setBusy] = useState<'save' | 'logout' | null>(null);
  const [error, setError] = useState('');
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [revision, setRevision] = useState(0);
  const pending = useRef(false);
  const initial = mode === 'local';
  const protectedAccess = mode === 'password' || mode === 'managed';
  const editable = initial || (mode === 'password' && canChange);
  const submitText = initial ? t('设置访问密码', 'Set password') : t('修改访问密码', 'Change password');

  // 手机扫码 / 快捷登录状态
  const [baseOrigin, setBaseOrigin] = useState(() =>
    typeof window !== 'undefined' ? window.location.origin : ''
  );
  const exampleOrigin = useMemo(() => {
    const port = typeof window !== 'undefined' ? window.location.port : '';
    return port ? `http://192.168.1.10:${port}` : 'http://192.168.1.10:18886';
  }, []);
  const [quickGenerating, setQuickGenerating] = useState(false);
  const [quickError, setQuickError] = useState('');
  const [quickTicket, setQuickTicket] = useState<{ code: string; deadlineMs: number } | null>(null);
  const [remainingSec, setRemainingSec] = useState(0);

  // 已登录设备与会话列表状态
  const [sessions, setSessions] = useState<AuthSessionDevice[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState('');
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokingAll, setRevokingAll] = useState(false);
  const sessionsReqRef = useRef(0);

  const loadSessions = useCallback(async () => {
    if (!protectedAccess) return;
    const reqId = ++sessionsReqRef.current;
    setSessionsLoading(true);
    setSessionsError('');
    try {
      const res = await apiFetch<
        AuthSessionDevice[] | { ok?: boolean; sessions?: AuthSessionDevice[]; items?: AuthSessionDevice[] }
      >('/api/auth/sessions', { cache: 'no-store' });
      if (reqId !== sessionsReqRef.current) return;
      const list = Array.isArray(res)
        ? res
        : Array.isArray(res?.sessions)
          ? res.sessions
          : Array.isArray(res?.items)
            ? res.items
            : [];
      setSessions(list);
    } catch (err) {
      if (reqId !== sessionsReqRef.current) return;
      setSessionsError(
        err instanceof Error
          ? localizeText(err.message)
          : t('无法加载已登录设备列表', 'Failed to load active sessions.')
      );
    } finally {
      if (reqId === sessionsReqRef.current) {
        setSessionsLoading(false);
      }
    }
  }, [protectedAccess, localizeText, t]);

  useEffect(() => {
    if (!protectedAccess) {
      sessionsReqRef.current += 1;
      setSessions([]);
      setSessionsLoading(false);
      setSessionsError('');
      setQuickTicket(null);
      setQuickError('');
      return;
    }
    void loadSessions();
    return () => {
      sessionsReqRef.current += 1;
    };
  }, [protectedAccess, revision, loadSessions]);

  // 1 秒倒计时：到期后自动停表并标记过期；切回前台/聚焦时立刻重算抵御休眠时钟停滞
  useEffect(() => {
    if (!quickTicket) {
      setRemainingSec(0);
      return;
    }
    let timer: number | null = null;
    const stopTimer = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const tick = () => {
      const left = Math.max(0, Math.ceil((quickTicket.deadlineMs - Date.now()) / 1000));
      setRemainingSec(left);
      if (left <= 0) stopTimer();
      return left;
    };
    const onWake = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      tick();
    };
    const initialLeft = tick();
    if (initialLeft > 0) {
      timer = window.setInterval(() => {
        tick();
      }, 1000);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onWake);
    }
    window.addEventListener('focus', onWake);
    return () => {
      stopTimer();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onWake);
      }
      window.removeEventListener('focus', onWake);
    };
  }, [quickTicket]);

  const generateQuickCode = async () => {
    if (!protectedAccess || quickGenerating) return;
    setQuickGenerating(true);
    setQuickError('');
    const reqStartedAt = Date.now();
    try {
      const res = await apiFetch<QuickLoginCodeResponse>('/api/auth/quick-login-code', {
        method: 'POST',
      });
      if (!res?.ok || !res?.code) {
        throw new Error(t('服务器未返回有效快捷登录码', 'Server did not return a valid quick-login code.'));
      }
      const timing = computeQuickCodeDeadline(res, reqStartedAt, Date.now());
      if (timing.kind === 'missing') {
        throw new Error(
          t('服务器未返回快捷登录码有效期，请重试', 'Server did not return quick-login code expiry. Please try again.')
        );
      }
      const formatted = normalizeQuickLoginCode(res.code) || res.code.trim().toUpperCase();
      setQuickTicket({ code: formatted, deadlineMs: timing.deadlineMs });
      setRemainingSec(timing.remainingSec);
    } catch (err) {
      const msg =
        err instanceof Error
          ? localizeText(err.message)
          : t('生成快捷登录码失败', 'Failed to generate quick-login code.');
      setQuickError(msg);
      push(msg, 'error');
    } finally {
      setQuickGenerating(false);
    }
  };

  const quickExpired = Boolean(quickTicket && remainingSec <= 0);
  const quickUrlInfo = useMemo(() => {
    if (!quickTicket || quickExpired) return { url: '', svg: '', error: '' };
    let url = '';
    try {
      url = buildQuickLoginUrl(baseOrigin, quickTicket.code);
      const svg = renderQrSvg(url, { margin: 4, size: 176 });
      return { url, svg, error: '' };
    } catch (err) {
      if (err instanceof RangeError) {
        return {
          url,
          svg: '',
          error: t(
            '访问地址过长，超出二维码容量上限，请缩短域名或路径',
            'Access URL is too long for QR code capacity. Please shorten the domain or path.'
          ),
        };
      }
      return {
        url: '',
        svg: '',
        error: t(
          `访问地址须以 http:// 或 https:// 开头，例如 ${exampleOrigin}`,
          `Access URL must start with http:// or https://, e.g. ${exampleOrigin}`
        ),
      };
    }
  }, [quickTicket, quickExpired, baseOrigin, exampleOrigin, t]);

  const loopbackHint = isLoopbackOrigin(baseOrigin);
  const otherSessionCount = sessions.filter((s) => !s.is_current).length;
  const revokeBusy = Boolean(revokingId) || revokingAll;

  const revokeSession = async (session: AuthSessionDevice) => {
    if (revokingId || revokingAll || session.is_current) return;
    setRevokingId(session.id);
    try {
      await apiFetch(`/api/auth/sessions/${encodeURIComponent(session.id)}`, {
        method: 'DELETE',
      });
      push(t('已踢出该设备会话', 'Device session revoked.'), 'success');
      await loadSessions();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        void loadSessions();
      }
      push(
        err instanceof Error
          ? localizeText(err.message)
          : t('踢出设备失败', 'Failed to revoke session.'),
        'error'
      );
    } finally {
      setRevokingId(null);
    }
  };

  const revokeAllOtherSessions = async () => {
    if (revokingId || revokingAll || otherSessionCount === 0) return;
    const ok = await confirm({
      title: t('踢出其他所有设备', 'Sign out all other devices'),
      description: t(
        `将立即注销除当前浏览器外的 ${otherSessionCount} 个活跃设备会话，这些设备需重新登录。`,
        `This will immediately revoke ${otherSessionCount} other active session(s). Those devices will need to sign in again.`
      ),
      confirmText: t('确认踢出', 'Revoke all'),
      danger: true,
    });
    if (!ok) return;
    setRevokingAll(true);
    try {
      await apiFetch('/api/auth/sessions/revoke-all', {
        method: 'POST',
        body: JSON.stringify({ keep_current: true }),
      });
      setQuickTicket(null);
      setQuickError('');
      push(t('已踢出其他所有设备会话', 'All other sessions revoked.'), 'success');
      await loadSessions();
    } catch (err) {
      push(
        err instanceof Error
          ? localizeText(err.message)
          : t('批量踢出设备失败', 'Failed to revoke other sessions.'),
        'error'
      );
    } finally {
      setRevokingAll(false);
    }
  };

  const savePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editable || pending.current || unconfirmed) return;
    const form = new FormData(event.currentTarget);
    const current = String(form.get('current_password') ?? '');
    const password = String(form.get('new_password') ?? '');
    if (!initial && (!current || [...current].length > 256)) {
      setError(t('请输入当前访问密码', 'Enter the current password'));
      return;
    }
    if (!password.trim() || [...password].length < 4 || [...password].length > 256) {
      setError(t('新密码需为 4 至 256 个字符，不能全为空格', 'Use 4 to 256 characters, not just spaces.'));
      return;
    }
    if (password !== form.get('confirm_password')) {
      setError(t('两次输入的密码不一致', 'Passwords do not match'));
      return;
    }
    if (!initial && current === password) {
      setError(t('新密码不能与当前密码相同', 'Choose a different password.'));
      return;
    }
    const change = beginAccessChange();
    if (!change) {
      setError(t('已有密码请求正在确认', 'Another access change is pending.'));
      return;
    }
    pending.current = true;
    setBusy('save');
    setError('');
    try {
      const receipt = await apiFetch(initial ? '/api/auth/setup' : '/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify(initial ? { password } : { current_password: current, new_password: password }),
        skipAuthRedirect: true,
      });
      const verified = await confirmAccess(receipt, change.previous, true);
      onVerified(verified);
      setQuickTicket(null);
      setQuickError('');
      setRevision((n) => n + 1);
      push(initial ? t('访问密码已设置', 'Password set') : t('访问密码已修改', 'Password changed'), 'success');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && !initial) {
        setError(t('当前密码不正确，或登录已过期', 'Incorrect current password or expired sign-in.'));
      } else {
        // 写入可能已经成功；重新检查只发 GET，不自动重复提交。
        setUnconfirmed(true);
        setError(t('未能确认保存结果，请重新检查访问状态。', 'Save unconfirmed. Recheck access status.'));
      }
    } finally {
      change.finish();
      pending.current = false;
      setBusy(null);
    }
  };

  const logout = async () => {
    if (pending.current || !protectedAccess) return;
    pending.current = true;
    setBusy('logout');
    const previous = getAuthToken();
    try {
      const result = await apiFetch<{ ok?: boolean }>('/api/auth/logout', { method: 'POST', skipAuthRedirect: true });
      if (result?.ok !== true) throw new Error('Unconfirmed logout');
    } catch {
      push(t('服务器未确认退出，请检查当前登录状态。', 'The server did not confirm sign-out.'), 'error');
    } finally {
      if (getAuthToken() === previous) setAuthToken('');
      pending.current = false;
      setBusy(null);
      onRecheck();
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className={protectedAccess ? 'max-w-5xl space-y-5 px-1 py-3 sm:p-5' : 'max-w-xl px-1 py-3 sm:p-5'}>
        <div className={protectedAccess ? 'grid grid-cols-1 gap-5 xl:grid-cols-2' : ''}>
          {/* 控制台访问密码 */}
          <section
            className="flex flex-col justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
            aria-labelledby="console-password-title"
          >
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="console-password-title" className="flex items-center gap-2 text-base font-semibold text-[var(--text-primary)]">
                  <ShieldCheck className="h-5 w-5 text-[var(--accent-text)]" />
                  {t('控制台访问密码', 'Console password')}
                </h2>
                <Badge tone={protectedAccess ? 'emerald' : 'neutral'}>{accessLabel(mode, t)}</Badge>
              </div>
              <p className="mt-2 text-[13px] leading-5 text-[var(--text-secondary)]">
                {initial
                  ? t('设置后，本机和远程访问都需要登录。', 'Once set, both local and remote access require sign-in.')
                  : mode === 'managed'
                  ? t('访问密码由服务器环境配置管理。', 'Server configuration manages the access password.')
                  : editable
                  ? t('修改后当前浏览器保持登录，其他登录会话将失效。', 'This browser stays signed in. Other sessions will expire.')
                  : t('当前环境不支持在此修改密码。', 'Password changes are unavailable here.')}
              </p>

              {showBootstrapWarning && editable && (
                <div
                  role="status"
                  className="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-200/90 bg-amber-50/90 px-3 py-2.5 text-xs leading-5 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>
                    {t(
                      '当前正在使用服务器生成的初始密码，请立即修改为新的个人访问密码。',
                      'You are using a server-generated initial password. Please replace it immediately.'
                    )}
                  </span>
                </div>
              )}

              {editable && !unconfirmed && (
                <form key={revision} className="mt-5 space-y-4" onSubmit={savePassword}>
                  {!initial && <PasswordField name="current_password" label={t('当前密码', 'Current password')} disabled={!!busy} />}
                  <PasswordField name="new_password" label={t('新密码', 'New password')} disabled={!!busy} />
                  <PasswordField name="confirm_password" label={t('确认新密码', 'Confirm new password')} disabled={!!busy} />
                  {error && <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
                  <Button type="submit" variant="primary" disabled={!!busy}>
                    {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                    {submitText}
                  </Button>
                </form>
              )}
              {(unconfirmed || !editable) && (
                <div className="mt-4 space-y-3">
                  {error && <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
                  <Button type="button" onClick={onRecheck} disabled={!!busy}>
                    <RefreshCw className="h-4 w-4" />{t('重新检查', 'Recheck')}
                  </Button>
                </div>
              )}
            </div>

            {protectedAccess && (
              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-4">
                <span className="text-[13px] font-medium text-[var(--text-secondary)]">{t('当前浏览器', 'Current browser')}</span>
                <Button type="button" size="sm" disabled={!!busy} onClick={() => void logout()}>
                  <LogOut className="h-3.5 w-3.5" />{t('退出登录', 'Sign out')}
                </Button>
              </div>
            )}
          </section>

          {/* 手机扫码 / 快捷登录 */}
          {protectedAccess && (
            <section
              className="flex flex-col rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
              aria-labelledby="console-quick-login-title"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="console-quick-login-title" className="flex items-center gap-2 text-base font-semibold text-[var(--text-primary)]">
                  <QrCode className="h-5 w-5 text-[var(--accent-text)]" />
                  {t('手机扫码 / 快捷登录', 'Mobile QR / Quick Sign-In')}
                </h2>
                {quickTicket && !quickExpired && (
                  <Badge tone={remainingSec <= 30 ? 'amber' : 'emerald'} className="tabular-nums">
                    {t(`剩余 ${remainingSec}s`, `${remainingSec}s left`)}
                  </Badge>
                )}
                {quickExpired && (
                  <Badge tone="neutral">{t('已过期', 'Expired')}</Badge>
                )}
              </div>
              <p className="mt-2 text-[13px] leading-5 text-[var(--text-secondary)]">
                {t(
                  '生成 2 分钟一次性登录码，手机扫码或手动输入即可免密登录（默认记住 30 天）。',
                  'Generate a 2-minute one-time code for mobile scan or manual sign-in (remembered for 30 days).'
                )}
              </p>

              <div className="mt-4 space-y-1.5">
                <label htmlFor="quick-login-origin" className="block text-[13px] font-medium text-[var(--text-primary)]">
                  {t('手机访问地址', 'Mobile Access URL')}
                </label>
                <input
                  id="quick-login-origin"
                  type="url"
                  value={baseOrigin}
                  onChange={(e) => setBaseOrigin(e.target.value)}
                  placeholder={exampleOrigin}
                  className="h-9 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent-text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-border)]/40"
                />
                {loopbackHint && (
                  <p className="text-[11.5px] leading-4 text-amber-700 dark:text-amber-300">
                    {t(
                      `本机回环地址手机无法直连，请改成服务器域名或局域网 IP，例如 ${exampleOrigin}`,
                      `Loopback addresses are unreachable from mobile. Replace with your server domain or LAN IP, e.g. ${exampleOrigin}`
                    )}
                  </p>
                )}
                {quickUrlInfo.error && (
                  <p className="text-[11.5px] leading-4 text-rose-600 dark:text-rose-400">
                    {quickUrlInfo.error}
                  </p>
                )}
              </div>

              <div className="mt-4">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={quickGenerating}
                  onClick={() => void generateQuickCode()}
                >
                  {quickGenerating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <QrCode className="h-3.5 w-3.5" />}
                  {quickTicket && !quickExpired
                    ? t('重新生成 2 分钟快捷登录码', 'Regenerate 2-Min Quick Code')
                    : t('生成 2 分钟快捷登录码', 'Generate 2-Min Quick Code')}
                </Button>
              </div>

              {quickError && (
                <p role="alert" className="mt-3 text-xs text-rose-600 dark:text-rose-400">
                  {quickError}
                </p>
              )}

              {quickTicket && !quickExpired && (
                <div className="mt-4 flex flex-col items-center gap-4 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)]/50 p-4 sm:flex-row xl:flex-col 2xl:flex-row sm:items-start xl:items-center 2xl:items-start">
                  {quickUrlInfo.svg ? (
                    <div
                      className="inline-flex shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-white p-3"
                      dangerouslySetInnerHTML={{ __html: quickUrlInfo.svg }}
                    />
                  ) : (
                    <div className="flex h-[200px] w-[200px] shrink-0 items-center justify-center rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 text-center text-xs text-[var(--text-muted)]">
                      {quickUrlInfo.error || t('请填写有效的 http(s) 访问地址以生成二维码', 'Enter a valid http(s) URL to render the QR code')}
                    </div>
                  )}
                  <div className="flex min-w-0 flex-1 flex-col gap-3 self-stretch">
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium text-[var(--text-muted)]">
                        {t('一次性登录码', 'One-time code')}
                      </div>
                      <div className="break-all rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-sm font-semibold tracking-wider text-[var(--text-primary)] select-all">
                        {quickTicket.code}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {quickUrlInfo.url && (
                        <CopyButton
                          text={quickUrlInfo.url}
                          label={t('复制链接', 'Copy Link')}
                          className="h-8 px-2.5 text-xs"
                        />
                      )}
                      <CopyButton
                        text={quickTicket.code}
                        label={t('复制登录码', 'Copy Code')}
                        className="h-8 px-2.5 text-xs"
                      />
                    </div>
                    <p className="text-[11px] leading-4 text-[var(--text-muted)]">
                      {t(
                        '登录码仅限单次使用，扫码进入后会自动从地址栏清除。',
                        'Single-use only. The code is stripped from the address bar immediately after sign-in.'
                      )}
                    </p>
                  </div>
                </div>
              )}

              {quickExpired && (
                <div className="mt-4 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)]/40 px-3.5 py-3 text-xs text-[var(--text-secondary)]">
                  {t(
                    '上一次快捷登录码已过期，请点击上方按钮重新生成。',
                    'The previous quick-login code has expired. Generate a new code above.'
                  )}
                </div>
              )}
            </section>
          )}
        </div>

        {/* 已登录设备与会话 */}
        {protectedAccess && (
          <section
            className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
            aria-labelledby="console-sessions-title"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <MonitorSmartphone className="h-5 w-5 text-[var(--accent-text)]" />
                <h2 id="console-sessions-title" className="text-base font-semibold text-[var(--text-primary)]">
                  {t('已登录设备与会话', 'Signed-In Devices & Sessions')}
                </h2>
                <Badge tone="neutral" className="tabular-nums">
                  {sessions.length}
                </Badge>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={sessionsLoading}
                  onClick={() => void loadSessions()}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${sessionsLoading ? 'animate-spin' : ''}`} />
                  {t('刷新', 'Refresh')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={revokeBusy || otherSessionCount === 0}
                  onClick={() => void revokeAllOtherSessions()}
                  className={otherSessionCount > 0 ? 'text-rose-600 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300' : ''}
                >
                  {revokingAll ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                  {t('踢出其他所有设备', 'Sign Out Other Devices')}
                </Button>
              </div>
            </div>

            {sessionsError && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
                <span>{sessionsError}</span>
                <button
                  type="button"
                  onClick={() => void loadSessions()}
                  className="underline cursor-pointer"
                >
                  {t('重试', 'Retry')}
                </button>
              </div>
            )}

            {sessionsLoading && sessions.length === 0 ? (
              <div className="mt-4 flex items-center gap-2 py-4 text-xs text-[var(--text-muted)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>{t('正在加载设备会话…', 'Loading active sessions...')}</span>
              </div>
            ) : sessions.length === 0 ? (
              <div className="mt-4 rounded-lg border border-dashed border-[var(--border-hairline)] px-4 py-6 text-center text-xs text-[var(--text-muted)]">
                {t('暂无活跃设备会话记录。', 'No active device sessions found.')}
              </div>
            ) : (
              <ul className="mt-4 divide-y divide-[var(--border-hairline)]">
                {sessions.map((session) => {
                  const mobile = isMobileLabel(session.device_label || '');
                  const Icon = mobile ? Smartphone : Monitor;
                  const isRevoking = revokingId === session.id;
                  return (
                    <li
                      key={session.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg px-2 py-3 transition-colors hover:bg-[var(--bg-muted)]/40"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] text-[var(--text-secondary)]">
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                              {session.device_label || t('未知设备', 'Unknown device')}
                            </span>
                            {session.is_current && (
                              <Badge tone="emerald">{t('当前设备', 'Current device')}</Badge>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px] text-[var(--text-muted)] tabular-nums">
                            {session.ip_hint && <span className="font-mono">{session.ip_hint}</span>}
                            <span>
                              {t(`有效期 ${session.remember_days || 7}天`, `${session.remember_days || 7}d session`)}
                            </span>
                            <span>
                              {t('最近活跃：', 'Last active: ')}
                              {formatLastSeen(session.last_seen_at, t)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0">
                        {session.is_current ? (
                          <span className="text-[11.5px] text-[var(--text-muted)]">
                            {t('当前会话', 'Active here')}
                          </span>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={revokeBusy}
                            onClick={() => void revokeSession(session)}
                            className="text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-950/50 dark:hover:text-rose-300"
                          >
                            {isRevoking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                            {t('踢出', 'Revoke')}
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
