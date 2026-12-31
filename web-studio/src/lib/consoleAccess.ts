import { apiFetch, getAuthToken, setAuthToken } from './api';
import type { AuthStatus, ConsoleMeta } from '../types';

const labels = {
  local: ['本机免密直连', 'Local access'],
  password: ['密码保护已开启', 'Password enabled'],
  managed: ['服务器托管', 'Server managed'],
  unconfigured: ['待本机初始化', 'Local setup needed'],
  demo: ['纯前端模拟演示', 'Browser demo'],
  unknown: ['访问状态待确认', 'Access unconfirmed'],
} as const;

export type AccessMode = keyof typeof labels;
export type VerifiedAccess = { status: AuthStatus; meta: ConsoleMeta };

export function accessLabel(mode: AccessMode, t: (zh: string, en: string) => string) {
  const [zh, en] = labels[mode];
  return t(zh, en);
}

export function accessMode(meta: ConsoleMeta | null, status: AuthStatus | null): AccessMode {
  if (meta?.features?.demo_mode) return 'demo';
  if (!status || typeof status.auth_required !== 'boolean' || typeof status.initialized !== 'boolean' ||
      typeof status.env_managed !== 'boolean') return 'unknown';
  if (status.env_managed) return status.initialized && status.auth_required ? 'managed' : 'unknown';
  // 母港的 initialized 也表示当前请求可直接进入，不能据此断言已经设置过密码。
  if (!status.auth_required) return status.initialized ? 'local' : 'unknown';
  return status.initialized ? 'password' : 'unconfigured';
}

const MANAGED_ACCESS_EDITIONS = new Set(['mother', 'pro', 'community']);

// 改密会撤销旧会话。先显式核对新会话，不能用浏览器仍保存的旧状态代替回执。
export async function confirmAccess(reply: unknown, previous: string, passwordChanged = false): Promise<VerifiedAccess> {
  const receipt = reply as { ok?: boolean; token?: string } | null;
  const next = receipt?.token;
  if (receipt?.ok !== true || typeof next !== 'string' || !next.trim() || next !== next.trim()) {
    throw new Error('Invalid access receipt');
  }
  const options = {
    skipAuthRedirect: true, cache: 'no-store' as const, headers: { Authorization: `Bearer ${next}` },
  };
  const [status, me, meta] = await Promise.all([
    apiFetch<AuthStatus>('/api/auth/status', options),
    apiFetch<{ authenticated?: boolean }>('/api/auth/me', options),
    apiFetch<ConsoleMeta>('/api/console/meta', options),
  ]);
  const mode = accessMode(meta, status);
  if (!meta || !MANAGED_ACCESS_EDITIONS.has(meta.edition) || !meta.features || meta.features.demo_mode ||
      me?.authenticated !== true ||
      (mode !== 'password' && mode !== 'managed') || getAuthToken() !== previous ||
      (passwordChanged && (mode !== 'password' || meta.features.password_change !== true))) {
    throw new Error('Unconfirmed access');
  }
  setAuthToken(next);
  if (getAuthToken() !== next) throw new Error('Browser storage unavailable');
  return { status, meta };
}
