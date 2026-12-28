import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  Rocket,
  RotateCcw,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getViewCache, setViewCache } from '../lib/cache';
import { copyText } from '../lib/clipboard';
import { useSlashFocus } from '../lib/hooks';
import { useI18n } from '../lib/i18n';
import type { AccountLedgerItem, AccountsLedgerResponse, ConsoleMeta, RouteId } from '../types';
import type { AssetStatPill } from './KeysVaultPage';
import {
  ActionMenu,
  Badge,
  Button,
  Card,
  Checkbox,
  CopyButton,
  EmptyState,
  Modal,
  SearchInput,
  SelectMenu,
  cn,
  useConfirm,
  useToast,
} from '../components/UiPrimitives';

function maskSecret(val: string): string {
  const s = (val || '').trim();
  if (!s) return '—';
  if (s.length <= 12) return `${s.slice(0, 4)}***`;
  return `${s.slice(0, 8)}...${s.slice(-4)}`;
}

function formatAccountKind(kind: string, isEn = false): string {
  if (isEn) return kind || 'Account';
  return kind === 'Account' ? '账号' : kind || '账号';
}

type AccountSortKey = 'time' | 'project' | 'email' | 'credential';

const TIMESTAMP_LIKE_RE =
  /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

function parseAccountTimeMs(raw: string): number | null {
  const s = (raw || '').trim();
  if (!s) return null;
  if (/^\d{10}$/.test(s)) return Number(s) * 1000;
  if (/^\d{13}$/.test(s)) return Number(s);
  const m = TIMESTAMP_LIKE_RE.exec(s);
  if (!m) return null;
  const iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}T${(m[4] || '00').padStart(2, '0')}:${m[5] || '00'}:${m[6] || '00'}`;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

function csvCell(val: unknown): string {
  const s = String(val ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildLocalAccountsExport(
  rows: AccountLedgerItem[],
  fmt: 'csv' | 'bitwarden' | 'json' | 'txt',
  isPro = false
): { filename: string; content: string } {
  const now = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const ts = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  if (fmt === 'json') {
    return {
      filename: `accounts_selected_${ts}.json`,
      content: JSON.stringify({ total: rows.length, accounts: rows }, null, 2),
    };
  }
  if (fmt === 'txt') {
    const lines = rows.map((it) =>
      isPro
        ? `${it.email || ''}----${it.password || ''}----${it.credential || ''}----${it.ip || ''}----${it.project || ''}----${it.created_at || ''}`
        : `${it.email || ''}----${it.password || ''}----${it.credential || ''}----${it.created_at || ''}`
    );
    return {
      filename: `accounts_selected_${ts}.txt`,
      content: lines.join('\n') + (lines.length ? '\n' : ''),
    };
  }
  if (fmt === 'bitwarden') {
    const header =
      'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp';
    const lines = rows.map((it) =>
      [
        it.project || 'AutoRegister',
        '0',
        'login',
        `${it.project || 'account'} (${it.email || ''})`,
        `Credential: ${it.credential || ''} | Created: ${it.created_at || ''}`,
        '',
        '0',
        '',
        it.email || '',
        it.password || '',
        '',
      ]
        .map(csvCell)
        .join(',')
    );
    return {
      filename: `bitwarden_selected_${ts}.csv`,
      content: `${header}\r\n${lines.join('\r\n')}\r\n`,
    };
  }
  const header = 'project,email,password,credential,kind,ip,created_at';
  const lines = rows.map((it) =>
    [it.project, it.email, it.password, it.credential, it.kind, it.ip, it.created_at].map(csvCell).join(',')
  );
  return {
    filename: `accounts_selected_${ts}.csv`,
    content: `${header}\r\n${lines.join('\r\n')}\r\n`,
  };
}

export function AccountsLedgerPage({
  meta,
  density,
  refreshTick,
  onNavigate,
  onSummary,
}: {
  meta: ConsoleMeta | null;
  density: 'comfortable' | 'compact';
  refreshTick: number;
  onNavigate: (r: RouteId, subTab?: string) => void;
  onSummary?: (pills: AssetStatPill[]) => void;
}) {
  const { push } = useToast();
  const confirm = useConfirm();
  const { t, isEn } = useI18n();
  const searchInputRef = useRef<HTMLInputElement>(null);
  useSlashFocus(searchInputRef);
  const cachedLedger = getViewCache<AccountsLedgerResponse>('assets:ledger');
  const [ledger, setLedger] = useState<AccountsLedgerResponse | null>(() => cachedLedger);
  const [loading, setLoading] = useState<boolean>(() => !cachedLedger);
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState('all');
  const [keyFilter, setKeyFilter] = useState<'all' | 'with_key' | 'without_key'>('all');
  const [showAllPw, setShowAllPw] = useState(false);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [selectedEmails, setSelectedEmails] = useState<Record<string, boolean>>({});
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(200);
  const [sortBy, setSortBy] = useState<AccountSortKey>('time');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const toggleSort = (key: AccountSortKey) => {
    if (sortBy === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(key);
      setSortDir(key === 'time' || key === 'credential' ? 'desc' : 'asc');
    }
  };

  useEffect(() => {
    setVisibleCount(200);
  }, [search, projectFilter, keyFilter, sortBy, sortDir]);

  const loadLedger = async () => {
    if (!ledger) setLoading(true);
    try {
      const data = await apiFetch<AccountsLedgerResponse>('/api/accounts/ledger');
      setLedger(data);
      setViewCache('assets:ledger', data);
    } catch (e) {
      push(e instanceof Error ? e.message : t('加载账号台账失败', 'Failed to load accounts ledger'), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadLedger();
  }, [refreshTick]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (ledger?.items || []).filter((it) => {
      if (projectFilter !== 'all' && it.project !== projectFilter) return false;
      if (keyFilter === 'with_key' && !it.has_key) return false;
      if (keyFilter === 'without_key' && it.has_key) return false;
      if (q && !`${it.project} ${it.email} ${it.credential} ${it.ip} ${it.kind} ${it.created_at}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    const dir = sortDir === 'asc' ? 1 : -1;
    const compareTimeDesc = (a: AccountLedgerItem, b: AccountLedgerItem): number => {
      const ta = parseAccountTimeMs(a.created_at);
      const tb = parseAccountTimeMs(b.created_at);
      if (ta !== null && tb !== null) return tb - ta;
      if (ta !== null) return -1;
      if (tb !== null) return 1;
      return 0;
    };
    return [...list].sort((a, b) => {
      if (sortBy === 'time') {
        const ta = parseAccountTimeMs(a.created_at);
        const tb = parseAccountTimeMs(b.created_at);
        // 有效时间戳始终置前，按升/降序排列；无时间戳或非时间扩展信息（如 balance:0）沉底
        if (ta !== null && tb !== null && ta !== tb) return (ta - tb) * dir;
        if (ta !== null && tb === null) return -1;
        if (ta === null && tb !== null) return 1;
        const ea = (a.created_at || a.ip || '').trim();
        const eb = (b.created_at || b.ip || '').trim();
        if (ea && !eb) return -1;
        if (!ea && eb) return 1;
        if (ea !== eb) return ea.localeCompare(eb) * dir;
        return a.project.localeCompare(b.project);
      }
      if (sortBy === 'project') {
        const c = a.project.localeCompare(b.project) * dir;
        return c !== 0 ? c : compareTimeDesc(a, b);
      }
      if (sortBy === 'email') {
        const c = (a.email || '').localeCompare(b.email || '') * dir;
        return c !== 0 ? c : compareTimeDesc(a, b);
      }
      const keyDiff = (Number(Boolean(a.has_key)) - Number(Boolean(b.has_key))) * dir;
      if (keyDiff !== 0) return keyDiff;
      const kindDiff = formatAccountKind(a.kind, isEn).localeCompare(formatAccountKind(b.kind, isEn)) * dir;
      if (kindDiff !== 0) return kindDiff;
      return compareTimeDesc(a, b);
    });
  }, [ledger, search, projectFilter, keyFilter, sortBy, sortDir, isEn]);

  const canDelete = Boolean(meta?.features.accounts_delete);
  useEffect(() => {
    const allowed = new Set(filtered.map((r) => r.id));
    setSelectedEmails((prev) => {
      let changed = false;
      const next: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (v && allowed.has(k)) next[k] = true;
        else if (v) changed = true;
      }
      return changed ? next : prev;
    });
  }, [filtered]);

  const visibleRows = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
  const pickedRows = useMemo(
    () => filtered.filter((r) => selectedEmails[r.id]),
    [filtered, selectedEmails]
  );
  const pickedEmails = useMemo(
    () => Array.from(new Set(pickedRows.map((r) => r.email).filter(Boolean))),
    [pickedRows]
  );
  const actionRows = pickedRows.length ? pickedRows : filtered;
  const hasActiveFilter = Boolean(search.trim() || projectFilter !== 'all' || keyFilter !== 'all');

  const [magpieModalOpen, setMagpieModalOpen] = useState(false);
  const [magpieProviderId, setMagpieProviderId] = useState('pro');
  const [magpieBaseUrl, setMagpieBaseUrl] = useState('');

  const triggerDownloadFile = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const handleConfirmMagpieExport = async () => {
    const base = magpieBaseUrl.trim();
    if (!base) {
      push(t('请先填写 Magpie 上游 Base URL', 'Please enter the Magpie upstream Base URL'), 'error');
      return;
    }
    const storeKey = `magpie_base_url:${magpieProviderId}`;
    try {
      window.localStorage.setItem(storeKey, base);
    } catch {
      // ignore storage quota / private mode
    }
    setExporting('magpie');
    try {
      const res = await apiFetch<{
        ok: boolean;
        count?: number;
        filename?: string;
        content?: string;
        error?: string;
      }>('/api/accounts/export-magpie', {
        method: 'POST',
        body: JSON.stringify({
          provider_id: magpieProviderId,
          base_url: base,
          site: projectFilter !== 'all' ? projectFilter : '',
        }),
      });
      if (!res?.ok) {
        throw new Error(
          res?.error ||
            t('当前版本未启用 Magpie 导出（Pro 专属）', 'Magpie export is not available in this edition')
        );
      }
      triggerDownloadFile(res.filename || 'magpie_providers.json', res.content || '{}', 'application/json;charset=utf-8');
      setMagpieModalOpen(false);
      push(
        t(
          `已生成 Magpie 供应商条目（${res.count ?? 0} 把 Key）(${res.filename})`,
          `Magpie provider exported (${res.count ?? 0} keys) (${res.filename})`
        ),
        'success'
      );
    } catch (e) {
      push(e instanceof Error ? e.message : t('Magpie 导出失败', 'Magpie export failed'), 'error');
    } finally {
      setExporting(null);
    }
  };

  const handleExport = async (fmt: 'csv' | 'bitwarden' | 'json' | 'txt' | 'magpie') => {
    const mime =
      fmt === 'magpie' || fmt === 'json'
        ? 'application/json;charset=utf-8'
        : fmt === 'txt'
          ? 'text/plain;charset=utf-8'
          : 'text/csv;charset=utf-8';
    const triggerDownload = (filename: string, content: string) => triggerDownloadFile(filename, content, mime);

    if (fmt === 'magpie') {
      // Magpie 供应商条目由服务端生成（providers.json 结构，多 Key 挂轮换池）。
      // 母港/社区版没有该接口：拿到 ok=false 就如实提示，不假装成功。
      const providerId =
        (projectFilter !== 'all' ? projectFilter : 'pro')
          .toLowerCase()
          .replace(/[^a-z0-9_-]/g, '') || 'pro';
      const storeKey = `magpie_base_url:${providerId}`;
      let remembered = '';
      try {
        remembered = window.localStorage.getItem(storeKey) || '';
      } catch {
        remembered = '';
      }
      setMagpieProviderId(providerId);
      setMagpieBaseUrl(remembered);
      setMagpieModalOpen(true);
      return;
    }

    if (pickedRows.length > 0) {
      const { filename, content } = buildLocalAccountsExport(pickedRows, fmt, meta?.edition === 'pro');
      triggerDownload(filename, content);
      push(
        t(`已导出已选 ${pickedRows.length} 条记录 (${filename})`, `Exported ${pickedRows.length} selected (${filename})`),
        'success'
      );
      return;
    }

    setExporting(fmt);
    try {
      const res = await apiFetch<{ ok: boolean; count: number; filename: string; content: string }>(
        '/api/accounts/export',
        {
          method: 'POST',
          body: JSON.stringify({
            format: fmt,
            project: projectFilter,
            only_with_key: keyFilter === 'with_key',
            key_filter: keyFilter,
            search: search.trim(),
          }),
        }
      );
      if (!res.count) {
        push(t('当前筛选条件下没有可导出的账号记录', 'No accounts match the current filters'), 'info');
        return;
      }
      triggerDownload(res.filename, res.content);
      push(
        t(`已导出 ${res.count} 条记录 (${res.filename})`, `Exported ${res.count} accounts (${res.filename})`),
        'success'
      );
    } catch (e) {
      push(e instanceof Error ? e.message : t('导出失败', 'Export failed'), 'error');
    } finally {
      setExporting(null);
    }
  };

  const handleCopyRows = async (mode: 'full' | 'email') => {
    if (!actionRows.length) {
      push(t('没有可复制的账号记录', 'No accounts to copy'), 'info');
      return;
    }
    const text =
      mode === 'email'
        ? actionRows.map((it) => it.email).filter(Boolean).join('\n')
        : actionRows.map((it) => `${it.email}----${it.password}----${it.credential}----${it.created_at}`).join('\n');
    const ok = await copyText(text);
    if (ok) {
      push(
        t(
          `已复制 ${actionRows.length} 条${mode === 'email' ? '邮箱地址' : '完整四列账号'}到剪贴板`,
          `Copied ${actionRows.length} ${mode === 'email' ? 'emails' : '4-column rows'}`
        ),
        'success'
      );
    } else {
      push(t('剪贴板写入失败，请使用导出功能', 'Clipboard write failed; use Export instead'), 'error');
    }
  };

  const handleBatchDelete = async () => {
    if (!pickedRows.length) return;
    const ok = await confirm({
      title: t(`移除选中的 ${pickedRows.length} 条账号记录？`, `Delete ${pickedRows.length} selected accounts?`),
      description: t(
        '仅精确移除所选站点与凭据对应的台账记录（绝不跨站点误删同邮箱），操作前自动创建 .bak 备份。',
        'Removes only the selected site & credential entries without affecting other sites. A .bak backup is created automatically.'
      ),
      confirmText: t(`确认删除 (${pickedRows.length})`, `Delete (${pickedRows.length})`),
      danger: true,
    });
    if (!ok) return;
    setDeleting(true);
    try {
      const res = await apiFetch<{ ok: boolean; removed: number }>('/api/accounts/delete', {
        method: 'POST',
        body: JSON.stringify({
          items: pickedRows.map((r) => ({
            id: r.id,
            project: r.project,
            email: r.email || '',
            credential: r.credential || '',
          })),
          emails: pickedEmails,
        }),
      });
      if ((res.removed ?? 0) <= 0) {
        push(
          t(
            '未匹配到可删除的本地记录（可能工程运行中受保护或已被移除）',
            'No removable local records matched (project may be running or already removed)'
          ),
          'info'
        );
      } else {
        push(t(`已精确移除 ${res.removed} 条账号记录`, `Removed ${res.removed} accounts`), 'success');
      }
      setSelectedEmails({});
      await loadLedger();
    } catch (e) {
      push(e instanceof Error ? e.message : t('删除失败', 'Delete failed'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  const projectOpts = [
    { value: 'all', label: t(`全部站点 (${ledger?.total || 0})`, `All Sites (${ledger?.total || 0})`) },
    ...Object.entries(ledger?.by_project || {}).map(([k, n]) => ({ value: k, label: `${k} (${n})` })),
  ];

  const rowPad = density === 'compact' ? 'py-1.5' : 'py-2.5';

  useEffect(() => {
    onSummary?.([
      {
        id: 'all',
        label: t('总账号', 'Total'),
        value: ledger?.total ?? 0,
        tone: 'neutral',
        active: keyFilter === 'all',
        onClick: () => setKeyFilter('all'),
      },
      {
        id: 'with_key',
        label: t('含 Key', 'With Key'),
        value: ledger?.with_key ?? 0,
        tone: 'emerald',
        active: keyFilter === 'with_key',
        onClick: () => setKeyFilter('with_key'),
      },
      {
        id: 'without_key',
        label: t('普通号', 'Account Only'),
        value: ledger?.without_key ?? 0,
        tone: 'blue',
        active: keyFilter === 'without_key',
        onClick: () => setKeyFilter('without_key'),
      },
    ]);
  }, [onSummary, ledger?.total, ledger?.with_key, ledger?.without_key, keyFilter, t]);

  const exportMenuItems = [
    {
      id: 'copy-full',
      label: t(`复制完整四列 (${actionRows.length})`, `Copy 4-Column Rows (${actionRows.length})`),
      hint: 'email----pw----credential----ts',
      icon: <Copy className="h-3.5 w-3.5" />,
      disabled: !filtered.length,
      onSelect: () => void handleCopyRows('full'),
    },
    {
      id: 'copy-email',
      label: t(`仅复制邮箱 (${actionRows.length})`, `Copy Emails Only (${actionRows.length})`),
      hint: t('每行一个邮箱直接粘贴复用', 'One email per line'),
      icon: <Copy className="h-3.5 w-3.5 text-sky-500" />,
      disabled: !filtered.length,
      onSelect: () => void handleCopyRows('email'),
    },
    {
      id: 'csv',
      label: t(`标准 CSV 表格 (${actionRows.length})`, `Standard CSV (${actionRows.length})`),
      hint:
        pickedRows.length > 0
          ? t(`仅导出已选 ${pickedRows.length} 条`, `Selected ${pickedRows.length} rows`)
          : t('Excel / 表格软件通用', 'Compatible with Excel / Sheets'),
      icon: <Download className="h-3.5 w-3.5" />,
      disabled: exporting !== null || !filtered.length,
      onSelect: () => void handleExport('csv'),
    },
    {
      id: 'bitwarden',
      label: `Bitwarden CSV (${actionRows.length})`,
      hint:
        pickedRows.length > 0
          ? t(`仅导出已选 ${pickedRows.length} 条`, `Selected ${pickedRows.length} rows`)
          : t('可直接导入密码管理器', 'Ready for password managers'),
      icon: <Download className="h-3.5 w-3.5" />,
      disabled: exporting !== null || !filtered.length,
      onSelect: () => void handleExport('bitwarden'),
    },
    {
      id: 'json',
      label: t(`结构化 JSON (${actionRows.length})`, `Structured JSON (${actionRows.length})`),
      hint:
        pickedRows.length > 0
          ? t(`仅导出已选 ${pickedRows.length} 条`, `Selected ${pickedRows.length} rows`)
          : t('含全部字段元数据', 'Includes all metadata fields'),
      icon: <Download className="h-3.5 w-3.5" />,
      disabled: exporting !== null || !filtered.length,
      onSelect: () => void handleExport('json'),
    },
    {
      id: 'txt',
      label: t(
        `${meta?.edition === 'pro' ? '六列标准 TXT' : '四列标准 TXT'} (${actionRows.length})`,
        `${meta?.edition === 'pro' ? '6-Col TXT' : '4-Col TXT'} (${actionRows.length})`
      ),
      hint:
        pickedRows.length > 0
          ? t(`仅导出已选 ${pickedRows.length} 条`, `Selected ${pickedRows.length} rows`)
          : 'email----pw----credential----ts',
      icon: <Download className="h-3.5 w-3.5" />,
      disabled: exporting !== null || !filtered.length,
      onSelect: () => void handleExport('txt'),
    },
    ...(meta?.edition === 'pro'
      ? [
          {
            id: 'magpie',
            label: t('Magpie 供应商条目', 'Magpie provider'),
            hint: t('providers.json 结构，多 Key 自动挂轮换池', 'providers.json, all keys as a pool'),
            icon: <Download className="h-3.5 w-3.5" />,
            disabled: exporting !== null,
            onSelect: () => void handleExport('magpie'),
          },
        ]
      : []),
  ];

  const resetFilters = () => {
    setSearch('');
    setProjectFilter('all');
    setKeyFilter('all');
  };

  const allFilteredSelected = visibleRows.length > 0 && visibleRows.every((r) => selectedEmails[r.id]);
  const someFilteredSelected = visibleRows.some((r) => selectedEmails[r.id]) && !allFilteredSelected;

  const renderSortIcon = (key: AccountSortKey) => {
    if (sortBy !== key) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    return sortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    ) : (
      <ArrowUp className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      {/* 单行筛选与统一导出栏（左筛选、右固定 2 控件，1280px 零折行） */}
      <Card className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder={t('搜邮箱 / 站点 / 凭据 / IP…', 'Search email / site / credential / IP...')}
            inputRef={searchInputRef}
            size="sm"
            className="min-w-[160px] max-w-[240px] flex-1"
          />
          <SelectMenu size="sm" value={projectFilter} onChange={setProjectFilter} options={projectOpts} className="w-36 shrink-0" />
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

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            disabled={!filtered.length}
            onClick={() => void handleCopyRows('email')}
            title={t(
              `一键复制当前${pickedRows.length > 0 ? '已选' : '筛选'} ${actionRows.length} 个邮箱地址`,
              `Copy ${actionRows.length} ${pickedRows.length > 0 ? 'selected' : 'filtered'} emails`
            )}
          >
            <Copy className="h-3.5 w-3.5" />
            <span>{t('复制邮箱', 'Emails')}</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={!filtered.length}
            onClick={() => void handleCopyRows('full')}
            title={t(
              `一键复制当前${pickedRows.length > 0 ? '已选' : '筛选'} ${actionRows.length} 条四列账号`,
              `Copy ${actionRows.length} ${pickedRows.length > 0 ? 'selected' : 'filtered'} 4-column rows`
            )}
          >
            <Copy className="h-3.5 w-3.5" />
            <span>{t('复制四列', 'Copy Rows')}</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            aria-label={showAllPw ? t('隐藏全部明文', 'Hide all secrets') : t('显示全部明文', 'Reveal all secrets')}
            aria-pressed={showAllPw}
            onClick={() => {
              setShowAllPw((v) => !v);
              setRevealedIds({});
            }}
            title={
              showAllPw
                ? t('恢复掩码隐藏全部密码与凭据', 'Mask all passwords and credentials')
                : t('一键展示当前列表全部密码与凭据明文', 'Reveal all passwords and credentials')
            }
            className={cn(
              'w-8 shrink-0 px-0!',
              showAllPw && 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
            )}
          >
            {showAllPw ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </Button>
          <ActionMenu
            variant="primary"
            icon={<Download className="h-3.5 w-3.5" />}
            label={
              exporting
                ? t('导出中…', 'Exporting...')
                : pickedRows.length > 0
                  ? t(`导出已选 (${pickedRows.length})`, `Export (${pickedRows.length})`)
                  : t(`导出 (${filtered.length})`, `Export (${filtered.length})`)
            }
            items={exportMenuItems}
            disabled={exporting !== null || !filtered.length}
          />
        </div>
      </Card>

      {/* 勾选批量操作条 */}
      {pickedRows.length > 0 && (
        <div className="flex shrink-0 items-center justify-between rounded-lg border border-sky-200/80 bg-sky-50/70 px-3 py-1.5 text-xs dark:border-sky-900/50 dark:bg-sky-950/30">
          <span className="font-medium text-sky-900 dark:text-sky-200">
            {isEn ? (
              <>
                Selected <span className="font-mono font-semibold">{pickedRows.length}</span> accounts
              </>
            ) : (
              <>
                已勾选 <span className="font-mono font-semibold">{pickedRows.length}</span> 条账号
              </>
            )}
          </span>
          <div className="flex items-center gap-1.5">
            <Button variant="secondary" size="sm" onClick={() => void handleCopyRows('email')}>
              <Copy className="h-3 w-3" />
              <span>{t('仅复制邮箱', 'Copy Emails')}</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={() => void handleCopyRows('full')}>
              <Copy className="h-3 w-3" />
              <span>{t('复制四列', 'Copy Rows')}</span>
            </Button>
            {canDelete && (
              <Button variant="danger" size="sm" disabled={deleting} onClick={() => void handleBatchDelete()}>
                <Trash2 className="h-3 w-3" />
                <span>{deleting ? t('删除中…', 'Deleting...') : t(`删除 (${pickedRows.length})`, `Delete (${pickedRows.length})`)}</span>
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => setSelectedEmails({})}>
              <X className="h-3 w-3" />
              <span>{t('取消', 'Cancel')}</span>
            </Button>
          </div>
        </div>
      )}

      {/* 账号明细表（严格 flex-1 min-h-0 内部滚动 + sticky thead） */}
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {loading && !ledger ? (
          <div className="min-h-0 flex-1 space-y-2 overflow-hidden p-4">
            <div className="h-8 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800/70" />
            {Array.from({ length: 8 }).map((_, idx) => (
              <div key={idx} className="h-9 animate-pulse rounded-lg bg-zinc-100/70 dark:bg-zinc-800/40" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6">
            {(ledger?.items?.length || 0) > 0 && hasActiveFilter ? (
              <EmptyState
                icon={<Users className="h-4 w-4" />}
                title={t('当前筛选条件下无匹配账号', 'No matching accounts')}
                description={t(
                  `全库共 ${ledger?.total ?? 0} 条记录，但当前搜索或筛选条件未命中结果。`,
                  `${ledger?.total ?? 0} total accounts in ledger, none match current filters.`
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
                icon={<Users className="h-4 w-4" />}
                title={t('暂无账号台账记录', 'No account records yet')}
                description={t(
                  '通过站点任务跑出注册成果并落盘至 results/accounts.txt 后，含密码、凭据与时间线的完整账号台账将自动汇入此处。',
                  'Completed accounts written to results/accounts.txt appear here automatically with passwords, credentials, and timestamps.'
                )}
                action={
                  <Button variant="primary" size="sm" onClick={() => onNavigate('fleet', 'projects')}>
                    <Rocket className="h-3.5 w-3.5" />
                    <span>{t('前往站点任务启动', 'Open Site Projects')}</span>
                  </Button>
                }
              />
            )}
          </div>
        ) : (
          <>
            <div className="stream-scroller min-h-0 flex-1 overflow-auto">
              <table className="studio-table w-full table-fixed text-left text-xs">
                <colgroup>
                  <col className="w-[36px]" />
                  <col className="w-[18.5%]" />
                  <col />
                  <col className="w-[12.5%]" />
                  <col className="w-[18.5%]" />
                  <col className="w-[14%]" />
                  <col className="w-[80px]" />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-[var(--bg-surface)]/95 backdrop-blur-xs shadow-[inset_0_-1px_0_0_var(--border-hairline)]">
                  <tr className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
                  <th className="w-[36px] px-2.5 py-2.5">
                    <Checkbox
                      checked={allFilteredSelected}
                      indeterminate={someFilteredSelected}
                      onChange={(checked) => {
                        const next: Record<string, boolean> = {};
                        if (checked) {
                          for (const r of visibleRows) next[r.id] = true;
                        }
                        setSelectedEmails(next);
                      }}
                      ariaLabel={t('全选当前可见账号', 'Select all visible accounts')}
                    />
                  </th>
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('project')}
                      title={t('按站点名称排序', 'Sort by site')}
                      className={cn(
                        'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                        sortBy === 'project' && 'text-zinc-900 dark:text-zinc-100'
                      )}
                    >
                      <span>{t('站点 / 工程', 'Site')}</span>
                      {renderSortIcon('project')}
                    </button>
                  </th>
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('email')}
                      title={t('按账号邮箱排序', 'Sort by email')}
                      className={cn(
                        'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                        sortBy === 'email' && 'text-zinc-900 dark:text-zinc-100'
                      )}
                    >
                      <span>{t('账号邮箱', 'Email')}</span>
                      {renderSortIcon('email')}
                    </button>
                  </th>
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">{t('密码', 'Password')}</th>
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('credential')}
                      title={t('按含 Key 产物与类型排序', 'Sort by credential type')}
                      className={cn(
                        'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                        sortBy === 'credential' && 'text-zinc-900 dark:text-zinc-100'
                      )}
                    >
                      <span>{t('凭据 / 产物', 'Credential')}</span>
                      {renderSortIcon('credential')}
                    </button>
                  </th>
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('time')}
                      title={t('按时间排序（点击切换最新优先 / 最早优先）', 'Sort by time (newest / oldest)')}
                      className={cn(
                        'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                        sortBy === 'time' && 'text-zinc-900 dark:text-zinc-100'
                      )}
                    >
                      <span>{t('出口 IP / 时间', 'IP / Time')}</span>
                      {renderSortIcon('time')}
                    </button>
                  </th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">{t('快捷复制', 'Copy')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                {filtered.slice(0, visibleCount).map((it) => {
                  const showRow = revealedIds[it.id] !== undefined ? Boolean(revealedIds[it.id]) : showAllPw;
                  const fullRow = `${it.email}----${it.password}----${it.credential}----${it.created_at}`;
                  return (
                    <tr key={it.id} className="hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40">
                      <td className={cn('px-2.5', rowPad)}>
                        <Checkbox
                          checked={Boolean(selectedEmails[it.id])}
                          onChange={(checked) => setSelectedEmails((p) => ({ ...p, [it.id]: checked }))}
                          ariaLabel={t(`勾选 ${it.email || it.project}`, `Select ${it.email || it.project}`)}
                        />
                      </td>
                      <td className={cn('px-3 font-mono font-medium text-zinc-900 dark:text-zinc-100', rowPad)}>
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="min-w-0 truncate" title={it.project}>{it.project}</span>
                          {it.has_key && <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-500" />}
                        </div>
                      </td>
                      <td className={cn('px-3 font-mono text-zinc-700 dark:text-zinc-300', rowPad)}>
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="min-w-0 flex-1 truncate" title={it.email || ''}>{it.email || '—'}</span>
                          {it.email && <CopyButton text={it.email} className="shrink-0" />}
                        </div>
                      </td>
                      <td className={cn('px-3 font-mono text-zinc-600 dark:text-zinc-400', rowPad)}>
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span
                            title={showRow ? it.password || '' : ''}
                            className={cn(
                              'min-w-0 flex-1 truncate',
                              showRow && it.password && 'select-all text-zinc-900 dark:text-zinc-100'
                            )}
                          >
                            {showRow ? it.password || '—' : it.password ? '••••••••' : '—'}
                          </span>
                          {it.password && (
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setRevealedIds((p) => ({ ...p, [it.id]: !showRow }))}
                                className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                                title={showRow ? t('隐藏明文', 'Hide') : t('显示明文', 'Reveal')}
                              >
                                {showRow ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                              </button>
                              <CopyButton text={it.password} />
                            </div>
                          )}
                        </div>
                      </td>
                      <td className={cn('px-3', rowPad)}>
                        <div className="flex min-w-0 items-center gap-1.5">
                          <Badge tone={it.has_key ? 'emerald' : 'neutral'} className="shrink-0">
                            {formatAccountKind(it.kind, isEn)}
                          </Badge>
                          <span
                            title={
                              it.credential
                                ? showRow
                                  ? t(`${it.credential}（点击复制）`, `${it.credential} (click to copy)`)
                                  : t('点击复制明文凭据', 'Click to copy credential')
                                : ''
                            }
                            onClick={() => {
                              if (!it.credential) return;
                              void copyText(it.credential).then((ok) => {
                                if (ok) push(t('已复制凭据', 'Credential copied'), 'success');
                              });
                            }}
                            className={cn(
                              'min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400',
                              showRow && it.credential && 'select-all text-zinc-800 dark:text-zinc-200',
                              it.credential && 'cursor-pointer hover:text-sky-600 dark:hover:text-sky-400'
                            )}
                          >
                            {showRow ? it.credential || '—' : maskSecret(it.credential)}
                          </span>
                        </div>
                      </td>
                      <td className={cn('whitespace-nowrap px-3 font-mono text-[11px] text-zinc-500 dark:text-zinc-400', rowPad)}>
                        <div className="truncate" title={it.created_at || ''}>{it.created_at || '—'}</div>
                        {it.ip && <div className="truncate text-[10px] text-zinc-400 dark:text-zinc-500">IP: {it.ip}</div>}
                      </td>
                      <td className={cn('whitespace-nowrap px-3 text-right', rowPad)}>
                        <CopyButton text={fullRow} label={t('整行', 'Row')} />
                      </td>
                    </tr>
                  );
                })}
                </tbody>
              </table>
            </div>
            {filtered.length > visibleCount && (
              <div className="flex shrink-0 items-center justify-between border-t border-zinc-200/80 px-4 py-2 text-xs text-zinc-500 dark:border-zinc-800">
                <span>
                  {t(
                    `已显示 ${visibleCount} / ${filtered.length} 条记录`,
                    `Showing ${visibleCount} / ${filtered.length} records`
                  )}
                </span>
                <div className="flex items-center gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setVisibleCount((c) => c + 200)}>
                    {t('加载更多 (+200)', 'Load more (+200)')}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setVisibleCount(filtered.length)}>
                    {t('显示全部', 'Show all')}
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </Card>

      <Modal
        open={magpieModalOpen}
        onClose={() => {
          if (exporting !== 'magpie') setMagpieModalOpen(false);
        }}
        title={t('导出 Magpie 供应商配置', 'Export Magpie Provider JSON')}
        subtitle={
          projectFilter !== 'all'
            ? t(
                `仅导出当前筛选站点「${projectFilter}」下的 API Key 到 providers.json 轮换池。`,
                `Exports only API keys under filtered site "${projectFilter}" into providers.json.`
              )
            : t(
                '将当前全部站点的 API Key 打包为 Magpie providers.json 供应商条目（建议先按站点筛选防混池）。',
                'Exports API keys across all sites into a Magpie providers.json entry (filter by site first to avoid mixing pools).'
              )
        }
        maxWidth="max-w-md"
        footer={
          <>
            <Button
              variant="secondary"
              disabled={exporting === 'magpie'}
              onClick={() => setMagpieModalOpen(false)}
            >
              {t('取消', 'Cancel')}
            </Button>
            <Button
              variant="primary"
              disabled={exporting === 'magpie' || !magpieBaseUrl.trim()}
              onClick={() => void handleConfirmMagpieExport()}
            >
              <Download className="h-3.5 w-3.5" />
              <span>{exporting === 'magpie' ? t('生成中…', 'Exporting...') : t('确认导出', 'Export JSON')}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between rounded-lg border border-zinc-200/80 bg-zinc-50/70 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900/50">
            <span className="text-zinc-500 dark:text-zinc-400">{t('导出范围 / Provider ID', 'Scope / Provider ID')}</span>
            <Badge tone={projectFilter !== 'all' ? 'blue' : 'amber'} className="font-mono">
              {projectFilter !== 'all' ? projectFilter : t('全部站点 (pro)', 'All sites (pro)')}
            </Badge>
          </div>
          <div className="space-y-1.5">
            <label className="font-medium text-zinc-700 dark:text-zinc-300">
              {t('Magpie 上游 Base URL', 'Magpie Upstream Base URL')}
            </label>
            <input
              autoFocus
              value={magpieBaseUrl}
              onChange={(e) => setMagpieBaseUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && magpieBaseUrl.trim() && exporting !== 'magpie') {
                  e.preventDefault();
                  void handleConfirmMagpieExport();
                }
              }}
              placeholder="https://api.example.com/v1"
              className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 font-mono text-xs focus:border-[var(--accent-border)] focus:outline-none dark:border-zinc-700"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
