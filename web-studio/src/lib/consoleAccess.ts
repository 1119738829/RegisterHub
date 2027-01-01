import { ApiError, apiFetch, getAuthToken, setAuthToken } from './api';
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
const NON_TRANSIENT_CONFIRM_ERRORS = new Set([
  'Invalid access receipt',
  'Unconfirmed access',
  'Browser storage unavailable',
  'Stale access confirmation',
]);

export function isTransientAccessConfirmError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.status >= 500 || err.status === 408 || err.status === 429;
  }
  if (err instanceof Error) {
    return !NON_TRANSIENT_CONFIRM_ERRORS.has(err.message);
  }
  return false;
}

// 改密会撤销旧会话。先显式核对新会话，不能用浏览器仍保存的旧状态代替回执。
export async function confirmAccess(
  reply: unknown,
  previous: string,
  passwordChanged = false,
  shouldCommit?: () => boolean
): Promise<VerifiedAccess> {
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
  if (shouldCommit && !shouldCommit()) {
    throw new Error('Stale access confirmation');
  }
  setAuthToken(next);
  if (getAuthToken() !== next) throw new Error('Browser storage unavailable');
  return { status, meta };
}

export type QuickCodeDeadlineResult =
  | { kind: 'missing' }
  | { kind: 'expired'; deadlineMs: number; remainingSec: 0 }
  | { kind: 'active'; deadlineMs: number; remainingSec: number };

function parsePositiveEpochMs(ts: unknown): number | null {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return null;
  return ts < 1e12 ? Math.round(ts * 1000) : Math.round(ts);
}

/**
 * 基于请求发起时刻与服务端剩余时长保守估算快捷码截止时间：
 * - 有 server_now + expires_at：使用 reqStartedAtMs + min(max(0, expires_at - server_now), expires_in)，抵御客户端时钟偏移并扣除往返耗时；
 * - 无 server_now（兼容旧后端）：取 reqStartedAtMs + expires_in 与 expires_at 的较小值；
 * - 显式区分字段缺失 (missing) 与已过期 (expired, 0s)。
 */
export function computeQuickCodeDeadline(
  res: { expires_in?: unknown; expires_at?: unknown; server_now?: unknown } | null | undefined,
  reqStartedAtMs: number,
  nowMs: number = Date.now()
): QuickCodeDeadlineResult {
  const hasExpiresIn = typeof res?.expires_in === 'number' && Number.isFinite(res.expires_in);
  const expiresInMs = hasExpiresIn ? Math.max(0, Math.round((res!.expires_in as number) * 1000)) : null;
  const expiresAtMs = parsePositiveEpochMs(res?.expires_at);
  const serverNowMs = parsePositiveEpochMs(res?.server_now);

  if (expiresInMs === null && expiresAtMs === null) {
    return { kind: 'missing' };
  }

  let deadlineMs: number;
  if (serverNowMs !== null && expiresAtMs !== null) {
    const serverRemainingMs = Math.max(0, expiresAtMs - serverNowMs);
    const boundedMs = expiresInMs !== null ? Math.min(serverRemainingMs, expiresInMs) : serverRemainingMs;
    deadlineMs = reqStartedAtMs + boundedMs;
  } else if (expiresInMs !== null && expiresAtMs !== null) {
    deadlineMs = Math.min(reqStartedAtMs + expiresInMs, expiresAtMs);
  } else if (expiresInMs !== null) {
    deadlineMs = reqStartedAtMs + expiresInMs;
  } else {
    deadlineMs = expiresAtMs!;
  }

  const remainingSec = Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));
  if (remainingSec <= 0) {
    return { kind: 'expired', deadlineMs, remainingSec: 0 };
  }
  return { kind: 'active', deadlineMs, remainingSec };
}
