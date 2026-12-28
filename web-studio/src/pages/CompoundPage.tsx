import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  Flame,
  Play,
  RefreshCw,
  Rocket,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getViewCache, setViewCache } from '../lib/cache';
import { useSlashFocus } from '../lib/hooks';
import { useI18n } from '../lib/i18n';
import type { CaseStudyItem, CompoundOverview, ConsoleMeta } from '../types';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import {
  Badge,
  Button,
  Card,
  Collapsible,
  CopyButton,
  Drawer,
  EmptyState,
  SearchInput,
  SelectMenu,
  cn,
  useToast,
} from '../components/UiPrimitives';

function formatCaseFieldMarkdown(raw?: string): string {
  const text = (raw || '').trim();
  if (!text) return '';
  if (text.includes('\n')) return text;

  const clauses: string[] = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '`') {
      inCode = !inCode;
      cur += ch;
      continue;
    }
    if (!inCode && (ch === '；' || (ch === ';' && (i + 1 >= text.length || /\s/.test(text[i + 1]))))) {
      const part = cur.trim().replace(/^[-*•]\s+/, '');
      if (part) clauses.push(part);
      cur = '';
      continue;
    }
    cur += ch;
  }
  const tail = cur.trim().replace(/^[-*•]\s+/, '');
  if (tail) clauses.push(tail);

  if (clauses.length > 1) {
    return clauses.map((c) => `- ${c}`).join('\n');
  }
  return text;
}

function ScoreRing({ score }: { score: number }) {
  const clamped = Math.max(0, Math.min(100, score));
  const r = 24;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - clamped / 100);
  const stroke = clamped >= 90 ? 'var(--color-emerald-500)' : clamped >= 70 ? 'var(--color-amber-500)' : 'var(--color-rose-500)';
  return (
    <div className="relative flex h-14 w-14 shrink-0 items-center justify-center">
      <svg className="h-14 w-14 -rotate-90" viewBox="0 0 60 60">
        <circle cx="30" cy="30" r={r} fill="none" stroke="currentColor" strokeWidth="5.5" className="text-zinc-100 dark:text-zinc-800" />
        <circle
          cx="30"
          cy="30"
          r={r}
          fill="none"
          stroke={stroke}
          strokeWidth="5.5"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
          className="transition-all duration-500"
        />
      </svg>
      <span className="absolute font-mono tabular-nums text-xs font-bold text-zinc-950 dark:text-zinc-50">
        {clamped}
      </span>
    </div>
  );
}

export function CompoundPage({
  meta,
  refreshTick,
  initialSearch = '',
  onConsumeInitialSearch,
  onLaunchSite,
}: {
  meta: ConsoleMeta | null;
  refreshTick: number;
  initialSearch?: string;
  onConsumeInitialSearch?: () => void;
  onLaunchSite?: (site: string) => void;
}) {
  const { push } = useToast();
  const { t, isEn } = useI18n();
  const searchInputRef = useRef<HTMLInputElement>(null);
  useSlashFocus(searchInputRef);
  const cachedComp = getViewCache<CompoundOverview>('compound:overview');
  const [data, setData] = useState<CompoundOverview | null>(() => cachedComp);
  const hasDataRef = useRef<boolean>(Boolean(cachedComp));
  const [loading, setLoading] = useState<boolean>(() => !cachedComp);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState(initialSearch);
  const [activeTag, setActiveTag] = useState<string>('ALL');
  const [selectedSite, setSelectedSite] = useState(() => cachedComp?.sites?.[0] || '');
  const [running, setRunning] = useState(false);
  const [runLog, setRunLog] = useState('');
  const [skillsOpen, setSkillsOpen] = useState<boolean | null>(null);
  const [activeCase, setActiveCase] = useState<CaseStudyItem | null>(null);

  useEffect(() => {
    if (initialSearch) {
      setSearch(initialSearch);
      onConsumeInitialSearch?.();
    }
  }, [initialSearch, onConsumeInitialSearch]);

  const load = useCallback(async () => {
    setLoadError(null);
    if (!hasDataRef.current) setLoading(true);
    try {
      const res = await apiFetch<CompoundOverview>('/api/compound/overview');
      hasDataRef.current = true;
      setData(res);
      setViewCache('compound:overview', res);
      if (res.sites?.length) {
        setSelectedSite((prev) => prev || res.sites![0]);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : t('加载复利数据失败', 'Failed to load compound data');
      setLoadError(msg);
      push(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [push, t]);

  useEffect(() => {
    void load();
  }, [load, refreshTick]);

  const allTags = useMemo(() => {
    const s = new Set<string>();
    for (const c of data?.cases || []) {
      for (const tag of c.tags || []) s.add(tag);
    }
    return ['ALL', ...Array.from(s)];
  }, [data]);

  const filteredCases = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.cases || []).filter((c) => {
      if (activeTag !== 'ALL' && !c.tags.includes(activeTag)) return false;
      if (q && !`${c.name} ${c.arch} ${c.challenge} ${c.solution} ${c.artifact} ${c.summary}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data, search, activeTag]);

  const handleRunCompound = async () => {
    if (!selectedSite.trim()) return;
    setRunning(true);
    setRunLog('');
    try {
      const res = await apiFetch<{ ok: boolean; site: string; output?: string }>('/api/compound/run', {
        method: 'POST',
        body: JSON.stringify({ site: selectedSite.trim() }),
      });
      if (res.output) setRunLog(res.output);
      push(
        res.ok
          ? t(`已完成 ${res.site} 真复利四部曲闭环检查`, `Completed compound 4-step audit for ${res.site}`)
          : t(`${res.site} 复利检查提示待处理项`, `Compound check reported pending items for ${res.site}`),
        res.ok ? 'success' : 'info'
      );
      await load();
    } catch (e) {
      push(e instanceof Error ? e.message : t('执行复利失败', 'Compound run failed'), 'error');
    } finally {
      setRunning(false);
    }
  };

  const agentsPct = Math.min(100, Math.round(((data?.agents_kb || 0) / (data?.agents_limit_kb || 15)) * 100));
  const siteOptions = (data?.sites || []).map((s) => ({ value: s, label: s }));
  const orphanCats = Object.entries(data?.orphan_stats?.by_category || {});

  const resolveProjectKey = (caseId: string): string => {
    const clean = caseId.trim().toLowerCase();
    if (meta?.edition === 'pro') return clean.replace(/-register$/, '');
    return clean.endsWith('-register') ? clean : `${clean}-register`;
  };

  if (loading && !data) {
    return (
      <div className="grid h-full min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden lg:grid-cols-12">
        <div className="flex min-h-0 flex-col gap-2.5 overflow-hidden lg:col-span-5">
          <Card className="animate-pulse p-4">
            <div className="flex items-center gap-3.5">
              <div className="h-16 w-16 shrink-0 rounded-full bg-zinc-200 dark:bg-zinc-800" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-24 rounded bg-zinc-200 dark:bg-zinc-800" />
                <div className="h-4 w-36 rounded bg-zinc-200 dark:bg-zinc-800" />
                <div className="h-3 w-28 rounded bg-zinc-100 dark:bg-zinc-800/70" />
              </div>
            </div>
            <div className="mt-4 h-2 w-full rounded-full bg-zinc-100 dark:bg-zinc-800" />
          </Card>
          <Card className="h-36 animate-pulse p-4">
            <div className="h-4 w-32 rounded bg-zinc-200 dark:bg-zinc-800" />
            <div className="mt-3 h-8 w-full rounded-lg bg-zinc-100 dark:bg-zinc-800/70" />
          </Card>
          <Card className="min-h-0 flex-1 animate-pulse p-4">
            <div className="h-4 w-40 rounded bg-zinc-200 dark:bg-zinc-800" />
            <div className="mt-3 space-y-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-5 rounded bg-zinc-100 dark:bg-zinc-800/60" />
              ))}
            </div>
          </Card>
        </div>
        <Card className="flex min-h-0 flex-col overflow-hidden p-4 lg:col-span-7">
          <div className="flex items-center justify-between">
            <div className="h-4 w-36 animate-pulse rounded bg-zinc-200 dark:bg-zinc-800" />
            <div className="h-8 w-48 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800/70" />
          </div>
          <div className="mt-4 grid grid-cols-1 gap-2.5 xl:grid-cols-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-32 animate-pulse rounded-xl bg-zinc-100/80 dark:bg-zinc-800/40" />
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
          title={t('复利全景数据加载失败', 'Failed to load compound overview')}
          description={
            loadError ||
            t(
              '无法读取体系健康分、文档体积红线与破局战例台账。',
              'Unable to read system health score, doc size limits, and case studies.'
            )
          }
          action={
            <Button variant="primary" size="sm" onClick={() => void load()}>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{t('重新加载', 'Reload')}</span>
            </Button>
          }
        />
      </div>
    );
  }

  const formatLadderLabel = (ladder: string) => {
    if (!isEn) return ladder;
    return ladder
      .replace(/3锁/g, 'L3 Lock')
      .replace(/2抽/g, 'L2 Extract')
      .replace(/1记/g, 'L1 Note');
  };

  return (
    <div className="grid h-full min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden lg:grid-cols-12">
      {/* 左侧 5 列：健康分 / 复利执行台 / Skills 瘦身红线 / 1记->2抽->3锁 雷达（独立平滑滚动 + 紧凑排布防裁剪） */}
      <div className="stream-scroller flex h-full min-h-0 flex-col gap-2.5 overflow-y-auto pb-1 pr-1 lg:col-span-5">
        {/* 卡 1：环形健康分 + AGENTS.md 水位 */}
        <Card className="shrink-0 p-3">
          <div className="flex items-center gap-3">
            <ScoreRing score={data.health_score} />
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-medium text-zinc-500">
                {t('体系复利健康分', 'Compound Health Score')}
              </div>
              <div className="mt-0.5 text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                {data.health_score >= 95
                  ? t('架构红线全绿', 'All Architecture Guardrails Green')
                  : t('存在文档或 Skill 超限', 'Doc or Skill Size Limit Exceeded')}
              </div>
              <div className="mt-0.5 text-[11px] text-zinc-500">
                {t('已沉淀', 'Recorded')}{' '}
                <span className="font-mono font-semibold text-zinc-800 dark:text-zinc-200">{data.cases_count}</span>{' '}
                {t('条战例', 'cases')}
                {data.orphan_stats?.total
                  ? t(` · 孤儿纳管 ${data.orphan_stats.total}`, ` · ${data.orphan_stats.total} orphans`)
                  : ''}
              </div>
            </div>
          </div>

          <div className="mt-2.5 space-y-1 border-t border-zinc-100 pt-2 dark:border-zinc-800/80">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-zinc-500">{t('AGENTS.md 体积红线', 'AGENTS.md Size Limit')}</span>
              <span className="font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                {data.agents_kb} / {data.agents_limit_kb} KB
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
              <div
                className={cn('h-full rounded-full transition-all', agentsPct > 90 ? 'bg-rose-500' : 'bg-emerald-500')}
                style={{ width: `${agentsPct}%` }}
              />
            </div>
          </div>
        </Card>

        {/* 卡 2：一键真复利四部曲执行台 */}
        <Card className="shrink-0 p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
              {t('真复利四部曲执行台', 'Compound 4-Step Runner')}
            </span>
            <Sparkles className="h-3.5 w-3.5 text-blue-500" />
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
            {t('一键触发 ', 'Trigger ')}
            <span className="font-mono">--compound</span>
            {t(
              '：现场清理 → 战例沉淀 → 痛点反哺 → Git 打标。',
              ': cleanup -> case study -> core extraction -> Git tag.'
            )}
          </p>
          {orphanCats.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {orphanCats.map(([cat, n]) => (
                <Badge key={cat} tone="neutral">{cat}: {n}</Badge>
              ))}
            </div>
          )}
          <div className="mt-2 flex items-center gap-2">
            {siteOptions.length > 0 ? (
              <SelectMenu
                size="sm"
                value={selectedSite}
                onChange={(nextSite) => {
                  setSelectedSite(nextSite);
                  setRunLog('');
                }}
                options={siteOptions}
                placeholder={t('选择站点', 'Select site')}
                className="min-w-0 flex-1"
              />
            ) : (
              <input
                value={selectedSite}
                onChange={(e) => {
                  setSelectedSite(e.target.value);
                  setRunLog('');
                }}
                placeholder={t('输入站名，如 zro', 'Enter site name, e.g. zro')}
                className="h-8 min-w-0 flex-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs dark:border-zinc-700 dark:bg-zinc-950"
              />
            )}
            <Button variant="primary" size="sm" disabled={running || !selectedSite.trim()} onClick={handleRunCompound}>
              <Play className="h-3 w-3" />
              <span>{running ? t('执行中…', 'Running...') : t('执行复利', 'Run Compound')}</span>
            </Button>
          </div>

          {runLog && (
            <div className="mt-2.5 border-t border-zinc-100 pt-2.5 dark:border-zinc-800">
              <div className="mb-1 flex items-center justify-between gap-2 text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
                <span className="flex items-center gap-1">
                  <Terminal className="h-3 w-3" />
                  <span>{t('执行输出', 'Output')} ({selectedSite})</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <CopyButton text={runLog} label={t('复制', 'Copy')} />
                  <button
                    type="button"
                    onClick={() => setRunLog('')}
                    className="rounded px-1.5 py-0.5 text-[10.5px] text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                  >
                    {t('收起', 'Hide')}
                  </button>
                </div>
              </div>
              <pre className="stream-scroller max-h-56 overflow-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5 font-mono text-[10.5px] leading-relaxed text-[var(--text-primary)]">{runLog}</pre>
            </div>
          )}
        </Card>

        {/* 卡 3：Skills 逐条红线进度条（全部达标默认折叠，超标自动展开） */}
        <Card className="shrink-0 p-3">
          {(() => {
            const skills = data?.skills || [];
            const overCount = skills.filter((sk) => !sk.ok).length;
            const expanded = skillsOpen ?? overCount > 0;
            return (
              <>
                <button
                  type="button"
                  onClick={() => setSkillsOpen(!expanded)}
                  aria-expanded={expanded}
                  className="flex w-full items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    {t('Skills 瘦身红线 (≤ 8 KB)', 'Skills Size Guardrail (<= 8 KB)')}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Badge tone={overCount > 0 ? 'rose' : 'emerald'}>
                      {overCount > 0
                        ? t(`${overCount} 个超标`, `${overCount} over limit`)
                        : t(`${skills.length} 个全部达标`, `${skills.length} all pass`)}
                    </Badge>
                    <ChevronDown
                      className={cn(
                        'h-3.5 w-3.5 text-zinc-400 transition-transform duration-200',
                        expanded && 'rotate-180'
                      )}
                    />
                  </span>
                </button>
                <Collapsible open={expanded}>
                  <div className="mt-2.5 grid grid-cols-1 gap-x-3 gap-y-1.5 border-t border-zinc-100 pt-2.5 2xl:grid-cols-2 dark:border-zinc-800/80">
                    {skills.map((sk) => {
                      const pct = Math.min(100, Math.round((sk.size_kb / (sk.limit_kb || 8)) * 100));
                      return (
                        <div key={sk.name} className="min-w-0 space-y-0.5">
                          <div className="flex items-center justify-between gap-1.5 text-[11px]">
                            <span className="truncate font-mono text-zinc-700 dark:text-zinc-300" title={sk.name}>
                              {sk.name}
                            </span>
                            <span className={cn('shrink-0 font-mono text-[10.5px] tabular-nums', sk.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500')}>
                              {sk.size_kb} KB
                            </span>
                          </div>
                          <div className="h-1 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                            <div
                              className={cn('h-full rounded-full', sk.ok ? 'bg-emerald-500/80' : 'bg-rose-500')}
                              style={{ width: `${Math.max(4, pct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Collapsible>
              </>
            );
          })()}
        </Card>

        {/* 卡 4：跨站高频重复痛点 1记->2抽->3锁 升级雷达 */}
        <Card className="shrink-0 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-950 dark:text-zinc-50">
              <Flame className="h-3.5 w-3.5 text-amber-500" />
              <span>{t('痛点「1记 → 2抽 → 3锁」升级雷达', 'Pain-Point Escalation Radar (1-2-3)')}</span>
            </h2>
            <Badge tone="neutral">
              {t(`${data?.escalation_candidates.length || 0} 条模式`, `${data?.escalation_candidates.length || 0} patterns`)}
            </Badge>
          </div>

          {!data?.escalation_candidates.length ? (
            <div className="rounded-lg border border-dashed border-zinc-200 py-3 text-center text-xs text-zinc-400 dark:border-zinc-800">
              {t('暂未检测到重复失败模式，当前运行健康。', 'No recurring failure patterns detected.')}
            </div>
          ) : (
            <div className="space-y-1.5">
              {data.escalation_candidates.map((c) => (
                <div
                  key={c.reason}
                  className="rounded-lg border border-zinc-200/80 bg-zinc-50/50 p-2 dark:border-zinc-800/80 dark:bg-zinc-900/40"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] font-mono text-[11px] text-zinc-800 dark:text-zinc-200" title={c.reason}>
                      {c.reason}
                    </div>
                    <Badge
                      tone={c.ladder.includes('3锁') ? 'rose' : c.ladder.includes('2抽') ? 'amber' : 'neutral'}
                      className="shrink-0"
                    >
                      {formatLadderLabel(c.ladder)}
                    </Badge>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1">
                    {c.projects.map((p) => (
                      <Badge key={p} tone="neutral">{p}</Badge>
                    ))}
                    <span className="font-mono text-[10.5px] text-zinc-400">
                      {t(`累计 ×${c.count}`, `Total x${c.count}`)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* 右侧 7 列：CASE_STUDIES 破局战例检索墙（独立内部滚动 + 抽屉详情） */}
      <Card className="flex min-h-0 flex-col overflow-hidden p-3.5 lg:col-span-7">
        <div className="shrink-0 space-y-2 border-b border-zinc-200/80 pb-2.5 dark:border-zinc-800/80">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-950 dark:text-zinc-50">
              <BookOpen className="h-3.5 w-3.5 text-zinc-500" />
              <span>{t('破局战例检索墙', 'Case Studies Archive')} ({filteredCases.length})</span>
            </div>
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder={t('按认证架构 / 难点 / 方案检索…', 'Search auth arch, challenge, solution...')}
              inputRef={searchInputRef}
              size="sm"
              className="w-56"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {allTags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setActiveTag(tag)}
                className={cn(
                  'rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
                  activeTag === tag
                    ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-500 dark:bg-zinc-800 dark:text-zinc-50'
                    : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800'
                )}
              >
                {tag === 'ALL' ? `${t('全部', 'All')} (${data.cases_count})` : tag}
              </button>
            ))}
          </div>
        </div>

        <div className="stream-scroller mt-2.5 min-h-0 flex-1 overflow-y-auto pr-1">
          {filteredCases.length === 0 ? (
            <div className="flex h-full items-center justify-center">
              <EmptyState
                icon={<BookOpen className="h-4 w-4" />}
                title={t('未匹配到战例', 'No matching case studies')}
                description={t(
                  '尝试清空搜索关键词或切换技术栈标签查看完整 docs/CASE_STUDIES.md 战例沉淀。',
                  'Clear search terms or switch tags to view all docs/CASE_STUDIES.md records.'
                )}
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 2xl:grid-cols-2">
              {filteredCases.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setActiveCase(c)}
                  className="group flex flex-col justify-between rounded-xl border border-zinc-200/90 bg-zinc-50/40 p-3.5 text-left transition-all hover:border-zinc-400 hover:bg-white hover:shadow-xs dark:border-zinc-800/90 dark:bg-zinc-900/50 dark:hover:border-zinc-600 cursor-pointer"
                >
                  <div className="w-full">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="min-w-0 flex-1 truncate font-mono text-[12.5px] font-semibold text-zinc-950 dark:text-zinc-50" title={c.name}>
                        {c.name}
                      </h3>
                      {c.artifact && (
                        <Badge tone="emerald" className="max-w-[46%] shrink-0 overflow-hidden">
                          <span className="truncate" title={c.artifact}>{c.artifact}</span>
                        </Badge>
                      )}
                    </div>
                    {c.arch && (
                      <div className="mt-1 truncate text-[11px] font-medium text-blue-600/90 dark:text-blue-400/90" title={c.arch}>
                        {c.arch}
                      </div>
                    )}
                    {c.challenge && (
                      <p className="mt-1 line-clamp-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                        {t('难点：', 'Challenge: ')}{c.challenge}
                      </p>
                    )}
                    <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-zinc-700 dark:text-zinc-300">
                      {c.solution || c.summary}
                    </p>
                  </div>

                  <div className="mt-2.5 flex w-full items-center justify-between gap-2 border-t border-zinc-200/60 pt-2 dark:border-zinc-800/80">
                    <div className="flex flex-wrap gap-1">
                      {c.tags.length > 0 ? (
                        c.tags.slice(0, 3).map((tag) => <Badge key={tag} tone="neutral">{tag}</Badge>)
                      ) : (
                        <span className="text-[10px] text-zinc-400">{t('实战台账', 'Field Case')}</span>
                      )}
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-medium text-zinc-400 transition-colors group-hover:text-zinc-900 dark:group-hover:text-zinc-100">
                      <span>{t('详情', 'Details')}</span>
                      <ArrowUpRight className="h-3 w-3" />
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </Card>

      {/* 战例完整详情抽屉 */}
      <Drawer
        open={Boolean(activeCase)}
        onClose={() => setActiveCase(null)}
        title={activeCase?.name || ''}
        subtitle={activeCase?.arch || t('破局战例完整归档', 'Full Case Study Record')}
        footer={
          activeCase && (
            <>
              <CopyButton
                text={t(
                  `站点: ${activeCase.name}\n架构: ${activeCase.arch}\n难点: ${activeCase.challenge}\n方案: ${activeCase.solution}\n产物: ${activeCase.artifact}`,
                  `Site: ${activeCase.name}\nArch: ${activeCase.arch}\nChallenge: ${activeCase.challenge}\nSolution: ${activeCase.solution}\nArtifact: ${activeCase.artifact}`
                )}
                label={t('复制战例摘要', 'Copy Summary')}
              />
              {onLaunchSite && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    const target = resolveProjectKey(activeCase.id);
                    setActiveCase(null);
                    onLaunchSite(target);
                  }}
                >
                  <Rocket className="h-3.5 w-3.5" />
                  <span>{t('去站点任务启动该站', 'Open in Site Tasks')}</span>
                </Button>
              )}
            </>
          )
        }
      >
        {activeCase && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap gap-1.5">
              {activeCase.artifact && (
                <Badge tone="emerald" className="max-w-full whitespace-normal! break-words">
                  {t('产物：', 'Artifact: ')}{activeCase.artifact}
                </Badge>
              )}
              {activeCase.tags.map((tag) => (
                <Badge key={tag} tone="blue">{tag}</Badge>
              ))}
            </div>

            {activeCase.arch && (
              <div className="space-y-1">
                <div className="text-[11px] font-semibold text-zinc-500">
                  {t('技术架构与基类', 'Architecture & Base Class')}
                </div>
                <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 font-mono text-zinc-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200">
                  {activeCase.arch}
                </div>
              </div>
            )}

            {activeCase.challenge && (
              <div className="space-y-1">
                <div className="text-[11px] font-semibold text-zinc-500">
                  {t('核心防护特征与踩坑难点', 'Protections & Pitfalls')}
                </div>
                <div className="rounded-lg border border-amber-200/70 bg-amber-50/50 p-3 dark:border-amber-900/40 dark:bg-amber-950/20">
                  <MarkdownRenderer
                    text={formatCaseFieldMarkdown(activeCase.challenge)}
                    className="text-xs leading-relaxed text-zinc-800 dark:text-zinc-200"
                  />
                </div>
              </div>
            )}

            <div className="space-y-1">
              <div className="text-[11px] font-semibold text-zinc-500">
                {t('核心破局招数 / 关键端点', 'Key Solution & Endpoints')}
              </div>
              <div className="rounded-lg border border-emerald-200/70 bg-emerald-50/40 p-3 dark:border-emerald-900/40 dark:bg-emerald-950/20">
                <MarkdownRenderer
                  text={formatCaseFieldMarkdown(activeCase.solution || activeCase.summary)}
                  className="text-xs leading-relaxed text-zinc-900 dark:text-zinc-100"
                />
              </div>
            </div>

            <div className="space-y-1.5 border-t border-zinc-200 pt-3 dark:border-zinc-800">
              <div className="text-[11px] font-semibold text-zinc-500">
                {t('CLI 快捷复利 / 排查命令', 'CLI Compound Command')}
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg bg-zinc-950 px-3 py-2 font-mono text-[11px] text-zinc-200">
                <span className="truncate">
                  python main.py --compound {activeCase.id.replace(/-register$/, '')}
                </span>
                <CopyButton variant="dark" text={`python main.py --compound ${activeCase.id.replace(/-register$/, '')}`} />
              </div>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
