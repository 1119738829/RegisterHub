import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  GitCompare,
  Play,
  RefreshCw,
  ShieldAlert,
  Terminal,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getViewCache, setViewCache } from '../lib/cache';
import { useI18n } from '../lib/i18n';
import type { EditionsStatus } from '../types';
import { Badge, Button, Card, CopyButton, EmptyState, cn, useToast, type BadgeTone } from '../components/UiPrimitives';

const DRIFT_STATUS_ORDER: Record<string, number> = {
  missing: 0,
  diverged: 1,
  diverged_pro: 2,
  diverged_community: 3,
  aligned: 4,
};

const DRIFT_STATUS_META: Record<string, { zh: string; en: string; tone: BadgeTone }> = {
  aligned: { zh: '已对齐', en: 'Aligned', tone: 'emerald' },
  diverged_pro: { zh: 'PRO 存在差异', en: 'PRO Diverged', tone: 'amber' },
  diverged_community: { zh: '社区版存在差异', en: 'Community Diverged', tone: 'amber' },
  diverged: { zh: '存在差异', en: 'Diverged', tone: 'amber' },
  missing: { zh: '缺失', en: 'Missing', tone: 'rose' },
};

function resolveDriftMeta(
  row: EditionsStatus['shared_drift'][number],
  isEn: boolean
): { label: string; tone: BadgeTone } {
  const mSha = (row.mother?.sha || '').trim();
  const pSha = (row.pro?.sha || '').trim();
  const cSha = (row.community?.sha || '').trim();
  const proDiff = Boolean(mSha && pSha && pSha !== mSha);
  const commDiff = Boolean(mSha && cSha && cSha !== mSha);
  if ((row.status === 'diverged_pro' || row.status.startsWith('diverged')) && commDiff && (proDiff || row.status === 'diverged_pro')) {
    return { label: isEn ? 'Both Diverged' : '双仓存在差异', tone: 'amber' };
  }
  const hit = DRIFT_STATUS_META[row.status];
  return hit ? { label: isEn ? hit.en : hit.zh, tone: hit.tone } : { label: row.status, tone: 'amber' };
}

export function EditionsPage({ refreshTick }: { refreshTick: number }) {
  const { push } = useToast();
  const { t, isEn } = useI18n();
  const cachedStatus = getViewCache<EditionsStatus>('editions:status');
  const [data, setData] = useState<EditionsStatus | null>(() => cachedStatus);
  const hasDataRef = useRef<boolean>(Boolean(cachedStatus));
  const [loading, setLoading] = useState<boolean>(() => !cachedStatus);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testOut, setTestOut] = useState<{ ok: boolean; returncode: number; output: string } | null>(null);
  const [sortBy, setSortBy] = useState<'none' | 'label' | 'status'>('none');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const toggleSort = (col: 'label' | 'status') => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
  };

  const renderSortIcon = (col: 'label' | 'status') => {
    if (sortBy !== col) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    return sortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    ) : (
      <ArrowUp className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    );
  };

  const sortedDrift = useMemo(() => {
    const rows = data?.shared_drift || [];
    if (sortBy === 'none') return rows;
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      if (sortBy === 'label') {
        return a.label.localeCompare(b.label) * dir;
      }
      const ra = DRIFT_STATUS_ORDER[a.status] ?? 2;
      const rb = DRIFT_STATUS_ORDER[b.status] ?? 2;
      if (ra !== rb) return (ra - rb) * dir;
      return a.label.localeCompare(b.label);
    });
  }, [data?.shared_drift, sortBy, sortDir]);

  const load = useCallback(async () => {
    setLoadError(null);
    if (!hasDataRef.current) setLoading(true);
    try {
      const res = await apiFetch<EditionsStatus>('/api/editions/status');
      hasDataRef.current = true;
      setData(res);
      setViewCache('editions:status', res);
    } catch (e) {
      const msg = e instanceof Error ? e.message : t('加载三仓状态失败', 'Failed to load edition sync status');
      setLoadError(msg);
      push(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [push, t]);

  useEffect(() => {
    void load();
  }, [load, refreshTick]);

  const handleRunTests = async () => {
    setTesting(true);
    setTestOut(null);
    try {
      const res = await apiFetch<{ ok: boolean; returncode: number; output: string }>('/api/editions/test', {
        method: 'POST',
      });
      setTestOut(res);
      push(
        res.ok
          ? t('三仓漂移审计与全量回归测试全部 PASS', 'Edition drift audit and regression suite passed')
          : t(`三仓巡检测试返回非零退出码 (${res.returncode})`, `Edition sync test exited with code ${res.returncode}`),
        res.ok ? 'success' : 'error'
      );
      await load();
    } catch (e) {
      push(e instanceof Error ? e.message : t('执行三仓回归测试失败', 'Failed to run edition sync tests'), 'error');
    } finally {
      setTesting(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
        <div className="grid shrink-0 grid-cols-1 gap-2.5 sm:grid-cols-2">
          {[0, 1].map((idx) => (
            <Card key={idx} className="animate-pulse px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="h-4 w-4 rounded-full bg-zinc-200 dark:bg-zinc-800" />
                  <div className="space-y-1">
                    <div className="h-3.5 w-32 rounded bg-zinc-200 dark:bg-zinc-800" />
                    <div className="h-3 w-44 rounded bg-zinc-100 dark:bg-zinc-800/70" />
                  </div>
                </div>
                <div className="h-5 w-16 rounded-md bg-zinc-200 dark:bg-zinc-800" />
              </div>
            </Card>
          ))}
        </div>
        <Card className="flex min-h-0 flex-1 flex-col overflow-hidden p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="h-4 w-52 animate-pulse rounded bg-zinc-200 dark:bg-zinc-800" />
            <div className="h-8 w-44 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800/70" />
          </div>
          <div className="space-y-2.5">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="h-8 animate-pulse rounded-lg bg-zinc-100/80 dark:bg-zinc-800/50" />
            ))}
          </div>
        </Card>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex h-full min-h-0 flex-1 items-center justify-center">
        <EmptyState
          icon={<AlertCircle className="h-4 w-4 text-rose-500" />}
          title={t('三仓巡检数据加载失败', 'Failed to load edition audit')}
          description={
            loadError ||
            t(
              '无法获取三仓 SHA256 漂移与脱敏审计结果，请检查后端服务状态。',
              'Unable to fetch SHA256 drift and sanitization audit results. Check backend service status.'
            )
          }
          action={
            <Button variant="primary" size="sm" onClick={() => void load()}>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{t('重新巡检', 'Retry Audit')}</span>
            </Button>
          }
        />
      </div>
    );
  }

  const alignedCount = (data.shared_drift || []).filter((r) => r.status === 'aligned').length;
  const totalDriftRows = (data.shared_drift || []).length;
  const proLeaks = data.leaks.pro || [];
  const commLeaks = data.leaks.community || [];
  const hasAnyLeaks = proLeaks.length > 0 || commLeaks.length > 0;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      {hasAnyLeaks && (
        <div className="grid shrink-0 grid-cols-1 gap-2.5 sm:grid-cols-2">
          {[
            { id: 'pro', label: t('商业 PRO 仓脱敏审计', 'Commercial PRO Sanitization Audit'), hits: proLeaks },
            { id: 'community', label: t('开源社区仓脱敏审计', 'Open-Source Community Sanitization Audit'), hits: commLeaks },
          ].map((g) => (
            <Card key={g.id} className="px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  {g.hits.length === 0 ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                  ) : (
                    <ShieldAlert className="h-4 w-4 shrink-0 text-rose-500" />
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold leading-tight text-zinc-950 dark:text-zinc-50">
                      {g.label}
                    </div>
                    <div className="mt-0.5 truncate text-[11.5px] leading-tight text-zinc-500 dark:text-zinc-400">
                      {g.hits.length === 0
                        ? t('零本机路径与硬编码凭据残留', 'Zero local paths or hardcoded credentials')
                        : t(`发现 ${g.hits.length} 处红线违规`, `Found ${g.hits.length} redline violations`)}
                    </div>
                  </div>
                </div>
                <Badge tone={g.hits.length === 0 ? 'emerald' : 'rose'} className="shrink-0">
                  {g.hits.length === 0 ? 'PASS (0)' : `FAIL (${g.hits.length})`}
                </Badge>
              </div>

              {g.hits.length > 0 && (
                <div className="stream-scroller mt-2 max-h-24 space-y-1 overflow-y-auto rounded-lg border border-rose-200 bg-rose-50/70 p-2 text-[11px] dark:border-rose-900/50 dark:bg-rose-950/30">
                  {g.hits.map((h, i) => (
                    <div key={`${h.file}-${i}`} className="flex items-center justify-between gap-2 font-mono">
                      <span className="truncate text-rose-800 dark:text-rose-200" title={h.file}>{h.file}</span>
                      <Badge tone="rose" className="shrink-0">{h.rule}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden p-4">
        <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <GitCompare className="h-4 w-4 text-zinc-500" />
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
              {t('三仓共享核心组件 SHA256 漂移表', 'Shared Components SHA256 Drift Matrix')}
            </h2>
            <Badge tone={alignedCount === totalDriftRows ? 'emerald' : 'amber'}>
              {t('已对齐', 'Aligned')} {alignedCount}/{totalDriftRows}
            </Badge>
            {!hasAnyLeaks && (
              <>
                <Badge tone="emerald">
                  <CheckCircle2 className="h-3 w-3" />
                  <span>{t('PRO 脱敏 PASS', 'PRO Clean PASS')}</span>
                </Badge>
                <Badge tone="emerald">
                  <CheckCircle2 className="h-3 w-3" />
                  <span>{t('社区版脱敏 PASS', 'Community Clean PASS')}</span>
                </Badge>
              </>
            )}
          </div>
          <Button variant="primary" size="sm" disabled={testing} onClick={handleRunTests}>
            <Play className="h-3.5 w-3.5" />
            <span>{testing ? t('测试运行中…', 'Running Tests...') : t('运行三仓测试', 'Run Sync Tests')}</span>
          </Button>
        </div>

        <div className="stream-scroller min-h-0 flex-1 overflow-auto">
          <table className="studio-table w-full min-w-[680px] table-fixed text-left text-xs">
            <colgroup>
              <col />
              <col className="w-[148px]" />
              <col className="w-[148px]" />
              <col className="w-[148px]" />
              <col className="w-[132px]" />
            </colgroup>
            <thead className="sticky top-0 z-10 bg-white/95 backdrop-blur dark:bg-zinc-900/95">
              <tr className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                <th className="whitespace-nowrap pl-2 pr-3 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('label')}
                    className={cn(
                      'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                      sortBy === 'label' && 'text-zinc-900 dark:text-zinc-100'
                    )}
                  >
                    <span>{t('共享能力', 'Shared Module')}</span>
                    {renderSortIcon('label')}
                  </button>
                </th>
                <th className="whitespace-nowrap px-3 font-medium">{t('母港指纹', 'Mother SHA')}</th>
                <th className="whitespace-nowrap px-3 font-medium">{t('PRO 指纹', 'PRO SHA')}</th>
                <th className="whitespace-nowrap px-3 font-medium">{t('社区版指纹', 'Community SHA')}</th>
                <th className="whitespace-nowrap pl-3 pr-2 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('status')}
                    className={cn(
                      'ml-auto inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                      sortBy === 'status' && 'text-zinc-900 dark:text-zinc-100'
                    )}
                  >
                    <span>{t('对齐状态', 'Status')}</span>
                    {renderSortIcon('status')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
              {sortedDrift.map((row) => {
                const st = resolveDriftMeta(row, isEn);
                const mSha = (row.mother.sha || '').trim();
                const pSha = (row.pro.sha || '').trim();
                const cSha = (row.community.sha || '').trim();
                const pDiff = Boolean(mSha && pSha && pSha !== mSha);
                const cDiff = Boolean(mSha && cSha && cSha !== mSha);
                return (
                  <tr key={row.label} className="hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40">
                    <td className="truncate pl-2 pr-3 font-medium text-zinc-900 dark:text-zinc-100" title={row.label}>
                      {row.label}
                    </td>
                    <td className="truncate px-3 font-mono tabular-nums text-zinc-500 dark:text-zinc-400" title={mSha}>
                      {mSha || '—'}
                    </td>
                    <td
                      className={cn(
                        'truncate px-3 font-mono tabular-nums',
                        !pSha
                          ? 'text-rose-500/80'
                          : pDiff
                            ? 'font-medium text-amber-600 dark:text-amber-400'
                            : 'text-zinc-500 dark:text-zinc-400'
                      )}
                      title={pSha}
                    >
                      {pSha || '—'}
                    </td>
                    <td
                      className={cn(
                        'truncate px-3 font-mono tabular-nums',
                        !cSha
                          ? 'text-rose-500/80'
                          : cDiff
                            ? 'font-medium text-amber-600 dark:text-amber-400'
                            : 'text-zinc-500 dark:text-zinc-400'
                      )}
                      title={cSha}
                    >
                      {cSha || '—'}
                    </td>
                    <td className="whitespace-nowrap pl-3 pr-2 text-right">
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {testOut && (
          <div className="mt-3 shrink-0 border-t border-zinc-200/80 pt-3 dark:border-zinc-800">
            <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-300">
                  <Terminal className="h-3.5 w-3.5" />
                  <span>{t('三仓巡检与 pytest 实测输出', 'Edition Audit & Pytest Output')}</span>
                </span>
                <Badge tone={testOut.ok ? 'emerald' : 'rose'}>
                  {testOut.ok ? 'EXIT 0 · ALL PASS' : `EXIT ${testOut.returncode}`}
                </Badge>
              </div>
              <div className="flex items-center gap-1.5">
                <CopyButton text={testOut.output || ''} label={t('复制', 'Copy')} />
                <button
                  type="button"
                  onClick={() => setTestOut(null)}
                  title={t('关闭测试输出', 'Close test output')}
                  className="rounded p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <pre className="stream-scroller max-h-48 overflow-auto rounded-xl border border-zinc-200 bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed text-zinc-200 dark:border-zinc-800">
              {testOut.output || t('(无输出)', '(No output)')}
            </pre>
          </div>
        )}
      </Card>
    </div>
  );
}
