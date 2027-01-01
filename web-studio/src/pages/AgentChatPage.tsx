import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bell,
  BellOff,
  BookOpen,
  Brain,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  Copy,
  CornerDownRight,
  Cpu,
  Download,
  FileCode2,
  FileUp,
  Filter,
  GitBranch,
  Globe,
  Hash,
  HelpCircle,
  Image as ImageIcon,
  KeyRound,
  Layers,
  ListTodo,
  ListTree,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Pin,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Star,
  Target,
  Terminal,
  Trash2,
  Unlock,
  WrapText,
  Wrench,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  type ComposerDraft,
  NEW_SESSION_DRAFT_KEY,
  hasPersistedNewSessionDraft,
  loadAgentDrafts,
  loadLastActiveSession,
  saveAgentDrafts,
  saveLastActiveSession,
} from '../lib/agentDrafts';
import {
  NOTIFY_PREF_EVENT,
  loadAgentNotifyPref,
  notifyAgentEvent,
  playSoftChime,
  requestDesktopNotifyPermission,
  saveAgentNotifyPref,
} from '../lib/agentNotify';
import {
  confirmedStops,
  latestSession,
  mergePartialSessionUpdate,
  mergeSessionListItem,
  sessionEventCursor,
  sessionOutcome,
} from '../lib/agentOutcome';
import {
  type ApprovalDecisionAction,
  approvalIdOf,
  approvalUpdate,
  approvalView,
  currentApprovalId,
  resolveApprovalActionResult,
} from '../lib/agentApproval';
import {
  BTW_ACCEPT_ATTR,
  BTW_MAX_TEXT_FILES,
  buildBtwBridgeMessage,
  isBtwAllowedFile,
  isBtwImageFile,
  normalizeBtwFileNames,
  normalizeBtwQueue,
  planBtwRestoreAttachments,
  removeBtwQueueItem,
  splitBtwUploads,
} from '../lib/btwHelpers';
import {
  formatLiveElapsed,
  onGlobalSessionEvent,
  patchGlobalSession,
  shouldNotifyApprovalNow,
  syncGlobalSessionsFromPage,
} from '../lib/sessionLiveStore';
import {
  type ChatViewFilter,
  type InterruptedResumeAction,
  type LocalFilePathHint,
  type QuickCommandPreset,
  QUICK_COMMAND_PRESETS,
  createSessionLlmPatchQueue,
  detectInterruptedResumeBanner,
  detectLocalFilePathPaste,
  filterChatMessages,
  matchesConvertedLocalFile,
  resolveEffectiveModelPrefix,
  shouldResetLiveStreamOnDetailRefresh,
  stripLocalPathFromText,
} from '../lib/mobileChatHelpers';
import { ApiError, apiFetch, getAuthToken, openAuthedEventSource, streamPostSSE } from '../lib/api';
import { getViewCache, setViewCache } from '../lib/cache';
import { copyText } from '../lib/clipboard';
import { tr, useI18n } from '../lib/i18n';
import {
  formatContextWindowLabel,
  getEffectiveContextWindowK,
  lookupModelReasoningCap,
  normalizeSessionReasoningEffort,
  resolveModelContextK,
  resolveReasoningOptionsForUI,
  type ModelReasoningCap,
  type SessionReasoningEffort,
} from '../lib/modelContext';
import { AgentReasoningPicker } from '../components/agent/AgentReasoningPicker';
import {
  ImportHandoffModal,
  ShareHandoffModal,
  type ImportHandoffResponse,
} from '../components/agent/SessionHandoffModals';
import type {
  AgentApproval,
  AgentAutofixPayload,
  AgentConfigResponse,
  AgentGoalState,
  AgentMessage,
  AgentMessageImage,
  AgentMessageMetrics,
  AgentPermissionMode,
  AgentPlanStep,
  AgentQueuedMessage,
  AgentSessionDetail,
  AgentSessionSummary,
  AgentSessionUpload,
  AgentSideQuestion,
  AgentSideQuestionQueueItem,
  AgentSideQuestionTool,
  AgentToolTailState,
  ConsoleMeta,
  LlmProfile,
  LlmProfilesResponse,
  RouteId,
} from '../types';
import {
  Badge,
  Button,
  Card,
  Collapsible,
  CopyButton,
  InstantTooltip,
  Modal,
  SearchInput,
  SelectMenu,
  cn,
  useConfirm,
  useOverlayEscape,
  usePresence,
  useToast,
} from '../components/UiPrimitives';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { TextFilePreviewModal, isTextPreviewableName, type TextFilePreviewPayload } from '../components/TextFilePreviewModal';
import { loadPrefs } from '../lib/theme';
import { useQViewAvailable } from '../lib/qview';

const PRESET_PROMPTS = [
  {
    id: 'probe-build-run',
    labelZh: '探测并写适配器 + 试跑 1 号',
    labelEn: 'Probe, Build Adapter & Trial Run',
    shortDescZh: '深度探测真实注册接口，自动编写适配器并单并发试跑闭环。',
    shortDescEn: 'Probe real signup endpoints, generate an adapter, and verify with a 1-account trial run.',
    promptZh: '请对目标站点执行深度探测，锁定注册与提 Key 真实接口，编写或派生站点适配器并单并发试跑 1 号完成闭环验收。',
    promptEn:
      'Perform a deep probe on the target site to identify the real signup and API key endpoints, write or scaffold the site adapter, and run a 1-account single-thread trial to verify end-to-end.',
  },
  {
    id: 'reverse-only',
    labelZh: '只做协议逆向分析',
    labelEn: 'Read-Only Protocol Analysis',
    shortDescZh: '只读分析注册接口链、人机盾类型与邮箱限制，暂不改文件。',
    shortDescEn: 'Analyze signup APIs, anti-bot checks, and email constraints without editing files.',
    promptZh: '仅对目标站点执行只读探测与协议逆向分析，输出注册接口链、人机盾类型、邮箱限制与推荐接入方案，暂不写文件。',
    promptEn:
      'Perform read-only probing and protocol analysis on the target site. Report signup endpoints, anti-bot type, email domain restrictions, and recommended integration strategy without modifying files.',
  },
  {
    id: 'autofix',
    labelZh: '分析最近失败并自动修复',
    labelEn: 'Diagnose & Auto-Fix Last Error',
    shortDescZh: '排查黑匣子日志与报错原因，定位根因修复后自动复测验证。',
    shortDescEn: 'Inspect recent blackbox logs and errors, fix the root cause, and re-verify.',
    promptZh: '请排查最近失败任务的黑匣子日志与报错原因，定位根因并修复对应适配器或配置后复测验证。',
    promptEn:
      'Inspect the latest failed task blackbox logs and error snapshots, identify the root cause, fix the adapter or config, and re-run a verification test.',
  },
];

function formatCompactTime(raw?: string): string {
  if (!raw) return '';
  try {
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return raw.slice(0, 16);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return raw.slice(0, 16);
  }
}

function formatJsonPretty(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return '';
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      return val;
    }
  }
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return String(val);
  }
}

type SideQuestionToolExt = AgentSideQuestionTool & {
  thinking?: string;
  screenshot_url?: string;
  checkpoint_id?: string;
  error?: string;
};

function mergeThinkingFragments(...parts: Array<string | undefined | null>): string {
  const out: string[] = [];
  for (const raw of parts) {
    const s = (raw || '').trim();
    if (!s) continue;
    if (out.includes(s)) continue;
    out.push(s);
  }
  return out.join('\n\n');
}

function normalizeSideQuestionTools(raw: unknown): SideQuestionToolExt[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: SideQuestionToolExt[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const t = raw[i] as Record<string, unknown> | null;
    if (!t || typeof t !== 'object') continue;
    const name = String(t.name || t.tool_name || '').trim();
    if (!name) continue;
    const rawStatus = String(t.status || '').toLowerCase();
    const ok = typeof t.ok === 'boolean' ? t.ok : rawStatus !== 'failed' && rawStatus !== 'error';
    const status: 'running' | 'done' | 'failed' =
      rawStatus === 'running' ? 'running' : ok ? 'done' : 'failed';
    out.push({
      id: String(t.id || t.call_id || `bt_${i}`),
      name,
      args: t.args && typeof t.args === 'object' ? (t.args as Record<string, unknown>) : undefined,
      ok,
      status,
      output: pickToolOutput(t.output) ?? pickToolOutput(t.result),
      thinking: typeof t.thinking === 'string' && t.thinking.trim() ? t.thinking.trim() : undefined,
      screenshot_url:
        typeof t.screenshot_url === 'string' && t.screenshot_url.trim() ? t.screenshot_url.trim() : undefined,
      checkpoint_id:
        typeof t.checkpoint_id === 'string' && t.checkpoint_id.trim() ? t.checkpoint_id.trim() : undefined,
      error: typeof t.error === 'string' && t.error.trim() ? t.error.trim() : undefined,
      duration_ms:
        typeof t.duration_ms === 'number' && Number.isFinite(t.duration_ms) ? t.duration_ms : undefined,
      ts: typeof t.ts === 'string' && t.ts ? t.ts : undefined,
    });
  }
  return out.length > 0 ? out : undefined;
}

function sideToolToAgentMessage(sqId: string, tool: SideQuestionToolExt): AgentMessage {
  return {
    id: `${sqId}_${tool.id}`,
    role: 'tool',
    tool_name: tool.name,
    tool_args: tool.args,
    tool_result: tool.output,
    thinking: tool.thinking,
    screenshot_url: tool.screenshot_url,
    checkpoint_id: tool.checkpoint_id,
    error: tool.error,
    ok: tool.ok,
    status: tool.status,
    duration_ms: tool.duration_ms,
    ts: tool.ts,
  };
}

function buildBtwToolPack(
  sqId: string,
  tools: SideQuestionToolExt[],
  combinedThinking: string
): { items: AgentMessage[]; trailingThinking: string } {
  const items = tools.map((bt) => sideToolToAgentMessage(sqId, bt));
  const cleanCombined = (combinedThinking || '').trim();
  if (items.length === 0 || !cleanCombined) {
    return { items, trailingThinking: '' };
  }
  const hasPerToolThinking = items.some((m) => Boolean(m.thinking?.trim()));
  if (!hasPerToolThinking) {
    items[0] = { ...items[0], thinking: cleanCombined };
    return { items, trailingThinking: '' };
  }
  const joinedToolThink = items
    .map((m) => (m.thinking || '').trim())
    .filter(Boolean)
    .join('\n\n');
  if (cleanCombined === joinedToolThink) {
    return { items, trailingThinking: '' };
  }
  if (joinedToolThink && cleanCombined.startsWith(joinedToolThink)) {
    return { items, trailingThinking: cleanCombined.slice(joinedToolThink.length).trim() };
  }
  if (items.some((m) => (m.thinking || '').trim() === cleanCombined)) {
    return { items, trailingThinking: '' };
  }
  return { items, trailingThinking: cleanCombined };
}

function pickToolOutput(val: unknown): string | undefined {
  if (val === undefined || val === null) return undefined;
  if (typeof val === 'string') return val.length > 0 ? val : undefined;
  return formatJsonPretty(val);
}

function isLocalEndpoint(baseUrl?: string): boolean {
  const raw = (baseUrl || '').trim();
  if (!raw) return false;
  try {
    const u = new URL(raw.includes('://') ? raw : `http://${raw}`);
    const host = u.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch {
    return /(?:^|\/\/)(localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(raw);
  }
}

function isImeSafeEnter(e: React.KeyboardEvent): boolean {
  return e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229;
}

const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
// 与 DSH dsh-paste-dock 对齐：≥500 个 UTF-16 code unit 的纯文本粘贴自动存成 txt 附件
const LARGE_PASTE_MIN_CHARS = 500;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif)$/i;

function isImageFileName(name?: string): boolean {
  return IMAGE_EXT_RE.test(String(name || '').trim());
}

function isImageUpload(item: Pick<AgentSessionUpload, 'name' | 'path' | 'mime' | 'is_image'>): boolean {
  if (item.is_image === true) return true;
  if (typeof item.mime === 'string' && item.mime.toLowerCase().startsWith('image/')) return true;
  return isImageFileName(item.name) || isImageFileName(item.path);
}

function buildSessionFileUrl(sid?: string, subpath?: string): string {
  const cleanSid = (sid || '').trim();
  const cleanSub = (subpath || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!cleanSid || !cleanSub) return '';
  const encodedSub = cleanSub
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  if (!encodedSub) return '';
  return `/api/agent/sessions/${encodeURIComponent(cleanSid)}/files/${encodedSub}`;
}

function normalizeSessionSubpath(raw: string): string {
  const norm = (raw || '').trim().replace(/\\/g, '/');
  // 兼容消息里保存的绝对路径：只取 uploads/<name> 或 captures/<name>
  const m = /(?:^|\/)(uploads|captures)\/([^/]+)$/.exec(norm);
  if (m) return `${m[1]}/${m[2]}`;
  return norm.replace(/^\/+/, '');
}

async function openSessionFileInQView(sid: string, subpath: string): Promise<void> {
  const cleanSid = (sid || '').trim();
  const cleanSub = normalizeSessionSubpath(subpath);
  if (!cleanSid || !cleanSub) throw new Error('缺少会话或文件路径');
  await apiFetch(`/api/agent/sessions/${encodeURIComponent(cleanSid)}/open-qview`, {
    method: 'POST',
    body: JSON.stringify({ subpath: cleanSub }),
  });
}

// 用户消息里发送附件时由前端拼入的引用行（见 attachmentPrefix 构造处）
const USER_ATTACHMENT_MARKER_RE = /^\s*\[(?:已上传附件|Uploaded\s+attachment)\s*[:：]\s*([^\]]+)\]\s*$/i;

function resolveAgentImageUrl(img: AgentMessageImage, sid?: string): string {
  const direct = (img.url || '').trim();
  if (direct) return direct;
  const sub = (img.subpath || (img.name ? `uploads/${img.name}` : '')).trim();
  return buildSessionFileUrl(sid, sub);
}

function uploadToMessageImage(sid: string, file: AgentSessionUpload): AgentMessageImage {
  const subpath = (file.subpath || `uploads/${file.name}`).replace(/\\/g, '/').replace(/^\/+/, '');
  const url = (file.url || '').trim() || buildSessionFileUrl(sid, subpath);
  return {
    name: file.name,
    subpath,
    ...(url ? { url } : {}),
    ...(file.mime ? { mime: file.mime } : {}),
    ...(typeof file.size_bytes === 'number' && Number.isFinite(file.size_bytes)
      ? { size_bytes: file.size_bytes }
      : {}),
  };
}

function safeDecodeUrlSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function normalizeMessageImages(raw: unknown, fallbackSid?: string): AgentMessageImage[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: AgentMessageImage[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const subpathRaw =
      typeof rec.subpath === 'string' ? rec.subpath.trim().replace(/\\/g, '/').replace(/^\/+/, '') : '';
    const urlRaw = typeof rec.url === 'string' ? rec.url.trim() : '';
    const nameRaw =
      typeof rec.name === 'string' && rec.name.trim()
        ? rec.name.trim()
        : subpathRaw
          ? subpathRaw.split('/').pop() || `image-${i + 1}.png`
          : urlRaw
            ? safeDecodeUrlSegment(urlRaw.split('/').pop()?.split('?')[0] || `image-${i + 1}.png`)
            : '';
    if (!nameRaw && !subpathRaw && !urlRaw) continue;
    const subpath = subpathRaw || (nameRaw ? `uploads/${nameRaw}` : undefined);
    const url = urlRaw || (fallbackSid && subpath ? buildSessionFileUrl(fallbackSid, subpath) : undefined);
    out.push({
      name: nameRaw || `image-${i + 1}.png`,
      ...(subpath ? { subpath } : {}),
      ...(url ? { url } : {}),
      ...(typeof rec.mime === 'string' && rec.mime.trim() ? { mime: rec.mime.trim() } : {}),
      ...(typeof rec.size_bytes === 'number' && Number.isFinite(rec.size_bytes)
        ? { size_bytes: rec.size_bytes }
        : {}),
      ...(typeof rec.detail === 'string' && rec.detail.trim() ? { detail: rec.detail.trim() } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

function imageListSignature(images?: AgentMessageImage[]): string {
  if (!Array.isArray(images) || images.length === 0) return '';
  return images.map((img) => `${img.name || ''}|${img.subpath || ''}|${img.url || ''}`).join(';;');
}

function extractClipboardImageFiles(e: React.ClipboardEvent): File[] {
  const items = Array.from(e.clipboardData?.items || []);
  const imgItems = items.filter((it) => it.kind === 'file' && it.type.startsWith('image/'));
  if (imgItems.length === 0) return [];
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const out: File[] = [];
  imgItems.forEach((it, idx) => {
    const rawFile = it.getAsFile();
    if (!rawFile) return;
    const extRaw = (rawFile.type.split('/')[1] || 'png').toLowerCase();
    const ext = extRaw === 'jpeg' ? 'jpg' : extRaw.replace(/[^a-z0-9]/g, '') || 'png';
    const suffix = imgItems.length > 1 ? `-${idx + 1}` : '';
    out.push(
      new File([rawFile], `clipboard-${ts}${suffix}.${ext}`, {
        type: rawFile.type || 'image/png',
      })
    );
  });
  return out;
}

const SessionImage = React.memo(function SessionImage({
  src,
  alt,
  className,
  loading = 'lazy',
}: {
  src: string;
  alt: string;
  className?: string;
  loading?: 'lazy' | 'eager';
}) {
  const token = getAuthToken();
  const isDemo =
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { __RH_STUDIO_DEMO__?: boolean }).__RH_STUDIO_DEMO__);
  const needAuthFetch = Boolean((token || isDemo) && src.startsWith('/api/'));
  const [blobUrl, setBlobUrl] = useState<string>('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (!needAuthFetch) {
      setBlobUrl('');
      return;
    }
    const ctrl = new AbortController();
    let createdUrl = '';
    setBlobUrl('');
    void fetch(src, {
      ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
      signal: ctrl.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        if (ctrl.signal.aborted) return;
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      });
    return () => {
      ctrl.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [src, needAuthFetch, token]);

  const effSrc = needAuthFetch ? blobUrl : src;
  if (failed) {
    return (
      <span
        aria-label={alt}
        className={cn(
          'inline-flex items-center justify-center bg-[var(--bg-muted)] text-[var(--text-muted)]',
          className
        )}
      >
        <ImageIcon className="h-4 w-4 opacity-60" />
      </span>
    );
  }
  if (!effSrc) {
    return <span aria-hidden="true" className={cn('inline-block animate-pulse bg-[var(--bg-muted)]', className)} />;
  }
  return <img src={effSrc} alt={alt} loading={loading} className={className} onError={() => setFailed(true)} />;
});

const MessageImagesGrid = React.memo(function MessageImagesGrid({
  images,
  sessionId,
  variant = 'bubble',
  onPreview,
}: {
  images: AgentMessageImage[];
  sessionId?: string;
  variant?: 'bubble' | 'compact';
  onPreview?: (url: string, title: string) => void;
}) {
  const { t } = useI18n();
  if (!images || images.length === 0) return null;
  const single = images.length === 1;
  return (
    <div
      className={cn(
        'flex flex-wrap items-center',
        variant === 'compact' ? 'gap-1.5' : 'gap-2'
      )}
    >
      {images.map((img, idx) => {
        const src = resolveAgentImageUrl(img, sessionId);
        if (!src) return null;
        const label = img.name || t('图片附件', 'Image attachment');
        return (
          <button
            key={`${img.subpath || img.url || img.name || 'img'}-${idx}`}
            type="button"
            onClick={() => onPreview?.(src, label)}
            title={t(`点击放大查看：${label}`, `Click to enlarge: ${label}`)}
            aria-label={t(`放大预览 ${label}`, `Preview ${label}`)}
            className={cn(
              'group/img relative inline-flex shrink-0 overflow-hidden border border-black/10 bg-[var(--bg-muted)]/60 transition-opacity hover:opacity-95 focus:outline-none dark:border-white/10 cursor-pointer',
              variant === 'compact'
                ? 'h-12 w-12 rounded-md'
                : single
                  ? 'max-h-52 max-w-[260px] rounded-lg'
                  : 'h-24 w-24 rounded-lg'
            )}
          >
            <SessionImage
              src={src}
              alt={label}
              className={cn(
                variant === 'compact'
                  ? 'h-12 w-12 object-cover'
                  : single
                    ? 'max-h-52 w-auto max-w-[260px] object-contain'
                    : 'h-24 w-24 object-cover'
              )}
            />
            <span className="pointer-events-none absolute right-1 bottom-1 inline-flex h-4 w-4 items-center justify-center rounded bg-zinc-950/70 text-white opacity-0 transition-opacity group-hover/img:opacity-100">
              <Maximize2 className="h-2.5 w-2.5" />
            </span>
          </button>
        );
      })}
    </div>
  );
});

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error(tr('读取附件内容失败', 'Failed to read attachment content')));
        return;
      }
      const commaIdx = reader.result.indexOf(',');
      resolve(commaIdx >= 0 ? reader.result.slice(commaIdx + 1) : reader.result);
    };
    reader.onerror = () => reject(new Error(tr('读取本地文件失败', 'Failed to read local file')));
    reader.readAsDataURL(file);
  });
}

function extractHostTitle(url: string): string {
  try {
    const u = new URL(url.includes('://') ? url : `https://${url}`);
    return u.hostname.replace(/^www\./, '');
  } catch {
    return url.slice(0, 28);
  }
}

/* ---------- Telemetry Formatting & Per-Message Metrics Strip ---------- */

function formatCompactTokens(n?: number): string {
  if (n === undefined || n === null || !Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}K`;
  return String(Math.round(n));
}

function formatDurationBrief(ms?: number): string {
  if (ms === undefined || ms === null || !Number.isFinite(ms) || ms <= 0) return '';
  if (ms < 100) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const mins = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${mins}m${String(rem).padStart(2, '0')}s`;
}

function shortenModelName(model?: string): string {
  const raw = (model || '').trim();
  if (!raw) return '';
  return raw.replace(/^(?:auto|openai|anthropic|google|openrouter|deepseek(?:-ai)?|xai|moonshotai|z-ai|qwen|minimax|zai)\//i, '');
}

function computeCacheHitPct(inputTokens?: number, cacheRead?: number, explicitPct?: number): number | null {
  if (explicitPct !== undefined && explicitPct !== null && Number.isFinite(explicitPct)) {
    return Math.max(0, Math.min(100, Math.round(explicitPct)));
  }
  const inp = Number(inputTokens ?? 0);
  const cr = Number(cacheRead ?? 0);
  if (!Number.isFinite(inp) || !Number.isFinite(cr)) return null;
  if (inp <= 0 && cr <= 0) return null;
  const denom = cr > inp ? inp + cr : inp;
  if (denom <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((cr / denom) * 100)));
}

function cacheHitToneClass(pct: number): string {
  if (pct >= 50) return 'text-emerald-600 dark:text-emerald-400';
  if (pct >= 1) return 'text-amber-600 dark:text-amber-400';
  return 'text-zinc-400 dark:text-zinc-500';
}

function estimateChunkTokens(chunk: string): number {
  if (!chunk) return 0;
  let cjk = 0;
  for (let i = 0; i < chunk.length; i += 1) {
    if (chunk.charCodeAt(i) > 0x2e7f) cjk += 1;
  }
  const other = chunk.length - cjk;
  return cjk * 0.72 + other * 0.25;
}

function MessageTelemetryStrip({ metrics }: { metrics: AgentMessageMetrics }) {
  const { t } = useI18n();
  const tokS = typeof metrics.tok_s === 'number' && Number.isFinite(metrics.tok_s) && metrics.tok_s > 0 ? metrics.tok_s : null;
  const ttftStr =
    typeof metrics.ttft_ms === 'number' && Number.isFinite(metrics.ttft_ms) && metrics.ttft_ms > 0
      ? formatDurationBrief(metrics.ttft_ms)
      : '';
  const latStr =
    typeof metrics.latency_ms === 'number' && Number.isFinite(metrics.latency_ms) && metrics.latency_ms > 0
      ? formatDurationBrief(metrics.latency_ms)
      : '';
  const hasCacheInfo =
    metrics.cache_hit_pct !== undefined ||
    metrics.cache_read_tokens !== undefined ||
    metrics.cache_write_tokens !== undefined;
  const cachePct = hasCacheInfo
    ? computeCacheHitPct(metrics.input_tokens, metrics.cache_read_tokens, metrics.cache_hit_pct)
    : null;
  const inTok = typeof metrics.input_tokens === 'number' && Number.isFinite(metrics.input_tokens) ? metrics.input_tokens : 0;
  const outTok = typeof metrics.output_tokens === 'number' && Number.isFinite(metrics.output_tokens) ? metrics.output_tokens : 0;
  const cacheRead = typeof metrics.cache_read_tokens === 'number' && Number.isFinite(metrics.cache_read_tokens) ? metrics.cache_read_tokens : 0;
  const cacheWrite = typeof metrics.cache_write_tokens === 'number' && Number.isFinite(metrics.cache_write_tokens) ? metrics.cache_write_tokens : 0;

  if (!tokS && !ttftStr && !latStr && cachePct === null && inTok <= 0 && outTok <= 0) {
    return null;
  }

  const tokenDetailTitle = t(
    `输入 ${inTok.toLocaleString()} · 缓存读 ${cacheRead.toLocaleString()} · 缓存写 ${cacheWrite.toLocaleString()} · 输出 ${outTok.toLocaleString()}`,
    `In ${inTok.toLocaleString()} · Cache Read ${cacheRead.toLocaleString()} · Cache Write ${cacheWrite.toLocaleString()} · Out ${outTok.toLocaleString()}`
  );

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5 font-sans text-[11px] tabular-nums">
      {tokS !== null && (
        <span
          title={t('平均生成吞吐速率', 'Average generation throughput')}
          className="inline-flex items-baseline gap-0.5 rounded-md border border-zinc-200/85 bg-zinc-100/80 px-1.5 py-0.5 text-[11px] tabular-nums dark:border-zinc-800 dark:bg-zinc-900/90"
        >
          <span className="font-semibold text-zinc-800 dark:text-zinc-100">{tokS.toFixed(1)}</span>
          <span className="text-[10px] text-zinc-500 dark:text-zinc-400">tok/s</span>
        </span>
      )}
      {(ttftStr || latStr) && (
        <span
          title={
            ttftStr && latStr
              ? t(
                  `首字延迟 ${Math.round(metrics.ttft_ms || 0)}ms · 总耗时 ${Math.round(metrics.latency_ms || 0)}ms`,
                  `TTFT ${Math.round(metrics.ttft_ms || 0)}ms · Total ${Math.round(metrics.latency_ms || 0)}ms`
                )
              : ttftStr
                ? t(`首字延迟 ${Math.round(metrics.ttft_ms || 0)}ms`, `TTFT ${Math.round(metrics.ttft_ms || 0)}ms`)
                : t(`总耗时 ${Math.round(metrics.latency_ms || 0)}ms`, `Total ${Math.round(metrics.latency_ms || 0)}ms`)
          }
          className="text-zinc-500 dark:text-zinc-400"
        >
          {ttftStr && latStr
            ? `${t('首字', 'TTFT')} ${ttftStr} · ${latStr}`
            : ttftStr
              ? `${t('首字', 'TTFT')} ${ttftStr}`
              : latStr}
        </span>
      )}
      {cachePct !== null && (
        <span
          title={tokenDetailTitle}
          className={cn(
            'rounded bg-zinc-100/85 px-1.5 py-0.5 font-medium dark:bg-zinc-800/75',
            cacheHitToneClass(cachePct)
          )}
        >
          {t('缓存', 'Cache')} {cachePct}%
        </span>
      )}
      {(inTok > 0 || outTok > 0) && (
        <span title={tokenDetailTitle} className="text-zinc-500 dark:text-zinc-400">
          {t('入', 'In')} {formatCompactTokens(inTok)} · {t('出', 'Out')} {formatCompactTokens(outTok)}
        </span>
      )}
    </div>
  );
}

/* ---------- Collapsible Tool Execution Accordion Card (ARTEX-Style) ---------- */

function extractScreenshotUrl(msg: AgentMessage, outputText: string): string {
  if (typeof msg.screenshot_url === 'string' && msg.screenshot_url.trim()) {
    return msg.screenshot_url.trim();
  }
  const raw = outputText.trim();
  if (
    raw.startsWith('{') &&
    (raw.includes('screenshot_url') || raw.includes('"url"') || raw.includes('"image_url"'))
  ) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (typeof parsed.screenshot_url === 'string' && parsed.screenshot_url.trim()) {
        return parsed.screenshot_url.trim();
      }
      const toolName = msg.tool_name || msg.tool || msg.name || '';
      if (toolName === 'view_image') {
        const cand = parsed.image_url ?? parsed.url;
        if (
          typeof cand === 'string' &&
          cand.trim() &&
          (cand.trim().startsWith('/api/') || cand.trim().startsWith('data:image/'))
        ) {
          return cand.trim();
        }
      }
    } catch {
      // ignore non-json output
    }
  }
  return '';
}

function extractCheckpointId(msg: AgentMessage): string {
  if (typeof msg.checkpoint_id === 'string' && msg.checkpoint_id.trim()) {
    return msg.checkpoint_id.trim();
  }
  const raw = (
    pickToolOutput(msg.tool_result) ??
    pickToolOutput(msg.output) ??
    pickToolOutput(msg.result) ??
    ''
  ).trim();
  if (raw.startsWith('{') && raw.includes('checkpoint_id')) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (typeof parsed.checkpoint_id === 'string' && parsed.checkpoint_id.trim()) {
        return parsed.checkpoint_id.trim();
      }
    } catch {
      // ignore non-json output
    }
  }
  return '';
}

function summarizeToolArgs(toolName: string, rawArgs: unknown, isEn = false): string {
  if (rawArgs === undefined || rawArgs === null) return '';
  let obj: Record<string, unknown> | null = null;
  if (typeof rawArgs === 'string') {
    const trimmed = rawArgs.trim();
    if (!trimmed) return '';
    if (trimmed.length > 8000) {
      return trimmed.slice(0, 160).replace(/\s+/g, ' ').slice(0, 96);
    }
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      } else {
        return trimmed.slice(0, 160).replace(/\s+/g, ' ').slice(0, 96);
      }
    } catch {
      return trimmed.slice(0, 160).replace(/\s+/g, ' ').slice(0, 96);
    }
  } else if (typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
    obj = rawArgs as Record<string, unknown>;
  }
  if (!obj) return '';

  if (toolName === 'update_plan' && Array.isArray(obj.steps)) {
    const steps = obj.steps as Array<{ title?: string; status?: string }>;
    const running = steps.find((s) => s?.status === 'running');
    return running?.title
      ? isEn
        ? `${steps.length} steps · ${running.title}`
        : `${steps.length} 步 · ${running.title}`
      : isEn
        ? `${steps.length}-step plan`
        : `${steps.length} 步执行计划`;
  }

  const priorityKeys = ['url', 'site', 'name', 'path', 'subpath', 'file', 'script', 'keyword', 'filename', 'command', 'click_selector', 'fill_email'];
  const parts: string[] = [];
  for (const key of priorityKeys) {
    const v = obj[key];
    if (v !== undefined && v !== null) {
      const rawStr = typeof v === 'string' ? v.slice(0, 180) : String(v).slice(0, 180);
      const s = rawStr.replace(/\s+/g, ' ').trim();
      if (s) {
        parts.push(priorityKeys.indexOf(key) <= 4 && parts.length === 0 ? s : `${key}=${s}`);
        if (parts.length >= 2) break;
      }
    }
  }
  if (parts.length > 0) {
    return parts.join(' · ').slice(0, 110);
  }
  const keys = Object.keys(obj);
  if (keys.length === 0) return '';
  const fallback = keys
    .slice(0, 2)
    .map((k) => {
      const val = obj![k];
      let text: string;
      if (typeof val === 'string') {
        text = val.slice(0, 80);
      } else if (Array.isArray(val)) {
        text = isEn ? `[${val.length} items]` : `[${val.length} 项]`;
      } else if (val && typeof val === 'object') {
        text = `{${Object.keys(val as Record<string, unknown>).slice(0, 3).join(',')}}`;
      } else {
        text = String(val ?? '');
      }
      return `${k}=${text.replace(/\s+/g, ' ').slice(0, 40)}`;
    })
    .join(' · ');
  return fallback.slice(0, 110);
}

const LARGE_TOOL_PREVIEW_CHARS = 12_000;

const ToolExecutionCard = React.memo(function ToolExecutionCard({
  msg,
  hideThinking = false,
  autoExpandFailed = true,
  onPreviewScreenshot,
  onRestoreCheckpoint,
  restoringCheckpointId,
}: {
  msg: AgentMessage;
  hideThinking?: boolean;
  autoExpandFailed?: boolean;
  onPreviewScreenshot?: (url: string, title: string) => void;
  onRestoreCheckpoint?: (checkpointId: string, label: string) => void;
  restoringCheckpointId?: string | null;
}) {
  const { t, isEn } = useI18n();
  const toolName = msg.tool_name || msg.tool || msg.name || 'tool';
  const rawStatus = (msg.status || (msg.ok === false || msg.error ? 'failed' : 'done')).toLowerCase();
  const isRunning = rawStatus === 'running' || rawStatus === 'pending';
  const isFailed = rawStatus === 'failed' || rawStatus === 'error' || rawStatus === 'denied' || rawStatus === 'blocked';
  // 默认仅近期/实时失败时自动展开；历史长轨迹中的旧失败卡保持紧凑单行，点击即展
  const [expanded, setExpanded] = useState(isFailed && autoExpandFailed);
  const userToggledRef = useRef(false);
  const [tabOverride, setTabOverride] = useState<'output' | 'args' | null>(null);
  const [wrapOutput, setWrapOutput] = useState(true);
  const [fullOutputHeight, setFullOutputHeight] = useState(false);
  const [showFullLarge, setShowFullLarge] = useState(false);

  useEffect(() => {
    if (userToggledRef.current) return;
    // 仅在新失败时自动展开，不随新消息推入把已展开的失败卡骤然收起导致 250px 跳屏
    if (isFailed && autoExpandFailed) {
      setExpanded(true);
    }
  }, [isRunning, isFailed, autoExpandFailed]);

  const rawArgs = msg.tool_args ?? msg.args ?? msg.arguments;
  const argsPreview = useMemo(() => summarizeToolArgs(toolName, rawArgs, isEn), [toolName, rawArgs, isEn]);
  // 折叠状态下跳过 JSON 格式化与大文本拼接，展开时再按需解析
  const argsPretty = useMemo(() => (expanded ? formatJsonPretty(rawArgs) : ''), [expanded, rawArgs]);
  const outputText = useMemo(() => {
    if (!expanded) return '';
    return (
      pickToolOutput(msg.tool_result) ??
      pickToolOutput(msg.output) ??
      pickToolOutput(msg.result) ??
      pickToolOutput(msg.content) ??
      ''
    );
  }, [expanded, msg.tool_result, msg.output, msg.result, msg.content]);

  const hasScreenshotHint = useMemo(() => {
    if (typeof msg.screenshot_url === 'string' && msg.screenshot_url.trim()) return true;
    const rawOut = msg.tool_result ?? msg.output ?? msg.result ?? msg.content;
    if (typeof rawOut === 'string' && rawOut.includes('screenshot_url')) return true;
    if (
      toolName === 'view_image' &&
      !isRunning &&
      !isFailed &&
      typeof rawOut === 'string' &&
      (rawOut.includes('"url"') || rawOut.includes('"image_url"'))
    ) {
      return true;
    }
    return false;
  }, [msg.screenshot_url, msg.tool_result, msg.output, msg.result, msg.content, toolName, isRunning, isFailed]);

  const displayOutput = expanded ? msg.error || outputText : '';
  const activeTab: 'output' | 'args' =
    tabOverride === 'args' && argsPretty
      ? 'args'
      : tabOverride === 'output' && displayOutput
        ? 'output'
        : displayOutput
          ? 'output'
          : argsPretty
            ? 'args'
            : 'output';
  const activeContent = activeTab === 'args' ? argsPretty : displayOutput;

  const isLongContent = useMemo(() => {
    if (!expanded || !activeContent) return false;
    if (activeContent.length > 450) return true;
    let lines = 1;
    for (let i = 0; i < activeContent.length; i += 1) {
      if (activeContent.charCodeAt(i) === 10) {
        lines += 1;
        if (lines > 8) return true;
      }
    }
    return false;
  }, [expanded, activeContent]);

  const screenshotUrl = useMemo(
    () => (expanded ? extractScreenshotUrl(msg, outputText) : ''),
    [expanded, msg, outputText]
  );
  const checkpointId = useMemo(
    () =>
      (toolName === 'write_adapter' || toolName === 'patch_adapter') && !isRunning && !isFailed
        ? extractCheckpointId(msg)
        : '',
    [toolName, isRunning, isFailed, msg]
  );
  const isRestoringThis = Boolean(checkpointId && restoringCheckpointId === checkpointId);
  const ToolIcon = toolName === 'run_adapter' ? Terminal : toolName === 'view_image' ? ImageIcon : Wrench;

  const statusToneClass = isRunning
    ? 'text-[var(--accent-text)]'
    : isFailed
      ? 'text-rose-600 dark:text-rose-400'
      : 'text-emerald-600 dark:text-emerald-400';

  const outputPanelClass = isFailed
    ? 'border-l-2 border-rose-500 bg-[var(--tool-error-bg)]'
    : isRunning
      ? 'border-l-2 border-[var(--accent-bar)] bg-[var(--tool-pending-bg)]'
      : 'border-l-2 border-emerald-500 bg-[var(--tool-success-bg)]';

  const statusLabel = isRunning
    ? t('执行中…', 'Running…')
    : isFailed
      ? rawStatus === 'denied' || rawStatus === 'blocked'
        ? t('✕ 已拦截', '✕ Blocked')
        : t('✕ 失败', '✕ Failed')
      : '✓';

  const thinkingText = !hideThinking ? (msg.thinking || '').trim() : '';

  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => {
            userToggledRef.current = true;
            setExpanded((e) => !e);
          }}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-[var(--bg-muted)]/60 focus:outline-none cursor-pointer"
        >
          <ChevronRight
            className={cn(
              'h-3 w-3 shrink-0 text-zinc-400 transition-transform duration-150',
              expanded && 'rotate-90'
            )}
          />
          <ToolIcon className={cn('h-3.5 w-3.5 shrink-0', statusToneClass)} />
          <span className="shrink-0 font-mono text-xs font-semibold text-[var(--tool-title)]">
            {toolName}
          </span>
          {argsPreview && (
            <span
              title={argsPreview}
              className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400"
            >
              {argsPreview}
            </span>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {msg.auto_approved && (
              <span
                title={t('本会话处于完全权限模式，已自动放行', 'Auto-approved under Full Access mode')}
                className="inline-flex shrink-0 items-center rounded bg-[var(--bg-muted)] px-1.5 py-0.5 font-sans text-[10px] font-medium text-[var(--text-muted)]"
              >
                {t('自动放行', 'Auto-approved')}
              </span>
            )}
            {thinkingText && (
              <span
                title={t(
                  `含思考过程（${thinkingText.length.toLocaleString()} 字），点击展开查看`,
                  `Includes thinking (${thinkingText.length.toLocaleString()} chars), click to expand`
                )}
                className="inline-flex items-center gap-1 rounded bg-[var(--bg-muted)] px-1.5 py-0.5 font-sans text-[10px] font-medium text-[var(--text-secondary)]"
              >
                <Brain className="h-2.5 w-2.5 shrink-0 opacity-80" />
                <span>
                  {isEn
                    ? `Thought ${formatCompactTokens(thinkingText.length)}`
                    : `含思考 ${formatCompactTokens(thinkingText.length)}字`}
                </span>
              </span>
            )}
            {hasScreenshotHint && (
              <span title={t('含现场页面截图', 'Includes page screenshot')} className="text-zinc-400 dark:text-zinc-500">
                <Camera className="h-3 w-3" />
              </span>
            )}
            {typeof msg.duration_ms === 'number' && (
              <span className="font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
                {msg.duration_ms >= 1000 ? `${(msg.duration_ms / 1000).toFixed(2)}s` : `${Math.round(msg.duration_ms)}ms`}
              </span>
            )}
            <span className={cn('inline-flex items-center gap-1 font-mono text-[11px] font-medium', statusToneClass)}>
              {isRunning && <Loader2 className="h-2.5 w-2.5 animate-spin" />}
              <span>{statusLabel}</span>
            </span>
          </div>
        </button>
        {checkpointId && onRestoreCheckpoint && (
          <button
            type="button"
            disabled={Boolean(restoringCheckpointId)}
            onClick={() => onRestoreCheckpoint(checkpointId, argsPreview || toolName)}
            title={t(
              `将脚本代码一键回滚到此步写入前状态（检查点 ${checkpointId}，保留对话历史）`,
              `Roll back script code to before this edit (checkpoint ${checkpointId}; keeps chat history)`
            )}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-amber-400/70 hover:bg-amber-50/80 hover:text-amber-800 focus:outline-none disabled:opacity-45 dark:hover:border-amber-600/60 dark:hover:bg-amber-950/40 dark:hover:text-amber-200 cursor-pointer"
          >
            {isRestoringThis ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <RotateCcw className="h-3 w-3" />
            )}
            <span>{t('回滚', 'Rollback')}</span>
          </button>
        )}
      </div>

      <Collapsible open={expanded} unmountWhenClosed>
        <div className="ml-6 mt-1 mb-1.5 min-w-0 space-y-1.5">
          {thinkingText && <ThinkingBlock text={thinkingText} />}
          <div className={cn('min-w-0 rounded-lg p-2.5', outputPanelClass)}>
          {(displayOutput || argsPretty) && (
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
              <div className="inline-flex items-center gap-0.5 rounded-md bg-zinc-200/60 p-0.5 dark:bg-zinc-800/80">
                {displayOutput && (
                  <button
                    type="button"
                    onClick={() => setTabOverride('output')}
                    className={cn(
                      'rounded px-2 py-0.5 text-[10.5px] font-medium transition-colors cursor-pointer',
                      activeTab === 'output'
                        ? 'bg-white text-zinc-900 shadow-2xs dark:bg-zinc-700 dark:text-zinc-50'
                        : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                    )}
                  >
                    {msg.error ? t('错误', 'Error') : t('输出', 'Output')}
                  </button>
                )}
                {argsPretty && (
                  <button
                    type="button"
                    onClick={() => setTabOverride('args')}
                    className={cn(
                      'rounded px-2 py-0.5 text-[10.5px] font-medium transition-colors cursor-pointer',
                      activeTab === 'args'
                        ? 'bg-white text-zinc-900 shadow-2xs dark:bg-zinc-700 dark:text-zinc-50'
                        : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                    )}
                  >
                    {t('参数', 'Args')}
                  </button>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setWrapOutput((w) => !w)}
                  title={
                    wrapOutput
                      ? t('切换为不换行（横向滚动）', 'Disable wrap (horizontal scroll)')
                      : t('切换为自动换行', 'Enable line wrap')
                  }
                  className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[10.5px] font-medium text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                >
                  <WrapText className="h-3 w-3 shrink-0" />
                  <span>{wrapOutput ? t('不换行', 'No Wrap') : t('换行', 'Wrap')}</span>
                </button>
                {isLongContent && (
                  <button
                    type="button"
                    onClick={() => setFullOutputHeight((v) => !v)}
                    title={fullOutputHeight ? t('收起为默认高度', 'Reset height') : t('展开更高输出视窗', 'Expand taller viewport')}
                    className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[10.5px] font-medium text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                  >
                    {fullOutputHeight ? (
                      <Minimize2 className="h-3 w-3 shrink-0" />
                    ) : (
                      <Maximize2 className="h-3 w-3 shrink-0" />
                    )}
                    <span>{fullOutputHeight ? t('收起', 'Compact') : t('全高', 'Tall')}</span>
                  </button>
                )}
                {activeContent && (
                  <CopyButton
                    text={activeContent}
                    variant="ghost"
                    className="h-6 px-1.5 text-[10.5px]"
                  />
                )}
              </div>
            </div>
          )}

          {screenshotUrl && (
            <div className="mb-2">
              <button
                type="button"
                onClick={() => onPreviewScreenshot?.(screenshotUrl, t(`${toolName} · 现场截图`, `${toolName} · Screenshot`))}
                title={t('点击放大查看现场截图', 'Click to enlarge screenshot')}
                className="group relative inline-flex overflow-hidden rounded-md bg-zinc-200/60 focus:outline-none dark:bg-zinc-950/60 cursor-pointer"
              >
                <SessionImage
                  src={screenshotUrl}
                  alt={`${toolName} screenshot`}
                  loading="lazy"
                  className="max-h-40 w-auto max-w-full object-contain transition-opacity group-hover:opacity-90"
                />
                <span className="absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded bg-zinc-950/75 px-1.5 py-0.5 text-[10px] font-medium text-white">
                  <Maximize2 className="h-2.5 w-2.5" />
                  <span>{t('查看大图', 'Zoom')}</span>
                </span>
              </button>
            </div>
          )}

          {activeContent ? (
            <>
              <pre
                className={cn(
                  'stream-scroller m-0 overflow-auto font-mono text-[11.5px] leading-5 transition-[max-height] duration-200',
                  fullOutputHeight ? 'max-h-[540px]' : 'max-h-64',
                  wrapOutput ? 'whitespace-pre-wrap break-words [overflow-wrap:anywhere]' : 'whitespace-pre',
                  activeTab === 'output' && (msg.error || isFailed)
                    ? 'text-rose-700 dark:text-rose-300'
                    : 'text-zinc-700 dark:text-zinc-200'
                )}
              >
                {activeContent.length > LARGE_TOOL_PREVIEW_CHARS && !showFullLarge
                  ? `${activeContent.slice(0, LARGE_TOOL_PREVIEW_CHARS)}\n\n${t(
                      `…（已预览前 ${(LARGE_TOOL_PREVIEW_CHARS / 1000).toFixed(0)}K 字符，共 ${(activeContent.length / 1024).toFixed(1)} KB）`,
                      `… (Previewing first ${(LARGE_TOOL_PREVIEW_CHARS / 1000).toFixed(0)}K chars of ${(activeContent.length / 1024).toFixed(1)} KB)`
                    )}`
                  : activeContent}
              </pre>
              {activeContent.length > LARGE_TOOL_PREVIEW_CHARS && (
                <div className="mt-1.5 flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => setShowFullLarge((v) => !v)}
                    className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {showFullLarge
                      ? t('收起超大内容预览', 'Collapse large output')
                      : t(
                          `显示完整内容 (${(activeContent.length / 1024).toFixed(1)} KB)`,
                          `Show full content (${(activeContent.length / 1024).toFixed(1)} KB)`
                        )}
                  </button>
                </div>
              )}
            </>
          ) : !screenshotUrl ? (
            <div className="text-[11px] text-zinc-400 dark:text-zinc-500">
              {isRunning ? t('正在等待工具返回结果…', 'Waiting for tool output…') : t('无附加参数或输出', 'No arguments or output')}
            </div>
          ) : null}
          </div>
        </div>
      </Collapsible>
    </div>
  );
});

/* ---------- Auto-Merged Consecutive Tool Call Group (Zero Manual Collapse Needed) ---------- */

const ToolExecutionGroup = React.memo(
function ToolExecutionGroup({
  items,
  trailingThinking,
  liveThinking = false,
  autoExpandFailed = true,
  onPreviewScreenshot,
  onRestoreCheckpoint,
  restoringCheckpointId,
}: {
  items: AgentMessage[];
  trailingThinking?: string;
  liveThinking?: boolean;
  autoExpandFailed?: boolean;
  onPreviewScreenshot?: (url: string, title: string) => void;
  onRestoreCheckpoint?: (checkpointId: string, label: string) => void;
  restoringCheckpointId?: string | null;
}) {
  const { t, isEn } = useI18n();
  const trailingThinkingText = (trailingThinking || '').trim();
  const summary = useMemo(() => {
    let runningCount = 0;
    let failedCount = 0;
    let totalDurationMs = 0;
    let hasScreenshot = false;
    let currentRunningName = '';
    let batchInputTokens = 0;
    let batchCacheReadTokens = 0;
    let batchExplicitPctSum = 0;
    let batchExplicitPctCount = 0;
    let thinkingCount = 0;
    let thinkingChars = 0;
    const orderedUniqueNames: string[] = [];
    const seen = new Set<string>();

    for (const msg of items) {
      const tname = msg.tool_name || msg.tool || msg.name || 'tool';
      const st = (msg.status || (msg.ok === false || msg.error ? 'failed' : 'done')).toLowerCase();
      const running = st === 'running' || st === 'pending';
      const failed = st === 'failed' || st === 'error' || st === 'denied' || st === 'blocked';
      if (running) {
        runningCount += 1;
        currentRunningName = tname;
      }
      if (failed) failedCount += 1;
      if (typeof msg.duration_ms === 'number' && Number.isFinite(msg.duration_ms)) {
        totalDurationMs += msg.duration_ms;
      }
      const stepThink = (msg.thinking || '').trim();
      if (stepThink) {
        thinkingCount += 1;
        thinkingChars += stepThink.length;
      }
      if (msg.metrics) {
        const inp = Number(msg.metrics.input_tokens ?? 0);
        const cr = Number(msg.metrics.cache_read_tokens ?? 0);
        if (Number.isFinite(inp) && inp > 0) {
          batchInputTokens += inp;
          batchCacheReadTokens += Math.max(0, Math.min(inp, Number.isFinite(cr) ? cr : 0));
        } else if (
          typeof msg.metrics.cache_hit_pct === 'number' &&
          Number.isFinite(msg.metrics.cache_hit_pct)
        ) {
          batchExplicitPctSum += msg.metrics.cache_hit_pct;
          batchExplicitPctCount += 1;
        }
      }
      if (!hasScreenshot) {
        if (typeof msg.screenshot_url === 'string' && msg.screenshot_url.trim()) {
          hasScreenshot = true;
        } else {
          const rawOut = msg.tool_result ?? msg.output ?? msg.result;
          if (
            typeof rawOut === 'string' &&
            (rawOut.includes('screenshot_url') ||
              (tname === 'view_image' && (rawOut.includes('"url"') || rawOut.includes('"image_url"'))))
          ) {
            hasScreenshot = true;
          }
        }
      }
      if (!seen.has(tname)) {
        seen.add(tname);
        orderedUniqueNames.push(tname);
      }
    }

    if (trailingThinkingText) {
      thinkingCount += 1;
      thinkingChars += trailingThinkingText.length;
    }

    const batchCachePct =
      batchInputTokens > 0
        ? Math.max(0, Math.min(100, Math.round((batchCacheReadTokens / batchInputTokens) * 100)))
        : batchExplicitPctCount > 0
          ? Math.max(0, Math.min(100, Math.round(batchExplicitPctSum / batchExplicitPctCount)))
          : null;

    const previewNames =
      orderedUniqueNames.length <= 3
        ? orderedUniqueNames.join(' · ')
        : isEn
          ? `${orderedUniqueNames.slice(0, 3).join(' · ')} +${orderedUniqueNames.length - 3} more`
          : `${orderedUniqueNames.slice(0, 3).join(' · ')} 等 ${orderedUniqueNames.length} 项`;

    return {
      runningCount,
      failedCount,
      totalDurationMs,
      hasScreenshot,
      currentRunningName,
      previewNames,
      batchInputTokens,
      batchCacheReadTokens,
      batchCachePct,
      thinkingCount,
      thinkingChars,
      hasThinking: thinkingCount > 0,
    };
  }, [items, trailingThinkingText, isEn]);

  const [open, setOpen] = useState(false);

  const anyRunning = summary.runningCount > 0;
  const anyFailed = summary.failedCount > 0;
  const toneClass = anyRunning
    ? 'text-[var(--accent-text)]'
    : anyFailed
      ? 'text-rose-600 dark:text-rose-400'
      : 'text-emerald-600 dark:text-emerald-400';

  const durationText =
    summary.totalDurationMs > 0
      ? summary.totalDurationMs >= 1000
        ? `${(summary.totalDurationMs / 1000).toFixed(2)}s`
        : `${Math.round(summary.totalDurationMs)}ms`
      : '';

  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-[var(--bg-muted)]/60 focus:outline-none cursor-pointer"
      >
        <ChevronRight
          className={cn(
            'h-3 w-3 shrink-0 text-zinc-400 transition-transform duration-150',
            open && 'rotate-90'
          )}
        />
        {anyRunning ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent-text)]" />
        ) : anyFailed ? (
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
        ) : (
          <Layers className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
        )}
        <span className="shrink-0 text-xs font-medium text-zinc-800 dark:text-zinc-200">
          {anyRunning
            ? t(
                `正在执行 ${summary.currentRunningName || '工具'} (${items.length - summary.runningCount + 1}/${items.length})`,
                `Running ${summary.currentRunningName || 'tool'} (${items.length - summary.runningCount + 1}/${items.length})`
              )
            : isEn ? (
                items.length === 1 ? '1 tool' : `${items.length} tools`
              ) : (
                <>
                  <span className="hidden sm:inline">已调用 </span>
                  {items.length}
                  <span className="hidden sm:inline"> 个</span>工具
                </>
              )}
        </span>
        <span
          title={summary.previewNames}
          className="hidden min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-500 sm:inline dark:text-zinc-400"
        >
          {summary.previewNames}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
          {summary.hasThinking && (
            <span
              title={
                isEn
                  ? `Includes reasoning (${summary.thinkingChars.toLocaleString()} chars across ${summary.thinkingCount} step${summary.thinkingCount > 1 ? 's' : ''}) — click to expand`
                  : `内含 ${summary.thinkingCount} 段思考过程（共 ${summary.thinkingChars.toLocaleString()} 字），点击展开查看`
              }
              className="inline-flex items-center gap-1 rounded bg-[var(--bg-muted)] px-1.5 py-0.5 font-sans text-[10px] font-medium text-[var(--text-secondary)]"
            >
              <Brain className="h-2.5 w-2.5 shrink-0 opacity-80" />
              <span>
                {isEn ? (
                  <>
                    <span className="hidden sm:inline">Thought </span>
                    {formatCompactTokens(summary.thinkingChars)}
                  </>
                ) : (
                  <>
                    <span className="hidden sm:inline">含思考 </span>
                    {formatCompactTokens(summary.thinkingChars)}
                    <span className="hidden sm:inline">字</span>
                  </>
                )}
              </span>
            </span>
          )}
          {summary.hasScreenshot && (
            <span title={t('包含现场页面截图', 'Includes page screenshot')} className="text-zinc-400 dark:text-zinc-500">
              <Camera className="h-3 w-3" />
            </span>
          )}
          {summary.batchCachePct !== null && (
            <span
              data-tool-batch-cache={summary.batchCachePct}
              title={
                summary.batchInputTokens > 0
                  ? t(
                      `本批工具推理累计提示缓存命中：${formatCompactTokens(summary.batchCacheReadTokens)} / ${formatCompactTokens(summary.batchInputTokens)} (${summary.batchCachePct}%)`,
                      `Batch prompt cache hit: ${formatCompactTokens(summary.batchCacheReadTokens)} / ${formatCompactTokens(summary.batchInputTokens)} (${summary.batchCachePct}%)`
                    )
                  : t(`本批工具推理缓存命中率 ${summary.batchCachePct}%`, `Batch cache hit rate ${summary.batchCachePct}%`)
              }
              className={cn(
                'inline-flex items-center rounded bg-[var(--bg-muted)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums',
                cacheHitToneClass(summary.batchCachePct)
              )}
            >
              <span className="hidden sm:inline">{t('缓存 ', 'Cache ')}</span>
              <span className="sm:hidden">{t('缓', 'C')}</span>
              {summary.batchCachePct}%
            </span>
          )}
          {durationText && (
            <span className="hidden font-mono text-[10.5px] tabular-nums text-zinc-400 sm:inline dark:text-zinc-500">
              {durationText}
            </span>
          )}
          <span className={cn('font-mono text-[11px] font-medium', toneClass)}>
            {anyRunning
              ? t('运行中…', 'Running…')
              : anyFailed
                ? (
                  <>
                    <span className="hidden sm:inline">{t(`${summary.failedCount} 项异常`, `${summary.failedCount} failed`)}</span>
                    <span className="sm:hidden">{summary.failedCount}{t('错', 'err')}</span>
                  </>
                )
                : '✓'}
          </span>
        </div>
      </button>

      <Collapsible open={open} unmountWhenClosed>
        <div className="ml-3 mt-0.5 space-y-1 border-l border-zinc-200/80 pl-2 dark:border-zinc-800/90">
          {items.map((toolMsg, i) => {
            const stepThinking = (toolMsg.thinking || '').trim();
            return (
              <div key={toolMsg.id || `${toolMsg.tool_name || 'tool'}-${i}`} className="min-w-0 space-y-0.5">
                {stepThinking && <ThinkingBlock text={stepThinking} className="px-1" />}
                <ToolExecutionCard
                  msg={toolMsg}
                  hideThinking
                  autoExpandFailed={autoExpandFailed}
                  onPreviewScreenshot={onPreviewScreenshot}
                  onRestoreCheckpoint={onRestoreCheckpoint}
                  restoringCheckpointId={restoringCheckpointId}
                />
              </div>
            );
          })}
          {trailingThinkingText && (
            <ThinkingBlock text={trailingThinkingText} live={liveThinking} className="px-1 pt-0.5" />
          )}
        </div>
      </Collapsible>
    </div>
  );
},
(prev, next) =>
  prev.onPreviewScreenshot === next.onPreviewScreenshot &&
  prev.onRestoreCheckpoint === next.onRestoreCheckpoint &&
  prev.restoringCheckpointId === next.restoringCheckpointId &&
  prev.trailingThinking === next.trailingThinking &&
  prev.liveThinking === next.liveThinking &&
  prev.autoExpandFailed === next.autoExpandFailed &&
  prev.items.length === next.items.length &&
  prev.items.every((item, i) => item === next.items[i])
);

/* ---------- Real Context Compaction Checkpoint Divider (pi-cli Style) ---------- */

const CompactionDividerCard = React.memo(function CompactionDividerCard({ msg }: { msg: AgentMessage }) {
  const { t, isEn } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const tokensBefore = Number(msg.tokens_before ?? 0);
  const tokensAfter = Number(msg.tokens_after ?? 0);
  const dropped = Number(msg.dropped_messages ?? 0);
  const kept = Number(msg.kept_messages ?? 0);
  const savedPct =
    tokensBefore > 0 && tokensAfter >= 0
      ? Math.max(0, Math.round((1 - tokensAfter / tokensBefore) * 100))
      : null;
  const touchedSites = Array.isArray(msg.touched_sites) ? msg.touched_sites.filter(Boolean) : [];
  const touchedFiles = Array.isArray(msg.touched_files) ? msg.touched_files.filter(Boolean) : [];

  return (
    <div className="my-2 min-w-0" data-compaction-divider="true">
      <div className="flex items-center gap-2.5">
        <span className="h-px flex-1 bg-[var(--border-hairline)]" />
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <Minimize2 className="h-3 w-3 shrink-0 text-[var(--accent-text)]" />
          <span className="shrink-0 font-semibold text-[var(--accent-text)]">
            {msg.auto ? t('已自动压缩上下文', 'Auto-compacted context') : t('已真压缩上下文', 'Context compacted')}
          </span>
          {tokensBefore > 0 && (
            <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[var(--text-primary)]">
              {formatCompactTokens(tokensBefore)} → {formatCompactTokens(tokensAfter)}
              {savedPct !== null && (
                <span className="ml-1 text-emerald-600 dark:text-emerald-400">(-{savedPct}%)</span>
              )}
            </span>
          )}
          {dropped > 0 && (
            <span className="hidden shrink-0 font-mono text-[10px] text-[var(--text-muted)] sm:inline">
              {isEn
                ? `· archived ${dropped}${kept > 0 ? ` / kept ${kept}` : ''}`
                : `· 归档 ${dropped} 条${kept > 0 ? ` / 留近 ${kept} 条` : ''}`}
            </span>
          )}
          <ChevronRight
            className={cn(
              'h-3 w-3 shrink-0 text-[var(--text-muted)] transition-transform duration-150',
              expanded && 'rotate-90'
            )}
          />
        </button>
        <span className="h-px flex-1 bg-[var(--border-hairline)]" />
      </div>

      <Collapsible open={expanded} unmountWhenClosed>
        <div className="mt-2 overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2 text-[10.5px]">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[var(--text-secondary)]">
              <span className="font-semibold text-[var(--accent-text)]">
                {t('结构化上下文检查点', 'Structured Context Checkpoint')}
              </span>
              {msg.model && (
                <span className="rounded bg-[var(--bg-muted)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                  {shortenModelName(msg.model)}
                </span>
              )}
              {(msg.ts || msg.created_at) && (
                <span className="font-mono tabular-nums text-[var(--text-muted)]">
                  {formatCompactTime(msg.ts || msg.created_at)}
                </span>
              )}
              {msg.custom_instructions && (
                <span className="truncate rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[var(--accent-text)]">
                  {t('聚焦：', 'Focus: ')}
                  {msg.custom_instructions}
                </span>
              )}
            </div>
            {msg.content?.trim() && (
              <CopyButton text={msg.content} variant="ghost" className="h-5 px-1.5 text-[10.5px]" />
            )}
          </div>
          {(touchedSites.length > 0 || touchedFiles.length > 0) && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[10.5px]">
              {touchedSites.slice(0, 6).map((site) => (
                <span
                  key={`site-${site}`}
                  className="rounded bg-[var(--bg-muted)] px-1.5 py-0.5 font-mono text-[var(--text-primary)]"
                >
                  {t('站点:', 'Site:')}
                  {site}
                </span>
              ))}
              {touchedFiles.slice(0, 4).map((f) => (
                <span
                  key={`file-${f}`}
                  className="max-w-[200px] truncate rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[var(--text-secondary)]"
                  title={f}
                >
                  {f}
                </span>
              ))}
            </div>
          )}
          <MarkdownRenderer text={msg.content || ''} className="text-[12.5px] leading-[1.6]" />
        </div>
      </Collapsible>
    </div>
  );
});

/* ---------- Inline LLM Runtime Notice Capsule (Zero-Noise on Happy Path) ---------- */

const LlmNoticeInlineRow = React.memo(function LlmNoticeInlineRow({ msg }: { msg: AgentMessage }) {
  const [expanded, setExpanded] = useState(false);
  const level = msg.level === 'error' || msg.level === 'info' ? msg.level : 'warn';
  const kind = msg.kind || 'notice';
  const titleText = (msg.title || msg.content || '').trim();
  const detailText = (msg.detail || '').trim();
  const hasDetail = Boolean(detailText && detailText !== titleText);
  const timeText = msg.ts || msg.created_at ? formatCompactTime(msg.ts || msg.created_at) : '';

  if (!titleText) return null;

  const toneStyle =
    level === 'error'
      ? 'border-rose-200/85 bg-rose-50/75 text-rose-700 dark:border-rose-900/65 dark:bg-rose-950/30 dark:text-rose-300'
      : level === 'info'
        ? 'border-emerald-200/80 bg-emerald-50/60 text-emerald-700 dark:border-emerald-900/55 dark:bg-emerald-950/25 dark:text-emerald-300'
        : 'border-amber-200/85 bg-amber-50/75 text-amber-800 dark:border-amber-900/65 dark:bg-amber-950/30 dark:text-amber-300';

  const IconComp =
    level === 'error'
      ? ShieldAlert
      : level === 'info'
        ? CheckCircle2
        : kind === 'network_retry' || kind === 'empty_retry' || kind === 'failover' || kind === 'key_rotate'
          ? RefreshCw
          : AlertTriangle;

  return (
    <div className="my-1 min-w-0" data-llm-notice={kind} data-llm-level={level}>
      <div
        className={cn(
          'rounded-lg border px-2.5 py-1.5 text-[11.5px] leading-snug transition-colors',
          toneStyle
        )}
      >
        <div
          role={hasDetail ? 'button' : undefined}
          tabIndex={hasDetail ? 0 : undefined}
          aria-expanded={hasDetail ? expanded : undefined}
          onClick={hasDetail ? () => setExpanded((v) => !v) : undefined}
          onKeyDown={
            hasDetail
              ? (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setExpanded((v) => !v);
                  }
                }
              : undefined
          }
          className={cn(
            'flex min-w-0 items-center gap-2 focus:outline-none',
            hasDetail && 'cursor-pointer select-none'
          )}
        >
          <IconComp className="h-3.5 w-3.5 shrink-0 opacity-90" />
          <span title={titleText} className="min-w-0 flex-1 truncate font-medium">
            {titleText}
          </span>
          {hasDetail && (
            <ChevronRight
              className={cn(
                'h-3 w-3 shrink-0 opacity-65 transition-transform duration-150',
                expanded && 'rotate-90'
              )}
            />
          )}
          {timeText && (
            <span className="shrink-0 font-mono text-[10px] tabular-nums opacity-65">
              {timeText}
            </span>
          )}
        </div>
        {hasDetail && (
          <Collapsible open={expanded} unmountWhenClosed>
            <div className="mt-1.5 border-t border-current/15 pt-1.5 font-mono text-[10.5px] leading-relaxed break-all opacity-85">
              {detailText}
            </div>
          </Collapsible>
        )}
      </div>
    </div>
  );
});

/* ---------- Slash Command Catalog (Session + Mother-Unique Workflows) ---------- */

interface SlashCommandDef {
  name: string;
  argHintZh?: string;
  argHintEn?: string;
  titleZh: string;
  titleEn: string;
  descriptionZh: string;
  descriptionEn: string;
  group: 'common' | 'mother';
  mode: 'immediate' | 'arg';
  requiresArg?: boolean;
  icon: React.ComponentType<{ className?: string }>;
}

const SLASH_COMMANDS: SlashCommandDef[] = [
  // 常用会话命令
  {
    name: 'goal',
    argHintZh: '<目标或 URL>',
    argHintEn: '<goal or URL>',
    titleZh: '目标直通',
    titleEn: 'Goal mode',
    descriptionZh: '跟踪目标进度，区分目标达成、受阻和未达成',
    descriptionEn: 'Track progress and distinguish achieved, blocked, and unmet goals',
    group: 'common',
    mode: 'arg',
    icon: Target,
  },
  {
    name: 'btw',
    argHintZh: '<问题>',
    argHintEn: '<question>',
    titleZh: '旁路提问',
    titleEn: 'Side question',
    descriptionZh: '独立上下文快速追问，不打断主 Agent 执行且不污染主历史',
    descriptionEn: 'Ask a side question in an isolated context without interrupting or polluting the main thread',
    group: 'common',
    mode: 'arg',
    icon: HelpCircle,
  },
  {
    name: 'compact',
    argHintZh: '[可选聚焦]',
    argHintEn: '[focus]',
    titleZh: '真压缩上下文',
    titleEn: 'Compact context',
    descriptionZh: '归档旧历史并原地裁剪 LLM 上下文窗口，支持附带聚焦词（如 /compact 保留报错）',
    descriptionEn: 'Archive older turns and shrink the LLM context window with an optional focus hint (e.g. /compact keep errors)',
    group: 'common',
    mode: 'immediate',
    icon: Minimize2,
  },
  {
    name: 'new',
    titleZh: '新建对话',
    titleEn: 'New chat',
    descriptionZh: '立即创建全新空白会话，清空上下文重新开始',
    descriptionEn: 'Start a fresh blank session with a clean context',
    group: 'common',
    mode: 'immediate',
    icon: Plus,
  },
  {
    name: 'export',
    titleZh: '导出记录',
    titleEn: 'Export transcript',
    descriptionZh: '将当前完整对话、工具执行轨迹与旁路问答导出为 Markdown',
    descriptionEn: 'Export full conversation, tool traces, and side questions as Markdown',
    group: 'common',
    mode: 'immediate',
    icon: Download,
  },
  {
    name: 'stop',
    titleZh: '停止执行',
    titleEn: 'Stop run',
    descriptionZh: '安全中断当前正在运行的 Agent 工具循环',
    descriptionEn: 'Safely interrupt the currently running Agent tool loop',
    group: 'common',
    mode: 'immediate',
    icon: Square,
  },
  // 母港专属工作流命令
  {
    name: 'doctor',
    titleZh: '水电战备体检',
    titleEn: 'Infra health check',
    descriptionZh: '调用 check_infra 检查 MailHub 邮箱池、Easy-Proxies 节点与出口 IP 评级',
    descriptionEn: 'Run check_infra to inspect MailHub, Easy-Proxies nodes, and exit IP quality',
    group: 'mother',
    mode: 'immediate',
    icon: Activity,
  },
  {
    name: 'probe',
    argHintZh: '<URL>',
    argHintEn: '<URL>',
    titleZh: '深度探测目标站',
    titleEn: 'Deep probe site',
    descriptionZh: '先查历史战例再探测目标注册页架构（Clerk/Supabase）、人机盾与表单接口',
    descriptionEn: 'Check past case studies, then probe auth stack (Clerk/Supabase), anti-bot shield, and signup endpoints',
    group: 'mother',
    mode: 'arg',
    requiresArg: true,
    icon: Globe,
  },
  {
    name: 'capture',
    argHintZh: '<URL>',
    argHintEn: '<URL>',
    titleZh: '隐身 Chrome 抓包',
    titleEn: 'Stealth Chrome capture',
    descriptionZh: '启动防检测 Chrome 抓取真实 XHR/Fetch 接口、识别 DOM 蜜罐并截现场图',
    descriptionEn: 'Launch stealth Chrome to capture XHR/Fetch requests, detect DOM honeypots, and take screenshots',
    group: 'mother',
    mode: 'arg',
    requiresArg: true,
    icon: Camera,
  },
  {
    name: 'fix',
    argHintZh: '<站点名>',
    argHintEn: '<site>',
    titleZh: '黑匣子自动排障',
    titleEn: 'Auto-debug blackbox',
    descriptionZh: '读取子工程 failed.txt、黑匣子 error.json、截图与源码直击报错根因',
    descriptionEn: 'Inspect failed.txt, blackbox error.json, screenshots, and source code to diagnose root cause',
    group: 'mother',
    mode: 'arg',
    requiresArg: true,
    icon: Wrench,
  },
  {
    name: 'run',
    argHintZh: '<站点名>',
    argHintEn: '<site>',
    titleZh: '单并发实测 1 号',
    titleEn: 'Single-thread test run',
    descriptionZh: '严格单并发试跑指定子工程 1 号并核对是否真实新增有效凭据',
    descriptionEn: 'Run 1 account strictly single-threaded and verify whether a valid credential is saved',
    group: 'mother',
    mode: 'arg',
    requiresArg: true,
    icon: Play,
  },
  {
    name: 'verify',
    argHintZh: '<站点名>',
    argHintEn: '<site>',
    titleZh: '产物凭据验活',
    titleEn: 'Verify credentials',
    descriptionZh: '审计子工程台账，统计有效 Key、空占位假成功与死号分布',
    descriptionEn: 'Audit subproject ledger for valid keys, empty placeholders, and dead accounts',
    group: 'mother',
    mode: 'arg',
    requiresArg: true,
    icon: ShieldCheck,
  },
  {
    name: 'cases',
    argHintZh: '[关键词]',
    argHintEn: '[keyword]',
    titleZh: '查历史破局战例',
    titleEn: 'Search case studies',
    descriptionZh: '检索 CASE_STUDIES.md 中的 Clerk、Turnstile、OAuth 等历史站点打法',
    descriptionEn: 'Search CASE_STUDIES.md for prior Clerk, Turnstile, OAuth, and site playbooks',
    group: 'mother',
    mode: 'arg',
    icon: BookOpen,
  },
  {
    name: 'fleet',
    titleZh: '盘点派生子工程',
    titleEn: 'Inventory fleet projects',
    descriptionZh: '列出全部 *-register 子工程成号统计、受保护状态与空白待修站点',
    descriptionEn: 'List all *-register subprojects with yields, protected status, and sites needing fixes',
    group: 'mother',
    mode: 'immediate',
    icon: Layers,
  },
  {
    name: 'har',
    argHintZh: '[文件名]',
    argHintEn: '[filename]',
    titleZh: 'HAR 提炼协议骨架',
    titleEn: 'Extract protocol from HAR',
    descriptionZh: '解析已上传的 .har 抓包，剥离静态噪声并提炼纯协议注册 API 链',
    descriptionEn: 'Parse uploaded .har captures, strip static noise, and extract the pure-protocol API chain',
    group: 'mother',
    mode: 'arg',
    icon: FileCode2,
  },
];

function expandMotherSlashCommand(
  cmdName: string,
  rawArg: string,
  isEn = false
): { prompt?: string; error?: string } {
  const arg = rawArg.trim();
  switch (cmdName) {
    case 'doctor':
      return {
        prompt: isEn
          ? 'Please call check_infra now to run a full infrastructure readiness check (MailHub mailbox pool, Easy-Proxies nodes, local captcha engine, Magpie gateway, and exit IP cleanliness) and report a concise checklist.'
          : '请立即调用 check_infra 对母港水电基础设施（MailHub 邮箱池、Easy-Proxies 代理节点、本地打码引擎、Magpie 网关与当前出口 IP 纯净度）执行一次完整战备体检，并用简洁清单汇报健康结论。',
      };
    case 'fleet':
      return {
        prompt: isEn
          ? 'Please call list_adapters now to inventory all derived *-register subprojects in the workspace, grouped into Protected High-Yield / Active Yielding / Zero-Output Pending Debug.'
          : '请立即调用 list_adapters 盘点当前工作区全部派生 *-register 子工程，按「受保护高产工程 / 常规已成号工程 / 零产出待排查工程」分组给出精简汇总。',
      };
    case 'probe':
      if (!arg) {
        return {
          error: isEn
            ? 'Please provide a target signup URL, e.g. /probe https://example.com/signup'
            : '请补充目标注册页 URL，例如：/probe https://example.com/signup',
        };
      }
      return {
        prompt: isEn
          ? `First call search_cases for similar past case studies, then run probe_site and inspect_form on ${arg} (and capture_network if dynamic SPA or anti-bot challenge is present). Summarize the auth stack, challenge type, real signup/OTP endpoints, and recommended implementation plan.`
          : `请先调用 search_cases 查相似历史战例，再对目标注册页 ${arg} 执行 probe_site 与 inspect_form（如遇动态 SPA 或人机盾则补跑 capture_network 隐身抓包），总结认证框架、人机盾类型、真实注册/发码 API 与推荐落地路线。`,
      };
    case 'capture':
      if (!arg) {
        return {
          error: isEn
            ? 'Please provide a URL to capture, e.g. /capture https://example.com/signup'
            : '请补充需要抓包的 URL，例如：/capture https://example.com/signup',
        };
      }
      return {
        prompt: isEn
          ? `Call capture_network on ${arg} using stealth real Chrome to capture dynamic XHR/Fetch traffic and DOM honeypots (keep screenshots), extracting real signup, verification, key creation endpoints, and captcha sitekeys.`
          : `请调用 capture_network 对 ${arg} 执行隐身真实 Chrome 动态抓包与 DOM 蜜罐分析（保留现场截图），提炼真实 XHR/Fetch 注册、发码、提 Key 接口与验证码 sitekey。`,
      };
    case 'fix':
      if (!arg) {
        return {
          error: isEn
            ? 'Please provide a subproject site name, e.g. /fix coarena'
            : '请补充子工程站点名，例如：/fix coarena',
        };
      }
      return {
        prompt: isEn
          ? `Call read_last_error and read_adapter to inspect the latest failure blackbox, error logs, screenshots, and source code of subproject "${arg}", pinpoint the root cause, and propose a targeted fix (never modify protected running projects).`
          : `请调用 read_last_error 与 read_adapter 检查子工程「${arg}」的最新失败黑匣子、报错日志、截图与源码，定位真实根因并给出精准修复方案（严禁触碰受保护运行中工程）。`,
      };
    case 'run':
      if (!arg) {
        return {
          error: isEn
            ? 'Please provide a site name to test, e.g. /run coarena'
            : '请补充要实测的站点名，例如：/run coarena',
        };
      }
      return {
        prompt: isEn
          ? `Call run_adapter strictly single-threaded on subproject "${arg}" for 1 account (count=1), and verify the exit code, log tail, and whether a valid new credential was saved.`
          : `请严格按单并发纪律调用 run_adapter 对子工程「${arg}」实测 1 号（count=1），并核查退出码、日志尾部以及是否真正新增可用凭据。`,
      };
    case 'verify':
      if (!arg) {
        return {
          error: isEn
            ? 'Please provide a site name to verify, e.g. /verify coarena'
            : '请补充要验活审计的站点名，例如：/verify coarena',
        };
      }
      return {
        prompt: isEn
          ? `Call verify_artifacts to audit the credential ledger of subproject "${arg}" and report valid keys, dead accounts, placeholder false successes, and cleanup suggestions.`
          : `请调用 verify_artifacts 对子工程「${arg}」的产物台账执行批量格式与有效性审计，汇报有效数、死号数、占位假成功与清洗建议。`,
      };
    case 'cases':
      return {
        prompt: isEn
          ? `Call search_cases to search historical case studies (keyword: ${arg || 'all overview'}) and summarize reusable architectures, common pitfalls, and reference subprojects.`
          : `请调用 search_cases 检索历史破局战例（关键词：${arg || '全部概览'}），提炼可直接复用的架构方案、常见坑点与参考子工程。`,
      };
    case 'har':
      return {
        prompt: isEn
          ? `Call analyze_har to parse ${arg ? `"${arg}"` : 'the uploaded .har capture in this session'}, strip static asset noise, and extract the core signup/OTP/key API chain and skeleton recommendations.`
          : `请调用 analyze_har 解析${arg ? `「${arg}」` : '当前会话已上传的 .har 抓包文件'}，自动剥离静态资源噪声并提炼核心注册/发码/提 Key 协议链与骨架建议。`,
      };
    default:
      return {};
  }
}

/* ---------- Inline Approval Card ---------- */

function ApprovalInlineCard({
  approval,
  busyId,
  onDecision,
  canDecide,
}: {
  approval: {
    id: string;
    toolName: string;
    ruleName: string;
    reason?: string;
    note?: string;
    args?: unknown;
    status: string;
    ts?: string;
  };
  busyId: string | null;
  onDecision: (approvalId: string, decision: ApprovalDecisionAction) => void;
  canDecide: boolean;
}) {
  const { t } = useI18n();
  const view = approvalView(approval.status, approval.id, t, canDecide);
  const busy = busyId === approval.id;
  const argsPretty = useMemo(() => formatJsonPretty(approval.args), [approval.args]);

  if (!view.actionable) {
    const noteText = approval.note?.trim();
    return (
      <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 px-3.5 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-900/50">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldAlert className="h-3.5 w-3.5 text-zinc-400" />
            <span className="font-mono font-semibold text-zinc-800 dark:text-zinc-200">{approval.toolName}</span>
            {approval.ruleName && <Badge tone="neutral">{approval.ruleName}</Badge>}
          </div>
          <Badge tone={view.tone}>
            <span>{view.label}</span>
          </Badge>
        </div>
        {noteText && (
          <div className="mt-1.5 flex items-start gap-1.5 border-t border-zinc-200/70 pt-1.5 text-[11.5px] leading-4.5 text-zinc-600 dark:border-zinc-800/80 dark:text-zinc-300">
            <CornerDownRight className="mt-0.5 h-3 w-3 shrink-0 text-rose-500/80 dark:text-rose-400/80" />
            <span className="min-w-0 break-words [overflow-wrap:anywhere] whitespace-pre-wrap">
              {t('改向意见：', 'Redirect note: ')}
              {noteText}
            </span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50/90 p-4 shadow-xs dark:border-amber-800/80 dark:bg-amber-950/35">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-300/80 bg-amber-100 text-amber-700 dark:border-amber-800 dark:bg-amber-900/60 dark:text-amber-300">
            <ShieldAlert className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-amber-950 dark:text-amber-100">
                {t('高危操作等待人工审批', 'Approval required')}
              </span>
              <Badge tone="amber" className="font-mono">
                {approval.toolName}
              </Badge>
              {approval.ruleName && (
                <span className="inline-block max-w-full rounded-md border border-zinc-200/80 bg-zinc-100 px-2 py-0.5 text-[11px] font-medium leading-snug text-zinc-700 whitespace-normal break-words dark:border-zinc-700/80 dark:bg-zinc-800/80 dark:text-zinc-300">
                  {t('命中规则：', 'Rule: ')}
                  {approval.ruleName}
                </span>
              )}
            </div>
            {approval.reason && (
              <p className="mt-1 text-xs text-amber-900/80 dark:text-amber-200/80">{approval.reason}</p>
            )}
          </div>
        </div>

        <div className="grid w-full shrink-0 grid-cols-1 gap-1.5 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
          <Button
            variant="danger"
            size="sm"
            disabled={Boolean(busyId)}
            onClick={() => onDecision(approval.id, 'reject')}
            className="min-h-[40px] w-full justify-center sm:min-h-0 sm:w-auto"
          >
            <X className="h-3.5 w-3.5" />
            <span>{t('拒绝', 'Reject')}</span>
          </Button>
          <Button
            variant="success"
            size="sm"
            disabled={Boolean(busyId)}
            onClick={() => onDecision(approval.id, 'approve')}
            className="min-h-[40px] w-full justify-center sm:min-h-0 sm:w-auto"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
            <span>{t('仅批准本次', 'Approve once')}</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={Boolean(busyId)}
            onClick={() => onDecision(approval.id, 'approve_all')}
            title={t(
              '批准本次并将本会话切换为完全权限，后续免逐条确认',
              'Approve and enable Full Access for this session'
            )}
            className="min-h-[40px] w-full justify-center border-amber-400/80 bg-amber-500/15 text-amber-900 hover:bg-amber-500/25 sm:min-h-0 sm:w-auto dark:border-amber-600/75 dark:bg-amber-500/20 dark:text-amber-100 dark:hover:bg-amber-500/30"
          >
            <Unlock className="h-3.5 w-3.5" />
            <span>{t('完全批准', 'Approve all')}</span>
          </Button>
        </div>
      </div>

      {argsPretty && (
        <div className="mt-3">
          <div className="mb-1 text-[10.5px] font-semibold tracking-wider text-amber-800/80 uppercase dark:text-amber-300/80">
            {t('待执行参数预览', 'Arguments preview')}
          </div>
          <pre className="max-h-48 overflow-auto rounded-lg border border-amber-200/90 bg-white/90 p-2.5 font-mono text-[11.5px] leading-5 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-zinc-900 dark:border-amber-900/70 dark:bg-zinc-950/80 dark:text-zinc-100">
            {argsPretty}
          </pre>
        </div>
      )}
    </div>
  );
}

/* ---------- Collapsible Live Tool Tail Terminal Box ---------- */

const ToolLiveTailBox = React.memo(function ToolLiveTailBox({
  tail,
  collapsed,
  onToggleCollapse,
}: {
  tail: AgentToolTailState;
  collapsed: boolean;
  onToggleCollapse: () => void;
}) {
  const { t, isEn } = useI18n();
  const preRef = useRef<HTMLPreElement>(null);
  const stickBottomRef = useRef(true);
  const visibleLines = useMemo(() => tail.lines.slice(-40), [tail.lines]);
  const text = useMemo(() => visibleLines.join('\n'), [visibleLines]);

  useEffect(() => {
    if (collapsed || !stickBottomRef.current) return;
    const el = preRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [text, collapsed]);

  if (!tail.lines.length) return null;

  return (
    <div
      data-tool-live-tail="true"
      className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-mantle)]/70 px-3 py-1.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-1.5">
          <Terminal className="h-3 w-3 shrink-0 text-[var(--accent-text)]" />
          <span className="truncate font-mono font-medium text-[var(--text-primary)]">{tail.tool_name}</span>
          {typeof tail.elapsed_s === 'number' && Number.isFinite(tail.elapsed_s) && tail.elapsed_s >= 1 && (
            <span className="shrink-0 font-mono text-[10px] tabular-nums text-[var(--text-secondary)]">
              {Math.round(tail.elapsed_s)}s
            </span>
          )}
          <span className="shrink-0 font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
            {isEn ? `${tail.lines.length} lines` : `${tail.lines.length} 行`}
          </span>
        </div>
        <button
          type="button"
          onClick={onToggleCollapse}
          className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <ChevronRight className={cn('h-3 w-3 transition-transform duration-150', !collapsed && 'rotate-90')} />
          <span>{collapsed ? t('展开实时日志', 'Expand live log') : t('收起实时日志', 'Collapse live log')}</span>
        </button>
      </div>
      {!collapsed && (
        <pre
          ref={preRef}
          onScroll={() => {
            const el = preRef.current;
            if (!el) return;
            stickBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
          className="stream-scroller m-0 max-h-[160px] overflow-auto bg-[var(--bg-mantle)]/35 px-3 py-2 font-mono text-[11px] leading-4.5 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[var(--text-secondary)] dark:bg-[var(--bg-canvas)]/65 dark:text-zinc-300"
        >
          {text}
        </pre>
      )}
    </div>
  );
});

/* ---------- Inline <think>/<thinking> Extractor (Code-Fence & Backtick Safe, Streaming-Aware) ---------- */

const THINK_TAG_PATTERN =
  '(?:think|thinking|thought|reasoning|reflection|seed:think|antthinking|antml:thinking)';
const THINK_QUICK_TEST_RE = new RegExp(`</?${THINK_TAG_PATTERN}(?=[\\s/>])`, 'i');
const THINK_OPEN_TAG_RE = new RegExp(`^<(${THINK_TAG_PATTERN})(?=[\\s/>])[^>]*>`, 'i');
const THINK_CLOSE_TAG_RE = new RegExp(`^</(${THINK_TAG_PATTERN})\\s*>`, 'i');
const THINK_STRIP_OPEN_GLOBAL_RE = new RegExp(`<${THINK_TAG_PATTERN}(?=[\\s/>])[^>]*>`, 'gi');

function escapeRegExpLiteral(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Find the end index (exclusive) of a CommonMark-style inline backtick code span
 * starting at `start` with opening run length `runLen`, bounded by paragraph break (`\n\n`).
 * Returns -1 if unclosed so stray backticks never swallow real tags.
 */
function findInlineCodeSpanEnd(text: string, start: number, runLen: number): number {
  const n = text.length;
  let k = start + runLen;
  while (k < n) {
    if (
      text[k] === '\n' &&
      ((k + 1 < n && text[k + 1] === '\n') ||
        (k + 2 < n && text[k + 1] === '\r' && text[k + 2] === '\n'))
    ) {
      return -1;
    }
    if (text[k] === '`') {
      let endRun = k;
      while (endRun < n && text[endRun] === '`') endRun += 1;
      if (endRun - k === runLen) {
        return endRun;
      }
      k = endRun;
      continue;
    }
    k += 1;
  }
  return -1;
}

/**
 * Starting right after an opening code fence line, find the end index (exclusive)
 * of the matching closing fence line, or -1 if the fence is never closed.
 */
function findFenceEnd(text: string, start: number, fenceChar: string, fenceLen: number): number {
  const n = text.length;
  let pos = start;
  while (pos < n) {
    const lineEnd = text.indexOf('\n', pos);
    const nextPos = lineEnd === -1 ? n : lineEnd + 1;
    let ws = pos;
    while (ws < nextPos && (text[ws] === ' ' || text[ws] === '\t')) ws += 1;
    if (ws < nextPos && text[ws] === fenceChar) {
      let endRun = ws;
      while (endRun < nextPos && text[endRun] === fenceChar) endRun += 1;
      if (endRun - ws >= fenceLen && text.slice(endRun, nextPos).trim() === '') {
        return nextPos;
      }
    }
    pos = nextPos;
  }
  return -1;
}

/**
 * Find the matching closing tag `</tagName>` starting from `start`, skipping closed fenced
 * Markdown code blocks (``` / ~~~) and inline backtick code spans (`</think>`).
 */
function findThinkCloseOutsideCode(
  text: string,
  start: number,
  tagName: string
): { index: number; length: number } | null {
  const n = text.length;
  const closeRe = new RegExp(`^</${escapeRegExpLiteral(tagName)}\\s*>`, 'i');
  let j = start;
  let atLineStart = start === 0 || text[start - 1] === '\n';

  while (j < n) {
    if (atLineStart) {
      let ws = j;
      while (ws < n && (text[ws] === ' ' || text[ws] === '\t')) ws += 1;
      const ch = text[ws];
      if (ch === '`' || ch === '~') {
        let endRun = ws;
        while (endRun < n && text[endRun] === ch) endRun += 1;
        const runLen = endRun - ws;
        if (runLen >= 3) {
          let lineEnd = text.indexOf('\n', endRun);
          if (lineEnd === -1) lineEnd = n;
          else lineEnd += 1;
          const infoRest = text.slice(endRun, lineEnd);
          if (ch === '~' || !infoRest.includes('`')) {
            const closedAt = findFenceEnd(text, lineEnd, ch, runLen);
            if (closedAt !== -1) {
              j = closedAt;
              atLineStart = true;
              continue;
            }
          }
        }
      }
    }

    if (text[j] === '`') {
      let endRun = j;
      while (endRun < n && text[endRun] === '`') endRun += 1;
      const runLen = endRun - j;
      const spanEnd = findInlineCodeSpanEnd(text, j, runLen);
      if (spanEnd > 0) {
        atLineStart = text[spanEnd - 1] === '\n';
        j = spanEnd;
        continue;
      }
      atLineStart = false;
      j = endRun;
      continue;
    }

    if (text[j] === '<') {
      const m = closeRe.exec(text.slice(j));
      if (m) {
        return { index: j, length: m[0].length };
      }
    }

    atLineStart = text[j] === '\n';
    j += 1;
  }

  return null;
}

function extractInlineThinking(
  rawText: string,
  existingThinking = '',
  _streaming = false
): { content: string; thinking: string } {
  const text = rawText || '';
  const baseThink = (existingThinking || '').trim();
  if (!text || !THINK_QUICK_TEST_RE.test(text)) {
    return { content: text, thinking: baseThink };
  }
  const extracted: string[] = [];
  let out = '';
  let i = 0;
  const n = text.length;
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let atLineStart = true;
  let hadTagMutation = false;
  let sawAnyThinkTag = false;

  while (i < n) {
    if (atLineStart) {
      let ws = i;
      while (ws < n && (text[ws] === ' ' || text[ws] === '\t')) ws += 1;
      const ch = text[ws];
      if (ch === '`' || ch === '~') {
        let endRun = ws;
        while (endRun < n && text[endRun] === ch) endRun += 1;
        const runLen = endRun - ws;
        if (runLen >= 3) {
          let lineEnd = text.indexOf('\n', endRun);
          if (lineEnd === -1) lineEnd = n;
          else lineEnd += 1;
          const infoRest = text.slice(endRun, lineEnd);
          if (!inFence && (ch === '~' || !infoRest.includes('`'))) {
            inFence = true;
            fenceChar = ch;
            fenceLen = runLen;
            out += text.slice(i, lineEnd);
            i = lineEnd;
            atLineStart = true;
            continue;
          } else if (inFence && ch === fenceChar && runLen >= fenceLen && infoRest.trim() === '') {
            inFence = false;
            fenceChar = '';
            fenceLen = 0;
            out += text.slice(i, lineEnd);
            i = lineEnd;
            atLineStart = true;
            continue;
          }
        }
      }
    }

    if (!inFence && text[i] === '`') {
      let endRun = i;
      while (endRun < n && text[endRun] === '`') endRun += 1;
      const runLen = endRun - i;
      const spanEnd = findInlineCodeSpanEnd(text, i, runLen);
      if (spanEnd > 0) {
        out += text.slice(i, spanEnd);
        atLineStart = text[spanEnd - 1] === '\n';
        i = spanEnd;
        continue;
      }
      out += text.slice(i, endRun);
      atLineStart = false;
      i = endRun;
      continue;
    }

    if (!inFence && text[i] === '<') {
      const rest = text.slice(i);
      const openMatch = THINK_OPEN_TAG_RE.exec(rest);
      if (openMatch) {
        hadTagMutation = true;
        sawAnyThinkTag = true;
        if (openMatch[0].endsWith('/>')) {
          i += openMatch[0].length;
          atLineStart = i === 0 || text[i - 1] === '\n';
          continue;
        }
        const tagName = openMatch[1];
        const bodyStart = i + openMatch[0].length;
        const closeHit = findThinkCloseOutsideCode(text, bodyStart, tagName);
        if (closeHit) {
          const inner = text.slice(bodyStart, closeHit.index).trim();
          if (inner) extracted.push(inner);
          i = closeHit.index + closeHit.length;
          atLineStart = i === 0 || text[i - 1] === '\n';
          continue;
        }
        // 即使 streaming === false（如 max_tokens 截断、手动停止、历史重载），未闭合开标签后内容也全部归入 thinking
        const inner = text.slice(bodyStart).trim();
        if (inner) extracted.push(inner);
        i = n;
        break;
      }
      // 兼容 DeepSeek/R1 类模型省略开头 <think> 或输出多处孤立闭合标签 </think>（含前文为空场景）
      const orphanClose = THINK_CLOSE_TAG_RE.exec(rest);
      if (orphanClose) {
        hadTagMutation = true;
        const hasTrailingAfterClose = Boolean(rest.slice(orphanClose[0].length).trim());
        if (!sawAnyThinkTag && (!baseThink || hasTrailingAfterClose)) {
          const prefixThink = out.replace(THINK_STRIP_OPEN_GLOBAL_RE, '').trim();
          if (prefixThink) extracted.push(prefixThink);
          out = '';
        }
        sawAnyThinkTag = true;
        i += orphanClose[0].length;
        atLineStart = i === 0 || text[i - 1] === '\n';
        continue;
      }
    }

    const ch = text[i];
    out += ch;
    atLineStart = ch === '\n';
    i += 1;
  }

  if (!hadTagMutation) {
    return { content: text, thinking: baseThink };
  }
  const mergedThink = mergeThinkingFragments(baseThink, ...extracted);
  const cleanedContent = out.replace(/\n{3,}/g, '\n\n').trim();
  return { content: cleanedContent, thinking: mergedThink };
}

/* ---------- Collapsible Thinking Section (ARTEX-Style, Overflow-Safe) ---------- */

const LIVE_THINKING_RENDER_TAIL_CHARS = 16_000;

const ThinkingBlock = React.memo(function ThinkingBlock({
  text,
  live = false,
  className,
}: {
  text: string;
  live?: boolean;
  className?: string;
}) {
  const { t, isEn } = useI18n();
  // 默认折叠（含流式思考）：折叠态不挂载 <pre> DOM，避免高速流式长思考每帧整段重排导致页面卡顿；随时可点击展开查看
  const [open, setOpen] = useState(false);
  const preRef = useRef<HTMLPreElement>(null);
  const stickBottomRef = useRef(true);
  const scrollRafRef = useRef<number | null>(null);
  // 折叠态仅截取固定短窗生成单行摘要（实时流看末尾进展，历史看开头摘要），O(1) 零卡顿
  const preview = useMemo(() => {
    if (open) return '';
    if (live) {
      const tail = text.slice(-240).replace(/\s+/g, ' ').trim();
      return tail.length > 100 ? `…${tail.slice(-100)}` : tail;
    }
    return text.slice(0, 320).replace(/\s+/g, ' ').trim().slice(0, 120);
  }, [open, live, text]);

  const renderedBody = useMemo(() => {
    if (!open) return '';
    if (live && text.length > LIVE_THINKING_RENDER_TAIL_CHARS) {
      const limitK = (LIVE_THINKING_RENDER_TAIL_CHARS / 1000).toFixed(0);
      const notice = isEn
        ? `…(Long live stream; showing latest ${limitK}K chars to stay smooth. Full text appears when done.)`
        : `…（流式思考较长，实时仅渲染最新 ${limitK}K 字以防卡顿，结束后可看全文）`;
      return `${notice}\n\n${text.slice(-LIVE_THINKING_RENDER_TAIL_CHARS)}`;
    }
    return text;
  }, [open, live, text, isEn]);

  useEffect(() => {
    if (!live || !open || !stickBottomRef.current) return;
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = preRef.current;
      if (el && stickBottomRef.current) {
        el.scrollTop = el.scrollHeight;
      }
    });
  }, [renderedBody.length, live, open]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, []);

  return (
    <div className={cn('min-w-0 max-w-full', className)}>
      <div className="flex w-full min-w-0 items-center gap-1">
        <button
          type="button"
          aria-expanded={open}
          title={open ? t('点击收起思考过程', 'Collapse thinking') : t('点击展开查看完整思考过程', 'Expand full thinking')}
          onClick={() => setOpen((o) => !o)}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-[11.5px] text-zinc-500 transition-colors hover:bg-zinc-200/50 focus:outline-none dark:text-zinc-400 dark:hover:bg-zinc-800/50 cursor-pointer"
        >
          <ChevronRight
            className={cn(
              'h-3 w-3 shrink-0 text-zinc-400 transition-transform duration-150',
              open && 'rotate-90'
            )}
          />
          {live && <Loader2 className="h-3 w-3 shrink-0 animate-spin text-blue-500" />}
          <span
            className={cn(
              'shrink-0 font-medium',
              live ? 'text-blue-600 dark:text-blue-400' : 'text-zinc-500 dark:text-zinc-400'
            )}
          >
            {live ? t('思考中…', 'Thinking...') : t('思考过程', 'Thinking')}
          </span>
          {!open && preview && (
            <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text-muted)]">
              {preview}
            </span>
          )}
          <span className="ml-auto shrink-0 text-[10.5px] tabular-nums text-[var(--text-muted)]">
            {text.length.toLocaleString()} {t('字', 'chars')}
          </span>
        </button>
        {!live && (
          <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
            <CopyButton
              text={text}
              variant="ghost"
              className="h-5 px-1 text-zinc-400 opacity-60 transition-opacity hover:opacity-100 hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200"
            />
          </div>
        )}
      </div>
      <Collapsible open={open} unmountWhenClosed>
        <pre
          ref={preRef}
          onScroll={() => {
            if (!open) return;
            const el = preRef.current;
            if (!el) return;
            stickBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 28;
          }}
          className="stream-scroller m-0 ml-4 mr-1 mb-0.5 mt-1.5 max-h-60 min-w-0 overflow-x-hidden overflow-y-auto rounded-lg border border-[var(--border-hairline)]/70 bg-[var(--bg-mantle)]/55 px-2.5 py-2 font-sans text-[11.5px] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[var(--text-secondary)] dark:bg-[var(--bg-surface)]/65 dark:text-zinc-300"
        >
          {renderedBody}
        </pre>
      </Collapsible>
    </div>
  );
});

/* ---------- Full-Catalog Two-Pane Command Model Picker (Raycast / Cherry-Studio Style) ---------- */

function splitModelId(full: string): { channel: string; shortName: string } {
  const slash = full.indexOf('/');
  if (slash > 0 && slash < full.length - 1) {
    return { channel: full.slice(0, slash), shortName: full.slice(slash + 1) };
  }
  return { channel: '', shortName: full };
}

const AgentModelPicker = React.memo(function AgentModelPicker({
  profile,
  selectedModel,
  isSessionOverride = false,
  switching,
  refreshing,
  onSelectModel,
  onResetToProfileDefault,
  onRefreshModels,
  profileOptions,
  selectedProfileId,
  onSelectProfile,
}: {
  profile: LlmProfile;
  selectedModel?: string;
  isSessionOverride?: boolean;
  switching: boolean;
  refreshing: boolean;
  onSelectModel: (model: string) => void;
  onResetToProfileDefault?: () => void;
  onRefreshModels: () => Promise<void>;
  profileOptions?: Array<{ value: string; label: string; hint?: string }>;
  selectedProfileId?: string;
  onSelectProfile?: (nextProfileId: string) => void;
}) {
  const { t, isEn } = useI18n();
  const effectiveModel = (selectedModel || profile.model || '').trim();
  const [open, setOpen] = useState(false);
  const { mounted, closing } = usePresence(open, 130);
  const [query, setQuery] = useState('');
  const [prefix, setPrefix] = useState('all');
  const [activeIdx, setActiveIdx] = useState(0);
  const [pos, setPos] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    maxHeight?: number;
    ready: boolean;
    openedTop: boolean;
  }>({
    left: 0,
    ready: false,
    openedTop: true,
  });

  const wrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const allModelsRef = useRef<string[]>([]);
  const effectiveModelRef = useRef(effectiveModel);

  const pinnedSet = useMemo(() => new Set(profile.pinned_models || []), [profile.pinned_models]);

  const allModels = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    const pushOne = (raw?: string) => {
      const m = (raw || '').trim();
      if (m && !seen.has(m)) {
        seen.add(m);
        out.push(m);
      }
    };
    pushOne(effectiveModel);
    pushOne(profile.model);
    for (const m of profile.pinned_models || []) pushOne(m);
    for (const m of profile.catalog_models || []) pushOne(m);
    return out;
  }, [effectiveModel, profile.model, profile.pinned_models, profile.catalog_models]);
  allModelsRef.current = allModels;
  effectiveModelRef.current = effectiveModel;

  const prefixGroups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of allModels) {
      const slash = m.indexOf('/');
      if (slash > 0) {
        const p = m.slice(0, slash);
        counts.set(p, (counts.get(p) || 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => {
      if (a[0] === 'auto') return -1;
      if (b[0] === 'auto') return 1;
      return b[1] - a[1] || a[0].localeCompare(b[0]);
    });
  }, [allModels]);

  const hasSidebar = prefixGroups.length >= 2;
  const isSearching = query.trim().length > 0;
  const effectivePrefix = useMemo(
    () => resolveEffectiveModelPrefix(prefix, prefixGroups, pinnedSet.size, allModels.length),
    [prefix, prefixGroups, pinnedSet.size, allModels.length]
  );

  // 输入搜索词时自动全局检索，避免切过分组后搜不到其他渠道模型
  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allModels.filter((m) => {
      if (!q) {
        if (effectivePrefix === '__pinned__' && !pinnedSet.has(m)) return false;
        if (effectivePrefix !== 'all' && effectivePrefix !== '__pinned__' && !m.startsWith(`${effectivePrefix}/`)) return false;
      } else if (!m.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [allModels, effectivePrefix, pinnedSet, query]);

  useEffect(() => {
    setPrefix('all');
  }, [profile.id]);

  useEffect(() => {
    if (prefix !== effectivePrefix) {
      setPrefix(effectivePrefix);
    }
  }, [prefix, effectivePrefix]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, effectivePrefix, open]);

  useOverlayEscape(open, () => setOpen(false));

  // 仅在弹窗打开瞬间初始化状态；桌面精准指针才自动聚焦搜索框，避免手机触屏弹出软键盘触发 resize 立即闪关
  useEffect(() => {
    if (!open) return;
    setQuery('');
    const currentIdx = allModelsRef.current.indexOf(effectiveModelRef.current);
    setActiveIdx(currentIdx >= 0 ? currentIdx : 0);
    const canAutoFocus =
      typeof window !== 'undefined' &&
      window.innerWidth >= 640 &&
      Boolean(window.matchMedia?.('(hover: hover) and (pointer: fine)').matches);
    const timer = canAutoFocus ? window.setTimeout(() => searchRef.current?.focus(), 20) : null;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  // 视口尺寸或手机软键盘变动时仅重新定位与限高，绝不误关弹窗
  useLayoutEffect(() => {
    if (!mounted) return;
    const updatePos = () => {
      const trigger = wrapRef.current;
      const panel = panelRef.current;
      if (!trigger || !panel) return;
      const tr = trigger.getBoundingClientRect();
      const vw = window.visualViewport?.width ?? window.innerWidth;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const panelW = Math.min(panel.offsetWidth || (hasSidebar ? 496 : 340), vw - 16);
      const panelH = panel.offsetHeight || 390;
      const gap = 8;
      const margin = 8;
      const spaceAbove = Math.max(0, tr.top - margin - gap);
      const spaceBelow = Math.max(0, vh - tr.bottom - margin - gap);
      const openedTop = spaceAbove >= Math.min(panelH, 240) || spaceAbove >= spaceBelow;
      const maxHeight = Math.max(200, Math.min(460, Math.floor(openedTop ? spaceAbove : spaceBelow)));
      let left = tr.left;
      if (left + panelW > vw - margin) {
        left = vw - panelW - margin;
      }
      left = Math.max(margin, left);
      if (openedTop) {
        const bottom = Math.max(margin, vh - tr.top + gap);
        setPos({ bottom, left, maxHeight, ready: true, openedTop: true });
      } else {
        const top = Math.max(margin, Math.min(tr.bottom + gap, vh - Math.min(panelH, maxHeight) - margin));
        setPos({ top, left, maxHeight, ready: true, openedTop: false });
      }
    };
    updatePos();
    const vv = window.visualViewport;
    window.addEventListener('resize', updatePos);
    vv?.addEventListener('resize', updatePos);
    vv?.addEventListener('scroll', updatePos);
    return () => {
      window.removeEventListener('resize', updatePos);
      vv?.removeEventListener('resize', updatePos);
      vv?.removeEventListener('scroll', updatePos);
    };
  }, [mounted, open, hasSidebar, filteredModels.length, prefixGroups.length]);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!filteredModels.length) return;
      const next = (activeIdx + 1) % filteredModels.length;
      setActiveIdx(next);
      itemRefs.current[next]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!filteredModels.length) return;
      const next = (activeIdx - 1 + filteredModels.length) % filteredModels.length;
      setActiveIdx(next);
      itemRefs.current[next]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      const target = filteredModels[activeIdx];
      if (target) {
        setOpen(false);
        if (target !== effectiveModel) onSelectModel(target);
      }
    }
  };

  const showChannelTag = isSearching || effectivePrefix === 'all' || effectivePrefix === '__pinned__';
  const shortTriggerModel = effectiveModel ? splitModelId(effectiveModel).shortName : '';

  return (
    <div ref={wrapRef} className="relative flex min-w-0 max-w-[162px] shrink items-center sm:max-w-[208px]">
      <button
        type="button"
        disabled={switching}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={
          isSessionOverride
            ? isEn
              ? `Session override model: ${effectiveModel} (${profile.name}; click to change)`
              : `当前会话独立指定模型：${effectiveModel}（渠道：${profile.name}；点击切换）`
            : isEn
              ? `${effectiveModel} (${profile.name} · ${allModels.length} models; click to switch)`
              : `${effectiveModel}（渠道：${profile.name} · 共 ${allModels.length} 个模型，点击切换）`
        }
        onClick={() => setOpen((v) => !v)}
        className="flex h-6 w-full min-w-0 max-w-full items-center justify-between gap-1 rounded-md border border-transparent bg-transparent px-1.5 font-sans text-[11px] font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 disabled:opacity-50 dark:text-zinc-300 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100 cursor-pointer"
      >
        {isSessionOverride ? (
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-solid)]"
            title={t('当前会话独立模型', 'Session-specific model')}
          />
        ) : (
          <Cpu className="h-3 w-3 shrink-0 text-[var(--text-muted)] sm:hidden" />
        )}
        <span className="hidden min-w-0 flex-1 truncate text-left sm:inline">{effectiveModel || t('选择模型', 'Select model')}</span>
        <span className="min-w-0 flex-1 truncate text-left sm:hidden">{shortTriggerModel || t('选择模型', 'Model')}</span>
        {switching ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin text-zinc-400" />
        ) : (
          <ChevronDown
            className={cn('h-3 w-3 shrink-0 text-zinc-400 transition-transform duration-150', open && 'rotate-180')}
          />
        )}
      </button>

      {mounted &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            role="region"
            aria-label={t('选择模型', 'Select model')}
            style={{
              position: 'fixed',
              top: pos.openedTop ? undefined : pos.top,
              bottom: pos.openedTop ? pos.bottom : undefined,
              left: pos.left,
              maxHeight: pos.maxHeight,
              visibility: pos.ready ? 'visible' : 'hidden',
            }}
            className={cn(
              closing ? 'anim-pop-out pointer-events-none' : pos.openedTop ? 'anim-pop-up' : 'anim-pop',
              hasSidebar ? 'w-[calc(100vw-16px)] sm:w-[496px]' : 'w-[calc(100vw-16px)] sm:w-[340px]',
              'fixed z-[75] flex max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xl'
            )}
          >
            {/* 手机端合并式渠道切换行（把原底栏左侧渠道下拉收进弹窗顶部，省出底栏全部空间） */}
            {profileOptions && profileOptions.length > 1 && onSelectProfile && (
              <div className="flex shrink-0 items-center gap-1.5 border-b border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-2.5 py-1.5 sm:hidden">
                <span className="shrink-0 text-[10.5px] font-medium text-[var(--text-muted)]">
                  {t('渠道', 'Channel')}
                </span>
                <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto no-scrollbar">
                  {profileOptions.map((opt) => {
                    const isCur = (selectedProfileId || FOLLOW_GLOBAL_VALUE) === opt.value;
                    const compactLabel =
                      opt.value === FOLLOW_GLOBAL_VALUE
                        ? t('★ 全局默认', '★ Global')
                        : opt.label;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => onSelectProfile(opt.value)}
                        title={opt.label}
                        className={cn(
                          'inline-flex h-6 shrink-0 items-center rounded-md border px-2 text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer',
                          isCur
                            ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]'
                        )}
                      >
                        {compactLabel}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 顶部无框命令面板式搜索栏（Raycast / Linear 风格，无嵌套双边框） */}
            <div className="flex h-10 shrink-0 items-center gap-2 border-b border-[var(--border-hairline)] px-3">
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder={
                  isEn
                    ? `Search ${allModels.length} models...`
                    : `搜索 ${allModels.length} 个模型…`
                }
                className="min-w-0 flex-1 bg-transparent text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none sm:text-xs"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    searchRef.current?.focus();
                  }}
                  aria-label={t('清空搜索', 'Clear search')}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
              <span className="h-3.5 w-px shrink-0 bg-[var(--border-hairline)]" />
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void onRefreshModels()}
                title={t('从上游 /v1/models 实时同步全量最新模型', 'Sync full model catalog from upstream /v1/models')}
                className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] disabled:opacity-45 cursor-pointer"
              >
                <RefreshCw className={cn('h-3 w-3', refreshing && 'animate-spin')} />
                <span>{t('同步', 'Sync')}</span>
              </button>
            </div>

            {/* 手机端横向模型分组胶囊（取代 144px 左侧栏，让 331px 窄屏完整展示模型全名） */}
            {hasSidebar && (
              <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--border-hairline)] bg-[var(--bg-mantle)]/70 px-2 py-1.5 no-scrollbar sm:hidden">
                <button
                  type="button"
                  onClick={() => {
                    setPrefix('all');
                    if (query) setQuery('');
                  }}
                  className={cn(
                    'inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] whitespace-nowrap transition-colors cursor-pointer',
                    !isSearching && effectivePrefix === 'all'
                      ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]'
                  )}
                >
                  <span>{t('全部', 'All')}</span>
                  <span className="font-mono text-[10px] opacity-65">{allModels.length}</span>
                </button>
                {pinnedSet.size > 0 && pinnedSet.size < allModels.length && (
                  <button
                    type="button"
                    onClick={() => {
                      setPrefix('__pinned__');
                      if (query) setQuery('');
                    }}
                    className={cn(
                      'inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] whitespace-nowrap transition-colors cursor-pointer',
                      !isSearching && effectivePrefix === '__pinned__'
                        ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]'
                    )}
                  >
                    <Star className="h-2.5 w-2.5 shrink-0 opacity-75" />
                    <span>{t('置顶', 'Pinned')}</span>
                  </button>
                )}
                {prefixGroups.map(([pfx, cnt]) => {
                  const active = !isSearching && effectivePrefix === pfx;
                  return (
                    <button
                      key={pfx}
                      type="button"
                      onClick={() => {
                        setPrefix(pfx);
                        if (query) setQuery('');
                      }}
                      className={cn(
                        'inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-2 font-mono text-[10.5px] whitespace-nowrap transition-colors cursor-pointer',
                        active
                          ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]'
                      )}
                    >
                      <span>{pfx}</span>
                      <span className="text-[9.5px] opacity-60">{cnt}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* 主体：桌面端左侧渠道垂直分栏 + 右侧纯净模型列表（手机端自适应限高，避免软键盘顶裁） */}
            <div className="flex h-[280px] min-h-[120px] flex-1 overflow-hidden sm:h-[320px] sm:flex-none">
              {hasSidebar && (
                <div className="stream-scroller hidden w-[144px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-[var(--border-hairline)] bg-[var(--bg-mantle)] p-1.5 sm:flex">
                  <button
                    type="button"
                    onClick={() => {
                      setPrefix('all');
                      if (query) setQuery('');
                    }}
                    className={cn(
                      'flex h-7 w-full shrink-0 items-center justify-between gap-1.5 rounded-md px-2 text-left text-[11.5px] transition-colors cursor-pointer',
                      !isSearching && effectivePrefix === 'all'
                        ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]'
                    )}
                  >
                    <span className="truncate">{t('全部模型', 'All models')}</span>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums opacity-65">{allModels.length}</span>
                  </button>

                  {pinnedSet.size > 0 && pinnedSet.size < allModels.length && (
                    <button
                      type="button"
                      onClick={() => {
                        setPrefix('__pinned__');
                        if (query) setQuery('');
                      }}
                      className={cn(
                        'flex h-7 w-full shrink-0 items-center justify-between gap-1.5 rounded-md px-2 text-left text-[11.5px] transition-colors cursor-pointer',
                        !isSearching && effectivePrefix === '__pinned__'
                          ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]'
                      )}
                    >
                      <span className="inline-flex min-w-0 items-center gap-1 truncate">
                        <Star className="h-3 w-3 shrink-0 opacity-75" />
                        <span className="truncate">{t('置顶常用', 'Pinned')}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[10px] tabular-nums opacity-65">{pinnedSet.size}</span>
                    </button>
                  )}

                  <div className="my-1 border-t border-[var(--border-hairline)]" />
                  <div className="px-2 pb-0.5 text-[10px] font-medium tracking-wide text-[var(--text-muted)]">
                    {t('渠道分组', 'Providers')}
                  </div>

                  {prefixGroups.map(([pfx, cnt]) => {
                    const active = !isSearching && effectivePrefix === pfx;
                    return (
                      <button
                        key={pfx}
                        type="button"
                        onClick={() => {
                          setPrefix(pfx);
                          if (query) setQuery('');
                        }}
                        title={`${pfx} (${cnt})`}
                        className={cn(
                          'flex h-7 w-full shrink-0 items-center justify-between gap-1.5 rounded-md px-2 text-left font-mono text-[11px] transition-colors cursor-pointer',
                          active
                            ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]'
                        )}
                      >
                        <span className="min-w-0 truncate">{pfx}</span>
                        <span className="shrink-0 text-[10px] tabular-nums opacity-60">{cnt}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* 右侧模型列表（去重前缀噪声，高亮当前选中与键盘焦点） */}
              <div className="stream-scroller min-w-0 flex-1 overflow-y-auto p-1.5">
                {filteredModels.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center text-xs text-[var(--text-muted)]">
                    <span>{t('无匹配模型', 'No matching models')}</span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {t('可清空搜索词或点击右上角「同步」拉取最新目录', 'Clear the search or click Sync to refresh the catalog')}
                    </span>
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    {filteredModels.map((m, idx) => {
                      const selected = m === effectiveModel;
                      const highlighted = idx === activeIdx;
                      const isPinned = pinnedSet.has(m);
                      const { channel, shortName } = splitModelId(m);
                      return (
                        <button
                          key={m}
                          ref={(el) => {
                            itemRefs.current[idx] = el;
                          }}
                          type="button"
                          onMouseEnter={() => setActiveIdx(idx)}
                          onClick={() => {
                            setOpen(false);
                            if (!selected) onSelectModel(m);
                          }}
                          title={m}
                          className={cn(
                            'flex h-8 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left transition-colors cursor-pointer',
                            selected
                              ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                              : highlighted
                                ? 'bg-[var(--bg-muted)] text-[var(--text-primary)]'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]/60 hover:text-[var(--text-primary)]'
                          )}
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-1.5">
                            <span
                              className={cn(
                                'truncate font-mono text-[12px]',
                                selected ? 'font-semibold' : 'font-normal'
                              )}
                            >
                              {hasSidebar ? shortName : m}
                            </span>
                            {isPinned && !selected && prefix !== '__pinned__' && (
                              <Star className="h-2.5 w-2.5 shrink-0 text-amber-500/60 dark:text-amber-400/50" />
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {(() => {
                              const mCtx = resolveModelContextK(m, profile.model_context_windows);
                              return mCtx ? (
                                <span
                                  className={cn(
                                    'rounded px-1 py-0.5 font-mono text-[9.5px] leading-none tabular-nums',
                                    mCtx >= 1000
                                      ? 'bg-violet-500/12 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300'
                                      : 'bg-[var(--bg-muted)] text-[var(--text-muted)]'
                                  )}
                                >
                                  {formatContextWindowLabel(mCtx)}
                                </span>
                              ) : null;
                            })()}
                            {showChannelTag && channel && (
                              <span
                                className={cn(
                                  'max-w-[92px] truncate font-mono text-[10px]',
                                  selected
                                    ? 'text-[var(--accent-text)]/80'
                                    : 'text-[var(--text-muted)]'
                                )}
                              >
                                {channel}
                              </span>
                            )}
                            {selected && (
                              <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* 底部轻量状态条（支持恢复跟随渠道默认） */}
            <div className="flex h-7 shrink-0 items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-3 text-[10.5px] text-[var(--text-muted)]">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-mono">{profile.name}</span>
                {isSessionOverride && onResetToProfileDefault && (
                    <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onResetToProfileDefault();
                    }}
                    className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-text)] hover:bg-[var(--accent-soft)] cursor-pointer"
                  >
                    {t('恢复渠道默认', 'Use default')}
                  </button>
                )}
              </div>
              <span className="flex shrink-0 items-center gap-2 font-mono tabular-nums">
                <span className="hidden sm:inline">
                  {isSearching ? t('全局搜索', 'Global search') : t('仅对当前会话生效', 'Session only')}
                </span>
                <span>
                  {filteredModels.length} / {allModels.length}
                </span>
              </span>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
});

/* ---------- Upward-Anchored Context Budget Popover (Hover + Click, Explicit Compact Action) ---------- */

const ContextWindowPopover = React.memo(function ContextWindowPopover({
  contextTokens,
  contextWindowK,
  usagePct,
  labelClass,
  inputTokens,
  outputTokens,
  cacheReadTokens,
  cacheHitPct,
  stepsCount,
  messagesCount,
  compacting,
  isBusy,
  canCompact,
  onCompact,
}: {
  contextTokens: number;
  contextWindowK: number;
  usagePct: number;
  labelClass: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheHitPct: number | null;
  stepsCount: number;
  messagesCount: number;
  compacting: boolean;
  isBusy: boolean;
  canCompact: boolean;
  onCompact: () => void;
}) {
  const { t, isEn } = useI18n();
  const [hoverOpen, setHoverOpen] = useState(false);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const open = hoverOpen || pinnedOpen;
  const { mounted, closing } = usePresence(open, 130);
  const [pos, setPos] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    ready: boolean;
    openedTop: boolean;
  }>({
    left: 0,
    ready: false,
    openedTop: true,
  });

  const wrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);

  const clearHoverCloseTimer = useCallback(() => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  const handleMouseEnter = useCallback(() => {
    if (typeof window !== 'undefined' && !window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) {
      return;
    }
    clearHoverCloseTimer();
    setHoverOpen(true);
  }, [clearHoverCloseTimer]);

  const handleMouseLeave = useCallback(() => {
    if (typeof window !== 'undefined' && !window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) {
      return;
    }
    clearHoverCloseTimer();
    hoverCloseTimerRef.current = window.setTimeout(() => {
      setHoverOpen(false);
      hoverCloseTimerRef.current = null;
    }, 170);
  }, [clearHoverCloseTimer]);

  useEffect(() => {
    return () => clearHoverCloseTimer();
  }, [clearHoverCloseTimer]);

  useOverlayEscape(open, () => {
    setPinnedOpen(false);
    setHoverOpen(false);
  });

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setPinnedOpen(false);
      setHoverOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!mounted) return;
    const updatePos = () => {
      const trigger = wrapRef.current;
      const panel = panelRef.current;
      if (!trigger || !panel) return;
      const tr = trigger.getBoundingClientRect();
      const vw = window.visualViewport?.width ?? window.innerWidth;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const panelW = panel.offsetWidth || 284;
      const panelH = panel.offsetHeight || 210;
      const gap = 8;
      const margin = 8;
      const spaceAbove = tr.top - margin;
      const spaceBelow = vh - tr.bottom - margin;
      const openedTop = spaceAbove >= Math.min(panelH, 180) || spaceAbove >= spaceBelow;
      let left = tr.right - panelW;
      if (left < margin) left = margin;
      if (left + panelW > vw - margin) {
        left = Math.max(margin, vw - panelW - margin);
      }
      if (openedTop) {
        const bottom = Math.max(margin, vh - tr.top + gap);
        setPos({ bottom, left, ready: true, openedTop: true });
      } else {
        const top = Math.max(margin, Math.min(tr.bottom + gap, vh - panelH - margin));
        setPos({ top, left, ready: true, openedTop: false });
      }
    };
    updatePos();
    const vv = window.visualViewport;
    window.addEventListener('resize', updatePos);
    vv?.addEventListener('resize', updatePos);
    return () => {
      window.removeEventListener('resize', updatePos);
      vv?.removeEventListener('resize', updatePos);
    };
  }, [mounted, open]);

  const barFillClass =
    usagePct > 90
      ? 'bg-rose-500'
      : usagePct > 75
        ? 'bg-amber-500'
        : 'bg-[var(--accent-solid)]';

  const maxWindowTokens = contextWindowK * 1000;

  return (
    <div
      ref={wrapRef}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className="relative inline-flex items-center"
    >
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          clearHoverCloseTimer();
          if (pinnedOpen) {
            setPinnedOpen(false);
            setHoverOpen(false);
          } else {
            setPinnedOpen(true);
          }
        }}
        className={cn(
          'inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer',
          open && 'bg-[var(--bg-muted)] text-[var(--text-primary)]',
          labelClass
        )}
      >
        {compacting && <Loader2 className="h-2.5 w-2.5 animate-spin text-[var(--accent-text)]" />}
        <span className="hidden sm:inline">
          {compacting
            ? t('压缩中…', 'Compacting...')
            : isEn
              ? `Context ${usagePct}%`
              : `上下文 ${usagePct}%`}
        </span>
        <span className="inline-flex items-center gap-1 font-mono text-[10.5px] tabular-nums sm:hidden">
          {compacting ? (
            t('压缩中…', 'Compacting...')
          ) : cacheHitPct !== null ? (
            <>
              <span className={cn('font-medium', cacheHitToneClass(cacheHitPct))}>
                {isEn ? `C${cacheHitPct}%` : `缓${cacheHitPct}%`}
              </span>
              <span className="opacity-40">·</span>
              <span>{usagePct}%</span>
            </>
          ) : stepsCount > 0 ? (
            <>
              <span>{isEn ? `${stepsCount}s` : `${stepsCount}步`}</span>
              <span className="opacity-40">·</span>
              <span>{usagePct}%</span>
            </>
          ) : (
            <span>{isEn ? `Ctx ${usagePct}%` : `窗${usagePct}%`}</span>
          )}
        </span>
      </button>

      {mounted &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            role="region"
            aria-label={t('当前上下文详情', 'Context details')}
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            style={{
              position: 'fixed',
              top: pos.openedTop ? undefined : pos.top,
              bottom: pos.openedTop ? pos.bottom : undefined,
              left: pos.left,
              visibility: pos.ready ? 'visible' : 'hidden',
            }}
            className={cn(
              closing ? 'anim-pop-out pointer-events-none' : pos.openedTop ? 'anim-pop-up' : 'anim-pop',
              'fixed z-[75] flex w-[284px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl'
            )}
          >
            <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-mantle)]/65 px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[var(--text-primary)]">{t('当前上下文', 'Context window')}</span>
                <span className="font-mono text-[11px] font-medium tabular-nums text-[var(--text-secondary)]">
                  {formatCompactTokens(contextTokens)} / {formatContextWindowLabel(contextWindowK)} ({usagePct}%)
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-muted)]">
                <div
                  className={cn('h-full rounded-full transition-all duration-300', barFillClass)}
                  style={{
                    width: `${Math.min(100, Math.max(0, usagePct))}%`,
                    minWidth: contextTokens > 0 ? '5px' : '0px',
                  }}
                />
              </div>
            </div>

            <div className="space-y-1.5 px-3.5 py-2.5 text-[11.5px]">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[var(--text-secondary)]">{t('窗口占用', 'Window usage')}</span>
                <span className="font-mono tabular-nums text-[var(--text-primary)]">
                  {contextTokens.toLocaleString()} / {maxWindowTokens.toLocaleString()}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[var(--text-secondary)]">{t('累计输入 / 输出', 'Total in / out')}</span>
                <span className="font-mono tabular-nums text-[var(--text-primary)]">
                  {formatCompactTokens(inputTokens)} / {formatCompactTokens(outputTokens)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[var(--text-secondary)]">{t('Prompt 缓存', 'Prompt cache')}</span>
                <span className="font-mono tabular-nums text-[var(--text-primary)]">
                  {cacheHitPct ?? 0}%
                  {isEn
                    ? ` (read ${formatCompactTokens(cacheReadTokens)})`
                    : `（读 ${formatCompactTokens(cacheReadTokens)}）`}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[var(--text-secondary)]">{t('会话规模', 'Session size')}</span>
                <span className="font-mono tabular-nums text-[var(--text-primary)]">
                  {isEn
                    ? `${stepsCount} steps · ${messagesCount} msgs`
                    : `${stepsCount} 步 · ${messagesCount} 条消息`}
                </span>
              </div>
            </div>

            <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-mantle)]/45 p-2.5">
              <button
                type="button"
                disabled={compacting || isBusy || !canCompact}
                onClick={() => {
                  setPinnedOpen(false);
                  setHoverOpen(false);
                  onCompact();
                }}
                className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-solid)] px-3 text-xs font-medium text-[var(--accent-fg)] shadow-xs transition-colors hover:bg-[var(--accent-solid-hover)] disabled:pointer-events-none disabled:opacity-45 cursor-pointer"
              >
                {compacting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>{t('正在压缩上下文…', 'Compacting context...')}</span>
                  </>
                ) : isBusy ? (
                  <span>{t('执行结束后可压缩', 'Available after run')}</span>
                ) : (
                  <>
                    <Minimize2 className="h-3.5 w-3.5" />
                    <span>{t('压缩上下文', 'Compact context')}</span>
                  </>
                )}
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
});

/* ---------- Upward-Anchored Plan/Todo Popover (ARTEX-Style) ---------- */

const PlanTodoPopover = React.memo(function PlanTodoPopover({ steps }: { steps: AgentPlanStep[] }) {
  const { t, isEn } = useI18n();
  const [open, setOpen] = useState(false);
  const { mounted, closing } = usePresence(open, 130);
  const [pos, setPos] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    ready: boolean;
    openedTop: boolean;
  }>({
    left: 0,
    ready: false,
    openedTop: true,
  });

  const wrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const doneCount = useMemo(
    () =>
      steps.filter((p) => {
        const s = (p.status || '').toLowerCase();
        return s === 'done' || s === 'completed';
      }).length,
    [steps]
  );

  const runningStep = useMemo(
    () =>
      steps.find((p) => {
        const s = (p.status || '').toLowerCase();
        return s === 'running' || s === 'in_progress';
      }) || null,
    [steps]
  );

  const progressPct = steps.length > 0 ? Math.round((doneCount / steps.length) * 100) : 0;

  useOverlayEscape(open, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!mounted) return;
    const updatePos = () => {
      const trigger = wrapRef.current;
      const panel = panelRef.current;
      if (!trigger || !panel) return;
      const tr = trigger.getBoundingClientRect();
      const vw = window.visualViewport?.width ?? window.innerWidth;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const panelW = panel.offsetWidth || 320;
      const panelH = panel.offsetHeight || 220;
      const gap = 8;
      const margin = 8;
      const spaceAbove = tr.top - margin;
      const spaceBelow = vh - tr.bottom - margin;
      const openedTop = spaceAbove >= Math.min(panelH, 180) || spaceAbove >= spaceBelow;
      let left = tr.right - panelW;
      if (left < margin) left = margin;
      if (left + panelW > vw - margin) {
        left = Math.max(margin, vw - panelW - margin);
      }
      if (openedTop) {
        const bottom = Math.max(margin, vh - tr.top + gap);
        setPos({ bottom, left, ready: true, openedTop: true });
      } else {
        const top = Math.max(margin, Math.min(tr.bottom + gap, vh - panelH - margin));
        setPos({ top, left, ready: true, openedTop: false });
      }
    };
    updatePos();
    const vv = window.visualViewport;
    window.addEventListener('resize', updatePos);
    vv?.addEventListener('resize', updatePos);
    return () => {
      window.removeEventListener('resize', updatePos);
      vv?.removeEventListener('resize', updatePos);
    };
  }, [mounted, open, steps.length]);

  if (steps.length === 0) return null;

  return (
    <div ref={wrapRef} className="relative inline-block shrink-0">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title={t('查看 Agent 执行进度清单', 'View Agent execution plan')}
        className={cn(
          'inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 font-sans text-[11px] font-medium transition-colors cursor-pointer',
          open
            ? 'bg-zinc-200/80 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100'
            : runningStep
              ? 'text-blue-600 hover:bg-blue-500/10 dark:text-blue-400'
              : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
        )}
      >
        {runningStep ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin text-blue-500" />
        ) : (
          <ListTodo className="h-3 w-3 shrink-0" />
        )}
        <span className="hidden sm:inline">{t('进度', 'Plan')}</span>
        <span className="hidden tabular-nums opacity-85 sm:inline">
          ({doneCount}/{steps.length})
        </span>
        <span className="font-mono text-[10.5px] tabular-nums opacity-85 sm:hidden">
          {doneCount}/{steps.length}
        </span>
      </button>

      {mounted &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            role="region"
            aria-label={t('Agent 执行进度', 'Agent execution plan')}
            style={{
              position: 'fixed',
              top: pos.openedTop ? undefined : pos.top,
              bottom: pos.openedTop ? pos.bottom : undefined,
              left: pos.left,
              visibility: pos.ready ? 'visible' : 'hidden',
            }}
            className={cn(
              closing ? 'anim-pop-out pointer-events-none' : pos.openedTop ? 'anim-pop-up' : 'anim-pop',
              'fixed z-[75] flex w-80 max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xl'
            )}
          >
            <div className="border-b border-zinc-200/80 px-3 py-2 dark:border-zinc-800">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-semibold text-zinc-900 dark:text-zinc-100">{t('执行进度', 'Execution plan')}</span>
                <span className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                  {doneCount}/{steps.length} · {progressPct}%
                </span>
              </div>
              <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-zinc-200/80 dark:bg-zinc-800">
                <div
                  className={cn(
                    'h-full rounded-full transition-all duration-300',
                    doneCount === steps.length ? 'bg-emerald-500' : 'bg-blue-600 dark:bg-blue-500'
                  )}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
            <div className="stream-scroller max-h-64 space-y-1.5 overflow-y-auto p-2.5">
              {steps.map((step, idx) => {
                const st = (step.status || 'pending').toLowerCase();
                const isStepDone = st === 'done' || st === 'completed';
                const isStepRunning = st === 'running' || st === 'in_progress';
                const isStepFailed = st === 'failed' || st === 'error';
                const label =
                  step.title ||
                  step.label ||
                  step.text ||
                  step.description ||
                  (isEn ? `Step ${idx + 1}` : `步骤 ${idx + 1}`);
                return (
                  <div key={step.id || idx} className="flex items-start gap-2 text-xs">
                    <span className="mt-0.5 shrink-0">
                      {isStepDone ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                      ) : isStepRunning ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-500" />
                      ) : isStepFailed ? (
                        <XCircle className="h-3.5 w-3.5 text-rose-500" />
                      ) : (
                        <Circle className="h-3.5 w-3.5 text-zinc-300 dark:text-zinc-600" />
                      )}
                    </span>
                    <span
                      className={cn(
                        'min-w-0 flex-1 break-words leading-4.5',
                        isStepDone
                          ? 'text-zinc-400 line-through dark:text-zinc-500'
                          : isStepRunning
                            ? 'font-medium text-zinc-950 dark:text-zinc-50'
                            : isStepFailed
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-zinc-600 dark:text-zinc-300'
                      )}
                    >
                      {label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
});

/* ---------- Memoized Historical Message Stream (O(1) Typing & Streaming Isolation) ---------- */

const BUSY_SEND_MODE_STORAGE_KEY = 'ar_agent_busy_send_mode';

function loadBusySendMode(): 'queue' | 'steer' {
  try {
    const raw = window.localStorage.getItem(BUSY_SEND_MODE_STORAGE_KEY);
    return raw === 'steer' ? 'steer' : 'queue';
  } catch {
    return 'queue';
  }
}

function saveBusySendMode(mode: 'queue' | 'steer'): void {
  try {
    window.localStorage.setItem(BUSY_SEND_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

function buildEditedUserDraft(raw: string, isEn = false): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const prefix = isEn ? 'Edit: ' : '更改：';
  const hasPrefix = /^(?:更改[:：]|Edit:\s*)/i;
  const slashMatch = trimmed.match(/^(\/[a-zA-Z0-9_-]+)(?:(\s+)([\s\S]*))?$/);
  if (slashMatch) {
    const cmd = slashMatch[1];
    const body = (slashMatch[3] || '').trim();
    if (!body) return trimmed;
    if (hasPrefix.test(body)) return `${cmd} ${body}`;
    return `${cmd} ${prefix}${body}`;
  }
  if (hasPrefix.test(trimmed)) return trimmed;
  return `${prefix}${trimmed}`;
}

type RenderBlockItem =
  | { kind: 'message'; msg: AgentMessage; idx: number; key: string; userTurnIndex?: number }
  | { kind: 'tool_group'; items: AgentMessage[]; firstIdx: number; key: string; trailingThinking?: string };

const HistoryMessageBlock = React.memo(function HistoryMessageBlock({
  msg,
  idx,
  userTurnIndex,
  sessionId,
  approvalBusyId,
  canApprove,
  onPreviewShot,
  onApprovalDecision,
  onEditUserMessage,
  onForkFromMessage,
  onRewindFromMessage,
  canRewind,
  rewindArmedId,
  onArmRewind,
  onPreviewAttachment,
}: {
  msg: AgentMessage;
  idx: number;
  userTurnIndex?: number;
  sessionId?: string;
  approvalBusyId: string | null;
  canApprove: boolean;
  onPreviewShot?: (url: string, title: string) => void;
  onApprovalDecision: (approvalId: string, decision: ApprovalDecisionAction) => void;
  onEditUserMessage?: (content: string) => void;
  onForkFromMessage?: (messageId: string) => void;
  onRewindFromMessage?: (messageId: string) => void;
  canRewind?: boolean;
  rewindArmedId?: string | null;
  onArmRewind?: (messageId: string | null) => void;
  onPreviewAttachment?: (subpath: string) => void;
}) {
  const { t } = useI18n();
  const [mobileStatsOpen, setMobileStatsOpen] = useState(false);
  if (msg.role === 'compaction') {
    return <CompactionDividerCard msg={msg} />;
  }

  if (msg.role === 'llm_notice') {
    return <LlmNoticeInlineRow msg={msg} />;
  }

  if (msg.role === 'user') {
    const rawUserText = String(msg.content || '');
    const userAttachmentRefs: string[] = [];
    const keptUserLines: string[] = [];
    for (const line of rawUserText.split('\n')) {
      const marker = USER_ATTACHMENT_MARKER_RE.exec(line);
      if (marker) {
        const ref = (marker[1] || '').trim();
        if (ref && !userAttachmentRefs.includes(ref)) userAttachmentRefs.push(ref);
      } else {
        keptUserLines.push(line);
      }
    }
    const userText = keptUserLines.join('\n').replace(/^\n+|\n+$/g, '');
    const hasUserText = Boolean(userText.trim());
    const hasUserAttachments = userAttachmentRefs.length > 0;
    const userImages = normalizeMessageImages(msg.images, sessionId) || [];
    const hasUserImages = userImages.length > 0;
    const msgId = String(msg.id || '').trim();
    const isRewindArmed = Boolean(msgId && rewindArmedId === msgId);
    return (
      <div
        data-msg-id={msgId || undefined}
        data-user-turn-index={userTurnIndex}
        className="group flex justify-end"
      >
        <div className="flex max-w-[82%] flex-col items-end gap-1">
          {(msg.steered || msg.goal) && (
            <div className="flex items-center gap-1">
              {msg.goal && (
                <Badge tone="violet" className="py-0 text-[10px]">
                  <Target className="h-2.5 w-2.5" />
                  <span title={t('目标直通模式', 'Goal mode')}>
                    {t('目标直通', 'Goal')}
                  </span>
                </Badge>
              )}
              {msg.steered && (
                <Badge tone="amber" className="py-0 text-[10px]">
                  <CornerDownRight className="h-2.5 w-2.5" />
                  <span title={t('中途插队指令（原纠偏）', 'Mid-run steer instruction')}>
                    {t('插队', 'Steer')}
                  </span>
                </Badge>
              )}
            </div>
          )}
          <div
            className={cn(
              'min-w-0 max-w-full rounded-xl rounded-tr-sm text-[13.5px] leading-relaxed',
              hasUserImages && !hasUserText ? 'p-2' : 'px-3.5 py-2',
              msg.steered
                ? 'border border-amber-300/80 bg-amber-50/95 text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/55 dark:text-amber-100'
                : 'border border-[var(--user-bubble-border)] bg-[var(--user-bubble-bg)] text-[var(--user-bubble-fg)]'
            )}
          >
            {hasUserImages && (
              <MessageImagesGrid
                images={userImages}
                sessionId={sessionId}
                variant="bubble"
                onPreview={onPreviewShot}
              />
            )}
            {hasUserAttachments && (
              <div
                className={cn(
                  'flex flex-col items-end gap-1',
                  (hasUserImages || hasUserText) && 'mb-1.5',
                  hasUserImages && 'mt-2'
                )}
              >
                {userAttachmentRefs.map((subpath) => {
                  const fileName = subpath.split('/').filter(Boolean).pop() || subpath;
                  if (!onPreviewAttachment) return (
                    <span key={subpath} title={subpath} className="inline-flex max-w-full items-center gap-1.5 text-xs">
                      <Paperclip className="h-3 w-3 shrink-0 text-[var(--accent-text)]" />
                      <span className="truncate font-mono">{fileName}</span>
                    </span>
                  );
                  return (
                    <button
                      key={subpath}
                      type="button"
                      onClick={() => onPreviewAttachment(subpath)}
                      title={t(`点击预览：${subpath}`, `Click to preview: ${subpath}`)}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]/75 px-2 py-1 text-[11.5px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-text)]/45 hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                    >
                      <Paperclip className="h-3 w-3 shrink-0 text-[var(--accent-text)]" />
                      <span className="max-w-[220px] truncate font-mono">{fileName}</span>
                      <span className="shrink-0 text-[10px] text-[var(--text-muted)]">
                        {t('预览', 'Preview')}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            {hasUserText && (
              <div
                className={cn(
                  'whitespace-pre-wrap break-words [overflow-wrap:anywhere]',
                  (hasUserImages || hasUserAttachments) && 'mt-2'
                )}
              >
                {userText}
              </div>
            )}
          </div>
          {(hasUserText || hasUserAttachments || hasUserImages || msg.ts || msg.created_at) && (
            <div className="flex items-center justify-end gap-1 px-0.5 text-[10.5px] text-[var(--text-muted)]">
              {(hasUserText || hasUserAttachments) && (
                <CopyButton
                  text={rawUserText}
                  variant="ghost"
                  className="h-5 px-1.5 opacity-50 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                />
              )}
              {(hasUserText || hasUserAttachments) && onEditUserMessage && (
                <button
                  type="button"
                  onClick={() => onEditUserMessage(rawUserText)}
                  aria-label={t('编辑并回填到输入框', 'Edit in composer')}
                  className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[10.5px] font-medium text-[var(--text-muted)] opacity-50 transition-[opacity,color,background-color] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] group-hover:opacity-100 focus-visible:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 cursor-pointer"
                >
                  <Pencil className="h-2.5 w-2.5 shrink-0" />
                  <span>{t('编辑', 'Edit')}</span>
                </button>
              )}
              {msgId && onForkFromMessage && (
                <button
                  type="button"
                  onClick={() => onForkFromMessage(msgId)}
                  title={t('从这条消息分叉出新会话', 'Fork new session from here')}
                  aria-label={t('从这条消息分叉', 'Fork from this message')}
                  className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[10.5px] font-medium text-[var(--text-muted)] opacity-50 transition-[opacity,color,background-color] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] group-hover:opacity-100 focus-visible:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 cursor-pointer"
                >
                  <GitBranch className="h-2.5 w-2.5 shrink-0" />
                  <span>{t('分叉', 'Fork')}</span>
                </button>
              )}
              {msgId && canRewind && onRewindFromMessage && (
                <button
                  type="button"
                  onClick={() => {
                    if (isRewindArmed) {
                      onArmRewind?.(null);
                      onRewindFromMessage(msgId);
                    } else {
                      onArmRewind?.(msgId);
                    }
                  }}
                  title={
                    isRewindArmed
                      ? t('再次点击确认清空此后记录并回填重发', 'Click again to truncate later turns and edit')
                      : t('回溯到此轮重来（清空后续对话，回填重编）', 'Rewind to before this turn')
                  }
                  aria-label={t('回溯到此轮重来', 'Rewind to this turn')}
                  className={cn(
                    'inline-flex h-5 items-center gap-1 rounded px-1.5 text-[10.5px] font-medium transition-[opacity,color,background-color] focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 cursor-pointer',
                    isRewindArmed
                      ? 'bg-amber-500/15 text-amber-700 opacity-100 dark:text-amber-300'
                      : 'text-[var(--text-muted)] opacity-50 hover:bg-[var(--bg-muted)] hover:text-amber-600 dark:hover:text-amber-300 group-hover:opacity-100 focus-visible:opacity-100'
                  )}
                >
                  <RotateCcw className="h-2.5 w-2.5 shrink-0" />
                  <span>{isRewindArmed ? t('确认重来?', 'Confirm?') : t('重来', 'Rewind')}</span>
                </button>
              )}
              {(msg.ts || msg.created_at) && (
                <span className="px-0.5 font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                  {formatCompactTime(msg.ts || msg.created_at)}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (msg.role === 'approval') {
    const apprId = approvalIdOf(msg);
    return (
      <ApprovalInlineCard
        approval={{
          id: apprId,
          toolName: msg.tool_name || msg.tool || msg.name || 'tool',
          ruleName: msg.rule_name || msg.rule || '',
          reason: msg.reason || msg.content,
          note: msg.note,
          args: msg.tool_args ?? msg.args ?? msg.arguments,
          status: msg.status || 'unknown',
          ts: msg.ts || msg.created_at,
        }}
        busyId={approvalBusyId}
        canDecide={canApprove}
        onDecision={onApprovalDecision}
      />
    );
  }

  if (msg.role === 'system') {
    return (
      <div className="rounded-lg bg-zinc-100/70 px-3 py-1.5 text-center font-mono text-[11px] text-zinc-500 dark:bg-zinc-900/50 dark:text-zinc-400">
        {msg.content}
      </div>
    );
  }

  if (!msg.content?.trim() && !msg.thinking?.trim()) {
    return null;
  }

  const msgModel = msg.metrics?.model || msg.model;
  const parsedInline = extractInlineThinking(msg.content || '', msg.thinking || '', false);
  const effectiveThinking = parsedInline.thinking;
  const rawContent = parsedInline.content;
  const hasGoalDoneTag = /\s*\[GOAL_DONE\]\s*$/i.test(rawContent);
  const goalBlockedMatch = /\s*\[GOAL_BLOCKED:\s*([^\]]+)\]\s*$/i.exec(rawContent);
  const displayContent = hasGoalDoneTag
    ? rawContent.replace(/\s*\[GOAL_DONE\]\s*$/i, '').trimEnd()
    : goalBlockedMatch
      ? rawContent.replace(/\s*\[GOAL_BLOCKED:\s*[^\]]+\]\s*$/i, '').trimEnd()
      : rawContent;

  const hasVisibleBody = Boolean(displayContent.trim() || hasGoalDoneTag || goalBlockedMatch);
  const thinkingOnly = Boolean(effectiveThinking && !hasVisibleBody);
  const assistantMsgId = String(msg.id || '').trim();
  const mobileTokS =
    msg.metrics && typeof msg.metrics.tok_s === 'number' && Number.isFinite(msg.metrics.tok_s) && msg.metrics.tok_s > 0
      ? msg.metrics.tok_s
      : null;
  const hasDetailMeta = Boolean(msgModel || msg.metrics);

  return (
    <div data-msg-id={assistantMsgId || undefined} className="group min-w-0">
      <div
        className={cn(
          'min-w-0 overflow-hidden bg-[var(--assistant-bubble-bg)]',
          thinkingOnly ? 'rounded-lg px-1.5 py-1' : 'rounded-xl px-3 py-2.5 sm:px-4 sm:py-3'
        )}
      >
        {effectiveThinking && (
          <ThinkingBlock text={effectiveThinking} className={hasVisibleBody ? 'mb-2' : undefined} />
        )}
        {displayContent.trim() && <MarkdownRenderer text={displayContent} />}
        {hasGoalDoneTag && (
          <div className="mt-2.5 flex items-center gap-1.5 border-t border-[var(--border-hairline)] pt-2 text-[11px] font-medium text-[var(--text-secondary)]">
            <MessageSquare className="h-3.5 w-3.5 shrink-0" />
            <span>{t('助手报告完成', 'Assistant reported completion')}</span>
          </div>
        )}
        {goalBlockedMatch && (
          <div className="mt-2.5 flex items-center gap-1.5 border-t border-[var(--border-hairline)] pt-2 text-[11px] font-medium text-amber-600 dark:text-amber-400">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>
              {t('助手报告受阻：', 'Assistant reported a blocker: ')}
              {goalBlockedMatch[1].trim()}
            </span>
          </div>
        )}
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5 px-1 text-[10.5px] text-[var(--text-muted)] sm:gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {(msg.ts || msg.created_at) && (
            <span className="font-mono tabular-nums">
              {formatCompactTime(msg.ts || msg.created_at)}
            </span>
          )}
          {/* 移动端极简单行速度/详情折叠芯片（点开看完整模型与 Token 消耗） */}
          {hasDetailMeta && (
            <button
              type="button"
              onClick={() => setMobileStatsOpen((v) => !v)}
              aria-expanded={mobileStatsOpen}
              className="inline-flex items-center gap-1 rounded bg-[var(--bg-muted)]/75 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] sm:hidden cursor-pointer"
            >
              <span>{mobileTokS !== null ? `${mobileTokS.toFixed(0)} tok/s` : t('详情', 'Stats')}</span>
              <ChevronDown className={cn('h-2.5 w-2.5 transition-transform', mobileStatsOpen && 'rotate-180')} />
            </button>
          )}
          {msgModel && (
            <span
              title={msgModel}
              className="hidden max-w-[180px] truncate rounded bg-[var(--bg-muted)]/75 px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)] sm:inline-block"
            >
              {shortenModelName(msgModel)}
            </span>
          )}
          {msg.metrics && (
            <span className="hidden sm:inline-flex">
              <MessageTelemetryStrip metrics={msg.metrics} />
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {assistantMsgId && onForkFromMessage && (
            <button
              type="button"
              onClick={() => onForkFromMessage(assistantMsgId)}
              title={t('从这条回复分叉出新会话', 'Fork new session from this reply')}
              aria-label={t('从这条回复分叉', 'Fork from this reply')}
              className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[10.5px] font-medium text-[var(--text-muted)] opacity-70 transition-[opacity,color,background-color] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] sm:opacity-50 group-hover:opacity-100 focus-visible:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 cursor-pointer"
            >
              <GitBranch className="h-2.5 w-2.5 shrink-0" />
              <span className="hidden sm:inline">{t('分叉', 'Fork')}</span>
            </button>
          )}
          {displayContent.trim() && (
            <CopyButton
              text={displayContent}
              variant="ghost"
              className="h-5 px-1.5 opacity-70 transition-opacity sm:opacity-50 group-hover:opacity-100 focus-visible:opacity-100"
            />
          )}
        </div>
      </div>
      {mobileStatsOpen && hasDetailMeta && (
        <div className="mt-1 flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)]/70 px-2 py-1 text-[10px] text-[var(--text-secondary)] sm:hidden">
          {msgModel && (
            <span title={msgModel} className="max-w-full truncate font-mono text-[10px]">
              {shortenModelName(msgModel)}
            </span>
          )}
          {msg.metrics && <MessageTelemetryStrip metrics={msg.metrics} />}
        </div>
      )}
    </div>
  );
});

const SessionHistoryList = React.memo(function SessionHistoryList({
  blocks,
  sessionId,
  approvalBusyId,
  pendingApprovalId,
  onPreviewShot,
  onApprovalDecision,
  onEditUserMessage,
  onForkFromMessage,
  onRewindFromMessage,
  canRewind,
  rewindArmedId,
  onArmRewind,
  onRestoreCheckpoint,
  restoringCheckpointId,
  onPreviewAttachment,
}: {
  blocks: RenderBlockItem[];
  sessionId?: string;
  approvalBusyId: string | null;
  pendingApprovalId: string;
  onPreviewShot: (url: string, title: string) => void;
  onApprovalDecision: (approvalId: string, decision: ApprovalDecisionAction) => void;
  onEditUserMessage?: (content: string) => void;
  onForkFromMessage?: (messageId: string) => void;
  onRewindFromMessage?: (messageId: string) => void;
  canRewind?: boolean;
  rewindArmedId?: string | null;
  onArmRewind?: (messageId: string | null) => void;
  onRestoreCheckpoint?: (checkpointId: string, label: string) => void;
  restoringCheckpointId?: string | null;
  onPreviewAttachment?: (subpath: string) => void;
}) {
  const autoExpandThreshold = Math.max(0, blocks.length - 4);
  return (
    <>
      {blocks.map((block, blockIdx) => {
        if (block.kind === 'tool_group') {
          if (block.items.length === 1 && !block.trailingThinking) {
            const onlyTool = block.items[0];
            return (
              <ToolExecutionCard
                key={onlyTool.id || block.key}
                msg={onlyTool}
                autoExpandFailed={blockIdx >= autoExpandThreshold}
                onPreviewScreenshot={onPreviewShot}
                onRestoreCheckpoint={onRestoreCheckpoint}
                restoringCheckpointId={restoringCheckpointId}
              />
            );
          }
          return (
            <ToolExecutionGroup
              key={block.key}
              items={block.items}
              trailingThinking={block.trailingThinking}
              autoExpandFailed={blockIdx >= autoExpandThreshold}
              onPreviewScreenshot={onPreviewShot}
              onRestoreCheckpoint={onRestoreCheckpoint}
              restoringCheckpointId={restoringCheckpointId}
            />
          );
        }
        return (
          <HistoryMessageBlock
            key={block.key}
            msg={block.msg}
            idx={block.idx}
            userTurnIndex={block.userTurnIndex}
            sessionId={sessionId}
            approvalBusyId={block.msg.role === 'approval' ? approvalBusyId : null}
            canApprove={Boolean(pendingApprovalId) && block.msg.role === 'approval' &&
              approvalIdOf(block.msg) === pendingApprovalId}
            onPreviewShot={onPreviewShot}
            onApprovalDecision={onApprovalDecision}
            onEditUserMessage={block.msg.role === 'user' ? onEditUserMessage : undefined}
            onForkFromMessage={
              block.msg.role === 'user' || block.msg.role === 'assistant' ? onForkFromMessage : undefined
            }
            onRewindFromMessage={block.msg.role === 'user' ? onRewindFromMessage : undefined}
            canRewind={canRewind}
            rewindArmedId={rewindArmedId}
            onArmRewind={onArmRewind}
    onPreviewAttachment={block.msg.role === 'user' ? onPreviewAttachment : undefined}
          />
        );
      })}
    </>
  );
});

/* ---------- Isolated Live Stream Store (Zero Parent Re-Renders During High-Rate Streaming) ---------- */

interface LiveToolDelta {
  name: string;
  chars: number;
  preview: string;
}

interface LiveStreamMetrics {
  ttftMs: number | null;
  estTokS: number | null;
  elapsedMs: number;
  stalledSec: number;
}

interface LiveStreamSnapshot {
  thinking: string;
  text: string;
  toolCall: LiveToolDelta | null;
  metrics: LiveStreamMetrics | null;
}

const EMPTY_LIVE_STREAM_SNAPSHOT: LiveStreamSnapshot = {
  thinking: '',
  text: '',
  toolCall: null,
  metrics: null,
};

interface LiveStreamStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => LiveStreamSnapshot;
  peekLiveThinking: () => string;
  appendThinking: (chunk: string) => void;
  appendText: (chunk: string) => void;
  setToolCall: (tc: LiveToolDelta, deltaChars: number) => void;
  markTurnStart: () => void;
  reset: () => void;
  dispose: () => void;
}

function createLiveStreamStore(onActiveChange: (active: boolean) => void): LiveStreamStore {
  let snap: LiveStreamSnapshot = EMPTY_LIVE_STREAM_SNAPSHOT;
  let pendingThink = '';
  let pendingText = '';
  let pendingTool: LiveToolDelta | null = null;
  let flushTimer: number | null = null;
  let metricsTimer: number | null = null;
  let streamStart: number | null = null;
  let firstDeltaAt: number | null = null;
  let lastDeltaAt: number | null = null;
  let estTokens = 0;
  let active = false;
  const listeners = new Set<() => void>();

  const emit = () => {
    listeners.forEach((fn) => fn());
  };

  const computeMetrics = (): LiveStreamMetrics => {
    const now = performance.now();
    const ttftMs =
      streamStart !== null && firstDeltaAt !== null ? Math.max(0, Math.round(firstDeltaAt - streamStart)) : null;
    const idleMs = lastDeltaAt !== null ? Math.max(0, now - lastDeltaAt) : 0;
    const stalledSec = idleMs >= 5000 ? Math.floor(idleMs / 1000) : 0;
    // 当上游进入长工具参数静默构造阶段（>2.2s 无新文本增量）时，冻结在真实吐字窗口速率，避免伪造衰减成 ~4.0 tok/s
    const rateEnd = lastDeltaAt !== null && idleMs > 2200 ? lastDeltaAt : now;
    const genSec = firstDeltaAt !== null ? Math.max(0, (rateEnd - firstDeltaAt) / 1000) : 0;
    const estTokS =
      genSec >= 0.2 && estTokens >= 1.5 ? Number((estTokens / genSec).toFixed(1)) : null;
    const elapsedMs = streamStart !== null ? Math.max(0, Math.round(now - streamStart)) : 0;
    return { ttftMs, estTokS, elapsedMs, stalledSec };
  };

  const stopMetricsTimer = () => {
    if (metricsTimer !== null) {
      window.clearInterval(metricsTimer);
      metricsTimer = null;
    }
  };

  const setActive = (next: boolean) => {
    if (active === next) return;
    active = next;
    if (next) {
      stopMetricsTimer();
      metricsTimer = window.setInterval(() => {
        if (!active) return;
        snap = { ...snap, metrics: computeMetrics() };
        emit();
      }, 500);
    } else {
      stopMetricsTimer();
    }
    onActiveChange(next);
  };

  const scheduleFlush = () => {
    if (flushTimer !== null) return;
    flushTimer = window.setTimeout(() => {
      flushTimer = null;
      const thinkChunk = pendingThink;
      const textChunk = pendingText;
      const toolChunk = pendingTool;
      pendingThink = '';
      pendingText = '';
      pendingTool = null;
      if (!thinkChunk && !textChunk && !toolChunk) return;
      const nextThinking = thinkChunk ? snap.thinking + thinkChunk : snap.thinking;
      const nextText = textChunk ? snap.text + textChunk : snap.text;
      const nextTool = toolChunk ?? snap.toolCall;
      const nextMetrics = computeMetrics();
      snap = {
        thinking: nextThinking,
        text: nextText,
        toolCall: nextTool,
        metrics: nextMetrics,
      };
      setActive(true);
      emit();
    }, 110);
  };

  const recordClock = (tokensDelta: number) => {
    const now = performance.now();
    if (streamStart === null) streamStart = now;
    if (firstDeltaAt === null) firstDeltaAt = now;
    lastDeltaAt = now;
    if (tokensDelta > 0) estTokens += tokensDelta;
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snap,
    peekLiveThinking: () => {
      const fullThink = snap.thinking + pendingThink;
      const fullText = snap.text + pendingText;
      return extractInlineThinking(fullText, fullThink, true).thinking;
    },
    appendThinking: (chunk) => {
      if (!chunk) return;
      recordClock(estimateChunkTokens(chunk));
      pendingThink += chunk;
      scheduleFlush();
    },
    appendText: (chunk) => {
      if (!chunk) return;
      recordClock(estimateChunkTokens(chunk));
      pendingText += chunk;
      scheduleFlush();
    },
    setToolCall: (tc, deltaChars) => {
      recordClock(deltaChars > 0 ? deltaChars / 3.2 : 0);
      pendingTool = tc;
      scheduleFlush();
    },
    markTurnStart: () => {
      streamStart = performance.now();
      firstDeltaAt = null;
      lastDeltaAt = null;
      estTokens = 0;
      if (snap.metrics !== null) {
        snap = { ...snap, metrics: null };
        emit();
      }
    },
    reset: () => {
      pendingThink = '';
      pendingText = '';
      pendingTool = null;
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer);
        flushTimer = null;
      }
      streamStart = null;
      firstDeltaAt = null;
      lastDeltaAt = null;
      estTokens = 0;
      const changed = snap !== EMPTY_LIVE_STREAM_SNAPSHOT;
      snap = EMPTY_LIVE_STREAM_SNAPSHOT;
      setActive(false);
      if (changed) emit();
    },
    dispose: () => {
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer);
        flushTimer = null;
      }
      stopMetricsTimer();
      listeners.clear();
    },
  };
}

const LiveStreamingBubble = React.memo(function LiveStreamingBubble({
  store,
  displayModel,
  isRunning,
  runningToolName,
  runningToolElapsedS,
  onPinBottom,
}: {
  store: LiveStreamStore;
  displayModel: string;
  isRunning: boolean;
  runningToolName: string;
  runningToolElapsedS: number;
  onPinBottom: () => void;
}) {
  const { t, isEn } = useI18n();
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const parsedLive = useMemo(
    () => extractInlineThinking(snap.text, snap.thinking, true),
    [snap.text, snap.thinking]
  );
  const liveThinking = parsedLive.thinking;
  const liveText = parsedLive.content;
  const hasContent = Boolean(liveThinking || liveText || snap.toolCall);

  const hasLiveThinking = Boolean(liveThinking);

  // 绘制前同步贴底，消除流式吐字与工具参数生成时的 1 帧滞后跳动（折叠思考文本增长不改高度，仅在显隐切换时同步）
  useLayoutEffect(() => {
    if (!hasContent && !isRunning) return;
    onPinBottom();
  }, [
    hasContent,
    isRunning,
    hasLiveThinking,
    liveText.length,
    snap.toolCall?.chars,
    snap.toolCall?.preview,
    onPinBottom,
  ]);

  if (!hasContent && !isRunning) return null;

  return (
    <div
      className={cn(
        'min-w-0 overflow-hidden rounded-xl px-3.5 py-2.5 ring-1 transition-colors',
        hasContent
          ? 'bg-[var(--assistant-bubble-bg)] ring-[var(--accent-border)]/35'
          : 'bg-[var(--bg-mantle)]/55 ring-[var(--border-hairline)]'
      )}
    >
      <div className="flex h-6 flex-nowrap items-center justify-between gap-2 text-[11px]">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-[var(--text-secondary)]">
          <span className="inline-flex shrink-0 items-center gap-0.5" aria-hidden="true">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent-bar)] [animation-delay:-0.3s]" />
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent-bar)] [animation-delay:-0.15s]" />
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent-bar)]" />
          </span>
          {displayModel && displayModel !== '未绑定模型' && displayModel !== 'No model' && (
            <span
              title={displayModel}
              className="max-w-[148px] shrink-0 truncate rounded bg-zinc-200/70 px-1.5 py-0.5 text-[10.5px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
            >
              {shortenModelName(displayModel)}
            </span>
          )}
          <span className="min-w-0 truncate font-medium">
            {snap.toolCall
              ? isEn
                ? `Streaming tool args · ${snap.toolCall.name}...`
                : `正在流式生成工具参数 · ${snap.toolCall.name}…`
              : hasContent && (snap.metrics?.stalledSec ?? 0) >= 5
                ? isEn
                  ? `Waiting for model / tool args... (${snap.metrics!.stalledSec}s)`
                  : `等待模型继续 / 生成工具参数中…（已等待 ${snap.metrics!.stalledSec}s）`
                : liveText
                  ? t('正在实时输出…', 'Streaming output...')
                  : liveThinking
                    ? t('正在思考…', 'Thinking...')
                    : runningToolName
                      ? isEn
                        ? `Running tool: ${runningToolName}${runningToolElapsedS >= 1 ? ` (${Math.round(runningToolElapsedS)}s)` : ''}...`
                        : `正在执行工具：${runningToolName}${runningToolElapsedS >= 1 ? `（已耗时 ${Math.round(runningToolElapsedS)}s）` : ''}…`
                      : t('Agent 正在思考并调度工具…', 'Agent is thinking and calling tools...')}
          </span>
        </div>
        <div className="flex h-5 shrink-0 items-center gap-1.5 font-sans text-[11px] tabular-nums">
          {snap.metrics?.estTokS !== null && snap.metrics?.estTokS !== undefined && (
            <span
              title={t('实时流式估算吞吐速率', 'Estimated live throughput')}
              className="inline-flex h-5 items-center gap-0.5 rounded-md border border-zinc-200/85 bg-zinc-100/80 px-1.5 tabular-nums dark:border-zinc-800 dark:bg-zinc-900/90"
            >
              <span className="font-semibold text-zinc-800 dark:text-zinc-100">
                ~{snap.metrics.estTokS.toFixed(1)}
              </span>
              <span className="text-[10px] text-zinc-500 dark:text-zinc-400">tok/s</span>
            </span>
          )}
          {snap.metrics?.ttftMs !== null &&
            snap.metrics?.ttftMs !== undefined &&
            snap.metrics.ttftMs > 0 && (
              <span className="text-zinc-500 dark:text-zinc-400">
                {t('首字', 'TTFT')} {formatDurationBrief(snap.metrics.ttftMs)}
              </span>
            )}
          {snap.metrics && snap.metrics.elapsedMs > 0 && (
            <span className="text-[var(--text-muted)]">
              {formatDurationBrief(snap.metrics.elapsedMs)}
            </span>
          )}
        </div>
      </div>
      {liveThinking && (
        <ThinkingBlock text={liveThinking} live className={cn('mt-1.5', (liveText || snap.toolCall) && 'mb-2')} />
      )}
      {liveText && (
        <div className={cn(!liveThinking && 'mt-2')}>
          <MarkdownRenderer text={liveText} streaming />
        </div>
      )}
      {snap.toolCall && (
        <div className="mt-2 overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-2.5 py-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="inline-flex min-w-0 items-center gap-1.5 font-mono font-medium text-[var(--text-primary)]">
              <Wrench className="h-3 w-3 shrink-0 text-[var(--accent-text)]" />
              <span className="truncate">{snap.toolCall.name}</span>
              <span className="font-sans text-[10.5px] font-normal text-[var(--text-muted)]">
                {t('参数流式生成中', 'Streaming args')}
              </span>
            </span>
            <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[var(--text-secondary)]">
              {snap.toolCall.chars.toLocaleString()} {t('字符', 'chars')}
            </span>
          </div>
          {snap.toolCall.preview && (
            <div className="mt-1 truncate font-mono text-[10.5px] text-[var(--text-muted)]">
              {snap.toolCall.preview.slice(0, 220).replace(/\s+/g, ' ')}
            </div>
          )}
        </div>
      )}
    </div>
  );
});

const LiveTokSReadout = React.memo(function LiveTokSReadout({
  store,
  lastTokS,
  lastTtftMs,
}: {
  store: LiveStreamStore;
  lastTokS: number;
  lastTtftMs: number;
}) {
  const { isEn } = useI18n();
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const liveEst = snap.metrics?.estTokS ?? null;
  const activeTokS = liveEst ?? (lastTokS > 0 ? lastTokS : 0);
  if (activeTokS <= 0) return null;

  return (
    <>
      <span className="text-zinc-300 dark:text-zinc-700">·</span>
      <span
        title={
          liveEst
            ? isEn
              ? `Live throughput${snap.metrics?.ttftMs ? ` · TTFT ${formatDurationBrief(snap.metrics.ttftMs)}` : ''}`
              : `实时流式速率${snap.metrics?.ttftMs ? ` · 首字 ${formatDurationBrief(snap.metrics.ttftMs)}` : ''}`
            : isEn
              ? `Last turn speed${lastTtftMs > 0 ? ` · TTFT ${formatDurationBrief(lastTtftMs)}` : ''}`
              : `最近一轮速率${lastTtftMs > 0 ? ` · 首字 ${formatDurationBrief(lastTtftMs)}` : ''}`
        }
        className="inline-flex min-w-[76px] items-baseline justify-end gap-0.5 text-zinc-600 tabular-nums dark:text-zinc-300"
      >
        <span
          aria-hidden="true"
          className={cn(
            'mr-0.5 inline-block h-1.5 w-1.5 shrink-0 self-center rounded-full bg-zinc-500 dark:bg-zinc-400',
            liveEst !== null ? 'animate-pulse opacity-100' : 'opacity-0'
          )}
        />
        <span className="font-medium">
          {liveEst !== null ? '~' : ''}
          {activeTokS.toFixed(1)}
        </span>
        <span className="text-zinc-400 dark:text-zinc-500">tok/s</span>
      </span>
    </>
  );
});

/* ---------- Main Page ---------- */

const FOLLOW_GLOBAL_VALUE = '__follow_global__';
const MAX_CACHED_SESSION_DETAILS = 10;
const SESSION_EVENT_PAGE_SIZE = 200;
const INITIAL_VISIBLE_BLOCKS = 40;
const VISIBLE_BLOCKS_STEP = 48;
const RECLAIM_VISIBLE_BLOCKS = 48;

function readCachedSessionDetail(sid: string): AgentSessionDetail | null {
  if (!sid) return null;
  const map = getViewCache<Map<string, AgentSessionDetail>>('agent:sessionDetails');
  return map?.get(sid) ?? null;
}

function writeCachedSessionDetail(detail: AgentSessionDetail | null | undefined): void {
  if (!detail?.id) return;
  let map = getViewCache<Map<string, AgentSessionDetail>>('agent:sessionDetails');
  if (!map) {
    map = new Map<string, AgentSessionDetail>();
    setViewCache('agent:sessionDetails', map);
  }
  if (map.has(detail.id)) {
    map.delete(detail.id);
  }
  map.set(detail.id, detail);
  while (map.size > MAX_CACHED_SESSION_DETAILS) {
    const oldestKey = map.keys().next().value;
    if (oldestKey) map.delete(oldestKey);
    else break;
  }
}

function deleteCachedSessionDetail(sid: string): void {
  if (!sid) return;
  const map = getViewCache<Map<string, AgentSessionDetail>>('agent:sessionDetails');
  map?.delete(sid);
}

function messageIdentityKey(m: AgentMessage): string {
  if (m.role === 'tool') {
    const cid = m.call_id || m.tool_call_id || m.id;
    return cid ? `tool:${cid}` : '';
  }
  if (m.role === 'approval') {
    const aid = m.approval_id || m.id;
    return aid ? `approval:${aid}` : '';
  }
  return m.id ? `msg:${m.id}` : '';
}

function canReuseMessageRef(pm: AgentMessage, im: AgentMessage): boolean {
  if (pm === im) return true;
  if (pm.role !== im.role) return false;
  if (pm.role === 'approval') return false;
  if (pm.status !== im.status || pm.ok !== im.ok || pm.error !== im.error) return false;
  if (pm.duration_ms !== im.duration_ms || pm.steered !== im.steered) return false;
  if (pm.screenshot_url !== im.screenshot_url || pm.checkpoint_id !== im.checkpoint_id) return false;
  if (Boolean(pm.auto_approved) !== Boolean(im.auto_approved)) return false;
  if ((pm.content ?? '') !== (im.content ?? '')) return false;
  if (imageListSignature(pm.images) !== imageListSignature(im.images)) return false;
  if ((pm.thinking ?? '') !== (im.thinking ?? '')) return false;
  if ((pm.title ?? '') !== (im.title ?? '') || (pm.detail ?? '') !== (im.detail ?? '') || pm.level !== im.level) return false;
  if (
    pm.metrics?.output_tokens !== im.metrics?.output_tokens ||
    pm.metrics?.input_tokens !== im.metrics?.input_tokens ||
    pm.metrics?.cache_read_tokens !== im.metrics?.cache_read_tokens ||
    pm.metrics?.cache_hit_pct !== im.metrics?.cache_hit_pct ||
    pm.metrics?.tok_s !== im.metrics?.tok_s
  ) return false;
  if (pm.role === 'tool') {
    if ((pm.tool_name || pm.tool || pm.name) !== (im.tool_name || im.tool || im.name)) return false;
    const prevOut = pm.tool_result ?? pm.output ?? pm.result;
    const nextOut = im.tool_result ?? im.output ?? im.result;
    if (prevOut !== nextOut) return false;
    const finished = im.status !== 'running' && im.status !== 'pending';
    if (!finished && pm.tool_args !== im.tool_args) return false;
  }
  return true;
}

function reuseUnchangedMessages(prevMsgs: AgentMessage[], incomingMsgs: AgentMessage[]): AgentMessage[] {
  if (!prevMsgs.length || !incomingMsgs.length) return incomingMsgs;
  const prevByKey = new Map<string, AgentMessage>();
  for (let i = 0; i < prevMsgs.length; i += 1) {
    const k = messageIdentityKey(prevMsgs[i]);
    if (k) prevByKey.set(k, prevMsgs[i]);
  }
  let reusedCount = 0;
  const out = incomingMsgs.map((im, idx) => {
    const k = messageIdentityKey(im);
    const pm = k ? prevByKey.get(k) : prevMsgs[idx];
    if (k && pm?.role === 'approval' && im.role === 'approval') {
      const merged = approvalUpdate('approval', im, pm);
      if (merged) {
        reusedCount += 1;
        return { ...im, ...merged };
      }
    }
    if (pm && canReuseMessageRef(pm, im)) {
      reusedCount += 1;
      return pm;
    }
    return im;
  });
  return reusedCount > 0 ? out : incomingMsgs;
}

function mergeSessionDetailSnapshot(
  prev: AgentSessionDetail | null,
  incoming: AgentSessionDetail,
  preserveInFlight: boolean
): AgentSessionDetail {
  // 分版的写入回执可能仅含摘要，不能用它替换完整消息记录。
  if (!Array.isArray(incoming.messages)) return prev?.id === incoming.id ? prev : { ...incoming, messages: [] };
  if (!prev || prev.id !== incoming.id) {
    return incoming;
  }
  if (latestSession(prev, incoming) !== incoming) return prev;
  const prevMsgs = prev.messages || [];
  const sharedIncomingMsgs = reuseUnchangedMessages(prevMsgs, incoming.messages || []);
  if (!preserveInFlight) {
    return {
      ...incoming,
      messages: sharedIncomingMsgs,
    };
  }
  const baseMsgs = [...sharedIncomingMsgs];
  const seenKeys = new Set<string>();
  const indexByKey = new Map<string, number>();
  for (let i = 0; i < baseMsgs.length; i += 1) {
    const k = messageIdentityKey(baseMsgs[i]);
    if (k) {
      seenKeys.add(k);
      indexByKey.set(k, i);
    }
  }
  const tailStart = Math.max(0, prevMsgs.length - 32);
  for (let i = tailStart; i < prevMsgs.length; i += 1) {
    const pm = prevMsgs[i];
    const k = messageIdentityKey(pm);
    if (!k) continue;
    if (seenKeys.has(k)) {
      const idx = indexByKey.get(k);
      if (
        idx !== undefined &&
        pm.role === 'tool' &&
        (baseMsgs[idx].status === 'running' || baseMsgs[idx].status === 'pending') &&
        pm.status &&
        pm.status !== 'running' &&
        pm.status !== 'pending'
      ) {
        baseMsgs[idx] = { ...baseMsgs[idx], ...pm };
      }
      continue;
    }
    if (pm.role === 'user' && pm.id?.startsWith('local-user-')) {
      const pTxt = (pm.content || '').trim();
      const pImgSig = imageListSignature(pm.images);
      const alreadySaved = baseMsgs.some((bm) => {
        if (bm.role !== 'user') return false;
        const bmTxt = (bm.content || '').trim();
        const bmImgSig = imageListSignature(bm.images);
        if (pImgSig && bmImgSig) {
          return bmImgSig === pImgSig && (bmTxt === pTxt || !pTxt);
        }
        return bmTxt === pTxt && (!pImgSig || !bmImgSig);
      });
      if (alreadySaved) continue;
    }
    seenKeys.add(k);
    baseMsgs.push(pm);
  }
  const mergedLastSeq = Math.max(
    typeof incoming.last_seq === 'number' ? incoming.last_seq : 0,
    typeof prev.last_seq === 'number' ? prev.last_seq : 0
  );
  return {
    ...incoming,
    ...(mergedLastSeq > 0 ? { last_seq: mergedLastSeq } : {}),
    messages: baseMsgs,
  };
}

const APPROVAL_ALLOWED_SLASH_COMMANDS = new Set(['stop', 'btw', 'new', 'export']);

function resolveActivePendingApprovalId(
  detail: AgentSessionDetail | null | undefined,
  activeStatus: string
): string {
  if (activeStatus !== 'waiting_approval' || !detail) return '';
  const direct = currentApprovalId(detail);
  if (direct) return direct;
  if (detail.status !== 'waiting_approval') {
    return currentApprovalId({ ...detail, status: 'waiting_approval' });
  }
  return '';
}

const LiveElapsedLabel = React.memo(function LiveElapsedLabel({
  startedAt,
  fallbackSec,
  prefix,
}: {
  startedAt?: number;
  fallbackSec?: number;
  prefix?: string;
}) {
  const hasStart = typeof startedAt === 'number' && Number.isFinite(startedAt) && startedAt > 0;
  const [nowSec, setNowSec] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (!hasStart) return;
    setNowSec(Date.now() / 1000);
    const timer = window.setInterval(() => setNowSec(Date.now() / 1000), 1000);
    return () => window.clearInterval(timer);
  }, [hasStart, startedAt]);
  const label = formatLiveElapsed(hasStart ? startedAt : undefined, nowSec, fallbackSec);
  if (!label) return null;
  return <>{prefix ? `${prefix}${label}` : label}</>;
});

export const AgentChatPage = React.memo(function AgentChatPage({
  meta,
  onNavigate,
  pendingAutofix,
  onConsumeAutofix,
}: {
  meta: ConsoleMeta | null;
  onNavigate: (r: RouteId, subTab?: string) => void;
  pendingAutofix?: AgentAutofixPayload | null;
  onConsumeAutofix?: () => void;
}) {
  const { t, isEn } = useI18n();
  const { push } = useToast();
  const confirm = useConfirm();

  // 首次挂载一次性读取跨页/跨刷新持久化草稿与上次活跃会话（确保跳至 LLM 等页面再切回 100% 原位保留）
  const cachedProfiles = getViewCache<LlmProfile[]>('agent:profiles');
  const cachedSessions = getViewCache<AgentSessionSummary[]>('agent:sessions');
  const initBootRef = useRef<{
    drafts: ReturnType<typeof loadAgentDrafts>;
    draftMeta: Record<string, { targetUrl?: string; instruction?: string; autofix?: AgentAutofixPayload | null }>;
    pendingUploads: Record<string, AgentSessionUpload[]>;
    btwPendingImages: Record<string, AgentSessionUpload[]>;
    initialSessionId: string;
    initialSuppressAutoSelect: boolean;
    lastRealSessionId: string;
  } | null>(null);
  if (!initBootRef.current) {
    const loadedDrafts = loadAgentDrafts();
    const cachedAutofix =
      getViewCache<Record<string, AgentAutofixPayload | null>>('agent:autofixBySession') || {};
    const mergedMeta: Record<
      string,
      { targetUrl?: string; instruction?: string; autofix?: AgentAutofixPayload | null }
    > = {};
    for (const [k, v] of Object.entries(loadedDrafts.meta)) {
      mergedMeta[k] = { ...v };
    }
    for (const [k, af] of Object.entries(cachedAutofix)) {
      if (af) {
        mergedMeta[k] = { ...(mergedMeta[k] || {}), autofix: af };
      }
    }
    const cachedPendingUploads = loadedDrafts.uploads || {};
    const cachedBtwImages =
      getViewCache<Record<string, AgentSessionUpload[]>>('agent:btwPendingImages') || {};
    const hasInitNewDraft =
      hasPersistedNewSessionDraft(loadedDrafts) ||
      Boolean(cachedAutofix[NEW_SESSION_DRAFT_KEY]) ||
      (cachedPendingUploads[NEW_SESSION_DRAFT_KEY]?.length || 0) > 0 ||
      (cachedBtwImages[NEW_SESSION_DRAFT_KEY]?.length || 0) > 0;
    const savedActive = loadLastActiveSession();
    const isValidCachedId = (cand?: string): string => {
      if (!cand) return '';
      if (cachedSessions) {
        return cachedSessions.some((s) => s.id === cand) ? cand : '';
      }
      return cand;
    };
    let initSid = '';
    let initSuppress = false;
    if (pendingAutofix) {
      initSid = '';
      initSuppress = true;
    } else if (savedActive?.mode === 'new' && hasInitNewDraft) {
      // 用户在「新对话」里写了未发送草稿，切去其他页面再回来时精准回到该草稿
      initSid = '';
      initSuppress = true;
    } else if (savedActive?.mode === 'session') {
      initSid = isValidCachedId(savedActive.id) || cachedSessions?.[0]?.id || '';
    } else if (savedActive?.mode === 'new') {
      // 用户点了「新建对话」但什么都没输入就切走页面 -> 自动丢弃空新对话，回到之前会话
      initSid = isValidCachedId(savedActive.fallbackId) || cachedSessions?.[0]?.id || '';
    } else {
      initSid = cachedSessions?.[0]?.id || '';
    }
    const lastRealSid =
      initSid ||
      (savedActive?.mode === 'session'
        ? isValidCachedId(savedActive.id)
        : savedActive?.mode === 'new'
          ? isValidCachedId(savedActive.fallbackId)
          : '') ||
      cachedSessions?.[0]?.id ||
      '';
    initBootRef.current = {
      drafts: loadedDrafts,
      draftMeta: mergedMeta,
      pendingUploads: cachedPendingUploads,
      btwPendingImages: cachedBtwImages,
      initialSessionId: initSid,
      initialSuppressAutoSelect: initSuppress,
      lastRealSessionId: lastRealSid,
    };
  }
  const initBoot = initBootRef.current;

  // Per-session isolated Quick-Launch & Autofix draft state (keyed by sessionId || '__welcome__')
  const [draftMetaBySession, setDraftMetaBySession] = useState<
    Record<string, { targetUrl?: string; instruction?: string; autofix?: AgentAutofixPayload | null }>
  >(() => initBoot.draftMeta);
  const draftMetaBySessionRef = useRef(draftMetaBySession);
  draftMetaBySessionRef.current = draftMetaBySession;
  const [selectedProfileId, setSelectedProfileId] = useState(FOLLOW_GLOBAL_VALUE);
  const [launching, setLaunching] = useState(false);
  const [is2xl, setIs2xl] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(min-width: 1536px)').matches : false
  );
  const [isCompactMobile, setIsCompactMobile] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 639px)').matches : false
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 1536px)');
    const mqSm = window.matchMedia('(max-width: 639px)');
    const onMq = () => {
      setIs2xl(mq.matches);
      setIsCompactMobile(mqSm.matches);
    };
    onMq();
    mq.addEventListener('change', onMq);
    mqSm.addEventListener('change', onMq);
    return () => {
      mq.removeEventListener('change', onMq);
      mqSm.removeEventListener('change', onMq);
    };
  }, []);

  // LLM profiles for dropdown (SWR 0ms 秒显)
  const [profiles, setProfiles] = useState<LlmProfile[]>(() => cachedProfiles || []);
  const [activeLlmId, setActiveLlmId] = useState(() => getViewCache<string>('agent:activeLlmId') || '');
  const [promotingProfile, setPromotingProfile] = useState(false);
  const [switchingPinnedModel, setSwitchingPinnedModel] = useState(false);
  const switchingPinnedModelCountRef = useRef(0);
  const [refreshingProfileModels, setRefreshingProfileModels] = useState(false);
  const [selectedModelOverride, setSelectedModelOverride] = useState('');
  const [selectedReasoningEffort, setSelectedReasoningEffort] = useState<SessionReasoningEffort>('');
  const [savingReasoningEffort, setSavingReasoningEffort] = useState(false);
  const savingReasoningEffortCountRef = useRef(0);
  const [probingReasoningKey, setProbingReasoningKey] = useState<string | null>(null);
  const autoProbedReasoningRef = useRef<Set<string>>(new Set());

  // Sessions & active session detail
  const [sessions, setSessions] = useState<AgentSessionSummary[]>(() => cachedSessions || []);
  const sessionsRef = useRef<AgentSessionSummary[]>(sessions);
  sessionsRef.current = sessions;
  const purgeDeletedSessionLocallyRef = useRef<
    ((sid: string, opts?: { notifyRemote?: boolean; fallbackSessions?: AgentSessionSummary[] }) => void) | null
  >(null);
  const [sessionsLoading, setSessionsLoading] = useState<boolean>(() => !cachedSessions);
  const [sessionSearch, setSessionSearch] = useState('');
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const renamingSessionIdRef = useRef<string | null>(null);
  renamingSessionIdRef.current = renamingSessionId;
  const [renameDraft, setRenameDraft] = useState('');
  const [renameSaving, setRenameSaving] = useState(false);
  const initialSessionId = initBoot.initialSessionId;
  const initialSessionDetail = initialSessionId ? readCachedSessionDetail(initialSessionId) : null;
  const [activeSessionId, setActiveSessionId] = useState(initialSessionId);
  const [sessionDetail, setSessionDetail] = useState<AgentSessionDetail | null>(initialSessionDetail);
  const [detailLoading, setDetailLoading] = useState(() => Boolean(initialSessionId && !initialSessionDetail));
  const [visibleBlockLimit, setVisibleBlockLimit] = useState(INITIAL_VISIBLE_BLOCKS);
  const [hasLiveStream, setHasLiveStream] = useState(false);
  const [userScrolledUp, setUserScrolledUp] = useState(false);
  const [chatViewFilter, setChatViewFilter] = useState<ChatViewFilter>('all');
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [dismissedResumeKeys, setDismissedResumeKeys] = useState<Record<string, true>>({});
  const [pastedLocalPath, setPastedLocalPath] = useState<LocalFilePathHint | null>(null);
  const [dismissedPathHint, setDismissedPathHint] = useState<string>('');
  const [sseState, setSseState] = useState<'idle' | 'connected' | 'reconnecting'>('idle');
  const [previewShot, setPreviewShot] = useState<{ url: string; title: string; historySid?: string } | null>(null);
  const isMother = meta?.edition === 'mother';
  const qviewAvailable = useQViewAvailable(isMother);
  const [textPreview, setTextPreview] = useState<{ sid: string; subpath: string; title: string; historySid?: string } | null>(null);
  const closeHistoryPreview = useCallback((sid: string) => {
    setPreviewShot((prev) => prev?.historySid === sid ? null : prev);
    setTextPreview((prev) => prev?.historySid === sid ? null : prev);
  }, []);

  const draftSessionKey = activeSessionId || NEW_SESSION_DRAFT_KEY;
  const activeDraftMeta = draftMetaBySession[draftSessionKey] || {};
  const targetUrl = activeDraftMeta.targetUrl || '';
  const instruction = activeDraftMeta.instruction || '';
  const autofixBanner = activeDraftMeta.autofix || null;

  const updateDraftMetaField = useCallback(
    (
      patch: Partial<{ targetUrl?: string; instruction?: string; autofix?: AgentAutofixPayload | null }>,
      keyOverride?: string
    ) => {
      const k = keyOverride ?? (activeSessionIdRef.current || NEW_SESSION_DRAFT_KEY);
      if (
        k === NEW_SESSION_DRAFT_KEY &&
        (patch.targetUrl?.trim() || patch.instruction?.trim() || patch.autofix)
      ) {
        suppressAutoSelectRef.current = true;
      }
      setDraftMetaBySession((prev) => {
        const merged = { ...(prev[k] || {}), ...patch };
        const hasVal = Boolean(merged.targetUrl || merged.instruction || merged.autofix);
        const rest = { ...prev };
        delete rest[k];
        if (!hasVal) {
          return k in prev ? rest : prev;
        }
        rest[k] = merged;
        return rest;
      });
    },
    []
  );

  const setTargetUrl = useCallback(
    (next: string, keyOverride?: string) => {
      updateDraftMetaField({ targetUrl: next }, keyOverride);
    },
    [updateDraftMetaField]
  );

  const setInstruction = useCallback(
    (next: string, keyOverride?: string) => {
      updateDraftMetaField({ instruction: next }, keyOverride);
    },
    [updateDraftMetaField]
  );

  const setAutofixBanner = useCallback(
    (next: AgentAutofixPayload | null, keyOverride?: string) => {
      updateDraftMetaField({ autofix: next }, keyOverride);
    },
    [updateDraftMetaField]
  );

  // Composer & actions（按 sessionId 严格隔离，跨会话不串联、跨页面不丢稿）
  const [composerBySession, setComposerBySession] = useState<Record<string, string>>(
    () => initBoot.drafts.composer
  );
  const composerBySessionRef = useRef(composerBySession);
  composerBySessionRef.current = composerBySession;
  const composerText = composerBySession[draftSessionKey] || '';
  const setComposerText = useCallback(
    (next: string | ((curr: string) => string), keyOverride?: string) => {
      const k = keyOverride ?? (activeSessionIdRef.current || NEW_SESSION_DRAFT_KEY);
      if (k === NEW_SESSION_DRAFT_KEY && typeof next === 'string' && next.trim()) {
        suppressAutoSelectRef.current = true;
      }
      setComposerBySession((prev) => {
        const curVal = prev[k] || '';
        const resolved = typeof next === 'function' ? next(curVal) : next;
        if (resolved === curVal) return prev;
        const rest = { ...prev };
        delete rest[k];
        if (!resolved) {
          return k in prev ? rest : prev;
        }
        rest[k] = resolved;
        return rest;
      });
    },
    []
  );
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashActiveIdx, setSlashActiveIdx] = useState(0);
  const slashItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const composerAnchorRef = useRef<HTMLDivElement>(null);
  const [slashPos, setSlashPos] = useState<{ left: number; bottom: number; width: number; maxHeight: number }>({
    left: 16,
    bottom: 84,
    width: 560,
    maxHeight: 320,
  });
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const [stoppingIds, setStoppingIds] = useState<Set<string>>(() => new Set());
  const [stoppingAll, setStoppingAll] = useState(false);
  const stopping = stoppingAll || stoppingIds.has(activeSessionId);
  const [busySendMode, setBusySendMode] = useState<'queue' | 'steer'>(loadBusySendMode);
  const [goalModeArmed, setGoalModeArmed] = useState(false);

  useEffect(() => {
    saveBusySendMode(busySendMode);
  }, [busySendMode]);
  const [queueActionId, setQueueActionId] = useState<string | null>(null);
  const [historyEdit, setHistoryEdit] = useState<{ sid: string; kind: 'rewind' | 'compact' } | null>(null);
  const compacting = historyEdit?.sid === activeSessionId && historyEdit.kind === 'compact';
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null);
  const [restoringCheckpointId, setRestoringCheckpointId] = useState<string | null>(null);
  const [pendingUploadsBySession, setPendingUploadsBySession] = useState<Record<string, AgentSessionUpload[]>>(
    () => initBoot.pendingUploads
  );
  const pendingUploadsBySessionRef = useRef(pendingUploadsBySession);
  pendingUploadsBySessionRef.current = pendingUploadsBySession;
  const [uploadPreviews, setUploadPreviews] = useState<Record<string, string>>({});
  const uploadPreviewsRef = useRef<Record<string, string>>({});
  const [failedDraftsBySession, setFailedDraftsBySession] = useState<Record<string, ComposerDraft[]>>(
    () => initBoot.drafts.saved || {}
  );
  const failedDraftsBySessionRef = useRef(failedDraftsBySession);
  failedDraftsBySessionRef.current = failedDraftsBySession;
  const deletedSessionIdsRef = useRef(new Set<string>());
  const uploadOwnerRef = useRef('');
  const [uploadOwner, setUploadOwner] = useState('');
  const uploadingAttachment = Boolean(uploadOwner);
  const uploadingHere = uploadOwner === draftSessionKey;
  const [composerDragOver, setComposerDragOver] = useState(false);

  // 回溯和发送失败都可能晚于下一次编辑；原文与原附件作为一份草稿保留。
  const recoverDraft = useCallback((key: string, draft: ComposerDraft) => {
    if (deletedSessionIdsRef.current.has(key)) return;
    if (composerBySessionRef.current[key] || pendingUploadsBySessionRef.current[key]?.length ||
        uploadOwnerRef.current === key) {
      setFailedDraftsBySession((prev) => ({ ...prev, [key]: [...(prev[key] || []), draft] }));
      return;
    }
    setComposerText(draft.text, key);
    if (draft.uploads.length) {
      setPendingUploadsBySession((prev) => ({ ...prev, [key]: draft.uploads }));
    }
  }, [setComposerText]);

  uploadPreviewsRef.current = uploadPreviews;

  const revokePreviewPaths = useCallback((paths: string[]) => {
    if (paths.length === 0) return;
    const snapshot = uploadPreviewsRef.current;
    const revokedUrls: string[] = [];
    for (const p of paths) {
      const url = snapshot[p];
      if (url) {
        URL.revokeObjectURL(url);
        revokedUrls.push(url);
      }
    }
    if (revokedUrls.length === 0) return;
    const nextRef = { ...snapshot };
    for (const p of paths) {
      delete nextRef[p];
    }
    uploadPreviewsRef.current = nextRef;
    setUploadPreviews((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const p of paths) {
        if (next[p]) {
          delete next[p];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    setPreviewShot((cur) => (cur && revokedUrls.includes(cur.url) ? null : cur));
  }, []);

  useEffect(() => {
    return () => {
      for (const url of Object.values(uploadPreviewsRef.current)) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  // /btw Side Question split panel & Markdown export
  const [btwOpen, setBtwOpen] = useState(false);
  const { mounted: btwMounted, closing: btwClosing } = usePresence(btwOpen, 155);
  const [btwDraftBySession, setBtwDraftBySession] = useState<Record<string, string>>(
    () => initBoot.drafts.btw
  );
  const btwDraftKey = activeSessionId || NEW_SESSION_DRAFT_KEY;
  const btwInput = btwDraftBySession[btwDraftKey] || '';
  const setBtwInput = useCallback((next: string | ((curr: string) => string), keyOverride?: string) => {
    const k = keyOverride ?? (activeSessionIdRef.current || NEW_SESSION_DRAFT_KEY);
    if (k === NEW_SESSION_DRAFT_KEY && typeof next === 'string' && next.trim()) {
      suppressAutoSelectRef.current = true;
    }
    setBtwDraftBySession((prev) => {
      const curVal = prev[k] || '';
      const resolved = typeof next === 'function' ? next(curVal) : next;
      if (resolved === curVal) return prev;
      const rest = { ...prev };
      delete rest[k];
      if (!resolved) {
        return k in prev ? rest : prev;
      }
      rest[k] = resolved;
      return rest;
    });
  }, []);
  const [btwPendingImagesBySession, setBtwPendingImagesBySession] = useState<Record<string, AgentSessionUpload[]>>(
    () => initBoot.btwPendingImages
  );
  const btwPendingImagesBySessionRef = useRef(btwPendingImagesBySession);
  btwPendingImagesBySessionRef.current = btwPendingImagesBySession;
  const [btwUploadingImage, setBtwUploadingImage] = useState(false);
  const [btwCreatingWelcome, setBtwCreatingWelcome] = useState(false);
  const [btwBusyMode, setBtwBusyMode] = useState<'queue' | 'steer'>('queue');
  const [btwQueueActionId, setBtwQueueActionId] = useState<string | null>(null);
  const [btwQueueing, setBtwQueueing] = useState(false);
  const [btwBridgingId, setBtwBridgingId] = useState<string | null>(null);
  const [btwClearing, setBtwClearing] = useState(false);
  const [btwDragOver, setBtwDragOver] = useState(false);
  const btwFileInputRef = useRef<HTMLInputElement>(null);
  type BtwStreamingDraft = {
    reqToken: number;
    id: string;
    question: string;
    images?: AgentMessageImage[];
    files?: string[];
    committedThinking: string;
    committedAnswer: string;
    thinking: string;
    thinkingConsumedLen: number;
    needsThinkingSep: boolean;
    answer: string;
    tools: SideQuestionToolExt[];
    startedAt: number;
    firstDeltaAt: number | null;
    lastUpdateAt: number;
    estTokens: number;
  };
  type BtwSessionStreamSlot = {
    reqToken: number;
    draft: BtwStreamingDraft;
    abort: AbortController;
    flushTimer: number | null;
    manualStop: boolean;
    clearing?: boolean;
  };
  const [btwStreamingBySession, setBtwStreamingBySession] = useState<Record<string, BtwStreamingDraft>>({});
  const btwStreamingBySessionRef = useRef(btwStreamingBySession);
  btwStreamingBySessionRef.current = btwStreamingBySession;
  const btwStreamsRef = useRef<Map<string, BtwSessionStreamSlot>>(new Map());
  const btwReqTokenRef = useRef(0);
  const btwStreaming = activeSessionId ? btwStreamingBySession[activeSessionId] || null : null;
  const btwSending = Boolean(btwStreaming || (!activeSessionId && btwCreatingWelcome));
  const btwScrollRef = useRef<HTMLDivElement>(null);
  const btwTextareaRef = useRef<HTMLTextAreaElement>(null);
  const btwStickBottomRef = useRef(true);
  const btwProgrammaticScrollRef = useRef(false);
  const btwProgrammaticScrollTokenRef = useRef(0);
  const btwProgrammaticScrollRafRef = useRef<number | null>(null);
  const btwLastScrollTopRef = useRef(0);
  const btwSmoothTimerRef = useRef<number | null>(null);
  const [btwShowJumpBottom, setBtwShowJumpBottom] = useState(false);
  // Phase 1: per-session permission mode, live tool tail & pending-approval jump
  const [draftPermissionMode, setDraftPermissionMode] = useState<AgentPermissionMode>('standard');
  const draftPermissionModeRef = useRef<AgentPermissionMode>('standard');
  draftPermissionModeRef.current = draftPermissionMode;
  const defaultPermissionModeRef = useRef<AgentPermissionMode>('standard');
  const draftPermissionTouchedRef = useRef(false);
  const isAwaitingApprovalRef = useRef(false);
  const [togglingPermissionMode, setTogglingPermissionMode] = useState(false);
  const [approvingAll, setApprovingAll] = useState(false);
  const approvalCycleIdxRef = useRef(0);
  const [toolTailBySession, setToolTailBySession] = useState<Record<string, AgentToolTailState>>({});
  const [toolTailCollapsedBySession, setToolTailCollapsedBySession] = useState<Record<string, boolean>>({});
  const updateToolTail = useCallback(
    (sid: string, toolName: string, lines: string[], elapsedS?: number, append = false) => {
      if (!sid) return;
      setToolTailBySession((prev) => {
        const cur = prev[sid];
        const mergedLines = append && cur && cur.tool_name === toolName
          ? [...cur.lines, ...lines].slice(-80)
          : lines.slice(-80);
        return {
          ...prev,
          [sid]: {
            tool_name: toolName || cur?.tool_name || 'tool',
            lines: mergedLines,
            elapsed_s: elapsedS ?? cur?.elapsed_s,
            updated_at: Date.now(),
          },
        };
      });
    },
    []
  );
  const clearToolTail = useCallback((sid: string) => {
    if (!sid) return;
    setToolTailBySession((prev) => {
      if (!(sid in prev)) return prev;
      const next = { ...prev };
      delete next[sid];
      return next;
    });
  }, []);
  const [exportingMd, setExportingMd] = useState(false);
  const [copyingMd, setCopyingMd] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);
  const copiedMdTimerRef = useRef<number | null>(null);
  const [sessionFilter, setSessionFilter] = useState<'all' | 'passed' | 'active' | 'pending' | 'archived'>('all');
  const [sessionSort, setSessionSort] = useState<'updated_at' | 'active_first' | 'steps' | 'tokens' | 'created_at'>('updated_at');
  const [rewindArmedId, setRewindArmedId] = useState<string | null>(null);
  const [copiedSessionId, setCopiedSessionId] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const outlineRef = useRef<HTMLDivElement | null>(null);
  const outlineMenuRef = useRef<HTMLDivElement | null>(null);
  const [outlinePos, setOutlinePos] = useState<{ top: number; left: number; ready: boolean }>({
    top: 0,
    left: 0,
    ready: false,
  });
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [importModalState, setImportModalState] = useState<{ open: boolean; text: string; filename: string }>({
    open: false,
    text: '',
    filename: '',
  });
  const [notifyEnabled, setNotifyEnabled] = useState<boolean>(() => loadAgentNotifyPref());
  const notifyEnabledRef = useRef(notifyEnabled);
  notifyEnabledRef.current = notifyEnabled;
  const prevNotifyStatusRef = useRef<{ sid: string; status: string }>({ sid: '', status: '' });
  const [headerMoreOpen, setHeaderMoreOpen] = useState(false);
  const [showSessionList, setShowSessionList] = useState(false);
  const headerMoreRef = useRef<HTMLDivElement | null>(null);
  const headerMoreMenuRef = useRef<HTMLDivElement | null>(null);
  const [headerMorePos, setHeaderMorePos] = useState<{ top: number; left: number; ready: boolean }>({
    top: 0,
    left: 0,
    ready: false,
  });

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'rh:agent:notify_enabled') {
        setNotifyEnabled(loadAgentNotifyPref());
      }
    };
    const onNotifyPrefChanged = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      setNotifyEnabled(typeof detail === 'boolean' ? detail : loadAgentNotifyPref());
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(NOTIFY_PREF_EVENT, onNotifyPrefChanged);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(NOTIFY_PREF_EVENT, onNotifyPrefChanged);
    };
  }, []);

  useOverlayEscape(headerMoreOpen, () => setHeaderMoreOpen(false));
  useOverlayEscape(showSessionList, () => setShowSessionList(false));
  useOverlayEscape(outlineOpen, () => setOutlineOpen(false));
  useEffect(() => {
    setHeaderMoreOpen(false);
    setOutlineOpen(false);
    setRewindArmedId(null);
    setCopiedSessionId(false);
  }, [activeSessionId]);
  useEffect(() => {
    if (!rewindArmedId) return;
    const timer = window.setTimeout(() => setRewindArmedId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [rewindArmedId]);
  useEffect(() => {
    if (!outlineOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (outlineRef.current?.contains(target) || outlineMenuRef.current?.contains(target)) {
        return;
      }
      setOutlineOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('pointerdown', onDown);
    };
  }, [outlineOpen]);
  useLayoutEffect(() => {
    if (!outlineOpen) {
      setOutlinePos((p) => (p.ready ? { ...p, ready: false } : p));
      return;
    }
    const updatePos = () => {
      const trigger = outlineRef.current;
      const menu = outlineMenuRef.current;
      if (!trigger) return;
      const tr = trigger.getBoundingClientRect();
      const vw = window.visualViewport?.width ?? window.innerWidth;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const menuW = menu?.offsetWidth || 300;
      const menuH = menu?.offsetHeight || 320;
      const margin = 8;
      const gap = 6;
      const left = Math.max(margin, Math.min(tr.right - menuW, vw - menuW - margin));
      const spaceBelow = vh - tr.bottom - margin;
      const top =
        spaceBelow >= menuH + gap
          ? tr.bottom + gap
          : Math.max(margin, tr.top - menuH - gap);
      setOutlinePos({ top, left, ready: true });
    };
    updatePos();
    const vv = window.visualViewport;
    window.addEventListener('resize', updatePos);
    vv?.addEventListener('resize', updatePos);
    return () => {
      window.removeEventListener('resize', updatePos);
      vv?.removeEventListener('resize', updatePos);
    };
  }, [outlineOpen]);
  useEffect(() => {
    if (!headerMoreOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (headerMoreRef.current?.contains(target) || headerMoreMenuRef.current?.contains(target)) {
        return;
      }
      setHeaderMoreOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('pointerdown', onDown);
    };
  }, [headerMoreOpen]);

  useLayoutEffect(() => {
    if (!headerMoreOpen) {
      setHeaderMorePos((p) => (p.ready ? { ...p, ready: false } : p));
      return;
    }
    const updatePos = () => {
      const trigger = headerMoreRef.current;
      const menu = headerMoreMenuRef.current;
      if (!trigger) return;
      const tr = trigger.getBoundingClientRect();
      const vw = window.visualViewport?.width ?? window.innerWidth;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const menuW = menu?.offsetWidth || 240;
      const menuH = menu?.offsetHeight || 260;
      const margin = 8;
      const gap = 6;
      const left = Math.max(margin, Math.min(tr.right - menuW, vw - menuW - margin));
      const spaceBelow = vh - tr.bottom - margin;
      const top =
        spaceBelow >= menuH + gap
          ? tr.bottom + gap
          : Math.max(margin, tr.top - menuH - gap);
      setHeaderMorePos({ top, left, ready: true });
    };
    updatePos();
    const vv = window.visualViewport;
    window.addEventListener('resize', updatePos);
    vv?.addEventListener('resize', updatePos);
    return () => {
      window.removeEventListener('resize', updatePos);
      vv?.removeEventListener('resize', updatePos);
    };
  }, [headerMoreOpen]);

  const clearBtwFlushTimerForSession = useCallback((sid: string) => {
    const slot = btwStreamsRef.current.get(sid);
    if (slot && slot.flushTimer !== null) {
      window.clearTimeout(slot.flushTimer);
      slot.flushTimer = null;
    }
  }, []);

  const setBtwStreamingSlot = useCallback((sid: string, draft: BtwStreamingDraft | null) => {
    setBtwStreamingBySession((prev) => {
      if (!draft) {
        if (!(sid in prev)) return prev;
        const next = { ...prev };
        delete next[sid];
        return next;
      }
      return { ...prev, [sid]: { ...draft } };
    });
  }, []);

  const scheduleBtwStreamFlushForSession = useCallback(
    (sid: string, reqToken: number) => {
      const slot = btwStreamsRef.current.get(sid);
      if (!slot || slot.reqToken !== reqToken || slot.flushTimer !== null) return;
      slot.flushTimer = window.setTimeout(() => {
        const cur = btwStreamsRef.current.get(sid);
        if (!cur || cur.reqToken !== reqToken) return;
        cur.flushTimer = null;
        setBtwStreamingSlot(sid, cur.draft);
      }, 65);
    },
    [setBtwStreamingSlot]
  );

  const reconcileBtwStreamOnServerItem = useCallback(
    (sid: string, sqId: string, sqQuestion: string, sqImgSig: string) => {
      const slot = btwStreamsRef.current.get(sid);
      if (!slot) {
        const curDraft = btwStreamingBySessionRef.current[sid];
        if (curDraft && curDraft.reqToken === -1) {
          setBtwStreamingSlot(sid, null);
        }
        return;
      }
      const curStream = slot.draft;
      const curStreamQ = curStream.question.trim();
      const curStreamImgSig = imageListSignature(curStream.images);
      const matched =
        (sqId && curStream.id === sqId) ||
        (!curStream.id &&
          (sqQuestion || sqImgSig) &&
          curStreamImgSig === sqImgSig &&
          (curStreamQ === sqQuestion || (!curStreamQ && Boolean(sqImgSig))) &&
          slot.manualStop);
      if (matched) {
        clearBtwFlushTimerForSession(sid);
        btwStreamsRef.current.delete(sid);
        setBtwStreamingSlot(sid, null);
      }
    },
    [clearBtwFlushTimerForSession, setBtwStreamingSlot]
  );

  const handleBtwStatusEvent = useCallback(
    (sid: string, running: boolean, ev?: Record<string, unknown>) => {
      if (!sid) return;
      if (running) {
        if (btwStreamsRef.current.has(sid)) return;
        const now = performance.now();
        const evFiles = normalizeBtwFileNames(ev?.files);
        const evImages = normalizeMessageImages(ev?.images, sid);
        setBtwStreamingSlot(sid, {
          reqToken: -1,
          id: String(ev?.item_id || ev?.id || ''),
          question: String(ev?.question || '').trim(),
          ...(evImages && evImages.length > 0 ? { images: evImages } : {}),
          ...(evFiles.length > 0 ? { files: evFiles } : {}),
          committedThinking: '',
          committedAnswer: '',
          thinking: '',
          thinkingConsumedLen: 0,
          needsThinkingSep: false,
          answer: '',
          tools: [],
          startedAt: now,
          firstDeltaAt: null,
          lastUpdateAt: now,
          estTokens: 0,
        });
      } else if (!btwStreamsRef.current.has(sid)) {
        setBtwStreamingSlot(sid, null);
      }
    },
    [setBtwStreamingSlot]
  );

  const handleBtwClearedEvent = useCallback(
    (sid: string) => {
      if (!sid) return;
      const slot = btwStreamsRef.current.get(sid);
      if (slot) {
        slot.clearing = true;
        slot.manualStop = true;
        slot.abort.abort();
        clearBtwFlushTimerForSession(sid);
        btwStreamsRef.current.delete(sid);
      }
      setBtwStreamingSlot(sid, null);
    },
    [clearBtwFlushTimerForSession, setBtwStreamingSlot]
  );

  useEffect(() => {
    return () => {
      for (const slot of btwStreamsRef.current.values()) {
        if (slot.flushTimer !== null) window.clearTimeout(slot.flushTimer);
        slot.abort.abort();
      }
      btwStreamsRef.current.clear();
      if (btwSmoothTimerRef.current !== null) {
        window.clearTimeout(btwSmoothTimerRef.current);
        btwSmoothTimerRef.current = null;
      }
      if (btwProgrammaticScrollRafRef.current !== null) {
        window.cancelAnimationFrame(btwProgrammaticScrollRafRef.current);
        btwProgrammaticScrollRafRef.current = null;
      }
      if (copiedMdTimerRef.current !== null) {
        window.clearTimeout(copiedMdTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setCopiedMd(false);
    if (copiedMdTimerRef.current !== null) {
      window.clearTimeout(copiedMdTimerRef.current);
      copiedMdTimerRef.current = null;
    }
    // 切换会话时绝不中断在途 /btw 流，保持后台无缝续流并在切回时恢复
    btwStickBottomRef.current = true;
    setBtwShowJumpBottom(false);
  }, [activeSessionId]);

  const scrollBtwToBottom = useCallback((instant = false) => {
    const el = btwScrollRef.current;
    if (!el || !btwStickBottomRef.current) return;
    if (btwSmoothTimerRef.current !== null) {
      window.clearTimeout(btwSmoothTimerRef.current);
      btwSmoothTimerRef.current = null;
    }
    if (btwProgrammaticScrollRafRef.current !== null) {
      window.cancelAnimationFrame(btwProgrammaticScrollRafRef.current);
      btwProgrammaticScrollRafRef.current = null;
    }
    setBtwShowJumpBottom(false);
    if (instant) {
      if (el.scrollHeight - el.scrollTop - el.clientHeight <= 1) return;
      const token = ++btwProgrammaticScrollTokenRef.current;
      btwProgrammaticScrollRef.current = true;
      el.scrollTop = el.scrollHeight;
      btwLastScrollTopRef.current = el.scrollTop;
      btwProgrammaticScrollRafRef.current = window.requestAnimationFrame(() => {
        btwProgrammaticScrollRafRef.current = window.requestAnimationFrame(() => {
          btwProgrammaticScrollRafRef.current = null;
          if (btwProgrammaticScrollTokenRef.current === token) {
            btwProgrammaticScrollRef.current = false;
          }
        });
      });
    } else {
      const token = ++btwProgrammaticScrollTokenRef.current;
      btwProgrammaticScrollRef.current = true;
      const finish = () => {
        if (btwSmoothTimerRef.current !== null) {
          window.clearTimeout(btwSmoothTimerRef.current);
          btwSmoothTimerRef.current = null;
        }
        el.removeEventListener('scrollend', finish);
        if (btwProgrammaticScrollTokenRef.current === token) {
          btwLastScrollTopRef.current = el.scrollTop;
          btwProgrammaticScrollRef.current = false;
        }
      };
      el.addEventListener('scrollend', finish, { once: true });
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      btwSmoothTimerRef.current = window.setTimeout(finish, 900);
    }
  }, []);

  useEffect(() => {
    if (btwOpen) {
      btwStickBottomRef.current = true;
      setBtwShowJumpBottom(false);
      window.requestAnimationFrame(() => scrollBtwToBottom(true));
    } else {
      setBtwShowJumpBottom(false);
    }
  }, [btwOpen, scrollBtwToBottom]);

  useLayoutEffect(() => {
    if (!btwOpen) return;
    scrollBtwToBottom(true);
  }, [
    btwOpen,
    activeSessionId,
    btwStreaming?.answer,
    btwStreaming?.thinking,
    btwStreaming?.tools?.length,
    btwStreaming?.lastUpdateAt,
    sessionDetail?.side_questions?.length,
    sessionDetail?.side_questions,
    scrollBtwToBottom,
  ]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollContentRef = useRef<HTMLDivElement>(null);
  const touchStartYRef = useRef<number | null>(null);
  const stickBottomRef = useRef(true);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const handleEditUserMessage = useCallback(
    (rawContent: string) => {
      const nextDraft = buildEditedUserDraft(rawContent, isEn);
      if (!nextDraft) return;
      setComposerText(nextDraft);
      setSlashDismissed(false);
      window.requestAnimationFrame(() => {
        const el = composerRef.current;
        if (!el) return;
        el.focus();
        const endPos = el.value.length;
        el.setSelectionRange(endPos, endPos);
      });
    },
    [isEn]
  );
  const renameCancelledRef = useRef(false);
  const renameSavingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingPathConvertRef = useRef<{ key: string; path: string; basename: string } | null>(null);
  const sideClearGenBySessionRef = useRef<Map<string, number>>(new Map());
  const sideClearedEventCountBySessionRef = useRef<Map<string, number>>(new Map());
  const verifyingMissingSessionRef = useRef<Set<string>>(new Set());
  const sseStateRef = useRef<'idle' | 'connected' | 'reconnecting'>('idle');
  const activeSessionIdRef = useRef(initialSessionId);
  const selectedProfileIdRef = useRef(selectedProfileId);
  selectedProfileIdRef.current = selectedProfileId;
  const selectedModelOverrideRef = useRef(selectedModelOverride);
  selectedModelOverrideRef.current = selectedModelOverride;
  const selectedReasoningEffortRef = useRef(selectedReasoningEffort);
  selectedReasoningEffortRef.current = selectedReasoningEffort;
  const sessionLlmPatchQueueRef = useRef<ReturnType<
    typeof createSessionLlmPatchQueue<
      { profileId: string; model: string; reasoningEffort: SessionReasoningEffort },
      { llm_profile_id?: string; llm_model?: string; llm_reasoning_effort?: string }
    >
  > | null>(null);
  if (!sessionLlmPatchQueueRef.current) {
    sessionLlmPatchQueueRef.current = createSessionLlmPatchQueue(
      (sid, payload) =>
        apiFetch(`/api/agent/sessions/${encodeURIComponent(sid)}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        })
    );
  }
  const sessionDetailRef = useRef(sessionDetail);
  sessionDetailRef.current = sessionDetail;
  const detailCacheRef = useRef<Record<string, AgentSessionDetail>>(
    initialSessionDetail?.id ? { [initialSessionDetail.id]: initialSessionDetail } : {}
  );
  const detailFetchSeqRef = useRef(0);
  const inFlightDetailReqRef = useRef<{ sid: string; reqId: number } | null>(null);
  const rewindFloorRef = useRef(getViewCache<Map<string, number>>('agent:rewindFloors') ?? new Map<string, number>());
  const listFetchSeqRef = useRef(0);
  const prefetchInFlightRef = useRef(new Map<string, {
    startedAt: number;
    lastSend: number | undefined;
    llmEpoch?: number;
    request: Promise<AgentSessionDetail | { session: AgentSessionDetail }>;
  }>());
  const prevScrolledSessionRef = useRef('');
  const instantScrollPendingRef = useRef(true);
  const programmaticScrollRef = useRef(false);
  const programmaticScrollTokenRef = useRef(0);
  const programmaticScrollRafRef = useRef<number | null>(null);
  const lastScrollTopRef = useRef(0);
  const lastComposerClientHRef = useRef<number | null>(null);
  const smoothScrollCleanupRef = useRef<(() => void) | null>(null);
  const scrollWindowStartRef = useRef<{ key: string; start: number; pinned: boolean }>({
    key: '',
    start: 0,
    pinned: false,
  });
  const [, setWindowReclaimTick] = useState(0);
  const prependAnchorRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
  const skipNextDetailLoadRef = useRef('');
  const suppressAutoSelectRef = useRef<boolean>(initBoot.initialSuppressAutoSelect);
  const lastRealSessionIdRef = useRef<string>(initBoot.lastRealSessionId);
  const lastSessionCreateTsRef = useRef<number>(0);
  const lastSeqRef = useRef<number>(-1);
  const isBusyRef = useRef(false);
  const activeStatusRef = useRef<string>('idle');
  const stoppedGuardRef = useRef<{ sessionId: string; ts: number } | null>(null);
  const stoppedIdsGuardRef = useRef<Map<string, number>>(new Map());
  const lastUserSendTsRef = useRef<Map<string, number>>(new Map());
  const isStopGuarded = useCallback((sid: string): boolean => {
    const guard = stoppedGuardRef.current;
    if (!guard || guard.sessionId !== sid) return false;
    if (Date.now() - guard.ts < 5000) return true;
    stoppedGuardRef.current = null;
    return false;
  }, []);
  const visibleBlockLimitRef = useRef<number>(INITIAL_VISIBLE_BLOCKS);
  const reclaimTimerRef = useRef<number | null>(null);
  const smoothScrollTimerRef = useRef<number | null>(null);
  const reconnectSseRef = useRef<(() => void) | null>(null);
  const flushOnDetailRef = useRef<(() => void) | null>(null);

  const liveStreamStoreRef = useRef<LiveStreamStore | null>(null);
  if (!liveStreamStoreRef.current) {
    liveStreamStoreRef.current = createLiveStreamStore((active) => {
      setHasLiveStream(active);
    });
  }
  const liveStreamStore = liveStreamStoreRef.current;

  const resetLiveStreamTracking = useCallback(() => {
    liveStreamStore.reset();
  }, [liveStreamStore]);

  const cancelReclaimTimer = useCallback(() => {
    if (reclaimTimerRef.current !== null) {
      window.clearTimeout(reclaimTimerRef.current);
      reclaimTimerRef.current = null;
    }
  }, []);

  const scheduleReclaimIfAtBottom = useCallback(() => {
    cancelReclaimTimer();
    if (!stickBottomRef.current) return;
    if (visibleBlockLimitRef.current <= RECLAIM_VISIBLE_BLOCKS && !scrollWindowStartRef.current.pinned) return;
    reclaimTimerRef.current = window.setTimeout(() => {
      reclaimTimerRef.current = null;
      const el = scrollContainerRef.current;
      const trulyAtBottom = el ? el.scrollHeight - el.scrollTop - el.clientHeight <= 12 : false;
      const needTrimLimit = visibleBlockLimitRef.current > RECLAIM_VISIBLE_BLOCKS;
      const needReleasePin = scrollWindowStartRef.current.pinned;
      if (stickBottomRef.current && trulyAtBottom && (needTrimLimit || needReleasePin)) {
        scrollWindowStartRef.current = { ...scrollWindowStartRef.current, pinned: false };
        instantScrollPendingRef.current = true;
        if (needTrimLimit) {
          setVisibleBlockLimit(RECLAIM_VISIBLE_BLOCKS);
        } else {
          setWindowReclaimTick((v) => v + 1);
        }
      }
    }, 2200);
  }, [cancelReclaimTimer]);

  useEffect(() => {
    return () => {
      cancelReclaimTimer();
      smoothScrollCleanupRef.current?.();
      smoothScrollCleanupRef.current = null;
      if (smoothScrollTimerRef.current !== null) {
        window.clearTimeout(smoothScrollTimerRef.current);
        smoothScrollTimerRef.current = null;
      }
      if (programmaticScrollRafRef.current !== null) {
        window.cancelAnimationFrame(programmaticScrollRafRef.current);
        programmaticScrollRafRef.current = null;
      }
      liveStreamStore.dispose();
    };
  }, [cancelReclaimTimer, liveStreamStore]);

  sseStateRef.current = sseState;
  activeSessionIdRef.current = activeSessionId;
  visibleBlockLimitRef.current = visibleBlockLimit;

  useOverlayEscape(btwOpen, () => setBtwOpen(false));

  // 持久保存每会话草稿（主输入框、/btw 旁路输入框、快速直跑栏）及待发附件缓存，切页与刷新均不丢失
  // 持久保存每会话草稿（250ms 防抖避免每次按键同步序列化落盘，卸载时立即 flush 保证不丢稿）
  const draftPersistPayloadRef = useRef<{
    composer: Record<string, string>;
    btw: Record<string, string>;
    meta: Record<string, { targetUrl?: string; instruction?: string }>;
    saved: Record<string, ComposerDraft[]>;
    uploads: Record<string, AgentSessionUpload[]>;
    autofix: Record<string, AgentAutofixPayload | null>;
  } | null>(null);
  useEffect(() => {
    const metaToPersist: Record<string, { targetUrl?: string; instruction?: string }> = {};
    const autofixMap: Record<string, AgentAutofixPayload | null> = {};
    for (const [k, v] of Object.entries(draftMetaBySession)) {
      if (!v) continue;
      const u = v.targetUrl || '';
      const inst = v.instruction || '';
      if (u || inst) {
        metaToPersist[k] = { ...(u ? { targetUrl: u } : {}), ...(inst ? { instruction: inst } : {}) };
      }
      if (v.autofix) {
        autofixMap[k] = v.autofix;
      }
    }
    const payload = {
      composer: composerBySession,
      btw: btwDraftBySession,
      meta: metaToPersist,
      saved: failedDraftsBySession,
      uploads: pendingUploadsBySession,
      autofix: autofixMap,
    };
    draftPersistPayloadRef.current = payload;
    const timer = window.setTimeout(() => {
      draftPersistPayloadRef.current = null;
      saveAgentDrafts({
        composer: payload.composer,
        btw: payload.btw,
        meta: payload.meta,
        saved: payload.saved,
        uploads: payload.uploads,
      });
      setViewCache('agent:autofixBySession', payload.autofix);
    }, 250);
    return () => {
      window.clearTimeout(timer);
    };
  }, [composerBySession, btwDraftBySession, draftMetaBySession, failedDraftsBySession, pendingUploadsBySession]);

  useEffect(() => {
    const flushPendingDrafts = () => {
      const pending = draftPersistPayloadRef.current;
      if (!pending) return;
      draftPersistPayloadRef.current = null;
      saveAgentDrafts({
        composer: pending.composer,
        btw: pending.btw,
        meta: pending.meta,
        saved: pending.saved,
        uploads: pending.uploads,
      });
      setViewCache('agent:autofixBySession', pending.autofix);
    };
    window.addEventListener('pagehide', flushPendingDrafts);
    window.addEventListener('beforeunload', flushPendingDrafts);
    return () => {
      window.removeEventListener('pagehide', flushPendingDrafts);
      window.removeEventListener('beforeunload', flushPendingDrafts);
      flushPendingDrafts();
    };
  }, []);

  useEffect(() => {
    setViewCache('agent:btwPendingImages', btwPendingImagesBySession);
  }, [btwPendingImagesBySession]);

  useEffect(() => {
    if (activeSessionId) {
      lastRealSessionIdRef.current = activeSessionId;
      saveLastActiveSession({ mode: 'session', id: activeSessionId });
    } else {
      saveLastActiveSession({
        mode: 'new',
        fallbackId: lastRealSessionIdRef.current || undefined,
      });
    }
    // 切换会话时收起斜杠命令浮层，避免切回以 / 开头的草稿时意外弹窗遮挡
    setSlashDismissed(true);
    setPastedLocalPath(null);
    setDismissedPathHint('');
    pendingPathConvertRef.current = null;
  }, [activeSessionId]);

  useEffect(() => {
    const inputEl = fileInputRef.current;
    if (!inputEl) return;
    const onCancel = () => {
      pendingPathConvertRef.current = null;
    };
    inputEl.addEventListener('cancel', onCancel);
    return () => {
      inputEl.removeEventListener('cancel', onCancel);
    };
  }, []);

  useEffect(() => {
    if (pastedLocalPath && !composerText.includes(pastedLocalPath.path)) {
      setPastedLocalPath(null);
    }
  }, [composerText, pastedLocalPath]);

  useEffect(() => {
    if (renamingSessionId) {
      const el = renameInputRef.current;
      if (el) {
        el.focus();
        el.select();
      }
    }
  }, [renamingSessionId]);

  const loadProfiles = useCallback(async () => {
    try {
      const res = await apiFetch<LlmProfilesResponse>('/api/llm/profiles');
      const list = res.profiles || [];
      setProfiles(list);
      const act = res.active_id || res.active_profile_id || list.find((p) => p.active || p.is_active)?.id || '';
      setActiveLlmId(act);
      setViewCache('agent:profiles', list);
      setViewCache('agent:activeLlmId', act);
    } catch {
      // backend may not be configured yet
    }
  }, []);

  const verifySessionStillExists = useCallback(async (sid: string) => {
    if (!sid || deletedSessionIdsRef.current.has(sid) || verifyingMissingSessionRef.current.has(sid)) return;
    if (activeSessionIdRef.current !== sid) return;
    verifyingMissingSessionRef.current.add(sid);
    try {
      await apiFetch<AgentSessionDetail | { session: AgentSessionDetail }>(
        `/api/agent/sessions/${encodeURIComponent(sid)}`,
        { skipAuthRedirect: true }
      );
    } catch (err) {
      // 仅单会话查询明确 404 且用户仍停留在同一会话时才执行破坏性清理；200 / 网络错误 / 5xx / 已切走均保留草稿
      if (
        err instanceof ApiError &&
        err.status === 404 &&
        activeSessionIdRef.current === sid &&
        !deletedSessionIdsRef.current.has(sid)
      ) {
        purgeDeletedSessionLocallyRef.current?.(sid, { notifyRemote: true });
      }
    } finally {
      verifyingMissingSessionRef.current.delete(sid);
    }
  }, []);

  const loadSessions = useCallback(async (selectFirstIfEmpty = false) => {
    const reqStartedAt = Date.now();
    const requestSeq = ++listFetchSeqRef.current;
    try {
      const res = await apiFetch<AgentSessionSummary[] | { sessions: AgentSessionSummary[] }>('/api/agent/sessions');
      if (requestSeq !== listFetchSeqRef.current) return;
      const rawList = Array.isArray(res)
        ? res
        : res && typeof res === 'object' && Array.isArray(res.sessions)
          ? res.sessions
          : null;
      if (!rawList) return;
      const list = rawList.filter((row) => row?.id && !deletedSessionIdsRef.current.has(row.id));
      const staleIds = new Set<string>();
      for (const row of list) {
        const stopTs = stoppedIdsGuardRef.current.get(row.id) ?? 0;
        if (reqStartedAt < Math.max(stopTs, lastUserSendTsRef.current.get(row.id) ?? 0)) {
          staleIds.add(row.id);
        } else if (stopTs) stoppedIdsGuardRef.current.delete(row.id);
      }
      const existingBefore = new Map(sessionsRef.current.map((s) => [s.id, s]));
      const mergedList = list.map((s) => {
        const previous = existingBefore.get(s.id);
        return previous && staleIds.has(s.id) ? previous : mergeSessionListItem(previous, s);
      });
      sessionsRef.current = mergedList;
      setViewCache('agent:sessions', mergedList);
      setSessions((prev) => {
        const existing = new Map(prev.map((s) => [s.id, s]));
        const merged = list.map((s) => {
          const previous = existing.get(s.id);
          return previous && staleIds.has(s.id) ? previous : mergeSessionListItem(previous, s);
        });
        sessionsRef.current = merged;
        setViewCache('agent:sessions', merged);
        return merged;
      });
      const curSid = activeSessionIdRef.current;
      if (!curSid) {
        if (!suppressAutoSelectRef.current && selectFirstIfEmpty && list[0]?.id) {
          activeSessionIdRef.current = list[0].id;
          setActiveSessionId(list[0].id);
        }
      } else if (
        !list.some((s) => s.id === curSid) &&
        reqStartedAt >= lastSessionCreateTsRef.current &&
        !deletedSessionIdsRef.current.has(curSid)
      ) {
        // /api/agent/sessions 有 LIMIT 200 截断，缺席不等于已删除；先发单会话探活确认 404 再清理
        void verifySessionStillExists(curSid);
      }
    } catch {
      // ignore initial load error
    } finally {
      if (requestSeq === listFetchSeqRef.current) setSessionsLoading(false);
    }
  }, [verifySessionStillExists]);

  const getCachedDetail = useCallback((sid: string): AgentSessionDetail | null => {
    if (!sid) return null;
    return detailCacheRef.current[sid] || readCachedSessionDetail(sid);
  }, []);

  const cacheDetail = useCallback((detail: AgentSessionDetail | null | undefined) => {
    if (!detail?.id || rewindFloorRef.current.has(detail.id)) return;
    detailCacheRef.current[detail.id] = detail;
    writeCachedSessionDetail(detail);
  }, []);

  const prefetchSessionDetail = useCallback(
    (sid: string) => {
      if (!sid || sid === activeSessionIdRef.current || rewindFloorRef.current.has(sid)) return;
      if (detailCacheRef.current[sid] || readCachedSessionDetail(sid)) return;
      if (prefetchInFlightRef.current.has(sid)) return;
      const pending = {
        startedAt: Date.now(),
        lastSend: lastUserSendTsRef.current.get(sid),
        llmEpoch: sessionLlmPatchQueueRef.current?.currentEpoch?.(sid) ?? 0,
        request: apiFetch<AgentSessionDetail | { session: AgentSessionDetail }>(
          `/api/agent/sessions/${encodeURIComponent(sid)}`
        ),
      };
      prefetchInFlightRef.current.set(sid, pending);
      void pending.request
        .then((res) => {
          if (prefetchInFlightRef.current.get(sid) !== pending || lastUserSendTsRef.current.get(sid) !== pending.lastSend) return;
          const detail = ('session' in res && res.session ? res.session : res) as AgentSessionDetail;
          if (detail?.id === sid && activeSessionIdRef.current !== sid && !rewindFloorRef.current.has(sid) &&
              !deletedSessionIdsRef.current.has(sid) && !detailCacheRef.current[sid]) {
            const llmOverride = sessionLlmPatchQueueRef.current?.getStaleDetailOverride?.(sid, pending.llmEpoch);
            cacheDetail(
              llmOverride
                ? {
                    ...detail,
                    llm_profile_id: llmOverride.profileId,
                    llm_model: llmOverride.model,
                    llm_reasoning_effort: llmOverride.reasoningEffort,
                  }
                : detail
            );
          }
        })
        .catch(() => {})
        .finally(() => {
          if (prefetchInFlightRef.current.get(sid) === pending) prefetchInFlightRef.current.delete(sid);
        });
    },
    [cacheDetail]
  );

  const loadSessionDetail = useCallback(async (sid: string, silent = false) => {
    if (!sid) {
      setSessionDetail(null);
      setDetailLoading(false);
      return;
    }
    const reqId = ++detailFetchSeqRef.current;
    if (!silent) {
      inFlightDetailReqRef.current = { sid, reqId };
    }
    // 点击接手同一份在途响应；回溯、发送、停止和后台刷新必须使用新快照。
    const pending = prefetchInFlightRef.current.get(sid);
    prefetchInFlightRef.current.delete(sid);
    const shared = pending && !silent && !rewindFloorRef.current.has(sid) && !isStopGuarded(sid) &&
      !deletedSessionIdsRef.current.has(sid) && pending.lastSend === lastUserSendTsRef.current.get(sid)
      ? pending : null;
    const reqStartedAt = shared?.startedAt ?? Date.now();
    const llmEpochAtStart = shared?.llmEpoch ?? sessionLlmPatchQueueRef.current?.currentEpoch?.(sid) ?? 0;
    const seqAtStart = lastSeqRef.current;
    if (!silent) setDetailLoading(true);
    try {
      const readDetail = () => apiFetch<AgentSessionDetail | { session: AgentSessionDetail }>(
        `/api/agent/sessions/${encodeURIComponent(sid)}`
      );
      const res = await (shared?.request ?? readDetail()).catch((error) => {
        const transient = error instanceof ApiError ? error.status >= 500 : error instanceof TypeError;
        if (!transient || silent || detailCacheRef.current[sid] || activeSessionIdRef.current !== sid ||
            reqId !== detailFetchSeqRef.current) throw error;
        return readDetail();
      });
      const rawDetail = ('session' in res && res.session ? res.session : res) as AgentSessionDetail;
      if (activeSessionIdRef.current !== sid || deletedSessionIdsRef.current.has(sid) || reqId !== detailFetchSeqRef.current ||
          reqStartedAt < (lastUserSendTsRef.current.get(sid) ?? 0)) {
        return;
      }
      if (rawDetail?.id !== sid || !Array.isArray(rawDetail.messages)) {
        throw new Error(tr('会话详情不完整或标识不匹配', 'Incomplete session or ID mismatch'));
      }
      // 最低序号按会话保留。重试、重新选中或跨页面返回时仍须拒绝回溯之前的详情。
      const rewindSeq = rewindFloorRef.current.get(sid);
      if (rewindSeq !== undefined && (!Number.isSafeInteger(rawDetail.last_seq) || (rawDetail.last_seq ?? -1) < rewindSeq)) {
        throw new Error(tr('回溯后的会话记录尚未同步', 'Rewound session history is not yet available'));
      }
      const cached = detailCacheRef.current[sid];
      if (cached && latestSession(cached, rawDetail) !== rawDetail) {
        const serverStatus = String(rawDetail.status || '').toLowerCase();
        const serverError = String(rawDetail.error || '').trim() || String(rawDetail.last_error || '').trim();
        const cachedError = String(cached.error || '').trim() || String(cached.last_error || '').trim();
        const cachedAt = Date.parse(String(cached.updated_at || ''));
        const serverAt = Date.parse(String(rawDetail.updated_at || ''));
        const serverIsNewer = !Number.isFinite(cachedAt) || !Number.isFinite(serverAt) || serverAt >= cachedAt;
        if ((serverStatus === 'running' || serverStatus === 'waiting_approval') && !serverError && cachedError && serverIsNewer) {
          const repaired = {
            ...cached,
            status: rawDetail.status,
            error: '',
            last_error: '',
            ...(rawDetail.updated_at ? { updated_at: rawDetail.updated_at } : {}),
          };
          cacheDetail(repaired);
          setSessionDetail((prev) => (prev?.id === sid ? { ...prev, ...repaired } : prev));
        }
        return;
      }
      const guard = stoppedGuardRef.current;
      const serverBusy = rawDetail?.status === 'running' || rawDetail?.status === 'waiting_approval';
      // 只忽略停止前发出的旧查询。不能消费新一轮序号却把它强行改成已停止。
      if (guard?.sessionId === sid) {
        if (serverBusy && reqStartedAt < guard.ts) return;
        if (rawDetail.status !== 'stopped') stoppedGuardRef.current = null;
      }
      rewindFloorRef.current.delete(sid);
      const detail: AgentSessionDetail =
        Array.isArray(rawDetail.side_questions) && typeof normalizeBtwFileNames === 'function'
          ? {
              ...rawDetail,
              side_questions: rawDetail.side_questions.map((sq) => {
                const sqFiles = normalizeBtwFileNames(sq?.files);
                if (sqFiles.length > 0) return { ...sq, files: sqFiles };
                if (sq && 'files' in sq) {
                  const { files: _drop, ...rest } = sq;
                  return rest;
                }
                return sq;
              }),
            }
          : rawDetail;
      const hasNewerSseEvents =
        silent &&
        sseStateRef.current === 'connected' &&
        lastSeqRef.current > seqAtStart &&
        (typeof detail?.last_seq !== 'number' || detail.last_seq < lastSeqRef.current);

      if (typeof detail?.last_seq === 'number' && detail.last_seq > lastSeqRef.current) {
        lastSeqRef.current = detail.last_seq;
      }
      if (!silent) {
        prevNotifyStatusRef.current = { sid, status: String(detail?.status || '') };
      }
      const sameSession = sessionDetailRef.current?.id === detail.id;
      const prevMsgs = sameSession ? sessionDetailRef.current?.messages || [] : [];
      const detailMsgs = detail?.messages || [];
      // 过时详情返回时保留合法新消息与统计，但不得把同会话较新的渠道/模型/思考档位配置回滚成旧值
      const llmOverride = sessionLlmPatchQueueRef.current?.getStaleDetailOverride?.(detail.id, llmEpochAtStart) ?? null;
      const effectiveDetail: AgentSessionDetail = llmOverride
        ? {
            ...detail,
            llm_profile_id: llmOverride.profileId,
            llm_model: llmOverride.model,
            llm_reasoning_effort: llmOverride.reasoningEffort,
          }
        : detail;
      setSessionDetail((prev) => {
        const merged = mergeSessionDetailSnapshot(prev, effectiveDetail, hasNewerSseEvents);
        cacheDetail(merged);
        return merged;
      });
      if (!llmOverride) {
        sessionLlmPatchQueueRef.current?.syncConfirmed(detail.id, {
          profileId: detail.llm_profile_id || '',
          model: detail.llm_model || '',
          reasoningEffort: normalizeSessionReasoningEffort(detail.llm_reasoning_effort),
        });
      }
      const liveSnap = liveStreamStore.getSnapshot();
      if (hasNewerSseEvents) return;
      if (
        shouldResetLiveStreamOnDetailRefresh({
          sameSession,
          status: detail?.status,
          prevMessages: prevMsgs,
          detailMessages: detailMsgs,
          liveText: liveSnap.text,
        })
      ) {
        resetLiveStreamTracking();
      }
      // Sync session list status/steps/telemetry smoothly
      setSessions((prev) =>
        prev.map((s) =>
          s.id === effectiveDetail.id && (s.last_seq ?? 0) <= (effectiveDetail.last_seq ?? 0)
            ? {
                ...s,
                title: effectiveDetail.title || s.title,
                title_source: effectiveDetail.title_source ?? s.title_source,
                status: effectiveDetail.status || s.status,
                last_seq: effectiveDetail.last_seq ?? s.last_seq,
                goal_status: effectiveDetail.status === 'done' ? effectiveDetail.goal_status ?? effectiveDetail.goal_state?.status : undefined,
                goal_active: effectiveDetail.goal_active,
                stop_code: effectiveDetail.stop_code,
                llm_profile_id: effectiveDetail.llm_profile_id ?? s.llm_profile_id,
                llm_model: effectiveDetail.llm_model ?? s.llm_model,
                steps_count: effectiveDetail.steps_count ?? effectiveDetail.step_count ?? effectiveDetail.steps ?? s.steps_count,
                input_tokens: effectiveDetail.input_tokens ?? effectiveDetail.usage?.input_tokens ?? s.input_tokens,
                output_tokens: effectiveDetail.output_tokens ?? effectiveDetail.usage?.output_tokens ?? s.output_tokens,
                cache_read_tokens: effectiveDetail.cache_read_tokens ?? effectiveDetail.usage?.cache_read_tokens ?? s.cache_read_tokens,
                cache_write_tokens: effectiveDetail.cache_write_tokens ?? effectiveDetail.usage?.cache_write_tokens ?? s.cache_write_tokens,
                context_tokens: effectiveDetail.context_tokens ?? effectiveDetail.usage?.context_tokens ?? s.context_tokens,
                last_tok_s: effectiveDetail.last_tok_s ?? effectiveDetail.usage?.last_tok_s ?? s.last_tok_s,
                last_ttft_ms: effectiveDetail.last_ttft_ms ?? effectiveDetail.usage?.last_ttft_ms ?? s.last_ttft_ms,
                queued_count: Array.isArray(effectiveDetail.queued_messages) ? effectiveDetail.queued_messages.length : s.queued_count,
                permission_mode: effectiveDetail.permission_mode ?? s.permission_mode,
                live_activity: effectiveDetail.live_activity ?? s.live_activity,
                live_tool_started_at: effectiveDetail.live_tool_started_at ?? s.live_tool_started_at,
                pending_approval_tool: effectiveDetail.pending_approval_tool ?? s.pending_approval_tool,
                side_question_queue: effectiveDetail.side_question_queue ?? s.side_question_queue,
                updated_at: effectiveDetail.updated_at || s.updated_at,
              }
            : s
        )
      );
    } catch (e) {
      if (e instanceof ApiError && e.status === 404 && activeSessionIdRef.current === sid && reqId === detailFetchSeqRef.current) {
        purgeDeletedSessionLocallyRef.current?.(sid, { notifyRemote: true });
      } else if (!silent && activeSessionIdRef.current === sid && reqId === detailFetchSeqRef.current) {
        push(e instanceof Error ? e.message : tr('加载会话详情失败', 'Failed to load session details'), 'error');
      }
    } finally {
      const wasLatestDetailLoad = inFlightDetailReqRef.current?.reqId === reqId;
      if (wasLatestDetailLoad) {
        inFlightDetailReqRef.current = null;
      }
      if (activeSessionIdRef.current === sid && (reqId === detailFetchSeqRef.current || wasLatestDetailLoad)) {
        setDetailLoading(false);
        window.requestAnimationFrame(() => {
          if (activeSessionIdRef.current === sid) {
            instantScrollPendingRef.current = false;
          }
        });
      }
    }
  }, [cacheDetail, isStopGuarded, push, resetLiveStreamTracking]);

  useEffect(() => {
    void loadProfiles();
    void loadSessions(!suppressAutoSelectRef.current);
    // 读取新建会话默认权限模式（仅用于未手动切换过的欢迎页草稿）
    void apiFetch<AgentConfigResponse>('/api/agent/config', { skipAuthRedirect: true })
      .then((res) => {
        const src = res?.agent || res?.config || res;
        const defMode: AgentPermissionMode =
          src?.default_permission_mode === 'full_access' ? 'full_access' : 'standard';
        defaultPermissionModeRef.current = defMode;
        if (draftPermissionTouchedRef.current) return;
        setDraftPermissionMode(defMode);
      })
      .catch(() => {});
  }, [loadProfiles, loadSessions]);

  const purgeDeletedSessionLocally = useCallback(
    (sid: string, opts?: { notifyRemote?: boolean; fallbackSessions?: AgentSessionSummary[] }) => {
      if (!sid) return;
      const alreadyDeleted = deletedSessionIdsRef.current.has(sid);
      deletedSessionIdsRef.current.add(sid);
      rewindFloorRef.current.delete(sid);
      prefetchInFlightRef.current.delete(sid);
      sideClearGenBySessionRef.current?.delete(sid);
      sideClearedEventCountBySessionRef.current?.delete(sid);
      verifyingMissingSessionRef.current?.delete(sid);
      sessionLlmPatchQueueRef.current?.clear(sid);
      closeHistoryPreview(sid);
      if (renamingSessionIdRef.current === sid) {
        setRenamingSessionId(null);
        setRenameDraft('');
        setRenameSaving(false);
      }
      const activeBtwSlot = btwStreamsRef.current.get(sid);
      if (activeBtwSlot) {
        activeBtwSlot.clearing = true;
        activeBtwSlot.manualStop = true;
        activeBtwSlot.abort.abort();
        clearBtwFlushTimerForSession(sid);
        btwStreamsRef.current.delete(sid);
        setBtwStreamingSlot(sid, null);
      }
      clearToolTail(sid);
      setToolTailCollapsedBySession((prev) => {
        if (!(sid in prev)) return prev;
        const next = { ...prev };
        delete next[sid];
        return next;
      });
      const removedPaths = [
        ...(pendingUploadsBySessionRef.current[sid] || []).map((item) => item.path),
        ...(failedDraftsBySessionRef.current[sid] || []).flatMap((draft) => draft.uploads.map((item) => item.path)),
        ...(btwPendingImagesBySessionRef.current[sid] || []).map((item) => `btw::${item.path}`),
      ];
      revokePreviewPaths(removedPaths);
      setFailedDraftsBySession((prev) => {
        if (!(sid in prev)) return prev;
        const rest = { ...prev };
        delete rest[sid];
        return rest;
      });
      setComposerBySession((prev) => {
        if (!(sid in prev)) return prev;
        const rest = { ...prev };
        delete rest[sid];
        return rest;
      });
      setDraftMetaBySession((prev) => {
        if (!(sid in prev)) return prev;
        const rest = { ...prev };
        delete rest[sid];
        return rest;
      });
      setPendingUploadsBySession((prev) => {
        if (!(sid in prev)) return prev;
        const rest = { ...prev };
        delete rest[sid];
        return rest;
      });
      setBtwDraftBySession((prev) => {
        if (!(sid in prev)) return prev;
        const rest = { ...prev };
        delete rest[sid];
        return rest;
      });
      setBtwPendingImagesBySession((prev) => {
        if (!(sid in prev)) return prev;
        const rest = { ...prev };
        delete rest[sid];
        return rest;
      });
      delete detailCacheRef.current[sid];
      deleteCachedSessionDetail(sid);

      const basePool = opts?.fallbackSessions ?? sessionsRef.current;
      const nextFallback = basePool.filter((s) => s.id !== sid && !deletedSessionIdsRef.current.has(s.id))[0]?.id || '';
      setSessions((prev) => {
        const nextList = prev.filter((s) => s.id !== sid);
        sessionsRef.current = nextList;
        setViewCache('agent:sessions', nextList);
        return nextList.length === prev.length ? prev : nextList;
      });

      const wasActive = activeSessionIdRef.current === sid;
      if (wasActive) {
        detailFetchSeqRef.current += 1;
        inFlightDetailReqRef.current = null;
        resetLiveStreamTracking();
        setDetailLoading(false);
        sessionDetailRef.current = null;
        setSessionDetail(null);
        activeSessionIdRef.current = nextFallback;
        setActiveSessionId(nextFallback);
        if (opts?.notifyRemote && !alreadyDeleted) {
          push(tr('当前会话已在其他设备删除', 'Current session was deleted on another device'), 'info');
        }
      }
      if (lastRealSessionIdRef.current === sid) {
        lastRealSessionIdRef.current = nextFallback;
        if (!activeSessionIdRef.current) {
          saveLastActiveSession({
            mode: 'new',
            fallbackId: nextFallback || undefined,
          });
        }
      }
    },
    [
      clearBtwFlushTimerForSession,
      clearToolTail,
      closeHistoryPreview,
      push,
      resetLiveStreamTracking,
      revokePreviewPaths,
      setBtwStreamingSlot,
    ]
  );
  purgeDeletedSessionLocallyRef.current = purgeDeletedSessionLocally;

  // 订阅全局 /api/agent/sessions/events SSE 实时状态更新并同步到侧栏与当前详情元数据
  useEffect(() => {
    return onGlobalSessionEvent((ev) => {
      const now = Date.now();
      if (ev.type === 'session_deleted') {
        purgeDeletedSessionLocally(ev.session_id, { notifyRemote: true });
        return;
      }
      if (ev.type === 'session_update') {
        const incoming = ev.session;
        if (!incoming?.id || deletedSessionIdsRef.current.has(incoming.id)) return;
        const stopTs = stoppedIdsGuardRef.current.get(incoming.id) ?? 0;
        const guardTs = Math.max(stopTs, lastUserSendTsRef.current.get(incoming.id) ?? 0);
        setSessions((prev) => {
          const idx = prev.findIndex((s) => s.id === incoming.id);
          if (idx < 0) return [mergePartialSessionUpdate(undefined, incoming), ...prev];
          if (guardTs > 0 && now - guardTs < 2500 && incoming.status === 'running' && prev[idx].status === 'stopped') {
            return prev;
          }
          const merged = mergePartialSessionUpdate(prev[idx], incoming);
          if (merged === prev[idx]) return prev;
          const next = [...prev];
          next[idx] = merged;
          return next;
        });
        if (incoming.id === activeSessionIdRef.current) {
          const curDetail = sessionDetailRef.current?.id === incoming.id ? sessionDetailRef.current : null;
          const prevStatus = curDetail?.status || activeStatusRef.current;
          const leavingWaitingApproval =
            prevStatus === 'waiting_approval' &&
            typeof incoming.status === 'string' &&
            incoming.status.length > 0 &&
            incoming.status !== 'waiting_approval';
          const enteringOrLeadingWaitingApproval =
            incoming.status === 'waiting_approval' &&
            (!curDetail ||
              !resolveActivePendingApprovalId(curDetail, 'waiting_approval') ||
              (typeof incoming.last_seq === 'number' && incoming.last_seq > (curDetail.last_seq ?? -1)));

          setSessionDetail((prev) => {
            if (!prev || prev.id !== incoming.id) return prev;
            const changed =
              (incoming.permission_mode && incoming.permission_mode !== prev.permission_mode) ||
              (incoming.live_activity !== undefined && incoming.live_activity !== prev.live_activity) ||
              (incoming.live_tool_started_at !== undefined && incoming.live_tool_started_at !== prev.live_tool_started_at) ||
              (incoming.pending_approval_tool !== undefined && incoming.pending_approval_tool !== prev.pending_approval_tool) ||
              (incoming.side_question_queue !== undefined && incoming.side_question_queue !== prev.side_question_queue);
            if (!changed) return prev;
            const updated: AgentSessionDetail = {
              ...prev,
              ...(incoming.permission_mode ? { permission_mode: incoming.permission_mode } : {}),
              ...(incoming.live_activity !== undefined ? { live_activity: incoming.live_activity } : {}),
              ...(incoming.live_tool_started_at !== undefined ? { live_tool_started_at: incoming.live_tool_started_at } : {}),
              ...(incoming.pending_approval_tool !== undefined ? { pending_approval_tool: incoming.pending_approval_tool } : {}),
              ...(incoming.side_question_queue !== undefined ? { side_question_queue: incoming.side_question_queue } : {}),
            };
            cacheDetail(updated);
            return updated;
          });

          if (leavingWaitingApproval) {
            void loadSessionDetail(incoming.id, true);
          } else if (enteringOrLeadingWaitingApproval) {
            flushOnDetailRef.current?.();
            const afterFlush = sessionDetailRef.current?.id === incoming.id ? sessionDetailRef.current : null;
            if (
              !afterFlush ||
              !resolveActivePendingApprovalId(afterFlush, 'waiting_approval') ||
              (typeof incoming.last_seq === 'number' && incoming.last_seq > (afterFlush.last_seq ?? -1))
            ) {
              void loadSessionDetail(incoming.id, true);
            }
          }
        }
        return;
      }
      if (ev.type === 'sessions_replaced') {
        if (!Array.isArray(ev.sessions)) return;
        const filteredRows = ev.sessions.filter((row) => row?.id && !deletedSessionIdsRef.current.has(row.id));
        const existingBefore = new Map(sessionsRef.current.map((s) => [s.id, s]));
        const nextSnapshot = filteredRows.map((row) => {
          const prior = existingBefore.get(row.id);
          const stopTs = stoppedIdsGuardRef.current.get(row.id) ?? 0;
          if (prior && stopTs && now - stopTs < 4000) return prior;
          return mergeSessionListItem(prior, row);
        });
        sessionsRef.current = nextSnapshot;
        setViewCache('agent:sessions', nextSnapshot);
        setSessions((prev) => {
          const existing = new Map(prev.map((s) => [s.id, s]));
          const merged = filteredRows.map((row) => {
            const prior = existing.get(row.id);
            const stopTs = stoppedIdsGuardRef.current.get(row.id) ?? 0;
            if (prior && stopTs && now - stopTs < 4000) return prior;
            return mergeSessionListItem(prior, row);
          });
          sessionsRef.current = merged;
          setViewCache('agent:sessions', merged);
          return merged;
        });
        const curSid = activeSessionIdRef.current;
        const fetchedAt = typeof ev.fetchedAt === 'number' ? ev.fetchedAt : now;
        if (
          curSid &&
          !filteredRows.some((row) => row.id === curSid) &&
          fetchedAt >= lastSessionCreateTsRef.current &&
          !deletedSessionIdsRef.current.has(curSid)
        ) {
          // 列表响应最多 200 条，不能仅凭缺席判定已删；先做单会话探活确认 404 再执行清理
          void verifySessionStillExists(curSid);
        }
      }
    });
  }, [cacheDetail, loadSessionDetail, purgeDeletedSessionLocally, verifySessionStillExists]);

  // 本地会话列表改动即时回流到全局状态存储（驱动 AppShell 角标与浏览器标题同步）
  useEffect(() => {
    syncGlobalSessionsFromPage(sessions);
  }, [sessions]);

  // 接收来自「黑匣子 ➔ 交给 AI 自动修复」的上下文闭环移交
  useEffect(() => {
    if (!pendingAutofix) return;
    suppressAutoSelectRef.current = true;
    const { project, targetUrl: tUrl, errorDir, reason, detailJson } = pendingAutofix;
    const enNow = tr('zh', 'en') === 'en';
    const detailSnippet =
      detailJson && Object.keys(detailJson).length > 0
        ? enNow
          ? `\nBlackbox context summary: ${JSON.stringify(detailJson).slice(0, 420)}`
          : `\n黑匣子上下文摘要：${JSON.stringify(detailJson).slice(0, 420)}`
        : '';
    const isProEdition = meta?.edition === 'pro' || meta?.edition === 'community';
    const blackboxPath = isProEdition ? `results/errors/${errorDir}` : `${project}/results/errors/${errorDir}`;
    const adapterTarget = isProEdition ? `sites/${project}.py` : `${project}`;
    const prompt = (
      enNow
        ? [
            `Please diagnose and auto-fix the latest blackbox error for project ${project}:`,
            tUrl ? `- Target site: ${tUrl}` : '',
            `- Blackbox directory: ${blackboxPath}`,
            `- Failure reason: ${reason || 'See error.json / context.json / screenshot.png in the blackbox directory'}`,
            detailSnippet,
            `Read the blackbox artifacts and ${adapterTarget} adapter source first to locate the root cause, apply a targeted fix, and verify with a single-threaded 1-account test run.`,
          ]
        : [
            `请排查并自动修复站点工程 ${project} 的最新黑匣子报错：`,
            tUrl ? `- 目标站点：${tUrl}` : '',
            `- 黑匣子目录：${blackboxPath}`,
            `- 报错原因：${reason || '见黑匣子目录中的 error.json / context.json / screenshot.png'}`,
            detailSnippet,
            `请先读取该黑匣子目录及 ${adapterTarget} 适配器代码定位根因，修复后单并发试跑 1 号完成验收。`,
          ]
    )
      .filter(Boolean)
      .join('\n');

    activeSessionIdRef.current = '';
    setShowSessionList(false);
    setActiveSessionId('');
    setSessionDetail(null);
    setDraftMetaBySession((prev) => ({
      ...prev,
      [NEW_SESSION_DRAFT_KEY]: {
        targetUrl: tUrl || '',
        instruction: enNow
          ? `Fix ${project} blackbox error: ${reason || errorDir}`
          : `修复 ${project} 黑匣子报错：${reason || errorDir}`,
        autofix: pendingAutofix,
      },
    }));
    setComposerText(prompt, NEW_SESSION_DRAFT_KEY);
    onConsumeAutofix?.();
    window.setTimeout(() => composerRef.current?.focus(), 80);
  }, [pendingAutofix, onConsumeAutofix, meta?.edition]);

  // 持续同步当前会话详情至内存与跨页 SWR 缓存，切换会话时 0ms 无闪烁还原
  useEffect(() => {
    if (sessionDetail?.id) {
      cacheDetail(sessionDetail);
    }
  }, [sessionDetail, cacheDetail]);

  // 切换会话时，左下角渠道与模型选择器自动对齐当前会话独立绑定（未绑定时重置回跟随全局/渠道默认）
  useEffect(() => {
    if (!activeSessionId) return;
    if (sessionDetail?.id === activeSessionId) {
      setSelectedProfileId(sessionDetail.llm_profile_id ? sessionDetail.llm_profile_id : FOLLOW_GLOBAL_VALUE);
      setSelectedModelOverride(sessionDetail.llm_model || '');
      setSelectedReasoningEffort(normalizeSessionReasoningEffort(sessionDetail.llm_reasoning_effort));
    }
  }, [
    activeSessionId,
    sessionDetail?.id,
    sessionDetail?.llm_profile_id,
    sessionDetail?.llm_model,
    sessionDetail?.llm_reasoning_effort,
  ]);

  // 同步切会话入口：单次批量提交更新缓存详情、loading、seq 与底部模型选择，彻底消除切会话瞬间的欢迎页闪屏与跳动
  const selectSession = useCallback(
    (sid: string) => {
      setShowSessionList(false);
      if (!sid || sid === activeSessionIdRef.current) return;
      suppressAutoSelectRef.current = false;
      activeSessionIdRef.current = sid;
      stickBottomRef.current = true;
      instantScrollPendingRef.current = true;
      prependAnchorRef.current = null;
      scrollWindowStartRef.current = { key: '', start: 0, pinned: false };
      setUserScrolledUp(false);
      setChatViewFilter('all');
      setMobileFilterOpen(false);
      cancelReclaimTimer();
      setVisibleBlockLimit(INITIAL_VISIBLE_BLOCKS);
      const cached = getCachedDetail(sid);
      const summary = sessions.find((item) => item.id === sid);
      const nextStatus = (cached ? latestSession(summary, cached) : summary)?.status || 'idle';
      activeStatusRef.current = nextStatus;
      isBusyRef.current = nextStatus === 'running' || nextStatus === 'waiting_approval';
      lastSeqRef.current = cached?.last_seq ?? -1;
      resetLiveStreamTracking();
      if (cached) {
        setSessionDetail(cached);
        setDetailLoading(false);
      } else {
        setSessionDetail(null);
        setDetailLoading(true);
      }
      const nextProfId = cached?.llm_profile_id ?? summary?.llm_profile_id ?? '';
      const nextModel = cached?.llm_model ?? summary?.llm_model ?? '';
      const nextEffort = cached?.llm_reasoning_effort ?? summary?.llm_reasoning_effort ?? '';
      setSelectedProfileId(nextProfId ? nextProfId : FOLLOW_GLOBAL_VALUE);
      setSelectedModelOverride(nextModel || '');
      setSelectedReasoningEffort(normalizeSessionReasoningEffort(nextEffort));
      setActiveSessionId(sid);
    },
    [cancelReclaimTimer, getCachedDetail, resetLiveStreamTracking, sessions]
  );

  useEffect(() => {
    stickBottomRef.current = true;
    instantScrollPendingRef.current = true;
    prependAnchorRef.current = null;
    scrollWindowStartRef.current = { key: '', start: 0, pinned: false };
    setUserScrolledUp(false);
    setChatViewFilter('all');
    setMobileFilterOpen(false);
    cancelReclaimTimer();
    setVisibleBlockLimit(INITIAL_VISIBLE_BLOCKS);
    resetLiveStreamTracking();
    if (activeSessionId) {
      const cached = getCachedDetail(activeSessionId);
      lastSeqRef.current = cached?.last_seq ?? -1;
      if (cached) {
        setSessionDetail((prev) => (prev?.id === activeSessionId ? prev : cached));
        setDetailLoading(false);
      } else {
        setSessionDetail((prev) => (prev?.id === activeSessionId ? prev : null));
        setDetailLoading(true);
      }
      if (skipNextDetailLoadRef.current === activeSessionId) {
        skipNextDetailLoadRef.current = '';
        setDetailLoading(false);
        instantScrollPendingRef.current = false;
        return;
      }
      void loadSessionDetail(activeSessionId, Boolean(cached));
    } else {
      lastSeqRef.current = -1;
      setSessionDetail(null);
      setDetailLoading(false);
      instantScrollPendingRef.current = false;
    }
  }, [activeSessionId, cancelReclaimTimer, getCachedDetail, loadSessionDetail, resetLiveStreamTracking]);

  // 原子置位程序滚动保护（双 RAF + 单调令牌），杜绝并发滚动互清标志触发 onScroll 误判脱底
  const markProgrammaticScroll = useCallback((el: HTMLDivElement, targetTop: number) => {
    smoothScrollCleanupRef.current?.();
    smoothScrollCleanupRef.current = null;
    const token = ++programmaticScrollTokenRef.current;
    programmaticScrollRef.current = true;
    el.scrollTop = targetTop;
    lastScrollTopRef.current = el.scrollTop;
    if (programmaticScrollRafRef.current !== null) {
      window.cancelAnimationFrame(programmaticScrollRafRef.current);
    }
    programmaticScrollRafRef.current = window.requestAnimationFrame(() => {
      programmaticScrollRafRef.current = window.requestAnimationFrame(() => {
        programmaticScrollRafRef.current = null;
        if (programmaticScrollTokenRef.current === token) {
          lastScrollTopRef.current = el.scrollTop;
          programmaticScrollRef.current = false;
        }
      });
    });
  }, []);

  // 仅滚动消息容器自身（绝不调用 scrollIntoView 扰动外层视口）；切换会话、首帧与尾部窗口回收均在绘制前瞬时定位到底部，消除跳动
  const scrollToBottom = useCallback((instant = false) => {
    const el = scrollContainerRef.current;
    if (!el || !stickBottomRef.current) return;
    smoothScrollCleanupRef.current?.();
    smoothScrollCleanupRef.current = null;
    if (smoothScrollTimerRef.current !== null) {
      window.clearTimeout(smoothScrollTimerRef.current);
      smoothScrollTimerRef.current = null;
    }
    setUserScrolledUp(false);
    if (instant) {
      markProgrammaticScroll(el, el.scrollHeight);
    } else {
      const token = ++programmaticScrollTokenRef.current;
      programmaticScrollRef.current = true;
      const finish = () => {
        if (smoothScrollTimerRef.current !== null) {
          window.clearTimeout(smoothScrollTimerRef.current);
          smoothScrollTimerRef.current = null;
        }
        el.removeEventListener('scrollend', finish);
        smoothScrollCleanupRef.current = null;
        if (programmaticScrollTokenRef.current === token) {
          lastScrollTopRef.current = el.scrollTop;
          programmaticScrollRef.current = false;
        }
      };
      smoothScrollCleanupRef.current = () => {
        el.removeEventListener('scrollend', finish);
      };
      el.addEventListener('scrollend', finish, { once: true });
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      smoothScrollTimerRef.current = window.setTimeout(finish, 900);
    }
  }, [markProgrammaticScroll]);

  const pinBottomInstant = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el || !stickBottomRef.current) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight <= 1) return;
    markProgrammaticScroll(el, el.scrollHeight);
  }, [markProgrammaticScroll]);

  useLayoutEffect(() => {
    const curId = sessionDetail?.id === activeSessionId ? sessionDetail.id : '';
    if (!curId) return;
    const switched = prevScrolledSessionRef.current !== curId;
    prevScrolledSessionRef.current = curId;
    const isRunning = sessionDetail?.status === 'running';
    const shouldInstant =
      switched ||
      instantScrollPendingRef.current ||
      hasLiveStream ||
      isRunning ||
      (sessionDetail?.messages?.length ?? 0) > visibleBlockLimit;
    scrollToBottom(shouldInstant);
  }, [
    activeSessionId,
    sessionDetail?.id,
    sessionDetail?.messages?.length,
    visibleBlockLimit,
    hasLiveStream,
    sessionDetail?.status,
    scrollToBottom,
  ]);

  // Live SSE subscription via EventSource with clean unmount + gap-free after_seq auto-reconnect + 后台空闲标签页自动让出同源连接槽位
  useEffect(() => {
    const streamSid = activeSessionId;
    const cachedSeq = streamSid ? (detailCacheRef.current[streamSid]?.last_seq ?? readCachedSessionDetail(streamSid)?.last_seq) : 0;
    lastSeqRef.current = cachedSeq ?? -1;
    if (!streamSid) {
      setSseState('idle');
      return;
    }
    let closed = false;
    let es: EventSource | null = null;
    let retryTimer: number | null = null;
    let retryAttempt = 0;
    let wasDisconnected = false;
    let lastSseActivityAt = performance.now();
    let reconcileInFlight = false;
    let lastSilentFullSyncAt = 0;
    let batchTimer: number | null = null;
    let terminalReloadTimer: number | null = null;
    let pendingBatch: Array<{ evType: string; ev: Record<string, unknown> }> = [];
    let refreshAfterLoad = false;
    let subscribedSeq = -1;

    const markConnected = () => {
      if (closed) return;
      retryAttempt = 0;
      lastSseActivityAt = performance.now();
      if (sseStateRef.current !== 'connected') {
        setSseState('connected');
      }
    };

    const cancelTerminalReload = () => {
      if (terminalReloadTimer !== null) {
        window.clearTimeout(terminalReloadTimer);
        terminalReloadTimer = null;
      }
    };

    const scheduleTerminalReload = () => {
      cancelTerminalReload();
      terminalReloadTimer = window.setTimeout(() => {
        terminalReloadTimer = null;
        if (closed || activeSessionIdRef.current !== streamSid) return;
        void loadSessionDetail(streamSid, true);
        void loadSessions(false);
      }, 320);
    };

    const flushEventBatch = () => {
      if (batchTimer !== null) {
        window.clearTimeout(batchTimer);
        batchTimer = null;
      }
      if (closed || activeSessionIdRef.current !== streamSid) {
        pendingBatch = [];
        return;
      }
      // 首屏详情未到时暂存事件，等它落到正确会话再合并。
      if (sessionDetailRef.current?.id !== streamSid) return;
      if (refreshAfterLoad || subscribedSeq >= 0) {
        // 预取和订阅之间可能在另一标签页发生变更。订阅序号不是已消费的事件游标。
        const required = Math.max(subscribedSeq, refreshAfterLoad ? lastSeqRef.current : -1);
        subscribedSeq = -1;
        refreshAfterLoad = false;
        const snapshotSeq = detailCacheRef.current[streamSid]?.last_seq ?? -1;
        if (snapshotSeq < required) void loadSessionDetail(streamSid, true);
      }
      if (!pendingBatch.length) return;
      // 等待批量渲染时，HTTP 详情可能已经包含本批次的部分事件。
      const appliedSeq = detailCacheRef.current[streamSid]?.last_seq ?? -1;
      const batch = pendingBatch.filter(({ ev }) => sessionEventCursor(appliedSeq, ev) !== 'ignore');
      pendingBatch = [];
      if (!batch.length) return;
      // 母港实况会另发 session_rewound，断线重放可能只有已落盘的 idle。
      // 先失效旧消息和附件，不能将它们贴上新序号；边界之后的事件等详情回来再合并。
      for (let i = batch.length - 1; i >= 0; i--) {
        const { evType, ev } = batch[i];
        if (evType !== 'session_rewound' && !(evType === 'status' && ev.status === 'idle')) continue;
        const cursor = batch.slice(0, i + 1).reduce((seq, item) =>
          typeof item.ev.seq === 'number' ? Math.max(seq, item.ev.seq) : seq, appliedSeq);
        pendingBatch = batch.slice(i + 1);
        cancelTerminalReload();
        resetLiveStreamTracking();
        closeHistoryPreview(streamSid);
        rewindFloorRef.current.set(streamSid, Math.max(cursor, rewindFloorRef.current.get(streamSid) ?? -1));
        setViewCache('agent:rewindFloors', rewindFloorRef.current);
        delete detailCacheRef.current[streamSid];
        deleteCachedSessionDetail(streamSid);
        sessionDetailRef.current = null;
        setSessionDetail(null);
        void loadSessionDetail(streamSid);
        return;
      }
      const batchSeq = lastSeqRef.current;

      let shouldResetLive = false;
      let shouldMarkTurn = false;
      let terminalReload = false;
      let approvalFallbackReload = false;
      let latestQueueCount: number | null = null;
      let latestGoalActive: boolean | null = null;
      let latestPermissionMode: AgentPermissionMode | null = null;
      let latestSideQuestionQueue: AgentSideQuestionQueueItem[] | null = null;
      const appliedClears = new Set<object>();
      const outcomePatch: Pick<AgentSessionSummary, 'goal_status' | 'stop_code'> = {};
      let latestRenamedTitle: string | null = null;
      let latestStatus: string | null = null;
      let batchUnlockedRunning = false;
      const errorMessages: string[] = [];
      const sideErrorMessages: string[] = [];

      for (const item of batch) {
        const { evType, ev } = item;
        if (
          evType === 'assistant_msg' ||
          evType === 'message' ||
          evType === 'assistant' ||
          evType === 'user' ||
          evType === 'user_msg' ||
          evType === 'steer' ||
          evType === 'steering'
        ) {
          if (evType === 'user' || evType === 'user_msg') {
            batchUnlockedRunning = true;
            if (stoppedGuardRef.current?.sessionId === streamSid) {
              stoppedGuardRef.current = null;
            }
            stoppedIdsGuardRef.current.delete(streamSid);
            if (activeStatusRef.current === 'stopped') {
              activeStatusRef.current = 'running';
              isBusyRef.current = true;
            }
          }
          shouldResetLive = true;
          shouldMarkTurn = false;
        } else if (evType === 'tool_start' || evType === 'tool_call') {
          if (typeof clearToolTail === 'function') clearToolTail(streamSid);
          shouldResetLive = true;
          shouldMarkTurn = false;
          const guardedNow =
            !batchUnlockedRunning &&
            (activeStatusRef.current === 'stopped' || isStopGuarded(streamSid));
          if (!guardedNow) {
            terminalReload = false;
            cancelTerminalReload();
          }
        } else if (evType === 'tool_result' || evType === 'tool_end' || evType === 'tool') {
          if (typeof clearToolTail === 'function') clearToolTail(streamSid);
          const guardedNow =
            !batchUnlockedRunning &&
            (activeStatusRef.current === 'stopped' || isStopGuarded(streamSid));
          if (!guardedNow) {
            shouldMarkTurn = true;
            terminalReload = false;
            cancelTerminalReload();
          }
        } else if (
          evType === 'approval' ||
          evType === 'approval_needed' ||
          evType === 'approval_required' ||
          evType === 'approval_resolved'
        ) {
          const update = approvalUpdate(evType, ev);
          if (update?.status === 'pending' && typeof clearToolTail === 'function') {
            clearToolTail(streamSid);
          }
          if (!update || update.status === 'unknown' ||
              (update.status === 'pending' && sessionDetailRef.current?.pending_approval &&
                approvalIdOf(sessionDetailRef.current.pending_approval) !== update.approval_id) ||
              (update.status !== 'pending' && sseStateRef.current !== 'connected')) {
            approvalFallbackReload = true;
          }
        } else if (evType === 'permission_mode') {
          const pm = ev.permission_mode === 'full_access' ? 'full_access' : ev.permission_mode === 'standard' ? 'standard' : null;
          if (pm) latestPermissionMode = pm;
        } else if (evType === 'side_question_queue') {
          const evClearGen = typeof ev.clear_gen === 'number' && Number.isFinite(ev.clear_gen) ? ev.clear_gen : null;
          const floorGen = sideClearGenBySessionRef?.current?.get(streamSid) ?? 0;
          if (evClearGen !== null && evClearGen < floorGen) {
            continue;
          }
          const rawQ = Array.isArray(ev.queue)
            ? ev.queue
            : Array.isArray(ev.items)
              ? ev.items
              : Array.isArray(ev.side_question_queue)
                ? ev.side_question_queue
                : [];
          latestSideQuestionQueue = typeof normalizeBtwQueue === 'function' ? normalizeBtwQueue(rawQ) : [];
        } else if (evType === 'side_questions_cleared') {
          const clearedGen = typeof ev.clear_gen === 'number' && Number.isFinite(ev.clear_gen) ? ev.clear_gen : null;
          if (clearedGen !== null && sideClearGenBySessionRef?.current) {
            const prevGen = sideClearGenBySessionRef.current.get(streamSid) ?? 0;
            if (clearedGen <= prevGen) continue;
            sideClearGenBySessionRef.current.set(streamSid, clearedGen);
          }
          // 流槽和详情共用一次判定，已由 DELETE 确认的事件不能再中断新回答。
          appliedClears.add(ev);
          latestSideQuestionQueue = [];
          if (typeof sideClearedEventCountBySessionRef !== 'undefined' && sideClearedEventCountBySessionRef?.current) {
            sideClearedEventCountBySessionRef.current.set(
              streamSid,
              (sideClearedEventCountBySessionRef.current.get(streamSid) ?? 0) + 1
            );
          }
          if (typeof handleBtwClearedEvent === 'function') {
            handleBtwClearedEvent(streamSid);
          }
        } else if (evType === 'side_question_status') {
          const evClearGen = typeof ev.clear_gen === 'number' && Number.isFinite(ev.clear_gen) ? ev.clear_gen : null;
          const floorGen = sideClearGenBySessionRef?.current?.get(streamSid) ?? 0;
          if (evClearGen !== null && evClearGen < floorGen) {
            continue;
          }
          if (typeof handleBtwStatusEvent === 'function') {
            handleBtwStatusEvent(streamSid, Boolean(ev.running), ev);
          }
        } else if (evType === 'side_question_error') {
          const evClearGen = typeof ev.clear_gen === 'number' && Number.isFinite(ev.clear_gen) ? ev.clear_gen : null;
          const floorGen = sideClearGenBySessionRef?.current?.get(streamSid) ?? 0;
          if (evClearGen !== null && evClearGen < floorGen) {
            continue;
          }
          const sq = (ev.item && typeof ev.item === 'object' ? ev.item : ev) as Partial<AgentSideQuestion> & {
            item_id?: string;
          };
          const sqId = String(sq.id || sq.item_id || ev.item_id || '');
          const sqQuestion = String(sq.question || ev.question || '').trim();
          const sqImgSig = imageListSignature(normalizeMessageImages(sq.images, streamSid));
          if (typeof reconcileBtwStreamOnServerItem === 'function') {
            reconcileBtwStreamOnServerItem(streamSid, sqId, sqQuestion, sqImgSig);
          }
          const errTxt = String(ev.error || sq.error || '').trim();
          if (errTxt) sideErrorMessages.push(errTxt);
        } else if (evType === 'side_question' || evType === 'btw') {
          const evClearGen = typeof ev.clear_gen === 'number' && Number.isFinite(ev.clear_gen) ? ev.clear_gen : null;
          const floorGen = sideClearGenBySessionRef?.current?.get(streamSid) ?? 0;
          if (evClearGen !== null && evClearGen < floorGen) {
            continue;
          }
          const sq = (ev.item && typeof ev.item === 'object'
            ? ev.item
            : ev.side_question && typeof ev.side_question === 'object'
              ? ev.side_question
              : ev) as Partial<AgentSideQuestion> & { item_id?: string };
          const sqId = String(sq.id || sq.item_id || '');
          const sqQuestion = String(sq.question || '').trim();
          const sqImgSig = imageListSignature(normalizeMessageImages(sq.images, streamSid));
          if (typeof reconcileBtwStreamOnServerItem === 'function') {
            reconcileBtwStreamOnServerItem(streamSid, sqId, sqQuestion, sqImgSig);
          }
        } else if (evType === 'queue_updated') {
          const qList = Array.isArray(ev.queued_messages) ? (ev.queued_messages as AgentQueuedMessage[]) : [];
          latestQueueCount = qList.length;
        } else if (evType === 'session_renamed' || evType === 'title_updated') {
          const newTitle = typeof ev.title === 'string' ? ev.title.trim() : '';
          if (newTitle) latestRenamedTitle = newTitle;
        } else if (evType === 'goal_state') {
          const gs =
            ev.goal_state && typeof ev.goal_state === 'object' ? (ev.goal_state as AgentGoalState) : null;
          latestGoalActive = Boolean(gs?.active);
          outcomePatch.goal_status = gs?.status || null;
        } else if (evType === 'done' || evType === 'status' || evType === 'stopped' || evType === 'error') {
          const nextStatus = typeof ev.status === 'string' ? ev.status : evType === 'error' ? 'error' : evType;
          latestStatus = nextStatus;
          if (nextStatus === 'running' || nextStatus === 'idle') {
            outcomePatch.stop_code = '';
            outcomePatch.goal_status = null;
            if (nextStatus === 'idle') latestGoalActive = false;
          } else if (typeof ev.stop_code === 'string' && ev.stop_code) {
            outcomePatch.stop_code = ev.stop_code;
          }
          const errText =
            typeof ev.error === 'string'
              ? ev.error
              : typeof ev.last_error === 'string'
                ? ev.last_error
                : undefined;
          if ((evType === 'error' || nextStatus === 'error') && errText) {
            errorMessages.push(errText);
          }
          if (nextStatus === 'running') {
            batchUnlockedRunning = true;
            if (stoppedGuardRef.current?.sessionId === streamSid) {
              stoppedGuardRef.current = null;
            }
            stoppedIdsGuardRef.current.delete(streamSid);
            activeStatusRef.current = 'running';
            isBusyRef.current = true;
            terminalReload = false;
            cancelTerminalReload();
          } else if (nextStatus === 'waiting_approval') {
            if (typeof clearToolTail === 'function') clearToolTail(streamSid);
          } else if (
            nextStatus === 'done' ||
            nextStatus === 'error' ||
            nextStatus === 'failed' ||
            nextStatus === 'stopped'
          ) {
            if (nextStatus === 'stopped') {
              batchUnlockedRunning = false;
              stoppedGuardRef.current = { sessionId: streamSid, ts: Date.now() };
            }
            activeStatusRef.current = nextStatus;
            isBusyRef.current = false;
            shouldResetLive = true;
            shouldMarkTurn = false;
            terminalReload = true;
            if (typeof clearToolTail === 'function') clearToolTail(streamSid);
          }
        }
      }

      const carriedLiveThinking = shouldResetLive ? liveStreamStore.peekLiveThinking() : '';
      const batchHasToolStart = batch.some((b) => b.evType === 'tool_start' || b.evType === 'tool_call');
      if (shouldResetLive) {
        resetLiveStreamTracking();
      } else if (shouldMarkTurn) {
        liveStreamStore.markTurnStart();
      }

      setSessionDetail((prev) => {
        if (!prev || prev.id !== streamSid) return prev;
        let next = prev;
        let list: AgentMessage[] | null = null;
        let keyIdxMap: Map<string, number> | null = null;
        let pendingCarriedThinking = carriedLiveThinking;

        const ensureMutableList = () => {
          if (!list) {
            list = [...(next.messages || [])];
            if (batch.length >= 3) {
              keyIdxMap = new Map<string, number>();
              for (let i = 0; i < list.length; i += 1) {
                const k = messageIdentityKey(list[i]);
                if (k) keyIdxMap.set(k, i);
              }
            }
          }
          return list;
        };

        const setAtIndex = (arr: AgentMessage[], idx: number, msg: AgentMessage) => {
          arr[idx] = msg;
          if (keyIdxMap) {
            const k = messageIdentityKey(msg);
            if (k) keyIdxMap.set(k, idx);
          }
        };

        const pushMsg = (arr: AgentMessage[], msg: AgentMessage) => {
          const idx = arr.length;
          arr.push(msg);
          if (keyIdxMap) {
            const k = messageIdentityKey(msg);
            if (k) keyIdxMap.set(k, idx);
          }
        };

        const findByMsgId = (arr: AgentMessage[], msgId: string): number => {
          if (!msgId) return -1;
          if (keyIdxMap) {
            const hit = keyIdxMap.get(`msg:${msgId}`);
            if (hit !== undefined) return hit;
          }
          return arr.findIndex((m) => m.id === msgId);
        };

        const findByToolCallId = (arr: AgentMessage[], callId: string): number => {
          if (!callId) return -1;
          if (keyIdxMap) {
            const hit = keyIdxMap.get(`tool:${callId}`);
            if (hit !== undefined) return hit;
          }
          return arr.findIndex(
            (m) => (m.call_id && m.call_id === callId) || (m.tool_call_id && m.tool_call_id === callId) || m.id === callId
          );
        };

        const pickNum = (fallback: number | undefined, ...vals: unknown[]): number | undefined => {
          for (const v of vals) {
            if (v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v))) {
              return Number(v);
            }
          }
          return fallback;
        };

        let unlockedRunningInBatch = false;

        for (const { evType, ev } of batch) {
          if (
            evType === 'assistant_msg' ||
            evType === 'message' ||
            evType === 'assistant' ||
            evType === 'user' ||
            evType === 'user_msg' ||
            evType === 'steer' ||
            evType === 'steering'
          ) {
            if (evType === 'user' || evType === 'user_msg') {
              unlockedRunningInBatch = true;
            }
            const rawMsg = (ev.message && typeof ev.message === 'object' ? ev.message : ev) as AgentMessage;
            const isSteerEvt = evType === 'steer' || evType === 'steering' || Boolean(rawMsg.steered);
            if (!isSteerEvt && (evType === 'user_msg' || evType === 'user') && !next.goal_state?.active) {
              next = { ...next, goal_state: null, goal_status: null, goal_active: false, stop_code: '' };
            }
            const rawMetrics =
              rawMsg.metrics && typeof rawMsg.metrics === 'object'
                ? rawMsg.metrics
                : ev.metrics && typeof ev.metrics === 'object'
                  ? (ev.metrics as AgentMessageMetrics)
                  : undefined;
            const rawImages = normalizeMessageImages(
              rawMsg.images ?? (ev as Record<string, unknown>).images,
              streamSid
            );
            const msg: AgentMessage = {
              ...rawMsg,
              role: rawMsg.role || (evType === 'user' || evType === 'user_msg' || isSteerEvt ? 'user' : 'assistant'),
              ...(rawImages ? { images: rawImages } : {}),
              ...(rawMetrics ? { metrics: rawMetrics, model: rawMsg.model || rawMetrics.model } : {}),
              ...(isSteerEvt ? { steered: true } : {}),
            };
            if (!msg.role) continue;
            const arr = ensureMutableList();
            let idx = msg.id ? findByMsgId(arr, msg.id) : -1;
            if (idx < 0 && msg.role === 'user') {
              const incomingText = (msg.content || '').trim();
              const incomingImgSig = imageListSignature(msg.images);
              for (let i = arr.length - 1; i >= 0; i -= 1) {
                const candidate = arr[i];
                const candText = (candidate.content || '').trim();
                const candImgSig = imageListSignature(candidate.images);
                const imgMatched =
                  incomingImgSig && candImgSig
                    ? candImgSig === incomingImgSig
                    : !incomingImgSig || !candImgSig;
                const textMatched =
                  candText === incomingText ||
                  (!candText && Boolean(incomingImgSig) && candImgSig === incomingImgSig);
                if (
                  candidate.role === 'user' &&
                  candidate.id?.startsWith('local-user-') &&
                  textMatched &&
                  imgMatched
                ) {
                  idx = i;
                  break;
                }
              }
            }
            if (msg.role === 'assistant' && pendingCarriedThinking) {
              const parsedMsgThink = extractInlineThinking(msg.content || '', msg.thinking || '', false).thinking;
              if (parsedMsgThink) {
                pendingCarriedThinking = '';
              } else if (!batchHasToolStart) {
                msg.thinking = pendingCarriedThinking;
                pendingCarriedThinking = '';
              }
            }
            if (idx >= 0) {
              setAtIndex(arr, idx, {
                ...arr[idx],
                ...msg,
                images: msg.images ?? arr[idx].images,
                thinking: msg.thinking || arr[idx].thinking,
                metrics: msg.metrics ?? arr[idx].metrics,
                steered: msg.steered ?? arr[idx].steered,
              });
            } else {
              pushMsg(arr, msg);
            }
            const nextLastTokS =
              typeof rawMetrics?.tok_s === 'number' && Number.isFinite(rawMetrics.tok_s) && rawMetrics.tok_s >= 0
                ? rawMetrics.tok_s
                : next.last_tok_s;
            const nextLastTtftMs =
              typeof rawMetrics?.ttft_ms === 'number' && Number.isFinite(rawMetrics.ttft_ms) && rawMetrics.ttft_ms > 0
                ? rawMetrics.ttft_ms
                : next.last_ttft_ms;
            next = {
              ...next,
              model: rawMetrics?.model || msg.model || next.model,
              updated_at: msg.ts || msg.created_at || next.updated_at,
              last_tok_s: nextLastTokS,
              last_ttft_ms: nextLastTtftMs,
              usage: next.usage
                ? {
                    ...next.usage,
                    last_tok_s: nextLastTokS ?? next.usage.last_tok_s,
                    last_ttft_ms: nextLastTtftMs ?? next.usage.last_ttft_ms,
                  }
                : next.usage,
            };
            continue;
          }

          if (evType === 'tool_start' || evType === 'tool_call') {
            const callId = String(ev.call_id || ev.tool_call_id || ev.id || `tc-${Date.now()}`);
            const evThinking = typeof ev.thinking === 'string' && ev.thinking.trim() ? ev.thinking.trim() : '';
            const boundThinking = evThinking || pendingCarriedThinking || '';
            if (pendingCarriedThinking) {
              pendingCarriedThinking = '';
            }
            const toolMsg: AgentMessage = {
              id: callId,
              call_id: callId,
              tool_call_id: callId,
              role: 'tool',
              tool_name: String(ev.tool_name || ev.tool || ev.name || 'tool'),
              tool_args: (ev.tool_args ?? ev.args ?? ev.arguments) as Record<string, unknown> | string | undefined,
              ...(boundThinking ? { thinking: boundThinking } : {}),
              ...(ev.auto_approved === true ? { auto_approved: true } : {}),
              status: 'running',
              ts: String(ev.ts || new Date().toISOString()),
            };
            const arr = ensureMutableList();
            const idx = findByToolCallId(arr, callId);
            if (idx >= 0) {
              setAtIndex(arr, idx, {
                ...arr[idx],
                ...toolMsg,
                auto_approved: toolMsg.auto_approved ?? arr[idx].auto_approved,
                thinking: boundThinking || arr[idx].thinking,
              });
            } else {
              pushMsg(arr, toolMsg);
            }
            const keepStoppedStatus =
              !unlockedRunningInBatch &&
              (next.status === 'stopped' || isStopGuarded(streamSid));
            next = {
              ...next,
              status: keepStoppedStatus ? next.status : 'running',
              active_tool: keepStoppedStatus ? '' : String(toolMsg.tool_name || ''),
              active_tool_elapsed_s: 0,
              updated_at: toolMsg.ts || next.updated_at,
              steps_count: (next.steps_count ?? next.step_count ?? 0) + (idx >= 0 ? 0 : 1),
            };
            continue;
          }

          if (evType === 'tool_result' || evType === 'tool_end' || evType === 'tool') {
            const callId = String(ev.call_id || ev.tool_call_id || ev.id || '');
            const evThinking = typeof ev.thinking === 'string' && ev.thinking.trim() ? ev.thinking.trim() : '';
            const failed =
              ev.ok === false ||
              ev.status === 'failed' ||
              ev.status === 'error' ||
              ev.status === 'denied' ||
              Boolean(ev.error);
            const outStr =
              pickToolOutput(ev.tool_result) ??
              pickToolOutput(ev.output) ??
              pickToolOutput(ev.result) ??
              pickToolOutput(ev.content);
            const toolMsg: AgentMessage = {
              id: callId || `tr-${Date.now()}`,
              call_id: callId || undefined,
              tool_call_id: callId || undefined,
              role: 'tool',
              tool_name: String(ev.tool_name || ev.tool || ev.name || 'tool'),
              tool_args: (ev.tool_args ?? ev.args ?? ev.arguments) as Record<string, unknown> | string | undefined,
              tool_result: outStr,
              thinking: evThinking || '',
              metrics:
                ev.metrics && typeof ev.metrics === 'object' ? (ev.metrics as AgentMessageMetrics) : undefined,
              error: typeof ev.error === 'string' ? ev.error : undefined,
              screenshot_url: typeof ev.screenshot_url === 'string' ? ev.screenshot_url : undefined,
              checkpoint_id: typeof ev.checkpoint_id === 'string' ? ev.checkpoint_id : undefined,
              ...(ev.auto_approved === true ? { auto_approved: true } : {}),
              duration_ms: typeof ev.duration_ms === 'number' ? ev.duration_ms : undefined,
              status: typeof ev.status === 'string' ? ev.status : failed ? 'failed' : 'done',
              ok: typeof ev.ok === 'boolean' ? ev.ok : !failed,
              ts: String(ev.ts || new Date().toISOString()),
            };
            const arr = ensureMutableList();
            const idx = findByToolCallId(arr, callId);
            if (idx >= 0) {
              setAtIndex(arr, idx, {
                ...arr[idx],
                ...toolMsg,
                auto_approved: toolMsg.auto_approved ?? arr[idx].auto_approved,
                thinking: evThinking || arr[idx].thinking,
                metrics: toolMsg.metrics ?? arr[idx].metrics,
                tool_args: toolMsg.tool_args ?? arr[idx].tool_args,
              });
            } else {
              pushMsg(arr, toolMsg);
            }
            let remainingRunningTool = '';
            for (let ri = arr.length - 1; ri >= 0; ri -= 1) {
              const rm = arr[ri];
              if (rm.role === 'tool' && rm.status === 'running') {
                remainingRunningTool = String(rm.tool_name || rm.name || rm.tool || '').trim();
                if (remainingRunningTool) break;
              }
            }
            next = {
              ...next,
              active_tool: remainingRunningTool,
              active_tool_elapsed_s: remainingRunningTool ? next.active_tool_elapsed_s : 0,
            };
            continue;
          }

          if (
            evType === 'approval' ||
            evType === 'approval_needed' ||
            evType === 'approval_required' ||
            evType === 'approval_resolved'
          ) {
            const update = approvalUpdate(evType, ev);
            if (!update) continue;
            const apprId = update.approval_id;
            const arr = ensureMutableList();
            const idx = arr.findIndex(
              (m) => m.role === 'approval' && (m.approval_id === apprId || m.id === apprId || m.id === `approval-${apprId}`)
            );
            const apprMsg = idx >= 0 ? approvalUpdate(evType, ev, arr[idx]) : update;
            if (!apprMsg) continue;
            if (idx >= 0) setAtIndex(arr, idx, apprMsg);
            else pushMsg(arr, apprMsg);
            if (apprMsg.status !== 'pending' && approvalIdOf(next.pending_approval) === apprId) {
              next = { ...next, pending_approval: null };
            }
            if (apprMsg.status === 'pending' && next.status === 'running') {
              next = { ...next, status: 'waiting_approval' };
            }
            continue;
          }

          if (evType === 'plan' || evType === 'plan_steps' || evType === 'step') {
            const steps = (ev.plan_steps ?? ev.steps) as AgentPlanStep[] | undefined;
            if (Array.isArray(steps)) {
              next = { ...next, plan_steps: steps };
            }
            continue;
          }

          if (evType === 'side_question' || evType === 'btw' || evType === 'side_question_error') {
            const evClearGen = typeof ev.clear_gen === 'number' && Number.isFinite(ev.clear_gen) ? ev.clear_gen : null;
            const floorGen = sideClearGenBySessionRef?.current?.get(streamSid) ?? 0;
            if (evClearGen !== null && evClearGen < floorGen) {
              continue;
            }
            const sq = (ev.item && typeof ev.item === 'object'
              ? ev.item
              : ev.side_question && typeof ev.side_question === 'object'
                ? ev.side_question
                : ev) as Partial<AgentSideQuestion> & { item_id?: string };
            const isFailedEv =
              evType === 'side_question_error' ||
              String(sq.status || '').toLowerCase() === 'failed' ||
              Boolean(sq.failed);
            const toolsList = normalizeSideQuestionTools(sq.tools);
            const sqThinking = typeof sq.thinking === 'string' && sq.thinking.trim() ? sq.thinking.trim() : undefined;
            const sqQuestion = String(sq.question || (isFailedEv ? ev.question : '') || '').trim();
            const sqError =
              typeof sq.error === 'string' && sq.error.trim()
                ? sq.error.trim()
                : typeof ev.error === 'string' && ev.error.trim()
                  ? ev.error.trim()
                  : undefined;
            const sqImages = normalizeMessageImages(sq.images, streamSid);
            const sqFiles =
              typeof normalizeBtwFileNames === 'function' ? normalizeBtwFileNames(sq.files) : [];
            const sqImgSig = imageListSignature(sqImages);
            const sqFileSig = sqFiles.join('\0');
            if (
              (sqQuestion || sqImages?.length || sqFiles.length > 0) &&
              (sq.answer || toolsList || sqThinking || isFailedEv || sqError)
            ) {
              const sqId = String(sq.id || sq.item_id || (isFailedEv ? ev.item_id : '') || `sq_${Date.now()}`);
              const normalized: AgentSideQuestion = {
                id: sqId,
                question: sqQuestion,
                ...(sqImages ? { images: sqImages } : {}),
                ...(sqFiles.length > 0 ? { files: sqFiles } : {}),
                answer: String(sq.answer || ''),
                ...(isFailedEv ? { status: 'failed', failed: true } : {}),
                ...(sqError ? { error: sqError } : {}),
                ...(typeof sq.stop_code === 'string' && sq.stop_code ? { stop_code: sq.stop_code } : {}),
                ...(typeof sq.stop_hint === 'string' && sq.stop_hint ? { stop_hint: sq.stop_hint } : {}),
                thinking: sqThinking,
                tools: toolsList,
                model: typeof sq.model === 'string' && sq.model ? sq.model : undefined,
                latency_ms: typeof sq.latency_ms === 'number' && Number.isFinite(sq.latency_ms) ? sq.latency_ms : undefined,
                ttft_ms: typeof sq.ttft_ms === 'number' && Number.isFinite(sq.ttft_ms) ? sq.ttft_ms : undefined,
                tok_s: typeof sq.tok_s === 'number' && Number.isFinite(sq.tok_s) ? sq.tok_s : undefined,
                input_tokens: typeof sq.input_tokens === 'number' && Number.isFinite(sq.input_tokens) ? sq.input_tokens : undefined,
                output_tokens: typeof sq.output_tokens === 'number' && Number.isFinite(sq.output_tokens) ? sq.output_tokens : undefined,
                cache_read_tokens:
                  typeof sq.cache_read_tokens === 'number' && Number.isFinite(sq.cache_read_tokens)
                    ? sq.cache_read_tokens
                    : undefined,
                cache_hit_pct:
                  typeof sq.cache_hit_pct === 'number' && Number.isFinite(sq.cache_hit_pct) ? sq.cache_hit_pct : undefined,
                ts: typeof sq.ts === 'string' && sq.ts ? sq.ts : undefined,
              };
              const existing = next.side_questions || [];
              let idx = existing.findIndex((x) => x.id === normalized.id);
              if (idx < 0 && !normalized.id.startsWith('btw_local_')) {
                for (let k = existing.length - 1; k >= 0; k -= 1) {
                  const candQ = existing[k].question.trim();
                  const candImgSig = imageListSignature(existing[k].images);
                  const candFileSig =
                    typeof normalizeBtwFileNames === 'function'
                      ? normalizeBtwFileNames(existing[k].files).join('\0')
                      : '';
                  if (
                    existing[k].id.startsWith('btw_local_') &&
                    candImgSig === sqImgSig &&
                    candFileSig === sqFileSig &&
                    (candQ === sqQuestion || (!candQ && (Boolean(sqImgSig) || sqFiles.length > 0)))
                  ) {
                    idx = k;
                    break;
                  }
                }
              }
              next = {
                ...next,
                side_questions:
                  idx >= 0
                    ? existing.map((x, i) =>
                        i === idx
                          ? {
                              ...x,
                              ...normalized,
                              images: normalized.images ?? x.images,
                              files: normalized.files ?? x.files,
                            }
                          : x
                      )
                    : [...existing, normalized],
              };
            }
            continue;
          }

          if (evType === 'side_questions_cleared') {
            if (!appliedClears.has(ev)) continue;
            next = {
              ...next,
              side_questions: [],
              side_question_queue: [],
            };
            continue;
          }

          if (evType === 'compaction' || evType === 'compacted') {
            const rawItem = (ev.item && typeof ev.item === 'object' ? ev.item : ev) as Partial<AgentMessage>;
            const compId = String(rawItem.id || `cmp_${Date.now()}`);
            const compMsg: AgentMessage = {
              ...rawItem,
              id: compId,
              role: 'compaction',
              content: String(rawItem.content || ev.summary || ''),
              tokens_before:
                typeof rawItem.tokens_before === 'number'
                  ? rawItem.tokens_before
                  : typeof ev.tokens_before === 'number'
                    ? ev.tokens_before
                    : undefined,
              tokens_after:
                typeof rawItem.tokens_after === 'number'
                  ? rawItem.tokens_after
                  : typeof ev.tokens_after === 'number'
                    ? ev.tokens_after
                    : undefined,
              dropped_messages:
                typeof rawItem.dropped_messages === 'number'
                  ? rawItem.dropped_messages
                  : typeof ev.dropped_messages === 'number'
                    ? ev.dropped_messages
                    : undefined,
              kept_messages:
                typeof rawItem.kept_messages === 'number'
                  ? rawItem.kept_messages
                  : typeof ev.kept_messages === 'number'
                    ? ev.kept_messages
                    : undefined,
              touched_sites: Array.isArray(rawItem.touched_sites)
                ? rawItem.touched_sites
                : Array.isArray(ev.touched_sites)
                  ? (ev.touched_sites as string[])
                  : undefined,
              touched_files: Array.isArray(rawItem.touched_files)
                ? rawItem.touched_files
                : Array.isArray(ev.touched_files)
                  ? (ev.touched_files as string[])
                  : undefined,
              auto: Boolean(rawItem.auto ?? ev.auto),
              ts: String(rawItem.ts || ev.ts || new Date().toISOString()),
            };
            const arr = ensureMutableList();
            const idx = arr.findIndex((m) => m.id === compId);
            if (idx >= 0) setAtIndex(arr, idx, { ...arr[idx], ...compMsg });
            else pushMsg(arr, compMsg);
            const nextCtx =
              typeof compMsg.tokens_after === 'number' && Number.isFinite(compMsg.tokens_after)
                ? compMsg.tokens_after
                : next.context_tokens;
            next = {
              ...next,
              context_tokens: nextCtx,
              usage: next.usage ? { ...next.usage, context_tokens: nextCtx } : next.usage,
            };
            continue;
          }

          if (evType === 'llm_notice') {
            const rawItem = (ev.item && typeof ev.item === 'object' ? ev.item : ev) as Partial<AgentMessage>;
            const titleStr = String(rawItem.title || rawItem.content || '').trim();
            if (titleStr) {
              const noticeId = String(
                rawItem.id || `llm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
              );
              const noticeMsg: AgentMessage = {
                ...rawItem,
                id: noticeId,
                role: 'llm_notice',
                kind: typeof rawItem.kind === 'string' ? rawItem.kind : undefined,
                level:
                  rawItem.level === 'error' || rawItem.level === 'warn' || rawItem.level === 'info'
                    ? rawItem.level
                    : 'warn',
                title: titleStr,
                content: titleStr,
                detail:
                  typeof rawItem.detail === 'string' && rawItem.detail.trim()
                    ? rawItem.detail.trim()
                    : undefined,
                profile_name: typeof rawItem.profile_name === 'string' ? rawItem.profile_name : undefined,
                model: typeof rawItem.model === 'string' ? rawItem.model : undefined,
                status_code: typeof rawItem.status_code === 'number' ? rawItem.status_code : undefined,
                ts: String(rawItem.ts || ev.ts || new Date().toISOString()),
              };
              const arr = ensureMutableList();
              const idx = arr.findIndex((m) => m.id === noticeId);
              if (idx >= 0) setAtIndex(arr, idx, { ...arr[idx], ...noticeMsg });
              else pushMsg(arr, noticeMsg);
            }
            continue;
          }

          if (evType === 'usage' || evType === 'tokens') {
            const nested = (ev.usage && typeof ev.usage === 'object' ? ev.usage : null) as Record<string, unknown> | null;
            const inTok =
              pickNum(
                next.usage?.input_tokens ?? next.input_tokens ?? 0,
                ev.input_tokens,
                ev.prompt_tokens,
                nested?.input_tokens,
                nested?.prompt_tokens
              ) ?? 0;
            const outTok =
              pickNum(
                next.usage?.output_tokens ?? next.output_tokens ?? 0,
                ev.output_tokens,
                ev.completion_tokens,
                nested?.output_tokens,
                nested?.completion_tokens
              ) ?? 0;
            const cacheRead = pickNum(
              next.usage?.cache_read_tokens ?? next.cache_read_tokens,
              ev.cache_read_tokens,
              nested?.cache_read_tokens
            );
            const cacheWrite = pickNum(
              next.usage?.cache_write_tokens ?? next.cache_write_tokens,
              ev.cache_write_tokens,
              nested?.cache_write_tokens
            );
            const ctxTok = pickNum(
              next.usage?.context_tokens ?? next.context_tokens,
              ev.context_tokens,
              nested?.context_tokens
            );
            const lastTokS = pickNum(
              next.usage?.last_tok_s ?? next.last_tok_s,
              ev.last_tok_s,
              ev.tok_s,
              nested?.last_tok_s,
              nested?.tok_s
            );
            const lastTtftMs = pickNum(
              next.usage?.last_ttft_ms ?? next.last_ttft_ms,
              ev.last_ttft_ms,
              ev.ttft_ms,
              nested?.last_ttft_ms,
              nested?.ttft_ms
            );
            next = {
              ...next,
              model: typeof ev.model === 'string' && ev.model ? ev.model : next.model,
              input_tokens: inTok,
              output_tokens: outTok,
              cache_read_tokens: cacheRead,
              cache_write_tokens: cacheWrite,
              context_tokens: ctxTok,
              last_tok_s: lastTokS,
              last_ttft_ms: lastTtftMs,
              usage: {
                ...next.usage,
                input_tokens: inTok,
                output_tokens: outTok,
                total_tokens: inTok + outTok,
                cache_read_tokens: cacheRead,
                cache_write_tokens: cacheWrite,
                context_tokens: ctxTok,
                last_tok_s: lastTokS,
                last_ttft_ms: lastTtftMs,
              },
            };
            continue;
          }

          if (evType === 'queue_updated') {
            const qList = Array.isArray(ev.queued_messages) ? (ev.queued_messages as AgentQueuedMessage[]) : [];
            next = {
              ...next,
              queued_messages: qList,
            };
            continue;
          }

          if (evType === 'session_renamed' || evType === 'title_updated') {
            const newTitle = typeof ev.title === 'string' ? ev.title.trim() : '';
            if (newTitle) {
              next = { ...next, title: newTitle };
            }
            continue;
          }

          if (evType === 'permission_mode') {
            const pm =
              ev.permission_mode === 'full_access'
                ? 'full_access'
                : ev.permission_mode === 'standard'
                  ? 'standard'
                  : null;
            if (pm) {
              next = { ...next, permission_mode: pm };
            }
            continue;
          }

          if (evType === 'side_question_queue') {
            const evClearGen = typeof ev.clear_gen === 'number' && Number.isFinite(ev.clear_gen) ? ev.clear_gen : null;
            const floorGen = sideClearGenBySessionRef?.current?.get(streamSid) ?? 0;
            if (evClearGen !== null && evClearGen < floorGen) {
              continue;
            }
            const rawQ = Array.isArray(ev.queue)
              ? ev.queue
              : Array.isArray(ev.items)
                ? ev.items
                : Array.isArray(ev.side_question_queue)
                  ? ev.side_question_queue
                  : [];
            next = {
              ...next,
              side_question_queue: typeof normalizeBtwQueue === 'function' ? normalizeBtwQueue(rawQ) : [],
            };
            continue;
          }

          if (evType === 'goal_state') {
            const gs =
              ev.goal_state && typeof ev.goal_state === 'object' ? (ev.goal_state as AgentGoalState) : null;
            next = {
              ...next,
              goal_state: gs,
              goal_active: Boolean(gs?.active),
            };
            continue;
          }

          if (evType === 'done' || evType === 'status' || evType === 'stopped' || evType === 'error') {
            const nextStatus = typeof ev.status === 'string' ? ev.status : evType === 'error' ? 'error' : evType;
            // Pro 超时可能只发 running 和上一张审批单的 ID，不能据此猜测拒绝。
            if (nextStatus === 'running' && typeof ev.approval_id === 'string' && ev.approval_id) {
              if (approvalIdOf(next.pending_approval) === ev.approval_id) {
                next = { ...next, pending_approval: null };
              }
              const rows = list ?? next.messages ?? [];
              const idx = rows.findIndex((m: AgentMessage) => m.role === 'approval' &&
                m.status === 'pending' && approvalIdOf(m) === ev.approval_id);
              if (idx >= 0) setAtIndex(ensureMutableList(), idx, { ...rows[idx], status: 'unknown' });
            }
            if (nextStatus === 'running') {
              unlockedRunningInBatch = true;
            } else if (nextStatus === 'stopped') {
              unlockedRunningInBatch = false;
            }
            const errText =
              typeof ev.error === 'string'
                ? ev.error
                : typeof ev.last_error === 'string'
                  ? ev.last_error
                  : undefined;
            next = {
              ...next,
              status: nextStatus,
              ...(nextStatus === 'idle' || (nextStatus === 'running' && !next.goal_state?.active)
                ? { goal_state: null, goal_active: false }
                : {}),
              ...(nextStatus !== 'running' ? { active_tool: '', active_tool_elapsed_s: 0 } : {}),
              error: nextStatus === 'running' ? '' : errText !== undefined ? errText : next.error,
              last_error: nextStatus === 'running' ? '' : errText !== undefined ? errText : next.last_error,
            };
          }
        }

        const nextLastSeq = batchSeq > (next.last_seq ?? -1) ? batchSeq : next.last_seq;
        if (next === prev && !list && nextLastSeq === prev.last_seq) {
          return prev;
        }
        const committed: AgentSessionDetail = {
          ...next,
          ...outcomePatch,
          last_seq: nextLastSeq,
          ...(list ? { messages: list } : {}),
        };
        cacheDetail(committed);
        return committed;
      });

      if (
        latestQueueCount !== null ||
        latestGoalActive !== null ||
        latestPermissionMode !== null ||
        latestSideQuestionQueue !== null ||
        latestRenamedTitle !== null ||
        latestStatus !== null
      ) {
        const nextCount = latestQueueCount;
        const nextGoalAct = latestGoalActive;
        const nextPerm = latestPermissionMode;
        const nextBtwQ = latestSideQuestionQueue;
        const nextTitle = latestRenamedTitle;
        const nextSt = latestStatus;
        if (nextTitle && detailCacheRef.current[streamSid]) {
          const updatedDet = { ...detailCacheRef.current[streamSid], title: nextTitle };
          detailCacheRef.current[streamSid] = updatedDet;
          writeCachedSessionDetail(updatedDet);
        }
        setSessions((prev) => {
          const nextList = prev.map((s) =>
            s.id === streamSid && (s.last_seq ?? 0) <= batchSeq
              ? {
                  ...s,
                  last_seq: batchSeq,
                  ...outcomePatch,
                  ...(nextCount !== null ? { queued_count: nextCount } : {}),
                  ...(nextGoalAct !== null ? { goal_active: nextGoalAct } : {}),
                  ...(nextPerm !== null ? { permission_mode: nextPerm } : {}),
                  ...(nextBtwQ !== null ? { side_question_queue: nextBtwQ } : {}),
                  ...(nextTitle !== null ? { title: nextTitle } : {}),
                  ...(nextSt !== null ? { status: nextSt } : {}),
                }
              : s
          );
          setViewCache('agent:sessions', nextList);
          return nextList;
        });
      }
      if (errorMessages.length > 0) {
        const lastErr = errorMessages[errorMessages.length - 1];
        push(tr(`Agent 执行异常：${lastErr}`, `Agent execution error: ${lastErr}`), 'error');
      }
      if (sideErrorMessages.length > 0) {
        const lastSideErr = sideErrorMessages[sideErrorMessages.length - 1];
        push(tr(`旁路提问失败：${lastSideErr}`, `Side Q&A failed: ${lastSideErr}`), 'error');
      }
      if (terminalReload || approvalFallbackReload) {
        scheduleTerminalReload();
      }
    };

    flushOnDetailRef.current = flushEventBatch;
    const enqueueEvent = (evType: string, ev: Record<string, unknown>) => {
      // 详情离线时至多缓存一页显示事件，超出后用最新快照恢复；不影响后端执行。
      if (sessionDetailRef.current?.id !== streamSid &&
          (refreshAfterLoad || pendingBatch.length >= SESSION_EVENT_PAGE_SIZE)) {
        refreshAfterLoad = true;
        pendingBatch = [];
        return;
      }
      pendingBatch.push({ evType, ev });
      if (batchTimer === null) {
        batchTimer = window.setTimeout(flushEventBatch, 24);
      }
    };

    const handlePayload = (rawEventType: string, rawData: string) => {
      if (closed || activeSessionIdRef.current !== streamSid) return;
      markConnected();
      if (!rawData) return;
      let ev: Record<string, unknown>;
      try {
        ev = JSON.parse(rawData) as Record<string, unknown>;
      } catch {
        return;
      }
      const evType = String(ev.type || rawEventType || 'message').toLowerCase();
      if (ev.session_id && ev.session_id !== streamSid) return;

      if (evType === 'connected' || evType === 'ping' || evType === 'keepalive' || evType === 'heartbeat') {
        if (evType === 'connected' && typeof ev.snapshot_seq === 'number' && Number.isSafeInteger(ev.snapshot_seq)) {
          subscribedSeq = ev.snapshot_seq;
          flushEventBatch();
        }
        const pingSeq = Number(ev.seq);
        if (Number.isFinite(pingSeq) && pingSeq > lastSeqRef.current) {
          void reconcileMissedEvents('ping-gap');
        }
        return;
      }

      const cursor = sessionEventCursor(lastSeqRef.current, ev);
      if (cursor === 'ignore') return;
      if (cursor === 'refresh' || (cursor === null && (activeStatusRef.current === 'stopped' || isStopGuarded(streamSid)) &&
          (evType === 'user_msg' || evType === 'user' ||
           (evType === 'status' && (ev.status === 'running' || ev.status === 'waiting_approval'))))) {
        scheduleTerminalReload();
        return;
      }
      if (cursor !== null) {
        const priorSeq = lastSeqRef.current;
        lastSeqRef.current = cursor;
        if (priorSeq >= 0 && cursor > priorSeq + 1) void loadSessionDetail(streamSid, true);
      }

      if (evType === 'stream_reset') {
        cancelTerminalReload();
        resetLiveStreamTracking();
        if (typeof clearToolTail === 'function') clearToolTail(streamSid);
        return;
      }

      if (evType === 'tool_tail') {
        if (activeStatusRef.current === 'stopped' || isStopGuarded(streamSid)) return;
        const tName = String(ev.tool_name || ev.tool || ev.name || 'tool');
        const lines = Array.isArray(ev.lines)
          ? ev.lines.map((l) => String(l ?? ''))
          : typeof ev.line === 'string'
            ? [ev.line]
            : [];
        const elapsedS =
          typeof ev.elapsed_s === 'number' && Number.isFinite(ev.elapsed_s) ? ev.elapsed_s : undefined;
        if (typeof updateToolTail === 'function' && lines.length > 0) {
          updateToolTail(streamSid, tName, lines, elapsedS, Boolean(ev.append));
        }
        return;
      }

      if (evType === 'status') {
        const stLower = String(ev.status || '').toLowerCase();
        if (stLower === 'running') {
          if (stoppedGuardRef.current?.sessionId === streamSid) {
            stoppedGuardRef.current = null;
          }
          stoppedIdsGuardRef.current.delete(streamSid);
          activeStatusRef.current = 'running';
          isBusyRef.current = true;
          setSessionDetail((prev) =>
            prev && prev.id === streamSid && prev.status !== 'running' ? { ...prev, status: 'running' } : prev
          );
        } else if (stLower === 'waiting_approval') {
          if (typeof clearToolTail === 'function') clearToolTail(streamSid);
        } else if (stLower === 'stopped') {
          stoppedGuardRef.current = { sessionId: streamSid, ts: Date.now() };
          activeStatusRef.current = 'stopped';
          isBusyRef.current = false;
          resetLiveStreamTracking();
          setSessionDetail((prev) =>
            prev && prev.id === streamSid && prev.status !== 'stopped' ? { ...prev, status: 'stopped' } : prev
          );
        }
      } else if (evType === 'stopped') {
        stoppedGuardRef.current = { sessionId: streamSid, ts: Date.now() };
        activeStatusRef.current = 'stopped';
        isBusyRef.current = false;
        resetLiveStreamTracking();
        setSessionDetail((prev) =>
          prev && prev.id === streamSid && prev.status !== 'stopped' ? { ...prev, status: 'stopped' } : prev
        );
      } else if (evType === 'user_msg' || evType === 'user') {
        if (stoppedGuardRef.current?.sessionId === streamSid) {
          stoppedGuardRef.current = null;
        }
        stoppedIdsGuardRef.current.delete(streamSid);
        if (activeStatusRef.current === 'stopped') {
          activeStatusRef.current = 'running';
          isBusyRef.current = true;
          setSessionDetail((prev) =>
            prev && prev.id === streamSid && prev.status === 'stopped' ? { ...prev, status: 'running' } : prev
          );
        }
      }

      const stopGuarded =
        activeStatusRef.current === 'stopped' || isStopGuarded(streamSid);

      if (evType === 'thinking_delta' || evType === 'reasoning_delta') {
        if (stopGuarded) return;
        const chunk = String(ev.delta ?? ev.text ?? ev.thinking ?? ev.content ?? '');
        if (chunk) {
          cancelTerminalReload();
          liveStreamStore.appendThinking(chunk);
          if (activeStatusRef.current !== 'running') {
            activeStatusRef.current = 'running';
            setSessionDetail((prev) =>
              prev && prev.id === streamSid && prev.status !== 'running' ? { ...prev, status: 'running' } : prev
            );
          }
        }
        return;
      }

      if (evType === 'delta' || evType === 'token' || evType === 'text_delta' || evType === 'assistant_delta') {
        if (stopGuarded) return;
        const chunk = String(ev.delta ?? ev.text ?? ev.content ?? '');
        if (chunk) {
          cancelTerminalReload();
          liveStreamStore.appendText(chunk);
          if (activeStatusRef.current !== 'running') {
            activeStatusRef.current = 'running';
            setSessionDetail((prev) =>
              prev && prev.id === streamSid && prev.status !== 'running' ? { ...prev, status: 'running' } : prev
            );
          }
        }
        return;
      }

      if (evType === 'tool_call_delta') {
        if (stopGuarded) return;
        const tName = String(ev.name || ev.tool_name || 'tool');
        const deltaChars = Math.max(0, Number(ev.delta_chars ?? 0) || 0);
        const totalChars = Math.max(0, Number(ev.total_chars ?? 0) || 0);
        const preview = typeof ev.preview === 'string' ? ev.preview : '';
        cancelTerminalReload();
        liveStreamStore.setToolCall({ name: tName, chars: totalChars, preview }, deltaChars);
        if (activeStatusRef.current !== 'running') {
          activeStatusRef.current = 'running';
          setSessionDetail((prev) =>
            prev && prev.id === streamSid && prev.status !== 'running' ? { ...prev, status: 'running' } : prev
          );
        }
        return;
      }

      enqueueEvent(evType, ev);
    };

    let connectSeq = 0;

    const scheduleReconnect = () => {
      if (closed) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden' && !isBusyRef.current) {
        setSseState('idle');
        return;
      }
      setSseState('reconnecting');
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
      const delay = Math.min(6000, Math.round(1000 * Math.pow(1.5, Math.min(retryAttempt, 5))));
      retryAttempt += 1;
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        void connect();
      }, delay);
    };

    const reconcileMissedEvents = async (reason: string) => {
      if (closed || activeSessionIdRef.current !== streamSid || reconcileInFlight) return;
      reconcileInFlight = true;
      try {
        const afterSeq = lastSeqRef.current;
        if (afterSeq > 0) {
          const res = await apiFetch<{
            ok?: boolean;
            events?: Array<Record<string, unknown>>;
            last_seq?: number;
            has_more?: boolean;
          }>(`/api/agent/sessions/${encodeURIComponent(streamSid)}/events?after_seq=${afterSeq}&limit=${SESSION_EVENT_PAGE_SIZE}`);
          if (closed || activeSessionIdRef.current !== streamSid) return;
          if (lastSeqRef.current !== afterSeq) {
            // 正在等补漏请求时实况已经前进，重新读详情，不能按旧顺序再追加。
            void loadSessionDetail(streamSid, true);
            return;
          }
          const missed = Array.isArray(res?.events) ? res.events : [];
          if (missed.length > 0) {
            for (const mev of missed) {
              if (!mev || typeof mev !== 'object') continue;
              if (mev.session_id && mev.session_id !== streamSid) continue;
              const mType = String(mev.type || 'message').toLowerCase();
              const mSeq = sessionEventCursor(lastSeqRef.current, mev);
              if (typeof mSeq !== 'number') continue;
              lastSeqRef.current = mSeq;
              enqueueEvent(mType, mev);
            }
            if (res?.has_more) {
              void loadSessionDetail(streamSid, true);
              void loadSessions(false);
            }
            // SSE 连接自称在线却漏掉了服务端已落盘事件 → 立即强断重连恢复实时流
            if (reason === 'watchdog' || reason === 'ping-gap') {
              wasDisconnected = true;
              es?.close();
              es = null;
              retryAttempt = 0;
              void connect();
            }
            return;
          }
          if (typeof res?.last_seq === 'number' && res.last_seq > lastSeqRef.current) {
            lastSeqRef.current = res.last_seq;
            void loadSessionDetail(streamSid, true);
            void loadSessions(false);
            return;
          }
          // 长时间无任何增量且当前显示运行中或挂着流式气泡时，兜底核对一次会话状态防静默结束
          const snap = liveStreamStore.getSnapshot();
          const hasStuckLive = Boolean(snap.text || snap.thinking || snap.toolCall);
          const nowMs = performance.now();
          if ((hasStuckLive || reason === 'reconnect') && nowMs - lastSilentFullSyncAt >= 15000) {
            lastSilentFullSyncAt = nowMs;
            void loadSessionDetail(streamSid, true);
            void loadSessions(false);
          }
        } else {
          const nowMs = performance.now();
          if (nowMs - lastSilentFullSyncAt >= 6000) {
            lastSilentFullSyncAt = nowMs;
            void loadSessionDetail(streamSid, true);
            void loadSessions(false);
          }
        }
      } catch {
        // ignore transient poll failure; watchdog retries next cycle
      } finally {
        reconcileInFlight = false;
      }
    };

    const connect = async () => {
      if (closed) return;
      const mySeq = ++connectSeq;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      const basePath = `/api/agent/sessions/${encodeURIComponent(activeSessionId)}/stream`;
      const pathWithSeq = lastSeqRef.current > 0 ? `${basePath}?after_seq=${lastSeqRef.current}` : basePath;
      let nextEs: EventSource;
      try {
        nextEs = await openAuthedEventSource(pathWithSeq);
      } catch {
        if (closed || mySeq !== connectSeq) return;
        wasDisconnected = true;
        scheduleReconnect();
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
        const needCatchUp = wasDisconnected;
        wasDisconnected = false;
        markConnected();
        if (needCatchUp) {
          void reconcileMissedEvents('reconnect');
        }
      };

      es.onopen = onOpen;
      if (es.readyState === EventSource.OPEN) {
        onOpen();
      }

      es.onmessage = (e) => {
        if (closed || es !== nextEs) return;
        handlePayload('message', e.data);
      };

      const namedEvents = [
        'assistant_msg',
        'user',
        'user_msg',
        'steer',
        'steering',
        'queue_updated',
        'goal_state',
        'permission_mode',
        'tool_tail',
        'side_question_queue',
        'side_questions_cleared',
        'side_question_status',
        'side_question_error',
        'session_renamed',
        'session_rewound',
        'title_updated',
        'llm_notice',
        'stream_reset',
        'side_question',
        'btw',
        'compaction',
        'compacted',
        'thinking_delta',
        'reasoning_delta',
        'delta',
        'token',
        'text_delta',
        'assistant_delta',
        'tool_call_delta',
        'tool',
        'tool_start',
        'tool_call',
        'tool_result',
        'tool_end',
        'approval',
        'approval_needed',
        'approval_required',
        'approval_resolved',
        'plan',
        'plan_steps',
        'step',
        'usage',
        'tokens',
        'status',
        'done',
        'stopped',
        'error',
        'ping',
      ];
      for (const name of namedEvents) {
        es.addEventListener(name, (evt) => {
          if (closed || es !== nextEs) return;
          const me = evt as MessageEvent;
          handlePayload(name, me.data);
        });
      }

      es.onerror = () => {
        if (closed || es !== nextEs) return;
        wasDisconnected = true;
        es?.close();
        es = null;
        scheduleReconnect();
      };
    };

    const ensureLiveAndCatchUp = (forceReconnect = false) => {
      if (closed) return;
      const dead = !es || es.readyState === EventSource.CLOSED;
      if (forceReconnect || dead) {
        if (es) {
          es.close();
          es = null;
        }
        wasDisconnected = true;
        retryAttempt = 0;
        void connect();
      }
      const snap = liveStreamStore.getSnapshot();
      if (forceReconnect || isBusyRef.current || snap.text || snap.thinking || snap.toolCall) {
        void reconcileMissedEvents(forceReconnect ? 'manual' : 'focus');
      }
    };

    reconnectSseRef.current = () => ensureLiveAndCatchUp(true);

    const onVisibilityChange = () => {
      if (closed) return;
      if (document.visibilityState === 'hidden' && !isBusyRef.current) {
        connectSeq += 1;
        if (retryTimer !== null) {
          window.clearTimeout(retryTimer);
          retryTimer = null;
        }
        if (es) {
          wasDisconnected = true;
          es.close();
          es = null;
          setSseState('idle');
        }
      } else if (document.visibilityState === 'visible') {
        ensureLiveAndCatchUp(false);
      }
    };

    const onWindowFocus = () => {
      if (closed || document.visibilityState === 'hidden') return;
      ensureLiveAndCatchUp(false);
    };

    // 4s 运行态实时看门狗：SSE 断线永不永久放弃，静默半开连接自动用 68B 增量 /events 对账并强拉重连
    const watchdogTimer = window.setInterval(() => {
      if (closed || activeSessionIdRef.current !== streamSid) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden' && !isBusyRef.current) return;
      const snap = liveStreamStore.getSnapshot();
      const activeOrStreaming = Boolean(isBusyRef.current || snap.text || snap.thinking || snap.toolCall);
      const isClosed = !es || es.readyState === EventSource.CLOSED;
      if (isClosed) {
        if (retryTimer === null) {
          wasDisconnected = true;
          void connect();
        }
        if (activeOrStreaming) {
          void reconcileMissedEvents('offline-poll');
        }
        return;
      }
      if (!activeOrStreaming) return;
      const silentMs = performance.now() - lastSseActivityAt;
      if (silentMs >= 26_000) {
        void reconcileMissedEvents('watchdog');
      }
      if (silentMs >= 42_000) {
        wasDisconnected = true;
        es?.close();
        es = null;
        retryAttempt = 0;
        void connect();
      }
    }, 4000);

    if (typeof document === 'undefined' || document.visibilityState !== 'hidden' || isBusyRef.current) {
      void connect();
    } else {
      setSseState('idle');
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onWindowFocus);

    return () => {
      closed = true;
      reconnectSseRef.current = null;
      flushOnDetailRef.current = null;
      window.clearInterval(watchdogTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onWindowFocus);
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      if (batchTimer !== null) window.clearTimeout(batchTimer);
      cancelTerminalReload();
      pendingBatch = [];
      es?.close();
    };
  }, [activeSessionId, clearToolTail, closeHistoryPreview, handleBtwClearedEvent, handleBtwStatusEvent, isStopGuarded, liveStreamStore, loadSessionDetail, loadSessions, push, reconcileBtwStreamOnServerItem, resetLiveStreamTracking, updateToolTail]);

  useEffect(() => {
    if (sessionDetail?.id === activeSessionId) flushOnDetailRef.current?.();
  }, [activeSessionId, sessionDetail?.id]);

  const resolvedSelectedProfileId = selectedProfileId === FOLLOW_GLOBAL_VALUE ? '' : selectedProfileId;

  const applySessionLlmStateLocal = useCallback(
    (
      sid: string,
      state: { profileId: string; model: string; reasoningEffort: SessionReasoningEffort }
    ) => {
      const uiProfile = state.profileId ? state.profileId : FOLLOW_GLOBAL_VALUE;
      if (activeSessionIdRef.current === sid) {
        setSelectedProfileId(uiProfile);
        setSelectedModelOverride(state.model);
        setSelectedReasoningEffort(state.reasoningEffort);
      }
      setSessionDetail((prev) =>
        prev && prev.id === sid
          ? {
              ...prev,
              llm_profile_id: state.profileId,
              llm_model: state.model,
              llm_reasoning_effort: state.reasoningEffort,
            }
          : prev
      );
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sid
            ? {
                ...s,
                llm_profile_id: state.profileId,
                llm_model: state.model,
                llm_reasoning_effort: state.reasoningEffort,
              }
            : s
        )
      );
      if (detailCacheRef.current[sid]) {
        const updated = {
          ...detailCacheRef.current[sid],
          llm_profile_id: state.profileId,
          llm_model: state.model,
          llm_reasoning_effort: state.reasoningEffort,
        };
        cacheDetail(updated);
      }
    },
    [cacheDetail]
  );

  const handleSelectSessionProfile = useCallback(
    (nextVal: string) => {
      const normalized = nextVal || FOLLOW_GLOBAL_VALUE;
      // 重选当前已激活渠道保持无操作，绝不清空独立模型与思考档位
      if (normalized === selectedProfileIdRef.current) return;
      const prevProfileId = selectedProfileIdRef.current;
      const prevModelOverride = selectedModelOverrideRef.current;
      const prevReasoningEffort = selectedReasoningEffortRef.current;
      const prevPersistProfileId = prevProfileId === FOLLOW_GLOBAL_VALUE ? '' : prevProfileId;
      const persistId = normalized === FOLLOW_GLOBAL_VALUE ? '' : normalized;
      const nextState = {
        profileId: persistId,
        model: '',
        reasoningEffort: '' as SessionReasoningEffort,
      };

      const sid = activeSessionIdRef.current;
      if (!sid) {
        setSelectedProfileId(normalized);
        setSelectedModelOverride('');
        setSelectedReasoningEffort('');
        return;
      }
      const prevCached = detailCacheRef.current[sid];
      const baselineState = {
        profileId: prevCached?.llm_profile_id ?? prevPersistProfileId,
        model: prevCached?.llm_model ?? prevModelOverride,
        reasoningEffort: normalizeSessionReasoningEffort(prevCached?.llm_reasoning_effort ?? prevReasoningEffort),
      };
      applySessionLlmStateLocal(sid, nextState);
      sessionLlmPatchQueueRef.current?.enqueue(sid, {
        nextState,
        baselineState,
        payload: { llm_profile_id: persistId, llm_model: '', llm_reasoning_effort: '' },
        onRollback: (confirmed, err) => {
          push(
            err instanceof Error ? err.message : tr('切换会话渠道失败，已恢复原配置', 'Failed to switch session provider'),
            'error'
          );
          applySessionLlmStateLocal(sid, confirmed);
        },
      });
    },
    [applySessionLlmStateLocal, push]
  );

  const hasNewSessionDraft = useMemo(() => {
    const c = (composerBySession[NEW_SESSION_DRAFT_KEY] || '').trim();
    const b = (btwDraftBySession[NEW_SESSION_DRAFT_KEY] || '').trim();
    const m = draftMetaBySession[NEW_SESSION_DRAFT_KEY];
    const u = (m?.targetUrl || '').trim();
    const inst = (m?.instruction || '').trim();
    const af = Boolean(m?.autofix);
    const up = (pendingUploadsBySession[NEW_SESSION_DRAFT_KEY]?.length || 0) > 0;
    const bImg = (btwPendingImagesBySession[NEW_SESSION_DRAFT_KEY]?.length || 0) > 0;
    return Boolean(c || b || u || inst || af || up || bImg || failedDraftsBySession[NEW_SESSION_DRAFT_KEY]?.length);
  }, [
    composerBySession,
    btwDraftBySession,
    draftMetaBySession,
    pendingUploadsBySession,
    btwPendingImagesBySession,
    failedDraftsBySession,
  ]);

  const newDraftPreviewTitle = useMemo(() => {
    const m = draftMetaBySession[NEW_SESSION_DRAFT_KEY];
    const c = (composerBySession[NEW_SESSION_DRAFT_KEY] || '').trim();
    const u = (m?.targetUrl || '').trim();
    const inst = (m?.instruction || '').trim();
    const b = (btwDraftBySession[NEW_SESSION_DRAFT_KEY] || '').trim();
    if (m?.autofix?.project) {
      return isEn ? `Fix · ${m.autofix.project}` : `修站 · ${m.autofix.project}`;
    }
    if (u) {
      return extractHostTitle(u);
    }
    const firstLine = (c || inst || b).split(/\r?\n/)[0]?.trim() || '';
    if (firstLine) {
      return firstLine.length > 28 ? `${firstLine.slice(0, 28)}…` : firstLine;
    }
    return t('新对话', 'New chat');
  }, [composerBySession, btwDraftBySession, draftMetaBySession, isEn, t]);

  const clearNewDraftStorage = useCallback(() => {
    setFailedDraftsBySession((prev) => {
      const rest = { ...prev };
      delete rest[NEW_SESSION_DRAFT_KEY];
      return rest;
    });
    setComposerBySession((prev) => {
      if (!(NEW_SESSION_DRAFT_KEY in prev)) return prev;
      const rest = { ...prev };
      delete rest[NEW_SESSION_DRAFT_KEY];
      return rest;
    });
    setBtwDraftBySession((prev) => {
      if (!(NEW_SESSION_DRAFT_KEY in prev)) return prev;
      const rest = { ...prev };
      delete rest[NEW_SESSION_DRAFT_KEY];
      return rest;
    });
    setDraftMetaBySession((prev) => {
      if (!(NEW_SESSION_DRAFT_KEY in prev)) return prev;
      const rest = { ...prev };
      delete rest[NEW_SESSION_DRAFT_KEY];
      return rest;
    });
    setPendingUploadsBySession((prev) => {
      if (!(NEW_SESSION_DRAFT_KEY in prev)) return prev;
      const rest = { ...prev };
      delete rest[NEW_SESSION_DRAFT_KEY];
      return rest;
    });
    setBtwPendingImagesBySession((prev) => {
      if (!(NEW_SESSION_DRAFT_KEY in prev)) return prev;
      const rest = { ...prev };
      delete rest[NEW_SESSION_DRAFT_KEY];
      return rest;
    });
  }, []);

  const migrateNewDraftToSession = useCallback(
    (
      newSid: string,
      opts?: { skipComposer?: boolean; skipBtw?: boolean; clearMeta?: boolean }
    ) => {
      if (!newSid || newSid === NEW_SESSION_DRAFT_KEY) return;
      setFailedDraftsBySession((prev) => {
        if (!prev[NEW_SESSION_DRAFT_KEY]) return prev;
        const rest = { ...prev, [newSid]: prev[NEW_SESSION_DRAFT_KEY] };
        delete rest[NEW_SESSION_DRAFT_KEY];
        return rest;
      });
      if (!opts?.skipComposer) {
        setComposerBySession((prev) => {
          const val = prev[NEW_SESSION_DRAFT_KEY];
          if (!val) return prev;
          const rest = { ...prev };
          delete rest[NEW_SESSION_DRAFT_KEY];
          if (!rest[newSid]) {
            rest[newSid] = val;
          }
          return rest;
        });
      }
      if (!opts?.skipBtw) {
        setBtwDraftBySession((prev) => {
          const val = prev[NEW_SESSION_DRAFT_KEY];
          if (!val) return prev;
          const rest = { ...prev };
          delete rest[NEW_SESSION_DRAFT_KEY];
          if (!rest[newSid]) {
            rest[newSid] = val;
          }
          return rest;
        });
      }
      setDraftMetaBySession((prev) => {
        const metaVal = prev[NEW_SESSION_DRAFT_KEY];
        if (!metaVal) return prev;
        const rest = { ...prev };
        delete rest[NEW_SESSION_DRAFT_KEY];
        if (!opts?.clearMeta && !rest[newSid]) {
          rest[newSid] = metaVal;
        }
        return rest;
      });
    },
    []
  );

  const enterNewSessionDraft = useCallback(
    (opts?: { focusComposer?: boolean }) => {
      setShowSessionList(false);
      const alreadyInNew = !activeSessionIdRef.current;
      suppressAutoSelectRef.current = true;
      if (!alreadyInNew) {
        lastRealSessionIdRef.current = activeSessionIdRef.current;
        activeSessionIdRef.current = '';
        activeStatusRef.current = 'idle';
        isBusyRef.current = false;
        lastSeqRef.current = -1;
        stickBottomRef.current = true;
        instantScrollPendingRef.current = false;
        prependAnchorRef.current = null;
        setUserScrolledUp(false);
        setChatViewFilter('all');
        cancelReclaimTimer();
        setVisibleBlockLimit(INITIAL_VISIBLE_BLOCKS);
        resetLiveStreamTracking();
        setSessionDetail(null);
        setDetailLoading(false);
        setSelectedProfileId(FOLLOW_GLOBAL_VALUE);
        setSelectedModelOverride('');
        setSelectedReasoningEffort('');
        draftPermissionTouchedRef.current = false;
        setDraftPermissionMode(defaultPermissionModeRef.current);
        setRenamingSessionId(null);
        setBtwOpen(false);
        setActiveSessionId('');
      }
      if (opts?.focusComposer !== false) {
        window.requestAnimationFrame(() => composerRef.current?.focus());
      }
    },
    [cancelReclaimTimer, resetLiveStreamTracking]
  );

  // 未取得真实会话 ID 之前，不能清空并复用同一个欢迎页草稿键。
  const creatingFromWelcome =
    uploadOwner === NEW_SESSION_DRAFT_KEY || sending || launching || btwSending || btwUploadingImage;
  const discardNewSessionDraft = useCallback(
    (e?: React.MouseEvent) => {
      e?.stopPropagation();
      if (creatingFromWelcome) return;
      clearNewDraftStorage();
      draftPermissionTouchedRef.current = false;
      setDraftPermissionMode(defaultPermissionModeRef.current);
      if (!activeSessionIdRef.current) {
        const fallback =
          sessions.find((s) => s.id === lastRealSessionIdRef.current)?.id ||
          sessions[0]?.id ||
          '';
        if (fallback) {
          selectSession(fallback);
        } else {
          suppressAutoSelectRef.current = false;
        }
      }
    },
    [clearNewDraftStorage, creatingFromWelcome, selectSession, sessions]
  );

  const handleCreateSession = async (opts?: {
    title?: string;
    target_url?: string;
    llm_profile_id?: string;
    llm_model?: string;
    llm_reasoning_effort?: SessionReasoningEffort;
  }) => {
    const latestProfSel = selectedProfileIdRef.current;
    const latestResolvedProf = latestProfSel === FOLLOW_GLOBAL_VALUE ? '' : latestProfSel;
    const profToSave =
      opts?.llm_profile_id !== undefined
        ? opts.llm_profile_id === FOLLOW_GLOBAL_VALUE
          ? ''
          : opts.llm_profile_id
        : latestResolvedProf;
    const modelToSave = opts?.llm_model !== undefined ? opts.llm_model : selectedModelOverrideRef.current;
    const effortToSave =
      opts?.llm_reasoning_effort !== undefined ? opts.llm_reasoning_effort : selectedReasoningEffortRef.current;
    const res = await apiFetch<AgentSessionDetail | { session: AgentSessionDetail }>('/api/agent/sessions', {
      method: 'POST',
      body: JSON.stringify({
        title: opts?.title || t('新注册任务会话', 'New Agent Session'),
        target_url: opts?.target_url || '',
        llm_profile_id: profToSave,
        llm_model: modelToSave || '',
        llm_reasoning_effort: effortToSave || '',
        permission_mode: draftPermissionModeRef.current,
      }),
    });
    const created = ('session' in res && res.session ? res.session : res) as AgentSessionDetail;
    lastSessionCreateTsRef.current = Date.now();
    cacheDetail(created);
    setSessions((prev) => {
      const nextList = [created, ...prev.filter((s) => s.id !== created.id)];
      setViewCache('agent:sessions', nextList);
      return nextList;
    });
    // 创建完成时可能已经切到别的会话，不能抢回正在编辑的对话。
    if (activeSessionIdRef.current === activeSessionId) {
      suppressAutoSelectRef.current = false;
      skipNextDetailLoadRef.current = created.id;
      activeSessionIdRef.current = created.id;
      setActiveSessionId(created.id);
      setSessionDetail(created);
    }
    return created;
  };

  const handleNewSessionClick = () => {
    // 懒创建新对话草稿：不立即向后端落盘空会话，连点不重复堆积，未输入切走自动清除
    enterNewSessionDraft({ focusComposer: true });
  };

  const startRenameSession = (s: AgentSessionSummary) => {
    renameCancelledRef.current = false;
    renameSavingRef.current = false;
    setRenamingSessionId(s.id);
    setRenameDraft(s.title || '');
  };

  const cancelRenameSession = () => {
    renameCancelledRef.current = true;
    setRenamingSessionId(null);
    setRenameDraft('');
  };

  const commitRenameSession = async (sid: string) => {
    if (renameSavingRef.current || renameCancelledRef.current) return;
    const nextTitle = renameDraft.trim();
    const existing = sessions.find((item) => item.id === sid);
    if (!nextTitle || nextTitle === (existing?.title || '').trim()) {
      setRenamingSessionId((curr) => (curr === sid ? null : curr));
      setRenameDraft('');
      return;
    }
    renameSavingRef.current = true;
    setRenameSaving(true);
    try {
      const res = await apiFetch<
        AgentSessionDetail | { ok?: boolean; session?: AgentSessionDetail; title?: string }
      >(`/api/agent/sessions/${encodeURIComponent(sid)}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: nextTitle }),
      });
      const savedTitle =
        (res && typeof res === 'object' && 'session' in res && res.session?.title) ||
        (res && typeof res === 'object' && 'title' in res && typeof res.title === 'string' && res.title) ||
        nextTitle;
      setSessions((prev) => {
        const nextList = prev.map((item) => (item.id === sid ? { ...item, title: savedTitle } : item));
        setViewCache('agent:sessions', nextList);
        return nextList;
      });
      if (detailCacheRef.current[sid]) {
        detailCacheRef.current[sid] = { ...detailCacheRef.current[sid], title: savedTitle };
      }
      setSessionDetail((prev) => (prev && prev.id === sid ? { ...prev, title: savedTitle } : prev));
      setRenamingSessionId((curr) => (curr === sid ? null : curr));
      setRenameDraft('');
      push(t('会话标题已更新', 'Session title updated'), 'success');
    } catch (e) {
      push(e instanceof Error ? e.message : t('重命名会话失败', 'Failed to rename session'), 'error');
    } finally {
      renameSavingRef.current = false;
      setRenameSaving(false);
    }
  };

  const handleToggleSessionFlag = useCallback(
    async (
      e: React.MouseEvent | null,
      target: { id: string; pinned?: boolean; archived?: boolean },
      field: 'pinned' | 'archived'
    ) => {
      e?.stopPropagation();
      const nextVal = !target[field];
      try {
        await apiFetch(`/api/agent/sessions/${encodeURIComponent(target.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ [field]: nextVal }),
        });
        setSessions((prev) => {
          const nextList = prev.map((item) => (item.id === target.id ? { ...item, [field]: nextVal } : item));
          setViewCache('agent:sessions', nextList);
          return nextList;
        });
        if (detailCacheRef.current[target.id]) {
          detailCacheRef.current[target.id] = { ...detailCacheRef.current[target.id], [field]: nextVal };
        }
        setSessionDetail((prev) => (prev && prev.id === target.id ? { ...prev, [field]: nextVal } : prev));
        if (field === 'pinned') {
          push(nextVal ? t('已置顶会话', 'Session pinned') : t('已取消置顶', 'Session unpinned'), 'success');
        } else {
          push(nextVal ? t('已归档会话', 'Session archived') : t('已恢复归档会话', 'Session unarchived'), 'success');
        }
      } catch (err) {
        push(err instanceof Error ? err.message : t('更新会话状态失败', 'Failed to update session'), 'error');
      }
    },
    [push, t]
  );

  const handleForkSession = useCallback(
    async (messageId?: string) => {
      const sid = activeSessionIdRef.current;
      if (!sid) return;
      try {
        const res = await apiFetch<AgentSessionDetail | { ok?: boolean; session?: AgentSessionDetail }>(
          `/api/agent/sessions/${encodeURIComponent(sid)}/fork`,
          {
            method: 'POST',
            body: JSON.stringify({ message_id: messageId || '' }),
          }
        );
        const forked = ('session' in res ? res.session : res) as AgentSessionDetail | undefined;
        if (('ok' in res && res.ok !== true) || !forked?.id || forked.id === sid || !Array.isArray(forked.messages)) {
          throw new Error(t('未能确认分叉会话，保留当前会话', 'Fork unconfirmed. Kept the current session.'));
        }
        lastSessionCreateTsRef.current = Date.now();
        cacheDetail(forked);
        setSessions((prev) => {
          const nextList = [forked, ...prev.filter((item) => item.id !== forked.id)];
          setViewCache('agent:sessions', nextList);
          return nextList;
        });
        if (activeSessionIdRef.current !== sid) return;
        suppressAutoSelectRef.current = false;
        skipNextDetailLoadRef.current = forked.id;
        activeSessionIdRef.current = forked.id;
        setShowSessionList(false);
        setActiveSessionId(forked.id);
        setSessionDetail(forked);
        push(
          messageId
            ? t('已从该节点分叉出新会话', 'Forked new session from selected turn')
            : t('已分叉出新会话', 'Forked new session'),
          'success'
        );
      } catch (err) {
        push(err instanceof Error ? err.message : t('分叉会话失败', 'Failed to fork session'), 'error');
      }
    },
    [cacheDetail, push, t]
  );

  const handleRewindFromMessage = useCallback(
    async (messageId: string) => {
      const sid = activeSessionIdRef.current;
      if (!sid || !messageId || historyEdit || isBusyRef.current || sending || uploadOwnerRef.current === sid) return;
      const origin = sessionDetailRef.current;
      const original = origin?.id === sid ? origin.messages?.find((m) => m.id === messageId) : undefined;
      const sendAtStart = lastUserSendTsRef.current.get(sid);
      setHistoryEdit({ sid, kind: 'rewind' });
      try {
        const res = await apiFetch<{
          ok?: boolean; rewound_text?: string; rewound_images?: AgentMessageImage[]; session?: AgentSessionDetail;
        }>(
          `/api/agent/sessions/${encodeURIComponent(sid)}/rewind`,
          {
            method: 'POST',
            body: JSON.stringify({ message_id: messageId }),
          }
        );
        if (deletedSessionIdsRef.current.has(sid)) return;
        const nextDetail = res?.session;
        if (res?.ok !== true || nextDetail?.id !== sid || !Array.isArray(nextDetail.messages) ||
            nextDetail.messages.some((m) => m.id === messageId)) {
          throw new Error(t('未能确认回溯结果，原草稿已保留', 'Rewind unconfirmed. Existing draft retained.'));
        }
        // POST 快照早于回溯事件；只恢复原稿，不覆盖其他标签页已推进的会话。
        const responseSeq = nextDetail.last_seq ?? -1;
        const isCurrent = activeSessionIdRef.current === sid;
        const cached = detailCacheRef.current[sid];
        if (!rewindFloorRef.current.has(sid) && lastUserSendTsRef.current.get(sid) === sendAtStart &&
            responseSeq >= (cached?.last_seq ?? -1) && (isCurrent ? responseSeq >= lastSeqRef.current : !!cached)) {
          cacheDetail(nextDetail);
          if (isCurrent) {
            closeHistoryPreview(sid);
            detailFetchSeqRef.current += 1;
            setSessionDetail(nextDetail);
          }
          setSessions((prev) => {
            const nextList = prev.map((item) =>
              item.id === nextDetail.id && (item.last_seq ?? -1) <= responseSeq
                ? {
                    ...item,
                    steps_count: nextDetail.steps_count,
                    status: nextDetail.status,
                    last_seq: nextDetail.last_seq ?? item.last_seq,
                    stop_code: nextDetail.stop_code,
                    goal_status: null,
                    goal_active: false,
                    context_tokens: nextDetail.context_tokens,
                    error: nextDetail.error,
                    updated_at: nextDetail.updated_at,
                  }
                : item
            );
            setViewCache('agent:sessions', nextList);
            return nextList;
          });
        }
        const restored = typeof res?.rewound_text === 'string' ? res.rewound_text : original?.content || '';
        const images = normalizeMessageImages(res?.rewound_images ?? original?.images, sid) || [];
        const uploads = images.map((image) => ({
          ...image, path: image.subpath || `uploads/${image.name}`, size_bytes: image.size_bytes ?? 0, is_image: true,
        }));
        if (restored || uploads.length) {
          recoverDraft(sid, { text: restored, uploads });
          if (activeSessionIdRef.current === sid) {
            setSlashDismissed(false);
            window.requestAnimationFrame(() => {
              const el = composerRef.current;
              if (!el || activeSessionIdRef.current !== sid) return;
              el.focus();
              const endPos = el.value.length;
              el.setSelectionRange(endPos, endPos);
            });
          }
        }
        if (activeSessionIdRef.current === sid) {
          push(t('已回溯，原消息已保留为草稿', 'Rewound. Original message saved as a draft.'), 'success');
        }
      } catch (err) {
        push(err instanceof Error ? err.message : t('回溯失败', 'Failed to rewind session'), 'error');
      } finally {
        setHistoryEdit(null);
      }
    },
    [cacheDetail, closeHistoryPreview, historyEdit, sending, recoverDraft, push, t]
  );

  const handleUploadAttachment = async (
    filesInput: File | File[] | FileList,
    pasteText?: string,
    onSuccessSid?: (uploadedSid: string, uploadedSourceNames: string[]) => void
  ): Promise<boolean> => {
    // 在读取文件头之前锁定归属；欢迎页草稿在建会话后跟随新的 ID。
    let sid = activeSessionIdRef.current;
    const restorePaste = () => {
      if (!pasteText || deletedSessionIdsRef.current.has(sid)) return;
      setComposerText(
        (cur) => `${cur}${cur && !cur.endsWith('\n') ? '\n' : ''}${pasteText}`,
        sid || NEW_SESSION_DRAFT_KEY
      );
    };
    if (uploadOwnerRef.current || sending || (!sid && creatingFromWelcome)) {
      if (pasteText) restorePaste();
      else push(t('正在发送或上传，请稍后再添加附件', 'Wait for the current send or upload to finish'), 'info');
      return false;
    }
    const fileList = Array.isArray(filesInput)
      ? filesInput
      : filesInput instanceof File
        ? [filesInput]
        : Array.from(filesInput);
    if (fileList.length === 0) return false;

    const validFiles: File[] = [];
    for (const f of fileList) {
      if (f.size > MAX_ATTACHMENT_BYTES) {
        const sizeMb = (f.size / (1024 * 1024)).toFixed(2);
        push(
          isEn
            ? `Attachment "${f.name}" exceeds the 5 MB limit (${sizeMb} MB)`
            : `附件「${f.name}」超过 5MB 上限（当前 ${sizeMb} MB）`,
          'error'
        );
      } else {
        validFiles.push(f);
      }
    }
    if (validFiles.length === 0) {
      restorePaste();
      return false;
    }

    uploadOwnerRef.current = sid || NEW_SESSION_DRAFT_KEY;
    setUploadOwner(uploadOwnerRef.current);
    try {
      if (validFiles.length === 1) {
        const f0 = validFiles[0];
        const lowName = f0.name.toLowerCase();
        if (lowName.endsWith('.md')) {
          const head = await f0.slice(0, 600).text();
          if (lowName.endsWith('.handoff.md') || head.includes('registerhub_handoff:')) {
            const fullText = await f0.text();
            if (activeSessionIdRef.current === sid) {
              setImportModalState({ open: true, text: fullText, filename: f0.name });
            } else {
              restorePaste();
            }
            return false;
          }
        }
      }
      if (!sid) {
        const welcomeDraft = draftMetaBySessionRef.current[NEW_SESSION_DRAFT_KEY] || {};
        const welcomeUrl = (welcomeDraft.targetUrl || '').trim();
        const welcomeInst = (welcomeDraft.instruction || '').trim();
        const created = await handleCreateSession({
          title: isEn
            ? `Attachment · ${validFiles[0].name.slice(0, 22)}`
            : `附件分析 · ${validFiles[0].name.slice(0, 22)}`,
          target_url: welcomeUrl,
          llm_profile_id: resolvedSelectedProfileId,
        });
        sid = created.id;
        uploadOwnerRef.current = sid;
        setUploadOwner(sid);
        migrateNewDraftToSession(sid);
        if (welcomeInst) {
          setComposerText((curr) => (curr.trim() ? curr : welcomeInst), sid);
        }
      }

      const uploadedBatch: AgentSessionUpload[] = [];
      const uploadedSourceNames: string[] = [];
      for (const file of validFiles) {
        const contentBase64 = await readFileAsBase64(file);
        if (deletedSessionIdsRef.current.has(sid)) return false;
        const res = await apiFetch<
          Partial<AgentSessionUpload> & {
            ok?: boolean;
            file?: Partial<AgentSessionUpload>;
            upload?: Partial<AgentSessionUpload>;
            item?: Partial<AgentSessionUpload>;
            uploads?: AgentSessionUpload[];
          }
        >(`/api/agent/sessions/${encodeURIComponent(sid)}/upload`, {
          method: 'POST',
          body: JSON.stringify({
            filename: file.name,
            content_b64: contentBase64,
          }),
        });
        if (deletedSessionIdsRef.current.has(sid)) return false;
        const raw = res?.file ?? res?.upload ?? res?.item ?? res;
        const resolvedName = raw?.name || file.name;
        const resolvedPath = String(raw?.path || '').trim();
        const resolvedSubpath =
          typeof raw?.subpath === 'string' && raw.subpath.trim()
            ? raw.subpath.trim().replace(/\\/g, '/').replace(/^\/+/, '')
            : `uploads/${resolvedName}`;
        const resolvedUrl =
          typeof raw?.url === 'string' && raw.url.trim()
            ? raw.url.trim()
            : buildSessionFileUrl(sid, resolvedSubpath);
        const resolvedMime =
          typeof raw?.mime === 'string' && raw.mime.trim()
            ? raw.mime.trim()
            : file.type || undefined;
        const isImg =
          typeof raw?.is_image === 'boolean'
            ? raw.is_image
            : file.type.startsWith('image/') || isImageFileName(resolvedName);
        const uploaded: AgentSessionUpload = {
          name: resolvedName,
          path: resolvedPath || resolvedSubpath,
          subpath: resolvedSubpath,
          url: resolvedUrl,
          mime: resolvedMime,
          is_image: isImg,
          size_bytes: typeof raw?.size_bytes === 'number' ? raw.size_bytes : file.size,
          uploaded_at: raw?.uploaded_at || new Date().toISOString(),
        };
        if (!resolvedPath && !raw?.subpath) {
          throw new Error(t('服务端未返回附件保存路径', 'Server did not return an attachment path'));
        }
        if (isImg) {
          const previewUrl = URL.createObjectURL(file);
          const oldUrl = uploadPreviewsRef.current[uploaded.path];
          if (oldUrl && oldUrl !== previewUrl) {
            URL.revokeObjectURL(oldUrl);
            setPreviewShot((cur) => (cur && cur.url === oldUrl ? null : cur));
          }
          uploadPreviewsRef.current = { ...uploadPreviewsRef.current, [uploaded.path]: previewUrl };
          setUploadPreviews((prev) => ({ ...prev, [uploaded.path]: previewUrl }));
        }
        uploadedBatch.push(uploaded);
        uploadedSourceNames.push(file.name);
        setPendingUploadsBySession((prev) => ({
          ...prev,
          [sid]: [...(prev[sid] || []).filter((item) => item.path !== uploaded.path), uploaded],
        }));
        setSessionDetail((prev) => {
          if (!prev || prev.id !== sid) return prev;
          if (Array.isArray(res?.uploads)) {
            return { ...prev, uploads: res.uploads };
          }
          const existing = prev.uploads || [];
          return {
            ...prev,
            uploads: [...existing.filter((item) => item.path !== uploaded.path), uploaded],
          };
        });
      }
      if (activeSessionIdRef.current === sid) {
        push(
          uploadedBatch.length > 1
            ? t(`已上传 ${uploadedBatch.length} 个附件`, `Uploaded ${uploadedBatch.length} attachments`)
            : t(`附件已上传：${uploadedBatch[0].name}`, `Attachment uploaded: ${uploadedBatch[0].name}`),
          'success'
        );
      }
      onSuccessSid?.(sid, uploadedSourceNames);
      return true;
    } catch (e) {
      restorePaste();
      if (activeSessionIdRef.current === sid) {
        const error = e instanceof Error ? e.message : t('上传附件失败', 'Failed to upload attachment');
        push(pasteText ? t('附件上传失败，原文已还原到输入框', 'Upload failed. Pasted text restored.') : error, 'error');
      }
      return false;
    } finally {
      uploadOwnerRef.current = '';
      setUploadOwner('');
    }
  };

  const handleLargeTextPaste = async (text: string) => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp =
      `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
      `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const fmt = loadPrefs().pasteSaveFormat === 'txt' ? 'txt' : 'md';
    const file = new File([text], `pasted-${stamp}.${fmt}`, {
      type: fmt === 'md' ? 'text/markdown' : 'text/plain',
    });
    await handleUploadAttachment(file, text);
  };

  const handleRemoveAttachment = (filePath: string) => {
    if (!activeSessionId) return;
    revokePreviewPaths([filePath]);
    setPendingUploadsBySession((prev) => {
      const cur = prev[activeSessionId] || [];
      const next = cur.filter((item) => item.path !== filePath);
      if (next.length === 0) {
        const rest = { ...prev };
        delete rest[activeSessionId];
        return rest;
      }
      return { ...prev, [activeSessionId]: next };
    });
  };

  const handleUploadBtwImages = async (filesInput: File | File[] | FileList) => {
    if (btwUploadingImage || (!activeSessionIdRef.current && creatingFromWelcome)) return;
    const fileList = Array.isArray(filesInput)
      ? filesInput
      : filesInput instanceof File
        ? [filesInput]
        : Array.from(filesInput);
    if (fileList.length === 0) return;

    const validFiles: File[] = [];
    let skippedUnsupported = 0;
    for (const f of fileList) {
      if (!isBtwAllowedFile(f)) {
        skippedUnsupported += 1;
        continue;
      }
      if (f.size > MAX_ATTACHMENT_BYTES) {
        const sizeMb = (f.size / (1024 * 1024)).toFixed(2);
        push(
          isEn
            ? `File "${f.name}" exceeds the 5 MB limit (${sizeMb} MB)`
            : `文件「${f.name}」超过 5MB 上限（当前 ${sizeMb} MB）`,
          'error'
        );
      } else {
        validFiles.push(f);
      }
    }
    if (skippedUnsupported > 0) {
      push(
        t(
          '旁路提问支持图片及代码/日志文本（PNG/JPG/WEBP/GIF/PY/TXT/MD/JSON/LOG/HAR/YAML/TS/JS/CSV）',
          'Side Q&A supports images and text/code/log/HAR files'
        ),
        'info'
      );
    }
    if (validFiles.length === 0) return;

    setBtwUploadingImage(true);
    try {
      let sid = activeSessionIdRef.current;
      if (!sid) {
        const welcomeUrl = (draftMetaBySessionRef.current[NEW_SESSION_DRAFT_KEY]?.targetUrl || '').trim();
        const created = await handleCreateSession({
          title: isEn
            ? `Side Q&A · ${validFiles[0].name.slice(0, 20)}`
            : `旁路提问 · ${validFiles[0].name.slice(0, 20)}`,
          target_url: welcomeUrl,
          llm_profile_id: resolvedSelectedProfileId,
        });
        sid = created.id;
        migrateNewDraftToSession(sid);
      }

      const uploadedBatch: AgentSessionUpload[] = [];
      for (const file of validFiles) {
        const contentBase64 = await readFileAsBase64(file);
        if (deletedSessionIdsRef.current.has(sid)) return;
        const res = await apiFetch<
          Partial<AgentSessionUpload> & {
            ok?: boolean;
            file?: Partial<AgentSessionUpload>;
            upload?: Partial<AgentSessionUpload>;
            item?: Partial<AgentSessionUpload>;
            uploads?: AgentSessionUpload[];
          }
        >(`/api/agent/sessions/${encodeURIComponent(sid)}/upload`, {
          method: 'POST',
          body: JSON.stringify({
            filename: file.name,
            content_b64: contentBase64,
          }),
        });
        if (deletedSessionIdsRef.current.has(sid)) return;
        const raw = res?.file ?? res?.upload ?? res?.item ?? res;
        const resolvedName = raw?.name || file.name;
        const resolvedPath = String(raw?.path || '').trim();
        const resolvedSubpath =
          typeof raw?.subpath === 'string' && raw.subpath.trim()
            ? raw.subpath.trim().replace(/\\/g, '/').replace(/^\/+/, '')
            : `uploads/${resolvedName}`;
        const resolvedUrl =
          typeof raw?.url === 'string' && raw.url.trim()
            ? raw.url.trim()
            : buildSessionFileUrl(sid, resolvedSubpath);
        const resolvedMime =
          typeof raw?.mime === 'string' && raw.mime.trim()
            ? raw.mime.trim()
            : file.type || undefined;
        if (!resolvedPath && !raw?.subpath) {
          throw new Error(t('服务端未返回附件保存路径', 'Server did not return an attachment path'));
        }
        const isImg =
          typeof raw?.is_image === 'boolean'
            ? raw.is_image
            : isBtwImageFile(resolvedName, resolvedMime);
        const uploaded: AgentSessionUpload = {
          name: resolvedName,
          path: resolvedPath || resolvedSubpath,
          subpath: resolvedSubpath,
          url: resolvedUrl,
          mime: resolvedMime,
          is_image: isImg,
          size_bytes: typeof raw?.size_bytes === 'number' ? raw.size_bytes : file.size,
          uploaded_at: raw?.uploaded_at || new Date().toISOString(),
        };
        if (isImg) {
          const previewKey = `btw::${uploaded.path}`;
          const previewUrl = URL.createObjectURL(file);
          const oldUrl = uploadPreviewsRef.current[previewKey];
          if (oldUrl && oldUrl !== previewUrl) {
            URL.revokeObjectURL(oldUrl);
            setPreviewShot((cur) => (cur && cur.url === oldUrl ? null : cur));
          }
          uploadPreviewsRef.current = { ...uploadPreviewsRef.current, [previewKey]: previewUrl };
          setUploadPreviews((prev) => ({ ...prev, [previewKey]: previewUrl }));
        }
        uploadedBatch.push(uploaded);
        setBtwPendingImagesBySession((prev) => ({
          ...prev,
          [sid]: [...(prev[sid] || []).filter((item) => item.path !== uploaded.path), uploaded],
        }));
        setSessionDetail((prev) => {
          if (!prev || prev.id !== sid) return prev;
          if (Array.isArray(res?.uploads)) {
            return { ...prev, uploads: res.uploads };
          }
          const existing = prev.uploads || [];
          return {
            ...prev,
            uploads: [...existing.filter((item) => item.path !== uploaded.path), uploaded],
          };
        });
      }
      push(
        uploadedBatch.length > 1
          ? isEn
            ? `Added ${uploadedBatch.length} attachments to side Q&A`
            : `已为旁路提问添加 ${uploadedBatch.length} 个附件`
          : isEn
            ? `Attachment added to side Q&A: ${uploadedBatch[0].name}`
            : `已为旁路提问添加附件：${uploadedBatch[0].name}`,
        'success'
      );
    } catch (e) {
      push(e instanceof Error ? e.message : t('上传附件失败', 'Failed to upload attachment'), 'error');
    } finally {
      setBtwUploadingImage(false);
    }
  };

  const handleRemoveBtwImage = (filePath: string) => {
    const key = activeSessionIdRef.current || NEW_SESSION_DRAFT_KEY;
    revokePreviewPaths([`btw::${filePath}`]);
    setBtwPendingImagesBySession((prev) => {
      const cur = prev[key] || [];
      const next = cur.filter((item) => item.path !== filePath);
      if (next.length === 0) {
        if (!(key in prev)) return prev;
        const rest = { ...prev };
        delete rest[key];
        return rest;
      }
      return { ...prev, [key]: next };
    });
  };

  const handleDeleteSession = async (e: React.MouseEvent, sid: string) => {
    e.stopPropagation();
    const ok = await confirm({
      title: t('删除 Agent 会话？', 'Delete Agent session?'),
      description: t(
        '确认删除该 Agent 会话及全部历史记录？此操作不可撤销。',
        'Delete this Agent session and all its history? This cannot be undone.'
      ),
      confirmText: t('确认删除', 'Delete'),
      cancelText: t('取消', 'Cancel'),
      danger: true,
    });
    if (!ok) return;
    if (renamingSessionId === sid) {
      cancelRenameSession();
    }
    const prevActive = activeSessionIdRef.current;
    const remaining = sessions.filter((s) => s.id !== sid);
    if (prevActive === sid) {
      activeSessionIdRef.current = remaining[0]?.id || '';
      setActiveSessionId(remaining[0]?.id || '');
      setSessionDetail(null);
    }
    try {
      await apiFetch(`/api/agent/sessions/${encodeURIComponent(sid)}`, { method: 'DELETE' });
      purgeDeletedSessionLocally(sid);
      push(t('会话已删除', 'Session deleted'), 'success');
    } catch (err) {
      if (prevActive === sid) {
        activeSessionIdRef.current = prevActive;
        setActiveSessionId(prevActive);
      }
      push(err instanceof Error ? err.message : t('删除会话失败', 'Failed to delete session'), 'error');
    }
  };

  const dispatchMessage = async (
    sid: string,
    text: string,
    extra?: {
      target_url?: string;
      llm_profile_id?: string;
      llm_model?: string;
      llm_reasoning_effort?: SessionReasoningEffort;
      images?: AgentMessageImage[];
      mode?: 'queue' | 'steer';
      goal_mode?: boolean;
    }
  ): Promise<{ steered?: boolean; queued?: boolean }> => {
    const effMode: 'queue' | 'steer' = extra?.mode === 'queue' ? 'queue' : 'steer';
    const isGoal = Boolean(extra?.goal_mode);
    const normalizedImages = extra?.images && extra.images.length > 0 ? extra.images : undefined;
    const original = sessionDetailRef.current?.id === sid ? sessionDetailRef.current : detailCacheRef.current[sid];
    const isCurrentlyBusy = activeSessionIdRef.current === sid
      ? isBusyRef.current
      : original?.status === 'running' || original?.status === 'waiting_approval';
    const payload: Record<string, unknown> = {
      message: text,
      target_url: extra?.target_url || '',
      llm_profile_id: extra?.llm_profile_id || '',
      llm_model: extra?.llm_model || '',
      ...(extra?.llm_reasoning_effort !== undefined
        ? { llm_reasoning_effort: extra.llm_reasoning_effort }
        : {}),
      ...(normalizedImages ? { images: normalizedImages } : {}),
      mode: effMode,
      goal_mode: isGoal,
    };

    lastUserSendTsRef.current.set(sid, Date.now());
    if (activeSessionIdRef.current === sid) detailFetchSeqRef.current += 1;
    if (stoppedGuardRef.current?.sessionId === sid) {
      stoppedGuardRef.current = null;
    }
    stoppedIdsGuardRef.current.delete(sid);

    const send = async () => {
      const res = await apiFetch<{
        ok?: boolean;
        session_id?: string;
        queued?: boolean;
        steered?: boolean;
        queue_item?: AgentQueuedMessage;
        queued_messages?: AgentQueuedMessage[];
        session?: AgentSessionDetail;
      }>(`/api/agent/sessions/${encodeURIComponent(sid)}/message`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (res?.ok !== true || res.session?.id !== sid ||
          (res.session_id !== undefined && res.session_id !== sid) ||
          (res.queued !== undefined && typeof res.queued !== 'boolean') ||
          (res.steered !== undefined && typeof res.steered !== 'boolean') ||
          (res.queued && res.steered)) {
        throw new Error(t('未能确认消息已送达，请核对会话记录', 'Delivery unconfirmed. Check session history.'));
      }
      return res;
    };

    if (isCurrentlyBusy && effMode === 'queue') {
      const res = await send();
      if (activeSessionIdRef.current !== sid) {
        void loadSessions(false);
        return { queued: Boolean(res?.queued), steered: Boolean(res?.steered) };
      }
      if (res?.queued) {
        const resolvedQueue = Array.isArray(res.queued_messages)
          ? res.queued_messages
          : Array.isArray(res.session?.queued_messages)
            ? res.session.queued_messages
            : null;
        let nextLen = resolvedQueue ? resolvedQueue.length : 1;
        if (res.session?.id === sid && Array.isArray(res.session.messages)) {
          const incoming: AgentSessionDetail = resolvedQueue
            ? { ...res.session, queued_messages: resolvedQueue }
            : res.session;
          nextLen = Array.isArray(incoming.queued_messages) ? incoming.queued_messages.length : nextLen;
          setSessionDetail((prev) => {
            const merged = mergeSessionDetailSnapshot(prev, incoming, sseStateRef.current === 'connected');
            cacheDetail(merged);
            return merged;
          });
          setDetailLoading(false);
        } else {
          setSessionDetail((prev) => {
            if (!prev || prev.id !== sid) return prev;
            const nextQueue = resolvedQueue
              ? resolvedQueue
              : [...(prev.queued_messages || []), ...(res.queue_item ? [res.queue_item] : [])];
            nextLen = nextQueue.length;
            const updated = { ...prev, queued_messages: nextQueue };
            cacheDetail(updated);
            return updated;
          });
          if (sessionDetailRef.current?.id !== sid) {
            void loadSessionDetail(sid, false);
          }
        }
        setSessions((prev) => prev.map((s) => (s.id === sid ? { ...s, queued_count: nextLen } : s)));
        push(
          isEn
            ? `Queued (#${nextLen}); will run automatically after the current turn`
            : `已加入待执行队列（第 ${nextLen} 位），当前轮次完成后自动执行`,
          'success'
        );
        return { queued: true, steered: false };
      }
      if (res?.steered) {
        if (res.session?.id === sid && Array.isArray(res.session.messages)) {
          const incoming = res.session;
          setSessionDetail((prev) => {
            const merged = mergeSessionDetailSnapshot(prev, incoming, sseStateRef.current === 'connected');
            cacheDetail(merged);
            return merged;
          });
          setDetailLoading(false);
        } else {
          void loadSessionDetail(sid, sessionDetailRef.current?.id === sid);
        }
        push(
          t('插队指令已注入，将在当前步骤完成后生效', 'Steer instruction injected; applies after current step'),
          'success'
        );
        return { queued: false, steered: true };
      }
      // 极短竞态：发送瞬间当前轮次刚好结束，后端已直接启动新一轮
      if (stoppedGuardRef.current?.sessionId === sid) {
        stoppedGuardRef.current = null;
      }
      stoppedIdsGuardRef.current.delete(sid);
      if (activeSessionIdRef.current === sid) {
        activeStatusRef.current = 'running';
        isBusyRef.current = true;
      }
      stickBottomRef.current = true;
      liveStreamStore.markTurnStart();
      if (res.session?.id === sid && Array.isArray(res.session.messages)) {
        const incoming = res.session;
        setSessionDetail((prev) => {
          const merged = mergeSessionDetailSnapshot(prev, incoming, sseStateRef.current === 'connected');
          cacheDetail(merged);
          return merged;
        });
        setDetailLoading(false);
      } else {
        void loadSessionDetail(sid, sessionDetailRef.current?.id === sid);
      }
      void loadSessions(false);
      push(t('当前轮次已结束，已直接开始执行', 'Current turn ended; started execution immediately'), 'info');
      return { queued: false, steered: false };
    }

    const optId = `local-user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const optimistic: AgentMessage = {
      id: optId,
      role: 'user',
      content: text,
      ...(normalizedImages ? { images: normalizedImages } : {}),
      ts: new Date().toISOString(),
      ...(isGoal ? { goal: true } : {}),
    };
    const nextOptimisticStatus =
      sessionDetailRef.current?.id === sid && sessionDetailRef.current.status === 'waiting_approval'
        ? 'waiting_approval'
        : 'running';
    if (activeSessionIdRef.current === sid) {
      activeStatusRef.current = nextOptimisticStatus;
      isBusyRef.current = true;
      stickBottomRef.current = true;
      if (sessionDetail?.status !== 'running' && sessionDetail?.status !== 'waiting_approval') {
        liveStreamStore.markTurnStart();
      }
    }
    setSessionDetail((prev) => {
      if (!prev || prev.id !== sid) return prev;
      const keepStatus = prev.status === 'waiting_approval' ? 'waiting_approval' : 'running';
      return {
        ...prev,
        status: keepStatus,
        error: '',
        last_error: '',
        messages: [...(prev.messages || []), optimistic],
      };
    });

    try {
      const res = await send();
      const steered = res.steered === true;
      if (activeSessionIdRef.current !== sid) {
        void loadSessions(false);
        return { steered, queued: false };
      }
      if (steered) {
        setSessionDetail((prev) => {
          if (!prev || prev.id !== sid) return prev;
          return {
            ...prev,
            messages: (prev.messages || []).map((m) => (m.id === optId ? { ...m, steered: true } : m)),
          };
        });
        push(
          t('插队指令已注入，将在当前步骤完成后生效', 'Steer instruction injected; applies after current step'),
          'success'
        );
      }
      if (sessionDetailRef.current?.id !== sid) {
        if (res.session?.id === sid && Array.isArray(res.session.messages)) {
          const incoming = res.session;
          setSessionDetail((prev) => {
            const merged = mergeSessionDetailSnapshot(prev, incoming, sseStateRef.current === 'connected');
            cacheDetail(merged);
            return merged;
          });
          setDetailLoading(false);
        } else {
          void loadSessionDetail(sid, false);
        }
      } else if (sseStateRef.current !== 'connected') {
        // Avoid racing disk snapshot against live SSE stream
        void loadSessionDetail(sid, true);
      }
      void loadSessions(false);
      return { steered, queued: false };
    } catch (err) {
      // 只移除本次本地气泡。迟到的失败回执不能覆盖新的审批、停止或结束状态。
      const rollback = (prev: AgentSessionDetail) => {
        if (prev.id !== sid || !prev.messages?.some((m) => m.id === optId)) return prev;
        const unchanged = original && prev.status === nextOptimisticStatus && prev.last_seq === original.last_seq;
        return {
          ...prev,
          ...(unchanged ? { status: original.status, error: original.error, last_error: original.last_error } : {}),
          messages: prev.messages.filter((m) => m.id !== optId),
        };
      };
      const cached = detailCacheRef.current[sid];
      if (cached && !deletedSessionIdsRef.current.has(sid)) cacheDetail(rollback(cached));
      setSessionDetail((prev) => prev ? rollback(prev) : prev);
      if (activeSessionIdRef.current === sid) void loadSessionDetail(sid, true);
      void loadSessions(false);
      throw err;
    }
  };

  const handleRemoveQueuedMessage = async (qid: string) => {
    const sid = activeSessionId;
    if (!sid || !qid || queueActionId) return;
    setQueueActionId(qid);
    try {
      const res = await apiFetch<{ ok?: boolean; queued_messages?: AgentQueuedMessage[] }>(
        `/api/agent/sessions/${encodeURIComponent(sid)}/queue/${encodeURIComponent(qid)}`,
        { method: 'DELETE' }
      );
      const nextQueue = Array.isArray(res?.queued_messages) ? res.queued_messages : [];
      setSessionDetail((prev) => (prev && prev.id === sid ? { ...prev, queued_messages: nextQueue } : prev));
      setSessions((prev) => prev.map((s) => (s.id === sid ? { ...s, queued_count: nextQueue.length } : s)));
      push(t('已从待执行队列移除', 'Removed from queue'), 'info');
    } catch (e) {
      push(e instanceof Error ? e.message : t('移除排队消息失败', 'Failed to remove queued message'), 'error');
      void loadSessionDetail(sid, true);
    } finally {
      setQueueActionId(null);
    }
  };

  const handlePromoteQueuedMessage = async (qid: string) => {
    const sid = activeSessionId;
    if (!sid || !qid || queueActionId) return;
    setQueueActionId(qid);
    try {
      const res = await apiFetch<{
        ok?: boolean;
        steered?: boolean;
        queued_messages?: AgentQueuedMessage[];
        session?: AgentSessionDetail;
      }>(`/api/agent/sessions/${encodeURIComponent(sid)}/queue/${encodeURIComponent(qid)}/steer`, {
        method: 'POST',
      });
      if (activeSessionIdRef.current !== sid) {
        void loadSessions(false);
        return;
      }
      const nextQueue = Array.isArray(res?.queued_messages) ? res.queued_messages : [];
      if (res?.session?.id === sid && Array.isArray(res.session.messages)) {
        const incoming = { ...res.session, queued_messages: nextQueue };
        setSessionDetail((prev) => mergeSessionDetailSnapshot(prev, incoming, sseStateRef.current === 'connected'));
      } else {
        setSessionDetail((prev) => (prev && prev.id === sid ? { ...prev, queued_messages: nextQueue } : prev));
        void loadSessionDetail(sid, true);
      }
      setSessions((prev) => prev.map((s) => (s.id === sid ? { ...s, queued_count: nextQueue.length } : s)));
      if (!res?.steered) {
        if (stoppedGuardRef.current?.sessionId === sid) {
          stoppedGuardRef.current = null;
        }
        stoppedIdsGuardRef.current.delete(sid);
        if (activeSessionIdRef.current === sid) {
          activeStatusRef.current = 'running';
          isBusyRef.current = true;
        }
        stickBottomRef.current = true;
        liveStreamStore.markTurnStart();
      }
      push(
        res?.steered
          ? t('已转为插队指令，将在当前步骤完成后注入', 'Promoted to steer; will inject after current step')
          : t('已立即开始执行该排队指令', 'Started queued instruction immediately'),
        'success'
      );
      void loadSessions(false);
    } catch (e) {
      if (activeSessionIdRef.current !== sid) return;
      push(e instanceof Error ? e.message : t('提升排队消息失败', 'Failed to promote queued message'), 'error');
      void loadSessionDetail(sid, true);
    } finally {
      setQueueActionId(null);
    }
  };

  const upsertSideQuestionLocal = useCallback(
    (sid: string, raw: Partial<AgentSideQuestion> & { item_id?: string }, fallbackQ = '') => {
      const question = String(raw.question || fallbackQ || '').trim();
      const sqImages = normalizeMessageImages(raw.images, sid);
      const sqFiles = normalizeBtwFileNames(raw.files);
      const sqImgSig = imageListSignature(sqImages);
      const sqFileSig = sqFiles.join('\0');
      const answer = String(raw.answer || '').trim();
      const thinking = typeof raw.thinking === 'string' && raw.thinking.trim() ? raw.thinking.trim() : undefined;
      const toolsList = normalizeSideQuestionTools(raw.tools);
      const isFailed = String(raw.status || '').toLowerCase() === 'failed' || Boolean(raw.failed);
      const errText = typeof raw.error === 'string' && raw.error.trim() ? raw.error.trim() : undefined;
      if ((!question && !sqImages?.length && !sqFiles.length) || (!answer && !toolsList && !thinking && !isFailed && !errText)) return;
      const resolvedId = String(raw.id || raw.item_id || `btw_${Date.now()}`);
      const normalized: AgentSideQuestion = {
        id: resolvedId,
        question,
        ...(sqImages ? { images: sqImages } : {}),
        ...(sqFiles.length ? { files: sqFiles } : {}),
        answer,
        ...(isFailed ? { status: 'failed', failed: true } : {}),
        ...(errText ? { error: errText } : {}),
        thinking,
        tools: toolsList,
        model: typeof raw.model === 'string' && raw.model ? raw.model : undefined,
        latency_ms: typeof raw.latency_ms === 'number' && Number.isFinite(raw.latency_ms) ? raw.latency_ms : undefined,
        ttft_ms: typeof raw.ttft_ms === 'number' && Number.isFinite(raw.ttft_ms) ? raw.ttft_ms : undefined,
        tok_s: typeof raw.tok_s === 'number' && Number.isFinite(raw.tok_s) ? raw.tok_s : undefined,
        input_tokens: typeof raw.input_tokens === 'number' && Number.isFinite(raw.input_tokens) ? raw.input_tokens : undefined,
        output_tokens: typeof raw.output_tokens === 'number' && Number.isFinite(raw.output_tokens) ? raw.output_tokens : undefined,
        cache_read_tokens:
          typeof raw.cache_read_tokens === 'number' && Number.isFinite(raw.cache_read_tokens) ? raw.cache_read_tokens : undefined,
        cache_hit_pct:
          typeof raw.cache_hit_pct === 'number' && Number.isFinite(raw.cache_hit_pct) ? raw.cache_hit_pct : undefined,
        ts: typeof raw.ts === 'string' && raw.ts ? raw.ts : new Date().toISOString(),
      };
      const applyToDetail = (prev: AgentSessionDetail): AgentSessionDetail => {
        const existing = prev.side_questions || [];
        let idx = existing.findIndex((item) => item.id === normalized.id);
        const isLocalPlaceholder = normalized.id.startsWith('btw_local_');
        if (idx < 0 && !isLocalPlaceholder) {
          for (let k = existing.length - 1; k >= 0; k -= 1) {
            if (
              existing[k].id.startsWith('btw_local_') &&
              existing[k].question.trim() === question &&
              imageListSignature(existing[k].images) === sqImgSig &&
              normalizeBtwFileNames(existing[k].files).join('\0') === sqFileSig
            ) {
              idx = k;
              break;
            }
          }
        }
        if (idx < 0 && isLocalPlaceholder && existing.length > 0) {
          const lastItem = existing[existing.length - 1];
          if (
            !lastItem.id.startsWith('btw_local_') &&
            lastItem.question.trim() === question &&
            imageListSignature(lastItem.images) === sqImgSig &&
            normalizeBtwFileNames(lastItem.files).join('\0') === sqFileSig
          ) {
            const lastTs = lastItem.ts ? Date.parse(lastItem.ts) : 0;
            if (!lastTs || Date.now() - lastTs < 15_000) {
              return prev;
            }
          }
        }
        const nextList =
          idx >= 0
            ? existing.map((item, i) =>
                i === idx
                  ? {
                      ...item,
                      ...normalized,
                      images: normalized.images ?? item.images,
                      files: normalized.files ?? item.files,
                    }
                  : item
              )
            : [...existing, normalized];
        return { ...prev, side_questions: nextList };
      };
      const cached = detailCacheRef.current[sid] || readCachedSessionDetail(sid);
      if (cached && !deletedSessionIdsRef.current.has(sid)) {
        cacheDetail(applyToDetail(cached));
      }
      setSessionDetail((prev) => {
        if (!prev || prev.id !== sid) return prev;
        const next = applyToDetail(prev);
        if (next !== prev) cacheDetail(next);
        return next;
      });
    },
    [cacheDetail]
  );

  const handleStopSideQuestion = () => {
    const sid = activeSessionIdRef.current;
    if (!sid) return;
    const slot = btwStreamsRef.current.get(sid);
    const itemId = slot?.draft.id || '';
    if (slot) {
      slot.manualStop = true;
      slot.abort.abort();
    }
    void apiFetch(`/api/agent/sessions/${encodeURIComponent(sid)}/side-question/stop`, {
      method: 'POST',
      body: JSON.stringify(itemId ? { item_id: itemId, id: itemId } : {}),
      skipAuthRedirect: true,
    }).catch(() => {
      // 静默忽略 404 等错误，兼容旧后端
    });
  };

  const handleEnqueueSideQuestion = async (mode: 'queue' | 'steer' = 'queue', overrideQuestion?: string) => {
    const sid = activeSessionIdRef.current;
    if (!sid || btwQueueing || btwUploadingImage) return;
    const q = (overrideQuestion ?? btwInput).trim();
    const stagedUploads =
      overrideQuestion === undefined ? btwPendingImagesBySessionRef.current[sid] || [] : [];
    if (!q && stagedUploads.length === 0) return;

    const { images: stagedImgs, files: stagedFiles } = splitBtwUploads(stagedUploads);
    if (stagedFiles.length > BTW_MAX_TEXT_FILES) {
      push(
        isEn
          ? `Side Q&A supports at most ${BTW_MAX_TEXT_FILES} text attachments (currently ${stagedFiles.length}). Remove extra files first.`
          : `旁白文本附件最多 ${BTW_MAX_TEXT_FILES} 个（当前已选 ${stagedFiles.length} 个），请先移除多余附件后再发送`,
        'error'
      );
      return;
    }
    const imagesToSend: AgentMessageImage[] = stagedImgs.map((f) => uploadToMessageImage(sid, f));
    const filesToSend: string[] = stagedFiles.map((f) => f.name);

    setBtwQueueing(true);
    if (overrideQuestion === undefined) {
      setBtwInput('', sid);
      if (stagedUploads.length > 0) {
        setBtwPendingImagesBySession((prev) => {
          if (!(sid in prev)) return prev;
          const rest = { ...prev };
          delete rest[sid];
          return rest;
        });
      }
    }

    const curDetail = sessionDetailRef.current?.id === sid ? sessionDetailRef.current : detailCacheRef.current[sid];
    const latestProfSel = selectedProfileIdRef.current;
    const effProfileId =
      latestProfSel === FOLLOW_GLOBAL_VALUE ? '' : latestProfSel || curDetail?.llm_profile_id || '';
    const effModel = selectedModelOverrideRef.current || curDetail?.llm_model || '';

    try {
      const res = await apiFetch<{
        ok?: boolean;
        queue?: AgentSideQuestionQueueItem[];
        items?: AgentSideQuestionQueueItem[];
        side_question_queue?: AgentSideQuestionQueueItem[];
        item?: AgentSideQuestionQueueItem;
      }>(`/api/agent/sessions/${encodeURIComponent(sid)}/side-question/queue`, {
        method: 'POST',
        body: JSON.stringify({
          question: q,
          ...(imagesToSend.length > 0 ? { images: imagesToSend } : {}),
          ...(filesToSend.length > 0 ? { files: filesToSend } : {}),
          mode,
          llm_profile_id: effProfileId,
          llm_model: effModel,
        }),
      });
      const rawItems = Array.isArray(res?.queue)
        ? res.queue
        : Array.isArray(res?.items)
          ? res.items
          : Array.isArray(res?.side_question_queue)
            ? res.side_question_queue
            : null;
      const updateQueue = (prevQ?: AgentSideQuestionQueueItem[]): AgentSideQuestionQueueItem[] => {
        if (rawItems) return normalizeBtwQueue(rawItems);
        const added = res?.item
          ? normalizeBtwQueue([res.item])
          : [{ id: `btw_q_${Date.now()}`, question: q, images: imagesToSend, files: filesToSend }];
        return mode === 'steer' ? [...added, ...(prevQ || [])] : [...(prevQ || []), ...added];
      };
      setSessionDetail((prev) => {
        if (!prev || prev.id !== sid) return prev;
        const next = { ...prev, side_question_queue: updateQueue(prev.side_question_queue) };
        cacheDetail(next);
        return next;
      });
      setSessions((prev) =>
        prev.map((s) => (s.id === sid ? { ...s, side_question_queue: updateQueue(s.side_question_queue) } : s))
      );
      if (stagedImgs.length > 0) {
        revokePreviewPaths(stagedImgs.map((item) => `btw::${item.path}`));
      }
      push(
        mode === 'steer'
          ? t('旁路插队指令已发送', 'Side steer instruction sent')
          : t('已加入旁路提问排队', 'Added to side Q&A queue'),
        'success'
      );
    } catch (e) {
      if (q) setBtwInput((curr) => (curr ? curr : q), sid);
      if (stagedUploads.length > 0) {
        setBtwPendingImagesBySession((prev) => ({
          ...prev,
          [sid]: [
            ...stagedUploads,
            ...(prev[sid] || []).filter((item) => !stagedUploads.some((s) => s.path === item.path)),
          ],
        }));
      }
      push(e instanceof Error ? e.message : t('加入旁路队列失败', 'Failed to queue side question'), 'error');
    } finally {
      setBtwQueueing(false);
    }
  };

  const handleDeleteBtwQueueItem = async (itemId: string) => {
    const sid = activeSessionIdRef.current;
    if (!sid || !itemId || btwQueueActionId) return;
    setBtwQueueActionId(itemId);
    try {
      const res = await apiFetch<{
        ok?: boolean;
        queue?: AgentSideQuestionQueueItem[];
        items?: AgentSideQuestionQueueItem[];
        side_question_queue?: AgentSideQuestionQueueItem[];
      }>(`/api/agent/sessions/${encodeURIComponent(sid)}/side-question/queue/${encodeURIComponent(itemId)}`, {
        method: 'DELETE',
      });
      const rawItems = Array.isArray(res?.queue)
        ? res.queue
        : Array.isArray(res?.items)
          ? res.items
          : Array.isArray(res?.side_question_queue)
            ? res.side_question_queue
            : null;
      const nextFor = (prevQ?: AgentSideQuestionQueueItem[]) =>
        rawItems ? normalizeBtwQueue(rawItems) : removeBtwQueueItem(prevQ, itemId);
      setSessionDetail((prev) => {
        if (!prev || prev.id !== sid) return prev;
        const next = { ...prev, side_question_queue: nextFor(prev.side_question_queue) };
        cacheDetail(next);
        return next;
      });
      setSessions((prev) =>
        prev.map((s) => (s.id === sid ? { ...s, side_question_queue: nextFor(s.side_question_queue) } : s))
      );
      push(t('已移除该条旁路排队', 'Removed queued side question'), 'info');
    } catch (e) {
      push(e instanceof Error ? e.message : t('移除旁路排队失败', 'Failed to remove queued side question'), 'error');
    } finally {
      setBtwQueueActionId(null);
    }
  };

  const handleClearSideQuestions = async () => {
    const sid = activeSessionIdRef.current;
    if (!sid || btwClearing) return;
    const ok = await confirm({
      title: t('清空旁路提问记录？', 'Clear side Q&A history?'),
      description: t(
        '仅清空当前会话右侧的旁路问答记录，不影响主对话上下文。',
        'Clears side Q&A history for this session without affecting the main conversation.'
      ),
      confirmText: t('确认清空', 'Clear'),
      cancelText: t('取消', 'Cancel'),
      danger: true,
    });
    if (!ok) return;
    setBtwClearing(true);
    const activeSlot = btwStreamsRef.current.get(sid);
    const stopItemId = activeSlot?.draft.id || btwStreamingBySessionRef.current[sid]?.id || '';
    if (activeSlot) {
      activeSlot.clearing = true;
      activeSlot.manualStop = true;
      activeSlot.abort.abort();
      clearBtwFlushTimerForSession(sid);
      btwStreamsRef.current.delete(sid);
    }
    setBtwStreamingSlot(sid, null);
    const sseClearsBefore = sideClearedEventCountBySessionRef.current.get(sid) ?? 0;
    try {
      await apiFetch(`/api/agent/sessions/${encodeURIComponent(sid)}/side-question/stop`, {
        method: 'POST',
        body: JSON.stringify(stopItemId ? { item_id: stopItemId, id: stopItemId } : {}),
        skipAuthRedirect: true,
      }).catch(() => {});
      const clearRes = await apiFetch<{ ok?: boolean; clear_gen?: number }>(
        `/api/agent/sessions/${encodeURIComponent(sid)}/side-questions`,
        {
          method: 'DELETE',
        }
      );
      const prevGen = sideClearGenBySessionRef.current.get(sid) ?? 0;
      const resGen =
        typeof clearRes?.clear_gen === 'number' && Number.isFinite(clearRes.clear_gen) ? clearRes.clear_gen : null;
      // 一次清空只能生效一次：若 SSE side_questions_cleared 已先切到同代次或更新代次，绝不二次清空后到的新回答与新排队
      const alreadyAppliedBySse =
        resGen !== null
          ? resGen <= prevGen
          : (sideClearedEventCountBySessionRef.current.get(sid) ?? 0) > sseClearsBefore;
      if (resGen !== null && resGen > prevGen) {
        sideClearGenBySessionRef.current.set(sid, resGen);
      }
      if (!alreadyAppliedBySse) {
        setSessionDetail((prev) => {
          if (!prev || prev.id !== sid) return prev;
          const next = { ...prev, side_questions: [], side_question_queue: [] };
          cacheDetail(next);
          return next;
        });
        if (detailCacheRef.current[sid]) {
          cacheDetail({ ...detailCacheRef.current[sid], side_questions: [], side_question_queue: [] });
        }
        setSessions((prev) => prev.map((s) => (s.id === sid ? { ...s, side_question_queue: [] } : s)));
      }
      push(t('已清空旁路提问历史', 'Cleared side Q&A history'), 'success');
    } catch (e) {
      push(e instanceof Error ? e.message : t('清空旁路记录失败', 'Failed to clear side Q&A history'), 'error');
    } finally {
      setBtwClearing(false);
    }
  };

  const handleBridgeBtwToMain = async (sq: AgentSideQuestion, mode: 'queue' | 'steer') => {
    const sid = activeSessionIdRef.current;
    if (!sid || btwBridgingId) return;
    const key = `${sq.id}:${mode}`;
    setBtwBridgingId(key);
    try {
      const bridged = buildBtwBridgeMessage(sq, isEn);
      const awaitingNow = isAwaitingApprovalRef.current || activeStatusRef.current === 'waiting_approval';
      const res = await dispatchMessage(sid, bridged, {
        llm_profile_id:
          selectedProfileId === FOLLOW_GLOBAL_VALUE ? '__follow_global__' : resolvedSelectedProfileId || undefined,
        llm_model: selectedModelOverride || '__follow_profile__',
        llm_reasoning_effort: selectedReasoningEffort,
        mode,
      });
      if (awaitingNow && mode === 'steer') {
        push(
          t(
            '当前会话正等待审批，插队指令将在批准或拒绝后生效',
            'Session is waiting for approval; steer will apply after approval/rejection'
          ),
          'info'
        );
      } else if (!res.queued && !res.steered) {
        push(t('已将旁路结论发往主对话', 'Sent side Q&A conclusion to main chat'), 'success');
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('发送到主对话失败', 'Failed to bridge to main chat'), 'error');
    } finally {
      setBtwBridgingId(null);
    }
  };

  const handleSendSideQuestion = async (overrideQuestion?: string) => {
    const q = (overrideQuestion ?? btwInput).trim();
    const originSid = activeSessionIdRef.current;
    const originDraftKey = originSid || NEW_SESSION_DRAFT_KEY;
    const stagedBtwUploads =
      overrideQuestion === undefined ? btwPendingImagesBySessionRef.current[originDraftKey] || [] : [];
    if ((!q && stagedBtwUploads.length === 0) || btwUploadingImage) return;
    if (splitBtwUploads(stagedBtwUploads).files.length > BTW_MAX_TEXT_FILES) {
      const cnt = splitBtwUploads(stagedBtwUploads).files.length;
      push(
        isEn
          ? `Side Q&A supports at most ${BTW_MAX_TEXT_FILES} text attachments (currently ${cnt}). Remove extra files first.`
          : `旁白文本附件最多 ${BTW_MAX_TEXT_FILES} 个（当前已选 ${cnt} 个），请先移除多余附件后再发送`,
        'error'
      );
      return;
    }
    if (originSid && (btwStreamsRef.current.has(originSid) || Boolean(btwStreamingBySessionRef.current[originSid]))) {
      await handleEnqueueSideQuestion(btwBusyMode, overrideQuestion);
      return;
    }
    if (originDraftKey === NEW_SESSION_DRAFT_KEY && creatingFromWelcome) return;
    const reqToken = ++btwReqTokenRef.current;
    if (!originSid) setBtwCreatingWelcome(true);
    if (overrideQuestion === undefined) {
      setBtwInput('', originDraftKey);
      if (stagedBtwUploads.length > 0) {
        setBtwPendingImagesBySession((prev) => {
          if (!(originDraftKey in prev)) return prev;
          const rest = { ...prev };
          delete rest[originDraftKey];
          return rest;
        });
      }
    }

    const restoreBtwDraft = (targetKey: string) => {
      if (deletedSessionIdsRef.current.has(targetKey)) return;
      if (q) setBtwInput((curr) => (curr ? curr : q), targetKey);
      if (stagedBtwUploads.length > 0) {
        setBtwPendingImagesBySession((prev) => ({
          ...prev,
          [targetKey]: [
            ...stagedBtwUploads,
            ...(prev[targetKey] || []).filter((item) => !stagedBtwUploads.some((s) => s.path === item.path)),
          ],
        }));
      }
    };
    const cleanupBtwPreviews = () => {
      if (stagedBtwUploads.length > 0) {
        revokePreviewPaths(stagedBtwUploads.map((item) => `btw::${item.path}`));
      }
    };

    let sid = originSid;
    let createdDetail: AgentSessionDetail | null = null;
    let slot: BtwSessionStreamSlot | null = null;
    try {
      if (!sid) {
        const latestProfSel = selectedProfileIdRef.current;
        const latestResolvedProf = latestProfSel === FOLLOW_GLOBAL_VALUE ? '' : latestProfSel;
        const latestModel = selectedModelOverrideRef.current;
        const latestEffort = selectedReasoningEffortRef.current;
        const welcomeUrl = (draftMetaBySessionRef.current[NEW_SESSION_DRAFT_KEY]?.targetUrl || '').trim();
        const titleTail = q ? q.slice(0, 20) : t('附件提问', 'Attachment Q&A');
        const created = await handleCreateSession({
          title: isEn ? `Side Q&A · ${titleTail}` : `旁路提问 · ${titleTail}`,
          target_url: welcomeUrl,
          llm_profile_id: latestResolvedProf,
          llm_model: latestModel,
          llm_reasoning_effort: latestEffort,
        });
        createdDetail = created;
        sid = created.id;
        migrateNewDraftToSession(sid);
      }
      setBtwCreatingWelcome(false);

      const { images: stagedImgs, files: stagedFiles } = splitBtwUploads(stagedBtwUploads);
      const imagesToSend: AgentMessageImage[] = stagedImgs.map((f) => uploadToMessageImage(sid, f));
      const filesToSend: string[] = stagedFiles.map((f) => f.name);

      const ctrl = new AbortController();
      const startedAt = performance.now();
      const draft: BtwStreamingDraft = {
        reqToken,
        id: '',
        question: q,
        ...(imagesToSend.length > 0 ? { images: imagesToSend } : {}),
        ...(filesToSend.length > 0 ? { files: filesToSend } : {}),
        committedThinking: '',
        committedAnswer: '',
        thinking: '',
        thinkingConsumedLen: 0,
        needsThinkingSep: false,
        answer: '',
        tools: [],
        startedAt,
        firstDeltaAt: null,
        lastUpdateAt: startedAt,
        estTokens: 0,
      };
      slot = {
        reqToken,
        draft,
        abort: ctrl,
        flushTimer: null,
        manualStop: false,
      };
      btwStreamsRef.current.set(sid, slot);
      if (activeSessionIdRef.current === sid) {
        btwStickBottomRef.current = true;
        setBtwShowJumpBottom(false);
      }
      setBtwStreamingSlot(sid, draft);

      let receivedDone = false;
      let abortedEmpty = false;
      let streamError = '';

      const curDetail =
        createdDetail ??
        (sessionDetailRef.current?.id === sid ? sessionDetailRef.current : detailCacheRef.current[sid] || null);
      const latestProfSel = selectedProfileIdRef.current;
      const effProfileId =
        latestProfSel === FOLLOW_GLOBAL_VALUE ? '' : latestProfSel || curDetail?.llm_profile_id || '';
      const effModel = selectedModelOverrideRef.current || curDetail?.llm_model || '';
      const effReasoningEffort =
        selectedReasoningEffortRef.current || normalizeSessionReasoningEffort(curDetail?.llm_reasoning_effort) || '';

      const isCurrentSlot = () => {
        const cur = btwStreamsRef.current.get(sid);
        return Boolean(cur && cur.reqToken === reqToken);
      };

      await streamPostSSE(
        `/api/agent/sessions/${encodeURIComponent(sid)}/side-question/stream`,
        {
          question: q,
          ...(imagesToSend.length > 0 ? { images: imagesToSend } : {}),
          ...(filesToSend.length > 0 ? { files: filesToSend } : {}),
          llm_profile_id: effProfileId,
          llm_model: effModel,
          llm_reasoning_effort: effReasoningEffort,
          max_steps: 0,
        },
        (ev) => {
          if (!isCurrentSlot()) return;
          const activeSlot = btwStreamsRef.current.get(sid)!;
          const evType = String(ev.type || '').toLowerCase();
          if (evType === 'tool_call_delta') return;
          if (evType === 'start') {
            const nextId = String(ev.item_id || ev.id || '');
            const nextQ = typeof ev.question === 'string' ? ev.question : '';
            const cur = activeSlot.draft;
            activeSlot.draft = {
              ...cur,
              id: nextId || cur.id,
              question: !cur.question.trim() && nextQ.trim() ? nextQ : cur.question,
            };
            setBtwStreamingSlot(sid, activeSlot.draft);
            return;
          }
          if (evType === 'thinking_delta' || evType === 'reasoning_delta') {
            const chunk = String(ev.delta ?? ev.text ?? '');
            if (!chunk) return;
            const now = performance.now();
            const cur = activeSlot.draft;
            const sep =
              cur.needsThinkingSep && cur.thinking && !cur.thinking.endsWith('\n') && !chunk.startsWith('\n')
                ? '\n\n'
                : '';
            activeSlot.draft = {
              ...cur,
              thinking: cur.thinking + sep + chunk,
              needsThinkingSep: false,
              firstDeltaAt: cur.firstDeltaAt ?? now,
              lastUpdateAt: now,
              estTokens: cur.estTokens + estimateChunkTokens(chunk),
            };
            scheduleBtwStreamFlushForSession(sid, reqToken);
            return;
          }
          if (evType === 'delta' || evType === 'token' || evType === 'text_delta') {
            const chunk = String(ev.delta ?? ev.text ?? '');
            if (!chunk) return;
            const now = performance.now();
            const cur = activeSlot.draft;
            activeSlot.draft = {
              ...cur,
              answer: cur.answer + chunk,
              needsThinkingSep: Boolean(cur.thinking) || cur.needsThinkingSep,
              firstDeltaAt: cur.firstDeltaAt ?? now,
              lastUpdateAt: now,
              estTokens: cur.estTokens + estimateChunkTokens(chunk),
            };
            scheduleBtwStreamFlushForSession(sid, reqToken);
            return;
          }
          if (evType === 'tool_start') {
            clearBtwFlushTimerForSession(sid);
            const cur = activeSlot.draft;
            const callId = String(ev.call_id || ev.id || `btw_tc_${cur.tools.length + 1}`);
            const tName = String(ev.name || ev.tool_name || 'tool');
            const tArgs =
              ev.args && typeof ev.args === 'object' ? (ev.args as Record<string, unknown>) : undefined;
            const evThinking = typeof ev.thinking === 'string' && ev.thinking.trim() ? ev.thinking.trim() : '';
            const stepThinking = cur.thinking.slice(cur.thinkingConsumedLen).trim();
            const boundThinking = evThinking || stepThinking || undefined;
            const nextTool: SideQuestionToolExt = {
              id: callId,
              name: tName,
              args: tArgs,
              thinking: boundThinking,
              status: 'running',
              ts: typeof ev.ts === 'string' ? ev.ts : undefined,
            };
            const existsIdx = cur.tools.findIndex((tool) => tool.id === callId);
            const nextTools =
              existsIdx >= 0
                ? cur.tools.map((tool, i) =>
                    i === existsIdx ? { ...tool, ...nextTool, thinking: boundThinking || tool.thinking } : tool
                  )
                : [...cur.tools, nextTool];
            activeSlot.draft = {
              ...cur,
              committedThinking: cur.thinking,
              committedAnswer: cur.answer,
              thinkingConsumedLen: cur.thinking.length,
              needsThinkingSep: Boolean(cur.thinking) || cur.needsThinkingSep,
              tools: nextTools,
              lastUpdateAt: performance.now(),
            };
            setBtwStreamingSlot(sid, activeSlot.draft);
            return;
          }
          if (evType === 'tool_end' || evType === 'tool_result') {
            clearBtwFlushTimerForSession(sid);
            const cur = activeSlot.draft;
            const callId = String(ev.call_id || ev.id || '');
            const tName = String(ev.name || ev.tool_name || 'tool');
            const ok = ev.ok !== false;
            const output = pickToolOutput(ev.output) ?? pickToolOutput(ev.result);
            const evThinking = typeof ev.thinking === 'string' && ev.thinking.trim() ? ev.thinking.trim() : undefined;
            const evScreenshot =
              typeof ev.screenshot_url === 'string' && ev.screenshot_url.trim() ? ev.screenshot_url.trim() : undefined;
            const evCheckpoint =
              typeof ev.checkpoint_id === 'string' && ev.checkpoint_id.trim() ? ev.checkpoint_id.trim() : undefined;
            const evErr = typeof ev.error === 'string' && ev.error.trim() ? ev.error.trim() : undefined;
            const durationMs =
              typeof ev.duration_ms === 'number' && Number.isFinite(ev.duration_ms) ? ev.duration_ms : undefined;
            const existsIdx = callId ? cur.tools.findIndex((tool) => tool.id === callId) : -1;
            const nextTools: SideQuestionToolExt[] =
              existsIdx >= 0
                ? cur.tools.map((tool, i) =>
                    i === existsIdx
                      ? {
                          ...tool,
                          ok,
                          status: (ok ? 'done' : 'failed') as 'done' | 'failed',
                          output,
                          thinking: evThinking || tool.thinking,
                          screenshot_url: evScreenshot || tool.screenshot_url,
                          checkpoint_id: evCheckpoint || tool.checkpoint_id,
                          error: evErr || tool.error,
                          duration_ms: durationMs,
                        }
                      : tool
                  )
                : [
                    ...cur.tools,
                    {
                      id: callId || `btw_tc_${cur.tools.length + 1}`,
                      name: tName,
                      ok,
                      status: (ok ? 'done' : 'failed') as 'done' | 'failed',
                      output,
                      thinking: evThinking,
                      screenshot_url: evScreenshot,
                      checkpoint_id: evCheckpoint,
                      error: evErr,
                      duration_ms: durationMs,
                    },
                  ];
            activeSlot.draft = {
              ...cur,
              needsThinkingSep: Boolean(cur.thinking) || cur.needsThinkingSep,
              tools: nextTools,
              lastUpdateAt: performance.now(),
            };
            setBtwStreamingSlot(sid, activeSlot.draft);
            return;
          }
          if (evType === 'stream_reset') {
            clearBtwFlushTimerForSession(sid);
            const cur = activeSlot.draft;
            activeSlot.draft = {
              ...cur,
              thinking: cur.committedThinking,
              answer: cur.committedAnswer,
              thinkingConsumedLen: Math.min(cur.thinkingConsumedLen, cur.committedThinking.length),
              lastUpdateAt: performance.now(),
            };
            setBtwStreamingSlot(sid, activeSlot.draft);
            return;
          }
          if (evType === 'side_question_queue') {
            const rawQ = Array.isArray(ev.queue)
              ? ev.queue
              : Array.isArray(ev.items)
                ? ev.items
                : Array.isArray(ev.side_question_queue)
                  ? ev.side_question_queue
                  : [];
            const nextQ = normalizeBtwQueue(rawQ);
            setSessionDetail((prev) => (prev && prev.id === sid ? { ...prev, side_question_queue: nextQ } : prev));
            return;
          }
          if (evType === 'done') {
            clearBtwFlushTimerForSession(sid);
            receivedDone = true;
            const itemObj = (ev.item && typeof ev.item === 'object' ? ev.item : null) as
              | (Partial<AgentSideQuestion> & { item_id?: string })
              | null;
            const cur = activeSlot.draft;
            if (itemObj) {
              const serverId = String(itemObj.id || itemObj.item_id || ev.item_id || ev.id || '');
              upsertSideQuestionLocal(
                sid,
                {
                  ...itemObj,
                  images: itemObj.images ?? (imagesToSend.length > 0 ? imagesToSend : undefined),
                  files: itemObj.files ?? (filesToSend.length > 0 ? filesToSend : undefined),
                  ...(serverId ? { id: serverId } : {}),
                },
                q
              );
            } else if (
              ev.aborted &&
              (cur.answer.trim() || cur.thinking.trim() || cur.tools.length > 0)
            ) {
              upsertSideQuestionLocal(
                sid,
                {
                  id: cur.id || String(ev.item_id || ev.id || '') || `btw_local_${reqToken}`,
                  question: cur.question,
                  images: cur.images,
                  files: cur.files,
                  answer: cur.answer,
                  thinking: cur.thinking || undefined,
                  tools: cur.tools.length > 0 ? cur.tools : undefined,
                },
                q
              );
            } else if (ev.ok === false && ev.aborted) {
              abortedEmpty = true;
              restoreBtwDraft(sid);
            }
            btwStreamsRef.current.delete(sid);
            setBtwStreamingSlot(sid, null);
            return;
          }
          if (evType === 'error') {
            clearBtwFlushTimerForSession(sid);
            streamError = String(ev.error || tr('旁路提问失败', 'Side question failed'));
            btwStreamsRef.current.delete(sid);
            setBtwStreamingSlot(sid, null);
          }
        },
        ctrl.signal
      );

      if (streamError) {
        restoreBtwDraft(sid || originDraftKey);
        if (activeSessionIdRef.current === sid) push(streamError, 'error');
      } else {
        const curSlot = btwStreamsRef.current.get(sid);
        if (
          !receivedDone &&
          curSlot &&
          curSlot.reqToken === reqToken &&
          (curSlot.draft.answer.trim() ||
            curSlot.draft.thinking.trim() ||
            curSlot.draft.tools.length > 0)
        ) {
          const cur = curSlot.draft;
          upsertSideQuestionLocal(
            sid,
            {
              id: cur.id || `btw_local_${reqToken}`,
              question: cur.question,
              images: cur.images,
              files: cur.files,
              answer: cur.answer,
              thinking: cur.thinking || undefined,
              tools: cur.tools.length > 0 ? cur.tools : undefined,
            },
            q
          );
        }
        if (!abortedEmpty) {
          cleanupBtwPreviews();
        }
      }

      if (activeSessionIdRef.current === sid && btwStickBottomRef.current) {
        window.setTimeout(() => {
          scrollBtwToBottom(false);
        }, 60);
      }
    } catch (e) {
      const isAbort =
        Boolean(slot?.abort.signal.aborted) ||
        (e instanceof DOMException && e.name === 'AbortError') ||
        (e instanceof Error && e.name === 'AbortError');

      if (isAbort) {
        if (slot?.clearing) {
          cleanupBtwPreviews();
          return;
        }
        const cur = slot?.draft || null;
        if (sid && cur && (cur.answer.trim() || cur.thinking.trim() || cur.tools.length > 0)) {
          upsertSideQuestionLocal(
            sid,
            {
              id: cur.id || `btw_local_${reqToken}`,
              question: cur.question,
              images: cur.images,
              files: cur.files,
              answer: cur.answer,
              thinking: cur.thinking || undefined,
              tools: cur.tools.length > 0 ? cur.tools : undefined,
            },
            q
          );
          cleanupBtwPreviews();
        } else {
          restoreBtwDraft(sid || originDraftKey);
        }
        if (activeSessionIdRef.current === sid) {
          push(tr('已停止旁路输出', 'Side stream stopped'), 'info');
        }
      } else {
        restoreBtwDraft(sid || originDraftKey);
        if (activeSessionIdRef.current === sid || !sid) {
          push(e instanceof Error ? e.message : tr('旁路提问失败', 'Side question failed'), 'error');
        }
      }
    } finally {
      setBtwCreatingWelcome(false);
      if (sid) {
        const curSlot = btwStreamsRef.current.get(sid);
        if (curSlot && curSlot.reqToken === reqToken) {
          clearBtwFlushTimerForSession(sid);
          btwStreamsRef.current.delete(sid);
          setBtwStreamingSlot(sid, null);
        }
      }
    }
  };

  const handlePasteAttachment = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pastedText = e.clipboardData?.getData('text/plain') || '';
    if (pastedText && /^\uFEFF?---\r?\n[\s\S]{0,800}?registerhub_handoff:/m.test(pastedText.trimStart())) {
      e.preventDefault();
      setImportModalState({ open: true, text: pastedText, filename: '' });
      return;
    }
    const imgFiles = extractClipboardImageFiles(e);
    if (imgFiles.length > 0) {
      e.preventDefault();
      void handleUploadAttachment(imgFiles);
      return;
    }
    const detectedLocalPath = detectLocalFilePathPaste(pastedText);
    if (detectedLocalPath) {
      setPastedLocalPath(detectedLocalPath);
      setDismissedPathHint('');
    }
    // 与 DSH 对齐：大段纯文本粘贴自动存成 txt 附件（Shift+粘贴为单次原文放行）
    const shiftHeld = (e.nativeEvent as unknown as { shiftKey?: boolean }).shiftKey === true;
    if (!shiftHeld && pastedText.length >= LARGE_PASTE_MIN_CHARS) {
      e.preventDefault();
      void handleLargeTextPaste(pastedText);
    }
  };

  const handleBtwPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const imgFiles = extractClipboardImageFiles(e);
    if (imgFiles.length > 0) {
      e.preventDefault();
      void handleUploadBtwImages(imgFiles);
      return;
    }
    const pastedFiles = Array.from(e.clipboardData?.files || []).filter((f) => isBtwAllowedFile(f));
    if (pastedFiles.length > 0) {
      e.preventDefault();
      void handleUploadBtwImages(pastedFiles);
    }
  };

  const handlePromoteProfileActive = async (pid: string) => {
    if (!pid || promotingProfile) return;
    setPromotingProfile(true);
    try {
      await apiFetch(`/api/llm/profiles/${encodeURIComponent(pid)}/activate`, { method: 'POST' });
      setActiveLlmId(pid);
      setViewCache('agent:activeLlmId', pid);
      const pName = profiles.find((p) => p.id === pid)?.name || pid;
      push(
        isEn ? `Set "${pName}" as global default provider` : `已将「${pName}」设为全局默认模型`,
        'success'
      );
      void loadProfiles();
    } catch (e) {
      push(e instanceof Error ? e.message : t('切换全局默认模型失败', 'Failed to switch global default provider'), 'error');
    } finally {
      setPromotingProfile(false);
    }
  };

  const handleQuickSwitchPinnedModel = async (targetProfile: LlmProfile, nextModel: string) => {
    const cleanNext = (nextModel || '').trim();
    if (!cleanNext) return;
    const currentEffective = (
      selectedModelOverrideRef.current ||
      sessionDetailRef.current?.llm_model ||
      targetProfile.model ||
      ''
    ).trim();
    if (cleanNext === currentEffective) return;
    const detectedCtx = resolveModelContextK(cleanNext, targetProfile.model_context_windows);
    const sid = activeSessionIdRef.current;
    const curProfSel = selectedProfileIdRef.current;
    const curResolvedProf = curProfSel === FOLLOW_GLOBAL_VALUE ? '' : curProfSel;
    const persistProfId =
      curProfSel === FOLLOW_GLOBAL_VALUE ? targetProfile.id : curResolvedProf || targetProfile.id;
    const nextState = {
      profileId: persistProfId,
      model: cleanNext,
      reasoningEffort: '' as SessionReasoningEffort,
    };
    if (!sid) {
      if (persistProfId && curProfSel === FOLLOW_GLOBAL_VALUE) {
        setSelectedProfileId(persistProfId);
      }
      setSelectedModelOverride(cleanNext);
      setSelectedReasoningEffort('');
      push(
        detectedCtx
          ? isEn
            ? `Session switched to ${cleanNext} (context ${formatContextWindowLabel(detectedCtx)}, session only)`
            : `当前会话已单独切换为 ${cleanNext}（上下文 ${formatContextWindowLabel(detectedCtx)}，不影响其他会话）`
          : isEn
            ? `Session switched to ${cleanNext} (session only)`
            : `当前会话已单独切换为 ${cleanNext}（不影响其他会话）`,
        'success'
      );
      return;
    }
    const prevCached = detailCacheRef.current[sid];
    const baselineState = {
      profileId: prevCached?.llm_profile_id ?? curResolvedProf,
      model: prevCached?.llm_model ?? selectedModelOverrideRef.current,
      reasoningEffort: normalizeSessionReasoningEffort(
        prevCached?.llm_reasoning_effort ?? selectedReasoningEffortRef.current
      ),
    };
    applySessionLlmStateLocal(sid, nextState);
    switchingPinnedModelCountRef.current += 1;
    setSwitchingPinnedModel(true);
    sessionLlmPatchQueueRef.current?.enqueue(sid, {
      nextState,
      baselineState,
      payload: {
        llm_profile_id: persistProfId,
        llm_model: cleanNext,
        llm_reasoning_effort: '',
      },
      onApplied: () => {
        push(
          detectedCtx
            ? isEn
              ? `Session switched to ${cleanNext} (context ${formatContextWindowLabel(detectedCtx)}, session only)`
              : `当前会话已单独切换为 ${cleanNext}（上下文 ${formatContextWindowLabel(detectedCtx)}，不影响其他会话）`
            : isEn
              ? `Session switched to ${cleanNext} (session only)`
              : `当前会话已单独切换为 ${cleanNext}（不影响其他会话）`,
          'success'
        );
      },
      onRollback: (confirmed, e) => {
        applySessionLlmStateLocal(sid, confirmed);
        push(e instanceof Error ? e.message : t('设置当前会话模型失败', 'Failed to set session model'), 'error');
      },
      onSettled: () => {
        switchingPinnedModelCountRef.current = Math.max(0, switchingPinnedModelCountRef.current - 1);
        setSwitchingPinnedModel(switchingPinnedModelCountRef.current > 0);
      },
    });
  };

  const handleResetSessionModel = async () => {
    const sid = activeSessionIdRef.current;
    const curProfSel = selectedProfileIdRef.current;
    const curResolvedProf = curProfSel === FOLLOW_GLOBAL_VALUE ? '' : curProfSel;
    if (!sid) {
      setSelectedModelOverride('');
      setSelectedReasoningEffort('');
      push(t('当前会话已恢复跟随渠道默认模型', 'Session reset to provider default model'), 'info');
      return;
    }
    const prevCached = detailCacheRef.current[sid];
    const baselineState = {
      profileId: prevCached?.llm_profile_id ?? curResolvedProf,
      model: prevCached?.llm_model ?? selectedModelOverrideRef.current,
      reasoningEffort: normalizeSessionReasoningEffort(
        prevCached?.llm_reasoning_effort ?? selectedReasoningEffortRef.current
      ),
    };
    const nextState = {
      profileId: curResolvedProf,
      model: '',
      reasoningEffort: '' as SessionReasoningEffort,
    };
    applySessionLlmStateLocal(sid, nextState);
    switchingPinnedModelCountRef.current += 1;
    setSwitchingPinnedModel(true);
    sessionLlmPatchQueueRef.current?.enqueue(sid, {
      nextState,
      baselineState,
      payload: {
        llm_profile_id: curResolvedProf,
        llm_model: '__follow_profile__',
        llm_reasoning_effort: '',
      },
      onApplied: () => {
        push(t('当前会话已恢复跟随渠道默认模型', 'Session reset to provider default model'), 'info');
      },
      onRollback: (confirmed, e) => {
        applySessionLlmStateLocal(sid, confirmed);
        push(e instanceof Error ? e.message : t('恢复渠道默认模型失败', 'Failed to reset to provider default'), 'error');
      },
      onSettled: () => {
        switchingPinnedModelCountRef.current = Math.max(0, switchingPinnedModelCountRef.current - 1);
        setSwitchingPinnedModel(switchingPinnedModelCountRef.current > 0);
      },
    });
  };

  const handleChangeSessionReasoningEffort = useCallback(
    async (nextEffort: SessionReasoningEffort) => {
      const normalized = normalizeSessionReasoningEffort(nextEffort);
      const sid = activeSessionIdRef.current;
      if (!sid) {
        setSelectedReasoningEffort(normalized);
        return;
      }
      const curProfSel = selectedProfileIdRef.current;
      const curResolvedProf = curProfSel === FOLLOW_GLOBAL_VALUE ? '' : curProfSel;
      const curModel = selectedModelOverrideRef.current;
      const prevCached = detailCacheRef.current[sid];
      const baselineState = {
        profileId: prevCached?.llm_profile_id ?? curResolvedProf,
        model: prevCached?.llm_model ?? curModel,
        reasoningEffort: normalizeSessionReasoningEffort(
          prevCached?.llm_reasoning_effort ?? selectedReasoningEffortRef.current
        ),
      };
      const nextState = {
        profileId: curResolvedProf,
        model: curModel,
        reasoningEffort: normalized,
      };
      applySessionLlmStateLocal(sid, nextState);
      savingReasoningEffortCountRef.current += 1;
      setSavingReasoningEffort(true);
      sessionLlmPatchQueueRef.current?.enqueue(sid, {
        nextState,
        baselineState,
        payload: {
          llm_profile_id: curResolvedProf,
          llm_model: curModel || '__follow_profile__',
          llm_reasoning_effort: normalized,
        },
        onRollback: (confirmed, e) => {
          applySessionLlmStateLocal(sid, confirmed);
          push(e instanceof Error ? e.message : tr('保存会话思考强度失败', 'Failed to save reasoning effort'), 'error');
        },
        onSettled: () => {
          savingReasoningEffortCountRef.current = Math.max(0, savingReasoningEffortCountRef.current - 1);
          setSavingReasoningEffort(savingReasoningEffortCountRef.current > 0);
        },
      });
    },
    [applySessionLlmStateLocal, push]
  );

  const handleProbeSessionReasoning = useCallback(
    async (targetProfile: LlmProfile, modelName: string, force: boolean) => {
      const cleanModel = (modelName || targetProfile.model || '').trim();
      if (!targetProfile.id || !cleanModel) return;
      const probeKey = `${targetProfile.id}::${cleanModel}`;
      if (probingReasoningKey === probeKey) return;
      autoProbedReasoningRef.current.add(probeKey);
      setProbingReasoningKey(probeKey);
      try {
        const res = await apiFetch<{
          ok?: boolean;
          cached?: boolean;
          capability?: ModelReasoningCap | null;
          error?: string;
        }>(`/api/llm/profiles/${encodeURIComponent(targetProfile.id)}/probe-reasoning`, {
          method: 'POST',
          body: JSON.stringify({ model: cleanModel, force }),
        });
        if (res?.ok && res.capability) {
          const nextCap = res.capability;
          setProfiles((prev) => {
            const updated = prev.map((p) =>
              p.id === targetProfile.id
                ? {
                    ...p,
                    model_reasoning_caps: {
                      ...(p.model_reasoning_caps || {}),
                      [cleanModel]: nextCap,
                    },
                  }
                : p
            );
            setViewCache('agent:profiles', updated);
            return updated;
          });
          if (force) {
            push(
              nextCap.summary || tr('已完成当前渠道思考能力实测', 'Reasoning capability probe completed'),
              nextCap.status === 'unsupported' ? 'info' : 'success'
            );
          }
        } else if (force && res?.error) {
          push(res.error, 'error');
        }
      } catch (e) {
        if (force) {
          push(e instanceof Error ? e.message : tr('思考能力实测失败', 'Reasoning capability probe failed'), 'error');
        }
      } finally {
        setProbingReasoningKey((cur) => (cur === probeKey ? null : cur));
      }
    },
    [probingReasoningKey, push]
  );

  const handleRefreshProfileModels = async (targetProfile: LlmProfile) => {
    if (refreshingProfileModels) return;
    setRefreshingProfileModels(true);
    try {
      const res = await apiFetch<{
        ok?: boolean;
        models?: Array<string | { id?: string; name?: string }>;
        model_context_windows?: Record<string, number>;
        detected_context_window_k?: number | null;
        count?: number;
        error?: string;
      }>('/api/llm/models', {
        method: 'POST',
        body: JSON.stringify({
          profile_id: targetProfile.id,
          save_catalog: true,
        }),
      });
      if (res?.ok === false) {
        push(res.error || t('拉取模型列表失败', 'Failed to fetch model list'), 'error');
        return;
      }
      const list = Array.from(
        new Set(
          (res.models || [])
            .map((it) => (typeof it === 'string' ? it.trim() : String(it?.id || it?.name || '').trim()))
            .filter(Boolean)
        )
      );
      if (list.length === 0) {
        push(t('上游未返回可用模型列表', 'Upstream returned no available models'), 'info');
        return;
      }
      const mergedCtx = {
        ...(targetProfile.model_context_windows || {}),
        ...(res.model_context_windows || {}),
      };
      const detectedCtx =
        resolveModelContextK(targetProfile.model, mergedCtx) ??
        (typeof res.detected_context_window_k === 'number' && res.detected_context_window_k > 0
          ? res.detected_context_window_k
          : null);
      setProfiles((prev) => {
        const next = prev.map((p) =>
          p.id === targetProfile.id
            ? {
                ...p,
                catalog_models: list,
                model_context_windows: mergedCtx,
                ...(detectedCtx ? { context_window_k: detectedCtx } : {}),
              }
            : p
        );
        setViewCache('agent:profiles', next);
        return next;
      });
      push(
        detectedCtx
          ? isEn
            ? `Synced ${list.length} live models from upstream (context detected: ${formatContextWindowLabel(detectedCtx)})`
            : `已从上游拉取 ${list.length} 个实时可用模型（上下文自动识别为 ${formatContextWindowLabel(detectedCtx)}）`
          : isEn
            ? `Synced ${list.length} live models from upstream`
            : `已从上游拉取 ${list.length} 个实时可用模型`,
        'success'
      );
      void loadProfiles();
    } catch (e) {
      push(e instanceof Error ? e.message : t('拉取模型列表失败', 'Failed to fetch model list'), 'error');
    } finally {
      setRefreshingProfileModels(false);
    }
  };

  const buildFallbackMarkdown = (): string => {
    if (!sessionDetail) return '';
    const lines: string[] = [
      `# ${sessionDetail.title || sessionDetail.id}`,
      '',
      `- ${t('会话 ID', 'Session ID')}: \`${sessionDetail.id}\``,
      sessionDetail.target_url ? `- ${t('目标站点', 'Target site')}: ${sessionDetail.target_url}` : '',
      `- ${t('模型', 'Model')}: \`${displayModel}\` | ${t('状态', 'Status')}: \`${activeStatus}\``,
      '',
      '---',
      '',
    ].filter((x) => x !== undefined);
    for (const m of sessionDetail.messages || []) {
      if (m.role === 'user') {
        const imgNote =
          Array.isArray(m.images) && m.images.length > 0
            ? m.images.map((img) => `[Image: ${img.name || img.subpath || 'image'}]`).join(' ')
            : '';
        const body = [imgNote, m.content || ''].filter(Boolean).join('\n\n');
        lines.push(`## ${t('用户', 'User')}`, '', body, '');
      } else if (m.role === 'assistant') {
        lines.push(`## Agent (${m.model || displayModel})`, '', m.content || '', '');
      } else if (m.role === 'tool') {
        const tn = m.tool_name || m.tool || 'tool';
        lines.push(`### ${t('工具调用', 'Tool call')}: \`${tn}\` (${m.status || 'done'})`, '');
        const out = pickToolOutput(m.tool_result) ?? pickToolOutput(m.output) ?? m.error ?? '';
        if (out) lines.push('```text', out.slice(0, 2000), '```', '');
      }
    }
    return lines.join('\n');
  };

  const fetchSessionMarkdown = async (): Promise<{ md: string; filename: string }> => {
    let md = '';
    let filename = '';
    try {
      const res = await apiFetch<string | { markdown?: string; content?: string; text?: string; filename?: string }>(
        `/api/agent/sessions/${encodeURIComponent(activeSessionId)}/export`
      );
      md = typeof res === 'string' ? res : String(res?.markdown ?? res?.content ?? res?.text ?? '');
      if (typeof res === 'object' && res?.filename) filename = res.filename;
    } catch {
      // fallback to client-side synthesis
    }
    if (!md.trim()) {
      md = buildFallbackMarkdown();
    }
    const safeTitle = (sessionDetail?.title || activeSessionId)
      .replace(/[\\/:*?"<>|]+/g, '_')
      .trim()
      .slice(0, 48);
    return {
      md,
      filename: filename || `agent-session-${safeTitle || activeSessionId}.md`,
    };
  };

  const handleCopyMarkdown = async () => {
    if (!activeSessionId || copyingMd) return;
    setCopyingMd(true);
    try {
      const { md } = await fetchSessionMarkdown();
      if (!md.trim()) {
        push(t('当前会话暂无可复制内容', 'No content to copy in this session'), 'info');
        return;
      }
      const copied = await copyText(md);
      if (copied) {
        setCopiedMd(true);
        if (copiedMdTimerRef.current !== null) {
          window.clearTimeout(copiedMdTimerRef.current);
        }
        copiedMdTimerRef.current = window.setTimeout(() => {
          setCopiedMd(false);
          copiedMdTimerRef.current = null;
        }, 1500);
        push(t('已复制完整会话 Markdown 报告到剪贴板', 'Copied full session Markdown report'), 'success');
      } else {
        push(t('复制失败，请检查剪贴板权限', 'Copy failed; check clipboard permissions'), 'error');
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('复制会话报告失败', 'Failed to copy session report'), 'error');
    } finally {
      setCopyingMd(false);
    }
  };

  const handleExportMarkdown = async () => {
    if (!activeSessionId || exportingMd) return;
    setExportingMd(true);
    try {
      const { md, filename } = await fetchSessionMarkdown();
      if (!md.trim()) {
        push(t('导出的 Markdown 报告内容为空', 'Exported Markdown report is empty'), 'error');
        return;
      }

      try {
        const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename.endsWith('.md') ? filename : `${filename}.md`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        push(isEn ? `Exported session report: ${a.download}` : `已导出会话报告：${a.download}`, 'success');
      } catch {
        const copied = await copyText(md);
        push(
          copied
            ? t('下载受限，已将 Markdown 报告复制到剪贴板', 'Download blocked; Markdown report copied to clipboard')
            : t('导出失败，请重试', 'Export failed; please retry'),
          copied ? 'info' : 'error'
        );
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('导出会话报告失败', 'Failed to export session report'), 'error');
    } finally {
      setExportingMd(false);
    }
  };

  const handleQuickLaunch = async (overrideInstruction?: string) => {
    const sourceSid = activeSessionIdRef.current;
    if (!sourceSid && creatingFromWelcome) return;
    const sourceKey = sourceSid || NEW_SESSION_DRAFT_KEY;
    const sourceMeta = draftMetaBySessionRef.current[sourceKey] || {};
    const cleanUrl = (sourceMeta.targetUrl || '').trim();
    const cleanInst = (overrideInstruction ?? sourceMeta.instruction ?? '').trim();
    if (!cleanUrl && !cleanInst) {
      push(t('请输入目标站点 URL 或一句话任务指令', 'Enter a target URL or a task instruction'), 'error');
      return;
    }
    setLaunching(true);
    try {
      let promptText = '';
      if (cleanUrl && cleanInst) {
        promptText = isEn
          ? `Target site: ${cleanUrl}\nTask instruction: ${cleanInst}`
          : `目标站点：${cleanUrl}\n任务指令：${cleanInst}`;
      } else if (cleanUrl) {
        promptText = isEn
          ? `Target site: ${cleanUrl}\nRun deep probing, reverse-engineer the protocol, write the adapter, and verify 1 account strictly single-threaded.`
          : `目标站点：${cleanUrl}\n请执行深度探测、协议逆向、编写适配器并单并发试跑 1 号验收闭环。`;
      } else {
        promptText = cleanInst;
      }

      const title = cleanUrl
        ? isEn
          ? `Run · ${extractHostTitle(cleanUrl)}`
          : `直跑 · ${extractHostTitle(cleanUrl)}`
        : cleanInst.slice(0, 26);
      const canReuse =
        sessionDetail &&
        sessionDetail.id === sourceSid &&
        (sessionDetail.messages?.length || 0) === 0 &&
        sessionDetail.status !== 'running';

      const targetSession = canReuse
        ? sessionDetail
        : await handleCreateSession({
            title,
            target_url: cleanUrl,
            llm_profile_id: resolvedSelectedProfileId,
          });
      if (sourceKey === NEW_SESSION_DRAFT_KEY) {
        migrateNewDraftToSession(targetSession.id);
      }

      await dispatchMessage(targetSession.id, promptText, {
        target_url: cleanUrl || undefined,
        llm_profile_id: selectedProfileId === FOLLOW_GLOBAL_VALUE ? '__follow_global__' : resolvedSelectedProfileId || undefined,
        llm_model: selectedModelOverride || '__follow_profile__',
      });
      setDraftMetaBySession((prev) => {
        const dropTarget = targetSession.id in prev;
        const dropSource = sourceKey in prev;
        if (!dropTarget && !dropSource) return prev;
        const rest = { ...prev };
        delete rest[targetSession.id];
        delete rest[sourceKey];
        return rest;
      });
      push(t('AI 直跑任务已下发', 'Agent task dispatched'), 'success');
    } catch (e) {
      push(e instanceof Error ? e.message : t('启动 AI 直跑失败', 'Failed to launch Agent task'), 'error');
    } finally {
      setLaunching(false);
    }
  };

  const availableSlashCommands = useMemo(
    () =>
      meta?.edition === 'pro' || meta?.edition === 'community'
        ? SLASH_COMMANDS.filter((c) => c.group === 'common')
        : SLASH_COMMANDS,
    [meta?.edition]
  );

  // 斜杠命令弹层匹配（输入以 / 开头且尚未敲空格时弹出，按「命令名精确/前缀 > 命令包含 > 标题 > 描述」排序）
  const slashMatchState = useMemo(() => {
    const m = /^\/([^\s\n]*)$/.exec(composerText);
    if (!m || slashDismissed) {
      return { open: false, query: '', items: [] as SlashCommandDef[] };
    }
    const q = (m[1] || '').trim().toLowerCase();
    if (!q) {
      return { open: true, query: '', items: availableSlashCommands };
    }
    const ranked: Array<{ cmd: SlashCommandDef; score: number }> = [];
    for (const c of availableSlashCommands) {
      const nameLow = c.name.toLowerCase();
      const titleLow = `${c.titleZh} ${c.titleEn}`.toLowerCase();
      const descLow = `${c.descriptionZh} ${c.descriptionEn}`.toLowerCase();
      let score = -1;
      if (nameLow === q) score = 0;
      else if (nameLow.startsWith(q)) score = 1;
      else if (nameLow.includes(q)) score = 2;
      else if (titleLow.includes(q)) score = 3;
      else if (descLow.includes(q)) score = 4;
      if (score >= 0) ranked.push({ cmd: c, score });
    }
    ranked.sort((a, b) => a.score - b.score);
    const items = ranked.map((r) => r.cmd);
    return { open: items.length > 0, query: q, items };
  }, [composerText, slashDismissed, availableSlashCommands]);

  const handleSendComposer = async (
    overrideRawText?: string,
    modeOverride?: 'queue' | 'steer',
    opts?: { alreadyLocked?: boolean; preserveDraft?: boolean }
  ) => {
    const sendLock = typeof sendingRef !== 'undefined' ? sendingRef : null;
    const acquiredLock = !opts?.alreadyLocked && sendLock !== null;
    const preserveDraft = Boolean(opts?.preserveDraft);
    const sourceSid = activeSessionIdRef.current;
    const sourceKey = sourceSid || NEW_SESSION_DRAFT_KEY;
    const rawInput =
      overrideRawText !== undefined ? overrideRawText : composerBySessionRef.current[sourceKey] || '';
    const text = rawInput.trim();
    const stagedUploads = !preserveDraft && sourceSid ? pendingUploadsBySessionRef.current[sourceSid] || [] : [];
    if ((!text && stagedUploads.length === 0) || sending || (acquiredLock && sendLock.current)) return;
    if (acquiredLock) sendLock.current = true;
    try {
      if (historyEdit?.sid === sourceSid && !/^\/stop\s*$/i.test(text)) {
        push(t('会话历史正在更新，输入已保留', 'History is being updated. Draft retained.'), 'info');
        return;
      }
      if ((uploadOwnerRef.current === sourceKey || (!sourceSid && creatingFromWelcome)) && !/^\/stop\s*$/i.test(text)) {
        push(t('正在准备会话或附件，请稍后发送', 'Session or attachment is not ready yet'), 'info');
        return;
      }

      setSlashDismissed(false);

      // 拦截斜杠快捷命令（会话控制 + 母港专属工作流）
      const slashExec = /^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/.exec(text);
      let effectivePrompt = text;
      let effectiveGoalMode = goalModeArmed;
      if (slashExec) {
        const cmd = slashExec[1].toLowerCase();
        const arg = (slashExec[2] || '').trim();

        if (cmd === 'goal') {
          if (!arg && stagedUploads.length === 0) {
            setGoalModeArmed((prev) => {
              const next = !prev;
              push(
                next
                  ? t('已开启「目标直通」模式', 'Goal mode enabled')
                  : t('已关闭「目标直通」模式', 'Goal mode disabled'),
                'info'
              );
              return next;
            });
            setComposerText('', sourceKey);
            if (typeof setPastedLocalPath === 'function') setPastedLocalPath(null);
            return;
          }
          effectiveGoalMode = true;
          effectivePrompt = arg;
        } else if (cmd === 'btw') {
          setBtwOpen(true);
          if (arg && btwUploadingImage) return;
          setComposerText('', sourceKey);
          if (typeof setPastedLocalPath === 'function') setPastedLocalPath(null);
          if (arg) {
            await handleSendSideQuestion(arg);
          }
          return;
        } else if (cmd === 'compact') {
          setComposerText('', sourceKey);
          if (typeof setPastedLocalPath === 'function') setPastedLocalPath(null);
          await handleCompactSession(arg);
          return;
        } else if (cmd === 'new') {
          setComposerText('', sourceKey);
          if (typeof setPastedLocalPath === 'function') setPastedLocalPath(null);
          enterNewSessionDraft({ focusComposer: true });
          return;
        } else if (cmd === 'export') {
          setComposerText('', sourceKey);
          if (typeof setPastedLocalPath === 'function') setPastedLocalPath(null);
          if (!sourceSid) {
            push(t('当前无活跃会话可导出', 'No active session to export'), 'info');
            return;
          }
          await handleExportMarkdown();
          return;
        } else if (cmd === 'stop') {
          setComposerText('', sourceKey);
          if (typeof setPastedLocalPath === 'function') setPastedLocalPath(null);
          if (!isBusy) {
            push(t('当前无正在执行的 Agent 任务', 'No running Agent task'), 'info');
            return;
          }
          await handleStopSession();
          return;
        } else {
          if (!availableSlashCommands.some((c) => c.name === cmd)) {
            push(
              isEn
                ? `Unknown or unsupported slash command in this edition: /${cmd}`
                : `未知或当前版本不支持的斜杠命令：/${cmd}`,
              'error'
            );
            return;
          }

          const expanded = expandMotherSlashCommand(cmd, arg, isEn);
          if (expanded.error) {
            push(expanded.error, 'info');
            setComposerText(`/${cmd} `, sourceKey);
            window.setTimeout(() => composerRef.current?.focus(), 10);
            return;
          }
          if (expanded.prompt) {
            effectivePrompt = expanded.prompt;
          }
        }
      }

      const stagedImageUploads = stagedUploads.filter((f) => isImageUpload(f));
      const stagedNonImageUploads = stagedUploads.filter((f) => !isImageUpload(f));
      const attachmentPrefix = stagedNonImageUploads
        .map((file) => {
          const ref = file.subpath || normalizeSessionSubpath(file.path);
          return isEn ? `[Uploaded attachment: ${ref}]\n` : `[已上传附件: ${ref}]\n`;
        })
        .join('');
      const finalText = effectivePrompt
        ? `${attachmentPrefix}${effectivePrompt}`
        : stagedNonImageUploads.length > 0
          ? `${attachmentPrefix}${t('请读取并分析以上已上传的附件内容。', 'Please read and analyze the uploaded attachment(s) above.')}`
          : '';

      const sourceMeta = preserveDraft ? {} : draftMetaBySessionRef.current[sourceKey] || {};
      const activeAutofix = preserveDraft ? null : sourceMeta.autofix || null;
      const activeTargetUrl = preserveDraft ? '' : (activeAutofix?.targetUrl || sourceMeta.targetUrl || '').trim();
      let targetSid = sourceSid;

      setSending(true);
      if (!preserveDraft) {
        setComposerText('', sourceKey);
        if (typeof setPastedLocalPath === 'function') setPastedLocalPath(null);
        if (sourceSid && stagedUploads.length > 0) {
          setPendingUploadsBySession((prev) => {
            if (!(sourceSid in prev)) return prev;
            const rest = { ...prev };
            delete rest[sourceSid];
            return rest;
          });
        }
      }
      try {
        if (!targetSid) {
          const titlePrefix = activeAutofix
            ? isEn
              ? `Fix · ${activeAutofix.project}`
              : `修站 · ${activeAutofix.project}`
            : activeTargetUrl
              ? isEn
                ? `Run · ${extractHostTitle(activeTargetUrl)}`
                : `直跑 · ${extractHostTitle(activeTargetUrl)}`
              : t('新 AI 直跑会话', 'New AI Session');
          const created = await handleCreateSession({
            title: titlePrefix,
            target_url: activeTargetUrl,
            llm_profile_id: resolvedSelectedProfileId,
          });
          targetSid = created.id;
          migrateNewDraftToSession(created.id, { clearMeta: true });
          if (activeAutofix || activeTargetUrl) {
            setDraftMetaBySession((prev) => ({
              ...prev,
              [created.id]: {
                targetUrl: activeTargetUrl,
                autofix: activeAutofix,
              },
            }));
          }
        }
        const imagesToSend: AgentMessageImage[] = stagedImageUploads.map((f) =>
          uploadToMessageImage(targetSid, f)
        );
        await dispatchMessage(targetSid, finalText, {
          target_url: activeTargetUrl || undefined,
          llm_profile_id:
            selectedProfileId === FOLLOW_GLOBAL_VALUE ? '__follow_global__' : resolvedSelectedProfileId || undefined,
          llm_model: selectedModelOverride || '__follow_profile__',
          llm_reasoning_effort: selectedReasoningEffort,
          images: imagesToSend.length > 0 ? imagesToSend : undefined,
          mode: isBusy ? (modeOverride ?? busySendMode) : 'steer',
          goal_mode: effectiveGoalMode,
        });
        if (!preserveDraft) {
          setDraftMetaBySession((prev) => {
            const dropTarget = targetSid in prev;
            const dropNew = sourceKey === NEW_SESSION_DRAFT_KEY && NEW_SESSION_DRAFT_KEY in prev;
            if (!dropTarget && !dropNew) return prev;
            const rest = { ...prev };
            if (dropTarget) delete rest[targetSid];
            if (dropNew) delete rest[NEW_SESSION_DRAFT_KEY];
            return rest;
          });
          if (stagedUploads.length > 0) {
            revokePreviewPaths(stagedUploads.map((item) => item.path));
          }
        }
      } catch (e) {
        const restoreKey = targetSid || sourceKey;
        const restoreSid = targetSid || sourceSid;
        if (deletedSessionIdsRef.current.has(restoreSid)) return;
        if (!preserveDraft) {
          recoverDraft(restoreKey, { text: rawInput, uploads: stagedUploads });
        }
        if (activeSessionIdRef.current === restoreSid) {
          push(e instanceof Error ? e.message : t('发送消息失败', 'Failed to send message'), 'error');
        }
      } finally {
        setSending(false);
      }
    } finally {
      if (acquiredLock) sendLock.current = false;
    }
  };

  const handlePickSlashCommand = (cmd: SlashCommandDef, forceInsertOnly = false) => {
    if (isAwaitingApprovalRef.current && !APPROVAL_ALLOWED_SLASH_COMMANDS.has(cmd.name)) {
      push(
        t(
          '当前等待审批，仅支持 /stop、/btw、/new、/export，或直接输入拒绝改向意见',
          'Awaiting approval: only /stop, /btw, /new, /export are allowed, or type a reject-and-redirect note'
        ),
        'info'
      );
      setSlashDismissed(true);
      return;
    }
    if (!forceInsertOnly && cmd.mode === 'immediate') {
      setSlashDismissed(false);
      void handleSendComposer(`/${cmd.name}`);
      return;
    }
    setComposerText(`/${cmd.name} `);
    setSlashDismissed(false);
    window.setTimeout(() => {
      const el = composerRef.current;
      if (el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    }, 10);
  };

  const applyConfirmedStops = (ids: Set<string>, requestedAt: number) => {
    const eligible = new Set([...ids].filter((id) => (lastUserSendTsRef.current.get(id) ?? 0) <= requestedAt));
    if (!eligible.size) return eligible;
    const confirmedAt = Date.now();
    for (const id of eligible) {
      stoppedIdsGuardRef.current.set(id, confirmedAt);
      if (typeof clearToolTail === 'function') clearToolTail(id);
      const cached = detailCacheRef.current[id] || readCachedSessionDetail(id);
      if (cached && cached.status !== 'stopped') cacheDetail({ ...cached, status: 'stopped' });
    }
    const currentSid = activeSessionIdRef.current;
    if (eligible.has(currentSid)) {
      stoppedGuardRef.current = { sessionId: currentSid, ts: confirmedAt };
      activeStatusRef.current = 'stopped';
      isBusyRef.current = false;
      resetLiveStreamTracking();
      setSessionDetail((prev) => {
        if (prev?.id !== currentSid) return prev;
        const updated = { ...prev, status: 'stopped' };
        cacheDetail(updated);
        return updated;
      });
    }
    setSessions((prev) => {
      const next = prev.map((s) => eligible.has(s.id) ? { ...s, status: 'stopped' } : s);
      setViewCache('agent:sessions', next);
      return next;
    });
    return eligible;
  };

  const handleStopSession = async () => {
    const sid = activeSessionId;
    if (!sid || stopping) return;
    setStoppingIds((prev) => new Set(prev).add(sid));
    const requestedAt = Date.now();
    try {
      const response = await apiFetch<unknown>(`/api/agent/sessions/${encodeURIComponent(sid)}/stop`, {
        method: 'POST',
        body: JSON.stringify({ cascade_children: true }),
      });
      const stopped = applyConfirmedStops(confirmedStops(response, sid), requestedAt);
      if (stopped.has(sid)) {
        const count = stopped.size - 1;
        push(count
          ? t(`已停止本次执行及 ${count} 个子会话`, `Stopped this run and ${count} child sessions`)
          : t('本次执行已停止', 'Run stopped'), 'info');
      } else if ((lastUserSendTsRef.current.get(sid) ?? 0) <= requestedAt) {
        push(t('停止未确认，正在核对会话状态', 'Stop unconfirmed. Checking session status.'), 'info');
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('停止执行失败', 'Failed to stop execution'), 'error');
    } finally {
      setStoppingIds((prev) => {
        const next = new Set(prev);
        next.delete(sid);
        return next;
      });
      if (activeSessionIdRef.current === sid && (lastUserSendTsRef.current.get(sid) ?? 0) <= requestedAt) {
        void loadSessionDetail(sid, true);
      }
      void loadSessions(false);
    }
  };

  const handleStopAllSessions = async () => {
    if (!isMother || stoppingAll || stoppingIds.size) return;
    const requested = new Set(sessions.filter((s) => classifySession(s).isActive).map((s) => s.id));
    if (activeSessionId && isBusyRef.current) requested.add(activeSessionId);
    if (!requested.size) return;
    setStoppingAll(true);
    const requestedAt = Date.now();
    try {
      const response = await apiFetch<unknown>('/api/agent/sessions/stop-all', { method: 'POST' });
      const stopped = applyConfirmedStops(confirmedStops(response), requestedAt);
      const missing = [...requested].filter((id) => !stopped.has(id)).length;
      push(missing
        ? t(`已确认停止 ${stopped.size} 个，另有 ${missing} 个待核实`, `Stopped: ${stopped.size}. Unconfirmed: ${missing}.`)
        : t(`已停止 ${stopped.size} 个运行中会话`, `Stopped ${stopped.size} running sessions`), 'info');
    } catch (e) {
      push(e instanceof Error ? e.message : t('停止全部会话失败', 'Failed to stop all sessions'), 'error');
    } finally {
      setStoppingAll(false);
      const sid = activeSessionIdRef.current;
      if (sid && requested.has(sid) && (lastUserSendTsRef.current.get(sid) ?? 0) <= requestedAt) {
        void loadSessionDetail(sid, true);
      }
      void loadSessions(false);
    }
  };

  const handleCompactSession = async (customInstructions = ''): Promise<boolean> => {
    if (!activeSessionId) {
      push(t('当前无活跃会话可压缩', 'No active session to compact'), 'info');
      return false;
    }
    if (isBusy) {
      push(
        t('当前会话正在执行中，请待本轮结束或先停止后再执行上下文压缩', 'Session is running; wait or stop before compacting'),
        'info'
      );
      return false;
    }
    if (historyEdit) {
      push(t('另一项历史操作仍在进行', 'A history operation is still pending'), 'info');
      return false;
    }
    const sid = activeSessionId;
    setHistoryEdit({ sid, kind: 'compact' });
    try {
      const res = await apiFetch<{
        ok?: boolean;
        compacted?: boolean;
        reason?: string;
        tokens_before?: number;
        tokens_after?: number;
        dropped_messages?: number;
        kept_messages?: number;
        session?: AgentSessionDetail;
      }>(`/api/agent/sessions/${encodeURIComponent(sid)}/compact`, {
        method: 'POST',
        body: JSON.stringify({
          custom_instructions: customInstructions.trim(),
          llm_profile_id:
            selectedProfileId === FOLLOW_GLOBAL_VALUE
              ? ''
              : resolvedSelectedProfileId || sessionDetail?.llm_profile_id || '',
          llm_model: selectedModelOverride || sessionDetail?.llm_model || '',
          force: true,
        }),
      });
      if (deletedSessionIdsRef.current.has(sid)) return false;
      if (res?.session?.id === sid) {
        detailCacheRef.current[sid] = res.session;
        if (activeSessionIdRef.current === sid) {
          setSessionDetail(res.session);
        }
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sid
              ? {
                  ...s,
                  context_tokens: res.session?.context_tokens ?? s.context_tokens,
                  updated_at: res.session?.updated_at ?? s.updated_at,
                }
              : s
          )
        );
      } else if (activeSessionIdRef.current === sid) {
        void loadSessionDetail(sid, true);
      }
      if (res?.compacted) {
        const before = Number(res.tokens_before ?? 0);
        const after = Number(res.tokens_after ?? 0);
        const savedPct = before > 0 ? Math.max(0, Math.round((1 - after / before) * 100)) : 0;
        const dropped = Number(res.dropped_messages ?? 0);
        push(
          isEn
            ? `Context compacted: ${formatCompactTokens(before)} -> ${formatCompactTokens(after)} (-${savedPct}%), archived ${dropped} msgs`
            : `已真压缩上下文：${formatCompactTokens(before)} → ${formatCompactTokens(after)} (-${savedPct}%)，归档 ${dropped} 条`,
          'success'
        );
      } else {
        push(res?.reason || t('当前上下文已经很精简，无需压缩', 'Context is already compact'), 'info');
      }
      return true;
    } catch (e) {
      push(e instanceof Error ? e.message : t('上下文压缩失败', 'Context compaction failed'), 'error');
      return false;
    } finally {
      setHistoryEdit(null);
    }
  };

  const handleApprovalDecision = async (
    approvalId: string,
    decision: ApprovalDecisionAction,
    note?: string
  ): Promise<boolean> => {
    const sid = activeSessionIdRef.current;
    if (
      !sid ||
      !approvalId ||
      approvalBusyId ||
      pendingApprovalId !== approvalId ||
      sessionDetailRef.current?.id !== sid ||
      resolveActivePendingApprovalId(sessionDetailRef.current, activeStatusRef.current) !== approvalId
    ) {
      return false;
    }
    const cleanNote = note?.trim() || '';
    setApprovalBusyId(approvalId);
    try {
      const result = await apiFetch(`/api/agent/approvals/${encodeURIComponent(approvalId)}`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          ...(cleanNote ? { note: cleanNote } : {}),
        }),
      });
      if (activeSessionIdRef.current !== sid) return true;
      const resolved = resolveApprovalActionResult(approvalId, decision, result);
      const status = resolved.status;
      const grantedFullAccess = resolved.permissionMode === 'full_access';
      if (grantedFullAccess) {
        push(
          t('已完全批准并开启本会话完全权限', 'Approved and enabled Full Access for this session'),
          'success'
        );
      } else if (decision === 'reject' && cleanNote) {
        push(t('已拒绝本次调用并按新意见继续', 'Rejected call and redirected with feedback'), 'info');
      } else {
        const view = approvalView(status, approvalId, t);
        push(view.label, status === 'approved' ? 'success' : 'info');
      }
      // 决定只属于这一张审批单。任务可能已被停止，运行状态由独立的服务端事件确认。
      setSessionDetail((prev) => {
        if (!prev || prev.id !== sid) return prev;
        const next: AgentSessionDetail = {
          ...prev,
          ...(grantedFullAccess ? { permission_mode: 'full_access' as const } : {}),
          pending_approval:
            prev.pending_approval?.status === 'pending' &&
            (prev.pending_approval.approval_id || prev.pending_approval.id) === approvalId
              ? null
              : prev.pending_approval,
          messages: (prev.messages || []).map((m) =>
            m.role === 'approval' && m.status === 'pending' && (m.approval_id || m.id) === approvalId
              ? { ...m, status, ...(cleanNote ? { note: cleanNote } : {}) }
              : m
          ),
        };
        cacheDetail(next);
        return next;
      });
      if (grantedFullAccess) {
        setSessions((prev) => {
          const next = prev.map((s) => (s.id === sid ? { ...s, permission_mode: 'full_access' as const } : s));
          setViewCache('agent:sessions', next);
          return next;
        });
        patchGlobalSession(sid, { permission_mode: 'full_access' });
      }
      if (status === 'unknown' || sseStateRef.current !== 'connected') {
        void loadSessionDetail(sid, true);
      }
      return true;
    } catch (e) {
      if (activeSessionIdRef.current === sid) {
        push(e instanceof Error ? e.message : t('审批操作失败', 'Approval action failed'), 'error');
        void loadSessionDetail(sid, true);
      }
      return false;
    } finally {
      setApprovalBusyId(null);
    }
  };

  const handleTogglePermissionMode = async () => {
    if (togglingPermissionMode) return;
    const sid = activeSessionIdRef.current;
    const curMode: AgentPermissionMode = sid
      ? (sessionDetailRef.current?.id === sid
          ? sessionDetailRef.current.permission_mode
          : sessions.find((s) => s.id === sid)?.permission_mode) || 'standard'
      : draftPermissionModeRef.current;
    const nextMode: AgentPermissionMode = curMode === 'full_access' ? 'standard' : 'full_access';

    if (!sid) {
      draftPermissionTouchedRef.current = true;
      setDraftPermissionMode(nextMode);
      push(
        nextMode === 'full_access'
          ? t('新会话将启用完全权限模式', 'New session will start in Full Access mode')
          : t('新会话将使用默认确认模式', 'New session will use Standard approval mode'),
        'info'
      );
      return;
    }

    setTogglingPermissionMode(true);
    const applyMode = (mode: AgentPermissionMode) => {
      setSessionDetail((prev) => {
        if (!prev || prev.id !== sid) return prev;
        const next = { ...prev, permission_mode: mode };
        cacheDetail(next);
        return next;
      });
      setSessions((prev) => {
        const next = prev.map((s) => (s.id === sid ? { ...s, permission_mode: mode } : s));
        setViewCache('agent:sessions', next);
        return next;
      });
      patchGlobalSession(sid, { permission_mode: mode });
    };

    applyMode(nextMode);
    try {
      const res = await apiFetch<{ ok?: boolean; permission_mode?: AgentPermissionMode }>(
        `/api/agent/sessions/${encodeURIComponent(sid)}/permission-mode`,
        {
          method: 'PATCH',
          body: JSON.stringify({ permission_mode: nextMode }),
        }
      );
      const confirmedMode: AgentPermissionMode =
        res?.permission_mode === 'full_access'
          ? 'full_access'
          : res?.permission_mode === 'standard'
            ? 'standard'
            : nextMode;
      applyMode(confirmedMode);
      push(
        confirmedMode === 'full_access'
          ? t('已开启本会话完全权限（自动放行需审批工具）', 'Full Access enabled for this session')
          : t('已切回默认确认模式', 'Switched back to Standard approval mode'),
        confirmedMode === 'full_access' ? 'success' : 'info'
      );
    } catch (e) {
      applyMode(curMode);
      push(e instanceof Error ? e.message : t('切换权限模式失败', 'Failed to toggle permission mode'), 'error');
    } finally {
      setTogglingPermissionMode(false);
    }
  };

  const handleApproveAllPending = async () => {
    if (approvingAll) return;
    const targets = sessions
      .filter((s) => classifySession(s).state === 'waiting_approval')
      .map((s) => s.id);
    if (targets.length === 0) return;
    setApprovingAll(true);
    try {
      const res = await apiFetch<{
        ok?: boolean;
        approved_ids?: string[];
        count?: number;
        failed?: Array<{ id?: string; error?: string }>;
      }>('/api/agent/approvals/approve-all', {
        method: 'POST',
        body: JSON.stringify({ session_ids: targets }),
      });
      const approvedIds = Array.isArray(res?.approved_ids)
        ? res.approved_ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : [];
      const failedList = Array.isArray(res?.failed) ? res.failed : [];
      const approvedSet = new Set(approvedIds);
      const count =
        approvedIds.length > 0
          ? approvedIds.length
          : typeof res?.count === 'number'
            ? res.count
            : 0;

      if (res?.ok === false) {
        push(t('批量批准未确认成功，请核对审批状态', 'Approve all did not confirm success'), 'error');
      } else if (failedList.length > 0) {
        push(
          count > 0
            ? isEn
              ? `Approved ${count} pending approval(s); ${failedList.length} failed`
              : `已批准 ${count} 项，另有 ${failedList.length} 项审批失败`
            : isEn
              ? `Failed to approve ${failedList.length} pending approval(s)`
              : `批量批准失败（${failedList.length} 项未通过）`,
          'error'
        );
      } else if (count < targets.length) {
        push(
          isEn
            ? `Approved ${count} of ${targets.length} pending approval(s) (some may already be resolved)`
            : `已批量批准 ${count} / ${targets.length} 项待审批（部分可能已处理）`,
          'info'
        );
      } else {
        push(
          isEn ? `Approved ${count} pending approval(s)` : `已批量批准 ${count} 项待审批操作`,
          'success'
        );
      }

      const curSid = activeSessionIdRef.current;
      const curDetail = curSid && sessionDetailRef.current?.id === curSid ? sessionDetailRef.current : null;
      const curPendingId = resolveActivePendingApprovalId(curDetail, activeStatusRef.current);
      if (curSid && curPendingId && approvedSet.has(curPendingId)) {
        setSessionDetail((prev) => {
          if (!prev || prev.id !== curSid) return prev;
          const next: AgentSessionDetail = {
            ...prev,
            status: prev.status === 'waiting_approval' ? 'running' : prev.status,
            pending_approval_tool: '',
            pending_approval:
              prev.pending_approval?.status === 'pending' &&
              (prev.pending_approval.approval_id || prev.pending_approval.id) === curPendingId
                ? null
                : prev.pending_approval,
            messages: (prev.messages || []).map((m) =>
              m.role === 'approval' && m.status === 'pending' && (m.approval_id || m.id) === curPendingId
                ? { ...m, status: 'approved' }
                : m
            ),
          };
          cacheDetail(next);
          return next;
        });
        setSessions((prev) => {
          const next = prev.map((s) =>
            s.id === curSid && s.status === 'waiting_approval'
              ? { ...s, status: 'running', pending_approval_tool: '' }
              : s
          );
          setViewCache('agent:sessions', next);
          return next;
        });
        patchGlobalSession(curSid, { status: 'running', pending_approval_tool: '' });
      }
      if (curSid && targets.includes(curSid)) {
        void loadSessionDetail(curSid, true);
      }
      void loadSessions(false);
    } catch (e) {
      push(e instanceof Error ? e.message : t('批量批准失败', 'Failed to approve all'), 'error');
    } finally {
      setApprovingAll(false);
    }
  };

  const handleJumpNextPendingApproval = () => {
    const list = sessions.filter((s) => classifySession(s).state === 'waiting_approval');
    if (list.length === 0) return;
    const curSid = activeSessionIdRef.current;
    let nextIdx = approvalCycleIdxRef.current % list.length;
    if (list.length > 1 && list[nextIdx].id === curSid) {
      nextIdx = (nextIdx + 1) % list.length;
    }
    approvalCycleIdxRef.current = (nextIdx + 1) % list.length;
    selectSession(list[nextIdx].id);
  };

  // Profile dropdown options
  const configuredProfiles = useMemo(
    () =>
      profiles.filter(
        (p) =>
          p.has_key ||
          p.has_api_key ||
          Boolean(p.api_key_hint || p.api_key_masked || p.masked_key) ||
          isLocalEndpoint(p.base_url)
      ),
    [profiles]
  );

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeLlmId || p.active || p.is_active) || profiles[0],
    [profiles, activeLlmId]
  );

  const boundProfile = useMemo(() => {
    const pid =
      selectedProfileId === FOLLOW_GLOBAL_VALUE
        ? ''
        : selectedProfileId || sessionDetail?.llm_profile_id || '';
    return (pid ? profiles.find((p) => p.id === pid) : undefined) || activeProfile;
  }, [profiles, sessionDetail?.llm_profile_id, selectedProfileId, activeProfile]);

  const profileOptions = useMemo(() => {
    const opts = [
      {
        value: FOLLOW_GLOBAL_VALUE,
        label: activeProfile
          ? isEn
            ? `★ Global default (${activeProfile.name})`
            : `★ 跟随全局激活 (${activeProfile.name})`
          : t('跟随全局激活模型', 'Follow global default'),
        hint: activeProfile
          ? `${activeProfile.model} · ${activeProfile.format.toUpperCase()}`
          : t('请先在 AI 引擎配置', 'Configure in AI Engine first'),
      },
    ];
    for (const p of profiles) {
      const hasKey = p.has_key || p.has_api_key || Boolean(p.api_key_hint || p.api_key_masked || p.masked_key);
      const localNoKey = !hasKey && isLocalEndpoint(p.base_url);
      opts.push({
        value: p.id,
        label: `${p.id === activeLlmId || p.active || p.is_active ? '★ ' : ''}${p.name}`,
        hint: `${p.model}${
          hasKey
            ? ''
            : localNoKey
              ? t(' · 本地免 Key', ' · Local (no key)')
              : t(' · 未配置 Key', ' · No API key')
        }`,
      });
    }
    return opts;
  }, [profiles, activeLlmId, activeProfile, isEn, t]);

  const activeSummary = useMemo(
    () => (activeSessionId ? sessions.find((s) => s.id === activeSessionId) || null : null),
    [sessions, activeSessionId]
  );
  const activeDetail =
    sessionDetail?.id === activeSessionId
      ? sessionDetail
      : activeSessionId
        ? detailCacheRef.current[activeSessionId] || readCachedSessionDetail(activeSessionId) || null
        : null;

  const activeRow = activeDetail ? latestSession(activeSummary || undefined, activeDetail) : activeSummary;
  const activeStatus = activeRow?.status || 'idle';
  activeStatusRef.current = activeStatus;
  const isBusy = activeStatus === 'running' || activeStatus === 'waiting_approval';
  isBusyRef.current = isBusy;
  const statusInfo = sessionOutcome(activeRow || {}, t);
  const sessionError = activeDetail?.error || activeDetail?.last_error || '';

  const handlePreviewShot = useCallback((url: string, title: string) => {
    setPreviewShot({ url, title });
  }, []);
  const handleHistoryPreviewShot = useCallback((url: string, title: string) => {
    setPreviewShot({ url, title, historySid: activeSessionIdRef.current });
  }, []);

  const handleOpenQViewFile = useCallback(
    async (sidArg: string | undefined, subpathArg: string, label?: string) => {
      const sid = String(sidArg || activeSessionIdRef.current || '').trim();
      const subpath = String(subpathArg || '').trim();
      if (!sid || !subpath) {
        push(t('缺少会话或文件路径，无法用 QView 预览', 'Missing session or file path for QView preview'), 'error');
        return;
      }
      try {
        await openSessionFileInQView(sid, subpath);
        push(t(`已在 QView 打开：${label || subpath}`, `Opened in QView: ${label || subpath}`), 'success');
      } catch (e) {
        push(e instanceof Error ? e.message : t('拉起 QView 失败', 'Failed to open QView'), 'error');
      }
    },
    [push, t]
  );

  const handlePreviewSessionFile = useCallback(
    (sidArg: string | undefined, subpathArg: string, titleArg?: string, source: 'history' | 'draft' = 'draft') => {
      const sid = String(sidArg || activeSessionIdRef.current || '').trim();
      const subpath = normalizeSessionSubpath(subpathArg);
      if (!sid || !subpath) {
        push(t('缺少会话或文件路径，无法预览', 'Missing session or file path for preview'), 'error');
        return;
      }
      const fileName = titleArg || subpath.split('/').pop() || subpath;
      if (isTextPreviewableName(fileName)) {
        setTextPreview({ sid, subpath, title: fileName, historySid: source === 'history' ? sid : undefined });
        return;
      }
      if (qviewAvailable) {
        void handleOpenQViewFile(sid, subpath, fileName);
        return;
      }
      push(
        t(
          '该文件格式暂不支持内置预览，且本机未安装 QView',
          'Built-in preview does not support this file type, and QView is not installed'
        ),
        'error'
      );
    },
    [handleOpenQViewFile, push, qviewAvailable, t]
  );

  const handleHistoryPreviewAttachment = useCallback(
    (subpath: string) => {
      handlePreviewSessionFile(activeDetail?.id || activeSessionId, subpath, undefined, 'history');
    },
    [activeDetail?.id, activeSessionId, handlePreviewSessionFile]
  );

  const loadTextPreview = useCallback(async (): Promise<TextFilePreviewPayload> => {
    if (!textPreview) return { text: '' };
    return apiFetch<TextFilePreviewPayload>(
      `/api/agent/sessions/${encodeURIComponent(textPreview.sid)}/file-preview?subpath=${encodeURIComponent(textPreview.subpath)}`
    );
  }, [textPreview]);

  const handleApprovalDecisionRef = useRef(handleApprovalDecision);
  handleApprovalDecisionRef.current = handleApprovalDecision;

  const handleApprovalDecisionStable = useCallback((id: string, decision: ApprovalDecisionAction) => {
    void handleApprovalDecisionRef.current(id, decision);
  }, []);

  const handleForkSessionRef = useRef(handleForkSession);
  handleForkSessionRef.current = handleForkSession;
  const handleForkFromMessageStable = useCallback((mid: string) => {
    void handleForkSessionRef.current(mid);
  }, []);

  const handleRewindFromMessageRef = useRef(handleRewindFromMessage);
  handleRewindFromMessageRef.current = handleRewindFromMessage;
  const handleRewindFromMessageStable = useCallback((mid: string) => {
    void handleRewindFromMessageRef.current(mid);
  }, []);

  const handleRestoreCheckpoint = useCallback(
    async (checkpointId: string, label: string) => {
      const sid = activeSessionId;
      if (!sid || !checkpointId) return;
      const targetName = label || tr('适配器脚本', 'adapter script');
      const ok = await confirm({
        title: tr('回滚脚本代码至该步写入前？', 'Restore script before this edit?'),
        description: tr(
          `将把 ${targetName} 恢复到检查点 ${checkpointId} 写入前的版本。系统会自动保存一份回滚前备份，且完整保留当前对话记录。`,
          `Restore ${targetName} to checkpoint ${checkpointId}. A safety backup will be created automatically while preserving the full chat history.`
        ),
        confirmText: tr('确认回滚', 'Restore'),
        cancelText: tr('取消', 'Cancel'),
      });
      if (!ok) return;
      setRestoringCheckpointId(checkpointId);
      try {
        const res = await apiFetch<{
          ok?: boolean;
          project?: string;
          file?: string;
          restored_lines?: number;
          backup_checkpoint_id?: string;
        }>(`/api/agent/sessions/${encodeURIComponent(sid)}/checkpoints/${encodeURIComponent(checkpointId)}/restore`, {
          method: 'POST',
        });
        const projLabel = res?.project || tr('脚本', 'script');
        const linesCount = res?.restored_lines ?? 0;
        const backupId = res?.backup_checkpoint_id || '';
        push(
          tr(
            `已回滚 ${projLabel} 至写入前状态（${linesCount} 行；回滚前已备份 ${backupId}）`,
            `Restored ${projLabel} (${linesCount} lines; backup ${backupId})`
          ),
          'success'
        );
        if (activeSessionIdRef.current === sid) {
          void loadSessionDetail(sid, true);
        }
      } catch (e) {
        push(e instanceof Error ? e.message : tr('回滚检查点失败', 'Failed to restore checkpoint'), 'error');
      } finally {
        setRestoringCheckpointId((cur) => (cur === checkpointId ? null : cur));
      }
    },
    [activeSessionId, confirm, loadSessionDetail, push]
  );

  // Token usage, cache hit rate & true live context window budget (严格按当前会话 ID 隔离，杜绝切会话瞬间借用旧会话数字)
  const inputTokens =
    activeDetail?.usage?.input_tokens ??
    activeDetail?.usage?.prompt_tokens ??
    activeDetail?.token_usage?.input_tokens ??
    activeDetail?.token_usage?.prompt_tokens ??
    activeDetail?.input_tokens ??
    activeSummary?.input_tokens ??
    0;
  const outputTokens =
    activeDetail?.usage?.output_tokens ??
    activeDetail?.usage?.completion_tokens ??
    activeDetail?.token_usage?.output_tokens ??
    activeDetail?.token_usage?.completion_tokens ??
    activeDetail?.output_tokens ??
    activeSummary?.output_tokens ??
    0;
  const cacheReadTokens =
    activeDetail?.usage?.cache_read_tokens ??
    activeDetail?.token_usage?.cache_read_tokens ??
    activeDetail?.cache_read_tokens ??
    activeSummary?.cache_read_tokens ??
    0;
  const cacheWriteTokens =
    activeDetail?.usage?.cache_write_tokens ??
    activeDetail?.token_usage?.cache_write_tokens ??
    activeDetail?.cache_write_tokens ??
    activeSummary?.cache_write_tokens ??
    0;
  const rawContextTokens =
    activeDetail?.usage?.context_tokens ??
    activeDetail?.token_usage?.context_tokens ??
    activeDetail?.context_tokens ??
    activeSummary?.context_tokens;
  const effectiveContextTokens =
    rawContextTokens !== undefined &&
    rawContextTokens !== null &&
    Number.isFinite(Number(rawContextTokens))
      ? Math.max(0, Number(rawContextTokens))
      : inputTokens;

  const effectiveSessionModel = (
    selectedModelOverride ||
    activeDetail?.llm_model ||
    activeSummary?.llm_model ||
    boundProfile?.model ||
    ''
  ).trim();
  const rawDisplayModel = effectiveSessionModel || activeDetail?.model || activeSummary?.model || '';
  const displayModel = rawDisplayModel || t('未绑定模型', 'No model');

  // 当前活跃模型首次进入且从未探测过思考能力时，按需静默探测一次（结果 7 天持久化，零批量扫目录）
  useEffect(() => {
    if (!boundProfile || !boundProfile.id || !effectiveSessionModel) return;
    const hasAuth = Boolean(
      boundProfile.has_key ??
        boundProfile.has_api_key ??
        (boundProfile.key_count ?? 0) > 0 ??
        isLocalEndpoint(boundProfile.base_url)
    );
    if (!hasAuth) return;
    const existingCap = lookupModelReasoningCap(effectiveSessionModel, boundProfile.model_reasoning_caps);
    if (existingCap) return;
    const resolvedSpec = resolveReasoningOptionsForUI(effectiveSessionModel, boundProfile.format, null);
    if (!resolvedSpec.visible) return;
    const probeKey = `${boundProfile.id}::${effectiveSessionModel}`;
    if (autoProbedReasoningRef.current.has(probeKey)) return;
    void handleProbeSessionReasoning(boundProfile, effectiveSessionModel, false);
  }, [boundProfile, effectiveSessionModel, handleProbeSessionReasoning]);

  const contextWindowK = useMemo(() => {
    return getEffectiveContextWindowK(
      rawDisplayModel,
      boundProfile?.model_context_windows,
      boundProfile?.context_window_k,
      boundProfile?.model
    );
  }, [boundProfile, rawDisplayModel]);

  const contextUsagePct = Math.min(100, Math.round((effectiveContextTokens / (contextWindowK * 1000)) * 100));
  const sessionCacheHitPct = computeCacheHitPct(inputTokens, cacheReadTokens);
  const lastAssistantMetrics = useMemo(() => {
    const msgs = activeDetail?.messages || [];
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      if (msgs[i].role === 'assistant' && msgs[i].metrics) return msgs[i].metrics!;
    }
    return null;
  }, [activeDetail?.messages]);
  const lastTokS =
    activeDetail?.usage?.last_tok_s ??
    activeDetail?.token_usage?.last_tok_s ??
    activeDetail?.last_tok_s ??
    lastAssistantMetrics?.tok_s ??
    activeSummary?.last_tok_s ??
    0;
  const lastTtftMs =
    activeDetail?.usage?.last_ttft_ms ??
    activeDetail?.token_usage?.last_ttft_ms ??
    activeDetail?.last_ttft_ms ??
    lastAssistantMetrics?.ttft_ms ??
    activeSummary?.last_ttft_ms ??
    0;
  const hasSessionTelemetry =
    effectiveContextTokens > 0 || inputTokens > 0 || outputTokens > 0 || lastTokS > 0 || hasLiveStream;
  const stepsCount =
    activeDetail?.steps_count ??
    activeDetail?.step_count ??
    activeDetail?.steps ??
    activeSummary?.steps_count ??
    activeSummary?.step_count ??
    activeSummary?.steps ??
    0;

  const contextLabelClass =
    contextUsagePct > 90
      ? 'text-rose-600 dark:text-rose-400 font-semibold'
      : contextUsagePct > 75
        ? 'text-amber-600 dark:text-amber-400 font-medium'
        : 'text-zinc-500 dark:text-zinc-400';

  // Skip blank assistant messages
  const visibleMessages = useMemo(
    () =>
      (activeDetail?.messages || []).filter(
        (m) => !(m.role === 'assistant' && !m.content?.trim() && !m.thinking?.trim())
      ),
    [activeDetail?.messages]
  );

  const filteredMessages = useMemo(
    () => filterChatMessages(visibleMessages, chatViewFilter),
    [visibleMessages, chatViewFilter]
  );

  const errorMessageCount = useMemo(
    () => filterChatMessages(visibleMessages, 'errors').length,
    [visibleMessages]
  );

  // 相邻工具调用自动合并成组，并将纯思考 / 伴随工具调用的思考收归工具包，避免连续工具被撕裂或思考块裸露溢出
  const renderBlocks = useMemo(() => {
    const blocks: RenderBlockItem[] = [];
    let userTurnSeq = 0;

    const inspectAssistant = (m: AgentMessage) => {
      const parsed = extractInlineThinking(m.content || '', m.thinking || '', false);
      const rawVisible = parsed.content;
      const hasVisibleBody = Boolean(rawVisible.trim());
      const hasToolCalls = Boolean((m as AgentMessage & { has_tool_calls?: boolean }).has_tool_calls);
      return {
        thinking: parsed.thinking.trim(),
        content: rawVisible,
        hasVisibleBody,
        hasToolCalls,
      };
    };

    const hasUpcomingTool = (fromIdx: number): boolean => {
      for (let j = fromIdx; j < filteredMessages.length; j += 1) {
        const nextMsg = filteredMessages[j];
        if (nextMsg.role === 'tool') return true;
        if (nextMsg.role === 'assistant') {
          const info = inspectAssistant(nextMsg);
          if (!info.hasVisibleBody) continue;
          return false;
        }
        return false;
      }
      return false;
    };

    let pendingPreThinking: string[] = [];

    for (let idx = 0; idx < filteredMessages.length; idx += 1) {
      const msg = filteredMessages[idx];
      if (msg.role === 'tool') {
        const mergedThinking =
          pendingPreThinking.length > 0
            ? mergeThinkingFragments(...pendingPreThinking, msg.thinking)
            : msg.thinking;
        pendingPreThinking = [];
        const toolItem =
          mergedThinking && mergedThinking !== msg.thinking ? { ...msg, thinking: mergedThinking } : msg;

        const last = blocks[blocks.length - 1];
        if (last && last.kind === 'tool_group') {
          if (last.trailingThinking) {
            const withTrailing = mergeThinkingFragments(last.trailingThinking, toolItem.thinking);
            last.trailingThinking = undefined;
            last.items.push(
              withTrailing && withTrailing !== toolItem.thinking ? { ...toolItem, thinking: withTrailing } : toolItem
            );
          } else {
            last.items.push(toolItem);
          }
        } else {
          blocks.push({
            kind: 'tool_group',
            items: [toolItem],
            firstIdx: idx,
            key: `tool-grp-${msg.id || idx}`,
          });
        }
        continue;
      }

      if (msg.role === 'assistant') {
        const info = inspectAssistant(msg);
        const upcomingTool = hasUpcomingTool(idx + 1);
        const prevBlock = blocks[blocks.length - 1];
        const prevIsToolGroup = Boolean(prevBlock && prevBlock.kind === 'tool_group');

        if (!info.hasVisibleBody) {
          if (!info.thinking) {
            // 剥离孤立标签后彻底为空的占位助手消息，静默跳过避免撕裂相邻工具包
            continue;
          }
          if (upcomingTool) {
            pendingPreThinking.push(info.thinking);
            continue;
          }
          if (prevIsToolGroup && prevBlock.kind === 'tool_group') {
            prevBlock.trailingThinking = mergeThinkingFragments(prevBlock.trailingThinking, info.thinking);
            continue;
          }
          blocks.push({
            kind: 'message',
            msg,
            idx,
            key: msg.id || `${msg.role}-${idx}`,
          });
          continue;
        }

        if (info.thinking && (info.hasToolCalls || upcomingTool)) {
          if (upcomingTool) {
            pendingPreThinking.push(info.thinking);
            blocks.push({
              kind: 'message',
              msg: { ...msg, content: info.content, thinking: undefined },
              idx,
              key: msg.id || `${msg.role}-${idx}`,
            });
            continue;
          }
          if (prevIsToolGroup && prevBlock.kind === 'tool_group') {
            prevBlock.trailingThinking = mergeThinkingFragments(prevBlock.trailingThinking, info.thinking);
            blocks.push({
              kind: 'message',
              msg: { ...msg, content: info.content, thinking: undefined },
              idx,
              key: msg.id || `${msg.role}-${idx}`,
            });
            continue;
          }
        }
      }

      if (pendingPreThinking.length > 0) {
        const last = blocks[blocks.length - 1];
        if (last && last.kind === 'tool_group') {
          last.trailingThinking = mergeThinkingFragments(last.trailingThinking, ...pendingPreThinking);
        }
        pendingPreThinking = [];
      }

      blocks.push({
        kind: 'message',
        msg,
        idx,
        key: msg.id || `${msg.role}-${idx}`,
        ...(msg.role === 'user' ? { userTurnIndex: userTurnSeq++ } : {}),
      });
    }
    return blocks;
  }, [filteredMessages]);

  const userTurnBlockIndices = useMemo(() => {
    const indices: number[] = [];
    for (let i = 0; i < renderBlocks.length; i += 1) {
      const b = renderBlocks[i];
      if (b.kind === 'message' && b.msg.role === 'user' && typeof b.userTurnIndex === 'number') {
        indices.push(i);
      }
    }
    return indices;
  }, [renderBlocks]);

  const rawHiddenBlocksCount = Math.max(0, renderBlocks.length - visibleBlockLimit);
  const curWindowKey = `${activeDetail?.id || activeSessionId}::${chatViewFilter}`;
  const pinnedWindow = scrollWindowStartRef.current;
  // 用户向上翻阅历史时锁死顶部起始下标，且保持锁定直至在底部静置回收，避免滚回底部途经 120px 线时骤删顶部块造成视口瞬移
  const shouldHoldWindowPin =
    pinnedWindow.key === curWindowKey &&
    pinnedWindow.start >= 0 &&
    rawHiddenBlocksCount > pinnedWindow.start &&
    (!stickBottomRef.current || pinnedWindow.pinned);
  const hiddenBlocksCount = shouldHoldWindowPin ? pinnedWindow.start : rawHiddenBlocksCount;
  const displayedBlocks = useMemo(
    () => (hiddenBlocksCount > 0 ? renderBlocks.slice(hiddenBlocksCount) : renderBlocks),
    [renderBlocks, hiddenBlocksCount]
  );

  useLayoutEffect(() => {
    scrollWindowStartRef.current = {
      key: curWindowKey,
      start: hiddenBlocksCount,
      pinned: shouldHoldWindowPin,
    };
  }, [curWindowKey, hiddenBlocksCount, shouldHoldWindowPin]);

  // 尾部窗口回收减少 hiddenBlocksCount / 增加 hiddenBlocksCount 且贴底时，在绘制前同步重锚底部防跳屏
  useLayoutEffect(() => {
    if (!instantScrollPendingRef.current || !stickBottomRef.current) return;
    const el = scrollContainerRef.current;
    if (!el) return;
    instantScrollPendingRef.current = false;
    markProgrammaticScroll(el, el.scrollHeight);
  }, [hiddenBlocksCount, markProgrammaticScroll]);

  const revealEarlierBlocks = useCallback(
    (mode: 'more' | 'all') => {
      cancelReclaimTimer();
      const el = scrollContainerRef.current;
      if (el) {
        prependAnchorRef.current = {
          scrollHeight: el.scrollHeight,
          scrollTop: el.scrollTop,
        };
      }
      stickBottomRef.current = false;
      instantScrollPendingRef.current = false;
      setVisibleBlockLimit((prev) =>
        mode === 'all' ? Math.max(prev, renderBlocks.length + 1000) : prev + VISIBLE_BLOCKS_STEP
      );
    },
    [cancelReclaimTimer, renderBlocks.length]
  );

  // 顶部增量展开更早历史记录时，在绘制前按高度差补偿 scrollTop，实现零跳动丝滑向上翻阅
  useLayoutEffect(() => {
    const anchor = prependAnchorRef.current;
    if (!anchor) return;
    prependAnchorRef.current = null;
    const el = scrollContainerRef.current;
    if (!el) return;
    const deltaH = el.scrollHeight - anchor.scrollHeight;
    if (deltaH > 0) {
      markProgrammaticScroll(el, anchor.scrollTop + deltaH);
    }
  }, [displayedBlocks.length, markProgrammaticScroll]);

  const pendingApprovalId = useMemo(
    () =>
      resolveActivePendingApprovalId(
        activeDetail?.id === activeSessionId ? activeDetail : null,
        activeStatus
      ),
    [activeDetail, activeSessionId, activeStatus]
  );

  // 若概览 SSE 先把状态推到 waiting_approval 且序号领先 activeDetail，及时刷新详情补齐待审批卡
  useEffect(() => {
    if (
      activeStatus !== 'waiting_approval' ||
      !activeSessionId ||
      !activeDetail ||
      activeDetail.id !== activeSessionId ||
      pendingApprovalId
    ) {
      return;
    }
    const overviewSeq = activeSummary?.last_seq ?? -1;
    const detailSeq = activeDetail.last_seq ?? -1;
    if (overviewSeq > detailSeq) {
      flushOnDetailRef.current?.();
      void loadSessionDetail(activeSessionId, true);
    }
  }, [activeStatus, activeSessionId, activeDetail, activeSummary?.last_seq, pendingApprovalId, loadSessionDetail]);

  // Pending approval fallback if backend only sets session.pending_approval instead of pushing a message
  const orphanPendingApproval: AgentApproval | null = useMemo(() => {
    const pa = activeDetail?.pending_approval;
    if (!pa || pa.status !== 'pending') return null;
    const pid = pa.approval_id || pa.id;
    const alreadyInMessages = displayedBlocks.some(
      (b) =>
        b.kind === 'message' &&
        b.msg.role === 'approval' &&
        (b.msg.approval_id === pid || b.msg.id === pid || b.msg.id === `approval-${pid}`)
    );
    return alreadyInMessages ? null : pa;
  }, [activeDetail?.pending_approval, displayedBlocks]);

  const planSteps = activeDetail?.plan_steps || [];
  const sideQuestions = activeDetail?.side_questions || [];
  const btwQueue = activeDetail?.side_question_queue || activeSummary?.side_question_queue || [];
  const queuedMessages = activeDetail?.queued_messages || [];
  const activePermissionMode: AgentPermissionMode = activeSessionId
    ? activeDetail?.permission_mode ?? activeSummary?.permission_mode ?? 'standard'
    : draftPermissionMode;
  const isAwaitingApproval = activeStatus === 'waiting_approval' && Boolean(pendingApprovalId);
  const isWaitingApprovalStatus = activeStatus === 'waiting_approval' || isAwaitingApproval;
  isAwaitingApprovalRef.current = isAwaitingApproval;
  const visibleSlashItems = useMemo(
    () =>
      isAwaitingApproval
        ? slashMatchState.items.filter((c) => APPROVAL_ALLOWED_SLASH_COMMANDS.has(c.name))
        : slashMatchState.items,
    [isAwaitingApproval, slashMatchState.items]
  );
  const visibleSlashOpen = slashMatchState.open && visibleSlashItems.length > 0;
  useOverlayEscape(visibleSlashOpen, () => setSlashDismissed(true));
  useLayoutEffect(() => {
    if (!visibleSlashOpen) return;
    const updateSlashPos = () => {
      const el = composerAnchorRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const vw = window.visualViewport?.width ?? window.innerWidth;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const width = Math.min(640, Math.max(280, rect.width));
      const left = Math.max(8, Math.min(rect.left, vw - width - 8));
      const bottom = Math.max(8, vh - rect.top + 8);
      const maxHeight = Math.max(140, Math.min(320, Math.floor(rect.top - 52)));
      setSlashPos({ left, bottom, width, maxHeight });
    };
    updateSlashPos();
    const vv = window.visualViewport;
    window.addEventListener('resize', updateSlashPos);
    vv?.addEventListener('resize', updateSlashPos);
    vv?.addEventListener('scroll', updateSlashPos);
    return () => {
      window.removeEventListener('resize', updateSlashPos);
      vv?.removeEventListener('resize', updateSlashPos);
      vv?.removeEventListener('scroll', updateSlashPos);
    };
  }, [visibleSlashOpen, visibleSlashItems.length]);
  useEffect(() => {
    setSlashActiveIdx(0);
  }, [slashMatchState.query, visibleSlashOpen, visibleSlashItems.length]);
  const activeToolTail = activeSessionId ? toolTailBySession[activeSessionId] || null : null;

  const handleComposerSubmit = async (modeOverride?: 'queue' | 'steer') => {
    if (isAwaitingApproval && pendingApprovalId) {
      const key = activeSessionIdRef.current || NEW_SESSION_DRAFT_KEY;
      const raw = composerBySessionRef.current[key] || '';
      const trimmed = raw.trim();
      const stagedCount = activeSessionId ? (pendingUploadsBySession[activeSessionId] || []).length : 0;
      if (!trimmed) {
        if (stagedCount > 0) {
          push(
            t(
              '当前等待审批，不能仅发送附件；请输入文字拒绝意见或先处理审批卡',
              'Cannot send attachments alone while awaiting approval; type a text redirect note or resolve the approval card first'
            ),
            'info'
          );
        }
        return;
      }
      if (/^\/(?:stop|btw|new|export)\b/i.test(trimmed)) {
        await handleSendComposer(undefined, modeOverride);
        return;
      }
      setComposerText('', key);
      const ok = await handleApprovalDecision(pendingApprovalId, 'reject', trimmed);
      if (!ok) {
        setComposerText((cur) => cur || raw, key);
      } else if (stagedCount > 0) {
        push(
          t(
            '已暂存的附件保留在输入框中，审批结束后可继续发送',
            'Staged attachments were kept in the composer for your next message'
          ),
          'info'
        );
      }
      return;
    }
    await handleSendComposer(undefined, modeOverride);
  };
  const pendingUploads = activeSessionId ? pendingUploadsBySession[activeSessionId] || [] : [];
  const savedDrafts = failedDraftsBySession[draftSessionKey] || [];
  const canSwapDraft = Boolean(composerText || pendingUploads.length);
  const restoreSavedDraft = () => {
    const [draft, ...remaining] = savedDrafts;
    if (!draft || sending || uploadingHere) return;
    if (canSwapDraft) remaining.push({ text: composerText, uploads: pendingUploads });
    setFailedDraftsBySession((prev) => {
      const next = { ...prev };
      if (remaining.length) next[draftSessionKey] = remaining;
      else delete next[draftSessionKey];
      return next;
    });
    setComposerText(draft.text, draftSessionKey);
    setPendingUploadsBySession((prev) => ({ ...prev, [draftSessionKey]: draft.uploads }));
    composerRef.current?.focus();
  };
  const btwPendingImages = btwPendingImagesBySession[btwDraftKey] || [];

  const handleToggleNotify = async () => {
    const next = !notifyEnabled;
    if (next) {
      const perm = await requestDesktopNotifyPermission();
      setNotifyEnabled(true);
      saveAgentNotifyPref(true);
      playSoftChime('done');
      push(
        perm === 'granted'
          ? t(
              '已开启完成提醒（后台跑通 / 遇审批 / 报错将弹出桌面通知与提示音）',
              'Notifications enabled (desktop alerts & chime on done / approval / error)'
            )
          : t(
              '已开启声音提示（浏览器未授予桌面通知权限，仅播放轻提示音）',
              'Sound alerts enabled (desktop notification permission not granted)'
            ),
        'success'
      );
    } else {
      setNotifyEnabled(false);
      saveAgentNotifyPref(false);
      push(t('已关闭任务完成提醒', 'Task completion alerts disabled'), 'info');
    }
  };

  const handleHandoffImported = (res: ImportHandoffResponse) => {
    const newSid = res?.session?.id;
    if (!newSid) return;
    const summary: AgentSessionSummary = {
      id: newSid,
      title: res.session.title || res.parsed?.suggested_title || t('接力会话', 'Handoff Session'),
      target_url: res.session.target_url || res.parsed?.target_url || '',
      status: res.started ? 'running' : 'idle',
      steps_count: 0,
      updated_at: new Date().toISOString(),
    };
    setSessions((prev) => {
      const next = [summary, ...prev.filter((s) => s.id !== newSid)];
      setViewCache('agent:sessions', next);
      return next;
    });
    if (res.started) {
      if (stoppedGuardRef.current?.sessionId === newSid) {
        stoppedGuardRef.current = null;
      }
      stoppedIdsGuardRef.current.delete(newSid);
      activeStatusRef.current = 'running';
      isBusyRef.current = true;
    }
    lastSessionCreateTsRef.current = Date.now();
    suppressAutoSelectRef.current = false;
    activeSessionIdRef.current = newSid;
    setShowSessionList(false);
    setActiveSessionId(newSid);
    if (!res.started && res.initial_prompt) {
      setComposerText(res.initial_prompt, newSid);
      window.setTimeout(() => composerRef.current?.focus(), 60);
    }
    void loadSessionDetail(newSid, false);
    void loadSessions(true);
  };

  const classifySession = useCallback(
    (s: AgentSessionSummary) => {
      const matchedDetail = s.id === activeSessionId && sessionDetail?.id === s.id ? sessionDetail : null;
      return sessionOutcome(matchedDetail ? latestSession(s, matchedDetail) : s, t);
    },
    [activeSessionId, sessionDetail, t]
  );

  const sessionFilterCounts = useMemo(() => {
    let all = 0;
    let passed = 0;
    let active = 0;
    let pending = 0;
    let archived = 0;
    for (const s of sessions) {
      if (s.archived) {
        archived += 1;
        continue;
      }
      all += 1;
      const { isPassed, isActive, isPending } = classifySession(s);
      if (isPassed) passed += 1;
      if (isActive) active += 1;
      if (isPending) pending += 1;
    }
    return { all, passed, active, pending, archived };
  }, [sessions, classifySession]);

  const runningCount = useMemo(() => {
    let count = 0;
    for (const s of sessions) {
      if (classifySession(s).isActive) count += 1;
    }
    return count;
  }, [sessions, classifySession]);

  const waitingApprovalSessions = useMemo(
    () => sessions.filter((s) => classifySession(s).state === 'waiting_approval'),
    [sessions, classifySession]
  );

  const filteredSessions = useMemo(() => {
    const q = sessionSearch.trim().toLowerCase();
    const list = sessions.filter((s) => {
      const isArch = Boolean(s.archived);
      if (sessionFilter === 'archived') {
        if (!isArch) return false;
      } else if (!q && isArch) {
        return false;
      }
      const { title, isPassed, isActive, isPending } = classifySession(s);
      if (sessionFilter === 'passed' && !isPassed) return false;
      if (sessionFilter === 'active' && !isActive) return false;
      if (sessionFilter === 'pending' && !isPending) return false;
      if (!q) return true;
      return (
        title.toLowerCase().includes(q) ||
        (s.target_url || '').toLowerCase().includes(q) ||
        (s.id || '').toLowerCase().includes(q)
      );
    });
    const orderIdx = new Map<string, number>();
    list.forEach((s, idx) => orderIdx.set(s.id, idx));
    const sorted = [...list];
    sorted.sort((a, b) => {
      const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
      if (pinDiff !== 0) return pinDiff;
      if (sessionSort === 'active_first') {
        const aAct = classifySession(a).isActive ? 1 : 0;
        const bAct = classifySession(b).isActive ? 1 : 0;
        if (bAct !== aAct) return bAct - aAct;
      } else if (sessionSort === 'steps') {
        const aSteps = Number(a.steps_count ?? a.step_count ?? a.steps ?? 0);
        const bSteps = Number(b.steps_count ?? b.step_count ?? b.steps ?? 0);
        if (bSteps !== aSteps) return bSteps - aSteps;
      } else if (sessionSort === 'tokens') {
        const aTok = Number(a.input_tokens ?? 0) + Number(a.output_tokens ?? 0);
        const bTok = Number(b.input_tokens ?? 0) + Number(b.output_tokens ?? 0);
        if (bTok !== aTok) return bTok - aTok;
      } else if (sessionSort === 'created_at') {
        const cmp = String(b.created_at || '').localeCompare(String(a.created_at || ''));
        if (cmp !== 0) return cmp;
      }
      return (orderIdx.get(a.id) ?? 0) - (orderIdx.get(b.id) ?? 0);
    });
    return sorted;
  }, [sessions, sessionSearch, sessionFilter, sessionSort, classifySession]);

  const turnOutlineItems = useMemo(() => {
    const items: Array<{
      id: string;
      turnNo: number;
      preview: string;
      ts?: string;
      toolCount: number;
    }> = [];
    let current: (typeof items)[number] | null = null;
    for (const m of visibleMessages) {
      if (m.role === 'user') {
        const raw = String(m.content || '').replace(/\s+/g, ' ').trim();
        const mid = String(m.id || '').trim();
        if (!mid) continue;
        const imgCount = Array.isArray(m.images) ? m.images.length : 0;
        const imgFallback =
          imgCount > 0 ? (isEn ? `[${imgCount} image${imgCount > 1 ? 's' : ''}]` : `[${imgCount} 张图片]`) : '';
        current = {
          id: mid,
          turnNo: items.length + 1,
          preview:
            (raw ? raw.slice(0, 64) + (raw.length > 64 ? '…' : '') : imgFallback) || t('空消息', 'Empty message'),
          ts: m.ts || m.created_at,
          toolCount: 0,
        };
        items.push(current);
      } else if (current && m.role === 'tool') {
        current.toolCount += 1;
      }
    }
    return items;
  }, [visibleMessages, t, isEn]);

  const jumpToOutlineMessage = useCallback(
    (messageId: string) => {
      if (!messageId) return;
      setOutlineOpen(false);
      stickBottomRef.current = false;
      if (chatViewFilter !== 'all') {
        setChatViewFilter('all');
        setVisibleBlockLimit((prev) => Math.max(prev, visibleMessages.length + 100));
      } else {
        const targetIdx = renderBlocks.findIndex(
          (b) => b.kind === 'message' && b.msg.id === messageId
        );
        if (targetIdx >= 0) {
          const neededVisible = renderBlocks.length - targetIdx + 6;
          if (neededVisible > visibleBlockLimit) {
            setVisibleBlockLimit(neededVisible);
          }
        }
      }
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const container = scrollContainerRef.current;
          if (!container) return;
          const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(messageId) : messageId;
          const node = container.querySelector(`[data-msg-id="${escaped}"]`) as HTMLElement | null;
          node?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
      });
    },
    [chatViewFilter, renderBlocks, visibleBlockLimit, visibleMessages.length]
  );

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      const el = scrollContainerRef.current;
      if (!el) return;
      const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
      const scrolledUp = dist > 120;
      stickBottomRef.current = !scrolledUp;
      setUserScrolledUp(scrolledUp);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [chatViewFilter]);

  const jumpUserTurn = useCallback(
    (direction: 'prev' | 'next') => {
      const container = scrollContainerRef.current;
      const totalTurns = userTurnBlockIndices.length;
      if (!container || totalTurns < 2) return;

      const containerRect = container.getBoundingClientRect();
      const renderedNodes = Array.from(
        container.querySelectorAll<HTMLElement>('[data-user-turn-index]')
      )
        .map((el) => ({
          el,
          turnIdx: Number(el.dataset.userTurnIndex),
          relTop: el.getBoundingClientRect().top - containerRect.top,
        }))
        .filter((item) => Number.isFinite(item.turnIdx))
        .sort((a, b) => a.turnIdx - b.turnIdx);

      let targetTurnIdx: number | null = null;
      if (direction === 'prev') {
        const above = renderedNodes.filter((n) => n.relTop < -12);
        if (above.length > 0) {
          targetTurnIdx = above[above.length - 1].turnIdx;
        } else if (renderedNodes.length === 0) {
          targetTurnIdx = totalTurns - 1;
        } else if (renderedNodes[0].turnIdx > 0) {
          targetTurnIdx = renderedNodes[0].turnIdx - 1;
        } else {
          targetTurnIdx = 0;
        }
      } else {
        const below = renderedNodes.filter((n) => n.relTop > 28);
        if (below.length > 0) {
          targetTurnIdx = below[0].turnIdx;
        } else {
          targetTurnIdx = totalTurns - 1;
        }
      }

      if (targetTurnIdx === null || targetTurnIdx < 0 || targetTurnIdx >= totalTurns) return;
      stickBottomRef.current = false;
      instantScrollPendingRef.current = false;

      const targetBlockIdx = userTurnBlockIndices[targetTurnIdx];
      const neededVisible = renderBlocks.length - targetBlockIdx + 6;
      if (neededVisible > visibleBlockLimit) {
        setVisibleBlockLimit(neededVisible);
      }

      const scrollToTurnNode = () => {
        const el = scrollContainerRef.current;
        if (!el) return;
        const node = el.querySelector<HTMLElement>(`[data-user-turn-index="${targetTurnIdx}"]`);
        if (!node) return;
        const cRect = el.getBoundingClientRect();
        const nRect = node.getBoundingClientRect();
        const nextTop = Math.max(0, el.scrollTop + (nRect.top - cRect.top) - 16);
        el.scrollTo({ top: nextTop, behavior: 'smooth' });
      };

      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(scrollToTurnNode);
      });
    },
    [renderBlocks.length, userTurnBlockIndices, visibleBlockLimit]
  );

  const resumeBanner = useMemo(
    () => detectInterruptedResumeBanner(activeDetail),
    [activeDetail]
  );
  const resumeBannerKey =
    resumeBanner && activeDetail
      ? `${activeDetail.id}:${resumeBanner.kind}:${activeDetail.messages?.length ?? 0}:${activeDetail.stop_code || ''}`
      : '';
  const showResumeBanner = Boolean(
    resumeBanner && resumeBannerKey && !dismissedResumeKeys[resumeBannerKey] && !isWaitingApprovalStatus
  );

  const localPathHint = useMemo(() => {
    const whole = detectLocalFilePathPaste(composerText);
    if (whole) return whole;
    if (pastedLocalPath && composerText.includes(pastedLocalPath.path)) {
      return pastedLocalPath;
    }
    return null;
  }, [composerText, pastedLocalPath]);
  const showLocalPathHint = Boolean(
    localPathHint && dismissedPathHint !== localPathHint.path && !isWaitingApprovalStatus
  );

  const handleQuickCommand = (preset: QuickCommandPreset) => {
    if (isWaitingApprovalStatus || activeStatusRef.current === 'waiting_approval' || isAwaitingApprovalRef.current) {
      return;
    }
    if (preset.action === 'compact') {
      void handleCompactSession();
      return;
    }
    if (sendingRef.current || sending || uploadingHere) return;
    const shouldInsertOnly =
      Boolean(composerText.trim()) || isBusy || isBusyRef.current || pendingUploads.length > 0;
    if (!shouldInsertOnly) {
      void handleSendComposer(preset.text);
    } else {
      setComposerText((cur) => (cur.trim() ? `${cur.trimEnd()}\n${preset.text}` : preset.text));
      window.setTimeout(() => composerRef.current?.focus(), 10);
    }
  };

  const handleResumeAction = async (act: InterruptedResumeAction) => {
    if (
      sendingRef.current ||
      sending ||
      uploadingHere ||
      compacting ||
      isWaitingApprovalStatus ||
      activeStatusRef.current === 'waiting_approval' ||
      isAwaitingApprovalRef.current
    ) {
      return;
    }
    sendingRef.current = true;
    try {
      const sid = activeSessionIdRef.current;
      if (resumeBannerKey) {
        setDismissedResumeKeys((prev) => ({ ...prev, [resumeBannerKey]: true }));
      }
      if (act.compact) {
        const ok = await handleCompactSession();
        if (
          ok &&
          act.prompt &&
          activeSessionIdRef.current === sid &&
          activeStatusRef.current !== 'waiting_approval' &&
          !isAwaitingApprovalRef.current
        ) {
          await handleSendComposer(act.prompt, undefined, { alreadyLocked: true, preserveDraft: true });
        }
        return;
      }
      if (act.prompt) {
        await handleSendComposer(act.prompt, undefined, { alreadyLocked: true, preserveDraft: true });
      }
    } finally {
      sendingRef.current = false;
    }
  };

  const handleConvertLocalPathToAttachment = () => {
    if (!localPathHint || uploadingAttachment || sending) return;
    pendingPathConvertRef.current = {
      key: draftSessionKey,
      path: localPathHint.path,
      basename: localPathHint.basename,
    };
    fileInputRef.current?.click();
  };

  const handleApplyLocalPathHint = () => {
    if (!localPathHint) return;
    const stripped = stripLocalPathFromText(composerText, localPathHint.path);
    const formatted = stripped
      ? isEn
        ? `${stripped}\nPlease read and analyze the local file: \`${localPathHint.path}\``
        : `${stripped}\n请读取并分析本机文件：\`${localPathHint.path}\``
      : isEn
        ? `Please read and analyze the local file: \`${localPathHint.path}\``
        : `请读取并分析本机文件：\`${localPathHint.path}\``;
    setComposerText(formatted);
    setPastedLocalPath(null);
    setDismissedPathHint(localPathHint.path);
    window.setTimeout(() => composerRef.current?.focus(), 10);
  };

  const runningToolInfo = useMemo(() => {
    const msgs = activeDetail?.messages || [];
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      const m = msgs[i];
      if (m.role === 'tool' && m.status === 'running') {
        const nm = String(m.tool_name || m.name || m.tool || '').trim();
        if (nm) {
          const el =
            activeDetail?.active_tool === nm && typeof activeDetail?.active_tool_elapsed_s === 'number'
              ? activeDetail.active_tool_elapsed_s
              : 0;
          return { name: nm, elapsed_s: el };
        }
      }
    }
    const liveName = String(activeDetail?.active_tool || '').trim();
    if (liveName) {
      const el = typeof activeDetail?.active_tool_elapsed_s === 'number' ? activeDetail.active_tool_elapsed_s : 0;
      return { name: liveName, elapsed_s: el };
    }
    return { name: '', elapsed_s: 0 };
  }, [activeDetail?.messages, activeDetail?.active_tool, activeDetail?.active_tool_elapsed_s]);
  const runningToolName = runningToolInfo.name;

  // 顶栏产物快捷胶囊（从当前会话工具执行记录推导关联站点与新增账号数，零额外请求）
  const sessionArtifacts = useMemo(() => {
    const msgs = activeDetail?.messages || [];
    let siteName = '';
    let addedCount = Math.max(0, Number(activeDetail?.goal_state?.achieved_credentials || 0) || 0);
    const safeCount = (v: unknown): number => {
      if (Array.isArray(v)) return v.length;
      if (typeof v === 'number' && Number.isFinite(v)) return Math.max(0, Math.trunc(v));
      if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim());
      return 0;
    };
    for (const m of msgs) {
      if (m.role !== 'tool') continue;
      const tn = String(m.tool_name || m.tool || m.name || '');
      const rawArgs = m.tool_args ?? m.args ?? m.arguments;
      let argsObj: Record<string, unknown> | null = null;
      if (rawArgs && typeof rawArgs === 'object') {
        argsObj = rawArgs as Record<string, unknown>;
      } else if (typeof rawArgs === 'string' && rawArgs.trim().startsWith('{')) {
        try {
          argsObj = JSON.parse(rawArgs) as Record<string, unknown>;
        } catch {
          argsObj = null;
        }
      }
      if (
        argsObj &&
        [
          'write_adapter',
          'patch_adapter',
          'run_adapter',
          'run_adapter_once',
          'scaffold_site',
          'scaffold_project',
          'run_project',
          'inspect_project',
          'write_project_file',
          'patch_project_file',
          'read_adapter',
          'verify_artifacts',
          'verify_accounts',
        ].includes(tn)
      ) {
        const cand = String(argsObj.adapter || argsObj.site || argsObj.site_name || argsObj.project || argsObj.name || '').trim();
        if (cand && cand !== '_template') siteName = cand;
      }
      if (['run_adapter', 'run_adapter_once', 'run_project'].includes(tn)) {
        const rawOut = m.tool_result ?? m.output ?? m.result;
        let parsed: Record<string, unknown> | null = null;
        if (rawOut && typeof rawOut === 'object' && !Array.isArray(rawOut)) {
          parsed = rawOut as Record<string, unknown>;
        } else if (typeof rawOut === 'string' && rawOut.trim().startsWith('{')) {
          try {
            const p = JSON.parse(rawOut);
            if (p && typeof p === 'object' && !Array.isArray(p)) parsed = p as Record<string, unknown>;
          } catch {
            parsed = null;
          }
        }
        if (parsed) {
          const n = Math.max(
            safeCount(parsed.new_valid_credentials_added),
            safeCount(parsed.new_accounts_added),
            safeCount(parsed.accounts_delta),
            safeCount(parsed.new_accounts),
            safeCount(parsed.added),
            safeCount(parsed.created),
            safeCount(parsed.success_count)
          );
          if (n > addedCount) addedCount = n;
        }
      }
    }
    return { siteName, addedCount };
  }, [activeDetail?.messages, activeDetail?.goal_state?.achieved_credentials]);

  // 会话完成 / 需审批 / 报错桌面提醒与轻提示音
  useEffect(() => {
    const sid = activeDetail?.id || '';
    const st = activeStatus;
    if (!sid || !st) return;
    const prev = prevNotifyStatusRef.current;
    prevNotifyStatusRef.current = { sid, status: st };
    if (!notifyEnabledRef.current) return;
    if (prev.sid !== sid || prev.status !== 'running') return;
    const title = statusInfo.title || tr('AI 会话', 'AI Session');
    const tag = `registerhub-agent-${sid}-${st}`;
    if (st === 'done') {
      notifyAgentEvent(
        `RegisterHub · ${statusInfo.label}`,
        statusInfo.attention
          ? tr(`${title} 需要关注，点击查看详情。`, `${title} needs attention. Click for details.`)
          : tr(`${title} 本轮已结束，点击查看结果。`, `${title} has ended. Click to view results.`),
        statusInfo.attention ? 'attention' : 'done',
        tag
      );
    } else if (st === 'waiting_approval') {
      if (shouldNotifyApprovalNow(sid)) {
        notifyAgentEvent(
          tr('RegisterHub 等待人工审批', 'RegisterHub Approval Needed'),
          tr(`${title} 触发安全护栏，需要你批准或拒绝。`, `${title} triggered a safety guardrail and awaits your approval.`),
          'attention',
          tag
        );
      }
    } else if (st === 'error' || st === 'failed') {
      notifyAgentEvent(
        tr('RegisterHub 任务异常暂停', 'RegisterHub Task Paused on Error'),
        tr(`${title} 遇到异常，请查看详情。`, `${title} encountered an error. Click to inspect.`),
        'attention',
        tag
      );
    }
  }, [activeDetail?.id, activeStatus, statusInfo.title, statusInfo.label, statusInfo.attention]);

  const isWelcomeEmpty =
    !activeDetail ||
    (visibleMessages.length === 0 &&
      !hasLiveStream &&
      activeStatus !== 'running' &&
      !orphanPendingApproval &&
      !sessionError);

  // 工具实时日志尾窗挂载/增长时，绘制前同步贴底，消除 1 帧滞后与 distBot 尖峰
  useLayoutEffect(() => {
    if (!stickBottomRef.current) return;
    pinBottomInstant();
  }, [activeToolTail?.tool_name, activeToolTail?.lines.length, pinBottomInstant]);

  // 仅当输入框真实换行引起滚动容器 clientHeight 变化时才绘制前贴底；同行打字零 scrollTop 读写、零 RAF 锁
  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const nextH = el.clientHeight;
    const prevH = lastComposerClientHRef.current;
    lastComposerClientHRef.current = nextH;
    if (prevH !== null && prevH !== nextH && stickBottomRef.current) {
      pinBottomInstant();
    }
  }, [composerText, pinBottomInstant]);

  // 同步监听滚动视口与内部消息流内容高度变化（含输入框折行、ToolLiveTailBox、展开 ThinkingBlock、折叠卡片动画）；
  // 仅在变动前确实处于贴底区（<=48px）且 stickBottomRef 为真时才跟底，绝不把上翻历史的用户强行拉回底部
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let lastClientH = el.clientHeight;
    let lastScrollH = el.scrollHeight;
    lastComposerClientHRef.current = lastClientH;
    const ro = new ResizeObserver(() => {
      const nextClientH = el.clientHeight;
      const nextScrollH = el.scrollHeight;
      if (nextClientH === lastClientH && nextScrollH === lastScrollH) return;
      const prevDistFromBottom = Math.max(0, lastScrollH - el.scrollTop - lastClientH);
      lastClientH = nextClientH;
      lastScrollH = nextScrollH;
      lastComposerClientHRef.current = nextClientH;
      if (!stickBottomRef.current || prevDistFromBottom > 48) return;
      if (nextScrollH - el.scrollTop - nextClientH <= 1) return;
      markProgrammaticScroll(el, el.scrollHeight);
    });
    ro.observe(el);
    const contentEl = scrollContentRef.current;
    if (contentEl) ro.observe(contentEl);
    return () => ro.disconnect();
  }, [activeSessionId, activeDetail?.id, isWelcomeEmpty, markProgrammaticScroll]);

  // 稳定化底部选择器与工具日志折叠回调，避免每次打字重建内联箭头函数击穿 React.memo
  const pickerActionRefs = useRef({
    boundProfile,
    effectiveSessionModel,
    handleQuickSwitchPinnedModel,
    handleResetSessionModel,
    handleRefreshProfileModels,
    handleChangeSessionReasoningEffort,
    handleProbeSessionReasoning,
    handleCompactSession,
  });
  pickerActionRefs.current = {
    boundProfile,
    effectiveSessionModel,
    handleQuickSwitchPinnedModel,
    handleResetSessionModel,
    handleRefreshProfileModels,
    handleChangeSessionReasoningEffort,
    handleProbeSessionReasoning,
    handleCompactSession,
  };
  const handleSelectModelStable = useCallback((m: string) => {
    const cur = pickerActionRefs.current;
    if (cur.boundProfile) void cur.handleQuickSwitchPinnedModel(cur.boundProfile, m);
  }, []);
  const handleResetSessionModelStable = useCallback(() => {
    void pickerActionRefs.current.handleResetSessionModel();
  }, []);
  const handleRefreshProfileModelsStable = useCallback(() => {
    const cur = pickerActionRefs.current;
    return cur.boundProfile ? cur.handleRefreshProfileModels(cur.boundProfile) : Promise.resolve();
  }, []);
  const handleChangeReasoningStable = useCallback((next: SessionReasoningEffort) => {
    void pickerActionRefs.current.handleChangeSessionReasoningEffort(next);
  }, []);
  const handleProbeReasoningStable = useCallback((force: boolean) => {
    const cur = pickerActionRefs.current;
    if (cur.boundProfile) void cur.handleProbeSessionReasoning(cur.boundProfile, cur.effectiveSessionModel, force);
  }, []);
  const handleCompactSessionStable = useCallback(() => {
    void pickerActionRefs.current.handleCompactSession();
  }, []);
  const handleToggleToolTailCollapseStable = useCallback(() => {
    const sid = activeSessionIdRef.current;
    if (!sid) return;
    setToolTailCollapsedBySession((prev) => ({
      ...prev,
      [sid]: !prev[sid],
    }));
  }, []);

  const boundKeyStats = useMemo(() => {
    if (!boundProfile) return { total: 0, healthy: 0, resting: 0 };
    const total =
      boundProfile.key_count ??
      boundProfile.key_pool?.length ??
      (boundProfile.has_key || boundProfile.has_api_key || boundProfile.api_key_hint ? 1 : 0);
    const resting = boundProfile.key_pool ? boundProfile.key_pool.filter((k) => k.state === 'resting').length : 0;
    const healthy = boundProfile.healthy_key_count ?? Math.max(0, total - resting);
    return { total, healthy, resting };
  }, [boundProfile]);

  return (
    <div className="flex h-full min-h-0 flex-1 gap-2.5 overflow-hidden">
      {/* 左侧边栏 (248px): 新建对话 + 搜索 + 全高历史会话列表 */}
      <Card className={cn(
        'h-full min-h-0 w-full max-w-full shrink-0 flex-col overflow-hidden lg:flex lg:w-[248px]',
        showSessionList ? 'flex' : 'hidden'
      )}>
        <div className="shrink-0 space-y-1.5 border-b border-zinc-200/80 p-2 dark:border-zinc-800/80">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] lg:hidden cursor-pointer"
              aria-label={t('返回对话', 'Back to chat')}
              onClick={() => setShowSessionList(false)}
            >
              <X className="h-4 w-4" />
            </button>
            <Button
              variant="primary"
              size="sm"
              className="h-8 flex-1 justify-center"
              onClick={() => void handleNewSessionClick()}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t('新建对话', 'New chat')}</span>
            </Button>
            <InstantTooltip
              side="bottom"
              label={t(
                '导入他人分享的接力单 (.handoff.md) 继续跑',
                'Import a shared handoff (.handoff.md) to resume'
              )}
            >
              <Button
                variant="secondary"
                size="sm"
                className="h-8 w-8 shrink-0 px-0!"
                aria-label={t('导入任务接力单', 'Import task handoff')}
                onClick={() => setImportModalState({ open: true, text: '', filename: '' })}
              >
                <FileUp className="h-3.5 w-3.5" />
              </Button>
            </InstantTooltip>
          </div>
          <div className="flex items-center gap-1">
            <SearchInput
              size="sm"
              value={sessionSearch}
              onChange={setSessionSearch}
              placeholder={t('搜索标题、网址或 ID…', 'Search title, URL, or ID...')}
              className="min-w-0 flex-1"
            />
            <InstantTooltip
              side="bottom"
              label={
                sessionSort === 'updated_at'
                  ? t('排序：最近活跃（点击切换）', 'Sort: Recent (click to cycle)')
                  : sessionSort === 'active_first'
                    ? t('排序：运行中优先（点击切换）', 'Sort: Active first (click to cycle)')
                    : sessionSort === 'steps'
                      ? t('排序：步数最多（点击切换）', 'Sort: Most steps (click to cycle)')
                      : sessionSort === 'tokens'
                        ? t('排序：Token 最多（点击切换）', 'Sort: Most tokens (click to cycle)')
                        : t('排序：最新创建（点击切换）', 'Sort: Newest created (click to cycle)')
              }
            >
              <Button
                variant={sessionSort === 'updated_at' ? 'ghost' : 'secondary'}
                size="sm"
                className="h-8 w-8 shrink-0 px-0!"
                aria-label={t('切换会话排序方式', 'Cycle session sort')}
                onClick={() =>
                  setSessionSort((cur) =>
                    cur === 'updated_at'
                      ? 'active_first'
                      : cur === 'active_first'
                        ? 'steps'
                        : cur === 'steps'
                          ? 'tokens'
                          : cur === 'tokens'
                            ? 'created_at'
                            : 'updated_at'
                  )
                }
              >
                <ArrowUpDown className="h-3.5 w-3.5" />
              </Button>
            </InstantTooltip>
          </div>
          {sessions.length > 0 && (
            <div
              className={cn(
                'grid gap-1 pt-0.5',
                sessionFilterCounts.archived > 0 || sessionFilter === 'archived'
                  ? 'grid-cols-5'
                  : 'grid-cols-4'
              )}
            >
              {([
                { id: 'all' as const, label: t('全部', 'All'), count: sessionFilterCounts.all },
                { id: 'passed' as const, label: t('跑通', 'Done'), count: sessionFilterCounts.passed },
                { id: 'active' as const, label: t('运行', 'Live'), count: sessionFilterCounts.active },
                { id: 'pending' as const, label: t('续跑', 'Todo'), count: sessionFilterCounts.pending },
                ...(sessionFilterCounts.archived > 0 || sessionFilter === 'archived'
                  ? [{ id: 'archived' as const, label: t('归档', 'Arch'), count: sessionFilterCounts.archived }]
                  : []),
              ]).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSessionFilter(tab.id)}
                  className={cn(
                    'flex h-6 items-center justify-center gap-0.5 rounded-md px-1 text-[10.5px] font-medium transition-colors cursor-pointer',
                    sessionFilter === tab.id
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]'
                  )}
                >
                  <span>{tab.label}</span>
                  {tab.count > 0 && tab.id !== 'all' && (
                    <span className="font-mono text-[9.5px] opacity-80">{tab.count}</span>
                  )}
                </button>
              ))}
            </div>
          )}
          {(waitingApprovalSessions.length > 0 || (isMother && runningCount >= 2)) && (
            <div className="space-y-1">
              {waitingApprovalSessions.length > 0 && (
                <div className="flex items-center justify-between gap-1.5 rounded-lg border border-amber-300/80 bg-amber-50/85 px-2 py-1 dark:border-amber-800/70 dark:bg-amber-950/35">
                  <button
                    type="button"
                    onClick={handleJumpNextPendingApproval}
                    title={t('点击依次跳转到等待审批的会话', 'Click to cycle through sessions awaiting approval')}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11px] font-semibold text-amber-800 transition-opacity hover:opacity-80 dark:text-amber-200 cursor-pointer"
                  >
                    <span className="relative flex h-2 w-2 shrink-0">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500" />
                    </span>
                    <span className="truncate tabular-nums">
                      {isEn
                        ? `${waitingApprovalSessions.length} pending`
                        : `${waitingApprovalSessions.length} 个待审批`}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={approvingAll}
                    onClick={() => void handleApproveAllPending()}
                    title={t('批量批准全部待审批工具调用', 'Approve all pending tool approvals')}
                    aria-label={t('全部批准待审批操作', 'Approve all pending approvals')}
                    className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-amber-500/45 bg-amber-500/18 px-2 text-[11px] font-medium text-amber-800 transition-colors hover:bg-amber-500/28 focus:outline-none disabled:pointer-events-none disabled:opacity-50 dark:text-amber-200 cursor-pointer whitespace-nowrap"
                  >
                    {approvingAll && <Loader2 className="h-3 w-3 animate-spin" />}
                    <span>{approvingAll ? t('批准中…', 'Approving...') : t('全部批准', 'Approve all')}</span>
                  </button>
                </div>
              )}
              {isMother && runningCount >= 2 && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-2 py-1">
                  <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-sky-500" />
                    <span className="truncate tabular-nums">
                      {isEn ? `${runningCount} running` : `${runningCount} 个运行中`}
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={stoppingAll || stoppingIds.size > 0}
                    onClick={() => void handleStopAllSessions()}
                    title={t('停止全部运行中会话', 'Stop all running sessions')}
                    aria-label={t('停止全部运行中会话', 'Stop all running sessions')}
                    className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-rose-500/35 bg-rose-500/10 px-2 text-[11px] font-medium text-rose-600 transition-colors hover:bg-rose-500/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 disabled:pointer-events-none disabled:opacity-50 dark:text-rose-400 cursor-pointer whitespace-nowrap"
                  >
                    {stoppingAll && <Loader2 className="h-3 w-3 animate-spin" />}
                    <span>{stoppingAll ? t('停止中…', 'Stopping...') : t('全部停止', 'Stop all')}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

          {/* 历史会话滚动区 */}
          <div className="stream-scroller min-h-0 flex-1 overflow-y-auto p-1.5 pb-safe">
            {(() => {
              const showNewDraftItem =
                !sessionsLoading &&
                sessionFilter !== 'archived' &&
                ((activeSessionId === '' && (sessions.length > 0 || hasNewSessionDraft)) ||
                  (hasNewSessionDraft && !sessionSearch.trim()));
              const newDraftNode = showNewDraftItem ? (
                <div
                  key="__new_draft_row__"
                  data-new-draft-row="true"
                  role="button"
                  tabIndex={0}
                  onClick={() => enterNewSessionDraft({ focusComposer: true })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      enterNewSessionDraft({ focusComposer: true });
                    }
                  }}
                  className={cn(
                    'group relative mb-1 flex items-start gap-2 rounded-lg border border-dashed px-2.5 py-2 text-left transition-colors cursor-pointer select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-border)]/50',
                    activeSessionId === ''
                      ? 'border-[var(--accent-border)]/65 bg-[var(--bg-muted)] text-[var(--text-primary)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-mantle)]/65 text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]/55 hover:text-[var(--text-primary)]'
                  )}
                >
                  <span
                    className={cn(
                      'mt-1.5 h-2 w-2 shrink-0 rounded-full',
                      hasNewSessionDraft
                        ? 'bg-amber-500'
                        : 'border border-[var(--accent-border)] bg-transparent'
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 truncate pr-6 text-xs font-medium leading-4">
                      <span className="truncate">{newDraftPreviewTitle}</span>
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-[10.5px] text-[var(--text-muted)]">
                      {hasNewSessionDraft ? (
                        <span className="rounded bg-amber-500/12 px-1.5 py-0.5 text-[9.5px] leading-none font-medium text-amber-700 dark:text-amber-300">
                          {t('草稿未发送', 'Unsent draft')}
                        </span>
                      ) : (
                        <span className="truncate text-[10px]">
                          {t('未输入内容 · 切换会话自动清除', 'Empty · auto-clears on switch')}
                        </span>
                      )}
                    </div>
                  </div>
                  {(hasNewSessionDraft || sessions.length > 0) && (
                    <button
                      type="button"
                      onClick={(e) => discardNewSessionDraft(e)}
                      disabled={creatingFromWelcome}
                      onKeyDown={(e) => e.stopPropagation()}
                      title={hasNewSessionDraft ? t('清空未发送草稿', 'Discard unsent draft') : t('取消新建对话', 'Close empty new chat')}
                      aria-label={hasNewSessionDraft ? t('清空未发送草稿', 'Discard unsent draft') : t('取消新建对话', 'Close empty new chat')}
                      className="absolute top-1.5 right-1.5 rounded p-1 text-zinc-400 opacity-0 transition-opacity hover:bg-zinc-200/80 hover:text-rose-600 group-hover:opacity-100 focus-visible:opacity-100 focus:outline-none dark:hover:bg-zinc-700 dark:hover:text-rose-400 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              ) : null;

              if (sessionsLoading) {
                return (
                  <div className="space-y-2 p-1">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <div key={i} className="h-12 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800/70" />
                    ))}
                  </div>
                );
              }
              if (sessions.length === 0) {
                return (
                  <>
                    {newDraftNode}
                    {!newDraftNode && (
                      <div className="px-3 py-8 text-center text-xs text-zinc-400">
                        <MessageSquare className="mx-auto mb-2 h-5 w-5 opacity-50" />
                        <div>{t('暂无历史会话', 'No sessions yet')}</div>
                        <div className="mt-0.5 text-[11px]">
                          {t('输入目标 URL 点击直跑即可开始', 'Enter a target URL and launch to begin')}
                        </div>
                      </div>
                    )}
                  </>
                );
              }
              if (filteredSessions.length === 0) {
                return (
                  <>
                    {newDraftNode}
                    <div className="px-3 py-8 text-center text-xs text-zinc-400">
                      <Search className="mx-auto mb-2 h-4 w-4 opacity-50" />
                      <div>{t('未找到匹配会话', 'No matching sessions')}</div>
                      <button
                        type="button"
                        onClick={() => {
                          setSessionSearch('');
                          setSessionFilter('all');
                        }}
                        className="mt-1.5 text-[11px] font-medium text-zinc-600 underline underline-offset-2 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-zinc-50 cursor-pointer"
                      >
                        {t('清空筛选条件', 'Clear filters')}
                      </button>
                    </div>
                  </>
                );
              }
              return (
                <>
                  {newDraftNode}
                  <div className="space-y-1">
                    {filteredSessions.map((s) => {
                      const selected = s.id === activeSessionId;
                      const matchedDetail = selected && sessionDetail?.id === s.id ? sessionDetail : null;
                      const sMeta = classifySession(s);
                      const stepCnt =
                        matchedDetail?.steps_count ??
                        matchedDetail?.step_count ??
                        matchedDetail?.steps ??
                        s.steps_count ??
                        s.step_count ??
                        s.steps ??
                        s.message_count ??
                        0;
                      const isRenaming = renamingSessionId === s.id;
                      const hasSessionDraft = Boolean(
                        (composerBySession[s.id] || '').trim() ||
                          (btwDraftBySession[s.id] || '').trim() ||
                          (pendingUploadsBySession[s.id]?.length || 0) > 0 ||
                          (failedDraftsBySession[s.id]?.length || 0) > 0 ||
                          (btwPendingImagesBySession[s.id]?.length || 0) > 0 ||
                          (stepCnt === 0 &&
                            ((draftMetaBySession[s.id]?.targetUrl || '').trim() ||
                              (draftMetaBySession[s.id]?.instruction || '').trim()))
                      );
                      return (
                        <div
                          key={s.id}
                          role="button"
                          tabIndex={0}
                          onMouseEnter={() => prefetchSessionDetail(s.id)}
                          onClick={() => {
                            if (!isRenaming) {
                              selectSession(s.id);
                            }
                          }}
                          onKeyDown={(e) => {
                            if (isRenaming) return;
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              selectSession(s.id);
                            }
                          }}
                          className={cn(
                            'group relative flex items-start gap-2 rounded-lg px-2.5 py-2 text-left transition-colors cursor-pointer select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-border)]/50',
                            selected
                              ? 'bg-[var(--bg-muted)] text-[var(--text-primary)]'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]/55 hover:text-[var(--text-primary)]'
                          )}
                        >
                          {sMeta.indicator === 'spinner' ? (
                            <Loader2
                              aria-label={sMeta.label}
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-sky-500"
                            />
                          ) : sMeta.indicator === 'approval' ? (
                            <span
                              title={sMeta.label}
                              aria-label={sMeta.label}
                              role="img"
                              className="relative mt-1.5 flex h-2.5 w-2.5 shrink-0"
                            >
                              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
                              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-amber-500" />
                            </span>
                          ) : (
                            <span
                              title={sMeta.label}
                              aria-label={sMeta.label}
                              role="img"
                              className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', sMeta.dotClass)}
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            {isRenaming ? (
                              <div className="-my-1 flex h-6 items-center gap-1" onClick={(e) => e.stopPropagation()}>
                                <input
                                  ref={renameInputRef}
                                  type="text"
                                  value={renameDraft}
                                  disabled={renameSaving}
                                  maxLength={80}
                                  onChange={(e) => setRenameDraft(e.target.value)}
                                  onKeyDown={(e) => {
                                    e.stopPropagation();
                                    if (e.key === 'Escape') {
                                      e.preventDefault();
                                      cancelRenameSession();
                                    } else if (isImeSafeEnter(e)) {
                                      e.preventDefault();
                                      void commitRenameSession(s.id);
                                    }
                                  }}
                                  onBlur={() => {
                                    if (!renameCancelledRef.current && !renameSavingRef.current) {
                                      void commitRenameSession(s.id);
                                    }
                                  }}
                                  aria-label={t('重命名会话标题', 'Rename session title')}
                                  className="h-6 min-w-0 flex-1 rounded border border-zinc-400 bg-white px-1.5 text-xs font-medium text-zinc-950 focus:border-zinc-900 focus:outline-none dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-50 dark:focus:border-zinc-300"
                                />
                                <button
                                  type="button"
                                  disabled={renameSaving}
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => void commitRenameSession(s.id)}
                                  title={t('保存标题 (Enter)', 'Save title (Enter)')}
                                  aria-label={t('保存标题', 'Save title')}
                                  className="rounded p-0.5 text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/60 cursor-pointer"
                                >
                                  {renameSaving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                                </button>
                                <button
                                  type="button"
                                  disabled={renameSaving}
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => cancelRenameSession()}
                                  title={t('取消重命名 (Esc)', 'Cancel rename (Esc)')}
                                  aria-label={t('取消重命名', 'Cancel rename')}
                                  className="rounded p-0.5 text-zinc-400 hover:bg-zinc-200/80 hover:text-zinc-700 dark:hover:bg-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </div>
                            ) : (
                              <div
                                onDoubleClick={(e) => {
                                  e.stopPropagation();
                                  startRenameSession(s);
                                }}
                                title={t('双击重命名会话', 'Double-click to rename')}
                                className="flex items-center gap-1 truncate pr-1 text-xs font-medium leading-4 group-hover:pr-20"
                              >
                                {s.pinned && (
                                  <Pin className="h-2.5 w-2.5 shrink-0 text-[var(--accent-text)]" />
                                )}
                                <span className="truncate">
                                  {sMeta.title || t('未命名会话', 'Untitled session')}
                                </span>
                                {sMeta.state === 'waiting_approval' && (
                                  <span className="shrink-0 whitespace-nowrap rounded bg-amber-500/18 px-1.5 py-0.5 font-sans text-[9.5px] leading-none font-semibold text-amber-700 dark:text-amber-300">
                                    {t('待审批', 'Approval')}
                                  </span>
                                )}
                              </div>
                            )}
                            {(() => {
                              const liveAct = String(
                                matchedDetail?.live_activity ||
                                  matchedDetail?.active_tool ||
                                  s.live_activity ||
                                  s.active_tool ||
                                  ''
                              ).trim();
                              const liveStartedAt =
                                matchedDetail?.live_tool_started_at && matchedDetail.live_tool_started_at > 0
                                  ? matchedDetail.live_tool_started_at
                                  : s.live_tool_started_at;
                              const liveFallbackSec =
                                matchedDetail?.active_tool_elapsed_s ?? s.active_tool_elapsed_s;
                              const pendingTool = String(
                                matchedDetail?.pending_approval_tool ||
                                  matchedDetail?.pending_approval?.tool_name ||
                                  matchedDetail?.pending_approval?.tool ||
                                  s.pending_approval_tool ||
                                  ''
                              ).trim();
                              const isRunningLive = sMeta.state === 'running' && Boolean(liveAct);
                              const subtitleText =
                                sMeta.state === 'waiting_approval'
                                  ? pendingTool
                                    ? isEn
                                      ? `Approve: ${pendingTool}`
                                      : `待审批：${pendingTool}`
                                    : t('等待人工审批', 'Awaiting approval')
                                  : isRunningLive
                                    ? liveAct
                                    : sMeta.attention && !sMeta.isActive
                                      ? sMeta.label
                                      : isEn
                                        ? `${stepCnt} ${stepCnt === 1 ? 'step' : 'steps'}`
                                        : `${stepCnt} 步`;
                              return (
                            <div className="mt-1 flex items-center justify-between gap-1.5 font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span
                                  className={cn(
                                    'min-w-0 truncate',
                                    sMeta.state === 'waiting_approval' && 'font-medium text-amber-700 dark:text-amber-300',
                                    isRunningLive && 'text-sky-600 dark:text-sky-400'
                                  )}
                                  title={subtitleText}
                                >
                                  {isRunningLive ? (
                                    <>
                                      {liveAct}
                                      <LiveElapsedLabel
                                        startedAt={liveStartedAt}
                                        fallbackSec={liveFallbackSec}
                                        prefix=" · "
                                      />
                                    </>
                                  ) : (
                                    subtitleText
                                  )}
                                </span>
                                {hasSessionDraft && (
                                  <span
                                    title={t('该会话有未发送的草稿', 'This session has an unsent draft')}
                                    className="shrink-0 whitespace-nowrap rounded bg-amber-500/12 px-1 py-0.5 font-sans text-[9.5px] leading-none font-medium text-amber-700 dark:text-amber-300"
                                  >
                                    {t('草稿', 'Draft')}
                                  </span>
                                )}
                                {(matchedDetail?.goal_active ?? s.goal_active) && (
                                  <span
                                    title={t('目标直通模式运行中', 'Goal mode active')}
                                    className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded bg-violet-500/15 px-1.5 py-0.5 font-sans text-[9.5px] leading-none font-medium text-violet-600 dark:text-violet-300"
                                  >
                                    <Target className="h-2.5 w-2.5 shrink-0" />
                                    <span>
                                      {(matchedDetail?.queued_messages?.length ?? s.queued_count ?? 0) > 0
                                        ? t('直通', 'Goal')
                                        : t('目标直通', 'Goal')}
                                    </span>
                                  </span>
                                )}
                                {(matchedDetail?.queued_messages?.length ?? s.queued_count ?? 0) > 0 && (
                                  <span className="shrink-0 whitespace-nowrap rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-sans text-[9.5px] leading-none font-medium text-[var(--accent-text)]">
                                    {t('排队', 'Q')} {matchedDetail?.queued_messages?.length ?? s.queued_count}
                                  </span>
                                )}
                              </div>
                              {(matchedDetail?.updated_at || s.updated_at) && (
                                <span className="min-w-0 truncate text-right text-[10px] opacity-80">
                                  {formatCompactTime(matchedDetail?.updated_at || s.updated_at)}
                                </span>
                              )}
                            </div>
                              );
                            })()}
                          </div>
                          {!isRenaming && (
                            <div className="pointer-events-none absolute top-1.5 right-1.5 flex items-center gap-0.5 rounded-md bg-[var(--bg-surface)]/92 p-0.5 opacity-0 shadow-xs backdrop-blur-xs transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
                              <button
                                type="button"
                                onClick={(e) => void handleToggleSessionFlag(e, s, 'pinned')}
                                title={s.pinned ? t('取消置顶', 'Unpin session') : t('置顶会话', 'Pin session')}
                                aria-label={s.pinned ? t('取消置顶', 'Unpin session') : t('置顶会话', 'Pin session')}
                                className={cn(
                                  'rounded p-1 hover:bg-zinc-200/80 dark:hover:bg-zinc-700 cursor-pointer',
                                  s.pinned
                                    ? 'text-[var(--accent-text)]'
                                    : 'text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-100'
                                )}
                              >
                                <Pin className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  startRenameSession(s);
                                }}
                                title={t('重命名会话', 'Rename session')}
                                aria-label={t('重命名会话', 'Rename session')}
                                className="rounded p-1 text-zinc-400 hover:bg-zinc-200/80 hover:text-zinc-800 dark:hover:bg-zinc-700 dark:hover:text-zinc-100 cursor-pointer"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => void handleToggleSessionFlag(e, s, 'archived')}
                                title={s.archived ? t('恢复归档', 'Unarchive session') : t('归档会话', 'Archive session')}
                                aria-label={s.archived ? t('恢复归档', 'Unarchive session') : t('归档会话', 'Archive session')}
                                className={cn(
                                  'rounded p-1 hover:bg-zinc-200/80 dark:hover:bg-zinc-700 cursor-pointer',
                                  s.archived
                                    ? 'text-[var(--accent-text)]'
                                    : 'text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-100'
                                )}
                              >
                                <Archive className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => void handleDeleteSession(e, s.id)}
                                title={t('删除会话', 'Delete session')}
                                aria-label={t('删除会话', 'Delete session')}
                                className="rounded p-1 text-zinc-400 hover:bg-zinc-200/80 hover:text-rose-600 dark:hover:bg-zinc-700 dark:hover:text-rose-400 cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              );
            })()}
          </div>
        </Card>

        {/* 右侧主对话与工具执行流画布（支持整卡拖拽 .handoff.md / 截图 / HAR 文件） */}
        <Card
          onDragOver={(e) => {
            e.preventDefault();
            if (!composerDragOver) setComposerDragOver(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setComposerDragOver(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            setComposerDragOver(false);
            const files = Array.from(e.dataTransfer.files || []);
            if (files.length > 0) void handleUploadAttachment(files);
          }}
          className={cn(
            'h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-none border-0 shadow-none transition-shadow sm:rounded-xl sm:border sm:shadow-xs lg:flex',
            showSessionList ? 'hidden' : 'flex',
            composerDragOver && 'ring-2 ring-[var(--accent-border)]'
          )}
        >
          {/* 40px 移动 / 44px 桌面极简会话顶栏（左区保标题完整可读，右区保留完整遥测与一键操作；2xl 停靠 /btw 时自动腾挪避免挤压碰撞） */}
          {(() => {
            const hideDenseHeaderMeta = btwOpen && is2xl;
            const desktopNotifyDenied =
              notifyEnabled &&
              typeof window !== 'undefined' &&
              'Notification' in window &&
              Notification.permission !== 'granted';
            return (
          <div className="flex min-h-10 min-w-0 shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-hairline)] px-2 sm:min-h-11 sm:gap-2.5 sm:px-4">
            <button
              type="button"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] lg:hidden cursor-pointer"
              aria-label={t('打开会话列表', 'Open chats')}
              title={t('会话列表', 'Chats')}
              onClick={() => setShowSessionList(true)}
            >
              <MessageSquare className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
              <span
                title={
                  (activeDetail?.target_url || activeSummary?.target_url)
                    ? `${statusInfo.title || t('自主注册 Agent 工作台', 'Autonomous Registration Agent')}\n${activeDetail?.target_url || activeSummary?.target_url}`
                    : statusInfo.title || t('自主注册 Agent 工作台', 'Autonomous Registration Agent')
                }
                className="min-w-0 truncate text-[13.5px] font-semibold text-[var(--text-primary)]"
              >
                {statusInfo.title ||
                  (activeSessionId === '' && hasNewSessionDraft
                    ? t('新对话（草稿）', 'New chat (draft)')
                    : t('自主注册 Agent 工作台', 'Autonomous Registration Agent'))}
              </span>
              <Badge tone={statusInfo.tone} className="shrink-0">
                {statusInfo.indicator === 'spinner' ? (
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin text-sky-500" />
                ) : statusInfo.indicator === 'approval' ? (
                  <span className="relative flex h-2 w-2 shrink-0">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500" />
                  </span>
                ) : (
                  <span className={cn('h-1.5 w-1.5 rounded-full', statusInfo.dotClass)} />
                )}
                <span title={statusInfo.state === 'blocked' ? activeDetail?.goal_state?.blocked_reason : undefined}>
                  {statusInfo.label}
                </span>
              </Badge>
              {activeDetail?.external_running && (
                <InstantTooltip
                  side="bottom"
                  label={t(
                    `外部终端仍在运行：${activeDetail.external_project || '注册子工程'}，Agent 会话状态未被伪装恢复`,
                    `External terminal is still running: ${activeDetail.external_project || 'registration project'}. The Agent session was not faked back to running.`
                  )}
                >
                  <Badge tone="amber" className="hidden shrink-0 sm:inline-flex">
                    <Terminal className="h-3 w-3 shrink-0" />
                    <span>{t('外部运行', 'External run')}</span>
                  </Badge>
                </InstantTooltip>
              )}
              {statusInfo.isActive && activeDetail?.goal_state?.active && (
                <Badge tone="violet" className="hidden shrink-0 sm:inline-flex">
                  <Target className="h-3 w-3 shrink-0 animate-pulse" />
                  <span
                    title={activeDetail.goal_state.objective}
                    className="max-w-[160px] truncate"
                  >
                    {t('目标直通', 'Goal')}
                    {(activeDetail.goal_state.target_count ?? 0) > 0 &&
                      ` ${activeDetail.goal_state.achieved_credentials ?? 0}/${activeDetail.goal_state.target_count}`}
                    {(activeDetail.goal_state.nudges ?? 0) > 0 &&
                      ` · ${t('督战', 'nudge')} ${activeDetail.goal_state.nudges}`}
                  </span>
                </Badge>
              )}
              {sessionArtifacts.siteName && !hideDenseHeaderMeta && (
                <InstantTooltip
                  side="bottom"
                  label={
                    isEn
                      ? `Open linked adapter ${sessionArtifacts.siteName}`
                      : `跳转查看关联适配器 ${sessionArtifacts.siteName}`
                  }
                  className="hidden 2xl:inline-flex"
                >
                  <button
                    type="button"
                    onClick={() =>
                      meta?.edition === 'mother' ? onNavigate('fleet', 'projects') : onNavigate('studio', 'adapters')
                    }
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <FileCode2 className="h-3 w-3 shrink-0 text-[var(--accent-text)]" />
                    <span className="max-w-[110px] truncate">{sessionArtifacts.siteName}</span>
                  </button>
                </InstantTooltip>
              )}
              {sessionArtifacts.addedCount > 0 && !hideDenseHeaderMeta && (
                <InstantTooltip
                  side="bottom"
                  label={t('跳转账号资产页查看本次跑出的新号', 'Open Accounts to view newly registered outputs')}
                  className="hidden 2xl:inline-flex"
                >
                  <button
                    type="button"
                    onClick={() => onNavigate('assets', 'accounts')}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-200/90 bg-emerald-50/80 px-2 py-0.5 font-mono text-[10.5px] font-medium text-emerald-700 transition-colors hover:bg-emerald-100/80 dark:border-emerald-800/70 dark:bg-emerald-950/45 dark:text-emerald-300 cursor-pointer"
                  >
                    <KeyRound className="h-3 w-3 shrink-0" />
                    <span>
                      +{sessionArtifacts.addedCount} {t('号', 'accts')}
                    </span>
                  </button>
                </InstantTooltip>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
              {activeSessionId && hasSessionTelemetry && !hideDenseHeaderMeta && (
                <div
                  title={
                    isEn
                      ? `Model ${displayModel} · In ${inputTokens.toLocaleString()} · Cache read ${cacheReadTokens.toLocaleString()}${sessionCacheHitPct !== null ? ` (${sessionCacheHitPct}%)` : ''} · Cache write ${cacheWriteTokens.toLocaleString()} · Out ${outputTokens.toLocaleString()}`
                      : `模型 ${displayModel} · 输入 ${inputTokens.toLocaleString()} · 缓存读 ${cacheReadTokens.toLocaleString()}${sessionCacheHitPct !== null ? ` (${sessionCacheHitPct}%)` : ''} · 缓存写 ${cacheWriteTokens.toLocaleString()} · 输出 ${outputTokens.toLocaleString()}`
                  }
                  className="mr-0.5 hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-2 py-1 font-mono text-[10.5px] tabular-nums text-[var(--text-secondary)] xl:inline-flex"
                >
                  <span>
                    {stepsCount} {t('步', 'steps')}
                  </span>
                  <span className="opacity-35">·</span>
                  <span>
                    {t('入', 'In')} {formatCompactTokens(inputTokens)}
                  </span>
                  {sessionCacheHitPct !== null && (
                    <>
                      <span className="opacity-35">·</span>
                      <span
                        className={cn(
                          'font-medium',
                          sessionCacheHitPct >= 50
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        )}
                      >
                        {t('缓存', 'Cache')} {sessionCacheHitPct}%
                      </span>
                    </>
                  )}
                  <span className="opacity-35">·</span>
                  <span>
                    {t('出', 'Out')} {formatCompactTokens(outputTokens)}
                  </span>
                </div>
              )}
              {activeSessionId && (
                <InstantTooltip
                  side="bottom"
                  label={t(
                    '旁路提问（/btw，独立上下文，不打断主 Agent）',
                    'Side question (/btw, isolated context without interrupting main Agent)'
                  )}
                >
                  <Button
                    variant={btwOpen ? 'primary' : 'secondary'}
                    size="sm"
                    className="h-7 px-2 text-xs"
                    aria-label={t('打开 /btw 旁路提问面板', 'Open /btw side Q&A panel')}
                    onClick={() => setBtwOpen((o) => !o)}
                  >
                    <HelpCircle className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">{t('旁路提问', 'Side Q&A')}</span>
                    {sideQuestions.length > 0 && (
                      <span
                        className={cn(
                          'rounded-full px-1.5 py-0.5 font-mono text-[10px] leading-none font-semibold tabular-nums',
                          btwOpen
                            ? 'bg-current/15 text-current'
                            : 'bg-[var(--bg-muted)] text-[var(--text-secondary)]'
                        )}
                      >
                        {sideQuestions.length}
                      </span>
                    )}
                  </Button>
                </InstantTooltip>
              )}

              {activeSessionId && (
                <>
                  {!isWelcomeEmpty && visibleMessages.length > 0 && (
                    <Button
                      variant={chatViewFilter !== 'all' || mobileFilterOpen ? 'secondary' : 'ghost'}
                      size="sm"
                      className={cn(
                        'relative h-7 w-7 px-0! text-xs sm:hidden',
                        (chatViewFilter !== 'all' || mobileFilterOpen) &&
                          'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      )}
                      aria-label={t('筛选消息视图', 'Filter message view')}
                      aria-expanded={mobileFilterOpen || chatViewFilter !== 'all'}
                      onClick={() => {
                        if (chatViewFilter !== 'all' && !mobileFilterOpen) {
                          setChatViewFilter('all');
                        } else {
                          setMobileFilterOpen((v) => !v);
                        }
                      }}
                    >
                      <Filter className="h-3.5 w-3.5" />
                      {errorMessageCount > 0 && (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-rose-500"
                        />
                      )}
                    </Button>
                  )}
                  <InstantTooltip
                    side="bottom"
                    label={t(
                      '分享脱敏任务接力单 (.handoff.md)，他人拿到可直接继续跑',
                      'Share a redacted handoff (.handoff.md) so others can resume'
                    )}
                    className="hidden sm:inline-flex"
                  >
                    <Button
                      variant="secondary"
                      size="sm"
                      className="hidden h-7 px-2 text-xs sm:inline-flex"
                      aria-label={t('分享任务接力单', 'Share task handoff')}
                      onClick={() => setShareModalOpen(true)}
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">{t('分享', 'Share')}</span>
                    </Button>
                  </InstantTooltip>
                  {!hideDenseHeaderMeta && (
                    <>
                      <InstantTooltip
                        side="bottom"
                        label={
                          copiedMd
                            ? t('已复制完整 Markdown', 'Copied full Markdown')
                            : t('复制完整会话 Markdown', 'Copy full session Markdown')
                        }
                        className="hidden xl:inline-flex"
                      >
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={copyingMd}
                          className="h-7 w-7 px-0!"
                          aria-label={t('复制完整会话 Markdown', 'Copy full session Markdown')}
                          onClick={() => void handleCopyMarkdown()}
                        >
                          {copiedMd ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                        </Button>
                      </InstantTooltip>
                      <InstantTooltip
                        side="bottom"
                        label={t('导出完整会话日志 (.md)', 'Export full session transcript (.md)')}
                        className="hidden xl:inline-flex"
                      >
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={exportingMd}
                          className="h-7 w-7 px-0!"
                          aria-label={t('导出完整会话日志', 'Export full session transcript')}
                          onClick={() => void handleExportMarkdown()}
                        >
                          <Download className="h-3.5 w-3.5" />
                        </Button>
                      </InstantTooltip>
                    </>
                  )}
                  <InstantTooltip
                    side="bottom"
                    label={
                      sseState === 'connected'
                        ? t('刷新会话与实时流（已连接）', 'Refresh session & live stream (connected)')
                        : t('重连 SSE 实时流', 'Reconnect live SSE stream')
                    }
                  >
                    <Button
                      variant="ghost"
                      size="sm"
                      className={cn(
                        'relative h-7 w-7 px-0!',
                        sseState !== 'connected' && isBusy && 'text-amber-600 dark:text-amber-400'
                      )}
                      aria-label={t('刷新会话与实时流', 'Refresh session & live stream')}
                      onClick={() => {
                        reconnectSseRef.current?.();
                        void loadSessionDetail(activeSessionId);
                        void loadSessions(false);
                      }}
                    >
                      <RefreshCw className={cn('h-3.5 w-3.5', detailLoading && 'animate-spin')} />
                      <span
                        aria-hidden="true"
                        className={cn(
                          'pointer-events-none absolute top-1 right-1 h-1.5 w-1.5 rounded-full',
                          sseState === 'connected'
                            ? 'bg-emerald-500'
                            : isBusy
                              ? 'bg-amber-500 animate-pulse'
                              : 'bg-zinc-400/70'
                        )}
                      />
                    </Button>
                  </InstantTooltip>

                  {/* 节点目录快速跳转（超窄屏 <380px 自动收让空间给会话标题） */}
                  {turnOutlineItems.length > 0 && (
                    <div ref={outlineRef} className="relative hidden min-[380px]:inline-flex">
                      <InstantTooltip side="bottom" label={t('长会话轮次目录（快速跳节点）', 'Turn outline (jump to turn)')} disabled={outlineOpen}>
                        <Button
                          variant={outlineOpen ? 'secondary' : 'ghost'}
                          size="sm"
                          className="h-7 w-7 px-0!"
                          aria-label={t('打开轮次节点目录', 'Open turn outline')}
                          aria-expanded={outlineOpen}
                          onClick={() => setOutlineOpen((o) => !o)}
                        >
                          <ListTree className="h-3.5 w-3.5" />
                        </Button>
                      </InstantTooltip>
                      {outlineOpen &&
                        typeof document !== 'undefined' &&
                        createPortal(
                          <div
                            ref={outlineMenuRef}
                            role="dialog"
                            aria-label={t('会话轮次目录', 'Session turn outline')}
                            style={{
                              position: 'fixed',
                              top: outlinePos.top,
                              left: outlinePos.left,
                              visibility: outlinePos.ready ? 'visible' : 'hidden',
                            }}
                            className="anim-pop fixed z-[75] w-80 max-w-[calc(100vw-16px)] overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-xl"
                          >
                            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)]">
                              <span>
                                {t('轮次目录', 'Turn outline')} ({turnOutlineItems.length})
                              </span>
                              <button
                                type="button"
                                onClick={() => setOutlineOpen(false)}
                                className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                            <div className="stream-scroller max-h-80 overflow-y-auto p-1.5 space-y-0.5">
                              {turnOutlineItems.map((item) => (
                                <button
                                  key={item.id}
                                  type="button"
                                  onClick={() => jumpToOutlineMessage(item.id)}
                                  className="flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[var(--bg-muted)] cursor-pointer"
                                >
                                  <span className="mt-0.5 shrink-0 font-mono text-[10px] font-semibold text-[var(--accent-text)]">
                                    #{item.turnNo}
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate font-medium text-[var(--text-primary)]">
                                      {item.preview}
                                    </div>
                                    <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-[var(--text-muted)]">
                                      {item.toolCount > 0 && (
                                        <span>
                                          {item.toolCount} {t('工具', 'tools')}
                                        </span>
                                      )}
                                      {item.ts && <span>{formatCompactTime(item.ts)}</span>}
                                    </div>
                                  </div>
                                </button>
                              ))}
                            </div>
                          </div>,
                          document.body
                        )}
                    </div>
                  )}

                  {/* 次级工具收敛菜单（Portal 弹出防裁剪：目标 URL / 产物直达 / 复制导出 / 提醒 / 引擎设置） */}
                  <div ref={headerMoreRef} className="relative inline-flex">
                    <InstantTooltip side="bottom" label={t('更多操作', 'More actions')} disabled={headerMoreOpen}>
                      <Button
                        variant={headerMoreOpen ? 'secondary' : 'ghost'}
                        size="sm"
                        className="relative h-7 w-7 px-0!"
                        aria-label={t('更多会话操作', 'More session actions')}
                        aria-haspopup="menu"
                        aria-expanded={headerMoreOpen}
                        onClick={() => setHeaderMoreOpen((o) => !o)}
                      >
                        <MoreHorizontal className="h-4 w-4" />
                        {notifyEnabled && (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-[var(--accent-solid)]"
                          />
                        )}
                      </Button>
                    </InstantTooltip>

                    {headerMoreOpen &&
                      typeof document !== 'undefined' &&
                      createPortal(
                        <div
                          ref={headerMoreMenuRef}
                          role="menu"
                          style={{
                            position: 'fixed',
                            top: headerMorePos.top,
                            left: headerMorePos.left,
                            visibility: headerMorePos.ready ? 'visible' : 'hidden',
                          }}
                          className="anim-pop fixed z-[75] w-60 overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1 shadow-xl"
                        >
                          {(activeDetail?.target_url || activeSummary?.target_url) && (
                            <button
                              type="button"
                              onClick={() => {
                                const u = activeDetail?.target_url || activeSummary?.target_url || '';
                                if (u) {
                                  void copyText(u).then((ok) => {
                                    if (ok) push(t('已复制目标站点 URL', 'Target URL copied'), 'success');
                                  });
                                }
                                setHeaderMoreOpen(false);
                              }}
                              title={t('点击复制目标站点 URL', 'Click to copy target URL')}
                              className="mb-1 flex w-full items-center gap-2 rounded-lg bg-[var(--bg-mantle)] px-2.5 py-1.5 text-left text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] cursor-pointer"
                            >
                              <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                              <span className="min-w-0 flex-1 truncate font-mono">
                                {activeDetail?.target_url || activeSummary?.target_url}
                              </span>
                            </button>
                          )}
                          {sessionArtifacts.siteName && (
                            <button
                              type="button"
                              onClick={() => {
                                setHeaderMoreOpen(false);
                                if (meta?.edition === 'mother') onNavigate('fleet', 'projects');
                                else onNavigate('studio', 'adapters');
                              }}
                              className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-muted)] cursor-pointer"
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />
                                <span className="truncate">
                                  {t('查看适配器', 'View adapter')} {sessionArtifacts.siteName}
                                </span>
                              </span>
                            </button>
                          )}
                          {sessionArtifacts.addedCount > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setHeaderMoreOpen(false);
                                onNavigate('assets', 'accounts');
                              }}
                              className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-emerald-700 hover:bg-[var(--bg-muted)] dark:text-emerald-300 cursor-pointer"
                            >
                              <span className="flex items-center gap-2">
                                <KeyRound className="h-3.5 w-3.5 shrink-0" />
                                <span>{t('查看本次新增账号', 'View new accounts')}</span>
                              </span>
                              <span className="font-mono text-[11px] font-semibold">+{sessionArtifacts.addedCount}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              void copyText(activeSessionId).then((ok) => {
                                if (ok) {
                                  setCopiedSessionId(true);
                                  push(t(`已复制会话 ID: ${activeSessionId}`, `Copied ID: ${activeSessionId}`), 'success');
                                }
                              });
                            }}
                            title={t('复制当前会话唯一 ID', 'Copy current session ID')}
                            className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-muted)] cursor-pointer"
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              {copiedSessionId ? (
                                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                              ) : (
                                <Hash className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                              )}
                              <span className="truncate">{t('复制会话 ID', 'Copy Session ID')}</span>
                            </span>
                            <span className="max-w-[96px] truncate font-mono text-[10px] text-[var(--text-muted)]">
                              {activeSessionId}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setHeaderMoreOpen(false);
                              const curPinned = Boolean(activeDetail?.pinned ?? activeSummary?.pinned);
                              void handleToggleSessionFlag(null, { id: activeSessionId, pinned: curPinned }, 'pinned');
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-muted)] cursor-pointer"
                          >
                            <Pin
                              className={cn(
                                'h-3.5 w-3.5 shrink-0',
                                (activeDetail?.pinned ?? activeSummary?.pinned)
                                  ? 'text-[var(--accent-text)]'
                                  : 'text-[var(--text-muted)]'
                              )}
                            />
                            <span>
                              {(activeDetail?.pinned ?? activeSummary?.pinned)
                                ? t('取消置顶会话', 'Unpin session')
                                : t('置顶当前会话', 'Pin session')}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setHeaderMoreOpen(false);
                              const curArch = Boolean(activeDetail?.archived ?? activeSummary?.archived);
                              void handleToggleSessionFlag(null, { id: activeSessionId, archived: curArch }, 'archived');
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-muted)] cursor-pointer"
                          >
                            <Archive
                              className={cn(
                                'h-3.5 w-3.5 shrink-0',
                                (activeDetail?.archived ?? activeSummary?.archived)
                                  ? 'text-[var(--accent-text)]'
                                  : 'text-[var(--text-muted)]'
                              )}
                            />
                            <span>
                              {(activeDetail?.archived ?? activeSummary?.archived)
                                ? t('恢复归档会话', 'Unarchive session')
                                : t('归档当前会话', 'Archive session')}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setHeaderMoreOpen(false);
                              void handleForkSession();
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-muted)] cursor-pointer"
                          >
                            <GitBranch className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                            <span>{t('分叉完整会话副本', 'Fork full session')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setHeaderMoreOpen(false);
                              setShareModalOpen(true);
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-muted)] sm:hidden cursor-pointer"
                          >
                            <Share2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                            <span>{t('分享任务接力单', 'Share task handoff')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={copyingMd}
                            onClick={() => {
                              setHeaderMoreOpen(false);
                              void handleCopyMarkdown();
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-muted)] disabled:opacity-50 cursor-pointer"
                          >
                            {copiedMd ? (
                              <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                            ) : (
                              <Copy className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                            )}
                            <span>{t('复制完整会话 Markdown', 'Copy full Markdown')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={exportingMd}
                            onClick={() => {
                              setHeaderMoreOpen(false);
                              void handleExportMarkdown();
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-muted)] disabled:opacity-50 cursor-pointer"
                          >
                            <Download className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                            <span>{t('导出完整会话日志 (.md)', 'Export transcript (.md)')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void handleToggleNotify();
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-muted)] cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              {notifyEnabled ? (
                                <Bell className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />
                              ) : (
                                <BellOff className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                              )}
                              <span>{t('长任务完成桌面提醒', 'Completion notifications')}</span>
                            </span>
                            <span
                              className={cn(
                                'rounded px-1.5 py-0.5 text-[10px] font-medium',
                                notifyEnabled
                                  ? desktopNotifyDenied
                                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                    : 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                                  : 'bg-[var(--bg-muted)] text-[var(--text-muted)]'
                              )}
                            >
                              {notifyEnabled
                                ? desktopNotifyDenied
                                  ? t('仅提示音', 'Sound')
                                  : t('已开', 'On')
                                : t('已关', 'Off')}
                            </span>
                          </button>
                          <div className="my-1 h-px bg-[var(--border-hairline)]" />
                          <button
                            type="button"
                            onClick={() => {
                              setHeaderMoreOpen(false);
                              onNavigate('ai-config', 'intercept');
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-muted)] cursor-pointer"
                          >
                            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                            <span>{t('权限与审批记录', 'Permissions and approvals')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setHeaderMoreOpen(false);
                              onNavigate('ai-config');
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-muted)] cursor-pointer"
                          >
                            <Cpu className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                            <span>{t('AI 引擎与技能', 'AI engine and skills')}</span>
                          </button>
                        </div>,
                        document.body
                      )}
                  </div>
                </>
              )}
            </div>
          </div>
            );
          })()}

          {/* 长会话视图过滤子栏（桌面常驻；手机默认收进顶栏筛选图标，点开或筛选生效时展示） */}
          {!isWelcomeEmpty && visibleMessages.length > 0 && (
            <div
              className={cn(
                'shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-mantle)]/45 px-2.5 py-1 text-[11px] sm:px-4',
                mobileFilterOpen || chatViewFilter !== 'all' ? 'flex' : 'hidden sm:flex'
              )}
            >
              <div
                role="group"
                aria-label={t('会话视图过滤', 'Session message filter')}
                className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5"
              >
                {([
                  { id: 'all' as const, label: t('全部', 'All') },
                  { id: 'summary' as const, label: t('结论与审批', 'Summary') },
                  { id: 'errors' as const, label: t('报错', 'Errors') },
                ]).map((opt) => {
                  const active = chatViewFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-chat-view-filter={opt.id}
                      aria-pressed={active}
                      onClick={() => setChatViewFilter(opt.id)}
                      className={cn(
                        'inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-md px-2 text-[11px] font-medium transition-colors cursor-pointer',
                        active
                          ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]/70 hover:text-[var(--text-primary)]'
                      )}
                    >
                      <span>{opt.label}</span>
                      {opt.id === 'errors' && errorMessageCount > 0 && (
                        <span className="rounded-full bg-rose-500/15 px-1 font-mono text-[9.5px] leading-tight font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                          {errorMessageCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              {chatViewFilter !== 'all' && (
                <div className="flex shrink-0 items-center gap-2 font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
                  <span>
                    {isEn
                      ? `Showing ${filteredMessages.length} / ${visibleMessages.length}`
                      : `显示 ${filteredMessages.length} / ${visibleMessages.length} 条`}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* 消息与工具执行流滚动区（全宽通透，无左右冗余留白） */}
          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          <div
            ref={scrollContainerRef}
            onWheel={(e) => {
              if (e.deltaY < 0) {
                stickBottomRef.current = false;
                instantScrollPendingRef.current = false;
                programmaticScrollRef.current = false;
                smoothScrollCleanupRef.current?.();
                smoothScrollCleanupRef.current = null;
                if (smoothScrollTimerRef.current !== null) {
                  window.clearTimeout(smoothScrollTimerRef.current);
                  smoothScrollTimerRef.current = null;
                }
                cancelReclaimTimer();
              }
            }}
            onTouchStart={(e) => {
              touchStartYRef.current = e.touches[0]?.clientY ?? null;
            }}
            onTouchMove={(e) => {
              const el = scrollContainerRef.current;
              if (!el) return;
              const currentY = e.touches[0]?.clientY;
              const draggingUpScroll =
                touchStartYRef.current !== null &&
                typeof currentY === 'number' &&
                currentY - touchStartYRef.current > 8;
              const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
              if (draggingUpScroll || distFromBottom > 120) {
                stickBottomRef.current = false;
                instantScrollPendingRef.current = false;
                programmaticScrollRef.current = false;
                smoothScrollCleanupRef.current?.();
                smoothScrollCleanupRef.current = null;
                if (smoothScrollTimerRef.current !== null) {
                  window.clearTimeout(smoothScrollTimerRef.current);
                  smoothScrollTimerRef.current = null;
                }
                cancelReclaimTimer();
              }
            }}
            onTouchEnd={() => {
              touchStartYRef.current = null;
            }}
            onTouchCancel={() => {
              touchStartYRef.current = null;
            }}
            onScroll={() => {
              const el = scrollContainerRef.current;
              if (!el) return;
              if (programmaticScrollRef.current) {
                lastScrollTopRef.current = el.scrollTop;
                return;
              }
              const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
              const scrollingUp = el.scrollTop < lastScrollTopRef.current - 2;
              lastScrollTopRef.current = el.scrollTop;
              // 方向滞回：向上微滚（即使 <120px）即刻解绑粘底，仅真正回到底部 <=24px 时重新吸底，避免滚 1 格被下一帧流式拽回
              if (scrollingUp && distFromBottom > 12) {
                stickBottomRef.current = false;
                instantScrollPendingRef.current = false;
                cancelReclaimTimer();
              } else if (distFromBottom <= 24) {
                stickBottomRef.current = true;
              } else if (distFromBottom > 120) {
                stickBottomRef.current = false;
              }
              const scrolledUp = distFromBottom > 120;
              setUserScrolledUp((prev) => (prev === scrolledUp ? prev : scrolledUp));
              if (scrolledUp) {
                instantScrollPendingRef.current = false;
                cancelReclaimTimer();
              } else if (
                distFromBottom <= 12 &&
                (visibleBlockLimitRef.current > RECLAIM_VISIBLE_BLOCKS || scrollWindowStartRef.current.pinned)
              ) {
                scheduleReclaimIfAtBottom();
              }
              if (hiddenBlocksCount > 0 && el.scrollTop < 260 && !prependAnchorRef.current) {
                revealEarlierBlocks('more');
              }
            }}
            className="stream-scroller min-h-0 flex-1 overflow-y-auto px-2.5 py-3 sm:px-4 [overflow-anchor:none]"
          >
            {Boolean(activeSessionId) && !activeDetail ? (
              <div className="flex h-full items-center justify-center gap-2 text-xs text-[var(--text-muted)]" role="status">
                {detailLoading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {t('正在加载会话记录…', 'Loading session history...')}
                  </>
                ) : (
                  <>
                    {t('会话记录暂时无法加载', 'Session history unavailable')}
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t('重新加载会话记录', 'Reload session history')}
                      onClick={() => void loadSessionDetail(activeSessionId)}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      {t('重试', 'Retry')}
                    </Button>
                  </>
                )}
              </div>
            ) : isWelcomeEmpty ? (
              <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col items-center px-2 py-4 text-center">
                <div className="my-auto flex w-full flex-col items-center">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-500/10 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
                  <Cpu className="h-6 w-6" />
                </div>
                <h3 className="text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                  {t('自主注册 Agent 已就绪', 'Autonomous Registration Agent Ready')}
                  {isEn
                    ? ` (${meta?.edition === 'community' ? 'Community' : meta?.edition === 'pro' ? 'Pro' : 'Flagship'})`
                    : `（${meta?.edition === 'community' ? '开源社区版' : meta?.edition === 'pro' ? 'PRO 商业版' : '母港旗舰'}）`}
                </h3>
                <p className="mt-1.5 max-w-2xl text-[13px] leading-6 text-zinc-500 dark:text-zinc-400">
                  {t(
                    '粘贴目标站点注册 URL 或点选下方任务模板，自动完成「协议探测 ➔ 适配器编写 ➔ 单号试跑闭环」。',
                    'Paste a target signup URL or pick a preset below to automate probing, adapter generation, and single-account verification.'
                  )}
                </p>

                {/* 画布内居中 URL 快速直跑栏 */}
                <div className="mt-5 w-full space-y-2.5 rounded-2xl border border-zinc-200/90 bg-zinc-50/75 p-3.5 text-left dark:border-zinc-800 dark:bg-zinc-900/55">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-2.5">
                    <div className="relative flex-1">
                      <Globe className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                      <input
                        type="url"
                        value={targetUrl}
                        onChange={(e) => setTargetUrl(e.target.value)}
                        onKeyDown={(e) => {
                          if (isImeSafeEnter(e) && !launching) void handleQuickLaunch();
                        }}
                        placeholder="https://example.com/signup"
                        className="h-10 w-full rounded-xl border border-zinc-200 bg-[var(--bg-canvas)] pr-3.5 pl-9 font-mono text-[16px] text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none sm:text-[13px] dark:border-zinc-800 dark:text-zinc-100"
                      />
                    </div>
                    <Button
                      variant="primary"
                      size="md"
                      className="h-10 w-full shrink-0 justify-center rounded-xl px-4 text-[13px] sm:w-auto"
                      disabled={launching}
                      onClick={() => void handleQuickLaunch()}
                    >
                      {launching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4" />}
                      <span>{t('一键 AI 直跑', 'Launch Agent')}</span>
                    </Button>
                  </div>
                  <input
                    type="text"
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                    onKeyDown={(e) => {
                      if (isImeSafeEnter(e) && !launching) void handleQuickLaunch();
                    }}
                    placeholder={t(
                      '可选补充要求（如：优先走协议链路，拿到 API Key 后落盘验证）',
                      'Optional instructions (e.g., prefer pure protocol flow and verify the saved API key)'
                    )}
                    className="h-9 w-full rounded-xl border border-zinc-200/80 bg-[var(--bg-canvas)] px-3 text-[16px] text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none sm:text-[13px] dark:border-zinc-800 dark:text-zinc-100"
                  />
                </div>

                {profiles.length > 0 && configuredProfiles.length === 0 && (
                  <button
                    type="button"
                    onClick={() => onNavigate('ai-config')}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300 cursor-pointer"
                  >
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span>{t('尚未配置 LLM API Key，点此前往 AI 引擎配置 →', 'No LLM API key configured yet — open AI Engine →')}</span>
                  </button>
                )}

                <div className="mt-4 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {PRESET_PROMPTS.map((preset) => {
                    const presetLabel = isEn ? preset.labelEn : preset.labelZh;
                    const presetDesc = isEn ? preset.shortDescEn : preset.shortDescZh;
                    const presetPrompt = isEn ? preset.promptEn : preset.promptZh;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          setInstruction(presetPrompt);
                          if (preset.id === 'autofix' || targetUrl.trim()) {
                            void handleQuickLaunch(presetPrompt);
                          } else {
                            push(
                              t(
                                '已填入预设指令，请在上方补充目标站点 URL 后点击「一键 AI 直跑」',
                                'Preset loaded. Enter a target URL above and click Launch Agent'
                              ),
                              'info'
                            );
                          }
                        }}
                        className="flex flex-col justify-between rounded-xl border border-zinc-200/90 bg-zinc-50/75 p-3.5 text-left transition-colors hover:border-zinc-300 hover:bg-zinc-100/80 dark:border-zinc-800 dark:bg-zinc-900/60 dark:hover:border-zinc-700 dark:hover:bg-zinc-800/80 cursor-pointer"
                      >
                        <div className="flex items-center gap-2 text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">
                          <Terminal className="h-4 w-4 shrink-0 text-zinc-400" />
                          <span>{presetLabel}</span>
                        </div>
                        <p className="mt-2 text-xs leading-5 text-zinc-500 dark:text-zinc-400">{presetDesc}</p>
                      </button>
                    );
                  })}
                </div>
                {meta?.edition === 'community' && (
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11.5px] text-zinc-400 dark:text-zinc-500">
                    <span>{t('遇到复杂风控或需要多并发 Pro 版？', 'Need Pro concurrency or help with tough shields?')}</span>
                    <button
                      type="button"
                      onClick={() => {
                        void copyText('1130324020').then((ok) => {
                          if (ok) {
                            push(
                              t('已复制开发者 QQ 交流群号：1130324020', 'Copied developer QQ group ID: 1130324020'),
                              'success'
                            );
                          }
                        });
                      }}
                      className="font-mono font-medium text-zinc-600 underline decoration-dotted underline-offset-4 transition-colors hover:text-[var(--accent-text)] dark:text-zinc-300 cursor-pointer"
                      title={t('点击复制 QQ 群号', 'Click to copy QQ group ID')}
                    >
                      {t('QQ 群 1130324020', 'QQ Group 1130324020')}
                    </button>
                    <span aria-hidden="true">·</span>
                    <a
                      href="https://discord.gg/USnVJ9YQX"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-zinc-600 transition-colors hover:text-[var(--accent-text)] dark:text-zinc-300"
                    >
                      {t('Discord 社区', 'Discord')}
                    </a>
                    <span aria-hidden="true">·</span>
                    <a
                      href="https://github.com/waw666waw666/RegisterHub"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-zinc-600 transition-colors hover:text-[var(--accent-text)] dark:text-zinc-300"
                    >
                      GitHub Star
                    </a>
                  </div>
                )}
                </div>
              </div>
            ) : (
              <div ref={scrollContentRef} key={activeDetail?.id || 'stream'} className="w-full min-w-0 space-y-2.5 pb-10 sm:pb-4">
                {hiddenBlocksCount > 0 && (
                  <div className="flex items-center justify-center gap-2 py-1 text-[11px]">
                    <span className="text-[var(--text-muted)]">
                      {isEn
                        ? `Collapsed ${hiddenBlocksCount} earlier blocks (scroll up to load)`
                        : `已按需折叠更早的 ${hiddenBlocksCount} 条记录（向上滚动自动加载）`}
                    </span>
                    <button
                      type="button"
                      onClick={() => revealEarlierBlocks('more')}
                      className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      {isEn
                        ? `Show ${Math.min(VISIBLE_BLOCKS_STEP, hiddenBlocksCount)} more`
                        : `再展开 ${Math.min(VISIBLE_BLOCKS_STEP, hiddenBlocksCount)} 条`}
                    </button>
                    <button
                      type="button"
                      onClick={() => revealEarlierBlocks('all')}
                      className="rounded-md px-1.5 py-0.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      {t('展开全部', 'Show all')}
                    </button>
                  </div>
                )}
                {chatViewFilter !== 'all' && displayedBlocks.length === 0 ? (
                  <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-mantle)]/40 px-4 py-8 text-center text-xs text-[var(--text-secondary)]">
                    <div>
                      {chatViewFilter === 'errors'
                        ? t('当前会话暂无匹配的报错或失败记录', 'No matching errors or failed tool calls in this session')
                        : t('当前视图下暂无匹配消息', 'No messages match this view filter')}
                    </div>
                    <button
                      type="button"
                      onClick={() => setChatViewFilter('all')}
                      className="mt-2 inline-flex h-7 items-center rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)] cursor-pointer"
                    >
                      {t('查看全部', 'Show all')}
                    </button>
                  </div>
                ) : (
                <SessionHistoryList
                  key={activeDetail?.id || 'history'}
                  blocks={displayedBlocks}
                  sessionId={activeDetail?.id || activeSessionId}
                  approvalBusyId={approvalBusyId}
                  pendingApprovalId={pendingApprovalId}
                  onPreviewShot={handleHistoryPreviewShot}
                  onApprovalDecision={handleApprovalDecisionStable}
                  onEditUserMessage={handleEditUserMessage}
                  onForkFromMessage={handleForkFromMessageStable}
                  onRewindFromMessage={handleRewindFromMessageStable}
                  canRewind={!isBusy && !historyEdit && !sending && !uploadingHere}
                  rewindArmedId={rewindArmedId}
                  onArmRewind={setRewindArmedId}
                  onRestoreCheckpoint={handleRestoreCheckpoint}
                  restoringCheckpointId={restoringCheckpointId}
                  onPreviewAttachment={isMother ? handleHistoryPreviewAttachment : undefined}
                />
                )}

                {/* 统一运行态与流式思考/正文/工具参数卡片（独立订阅子树 + 固定壳体，思考↔调工具零高度骤降） */}
                <LiveStreamingBubble
                  store={liveStreamStore}
                  displayModel={rawDisplayModel}
                  isRunning={activeStatus === 'running'}
                  runningToolName={runningToolName}
                  runningToolElapsedS={runningToolInfo.elapsed_s}
                  onPinBottom={pinBottomInstant}
                />

                {/* 兜底挂起的待审批卡 */}
                {orphanPendingApproval && (
                  <ApprovalInlineCard
                    approval={{
                      id: orphanPendingApproval.approval_id || orphanPendingApproval.id,
                      toolName: orphanPendingApproval.tool_name || orphanPendingApproval.tool || 'tool',
                      ruleName: orphanPendingApproval.rule_name || '',
                      reason: orphanPendingApproval.reason,
                      note: orphanPendingApproval.note,
                      args: orphanPendingApproval.args,
                      status: orphanPendingApproval.status,
                      ts: orphanPendingApproval.created_at,
                    }}
                    busyId={approvalBusyId}
                    canDecide={Boolean(pendingApprovalId) && pendingApprovalId === approvalIdOf(orphanPendingApproval)}
                    onDecision={(id, decision) => void handleApprovalDecision(id, decision)}
                  />
                )}

                {/* 会话级异常提示 */}
                {sessionError && !isBusy && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-rose-200/90 bg-rose-50/80 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/35 dark:text-rose-200">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{t('会话最近错误', 'Latest session error')}</span>
                        <CopyButton text={sessionError} label={t('复制', 'Copy')} />
                      </div>
                      <div className="stream-scroller mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] font-mono text-[11.5px] leading-5 opacity-90">
                        {sessionError}
                      </div>
                    </div>
                  </div>
                )}

                {/* 长耗时工具实时日志尾部窗口 */}
                {activeStatus === 'running' && activeToolTail && activeToolTail.lines.length > 0 && (
                  <div className="min-w-0">
                    <ToolLiveTailBox
                      tail={activeToolTail}
                      collapsed={Boolean(activeSessionId && toolTailCollapsedBySession[activeSessionId])}
                      onToggleCollapse={handleToggleToolTailCollapseStable}
                    />
                  </div>
                )}

                {/* 真压缩执行中提示条 */}
                {compacting && (
                  <div className="flex items-center justify-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--accent-text)]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>
                      {t('正在归档旧历史并原地裁剪 LLM 上下文窗口…', 'Archiving older turns and compacting LLM context window...')}
                    </span>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>
            )}
          </div>
          {!isWelcomeEmpty && (userScrolledUp || (!isCompactMobile && userTurnBlockIndices.length >= 2)) && (
            <div className="anim-pop-up absolute right-2.5 bottom-2.5 z-20 flex items-center gap-1.5 sm:right-5 sm:bottom-3">
              {userTurnBlockIndices.length >= 2 && (
                <div className="inline-flex items-center overflow-hidden rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 shadow-md backdrop-blur-xs">
                  <button
                    type="button"
                    onClick={() => jumpUserTurn('prev')}
                    title={t('跳到上一条我的提问', 'Previous user turn')}
                    aria-label={t('跳到上一条我的提问', 'Previous user turn')}
                    className="inline-flex h-7 w-7 items-center justify-center text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <span className="h-3.5 w-px bg-[var(--border-hairline)]" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={() => jumpUserTurn('next')}
                    title={t('跳到下一条我的提问', 'Next user turn')}
                    aria-label={t('跳到下一条我的提问', 'Next user turn')}
                    className="inline-flex h-7 w-7 items-center justify-center text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
              {userScrolledUp && (
                <button
                  type="button"
                  onClick={() => {
                    stickBottomRef.current = true;
                    scrollToBottom(false);
                  }}
                  title={t('回到底部', 'Jump to bottom')}
                  aria-label={t('回到底部', 'Jump to bottom')}
                  className="inline-flex h-7 items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 px-2.5 text-[11px] font-medium text-[var(--text-primary)] shadow-md backdrop-blur-xs transition-colors hover:bg-[var(--bg-muted)] cursor-pointer"
                >
                  {(isBusy || hasLiveStream) && (
                    <span className="relative flex h-1.5 w-1.5 shrink-0" aria-hidden="true">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-sky-400 opacity-75" />
                      <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-sky-500" />
                    </span>
                  )}
                  <ArrowDown className="h-3.5 w-3.5" />
                  <span>{t('回到底部', 'Bottom')}</span>
                </button>
              )}
            </div>
          )}
          </div>

          {/* ARTEX 极简单行输入条 + 外部 24px 无框遥测/模型元信息条（支持 Ctrl+V 粘图/接力单与整卡拖拽文件） */}
          <div className="shrink-0 border-t border-zinc-200/80 px-2 pt-1.5 pb-safe sm:px-4 sm:pt-2.5 dark:border-zinc-800/80">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".har,.json,.txt,.log,.md,.csv,.py,.html,.png,.jpg,.jpeg,.webp,.gif"
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files || []);
                e.target.value = '';
                const pendingConvert = pendingPathConvertRef.current;
                pendingPathConvertRef.current = null;
                if (files.length === 0) return;
                void handleUploadAttachment(files, undefined, (uploadedSid, uploadedSourceNames) => {
                  if (!pendingConvert) return;
                  if (!matchesConvertedLocalFile(uploadedSourceNames, pendingConvert.basename)) {
                    return;
                  }
                  const targetKey =
                    pendingConvert.key === NEW_SESSION_DRAFT_KEY ? uploadedSid : pendingConvert.key;
                  if (deletedSessionIdsRef.current.has(targetKey)) return;
                  const curDraftText = composerBySessionRef.current[targetKey] || '';
                  const wouldStrip = stripLocalPathFromText(curDraftText, pendingConvert.path) !== curDraftText;
                  if (!wouldStrip) return;
                  setComposerText((curr) => stripLocalPathFromText(curr, pendingConvert.path), targetKey);
                  setPastedLocalPath((cur) => (cur?.path === pendingConvert.path ? null : cur));
                  setDismissedPathHint(pendingConvert.path);
                });
              }}
            />

            {autofixBanner && (
              <div className="mb-2 flex items-center justify-between gap-2.5 rounded-lg border border-violet-200/90 bg-violet-50/80 px-2.5 py-1.5 text-xs dark:border-violet-800/70 dark:bg-violet-950/35">
                <div className="flex min-w-0 items-center gap-2">
                  {autofixBanner.screenshotUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewShot({
                          url: autofixBanner.screenshotUrl!,
                          title: isEn
                            ? `Blackbox screenshot · ${autofixBanner.project}`
                            : `黑匣子截图 · ${autofixBanner.project}`,
                        })
                      }
                      title={t('点击放大黑匣子现场截图', 'Click to inspect blackbox screenshot')}
                      className="shrink-0 overflow-hidden rounded border border-violet-300/80 dark:border-violet-700 cursor-pointer"
                    >
                      <SessionImage
                        src={autofixBanner.screenshotUrl}
                        alt={autofixBanner.errorDir}
                        className="h-8 w-14 object-cover object-top"
                      />
                    </button>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Badge tone="violet">{t('黑匣子自动修站', 'Blackbox Auto-Fix')}</Badge>
                      <span className="truncate font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                        {autofixBanner.project}
                      </span>
                      <span className="hidden truncate font-mono text-[10px] text-zinc-500 sm:inline">
                        {autofixBanner.errorDir}
                      </span>
                    </div>
                    <div className="truncate text-[11px] text-violet-900/80 dark:text-violet-200/80">
                      {autofixBanner.reason ||
                        t(
                          '已自动带入黑匣子目录与报错上下文，确认后一键发送即可开始修站',
                          'Blackbox folder and failure context loaded; send to start auto-fixing'
                        )}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAutofixBanner(null)}
                  title={t('清除黑匣子上下文提示', 'Dismiss blackbox context banner')}
                  className="shrink-0 rounded p-1 text-zinc-400 hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {savedDrafts.length > 0 && (
              <div className="mb-2 flex min-w-0 items-center gap-2 text-xs" role="status">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span className="shrink-0 font-medium">{t('未发送', 'Unsent')} ({savedDrafts.length})</span>
                <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">
                  {savedDrafts[0].text.trim() || savedDrafts[0].uploads[0]?.name}
                </span>
                <button
                  type="button"
                  className="inline-flex shrink-0 items-center gap-1 px-1 py-1 text-[var(--accent-solid)] disabled:opacity-50"
                  onClick={restoreSavedDraft}
                  disabled={sending || uploadingHere}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {canSwapDraft ? t('切换草稿', 'Swap drafts') : t('恢复草稿', 'Restore draft')}
                </button>
              </div>
            )}
            {pendingUploads.length > 0 && (
              <>
              {isAwaitingApproval && (
                <div className="mb-1.5 flex items-center gap-1.5 rounded-lg border border-amber-300/75 bg-amber-50/80 px-2.5 py-1 text-[11px] text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/35 dark:text-amber-200">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                  <span>
                    {t(
                      '当前等待审批：「拒绝并改向」仅发送文字意见，暂存附件将保留至审批结束后发送。',
                      'Awaiting approval: "Reject & Redirect" sends text feedback only; staged attachments remain queued until after approval.'
                    )}
                  </span>
                </div>
              )}
              <div className="mb-2 flex flex-wrap items-end gap-2">
                {pendingUploads.map((file) => {
                  const isImg = isImageUpload(file);
                  const imgSrc = isImg
                    ? uploadPreviews[file.path] ||
                      file.url ||
                      buildSessionFileUrl(activeSessionId, file.subpath || `uploads/${file.name}`)
                    : '';
                  if (isImg && imgSrc) {
                    return (
                      <div
                        key={file.path}
                        title={`${file.name} (${formatFileSize(file.size_bytes)})`}
                        className="group/thumb relative h-14 w-14 shrink-0 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xs"
                      >
                        <button
                          type="button"
                          onClick={() => setPreviewShot({ url: imgSrc, title: file.name })}
                          title={t(`点击放大预览：${file.name}`, `Click to preview: ${file.name}`)}
                          aria-label={t(`预览图片 ${file.name}`, `Preview image ${file.name}`)}
                          className="block h-full w-full overflow-hidden rounded-[7px] focus:outline-none cursor-pointer"
                        >
                          <SessionImage
                            src={imgSrc}
                            alt={file.name}
                            className="h-full w-full object-cover transition-opacity group-hover/thumb:opacity-90"
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveAttachment(file.path)}
                          title={t('移除图片', 'Remove image')}
                          aria-label={isEn ? `Remove image ${file.name}` : `移除图片 ${file.name}`}
                          className="absolute -top-1.5 -right-1.5 inline-flex h-4.5 w-4.5 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-zinc-900/85 text-white shadow-xs transition-colors hover:bg-rose-600 focus:outline-none cursor-pointer"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    );
                  }
                  return (
                    <span
                      key={file.path}
                      title={file.path}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-zinc-200/90 bg-zinc-50 px-2 py-1 text-[11px] text-zinc-700 dark:border-zinc-700/80 dark:bg-zinc-800/80 dark:text-zinc-200"
                    >
                      <Paperclip className="h-3 w-3 shrink-0 text-[var(--accent-text)]" />
                      {isMother ? <button
                        type="button"
                        onClick={() => {
                          const sid = activeSessionIdRef.current || activeSessionId;
                          handlePreviewSessionFile(sid, file.subpath || `uploads/${file.name}`, file.name);
                        }}
                        title={t(`点击预览：${file.path}`, `Click to preview: ${file.path}`)}
                        className="max-w-[180px] truncate font-medium hover:underline cursor-pointer"
                      >
                        {file.name}
                      </button> : <span className="max-w-[180px] truncate font-medium">{file.name}</span>}
                      <span className="shrink-0 font-mono text-[10px] tabular-nums text-zinc-400">
                        {formatFileSize(file.size_bytes)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveAttachment(file.path)}
                        title={t('移除附件', 'Remove attachment')}
                        aria-label={isEn ? `Remove attachment ${file.name}` : `移除附件 ${file.name}`}
                        className="ml-0.5 rounded p-0.5 text-zinc-400 transition-colors hover:bg-zinc-200/70 hover:text-zinc-800 focus:outline-none dark:hover:bg-zinc-700 dark:hover:text-zinc-100 cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
              </>
            )}

            {queuedMessages.length > 0 && (
              <div
                aria-label={t('待执行队列', 'Pending queue')}
                className="mb-2 overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-mantle)]/90"
              >
                <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)]/70 px-2.5 py-1 text-[11px]">
                  <span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-[var(--text-secondary)]">
                    <Clock className="h-3 w-3 text-[var(--accent-text)]" />
                    <span>{t('待执行队列', 'Queued')}</span>
                    <span className="rounded-full bg-[var(--accent-soft)] px-1.5 font-mono text-[10px] font-semibold tabular-nums text-[var(--accent-text)]">
                      {queuedMessages.length}
                    </span>
                  </span>
                  <span className="truncate text-[10.5px] text-[var(--text-muted)]">
                    {isBusy
                      ? t('当前轮次完成后按顺序自动执行', 'Runs automatically in order after the current turn')
                      : t('上次任务已暂停/结束，可点「立即发」执行或移除', 'Previous run ended — click Send now or remove')}
                  </span>
                </div>
                <div className="stream-scroller max-h-[124px] divide-y divide-[var(--border-hairline)]/60 overflow-y-auto">
                  {queuedMessages.map((item, idx) => {
                    const itemBusy = queueActionId === item.id;
                    const qImgCount = Array.isArray(item.images) ? item.images.length : 0;
                    const qText = (item.content || '').replace(/\s+/g, ' ').trim();
                    const qFallback =
                      qImgCount > 0
                        ? isEn
                          ? `[${qImgCount} image${qImgCount > 1 ? 's' : ''}]`
                          : `[${qImgCount} 张图片]`
                        : '';
                    return (
                      <div
                        key={item.id}
                        className="group flex items-center gap-2 px-2.5 py-1.5 text-xs transition-colors hover:bg-[var(--bg-muted)]/45"
                      >
                        <span className="w-5 shrink-0 font-mono text-[10.5px] font-semibold tabular-nums text-[var(--text-muted)]">
                          #{idx + 1}
                        </span>
                        {qImgCount > 0 && (
                          <span
                            title={isEn ? `${qImgCount} image attachment(s)` : `含 ${qImgCount} 张图片`}
                            className="inline-flex shrink-0 items-center gap-0.5 rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-[var(--accent-text)]"
                          >
                            <ImageIcon className="h-2.5 w-2.5 shrink-0" />
                            <span>{qImgCount}</span>
                          </span>
                        )}
                        <span
                          title={qText || qFallback}
                          className="min-w-0 flex-1 truncate text-[12px] text-[var(--text-primary)]"
                        >
                          {qText || qFallback}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={Boolean(queueActionId)}
                            onClick={() => void handlePromoteQueuedMessage(item.id)}
                            title={
                              isBusy
                                ? t('立刻转为插队指令，在当前工具步骤结束后注入', 'Promote to steer; injects after the current tool step')
                                : t('立即开始执行这条排队提示词', 'Run this queued prompt immediately')
                            }
                            className="inline-flex h-6 items-center gap-1 rounded-md border border-amber-400/50 bg-amber-500/10 px-2 text-[11px] font-medium text-amber-700 transition-colors hover:bg-amber-500/20 disabled:pointer-events-none disabled:opacity-45 dark:border-amber-500/40 dark:text-amber-300 cursor-pointer"
                          >
                            {itemBusy ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <CornerDownRight className="h-3 w-3" />
                            )}
                            <span>{isBusy ? t('插队', 'Steer') : t('立即发', 'Send now')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(queueActionId)}
                            onClick={() => void handleRemoveQueuedMessage(item.id)}
                            title={t('从队列移除', 'Remove from queue')}
                            aria-label={isEn ? `Remove queued item #${idx + 1}` : `从队列移除第 ${idx + 1} 条消息`}
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-rose-600 disabled:pointer-events-none disabled:opacity-45 dark:hover:text-rose-400 cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 步数上限 / 防死循环熔断场景一键续跑横幅 */}
            {showResumeBanner && resumeBanner && (
              <div
                data-resume-banner={resumeBanner.kind}
                className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-mantle)] px-2.5 py-1.5 text-xs"
              >
                <div className="flex min-w-0 items-center gap-1.5 text-[var(--text-primary)]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                  <span className="truncate font-medium">
                    {isEn ? resumeBanner.titleEn : resumeBanner.titleZh}
                  </span>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {resumeBanner.actions.map((act) => (
                    <button
                      key={act.id}
                      type="button"
                      disabled={sending || uploadingHere || compacting}
                      onClick={() => void handleResumeAction(act)}
                      className="inline-flex h-6.5 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)] disabled:opacity-45 cursor-pointer"
                    >
                      <span>{isEn ? act.labelEn : act.labelZh}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setDismissedResumeKeys((prev) => ({ ...prev, [resumeBannerKey]: true }))}
                    aria-label={t('关闭续跑提示', 'Dismiss resume banner')}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* 本机文件路径粘贴提示条 */}
            {showLocalPathHint && localPathHint && (
              <div
                data-local-path-hint="true"
                className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-2.5 py-1 text-[11px]"
              >
                <div className="flex min-w-0 items-center gap-1.5 text-[var(--text-secondary)]">
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />
                  <span className="truncate">
                    {isEn
                      ? `Detected local path ${localPathHint.basename}`
                      : `检测到本机路径 ${localPathHint.basename}`}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={uploadingAttachment || sending}
                    onClick={handleConvertLocalPathToAttachment}
                    className="inline-flex h-6 items-center rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)] disabled:opacity-45 cursor-pointer"
                  >
                    {t('转为附件', 'Attach file')}
                  </button>
                  <button
                    type="button"
                    onClick={handleApplyLocalPathHint}
                    className="inline-flex h-6 items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {t('让 AI 读取此文件', 'Ask AI to read file')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDismissedPathHint(localPathHint.path);
                      setPastedLocalPath(null);
                    }}
                    aria-label={t('忽略路径提示', 'Dismiss path hint')}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              </div>
            )}

            {/* 单行高频快捷指令条（运行中自动收起释放手机阅读高度；空闲横滑带右缘淡出） */}
            {!isBusy && !isWaitingApprovalStatus && !isWelcomeEmpty && (
              <div
                data-quick-commands="true"
                className="mb-1.5 flex items-center gap-1.5 overflow-x-auto pr-5 no-scrollbar [mask-image:linear-gradient(to_right,black_calc(100%-22px),transparent)] sm:pr-0 sm:[mask-image:none]"
              >
                {QUICK_COMMAND_PRESETS.map((preset) => {
                  const disabled =
                    isWaitingApprovalStatus ||
                    (preset.action === 'compact'
                      ? !activeSessionId || isBusy || compacting || Boolean(historyEdit)
                      : sending || uploadingHere);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => handleQuickCommand(preset)}
                      className="inline-flex h-6.5 shrink-0 items-center whitespace-nowrap rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] disabled:pointer-events-none disabled:opacity-45 cursor-pointer"
                    >
                      {isEn ? preset.labelEn : preset.labelZh}
                    </button>
                  );
                })}
              </div>
            )}

            {/* 单行极简输入框 + 向上弹出斜杠快捷命令面板（Portal z-[75] 不被镂空遮挡） + 底部模型切换栏 */}
            <div data-tour="agent-composer">
            <div ref={composerAnchorRef} className="relative">
              {visibleSlashOpen &&
                typeof document !== 'undefined' &&
                createPortal(
                <div
                  role="listbox"
                  aria-label={t('斜杠快捷命令', 'Slash commands')}
                  style={{
                    left: slashPos.left,
                    bottom: slashPos.bottom,
                    width: slashPos.width,
                  }}
                  className="anim-pop-up fixed z-[75] max-w-[calc(100vw-16px)] overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xl"
                >
                  <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-3 py-1.5 text-[11px]">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                      <Sparkles className="h-3 w-3 text-[var(--accent-text)]" />
                      <span>{t('快捷斜杠命令', 'Slash commands')}</span>
                      {slashMatchState.query && (
                        <span className="font-mono text-[10.5px] text-[var(--text-muted)]">/{slashMatchState.query}</span>
                      )}
                    </span>
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">
                      {t('↑↓ 选择 · Tab 补全 · Enter 执行 · Esc 关闭', '↑↓ Select · Tab Complete · Enter Run · Esc Close')}
                    </span>
                  </div>

                  <div
                    style={{ maxHeight: slashPos.maxHeight }}
                    className="stream-scroller overflow-y-auto p-1.5"
                  >
                    {(slashMatchState.query
                      ? [
                          {
                            key: 'ranked',
                            title: isEn
                              ? `Matches (${visibleSlashItems.length})`
                              : `匹配结果 (${visibleSlashItems.length})`,
                            entries: visibleSlashItems.map((item, globalIdx) => ({ item, globalIdx })),
                          },
                        ]
                      : (['common', 'mother'] as const).map((groupKey) => ({
                          key: groupKey,
                          title:
                            groupKey === 'common'
                              ? t('常用会话', 'Session commands')
                              : t('母港专属工作流', 'Flagship workflows'),
                          entries: visibleSlashItems
                            .map((item, globalIdx) => ({ item, globalIdx }))
                            .filter(({ item }) => item.group === groupKey),
                        }))
                    ).map((section, secIdx) => {
                      if (section.entries.length === 0) return null;
                      return (
                        <div key={section.key} className={cn(secIdx > 0 && 'mt-1.5')}>
                          <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-zinc-400 dark:text-zinc-500">
                            {section.title}
                          </div>
                          <div className="space-y-0.5">
                            {section.entries.map(({ item, globalIdx }) => {
                              const Icon = item.icon;
                              const highlighted = globalIdx === slashActiveIdx;
                              const itemArgHint = isEn ? item.argHintEn : item.argHintZh;
                              const itemTitle = isEn ? item.titleEn : item.titleZh;
                              const itemDesc = isEn ? item.descriptionEn : item.descriptionZh;
                              return (
                                <button
                                  key={item.name}
                                  ref={(el) => {
                                    slashItemRefs.current[globalIdx] = el;
                                  }}
                                  type="button"
                                  role="option"
                                  aria-selected={highlighted}
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    handlePickSlashCommand(item);
                                  }}
                                  onMouseEnter={() => setSlashActiveIdx(globalIdx)}
                                  className={cn(
                                    'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors cursor-pointer',
                                    highlighted
                                      ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-muted)]/60'
                                  )}
                                >
                                  <span
                                    className={cn(
                                      'flex h-6 w-6 shrink-0 items-center justify-center rounded-md border',
                                      highlighted
                                        ? 'border-[var(--accent-border)]/45 bg-[var(--accent-soft)] text-[var(--accent-text)]'
                                        : 'border-[var(--border-hairline)] bg-[var(--bg-mantle)] text-[var(--text-secondary)]'
                                    )}
                                  >
                                    <Icon className="h-3.5 w-3.5" />
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-mono text-xs font-semibold">/{item.name}</span>
                                      {itemArgHint && (
                                        <span className="font-mono text-[10.5px] opacity-60">{itemArgHint}</span>
                                      )}
                                      <span
                                        className={cn(
                                          'text-[11px] font-medium',
                                          highlighted ? 'text-[var(--accent-text)]' : 'text-[var(--text-secondary)]'
                                        )}
                                      >
                                        · {itemTitle}
                                      </span>
                                    </div>
                                    <div
                                      className={cn(
                                        'truncate text-[11px] leading-4',
                                        highlighted ? 'text-[var(--text-secondary)]' : 'text-[var(--text-muted)]'
                                      )}
                                    >
                                      {itemDesc}
                                    </div>
                                  </div>
                                  <span
                                    className={cn(
                                      'shrink-0 rounded px-1.5 py-0.5 text-[10px]',
                                      highlighted
                                        ? 'bg-[var(--bg-muted)] text-[var(--accent-text)]'
                                        : 'bg-[var(--bg-mantle)] text-[var(--text-muted)]'
                                    )}
                                  >
                                    {item.mode === 'immediate' ? t('直跑', 'Run') : t('填参', 'Arg')}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>,
                document.body
              )}

              <div
                className={cn(
                  'flex flex-wrap items-end gap-2 rounded-xl border bg-[var(--bg-mantle)] px-2 py-1.5 shadow-xs transition-colors sm:flex-nowrap',
                  composerDragOver
                    ? 'border-[var(--accent-border)] ring-2 ring-[var(--accent-border)]/20'
                    : isBusy
                      ? 'border-amber-300/85 focus-within:border-amber-400 focus-within:ring-2 focus-within:ring-amber-500/15 dark:border-amber-800/70 dark:focus-within:border-amber-600 dark:focus-within:ring-amber-400/15'
                      : 'border-[var(--border-hairline)] focus-within:border-[var(--accent-border)] focus-within:ring-2 focus-within:ring-[var(--accent-border)]/12'
                )}
              >
              <button
                type="button"
                disabled={uploadingAttachment || sending}
                onClick={() => {
                  pendingPathConvertRef.current = null;
                  fileInputRef.current?.click();
                }}
                title={t('上传图片 / HAR / 日志附件（也支持 Ctrl+V 贴图或拖拽）', 'Upload image / HAR / log attachment (or paste/drop)')}
                aria-label={t('上传图片 / HAR / 日志附件', 'Upload attachment')}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 focus:outline-none disabled:pointer-events-none disabled:opacity-45 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
              >
                {uploadingAttachment ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Paperclip className="h-4 w-4" />
                )}
              </button>

              <InstantTooltip
                side="top"
                className="shrink-0"
                label={
                  goalModeArmed
                    ? t('关闭目标直通模式', 'Disable goal mode')
                    : t('开启目标直通模式', 'Enable goal mode')
                }
              >
                <button
                  type="button"
                  aria-pressed={goalModeArmed}
                  aria-label={t('切换目标直通模式 (/goal)', 'Toggle Goal mode (/goal)')}
                  onClick={() => setGoalModeArmed((v) => !v)}
                  className={cn(
                    'inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2 text-[11.5px] font-medium transition-colors cursor-pointer',
                    goalModeArmed
                      ? 'border-violet-400/70 bg-violet-500/15 text-violet-700 dark:border-violet-500/60 dark:bg-violet-500/20 dark:text-violet-300'
                      : 'border-transparent text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
                  )}
                >
                  <Target className="h-3.5 w-3.5 shrink-0" />
                  <span className={cn('hidden', btwOpen ? 'xl:inline' : 'sm:inline')}>
                    {goalModeArmed ? t('目标直通 ON', 'Goal ON') : t('目标直通', 'Goal')}
                  </span>
                </button>
              </InstantTooltip>

              <InstantTooltip
                side="top"
                className="shrink-0"
                label={
                  activePermissionMode === 'full_access'
                    ? t(
                        '当前为完全权限模式（自动放行需审批工具，点击切回默认确认）',
                        'Full Access ON (auto-approves ask tools; click for Standard)'
                      )
                    : t(
                        '当前为默认确认模式（高危工具需确认，点击开启本会话完全权限）',
                        'Standard mode (asks before sensitive tools; click for Full Access)'
                      )
                }
              >
                <button
                  type="button"
                  disabled={togglingPermissionMode}
                  aria-pressed={activePermissionMode === 'full_access'}
                  aria-label={
                    activePermissionMode === 'full_access'
                      ? t('切回默认确认模式', 'Switch to Standard permission mode')
                      : t('开启完全权限模式', 'Enable Full Access permission mode')
                  }
                  onClick={() => void handleTogglePermissionMode()}
                  className={cn(
                    'inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2 text-[11.5px] font-medium transition-colors disabled:opacity-50 cursor-pointer',
                    activePermissionMode === 'full_access'
                      ? 'border-amber-400/70 bg-amber-500/15 text-amber-700 dark:border-amber-500/60 dark:bg-amber-500/20 dark:text-amber-300'
                      : 'border-transparent text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
                  )}
                >
                  {togglingPermissionMode ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  ) : activePermissionMode === 'full_access' ? (
                    <Unlock className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <Shield className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className={cn('hidden', btwOpen ? 'xl:inline' : 'sm:inline')}>
                    {activePermissionMode === 'full_access'
                      ? t('完全权限 ON', 'Full Access')
                      : t('默认确认', 'Standard')}
                  </span>
                </button>
              </InstantTooltip>

              <div className="order-first grid min-w-0 w-full basis-full sm:order-none sm:w-0 sm:basis-0 sm:flex-1">
                <div
                  aria-hidden="true"
                  className={cn(
                    'invisible pointer-events-none col-start-1 row-start-1 min-h-[28px] max-h-[136px] min-w-0 px-1 py-0.5 font-sans text-[16px] leading-5 whitespace-pre-wrap break-words [overflow-wrap:anywhere] sm:min-h-[32px] sm:px-0 sm:py-1 sm:text-[13.5px] sm:leading-6',
                    composerText ? 'overflow-y-auto' : 'overflow-hidden'
                  )}
                >
                  {composerText ? `${composerText}\u200b` : '\u200b'}
                </div>
                <textarea
                  ref={composerRef}
                  rows={1}
                  value={composerText}
                  onChange={(e) => {
                    setComposerText(e.target.value);
                    if (slashDismissed) setSlashDismissed(false);
                  }}
                  onPaste={handlePasteAttachment}
                  onKeyDown={(e) => {
                    if (
                      visibleSlashOpen &&
                      visibleSlashItems.length > 0 &&
                      !e.nativeEvent.isComposing &&
                      e.keyCode !== 229
                    ) {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        const next = (slashActiveIdx + 1) % visibleSlashItems.length;
                        setSlashActiveIdx(next);
                        slashItemRefs.current[next]?.scrollIntoView({ block: 'nearest' });
                        return;
                      }
                      if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        const next = (slashActiveIdx - 1 + visibleSlashItems.length) % visibleSlashItems.length;
                        setSlashActiveIdx(next);
                        slashItemRefs.current[next]?.scrollIntoView({ block: 'nearest' });
                        return;
                      }
                      if (e.key === 'Tab') {
                        e.preventDefault();
                        const picked = visibleSlashItems[slashActiveIdx] || visibleSlashItems[0];
                        if (picked) handlePickSlashCommand(picked, true);
                        return;
                      }
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        setSlashDismissed(true);
                        return;
                      }
                      if (isImeSafeEnter(e)) {
                        e.preventDefault();
                        const picked = visibleSlashItems[slashActiveIdx] || visibleSlashItems[0];
                        if (picked) {
                          handlePickSlashCommand(picked);
                          return;
                        }
                      }
                    }
                    if (isImeSafeEnter(e)) {
                      e.preventDefault();
                      const altMode =
                        isBusy && (e.ctrlKey || e.metaKey || e.altKey)
                          ? busySendMode === 'queue'
                            ? 'steer'
                            : 'queue'
                          : undefined;
                      void handleComposerSubmit(altMode);
                    }
                  }}
                  placeholder={
                    isCompactMobile
                      ? isAwaitingApproval
                        ? t('待审批：输入意见拒绝并改向…', 'Awaiting approval: type note to redirect...')
                        : isBusy
                          ? busySendMode === 'queue'
                            ? t('运行中：输入排队指令…', 'Running: type message to queue...')
                            : t('运行中：输入插队改方向…', 'Running: type message to steer...')
                          : t('发消息或输 /…', 'Message or /...')
                      : isAwaitingApproval
                        ? t(
                            '等待审批：输入意见按 Enter 拒绝并改向…',
                            'Awaiting approval: type note & Enter to redirect...'
                          )
                        : isBusy
                          ? busySendMode === 'queue'
                            ? t(
                                '运行中：Enter 排队，Ctrl+Enter 插队（支持 /btw、贴图）…',
                                'Running: Enter queue, Ctrl+Enter steer (/btw & paste)...'
                              )
                            : t(
                                '运行中：Enter 插队，Ctrl+Enter 排队（支持 /btw、贴图）…',
                                'Running: Enter steer, Ctrl+Enter queue (/btw & paste)...'
                              )
                          : t(
                              '输入任务、目标网址或 / 命令（Enter 发送，Ctrl+V 贴图）…',
                              'Describe a task, URL, or / command (Enter to send)...'
                            )
                  }
                  className={cn(
                    'col-start-1 row-start-1 h-full min-h-[28px] max-h-[136px] min-w-0 w-full resize-none border-0 bg-transparent px-1 py-0.5 font-sans text-[16px] leading-5 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-zinc-900 placeholder:text-zinc-400 focus:outline-none sm:min-h-[32px] sm:px-0 sm:py-1 sm:text-[13.5px] sm:leading-6 dark:text-zinc-100 dark:placeholder:text-zinc-500',
                    composerText ? 'overflow-y-auto' : 'overflow-y-hidden'
                  )}
                />
              </div>

              <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:ml-0">
                {!isBusy ? (
                  <button
                    type="button"
                    disabled={sending || uploadingHere || (!composerText.trim() && pendingUploads.length === 0)}
                    onClick={() => void handleSendComposer()}
                    title={t('发送消息 (Enter)', 'Send message (Enter)')}
                    aria-label={t('发送消息', 'Send message')}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-solid)] text-[var(--accent-fg)] shadow-xs transition-colors hover:bg-[var(--accent-solid-hover)] disabled:pointer-events-none disabled:opacity-40 cursor-pointer"
                  >
                    {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}
                  </button>
                ) : isAwaitingApproval ? (
                  <>
                    <button
                      type="button"
                      disabled={stopping}
                      onClick={() => void handleStopSession()}
                      title={t('停止本次执行', 'Stop current run')}
                      aria-label={t('停止本次执行', 'Stop current run')}
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rose-500/35 bg-rose-500/12 text-rose-600 transition-colors hover:bg-rose-500/20 disabled:pointer-events-none disabled:opacity-50 dark:text-rose-400 cursor-pointer"
                    >
                      {stopping ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Square className="h-3 w-3 fill-current" />}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(approvalBusyId) || sending || uploadingHere || !composerText.trim()}
                      onClick={() => void handleComposerSubmit()}
                      title={t('拒绝本次待审批调用并把输入框意见反馈给 Agent 改向重做', 'Reject pending approval and redirect with your note')}
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-amber-500 px-2.5 text-xs font-medium text-white shadow-xs transition-colors hover:bg-amber-600 disabled:pointer-events-none disabled:opacity-45 dark:bg-amber-400 dark:text-zinc-950 dark:hover:bg-amber-300 cursor-pointer"
                    >
                      {approvalBusyId ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CornerDownRight className="h-3.5 w-3.5" />
                      )}
                      <span>{t('拒绝并改向', 'Reject & Redirect')}</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={stopping}
                      onClick={() => void handleStopSession()}
                      title={t('停止本次执行', 'Stop current run')}
                      aria-label={t('停止本次执行', 'Stop current run')}
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rose-500/35 bg-rose-500/12 text-rose-600 transition-colors hover:bg-rose-500/20 disabled:pointer-events-none disabled:opacity-50 dark:text-rose-400 cursor-pointer"
                    >
                      {stopping ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Square className="h-3 w-3 fill-current" />}
                    </button>
                    <button
                      type="button"
                      disabled={sending || uploadingHere || (!composerText.trim() && pendingUploads.length === 0)}
                      onClick={() => {
                        setBusySendMode('queue');
                        void handleSendComposer(undefined, 'queue');
                      }}
                      title={
                        busySendMode === 'queue'
                          ? t(
                              '排队发送 (Enter)：等当前轮次完成后自动按顺序执行；Ctrl+Enter 可直接插队',
                              'Queue (Enter): run automatically after current turn; Ctrl+Enter to steer'
                            )
                          : t(
                              '排队发送：等当前轮次完成后自动按顺序执行（点击后设为 Enter 默认）',
                              'Queue: run after current turn (sets Enter default to Queue)'
                            )
                      }
                      aria-label={t('排队发送', 'Queue message')}
                      className={cn(
                        'inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-medium transition-colors disabled:pointer-events-none disabled:opacity-40 cursor-pointer',
                        busySendMode === 'queue'
                          ? 'bg-[var(--accent-solid)] text-[var(--accent-fg)] shadow-xs hover:bg-[var(--accent-solid-hover)]'
                          : 'border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]'
                      )}
                    >
                      {sending && busySendMode === 'queue' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Clock className="h-3.5 w-3.5" />
                      )}
                      <span>{t('排队', 'Queue')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={sending || uploadingHere || (!composerText.trim() && pendingUploads.length === 0)}
                      onClick={() => {
                        setBusySendMode('steer');
                        void handleSendComposer(undefined, 'steer');
                      }}
                      title={
                        busySendMode === 'steer'
                          ? t(
                              '插队发送 (Enter)：当前工具步骤结束后立刻注入（原「纠偏」）；Ctrl+Enter 可改为排队',
                              'Steer (Enter): inject immediately after current tool step; Ctrl+Enter to queue'
                            )
                          : t(
                              '插队发送：当前工具步骤结束后立刻注入（原「纠偏」，点击后设为 Enter 默认）',
                              'Steer: inject after current tool step (sets Enter default to Steer)'
                            )
                      }
                      aria-label={t('插队发送', 'Steer message')}
                      className={cn(
                        'inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-medium transition-colors disabled:pointer-events-none disabled:opacity-40 cursor-pointer',
                        busySendMode === 'steer'
                          ? 'bg-amber-500 text-white shadow-xs hover:bg-amber-600 dark:bg-amber-400 dark:text-zinc-950 dark:hover:bg-amber-300'
                          : 'border border-amber-400/55 bg-amber-500/10 text-amber-700 hover:bg-amber-500/18 dark:border-amber-500/45 dark:text-amber-300 dark:hover:bg-amber-500/20'
                      )}
                    >
                      {sending && busySendMode === 'steer' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CornerDownRight className="h-3.5 w-3.5" />
                      )}
                      <span>{t('插队', 'Steer')}</span>
                    </button>
                  </>
                )}
              </div>
              </div>
            </div>

            {/* 外部固定 24px 无框元信息条：桌面端展示渠道+模型+思考+遥测；手机端收为「模型(内含渠道)+思考图标 … 缓/窗遥测胶囊」零横滑 */}
            <div className="mt-1.5 flex h-6 items-center justify-between gap-1.5 overflow-hidden px-0.5 text-[11px] sm:gap-2 sm:overflow-x-auto sm:overflow-y-hidden sm:px-1 no-scrollbar">
              <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden sm:flex-initial sm:shrink-0 sm:overflow-visible">
                {profiles.length > 0 ? (
                  <>
                    <div className="hidden shrink-0 sm:block">
                      <SelectMenu
                        size="sm"
                        placement="top"
                        value={selectedProfileId || FOLLOW_GLOBAL_VALUE}
                        onChange={handleSelectSessionProfile}
                        options={profileOptions}
                        placeholder={t('选择 LLM 渠道', 'Select provider')}
                        className="max-w-[164px] shrink-0 [&>button]:h-6 [&>button]:gap-1 [&>button]:rounded-md [&>button]:border-transparent [&>button]:bg-transparent [&>button]:px-1.5 [&>button]:text-[11px] [&>button]:font-medium [&>button]:text-zinc-600 [&>button]:hover:bg-zinc-100 [&>button]:hover:text-zinc-900 dark:[&>button]:border-transparent dark:[&>button]:bg-transparent dark:[&>button]:text-zinc-300 dark:[&>button]:hover:bg-zinc-800/80 dark:[&>button]:hover:text-zinc-100"
                      />
                    </div>
                    {boundProfile && (
                      <>
                        <span className="hidden text-zinc-300 sm:inline dark:text-zinc-700">·</span>
                        <AgentModelPicker
                          profile={boundProfile}
                          selectedModel={effectiveSessionModel}
                          isSessionOverride={Boolean(selectedModelOverride)}
                          switching={switchingPinnedModel}
                          refreshing={refreshingProfileModels}
                          onSelectModel={handleSelectModelStable}
                          onResetToProfileDefault={handleResetSessionModelStable}
                          onRefreshModels={handleRefreshProfileModelsStable}
                          profileOptions={profileOptions}
                          selectedProfileId={selectedProfileId || FOLLOW_GLOBAL_VALUE}
                          onSelectProfile={handleSelectSessionProfile}
                        />
                        <AgentReasoningPicker
                          profile={boundProfile}
                          modelId={effectiveSessionModel}
                          value={selectedReasoningEffort}
                          probing={probingReasoningKey === `${boundProfile.id}::${effectiveSessionModel}`}
                          saving={savingReasoningEffort}
                          onChange={handleChangeReasoningStable}
                          onProbe={handleProbeReasoningStable}
                        />
                      </>
                    )}
                    {boundKeyStats.total > 1 && (
                      <span className="hidden shrink-0 sm:inline-flex">
                        <Badge
                          tone={boundKeyStats.resting > 0 ? 'amber' : 'emerald'}
                          className="h-5 shrink-0 px-1.5 py-0 font-mono text-[10px]"
                        >
                          <KeyRound className="h-2.5 w-2.5" />
                          <span>
                            {boundKeyStats.resting > 0
                              ? `${boundKeyStats.healthy}/${boundKeyStats.total}`
                              : `${boundKeyStats.total}K`}
                          </span>
                        </Badge>
                      </span>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => onNavigate('ai-config')}
                    className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-950/40 cursor-pointer"
                  >
                    <Cpu className="h-3 w-3" />
                    <span>{t('配置 AI 引擎 →', 'Configure AI Engine →')}</span>
                  </button>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2 font-sans text-[11px]">
                {hasSessionTelemetry && (
                  <div className="inline-flex items-center gap-1.5 tabular-nums text-zinc-400 dark:text-zinc-500">
                    <ContextWindowPopover
                      contextTokens={effectiveContextTokens}
                      contextWindowK={contextWindowK}
                      usagePct={contextUsagePct}
                      labelClass={contextLabelClass}
                      inputTokens={inputTokens}
                      outputTokens={outputTokens}
                      cacheReadTokens={cacheReadTokens}
                      cacheHitPct={sessionCacheHitPct}
                      stepsCount={stepsCount}
                      messagesCount={visibleMessages.length}
                      compacting={compacting}
                      isBusy={isBusy}
                      canCompact={Boolean(activeSessionId)}
                      onCompact={handleCompactSessionStable}
                    />
                    <span className="hidden sm:inline-flex">
                      <LiveTokSReadout
                        store={liveStreamStore}
                        lastTokS={lastTokS}
                        lastTtftMs={lastTtftMs}
                      />
                    </span>
                  </div>
                )}

                {planSteps.length > 0 && <PlanTodoPopover steps={planSteps} />}
              </div>
            </div>
            </div>
          </div>
        </Card>

        {/* 右侧可折叠 /btw 旁路提问分栏（2xl 超宽屏并排，常规屏通过 Portal 悬浮于顶栏之上不遮挡关闭按钮） */}
        {btwMounted && (() => {
          const btwLiveTtftMs =
            btwStreaming && btwStreaming.firstDeltaAt !== null
              ? Math.max(1, btwStreaming.firstDeltaAt - btwStreaming.startedAt)
              : null;
          const btwLiveGenSec =
            btwStreaming && btwStreaming.firstDeltaAt !== null
              ? Math.max(0.08, (btwStreaming.lastUpdateAt - btwStreaming.firstDeltaAt) / 1000)
              : 0;
          const btwLiveTokS =
            btwStreaming && btwStreaming.estTokens >= 2 && btwLiveGenSec >= 0.15
              ? btwStreaming.estTokens / btwLiveGenSec
              : null;
          const btwStreamParsed = btwStreaming
            ? extractInlineThinking(btwStreaming.answer, btwStreaming.thinking, true)
            : null;
          const btwNode = (
            <div
              role={is2xl ? 'complementary' : 'dialog'}
              aria-modal={is2xl ? undefined : 'true'}
              aria-label={t('/btw 旁路提问', '/btw Side Q&A')}
              className={cn(
                is2xl
                  ? 'static inset-auto z-auto flex shrink-0'
                  : 'fixed inset-0 z-[60] flex justify-end',
                btwClosing && 'pointer-events-none'
              )}
            >
              {!is2xl && (
                <div
                  className={cn(
                    btwClosing ? 'anim-overlay-out' : 'anim-overlay',
                    'fixed inset-0 bg-zinc-950/55 backdrop-blur-[2px]'
                  )}
                  onClick={() => setBtwOpen(false)}
                />
              )}
              <div
                data-btw-drawer="true"
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!btwDragOver) setBtwDragOver(true);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setBtwDragOver(false);
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setBtwDragOver(false);
                  const files = Array.from(e.dataTransfer.files || []);
                  if (files.length > 0) void handleUploadBtwImages(files);
                }}
                className={cn(
                  btwClosing ? 'anim-sheet-out' : 'anim-sheet',
                  'relative z-10 flex h-full w-full max-w-full flex-col overflow-hidden border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xl sm:w-[360px] sm:max-w-[384px] 2xl:w-[340px] 2xl:max-w-[340px] 2xl:rounded-xl 2xl:border 2xl:shadow-none',
                  btwDragOver && 'ring-2 ring-[var(--accent-border)]'
                )}
              >
                <div className="flex items-start justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <HelpCircle className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        {t('/btw 旁路提问', '/btw Side Q&A')}
                      </span>
                      {sideQuestions.length > 0 && (
                        <Badge tone="neutral" className="font-mono text-[10px]">
                          {sideQuestions.length}
                        </Badge>
                      )}
                      {btwSending && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-text)]">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent-bar)]" />
                          {t('流式输出', 'Streaming')}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[10.5px] text-[var(--text-secondary)]">
                      {t(
                        '与主会话同权无限步数、全工具独立通道，思考与工具统一收进工具包，不污染主上下文',
                        'Unlimited-step tool-parity channel — thinking & tools folded in tool packs without polluting main context'
                      )}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {sideQuestions.length > 0 && activeSessionId && (
                      <button
                        type="button"
                        disabled={btwClearing}
                        onClick={() => void handleClearSideQuestions()}
                        title={t('清空当前会话旁路提问历史', 'Clear side Q&A history')}
                        aria-label={t('清空旁路提问历史', 'Clear side Q&A history')}
                        className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[10.5px] font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-rose-600 disabled:opacity-45 dark:hover:text-rose-400 cursor-pointer"
                      >
                        {btwClearing ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Trash2 className="h-3 w-3" />
                        )}
                        <span>{t('清空', 'Clear')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setBtwOpen(false)}
                      title={t('关闭旁路提问面板', 'Close side Q&A panel')}
                      aria-label={t('关闭旁路提问面板', 'Close side Q&A panel')}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] focus:outline-none sm:h-7 sm:w-7 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                <div
                  ref={btwScrollRef}
                  onWheel={(e) => {
                    if (e.deltaY < 0) {
                      btwStickBottomRef.current = false;
                      btwProgrammaticScrollRef.current = false;
                      if (btwSmoothTimerRef.current !== null) {
                        window.clearTimeout(btwSmoothTimerRef.current);
                        btwSmoothTimerRef.current = null;
                      }
                    }
                  }}
                  onScroll={() => {
                    const el = btwScrollRef.current;
                    if (!el) return;
                    if (btwProgrammaticScrollRef.current) {
                      btwLastScrollTopRef.current = el.scrollTop;
                      return;
                    }
                    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
                    const scrollingUp = el.scrollTop < btwLastScrollTopRef.current - 2;
                    btwLastScrollTopRef.current = el.scrollTop;
                    if (scrollingUp && distFromBottom > 12) {
                      btwStickBottomRef.current = false;
                    } else if (distFromBottom <= 16) {
                      btwStickBottomRef.current = true;
                    } else if (distFromBottom > 48) {
                      btwStickBottomRef.current = false;
                    }
                    const farFromBottom = distFromBottom > 140;
                    setBtwShowJumpBottom((prev) => (prev === farFromBottom ? prev : farFromBottom));
                  }}
                  className="stream-scroller min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-[var(--bg-surface)] p-3 [overflow-anchor:none]"
                >
                  {sideQuestions.length === 0 && !btwStreaming && !btwSending ? (
                    <div className="flex h-full flex-col items-center justify-center px-3 py-8 text-center">
                      <div className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                        <HelpCircle className="h-4 w-4" />
                      </div>
                      <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                        {t('运行中也可随时旁路追问', 'Ask side questions even while running')}
                      </div>
                      <p className="mt-1 text-[11px] leading-4.5 text-zinc-500 dark:text-zinc-400">
                        {isEn ? (
                          <>
                            Ask about probed endpoints or error traces, or send{' '}
                            <code className="font-mono">/btw your question</code> directly in the main composer.
                          </>
                        ) : (
                          <>
                            例如询问当前探测到的接口含义、报错排查思路，或在主输入框直接发送{' '}
                            <code className="font-mono">/btw 你的问题</code>。
                          </>
                        )}
                      </p>
                    </div>
                  ) : (
                    <div className="min-w-0 space-y-3">
                      {sideQuestions.map((sq, idx) => {
                        const sqParsed = extractInlineThinking(sq.answer || '', sq.thinking || '', false);
                        const sqTools = Array.isArray(sq.tools) ? (sq.tools as SideQuestionToolExt[]) : [];
                        const sqHasTools = sqTools.length > 0;
                        const sqToolPack = sqHasTools
                          ? buildBtwToolPack(String(sq.id || idx), sqTools, sqParsed.thinking)
                          : null;
                        const sqCopyText = (() => {
                          const body = sqParsed.content.trim();
                          if (body) return body;
                          const parts: string[] = [];
                          if (sqTools.length > 0) {
                            parts.push(
                              sqTools
                                .map((bt) => {
                                  const st =
                                    bt.status === 'failed' || bt.ok === false
                                      ? 'failed'
                                      : bt.status === 'running'
                                        ? 'running'
                                        : 'done';
                                  const out = (bt.output || bt.error || '').trim();
                                  return out ? `[${bt.name}] (${st})\n${out}` : `[${bt.name}] (${st})`;
                                })
                                .join('\n\n')
                            );
                          }
                          if (sqParsed.thinking) {
                            parts.push(sqParsed.thinking);
                          }
                          return parts.join('\n\n').trim() || sq.question;
                        })();
                        const sqHasCacheInfo =
                          sq.cache_hit_pct !== undefined || sq.cache_read_tokens !== undefined;
                        const hitPct = sqHasCacheInfo
                          ? computeCacheHitPct(sq.input_tokens, sq.cache_read_tokens, sq.cache_hit_pct)
                          : null;
                        const sqTtftStr =
                          typeof sq.ttft_ms === 'number' && Number.isFinite(sq.ttft_ms) && sq.ttft_ms > 0
                            ? formatDurationBrief(sq.ttft_ms)
                            : '';
                        const sqLatStr =
                          typeof sq.latency_ms === 'number' && Number.isFinite(sq.latency_ms) && sq.latency_ms > 0
                            ? formatDurationBrief(sq.latency_ms)
                            : '';
                        const sqInTok =
                          typeof sq.input_tokens === 'number' && Number.isFinite(sq.input_tokens) ? sq.input_tokens : 0;
                        const sqOutTok =
                          typeof sq.output_tokens === 'number' && Number.isFinite(sq.output_tokens) ? sq.output_tokens : 0;
                        const sqCacheRead =
                          typeof sq.cache_read_tokens === 'number' && Number.isFinite(sq.cache_read_tokens)
                            ? sq.cache_read_tokens
                            : 0;
                        const sqTokenTitle = isEn
                          ? `In ${sqInTok.toLocaleString()} · Cache read ${sqCacheRead.toLocaleString()} · Out ${sqOutTok.toLocaleString()}`
                          : `输入 ${sqInTok.toLocaleString()} · 缓存读 ${sqCacheRead.toLocaleString()} · 输出 ${sqOutTok.toLocaleString()}`;
                        const sqImages = normalizeMessageImages(sq.images, activeDetail?.id || activeSessionId) || [];
                        const isFailedSq =
                          String(sq.status || '').toLowerCase() === 'failed' ||
                          Boolean(sq.failed) ||
                          (!sqParsed.content && !sqHasTools && Boolean(sq.error));
                        return (
                          <div
                            key={sq.id || idx}
                            data-btw-failed={isFailedSq ? 'true' : undefined}
                            className={cn(
                              'min-w-0 overflow-hidden rounded-xl border',
                              isFailedSq
                                ? 'border-rose-300/80 bg-rose-50/50 dark:border-rose-900/70 dark:bg-rose-950/25'
                                : 'border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900'
                            )}
                          >
                            <div className="border-b border-zinc-200/80 bg-zinc-100/90 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-800/70">
                              <div className="flex items-start gap-2">
                                <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-[var(--accent-solid)] font-mono text-[9.5px] font-semibold text-[var(--accent-fg)]">
                                  Q
                                </span>
                                <div className="min-w-0 flex-1 space-y-1.5">
                                  {sq.question?.trim() && (
                                    <p className="min-w-0 text-xs font-medium leading-4.5 text-zinc-900 break-words [overflow-wrap:anywhere] whitespace-pre-wrap dark:text-zinc-100">
                                      {sq.question}
                                    </p>
                                  )}
                                  {sqImages.length > 0 && (
                                    <MessageImagesGrid
                                      images={sqImages}
                                      sessionId={activeDetail?.id || activeSessionId}
                                      variant="compact"
                                      onPreview={handlePreviewShot}
                                    />
                                  )}
                                  {(() => {
                                    const sqFileNames = normalizeBtwFileNames(sq.files);
                                    return sqFileNames.length > 0 ? (
                                      <div className="flex flex-wrap items-center gap-1">
                                        {sqFileNames.map((fname) => (
                                          <span
                                            key={fname}
                                            title={fname}
                                            className="inline-flex max-w-full items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]"
                                          >
                                            <FileCode2 className="h-2.5 w-2.5 shrink-0 text-[var(--accent-text)]" />
                                            <span className="max-w-[160px] truncate">{fname}</span>
                                          </span>
                                        ))}
                                      </div>
                                    ) : null;
                                  })()}
                                </div>
                              </div>
                            </div>
                            <div className="min-w-0 space-y-2 px-3 py-2.5">
                              {!sqHasTools && sqParsed.thinking && <ThinkingBlock text={sqParsed.thinking} />}
                              {sqToolPack && sqToolPack.items.length > 0 && (
                                <div className="min-w-0 rounded-lg border border-zinc-200/80 bg-zinc-100/50 p-1 dark:border-zinc-800 dark:bg-zinc-950/40">
                                  <ToolExecutionGroup
                                    items={sqToolPack.items}
                                    trailingThinking={sqToolPack.trailingThinking || undefined}
                                    autoExpandFailed={false}
                                    onPreviewScreenshot={handlePreviewShot}
                                    onRestoreCheckpoint={handleRestoreCheckpoint}
                                    restoringCheckpointId={restoringCheckpointId}
                                  />
                                </div>
                              )}
                              {isFailedSq && (
                                <div className="space-y-2">
                                  <div className="flex items-start gap-2 rounded-lg border border-rose-200/80 bg-rose-50/80 px-2.5 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
                                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-500" />
                                    <div className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                                      <div className="font-medium">
                                        {t('旁路提问失败（未计入回答历史）', 'Side Q&A failed (excluded from answer history)')}
                                      </div>
                                      <div className="mt-0.5 text-[11.5px] opacity-90">
                                        {sq.error || t('请求未完成，请恢复到输入框后重试', 'Request failed; restore to input to retry')}
                                      </div>
                                    </div>
                                  </div>
                                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const sidKey = activeSessionIdRef.current || NEW_SESSION_DRAFT_KEY;
                                        const restoreQ = String(sq.question || '').trim();
                                        const fileNames = normalizeBtwFileNames(sq.files);
                                        const restored: AgentSessionUpload[] = [];
                                        if (fileNames.length > 0 || sqImages.length > 0) {
                                          const uploadsPool = activeDetail?.uploads || [];
                                          for (const img of sqImages) {
                                            const sub = img.subpath || `uploads/${img.name}`;
                                            const hit = uploadsPool.find((u) => u.subpath === sub || u.name === img.name);
                                            restored.push(
                                              hit || {
                                                name: img.name,
                                                path: sub,
                                                subpath: sub,
                                                url: img.url,
                                                mime: img.mime,
                                                is_image: true,
                                                size_bytes: img.size_bytes || 0,
                                              }
                                            );
                                          }
                                          for (const fn of fileNames) {
                                            const sub = fn.includes('/') ? fn : `uploads/${fn}`;
                                            const hit = uploadsPool.find((u) => u.subpath === sub || u.name === fn);
                                            restored.push(
                                              hit || {
                                                name: fn.split('/').pop() || fn,
                                                path: sub,
                                                subpath: sub,
                                                is_image: false,
                                                size_bytes: 0,
                                              }
                                            );
                                          }
                                        }
                                        const currentStaged = btwPendingImagesBySessionRef.current[sidKey] || [];
                                        const plan = planBtwRestoreAttachments(currentStaged, restored, BTW_MAX_TEXT_FILES);
                                        if (!plan.ok) {
                                          push(
                                            isEn
                                              ? `Cannot restore: side Q&A allows at most ${plan.maxTextFiles} text attachments (current ${plan.currentTextCount}, merged ${plan.totalTextCount}). Remove extra files first.`
                                              : `无法恢复：旁白文本附件最多 ${plan.maxTextFiles} 个（当前 ${plan.currentTextCount} 个，合并后 ${plan.totalTextCount} 个），请先移除部分附件后再恢复`,
                                            'error'
                                          );
                                          return;
                                        }
                                        if (restoreQ) {
                                          setBtwInput(
                                            (curr) => (curr.trim() ? `${curr.trimEnd()}\n${restoreQ}` : restoreQ),
                                            sidKey
                                          );
                                        }
                                        if (restored.length > 0) {
                                          setBtwPendingImagesBySession((prev) => ({
                                            ...prev,
                                            [sidKey]: plan.merged,
                                          }));
                                        }
                                        push(t('已恢复到旁路输入框（未覆盖现有草稿）', 'Restored to side Q&A input without overwriting draft'), 'info');
                                      }}
                                      className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-[10.5px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)] cursor-pointer"
                                    >
                                      <RotateCcw className="h-3 w-3" />
                                      <span>{t('恢复到输入框', 'Restore to input')}</span>
                                    </button>
                                  </div>
                                </div>
                              )}
                              {sqParsed.content && (
                                <MarkdownRenderer text={sqParsed.content} className="text-[12.5px] leading-[1.6]" />
                              )}
                              <div className="mt-2 flex items-center justify-between gap-2 border-t border-zinc-200/70 pt-2 dark:border-zinc-800">
                                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                                  {sq.model && (
                                    <span
                                      title={sq.model}
                                      className="max-w-[108px] truncate rounded bg-zinc-200/80 px-1.5 py-0.5 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                                    >
                                      {shortenModelName(sq.model)}
                                    </span>
                                  )}
                                  {typeof sq.tok_s === 'number' && Number.isFinite(sq.tok_s) && sq.tok_s > 0 && (
                                    <span
                                      title={t('平均生成吞吐速率', 'Average generation throughput')}
                                      className="inline-flex items-baseline gap-0.5 rounded-md border border-zinc-200/85 bg-zinc-100/80 px-1.5 py-0.5 font-mono tabular-nums dark:border-zinc-800 dark:bg-zinc-900/90"
                                    >
                                      <span className="font-semibold text-zinc-800 dark:text-zinc-100">
                                        {sq.tok_s.toFixed(1)}
                                      </span>
                                      <span className="text-[9px] text-zinc-500 dark:text-zinc-400">tok/s</span>
                                    </span>
                                  )}
                                  {(sqTtftStr || sqLatStr) && (
                                    <span
                                      title={
                                        sqTtftStr && sqLatStr
                                          ? isEn
                                            ? `TTFT ${Math.round(sq.ttft_ms || 0)}ms · Total ${Math.round(sq.latency_ms || 0)}ms`
                                            : `首字延迟 ${Math.round(sq.ttft_ms || 0)}ms · 总耗时 ${Math.round(sq.latency_ms || 0)}ms`
                                          : sqTtftStr
                                            ? isEn
                                              ? `TTFT ${Math.round(sq.ttft_ms || 0)}ms`
                                              : `首字延迟 ${Math.round(sq.ttft_ms || 0)}ms`
                                            : isEn
                                              ? `Total ${Math.round(sq.latency_ms || 0)}ms`
                                              : `总耗时 ${Math.round(sq.latency_ms || 0)}ms`
                                      }
                                      className="text-zinc-500 dark:text-zinc-400"
                                    >
                                      {sqTtftStr && sqLatStr
                                        ? `${t('首字', 'TTFT')} ${sqTtftStr} · ${sqLatStr}`
                                        : sqTtftStr
                                          ? `${t('首字', 'TTFT')} ${sqTtftStr}`
                                          : sqLatStr}
                                    </span>
                                  )}
                                  {hitPct !== null && (
                                    <span
                                      title={sqTokenTitle}
                                      className={cn(
                                        'rounded bg-zinc-200/75 px-1.5 py-0.5 font-medium dark:bg-zinc-800/80',
                                        cacheHitToneClass(hitPct)
                                      )}
                                    >
                                      {t('缓存', 'Cache')} {hitPct}%
                                    </span>
                                  )}
                                  {sq.ts && <span>{formatCompactTime(sq.ts)}</span>}
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                  <CopyButton text={sqCopyText} label={t('复制', 'Copy')} />
                                </div>
                              </div>
                              {activeSessionId && !isFailedSq && (sqParsed.content || sq.answer) && (
                                <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
                                  <button
                                    type="button"
                                    disabled={Boolean(btwBridgingId)}
                                    onClick={() => void handleBridgeBtwToMain(sq, 'queue')}
                                    title={t('将本条旁路结论送入主聊排队执行', 'Send this side Q&A conclusion to main chat queue')}
                                    className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] disabled:pointer-events-none disabled:opacity-45 cursor-pointer"
                                  >
                                    {btwBridgingId === `${sq.id}:queue` ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : (
                                      <Clock className="h-3 w-3" />
                                    )}
                                    <span>{t('送入主聊排队', 'Queue to main')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={Boolean(btwBridgingId)}
                                    onClick={() => void handleBridgeBtwToMain(sq, 'steer')}
                                    title={t('将本条旁路结论插队发给主聊，下一步立即生效', 'Steer this side Q&A conclusion into main chat immediately')}
                                    className="inline-flex h-6 items-center gap-1 rounded-md border border-amber-400/55 bg-amber-500/10 px-2 text-[10.5px] font-medium text-amber-700 transition-colors hover:bg-amber-500/20 disabled:pointer-events-none disabled:opacity-45 dark:border-amber-500/45 dark:text-amber-300 cursor-pointer"
                                  >
                                    {btwBridgingId === `${sq.id}:steer` ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : (
                                      <CornerDownRight className="h-3 w-3" />
                                    )}
                                    <span>{t('插队发给主聊', 'Steer to main')}</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}

                      {btwStreaming && (() => {
                        const liveHasTools = btwStreaming.tools.length > 0;
                        const liveInlineAnswerThink = extractInlineThinking(btwStreaming.answer, '', true).thinking;
                        const liveUnconsumedThink = btwStreaming.thinking.slice(btwStreaming.thinkingConsumedLen).trim();
                        const liveTrailingThink = mergeThinkingFragments(liveUnconsumedThink, liveInlineAnswerThink);
                        const liveToolItems = liveHasTools
                          ? btwStreaming.tools.map((bt) => sideToolToAgentMessage(btwStreaming.id || 'live', bt))
                          : [];
                        return (
                          <div className="min-w-0 overflow-hidden rounded-xl bg-[var(--bg-mantle)] ring-1 ring-[var(--accent-border)]/35">
                            <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-muted)]/60 px-3 py-2">
                              <div className="flex items-start gap-2">
                                <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-[var(--accent-solid)] font-mono text-[9.5px] font-semibold text-[var(--accent-fg)]">
                                  Q
                                </span>
                                <div className="min-w-0 flex-1 space-y-1.5">
                                  {btwStreaming.question?.trim() && (
                                    <p className="min-w-0 text-xs font-medium leading-4.5 text-[var(--text-primary)] break-words [overflow-wrap:anywhere] whitespace-pre-wrap">
                                      {btwStreaming.question}
                                    </p>
                                  )}
                                  {btwStreaming.images && btwStreaming.images.length > 0 && (
                                    <MessageImagesGrid
                                      images={btwStreaming.images}
                                      sessionId={activeDetail?.id || activeSessionId}
                                      variant="compact"
                                      onPreview={handlePreviewShot}
                                    />
                                  )}
                                  {(() => {
                                    const liveFileNames = normalizeBtwFileNames(btwStreaming.files);
                                    return liveFileNames.length > 0 ? (
                                      <div className="flex flex-wrap items-center gap-1">
                                        {liveFileNames.map((fname) => (
                                          <span
                                            key={fname}
                                            title={fname}
                                            className="inline-flex max-w-full items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]"
                                          >
                                            <FileCode2 className="h-2.5 w-2.5 shrink-0 text-[var(--accent-text)]" />
                                            <span className="max-w-[160px] truncate">{fname}</span>
                                          </span>
                                        ))}
                                      </div>
                                    ) : null;
                                  })()}
                                </div>
                              </div>
                            </div>
                            <div className="min-w-0 space-y-2 px-3 py-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-[var(--text-secondary)]">
                                <div className="flex items-center gap-1.5">
                                  <Loader2 className="h-3 w-3 animate-spin text-[var(--accent-text)]" />
                                  <span className="font-medium">
                                    {(() => {
                                      const runningTool = btwStreaming.tools.find((bt) => bt.status === 'running');
                                      if (runningTool) {
                                        return t(
                                          `正在执行工具: ${runningTool.name}…`,
                                          `Running tool: ${runningTool.name}...`
                                        );
                                      }
                                      if (btwStreamParsed?.content) return t('正在实时输出…', 'Streaming output...');
                                      if (btwStreamParsed?.thinking) return t('正在深度思考…', 'Deep thinking...');
                                      return t('正在连接旁路模型…', 'Connecting side model...');
                                    })()}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5 font-mono text-[10px] tabular-nums">
                                  {btwLiveTokS !== null && (
                                    <span className="inline-flex items-baseline gap-0.5 rounded-md border border-zinc-200/85 bg-zinc-100/80 px-1.5 py-0.5 font-mono tabular-nums dark:border-zinc-800 dark:bg-zinc-900/90">
                                      <span className="font-semibold text-zinc-800 dark:text-zinc-100">
                                        ~{btwLiveTokS.toFixed(1)}
                                      </span>
                                      <span className="text-[9px] text-zinc-500 dark:text-zinc-400">tok/s</span>
                                    </span>
                                  )}
                                  {btwLiveTtftMs !== null && (
                                    <span className="text-[var(--text-muted)]">
                                      {t('首字', 'TTFT')} {formatDurationBrief(btwLiveTtftMs)}
                                    </span>
                                  )}
                                </div>
                              </div>
                              {!liveHasTools && btwStreamParsed?.thinking && (
                                <ThinkingBlock text={btwStreamParsed.thinking} live />
                              )}
                              {liveHasTools && (
                                <div className="min-w-0 rounded-lg border border-zinc-200/80 bg-zinc-100/50 p-1 dark:border-zinc-800 dark:bg-zinc-950/40">
                                  <ToolExecutionGroup
                                    items={liveToolItems}
                                    trailingThinking={liveTrailingThink || undefined}
                                    liveThinking={Boolean(liveTrailingThink)}
                                    autoExpandFailed={false}
                                    onPreviewScreenshot={handlePreviewShot}
                                    onRestoreCheckpoint={handleRestoreCheckpoint}
                                    restoringCheckpointId={restoringCheckpointId}
                                  />
                                </div>
                              )}
                              {btwStreamParsed?.content && (
                                <MarkdownRenderer text={btwStreamParsed.content} streaming className="text-[12.5px] leading-[1.6]" />
                              )}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
                {btwShowJumpBottom && (
                  <button
                    type="button"
                    onClick={() => {
                      btwStickBottomRef.current = true;
                      scrollBtwToBottom(false);
                    }}
                    title={t('回到底部', 'Jump to bottom')}
                    aria-label={t('回到底部', 'Jump to bottom')}
                    className="anim-pop-up absolute right-4 bottom-3 z-20 inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] shadow-md backdrop-blur-xs transition-colors hover:bg-[var(--bg-muted)] focus:outline-none cursor-pointer"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                    <span>{t('回到底部', 'Bottom')}</span>
                  </button>
                )}
                </div>

                <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-mantle)] p-2.5 pb-safe">
                  <input
                    ref={btwFileInputRef}
                    type="file"
                    multiple
                    accept={BTW_ACCEPT_ATTR}
                    className="hidden"
                    onChange={(e) => {
                      const files = Array.from(e.target.files || []);
                      e.target.value = '';
                      if (files.length > 0) void handleUploadBtwImages(files);
                    }}
                  />
                  {btwQueue.length > 0 && (
                    <div
                      aria-label={t('旁路待执行队列', 'Side Q&A queue')}
                      className="mb-2 overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)]/70 px-2 py-1 text-[10.5px]">
                        <span className="inline-flex items-center gap-1 font-medium text-[var(--text-secondary)]">
                          <Clock className="h-3 w-3 text-[var(--accent-text)]" />
                          <span>{t('旁路排队中', 'Queued side questions')}</span>
                          <span className="rounded-full bg-[var(--accent-soft)] px-1.5 font-mono text-[9.5px] font-semibold tabular-nums text-[var(--accent-text)]">
                            {btwQueue.length}
                          </span>
                        </span>
                      </div>
                      <div className="stream-scroller max-h-[104px] divide-y divide-[var(--border-hairline)]/60 overflow-y-auto">
                        {btwQueue.map((item, idx) => {
                          const qText = (item.question || '').replace(/\s+/g, ' ').trim();
                          const fileCnt = Array.isArray(item.files) ? item.files.length : 0;
                          const imgCnt = Array.isArray(item.images) ? item.images.length : 0;
                          return (
                            <div
                              key={item.id}
                              className="flex items-center gap-1.5 px-2 py-1 text-[11px] hover:bg-[var(--bg-muted)]/45"
                            >
                              <span className="shrink-0 font-mono text-[10px] font-semibold tabular-nums text-[var(--text-muted)]">
                                #{idx + 1}
                              </span>
                              <span
                                title={qText}
                                className="min-w-0 flex-1 truncate text-[var(--text-primary)]"
                              >
                                {qText ||
                                  (fileCnt > 0
                                    ? t(`[${fileCnt} 个文件]`, `[${fileCnt} file(s)]`)
                                    : imgCnt > 0
                                      ? t(`[${imgCnt} 张图片]`, `[${imgCnt} image(s)]`)
                                      : t('空提问', 'Empty'))}
                              </span>
                              {(fileCnt > 0 || imgCnt > 0) && (
                                <span className="shrink-0 rounded bg-[var(--bg-muted)] px-1 font-mono text-[9.5px] text-[var(--text-muted)]">
                                  {fileCnt + imgCnt}
                                </span>
                              )}
                              <button
                                type="button"
                                disabled={btwQueueActionId === item.id}
                                onClick={() => void handleDeleteBtwQueueItem(item.id)}
                                title={t('移除此条排队', 'Remove queued item')}
                                aria-label={t('移除此条排队', 'Remove queued item')}
                                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-rose-600 disabled:opacity-45 dark:hover:text-rose-400 cursor-pointer"
                              >
                                {btwQueueActionId === item.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <X className="h-3 w-3" />
                                )}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {btwPendingImages.length > 0 && (
                    <div className="mb-2 flex flex-wrap items-center gap-1.5">
                      {btwPendingImages.map((file) => {
                        const isImg = isImageUpload(file);
                        if (!isImg) {
                          return (
                            <span
                              key={file.path}
                              title={`${file.name} (${formatFileSize(file.size_bytes)})`}
                              className="inline-flex max-w-full items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] text-[var(--text-primary)]"
                            >
                              <FileCode2 className="h-3 w-3 shrink-0 text-[var(--accent-text)]" />
                              <span className="max-w-[140px] truncate font-mono">{file.name}</span>
                              <button
                                type="button"
                                onClick={() => handleRemoveBtwImage(file.path)}
                                title={t('移除文件', 'Remove file')}
                                aria-label={isEn ? `Remove file ${file.name}` : `移除文件 ${file.name}`}
                                className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                              >
                                <X className="h-2.5 w-2.5" />
                              </button>
                            </span>
                          );
                        }
                        const imgSrc =
                          uploadPreviews[`btw::${file.path}`] ||
                          file.url ||
                          buildSessionFileUrl(activeSessionId, file.subpath || `uploads/${file.name}`);
                        return (
                          <div
                            key={file.path}
                            title={`${file.name} (${formatFileSize(file.size_bytes)})`}
                            className="group/bthumb relative h-11 w-11 shrink-0 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
                          >
                            <button
                              type="button"
                              onClick={() => imgSrc && setPreviewShot({ url: imgSrc, title: file.name })}
                              title={t(`点击放大预览：${file.name}`, `Click to preview: ${file.name}`)}
                              aria-label={t(`预览旁路图片 ${file.name}`, `Preview side Q&A image ${file.name}`)}
                              className="block h-full w-full overflow-hidden rounded-[5px] focus:outline-none cursor-pointer"
                            >
                              {imgSrc ? (
                                <SessionImage
                                  src={imgSrc}
                                  alt={file.name}
                                  className="h-full w-full object-cover transition-opacity group-hover/bthumb:opacity-90"
                                />
                              ) : (
                                <span className="flex h-full w-full items-center justify-center bg-[var(--bg-muted)] text-[var(--text-muted)]">
                                  <ImageIcon className="h-3.5 w-3.5" />
                                </span>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveBtwImage(file.path)}
                              title={t('移除图片', 'Remove image')}
                              aria-label={isEn ? `Remove image ${file.name}` : `移除图片 ${file.name}`}
                              className="absolute -top-1.5 -right-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-zinc-900/85 text-white shadow-xs transition-colors hover:bg-rose-600 focus:outline-none cursor-pointer"
                            >
                              <X className="h-2.5 w-2.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] transition-colors focus-within:border-[var(--border-strong)]">
                    <div className="grid min-w-0">
                      <div
                        aria-hidden="true"
                        className={cn(
                          'invisible pointer-events-none col-start-1 row-start-1 min-h-[44px] max-h-[120px] min-w-0 px-3 pt-2 pb-1 font-sans text-[16px] leading-5 whitespace-pre-wrap break-words [overflow-wrap:anywhere] sm:text-xs sm:leading-4.5',
                          btwInput ? 'overflow-y-auto' : 'overflow-hidden'
                        )}
                      >
                        {btwInput ? `${btwInput}\u200b` : '\u200b'}
                      </div>
                      <textarea
                        ref={btwTextareaRef}
                        rows={2}
                        value={btwInput}
                        onChange={(e) => setBtwInput(e.target.value)}
                        onPaste={handleBtwPaste}
                        onKeyDown={(e) => {
                          if (isImeSafeEnter(e)) {
                            e.preventDefault();
                            if (btwSending && activeSessionId) {
                              const mode: 'queue' | 'steer' =
                                e.ctrlKey || e.metaKey ? 'steer' : 'queue';
                              void handleEnqueueSideQuestion(mode);
                            } else {
                              void handleSendSideQuestion();
                            }
                          }
                        }}
                        placeholder={
                          btwSending
                            ? t(
                                '旁路回答中：Enter 排队，Ctrl+Enter 插队…',
                                'Streaming: Enter to queue, Ctrl+Enter to steer...'
                              )
                            : t(
                                '输入旁路问题（Enter 发送，支持图片/代码/HAR/日志）…',
                                'Ask a side question (Enter to send; images/code/HAR/logs)...'
                              )
                        }
                        className={cn(
                          'col-start-1 row-start-1 h-full min-h-[44px] max-h-[120px] min-w-0 w-full resize-none border-0 bg-transparent px-3 pt-2 pb-1 font-sans text-[16px] leading-5 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none sm:text-xs sm:leading-4.5',
                          btwInput ? 'overflow-y-auto' : 'overflow-y-hidden'
                        )}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-1.5 border-t border-[var(--border-hairline)] px-2 py-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={btwUploadingImage}
                          onClick={() => btwFileInputRef.current?.click()}
                          title={t(
                            '上传图片或代码/日志/HAR 文件用于旁路提问（支持 Ctrl+V 或拖拽）',
                            'Upload image or text/code/HAR/log file (or paste/drop)'
                          )}
                          aria-label={t('上传旁路提问附件', 'Upload side Q&A attachment')}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] focus:outline-none disabled:pointer-events-none disabled:opacity-45 cursor-pointer"
                        >
                          {btwUploadingImage ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Paperclip className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <span className="truncate text-[10.5px] text-[var(--text-muted)]">
                          {btwSending
                            ? t('Enter 排队 · Ctrl+Enter 插队', 'Enter Queue · Ctrl+Enter Steer')
                            : t('Enter 发送 · 支持图片/文本/HAR', 'Enter Send · Image/Code/HAR')}
                        </span>
                      </div>
                      {btwSending ? (
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={handleStopSideQuestion}
                            title={t('停止旁路流式输出', 'Stop side stream')}
                            aria-label={t('停止旁路流式输出', 'Stop side stream')}
                            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-rose-500/35 bg-rose-500/12 text-rose-600 transition-colors hover:bg-rose-500/20 focus:outline-none dark:text-rose-400 cursor-pointer"
                          >
                            <Square className="h-2.5 w-2.5 fill-current" />
                          </button>
                          <button
                            type="button"
                            disabled={btwQueueing || btwUploadingImage || (!btwInput.trim() && btwPendingImages.length === 0)}
                            onClick={() => {
                              setBtwBusyMode('queue');
                              void handleEnqueueSideQuestion('queue');
                            }}
                            title={t('排队等待当前旁路回答完成后执行 (Enter)', 'Queue after current side answer (Enter)')}
                            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-[var(--accent-solid)] px-2 text-[11px] font-medium text-[var(--accent-fg)] shadow-xs transition-colors hover:bg-[var(--accent-solid-hover)] disabled:pointer-events-none disabled:opacity-40 cursor-pointer"
                          >
                            {btwQueueing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Clock className="h-3 w-3" />}
                            <span>{t('排队', 'Queue')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={btwQueueing || btwUploadingImage || (!btwInput.trim() && btwPendingImages.length === 0)}
                            onClick={() => {
                              setBtwBusyMode('steer');
                              void handleEnqueueSideQuestion('steer');
                            }}
                            title={t('插队发给当前旁路通道 (Ctrl+Enter)', 'Steer into current side channel (Ctrl+Enter)')}
                            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-amber-400/55 bg-amber-500/12 px-2 text-[11px] font-medium text-amber-700 transition-colors hover:bg-amber-500/20 disabled:pointer-events-none disabled:opacity-40 dark:border-amber-500/45 dark:text-amber-300 cursor-pointer"
                          >
                            <CornerDownRight className="h-3 w-3" />
                            <span>{t('插队', 'Steer')}</span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={btwUploadingImage || (!btwInput.trim() && btwPendingImages.length === 0)}
                          onClick={() => void handleSendSideQuestion()}
                          title={t('发送旁路提问 (Enter)', 'Send side question (Enter)')}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-[var(--accent-solid)] px-2.5 text-xs font-medium text-[var(--accent-fg)] shadow-xs transition-colors hover:bg-[var(--accent-solid-hover)] focus:outline-none disabled:pointer-events-none disabled:opacity-40 cursor-pointer"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                          <span>{t('发送', 'Send')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
          if (!is2xl && typeof document !== 'undefined') {
            return createPortal(btwNode, document.body);
          }
          return btwNode;
        })()}

      {/* 工具截图与用户附图放大预览弹窗 */}
      <Modal
        open={Boolean(previewShot)}
        onClose={() => setPreviewShot(null)}
        title={previewShot?.title || t('图片预览', 'Image Preview')}
        maxWidth="max-w-4xl"
        zIndexClass="z-[80]"
        footer={
          <Button variant="secondary" size="sm" onClick={() => setPreviewShot(null)}>
            {t('关闭', 'Close')}
          </Button>
        }
      >
        {previewShot && (
          <div className="flex justify-center">
            <SessionImage
              src={previewShot.url}
              alt={previewShot.title}
              loading="eager"
              className="max-h-[72vh] w-auto max-w-full rounded-lg border border-zinc-200 dark:border-zinc-800"
            />
          </div>
        )}
      </Modal>

      {/* 内置文本/ Markdown 预览（默认）；本机有 QView 时页脚可切换用 QView 打开 */}
      <TextFilePreviewModal
        open={Boolean(textPreview)}
        onClose={() => setTextPreview(null)}
        title={textPreview?.title || ''}
        requestKey={textPreview ? `${textPreview.sid}|${textPreview.subpath}` : ''}
        fetcher={textPreview ? loadTextPreview : null}
        qviewAvailable={qviewAvailable}
        onOpenInQView={() => {
          if (textPreview) {
            void handleOpenQViewFile(textPreview.sid, textPreview.subpath, textPreview.title);
          }
        }}
      />

      {/* 分享脱敏接力单弹窗 */}
      <ShareHandoffModal
        open={shareModalOpen}
        sessionId={activeSessionId}
        sessionTitle={activeDetail?.title || activeSummary?.title || t('AI 会话', 'AI Session')}
        onClose={() => setShareModalOpen(false)}
      />

      {/* 导入接力单续跑弹窗 */}
      <ImportHandoffModal
        open={importModalState.open}
        initialText={importModalState.text}
        initialFilename={importModalState.filename}
        llmProfileId={resolvedSelectedProfileId}
        llmModel={selectedModelOverride}
        onClose={() => setImportModalState({ open: false, text: '', filename: '' })}
        onImported={handleHandoffImported}
      />
    </div>
  );
});
