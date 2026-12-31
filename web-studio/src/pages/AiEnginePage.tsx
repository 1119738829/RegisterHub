import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Cpu,
  Download,
  FileText,
  FlaskConical,
  GripVertical,
  KeyRound,
  Loader2,
  Maximize2,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Shield,
  ShieldAlert,
  Sparkles,
  Star,
  Trash2,
  Unlock,
  WrapText,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  type ApprovalDecisionAction,
  approvalIdOf,
  approvalView,
  resolveApprovalActionResult,
} from '../lib/agentApproval';
import { refreshGlobalSessions } from '../lib/sessionLiveStore';
import { getViewCache, setViewCache } from '../lib/cache';
import { useDebouncedValue, useSaveShortcut, useSlashFocus } from '../lib/hooks';
import { useI18n } from '../lib/i18n';
import {
  formatContextWindowLabel,
  getEffectiveContextWindowK,
  resolveModelContextK,
} from '../lib/modelContext';
import type {
  AgentApproval,
  AgentConfigData,
  AgentConfigResponse,
  AgentSkillItem,
  AgentToolMeta,
  ConsoleMeta,
  GuardDryRunResult,
  GuardPolicy,
  GuardRule,
  LlmCallLog,
  LlmProfile,
  LlmProfileHealth,
  LlmProfilesResponse,
  LlmRetryPolicy,
  LlmTestResult,
  MagpieStatusResponse,
  RouteId,
} from '../types';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  CopyButton,
  EmptyState,
  HubTabBar,
  Modal,
  SearchInput,
  SelectMenu,
  ToggleSwitch,
  cn,
  useConfirm,
  useToast,
  type HubTabItem,
} from '../components/UiPrimitives';
import { ProviderIcon } from '../components/llm/ProviderIcon';
import { LlmProfileSheet, PROVIDER_PRESETS, type ProviderPreset } from '../components/llm/LlmProfileSheet';
import { LlmPoolSheet } from '../components/llm/LlmPoolSheet';
import { LlmMagpieImportModal } from '../components/llm/LlmMagpieImportModal';
import { LlmRetryPanel } from '../components/llm/LlmRetryPanel';
import { MarkdownRenderer } from '../components/MarkdownRenderer';

export type EngineTab = 'profiles' | 'agent' | 'skills' | 'intercept' | 'logs';
type PoolSubView = 'cards' | 'retry';
type ToolRiskFilter = 'all' | 'read' | 'write' | 'exec';
type CallSortBy = 'time' | 'model' | 'latency' | 'ttft' | 'tok_s' | 'tokens' | 'cache';
type SortDir = 'asc' | 'desc';

interface GuardDraft {
  id: string;
  priority: number;
  name: string;
  tool: string;
  pattern: string;
  policy: GuardPolicy;
  enabled: boolean;
  description: string;
}

function parseFiniteNumber(val: unknown, fallback: number): number {
  if (val === '' || val === null || val === undefined) return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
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

function profileHasKey(p: LlmProfile): boolean {
  if ((p.key_count ?? 0) > 0 || (p.key_pool?.length ?? 0) > 0) return true;
  return Boolean(p.has_key ?? p.has_api_key ?? (p.api_key_hint || p.api_key_masked || p.masked_key));
}

function profileKeyStats(p: LlmProfile): { total: number; healthy: number; resting: number } {
  const hasKey = profileHasKey(p);
  const total = p.key_count ?? p.key_pool?.length ?? (hasKey ? 1 : 0);
  const resting = p.key_pool ? p.key_pool.filter((k) => k.state === 'resting').length : 0;
  const healthy = p.healthy_key_count ?? Math.max(0, total - resting);
  return { total, healthy, resting };
}

function buildProfileUpsertPayload(p: LlmProfile, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: p.id,
    name: p.name,
    format:
      p.format === 'anthropic' || p.format === 'openai-responses' || p.format === 'gemini'
        ? p.format
        : 'openai',
    model: p.model,
    base_url: p.base_url || '',
    proxy_url: p.proxy_url || p.proxy || '',
    max_tokens: parseFiniteNumber(p.max_tokens, 0),
    max_tokens_field: p.max_tokens_field === 'max_completion_tokens' ? 'max_completion_tokens' : 'max_tokens',
    temperature: parseFiniteNumber(p.temperature, 0.2),
    context_window_k: parseFiniteNumber(p.context_window_k, 128),
    model_context_windows: p.model_context_windows || {},
    ...(p.model_reasoning_caps ? { model_reasoning_caps: p.model_reasoning_caps } : {}),
    priority: parseFiniteNumber(p.priority, 10),
    excluded: p.excluded !== undefined ? Boolean(p.excluded) : !Boolean(p.pool_enabled ?? p.in_pool ?? true),
    enabled: p.enabled !== false,
    icon: p.icon || '',
    pinned_models: p.pinned_models || [],
    catalog_models: p.catalog_models || [],
    rate_per_second: parseFiniteNumber(p.rate_per_second, 0),
    rate_per_minute: Math.trunc(Math.max(0, parseFiniteNumber(p.rate_per_minute, 0))),
    session_header_key: p.session_header_key || '',
    bind_fallback: p.bind_fallback ?? null,
    thinking_mode: p.thinking_mode ?? p.thinking ?? 'none',
    reasoning_effort: p.reasoning_effort ?? 'none',
    streaming: p.streaming !== false,
    ...(p.retry_policy !== undefined ? { retry_policy: p.retry_policy } : {}),
    ...(p.source_magpie_id ? { source_magpie_id: p.source_magpie_id } : {}),
    ...overrides,
  };
}

function emptyGuardDraft(): GuardDraft {
  return {
    id: '',
    priority: 50,
    name: '',
    tool: '*',
    pattern: '.*',
    policy: 'ask',
    enabled: true,
    description: '',
  };
}

function formatBadgeMeta(fmt?: string): { label: string; tone: 'blue' | 'violet' | 'emerald' | 'amber' } {
  if (fmt === 'anthropic') return { label: 'ANTHROPIC', tone: 'violet' };
  if (fmt === 'openai-responses') return { label: 'RESPONSES', tone: 'emerald' };
  if (fmt === 'gemini') return { label: 'GEMINI', tone: 'amber' };
  return { label: 'OPENAI', tone: 'blue' };
}

function cooldownShort(secs: number): string {
  if (secs <= 0) return '';
  if (secs < 60) return `${Math.ceil(secs)}s`;
  return `${Math.ceil(secs / 60)}min`;
}

function resolveProfileHealth(
  p: LlmProfile,
  healthMap?: Record<string, LlmProfileHealth>,
  isEn = false
): { label: string; tone: 'emerald' | 'rose' | 'amber' | 'neutral'; detail?: string; tripped?: boolean } {
  if (p.enabled === false) {
    return { label: isEn ? 'Disabled' : '已停用', tone: 'neutral' };
  }
  const hasKey = profileHasKey(p);
  const localNoKey = !hasKey && isLocalEndpoint(p.base_url);
  if (!hasKey && !localNoKey) {
    return { label: isEn ? 'No Key' : '未填 Key', tone: 'neutral' };
  }
  const h: LlmProfileHealth = { ...(healthMap?.[p.id] || {}), ...(p.health || {}) };
  const cooldown = Math.ceil(Number(h.cooldown_secs ?? h.cooldown_remaining_s ?? h.cooldown_s ?? p.cooldown_remaining_s ?? 0));
  const circuitOpen = Boolean(
    h.state === 'tripped' ||
      h.circuit_open ||
      p.circuit_open ||
      h.status === 'circuit_open' ||
      cooldown > 0
  );
  if (circuitOpen) {
    return {
      label:
        cooldown > 0
          ? isEn
            ? `Tripped · ${cooldownShort(cooldown)}`
            : `已熔断 · ${cooldownShort(cooldown)}`
          : isEn
            ? 'Tripped'
            : '已熔断',
      tone: 'rose',
      detail: h.last_error || p.last_error,
      tripped: true,
    };
  }
  const fails = Number(h.fails ?? h.consecutive_failures ?? p.consecutive_failures ?? 0);
  const lastErr = h.last_error || p.last_error;
  const degraded =
    h.state === 'degraded' ||
    h.ok === false ||
    h.healthy === false ||
    h.status === 'error' ||
    h.status === 'degraded' ||
    fails > 0;
  if (degraded) {
    return {
      label:
        fails > 0
          ? isEn
            ? `Error · ${fails} fails`
            : `异常 · 失败${fails}次`
          : isEn
            ? 'Degraded'
            : '异常',
      tone: 'amber',
      detail: lastErr,
    };
  }
  return { label: isEn ? 'Healthy' : '正常', tone: 'emerald' };
}

function policyBadgeMeta(policy: string, isEn = false): { label: string; tone: 'rose' | 'amber' | 'emerald' } {
  const low = (policy || '').toLowerCase();
  if (low === 'deny' || low === 'block' || low === 'forbid') {
    return { label: isEn ? 'Deny' : '禁止', tone: 'rose' };
  }
  if (low === 'allow' || low === 'pass') {
    return { label: isEn ? 'Allow' : '放行', tone: 'emerald' };
  }
  return { label: isEn ? 'Ask' : '需审批', tone: 'amber' };
}

function normalizeRisk(risk?: string): 'read' | 'write' | 'exec' {
  const low = (risk || '').toLowerCase();
  if (low === 'exec' || low === 'high' || low === 'danger') return 'exec';
  if (low === 'write' || low === 'medium') return 'write';
  return 'read';
}

function riskBadgeMeta(risk: string): { label: string; tone: 'emerald' | 'amber' | 'rose' } {
  const norm = normalizeRisk(risk);
  if (norm === 'exec') return { label: 'exec', tone: 'rose' };
  if (norm === 'write') return { label: 'write', tone: 'amber' };
  return { label: 'read', tone: 'emerald' };
}

function formatJsonCompact(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string') {
    try {
      return JSON.stringify(JSON.parse(val), null, 2);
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

function formatTs(ts?: string): string {
  const raw = (ts || '').trim();
  if (!raw) return '—';
  if (/^\d{2}:\d{2}(:\d{2})?$/.test(raw)) return raw;
  try {
    const normalized = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(raw) ? raw.replace(' ', 'T') : raw;
    const d = new Date(normalized);
    if (Number.isNaN(d.getTime())) return raw;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  } catch {
    return raw;
  }
}

function parseCallTimestampMs(call: LlmCallLog): number | null {
  const raw = (call.created_at || call.ts || '').trim();
  if (!raw) return null;
  const hms = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(raw);
  if (hms) {
    const now = new Date();
    const anchored = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      Number(hms[1]),
      Number(hms[2]),
      Number(hms[3] || 0),
      0
    );
    return anchored.getTime();
  }
  const normalized = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(raw) ? raw.replace(' ', 'T') : raw;
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? null : parsed;
}

function estimateRoughTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) cjk += 1;
  }
  const other = text.length - cjk;
  return Math.max(1, Math.round(cjk * 1.3 + other / 4));
}

function computeCallCachePct(call: LlmCallLog): number | null {
  if (typeof call.cache_hit_pct === 'number' && Number.isFinite(call.cache_hit_pct)) {
    return Math.max(0, Math.min(100, Math.round(call.cache_hit_pct)));
  }
  if (call.cache_read_tokens === undefined && call.cache_write_tokens === undefined) {
    return null;
  }
  const inTok = Number(call.input_tokens ?? call.prompt_tokens ?? 0);
  const cr = Number(call.cache_read_tokens ?? 0);
  if (!Number.isFinite(inTok) || !Number.isFinite(cr) || (inTok <= 0 && cr <= 0)) return null;
  const denom = cr > inTok ? inTok + cr : inTok;
  return denom > 0 ? Math.max(0, Math.min(100, Math.round((cr / denom) * 100))) : null;
}

function callCacheToneClass(pct: number): string {
  if (pct >= 50) return 'text-emerald-600 dark:text-emerald-400';
  if (pct >= 1) return 'text-amber-600 dark:text-amber-400';
  return 'text-zinc-400 dark:text-zinc-500';
}

/* ---------- Main Page ---------- */

export const AiEnginePage = React.memo(function AiEnginePage({
  meta,
  refreshTick,
  activeTab,
  onTabChange,
  onNavigate,
  initialLogSearch,
  onConsumeInitialLogSearch,
}: {
  meta: ConsoleMeta | null;
  refreshTick: number;
  activeTab?: EngineTab;
  onTabChange?: (t: EngineTab) => void;
  onNavigate?: (r: RouteId, subTab?: string) => void;
  initialLogSearch?: string;
  onConsumeInitialLogSearch?: () => void;
}) {
  const { push } = useToast();
  const confirm = useConfirm();
  const { t, isEn } = useI18n();

  const [internalTab, setInternalTab] = useState<EngineTab>(activeTab || 'profiles');
  const tab: EngineTab = activeTab ?? internalTab;
  const [poolSubView, setPoolSubView] = useState<PoolSubView>('cards');

  useEffect(() => {
    if (activeTab) {
      setInternalTab(activeTab);
    }
  }, [activeTab]);

  // ---------- Tab 1: LLM Profiles / Pool / Magpie / Retry (SWR 0ms) ----------
  const cachedLlm = getViewCache<LlmProfilesResponse>('ai:llmProfiles');
  const cachedMagpie = getViewCache<MagpieStatusResponse>('ai:magpieStatus');

  const [profiles, setProfiles] = useState<LlmProfile[]>(() => cachedLlm?.profiles || []);
  const [activeId, setActiveId] = useState(() => cachedLlm?.active_id || cachedLlm?.active_profile_id || '');
  const [healthMap, setHealthMap] = useState<Record<string, LlmProfileHealth>>(() => {
    const m: Record<string, LlmProfileHealth> = { ...(cachedLlm?.health || {}) };
    for (const item of cachedLlm?.pool_status || []) {
      if (item.id) m[item.id] = item;
    }
    return m;
  });
  const [poolEnabled, setPoolEnabled] = useState(() => Boolean(cachedLlm?.pool?.enabled ?? cachedLlm?.pool_enabled ?? false));
  const [bindFallback, setBindFallback] = useState(() => Boolean(cachedLlm?.bind_fallback ?? false));
  const [recordBodies, setRecordBodies] = useState(() => Boolean(cachedLlm?.record_bodies ?? cachedLlm?.pool?.record_bodies ?? false));
  const [retryPolicy, setRetryPolicy] = useState<LlmRetryPolicy | null>(() => cachedLlm?.retry_policy ?? null);
  const [recentCalls, setRecentCalls] = useState<LlmCallLog[]>(() => cachedLlm?.recent_calls || []);
  const [llmLoading, setLlmLoading] = useState(() => !cachedLlm);

  const [magpieStatus, setMagpieStatus] = useState<MagpieStatusResponse | null>(() => cachedMagpie ?? null);
  const [magpieModalOpen, setMagpieModalOpen] = useState(false);
  const [quickGatewayBusy, setQuickGatewayBusy] = useState(false);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [syncingMagpie, setSyncingMagpie] = useState(false);
  const [syncingProfileId, setSyncingProfileId] = useState<string | null>(null);

  // Slide-over Sheets
  const [profileSheetOpen, setProfileSheetOpen] = useState(false);
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [cloneSource, setCloneSource] = useState<LlmProfile | null>(null);
  const [initialPreset, setInitialPreset] = useState<ProviderPreset | null>(null);
  const [poolSheetOpen, setPoolSheetOpen] = useState(false);

  // Card inline actions state
  const [dragHandleProfileId, setDragHandleProfileId] = useState<string | null>(null);
  const [draggingProfileId, setDraggingProfileId] = useState<string | null>(null);
  const [dragOverProfileId, setDragOverProfileId] = useState<string | null>(null);
  const [reorderingProfiles, setReorderingProfiles] = useState(false);
  const [switchingModelId, setSwitchingModelId] = useState<string | null>(null);
  const [togglingProfileId, setTogglingProfileId] = useState<string | null>(null);
  const [cardTestingId, setCardTestingId] = useState<string | null>(null);
  const [cardTestBadges, setCardTestBadges] = useState<Record<string, { ok: boolean; latency_ms?: number; error?: string }>>({});

  // ---------- Tab 2, 3, 4: Agent Config / Skills / Guard & Approvals ----------
  const [agentCfg, setAgentCfg] = useState<AgentConfigData>({
    name: t('自主注册 Agent', 'Autonomous Registration Agent'),
    description: t(
      '负责目标站点探测、协议分析、适配器开发与试跑验收',
      'Handles target probing, protocol analysis, adapter development, and dry-run verification'
    ),
    llm_profile_id: '',
    max_steps: 0,
    default_permission_mode: 'standard',
    github_research_enabled: true,
    system_prompt: '',
    enabled_tools: [],
    enabled_skills: [],
  });
  const [availableTools, setAvailableTools] = useState<AgentToolMeta[]>([]);
  const [toolRiskFilter, setToolRiskFilter] = useState<ToolRiskFilter>('all');
  const [skills, setSkills] = useState<AgentSkillItem[]>([]);
  const [guardRules, setGuardRules] = useState<GuardRule[]>([]);
  const [approvals, setApprovals] = useState<AgentApproval[]>([]);
  const [agentDirty, setAgentDirty] = useState(false);
  const agentDirtyRef = useRef(false);
  const [maxStepsText, setMaxStepsText] = useState('0');
  const [savingAgent, setSavingAgent] = useState(false);
  const [promptViewMode, setPromptViewMode] = useState<'edit' | 'preview'>('edit');

  // Skills master-detail workbench state
  const [skillSearch, setSkillSearch] = useState('');
  const skillSearchRef = useRef<HTMLInputElement | null>(null);
  const [selectedSkillName, setSelectedSkillName] = useState('');
  const selectedSkillNameRef = useRef('');
  const [skillContent, setSkillContent] = useState('');
  const [skillOriginalContent, setSkillOriginalContent] = useState('');
  const [skillEditorMode, setSkillEditorMode] = useState<'preview' | 'edit'>('preview');
  const [skillLoading, setSkillLoading] = useState(false);
  const [skillSaving, setSkillSaving] = useState(false);
  const switchingSkillConfirmRef = useRef(false);

  // Intercept / Approvals & Dry-Run
  const [approvalFilter, setApprovalFilter] = useState<'all' | 'pending' | 'resolved'>('all');
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null);
  const [guardBusyId, setGuardBusyId] = useState<string | null>(null);
  const [guardModalOpen, setGuardModalOpen] = useState(false);
  const [guardDraft, setGuardDraft] = useState<GuardDraft>(() => emptyGuardDraft());
  const [savingGuard, setSavingGuard] = useState(false);
  const [dryRunTool, setDryRunTool] = useState('*');
  const [dryRunArgs, setDryRunArgs] = useState('');
  const [dryRunning, setDryRunning] = useState(false);
  const [dryRunResult, setDryRunResult] = useState<GuardDryRunResult | null>(null);

  // Tab 5: Persisted Call Logs & Burp-style inspector
  const [persistedCalls, setPersistedCalls] = useState<LlmCallLog[] | null>(null);
  const [callsLoading, setCallsLoading] = useState(false);
  const [logFilter, setLogFilter] = useState<'all' | 'ok' | 'fail'>('all');
  const [logSearch, setLogSearch] = useState('');
  const debouncedLogSearch = useDebouncedValue(logSearch, 180);
  const logSearchRef = useRef<HTMLInputElement | null>(null);
  const [callSortBy, setCallSortBy] = useState<CallSortBy>('time');
  const [callSortDir, setCallSortDir] = useState<SortDir>('desc');
  const [selectedCallId, setSelectedCallId] = useState('');
  const selectedCallIdRef = useRef('');
  const [selectedCallDetail, setSelectedCallDetail] = useState<LlmCallLog | null>(null);
  const [callDetailLoading, setCallDetailLoading] = useState(false);
  const [inspectorWrap, setInspectorWrap] = useState(true);
  const [inspectorModalOpen, setInspectorModalOpen] = useState(false);

  selectedCallIdRef.current = selectedCallId;

  useSlashFocus(skillSearchRef, tab === 'skills');
  useSlashFocus(logSearchRef, tab === 'logs' && !inspectorModalOpen);

  const patchAgent = (patch: Partial<AgentConfigData>) => {
    agentDirtyRef.current = true;
    setAgentDirty(true);
    setAgentCfg((prev) => ({ ...prev, ...patch }));
  };

  // ---------- Data Loaders ----------
  const llmReqSeqRef = useRef(0);
  const agentReqSeqRef = useRef(0);
  const callsReqSeqRef = useRef(0);

  const loadLlmData = useCallback(async () => {
    const seq = ++llmReqSeqRef.current;
    try {
      const res = await apiFetch<LlmProfilesResponse>('/api/llm/profiles');
      if (seq !== llmReqSeqRef.current) return;
      setViewCache('ai:llmProfiles', res);
      const list = res.profiles || [];
      setProfiles(list);
      const act = res.active_id || res.active_profile_id || list.find((p) => p.active || p.is_active)?.id || '';
      setActiveId(act);
      const mergedHealth: Record<string, LlmProfileHealth> = { ...(res.health || {}) };
      for (const item of res.pool_status || []) {
        if (item.id) mergedHealth[item.id] = item;
      }
      setHealthMap(mergedHealth);
      setPoolEnabled(Boolean(res.pool?.enabled ?? res.pool_enabled ?? false));
      setBindFallback(Boolean(res.bind_fallback ?? false));
      setRecordBodies(Boolean(res.record_bodies ?? res.pool?.record_bodies ?? false));
      if (res.retry_policy !== undefined) {
        setRetryPolicy(res.retry_policy);
      }
      setRecentCalls(res.recent_calls || []);
    } catch {
      // ignore if backend not ready
    } finally {
      if (seq === llmReqSeqRef.current) {
        setLlmLoading(false);
      }
    }
  }, []);

  const loadMagpieStatus = useCallback(async (force = false): Promise<MagpieStatusResponse | null> => {
    if (meta?.edition !== 'mother') {
      setMagpieStatus(null);
      return null;
    }
    try {
      const url = force ? '/api/llm/magpie/status?force=1' : '/api/llm/magpie/status';
      const res = await apiFetch<MagpieStatusResponse>(url);
      setViewCache('ai:magpieStatus', res);
      setMagpieStatus(res);
      return res;
    } catch {
      return null;
    }
  }, [meta?.edition]);

  const loadCallsHistory = useCallback(async () => {
    const seq = ++callsReqSeqRef.current;
    setCallsLoading(true);
    try {
      const res = await apiFetch<{ ok?: boolean; calls?: LlmCallLog[]; total?: number }>('/api/llm/calls?limit=200');
      if (seq !== callsReqSeqRef.current) return;
      if (Array.isArray(res?.calls)) {
        setPersistedCalls(res.calls);
      }
    } catch {
      // fallback gracefully to recentCalls
    } finally {
      if (seq === callsReqSeqRef.current) {
        setCallsLoading(false);
      }
    }
  }, []);

  const loadAgentData = useCallback(async () => {
    const seq = ++agentReqSeqRef.current;
    try {
      const res = await apiFetch<AgentConfigResponse>('/api/agent/config');
      if (seq !== agentReqSeqRef.current) return;
      setAvailableTools(res.available_tools || res.tools || []);
      setSkills(res.skills || res.available_skills || []);
      setGuardRules(res.guard_rules || res.guards || res.rules || []);
      setApprovals(res.approvals || []);

      if (!agentDirtyRef.current) {
        const src = res.agent || res.config || res;
        const scannedSkills = res.skills || res.available_skills || [];
        const defaultEnabledSkills =
          src.enabled_skills ?? scannedSkills.filter((s) => s.enabled).map((s) => s.name);
        setAgentCfg({
          name: src.name || t('自主注册 Agent', 'Autonomous Registration Agent'),
          description: src.description || '',
          llm_profile_id: src.llm_profile_id || '',
          max_steps: Math.max(0, Math.min(1000, parseFiniteNumber(src.max_steps, 0))),
          default_permission_mode: src.default_permission_mode === 'full_access' ? 'full_access' : 'standard',
          github_research_enabled: src.github_research_enabled !== false,
          system_prompt: src.system_prompt || '',
          enabled_tools: Array.isArray(src.enabled_tools) ? src.enabled_tools : [],
          enabled_skills: Array.isArray(defaultEnabledSkills) ? defaultEnabledSkills : [],
        });
      }
    } catch {
      // ignore if backend not ready
    }
  }, [t]);

  useEffect(() => {
    setMaxStepsText(String(agentCfg.max_steps ?? 0));
  }, [agentCfg.max_steps]);

  const mountedInitRef = useRef(false);
  useEffect(() => {
    if (!mountedInitRef.current) {
      mountedInitRef.current = true;
      void loadLlmData();
      void loadAgentData();
      void loadMagpieStatus();
      void loadCallsHistory();
      return;
    }
    // 自动刷新仅按当前活跃子标签拉取必要数据，避免在 Token 消耗等页签静默重刷 4 路重型接口
    if (tab === 'profiles') {
      void loadLlmData();
      void loadMagpieStatus();
    } else if (tab === 'logs') {
      void loadCallsHistory();
    } else if (tab === 'agent' || tab === 'skills' || tab === 'intercept') {
      void loadAgentData();
    }
  }, [refreshTick, tab, loadLlmData, loadAgentData, loadMagpieStatus, loadCallsHistory]);

  useEffect(() => {
    if (tab === 'logs') {
      void loadCallsHistory();
    }
  }, [tab, loadCallsHistory]);

  useEffect(() => {
    if (initialLogSearch) {
      setLogSearch(initialLogSearch);
      setLogFilter('all');
      onConsumeInitialLogSearch?.();
    }
  }, [initialLogSearch, onConsumeInitialLogSearch]);

  // ---------- Tab 1 Actions ----------

  const openCreateSheet = (preset?: ProviderPreset | null) => {
    setEditingProfileId(null);
    setCloneSource(null);
    setInitialPreset(preset || null);
    setProfileSheetOpen(true);
  };

  const openEditSheet = (p: LlmProfile) => {
    setEditingProfileId(p.id);
    setCloneSource(null);
    setInitialPreset(null);
    setProfileSheetOpen(true);
  };

  const openCloneSheet = (p: LlmProfile) => {
    setEditingProfileId(null);
    setCloneSource(p);
    setInitialPreset(null);
    setProfileSheetOpen(true);
  };

  const editingProfile = useMemo(
    () => (editingProfileId ? profiles.find((p) => p.id === editingProfileId) || null : null),
    [profiles, editingProfileId]
  );

  const handleQuickAddMagpieGateway = async () => {
    if (quickGatewayBusy) return;
    setQuickGatewayBusy(true);
    try {
      const res = await apiFetch<{ ok?: boolean; error?: string; detail?: string }>('/api/llm/magpie/import', {
        method: 'POST',
        body: JSON.stringify({ provider_ids: [], mode: 'gateway', overwrite: true }),
      });
      if (res?.ok === false) {
        push(res.error || res.detail || t('直连 Magpie 网关失败', 'Failed to connect Magpie gateway'), 'error');
        return;
      }
      await Promise.all([loadLlmData(), loadMagpieStatus(true)]);
      push(
        t(
          `已一键直连本机 Magpie 本地网关${magpieStatus?.gateway_addr ? ` (${magpieStatus.gateway_addr})` : ''}`,
          `Connected local Magpie gateway${magpieStatus?.gateway_addr ? ` (${magpieStatus.gateway_addr})` : ''}`
        ),
        'success'
      );
    } catch (e) {
      push(e instanceof Error ? e.message : t('直连 Magpie 网关失败', 'Failed to connect Magpie gateway'), 'error');
    } finally {
      setQuickGatewayBusy(false);
    }
  };

  const handleSyncMagpie = async (profileId = '', opts?: { quietIfNone?: boolean }) => {
    if (meta?.edition !== 'mother') return;
    if (profileId) {
      if (syncingProfileId || refreshingAll || syncingMagpie) return;
      setSyncingProfileId(profileId);
    } else {
      if (syncingMagpie) return;
      setSyncingMagpie(true);
    }
    try {
      const res = await apiFetch<{
        ok?: boolean;
        synced?: Array<{ magpie_id?: string; name?: string; key_count?: number; model_count?: number }>;
        synced_count?: number;
        gateway_updated?: boolean;
        gateway_model_count?: number;
        gateway_models_source?: string;
        direct_updated_count?: number;
        total_keys_synced?: number;
        missing_in_magpie?: string[];
        new_provider_count?: number;
        magpie_status?: MagpieStatusResponse;
        error?: string;
        detail?: string;
      }>('/api/llm/magpie/sync', {
        method: 'POST',
        body: JSON.stringify({ profile_id: profileId, include_new: false }),
      });
      if (res?.magpie_status) {
        setViewCache('ai:magpieStatus', res.magpie_status);
        setMagpieStatus(res.magpie_status);
      }
      await loadLlmData();
      if (!res?.magpie_status) {
        await loadMagpieStatus(true);
      }

      if (profileId) {
        if (res.gateway_updated) {
          const srcLabel = res.gateway_models_source === 'gateway_live' ? t('实时', 'live') : t('配置', 'config');
          push(
            t(
              `已同步 Magpie Gateway（最新 ${res.gateway_model_count ?? 0} 个${srcLabel}模型）`,
              `Synced Magpie Gateway (${res.gateway_model_count ?? 0} ${srcLabel} models)`
            ),
            'success'
          );
        } else if (res.synced && res.synced.length > 0) {
          const item = res.synced[0];
          const parts: string[] = [];
          if ((item.key_count ?? 0) > 0) parts.push(`${item.key_count} Keys`);
          if ((item.model_count ?? 0) > 0) parts.push(t(`${item.model_count} 模型`, `${item.model_count} models`));
          push(
            t(
              `已同步「${item.name || 'Magpie 供应商'}」${parts.length ? `（${parts.join(' · ')}）` : ''}`,
              `Synced "${item.name || 'Magpie Provider'}"${parts.length ? ` (${parts.join(' · ')})` : ''}`
            ),
            'success'
          );
        } else if (res.missing_in_magpie && res.missing_in_magpie.length > 0) {
          push(
            t(
              '本机 Magpie 配置中已找不到该供应商，保留本地记录未删除',
              'Provider no longer found in local Magpie config; local record kept'
            ),
            'info'
          );
        } else {
          push(t('Magpie 配置未发生变化', 'No changes in Magpie config'), 'info');
        }
        return;
      }

      const syncedCnt = res.synced_count ?? 0;
      const newCnt = res.new_provider_count ?? 0;
      const newHint =
        newCnt > 0
          ? t(
              `；发现 ${newCnt} 个未导入新供应商，可点「从 Magpie 导入」`,
              `; ${newCnt} new provider(s) available via Magpie Import`
            )
          : '';
      if (syncedCnt > 0) {
        const parts: string[] = [];
        if (res.gateway_updated) {
          const srcLabel = res.gateway_models_source === 'gateway_live' ? t('实时', 'live') : t('配置', 'config');
          parts.push(
            t(
              `网关 ${res.gateway_model_count ?? 0} 个${srcLabel}模型`,
              `gateway ${res.gateway_model_count ?? 0} ${srcLabel} models`
            )
          );
        }
        if ((res.direct_updated_count ?? 0) > 0) {
          parts.push(
            t(
              `${res.direct_updated_count} 个直连渠道${(res.total_keys_synced ?? 0) > 0 ? `（${res.total_keys_synced} Keys）` : ''}`,
              `${res.direct_updated_count} direct channel(s)${(res.total_keys_synced ?? 0) > 0 ? ` (${res.total_keys_synced} Keys)` : ''}`
            )
          );
        }
        push(
          t(`已同步本机 Magpie：${parts.join(' + ')}${newHint}`, `Synced local Magpie: ${parts.join(' + ')}${newHint}`),
          'success'
        );
      } else if (!opts?.quietIfNone) {
        if (newCnt > 0) {
          push(
            t(
              `已刷新本机 Magpie：发现 ${newCnt} 个可导入新供应商，可点「从 Magpie 导入」`,
              `Refreshed local Magpie: ${newCnt} new provider(s) ready to import`
            ),
            'info'
          );
        } else {
          push(t('已刷新全部 AI 引擎数据', 'Refreshed all AI engine data'), 'info');
        }
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('同步本机 Magpie 失败', 'Failed to sync local Magpie'), 'error');
    } finally {
      if (profileId) {
        setSyncingProfileId(null);
      } else {
        setSyncingMagpie(false);
      }
    }
  };

  const handleRefreshAll = async () => {
    if (refreshingAll) return;
    setRefreshingAll(true);
    try {
      const hasMagpieProfiles = profiles.some((p) => Boolean(p.source_magpie_id));
      const tasks: Promise<unknown>[] = [loadAgentData()];
      if (tab === 'logs') tasks.push(loadCallsHistory());
      if (tab === 'skills' && selectedSkillName && !skillEditorDirty) {
        tasks.push(loadSkillContent(selectedSkillName));
      }
      if (meta?.edition === 'mother' && (hasMagpieProfiles || magpieStatus?.available)) {
        tasks.push(handleSyncMagpie('', { quietIfNone: false }));
      } else {
        tasks.push(loadLlmData(), loadMagpieStatus(true));
      }
      await Promise.all(tasks);
    } finally {
      setRefreshingAll(false);
    }
  };

  const handleActivateProfile = async (id: string) => {
    try {
      await apiFetch(`/api/llm/profiles/${encodeURIComponent(id)}/activate`, { method: 'POST' });
      setActiveId(id);
      push(t('已切换全局激活 LLM 供应商', 'Switched active LLM provider'), 'success');
      await loadLlmData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('激活失败', 'Activation failed'), 'error');
    }
  };

  const handleToggleProfileEnabled = async (p: LlmProfile, nextEnabled: boolean) => {
    if (togglingProfileId) return;
    setTogglingProfileId(p.id);
    setProfiles((prev) => prev.map((x) => (x.id === p.id ? { ...x, enabled: nextEnabled } : x)));
    try {
      await apiFetch('/api/llm/profiles', {
        method: 'POST',
        body: JSON.stringify(buildProfileUpsertPayload(p, { enabled: nextEnabled })),
      });
      push(
        nextEnabled
          ? t(`供应商「${p.name}」已启用`, `Provider "${p.name}" enabled`)
          : t(`供应商「${p.name}」已停用`, `Provider "${p.name}" disabled`),
        'info'
      );
      await loadLlmData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('切换启用状态失败', 'Failed to toggle provider state'), 'error');
      await loadLlmData();
    } finally {
      setTogglingProfileId(null);
    }
  };

  const handleSwitchPinnedModel = async (p: LlmProfile, modelId: string) => {
    if (!modelId || p.model === modelId || switchingModelId) return;
    setSwitchingModelId(`${p.id}:${modelId}`);
    const detectedCtx = resolveModelContextK(modelId, p.model_context_windows);
    const nextCtx = detectedCtx ?? 128;
    setProfiles((prev) =>
      prev.map((x) => (x.id === p.id ? { ...x, model: modelId, context_window_k: nextCtx } : x))
    );
    try {
      await apiFetch('/api/llm/profiles', {
        method: 'POST',
        body: JSON.stringify(
          buildProfileUpsertPayload(p, {
            model: modelId,
            context_window_k: nextCtx,
          })
        ),
      });
      push(
        detectedCtx
          ? t(
              `「${p.name}」已切换模型为 ${modelId}（上下文 ${formatContextWindowLabel(detectedCtx)}）`,
              `"${p.name}" switched to ${modelId} (context ${formatContextWindowLabel(detectedCtx)})`
            )
          : t(`「${p.name}」已切换模型为 ${modelId}`, `"${p.name}" switched to ${modelId}`),
        'success'
      );
      await loadLlmData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('切换模型失败', 'Failed to switch model'), 'error');
      await loadLlmData();
    } finally {
      setSwitchingModelId(null);
    }
  };

  const handleQuickTestProfile = async (p: LlmProfile) => {
    if (cardTestingId) return;
    setCardTestingId(p.id);
    try {
      const res = await apiFetch<LlmTestResult>(`/api/llm/profiles/${encodeURIComponent(p.id)}/test`, {
        method: 'POST',
        body: JSON.stringify({ model: p.model }),
      });
      setCardTestBadges((prev) => ({
        ...prev,
        [p.id]: { ok: Boolean(res.ok), latency_ms: res.latency_ms, error: res.error || res.detail },
      }));
      push(
        res.ok
          ? t(`「${p.name}」连通实测通过（${res.latency_ms ?? 0}ms）`, `"${p.name}" test passed (${res.latency_ms ?? 0}ms)`)
          : t(
              `「${p.name}」实测失败：${res.error || res.detail || '未知错误'}`,
              `"${p.name}" test failed: ${res.error || res.detail || 'Unknown error'}`
            ),
        res.ok ? 'success' : 'error'
      );
      await loadLlmData();
    } catch (e) {
      const msg = e instanceof Error ? e.message : t('连通测试异常', 'Connectivity test error');
      setCardTestBadges((prev) => ({ ...prev, [p.id]: { ok: false, error: msg } }));
      push(msg, 'error');
    } finally {
      setCardTestingId(null);
    }
  };

  const handleDeleteProfile = async (p: LlmProfile) => {
    const ok = await confirm({
      title: t(`删除供应商「${p.name}」？`, `Delete provider "${p.name}"?`),
      description: t(
        '删除后该供应商及其池内 API Key 配置将被移除，无法恢复。',
        'This removes the provider and its pooled API keys permanently.'
      ),
      confirmText: t('确认删除', 'Delete'),
      cancelText: t('取消', 'Cancel'),
      danger: true,
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/llm/profiles/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
      push(t(`已删除供应商「${p.name}」`, `Deleted provider "${p.name}"`), 'success');
      await Promise.all([loadLlmData(), loadMagpieStatus()]);
    } catch (e) {
      push(e instanceof Error ? e.message : t('删除失败', 'Delete failed'), 'error');
    }
  };

  const handleReorderProfiles = async (fromId: string, toId: string) => {
    if (!fromId || !toId || fromId === toId || reorderingProfiles) return;
    const sorted = [...profiles].sort((a, b) => (b.priority ?? 10) - (a.priority ?? 10));
    const fromIdx = sorted.findIndex((x) => x.id === fromId);
    const toIdx = sorted.findIndex((x) => x.id === toId);
    if (fromIdx === -1 || toIdx === -1) return;
    const next = [...sorted];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    const basePrio = Math.max(100, next.length * 10);
    const updated = next.map((p, idx) => ({ ...p, priority: Math.max(1, basePrio - idx * 10) }));
    setProfiles(updated);
    setReorderingProfiles(true);
    try {
      await Promise.all(
        updated.map((p) =>
          apiFetch('/api/llm/profiles', {
            method: 'POST',
            body: JSON.stringify(buildProfileUpsertPayload(p, { priority: p.priority })),
          })
        )
      );
      push(t('已按拖拽顺序更新故障转移优先级', 'Failover priorities updated'), 'success');
      await loadLlmData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('更新优先级失败', 'Failed to update priorities'), 'error');
      await loadLlmData();
    } finally {
      setReorderingProfiles(false);
    }
  };

  // ---------- Tab 2 & 3 Actions ----------

  const handleSaveAgentConfig = async (successToast?: string) => {
    if (savingAgent) return;
    setSavingAgent(true);
    try {
      const payload: AgentConfigData = {
        name: agentCfg.name.trim() || t('自主注册 Agent', 'Autonomous Registration Agent'),
        description: agentCfg.description.trim(),
        llm_profile_id: agentCfg.llm_profile_id,
        max_steps: Math.max(0, Math.min(1000, parseFiniteNumber(agentCfg.max_steps, 0))),
        default_permission_mode: agentCfg.default_permission_mode === 'full_access' ? 'full_access' : 'standard',
        github_research_enabled: agentCfg.github_research_enabled !== false,
        system_prompt: agentCfg.system_prompt,
        enabled_tools: agentCfg.enabled_tools,
        enabled_skills: agentCfg.enabled_skills,
      };
      await apiFetch('/api/agent/config', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      agentDirtyRef.current = false;
      setAgentDirty(false);
      push(successToast || t('Agent 配置已原子保存', 'Agent configuration saved'), 'success');
      await loadAgentData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('保存 Agent 配置失败', 'Failed to save Agent config'), 'error');
    } finally {
      setSavingAgent(false);
    }
  };

  const toggleTool = (toolName: string) => {
    const exists = agentCfg.enabled_tools.includes(toolName);
    patchAgent({
      enabled_tools: exists
        ? agentCfg.enabled_tools.filter((name) => name !== toolName)
        : [...agentCfg.enabled_tools, toolName],
    });
  };

  const toggleSkill = (skillName: string) => {
    const exists = agentCfg.enabled_skills.includes(skillName);
    patchAgent({
      enabled_skills: exists
        ? agentCfg.enabled_skills.filter((s) => s !== skillName)
        : [...agentCfg.enabled_skills, skillName],
    });
  };

  const loadSkillContent = useCallback(
    async (skillName: string) => {
      if (!skillName) return;
      selectedSkillNameRef.current = skillName;
      setSelectedSkillName(skillName);
      setSkillContent('');
      setSkillOriginalContent('');
      setSkillLoading(true);
      try {
        const res = await apiFetch<string | { content?: string; text?: string; skill?: { content?: string } }>(
          `/api/agent/skills/${encodeURIComponent(skillName)}`
        );
        if (selectedSkillNameRef.current !== skillName) return;
        const body =
          typeof res === 'string'
            ? res
            : String(res?.content ?? res?.skill?.content ?? res?.text ?? '');
        setSkillContent(body);
        setSkillOriginalContent(body);
      } catch (e) {
        if (selectedSkillNameRef.current === skillName) {
          push(
            e instanceof Error
              ? e.message
              : t(`读取 ${skillName} SKILL.md 失败`, `Failed to read ${skillName} SKILL.md`),
            'error'
          );
        }
      } finally {
        if (selectedSkillNameRef.current === skillName) {
          setSkillLoading(false);
        }
      }
    },
    [push, t]
  );

  useEffect(() => {
    if (tab !== 'skills' || skills.length === 0) return;
    if (selectedSkillName && skills.some((s) => s.name === selectedSkillName)) return;
    const firstTarget = skills.find((s) => agentCfg.enabled_skills.includes(s.name)) || skills[0];
    if (firstTarget) {
      void loadSkillContent(firstTarget.name);
    }
  }, [tab, skills, selectedSkillName, agentCfg.enabled_skills, loadSkillContent]);

  const handleSelectSkill = async (skill: AgentSkillItem) => {
    if (skill.name === selectedSkillName) return;
    if (switchingSkillConfirmRef.current) return;
    if (skillContent !== skillOriginalContent) {
      switchingSkillConfirmRef.current = true;
      try {
        const ok = await confirm({
          title: t('放弃未保存的 SKILL.md 修改？', 'Discard unsaved SKILL.md changes?'),
          description: t(
            `${selectedSkillName}/SKILL.md 有未保存的内容改动，切换技能将丢弃这些修改。`,
            `${selectedSkillName}/SKILL.md has unsaved edits. Switching skills will discard them.`
          ),
          confirmText: t('放弃并切换', 'Discard & Switch'),
          cancelText: t('继续编辑', 'Keep Editing'),
          danger: true,
        });
        if (!ok) return;
      } finally {
        switchingSkillConfirmRef.current = false;
      }
    }
    void loadSkillContent(skill.name);
  };

  const handleSaveSkillContent = async () => {
    if (!selectedSkillName || skillSaving) return;
    setSkillSaving(true);
    try {
      await apiFetch(`/api/agent/skills/${encodeURIComponent(selectedSkillName)}`, {
        method: 'POST',
        body: JSON.stringify({ content: skillContent }),
      });
      setSkillOriginalContent(skillContent);
      push(t(`已保存 ${selectedSkillName}/SKILL.md`, `Saved ${selectedSkillName}/SKILL.md`), 'success');
      await loadAgentData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('保存 SKILL.md 失败', 'Failed to save SKILL.md'), 'error');
    } finally {
      setSkillSaving(false);
    }
  };

  useSaveShortcut(
    () => {
      if (tab === 'skills' && skillContent !== skillOriginalContent && !skillLoading && !skillSaving) {
        void handleSaveSkillContent();
        return;
      }
      void handleSaveAgentConfig(
        tab === 'skills'
          ? t('Skill 注入配置已保存', 'Skill injection config saved')
          : t('Agent 配置已原子保存', 'Agent configuration saved')
      );
    },
    (tab === 'agent' || tab === 'skills') && !savingAgent && !skillSaving
  );

  // ---------- Tab 4 Actions ----------

  const handleApprovalDecision = async (id: string, decision: ApprovalDecisionAction) => {
    if (!id || approvalBusyId) return;
    setApprovalBusyId(id);
    try {
      const response = await apiFetch(`/api/agent/approvals/${encodeURIComponent(id)}`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      const resolved = resolveApprovalActionResult(id, decision, response);
      const status = resolved.status;
      push(
        resolved.permissionMode === 'full_access'
          ? t('已完全批准并开启该会话完全权限', 'Approved all and enabled Full Access for session')
          : approvalView(status, id, t).label,
        status === 'approved' ? 'success' : 'info'
      );
      setApprovals((prev) => prev.map((ap) =>
        (ap.approval_id || ap.id) === id && ap.status === 'pending' ? { ...ap, status } : ap
      ));
    } catch (e) {
      push(e instanceof Error ? e.message : t('审批操作失败', 'Approval action failed'), 'error');
    } finally {
      await Promise.all([loadAgentData(), refreshGlobalSessions()]);
      setApprovalBusyId(null);
    }
  };

  const openNewGuardModal = () => {
    setGuardDraft(emptyGuardDraft());
    setGuardModalOpen(true);
  };

  const openEditGuardModal = (rule: GuardRule) => {
    const low = (rule.policy || '').toLowerCase();
    const normPolicy: GuardPolicy =
      low === 'deny' || low === 'block' || low === 'forbid'
        ? 'deny'
        : low === 'allow' || low === 'pass'
          ? 'allow'
          : 'ask';
    setGuardDraft({
      id: rule.id,
      priority: parseFiniteNumber(rule.priority, 100),
      name: rule.name || '',
      tool: rule.tool || '*',
      pattern: rule.pattern || '',
      policy: normPolicy,
      enabled: Boolean(rule.enabled),
      description: rule.description || '',
    });
    setGuardModalOpen(true);
  };

  const handleSaveGuardRule = async () => {
    if (!guardDraft.name.trim()) {
      push(t('请填写守卫规则名称', 'Please enter a guard rule name'), 'error');
      return;
    }
    setSavingGuard(true);
    try {
      await apiFetch('/api/agent/guard', {
        method: 'POST',
        body: JSON.stringify({
          id: guardDraft.id || '',
          priority: Math.max(0, Math.min(1000, parseFiniteNumber(guardDraft.priority, 50))),
          name: guardDraft.name.trim(),
          tool: guardDraft.tool.trim() || '*',
          pattern: guardDraft.pattern.trim() || '.*',
          policy: guardDraft.policy,
          enabled: guardDraft.enabled,
          description: guardDraft.description.trim(),
        }),
      });
      push(guardDraft.id ? t('拦截规则已更新', 'Guard rule updated') : t('已新增拦截规则', 'Guard rule added'), 'success');
      setGuardModalOpen(false);
      await loadAgentData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('保存守卫规则失败', 'Failed to save guard rule'), 'error');
    } finally {
      setSavingGuard(false);
    }
  };

  const handleToggleGuardRule = async (rule: GuardRule) => {
    if (guardBusyId) return;
    setGuardBusyId(rule.id);
    try {
      await apiFetch('/api/agent/guard', {
        method: 'POST',
        body: JSON.stringify({ ...rule, enabled: !rule.enabled }),
      });
      setGuardRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, enabled: !r.enabled } : r)));
      push(
        !rule.enabled
          ? t(`规则「${rule.name}」已启用`, `Rule "${rule.name}" enabled`)
          : t(`规则「${rule.name}」已停用`, `Rule "${rule.name}" disabled`),
        'info'
      );
    } catch (e) {
      push(e instanceof Error ? e.message : t('切换规则状态失败', 'Failed to toggle rule state'), 'error');
    } finally {
      setGuardBusyId(null);
    }
  };

  const handleDeleteGuardRule = async (rule: GuardRule) => {
    if (guardBusyId) return;
    const ok = await confirm({
      title: t(`删除守卫规则「${rule.name}」？`, `Delete guard rule "${rule.name}"?`),
      description: t('删除后该工具参数拦截规则立即失效。', 'This tool guard rule will stop applying immediately.'),
      confirmText: t('确认删除', 'Delete'),
      cancelText: t('取消', 'Cancel'),
      danger: true,
    });
    if (!ok) return;
    setGuardBusyId(rule.id);
    try {
      await apiFetch(`/api/agent/guard/${encodeURIComponent(rule.id)}`, { method: 'DELETE' });
      push(t(`已删除规则「${rule.name}」`, `Deleted rule "${rule.name}"`), 'success');
      await loadAgentData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('删除规则失败', 'Failed to delete rule'), 'error');
    } finally {
      setGuardBusyId(null);
    }
  };

  const handleGuardDryRun = async () => {
    if (dryRunning) return;
    const raw = dryRunArgs.trim();
    let parsedArgs: Record<string, unknown> = {};
    if (raw) {
      try {
        const val = JSON.parse(raw);
        if (!val || typeof val !== 'object' || Array.isArray(val)) {
          push(
            t(
              '模拟参数必须是合法 JSON 对象（例如 {"path": "core/mail.py"}）',
              'Dry-run arguments must be a JSON object (e.g. {"path": "core/mail.py"})'
            ),
            'error'
          );
          return;
        }
        parsedArgs = val as Record<string, unknown>;
      } catch {
        push(
          t(
            '模拟参数 JSON 语法无效，请输入合法的 JSON 对象（例如 {"cmd": "ls"}）',
            'Invalid JSON syntax. Enter a valid JSON object (e.g. {"cmd": "ls"}).'
          ),
          'error'
        );
        return;
      }
    }
    setDryRunning(true);
    try {
      const res = await apiFetch<GuardDryRunResult>('/api/agent/guard/test', {
        method: 'POST',
        body: JSON.stringify({ tool: dryRunTool || '*', args: parsedArgs }),
      });
      setDryRunResult(res);
    } catch (e) {
      push(e instanceof Error ? e.message : t('试跑规则检测失败', 'Guard dry-run failed'), 'error');
    } finally {
      setDryRunning(false);
    }
  };

  // ---------- Tab 5 Actions (Call Inspector) ----------

  const handleInspectCall = async (call: LlmCallLog) => {
    const cid = call.id || '';
    if (cid && selectedCallIdRef.current === cid) {
      selectedCallIdRef.current = '';
      setSelectedCallId('');
      setSelectedCallDetail(null);
      setCallDetailLoading(false);
      setInspectorModalOpen(false);
      return;
    }
    if (!cid) {
      selectedCallIdRef.current = '';
      setSelectedCallId('');
      setSelectedCallDetail(call);
      return;
    }
    selectedCallIdRef.current = cid;
    setSelectedCallId(cid);
    setSelectedCallDetail(call);
    setCallDetailLoading(true);
    try {
      const res = await apiFetch<LlmCallLog | { ok?: boolean; call?: LlmCallLog }>(
        `/api/llm/calls/${encodeURIComponent(cid)}`
      );
      if (selectedCallIdRef.current !== cid) return;
      const detail = ('call' in res && res.call ? res.call : res) as LlmCallLog;
      setSelectedCallDetail({ ...call, ...detail });
    } catch (e) {
      if (selectedCallIdRef.current === cid) {
        push(e instanceof Error ? e.message : t('加载调用报文详情失败', 'Failed to load call payload'), 'error');
      }
    } finally {
      if (selectedCallIdRef.current === cid) {
        setCallDetailLoading(false);
      }
    }
  };

  // ---------- Computed ----------

  const sortedProfiles = useMemo(
    () => [...profiles].sort((a, b) => (b.priority ?? 10) - (a.priority ?? 10)),
    [profiles]
  );

  const poolSummary = useMemo(() => {
    let usableCount = 0;
    let totalKeys = 0;
    let trippedCount = 0;
    for (const p of profiles) {
      const isEnabled = p.enabled !== false;
      const hasKey = profileHasKey(p);
      const usable = isEnabled && (hasKey || isLocalEndpoint(p.base_url));
      const inPool = !p.excluded;
      if (usable && inPool) usableCount += 1;
      totalKeys += profileKeyStats(p).total;
      if (resolveProfileHealth(p, healthMap, isEn).tripped) trippedCount += 1;
    }
    return { usableCount, totalKeys, trippedCount };
  }, [profiles, healthMap, isEn]);

  const poolReady = poolEnabled && poolSummary.usableCount >= 2;

  const approvalRows = useMemo(
    () => approvals.map((ap) => ({ ap, view: approvalView(ap.status, approvalIdOf(ap), t) })),
    [approvals, t]
  );
  const pendingApprovals = approvalRows.filter(({ view }) => view.actionable);
  const resolvedApprovals = approvalRows.filter(({ view }) => !view.actionable && view.state !== 'unknown');
  const pendingApprovalsCount = pendingApprovals.length;
  const filteredApprovals = approvalFilter === 'pending' ? pendingApprovals
    : approvalFilter === 'resolved' ? resolvedApprovals : approvalRows;

  const toolRiskCounts = useMemo(() => {
    const counts = { all: availableTools.length, read: 0, write: 0, exec: 0 };
    for (const tool of availableTools) {
      counts[normalizeRisk(tool.risk)] += 1;
    }
    return counts;
  }, [availableTools]);

  const filteredTools = useMemo(() => {
    if (toolRiskFilter === 'all') return availableTools;
    return availableTools.filter((tool) => normalizeRisk(tool.risk) === toolRiskFilter);
  }, [availableTools, toolRiskFilter]);

  const filteredSkills = useMemo(() => {
    const q = skillSearch.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter(
      (s) => s.name.toLowerCase().includes(q) || (s.description || '').toLowerCase().includes(q)
    );
  }, [skills, skillSearch]);

  const activeSkill = useMemo(
    () => (selectedSkillName ? skills.find((s) => s.name === selectedSkillName) || null : null),
    [skills, selectedSkillName]
  );

  const skillEditorDirty = skillContent !== skillOriginalContent;
  const skillEditorSizeKb = useMemo(() => new Blob([skillContent]).size / 1024, [skillContent]);
  const skillLineCount = useMemo(() => (skillContent ? skillContent.split(/\r?\n/).length : 0), [skillContent]);

  const selectedSkillsKb = useMemo(() => {
    const set = new Set(agentCfg.enabled_skills);
    return skills.filter((s) => set.has(s.name)).reduce((acc, s) => acc + (Number(s.size_kb) || 0), 0);
  }, [skills, agentCfg.enabled_skills]);

  const callsList = persistedCalls ?? recentCalls;

  const profileTelemetryMap = useMemo(() => {
    type Acc = { count: number; latSum: number; latCnt: number; tokSSum: number; tokSCnt: number };
    const byId = new Map<string, Acc>();
    const byName = new Map<string, Acc>();
    const addCall = (map: Map<string, Acc>, key: string | undefined, c: LlmCallLog) => {
      if (!key) return;
      const cur = map.get(key) || { count: 0, latSum: 0, latCnt: 0, tokSSum: 0, tokSCnt: 0 };
      cur.count += 1;
      if (typeof c.latency_ms === 'number' && Number.isFinite(c.latency_ms) && c.latency_ms > 0) {
        cur.latSum += c.latency_ms;
        cur.latCnt += 1;
      }
      if (typeof c.tok_s === 'number' && Number.isFinite(c.tok_s) && c.tok_s > 0) {
        cur.tokSSum += c.tok_s;
        cur.tokSCnt += 1;
      }
      map.set(key, cur);
    };
    for (const c of recentCalls) {
      const ok = c.ok !== undefined ? c.ok : !c.error && (c.status === 'ok' || c.status === 200 || c.status === 'success');
      if (!ok) continue;
      addCall(byId, c.profile_id, c);
      addCall(byName, c.profile_name, c);
    }
    const resolve = (p: LlmProfile): { count: number; avgLatency: number; avgTokS: number } | null => {
      const acc = byId.get(p.id) || byName.get(p.name);
      if (!acc || (acc.latCnt === 0 && acc.tokSCnt === 0)) return null;
      return {
        count: acc.count,
        avgLatency: acc.latCnt > 0 ? Math.round(acc.latSum / acc.latCnt) : 0,
        avgTokS: acc.tokSCnt > 0 ? acc.tokSSum / acc.tokSCnt : 0,
      };
    };
    const out = new Map<string, { count: number; avgLatency: number; avgTokS: number }>();
    for (const p of profiles) {
      const metric = resolve(p);
      if (metric) out.set(p.id, metric);
    }
    return out;
  }, [recentCalls, profiles]);

  const toggleCallSort = (col: CallSortBy) => {
    if (callSortBy === col) {
      setCallSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setCallSortBy(col);
      setCallSortDir(col === 'model' ? 'asc' : 'desc');
    }
  };

  const renderSortIcon = (col: CallSortBy, showIdle = true) => {
    if (callSortBy === col) {
      return callSortDir === 'asc' ? (
        <ArrowUp className="h-3 w-3 shrink-0 text-zinc-900 dark:text-zinc-100" />
      ) : (
        <ArrowDown className="h-3 w-3 shrink-0 text-zinc-900 dark:text-zinc-100" />
      );
    }
    if (!showIdle) return null;
    return <ArrowUpDown className="h-3 w-3 shrink-0 text-zinc-400 dark:text-zinc-500" />;
  };

  const filteredCalls = useMemo(() => {
    const q = debouncedLogSearch.trim().toLowerCase();
    return callsList.filter((c) => {
      const ok = c.ok !== undefined ? c.ok : !c.error && (c.status === 'ok' || c.status === 200 || c.status === 'success');
      if (logFilter === 'ok' && !ok) return false;
      if (logFilter === 'fail' && ok) return false;
      if (!q) return true;
      return `${c.profile_name} ${c.model} ${c.error || ''}`.toLowerCase().includes(q);
    });
  }, [callsList, logFilter, debouncedLogSearch]);

  const sortedCalls = useMemo(() => {
    const dir = callSortDir === 'asc' ? 1 : -1;
    const compareNullableNum = (a: number | null, b: number | null): number => {
      if (a === null && b === null) return 0;
      if (a === null) return 1;
      if (b === null) return -1;
      return (a - b) * dir;
    };
    return filteredCalls
      .map((call, idx) => ({ call, idx }))
      .sort((a, b) => {
        let cmp = 0;
        switch (callSortBy) {
          case 'time':
            cmp = compareNullableNum(parseCallTimestampMs(a.call), parseCallTimestampMs(b.call));
            break;
          case 'model':
            cmp = (a.call.model || '').toLowerCase().localeCompare((b.call.model || '').toLowerCase()) * dir;
            break;
          case 'latency':
            cmp = compareNullableNum(
              typeof a.call.latency_ms === 'number' && Number.isFinite(a.call.latency_ms) ? a.call.latency_ms : null,
              typeof b.call.latency_ms === 'number' && Number.isFinite(b.call.latency_ms) ? b.call.latency_ms : null
            );
            break;
          case 'ttft':
            cmp = compareNullableNum(
              typeof a.call.ttft_ms === 'number' && Number.isFinite(a.call.ttft_ms) && a.call.ttft_ms > 0
                ? a.call.ttft_ms
                : null,
              typeof b.call.ttft_ms === 'number' && Number.isFinite(b.call.ttft_ms) && b.call.ttft_ms > 0
                ? b.call.ttft_ms
                : null
            );
            break;
          case 'tok_s':
            cmp = compareNullableNum(
              typeof a.call.tok_s === 'number' && Number.isFinite(a.call.tok_s) && a.call.tok_s > 0
                ? a.call.tok_s
                : null,
              typeof b.call.tok_s === 'number' && Number.isFinite(b.call.tok_s) && b.call.tok_s > 0
                ? b.call.tok_s
                : null
            );
            break;
          case 'tokens': {
            const aTok =
              (Number(a.call.input_tokens ?? a.call.prompt_tokens ?? 0) || 0) +
              (Number(a.call.output_tokens ?? a.call.completion_tokens ?? 0) || 0);
            const bTok =
              (Number(b.call.input_tokens ?? b.call.prompt_tokens ?? 0) || 0) +
              (Number(b.call.output_tokens ?? b.call.completion_tokens ?? 0) || 0);
            cmp = (aTok - bTok) * dir;
            break;
          }
          case 'cache':
            cmp = compareNullableNum(computeCallCachePct(a.call), computeCallCachePct(b.call));
            break;
        }
        return cmp !== 0 ? cmp : a.idx - b.idx;
      })
      .map((item) => item.call);
  }, [filteredCalls, callSortBy, callSortDir]);

  const callStats = useMemo(() => {
    const total = filteredCalls.length;
    let okCount = 0;
    let totalLatency = 0;
    let ttftSum = 0;
    let ttftCount = 0;
    let inTok = 0;
    let outTok = 0;
    let cacheReadTok = 0;
    let hasCacheMetric = false;
    let tokSSum = 0;
    let tokSCount = 0;
    for (const c of filteredCalls) {
      const ok = c.ok !== undefined ? c.ok : !c.error && (c.status === 'ok' || c.status === 200 || c.status === 'success');
      if (ok) okCount += 1;
      totalLatency += Number(c.latency_ms) || 0;
      if (typeof c.ttft_ms === 'number' && Number.isFinite(c.ttft_ms) && c.ttft_ms > 0) {
        ttftSum += c.ttft_ms;
        ttftCount += 1;
      }
      inTok += Number(c.input_tokens ?? c.prompt_tokens ?? 0);
      outTok += Number(c.output_tokens ?? c.completion_tokens ?? 0);
      if (c.cache_read_tokens !== undefined) {
        hasCacheMetric = true;
        cacheReadTok += Number(c.cache_read_tokens) || 0;
      }
      if (typeof c.tok_s === 'number' && Number.isFinite(c.tok_s) && c.tok_s > 0) {
        tokSSum += c.tok_s;
        tokSCount += 1;
      }
    }
    const cacheDenom = cacheReadTok > inTok ? inTok + cacheReadTok : inTok;
    return {
      total,
      successRate: total ? Math.round((okCount / total) * 100) : 0,
      avgLatency: total ? Math.round(totalLatency / total) : 0,
      avgTtft: ttftCount > 0 ? Math.round(ttftSum / ttftCount) : 0,
      inTok,
      outTok,
      cacheReadTok,
      cacheHitPct: hasCacheMetric && cacheDenom > 0 ? Math.min(100, Math.round((cacheReadTok / cacheDenom) * 100)) : null,
      avgTokS: tokSCount > 0 ? tokSSum / tokSCount : 0,
    };
  }, [filteredCalls]);

  const sortedGuardRules = useMemo(
    () => [...guardRules].sort((a, b) => parseFiniteNumber(b.priority, 0) - parseFiniteNumber(a.priority, 0)),
    [guardRules]
  );

  const dryRunToolOptions = useMemo(() => {
    const opts = [
      { value: '*', label: t('*（全部工具通配）', '* (All Tools)'), hint: t('匹配任意工具名', 'Matches any tool name') },
    ];
    for (const tool of availableTools) {
      opts.push({
        value: tool.name,
        label: tool.name,
        hint: tool.label || tool.description?.slice(0, 36),
      });
    }
    return opts;
  }, [availableTools, t]);

  const llmBindOptions = useMemo(() => {
    const opts = [
      {
        value: '',
        label: t('跟随全局激活配置（默认）', 'Follow Global Active (Default)'),
        hint: t('自动跟随 LLM 模型池星标配置或故障转移池', 'Follows active starred LLM provider or failover pool'),
      },
    ];
    for (const p of profiles) {
      opts.push({
        value: p.id,
        label: p.name,
        hint: `${p.model} · ${p.format.toUpperCase()}`,
      });
    }
    return opts;
  }, [profiles, t]);

  const isCommunity = meta?.edition === 'community';
  const hubTabs: Array<HubTabItem<EngineTab>> = [
    {
      id: 'profiles',
      label: isCommunity ? t('模型接口', 'Models') : t('模型池', 'Model Pool'),
      icon: <Cpu className="h-3.5 w-3.5" />,
      badge: profiles.length,
    },
    { id: 'agent', label: t('Agent 配置', 'Agent'), icon: <Bot className="h-3.5 w-3.5" /> },
    ...(!isCommunity
      ? [
          {
            id: 'skills' as EngineTab,
            label: t('Skill 技能', 'Skills'),
            icon: <BookOpen className="h-3.5 w-3.5" />,
            badge: `${agentCfg.enabled_skills.length}/${skills.length}`,
          },
          {
            id: 'intercept' as EngineTab,
            label: t('拦截与审批', 'Guards'),
            icon: <Shield className="h-3.5 w-3.5" />,
            badge:
              pendingApprovalsCount > 0
                ? { text: t(`${pendingApprovalsCount} 待批`, `${pendingApprovalsCount} pending`), tone: 'amber' as const }
                : guardRules.length,
          },
        ]
      : []),
    {
      id: 'logs',
      label: t('调用日志', 'Call Logs'),
      icon: <FileText className="h-3.5 w-3.5" />,
      badge: callsList.length,
    },
  ];

  const magpieProvidersCount = magpieStatus?.providers?.length || 0;
  const magpieKeysTotal =
    magpieStatus?.total_keys ??
    (magpieStatus?.providers || []).reduce((sum, p) => sum + (Number(p.key_count) || 0), 0);

  const handleTabChange = async (next: EngineTab) => {
    if (next === tab) return;
    if (tab === 'agent' && agentDirtyRef.current) {
      const ok = await confirm({
        title: t('放弃未保存的 Agent 配置更改？', 'Discard unsaved Agent config changes?'),
        description: t(
          '当前 Agent 配置存在尚未保存的修改，切换子标签将放弃草稿改动。',
          'Unsaved Agent configuration changes will be lost if you switch tabs.'
        ),
        confirmText: t('放弃并切换', 'Discard & Switch'),
        cancelText: t('继续编辑', 'Keep Editing'),
        danger: true,
      });
      if (!ok) return;
      agentDirtyRef.current = false;
      setAgentDirty(false);
      void loadAgentData();
    } else if (tab === 'skills' && (skillEditorDirty || agentDirtyRef.current)) {
      const ok = await confirm({
        title: t('放弃未保存的 Skill 更改？', 'Discard unsaved Skill changes?'),
        description: t(
          '当前 SKILL.md 或技能启用配置存在尚未保存的改动，确认放弃并切换标签吗？',
          'Unsaved SKILL.md or skill toggle changes will be lost if you switch tabs.'
        ),
        confirmText: t('放弃并切换', 'Discard & Switch'),
        cancelText: t('继续编辑', 'Keep Editing'),
        danger: true,
      });
      if (!ok) return;
      if (skillEditorDirty) setSkillContent(skillOriginalContent);
      if (agentDirtyRef.current) {
        agentDirtyRef.current = false;
        setAgentDirty(false);
        void loadAgentData();
      }
    }
    setInternalTab(next);
    onTabChange?.(next);
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      {/* 顶部统一 HubTabBar (5-Tab) */}
      <HubTabBar
        tabs={hubTabs}
        activeTab={tab}
        onChange={(next) => void handleTabChange(next)}
      />

      {/* ==================== TAB 1: 模型池 (Magpie + ARTEX 融合卡片视图) ==================== */}
      {tab === 'profiles' && (
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
          {/* 单行紧凑总控栏 */}
          <Card className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2.5">
              {/* 子视图分段切换：供应商卡片 | 重试与退避（开源社区版单节点无需退避子视图） */}
              {!isCommunity && (
                <>
                  <div className="inline-flex h-8 items-center gap-0.5 rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-950">
                    <button
                      type="button"
                      onClick={() => setPoolSubView('cards')}
                      className={cn(
                        'inline-flex h-full items-center rounded-md px-2.5 text-[11.5px] font-medium transition-colors cursor-pointer',
                        poolSubView === 'cards'
                          ? 'bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50'
                          : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                      )}
                    >
                      {t('供应商卡片', 'Providers')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPoolSubView('retry')}
                      className={cn(
                        'inline-flex h-full items-center rounded-md px-2.5 text-[11.5px] font-medium transition-colors cursor-pointer',
                        poolSubView === 'retry'
                          ? 'bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50'
                          : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                      )}
                    >
                      {t('重试与退避', 'Retry & Backoff')}
                    </button>
                  </div>

                  <span className="hidden h-4 w-px bg-zinc-200 sm:inline-block dark:bg-zinc-800" />
                </>
              )}

              {/* 运行模式与状态胶囊组 */}
              <div className="flex flex-wrap items-center gap-1.5">
                {profiles.length === 0 ? (
                  <Badge tone="neutral">{t('待配置模型', 'No Models Yet')}</Badge>
                ) : poolReady ? (
                  <Badge tone="emerald">
                    {t(`轮询就绪 · ${poolSummary.usableCount} 节点`, `Pool Ready · ${poolSummary.usableCount} nodes`)}
                  </Badge>
                ) : (
                  <Badge tone="neutral">{t('单节点直连', 'Direct Mode')}</Badge>
                )}

                {poolSummary.totalKeys > 0 && (
                  <Badge tone="neutral" className="font-mono tabular-nums">
                    <KeyRound className="h-3 w-3 text-zinc-400" />
                    <span>{poolSummary.totalKeys} Keys</span>
                  </Badge>
                )}

                {poolSummary.trippedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (meta?.edition === 'community') {
                        void apiFetch('/api/llm/pool/reset', { method: 'POST', body: JSON.stringify({}) })
                          .then(() => {
                            push(t('已重置冷却节点状态', 'Cooldown nodes reset'), 'success');
                            return loadLlmData();
                          })
                          .catch((e) => push(e instanceof Error ? e.message : t('重置失败', 'Reset failed'), 'error'));
                        return;
                      }
                      setPoolSheetOpen(true);
                    }}
                    className="cursor-pointer"
                    title={
                      meta?.edition === 'community'
                        ? t('点击立即重置熔断冷却状态', 'Click to reset tripped cooldown state')
                        : t('点击打开轮询配置抽屉一键恢复', 'Click to open pool settings and restore')
                    }
                  >
                    <Badge tone="rose" className="font-mono tabular-nums">
                      {t(`${poolSummary.trippedCount} 节点熔断`, `${poolSummary.trippedCount} tripped`)}
                    </Badge>
                  </button>
                )}

                {recordBodies && (
                  <Badge tone="neutral" className="hidden text-[10.5px] sm:inline-flex">
                    <Code2 className="h-3 w-3 text-zinc-400" />
                    <span>{t('报文录制中', 'Recording Bodies')}</span>
                  </Badge>
                )}
              </div>
            </div>

            <div data-tour="ai-engine-actions" className="flex shrink-0 items-center gap-1.5">
              {magpieStatus?.available && (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      void loadMagpieStatus(true);
                      setMagpieModalOpen(true);
                    }}
                    title={t('从本机 Magpie 选择供应商导入多 Key 轮换池', 'Import providers and multi-key pools from local Magpie')}
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>
                      {magpieProvidersCount > 0
                        ? t(`Magpie 导入 (${magpieProvidersCount})`, `Magpie Import (${magpieProvidersCount})`)
                        : t('Magpie 导入', 'Magpie Import')}
                    </span>
                  </Button>
                  {meta?.edition === 'mother' && (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={refreshingAll || syncingMagpie}
                      onClick={() => void handleSyncMagpie('')}
                      title={t(
                        '一键同步全部已关联 Magpie 供应商的密钥与模型目录',
                        'Sync keys and model catalogs for all linked Magpie providers'
                      )}
                    >
                      <RefreshCw className={cn('h-3.5 w-3.5', (refreshingAll || syncingMagpie) && 'animate-spin')} />
                      <span>{syncingMagpie ? t('同步中…', 'Syncing…') : t('同步 Magpie', 'Sync Magpie')}</span>
                    </Button>
                  )}
                </>
              )}

              {!isCommunity && (
                <Button variant="secondary" size="sm" onClick={() => setPoolSheetOpen(true)}>
                  <span
                    className={cn(
                      'h-2 w-2 rounded-full',
                      poolReady ? 'bg-emerald-500' : 'bg-zinc-400 dark:bg-zinc-600'
                    )}
                  />
                  <span>{t('轮询配置', 'Pool Settings')}</span>
                </Button>
              )}

              <Button variant="primary" size="sm" onClick={() => openCreateSheet(null)}>
                <Plus className="h-3.5 w-3.5" />
                <span>{t('新建供应商', 'New Provider')}</span>
              </Button>
            </div>
          </Card>

          {/* 子视图 A：供应商卡片画布（1280px 宽松 2 列，2xl 3 列） */}
          {poolSubView === 'cards' ? (
            <div className="stream-scroller min-h-0 flex-1 overflow-y-auto pr-0.5">
              {llmLoading ? (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <div
                      key={i}
                      className="h-44 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/60"
                    />
                  ))}
                </div>
              ) : profiles.length === 0 ? (
                /* 零配置居中欢迎画布 */
                <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center gap-4 py-4">
                  {magpieStatus?.available ? (
                    <Card className="w-full p-5">
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="flex items-start gap-3">
                          <ProviderIcon
                            name="Magpie"
                            baseUrl={magpieStatus.gateway_addr ? `http://${magpieStatus.gateway_addr}` : undefined}
                            size="lg"
                          />
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                                {t(
                                  `检测到本机 Magpie（含 ${magpieProvidersCount} 个供应商 · ${magpieKeysTotal} 把 Key）`,
                                  `Local Magpie detected (${magpieProvidersCount} providers · ${magpieKeysTotal} keys)`
                                )}
                              </h3>
                              {magpieStatus.gateway_online && (
                                <Badge tone="emerald" className="text-[10px]">
                                  {t('网关在线', 'Gateway Online')}
                                </Badge>
                              )}
                            </div>
                            <p className="mt-1 text-xs leading-5 text-zinc-500 dark:text-zinc-400">
                              {t(
                                '可直接勾选导入供应商及全量多 Key 轮换池独立运行，或一键挂载本机 Magpie 统一网关。',
                                'Import providers and their full multi-key rotation pools to run standalone, or connect directly to the local Magpie gateway.'
                              )}
                            </p>
                          </div>
                        </div>
                      </div>
                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        <Button variant="primary" size="sm" onClick={() => setMagpieModalOpen(true)}>
                          <Download className="h-3.5 w-3.5" />
                          <span>{t('选择供应商导入（独立多 Key 运行）', 'Select Providers to Import')}</span>
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={quickGatewayBusy}
                          onClick={() => void handleQuickAddMagpieGateway()}
                        >
                          {quickGatewayBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Radio className="h-3.5 w-3.5" />
                          )}
                          <span>
                            {t('一键直连本机 Magpie 网关', 'Connect Local Magpie Gateway')}
                            {magpieStatus.gateway_addr ? ` (${magpieStatus.gateway_addr})` : ''}
                          </span>
                        </Button>
                      </div>
                    </Card>
                  ) : (
                    <div className="text-center">
                      <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
                        <Cpu className="h-5 w-5" />
                      </div>
                      <h3 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">
                        {t('配置首个 LLM 供应商以启动自主注册 Agent', 'Configure your first LLM provider to start the Agent')}
                      </h3>
                      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                        {t(
                          '支持 OpenAI Chat / Responses / Anthropic 协议、多 Key 轮换池与自动故障转移。',
                          'Supports OpenAI Chat / Responses / Anthropic, multi-key rotation pools, and automatic failover.'
                        )}
                      </p>
                    </div>
                  )}

                  {/* 快捷预设入口 */}
                  <Card className="w-full p-4">
                    <div className="mb-2.5 flex items-center justify-between">
                      <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        {t('或选择常用服务商快速创建：', 'Or quick-start from a preset provider:')}
                      </span>
                      <Button variant="ghost" size="sm" onClick={() => openCreateSheet(null)} className="h-7 text-xs">
                        <Plus className="h-3.5 w-3.5" />
                        <span>{t('自定义空白供应商', 'Custom Blank Provider')}</span>
                      </Button>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {PROVIDER_PRESETS.map((pr) => (
                        <button
                          key={pr.label}
                          type="button"
                          onClick={() => openCreateSheet(pr)}
                          className="flex items-center gap-2.5 rounded-xl border border-zinc-200/90 bg-zinc-50/70 px-3 py-2.5 text-left transition-colors hover:border-zinc-400 hover:bg-white dark:border-zinc-800 dark:bg-zinc-950/60 dark:hover:border-zinc-600 dark:hover:bg-zinc-900 cursor-pointer"
                        >
                          <ProviderIcon name={pr.name} baseUrl={pr.base_url} model={pr.model} format={pr.format} size="sm" />
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                              {isEn && pr.labelEn ? pr.labelEn : pr.label}
                            </div>
                            <div className="truncate font-mono text-[10px] text-zinc-400">{pr.model}</div>
                          </div>
                        </button>
                      ))}
                    </div>
                  </Card>
                </div>
              ) : (
                /* 供应商卡片网格（支持拖拽排序优先级，1280px 宽松 2 列，2xl 3 列） */
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3">
                  {sortedProfiles.map((p) => {
                    const isActive = p.id === activeId || Boolean(p.active || p.is_active);
                    const isEnabled = p.enabled !== false;
                    const health = resolveProfileHealth(p, healthMap, isEn);
                    const fmt = formatBadgeMeta(p.format);
                    const keyStats = profileKeyStats(p);
                    const masked = p.api_key_hint || p.api_key_masked || p.masked_key || '';
                    const pinned = p.pinned_models || [];
                    const isDragging = draggingProfileId === p.id;
                    const isDragOver = dragOverProfileId === p.id && draggingProfileId && draggingProfileId !== p.id;
                    const testBadge = cardTestBadges[p.id];
                    const isCardTesting = cardTestingId === p.id;
                    const telemetry = profileTelemetryMap.get(p.id);

                    return (
                      <div
                        key={p.id}
                        draggable={dragHandleProfileId === p.id}
                        onDragStart={(e) => {
                          setDraggingProfileId(p.id);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', p.id);
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (dragOverProfileId !== p.id) setDragOverProfileId(p.id);
                        }}
                        onDragLeave={() => {
                          if (dragOverProfileId === p.id) setDragOverProfileId(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const from = draggingProfileId || e.dataTransfer.getData('text/plain');
                          setDragHandleProfileId(null);
                          setDraggingProfileId(null);
                          setDragOverProfileId(null);
                          void handleReorderProfiles(from, p.id);
                        }}
                        onDragEnd={() => {
                          setDragHandleProfileId(null);
                          setDraggingProfileId(null);
                          setDragOverProfileId(null);
                        }}
                        onMouseUp={() => {
                          if (!draggingProfileId && dragHandleProfileId === p.id) {
                            setDragHandleProfileId(null);
                          }
                        }}
                        className={cn(
                          'group flex flex-col justify-between rounded-xl border p-3.5 transition-all',
                          isActive
                            ? 'border-amber-400/75 bg-amber-50/20 shadow-xs dark:border-amber-600/50 dark:bg-amber-950/15'
                            : 'border-zinc-200/90 bg-white hover:border-zinc-300 dark:border-zinc-800/90 dark:bg-zinc-900/70 dark:hover:border-zinc-700',
                          !isEnabled && 'opacity-60',
                          isDragging && 'scale-[0.98] opacity-40',
                          isDragOver && 'border-sky-500 ring-2 ring-sky-500/35'
                        )}
                      >
                        <div className="space-y-2.5">
                          {/* Card Header */}
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                title={t('拖拽调整故障转移优先级', 'Drag to reorder failover priority')}
                                onMouseDown={() => setDragHandleProfileId(p.id)}
                                onMouseUp={() => setDragHandleProfileId(null)}
                                className="shrink-0 text-zinc-500 transition-colors group-hover:text-zinc-700 dark:text-zinc-500 dark:group-hover:text-zinc-300 cursor-grab active:cursor-grabbing"
                              >
                                <GripVertical className="h-3.5 w-3.5" />
                              </span>
                              <ProviderIcon
                                name={p.name}
                                baseUrl={p.base_url}
                                model={p.model}
                                format={p.format}
                                iconUrl={p.icon_url}
                                size="md"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  {isActive && <Star className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-500" />}
                                  <button
                                    type="button"
                                    onClick={() => openEditSheet(p)}
                                    className="truncate text-left text-[13.5px] font-semibold text-zinc-950 hover:underline dark:text-zinc-50 cursor-pointer"
                                    title={p.name}
                                  >
                                    {p.name}
                                  </button>
                                </div>
                                <div
                                  className="truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400"
                                  title={p.model}
                                >
                                  {p.model}
                                </div>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              <Badge tone={health.tone} className="px-1.5 py-0.5 text-[10.5px]">
                                <span title={health.detail}>{health.label}</span>
                              </Badge>
                              <ToggleSwitch
                                size="sm"
                                ariaLabel={
                                  isEnabled
                                    ? t(`停用供应商 ${p.name}`, `Disable provider ${p.name}`)
                                    : t(`启用供应商 ${p.name}`, `Enable provider ${p.name}`)
                                }
                                checked={isEnabled}
                                disabled={togglingProfileId === p.id}
                                onChange={(v) => void handleToggleProfileEnabled(p, v)}
                              />
                            </div>
                          </div>

                          {/* Card Meta Row */}
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <Badge tone={fmt.tone} className="px-1.5 py-0 font-mono text-[10px]">
                              {fmt.label}
                            </Badge>

                            {keyStats.total > 1 ? (
                              <Badge
                                tone={keyStats.resting > 0 ? 'amber' : 'emerald'}
                                className="px-1.5 py-0 font-mono text-[10px]"
                              >
                                <KeyRound className="h-2.5 w-2.5" />
                                <span>
                                  {keyStats.total} Keys
                                  {keyStats.resting > 0
                                    ? t(
                                        ` · ${keyStats.healthy} 可用 / ${keyStats.resting} 冷却`,
                                        ` · ${keyStats.healthy} ready / ${keyStats.resting} resting`
                                      )
                                    : ''}
                                </span>
                              </Badge>
                            ) : keyStats.total === 1 ? (
                              <span className="inline-flex items-center gap-1 rounded border border-zinc-200/80 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
                                {t('单 Key', '1 Key')} {masked ? `· ${masked}` : ''}
                              </span>
                            ) : isLocalEndpoint(p.base_url) ? (
                              <span className="inline-flex items-center rounded border border-emerald-200/80 bg-emerald-50/70 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                                {t('本地免 Key', 'Local No-Key')}
                              </span>
                            ) : null}

                            <span className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">P{p.priority ?? 10}</span>

                            {(() => {
                              const activeCtx = getEffectiveContextWindowK(
                                p.model,
                                p.model_context_windows,
                                p.context_window_k,
                                p.model
                              );
                              return (
                                <span
                                  title={t(
                                    `当前模型上下文窗口：${formatContextWindowLabel(activeCtx)}`,
                                    `Current model context window: ${formatContextWindowLabel(activeCtx)}`
                                  )}
                                  className={cn(
                                    'rounded border px-1.5 py-0.5 font-mono text-[10px] tabular-nums',
                                    activeCtx >= 1000
                                      ? 'border-violet-200/90 bg-violet-50/80 font-medium text-violet-700 dark:border-violet-800/70 dark:bg-violet-950/40 dark:text-violet-300'
                                      : 'border-zinc-200/80 bg-zinc-50 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400'
                                  )}
                                >
                                  {formatContextWindowLabel(activeCtx)}
                                </span>
                              );
                            })()}

                            {((p.rate_per_second ?? 0) > 0 || (p.rate_per_minute ?? 0) > 0) && (
                              <span className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                                {p.rate_per_second || 0}/s · {p.rate_per_minute || 0}/m
                              </span>
                            )}

                            {p.excluded && (
                              <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                                {t('不轮询', 'Excluded')}
                              </span>
                            )}

                            {telemetry && (telemetry.avgTokS > 0 || telemetry.avgLatency > 0) && (
                              <span
                                title={t(
                                  `近 ${telemetry.count} 次成功调用均值`,
                                  `Average over ${telemetry.count} recent successful calls`
                                )}
                                className="inline-flex items-center gap-1 rounded border border-zinc-200/80 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-300"
                              >
                                {telemetry.avgTokS > 0 && (
                                  <span className="inline-flex items-baseline gap-0.5">
                                    <span className="font-semibold text-zinc-800 dark:text-zinc-100">
                                      {telemetry.avgTokS.toFixed(1)}
                                    </span>
                                    <span className="text-[9px] text-zinc-500 dark:text-zinc-400">tok/s</span>
                                  </span>
                                )}
                                {telemetry.avgTokS > 0 && telemetry.avgLatency > 0 && (
                                  <span className="text-zinc-300 dark:text-zinc-700">·</span>
                                )}
                                {telemetry.avgLatency > 0 && <span>{telemetry.avgLatency}ms</span>}
                              </span>
                            )}
                          </div>

                          {/* Magpie 风格置顶常用模型 Chips（1 键切换模型，+N 内联紧跟第 4 枚绝不孤行下坠） */}
                          {pinned.length > 0 &&
                            (() => {
                              const visiblePinned = pinned.slice(0, 4);
                              const overflowCount = pinned.length - visiblePinned.length;
                              const renderPinnedChip = (m: string, compactWidth = false) => {
                                const isCurrent = p.model === m;
                                const isSwitching = switchingModelId === `${p.id}:${m}`;
                                const mCtx = resolveModelContextK(m, p.model_context_windows);
                                return (
                                  <button
                                    key={m}
                                    type="button"
                                    disabled={isSwitching}
                                    onClick={() => void handleSwitchPinnedModel(p, m)}
                                    title={
                                      isCurrent
                                        ? t(
                                            `当前模型：${m}${mCtx ? ` (${formatContextWindowLabel(mCtx)})` : ''}`,
                                            `Current model: ${m}${mCtx ? ` (${formatContextWindowLabel(mCtx)})` : ''}`
                                          )
                                        : t(
                                            `点击一键切换至 ${m}${mCtx ? ` (${formatContextWindowLabel(mCtx)})` : ''}`,
                                            `Click to switch to ${m}${mCtx ? ` (${formatContextWindowLabel(mCtx)})` : ''}`
                                          )
                                    }
                                    className={cn(
                                      'inline-flex min-w-0 items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10.5px] transition-colors cursor-pointer',
                                      compactWidth
                                        ? isCurrent
                                          ? 'max-w-[164px]'
                                          : 'max-w-[136px]'
                                        : isCurrent
                                          ? 'max-w-[200px]'
                                          : 'max-w-[168px]',
                                      isCurrent
                                        ? 'border-emerald-300/90 bg-emerald-50/90 font-medium text-emerald-800 dark:border-emerald-700/80 dark:bg-emerald-950/60 dark:text-emerald-300'
                                        : 'border-zinc-200/85 bg-zinc-50/70 text-zinc-600 hover:border-zinc-400 hover:bg-white hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400 dark:hover:border-zinc-600 dark:hover:text-zinc-100'
                                    )}
                                  >
                                    {isSwitching && <Loader2 className="h-2.5 w-2.5 shrink-0 animate-spin" />}
                                    <span className="truncate">{m}</span>
                                    {mCtx && (
                                      <span
                                        className={cn(
                                          'shrink-0 rounded px-1 py-0 text-[9px] leading-3.5 tabular-nums',
                                          mCtx >= 1000
                                            ? 'bg-violet-500/12 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300'
                                            : 'bg-zinc-200/75 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400'
                                        )}
                                      >
                                        {formatContextWindowLabel(mCtx)}
                                      </span>
                                    )}
                                  </button>
                                );
                              };
                              return (
                                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                  {overflowCount > 0 ? (
                                    <>
                                      {visiblePinned.slice(0, 3).map((m) => renderPinnedChip(m, false))}
                                      <span className="inline-flex max-w-full min-w-0 items-center gap-1">
                                        {renderPinnedChip(visiblePinned[3], true)}
                                        <button
                                          type="button"
                                          onClick={() => openEditSheet(p)}
                                          title={t(`查看全部 ${pinned.length} 个置顶模型`, `View all ${pinned.length} pinned models`)}
                                          className="inline-flex shrink-0 items-center rounded-md border border-dashed border-zinc-300/90 bg-zinc-50/70 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-zinc-500 transition-colors hover:border-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700/90 dark:bg-zinc-900/60 dark:text-zinc-400 dark:hover:border-zinc-600 dark:hover:text-zinc-100 cursor-pointer"
                                        >
                                          +{overflowCount}
                                        </button>
                                      </span>
                                    </>
                                  ) : (
                                    visiblePinned.map((m) => renderPinnedChip(m, false))
                                  )}
                                </div>
                              );
                            })()}
                        </div>

                        {/* Card Footer */}
                        <div className="mt-3 flex items-center justify-between gap-2 border-t border-zinc-100 pt-2.5 dark:border-zinc-800/80">
                          <div className="flex items-center gap-1.5">
                            {isActive ? (
                              <span className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-200/80 bg-emerald-50/80 px-2 text-[11px] font-medium text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                                <Check className="h-3 w-3" />
                                <span>{t('当前激活', 'Active')}</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleActivateProfile(p.id)}
                                className="inline-flex h-7 items-center rounded-md border border-zinc-200 bg-white px-2 text-[11px] font-medium text-zinc-700 transition-colors hover:bg-zinc-50 hover:text-zinc-950 dark:border-zinc-700/90 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                              >
                                {t('设为激活', 'Activate')}
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={isCardTesting}
                              onClick={() => void handleQuickTestProfile(p)}
                              title={testBadge?.error || t('一键快速连通测试', 'Quick connectivity test')}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 text-[11px] font-medium text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-950 disabled:opacity-50 dark:border-zinc-700/90 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 cursor-pointer"
                            >
                              {isCardTesting ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Play className="h-3 w-3" />
                              )}
                              <span>{t('实测', 'Test')}</span>
                              {testBadge && !isCardTesting && (
                                <span
                                  className={cn(
                                    'ml-0.5 font-mono text-[10px] tabular-nums',
                                    testBadge.ok
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  )}
                                >
                                  {testBadge.ok ? `${testBadge.latency_ms ?? 0}ms` : t('失败', 'Fail')}
                                </span>
                              )}
                            </button>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            {meta?.edition === 'mother' && Boolean(p.source_magpie_id) && (
                              <button
                                type="button"
                                disabled={syncingProfileId === p.id || refreshingAll}
                                onClick={() => void handleSyncMagpie(p.id)}
                                title={t('同步 Magpie 配置与密钥', 'Sync Magpie config and keys')}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 text-[11px] font-medium text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-950 disabled:opacity-50 dark:border-zinc-700/90 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 cursor-pointer"
                              >
                                <RefreshCw className={cn('h-3 w-3', syncingProfileId === p.id && 'animate-spin')} />
                                <span>{t('同步', 'Sync')}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditSheet(p)}
                              title={t('编辑配置、模型与 Key 池', 'Edit settings, models, and key pool')}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 text-[11px] font-medium text-zinc-700 transition-colors hover:bg-zinc-50 hover:text-zinc-950 dark:border-zinc-700/90 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>{t('编辑', 'Edit')}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openCloneSheet(p)}
                              title={t('克隆此供应商为新节点', 'Clone provider')}
                              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                            >
                              <Copy className="h-3 w-3" />
                              <span>{t('克隆', 'Clone')}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteProfile(p)}
                              title={t('删除此供应商', 'Delete provider')}
                              aria-label={t(`删除供应商 ${p.name}`, `Delete provider ${p.name}`)}
                              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-zinc-500 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:text-zinc-400 dark:hover:bg-rose-950/50 dark:hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>{t('删除', 'Delete')}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* 子视图 B：ARTEX 风格 4 层重试与退避策略面板 */
            <LlmRetryPanel
              policy={retryPolicy}
              onSaved={() => loadLlmData()}
              shortcutEnabled={!profileSheetOpen && !poolSheetOpen && !magpieModalOpen}
            />
          )}

          {/* 560px 右侧滑出供应商编辑器（ARTEX ProfileSheet + Magpie Multi-Key & Catalog） */}
          <LlmProfileSheet
            open={profileSheetOpen}
            onClose={() => setProfileSheetOpen(false)}
            profile={editingProfile}
            cloneSource={cloneSource}
            initialPreset={initialPreset}
            activeId={activeId}
            onSaved={async (saved) => {
              if (saved?.id) setEditingProfileId(saved.id);
              await loadLlmData();
              void loadMagpieStatus();
            }}
          />

          {/* 右侧滑出轮询配置与熔断恢复抽屉 */}
          <LlmPoolSheet
            open={poolSheetOpen}
            onClose={() => setPoolSheetOpen(false)}
            profiles={profiles}
            activeId={activeId}
            poolEnabled={poolEnabled}
            bindFallback={bindFallback}
            recordBodies={recordBodies}
            healthMap={healthMap}
            onReload={loadLlmData}
          />

          {/* 本机 Magpie 供应商一键导入弹窗 */}
          <LlmMagpieImportModal
            open={magpieModalOpen}
            onClose={() => setMagpieModalOpen(false)}
            status={magpieStatus}
            onRefreshStatus={() => loadMagpieStatus(true)}
            onImported={loadLlmData}
          />
        </div>
      )}

      {/* ==================== TAB 2: Agent 配置（2-Column 一屏满布局） ==================== */}
      {tab === 'agent' && (
        <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-2.5 dark:border-zinc-800">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Bot className="h-4 w-4 text-zinc-700 dark:text-zinc-300" />
                <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  {t(
                    `自主注册 Agent 配置（${meta?.edition === 'community' ? '开源社区版' : meta?.edition === 'pro' ? 'PRO 商业版' : '母港旗舰'}）`,
                    `Autonomous Agent Config (${meta?.edition === 'community' ? 'Community' : meta?.edition === 'pro' ? 'PRO' : 'Flagship'})`
                  )}
                </h2>
                {agentDirty && <Badge tone="amber">{t('未保存', 'Unsaved')}</Badge>}
              </div>
              <p className="mt-0.5 text-[11px] text-zinc-500">
                {t(
                  '左侧管理人设提示词与模型绑定，右侧独立滚动配置工具授权边界（快捷键 Ctrl+S 保存）。',
                  'Manage persona prompt & model binding on the left, and tool permissions on the right (Ctrl+S to save).'
                )}
              </p>
            </div>
            <Button
              variant="primary"
              size="sm"
              disabled={savingAgent}
              onClick={() => void handleSaveAgentConfig(t('Agent 配置已原子保存', 'Agent configuration saved'))}
            >
              {savingAgent ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              <span>{t('保存 Agent 配置', 'Save Agent Config')}</span>
            </Button>
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-hidden p-4 text-xs lg:grid-cols-12">
            {/* 左 7 列：2x2 基本参数 + flex-1 系统提示词 */}
            <div className="flex min-h-0 flex-col gap-3 overflow-hidden lg:col-span-7">
              <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('Agent 名称', 'Agent Name')}</label>
                  <input
                    value={agentCfg.name}
                    onChange={(e) => patchAgent({ name: e.target.value })}
                    placeholder={t('自主注册 Agent', 'Autonomous Registration Agent')}
                    className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 text-zinc-900 focus:border-zinc-400 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-medium text-zinc-700 dark:text-zinc-300">
                    {t('默认绑定 LLM（留空跟随全局）', 'Bound LLM (blank = global)')}
                  </label>
                  <SelectMenu
                    value={agentCfg.llm_profile_id}
                    onChange={(v) => patchAgent({ llm_profile_id: v })}
                    className="w-full"
                    options={llmBindOptions}
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('Agent 简介', 'Description')}</label>
                  <input
                    value={agentCfg.description}
                    onChange={(e) => patchAgent({ description: e.target.value })}
                    placeholder={t(
                      '负责目标站点深度探测、协议逆向、编写适配器并试跑验收',
                      'Handles target probing, protocol analysis, adapter authoring, and verification'
                    )}
                    className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 text-zinc-900 focus:border-zinc-400 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="font-medium text-zinc-700 dark:text-zinc-300">
                      {t('单轮最大步数 (0=不限)', 'Max Steps per Turn (0=unlimited)')}
                    </label>
                    <span className="font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                      {agentCfg.max_steps <= 0
                        ? t('不限步数', 'Unlimited')
                        : t(`${agentCfg.max_steps} 步`, `${agentCfg.max_steps} steps`)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="inline-flex h-9 flex-1 items-center gap-0.5 rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-900">
                      {([0, 30, 50, 100, 200] as const).map((preset) => {
                        const active = agentCfg.max_steps === preset;
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => patchAgent({ max_steps: preset })}
                            className={cn(
                              'inline-flex h-full flex-1 items-center justify-center rounded-md font-mono text-xs font-medium tabular-nums transition-colors cursor-pointer',
                              active
                                ? 'bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50'
                                : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                            )}
                          >
                            {preset === 0 ? t('不限', 'Max') : preset}
                          </button>
                        );
                      })}
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={1000}
                      value={maxStepsText}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setMaxStepsText(raw);
                        const trimmed = raw.trim();
                        if (trimmed === '') return;
                        const n = Number(trimmed);
                        if (Number.isFinite(n)) {
                          patchAgent({ max_steps: Math.max(0, Math.min(1000, Math.trunc(n))) });
                        }
                      }}
                      onBlur={() => {
                        const trimmed = maxStepsText.trim();
                        const n = trimmed === '' ? 0 : Math.max(0, Math.min(1000, Math.trunc(Number(trimmed) || 0)));
                        setMaxStepsText(String(n));
                        if (n !== agentCfg.max_steps) {
                          patchAgent({ max_steps: n });
                        }
                      }}
                      className="h-9 w-16 shrink-0 rounded-lg border border-zinc-200 bg-white px-2 text-center font-mono text-zinc-900 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400/20 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                  </div>
                </div>
              </div>

              {/* 新建会话默认权限模式 */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200/90 bg-zinc-50/55 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900/45">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-medium text-zinc-800 dark:text-zinc-200">
                    {agentCfg.default_permission_mode === 'full_access' ? (
                      <Unlock className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    ) : (
                      <Shield className="h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-zinc-400" />
                    )}
                    <span>{t('新建会话默认权限模式', 'Default Permission Mode for New Sessions')}</span>
                  </div>
                  <p className="mt-0.5 text-[10.5px] text-zinc-500 dark:text-zinc-400">
                    {t(
                      '完全权限会自动放行需审批（ask）工具调用，硬禁止（deny）红线规则仍强制生效。',
                      'Full Access auto-approves "ask" tools; hard "deny" guard rules remain enforced.'
                    )}
                  </p>
                </div>
                <div className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-lg border border-zinc-200 bg-zinc-100/80 p-0.5 dark:border-zinc-800 dark:bg-zinc-950">
                  <button
                    type="button"
                    onClick={() => patchAgent({ default_permission_mode: 'standard' })}
                    className={cn(
                      'inline-flex h-full items-center gap-1 rounded-md px-2.5 text-[11px] font-medium transition-colors cursor-pointer',
                      (agentCfg.default_permission_mode || 'standard') === 'standard'
                        ? 'bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50'
                        : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                    )}
                  >
                    <Shield className="h-3 w-3" />
                    <span>{t('默认确认', 'Standard')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => patchAgent({ default_permission_mode: 'full_access' })}
                    className={cn(
                      'inline-flex h-full items-center gap-1 rounded-md px-2.5 text-[11px] font-medium transition-colors cursor-pointer',
                      agentCfg.default_permission_mode === 'full_access'
                        ? 'bg-amber-500/18 text-amber-800 shadow-2xs dark:bg-amber-500/25 dark:text-amber-200'
                        : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                    )}
                  >
                    <Unlock className="h-3 w-3" />
                    <span>{t('新建会话默认完全权限', 'Full Access by Default')}</span>
                  </button>
                </div>
              </div>

              {/* GitHub 公开仓库自动预研 */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200/90 bg-zinc-50/55 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900/45">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-medium text-zinc-800 dark:text-zinc-200">
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                    <span>{t('GitHub 公开仓库自动预研与检索', 'Auto GitHub OSS Pre-Research & Search')}</span>
                  </div>
                  <p className="mt-0.5 text-[10.5px] text-zinc-500 dark:text-zinc-400">
                    {t(
                      '本地无同站历史工程时，自动按站点品牌与技术词脱敏搜索 GitHub 公开仓库；遇滑块/验证码/协议难关可随时查 README 与参考源码。',
                      'Automatically searches public GitHub repos (redacted) when no local same-site project exists, and enables read-only README/file lookup.'
                    )}
                  </p>
                </div>
                <ToggleSwitch
                  checked={agentCfg.github_research_enabled !== false}
                  onChange={(checked) => patchAgent({ github_research_enabled: checked })}
                  label={t('开启 GitHub 公开仓库检索', 'Enable GitHub public repo research')}
                />
              </div>

              {/* 系统提示词充满剩余高度 */}
              <div className="flex min-h-0 flex-1 flex-col gap-1.5">
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <label className="font-medium text-zinc-700 dark:text-zinc-300">
                      {t('系统提示词 (system_prompt)', 'System Prompt (system_prompt)')}
                    </label>
                    <Badge tone="neutral" className="px-1.5 py-0 font-mono text-[10px] tabular-nums">
                      ~{estimateRoughTokens(agentCfg.system_prompt).toLocaleString()} tok
                    </Badge>
                    <span className="font-mono text-[10.5px] tabular-nums text-zinc-500 dark:text-zinc-400">
                      {t(`${agentCfg.system_prompt.length} 字符`, `${agentCfg.system_prompt.length} chars`)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CopyButton text={agentCfg.system_prompt} label={t('复制', 'Copy')} />
                    <div className="inline-flex h-7 items-center gap-0.5 rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-900">
                      <button
                        type="button"
                        onClick={() => setPromptViewMode('edit')}
                        className={cn(
                          'inline-flex h-full items-center rounded-md px-2 text-[11px] font-medium transition-colors cursor-pointer',
                          promptViewMode === 'edit'
                            ? 'bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50'
                            : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                        )}
                      >
                        {t('编辑', 'Edit')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPromptViewMode('preview')}
                        className={cn(
                          'inline-flex h-full items-center rounded-md px-2 text-[11px] font-medium transition-colors cursor-pointer',
                          promptViewMode === 'preview'
                            ? 'bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50'
                            : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                        )}
                      >
                        {t('预览', 'Preview')}
                      </button>
                    </div>
                  </div>
                </div>
                {promptViewMode === 'edit' ? (
                  <textarea
                    value={agentCfg.system_prompt}
                    onChange={(e) => patchAgent({ system_prompt: e.target.value })}
                    placeholder={t(
                      '定义 Agent 的核心行为准则、协议先行规范、邮箱与代理通道优先级及验收底线…',
                      'Define core Agent instructions, protocol-first guidelines, mail/proxy priorities, and verification criteria…'
                    )}
                    className="stream-scroller min-h-[160px] flex-1 resize-none rounded-xl border border-zinc-200 bg-zinc-50/60 p-3 font-mono text-[12px] leading-5 text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-zinc-400/20 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                ) : (
                  <div className="stream-scroller min-h-[160px] flex-1 overflow-y-auto rounded-xl border border-zinc-200 bg-white p-3.5 dark:border-zinc-800 dark:bg-zinc-950">
                    {agentCfg.system_prompt.trim() ? (
                      <MarkdownRenderer text={agentCfg.system_prompt} />
                    ) : (
                      <div className="flex h-full items-center justify-center text-xs text-zinc-400">
                        {t('暂无系统提示词内容可预览', 'No system prompt content to preview')}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* 右 5 列：工具授权面板（独立筛选 + 独立滚动，绝不裁切末行） */}
            <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-zinc-200/90 bg-zinc-50/40 lg:col-span-5 dark:border-zinc-800 dark:bg-zinc-950/35">
              <div className="shrink-0 space-y-2 border-b border-zinc-200/80 px-3 py-2.5 dark:border-zinc-800/80">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100">{t('工具授权', 'Tool Permissions')}</span>
                    <Badge tone="neutral" className="font-mono text-[10px]">
                      {agentCfg.enabled_tools.length}/{availableTools.length}
                    </Badge>
                  </div>
                  {availableTools.length > 0 && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => patchAgent({ enabled_tools: availableTools.map((tool) => tool.name) })}
                        className="rounded px-1.5 py-0.5 text-[11px] font-medium text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                      >
                        {t('全选', 'All')}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          patchAgent({
                            enabled_tools: availableTools
                              .filter((tool) => normalizeRisk(tool.risk) === 'read')
                              .map((tool) => tool.name),
                          })
                        }
                        className="rounded px-1.5 py-0.5 text-[11px] font-medium text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                      >
                        {t('仅只读', 'Read-only')}
                      </button>
                      <button
                        type="button"
                        onClick={() => patchAgent({ enabled_tools: [] })}
                        className="rounded px-1.5 py-0.5 text-[11px] font-medium text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                      >
                        {t('清空', 'Clear')}
                      </button>
                    </div>
                  )}
                </div>

                {/* Risk Filter Pills */}
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: 'all', label: t(`全部 (${toolRiskCounts.all})`, `All (${toolRiskCounts.all})`) },
                      { id: 'read', label: `read (${toolRiskCounts.read})` },
                      { id: 'write', label: `write (${toolRiskCounts.write})` },
                      { id: 'exec', label: `exec (${toolRiskCounts.exec})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setToolRiskFilter(f.id)}
                      className={cn(
                        'rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-medium transition-colors cursor-pointer',
                        toolRiskFilter === f.id
                          ? 'border-zinc-400 bg-white text-zinc-950 shadow-2xs dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-50'
                          : 'border-transparent bg-zinc-200/60 text-zinc-600 hover:text-zinc-900 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                      )}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="stream-scroller min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2.5">
                {filteredTools.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-xs text-zinc-400">
                    {availableTools.length === 0
                      ? t('暂未加载到可用工具列表', 'No tools loaded yet')
                      : t('当前风险分类下无工具', 'No tools in this risk level')}
                  </div>
                ) : (
                  filteredTools.map((tool) => {
                    const checked = agentCfg.enabled_tools.includes(tool.name);
                    const rMeta = riskBadgeMeta(tool.risk);
                    return (
                      <div
                        key={tool.name}
                        onClick={() => toggleTool(tool.name)}
                        className={cn(
                          'flex items-start gap-2.5 rounded-lg border px-2.5 py-2 transition-colors cursor-pointer select-none',
                          checked
                            ? 'border-zinc-400/90 bg-white dark:border-zinc-600 dark:bg-zinc-900'
                            : 'border-zinc-200/80 bg-white/60 hover:border-zinc-300 dark:border-zinc-800/80 dark:bg-zinc-900/40 dark:hover:border-zinc-700'
                        )}
                      >
                        <div className="pt-0.5" onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            checked={checked}
                            onChange={() => toggleTool(tool.name)}
                            ariaLabel={t(`启用工具 ${tool.name}`, `Enable tool ${tool.name}`)}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-mono text-[11.5px] font-semibold text-zinc-900 dark:text-zinc-100">
                              {tool.name}
                            </span>
                            <Badge tone={rMeta.tone} className="px-1.5 py-0 font-mono text-[9.5px] uppercase">
                              {rMeta.label}
                            </Badge>
                          </div>
                          <p
                            className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-zinc-500 dark:text-zinc-400"
                            title={tool.description}
                          >
                            {tool.label ? `${tool.label} · ` : ''}
                            {tool.description}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* ==================== TAB 3: Skill 技能 (ARTEX Master-Detail 双栏工作台) ==================== */}
      {tab === 'skills' && (
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
          {/* 顶部紧凑配置栏 */}
          <Card className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-3.5 py-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-zinc-700 dark:text-zinc-300" />
              <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                {t('项目 Skill 技能库', 'Project Skills')}
              </h2>
              <Badge tone="neutral" className="font-mono text-[10.5px] tabular-nums">
                {t(
                  `已启用 ${agentCfg.enabled_skills.length}/${skills.length} · ${selectedSkillsKb.toFixed(1)} KB`,
                  `Enabled ${agentCfg.enabled_skills.length}/${skills.length} · ${selectedSkillsKb.toFixed(1)} KB`
                )}
              </Badge>
              {agentDirty && <Badge tone="amber">{t('配置未保存', 'Unsaved Config')}</Badge>}
            </div>

            <div className="flex shrink-0 items-center gap-2.5">
              <span className="hidden text-[11px] text-zinc-400 lg:inline">
                {t(
                  '勾选控制上下文注入 · 左侧点选右侧预览或编辑（/ 搜索 · Ctrl+S 保存）',
                  'Check to inject into context · Select to preview/edit (/ search · Ctrl+S save)'
                )}
              </span>
              <Button
                variant="primary"
                size="sm"
                disabled={savingAgent}
                onClick={() => void handleSaveAgentConfig(t('Skill 注入配置已保存', 'Skill injection config saved'))}
              >
                {savingAgent ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                <span>{t('保存 Skill 配置', 'Save Skills Config')}</span>
              </Button>
            </div>
          </Card>

          {/* 2-Pane Master-Detail 工作台 */}
          <div className="flex min-h-0 flex-1 gap-3 overflow-hidden">
            {/* 左栏：可搜索技能清单（290px） */}
            <Card className="flex min-h-0 w-[290px] shrink-0 flex-col overflow-hidden">
              <div className="shrink-0 space-y-2 border-b border-zinc-200/80 p-2.5 dark:border-zinc-800/80">
                <SearchInput
                  inputRef={skillSearchRef}
                  value={skillSearch}
                  onChange={setSkillSearch}
                  placeholder={t('搜索技能名或说明…', 'Search skill name or description…')}
                  className="w-full"
                />
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                    {t(`共 ${filteredSkills.length} 项`, `${filteredSkills.length} items`)}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => patchAgent({ enabled_skills: skills.map((s) => s.name) })}
                      className="rounded px-1.5 py-0.5 font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                    >
                      {t('全选', 'All')}
                    </button>
                    <button
                      type="button"
                      onClick={() => patchAgent({ enabled_skills: [] })}
                      className="rounded px-1.5 py-0.5 font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                    >
                      {t('清空', 'Clear')}
                    </button>
                  </div>
                </div>
              </div>

              <div className="stream-scroller min-h-0 flex-1 space-y-0.5 overflow-y-auto p-1.5">
                {filteredSkills.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center px-3 py-8 text-center">
                    <BookOpen className="mb-2 h-4 w-4 text-zinc-400" />
                    <div className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                      {skills.length === 0 ? t('未扫描到项目 Skill', 'No Project Skills Found') : t('无匹配的 Skill', 'No Matching Skills')}
                    </div>
                    <p className="mt-0.5 text-[11px] text-zinc-400">
                      {skills.length === 0
                        ? t('.agents/skills/*/SKILL.md 将自动加载', '.agents/skills/*/SKILL.md files load automatically')
                        : t('请尝试更换搜索关键词', 'Try a different search keyword')}
                    </p>
                  </div>
                ) : (
                  filteredSkills.map((skill) => {
                    const checked = agentCfg.enabled_skills.includes(skill.name);
                    const isSelected = selectedSkillName === skill.name;
                    const sizeKb = Number(skill.size_kb || 0);
                    return (
                      <div
                        key={skill.name}
                        onClick={() => void handleSelectSkill(skill)}
                        className={cn(
                          'group flex items-start gap-2 rounded-lg px-2 py-2 transition-colors cursor-pointer select-none',
                          isSelected
                            ? 'bg-zinc-100 text-zinc-950 ring-1 ring-inset ring-zinc-300/90 dark:bg-zinc-800/90 dark:text-zinc-50 dark:ring-zinc-700/90'
                            : 'text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800/45'
                        )}
                      >
                        <div className="pt-0.5" onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            checked={checked}
                            onChange={() => toggleSkill(skill.name)}
                            ariaLabel={t(`启用技能 ${skill.name}`, `Enable skill ${skill.name}`)}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span
                                className={cn(
                                  'truncate font-mono text-[11.5px] font-semibold',
                                  isSelected
                                    ? 'text-zinc-950 dark:text-zinc-50'
                                    : 'text-zinc-800 dark:text-zinc-200'
                                )}
                                title={skill.name}
                              >
                                {skill.name}
                              </span>
                              {isSelected && skillEditorDirty && (
                                <span
                                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                                  title={t('有未保存的正文修改', 'Unsaved content changes')}
                                />
                              )}
                            </div>
                            <span
                              className={cn(
                                'shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] tabular-nums',
                                sizeKb > 15
                                  ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                  : 'bg-zinc-100/90 text-zinc-500 dark:bg-zinc-900/90 dark:text-zinc-400'
                              )}
                            >
                              {sizeKb.toFixed(1)} KB
                            </span>
                          </div>
                          {skill.description && (
                            <p
                              className="mt-0.5 truncate text-[10.5px] text-zinc-500 dark:text-zinc-400"
                              title={skill.description}
                            >
                              {skill.description}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </Card>

            {/* 右栏：Skill 正文全高预览 / 编辑工作区 */}
            <Card className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {!selectedSkillName ? (
                <div className="flex min-h-0 flex-1 items-center justify-center p-6">
                  <EmptyState
                    icon={<BookOpen className="h-4 w-4" />}
                    title={
                      skills.length === 0
                        ? t('未扫描到项目 Skill 文件', 'No Project Skill Files Found')
                        : t('请选择一个 Skill 查看正文', 'Select a Skill to View')
                    }
                    description={
                      skills.length === 0
                        ? t(
                            '项目 .agents/skills/*/SKILL.md 下的技能文件将自动出现在左侧列表。',
                            'Skill files under .agents/skills/*/SKILL.md appear in the left list automatically.'
                          )
                        : t(
                            '点击左侧列表中的任意 Skill，即可在此完整预览或在线编辑 SKILL.md。',
                            'Click any skill on the left to preview or edit its SKILL.md here.'
                          )
                    }
                  />
                </div>
              ) : (
                <>
                  {/* 右栏顶部信息与操作栏 */}
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 bg-zinc-50/50 px-4 py-2.5 dark:border-zinc-800/80 dark:bg-zinc-900/50">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-mono text-[13px] font-semibold text-zinc-950 dark:text-zinc-50">
                          {selectedSkillName}
                        </span>
                        <Badge
                          tone={agentCfg.enabled_skills.includes(selectedSkillName) ? 'emerald' : 'neutral'}
                          className="px-1.5 py-0 text-[10px]"
                        >
                          {agentCfg.enabled_skills.includes(selectedSkillName)
                            ? t('已注入', 'Injected')
                            : t('未启用', 'Disabled')}
                        </Badge>
                        <Badge
                          tone={skillEditorSizeKb > 15 ? 'amber' : 'neutral'}
                          className="px-1.5 py-0 font-mono text-[10px] tabular-nums"
                        >
                          {t(
                            `${skillEditorSizeKb.toFixed(1)} KB · ${skillLineCount} 行`,
                            `${skillEditorSizeKb.toFixed(1)} KB · ${skillLineCount} lines`
                          )}
                        </Badge>
                        {skillEditorDirty && (
                          <Badge tone="amber" className="px-1.5 py-0 text-[10px]">
                            {t('未保存修改', 'Unsaved')}
                          </Badge>
                        )}
                      </div>
                      <div
                        className="mt-0.5 truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400"
                        title={activeSkill?.path || `.agents/skills/${selectedSkillName}/SKILL.md`}
                      >
                        {activeSkill?.path || `.agents/skills/${selectedSkillName}/SKILL.md`}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <div className="inline-flex h-7 items-center gap-0.5 rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-950">
                        <button
                          type="button"
                          onClick={() => setSkillEditorMode('preview')}
                          className={cn(
                            'inline-flex h-full items-center rounded-md px-2.5 text-[11px] font-medium transition-colors cursor-pointer',
                            skillEditorMode === 'preview'
                              ? 'bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50'
                              : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                          )}
                        >
                          {t('预览', 'Preview')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setSkillEditorMode('edit')}
                          className={cn(
                            'inline-flex h-full items-center rounded-md px-2.5 text-[11px] font-medium transition-colors cursor-pointer',
                            skillEditorMode === 'edit'
                              ? 'bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50'
                              : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                          )}
                        >
                          {t('编辑', 'Edit')}
                        </button>
                      </div>

                      {!skillLoading && skillContent && <CopyButton text={skillContent} label={t('复制', 'Copy')} />}

                      <Button
                        variant={skillEditorDirty ? 'primary' : 'secondary'}
                        size="sm"
                        disabled={skillLoading || skillSaving || !skillEditorDirty}
                        onClick={() => void handleSaveSkillContent()}
                      >
                        {skillSaving ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Save className="h-3.5 w-3.5" />
                        )}
                        <span>{t('保存 Skill 正文', 'Save SKILL.md')}</span>
                      </Button>
                    </div>
                  </div>

                  {/* 右栏主体：100% 填充剩余高度 */}
                  <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                    {skillLoading ? (
                      <div className="flex min-h-0 flex-1 items-center justify-center text-xs text-zinc-400">
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        <span>
                          {t(`正在加载 ${selectedSkillName}/SKILL.md 正文…`, `Loading ${selectedSkillName}/SKILL.md…`)}
                        </span>
                      </div>
                    ) : skillEditorMode === 'preview' ? (
                      <div className="stream-scroller min-h-0 flex-1 overflow-y-auto px-5 py-4">
                        {skillContent.trim() ? (
                          <MarkdownRenderer text={skillContent} />
                        ) : (
                          <div className="flex h-full items-center justify-center text-xs text-zinc-400">
                            {t('暂无 SKILL.md 正文内容可预览', 'No SKILL.md content to preview')}
                          </div>
                        )}
                      </div>
                    ) : (
                      <textarea
                        spellCheck={false}
                        value={skillContent}
                        onChange={(e) => setSkillContent(e.target.value)}
                        placeholder={t('# Skill 名称与指令正文…', '# Skill name and instructions…')}
                        className="stream-scroller min-h-0 w-full flex-1 resize-none border-0 bg-zinc-50/40 px-4 py-3 font-mono text-[12px] leading-5.5 text-zinc-900 placeholder:text-zinc-400 focus:bg-white focus:outline-none dark:bg-zinc-950/60 dark:text-zinc-100 dark:focus:bg-zinc-950"
                      />
                    )}
                  </div>
                </>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* ==================== TAB 4: 拦截与审批 (紧贴堆叠：守卫规则 + Dry-Run + 内联审批记录) ==================== */}
      {tab === 'intercept' && (
        <div className="stream-scroller flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-0.5">
          {/* 1. 守卫规则表（内容自然高度，大列表内部限高滚动，彻底消除 260px 竖向留白） */}
          <Card className="flex shrink-0 flex-col overflow-hidden">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-zinc-200 px-4 py-2.5 dark:border-zinc-800">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <Shield className="h-4 w-4 shrink-0 text-zinc-600 dark:text-zinc-300" />
                  <h2 className="truncate text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                    {t('工具拦截守卫规则 (Guard Rules)', 'Tool Guard Rules')}
                  </h2>
                  <Badge tone="neutral" className="font-mono text-[10.5px]">
                    {t(`${sortedGuardRules.length} 条`, `${sortedGuardRules.length}`)}
                  </Badge>
                </div>
                <p className="mt-0.5 truncate text-[11px] text-zinc-500">
                  {t(
                    '按优先级匹配工具名与参数正则，命中第一条启用规则即执行对应策略。',
                    'Matches tool name and argument regex by priority; the first enabled match applies its policy.'
                  )}
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <Button variant="primary" size="sm" onClick={openNewGuardModal}>
                  <Plus className="h-3.5 w-3.5" />
                  <span>{t('新建规则', 'New Rule')}</span>
                </Button>
              </div>
            </div>

            {sortedGuardRules.length === 0 ? (
              <div className="flex items-center justify-between gap-3 px-4 py-3.5 text-xs text-zinc-500 dark:text-zinc-400">
                <div className="flex items-center gap-2">
                  <Shield className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  <span>
                    {t(
                      '暂未配置自定义拦截守卫规则，可针对高危操作设置禁止或需审批策略。',
                      'No custom guard rules yet. Add rules to deny or require approval for high-risk actions.'
                    )}
                  </span>
                </div>
                <Button variant="secondary" size="sm" onClick={openNewGuardModal}>
                  <Plus className="h-3.5 w-3.5" />
                  <span>{t('新建规则', 'New Rule')}</span>
                </Button>
              </div>
            ) : (
              <div className="stream-scroller max-h-[340px] overflow-auto">
                <table className="studio-table w-full text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-[var(--bg-surface)]/95 shadow-[inset_0_-1px_0_0_var(--border-hairline)] backdrop-blur">
                    <tr className="text-zinc-500">
                      <th className="whitespace-nowrap px-3 font-medium">{t('优先', 'Prio')}</th>
                      <th className="whitespace-nowrap px-2.5 font-medium">{t('规则名称', 'Rule Name')}</th>
                      <th className="whitespace-nowrap px-2.5 font-medium">{t('目标工具', 'Tool')}</th>
                      <th className="whitespace-nowrap px-2.5 font-medium">{t('参数匹配正则', 'Arg Pattern')}</th>
                      <th className="whitespace-nowrap px-2.5 font-medium">{t('策略', 'Policy')}</th>
                      <th className="whitespace-nowrap px-2.5 font-medium">{t('启用', 'Enabled')}</th>
                      <th className="whitespace-nowrap px-3 text-right font-medium">{t('操作', 'Actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                    {sortedGuardRules.map((rule) => {
                      const pMeta = policyBadgeMeta(rule.policy, isEn);
                      return (
                        <tr key={rule.id} className="hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40">
                          <td className="whitespace-nowrap px-3 font-mono tabular-nums text-zinc-500">
                            {rule.priority}
                          </td>
                          <td className="px-2.5">
                            <div className="font-medium text-zinc-900 dark:text-zinc-100" title={rule.name}>
                              {rule.name}
                            </div>
                            {rule.description && (
                              <div className="max-w-[320px] truncate text-[10.5px] text-zinc-400" title={rule.description}>
                                {rule.description}
                              </div>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-2.5 font-mono text-[11px] text-zinc-700 dark:text-zinc-300">
                            {rule.tool || '*'}
                          </td>
                          <td
                            className="max-w-[360px] truncate px-2.5 font-mono text-[11px] text-zinc-600 dark:text-zinc-400"
                            title={rule.pattern}
                          >
                            {rule.pattern || '*'}
                          </td>
                          <td className="whitespace-nowrap px-2.5">
                            <Badge tone={pMeta.tone}>{pMeta.label}</Badge>
                          </td>
                          <td className="whitespace-nowrap px-2.5">
                            <ToggleSwitch
                              size="sm"
                              disabled={guardBusyId === rule.id}
                              ariaLabel={
                                rule.enabled
                                  ? t(`停用规则 ${rule.name}`, `Disable rule ${rule.name}`)
                                  : t(`启用规则 ${rule.name}`, `Enable rule ${rule.name}`)
                              }
                              checked={Boolean(rule.enabled)}
                              onChange={() => void handleToggleGuardRule(rule)}
                            />
                          </td>
                          <td className="whitespace-nowrap px-3 text-right">
                            <div className="inline-flex items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => openEditGuardModal(rule)}
                                title={t('编辑规则', 'Edit rule')}
                                className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteGuardRule(rule)}
                                title={t('删除规则', 'Delete rule')}
                                className="rounded-md p-1 text-zinc-500 hover:bg-rose-50 hover:text-rose-600 dark:text-zinc-400 dark:hover:bg-rose-950/50 dark:hover:text-rose-400 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* 2. 紧贴规则表的 Dry-Run 试跑检测 */}
          <Card className="shrink-0 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <FlaskConical className="h-3.5 w-3.5 shrink-0 text-zinc-600 dark:text-zinc-300" />
              <span className="text-xs font-semibold text-zinc-950 dark:text-zinc-50">
                {t('拦截规则试跑 (Dry-Run)', 'Rule Dry-Run Tester')}
              </span>
              {dryRunResult ? (
                (() => {
                  const pMeta = policyBadgeMeta(dryRunResult.policy, isEn);
                  return (
                    <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-[11px]">
                      <Badge tone={pMeta.tone}>{pMeta.label}</Badge>
                      <span className="truncate text-zinc-600 dark:text-zinc-300">
                        {dryRunResult.matched_rule
                          ? t(`命中：${dryRunResult.matched_rule.name}`, `Matched: ${dryRunResult.matched_rule.name}`)
                          : t('未命中，默认放行', 'No match, allowed by default')}
                      </span>
                    </div>
                  );
                })()
              ) : (
                <span className="text-[11px] text-zinc-400">
                  {t('输入工具名与模拟参数即时验证命中的守卫策略', 'Enter a tool and mock arguments to test matching policies')}
                </span>
              )}
            </div>

            <div className="mt-2 flex items-center gap-2">
              <SelectMenu
                size="sm"
                placement="bottom"
                value={dryRunTool}
                onChange={setDryRunTool}
                options={dryRunToolOptions}
                placeholder={t('测试工具', 'Select tool')}
                className="w-52 shrink-0"
              />
              <input
                type="text"
                value={dryRunArgs}
                onChange={(e) => setDryRunArgs(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    void handleGuardDryRun();
                  }
                }}
                placeholder={t('示例参数 JSON 或文本，如 {"name": "demo"}', 'Mock args JSON or text, e.g. {"name": "demo"}')}
                className="h-8 min-w-0 flex-1 rounded-lg border border-zinc-200 bg-white px-2.5 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
              />
              <Button variant="primary" size="sm" disabled={dryRunning} onClick={() => void handleGuardDryRun()}>
                {dryRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                <span>{t('测试', 'Test')}</span>
              </Button>
            </div>
            {dryRunResult?.rendered_message && (
              <pre className="mt-2 max-h-20 overflow-auto rounded-lg border border-zinc-200/80 bg-zinc-50 px-2.5 py-1.5 font-mono text-[10.5px] whitespace-pre-wrap text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
                {dryRunResult.rendered_message}
              </pre>
            )}
          </Card>

          {/* 3. 内联人工审批记录（直接可见，无需二次弹窗或折叠按钮，空态安静单行） */}
          <Card
            className={cn(
              'flex shrink-0 flex-col overflow-hidden',
              pendingApprovalsCount > 0 && 'border-amber-300/80 dark:border-amber-800/70'
            )}
          >
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-200/90 px-4 py-2.5 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <ShieldAlert
                  className={cn(
                    'h-4 w-4 shrink-0',
                    pendingApprovalsCount > 0 ? 'text-amber-500' : 'text-zinc-500 dark:text-zinc-400'
                  )}
                />
                <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">{t('审批记录', 'Approvals')}</h2>
                <Badge tone={pendingApprovalsCount > 0 ? 'amber' : 'neutral'} className="font-mono text-[10.5px]">
                  {pendingApprovalsCount > 0
                    ? t(`${pendingApprovalsCount} 待批`, `${pendingApprovalsCount} pending`)
                    : t(`${approvals.length} 条`, `${approvals.length}`)}
                </Badge>
              </div>

              <div className="inline-flex items-center gap-0.5 rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 text-xs dark:border-zinc-800 dark:bg-zinc-900">
                {(
                  [
                    { id: 'all', label: t(`全部 (${approvals.length})`, `All (${approvals.length})`) },
                    { id: 'pending', label: t(`待批 (${pendingApprovalsCount})`, `Pending (${pendingApprovalsCount})`) },
                    {
                      id: 'resolved',
                      label: t(
                        `已处理 (${resolvedApprovals.length})`,
                        `Resolved (${resolvedApprovals.length})`
                      ),
                    },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setApprovalFilter(f.id)}
                    className={cn(
                      'rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
                      approvalFilter === f.id
                        ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-zinc-50'
                        : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredApprovals.length === 0 ? (
              <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs text-zinc-500 dark:text-zinc-400">
                <span>
                  {approvalFilter === 'pending'
                    ? t('当前没有待审批的工具执行请求。', 'No pending tool execution approvals.')
                    : approvalFilter === 'resolved'
                      ? t('暂无已处理的审批历史记录。', 'No resolved approval history yet.')
                      : t(
                          '暂无审批记录，当工具调用命中「需审批」规则时将实时出现在此处。',
                          'No approvals yet. Tool calls matching an "Ask" rule appear here in real time.'
                        )}
                </span>
                <span className="hidden shrink-0 font-mono text-[10.5px] text-zinc-400 sm:inline">
                  {t('实时同步', 'Live Sync')}
                </span>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 p-3 lg:grid-cols-2">
                {filteredApprovals.map(({ ap, view }, index) => {
                  const apId = approvalIdOf(ap);
                  const isPending = view.actionable;
                  const busy = approvalBusyId === apId;
                  const argsText = formatJsonCompact(ap.args);
                  return (
                    <div
                      key={apId || `unconfirmed-${index}`}
                      className={cn(
                        'rounded-xl border p-3 text-xs',
                        isPending
                          ? 'border-amber-300 bg-amber-50/75 dark:border-amber-800/80 dark:bg-amber-950/30'
                          : 'border-zinc-200/80 bg-zinc-50/40 dark:border-zinc-800 dark:bg-zinc-900/40'
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={view.tone}>{view.label}</Badge>
                          <span className="font-mono font-semibold text-zinc-950 dark:text-zinc-50">
                            {ap.tool_name || ap.tool}
                          </span>
                          {ap.rule_name && <Badge tone="neutral">{ap.rule_name}</Badge>}
                          {ap.session_id && (
                            <span className="font-mono text-[10px] text-[var(--text-muted)]" title={ap.session_id}>
                              {t('会话', 'Chat')} · {ap.session_id.slice(-8)}
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-[10px] text-zinc-400">{formatTs(ap.created_at)}</span>
                      </div>

                      {ap.reason && <p className="mt-1 text-[11.5px] text-zinc-600 dark:text-zinc-300">{ap.reason}</p>}
                      {argsText && (
                        <pre className="mt-1.5 max-h-28 overflow-auto rounded-lg border border-zinc-200/80 bg-white/90 p-2 font-mono text-[10.5px] leading-4 text-zinc-800 dark:border-zinc-800 dark:bg-zinc-950/80 dark:text-zinc-200">
                          {argsText}
                        </pre>
                      )}
                      {isPending && (
                        <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5">
                          <Button
                            variant="danger"
                            size="sm"
                            disabled={Boolean(approvalBusyId)}
                            onClick={() => void handleApprovalDecision(apId, 'reject')}
                          >
                            <X className="h-3.5 w-3.5" />
                            <span>{t('拒绝', 'Reject')}</span>
                          </Button>
                          <Button
                            variant="success"
                            size="sm"
                            disabled={Boolean(approvalBusyId)}
                            onClick={() => void handleApprovalDecision(apId, 'approve')}
                          >
                            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                            <span>{t('仅批准本次', 'Approve once')}</span>
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={Boolean(approvalBusyId)}
                            onClick={() => void handleApprovalDecision(apId, 'approve_all')}
                            title={t('批准本次并将对应会话切为完全权限', 'Approve and enable Full Access for that session')}
                            className="border-amber-400/75 bg-amber-500/15 text-amber-800 hover:bg-amber-500/25 dark:border-amber-600/70 dark:bg-amber-500/20 dark:text-amber-200 dark:hover:bg-amber-500/30"
                          >
                            <Unlock className="h-3.5 w-3.5" />
                            <span>{t('完全批准', 'Approve all')}</span>
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* 新建 / 编辑守卫规则弹窗 */}
          <Modal
            open={guardModalOpen}
            onClose={() => setGuardModalOpen(false)}
            title={guardDraft.id ? t('编辑拦截守卫规则', 'Edit Guard Rule') : t('新建拦截守卫规则', 'New Guard Rule')}
            subtitle={t(
              '按优先级匹配工具名与参数内容，阻止越权或要求人工审批。',
              'Match tool names and arguments by priority to block unsafe actions or require approval.'
            )}
            footer={
              <>
                <Button variant="secondary" size="sm" onClick={() => setGuardModalOpen(false)}>
                  {t('取消', 'Cancel')}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={savingGuard}
                  onClick={() => void handleSaveGuardRule()}
                >
                  {savingGuard ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  <span>{t('保存规则', 'Save Rule')}</span>
                </Button>
              </>
            }
          >
            <div className="space-y-3.5 text-xs">
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2 space-y-1.5">
                  <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('规则名称', 'Rule Name')}</label>
                  <input
                    value={guardDraft.name}
                    onChange={(e) => setGuardDraft((g) => ({ ...g, name: e.target.value }))}
                    placeholder={t('例如：写入适配器需人工审批 / 拦截占位符', 'e.g. Approve adapter writes / Block placeholders')}
                    className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 text-zinc-900 focus:border-zinc-400 focus:outline-none dark:border-zinc-800 dark:text-zinc-100"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('优先级（大优先）', 'Priority (high first)')}</label>
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    value={guardDraft.priority}
                    onChange={(e) => setGuardDraft((g) => ({ ...g, priority: parseFiniteNumber(e.target.value, 0) }))}
                    className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 font-mono text-zinc-900 focus:border-zinc-400 focus:outline-none dark:border-zinc-800 dark:text-zinc-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="font-medium text-zinc-700 dark:text-zinc-300">
                    {t('目标工具名（支持 * 通配）', 'Target Tool (* wildcard)')}
                  </label>
                  <input
                    value={guardDraft.tool}
                    onChange={(e) => setGuardDraft((g) => ({ ...g, tool: e.target.value }))}
                    placeholder="write_adapter / run_adapter / *"
                    className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 font-mono text-zinc-900 focus:border-zinc-400 focus:outline-none dark:border-zinc-800 dark:text-zinc-100"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('拦截策略', 'Policy')}</label>
                  <SelectMenu
                    value={guardDraft.policy}
                    onChange={(v) => setGuardDraft((g) => ({ ...g, policy: v as GuardPolicy }))}
                    className="w-full"
                    options={[
                      { value: 'deny', label: t('禁止 (deny) · 直接拦断', 'Deny · Block immediately') },
                      { value: 'ask', label: t('需审批 (ask) · 人工确认放行', 'Ask · Require manual approval') },
                      { value: 'allow', label: t('放行 (allow) · 白名单豁免', 'Allow · Whitelist bypass') },
                    ]}
                  />
                </div>
              </div>

              {availableTools.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10.5px] text-zinc-400">{t('快速填入工具：', 'Quick fill tool:')}</span>
                  <button
                    type="button"
                    onClick={() => setGuardDraft((g) => ({ ...g, tool: '*' }))}
                    className="rounded border border-zinc-200 px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-600 hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    *
                  </button>
                  {availableTools.slice(0, 8).map((tool) => (
                    <button
                      key={tool.name}
                      type="button"
                      onClick={() => setGuardDraft((g) => ({ ...g, tool: tool.name }))}
                      className="rounded border border-zinc-200 px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-600 hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      {tool.name}
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="font-medium text-zinc-700 dark:text-zinc-300">
                  {t('参数匹配正则 / 关键字 (pattern)', 'Argument Regex / Keyword (pattern)')}
                </label>
                <input
                  value={guardDraft.pattern}
                  onChange={(e) => setGuardDraft((g) => ({ ...g, pattern: e.target.value }))}
                  placeholder={t(
                    '例如：Active|N/A|prod_site（留空匹配该工具所有调用）',
                    'e.g. Active|N/A|prod_site (blank matches all calls)'
                  )}
                  className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 font-mono text-zinc-900 focus:border-zinc-400 focus:outline-none dark:border-zinc-800 dark:text-zinc-100"
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('规则说明（可选）', 'Description (optional)')}</label>
                <input
                  value={guardDraft.description}
                  onChange={(e) => setGuardDraft((g) => ({ ...g, description: e.target.value }))}
                  placeholder={t('拦截时向人工展示的原因提示', 'Reason message shown when intercepted')}
                  className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 text-zinc-900 focus:border-zinc-400 focus:outline-none dark:border-zinc-800 dark:text-zinc-100"
                />
              </div>

              <div className="pt-1">
                <ToggleSwitch
                  checked={guardDraft.enabled}
                  onChange={(v) => setGuardDraft((g) => ({ ...g, enabled: v }))}
                  label={t('立即启用此规则', 'Enable this rule immediately')}
                />
              </div>
            </div>
          </Modal>
        </div>
      )}

      {/* ==================== TAB 5: 调用日志 (持久化历史 + .studio-table + Burp 报文透视) ==================== */}
      {tab === 'logs' && (
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden">
          <Card className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="neutral" className="font-mono tabular-nums">
                {t('调用', 'Calls')}{' '}
                {filteredCalls.length !== callsList.length ? `${callStats.total}/${callsList.length}` : callStats.total}
              </Badge>
              <Badge tone="emerald" className="font-mono tabular-nums">
                {t('成功率', 'Success')} {callStats.total ? `${callStats.successRate}%` : '—'}
              </Badge>
              <Badge tone="neutral" className="font-mono tabular-nums">
                {t('均耗', 'Avg')} {callStats.total ? `${callStats.avgLatency}ms` : '—'}
              </Badge>
              {callStats.avgTtft > 0 && (
                <Badge tone="neutral" className="font-mono tabular-nums">
                  {t('均首字', 'TTFT')} {callStats.avgTtft}ms
                </Badge>
              )}
              {callStats.avgTokS > 0 && (
                <Badge tone="neutral" className="font-mono tabular-nums">
                  {t('均速', 'Speed')} {callStats.avgTokS.toFixed(1)} tok/s
                </Badge>
              )}
              {callStats.cacheHitPct !== null && (
                <Badge
                  tone={callStats.cacheHitPct >= 50 ? 'emerald' : callStats.cacheHitPct >= 1 ? 'amber' : 'neutral'}
                  className="font-mono tabular-nums"
                >
                  {t('缓存', 'Cache')} {callStats.cacheHitPct}%
                </Badge>
              )}
              <Badge tone="neutral" className="hidden font-mono tabular-nums xl:inline-flex">
                Token {callStats.inTok.toLocaleString()} / {callStats.outTok.toLocaleString()}
              </Badge>
              {callsLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-zinc-400" />}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <div className="inline-flex h-8 items-center gap-0.5 rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-900">
                {(
                  [
                    { id: 'all', label: t('全部', 'All') },
                    { id: 'ok', label: t('成功', 'OK') },
                    { id: 'fail', label: t('失败', 'Fail') },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setLogFilter(f.id)}
                    className={cn(
                      'inline-flex h-full items-center rounded-md px-2.5 text-[11.5px] font-medium transition-colors cursor-pointer',
                      logFilter === f.id
                        ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-zinc-50'
                        : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <SearchInput
                inputRef={logSearchRef}
                value={logSearch}
                onChange={setLogSearch}
                placeholder={t('过滤配置 / 模型 / 报错…', 'Filter provider / model / error…')}
                className="w-48"
              />
              <Button
                variant="secondary"
                size="sm"
                className="h-8 px-2.5 text-[11.5px]"
                onClick={() => onNavigate?.('usage')}
              >
                <BarChart3 className="h-3.5 w-3.5" />
                <span>{t('Token 消耗', 'Token Usage')}</span>
              </Button>
            </div>
          </Card>

          <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {sortedCalls.length === 0 ? (
              <div className="flex min-h-0 flex-1 items-center justify-center p-6">
                <EmptyState
                  icon={<FileText className="h-4 w-4" />}
                  title={t('暂无 LLM 调用日志', 'No LLM Call Logs Yet')}
                  description={t(
                    '点击「实测」或在「AI 对话」发起会话后，调用记录将在此呈现。',
                    'Run a connectivity test or start an AI Chat to see LLM call records here.'
                  )}
                />
              </div>
            ) : (
              <div className="stream-scroller min-h-0 flex-1 overflow-auto">
                <table className="studio-table w-full min-w-[960px] table-fixed text-left text-xs">
                  <colgroup>
                    <col className="w-[116px]" />
                    <col className="w-[96px]" />
                    <col className="w-[146px]" />
                    <col className="w-[162px]" />
                    <col className="w-[152px]" />
                    <col className="w-[144px]" />
                    <col className="min-w-[144px]" />
                  </colgroup>
                  <thead className="sticky top-0 z-10 bg-[var(--bg-surface)]/95 shadow-[inset_0_-1px_0_0_var(--border-hairline)] backdrop-blur">
                    <tr className="text-zinc-500">
                      <th className="px-3 font-medium">
                        <button
                          type="button"
                          onClick={() => toggleCallSort('time')}
                          className={cn(
                            'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                            callSortBy === 'time' && 'font-semibold text-zinc-900 dark:text-zinc-100'
                          )}
                        >
                          <span>{t('时间', 'Time')}</span>
                          {renderSortIcon('time')}
                        </button>
                      </th>
                      <th className="px-2.5 font-medium">{t('配置名', 'Provider')}</th>
                      <th className="px-2.5 font-medium">
                        <button
                          type="button"
                          onClick={() => toggleCallSort('model')}
                          className={cn(
                            'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                            callSortBy === 'model' && 'font-semibold text-zinc-900 dark:text-zinc-100'
                          )}
                        >
                          <span>{t('模型', 'Model')}</span>
                          {renderSortIcon('model')}
                        </button>
                      </th>
                      <th className="px-2.5 font-medium">{t('状态', 'Status')}</th>
                      <th className="px-2.5 text-right font-medium">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => toggleCallSort('latency')}
                            title={t('按总耗时排序', 'Sort by total latency')}
                            className={cn(
                              'inline-flex items-center gap-0.5 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                              callSortBy === 'latency' && 'font-semibold text-zinc-900 dark:text-zinc-100'
                            )}
                          >
                            <span>{t('耗时', 'Lat')}</span>
                            {renderSortIcon(
                              'latency',
                              callSortBy !== 'ttft' && callSortBy !== 'tok_s'
                            )}
                          </button>
                          <span className="text-zinc-300 dark:text-zinc-700">/</span>
                          <button
                            type="button"
                            onClick={() => toggleCallSort('ttft')}
                            title={t('按首字延迟 (TTFT) 排序', 'Sort by time to first token (TTFT)')}
                            className={cn(
                              'inline-flex items-center gap-0.5 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                              callSortBy === 'ttft' && 'font-semibold text-zinc-900 dark:text-zinc-100'
                            )}
                          >
                            <span>{t('首字', 'TTFT')}</span>
                            {renderSortIcon('ttft', false)}
                          </button>
                          <span className="text-zinc-300 dark:text-zinc-700">/</span>
                          <button
                            type="button"
                            onClick={() => toggleCallSort('tok_s')}
                            title={t('按输出速率 (tok/s) 排序', 'Sort by output speed (tok/s)')}
                            className={cn(
                              'inline-flex items-center gap-0.5 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                              callSortBy === 'tok_s' && 'font-semibold text-zinc-900 dark:text-zinc-100'
                            )}
                          >
                            <span>{t('速率', 'Rate')}</span>
                            {renderSortIcon('tok_s', false)}
                          </button>
                        </div>
                      </th>
                      <th className="px-2.5 text-right font-medium">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => toggleCallSort('tokens')}
                            title={t('按总 Tokens 排序', 'Sort by total tokens')}
                            className={cn(
                              'inline-flex items-center gap-0.5 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                              callSortBy === 'tokens' && 'font-semibold text-zinc-900 dark:text-zinc-100'
                            )}
                          >
                            <span>Tokens</span>
                            {renderSortIcon('tokens', callSortBy !== 'cache')}
                          </button>
                          <span className="text-zinc-300 dark:text-zinc-700">/</span>
                          <button
                            type="button"
                            onClick={() => toggleCallSort('cache')}
                            title={t('按缓存命中率排序', 'Sort by cache hit ratio')}
                            className={cn(
                              'inline-flex items-center gap-0.5 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                              callSortBy === 'cache' && 'font-semibold text-zinc-900 dark:text-zinc-100'
                            )}
                          >
                            <span>{t('缓存', 'Cache')}</span>
                            {renderSortIcon('cache', false)}
                          </button>
                        </div>
                      </th>
                      <th className="px-3 font-medium">{t('错误信息', 'Error')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                    {sortedCalls.map((call, idx) => {
                      const ok =
                        call.ok !== undefined
                          ? call.ok
                          : !call.error && (call.status === 'ok' || call.status === 200 || call.status === 'success');
                      const inTok = Number(call.input_tokens ?? call.prompt_tokens ?? 0);
                      const outTok = Number(call.output_tokens ?? call.completion_tokens ?? 0);
                      const cachePct = computeCallCachePct(call);
                      const tokS =
                        typeof call.tok_s === 'number' && Number.isFinite(call.tok_s) && call.tok_s > 0
                          ? call.tok_s
                          : null;
                      const ttftMs =
                        typeof call.ttft_ms === 'number' && Number.isFinite(call.ttft_ms) && call.ttft_ms > 0
                          ? Math.round(call.ttft_ms)
                          : null;
                      const rawTs = call.created_at || call.ts;
                      const isSelected = Boolean(call.id && selectedCallId === call.id);
                      return (
                        <tr
                          key={call.id || `${rawTs}-${idx}`}
                          onClick={() => void handleInspectCall(call)}
                          className={cn(
                            'cursor-pointer transition-colors',
                            isSelected
                              ? 'bg-zinc-100/90 dark:bg-zinc-800/80'
                              : 'hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40'
                          )}
                        >
                          <td
                            className="truncate whitespace-nowrap px-3 font-mono text-[11px] tabular-nums text-zinc-500"
                            title={rawTs}
                          >
                            {formatTs(rawTs)}
                          </td>
                          <td
                            className="truncate px-2.5 font-medium text-zinc-900 dark:text-zinc-100"
                            title={call.profile_name || ''}
                          >
                            {call.profile_name || '—'}
                          </td>
                          <td
                            className="truncate px-2.5 font-mono text-[11px] text-zinc-700 dark:text-zinc-300"
                            title={call.model || ''}
                          >
                            {call.model || '—'}
                          </td>
                          <td className="whitespace-nowrap px-2.5">
                            <div className="flex items-center gap-1">
                              <Badge tone={ok ? 'emerald' : 'rose'}>
                                {ok ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                                <span>
                                  {ok ? t('成功', 'OK') : t('失败', 'Fail')}
                                  {typeof call.status_code === 'number' ? ` · ${call.status_code}` : ''}
                                </span>
                              </Badge>
                              {call.has_bodies && (
                                <Badge tone={isSelected ? 'blue' : 'neutral'} className="px-1.5 font-mono text-[10px]">
                                  <Code2 className="h-2.5 w-2.5" />
                                  <span>{t('报文', 'Body')}</span>
                                </Badge>
                              )}
                            </div>
                          </td>
                          <td className="px-2.5 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                            <div className="flex flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5 leading-tight">
                              <span>
                                {typeof call.latency_ms === 'number' ? `${Math.round(call.latency_ms)} ms` : '—'}
                              </span>
                              {tokS !== null && (
                                <span className="inline-flex items-baseline gap-0.5 rounded border border-zinc-200/85 bg-zinc-100/80 px-1 py-0.5 text-[10px] dark:border-zinc-800 dark:bg-zinc-900/90">
                                  <span className="font-semibold text-zinc-800 dark:text-zinc-100">{tokS.toFixed(1)}</span>
                                  <span className="text-[9px] text-zinc-500 dark:text-zinc-400">tok/s</span>
                                </span>
                              )}
                            </div>
                            {ttftMs !== null && (
                              <div className="mt-0.5 text-[10px] leading-tight text-zinc-500 dark:text-zinc-400">
                                {t('首字', 'TTFT')} {ttftMs}ms
                              </div>
                            )}
                          </td>
                          <td className="px-2.5 text-right font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                            <div className="flex flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5 leading-tight">
                              <span>
                                {inTok.toLocaleString()} / {outTok.toLocaleString()}
                              </span>
                              {cachePct !== null && (
                                <span
                                  title={t(
                                    `缓存读 ${Number(call.cache_read_tokens ?? 0).toLocaleString()} · 缓存写 ${Number(call.cache_write_tokens ?? 0).toLocaleString()}`,
                                    `Cache read ${Number(call.cache_read_tokens ?? 0).toLocaleString()} · Cache write ${Number(call.cache_write_tokens ?? 0).toLocaleString()}`
                                  )}
                                  className={cn(
                                    'inline-block rounded bg-zinc-100/90 px-1 py-0.5 text-[10px] font-medium dark:bg-zinc-800/80',
                                    callCacheToneClass(cachePct)
                                  )}
                                >
                                  {t('缓存', 'Cache')} {cachePct}%
                                </span>
                              )}
                            </div>
                          </td>
                          <td
                            className="truncate px-3 font-mono text-[11px] text-rose-600 dark:text-rose-400"
                            title={call.error || ''}
                          >
                            {call.error || <span className="text-zinc-300 dark:text-zinc-700">—</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* 分栏 Burp-Style 2-Column Request / Response JSON Inspector */}
          {selectedCallDetail &&
            (() => {
              const detailOk =
                selectedCallDetail.ok !== undefined
                  ? selectedCallDetail.ok
                  : !selectedCallDetail.error &&
                    (selectedCallDetail.status === 'ok' ||
                      selectedCallDetail.status === 200 ||
                      selectedCallDetail.status === 'success');
              const reqJson = formatJsonCompact(selectedCallDetail.request_body);
              const respJson = formatJsonCompact(selectedCallDetail.response_body);
              const detailInTok = Number(selectedCallDetail.input_tokens ?? selectedCallDetail.prompt_tokens ?? 0);
              const detailOutTok = Number(selectedCallDetail.output_tokens ?? selectedCallDetail.completion_tokens ?? 0);
              const detailTtft =
                typeof selectedCallDetail.ttft_ms === 'number' &&
                Number.isFinite(selectedCallDetail.ttft_ms) &&
                selectedCallDetail.ttft_ms > 0
                  ? Math.round(selectedCallDetail.ttft_ms)
                  : null;
              const detCachePct = computeCallCachePct(selectedCallDetail);
              const detailCacheRead = Number(selectedCallDetail.cache_read_tokens ?? 0);
              const detailCacheWrite = Number(selectedCallDetail.cache_write_tokens ?? 0);
              const hasCacheDetail = detCachePct !== null || detailCacheRead > 0 || detailCacheWrite > 0;
              const detailTsRaw = selectedCallDetail.created_at || selectedCallDetail.ts;
              const preWrapClass = inspectorWrap
                ? 'whitespace-pre-wrap break-words [overflow-wrap:anywhere]'
                : 'whitespace-pre';
              const codeBlockClass = cn(
                'stream-scroller min-h-0 flex-1 overflow-auto rounded-lg border border-zinc-200/90 bg-zinc-50 p-2.5 font-mono text-[11px] leading-4.5 text-zinc-800 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100',
                preWrapClass
              );
              const errBlockClass = cn(
                'stream-scroller min-h-0 flex-1 overflow-auto rounded-lg border border-rose-200 bg-rose-50/70 p-2.5 font-mono text-[11px] leading-4.5 text-rose-700 dark:border-rose-900/70 dark:bg-zinc-950 dark:text-rose-300',
                preWrapClass
              );
              const telemetryChips = (
                <>
                  <Badge tone={detailOk ? 'emerald' : 'rose'}>
                    {detailOk ? t('成功', 'OK') : t('失败', 'Fail')}
                    {typeof selectedCallDetail.status_code === 'number'
                      ? ` · HTTP ${selectedCallDetail.status_code}`
                      : ''}
                  </Badge>
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">
                    {selectedCallDetail.profile_name || '—'}
                  </span>
                  <span className="font-mono text-[11px] text-zinc-500">{selectedCallDetail.model || '—'}</span>
                  {typeof selectedCallDetail.latency_ms === 'number' && (
                    <span className="rounded bg-zinc-200/70 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                      {Math.round(selectedCallDetail.latency_ms)} ms
                    </span>
                  )}
                  {detailTtft !== null && (
                    <span className="rounded bg-zinc-200/70 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                      {t('首字', 'TTFT')} {detailTtft}ms
                    </span>
                  )}
                  {typeof selectedCallDetail.tok_s === 'number' && selectedCallDetail.tok_s > 0 && (
                    <span className="inline-flex items-baseline gap-0.5 rounded border border-zinc-200/85 bg-zinc-100/80 px-1.5 py-0.5 font-mono text-[10px] tabular-nums dark:border-zinc-800 dark:bg-zinc-900/90">
                      <span className="font-semibold text-zinc-800 dark:text-zinc-100">
                        {selectedCallDetail.tok_s.toFixed(1)}
                      </span>
                      <span className="text-[9px] text-zinc-500 dark:text-zinc-400">tok/s</span>
                    </span>
                  )}
                  {(detailInTok > 0 ||
                    detailOutTok > 0 ||
                    selectedCallDetail.input_tokens !== undefined ||
                    selectedCallDetail.output_tokens !== undefined) && (
                    <span className="rounded bg-zinc-200/70 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                      {t(
                        `入 ${detailInTok.toLocaleString()} · 出 ${detailOutTok.toLocaleString()}`,
                        `In ${detailInTok.toLocaleString()} · Out ${detailOutTok.toLocaleString()}`
                      )}
                    </span>
                  )}
                  {hasCacheDetail && (
                    <span
                      className={cn(
                        'rounded bg-zinc-200/70 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums dark:bg-zinc-800',
                        detCachePct !== null ? callCacheToneClass(detCachePct) : 'text-zinc-600 dark:text-zinc-300'
                      )}
                    >
                      {t(
                        `缓存${detCachePct !== null ? ` ${detCachePct}% ·` : ''} 读 ${detailCacheRead.toLocaleString()} / 写 ${detailCacheWrite.toLocaleString()}`,
                        `Cache${detCachePct !== null ? ` ${detCachePct}% ·` : ''} R ${detailCacheRead.toLocaleString()} / W ${detailCacheWrite.toLocaleString()}`
                      )}
                    </span>
                  )}
                  <span className="font-mono text-[10px] tabular-nums text-zinc-500 dark:text-zinc-400" title={detailTsRaw}>
                    {formatTs(detailTsRaw)}
                  </span>
                </>
              );

              return (
                <>
                  <Card className="flex h-[216px] shrink-0 flex-col overflow-hidden xl:h-[256px]">
                    <div className="flex shrink-0 items-start justify-between gap-2 border-b border-zinc-200/80 bg-zinc-50/70 px-3.5 py-2 dark:border-zinc-800/80 dark:bg-zinc-900/70">
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-xs">
                        <Code2 className="h-3.5 w-3.5 shrink-0 text-zinc-600 dark:text-zinc-300" />
                        <span className="shrink-0 font-semibold text-zinc-950 dark:text-zinc-50">
                          {t('调用报文透视器', 'Payload Inspector')}
                        </span>
                        {telemetryChips}
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setInspectorWrap((w) => !w)}
                          title={inspectorWrap ? t('切换为水平滚动不换行', 'Disable line wrap') : t('切换为自动换行', 'Enable line wrap')}
                          className={cn(
                            'inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors cursor-pointer',
                            inspectorWrap
                              ? 'border-zinc-300 bg-white text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100'
                              : 'border-zinc-200 bg-transparent text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200'
                          )}
                        >
                          <WrapText className="h-3 w-3" />
                          <span>{t('自动换行', 'Wrap')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setInspectorModalOpen(true)}
                          title={t('在全宽弹窗中放大查看完整报文', 'Open full-width payload dialog')}
                          className="inline-flex h-6 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 text-[11px] font-medium text-zinc-700 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                        >
                          <Maximize2 className="h-3 w-3" />
                          <span>{t('放大查看', 'Expand')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            selectedCallIdRef.current = '';
                            setSelectedCallId('');
                            setSelectedCallDetail(null);
                            setCallDetailLoading(false);
                            setInspectorModalOpen(false);
                          }}
                          title={t('关闭报文透视器', 'Close inspector')}
                          className="rounded-md p-1 text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {callDetailLoading ? (
                      <div className="flex min-h-0 flex-1 items-center justify-center text-xs text-zinc-400">
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        <span>{t('正在拉取请求与响应完整报文…', 'Loading request and response payloads…')}</span>
                      </div>
                    ) : (
                      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden p-3 lg:grid-cols-2">
                        <div className="flex min-h-0 min-w-0 flex-col gap-1.5 overflow-hidden">
                          <div className="flex shrink-0 items-center justify-between gap-2">
                            <span className="text-[10.5px] font-semibold tracking-wider text-zinc-500 uppercase">
                              {t('请求报文 Request JSON', 'Request JSON')}
                            </span>
                            {reqJson && <CopyButton text={reqJson} label={t('复制请求', 'Copy Request')} />}
                          </div>
                          {reqJson ? (
                            <pre className={codeBlockClass}>{reqJson}</pre>
                          ) : (
                            <div className="flex min-h-0 flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-zinc-200 bg-zinc-50/60 px-4 text-center text-[11px] text-zinc-400 dark:border-zinc-800 dark:bg-zinc-950/40">
                              {t(
                                '该条调用未录制请求报文（请在「轮询配置」开启报文录制）',
                                'Request body not recorded (enable Body Recording in Pool Settings)'
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex min-h-0 min-w-0 flex-col gap-1.5 overflow-hidden">
                          <div className="flex shrink-0 items-center justify-between gap-2">
                            <span className="text-[10.5px] font-semibold tracking-wider text-zinc-500 uppercase">
                              {t('响应报文 Response JSON', 'Response JSON')}
                            </span>
                            {(respJson || selectedCallDetail.error) && (
                              <CopyButton
                                text={respJson || selectedCallDetail.error || ''}
                                label={t('复制响应', 'Copy Response')}
                              />
                            )}
                          </div>
                          {respJson ? (
                            <pre className={codeBlockClass}>{respJson}</pre>
                          ) : selectedCallDetail.error ? (
                            <pre className={errBlockClass}>{selectedCallDetail.error}</pre>
                          ) : (
                            <div className="flex min-h-0 flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-zinc-200 bg-zinc-50/60 px-4 text-center text-[11px] text-zinc-400 dark:border-zinc-800 dark:bg-zinc-950/40">
                              {t('该条调用未录制响应报文', 'Response body not recorded')}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </Card>

                  <Modal
                    open={inspectorModalOpen}
                    onClose={() => setInspectorModalOpen(false)}
                    title={t(
                      `调用报文详情 · ${selectedCallDetail.profile_name || '—'}`,
                      `Call Payload · ${selectedCallDetail.profile_name || '—'}`
                    )}
                    subtitle={`${selectedCallDetail.model || '—'} · ${formatTs(detailTsRaw)}`}
                    maxWidth="max-w-4xl"
                    footer={
                      <Button variant="secondary" size="sm" onClick={() => setInspectorModalOpen(false)}>
                        {t('关闭', 'Close')}
                      </Button>
                    }
                  >
                    <div className="space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">{telemetryChips}</div>
                        <button
                          type="button"
                          onClick={() => setInspectorWrap((w) => !w)}
                          className={cn(
                            'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors cursor-pointer',
                            inspectorWrap
                              ? 'border-zinc-300 bg-white text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100'
                              : 'border-zinc-200 bg-transparent text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200'
                          )}
                        >
                          <WrapText className="h-3 w-3" />
                          <span>{t('自动换行', 'Wrap')}</span>
                        </button>
                      </div>

                      {callDetailLoading ? (
                        <div className="flex h-[56vh] min-h-[300px] items-center justify-center text-xs text-zinc-400">
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          <span>{t('正在拉取请求与响应完整报文…', 'Loading request and response payloads…')}</span>
                        </div>
                      ) : (
                        <div className="grid h-[58vh] min-h-[320px] max-h-[640px] grid-cols-1 gap-3 lg:grid-cols-2">
                          <div className="flex min-h-0 min-w-0 flex-col gap-1.5 overflow-hidden">
                            <div className="flex shrink-0 items-center justify-between gap-2">
                              <span className="text-[10.5px] font-semibold tracking-wider text-zinc-500 uppercase">
                                {t('请求报文 Request JSON', 'Request JSON')}
                              </span>
                              {reqJson && <CopyButton text={reqJson} label={t('复制请求', 'Copy Request')} />}
                            </div>
                            {reqJson ? (
                              <pre className={codeBlockClass}>{reqJson}</pre>
                            ) : (
                              <div className="flex min-h-0 flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-zinc-200 bg-zinc-50/60 px-4 text-center text-[11px] text-zinc-400 dark:border-zinc-800 dark:bg-zinc-950/40">
                                {t(
                                  '该条调用未录制请求报文（请在「轮询配置」开启报文录制）',
                                  'Request body not recorded (enable Body Recording in Pool Settings)'
                                )}
                              </div>
                            )}
                          </div>

                          <div className="flex min-h-0 min-w-0 flex-col gap-1.5 overflow-hidden">
                            <div className="flex shrink-0 items-center justify-between gap-2">
                              <span className="text-[10.5px] font-semibold tracking-wider text-zinc-500 uppercase">
                                {t('响应报文 Response JSON', 'Response JSON')}
                              </span>
                              {(respJson || selectedCallDetail.error) && (
                                <CopyButton
                                  text={respJson || selectedCallDetail.error || ''}
                                  label={t('复制响应', 'Copy Response')}
                                />
                              )}
                            </div>
                            {respJson ? (
                              <pre className={codeBlockClass}>{respJson}</pre>
                            ) : selectedCallDetail.error ? (
                              <pre className={errBlockClass}>{selectedCallDetail.error}</pre>
                            ) : (
                              <div className="flex min-h-0 flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-zinc-200 bg-zinc-50/60 px-4 text-center text-[11px] text-zinc-400 dark:border-zinc-800 dark:bg-zinc-950/40">
                                {t('该条调用未录制响应报文', 'Response body not recorded')}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </Modal>
                </>
              );
            })()}
        </div>
      )}
    </div>
  );
});
