import type { AgentMessage, AgentSessionDetail } from '../types';

const labels = {
  pending: ['待审批', 'Pending', 'amber'],
  approved: ['已批准本次', 'Approved once', 'emerald'],
  rejected: ['已拒绝', 'Rejected', 'rose'],
  cancelled: ['已取消', 'Cancelled', 'neutral'],
  timeout: ['已超时', 'Timed out', 'amber'],
  unknown: ['状态待核实', 'Unconfirmed', 'neutral'],
} as const;

type State = keyof typeof labels;
type Translate = (zh: string, en: string) => string;
type Fields = Record<string, unknown>;

function stateOf(raw: unknown): State {
  if (typeof raw !== 'string') return 'unknown';
  const state = raw.trim().toLowerCase();
  if (state === 'expired' || state === 'timed_out') return 'timeout';
  if (state === 'canceled') return 'cancelled';
  return Object.hasOwn(labels, state) ? state as State : 'unknown';
}

export function approvalView(status: unknown, id: unknown, t: Translate, canDecide = true) {
  let state = stateOf(status);
  if (state === 'pending' && (!canDecide || typeof id !== 'string' || !id.trim())) state = 'unknown';
  const [zh, en, tone] = labels[state];
  return { state, label: t(zh, en), tone, actionable: state === 'pending' };
}

function record(value: unknown): Fields {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
}

function comparableArgs(value: unknown): unknown {
  if (typeof value !== 'string' || !/^\s*(?:\[|\{)/.test(value)) return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

// 只比较 JSON 的实际内容。数组顺序有意义，对象字段顺序没有。
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) =>
    Object.hasOwn(b, key) && sameValue((a as Fields)[key], (b as Fields)[key]));
}

const identityFields = [['tool_name', 'tool'], ['rule_name', 'rule'], ['rule_id'], ['tool_args', 'args', 'arguments']];

function identityConflict(...sources: Fields[]): boolean {
  for (const aliases of identityFields) {
    let first: unknown;
    for (const source of sources) {
      for (const key of aliases) {
        const raw = source[key];
        if (raw == null || (typeof raw === 'string' && !raw.trim())) continue;
        const value = aliases[0] === 'tool_args' ? comparableArgs(raw) : raw;
        if (first !== undefined && !sameValue(first, value)) return true;
        first = value;
      }
    }
  }
  return false;
}

// 三个版本有平铺与嵌套两种响应。出现互相矛盾的 ID 或结果时不能代替服务端推断。
function unpack(value: unknown) {
  const outer = record(value);
  const inner = record(outer.approval);
  // 旧版消息的 id 是展示用前缀，approval_id 才是请求编号。
  const messageId = outer.role === 'approval' && typeof outer.approval_id === 'string' &&
    outer.id === `approval-${outer.approval_id}` ? outer.approval_id : outer.id;
  const ids = [outer.approval_id, messageId, inner.approval_id, inner.id]
    .filter((id): id is string => typeof id === 'string' && !!id.trim());
  const id = ids.length && ids.every((v) => v === ids[0]) ? ids[0] : '';
  const status = inner.status ?? outer.status;
  const conflict = outer.approval_conflict === true || inner.approval_conflict === true ||
    (inner.status != null && outer.status != null && stateOf(inner.status) !== stateOf(outer.status)) ||
    identityConflict(outer, inner);
  return { id, status: conflict ? 'unknown' : status, fields: { ...outer, ...inner }, conflict };
}

export function approvalIdOf(item: unknown): string {
  const { id, conflict } = unpack(item);
  return conflict ? '' : id;
}

export function currentApprovalId(session?: AgentSessionDetail | null): string {
  if (session?.status !== 'waiting_approval') return '';
  const pending = session.pending_approval;
  const pendingInfo = unpack(pending);
  const id = pendingInfo.id;
  if (pending && (!id || pendingInfo.conflict || pending.status !== 'pending' ||
      (pending.session_id && pending.session_id !== session.id))) return '';
  // 历史中的未结卡片（包括分叉复制来的消息）不能随下一次审批重新激活。
  const messages = session.messages || [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role === 'user' && !msg.steered) break;
    if (msg.role !== 'approval') continue;
    const { id: key, fields, conflict } = unpack(msg);
    if (!key || msg.status !== 'pending' || conflict || (pending && key !== id)) return '';
    if (pending && identityConflict(pendingInfo.fields, fields)) return '';
    if (messages.some((m, index) => index !== i && m.role === 'approval' && unpack(m).id === key)) return '';
    return key;
  }
  return id && !messages.some((m) => m.role === 'approval' && unpack(m).id === id) ? id : '';
}

export function approvalDecisionStatus(expectedId: string, response: unknown): State {
  const { id, status } = unpack(response);
  if (!id || id !== expectedId || record(response).ok !== true) return 'unknown';
  const state = stateOf(status);
  return state === 'pending' ? 'unknown' : state;
}

export type ApprovalDecisionAction = 'approve' | 'approve_all' | 'reject';

export interface ApprovalActionOutcome {
  status: State;
  permissionMode: 'full_access' | null;
}

export function approvalGrantedPermissionMode(response: unknown): 'full_access' | null {
  const rec = record(response);
  if (rec.ok !== true) return null;
  const inner = record(rec.approval);
  const mode = rec.permission_mode ?? inner.permission_mode;
  if (mode === 'full_access') return 'full_access';
  return null;
}

export function resolveApprovalActionResult(
  expectedId: string,
  decision: ApprovalDecisionAction,
  response: unknown
): ApprovalActionOutcome {
  const rec = record(response);
  if (rec.ok !== true) return { status: 'unknown', permissionMode: null };
  const status = approvalDecisionStatus(expectedId, response);
  const explicitMode = approvalGrantedPermissionMode(response);
  if (status !== 'unknown') {
    return {
      status,
      permissionMode:
        status === 'approved'
          ? (explicitMode ?? (decision === 'approve_all' ? 'full_access' : null))
          : null,
    };
  }
  // 兼容极简回执：{ ok: true, decision, permission_mode? }（未携带 id/status 字段，无冲突）
  const hasIdOrStatus =
    'id' in rec || 'approval_id' in rec || 'status' in rec || 'approval' in rec;
  if (!hasIdOrStatus && rec.decision === decision) {
    const inferred: State = decision === 'reject' ? 'rejected' : 'approved';
    return {
      status: inferred,
      permissionMode:
        inferred === 'approved'
          ? (explicitMode ?? (decision === 'approve_all' ? 'full_access' : null))
          : null,
    };
  }
  return { status: 'unknown', permissionMode: null };
}

export function approvalUpdate(eventType: string, payload: unknown, previous?: AgentMessage): AgentMessage | null {
  const { id, status, fields, conflict } = unpack(payload);
  const old = previous && unpack(previous);
  if (!id || (old && old.id !== id)) return null;
  const initial = eventType === 'approval_needed' || eventType === 'approval_required';
  let next = initial && status == null ? 'pending' : stateOf(status);
  if (eventType === 'approval_resolved' && next === 'pending') next = 'unknown';
  const prior = stateOf(previous?.status);
  const terminal = prior !== 'pending' && prior !== 'unknown';
  const stale = terminal && (next === 'pending' || next === 'unknown');
  const changed = old && identityConflict(old.fields, fields);
  const tool = fields.tool_name || fields.tool;
  if (conflict || old?.conflict || (!stale && (changed || (terminal && prior !== next)))) {
    return { role: 'approval', id, approval_id: id, ...previous, status: 'unknown', approval_conflict: true };
  }
  if (stale) {
    if (changed && previous && (previous.tool || previous.tool_name || previous.tool_args || previous.args || previous.arguments)) {
      return previous;
    }
    next = prior;
  }

  // resolved 事件通常只有 ID 和决定；不能清空首次请求的工具名、规则、参数和时间。
  const message: AgentMessage & { rule_id?: string } = {
    ...previous, role: 'approval', id: previous?.id || id, approval_id: id, status: next,
  };
  const rule = fields.rule_name || fields.rule;
  const args = fields.tool_args ?? fields.args ?? fields.arguments;
  const ts = fields.ts || fields.created_at;
  if (typeof tool === 'string' && tool.trim()) message.tool_name = tool;
  if (typeof rule === 'string' && rule.trim()) message.rule_name = rule;
  if (typeof fields.rule_id === 'string' && fields.rule_id.trim()) message.rule_id = fields.rule_id;
  if (typeof fields.reason === 'string' && fields.reason) message.reason = fields.reason;
  if (typeof fields.note === 'string' && fields.note.trim()) message.note = fields.note.trim();
  if ((typeof args === 'string' && args.trim()) || (args && typeof args === 'object' && !Array.isArray(args))) {
    message.tool_args = args as AgentMessage['tool_args'];
  }
  if (!message.ts && typeof ts === 'string') message.ts = ts;
  return message;
}
