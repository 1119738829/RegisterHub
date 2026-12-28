import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Cloud,
  CloudDownload,
  CloudUpload,
  Copy,
  Database,
  FileUp,
  Globe,
  Mail,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getViewCache, setViewCache } from '../lib/cache';
import { copyText } from '../lib/clipboard';
import { useDebouncedValue, useSlashFocus } from '../lib/hooks';
import { useI18n } from '../lib/i18n';
import type { MailhubChannelsOverview, MaterialItem } from '../types';
import type { AssetStatPill } from './KeysVaultPage';
import {
  ActionMenu,
  Badge,
  Button,
  Card,
  Checkbox,
  CopyButton,
  Drawer,
  EmptyState,
  Modal,
  SearchInput,
  SelectMenu,
  cn,
  useConfirm,
  useToast,
} from '../components/UiPrimitives';

const STATUS_META: Record<string, { zh: string; en: string; tone: 'emerald' | 'blue' | 'rose' | 'neutral' }> = {
  fresh: { zh: '可用新料', en: 'Fresh', tone: 'emerald' },
  allocated: { zh: '已分发', en: 'Allocated', tone: 'blue' },
  success: { zh: '已成功', en: 'Success', tone: 'emerald' },
  failed: { zh: '已失败', en: 'Failed', tone: 'rose' },
};

const TYPE_META: Record<string, { zh: string; en: string }> = {
  account: { zh: '账号', en: 'Account' },
  proxy: { zh: '代理', en: 'Proxy' },
  token: { zh: '凭据', en: 'Token' },
};

function getTypeLabel(type: string, isEn: boolean): string {
  const m = TYPE_META[type];
  return m ? (isEn ? m.en : m.zh) : type;
}

type MaterialSortKey = 'type' | 'content' | 'status' | 'target' | 'created_at';

const STATUS_SORT_ORDER: Record<string, number> = {
  fresh: 0,
  allocated: 1,
  success: 2,
  failed: 3,
};

function formatLocalTime(raw?: string): string {
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const pad = (n: number) => String(n).padStart(2, '0');
  const mmdd = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.getFullYear() === new Date().getFullYear() ? mmdd : `${d.getFullYear()}-${mmdd}`;
}

export function MaterialsPage({
  density,
  refreshTick,
  onSummary,
}: {
  density: 'comfortable' | 'compact';
  refreshTick: number;
  onSummary?: (pills: AssetStatPill[]) => void;
}) {
  const { push } = useToast();
  const confirm = useConfirm();
  const { t, isEn } = useI18n();
  const searchInputRef = useRef<HTMLInputElement>(null);
  useSlashFocus(searchInputRef);
  const requestSeqRef = useRef(0);

  const cachedStats = getViewCache<Record<string, unknown>>('materials:stats');
  const cachedItems = getViewCache<MaterialItem[]>('materials:items');
  const cachedChannels = getViewCache<MailhubChannelsOverview>('materials:channels');

  const [stats, setStats] = useState<Record<string, unknown>>(() => cachedStats || {});
  const [statsLoaded, setStatsLoaded] = useState<boolean>(() => Boolean(cachedStats));
  const [items, setItems] = useState<MaterialItem[]>(() => cachedItems || []);
  const [itemsLoading, setItemsLoading] = useState<boolean>(() => !cachedItems);
  const [totalItems, setTotalItems] = useState(() => getViewCache<number>('materials:total') || 0);
  const MAX_ITEMS_LIMIT = 1000;
  const [channels, setChannels] = useState<MailhubChannelsOverview | null>(() => cachedChannels);
  const [channelsError, setChannelsError] = useState(false);
  const [limit, setLimit] = useState(100);
  const [projects, setProjects] = useState<string[]>(
    () => getViewCache<string[]>('materials:projects') || []
  );
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query, 250);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [sortBy, setSortBy] = useState<MaterialSortKey>('created_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const toggleSort = (key: MaterialSortKey) => {
    if (sortBy === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(key);
      setSortDir(key === 'created_at' ? 'desc' : 'asc');
    }
  };

  const renderSortIcon = (key: MaterialSortKey) => {
    if (sortBy !== key) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    return sortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    ) : (
      <ArrowUp className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    );
  };

  // 入库弹窗
  const [importOpen, setImportOpen] = useState(false);
  const [importType, setImportType] = useState('account');
  const [importText, setImportText] = useState('');

  // 右侧分发抽屉（支持三路通道：本地原料仓 / iCloud 实时池 / 自有域生成）
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [dispatchChannel, setDispatchChannel] = useState<'local' | 'icloud' | 'custom_domain'>('local');
  const [dispatchDomain, setDispatchDomain] = useState('');
  const [dispatchProj, setDispatchProj] = useState('');
  const [dispatchType, setDispatchType] = useState('account');
  const [dispatchCountInput, setDispatchCountInput] = useState('20');
  const [dispatchMode, setDispatchMode] = useState('append');
  const [busy, setBusy] = useState(false);

  // 清空确认弹窗
  const [clearOpen, setClearOpen] = useState(false);
  const [clearStatus, setClearStatus] = useState('allocated');

  const maxDispatchCount = dispatchChannel === 'local' ? 500 : 200;
  const parsedDispatchCount = Math.max(
    1,
    Math.min(maxDispatchCount, Number.parseInt(dispatchCountInput, 10) || 20)
  );

  // 拆分元数据加载（仅首屏 / 手动刷新 / 写操作后触发，绝不随搜索打字风暴重拉）
  const loadMeta = useCallback(async () => {
    try {
      const [st, pr] = await Promise.all([
        apiFetch<Record<string, unknown>>('/api/stats'),
        apiFetch<Array<{ name?: string; project?: string } | string>>('/api/projects'),
      ]);
      const nextStats = st || {};
      setStats(nextStats);
      setStatsLoaded(true);
      const allNames = (pr || []).map((x) => (typeof x === 'string' ? x : x.name || x.project || '')).filter(Boolean);
      const siteNames = allNames.filter((n) => n.endsWith('-register'));
      const names = siteNames.length ? siteNames : allNames;
      setProjects(names);
      setDispatchProj((prev) => (prev && names.includes(prev) ? prev : names[0] || prev));
      setViewCache('materials:stats', nextStats);
      setViewCache('materials:projects', names);
    } catch (e) {
      push(e instanceof Error ? e.message : t('加载原料仓统计失败', 'Failed to load warehouse stats'), 'error');
    }

    // 三路实时驾驶舱异步拉取，不阻塞表格首屏
    void apiFetch<MailhubChannelsOverview>('/api/mailhub/channels')
      .then((ch) => {
        setChannels(ch);
        setChannelsError(false);
        setViewCache('materials:channels', ch);
        if (ch.custom_domain?.domains?.length) {
          setDispatchDomain((prev) => prev || ch.custom_domain.domains[0]);
        }
      })
      .catch(() => {
        setChannelsError(true);
      });
  }, [push, t]);

  // 拆分列表检索加载（防抖 + 递增请求序号防乱序覆写）
  const loadItems = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    const safeLimit = Math.max(1, Math.min(limit, MAX_ITEMS_LIMIT));
    setItemsLoading(true);
    try {
      const qs = new URLSearchParams({
        status: statusFilter,
        type: typeFilter,
        query: debouncedQuery,
        limit: String(safeLimit),
        offset: '0',
      });
      const it = await apiFetch<{ items: MaterialItem[]; total: number }>(`/api/items?${qs.toString()}`);
      if (seq !== requestSeqRef.current) return;
      const nextItems = it.items || [];
      const nextTotal = Number(it.total || 0);
      setItems(nextItems);
      setTotalItems(nextTotal);
      const allowedIds = new Set(nextItems.map((row) => row.id));
      setSelectedIds((prev) => {
        let changed = false;
        const nextSel: Record<string, boolean> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (v && allowedIds.has(k)) nextSel[k] = true;
          else if (v) changed = true;
        }
        return changed ? nextSel : prev;
      });
      if (statusFilter === 'all' && typeFilter === 'all' && !debouncedQuery.trim()) {
        setViewCache('materials:items', nextItems);
        setViewCache('materials:total', nextTotal);
      }
    } catch (e) {
      if (seq !== requestSeqRef.current) return;
      if (limit > 100) {
        setLimit(100);
      }
      push(e instanceof Error ? e.message : t('加载原料列表失败', 'Failed to load warehouse items'), 'error');
    } finally {
      if (seq === requestSeqRef.current) {
        setItemsLoading(false);
      }
    }
  }, [statusFilter, typeFilter, debouncedQuery, limit, push, t]);

  const reloadAfterMutation = useCallback(async () => {
    await Promise.all([loadMeta(), loadItems()]);
  }, [loadMeta, loadItems]);

  useEffect(() => {
    void loadMeta();
  }, [refreshTick, loadMeta]);

  useEffect(() => {
    void loadItems();
  }, [refreshTick, loadItems]);

  const handleImport = async () => {
    if (!importText.trim()) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ added?: number; skipped?: number }>('/api/items/import', {
        method: 'POST',
        body: JSON.stringify({ text: importText, type: importType }),
      });
      push(
        t(
          `入库完成：新增 ${res.added ?? 0} 条，去重跳过 ${res.skipped ?? 0} 条`,
          `Imported: ${res.added ?? 0} added, ${res.skipped ?? 0} skipped`
        ),
        'success'
      );
      setImportText('');
      setImportOpen(false);
      await reloadAfterMutation();
    } catch (e) {
      push(e instanceof Error ? e.message : t('入库失败', 'Import failed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const openDispatchWithChannel = (ch: 'local' | 'icloud' | 'custom_domain') => {
    setDispatchChannel(ch);
    if (ch === 'custom_domain' && !dispatchDomain && channels?.custom_domain?.domains?.length) {
      setDispatchDomain(channels.custom_domain.domains[0]);
    }
    setDispatchOpen(true);
  };

  const handleDispatch = async () => {
    if (!dispatchProj) return;
    const countToSend = parsedDispatchCount;
    setDispatchCountInput(String(countToSend));
    setBusy(true);
    try {
      if (dispatchChannel === 'icloud' || dispatchChannel === 'custom_domain') {
        const res = await apiFetch<{ success?: boolean; dispatched_count?: number; error?: string }>(
          '/api/mailhub/dispatch-channel',
          {
            method: 'POST',
            body: JSON.stringify({
              project_name: dispatchProj,
              channel: dispatchChannel,
              count: Math.min(200, countToSend),
              mode: dispatchMode,
              domain: dispatchChannel === 'custom_domain' ? dispatchDomain.trim() : '',
            }),
          }
        );
        if (res.success === false) {
          push(res.error || t('实时通道分发失败', 'Live channel dispatch failed'), 'error');
        } else {
          const chName =
            dispatchChannel === 'icloud'
              ? t('iCloud 实时别名', 'iCloud Live Alias')
              : t(
                  `自有域 (${dispatchDomain.trim() || '默认域'})`,
                  `Custom Domain (${dispatchDomain.trim() || 'Default'})`
                );
          push(
            t(
              `已通过 ${chName} 向 ${dispatchProj} 原子分发 ${res.dispatched_count ?? 0} 条`,
              `Dispatched ${res.dispatched_count ?? 0} items via ${chName} to ${dispatchProj}`
            ),
            'success'
          );
          setDispatchOpen(false);
          await reloadAfterMutation();
        }
        return;
      }

      const res = await apiFetch<{ success?: boolean; dispatched_count?: number; dispatched?: number; error?: string }>(
        '/api/dispatch',
        {
          method: 'POST',
          body: JSON.stringify({
            project_name: dispatchProj,
            count: countToSend,
            item_type: dispatchType,
            mode: dispatchMode,
          }),
        }
      );
      if (res.success === false) {
        push(res.error || t('分发失败', 'Dispatch failed'), 'error');
      } else {
        const cnt = res.dispatched_count ?? res.dispatched ?? countToSend;
        push(
          t(
            `已向 ${dispatchProj} 原子分发 ${cnt} 条 ${dispatchType} 原料`,
            `Dispatched ${cnt} ${dispatchType} items to ${dispatchProj}`
          ),
          'success'
        );
        setDispatchOpen(false);
        await reloadAfterMutation();
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('分发失败', 'Dispatch failed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleMailHub = async (action: 'sync' | 'pull') => {
    setBusy(true);
    try {
      const res = await apiFetch<Record<string, unknown>>(`/api/mailhub/${action}`, { method: 'POST' });
      if (res.success === false) {
        push(String(res.error || res.message || t(`MailHub ${action} 失败`, `MailHub ${action} failed`)), 'error');
      } else if (action === 'pull') {
        push(
          t(
            `从 MailHub 拉取完成：新增 ${res.pulled ?? 0} 条（总库存 ${res.total_in_hub ?? 0}）`,
            `Pulled from MailHub: ${res.pulled ?? 0} added (${res.total_in_hub ?? 0} total in hub)`
          ),
          'success'
        );
      } else {
        push(
          t(
            `同步到 MailHub 完成：导入 ${res.imported ?? 0}，重复 ${res.duplicated ?? 0}`,
            `Synced to MailHub: ${res.imported ?? 0} imported, ${res.duplicated ?? 0} duplicates`
          ),
          'success'
        );
      }
      await reloadAfterMutation();
    } catch (e) {
      push(e instanceof Error ? e.message : t('MailHub 操作失败', 'MailHub action failed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleResetStatus = async (id: string) => {
    try {
      const res = await apiFetch<{ ok?: boolean; updated?: number }>('/api/items/status', {
        method: 'POST',
        body: JSON.stringify({ ids: [id], status: 'fresh' }),
      });
      if ((res.updated ?? 1) <= 0) {
        push(t('未匹配到可重置的原料记录', 'No matching item to reset'), 'info');
      } else {
        push(t('已重置为可用新料 (fresh)', 'Reset to Fresh'), 'success');
      }
      await reloadAfterMutation();
    } catch (e) {
      push(e instanceof Error ? e.message : t('重置失败', 'Reset failed'), 'error');
    }
  };

  const handleClearByStatus = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ deleted?: number }>('/api/items/clear', {
        method: 'POST',
        body: JSON.stringify({ status: clearStatus }),
      });
      push(
        t(
          `已按状态 [${clearStatus}] 清理 ${res.deleted ?? 0} 条记录`,
          `Cleared ${res.deleted ?? 0} items with status [${clearStatus}]`
        ),
        'success'
      );
      setSelectedIds({});
      setClearOpen(false);
      await reloadAfterMutation();
    } catch (e) {
      push(e instanceof Error ? e.message : t('清理失败', 'Clear failed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteOne = async (id: string) => {
    const ok = await confirm({
      title: t('删除此条原料记录？', 'Delete this item?'),
      description: t(
        '删除后将从本地原料仓 material_hub.json 移除，无法直接撤销。',
        'Removes this entry permanently from local material_hub.json.'
      ),
      confirmText: t('确认删除', 'Delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await apiFetch('/api/items/delete', { method: 'POST', body: JSON.stringify({ ids: [id] }) });
      setSelectedIds((prev) => {
        if (!prev[id]) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      push(t('已移除该原料记录', 'Item removed'), 'info');
      await reloadAfterMutation();
    } catch (e) {
      push(e instanceof Error ? e.message : t('删除失败', 'Delete failed'), 'error');
    }
  };

  const sortedItems = useMemo(() => {
    const dir = sortDir === 'asc' ? 1 : -1;
    const parseMs = (raw?: string): number | null => {
      if (!raw) return null;
      const t = Date.parse(raw);
      return Number.isFinite(t) ? t : null;
    };
    return [...items].sort((a, b) => {
      if (sortBy === 'created_at') {
        const ta = parseMs(a.created_at);
        const tb = parseMs(b.created_at);
        if (ta !== null && tb !== null && ta !== tb) return (ta - tb) * dir;
        if (ta !== null && tb === null) return -1;
        if (ta === null && tb !== null) return 1;
        return (a.created_at || '').localeCompare(b.created_at || '') * dir;
      }
      if (sortBy === 'type') {
        const va = getTypeLabel(a.type, isEn) || '';
        const vb = getTypeLabel(b.type, isEn) || '';
        const c = va.localeCompare(vb) * dir;
        if (c !== 0) return c;
      } else if (sortBy === 'content') {
        const va = a.content || a.email || a.value || '';
        const vb = b.content || b.email || b.value || '';
        const c = va.localeCompare(vb) * dir;
        if (c !== 0) return c;
      } else if (sortBy === 'status') {
        const oa = STATUS_SORT_ORDER[a.status] ?? 99;
        const ob = STATUS_SORT_ORDER[b.status] ?? 99;
        if (oa !== ob) return (oa - ob) * dir;
        const c = (a.status || '').localeCompare(b.status || '') * dir;
        if (c !== 0) return c;
      } else if (sortBy === 'target') {
        const ta = a.allocated_to || a.dispatched_to || '';
        const tb = b.allocated_to || b.dispatched_to || '';
        if (ta && !tb) return -1;
        if (!ta && tb) return 1;
        const c = ta.localeCompare(tb) * dir;
        if (c !== 0) return c;
      }
      return (a.content || a.email || a.value || '').localeCompare(b.content || b.email || b.value || '');
    });
  }, [items, sortBy, sortDir, isEn]);

  const pickedItems = useMemo(() => sortedItems.filter((it) => selectedIds[it.id]), [sortedItems, selectedIds]);
  const hasActiveFilter = Boolean(query.trim() || statusFilter !== 'all' || typeFilter !== 'all');
  const importPreviewCount = useMemo(() => {
    const lines = importText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith('#'));
    return { raw: lines.length, unique: new Set(lines).size };
  }, [importText]);

  const handleCopyMaterials = async (list: MaterialItem[]) => {
    const lines = list.map((it) => it.content || it.email || it.value || '').filter(Boolean);
    if (!lines.length) {
      push(t('没有可复制的原料内容', 'No items to copy'), 'info');
      return;
    }
    const ok = await copyText(lines.join('\n'));
    if (ok) {
      push(t(`已复制 ${lines.length} 条原料到剪贴板`, `Copied ${lines.length} items`), 'success');
    } else {
      push(t('剪贴板写入失败', 'Clipboard write failed'), 'error');
    }
  };

  const handleBatchResetFresh = async () => {
    if (!pickedItems.length) return;
    setBusy(true);
    try {
      await apiFetch('/api/items/status', {
        method: 'POST',
        body: JSON.stringify({ ids: pickedItems.map((x) => x.id), status: 'fresh' }),
      });
      push(
        t(
          `已将 ${pickedItems.length} 条原料批量重置为可用新料 (fresh)`,
          `Reset ${pickedItems.length} items to Fresh`
        ),
        'success'
      );
      setSelectedIds({});
      await reloadAfterMutation();
    } catch (e) {
      push(e instanceof Error ? e.message : t('批量重置失败', 'Batch reset failed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleBatchDelete = async () => {
    if (!pickedItems.length) return;
    const ok = await confirm({
      title: t(`批量删除 ${pickedItems.length} 条原料记录？`, `Delete ${pickedItems.length} items?`),
      description: t(
        '删除后将从本地原料仓 material_hub.json 移除，无法直接撤销。',
        'Removes selected entries permanently from local material_hub.json.'
      ),
      confirmText: t(`确认删除 (${pickedItems.length})`, `Delete (${pickedItems.length})`),
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await apiFetch('/api/items/delete', {
        method: 'POST',
        body: JSON.stringify({ ids: pickedItems.map((x) => x.id) }),
      });
      push(t(`已批量删除 ${pickedItems.length} 条原料记录`, `Deleted ${pickedItems.length} items`), 'info');
      setSelectedIds({});
      await reloadAfterMutation();
    } catch (e) {
      push(e instanceof Error ? e.message : t('批量删除失败', 'Batch delete failed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleImportFileChange = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      setImportText((prev) => (prev.trim() ? `${prev.trimEnd()}\n${content}` : content));
      push(t(`已载入文件 ${file.name}`, `Loaded file ${file.name}`), 'info');
    };
    reader.readAsText(file, 'utf-8');
  };

  const rowPad = density === 'compact' ? 'py-1.5' : 'py-2.5';
  const mailhubObj = (stats.mailhub as { online?: boolean; total?: number; available?: number; error?: string } | undefined) || {};
  const mhOnline = Boolean(mailhubObj.online);
  const mhTotal = Number(mailhubObj.total ?? 0);
  const mhAvail = Number(mailhubObj.available ?? 0);

  useEffect(() => {
    onSummary?.([
      { id: 'total', label: t('库存', 'Stock'), value: Number(stats.total ?? 0), tone: 'neutral' },
      { id: 'fresh', label: t('新料', 'Fresh'), value: Number(stats.fresh ?? 0), tone: 'emerald' },
      { id: 'allocated', label: t('已分发', 'Allocated'), value: Number(stats.allocated ?? 0), tone: 'blue' },
      {
        id: 'mailhub',
        label: 'Outlook',
        value: !statsLoaded ? '…' : mhOnline ? `${mhAvail}/${mhTotal}` : t('离线', 'Offline'),
        tone: !statsLoaded ? 'neutral' : mhOnline ? 'emerald' : 'rose',
      },
      ...(channels?.icloud.online
        ? [{ id: 'icloud', label: t('iCloud 新号', 'iCloud Fresh'), value: channels.icloud.fresh, tone: 'violet' as const }]
        : []),
    ]);
  }, [onSummary, stats.total, stats.fresh, stats.allocated, statsLoaded, mhOnline, mhAvail, mhTotal, channels?.icloud.online, channels?.icloud.fresh, t]);

  const hubActionItems = [
    {
      id: 'copy-list',
      label: t(`复制当前列表 (${sortedItems.length})`, `Copy Current List (${sortedItems.length})`),
      hint: t('直接复制当前已加载的原料内容', 'Copy all loaded items to clipboard'),
      icon: <Copy className="h-3.5 w-3.5" />,
      disabled: !sortedItems.length,
      onSelect: () => void handleCopyMaterials(sortedItems),
    },
    {
      id: 'mh-pull',
      label: t('从 MailHub 拉取入仓', 'Pull from MailHub'),
      hint: mhOnline
        ? t(`在线可用 ${mhAvail} / ${mhTotal}`, `Online ${mhAvail} / ${mhTotal}`)
        : t('需要 :3100 在线', 'Requires :3100 online'),
      icon: <CloudDownload className="h-3.5 w-3.5 text-sky-500" />,
      disabled: busy,
      onSelect: () => void handleMailHub('pull'),
    },
    {
      id: 'mh-sync',
      label: t('同步本地原料到 MailHub', 'Sync Local to MailHub'),
      hint: t('推送本机邮箱至接码中枢', 'Push local emails to MailHub'),
      icon: <CloudUpload className="h-3.5 w-3.5 text-emerald-500" />,
      disabled: busy,
      onSelect: () => void handleMailHub('sync'),
    },
    {
      id: 'clear',
      label: t('按状态批量清理', 'Clear by Status'),
      hint: t('清理已分发 / 失败 / 已成功记录', 'Remove allocated / failed / success records'),
      icon: <Trash2 className="h-3.5 w-3.5" />,
      danger: true,
      disabled: busy,
      onSelect: () => setClearOpen(true),
    },
  ];

  const allItemsSelected = sortedItems.length > 0 && sortedItems.every((it) => selectedIds[it.id]);
  const someItemsSelected = sortedItems.some((it) => selectedIds[it.id]) && !allItemsSelected;

  const resetFilters = () => {
    setQuery('');
    setStatusFilter('all');
    setTypeFilter('all');
    setLimit(100);
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      {/* 自适应筛选与动作栏 */}
      <Card className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <SearchInput
            value={query}
            onChange={(val) => {
              setQuery(val);
              setLimit(100);
            }}
            placeholder={t('搜邮箱 / 内容 / 目标工程…', 'Search email / content / target...')}
            inputRef={searchInputRef}
            size="sm"
            className="min-w-[150px] max-w-[230px] flex-1"
          />
          <SelectMenu
            size="sm"
            value={statusFilter}
            onChange={(val) => {
              setStatusFilter(val);
              setLimit(100);
            }}
            className="w-28 shrink-0"
            options={[
              { value: 'all', label: t('全部状态', 'All Status') },
              { value: 'fresh', label: t('可用新料', 'Fresh') },
              { value: 'allocated', label: t('已分发', 'Allocated') },
              { value: 'success', label: t('已成功', 'Success') },
              { value: 'failed', label: t('已失败', 'Failed') },
            ]}
          />
          <SelectMenu
            size="sm"
            value={typeFilter}
            onChange={(val) => {
              setTypeFilter(val);
              setLimit(100);
            }}
            className="w-28 shrink-0"
            options={[
              { value: 'all', label: t('全部类型', 'All Types') },
              { value: 'account', label: t('邮箱账号', 'Email') },
              { value: 'proxy', label: t('代理节点', 'Proxy') },
              { value: 'token', label: 'Token' },
            ]}
          />
          {hasActiveFilter && (
            <button
              type="button"
              onClick={resetFilters}
              title={t('重置筛选条件', 'Reset filters')}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <ActionMenu
            label={t('更多', 'More')}
            icon={<CloudDownload className="h-3.5 w-3.5" />}
            items={hubActionItems}
            disabled={busy}
          />
          <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            <span>{t('批量入库', 'Import')}</span>
          </Button>
          <Button variant="primary" size="sm" onClick={() => setDispatchOpen(true)}>
            <Send className="h-3.5 w-3.5" />
            <span>{t('精准分发', 'Dispatch')}</span>
          </Button>
        </div>
      </Card>

      {/* MailHub 通道拉取异常提示 */}
      {channelsError && (
        <div className="flex shrink-0 items-center justify-between gap-2 rounded-lg border border-amber-300/80 bg-amber-50/85 px-3 py-1.5 text-xs text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/35 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              {t(
                'MailHub 三路实时通道状态拉取失败（Outlook / iCloud / 自有域），请检查本机 :3100 服务或重试。',
                'Failed to load MailHub live channel status (Outlook / iCloud / Custom Domain). Check local :3100 service or retry.'
              )}
            </span>
          </div>
          <Button variant="secondary" size="sm" onClick={() => void loadMeta()}>
            <RotateCcw className="h-3 w-3" />
            <span>{t('重试', 'Retry')}</span>
          </Button>
        </div>
      )}

      {/* 勾选批量操作条 */}
      {pickedItems.length > 0 && (
        <div className="flex shrink-0 items-center justify-between rounded-lg border border-sky-200/80 bg-sky-50/70 px-3 py-1.5 text-xs dark:border-sky-900/50 dark:bg-sky-950/30">
          <span className="font-medium text-sky-900 dark:text-sky-200">
            {isEn ? (
              <>
                Selected <span className="font-mono font-semibold">{pickedItems.length}</span> items
              </>
            ) : (
              <>
                已勾选 <span className="font-mono font-semibold">{pickedItems.length}</span> 条原料
              </>
            )}
          </span>
          <div className="flex items-center gap-1.5">
            <Button variant="secondary" size="sm" onClick={() => void handleCopyMaterials(pickedItems)}>
              <Copy className="h-3 w-3" />
              <span>{t('复制已选', 'Copy')}</span>
            </Button>
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => void handleBatchResetFresh()}>
              <RotateCcw className="h-3 w-3" />
              <span>{t('重置为新料', 'Reset Fresh')}</span>
            </Button>
            <Button variant="danger" size="sm" disabled={busy} onClick={() => void handleBatchDelete()}>
              <Trash2 className="h-3 w-3" />
              <span>{t('批量删除', 'Delete')}</span>
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setSelectedIds({})}>
              <X className="h-3 w-3" />
              <span>{t('取消', 'Cancel')}</span>
            </Button>
          </div>
        </div>
      )}

      {/* 库存表（严格 flex-1 min-h-0 内部滚动 + sticky thead） */}
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {itemsLoading && items.length === 0 ? (
          <div className="min-h-0 flex-1 space-y-2 overflow-hidden p-4">
            <div className="h-8 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800/70" />
            {Array.from({ length: 7 }).map((_, idx) => (
              <div key={idx} className="h-9 animate-pulse rounded-lg bg-zinc-100/70 dark:bg-zinc-800/40" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6">
            {hasActiveFilter ? (
              <EmptyState
                icon={<Database className="h-4 w-4" />}
                title={t('当前筛选条件下无匹配原料', 'No matching items')}
                description={t(
                  '尝试清空关键词或切换状态/类型筛选项，以查看原料仓全部库存。',
                  'Clear search or change status/type filters to view full warehouse inventory.'
                )}
                action={
                  <Button variant="secondary" size="sm" onClick={resetFilters}>
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{t('重置全部筛选', 'Reset Filters')}</span>
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={<Database className="h-4 w-4" />}
                title={
                  mhOnline && mhTotal > 0
                    ? t(
                        `本地原料仓为空（本机 MailHub :3100 当前有 ${mhAvail}/${mhTotal} 个在线邮箱）`,
                        `Local warehouse is empty (MailHub :3100 has ${mhAvail}/${mhTotal} emails online)`
                      )
                    : t('原料仓暂无记录', 'Warehouse is empty')
                }
                description={t(
                  '支持批量粘贴邮箱/代理，或一键从本机 MailHub (:3100) 拉取在线邮箱入仓后精准分发给任意子工程。',
                  'Bulk import emails or proxies, or pull directly from local MailHub (:3100) and dispatch atomically to any site project.'
                )}
                action={
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {mhOnline && (
                      <Button variant="primary" size="sm" disabled={busy} onClick={() => void handleMailHub('pull')}>
                        <CloudDownload className="h-3.5 w-3.5" />
                        <span>{t('立即从 MailHub 拉取入仓', 'Pull from MailHub')}</span>
                      </Button>
                    )}
                    <Button variant={mhOnline ? 'secondary' : 'primary'} size="sm" onClick={() => setImportOpen(true)}>
                      {t('立即批量入库', 'Import Items')}
                    </Button>
                  </div>
                }
              />
            )}
          </div>
        ) : (
          <>
            <div className="stream-scroller min-h-0 flex-1 overflow-auto">
              <table className="studio-table w-full table-fixed text-left text-xs">
                <colgroup>
                  <col className="w-11" />
                  <col className="w-[78px]" />
                  <col />
                  <col className="w-[100px]" />
                  <col className="w-[17%]" />
                  <col className="w-[124px]" />
                  <col className="w-[84px]" />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-[var(--bg-surface)]/95 backdrop-blur-xs shadow-[inset_0_-1px_0_0_var(--border-hairline)]">
                  <tr className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
                    <th className="px-3 py-2.5">
                      <Checkbox
                        checked={allItemsSelected}
                        indeterminate={someItemsSelected}
                        onChange={(checked) => {
                          const next: Record<string, boolean> = {};
                          if (checked) {
                            for (const it of sortedItems) next[it.id] = true;
                          }
                          setSelectedIds(next);
                        }}
                        ariaLabel={t('全选当前原料列表', 'Select all items')}
                      />
                    </th>
                    <th className="whitespace-nowrap px-3 py-2.5 font-medium">
                      <button
                        type="button"
                        onClick={() => toggleSort('type')}
                        className={cn(
                          'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                          sortBy === 'type' && 'text-zinc-900 dark:text-zinc-100'
                        )}
                      >
                        <span>{t('类型', 'Type')}</span>
                        {renderSortIcon('type')}
                      </button>
                    </th>
                    <th className="whitespace-nowrap px-3 py-2.5 font-medium">
                      <button
                        type="button"
                        onClick={() => toggleSort('content')}
                        className={cn(
                          'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                          sortBy === 'content' && 'text-zinc-900 dark:text-zinc-100'
                        )}
                      >
                        <span>{t('原料内容 / 邮箱', 'Content / Email')}</span>
                        {renderSortIcon('content')}
                      </button>
                    </th>
                    <th className="whitespace-nowrap px-3 py-2.5 font-medium">
                      <button
                        type="button"
                        onClick={() => toggleSort('status')}
                        className={cn(
                          'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                          sortBy === 'status' && 'text-zinc-900 dark:text-zinc-100'
                        )}
                      >
                        <span>{t('状态', 'Status')}</span>
                        {renderSortIcon('status')}
                      </button>
                    </th>
                    <th className="whitespace-nowrap px-3 py-2.5 font-medium">
                      <button
                        type="button"
                        onClick={() => toggleSort('target')}
                        className={cn(
                          'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                          sortBy === 'target' && 'text-zinc-900 dark:text-zinc-100'
                        )}
                      >
                        <span>{t('已分发至', 'Dispatched To')}</span>
                        {renderSortIcon('target')}
                      </button>
                    </th>
                    <th className="whitespace-nowrap px-3 py-2.5 font-medium">
                      <button
                        type="button"
                        onClick={() => toggleSort('created_at')}
                        className={cn(
                          'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                          sortBy === 'created_at' && 'text-zinc-900 dark:text-zinc-100'
                        )}
                      >
                        <span>{t('入库时间', 'Added At')}</span>
                        {renderSortIcon('created_at')}
                      </button>
                    </th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">{t('操作', 'Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                  {sortedItems.map((it) => {
                    const text = it.content || it.email || it.value || '—';
                    const target = it.allocated_to || it.dispatched_to || '—';
                    const smDef = STATUS_META[it.status];
                    const sm = smDef
                      ? { text: isEn ? smDef.en : smDef.zh, tone: smDef.tone }
                      : { text: it.status, tone: 'neutral' as const };
                    return (
                      <tr key={it.id} className="hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40">
                        <td className={cn('px-3', rowPad)}>
                          <Checkbox
                            checked={Boolean(selectedIds[it.id])}
                            onChange={(checked) => setSelectedIds((p) => ({ ...p, [it.id]: checked }))}
                            ariaLabel={t(`勾选原料 ${text}`, `Select ${text}`)}
                          />
                        </td>
                        <td className={cn('whitespace-nowrap px-3', rowPad)}><Badge tone="neutral">{getTypeLabel(it.type, isEn)}</Badge></td>
                        <td className={cn('px-3 font-mono text-zinc-800 dark:text-zinc-200', rowPad)}>
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="min-w-0 flex-1 truncate" title={text}>{text}</span>
                            <CopyButton text={text} className="shrink-0" />
                          </div>
                        </td>
                        <td className={cn('whitespace-nowrap px-3', rowPad)}>
                          <Badge tone={sm.tone}>{sm.text}</Badge>
                        </td>
                        <td className={cn('px-3 font-mono text-zinc-500', rowPad)}>
                          <span className="block truncate" title={target}>{target}</span>
                        </td>
                        <td
                          className={cn('px-3 font-mono text-[11px] whitespace-nowrap text-zinc-500 dark:text-zinc-400', rowPad)}
                          title={it.created_at || ''}
                        >
                          {formatLocalTime(it.created_at)}
                        </td>
                        <td className={cn('px-3 text-right', rowPad)}>
                          <div className="inline-flex items-center gap-1">
                            {it.status !== 'fresh' && (
                              <button
                                type="button"
                                onClick={() => handleResetStatus(it.id)}
                                className="rounded p-1 text-zinc-400 hover:bg-emerald-50 hover:text-emerald-600 dark:hover:bg-emerald-950/40 cursor-pointer"
                                title={t('重置为可用新料 (fresh)', 'Reset to Fresh')}
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteOne(it.id)}
                              className="rounded p-1 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 cursor-pointer"
                              title={t('删除', 'Delete')}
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
            {totalItems > items.length && (
              <div className="flex shrink-0 items-center justify-between border-t border-zinc-200/80 px-4 py-2 text-xs text-zinc-500 dark:border-zinc-800">
                <span>
                  {t(`已显示 ${items.length} / ${totalItems} 条`, `Showing ${items.length} / ${totalItems}`)}
                  {limit >= MAX_ITEMS_LIMIT
                    ? t('（已达单次查询上限 1000 条，请用筛选缩小范围）', ' (max 1000 per query; use filters to narrow down)')
                    : ''}
                </span>
                {limit < MAX_ITEMS_LIMIT && (
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setLimit((n) => Math.min(n + 200, MAX_ITEMS_LIMIT))}
                    >
                      {t('加载更多 (+200)', 'Load more (+200)')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setLimit(Math.min(Math.max(totalItems, MAX_ITEMS_LIMIT), MAX_ITEMS_LIMIT))}
                    >
                      {totalItems > MAX_ITEMS_LIMIT
                        ? t(`加载至上限 (${MAX_ITEMS_LIMIT})`, `Load up to ${MAX_ITEMS_LIMIT}`)
                        : t('显示全部', 'Show all')}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </Card>

      {/* 入库弹窗 */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title={t('批量入库原料', 'Bulk Import Items')}
        subtitle={t(
          '支持多行文本粘贴或直接载入本地 .txt / .csv 文件（自动按行去重，兼容 email----password 等标准格式）。',
          'Paste multiline text or load a local .txt / .csv file. Duplicates are skipped automatically; supports email----password format.'
        )}
        footer={
          <>
            <Button variant="secondary" onClick={() => setImportOpen(false)}>{t('取消', 'Cancel')}</Button>
            <Button variant="primary" disabled={busy || !importText.trim()} onClick={handleImport}>
              {importPreviewCount.unique > 0
                ? t(`确认入库 (${importPreviewCount.unique} 条)`, `Import (${importPreviewCount.unique})`)
                : t('确认入库', 'Import')}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-medium">{t('原料类型：', 'Item Type:')}</span>
              <SelectMenu
                size="sm"
                value={importType}
                onChange={setImportType}
                className="w-40"
                options={[
                  { value: 'account', label: t('邮箱账号 (account)', 'Email Account') },
                  { value: 'proxy', label: t('代理节点 (proxy)', 'Proxy Node') },
                  { value: 'token', label: t('凭据令牌 (token)', 'Token') },
                ]}
              />
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.csv,.log"
                className="hidden"
                onChange={(e) => {
                  handleImportFileChange(e.target.files?.[0] || null);
                  e.target.value = '';
                }}
              />
              <Button variant="secondary" size="sm" onClick={() => fileInputRef.current?.click()}>
                <FileUp className="h-3.5 w-3.5" />
                <span>{t('从文件导入 (.txt)', 'Load File (.txt)')}</span>
              </Button>
              {importPreviewCount.raw > 0 && (
                <Badge tone="blue" className="font-mono">
                  {importPreviewCount.raw !== importPreviewCount.unique
                    ? t(
                        `有效 ${importPreviewCount.unique} 条（去重 ${importPreviewCount.raw - importPreviewCount.unique}）`,
                        `${importPreviewCount.unique} valid (${importPreviewCount.raw - importPreviewCount.unique} dupes)`
                      )
                    : t(`有效 ${importPreviewCount.unique} 条`, `${importPreviewCount.unique} valid`)}
                </Badge>
              )}
            </div>
          </div>
          <textarea
            rows={8}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder={t(
              '每行一条原料，或点击右上角从本地 .txt 文件载入…',
              'One item per line, or load from a local .txt file above...'
            )}
            className="w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] p-3 font-mono text-xs focus:border-zinc-400 focus:outline-none dark:border-zinc-700"
          />
        </div>
      </Modal>

      {/* 按状态清理弹窗 */}
      <Modal
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title={t('按状态批量清理原料', 'Clear Items by Status')}
        subtitle={t(
          '此操作将从 material_hub.json 移除选中状态的记录，请谨慎选择。',
          'Removes all records matching the selected status from material_hub.json.'
        )}
        footer={
          <>
            <Button variant="secondary" onClick={() => setClearOpen(false)}>{t('取消', 'Cancel')}</Button>
            <Button variant="danger" disabled={busy} onClick={handleClearByStatus}>{t('确认清理', 'Clear')}</Button>
          </>
        }
      >
        <div className="space-y-2 text-xs">
          <label className="font-medium">{t('待清理状态', 'Target Status')}</label>
          <SelectMenu
            value={clearStatus}
            onChange={setClearStatus}
            className="w-full"
            options={[
              { value: 'allocated', label: t('已分发 (allocated)', 'Allocated') },
              { value: 'failed', label: t('已失败 (failed)', 'Failed') },
              { value: 'success', label: t('已成功 (success)', 'Success') },
              { value: 'fresh', label: t('可用新料 (fresh)', 'Fresh') },
            ]}
          />
        </div>
      </Modal>

      {/* 右侧精准分发抽屉 */}
      <Drawer
        open={dispatchOpen}
        onClose={() => setDispatchOpen(false)}
        title={t('精准分发至子工程', 'Dispatch to Site Project')}
        subtitle={t(
          '支持「本地原料仓」「iCloud 实时别名」「自有域 Catch-all」三路按需原子写入目标 accounts.txt。',
          'Atomically writes items to target accounts.txt from Local Warehouse, iCloud Live Aliases, or Custom Domain Catch-all.'
        )}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDispatchOpen(false)}>{t('取消', 'Cancel')}</Button>
            <Button
              variant="primary"
              disabled={busy || !dispatchProj || (dispatchChannel === 'custom_domain' && !dispatchDomain.trim())}
              onClick={handleDispatch}
            >
              {t('立即原子分发', 'Dispatch Now')}
            </Button>
          </>
        }
      >
        <div className="space-y-4 text-xs">
          <div className="space-y-1.5">
            <label className="font-medium">{t('弹药来源通道', 'Source Channel')}</label>
            <div className="grid grid-cols-3 gap-1.5">
              {[
                {
                  id: 'local' as const,
                  label: t('本地原料仓', 'Warehouse'),
                  sub: t(`新料 ${Number(stats.fresh ?? 0)}`, `Fresh ${Number(stats.fresh ?? 0)}`),
                },
                {
                  id: 'icloud' as const,
                  label: t('iCloud 直连', 'iCloud Live'),
                  sub: t(`新号 ${channels?.icloud.fresh ?? 0}`, `Fresh ${channels?.icloud.fresh ?? 0}`),
                },
                {
                  id: 'custom_domain' as const,
                  label: t('自有域生成', 'Custom Domain'),
                  sub: t(
                    `${channels?.custom_domain.domains.length ?? 0} 域`,
                    `${channels?.custom_domain.domains.length ?? 0} domains`
                  ),
                },
              ].map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setDispatchChannel(ch.id)}
                  className={cn(
                    'rounded-lg border px-2 py-2 text-left transition-all cursor-pointer',
                    dispatchChannel === ch.id
                      ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-500 dark:bg-zinc-800 dark:text-zinc-50'
                      : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300'
                  )}
                >
                  <div className="font-semibold">{ch.label}</div>
                  <div className="mt-0.5 font-mono text-[10px] opacity-75">{ch.sub}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="font-medium">{t('目标子工程', 'Target Project')}</label>
            <SelectMenu
              value={dispatchProj}
              onChange={setDispatchProj}
              className="w-full"
              options={projects.map((p) => ({ value: p, label: p }))}
              placeholder={t('选择子工程', 'Select project')}
            />
          </div>

          {dispatchChannel === 'local' && (
            <div className="space-y-1.5">
              <label className="font-medium">{t('原料类型', 'Item Type')}</label>
              <SelectMenu
                value={dispatchType}
                onChange={setDispatchType}
                className="w-full"
                options={[
                  { value: 'account', label: t('邮箱账号 (account)', 'Email Account') },
                  { value: 'proxy', label: t('代理节点 (proxy)', 'Proxy Node') },
                  { value: 'token', label: t('凭据令牌 (token)', 'Token') },
                ]}
              />
            </div>
          )}

          {dispatchChannel === 'icloud' && (
            <div className="rounded-lg border border-violet-200/80 bg-violet-50/70 p-2.5 text-[11px] text-violet-900 dark:border-violet-800/60 dark:bg-violet-950/30 dark:text-violet-200">
              {isEn ? (
                <>
                  Selects unused active iCloud aliases directly from MailHub (:3100) (remaining:{' '}
                  <strong>{channels?.icloud.fresh ?? 0}</strong>) without copying into local JSON.
                </>
              ) : (
                <>
                  直连 MailHub (:3100) 挑选全新未使用且未分配给目标站的活跃 iCloud 别名（当前剩余{' '}
                  <strong>{channels?.icloud.fresh ?? 0}</strong>），不复制进本地 JSON。
                </>
              )}
            </div>
          )}

          {dispatchChannel === 'custom_domain' && (
            <div className="space-y-1.5">
              <label className="font-medium">{t('自有域名（Catch-all 全收）', 'Custom Domain (Catch-all)')}</label>
              <input
                value={dispatchDomain}
                onChange={(e) => setDispatchDomain(e.target.value)}
                placeholder={t(
                  '例如：mail.example.com 或 team1.example.com',
                  'e.g. mail.example.com or team1.example.com'
                )}
                className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 font-mono text-xs dark:border-zinc-700"
              />
              {(channels?.custom_domain.domains || []).length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {channels!.custom_domain.domains.map((dom) => (
                    <button
                      key={dom}
                      type="button"
                      onClick={() => setDispatchDomain(dom)}
                      className={cn(
                        'rounded-md border px-2 py-0.5 font-mono text-[10.5px] cursor-pointer',
                        dispatchDomain === dom
                          ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'border-zinc-200 text-zinc-500 hover:border-zinc-400 dark:border-zinc-800 dark:text-zinc-400'
                      )}
                    >
                      {dom}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="font-medium">{t(`分发数量 (1 ~ ${maxDispatchCount})`, `Quantity (1 - ${maxDispatchCount})`)}</label>
            <input
              type="number"
              min={1}
              max={maxDispatchCount}
              value={dispatchCountInput}
              onChange={(e) => setDispatchCountInput(e.target.value)}
              onBlur={() => setDispatchCountInput(String(parsedDispatchCount))}
              className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 text-sm dark:border-zinc-700"
            />
          </div>
          <div className="space-y-1.5">
            <label className="font-medium">{t('写入模式', 'Write Mode')}</label>
            <SelectMenu
              value={dispatchMode}
              onChange={setDispatchMode}
              className="w-full"
              options={[
                { value: 'append', label: t('追加至队列尾部 (append · 推荐)', 'Append to queue (Recommended)') },
                { value: 'overwrite', label: t('覆盖重写队列 (overwrite)', 'Overwrite queue') },
              ]}
            />
          </div>
        </div>
      </Drawer>
    </div>
  );
}
