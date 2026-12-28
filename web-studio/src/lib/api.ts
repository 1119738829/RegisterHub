import { getCurrentLang } from './i18n';

const TOKEN_KEY = 'ar_studio_token_v1';

export function getAuthToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setAuthToken(token: string): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // ignore
  }
}

export class ApiError extends Error {
  status: number;
  detail: string;
  constructor(status: number, detail: string) {
    super(detail || `HTTP ${status}`);
    this.status = status;
    this.detail = detail;
  }
}

let unauthorizedHandler: (() => void) | null = null;
export function onUnauthorized(fn: () => void): void {
  unauthorizedHandler = fn;
}

// 服务端会先撤销旧会话再返回新会话。交接期间后台请求的失效通知只处理一次。
let accessChange: { previous: string; invalidated: boolean } | null = null;

export function beginAccessChange() {
  if (accessChange) return null;
  const pending = { previous: getAuthToken(), invalidated: false };
  accessChange = pending;
  return {
    previous: pending.previous,
    finish() {
      if (accessChange !== pending) return;
      accessChange = null;
      if (pending.invalidated && getAuthToken() === pending.previous) unauthorizedHandler?.();
    },
  };
}

function reportUnauthorized(token: string) {
  if (token !== getAuthToken()) return;
  if (accessChange?.previous === token) accessChange.invalidated = true;
  else unauthorizedHandler?.();
}

export function onAccessChange(refresh: () => void): () => void {
  const handleStorage = (event: StorageEvent) => {
    if (event.storageArea === localStorage && (event.key === TOKEN_KEY || event.key === null)) refresh();
  };
  window.addEventListener('storage', handleStorage);
  return () => window.removeEventListener('storage', handleStorage);
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit & { skipAuthRedirect?: boolean } = {}
): Promise<T> {
  const { skipAuthRedirect, headers, ...rest } = options;
  const token = getAuthToken();
  const merged = new Headers(headers || {});
  if (token && !merged.has('Authorization')) {
    merged.set('Authorization', `Bearer ${token}`);
  }
  if (rest.body && typeof rest.body === 'string' && !merged.has('Content-Type')) {
    merged.set('Content-Type', 'application/json');
  }
  if (!merged.has('Accept-Language')) {
    merged.set('Accept-Language', getCurrentLang() === 'en' ? 'en-US,en;q=0.9' : 'zh-CN,zh;q=0.9');
  }

  const res = await fetch(path, { ...rest, headers: merged });
  if (res.status === 401 || res.status === 403) {
    let detail = `HTTP ${res.status}`;
    try {
      const j = await res.json();
      detail = String(j.detail || j.error || detail);
    } catch {
      // ignore
    }
    if (!skipAuthRedirect) reportUnauthorized(token);
    throw new ApiError(res.status, detail);
  }

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const j = await res.json();
      detail = String(j.detail || j.error || detail);
    } catch {
      detail = (await res.text()).slice(0, 200) || detail;
    }
    throw new ApiError(res.status, detail);
  }

  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

function dispatchSseFrame(part: string, onEvent: (event: Record<string, unknown>) => void): void {
  const dataLines: string[] = [];
  for (const rawLine of part.split(/\r?\n/)) {
    if (rawLine.startsWith('data:')) {
      const val = rawLine.startsWith('data: ') ? rawLine.slice(6) : rawLine.slice(5);
      dataLines.push(val);
    }
  }
  if (dataLines.length === 0) return;
  const joined = dataLines.join('\n').trim();
  if (!joined || joined === '[DONE]') return;
  try {
    const parsed = JSON.parse(joined) as Record<string, unknown>;
    onEvent(parsed);
  } catch {
    // ignore partial/invalid chunk
  }
}

export async function streamPostSSE(
  path: string,
  payload: unknown,
  onEvent: (event: Record<string, unknown>) => void,
  signal?: AbortSignal
): Promise<void> {
  const token = getAuthToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    'Accept-Language': getCurrentLang() === 'en' ? 'en-US,en;q=0.9' : 'zh-CN,zh;q=0.9',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(path, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
  });
  if (res.status === 401 || res.status === 403) {
    let detail = `HTTP ${res.status}`;
    try {
      const j = await res.json();
      detail = String(j.detail || j.error || detail);
    } catch {
      // ignore
    }
    reportUnauthorized(token);
    throw new ApiError(res.status, detail);
  }
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const j = await res.json();
      detail = String(j.detail || j.error || detail);
    } catch {
      // ignore
    }
    throw new ApiError(res.status, detail);
  }
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buf = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        buf += decoder.decode();
        break;
      }
      buf += decoder.decode(value, { stream: true });
      const parts = buf.split(/\r?\n\r?\n/);
      buf = parts.pop() || '';
      for (const part of parts) {
        dispatchSseFrame(part, onEvent);
      }
    }
    if (buf.trim()) {
      dispatchSseFrame(buf, onEvent);
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
}

export async function issueStreamTicket(): Promise<string> {
  const token = getAuthToken();
  if (!token) return '';
  try {
    const res = await apiFetch<{ ok?: boolean; ticket?: string }>('/api/auth/stream-ticket', {
      method: 'POST',
      skipAuthRedirect: true,
    });
    return String(res?.ticket || '');
  } catch {
    return '';
  }
}

export async function openAuthedEventSource(path: string): Promise<EventSource> {
  const token = getAuthToken();
  if (!token) {
    return new EventSource(path);
  }
  const ticket = await issueStreamTicket();
  if (!ticket) {
    throw new Error('无法签发实时事件流短期票据');
  }
  const sep = path.includes('?') ? '&' : '?';
  return new EventSource(`${path}${sep}ticket=${encodeURIComponent(ticket)}`);
}
