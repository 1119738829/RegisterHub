import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Globe,
  Info,
  KeyRound,
  Layers,
  Link2,
  Loader2,
  Lock,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldCheck,
  Shuffle,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { copyText } from '../lib/clipboard';
import { useI18n } from '../lib/i18n';
import type {
  VaultCaptchaPreset,
  VaultCaptchaProvider,
  VaultExternalService,
  VaultLinkItem,
  VaultReusableItem,
  VaultServiceKeyItem,
  VaultServicePreset,
  VaultSummary,
  VaultTab,
} from '../types';
import {
  Badge,
  type BadgeTone,
  Button,
  Card,
  Checkbox,
  CopyButton,
  EmptyState,
  HubTabBar,
  InstantTooltip,
  Modal,
  SearchInput,
  SelectMenu,
  ToggleSwitch,
  cn,
  useConfirm,
  useToast,
} from '../components/UiPrimitives';

interface OverviewResponse {
  summary: VaultSummary;
  captcha_presets: VaultCaptchaPreset[];
  service_presets: VaultServicePreset[];
}

interface CaptchaListResponse {
  items: VaultCaptchaProvider[];
  presets: VaultCaptchaPreset[];
  summary: VaultSummary;
}

interface ServiceListResponse {
  items: VaultExternalService[];
  presets: VaultServicePreset[];
  summary: VaultSummary;
}

interface LinkListResponse {
  items: VaultLinkItem[];
  summary: VaultSummary;
}

interface ItemListResponse {
  items: VaultReusableItem[];
  summary: VaultSummary;
}

interface TotpState {
  code: string;
  period: number;
  remaining: number;
  fetchedAt: number;
}

interface ServiceTestBadge {
  ok: boolean;
  status_code: number;
  latency_ms: number;
  error: string;
}

function formatTs(ts: number, isEn: boolean): string {
  if (!ts) return isEn ? 'Never' : '未记录';
  try {
    const d = new Date(ts * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return '-';
  }
}

function formatTotpDisplay(code: string): string {
  const clean = (code || '').trim();
  if (clean.length === 6) return `${clean.slice(0, 3)} ${clean.slice(3)}`;
  return clean || '--- ---';
}

const INPUT_CLS =
  'w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-zinc-400 transition-colors focus:border-[var(--border-strong)] focus:outline-none focus:ring-2 focus:ring-zinc-400/20 dark:placeholder:text-zinc-500';

const LABEL_CLS = 'mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]';

const CAPTCHA_DEFAULT_LABELS: Record<string, string> = {
  yescaptcha: 'YesCaptcha',
  '2captcha': '2Captcha',
  capsolver: 'CapSolver',
  custom: '',
};

const CAPTCHA_DEFAULT_BASES: Record<string, string> = {
  yescaptcha: 'https://api.yescaptcha.com',
  '2captcha': 'https://api.2captcha.com',
  capsolver: 'https://api.capsolver.com',
  custom: '',
};

function toggleIdInSet(prev: Set<string>, id: string, checked: boolean): Set<string> {
  const next = new Set(prev);
  if (checked) next.add(id);
  else next.delete(id);
  return next;
}

export function ResourceVaultPage({
  refreshTick,
  activeTab,
  onTabChange,
}: {
  refreshTick: number;
  activeTab: VaultTab;
  onTabChange: (tab: VaultTab) => void;
}) {
  const { t, isEn } = useI18n();
  const { push } = useToast();
  const confirm = useConfirm();

  const safeTab: VaultTab =
    activeTab === 'services' || activeTab === 'links' || activeTab === 'items' ? activeTab : 'captcha';

  // Core overview & data states
  const [summary, setSummary] = useState<VaultSummary | null>(null);
  const [captchaPresets, setCaptchaPresets] = useState<VaultCaptchaPreset[]>([]);
  const [servicePresets, setServicePresets] = useState<VaultServicePreset[]>([]);
  const [captchaItems, setCaptchaItems] = useState<VaultCaptchaProvider[]>([]);
  const [serviceItems, setServiceItems] = useState<VaultExternalService[]>([]);
  const [linkItems, setLinkItems] = useState<VaultLinkItem[]>([]);
  const [reusableItems, setReusableItems] = useState<VaultReusableItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [captchaQuery, setCaptchaQuery] = useState('');
  const [serviceCat, setServiceCat] = useState('all');
  const [serviceQuery, setServiceQuery] = useState('');
  const [linkCat, setLinkCat] = useState('all');
  const [linkQuery, setLinkQuery] = useState('');
  const [itemKind, setItemKind] = useState('all');
  const [itemQuery, setItemQuery] = useState('');

  // Multi-select & batch busy states
  const [selectedCaptcha, setSelectedCaptcha] = useState<Set<string>>(() => new Set());
  const [selectedServices, setSelectedServices] = useState<Set<string>>(() => new Set());
  const [selectedLinks, setSelectedLinks] = useState<Set<string>>(() => new Set());
  const [selectedItems, setSelectedItems] = useState<Set<string>>(() => new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const [capBatchChecking, setCapBatchChecking] = useState(false);

  // Transient UI states (cleared on tab switch)
  const [revealedMap, setRevealedMap] = useState<Record<string, string>>({});
  const revealTimersRef = useRef<Map<string, number>>(new Map());
  const [checkingIds, setCheckingIds] = useState<Record<string, boolean>>({});
  const [serviceTestMap, setServiceTestMap] = useState<Record<string, ServiceTestBadge>>({});
  const [pickedPreview, setPickedPreview] = useState<{
    value: string;
    category: string;
    label: string;
    pool_total: number;
  } | null>(null);

  // Live TOTP state for enabled totp items
  const [totpMap, setTotpMap] = useState<Record<string, TotpState>>({});
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const totpFetchingRef = useRef<Set<string>>(new Set());
  const totpBackoffRef = useRef<Map<string, number>>(new Map());
  const mountedRef = useRef(true);
  const tabEpochRef = useRef(0);
  const revealEpochRef = useRef(0);
  const keyPoolSeqRef = useRef(0);
  const activeKeyPoolIdRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const overviewLoadedRef = useRef(false);

  // Modals
  const [capModalOpen, setCapModalOpen] = useState(false);
  const [capForm, setCapForm] = useState({
    id: '',
    provider: 'yescaptcha',
    name: '',
    api_base: 'https://api.yescaptcha.com',
    api_key: '',
    enabled: true,
    is_default: false,
    note: '',
  });
  const [capSaving, setCapSaving] = useState(false);

  const [capBatchModalOpen, setCapBatchModalOpen] = useState(false);
  const [capBatchForm, setCapBatchForm] = useState({
    provider: 'yescaptcha',
    api_base: 'https://api.yescaptcha.com',
    name_prefix: 'YesCaptcha',
    text: '',
    enabled: true,
  });
  const [capBatchSaving, setCapBatchSaving] = useState(false);
  const [secretResetSeq, setSecretResetSeq] = useState(0);

  const [keyPoolService, setKeyPoolService] = useState<VaultExternalService | null>(null);
  const [keyPoolItems, setKeyPoolItems] = useState<VaultServiceKeyItem[]>([]);
  const [keyPoolLoading, setKeyPoolLoading] = useState(false);
  const [keyPoolSelected, setKeyPoolSelected] = useState<Set<string>>(() => new Set());
  const [keyPoolImportText, setKeyPoolImportText] = useState('');
  const [keyPoolImporting, setKeyPoolImporting] = useState(false);
  const [keyPoolTesting, setKeyPoolTesting] = useState(false);
  const [keyPoolBusy, setKeyPoolBusy] = useState(false);

  const [svcModalOpen, setSvcModalOpen] = useState(false);
  const [svcForm, setSvcForm] = useState({
    id: '',
    name: '',
    slug: '',
    category: 'crawler',
    base_url: '',
    auth_type: 'bearer',
    auth_param: 'Authorization',
    secret: '',
    extra_headers: {} as Record<string, string>,
    tags: '',
    site_scope: '*',
    enabled: true,
    note: '',
  });
  const [svcSaving, setSvcSaving] = useState(false);

  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkForm, setLinkForm] = useState({
    id: '',
    category: 'github',
    value: '',
    label: '',
    tags: '',
    site_scope: '*',
    status: 'active',
    note: '',
  });
  const [linkSaving, setLinkSaving] = useState(false);

  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchForm, setBatchForm] = useState({
    category: 'auto',
    text: '',
    tags: '',
    site_scope: '*',
  });
  const [batchSaving, setBatchSaving] = useState(false);

  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [itemForm, setItemForm] = useState({
    id: '',
    kind: 'text',
    title: '',
    slug: '',
    account_or_key: '',
    content: '',
    secret: '',
    allow_agent_read: false,
    tags: '',
    site_scope: '*',
    enabled: true,
    note: '',
  });
  const [itemSaving, setItemSaving] = useState(false);

  const [itemBatchModalOpen, setItemBatchModalOpen] = useState(false);
  const [itemBatchForm, setItemBatchForm] = useState({
    kind: 'account',
    text: '',
    allow_agent_read: false,
    tags: '',
    site_scope: '*',
  });
  const [itemBatchSaving, setItemBatchSaving] = useState(false);

  const clearRevealedKey = useCallback((mapKey: string) => {
    revealEpochRef.current += 1;
    const oldT = revealTimersRef.current.get(mapKey);
    if (oldT !== undefined) window.clearTimeout(oldT);
    revealTimersRef.current.delete(mapKey);
    setRevealedMap((prev) => {
      if (!(mapKey in prev)) return prev;
      const next = { ...prev };
      delete next[mapKey];
      return next;
    });
  }, []);

  const clearAllRevealed = useCallback(() => {
    revealEpochRef.current += 1;
    revealTimersRef.current.forEach((tid) => window.clearTimeout(tid));
    revealTimersRef.current.clear();
    setRevealedMap({});
  }, []);

  const closeCapModal = useCallback(
    (force = false) => {
      if (capSaving && !force) return;
      setCapForm((p) => ({ ...p, api_key: '' }));
      setCapModalOpen(false);
    },
    [capSaving]
  );

  const closeSvcModal = useCallback(
    (force = false) => {
      if (svcSaving && !force) return;
      setSvcForm((p) => ({ ...p, secret: '' }));
      setSecretResetSeq((n) => n + 1);
      setSvcModalOpen(false);
    },
    [svcSaving]
  );

  const closeItemModal = useCallback(
    (force = false) => {
      if (itemSaving && !force) return;
      setItemForm((p) => ({ ...p, secret: '' }));
      setItemModalOpen(false);
    },
    [itemSaving]
  );

  const closeLinkModal = useCallback(() => {
    if (linkSaving) return;
    setLinkModalOpen(false);
  }, [linkSaving]);

  const closeBatchModal = useCallback(
    (force = false) => {
      if (batchSaving && !force) return;
      setBatchForm((p) => ({ ...p, text: '' }));
      setSecretResetSeq((n) => n + 1);
      setBatchModalOpen(false);
    },
    [batchSaving]
  );

  const closeCapBatchModal = useCallback(
    (force = false) => {
      if (capBatchSaving && !force) return;
      setCapBatchForm((p) => ({ ...p, text: '' }));
      setSecretResetSeq((n) => n + 1);
      setCapBatchModalOpen(false);
    },
    [capBatchSaving]
  );

  const closeItemBatchModal = useCallback(
    (force = false) => {
      if (itemBatchSaving && !force) return;
      setItemBatchForm((p) => ({ ...p, text: '' }));
      setSecretResetSeq((n) => n + 1);
      setItemBatchModalOpen(false);
    },
    [itemBatchSaving]
  );

  const closeKeyPoolModal = useCallback(
    (force = false) => {
      if ((keyPoolImporting || keyPoolTesting || keyPoolBusy) && !force) return;
      keyPoolSeqRef.current += 1;
      activeKeyPoolIdRef.current = null;
      clearAllRevealed();
      setKeyPoolImportText('');
      setSecretResetSeq((n) => n + 1);
      setKeyPoolSelected(new Set());
      setKeyPoolItems([]);
      setKeyPoolLoading(false);
      setKeyPoolService(null);
    },
    [keyPoolImporting, keyPoolTesting, keyPoolBusy, clearAllRevealed]
  );

  useEffect(() => {
    tabEpochRef.current += 1;
    keyPoolSeqRef.current += 1;
    activeKeyPoolIdRef.current = null;
    clearAllRevealed();
    setPickedPreview(null);
    setSelectedCaptcha(new Set());
    setSelectedServices(new Set());
    setSelectedLinks(new Set());
    setSelectedItems(new Set());
    setCapForm((p) => ({ ...p, api_key: '' }));
    setCapBatchForm((p) => ({ ...p, text: '' }));
    setSvcForm((p) => ({ ...p, secret: '' }));
    setBatchForm((p) => ({ ...p, text: '' }));
    setItemForm((p) => ({ ...p, secret: '' }));
    setItemBatchForm((p) => ({ ...p, text: '' }));
    setKeyPoolImportText('');
    setKeyPoolSelected(new Set());
    setKeyPoolItems([]);
    setKeyPoolLoading(false);
    setKeyPoolService(null);
    setCapModalOpen(false);
    setCapBatchModalOpen(false);
    setSvcModalOpen(false);
    setLinkModalOpen(false);
    setBatchModalOpen(false);
    setItemModalOpen(false);
    setItemBatchModalOpen(false);
  }, [safeTab, clearAllRevealed]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      tabEpochRef.current += 1;
      revealTimersRef.current.forEach((tid) => window.clearTimeout(tid));
      revealTimersRef.current.clear();
    };
  }, []);

  const loadOverview = useCallback(async () => {
    try {
      const ov = await apiFetch<OverviewResponse>('/api/vault/overview');
      if (!mountedRef.current) return;
      overviewLoadedRef.current = true;
      setSummary(ov.summary);
      if (ov.captcha_presets?.length) setCaptchaPresets(ov.captcha_presets);
      if (ov.service_presets?.length) setServicePresets(ov.service_presets);
    } catch {
      // fallback handled by per-tab fetches
    }
  }, []);

  const loadCaptcha = useCallback(async () => {
    const res = await apiFetch<CaptchaListResponse>('/api/vault/captcha');
    if (!mountedRef.current) return;
    setCaptchaItems(res.items || []);
    if (res.presets?.length) setCaptchaPresets(res.presets);
    if (res.summary) setSummary(res.summary);
  }, []);

  const loadServices = useCallback(async () => {
    const res = await apiFetch<ServiceListResponse>('/api/vault/services');
    if (!mountedRef.current) return;
    setServiceItems(res.items || []);
    if (res.presets?.length) setServicePresets(res.presets);
    if (res.summary) setSummary(res.summary);
  }, []);

  const loadLinks = useCallback(async () => {
    const res = await apiFetch<LinkListResponse>('/api/vault/links?limit=1000');
    if (!mountedRef.current) return;
    setLinkItems(res.items || []);
    if (res.summary) setSummary(res.summary);
  }, []);

  const loadItems = useCallback(async () => {
    const res = await apiFetch<ItemListResponse>('/api/vault/items');
    if (!mountedRef.current) return;
    setReusableItems(res.items || []);
    if (res.summary) setSummary(res.summary);
  }, []);

  const loadActiveSection = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    try {
      const tasks: Array<Promise<unknown>> = [];
      if (!overviewLoadedRef.current) tasks.push(loadOverview());
      if (safeTab === 'captcha') tasks.push(loadCaptcha());
      else if (safeTab === 'services') tasks.push(loadServices());
      else if (safeTab === 'links') tasks.push(loadLinks());
      else tasks.push(loadItems());
      await Promise.all(tasks);
    } catch (err) {
      if (mountedRef.current && seq === loadSeqRef.current) {
        push(err instanceof Error ? err.message : t('加载素材库失败', 'Failed to load resource vault'), 'error');
      }
    } finally {
      if (mountedRef.current && seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [safeTab, loadOverview, loadCaptcha, loadServices, loadLinks, loadItems, push, t]);

  useEffect(() => {
    void loadActiveSection();
  }, [loadActiveSection, refreshTick]);

  // Live TOTP fetching and countdown
  const enabledTotpIds = useMemo(
    () => reusableItems.filter((it) => it.kind === 'totp' && it.enabled).map((it) => it.id),
    [reusableItems]
  );

  const fetchTotpCode = useCallback(
    async (id: string, force = false) => {
      if (totpFetchingRef.current.has(id)) return;
      const retryAfter = totpBackoffRef.current.get(id) || 0;
      if (!force && Date.now() < retryAfter) return;
      totpFetchingRef.current.add(id);
      try {
        const res = await apiFetch<{ ok: boolean; code?: string; period?: number; remaining?: number; detail?: string }>(
          `/api/vault/items/${encodeURIComponent(id)}/totp`,
          { method: 'POST', body: '{}' }
        );
        if (!mountedRef.current) return;
        if (res.ok && res.code) {
          totpBackoffRef.current.delete(id);
          const now = Math.floor(Date.now() / 1000);
          setNowSec(now);
          setTotpMap((prev) => ({
            ...prev,
            [id]: {
              code: res.code as string,
              period: res.period || 30,
              remaining: res.remaining || 30,
              fetchedAt: now,
            },
          }));
        } else {
          totpBackoffRef.current.set(id, Date.now() + 8000);
          if (force) {
            push(res.detail || t('2FA 动态码刷新失败', 'Failed to refresh 2FA code'), 'error');
          }
        }
      } catch (err) {
        totpBackoffRef.current.set(id, Date.now() + 8000);
        if (force && mountedRef.current) {
          push(err instanceof Error ? err.message : t('2FA 动态码刷新失败', 'Failed to refresh 2FA code'), 'error');
        }
      } finally {
        totpFetchingRef.current.delete(id);
      }
    },
    [push, t]
  );

  useEffect(() => {
    if (safeTab !== 'items' || enabledTotpIds.length === 0) return;
    setNowSec(Math.floor(Date.now() / 1000));
    enabledTotpIds.forEach((id) => {
      if (!totpMap[id]) void fetchTotpCode(id);
    });
  }, [safeTab, enabledTotpIds, totpMap, fetchTotpCode]);

  useEffect(() => {
    if (safeTab !== 'items' || enabledTotpIds.length === 0) return;
    setNowSec(Math.floor(Date.now() / 1000));
    const iv = window.setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => window.clearInterval(iv);
  }, [safeTab, enabledTotpIds.length]);

  useEffect(() => {
    if (safeTab !== 'items' || enabledTotpIds.length === 0) return;
    enabledTotpIds.forEach((id) => {
      const st = totpMap[id];
      if (!st) {
        const retryAfter = totpBackoffRef.current.get(id) || 0;
        if (Date.now() >= retryAfter) void fetchTotpCode(id);
        return;
      }
      const elapsed = nowSec - st.fetchedAt;
      if (elapsed >= st.remaining) {
        void fetchTotpCode(id);
      }
    });
  }, [safeTab, enabledTotpIds, totpMap, nowSec, fetchTotpCode]);

  // Confirm-reveal secret helper (auto-masks after 20s; guarded by mount + tab epoch)
  const toggleReveal = useCallback(
    async (section: 'captcha' | 'services' | 'items', id: string, titleLabel: string) => {
      const mapKey = `${section}:${id}`;
      if (revealedMap[mapKey]) {
        clearRevealedKey(mapKey);
        return;
      }
      const startEpoch = tabEpochRef.current;
      const startRevealEpoch = revealEpochRef.current;
      const ok = await confirm({
        title: t('确认查看明文密钥', 'Reveal Secret Value'),
        description: t(
          `即将临时显示「${titleLabel}」的完整明文凭据，20 秒后自动隐藏。请确认周围环境安全。`,
          `This will temporarily reveal the full secret for "${titleLabel}" for 20 seconds.`
        ),
        confirmText: t('确认查看', 'Reveal'),
      });
      if (!ok || !mountedRef.current || tabEpochRef.current !== startEpoch || revealEpochRef.current !== startRevealEpoch) return;
      try {
        const res = await apiFetch<{ ok: boolean; api_key?: string; secret?: string }>(
          `/api/vault/${section}/${encodeURIComponent(id)}/reveal`,
          { method: 'POST', body: JSON.stringify({ confirm: true }) }
        );
        if (!mountedRef.current || tabEpochRef.current !== startEpoch || revealEpochRef.current !== startRevealEpoch) return;
        const plain = res.api_key ?? res.secret ?? '';
        if (!plain) {
          push(t('该条目未保存密钥明文', 'No secret stored for this entry'), 'info');
          return;
        }
        setRevealedMap((prev) => ({ ...prev, [mapKey]: plain }));
        const oldT = revealTimersRef.current.get(mapKey);
        if (oldT !== undefined) window.clearTimeout(oldT);
        const tid = window.setTimeout(() => {
          revealTimersRef.current.delete(mapKey);
          if (!mountedRef.current) return;
          setRevealedMap((prev) => {
            const next = { ...prev };
            delete next[mapKey];
            return next;
          });
        }, 20000);
        revealTimersRef.current.set(mapKey, tid);
      } catch (err) {
        if (mountedRef.current && tabEpochRef.current === startEpoch) {
          push(err instanceof Error ? err.message : t('读取密钥失败', 'Failed to reveal secret'), 'error');
        }
      }
    },
    [confirm, revealedMap, clearRevealedKey, push, t]
  );

  // ---------- Tab 1: Captcha Providers Handlers ----------
  const openAddCaptcha = (provider = 'yescaptcha') => {
    const preset = captchaPresets.find((p) => p.provider === provider);
    setCapForm({
      id: '',
      provider,
      name: provider === 'custom' ? '' : preset ? preset.label : CAPTCHA_DEFAULT_LABELS[provider] ?? '',
      api_base: provider === 'custom' ? '' : preset ? preset.default_base : CAPTCHA_DEFAULT_BASES[provider] ?? '',
      api_key: '',
      enabled: true,
      is_default: captchaItems.length === 0,
      note: '',
    });
    setCapModalOpen(true);
  };

  const openBatchCaptcha = (provider = 'yescaptcha') => {
    const preset = captchaPresets.find((p) => p.provider === provider);
    setCapBatchForm({
      provider,
      api_base: provider === 'custom' ? '' : preset ? preset.default_base : CAPTCHA_DEFAULT_BASES[provider] ?? '',
      name_prefix: provider === 'custom' ? '' : preset ? preset.label : CAPTCHA_DEFAULT_LABELS[provider] ?? '',
      text: '',
      enabled: true,
    });
    setCapBatchModalOpen(true);
  };

  const handleBatchImportCaptcha = async () => {
    if (!capBatchForm.text.trim()) {
      push(t('请至少粘贴一把 API Key', 'Paste at least one API Key'), 'error');
      return;
    }
    if (capBatchForm.provider === 'custom' && !capBatchForm.api_base.trim()) {
      push(t('自定义验证服务必须填写 HTTPS 接口地址', 'Custom provider requires an HTTPS API URL'), 'error');
      return;
    }
    if (capBatchForm.api_base.trim() && !/^https:\/\//i.test(capBatchForm.api_base.trim())) {
      push(t('接口地址必须以 https:// 开头', 'API Base URL must start with https://'), 'error');
      return;
    }
    setCapBatchSaving(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        added: number;
        skipped: number;
        invalid: number;
        summary?: VaultSummary;
      }>('/api/vault/captcha/batch', {
        method: 'POST',
        body: JSON.stringify(capBatchForm),
      });
      closeCapBatchModal(true);
      if (res.summary) setSummary(res.summary);
      try {
        await loadCaptcha();
      } catch {
        // write already committed; next refresh will reconcile
      }
      push(
        t(
          `批量导入完成：新增 ${res.added} 把，去重跳过 ${res.skipped} 把${res.invalid ? `，格式无效 ${res.invalid} 行` : ''}`,
          `Imported ${res.added} keys, ${res.skipped} duplicates skipped${res.invalid ? `, ${res.invalid} invalid` : ''}`
        ),
        res.added > 0 || res.invalid === 0 ? 'success' : 'error'
      );
    } catch (err) {
      push(err instanceof Error ? err.message : t('批量导入失败', 'Batch import failed'), 'error');
    } finally {
      setCapBatchSaving(false);
    }
  };

  const handleBatchCheckCaptcha = async (ids?: string[]) => {
    const targetIds = ids && ids.length > 0 ? ids : [];
    setCapBatchChecking(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        checked: number;
        succeeded: number;
        failed: number;
        summary?: VaultSummary;
      }>('/api/vault/captcha/batch-check', {
        method: 'POST',
        body: JSON.stringify({ ids: targetIds }),
      });
      if (res.summary) setSummary(res.summary);
      await loadCaptcha();
      push(
        t(
          `批量查询完成：共测 ${res.checked} 把，正常 ${res.succeeded}，异常 ${res.failed}`,
          `Checked ${res.checked} keys: ${res.succeeded} OK, ${res.failed} failed`
        ),
        res.failed > 0 && res.succeeded === 0 ? 'error' : 'success'
      );
    } catch (err) {
      push(err instanceof Error ? err.message : t('批量查余额失败', 'Batch balance check failed'), 'error');
    } finally {
      setCapBatchChecking(false);
    }
  };

  const handleBatchActionCaptcha = async (action: 'enable' | 'disable' | 'delete' | 'prune_zero', ids: string[]) => {
    if (action !== 'prune_zero' && ids.length === 0) return;
    if (action === 'delete' || action === 'prune_zero') {
      const ok = await confirm({
        title:
          action === 'prune_zero'
            ? t('清理零余额与报错项', 'Prune Zero-Balance & Failed Keys')
            : t('批量删除验证服务', 'Delete Selected Providers'),
        description:
          action === 'prune_zero'
            ? t(
                ids.length > 0
                  ? `将从已选 ${ids.length} 项中删除余额为 0 或最近查询报错的验证服务 Key。`
                  : '将删除全部余额为 0 或最近查询报错的验证服务 Key，剩余有效项会自动保持默认。',
                ids.length > 0
                  ? `Remove zero-balance or errored keys from ${ids.length} selected entries.`
                  : 'Remove all zero-balance or errored verification keys.'
              )
            : t(`确定永久删除已选的 ${ids.length} 个验证服务及加密密钥吗？`, `Permanently delete ${ids.length} selected providers?`),
        confirmText: action === 'prune_zero' ? t('确认清理', 'Prune') : t('删除', 'Delete'),
        danger: true,
      });
      if (!ok) return;
    }
    setBatchBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; affected: number; summary?: VaultSummary }>(
        '/api/vault/captcha/batch-action',
        { method: 'POST', body: JSON.stringify({ ids, action }) }
      );
      if (res.summary) setSummary(res.summary);
      if (action === 'delete' || action === 'prune_zero') {
        clearAllRevealed();
        setSelectedCaptcha(new Set());
      }
      await loadCaptcha();
      push(t(`批量操作完成，共影响 ${res.affected} 项`, `Updated ${res.affected} entries`), 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : t('批量操作失败', 'Batch action failed'), 'error');
    } finally {
      setBatchBusy(false);
    }
  };

  const openEditCaptcha = (it: VaultCaptchaProvider) => {
    setCapForm({
      id: it.id,
      provider: it.provider,
      name: it.name,
      api_base: it.api_base,
      api_key: '',
      enabled: it.enabled,
      is_default: it.is_default,
      note: it.note,
    });
    setCapModalOpen(true);
  };

  const handleSaveCaptcha = async () => {
    if (capForm.provider === 'custom' && !capForm.api_base.trim()) {
      push(t('自定义验证服务必须填写 HTTPS 接口地址', 'Custom provider requires an HTTPS API URL'), 'error');
      return;
    }
    if (capForm.api_base.trim() && !/^https:\/\//i.test(capForm.api_base.trim())) {
      push(t('验证服务接口地址必须以 https:// 开头', 'API Base URL must start with https://'), 'error');
      return;
    }
    if (!capForm.id && !capForm.api_key.trim()) {
      push(t('新增验证服务必须填写 API Key / clientKey', 'API Key / clientKey is required'), 'error');
      return;
    }
    setCapSaving(true);
    try {
      const editingId = capForm.id;
      const res = await apiFetch<{ ok: boolean; item: VaultCaptchaProvider; summary: VaultSummary }>(
        '/api/vault/captcha',
        { method: 'POST', body: JSON.stringify(capForm) }
      );
      closeCapModal(true);
      if (editingId) clearRevealedKey(`captcha:${editingId}`);
      if (res.summary) setSummary(res.summary);
      try {
        await loadCaptcha();
      } catch {
        // write succeeded
      }
      push(editingId ? t('验证服务已更新', 'Provider updated') : t('验证服务已加密保存', 'Provider saved'), 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : t('保存失败', 'Save failed'), 'error');
    } finally {
      setCapSaving(false);
    }
  };

  const handleToggleCaptchaEnabled = async (it: VaultCaptchaProvider, enabled: boolean) => {
    try {
      await apiFetch('/api/vault/captcha', {
        method: 'POST',
        body: JSON.stringify({
          id: it.id,
          provider: it.provider,
          name: it.name,
          api_base: it.api_base,
          api_key: '',
          enabled,
          is_default: it.is_default,
          note: it.note,
        }),
      });
      await loadCaptcha();
    } catch (err) {
      push(err instanceof Error ? err.message : t('更新状态失败', 'Toggle failed'), 'error');
    }
  };

  const handleSetDefaultCaptcha = async (it: VaultCaptchaProvider) => {
    try {
      await apiFetch(`/api/vault/captcha/${encodeURIComponent(it.id)}/default`, {
        method: 'POST',
        body: '{}',
      });
      await loadCaptcha();
      push(t(`已将「${it.name}」设为默认验证服务`, `Set "${it.name}" as default`), 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : t('设置默认失败', 'Failed to set default'), 'error');
    }
  };

  const handleCheckCaptchaBalance = async (it: VaultCaptchaProvider) => {
    setCheckingIds((p) => ({ ...p, [it.id]: true }));
    try {
      const res = await apiFetch<{
        ok: boolean;
        balance: number | null;
        currency: string;
        latency_ms: number;
        error: string;
        summary?: VaultSummary;
      }>(`/api/vault/captcha/${encodeURIComponent(it.id)}/check`, { method: 'POST', body: '{}' });
      if (res.summary) setSummary(res.summary);
      await loadCaptcha();
      if (res.ok) {
        const balStr = res.balance !== null ? `${res.balance} ${res.currency}`.trim() : t('连通正常', 'OK');
        push(t(`查询成功：${balStr} (${res.latency_ms}ms)`, `Balance: ${balStr} (${res.latency_ms}ms)`), 'success');
      } else {
        push(res.error || t('查询余额失败', 'Balance check failed'), 'error');
      }
    } catch (err) {
      push(err instanceof Error ? err.message : t('查询余额失败', 'Balance check failed'), 'error');
    } finally {
      setCheckingIds((p) => ({ ...p, [it.id]: false }));
    }
  };

  const handleDeleteCaptcha = async (it: VaultCaptchaProvider) => {
    const ok = await confirm({
      title: t('删除验证服务', 'Delete Verification Provider'),
      description: t(`确定删除「${it.name}」吗？加密保存的 API Key 将一并清除。`, `Delete "${it.name}" and its encrypted key?`),
      confirmText: t('删除', 'Delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/vault/captcha/${encodeURIComponent(it.id)}`, { method: 'DELETE' });
      clearRevealedKey(`captcha:${it.id}`);
      setSelectedCaptcha((prev) => toggleIdInSet(prev, it.id, false));
      await loadCaptcha();
      push(t('已删除验证服务', 'Provider deleted'), 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : t('删除失败', 'Delete failed'), 'error');
    }
  };

  // ---------- Tab 2: External Services Handlers ----------
  const openAddService = (preset?: VaultServicePreset) => {
    setSvcForm({
      id: '',
      name: preset?.name || '',
      slug: preset?.slug || '',
      category: preset?.category || 'crawler',
      base_url: preset?.base_url || '',
      auth_type: preset?.auth_type || 'bearer',
      auth_param: preset?.auth_param || 'Authorization',
      secret: '',
      extra_headers: {},
      tags: preset ? preset.category : '',
      site_scope: '*',
      enabled: true,
      note: preset?.note || '',
    });
    setSvcModalOpen(true);
  };

  const openEditService = (it: VaultExternalService) => {
    setSvcForm({
      id: it.id,
      name: it.name,
      slug: it.slug,
      category: it.category,
      base_url: it.base_url,
      auth_type: it.auth_type,
      auth_param: it.auth_param,
      secret: '',
      extra_headers: it.extra_headers || {},
      tags: it.tags.join(', '),
      site_scope: it.site_scope,
      enabled: it.enabled,
      note: it.note,
    });
    setSvcModalOpen(true);
  };

  const handleSaveService = async () => {
    if (!svcForm.name.trim()) {
      push(t('接口名称不能为空', 'Service name is required'), 'error');
      return;
    }
    if (svcForm.base_url.trim() && !/^https:\/\//i.test(svcForm.base_url.trim())) {
      push(t('Base URL 必须以 https:// 开头', 'Base URL must start with https://'), 'error');
      return;
    }
    setSvcSaving(true);
    try {
      const editingId = svcForm.id;
      const payload = {
        ...svcForm,
        secret: svcForm.auth_type === 'none' ? '' : svcForm.secret,
      };
      await apiFetch('/api/vault/services', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      closeSvcModal(true);
      if (editingId) {
        clearRevealedKey(`services:${editingId}`);
        setServiceTestMap((prev) => {
          if (!(editingId in prev)) return prev;
          const next = { ...prev };
          delete next[editingId];
          return next;
        });
      }
      try {
        await loadServices();
      } catch {
        // write already committed
      }
      push(editingId ? t('外部接口已更新', 'Service updated') : t('外部接口已加密保存', 'Service saved'), 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : t('保存失败', 'Save failed'), 'error');
    } finally {
      setSvcSaving(false);
    }
  };

  const handleToggleServiceEnabled = async (it: VaultExternalService, enabled: boolean) => {
    try {
      await apiFetch('/api/vault/services', {
        method: 'POST',
        body: JSON.stringify({
          id: it.id,
          name: it.name,
          slug: it.slug,
          category: it.category,
          base_url: it.base_url,
          auth_type: it.auth_type,
          auth_param: it.auth_param,
          secret: '',
          extra_headers: it.extra_headers || {},
          tags: it.tags,
          site_scope: it.site_scope,
          enabled,
          note: it.note,
        }),
      });
      await loadServices();
    } catch (err) {
      push(err instanceof Error ? err.message : t('更新状态失败', 'Toggle failed'), 'error');
    }
  };

  const handleTestService = async (it: VaultExternalService) => {
    setCheckingIds((p) => ({ ...p, [it.id]: true }));
    try {
      const res = await apiFetch<ServiceTestBadge>(`/api/vault/services/${encodeURIComponent(it.id)}/test`, {
        method: 'POST',
        body: '{}',
      });
      setServiceTestMap((prev) => ({ ...prev, [it.id]: res }));
      if (res.ok) {
        push(
          t(`连通正常：HTTP ${res.status_code} (${res.latency_ms}ms)`, `Reachable: HTTP ${res.status_code} (${res.latency_ms}ms)`),
          'success'
        );
      } else {
        push(res.error || t(`检测未通过 (HTTP ${res.status_code})`, `Check failed (HTTP ${res.status_code})`), 'error');
      }
    } catch (err) {
      push(err instanceof Error ? err.message : t('连通性测试失败', 'Connectivity test failed'), 'error');
    } finally {
      setCheckingIds((p) => ({ ...p, [it.id]: false }));
    }
  };

  const handleDeleteService = async (it: VaultExternalService) => {
    const ok = await confirm({
      title: t('删除外部接口', 'Delete External Service'),
      description: t(`确定删除「${it.name}」(${it.vault_ref}) 吗？`, `Delete "${it.name}" (${it.vault_ref})?`),
      confirmText: t('删除', 'Delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/vault/services/${encodeURIComponent(it.id)}`, { method: 'DELETE' });
      clearRevealedKey(`services:${it.id}`);
      setSelectedServices((prev) => toggleIdInSet(prev, it.id, false));
      await loadServices();
      push(t('已删除外部接口', 'Service deleted'), 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : t('删除失败', 'Delete failed'), 'error');
    }
  };

  const handleBatchActionServices = async (action: 'enable' | 'disable' | 'delete', ids: string[]) => {
    if (ids.length === 0) return;
    if (action === 'delete') {
      const ok = await confirm({
        title: t('批量删除外部接口', 'Delete Selected Services'),
        description: t(`确定删除已选的 ${ids.length} 个外部接口及其全部 Key 池吗？`, `Delete ${ids.length} selected services and all pooled keys?`),
        confirmText: t('删除', 'Delete'),
        danger: true,
      });
      if (!ok) return;
    }
    setBatchBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; affected: number; summary?: VaultSummary }>(
        '/api/vault/services/batch-action',
        { method: 'POST', body: JSON.stringify({ ids, action }) }
      );
      if (res.summary) setSummary(res.summary);
      if (action === 'delete') {
        clearAllRevealed();
        setSelectedServices(new Set());
      }
      await loadServices();
      push(t(`已处理 ${res.affected} 个外部接口`, `Updated ${res.affected} services`), 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : t('批量操作失败', 'Batch action failed'), 'error');
    } finally {
      setBatchBusy(false);
    }
  };

  const loadKeyPool = useCallback(
    async (svcId: string) => {
      const seq = ++keyPoolSeqRef.current;
      setKeyPoolLoading(true);
      try {
        const res = await apiFetch<{ items: VaultServiceKeyItem[]; summary?: VaultSummary }>(
          `/api/vault/services/${encodeURIComponent(svcId)}/keys`
        );
        if (!mountedRef.current || seq !== keyPoolSeqRef.current || activeKeyPoolIdRef.current !== svcId) return;
        setKeyPoolItems(res.items || []);
        if (res.summary) setSummary(res.summary);
      } catch (err) {
        if (mountedRef.current && seq === keyPoolSeqRef.current && activeKeyPoolIdRef.current === svcId) {
          push(err instanceof Error ? err.message : t('加载 Key 池失败', 'Failed to load key pool'), 'error');
        }
      } finally {
        if (mountedRef.current && seq === keyPoolSeqRef.current) setKeyPoolLoading(false);
      }
    },
    [push, t]
  );

  const openKeyPool = (svc: VaultExternalService) => {
    activeKeyPoolIdRef.current = svc.id;
    setKeyPoolService(svc);
    setKeyPoolSelected(new Set());
    setKeyPoolImportText('');
    setKeyPoolItems([]);
    void loadKeyPool(svc.id);
  };

  const handleImportServiceKeys = async () => {
    if (!keyPoolService) return;
    const svcId = keyPoolService.id;
    if (!keyPoolImportText.trim()) {
      push(t('请先粘贴要追加的 Key（每行一把）', 'Paste at least one key to import'), 'error');
      return;
    }
    setKeyPoolImporting(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        added: number;
        skipped: number;
        invalid: number;
        summary?: VaultSummary;
      }>(`/api/vault/services/${encodeURIComponent(svcId)}/keys/batch`, {
        method: 'POST',
        body: JSON.stringify({ text: keyPoolImportText }),
      });
      setKeyPoolImportText('');
      setSecretResetSeq((n) => n + 1);
      setServiceTestMap((prev) => {
        if (!(svcId in prev)) return prev;
        const next = { ...prev };
        delete next[svcId];
        return next;
      });
      if (res.summary) setSummary(res.summary);
      const reloads: Array<Promise<unknown>> = [loadServices()];
      if (activeKeyPoolIdRef.current === svcId) reloads.push(loadKeyPool(svcId));
      await Promise.allSettled(reloads);
      push(
        t(
          `Key 入池完成：新增 ${res.added} 把，去重跳过 ${res.skipped} 把${res.invalid ? `，格式无效 ${res.invalid} 行` : ''}`,
          `Added ${res.added} keys, ${res.skipped} duplicates skipped${res.invalid ? `, ${res.invalid} invalid` : ''}`
        ),
        res.added > 0 || res.invalid === 0 ? 'success' : 'error'
      );
    } catch (err) {
      push(err instanceof Error ? err.message : t('批量导入 Key 失败', 'Key import failed'), 'error');
    } finally {
      setKeyPoolImporting(false);
    }
  };

  const handleBatchTestServiceKeys = async (keyIds?: string[]) => {
    if (!keyPoolService) return;
    const svcId = keyPoolService.id;
    const cappedIds = keyIds && keyIds.length > 0 ? keyIds.slice(0, 30) : [];
    setKeyPoolTesting(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        checked: number;
        alive: number;
        failed: number;
        summary?: VaultSummary;
      }>(`/api/vault/services/${encodeURIComponent(svcId)}/keys/batch-test`, {
        method: 'POST',
        body: JSON.stringify({ key_ids: cappedIds }),
      });
      setServiceTestMap((prev) => {
        if (!(svcId in prev)) return prev;
        const next = { ...prev };
        delete next[svcId];
        return next;
      });
      if (res.summary) setSummary(res.summary);
      const reloads: Array<Promise<unknown>> = [loadServices()];
      if (activeKeyPoolIdRef.current === svcId) reloads.push(loadKeyPool(svcId));
      await Promise.allSettled(reloads);
      push(
        t(
          `批量测活完成：共测 ${res.checked} 把，可用 ${res.alive}，异常 ${res.failed}`,
          `Tested ${res.checked} keys: ${res.alive} alive, ${res.failed} failed`
        ),
        res.failed > 0 && res.alive === 0 ? 'error' : 'success'
      );
    } catch (err) {
      push(err instanceof Error ? err.message : t('批量测活失败', 'Batch test failed'), 'error');
    } finally {
      setKeyPoolTesting(false);
    }
  };

  const handleBatchActionServiceKeys = async (
    action: 'enable' | 'disable' | 'reset_status' | 'prune_dead' | 'delete',
    keyIds: string[]
  ) => {
    if (!keyPoolService) return;
    const svcId = keyPoolService.id;
    if (action !== 'prune_dead' && action !== 'reset_status' && keyIds.length === 0) return;
    if (action === 'delete' || action === 'prune_dead') {
      const ok = await confirm({
        title: action === 'prune_dead' ? t('清理失效与耗尽 Key', 'Prune Dead & Exhausted Keys') : t('批量删除 Key', 'Delete Selected Keys'),
        description:
          action === 'prune_dead'
            ? keyIds.length > 0
              ? t(`将从已选的 ${keyIds.length} 把 Key 中移除标记为「无效(401)」或「已耗尽(402)」的条目。`, `Remove dead (401) or exhausted (402) entries from the ${keyIds.length} selected keys.`)
              : t('将永久移除池内全部标记为「无效(401)」或「已耗尽(402)」的 Key。', 'Remove all dead (401) or exhausted (402) keys from this pool.')
            : t(`确定从 Key 池删除已选的 ${keyIds.length} 把 Key 吗？`, `Delete ${keyIds.length} selected keys from this pool?`),
        confirmText: action === 'prune_dead' ? t('确认清理', 'Prune') : t('删除', 'Delete'),
        danger: true,
      });
      if (!ok || !mountedRef.current || activeKeyPoolIdRef.current !== svcId) return;
    }
    setKeyPoolBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; affected: number; summary?: VaultSummary }>(
        `/api/vault/services/${encodeURIComponent(svcId)}/keys/batch-action`,
        { method: 'POST', body: JSON.stringify({ action, key_ids: keyIds }) }
      );
      setServiceTestMap((prev) => {
        if (!(svcId in prev)) return prev;
        const next = { ...prev };
        delete next[svcId];
        return next;
      });
      if (res.summary) setSummary(res.summary);
      if (action === 'delete' || action === 'prune_dead') {
        clearAllRevealed();
        setKeyPoolSelected(new Set());
      }
      const reloads: Array<Promise<unknown>> = [loadServices()];
      if (activeKeyPoolIdRef.current === svcId) reloads.push(loadKeyPool(svcId));
      await Promise.allSettled(reloads);
      push(t(`Key 池已更新，共处理 ${res.affected} 把`, `Updated ${res.affected} pooled keys`), 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : t('Key 池操作失败', 'Pool action failed'), 'error');
    } finally {
      setKeyPoolBusy(false);
    }
  };

  const toggleRevealServiceKey = async (svcId: string, keyItem: VaultServiceKeyItem) => {
    const mapKey = `svc_key:${svcId}:${keyItem.id}`;
    if (revealedMap[mapKey]) {
      clearRevealedKey(mapKey);
      return;
    }
    const startEpoch = tabEpochRef.current;
    const startRevealEpoch = revealEpochRef.current;
    const ok = await confirm({
      title: t('确认查看池内明文 Key', 'Reveal Pooled Key'),
      description: t(
        `即将临时显示「${keyItem.label || keyItem.key_hint}」的完整明文 Key，20 秒后自动隐藏。`,
        `Temporarily reveal the full secret for "${keyItem.label || keyItem.key_hint}" for 20 seconds.`
      ),
      confirmText: t('确认查看', 'Reveal'),
    });
    if (
      !ok ||
      !mountedRef.current ||
      tabEpochRef.current !== startEpoch ||
      revealEpochRef.current !== startRevealEpoch ||
      activeKeyPoolIdRef.current !== svcId
    )
      return;
    try {
      const res = await apiFetch<{ ok: boolean; secret?: string }>(
        `/api/vault/services/${encodeURIComponent(svcId)}/keys/${encodeURIComponent(keyItem.id)}/reveal`,
        { method: 'POST', body: JSON.stringify({ confirm: true }) }
      );
      if (
        !mountedRef.current ||
        tabEpochRef.current !== startEpoch ||
        revealEpochRef.current !== startRevealEpoch ||
        activeKeyPoolIdRef.current !== svcId
      )
        return;
      const plain = res.secret || '';
      if (!plain) return;
      setRevealedMap((prev) => ({ ...prev, [mapKey]: plain }));
      const oldT = revealTimersRef.current.get(mapKey);
      if (oldT !== undefined) window.clearTimeout(oldT);
      const tid = window.setTimeout(() => {
        revealTimersRef.current.delete(mapKey);
        if (!mountedRef.current) return;
        setRevealedMap((prev) => {
          const next = { ...prev };
          delete next[mapKey];
          return next;
        });
      }, 20000);
      revealTimersRef.current.set(mapKey, tid);
    } catch (err) {
      if (mountedRef.current && tabEpochRef.current === startEpoch) {
        push(err instanceof Error ? err.message : t('读取 Key 失败', 'Failed to reveal key'), 'error');
      }
    }
  };

  // ---------- Tab 3: Link Pools Handlers ----------
  const openAddLink = () => {
    setLinkForm({
      id: '',
      category: linkCat === 'all' ? 'github' : linkCat,
      value: '',
      label: '',
      tags: '',
      site_scope: '*',
      status: 'active',
      note: '',
    });
    setLinkModalOpen(true);
  };

  const openEditLink = (it: VaultLinkItem) => {
    setLinkForm({
      id: it.id,
      category: it.category,
      value: it.value,
      label: it.label,
      tags: it.tags.join(', '),
      site_scope: it.site_scope,
      status: it.status,
      note: it.note,
    });
    setLinkModalOpen(true);
  };

  const handleSaveLink = async () => {
    if (!linkForm.value.trim()) {
      push(t('链接或内容不能为空', 'Link value is required'), 'error');
      return;
    }
    setLinkSaving(true);
    try {
      await apiFetch('/api/vault/links', { method: 'POST', body: JSON.stringify(linkForm) });
      await loadLinks();
      setLinkModalOpen(false);
      push(linkForm.id ? t('链接已更新', 'Link updated') : t('已添加到主页链接池', 'Link added'), 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : t('保存失败', 'Save failed'), 'error');
    } finally {
      setLinkSaving(false);
    }
  };

  const handleBatchImportLinks = async () => {
    if (!batchForm.text.trim()) {
      push(t('请粘贴至少一条链接或邀请码', 'Paste at least one link or code'), 'error');
      return;
    }
    setBatchSaving(true);
    try {
      const res = await apiFetch<{ ok: boolean; added: number; skipped: number; total: number }>(
        '/api/vault/links/batch',
        { method: 'POST', body: JSON.stringify(batchForm) }
      );
      await loadLinks();
      setBatchModalOpen(false);
      setBatchForm({ category: 'auto', text: '', tags: '', site_scope: '*' });
      push(
        t(`导入完成：新增 ${res.added} 条，跳过重复 ${res.skipped} 条`, `Imported ${res.added} added, ${res.skipped} skipped`),
        'success'
      );
    } catch (err) {
      push(err instanceof Error ? err.message : t('批量导入失败', 'Batch import failed'), 'error');
    } finally {
      setBatchSaving(false);
    }
  };

  const handlePreviewPickLink = async () => {
    try {
      const res = await apiFetch<{
        ok: boolean;
        value?: string;
        item?: VaultLinkItem;
        pool_total?: number;
        error?: string;
      }>('/api/vault/links/pick', {
        method: 'POST',
        body: JSON.stringify({
          category: linkCat === 'all' ? 'all' : linkCat,
          mode: 'least_used',
          mark_used: false,
        }),
      });
      if (!res.ok || !res.item) {
        push(res.error || t('当前分类下暂无可用链接', 'No active links in this category'), 'info');
        return;
      }
      setPickedPreview({
        value: res.item.value,
        category: res.item.category,
        label: res.item.label,
        pool_total: res.pool_total || 1,
      });
    } catch (err) {
      push(err instanceof Error ? err.message : t('试抽失败', 'Preview pick failed'), 'error');
    }
  };

  const handleResetLinkUsage = async () => {
    const scopeLabel = linkCat === 'all' ? t('全部链接池', 'all link pools') : linkCategoryLabel(linkCat, isEn);
    const ok = await confirm({
      title: t('重置使用计数', 'Reset Usage Counters'),
      description: t(
        `将清空「${scopeLabel}」的已用次数和站点碰撞记录，不会删除任何链接。`,
        `This clears usage counters and per-site collision history for ${scopeLabel}. No links will be deleted.`
      ),
      confirmText: t('确认重置', 'Reset'),
    });
    if (!ok) return;
    try {
      const res = await apiFetch<{ ok: boolean; reset: number }>('/api/vault/links/reset-usage', {
        method: 'POST',
        body: JSON.stringify({ category: linkCat === 'all' ? '' : linkCat }),
      });
      await loadLinks();
      push(t(`已重置 ${res.reset} 条链接的使用记录`, `Reset usage for ${res.reset} links`), 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : t('重置失败', 'Reset failed'), 'error');
    }
  };

  const handleToggleLinkStatus = async (it: VaultLinkItem, active: boolean) => {
    try {
      await apiFetch('/api/vault/links', {
        method: 'POST',
        body: JSON.stringify({
          id: it.id,
          category: it.category,
          value: it.value,
          label: it.label,
          tags: it.tags,
          site_scope: it.site_scope,
          status: active ? 'active' : 'disabled',
          note: it.note,
        }),
      });
      await loadLinks();
    } catch (err) {
      push(err instanceof Error ? err.message : t('切换状态失败', 'Toggle failed'), 'error');
    }
  };

  const handleDeleteLink = async (it: VaultLinkItem) => {
    const ok = await confirm({
      title: t('删除链接条目', 'Delete Link'),
      description: it.value,
      confirmText: t('删除', 'Delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/vault/links/${encodeURIComponent(it.id)}`, { method: 'DELETE' });
      setSelectedLinks((prev) => toggleIdInSet(prev, it.id, false));
      await loadLinks();
      push(t('已删除链接条目', 'Link deleted'), 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : t('删除失败', 'Delete failed'), 'error');
    }
  };

  const handleBatchActionLinks = async (
    action: 'enable' | 'disable' | 'reset_usage' | 'delete',
    ids: string[]
  ) => {
    if (ids.length === 0) return;
    if (action === 'delete') {
      const ok = await confirm({
        title: t('批量删除链接', 'Delete Selected Links'),
        description: t(`确定永久删除已选的 ${ids.length} 条链接记录吗？`, `Permanently delete ${ids.length} selected links?`),
        confirmText: t('删除', 'Delete'),
        danger: true,
      });
      if (!ok) return;
    }
    setBatchBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; affected: number; summary?: VaultSummary }>(
        '/api/vault/links/batch-action',
        { method: 'POST', body: JSON.stringify({ ids, action }) }
      );
      if (res.summary) setSummary(res.summary);
      if (action === 'delete') setSelectedLinks(new Set());
      await loadLinks();
      push(t(`批量操作完成，共影响 ${res.affected} 条链接`, `Updated ${res.affected} links`), 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : t('批量操作失败', 'Batch action failed'), 'error');
    } finally {
      setBatchBusy(false);
    }
  };

  // ---------- Tab 4: Reusable Items Handlers ----------
  const openAddItem = (kind = 'text') => {
    setItemForm({
      id: '',
      kind: kind === 'all' ? 'text' : kind,
      title: '',
      slug: '',
      account_or_key: '',
      content: '',
      secret: '',
      allow_agent_read: false,
      tags: '',
      site_scope: '*',
      enabled: true,
      note: '',
    });
    setItemModalOpen(true);
  };

  const openEditItem = (it: VaultReusableItem) => {
    setItemForm({
      id: it.id,
      kind: it.kind,
      title: it.title,
      slug: it.slug,
      account_or_key: it.account_or_key,
      content: it.content,
      secret: '',
      allow_agent_read: it.allow_agent_read,
      tags: it.tags.join(', '),
      site_scope: it.site_scope,
      enabled: it.enabled,
      note: it.note,
    });
    setItemModalOpen(true);
  };

  const handleSaveItem = async () => {
    if (!itemForm.title.trim()) {
      push(t('资料标题不能为空', 'Title is required'), 'error');
      return;
    }
    if ((itemForm.kind === 'text' || itemForm.kind === 'kv') && !itemForm.content.trim()) {
      push(t('文本或字段内容不能为空', 'Content is required'), 'error');
      return;
    }
    if (itemForm.kind === 'kv' && !itemForm.account_or_key.trim()) {
      push(t('固定字段必须填写字段名 (Key)', 'Field key is required'), 'error');
      return;
    }
    if (itemForm.kind === 'totp' && !itemForm.id && !itemForm.secret.trim()) {
      push(t('新增 2FA 条目必须填写 Base32 密钥或 otpauth:// 链接', 'Base32 seed or otpauth:// URI is required'), 'error');
      return;
    }
    if (itemForm.kind === 'account' && !itemForm.id && !itemForm.account_or_key.trim() && !itemForm.secret.trim()) {
      push(t('账号凭据至少需填写账号标识或密钥', 'Provide an account identifier or secret'), 'error');
      return;
    }
    setItemSaving(true);
    try {
      const editingId = itemForm.id;
      const payload = {
        ...itemForm,
        content: itemForm.kind === 'text' || itemForm.kind === 'kv' ? itemForm.content : '',
        secret: itemForm.kind === 'account' || itemForm.kind === 'totp' ? itemForm.secret : '',
      };
      await apiFetch('/api/vault/items', { method: 'POST', body: JSON.stringify(payload) });
      closeItemModal(true);
      if (editingId) {
        clearRevealedKey(`items:${editingId}`);
        totpBackoffRef.current.delete(editingId);
        setTotpMap((prev) => {
          if (!(editingId in prev)) return prev;
          const next = { ...prev };
          delete next[editingId];
          return next;
        });
      }
      try {
        await loadItems();
      } catch {
        // write already committed
      }
      push(editingId ? t('资料已更新', 'Item updated') : t('资料已保存', 'Item saved'), 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : t('保存失败', 'Save failed'), 'error');
    } finally {
      setItemSaving(false);
    }
  };

  const handleToggleItemField = async (
    it: VaultReusableItem,
    patch: Partial<{ enabled: boolean; allow_agent_read: boolean }>
  ) => {
    try {
      await apiFetch('/api/vault/items', {
        method: 'POST',
        body: JSON.stringify({
          id: it.id,
          kind: it.kind,
          title: it.title,
          slug: it.slug,
          account_or_key: it.account_or_key,
          content: it.content,
          secret: '',
          allow_agent_read: patch.allow_agent_read ?? it.allow_agent_read,
          tags: it.tags,
          site_scope: it.site_scope,
          enabled: patch.enabled ?? it.enabled,
          note: it.note,
        }),
      });
      if (patch.enabled === false) {
        setTotpMap((prev) => {
          if (!(it.id in prev)) return prev;
          const next = { ...prev };
          delete next[it.id];
          return next;
        });
      }
      await loadItems();
    } catch (err) {
      push(err instanceof Error ? err.message : t('更新失败', 'Update failed'), 'error');
    }
  };

  const handleDeleteItem = async (it: VaultReusableItem) => {
    const ok = await confirm({
      title: t('删除常用资料', 'Delete Reusable Item'),
      description: t(`确定删除「${it.title}」(${it.slug}) 吗？`, `Delete "${it.title}" (${it.slug})?`),
      confirmText: t('删除', 'Delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/vault/items/${encodeURIComponent(it.id)}`, { method: 'DELETE' });
      clearRevealedKey(`items:${it.id}`);
      setSelectedItems((prev) => toggleIdInSet(prev, it.id, false));
      totpBackoffRef.current.delete(it.id);
      setTotpMap((prev) => {
        if (!(it.id in prev)) return prev;
        const next = { ...prev };
        delete next[it.id];
        return next;
      });
      await loadItems();
      push(t('已删除资料条目', 'Item deleted'), 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : t('删除失败', 'Delete failed'), 'error');
    }
  };

  const handleBatchImportItems = async () => {
    if (!itemBatchForm.text.trim()) {
      push(t('请至少粘贴一行资料内容', 'Paste at least one line to import'), 'error');
      return;
    }
    setItemBatchSaving(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        added: number;
        invalid: number;
        summary?: VaultSummary;
      }>('/api/vault/items/batch', {
        method: 'POST',
        body: JSON.stringify(itemBatchForm),
      });
      closeItemBatchModal(true);
      if (res.summary) setSummary(res.summary);
      try {
        await loadItems();
      } catch {
        // write already committed
      }
      push(
        t(
          `批量导入完成：新增 ${res.added} 条${res.invalid ? `，格式无效跳过 ${res.invalid} 行` : ''}`,
          `Imported ${res.added} items${res.invalid ? `, ${res.invalid} invalid lines skipped` : ''}`
        ),
        res.added > 0 ? 'success' : 'error'
      );
    } catch (err) {
      push(err instanceof Error ? err.message : t('批量导入失败', 'Batch import failed'), 'error');
    } finally {
      setItemBatchSaving(false);
    }
  };

  const handleBatchActionItems = async (
    action: 'enable' | 'disable' | 'delete' | 'allow_agent_read' | 'protect_agent_read',
    ids: string[]
  ) => {
    if (ids.length === 0) return;
    if (action === 'delete') {
      const ok = await confirm({
        title: t('批量删除常用资料', 'Delete Selected Items'),
        description: t(`确定永久删除已选的 ${ids.length} 条常用资料吗？`, `Permanently delete ${ids.length} selected items?`),
        confirmText: t('删除', 'Delete'),
        danger: true,
      });
      if (!ok) return;
    }
    setBatchBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; affected: number; summary?: VaultSummary }>(
        '/api/vault/items/batch-action',
        { method: 'POST', body: JSON.stringify({ ids, action }) }
      );
      if (res.summary) setSummary(res.summary);
      if (action === 'delete' || action === 'disable') {
        const affectedSet = new Set(ids);
        affectedSet.forEach((eid) => totpBackoffRef.current.delete(eid));
        setTotpMap((prev) => {
          let changed = false;
          const next = { ...prev };
          affectedSet.forEach((eid) => {
            if (eid in next) {
              delete next[eid];
              changed = true;
            }
          });
          return changed ? next : prev;
        });
      }
      if (action === 'delete') {
        clearAllRevealed();
        setSelectedItems(new Set());
      }
      await loadItems();
      push(t(`批量操作完成，共影响 ${res.affected} 条资料`, `Updated ${res.affected} items`), 'success');
    } catch (err) {
      push(err instanceof Error ? err.message : t('批量操作失败', 'Batch action failed'), 'error');
    } finally {
      setBatchBusy(false);
    }
  };

  // Filtered views
  const filteredCaptcha = useMemo(() => {
    const q = captchaQuery.trim().toLowerCase();
    if (!q) return captchaItems;
    return captchaItems.filter(
      (it) =>
        it.name.toLowerCase().includes(q) ||
        it.provider.toLowerCase().includes(q) ||
        it.api_base.toLowerCase().includes(q) ||
        it.api_key_hint.toLowerCase().includes(q) ||
        it.note.toLowerCase().includes(q)
    );
  }, [captchaItems, captchaQuery]);
  const filteredServices = useMemo(() => {
    const q = serviceQuery.trim().toLowerCase();
    return serviceItems.filter((it) => {
      if (serviceCat !== 'all' && it.category !== serviceCat) return false;
      if (!q) return true;
      return (
        it.name.toLowerCase().includes(q) ||
        it.slug.toLowerCase().includes(q) ||
        it.base_url.toLowerCase().includes(q) ||
        it.note.toLowerCase().includes(q) ||
        it.tags.some((tg) => tg.toLowerCase().includes(q))
      );
    });
  }, [serviceItems, serviceCat, serviceQuery]);

  const filteredLinks = useMemo(() => {
    const q = linkQuery.trim().toLowerCase();
    return linkItems.filter((it) => {
      if (linkCat !== 'all' && it.category !== linkCat) return false;
      if (!q) return true;
      return (
        it.value.toLowerCase().includes(q) ||
        it.label.toLowerCase().includes(q) ||
        it.note.toLowerCase().includes(q) ||
        it.site_scope.toLowerCase().includes(q) ||
        it.tags.some((tg) => tg.toLowerCase().includes(q))
      );
    });
  }, [linkItems, linkCat, linkQuery]);

  const filteredItems = useMemo(() => {
    const q = itemQuery.trim().toLowerCase();
    return reusableItems.filter((it) => {
      if (itemKind !== 'all' && it.kind !== itemKind) return false;
      if (!q) return true;
      return (
        it.title.toLowerCase().includes(q) ||
        it.slug.toLowerCase().includes(q) ||
        it.account_or_key.toLowerCase().includes(q) ||
        it.content.toLowerCase().includes(q) ||
        it.note.toLowerCase().includes(q) ||
        it.tags.some((tg) => tg.toLowerCase().includes(q))
      );
    });
  }, [reusableItems, itemKind, itemQuery]);

  const visibleSelectedCaptchaIds = useMemo(
    () => filteredCaptcha.filter((c) => selectedCaptcha.has(c.id)).map((c) => c.id),
    [filteredCaptcha, selectedCaptcha]
  );
  const visibleSelectedServiceIds = useMemo(
    () => filteredServices.filter((s) => selectedServices.has(s.id)).map((s) => s.id),
    [filteredServices, selectedServices]
  );
  const visibleSelectedLinkIds = useMemo(
    () => filteredLinks.filter((l) => selectedLinks.has(l.id)).map((l) => l.id),
    [filteredLinks, selectedLinks]
  );
  const visibleSelectedItemIds = useMemo(
    () => filteredItems.filter((i) => selectedItems.has(i.id)).map((i) => i.id),
    [filteredItems, selectedItems]
  );
  const visibleSelectedItemsHasAccount = useMemo(
    () => filteredItems.some((i) => selectedItems.has(i.id) && i.kind === 'account'),
    [filteredItems, selectedItems]
  );
  const activeKeyPoolService = useMemo(
    () => (keyPoolService ? serviceItems.find((s) => s.id === keyPoolService.id) || keyPoolService : null),
    [keyPoolService, serviceItems]
  );
  const visibleSelectedKeyPoolIds = useMemo(
    () => keyPoolItems.filter((k) => keyPoolSelected.has(k.id)).map((k) => k.id),
    [keyPoolItems, keyPoolSelected]
  );
  const keyPoolAnyBusy = keyPoolImporting || keyPoolTesting || keyPoolBusy;

  const tabs = useMemo(
    () => [
      {
        id: 'captcha' as VaultTab,
        label: t('验证服务', 'Verification'),
        icon: <ShieldCheck className="h-3.5 w-3.5" />,
        badge: summary ? summary.captcha_total : undefined,
      },
      {
        id: 'services' as VaultTab,
        label: t('外部接口', 'External APIs'),
        icon: <Plug className="h-3.5 w-3.5" />,
        badge: summary ? summary.services_total : undefined,
      },
      {
        id: 'links' as VaultTab,
        label: t('主页链接池', 'Link Pools'),
        icon: <Link2 className="h-3.5 w-3.5" />,
        badge: summary ? summary.links_total : undefined,
      },
      {
        id: 'items' as VaultTab,
        label: t('常用资料', 'Reusable Data'),
        icon: <FileText className="h-3.5 w-3.5" />,
        badge: summary ? summary.items_total : undefined,
      },
    ],
    [summary, t]
  );

  const filterPillCls = (active: boolean) =>
    cn(
      'inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/60 cursor-pointer whitespace-nowrap',
      active
        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
        : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]'
    );

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-3 overflow-hidden">
      <HubTabBar
        tabs={tabs}
        activeTab={safeTab}
        onChange={(id) => onTabChange(id as VaultTab)}
        rightSlot={
          <div className="flex items-center gap-2">
            <InstantTooltip
              side="bottom"
              className="hidden md:inline-flex"
              label={t(
                'AI 对话会话可通过 vault_list / vault_pick_link / vault_get_item / vault_call_service 自动按需调用，全程零明文密钥泄露',
                'Agent sessions automatically consume enabled entries via vault_* tools with zero plaintext secret leakage'
              )}
            >
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                <Lock className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>{t('本机 DPAPI 加密 · AI 直调', 'Encrypted · Agent Ready')}</span>
                <Info className="h-3 w-3 shrink-0 opacity-60" />
              </span>
            </InstantTooltip>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void loadActiveSection()}
              aria-label={t('刷新当前板块', 'Refresh')}
              className="h-7 px-2"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            </Button>
          </div>
        }
      />

      {/* ==================== TAB 1: 验证服务 ==================== */}
      {safeTab === 'captcha' && (
        <div className="anim-view-in flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11.5px] text-[var(--text-secondary)]">
                {t('快速新增：', 'Quick add:')}
              </span>
              {(captchaPresets.length
                ? captchaPresets
                : [
                    { provider: 'yescaptcha', label: 'YesCaptcha', default_base: 'https://api.yescaptcha.com', currency: 'points', hint: '' },
                    { provider: '2captcha', label: '2Captcha', default_base: 'https://api.2captcha.com', currency: 'USD', hint: '' },
                    { provider: 'capsolver', label: 'CapSolver', default_base: 'https://api.capsolver.com', currency: 'USD', hint: '' },
                    { provider: 'custom', label: t('自定义服务', 'Custom'), default_base: '', currency: '', hint: '' },
                  ]
              ).map((p) => (
                <button
                  key={p.provider}
                  type="button"
                  onClick={() => openAddCaptcha(p.provider)}
                  className={filterPillCls(false)}
                >
                  <Plus className="h-3 w-3 opacity-70" />
                  <span>{p.provider === 'custom' ? t('自定义服务', 'Custom') : p.label}</span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <SearchInput
                value={captchaQuery}
                onChange={setCaptchaQuery}
                placeholder={t('搜名称 / 服务商 / 备注…', 'Search name, provider...')}
                className="w-40 sm:w-48"
              />
              {captchaItems.length > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={capBatchChecking || batchBusy}
                  onClick={() => void handleBatchCheckCaptcha(visibleSelectedCaptchaIds)}
                >
                  {capBatchChecking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Activity className="h-3.5 w-3.5" />}
                  <span>
                    {visibleSelectedCaptchaIds.length > 0
                      ? t(`批量查余额 (${visibleSelectedCaptchaIds.length})`, `Check (${visibleSelectedCaptchaIds.length})`)
                      : t('批量查余额', 'Check All')}
                  </span>
                </Button>
              )}
              <Button type="button" variant="secondary" size="sm" onClick={() => openAddCaptcha('yescaptcha')}>
                <Plus className="h-3.5 w-3.5" />
                <span>{t('新增单个', 'Add')}</span>
              </Button>
              <Button type="button" variant="primary" size="sm" onClick={() => openBatchCaptcha('yescaptcha')}>
                <Upload className="h-3.5 w-3.5" />
                <span>{t('批量导入 Key', 'Batch Import')}</span>
              </Button>
            </div>
          </div>

          {filteredCaptcha.length > 0 && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-3 py-1.5 text-xs">
              <div className="flex items-center gap-3">
                <Checkbox
                  checked={filteredCaptcha.length > 0 && visibleSelectedCaptchaIds.length === filteredCaptcha.length}
                  indeterminate={visibleSelectedCaptchaIds.length > 0 && visibleSelectedCaptchaIds.length < filteredCaptcha.length}
                  onChange={(chk) =>
                    setSelectedCaptcha(chk ? new Set(filteredCaptcha.map((c) => c.id)) : new Set())
                  }
                  label={
                    visibleSelectedCaptchaIds.length > 0
                      ? t(`已选 ${visibleSelectedCaptchaIds.length} / ${filteredCaptcha.length} 项`, `${visibleSelectedCaptchaIds.length} / ${filteredCaptcha.length} selected`)
                      : t(`全选当前 (${filteredCaptcha.length})`, `Select all (${filteredCaptcha.length})`)
                  }
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {visibleSelectedCaptchaIds.length > 0 ? (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={batchBusy || capBatchChecking}
                      onClick={() => void handleBatchActionCaptcha('enable', visibleSelectedCaptchaIds)}
                      className="h-7 px-2 text-[11.5px]"
                    >
                      {t('批量启用', 'Enable')}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={batchBusy || capBatchChecking}
                      onClick={() => void handleBatchActionCaptcha('disable', visibleSelectedCaptchaIds)}
                      className="h-7 px-2 text-[11.5px]"
                    >
                      {t('批量停用', 'Disable')}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={batchBusy || capBatchChecking}
                      onClick={() => void handleBatchActionCaptcha('prune_zero', visibleSelectedCaptchaIds)}
                      className="h-7 px-2 text-[11.5px]"
                    >
                      {t('清理零余额/报错', 'Prune Zero/Err')}
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      disabled={batchBusy || capBatchChecking}
                      onClick={() => void handleBatchActionCaptcha('delete', visibleSelectedCaptchaIds)}
                      className="h-7 px-2 text-[11.5px]"
                    >
                      {t('批量删除', 'Delete')}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setSelectedCaptcha(new Set())}
                      className="h-7 px-2 text-[11.5px]"
                    >
                      {t('取消', 'Clear')}
                    </Button>
                  </>
                ) : (
                  captchaItems.some((c) => (c.balance !== null && c.balance <= 0) || Boolean(c.last_error)) && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={batchBusy || capBatchChecking}
                      onClick={() => void handleBatchActionCaptcha('prune_zero', [])}
                      className="h-7 px-2 text-[11.5px] text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-950/40 dark:hover:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>{t('一键清理零余额/报错项', 'Prune Zero/Failed')}</span>
                    </Button>
                  )
                )}
              </div>
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto pr-1 [scrollbar-gutter:stable]">
            {filteredCaptcha.length === 0 && !loading ? (
              <EmptyState
                icon={<ShieldCheck className="h-5 w-5" />}
                title={t('尚未配置第三方验证服务', 'No Verification Services Configured')}
                description={t(
                  '支持单条配置或一次批量粘贴多把 YesCaptcha、2Captcha、CapSolver 密钥，自动去重、一键批量查余额并清理失效 Key。',
                  'Store or batch-import multiple YesCaptcha, 2Captcha, or CapSolver keys with deduplication, batch balance checks, and pruning.'
                )}
                action={
                  <div className="flex items-center gap-2">
                    <Button type="button" variant="secondary" size="sm" onClick={() => openAddCaptcha('yescaptcha')}>
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t('新增单个', 'Add One')}</span>
                    </Button>
                    <Button type="button" variant="primary" size="sm" onClick={() => openBatchCaptcha('yescaptcha')}>
                      <Upload className="h-3.5 w-3.5" />
                      <span>{t('批量导入 Key', 'Batch Import')}</span>
                    </Button>
                  </div>
                }
              />
            ) : (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {filteredCaptcha.map((it) => {
                  const revealKey = `captcha:${it.id}`;
                  const revealed = revealedMap[revealKey];
                  const checking = Boolean(checkingIds[it.id]);
                  const isSel = selectedCaptcha.has(it.id);
                  return (
                    <Card
                      key={it.id}
                      className={cn(
                        'flex flex-col gap-3 p-4 transition-colors hover:border-[var(--border-strong)]',
                        isSel && 'border-[var(--accent-border)] ring-1 ring-[var(--accent-border)]/40'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-1 items-start gap-2.5">
                          <div className="pt-0.5">
                            <Checkbox
                              checked={isSel}
                              onChange={(chk) => setSelectedCaptcha((prev) => toggleIdInSet(prev, it.id, chk))}
                              ariaLabel={t(`选择 ${it.name}`, `Select ${it.name}`)}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                                {it.name}
                              </span>
                              <Badge tone="blue" className="uppercase">
                                {it.provider}
                              </Badge>
                              {it.is_default && (
                                <Badge tone="emerald">
                                  <Star className="h-2.5 w-2.5 fill-current" />
                                  <span>{t('默认', 'Default')}</span>
                                </Badge>
                              )}
                            </div>
                            <div className="mt-1 truncate font-mono text-[11px] text-[var(--text-secondary)]">
                              {it.api_base || '-'}
                            </div>
                          </div>
                        </div>
                        <ToggleSwitch
                          size="sm"
                          checked={it.enabled}
                          onChange={(v) => void handleToggleCaptchaEnabled(it, v)}
                          ariaLabel={t('启用开关', 'Enable toggle')}
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-3 py-2.5 sm:grid-cols-2">
                        <div className="min-w-0">
                          <div className="text-[10.5px] text-[var(--text-secondary)]">API Key / clientKey</div>
                          <div className="mt-0.5 flex items-center gap-1.5">
                            <code className="truncate font-mono text-[11.5px] text-[var(--text-primary)]">
                              {revealed || it.api_key_hint || t('未设置', 'Not set')}
                            </code>
                            {it.has_key && (
                              <button
                                type="button"
                                onClick={() => void toggleReveal('captcha', it.id, it.name)}
                                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/60 cursor-pointer"
                                title={revealed ? t('隐藏密钥', 'Hide') : t('确认查看明文', 'Reveal secret')}
                                aria-label={revealed ? t('隐藏密钥', 'Hide') : t('确认查看明文', 'Reveal secret')}
                              >
                                {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                              </button>
                            )}
                            {revealed && <CopyButton text={revealed} variant="ghost" />}
                          </div>
                        </div>

                        <div className="min-w-0">
                          <div className="flex items-center justify-between text-[10.5px] text-[var(--text-secondary)]">
                            <span>{t('当前余额', 'Balance')}</span>
                            <span className="font-mono text-[10px]">{formatTs(it.last_checked_at, isEn)}</span>
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5">
                            {it.balance !== null && it.balance !== undefined ? (
                              <span className="font-mono text-[13px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                                {it.balance} <span className="text-[11px] font-normal opacity-80">{it.currency}</span>
                              </span>
                            ) : (
                              <span className="text-xs text-[var(--text-secondary)]">{t('尚未查询', 'Not checked')}</span>
                            )}
                          </div>
                        </div>
                      </div>

                      {it.last_error && (
                        <div className="break-words rounded-lg border border-rose-200/80 bg-rose-50/70 px-2.5 py-1.5 text-[11px] text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
                          {it.last_error}
                        </div>
                      )}

                      {it.note && (
                        <div className="truncate text-[11.5px] text-[var(--text-secondary)]">{it.note}</div>
                      )}

                      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5">
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={checking}
                            onClick={() => void handleCheckCaptchaBalance(it)}
                            className="h-7 px-2.5 text-[11.5px]"
                          >
                            {checking ? <Loader2 className="h-3 w-3 animate-spin" /> : <Activity className="h-3 w-3" />}
                            <span>{t('查余额 / 测连通', 'Check Balance')}</span>
                          </Button>
                          {!it.is_default && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => void handleSetDefaultCaptcha(it)}
                              className="h-7 px-2 text-[11.5px]"
                            >
                              <Star className="h-3 w-3" />
                              <span>{t('设为默认', 'Set Default')}</span>
                            </Button>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => openEditCaptcha(it)}
                            className="h-7 px-2"
                            aria-label={t('编辑', 'Edit')}
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void handleDeleteCaptcha(it)}
                            className="h-7 px-2 text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-950/40 dark:hover:text-rose-300"
                            aria-label={t('删除', 'Delete')}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: 外部接口 / 爬虫 API ==================== */}
      {safeTab === 'services' && (
        <div className="anim-view-in flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'crawler', 'search', 'dev', 'sms', 'other'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setServiceCat(cat)}
                  className={filterPillCls(serviceCat === cat)}
                >
                  <span>{serviceCategoryLabel(cat, isEn)}</span>
                  {cat !== 'all' && summary?.services_by_category?.[cat] ? (
                    <span className="font-mono text-[10px] opacity-75">{summary.services_by_category[cat]}</span>
                  ) : null}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <SearchInput
                value={serviceQuery}
                onChange={setServiceQuery}
                placeholder={t('搜接口名 / slug / 域名…', 'Search name, slug, host...')}
                className="w-48 sm:w-56"
              />
              <Button type="button" variant="primary" size="sm" onClick={() => openAddService()}>
                <Plus className="h-3.5 w-3.5" />
                <span>{t('新增接口', 'Add API')}</span>
              </Button>
            </div>
          </div>

          {/* 快捷预设条 */}
          {servicePresets.length > 0 && (
            <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto pb-0.5">
              <span className="shrink-0 text-[11px] text-[var(--text-secondary)]">
                {t('常用预设：', 'Presets:')}
              </span>
              {servicePresets.map((pr) => (
                <button
                  key={pr.id}
                  type="button"
                  onClick={() => openAddService(pr)}
                  className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-2 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] focus:outline-none cursor-pointer"
                >
                  <Plus className="h-2.5 w-2.5 opacity-65" />
                  <span>{pr.name.split(' ')[0]}</span>
                </button>
              ))}
            </div>
          )}

          {filteredServices.length > 0 && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-3 py-1.5 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <Checkbox
                  checked={filteredServices.length > 0 && visibleSelectedServiceIds.length === filteredServices.length}
                  indeterminate={visibleSelectedServiceIds.length > 0 && visibleSelectedServiceIds.length < filteredServices.length}
                  onChange={(chk) =>
                    setSelectedServices(chk ? new Set(filteredServices.map((s) => s.id)) : new Set())
                  }
                  label={
                    visibleSelectedServiceIds.length > 0
                      ? t(`已选 ${visibleSelectedServiceIds.length} / ${filteredServices.length} 个接口`, `${visibleSelectedServiceIds.length} / ${filteredServices.length} selected`)
                      : t(`全选当前 (${filteredServices.length})`, `Select all (${filteredServices.length})`)
                  }
                />
                {typeof summary?.service_keys_total === 'number' && (
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    {t(
                      `多 Key 池总计 ${summary.service_keys_total} 把（可用 ${summary.service_keys_active ?? 0} 把 · 遇 429/402/401 自动切换）`,
                      `${summary.service_keys_total} pooled keys (${summary.service_keys_active ?? 0} active · auto failover on 429/402/401)`
                    )}
                  </span>
                )}
              </div>
              {visibleSelectedServiceIds.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={batchBusy}
                    onClick={() => void handleBatchActionServices('enable', visibleSelectedServiceIds)}
                    className="h-7 px-2 text-[11.5px]"
                  >
                    {t('批量启用', 'Enable')}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={batchBusy}
                    onClick={() => void handleBatchActionServices('disable', visibleSelectedServiceIds)}
                    className="h-7 px-2 text-[11.5px]"
                  >
                    {t('批量停用', 'Disable')}
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    disabled={batchBusy}
                    onClick={() => void handleBatchActionServices('delete', visibleSelectedServiceIds)}
                    className="h-7 px-2 text-[11.5px]"
                  >
                    {t('批量删除', 'Delete')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelectedServices(new Set())}
                    className="h-7 px-2 text-[11.5px]"
                  >
                    {t('取消', 'Clear')}
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto pr-1 [scrollbar-gutter:stable]">
            {filteredServices.length === 0 && !loading ? (
              <EmptyState
                icon={<Plug className="h-5 w-5" />}
                title={t('暂无外部接口凭据', 'No External APIs Stored')}
                description={t(
                  '把 Firecrawl、Jina、Tavily、Exa、GitHub 等常用 API 存进这里，单个接口支持粘贴多把 Key 自动轮换和 429/402/401 故障切换。',
                  'Store crawler, search, and platform APIs with multi-key rotation pools and automatic 429/402/401 failover.'
                )}
                action={
                  <Button type="button" variant="primary" size="sm" onClick={() => openAddService(servicePresets[0])}>
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t('添加第一个外部 API', 'Add First External API')}</span>
                  </Button>
                }
              />
            ) : (
              <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
                {filteredServices.map((it) => {
                  const revealKey = `services:${it.id}`;
                  const revealed = revealedMap[revealKey];
                  const testing = Boolean(checkingIds[it.id]);
                  const tst = serviceTestMap[it.id];
                  const isSel = selectedServices.has(it.id);
                  const kTotal = it.key_count ?? (it.has_secret ? 1 : 0);
                  const kActive = it.active_key_count ?? (it.has_secret ? 1 : 0);
                  const kCooldown = it.cooldown_key_count ?? 0;
                  const kExhausted = it.exhausted_key_count ?? 0;
                  const poolTone: BadgeTone =
                    kTotal === 0 ? 'neutral' : kActive > 0 ? 'emerald' : kCooldown > 0 ? 'amber' : 'rose';
                  return (
                    <Card
                      key={it.id}
                      className={cn(
                        'flex flex-col gap-2.5 p-3.5 transition-colors hover:border-[var(--border-strong)]',
                        isSel && 'border-[var(--accent-border)] ring-1 ring-[var(--accent-border)]/40'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-1 items-start gap-2.5">
                          <div className="pt-0.5">
                            <Checkbox
                              checked={isSel}
                              onChange={(chk) => setSelectedServices((prev) => toggleIdInSet(prev, it.id, chk))}
                              ariaLabel={t(`选择 ${it.name}`, `Select ${it.name}`)}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                                {it.name}
                              </span>
                              <Badge tone={serviceCategoryTone(it.category)}>
                                {serviceCategoryLabel(it.category, isEn)}
                              </Badge>
                              <Badge tone="neutral" className="font-mono text-[10px]">
                                {it.auth_type.toUpperCase()}
                              </Badge>
                              {it.auth_type !== 'none' && (
                                <Badge tone={poolTone} className="font-mono text-[10px]">
                                  {t(`Key池 ${kActive}/${kTotal}`, `Keys ${kActive}/${kTotal}`)}
                                </Badge>
                              )}
                              {kCooldown > 0 && (
                                <Badge tone="amber" className="font-mono text-[10px]">
                                  {t(`冷却 ${kCooldown}`, `CD ${kCooldown}`)}
                                </Badge>
                              )}
                              {kExhausted > 0 && (
                                <Badge tone="rose" className="font-mono text-[10px]">
                                  {t(`失效 ${kExhausted}`, `Dead ${kExhausted}`)}
                                </Badge>
                              )}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              <code className="rounded bg-[var(--bg-mantle)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--accent-text)]">
                                {it.vault_ref}
                              </code>
                              <CopyButton text={it.vault_ref} variant="ghost" className="px-1 py-0.5" />
                              {it.base_url && (
                                <span className="truncate font-mono text-[11px] text-[var(--text-secondary)]">
                                  {it.base_url}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        <ToggleSwitch
                          size="sm"
                          checked={it.enabled}
                          onChange={(v) => void handleToggleServiceEnabled(it, v)}
                          ariaLabel={t('启用开关', 'Enable toggle')}
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-2.5 py-2 text-[11.5px]">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <KeyRound className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                          <code className="truncate font-mono text-[var(--text-primary)]">
                            {revealed || it.secret_hint || t('无密钥', 'No secret')}
                          </code>
                          {it.has_secret && (
                            <button
                              type="button"
                              onClick={() => void toggleReveal('services', it.id, it.name)}
                              className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/60 cursor-pointer"
                              title={revealed ? t('隐藏密钥', 'Hide') : t('确认查看明文', 'Reveal secret')}
                              aria-label={revealed ? t('隐藏密钥', 'Hide') : t('确认查看明文', 'Reveal secret')}
                            >
                              {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                            </button>
                          )}
                          {revealed && <CopyButton text={revealed} variant="ghost" />}
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                          <span>{it.site_scope === '*' ? t('全站通用', 'All sites') : it.site_scope}</span>
                          <span className="font-mono tabular-nums">{t(`调用 ${it.use_count} 次`, `${it.use_count} calls`)}</span>
                        </div>
                      </div>

                      {(it.note || it.tags.length > 0 || tst) && (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[var(--text-secondary)]">
                            {it.tags.map((tg) => (
                              <span
                                key={tg}
                                className="rounded bg-[var(--bg-muted)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)]"
                              >
                                #{tg}
                              </span>
                            ))}
                            {it.note && <span className="truncate">{it.note}</span>}
                          </div>
                          {tst && (
                            <Badge tone={tst.ok ? 'emerald' : 'rose'} className="max-w-[220px] font-mono text-[10.5px]">
                              <span
                                className="truncate"
                                title={tst.ok ? `HTTP ${tst.status_code} · ${tst.latency_ms}ms` : tst.error || `HTTP ${tst.status_code}`}
                              >
                                {tst.ok ? `HTTP ${tst.status_code} · ${tst.latency_ms}ms` : tst.error || `HTTP ${tst.status_code}`}
                              </span>
                            </Badge>
                          )}
                        </div>
                      )}

                      <div className="mt-auto flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {it.auth_type !== 'none' && (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => openKeyPool(it)}
                              className="h-7 px-2.5 text-[11.5px]"
                            >
                              <Layers className="h-3 w-3" />
                              <span>{t(`管理 Key 池 (${kTotal})`, `Key Pool (${kTotal})`)}</span>
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={testing || !it.base_url}
                            onClick={() => void handleTestService(it)}
                            className="h-7 px-2 text-[11.5px]"
                          >
                            {testing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Activity className="h-3 w-3" />}
                            <span>{t('测连通', 'Test')}</span>
                          </Button>
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => openEditService(it)}
                            className="h-7 px-2"
                            aria-label={t('编辑', 'Edit')}
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void handleDeleteService(it)}
                            className="h-7 px-2 text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-950/40 dark:hover:text-rose-300"
                            aria-label={t('删除', 'Delete')}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 3: 主页与链接池 ==================== */}
      {safeTab === 'links' && (
        <div className="anim-view-in flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'github', 'website', 'social', 'invite', 'other'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setLinkCat(cat)}
                  className={filterPillCls(linkCat === cat)}
                >
                  <span>{linkCategoryLabel(cat, isEn)}</span>
                  {cat !== 'all' && summary?.links_by_category?.[cat] ? (
                    <span className="font-mono text-[10px] opacity-75">{summary.links_by_category[cat]}</span>
                  ) : null}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <SearchInput
                value={linkQuery}
                onChange={setLinkQuery}
                placeholder={t('搜链接 / 备注 / 标签…', 'Search links, notes, tags...')}
                className="w-44 sm:w-52"
              />
              <Button type="button" variant="secondary" size="sm" onClick={() => void handlePreviewPickLink()}>
                <Shuffle className="h-3.5 w-3.5" />
                <span>{t('试抽一条', 'Preview Pick')}</span>
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => void handleResetLinkUsage()}>
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{t('重置计数', 'Reset')}</span>
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={openAddLink}>
                <Plus className="h-3.5 w-3.5" />
                <span>{t('单条添加', 'Add')}</span>
              </Button>
              <Button type="button" variant="primary" size="sm" onClick={() => setBatchModalOpen(true)}>
                <Upload className="h-3.5 w-3.5" />
                <span>{t('批量导入', 'Batch Import')}</span>
              </Button>
            </div>
          </div>

          {pickedPreview && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 py-2 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--accent-text)]" />
                <span className="shrink-0 font-medium text-[var(--accent-text)]">
                  {t('下次将优先分配（未扣减次数）：', 'Next scheduled pick (preview only):')}
                </span>
                <code className="truncate font-mono text-[var(--text-primary)]">{pickedPreview.value}</code>
                {pickedPreview.label && (
                  <span className="text-[11px] text-[var(--text-secondary)]">({pickedPreview.label})</span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <CopyButton text={pickedPreview.value} label={t('复制', 'Copy')} />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setPickedPreview(null)}
                  className="h-6 px-2 text-[11px]"
                >
                  {t('收起', 'Dismiss')}
                </Button>
              </div>
            </div>
          )}

          {visibleSelectedLinkIds.length > 0 && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)]/50 px-3 py-1.5 text-xs">
              <span className="font-medium text-[var(--accent-text)]">
                {t(`已选 ${visibleSelectedLinkIds.length} 条链接`, `${visibleSelectedLinkIds.length} links selected`)}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={batchBusy}
                  onClick={() => void handleBatchActionLinks('enable', visibleSelectedLinkIds)}
                  className="h-7 px-2 text-[11.5px]"
                >
                  {t('批量启用', 'Enable')}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={batchBusy}
                  onClick={() => void handleBatchActionLinks('disable', visibleSelectedLinkIds)}
                  className="h-7 px-2 text-[11.5px]"
                >
                  {t('批量停用', 'Disable')}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={batchBusy}
                  onClick={() => void handleBatchActionLinks('reset_usage', visibleSelectedLinkIds)}
                  className="h-7 px-2 text-[11.5px]"
                >
                  {t('重置计数', 'Reset Usage')}
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={batchBusy}
                  onClick={() => void handleBatchActionLinks('delete', visibleSelectedLinkIds)}
                  className="h-7 px-2 text-[11.5px]"
                >
                  {t('批量删除', 'Delete')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedLinks(new Set())}
                  className="h-7 px-2 text-[11.5px]"
                >
                  {t('取消', 'Clear')}
                </Button>
              </div>
            </div>
          )}

          <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {filteredLinks.length === 0 && !loading ? (
              <div className="p-4">
                <EmptyState
                  icon={<Globe className="h-5 w-5" />}
                  title={t('主页与链接池为空', 'Link Pool Is Empty')}
                  description={t(
                    '批量导入你的 GitHub 主页、个人网站、社交主页或邀请码。多个站点可跨站自由复用，同站点自动防撞重复。',
                    'Batch-import GitHub profiles, personal sites, social links, or invite codes. Reused freely across sites while avoiding same-site collisions.'
                  )}
                  action={
                    <Button type="button" variant="primary" size="sm" onClick={() => setBatchModalOpen(true)}>
                      <Upload className="h-3.5 w-3.5" />
                      <span>{t('立即批量导入', 'Batch Import Links')}</span>
                    </Button>
                  }
                />
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-auto [scrollbar-gutter:stable]">
                <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 border-b border-[var(--border-hairline)] bg-[var(--bg-mantle)] text-[11px] font-medium text-[var(--text-secondary)]">
                    <tr>
                      <th className="w-10 px-3 py-2.5">
                        <Checkbox
                          checked={filteredLinks.length > 0 && visibleSelectedLinkIds.length === filteredLinks.length}
                          indeterminate={visibleSelectedLinkIds.length > 0 && visibleSelectedLinkIds.length < filteredLinks.length}
                          onChange={(chk) =>
                            setSelectedLinks(chk ? new Set(filteredLinks.map((l) => l.id)) : new Set())
                          }
                          ariaLabel={t('全选当前链接', 'Select all links')}
                        />
                      </th>
                      <th className="px-3.5 py-2.5">{t('分类', 'Category')}</th>
                      <th className="px-3 py-2.5">{t('链接 / 邀请码', 'URL / Code')}</th>
                      <th className="px-3 py-2.5">{t('备注与标签', 'Label & Tags')}</th>
                      <th className="px-3 py-2.5">{t('适用范围', 'Scope')}</th>
                      <th className="px-3 py-2.5">{t('跨站复用统计', 'Usage')}</th>
                      <th className="px-3 py-2.5 text-center">{t('启用', 'Active')}</th>
                      <th className="px-3.5 py-2.5 text-right">{t('操作', 'Actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {filteredLinks.map((it) => {
                      const isHttp = /^https?:\/\//i.test(it.value);
                      const isSel = selectedLinks.has(it.id);
                      return (
                        <tr
                          key={it.id}
                          className={cn(
                            'transition-colors hover:bg-[var(--bg-muted)]/60',
                            isSel && 'bg-[var(--accent-soft)]/35'
                          )}
                        >
                          <td className="px-3 py-2.5">
                            <Checkbox
                              checked={isSel}
                              onChange={(chk) => setSelectedLinks((prev) => toggleIdInSet(prev, it.id, chk))}
                              ariaLabel={t(`选择 ${it.value}`, `Select ${it.value}`)}
                            />
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <Badge tone={linkCategoryTone(it.category)}>
                              {linkCategoryLabel(it.category, isEn)}
                            </Badge>
                          </td>
                          <td className="max-w-[320px] px-3 py-2.5">
                            <div className="flex items-center gap-1.5">
                              <code className="truncate font-mono text-[11.5px] text-[var(--text-primary)]">
                                {it.value}
                              </code>
                              <CopyButton text={it.value} variant="ghost" className="px-1 py-0.5" />
                              {isHttp && (
                                <a
                                  href={it.value}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/60"
                                  title={t('新窗口打开', 'Open in new tab')}
                                  aria-label={t('新窗口打开', 'Open in new tab')}
                                >
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                            </div>
                          </td>
                          <td className="max-w-[200px] px-3 py-2.5">
                            <div className="flex flex-wrap items-center gap-1">
                              {it.label && (
                                <span className="truncate text-[var(--text-primary)]">{it.label}</span>
                              )}
                              {it.tags.map((tg) => (
                                <span
                                  key={tg}
                                  className="rounded bg-[var(--bg-muted)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)]"
                                >
                                  #{tg}
                                </span>
                              ))}
                              {!it.label && it.tags.length === 0 && (
                                <span className="text-[var(--text-secondary)]">-</span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-[11.5px] text-[var(--text-secondary)]">
                            {it.site_scope === '*' ? t('全站通用', 'All sites') : it.site_scope}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                            {t(`${it.use_count} 次 · ${it.used_sites.length} 站`, `${it.use_count}x · ${it.used_sites.length} sites`)}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <ToggleSwitch
                              size="sm"
                              checked={it.status === 'active'}
                              onChange={(v) => void handleToggleLinkStatus(it, v)}
                              ariaLabel={t('启用该链接', 'Toggle link')}
                            />
                          </td>
                          <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => openEditLink(it)}
                                className="h-7 px-2"
                                aria-label={t('编辑', 'Edit')}
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => void handleDeleteLink(it)}
                                className="h-7 px-2 text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-950/40 dark:hover:text-rose-300"
                                aria-label={t('删除', 'Delete')}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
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
        </div>
      )}

      {/* ==================== TAB 4: 常用资料与凭据 ==================== */}
      {safeTab === 'items' && (
        <div className="anim-view-in flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'text', 'kv', 'account', 'totp'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setItemKind(k)}
                  className={filterPillCls(itemKind === k)}
                >
                  <span>{itemKindLabel(k, isEn)}</span>
                  {k !== 'all' && summary?.items_by_kind?.[k] ? (
                    <span className="font-mono text-[10px] opacity-75">{summary.items_by_kind[k]}</span>
                  ) : null}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <SearchInput
                value={itemQuery}
                onChange={setItemQuery}
                placeholder={t('搜标题 / slug / 内容…', 'Search title, slug, content...')}
                className="w-44 sm:w-52"
              />
              <Button type="button" variant="secondary" size="sm" onClick={() => openAddItem(itemKind)}>
                <Plus className="h-3.5 w-3.5" />
                <span>{t('新增单条', 'Add')}</span>
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => {
                  setItemBatchForm({
                    kind: itemKind === 'all' ? 'account' : itemKind,
                    text: '',
                    allow_agent_read: false,
                    tags: '',
                    site_scope: '*',
                  });
                  setItemBatchModalOpen(true);
                }}
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{t('批量导入', 'Batch Import')}</span>
              </Button>
            </div>
          </div>

          {filteredItems.length > 0 && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-3 py-1.5 text-xs">
              <Checkbox
                checked={filteredItems.length > 0 && visibleSelectedItemIds.length === filteredItems.length}
                indeterminate={visibleSelectedItemIds.length > 0 && visibleSelectedItemIds.length < filteredItems.length}
                onChange={(chk) =>
                  setSelectedItems(chk ? new Set(filteredItems.map((i) => i.id)) : new Set())
                }
                label={
                  visibleSelectedItemIds.length > 0
                    ? t(`已选 ${visibleSelectedItemIds.length} / ${filteredItems.length} 条资料`, `${visibleSelectedItemIds.length} / ${filteredItems.length} selected`)
                    : t(`全选当前 (${filteredItems.length})`, `Select all (${filteredItems.length})`)
                }
              />
              {visibleSelectedItemIds.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={batchBusy}
                    onClick={() => void handleBatchActionItems('enable', visibleSelectedItemIds)}
                    className="h-7 px-2 text-[11.5px]"
                  >
                    {t('批量启用', 'Enable')}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={batchBusy}
                    onClick={() => void handleBatchActionItems('disable', visibleSelectedItemIds)}
                    className="h-7 px-2 text-[11.5px]"
                  >
                    {t('批量停用', 'Disable')}
                  </Button>
                  {visibleSelectedItemsHasAccount && (
                    <>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={batchBusy}
                        onClick={() => void handleBatchActionItems('allow_agent_read', visibleSelectedItemIds)}
                        className="h-7 px-2 text-[11.5px]"
                      >
                        {t('允许 AI 读', 'Allow AI')}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={batchBusy}
                        onClick={() => void handleBatchActionItems('protect_agent_read', visibleSelectedItemIds)}
                        className="h-7 px-2 text-[11.5px]"
                      >
                        {t('设为保护', 'Protect')}
                      </Button>
                    </>
                  )}
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    disabled={batchBusy}
                    onClick={() => void handleBatchActionItems('delete', visibleSelectedItemIds)}
                    className="h-7 px-2 text-[11.5px]"
                  >
                    {t('批量删除', 'Delete')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelectedItems(new Set())}
                    className="h-7 px-2 text-[11.5px]"
                  >
                    {t('取消', 'Clear')}
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto pr-1 [scrollbar-gutter:stable]">
            {filteredItems.length === 0 && !loading ? (
              <EmptyState
                icon={<FileText className="h-5 w-5" />}
                title={t('暂无常用资料与凭据', 'No Reusable Items Yet')}
                description={t(
                  '支持单条添加或批量导入多组账号凭据、2FA 密钥、固定字段与文本模板；AI 按 slug 直取，2FA 仅返回 6 位动态码。',
                  'Store or batch-import accounts, 2FA TOTP seeds, fixed fields, and text templates. 2FA exposes only 6-digit ephemeral codes.'
                )}
                action={
                  <div className="flex items-center gap-2">
                    <Button type="button" variant="secondary" size="sm" onClick={() => openAddItem(itemKind)}>
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t('新增单条', 'Add One')}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        setItemBatchForm({
                          kind: itemKind === 'all' ? 'account' : itemKind,
                          text: '',
                          allow_agent_read: false,
                          tags: '',
                          site_scope: '*',
                        });
                        setItemBatchModalOpen(true);
                      }}
                    >
                      <Upload className="h-3.5 w-3.5" />
                      <span>{t('批量导入', 'Batch Import')}</span>
                    </Button>
                  </div>
                }
              />
            ) : (
              <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
                {filteredItems.map((it) => {
                  const revealKey = `items:${it.id}`;
                  const revealed = revealedMap[revealKey];
                  const isSel = selectedItems.has(it.id);
                  const totpState = totpMap[it.id];
                  const totpRemaining = totpState
                    ? Math.max(0, totpState.remaining - Math.max(0, nowSec - totpState.fetchedAt))
                    : 0;
                  const totpPct = totpState ? Math.max(0, Math.min(100, (totpRemaining / (totpState.period || 30)) * 100)) : 0;

                  return (
                    <Card
                      key={it.id}
                      className={cn(
                        'flex flex-col gap-2.5 p-3.5 transition-colors hover:border-[var(--border-strong)]',
                        isSel && 'border-[var(--accent-border)] ring-1 ring-[var(--accent-border)]/40'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-1 items-start gap-2.5">
                          <div className="pt-0.5">
                            <Checkbox
                              checked={isSel}
                              onChange={(chk) => setSelectedItems((prev) => toggleIdInSet(prev, it.id, chk))}
                              ariaLabel={t(`选择 ${it.title}`, `Select ${it.title}`)}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                                {it.title}
                              </span>
                              <Badge tone={itemKindTone(it.kind)}>{itemKindLabel(it.kind, isEn)}</Badge>
                              {it.kind === 'account' && (
                                <Badge tone={it.allow_agent_read ? 'amber' : 'neutral'}>
                                  <Shield className="h-2.5 w-2.5" />
                                  <span>
                                    {it.allow_agent_read
                                      ? t('Agent 可读', 'Agent Readable')
                                      : t('默认保护', 'Protected')}
                                  </span>
                                </Badge>
                              )}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                              <code className="rounded bg-[var(--bg-mantle)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--accent-text)]">
                                {it.slug}
                              </code>
                              <CopyButton text={it.slug} variant="ghost" className="px-1 py-0.5" />
                              {it.account_or_key && (
                                <span className="truncate font-mono">{it.account_or_key}</span>
                              )}
                            </div>
                          </div>
                        </div>
                        <ToggleSwitch
                          size="sm"
                          checked={it.enabled}
                          onChange={(v) => void handleToggleItemField(it, { enabled: v })}
                          ariaLabel={t('启用开关', 'Enable toggle')}
                        />
                      </div>

                      {/* Kind-specific body */}
                      {(it.kind === 'text' || it.kind === 'kv') && (
                        <div className="flex items-start justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-3 py-2">
                          <div className="line-clamp-3 min-w-0 flex-1 whitespace-pre-wrap break-words font-mono text-[11.5px] text-[var(--text-primary)]">
                            {it.content}
                          </div>
                          <CopyButton text={it.content} variant="ghost" />
                        </div>
                      )}

                      {it.kind === 'account' && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-3 py-2 text-[11.5px]">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <KeyRound className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                            <code className="truncate font-mono text-[var(--text-primary)]">
                              {revealed || it.secret_hint || t('未填密钥', 'No secret')}
                            </code>
                            {it.has_secret && (
                              <button
                                type="button"
                                onClick={() => void toggleReveal('items', it.id, it.title)}
                                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/60 cursor-pointer"
                                title={revealed ? t('隐藏', 'Hide') : t('确认查看明文', 'Reveal secret')}
                                aria-label={revealed ? t('隐藏', 'Hide') : t('确认查看明文', 'Reveal secret')}
                              >
                                {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                              </button>
                            )}
                            {revealed && <CopyButton text={revealed} variant="ghost" />}
                          </div>
                          <ToggleSwitch
                            size="sm"
                            checked={it.allow_agent_read}
                            onChange={(v) => void handleToggleItemField(it, { allow_agent_read: v })}
                            label={t('允许 AI 读取', 'Allow AI Read')}
                          />
                        </div>
                      )}

                      {it.kind === 'totp' && (
                        <div className="flex flex-col gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-3 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={!it.enabled || !totpState?.code}
                                onClick={async () => {
                                  if (!totpState?.code) return;
                                  const ok = await copyText(totpState.code);
                                  if (ok) push(t(`已复制 2FA 动态码 ${totpState.code}`, `Copied ${totpState.code}`), 'success');
                                }}
                                className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 font-mono text-lg font-bold tracking-wider tabular-nums text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)] focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/60 disabled:opacity-50 cursor-pointer"
                                title={t('点击复制 6 位动态码', 'Click to copy 6-digit code')}
                                aria-label={t('点击复制 6 位动态码', 'Click to copy 6-digit code')}
                              >
                                <span>{it.enabled && totpState ? formatTotpDisplay(totpState.code) : '--- ---'}</span>
                                <Copy className="h-3.5 w-3.5 opacity-55" />
                              </button>
                              <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                                <Clock className="h-3 w-3" />
                                {it.enabled && totpState ? `${totpRemaining}s` : it.enabled ? '--' : t('已停用', 'Disabled')}
                              </span>
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={!it.enabled}
                                onClick={() => void fetchTotpCode(it.id, true)}
                                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/60 disabled:pointer-events-none disabled:opacity-40 cursor-pointer"
                                title={t('刷新口令', 'Refresh code')}
                                aria-label={t('刷新口令', 'Refresh code')}
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void toggleReveal('items', it.id, it.title)}
                                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/60 cursor-pointer"
                                title={revealed ? t('隐藏 Base32 密钥', 'Hide seed') : t('查看原始 Base32 密钥', 'Reveal Base32 seed')}
                                aria-label={revealed ? t('隐藏 Base32 密钥', 'Hide seed') : t('查看原始 Base32 密钥', 'Reveal Base32 seed')}
                              >
                                {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                              </button>
                            </div>
                          </div>
                          <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--bg-muted)]">
                            <div
                              className={cn(
                                'h-full rounded-full transition-[width] duration-700 ease-linear',
                                totpRemaining <= 5 ? 'bg-amber-500' : 'bg-emerald-500'
                              )}
                              style={{ width: `${it.enabled ? totpPct : 0}%` }}
                            />
                          </div>
                          {revealed && (
                            <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                              <code className="truncate font-mono text-[var(--text-secondary)]">Base32: {revealed}</code>
                              <CopyButton text={revealed} variant="ghost" />
                            </div>
                          )}
                        </div>
                      )}

                      <div className="mt-auto flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2 text-[11px] text-[var(--text-secondary)]">
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 overflow-hidden">
                          <span className="truncate">{it.site_scope === '*' ? t('全站通用', 'All sites') : it.site_scope}</span>
                          <span className="shrink-0 font-mono tabular-nums">{t(`读取 ${it.use_count} 次`, `${it.use_count} reads`)}</span>
                          {it.tags.slice(0, 3).map((tg) => (
                            <span key={tg} className="shrink-0 rounded bg-[var(--bg-muted)] px-1.5 py-0.5 text-[10px]">
                              #{tg}
                            </span>
                          ))}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => openEditItem(it)}
                            className="h-7 px-2"
                            aria-label={t('编辑', 'Edit')}
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void handleDeleteItem(it)}
                            className="h-7 px-2 text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-950/40 dark:hover:text-rose-300"
                            aria-label={t('删除', 'Delete')}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== MODAL 1: 验证服务 ==================== */}
      <Modal
        open={capModalOpen}
        onClose={() => closeCapModal()}
        title={capForm.id ? t('编辑验证服务', 'Edit Verification Provider') : t('新增验证服务', 'Add Verification Provider')}
        subtitle={t('密钥使用本机 DPAPI 加密存储，列表与日志全程脱敏', 'Keys are encrypted locally via DPAPI and never shown in plain text')}
        footer={
          <>
            <Button type="button" variant="secondary" size="sm" disabled={capSaving} onClick={() => closeCapModal()}>
              {t('取消', 'Cancel')}
            </Button>
            <Button type="button" variant="primary" size="sm" disabled={capSaving} onClick={() => void handleSaveCaptcha()}>
              {capSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{t('保存', 'Save')}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL_CLS}>{t('服务商类型', 'Provider')}</label>
              <SelectMenu
                value={capForm.provider}
                onChange={(prov) => {
                  const pr = captchaPresets.find((p) => p.provider === prov);
                  setCapForm((prev) => ({
                    ...prev,
                    provider: prov,
                    name: prev.id ? prev.name : prov === 'custom' ? '' : pr?.label || CAPTCHA_DEFAULT_LABELS[prov] || '',
                    api_base: prov === 'custom' ? '' : pr?.default_base || CAPTCHA_DEFAULT_BASES[prov] || '',
                  }));
                }}
                options={[
                  { value: 'yescaptcha', label: 'YesCaptcha' },
                  { value: '2captcha', label: '2Captcha' },
                  { value: 'capsolver', label: 'CapSolver' },
                  { value: 'custom', label: t('自定义验证服务', 'Custom HTTPS') },
                ]}
                className="w-full"
              />
            </div>
            <div>
              <label className={LABEL_CLS}>{t('显示名称', 'Display Name')}</label>
              <input
                type="text"
                value={capForm.name}
                onChange={(e) => setCapForm((p) => ({ ...p, name: e.target.value }))}
                placeholder={t('YesCaptcha 主号', 'YesCaptcha Primary')}
                className={INPUT_CLS}
              />
            </div>
          </div>

          <div>
            <label className={LABEL_CLS}>{t('HTTPS 接口地址', 'HTTPS API Base URL')}</label>
            <input
              type="text"
              value={capForm.api_base}
              onChange={(e) => setCapForm((p) => ({ ...p, api_base: e.target.value }))}
              placeholder="https://api.yescaptcha.com"
              className={cn(INPUT_CLS, 'font-mono')}
            />
          </div>

          <div>
            <label className={LABEL_CLS}>
              {capForm.id
                ? t('API Key / clientKey（留空则保持原加密密钥不变）', 'API Key (leave blank to keep existing)')
                : 'API Key / clientKey'}
            </label>
            <input
              type="password"
              autoComplete="new-password"
              value={capForm.api_key}
              onChange={(e) => setCapForm((p) => ({ ...p, api_key: e.target.value }))}
              placeholder={capForm.id ? t('留空保持不变', 'Unchanged if empty') : t('粘贴服务商 API Key', 'Paste API key')}
              className={cn(INPUT_CLS, 'font-mono')}
            />
          </div>

          <div>
            <label className={LABEL_CLS}>{t('备注说明', 'Note')}</label>
            <input
              type="text"
              value={capForm.note}
              onChange={(e) => setCapForm((p) => ({ ...p, note: e.target.value }))}
              placeholder={t('例如：主账户、点数充足、用于特定场景', 'Optional usage note')}
              className={INPUT_CLS}
            />
          </div>

          <div className="flex flex-wrap items-center gap-5 pt-1">
            <ToggleSwitch
              size="sm"
              checked={capForm.enabled}
              onChange={(v) => setCapForm((p) => ({ ...p, enabled: v }))}
              label={t('启用该服务', 'Enabled')}
            />
            <ToggleSwitch
              size="sm"
              checked={capForm.is_default}
              onChange={(v) => setCapForm((p) => ({ ...p, is_default: v }))}
              label={t('设为默认验证服务', 'Set as default')}
            />
          </div>
        </div>
      </Modal>

      {/* ==================== MODAL 2: 外部接口 ==================== */}
      <Modal
        open={svcModalOpen}
        onClose={() => closeSvcModal()}
        title={svcForm.id ? t('编辑外部接口', 'Edit External Service') : t('新增外部接口', 'Add External Service')}
        subtitle={t('AI 会话调用时仅在本地执行层同源注入密钥，不向模型泄露明文', 'Secrets are injected strictly on same-origin requests at execution time')}
        maxWidth="max-w-xl"
        footer={
          <>
            <Button type="button" variant="secondary" size="sm" disabled={svcSaving} onClick={() => closeSvcModal()}>
              {t('取消', 'Cancel')}
            </Button>
            <Button type="button" variant="primary" size="sm" disabled={svcSaving} onClick={() => void handleSaveService()}>
              {svcSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{t('保存', 'Save')}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL_CLS}>{t('接口名称', 'Service Name')}</label>
              <input
                type="text"
                value={svcForm.name}
                onChange={(e) => setSvcForm((p) => ({ ...p, name: e.target.value }))}
                placeholder={t('Firecrawl 网页抓取', 'Firecrawl Web Scraper')}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>{t('引用代号 (slug)', 'Reference Slug')}</label>
              <input
                type="text"
                value={svcForm.slug}
                onChange={(e) => setSvcForm((p) => ({ ...p, slug: e.target.value }))}
                placeholder="firecrawl"
                className={cn(INPUT_CLS, 'font-mono')}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className={LABEL_CLS}>{t('分类板块', 'Category')}</label>
              <SelectMenu
                value={svcForm.category}
                onChange={(v) => setSvcForm((p) => ({ ...p, category: v }))}
                options={[
                  { value: 'crawler', label: serviceCategoryLabel('crawler', isEn) },
                  { value: 'search', label: serviceCategoryLabel('search', isEn) },
                  { value: 'dev', label: serviceCategoryLabel('dev', isEn) },
                  { value: 'sms', label: serviceCategoryLabel('sms', isEn) },
                  { value: 'other', label: serviceCategoryLabel('other', isEn) },
                ]}
                className="w-full"
              />
            </div>
            <div>
              <label className={LABEL_CLS}>{t('鉴权方式', 'Auth Type')}</label>
              <SelectMenu
                value={svcForm.auth_type}
                onChange={(v) =>
                  setSvcForm((p) => ({
                    ...p,
                    auth_type: v,
                    secret: v === 'none' ? '' : p.secret,
                    auth_param:
                      v === 'bearer' || v === 'basic'
                        ? 'Authorization'
                        : v === 'header'
                          ? 'x-api-key'
                          : v === 'query'
                            ? 'api_key'
                            : '',
                  }))
                }
                options={[
                  { value: 'bearer', label: 'Bearer Token' },
                  { value: 'header', label: t('自定义请求头', 'Custom Header') },
                  { value: 'query', label: t('URL 查询参数', 'Query Param') },
                  { value: 'basic', label: 'Basic Auth' },
                  { value: 'none', label: t('无需鉴权', 'None') },
                ]}
                className="w-full"
              />
            </div>
            <div>
              <label className={LABEL_CLS}>{t('鉴权头 / 参数名', 'Header / Param')}</label>
              <input
                type="text"
                value={svcForm.auth_param}
                onChange={(e) => setSvcForm((p) => ({ ...p, auth_param: e.target.value }))}
                disabled={svcForm.auth_type === 'none'}
                placeholder="Authorization"
                className={cn(INPUT_CLS, 'font-mono disabled:opacity-50')}
              />
            </div>
          </div>

          <div>
            <label className={LABEL_CLS}>{t('Base URL (仅支持 https://)', 'HTTPS Base URL')}</label>
            <input
              type="text"
              value={svcForm.base_url}
              onChange={(e) => setSvcForm((p) => ({ ...p, base_url: e.target.value }))}
              placeholder="https://api.firecrawl.dev/v1"
              className={cn(INPUT_CLS, 'font-mono')}
            />
          </div>

          <div>
            <label className={LABEL_CLS}>
              {svcForm.id
                ? t('追加 API Key / Token（留空保持现有 Key 池不变；支持每行一把批量追加）', 'Append API Key(s) (leave blank to keep existing pool; one per line supported)')
                : t('API Key / Token（支持单把或每行一把批量粘贴入池，可带 Key | 备注）', 'API Key(s) (single or multi-line batch pool, optional "key | label")')}
            </label>
            <textarea
              key={`svc-sec-${secretResetSeq}`}
              rows={3}
              autoComplete="off"
              spellCheck={false}
              disabled={svcForm.auth_type === 'none'}
              value={svcForm.secret}
              onChange={(e) => setSvcForm((p) => ({ ...p, secret: e.target.value }))}
              placeholder={
                svcForm.auth_type === 'none'
                  ? t('当前无需鉴权', 'No auth required')
                  : svcForm.id
                    ? t('留空保持不变；也可直接粘贴多把新 Key 追加到轮换池', 'Leave blank to keep existing keys, or paste new keys (one per line) to append')
                    : t('fc-key-1 | 主力\nfc-key-2 | 备用（粘贴多行自动建多 Key 轮换池）', 'fc-key-1 | Primary\nfc-key-2 | Backup (multi-line creates a rotation pool)')
              }
              className={cn(INPUT_CLS, 'font-mono leading-relaxed disabled:opacity-50')}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL_CLS}>{t('标签（逗号分隔）', 'Tags (comma-separated)')}</label>
              <input
                type="text"
                value={svcForm.tags}
                onChange={(e) => setSvcForm((p) => ({ ...p, tags: e.target.value }))}
                placeholder="crawl, markdown"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>{t('适用站点 (* 表示全站通用)', 'Site Scope (* = all sites)')}</label>
              <input
                type="text"
                value={svcForm.site_scope}
                onChange={(e) => setSvcForm((p) => ({ ...p, site_scope: e.target.value }))}
                placeholder="*"
                className={cn(INPUT_CLS, 'font-mono')}
              />
            </div>
          </div>

          <div>
            <label className={LABEL_CLS}>{t('调用提示 / 备注（AI 会话可见）', 'Usage Note (visible to Agent)')}</label>
            <input
              type="text"
              value={svcForm.note}
              onChange={(e) => setSvcForm((p) => ({ ...p, note: e.target.value }))}
              placeholder='POST /scrape {"url": "..."}'
              className={INPUT_CLS}
            />
          </div>

          <ToggleSwitch
            size="sm"
            checked={svcForm.enabled}
            onChange={(v) => setSvcForm((p) => ({ ...p, enabled: v }))}
            label={t('启用该接口（允许 AI 会话按同源规则调用）', 'Enabled for Agent invocation')}
          />
        </div>
      </Modal>

      {/* ==================== MODAL 3A: 单条链接 ==================== */}
      <Modal
        open={linkModalOpen}
        onClose={closeLinkModal}
        title={linkForm.id ? t('编辑链接条目', 'Edit Link Entry') : t('添加主页 / 链接', 'Add Link Entry')}
        footer={
          <>
            <Button type="button" variant="secondary" size="sm" disabled={linkSaving} onClick={closeLinkModal}>
              {t('取消', 'Cancel')}
            </Button>
            <Button type="button" variant="primary" size="sm" disabled={linkSaving} onClick={() => void handleSaveLink()}>
              {linkSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{t('保存', 'Save')}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL_CLS}>{t('分类', 'Category')}</label>
              <SelectMenu
                value={linkForm.category}
                onChange={(v) => setLinkForm((p) => ({ ...p, category: v }))}
                options={[
                  { value: 'github', label: linkCategoryLabel('github', isEn) },
                  { value: 'website', label: linkCategoryLabel('website', isEn) },
                  { value: 'social', label: linkCategoryLabel('social', isEn) },
                  { value: 'invite', label: linkCategoryLabel('invite', isEn) },
                  { value: 'other', label: linkCategoryLabel('other', isEn) },
                ]}
                className="w-full"
              />
            </div>
            <div>
              <label className={LABEL_CLS}>{t('备注名称', 'Label')}</label>
              <input
                type="text"
                value={linkForm.label}
                onChange={(e) => setLinkForm((p) => ({ ...p, label: e.target.value }))}
                placeholder={t('例如：主开发号 / 个人博客', 'Optional short label')}
                className={INPUT_CLS}
              />
            </div>
          </div>

          <div>
            <label className={LABEL_CLS}>{t('链接地址或邀请码', 'URL or Invite Code')}</label>
            <input
              type="text"
              value={linkForm.value}
              onChange={(e) => setLinkForm((p) => ({ ...p, value: e.target.value }))}
              placeholder="https://github.com/your-handle"
              className={cn(INPUT_CLS, 'font-mono')}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL_CLS}>{t('标签（逗号分隔）', 'Tags')}</label>
              <input
                type="text"
                value={linkForm.tags}
                onChange={(e) => setLinkForm((p) => ({ ...p, tags: e.target.value }))}
                placeholder="dev, ai"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>{t('适用范围 (* 全站通用)', 'Site Scope')}</label>
              <input
                type="text"
                value={linkForm.site_scope}
                onChange={(e) => setLinkForm((p) => ({ ...p, site_scope: e.target.value }))}
                placeholder="*"
                className={cn(INPUT_CLS, 'font-mono')}
              />
            </div>
          </div>
        </div>
      </Modal>

      {/* ==================== MODAL 3B: 批量导入链接 ==================== */}
      <Modal
        open={batchModalOpen}
        onClose={() => closeBatchModal()}
        title={t('批量导入主页与链接池', 'Batch Import Link Pool')}
        subtitle={t('支持每行一条链接或邀请码，也支持「链接 | 备注」或「链接----备注」格式，自动去重', 'One item per line (supports "url | label" or "url----label"), auto-deduplicated')}
        maxWidth="max-w-xl"
        footer={
          <>
            <Button type="button" variant="secondary" size="sm" disabled={batchSaving} onClick={() => closeBatchModal()}>
              {t('取消', 'Cancel')}
            </Button>
            <Button type="button" variant="primary" size="sm" disabled={batchSaving} onClick={() => void handleBatchImportLinks()}>
              {batchSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{t('开始导入', 'Import')}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className={LABEL_CLS}>{t('归类方式', 'Category')}</label>
              <SelectMenu
                value={batchForm.category}
                onChange={(v) => setBatchForm((p) => ({ ...p, category: v }))}
                options={[
                  { value: 'auto', label: t('自动识别分类', 'Auto-detect') },
                  { value: 'github', label: linkCategoryLabel('github', isEn) },
                  { value: 'website', label: linkCategoryLabel('website', isEn) },
                  { value: 'social', label: linkCategoryLabel('social', isEn) },
                  { value: 'invite', label: linkCategoryLabel('invite', isEn) },
                  { value: 'other', label: linkCategoryLabel('other', isEn) },
                ]}
                className="w-full"
              />
            </div>
            <div>
              <label className={LABEL_CLS}>{t('统一标签', 'Tags')}</label>
              <input
                type="text"
                value={batchForm.tags}
                onChange={(e) => setBatchForm((p) => ({ ...p, tags: e.target.value }))}
                placeholder="dev, active"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>{t('适用范围', 'Site Scope')}</label>
              <input
                type="text"
                value={batchForm.site_scope}
                onChange={(e) => setBatchForm((p) => ({ ...p, site_scope: e.target.value }))}
                placeholder="*"
                className={cn(INPUT_CLS, 'font-mono')}
              />
            </div>
          </div>

          <div>
            <label className={LABEL_CLS}>{t('批量内容（每行一条，# 开头忽略）', 'Entries (one per line)')}</label>
            <textarea
              rows={8}
              value={batchForm.text}
              onChange={(e) => setBatchForm((p) => ({ ...p, text: e.target.value }))}
              placeholder={t(
                'https://github.com/alice-dev | 主号\nhttps://github.com/bob-ops | 备用号\nhttps://alice.example.dev | 个人站\nhttps://x.com/alice_ai\nBETA-INVITE-2026 | 内测邀请码',
                'https://github.com/alice-dev | Primary\nhttps://github.com/bob-ops | Backup\nhttps://alice.example.dev | Website\nhttps://x.com/alice_ai\nBETA-INVITE-2026 | Invite Code'
              )}
              className={cn(INPUT_CLS, 'font-mono leading-relaxed')}
            />
          </div>
        </div>
      </Modal>

      {/* ==================== MODAL 4: 常用资料 ==================== */}
      <Modal
        open={itemModalOpen}
        onClose={() => closeItemModal()}
        title={itemForm.id ? t('编辑常用资料', 'Edit Reusable Item') : t('新增常用资料', 'Add Reusable Item')}
        maxWidth="max-w-lg"
        footer={
          <>
            <Button type="button" variant="secondary" size="sm" disabled={itemSaving} onClick={() => closeItemModal()}>
              {t('取消', 'Cancel')}
            </Button>
            <Button type="button" variant="primary" size="sm" disabled={itemSaving} onClick={() => void handleSaveItem()}>
              {itemSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{t('保存', 'Save')}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL_CLS}>{t('资料类型', 'Kind')}</label>
              <SelectMenu
                value={itemForm.kind}
                onChange={(v) => setItemForm((p) => ({ ...p, kind: v, secret: '' }))}
                options={[
                  { value: 'text', label: itemKindLabel('text', isEn) },
                  { value: 'kv', label: itemKindLabel('kv', isEn) },
                  { value: 'account', label: itemKindLabel('account', isEn) },
                  { value: 'totp', label: itemKindLabel('totp', isEn) },
                ]}
                className="w-full"
              />
            </div>
            <div>
              <label className={LABEL_CLS}>{t('引用代号 (slug)', 'Slug')}</label>
              <input
                type="text"
                value={itemForm.slug}
                onChange={(e) => setItemForm((p) => ({ ...p, slug: e.target.value }))}
                placeholder="dev_bio"
                className={cn(INPUT_CLS, 'font-mono')}
              />
            </div>
          </div>

          <div>
            <label className={LABEL_CLS}>{t('标题', 'Title')}</label>
            <input
              type="text"
              value={itemForm.title}
              onChange={(e) => setItemForm((p) => ({ ...p, title: e.target.value }))}
              placeholder={
                itemForm.kind === 'totp'
                  ? t('例如：GitHub 主号 2FA', 'e.g. GitHub Primary 2FA')
                  : t('例如：通用英文开发者简介', 'e.g. Standard Developer Bio')
              }
              className={INPUT_CLS}
            />
          </div>

          {itemForm.kind !== 'text' && (
            <div>
              <label className={LABEL_CLS}>
                {itemForm.kind === 'kv'
                  ? t('字段名 (Key)', 'Field Key')
                  : t('关联账号 / 邮箱 / 标识', 'Account / Identifier')}
              </label>
              <input
                type="text"
                value={itemForm.account_or_key}
                onChange={(e) => setItemForm((p) => ({ ...p, account_or_key: e.target.value }))}
                placeholder={itemForm.kind === 'kv' ? 'company_name' : 'dev@example.com'}
                className={cn(INPUT_CLS, 'font-mono')}
              />
            </div>
          )}

          {(itemForm.kind === 'text' || itemForm.kind === 'kv') && (
            <div>
              <label className={LABEL_CLS}>{t('内容正文', 'Content')}</label>
              <textarea
                rows={4}
                value={itemForm.content}
                onChange={(e) => setItemForm((p) => ({ ...p, content: e.target.value }))}
                placeholder={t('输入可跨站复用的正文内容或字段值', 'Reusable text or field value')}
                className={cn(INPUT_CLS, 'leading-relaxed')}
              />
            </div>
          )}

          {(itemForm.kind === 'account' || itemForm.kind === 'totp') && (
            <div>
              <label className={LABEL_CLS}>
                {itemForm.kind === 'totp'
                  ? itemForm.id
                    ? t('Base32 密钥或 otpauth://（留空保持不变）', 'Base32 Seed or otpauth:// (blank = keep)')
                    : t('Base32 密钥或 otpauth:// 链接', 'Base32 Seed or otpauth:// URI')
                  : itemForm.id
                    ? t('密码 / Cookie / Token（留空保持不变）', 'Secret / Password / Cookie (blank = keep)')
                    : t('密码 / Cookie / Token（DPAPI 加密存储）', 'Secret / Password / Cookie (DPAPI encrypted)')}
              </label>
              <input
                type="password"
                autoComplete="new-password"
                value={itemForm.secret}
                onChange={(e) => setItemForm((p) => ({ ...p, secret: e.target.value }))}
                placeholder={itemForm.kind === 'totp' ? 'JBSWY3DPEHPK3PXP' : t('粘贴密钥或密码', 'Paste secret')}
                className={cn(INPUT_CLS, 'font-mono')}
              />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL_CLS}>{t('标签（逗号分隔）', 'Tags')}</label>
              <input
                type="text"
                value={itemForm.tags}
                onChange={(e) => setItemForm((p) => ({ ...p, tags: e.target.value }))}
                placeholder="bio, profile"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>{t('适用范围 (* 全站通用)', 'Site Scope')}</label>
              <input
                type="text"
                value={itemForm.site_scope}
                onChange={(e) => setItemForm((p) => ({ ...p, site_scope: e.target.value }))}
                placeholder="*"
                className={cn(INPUT_CLS, 'font-mono')}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 pt-1">
            <ToggleSwitch
              size="sm"
              checked={itemForm.enabled}
              onChange={(v) => setItemForm((p) => ({ ...p, enabled: v }))}
              label={t('启用该资料', 'Enabled')}
            />
            {itemForm.kind === 'account' && (
              <ToggleSwitch
                size="sm"
                checked={itemForm.allow_agent_read}
                onChange={(v) => setItemForm((p) => ({ ...p, allow_agent_read: v }))}
                label={t('允许 AI 会话直接读取该凭据明文', 'Allow Agent to read plaintext secret')}
              />
            )}
          </div>
        </div>
      </Modal>

      {/* ==================== MODAL 1B: 批量导入验证服务 Key ==================== */}
      <Modal
        open={capBatchModalOpen}
        onClose={() => closeCapBatchModal()}
        title={t('批量导入验证服务 Key', 'Batch Import Verification Keys')}
        subtitle={t('支持每行一把 Key 或「Key | 备注 / Key----备注」，按指纹自动去重并 DPAPI 加密', 'One key per line ("key | label" or "key----label"), auto-deduplicated and encrypted')}
        maxWidth="max-w-xl"
        footer={
          <>
            <Button type="button" variant="secondary" size="sm" disabled={capBatchSaving} onClick={() => closeCapBatchModal()}>
              {t('取消', 'Cancel')}
            </Button>
            <Button type="button" variant="primary" size="sm" disabled={capBatchSaving} onClick={() => void handleBatchImportCaptcha()}>
              {capBatchSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{t('开始批量导入', 'Import Keys')}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL_CLS}>{t('服务商类型', 'Provider')}</label>
              <SelectMenu
                value={capBatchForm.provider}
                onChange={(prov) => {
                  const pr = captchaPresets.find((p) => p.provider === prov);
                  setCapBatchForm((p) => ({
                    ...p,
                    provider: prov,
                    api_base: prov === 'custom' ? '' : pr?.default_base || CAPTCHA_DEFAULT_BASES[prov] || '',
                    name_prefix: prov === 'custom' ? '' : pr?.label || CAPTCHA_DEFAULT_LABELS[prov] || '',
                  }));
                }}
                options={[
                  { value: 'yescaptcha', label: 'YesCaptcha' },
                  { value: '2captcha', label: '2Captcha' },
                  { value: 'capsolver', label: 'CapSolver' },
                  { value: 'custom', label: t('自定义验证服务', 'Custom HTTPS') },
                ]}
                className="w-full"
              />
            </div>
            <div>
              <label className={LABEL_CLS}>{t('默认命名前缀', 'Name Prefix')}</label>
              <input
                type="text"
                value={capBatchForm.name_prefix}
                onChange={(e) => setCapBatchForm((p) => ({ ...p, name_prefix: e.target.value }))}
                placeholder="YesCaptcha"
                className={INPUT_CLS}
              />
            </div>
          </div>

          <div>
            <label className={LABEL_CLS}>{t('HTTPS 接口地址', 'HTTPS API Base URL')}</label>
            <input
              type="text"
              value={capBatchForm.api_base}
              onChange={(e) => setCapBatchForm((p) => ({ ...p, api_base: e.target.value }))}
              placeholder="https://api.yescaptcha.com"
              className={cn(INPUT_CLS, 'font-mono')}
            />
          </div>

          <div>
            <label className={LABEL_CLS}>{t('API Key 列表（每行一把，# 开头忽略）', 'API Keys (one per line)')}</label>
            <textarea
              key={`cap-batch-${secretResetSeq}`}
              rows={7}
              autoComplete="off"
              spellCheck={false}
              value={capBatchForm.text}
              onChange={(e) => setCapBatchForm((p) => ({ ...p, text: e.target.value }))}
              placeholder={t(
                'yc_client_key_001 | 主力号1\nyc_client_key_002----备用号2\nyc_client_key_003',
                'yc_client_key_001 | Account 1\nyc_client_key_002----Backup 2\nyc_client_key_003'
              )}
              className={cn(INPUT_CLS, 'font-mono leading-relaxed')}
            />
          </div>

          <ToggleSwitch
            size="sm"
            checked={capBatchForm.enabled}
            onChange={(v) => setCapBatchForm((p) => ({ ...p, enabled: v }))}
            label={t('导入后立即启用', 'Enable imported keys immediately')}
          />
        </div>
      </Modal>

      {/* ==================== MODAL 2B: 外部接口多 Key 轮换池管理 ==================== */}
      <Modal
        open={Boolean(activeKeyPoolService)}
        onClose={() => closeKeyPoolModal()}
        title={
          activeKeyPoolService
            ? t(`管理 Key 池 · ${activeKeyPoolService.name}`, `Key Pool · ${activeKeyPoolService.name}`)
            : t('管理 Key 池', 'Key Pool')
        }
        subtitle={
          activeKeyPoolService
            ? t(
                `${activeKeyPoolService.vault_ref} · 共 ${activeKeyPoolService.key_count ?? keyPoolItems.length} 把，可用 ${activeKeyPoolService.active_key_count ?? 0} 把 · 遇 429 自动冷却 120s、401/402 自动切下一把`,
                `${activeKeyPoolService.vault_ref} · ${activeKeyPoolService.active_key_count ?? 0}/${activeKeyPoolService.key_count ?? keyPoolItems.length} active · Auto failover on 429/402/401`
              )
            : undefined
        }
        maxWidth="max-w-3xl"
        footer={
          <Button type="button" variant="secondary" size="sm" disabled={keyPoolAnyBusy} onClick={() => closeKeyPoolModal()}>
            {t('关闭', 'Close')}
          </Button>
        }
      >
        {activeKeyPoolService && (
          <div className="space-y-3">
            {/* 批量追加 Key 输入区 */}
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] p-3">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="text-[11.5px] font-medium text-[var(--text-primary)]">
                  {t('批量追加 Key 到轮换池', 'Batch Append Keys to Pool')}
                </label>
                <span className="text-[11px] text-[var(--text-secondary)]">
                  {t('支持 Key | 备注 或 Key----备注，按指纹自动去重', 'Supports "key | label" or "key----label", auto-deduplicated')}
                </span>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <textarea
                  key={`kp-import-${secretResetSeq}`}
                  rows={3}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={keyPoolAnyBusy}
                  value={keyPoolImportText}
                  onChange={(e) => setKeyPoolImportText(e.target.value)}
                  placeholder={t('每行粘贴一把 Key，支持一次导入数十至数百把…', 'Paste one key per line...')}
                  className={cn(INPUT_CLS, 'flex-1 font-mono leading-relaxed disabled:opacity-50')}
                />
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={keyPoolAnyBusy || !keyPoolImportText.trim()}
                  onClick={() => void handleImportServiceKeys()}
                  className="shrink-0"
                >
                  {keyPoolImporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                  <span>{t('批量入池', 'Import')}</span>
                </Button>
              </div>
            </div>

            {/* 池内批量运维工具条 */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Checkbox
                checked={keyPoolItems.length > 0 && visibleSelectedKeyPoolIds.length === keyPoolItems.length}
                indeterminate={visibleSelectedKeyPoolIds.length > 0 && visibleSelectedKeyPoolIds.length < keyPoolItems.length}
                onChange={(chk) =>
                  setKeyPoolSelected(chk ? new Set(keyPoolItems.map((k) => k.id)) : new Set())
                }
                label={
                  visibleSelectedKeyPoolIds.length > 0
                    ? t(`已选 ${visibleSelectedKeyPoolIds.length} / ${keyPoolItems.length} 把`, `${visibleSelectedKeyPoolIds.length} / ${keyPoolItems.length} selected`)
                    : t(`全选 (${keyPoolItems.length})`, `Select all (${keyPoolItems.length})`)
                }
              />
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={keyPoolAnyBusy || keyPoolItems.length === 0 || !activeKeyPoolService.base_url}
                  onClick={() => void handleBatchTestServiceKeys(visibleSelectedKeyPoolIds)}
                  className="h-7 px-2.5 text-[11.5px]"
                >
                  {keyPoolTesting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Activity className="h-3 w-3" />}
                  <span>
                    {visibleSelectedKeyPoolIds.length > 30
                      ? t('批量测活 (前30)', 'Test (First 30)')
                      : visibleSelectedKeyPoolIds.length > 0
                        ? t(`批量测活 (${visibleSelectedKeyPoolIds.length})`, `Test (${visibleSelectedKeyPoolIds.length})`)
                        : t('批量测活', 'Test Pool')}
                  </span>
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={keyPoolAnyBusy || keyPoolItems.length === 0}
                  onClick={() => void handleBatchActionServiceKeys('reset_status', visibleSelectedKeyPoolIds)}
                  className="h-7 px-2 text-[11.5px]"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>
                    {visibleSelectedKeyPoolIds.length > 0
                      ? t(`重置冷却 (${visibleSelectedKeyPoolIds.length})`, `Reset (${visibleSelectedKeyPoolIds.length})`)
                      : t('重置冷却/恢复', 'Reset Status')}
                  </span>
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={keyPoolAnyBusy || keyPoolItems.length === 0}
                  onClick={() => void handleBatchActionServiceKeys('prune_dead', visibleSelectedKeyPoolIds)}
                  className="h-7 px-2 text-[11.5px]"
                >
                  {visibleSelectedKeyPoolIds.length > 0
                    ? t(`清理失效 (${visibleSelectedKeyPoolIds.length})`, `Prune (${visibleSelectedKeyPoolIds.length})`)
                    : t('清理失效 Key', 'Prune Dead')}
                </Button>
                {visibleSelectedKeyPoolIds.length > 0 && (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={keyPoolAnyBusy}
                      onClick={() => void handleBatchActionServiceKeys('enable', visibleSelectedKeyPoolIds)}
                      className="h-7 px-2 text-[11.5px]"
                    >
                      {t('启用', 'Enable')}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={keyPoolAnyBusy}
                      onClick={() => void handleBatchActionServiceKeys('disable', visibleSelectedKeyPoolIds)}
                      className="h-7 px-2 text-[11.5px]"
                    >
                      {t('停用', 'Disable')}
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      disabled={keyPoolAnyBusy}
                      onClick={() => void handleBatchActionServiceKeys('delete', visibleSelectedKeyPoolIds)}
                      className="h-7 px-2 text-[11.5px]"
                    >
                      {t('删除', 'Delete')}
                    </Button>
                  </>
                )}
              </div>
            </div>

            {/* Key 列表 */}
            <div className="max-h-[320px] overflow-auto rounded-lg border border-[var(--border-hairline)] [scrollbar-gutter:stable]">
              {keyPoolLoading ? (
                <div className="flex items-center justify-center gap-2 py-10 text-xs text-[var(--text-secondary)]">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>{t('正在加载 Key 池…', 'Loading key pool...')}</span>
                </div>
              ) : keyPoolItems.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--text-secondary)]">
                  {t('当前接口 Key 池为空，请在上方粘贴一把或多把 Key 批量入池。', 'No keys in this pool yet. Paste one or more keys above.')}
                </div>
              ) : (
                <table className="w-full min-w-[600px] border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 border-b border-[var(--border-hairline)] bg-[var(--bg-mantle)] text-[11px] font-medium text-[var(--text-secondary)]">
                    <tr>
                      <th className="w-9 px-3 py-2" />
                      <th className="px-3 py-2">API Key</th>
                      <th className="px-3 py-2">{t('备注', 'Label')}</th>
                      <th className="px-3 py-2">{t('状态', 'Status')}</th>
                      <th className="px-3 py-2">{t('调用 / 失败', 'Calls / Fails')}</th>
                      <th className="px-3 py-2">{t('最近错误', 'Last Error')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {keyPoolItems.map((k) => {
                      const revKey = `svc_key:${activeKeyPoolService.id}:${k.id}`;
                      const revVal = revealedMap[revKey];
                      const isSel = keyPoolSelected.has(k.id);
                      return (
                        <tr
                          key={k.id}
                          className={cn(
                            'transition-colors hover:bg-[var(--bg-muted)]/60',
                            isSel && 'bg-[var(--accent-soft)]/35'
                          )}
                        >
                          <td className="px-3 py-2">
                            <Checkbox
                              checked={isSel}
                              onChange={(chk) => setKeyPoolSelected((prev) => toggleIdInSet(prev, k.id, chk))}
                              ariaLabel={t(`选择 ${k.key_hint}`, `Select ${k.key_hint}`)}
                            />
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <div className="flex items-center gap-1">
                              <code className="max-w-[190px] truncate font-mono text-[11.5px] text-[var(--text-primary)]">
                                {revVal || k.key_hint}
                              </code>
                              <button
                                type="button"
                                onClick={() => void toggleRevealServiceKey(activeKeyPoolService.id, k)}
                                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] focus:outline-none cursor-pointer"
                                title={revVal ? t('隐藏明文', 'Hide') : t('确认查看明文', 'Reveal')}
                                aria-label={revVal ? t('隐藏明文', 'Hide') : t('确认查看明文', 'Reveal')}
                              >
                                {revVal ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                              </button>
                              {revVal && <CopyButton text={revVal} variant="ghost" />}
                            </div>
                          </td>
                          <td className="max-w-[130px] truncate px-3 py-2 text-[var(--text-secondary)]">
                            {k.label || '-'}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <Badge tone={serviceKeyStatusTone(k.status)}>
                              {serviceKeyStatusLabel(k.status, k.cooldown_remaining, isEn)}
                            </Badge>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                            {k.use_count} / <span className={k.fail_count > 0 ? 'text-rose-600 dark:text-rose-400' : ''}>{k.fail_count}</span>
                          </td>
                          <td className="max-w-[180px] truncate px-3 py-2 text-[11px] text-rose-600 dark:text-rose-400" title={k.last_error || undefined}>
                            {k.last_error || <span className="text-[var(--text-secondary)]">-</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* ==================== MODAL 4B: 批量导入常用资料 ==================== */}
      <Modal
        open={itemBatchModalOpen}
        onClose={() => closeItemBatchModal()}
        title={t('批量导入常用资料', 'Batch Import Reusable Items')}
        subtitle={t('一次批量导入多组账号凭据、2FA 密钥、固定字段或文本模板，敏感字段自动加密', 'Import multiple accounts, 2FA seeds, KV fields, or text templates at once')}
        maxWidth="max-w-xl"
        footer={
          <>
            <Button type="button" variant="secondary" size="sm" disabled={itemBatchSaving} onClick={() => closeItemBatchModal()}>
              {t('取消', 'Cancel')}
            </Button>
            <Button type="button" variant="primary" size="sm" disabled={itemBatchSaving} onClick={() => void handleBatchImportItems()}>
              {itemBatchSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{t('开始批量导入', 'Import Items')}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className={LABEL_CLS}>{t('资料类型', 'Kind')}</label>
              <SelectMenu
                value={itemBatchForm.kind}
                onChange={(v) => setItemBatchForm((p) => ({ ...p, kind: v }))}
                options={[
                  { value: 'account', label: itemKindLabel('account', isEn) },
                  { value: 'totp', label: itemKindLabel('totp', isEn) },
                  { value: 'kv', label: itemKindLabel('kv', isEn) },
                  { value: 'text', label: itemKindLabel('text', isEn) },
                ]}
                className="w-full"
              />
            </div>
            <div>
              <label className={LABEL_CLS}>{t('统一标签', 'Tags')}</label>
              <input
                type="text"
                value={itemBatchForm.tags}
                onChange={(e) => setItemBatchForm((p) => ({ ...p, tags: e.target.value }))}
                placeholder="batch, shared"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>{t('适用范围', 'Site Scope')}</label>
              <input
                type="text"
                value={itemBatchForm.site_scope}
                onChange={(e) => setItemBatchForm((p) => ({ ...p, site_scope: e.target.value }))}
                placeholder="*"
                className={cn(INPUT_CLS, 'font-mono')}
              />
            </div>
          </div>

          <div>
            <label className={LABEL_CLS}>{t('批量内容（每行一条，# 开头忽略）', 'Entries (one per line)')}</label>
            <textarea
              key={`item-batch-${secretResetSeq}`}
              rows={7}
              autoComplete="off"
              spellCheck={false}
              value={itemBatchForm.text}
              onChange={(e) => setItemBatchForm((p) => ({ ...p, text: e.target.value }))}
              placeholder={
                itemBatchForm.kind === 'totp'
                  ? t('GitHub主号 | alice@example.com | JBSWY3DPEHPK3PXP\notpauth://totp/Example:bob?secret=JBSWY3DPEHPK3PXP', 'GitHub Primary | alice@example.com | JBSWY3DPEHPK3PXP\notpauth://totp/Example:bob?secret=JBSWY3DPEHPK3PXP')
                  : itemBatchForm.kind === 'account'
                    ? t('主测试号 | alice@example.com | Pass!2026\nbob@example.com----SecretToken99', 'Primary | alice@example.com | Pass!2026\nbob@example.com----SecretToken99')
                    : itemBatchForm.kind === 'kv'
                      ? t('company=Northwind Studio\nrole=Full-Stack Engineer', 'company=Northwind Studio\nrole=Full-Stack Engineer')
                      : t('开发者简介 | Independent engineer building automation tools\n项目描述 | Open-source local workflow hub', 'Bio | Independent engineer building automation tools\nProject | Open-source local workflow hub')
              }
              className={cn(INPUT_CLS, 'font-mono leading-relaxed')}
            />
          </div>

          {itemBatchForm.kind === 'account' && (
            <ToggleSwitch
              size="sm"
              checked={itemBatchForm.allow_agent_read}
              onChange={(v) => setItemBatchForm((p) => ({ ...p, allow_agent_read: v }))}
              label={t('允许 AI 会话直接读取导入的账号明文（默认关闭保护）', 'Allow Agent to read imported plaintext secrets (off by default)')}
            />
          )}
        </div>
      </Modal>
    </div>
  );
}

function serviceCategoryLabel(cat: string, isEn: boolean): string {
  const map: Record<string, [string, string]> = {
    all: ['全部', 'All'],
    crawler: ['网页爬虫', 'Crawler'],
    search: ['搜索情报', 'Search'],
    dev: ['开发平台', 'Dev Platform'],
    sms: ['接码通讯', 'SMS / Comms'],
    other: ['其他接口', 'Other'],
  };
  const pair = map[cat] || [cat, cat];
  return isEn ? pair[1] : pair[0];
}

function serviceCategoryTone(cat: string): BadgeTone {
  if (cat === 'crawler') return 'violet';
  if (cat === 'search') return 'blue';
  if (cat === 'dev') return 'emerald';
  if (cat === 'sms') return 'amber';
  return 'neutral';
}

function linkCategoryLabel(cat: string, isEn: boolean): string {
  const map: Record<string, [string, string]> = {
    all: ['全部', 'All'],
    github: ['GitHub 主页', 'GitHub'],
    website: ['个人网站', 'Website'],
    social: ['社交主页', 'Social'],
    invite: ['邀请码', 'Invite'],
    other: ['其他', 'Other'],
  };
  const pair = map[cat] || [cat, cat];
  return isEn ? pair[1] : pair[0];
}

function linkCategoryTone(cat: string): BadgeTone {
  if (cat === 'github') return 'violet';
  if (cat === 'website') return 'blue';
  if (cat === 'social') return 'emerald';
  if (cat === 'invite') return 'amber';
  return 'neutral';
}

function itemKindLabel(kind: string, isEn: boolean): string {
  const map: Record<string, [string, string]> = {
    all: ['全部', 'All'],
    text: ['文本模板', 'Text'],
    kv: ['固定字段', 'Key-Value'],
    account: ['账号凭据', 'Account'],
    totp: ['2FA 密钥', '2FA TOTP'],
  };
  const pair = map[kind] || [kind, kind];
  return isEn ? pair[1] : pair[0];
}

function itemKindTone(kind: string): BadgeTone {
  if (kind === 'text') return 'blue';
  if (kind === 'kv') return 'neutral';
  if (kind === 'account') return 'amber';
  if (kind === 'totp') return 'emerald';
  return 'neutral';
}

function serviceKeyStatusLabel(status: string, cooldownRemaining: number, isEn: boolean): string {
  if (status === 'active') return isEn ? 'Active' : '可用';
  if (status === 'cooldown') return isEn ? `Cooldown ${cooldownRemaining}s` : `冷却 ${cooldownRemaining}s`;
  if (status === 'exhausted') return isEn ? 'Exhausted' : '已耗尽';
  if (status === 'dead') return isEn ? 'Invalid' : '无效';
  if (status === 'disabled') return isEn ? 'Disabled' : '已停用';
  return status;
}

function serviceKeyStatusTone(status: string): BadgeTone {
  if (status === 'active') return 'emerald';
  if (status === 'cooldown') return 'amber';
  if (status === 'exhausted' || status === 'dead') return 'rose';
  return 'neutral';
}
