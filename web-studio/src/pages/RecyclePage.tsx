import { useEffect, useState } from 'react';
import { ChevronRight, RotateCcw } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getViewCache, setViewCache } from '../lib/cache';
import { useI18n } from '../lib/i18n';
import type { FleetProject } from '../types';
import { Badge, Button, Card, Collapsible, CopyButton, EmptyState, cn, useConfirm, useToast } from '../components/UiPrimitives';

export function RecyclePage({ refreshTick }: { refreshTick: number }) {
  const { push } = useToast();
  const { t } = useI18n();
  const confirm = useConfirm();
  const cachedProjects = getViewCache<FleetProject[]>('fleet:projects');
  const [projects, setProjects] = useState<FleetProject[]>(() => cachedProjects || []);
  const [loading, setLoading] = useState<boolean>(() => !cachedProjects);
  const [busyProj, setBusyProj] = useState<string | null>(null);
  const [recyclingAll, setRecyclingAll] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const load = async () => {
    if (!projects.length) setLoading(true);
    try {
      const res = await apiFetch<{ projects: FleetProject[] }>('/api/fleet');
      const nextProjects = res.projects || [];
      setProjects(nextProjects);
      setViewCache('fleet:projects', nextProjects);
    } catch (e) {
      push(e instanceof Error ? e.message : t('加载失败分诊数据出错', 'Failed to load recycle triage data'), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [refreshTick]);

  const handleRecycle = async (project: string, includeUnknown: boolean) => {
    if (includeUnknown) {
      const ok = await confirm({
        title: t(`确认将 ${project} 的待复核记录一并回炉？`, `Also recycle needs-review records for ${project}?`),
        description: t(
          '「待复核」包含未能自动归类的失败行，回炉后将重新写回待跑队列，可能触发重复失败。',
          '"Needs Review" contains unclassified failed lines. Recycling writes them back to the queue and may repeat failures.'
        ),
        confirmText: t('确认含待复核回炉', 'Recycle with Needs-Review'),
        danger: true,
      });
      if (!ok) return;
    }
    setBusyProj(project);
    try {
      const res = await apiFetch<{ recycled_count?: number; applied?: boolean }>(
        `/api/fleet/${encodeURIComponent(project)}/recycle`,
        {
          method: 'POST',
          body: JSON.stringify({ include_unknown: includeUnknown }),
        }
      );
      push(
        t(
          `${project} 已原子回炉 ${res.recycled_count ?? 0} 条${includeUnknown ? '（含待复核）' : '软失败'}邮箱至待跑队列`,
          `Atomically recycled ${res.recycled_count ?? 0} ${includeUnknown ? '(incl. needs-review) ' : 'soft-fail '}emails for ${project} back to queue`
        ),
        'success'
      );
      await load();
    } catch (e) {
      push(e instanceof Error ? e.message : t('回炉失败', 'Recycle failed'), 'error');
    } finally {
      setBusyProj(null);
    }
  };

  const handleRecycleAll = async () => {
    const targets = projects.filter((p) => p.retriable_count > 0);
    if (!targets.length || recyclingAll) return;
    const totalCount = targets.reduce((s, p) => s + p.retriable_count, 0);
    const ok = await confirm({
      title: t(`一键全舰队回炉 ${totalCount} 条软失败邮箱？`, `Recycle ${totalCount} soft-fail emails across the fleet?`),
      description: t(
        `将批量原子回炉 ${targets.length} 个站点的可重试软失败邮箱（代理超时 / 429 / 无信）至各站待跑队列，死号继续保持隔离。`,
        `Atomically recycles retriable soft-fail emails (proxy timeout / 429 / no mail) across ${targets.length} sites back to their queues. Dead accounts stay isolated.`
      ),
      confirmText: t(`确认回炉 (${totalCount})`, `Confirm Recycle (${totalCount})`),
    });
    if (!ok) return;
    setRecyclingAll(true);
    try {
      const res = await apiFetch<{
        ok?: boolean;
        total_recycled?: number;
        recycled_total?: number;
        projects_touched?: number;
        details?: Record<string, unknown>;
      }>('/api/fleet/recycle-all', {
        method: 'POST',
        body: JSON.stringify({ include_unknown: false }),
      });
      const recycledCount = res.total_recycled ?? res.recycled_total ?? 0;
      push(
        t(
          `全舰队一键回炉完成：处理 ${res.projects_touched ?? targets.length} 个站点，共回炉 ${recycledCount} 条软失败邮箱`,
          `Fleet recycle done: ${res.projects_touched ?? targets.length} sites, ${recycledCount} soft-fail emails recycled`
        ),
        'success'
      );
      await load();
    } catch (e) {
      push(e instanceof Error ? e.message : t('批量回炉中途出错', 'Batch recycle failed'), 'error');
    } finally {
      setRecyclingAll(false);
    }
  };

  const sumRet = projects.reduce((s, p) => s + p.retriable_count, 0);
  const sumDead = projects.reduce((s, p) => s + p.dead_count, 0);
  const sumUnk = projects.reduce((s, p) => s + p.unknown_count, 0);
  const withFails = projects.filter((p) => p.failed_lines > 0);
  const isInitialLoading = loading && projects.length === 0;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      {/* 紧凑三桶汇总工具条 + 一键全舰队回炉 */}
      <Card className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="amber" className="font-mono">
            {t('可回炉软失败', 'Soft-Fail')} · {isInitialLoading ? '…' : sumRet}
          </Badge>
          <Badge tone="rose" className="font-mono">
            {t('已拦截死号', 'Dead Isolated')} · {isInitialLoading ? '…' : sumDead}
          </Badge>
          <Badge tone="neutral" className="font-mono">
            {t('待复核', 'Needs Review')} · {isInitialLoading ? '…' : sumUnk}
          </Badge>
          <span className="hidden text-[11px] text-zinc-400 xl:inline">
            {t(
              '代理超时 / 429 / 无信可安全原子回炉，死号自动隔离',
              'Proxy timeouts, 429s, and no-mail errors recycle safely; dead accounts stay isolated'
            )}
          </span>
        </div>
        {!isInitialLoading && sumRet > 0 && (
          <Button
            variant="primary"
            size="sm"
            disabled={recyclingAll || busyProj !== null}
            onClick={() => void handleRecycleAll()}
          >
            <RotateCcw className={`h-3.5 w-3.5 ${recyclingAll ? 'animate-spin' : ''}`} />
            <span>
              {recyclingAll
                ? t('批量回炉中…', 'Recycling...')
                : t(`一键全舰队回炉 (${sumRet})`, `Recycle All (${sumRet})`)}
            </span>
          </Button>
        )}
      </Card>

      <div className="stream-scroller min-h-0 flex-1 overflow-y-auto pr-1">
        {isInitialLoading ? (
          <div className="space-y-2.5">
            {Array.from({ length: 3 }).map((_, idx) => (
              <Card key={idx} className="animate-pulse p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <div className="h-4 w-36 rounded bg-zinc-200 dark:bg-zinc-800" />
                      <div className="h-4 w-16 rounded bg-zinc-100 dark:bg-zinc-800/70" />
                      <div className="h-4 w-14 rounded bg-zinc-100 dark:bg-zinc-800/70" />
                    </div>
                    <div className="flex gap-1.5">
                      <div className="h-4 w-28 rounded bg-zinc-100 dark:bg-zinc-800/60" />
                      <div className="h-4 w-24 rounded bg-zinc-100 dark:bg-zinc-800/60" />
                    </div>
                  </div>
                  <div className="h-8 w-28 rounded-lg bg-zinc-100 dark:bg-zinc-800/70" />
                </div>
              </Card>
            ))}
          </div>
        ) : withFails.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <EmptyState
              icon={<RotateCcw className="h-4 w-4" />}
              title={t('全舰队当前零失败积压', 'No failed backlog across fleet')}
              description={t(
                '所有站点工程的 results/failed.txt 均为空，无需回炉操作。',
                'All site results/failed.txt files are empty; nothing to recycle.'
              )}
            />
          </div>
        ) : (
          <div className="space-y-2.5">
            {withFails.map((p) => {
              const samples = p.retriable_samples || [];
              const isOpen = Boolean(expanded[p.project]);
              return (
                <Card key={p.project} className="p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-zinc-950 dark:text-zinc-50">{p.project}</span>
                        <Badge tone="amber">{t('软失败', 'Soft')} {p.retriable_count}</Badge>
                        <Badge tone="rose">{t('死号', 'Dead')} {p.dead_count}</Badge>
                        {p.unknown_count > 0 && <Badge tone="neutral">{t('待复核', 'Review')} {p.unknown_count}</Badge>}
                      </div>
                      {p.top_reasons.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
                          {p.top_reasons.map((r) => (
                            <span
                              key={r.reason}
                              title={r.reason}
                              className="max-w-[300px] truncate rounded bg-zinc-100 px-2 py-0.5 font-mono text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                            >
                              {r.reason} (×{r.count})
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {samples.length > 0 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setExpanded((prev) => ({ ...prev, [p.project]: !prev[p.project] }))}
                        >
                          <ChevronRight
                            className={cn('h-3.5 w-3.5 transition-transform duration-200', isOpen && 'rotate-90')}
                          />
                          <span>{t('预览样本', 'Preview')} ({samples.length})</span>
                        </Button>
                      )}
                      {p.retriable_count > 0 && (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busyProj === p.project || recyclingAll}
                          onClick={() => void handleRecycle(p.project, false)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>{t('回炉软失败', 'Recycle Soft')} ({p.retriable_count})</span>
                        </Button>
                      )}
                      {p.unknown_count > 0 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busyProj === p.project || recyclingAll}
                          onClick={() => void handleRecycle(p.project, true)}
                          className="border border-amber-500/40 bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
                        >
                          <span>{t('含待复核回炉', 'Incl. Review')}</span>
                        </Button>
                      )}
                    </div>
                  </div>

                  {samples.length > 0 && (
                    <Collapsible open={isOpen}>
                      <div className="pt-2.5">
                        <div className="rounded-lg border border-zinc-200/80 bg-zinc-50 p-2.5 font-mono text-[11px] text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
                          <div className="mb-1.5 flex items-center justify-between gap-2 font-sans">
                            <span className="text-[10px] text-zinc-400">
                              {t(`待回炉样本预览（前 ${samples.length} 条）：`, `Recyclable sample preview (first ${samples.length}):`)}
                            </span>
                            <CopyButton text={samples.join('\n')} label={t('复制样本', 'Copy Samples')} />
                          </div>
                          <div className="space-y-1">
                            {samples.map((line, i) => (
                              <div key={i} className="truncate" title={line}>
                                {line}
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </Collapsible>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
