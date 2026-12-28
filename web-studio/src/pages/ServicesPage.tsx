import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Award,
  Check,
  ChevronDown,
  Copy,
  Cpu,
  FlaskConical,
  Globe,
  Mail,
  MoreHorizontal,
  Network,
  Play,
  Plus,
  RotateCcw,
  Server,
  Shield,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getViewCache, setViewCache } from '../lib/cache';
import { copyText } from '../lib/clipboard';
import { useI18n } from '../lib/i18n';
import type {
  ConsoleMeta,
  ProxyHistoryRecord,
  ProxyHistorySiteStat,
  ProxyNodesResponse,
  ServiceItem,
  ServicesHealthResponse,
} from '../types';
import type { AssetStatPill } from './KeysVaultPage';
import {
  ActionMenu,
  Badge,
  Button,
  Card,
  Checkbox,
  Collapsible,
  CopyButton,
  EmptyState,
  InstantTooltip,
  Modal,
  SearchInput,
  SelectMenu,
  StatusDot,
  cn,
  useConfirm,
  useToast,
} from '../components/UiPrimitives';

interface IpScoreFactor {
  label: string;
  delta: number;
  tone: 'emerald' | 'amber' | 'rose' | 'neutral';
}

interface IpScoreResult {
  ok: boolean;
  label?: string;
  ip: string;
  proxy: string;
  score: number;
  grade: string;
  verdict: string;
  ip_type?: string;
  residential?: boolean;
  country?: string;
  country_code?: string;
  region?: string;
  city?: string;
  timezone?: string;
  isp?: string;
  org?: string;
  asn?: string;
  abuser_score?: number;
  signals?: Record<string, boolean>;
  factors?: IpScoreFactor[];
  target_probe?: { url: string; status_code: number; passed: boolean; latency_ms: number; detail: string } | null;
  sources?: string[];
  latency_ms?: number;
  error?: string;
}

interface IpScoreBatchResult {
  total: number;
  avg_score: number;
  grades: Record<string, number>;
  items: IpScoreResult[];
}

function gradeTone(grade: string): 'emerald' | 'blue' | 'amber' | 'rose' {
  if (grade === 'S') return 'emerald';
  if (grade === 'A') return 'blue';
  if (grade === 'B') return 'amber';
  return 'rose';
}

function IpScoreRing({ score, grade }: { score: number; grade: string }) {
  const { isEn } = useI18n();
  const clamped = Math.max(0, Math.min(100, score));
  const r = 30;
  const c = 2 * Math.PI * r;
  const off = c * (1 - clamped / 100);
  const stroke = grade === 'S' ? '#10b981' : grade === 'A' ? '#0ea5e9' : grade === 'B' ? '#f59e0b' : '#f43f5e';
  return (
    <div className="relative flex h-20 w-20 shrink-0 items-center justify-center">
      <svg className="h-20 w-20 -rotate-90" viewBox="0 0 72 72">
        <circle cx="36" cy="36" r={r} fill="none" stroke="currentColor" strokeWidth="6" className="text-zinc-200 dark:text-zinc-800" />
        <circle
          cx="36"
          cy="36"
          r={r}
          fill="none"
          stroke={stroke}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={off}
          className="transition-all duration-500"
        />
      </svg>
      <div className="absolute flex flex-col items-center leading-none">
        <span className="font-mono tabular-nums text-lg font-bold text-zinc-950 dark:text-zinc-50">{clamped}</span>
        <span className="mt-0.5 font-mono text-[10px] font-semibold text-zinc-500 dark:text-zinc-400">
          {isEn ? `Grade ${grade}` : `${grade} 级`}
        </span>
      </div>
    </div>
  );
}

const CAT_ICON: Record<string, React.ReactNode> = {
  mail: <Mail className="h-4 w-4" />,
  proxy: <Globe className="h-4 w-4" />,
  auth: <Shield className="h-4 w-4" />,
  self: <Server className="h-4 w-4" />,
  tool: <Cpu className="h-4 w-4" />,
  gateway: <Sparkles className="h-4 w-4" />,
};

const STATUS_META: Record<ServiceItem['status'], { zh: string; en: string; tone: 'emerald' | 'amber' | 'rose' | 'neutral' }> = {
  online: { zh: '在线正常', en: 'Online', tone: 'emerald' },
  degraded: { zh: '部分降级', en: 'Degraded', tone: 'amber' },
  offline: { zh: '服务离线', en: 'Offline', tone: 'rose' },
  standby: { zh: '按需待机', en: 'Standby', tone: 'neutral' },
};

const SERVICE_METRIC_LABELS: Record<string, { zh: string; en: string }> = {
  http: { zh: '状态码', en: 'HTTP' },
  db: { zh: '数据库', en: 'DB' },
  outlook_valid: { zh: 'Outlook 可用', en: 'Outlook Valid' },
  outlook_total: { zh: 'Outlook 总计', en: 'Outlook Total' },
  icloud_fresh: { zh: 'iCloud 新号', en: 'iCloud Fresh' },
  icloud_active: { zh: 'iCloud 活跃', en: 'iCloud Active' },
  icloud_total: { zh: 'iCloud 总计', en: 'iCloud Total' },
  token_ready: { zh: '鉴权令牌', en: 'Auth Token' },
  api_online: { zh: '调度 API', en: 'Control API' },
  pool_2323_online: { zh: '池 :2323', en: 'Pool :2323' },
  total_nodes: { zh: '总节点', en: 'Total Nodes' },
  available_nodes: { zh: '可用节点', en: 'Available' },
  clean_nodes: { zh: '已清洗', en: 'Clean' },
  uptime_s: { zh: '运行时长', en: 'Uptime' },
  active_jobs: { zh: '活跃任务', en: 'Active Jobs' },
  memory_mb: { zh: '内存占用', en: 'Memory' },
  python: { zh: 'Python', en: 'Python' },
  ddddocr: { zh: 'ddddocr', en: 'ddddocr' },
  opencv: { zh: 'OpenCV', en: 'OpenCV' },
  providers: { zh: '纳管供应商', en: 'Providers' },
  active_providers: { zh: '活跃供应商', en: 'Active' },
  total_keys: { zh: '密钥总数', en: 'Total Keys' },
  gateway_online: { zh: '本地网关', en: 'Gateway' },
  gateway_addr: { zh: '网关地址', en: 'Address' },
  gateway_version: { zh: '版本', en: 'Version' },
  tcp_open: { zh: '本机端口', en: 'Local Port' },
  total: { zh: '总计', en: 'Total' },
  valid: { zh: '已验活', en: 'Valid' },
  available: { zh: '可用', en: 'Available' },
  dead: { zh: '已失效', en: 'Dead' },
  residential_gateways: { zh: '住宅网关', en: 'Res Gateways' },
  browser_compatible: { zh: '浏览器兼容', en: 'Browser Compat' },
  active_mode: { zh: '当前启用', en: 'Active Mode' },
};

function formatServiceMetricValue(key: string, value: unknown, isEn: boolean): string {
  if (typeof value === 'boolean') {
    if (key === 'gateway_online') return value ? (isEn ? 'Online' : '在线') : (isEn ? 'Offline' : '离线');
    if (key === 'tcp_open') return value ? (isEn ? 'Listening' : '监听中') : (isEn ? 'Stopped' : '未启动');
    return value ? (isEn ? 'OK' : '正常') : (isEn ? 'Not Ready' : '未就绪');
  }
  if (key === 'uptime_s') {
    const s = Math.max(0, Number(value) || 0);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60}m`;
  }
  if (key === 'memory_mb') return `${value} MB`;
  if (typeof value === 'string') {
    const low = value.trim().toLowerCase();
    if (low === 'connected') return isEn ? 'Connected' : '已连接';
    if (low === 'disconnected') return isEn ? 'Disconnected' : '未连接';
  }
  return String(value);
}

function shortSiteName(site: string): string {
  return site.replace(/-register$/i, '');
}

function formatCompactTs(ts?: string): string {
  const s = (ts || '').trim().replace('T', ' ');
  if (!s) return '—';
  if (s.length >= 16 && s.startsWith('20')) {
    return s.slice(5, 16);
  }
  return s.slice(0, 16);
}

function formatHistoryTooltip(
  isEn: boolean,
  sites?: ProxyHistorySiteStat[],
  lastSuccessAt?: string,
  lastUsedAt?: string
): string {
  const parts: string[] = [];
  if (sites && sites.length > 0) {
    for (const s of sites) {
      parts.push(
        isEn
          ? `${s.site}: ${s.success_count}W/${s.fail_count}L${s.in_cooldown ? ' (cooling)' : ''}`
          : `${s.site}: 成${s.success_count}/败${s.fail_count}${s.in_cooldown ? '(冷却)' : ''}`
      );
    }
  }
  if (lastSuccessAt) {
    parts.push(isEn ? `Last win ${lastSuccessAt}` : `最近成号 ${lastSuccessAt}`);
  } else if (lastUsedAt) {
    parts.push(isEn ? `Last used ${lastUsedAt}` : `最近使用 ${lastUsedAt}`);
  }
  return parts.join(' · ');
}

function historyRecordTargets(rec: ProxyHistoryRecord): { proxy: string; ip: string; copyVal: string } {
  const proxy = rec.port !== null && rec.port !== undefined ? `http://127.0.0.1:${rec.port}` : '';
  const ip = (rec.exit_ip || '').trim();
  const copyVal = proxy || ip || rec.key;
  if (rec.port !== null && rec.port !== undefined && (rec.live || !ip)) {
    return { proxy, ip, copyVal };
  }
  return { proxy: '', ip: ip || rec.key, copyVal };
}

type ProxyStateFilter = 'all' | 'has_success' | 'clean' | 'residential' | 'cooldown' | 'available';
type ProxySortKey = 'port' | 'name' | 'attrs' | 'exit_ip' | 'history' | 'latency';
type HistStatusFilter = 'all' | 'with_success' | 'online' | 'cooldown';
type HistSortKey = 'score' | 'success' | 'rate' | 'last_success';

function InlineCopyCell({
  display,
  copyValue,
  title,
  onCopied,
  className,
}: {
  display: React.ReactNode;
  copyValue: string;
  title?: string;
  onCopied?: () => void;
  className?: string;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleClick = async () => {
    const ok = await copyText(copyValue);
    if (!ok) return;
    setCopied(true);
    onCopied?.();
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 1400);
  };

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      title={title || t(`点击复制 ${copyValue}`, `Click to copy ${copyValue}`)}
      className={cn(
        'group -mx-1.5 inline-flex max-w-full items-center gap-1 rounded-md px-1.5 py-1 text-left font-mono transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-800/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-border)]/50 cursor-pointer',
        className
      )}
    >
      <span className="truncate">{display}</span>
      {copied ? (
        <Check className="h-3 w-3 shrink-0 text-emerald-500" />
      ) : (
        <Copy className="h-3 w-3 shrink-0 text-zinc-400 opacity-35 transition-opacity group-hover:opacity-100" />
      )}
    </button>
  );
}

const SCORE_GRADE_LEGEND = [
  { grade: 'S', range: '≥85', zh: '极净住宅', en: 'Clean Res', tone: 'emerald' as const },
  { grade: 'A', range: '≥65', zh: '优质可用', en: 'Good', tone: 'blue' as const },
  { grade: 'B', range: '≥45', zh: '轻风控', en: 'Caution', tone: 'amber' as const },
  { grade: 'C/D', range: '<45', zh: '高危污染', en: 'High Risk', tone: 'rose' as const },
];

export function ServicesPage({
  meta,
  health,
  onReload,
  controlledTab,
  onSwitchProxiesTab,
  onSummary,
  refreshTick,
}: {
  meta?: ConsoleMeta | null;
  health: ServicesHealthResponse | null;
  onReload: (force?: boolean) => Promise<void>;
  controlledTab?: 'health' | 'proxies' | 'history';
  onSwitchProxiesTab?: (t: 'nodes' | 'history') => void;
  onSummary?: (pills: AssetStatPill[]) => void;
  refreshTick?: number;
}) {
  const { push } = useToast();
  const { t, isEn, localizeText } = useI18n();
  const confirm = useConfirm();
  const activeTab: 'health' | 'proxies' | 'history' = controlledTab ?? 'health';
  const [recoveringId, setRecoveringId] = useState<string | null>(null);
  const [proxies, setProxies] = useState<ProxyNodesResponse | null>(
    () => getViewCache<ProxyNodesResponse>('services:proxies')
  );
  const [cleaning, setCleaning] = useState(false);
  const [cleanModalOpen, setCleanModalOpen] = useState(false);
  const [cleanUrl, setCleanUrl] = useState('');
  const [residentialOnly, setResidentialOnly] = useState(false);
  const [cleanOut, setCleanOut] = useState('');
  const [diagOpen, setDiagOpen] = useState(false);
  const [proxyQuery, setProxyQuery] = useState('');
  const [proxyStateFilter, setProxyStateFilter] = useState<ProxyStateFilter>('all');
  const [proxySortBy, setProxySortBy] = useState<ProxySortKey>('history');
  const [proxySortDir, setProxySortDir] = useState<'asc' | 'desc'>('desc');
  const [batchSortBy, setBatchSortBy] = useState<'score' | 'ip' | 'latency'>('score');
  const [batchSortDir, setBatchSortDir] = useState<'asc' | 'desc'>('desc');

  // 历史战绩积分榜筛选与排序
  const [histQuery, setHistQuery] = useState('');
  const [histSiteFilter, setHistSiteFilter] = useState('all');
  const [histStatusFilter, setHistStatusFilter] = useState<HistStatusFilter>('all');
  const [histSortBy, setHistSortBy] = useState<HistSortKey>('score');
  const [histSortDir, setHistSortDir] = useState<'asc' | 'desc'>('desc');

  // 连通性实测台
  const [testTargetUrl, setTestTargetUrl] = useState('https://api.ipify.org?format=json');
  const [testProxyUrl, setTestProxyUrl] = useState('');
  const [testingProxy, setTestingProxy] = useState(false);
  const [proxyTestRes, setProxyTestRes] = useState<Record<string, unknown> | null>(null);

  const [testMailAddr, setTestMailAddr] = useState('');
  const [testingMail, setTestingMail] = useState(false);
  const [mailTestRes, setMailTestRes] = useState<Record<string, unknown> | null>(null);

  // PRO 代理池批量导入 & 剔除死节点
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importingProxies, setImportingProxies] = useState(false);
  const [pruningProxies, setPruningProxies] = useState(false);

  // IP 纯净度与风控打分台（单条 + 批量并发榜）
  const [scoreMode, setScoreMode] = useState<'single' | 'batch'>('single');
  const [scoreIpInput, setScoreIpInput] = useState('');
  const [scoreProxyInput, setScoreProxyInput] = useState('');
  const [scoreTargetInput, setScoreTargetInput] = useState('');
  const [scoringOne, setScoringOne] = useState(false);
  const [scoreRes, setScoreRes] = useState<IpScoreResult | null>(() => {
    const cached = getViewCache<IpScoreResult>('services:ipScore');
    return cached && cached.ok && cached.ip ? cached : null;
  });
  const [batchText, setBatchText] = useState('');
  const [scoringBatch, setScoringBatch] = useState(false);
  const [batchRes, setBatchRes] = useState<IpScoreBatchResult | null>(null);
  const [keepingClean, setKeepingClean] = useState(false);
  const manualScoreRef = useRef(false);

  const loadProxies = useCallback(async () => {
    try {
      const data = await apiFetch<ProxyNodesResponse>('/api/services/proxies');
      setProxies(data);
      setViewCache('services:proxies', data);
    } catch {
      // ignore if offline
    }
  }, []);

  const toggleProxySort = (col: ProxySortKey) => {
    if (proxySortBy === col) {
      setProxySortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setProxySortBy(col);
      setProxySortDir(col === 'history' || col === 'attrs' ? 'desc' : 'asc');
    }
  };

  const renderProxySortIcon = (col: ProxySortKey) => {
    if (proxySortBy !== col) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    return proxySortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    ) : (
      <ArrowUp className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    );
  };

  const toggleHistSort = (col: HistSortKey) => {
    if (histSortBy === col) {
      setHistSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setHistSortBy(col);
      setHistSortDir('desc');
    }
  };

  const renderHistSortIcon = (col: HistSortKey) => {
    if (histSortBy !== col) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    return histSortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    ) : (
      <ArrowUp className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    );
  };

  const toggleBatchSort = (col: 'score' | 'ip' | 'latency') => {
    if (batchSortBy === col) {
      setBatchSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setBatchSortBy(col);
      setBatchSortDir(col === 'score' ? 'desc' : 'asc');
    }
  };

  const renderBatchSortIcon = (col: 'score' | 'ip' | 'latency') => {
    if (batchSortBy !== col) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    return batchSortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    ) : (
      <ArrowUp className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    );
  };

  const topHistoryNodes = useMemo(() => {
    return (proxies?.history_records || []).filter((r) => r.success_count > 0).slice(0, 4);
  }, [proxies]);

  const filteredProxyNodes = useMemo(() => {
    const nodes = proxies?.nodes || [];
    const q = proxyQuery.trim().toLowerCase();
    const list = nodes.filter((n) => {
      if (proxyStateFilter === 'available' && (!n.available || n.blacklisted)) return false;
      if (proxyStateFilter === 'has_success' && (n.hist_success ?? 0) <= 0) return false;
      if (proxyStateFilter === 'residential' && !n.residential) return false;
      if (proxyStateFilter === 'clean' && !n.clean) return false;
      if (proxyStateFilter === 'cooldown' && !n.hist_in_cooldown && !n.blacklisted) return false;
      if (q && !`${n.port} ${n.name} ${n.exit_ip || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const dir = proxySortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (proxySortBy === 'port') {
        const diff = (Number(a.port || 0) - Number(b.port || 0)) * dir;
        if (diff !== 0) return diff;
      } else if (proxySortBy === 'name') {
        const diff = (a.name || '').localeCompare(b.name || '') * dir;
        if (diff !== 0) return diff;
      } else if (proxySortBy === 'attrs') {
        const wa = (a.residential ? 2 : 0) + (a.clean ? 1 : 0);
        const wb = (b.residential ? 2 : 0) + (b.clean ? 1 : 0);
        if (wa !== wb) return (wa - wb) * dir;
      } else if (proxySortBy === 'exit_ip') {
        const ia = (a.exit_ip || '').trim();
        const ib = (b.exit_ip || '').trim();
        if (ia && !ib) return -1;
        if (!ia && ib) return 1;
        const diff = ia.localeCompare(ib) * dir;
        if (diff !== 0) return diff;
      } else if (proxySortBy === 'history') {
        const sa = Number(a.hist_success ?? 0);
        const sb = Number(b.hist_success ?? 0);
        if (sa !== sb) return (sa - sb) * dir;
        const sca = Number(a.hist_score ?? 0);
        const scb = Number(b.hist_score ?? 0);
        if (sca !== scb) return (sca - scb) * dir;
        const fa = Number(a.hist_fail ?? 0);
        const fb = Number(b.hist_fail ?? 0);
        if (fa !== fb) return (fb - fa) * dir;
      } else if (proxySortBy === 'latency') {
        const la = Number(a.latency_ms || 0);
        const lb = Number(b.latency_ms || 0);
        if (la > 0 && lb > 0 && la !== lb) return (la - lb) * dir;
        if (la > 0 && lb <= 0) return -1;
        if (la <= 0 && lb > 0) return 1;
      }
      return Number(a.port || 0) - Number(b.port || 0);
    });
  }, [proxies, proxyQuery, proxyStateFilter, proxySortBy, proxySortDir]);

  const filteredHistoryRecords = useMemo(() => {
    const records = proxies?.history_records || [];
    const q = histQuery.trim().toLowerCase();
    const list = records.filter((r) => {
      if (histSiteFilter !== 'all' && !r.sites.some((s) => s.site === histSiteFilter)) return false;
      if (histStatusFilter === 'with_success' && r.success_count <= 0) return false;
      if (histStatusFilter === 'online' && (!r.live || !r.available)) return false;
      if (histStatusFilter === 'cooldown' && !r.in_cooldown) return false;
      if (q) {
        const sitesText = r.sites.map((s) => s.site).join(' ');
        const hay = `${r.key} ${r.port ?? ''} ${r.node_name} ${r.exit_ip} ${sitesText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const dir = histSortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (histSortBy === 'score') {
        if (a.score !== b.score) return (a.score - b.score) * dir;
        if (a.success_count !== b.success_count) return (a.success_count - b.success_count) * dir;
      } else if (histSortBy === 'success') {
        if (a.success_count !== b.success_count) return (a.success_count - b.success_count) * dir;
        if (a.score !== b.score) return (a.score - b.score) * dir;
      } else if (histSortBy === 'rate') {
        const ra = a.success_rate ?? -1;
        const rb = b.success_rate ?? -1;
        if (ra !== rb) return (ra - rb) * dir;
        if (a.success_count !== b.success_count) return (a.success_count - b.success_count) * dir;
      } else if (histSortBy === 'last_success') {
        const ta = a.last_success_at || '';
        const tb = b.last_success_at || '';
        if (ta && !tb) return -1;
        if (!ta && tb) return 1;
        const diff = ta.localeCompare(tb) * dir;
        if (diff !== 0) return diff;
      }
      return b.score - a.score || b.success_count - a.success_count;
    });
  }, [proxies, histQuery, histSiteFilter, histStatusFilter, histSortBy, histSortDir]);

  const sortedBatchItems = useMemo(() => {
    const list = batchRes?.items || [];
    const dir = batchSortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (batchSortBy === 'score') {
        const sa = Number(a.score ?? -1);
        const sb = Number(b.score ?? -1);
        if (sa !== sb) return (sa - sb) * dir;
      } else if (batchSortBy === 'ip') {
        const ia = (a.ip || a.label || '').trim();
        const ib = (b.ip || b.label || '').trim();
        const diff = ia.localeCompare(ib) * dir;
        if (diff !== 0) return diff;
      } else if (batchSortBy === 'latency') {
        const la = Number(a.latency_ms || 0);
        const lb = Number(b.latency_ms || 0);
        if (la > 0 && lb > 0 && la !== lb) return (la - lb) * dir;
        if (la > 0 && lb <= 0) return -1;
        if (la <= 0 && lb > 0) return 1;
      }
      return Number(b.score ?? -1) - Number(a.score ?? -1);
    });
  }, [batchRes, batchSortBy, batchSortDir]);

  const handleCopyFilteredProxies = async () => {
    const list = filteredProxyNodes.filter((n) => n.available && !n.blacklisted);
    if (!list.length) {
      push(t('当前筛选下没有可复制的在线代理节点', 'No available proxy nodes match current filter'), 'info');
      return;
    }
    const text = list
      .map((n) => (proxies?.source === 'easy_proxies' ? `http://127.0.0.1:${n.port}` : n.name))
      .join('\n');
    const ok = await copyText(text);
    if (ok) {
      push(t(`已复制 ${list.length} 个可用代理地址`, `Copied ${list.length} proxy URLs`), 'success');
    } else {
      push(t('剪贴板写入失败', 'Failed to write to clipboard'), 'error');
    }
  };

  const handleScoreSingle = useCallback(
    async (overrides?: { ip?: string; proxy?: string }) => {
      manualScoreRef.current = true;
      const ipToUse = (overrides?.ip !== undefined ? overrides.ip : scoreIpInput).trim();
      const proxyToUse = (overrides?.proxy !== undefined ? overrides.proxy : scoreProxyInput).trim();
      setScoringOne(true);
      try {
        const res = await apiFetch<IpScoreResult>('/api/services/ip-score', {
          method: 'POST',
          body: JSON.stringify({
            ip: ipToUse,
            proxy_url: proxyToUse,
            target_url: scoreTargetInput.trim(),
          }),
        });
        setScoreRes(res);
        if (res.ok && res.ip) {
          setViewCache('services:ipScore', res);
        }
        push(
          res.ok
            ? t(`IP ${res.ip} 综合纯净度 ${res.score} 分 (${res.grade} 级)`, `IP ${res.ip} purity score ${res.score} (Grade ${res.grade})`)
            : res.error || t('IP 打分失败', 'IP scoring failed'),
          res.ok ? 'success' : 'error'
        );
      } catch (e) {
        push(e instanceof Error ? e.message : t('IP 打分异常', 'IP scoring error'), 'error');
      } finally {
        setScoringOne(false);
      }
    },
    [push, scoreIpInput, scoreProxyInput, scoreTargetInput, t]
  );

  const handleScoreSingleRef = useRef(handleScoreSingle);
  handleScoreSingleRef.current = handleScoreSingle;

  useEffect(() => {
    void loadProxies();
  }, [loadProxies, health?.checked_at, refreshTick]);

  // 代理打分页挂载：优先消费从「历史战绩积分榜」带入的一键打分请求；否则尝试静默读取 5 分钟缓存评分
  useEffect(() => {
    if (activeTab !== 'proxies') return;
    const pending = getViewCache<{ proxy: string; ip: string } | null>('services:pendingIpScore');
    if (pending) {
      setViewCache('services:pendingIpScore', null);
      setScoreMode('single');
      setScoreProxyInput(pending.proxy);
      setScoreIpInput(pending.ip);
      void handleScoreSingleRef.current({ proxy: pending.proxy, ip: pending.ip });
      return;
    }
    let active = true;
    apiFetch<IpScoreResult>('/api/services/ip-score/current')
      .then((res) => {
        if (active && !manualScoreRef.current && res && res.ok && res.ip) {
          setScoreRes(res);
          setViewCache('services:ipScore', res);
        }
      })
      .catch(() => {
        // silent fallback: initial CTA panel stays visible
      });
    return () => {
      active = false;
    };
  }, [activeTab]);

  const handleRecover = async (svc: ServiceItem) => {
    if (meta?.edition === 'community') return;
    setRecoveringId(svc.id);
    try {
      const res = await apiFetch<{ ok: boolean; error?: string; stdout?: string }>('/api/services/recover', {
        method: 'POST',
        body: JSON.stringify({ service_id: svc.id }),
      });
      if (res.ok) {
        push(t(`${svc.name} 已成功拉起恢复`, `${svc.name} recovered successfully`), 'success');
      } else {
        push(res.error || res.stdout || t(`${svc.name} 自愈未就绪，请检查本机环境`, `${svc.name} not ready; check local environment`), 'error');
      }
      await Promise.all([onReload(true), loadProxies()]);
    } catch (e) {
      push(e instanceof Error ? e.message : t('拉起失败', 'Recovery failed'), 'error');
    } finally {
      setRecoveringId(null);
    }
  };

  const handleCleanNodes = async () => {
    if (meta?.edition === 'community') return;
    setCleaning(true);
    setCleanOut('');
    try {
      const res = await apiFetch<{ ok: boolean; output?: string; proxies?: ProxyNodesResponse }>(
        '/api/services/clean-nodes',
        {
          method: 'POST',
          body: JSON.stringify({
            clean_url: cleanUrl.trim(),
            residential_only: residentialOnly,
          }),
        }
      );
      if (res.proxies) setProxies(res.proxies);
      if (res.output) setCleanOut(res.output);
      push(
        res.ok
          ? t('代理池清洗 / 熔断重置已完成', 'Proxy pool cleaned and breakers reset')
          : t('代理池清洗返回非零状态', 'Proxy cleanup exited with non-zero status'),
        res.ok ? 'success' : 'error'
      );
      await onReload(true);
    } catch (e) {
      push(e instanceof Error ? e.message : t('执行代理清洗失败', 'Proxy cleanup failed'), 'error');
    } finally {
      setCleaning(false);
    }
  };

  const handleTestProxy = async () => {
    if (!testTargetUrl.trim()) return;
    setTestingProxy(true);
    setProxyTestRes(null);
    try {
      const res = await apiFetch<Record<string, unknown>>('/api/services/test-proxy', {
        method: 'POST',
        body: JSON.stringify({
          target_url: testTargetUrl.trim(),
          proxy_url: testProxyUrl.trim(),
        }),
      });
      setProxyTestRes(res);
      push(
        res.ok
          ? t(
              `代理连通正常 (HTTP ${res.status_code ?? 200} · ${res.latency_ms ?? 0}ms)`,
              `Proxy OK (HTTP ${res.status_code ?? 200} · ${res.latency_ms ?? 0}ms)`
            )
          : t(`代理测试失败：${res.error || res.detail || ''}`, `Proxy test failed: ${res.error || res.detail || ''}`),
        res.ok ? 'success' : 'error'
      );
    } catch (e) {
      push(e instanceof Error ? e.message : t('代理连通测试异常', 'Proxy test error'), 'error');
    } finally {
      setTestingProxy(false);
    }
  };

  const handleTestMail = async () => {
    setTestingMail(true);
    setMailTestRes(null);
    try {
      const res = await apiFetch<Record<string, unknown>>('/api/services/test-mail', {
        method: 'POST',
        body: JSON.stringify({ email: testMailAddr.trim() }),
      });
      setMailTestRes(res);
      push(
        res.ok
          ? t(`接码链路自测通过（${res.latency_ms ?? 0}ms）`, `Mail check passed (${res.latency_ms ?? 0}ms)`)
          : t(`接码测试失败：${res.error || res.detail || ''}`, `Mail check failed: ${res.error || res.detail || ''}`),
        res.ok ? 'success' : 'error'
      );
    } catch (e) {
      push(e instanceof Error ? e.message : t('邮箱接码测试异常', 'Mail test error'), 'error');
    } finally {
      setTestingMail(false);
    }
  };

  const handleImportProxies = async () => {
    if (meta?.edition === 'community') return;
    if (!importText.trim()) return;
    setImportingProxies(true);
    try {
      const res = await apiFetch<{ ok: boolean; added: number; invalid: number; total: number; proxies?: ProxyNodesResponse }>(
        '/api/services/proxies/import',
        { method: 'POST', body: JSON.stringify({ text: importText }) }
      );
      if (res.proxies) setProxies(res.proxies);
      push(
        t(
          `代理批量入库完成：新增 ${res.added} 条，忽略无效 ${res.invalid} 条，当前总计 ${res.total} 条`,
          `Imported proxies: ${res.added} added, ${res.invalid} invalid skipped, ${res.total} total`
        ),
        'success'
      );
      setImportText('');
      setImportOpen(false);
      await onReload(true);
    } catch (e) {
      push(e instanceof Error ? e.message : t('导入代理失败', 'Failed to import proxies'), 'error');
    } finally {
      setImportingProxies(false);
    }
  };

  const handlePruneDeadProxies = async () => {
    if (meta?.edition === 'community') return;
    const ok = await confirm({
      title: t('剔除全部离线代理节点？', 'Prune all offline proxy nodes?'),
      description: t(
        '将并发探测代理池并从 config.json 中移除所有离线或不可达节点。',
        'Probes the pool concurrently and removes unreachable nodes from config.json.'
      ),
      confirmText: t('确认剔除死节点', 'Prune Dead'),
      danger: true,
    });
    if (!ok) return;
    setPruningProxies(true);
    try {
      const res = await apiFetch<{ ok: boolean; kept: number; removed: number; proxies?: ProxyNodesResponse }>(
        '/api/services/proxies/prune-dead',
        { method: 'POST' }
      );
      if (res.proxies) setProxies(res.proxies);
      push(
        t(
          `清理完成：剔除 ${res.removed} 个死节点，保留 ${res.kept} 个可用节点`,
          `Pruned ${res.removed} dead nodes, kept ${res.kept} live nodes`
        ),
        'success'
      );
      await onReload(true);
    } catch (e) {
      push(e instanceof Error ? e.message : t('剔除死节点失败', 'Failed to prune dead nodes'), 'error');
    } finally {
      setPruningProxies(false);
    }
  };

  const handleScoreBatch = async (source: 'pool' | 'custom') => {
    const rawItems =
      source === 'custom'
        ? batchText
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
    if (source === 'custom' && !rawItems.length) {
      push(t('请先每行粘贴一个 IP 或代理 URL', 'Paste one IP or proxy URL per line first'), 'error');
      return;
    }
    const items = rawItems.slice(0, 24);
    setScoringBatch(true);
    try {
      const payload: Record<string, unknown> = {
        source,
        limit: source === 'custom' ? Math.min(20, items.length) : 10,
        target_url: scoreTargetInput.trim(),
      };
      if (source === 'custom') {
        payload.items = items;
      }
      const res = await apiFetch<IpScoreBatchResult>('/api/services/ip-score/batch', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setBatchRes(res);
      push(
        t(
          `批量打分完成：共 ${res.total ?? 0} 个节点，均分 ${res.avg_score ?? 0} 分`,
          `Batch scoring done: ${res.total ?? 0} nodes, avg ${res.avg_score ?? 0}`
        ),
        'success'
      );
    } catch (e) {
      push(e instanceof Error ? e.message : t('批量打分异常', 'Batch scoring error'), 'error');
    } finally {
      setScoringBatch(false);
    }
  };

  const handleKeepCleanProxies = async () => {
    if (meta?.edition === 'community') return;
    const evaluatedProxyItems = (batchRes?.items || []).filter(
      (it) => it.proxy && it.proxy !== 'direct' && it.proxy.includes('://')
    );
    if (batchRes && evaluatedProxyItems.length === 0) {
      push(
        t(
          '当前榜单为纯 IP 检测结果（不含代理节点 URL），无法直接修改代理池配置',
          'Current results are raw IPs without proxy URLs and cannot update the proxy pool'
        ),
        'info'
      );
      return;
    }
    const keepUrls = evaluatedProxyItems
      .filter((it) => it.ok && Number(it.score || 0) >= 70)
      .map((it) => it.proxy);
    const removeUrls = evaluatedProxyItems
      .filter((it) => !it.ok || Number(it.score || 0) < 70)
      .map((it) => it.proxy);
    const isPartialBatch = evaluatedProxyItems.length > 0;
    if (isPartialBatch && removeUrls.length === 0) {
      push(
        t(
          `已参评的 ${evaluatedProxyItems.length} 个代理节点全部 ≥70 分，无需剔除`,
          `All ${evaluatedProxyItems.length} scored proxies are >=70; none removed`
        ),
        'success'
      );
      return;
    }
    const ok = await confirm({
      title: isPartialBatch
        ? t(`剔除本次实测中 ${removeUrls.length} 个 <70 分低分节点？`, `Remove ${removeUrls.length} nodes scoring <70?`)
        : t('全量扫描提纯代理池？', 'Purify entire proxy pool?'),
      description: isPartialBatch
        ? t(
            `仅从 config.json 移除本次参评中低于 70 分的 ${removeUrls.length} 个节点（已通过的 ${keepUrls.length} 个与其余未参评节点将原样保留）。`,
            `Removes only the ${removeUrls.length} scored nodes below 70 from config.json (${keepUrls.length} passed and unscored nodes stay intact).`
          )
        : t(
            '确认立即全量扫描代理池并仅保留 ≥70 分 (A/S 级) 高纯节点写入 PRO config.json？',
            'Scan the full proxy pool and keep only >=70 (Grade A/S) clean nodes in PRO config.json?'
          ),
      confirmText: t('确认提纯写回', 'Confirm Purify'),
      danger: true,
    });
    if (!ok) return;
    setKeepingClean(true);
    try {
      const res = await apiFetch<{ ok: boolean; kept: number; removed: number; proxies?: ProxyNodesResponse }>(
        '/api/services/proxies/keep-clean',
        {
          method: 'POST',
          body: JSON.stringify({
            min_score: 70,
            keep_urls: keepUrls,
            remove_urls: removeUrls,
            partial_batch: isPartialBatch,
            target_url: scoreTargetInput.trim(),
          }),
        }
      );
      if (res.proxies) setProxies(res.proxies);
      push(
        t(
          `高纯提纯完成：保留 ${res.kept} 个节点，移除 ${res.removed} 个低分脏节点`,
          `Pool purified: kept ${res.kept} clean nodes, removed ${res.removed} low-score nodes`
        ),
        'success'
      );
      await onReload(true);
    } catch (e) {
      push(e instanceof Error ? e.message : t('提纯代理池失败', 'Failed to purify proxy pool'), 'error');
    } finally {
      setKeepingClean(false);
    }
  };

  const isEasyProxies = proxies?.source === 'easy_proxies' || meta?.features.easy_proxies;

  const handleQuickScoreNode = (proxyVal: string, exitIp: string) => {
    setScoreMode('single');
    setScoreProxyInput(proxyVal);
    setScoreIpInput(exitIp);
    void handleScoreSingle({ proxy: proxyVal, ip: exitIp });
  };

  const handleQuickScoreHistory = (rec: ProxyHistoryRecord) => {
    const target = historyRecordTargets(rec);
    if (activeTab === 'history' && onSwitchProxiesTab) {
      setViewCache('services:pendingIpScore', { proxy: target.proxy, ip: target.ip });
      onSwitchProxiesTab('nodes');
      return;
    }
    handleQuickScoreNode(target.proxy, target.ip);
  };

  const handleDetectCurrentExitIp = () => {
    setScoreMode('single');
    setScoreIpInput('');
    setScoreProxyInput('');
    void handleScoreSingle({ ip: '', proxy: '' });
  };

  const handleClearScoreRes = () => {
    manualScoreRef.current = true;
    setScoreRes(null);
    setViewCache('services:ipScore', null);
  };

  useEffect(() => {
    if (!onSummary) return;
    if (activeTab === 'proxies') {
      if (!proxies) {
        onSummary([]);
        return;
      }
      onSummary([
        {
          id: 'avail',
          label: t('可用', 'Live'),
          value: `${proxies.available}/${proxies.total}`,
          tone: proxies.online ? 'emerald' : 'amber',
          active: proxyStateFilter === 'available',
          onClick: () => setProxyStateFilter((f) => (f === 'available' ? 'all' : 'available')),
        },
        ...(proxies.clean_count > 0
          ? [
              {
                id: 'clean',
                label: t('纯净', 'Clean'),
                value: proxies.clean_count,
                tone: 'blue' as const,
                active: proxyStateFilter === 'clean',
                onClick: () => setProxyStateFilter((f) => (f === 'clean' ? 'all' : 'clean')),
              },
            ]
          : []),
        ...((proxies.history_summary?.with_success ?? 0) > 0
          ? [
              {
                id: 'succ',
                label: t('成号 IP', 'Winning IPs'),
                value: proxies.history_summary?.with_success ?? 0,
                tone: 'emerald' as const,
                active: proxyStateFilter === 'has_success',
                onClick: () => setProxyStateFilter((f) => (f === 'has_success' ? 'all' : 'has_success')),
              },
            ]
          : []),
      ]);
    } else if (activeTab === 'history') {
      const hs = proxies?.history_summary;
      if (!hs) {
        onSummary([]);
        return;
      }
      onSummary([
        {
          id: 'tracked',
          label: t('追踪 IP', 'Tracked IPs'),
          value: hs.total_keys ?? 0,
          tone: 'neutral',
          active: histStatusFilter === 'all',
          onClick: () => setHistStatusFilter('all'),
        },
        {
          id: 'with_succ',
          label: t('有成号', 'With Wins'),
          value: hs.with_success ?? 0,
          tone: 'emerald',
          active: histStatusFilter === 'with_success',
          onClick: () => setHistStatusFilter((f) => (f === 'with_success' ? 'all' : 'with_success')),
        },
        {
          id: 'cooldown',
          label: t('冷却中', 'Cooling'),
          value: hs.in_cooldown ?? 0,
          tone: (hs.in_cooldown ?? 0) > 0 ? 'amber' : 'neutral',
          active: histStatusFilter === 'cooldown',
          onClick: () => setHistStatusFilter((f) => (f === 'cooldown' ? 'all' : 'cooldown')),
        },
      ]);
    }
  }, [onSummary, activeTab, proxies, proxyStateFilter, histStatusFilter, t]);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-3 overflow-hidden">

      {/* Tab 1: 服务健康卡片网格（3×2 紧凑去重 + 连通性实测台，1280×740 一屏完整可见） */}
      {activeTab === 'health' && (
        <div className="stream-scroller flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pr-1">
          <div className="grid shrink-0 grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
            {health === null
              ? Array.from({ length: 6 }).map((_, idx) => (
                  <Card key={idx} className="flex h-[126px] animate-pulse flex-col justify-between p-3">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-1 items-center gap-2">
                          <div className="h-7 w-7 shrink-0 rounded-lg bg-zinc-200 dark:bg-zinc-800" />
                          <div className="flex-1 space-y-1.5">
                            <div className="h-3.5 w-28 rounded bg-zinc-200 dark:bg-zinc-800" />
                            <div className="h-2.5 w-36 rounded bg-zinc-100 dark:bg-zinc-800/70" />
                          </div>
                        </div>
                        <div className="h-5 w-16 rounded-md bg-zinc-200 dark:bg-zinc-800" />
                      </div>
                      <div className="mt-2.5 flex gap-1.5">
                        <div className="h-5 w-20 rounded-md bg-zinc-100 dark:bg-zinc-800/60" />
                        <div className="h-5 w-24 rounded-md bg-zinc-100 dark:bg-zinc-800/60" />
                      </div>
                    </div>
                    <div className="mt-2 flex items-center justify-between border-t border-zinc-100 pt-1.5 dark:border-zinc-800/80">
                      <div className="h-3 w-20 rounded bg-zinc-100 dark:bg-zinc-800/70" />
                      <div className="h-3 w-16 rounded bg-zinc-100 dark:bg-zinc-800/70" />
                    </div>
                  </Card>
                ))
              : (health.services || []).map((svc) => {
                  const isMagpieConfigOnly =
                    svc.id === 'magpie' &&
                    svc.metrics?.gateway_online === false &&
                    (Number(svc.metrics?.providers ?? 0) > 0 ||
                      Boolean(svc.metrics?.gateway_addr) ||
                      svc.status === 'online');
                  const effectiveStatus: ServiceItem['status'] = isMagpieConfigOnly ? 'standby' : svc.status;
                  const statusEntry = STATUS_META[effectiveStatus] || STATUS_META.standby;
                  const sm = isMagpieConfigOnly
                    ? { label: t('待机 · 仅配置', 'Standby · Config Only'), tone: 'amber' as const }
                    : { label: isEn ? statusEntry.en : statusEntry.zh, tone: statusEntry.tone };
                  const dotStatus: ServiceItem['status'] = isMagpieConfigOnly ? 'degraded' : effectiveStatus;
                  const rawEntries =
                    effectiveStatus === 'offline' || (effectiveStatus === 'standby' && !isMagpieConfigOnly)
                      ? []
                      : Object.entries(svc.metrics || {}).filter(([k, v]) => {
                          if (v === null || v === undefined || v === '') return false;
                          if (k === 'outlook_total' || k === 'icloud_total') return false;
                          if (k === 'gateway_addr' && svc.endpoint.includes(String(v))) return false;
                          if (k === 'http' && (effectiveStatus === 'standby' || Number(v) === 0)) return false;
                          return true;
                        });
                  const entries = rawEntries.length > 1 ? rawEntries.filter(([k]) => k !== 'http') : rawEntries;
                  const latencyText =
                    svc.latency_ms != null && svc.latency_ms > 0
                      ? `${svc.latency_ms} ms`
                      : effectiveStatus === 'standby'
                        ? t('待机', 'Standby')
                        : t('本机直连', 'Local Direct');
                  const localizedDetail = localizeText(svc.detail);
                  return (
                    <Card key={svc.id} className="flex flex-col justify-between p-3">
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 text-zinc-700 dark:border-zinc-800 dark:bg-zinc-800/70 dark:text-zinc-200">
                              {CAT_ICON[svc.category] || <Server className="h-3.5 w-3.5" />}
                            </div>
                            <div className="min-w-0 flex-1">
                              <h3 className="truncate text-[13px] font-semibold leading-tight text-zinc-950 dark:text-zinc-50" title={svc.name}>
                                {svc.name}
                              </h3>
                              <div className="mt-0.5 truncate font-mono text-[11px] leading-tight text-zinc-500 dark:text-zinc-400" title={svc.endpoint}>
                                {svc.endpoint}
                              </div>
                            </div>
                          </div>
                          <Badge tone={sm.tone} className="shrink-0">
                            <StatusDot status={dotStatus} />
                            <span>{sm.label}</span>
                          </Badge>
                        </div>

                        {entries.length > 0 ? (
                          <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px]" title={localizedDetail}>
                            {entries.slice(0, 6).map(([k, v]) => {
                              const metricMeta = SERVICE_METRIC_LABELS[k];
                              const metricLabel = metricMeta ? (isEn ? metricMeta.en : metricMeta.zh) : k;
                              return (
                                <span key={k} className="inline-flex items-center gap-1">
                                  <span className="text-zinc-500 dark:text-zinc-400">{metricLabel}</span>
                                  <span className="font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                                    {formatServiceMetricValue(k, v, isEn)}
                                  </span>
                                </span>
                              );
                            })}
                          </div>
                        ) : (
                          <p
                            className={cn(
                              'mt-2 truncate text-[12px]',
                              effectiveStatus === 'offline'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-zinc-500 dark:text-zinc-400'
                            )}
                            title={localizedDetail}
                          >
                            {localizedDetail}
                          </p>
                        )}
                      </div>

                      <div className="mt-2 flex items-center justify-between border-t border-zinc-100 pt-1.5 text-[11px] dark:border-zinc-800/80">
                        <span className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                          {t('延迟:', 'Latency:')} {latencyText}
                        </span>
                        {meta?.edition !== 'community' && svc.recoverable && effectiveStatus !== 'online' ? (
                          <Button
                            variant="primary"
                            size="sm"
                            className="h-6 px-2 text-[11px]"
                            disabled={recoveringId === svc.id}
                            onClick={() => handleRecover(svc)}
                          >
                            <Play className="h-2.5 w-2.5" />
                            <span>{recoveringId === svc.id ? t('拉起中…', 'Starting...') : t('一键自愈拉起', 'Auto-Recover')}</span>
                          </Button>
                        ) : null}
                      </div>
                    </Card>
                  );
                })}
          </div>

          {/* 连通性实测台（默认折叠，按需展开，不挤占服务卡片首屏空间） */}
          <Card className="shrink-0 overflow-hidden">
            <button
              type="button"
              onClick={() => setDiagOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--bg-muted)]/40 cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <FlaskConical className="h-4 w-4 text-violet-500" />
                <span className="text-[13px] font-semibold text-zinc-950 dark:text-zinc-50">
                  {t('连通性实测台（代理 / 接码）', 'Connectivity Diagnostics (Proxy / Mail)')}
                </span>
              </div>
              <ChevronDown className={cn('h-4 w-4 text-zinc-400 transition-transform duration-150', diagOpen && 'rotate-180')} />
            </button>
            <Collapsible open={diagOpen}>
              <div className="grid grid-cols-1 gap-3 border-t border-zinc-200/80 p-3 lg:grid-cols-2 dark:border-zinc-800">
                <div className="space-y-1.5 text-xs">
                  <div className="text-[12px] font-medium text-zinc-800 dark:text-zinc-200">
                    {t('1. 目标站代理连通实测', '1. Target Proxy Probe')}
                  </div>
                  <div className="flex flex-col gap-1.5 sm:flex-row">
                    <input
                      value={testTargetUrl}
                      onChange={(e) => setTestTargetUrl(e.target.value)}
                      placeholder={t('目标 URL (如 ipify)', 'Target URL (e.g. ipify)')}
                      title={t('目标探测 URL，例如 https://api.ipify.org?format=json', 'Target URL, e.g. https://api.ipify.org?format=json')}
                      className="h-8 min-w-0 flex-[1.5] rounded-lg border border-zinc-200 bg-white px-2 font-mono text-[11.5px] dark:border-zinc-700 dark:bg-zinc-950"
                    />
                    <input
                      value={testProxyUrl}
                      onChange={(e) => setTestProxyUrl(e.target.value)}
                      placeholder={t('指定代理（默认走池）', 'Proxy URL (blank = pool)')}
                      className="h-8 min-w-0 flex-1 rounded-lg border border-zinc-200 bg-white px-2 font-mono text-[11.5px] dark:border-zinc-700 dark:bg-zinc-950"
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      className="h-8 shrink-0 px-3"
                      disabled={testingProxy || !testTargetUrl.trim()}
                      onClick={() => void handleTestProxy()}
                    >
                      <span>{testingProxy ? t('实测中…', 'Testing...') : t('测连通', 'Test')}</span>
                    </Button>
                  </div>
                  {proxyTestRes && (
                    <div className="rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
                      <div className="flex items-center justify-between border-b border-zinc-100 px-2.5 py-1 text-[10.5px] text-zinc-500 dark:border-zinc-800/80 dark:text-zinc-400">
                        <span>{t('代理探测返回', 'Proxy Probe Response')}</span>
                        <div className="flex items-center gap-1">
                          <CopyButton text={JSON.stringify(proxyTestRes, null, 2)} label={t('复制', 'Copy')} />
                          <button
                            type="button"
                            onClick={() => setProxyTestRes(null)}
                            title={t('关闭结果', 'Close output')}
                            className="rounded p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <pre className="stream-scroller max-h-40 overflow-auto p-2 font-mono text-[11px]">
                        {JSON.stringify(proxyTestRes, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>

                <div className="space-y-1.5 text-xs lg:border-l lg:border-zinc-200/80 lg:pl-3 dark:lg:border-zinc-800">
                  <div className="text-[12px] font-medium text-zinc-800 dark:text-zinc-200">
                    {t('2. 接码链路在线自测（MailHub / IMAP / CF）', '2. Mail Inbox Self-Test (MailHub / IMAP / CF)')}
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      value={testMailAddr}
                      onChange={(e) => setTestMailAddr(e.target.value)}
                      placeholder={t('可选：指定邮箱收件箱，留空测默认接码源', 'Optional: target email (blank = default provider)')}
                      className="h-8 min-w-0 flex-1 rounded-lg border border-zinc-200 bg-white px-2.5 font-mono text-[11.5px] dark:border-zinc-700 dark:bg-zinc-950"
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      className="h-8 shrink-0 px-3"
                      disabled={testingMail}
                      onClick={() => void handleTestMail()}
                    >
                      <span>{testingMail ? t('探测中…', 'Testing...') : t('测接码', 'Test Mail')}</span>
                    </Button>
                  </div>
                  {mailTestRes && (
                    <div className="rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
                      <div className="flex items-center justify-between border-b border-zinc-100 px-2.5 py-1 text-[10.5px] text-zinc-500 dark:border-zinc-800/80 dark:text-zinc-400">
                        <span>{t('接码探测返回', 'Mail Probe Response')}</span>
                        <div className="flex items-center gap-1">
                          <CopyButton text={JSON.stringify(mailTestRes, null, 2)} label={t('复制', 'Copy')} />
                          <button
                            type="button"
                            onClick={() => setMailTestRes(null)}
                            title={t('关闭结果', 'Close output')}
                            className="rounded p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <pre className="stream-scroller max-h-40 overflow-auto p-2 font-mono text-[11px]">
                        {JSON.stringify(mailTestRes, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              </div>
            </Collapsible>
          </Card>
        </div>
      )}

      {/* Tab 2: 节点池与打分（左侧固定清爽宽 IP 打分台 + 右侧宽敞代理节点池） */}
      {activeTab === 'proxies' && (
        <div className="stream-scroller grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto lg:grid-cols-[316px_minmax(0,1fr)] lg:overflow-hidden xl:grid-cols-[328px_minmax(0,1fr)] 2xl:grid-cols-[376px_minmax(0,1fr)]">
          {/* 左侧：IP 纯净度与风控打分台 */}
          <Card data-tour="proxies-score-card" className="flex shrink-0 flex-col overflow-hidden lg:min-h-0">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-200/80 px-3.5 py-2.5 dark:border-zinc-800">
              <div className="flex min-w-0 items-center gap-2">
                <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-500" />
                <div className="min-w-0">
                  <h2 className="truncate text-xs font-semibold text-zinc-950 dark:text-zinc-50">
                    {t('IP 纯净度与风控打分台', 'IP Purity & Risk Scorer')}
                  </h2>
                </div>
              </div>
              <div className="inline-flex shrink-0 rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 text-[11px] dark:border-zinc-800 dark:bg-zinc-900">
                {[
                  { id: 'single' as const, label: t('单 IP', 'Single') },
                  { id: 'batch' as const, label: t('批量榜', 'Batch') },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setScoreMode(m.id)}
                    className={cn(
                      'rounded-md px-2 py-0.5 font-medium transition-colors cursor-pointer',
                      scoreMode === m.id
                        ? 'bg-zinc-900 text-white dark:bg-zinc-800 dark:text-zinc-50 dark:ring-1 dark:ring-white/10'
                        : 'text-zinc-600 dark:text-zinc-400'
                    )}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="stream-scroller min-h-0 flex-1 overflow-y-auto p-3.5 text-xs">
              {scoreMode === 'single' ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      value={scoreIpInput}
                      onChange={(e) => setScoreIpInput(e.target.value)}
                      placeholder={t('指定 IP（留空测当前出口）', 'IP (blank = current exit)')}
                      className="h-8 rounded-lg border border-zinc-200 bg-white px-2.5 font-mono text-xs dark:border-zinc-700 dark:bg-zinc-950"
                    />
                    <input
                      value={scoreProxyInput}
                      onChange={(e) => setScoreProxyInput(e.target.value)}
                      placeholder={t('指定代理 URL（可选）', 'Proxy URL (optional)')}
                      className="h-8 rounded-lg border border-zinc-200 bg-white px-2.5 font-mono text-xs dark:border-zinc-700 dark:bg-zinc-950"
                    />
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={scoreTargetInput}
                      onChange={(e) => setScoreTargetInput(e.target.value)}
                      placeholder={t('附加目标站放行实测（可选 URL）', 'Target site pass-rate URL (optional)')}
                      className="h-8 flex-1 rounded-lg border border-zinc-200 bg-white px-2.5 font-mono text-xs dark:border-zinc-700 dark:bg-zinc-950"
                    />
                    <Button variant="primary" size="sm" disabled={scoringOne} onClick={() => void handleScoreSingle()} className="h-8 shrink-0">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>{scoringOne ? t('打分中…', 'Scoring...') : t('检测打分', 'Score')}</span>
                    </Button>
                  </div>

                  {scoreRes ? (
                    <div className="rounded-xl border border-zinc-200/90 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-900/50">
                      <div className="flex items-start gap-2.5">
                        <IpScoreRing score={scoreRes.score} grade={scoreRes.grade} />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-start justify-between gap-1.5">
                            <div className="flex min-w-0 flex-wrap items-center gap-1">
                              <span className="truncate font-mono text-[13px] font-semibold text-zinc-950 dark:text-zinc-50">
                                {scoreRes.ip || t('探测失败', 'Probe Failed')}
                              </span>
                              <Badge tone={gradeTone(scoreRes.grade)}>
                                {isEn ? `Grade ${scoreRes.grade}` : `${scoreRes.grade} 级`}
                              </Badge>
                            </div>
                            <button
                              type="button"
                              onClick={handleClearScoreRes}
                              title={t('清空评分结果', 'Clear score result')}
                              className="shrink-0 rounded p-1 text-zinc-400 transition-colors hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                            >
                              <RotateCcw className="h-3 w-3" />
                            </button>
                          </div>
                          <div className="flex flex-wrap items-center gap-1">
                            {scoreRes.ip_type && (
                              <Badge tone={scoreRes.residential ? 'emerald' : 'amber'}>{scoreRes.ip_type}</Badge>
                            )}
                            {scoreRes.asn && <Badge tone="neutral">{scoreRes.asn}</Badge>}
                          </div>
                          <div className="text-[11.5px] leading-snug text-zinc-700 dark:text-zinc-300">{scoreRes.verdict}</div>
                          <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono text-[10.5px] text-zinc-500">
                            <span>{t('位置:', 'Geo:')} {[scoreRes.country, scoreRes.region, scoreRes.city].filter(Boolean).join('·') || '—'}</span>
                            <span>ISP: {scoreRes.isp || '—'}</span>
                            <span>{t('时区:', 'TZ:')} {scoreRes.timezone || '—'}</span>
                            <span>{t('滥用:', 'Abuse:')} {scoreRes.abuser_score ?? 0}</span>
                            {scoreRes.latency_ms ? <span>{scoreRes.latency_ms}ms</span> : null}
                          </div>
                        </div>
                      </div>

                      {scoreRes.target_probe && (
                        <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-zinc-200/80 bg-white px-2.5 py-1.5 text-[11px] dark:border-zinc-800 dark:bg-zinc-950/70">
                          <span className="truncate font-mono text-zinc-500" title={scoreRes.target_probe.url}>
                            {scoreRes.target_probe.url}
                          </span>
                          <Badge tone={scoreRes.target_probe.passed ? 'emerald' : 'rose'} className="shrink-0">
                            {scoreRes.target_probe.detail} · {scoreRes.target_probe.latency_ms}ms
                          </Badge>
                        </div>
                      )}

                      {scoreRes.factors && scoreRes.factors.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1 border-t border-zinc-200/80 pt-2 dark:border-zinc-800">
                          {scoreRes.factors.map((f, i) => (
                            <Badge
                              key={i}
                              tone={
                                f.tone === 'emerald'
                                  ? 'emerald'
                                  : f.tone === 'rose'
                                    ? 'rose'
                                    : f.tone === 'amber'
                                      ? 'amber'
                                      : 'neutral'
                              }
                            >
                              <span>{f.label}</span>
                              <span className="font-mono">{f.delta === 0 ? '±0' : f.delta}</span>
                            </Badge>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2.5 rounded-xl border border-zinc-200/90 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-900/50">
                      <div className="space-y-1">
                        <div className="text-[12px] font-semibold text-zinc-900 dark:text-zinc-100">
                          {t('实时出口纯净度与风控评估', 'Live Exit IP Purity & Risk Check')}
                        </div>
                        <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                          {t(
                            '综合 ASN 归属、住宅/机房指纹、代理黑名单与历史滥用分，留空输入框可直接探测当前默认出口 IP。',
                            'Evaluates ASN, residential/datacenter type, proxy blacklists, and abuse history. Leave inputs blank to check current exit IP.'
                          )}
                        </p>
                      </div>
                      <Button
                        variant="primary"
                        size="md"
                        className="w-full"
                        disabled={scoringOne}
                        onClick={handleDetectCurrentExitIp}
                      >
                        <ShieldCheck className="h-4 w-4" />
                        <span>{scoringOne ? t('正在探测当前出口 IP…', 'Detecting exit IP...') : t('一键检测当前出口 IP', 'Check Current Exit IP')}</span>
                      </Button>
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        {SCORE_GRADE_LEGEND.map((g) => (
                          <Badge key={g.grade} tone={g.tone} className="px-1.5 py-0.5 text-[10.5px]">
                            <span className="font-mono font-semibold">{g.grade}</span>
                            <span className="opacity-80">{g.range}</span>
                            <span>{isEn ? g.en : g.zh}</span>
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 高分历史战绩 IP 快捷实测（仅母港开启 ip_state 历史聚合时展示） */}
                  {meta?.edition === 'mother' && (
                  <div className="space-y-2 rounded-xl border border-zinc-200/80 bg-zinc-50/40 p-3 dark:border-zinc-800/80 dark:bg-zinc-900/30">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5 text-[11.5px] font-semibold text-zinc-800 dark:text-zinc-200">
                        <Award className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                        <span className="truncate">{t('高分战绩 IP 快捷实测', 'Top-Scoring IP Quick Check')}</span>
                      </div>
                      {onSwitchProxiesTab && (
                        <button
                          type="button"
                          onClick={() => onSwitchProxiesTab('history')}
                          className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-[11px] font-medium text-blue-600 transition-colors hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 cursor-pointer"
                        >
                          <span>{t('全部积分榜', 'Leaderboard')}</span>
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      )}
                    </div>

                    {topHistoryNodes.length > 0 ? (
                      <div className="space-y-1">
                        {topHistoryNodes.map((rec) => {
                          const primaryLabel = rec.port !== null && rec.port !== undefined ? `:${rec.port}` : rec.exit_ip || rec.key;
                          const subLabel = rec.node_name || (rec.port !== null ? rec.exit_ip : '');
                          return (
                            <button
                              key={rec.key}
                              type="button"
                              disabled={scoringOne}
                              onClick={() => handleQuickScoreHistory(rec)}
                              title={t(
                                `点击立即检测 ${primaryLabel}${subLabel ? ` (${subLabel})` : ''}`,
                                `Click to score ${primaryLabel}${subLabel ? ` (${subLabel})` : ''}`
                              )}
                              className="flex w-full items-center justify-between gap-2 rounded-lg border border-zinc-200/80 bg-white px-2.5 py-1.5 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/40 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-950/70 dark:hover:border-blue-800/80 dark:hover:bg-blue-950/20 cursor-pointer"
                            >
                              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                                <StatusDot status={rec.live && rec.available ? 'online' : 'standby'} />
                                <span className="shrink-0 font-mono text-[11.5px] font-medium text-zinc-900 dark:text-zinc-100">
                                  {primaryLabel}
                                </span>
                                {subLabel && (
                                  <span className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                                    {subLabel}
                                  </span>
                                )}
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
                                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                                  {t(`成 ${rec.success_count} 次`, `${rec.success_count}W`)}
                                </span>
                                <span className="text-zinc-400 dark:text-zinc-500">·</span>
                                <span className="text-zinc-600 dark:text-zinc-300">
                                  {t(`积分 ${rec.score}`, `Pts ${rec.score}`)}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="py-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                        {t(
                          '暂无成号战绩记录，完成首次注册任务后将自动推荐高分出口节点。',
                          'No winning IP history yet. Top nodes will appear after your first successful run.'
                        )}
                      </div>
                    )}
                  </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <textarea
                    rows={3}
                    value={batchText}
                    onChange={(e) => setBatchText(e.target.value)}
                    placeholder={t(
                      '可选：粘贴自定义 IP 或代理 URL（每行一条，最多 20 条）\n1.1.1.1\nhttp://127.0.0.1:7897',
                      'Optional: paste IPs or proxy URLs (one per line, max 20)\n1.1.1.1\nhttp://127.0.0.1:7897'
                    )}
                    className="w-full rounded-lg border border-zinc-200 bg-white p-2 font-mono text-[11px] dark:border-zinc-700 dark:bg-zinc-950"
                  />
                  <input
                    value={scoreTargetInput}
                    onChange={(e) => setScoreTargetInput(e.target.value)}
                    placeholder={t('可选：统一附加目标站放行探测 URL', 'Optional: target pass-rate URL')}
                    className="h-8 w-full rounded-lg border border-zinc-200 bg-white px-2.5 font-mono text-xs dark:border-zinc-700 dark:bg-zinc-950"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    <Button variant="primary" size="sm" disabled={scoringBatch} onClick={() => void handleScoreBatch('pool')}>
                      <span>{scoringBatch ? t('打分中…', 'Scoring...') : t('代理池前 10 打分', 'Score Top 10 Pool')}</span>
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={scoringBatch || !batchText.trim()}
                      onClick={() => void handleScoreBatch('custom')}
                    >
                      <span>{t('粘贴列表打分', 'Score Custom List')}</span>
                    </Button>
                    {meta?.edition === 'pro' && batchRes && (
                      <Button variant="secondary" size="sm" disabled={keepingClean} onClick={handleKeepCleanProxies}>
                        <ShieldCheck className="h-3 w-3" />
                        <span>{keepingClean ? t('提纯中…', 'Purifying...') : t('仅留 ≥70 分', 'Keep >=70')}</span>
                      </Button>
                    )}
                  </div>

                  {batchRes ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone="neutral">{t('总计', 'Total')} {batchRes.total ?? 0}</Badge>
                        <Badge tone="blue">{t('均分', 'Avg')} {batchRes.avg_score ?? 0}</Badge>
                        <Badge tone="emerald">S {batchRes.grades?.S || 0}</Badge>
                        <Badge tone="blue">A {batchRes.grades?.A || 0}</Badge>
                        <Badge tone="amber">B {batchRes.grades?.B || 0}</Badge>
                        <Badge tone="amber">C {batchRes.grades?.C || 0}</Badge>
                        <Badge tone="rose">D {batchRes.grades?.D || 0}</Badge>
                      </div>
                      <div className="overflow-hidden rounded-lg border border-zinc-200 dark:border-zinc-800">
                        <table className="studio-table w-full table-fixed text-left text-[11px]">
                          <colgroup>
                            <col className="w-[74px]" />
                            <col />
                            <col className="w-[68px]" />
                          </colgroup>
                          <thead>
                            <tr className="border-b border-zinc-200 bg-zinc-50/80 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/60">
                              <th className="whitespace-nowrap px-2 py-1.5 font-medium">
                                <button
                                  type="button"
                                  onClick={() => toggleBatchSort('score')}
                                  className={cn(
                                    'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                                    batchSortBy === 'score' && 'text-zinc-900 dark:text-zinc-100'
                                  )}
                                >
                                  <span>{t('评级', 'Grade')}</span>
                                  {renderBatchSortIcon('score')}
                                </button>
                              </th>
                              <th className="whitespace-nowrap px-2 py-1.5 font-medium">
                                <button
                                  type="button"
                                  onClick={() => toggleBatchSort('ip')}
                                  className={cn(
                                    'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                                    batchSortBy === 'ip' && 'text-zinc-900 dark:text-zinc-100'
                                  )}
                                >
                                  <span>{t('出口 IP / 节点', 'Exit IP / Node')}</span>
                                  {renderBatchSortIcon('ip')}
                                </button>
                              </th>
                              <th className="whitespace-nowrap px-2 py-1.5 text-right font-medium">
                                <button
                                  type="button"
                                  onClick={() => toggleBatchSort('latency')}
                                  className={cn(
                                    'ml-auto inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                                    batchSortBy === 'latency' && 'text-zinc-900 dark:text-zinc-100'
                                  )}
                                >
                                  <span>{t('耗时', 'Latency')}</span>
                                  {renderBatchSortIcon('latency')}
                                </button>
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                            {sortedBatchItems.map((it, idx) => (
                              <tr key={`${it.label}-${idx}`} className="hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40">
                                <td className="whitespace-nowrap px-2 py-1.5">
                                  <Badge tone={gradeTone(it.grade)}>
                                    {it.grade}·{it.score}
                                  </Badge>
                                </td>
                                <td className="truncate px-2 py-1.5" title={`${it.label || it.proxy} · ${it.isp || ''}`}>
                                  <div className="truncate font-mono text-zinc-800 dark:text-zinc-200">{it.ip || it.label || '—'}</div>
                                  <div className="truncate text-[10px] text-zinc-500 dark:text-zinc-400">
                                    {it.ip_type || it.error || '—'} · {[it.country_code, it.city].filter(Boolean).join('/')}
                                  </div>
                                </td>
                                <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                                  {it.latency_ms ? `${it.latency_ms}ms` : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2 rounded-xl border border-zinc-200/80 bg-zinc-50/60 p-3 dark:border-zinc-800 dark:bg-zinc-900/40">
                      <div className="text-[11.5px] font-medium text-zinc-700 dark:text-zinc-300">
                        {t('评级基准说明', 'Grading Reference')}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {SCORE_GRADE_LEGEND.map((g) => (
                          <Badge key={g.grade} tone={g.tone} className="px-1.5 py-0.5 text-[10.5px]">
                            <span className="font-mono font-semibold">{g.grade}</span>
                            <span className="opacity-80">{g.range}</span>
                            <span>{isEn ? g.en : g.zh}</span>
                          </Badge>
                        ))}
                      </div>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {t(
                          '点击「代理池前 10 打分」并发探测当前在线端口，或在上方粘贴自定义 IP / 代理列表按分排序。',
                          'Click "Score Top 10 Pool" to benchmark active ports concurrently, or paste custom IPs/proxies above.'
                        )}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </Card>

          {/* 右侧：开源社区版显示纯净度评级与风控指引；PRO/母港显示节点池明细与清洗面板 */}
          {meta?.edition === 'community' ? (
            <Card className="flex min-h-0 flex-col overflow-hidden p-4">
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-200/80 pb-3 dark:border-zinc-800">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-emerald-500" />
                  <h2 className="text-xs font-semibold text-zinc-950 dark:text-zinc-50">
                    {t('开源社区版 · 出口 IP 风控评级指南', 'Community Edition · Exit IP Risk Grading Guide')}
                  </h2>
                </div>
                <Badge tone="emerald">{t('单通道独立纯净检测', 'Single-Channel Purity Check')}</Badge>
              </div>
              <div className="stream-scroller mt-3.5 flex-1 space-y-3 overflow-y-auto text-xs text-zinc-600 dark:text-zinc-300">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/40 p-3 dark:border-emerald-900/50 dark:bg-emerald-950/20">
                    <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                      {t('S 级 (≥ 85 分) · 极净住宅', 'Grade S (>= 85) · Clean Residential')}
                    </div>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-zinc-600 dark:text-zinc-400">
                      {t(
                        '原生住宅 ISP 段、低历史滥用分、无代理/Tor 标记，适合直接测试人机验证与高敏注册流程。',
                        'Native residential ISP with low abuse history and no proxy/Tor flags. Ideal for strict anti-bot flows.'
                      )}
                    </p>
                  </div>
                  <div className="rounded-xl border border-sky-200/70 bg-sky-50/40 p-3 dark:border-sky-900/50 dark:bg-sky-950/20">
                    <div className="font-semibold text-sky-700 dark:text-sky-300">
                      {t('A 级 (65 ~ 84 分) · 优质可用', 'Grade A (65 - 84) · Good')}
                    </div>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-zinc-600 dark:text-zinc-400">
                      {t(
                        '常规宽带或干净商业线路，普通表单与常规 OTP 接码流程通过率高。',
                        'Clean broadband or commercial lines with high pass rates on standard forms and OTP flows.'
                      )}
                    </p>
                  </div>
                  <div className="rounded-xl border border-amber-200/70 bg-amber-50/40 p-3 dark:border-amber-900/50 dark:bg-amber-950/20">
                    <div className="font-semibold text-amber-700 dark:text-amber-300">
                      {t('B 级 (45 ~ 64 分) · 轻风控 / 机房', 'Grade B (45 - 64) · Caution / Datacenter')}
                    </div>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-zinc-600 dark:text-zinc-400">
                      {t(
                        '常见于云机房或 Anycast 出口（如 1.1.1.1 / 8.8.8.8），高敏站点可能额外弹人机校验。',
                        'Typical of cloud datacenters or Anycast exits (e.g. 1.1.1.1 / 8.8.8.8). Strict sites may prompt extra CAPTCHA.'
                      )}
                    </p>
                  </div>
                  <div className="rounded-xl border border-rose-200/70 bg-rose-50/40 p-3 dark:border-rose-900/50 dark:bg-rose-950/20">
                    <div className="font-semibold text-rose-700 dark:text-rose-300">
                      {t('C / D 级 (< 45 分) · 高危污染', 'Grade C / D (< 45) · High Risk')}
                    </div>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-zinc-600 dark:text-zinc-400">
                      {t(
                        '高滥用黑名单或公共代理出口，建议在「系统设置」更换独立 HTTP/SOCKS5 代理后再试跑。',
                        'Flagged abuse or public proxy exits. Switch to a dedicated HTTP/SOCKS5 proxy in Settings before running.'
                      )}
                    </p>
                  </div>
                </div>
                <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/60 p-3 text-[11.5px] leading-relaxed dark:border-zinc-800 dark:bg-zinc-900/40">
                  <div className="font-semibold text-zinc-800 dark:text-zinc-200">{t('使用方式', 'How to Use')}</div>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-zinc-500 dark:text-zinc-400">
                    <li>
                      {t(
                        '在左侧点击「一键检测当前出口 IP」，自动沿用你在系统设置中填写的代理出口。',
                        'Click "Check Current Exit IP" on the left to test the proxy configured in Settings.'
                      )}
                    </li>
                    <li>
                      {t('支持输入任意公网 IP（如 ', 'Enter any public IP (e.g. ')}
                      <span className="font-mono">1.1.1.1</span>
                      {t('）或切换「批量榜」一次对比多条代理打分。', ') or switch to "Batch" to compare multiple proxies at once.')}
                    </li>
                    <li>
                      {t('如需测试目标站连通与放行状态，可填写「附加目标站放行实测」URL（如 ', 'To verify target site pass-through, enter a URL in the target probe field (e.g. ')}
                      <span className="font-mono">https://demo.example.com/signup</span>
                      {t('）。', ').')}
                    </li>
                  </ul>
                </div>
              </div>
            </Card>
          ) : (
          <Card className="flex min-h-0 flex-col overflow-hidden">
            {/* 单行固定头栏（左搜索筛选、右固定 更多 + 主操作，清洗参数进弹窗） */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 px-3 py-2 dark:border-zinc-800">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                <SearchInput
                  value={proxyQuery}
                  onChange={setProxyQuery}
                  placeholder={t('搜端口 / 节点 / IP…', 'Search port / node / IP...')}
                  size="sm"
                  className="min-w-[130px] max-w-[200px] flex-1"
                />
                <SelectMenu
                  size="sm"
                  value={proxyStateFilter}
                  onChange={(v) => setProxyStateFilter(v as ProxyStateFilter)}
                  className="w-28 shrink-0"
                  options={[
                    { value: 'all', label: t('全部节点', 'All Nodes') },
                    { value: 'has_success', label: t('有成号战绩', 'Winning') },
                    { value: 'clean', label: t('纯净节点', 'Clean') },
                    { value: 'residential', label: t('住宅 IP', 'Residential') },
                    { value: 'cooldown', label: t('冷却中', 'Cooling') },
                    { value: 'available', label: t('仅可用', 'Live Only') },
                  ]}
                />
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!proxies || proxies.nodes.length === 0}
                  onClick={() => void handleCopyFilteredProxies()}
                  title={t('复制当前筛选下全部可用代理地址', 'Copy all live proxies matching current filter')}
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>{t('复制可用', 'Copy Live')}</span>
                </Button>
                {meta?.features.proxy_import && !isEasyProxies && (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={pruningProxies || !proxies?.total}
                      onClick={() => handlePruneDeadProxies()}
                      title={t('移除不可达代理节点', 'Remove unreachable proxy nodes')}
                      className="text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-950/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{pruningProxies ? t('清理中…', 'Pruning...') : t('剔除死节点', 'Prune Dead')}</span>
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={cleaning}
                      onClick={() => handleCleanNodes()}
                      title={t('重新检测全部代理可用性', 'Re-probe all proxies')}
                    >
                      <Wand2 className={`h-3.5 w-3.5 ${cleaning ? 'animate-spin' : ''}`} />
                      <span>{cleaning ? t('实测中…', 'Probing...') : t('重置并实测', 'Reset & Probe')}</span>
                    </Button>
                  </>
                )}
                {meta?.features.proxy_import && !isEasyProxies ? (
                  <Button variant="primary" size="sm" onClick={() => setImportOpen(true)}>
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t('批量导入', 'Bulk Import')}</span>
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={cleaning}
                    onClick={() => (isEasyProxies ? setCleanModalOpen(true) : handleCleanNodes())}
                  >
                    <Wand2 className={`h-3.5 w-3.5 ${cleaning ? 'animate-spin' : ''}`} />
                    <span>
                      {cleaning
                        ? t('清洗中…', 'Cleaning...')
                        : isEasyProxies
                          ? t('去重清洗', 'Dedupe & Clean')
                          : t('重置并实测', 'Reset & Probe')}
                    </span>
                  </Button>
                )}
              </div>
            </div>

            {cleanOut && (
              <div className="shrink-0 border-b border-zinc-200/80 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950">
                <div className="flex items-center justify-between border-b border-zinc-200/60 px-3.5 py-1 text-[10.5px] text-zinc-500 dark:border-zinc-800/80 dark:text-zinc-400">
                  <span>{t('节点清洗 / 实测输出', 'Node Cleanup / Probe Output')}</span>
                  <div className="flex items-center gap-1">
                    <CopyButton text={cleanOut} label={t('复制', 'Copy')} />
                    <button
                      type="button"
                      onClick={() => setCleanOut('')}
                      title={t('关闭输出', 'Close output')}
                      className="rounded p-0.5 text-zinc-400 hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div className="stream-scroller max-h-44 overflow-auto px-3.5 py-2 font-mono text-[11px] whitespace-pre-wrap text-zinc-700 dark:text-zinc-300">
                  {cleanOut}
                </div>
              </div>
            )}

            {!proxies || proxies.nodes.length === 0 ? (
              <div className="flex min-h-0 flex-1 items-center justify-center px-4 text-center text-xs text-zinc-500 dark:text-zinc-400">
                {isEasyProxies
                  ? t('未检测到活跃代理节点（请确认本地代理池控制服务已启动）', 'No active proxy nodes detected (check local proxy pool service)')
                  : t('当前代理池列表为空（在「系统设置 → 运行与偏好」填写代理池地址即可纳管）', 'Proxy pool is empty (add proxy URLs in Settings -> Runtime & Prefs)')}
              </div>
            ) : filteredProxyNodes.length === 0 ? (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-4 text-center text-xs text-zinc-500 dark:text-zinc-400">
                <span>{t('当前筛选条件下无匹配节点', 'No nodes match current filter')}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setProxyQuery('');
                    setProxyStateFilter('all');
                  }}
                >
                  {t('重置筛选', 'Reset Filters')}
                </Button>
              </div>
            ) : (
              <div
                className="stream-scroller min-h-0 flex-1 overflow-auto"
                style={{ scrollbarGutter: 'stable' }}
              >
                <table className="studio-table w-full min-w-[650px] table-fixed text-left text-xs">
                  <colgroup>
                    <col />
                    <col className="w-[96px]" />
                    <col className="w-[148px]" />
                    {isEasyProxies && <col className="w-[120px]" />}
                    <col className="w-[168px]" />
                  </colgroup>
                  <thead className="sticky top-0 z-10 bg-[var(--bg-surface)]/95 backdrop-blur">
                    <tr className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                      <th className="whitespace-nowrap pl-3 pr-2 font-medium">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => toggleProxySort('port')}
                            className={cn(
                              'inline-flex items-center gap-0.5 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                              proxySortBy === 'port' && 'text-zinc-900 dark:text-zinc-100'
                            )}
                          >
                            <span>{isEasyProxies ? t('端口', 'Port') : t('序号', '#')}</span>
                            {renderProxySortIcon('port')}
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleProxySort('name')}
                            className={cn(
                              'inline-flex items-center gap-0.5 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                              proxySortBy === 'name' && 'text-zinc-900 dark:text-zinc-100'
                            )}
                          >
                            <span>{t('节点', 'Node')}</span>
                            {renderProxySortIcon('name')}
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleProxySort('latency')}
                            className={cn(
                              'inline-flex items-center gap-0.5 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                              proxySortBy === 'latency' && 'text-zinc-900 dark:text-zinc-100'
                            )}
                          >
                            <span>{t('延迟', 'RTT')}</span>
                            {renderProxySortIcon('latency')}
                          </button>
                        </div>
                      </th>
                      <th className="whitespace-nowrap px-2 font-medium">
                        <button
                          type="button"
                          onClick={() => toggleProxySort('attrs')}
                          className={cn(
                            'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                            proxySortBy === 'attrs' && 'text-zinc-900 dark:text-zinc-100'
                          )}
                        >
                          <span>{t('属性', 'Tags')}</span>
                          {renderProxySortIcon('attrs')}
                        </button>
                      </th>
                      <th className="whitespace-nowrap px-2 font-medium">
                        <button
                          type="button"
                          onClick={() => toggleProxySort('exit_ip')}
                          className={cn(
                            'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                            proxySortBy === 'exit_ip' && 'text-zinc-900 dark:text-zinc-100'
                          )}
                        >
                          <span>{t('出口 IP', 'Exit IP')}</span>
                          {renderProxySortIcon('exit_ip')}
                        </button>
                      </th>
                      {isEasyProxies && (
                        <th className="whitespace-nowrap px-2 font-medium">
                          <button
                            type="button"
                            onClick={() => toggleProxySort('history')}
                            className={cn(
                              'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                              proxySortBy === 'history' && 'text-zinc-900 dark:text-zinc-100'
                            )}
                          >
                            <span>{t('历史战绩', 'History')}</span>
                            {renderProxySortIcon('history')}
                          </button>
                        </th>
                      )}
                      <th className="whitespace-nowrap pl-2 pr-6 text-right font-medium">{t('操作', 'Action')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                    {filteredProxyNodes.map((n) => {
                      const copyVal = isEasyProxies ? `http://127.0.0.1:${n.port}` : n.name;
                      const dotStatus = n.blacklisted ? 'degraded' : n.available ? 'online' : 'offline';
                      const statusText = n.blacklisted ? t('熔断', 'Tripped') : n.available ? t('可用', 'Live') : t('离线', 'Offline');
                      const histOk = n.hist_success ?? 0;
                      const histFail = n.hist_fail ?? 0;
                      const histScore = n.hist_score ?? 0;
                      const histCooling = Boolean(n.hist_in_cooldown);
                      const histRate =
                        histOk + histFail > 0 ? Math.round((histOk / (histOk + histFail)) * 100) : null;
                      const histSummaryPrefix =
                        histOk > 0 || histFail > 0
                          ? t(
                              `积分 ${histScore >= 0 ? `+${histScore}` : histScore}${histRate !== null ? ` · 胜率 ${histRate}%` : ''}${histCooling ? ' · 冷却中' : ''}`,
                              `Pts ${histScore >= 0 ? `+${histScore}` : histScore}${histRate !== null ? ` · Win ${histRate}%` : ''}${histCooling ? ' · Cooling' : ''}`
                            )
                          : '';
                      const histDetail = formatHistoryTooltip(
                        isEn,
                        n.hist_sites,
                        n.hist_last_success_at,
                        n.hist_last_used_at
                      );
                      const histTip = [histSummaryPrefix, histDetail].filter(Boolean).join(' · ');
                      const latencyMs = Number(n.latency_ms || 0);
                      return (
                        <tr
                          key={`${n.port}-${n.name}`}
                          className="h-[52px] transition-colors hover:bg-zinc-50/90 dark:hover:bg-zinc-800/45"
                        >
                          {/* 列 1：端口 + 延迟 + 完整节点名（双行稳定节奏，1280/1440 均完整可读） */}
                          <td className="pl-3 pr-2" title={`${n.name}${latencyMs > 0 ? ` · ${latencyMs}ms` : ''}`}>
                            <div className="flex min-w-0 flex-col justify-center gap-0.5">
                              <div className="flex items-center gap-2">
                                <InstantTooltip label={t(`状态：${statusText} · 点击复制 ${copyVal}`, `Status: ${statusText} · Click to copy ${copyVal}`)}>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void copyText(copyVal).then((ok) => {
                                        if (ok) push(t(`已复制代理 ${copyVal}`, `Copied proxy ${copyVal}`), 'success');
                                      });
                                    }}
                                    className={cn(
                                      '-mx-1 inline-flex items-center gap-1.5 rounded px-1 py-0.5 font-mono text-[12px] font-semibold transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-800/80 cursor-pointer',
                                      n.blacklisted
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : !n.available
                                          ? 'text-rose-600 dark:text-rose-400'
                                          : 'text-zinc-900 dark:text-zinc-100'
                                    )}
                                  >
                                    <StatusDot status={dotStatus} />
                                    <span className="tabular-nums">{isEasyProxies ? `:${n.port}` : `#${n.port}`}</span>
                                  </button>
                                </InstantTooltip>
                                {latencyMs > 0 && (
                                  <span
                                    className={cn(
                                      'font-mono text-[10.5px] tabular-nums',
                                      latencyMs >= 3500
                                        ? 'text-amber-600/90 dark:text-amber-400/85'
                                        : 'text-zinc-400 dark:text-zinc-500'
                                    )}
                                  >
                                    {latencyMs}ms
                                  </span>
                                )}
                              </div>
                              <div className="truncate font-mono text-[11px] leading-4 text-zinc-500 dark:text-zinc-400">
                                {n.name}
                              </div>
                            </div>
                          </td>

                          {/* 列 2：独立属性列（住宅 / 纯净纵向严格对齐，留足视觉通道） */}
                          <td className="whitespace-nowrap px-2">
                            {n.residential || n.clean ? (
                              <div className="inline-flex items-center gap-1">
                                {n.residential && (
                                  <Badge tone="violet" className="px-1.5 py-0 text-[10px]">
                                    {t('住宅', 'Res')}
                                  </Badge>
                                )}
                                {n.clean && (
                                  <Badge tone="blue" className="px-1.5 py-0 text-[10px]">
                                    {t('纯净', 'Clean')}
                                  </Badge>
                                )}
                              </div>
                            ) : (
                              <span className="text-zinc-300 dark:text-zinc-700">—</span>
                            )}
                          </td>

                          {/* 列 3：出口 IP（满宽 15 位 IPv4 零截断，单点即复制无需拖选） */}
                          <td className="whitespace-nowrap px-2">
                            {n.exit_ip ? (
                              <InlineCopyCell
                                display={n.exit_ip}
                                copyValue={n.exit_ip}
                                title={t(`点击直接复制出口 IP：${n.exit_ip}`, `Click to copy exit IP: ${n.exit_ip}`)}
                                onCopied={() => push(t(`已复制出口 IP ${n.exit_ip}`, `Copied exit IP ${n.exit_ip}`), 'success')}
                                className="text-[11.5px] tabular-nums text-zinc-700 dark:text-zinc-300"
                              />
                            ) : (
                              <span className="font-mono text-zinc-300 dark:text-zinc-700">—</span>
                            )}
                          </td>

                          {/* 列 4：历史战绩（仅在支持历史聚合的母港模式展示，避免 PRO 空列） */}
                          {isEasyProxies && (
                            <td className="whitespace-nowrap px-2" title={histTip || undefined}>
                              {histOk > 0 || histFail > 0 || histCooling ? (
                                <div className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums">
                                  {histOk > 0 && (
                                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                                      {t(`${histOk}胜`, `${histOk}W`)}
                                    </span>
                                  )}
                                  {histFail > 0 && (
                                    <span className="text-zinc-400 dark:text-zinc-500">{t(`${histFail}败`, `${histFail}L`)}</span>
                                  )}
                                  {histCooling && (
                                    <Badge tone="amber" className="px-1 py-0 text-[9.5px] leading-4">
                                      {t('冷却', 'Cool')}
                                    </Badge>
                                  )}
                                </div>
                              ) : (
                                <span className="text-zinc-300 dark:text-zinc-700">—</span>
                              )}
                            </td>
                          )}

                          {/* 列 5：操作列（端口与出口 IP 已支持点击复制，这里仅留打分主操作） */}
                          <td className="whitespace-nowrap pl-2 pr-4 text-right">
                            <button
                              type="button"
                              disabled={scoringOne}
                              onClick={() => handleQuickScoreNode(copyVal, n.exit_ip || '')}
                              title={t('带入左侧打分台立即检测纯净度', 'Load into left scorer to check IP purity')}
                              className="inline-flex h-7 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-md border border-zinc-200/90 bg-white px-2.5 font-sans text-[11px] font-medium text-zinc-700 transition-colors hover:border-emerald-400/70 hover:bg-emerald-50/70 hover:text-emerald-700 disabled:opacity-45 dark:border-zinc-700/80 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-emerald-500/50 dark:hover:bg-emerald-950/40 dark:hover:text-emerald-300 cursor-pointer"
                            >
                              <ShieldCheck className="h-3 w-3 shrink-0" />
                              <span>{t('打分', 'Score')}</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          )}
        </div>
      )}

      {/* Tab 3: 历史战绩积分榜（跨母港 + 全部 *-register 子工程聚合台账） */}
      {activeTab === 'history' && (
        <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 px-3 py-2 dark:border-zinc-800">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              <SearchInput
                value={histQuery}
                onChange={setHistQuery}
                placeholder={t('搜端口 / 节点名 / 出口 IP / 工程…', 'Search port / node / exit IP / project...')}
                size="sm"
                className="min-w-[160px] max-w-[240px] flex-1"
              />
              <SelectMenu
                size="sm"
                value={histSiteFilter}
                onChange={setHistSiteFilter}
                className="w-40 shrink-0"
                options={[
                  { value: 'all', label: t('全部工程', 'All Projects') },
                  ...(proxies?.history_summary?.sites || []).map((site) => ({
                    value: site,
                    label: site,
                  })),
                ]}
              />
              <SelectMenu
                size="sm"
                value={histStatusFilter}
                onChange={(v) => setHistStatusFilter(v as HistStatusFilter)}
                className="w-28 shrink-0"
                options={[
                  { value: 'all', label: t('全部状态', 'All Status') },
                  { value: 'with_success', label: t('有成号', 'With Wins') },
                  { value: 'online', label: t('仅在线', 'Online Only') },
                  { value: 'cooldown', label: t('冷却中', 'Cooling') },
                ]}
              />
              {(histQuery || histSiteFilter !== 'all' || histStatusFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setHistQuery('');
                    setHistSiteFilter('all');
                    setHistStatusFilter('all');
                  }}
                  title={t('重置筛选条件', 'Reset filters')}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
              {filteredHistoryRecords.length} / {(proxies?.history_records || []).length} {t('条', 'rows')}
            </span>
          </div>

          {!proxies?.history_records || proxies.history_records.length === 0 ? (
            <div className="flex min-h-0 flex-1 items-center justify-center p-6">
              <EmptyState
                icon={<Award className="h-4 w-4 text-zinc-500" />}
                title={t('暂无历史战绩台账', 'No IP history records')}
                description={t(
                  '母港与全部派生 *-register 子工程的 ip_state.json 战绩数据将自动聚合于此。',
                  'Aggregates ip_state.json records across mother and all derived *-register sub-projects.'
                )}
              />
            </div>
          ) : filteredHistoryRecords.length === 0 ? (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-4 text-center text-xs text-zinc-500 dark:text-zinc-400">
              <span>{t('当前筛选条件下无匹配的历史战绩记录', 'No history records match current filters')}</span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setHistQuery('');
                  setHistSiteFilter('all');
                  setHistStatusFilter('all');
                }}
              >
                {t('清除筛选条件', 'Clear Filters')}
              </Button>
            </div>
          ) : (
            <div
              className="stream-scroller h-full min-h-0 flex-1 overflow-auto"
              style={{ scrollbarGutter: 'stable' }}
            >
              <table className="studio-table w-full min-w-[960px] table-fixed text-left text-xs">
                <colgroup>
                  <col className="w-[18%]" />
                  <col className="w-[62px]" />
                  <col className="w-[152px]" />
                  <col className="w-[82px]" />
                  <col className="w-[152px]" />
                  <col className="w-[74px]" />
                  <col />
                  <col className="w-[96px]" />
                  <col className="w-[168px]" />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-[var(--bg-surface)]/95 backdrop-blur">
                  <tr className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                    <th className="whitespace-nowrap px-3 font-medium">{t('代理 / 节点', 'Proxy / Node')}</th>
                    <th className="whitespace-nowrap px-2 font-medium">{t('属性', 'Tags')}</th>
                    <th className="whitespace-nowrap px-2.5 font-medium">{t('出口 IP', 'Exit IP')}</th>
                    <th className="whitespace-nowrap px-2.5 font-medium">
                      <button
                        type="button"
                        onClick={() => toggleHistSort('score')}
                        className={cn(
                          'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                          histSortBy === 'score' && 'text-zinc-900 dark:text-zinc-100'
                        )}
                      >
                        <span>{t('战绩积分', 'Score')}</span>
                        {renderHistSortIcon('score')}
                      </button>
                    </th>
                    <th className="whitespace-nowrap px-2.5 font-medium">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggleHistSort('success')}
                          className={cn(
                            'inline-flex items-center gap-0.5 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                            histSortBy === 'success' && 'text-zinc-900 dark:text-zinc-100'
                          )}
                        >
                          <span>{t('成 / 败', 'W / L')}</span>
                          {renderHistSortIcon('success')}
                        </button>
                        <span className="opacity-30">·</span>
                        <button
                          type="button"
                          onClick={() => toggleHistSort('rate')}
                          className={cn(
                            'inline-flex items-center gap-0.5 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                            histSortBy === 'rate' && 'text-zinc-900 dark:text-zinc-100'
                          )}
                        >
                          <span>{t('胜率', 'Win %')}</span>
                          {renderHistSortIcon('rate')}
                        </button>
                      </div>
                    </th>
                    <th className="whitespace-nowrap px-2.5 font-medium">{t('状态', 'Status')}</th>
                    <th className="whitespace-nowrap px-2.5 font-medium">{t('站点分布', 'Sites')}</th>
                    <th className="whitespace-nowrap px-2.5 font-medium">
                      <button
                        type="button"
                        onClick={() => toggleHistSort('last_success')}
                        className={cn(
                          'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                          histSortBy === 'last_success' && 'text-zinc-900 dark:text-zinc-100'
                        )}
                      >
                        <span>{t('最近成号', 'Last Win')}</span>
                        {renderHistSortIcon('last_success')}
                      </button>
                    </th>
                    <th className="whitespace-nowrap pl-2 pr-6 text-right font-medium">{t('操作', 'Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                  {filteredHistoryRecords.map((rec) => {
                    const target = historyRecordTargets(rec);
                    const visibleSites = rec.sites.slice(0, 3);
                    const overflowSites = rec.sites.slice(3);
                    const overflowTip = overflowSites
                      .map((s) =>
                        isEn
                          ? `${s.site}: ${s.success_count}W/${s.fail_count}L`
                          : `${s.site}: 成${s.success_count}/败${s.fail_count}`
                      )
                      .join(' · ');
                    return (
                      <tr key={rec.key} className="transition-colors hover:bg-zinc-50/90 dark:hover:bg-zinc-800/45">
                        <td className="px-3">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <StatusDot status={rec.live && rec.available ? 'online' : 'standby'} />
                            {rec.port !== null && rec.port !== undefined ? (
                              <>
                                <span className="shrink-0 font-mono font-medium text-zinc-900 dark:text-zinc-100">
                                  :{rec.port}
                                </span>
                                {rec.node_name ? (
                                  <span
                                    className="truncate text-[11.5px] text-zinc-600 dark:text-zinc-300"
                                    title={rec.node_name}
                                  >
                                    {rec.node_name}
                                  </span>
                                ) : (
                                  <span className="truncate text-[11px] text-zinc-400 dark:text-zinc-500">
                                    {t('离线/历史', 'Offline / Past')}
                                  </span>
                                )}
                              </>
                            ) : (
                              <>
                                <span className="truncate font-mono text-zinc-800 dark:text-zinc-200" title={rec.key}>
                                  {rec.key}
                                </span>
                                {!rec.live && (
                                  <span className="shrink-0 text-[10.5px] text-zinc-400 dark:text-zinc-500">
                                    {t('历史', 'Past')}
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-2">
                          {rec.residential ? (
                            <Badge tone="violet" className="px-1.5 py-0 text-[10px]">
                              {t('住宅', 'Res')}
                            </Badge>
                          ) : (
                            <span className="text-zinc-300 dark:text-zinc-700">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-2.5">
                          {rec.exit_ip ? (
                            <InlineCopyCell
                              display={rec.exit_ip}
                              copyValue={rec.exit_ip}
                              title={t(`点击直接复制出口 IP：${rec.exit_ip}`, `Click to copy exit IP: ${rec.exit_ip}`)}
                              onCopied={() => push(t(`已复制出口 IP ${rec.exit_ip}`, `Copied exit IP ${rec.exit_ip}`), 'success')}
                              className="text-[11.5px] tabular-nums text-zinc-700 dark:text-zinc-300"
                            />
                          ) : (
                            <span className="font-mono text-zinc-300 dark:text-zinc-700">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-2.5 font-mono font-semibold tabular-nums">
                          <span
                            className={cn(
                              rec.score > 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : rec.score < 0
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-zinc-500 dark:text-zinc-400'
                            )}
                          >
                            {rec.score > 0 ? `+${rec.score}` : rec.score}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-2.5 font-mono text-[11.5px] tabular-nums">
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                            {t(`${rec.success_count}胜`, `${rec.success_count}W`)}
                          </span>
                          <span className="mx-1 text-zinc-300 dark:text-zinc-700">·</span>
                          <span className="text-zinc-500 dark:text-zinc-400">{t(`${rec.fail_count}败`, `${rec.fail_count}L`)}</span>
                          <span className="mx-1 text-zinc-300 dark:text-zinc-700">·</span>
                          <span className="text-zinc-700 dark:text-zinc-300">
                            {rec.success_rate !== null && rec.success_rate !== undefined
                              ? `${Math.round(rec.success_rate)}%`
                              : '—'}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-2.5">
                          {rec.in_cooldown ? (
                            <Badge tone="amber">{t('冷却中', 'Cooling')}</Badge>
                          ) : rec.live && rec.available ? (
                            <Badge tone="emerald">{t('可用', 'Live')}</Badge>
                          ) : (
                            <Badge tone="neutral">{t('历史', 'Past')}</Badge>
                          )}
                        </td>
                        <td className="px-2.5">
                          {visibleSites.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-1">
                              {visibleSites.map((s) => (
                                <span
                                  key={s.site}
                                  title={
                                    isEn
                                      ? `${s.site}: ${s.success_count}W / ${s.fail_count}L (score ${s.score})`
                                      : `${s.site}: 成${s.success_count} / 败${s.fail_count} (积分 ${s.score})`
                                  }
                                  className="inline-flex max-w-[130px] items-center gap-1 rounded border border-zinc-200/80 bg-zinc-50/80 px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-300"
                                >
                                  <span className="truncate">{shortSiteName(s.site)}</span>
                                  <span className="shrink-0 tabular-nums text-zinc-500 dark:text-zinc-400">
                                    {s.success_count}/{s.fail_count}
                                  </span>
                                </span>
                              ))}
                              {overflowSites.length > 0 && (
                                <InstantTooltip label={overflowTip}>
                                  <span className="inline-flex items-center rounded border border-zinc-200/80 bg-zinc-100 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                                    +{overflowSites.length}
                                  </span>
                                </InstantTooltip>
                              )}
                            </div>
                          ) : (
                            <span className="text-zinc-300 dark:text-zinc-700">—</span>
                          )}
                        </td>
                        <td
                          className="whitespace-nowrap px-2.5 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400"
                          title={rec.last_success_at || rec.last_used_at || ''}
                        >
                          {formatCompactTs(rec.last_success_at)}
                        </td>
                        <td className="whitespace-nowrap pl-2 pr-4 text-right">
                          <button
                            type="button"
                            onClick={() => handleQuickScoreHistory(rec)}
                            title={t('跳转到打分台并立即检测该出口', 'Jump to scorer and test this exit')}
                            className="inline-flex h-7 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-md border border-zinc-200/90 bg-white px-2.5 font-sans text-[11px] font-medium text-zinc-700 transition-colors hover:border-emerald-400/70 hover:bg-emerald-50/70 hover:text-emerald-700 dark:border-zinc-700/80 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-emerald-500/50 dark:hover:bg-emerald-950/40 dark:hover:text-emerald-300 cursor-pointer"
                          >
                            <ShieldCheck className="h-3 w-3 shrink-0" />
                            <span>{t('打分', 'Score')}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Easy-Proxies 节点去重清洗参数弹窗 */}
      <Modal
        open={cleanModalOpen}
        onClose={() => setCleanModalOpen(false)}
        title={t('Easy-Proxies 节点去重清洗', 'Easy-Proxies Node Cleanup')}
        subtitle={t(
          '按真实出口 IP 去重生成 clean_nodes.json，可选填目标站 URL 实测 403/CF 放行率。',
          'Deduplicates by real exit IP into clean_nodes.json. Optionally probe a target URL for 403/CF pass rate.'
        )}
        maxWidth="max-w-lg"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setCleanModalOpen(false)}>
              {t('取消', 'Cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={cleaning}
              onClick={() => {
                setCleanModalOpen(false);
                void handleCleanNodes();
              }}
            >
              <Wand2 className="h-3.5 w-3.5" />
              <span>{t('开始去重清洗', 'Run Cleanup')}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="space-y-1">
            <label className="font-medium text-zinc-700 dark:text-zinc-300">
              {t('目标站验活 URL（可选）', 'Target Validation URL (optional)')}
            </label>
            <input
              value={cleanUrl}
              onChange={(e) => setCleanUrl(e.target.value)}
              placeholder="https://example.com/sign-up"
              className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 font-mono text-xs dark:border-zinc-700 dark:bg-zinc-950"
            />
          </div>
          <Checkbox
            checked={residentialOnly}
            onChange={setResidentialOnly}
            label={t('仅保留住宅 IP（过滤机房 / 数据中心出口）', 'Residential IPs only (filter out datacenter exits)')}
            className="text-xs text-zinc-700 dark:text-zinc-300"
          />
        </div>
      </Modal>

      {/* PRO 批量导入代理池弹窗 */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title={t('批量导入代理池节点', 'Bulk Import Proxy Nodes')}
        subtitle={t(
          '自动识别 http://、socks5://、ip:port、ip:port:user:pass 四种格式并去重落盘至 config.json。',
          'Auto-parses http://, socks5://, ip:port, and ip:port:user:pass, deduplicates, and saves to config.json.'
        )}
        footer={
          <>
            <Button variant="secondary" onClick={() => setImportOpen(false)}>
              {t('取消', 'Cancel')}
            </Button>
            <Button variant="primary" disabled={importingProxies || !importText.trim()} onClick={handleImportProxies}>
              <span>
                {importingProxies
                  ? t('导入并探测中…', 'Importing & Probing...')
                  : t('导入并自动切换 pool 模式', 'Import & Switch to Pool Mode')}
              </span>
            </Button>
          </>
        }
      >
        <textarea
          rows={8}
          value={importText}
          onChange={(e) => setImportText(e.target.value)}
          placeholder={'http://127.0.0.1:7897\nsocks5://user:pass@1.2.3.4:1080\n1.2.3.4:8080:user:pass'}
          className="w-full rounded-xl border border-zinc-200 bg-[var(--bg-canvas)] p-3 font-mono text-xs focus:border-zinc-400 focus:outline-none dark:border-zinc-700"
        />
      </Modal>
    </div>
  );
}
