import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Coins,
  Download,
  FileSpreadsheet,
  FilterX,
  Flame,
  Gauge,
  Info,
  Layers,
  Loader2,
  MessageSquare,
  RefreshCw,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch } from '../../lib/api';
import { getViewCache, setViewCache } from '../../lib/cache';
import { useI18n } from '../../lib/i18n';
import type {
  LlmUsageAnalyticsResponse,
  LlmUsageHeatmapCell,
  LlmUsageModelRow,
  LlmUsageProfileRow,
  LlmUsageSeriesPoint,
  RouteId,
} from '../../types';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  SelectMenu,
  cn,
  useToast,
} from '../UiPrimitives';
import { ProviderIcon } from './ProviderIcon';

type UsageRange = '24h' | '7d' | '30d' | 'all';
type UsageMetric = 'tokens' | 'cost' | 'calls';
type UsageGranularity = 'auto' | 'hour' | 'day';
type BreakdownTab = 'models' | 'profiles';
type RankSortCol = 'tokens' | 'cache' | 'cost' | 'calls';

function formatCompactTokens(n?: number | null): string {
  const v = Number(n ?? 0);
  if (!Number.isFinite(v) || v <= 0) return '0';
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 100_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(v >= 10_000_000 ? 1 : 2)}M`;
  if (v >= 100_000) return `${Math.round(v / 1000)}K`;
  if (v >= 1000) return `${(v / 1000).toFixed(1)}K`;
  return String(Math.round(v));
}

function formatAxisMetric(v: number, metric: UsageMetric): string {
  if (!Number.isFinite(v) || v <= 0) return '0';
  if (metric === 'cost') {
    if (v < 0.01) return `$${v.toFixed(3)}`;
    if (v < 1) return `$${v.toFixed(2)}`;
    if (v < 100) return `$${v.toFixed(1)}`;
    return `$${Math.round(v)}`;
  }
  if (metric === 'calls') {
    return v >= 1000 ? `${(v / 1000).toFixed(1)}K` : String(Math.round(v));
  }
  return formatCompactTokens(v);
}

function formatUsd(v?: number | null): string {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n) || n <= 0) return '$0.00';
  if (n < 0.01) return `$${n.toFixed(4)}`;
  if (n < 100) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(1)}`;
}

function formatDurationBrief(ms?: number | null): string {
  const n = Number(ms ?? 0);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n < 1000) return `${Math.round(n)}ms`;
  const sec = n / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const mins = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${mins}m${String(rem).padStart(2, '0')}s`;
}

function formatCachePct(pct?: number | null): string {
  if (pct === undefined || pct === null || !Number.isFinite(pct)) return '—';
  if (pct >= 100) return '100%';
  if (pct <= 0) return '0%';
  return `${pct.toFixed(1)}%`;
}

function cacheToneClass(pct?: number | null): string {
  if (pct === undefined || pct === null || !Number.isFinite(pct)) return 'text-[var(--text-muted)]';
  if (pct >= 60) return 'text-emerald-600 dark:text-emerald-400';
  if (pct >= 20) return 'text-amber-600 dark:text-amber-400';
  return 'text-[var(--text-secondary)]';
}

function shortenModelLabel(model?: string): string {
  const raw = (model || '').trim();
  if (!raw) return '—';
  return raw;
}

function sessionStatusDot(status?: string, isEn = false): { cls: string; label: string } {
  switch (status) {
    case 'running':
      return { cls: 'bg-sky-500 animate-pulse', label: isEn ? 'Running' : '执行中' };
    case 'done':
      return { cls: 'bg-emerald-500', label: isEn ? 'Completed' : '已完成' };
    case 'failed':
    case 'error':
      return { cls: 'bg-rose-500', label: isEn ? 'Failed' : '失败' };
    case 'waiting_approval':
      return { cls: 'bg-amber-500', label: isEn ? 'Pending Approval' : '待审批' };
    default:
      return { cls: 'bg-zinc-400 dark:bg-zinc-500', label: status || (isEn ? 'Stopped' : '已停止') };
  }
}

function localizePricingTier(tier: string | undefined, isEn: boolean): string {
  if (!tier) return '';
  if (!isEn) return tier;
  if (tier === '免费') return 'Free';
  if (tier === '未知') return 'Unknown';
  return tier;
}

function localizePricingNote(note: string | undefined, isEn: boolean): string {
  if (!isEn) return note || '费用按公开标价参考估算';
  if (!note || /[\u4e00-\u9fff]/.test(note)) {
    return 'Estimated from public list pricing (free models = $0; actual relay/custom billing may vary).';
  }
  return note;
}

function heatmapCellClass(level: number): string {
  switch (level) {
    case 1:
      return 'border-emerald-500/25 bg-emerald-500/20 hover:border-emerald-500/60 dark:border-emerald-400/25 dark:bg-emerald-500/22';
    case 2:
      return 'border-emerald-500/40 bg-emerald-500/45 hover:border-emerald-500/80 dark:border-emerald-400/40 dark:bg-emerald-500/45';
    case 3:
      return 'border-emerald-600/50 bg-emerald-500/72 hover:border-emerald-600 dark:border-emerald-400/60 dark:bg-emerald-500/72';
    case 4:
      return 'border-emerald-700/60 bg-emerald-600 hover:border-emerald-700 dark:border-emerald-300/70 dark:bg-emerald-400';
    default:
      return 'border-[var(--border-hairline)] bg-[var(--bg-surface)]/85 hover:border-[var(--border-strong)]';
  }
}

function triggerFileDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface UsageTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: LlmUsageSeriesPoint }>;
  metric: UsageMetric;
}

function UsageChartTooltip({ active, payload, metric }: UsageTooltipProps) {
  const { t } = useI18n();
  if (!active || !payload?.length) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;
  return (
    <div className="min-w-[196px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2.5 text-xs text-[var(--text-primary)] shadow-lg">
      <div className="mb-1.5 flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-1">
        <span className="font-mono text-[11px] font-semibold text-[var(--text-primary)]">{pt.bucket}</span>
        <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
          {t(`${pt.calls} 次调用`, `${pt.calls} calls`)}
        </span>
      </div>

      {metric === 'tokens' && (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              <span className="h-2.5 w-1 shrink-0 rounded-[2px] bg-emerald-500" />
              <span>{t('缓存读取', 'Cache Read')}</span>
            </span>
            <span className="font-mono font-semibold tabular-nums">{formatCompactTokens(pt.cache_read_tokens)}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              <span className="h-2.5 w-1 shrink-0 rounded-[2px] bg-amber-500" />
              <span>{t('直算输入', 'Uncached Input')}</span>
            </span>
            <span className="font-mono font-semibold tabular-nums">{formatCompactTokens(pt.uncached_input_tokens)}</span>
          </div>
          {pt.cache_write_tokens > 0 && (
            <div className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                <span className="h-2.5 w-1 shrink-0 rounded-[2px] bg-violet-500" />
                <span>{t('缓存写入', 'Cache Write')}</span>
              </span>
              <span className="font-mono font-semibold tabular-nums">{formatCompactTokens(pt.cache_write_tokens)}</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              <span className="h-2.5 w-1 shrink-0 rounded-[2px] bg-sky-500" />
              <span>{t('模型输出', 'Output')}</span>
            </span>
            <span className="font-mono font-semibold tabular-nums">{formatCompactTokens(pt.output_tokens)}</span>
          </div>
        </div>
      )}

      {metric === 'cost' && (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              <span className="h-2.5 w-1 shrink-0 rounded-[2px] bg-sky-500" />
              <span>{t('参考实估', 'Est. Cost')}</span>
            </span>
            <span className="font-mono font-semibold tabular-nums">{formatUsd(pt.estimated_cost_usd)}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              <span className="h-2.5 w-1 shrink-0 rounded-[2px] bg-emerald-500" />
              <span>{t('缓存省下', 'Cache Saved')}</span>
            </span>
            <span className="font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              {formatUsd(pt.cache_saved_usd)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-[var(--text-muted)]">{t('无缓存原价', 'Without Cache')}</span>
            <span className="font-mono tabular-nums text-[var(--text-secondary)]">{formatUsd(pt.no_cache_cost_usd)}</span>
          </div>
        </div>
      )}

      {metric === 'calls' && (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              <span className="h-2.5 w-1 shrink-0 rounded-[2px] bg-emerald-500" />
              <span>{t('成功', 'Success')}</span>
            </span>
            <span className="font-mono font-semibold tabular-nums">{pt.ok_calls}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              <span className="h-2.5 w-1 shrink-0 rounded-[2px] bg-rose-500" />
              <span>{t('失败', 'Failed')}</span>
            </span>
            <span className="font-mono font-semibold tabular-nums">{pt.fail_calls}</span>
          </div>
        </div>
      )}

      {pt.total_tokens > 0 && (
        <div className="mt-1.5 space-y-0.5 border-t border-[var(--border-hairline)] pt-1.5 text-[11px]">
          <div className="flex items-center justify-between gap-4">
            <span className="text-[var(--text-muted)]">{t('合计 Token', 'Total Tokens')}</span>
            <span className="font-mono font-semibold tabular-nums">{pt.total_tokens.toLocaleString()}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-[var(--text-muted)]">{t('缓存命中', 'Cache Hit')}</span>
            <span className={cn('font-mono font-semibold tabular-nums', cacheToneClass(pt.cache_hit_pct))}>
              {formatCachePct(pt.cache_hit_pct)}
            </span>
          </div>
          {metric !== 'cost' && pt.estimated_cost_usd > 0 && (
            <div className="flex items-center justify-between gap-4">
              <span className="text-[var(--text-muted)]">{t('参考费用', 'Est. Cost')}</span>
              <span className="font-mono tabular-nums text-[var(--text-secondary)]">
                {formatUsd(pt.estimated_cost_usd)}
                {pt.cache_saved_usd > 0
                  ? t(` (省 ${formatUsd(pt.cache_saved_usd)})`, ` (saved ${formatUsd(pt.cache_saved_usd)})`)
                  : ''}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface CompositionPart {
  id: string;
  label: string;
  value: number;
  pct: number;
  barClass: string;
  dotClass: string;
}

const UsageTrendChartCard = React.memo(function UsageTrendChartCard({
  series,
  metric,
  effGran,
  canToggleGranularity,
  hasCacheWrite,
  hasSeriesData,
  onGranularityChange,
  onNavigate,
}: {
  series: LlmUsageSeriesPoint[];
  metric: UsageMetric;
  effGran: string;
  canToggleGranularity: boolean;
  hasCacheWrite: boolean;
  hasSeriesData: boolean;
  onGranularityChange: (g: UsageGranularity) => void;
  onNavigate?: (route: RouteId, subTab?: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex min-h-[210px] flex-col overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-mantle)] p-3 lg:col-span-8 lg:min-h-0">
      <div className="mb-1.5 flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-[12.5px] font-semibold text-[var(--text-primary)]">
            {metric === 'tokens'
              ? t('Token 消耗分层趋势', 'Token Usage Breakdown')
              : metric === 'cost'
                ? t('参考费用与缓存省流趋势', 'Est. Cost & Cache Savings')
                : t('模型请求成功 / 失败趋势', 'Requests (Success / Failed)')}
          </h2>
          {canToggleGranularity && (
            <div className="inline-flex items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]/80 p-0.5 text-[10.5px]">
              <button
                type="button"
                onClick={() => onGranularityChange('day')}
                className={cn(
                  'rounded px-1.5 py-0.5 transition-colors cursor-pointer',
                  effGran === 'day'
                    ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                )}
              >
                {t('按日', 'Daily')}
              </button>
              <button
                type="button"
                onClick={() => onGranularityChange('hour')}
                className={cn(
                  'rounded px-1.5 py-0.5 transition-colors cursor-pointer',
                  effGran === 'hour'
                    ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                )}
              >
                {t('按时', 'Hourly')}
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-[var(--text-secondary)]">
          {metric === 'tokens' && (
            <>
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-emerald-500" />
                {t('缓存读', 'Cache Read')}
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-amber-500" />
                {t('直算入', 'Uncached')}
              </span>
              {hasCacheWrite && (
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-xs bg-violet-500" />
                  {t('缓存写', 'Cache Write')}
                </span>
              )}
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-sky-500" />
                {t('输出', 'Output')}
              </span>
            </>
          )}
          {metric === 'cost' && (
            <>
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-sky-500" />
                {t('参考实估', 'Est. Cost')}
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-emerald-500/65" />
                {t('缓存省下', 'Saved')}
              </span>
            </>
          )}
          {metric === 'calls' && (
            <>
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-emerald-500" />
                {t('成功', 'Success')}
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-rose-500" />
                {t('失败', 'Failed')}
              </span>
            </>
          )}
        </div>
      </div>

      <div className="relative min-h-[155px] flex-1 w-full lg:min-h-0 [&_.recharts-layer]:outline-hidden [&_.recharts-surface]:outline-hidden [&_.recharts-wrapper]:outline-hidden">
        <div className="h-full w-full lg:absolute lg:inset-0">
          <ResponsiveContainer width="100%" height="100%">
          <BarChart data={series} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-hairline)" />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 10, fill: 'var(--text-muted)' }}
              axisLine={false}
              tickLine={false}
              minTickGap={16}
            />
            <YAxis
              tick={{ fontSize: 10, fill: 'var(--text-muted)' }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v) => formatAxisMetric(Number(v), metric)}
              width={48}
            />
            <Tooltip
              isAnimationActive={false}
              animationDuration={0}
              wrapperStyle={{ pointerEvents: 'none', outline: 'none' }}
              cursor={{ fill: 'rgba(147,153,178,0.12)' }}
              content={<UsageChartTooltip metric={metric} />}
            />
            {metric === 'tokens' && (
              <Bar
                dataKey="cache_read_tokens"
                name={t('缓存读取', 'Cache Read')}
                stackId="tok"
                fill="var(--color-emerald-500)"
                isAnimationActive={false}
                maxBarSize={28}
              />
            )}
            {metric === 'tokens' && (
              <Bar
                dataKey="uncached_input_tokens"
                name={t('直算输入', 'Uncached Input')}
                stackId="tok"
                fill="var(--color-amber-500)"
                isAnimationActive={false}
                maxBarSize={28}
              />
            )}
            {metric === 'tokens' && (
              <Bar
                dataKey="cache_write_tokens"
                name={t('缓存写入', 'Cache Write')}
                stackId="tok"
                fill="var(--color-violet-500)"
                isAnimationActive={false}
                maxBarSize={28}
              />
            )}
            {metric === 'tokens' && (
              <Bar
                dataKey="output_tokens"
                name={t('模型输出', 'Output')}
                stackId="tok"
                fill="var(--color-sky-500)"
                radius={[3, 3, 0, 0]}
                isAnimationActive={false}
                maxBarSize={28}
              />
            )}
            {metric === 'cost' && (
              <Bar
                dataKey="estimated_cost_usd"
                name={t('参考实估', 'Est. Cost')}
                stackId="cost"
                fill="var(--color-sky-500)"
                isAnimationActive={false}
                maxBarSize={28}
              />
            )}
            {metric === 'cost' && (
              <Bar
                dataKey="cache_saved_usd"
                name={t('缓存省下', 'Cache Saved')}
                stackId="cost"
                fill="var(--color-emerald-500)"
                fillOpacity={0.55}
                radius={[3, 3, 0, 0]}
                isAnimationActive={false}
                maxBarSize={28}
              />
            )}
            {metric === 'calls' && (
              <Bar
                dataKey="ok_calls"
                name={t('成功', 'Success')}
                stackId="calls"
                fill="var(--color-emerald-500)"
                isAnimationActive={false}
                maxBarSize={28}
              />
            )}
            {metric === 'calls' && (
              <Bar
                dataKey="fail_calls"
                name={t('失败', 'Failed')}
                stackId="calls"
                fill="var(--color-rose-500)"
                radius={[3, 3, 0, 0]}
                isAnimationActive={false}
                maxBarSize={28}
              />
            )}
          </BarChart>
        </ResponsiveContainer>
        </div>

        {!hasSeriesData && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center rounded-lg bg-[var(--bg-mantle)]/90">
            <div className="pointer-events-auto text-center">
              <div className="text-xs font-medium text-[var(--text-primary)]">
                {t('当前时间范围暂无 LLM 调用消耗', 'No LLM usage in this time range')}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                {t(
                  '在「AI 对话」运行任意任务或点击渠道「实测」后，趋势图会自动累积。',
                  'Run any task in AI Chat or test a provider to populate usage trends.'
                )}
              </div>
              {onNavigate && (
                <Button variant="primary" size="sm" className="mt-2" onClick={() => onNavigate('agent')}>
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{t('进入 AI 对话', 'Open AI Chat')}</span>
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});

const UsageCompositionSection = React.memo(function UsageCompositionSection({
  parts,
  noCacheCost,
  realCost,
  savedCost,
  savingsPct,
  realCostBarPct,
  embedded = false,
}: {
  parts: CompositionPart[];
  noCacheCost: number;
  realCost: number;
  savedCost: number;
  savingsPct: number;
  realCostBarPct: number;
  embedded?: boolean;
}) {
  const { t } = useI18n();
  const [hoveredPart, setHoveredPart] = useState<string | null>(null);
  return (
    <div className="flex flex-1 flex-col justify-between gap-2">
      {!embedded && (
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[12.5px] font-semibold text-[var(--text-primary)]">
            {t('输入 / 缓存 / 输出构成', 'Input / Cache / Output Mix')}
          </h2>
          {savedCost > 0 && (
            <span className="font-mono text-[10.5px] font-semibold text-emerald-600 dark:text-emerald-400">
              {t(`缓存省 ${savingsPct}%`, `Saved ${savingsPct}%`)}
            </span>
          )}
        </div>
      )}

      <div className="space-y-2">
        <div className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--bg-muted)]">
          {parts
            .filter((p) => p.value > 0)
            .map((part) => {
              const dimmed = hoveredPart !== null && hoveredPart !== part.id;
              return (
                <div
                  key={part.id}
                  style={{ width: `${Math.max(2, part.pct)}%` }}
                  onMouseEnter={() => setHoveredPart(part.id)}
                  onMouseLeave={() => setHoveredPart(null)}
                  title={`${part.label}: ${part.value.toLocaleString()} (${part.pct.toFixed(1)}%)`}
                  className={cn(
                    'h-full cursor-pointer transition-opacity duration-150',
                    part.barClass,
                    dimmed && 'opacity-30'
                  )}
                />
              );
            })}
        </div>

        <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px]">
          {parts.map((part) => {
            const isHov = hoveredPart === part.id;
            const dimmed = hoveredPart !== null && hoveredPart !== part.id;
            const pctStr = part.value === 0 ? '0%' : part.pct < 0.1 ? '<0.1%' : `${part.pct.toFixed(1)}%`;
            return (
              <div
                key={part.id}
                onMouseEnter={() => setHoveredPart(part.id)}
                onMouseLeave={() => setHoveredPart(null)}
                className={cn(
                  'flex min-w-0 items-center justify-between gap-1 rounded px-1 py-0.5 transition-colors cursor-default',
                  isHov && 'bg-[var(--bg-surface)]',
                  dimmed && 'opacity-45'
                )}
              >
                <span className="flex shrink-0 items-center gap-1 whitespace-nowrap text-[var(--text-secondary)]">
                  <span className={cn('h-2 w-2 shrink-0 rounded-full', part.dotClass)} />
                  <span>{part.label}</span>
                </span>
                <span className="truncate font-mono tabular-nums">
                  <strong className="font-semibold text-[var(--text-primary)]">{formatCompactTokens(part.value)}</strong>
                  <span className="ml-1 hidden text-[10px] text-[var(--text-muted)] xl:inline">{pctStr}</span>
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {noCacheCost > 0 && (
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]/80 px-2.5 py-2 text-[10.5px]">
          <div className="flex items-center justify-between gap-2 font-mono tabular-nums">
            <span className="text-[var(--text-muted)]">
              {t(`无缓存 ${formatUsd(noCacheCost)}`, `No cache ${formatUsd(noCacheCost)}`)}
            </span>
            <span className="font-semibold text-[var(--text-primary)]">
              {t(`实估 ${formatUsd(realCost)}`, `Est. ${formatUsd(realCost)}`)}
              <span className="ml-1 text-emerald-600 dark:text-emerald-400">(-{formatUsd(savedCost)})</span>
            </span>
          </div>
          <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-emerald-500/20">
            <div className="h-full rounded-full bg-sky-500" style={{ width: `${realCostBarPct}%` }} />
          </div>
        </div>
      )}
    </div>
  );
});

const WEEKDAY_AXIS_LABELS_ZH = ['一', '', '三', '', '五', '', '日'] as const;
const WEEKDAY_AXIS_LABELS_EN = ['M', '', 'W', '', 'F', '', 'S'] as const;

const UsageHeatmapSection = React.memo(function UsageHeatmapSection({
  mode,
  cells,
  embedded = false,
}: {
  mode: 'hourly' | 'daily';
  cells: LlmUsageHeatmapCell[];
  embedded?: boolean;
}) {
  const { t, isEn } = useI18n();
  const [hoveredCell, setHoveredCell] = useState<LlmUsageHeatmapCell | null>(null);
  const weekdayLabels = isEn ? WEEKDAY_AXIS_LABELS_EN : WEEKDAY_AXIS_LABELS_ZH;

  // 按自然周（周一=0 .. 周日=6）严格对齐列矩阵，杜绝列间拉伸留白与星期错位
  const calendarWeeks = useMemo<Array<Array<LlmUsageHeatmapCell | null>>>(() => {
    if (mode !== 'daily' || cells.length === 0) return [];
    const firstWd = Math.max(0, Math.min(6, Number(cells[0]?.weekday ?? 0)));
    const padded: Array<LlmUsageHeatmapCell | null> = [
      ...Array.from({ length: firstWd }, () => null),
      ...cells,
    ];
    while (padded.length % 7 !== 0) padded.push(null);
    const cols: Array<Array<LlmUsageHeatmapCell | null>> = [];
    for (let i = 0; i < padded.length; i += 7) {
      cols.push(padded.slice(i, i + 7));
    }
    return cols;
  }, [mode, cells]);

  const activeStats = useMemo(() => {
    let activeCount = 0;
    let peakTokens = 0;
    for (const c of cells) {
      if (c.total_tokens > 0) {
        activeCount += 1;
        if (c.total_tokens > peakTokens) peakTokens = c.total_tokens;
      }
    }
    return { activeCount, peakTokens };
  }, [cells]);

  const fallbackCell = useMemo(
    () => [...cells].reverse().find((c) => c.total_tokens > 0) || null,
    [cells]
  );
  const activeCell = hoveredCell || fallbackCell;

  return (
    <div className={cn('flex flex-1 flex-col justify-between gap-2', !embedded && 'border-t border-[var(--border-hairline)] pt-2.5')}>
      <div className="flex items-center justify-between gap-2 text-[10.5px]">
        <span className="flex shrink-0 items-center gap-1 font-medium text-[var(--text-secondary)]">
          <Flame className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
          <span>{mode === 'hourly' ? t('近 24 小时热度', 'Last 24h Activity') : t('近 12 周自然日历', '12-Week Calendar')}</span>
        </span>
        <span className="truncate font-mono tabular-nums text-[var(--text-primary)]">
          {activeCell && activeCell.total_tokens > 0
            ? t(
                `${activeCell.date} · ${formatCompactTokens(activeCell.total_tokens)} · ${activeCell.calls}次`,
                `${activeCell.date} · ${formatCompactTokens(activeCell.total_tokens)} · ${activeCell.calls} calls`
              )
            : t('悬停查看明细', 'Hover cell for details')}
        </span>
      </div>

      {mode === 'hourly' ? (
        <div className="space-y-2">
          <div className="grid grid-cols-12 gap-1" onMouseLeave={() => setHoveredCell(null)}>
            {cells.map((cell) => (
              <div
                key={cell.key}
                onMouseEnter={() => setHoveredCell(cell)}
                title={t(
                  `${cell.date} · ${formatCompactTokens(cell.total_tokens)} Token · ${cell.calls} 次`,
                  `${cell.date} · ${formatCompactTokens(cell.total_tokens)} tokens · ${cell.calls} calls`
                )}
                className={cn(
                  'flex h-6 items-center justify-center rounded-[3px] border font-mono text-[9.5px] tabular-nums transition-colors cursor-default',
                  heatmapCellClass(cell.level),
                  cell.level >= 3 ? 'text-white dark:text-zinc-950 font-semibold' : 'text-[var(--text-muted)]'
                )}
              >
                {cell.short_label}
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
            <span className="font-mono tabular-nums">
              {t(`活跃 ${activeStats.activeCount}/24 时段`, `Active ${activeStats.activeCount}/24 hrs`)}
              {activeStats.peakTokens > 0
                ? t(
                    ` · 峰值 ${formatCompactTokens(activeStats.peakTokens)}`,
                    ` · Peak ${formatCompactTokens(activeStats.peakTokens)}`
                  )
                : ''}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <span>{t('少', 'Less')}</span>
              {[0, 1, 2, 3, 4].map((lvl) => (
                <span key={lvl} className={cn('h-2 w-2 rounded-[2px] border', heatmapCellClass(lvl))} />
              ))}
              <span>{t('多', 'More')}</span>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-stretch justify-between gap-x-3 gap-y-2">
          <div className="flex items-start gap-1.5" onMouseLeave={() => setHoveredCell(null)}>
            <div className="grid shrink-0 grid-rows-7 gap-[3px] text-[9px] leading-[11px] text-[var(--text-muted)] select-none">
              {weekdayLabels.map((lbl, idx) => (
                <span key={idx} className="flex h-[11px] items-center">
                  {lbl}
                </span>
              ))}
            </div>
            <div className="inline-flex shrink-0 gap-[3px]" data-heatmap-grid="daily">
              {calendarWeeks.map((week, wIdx) => (
                <div key={wIdx} className="grid grid-rows-7 gap-[3px]">
                  {week.map((cell, rIdx) =>
                    cell ? (
                      <div
                        key={cell.key}
                        data-heatmap-cell={cell.key}
                        onMouseEnter={() => setHoveredCell(cell)}
                        title={t(
                          `${cell.date} · ${formatCompactTokens(cell.total_tokens)} Token · ${cell.calls} 次 · 命中 ${formatCachePct(cell.cache_hit_pct)}`,
                          `${cell.date} · ${formatCompactTokens(cell.total_tokens)} tokens · ${cell.calls} calls · Cache ${formatCachePct(cell.cache_hit_pct)}`
                        )}
                        className={cn(
                          'h-[11px] w-[11px] rounded-[2.5px] border transition-colors cursor-default',
                          heatmapCellClass(cell.level)
                        )}
                      />
                    ) : (
                      <div key={`pad-${wIdx}-${rIdx}`} className="h-[11px] w-[11px]" aria-hidden="true" />
                    )
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="flex min-w-[78px] flex-1 flex-row items-center justify-between gap-2 text-[10px] text-[var(--text-muted)] xl:flex-col xl:items-end xl:justify-between">
            <div className="flex items-center gap-2 font-mono tabular-nums xl:flex-col xl:items-end xl:gap-1">
              <span>
                {isEn ? (
                  <>
                    Active <strong className="font-semibold text-[var(--text-primary)]">{activeStats.activeCount}</strong>d
                  </>
                ) : (
                  <>
                    活跃 <strong className="font-semibold text-[var(--text-primary)]">{activeStats.activeCount}</strong> 天
                  </>
                )}
              </span>
              {activeStats.peakTokens > 0 && (
                <span>
                  {isEn ? (
                    <>
                      Peak <strong className="font-semibold text-[var(--text-primary)]">{formatCompactTokens(activeStats.peakTokens)}</strong>
                    </>
                  ) : (
                    <>
                      峰值 <strong className="font-semibold text-[var(--text-primary)]">{formatCompactTokens(activeStats.peakTokens)}</strong>
                    </>
                  )}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-[3px]">
              <span>{t('少', 'Less')}</span>
              {[0, 1, 2, 3, 4].map((lvl) => (
                <span key={lvl} className={cn('h-[9px] w-[9px] rounded-[2px] border', heatmapCellClass(lvl))} />
              ))}
              <span>{t('多', 'More')}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

const UsageSideInsightCard = React.memo(function UsageSideInsightCard({
  parts,
  noCacheCost,
  realCost,
  savedCost,
  savingsPct,
  realCostBarPct,
  heatmapMode,
  heatmapCells,
}: {
  parts: CompositionPart[];
  noCacheCost: number;
  realCost: number;
  savedCost: number;
  savingsPct: number;
  realCostBarPct: number;
  heatmapMode: 'hourly' | 'daily';
  heatmapCells: LlmUsageHeatmapCell[];
}) {
  const { t } = useI18n();
  const [sideTab, setSideTab] = useState<'composition' | 'heatmap'>('composition');
  return (
    <div
      data-usage-right-card="true"
      className="flex min-h-[196px] flex-col overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-mantle)] p-3 lg:col-span-4 lg:min-h-0"
    >
      <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
        <div className="inline-flex items-center gap-0.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]/80 p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setSideTab('composition')}
            className={cn(
              'rounded px-2 py-0.5 font-medium transition-colors cursor-pointer',
              sideTab === 'composition'
                ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
          >
            {t('构成与省流', 'Mix & Savings')}
          </button>
          <button
            type="button"
            onClick={() => setSideTab('heatmap')}
            className={cn(
              'rounded px-2 py-0.5 font-medium transition-colors cursor-pointer',
              sideTab === 'heatmap'
                ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
          >
            {t('活跃热力', 'Heatmap')}
          </button>
        </div>
        {sideTab === 'composition' && savedCost > 0 && (
          <span className="shrink-0 font-mono text-[10.5px] font-semibold text-emerald-600 dark:text-emerald-400">
            {t(`缓存省 ${savingsPct}%`, `Saved ${savingsPct}%`)}
          </span>
        )}
      </div>

      {sideTab === 'composition' ? (
        <UsageCompositionSection
          embedded
          parts={parts}
          noCacheCost={noCacheCost}
          realCost={realCost}
          savedCost={savedCost}
          savingsPct={savingsPct}
          realCostBarPct={realCostBarPct}
        />
      ) : (
        <UsageHeatmapSection embedded mode={heatmapMode} cells={heatmapCells} />
      )}
    </div>
  );
});

export function LlmUsagePanel({
  refreshTick,
  onNavigate,
  onInspectLogs,
}: {
  refreshTick: number;
  onNavigate?: (route: RouteId, subTab?: string) => void;
  onInspectLogs?: (query: string) => void;
}) {
  const { push } = useToast();
  const { t, isEn } = useI18n();
  const [range, setRange] = useState<UsageRange>('7d');
  const [metric, setMetric] = useState<UsageMetric>('tokens');
  const [granularity, setGranularity] = useState<UsageGranularity>('auto');
  const [selectedProfile, setSelectedProfile] = useState<string>('');
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [breakdownTab, setBreakdownTab] = useState<BreakdownTab>('models');
  const [rankSortBy, setRankSortBy] = useState<RankSortCol>('tokens');
  const [rankSortDir, setRankSortDir] = useState<'asc' | 'desc'>('desc');

  const cacheKey = `llm:usage:${range}:${granularity}:${selectedProfile}:${selectedModel}`;
  const cachedInit = useMemo(() => getViewCache<LlmUsageAnalyticsResponse>(cacheKey), [cacheKey]);
  const [data, setData] = useState<LlmUsageAnalyticsResponse | null>(() => cachedInit);
  const [loading, setLoading] = useState<boolean>(() => !cachedInit);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const reqSeqRef = useRef(0);

  const loadUsage = useCallback(
    async (opts?: { silent?: boolean }) => {
      const seq = ++reqSeqRef.current;
      const existing = getViewCache<LlmUsageAnalyticsResponse>(cacheKey);
      if (existing) {
        setData(existing);
        setLoading(false);
        if (!opts?.silent) setRefreshing(true);
      } else {
        setLoading(true);
        setRefreshing(true);
      }
      setErrorMsg('');
      try {
        const qs = new URLSearchParams({
          range,
          granularity,
          profile_id: selectedProfile,
          model: selectedModel,
        });
        const res = await apiFetch<LlmUsageAnalyticsResponse>(`/api/llm/usage?${qs.toString()}`);
        if (seq !== reqSeqRef.current) return;
        setData(res);
        setViewCache(cacheKey, res);
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        const msg = err instanceof Error ? err.message : t('加载 LLM Token 消耗数据失败', 'Failed to load LLM token usage');
        setErrorMsg(msg);
        if (!existing || !opts?.silent) push(msg, 'error');
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [cacheKey, range, granularity, selectedProfile, selectedModel, push, t]
  );

  useEffect(() => {
    void loadUsage({ silent: true });
  }, [loadUsage, refreshTick]);

  // 切换时间范围时重置粒度为 auto，防止 30d 下残留 hour 选项
  const handleRangeChange = (next: UsageRange) => {
    setRange(next);
    setGranularity('auto');
  };

  const toggleRankSort = (col: RankSortCol) => {
    if (rankSortBy === col) {
      setRankSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setRankSortBy(col);
      setRankSortDir('desc');
    }
  };

  const renderSortIcon = (col: RankSortCol) => {
    if (rankSortBy !== col) return <ArrowUpDown className="h-3 w-3 opacity-35" />;
    return rankSortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-[var(--accent-text)]" />
    ) : (
      <ArrowUp className="h-3 w-3 text-[var(--accent-text)]" />
    );
  };

  const sortRows = useCallback(
    <T extends { total_tokens: number; cache_hit_pct: number | null; estimated_cost_usd: number; calls: number }>(
      rows: T[]
    ): T[] => {
      const dir = rankSortDir === 'asc' ? 1 : -1;
      return [...rows].sort((a, b) => {
        let cmp = 0;
        if (rankSortBy === 'tokens') cmp = a.total_tokens - b.total_tokens;
        else if (rankSortBy === 'cache') cmp = (a.cache_hit_pct ?? -1) - (b.cache_hit_pct ?? -1);
        else if (rankSortBy === 'cost') cmp = a.estimated_cost_usd - b.estimated_cost_usd;
        else cmp = a.calls - b.calls;
        if (cmp !== 0) return cmp * dir;
        return b.total_tokens - a.total_tokens;
      });
    },
    [rankSortBy, rankSortDir]
  );

  const sortedModels = useMemo<LlmUsageModelRow[]>(() => sortRows(data?.by_model || []), [data?.by_model, sortRows]);
  const sortedProfiles = useMemo<LlmUsageProfileRow[]>(() => sortRows(data?.by_profile || []), [data?.by_profile, sortRows]);
  const sessions = data?.by_session || [];

  const profileOptions = useMemo(
    () => [
      { value: '', label: t('全部渠道', 'All Providers') },
      ...(data?.filters?.profiles || []).map((p) => ({ value: p.id, label: p.name })),
    ],
    [data?.filters?.profiles, t]
  );

  const modelOptions = useMemo(
    () => [
      { value: '', label: t('全部模型', 'All Models') },
      ...(data?.filters?.models || []).map((m) => ({ value: m, label: m })),
    ],
    [data?.filters?.models, t]
  );

  const summary = data?.summary;
  const lifetime = data?.session_lifetime;
  const hasFilters = Boolean(selectedProfile || selectedModel);

  const compositionParts = useMemo(() => {
    const cr = summary?.cache_read_tokens ?? 0;
    const unc = summary?.uncached_input_tokens ?? 0;
    const cw = summary?.cache_write_tokens ?? 0;
    const out = summary?.output_tokens ?? 0;
    const total = Math.max(1, cr + unc + cw + out);
    return [
      {
        id: 'cache_read',
        label: t('缓存读取', 'Cache Read'),
        value: cr,
        pct: (cr / total) * 100,
        barClass: 'bg-emerald-500',
        dotClass: 'bg-emerald-500',
      },
      {
        id: 'uncached',
        label: t('直算输入', 'Uncached'),
        value: unc,
        pct: (unc / total) * 100,
        barClass: 'bg-amber-500',
        dotClass: 'bg-amber-500',
      },
      {
        id: 'output',
        label: t('模型输出', 'Output'),
        value: out,
        pct: (out / total) * 100,
        barClass: 'bg-sky-500',
        dotClass: 'bg-sky-500',
      },
      {
        id: 'cache_write',
        label: t('缓存写入', 'Cache Write'),
        value: cw,
        pct: (cw / total) * 100,
        barClass: 'bg-violet-500',
        dotClass: 'bg-violet-500',
      },
    ];
  }, [summary, t]);

  const handleExportJson = () => {
    if (!data) return;
    const stamp = new Date().toISOString().slice(0, 10);
    triggerFileDownload(
      `llm-token-usage-${range}-${stamp}.json`,
      JSON.stringify(data, null, 2),
      'application/json;charset=utf-8'
    );
    push(t('已导出 Token 消耗统计 JSON 报告', 'Exported token usage report (JSON)'), 'success');
  };

  const handleExportCsv = () => {
    if (!data) return;
    const lines: string[] = [
      t(
        '时间桶,调用数,成功数,失败数,总Token,直算输入,缓存读取,缓存写入,模型输出,缓存命中率(%),参考费用(USD),缓存省流(USD)',
        'Bucket,Calls,Success,Failed,Total Tokens,Uncached Input,Cache Read,Cache Write,Output,Cache Hit (%),Est. Cost (USD),Cache Saved (USD)'
      ),
    ];
    for (const s of data.series || []) {
      lines.push(
        [
          s.bucket,
          s.calls,
          s.ok_calls,
          s.fail_calls,
          s.total_tokens,
          s.uncached_input_tokens,
          s.cache_read_tokens,
          s.cache_write_tokens,
          s.output_tokens,
          s.cache_hit_pct ?? '',
          s.estimated_cost_usd,
          s.cache_saved_usd,
        ].join(',')
      );
    }
    lines.push('');
    lines.push(
      t(
        '模型,调用数,成功率(%),总Token,输入Token,缓存读取,输出Token,缓存命中率(%),均速(tok/s),参考费用(USD),缓存省流(USD)',
        'Model,Calls,Success Rate (%),Total Tokens,Input Tokens,Cache Read,Output Tokens,Cache Hit (%),Avg Speed (tok/s),Est. Cost (USD),Cache Saved (USD)'
      )
    );
    for (const m of data.by_model || []) {
      lines.push(
        [
          `"${m.model.replace(/"/g, '""')}"`,
          m.calls,
          m.success_rate,
          m.total_tokens,
          m.input_tokens,
          m.cache_read_tokens,
          m.output_tokens,
          m.cache_hit_pct ?? '',
          m.avg_tok_s,
          m.estimated_cost_usd,
          m.cache_saved_usd,
        ].join(',')
      );
    }
    const stamp = new Date().toISOString().slice(0, 10);
    triggerFileDownload(
      `llm-token-usage-${range}-${stamp}.csv`,
      '\uFEFF' + lines.join('\r\n'),
      'text/csv;charset=utf-8'
    );
    push(
      t(
        '已导出 Token 消耗明细 CSV（UTF-8 带 BOM，Excel 直开无乱码）',
        'Exported token usage breakdown (UTF-8 CSV)'
      ),
      'success'
    );
  };

  if (loading && !data) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto lg:overflow-hidden">
        <div className="h-11 shrink-0 animate-pulse rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]" />
        <div className="grid shrink-0 grid-cols-2 gap-2.5 md:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-[86px] animate-pulse rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]" />
          ))}
        </div>
        <div className="grid shrink-0 grid-cols-1 gap-2.5 lg:h-[248px] lg:grid-cols-12">
          <div className="animate-pulse rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-mantle)] lg:col-span-8" />
          <div className="animate-pulse rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-mantle)] lg:col-span-4" />
        </div>
        <div className="grid min-h-[200px] flex-1 grid-cols-1 gap-2.5 xl:grid-cols-12">
          <div className="animate-pulse rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] xl:col-span-7" />
          <div className="animate-pulse rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] xl:col-span-5" />
        </div>
      </div>
    );
  }

  if (!data && errorMsg) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center">
        <EmptyState
          icon={<Coins className="h-4 w-4 text-rose-500" />}
          title={t('Token 消耗统计加载失败', 'Failed to load token usage')}
          description={errorMsg}
          action={
            <Button variant="primary" size="sm" onClick={() => void loadUsage()}>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{t('重试', 'Retry')}</span>
            </Button>
          }
        />
      </div>
    );
  }

  const series = data?.series || [];
  const hasSeriesData = series.some((s) => s.total_tokens > 0 || s.calls > 0);
  const canToggleGranularity = range === '7d' || range === 'all';
  const effGran = data?.granularity || 'day';

  const noCacheCost = summary?.no_cache_cost_usd ?? 0;
  const realCost = summary?.estimated_cost_usd ?? 0;
  const savedCost = summary?.cache_saved_usd ?? 0;
  const savingsPct = summary?.cache_savings_pct ?? 0;
  const realCostBarPct = noCacheCost > 0 ? Math.max(4, Math.min(100, (realCost / noCacheCost) * 100)) : 0;
  const localizedPricingNote = localizePricingNote(data?.pricing_note, isEn);

  return (
    <div data-usage-root="true" className="flex h-full min-h-0 flex-1 flex-col gap-2 overflow-y-auto lg:overflow-hidden">
      {/* ==================== 顶栏筛选与导出控制条 ==================== */}
      <Card className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* 时间范围切换 */}
          <div className="inline-flex h-8 items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] p-0.5">
            {(
              [
                { id: '24h', label: '24h' },
                { id: '7d', label: t('近 7 天', '7d') },
                { id: '30d', label: t('近 30 天', '30d') },
                { id: 'all', label: t('全部', 'All') },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleRangeChange(opt.id)}
                className={cn(
                  'inline-flex h-full items-center rounded-md px-2.5 text-[11.5px] font-medium transition-colors cursor-pointer',
                  range === opt.id
                    ? 'bg-[var(--bg-surface)] font-semibold text-[var(--text-primary)] shadow-2xs ring-1 ring-[var(--border-hairline)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* 指标口径切换 */}
          <div className="inline-flex h-8 items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] p-0.5">
            {(
              [
                { id: 'tokens', label: t('Token 量', 'Tokens') },
                { id: 'cost', label: t('参考费用', 'Cost') },
                { id: 'calls', label: t('调用次数', 'Calls') },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMetric(opt.id)}
                className={cn(
                  'inline-flex h-full items-center rounded-md px-2.5 text-[11.5px] font-medium transition-colors cursor-pointer',
                  metric === opt.id
                    ? 'bg-[var(--bg-surface)] font-semibold text-[var(--accent-text)] shadow-2xs ring-1 ring-[var(--border-hairline)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* 渠道 / 模型 SelectMenu 筛选 */}
          <SelectMenu
            value={selectedProfile}
            onChange={setSelectedProfile}
            options={profileOptions}
            placeholder={t('全部渠道', 'All Providers')}
            className="w-36"
            size="sm"
          />
          <SelectMenu
            value={selectedModel}
            onChange={setSelectedModel}
            options={modelOptions}
            placeholder={t('全部模型', 'All Models')}
            className="w-44"
            size="sm"
          />

          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setSelectedProfile('');
                setSelectedModel('');
              }}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-muted)]/70 px-2 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)] cursor-pointer"
            >
              <FilterX className="h-3 w-3" />
              <span>{t('重置筛选', 'Reset')}</span>
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {refreshing && <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--text-muted)]" />}
          <Button variant="secondary" size="sm" className="h-7 px-2 text-[11.5px]" onClick={handleExportCsv} disabled={!data}>
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>CSV</span>
          </Button>
          <Button variant="secondary" size="sm" className="h-7 px-2 text-[11.5px]" onClick={handleExportJson} disabled={!data}>
            <Download className="h-3.5 w-3.5" />
            <span>JSON</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="h-7 w-7 p-0"
            title={t('刷新消耗统计', 'Refresh usage stats')}
            onClick={() => void loadUsage()}
            disabled={refreshing}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
          </Button>
        </div>
      </Card>

      {errorMsg && (
        <div className="flex shrink-0 items-center justify-between gap-2 rounded-lg border border-rose-200/90 bg-rose-50/85 px-3 py-1.5 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-300">
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate" title={errorMsg}>
              {errorMsg}
            </span>
          </div>
          <Button variant="secondary" size="sm" disabled={refreshing} onClick={() => void loadUsage()}>
            <RefreshCw className={cn('h-3 w-3', refreshing && 'animate-spin')} />
            <span>{t('重试', 'Retry')}</span>
          </Button>
        </div>
      )}

      {/* ==================== Row 1: 5 张核心 KPI 指标条（对齐仪表盘三级视觉层级） ==================== */}
      <div className="grid shrink-0 grid-cols-2 gap-2.5 md:grid-cols-5">
        {/* KPI 1: 总消耗 Token */}
        <div
          className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2.5"
          title={
            lifetime?.has_older_pruned
              ? t(
                  `周期明细账本 ${formatCompactTokens(summary?.total_tokens)} · 全量历史会话累计 ${formatCompactTokens(lifetime.total_tokens)}（含升级前滚动裁剪的旧调用）`,
                  `Window ledger ${formatCompactTokens(summary?.total_tokens)} · Lifetime sessions ${formatCompactTokens(lifetime.total_tokens)} (includes earlier pruned logs)`
                )
              : t(
                  `输入 ${(summary?.input_tokens ?? 0).toLocaleString()} · 输出 ${(summary?.output_tokens ?? 0).toLocaleString()}`,
                  `Input ${(summary?.input_tokens ?? 0).toLocaleString()} · Output ${(summary?.output_tokens ?? 0).toLocaleString()}`
                )
          }
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="truncate text-[11px] font-medium text-[var(--text-secondary)]">
              {t('总消耗 Token', 'Total Tokens')}
            </span>
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--bg-muted)]/80">
              <Layers className="h-3.5 w-3.5 text-[var(--accent-text)]" />
            </span>
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="font-mono text-[22px] leading-7 font-semibold tracking-tight tabular-nums text-[var(--text-primary)]">
              {formatCompactTokens(summary?.total_tokens)}
            </span>
            {(summary?.today_tokens ?? 0) > 0 && (
              <span className="truncate rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                {t(`今日 +${formatCompactTokens(summary?.today_tokens)}`, `Today +${formatCompactTokens(summary?.today_tokens)}`)}
              </span>
            )}
          </div>
          <div className="mt-0.5 truncate font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
            {t(
              `入 ${formatCompactTokens(summary?.input_tokens)} · 出 ${formatCompactTokens(summary?.output_tokens)}`,
              `In ${formatCompactTokens(summary?.input_tokens)} · Out ${formatCompactTokens(summary?.output_tokens)}`
            )}
          </div>
        </div>

        {/* KPI 2: 前缀缓存命中率 */}
        <div
          className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5"
          title={t(
            `缓存读取 ${(summary?.cache_read_tokens ?? 0).toLocaleString()} / 总输入 ${(summary?.input_tokens ?? 0).toLocaleString()} · 未缓存直算 ${(summary?.uncached_input_tokens ?? 0).toLocaleString()}`,
            `Cache read ${(summary?.cache_read_tokens ?? 0).toLocaleString()} / Input ${(summary?.input_tokens ?? 0).toLocaleString()} · Uncached ${(summary?.uncached_input_tokens ?? 0).toLocaleString()}`
          )}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="truncate text-[11px] font-medium text-[var(--text-secondary)]">
              {t('前缀缓存命中', 'Cache Hit Rate')}
            </span>
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--bg-muted)]/80">
              <Zap className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            </span>
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span
              className={cn(
                'font-mono text-[22px] leading-7 font-semibold tracking-tight tabular-nums',
                cacheToneClass(summary?.cache_hit_pct)
              )}
            >
              {formatCachePct(summary?.cache_hit_pct)}
            </span>
            <div className="h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-[var(--bg-muted)]">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all"
                style={{ width: `${Math.min(100, Math.max(0, summary?.cache_hit_pct ?? 0))}%` }}
              />
            </div>
          </div>
          <div className="mt-0.5 truncate font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
            {t(
              `缓读 ${formatCompactTokens(summary?.cache_read_tokens)} · 直算 ${formatCompactTokens(summary?.uncached_input_tokens)}`,
              `Hit ${formatCompactTokens(summary?.cache_read_tokens)} · Miss ${formatCompactTokens(summary?.uncached_input_tokens)}`
            )}
          </div>
        </div>

        {/* KPI 3: 参考估算费用 & 缓存省流 */}
        <div
          className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5"
          title={t(
            `${localizedPricingNote}\n无缓存参考原价: ${formatUsd(noCacheCost)} · 缓存省下: ${formatUsd(savedCost)} (${savingsPct}%)`,
            `${localizedPricingNote}\nWithout cache: ${formatUsd(noCacheCost)} · Saved: ${formatUsd(savedCost)} (${savingsPct}%)`
          )}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="truncate text-[11px] font-medium text-[var(--text-secondary)]">
              {t('参考估算成本', 'Estimated Cost')}
            </span>
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--bg-muted)]/80">
              <Coins className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            </span>
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="font-mono text-[22px] leading-7 font-semibold tracking-tight tabular-nums text-[var(--text-primary)]">
              {formatUsd(realCost)}
            </span>
            {savedCost > 0 && (
              <span className="truncate rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                {t(`省 ${formatUsd(savedCost)}`, `Saved ${formatUsd(savedCost)}`)}
              </span>
            )}
          </div>
          <div className="mt-0.5 truncate font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
            {savedCost > 0
              ? t(`缓存省流 ${savingsPct}% · 公开参考价`, `Saved ${savingsPct}% · List price`)
              : t('按模型公开标价估算', 'Est. from list pricing')}
          </div>
        </div>

        {/* KPI 4: 调用规模与成功率 */}
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5">
          <div className="flex items-center justify-between gap-1.5">
            <span className="truncate text-[11px] font-medium text-[var(--text-secondary)]">
              {t('请求规模', 'Requests')}
            </span>
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--bg-muted)]/80">
              <Activity className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
            </span>
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="font-mono text-[22px] leading-7 font-semibold tracking-tight tabular-nums text-[var(--text-primary)]">
              {(summary?.calls ?? 0).toLocaleString()}
            </span>
            {(summary?.calls ?? 0) > 0 && (
              <span
                className={cn(
                  'truncate rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums',
                  (summary?.success_rate ?? 0) >= 90
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : (summary?.success_rate ?? 0) >= 75
                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                      : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                )}
              >
                {t(`成功 ${summary?.success_rate ?? 0}%`, `${summary?.success_rate ?? 0}% OK`)}
              </span>
            )}
          </div>
          <div className="mt-0.5 truncate font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
            {t(`成功 ${summary?.ok_calls ?? 0} · 失败 ${summary?.fail_calls ?? 0}`, `OK ${summary?.ok_calls ?? 0} · Fail ${summary?.fail_calls ?? 0}`)}
          </div>
        </div>

        {/* KPI 5: 推理吞吐与首字延迟 */}
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5">
          <div className="flex items-center justify-between gap-1.5">
            <span className="truncate text-[11px] font-medium text-[var(--text-secondary)]">
              {t('推理吞吐性能', 'Throughput')}
            </span>
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[var(--bg-muted)]/80">
              <Gauge className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
            </span>
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <span className="font-mono text-[22px] leading-7 font-semibold tracking-tight tabular-nums text-[var(--text-primary)]">
              {(summary?.avg_tok_s ?? 0) > 0 ? summary!.avg_tok_s.toFixed(1) : '—'}
            </span>
            {(summary?.avg_tok_s ?? 0) > 0 && (
              <span className="font-mono text-[11px] text-[var(--text-muted)]">tok/s</span>
            )}
          </div>
          <div className="mt-0.5 truncate font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
            {t(
              `均首字 ${formatDurationBrief(summary?.avg_ttft_ms)} · 均耗 ${formatDurationBrief(summary?.avg_latency_ms)}`,
              `TTFT ${formatDurationBrief(summary?.avg_ttft_ms)} · Avg ${formatDurationBrief(summary?.avg_latency_ms)}`
            )}
          </div>
        </div>
      </div>

      {/* ==================== Row 2: 2:1 紧凑单屏分析带（224px 对齐仪表盘，右侧切页防裁切 + 零外层滚动） ==================== */}
      <div className="grid shrink-0 grid-cols-1 gap-2.5 lg:h-[224px] lg:grid-cols-12">
        <UsageTrendChartCard
          series={series}
          metric={metric}
          effGran={effGran}
          canToggleGranularity={canToggleGranularity}
          hasCacheWrite={(summary?.cache_write_tokens ?? 0) > 0}
          hasSeriesData={hasSeriesData}
          onGranularityChange={setGranularity}
          onNavigate={onNavigate}
        />

        <UsageSideInsightCard
          parts={compositionParts}
          noCacheCost={noCacheCost}
          realCost={realCost}
          savedCost={savedCost}
          savingsPct={savingsPct}
          realCostBarPct={realCostBarPct}
          heatmapMode={data?.heatmap?.mode || 'daily'}
          heatmapCells={data?.heatmap?.cells || []}
        />
      </div>

      {/* ==================== Row 3: 多维排行（单屏自适应剩余高度，仅表内滚动） ==================== */}
      <div className="grid min-h-[240px] flex-1 grid-cols-1 gap-2.5 lg:min-h-0 xl:grid-cols-12">
        {/* 左 7 列: 按模型 / 按渠道排行 */}
        <Card className="flex min-h-[240px] flex-col overflow-hidden lg:min-h-0 xl:col-span-7">
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-3">
            <div className="inline-flex items-center gap-0.5 rounded-lg bg-[var(--bg-mantle)] p-0.5">
              <button
                type="button"
                onClick={() => setBreakdownTab('models')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                  breakdownTab === 'models'
                    ? 'bg-[var(--bg-surface)] font-semibold text-[var(--accent-text)] shadow-2xs ring-1 ring-[var(--border-hairline)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                )}
              >
                {t(`按模型 (${sortedModels.length})`, `Models (${sortedModels.length})`)}
              </button>
              <button
                type="button"
                onClick={() => setBreakdownTab('profiles')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                  breakdownTab === 'profiles'
                    ? 'bg-[var(--bg-surface)] font-semibold text-[var(--accent-text)] shadow-2xs ring-1 ring-[var(--border-hairline)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                )}
              >
                {t(`按渠道 (${sortedProfiles.length})`, `Providers (${sortedProfiles.length})`)}
              </button>
            </div>
            <span className="hidden text-[11px] text-[var(--text-muted)] sm:inline">
              {t('点击行可联动筛选顶部趋势图', 'Click a row to filter charts')}
            </span>
          </div>

          {(breakdownTab === 'models' ? sortedModels : sortedProfiles).length === 0 ? (
            <div className="flex min-h-[180px] flex-1 items-center justify-center p-4">
              <EmptyState
                icon={<Layers className="h-4 w-4" />}
                title={t('暂无分组统计数据', 'No breakdown data')}
                description={t(
                  '切换时间范围或清空筛选条件以查看历史消耗。',
                  'Change the time range or clear filters to inspect historical usage.'
                )}
              />
            </div>
          ) : (
            <div className="stream-scroller min-h-0 flex-1 overflow-auto">
              <table className="studio-table w-full min-w-[520px] table-fixed text-left text-xs">
                <colgroup>
                  <col />
                  <col className="w-[96px]" />
                  <col className="w-[64px]" />
                  <col className="w-[76px]" />
                  <col className="w-[78px]" />
                  <col className="w-[44px]" />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-[var(--bg-surface)]/95 backdrop-blur-xs shadow-[inset_0_-1px_0_0_var(--border-hairline)]">
                  <tr className="text-[11px] text-[var(--text-secondary)]">
                    <th className="px-3 font-medium">
                      {breakdownTab === 'models' ? t('模型', 'Model') : t('供应商渠道', 'Provider')}
                    </th>
                    <th className="px-2 text-right font-medium">
                      <button
                        type="button"
                        onClick={() => toggleRankSort('tokens')}
                        className="ml-auto inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <span>{t('总 Token', 'Tokens')}</span>
                        {renderSortIcon('tokens')}
                      </button>
                    </th>
                    <th className="px-2 text-right font-medium">
                      <button
                        type="button"
                        onClick={() => toggleRankSort('cache')}
                        className="ml-auto inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <span>{t('缓存', 'Cache')}</span>
                        {renderSortIcon('cache')}
                      </button>
                    </th>
                    <th className="px-2 text-right font-medium">
                      <button
                        type="button"
                        onClick={() => toggleRankSort('calls')}
                        className="ml-auto inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <span>{t('调用 / 速', 'Calls')}</span>
                        {renderSortIcon('calls')}
                      </button>
                    </th>
                    <th className="px-2 text-right font-medium">
                      <button
                        type="button"
                        onClick={() => toggleRankSort('cost')}
                        className="ml-auto inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <span>{t('参考估算', 'Cost')}</span>
                        {renderSortIcon('cost')}
                      </button>
                    </th>
                    <th className="px-2.5 text-right font-medium">{t('日志', 'Logs')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]/70">
                  {breakdownTab === 'models'
                    ? sortedModels.map((row) => {
                        const isSelected = selectedModel === row.model;
                        return (
                          <tr
                            key={row.model}
                            onClick={() => setSelectedModel((prev) => (prev === row.model ? '' : row.model))}
                            className={cn(
                              'transition-colors cursor-pointer',
                              isSelected ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg-muted)]/55'
                            )}
                          >
                            <td className="px-3 py-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <ProviderIcon model={row.model} name={row.model} size="sm" />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate font-mono text-[12px] font-medium text-[var(--text-primary)]" title={row.model}>
                                      {shortenModelLabel(row.model)}
                                    </span>
                                    <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                                      {row.share_pct}%
                                    </span>
                                  </div>
                                  <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-[var(--bg-muted)]">
                                    <div
                                      className="h-full rounded-full bg-[var(--accent-bar)]/75"
                                      style={{ width: `${Math.max(row.total_tokens > 0 ? 2 : 0, Math.min(100, row.share_pct))}%` }}
                                    />
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="px-2 py-2 text-right font-mono tabular-nums">
                              <div className="font-semibold text-[var(--text-primary)]">{formatCompactTokens(row.total_tokens)}</div>
                              <div className="text-[10px] text-[var(--text-muted)]">
                                {formatCompactTokens(row.input_tokens)} / {formatCompactTokens(row.output_tokens)}
                              </div>
                            </td>
                            <td className="px-2 py-2 text-right font-mono tabular-nums">
                              <span className={cn('font-semibold', cacheToneClass(row.cache_hit_pct))}>
                                {formatCachePct(row.cache_hit_pct)}
                              </span>
                            </td>
                            <td className="px-2 py-2 text-right font-mono tabular-nums">
                              <div className="text-[var(--text-primary)]">
                                {row.calls}
                                <span className="ml-1 text-[10px] text-[var(--text-muted)]">{row.success_rate}%</span>
                              </div>
                              <div className="text-[10px] text-[var(--text-muted)]">
                                {row.avg_tok_s > 0 ? `${row.avg_tok_s.toFixed(0)} tok/s` : '—'}
                              </div>
                            </td>
                            <td
                              className="px-2 py-2 text-right font-mono tabular-nums"
                              title={
                                row.pricing_tier
                                  ? t(
                                      `计价参考档位: ${row.pricing_tier}`,
                                      `Pricing tier: ${localizePricingTier(row.pricing_tier, isEn)}`
                                    )
                                  : undefined
                              }
                            >
                              <div className="font-medium text-[var(--text-primary)]">
                                {row.pricing_matched ? formatUsd(row.estimated_cost_usd) : '—'}
                              </div>
                              <div
                                className={cn(
                                  'truncate text-[10px]',
                                  row.cache_saved_usd > 0 || row.pricing_tier === '免费'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-[var(--text-muted)]'
                                )}
                              >
                                {row.cache_saved_usd > 0
                                  ? t(`省 ${formatUsd(row.cache_saved_usd)}`, `-${formatUsd(row.cache_saved_usd)}`)
                                  : row.pricing_tier === '免费'
                                    ? t('免费', 'Free')
                                    : row.pricing_matched
                                      ? '—'
                                      : t('未定价', 'Unpriced')}
                              </div>
                            </td>
                            <td className="px-2.5 py-2 text-right">
                              {onInspectLogs && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onInspectLogs(row.model);
                                  }}
                                  className="text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent-text)] hover:underline cursor-pointer"
                                  title={t(`查看 ${row.model} 的原始调用报文`, `Inspect raw call logs for ${row.model}`)}
                                >
                                  {t('查看', 'Logs')}
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    : sortedProfiles.map((row) => {
                        const isSelected = selectedProfile === row.profile_key;
                        return (
                          <tr
                            key={row.profile_key}
                            onClick={() => setSelectedProfile((prev) => (prev === row.profile_key ? '' : row.profile_key))}
                            className={cn(
                              'transition-colors cursor-pointer',
                              isSelected ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg-muted)]/55'
                            )}
                          >
                            <td className="px-3 py-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <ProviderIcon
                                  name={row.profile_name}
                                  baseUrl={row.base_url}
                                  format={row.format}
                                  iconUrl={row.icon_url || undefined}
                                  size="sm"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate font-medium text-[var(--text-primary)]" title={row.profile_name}>
                                      {row.profile_name}
                                    </span>
                                    <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                                      {t(`${row.models_count} 模型 · ${row.share_pct}%`, `${row.models_count} models · ${row.share_pct}%`)}
                                    </span>
                                  </div>
                                  <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-[var(--bg-muted)]">
                                    <div
                                      className="h-full rounded-full bg-[var(--accent-bar)]/75"
                                      style={{ width: `${Math.max(row.total_tokens > 0 ? 2 : 0, Math.min(100, row.share_pct))}%` }}
                                    />
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="px-2 py-2 text-right font-mono tabular-nums">
                              <div className="font-semibold text-[var(--text-primary)]">{formatCompactTokens(row.total_tokens)}</div>
                              <div className="text-[10px] text-[var(--text-muted)]">
                                {formatCompactTokens(row.input_tokens)} / {formatCompactTokens(row.output_tokens)}
                              </div>
                            </td>
                            <td className="px-2 py-2 text-right font-mono tabular-nums">
                              <span className={cn('font-semibold', cacheToneClass(row.cache_hit_pct))}>
                                {formatCachePct(row.cache_hit_pct)}
                              </span>
                            </td>
                            <td className="px-2 py-2 text-right font-mono tabular-nums">
                              <div className="text-[var(--text-primary)]">
                                {row.calls}
                                <span className="ml-1 text-[10px] text-[var(--text-muted)]">{row.success_rate}%</span>
                              </div>
                              <div className="text-[10px] text-[var(--text-muted)]">
                                {row.avg_tok_s > 0 ? `${row.avg_tok_s.toFixed(0)} tok/s` : '—'}
                              </div>
                            </td>
                            <td className="px-2 py-2 text-right font-mono tabular-nums">
                              <div className="font-medium text-[var(--text-primary)]">{formatUsd(row.estimated_cost_usd)}</div>
                              {row.cache_saved_usd > 0 && (
                                <div className="text-[10px] text-emerald-600 dark:text-emerald-400">
                                  {t(`省 ${formatUsd(row.cache_saved_usd)}`, `-${formatUsd(row.cache_saved_usd)}`)}
                                </div>
                              )}
                            </td>
                            <td className="px-2.5 py-2 text-right">
                              {onInspectLogs && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onInspectLogs(row.profile_name);
                                  }}
                                  className="text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent-text)] hover:underline cursor-pointer"
                                  title={t(`查看 ${row.profile_name} 的调用日志`, `Inspect call logs for ${row.profile_name}`)}
                                >
                                  {t('查看', 'Logs')}
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {/* 右 5 列: Agent 会话消耗排行（含全量会话生命周期对账） */}
        <Card className="flex min-h-[240px] flex-col overflow-hidden lg:min-h-0 xl:col-span-5">
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-3.5">
            <div className="flex min-w-0 items-center gap-2">
              <MessageSquare className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
              <h2 className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                {t('会话消耗排行', 'Top Sessions')}
              </h2>
              {lifetime && lifetime.total_tokens > 0 && (
                <span
                  title={
                    lifetime.has_older_pruned
                      ? t(
                          `历史会话累计全量 ${lifetime.total_tokens.toLocaleString()} Token（参考估 ${formatUsd(lifetime.estimated_cost_usd)}，缓存省 ${formatUsd(lifetime.cache_saved_usd)}）。旧版 500 条日志窗口之前的用量保留在会话汇总中，后续新调用已永久记入小时账本。`,
                          `Lifetime session total: ${lifetime.total_tokens.toLocaleString()} tokens (Est. ${formatUsd(lifetime.estimated_cost_usd)}, saved ${formatUsd(lifetime.cache_saved_usd)}). Earlier pruned entries are retained in session totals; new calls persist to the hourly ledger.`
                        )
                      : t(
                          `全部会话累计 ${lifetime.total_tokens.toLocaleString()} Token`,
                          `All sessions total: ${lifetime.total_tokens.toLocaleString()} tokens`
                        )
                  }
                >
                  <Badge tone="neutral" className="font-mono text-[10.5px] tabular-nums">
                    {t(`全量 ${formatCompactTokens(lifetime.total_tokens)}`, `All ${formatCompactTokens(lifetime.total_tokens)}`)}
                  </Badge>
                </span>
              )}
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('agent')}
                className="inline-flex shrink-0 items-center gap-0.5 text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent-text)] cursor-pointer"
              >
                <span>{t('AI 对话', 'AI Chat')}</span>
                <ArrowUpRight className="h-3 w-3" />
              </button>
            )}
          </div>

          {sessions.length === 0 ? (
            <div className="flex min-h-[180px] flex-1 items-center justify-center p-4">
              <EmptyState
                icon={<MessageSquare className="h-4 w-4" />}
                title={t('暂无会话消耗记录', 'No session usage yet')}
                description={t(
                  '在「AI 对话」执行自动探测或注册任务后，会话级消耗榜将呈现于此。',
                  'Run probing or registration tasks in AI Chat to see per-session rankings here.'
                )}
              />
            </div>
          ) : (
            <div className="stream-scroller min-h-0 flex-1 divide-y divide-[var(--border-hairline)]/70 overflow-y-auto">
              {sessions.map((s) => {
                const st = sessionStatusDot(s.status, isEn);
                return (
                  <div
                    key={s.session_id}
                    className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-[var(--bg-muted)]/55"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', st.cls)} title={st.label} />
                        <span className="truncate text-[12.5px] font-medium text-[var(--text-primary)]" title={s.title}>
                          {s.title}
                        </span>
                        {s.steps_count > 0 && (
                          <span className="shrink-0 rounded bg-[var(--bg-muted)] px-1 py-0.5 font-mono text-[9.5px] text-[var(--text-secondary)]">
                            {t(`${s.steps_count} 步`, `${s.steps_count} steps`)}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10.5px] text-[var(--text-muted)]">
                        {s.model && <span className="max-w-[165px] truncate">{s.model}</span>}
                        <span>
                          {t(
                            `入 ${formatCompactTokens(s.input_tokens)} · 出 ${formatCompactTokens(s.output_tokens)}`,
                            `In ${formatCompactTokens(s.input_tokens)} · Out ${formatCompactTokens(s.output_tokens)}`
                          )}
                        </span>
                        {s.has_pruned_history && (
                          <span
                            className="text-[10px] text-[var(--text-muted)]/85"
                            title={t(
                              `含历史已滚动清理的早期轮次；近窗口账本占 ${formatCompactTokens(s.window_total_tokens)}`,
                              `Includes earlier pruned turns; current window ledger has ${formatCompactTokens(s.window_total_tokens)}`
                            )}
                          >
                            {t('(全量)', '(All)')}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 text-right font-mono tabular-nums">
                      <div className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                        {formatCompactTokens(s.total_tokens)}
                      </div>
                      <div className="flex items-center justify-end gap-1.5 text-[10.5px]">
                        <span className={cacheToneClass(s.cache_hit_pct)}>
                          {t(`缓 ${formatCachePct(s.cache_hit_pct)}`, `Hit ${formatCachePct(s.cache_hit_pct)}`)}
                        </span>
                        {s.estimated_cost_usd > 0 && (
                          <span className="text-[var(--text-muted)]">{formatUsd(s.estimated_cost_usd)}</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {/* 底部极简说明行 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-[var(--text-muted)]">
        <span className="flex items-center gap-1.5">
          <Info className="h-3 w-3 shrink-0" />
          <span>{localizedPricingNote}</span>
        </span>
        <span className="font-mono tabular-nums">
          {t(
            `永久小时账本 · 更新于 ${data?.generated_at || '—'}`,
            `Persistent hourly ledger · Updated ${data?.generated_at || '—'}`
          )}
        </span>
      </div>
    </div>
  );
}
