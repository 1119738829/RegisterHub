import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Download,
  Eye,
  EyeOff,
  FileJson,
  FileText,
  KeyRound,
  Layers,
  Loader2,
  Pin,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { copyText } from '../../lib/clipboard';
import { useDebouncedValue, useSaveShortcut } from '../../lib/hooks';
import { useI18n } from '../../lib/i18n';
import {
  formatContextWindowLabel,
  getEffectiveContextWindowK,
  getModelReasoningSpec,
  lookupModelReasoningCap,
  REASONING_LEVEL_META,
  resolveModelContextInfo,
  resolveModelContextK,
  type ModelReasoningCap,
} from '../../lib/modelContext';
import type {
  KeysVaultResponse,
  LlmFormat,
  LlmKeyPoolItem,
  LlmProfile,
  LlmRetryPolicy,
  LlmTestResult,
  MaxTokensField,
  ReasoningEffort,
  ThinkingMode,
} from '../../types';
import {
  ActionMenu,
  Badge,
  Button,
  Collapsible,
  SearchInput,
  SelectMenu,
  ToggleSwitch,
  cn,
  useConfirm,
  useOverlayEscape,
  usePresence,
  useToast,
} from '../UiPrimitives';
import { ProviderIcon } from './ProviderIcon';
import { ProfileRetryOverrideFields, countRetryOverrides, normalizeRetryPolicy } from './LlmRetryPanel';

const DEFAULT_OPENAI_URL = 'https://api.openai.com/v1';
const DEFAULT_ANTHROPIC_URL = 'https://api.anthropic.com';
const DEFAULT_GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_OPENAI_MODEL = 'gpt-4.1';
const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-4-20250514';
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-pro';

export interface ProviderPreset {
  label: string;
  labelEn?: string;
  name: string;
  format: LlmFormat;
  base_url: string;
  model: string;
  max_tokens_field?: MaxTokensField;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  { label: 'OpenAI', name: 'OpenAI GPT', format: 'openai', base_url: 'https://api.openai.com/v1', model: 'gpt-4.1', max_tokens_field: 'max_tokens' },
  { label: 'DeepSeek', name: 'DeepSeek V3', format: 'openai', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat', max_tokens_field: 'max_tokens' },
  { label: 'Anthropic', name: 'Claude Sonnet', format: 'anthropic', base_url: 'https://api.anthropic.com', model: 'claude-sonnet-4-20250514', max_tokens_field: 'max_tokens' },
  { label: 'Google AI Studio', labelEn: 'Google AI Studio', name: 'Gemini Native', format: 'gemini', base_url: DEFAULT_GEMINI_URL, model: DEFAULT_GEMINI_MODEL, max_tokens_field: 'max_tokens' },
  { label: 'OpenRouter', name: 'OpenRouter', format: 'openai', base_url: 'https://openrouter.ai/api/v1', model: 'anthropic/claude-3.7-sonnet', max_tokens_field: 'max_tokens' },
  { label: '硅基流动', labelEn: 'SiliconFlow', name: 'SiliconFlow', format: 'openai', base_url: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V3', max_tokens_field: 'max_tokens' },
  { label: '本地 Ollama', labelEn: 'Local Ollama', name: 'Ollama Local', format: 'openai', base_url: 'http://127.0.0.1:11434/v1', model: 'qwen2.5-coder:14b', max_tokens_field: 'max_tokens' },
];

const MAX_TOKENS_FIELD_HINTS: Record<LlmFormat, { zh: string; en: string }> = {
  openai: {
    zh: '绝大多数兼容网关只认 max_tokens；OpenAI 推理模型（o 系列 / GPT-5）需选 max_completion_tokens。',
    en: 'Most compatible gateways expect max_tokens; OpenAI reasoning models (o-series / GPT-5) require max_completion_tokens.',
  },
  anthropic: {
    zh: '仅 OpenAI Chat 格式可选；Anthropic 协议字段名固定为 max_tokens。',
    en: 'OpenAI Chat format only; Anthropic always uses max_tokens.',
  },
  'openai-responses': {
    zh: '仅 OpenAI Chat 格式可选；Responses API 字段名固定为 max_output_tokens。',
    en: 'OpenAI Chat format only; Responses API always uses max_output_tokens.',
  },
  gemini: {
    zh: '仅 OpenAI Chat 格式可选；Google Gemini 原生协议字段名固定为 maxOutputTokens。',
    en: 'OpenAI Chat format only; Google Gemini native REST always uses maxOutputTokens.',
  },
};

const REASONING_EFFORT_HINTS_EN: Record<Exclude<ReasoningEffort, 'none'>, string> = {
  minimal: 'Near-zero latency, light thinking',
  low: 'Fast response, light reasoning',
  medium: 'Balanced speed & depth',
  high: 'Deep reasoning for complex debugging',
  xhigh: 'Extra-deep reasoning for hard tasks',
  max: 'Max thinking budget, all-out effort',
};

interface SheetDraft {
  id: string;
  name: string;
  format: LlmFormat;
  model: string;
  base_url: string;
  proxy_url: string;
  icon: string;
  icon_url: string;
  enabled: boolean;
  excluded: boolean;
  bind_fallback: boolean | null;
  streaming: boolean;
  max_tokens: number;
  max_tokens_field: MaxTokensField;
  temperature: number;
  context_window_k: number;
  model_context_windows: Record<string, number>;
  priority: number;
  rate_per_second: number;
  rate_per_minute: number;
  session_header_key: string;
  thinking_mode: ThinkingMode;
  reasoning_effort: ReasoningEffort;
  pinned_models: string[];
  catalog_models: string[];
  retry_policy: LlmRetryPolicy | null;
}

function parseNum(val: unknown, fallback: number): number {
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

function parseKeyLines(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\r\n,;]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
    )
  );
}

function normalizeFormat(fmt?: string): LlmFormat {
  if (fmt === 'anthropic') return 'anthropic';
  if (fmt === 'openai-responses') return 'openai-responses';
  if (fmt === 'gemini') return 'gemini';
  return 'openai';
}

function normalizeEffort(val?: string): ReasoningEffort {
  if (val === 'minimal' || val === 'low' || val === 'medium' || val === 'high' || val === 'xhigh' || val === 'max') {
    return val;
  }
  return 'none';
}

function makeEmptyDraft(preset?: ProviderPreset | null): SheetDraft {
  const initModel = preset?.model || 'gpt-4.1';
  const initCtx = resolveModelContextK(initModel) ?? 128;
  return {
    id: '',
    name: preset?.name || '',
    format: preset?.format || 'openai',
    model: initModel,
    base_url: preset?.base_url || DEFAULT_OPENAI_URL,
    proxy_url: '',
    icon: '',
    icon_url: '',
    enabled: true,
    excluded: false,
    bind_fallback: null,
    streaming: true,
    max_tokens: 0,
    max_tokens_field: preset?.max_tokens_field || 'max_tokens',
    temperature: 0.2,
    context_window_k: initCtx,
    model_context_windows: {},
    priority: 10,
    rate_per_second: 0,
    rate_per_minute: 0,
    session_header_key: '',
    thinking_mode: 'none',
    reasoning_effort: 'none',
    pinned_models: preset?.model ? [preset.model] : [],
    catalog_models: [],
    retry_policy: null,
  };
}

function profileToSheetDraft(p: LlmProfile, isClone = false, isEn = false): SheetDraft {
  const fmt = normalizeFormat(p.format);
  const tMode = p.thinking_mode ?? p.thinking ?? 'none';
  const excluded = p.excluded !== undefined ? Boolean(p.excluded) : !Boolean(p.pool_enabled ?? p.in_pool ?? true);
  return {
    id: isClone ? '' : p.id,
    name: isClone ? `${p.name || p.model} ${isEn ? 'Copy' : '副本'}` : p.name || '',
    format: fmt,
    model: p.model || '',
    base_url:
      p.base_url ||
      (fmt === 'anthropic'
        ? DEFAULT_ANTHROPIC_URL
        : fmt === 'gemini'
          ? DEFAULT_GEMINI_URL
          : DEFAULT_OPENAI_URL),
    proxy_url: p.proxy_url || p.proxy || '',
    icon: p.icon || '',
    icon_url: p.icon_url || '',
    enabled: p.enabled !== false,
    excluded,
    bind_fallback: p.bind_fallback ?? null,
    streaming: p.streaming !== false,
    max_tokens: parseNum(p.max_tokens, 0),
    max_tokens_field: p.max_tokens_field === 'max_completion_tokens' ? 'max_completion_tokens' : 'max_tokens',
    temperature: parseNum(p.temperature, 0.2),
    context_window_k: getEffectiveContextWindowK(
      p.model || '',
      p.model_context_windows,
      parseNum(p.context_window_k, 128),
      p.model || ''
    ),
    model_context_windows: p.model_context_windows ? { ...p.model_context_windows } : {},
    priority: parseNum(p.priority, 10),
    rate_per_second: parseNum(p.rate_per_second, 0),
    rate_per_minute: parseNum(p.rate_per_minute, 0),
    session_header_key: p.session_header_key || '',
    thinking_mode: tMode === 'enabled' || tMode === 'disabled' ? tMode : 'none',
    reasoning_effort: normalizeEffort(p.reasoning_effort),
    pinned_models: Array.isArray(p.pinned_models) ? [...p.pinned_models] : [],
    catalog_models: Array.isArray(p.catalog_models) ? [...p.catalog_models] : [],
    retry_policy: p.retry_policy ? normalizeRetryPolicy(p.retry_policy) : null,
  };
}

function cooldownShort(secs?: number): string {
  if (!secs || secs <= 0) return '';
  if (secs < 60) return `${Math.ceil(secs)}s`;
  return `${Math.ceil(secs / 60)}m`;
}

export interface LlmProfileSheetProps {
  open: boolean;
  onClose: () => void;
  profile: LlmProfile | null;
  cloneSource?: LlmProfile | null;
  initialPreset?: ProviderPreset | null;
  activeId: string;
  onSaved: (saved?: LlmProfile) => Promise<void>;
}

export function LlmProfileSheet({
  open,
  onClose,
  profile,
  cloneSource,
  initialPreset,
  activeId,
  onSaved,
}: LlmProfileSheetProps) {
  const { push } = useToast();
  const confirm = useConfirm();
  const { t, isEn } = useI18n();

  const [draft, setDraft] = useState<SheetDraft>(() => makeEmptyDraft());
  const [liveProfile, setLiveProfile] = useState<LlmProfile | null>(null);
  const [dirty, setDirty] = useState(false);

  // Key input & batch mode
  const [keyInput, setKeyInput] = useState('');
  const [batchKeyMode, setBatchKeyMode] = useState(false);
  const [showSingleKey, setShowSingleKey] = useState(false);
  const [keyOpBusy, setKeyOpBusy] = useState<string | null>(null);
  const [keyPoolFilter, setKeyPoolFilter] = useState<'all' | 'resting' | 'error'>('all');
  const [keyPoolSearch, setKeyPoolSearch] = useState('');

  // Vault importer inline picker
  const [vaultOpen, setVaultOpen] = useState(false);
  const [vaultLoading, setVaultLoading] = useState(false);
  const [vaultProjects, setVaultProjects] = useState<Array<{ project: string; count: number }>>([]);
  const [vaultProject, setVaultProject] = useState('');
  const [vaultExcludeInvalid, setVaultExcludeInvalid] = useState(true);
  const [vaultReplaceKeys, setVaultReplaceKeys] = useState(false);
  const [vaultImporting, setVaultImporting] = useState(false);

  // Catalog discovery
  const [fetchingModels, setFetchingModels] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState('');
  const debouncedCatalogSearch = useDebouncedValue(catalogSearch, 120);
  const [catalogPrefix, setCatalogPrefix] = useState('all');
  const [catalogLimit, setCatalogLimit] = useState(80);
  const catalogSearchRef = useRef<HTMLInputElement | null>(null);

  // Section 1 ARTEX-style inline Model dropdown
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [modelMenuSearch, setModelMenuSearch] = useState('');
  const [modelMenuPrefix, setModelMenuPrefix] = useState('all');
  const modelMenuWrapRef = useRef<HTMLDivElement | null>(null);
  const modelMenuSearchRef = useRef<HTMLInputElement | null>(null);
  const { mounted: modelMenuMounted, closing: modelMenuClosing } = usePresence(modelMenuOpen, 120);

  // Advanced section
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [ctxManuallyEdited, setCtxManuallyEdited] = useState(false);
  const [ctxInputText, setCtxInputText] = useState('128');

  // Save & Test
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testingKeyId, setTestingKeyId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<LlmTestResult | null>(null);
  const [copyingKeyId, setCopyingKeyId] = useState<string | null>(null);
  const [copiedKeyId, setCopiedKeyId] = useState<string | null>(null);
  const [exportingCreds, setExportingCreds] = useState(false);
  const copiedKeyTimerRef = useRef<number | null>(null);

  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const autoNameRef = useRef(true);
  const closingConfirmRef = useRef(false);
  const wasOpenRef = useRef(false);
  const sheetEpochRef = useRef(0);
  const liveProfileIdRef = useRef('');
  liveProfileIdRef.current = liveProfile?.id || '';

  // Initialize draft when sheet opens
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      sheetEpochRef.current += 1;
      return;
    }
    // 新建保存后父级将 editingProfileId 同步为刚创建的 profile.id：保留当前展开状态与实测结果，仅同步最新 liveProfile
    if (wasOpenRef.current && profile && liveProfileIdRef.current === profile.id) {
      setLiveProfile(profile);
      return;
    }
    wasOpenRef.current = true;
    sheetEpochRef.current += 1;
    if (profile) {
      setLiveProfile(profile);
      setDraft(profileToSheetDraft(profile, false, isEn));
      setDirty(false);
      autoNameRef.current = false;
    } else if (cloneSource) {
      setLiveProfile(null);
      setDraft(profileToSheetDraft(cloneSource, true, isEn));
      setDirty(true);
      autoNameRef.current = false;
    } else {
      setLiveProfile(null);
      setDraft(makeEmptyDraft(initialPreset));
      setDirty(Boolean(initialPreset));
      autoNameRef.current = true;
    }
    setKeyInput('');
    setBatchKeyMode(false);
    setShowSingleKey(false);
    setKeyPoolFilter('all');
    setKeyPoolSearch('');
    setVaultOpen(false);
    setVaultReplaceKeys(false);
    setVaultExcludeInvalid(true);
    setVaultLoading(false);
    setVaultImporting(false);
    setCatalogOpen(false);
    setCatalogSearch('');
    setCatalogPrefix('all');
    setCatalogLimit(80);
    setModelMenuOpen(false);
    setModelMenuSearch('');
    setModelMenuPrefix('all');
    setAdvancedOpen(false);
    setCtxManuallyEdited(false);
    setTestResult(null);
    setLocalReasoningCap(null);
    setFetchingModels(false);
    setProbingReasoning(false);
    setTesting(false);
    setTestingKeyId(null);
    setKeyOpBusy(null);
  }, [open, profile?.id, cloneSource?.id, initialPreset]);

  useEffect(() => {
    setCtxInputText(String(draft.context_window_k ?? 128));
  }, [draft.context_window_k]);

  useEffect(
    () => () => {
      if (copiedKeyTimerRef.current !== null) window.clearTimeout(copiedKeyTimerRef.current);
    },
    []
  );

  // Reset pagination when search/prefix/open changes
  useEffect(() => {
    setCatalogLimit(80);
  }, [debouncedCatalogSearch, catalogPrefix, open]);

  // Auto-focus catalog search when catalog expands
  useEffect(() => {
    if (!open || !catalogOpen) return;
    const timer = window.setTimeout(() => {
      catalogSearchRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open, catalogOpen]);

  // Keep live key_pool synced when parent refreshes profiles while drawer is open
  useEffect(() => {
    if (!open || !profile) return;
    if (liveProfile && liveProfile.id === profile.id) {
      setLiveProfile(profile);
    }
  }, [open, profile, liveProfile?.id]);

  const patchDraft = (patch: Partial<SheetDraft>) => {
    setDirty(true);
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const handleRequestClose = async () => {
    if (closingConfirmRef.current) return;
    if (dirtyRef.current || keyInput.trim().length > 0) {
      closingConfirmRef.current = true;
      try {
        const ok = await confirm({
          title: t('放弃未保存的修改？', 'Discard unsaved changes?'),
          description: t(
            '当前供应商配置存在未保存的改动，关闭抽屉将丢失这些修改。',
            'This provider configuration has unsaved changes. Closing the drawer will discard them.'
          ),
          confirmText: t('放弃并关闭', 'Discard & Close'),
          cancelText: t('继续编辑', 'Keep Editing'),
          danger: true,
        });
        if (!ok) return;
      } finally {
        closingConfirmRef.current = false;
      }
    }
    onClose();
  };

  // Escape to close via shared LIFO overlay stack (respects dirty guard & ConfirmDialog above)
  useOverlayEscape(open, () => {
    void handleRequestClose();
  });

  // Inline Model quick-picker Escape (LIFO above sheet) + outside click + auto-focus search
  useOverlayEscape(open && modelMenuOpen, () => {
    setModelMenuOpen(false);
  });

  useEffect(() => {
    if (!open || !modelMenuOpen) return;
    const timer = window.setTimeout(() => {
      modelMenuSearchRef.current?.focus();
    }, 25);
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (modelMenuWrapRef.current?.contains(target)) return;
      setModelMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open, modelMenuOpen]);

  const { mounted, closing } = usePresence(open, 155);

  const [probingReasoning, setProbingReasoning] = useState(false);
  const [localReasoningCap, setLocalReasoningCap] = useState<{ model: string; cap: ModelReasoningCap } | null>(null);

  const activeReasoningSpec = useMemo(
    () => getModelReasoningSpec(draft.model, draft.format),
    [draft.model, draft.format]
  );
  const activeReasoningCap = useMemo(() => {
    const cleanM = draft.model.trim();
    if (localReasoningCap && localReasoningCap.model === cleanM) return localReasoningCap.cap;
    return lookupModelReasoningCap(cleanM, liveProfile?.model_reasoning_caps);
  }, [draft.model, localReasoningCap, liveProfile?.model_reasoning_caps]);

  const handleProbeReasoningInSheet = async () => {
    if (!draft.id || probingReasoning) return;
    const cleanM = draft.model.trim();
    if (!cleanM) {
      push(t('请先填写当前默认模型', 'Please enter the default model first'), 'info');
      return;
    }
    const epoch = sheetEpochRef.current;
    const targetId = draft.id;
    setProbingReasoning(true);
    try {
      const res = await apiFetch<{
        ok?: boolean;
        capability?: ModelReasoningCap | null;
        error?: string;
      }>(`/api/llm/profiles/${encodeURIComponent(targetId)}/probe-reasoning`, {
        method: 'POST',
        body: JSON.stringify({ model: cleanM, force: true }),
      });
      if (epoch !== sheetEpochRef.current || liveProfileIdRef.current !== targetId) return;
      if (res?.ok && res.capability) {
        setLocalReasoningCap({ model: cleanM, cap: res.capability });
        push(
          res.capability.summary || t('思考能力实测完成', 'Reasoning capability probe complete'),
          res.capability.status === 'unsupported' ? 'info' : 'success'
        );
        await onSaved();
      } else {
        push(res?.error || t('思考能力实测失败', 'Reasoning capability probe failed'), 'error');
      }
    } catch (e) {
      if (epoch !== sheetEpochRef.current) return;
      push(e instanceof Error ? e.message : t('思考能力实测失败', 'Reasoning capability probe failed'), 'error');
    } finally {
      if (epoch === sheetEpochRef.current) {
        setProbingReasoning(false);
      }
    }
  };

  const parsedInputKeys = useMemo(() => parseKeyLines(keyInput), [keyInput]);
  const keyPool: LlmKeyPoolItem[] = liveProfile?.key_pool || [];
  const restingCount = useMemo(() => keyPool.filter((k) => k.state === 'resting').length, [keyPool]);
  const errorKeyCount = useMemo(
    () => keyPool.filter((k) => Boolean(k.last_error) || (k.fails ?? 0) > 0).length,
    [keyPool]
  );
  const filteredKeyPool = useMemo(() => {
    const q = keyPoolSearch.trim().toLowerCase();
    return keyPool.filter((k) => {
      if (keyPoolFilter === 'resting' && k.state !== 'resting') return false;
      if (keyPoolFilter === 'error' && !k.last_error && !(k.fails && k.fails > 0)) return false;
      if (!q) return true;
      return `${k.hint || ''} ${k.id || ''} ${k.why || ''} ${k.last_error || ''}`.toLowerCase().includes(q);
    });
  }, [keyPool, keyPoolFilter, keyPoolSearch]);
  const isNew = !draft.id;
  const isActive = Boolean(draft.id && (draft.id === activeId || liveProfile?.active || liveProfile?.is_active));

  const catalogPrefixes = useMemo(() => {
    const list = draft.catalog_models || [];
    if (list.length < 12) return [] as Array<{ prefix: string; count: number }>;
    const counts = new Map<string, number>();
    for (const m of list) {
      const idx = m.indexOf('/');
      if (idx > 0) {
        const pfx = m.slice(0, idx);
        counts.set(pfx, (counts.get(pfx) || 0) + 1);
      }
    }
    if (counts.size < 2) return [] as Array<{ prefix: string; count: number }>;
    return Array.from(counts.entries())
      .map(([prefix, count]) => ({ prefix, count }))
      .sort((a, b) => {
        if (a.prefix === 'auto') return -1;
        if (b.prefix === 'auto') return 1;
        if (b.count !== a.count) return b.count - a.count;
        return a.prefix.localeCompare(b.prefix);
      });
  }, [draft.catalog_models]);

  const filteredCatalog = useMemo(() => {
    const q = debouncedCatalogSearch.trim().toLowerCase();
    const list = draft.catalog_models || [];
    return list.filter((m) => {
      if (catalogPrefix !== 'all' && !m.startsWith(`${catalogPrefix}/`)) return false;
      if (q && !m.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [draft.catalog_models, debouncedCatalogSearch, catalogPrefix]);

  const visibleCatalog = useMemo(
    () => filteredCatalog.slice(0, catalogLimit),
    [filteredCatalog, catalogLimit]
  );
  const remainingCatalogCount = Math.max(0, filteredCatalog.length - visibleCatalog.length);

  const quickPickPinnedSet = useMemo(() => new Set(draft.pinned_models || []), [draft.pinned_models]);
  const quickPickAllModels = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    const add = (raw?: string) => {
      const m = (raw || '').trim();
      if (m && !seen.has(m)) {
        seen.add(m);
        out.push(m);
      }
    };
    for (const m of draft.catalog_models || []) add(m);
    for (const m of draft.pinned_models || []) add(m);
    add(draft.model);
    return out;
  }, [draft.catalog_models, draft.pinned_models, draft.model]);

  const quickPickPrefixes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of quickPickAllModels) {
      const slash = m.indexOf('/');
      if (slash > 0) {
        const pfx = m.slice(0, slash);
        counts.set(pfx, (counts.get(pfx) || 0) + 1);
      }
    }
    if (counts.size < 2) return [] as Array<{ prefix: string; count: number }>;
    return Array.from(counts.entries())
      .map(([prefix, count]) => ({ prefix, count }))
      .sort((a, b) => {
        if (a.prefix === 'auto') return -1;
        if (b.prefix === 'auto') return 1;
        return b.count - a.count || a.prefix.localeCompare(b.prefix);
      });
  }, [quickPickAllModels]);

  const quickPickFiltered = useMemo(() => {
    const q = modelMenuSearch.trim().toLowerCase();
    return quickPickAllModels.filter((m) => {
      if (modelMenuPrefix === '__pinned__' && !quickPickPinnedSet.has(m)) return false;
      if (modelMenuPrefix !== 'all' && modelMenuPrefix !== '__pinned__' && !m.startsWith(`${modelMenuPrefix}/`)) {
        return false;
      }
      if (q && !m.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [quickPickAllModels, modelMenuPrefix, quickPickPinnedSet, modelMenuSearch]);

  const retryOverrideCount = useMemo(() => countRetryOverrides(draft.retry_policy), [draft.retry_policy]);

  const ctxAutoInfo = useMemo(
    () => resolveModelContextInfo(draft.model, draft.model_context_windows),
    [draft.model, draft.model_context_windows]
  );

  const selectModelWithAutoCtx = (modelId: string) => {
    setCtxManuallyEdited(false);
    const detected = resolveModelContextK(modelId, draft.model_context_windows);
    patchDraft({ model: modelId, context_window_k: detected ?? 128 });
  };

  const handleFetchModels = async () => {
    if (fetchingModels) return;
    const epoch = sheetEpochRef.current;
    const targetId = draft.id || '';
    setFetchingModels(true);
    try {
      const res = await apiFetch<{
        ok?: boolean;
        models?: Array<string | { id?: string; name?: string }>;
        data?: Array<string | { id?: string; name?: string }>;
        model_context_windows?: Record<string, number>;
        detected_context_window_k?: number | null;
        saved?: boolean;
        error?: string;
        detail?: string;
      }>('/api/llm/models', {
        method: 'POST',
        body: JSON.stringify({
          profile_id: targetId,
          base_url: draft.base_url.trim(),
          api_key: parsedInputKeys[0] || '',
          format: draft.format,
          model: draft.model.trim(),
          proxy_url: draft.proxy_url.trim(),
          save_catalog: Boolean(targetId && !dirty && parsedInputKeys.length === 0),
        }),
      });
      if (epoch !== sheetEpochRef.current || (targetId && liveProfileIdRef.current !== targetId)) return;
      if (res.ok === false) {
        push(res.error || res.detail || t('拉取模型列表失败', 'Failed to fetch model list'), 'error');
        return;
      }
      const rawList = res.models ?? res.data ?? [];
      const uniqueIds = Array.from(
        new Set(
          rawList
            .map((item) => (typeof item === 'string' ? item.trim() : String(item?.id || item?.name || '').trim()))
            .filter(Boolean)
        )
      );
      if (uniqueIds.length === 0) {
        push(
          t(
            '上游未返回模型清单，请检查 Base URL / Key 或手动输入',
            'Upstream returned no models. Check Base URL / Key or enter manually.'
          ),
          'info'
        );
        return;
      }
      const idSet = new Set(uniqueIds);
      const isMagpieGw = liveProfile?.source_magpie_id === '__magpie_gateway__';
      const stalePins =
        isMagpieGw &&
        draft.pinned_models.length > 0 &&
        draft.pinned_models.every((m) => !idSet.has(m));
      const mergedCtxMap: Record<string, number> = {
        ...draft.model_context_windows,
        ...(res.model_context_windows || {}),
      };
      const patch: Partial<SheetDraft> = {
        catalog_models: uniqueIds,
        model_context_windows: mergedCtxMap,
      };
      if (stalePins) {
        const autoIds = uniqueIds.filter((m) => m.startsWith('auto/'));
        patch.pinned_models = (autoIds.length > 0 ? autoIds : uniqueIds).slice(0, 16);
        if (!idSet.has(draft.model.trim()) && patch.pinned_models[0]) {
          patch.model = patch.pinned_models[0];
        }
      }
      const effectiveModel = (patch.model || draft.model).trim();
      const autoCtx =
        resolveModelContextK(effectiveModel, mergedCtxMap) ??
        (typeof res.detected_context_window_k === 'number' && res.detected_context_window_k > 0
          ? res.detected_context_window_k
          : null);
      if (autoCtx && !ctxManuallyEdited) {
        patch.context_window_k = autoCtx;
      }
      patchDraft(patch);
      setCatalogSearch('');
      setCatalogPrefix('all');
      setCatalogLimit(80);
      setModelMenuSearch('');
      setModelMenuPrefix('all');
      setModelMenuOpen(true);
      if (res.saved && !dirty && !stalePins) {
        setDirty(false);
        await onSaved();
      }
      if (epoch !== sheetEpochRef.current) return;
      const ctxSourceInfo = resolveModelContextInfo(effectiveModel, mergedCtxMap);
      const ctxHint = autoCtx
        ? t(
            `（当前模型上下文${ctxSourceInfo?.source === 'metadata' ? '元数据识别' : '按名推断'}为 ${formatContextWindowLabel(autoCtx)}）`,
            ` (context ${ctxSourceInfo?.source === 'metadata' ? 'from metadata' : 'inferred'}: ${formatContextWindowLabel(autoCtx)})`
          )
        : '';
      push(
        stalePins
          ? t(
              `已拉取 ${uniqueIds.length} 个实时模型并刷新失效置顶${ctxHint}，记得保存配置`,
              `Fetched ${uniqueIds.length} live models and refreshed stale pins${ctxHint}. Remember to save.`
            )
          : t(
              `已拉取 ${uniqueIds.length} 个实时可用模型${ctxHint}`,
              `Fetched ${uniqueIds.length} live models${ctxHint}`
            ),
        'success'
      );
    } catch (e) {
      if (epoch !== sheetEpochRef.current) return;
      push(e instanceof Error ? e.message : t('拉取模型列表失败', 'Failed to fetch model list'), 'error');
    } finally {
      if (epoch === sheetEpochRef.current) {
        setFetchingModels(false);
      }
    }
  };

  const togglePinModel = (modelId: string) => {
    const exists = draft.pinned_models.includes(modelId);
    patchDraft({
      pinned_models: exists
        ? draft.pinned_models.filter((m) => m !== modelId)
        : [...draft.pinned_models, modelId],
    });
  };

  const saveInternal = async (closeAfter = false): Promise<LlmProfile | null> => {
    if (!draft.name.trim()) {
      push(t('请填写供应商名称', 'Please enter a provider name'), 'error');
      return null;
    }
    if (!draft.model.trim()) {
      push(t('请填写当前默认模型名', 'Please enter the default model name'), 'error');
      return null;
    }
    if (saving) return null;
    setSaving(true);
    try {
      const cleanRetry = normalizeRetryPolicy(draft.retry_policy);
      const payload: Record<string, unknown> = {
        id: draft.id || '',
        name: draft.name.trim(),
        format: draft.format,
        model: draft.model.trim(),
        base_url: draft.base_url.trim(),
        proxy_url: draft.proxy_url.trim(),
        max_tokens: (() => {
          const mt = parseNum(draft.max_tokens, 0);
          return mt <= 0 ? 0 : Math.max(128, Math.min(128000, mt));
        })(),
        max_tokens_field: draft.format === 'openai' ? draft.max_tokens_field : 'max_tokens',
        temperature: Math.max(0, Math.min(2, parseNum(draft.temperature, 0.2))),
        context_window_k: (() => {
          const parsedCtx = parseNum(ctxInputText, parseNum(draft.context_window_k, 128));
          if (ctxManuallyEdited) {
            return Math.max(16, Math.min(1000, parsedCtx));
          }
          const autoK = resolveModelContextK(draft.model.trim(), draft.model_context_windows);
          const storedK = parseNum(draft.context_window_k, 128);
          if (autoK && (storedK === 128 || !draft.id)) {
            return Math.max(16, Math.min(1000, autoK));
          }
          return Math.max(16, Math.min(1000, storedK));
        })(),
        model_context_windows: draft.model_context_windows,
        priority: Math.max(0, Math.min(1000, parseNum(draft.priority, 10))),
        excluded: draft.excluded,
        enabled: draft.enabled,
        icon: draft.icon.trim(),
        pinned_models: draft.pinned_models,
        catalog_models: draft.catalog_models,
        rate_per_second: Math.max(0, parseNum(draft.rate_per_second, 0)),
        rate_per_minute: Math.trunc(Math.max(0, parseNum(draft.rate_per_minute, 0))),
        session_header_key: draft.session_header_key.trim(),
        bind_fallback: draft.bind_fallback,
        thinking_mode: draft.thinking_mode,
        reasoning_effort: draft.reasoning_effort,
        streaming: draft.streaming,
        retry_policy: Object.keys(cleanRetry).length > 0 ? cleanRetry : null,
        ...(liveProfile?.source_magpie_id ? { source_magpie_id: liveProfile.source_magpie_id } : {}),
      };

      // 新建配置或当前无任何 Key 时，直接随 upsert 提交 api_keys；已有 Key 池则通过 /keys action:'add' 追加防覆盖
      const hasExistingKeys = (liveProfile?.key_count ?? keyPool.length) > 0;
      const shouldAppendKeysSeparately = Boolean(draft.id && hasExistingKeys && parsedInputKeys.length > 0);
      if (!shouldAppendKeysSeparately && parsedInputKeys.length > 0) {
        payload.api_keys = parsedInputKeys;
        payload.api_key = parsedInputKeys[0];
      }

      const res = await apiFetch<LlmProfile | { ok?: boolean; profile: LlmProfile }>('/api/llm/profiles', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      let saved = ('profile' in res && res.profile ? res.profile : res) as LlmProfile;

      let appendedCount = parsedInputKeys.length;
      if (shouldAppendKeysSeparately && saved.id) {
        const keyRes = await apiFetch<{ ok?: boolean; profile?: LlmProfile; added?: number }>(
          `/api/llm/profiles/${encodeURIComponent(saved.id)}/keys`,
          {
            method: 'POST',
            body: JSON.stringify({ action: 'add', keys: parsedInputKeys }),
          }
        );
        if (keyRes?.profile) saved = keyRes.profile;
        appendedCount = keyRes?.added ?? parsedInputKeys.length;
      }

      setLiveProfile(saved);
      setDraft(profileToSheetDraft(saved, false, isEn));
      autoNameRef.current = false;
      setKeyInput('');
      setDirty(false);
      push(
        shouldAppendKeysSeparately
          ? t(
              `已保存「${saved.name}」并追加 ${appendedCount} 把 Key`,
              `Saved "${saved.name}" and appended ${appendedCount} keys`
            )
          : t(`供应商「${saved.name}」已保存`, `Provider "${saved.name}" saved`),
        'success'
      );
      await onSaved(saved);
      if (closeAfter) onClose();
      return saved;
    } catch (e) {
      push(e instanceof Error ? e.message : t('保存供应商配置失败', 'Failed to save provider config'), 'error');
      return null;
    } finally {
      setSaving(false);
    }
  };

  useSaveShortcut(() => {
    void saveInternal(false);
  }, open && !saving);

  const handleKeyPoolAction = async (
    action: 'add' | 'remove' | 'reset_key',
    opts?: { keys?: string[]; key_id?: string }
  ) => {
    if (!draft.id || keyOpBusy) return;
    const epoch = sheetEpochRef.current;
    const targetId = draft.id;
    if (action === 'remove' && opts?.key_id) {
      const ok = await confirm({
        title: t('从 Key 池移除该密钥？', 'Remove key from pool?'),
        description: t('移除后该把 API Key 将不再参与轮换。', 'This API key will no longer participate in rotation.'),
        confirmText: t('确认移除', 'Remove'),
        cancelText: t('取消', 'Cancel'),
        danger: true,
      });
      if (!ok || epoch !== sheetEpochRef.current) return;
    }
    const opTag = `${action}:${opts?.key_id || 'batch'}`;
    setKeyOpBusy(opTag);
    try {
      const res = await apiFetch<{ ok?: boolean; profile?: LlmProfile; added?: number; error?: string; detail?: string }>(
        `/api/llm/profiles/${encodeURIComponent(targetId)}/keys`,
        {
          method: 'POST',
          body: JSON.stringify({ action, ...opts }),
        }
      );
      if (epoch !== sheetEpochRef.current || liveProfileIdRef.current !== targetId) return;
      if (res?.ok === false) {
        push(res.error || res.detail || t('操作 Key 池失败', 'Key pool operation failed'), 'error');
        return;
      }
      if (res?.profile) {
        setLiveProfile(res.profile);
      }
      if (action === 'add') {
        setKeyInput('');
        const addedCount = res?.added ?? opts?.keys?.length ?? 0;
        push(
          t(`已追加 ${addedCount} 把 Key 到轮换池`, `Added ${addedCount} keys to rotation pool`),
          'success'
        );
      } else if (action === 'remove') {
        push(t('已从轮换池移除该 Key', 'Removed key from rotation pool'), 'success');
      } else {
        push(t('已重置该 Key 冷却状态', 'Key cooldown reset'), 'success');
      }
      await onSaved(res?.profile);
    } catch (e) {
      if (epoch !== sheetEpochRef.current) return;
      push(e instanceof Error ? e.message : t('Key 池操作失败', 'Key pool operation failed'), 'error');
    } finally {
      if (epoch === sheetEpochRef.current) {
        setKeyOpBusy(null);
      }
    }
  };

  const handleResetAllKeysCooldown = async () => {
    if (!draft.id || keyOpBusy) return;
    const epoch = sheetEpochRef.current;
    const targetId = draft.id;
    setKeyOpBusy('reset_all');
    try {
      await apiFetch('/api/llm/pool/reset', {
        method: 'POST',
        body: JSON.stringify({ profile_id: targetId }),
      });
      if (epoch !== sheetEpochRef.current || liveProfileIdRef.current !== targetId) return;
      push(t('已重置该节点及全部 Key 的冷却状态', 'Reset cooldown for this provider and all keys'), 'success');
      await onSaved();
    } catch (e) {
      if (epoch !== sheetEpochRef.current) return;
      push(e instanceof Error ? e.message : t('重置冷却失败', 'Failed to reset cooldown'), 'error');
    } finally {
      if (epoch === sheetEpochRef.current) {
        setKeyOpBusy(null);
      }
    }
  };

  const formatExportError = (e: unknown, fallback: string): string => {
    const msg = e instanceof Error ? e.message : '';
    if (/404|405|not found|method not allowed/i.test(msg)) {
      return t(
        '当前后端进程尚未加载明文导出接口，请待运行中任务结束后重启服务即可使用',
        'Plaintext export endpoint is not loaded in the current backend process. Restart the server after active tasks finish.'
      );
    }
    return msg || fallback;
  };

  const handleCopySingleKey = async (keyId: string) => {
    if (!draft.id || !keyId || copyingKeyId) return;
    setCopyingKeyId(keyId);
    try {
      const res = await apiFetch<{ ok?: boolean; key?: string; error?: string; detail?: string }>(
        `/api/llm/profiles/${encodeURIComponent(draft.id)}/export-credentials`,
        {
          method: 'POST',
          body: JSON.stringify({ key_id: keyId }),
        }
      );
      const rawKey = (res?.key || '').trim();
      if (!rawKey) {
        push(res?.error || res?.detail || t('未获取到可复制的 API Key', 'No API key returned to copy'), 'error');
        return;
      }
      const ok = await copyText(rawKey);
      if (ok) {
        setCopiedKeyId(keyId);
        if (copiedKeyTimerRef.current !== null) window.clearTimeout(copiedKeyTimerRef.current);
        copiedKeyTimerRef.current = window.setTimeout(() => setCopiedKeyId(null), 1600);
        push(t('已复制完整 API Key', 'Full API key copied'), 'success');
      } else {
        push(t('复制失败，请检查浏览器剪贴板权限', 'Copy failed. Check browser clipboard permissions.'), 'error');
      }
    } catch (e) {
      push(formatExportError(e, t('获取 API Key 失败', 'Failed to fetch API key')), 'error');
    } finally {
      setCopyingKeyId(null);
    }
  };

  const handleExportCredentials = async (mode: 'copy_url_key' | 'copy_keys_only' | 'download_txt' | 'download_json') => {
    if (exportingCreds) return;
    setExportingCreds(true);
    try {
      let savedKeys: string[] = [];
      let baseUrl = draft.base_url.trim();
      let model = draft.model.trim();
      let name = draft.name.trim() || 'provider';
      let fmt = draft.format;

      if (draft.id) {
        const res = await apiFetch<{
          ok?: boolean;
          name?: string;
          format?: string;
          base_url?: string;
          model?: string;
          keys?: string[];
          error?: string;
          detail?: string;
        }>(`/api/llm/profiles/${encodeURIComponent(draft.id)}/export-credentials`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
        if (res?.ok === false) {
          push(res.error || res.detail || t('读取供应商凭据失败', 'Failed to load provider credentials'), 'error');
          return;
        }
        savedKeys = Array.isArray(res?.keys) ? res.keys.map((k) => String(k || '').trim()).filter(Boolean) : [];
        if (!baseUrl && res?.base_url) baseUrl = String(res.base_url).trim();
        if (!model && res?.model) model = String(res.model).trim();
        if (!draft.name.trim() && res?.name) name = String(res.name).trim();
      }

      const mergedKeys = Array.from(new Set([...savedKeys, ...parsedInputKeys]));
      if (mode === 'copy_keys_only') {
        if (mergedKeys.length === 0) {
          push(t('当前供应商暂无可复制的 API Key', 'No API keys available to copy for this provider'), 'info');
          return;
        }
        const ok = await copyText(mergedKeys.join('\n'));
        push(
          ok
            ? t(`已复制全部 ${mergedKeys.length} 把 API Key（每行一把）`, `Copied all ${mergedKeys.length} API keys (one per line)`)
            : t('复制失败，请检查剪贴板权限', 'Copy failed. Check clipboard permissions.'),
          ok ? 'success' : 'error'
        );
        return;
      }

      const lines: string[] = [
        `Name: ${name}`,
        `Format: ${fmt}`,
        `Base URL: ${baseUrl || t('(未填写)', '(not set)')}`,
        `Model: ${model || t('(未填写)', '(not set)')}`,
      ];
      if (mergedKeys.length === 1) {
        lines.push(`API Key: ${mergedKeys[0]}`);
      } else if (mergedKeys.length > 1) {
        lines.push(`API Keys (${mergedKeys.length}):`);
        for (const k of mergedKeys) lines.push(k);
      } else {
        lines.push(`API Key: ${t('(空 / 本地免密)', '(empty / local no-auth)')}`);
      }
      const txtContent = `${lines.join('\n')}\n`;

      if (mode === 'copy_url_key') {
        const ok = await copyText(txtContent.trimEnd());
        push(
          ok
            ? t(
                `已复制 Base URL 与 ${mergedKeys.length} 把 Key（可直接粘贴跨端迁移）`,
                `Copied Base URL and ${mergedKeys.length} keys`
              )
            : t('复制失败，请检查剪贴板权限', 'Copy failed. Check clipboard permissions.'),
          ok ? 'success' : 'error'
        );
        return;
      }

      const safeSlug = (name || 'provider')
        .replace(/[^\w\u4e00-\u9fa5.-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40) || 'provider';
      const isJson = mode === 'download_json';
      const content = isJson
        ? JSON.stringify(
            {
              name,
              format: fmt,
              base_url: baseUrl,
              model,
              api_key: mergedKeys[0] || '',
              api_keys: mergedKeys,
            },
            null,
            2
          ) + '\n'
        : txtContent;
      const blob = new Blob([content], {
        type: isJson ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = isJson ? `${safeSlug}-provider.json` : `${safeSlug}-url-key.txt`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      push(t(`已导出 ${a.download}`, `Exported ${a.download}`), 'success');
    } catch (e) {
      push(formatExportError(e, t('导出 URL 与 Key 失败', 'Failed to export URL & keys')), 'error');
    } finally {
      setExportingCreds(false);
    }
  };

  const handleOpenVaultPicker = async () => {
    const nextOpen = !vaultOpen;
    setVaultOpen(nextOpen);
    if (!nextOpen || vaultProjects.length > 0) return;
    const epoch = sheetEpochRef.current;
    setVaultLoading(true);
    try {
      const res = await apiFetch<KeysVaultResponse>('/api/keys/vault');
      if (epoch !== sheetEpochRef.current) return;
      const entries = Object.entries(res?.by_project || {})
        .filter(([, cnt]) => cnt > 0)
        .map(([project, count]) => ({ project, count }))
        .sort((a, b) => b.count - a.count);
      setVaultProjects(entries);
      if (entries.length > 0 && !vaultProject) {
        setVaultProject(entries[0].project);
      }
    } catch (e) {
      if (epoch !== sheetEpochRef.current) return;
      push(e instanceof Error ? e.message : t('读取资产 Key 金库失败', 'Failed to read API Key Vault'), 'error');
    } finally {
      if (epoch === sheetEpochRef.current) {
        setVaultLoading(false);
      }
    }
  };

  const handleImportFromVault = async () => {
    if (!vaultProject || vaultImporting) return;
    const epoch = sheetEpochRef.current;
    const hadUnsavedFields = dirty;
    const prevId = draft.id;
    const preserved = {
      name: draft.name,
      format: draft.format,
      base_url: draft.base_url,
      model: draft.model,
      proxy_url: draft.proxy_url,
      icon: draft.icon,
      icon_url: draft.icon_url,
      pinned_models: draft.pinned_models,
      catalog_models: draft.catalog_models,
      rate_per_second: draft.rate_per_second,
      rate_per_minute: draft.rate_per_minute,
      session_header_key: draft.session_header_key,
      max_tokens: draft.max_tokens,
      max_tokens_field: draft.max_tokens_field,
      temperature: draft.temperature,
      context_window_k: draft.context_window_k,
      model_context_windows: draft.model_context_windows,
      priority: draft.priority,
      excluded: draft.excluded,
      enabled: draft.enabled,
      thinking_mode: draft.thinking_mode,
      reasoning_effort: draft.reasoning_effort,
      streaming: draft.streaming,
      bind_fallback: draft.bind_fallback,
      retry_policy: draft.retry_policy,
    };
    setVaultImporting(true);
    try {
      const res = await apiFetch<{
        ok?: boolean;
        profile?: LlmProfile;
        imported_keys?: number;
        imported?: number;
        added?: number;
        total_keys?: number;
        error?: string;
        detail?: string;
      }>('/api/llm/import-vault', {
        method: 'POST',
        body: JSON.stringify({
          project: vaultProject,
          profile_id: prevId || '',
          name: draft.name.trim() || vaultProject,
          format: draft.format,
          base_url: draft.base_url.trim(),
          model: draft.model.trim() || 'gpt-4.1',
          exclude_invalid: vaultExcludeInvalid,
          replace_keys: vaultReplaceKeys,
        }),
      });
      if (epoch !== sheetEpochRef.current) return;
      if (res?.ok === false) {
        push(res.error || res.detail || t('从金库导入 Key 失败', 'Failed to import keys from vault'), 'error');
        return;
      }
      if (res?.profile) {
        setLiveProfile(res.profile);
        const freshDraft = profileToSheetDraft(res.profile, false, isEn);
        setDraft(
          hadUnsavedFields
            ? {
                ...freshDraft,
                ...preserved,
                id: res.profile.id,
                name: preserved.name.trim() ? preserved.name : freshDraft.name,
                pinned_models: prevId || preserved.pinned_models.length > 0 ? preserved.pinned_models : freshDraft.pinned_models,
                catalog_models: prevId || preserved.catalog_models.length > 0 ? preserved.catalog_models : freshDraft.catalog_models,
              }
            : freshDraft
        );
        autoNameRef.current = false;
        setDirty(Boolean(hadUnsavedFields));
      }
      const cnt = res?.imported_keys ?? res?.imported ?? res?.added ?? res?.total_keys ?? 0;
      push(
        t(`已从资产金库「${vaultProject}」导入 ${cnt} 把 Key`, `Imported ${cnt} keys from vault "${vaultProject}"`),
        'success'
      );
      setVaultOpen(false);
      await onSaved(res?.profile);
    } catch (e) {
      if (epoch !== sheetEpochRef.current) return;
      push(e instanceof Error ? e.message : t('从金库导入 Key 失败', 'Failed to import keys from vault'), 'error');
    } finally {
      if (epoch === sheetEpochRef.current) {
        setVaultImporting(false);
      }
    }
  };

  const handleTest = async (keyId?: string) => {
    if (testing) return;
    const epoch = sheetEpochRef.current;
    let targetId = draft.id;
    if (!targetId || dirty || parsedInputKeys.length > 0) {
      const saved = await saveInternal(false);
      if (!saved || epoch !== sheetEpochRef.current) return;
      targetId = saved.id;
    }
    setTesting(true);
    setTestingKeyId(keyId || null);
    setTestResult(null);
    try {
      const res = await apiFetch<LlmTestResult>(`/api/llm/profiles/${encodeURIComponent(targetId)}/test`, {
        method: 'POST',
        body: JSON.stringify({
          ...(keyId ? { key_id: keyId } : {}),
          ...(draft.model.trim() ? { model: draft.model.trim() } : {}),
        }),
      });
      if (epoch !== sheetEpochRef.current || (targetId && liveProfileIdRef.current && liveProfileIdRef.current !== targetId)) {
        return;
      }
      setTestResult(res);
      push(
        res.ok
          ? t(`连通实测通过（${res.latency_ms ?? 0}ms）`, `Connectivity test passed (${res.latency_ms ?? 0}ms)`)
          : t(
              `连通测试失败：${res.error || res.detail || '未知错误'}`,
              `Connectivity test failed: ${res.error || res.detail || 'Unknown error'}`
            ),
        res.ok ? 'success' : 'error'
      );
      await onSaved();
    } catch (e) {
      if (epoch !== sheetEpochRef.current) return;
      const msg = e instanceof Error ? e.message : t('连通测试异常', 'Connectivity test error');
      setTestResult({ ok: false, error: msg });
      push(msg, 'error');
    } finally {
      if (epoch === sheetEpochRef.current) {
        setTesting(false);
        setTestingKeyId(null);
      }
    }
  };

  if (!mounted || typeof document === 'undefined') return null;

  const vaultProjectOptions = vaultProjects.map((vp) => ({
    value: vp.project,
    label: `${vp.project}`,
    hint: t(`${vp.count} 把可用 Key`, `${vp.count} available keys`),
  }));

  const currentModelPinned = Boolean(draft.model.trim() && draft.pinned_models.includes(draft.model.trim()));

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={
        isNew
          ? t('新建 LLM 供应商', 'New LLM Provider')
          : t(`编辑供应商 ${draft.name}`, `Edit Provider ${draft.name}`)
      }
      className={cn('fixed inset-0 z-50 flex justify-end', closing && 'pointer-events-none')}
    >
      <div
        className={cn(
          closing ? 'anim-overlay-out' : 'anim-overlay',
          'fixed inset-0 bg-black/25 backdrop-blur-[2px] dark:bg-black/50'
        )}
        onClick={() => void handleRequestClose()}
      />

      <div
        className={cn(
          closing ? 'anim-sheet-out' : 'anim-sheet',
          'relative z-10 flex h-full w-full max-w-[560px] flex-col bg-[var(--bg-surface)] shadow-2xl ring-1 ring-[var(--border-strong)]'
        )}
      >
        {/* Sticky Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <div className="flex min-w-0 items-center gap-2.5">
            <ProviderIcon
              name={draft.name}
              baseUrl={draft.base_url}
              model={draft.model}
              format={draft.format}
              iconUrl={draft.icon_url}
              size="md"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h3 className="truncate text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  {isNew ? t('新建 LLM 供应商', 'New LLM Provider') : draft.name || t('编辑供应商', 'Edit Provider')}
                </h3>
                {isActive && (
                  <Badge tone="amber" className="px-1.5 py-0 text-[10px]">
                    <Star className="h-2.5 w-2.5 fill-current" />
                    <span>{t('激活中', 'Active')}</span>
                  </Badge>
                )}
                {(dirty || parsedInputKeys.length > 0) && (
                  <Badge tone="blue" className="px-1.5 py-0 text-[10px]">
                    {t('未保存', 'Unsaved')}
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                {isNew
                  ? t(
                      '支持单 Key、多 Key 轮换池与 OpenAI / Responses / Anthropic / Gemini 协议。',
                      'Supports single key, multi-key rotation pools, and OpenAI / Responses / Anthropic / Gemini protocols.'
                    )
                  : t('修改保存后立即生效，快捷键 Ctrl+S 保存。', 'Changes apply immediately after saving. Press Ctrl+S to save.')}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {(!isNew || draft.base_url.trim() || parsedInputKeys.length > 0) && (
              <ActionMenu
                variant="secondary"
                size="sm"
                align="right"
                disabled={exportingCreds}
                label={exportingCreds ? t('导出中…', 'Exporting…') : t('导出 URL/Key', 'Export URL/Key')}
                icon={
                  exportingCreds ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )
                }
                items={[
                  {
                    id: 'copy_url_key',
                    label: t('复制 URL + Key', 'Copy URL + Key'),
                    hint: t('含名称 / 格式 / Base URL / 模型与全部 Key', 'Includes name, format, Base URL, model, and all keys'),
                    icon: <Copy className="h-3.5 w-3.5" />,
                    onSelect: () => void handleExportCredentials('copy_url_key'),
                  },
                  {
                    id: 'copy_keys_only',
                    label: t('仅复制全部 Key', 'Copy All Keys Only'),
                    hint: t('每行一把，可直接粘入多行批量粘贴', 'One per line, ready for multi-line batch paste'),
                    icon: <KeyRound className="h-3.5 w-3.5" />,
                    onSelect: () => void handleExportCredentials('copy_keys_only'),
                  },
                  {
                    id: 'download_txt',
                    label: t('导出 URL + Key (.txt)', 'Export URL + Key (.txt)'),
                    hint: t('下载纯文本配置便于备份或跨端填写', 'Download plain text for backup or transfer'),
                    icon: <FileText className="h-3.5 w-3.5" />,
                    onSelect: () => void handleExportCredentials('download_txt'),
                  },
                  {
                    id: 'download_json',
                    label: t('导出 JSON 配置 (.json)', 'Export JSON Config (.json)'),
                    hint: t('结构化导出 base_url / model / api_keys', 'Structured export of base_url, model, and api_keys'),
                    icon: <FileJson className="h-3.5 w-3.5" />,
                    onSelect: () => void handleExportCredentials('download_json'),
                  },
                ]}
              />
            )}
            <button
              type="button"
              onClick={() => void handleRequestClose()}
              aria-label={t('关闭抽屉', 'Close drawer')}
              className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="stream-scroller flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {/* 快捷预设（仅新建时显示，3x2 对齐网格） */}
          {isNew && (
            <div className="space-y-1.5">
              <span className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                {t('快捷预设', 'Quick Presets')}
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {PROVIDER_PRESETS.map((pr) => (
                  <button
                    key={pr.label}
                    type="button"
                    onClick={() => {
                      const shouldReplaceName = autoNameRef.current || !draft.name.trim();
                      if (shouldReplaceName) autoNameRef.current = true;
                      const detected = resolveModelContextK(pr.model, draft.model_context_windows);
                      setCtxManuallyEdited(false);
                      patchDraft({
                        ...(shouldReplaceName ? { name: pr.name } : {}),
                        format: pr.format,
                        base_url: pr.base_url,
                        model: pr.model,
                        context_window_k: detected ?? 128,
                        max_tokens_field: pr.max_tokens_field || 'max_tokens',
                        pinned_models: draft.pinned_models.includes(pr.model)
                          ? draft.pinned_models
                          : [...draft.pinned_models, pr.model],
                      });
                    }}
                    className="truncate rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-center text-[11.5px] font-medium text-zinc-700 transition-colors hover:border-zinc-400 hover:bg-white hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-zinc-600 dark:hover:text-zinc-50 cursor-pointer"
                  >
                    {isEn && pr.labelEn ? pr.labelEn : pr.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Section 1: 核心连接 */}
          <div className="space-y-3 rounded-xl border border-zinc-200/85 bg-zinc-50/40 p-3.5 dark:border-zinc-800/90 dark:bg-zinc-900/35">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
                {t('1 · 核心连接', '1 · Core Connection')}
              </span>
              <ToggleSwitch
                size="sm"
                checked={draft.enabled}
                onChange={(v) => patchDraft({ enabled: v })}
                label={draft.enabled ? t('已启用', 'Enabled') : t('已停用', 'Disabled')}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="block text-[11.5px] font-medium text-zinc-700 dark:text-zinc-300">
                  {t('供应商名称', 'Provider Name')}
                </label>
                <input
                  value={draft.name}
                  onChange={(e) => {
                    autoNameRef.current = e.target.value.trim() === '';
                    patchDraft({ name: e.target.value });
                  }}
                  placeholder={t('例如：GPT-5 主力 / Claude / Coarena', 'e.g. GPT-5 Primary / Claude / Coarena')}
                  className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 text-[12.5px] text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400/20 dark:border-zinc-700 dark:text-zinc-100"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11.5px] font-medium text-zinc-700 dark:text-zinc-300">
                  {t('协议格式', 'Protocol Format')}
                </label>
                <SelectMenu
                  size="md"
                  value={draft.format}
                  onChange={(v) => {
                    const fmt = normalizeFormat(v);
                    const curUrl = draft.base_url.trim();
                    const shouldSwapUrl =
                      !curUrl ||
                      curUrl === DEFAULT_OPENAI_URL ||
                      curUrl === DEFAULT_ANTHROPIC_URL ||
                      curUrl === DEFAULT_GEMINI_URL;
                    const curModel = draft.model.trim();
                    const shouldSwapModel =
                      !curModel ||
                      curModel === DEFAULT_OPENAI_MODEL ||
                      curModel === DEFAULT_ANTHROPIC_MODEL ||
                      curModel === DEFAULT_GEMINI_MODEL;
                    const nextFmtUrl =
                      fmt === 'anthropic'
                        ? DEFAULT_ANTHROPIC_URL
                        : fmt === 'gemini'
                          ? DEFAULT_GEMINI_URL
                          : DEFAULT_OPENAI_URL;
                    const nextFmtModel =
                      fmt === 'anthropic'
                        ? DEFAULT_ANTHROPIC_MODEL
                        : fmt === 'gemini'
                          ? DEFAULT_GEMINI_MODEL
                          : DEFAULT_OPENAI_MODEL;
                    const nextFmtCtx =
                      shouldSwapModel && !ctxManuallyEdited
                        ? resolveModelContextK(nextFmtModel, draft.model_context_windows) ?? 128
                        : undefined;
                    patchDraft({
                      format: fmt,
                      ...(shouldSwapUrl ? { base_url: nextFmtUrl } : {}),
                      ...(shouldSwapModel ? { model: nextFmtModel } : {}),
                      ...(nextFmtCtx !== undefined ? { context_window_k: nextFmtCtx } : {}),
                      ...(fmt !== 'openai' ? { max_tokens_field: 'max_tokens' } : {}),
                    });
                  }}
                  className="w-full"
                  options={[
                    { value: 'openai', label: 'OpenAI Chat Completions', hint: '/v1/chat/completions' },
                    { value: 'openai-responses', label: 'OpenAI Responses API', hint: '/v1/responses' },
                    { value: 'anthropic', label: 'Anthropic Messages', hint: '/v1/messages' },
                    {
                      value: 'gemini',
                      label: t('Google Gemini 原生协议 (REST)', 'Google Gemini Native (REST)'),
                      hint: '/v1beta/models/:generateContent',
                    },
                  ]}
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[11.5px] font-medium text-zinc-700 dark:text-zinc-300">Base URL</label>
              <input
                value={draft.base_url}
                onChange={(e) => patchDraft({ base_url: e.target.value })}
                placeholder={
                  draft.format === 'anthropic'
                    ? DEFAULT_ANTHROPIC_URL
                    : draft.format === 'gemini'
                      ? DEFAULT_GEMINI_URL
                      : DEFAULT_OPENAI_URL
                }
                className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400/20 dark:border-zinc-700 dark:text-zinc-100"
              />
            </div>

            <div ref={modelMenuWrapRef} className="relative space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-[11.5px] font-medium text-zinc-700 dark:text-zinc-300">
                  {t('当前默认模型 (Model)', 'Default Model')}
                </label>
                {quickPickAllModels.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setModelMenuOpen((v) => !v)}
                    className="font-mono text-[10.5px] text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 cursor-pointer"
                  >
                    {t(
                      `${quickPickAllModels.length} 个可选 · ${modelMenuOpen ? '收起' : '展开选择'}`,
                      `${quickPickAllModels.length} available · ${modelMenuOpen ? 'Hide' : 'Browse'}`
                    )}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <input
                    value={draft.model}
                    onChange={(e) => {
                      const nextModel = e.target.value;
                      if (!ctxManuallyEdited) {
                        const detected = resolveModelContextK(nextModel, draft.model_context_windows);
                        patchDraft({ model: nextModel, context_window_k: detected ?? 128 });
                      } else {
                        patchDraft({ model: nextModel });
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowDown' && quickPickAllModels.length > 0 && !modelMenuOpen) {
                        e.preventDefault();
                        setModelMenuOpen(true);
                      }
                    }}
                    placeholder="gpt-4.1 / claude-sonnet-4-20250514 / gemini-2.5-pro / deepseek-chat"
                    className={cn(
                      'h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] pl-3 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400/20 dark:border-zinc-700 dark:text-zinc-100',
                      quickPickAllModels.length > 0 ? 'pr-8' : 'pr-3'
                    )}
                  />
                  {quickPickAllModels.length > 0 && (
                    <button
                      type="button"
                      aria-label={modelMenuOpen ? t('收起模型列表', 'Collapse model list') : t('展开模型列表', 'Expand model list')}
                      aria-expanded={modelMenuOpen}
                      onClick={() => setModelMenuOpen((v) => !v)}
                      title={t(
                        `从已拉取的 ${quickPickAllModels.length} 个模型中选择`,
                        `Choose from ${quickPickAllModels.length} fetched models`
                      )}
                      className="absolute top-1 right-1 flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                    >
                      <ChevronDown
                        className={cn('h-3.5 w-3.5 transition-transform duration-150', modelMenuOpen && 'rotate-180')}
                      />
                    </button>
                  )}
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="h-9 shrink-0 px-3"
                  disabled={fetchingModels}
                  onClick={() => void handleFetchModels()}
                  title={t(
                    '请求上游 /models 接口并写入全量可选模型目录',
                    'Fetch upstream /models and populate the full model catalog'
                  )}
                >
                  {fetchingModels ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                  <span>{t('拉取模型', 'Fetch Models')}</span>
                </Button>
              </div>

              {modelMenuMounted && quickPickAllModels.length > 0 && (
                <div
                  role="listbox"
                  aria-label={t('可选模型列表', 'Available models')}
                  className={cn(
                    modelMenuClosing ? 'anim-pop-out pointer-events-none' : 'anim-pop',
                    'absolute top-full right-0 left-0 z-30 mt-1.5 overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-700/80 dark:bg-zinc-950'
                  )}
                >
                  <div className="flex items-center gap-2 border-b border-zinc-200/80 p-2 dark:border-zinc-800">
                    <div className="relative flex min-w-0 flex-1 items-center">
                      <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-zinc-400" />
                      <input
                        ref={modelMenuSearchRef}
                        type="text"
                        value={modelMenuSearch}
                        onChange={(e) => setModelMenuSearch(e.target.value)}
                        placeholder={t(
                          `搜索 ${quickPickAllModels.length} 个模型（如 sub2api / gpt / claude）…`,
                          `Search ${quickPickAllModels.length} models (e.g. sub2api / gpt / claude)…`
                        )}
                        className="h-7 w-full rounded-lg border border-zinc-200 bg-zinc-50/70 pr-6 pl-7.5 font-mono text-[11px] text-zinc-900 placeholder:font-sans placeholder:text-zinc-400 focus:border-zinc-400 focus:bg-white focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-zinc-600"
                      />
                      {modelMenuSearch && (
                        <button
                          type="button"
                          onClick={() => {
                            setModelMenuSearch('');
                            modelMenuSearchRef.current?.focus();
                          }}
                          aria-label={t('清空搜索', 'Clear search')}
                          className="absolute right-1.5 rounded p-0.5 text-zinc-400 hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-zinc-400">
                      {quickPickFiltered.length}/{quickPickAllModels.length}
                    </span>
                  </div>

                  {quickPickPrefixes.length >= 2 && (
                    <div className="stream-scroller flex max-h-[78px] flex-wrap items-center gap-1 overflow-y-auto border-b border-zinc-200/70 px-2 py-1.5 dark:border-zinc-800/80">
                      <button
                        type="button"
                        onClick={() => setModelMenuPrefix('all')}
                        className={cn(
                          'shrink-0 rounded-md px-2 py-0.5 font-mono text-[10.5px] leading-4 transition-colors cursor-pointer',
                          modelMenuPrefix === 'all'
                            ? 'bg-zinc-900 font-medium text-white dark:bg-zinc-100 dark:text-zinc-950'
                            : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200/80 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800'
                        )}
                      >
                        {t(`全部 ${quickPickAllModels.length}`, `All ${quickPickAllModels.length}`)}
                      </button>
                      {quickPickPinnedSet.size > 0 && quickPickPinnedSet.size < quickPickAllModels.length && (
                        <button
                          type="button"
                          onClick={() => setModelMenuPrefix('__pinned__')}
                          className={cn(
                            'shrink-0 rounded-md px-2 py-0.5 font-mono text-[10.5px] leading-4 transition-colors cursor-pointer',
                            modelMenuPrefix === '__pinned__'
                              ? 'bg-zinc-900 font-medium text-white dark:bg-zinc-100 dark:text-zinc-950'
                              : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200/80 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800'
                          )}
                        >
                          {t(`置顶 ${quickPickPinnedSet.size}`, `Pinned ${quickPickPinnedSet.size}`)}
                        </button>
                      )}
                      {quickPickPrefixes.map((item) => (
                        <button
                          key={item.prefix}
                          type="button"
                          onClick={() => setModelMenuPrefix(item.prefix)}
                          className={cn(
                            'shrink-0 rounded-md px-2 py-0.5 font-mono text-[10.5px] leading-4 transition-colors cursor-pointer',
                            modelMenuPrefix === item.prefix
                              ? 'bg-zinc-900 font-medium text-white dark:bg-zinc-100 dark:text-zinc-950'
                              : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200/80 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800'
                          )}
                        >
                          {item.prefix} {item.count}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="stream-scroller max-h-60 overflow-y-auto p-1">
                    {quickPickFiltered.length === 0 ? (
                      <div className="px-3 py-5 text-center text-[11.5px] text-zinc-400">
                        {t('未找到匹配模型，可清空搜索或切换分组', 'No matching models. Clear search or switch group.')}
                      </div>
                    ) : (
                      quickPickFiltered.map((m) => {
                        const selected = draft.model.trim() === m;
                        const pinned = quickPickPinnedSet.has(m);
                        const mCtx = resolveModelContextK(m, draft.model_context_windows);
                        return (
                          <div
                            key={m}
                            className={cn(
                              'flex items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-[11.5px] transition-colors',
                              selected
                                ? 'bg-zinc-100 font-semibold text-zinc-950 dark:bg-zinc-800 dark:text-zinc-50'
                                : 'text-zinc-700 hover:bg-zinc-100/80 dark:text-zinc-300 dark:hover:bg-zinc-800/70'
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                selectModelWithAutoCtx(m);
                                setModelMenuOpen(false);
                              }}
                              className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left font-mono cursor-pointer"
                              title={mCtx ? `${m} (${formatContextWindowLabel(mCtx)})` : m}
                            >
                              <span className="min-w-0 flex-1 truncate">{m}</span>
                              {mCtx && (
                                <span
                                  className={cn(
                                    'shrink-0 rounded px-1 py-0.5 text-[9.5px] leading-none tabular-nums',
                                    mCtx >= 1000
                                      ? 'bg-violet-500/12 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300'
                                      : 'bg-zinc-200/80 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400'
                                  )}
                                >
                                  {formatContextWindowLabel(mCtx)}
                                </span>
                              )}
                              {selected && <Check className="h-3.5 w-3.5 shrink-0 text-zinc-900 dark:text-zinc-100" />}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                togglePinModel(m);
                              }}
                              title={pinned ? t('取消置顶', 'Unpin') : t('置顶为常用模型', 'Pin model')}
                              className={cn(
                                'shrink-0 rounded p-1 transition-colors cursor-pointer',
                                pinned
                                  ? 'text-amber-500 hover:bg-amber-500/10'
                                  : 'text-zinc-300 hover:bg-zinc-200/70 hover:text-zinc-600 dark:text-zinc-600 dark:hover:bg-zinc-700 dark:hover:text-zinc-300'
                              )}
                            >
                              <Star className={cn('h-3 w-3', pinned && 'fill-current')} />
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Section 2: Magpie 式多 Key 轮换池 */}
          <div className="space-y-3 rounded-xl border border-zinc-200/85 bg-zinc-50/40 p-3.5 dark:border-zinc-800/90 dark:bg-zinc-900/35">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5 text-zinc-500" />
                <span className="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
                  {t('2 · API Key 多密钥轮换池', '2 · API Key Rotation Pool')}
                </span>
                {keyPool.length > 0 ? (
                  <Badge tone={restingCount > 0 ? 'amber' : 'emerald'} className="font-mono text-[10px]">
                    {t(`${keyPool.length - restingCount}/${keyPool.length} 可用`, `${keyPool.length - restingCount}/${keyPool.length} ready`)}
                  </Badge>
                ) : isLocalEndpoint(draft.base_url) ? (
                  <Badge tone="emerald" className="text-[10px]">
                    {t('本地免 Key', 'Local No-Key')}
                  </Badge>
                ) : null}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setBatchKeyMode((b) => !b)}
                  className="rounded-md border border-zinc-200 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-600 hover:bg-zinc-50 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  {batchKeyMode ? t('单行输入', 'Single Line') : t('多行批量粘贴', 'Batch Paste')}
                </button>
                <button
                  type="button"
                  onClick={() => void handleOpenVaultPicker()}
                  className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Database className="h-3 w-3 text-emerald-500" />
                  <span>{t('从资产金库导入', 'Import from Vault')}</span>
                  <ChevronRight className={cn('h-3.5 w-3.5 transition-transform duration-180', vaultOpen && 'rotate-90')} />
                </button>
              </div>
            </div>

            {/* Key 金库内联导入器 */}
            <Collapsible open={vaultOpen} className="!mt-0">
              <div className="pt-3">
                <div className="space-y-2.5 rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] p-3 dark:border-zinc-800">
                  <div className="flex items-center justify-between">
                    <span className="text-[11.5px] font-semibold text-zinc-900 dark:text-zinc-100">
                      {t('从 API Key 金库一键导入到本供应商', 'Import keys from API Key Vault into this provider')}
                    </span>
                    <button
                      type="button"
                      onClick={() => setVaultOpen(false)}
                      className="rounded p-0.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {vaultLoading ? (
                    <div className="flex items-center gap-2 py-2 text-zinc-400">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>{t('正在读取 API Key 金库…', 'Loading API Key Vault…')}</span>
                    </div>
                  ) : vaultProjects.length === 0 ? (
                    <div className="py-2 text-[11px] text-zinc-400">
                      {t('资产金库暂无可导入的站点 Key', 'No site keys available in the Key Vault')}
                    </div>
                  ) : (
                    <>
                      <SelectMenu
                        size="sm"
                        value={vaultProject}
                        onChange={setVaultProject}
                        options={vaultProjectOptions}
                        placeholder={t('选择站点项目', 'Select site project')}
                        className="w-full"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-3">
                          <ToggleSwitch
                            size="sm"
                            checked={vaultExcludeInvalid}
                            onChange={setVaultExcludeInvalid}
                            label={t('自动跳过失效 Key', 'Skip invalid keys')}
                          />
                          {!isNew && (
                            <ToggleSwitch
                              size="sm"
                              checked={vaultReplaceKeys}
                              onChange={setVaultReplaceKeys}
                              label={t('替换现有 Key', 'Replace existing keys')}
                            />
                          )}
                        </div>
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          disabled={!vaultProject || vaultImporting}
                          onClick={() => void handleImportFromVault()}
                        >
                          {vaultImporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                          <span>{t('立即导入', 'Import Now')}</span>
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </Collapsible>

            {/* 单行或批量多行 Key 输入框 */}
            <div className="space-y-1.5">
              {batchKeyMode ? (
                <textarea
                  rows={3}
                  spellCheck={false}
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value)}
                  placeholder={
                    isNew
                      ? t(
                          '每行粘贴一把 API Key（自动去重），支持一次性挂载数十把 Key 轮换…',
                          'Paste one API key per line (auto-deduplicated) for multi-key rotation…'
                        )
                      : t(
                          '每行粘贴一把新 API Key，点击「追加到 Key 池」或直接保存即可入池…',
                          'Paste one new API key per line, then click Add or Save to append to the pool…'
                        )
                  }
                  className="w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] p-2.5 font-mono text-xs leading-5 text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400/20 dark:border-zinc-700 dark:text-zinc-100"
                />
              ) : (
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <input
                      type={showSingleKey ? 'text' : 'password'}
                      value={keyInput}
                      onPaste={(e) => {
                        const raw = e.clipboardData?.getData('text') || '';
                        if (/[\r\n]/.test(raw)) {
                          e.preventDefault();
                          setBatchKeyMode(true);
                          setKeyInput((prev) => (prev.trim() ? `${prev.trimEnd()}\n${raw}` : raw));
                        }
                      }}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v.includes('\n')) setBatchKeyMode(true);
                        setKeyInput(v);
                      }}
                      autoComplete="new-password"
                      placeholder={
                        keyPool.length > 0
                          ? t(`已有 ${keyPool.length} 把 Key，输入新 Key 可直接追加`, `${keyPool.length} keys stored; enter a new key to append`)
                          : isLocalEndpoint(draft.base_url)
                            ? t('本地模型端点可留空', 'Optional for local endpoints')
                            : draft.format === 'gemini'
                              ? t('AIza...（支持直接粘贴多行）', 'AIza... (multi-line paste supported)')
                              : t('sk-...（支持直接粘贴多行）', 'sk-... (multi-line paste supported)')
                      }
                      className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] pr-9 pl-3 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400/20 dark:border-zinc-700 dark:text-zinc-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSingleKey((s) => !s)}
                      title={showSingleKey ? t('隐藏密钥', 'Hide key') : t('显示密钥', 'Show key')}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                    >
                      {showSingleKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                  {!isNew && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="h-9 shrink-0"
                      disabled={keyOpBusy !== null || parsedInputKeys.length === 0}
                      onClick={() => void handleKeyPoolAction('add', { keys: parsedInputKeys })}
                    >
                      {keyOpBusy === 'add:batch' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                      <span>{t('追加', 'Add')}</span>
                    </Button>
                  )}
                </div>
              )}

              {batchKeyMode && parsedInputKeys.length > 0 && (
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                    {t(`已解析 ${parsedInputKeys.length} 把去重 Key`, `Parsed ${parsedInputKeys.length} unique keys`)}
                  </span>
                  {!isNew && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={keyOpBusy !== null}
                      onClick={() => void handleKeyPoolAction('add', { keys: parsedInputKeys })}
                    >
                      {keyOpBusy === 'add:batch' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                      <span>{t(`立即追加 ${parsedInputKeys.length} 把 Key`, `Add ${parsedInputKeys.length} Keys`)}</span>
                    </Button>
                  )}
                </div>
              )}
            </div>

            {/* 已存多 Key 池实时状态明细列表 */}
            {!isNew && keyPool.length > 0 && (
              <div className="space-y-2 border-t border-zinc-200/70 pt-2.5 dark:border-zinc-800/80">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    {t('池内密钥状态', 'Pool Key Status')} (
                    {filteredKeyPool.length !== keyPool.length
                      ? `${filteredKeyPool.length}/${keyPool.length}`
                      : keyPool.length}
                    )
                  </span>
                  {restingCount > 0 && (
                    <button
                      type="button"
                      disabled={keyOpBusy !== null}
                      onClick={() => void handleResetAllKeysCooldown()}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 hover:underline dark:text-amber-400 cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>{t(`全部恢复冷却 (${restingCount})`, `Reset All Cooldowns (${restingCount})`)}</span>
                    </button>
                  )}
                </div>

                {keyPool.length >= 6 && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-0.5 rounded-lg border border-zinc-200 bg-white p-0.5 dark:border-zinc-800 dark:bg-zinc-950">
                      {(
                        [
                          { id: 'all', label: t(`全部 ${keyPool.length}`, `All ${keyPool.length}`) },
                          { id: 'resting', label: t(`冷却中 ${restingCount}`, `Resting ${restingCount}`) },
                          { id: 'error', label: t(`报错 ${errorKeyCount}`, `Errors ${errorKeyCount}`) },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setKeyPoolFilter(f.id)}
                          className={cn(
                            'rounded-md px-2 py-0.5 font-mono text-[10.5px] font-medium transition-colors cursor-pointer',
                            keyPoolFilter === f.id
                              ? 'bg-zinc-100 text-zinc-950 dark:bg-zinc-800 dark:text-zinc-50'
                              : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                          )}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                    <SearchInput
                      size="sm"
                      value={keyPoolSearch}
                      onChange={setKeyPoolSearch}
                      placeholder={t('按尾号或报错筛选…', 'Filter by suffix or error…')}
                      className="w-44 flex-1 sm:flex-none"
                    />
                  </div>
                )}

                <div className="stream-scroller max-h-40 space-y-1 overflow-y-auto pr-1">
                  {filteredKeyPool.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-zinc-200 py-4 text-center text-[11px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                      {t('无匹配筛选条件的密钥', 'No keys match the filter')}
                    </div>
                  ) : (
                    filteredKeyPool.map((item, idx) => {
                      const isResting = item.state === 'resting';
                      const hasError = Boolean(item.last_error) || (item.fails ?? 0) > 0;
                      return (
                        <div
                          key={item.id || idx}
                          className={cn(
                            'flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11.5px]',
                            isResting
                              ? 'border-amber-200/80 bg-amber-50/50 dark:border-amber-900/60 dark:bg-amber-950/25'
                              : 'border-zinc-200/80 bg-white dark:border-zinc-800 dark:bg-zinc-950/70'
                          )}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={cn(
                                'h-2 w-2 shrink-0 rounded-full',
                                isResting ? 'bg-amber-500' : hasError ? 'bg-rose-500' : 'bg-emerald-500'
                              )}
                            />
                            <span className="font-mono font-medium text-zinc-800 dark:text-zinc-200">
                              {item.hint || `Key #${idx + 1}`}
                            </span>
                            {isResting ? (
                              <span
                                className="truncate font-mono text-[10.5px] text-amber-700 dark:text-amber-300"
                                title={item.last_error || item.why || t('冷却中', 'Resting')}
                              >
                                {item.why || t('冷却中', 'Resting')}
                                {item.cooldown_secs ? ` · ${cooldownShort(item.cooldown_secs)}` : ''}
                              </span>
                            ) : hasError ? (
                              <span
                                className="truncate font-mono text-[10.5px] text-rose-600 dark:text-rose-400"
                                title={item.last_error || t(`失败 ${item.fails} 次`, `${item.fails} failures`)}
                              >
                                {item.last_error || t(`近期失败 ${item.fails} 次`, `${item.fails} recent failures`)}
                              </span>
                            ) : (
                              <span className="text-[10.5px] text-emerald-600 dark:text-emerald-400">
                                {t('可用', 'Ready')}
                              </span>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              disabled={copyingKeyId !== null}
                              onClick={() => void handleCopySingleKey(item.id)}
                              title={t('复制完整 API Key', 'Copy full API key')}
                              aria-label={t('复制完整 API Key', 'Copy full API key')}
                              className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 disabled:opacity-45 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                            >
                              {copyingKeyId === item.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : copiedKeyId === item.id ? (
                                <Check className="h-3 w-3 text-emerald-500" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={testing}
                              onClick={() => void handleTest(item.id)}
                              title={t('单测此 Key 连通性', 'Test this key')}
                              className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                            >
                              {testingKeyId === item.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Play className="h-3 w-3" />
                              )}
                            </button>
                            {isResting && (
                              <button
                                type="button"
                                disabled={keyOpBusy !== null}
                                onClick={() => void handleKeyPoolAction('reset_key', { key_id: item.id })}
                                title={t('重置该 Key 冷却', 'Reset key cooldown')}
                                className="rounded p-1 text-amber-500 hover:bg-amber-100/70 hover:text-amber-700 dark:hover:bg-amber-950/60 dark:hover:text-amber-300 cursor-pointer"
                              >
                                <RotateCcw className="h-3 w-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={keyOpBusy !== null}
                              onClick={() => void handleKeyPoolAction('remove', { key_id: item.id })}
                              title={t('移除此 Key', 'Remove key')}
                              className="rounded p-1 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50 dark:hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Section 3: 置顶常用模型与模型目录 */}
          <div className="space-y-2.5 rounded-xl border border-zinc-200/85 bg-zinc-50/40 p-3.5 dark:border-zinc-800/90 dark:bg-zinc-900/35">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Pin className="h-3.5 w-3.5 text-zinc-500" />
                <span className="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
                  {t('3 · 置顶常用模型与目录', '3 · Pinned Models & Catalog')}
                </span>
                <Badge tone="neutral" className="font-mono text-[10px]">
                  {t(
                    `置顶 ${draft.pinned_models.length} · 目录 ${draft.catalog_models.length}`,
                    `Pinned ${draft.pinned_models.length} · Catalog ${draft.catalog_models.length}`
                  )}
                </Badge>
              </div>

              <div className="flex items-center gap-1.5">
                {draft.model.trim() && !currentModelPinned && (
                  <button
                    type="button"
                    onClick={() => togglePinModel(draft.model.trim())}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <Star className="h-3 w-3 text-amber-500" />
                    <span>{t('置顶当前模型', 'Pin Current')}</span>
                  </button>
                )}
                {draft.catalog_models.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCatalogOpen((o) => !o)}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-600 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <Layers className="h-3 w-3" />
                    <span>
                      {catalogOpen
                        ? t('收起目录', 'Hide Catalog')
                        : t(`展开目录 (${draft.catalog_models.length})`, `Catalog (${draft.catalog_models.length})`)}
                    </span>
                    <ChevronRight className={cn('h-3.5 w-3.5 transition-transform duration-180', catalogOpen && 'rotate-90')} />
                  </button>
                )}
              </div>
            </div>

            {draft.pinned_models.length === 0 ? (
              <div className="text-[11px] text-zinc-400">
                {t(
                  '暂无置顶模型；置顶后可在供应商卡片与 AI 对话底栏一键秒切模型。',
                  'No pinned models yet. Pin models for 1-click switching on provider cards and the AI Chat bar.'
                )}
              </div>
            ) : (
              <div className="stream-scroller flex max-h-24 flex-wrap gap-1.5 overflow-y-auto pr-1">
                {draft.pinned_models.map((m) => {
                  const selected = draft.model.trim() === m;
                  const mCtx = resolveModelContextK(m, draft.model_context_windows);
                  return (
                    <span
                      key={m}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] transition-colors',
                        selected
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700/80 dark:bg-emerald-950/60 dark:text-emerald-200'
                          : 'border-zinc-200 bg-white text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300'
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => selectModelWithAutoCtx(m)}
                        title={
                          mCtx
                            ? t(
                                `设为当前默认模型（上下文 ${formatContextWindowLabel(mCtx)}）`,
                                `Set as default model (context ${formatContextWindowLabel(mCtx)})`
                              )
                            : t('设为当前默认模型', 'Set as default model')
                        }
                        className="max-w-[200px] truncate cursor-pointer hover:underline"
                      >
                        {m}
                      </button>
                      {mCtx && (
                        <span
                          className={cn(
                            'shrink-0 rounded px-1 py-0.5 text-[9.5px] leading-none tabular-nums',
                            mCtx >= 1000
                              ? 'bg-violet-500/12 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300'
                              : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400'
                          )}
                        >
                          {formatContextWindowLabel(mCtx)}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => togglePinModel(m)}
                        title={t('取消置顶', 'Unpin')}
                        className="ml-0.5 rounded p-0.5 text-zinc-400 hover:text-rose-500 cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            <Collapsible open={catalogOpen && draft.catalog_models.length > 0} className="!mt-0">
              <div className="pt-2.5">
                <div className="space-y-2 rounded-lg border border-zinc-200 bg-white p-2.5 dark:border-zinc-800 dark:bg-zinc-950">
                  {catalogPrefixes.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() => setCatalogPrefix('all')}
                        className={cn(
                          'rounded-md border px-2 py-0.5 font-mono text-[10.5px] transition-colors cursor-pointer',
                          catalogPrefix === 'all'
                            ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                            : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                        )}
                      >
                        {t(`全部 (${draft.catalog_models.length})`, `All (${draft.catalog_models.length})`)}
                      </button>
                      {catalogPrefixes.map((item) => (
                        <button
                          key={item.prefix}
                          type="button"
                          onClick={() => setCatalogPrefix(item.prefix)}
                          className={cn(
                            'rounded-md border px-2 py-0.5 font-mono text-[10.5px] transition-colors cursor-pointer',
                            catalogPrefix === item.prefix
                              ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                              : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                          )}
                        >
                          {item.prefix} ({item.count})
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <SearchInput
                      inputRef={catalogSearchRef}
                      value={catalogSearch}
                      onChange={setCatalogSearch}
                      placeholder={t(
                        `搜索 ${draft.catalog_models.length} 个模型（点击名称选用，点击星标置顶）…`,
                        `Search ${draft.catalog_models.length} models (click name to select, star to pin)…`
                      )}
                      className="flex-1"
                    />
                    <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-zinc-500 dark:text-zinc-400">
                      {filteredCatalog.length}/{draft.catalog_models.length}
                    </span>
                  </div>
                  <div className="stream-scroller max-h-56 space-y-0.5 overflow-y-auto pr-1">
                    {filteredCatalog.length === 0 ? (
                      <div className="py-4 text-center text-[11px] text-zinc-400">
                        {t('无匹配的模型名', 'No matching models')}
                      </div>
                    ) : (
                      <>
                        {visibleCatalog.map((m) => {
                          const isCur = draft.model.trim() === m;
                          const isPinned = draft.pinned_models.includes(m);
                          const mCtx = resolveModelContextK(m, draft.model_context_windows);
                          return (
                            <div
                              key={m}
                              className={cn(
                                'flex items-center justify-between gap-2 rounded-md px-2 py-1 text-[11.5px] transition-colors',
                                isCur
                                  ? 'bg-emerald-50/80 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200'
                                  : 'text-zinc-700 hover:bg-zinc-100/80 dark:text-zinc-300 dark:hover:bg-zinc-900'
                              )}
                            >
                              <button
                                type="button"
                                onClick={() => selectModelWithAutoCtx(m)}
                                className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-mono cursor-pointer"
                                title={mCtx ? `${m} (${formatContextWindowLabel(mCtx)})` : m}
                              >
                                <span className="min-w-0 flex-1 truncate">{m}</span>
                                {mCtx && (
                                  <span
                                    className={cn(
                                      'shrink-0 rounded px-1 py-0.5 text-[9.5px] leading-none tabular-nums',
                                      mCtx >= 1000
                                        ? 'bg-violet-500/12 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300'
                                        : 'bg-zinc-200/75 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400'
                                    )}
                                  >
                                    {formatContextWindowLabel(mCtx)}
                                  </span>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => togglePinModel(m)}
                                title={isPinned ? t('取消置顶', 'Unpin') : t('置顶到常用模型', 'Pin model')}
                                className="shrink-0 rounded p-0.5 text-zinc-400 hover:text-amber-500 cursor-pointer"
                              >
                                <Star className={cn('h-3.5 w-3.5', isPinned && 'fill-amber-400 text-amber-500')} />
                              </button>
                            </div>
                          );
                        })}
                        {remainingCatalogCount > 0 && (
                          <button
                            type="button"
                            onClick={() => setCatalogLimit((n) => n + 120)}
                            className="mt-1 flex w-full items-center justify-center rounded-md border border-zinc-200/80 bg-zinc-50/80 py-1.5 font-mono text-[11px] font-medium text-zinc-600 transition-colors hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                          >
                            {remainingCatalogCount > 120
                              ? t(`显示更多 (+120 · 剩余 ${remainingCatalogCount})`, `Show More (+120 · ${remainingCatalogCount} left)`)
                              : t(`显示更多 (+${remainingCatalogCount})`, `Show More (+${remainingCatalogCount})`)}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            </Collapsible>
          </div>

          {/* Section 4: 高级与 ARTEX 参数（可折叠，带实时摘要） */}
          <div className="overflow-hidden rounded-xl border border-zinc-200/85 bg-zinc-50/40 dark:border-zinc-800/90 dark:bg-zinc-900/35">
            <button
              type="button"
              onClick={() => setAdvancedOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-zinc-100/70 dark:hover:bg-zinc-900/70 cursor-pointer"
            >
              <div className="flex min-w-0 items-center gap-2">
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                <span className="shrink-0 text-[12px] font-semibold text-zinc-800 dark:text-zinc-200">
                  {t('4 · 高级与 ARTEX 推理参数', '4 · Advanced & ARTEX Parameters')}
                </span>
                <span className="truncate font-mono text-[10.5px] text-zinc-500 dark:text-zinc-400">
                  {formatContextWindowLabel(draft.context_window_k)} ·{' '}
                  {draft.max_tokens > 0 ? `Max ${draft.max_tokens}` : t('Max 端点默认', 'Max Default')} · T=
                  {draft.temperature} · P{draft.priority}
                  {draft.proxy_url.trim() ? t(' · 代理', ' · Proxy') : ''}
                  {draft.rate_per_second > 0 || draft.rate_per_minute > 0
                    ? ` · ${draft.rate_per_second}/s ${draft.rate_per_minute}/m`
                    : ''}
                  {retryOverrideCount > 0
                    ? t(` · 重试覆盖(${retryOverrideCount})`, ` · Retry Overrides(${retryOverrideCount})`)
                    : ''}
                </span>
              </div>
              <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-medium text-zinc-500">
                <span>{advancedOpen ? t('收起', 'Hide') : t('展开', 'Expand')}</span>
                <ChevronRight className={cn('h-3.5 w-3.5 transition-transform duration-180', advancedOpen && 'rotate-90')} />
              </span>
            </button>

            <Collapsible open={advancedOpen}>
              <div className="space-y-3.5 border-t border-zinc-200/80 p-3.5 dark:border-zinc-800/90">
                {/* 代理 + 会话头 */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="block text-[11.5px] font-medium text-zinc-700 dark:text-zinc-300">
                      {t('代理地址 (可选)', 'Proxy URL (optional)')}
                    </label>
                    <input
                      value={draft.proxy_url}
                      onChange={(e) => patchDraft({ proxy_url: e.target.value })}
                      placeholder="http://127.0.0.1:7897 / socks5://..."
                      className="h-8 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-2.5 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400/20 dark:border-zinc-700 dark:text-zinc-100"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11.5px] font-medium text-zinc-700 dark:text-zinc-300">
                      {t('自定义会话头 (session_header_key)', 'Custom Session Header (session_header_key)')}
                    </label>
                    <input
                      value={draft.session_header_key}
                      onChange={(e) => patchDraft({ session_header_key: e.target.value })}
                      placeholder={t('如 x-session-id（留空不发送）', 'e.g. x-session-id (blank to omit)')}
                      className="h-8 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-2.5 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400/20 dark:border-zinc-700 dark:text-zinc-100"
                    />
                  </div>
                </div>

                {/* 限速 + 窗口 */}
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      {t('RPS 限速 (0=不限)', 'RPS Limit (0=off)')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={0.5}
                      value={draft.rate_per_second}
                      onChange={(e) => patchDraft({ rate_per_second: Math.max(0, parseNum(e.target.value, 0)) })}
                      className="h-8 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-2.5 font-mono text-xs text-zinc-900 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400/20 dark:border-zinc-700 dark:text-zinc-100"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      {t('RPM 限速 (0=不限)', 'RPM Limit (0=off)')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={draft.rate_per_minute}
                      onChange={(e) => patchDraft({ rate_per_minute: Math.max(0, parseNum(e.target.value, 0)) })}
                      className="h-8 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-2.5 font-mono text-xs text-zinc-900 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400/20 dark:border-zinc-700 dark:text-zinc-100"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      {t('上下文窗口', 'Context')} ({formatContextWindowLabel(draft.context_window_k)} ·{' '}
                      {ctxManuallyEdited
                        ? t('手动指定', 'Manual')
                        : ctxAutoInfo && draft.context_window_k === ctxAutoInfo.k
                          ? ctxAutoInfo.source === 'metadata'
                            ? t('元数据识别', 'Metadata')
                            : t('按名推断', 'Inferred')
                          : draft.context_window_k !== 128
                            ? t('已配置', 'Custom')
                            : t('默认', 'Default')}
                      )
                    </label>
                    <input
                      type="number"
                      min={16}
                      max={1000}
                      step={16}
                      value={ctxInputText}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setCtxInputText(raw);
                        setCtxManuallyEdited(true);
                        setDirty(true);
                        const trimmed = raw.trim();
                        if (trimmed !== '') {
                          const n = Number(trimmed);
                          if (Number.isFinite(n) && n >= 16 && n <= 1000) {
                            patchDraft({ context_window_k: Math.trunc(n) });
                          }
                        }
                      }}
                      onBlur={() => {
                        const trimmed = ctxInputText.trim();
                        if (trimmed === '') {
                          const fallback = resolveModelContextK(draft.model, draft.model_context_windows) ?? 128;
                          setCtxManuallyEdited(false);
                          setCtxInputText(String(fallback));
                          patchDraft({ context_window_k: fallback });
                          return;
                        }
                        const n = Math.max(16, Math.min(1000, Math.trunc(parseNum(trimmed, draft.context_window_k || 128))));
                        setCtxInputText(String(n));
                        patchDraft({ context_window_k: n });
                      }}
                      className="h-8 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-2.5 font-mono text-xs text-zinc-900 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400/20 dark:border-zinc-700 dark:text-zinc-100"
                    />
                  </div>
                </div>

                {/* Max Tokens + Temperature + Priority */}
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      {t('Max Tokens (0=不限)', 'Max Tokens (0=auto)')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={128000}
                      step={256}
                      value={draft.max_tokens}
                      onChange={(e) => patchDraft({ max_tokens: Math.max(0, parseNum(e.target.value, 0)) })}
                      className="h-8 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-2.5 font-mono text-xs text-zinc-900 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400/20 dark:border-zinc-700 dark:text-zinc-100"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">Temperature (0~2)</label>
                    <input
                      type="number"
                      min={0}
                      max={2}
                      step={0.1}
                      value={draft.temperature}
                      onChange={(e) => patchDraft({ temperature: parseNum(e.target.value, 0.2) })}
                      className="h-8 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-2.5 font-mono text-xs text-zinc-900 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400/20 dark:border-zinc-700 dark:text-zinc-100"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                      {t('轮询优先级 (大优先)', 'Pool Priority (high first)')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={1000}
                      value={draft.priority}
                      onChange={(e) => patchDraft({ priority: parseNum(e.target.value, 10) })}
                      className="h-8 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-2.5 font-mono text-xs text-zinc-900 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400/20 dark:border-zinc-700 dark:text-zinc-100"
                    />
                  </div>
                </div>

                {/* Max Tokens Field (disabled when format !== 'openai', matching ARTEX) */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11.5px] font-medium text-zinc-700 dark:text-zinc-300">
                      {t('输出上限字段名 (max_tokens_field)', 'Max Tokens Field (max_tokens_field)')}
                    </label>
                    {draft.format !== 'openai' && (
                      <Badge tone="neutral" className="text-[10px]">
                        {t('当前格式固定', 'Fixed by Format')}
                      </Badge>
                    )}
                  </div>
                  <SelectMenu
                    size="sm"
                    disabled={draft.format !== 'openai'}
                    value={draft.format === 'openai' ? draft.max_tokens_field : 'max_tokens'}
                    onChange={(v) => patchDraft({ max_tokens_field: v as MaxTokensField })}
                    className="w-full"
                    options={[
                      { value: 'max_tokens', label: t('max_tokens（默认）', 'max_tokens (Default)') },
                      {
                        value: 'max_completion_tokens',
                        label: t('max_completion_tokens（o 系列 / GPT-5）', 'max_completion_tokens (o-series / GPT-5)'),
                      },
                    ]}
                  />
                  <p className="text-[10.5px] leading-4 text-zinc-500 dark:text-zinc-400">
                    {isEn ? MAX_TOKENS_FIELD_HINTS[draft.format].en : MAX_TOKENS_FIELD_HINTS[draft.format].zh}
                  </p>
                </div>

                {/* Thinking Mode + Reasoning Effort */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="block text-[11.5px] font-medium text-zinc-700 dark:text-zinc-300">
                      {t('Thinking 思考开关', 'Thinking Mode')}
                    </label>
                    <SelectMenu
                      size="sm"
                      value={draft.thinking_mode}
                      onChange={(v) => patchDraft({ thinking_mode: v as ThinkingMode })}
                      className="w-full"
                      options={[
                        { value: 'none', label: t('不发送（默认）', 'Omit (Default)') },
                        { value: 'disabled', label: t('关闭 (disabled)', 'Disabled') },
                        { value: 'enabled', label: t('开启 (enabled)', 'Enabled') },
                      ]}
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-[11.5px] font-medium text-zinc-700 dark:text-zinc-300">
                        {t('Reasoning Effort 推理强度', 'Reasoning Effort')}
                      </label>
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                          {isEn && activeReasoningSpec.vendorLabel === '通用'
                            ? 'Generic'
                            : activeReasoningSpec.vendorLabel}
                          {activeReasoningSpec.controlType === 'none'
                            ? t(' · 非推理', ' · Non-reasoning')
                            : activeReasoningSpec.controlType === 'toggle'
                              ? t(' · 开关型', ' · Toggle')
                              : t(' · 分档型', ' · Effort Levels')}
                        </span>
                        {draft.id && (
                          <button
                            type="button"
                            disabled={probingReasoning}
                            onClick={() => void handleProbeReasoningInSheet()}
                            title={t(
                              '发送极短探针实测当前渠道对该模型的思考档位支持情况',
                              'Send a lightweight probe to test supported reasoning effort levels on this channel'
                            )}
                            className="inline-flex h-5 items-center gap-1 rounded border border-zinc-200 bg-white px-1.5 text-[10px] font-medium text-zinc-600 transition-colors hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-900 disabled:opacity-45 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 cursor-pointer"
                          >
                            {probingReasoning ? (
                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                            ) : (
                              <RefreshCw className="h-2.5 w-2.5" />
                            )}
                            <span>{t('实测能力', 'Probe')}</span>
                          </button>
                        )}
                      </div>
                    </div>
                    <SelectMenu
                      size="sm"
                      value={draft.reasoning_effort}
                      onChange={(v) => patchDraft({ reasoning_effort: v as ReasoningEffort })}
                      className="w-full"
                      options={(() => {
                        const nativeSet = new Set<string>(activeReasoningSpec.levels);
                        const rejectedSet = new Set<string>(activeReasoningCap?.rejected_levels || []);
                        const allEfforts: Array<{ value: Exclude<ReasoningEffort, 'none'>; desc: string }> = [
                          { value: 'minimal', desc: isEn ? REASONING_EFFORT_HINTS_EN.minimal : REASONING_LEVEL_META.minimal.hint },
                          { value: 'low', desc: isEn ? REASONING_EFFORT_HINTS_EN.low : REASONING_LEVEL_META.low.hint },
                          { value: 'medium', desc: isEn ? REASONING_EFFORT_HINTS_EN.medium : REASONING_LEVEL_META.medium.hint },
                          { value: 'high', desc: isEn ? REASONING_EFFORT_HINTS_EN.high : REASONING_LEVEL_META.high.hint },
                          { value: 'xhigh', desc: isEn ? REASONING_EFFORT_HINTS_EN.xhigh : REASONING_LEVEL_META.xhigh.hint },
                          { value: 'max', desc: isEn ? REASONING_EFFORT_HINTS_EN.max : REASONING_LEVEL_META.max.hint },
                        ];
                        return [
                          { value: 'none', label: t('不发送 (none)', 'Omit (none)') },
                          ...allEfforts.map(({ value, desc }) => {
                            const tag = rejectedSet.has(value)
                              ? t(' · 渠道拒收', ' · Rejected')
                              : nativeSet.has(value)
                                ? t(' · 原生', ' · Native')
                                : '';
                            return { value, label: `${value} · ${desc}${tag}` };
                          }),
                        ];
                      })()}
                    />
                    {activeReasoningCap?.summary && (
                      <p
                        className={cn(
                          'text-[10.5px] leading-4',
                          activeReasoningCap.status === 'verified'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : activeReasoningCap.status === 'unsupported'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-amber-600 dark:text-amber-400'
                        )}
                      >
                        {activeReasoningCap.summary}
                      </p>
                    )}
                  </div>
                </div>

                {/* 行为开关组 */}
                <div className="space-y-2 rounded-lg border border-zinc-200/80 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-950/70">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                        {t('启用 SSE 流式输出', 'Enable SSE Streaming')}
                      </div>
                      <div className="text-[10.5px] text-zinc-500">
                        {t(
                          '关闭则走非流式一次返回，可绕开不稳定中转 SSE 空帧。',
                          'Disable for single-shot responses to avoid flaky relay SSE empty chunks.'
                        )}
                      </div>
                    </div>
                    <ToggleSwitch
                      size="sm"
                      ariaLabel={t('启用 SSE 流式输出', 'Enable SSE Streaming')}
                      checked={draft.streaming}
                      onChange={(v) => patchDraft({ streaming: v })}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3 border-t border-zinc-100 pt-2 dark:border-zinc-800/80">
                    <div>
                      <div className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                        {t('不参与故障转移轮询', 'Exclude from Failover Pool')}
                      </div>
                      <div className="text-[10.5px] text-zinc-500">
                        {t(
                          '开启后仅允许被显式指定调用，防止昂贵模型被意外分流。',
                          'Only used when explicitly selected, preventing costly models from accidental failover traffic.'
                        )}
                      </div>
                    </div>
                    <ToggleSwitch
                      size="sm"
                      ariaLabel={t('不参与故障转移轮询', 'Exclude from Failover Pool')}
                      checked={draft.excluded}
                      onChange={(v) => patchDraft({ excluded: v })}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 pt-2 dark:border-zinc-800/80">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                        {t('绑定指定时失败兜底', 'Bound Failover Fallback')}
                      </div>
                      <div className="text-[10.5px] text-zinc-500">
                        {t(
                          '显式绑定本节点调用失败时，决定是否回落至轮询池其他节点。',
                          'Decide whether to fall back to other pool providers when this explicitly bound provider fails.'
                        )}
                      </div>
                    </div>
                    <div
                      role="radiogroup"
                      aria-label={t('绑定指定时失败兜底', 'Bound Failover Fallback')}
                      className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-900"
                    >
                      {(
                        [
                          { key: 'inherit', val: null, label: t('跟随全局', 'Inherit') },
                          { key: 'on', val: true, label: t('强制开启', 'Force On') },
                          { key: 'off', val: false, label: t('强制关闭', 'Force Off') },
                        ] as const
                      ).map((opt) => {
                        const active = draft.bind_fallback === opt.val;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => patchDraft({ bind_fallback: opt.val })}
                            className={cn(
                              'rounded-md px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                              active
                                ? 'bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50'
                                : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                            )}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Per-profile 3-layer Retry Override */}
                <ProfileRetryOverrideFields
                  value={draft.retry_policy}
                  onChange={(next) => patchDraft({ retry_policy: next })}
                />
              </div>
            </Collapsible>
          </div>

          {/* 实测反馈区 */}
          {testResult && (
            <div
              className={cn(
                'rounded-xl border p-3 text-xs',
                testResult.ok
                  ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-900/60 dark:bg-emerald-950/30'
                  : 'border-rose-200 bg-rose-50/70 dark:border-rose-900/60 dark:bg-rose-950/30'
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold">
                  {testResult.ok ? (
                    <>
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <span className="text-emerald-900 dark:text-emerald-200">
                        {t('连通实测通过', 'Connectivity Test Passed')}
                      </span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                      <span className="text-rose-900 dark:text-rose-200">
                        {t('连通实测失败', 'Connectivity Test Failed')}
                      </span>
                    </>
                  )}
                </div>
                <div className="flex items-center gap-1.5 font-mono text-[10.5px]">
                  {testResult.model && <Badge tone="neutral">{testResult.model}</Badge>}
                  {typeof testResult.latency_ms === 'number' && (
                    <Badge tone={testResult.ok ? 'emerald' : 'rose'}>{testResult.latency_ms} ms</Badge>
                  )}
                </div>
              </div>
              {(testResult.reply || testResult.content || testResult.text || testResult.error || testResult.detail) && (
                <pre className="mt-2 max-h-28 overflow-auto rounded-lg border border-zinc-200/70 bg-white/90 p-2 font-mono text-[11px] whitespace-pre-wrap text-zinc-800 dark:border-zinc-800 dark:bg-zinc-950/80 dark:text-zinc-200">
                  {testResult.ok
                    ? testResult.reply || testResult.content || testResult.text
                    : testResult.error || testResult.detail}
                </pre>
              )}
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-zinc-200 bg-zinc-50/80 px-5 py-3 dark:border-zinc-800 dark:bg-zinc-900/60">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={testing || saving}
            onClick={() => void handleTest()}
          >
            {testing && !testingKeyId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            <span>{isNew ? t('保存并实测连通', 'Save & Test') : t('一键实测连通', 'Test Connection')}</span>
          </Button>

          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => void handleRequestClose()}>
              {t('取消', 'Cancel')}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={saving}
              onClick={() => void saveInternal(true)}
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              <span>{isNew ? t('创建供应商', 'Create Provider') : t('保存配置', 'Save Config')}</span>
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
