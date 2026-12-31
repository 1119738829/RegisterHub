import type { AgentSessionDetail, AgentSessionSummary } from '../types';

type Session = Partial<AgentSessionDetail>;
type Translate = (zh: string, en: string) => string;

const states = {
  idle: ['就绪', 'Ready', 'neutral', 'bg-zinc-300 dark:bg-zinc-600'],
  running: ['执行中', 'Running', 'blue', 'bg-sky-500 animate-pulse'],
  waiting_approval: ['待审批', 'Approval', 'amber', 'bg-amber-500 animate-pulse'],
  stopped: ['已停止', 'Stopped', 'neutral', 'bg-zinc-400 dark:bg-zinc-500'],
  resumable: ['可续跑', 'Resumable', 'amber', 'bg-amber-500'],
  error: ['已失败', 'Failed', 'rose', 'bg-rose-500'],
  ended: ['本轮结束', 'Turn ended', 'neutral', 'bg-emerald-500'],
  achieved: ['目标已达成', 'Goal achieved', 'emerald', 'bg-emerald-500'],
  blocked: ['目标受阻', 'Goal blocked', 'amber', 'bg-amber-500'],
  limit_reached: ['目标未达成', 'Goal not reached', 'amber', 'bg-amber-500'],
  max_steps_reached: ['本轮步数已用完', 'Turn step limit reached', 'amber', 'bg-amber-500'],
  loop_guard_halted: ['重复操作已暂停', 'Loop paused', 'amber', 'bg-amber-500'],
  llm_empty_response: ['无有效回复', 'Empty reply', 'amber', 'bg-amber-500'],
  max_tokens_truncated: ['回复被截断', 'Reply truncated', 'amber', 'bg-amber-500'],
  incomplete: ['目标未确认', 'Goal unconfirmed', 'amber', 'bg-amber-500'],
} as const;

// done 表示本轮执行已经结束，不等于目标达成。其他状态不能继承上轮的目标结论。
function displayState(row: Session): keyof typeof states {
  switch (row.status) {
    case 'running':
    case 'waiting_approval':
      return row.status;
    case 'error':
    case 'failed':
      return 'error';
    case 'stopped':
      return row.resumable ? 'resumable' : 'stopped';
    case 'done':
      break;
    default:
      return 'idle';
  }

  const goal = row.goal_status ?? row.goal_state?.status;
  if (goal === 'blocked') return 'blocked';
  // 目标收尾也会产生 limit_reached，只有停止码能证明本轮用完了步数。
  switch (row.stop_code) {
    case 'max_steps_reached':
    case 'loop_guard_halted':
    case 'llm_empty_response':
    case 'max_tokens_truncated':
      return row.stop_code;
  }
  if (goal === 'limit_reached' || goal === 'stopped') return goal;
  if (row.goal_active || row.goal_state?.active) return 'incomplete';
  if (goal === 'achieved') return 'achieved';
  if (goal) return 'incomplete';
  return 'ended';
}

export type SessionIndicatorKind = 'spinner' | 'approval' | 'dot';

export function sessionOutcome(row: Session, t: Translate) {
  const state = displayState(row);
  const [zh, en, tone, dotClass] = states[state];
  const indicator: SessionIndicatorKind =
    state === 'running' ? 'spinner' : state === 'waiting_approval' ? 'approval' : 'dot';
  const isActive = state === 'running' || state === 'waiting_approval';
  const isPassed = state === 'achieved';
  const attention = tone === 'amber' || tone === 'rose' || (state === 'stopped' && row.status === 'done');
  const isPending = !isActive && (attention || state === 'stopped');
  // 自动标题来自整段历史，不作为本轮证据。只在显示时收起与本轮冲突的后缀。
  let title = row.title || '';
  if (row.title_source === 'auto') {
    if (!isPassed) title = title.replace(/\s*·\s*(已完成|已跑通|passed)$/i, '');
    if (isPassed || isActive) title = title.replace(/\s*·\s*(待续跑|卡在.*)$/, '');
  }
  return { state, title, label: t(zh, en), tone, dotClass, indicator, isActive, isPassed, isPending, attention };
}

// 列表、详情、推送共享同一会话的事件序号；只比较同一 ID，不按客户端时间猜新旧。
export function latestSession<T extends AgentSessionSummary>(previous: T | undefined, incoming: T): T {
  if (previous?.id === incoming.id && (previous.last_seq ?? -1) > (incoming.last_seq ?? -1)) return previous;
  return incoming;
}

export function mergeSessionListItem(
  previous: AgentSessionSummary | undefined,
  incoming: AgentSessionSummary & { next_seq?: number }
): AgentSessionSummary {
  // 旧版社区列表给的是下一条事件编号，详情给的是最后一条。
  const { last_seq: last, next_seq: next } = incoming;
  const seq = typeof last === 'number' && Number.isSafeInteger(last) && last >= -1 ? last
    : typeof next === 'number' && Number.isSafeInteger(next) && next >= 0 ? next - 1 : undefined;
  const row = seq === last ? incoming : { ...incoming, last_seq: seq };
  if (seq === undefined || previous?.id !== row.id) return row;
  if (latestSession(previous, row) === previous) return previous;
  if (seq === previous.last_seq && previous.status === 'done' && row.status === 'done' &&
      !row.goal_active && !('goal_state' in row) && row.goal_status === undefined && previous.goal_status) {
    return { ...row, goal_status: previous.goal_status };
  }
  return row;
}

// 概览 SSE 推送仅含轻量列与实况字段，合并时须保留完整列表中的富字段，同时保持 last_seq 单调不倒退。
export function mergePartialSessionUpdate(
  previous: AgentSessionSummary | undefined,
  incoming: AgentSessionSummary & { next_seq?: number }
): AgentSessionSummary {
  const { last_seq: last, next_seq: next } = incoming;
  const seq = typeof last === 'number' && Number.isSafeInteger(last) && last >= -1 ? last
    : typeof next === 'number' && Number.isSafeInteger(next) && next >= 0 ? next - 1 : undefined;
  const row = seq === last ? incoming : { ...incoming, last_seq: seq };
  if (!previous || previous.id !== row.id) return row;
  if (seq !== undefined && latestSession(previous, row) === previous) return previous;
  const merged: Record<string, unknown> = { ...previous };
  for (const [k, v] of Object.entries(row)) {
    if (k === 'next_seq') continue;
    if (v !== undefined) {
      merged[k] = v;
    }
  }
  if (seq !== undefined) {
    merged.last_seq = seq;
  }
  return merged as unknown as AgentSessionSummary;
}

// 单停有三个版本的响应，批量停止只认回执中逐项列出的 ID。
export function confirmedStops(response: unknown, sid?: string): Set<string> {
  const ids = new Set<string>();
  if (!response || typeof response !== 'object') return ids;
  const row = response as Record<string, unknown>;
  if (row.ok !== true) return ids;
  if (sid !== undefined) {
    if (!sid || row.status !== 'stopped' || ('id' in row && row.id !== sid) ||
        ('session_id' in row && row.session_id !== sid)) return ids;
    ids.add(sid);
  }
  const others = sid === undefined ? row.stopped_ids : row.cascaded_children;
  if (Array.isArray(others)) {
    for (const id of others) {
      if (typeof id === 'string' && id && id === id.trim()) ids.add(id);
    }
  }
  return ids;
}

// 只推进事件本身携带的序号。临时文本可能继承上一帧的 Last-Event-ID。
export function sessionEventCursor(current: number, event: Record<string, unknown>) {
  if (event.eof === true) return 'refresh';
  if (event.seq == null) return null;
  return typeof event.seq === 'number' && Number.isSafeInteger(event.seq) && event.seq >= 0 &&
    event.seq > current ? event.seq : 'ignore';
}
