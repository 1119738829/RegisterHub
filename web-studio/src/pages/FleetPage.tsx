import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpDown,
  Bot,
  Camera,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileJson,
  FileText,
  FileUp,
  FolderOpen,
  GripVertical,
  KeyRound,
  LayoutGrid,
  List,
  ListChecks,
  Monitor,
  MoreHorizontal,
  Pause,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  Save,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Square,
  StickyNote,
  Tag,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch, getAuthToken, issueStreamTicket, openAuthedEventSource } from '../lib/api';
import { getViewCache, setViewCache } from '../lib/cache';
import { copyText } from '../lib/clipboard';
import { useSaveShortcut, useSlashFocus } from '../lib/hooks';
import { useI18n } from '../lib/i18n';
import {
  loadFleetWorkspace,
  localizeSiteTag,
  PRESET_SITE_TAGS,
  reorderIds,
  saveFleetWorkspace,
  tagTone,
  type FleetWorkspaceState,
} from '../lib/workspacePrefs';
import type {
  AgentAutofixPayload,
  ConsoleMeta,
  FleetProject,
  ManagedJobInfo,
  ProScheduleTask,
  SubprojectActivity,
} from '../types';
import { RecyclePage } from './RecyclePage';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { TextFilePreviewModal, type TextFilePreviewPayload } from '../components/TextFilePreviewModal';
import { useQViewAvailable } from '../lib/qview';
import {
  ActionMenu,
  Badge,
  Button,
  Card,
  Checkbox,
  Collapsible,
  CopyButton,
  Drawer,
  EmptyState,
  HubTabBar,
  Modal,
  SearchInput,
  SelectMenu,
  StatusDot,
  ToggleSwitch,
  cn,
  useConfirm,
  useOverlayEscape,
  useToast,
} from '../components/UiPrimitives';

function clampInt(raw: string, min: number, max: number, fallback: number): number {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function toFencedMarkdown(lang: string, content: string): string {
  const matches = content.match(/`{3,}/g);
  const maxRun = matches ? Math.max(...matches.map((m) => m.length)) : 0;
  const fence = '`'.repeat(Math.max(3, maxRun + 1));
  return `${fence}${lang}\n${content}\n${fence}`;
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type SiteSortKey = 'custom' | 'name' | 'ok' | 'keys' | 'queue' | 'retriable' | 'rate';

export type FleetTab = 'projects' | 'logs' | 'recycle' | 'blackbox' | 'scheduler';

interface LogEntry {
  ts: string;
  level: string;
  text: string;
}

interface ExternalProc {
  pid: number;
  project: string;
  cmdline: string;
}

interface BlackboxDetail {
  dir: string;
  detail: Record<string, unknown>;
  html_excerpt: string;
}

function AuthedImage({
  src,
  alt,
  className,
  loading,
}: {
  src: string;
  alt: string;
  className?: string;
  loading?: 'lazy' | 'eager';
}) {
  const hasToken = Boolean(getAuthToken());
  const [resolvedSrc, setResolvedSrc] = useState<string>(() => (hasToken ? '' : src));

  useEffect(() => {
    if (!src) {
      setResolvedSrc('');
      return;
    }
    if (!getAuthToken()) {
      setResolvedSrc(src);
      return;
    }
    let cancelled = false;
    setResolvedSrc('');
    void issueStreamTicket().then((ticket) => {
      if (cancelled) return;
      if (ticket) {
        const sep = src.includes('?') ? '&' : '?';
        setResolvedSrc(`${src}${sep}ticket=${encodeURIComponent(ticket)}`);
      } else {
        setResolvedSrc(src);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [src]);

  if (!resolvedSrc) {
    return <div aria-label={alt} className={cn('animate-pulse bg-zinc-200/60 dark:bg-zinc-800/60', className)} />;
  }
  return <img src={resolvedSrc} alt={alt} loading={loading} className={className} />;
}

export function FleetPage({
  meta,
  refreshTick,
  activeTab,
  onTabChange,
  initialLaunchSite,
  onConsumeLaunchSite,
  initialJobId,
  onConsumeJobId,
  onOpenKeysForProject,
  onSendToAgentAutofix,
}: {
  meta: ConsoleMeta | null;
  refreshTick: number;
  activeTab?: FleetTab;
  onTabChange?: (t: FleetTab) => void;
  initialLaunchSite?: string;
  onConsumeLaunchSite?: () => void;
  initialJobId?: string;
  onConsumeJobId?: () => void;
  onOpenKeysForProject?: (project: string) => void;
  onSendToAgentAutofix?: (payload: AgentAutofixPayload) => void;
}) {
  const { push } = useToast();
  const confirm = useConfirm();
  const { t, isEn } = useI18n();
  const siteSearchRef = useRef<HTMLInputElement>(null);
  const isPro = meta?.edition === 'pro' || meta?.edition === 'community';
  const isMother = meta?.edition === 'mother';
  const singleThreadOnly = Boolean(meta?.features.single_thread_only);
  const cachedProjects = getViewCache<FleetProject[]>('fleet:projects');
  const cachedJobs = getViewCache<ManagedJobInfo[]>('fleet:jobs');
  const cachedExt = getViewCache<ExternalProc[]>('fleet:ext');
  const [projects, setProjects] = useState<FleetProject[]>(() => cachedProjects || []);
  const [jobs, setJobs] = useState<ManagedJobInfo[]>(() => cachedJobs || []);
  const [externalProcs, setExternalProcs] = useState<ExternalProc[]>(() => cachedExt || []);
  const [fleetLoading, setFleetLoading] = useState<boolean>(() => !cachedProjects);
  const [internalTab, setInternalTab] = useState<FleetTab>(activeTab || 'projects');
  const tab: FleetTab = activeTab ?? internalTab;
  const setTab = (next: FleetTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };
  useSlashFocus(siteSearchRef, tab === 'projects');

  const [siteQuery, setSiteQuery] = useState('');
  const [siteFilter, setSiteFilter] = useState<string>('all');
  const [siteSort, setSiteSort] = useState<SiteSortKey>('custom');
  const [siteSortDir, setSiteSortDir] = useState<'asc' | 'desc'>('desc');
  const [bbProjectFilter, setBbProjectFilter] = useState('all');
  const [bbCleaning, setBbCleaning] = useState(false);

  // 桌面级工作台状态：置顶 / 拖拽顺序 / 归档折叠 / 标签备注 / 网格或紧凑列表
  const [ws, setWs] = useState<FleetWorkspaceState>(() => loadFleetWorkspace());
  const [draggingSite, setDraggingSite] = useState<string | null>(null);
  const [dragOverSite, setDragOverSite] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; project: FleetProject } | null>(null);
  const [filePopover, setFilePopover] = useState<{
    left: number;
    top: number;
    bottom?: number;
    openUp: boolean;
    project: FleetProject;
  } | null>(null);
  const qviewAvailable = useQViewAvailable(isMother);
  const [textPreview, setTextPreview] = useState<{ project: string; relPath: string; title: string } | null>(null);
  const [metaEditProject, setMetaEditProject] = useState<string | null>(null);
  const [metaTagDraft, setMetaTagDraft] = useState('');
  const [metaNoteDraft, setMetaNoteDraft] = useState('');

  const updateWs = (updater: (prev: FleetWorkspaceState) => FleetWorkspaceState) => {
    setWs((prev) => {
      const next = updater(prev);
      saveFleetWorkspace(next);
      return next;
    });
  };

  useOverlayEscape(Boolean(ctxMenu), () => setCtxMenu(null));
  useOverlayEscape(Boolean(filePopover), () => setFilePopover(null));

  useEffect(() => {
    if (!ctxMenu) return;
    const openedAt = Date.now();
    const close = () => setCtxMenu(null);
    const onScroll = () => {
      if (Date.now() - openedAt < 150) return;
      setCtxMenu(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [ctxMenu]);

  useEffect(() => {
    if (!filePopover) return;
    const openedAt = Date.now();
    const close = () => setFilePopover(null);
    const onScroll = (ev: Event) => {
      if (Date.now() - openedAt < 150) return;
      const target = ev.target as HTMLElement | null;
      if (target && typeof target.closest === 'function' && target.closest('[data-file-popover]')) {
        return;
      }
      setFilePopover(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [filePopover]);

  const openFilePopover = (e: React.MouseEvent<HTMLElement>, project: FleetProject) => {
    e.stopPropagation();
    setCtxMenu(null);
    if (filePopover?.project.project === project.project) {
      setFilePopover(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const popW = 376;
    const estH = Math.min(350, 128 + Math.max(1, project.output_files?.length || 0) * 46);
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - popW - 12));
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const openUp = spaceBelow < estH && rect.top > estH;
    setFilePopover({
      left,
      top: Math.min(window.innerHeight - 12, rect.bottom + 6),
      bottom: openUp ? Math.max(12, window.innerHeight - rect.top + 6) : undefined,
      openUp,
      project,
    });
  };

  const handleOpenProjectPath = async (
    projectName: string,
    relPath: string,
      mode: 'reveal' | 'open' | 'qview' = 'reveal',
    displayName?: string
  ) => {
    try {
      const res = await apiFetch<{ ok: boolean; path: string; rel_path: string; is_dir: boolean }>(
        `/api/fleet/${encodeURIComponent(projectName)}/open-path`,
        {
          method: 'POST',
          body: JSON.stringify({ rel_path: relPath, mode }),
        }
      );
      const label = displayName || res.rel_path || projectName;
      push(
          mode === 'qview'
            ? t(`已在 QView 预览 ${label}`, `Previewing ${label} in QView`)
            : mode === 'open' && !res.is_dir
              ? t(`已打开 ${label}`, `Opened ${label}`)
              : t(`已在资源管理器定位 ${label}`, `Revealed ${label} in Explorer`),
        'success'
      );
    } catch (e) {
      push(e instanceof Error ? e.message : t('打开本机文件失败', 'Failed to open local file'), 'error');
    }
  };

  const loadFleetTextPreview = useCallback(async (): Promise<TextFilePreviewPayload> => {
    if (!textPreview) return { text: '' };
    return apiFetch<TextFilePreviewPayload>(
      `/api/fleet/${encodeURIComponent(textPreview.project)}/file-preview?rel_path=${encodeURIComponent(textPreview.relPath)}`
    );
  }, [textPreview]);

  const handleCopyLocalPath = async (fullPath: string, label?: string) => {
    const ok = await copyText(fullPath);
    if (ok) {
      push(
        t(
          `已复制文件地址${label ? ` (${label})` : ''}`,
          `Copied file path${label ? ` (${label})` : ''}`
        ),
        'success'
      );
    } else {
      push(t('剪贴板写入失败', 'Clipboard write failed'), 'error');
    }
  };

  // PRO 定时与水位补货调度器（字符串受控输入防退格回弹）
  const [schedules, setSchedules] = useState<ProScheduleTask[]>([]);
  const [schOpen, setSchOpen] = useState(false);
  const [schSite, setSchSite] = useState('');
  const [schMode, setSchMode] = useState<'interval' | 'watermark'>('watermark');
  const [schIntervalInput, setSchIntervalInput] = useState('60');
  const [schTargetKeysInput, setSchTargetKeysInput] = useState('20');
  const [schCountInput, setSchCountInput] = useState('3');
  const [schConcInput, setSchConcInput] = useState('1');
  const [schBusy, setSchBusy] = useState(false);
  const [schBusyId, setSchBusyId] = useState<string | null>(null);

  // 启动任务弹窗
  const [startTarget, setStartTarget] = useState<string | null>(null);
  const [runCountInput, setRunCountInput] = useState('1');
  const [runConcurrencyInput, setRunConcurrencyInput] = useState('1');
  const [allowMulti, setAllowMulti] = useState(false);
  const [runDry, setRunDry] = useState(false);
  const [runSemiAuto, setRunSemiAuto] = useState(false);
  const [runProxyMode, setRunProxyMode] = useState('');
  const [runHeadfulMode, setRunHeadfulMode] = useState<'auto' | 'true' | 'false'>('auto');
  const [launchMode, setLaunchMode] = useState<'managed' | 'desktop'>(() => {
    try {
      return localStorage.getItem('ar_studio_launch_mode_v1') === 'desktop' ? 'desktop' : 'managed';
    } catch {
      return 'managed';
    }
  });
  const [starting, setStarting] = useState(false);

  // 母港守护补货弹窗 (--daemon)
  const [daemonOpen, setDaemonOpen] = useState(false);
  const [daemonSite, setDaemonSite] = useState('');
  const [daemonTargetKeysInput, setDaemonTargetKeysInput] = useState('20');
  const [daemonIntervalInput, setDaemonIntervalInput] = useState('300');
  const [daemonBusy, setDaemonBusy] = useState(false);

  // 子工程 / 站点深挖抽屉（成号动态 / 失败日志 / 母港队列与配置）
  const [cfgProject, setCfgProject] = useState<string | null>(null);
  const [cfgTab, setCfgTab] = useState<'accounts' | 'failures' | 'queue' | 'config'>('accounts');
  const [cfgActivity, setCfgActivity] = useState<SubprojectActivity | null>(null);
  const [cfgText, setCfgText] = useState('');
  const [initialCfgText, setInitialCfgText] = useState('');
  const [queueText, setQueueText] = useState('');
  const [initialQueueText, setInitialQueueText] = useState('');
  const [queueTruncated, setQueueTruncated] = useState(false);
  const [queueTotalCount, setQueueTotalCount] = useState(0);
  const [queueFullLoading, setQueueFullLoading] = useState(false);
  const [queueDedup, setQueueDedup] = useState(true);
  const [queueDragOver, setQueueDragOver] = useState(false);
  const [cfgLoading, setCfgLoading] = useState(false);
  const [cfgSaving, setCfgSaving] = useState(false);
  const [drawerTesting, setDrawerTesting] = useState(false);
  const queueFileInputRef = useRef<HTMLInputElement>(null);

  const isQueueDirty = !isPro && queueText !== initialQueueText;
  const isCfgDirty = !isPro && cfgText !== initialCfgText;
  const isDrawerDirty = isQueueDirty || isCfgDirty;

  const cfgJsonError = useMemo(() => {
    if (isPro || !cfgProject || cfgLoading || !cfgText.trim()) return '';
    try {
      JSON.parse(cfgText);
      return '';
    } catch (e) {
      return e instanceof Error ? e.message : t('JSON 语法格式错误', 'Invalid JSON syntax');
    }
  }, [isPro, cfgProject, cfgLoading, cfgText, t]);

  // PRO 共享待跑队列弹窗
  const [proQueueOpen, setProQueueOpen] = useState(false);
  const [proQueueText, setProQueueText] = useState('');
  const [proQueueDedup, setProQueueDedup] = useState(true);
  const [proQueueBusy, setProQueueBusy] = useState(false);

  // SSE 实时日志与历史日志回放
  const [activeJobId, setActiveJobId] = useState<string>(() => initialJobId || '');
  const [logReloadTick, setLogReloadTick] = useState(0);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logSeq, setLogSeq] = useState(0);
  const [logFilter, setLogFilter] = useState<'all' | 'ok' | 'warn' | 'error'>('all');
  const [logQuery, setLogQuery] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const logContainerRef = useRef<HTMLDivElement>(null);
  const programmaticScrollRef = useRef(false);

  // 黑匣子大图与上下文详情弹窗
  const [lightbox, setLightbox] = useState<{ project: string; dir: string; reason: string; url: string } | null>(null);
  const [lightboxDetail, setLightboxDetail] = useState<BlackboxDetail | null>(null);
  const [lightboxLoading, setLightboxLoading] = useState(false);
  const [lightboxHtmlOpen, setLightboxHtmlOpen] = useState(false);

  const loadAll = async () => {
    if (!projects.length) setFleetLoading(true);
    try {
      const [fl, jb] = await Promise.all([
        apiFetch<{ projects: FleetProject[] }>('/api/fleet'),
        apiFetch<{ jobs: ManagedJobInfo[] }>('/api/jobs'),
      ]);
      const nextProjects = fl.projects || [];
      const nextJobs = jb.jobs || [];
      setProjects(nextProjects);
      setJobs(nextJobs);
      setViewCache('fleet:projects', nextProjects);
      setViewCache('fleet:jobs', nextJobs);
      if (!activeJobId && nextJobs.length) {
        setActiveJobId(nextJobs[0].id);
      }
      if (!daemonSite && nextProjects.length) {
        setDaemonSite(nextProjects[0].project);
      }
      if (!schSite && nextProjects.length) {
        setSchSite(nextProjects[0].project);
      }
      // 外部终端与定时调度异步非阻塞拉取，绝不卡主站点卡片首屏渲染
      if (!isPro) {
        void apiFetch<{ processes: ExternalProc[] }>('/api/fleet/external-running')
          .then((res) => {
            const list = res.processes || [];
            setExternalProcs(list);
            setViewCache('fleet:ext', list);
          })
          .catch(() => {});
      } else if (meta?.features.scheduler) {
        void apiFetch<{ tasks: ProScheduleTask[] }>('/api/scheduler/tasks')
          .then((res) => setSchedules(res.tasks || []))
          .catch(() => {});
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('加载舰队失败', 'Failed to load fleet'), 'error');
    } finally {
      setFleetLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [refreshTick, isPro]);

  // 跨页直达（从复利战例、适配器或 ⌘K 跳来启动某站点）
  useEffect(() => {
    if (!initialLaunchSite || !projects.length) return;
    const hit = projects.find(
      (p) =>
        p.project.toLowerCase() === initialLaunchSite.toLowerCase() ||
        p.project.toLowerCase() === `${initialLaunchSite.toLowerCase()}-register`
    );
    if (hit) {
      setTab('projects');
      setStartTarget(hit.project);
      setRunCountInput('1');
      setRunConcurrencyInput('1');
      setAllowMulti(false);
    } else {
      setSiteQuery(initialLaunchSite);
    }
    onConsumeLaunchSite?.();
  }, [initialLaunchSite, projects]);

  // 跨页直达指定运行/历史任务日志
  useEffect(() => {
    if (!initialJobId) return;
    setActiveJobId(initialJobId);
    setTab('logs');
    onConsumeJobId?.();
  }, [initialJobId]);

  const activeJobObj = useMemo(() => jobs.find((j) => j.id === activeJobId) || null, [jobs, activeJobId]);

  const parseRawLogLines = (raw: string): LogEntry[] =>
    raw
      .split(/\r?\n/)
      .filter((ln) => ln.length > 0)
      .slice(-1500)
      .map((line) => {
        const low = line.toLowerCase();
        let level = 'info';
        if (low.includes('[error]') || low.includes('traceback') || low.includes('exception')) level = 'error';
        else if (low.includes('[warn]') || low.includes('warning')) level = 'warn';
        else if (low.includes('[ok]') || low.includes('成功')) level = 'ok';
        return { ts: '', level, text: line };
      });

  // 订阅 SSE 日志流，或直接加载历史持久化日志
  useEffect(() => {
    if (!activeJobId) return;
    let cancelled = false;
    setLogs([]);

    const loadStaticLog = async () => {
      try {
        const res = await apiFetch<{ id: string; log: string }>(`/api/jobs/${encodeURIComponent(activeJobId)}/log`);
        if (!cancelled) {
          setLogs(parseRawLogLines(res.log || ''));
          setLogSeq((s) => s + 1);
        }
      } catch {
        // ignore
      }
    };

    if (activeJobObj && (activeJobObj.persisted || activeJobObj.status !== 'running')) {
      void loadStaticLog();
      return () => {
        cancelled = true;
      };
    }

    let activeEs: EventSource | null = null;
    void (async () => {
      try {
        const es = await openAuthedEventSource(`/api/jobs/${encodeURIComponent(activeJobId)}/stream`);
        if (cancelled) {
          es.close();
          return;
        }
        activeEs = es;
        es.onmessage = (ev) => {
          try {
            const data = JSON.parse(ev.data) as { type: string; ts?: string; level?: string; text?: string; status?: string };
            if (data.type === 'log') {
              setLogs((prev) => [...prev.slice(-1500), { ts: data.ts || '', level: data.level || 'info', text: data.text || '' }]);
              setLogSeq((s) => s + 1);
            } else if (data.type === 'status') {
              void loadAll();
              es.close();
            }
          } catch {
            // ignore
          }
        };
        es.onerror = () => {
          es.close();
          if (!cancelled) {
            void loadStaticLog();
          }
        };
      } catch {
        if (!cancelled) {
          void loadStaticLog();
        }
      }
    })();
    return () => {
      cancelled = true;
      activeEs?.close();
    };
  }, [activeJobId, activeJobObj?.persisted, logReloadTick]);

  useEffect(() => {
    const el = logContainerRef.current;
    if (!autoScroll || !el) return;
    programmaticScrollRef.current = true;
    el.scrollTop = el.scrollHeight;
    window.requestAnimationFrame(() => {
      programmaticScrollRef.current = false;
    });
  }, [logs.length, logSeq, autoScroll]);

  const handleLogScroll = () => {
    if (programmaticScrollRef.current) return;
    const el = logContainerRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distFromBottom > 40 && autoScroll) {
      setAutoScroll(false);
    }
  };

  const handleCleanBlackbox = async () => {
    if (bbProjectFilter === 'all' || bbCleaning) return;
    const ok = await confirm({
      title: t(`清理 ${bbProjectFilter} 旧黑匣子快照？`, `Clean old snapshots for ${bbProjectFilter}?`),
      description: t(
        '将删除较早的故障截图与 DOM 快照目录，仅保留最新 20 条记录。',
        'Older error screenshots and DOM snapshots will be deleted, keeping only the latest 20.'
      ),
      confirmText: t('确认清理旧快照', 'Clean Snapshots'),
      danger: true,
    });
    if (!ok) return;
    setBbCleaning(true);
    try {
      const res = await apiFetch<{ ok?: boolean; deleted?: number; removed?: number; kept?: number }>(
        `/api/fleet/${encodeURIComponent(bbProjectFilter)}/errors?keep_latest=20`,
        { method: 'DELETE' }
      );
      const removedCount = res.deleted ?? res.removed ?? 0;
      push(
        t(
          `已清理 ${bbProjectFilter} 旧快照 ${removedCount} 条，保留最新 ${res.kept ?? 0} 条`,
          `Cleaned ${removedCount} old snapshots for ${bbProjectFilter}, kept ${res.kept ?? 0}`
        ),
        'success'
      );
      await loadAll();
    } catch (e) {
      push(e instanceof Error ? e.message : t('清理黑匣子快照失败', 'Failed to clean snapshots'), 'error');
    } finally {
      setBbCleaning(false);
    }
  };

  const openBlackbox = async (snap: { project: string; dir: string; reason: string; screenshot_url: string }) => {
    setLightbox({ project: snap.project, dir: snap.dir, reason: snap.reason, url: snap.screenshot_url });
    setLightboxDetail(null);
    setLightboxHtmlOpen(false);
    setLightboxLoading(true);
    try {
      const res = await apiFetch<BlackboxDetail>(
        `/api/fleet/${encodeURIComponent(snap.project)}/error-detail/${encodeURIComponent(snap.dir)}`
      );
      setLightboxDetail(res);
    } catch {
      // detail optional
    } finally {
      setLightboxLoading(false);
    }
  };

  const drawerReqSeqRef = useRef(0);

  const openSubprojectDrawer = async (
    project: string,
    initialTab: 'accounts' | 'failures' | 'queue' | 'config' = 'accounts'
  ) => {
    const reqSeq = ++drawerReqSeqRef.current;
    setCfgProject(project);
    setCfgTab(isPro && (initialTab === 'queue' || initialTab === 'config') ? 'accounts' : initialTab);
    setCfgActivity(null);
    setQueueTruncated(false);
    setQueueTotalCount(0);
    setQueueFullLoading(false);
    setCfgLoading(true);
    try {
      const reqs: Promise<unknown>[] = [
        apiFetch<SubprojectActivity>(`/api/fleet/${encodeURIComponent(project)}/activity`).catch(() => null),
      ];
      if (!isPro) {
        reqs.push(
          apiFetch<{
            config_text: string;
            queue_text: string;
            queue_count?: number;
            queue_truncated?: boolean;
          }>(`/api/fleet/${encodeURIComponent(project)}/config`)
        );
      }
      const [actRes, cfgRes] = await Promise.all(reqs);
      if (reqSeq !== drawerReqSeqRef.current) return;
      if (actRes) setCfgActivity(actRes as SubprojectActivity);
      if (cfgRes) {
        const cr = cfgRes as {
          config_text: string;
          queue_text: string;
          queue_count?: number;
          queue_truncated?: boolean;
        };
        const nextCfg = cr.config_text || '{}';
        const nextQueue = cr.queue_text || '';
        setCfgText(nextCfg);
        setInitialCfgText(nextCfg);
        setQueueText(nextQueue);
        setInitialQueueText(nextQueue);
        setQueueTruncated(Boolean(cr.queue_truncated));
        setQueueTotalCount(Number(cr.queue_count ?? 0));
      }
    } catch (e) {
      if (reqSeq === drawerReqSeqRef.current) {
        push(e instanceof Error ? e.message : t('读取站点详情失败', 'Failed to load site details'), 'error');
      }
    } finally {
      if (reqSeq === drawerReqSeqRef.current) {
        setCfgLoading(false);
      }
    }
  };

  const closingDrawerRef = useRef(false);

  const handleCloseDrawer = async () => {
    if (closingDrawerRef.current) return;
    if (isDrawerDirty) {
      closingDrawerRef.current = true;
      try {
        const ok = await confirm({
          title: t('放弃未保存的站点配置或队列修改？', 'Discard unsaved config or queue changes?'),
          description: t(
            `子工程 ${cfgProject || ''} 存在尚未保存的更改，关闭抽屉后修改将会丢失。`,
            `Unsaved edits for ${cfgProject || ''} will be lost if you close the drawer.`
          ),
          confirmText: t('放弃并关闭', 'Discard & Close'),
          danger: true,
        });
        if (!ok) return;
      } finally {
        closingDrawerRef.current = false;
      }
    }
    drawerReqSeqRef.current += 1;
    setCfgProject(null);
  };

  const handleSaveSubprojectConfig = useCallback(async () => {
    if (!cfgProject || cfgJsonError) return;
    setCfgSaving(true);
    try {
      await apiFetch(`/api/fleet/${encodeURIComponent(cfgProject)}/config`, {
        method: 'POST',
        body: JSON.stringify({ config_text: cfgText }),
      });
      setInitialCfgText(cfgText);
      push(
        t(`${cfgProject}/config.json 已校验并原子保存`, `Validated and saved ${cfgProject}/config.json`),
        'success'
      );
      await loadAll();
    } catch (e) {
      push(e instanceof Error ? e.message : t('保存子工程配置失败', 'Failed to save site config'), 'error');
    } finally {
      setCfgSaving(false);
    }
  }, [cfgProject, cfgJsonError, cfgText, push, t]);

  const handleLoadFullQueue = useCallback(async () => {
    if (!cfgProject || queueFullLoading) return;
    const reqSeq = drawerReqSeqRef.current;
    const targetProject = cfgProject;
    setQueueFullLoading(true);
    try {
      const cr = await apiFetch<{
        config_text?: string;
        queue_text: string;
        queue_count?: number;
        queue_truncated?: boolean;
      }>(`/api/fleet/${encodeURIComponent(targetProject)}/config?full_queue=true`);
      if (reqSeq !== drawerReqSeqRef.current) return;
      const nextQueue = cr.queue_text || '';
      setQueueText(nextQueue);
      setInitialQueueText(nextQueue);
      const stillTruncated = Boolean(cr.queue_truncated);
      setQueueTruncated(stillTruncated);
      setQueueTotalCount(Number(cr.queue_count ?? 0));
      if (stillTruncated) {
        push(
          t('后端仍返回截断队列，已保持禁止覆写保存以防丢失账号', 'Backend still returned a truncated queue; overwrite save remains locked'),
          'info'
        );
      } else {
        push(
          t(`已加载完整队列（共 ${cr.queue_count ?? nextQueue.split(/\r?\n/).filter((s) => s.trim()).length} 行），现在可以安全编辑并保存`, `Loaded full queue (${cr.queue_count ?? nextQueue.split(/\r?\n/).filter((s) => s.trim()).length} lines); safe to edit and save`),
          'success'
        );
      }
    } catch (e) {
      if (reqSeq === drawerReqSeqRef.current) {
        push(e instanceof Error ? e.message : t('加载完整队列失败', 'Failed to load full queue'), 'error');
      }
    } finally {
      if (reqSeq === drawerReqSeqRef.current) {
        setQueueFullLoading(false);
      }
    }
  }, [cfgProject, queueFullLoading, push, t]);

  const handleSaveSubprojectQueue = useCallback(async () => {
    if (!cfgProject || queueTruncated) return;
    setCfgSaving(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        saved?: number;
        written?: number;
        skipped?: number;
        skipped_done?: number;
        skipped_dead?: number;
        skipped_dup?: number;
      }>(`/api/fleet/${encodeURIComponent(cfgProject)}/queue`, {
        method: 'POST',
        body: JSON.stringify({ queue_text: queueText, dedup: queueDedup }),
      });
      const written = res.written ?? res.saved ?? 0;
      const skipNote =
        res.skipped_done !== undefined || res.skipped_dead !== undefined
          ? t(
              `过滤已成号 ${res.skipped_done ?? 0} / 死号 ${res.skipped_dead ?? 0} / 重复 ${res.skipped_dup ?? 0}`,
              `skipped done ${res.skipped_done ?? 0} / dead ${res.skipped_dead ?? 0} / dup ${res.skipped_dup ?? 0}`
            )
          : t(`跳过 ${res.skipped ?? 0} 条`, `skipped ${res.skipped ?? 0}`);
      push(
        t(`${cfgProject} 队列已保存 ${written} 条（${skipNote}）`, `Saved ${written} items to ${cfgProject} queue (${skipNote})`),
        'success'
      );
      await loadAll();
      await openSubprojectDrawer(cfgProject, 'queue');
    } catch (e) {
      push(e instanceof Error ? e.message : t('保存待跑队列失败', 'Failed to save queue'), 'error');
    } finally {
      setCfgSaving(false);
    }
  }, [cfgProject, queueTruncated, queueText, queueDedup, push, t]);

  useSaveShortcut(
    () => {
      if (cfgTab === 'queue' && !queueTruncated) void handleSaveSubprojectQueue();
      else if (cfgTab === 'config' && !cfgJsonError) void handleSaveSubprojectConfig();
    },
    Boolean(cfgProject) && !isPro && !cfgLoading && !cfgSaving && (cfgTab === 'queue' || cfgTab === 'config')
  );

  const handleImportQueueFile = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      const addedLines = raw
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => s && !s.startsWith('#'));
      if (!addedLines.length) {
        push(
          t(`文件 ${file.name} 中未发现有效邮箱行`, `No valid email lines found in ${file.name}`),
          'info'
        );
        return;
      }
      setQueueText((prev) => (prev.trim() ? `${prev.trimEnd()}\n${addedLines.join('\n')}` : addedLines.join('\n')));
      push(
        t(
          `已从 ${file.name} 载入 ${addedLines.length} 行至队列编辑器（点击保存生效）`,
          `Loaded ${addedLines.length} lines from ${file.name} (click Save to apply)`
        ),
        'success'
      );
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleCleanQueueLocal = () => {
    const rawLines = queueText.split(/\r?\n/);
    const seen = new Set<string>();
    const kept: string[] = [];
    let dropped = 0;
    for (const raw of rawLines) {
      const clean = raw.trim();
      if (!clean || clean.startsWith('#')) {
        if (clean) dropped += 1;
        continue;
      }
      const key = clean.split('----')[0].split('|')[0].trim().toLowerCase();
      if (!key || seen.has(key)) {
        dropped += 1;
        continue;
      }
      seen.add(key);
      kept.push(clean);
    }
    setQueueText(kept.join('\n'));
    push(
      t(
        `队列本地清洗完成：去重/清理 ${dropped} 行，保留 ${kept.length} 行（点击保存生效）`,
        `Cleaned queue: removed ${dropped}, kept ${kept.length} lines (click Save to apply)`
      ),
      'success'
    );
  };

  const handleDrawerQuickTrialRun = async () => {
    if (!cfgProject || drawerTesting) return;
    if (isDrawerDirty) {
      const okDirty = await confirm({
        title: t('存在未保存的配置或队列草稿', 'Unsaved config or queue draft'),
        description: t(
          `子工程 ${cfgProject} 的修改尚未保存，直接启动试跑将使用磁盘上的旧配置并关闭抽屉。确认放弃草稿并试跑吗？`,
          `Changes to ${cfgProject} are unsaved. Starting a trial run will discard your draft and use the saved config. Continue?`
        ),
        confirmText: t('放弃草稿并试跑', 'Discard & Run'),
        cancelText: t('先去保存', 'Back to Save'),
        danger: true,
      });
      if (!okDirty) return;
    }
    const isExtRunning = externalProcs.some((ep) => ep.project === cfgProject);
    const isManagedRunning = jobs.some((j) => j.status === 'running' && j.project === cfgProject);
    const needsForce = isExtRunning || isManagedRunning;
    if (needsForce) {
      const ok = await confirm({
        title: isExtRunning
          ? t(`${cfgProject} 正在独立外部终端运行`, `${cfgProject} is running in an external terminal`)
          : t(`${cfgProject} 已有运行中的任务`, `${cfgProject} already has a running job`),
        description: t(
          '检测到该子工程已有运行中的实例，确认仍要额外启动 1 号试跑吗？',
          'An instance is already running this site. Start an extra 1-account trial anyway?'
        ),
        confirmText: t('仍要启动试跑', 'Run Anyway'),
        danger: true,
      });
      if (!ok) return;
    }
    setDrawerTesting(true);
    try {
      const res = await apiFetch<{ ok: boolean; job: ManagedJobInfo }>('/api/jobs/start', {
        method: 'POST',
        body: JSON.stringify({
          project: cfgProject,
          count: 1,
          concurrency: 1,
          ...(needsForce ? { force: true } : {}),
        }),
      });
      if (res.ok && res.job) {
        push(
          t(
            `已启动 ${cfgProject} 单并发试跑 1 号（PID=${res.job.pid}）`,
            `Started 1-account trial for ${cfgProject} (PID=${res.job.pid})`
          ),
          'success'
        );
        drawerReqSeqRef.current += 1;
    setCfgProject(null);
        setActiveJobId(res.job.id);
        setTab('logs');
        await loadAll();
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('启动试跑失败', 'Failed to start trial run'), 'error');
    } finally {
      setDrawerTesting(false);
    }
  };

  const triggerBlackboxAutofix = (
    snap: { project: string; dir: string; reason: string; screenshot_url?: string; url?: string },
    detailJson?: Record<string, unknown>
  ) => {
    if (!onSendToAgentAutofix) {
      push(t('当前版本未启用 AI 直跑自动修站能力', 'AI Auto-Fix is not enabled in this edition'), 'info');
      return;
    }
    const projMeta = projects.find((p) => p.project === snap.project);
    setLightbox(null);
    onSendToAgentAutofix({
      project: snap.project,
      targetUrl: projMeta?.target_url || '',
      errorDir: snap.dir,
      reason: snap.reason || '',
      screenshotUrl: snap.screenshot_url || snap.url || '',
      detailJson,
    });
  };

  const handleSyncPresets = async () => {
    if (!cfgProject) return;
    if (isDrawerDirty) {
      const okDirty = await confirm({
        title: t('同步母港预设将重新加载配置', 'Syncing presets will reload config'),
        description: t(
          '当前抽屉存在未保存的修改，同步母港预设后会刷新磁盘配置并覆盖未保存草稿，确认继续吗？',
          'Unsaved edits in this drawer will be overwritten after syncing mother presets. Continue?'
        ),
        confirmText: t('覆盖并同步', 'Overwrite & Sync'),
        cancelText: t('取消', 'Cancel'),
        danger: true,
      });
      if (!okDirty) return;
    }
    const currentTab = cfgTab;
    setCfgSaving(true);
    try {
      const res = await apiFetch<{ ok: boolean; synced: string[] }>(
        `/api/fleet/${encodeURIComponent(cfgProject)}/sync-presets`,
        {
          method: 'POST',
          body: JSON.stringify({ sync_layout: true, sync_notify: true }),
        }
      );
      push(
        t(
          `已将母港预设 (${(res.synced || []).join(', ') || '无变更'}) 同步到 ${cfgProject}`,
          `Synced presets (${(res.synced || []).join(', ') || 'no changes'}) to ${cfgProject}`
        ),
        'success'
      );
      await openSubprojectDrawer(cfgProject, currentTab);
    } catch (e) {
      push(e instanceof Error ? e.message : t('同步预设失败', 'Failed to sync presets'), 'error');
    } finally {
      setCfgSaving(false);
    }
  };

  const openProQueue = async () => {
    setProQueueOpen(true);
    setProQueueBusy(true);
    try {
      const res = await apiFetch<{ queue_text: string; count: number }>('/api/fleet/queue');
      setProQueueText(res.queue_text || '');
    } catch (e) {
      push(e instanceof Error ? e.message : t('读取待跑队列失败', 'Failed to load queue'), 'error');
    } finally {
      setProQueueBusy(false);
    }
  };

  const handleSaveProQueue = async () => {
    setProQueueBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; written: number; skipped_done?: number; skipped_dead?: number }>(
        '/api/fleet/queue',
        {
          method: 'POST',
          body: JSON.stringify({ queue_text: proQueueText, dedup: proQueueDedup }),
        }
      );
      push(
        t(
          `PRO 待跑队列已保存 ${res.written} 条（去重跳过成号 ${res.skipped_done ?? 0} / 死号 ${res.skipped_dead ?? 0}）`,
          `Saved ${res.written} queue items (skipped done ${res.skipped_done ?? 0} / dead ${res.skipped_dead ?? 0})`
        ),
        'success'
      );
      setProQueueOpen(false);
      await loadAll();
    } catch (e) {
      push(e instanceof Error ? e.message : t('保存 PRO 队列失败', 'Failed to save queue'), 'error');
    } finally {
      setProQueueBusy(false);
    }
  };

  const handleStartJob = async (desktopTerminal = false) => {
    if (!startTarget || starting) return;
    const isExtRunning = externalProcs.some((ep) => ep.project === startTarget);
    const isManagedRunning = jobs.some((j) => j.status === 'running' && j.project === startTarget);
    const needsForce = isExtRunning || isManagedRunning;
    if (needsForce) {
      const ok = await confirm({
        title: isExtRunning
          ? t(`${startTarget} 已有独立外部终端在运行`, `${startTarget} is already running externally`)
          : t(`${startTarget} 已有运行中的任务`, `${startTarget} already has a running job`),
        description: t(
          '检测到该子工程已有运行中的实例，确认仍要额外启动新实例吗？',
          'An instance is already running this site. Launch another instance anyway?'
        ),
        confirmText: t('仍要启动', 'Launch Anyway'),
        cancelText: t('取消', 'Cancel'),
        danger: true,
      });
      if (!ok) return;
    }
    const countVal = clampInt(runCountInput, 1, 500, 1);
    const concVal = allowMulti ? clampInt(runConcurrencyInput, 1, 8, 1) : 1;
    setRunCountInput(String(countVal));
    setRunConcurrencyInput(String(concVal));
    setStarting(true);
    try {
      if (desktopTerminal && isMother) {
        const res = await apiFetch<{ ok: boolean; pid?: number; command?: string }>('/api/jobs/desktop-launch', {
          method: 'POST',
          body: JSON.stringify({
            project: startTarget,
            count: countVal,
            concurrency: concVal,
            dry_run: runDry,
            semi_auto: runSemiAuto,
            proxy_mode: runProxyMode,
            ...(needsForce ? { force: true } : {}),
          }),
        });
        if (res.ok) {
          push(
            t(
              `已在独立桌面终端启动 ${startTarget}（PID=${res.pid || '-'}），关掉网页仍持续运行`,
              `Launched ${startTarget} in external terminal (PID=${res.pid || '-'}); persists after closing browser`
            ),
            'success'
          );
          setStartTarget(null);
          await loadAll();
        }
        return;
      }

      const payload = isPro
        ? {
            project: startTarget,
            count: countVal,
            concurrency: concVal,
            headful: runHeadfulMode === 'auto' ? null : runHeadfulMode === 'true',
            ...(needsForce ? { force: true } : {}),
          }
        : {
            project: startTarget,
            count: countVal,
            concurrency: concVal,
            dry_run: runDry,
            semi_auto: runSemiAuto,
            proxy_mode: runProxyMode,
            ...(needsForce ? { force: true } : {}),
          };
      const res = await apiFetch<{ ok: boolean; job: ManagedJobInfo }>('/api/jobs/start', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (res.ok && res.job) {
        push(t(`已启动 ${startTarget}（PID=${res.job.pid}）`, `Started ${startTarget} (PID=${res.job.pid})`), 'success');
        setActiveJobId(res.job.id);
        setStartTarget(null);
        setTab('logs');
        await loadAll();
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('启动失败', 'Failed to start job'), 'error');
    } finally {
      setStarting(false);
    }
  };

  const handleStartDaemon = async () => {
    if (!daemonSite.trim()) return;
    const targetKeysVal = clampInt(daemonTargetKeysInput, 1, 500, 20);
    const intervalVal = clampInt(daemonIntervalInput, 30, 86400, 300);
    setDaemonTargetKeysInput(String(targetKeysVal));
    setDaemonIntervalInput(String(intervalVal));
    setDaemonBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; job: ManagedJobInfo }>('/api/jobs/daemon', {
        method: 'POST',
        body: JSON.stringify({
          site: daemonSite.trim().replace(/-register$/, ''),
          target_keys: targetKeysVal,
          interval: intervalVal,
        }),
      });
      if (res.ok && res.job) {
        push(
          t(
            `已启动 ${daemonSite} 自动补货守护进程（目标 ${targetKeysVal} Keys）`,
            `Started auto-refill daemon for ${daemonSite} (target ${targetKeysVal} keys)`
          ),
          'success'
        );
        setDaemonOpen(false);
        setActiveJobId(res.job.id);
        setTab('logs');
        await loadAll();
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('启动守护进程失败', 'Failed to start daemon'), 'error');
    } finally {
      setDaemonBusy(false);
    }
  };

  const handleStopJob = async (jobId: string) => {
    try {
      const res = await apiFetch<{ ok: boolean; error?: string }>(`/api/jobs/${encodeURIComponent(jobId)}/stop`, {
        method: 'POST',
      });
      if (res.ok) {
        push(t('任务已发送停止信号并回收进程树', 'Stop signal sent; process tree terminated'), 'success');
        await loadAll();
      } else {
        push(res.error || t('停止失败', 'Failed to stop job'), 'error');
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('停止失败', 'Failed to stop job'), 'error');
    }
  };

  const handleCreateSchedule = async () => {
    if (!schSite) return;
    const intervalVal = clampInt(schIntervalInput, 5, 1440, 60);
    const targetKeysVal = clampInt(schTargetKeysInput, 1, 1000, 20);
    const countVal = clampInt(schCountInput, 1, 100, 3);
    const concVal = clampInt(schConcInput, 1, 8, 1);
    setSchIntervalInput(String(intervalVal));
    setSchTargetKeysInput(String(targetKeysVal));
    setSchCountInput(String(countVal));
    setSchConcInput(String(concVal));
    setSchBusy(true);
    try {
      await apiFetch('/api/scheduler/tasks', {
        method: 'POST',
        body: JSON.stringify({
          site: schSite,
          mode: schMode,
          interval_minutes: intervalVal,
          target_keys: targetKeysVal,
          count: countVal,
          concurrency: concVal,
          enabled: true,
        }),
      });
      push(t(`已创建 ${schSite} 无人值守调度策略`, `Created schedule policy for ${schSite}`), 'success');
      setSchOpen(false);
      await loadAll();
    } catch (e) {
      push(e instanceof Error ? e.message : t('创建调度失败', 'Failed to create schedule'), 'error');
    } finally {
      setSchBusy(false);
    }
  };

  const handleToggleSchedule = async (id: string) => {
    if (schBusyId) return;
    setSchBusyId(id);
    try {
      await apiFetch(`/api/scheduler/tasks/${encodeURIComponent(id)}/toggle`, { method: 'POST' });
      await loadAll();
    } catch (e) {
      push(e instanceof Error ? e.message : t('切换失败', 'Toggle failed'), 'error');
    } finally {
      setSchBusyId(null);
    }
  };

  const handleRunScheduleNow = async (id: string) => {
    if (schBusyId) return;
    setSchBusyId(id);
    try {
      const res = await apiFetch<{ ok: boolean; job?: ManagedJobInfo }>(`/api/scheduler/tasks/${encodeURIComponent(id)}/run-now`, {
        method: 'POST',
      });
      if (res.ok && res.job) {
        push(t(`已立即触发调度任务（PID=${res.job.pid}）`, `Triggered scheduled job (PID=${res.job.pid})`), 'success');
        setActiveJobId(res.job.id);
        setTab('logs');
        await loadAll();
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('立即触发失败', 'Failed to trigger job'), 'error');
    } finally {
      setSchBusyId(null);
    }
  };

  const handleDeleteSchedule = async (task: ProScheduleTask) => {
    if (schBusyId) return;
    const ok = await confirm({
      title: t(`移除 ${task.site} 的无人值守调度策略？`, `Remove schedule policy for ${task.site}?`),
      description: t(
        '删除后该策略将停止自动巡检与补货，已运行的任务不会受影响。',
        'Auto-polling and refill will stop for this policy. Running jobs are unaffected.'
      ),
      confirmText: t('确认移除', 'Remove'),
      danger: true,
    });
    if (!ok) return;
    setSchBusyId(task.id);
    try {
      await apiFetch(`/api/scheduler/tasks/${encodeURIComponent(task.id)}`, { method: 'DELETE' });
      push(t('已移除该调度策略', 'Schedule policy removed'), 'info');
      await loadAll();
    } catch (e) {
      push(e instanceof Error ? e.message : t('删除调度失败', 'Failed to delete schedule'), 'error');
    } finally {
      setSchBusyId(null);
    }
  };

  const pinnedSet = useMemo(() => new Set(ws.pinned), [ws.pinned]);
  const archivedSet = useMemo(() => new Set(ws.archived), [ws.archived]);

  const allUserTags = useMemo(() => {
    const set = new Set<string>();
    for (const arr of Object.values(ws.tags)) {
      for (const tg of arr || []) set.add(tg);
    }
    return Array.from(set);
  }, [ws.tags]);

  const togglePinSite = (project: string) => {
    updateWs((prev) => {
      const exists = prev.pinned.includes(project);
      return {
        ...prev,
        pinned: exists ? prev.pinned.filter((x) => x !== project) : [project, ...prev.pinned],
        archived: exists ? prev.archived : prev.archived.filter((x) => x !== project),
      };
    });
    push(
      pinnedSet.has(project)
        ? t(`已取消置顶 ${project}`, `Unpinned ${project}`)
        : t(`已置顶 ${project} 到最前`, `Pinned ${project} to top`),
      'success'
    );
  };

  const toggleArchiveSite = (project: string) => {
    const isArch = archivedSet.has(project);
    updateWs((prev) => ({
      ...prev,
      archived: isArch ? prev.archived.filter((x) => x !== project) : [...prev.archived, project],
      pinned: isArch ? prev.pinned : prev.pinned.filter((x) => x !== project),
    }));
    push(
      isArch
        ? t(`已从归档还原 ${project}`, `Restored ${project} from archive`)
        : t(`已归档折叠 ${project}（可在底部展开）`, `Archived ${project} (expand at bottom)`),
      'info'
    );
  };

  const handleFoldEmptySites = () => {
    const emptyNames = projects
      .filter(
        (p) =>
          p.queue_count === 0 &&
          p.ok_total === 0 &&
          p.valid_keys === 0 &&
          p.retriable_count === 0 &&
          !pinnedSet.has(p.project) &&
          !archivedSet.has(p.project)
      )
      .map((p) => p.project);
    if (!emptyNames.length) {
      push(t('当前没有可折叠的零产出空站', 'No empty zero-output sites to archive'), 'info');
      return;
    }
    updateWs((prev) => ({
      ...prev,
      archived: Array.from(new Set([...prev.archived, ...emptyNames])),
    }));
    push(
      t(
        `已一键归档折叠 ${emptyNames.length} 个零产出空站（可在底部随时展开）`,
        `Archived ${emptyNames.length} empty sites (expand at bottom anytime)`
      ),
      'success'
    );
  };

  const handleDropReorder = (fromSite: string, toSite: string) => {
    if (!fromSite || !toSite || fromSite === toSite) return;
    const allIds = projects.map((p) => p.project);
    const baseOrder = [
      ...ws.order.filter((id) => allIds.includes(id)),
      ...allIds.filter((id) => !ws.order.includes(id)),
    ];
    const fromPinned = pinnedSet.has(fromSite);
    const toPinned = pinnedSet.has(toSite);
    updateWs((prev) => {
      let nextPinned = [...prev.pinned];
      if (fromPinned && toPinned) {
        nextPinned = reorderIds(nextPinned, fromSite, toSite);
      } else if (!fromPinned && toPinned) {
        // 拖进置顶区：自动置顶并插到目标位置
        nextPinned = [fromSite, ...nextPinned.filter((x) => x !== fromSite)];
        nextPinned = reorderIds(nextPinned, fromSite, toSite);
      } else if (fromPinned && !toPinned) {
        // 从置顶区拖出到普通区：取消置顶
        nextPinned = nextPinned.filter((x) => x !== fromSite);
      }
      return {
        ...prev,
        pinned: nextPinned,
        order: reorderIds(baseOrder, fromSite, toSite),
      };
    });
    if (siteSort !== 'custom') setSiteSort('custom');
    push(t(`已调整 ${fromSite} 排序并保存`, `Reordered and saved ${fromSite}`), 'success');
  };

  const openMetaEditor = (project: string) => {
    setMetaEditProject(project);
    setMetaTagDraft('');
    setMetaNoteDraft(ws.notes[project] || '');
  };

  const toggleProjectTag = (project: string, label: string) => {
    const clean = label.trim().slice(0, 16);
    if (!clean) return;
    updateWs((prev) => {
      const cur = prev.tags[project] || [];
      const next = cur.includes(clean) ? cur.filter((x) => x !== clean) : [...cur, clean];
      return { ...prev, tags: { ...prev.tags, [project]: next } };
    });
  };

  const saveProjectNote = (project: string, note: string) => {
    updateWs((prev) => ({
      ...prev,
      notes: { ...prev.notes, [project]: note.trim().slice(0, 80) },
    }));
  };

  const openLaunchModal = (project: string) => {
    setStartTarget(project);
    setRunCountInput('1');
    setRunConcurrencyInput('1');
    setAllowMulti(false);
    setRunDry(false);
    setRunSemiAuto(false);
    setRunProxyMode('');
    setRunHeadfulMode('auto');
  };

  const openSiteContextMenu = (e: React.MouseEvent, proj: FleetProject) => {
    e.preventDefault();
    e.stopPropagation();
    setFilePopover(null);
    const menuW = 204;
    const menuH = 310;
    const x = Math.max(8, Math.min(e.clientX, window.innerWidth - menuW - 12));
    const y = Math.max(8, Math.min(e.clientY, window.innerHeight - menuH - 12));
    setCtxMenu({ x, y, project: proj });
  };

  const { visibleProjects, archivedProjects } = useMemo(() => {
    const q = siteQuery.trim().toLowerCase();
    const runningSet = new Set([
      ...jobs.filter((j) => j.status === 'running').map((j) => j.project),
      ...externalProcs.map((e) => e.project),
    ]);
    const orderIdx = new Map(ws.order.map((id, i) => [id, i]));
    const pinIdx = new Map(ws.pinned.map((id, i) => [id, i]));

    const matchesFilter = (p: FleetProject) => {
      const pTags = ws.tags[p.project] || [];
      const pTagsLocalized = pTags.map((tg) => localizeSiteTag(tg, true));
      const pNote = ws.notes[p.project] || '';
      if (
        q &&
        !`${p.project} ${p.target_url || ''} ${pTags.join(' ')} ${pTagsLocalized.join(' ')} ${pNote}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      if (siteFilter === 'pinned' && !pinIdx.has(p.project)) return false;
      if (siteFilter === 'running' && !runningSet.has(p.project)) return false;
      if (siteFilter === 'has_queue' && p.queue_count <= 0) return false;
      if (siteFilter === 'has_retriable' && p.retriable_count <= 0) return false;
      if (siteFilter.startsWith('tag:')) {
        const tag = siteFilter.slice(4);
        if (!pTags.includes(tag)) return false;
      }
      return true;
    };

    const dir = siteSortDir === 'asc' ? 1 : -1;
    const sortList = (arr: FleetProject[]) =>
      [...arr].sort((a, b) => {
        const pa = pinIdx.has(a.project) ? pinIdx.get(a.project)! : 999999;
        const pb = pinIdx.has(b.project) ? pinIdx.get(b.project)! : 999999;
        if (pa !== pb) return pa - pb;
        if (siteSort === 'name') return a.project.localeCompare(b.project) * dir;
        if (siteSort === 'ok') {
          const diff = (a.ok_total - b.ok_total) * dir;
          if (diff !== 0) return diff;
        }
        if (siteSort === 'keys') {
          const diff = (a.valid_keys - b.valid_keys) * dir;
          if (diff !== 0) return diff;
        }
        if (siteSort === 'queue') {
          const diff = (a.queue_count - b.queue_count) * dir;
          if (diff !== 0) return diff;
        }
        if (siteSort === 'retriable') {
          const diff = (a.retriable_count - b.retriable_count) * dir;
          if (diff !== 0) return diff;
        }
        if (siteSort === 'rate') {
          const ra = a.metrics.success_rate;
          const rb = b.metrics.success_rate;
          if (ra !== null && rb !== null && ra !== rb) return (ra - rb) * dir;
          if (ra !== null && rb === null) return -1;
          if (ra === null && rb !== null) return 1;
        }
        if (siteSort === 'custom') {
          const oa = orderIdx.has(a.project) ? orderIdx.get(a.project)! : 999999;
          const ob = orderIdx.has(b.project) ? orderIdx.get(b.project)! : 999999;
          if (oa !== ob) return oa - ob;
        }
        return a.project.localeCompare(b.project);
      });

    const matched = projects.filter(matchesFilter);
    const active = sortList(matched.filter((p) => !archivedSet.has(p.project)));
    const arch = sortList(matched.filter((p) => archivedSet.has(p.project)));
    return { visibleProjects: active, archivedProjects: arch };
  }, [projects, jobs, externalProcs, siteQuery, siteFilter, siteSort, siteSortDir, ws, archivedSet]);

  const toggleSiteTableSort = (col: Exclude<SiteSortKey, 'custom'>) => {
    if (siteSort === col) {
      setSiteSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSiteSort(col);
      setSiteSortDir(col === 'name' ? 'asc' : 'desc');
    }
  };

  const renderSiteSortIcon = (col: Exclude<SiteSortKey, 'custom'>) => {
    if (siteSort !== col) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    return siteSortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    ) : (
      <ArrowUp className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    );
  };

  const fleetManageItems = [
    {
      id: 'fold-empty',
      label: t('一键折叠零产出空站', 'Archive Empty Sites'),
      hint: t('把 0 队列 / 0 成号未置顶站点收进归档栏', 'Move unpinned zero-output sites to archive'),
      icon: <Archive className="h-3.5 w-3.5 text-amber-500" />,
      onSelect: handleFoldEmptySites,
    },
    ...(ws.archived.length > 0
      ? [
          {
            id: 'restore-all',
            label: t(`展开还原全部归档 (${ws.archived.length})`, `Restore All Archived (${ws.archived.length})`),
            hint: t('全部恢复到主舰队区', 'Restore all back to main fleet'),
            icon: <ArchiveRestore className="h-3.5 w-3.5 text-emerald-500" />,
            onSelect: () => {
              updateWs((prev) => ({ ...prev, archived: [] }));
              push(t('已还原全部归档站点', 'Restored all archived sites'), 'success');
            },
          },
        ]
      : []),
    ...(ws.order.length > 0 || ws.pinned.length > 0
      ? [
          {
            id: 'reset-order',
            label: t('重置拖拽排序与置顶', 'Reset Order & Pins'),
            hint: t('恢复默认按名称排列', 'Restore default alphabetical order'),
            icon: <RotateCcw className="h-3.5 w-3.5" />,
            onSelect: () => {
              updateWs((prev) => ({ ...prev, order: [], pinned: [] }));
              setSiteSort('custom');
              push(t('已恢复默认排序', 'Restored default order'), 'info');
            },
          },
        ]
      : []),
  ];

  const retriableTotal = useMemo(
    () => projects.reduce((sum, p) => sum + (p.retriable_count || 0), 0),
    [projects]
  );

  const allSnaps = useMemo(
    () =>
      projects.flatMap((p) =>
        (p.recent_errors || [])
          .filter((e) => e.has_screenshot)
          .map((e) => ({ project: p.project, ...e }))
      ),
    [projects]
  );

  const bbProjectOpts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const s of allSnaps) counts[s.project] = (counts[s.project] || 0) + 1;
    return [
      { value: 'all', label: t(`全部站点 (${allSnaps.length})`, `All Sites (${allSnaps.length})`) },
      ...Object.entries(counts).map(([k, n]) => ({ value: k, label: `${k} (${n})` })),
    ];
  }, [allSnaps, t]);

  const filteredSnaps = useMemo(
    () => (bbProjectFilter === 'all' ? allSnaps : allSnaps.filter((s) => s.project === bbProjectFilter)),
    [allSnaps, bbProjectFilter]
  );

  const filteredLogs = useMemo(() => {
    const q = logQuery.trim().toLowerCase();
    return logs.filter((l) => {
      if (logFilter !== 'all' && l.level !== logFilter) return false;
      if (q && !l.text.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [logs, logFilter, logQuery]);

  const handleDownloadLogs = () => {
    if (!filteredLogs.length) return;
    const text = filteredLogs.map((l) => (l.ts ? `${l.ts} ${l.text}` : l.text)).join('\n') + '\n';
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${activeJobId || 'job'}_logs.log`;
    a.click();
    URL.revokeObjectURL(a.href);
    push(t(`已下载 ${filteredLogs.length} 行日志`, `Downloaded ${filteredLogs.length} log lines`), 'success');
  };

  const handleCopyLogs = async () => {
    if (!filteredLogs.length) return;
    const text = filteredLogs.map((l) => (l.ts ? `${l.ts} ${l.text}` : l.text)).join('\n');
    const ok = await copyText(text);
    if (ok) {
      push(t(`已复制 ${filteredLogs.length} 行日志`, `Copied ${filteredLogs.length} log lines`), 'success');
    } else {
      push(t('剪贴板写入失败', 'Clipboard write failed'), 'error');
    }
  };

  const fleetTabs: Array<{ id: FleetTab; label: string; badge?: string; icon: React.ReactNode }> = [
    { id: 'projects', label: t('站点列表', 'Sites'), badge: String(projects.length), icon: <Rocket className="h-3.5 w-3.5" /> },
    {
      id: 'logs',
      label: t('实时日志', 'Live Logs'),
      badge: String(jobs.filter((j) => j.status === 'running').length),
      icon: <Terminal className="h-3.5 w-3.5" />,
    },
    ...(meta?.features.recycle
      ? [{ id: 'recycle' as const, label: t('失败回炉', 'Recycle'), badge: String(retriableTotal), icon: <RotateCcw className="h-3.5 w-3.5" /> }]
      : []),
    { id: 'blackbox', label: t('报错现场', 'Blackbox'), badge: String(allSnaps.length), icon: <Camera className="h-3.5 w-3.5" /> },
    ...(meta?.features.scheduler
      ? [
          {
            id: 'scheduler' as const,
            label: t('定时调度', 'Schedules'),
            badge: String(schedules.filter((s) => s.enabled).length),
            icon: <Clock className="h-3.5 w-3.5" />,
          },
        ]
      : []),
  ];

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      {/* 母港外部终端进程防撞车提醒 */}
      {!isPro && externalProcs.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/90 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              {t(
                `检测到 ${externalProcs.length} 个独立外部终端注册进程正在运行（请勿同站重复启动）`,
                `Detected ${externalProcs.length} external terminal processes running (avoid duplicate launches)`
              )}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {externalProcs.map((ep) => (
              <Badge key={ep.pid} tone="amber">
                {ep.project} (PID {ep.pid})
              </Badge>
            ))}
          </div>
        </div>
      )}

      {/* 顶部统一 40px 扁平标签切换条（与工具栏分层解耦，1280px 零挤压） */}
      <HubTabBar
        tabs={fleetTabs}
        activeTab={tab}
        onChange={(id) => setTab(id as FleetTab)}
        rightSlot={
          <>
            {tab === 'projects' && (
              <span className="hidden text-[11px] text-zinc-500 dark:text-zinc-400 md:inline">
                {t(`共 ${projects.length} 站`, `${projects.length} sites`)}
                {ws.pinned.length > 0 ? t(` · 置顶 ${ws.pinned.length}`, ` · Pinned ${ws.pinned.length}`) : ''}
                {archivedProjects.length > 0
                  ? t(` · 归档 ${archivedProjects.length}`, ` · Archived ${archivedProjects.length}`)
                  : ''}
              </span>
            )}
            {tab === 'blackbox' && allSnaps.length > 0 && (
              <>
                <SelectMenu
                  size="sm"
                  value={bbProjectFilter}
                  onChange={setBbProjectFilter}
                  options={bbProjectOpts}
                  className="w-44"
                />
                {bbProjectFilter !== 'all' && (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={bbCleaning}
                    onClick={() => void handleCleanBlackbox()}
                    title={t('清理较早的黑匣子目录，仅保留最新 20 条', 'Clean older blackbox snapshots, keeping latest 20')}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                    <span>{bbCleaning ? t('清理中…', 'Cleaning…') : t('清理旧快照', 'Clean Old')}</span>
                  </Button>
                )}
              </>
            )}
            {tab === 'scheduler' && meta?.features.scheduler && (
              <Button variant="primary" size="sm" onClick={() => setSchOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                <span>{t('新建调度策略', 'New Schedule')}</span>
              </Button>
            )}
          </>
        }
      />

      {/* Tab 1: 舰队站点（工具栏独立成行 + 站点标题满行零截断 + 列表真吸顶表头） */}
      {tab === 'projects' && (
        <div data-tour="fleet-main" className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <SelectMenu
                size="sm"
                value={siteFilter}
                onChange={setSiteFilter}
                className="w-36"
                options={[
                  { value: 'all', label: t('全部站点', 'All Sites') },
                  { value: 'pinned', label: t(`已置顶 (${ws.pinned.length})`, `Pinned (${ws.pinned.length})`) },
                  { value: 'running', label: t('仅运行中', 'Running Only') },
                  { value: 'has_queue', label: t('有待跑队列', 'Has Queue') },
                  { value: 'has_retriable', label: t('有可回炉', 'Retriable') },
                  ...allUserTags.map((tg) => ({ value: `tag:${tg}`, label: `# ${localizeSiteTag(tg, isEn)}` })),
                ]}
              />
              <SelectMenu
                size="sm"
                value={siteSort}
                onChange={(v) => {
                  const next = v as SiteSortKey;
                  setSiteSort(next);
                  setSiteSortDir(next === 'name' ? 'asc' : 'desc');
                }}
                className="w-36"
                options={[
                  { value: 'custom', label: t('自定义拖拽', 'Custom Order') },
                  { value: 'name', label: t('按名称排序', 'By Name') },
                  { value: 'ok', label: t('成号数优先', 'By Accounts') },
                  { value: 'keys', label: t('有效Key优先', 'By Valid Keys') },
                  { value: 'queue', label: t('待跑队列优先', 'By Queue') },
                  { value: 'retriable', label: t('可回炉优先', 'By Retriable') },
                  { value: 'rate', label: t('成功率优先', 'By Pass Rate') },
                ]}
              />
              <div
                className="inline-flex h-8 shrink-0 items-center rounded-lg border border-zinc-200 bg-white p-0.5 dark:border-zinc-800 dark:bg-zinc-950"
                title={t('切换卡片网格 / 紧凑列表视图', 'Toggle Card Grid / Compact Table view')}
              >
                <button
                  type="button"
                  onClick={() => updateWs((prev) => ({ ...prev, viewMode: 'grid' }))}
                  className={cn(
                    'inline-flex h-6.5 w-6.5 items-center justify-center rounded-md transition-colors cursor-pointer',
                    ws.viewMode === 'grid'
                      ? 'bg-zinc-900/10 text-zinc-950 dark:bg-zinc-800 dark:text-zinc-50'
                      : 'text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200'
                  )}
                  title={t('卡片网格视图', 'Card Grid')}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => updateWs((prev) => ({ ...prev, viewMode: 'list' }))}
                  className={cn(
                    'inline-flex h-6.5 w-6.5 items-center justify-center rounded-md transition-colors cursor-pointer',
                    ws.viewMode === 'list'
                      ? 'bg-zinc-900/10 text-zinc-950 dark:bg-zinc-800 dark:text-zinc-50'
                      : 'text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200'
                  )}
                  title={t('紧凑列表视图（一屏看更多）', 'Compact Table')}
                >
                  <List className="h-3.5 w-3.5" />
                </button>
              </div>
              {meta?.edition === 'mother' ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setDaemonOpen(true)}
                  title={t('单站低水位自动补货守护进程 (--daemon)', 'Single-site auto-refill daemon (--daemon)')}
                >
                  <RefreshCw className="h-3.5 w-3.5 text-sky-500" />
                  <span>{t('守护补货', 'Daemon')}</span>
                </Button>
              ) : meta?.edition === 'pro' ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={openProQueue}
                  title={t('编辑共享待跑邮箱队列', 'Edit shared email queue')}
                >
                  <ListChecks className="h-3.5 w-3.5 text-sky-500" />
                  <span>{t('待跑队列', 'Queue')}</span>
                </Button>
              ) : null}
              <ActionMenu
                label={t('整理', 'Organize')}
                icon={<SlidersHorizontal className="h-3.5 w-3.5" />}
                items={fleetManageItems}
              />
            </div>

            <div className="flex items-center gap-1.5">
              {(siteFilter !== 'all' || siteQuery.trim()) && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSiteFilter('all');
                    setSiteQuery('');
                  }}
                >
                  {t('重置筛选', 'Reset')}
                </Button>
              )}
              <SearchInput
                inputRef={siteSearchRef}
                value={siteQuery}
                onChange={setSiteQuery}
                placeholder={t('搜站点 / 标签 / 备注 (/)…', 'Search sites / tags / notes (/)…')}
                className="w-full min-w-0 sm:w-52"
                size="sm"
              />
            </div>
          </div>

          {fleetLoading && projects.length === 0 ? (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <Card key={i} className="h-[188px] animate-pulse p-4">
                  <div className="h-4 w-36 rounded bg-zinc-200 dark:bg-zinc-800" />
                  <div className="mt-2 h-3 w-48 rounded bg-zinc-100 dark:bg-zinc-800/70" />
                  <div className="mt-4 grid grid-cols-4 gap-2">
                    {Array.from({ length: 4 }).map((__, j) => (
                      <div key={j} className="h-12 rounded-lg bg-zinc-100 dark:bg-zinc-800/70" />
                    ))}
                  </div>
                </Card>
              ))}
            </div>
          ) : visibleProjects.length === 0 && archivedProjects.length === 0 ? (
            <div className="flex min-h-0 flex-1 items-center justify-center">
              <EmptyState
                icon={<Rocket className="h-4 w-4" />}
                title={
                  siteFilter !== 'all' || siteQuery.trim()
                    ? t('当前筛选无匹配站点', 'No matching sites')
                    : t('未匹配到站点工程', 'No site projects found')
                }
                description={
                  siteFilter !== 'all' || siteQuery.trim()
                    ? t('可清空关键词或切回「全部站点」查看完整列表。', 'Clear keywords or switch back to "All Sites".')
                    : t(
                        '在「协议工坊」一键派生新站点适配器，或通过「AI 对话」自动生成。',
                        'Scaffold a new site in Studio or generate one automatically via AI Agent.'
                      )
                }
                action={
                  siteFilter !== 'all' || siteQuery.trim() ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setSiteFilter('all');
                        setSiteQuery('');
                      }}
                    >
                      {t('重置全部筛选', 'Reset Filters')}
                    </Button>
                  ) : undefined
                }
              />
            </div>
          ) : ws.viewMode === 'grid' ? (
            <div className="stream-scroller min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
              {visibleProjects.length > 0 && (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {visibleProjects.map((p) => {
                    const runningJob = jobs.find((j) => j.project === p.project && j.status === 'running');
                    const extProc = externalProcs.find((e) => e.project === p.project);
                    const isPinned = pinnedSet.has(p.project);
                    const pTags = ws.tags[p.project] || [];
                    const pNote = ws.notes[p.project] || '';
                    const isDragging = draggingSite === p.project;
                    const isDragOver = dragOverSite === p.project && draggingSite && draggingSite !== p.project;
                    return (
                      <Card
                        key={p.project}
                        data-fleet-drag-item
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dragOverSite !== p.project) setDragOverSite(p.project);
                        }}
                        onDragLeave={() => {
                          if (dragOverSite === p.project) setDragOverSite(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const from = draggingSite || e.dataTransfer.getData('text/plain');
                          setDraggingSite(null);
                          setDragOverSite(null);
                          handleDropReorder(from, p.project);
                        }}
                        onContextMenu={(e) => openSiteContextMenu(e, p)}
                        className={cn(
                          'group flex flex-col justify-between p-3.5 transition-all duration-150',
                          isPinned && 'border-amber-400/60 dark:border-amber-500/40',
                          isDragging && 'scale-[0.98] opacity-45',
                          isDragOver && 'border-sky-500 ring-2 ring-sky-500/40'
                        )}
                      >
                        <div>
                          {/* 站点标题独占满行，彻底杜绝长站点名截断 */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-1 items-center gap-1.5">
                              <span
                                draggable
                                onDragStart={(e) => {
                                  setDraggingSite(p.project);
                                  e.dataTransfer.effectAllowed = 'move';
                                  e.dataTransfer.setData('text/plain', p.project);
                                  const itemEl = e.currentTarget.closest('[data-fleet-drag-item]');
                                  if (itemEl) e.dataTransfer.setDragImage(itemEl, 24, 24);
                                }}
                                onDragEnd={() => {
                                  setDraggingSite(null);
                                  setDragOverSite(null);
                                }}
                                title={t('拖拽排序（可拖入或拖出置顶区）', 'Drag to reorder (drag into/out of pinned area)')}
                                className="shrink-0 text-zinc-300 transition-colors group-hover:text-zinc-500 dark:text-zinc-700 dark:group-hover:text-zinc-400 cursor-grab active:cursor-grabbing"
                              >
                                <GripVertical className="h-3.5 w-3.5" />
                              </span>
                              <button
                                type="button"
                                onClick={() => togglePinSite(p.project)}
                                title={isPinned ? t('取消置顶', 'Unpin') : t('置顶到最前', 'Pin to top')}
                                className={cn(
                                  'shrink-0 rounded p-0.5 transition-[opacity,color,background-color] duration-150 cursor-pointer',
                                  isPinned
                                    ? 'text-amber-500 hover:bg-amber-500/10'
                                    : 'text-zinc-300 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-amber-500/10 hover:text-amber-500 dark:text-zinc-600'
                                )}
                              >
                                <Pin className={cn('h-3.5 w-3.5', isPinned && 'fill-current')} />
                              </button>
                              <h3
                                className="truncate font-mono text-[13.5px] font-semibold text-zinc-950 dark:text-zinc-50"
                                title={p.project}
                              >
                                {p.project}
                              </h3>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              {runningJob && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveJobId(runningJob.id);
                                    setTab('logs');
                                  }}
                                  title={t('点击查看实时运行日志', 'Click to view live logs')}
                                  className="inline-flex items-center gap-1 rounded-full bg-blue-500/15 px-2 py-0.5 text-[10.5px] font-medium text-blue-600 transition-colors hover:bg-blue-500/25 dark:text-blue-300 cursor-pointer"
                                >
                                  <span>{t('运行中', 'Running')}</span>
                                  <span>→</span>
                                </button>
                              )}
                              {extProc && <Badge tone="amber">{t('外部终端', 'External')}</Badge>}
                              <button
                                type="button"
                                onClick={() => openMetaEditor(p.project)}
                                title={t('编辑标签与备注', 'Edit tags & note')}
                                className="rounded-md p-1 text-zinc-400 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                              >
                                <Tag className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleArchiveSite(p.project)}
                                title={t('归档折叠此站', 'Archive site')}
                                className="rounded-md p-1 text-zinc-400 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:bg-amber-50 hover:text-amber-600 dark:hover:bg-amber-950/40 dark:hover:text-amber-400 cursor-pointer"
                              >
                                <Archive className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => openSiteContextMenu(e, p)}
                                title={t('更多操作（标签 / 归档 / 打开注册页）', 'More actions (tags / archive / open URL)')}
                                className="rounded-md p-1 text-zinc-400 opacity-55 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                              >
                                <MoreHorizontal className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {p.target_url &&
                            (/^https?:\/\//i.test(p.target_url) ? (
                              <a
                                href={p.target_url}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="mt-0.5 inline-flex max-w-full items-center gap-1 truncate pl-5 text-[11px] text-zinc-500 hover:text-sky-500 dark:text-zinc-400"
                                title={t(`打开 ${p.target_url}`, `Open ${p.target_url}`)}
                              >
                                <span className="truncate">{p.target_url}</span>
                                <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
                              </a>
                            ) : (
                              <div
                                className="mt-0.5 truncate pl-5 text-[11px] text-zinc-400 dark:text-zinc-500"
                                title={p.target_url}
                              >
                                {p.target_url}
                              </div>
                            ))}

                          {(pTags.length > 0 || pNote) && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-1 pl-5">
                              {pTags.map((tg) => (
                                <Badge key={tg} tone={tagTone(tg)} className="text-[10px]">
                                  {localizeSiteTag(tg, isEn)}
                                </Badge>
                              ))}
                              {pNote && (
                                <span
                                  className="inline-flex max-w-[220px] items-center gap-1 truncate rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
                                  title={pNote}
                                >
                                  <StickyNote className="h-2.5 w-2.5 shrink-0" />
                                  <span className="truncate">{pNote}</span>
                                </span>
                              )}
                            </div>
                          )}

                          <div className="mt-3 grid grid-cols-4 gap-1.5 text-center">
                            <button
                              type="button"
                              onClick={() => void openSubprojectDrawer(p.project, isPro ? 'accounts' : 'queue')}
                              title={t('点击编辑待跑队列', 'Click to edit email queue')}
                              className="rounded-lg border border-zinc-200/70 bg-zinc-50/70 py-1.5 transition-colors hover:border-zinc-400 dark:border-zinc-800/70 dark:bg-zinc-900/50 dark:hover:border-zinc-600 cursor-pointer"
                            >
                              <div className="text-[10px] text-zinc-500 dark:text-zinc-400">{t('队列', 'Queue')}</div>
                              <div className="font-mono tabular-nums text-sm font-semibold text-zinc-800 dark:text-zinc-200">{p.queue_count}</div>
                            </button>
                            <button
                              type="button"
                              onClick={() => void openSubprojectDrawer(p.project, 'accounts')}
                              title={t('点击查看最新成号动态', 'Click to view recent accounts')}
                              className="rounded-lg border border-zinc-200/70 bg-zinc-50/70 py-1.5 transition-colors hover:border-emerald-400 hover:bg-emerald-50/40 dark:border-zinc-800/70 dark:bg-zinc-900/50 dark:hover:border-emerald-700 dark:hover:bg-emerald-950/30 cursor-pointer"
                            >
                              <div className="text-[10px] text-zinc-500 dark:text-zinc-400">{t('成号', 'Accounts')}</div>
                              <div className="font-mono tabular-nums text-sm font-semibold text-emerald-600 dark:text-emerald-400">{p.ok_total}</div>
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenKeysForProject?.(p.project)}
                              title={t('点击跳转 Key 金库并按该站筛选', 'Open Key Vault filtered to this site')}
                              className="rounded-lg border border-zinc-200/70 bg-zinc-50/70 py-1.5 transition-colors hover:border-sky-400 hover:bg-sky-50/50 dark:border-zinc-800/70 dark:bg-zinc-900/50 dark:hover:border-sky-700 dark:hover:bg-sky-950/30 cursor-pointer"
                            >
                              <div className="text-[10px] text-zinc-500 dark:text-zinc-400">{t('有效Key', 'Keys')}</div>
                              <div className="font-mono tabular-nums text-sm font-semibold text-sky-600 dark:text-sky-400">{p.valid_keys}</div>
                            </button>
                            <button
                              type="button"
                              disabled={!meta?.features.recycle || p.retriable_count <= 0}
                              onClick={() => meta?.features.recycle && setTab('recycle')}
                              title={
                                p.retriable_count > 0
                                  ? t('点击前往失败回炉', 'Click to open Recycle')
                                  : t('当前无可回炉软失败', 'No retriable failures')
                              }
                              className={cn(
                                'rounded-lg border border-zinc-200/70 bg-zinc-50/70 py-1.5 transition-colors dark:border-zinc-800/70 dark:bg-zinc-900/50',
                                meta?.features.recycle && p.retriable_count > 0
                                  ? 'hover:border-amber-400 hover:bg-amber-50/50 dark:hover:border-amber-700 dark:hover:bg-amber-950/30 cursor-pointer'
                                  : 'cursor-default'
                              )}
                            >
                              <div className="text-[10px] text-zinc-500 dark:text-zinc-400">{t('可回炉', 'Retry')}</div>
                              <div className="font-mono tabular-nums text-sm font-semibold text-amber-600 dark:text-amber-400">{p.retriable_count}</div>
                            </button>
                          </div>

                          {/* 统一单行紧凑状态槽：有报错展示高频首因，健康站展示静默状态，彻底消除卡片中部黑洞 */}
                          {p.top_reasons.length > 0 ? (
                            <div
                              className="mt-2.5 flex h-7 items-center justify-between gap-2 rounded-lg border border-amber-200/70 bg-amber-50/50 px-2.5 text-[11px] dark:border-amber-900/40 dark:bg-amber-950/20"
                              title={p.top_reasons.map((r) => `${r.reason} (×${r.count})`).join('\n')}
                            >
                              <div className="flex min-w-0 items-center gap-1.5 text-amber-800 dark:text-amber-300">
                                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                                <span className="truncate">{p.top_reasons[0].reason}</span>
                              </div>
                              <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-amber-700/80 dark:text-amber-400/80">
                                ×{p.top_reasons[0].count}
                                {p.top_reasons.length > 1 ? ` +${p.top_reasons.length - 1}` : ''}
                              </span>
                            </div>
                          ) : (
                            <div className="mt-2.5 flex h-7 items-center justify-between gap-2 rounded-lg border border-zinc-200/60 bg-zinc-50/60 px-2.5 text-[11px] text-zinc-500 dark:border-zinc-800/70 dark:bg-zinc-900/40 dark:text-zinc-400">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span
                                  className={cn(
                                    'h-1.5 w-1.5 shrink-0 rounded-full',
                                    p.ok_total > 0 ? 'bg-emerald-500/80' : 'bg-zinc-400/60 dark:bg-zinc-600'
                                  )}
                                />
                                <span className="truncate">
                                  {p.ok_total > 0
                                    ? t('运行正常 · 近期无高频报错', 'Healthy · No recurring errors')
                                    : t('就绪待命 · 近期无高频报错', 'Ready · No recurring errors')}
                                </span>
                              </div>
                              {(p.metrics.success_rate !== null || p.metrics.avg_duration_s !== null) && (
                                <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-zinc-400 dark:text-zinc-500">
                                  {p.metrics.success_rate !== null ? `${p.metrics.success_rate}%` : ''}
                                  {p.metrics.success_rate !== null && p.metrics.avg_duration_s !== null ? ' · ' : ''}
                                  {p.metrics.avg_duration_s !== null ? `${p.metrics.avg_duration_s}s` : ''}
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        {/* 底部快捷操作栏：文件直达 + Key 资产直达 + 产出/配置抽屉 + 启动 */}
                        <div className="mt-3 flex items-center justify-between gap-1.5 border-t border-zinc-100 pt-2.5 text-[11px] text-zinc-500 dark:border-zinc-800/80 dark:text-zinc-400">
                          <div className="flex min-w-0 items-center gap-1">
                            {p.project_dir && (() => {
                              const pf = p.primary_file;
                              const isFile = Boolean(pf && !pf.is_dir);
                              const popOpen = filePopover?.project.project === p.project;
                              const targetRel = pf ? pf.rel : '';
                              const targetPath = pf?.path || p.project_dir;
                              return (
                                <div
                                  className={cn(
                                    'inline-flex h-[26px] shrink-0 items-center overflow-hidden rounded-md border text-[11px] font-medium transition-colors',
                                    popOpen
                                      ? 'border-blue-400 bg-blue-50/70 text-blue-700 dark:border-blue-500/60 dark:bg-blue-950/40 dark:text-blue-300'
                                      : 'border-zinc-200/80 bg-zinc-50/70 text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-300'
                                  )}
                                >
                                  <button
                                    type="button"
                                    data-fleet-file-direct={p.project}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleOpenProjectPath(
                                        p.project,
                                        targetRel,
                                        'reveal',
                                        pf?.rel || p.project
                                      );
                                    }}
                                    title={t(
                                      `直达本机位置：${targetPath}\n左键直接打开资源管理器并高亮选中`,
                                      `Local path: ${targetPath}\nClick to reveal in Explorer`
                                    )}
                                    className="inline-flex h-full items-center gap-1 px-1.5 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                                  >
                                    {isFile ? (
                                      <FileText className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                                    ) : (
                                      <FolderOpen className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                                    )}
                                    <span>{isFile ? t('文件', 'File') : t('目录', 'Dir')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    data-fleet-file-menu={p.project}
                                    aria-label={t(`展开 ${p.project} 全部本地文件`, `Expand local files for ${p.project}`)}
                                    aria-expanded={popOpen}
                                    onClick={(e) => openFilePopover(e, p)}
                                    title={t(
                                      `查看 ${p.project} 全部 .txt / 配置路径（定位 · 打开 · 复制）`,
                                      `View all .txt / config paths for ${p.project} (reveal · open · copy)`
                                    )}
                                    className="inline-flex h-full items-center border-l border-zinc-200/80 px-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-800 dark:border-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                                  >
                                    <ChevronDown
                                      className={cn(
                                        'h-3 w-3 transition-transform duration-150',
                                        popOpen && 'rotate-180 text-blue-500'
                                      )}
                                    />
                                  </button>
                                </div>
                              );
                            })()}
                            {p.valid_keys > 0 && onOpenKeysForProject && (
                              <button
                                type="button"
                                onClick={() => onOpenKeysForProject(p.project)}
                                title={t(
                                  `直达 Key 金库查看 ${p.project} 的 ${p.valid_keys} 条有效凭据`,
                                  `Open Key Vault for ${p.project} (${p.valid_keys} valid keys)`
                                )}
                                className="inline-flex h-[26px] shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-sky-200/90 bg-sky-50/70 px-1.5 text-[11px] font-medium text-sky-700 transition-colors hover:border-sky-300 hover:bg-sky-100/80 dark:border-sky-900/60 dark:bg-sky-950/35 dark:text-sky-300 dark:hover:bg-sky-900/50 cursor-pointer"
                              >
                                <KeyRound className="h-3 w-3 shrink-0" />
                                <span className="font-mono tabular-nums">
                                  {!isPro ? `${p.valid_keys} ↗` : `Key (${p.valid_keys}) ↗`}
                                </span>
                              </button>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            {!isPro && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 w-7 px-0!"
                                aria-label={t(`查看 ${p.project} 成号产出`, `View outputs for ${p.project}`)}
                                onClick={() => void openSubprojectDrawer(p.project, 'accounts')}
                                title={t('查看最新 20 条成号产出与失败日志', 'View latest 20 accounts and error logs')}
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              className={!isPro ? 'h-7 w-7 px-0!' : 'h-7 px-1.5 text-xs'}
                              aria-label={!isPro ? t(`编辑 ${p.project} 配置与队列`, `Edit config & queue for ${p.project}`) : undefined}
                              onClick={() => void openSubprojectDrawer(p.project, isPro ? 'accounts' : 'queue')}
                              title={
                                isPro
                                  ? t('查看最新成号产出与失败日志', 'View recent outputs & error logs')
                                  : t('编辑子工程 config.json 与待跑队列', 'Edit site config.json & email queue')
                              }
                            >
                              {isPro ? <Eye className="h-3.5 w-3.5" /> : <Settings2 className="h-3.5 w-3.5" />}
                              {isPro && <span>{t('产出', 'Logs')}</span>}
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              className="h-7 px-2 text-xs hover:border-zinc-400 dark:hover:border-zinc-600"
                              onClick={() => openLaunchModal(p.project)}
                            >
                              <Play className="h-3 w-3 text-emerald-500" />
                              <span>{t('启动', 'Run')}</span>
                            </Button>
                          </div>
                        </div>
                      </Card>
                    );
                  })}
                </div>
              )}

              {/* 底部可折叠已归档站点抽屉条 */}
              {archivedProjects.length > 0 && (
                <Card className="overflow-hidden border-dashed">
                  <div className="flex items-center justify-between px-3.5 py-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setShowArchived((v) => !v)}
                      className="inline-flex items-center gap-1.5 font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 cursor-pointer"
                    >
                      <ChevronRight
                        className={cn('h-3.5 w-3.5 transition-transform duration-200', showArchived && 'rotate-90')}
                      />
                      <Archive className="h-3.5 w-3.5" />
                      <span>{t(`已归档折叠 (${archivedProjects.length})`, `Archived (${archivedProjects.length})`)}</span>
                    </button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        updateWs((prev) => ({ ...prev, archived: [] }));
                        push(t('已全部还原至主舰队', 'Restored all to main fleet'), 'success');
                      }}
                    >
                      <ArchiveRestore className="h-3.5 w-3.5" />
                      <span>{t('全部还原', 'Restore All')}</span>
                    </Button>
                  </div>
                  <Collapsible open={showArchived}>
                    <div className="flex flex-wrap gap-2 border-t border-zinc-200/70 px-3.5 py-2.5 dark:border-zinc-800/80">
                      {archivedProjects.map((p) => (
                        <div
                          key={p.project}
                          onContextMenu={(e) => openSiteContextMenu(e, p)}
                          className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs dark:border-zinc-800 dark:bg-zinc-900/70"
                        >
                          <span className="font-mono text-zinc-700 dark:text-zinc-300">{p.project}</span>
                          <span className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                            {p.queue_count}/{p.ok_total}/{p.valid_keys}
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleArchiveSite(p.project)}
                            title={t('还原到主舰队', 'Restore to main fleet')}
                            className="text-sky-600 hover:underline dark:text-sky-400 cursor-pointer"
                          >
                            {t('还原', 'Restore')}
                          </button>
                        </div>
                      ))}
                    </div>
                  </Collapsible>
                </Card>
              )}
            </div>
          ) : (
            /* 紧凑列表视图：移动端自适应堆叠卡片防 375px 横向溢出，平板/桌面端独立滚动容器保证 sticky thead 真正吸顶 */
            <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
              {visibleProjects.length > 0 && (
                <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
                  {/* 手机竖屏紧凑堆叠列表（零横向溢出） */}
                  <div className="stream-scroller min-h-0 flex-1 divide-y divide-zinc-100 overflow-y-auto dark:divide-zinc-800/70 md:hidden">
                    {visibleProjects.map((p) => {
                      const runningJob = jobs.find((j) => j.project === p.project && j.status === 'running');
                      const extProc = externalProcs.find((e) => e.project === p.project);
                      const isPinned = pinnedSet.has(p.project);
                      const pTags = ws.tags[p.project] || [];
                      const pNote = ws.notes[p.project] || '';
                      return (
                        <div
                          key={p.project}
                          className={cn(
                            'space-y-2 px-3 py-2.5 text-xs',
                            isPinned && 'bg-amber-50/30 dark:bg-amber-950/15'
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-1 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => togglePinSite(p.project)}
                                aria-label={isPinned ? t('取消置顶', 'Unpin') : t('置顶', 'Pin')}
                                className={cn(
                                  'shrink-0 rounded p-1 cursor-pointer',
                                  isPinned ? 'text-amber-500' : 'text-zinc-400 dark:text-zinc-500'
                                )}
                              >
                                <Pin className={cn('h-3.5 w-3.5', isPinned && 'fill-current')} />
                              </button>
                              <span className="truncate font-mono font-semibold text-zinc-900 dark:text-zinc-100" title={p.project}>
                                {p.project}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              {runningJob && <Badge tone="blue" className="text-[10px]">{t('运行中', 'Running')}</Badge>}
                              {extProc && <Badge tone="amber" className="text-[10px]">{t('外部', 'Ext')}</Badge>}
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                onClick={() => void openSubprojectDrawer(p.project, isPro ? 'accounts' : 'queue')}
                              >
                                {isPro ? t('产出', 'Logs') : t('管控', 'Manage')}
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                className="h-7 px-2.5 text-xs"
                                onClick={() => openLaunchModal(p.project)}
                              >
                                <Play className="h-3 w-3 text-emerald-500" />
                                <span>{t('启动', 'Run')}</span>
                              </Button>
                              <button
                                type="button"
                                onClick={(e) => openSiteContextMenu(e, p)}
                                title={t('更多操作（文件 / 标签 / 归档）', 'More actions (files / tags / archive)')}
                                aria-label={t(`更多操作 ${p.project}`, `More actions for ${p.project}`)}
                                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                              >
                                <MoreHorizontal className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                          {(pTags.length > 0 || p.retriable_count > 0) && (
                            <div className="flex flex-wrap items-center gap-1 pl-6">
                              {pTags.map((tg) => (
                                <Badge key={tg} tone={tagTone(tg)} className="text-[10px]">
                                  {localizeSiteTag(tg, isEn)}
                                </Badge>
                              ))}
                              {p.retriable_count > 0 &&
                                (meta?.features.recycle ? (
                                  <button
                                    type="button"
                                    onClick={() => setTab('recycle')}
                                    title={t('点击前往失败回炉', 'Click to open Recycle')}
                                    className="inline-flex items-center gap-1 rounded-md border border-amber-300/80 bg-amber-500/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-amber-700 hover:bg-amber-500/20 dark:border-amber-700/60 dark:text-amber-300 cursor-pointer"
                                  >
                                    <span>{t('可回炉', 'Retry')}</span>
                                    <span>{p.retriable_count}</span>
                                  </button>
                                ) : (
                                  <Badge tone="amber" className="font-mono text-[10px] tabular-nums">
                                    {t('可回炉', 'Retry')} {p.retriable_count}
                                  </Badge>
                                ))}
                            </div>
                          )}
                          {pNote && (
                            <div className="truncate pl-6 text-[11px] text-zinc-500 dark:text-zinc-400" title={pNote}>
                              {pNote}
                            </div>
                          )}
                          <div className="grid grid-cols-4 gap-1.5 pl-6 font-mono text-[11px] tabular-nums">
                            <button
                              type="button"
                              onClick={() => void openSubprojectDrawer(p.project, isPro ? 'accounts' : 'queue')}
                              className="rounded border border-[var(--border-hairline)] bg-[var(--bg-mantle)]/60 px-1.5 py-1 text-left cursor-pointer"
                            >
                              <div className="text-[9.5px] text-[var(--text-muted)]">{t('队列', 'Q')}</div>
                              <div className="font-semibold text-[var(--text-primary)]">{p.queue_count}</div>
                            </button>
                            <button
                              type="button"
                              onClick={() => void openSubprojectDrawer(p.project, 'accounts')}
                              className="rounded border border-[var(--border-hairline)] bg-[var(--bg-mantle)]/60 px-1.5 py-1 text-left cursor-pointer"
                            >
                              <div className="text-[9.5px] text-[var(--text-muted)]">{t('成号', 'OK')}</div>
                              <div className="font-semibold text-emerald-600 dark:text-emerald-400">{p.ok_total}</div>
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenKeysForProject?.(p.project)}
                              className="rounded border border-[var(--border-hairline)] bg-[var(--bg-mantle)]/60 px-1.5 py-1 text-left cursor-pointer"
                            >
                              <div className="text-[9.5px] text-[var(--text-muted)]">Key</div>
                              <div className="font-semibold text-sky-600 dark:text-sky-400">{p.valid_keys}</div>
                            </button>
                            <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-mantle)]/60 px-1.5 py-1">
                              <div className="text-[9.5px] text-[var(--text-muted)]">{t('成功率', 'Rate')}</div>
                              <div className="font-semibold text-[var(--text-secondary)]">
                                {p.metrics.success_rate !== null ? `${p.metrics.success_rate}%` : '—'}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="stream-scroller hidden min-h-0 flex-1 overflow-x-auto overflow-y-auto md:block">
                    <table className="studio-table w-full min-w-[760px] table-fixed text-left text-xs">
                      <colgroup>
                        <col className="w-14" />
                        <col />
                        <col className="w-[74px]" />
                        <col className="w-[74px]" />
                        <col className="w-[88px]" />
                        <col className="w-[82px]" />
                        <col className="w-[82px]" />
                        <col className="w-[224px]" />
                      </colgroup>
                      <thead className="sticky top-0 z-10 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 text-zinc-500 backdrop-blur">
                        <tr>
                          <th className="whitespace-nowrap px-2.5 font-medium">{t('序/钉', 'Pin')}</th>
                          <th className="whitespace-nowrap px-2.5 font-medium">
                            <button
                              type="button"
                              onClick={() => toggleSiteTableSort('name')}
                              className={cn(
                                'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                                siteSort === 'name' && 'text-zinc-900 dark:text-zinc-100'
                              )}
                            >
                              <span>{t('站点 / 标签与备注', 'Site / Tags & Notes')}</span>
                              {renderSiteSortIcon('name')}
                            </button>
                          </th>
                          <th className="whitespace-nowrap px-2.5 text-right font-medium">
                            <button
                              type="button"
                              onClick={() => toggleSiteTableSort('queue')}
                              className={cn(
                                'ml-auto inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                                siteSort === 'queue' && 'text-zinc-900 dark:text-zinc-100'
                              )}
                            >
                              <span>{t('队列', 'Queue')}</span>
                              {renderSiteSortIcon('queue')}
                            </button>
                          </th>
                          <th className="whitespace-nowrap px-2.5 text-right font-medium">
                            <button
                              type="button"
                              onClick={() => toggleSiteTableSort('ok')}
                              className={cn(
                                'ml-auto inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                                siteSort === 'ok' && 'text-zinc-900 dark:text-zinc-100'
                              )}
                            >
                              <span>{t('成号', 'OK')}</span>
                              {renderSiteSortIcon('ok')}
                            </button>
                          </th>
                          <th className="whitespace-nowrap px-2.5 text-right font-medium">
                            <button
                              type="button"
                              onClick={() => toggleSiteTableSort('keys')}
                              className={cn(
                                'ml-auto inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                                siteSort === 'keys' && 'text-zinc-900 dark:text-zinc-100'
                              )}
                            >
                              <span>{t('有效 Key', 'Keys')}</span>
                              {renderSiteSortIcon('keys')}
                            </button>
                          </th>
                          <th className="whitespace-nowrap px-2.5 text-right font-medium">
                            <button
                              type="button"
                              onClick={() => toggleSiteTableSort('retriable')}
                              className={cn(
                                'ml-auto inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                                siteSort === 'retriable' && 'text-zinc-900 dark:text-zinc-100'
                              )}
                            >
                              <span>{t('可回炉', 'Retry')}</span>
                              {renderSiteSortIcon('retriable')}
                            </button>
                          </th>
                          <th className="whitespace-nowrap px-2.5 text-right font-medium">
                            <button
                              type="button"
                              onClick={() => toggleSiteTableSort('rate')}
                              className={cn(
                                'ml-auto inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                                siteSort === 'rate' && 'text-zinc-900 dark:text-zinc-100'
                              )}
                            >
                              <span>{t('成功率', 'Rate')}</span>
                              {renderSiteSortIcon('rate')}
                            </button>
                          </th>
                          <th className="whitespace-nowrap px-3 text-right font-medium">{t('快捷操作', 'Actions')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                        {visibleProjects.map((p) => {
                          const runningJob = jobs.find((j) => j.project === p.project && j.status === 'running');
                          const extProc = externalProcs.find((e) => e.project === p.project);
                          const isPinned = pinnedSet.has(p.project);
                          const pTags = ws.tags[p.project] || [];
                          const pNote = ws.notes[p.project] || '';
                          const isDragging = draggingSite === p.project;
                          const isDragOver = dragOverSite === p.project && draggingSite && draggingSite !== p.project;
                          return (
                            <tr
                              key={p.project}
                              data-fleet-drag-item
                              onDragOver={(e) => {
                                e.preventDefault();
                                if (dragOverSite !== p.project) setDragOverSite(p.project);
                              }}
                              onDragLeave={() => {
                                if (dragOverSite === p.project) setDragOverSite(null);
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                const from = draggingSite || e.dataTransfer.getData('text/plain');
                                setDraggingSite(null);
                                setDragOverSite(null);
                                handleDropReorder(from, p.project);
                              }}
                              onContextMenu={(e) => openSiteContextMenu(e, p)}
                              className={cn(
                                'group transition-colors hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40',
                                isPinned && 'bg-amber-50/30 dark:bg-amber-950/15',
                                isDragging && 'opacity-40',
                                isDragOver && 'ring-2 ring-inset ring-sky-500/60'
                              )}
                            >
                              <td className="whitespace-nowrap px-2.5">
                                <div className="inline-flex items-center gap-1">
                                  <span
                                    draggable
                                    onDragStart={(e) => {
                                      setDraggingSite(p.project);
                                      e.dataTransfer.effectAllowed = 'move';
                                      e.dataTransfer.setData('text/plain', p.project);
                                      const rowEl = e.currentTarget.closest('[data-fleet-drag-item]');
                                      if (rowEl) e.dataTransfer.setDragImage(rowEl, 24, 18);
                                    }}
                                    onDragEnd={() => {
                                      setDraggingSite(null);
                                      setDragOverSite(null);
                                    }}
                                    title={t('拖拽排序（可拖入或拖出置顶区）', 'Drag to reorder')}
                                    className="text-zinc-300 group-hover:text-zinc-500 dark:text-zinc-700 cursor-grab active:cursor-grabbing"
                                  >
                                    <GripVertical className="h-3.5 w-3.5" />
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => togglePinSite(p.project)}
                                    title={isPinned ? t('取消置顶', 'Unpin') : t('置顶', 'Pin')}
                                    className={cn(
                                      'rounded p-0.5 cursor-pointer',
                                      isPinned ? 'text-amber-500' : 'text-zinc-300 hover:text-amber-500 dark:text-zinc-600'
                                    )}
                                  >
                                    <Pin className={cn('h-3.5 w-3.5', isPinned && 'fill-current')} />
                                  </button>
                                </div>
                              </td>
                              <td className="px-2.5">
                                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                  <span className="truncate font-mono font-semibold text-zinc-900 dark:text-zinc-100" title={p.project}>{p.project}</span>
                                  {runningJob && <Badge tone="blue" className="text-[10px]">{t('运行中', 'Running')}</Badge>}
                                  {extProc && <Badge tone="amber" className="text-[10px]">{t('外部终端', 'External')}</Badge>}
                                  {pTags.map((tg) => (
                                    <Badge key={tg} tone={tagTone(tg)} className="text-[10px]">
                                      {localizeSiteTag(tg, isEn)}
                                    </Badge>
                                  ))}
                                  {pNote && (
                                    <span className="truncate text-[10.5px] text-zinc-500 dark:text-zinc-400" title={pNote}>· {pNote}</span>
                                  )}
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-2.5 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                                <button type="button" onClick={() => void openSubprojectDrawer(p.project, isPro ? 'accounts' : 'queue')} className="hover:underline cursor-pointer">
                                  {p.queue_count}
                                </button>
                              </td>
                              <td className="whitespace-nowrap px-2.5 text-right font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                                <button type="button" onClick={() => void openSubprojectDrawer(p.project, 'accounts')} className="hover:underline cursor-pointer">
                                  {p.ok_total}
                                </button>
                              </td>
                              <td className="whitespace-nowrap px-2.5 text-right font-mono tabular-nums font-semibold text-sky-600 dark:text-sky-400">
                                <button type="button" onClick={() => onOpenKeysForProject?.(p.project)} className="hover:underline cursor-pointer">
                                  {p.valid_keys}
                                </button>
                              </td>
                              <td className="whitespace-nowrap px-2.5 text-right font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400">
                                {meta?.features.recycle && p.retriable_count > 0 ? (
                                  <button
                                    type="button"
                                    onClick={() => setTab('recycle')}
                                    title={t('点击前往失败回炉', 'Click to open Recycle')}
                                    className="hover:underline cursor-pointer"
                                  >
                                    {p.retriable_count}
                                  </button>
                                ) : (
                                  p.retriable_count
                                )}
                              </td>
                              <td className="whitespace-nowrap px-2.5 text-right font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                                {p.metrics.success_rate !== null ? `${p.metrics.success_rate}%` : '—'}
                              </td>
                              <td className="whitespace-nowrap px-3 text-right">
                                <div className="inline-flex items-center gap-1">
                                  {p.project_dir && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleOpenProjectPath(
                                          p.project,
                                          p.primary_file?.rel || '',
                                          'reveal',
                                          p.primary_file?.rel || p.project
                                        )
                                      }
                                      title={t(
                                        `在资源管理器中定位：${p.primary_file?.path || p.project_dir}`,
                                        `Reveal in Explorer: ${p.primary_file?.path || p.project_dir}`
                                      )}
                                      aria-label={t(`打开 ${p.project} 本地位置`, `Open local folder for ${p.project}`)}
                                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                                    >
                                      <FolderOpen className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => openMetaEditor(p.project)}
                                    title={t('标签与备注', 'Tags & Notes')}
                                    aria-label={t(`编辑 ${p.project} 标签与备注`, `Edit tags & notes for ${p.project}`)}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                                  >
                                    <Tag className="h-3.5 w-3.5" />
                                  </button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 px-2 text-xs"
                                    onClick={() => void openSubprojectDrawer(p.project, isPro ? 'accounts' : 'queue')}
                                    title={
                                      isPro
                                        ? t('查看产出与失败日志', 'View outputs & error logs')
                                        : t('管控产出、待跑队列与配置', 'Manage outputs, queue & config')
                                    }
                                  >
                                    {isPro ? <Eye className="h-3.5 w-3.5" /> : <Settings2 className="h-3.5 w-3.5" />}
                                    <span>{isPro ? t('产出', 'Logs') : t('管控', 'Manage')}</span>
                                  </Button>
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    className="h-7 px-2.5 text-xs hover:border-zinc-400 dark:hover:border-zinc-600"
                                    onClick={() => openLaunchModal(p.project)}
                                  >
                                    <Play className="h-3 w-3 text-emerald-500" />
                                    <span>{t('启动', 'Run')}</span>
                                  </Button>
                                  <button
                                    type="button"
                                    onClick={(e) => openSiteContextMenu(e, p)}
                                    title={t('更多操作（文件 / 标签 / 归档）', 'More actions (files / tags / archive)')}
                                    className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                                  >
                                    <MoreHorizontal className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}

              {archivedProjects.length > 0 && (
                <Card className="shrink-0 overflow-hidden border-dashed">
                  <div className="flex items-center justify-between px-3.5 py-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setShowArchived((v) => !v)}
                      className="inline-flex items-center gap-1.5 font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 cursor-pointer"
                    >
                      <ChevronRight
                        className={cn('h-3.5 w-3.5 transition-transform duration-200', showArchived && 'rotate-90')}
                      />
                      <Archive className="h-3.5 w-3.5" />
                      <span>{t(`已归档折叠 (${archivedProjects.length})`, `Archived (${archivedProjects.length})`)}</span>
                    </button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        updateWs((prev) => ({ ...prev, archived: [] }));
                        push(t('已全部还原至主舰队', 'Restored all to main fleet'), 'success');
                      }}
                    >
                      <ArchiveRestore className="h-3.5 w-3.5" />
                      <span>{t('全部还原', 'Restore All')}</span>
                    </Button>
                  </div>
                  <Collapsible open={showArchived}>
                    <div className="stream-scroller flex max-h-28 flex-wrap gap-2 overflow-y-auto border-t border-zinc-200/70 px-3.5 py-2.5 dark:border-zinc-800/80">
                      {archivedProjects.map((p) => (
                        <div
                          key={p.project}
                          onContextMenu={(e) => openSiteContextMenu(e, p)}
                          className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs dark:border-zinc-800 dark:bg-zinc-900/70"
                        >
                          <span className="font-mono text-zinc-700 dark:text-zinc-300">{p.project}</span>
                          <span className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                            {p.queue_count}/{p.ok_total}/{p.valid_keys}
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleArchiveSite(p.project)}
                            title={t('还原到主舰队', 'Restore to main fleet')}
                            className="text-sky-600 hover:underline dark:text-sky-400 cursor-pointer"
                          >
                            {t('还原', 'Restore')}
                          </button>
                        </div>
                      ))}
                    </div>
                  </Collapsible>
                </Card>
              )}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: SSE 实时日志与持久化历史日志终端 */}
      {tab === 'logs' && (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto lg:grid-cols-4 lg:overflow-hidden">
          <Card className="flex max-h-52 min-h-0 flex-col overflow-hidden p-3 lg:col-span-1 lg:max-h-none">
            <div className="mb-2 shrink-0 px-1 text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              {t('任务历史与实时进程', 'Jobs & Live Processes')}
            </div>
            {jobs.length === 0 ? (
              <div className="flex flex-1 items-center justify-center text-xs text-zinc-500 dark:text-zinc-400">
                {t('暂无任务记录', 'No jobs yet')}
              </div>
            ) : (
              <div className="stream-scroller min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
                {jobs.map((j) => (
                  <div
                    key={j.id}
                    onClick={() => setActiveJobId(j.id)}
                    className={cn(
                      'flex items-center justify-between rounded-lg border px-2.5 py-2 text-xs transition-colors cursor-pointer',
                      activeJobId === j.id
                        ? 'border-zinc-900/20 bg-zinc-900/[0.06] text-zinc-950 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-50'
                        : 'border-zinc-200/80 hover:bg-zinc-50 dark:border-zinc-800/80 dark:hover:bg-zinc-800/50'
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <StatusDot status={j.status} />
                        <span className="truncate font-mono font-medium">{j.project}</span>
                        {j.persisted && <span className="rounded bg-zinc-500/20 px-1 text-[9px]">{t('历史', 'Past')}</span>}
                      </div>
                      <div className="mt-0.5 text-[10px] opacity-70">
                        PID {j.pid || '-'} · -n {j.count} · -c {j.concurrency}
                      </div>
                    </div>
                    {j.status === 'running' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleStopJob(j.id);
                        }}
                        title={t('停止并回收进程树', 'Stop & terminate process tree')}
                        className="rounded p-1 text-rose-400 hover:bg-rose-500/20 cursor-pointer"
                      >
                        <Square className="h-3.5 w-3.5 fill-current" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="flex min-h-[320px] flex-col overflow-hidden lg:col-span-3 lg:min-h-0">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-2 dark:border-zinc-800">
              <div className="flex min-w-0 items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-200">
                <Terminal className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 truncate font-mono" title={activeJobId || ''}>
                  {activeJobId || t('未选择任务', 'No job selected')}
                </span>
                {activeJobObj?.persisted && (
                  <Badge tone="neutral" className="shrink-0">
                    {t('持久化历史日志', 'Persisted Log')}
                  </Badge>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <SearchInput
                  value={logQuery}
                  onChange={setLogQuery}
                  placeholder={t('过滤日志关键词…', 'Filter log lines…')}
                  className="w-40"
                  size="sm"
                />
                <SelectMenu
                  size="sm"
                  value={logFilter}
                  onChange={(v) => setLogFilter(v as typeof logFilter)}
                  options={[
                    { value: 'all', label: t('全部级别', 'All Levels') },
                    { value: 'ok', label: t('仅成功 [OK]', 'OK Only') },
                    { value: 'warn', label: t('仅警告 [WARN]', 'WARN Only') },
                    { value: 'error', label: t('仅报错 [ERROR]', 'ERROR Only') },
                  ]}
                />
                <Button
                  variant={autoScroll ? 'secondary' : 'ghost'}
                  size="sm"
                  onClick={() => setAutoScroll((v) => !v)}
                  title={
                    autoScroll
                      ? t('已开启自动滚底（向上滚动会自动暂停）', 'Auto-scroll enabled (scrolling up pauses)')
                      : t('已暂停自动滚底（点击恢复跟随）', 'Auto-scroll paused (click to follow)')
                  }
                >
                  <ArrowDownToLine className="h-3.5 w-3.5" />
                  <span>{autoScroll ? t('跟随', 'Follow') : t('暂停', 'Paused')}</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!filteredLogs.length}
                  onClick={() => void handleCopyLogs()}
                  title={t('复制当前筛选日志', 'Copy filtered logs')}
                >
                  <Copy className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!filteredLogs.length}
                  onClick={handleDownloadLogs}
                  title={t('下载 .log 文件', 'Download .log file')}
                >
                  <Download className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!activeJobId}
                  onClick={() => setLogReloadTick((tk) => tk + 1)}
                  title={t('重新拉取完整日志', 'Reload full log')}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!logs.length}
                  onClick={() => setLogs([])}
                  title={t('清空当前日志视图', 'Clear log view')}
                >
                  <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                </Button>
              </div>
            </div>

            <div
              ref={logContainerRef}
              onScroll={handleLogScroll}
              className="stream-scroller min-h-0 flex-1 overflow-y-auto bg-zinc-950 p-3.5 font-mono text-xs leading-5 text-zinc-200"
            >
              {filteredLogs.length === 0 ? (
                <div className="text-zinc-500">
                  {t(
                    '等待任务日志流推送或点击左侧历史任务查看持久化日志…',
                    'Waiting for live log stream, or select a past job on the left…'
                  )}
                </div>
              ) : (
                filteredLogs.map((l, idx) => (
                  <div
                    key={idx}
                    className={cn(
                      'whitespace-pre-wrap break-all',
                      l.level === 'error' && 'text-rose-400',
                      l.level === 'warn' && 'text-amber-300',
                      l.level === 'ok' && 'text-emerald-400'
                    )}
                  >
                    {l.ts && <span className="mr-2 select-none text-zinc-400">{l.ts}</span>}
                    {l.text}
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      )}

      {/* Tab 3: 失败分诊与软失败回炉 */}
      {tab === 'recycle' && meta?.features.recycle && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <RecyclePage refreshTick={refreshTick} />
        </div>
      )}

      {/* Tab 4: 黑匣子截图画廊 */}
      {tab === 'blackbox' && (
        <div className="stream-scroller min-h-0 flex-1 overflow-y-auto pr-1">
          {filteredSnaps.length === 0 ? (
            <div className="flex h-full items-center justify-center">
              <EmptyState
                icon={<Camera className="h-4 w-4" />}
                title={t('暂无黑匣子故障截图', 'No blackbox snapshots yet')}
                description={t(
                  '当站点任务执行失败时，会自动保存脱敏现场截图、上下文 JSON 与 HTML 切片至 results/errors/。',
                  'When a site run fails, sanitized screenshots, context JSON, and HTML excerpts are saved to results/errors/.'
                )}
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredSnaps.map((s) => (
                <Card key={`${s.project}-${s.dir}`} className="overflow-hidden">
                  <button
                    type="button"
                    onClick={() => void openBlackbox(s)}
                    className="block w-full overflow-hidden border-b border-zinc-200/70 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950 cursor-pointer"
                  >
                    <AuthedImage
                      src={s.screenshot_url}
                      alt={s.dir}
                      loading="lazy"
                      className="h-40 w-full object-cover object-top transition-transform hover:scale-[1.02]"
                    />
                  </button>
                  <div className="p-3">
                    <div className="flex items-center justify-between gap-2">
                      <Badge tone="neutral">{s.project}</Badge>
                      <span className="truncate font-mono text-[10px] text-zinc-500 dark:text-zinc-400">{s.dir}</span>
                    </div>
                    <p className="mt-1.5 line-clamp-2 min-h-[32px] text-xs text-zinc-600 dark:text-zinc-300">
                      {s.reason || t('未记录具体错误原因', 'No error reason recorded')}
                    </p>
                    <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-zinc-100 pt-2 dark:border-zinc-800/80">
                      <button
                        type="button"
                        onClick={() => void openBlackbox(s)}
                        className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 cursor-pointer"
                      >
                        {t('看详情 JSON', 'Inspect JSON')}
                      </button>
                      {onSendToAgentAutofix && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => triggerBlackboxAutofix(s)}
                          className="h-7 px-2 text-[11px]"
                        >
                          <Bot className="h-3 w-3 text-violet-500" />
                          <span>{t('交给 AI 自动修复', 'Fix with AI')}</span>
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 5: PRO 无人值守定时与水位补货调度器 */}
      {tab === 'scheduler' && meta?.features.scheduler && (
        <div className="stream-scroller min-h-0 flex-1 overflow-y-auto pr-1">
          {schedules.length === 0 ? (
            <div className="flex h-full items-center justify-center">
              <EmptyState
                icon={<Clock className="h-4 w-4" />}
                title={t('暂无无人值守调度策略', 'No scheduled policies yet')}
                description={t(
                  '支持定时轮询与 Key 水位线自动补货，后台每 15 秒静默巡检并持久化落盘。',
                  'Supports interval schedules and key watermark auto-refill, polled every 15s and persisted to disk.'
                )}
                action={
                  <Button variant="primary" size="sm" onClick={() => setSchOpen(true)}>
                    {t('立即新建策略', 'Create Policy')}
                  </Button>
                }
              />
            </div>
          ) : (
            <div className="space-y-2.5">
              {schedules.map((s) => (
                <Card key={s.id} className="flex flex-wrap items-center justify-between gap-3 p-3.5">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-zinc-950 dark:text-zinc-50">{s.site}</span>
                      <Badge tone={s.enabled ? 'emerald' : 'neutral'}>
                        {s.enabled ? t('调度运行中', 'Active') : t('已暂停', 'Paused')}
                      </Badge>
                      <Badge tone={s.mode === 'watermark' ? 'violet' : 'blue'}>
                        {s.mode === 'watermark'
                          ? t(
                              `水位补货：当前 ${s.current_keys ?? 0} / 目标 ${s.target_keys} Keys`,
                              `Watermark: ${s.current_keys ?? 0} / ${s.target_keys} Keys`
                            )
                          : t(`定时周期：每 ${s.interval_minutes} 分钟`, `Interval: every ${s.interval_minutes}m`)}
                      </Badge>
                      <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                        {t(`单次 -n ${s.count} · -c ${s.concurrency}`, `Batch -n ${s.count} · -c ${s.concurrency}`)}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      {t(
                        `累计触发 ${s.runs_total ?? 0} 次 · 上次执行：${s.last_run_at || '尚未触发'} (${s.last_status || 'idle'})`,
                        `${s.runs_total ?? 0} runs · Last run: ${s.last_run_at || 'Never'} (${s.last_status || 'idle'})`
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button variant="secondary" size="sm" onClick={() => void handleRunScheduleNow(s.id)}>
                      <Play className="h-3 w-3" />
                      <span>{t('立即触发', 'Run Now')}</span>
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => void handleToggleSchedule(s.id)}>
                      {s.enabled ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                      <span>{s.enabled ? t('暂停', 'Pause') : t('启用', 'Enable')}</span>
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => void handleDeleteSchedule(s)}>
                      <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* PRO 新建调度策略弹窗 */}
      <Modal
        open={schOpen}
        onClose={() => setSchOpen(false)}
        title={t('新建无人值守调度策略', 'New Unattended Schedule')}
        subtitle={t(
          '自动防重入：同一站点已有任务在跑时自动跳过，绝不重复撞车。',
          'Re-entry safe: skips automatically if a job for this site is already running.'
        )}
        footer={
          <>
            <Button variant="secondary" onClick={() => setSchOpen(false)}>{t('取消', 'Cancel')}</Button>
            <Button variant="primary" disabled={schBusy || !schSite} onClick={handleCreateSchedule}>
              <span>{schBusy ? t('保存中…', 'Saving…') : t('创建并启用', 'Create & Enable')}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="font-medium">{t('目标站点适配器', 'Target Site Adapter')}</label>
              <SelectMenu
                value={schSite}
                onChange={setSchSite}
                className="w-full"
                options={projects.map((p) => ({ value: p.project, label: p.project }))}
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">{t('调度模式', 'Schedule Mode')}</label>
              <SelectMenu
                value={schMode}
                onChange={(v) => setSchMode(v as 'interval' | 'watermark')}
                className="w-full"
                options={[
                  { value: 'watermark', label: t('Key 水位自动补货 (watermark)', 'Key Watermark Auto-Refill') },
                  { value: 'interval', label: t('固定周期定时跑 (interval)', 'Fixed Interval') },
                ]}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            {schMode === 'watermark' ? (
              <div className="space-y-1">
                <label className="font-medium">{t('目标有效 Key 水位', 'Target Valid Keys')}</label>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={schTargetKeysInput}
                  onChange={(e) => setSchTargetKeysInput(e.target.value)}
                  onBlur={() => setSchTargetKeysInput(String(clampInt(schTargetKeysInput, 1, 1000, 20)))}
                  className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 focus:border-zinc-400 focus:outline-none dark:border-zinc-700"
                />
              </div>
            ) : (
              <div className="space-y-1">
                <label className="font-medium">{t('间隔分钟 (5–1440)', 'Interval Min (5–1440)')}</label>
                <input
                  type="number"
                  min={5}
                  max={1440}
                  value={schIntervalInput}
                  onChange={(e) => setSchIntervalInput(e.target.value)}
                  onBlur={() => setSchIntervalInput(String(clampInt(schIntervalInput, 5, 1440, 60)))}
                  className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 focus:border-zinc-400 focus:outline-none dark:border-zinc-700"
                />
              </div>
            )}
            <div className="space-y-1">
              <label className="font-medium">{t('单次号数 (-n)', 'Batch Count (-n)')}</label>
              <input
                type="number"
                min={1}
                max={100}
                value={schCountInput}
                onChange={(e) => setSchCountInput(e.target.value)}
                onBlur={() => setSchCountInput(String(clampInt(schCountInput, 1, 100, 3)))}
                className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 focus:border-zinc-400 focus:outline-none dark:border-zinc-700"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">{t('并发数 (-c)', 'Concurrency (-c)')}</label>
              <input
                type="number"
                min={1}
                max={8}
                value={schConcInput}
                onChange={(e) => setSchConcInput(e.target.value)}
                onBlur={() => setSchConcInput(String(clampInt(schConcInput, 1, 8, 1)))}
                className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 focus:border-zinc-400 focus:outline-none dark:border-zinc-700"
              />
            </div>
          </div>
        </div>
      </Modal>

      {/* 启动任务弹窗 */}
      <Modal
        open={Boolean(startTarget)}
        onClose={() => setStartTarget(null)}
        title={t(`启动注册任务 · ${startTarget || ''}`, `Launch Job · ${startTarget || ''}`)}
        subtitle={
          isMother
            ? t(
                '默认采用单并发串行执行；母港支持「页内受控」与「独立桌面终端」双模式切换。',
                'Defaults to single-thread execution. Supports Managed SSE logs or standalone Desktop Terminal.'
              )
            : t(
                '默认采用单并发串行执行；实时日志将通过 SSE 流式推送到下方终端。',
                'Defaults to single-thread execution; live logs stream via SSE to the terminal tab.'
              )
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setStartTarget(null)}>{t('取消', 'Cancel')}</Button>
            <Button
              variant="primary"
              disabled={starting}
              onClick={() => void handleStartJob(isMother && launchMode === 'desktop')}
            >
              {isMother && launchMode === 'desktop' ? (
                <Monitor className="h-3.5 w-3.5" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              <span>
                {starting
                  ? t('启动中…', 'Starting…')
                  : isMother && launchMode === 'desktop'
                    ? t('弹出独立桌面终端启动', 'Launch Desktop Terminal')
                    : t('后台受控启动', 'Start Managed Job')}
              </span>
            </Button>
          </>
        }
      >
        <div className="space-y-4 text-xs">
          {isMother && (
            <div className="space-y-1.5">
              <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('运行承载方式', 'Execution Mode')}</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setLaunchMode('managed');
                    try {
                      localStorage.setItem('ar_studio_launch_mode_v1', 'managed');
                    } catch {
                      // ignore
                    }
                  }}
                  className={cn(
                    'rounded-xl border p-2.5 text-left transition-all cursor-pointer',
                    launchMode === 'managed'
                      ? 'border-zinc-900 bg-zinc-900/5 ring-1 ring-zinc-900/15 dark:border-zinc-300 dark:bg-zinc-800/70 dark:ring-white/10'
                      : 'border-zinc-200 hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700'
                  )}
                >
                  <div className="flex items-center gap-1.5 font-semibold text-zinc-900 dark:text-zinc-100">
                    <Terminal className="h-3.5 w-3.5 text-sky-500" />
                    <span>{t('托管模式（页内实时日志）', 'Managed (In-App SSE Logs)')}</span>
                  </div>
                  <p className="mt-1 text-[10.5px] leading-4 text-zinc-500 dark:text-zinc-400">
                    {t(
                      '日志直连页内 SSE 终端，适合单号试跑与实时排错。',
                      'Streams logs to the built-in SSE viewer; ideal for trial runs and debugging.'
                    )}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLaunchMode('desktop');
                    try {
                      localStorage.setItem('ar_studio_launch_mode_v1', 'desktop');
                    } catch {
                      // ignore
                    }
                  }}
                  className={cn(
                    'rounded-xl border p-2.5 text-left transition-all cursor-pointer',
                    launchMode === 'desktop'
                      ? 'border-amber-500 bg-amber-50/70 ring-1 ring-amber-500/25 dark:border-amber-400 dark:bg-amber-950/35'
                      : 'border-zinc-200 hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700'
                  )}
                >
                  <div className="flex items-center gap-1.5 font-semibold text-zinc-900 dark:text-zinc-100">
                    <Monitor className="h-3.5 w-3.5 text-amber-500" />
                    <span>{t('独立桌面终端（关网页续跑）', 'External Terminal (Detached)')}</span>
                  </div>
                  <p className="mt-1 text-[10.5px] leading-4 text-zinc-500 dark:text-zinc-400">
                    {t(
                      '通过 WMI 弹出独立终端窗，关控制台不断线，首页看门狗实时盯盘。',
                      'Spawns an independent OS terminal via WMI that survives closing the console.'
                    )}
                  </p>
                </button>
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('目标运行号数 (-n)', 'Target Count (-n)')}</label>
              <input
                type="number"
                min={1}
                max={500}
                value={runCountInput}
                onChange={(e) => setRunCountInput(e.target.value)}
                onBlur={() => setRunCountInput(String(clampInt(runCountInput, 1, 500, 1)))}
                className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 text-sm focus:border-zinc-400 focus:outline-none dark:border-zinc-700"
              />
            </div>

            <div className="space-y-1.5">
              <label className="font-medium text-zinc-700 dark:text-zinc-300">
                {t('并发数 (-c)', 'Concurrency (-c)')}
                {singleThreadOnly ? t(' · 开源版锁定单线程', ' · Single-thread in Community') : ''}
              </label>
              <input
                type="number"
                min={1}
                max={singleThreadOnly ? 1 : 8}
                disabled={singleThreadOnly || !allowMulti}
                value={!singleThreadOnly && allowMulti ? runConcurrencyInput : '1'}
                onChange={(e) => setRunConcurrencyInput(e.target.value)}
                onBlur={() => setRunConcurrencyInput(String(clampInt(runConcurrencyInput, 1, singleThreadOnly ? 1 : 8, 1)))}
                className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 text-sm focus:border-zinc-400 focus:outline-none disabled:opacity-50 dark:border-zinc-700"
              />
            </div>
          </div>

          {!singleThreadOnly && (
          <div
            onClick={() => {
              const next = !allowMulti;
              setAllowMulti(next);
              if (!next) setRunConcurrencyInput('1');
            }}
            className="flex items-start gap-2.5 rounded-lg border border-amber-200/80 bg-amber-50/70 p-3 dark:border-amber-900/50 dark:bg-amber-950/30 cursor-pointer"
          >
            <div onClick={(e) => e.stopPropagation()} className="mt-0.5">
              <Checkbox
                checked={allowMulti}
                onChange={(checked) => {
                  setAllowMulti(checked);
                  if (!checked) setRunConcurrencyInput('1');
                }}
                ariaLabel={t('显式解锁多并发', 'Unlock multi-concurrency')}
              />
            </div>
            <div className="text-amber-800 dark:text-amber-200">
              <div className="flex items-center gap-1 font-medium">
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>
                  {t(
                    '我已验证单并发连续跑通，显式解锁多并发 (-c > 1)',
                    'I verified single-thread runs and explicitly unlock concurrency (-c > 1)'
                  )}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] opacity-80">
                {t(
                  '未勾选时强制使用单并发 (-c 1)，防止代理撞车或风控连败。',
                  'Locked to -c 1 unless checked to avoid proxy collisions or rate-limit cascades.'
                )}
              </div>
            </div>
          </div>
          )}

          {isPro ? (
            <div className="space-y-1.5">
              <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('浏览器窗口模式', 'Browser Mode')}</label>
              <SelectMenu
                value={runHeadfulMode}
                onChange={(v) => setRunHeadfulMode(v as 'auto' | 'true' | 'false')}
                className="w-full"
                options={[
                  { value: 'auto', label: t('跟随 config.json 默认设置', 'Follow config.json default') },
                  { value: 'true', label: t('有头可见窗口运行 (--headful)', 'Visible Browser (--headful)') },
                  { value: 'false', label: t('静默无头运行 (Headless)', 'Headless') },
                ]}
              />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('代理模式覆盖（可选）', 'Proxy Mode Override (optional)')}</label>
                <SelectMenu
                  value={runProxyMode}
                  onChange={setRunProxyMode}
                  className="w-full"
                  options={[
                    { value: '', label: t('跟随子工程 config.json', 'Follow site config.json') },
                    { value: 'pool', label: t('Easy-Proxies 代理池 (pool)', 'Easy-Proxies Pool (pool)') },
                    { value: 'resin', label: t('住宅节点优先 (resin)', 'Residential Priority (resin)') },
                    { value: 'direct', label: t('直连 (direct)', 'Direct Connection (direct)') },
                  ]}
                />
              </div>
              <div className="flex flex-wrap gap-4">
                <Checkbox checked={runDry} onChange={setRunDry} label={t('Dry-Run 演练模式', 'Dry-Run Mode')} />
                <Checkbox checked={runSemiAuto} onChange={setRunSemiAuto} label={t('半自动接管 (--semi-auto)', 'Semi-Auto (--semi-auto)')} />
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* 母港守护补货弹窗 (--daemon) */}
      <Modal
        open={daemonOpen}
        onClose={() => setDaemonOpen(false)}
        title={t('启动自动补货守护任务 (--daemon)', 'Start Auto-Refill Daemon (--daemon)')}
        subtitle={t(
          '周期性巡检目标站点有效 Key 存量，低于水位线时自动调度补号，日志直连下方 SSE 终端。',
          'Periodically checks valid key inventory and auto-refills below target watermark; logs stream via SSE.'
        )}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDaemonOpen(false)}>{t('取消', 'Cancel')}</Button>
            <Button variant="primary" disabled={daemonBusy || !daemonSite} onClick={handleStartDaemon}>
              <Play className="h-3.5 w-3.5" />
              <span>{daemonBusy ? t('启动中…', 'Starting…') : t('启动守护进程', 'Start Daemon')}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="space-y-1">
            <label className="font-medium">{t('监控站点工程', 'Monitored Site Project')}</label>
            <SelectMenu
              value={daemonSite}
              onChange={setDaemonSite}
              className="w-full"
              options={projects.map((p) => ({ value: p.project, label: p.project }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="font-medium">{t('目标有效 Key 水位', 'Target Valid Keys')}</label>
              <input
                type="number"
                min={1}
                max={500}
                value={daemonTargetKeysInput}
                onChange={(e) => setDaemonTargetKeysInput(e.target.value)}
                onBlur={() => setDaemonTargetKeysInput(String(clampInt(daemonTargetKeysInput, 1, 500, 20)))}
                className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 focus:border-zinc-400 focus:outline-none dark:border-zinc-700"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium">{t('巡检间隔（秒）', 'Poll Interval (sec)')}</label>
              <input
                type="number"
                min={30}
                max={86400}
                value={daemonIntervalInput}
                onChange={(e) => setDaemonIntervalInput(e.target.value)}
                onBlur={() => setDaemonIntervalInput(String(clampInt(daemonIntervalInput, 30, 86400, 300)))}
                className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 focus:border-zinc-400 focus:outline-none dark:border-zinc-700"
              />
            </div>
          </div>
        </div>
      </Modal>

      {/* 子工程 / 站点深挖抽屉（成号动态 / 失败日志 / 母港队列与配置 + 脏保护 + JSON 实时校验） */}
      <Drawer
        open={Boolean(cfgProject)}
        onClose={() => void handleCloseDrawer()}
        title={t(`站点深挖与管控 · ${cfgProject || ''}`, `Site Inspector · ${cfgProject || ''}`)}
        subtitle={
          isPro
            ? t('查看该站点最新 20 条成功产出与失败日志明细。', 'Inspect the latest 20 successful outputs and error logs.')
            : t(
                '查看最新成号与失败日志，并支持在线编辑 accounts.txt、config.json（Ctrl+S 快捷保存）或同步母港预设。',
                'Inspect recent outputs and errors, edit accounts.txt or config.json (Ctrl+S), or sync presets.'
              )
        }
        footer={
          !isPro ? (
            <>
              <Button variant="secondary" disabled={cfgSaving || drawerTesting} onClick={() => void handleDrawerQuickTrialRun()}>
                <Play className="h-3.5 w-3.5 text-emerald-500" />
                <span>{drawerTesting ? t('启动中…', 'Starting…') : t('试跑 1 号', 'Trial Run (1)')}</span>
              </Button>
              {cfgTab === 'config' && (
                <Button variant="secondary" disabled={cfgSaving} onClick={handleSyncPresets}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{t('同步预设', 'Sync Presets')}</span>
                </Button>
              )}
              {(cfgTab === 'queue' || cfgTab === 'config') && (
                <Button
                  variant="primary"
                  disabled={
                    cfgSaving ||
                    cfgLoading ||
                    queueFullLoading ||
                    (cfgTab === 'config' && (Boolean(cfgJsonError) || !isCfgDirty)) ||
                    (cfgTab === 'queue' && (!isQueueDirty || queueTruncated))
                  }
                  onClick={cfgTab === 'queue' ? handleSaveSubprojectQueue : handleSaveSubprojectConfig}
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>
                    {cfgSaving
                      ? t('保存中…', 'Saving…')
                      : cfgTab === 'queue'
                        ? t('保存待跑队列', 'Save Queue')
                        : t('保存 config.json', 'Save config.json')}
                  </span>
                </Button>
              )}
            </>
          ) : undefined
        }
      >
        <div className="space-y-3 text-xs">
          {cfgActivity && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-200/80 bg-zinc-50/70 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900/50">
              <Badge tone="emerald">{t(`成号 ${cfgActivity.ok_total}`, `OK ${cfgActivity.ok_total}`)}</Badge>
              <Badge tone="blue">{t(`有效 Key ${cfgActivity.valid_keys}`, `Keys ${cfgActivity.valid_keys}`)}</Badge>
              <Badge tone={cfgActivity.has_layout ? 'emerald' : 'neutral'}>
                {cfgActivity.has_layout ? t('已同步视窗预设', 'Layout Synced') : t('未同步视窗', 'No Layout')}
              </Badge>
              <Badge tone={cfgActivity.notify_enabled ? 'emerald' : 'neutral'}>
                {cfgActivity.notify_enabled
                  ? t(`告警: ${cfgActivity.notify_platform}`, `Notify: ${cfgActivity.notify_platform}`)
                  : t('告警未启用', 'Notify Off')}
              </Badge>
              {isDrawerDirty && <Badge tone="amber">{t('未保存修改', 'Unsaved')}</Badge>}
            </div>
          )}

          {cfgProject && (() => {
            const projObj = projects.find((x) => x.project === cfgProject);
            if (!projObj?.project_dir) return null;
            const files = projObj.output_files || [];
            const tabRelMap: Record<typeof cfgTab, string | null> = {
              accounts: null,
              failures: 'results/failed.txt',
              queue: 'accounts.txt',
              config: 'config.json',
            };
            const wantedRel = tabRelMap[cfgTab];
            const matched = wantedRel ? files.find((f) => f.rel === wantedRel) : undefined;
            const targetRel = matched ? matched.rel : (projObj.primary_file?.rel ?? '');
            const targetPath = matched ? matched.path : (projObj.primary_file?.path || projObj.project_dir);
            const displayPath = targetRel
              ? `${projObj.project}\\${targetRel.replace(/\//g, '\\')}`
              : targetPath;
            const targetIsDir = matched ? false : Boolean(projObj.primary_file ? projObj.primary_file.is_dir : true);
            return (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200/80 bg-white px-2.5 py-1.5 dark:border-zinc-800 dark:bg-zinc-950/70">
                <button
                  type="button"
                  onClick={() => void handleOpenProjectPath(projObj.project, targetRel, 'reveal', targetRel || projObj.project)}
                  title={t(`点击在资源管理器定位：${targetPath}`, `Reveal in Explorer: ${targetPath}`)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11px] text-zinc-600 transition-colors hover:text-blue-600 dark:text-zinc-300 dark:hover:text-blue-400 cursor-pointer"
                >
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-blue-500" />
                  <span className="truncate font-mono">{displayPath}</span>
                </button>
                <div className="flex shrink-0 items-center gap-1">
                  {!targetIsDir && (
                    <button
                      type="button"
                      onClick={() => void handleOpenProjectPath(projObj.project, targetRel, 'open', targetRel)}
                      title={t('直接用系统默认编辑器打开文本', 'Open in default editor')}
                      className="rounded-md border border-zinc-200/80 px-2 py-0.5 text-[11px] font-medium text-zinc-600 transition-colors hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-950 dark:border-zinc-800 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      {t('打开', 'Open')}
                    </button>
                  )}
                  <CopyButton text={targetPath} />
                </div>
              </div>
            );
          })()}

          <div className="inline-flex flex-wrap rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-900">
            {[
              { id: 'accounts' as const, label: `${t('最新成号', 'Accounts')} (${cfgActivity?.recent_accounts.length ?? 0})`, show: true, dirty: false },
              { id: 'failures' as const, label: `${t('失败日志', 'Errors')} (${cfgActivity?.recent_failures.length ?? 0})`, show: true, dirty: false },
              { id: 'queue' as const, label: t('待跑队列', 'Queue'), show: !isPro, dirty: isQueueDirty },
              { id: 'config' as const, label: 'config.json', show: !isPro, dirty: isCfgDirty },
            ]
              .filter((tb) => tb.show)
              .map((tb) => (
                <button
                  key={tb.id}
                  type="button"
                  onClick={() => setCfgTab(tb.id)}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer',
                    cfgTab === tb.id
                      ? 'bg-zinc-900/10 text-zinc-950 dark:bg-zinc-800 dark:text-zinc-50'
                      : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                  )}
                >
                  <span>{tb.label}</span>
                  {tb.dirty && <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />}
                </button>
              ))}
          </div>

          {cfgLoading ? (
            <div className="py-12 text-center text-zinc-500 dark:text-zinc-400">
              {t('正在读取站点实时产出与文件…', 'Loading site outputs and files…')}
            </div>
          ) : cfgTab === 'accounts' ? (
            !cfgActivity?.recent_accounts.length ? (
              <div className="rounded-xl border border-dashed border-zinc-200 py-10 text-center text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                {t('该站点暂无已落盘的成功账号记录。', 'No saved account records for this site yet.')}
              </div>
            ) : (
              <div className="space-y-2">
                {cfgActivity.recent_accounts.map((acc, idx) => (
                  <div
                    key={`${acc.email}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200/80 bg-zinc-50/60 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900/50"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-mono font-medium text-zinc-900 dark:text-zinc-100">{acc.email || '—'}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500">
                        <Badge tone={acc.has_key ? 'emerald' : 'neutral'}>{acc.kind}</Badge>
                        {acc.masked_key && <span className="font-mono">{acc.masked_key}</span>}
                        {acc.created_at && <span className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">{acc.created_at}</span>}
                      </div>
                    </div>
                    <CopyButton text={acc.has_key ? acc.credential : acc.email} />
                  </div>
                ))}
              </div>
            )
          ) : cfgTab === 'failures' ? (
            !cfgActivity?.recent_failures.length ? (
              <div className="rounded-xl border border-dashed border-zinc-200 py-10 text-center text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                {t('当前 results/failed.txt 无失败记录。', 'No failure records in results/failed.txt.')}
              </div>
            ) : (
              <div className="space-y-2">
                {cfgActivity.recent_failures.map((f, idx) => (
                  <div
                    key={idx}
                    className="rounded-lg border border-zinc-200/80 bg-zinc-50/60 px-3 py-2 font-mono text-[11px] dark:border-zinc-800 dark:bg-zinc-900/50"
                  >
                    <div className="mb-1 flex items-center justify-between">
                      <Badge tone={f.category === 'dead' ? 'rose' : f.category === 'soft' ? 'amber' : 'neutral'}>
                        {f.category === 'dead'
                          ? t('死号', 'Dead')
                          : f.category === 'soft'
                            ? t('软失败可回炉', 'Retriable')
                            : t('待复核', 'Review')}
                      </Badge>
                    </div>
                    <div className="break-all text-zinc-700 dark:text-zinc-300">{f.line}</div>
                  </div>
                ))}
              </div>
            )
          ) : cfgTab === 'queue' ? (
            <div className="space-y-2.5">
              {queueTruncated && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/80 bg-amber-50/90 px-3 py-2 text-[11px] text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    <span>
                      {t(
                        `已截断预览前 500 行（完整队列共 ${queueTotalCount > 0 ? queueTotalCount : '>500'} 行）。为防覆写抹除第 501+ 行账号，保存功能已禁用，请先加载完整队列。`,
                        `Preview truncated to first 500 lines (${queueTotalCount > 0 ? queueTotalCount : '>500'} total). Overwrite save is locked until the full queue is loaded.`
                      )}
                    </span>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={queueFullLoading}
                    onClick={() => void handleLoadFullQueue()}
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{queueFullLoading ? t('加载中…', 'Loading…') : t('加载完整队列', 'Load Full Queue')}</span>
                  </Button>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ToggleSwitch
                  size="sm"
                  checked={queueDedup}
                  onChange={setQueueDedup}
                  label={t('保存前自动过滤已成号与 [dead] 死号', 'Auto-filter completed & [dead] emails on save')}
                />
                <div className="flex items-center gap-1.5">
                  <input
                    ref={queueFileInputRef}
                    type="file"
                    accept=".txt,.csv,.log"
                    className="hidden"
                    onChange={(e) => {
                      handleImportQueueFile(e.target.files?.[0] || null);
                      e.target.value = '';
                    }}
                  />
                  <Badge tone="neutral" className="font-mono">
                    {queueTruncated && queueTotalCount > 0
                      ? `500 / ${queueTotalCount}`
                      : queueText.split(/\r?\n/).filter((s) => s.trim() && !s.trim().startsWith('#')).length}{' '}
                    {t('行', 'lines')}
                  </Badge>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={queueTruncated}
                    onClick={() => queueFileInputRef.current?.click()}
                  >
                    <FileUp className="h-3.5 w-3.5" />
                    <span>{t('导入 .txt', 'Import .txt')}</span>
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={queueTruncated}
                    onClick={handleCleanQueueLocal}
                    title={t('按邮箱去重并剔除空行和注释', 'Deduplicate by email and remove blanks/comments')}
                  >
                    <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                    <span>{t('一键去重清洗', 'Dedupe & Clean')}</span>
                  </Button>
                </div>
              </div>
              <div
                onDragOver={(e) => {
                  if (queueTruncated) return;
                  e.preventDefault();
                  if (!queueDragOver) setQueueDragOver(true);
                }}
                onDragLeave={() => setQueueDragOver(false)}
                onDrop={(e) => {
                  if (queueTruncated) return;
                  e.preventDefault();
                  setQueueDragOver(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) handleImportQueueFile(file);
                }}
                className={cn(
                  'relative rounded-xl transition-all',
                  queueDragOver && 'ring-2 ring-sky-500'
                )}
              >
                <textarea
                  rows={17}
                  value={queueText}
                  readOnly={queueTruncated}
                  onChange={(e) => {
                    if (!queueTruncated) setQueueText(e.target.value);
                  }}
                  placeholder={t(
                    '每行一个待跑邮箱（支持 email 或 email----password），也可以直接把本地 .txt 文件拖进这里导入…',
                    'One email per line (email or email----password), or drop a local .txt file here…'
                  )}
                  className={cn(
                    'w-full rounded-xl border border-zinc-200 bg-[var(--bg-canvas)] p-3 font-mono text-[11px] focus:border-zinc-400 focus:outline-none dark:border-zinc-800',
                    queueTruncated && 'cursor-not-allowed opacity-75'
                  )}
                />
                {queueDragOver && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl bg-sky-500/10 backdrop-blur-[1px]">
                    <span className="rounded-lg border border-sky-400 bg-white/95 px-3 py-1.5 text-xs font-semibold text-sky-700 shadow-sm dark:bg-zinc-900/95 dark:text-sky-300">
                      {t('松手导入 .txt 邮箱列表', 'Drop to import .txt email list')}
                    </span>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {cfgJsonError && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50/80 px-3 py-2 text-[11px] text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-300">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span className="font-mono break-all">
                    {t('JSON 语法错误：', 'JSON syntax error: ')}
                    {cfgJsonError}
                  </span>
                </div>
              )}
              <textarea
                rows={19}
                value={cfgText}
                onChange={(e) => setCfgText(e.target.value)}
                spellCheck={false}
                className={cn(
                  'w-full rounded-xl border bg-zinc-50/70 p-3 font-mono text-[11px] focus:outline-none dark:bg-zinc-950',
                  cfgJsonError
                    ? 'border-rose-400 focus:border-rose-500 dark:border-rose-700'
                    : 'border-zinc-200 focus:border-zinc-400 dark:border-zinc-800'
                )}
              />
            </div>
          )}
        </div>
      </Drawer>

      {/* PRO 共享待跑邮箱队列弹窗 */}
      <Modal
        open={proQueueOpen}
        onClose={() => setProQueueOpen(false)}
        title={t('PRO 待跑邮箱队列 (results/queue.txt)', 'Shared Email Queue (results/queue.txt)')}
        subtitle={t(
          '批跑时优先按顺序消费此队列邮箱；为空时由配置的邮箱接码器自动生成或分配。',
          'Batch runs consume emails from this queue first; falls back to mail adapter auto-allocation when empty.'
        )}
        maxWidth="max-w-2xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setProQueueOpen(false)}>{t('取消', 'Cancel')}</Button>
            <Button variant="primary" disabled={proQueueBusy} onClick={handleSaveProQueue}>
              <Save className="h-3.5 w-3.5" />
              <span>{proQueueBusy ? t('保存中…', 'Saving…') : t('原子保存队列', 'Save Queue')}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <ToggleSwitch
            size="sm"
            checked={proQueueDedup}
            onChange={setProQueueDedup}
            label={t('自动去重并剔除已成号与 [dead] 死号邮箱', 'Deduplicate and strip completed & [dead] emails')}
          />
          <textarea
            rows={12}
            value={proQueueText}
            onChange={(e) => setProQueueText(e.target.value)}
            placeholder={t(
              '每行一条邮箱，如 user@example.com 或 user@example.com----password',
              'One email per line, e.g. user@example.com or user@example.com----password'
            )}
            className="w-full rounded-xl border border-zinc-200 bg-[var(--bg-canvas)] p-3 font-mono text-[11px] focus:border-zinc-400 focus:outline-none dark:border-zinc-800"
          />
        </div>
      </Modal>

      {/* 黑匣子截图与上下文详情弹窗 */}
      <Modal
        open={Boolean(lightbox)}
        onClose={() => {
          setLightbox(null);
          setLightboxHtmlOpen(false);
        }}
        title={lightbox ? t(`黑匣子现场 · ${lightbox.project} (${lightbox.dir})`, `Blackbox · ${lightbox.project} (${lightbox.dir})`) : ''}
        subtitle={lightbox?.reason}
        maxWidth="max-w-4xl"
        footer={
          lightbox ? (
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setLightbox(null);
                  setLightboxHtmlOpen(false);
                }}
              >
                {t('关闭', 'Close')}
              </Button>
              {onSendToAgentAutofix && (
                <Button
                  variant="primary"
                  onClick={() => triggerBlackboxAutofix(lightbox, lightboxDetail?.detail)}
                >
                  <Bot className="h-3.5 w-3.5" />
                  <span>{t('交给 AI 自动修复', 'Fix with AI')}</span>
                </Button>
              )}
            </>
          ) : undefined
        }
      >
        {lightbox && (
          <div className="space-y-4">
            <AuthedImage
              src={lightbox.url}
              alt={lightbox.project}
              className="w-full rounded-lg border border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950"
            />
            {lightboxLoading && (
              <div className="text-xs text-zinc-500 dark:text-zinc-400">
                {t('正在读取上下文 JSON 与页面快照…', 'Loading context JSON and page snapshot…')}
              </div>
            )}
            {lightboxDetail && Object.keys(lightboxDetail.detail || {}).length > 0 && (
              <div className="space-y-1">
                <div className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  {t('现场上下文 (error.json / context.json)', 'Context (error.json / context.json)')}
                </div>
                <MarkdownRenderer
                  text={toFencedMarkdown('json', JSON.stringify(lightboxDetail.detail, null, 2))}
                  className="[&>div]:my-0 [&_pre]:max-h-56 [&_pre]:overflow-y-auto"
                />
              </div>
            )}
            {lightboxDetail?.html_excerpt && (
              <div className="overflow-hidden rounded-lg border border-zinc-200 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setLightboxHtmlOpen((v) => !v)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800/50 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <ChevronRight
                      className={cn('h-3.5 w-3.5 text-zinc-400 transition-transform duration-200', lightboxHtmlOpen && 'rotate-90')}
                    />
                    <span>{t('查看页面 DOM 快照节选 (page.html)', 'View DOM Snapshot Excerpt (page.html)')}</span>
                  </span>
                  <span className="font-mono text-[10px] text-zinc-400">
                    {lightboxHtmlOpen ? t('收起', 'Collapse') : t('展开', 'Expand')}
                  </span>
                </button>
                <Collapsible open={lightboxHtmlOpen}>
                  <div className="border-t border-zinc-200/80 p-2.5 dark:border-zinc-800">
                    <MarkdownRenderer
                      text={toFencedMarkdown('html', lightboxDetail.html_excerpt)}
                      className="[&>div]:my-0 [&_pre]:max-h-56 [&_pre]:overflow-y-auto"
                    />
                  </div>
                </Collapsible>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* 桌面级右键上下文菜单（Portal 至 body 彻底消除 <main> 坐标偏移，使用 anim-pop） */}
      {ctxMenu &&
        createPortal(
          <div
            role="menu"
            style={{
              left: Math.max(8, Math.min(ctxMenu.x, window.innerWidth - 208)),
              top: Math.max(8, Math.min(ctxMenu.y, window.innerHeight - 310)),
            }}
            onClick={(e) => e.stopPropagation()}
            className="anim-pop fixed z-[75] w-48 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1 text-xs shadow-2xl"
          >
            <div className="truncate border-b border-zinc-100 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
              {ctxMenu.project.project}
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                openLaunchModal(ctxMenu.project.project);
                setCtxMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-zinc-800 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5 text-emerald-500" />
              <span>{t('启动注册任务', 'Launch Job')}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                togglePinSite(ctxMenu.project.project);
                setCtxMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-zinc-800 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <Pin className={cn('h-3.5 w-3.5 text-amber-500', pinnedSet.has(ctxMenu.project.project) && 'fill-current')} />
              <span>{pinnedSet.has(ctxMenu.project.project) ? t('取消置顶', 'Unpin') : t('置顶到最前', 'Pin to Top')}</span>
            </button>
            {onOpenKeysForProject && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onOpenKeysForProject(ctxMenu.project.project);
                  setCtxMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-zinc-800 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <KeyRound className="h-3.5 w-3.5 text-sky-500" />
                <span>{t('查看该站 API Key', 'View Site API Keys')}</span>
              </button>
            )}
            {ctxMenu.project.project_dir && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const pf = ctxMenu.project.primary_file;
                    void handleOpenProjectPath(
                      ctxMenu.project.project,
                      pf ? pf.rel : '',
                      'reveal',
                      pf?.rel || ctxMenu.project.project
                    );
                    setCtxMenu(null);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-zinc-800 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-emerald-500" />
                  <span>{t('定位 Key / 产出文件', 'Reveal Output File')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const targetPath = ctxMenu.project.primary_file?.path || ctxMenu.project.project_dir || '';
                    void handleCopyLocalPath(targetPath, ctxMenu.project.primary_file?.name);
                    setCtxMenu(null);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-zinc-800 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5 text-zinc-500" />
                  <span>{t('复制文件绝对路径', 'Copy Full Path')}</span>
                </button>
              </>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                void openSubprojectDrawer(ctxMenu.project.project, isPro ? 'accounts' : 'queue');
                setCtxMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-zinc-800 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <Settings2 className="h-3.5 w-3.5 text-zinc-500" />
              <span>{isPro ? t('查看成号与失败', 'Outputs & Errors') : t('编辑队列与配置', 'Queue & Config')}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                openMetaEditor(ctxMenu.project.project);
                setCtxMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-zinc-800 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <Tag className="h-3.5 w-3.5 text-violet-500" />
              <span>{t('编辑标签与备注', 'Tags & Notes')}</span>
            </button>
            {ctxMenu.project.target_url && /^https?:\/\//i.test(ctxMenu.project.target_url) && (
              <a
                role="menuitem"
                href={ctxMenu.project.target_url}
                target="_blank"
                rel="noreferrer"
                onClick={() => setCtxMenu(null)}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-zinc-800 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800"
              >
                <ExternalLink className="h-3.5 w-3.5 text-zinc-500" />
                <span>{t('打开目标注册页', 'Open Signup URL')}</span>
              </a>
            )}
            <div className="my-1 border-t border-zinc-100 dark:border-zinc-800" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                toggleArchiveSite(ctxMenu.project.project);
                setCtxMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-amber-600 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-950/40 cursor-pointer"
            >
              {archivedSet.has(ctxMenu.project.project) ? (
                <>
                  <ArchiveRestore className="h-3.5 w-3.5" />
                  <span>{t('取消归档还原', 'Restore Site')}</span>
                </>
              ) : (
                <>
                  <Archive className="h-3.5 w-3.5" />
                  <span>{t('归档折叠此站', 'Archive Site')}</span>
                </>
              )}
            </button>
          </div>,
          document.body
        )}

      {/* 本机 Key / 产出文件直达弹层（Portal 至 body，自动防裁剪，支持定位目录 / 直接打开 txt / 复制路径） */}
      {filePopover &&
        createPortal(
          <div
            role="region"
            aria-label={t(`${filePopover.project.project} 文件直达`, `${filePopover.project.project} Quick Files`)}
            data-file-popover
            style={
              filePopover.openUp
                ? { left: filePopover.left, bottom: filePopover.bottom }
                : { left: filePopover.left, top: filePopover.top }
            }
            onClick={(e) => e.stopPropagation()}
            className="anim-pop fixed z-[75] w-[min(376px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 border-b border-zinc-100 px-3 py-2 dark:border-zinc-800">
              <div className="flex min-w-0 items-center gap-1.5">
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-blue-500" />
                <span className="shrink-0 font-semibold text-zinc-900 dark:text-zinc-100">{t('文件直达', 'Quick Files')}</span>
                <span className="truncate font-mono text-[11px] text-zinc-400 dark:text-zinc-500">
                  {filePopover.project.project}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  void handleOpenProjectPath(filePopover.project.project, '', 'reveal', filePopover.project.project);
                  setFilePopover(null);
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-zinc-200/80 bg-zinc-50 px-2 py-0.5 text-[11px] font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-950 dark:border-zinc-700/80 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-700 cursor-pointer"
              >
                <FolderOpen className="h-3 w-3 text-amber-500" />
                <span>{t('打开目录', 'Open Dir')}</span>
              </button>
            </div>

            {filePopover.project.project_dir && (
              <div className="flex items-center justify-between gap-2 border-b border-zinc-100 bg-zinc-50/70 px-3 py-1.5 dark:border-zinc-800/80 dark:bg-zinc-950/60">
                <span
                  className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-zinc-500 dark:text-zinc-400"
                  title={filePopover.project.project_dir}
                >
                  {filePopover.project.project_dir}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyLocalPath(
                      filePopover.project.project_dir || '',
                      filePopover.project.project
                    )
                  }
                  title={t('复制工程目录路径', 'Copy project directory path')}
                  className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                >
                  <Copy className="h-3 w-3" />
                  <span>{t('复制目录', 'Copy Dir')}</span>
                </button>
              </div>
            )}

            {(filePopover.project.output_files || []).length === 0 ? (
              <div className="px-3 py-5 text-center text-[11px] text-zinc-500 dark:text-zinc-400">
                {t(
                  '当前暂无已落盘的 .txt / 配置文件，可点右上角直接打开工程目录。',
                  'No .txt or config files saved yet. Click "Open Dir" above to open the folder.'
                )}
              </div>
            ) : (
              <div className="stream-scroller max-h-[252px] divide-y divide-zinc-100 overflow-y-auto dark:divide-zinc-800/70">
                {(filePopover.project.output_files || []).map((f) => {
                  const isPrimary = filePopover.project.primary_file?.rel === f.rel;
                  const iconColor =
                    f.kind === 'accounts'
                      ? 'text-emerald-500'
                      : f.kind === 'keys'
                        ? 'text-blue-500'
                        : f.kind === 'failed'
                          ? 'text-amber-500'
                          : f.kind === 'export'
                            ? 'text-violet-500'
                            : 'text-zinc-400';
                  return (
                    <div
                      key={f.rel}
                      className="flex items-center justify-between gap-2 px-3 py-2 transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-800/45"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setTextPreview({
                            project: filePopover.project.project,
                            relPath: f.rel,
                            title: f.rel,
                          });
                          setFilePopover(null);
                        }}
                        title={t(`点击预览：${f.path}`, `Click to preview: ${f.path}`)}
                        className="flex min-w-0 flex-1 items-start gap-2 text-left cursor-pointer"
                      >
                        {f.kind === 'export' || f.kind === 'config' ? (
                          <FileJson className={cn('mt-0.5 h-3.5 w-3.5 shrink-0', iconColor)} />
                        ) : (
                          <FileText className={cn('mt-0.5 h-3.5 w-3.5 shrink-0', iconColor)} />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate font-mono text-[11.5px] font-medium text-zinc-800 dark:text-zinc-100">
                              {f.rel}
                            </span>
                            {isPrimary && (
                              <span className="shrink-0 rounded bg-blue-500/12 px-1 py-0.5 text-[9.5px] font-medium leading-none text-blue-600 dark:bg-blue-500/20 dark:text-blue-300">
                                {t('主文件', 'Primary')}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-zinc-500 dark:text-zinc-400">
                            <span>{f.label}</span>
                            <span>·</span>
                            <span className="tabular-nums">{formatFileSize(f.size_bytes)}</span>
                          </div>
                        </div>
                      </button>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            void handleOpenProjectPath(filePopover.project.project, f.rel, 'reveal', f.rel);
                            setFilePopover(null);
                          }}
                          title={t('在资源管理器中定位并高亮', 'Reveal in Explorer')}
                          className="rounded-md border border-zinc-200/80 px-1.5 py-1 text-[10.5px] font-medium text-zinc-600 transition-colors hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-950 dark:border-zinc-700/80 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                        >
                          {t('定位', 'Reveal')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void handleOpenProjectPath(filePopover.project.project, f.rel, 'open', f.rel);
                            setFilePopover(null);
                          }}
                          title={t('直接用系统默认编辑器打开文本', 'Open in default editor')}
                          className="rounded-md border border-zinc-200/80 px-1.5 py-1 text-[10.5px] font-medium text-zinc-600 transition-colors hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-950 dark:border-zinc-700/80 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                        >
                          {t('打开', 'Open')}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCopyLocalPath(f.path, f.name)}
                          title={t(`复制路径：${f.path}`, `Copy path: ${f.path}`)}
                          className="rounded-md border border-zinc-200/80 p-1 text-zinc-500 transition-colors hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-950 dark:border-zinc-700/80 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>,
          document.body
        )}

      <TextFilePreviewModal
        open={Boolean(textPreview)}
        onClose={() => setTextPreview(null)}
        title={textPreview?.title || ''}
        requestKey={textPreview ? `${textPreview.project}|${textPreview.relPath}` : ''}
        fetcher={textPreview ? loadFleetTextPreview : null}
        qviewAvailable={qviewAvailable}
        onOpenInQView={() => {
          if (textPreview) {
            void handleOpenProjectPath(textPreview.project, textPreview.relPath, 'qview', textPreview.title);
          }
        }}
      />

      {/* 站点标签与备忘弹窗 */}
      <Modal
        open={Boolean(metaEditProject)}
        onClose={() => setMetaEditProject(null)}
        title={metaEditProject ? t(`标签与备注 · ${metaEditProject}`, `Tags & Notes · ${metaEditProject}`) : ''}
        subtitle={t(
          '标签与备注仅保存在本机工作台，支持按标签快速筛选、拖拽排布主力产线。',
          'Stored locally in your workbench for quick tag filtering and organizing primary sites.'
        )}
        footer={
          <>
            <Button variant="secondary" onClick={() => setMetaEditProject(null)}>{t('关闭', 'Close')}</Button>
            {metaEditProject && (
              <Button
                variant="primary"
                onClick={() => {
                  saveProjectNote(metaEditProject, metaNoteDraft);
                  setMetaEditProject(null);
                  push(t('已保存站点标签与备注', 'Saved site tags & note'), 'success');
                }}
              >
                <Save className="h-3.5 w-3.5" />
                <span>{t('保存备注', 'Save Note')}</span>
              </Button>
            )}
          </>
        }
      >
        {metaEditProject && (
          <div className="space-y-3.5 text-xs">
            <div className="space-y-1.5">
              <label className="font-medium text-zinc-700 dark:text-zinc-300">
                {t('快捷分组标签（点击切换）', 'Preset Tags (click to toggle)')}
              </label>
              <div className="flex flex-wrap gap-1.5">
                {PRESET_SITE_TAGS.map((pt) => {
                  const active = (ws.tags[metaEditProject] || []).includes(pt.label);
                  return (
                    <button
                      key={pt.label}
                      type="button"
                      onClick={() => toggleProjectTag(metaEditProject, pt.label)}
                      className={cn(
                        'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                        active
                          ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                          : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300'
                      )}
                    >
                      {active ? '✓ ' : '+ '}
                      {isEn ? pt.enLabel : pt.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('添加自定义标签', 'Add Custom Tag')}</label>
              <div className="flex items-center gap-2">
                <input
                  value={metaTagDraft}
                  onChange={(e) => setMetaTagDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && metaTagDraft.trim()) {
                      e.preventDefault();
                      toggleProjectTag(metaEditProject, metaTagDraft);
                      setMetaTagDraft('');
                    }
                  }}
                  placeholder={t('输入自定义标签后回车（如：美国住宅、需CF）', 'Type a tag and press Enter (e.g. US-Resin, CF)')}
                  className="h-8 flex-1 rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-2.5 dark:border-zinc-700"
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!metaTagDraft.trim()}
                  onClick={() => {
                    toggleProjectTag(metaEditProject, metaTagDraft);
                    setMetaTagDraft('');
                  }}
                >
                  {t('添加', 'Add')}
                </Button>
              </div>
              {(ws.tags[metaEditProject] || []).length > 0 && (
                <div className="flex flex-wrap gap-1 pt-1">
                  {(ws.tags[metaEditProject] || []).map((tg) => (
                    <button
                      key={tg}
                      type="button"
                      onClick={() => toggleProjectTag(metaEditProject, tg)}
                      title={t('点击移除该标签', 'Click to remove tag')}
                      className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] text-zinc-700 hover:border-rose-300 hover:text-rose-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 cursor-pointer"
                    >
                      <span>{localizeSiteTag(tg, isEn)}</span>
                      <X className="h-3 w-3" />
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <label className="font-medium text-zinc-700 dark:text-zinc-300">
                {t('单行备忘（展示在卡片/列表上）', 'Inline Note (shown on cards & table)')}
              </label>
              <input
                value={metaNoteDraft}
                onChange={(e) => setMetaNoteDraft(e.target.value)}
                placeholder={t('例如：优先用美西住宅 IP / 每天最多跑 30 个', 'e.g. Use US residential IP / max 30 per day')}
                className="h-8 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-2.5 dark:border-zinc-700"
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
