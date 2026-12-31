import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Coins,
  KeyRound,
  Layers,
  Pin,
  Radio,
  Rocket,
  RotateCcw,
  Terminal,
} from 'lucide-react';
import { loadFleetWorkspace } from '../lib/workspacePrefs';

function formatUptimeShort(sec?: number): string {
  const s = Math.max(0, Number(sec || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h${m % 60}m`;
}

function formatCompactTokensBrief(n?: number): string {
  const v = Number(n ?? 0);
  if (!Number.isFinite(v) || v <= 0) return '0';
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 100_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(v >= 10_000_000 ? 1 : 2)}M`;
  if (v >= 100_000) return `${Math.round(v / 1000)}K`;
  if (v >= 1000) return `${(v / 1000).toFixed(1)}K`;
  return String(Math.round(v));
}

function formatUsdBrief(v?: number): string {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n) || n <= 0) return '$0.00';
  if (n < 0.01) return `$${n.toFixed(3)}`;
  if (n < 100) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(1)}`;
}
import {
  Bar,
  BarChart,
  CartesianGrid,
  Rectangle,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ConsoleMeta, DashboardData, RouteId, ServicesHealthResponse } from '../types';
import { useI18n } from '../lib/i18n';
import { Badge, Button, Card, CopyButton, EmptyState, StatusDot, cn } from '../components/UiPrimitives';

const KIND_COLORS = [
  'bg-[var(--chart-1)]',
  'bg-[var(--chart-2)]',
  'bg-[var(--chart-3)]',
  'bg-[var(--chart-4)]',
  'bg-[var(--chart-5)]',
  'bg-[var(--chart-6)]',
];

const JOB_STATUS_LABELS: Record<string, { zh: string; en: string }> = {
  running: { zh: '运行中', en: 'Running' },
  done: { zh: '已完成', en: 'Done' },
  failed: { zh: '失败', en: 'Failed' },
  stopped: { zh: '已停止', en: 'Stopped' },
};

interface ChartTooltipEntry {
  dataKey?: string | number;
  name?: string;
  value?: number | string;
  color?: string;
}

function StudioChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: ChartTooltipEntry[];
  label?: string | number;
}) {
  const { t } = useI18n();
  if (!active || !payload?.length) return null;
  const successEntry = payload.find((p) => p.dataKey === 'success');
  const failedEntry = payload.find((p) => p.dataKey === 'failed');
  const successVal = Number(successEntry?.value ?? 0);
  const failedVal = Number(failedEntry?.value ?? 0);
  const total = successVal + failedVal;
  const passRate = total > 0 ? Math.round((successVal / total) * 100) : 0;

  return (
    <div className="min-w-[136px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 px-3 py-2 text-xs text-[var(--text-primary)] shadow-xl backdrop-blur-xs">
      <div className="mb-1.5 font-mono text-[11px] font-semibold text-[var(--text-primary)]">{label}</div>
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-zinc-600 dark:text-zinc-400">
            <span className="h-2.5 w-1 shrink-0 rounded-[2px] bg-emerald-500" />
            <span>{t('成功', 'Success')}</span>
          </span>
          <span className="font-mono font-semibold tabular-nums text-zinc-950 dark:text-zinc-50">{successVal}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-zinc-600 dark:text-zinc-400">
            <span className="h-2.5 w-1 shrink-0 rounded-[2px] bg-rose-500" />
            <span>{t('失败', 'Failed')}</span>
          </span>
          <span className="font-mono font-semibold tabular-nums text-zinc-950 dark:text-zinc-50">{failedVal}</span>
        </div>
      </div>
      {total > 0 && (
        <div className="mt-1.5 space-y-0.5 border-t border-black/10 pt-1.5 text-[11px] dark:border-white/10">
          <div className="flex items-center justify-between gap-4">
            <span className="text-zinc-500 dark:text-zinc-400">{t('合计', 'Total')}</span>
            <span className="font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">{total}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-zinc-500 dark:text-zinc-400">{t('通过率', 'Pass Rate')}</span>
            <span
              className={cn(
                'font-mono font-semibold tabular-nums',
                passRate >= 80
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : passRate >= 50
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-rose-600 dark:text-rose-400'
              )}
            >
              {passRate}%
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

function StackedSuccessBarShape(props: unknown) {
  const p = props as {
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    fill?: string;
    payload?: { failed?: number };
  };
  if (!p.width || !p.height || p.height <= 0) {
    return <g />;
  }
  const hasTop = Number(p.payload?.failed || 0) > 0;
  return (
    <Rectangle
      x={p.x}
      y={p.y}
      width={p.width}
      height={p.height}
      fill={p.fill}
      radius={hasTop ? [0, 0, 0, 0] : [4, 4, 0, 0]}
    />
  );
}

export function DashboardPage({
  meta,
  data,
  health,
  loading,
  onNavigate,
  onOpenKeysForProject,
  onLaunchSite,
  onOpenJobLogs,
}: {
  meta: ConsoleMeta | null;
  data: DashboardData | null;
  health: ServicesHealthResponse | null;
  loading: boolean;
  onNavigate: (r: RouteId, subTab?: string) => void;
  onOpenKeysForProject: (project: string) => void;
  onLaunchSite: (project: string) => void;
  onOpenJobLogs?: (jobId: string) => void;
}) {
  const { t, isEn } = useI18n();
  const [hoveredKind, setHoveredKind] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<'accounts' | 'jobs'>('accounts');
  const [rankMode, setRankMode] = useState<'top' | 'pinned'>('top');
  const [rankSortBy, setRankSortBy] = useState<'project' | 'ok' | 'keys'>('keys');
  const [rankSortDir, setRankSortDir] = useState<'asc' | 'desc'>('desc');
  // 记录每个外部终端工程在本页首次观测到的基线 OK 数，用于计算实时增量 (+N)
  const extBaselineRef = useRef<Record<string, number>>({});
  useEffect(() => {
    for (const ep of data?.external_running || []) {
      if (extBaselineRef.current[ep.project] === undefined) {
        extBaselineRef.current[ep.project] = ep.ok_total;
      }
    }
  }, [data?.external_running]);
  const pinnedSites = useMemo(() => new Set(loadFleetWorkspace().pinned), [data]);
  const toggleRankSort = (col: 'project' | 'ok' | 'keys') => {
    if (rankSortBy === col) {
      setRankSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setRankSortBy(col);
      setRankSortDir(col === 'project' ? 'asc' : 'desc');
    }
  };
  const renderRankSortIcon = (col: 'project' | 'ok' | 'keys') => {
    if (rankSortBy !== col) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    return rankSortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    ) : (
      <ArrowUp className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    );
  };
  const rankedProjects = useMemo(() => {
    const list = data?.top_projects || [];
    const dir = rankSortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (rankMode === 'pinned') {
        const pa = pinnedSites.has(a.project) ? 0 : 1;
        const pb = pinnedSites.has(b.project) ? 0 : 1;
        if (pa !== pb) return pa - pb;
      }
      if (rankSortBy === 'project') {
        return a.project.localeCompare(b.project) * dir;
      }
      if (rankSortBy === 'ok') {
        const diff = (a.ok_total - b.ok_total) * dir;
        if (diff !== 0) return diff;
        return b.valid_keys - a.valid_keys;
      }
      const diff = (a.valid_keys - b.valid_keys) * dir;
      if (diff !== 0) return diff;
      return b.ok_total - a.ok_total;
    });
  }, [data?.top_projects, rankMode, pinnedSites, rankSortBy, rankSortDir]);

  if (loading && !data) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto lg:overflow-hidden">
        {/* Row 1: 5 KPI 卡片骨架 */}
        <div className="grid shrink-0 grid-cols-2 gap-2.5 md:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="rounded-xl border border-zinc-200/90 bg-white p-3 dark:border-zinc-800/90 dark:bg-zinc-900/70"
            >
              <div className="flex items-center justify-between">
                <div className="h-3 w-16 animate-pulse rounded bg-zinc-200/80 dark:bg-zinc-800" />
                <div className="h-6 w-6 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800/80" />
              </div>
              <div className="mt-2 h-6 w-14 animate-pulse rounded bg-zinc-200/90 dark:bg-zinc-800" />
              <div className="mt-1.5 h-2.5 w-24 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800/70" />
            </div>
          ))}
        </div>

        {/* Row 2: 紧凑 188px 2:1 图表与 Key 构成骨架 */}
        <div className="grid shrink-0 grid-cols-1 gap-2.5 overflow-visible lg:h-[188px] lg:grid-cols-3 lg:overflow-hidden">
          <div className="flex min-h-[160px] flex-col rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-mantle)] p-3 lg:col-span-2 lg:min-h-0">
            <div className="mb-2 flex shrink-0 items-center justify-between">
              <div className="h-3.5 w-36 animate-pulse rounded bg-zinc-200/80 dark:bg-zinc-800" />
              <div className="h-3 w-20 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800/70" />
            </div>
            <div className="flex min-h-0 flex-1 items-end gap-3 px-2 pt-2">
              {[42, 65, 38, 78, 52, 88, 60, 46, 72, 92, 54, 68].map((pct, i) => (
                <div
                  key={i}
                  style={{ height: `${pct}%` }}
                  className="flex-1 animate-pulse rounded-t bg-zinc-200/65 dark:bg-zinc-800/70"
                />
              ))}
            </div>
          </div>

          <div className="flex min-h-0 flex-col rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-mantle)] p-3 lg:col-span-1">
            <div className="h-3.5 w-28 animate-pulse rounded bg-zinc-200/80 dark:bg-zinc-800" />
            <div className="mt-2.5 h-2 w-full animate-pulse rounded-full bg-zinc-200/75 dark:bg-zinc-800" />
            <div className="mt-2.5 space-y-1.5">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-4 animate-pulse rounded bg-zinc-200/65 dark:bg-zinc-800/70" />
              ))}
            </div>
          </div>
        </div>

        {/* Row 3: 自适应首屏主工作区双栏骨架 */}
        <div className="grid min-h-[250px] flex-1 grid-cols-1 gap-2.5 overflow-hidden lg:min-h-0 lg:grid-cols-2">
          {Array.from({ length: 2 }).map((_, i) => (
            <div
              key={i}
              className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5"
            >
              <div className="mb-3 h-4 w-28 animate-pulse rounded bg-zinc-200/80 dark:bg-zinc-800" />
              <div className="space-y-2">
                {Array.from({ length: 6 }).map((__, r) => (
                  <div key={r} className="h-8 animate-pulse rounded-lg bg-zinc-100/90 dark:bg-zinc-800/60" />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const kpi = data?.kpi ?? {
    projects_total: 0,
    active_jobs: 0,
    total_ok: 0,
    valid_keys: 0,
    retriable_count: 0,
    dead_count: 0,
    avg_duration_s: 0,
  };

  const todayOk = kpi.today_ok ?? 0;
  const todayFailed = kpi.today_failed ?? 0;
  const todayTotal = todayOk + todayFailed;
  const todayRate = todayTotal > 0 ? Math.round((todayOk / todayTotal) * 100) : null;
  const llmTokens7d = kpi.llm_tokens_7d ?? 0;
  const llmTokensToday = kpi.llm_tokens_today ?? 0;
  const llmCachePct = kpi.llm_cache_hit_pct ?? null;
  const llmCalls7d = kpi.llm_calls_7d ?? 0;
  const llmCost7d = kpi.llm_cost_7d_usd ?? 0;
  const llmSaved7d = kpi.llm_saved_7d_usd ?? 0;
  const showLlmUsageCard = meta?.features.ai_agent !== false;
  const llmHint = (() => {
    if (llmCalls7d <= 0 && llmTokens7d <= 0) return t('近 7 日暂无调用 · 点击查看详情', 'No calls in 7d · Click for details');
    const parts: string[] = [];
    if (llmCachePct !== null) {
      const pct = llmCachePct >= 100 ? '100%' : `${llmCachePct.toFixed(1)}%`;
      parts.push(t(`缓存 ${pct}`, `Cache ${pct}`));
    }
    if (llmCost7d > 0) {
      parts.push(
        llmSaved7d > 0
          ? t(
              `估 ${formatUsdBrief(llmCost7d)} (省 ${formatUsdBrief(llmSaved7d)})`,
              `Est ${formatUsdBrief(llmCost7d)} (saved ${formatUsdBrief(llmSaved7d)})`
            )
          : t(`估 ${formatUsdBrief(llmCost7d)}`, `Est ${formatUsdBrief(llmCost7d)}`)
      );
    } else if (llmCalls7d > 0) {
      parts.push(t(`近 7 日 ${llmCalls7d} 次调用`, `${llmCalls7d} calls (7d)`));
    }
    return parts.join(' · ') || t('近 7 日用量汇总', '7-day usage summary');
  })();

  const kpiCards: Array<{
    id: string;
    label: string;
    value: string | number;
    delta?: string;
    hint: string;
    icon: React.ReactNode;
    route: RouteId;
    subTab?: string;
    accent?: boolean;
  }> = [
    {
      id: 'projects',
      label: t('纳管站点 / 工程', 'Managed Sites'),
      value: kpi.projects_total,
      hint: t(`活跃任务 ${kpi.active_jobs}`, `Active jobs: ${kpi.active_jobs}`),
      icon: <Layers className="h-3.5 w-3.5 text-[var(--text-secondary)]" />,
      route: 'fleet',
      subTab: 'projects',
    },
    {
      id: 'accounts',
      label: t('累计成功号', 'Total Accounts'),
      value: kpi.total_ok,
      delta: todayOk > 0 ? t(`+今日 ${todayOk}`, `+${todayOk} today`) : undefined,
      hint:
        todayRate !== null
          ? kpi.avg_duration_s
            ? t(`今日通过率 ${todayRate}% · 均时 ${kpi.avg_duration_s}s`, `Today ${todayRate}% · Avg ${kpi.avg_duration_s}s`)
            : t(`今日通过率 ${todayRate}% (${todayOk} 成 / ${todayFailed} 败)`, `Today ${todayRate}% (${todayOk} ok / ${todayFailed} fail)`)
          : kpi.avg_duration_s
            ? t(`均值 ${kpi.avg_duration_s}s/号`, `Avg ${kpi.avg_duration_s}s/acct`)
            : t('直达账号资产台账', 'Open account ledger'),
      icon: <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />,
      route: 'assets',
      subTab: 'accounts',
    },
    {
      id: 'keys',
      label: t('有效 API Key', 'Valid API Keys'),
      value: kpi.valid_keys,
      hint: t('跨工程自动去重', 'Deduplicated across sites'),
      icon: <KeyRound className="h-3.5 w-3.5 text-[var(--accent-text)]" />,
      route: 'assets',
      subTab: 'keys',
      accent: true,
    },
    showLlmUsageCard
      ? {
          id: 'usage',
          label: t('LLM Token 消耗 (7日)', 'LLM Tokens (7d)'),
          value: formatCompactTokensBrief(llmTokens7d),
          delta: llmTokensToday > 0 ? t(`今日 +${formatCompactTokensBrief(llmTokensToday)}`, `+${formatCompactTokensBrief(llmTokensToday)} today`) : undefined,
          hint: llmHint,
          icon: <Coins className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />,
          route: 'usage',
        }
      : {
          id: 'recycle',
          label: t('待回炉软失败', 'Retriable Failures'),
          value: kpi.retriable_count,
          hint: t(`死号拦截 ${kpi.dead_count}`, `Dead blocked: ${kpi.dead_count}`),
          icon: <RotateCcw className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />,
          route: 'fleet',
          subTab: meta?.features.recycle ? 'recycle' : 'projects',
        },
    {
      id: 'health',
      label: t('在线服务健康', 'Service Health'),
      value: health ? `${health.summary.online}/${health.summary.total}` : '—',
      hint: health?.summary.all_core_ready ? t('核心链路全绿', 'All core services healthy') : t('存在降级或离线', 'Degraded or offline'),
      icon: <Activity className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />,
      route: 'system',
      subTab: 'health',
    },
  ];

  const kindEntries = Object.entries(data?.key_distribution || {}).sort((a, b) => b[1] - a[1]);
  const kindSum = kindEntries.reduce((s, [, n]) => s + n, 0) || 1;
  const hasTrendData = (data?.daily_trend || []).some((d) => d.success > 0 || d.failed > 0);
  const externalRunning = data?.external_running || [];
  const activeSchedules = data?.active_schedules || [];
  const recentAccounts = data?.recent_accounts || [];
  const recentJobs = data?.recent_jobs || [];

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto lg:overflow-hidden">
      {/* Row 1: 5 张轻量 KPI 指标条（拉开 标题 / 主数字 / 弱说明 三级层级） */}
      <div className="grid shrink-0 grid-cols-2 gap-2.5 md:grid-cols-5">
        {kpiCards.map((card) => (
          <button
            key={card.id}
            type="button"
            onClick={() => onNavigate(card.route, card.subTab)}
            className={cn(
              'group rounded-xl border bg-[var(--bg-surface)] px-3 py-2 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-border)]/45 cursor-pointer',
              card.accent
                ? 'border-[var(--border-strong)] hover:border-[var(--accent-border)]'
                : 'border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
            )}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="truncate text-[11px] font-medium text-[var(--text-secondary)]">{card.label}</span>
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--bg-muted)]/80">
                {card.icon}
              </span>
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-1">
              <div className="flex min-w-0 items-baseline gap-1.5">
                <span className="tabular-nums text-[22px] leading-7 font-semibold tracking-tight text-[var(--text-primary)]">
                  {card.value}
                </span>
                {card.delta && (
                  <span className="truncate rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-600 dark:text-emerald-400">
                    {card.delta}
                  </span>
                )}
              </div>
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--accent-text)]" />
            </div>
            <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">{card.hint}</div>
          </button>
        ))}
      </div>

      {/* 条件渲染：强化外部桌面终端看门狗（1280px 严格单行不折行，最多内联 2 枚 + 溢出归拢） */}
      {externalRunning.length > 0 && (
        <div className="flex min-h-9 h-auto shrink-0 flex-wrap items-center justify-between gap-2 gap-y-1 overflow-hidden rounded-lg border border-amber-200/90 bg-amber-50/85 px-3 py-1.5 text-xs sm:h-9 sm:flex-nowrap sm:py-0 dark:border-amber-900/50 dark:bg-amber-950/30">
          <div className="flex min-w-0 items-center gap-2 overflow-hidden text-amber-900 dark:text-amber-200">
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500" />
            </span>
            <Radio className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span className="shrink-0 font-semibold">{t('外部终端看门狗', 'External Watchdog')}</span>
            <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto no-scrollbar">
              {externalRunning.slice(0, 2).map((ep) => {
                const delta = Math.max(0, ep.ok_total - (extBaselineRef.current[ep.project] ?? ep.ok_total));
                return (
                  <div
                    key={ep.project}
                    title={`PID: ${ep.pids.join(', ')}${ep.cmdline ? `\n${ep.cmdline}` : ''}`}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-amber-200/80 bg-white/90 px-2 py-0.5 font-mono text-[10.5px] text-zinc-700 dark:border-amber-800/60 dark:bg-zinc-950/80 dark:text-zinc-200"
                  >
                    <strong className="text-zinc-950 dark:text-zinc-50">{ep.project}</strong>
                    {ep.concurrency && ep.concurrency > 1 && (
                      <span className="rounded bg-amber-500/15 px-1 text-[9.5px] text-amber-700 dark:text-amber-300">
                        -c {ep.concurrency}
                      </span>
                    )}
                    {ep.uptime_s !== undefined && ep.uptime_s > 0 && (
                      <span className="text-zinc-500 dark:text-zinc-400">{formatUptimeShort(ep.uptime_s)}</span>
                    )}
                    <span className="text-emerald-600 dark:text-emerald-400">
                      OK {ep.ok_total}
                      {delta > 0 && <strong className="ml-0.5 text-emerald-500">(+{delta})</strong>}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenKeysForProject(ep.project)}
                      className="font-semibold text-[var(--accent-text)] hover:underline cursor-pointer"
                      title={t('点击直达该站 API Key 资产', 'Open API keys for this site')}
                    >
                      Key {ep.valid_keys}
                    </button>
                    <span className="text-zinc-500 dark:text-zinc-400">{t('余队', 'Queue')} {ep.queue_count}</span>
                  </div>
                );
              })}
              {externalRunning.length > 2 && (
                <button
                  type="button"
                  onClick={() => onNavigate('fleet', 'projects')}
                  title={t(
                    `还有 ${externalRunning.length - 2} 个外部终端进程运行中，点击前往站点任务查看`,
                    `${externalRunning.length - 2} more external processes running — click to view in Fleet`
                  )}
                  className="inline-flex shrink-0 items-center rounded-md border border-amber-300/80 bg-amber-100/90 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-amber-800 transition-colors hover:bg-amber-200/80 dark:border-amber-700/70 dark:bg-amber-900/50 dark:text-amber-200 dark:hover:bg-amber-900/80 cursor-pointer"
                >
                  +{externalRunning.length - 2}
                </button>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('fleet', 'projects')}
            className="shrink-0 cursor-pointer"
            title={t('点击前往站点任务查看运行中进程', 'View running processes in Fleet')}
          >
            <Badge tone="emerald" className="shrink-0">
              {t('只读防撞车', 'Read-only Guard')} ({externalRunning.length})
            </Badge>
          </button>
        </div>
      )}

      {externalRunning.length === 0 && activeSchedules.length > 0 && (
        <div className="flex min-h-8 h-auto shrink-0 flex-wrap items-center justify-between gap-2 gap-y-1 overflow-hidden rounded-lg border border-blue-200/80 bg-blue-50/60 px-3 py-1.5 text-xs sm:h-8 sm:flex-nowrap sm:py-0 dark:border-blue-900/40 dark:bg-blue-950/20">
          <div className="flex min-w-0 items-center gap-2 text-blue-900 dark:text-blue-200">
            <Clock className="h-3.5 w-3.5 shrink-0 text-blue-500" />
            <span className="shrink-0 font-medium">
              {t('无人值守调度', 'Active Schedules')} ({activeSchedules.length})
            </span>
            <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto no-scrollbar">
              {activeSchedules.slice(0, 4).map((s) => (
                <Badge key={s.id} tone="blue" className="shrink-0">
                  {s.site} ·{' '}
                  {s.mode === 'watermark'
                    ? `${s.current_keys ?? 0}/${s.target_keys}`
                    : isEn
                      ? `Every ${s.interval_minutes}m`
                      : `每${s.interval_minutes}m`}
                </Badge>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('fleet', 'scheduler')}
            className="shrink-0 font-medium text-blue-700 hover:underline dark:text-blue-300 cursor-pointer"
          >
            {t('管理调度 →', 'Manage →')}
          </button>
        </div>
      )}

      {/* Row 2: 紧凑 196px 分析带（Mantle 柔底区分层级，消除右侧大片留白且完整容纳 6 项资产构成） */}
      <div className="grid shrink-0 grid-cols-1 gap-2.5 overflow-visible lg:h-[196px] lg:grid-cols-3 lg:overflow-hidden">
        <div className="flex min-h-[196px] flex-col overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-mantle)] p-3 lg:col-span-2 lg:min-h-0">
          <div className="mb-1.5 flex shrink-0 items-center justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <h2 className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                {t('近 14 日注册产能趋势', '14-Day Output Trend')}
              </h2>
              <span className="hidden text-[11px] text-[var(--text-muted)] sm:inline">
                {t('按日汇总成功产出与失败样本', 'Daily successful outputs vs. failed runs')}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-3 text-[11px] text-[var(--text-secondary)]">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-emerald-500" />
                {t('成功', 'Success')}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-rose-500" />
                {t('失败', 'Failed')}
              </span>
            </div>
          </div>

          <div className="relative h-[140px] min-h-[140px] flex-1 w-full lg:h-auto lg:min-h-0 [&_.recharts-layer]:outline-hidden [&_.recharts-surface]:outline-hidden [&_.recharts-wrapper]:outline-hidden">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.daily_trend || []} margin={{ top: 4, right: 6, left: -24, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-hairline)" />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                <Tooltip
                  isAnimationActive={false}
                  animationDuration={0}
                  wrapperStyle={{ pointerEvents: 'none', outline: 'none' }}
                  cursor={{ fill: 'rgba(147,153,178,0.12)' }}
                  content={<StudioChartTooltip />}
                />
                <Bar
                  dataKey="success"
                  name={t('成功', 'Success')}
                  stackId="a"
                  fill="var(--color-emerald-500)"
                  shape={StackedSuccessBarShape}
                  isAnimationActive={false}
                  maxBarSize={22}
                />
                <Bar
                  dataKey="failed"
                  name={t('失败', 'Failed')}
                  stackId="a"
                  fill="var(--color-rose-500)"
                  radius={[4, 4, 0, 0]}
                  isAnimationActive={false}
                  maxBarSize={22}
                />
              </BarChart>
            </ResponsiveContainer>

            {!hasTrendData && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center rounded-lg bg-[var(--bg-mantle)]/80 backdrop-blur-[1px]">
                <div className="pointer-events-auto text-center">
                  <div className="text-xs font-medium text-[var(--text-primary)]">
                    {t('近 14 日暂无注册成号记录', 'No registration records in 14 days')}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                    {t('运行任意站点单并发试跑后，每日产能将实时更新。', 'Run any site to see daily output stats update live.')}
                  </div>
                  <Button variant="primary" size="sm" className="mt-2" onClick={() => onNavigate('fleet', 'projects')}>
                    <Rocket className="h-3.5 w-3.5" />
                    <span>{t('进入站点任务试跑', 'Open Fleet & Run')}</span>
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Key 类型占比（与 188px 走势带等高紧凑贴合，杜绝大片空白） */}
        <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-mantle)] p-3 lg:col-span-1">
          <div className="flex shrink-0 items-center justify-between gap-2">
            <h2 className="text-[12.5px] font-semibold text-[var(--text-primary)]">
              {t('API Key 资产构成', 'API Key Breakdown')}
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('assets', 'keys')}
              className="shrink-0 whitespace-nowrap text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--accent-text)] cursor-pointer"
            >
              {t('查看资产 →', 'View Keys →')}
            </button>
          </div>

          {kindEntries.length === 0 ? (
            <div className="mt-2 flex min-h-0 flex-1 items-center justify-center rounded-lg border border-dashed border-[var(--border-strong)] text-xs text-[var(--text-muted)]">
              {t('暂无可统计的 API Key 资产', 'No API key assets yet')}
            </div>
          ) : (
            <>
              <div className="mt-2 flex h-2 w-full shrink-0 overflow-hidden rounded-full bg-[var(--bg-muted)]">
                {kindEntries.map(([kind, n], idx) => {
                  const dimmed = hoveredKind !== null && hoveredKind !== kind;
                  return (
                    <div
                      key={kind}
                      style={{ width: `${Math.max(4, (n / kindSum) * 100)}%` }}
                      onMouseEnter={() => setHoveredKind(kind)}
                      onMouseLeave={() => setHoveredKind(null)}
                      className={cn(
                        'h-full cursor-pointer transition-opacity duration-150',
                        KIND_COLORS[idx % KIND_COLORS.length],
                        dimmed && 'opacity-35'
                      )}
                    />
                  );
                })}
              </div>
              <div className="stream-scroller mt-1.5 min-h-0 flex-1 space-y-0 overflow-y-auto pr-1">
                {kindEntries.map(([kind, n], idx) => {
                  const isHovered = hoveredKind === kind;
                  const dimmed = hoveredKind !== null && hoveredKind !== kind;
                  const pctRaw = (n / kindSum) * 100;
                  const pctLabel = pctRaw > 0 && pctRaw < 1 ? '<1%' : `${Math.round(pctRaw)}%`;
                  return (
                    <div
                      key={kind}
                      onMouseEnter={() => setHoveredKind(kind)}
                      onMouseLeave={() => setHoveredKind(null)}
                      className={cn(
                        'flex items-center justify-between rounded-md px-2 py-[2.5px] text-[11.5px] leading-4 transition-all duration-150 cursor-default',
                        isHovered && 'bg-[var(--bg-muted)]/85',
                        dimmed && 'opacity-45'
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2 text-[var(--text-secondary)]">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${KIND_COLORS[idx % KIND_COLORS.length]}`} />
                        <span className="truncate">{kind}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2 font-mono tabular-nums">
                        <span
                          className={cn(
                            'text-[11px] transition-colors',
                            isHovered ? 'font-medium text-[var(--text-primary)]' : 'text-[var(--text-muted)]'
                          )}
                        >
                          {pctLabel}
                        </span>
                        <span className="font-semibold text-[var(--text-primary)]">{n}</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Row 3: 自适应首屏主工作区 — 左【站点产能排行】/ 右【最新产出 | 近期任务】 */}
      <div className="grid shrink-0 grid-cols-1 gap-2.5 overflow-visible lg:min-h-0 lg:flex-1 lg:grid-cols-2 lg:overflow-hidden">
        <Card className="flex min-h-[260px] flex-col overflow-hidden lg:min-h-0">
          <div className="flex min-h-10 h-auto shrink-0 flex-wrap items-center justify-between gap-2 gap-y-1 border-b border-[var(--border-hairline)] px-3.5 py-1.5 sm:h-10 sm:flex-nowrap sm:py-0">
            <div className="flex items-center gap-2">
              <h2 className="text-[13px] font-semibold text-[var(--text-primary)]">
                {t('站点产能排行', 'Site Output Leaderboard')}
              </h2>
              {pinnedSites.size > 0 && (
                <button
                  type="button"
                  onClick={() => setRankMode((m) => (m === 'top' ? 'pinned' : 'top'))}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
                    rankMode === 'pinned'
                      ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                      : 'bg-[var(--bg-muted)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  )}
                  title={t('切换置顶主力优先展示', 'Toggle pinned sites first')}
                >
                  <Pin className="h-2.5 w-2.5 fill-current" />
                  <span>
                    {rankMode === 'pinned'
                      ? t('置顶优先', 'Pinned First')
                      : t(`置顶 (${pinnedSites.size})`, `Pinned (${pinnedSites.size})`)}
                  </span>
                </button>
              )}
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => onNavigate('fleet', 'projects')}
            >
              {t('进入站点任务 →', 'Open Fleet →')}
            </Button>
          </div>
          {!rankedProjects.length ? (
            <div className="flex min-h-0 flex-1 items-center justify-center p-3">
              <EmptyState
                icon={<Rocket className="h-4 w-4" />}
                title={t('暂无站点产出数据', 'No site output data yet')}
                description={t(
                  '通过协议工坊派生或用「AI 对话」接入站点后，实时产能将自动汇聚于此。',
                  'Scaffold a site in Studio or onboard via AI Agent to track live output here.'
                )}
                action={
                  <div className="flex items-center justify-center gap-2">
                    <Button variant="primary" size="sm" onClick={() => onNavigate('studio')}>
                      {t('前往协议工坊', 'Open Studio')}
                    </Button>
                    {meta?.features.ai_agent && (
                      <Button variant="secondary" size="sm" onClick={() => onNavigate('agent')}>
                        {t('AI 对话', 'AI Agent')}
                      </Button>
                    )}
                  </div>
                }
              />
            </div>
          ) : (
            <div className="stream-scroller min-h-0 flex-1 overflow-x-auto overflow-y-auto">
              <table className="studio-table w-full min-w-[340px] table-fixed text-left text-[12.5px]">
                <colgroup>
                  <col />
                  <col className="w-[66px] sm:w-[82px]" />
                  <col className="w-[74px] sm:w-[94px]" />
                  <col className="w-[60px] sm:w-[74px]" />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-[var(--bg-surface)]/95 backdrop-blur-xs shadow-[inset_0_-1px_0_0_var(--border-hairline)]">
                  <tr className="text-[11px] text-[var(--text-secondary)]">
                    <th className="whitespace-nowrap px-3.5 font-medium">
                      <button
                        type="button"
                        onClick={() => toggleRankSort('project')}
                        className={cn(
                          'inline-flex items-center gap-1 transition-colors hover:text-[var(--text-primary)] cursor-pointer',
                          rankSortBy === 'project' && 'font-semibold text-[var(--accent-text)]'
                        )}
                      >
                        <span>{t('站点 / 工程', 'Site / Project')}</span>
                        {renderRankSortIcon('project')}
                      </button>
                    </th>
                    <th className="whitespace-nowrap px-2 text-right font-medium">
                      <button
                        type="button"
                        onClick={() => toggleRankSort('ok')}
                        className={cn(
                          'ml-auto inline-flex items-center gap-1 transition-colors hover:text-[var(--text-primary)] cursor-pointer',
                          rankSortBy === 'ok' && 'font-semibold text-[var(--accent-text)]'
                        )}
                      >
                        <span>{t('成号数', 'Accounts')}</span>
                        {renderRankSortIcon('ok')}
                      </button>
                    </th>
                    <th className="whitespace-nowrap px-2 text-right font-medium">
                      <button
                        type="button"
                        onClick={() => toggleRankSort('keys')}
                        className={cn(
                          'ml-auto inline-flex items-center gap-1 transition-colors hover:text-[var(--text-primary)] cursor-pointer',
                          rankSortBy === 'keys' && 'font-semibold text-[var(--accent-text)]'
                        )}
                      >
                        <span>{t('有效 Key', 'Valid Keys')}</span>
                        {renderRankSortIcon('keys')}
                      </button>
                    </th>
                    <th className="whitespace-nowrap px-3.5 text-right font-medium">{t('操作', 'Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]/75">
                  {rankedProjects.map((p) => (
                    <tr key={p.project} className="transition-colors hover:bg-[var(--bg-muted)]/60">
                      <td className="px-3.5 font-mono font-medium text-[var(--text-primary)]">
                        <span className="flex min-w-0 items-center gap-1.5">
                          {pinnedSites.has(p.project) && <Pin className="h-3 w-3 shrink-0 fill-amber-500 text-amber-500" />}
                          <span className="truncate" title={p.project}>{p.project}</span>
                        </span>
                      </td>
                      <td className="px-2 text-right font-mono tabular-nums text-[var(--text-secondary)]">{p.ok_total}</td>
                      <td className="px-2 text-right font-mono tabular-nums">
                        <button
                          type="button"
                          onClick={() => onOpenKeysForProject(p.project)}
                          className="font-semibold text-emerald-600 hover:underline dark:text-emerald-400 cursor-pointer"
                        >
                          {p.valid_keys}
                        </button>
                      </td>
                      <td className="px-3.5 text-right">
                        <button
                          type="button"
                          onClick={() => onLaunchSite(p.project)}
                          className="text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--accent-text)] cursor-pointer"
                        >
                          {t('启动 →', 'Run →')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="flex min-h-[260px] flex-col overflow-hidden lg:min-h-0">
          <div className="flex min-h-10 h-auto shrink-0 flex-wrap items-center justify-between gap-2 gap-y-1 border-b border-[var(--border-hairline)] px-3 py-1.5 sm:h-10 sm:flex-nowrap sm:py-0">
            <div className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-mantle)] p-0.5">
              <button
                type="button"
                onClick={() => setRightTab('accounts')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                  rightTab === 'accounts'
                    ? 'bg-[var(--bg-surface)] font-semibold text-[var(--accent-text)] shadow-2xs ring-1 ring-[var(--border-hairline)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                )}
              >
                {t('最新产出', 'Recent Outputs')} ({recentAccounts.length})
              </button>
              <button
                type="button"
                onClick={() => setRightTab('jobs')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                  rightTab === 'jobs'
                    ? 'bg-[var(--bg-surface)] font-semibold text-[var(--accent-text)] shadow-2xs ring-1 ring-[var(--border-hairline)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                )}
              >
                {t('近期任务', 'Recent Jobs')} ({recentJobs.length})
              </button>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() =>
                rightTab === 'accounts' ? onNavigate('assets', 'accounts') : onNavigate('fleet', 'logs')
              }
            >
              {rightTab === 'accounts' ? t('查看账号资产 →', 'View Accounts →') : t('实时日志 →', 'Live Logs →')}
            </Button>
          </div>

          {rightTab === 'accounts' ? (
            !recentAccounts.length ? (
              <div className="flex min-h-0 flex-1 items-center justify-center p-4 text-xs text-zinc-500 dark:text-zinc-400">
                {t(
                  '暂无最新成号记录，跑通任意站点任务后实时汇聚于此。',
                  'No recent accounts yet. Completed runs will stream here live.'
                )}
              </div>
            ) : (
              <div
                className={cn(
                  'stream-scroller min-h-0 flex-1 divide-y divide-zinc-100 overflow-y-auto overflow-x-hidden dark:divide-zinc-800/70',
                  recentAccounts.length > 3 && 'fade-bottom-mask pb-4'
                )}
              >
                {recentAccounts.slice(0, 16).map((acc, idx) => (
                  <div
                    key={`${acc.project}-${acc.email}-${idx}`}
                    className="flex items-center justify-between gap-3 px-3.5 py-2 hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span
                          className="truncate font-mono text-[12.5px] font-medium text-zinc-900 dark:text-zinc-100"
                          title={acc.email}
                        >
                          {acc.email || '—'}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px]">
                        <span
                          className="shrink-0 rounded bg-zinc-100 px-1.5 py-0.5 font-mono leading-none font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                          title={acc.project}
                        >
                          {acc.project.replace(/-register$/, '')}
                        </span>
                        <Badge tone={acc.has_key ? 'emerald' : 'neutral'} className="px-1.5 py-0 text-[10.5px]">
                          {acc.kind}
                        </Badge>
                        {acc.masked_key && (
                          <span className="truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400" title={acc.masked_key}>
                            {acc.masked_key}
                          </span>
                        )}
                      </div>
                    </div>
                    <CopyButton text={acc.has_key ? acc.credential : acc.email} label={t('复制', 'Copy')} />
                  </div>
                ))}
              </div>
            )
          ) : !recentJobs.length ? (
            <div className="flex min-h-0 flex-1 items-center justify-center p-3">
              <EmptyState
                icon={<Terminal className="h-4 w-4" />}
                title={t('当前尚无运行中或历史任务', 'No active or past jobs')}
                description={t(
                  '在站点任务页启动任意站点，即可实时观察 SSE 进程日志。',
                  'Launch any site in Fleet to stream live SSE logs here.'
                )}
                action={
                  <Button variant="secondary" size="sm" onClick={() => onNavigate('fleet', 'projects')}>
                    {t('进入站点任务', 'Open Fleet')}
                  </Button>
                }
              />
            </div>
          ) : (
            <div
              className={cn(
                'stream-scroller min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2.5',
                recentJobs.length > 3 && 'fade-bottom-mask pb-5'
              )}
            >
              {recentJobs.map((j) => (
                <button
                  key={j.id}
                  type="button"
                  onClick={() => (onOpenJobLogs ? onOpenJobLogs(j.id) : onNavigate('fleet', 'logs'))}
                  className="flex w-full items-center justify-between rounded-lg border border-zinc-200/80 bg-white/60 px-3 py-2 text-left text-xs transition-colors hover:border-zinc-300 hover:bg-zinc-50/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 dark:border-zinc-800/80 dark:bg-zinc-900/50 dark:hover:border-zinc-700 dark:hover:bg-zinc-800/40 cursor-pointer"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <StatusDot status={j.status} />
                    <div className="min-w-0">
                      <div className="truncate font-mono font-medium text-zinc-900 dark:text-zinc-100">{j.project}</div>
                      <div className="flex items-center gap-2 text-[10.5px] text-zinc-500">
                        <span>-n {j.count}</span>
                        <span>-c {j.concurrency}</span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {j.duration_s}s
                        </span>
                      </div>
                    </div>
                  </div>
                  <Badge
                    tone={
                      j.status === 'running' ? 'blue' : j.status === 'done' ? 'emerald' : j.status === 'stopped' ? 'neutral' : 'rose'
                    }
                  >
                    {JOB_STATUS_LABELS[j.status]
                      ? isEn
                        ? JOB_STATUS_LABELS[j.status].en
                        : JOB_STATUS_LABELS[j.status].zh
                      : j.status}
                  </Badge>
                </button>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
