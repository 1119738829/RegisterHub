/**
 * 全局 Agent 会话实时状态存储：
 * - 优先走 /api/agent/sessions/events SSE，异常或 404 自动降级为 5s 轻量轮询；
 * - document.hidden 时自动暂停轮询，visibilitychange 恢复可见时立刻补刷；
 * - 同步驱动 AppShell 导航角标、document.title 动态标题、待审批通知与 AgentChatPage 侧栏。
 */

import type { AgentSessionSummary } from '../types';
import { mergePartialSessionUpdate, mergeSessionListItem } from './agentOutcome';
import { apiFetch, openAuthedEventSource } from './api';
import { getViewCache, setViewCache } from './cache';
import type { ResolvedLang } from './i18n';

export interface GlobalSessionCounts {
  runningCount: number;
  waitingApprovalCount: number;
  activeCount: number;
}

export interface GlobalSessionStoreSnapshot extends GlobalSessionCounts {
  sessions: AgentSessionSummary[];
  loaded: boolean;
  sseConnected: boolean;
}

export type GlobalSessionEvent =
  | { type: 'session_update'; session: AgentSessionSummary }
  | { type: 'session_deleted'; session_id: string }
  | { type: 'sessions_replaced'; sessions: AgentSessionSummary[]; fetchedAt?: number };

export function computeSessionCounts(sessions: AgentSessionSummary[]): GlobalSessionCounts {
  let runningCount = 0;
  let waitingApprovalCount = 0;
  for (const s of sessions) {
    if (s.status === 'running') runningCount += 1;
    else if (s.status === 'waiting_approval') waitingApprovalCount += 1;
  }
  return {
    runningCount,
    waitingApprovalCount,
    activeCount: runningCount + waitingApprovalCount,
  };
}

export function formatLiveElapsed(
  startedAtEpochSec?: number,
  nowEpochSec?: number,
  fallbackElapsedS?: number
): string {
  let sec = -1;
  if (typeof startedAtEpochSec === 'number' && Number.isFinite(startedAtEpochSec) && startedAtEpochSec > 0) {
    const now = typeof nowEpochSec === 'number' && Number.isFinite(nowEpochSec) ? nowEpochSec : Date.now() / 1000;
    sec = Math.max(0, Math.floor(now - startedAtEpochSec));
  } else if (typeof fallbackElapsedS === 'number' && Number.isFinite(fallbackElapsedS) && fallbackElapsedS >= 0) {
    sec = Math.floor(fallbackElapsedS);
  }
  if (sec < 0) return '';
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}m${String(rem).padStart(2, '0')}s`;
}

export function buildDynamicDocumentTitle(
  baseTitle: string,
  counts: Pick<GlobalSessionCounts, 'runningCount' | 'waitingApprovalCount'>,
  lang: ResolvedLang
): string {
  if (counts.waitingApprovalCount > 0) {
    const prefix =
      lang === 'en'
        ? `[Approval ${counts.waitingApprovalCount}]`
        : `[待审批 ${counts.waitingApprovalCount}]`;
    return `${prefix} ${baseTitle}`;
  }
  if (counts.runningCount > 0) {
    const prefix =
      lang === 'en'
        ? `[Running ${counts.runningCount}]`
        : `[运行中 ${counts.runningCount}]`;
    return `${prefix} ${baseTitle}`;
  }
  return baseTitle;
}

export function applyGlobalSessionUpdate(
  prev: AgentSessionSummary[],
  incoming: AgentSessionSummary & { next_seq?: number }
): AgentSessionSummary[] {
  if (!incoming || typeof incoming.id !== 'string' || !incoming.id) return prev;
  const idx = prev.findIndex((s) => s.id === incoming.id);
  if (idx < 0) {
    return [mergePartialSessionUpdate(undefined, incoming), ...prev];
  }
  const merged = mergePartialSessionUpdate(prev[idx], incoming);
  if (merged === prev[idx]) return prev;
  const next = [...prev];
  next[idx] = merged;
  return next;
}

export function applyGlobalSessionDelete(
  prev: AgentSessionSummary[],
  sessionId: string
): AgentSessionSummary[] {
  if (!sessionId) return prev;
  const next = prev.filter((s) => s.id !== sessionId);
  return next.length === prev.length ? prev : next;
}

/* ---------- Runtime Singleton Store ---------- */

const initialCached = getViewCache<AgentSessionSummary[]>('agent:sessions') || [];
const initialCounts = computeSessionCounts(initialCached);

let snapshot: GlobalSessionStoreSnapshot = {
  sessions: initialCached,
  loaded: initialCached.length > 0,
  sseConnected: false,
  ...initialCounts,
};

const listeners = new Set<() => void>();
const eventListeners = new Set<(ev: GlobalSessionEvent) => void>();
const approvalAlertListeners = new Set<(session: AgentSessionSummary) => void>();
const lastNotifiedApprovalAt = new Map<string, number>();

function emitSnapshot(next: GlobalSessionStoreSnapshot): void {
  snapshot = next;
  listeners.forEach((fn) => fn());
}

function updateSessionsInternal(
  nextSessions: AgentSessionSummary[],
  opts: {
    loaded?: boolean;
    sseConnected?: boolean;
    broadcast?: GlobalSessionEvent;
    detectApprovalTransitions?: boolean;
  } = {}
): void {
  const prevById = new Map(snapshot.sessions.map((s) => [s.id, s]));
  const wasLoaded = snapshot.loaded;
  const counts = computeSessionCounts(nextSessions);
  setViewCache('agent:sessions', nextSessions);
  const nextLoaded = opts.loaded ?? snapshot.loaded;
  const nextSseConnected = opts.sseConnected ?? snapshot.sseConnected;
  const metaChanged =
    snapshot.loaded !== nextLoaded ||
    snapshot.sseConnected !== nextSseConnected ||
    snapshot.runningCount !== counts.runningCount ||
    snapshot.waitingApprovalCount !== counts.waitingApprovalCount;
  if (metaChanged) {
    emitSnapshot({
      sessions: nextSessions,
      loaded: nextLoaded,
      sseConnected: nextSseConnected,
      ...counts,
    });
  } else {
    snapshot.sessions = nextSessions;
  }

  if (opts.detectApprovalTransitions && (prevById.size > 0 || wasLoaded)) {
    for (const s of nextSessions) {
      if (s.status !== 'waiting_approval') continue;
      const prior = prevById.get(s.id);
      if (prior && prior.status === 'waiting_approval') continue;
      approvalAlertListeners.forEach((fn) => fn(s));
    }
  }

  if (opts.broadcast) {
    eventListeners.forEach((fn) => fn(opts.broadcast!));
  }
}

export function markApprovalNotified(sessionId: string): void {
  if (sessionId) lastNotifiedApprovalAt.set(sessionId, Date.now());
}

export function shouldNotifyApprovalNow(sessionId: string): boolean {
  if (!sessionId) return false;
  const now = Date.now();
  const lastTs = lastNotifiedApprovalAt.get(sessionId) ?? 0;
  if (now - lastTs < 5000) return false;
  lastNotifiedApprovalAt.set(sessionId, now);
  return true;
}

export function subscribeGlobalSessions(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getGlobalSessionsSnapshot(): GlobalSessionStoreSnapshot {
  return snapshot;
}

export function onGlobalSessionEvent(listener: (ev: GlobalSessionEvent) => void): () => void {
  eventListeners.add(listener);
  return () => {
    eventListeners.delete(listener);
  };
}

export function onGlobalApprovalNeeded(listener: (session: AgentSessionSummary) => void): () => void {
  approvalAlertListeners.add(listener);
  return () => {
    approvalAlertListeners.delete(listener);
  };
}

/** 供页面本地操作（创建/删除/审批/切换权限）立即同步到全局计数，不回环广播事件。 */
export function syncGlobalSessionsFromPage(nextSessions: AgentSessionSummary[]): void {
  const nextCounts = computeSessionCounts(nextSessions);
  const changed =
    !snapshot.loaded ||
    snapshot.runningCount !== nextCounts.runningCount ||
    snapshot.waitingApprovalCount !== nextCounts.waitingApprovalCount;
  if (!changed) {
    snapshot.sessions = nextSessions;
    return;
  }
  emitSnapshot({
    sessions: nextSessions,
    loaded: true,
    sseConnected: snapshot.sseConnected,
    ...nextCounts,
  });
}

export function patchGlobalSession(
  sessionId: string,
  patch: Partial<AgentSessionSummary>
): void {
  const idx = snapshot.sessions.findIndex((s) => s.id === sessionId);
  if (idx < 0) return;
  const updated = { ...snapshot.sessions[idx], ...patch };
  const next = [...snapshot.sessions];
  next[idx] = updated;
  updateSessionsInternal(next, { loaded: true });
}

let activeController: { stop: () => void; refresh: () => Promise<void> } | null = null;

export function refreshGlobalSessions(): Promise<void> {
  if (activeController) {
    return activeController.refresh();
  }
  const reqStartedAt = Date.now();
  return apiFetch<AgentSessionSummary[] | { sessions: AgentSessionSummary[] }>(
    '/api/agent/sessions',
    { skipAuthRedirect: true }
  )
    .then((res) => {
      const list = Array.isArray(res)
        ? res
        : res && typeof res === 'object' && Array.isArray(res.sessions)
          ? res.sessions
          : null;
      if (!list) return;
      const existing = new Map(snapshot.sessions.map((s) => [s.id, s]));
      const merged = list.map((row) => mergeSessionListItem(existing.get(row.id), row));
      updateSessionsInternal(merged, {
        loaded: true,
        detectApprovalTransitions: true,
        broadcast: { type: 'sessions_replaced', sessions: merged, fetchedAt: reqStartedAt },
      });
    })
    .catch(() => {});
}

export function startGlobalSessionLive(opts: { enabled: boolean; demoMode?: boolean }): () => void {
  if (activeController) {
    activeController.stop();
    activeController = null;
  }
  if (!opts.enabled) {
    return () => {};
  }

  let closed = false;
  let es: EventSource | null = null;
  let retryTimer: number | null = null;
  let pollTimer: number | null = null;
  let retryAttempt = 0;
  let everConnected = false;
  let needsReconnectCatchUp = false;
  let catchUpEpoch = 0;
  let catchUpConnSeq = 0;
  let unconnectedFailures = 0;
  let pollInFlight = false;
  let connectSeq = 0;
  let fetchSeq = 0;
  type InFlightFetchTracker = {
    seq: number;
    updated: Map<string, AgentSessionSummary & { next_seq?: number }>;
    deleted: Set<string>;
  };
  const activeFetches = new Set<InFlightFetchTracker>();

  const stopPoll = () => {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const fetchListOnce = async (broadcast = true, force = false): Promise<boolean> => {
    if (closed) return false;
    if (pollInFlight && !force) return false;
    const reqStartedAt = Date.now();
    const myFetch = ++fetchSeq;
    const myCatchUpEpoch = catchUpEpoch;
    const myConnSeq = connectSeq;
    pollInFlight = true;
    const tracker: InFlightFetchTracker = {
      seq: myFetch,
      updated: new Map(),
      deleted: new Set(),
    };
    activeFetches.add(tracker);
    try {
      const res = await apiFetch<AgentSessionSummary[] | { sessions: AgentSessionSummary[] }>(
        '/api/agent/sessions',
        { skipAuthRedirect: true }
      );
      activeFetches.delete(tracker);
      if (closed || myFetch !== fetchSeq) return false;
      const list = Array.isArray(res)
        ? res
        : res && typeof res === 'object' && Array.isArray(res.sessions)
          ? res.sessions
          : null;
      if (!list) return false;
      const existing = new Map(snapshot.sessions.map((s) => [s.id, s]));
      const seenIds = new Set<string>();
      const merged: AgentSessionSummary[] = [];
      for (const row of list) {
        if (!row?.id || tracker.deleted.has(row.id)) continue;
        seenIds.add(row.id);
        let item = mergeSessionListItem(existing.get(row.id), row);
        const inFlightUpd = tracker.updated.get(row.id);
        if (inFlightUpd) {
          item = mergePartialSessionUpdate(item, inFlightUpd);
        }
        merged.push(item);
      }
      const inFlightCreated: AgentSessionSummary[] = [];
      for (const [sid, inc] of tracker.updated.entries()) {
        if (seenIds.has(sid) || tracker.deleted.has(sid)) continue;
        inFlightCreated.push(existing.get(sid) || mergePartialSessionUpdate(undefined, inc));
      }
      const finalSessions = inFlightCreated.length > 0 ? [...inFlightCreated, ...merged] : merged;
      updateSessionsInternal(finalSessions, {
        loaded: true,
        detectApprovalTransitions: true,
        broadcast: broadcast
          ? { type: 'sessions_replaced', sessions: finalSessions, fetchedAt: reqStartedAt }
          : undefined,
      });
      // 当前活跃连接且无更新断线代次完成一次有效拉取后，无论此前是否曾有补拉/切前台失败，立即撤销 5 秒兜底轮询
      if (snapshot.sseConnected && myCatchUpEpoch === catchUpEpoch && myConnSeq === connectSeq) {
        needsReconnectCatchUp = false;
        stopPoll();
      }
      return true;
    } catch {
      // ignore transient network errors
      return false;
    } finally {
      activeFetches.delete(tracker);
      if (myFetch === fetchSeq) pollInFlight = false;
    }
  };

  const startFallbackPoll = () => {
    if (closed || pollTimer !== null) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    pollTimer = window.setInterval(() => {
      if (closed || (typeof document !== 'undefined' && document.hidden)) return;
      void fetchListOnce(true);
    }, 5000);
  };

  const handleConnReady = (connSeq: number) => {
    if (closed) return;
    everConnected = true;
    unconnectedFailures = 0;
    retryAttempt = 0;
    if (!snapshot.sseConnected) {
      emitSnapshot({ ...snapshot, sseConnected: true });
    }
    if (needsReconnectCatchUp) {
      // 同一连接的 onopen 与 connected 只补拉一次；过期连接的回调绝不重启新一轮连接的兜底轮询
      if (catchUpConnSeq === connSeq) return;
      catchUpConnSeq = connSeq;
      void fetchListOnce(true, true).then((ok) => {
        if (closed || connSeq !== connectSeq) return;
        if (!snapshot.sseConnected || needsReconnectCatchUp) {
          startFallbackPoll();
        } else if (ok) {
          stopPoll();
        }
      });
      return;
    }
    stopPoll();
  };

  const handleRawFrame = (rawType: string, rawData: string, connSeq: number) => {
    if (closed || !rawData) return;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawData) as Record<string, unknown>;
    } catch {
      return;
    }
    const evType = String(payload.type || rawType || 'message').toLowerCase();
    if (evType === 'connected') {
      handleConnReady(connSeq);
      return;
    }
    if ((evType === 'session_update' || evType === 'session_created') && payload.session && typeof payload.session === 'object') {
      const incoming = payload.session as AgentSessionSummary & { next_seq?: number };
      if (!incoming.id) return;
      for (const tracker of activeFetches) {
        tracker.deleted.delete(incoming.id);
        tracker.updated.set(incoming.id, incoming);
      }
      const next = applyGlobalSessionUpdate(snapshot.sessions, incoming);
      if (next === snapshot.sessions) {
        if (!snapshot.sseConnected) {
          emitSnapshot({ ...snapshot, sseConnected: true });
        }
        return;
      }
      updateSessionsInternal(next, {
        loaded: true,
        sseConnected: true,
        detectApprovalTransitions: true,
        broadcast: { type: 'session_update', session: incoming },
      });
      return;
    }
    if (evType === 'session_deleted' && typeof payload.session_id === 'string' && payload.session_id) {
      const sid = payload.session_id;
      for (const tracker of activeFetches) {
        tracker.updated.delete(sid);
        tracker.deleted.add(sid);
      }
      const next = applyGlobalSessionDelete(snapshot.sessions, sid);
      updateSessionsInternal(next, {
        loaded: true,
        sseConnected: true,
        broadcast: { type: 'session_deleted', session_id: sid },
      });
    }
  };

  const scheduleReconnect = () => {
    if (closed) return;
    if (everConnected) {
      needsReconnectCatchUp = true;
      catchUpEpoch += 1;
    }
    if (snapshot.sseConnected) {
      emitSnapshot({ ...snapshot, sseConnected: false });
    }
    startFallbackPoll();
    if (retryTimer !== null) return;
    // 若从未连上（如旧后端返回 404），首败后退避至 120s 静默走 5s 轮询，避免控制台反复刷红字
    if (!everConnected) {
      unconnectedFailures += 1;
    }
    const baseMs = everConnected ? 3000 : 120000;
    const delay = everConnected
      ? Math.min(60000, Math.round(baseMs * Math.pow(1.6, Math.min(retryAttempt, 4))))
      : 120000;
    retryAttempt += 1;
    retryTimer = window.setTimeout(() => {
      retryTimer = null;
      if (!closed && (typeof document === 'undefined' || !document.hidden)) {
        void connectSse();
      }
    }, delay);
  };

  const connectSse = async () => {
    if (closed || opts.demoMode) {
      startFallbackPoll();
      return;
    }
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
    const mySeq = ++connectSeq;
    let nextEs: EventSource;
    try {
      nextEs = await openAuthedEventSource('/api/agent/sessions/events');
    } catch {
      if (!closed && mySeq === connectSeq) {
        scheduleReconnect();
      }
      return;
    }
    if (closed || mySeq !== connectSeq) {
      nextEs.close();
      return;
    }
    es?.close();
    es = nextEs;

    const onOpen = () => {
      if (closed || es !== nextEs) return;
      handleConnReady(mySeq);
    };
    es.onopen = onOpen;
    if (es.readyState === EventSource.OPEN) onOpen();

    es.onmessage = (e) => {
      if (closed || es !== nextEs) return;
      handleRawFrame('message', e.data, mySeq);
    };
    for (const name of ['connected', 'session_created', 'session_update', 'session_deleted', 'ping']) {
      es.addEventListener(name, (evt) => {
        if (closed || es !== nextEs) return;
        const me = evt as MessageEvent;
        handleRawFrame(name, me.data, mySeq);
      });
    }
    es.onerror = () => {
      if (closed || es !== nextEs) return;
      es?.close();
      es = null;
      scheduleReconnect();
    };
  };

  const onVisibilityChange = () => {
    if (closed) return;
    if (document.hidden) {
      stopPoll();
      return;
    }
    // 切回可见时立刻同步一次；仅当当前连接仍未校准或本次可见性拉取自身失败且尚未被更新成功替代时才拉起兜底，后续任一次成功立即停轮询
    const visConnSeq = connectSeq;
    const visFetchBefore = fetchSeq;
    void fetchListOnce(true, needsReconnectCatchUp).then((ok) => {
      if (closed || visConnSeq !== connectSeq) return;
      if (!snapshot.sseConnected || needsReconnectCatchUp) {
        startFallbackPoll();
      } else if (!ok && fetchSeq === visFetchBefore + 1) {
        startFallbackPoll();
      } else {
        stopPoll();
      }
    });
    if (!opts.demoMode && (everConnected || unconnectedFailures === 0) && (!es || es.readyState === EventSource.CLOSED)) {
      retryAttempt = 0;
      void connectSse();
    } else if (!snapshot.sseConnected || needsReconnectCatchUp) {
      startFallbackPoll();
    }
  };

  void fetchListOnce(false);
  void connectSse();
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  const stop = () => {
    closed = true;
    connectSeq += 1;
    stopPoll();
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
    es?.close();
    es = null;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    if (snapshot.sseConnected) {
      emitSnapshot({ ...snapshot, sseConnected: false });
    }
    if (activeController?.stop === stop) {
      activeController = null;
    }
  };

  activeController = {
    stop,
    refresh: async () => {
      await fetchListOnce(true, true);
    },
  };
  return stop;
}
