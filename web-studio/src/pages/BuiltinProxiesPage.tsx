import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Globe,
  Layers,
  Link2,
  MoreHorizontal,
  Network,
  Play,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getViewCache, setViewCache } from '../lib/cache';
import { useDebouncedValue } from '../lib/hooks';
import { useI18n } from '../lib/i18n';
import type { ConsoleMeta } from '../types';
import type { AssetStatPill } from './KeysVaultPage';
import {
  ActionMenu,
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Modal,
  SearchInput,
  SelectMenu,
  ToggleSwitch,
  cn,
  useConfirm,
  useToast,
} from '../components/UiPrimitives';

interface ResidentialPreset {
  id: string;
  label: string;
  template: string;
  hint: string;
  placeholder?: string;
  url?: string;
  url_label?: string;
  promo_hint?: string;
}

const DEFAULT_RESIDENTIAL_PRESETS: ResidentialPreset[] = [
  {
    id: 'eleproxy',
    label: 'ELEproxy（推荐）',
    template: '{user}-country-{country}-session-{session}',
    placeholder: 'http://api_user:password@gate1.eleip.cc:3000',
    hint: '网关 gate1.eleip.cc:3000，HTTP / SOCKS5 同端口，7200 万住宅 IP / 1800 万移动 IP，注册领取免费流量',
    url: 'https://dashboard.eleproxy.com/login/register?icode=355845',
    url_label: '前往 ELEproxy 官网',
  },
  {
    id: 'zhizhuip',
    label: 'zhizhuip（推荐）',
    template: '{user}_cty_{country}_ss_{session}',
    placeholder: 'http://username:password@proxy.zhizhuip.com:5001',
    hint: '自建海外节点，住宅 IP 覆盖全球 230+ 国家和地区，可申请免费测试',
    url: 'https://www.zhizhuip.com/?ref=RegisterHub&mkt_unit=onecs',
    url_label: '前往 zhizhuip 官网',
  },
  {
    id: 'smartproxy',
    label: 'Smartproxy / Decodo',
    template: '{user}-country-{country}-session-{session}',
    placeholder: 'http://base_user:password@gate.smartproxy.com:7000',
    hint: '用户名格式：user-country-us-session-xxxx',
  },
  {
    id: 'iproyal',
    label: 'IPRoyal',
    template: '{user}_country-{country}_session-{session}',
    placeholder: 'http://base_user:password@geo.iproyal.com:12321',
    hint: '用户名格式：user_country-us_session-xxxx',
  },
  {
    id: 'oxylabs',
    label: 'Oxylabs',
    template: 'customer-{user}-cc-{country}-sessid-{session}',
    placeholder: 'http://base_user:password@pr.oxylabs.io:7777',
    hint: '用户名格式：customer-user-cc-us-sessid-xxxx',
  },
  {
    id: 'brightdata',
    label: 'Bright Data',
    template: '{user}-country-{country}-session-{session}',
    placeholder: 'http://brd-customer-xxx-zone-residential:password@brd.superproxy.io:33335',
    hint: '用户名格式：brd-customer-xxx-zone-residential-country-us-session-xxxx',
  },
  {
    id: 'custom',
    label: '自定义模板（含 {session} 占位符）',
    template: '{user}-session-{session}',
    placeholder: 'http://base_user:password@gateway.example.com:8000',
    hint: '支持 {user}、{country}、{session} 占位符',
  },
];

const RESIDENTIAL_PRESET_EN_OVERRIDES: Record<
  string,
  Partial<Pick<ResidentialPreset, 'label' | 'hint' | 'url_label'>>
> = {
  eleproxy: {
    label: 'ELEproxy (Recommended)',
    hint: 'Gateway gate1.eleip.cc:3000, HTTP / SOCKS5 on the same port, 72M residential / 18M mobile IPs, sign up for free traffic',
    url_label: 'Visit ELEproxy',
  },
  zhizhuip: {
    label: 'zhizhuip (Recommended)',
    hint: 'Self-built overseas nodes with residential IP coverage across 230+ countries and regions; free trial available',
    url_label: 'Visit zhizhuip',
  },
  smartproxy: {
    label: 'Smartproxy / Decodo',
    hint: 'Username format: user-country-us-session-xxxx',
  },
  iproyal: {
    label: 'IPRoyal',
    hint: 'Username format: user_country-us_session-xxxx',
  },
  oxylabs: {
    label: 'Oxylabs',
    hint: 'Username format: customer-user-cc-us-sessid-xxxx',
  },
  brightdata: {
    label: 'Bright Data',
    hint: 'Username format: brd-customer-xxx-zone-residential-country-us-session-xxxx',
  },
  custom: {
    label: 'Custom Template (with {session})',
    hint: 'Supports {user}, {country}, and {session} placeholders',
  },
};

function localizeResidentialPreset(preset: ResidentialPreset, isEn: boolean): ResidentialPreset {
  if (!isEn) return preset;
  const ov = RESIDENTIAL_PRESET_EN_OVERRIDES[preset.id];
  if (!ov) return preset;
  return {
    ...preset,
    label: ov.label ?? preset.label,
    hint: ov.hint ?? preset.hint,
    url_label: ov.url_label ?? preset.url_label,
  };
}

interface BuiltinProxyEntry {
  id: number;
  kind: 'static' | 'residential_gateway' | 'api_extract' | 'subscription_node';
  label: string;
  scheme: string;
  host: string;
  port: number;
  masked_url: string;
  has_auth: boolean;
  preset: string;
  session_template: string;
  country: string;
  source_id?: number;
  expires_at?: number;
  enabled: boolean;
  available: boolean;
  browser_compatible: boolean;
  exit_ip: string;
  residential: boolean;
  score: number;
  grade: string;
  latency_ms: number;
  last_checked_at: number;
  last_error: string;
}

interface BuiltinProxySource {
  id: number;
  kind: 'api_extract' | 'subscription';
  label: string;
  masked_url: string;
  default_scheme: string;
  min_available: number;
  ttl_minutes: number;
  enabled: boolean;
  last_pulled_at: number;
  last_count: number;
  last_error: string;
  active_entries: number;
}

interface ManagedKernelStatus {
  running: boolean;
  binary_exists: boolean;
  binary_label: string;
  pid: number;
  subscription_count: number;
  node_count: number;
  available_nodes: number;
  started_at: number;
  last_error: string;
}

interface BuiltinProxyStats {
  total: number;
  enabled: number;
  available: number;
  static: number;
  residential_gateways: number;
  api_extracted?: number;
  subscription_nodes?: number;
  api_sources?: number;
  subscription_sources?: number;
  residential: number;
  browser_compatible: number;
}

function gradeTone(grade: string): 'emerald' | 'blue' | 'amber' | 'rose' | 'neutral' {
  if (grade === 'S') return 'emerald';
  if (grade === 'A') return 'blue';
  if (grade === 'B') return 'amber';
  if (grade) return 'rose';
  return 'neutral';
}

function kindMeta(kind: BuiltinProxyEntry['kind'], isEn = false): { label: string; tone: 'violet' | 'blue' | 'emerald' | 'neutral' } {
  if (kind === 'residential_gateway') return { label: isEn ? 'Residential' : '动态住宅', tone: 'violet' };
  if (kind === 'api_extract') return { label: isEn ? 'API Extract' : 'API 提取', tone: 'blue' };
  if (kind === 'subscription_node') return { label: isEn ? 'Subscription' : '订阅节点', tone: 'emerald' };
  return { label: isEn ? 'Static' : '静态代理', tone: 'neutral' };
}

function formatRemainingTtl(expiresAt?: number, isEn = false): string {
  if (!expiresAt || expiresAt <= 0) return '';
  const diff = Math.max(0, Math.floor(expiresAt - Date.now() / 1000));
  if (diff <= 0) return isEn ? 'Expired' : '已过期';
  if (diff < 60) return isEn ? `${diff}s left` : `剩 ${diff}s`;
  const mins = Math.ceil(diff / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return isEn ? `${h}h${m}m left` : `剩 ${h}h${m}m`;
  }
  return isEn ? `${mins}m left` : `剩 ${mins}m`;
}

interface BuiltinProxyCacheSnap {
  items: BuiltinProxyEntry[];
  sources: BuiltinProxySource[];
  presets: ResidentialPreset[];
  kernel: ManagedKernelStatus;
  stats: BuiltinProxyStats;
  mode: string;
}

const PROXY_CACHE_KEY = 'builtin_proxies:snap';

export function BuiltinProxiesPage({
  meta,
  refreshTick,
  onSummary,
}: {
  meta?: ConsoleMeta | null;
  refreshTick: number;
  onSummary?: (pills: AssetStatPill[]) => void;
}) {
  const { push } = useToast();
  const confirm = useConfirm();
  const { t, isEn } = useI18n();
  const isCommunity = meta?.edition === 'community';
  const cachedSnap = useMemo(() => getViewCache<BuiltinProxyCacheSnap>(PROXY_CACHE_KEY), []);

  const [items, setItems] = useState<BuiltinProxyEntry[]>(() => cachedSnap?.items || []);
  const [sources, setSources] = useState<BuiltinProxySource[]>(() => cachedSnap?.sources || []);
  const [presets, setPresets] = useState<ResidentialPreset[]>(() => cachedSnap?.presets || []);
  const [kernel, setKernel] = useState<ManagedKernelStatus>(
    () =>
      cachedSnap?.kernel || {
        running: false,
        binary_exists: false,
        binary_label: 'bin/easy_proxies.exe',
        pid: 0,
        subscription_count: 0,
        node_count: 0,
        available_nodes: 0,
        started_at: 0,
        last_error: '',
      }
  );
  const [stats, setStats] = useState<BuiltinProxyStats>(
    () =>
      cachedSnap?.stats || {
        total: 0,
        enabled: 0,
        available: 0,
        static: 0,
        residential_gateways: 0,
        api_extracted: 0,
        subscription_nodes: 0,
        api_sources: 0,
        subscription_sources: 0,
        residential: 0,
        browser_compatible: 0,
      }
  );
  const [loading, setLoading] = useState(() => !cachedSnap);
  const [selected, setSelected] = useState<Record<number, boolean>>({});
  const [currentMode, setCurrentMode] = useState(() => cachedSnap?.mode || '');
  const [probing, setProbing] = useState(false);
  const [probeProg, setProbeProg] = useState<{ done: number; total: number; ok: number } | null>(null);
  const probeAbortRef = useRef(false);
  const unmountedRef = useRef(false);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      probeAbortRef.current = true;
    };
  }, []);
  const [probeTargetUrl, setProbeTargetUrl] = useState('');
  const [probeTargetOpen, setProbeTargetOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearch = useDebouncedValue(searchQuery, 200);
  const [kindFilter, setKindFilter] = useState('all');
  const [stateFilter, setStateFilter] = useState('all');
  const [page, setPage] = useState(0);
  const PAGE_SIZE = 100;
  const [switchingMode, setSwitchingMode] = useState(false);
  const [pullingId, setPullingId] = useState<number | null>(null);
  const [kernelBusy, setKernelBusy] = useState(false);
  const staticFileInputRef = useRef<HTMLInputElement | null>(null);

  // 导入静态代理弹窗
  const [staticOpen, setStaticOpen] = useState(false);
  const [staticScheme, setStaticScheme] = useState('http');
  const [staticText, setStaticText] = useState('');
  const [importingStatic, setImportingStatic] = useState(false);

  // 添加动态住宅代理网关弹窗
  const [gwOpen, setGwOpen] = useState(false);
  const [gwPreset, setGwPreset] = useState('eleproxy');
  const [gwUrl, setGwUrl] = useState('');
  const [gwCountry, setGwCountry] = useState('us');
  const [gwTemplate, setGwTemplate] = useState('{user}-country-{country}-session-{session}');
  const [gwLabel, setGwLabel] = useState('');
  const [savingGw, setSavingGw] = useState(false);

  // 添加 API 动态提取链接弹窗
  const [apiSrcOpen, setApiSrcOpen] = useState(false);
  const [apiSrcUrl, setApiSrcUrl] = useState('');
  const [apiSrcLabel, setApiSrcLabel] = useState('');
  const [apiSrcScheme, setApiSrcScheme] = useState('http');
  const [apiSrcTtl, setApiSrcTtl] = useState('15');
  const [apiSrcMinAvail, setApiSrcMinAvail] = useState('3');
  const [apiSrcPullNow, setApiSrcPullNow] = useState(true);
  const [savingApiSrc, setSavingApiSrc] = useState(false);

  // 添加机场订阅链接弹窗
  const [subOpen, setSubOpen] = useState(false);
  const [subUrl, setSubUrl] = useState('');
  const [subLabel, setSubLabel] = useState('');
  const [savingSub, setSavingSub] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [res, cfg] = await Promise.all([
        apiFetch<{
          items: BuiltinProxyEntry[];
          sources?: BuiltinProxySource[];
          stats: BuiltinProxyStats;
          presets?: ResidentialPreset[];
          kernel?: ManagedKernelStatus;
        }>('/api/proxies/builtin/entries'),
        apiFetch<{ proxy_mode?: string }>('/api/settings/config').catch(() => ({ proxy_mode: '' })),
      ]);
      const nextItems = res.items || [];
      const nextSources = res.sources || [];
      const nextMode = cfg.proxy_mode || '';
      setItems(nextItems);
      setSources(nextSources);
      if (res.stats) setStats(res.stats);
      if (res.presets && res.presets.length) setPresets(res.presets);
      if (res.kernel) setKernel(res.kernel);
      if (nextMode) setCurrentMode(nextMode);
      const prevSnap = getViewCache<BuiltinProxyCacheSnap>(PROXY_CACHE_KEY);
      setViewCache<BuiltinProxyCacheSnap>(PROXY_CACHE_KEY, {
        items: nextItems,
        sources: nextSources,
        presets: res.presets && res.presets.length ? res.presets : prevSnap?.presets || [],
        kernel: res.kernel || prevSnap?.kernel || kernel,
        stats: res.stats || prevSnap?.stats || stats,
        mode: nextMode || prevSnap?.mode || '',
      });
    } catch (e) {
      push(e instanceof Error ? e.message : t('加载内置代理池失败', 'Failed to load built-in proxy pool'), 'error');
    } finally {
      setLoading(false);
    }
  }, [push, t]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshTick]);

  useEffect(() => {
    setPage(0);
  }, [debouncedSearch, kindFilter, stateFilter]);

  const filteredItems = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return items.filter((it) => {
      if (kindFilter !== 'all' && it.kind !== kindFilter) return false;
      if (stateFilter === 'available' && !(it.enabled && it.available)) return false;
      if (stateFilter === 'unavailable' && it.available) return false;
      if (stateFilter === 'browser_only' && !it.browser_compatible) return false;
      if (stateFilter === 'protocol_only' && it.browser_compatible) return false;
      if (q) {
        const hay = `${it.label} ${it.masked_url} ${it.exit_ip} ${it.country} ${it.last_error}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [debouncedSearch, items, kindFilter, stateFilter]);

  const pagedItems = useMemo(
    () => filteredItems.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE),
    [filteredItems, page]
  );

  const deadProbedCount = useMemo(
    () => items.filter((it) => !it.available && it.last_checked_at > 0 && it.kind !== 'residential_gateway').length,
    [items]
  );

  const selectedIds = useMemo(
    () => filteredItems.filter((it) => selected[it.id]).map((it) => it.id),
    [filteredItems, selected]
  );
  const allSelected = pagedItems.length > 0 && pagedItems.every((it) => Boolean(selected[it.id]));
  const someSelected = pagedItems.some((it) => Boolean(selected[it.id])) && !allSelected;
  const hasSubscriptions = useMemo(
    () => sources.some((s) => s.kind === 'subscription') || kernel.running,
    [sources, kernel.running]
  );

  const handleEnableBuiltinMode = useCallback(async () => {
    setSwitchingMode(true);
    try {
      await apiFetch('/api/settings/config', {
        method: 'POST',
        body: JSON.stringify({ proxy_mode: 'builtin' }),
      });
      setCurrentMode('builtin');
      const prevSnap = getViewCache<BuiltinProxyCacheSnap>(PROXY_CACHE_KEY);
      if (prevSnap) setViewCache<BuiltinProxyCacheSnap>(PROXY_CACHE_KEY, { ...prevSnap, mode: 'builtin' });
      push(
        t(
          '已切换全局代理模式为「内置代理池 (builtin)」，无需外部端口中枢',
          'Switched global proxy mode to Built-in Pool (no external proxy hub needed)'
        ),
        'success'
      );
    } catch (e) {
      push(e instanceof Error ? e.message : t('切换失败', 'Switch failed'), 'error');
    } finally {
      setSwitchingMode(false);
    }
  }, [push, t]);

  useEffect(() => {
    onSummary?.([
      {
        id: 'total',
        label: t('总计', 'Total'),
        value: stats.total,
        tone: 'neutral',
        active: stateFilter === 'all',
        onClick: () => setStateFilter('all'),
      },
      {
        id: 'available',
        label: t('可用', 'Ready'),
        value: stats.available,
        tone: 'emerald',
        active: stateFilter === 'available',
        onClick: () => setStateFilter((s) => (s === 'available' ? 'all' : 'available')),
      },
      {
        id: 'browser',
        label: t('浏览器可用', 'Browser Ready'),
        value: stats.browser_compatible,
        tone: 'blue',
        active: stateFilter === 'browser_only',
        onClick: () => setStateFilter((s) => (s === 'browser_only' ? 'all' : 'browser_only')),
      },
      ...(currentMode && currentMode !== 'builtin'
        ? [
            {
              id: 'switch-builtin',
              label: switchingMode
                ? t('切换中…', 'Switching...')
                : t(`当前 ${currentMode} · 切为内置`, `Using ${currentMode} · Switch to Built-in`),
              value: '',
              tone: 'violet' as const,
              onClick: () => void handleEnableBuiltinMode(),
            },
          ]
        : []),
    ]);
  }, [onSummary, stats.total, stats.available, stats.browser_compatible, stateFilter, currentMode, switchingMode, handleEnableBuiltinMode, t]);

  const handleImportStatic = async () => {
    if (!staticText.trim()) return;
    setImportingStatic(true);
    try {
      const res = await apiFetch<{ added: number; skipped: number; error_count: number }>('/api/proxies/builtin/import', {
        method: 'POST',
        body: JSON.stringify({ text: staticText, default_scheme: staticScheme }),
      });
      push(
        t(
          `导入完成：新增 ${res.added} 条，重复跳过 ${res.skipped}` +
            (res.error_count > 0 ? `，格式无效 ${res.error_count}` : ''),
          `Imported: ${res.added} added, ${res.skipped} duplicates skipped` +
            (res.error_count > 0 ? `, ${res.error_count} invalid` : '')
        ),
        res.added > 0 ? 'success' : 'info'
      );
      setStaticOpen(false);
      setStaticText('');
      await loadData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('导入代理失败', 'Failed to import proxies'), 'error');
    } finally {
      setImportingStatic(false);
    }
  };

  const handleSaveGateway = async () => {
    if (!gwUrl.trim()) {
      push(t('请填写住宅代理网关地址', 'Please enter a residential gateway URL'), 'error');
      return;
    }
    setSavingGw(true);
    try {
      await apiFetch('/api/proxies/builtin/gateway', {
        method: 'POST',
        body: JSON.stringify({
          gateway_url: gwUrl.trim(),
          preset: gwPreset,
          session_template: gwTemplate.trim(),
          country: gwCountry.trim() || 'us',
          label: gwLabel.trim(),
        }),
      });
      push(
        t(
          '动态住宅代理网关已 DPAPI 加密保存，每次跑号自动切换独立 Session',
          'Residential gateway saved (DPAPI encrypted). A fresh Sticky Session will rotate on every run.'
        ),
        'success'
      );
      setGwOpen(false);
      setGwUrl('');
      setGwLabel('');
      await loadData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('保存住宅网关失败', 'Failed to save gateway'), 'error');
    } finally {
      setSavingGw(false);
    }
  };

  const handleSaveApiSource = async () => {
    if (!apiSrcUrl.trim()) {
      push(t('请填写代理商 API 提取链接', 'Please enter a provider API extract URL'), 'error');
      return;
    }
    setSavingApiSrc(true);
    try {
      const res = await apiFetch<{ pull?: { ok?: boolean; pulled?: number; error?: string } }>(
        '/api/proxies/builtin/sources',
        {
          method: 'POST',
          body: JSON.stringify({
            kind: 'api_extract',
            url: apiSrcUrl.trim(),
            label: apiSrcLabel.trim(),
            default_scheme: apiSrcScheme,
            ttl_minutes: Math.max(1, Math.min(1440, Number(apiSrcTtl) || 15)),
            min_available: Math.max(1, Math.min(100, Number(apiSrcMinAvail) || 3)),
            pull_now: apiSrcPullNow,
          }),
        }
      );
      if (res.pull) {
        if (res.pull.ok) {
          push(
            t(
              `提取源已加密保存并拉取 ${res.pull.pulled || 0} 条代理`,
              `Extract source saved and pulled ${res.pull.pulled || 0} proxies`
            ),
            'success'
          );
        } else {
          push(
            t(
              `提取源已保存，但首次拉取失败：${res.pull.error || '请检查链接'}`,
              `Source saved, initial pull failed: ${res.pull.error || 'check URL'}`
            ),
            'info'
          );
        }
      } else {
        push(t('API 提取源已 DPAPI 加密保存', 'API extract source saved (DPAPI encrypted)'), 'success');
      }
      setApiSrcOpen(false);
      setApiSrcUrl('');
      setApiSrcLabel('');
      await loadData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('保存 API 提取源失败', 'Failed to save API extract source'), 'error');
    } finally {
      setSavingApiSrc(false);
    }
  };

  const handleSaveSubscription = async () => {
    if (!subUrl.trim()) {
      push(t('请填写机场订阅链接', 'Please enter a subscription URL'), 'error');
      return;
    }
    setSavingSub(true);
    try {
      await apiFetch('/api/proxies/builtin/sources', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'subscription',
          url: subUrl.trim(),
          label: subLabel.trim(),
          default_scheme: 'http',
          min_available: 1,
          ttl_minutes: 60,
          pull_now: false,
        }),
      });
      push(
        t(
          '机场订阅链接已 DPAPI 加密保存，可点击「启动订阅托管」解析出口节点',
          'Subscription saved (DPAPI encrypted). Start the managed kernel to sync exit nodes.'
        ),
        'success'
      );
      setSubOpen(false);
      setSubUrl('');
      setSubLabel('');
      await loadData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('保存机场订阅失败', 'Failed to save subscription'), 'error');
    } finally {
      setSavingSub(false);
    }
  };

  const handlePullSource = async (sourceId: number) => {
    setPullingId(sourceId);
    try {
      const res = await apiFetch<{ ok: boolean; pulled?: number; added?: number; error?: string }>(
        `/api/proxies/builtin/sources/${sourceId}/pull`,
        { method: 'POST' }
      );
      if (res.ok) {
        push(
          t(
            `拉取完成：获取 ${res.pulled || 0} 条有效代理（新增 ${res.added || 0}）`,
            `Pulled ${res.pulled || 0} valid proxies (${res.added || 0} new)`
          ),
          'success'
        );
      } else {
        push(res.error || t('拉取失败', 'Pull failed'), 'error');
      }
      await loadData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('拉取失败', 'Pull failed'), 'error');
    } finally {
      setPullingId(null);
    }
  };

  const handleToggleSource = async (sourceId: number, enabled: boolean) => {
    try {
      await apiFetch(`/api/proxies/builtin/sources/${sourceId}/toggle`, {
        method: 'POST',
        body: JSON.stringify({ enabled }),
      });
      await loadData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('更新代理源状态失败', 'Failed to update source state'), 'error');
    }
  };

  const handleDeleteSource = async (src: BuiltinProxySource) => {
    const ok = await confirm({
      title: t(
        `删除${src.kind === 'api_extract' ? 'API 提取源' : '机场订阅'}「${src.label}」？`,
        `Delete ${src.kind === 'api_extract' ? 'API source' : 'subscription'} "${src.label}"?`
      ),
      description: t(
        '同时会移除该提取源当前已入池的临时代理条目。',
        'Also removes temporary proxy entries pulled from this source.'
      ),
      confirmText: t('确认删除', 'Delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await apiFetch(`/api/proxies/builtin/sources/${src.id}`, { method: 'DELETE' });
      push(t('已删除代理源', 'Proxy source deleted'), 'success');
      await loadData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('删除失败', 'Delete failed'), 'error');
    }
  };

  const handleKernelAction = async (action: 'start' | 'stop' | 'sync') => {
    setKernelBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; synced?: number; available?: number; error?: string }>(
        `/api/proxies/builtin/kernel/${action}`,
        { method: 'POST' }
      );
      if (!res.ok) {
        push(res.error || t('操作受控订阅内核失败', 'Managed kernel action failed'), 'error');
      } else if (action === 'start') {
        push(
          t(
            `受控订阅内核已启动，同步 ${res.synced || 0} 个出口（可用 ${res.available || 0}）`,
            `Managed kernel started: ${res.synced || 0} exits synced (${res.available || 0} ready)`
          ),
          'success'
        );
      } else if (action === 'sync') {
        push(t(`节点同步完成：共 ${res.synced || 0} 个出口`, `Synced ${res.synced || 0} exit nodes`), 'success');
      } else {
        push(
          t('受控订阅内核已安全停止并清理临时配置', 'Managed kernel stopped and temporary config cleaned'),
          'success'
        );
      }
      await loadData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('订阅内核操作异常', 'Kernel error'), 'error');
    } finally {
      setKernelBusy(false);
    }
  };

  const handleProbe = async (ids?: number[], customTargetUrl?: string) => {
    const targetUrl = (customTargetUrl !== undefined ? customTargetUrl : probeTargetUrl).trim();
    const targetIds =
      ids && ids.length > 0
        ? Array.from(new Set(ids))
        : items
            .filter((it) => it.enabled)
            .slice()
            .sort((a, b) => (a.last_checked_at || 0) - (b.last_checked_at || 0))
            .map((it) => it.id);

    if (!targetIds.length) {
      push(t('当前没有已启用的代理可供测活', 'No enabled proxies to probe'), 'info');
      return;
    }

    setProbing(true);
    probeAbortRef.current = false;
    const CHUNK = 20;
    let done = 0;
    let okTotal = 0;
    setProbeProg({ done: 0, total: targetIds.length, ok: 0 });

    try {
      for (let i = 0; i < targetIds.length; i += CHUNK) {
        if (probeAbortRef.current) break;
        const chunk = targetIds.slice(i, i + CHUNK);
        const res = await apiFetch<{ checked: number; ok_count: number }>('/api/proxies/builtin/probe', {
          method: 'POST',
          body: JSON.stringify({
            ids: chunk,
            target_url: targetUrl,
            limit: chunk.length,
          }),
        });
        if (unmountedRef.current) return;
        done += res.checked || chunk.length;
        okTotal += res.ok_count || 0;
        setProbeProg({ done: Math.min(done, targetIds.length), total: targetIds.length, ok: okTotal });
        await loadData();
        if (probeAbortRef.current) break;
      }
      if (!unmountedRef.current) {
        push(
          t(
            `${probeAbortRef.current ? '已停止测活' : '全部测活与打分完成'}：通过 ${okTotal}/${done}` +
              (targetUrl ? '（含目标站专项检测）' : ''),
            `${probeAbortRef.current ? 'Probe stopped' : 'Probing complete'}: ${okTotal}/${done} passed` +
              (targetUrl ? ' (with target site check)' : '')
          ),
          'success'
        );
      }
    } catch (e) {
      if (!unmountedRef.current) {
        push(e instanceof Error ? e.message : t('测活失败', 'Probe failed'), 'error');
      }
    } finally {
      if (!unmountedRef.current) {
        setProbing(false);
        setProbeProg(null);
      }
    }
  };

  const handleToggle = async (ids: number[], enabled: boolean) => {
    if (!ids.length) return;
    try {
      await apiFetch('/api/proxies/builtin/toggle', {
        method: 'POST',
        body: JSON.stringify({ ids, enabled }),
      });
      if (ids.length > 1) {
        push(
          t(
            `已批量${enabled ? '启用' : '禁用'} ${ids.length} 条代理`,
            `${enabled ? 'Enabled' : 'Disabled'} ${ids.length} proxies`
          ),
          'success'
        );
        setSelected({});
      }
      await loadData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('更新状态失败', 'Failed to update status'), 'error');
    }
  };

  const handleCleanupDead = async () => {
    if (deadProbedCount <= 0) return;
    const ok = await confirm({
      title: t(`一键清理 ${deadProbedCount} 条不可达代理？`, `Remove ${deadProbedCount} unreachable proxies?`),
      description: t(
        '仅清理已测活且不可达（或已过期）的静态/提取代理，不会删除动态住宅网关。',
        'Removes only probed unreachable or expired static/extracted entries. Residential gateways are kept.'
      ),
      confirmText: t('确认清理', 'Remove'),
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await apiFetch<{ deleted: number }>('/api/proxies/builtin/cleanup-dead', { method: 'POST' });
      push(t(`已清理 ${res.deleted} 条不可达/过期代理`, `Removed ${res.deleted} dead/expired proxies`), 'success');
      setSelected({});
      await loadData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('清理失败', 'Cleanup failed'), 'error');
    }
  };

  const handleStaticFileRead = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 1_000_000) {
      push(t('代理文件不能超过 1MB', 'Proxy file cannot exceed 1MB'), 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setStaticText(typeof reader.result === 'string' ? reader.result : '');
      push(t(`已载入文件 ${file.name}`, `Loaded file ${file.name}`), 'info');
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleDelete = async (ids: number[]) => {
    if (!ids.length) return;
    const ok = await confirm({
      title: t(`删除 ${ids.length} 条内置代理？`, `Delete ${ids.length} built-in proxies?`),
      description: t('删除后需重新导入代理账密。', 'You will need to re-import credentials if needed later.'),
      confirmText: t('确认删除', 'Delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await apiFetch<{ deleted: number }>('/api/proxies/builtin/delete', {
        method: 'POST',
        body: JSON.stringify({ ids }),
      });
      push(t(`已删除 ${res.deleted} 条代理`, `Deleted ${res.deleted} proxies`), 'success');
      setSelected({});
      await loadData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('删除失败', 'Delete failed'), 'error');
    }
  };

  const effectivePresets = useMemo(
    () => (presets.length > 0 ? presets : DEFAULT_RESIDENTIAL_PRESETS).map((p) => localizeResidentialPreset(p, isEn)),
    [presets, isEn]
  );

  const activePreset = useMemo(
    () => effectivePresets.find((p) => p.id === gwPreset) || effectivePresets[0] || null,
    [effectivePresets, gwPreset]
  );

  const activePresetHint = useMemo(
    () => activePreset?.hint || t('支持 {user}、{country}、{session} 占位符', 'Supports {user}, {country}, and {session} placeholders'),
    [activePreset, t]
  );

  const activePresetPromo = useMemo(
    () => (activePreset?.promo_hint || '').trim(),
    [activePreset]
  );

  const activePresetSafeUrl = useMemo(() => {
    const raw = (activePreset?.url || '').trim();
    if (!raw) return '';
    try {
      const u = new URL(raw);
      return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname ? u.href : '';
    } catch {
      return '';
    }
  }, [activePreset]);

  const closeGwModal = useCallback(() => {
    setGwOpen(false);
    setGwUrl('');
    setGwLabel('');
  }, []);

  const showSubscriptionAction = !isCommunity || kernel.binary_exists || hasSubscriptions;
  const hasFilter = Boolean(searchQuery.trim()) || kindFilter !== 'all' || stateFilter !== 'all';

  const addMenuItems = [
    {
      id: 'static',
      label: t('批量导入静态代理', 'Import Static Proxies'),
      hint: t('粘贴 HTTP / HTTPS / SOCKS5 列表或上传 TXT', 'Paste HTTP / HTTPS / SOCKS5 list or load TXT'),
      icon: <Plus className="h-3.5 w-3.5 text-[var(--accent-text)]" />,
      onSelect: () => setStaticOpen(true),
    },
    {
      id: 'gateway',
      label: t('添加动态住宅网关', 'Add Residential Gateway'),
      hint: t('ELEproxy / zhizhuip / Smartproxy / IPRoyal 粘性会话', 'ELEproxy / zhizhuip / Smartproxy / IPRoyal sticky sessions'),
      icon: <Globe className="h-3.5 w-3.5 text-violet-500" />,
      onSelect: () => setGwOpen(true),
    },
    {
      id: 'api-extract',
      label: t('挂载 API 短效提取链接', 'Add API Extract URL'),
      hint: t('自动按水位拉取短效代理并淘汰过期 IP', 'Auto-replenish short-lived proxies with TTL expiry'),
      icon: <Link2 className="h-3.5 w-3.5 text-sky-500" />,
      onSelect: () => setApiSrcOpen(true),
    },
    ...(showSubscriptionAction
      ? [
          {
            id: 'subscription',
            label: t('添加机场订阅链接', 'Add Subscription URL'),
            hint: t('通过本地托管内核同步 Clash / V2Ray 节点', 'Sync Clash / V2Ray nodes via local managed kernel'),
            icon: <Layers className="h-3.5 w-3.5 text-emerald-500" />,
            onSelect: () => setSubOpen(true),
          },
        ]
      : []),
  ];

  const moreMenuItems = [
    {
      id: 'target-probe',
      label: t('目标站专项测活…', 'Target Site Probe...'),
      hint: probeTargetUrl.trim()
        ? t(`当前目标：${probeTargetUrl.trim()}`, `Target: ${probeTargetUrl.trim()}`)
        : t('检测代理访问指定站是否被 403/CF 拦截', 'Test whether proxies get 403 / CF blocked on a target URL'),
      icon: <ShieldCheck className="h-3.5 w-3.5 text-sky-500" />,
      disabled: probing || stats.total === 0,
      onSelect: () => setProbeTargetOpen(true),
    },
    ...(currentMode && currentMode !== 'builtin'
      ? [
          {
            id: 'enable-builtin',
            label: t('切换全局为内置代理池', 'Use Built-in Pool Globally'),
            hint: t(`当前全局模式：${currentMode}`, `Current mode: ${currentMode}`),
            icon: <Sparkles className="h-3.5 w-3.5 text-violet-500" />,
            disabled: switchingMode,
            onSelect: () => void handleEnableBuiltinMode(),
          },
        ]
      : []),
    ...(deadProbedCount > 0
      ? [
          {
            id: 'cleanup-dead',
            label: t(`清理不可达代理 (${deadProbedCount})`, `Clean Dead (${deadProbedCount})`),
            hint: t('仅清理已测活不可达/过期条目，保留住宅网关', 'Removes unreachable/expired entries; keeps gateways'),
            icon: <Trash2 className="h-3.5 w-3.5" />,
            danger: true,
            onSelect: () => void handleCleanupDead(),
          },
        ]
      : []),
  ];

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      {/* 单行固定工具栏（左筛选、右固定顺序：[动态源] -> 更多 -> 全部测活 -> 添加代理） */}
      <Card className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex w-full min-w-0 flex-wrap items-center gap-1.5 lg:w-auto lg:flex-1">
          <SearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder={t('搜名称 / IP / 地区 / 报错…', 'Search label / IP / region / error...')}
            size="sm"
            className="w-full sm:min-w-[150px] sm:max-w-[220px] sm:flex-1"
          />
          <SelectMenu
            size="sm"
            value={kindFilter}
            onChange={setKindFilter}
            className="w-[calc(50%-0.25rem)] sm:w-28 shrink-0"
            options={[
              { value: 'all', label: t('全部类型', 'All Types') },
              { value: 'static', label: t('静态代理', 'Static') },
              { value: 'residential_gateway', label: t('动态住宅', 'Residential') },
              { value: 'api_extract', label: t('API 提取', 'API Extract') },
              ...(showSubscriptionAction ? [{ value: 'subscription_node', label: t('订阅节点', 'Subscription') }] : []),
            ]}
          />
          <SelectMenu
            size="sm"
            value={stateFilter}
            onChange={setStateFilter}
            className="w-[calc(50%-0.25rem)] sm:w-28 shrink-0"
            options={[
              { value: 'all', label: t('全部状态', 'All Status') },
              { value: 'available', label: t('可用', 'Ready') },
              { value: 'unavailable', label: t('不可达', 'Unreachable') },
              { value: 'browser_only', label: t('浏览器可用', 'Browser Ready') },
              { value: 'protocol_only', label: t('仅协议', 'API Only') },
            ]}
          />
          {hasFilter && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setKindFilter('all');
                setStateFilter('all');
              }}
              title={t('重置筛选条件', 'Reset filters')}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(sources.length > 0 || kernel.running) && (
            <Button variant="secondary" size="sm" onClick={() => setSourcesOpen(true)}>
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  kernel.running ? 'bg-emerald-500 animate-pulse' : 'bg-zinc-400'
                )}
              />
              <span>{t(`动态源 (${sources.length})`, `Sources (${sources.length})`)}</span>
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            disabled={probing || stats.total === 0}
            onClick={() => setProbeTargetOpen(true)}
            title={
              probeTargetUrl.trim()
                ? t(`当前专项目标：${probeTargetUrl.trim()}`, `Target: ${probeTargetUrl.trim()}`)
                : t('填目标站 URL 检测代理是否被 403/CF 拦截', 'Test proxies against a target URL for 403 / CF blocks')
            }
          >
            <Globe className="h-3.5 w-3.5 text-sky-500" />
            <span>{t('目标站测活', 'Target Probe')}</span>
          </Button>
          {deadProbedCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              disabled={probing}
              onClick={() => void handleCleanupDead()}
              title={t('一键清理已测活不可达/过期代理，保留住宅网关', 'Remove unreachable/expired proxies; keep gateways')}
              className="text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-950/40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t(`清理不可达 (${deadProbedCount})`, `Clean Dead (${deadProbedCount})`)}</span>
            </Button>
          )}
          {currentMode && currentMode !== 'builtin' && (
            <ActionMenu
              label={t('更多', 'More')}
              icon={<MoreHorizontal className="h-3.5 w-3.5" />}
              items={moreMenuItems}
              disabled={stats.total === 0 && currentMode === 'builtin'}
            />
          )}
          {probing ? (
            <>
              <Button variant="secondary" size="sm" disabled>
                <ShieldCheck className="h-3.5 w-3.5 animate-pulse" />
                <span>
                  {probeProg
                    ? t(`测活中 ${probeProg.done}/${probeProg.total}`, `Probing ${probeProg.done}/${probeProg.total}`)
                    : t('测活中…', 'Probing...')}
                </span>
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={() => {
                  probeAbortRef.current = true;
                }}
              >
                <Square className="h-3 w-3" />
                <span>{t('停止', 'Stop')}</span>
              </Button>
            </>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              disabled={stats.total === 0}
              onClick={() => void handleProbe()}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{t('全部测活', 'Probe All')}</span>
            </Button>
          )}
          <ActionMenu
            variant="primary"
            label={t('添加代理', 'Add Proxy')}
            icon={<Plus className="h-3.5 w-3.5" />}
            items={addMenuItems}
          />
        </div>
      </Card>

      {/* 勾选批量操作条（仅选中时浮现，绝不挤爆工具栏） */}
      {selectedIds.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200/80 bg-sky-50/70 px-3 py-1.5 text-xs dark:border-sky-900/50 dark:bg-sky-950/30">
          <span className="font-medium text-sky-900 dark:text-sky-200">
            {isEn ? (
              <>
                Selected <span className="font-mono font-semibold">{selectedIds.length}</span> proxies
              </>
            ) : (
              <>
                已勾选 <span className="font-mono font-semibold">{selectedIds.length}</span> 条代理
              </>
            )}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button variant="secondary" size="sm" disabled={probing} onClick={() => void handleProbe(selectedIds)}>
              <ShieldCheck className="h-3 w-3" />
              <span>{t('测活选中', 'Probe')}</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={() => void handleToggle(selectedIds, true)}>
              <Power className="h-3 w-3" />
              <span>{t('启用', 'Enable')}</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={() => void handleToggle(selectedIds, false)}>
              <span>{t('禁用', 'Disable')}</span>
            </Button>
            <Button variant="danger" size="sm" onClick={() => void handleDelete(selectedIds)}>
              <Trash2 className="h-3 w-3" />
              <span>{t(`删除 (${selectedIds.length})`, `Delete (${selectedIds.length})`)}</span>
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setSelected({})}>
              <X className="h-3 w-3" />
              <span>{t('取消', 'Cancel')}</span>
            </Button>
          </div>
        </div>
      )}

      {/* 主表格 */}
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {loading ? (
          <div className="flex flex-1 items-center justify-center text-xs text-zinc-400">
            {t('正在加载内置代理池…', 'Loading built-in proxy pool...')}
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-1 items-center justify-center p-6">
            <EmptyState
              icon={<Network className="h-5 w-5" />}
              title={t('内置代理池为空', 'Built-in proxy pool is empty')}
              description={t(
                '支持静态 HTTP/SOCKS5 代理、动态住宅 Sticky Session 网关、代理商 API 自动提取链接，以及受控机场订阅托管。',
                'Supports static HTTP/SOCKS5 proxies, residential Sticky Session gateways, provider API extract URLs, and managed subscriptions.'
              )}
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button variant="primary" size="sm" onClick={() => setStaticOpen(true)}>
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t('粘贴静态代理', 'Import Static')}</span>
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setGwOpen(true)}>
                    <Globe className="h-3.5 w-3.5" />
                    <span>{t('添加住宅网关', 'Add Gateway')}</span>
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setApiSrcOpen(true)}>
                    <Link2 className="h-3.5 w-3.5" />
                    <span>{t('API 提取链接', 'API Extract')}</span>
                  </Button>
                </div>
              }
            />
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="flex flex-1 items-center justify-center p-6 text-xs text-zinc-400">
            {t('没有符合当前筛选条件的代理条目', 'No proxies match the current filters')}
          </div>
        ) : (
          <>
            {/* 移动端竖屏卡片列表（375px 零横向溢出） */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-200/80 bg-[var(--bg-surface)] px-3 py-2 text-xs dark:border-zinc-800 md:hidden">
              <div className="inline-flex items-center gap-2">
                <Checkbox
                  checked={allSelected}
                  indeterminate={someSelected}
                  onChange={(checked) => {
                    setSelected((prev) => {
                      const next = { ...prev };
                      for (const it of pagedItems) {
                        if (checked) next[it.id] = true;
                        else delete next[it.id];
                      }
                      return next;
                    });
                  }}
                  ariaLabel={t('全选当前页内置代理', 'Select all proxies on page')}
                />
                <span className="font-medium text-[var(--text-secondary)]">
                  {t('全选当前页', 'Select page')}
                </span>
              </div>
              <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                {selectedIds.length > 0
                  ? t(`已选 ${selectedIds.length} / ${filteredItems.length}`, `${selectedIds.length} / ${filteredItems.length} selected`)
                  : t(`共 ${filteredItems.length} 条`, `${filteredItems.length} total`)}
              </span>
            </div>
            <div className="stream-scroller min-h-0 flex-1 divide-y divide-zinc-200/70 overflow-y-auto dark:divide-zinc-800/70 md:hidden">
              {pagedItems.map((it) => {
                const km = kindMeta(it.kind, isEn);
                const ttlStr = formatRemainingTtl(it.expires_at, isEn);
                return (
                  <div key={it.id} className="space-y-1.5 px-3 py-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <Checkbox
                          checked={Boolean(selected[it.id])}
                          onChange={(c) => setSelected((prev) => ({ ...prev, [it.id]: c }))}
                          ariaLabel={t(`选择代理 ${it.label}`, `Select proxy ${it.label}`)}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium text-[var(--text-primary)]" title={it.label}>
                            {it.label}
                          </div>
                          <div className="truncate font-mono text-[11px] text-zinc-400" title={it.masked_url}>
                            {it.masked_url}
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <ToggleSwitch
                          size="sm"
                          checked={it.enabled}
                          onChange={(checked) => void handleToggle([it.id], checked)}
                          ariaLabel={t(`启用代理 ${it.label}`, `Toggle proxy ${it.label}`)}
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pl-6">
                      <Badge tone={km.tone}>{km.label}</Badge>
                      {ttlStr && <span className="font-mono text-[10px] text-zinc-400">{ttlStr}</span>}
                      {it.score > 0 ? (
                        <Badge tone={gradeTone(it.grade)}>
                          {t(`${it.score}分 · ${it.grade}`, `${it.score} · ${it.grade}`)}
                        </Badge>
                      ) : (
                        <Badge tone={it.available ? 'neutral' : 'rose'}>
                          {it.available ? t('待测活', 'Pending') : t('不可达', 'Unreachable')}
                        </Badge>
                      )}
                      {it.latency_ms > 0 && (
                        <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                          {Math.round(it.latency_ms)}ms
                        </span>
                      )}
                      {it.browser_compatible ? (
                        <Badge tone="emerald">{t('浏览器+协议', 'Browser + API')}</Badge>
                      ) : (
                        <span
                          className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400"
                          title={t(
                            'Chromium/Playwright 原生不支持带账密 SOCKS5；此类代理仅限纯协议模式 (ProtocolSession)，浏览器请用 HTTP 端口',
                            'Chromium/Playwright does not natively support authenticated SOCKS5; usable in ProtocolSession only. Use an HTTP port for Browser mode.'
                          )}
                        >
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>{t('仅协议', 'API Only')}</span>
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pl-6">
                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        <span
                          title={
                            it.exit_ip ||
                            (it.kind === 'residential_gateway'
                              ? t('按次轮换', 'Per-run rotation')
                              : t('未探测', 'Not probed'))
                          }
                          className="min-w-0 truncate font-mono text-[11px] text-[var(--text-secondary)]"
                        >
                          {it.exit_ip ||
                            (it.kind === 'residential_gateway'
                              ? t('按次轮换', 'Per-run rotation')
                              : t('未探测', 'Not probed'))}
                        </span>
                        {it.country && <Badge tone="blue" className="shrink-0">{it.country.toUpperCase()}</Badge>}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          title={t('立即测活与打分', 'Probe & score now')}
                          aria-label={t(`测活 ${it.label}`, `Probe ${it.label}`)}
                          disabled={probing}
                          onClick={() => void handleProbe([it.id])}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-hairline)] text-zinc-500 hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-40"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title={t('删除代理', 'Delete proxy')}
                          aria-label={t(`删除 ${it.label}`, `Delete ${it.label}`)}
                          onClick={() => void handleDelete([it.id])}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-hairline)] text-zinc-500 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {it.last_error && (
                      <div className="truncate pl-6 text-[10.5px] text-rose-500" title={it.last_error}>
                        {it.last_error}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="stream-scroller hidden min-h-0 flex-1 overflow-x-auto overflow-y-auto md:block">
              <table className="studio-table w-full min-w-[780px] table-fixed text-left text-xs">
              <colgroup>
                <col className="w-[36px]" />
                <col className="w-[12%]" />
                <col className="w-[22%]" />
                <col className="w-[18%]" />
                <col className="w-[14%]" />
                <col className="w-[12%]" />
                <col className="w-[78px]" />
                <col className="w-[82px]" />
              </colgroup>
              <thead className="sticky top-0 z-10 bg-[var(--bg-surface)]/95 backdrop-blur-xs shadow-[inset_0_-1px_0_0_var(--border-hairline)]">
                <tr className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
                  <th className="px-2.5">
                    <Checkbox
                      checked={allSelected}
                      indeterminate={someSelected}
                      onChange={(checked) => {
                        setSelected((prev) => {
                          const next = { ...prev };
                          for (const it of pagedItems) {
                            if (checked) next[it.id] = true;
                            else delete next[it.id];
                          }
                          return next;
                        });
                      }}
                      ariaLabel={t('全选当前页内置代理', 'Select all proxies on page')}
                    />
                  </th>
                  <th className="px-3 font-medium">{t('类型', 'Type')}</th>
                  <th className="px-3 font-medium">{t('名称 / 脱敏地址', 'Label / Masked URL')}</th>
                  <th className="px-3 font-medium">{t('出口 IP / 地区', 'Exit IP / Country')}</th>
                  <th className="px-3 font-medium">{t('纯净度 / 延迟', 'Purity / Latency')}</th>
                  <th className="px-3 font-medium">{t('兼容性', 'Compat')}</th>
                  <th className="px-3 font-medium">{t('启用', 'Enabled')}</th>
                  <th className="px-3 text-right font-medium">{t('操作', 'Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200/70 dark:divide-zinc-800/70">
                {pagedItems.map((it) => {
                  const km = kindMeta(it.kind, isEn);
                  const ttlStr = formatRemainingTtl(it.expires_at, isEn);
                  return (
                    <tr key={it.id} className="hover:bg-[var(--bg-muted)]/40">
                      <td className="px-2.5">
                        <Checkbox
                          checked={Boolean(selected[it.id])}
                          onChange={(c) => setSelected((prev) => ({ ...prev, [it.id]: c }))}
                          ariaLabel={t(`选择代理 ${it.label}`, `Select proxy ${it.label}`)}
                        />
                      </td>
                      <td className="px-3">
                        <div className="flex flex-wrap items-center gap-1">
                          <Badge tone={km.tone}>{km.label}</Badge>
                          {ttlStr && <span className="font-mono text-[10px] text-zinc-400">{ttlStr}</span>}
                        </div>
                      </td>
                      <td className="px-3">
                        <div className="truncate font-medium text-[var(--text-primary)]" title={it.label}>
                          {it.label}
                        </div>
                        <div className="truncate font-mono text-[11px] text-zinc-400" title={it.masked_url}>
                          {it.masked_url}
                        </div>
                      </td>
                      <td className="px-3">
                        <div className="flex items-center gap-1.5">
                          <span
                            title={
                              it.exit_ip ||
                              (it.kind === 'residential_gateway'
                                ? t('按次轮换', 'Per-run rotation')
                                : t('未探测', 'Not probed'))
                            }
                            className="min-w-0 truncate font-mono text-[var(--text-primary)]"
                          >
                            {it.exit_ip ||
                              (it.kind === 'residential_gateway'
                                ? t('按次轮换', 'Per-run rotation')
                                : t('未探测', 'Not probed'))}
                          </span>
                          {it.country && <Badge tone="blue" className="shrink-0">{it.country.toUpperCase()}</Badge>}
                        </div>
                        {it.last_error && (
                          <div className="truncate text-[10.5px] text-rose-500" title={it.last_error}>
                            {it.last_error}
                          </div>
                        )}
                      </td>
                      <td className="px-3 font-mono tabular-nums">
                        <div className="flex items-center gap-1.5">
                          {it.score > 0 ? (
                            <Badge tone={gradeTone(it.grade)}>
                              {t(`${it.score}分 · ${it.grade}`, `${it.score} · ${it.grade}`)}
                            </Badge>
                          ) : (
                            <Badge tone={it.available ? 'neutral' : 'rose'}>
                              {it.available ? t('待测活', 'Pending') : t('不可达', 'Unreachable')}
                            </Badge>
                          )}
                          {it.latency_ms > 0 && <span className="text-[11px] text-zinc-400">{Math.round(it.latency_ms)}ms</span>}
                        </div>
                      </td>
                      <td className="px-3">
                        {it.browser_compatible ? (
                          <Badge tone="emerald">{t('浏览器+协议', 'Browser + API')}</Badge>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400"
                            title={t(
                              'Chromium/Playwright 原生不支持带账密 SOCKS5；此类代理仅限纯协议模式 (ProtocolSession)，浏览器请用 HTTP 端口',
                              'Chromium/Playwright does not natively support authenticated SOCKS5; usable in ProtocolSession only. Use an HTTP port for Browser mode.'
                            )}
                          >
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            <span>{t('仅协议', 'API Only')}</span>
                          </span>
                        )}
                      </td>
                      <td className="px-3">
                        <ToggleSwitch
                          size="sm"
                          checked={it.enabled}
                          onChange={(checked) => void handleToggle([it.id], checked)}
                          ariaLabel={t(`启用代理 ${it.label}`, `Toggle proxy ${it.label}`)}
                        />
                      </td>
                      <td className="px-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            title={t('立即测活与打分', 'Probe & score now')}
                            disabled={probing}
                            onClick={() => void handleProbe([it.id])}
                            className="rounded-md p-1.5 text-zinc-500 hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-40"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title={t('删除代理', 'Delete proxy')}
                            onClick={() => void handleDelete([it.id])}
                            className="rounded-md p-1.5 text-zinc-500 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 cursor-pointer"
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
          </>
        )}
        {filteredItems.length > PAGE_SIZE && (
          <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-3 py-2 text-xs text-zinc-500">
            <span className="font-mono tabular-nums">
              {t(
                `第 ${page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, filteredItems.length)} 条 / 共 ${filteredItems.length} 条`,
                `${page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, filteredItems.length)} of ${filteredItems.length}`
              )}
            </span>
            <div className="flex items-center gap-1.5">
              <Button variant="secondary" size="sm" disabled={page <= 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>{t('上一页', 'Prev')}</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={(page + 1) * PAGE_SIZE >= filteredItems.length}
                onClick={() => setPage((p) => p + 1)}
              >
                <span>{t('下一页', 'Next')}</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* 导入静态代理弹窗 */}
      <Modal
        open={staticOpen}
        onClose={() => setStaticOpen(false)}
        title={t('粘贴静态代理列表（DPAPI 加密入库）', 'Import Static Proxies (DPAPI Encrypted)')}
        subtitle={t(
          '支持 http://user:pass@ip:port、socks5://ip:port、ip:port:user:pass、ip:port。',
          'Supports http://user:pass@ip:port, socks5://ip:port, ip:port:user:pass, and ip:port.'
        )}
        maxWidth="max-w-xl"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setStaticOpen(false)}>
              {t('取消', 'Cancel')}
            </Button>
            <Button variant="primary" size="sm" disabled={importingStatic || !staticText.trim()} onClick={() => void handleImportStatic()}>
              <span>{importingStatic ? t('导入中…', 'Importing...') : t('加密导入', 'Encrypt & Import')}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="space-y-1">
              <label className="font-medium text-zinc-700 dark:text-zinc-300">
                {t('缺省协议（当行内未写 http:// 或 socks5:// 时）', 'Default Scheme (when omitted in line)')}
              </label>
              <SelectMenu
                value={staticScheme}
                onChange={setStaticScheme}
                className="w-56"
                options={[
                  { value: 'http', label: t('HTTP（推荐：浏览器+协议全兼容）', 'HTTP (Recommended: Browser + API)') },
                  { value: 'https', label: 'HTTPS' },
                  { value: 'socks5', label: t('SOCKS5（带账密仅协议模式可用）', 'SOCKS5 (Auth: API mode only)') },
                ]}
              />
            </div>
            <div>
              <input
                ref={staticFileInputRef}
                type="file"
                accept=".txt,.csv"
                className="hidden"
                onChange={handleStaticFileRead}
              />
              <Button variant="secondary" size="sm" onClick={() => staticFileInputRef.current?.click()}>
                <Upload className="h-3.5 w-3.5" />
                <span>{t('从文件载入', 'Load File')}</span>
              </Button>
            </div>
          </div>
          <textarea
            rows={7}
            value={staticText}
            onChange={(e) => setStaticText(e.target.value)}
            placeholder={'http://user:pass@1.2.3.4:8080\n1.2.3.5:8080:user:pass\nsocks5://1.2.3.6:1080'}
            className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 font-mono text-xs text-[var(--text-primary)]"
          />
          <p className="text-[11px] text-zinc-500">
            {t(
              '提示：Chromium/Playwright 原生支持带账密的 HTTP 代理，不支持带账密的 SOCKS5 代理；若代理商同时提供 HTTP 与 SOCKS5 端口，请优先填 HTTP 端口。',
              'Tip: Chromium/Playwright supports authenticated HTTP proxies natively, but not authenticated SOCKS5. Prefer the HTTP port if your provider offers both.'
            )}
          </p>
        </div>
      </Modal>

      {/* 添加动态住宅网关弹窗 */}
      <Modal
        open={gwOpen}
        onClose={closeGwModal}
        title={t('添加动态住宅代理网关（按次自动 Sticky Session）', 'Add Residential Proxy Gateway (Auto Sticky Session)')}
        subtitle={t(
          '只需填 1 条网关入口，每次跑新号自动替换 {session} 生成独立住宅出口 IP。',
          'Configure one gateway endpoint. {session} rotates automatically per run for an isolated residential exit IP.'
        )}
        maxWidth="max-w-xl"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={closeGwModal}>
              {t('取消', 'Cancel')}
            </Button>
            <Button variant="primary" size="sm" disabled={savingGw || !gwUrl.trim()} onClick={() => void handleSaveGateway()}>
              <span>{savingGw ? t('保存中…', 'Saving...') : t('加密保存网关', 'Save Gateway')}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="flex min-h-4 items-center justify-between gap-2">
                <label className="font-medium text-zinc-700 dark:text-zinc-300">
                  {t('供应商模板预设', 'Provider Preset')}
                </label>
                {activePresetSafeUrl && (
                  <a
                    href={activePresetSafeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 rounded-sm text-[11px] font-medium text-[var(--accent-text)]/85 hover:text-[var(--accent-text)] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70"
                  >
                    <span>{activePreset?.url_label || t('官网', 'Website')}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                  </a>
                )}
              </div>
              <SelectMenu
                value={activePreset?.id || gwPreset}
                onChange={(v) => {
                  setGwPreset(v);
                  const found = effectivePresets.find((p) => p.id === v);
                  if (found) setGwTemplate(found.template);
                }}
                className="w-full"
                options={effectivePresets.map((p) => ({ value: p.id, label: p.label }))}
              />
            </div>
            <div className="space-y-1">
              <div className="flex min-h-4 items-center">
                <label htmlFor="gw-country-input" className="font-medium text-zinc-700 dark:text-zinc-300">
                  {t('目标出口国家代码', 'Target Country Code')}
                </label>
              </div>
              <input
                id="gw-country-input"
                value={gwCountry}
                onChange={(e) => setGwCountry(e.target.value)}
                placeholder="us / jp / sg / gb"
                className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono text-xs text-[var(--text-primary)]"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="gw-url-input" className="font-medium text-zinc-700 dark:text-zinc-300">
              {t('网关基础地址（含原始用户名与密码）', 'Gateway Base URL (with base username & password)')}
            </label>
            <input
              id="gw-url-input"
              value={gwUrl}
              onChange={(e) => setGwUrl(e.target.value)}
              placeholder={activePreset?.placeholder || 'http://api_user:password@gate1.eleip.cc:3000'}
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono text-xs text-[var(--text-primary)]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="gw-template-input" className="font-medium text-zinc-700 dark:text-zinc-300">
              {t('Session 用户名拼装模板（必须含 {session}）', 'Sticky Session Username Template (must include {session})')}
            </label>
            <input
              id="gw-template-input"
              value={gwTemplate}
              onChange={(e) => setGwTemplate(e.target.value)}
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono text-xs text-[var(--text-primary)]"
            />
            <div className="min-h-8 space-y-0.5 text-[11px] leading-4 text-zinc-500 dark:text-zinc-400">
              <p>{activePresetHint}</p>
              {activePresetPromo && (
                <p className="whitespace-nowrap font-medium text-zinc-700 dark:text-zinc-300">{activePresetPromo}</p>
              )}
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="gw-label-input" className="font-medium text-zinc-700 dark:text-zinc-300">
              {t('显示备注名（可选）', 'Display Label (optional)')}
            </label>
            <input
              id="gw-label-input"
              value={gwLabel}
              onChange={(e) => setGwLabel(e.target.value)}
              placeholder={t('如：美国住宅主线', 'e.g. US Residential Main')}
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)]"
            />
          </div>
        </div>
      </Modal>

      {/* 添加 API 动态提取链接弹窗 */}
      <Modal
        open={apiSrcOpen}
        onClose={() => setApiSrcOpen(false)}
        title={t('添加代理商 API 动态提取链接（自动补货 + TTL 过期）', 'Add API Extract Source (Auto-Replenish + TTL)')}
        subtitle={t(
          '支持返回纯文本 (ip:port / ip:port:u:p) 或 JSON 列表的短效代理提取接口；链接经 DPAPI 加密且强制防 SSRF。',
          'Supports plain text (ip:port / ip:port:u:p) or JSON proxy lists. URL is DPAPI encrypted with strict SSRF protection.'
        )}
        maxWidth="max-w-xl"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setApiSrcOpen(false)}>
              {t('取消', 'Cancel')}
            </Button>
            <Button variant="primary" size="sm" disabled={savingApiSrc || !apiSrcUrl.trim()} onClick={() => void handleSaveApiSource()}>
              <span>{savingApiSrc ? t('保存拉取中…', 'Saving & Pulling...') : t('加密保存', 'Save Source')}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="space-y-1">
            <label className="font-medium text-zinc-700 dark:text-zinc-300">
              {t('API 提取链接（仅限公网 HTTP/HTTPS）', 'API Extract URL (Public HTTP/HTTPS only)')}
            </label>
            <input
              value={apiSrcUrl}
              onChange={(e) => setApiSrcUrl(e.target.value)}
              placeholder="https://api.provider.com/get?num=5&format=txt&key=..."
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono text-xs text-[var(--text-primary)]"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('缺省协议', 'Default Scheme')}</label>
              <SelectMenu
                value={apiSrcScheme}
                onChange={setApiSrcScheme}
                className="w-full"
                options={[
                  { value: 'http', label: 'HTTP' },
                  { value: 'https', label: 'HTTPS' },
                  { value: 'socks5', label: 'SOCKS5' },
                ]}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('有效期 TTL (分钟)', 'TTL (minutes)')}</label>
              <input
                type="number"
                min={1}
                max={1440}
                value={apiSrcTtl}
                onChange={(e) => setApiSrcTtl(e.target.value)}
                className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono text-xs text-[var(--text-primary)]"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('最低补货水位', 'Min Available')}</label>
              <input
                type="number"
                min={1}
                max={100}
                value={apiSrcMinAvail}
                onChange={(e) => setApiSrcMinAvail(e.target.value)}
                className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono text-xs text-[var(--text-primary)]"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('备注名（可选）', 'Label (optional)')}</label>
            <input
              value={apiSrcLabel}
              onChange={(e) => setApiSrcLabel(e.target.value)}
              placeholder={t('如：美西短效动态池', 'e.g. US-West Short-Lived Pool')}
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)]"
            />
          </div>

          <ToggleSwitch
            size="sm"
            checked={apiSrcPullNow}
            onChange={setApiSrcPullNow}
            label={t('保存后立即拉取首批代理入池', 'Pull initial batch immediately after saving')}
          />
        </div>
      </Modal>

      {/* 添加机场订阅链接弹窗 */}
      <Modal
        open={subOpen}
        onClose={() => setSubOpen(false)}
        title={t('添加机场订阅链接（受控托管内核）', 'Add Subscription URL (Managed Kernel)')}
        subtitle={t(
          '订阅链接经 DPAPI 加密入库；启动托管后在动态隔离回环端口静默解析节点，关闭控制台即自动销毁子进程。',
          'URL is DPAPI encrypted. Managed kernel parses nodes on isolated loopback ports and auto-terminates when the console closes.'
        )}
        maxWidth="max-w-xl"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setSubOpen(false)}>
              {t('取消', 'Cancel')}
            </Button>
            <Button variant="primary" size="sm" disabled={savingSub || !subUrl.trim()} onClick={() => void handleSaveSubscription()}>
              <span>{savingSub ? t('保存中…', 'Saving...') : t('加密保存订阅', 'Save Subscription')}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div
            className={cn(
              'rounded-lg border px-3 py-2 text-[11.5px]',
              kernel.binary_exists
                ? 'border-emerald-200/80 bg-emerald-50/60 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-200'
                : 'border-amber-200/80 bg-amber-50/70 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/35 dark:text-amber-200'
            )}
          >
            {kernel.binary_exists
              ? t(
                  `受控代理内核 ${kernel.binary_label} 已就绪；保存后点击「启动订阅托管」即可将全部节点自动导入内置代理池。`,
                  `Managed kernel ${kernel.binary_label} is ready. Save and click "Start Kernel" to sync nodes into the built-in pool.`
                )
              : t(
                  `当前未检测到可选内核 ${kernel.binary_label}（MIT 协议，不随源码提交）；可先加密保存订阅链接，将 easy_proxies.exe 放入 bin/ 目录后一键启动托管。`,
                  `Optional kernel ${kernel.binary_label} not found (MIT licensed, excluded from git). Save the URL now, then place easy_proxies.exe in bin/ to start.`
                )}
          </div>

          <div className="space-y-1">
            <label className="font-medium text-zinc-700 dark:text-zinc-300">
              {t('订阅链接（仅限公网 HTTP/HTTPS）', 'Subscription URL (Public HTTP/HTTPS only)')}
            </label>
            <input
              value={subUrl}
              onChange={(e) => setSubUrl(e.target.value)}
              placeholder="https://sub.example.com/api/v1/client/subscribe?token=..."
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono text-xs text-[var(--text-primary)]"
            />
          </div>

          <div className="space-y-1">
            <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('备注名（可选）', 'Label (optional)')}</label>
            <input
              value={subLabel}
              onChange={(e) => setSubLabel(e.target.value)}
              placeholder={t('如：主力多地区机场', 'e.g. Primary Multi-Region Sub')}
              className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)]"
            />
          </div>
        </div>
      </Modal>

      {/* 动态代理源与受控订阅内核管理弹窗（告别表格上方常驻大卡片） */}
      <Modal
        open={sourcesOpen}
        onClose={() => setSourcesOpen(false)}
        title={t(`动态代理源与托管内核 (${sources.length})`, `Dynamic Sources & Managed Kernel (${sources.length})`)}
        subtitle={t(
          '统一管理 API 短效提取源与机场订阅托管内核，启停与节点同步均在此完成。',
          'Manage API extract sources and the subscription kernel in one place.'
        )}
        maxWidth="max-w-2xl"
        footer={
          <Button variant="secondary" size="sm" onClick={() => setSourcesOpen(false)}>
            {t('关闭', 'Close')}
          </Button>
        }
      >
        <div className="space-y-3 text-xs">
          {hasSubscriptions && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-3 py-2.5">
              <div className="flex items-center gap-2">
                <Badge tone={kernel.running ? 'emerald' : kernel.binary_exists ? 'neutral' : 'amber'}>
                  {kernel.running
                    ? t(`订阅内核运行中 · ${kernel.node_count} 节点`, `Kernel running · ${kernel.node_count} nodes`)
                    : kernel.binary_exists
                      ? t('订阅内核已就绪', 'Kernel ready')
                      : t(`未放置 ${kernel.binary_label}`, `Missing ${kernel.binary_label}`)}
                </Badge>
              </div>
              <div className="flex items-center gap-1.5">
                {kernel.running ? (
                  <>
                    <Button variant="secondary" size="sm" disabled={kernelBusy} onClick={() => void handleKernelAction('sync')}>
                      <RefreshCw className={cn('h-3.5 w-3.5', kernelBusy && 'animate-spin')} />
                      <span>{t('同步节点', 'Sync Nodes')}</span>
                    </Button>
                    <Button variant="danger" size="sm" disabled={kernelBusy} onClick={() => void handleKernelAction('stop')}>
                      <Square className="h-3 w-3" />
                      <span>{t('停止托管', 'Stop Kernel')}</span>
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={kernelBusy || !kernel.binary_exists || kernel.subscription_count === 0}
                    onClick={() => void handleKernelAction('start')}
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>{kernelBusy ? t('启动中…', 'Starting...') : t('启动订阅托管', 'Start Kernel')}</span>
                  </Button>
                )}
              </div>
            </div>
          )}
          {kernel.last_error && (
            <div className="flex items-center gap-1.5 rounded-lg border border-rose-200/80 bg-rose-50/70 px-3 py-2 text-[11px] text-rose-600 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-400">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="break-all">{kernel.last_error}</span>
            </div>
          )}
          {sources.length === 0 ? (
            <div className="py-6 text-center text-zinc-400">
              {t('暂无动态提取源或机场订阅', 'No dynamic API sources or subscriptions yet')}
            </div>
          ) : (
            <div className="space-y-2">
              {sources.map((src) => (
                <div
                  key={src.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Badge tone={src.kind === 'api_extract' ? 'blue' : 'emerald'}>
                      {src.kind === 'api_extract' ? t('API提取', 'API') : t('订阅', 'Sub')}
                    </Badge>
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[var(--text-primary)]" title={src.label}>
                        {src.label}
                      </div>
                      <div className="truncate font-mono text-[10.5px] text-zinc-400" title={src.masked_url}>
                        {src.masked_url}
                      </div>
                      {src.last_error ? (
                        <div className="truncate text-[10.5px] text-rose-500" title={src.last_error}>
                          {src.last_error}
                        </div>
                      ) : src.kind === 'api_extract' ? (
                        <div className="font-mono text-[10.5px] text-zinc-400">
                          {t(
                            `在池 ${src.active_entries} · 水位≥${src.min_available} · TTL ${src.ttl_minutes}m`,
                            `Active ${src.active_entries} · Min ≥${src.min_available} · TTL ${src.ttl_minutes}m`
                          )}
                        </div>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {src.kind === 'api_extract' && (
                      <button
                        type="button"
                        title={t('立即拉取新代理', 'Pull fresh proxies now')}
                        disabled={pullingId === src.id}
                        onClick={() => void handlePullSource(src.id)}
                        className="rounded-md p-1.5 text-zinc-500 hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-40"
                      >
                        <Download className={cn('h-3.5 w-3.5', pullingId === src.id && 'animate-bounce')} />
                      </button>
                    )}
                    <ToggleSwitch
                      size="sm"
                      checked={src.enabled}
                      onChange={(c) => void handleToggleSource(src.id, c)}
                      ariaLabel={t(`启用代理源 ${src.label}`, `Toggle source ${src.label}`)}
                    />
                    <button
                      type="button"
                      title={t('删除代理源', 'Delete source')}
                      onClick={() => void handleDeleteSource(src)}
                      className="rounded-md p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>

      {/* 目标站专项测活弹窗（将低频 URL 输入框移出主工具栏） */}
      <Modal
        open={probeTargetOpen}
        onClose={() => setProbeTargetOpen(false)}
        title={t('目标站专项测活', 'Target Site Probe')}
        subtitle={t(
          '填写目标注册页 URL，全量测活时将同步实测每个代理访问该站是否被 403 / CF 人机盾拦截。',
          'Enter a target sign-up URL to test whether each proxy passes 403 / Cloudflare checks on that site.'
        )}
        maxWidth="max-w-lg"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setProbeTargetOpen(false)}>
              {t('取消', 'Cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={probing}
              onClick={() => {
                setProbeTargetOpen(false);
                void handleProbe(selectedIds.length ? selectedIds : undefined, probeTargetUrl);
              }}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>
                {selectedIds.length
                  ? t(`测活已选 (${selectedIds.length})`, `Probe Selected (${selectedIds.length})`)
                  : t('开始全量专项测活', 'Probe All')}
              </span>
            </Button>
          </>
        }
      >
        <div className="space-y-2 text-xs">
          <label className="font-medium text-zinc-700 dark:text-zinc-300">
            {t('目标站 URL（留空仅测出口 IP 与纯净度）', 'Target URL (blank = exit IP & purity only)')}
          </label>
          <input
            value={probeTargetUrl}
            onChange={(e) => setProbeTargetUrl(e.target.value)}
            placeholder="https://example.com/sign-up"
            className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono text-xs text-[var(--text-primary)]"
          />
        </div>
      </Modal>
    </div>
  );
}
