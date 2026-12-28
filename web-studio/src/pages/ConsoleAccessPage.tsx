import { useRef, useState, type FormEvent } from 'react';
import { Eye, EyeOff, KeyRound, Loader2, LogOut, RefreshCw, ShieldCheck } from 'lucide-react';
import { Badge, Button, useToast } from '../components/UiPrimitives';
import { ApiError, apiFetch, beginAccessChange, getAuthToken, setAuthToken } from '../lib/api';
import { accessLabel, confirmAccess, type AccessMode, type VerifiedAccess } from '../lib/consoleAccess';
import { useI18n } from '../lib/i18n';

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

export function ConsoleAccessPage({ mode, canChange, onVerified, onRecheck }: {
  mode: AccessMode;
  canChange: boolean;
  onVerified: (access: VerifiedAccess) => void;
  onRecheck: () => void;
}) {
  const { t } = useI18n();
  const { push } = useToast();
  const [busy, setBusy] = useState<'save' | 'logout' | null>(null);
  const [error, setError] = useState('');
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [revision, setRevision] = useState(0);
  const pending = useRef(false);
  const initial = mode === 'local';
  const protectedAccess = mode === 'password' || mode === 'managed';
  const editable = initial || (mode === 'password' && canChange);
  const submitText = initial ? t('设置访问密码', 'Set password') : t('修改访问密码', 'Change password');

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
      <section className="max-w-xl px-1 py-3 sm:p-5" aria-labelledby="console-password-title">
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
        {protectedAccess && (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-4">
            <span className="text-[13px] font-medium text-[var(--text-secondary)]">{t('当前浏览器', 'Current browser')}</span>
            <Button type="button" size="sm" disabled={!!busy} onClick={() => void logout()}>
              <LogOut className="h-3.5 w-3.5" />{t('退出登录', 'Sign out')}
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
