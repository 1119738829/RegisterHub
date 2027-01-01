import type { AgentMessage, AgentSessionDetail } from '../types';

export type ChatViewFilter = 'all' | 'summary' | 'errors';

export interface QuickCommandPreset {
  id: string;
  labelZh: string;
  labelEn: string;
  text: string;
  action: 'send' | 'compact';
}

export const QUICK_COMMAND_PRESETS: readonly QuickCommandPreset[] = [
  {
    id: 'continue',
    labelZh: '继续',
    labelEn: 'Continue',
    text: '继续推进当前任务，直接执行下一步',
    action: 'send',
  },
  {
    id: 'single_run',
    labelZh: '单号实测',
    labelEn: 'Dry Run 1',
    text: '先单并发实测跑通 1 个账号并验活凭据',
    action: 'send',
  },
  {
    id: 'autofix',
    labelZh: '读黑匣子自修',
    labelEn: 'Debug & Fix',
    text: '读取最近一次失败黑匣子与日志，定位根因并修补重试',
    action: 'send',
  },
  {
    id: 'compound',
    labelZh: '走复利',
    labelEn: 'Compound',
    text: '对当前跑通站点执行复利收尾（tidy + harvest + record_case）',
    action: 'send',
  },
  {
    id: 'compact',
    labelZh: '压缩上下文',
    labelEn: 'Compact',
    text: '',
    action: 'compact',
  },
];

const SUMMARY_ROLES = new Set(['user', 'assistant', 'approval', 'compaction', 'llm_notice']);

const REJECTED_APPROVAL_STATUS_RE =
  /^(?:rejected|denied|timeout|timed_out|expired|cancelled|canceled|conflict|failed|error)$/i;

const ASSISTANT_ERROR_KEYWORD_RE =
  /(\[GOAL_BLOCKED:|报错|错误|失败|异常|受阻|阻塞|拦截|熔断|超时|拒绝|无法|不可用|\b(?:error|failed|failure|exception|traceback|blocker|blocked|timeout|timed out|forbidden|unauthorized|403|401|429|500|502|503|refused)\b)/i;

function isFailedToolMessage(msg: AgentMessage): boolean {
  if (msg.role !== 'tool') return false;
  const status = String(msg.status || '').trim().toLowerCase();
  if (msg.ok === false || status === 'failed' || status === 'error') return true;
  return Boolean(typeof msg.error === 'string' && msg.error.trim());
}

function isErrorNoticeMessage(msg: AgentMessage): boolean {
  if (msg.role !== 'llm_notice') return false;
  const level = String(msg.level || '').trim().toLowerCase();
  if (level === 'error' || level === 'warn' || level === 'warning') return true;
  if (typeof msg.status_code === 'number' && msg.status_code >= 400) return true;
  return false;
}

function isRejectedApprovalMessage(msg: AgentMessage): boolean {
  if (msg.role !== 'approval') return false;
  if (msg.approval_conflict) return true;
  const status = String(msg.status || '').trim();
  return REJECTED_APPROVAL_STATUS_RE.test(status);
}

function isPendingApprovalMessage(msg: AgentMessage): boolean {
  if (msg.role !== 'approval') return false;
  return String(msg.status || '').trim().toLowerCase() === 'pending';
}

function isAssistantErrorMessage(msg: AgentMessage): boolean {
  if (msg.role !== 'assistant') return false;
  const body = String(msg.content || '').trim();
  if (!body) return false;
  return ASSISTANT_ERROR_KEYWORD_RE.test(body);
}

export function filterChatMessages(
  messages: AgentMessage[],
  filter: ChatViewFilter
): AgentMessage[] {
  if (!Array.isArray(messages)) return [];
  if (filter === 'all') return messages;
  if (filter === 'summary') {
    return messages.filter((m) => SUMMARY_ROLES.has(m.role));
  }

  const out: AgentMessage[] = [];
  let prevWasFailedTool = false;

  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (isFailedToolMessage(m)) {
      out.push(m);
      prevWasFailedTool = true;
      continue;
    }

    if (m.role === 'tool') {
      prevWasFailedTool = false;
      continue;
    }

    if (isErrorNoticeMessage(m) || isRejectedApprovalMessage(m) || isPendingApprovalMessage(m)) {
      out.push(m);
      prevWasFailedTool = false;
      continue;
    }

    if (m.role === 'assistant') {
      const hasBody = Boolean(String(m.content || '').trim());
      if (prevWasFailedTool && hasBody) {
        out.push(m);
        prevWasFailedTool = false;
        continue;
      }
      if (isAssistantErrorMessage(m)) {
        out.push(m);
        prevWasFailedTool = false;
        continue;
      }
      if (hasBody) {
        prevWasFailedTool = false;
      }
      continue;
    }

    prevWasFailedTool = false;
  }

  return out;
}

export interface LocalFilePathHint {
  path: string;
  basename: string;
}

const LOCAL_FILE_EXT_PATTERN = 'py|json|har|log|txt|md|csv|png|jpg|jpeg|webp|yaml|yml|ts|js';
const SAFE_PATH_CHAR = '[^<>:"|?*\\r\\n;,`$&#=]';
const WINDOWS_FILE_PATH_RE = new RegExp(
  `^[A-Za-z]:[\\\\/](?:${SAFE_PATH_CHAR}+[\\\\/])*${SAFE_PATH_CHAR}+\\.(?:${LOCAL_FILE_EXT_PATTERN})$`,
  'i'
);
const UNIX_FILE_PATH_RE = new RegExp(
  `^\\/(?:Users|home)\\/(?:${SAFE_PATH_CHAR}+\\/)*${SAFE_PATH_CHAR}+\\.(?:${LOCAL_FILE_EXT_PATTERN})$`,
  'i'
);
const MID_STRING_EXT_DELIM_RE = new RegExp(`\\.(?:${LOCAL_FILE_EXT_PATTERN})[\\s,;:#&|]`, 'i');
const SCHEME_URL_RE = /^[a-z][a-z0-9+.-]*:\/\//i;

export function detectLocalFilePathPaste(text: string): LocalFilePathHint | null {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed || /[\r\n]/.test(trimmed)) return null;
  if (SCHEME_URL_RE.test(trimmed)) return null;

  let candidate = trimmed;
  if (
    (candidate.startsWith('"') && candidate.endsWith('"')) ||
    (candidate.startsWith("'") && candidate.endsWith("'"))
  ) {
    candidate = candidate.slice(1, -1).trim();
  }

  if (!candidate || /[\r\n]/.test(candidate)) return null;
  if (SCHEME_URL_RE.test(candidate) || candidate.includes('://')) return null;
  if (candidate.includes('"') || candidate.includes("'")) return null;
  if (MID_STRING_EXT_DELIM_RE.test(candidate)) return null;

  const isWin = WINDOWS_FILE_PATH_RE.test(candidate);
  const isUnix = !isWin && UNIX_FILE_PATH_RE.test(candidate);
  if (!isWin && !isUnix) return null;

  const parts = candidate.split(/[\\/]/).filter(Boolean);
  const basename = parts[parts.length - 1] || '';
  if (!basename) return null;
  return { path: candidate, basename };
}

export interface InterruptedResumeAction {
  id: string;
  labelZh: string;
  labelEn: string;
  prompt?: string;
  compact?: boolean;
}

export interface InterruptedResumeBanner {
  kind: 'step_limit' | 'loop_guard' | 'error';
  titleZh: string;
  titleEn: string;
  actions: InterruptedResumeAction[];
}

const RESUMABLE_IDLE_STATUSES = new Set(['idle', 'done', 'stopped', 'error', 'failed', 'interrupted']);
const INTERRUPTED_ERROR_STATUSES = new Set(['error', 'failed', 'stopped', 'interrupted']);
const CLEAN_STOP_CODES = new Set(['completed', 'goal_achieved', 'user_stopped', 'done', 'success']);
const STEP_LIMIT_RE = /已达到单轮最大|单轮最大步数|max_steps|step_limit/i;
const LOOP_GUARD_RE = /防死循环熔断|failure_guard|loop_guard/i;

function makeStepLimitBanner(): InterruptedResumeBanner {
  return {
    kind: 'step_limit',
    titleZh: '已达到单轮最大步数，可一键续跑下一轮',
    titleEn: 'Single-turn step limit reached; resume the next round',
    actions: [
      {
        id: 'continue_next_round',
        labelZh: '继续跑下一轮',
        labelEn: 'Continue next round',
        prompt: '继续上一轮未完成的步骤，直接推进到闭环验收',
      },
      {
        id: 'compact_and_resume',
        labelZh: '先压缩再续跑',
        labelEn: 'Compact & resume',
        prompt: '上下文已压缩，请承接上一轮进度继续执行剩余步骤',
        compact: true,
      },
    ],
  };
}

function makeLoopGuardBanner(): InterruptedResumeBanner {
  return {
    kind: 'loop_guard',
    titleZh: '触发防死循环熔断，建议切换排查路径后继续',
    titleEn: 'Loop guard triggered; switch strategy before continuing',
    actions: [
      {
        id: 'switch_approach',
        labelZh: '换思路继续',
        labelEn: 'Try new approach',
        prompt: '不要原样重试，请换一条排查路线或检查参数根因后继续',
      },
      {
        id: 'autofix_blackbox',
        labelZh: '读黑匣子自修',
        labelEn: 'Debug & Fix',
        prompt: '读取最近一次失败黑匣子与日志，定位根因并修补重试',
      },
    ],
  };
}

function makeGenericErrorBanner(): InterruptedResumeBanner {
  return {
    kind: 'error',
    titleZh: '上一轮执行异常中断，可读取日志自修或换思路继续',
    titleEn: 'Previous run stopped with an error; inspect logs or retry',
    actions: [
      {
        id: 'autofix_blackbox',
        labelZh: '读黑匣子自修',
        labelEn: 'Debug & Fix',
        prompt: '读取最近一次失败黑匣子与日志，定位根因并修补重试',
      },
      {
        id: 'switch_approach',
        labelZh: '换思路继续',
        labelEn: 'Try new approach',
        prompt: '不要原样重试，请换一条排查路线或检查参数根因后继续',
      },
    ],
  };
}

export function detectInterruptedResumeBanner(
  session: Pick<AgentSessionDetail, 'status' | 'messages' | 'last_error' | 'stop_code'> | null | undefined
): InterruptedResumeBanner | null {
  if (!session) return null;
  const status = String(session.status || '').trim().toLowerCase();
  if (!RESUMABLE_IDLE_STATUSES.has(status)) return null;

  const stopCode = String(session.stop_code || '').trim();
  if (stopCode && CLEAN_STOP_CODES.has(stopCode.toLowerCase())) return null;
  if (LOOP_GUARD_RE.test(stopCode)) return makeLoopGuardBanner();
  if (STEP_LIMIT_RE.test(stopCode)) return makeStepLimitBanner();

  const allMessages = Array.isArray(session.messages) ? session.messages : [];
  let lastUserIdx = -1;
  for (let i = allMessages.length - 1; i >= 0; i -= 1) {
    if (allMessages[i]?.role === 'user') {
      lastUserIdx = i;
      break;
    }
  }
  const sinceLastUser = lastUserIdx >= 0 ? allMessages.slice(lastUserIdx + 1) : allMessages;
  const tail = sinceLastUser.slice(-5);

  for (let i = tail.length - 1; i >= 0; i -= 1) {
    const m = tail[i];
    const kindStr = typeof m.kind === 'string' ? m.kind.trim() : '';
    if (kindStr) {
      if (LOOP_GUARD_RE.test(kindStr)) return makeLoopGuardBanner();
      if (STEP_LIMIT_RE.test(kindStr)) return makeStepLimitBanner();
    }
    if (m.role !== 'llm_notice' && m.role !== 'system') continue;
    const text = [m.title, m.detail, m.error, m.reason, m.content]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join(' ');
    if (!text) continue;
    if (LOOP_GUARD_RE.test(text)) return makeLoopGuardBanner();
    if (STEP_LIMIT_RE.test(text)) return makeStepLimitBanner();
  }

  if (INTERRUPTED_ERROR_STATUSES.has(status)) {
    const lastError = String(session.last_error || '').trim();
    if (lastError) {
      if (LOOP_GUARD_RE.test(lastError)) return makeLoopGuardBanner();
      if (STEP_LIMIT_RE.test(lastError)) return makeStepLimitBanner();
      if (status === 'error' || status === 'failed' || status === 'interrupted') {
        return makeGenericErrorBanner();
      }
    }
  }

  return null;
}

const PATH_BOUNDARY_BEFORE_RE = /[\s(\[{,;：:「『【"'`]/;
const PATH_BOUNDARY_AFTER_RE = /[\s)\]},;，。、」』】!?！？"'`]/;

function isStandalonePathOccurrence(text: string, idx: number, len: number, quoted: boolean): boolean {
  const before = idx > 0 ? text[idx - 1] : '';
  const after = idx + len < text.length ? text[idx + len] : '';
  if (quoted) {
    const okBefore = !before || PATH_BOUNDARY_BEFORE_RE.test(before);
    const okAfter = !after || PATH_BOUNDARY_AFTER_RE.test(after);
    return okBefore && okAfter;
  }
  const okBefore = !before || PATH_BOUNDARY_BEFORE_RE.test(before);
  const okAfter = !after || PATH_BOUNDARY_AFTER_RE.test(after);
  return okBefore && okAfter;
}

export function stripLocalPathFromText(text: string, path: string): string {
  const trimmed = text.trim();
  const unquoted =
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
      ? trimmed.slice(1, -1).trim()
      : trimmed;
  if (unquoted === path) return '';
  const variants: Array<{ token: string; quoted: boolean }> = [
    { token: `"${path}"`, quoted: true },
    { token: `'${path}'`, quoted: true },
    { token: path, quoted: false },
  ];
  for (const { token, quoted } of variants) {
    let searchFrom = 0;
    while (searchFrom <= text.length - token.length) {
      const idx = text.indexOf(token, searchFrom);
      if (idx < 0) break;
      if (isStandalonePathOccurrence(text, idx, token.length, quoted)) {
        const before = text.slice(0, idx);
        const after = text.slice(idx + token.length);
        const joined =
          before.endsWith(' ') && after.startsWith(' ') ? `${before}${after.slice(1)}` : `${before}${after}`;
        return joined.trim();
      }
      searchFrom = idx + 1;
    }
  }
  return text;
}

export function matchesConvertedLocalFile(
  uploadedFileNames: readonly string[],
  expectedBasename: string
): boolean {
  const target = expectedBasename.trim().toLowerCase();
  if (!target) return false;
  return uploadedFileNames.some((nm) => String(nm || '').trim().toLowerCase() === target);
}

/**
 * 判断详情刷新后是否需要重置正在展示的流式气泡：
 * - 跨会话或非 running 态立即重置；
 * - 同会话 running 态（无论手动刷新还是静默刷新），仅当最新详情已提交本轮新消息时重置；
 * - 严格限定在最后一个 user/tool 之后的全新 assistant 气泡内匹配，不把旧轮次同前缀误判为本轮已落盘。
 */
export function shouldResetLiveStreamOnDetailRefresh(opts: {
  sameSession: boolean;
  status?: string;
  prevMessages?: AgentMessage[];
  detailMessages?: AgentMessage[];
  liveText?: string;
}): boolean {
  if (!opts.sameSession || opts.status !== 'running') return true;
  const prevMsgs = opts.prevMessages || [];
  const detailMsgs = opts.detailMessages || [];
  const tailIdOf = (m?: AgentMessage | null) =>
    m ? `${m.role}:${m.call_id || m.tool_call_id || m.id || ''}` : '';
  const prevTailId = tailIdOf(prevMsgs[prevMsgs.length - 1]);
  const detailTailMsg = detailMsgs[detailMsgs.length - 1];
  const detailTailCommittedTurn =
    Boolean(detailTailMsg) &&
    (detailMsgs.length > prevMsgs.length || tailIdOf(detailTailMsg) !== prevTailId) &&
    (detailTailMsg.role === 'assistant' || detailTailMsg.role === 'tool');
  if (detailTailCommittedTurn) return true;

  const liveTextTrim = (opts.liveText || '').trim();
  if (!liveTextTrim) return false;
  let turnBoundaryIdx = -1;
  for (let i = detailMsgs.length - 1; i >= 0; i -= 1) {
    const role = detailMsgs[i]?.role;
    if (role === 'user' || role === 'tool') {
      turnBoundaryIdx = i;
      break;
    }
  }
  const prevUnchanged = new Set<string>();
  for (let i = 0; i < prevMsgs.length; i += 1) {
    const pm = prevMsgs[i];
    if (pm?.role !== 'assistant' || !pm.content) continue;
    prevUnchanged.add(`${pm.id || i}::${pm.content.trim()}`);
  }
  const trailingMsgs = detailMsgs.slice(turnBoundaryIdx + 1);
  return trailingMsgs.some((m, offset) => {
    if (m.role !== 'assistant' || !m.content) return false;
    const mc = m.content.trim();
    const absIdx = turnBoundaryIdx + 1 + offset;
    if (prevUnchanged.has(`${m.id || absIdx}::${mc}`)) return false;
    return mc === liveTextTrim || (liveTextTrim.length >= 24 && mc.startsWith(liveTextTrim.slice(0, 80)));
  });
}

export function resolveEffectiveModelPrefix(
  prefix: string,
  prefixGroups: ReadonlyArray<readonly [string, number]>,
  pinnedCount: number,
  totalModels: number
): string {
  if (prefix === 'all') return 'all';
  // 分组栏仅在 prefixGroups.length >= 2 时展示；隐藏分组栏时置顶与具名分组一并回落 all，避免失去退出入口
  if (prefixGroups.length < 2) return 'all';
  if (prefix === '__pinned__') {
    return pinnedCount > 0 && pinnedCount < totalModels ? '__pinned__' : 'all';
  }
  if (prefixGroups.some(([p]) => p === prefix)) {
    return prefix;
  }
  return 'all';
}

export type SessionLlmPatchOutcome = 'applied' | 'rolled_back' | 'superseded' | 'cleared';

export interface SessionLlmPatchJob<TState, TPayload> {
  nextState: TState;
  baselineState: TState;
  payload: TPayload;
  onApplied?: (confirmed: TState) => void;
  onRollback?: (confirmed: TState, err: unknown) => void;
  onSettled?: (outcome: SessionLlmPatchOutcome) => void;
}

/**
 * 按会话串行合并 PATCH 队列：
 * - 同一会话同时最多 1 个在途 PATCH，后续快速/混合切换浅合并 payload 到 pending，保证保留最后完整意图与服务端写入顺序；
 * - 旧请求失败时若已有更新请求排队，绝不回滚 UI；最新请求失败时回滚至最近一次服务端已确认状态；
 * - 无论成功、回滚、被取代还是会话清理，每个入队任务的 onSettled 都恰好触发一次，避免忙状态常驻或提前解除。
 */
export function createSessionLlmPatchQueue<TState, TPayload extends Record<string, unknown>>(
  sendPatch: (sid: string, payload: TPayload) => Promise<unknown>
) {
  type QueuedJob = {
    seq: number;
    nextState: TState;
    payload: TPayload;
    onApplied?: (confirmed: TState) => void;
    onRollback?: (confirmed: TState, err: unknown) => void;
    onSettled?: (outcome: SessionLlmPatchOutcome) => void;
    settled: boolean;
  };
  type Entry = {
    seq: number;
    epoch: number;
    inFlight: boolean;
    activeJob: QueuedJob | null;
    confirmedState: TState;
    latestState: TState;
    pending: QueuedJob | null;
    closed: boolean;
  };
  const entries = new Map<string, Entry>();

  const settleOnce = (job: QueuedJob | null | undefined, outcome: SessionLlmPatchOutcome) => {
    if (!job || job.settled) return;
    job.settled = true;
    job.onSettled?.(outcome);
  };

  const drain = async (sid: string, entry: Entry) => {
    if (entry.inFlight) return;
    entry.inFlight = true;
    try {
      while (!entry.closed && entry.pending) {
        const job = entry.pending;
        entry.pending = null;
        entry.activeJob = job;
        try {
          await sendPatch(sid, job.payload);
          if (entry.closed) {
            settleOnce(job, 'cleared');
            return;
          }
          entry.confirmedState = job.nextState;
          entry.epoch += 1;
          if (entry.seq === job.seq && !entry.pending) {
            entry.latestState = job.nextState;
            job.onApplied?.(job.nextState);
            settleOnce(job, 'applied');
          } else {
            settleOnce(job, 'superseded');
          }
        } catch (err) {
          if (entry.closed) {
            settleOnce(job, 'cleared');
            return;
          }
          if (entry.seq === job.seq && !entry.pending) {
            entry.epoch += 1;
            entry.latestState = entry.confirmedState;
            job.onRollback?.(entry.confirmedState, err);
            settleOnce(job, 'rolled_back');
          } else {
            settleOnce(job, 'superseded');
          }
        } finally {
          if (entry.activeJob === job) {
            entry.activeJob = null;
          }
        }
      }
    } finally {
      entry.inFlight = false;
      if (!entry.closed && entry.pending) {
        void drain(sid, entry);
      }
    }
  };

  return {
    enqueue(sid: string, job: SessionLlmPatchJob<TState, TPayload>): number {
      let entry = entries.get(sid);
      if (!entry || entry.closed) {
        entry = {
          seq: 0,
          epoch: 0,
          inFlight: false,
          activeJob: null,
          confirmedState: job.baselineState,
          latestState: job.nextState,
          pending: null,
          closed: false,
        };
        entries.set(sid, entry);
      } else if (!entry.inFlight && !entry.pending) {
        entry.confirmedState = job.baselineState;
      }
      const prevPending = entry.pending;
      const mergedPayload = prevPending
        ? ({ ...prevPending.payload, ...job.payload } as TPayload)
        : job.payload;
      if (prevPending) {
        settleOnce(prevPending, 'superseded');
      }
      const mySeq = ++entry.seq;
      entry.epoch += 1;
      entry.latestState = job.nextState;
      entry.pending = {
        seq: mySeq,
        nextState: job.nextState,
        payload: mergedPayload,
        onApplied: job.onApplied,
        onRollback: job.onRollback,
        onSettled: job.onSettled,
        settled: false,
      };
      void drain(sid, entry);
      return mySeq;
    },
    currentEpoch(sid: string): number {
      const entry = entries.get(sid);
      return entry && !entry.closed ? entry.epoch : 0;
    },
    getStaleDetailOverride(sid: string, epochAtRequestStart: number): TState | null {
      const entry = entries.get(sid);
      if (!entry || entry.closed) return null;
      if (entry.inFlight || entry.pending !== null || entry.epoch > epochAtRequestStart) {
        return entry.latestState;
      }
      return null;
    },
    syncConfirmed(sid: string, confirmedState: TState): void {
      const entry = entries.get(sid);
      if (entry && !entry.inFlight && !entry.pending) {
        entry.confirmedState = confirmedState;
        entry.latestState = confirmedState;
      }
    },
    clear(sid: string): void {
      const entry = entries.get(sid);
      if (entry) {
        entry.closed = true;
        const pendingJob = entry.pending;
        const activeJob = entry.activeJob;
        entry.pending = null;
        entry.activeJob = null;
        entries.delete(sid);
        settleOnce(pendingJob, 'cleared');
        settleOnce(activeJob, 'cleared');
      }
    },
  };
}
