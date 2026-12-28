import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Code2,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Inbox,
  Mail,
  MoreHorizontal,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getViewCache, setViewCache } from '../lib/cache';
import { useDebouncedValue } from '../lib/hooks';
import { useI18n } from '../lib/i18n';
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
  ToggleSwitch,
  cn,
  useConfirm,
  useToast,
} from '../components/UiPrimitives';

interface MailImportFormat {
  id: string;
  label: string;
  example: string;
}

interface BuiltinMailAccount {
  id: number;
  email: string;
  provider_kind: string;
  protocol: string;
  client_id: string;
  has_password: boolean;
  has_refresh_token: boolean;
  has_link_url?: boolean;
  imap_host: string;
  imap_port: number;
  status: 'valid' | 'unknown' | 'dead';
  leased: boolean;
  leased_by: string;
  use_count: number;
  last_checked_at: number;
  last_error: string;
  created_at: number;
}

interface BuiltinMailStats {
  total: number;
  valid: number;
  unknown: number;
  dead: number;
  leased: number;
  available: number;
  by_protocol: Record<string, number>;
  by_provider?: Record<string, number>;
}

interface BuiltinMailPreviewRow {
  email: string;
  provider_kind: string;
  detected_label?: string;
  client_id: string;
  refresh_token_masked: string;
  link_url_masked?: string;
  has_password: boolean;
  imap_host: string;
}

interface BuiltinMailPreviewResult {
  format: string;
  valid_count: number;
  error_count: number;
  summary?: Record<string, number>;
  preview: BuiltinMailPreviewRow[];
  errors: Array<{ line: number; error: string }>;
}

interface InboxMessage {
  id: string;
  from: string;
  subject: string;
  received_at: string;
  excerpt: string;
  has_html?: boolean;
  candidates: Array<{ kind: string; value: string; confidence: number }>;
}

interface InboxMessageDetail extends InboxMessage {
  email: string;
  date: string;
  text: string;
  html: string;
}

const PROTOCOL_BADGE: Record<string, { zh: string; en: string; tone: 'blue' | 'violet' | 'emerald' | 'neutral' }> = {
  graph: { zh: 'Graph API', en: 'Graph API', tone: 'blue' },
  imap_xoauth2: { zh: 'IMAP-XOAUTH2', en: 'IMAP-XOAUTH2', tone: 'violet' },
  imap_plain: { zh: 'IMAP 直连', en: 'IMAP Direct', tone: 'emerald' },
  icloud_link: { zh: 'iCloud 链接', en: 'iCloud Link', tone: 'blue' },
  unknown: { zh: '待验活', en: 'Pending', tone: 'neutral' },
};

const STATUS_BADGE: Record<string, { zh: string; en: string; tone: 'emerald' | 'amber' | 'rose' }> = {
  valid: { zh: '可用', en: 'Valid', tone: 'emerald' },
  unknown: { zh: '待验活', en: 'Pending', tone: 'amber' },
  dead: { zh: '已失效', en: 'Dead', tone: 'rose' },
};

const MAIL_FORMAT_EN_OVERRIDES: Record<string, { label: string; example?: string }> = {
  auto: {
    label: 'Smart Auto-Detect (Outlook / iCloud Link / IMAP mix)',
    example: 'Paste mixed lines freely; auto-detects ---- / : / | / Tab / space delimiters & field order',
  },
  outlook_email_pass_cid_rt: {
    label: 'Outlook 4-Part: email----pass----client_id----refresh_token',
  },
  outlook_email_pass_rt_cid: {
    label: 'Outlook 4-Part (Reversed): email----pass----refresh_token----client_id',
  },
  outlook_email_cid_rt: {
    label: 'Outlook 3-Part (No Password): email----client_id----refresh_token',
  },
  imap_email_pass_host: {
    label: 'Generic IMAP: email----app_pass----imap.host[:993]',
  },
  icloud_email_link: {
    label: 'iCloud Link: email----https://inbox-link',
  },
};

function localizeMailFormat(fmt: MailImportFormat, isEn: boolean): MailImportFormat {
  if (!isEn) return fmt;
  const ov = MAIL_FORMAT_EN_OVERRIDES[fmt.id];
  if (!ov) return fmt;
  return {
    ...fmt,
    label: ov.label,
    example: ov.example || fmt.example,
  };
}

function localizeDetectedLabel(raw: string, isEn: boolean): string {
  if (!isEn) return raw;
  if (raw === 'iCloud 接码链接') return 'iCloud Link';
  return raw;
}

interface BuiltinMailCacheSnap {
  items: BuiltinMailAccount[];
  total: number;
  stats: BuiltinMailStats;
  formats: MailImportFormat[];
  provider: string;
}

const MAIL_CACHE_KEY = 'builtin_mail:snap';

export function BuiltinMailPage({
  refreshTick,
  onSummary,
}: {
  refreshTick: number;
  onSummary?: (pills: AssetStatPill[]) => void;
}) {
  const { push } = useToast();
  const confirm = useConfirm();
  const { t, isEn } = useI18n();
  const reqSeqRef = useRef(0);
  const cachedSnap = useMemo(() => getViewCache<BuiltinMailCacheSnap>(MAIL_CACHE_KEY), []);

  const [items, setItems] = useState<BuiltinMailAccount[]>(() => cachedSnap?.items || []);
  const [formats, setFormats] = useState<MailImportFormat[]>(() => cachedSnap?.formats || []);
  const [stats, setStats] = useState<BuiltinMailStats>(
    () =>
      cachedSnap?.stats || {
        total: 0,
        valid: 0,
        unknown: 0,
        dead: 0,
        leased: 0,
        available: 0,
        by_protocol: {},
        by_provider: {},
      }
  );
  const [loading, setLoading] = useState(() => !cachedSnap);
  const [totalCount, setTotalCount] = useState(() => cachedSnap?.total || 0);
  const [page, setPage] = useState(0);
  const PAGE_SIZE = 100;
  const [statusFilter, setStatusFilter] = useState('all');
  const [providerFilter, setProviderFilter] = useState<'all' | 'outlook_oauth' | 'icloud_link' | 'imap'>('all');
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query, 220);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [currentProvider, setCurrentProvider] = useState<string>(() => cachedSnap?.provider || '');
  const [verifying, setVerifying] = useState(false);
  const [switchingMode, setSwitchingMode] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 导入弹窗（默认智能无脑识别 + 实时自动预览 + 可选高级固定模板）
  const [importOpen, setImportOpen] = useState(false);
  const [importFmt, setImportFmt] = useState('auto');
  const [importDelim, setImportDelim] = useState('auto');
  const [importText, setImportText] = useState('');
  const debouncedImportText = useDebouncedValue(importText, 260);
  const [importOverwrite, setImportOverwrite] = useState(false);
  const [importAutoVerify, setImportAutoVerify] = useState(true);
  const [advancedFmtOpen, setAdvancedFmtOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [previewData, setPreviewData] = useState<BuiltinMailPreviewResult | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [importing, setImporting] = useState(false);
  const previewSeqRef = useRef(0);

  // 收件箱预览抽屉 + 原邮件全文查看器
  const [inboxEmail, setInboxEmail] = useState<string | null>(null);
  const [inboxLoading, setInboxLoading] = useState(false);
  const [inboxMsgs, setInboxMsgs] = useState<InboxMessage[]>([]);
  const [inboxMeta, setInboxMeta] = useState<{ elapsed_ms?: number; cached?: boolean }>({});
  const [inboxError, setInboxError] = useState('');
  const [activeMsg, setActiveMsg] = useState<InboxMessageDetail | null>(null);
  const [msgLoading, setMsgLoading] = useState(false);
  const [msgViewMode, setMsgViewMode] = useState<'html' | 'text' | 'raw'>('html');

  useEffect(() => {
    setPage(0);
  }, [statusFilter, providerFilter, debouncedQuery]);

  const loadData = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    try {
      const qs = new URLSearchParams({
        status: statusFilter,
        provider_kind: providerFilter,
        query: debouncedQuery.trim(),
        limit: String(PAGE_SIZE),
        offset: String(page * PAGE_SIZE),
      });
      const [res, cfg] = await Promise.all([
        apiFetch<{
          total: number;
          items: BuiltinMailAccount[];
          stats: BuiltinMailStats;
          formats?: MailImportFormat[];
        }>(`/api/mail/builtin/accounts?${qs.toString()}`),
        apiFetch<{ mail_provider?: string }>('/api/settings/config').catch(() => ({ mail_provider: '' })),
      ]);
      if (seq !== reqSeqRef.current) return;
      const nextItems = res.items || [];
      const nextTotal = Number(res.total || 0);
      setItems(nextItems);
      setTotalCount(nextTotal);
      if (res.stats) setStats(res.stats);
      if (res.formats && res.formats.length) setFormats(res.formats);
      const nextProv = cfg.mail_provider || '';
      if (nextProv) setCurrentProvider(nextProv);
      if (statusFilter === 'all' && providerFilter === 'all' && !debouncedQuery.trim() && page === 0) {
        const prevSnap = getViewCache<BuiltinMailCacheSnap>(MAIL_CACHE_KEY);
        setViewCache<BuiltinMailCacheSnap>(MAIL_CACHE_KEY, {
          items: nextItems,
          total: nextTotal,
          stats: res.stats || prevSnap?.stats || stats,
          formats: res.formats && res.formats.length ? res.formats : prevSnap?.formats || [],
          provider: nextProv || prevSnap?.provider || '',
        });
      }
    } catch (e) {
      if (seq !== reqSeqRef.current) return;
      push(e instanceof Error ? e.message : t('加载内置邮箱池失败', 'Failed to load built-in mail pool'), 'error');
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  }, [debouncedQuery, page, providerFilter, push, statusFilter, t]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshTick]);

  const [verifyProg, setVerifyProg] = useState<{ done: number; total: number; valid: number; dead: number } | null>(null);
  const verifyAbortRef = useRef(false);
  const unmountedRef = useRef(false);
  const inboxReqSeqRef = useRef(0);
  const msgReqSeqRef = useRef(0);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      verifyAbortRef.current = true;
    };
  }, []);

  const handleEnableBuiltinMode = useCallback(async () => {
    setSwitchingMode(true);
    try {
      await apiFetch('/api/settings/config', {
        method: 'POST',
        body: JSON.stringify({ mail_provider: 'builtin' }),
      });
      setCurrentProvider('builtin');
      const prevSnap = getViewCache<BuiltinMailCacheSnap>(MAIL_CACHE_KEY);
      if (prevSnap) setViewCache<BuiltinMailCacheSnap>(MAIL_CACHE_KEY, { ...prevSnap, provider: 'builtin' });
      push(
        t(
          '已切换全局邮箱通道为「内置邮箱池 (builtin)」，零 Docker 开箱即用',
          'Switched global mail provider to Built-in Mail Pool (zero Docker required)'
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
      { id: 'total', label: t('全部', 'All'), value: stats.total, tone: 'neutral', active: statusFilter === 'all', onClick: () => setStatusFilter('all') },
      {
        id: 'valid',
        label: t('可用', 'Valid'),
        value: stats.available,
        tone: 'emerald',
        active: statusFilter === 'valid',
        onClick: () => setStatusFilter((s) => (s === 'valid' ? 'all' : 'valid')),
      },
      {
        id: 'unknown',
        label: t('待验活', 'Pending'),
        value: stats.unknown,
        tone: 'amber',
        active: statusFilter === 'unknown',
        onClick: () => setStatusFilter((s) => (s === 'unknown' ? 'all' : 'unknown')),
      },
      {
        id: 'dead',
        label: t('失效', 'Dead'),
        value: stats.dead,
        tone: 'rose',
        active: statusFilter === 'dead',
        onClick: () => setStatusFilter((s) => (s === 'dead' ? 'all' : 'dead')),
      },
      ...(currentProvider && currentProvider !== 'builtin'
        ? [
            {
              id: 'switch-builtin',
              label: switchingMode
                ? t('切换中…', 'Switching...')
                : t(`当前 ${currentProvider} · 切为内置`, `Using ${currentProvider} · Switch to Built-in`),
              value: '',
              tone: 'violet' as const,
              onClick: () => void handleEnableBuiltinMode(),
            },
          ]
        : []),
    ]);
  }, [onSummary, stats, statusFilter, currentProvider, switchingMode, handleEnableBuiltinMode, t]);

  const selectedEmails = useMemo(
    () => items.filter((it) => selected[it.email]).map((it) => it.email),
    [items, selected]
  );
  const allSelected = items.length > 0 && selectedEmails.length === items.length;
  const someSelected = selectedEmails.length > 0 && selectedEmails.length < items.length;

  const localizedFormats = useMemo(
    () => formats.map((f) => localizeMailFormat(f, isEn)),
    [formats, isEn]
  );

  const activeFormatMeta = useMemo(
    () => localizedFormats.find((f) => f.id === importFmt),
    [localizedFormats, importFmt]
  );

  // 粘贴/载入文本后自动触发实时解析预览（260ms 防抖），真正无脑粘贴即看结果
  useEffect(() => {
    if (!importOpen) return;
    const raw = debouncedImportText.trim();
    if (!raw) {
      setPreviewData(null);
      setPreviewing(false);
      return;
    }
    const seq = ++previewSeqRef.current;
    setPreviewing(true);
    apiFetch<BuiltinMailPreviewResult>('/api/mail/builtin/preview', {
      method: 'POST',
      body: JSON.stringify({
        text: raw,
        format: importFmt,
        delimiter: importDelim,
        limit: 8,
      }),
    })
      .then((res) => {
        if (seq === previewSeqRef.current) setPreviewData(res);
      })
      .catch(() => {
        if (seq === previewSeqRef.current) setPreviewData(null);
      })
      .finally(() => {
        if (seq === previewSeqRef.current) setPreviewing(false);
      });
  }, [debouncedImportText, importDelim, importFmt, importOpen]);

  const handleImport = async () => {
    if (!importText.trim()) return;
    setImporting(true);
    try {
      const res = await apiFetch<{
        added: number;
        updated: number;
        skipped: number;
        imported_emails?: string[];
        error_count: number;
      }>('/api/mail/builtin/import', {
        method: 'POST',
        body: JSON.stringify({
          text: importText,
          format: importFmt,
          delimiter: importDelim,
          overwrite_existing: importOverwrite,
        }),
      });
      const changed = res.added + res.updated;
      push(
        t(
          `入库完成：新增 ${res.added}，更新 ${res.updated}，重复跳过 ${res.skipped}` +
            (res.error_count > 0 ? `，无法识别 ${res.error_count}` : ''),
          `Imported: ${res.added} added, ${res.updated} updated, ${res.skipped} skipped` +
            (res.error_count > 0 ? `, ${res.error_count} unrecognized` : '')
        ),
        changed > 0 ? 'success' : 'info'
      );
      setImportOpen(false);
      setImportText('');
      setPreviewData(null);
      await loadData();

      if (importAutoVerify && changed > 0 && res.imported_emails && res.imported_emails.length > 0) {
        void handleVerify(res.imported_emails);
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('导入失败', 'Import failed'), 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleVerify = async (emails?: string[]) => {
    setVerifying(true);
    verifyAbortRef.current = false;
    try {
      let targetEmails = emails && emails.length > 0 ? Array.from(new Set(emails)) : [];
      if (!targetEmails.length) {
        const qs = new URLSearchParams({ limit: '1000', offset: '0' });
        if (providerFilter !== 'all') qs.set('provider_kind', providerFilter);
        if (statusFilter !== 'all') qs.set('status', statusFilter);
        const listRes = await apiFetch<{ items: BuiltinMailAccount[] }>(`/api/mail/builtin/accounts?${qs.toString()}`);
        const pool = (listRes.items || []).filter((x) => statusFilter === 'dead' || x.status !== 'dead');
        // 优先验待验活 (unknown)，其次最久未检
        pool.sort((a, b) => {
          const ua = a.status === 'unknown' ? 0 : 1;
          const ub = b.status === 'unknown' ? 0 : 1;
          if (ua !== ub) return ua - ub;
          return (a.last_checked_at || 0) - (b.last_checked_at || 0);
        });
        targetEmails = pool.map((x) => x.email);
      }
      if (!targetEmails.length) {
        push(t('当前范围没有待验活的邮箱', 'No emails to verify in current scope'), 'info');
        return;
      }

      const CHUNK = 25;
      let done = 0;
      let validTotal = 0;
      let deadTotal = 0;
      setVerifyProg({ done: 0, total: targetEmails.length, valid: 0, dead: 0 });

      for (let i = 0; i < targetEmails.length; i += CHUNK) {
        if (verifyAbortRef.current) break;
        const chunk = targetEmails.slice(i, i + CHUNK);
        const res = await apiFetch<{ checked: number; valid: number; dead: number }>(
          '/api/mail/builtin/verify',
          {
            method: 'POST',
            body: JSON.stringify({ emails: chunk, limit: chunk.length }),
          }
        );
        if (unmountedRef.current) return;
        done += res.checked || chunk.length;
        validTotal += res.valid || 0;
        deadTotal += res.dead || 0;
        setVerifyProg({ done: Math.min(done, targetEmails.length), total: targetEmails.length, valid: validTotal, dead: deadTotal });
        await loadData();
        if (verifyAbortRef.current) break;
      }
      if (!unmountedRef.current) {
        push(
          t(
            `${verifyAbortRef.current ? '已停止验活' : '全部验活完成'}：共测 ${done}/${targetEmails.length} 个，可用 ${validTotal}，失效 ${deadTotal}`,
            `${verifyAbortRef.current ? 'Verification stopped' : 'Verification complete'}: ${done}/${targetEmails.length} checked, ${validTotal} valid, ${deadTotal} dead`
          ),
          'success'
        );
      }
    } catch (e) {
      if (!unmountedRef.current) {
        push(e instanceof Error ? e.message : t('批量验活失败', 'Batch verification failed'), 'error');
      }
    } finally {
      if (!unmountedRef.current) {
        setVerifying(false);
        setVerifyProg(null);
      }
    }
  };

  const handleCleanupDead = async () => {
    if (stats.dead <= 0) return;
    const ok = await confirm({
      title: t(`一键清理 ${stats.dead} 个已失效邮箱？`, `Remove ${stats.dead} dead emails?`),
      description: t(
        '仅移除状态为「已失效」的账号，保留全部可用与待验活账号。',
        'Removes only Dead accounts; keeps all Valid and Pending accounts.'
      ),
      confirmText: t('确认清理', 'Remove Dead'),
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await apiFetch<{ deleted: number }>('/api/mail/builtin/cleanup-dead', { method: 'POST' });
      push(t(`已清理 ${res.deleted} 个失效邮箱`, `Removed ${res.deleted} dead emails`), 'success');
      setSelected({});
      await loadData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('清理失效邮箱失败', 'Failed to remove dead emails'), 'error');
    }
  };

  const handleExportValidEmails = async () => {
    try {
      const qs = new URLSearchParams({ status: 'valid', limit: '1000', offset: '0' });
      if (providerFilter !== 'all') qs.set('provider_kind', providerFilter);
      const res = await apiFetch<{ items: BuiltinMailAccount[] }>(
        `/api/mail/builtin/accounts?${qs.toString()}`
      );
      const emails = (res.items || []).map((x) => x.email).filter(Boolean);
      if (!emails.length) {
        push(t('当前分类暂无已验通的可用邮箱可导出', 'No verified valid emails to export in this filter'), 'info');
        return;
      }
      const blob = new Blob([emails.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const tag = providerFilter === 'all' ? 'emails' : providerFilter;
      a.download = `builtin_valid_${tag}_${emails.length}.txt`;
      a.click();
      URL.revokeObjectURL(url);
      push(
        t(
          `已导出 ${emails.length} 个可用邮箱地址（仅邮箱，不含任何凭据）`,
          `Exported ${emails.length} valid email addresses (emails only, no credentials)`
        ),
        'success'
      );
    } catch (e) {
      push(e instanceof Error ? e.message : t('导出失败', 'Export failed'), 'error');
    }
  };

  const handleFileImportRead = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 2_000_000) {
      push(t('导入文件不能超过 2MB', 'Import file cannot exceed 2MB'), 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const txt = typeof reader.result === 'string' ? reader.result : '';
      setImportText(txt);
      setPreviewData(null);
      push(t(`已载入文件 ${file.name}，正在自动解析预览`, `Loaded ${file.name}; previewing automatically`), 'info');
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleOpenInbox = async (email: string, force = false) => {
    const reqSeq = ++inboxReqSeqRef.current;
    msgReqSeqRef.current += 1;
    setInboxEmail(email);
    setActiveMsg(null);
    setMsgLoading(false);
    setInboxLoading(true);
    setInboxError('');
    try {
      const res = await apiFetch<{
        messages: InboxMessage[];
        elapsed_ms?: number;
        cached?: boolean;
      }>('/api/mail/builtin/inbox', {
        method: 'POST',
        body: JSON.stringify({ email, top: 8, force }),
      });
      if (reqSeq !== inboxReqSeqRef.current) return;
      setInboxMsgs(res.messages || []);
      setInboxMeta({ elapsed_ms: res.elapsed_ms, cached: res.cached });
    } catch (e) {
      if (reqSeq !== inboxReqSeqRef.current) return;
      setInboxError(e instanceof Error ? e.message : t('拉取收件箱失败', 'Failed to fetch inbox'));
    } finally {
      if (reqSeq === inboxReqSeqRef.current) {
        setInboxLoading(false);
      }
    }
  };

  const handleOpenMessage = async (msg: InboxMessage) => {
    if (!inboxEmail) return;
    const reqSeq = ++msgReqSeqRef.current;
    const targetEmail = inboxEmail;
    setMsgLoading(true);
    setInboxError('');
    try {
      const detail = await apiFetch<InboxMessageDetail>('/api/mail/builtin/message', {
        method: 'POST',
        body: JSON.stringify({ email: targetEmail, msg_id: msg.id }),
      });
      if (reqSeq !== msgReqSeqRef.current) return;
      setActiveMsg(detail);
      setMsgViewMode(detail.html ? 'html' : 'text');
    } catch (e) {
      if (reqSeq !== msgReqSeqRef.current) return;
      push(e instanceof Error ? e.message : t('读取原邮件失败', 'Failed to load full message'), 'error');
    } finally {
      if (reqSeq === msgReqSeqRef.current) {
        setMsgLoading(false);
      }
    }
  };

  const handleDelete = async (emails: string[]) => {
    if (!emails.length) return;
    const ok = await confirm({
      title: t(`删除 ${emails.length} 个内置邮箱？`, `Delete ${emails.length} built-in emails?`),
      description: t(
        '将从本机 DPAPI 加密库中永久移除这些邮箱及其令牌。',
        'Permanently removes these emails and encrypted tokens from the local DPAPI vault.'
      ),
      confirmText: t('确认删除', 'Delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await apiFetch<{ deleted: number }>('/api/mail/builtin/delete', {
        method: 'POST',
        body: JSON.stringify({ emails }),
      });
      push(t(`已删除 ${res.deleted} 个邮箱`, `Deleted ${res.deleted} emails`), 'success');
      setSelected({});
      await loadData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('删除失败', 'Delete failed'), 'error');
    }
  };

  const handleReleaseStaleLeases = async () => {
    try {
      const res = await apiFetch<{ reset: number }>('/api/mail/builtin/reset', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      push(t(`已释放 ${res.reset} 个残留租约`, `Released ${res.reset} stale leases`), 'success');
      await loadData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('释放残留租约失败', 'Failed to release stale leases'), 'error');
    }
  };

  const handleResetSelectedStatus = async () => {
    if (!selectedEmails.length) return;
    try {
      const res = await apiFetch<{ reset: number }>('/api/mail/builtin/reset', {
        method: 'POST',
        body: JSON.stringify({ emails: selectedEmails }),
      });
      push(t(`已重置 ${res.reset} 个账号状态为待验活`, `Reset ${res.reset} accounts to Pending`), 'success');
      setSelected({});
      await loadData();
    } catch (e) {
      push(e instanceof Error ? e.message : t('重置失败', 'Reset failed'), 'error');
    }
  };

  const moreMenuItems = [
    {
      id: 'release-leases',
      label: t('释放残留租约', 'Release Stale Leases'),
      hint: t('回收超时未释放的占用中邮箱', 'Reclaim timed-out leased mailboxes'),
      icon: <RotateCcw className="h-3.5 w-3.5" />,
      disabled: stats.total === 0,
      onSelect: () => void handleReleaseStaleLeases(),
    },
    {
      id: 'export-valid',
      label: t(`导出可用邮箱 (${stats.valid})`, `Export Valid Emails (${stats.valid})`),
      hint: t('仅导出邮箱地址 TXT，不含凭据', 'Exports addresses only (TXT), no secrets'),
      icon: <Download className="h-3.5 w-3.5" />,
      disabled: stats.valid === 0,
      onSelect: () => void handleExportValidEmails(),
    },
    ...(stats.dead > 0
      ? [
          {
            id: 'cleanup-dead',
            label: t(`一键清理失效 (${stats.dead})`, `Clean Dead (${stats.dead})`),
            hint: t('仅移除已失效账号，保留可用与待验活', 'Removes Dead accounts; keeps Valid & Pending'),
            icon: <Trash2 className="h-3.5 w-3.5" />,
            danger: true,
            onSelect: () => void handleCleanupDead(),
          },
        ]
      : []),
  ];

  const hasFilter = providerFilter !== 'all' || statusFilter !== 'all' || Boolean(query.trim());

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      {/* 单行固定工具栏（左筛选、右固定 3 组：更多 -> 批量验活 -> 导入邮箱） */}
      <Card className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder={t('搜邮箱 / 协议 / 报错…', 'Search email / protocol / error...')}
            size="sm"
            className="min-w-[160px] max-w-[230px] flex-1"
          />
          <SelectMenu
            size="sm"
            value={providerFilter}
            onChange={(v) => {
              setProviderFilter(v as 'all' | 'outlook_oauth' | 'icloud_link' | 'imap');
              setSelected({});
            }}
            className="w-36 shrink-0"
            options={[
              { value: 'all', label: t(`全部类型 (${stats.total})`, `All Types (${stats.total})`) },
              { value: 'outlook_oauth', label: `Outlook (${stats.by_provider?.outlook_oauth ?? 0})` },
              {
                value: 'icloud_link',
                label: t(
                  `iCloud 链接 (${stats.by_provider?.icloud_link ?? 0})`,
                  `iCloud Link (${stats.by_provider?.icloud_link ?? 0})`
                ),
              },
              {
                value: 'imap',
                label: t(
                  `通用 IMAP (${stats.by_provider?.imap ?? 0})`,
                  `Generic IMAP (${stats.by_provider?.imap ?? 0})`
                ),
              },
            ]}
          />
          {hasFilter && (
            <button
              type="button"
              onClick={() => {
                setProviderFilter('all');
                setStatusFilter('all');
                setQuery('');
                setSelected({});
              }}
              title={t('重置筛选条件', 'Reset filters')}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {stats.valid > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void handleExportValidEmails()}
              title={t(
                '仅导出可用邮箱地址 TXT（不含密码/令牌）',
                'Export valid email addresses as TXT (no passwords/tokens)'
              )}
            >
              <Download className="h-3.5 w-3.5" />
              <span>{t('导出可用', 'Export')}</span>
            </Button>
          )}
          {stats.dead > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void handleCleanupDead()}
              title={t('一键移除全部已失效邮箱，保留可用与待验活', 'Remove all dead emails; keep valid & pending')}
              className="text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-400 dark:hover:bg-rose-950/40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t(`清理失效 (${stats.dead})`, `Clean Dead (${stats.dead})`)}</span>
            </Button>
          )}
          <ActionMenu
            label={t('更多', 'More')}
            icon={<MoreHorizontal className="h-3.5 w-3.5" />}
            items={moreMenuItems}
            disabled={stats.total === 0}
          />
          {verifying ? (
            <>
              <Button variant="secondary" size="sm" disabled>
                <ShieldCheck className="h-3.5 w-3.5 animate-pulse" />
                <span>
                  {verifyProg
                    ? t(`验活中 ${verifyProg.done}/${verifyProg.total}`, `Checking ${verifyProg.done}/${verifyProg.total}`)
                    : t('验活中…', 'Checking...')}
                </span>
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={() => {
                  verifyAbortRef.current = true;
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
              onClick={() => void handleVerify()}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{t('全部验活', 'Verify All')}</span>
            </Button>
          )}
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setPreviewData(null);
              setImportOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t('导入邮箱', 'Import')}</span>
          </Button>
        </div>
      </Card>

      {/* 勾选批量操作条（仅选中时浮现，绝不挤爆工具栏） */}
      {selectedEmails.length > 0 && (
        <div className="flex shrink-0 items-center justify-between rounded-lg border border-sky-200/80 bg-sky-50/70 px-3 py-1.5 text-xs dark:border-sky-900/50 dark:bg-sky-950/30">
          <span className="font-medium text-sky-900 dark:text-sky-200">
            {isEn ? (
              <>
                Selected <span className="font-mono font-semibold">{selectedEmails.length}</span> emails
              </>
            ) : (
              <>
                已勾选 <span className="font-mono font-semibold">{selectedEmails.length}</span> 个邮箱
              </>
            )}
          </span>
          <div className="flex items-center gap-1.5">
            <Button variant="secondary" size="sm" disabled={verifying} onClick={() => void handleVerify(selectedEmails)}>
              <ShieldCheck className="h-3 w-3" />
              <span>{t('验活选中', 'Verify')}</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={() => void handleResetSelectedStatus()}>
              <RotateCcw className="h-3 w-3" />
              <span>{t('重置状态', 'Reset')}</span>
            </Button>
            <Button variant="danger" size="sm" onClick={() => void handleDelete(selectedEmails)}>
              <Trash2 className="h-3 w-3" />
              <span>{t(`删除 (${selectedEmails.length})`, `Delete (${selectedEmails.length})`)}</span>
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
            {t('正在加载内置邮箱池…', 'Loading built-in mail pool...')}
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-1 items-center justify-center p-6">
            {stats.total > 0 ? (
              <EmptyState
                icon={<Mail className="h-5 w-5" />}
                title={t('当前分类下暂无邮箱', 'No matching emails')}
                description={t(
                  '该邮箱类型或筛选条件下没有匹配记录，你可以切换到「全部邮箱」或继续导入此类邮箱。',
                  'No emails match this filter. Switch to All Emails or import more.'
                )}
                action={
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setProviderFilter('all');
                        setStatusFilter('all');
                        setQuery('');
                      }}
                    >
                      <span>{t(`查看全部邮箱 (${stats.total})`, `View All (${stats.total})`)}</span>
                    </Button>
                    <Button variant="primary" size="sm" onClick={() => setImportOpen(true)}>
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t('导入邮箱', 'Import')}</span>
                    </Button>
                  </div>
                }
              />
            ) : (
              <EmptyState
                icon={<Mail className="h-5 w-5" />}
                title={t('内置邮箱池为空', 'Built-in mail pool is empty')}
                description={t(
                  '无需安装 Docker 或 MailHub。点击「导入邮箱」粘贴 Outlook、iCloud 链接或通用 IMAP 账号，自动识别并 DPAPI 加密入库。',
                  'Zero Docker or MailHub needed. Paste Outlook OAuth2, iCloud links, or IMAP accounts — auto-detected and encrypted locally via DPAPI.'
                )}
                action={
                  <Button variant="primary" size="sm" onClick={() => setImportOpen(true)}>
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t('导入第一批邮箱', 'Import Emails')}</span>
                  </Button>
                }
              />
            )}
          </div>
        ) : (
          <div className="stream-scroller min-h-0 flex-1 overflow-auto">
            <table className="studio-table w-full table-fixed text-left text-xs">
              <colgroup>
                <col className="w-[36px]" />
                <col className="w-[28%]" />
                <col className="w-[14%]" />
                <col className="w-[11%]" />
                <col className="w-[12%]" />
                <col />
                <col className="w-[128px]" />
              </colgroup>
              <thead className="sticky top-0 z-10 bg-[var(--bg-surface)]/95 backdrop-blur-xs shadow-[inset_0_-1px_0_0_var(--border-hairline)]">
                <tr className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
                  <th className="px-2.5">
                    <Checkbox
                      checked={allSelected}
                      indeterminate={someSelected}
                      onChange={(checked) => {
                        const next: Record<string, boolean> = {};
                        if (checked) {
                          for (const it of items) next[it.email] = true;
                        }
                        setSelected(next);
                      }}
                      ariaLabel={t('全选内置邮箱', 'Select all built-in emails')}
                    />
                  </th>
                  <th className="px-3 font-medium">{t('邮箱地址', 'Email Address')}</th>
                  <th className="px-3 font-medium">{t('已验通协议', 'Protocol')}</th>
                  <th className="px-3 font-medium">{t('状态', 'Status')}</th>
                  <th className="px-3 font-medium">{t('使用 / 租约', 'Uses / Lease')}</th>
                  <th className="px-3 font-medium">{t('备注 / 最近报错', 'Details / Last Error')}</th>
                  <th className="px-3 text-right font-medium">{t('操作', 'Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200/70 dark:divide-zinc-800/70">
                {items.map((it) => {
                  const pb = PROTOCOL_BADGE[it.protocol] || PROTOCOL_BADGE.unknown;
                  const sb = STATUS_BADGE[it.status] || STATUS_BADGE.unknown;
                  return (
                    <tr key={it.id} className="hover:bg-[var(--bg-muted)]/40">
                      <td className="px-2.5">
                        <Checkbox
                          checked={Boolean(selected[it.email])}
                          onChange={(c) => setSelected((prev) => ({ ...prev, [it.email]: c }))}
                          ariaLabel={t(`选择 ${it.email}`, `Select ${it.email}`)}
                        />
                      </td>
                      <td className="px-3">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="truncate font-mono text-[var(--text-primary)]" title={it.email}>
                            {it.email}
                          </span>
                          <CopyButton text={it.email} />
                        </div>
                      </td>
                      <td className="px-3">
                        <Badge tone={pb.tone}>{isEn ? pb.en : pb.zh}</Badge>
                      </td>
                      <td className="px-3">
                        <Badge tone={sb.tone}>{isEn ? sb.en : sb.zh}</Badge>
                      </td>
                      <td className="px-3 font-mono tabular-nums text-zinc-600 dark:text-zinc-300">
                        <span>{t(`${it.use_count} 次`, `${it.use_count}×`)}</span>
                        {it.leased && (
                          <Badge tone="blue" className="ml-1.5">
                            {t('租用中', 'Leased')}
                          </Badge>
                        )}
                      </td>
                      <td className="px-3">
                        <span
                          className={cn(
                            'block truncate',
                            it.last_error ? 'text-rose-600 dark:text-rose-400' : 'text-zinc-400 dark:text-zinc-500'
                          )}
                          title={it.last_error || it.imap_host || it.client_id}
                        >
                          {it.last_error ||
                            (it.imap_host
                              ? `${it.imap_host}:${it.imap_port}`
                              : it.has_link_url
                                ? t('iCloud 接码链接 (DPAPI)', 'iCloud Link (DPAPI)')
                                : t('DPAPI 加密保护中', 'DPAPI encrypted'))}
                        </span>
                      </td>
                      <td className="px-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            title={t('查看收件箱并测试提码', 'Open inbox & test OTP extraction')}
                            onClick={() => void handleOpenInbox(it.email)}
                            className="rounded-md p-1.5 text-zinc-500 hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            <Inbox className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title={t('单号协议验活', 'Verify mailbox')}
                            disabled={verifying}
                            onClick={() => void handleVerify([it.email])}
                            className="rounded-md p-1.5 text-zinc-500 hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-40"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title={t('删除账号', 'Delete mailbox')}
                            onClick={() => void handleDelete([it.email])}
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
        )}
        {totalCount > PAGE_SIZE && (
          <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-3 py-2 text-xs text-zinc-500">
            <span className="font-mono tabular-nums">
              {t(
                `第 ${page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, totalCount)} 条 / 共 ${totalCount} 条`,
                `${page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, totalCount)} of ${totalCount}`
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
                disabled={(page + 1) * PAGE_SIZE >= totalCount}
                onClick={() => setPage((p) => p + 1)}
              >
                <span>{t('下一页', 'Next')}</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* 导入弹窗（无脑粘贴 / 拖拽文件 + 实时自动识别预览 + 一键入库验活） */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title={t('批量导入内置邮箱（智能识别 · DPAPI 加密）', 'Bulk Import Mailboxes (Auto-Detect · DPAPI Encrypted)')}
        subtitle={t(
          '直接把买来的账号往里一贴或拖入 .txt 文件即可，自动识别 Outlook（正反序/三四段/冒号/竖线/四横线）、iCloud 接码链接、QQ/163/Gmail/IMAP 混合粘贴。',
          'Paste accounts or drop a .txt file. Auto-detects Outlook (3/4-part, any order), iCloud inbox links, and generic IMAP lines mixed together.'
        )}
        maxWidth="max-w-2xl"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setImportOpen(false)}>
              {t('取消', 'Cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={importing || !importText.trim() || (previewData !== null && previewData.valid_count === 0)}
              onClick={() => void handleImport()}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>
                {importing
                  ? t('入库中…', 'Importing...')
                  : previewData && previewData.valid_count > 0
                    ? importAutoVerify
                      ? t(`一键入库并验活 (${previewData.valid_count} 条)`, `Import & Verify (${previewData.valid_count})`)
                      : t(`确认加密入库 (${previewData.valid_count} 条)`, `Encrypt & Import (${previewData.valid_count})`)
                    : importAutoVerify
                      ? t('一键入库并验活', 'Import & Verify')
                      : t('确认加密入库', 'Encrypt & Import')}
              </span>
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500">
              <Badge tone="blue">{t('Outlook 三/四段', 'Outlook 3/4-Part')}</Badge>
              <Badge tone="emerald">{t('iCloud 接码链接', 'iCloud Link')}</Badge>
              <Badge tone="violet">QQ / 163 / Gmail / IMAP</Badge>
              <span>{t('混着丢也行', 'Mixed formats supported')}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.csv"
                className="hidden"
                onChange={handleFileImportRead}
              />
              <Button variant="secondary" size="sm" onClick={() => fileInputRef.current?.click()}>
                <Upload className="h-3.5 w-3.5" />
                <span>{t('从文件载入', 'Load File')}</span>
              </Button>
            </div>
          </div>

          <textarea
            rows={7}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            onDragOver={(e) => {
              e.preventDefault();
              if (!dragOver) setDragOver(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDragOver(false);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (!file) return;
              if (file.size > 2_000_000) {
                push(t('拖入文件不能超过 2MB', 'Dropped file cannot exceed 2MB'), 'error');
                return;
              }
              const reader = new FileReader();
              reader.onload = () => {
                setImportText(typeof reader.result === 'string' ? reader.result : '');
                push(t(`已载入文件 ${file.name}`, `Loaded file ${file.name}`), 'info');
              };
              reader.readAsText(file, 'utf-8');
            }}
            placeholder={t(
              '直接 Ctrl+V 无脑粘贴或拖入 .txt 文件，每行一个账号（空行与 # 注释自动忽略）：\n' +
                'user@outlook.com----Pass123----9e5f94bc-...----M.C519_BAY...\n' +
                'user@icloud.com----https://mail-link.example.com/inbox/abc\n' +
                '123456@qq.com----授权码',
              'Paste lines or drop a .txt file (blank lines & # comments ignored):\n' +
                'user@outlook.com----Pass123----9e5f94bc-...----M.C519_BAY...\n' +
                'user@icloud.com----https://mail-link.example.com/inbox/abc\n' +
                'user@gmail.com----app_password'
            )}
            className={cn(
              'w-full rounded-lg border bg-[var(--bg-surface)] p-3 font-mono text-xs text-[var(--text-primary)] transition-colors',
              dragOver ? 'border-[var(--accent-solid)] ring-2 ring-[var(--accent-border)]' : 'border-[var(--border-strong)]'
            )}
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-4">
              <ToggleSwitch
                size="sm"
                checked={importAutoVerify}
                onChange={setImportAutoVerify}
                label={t('入库后自动验活（推荐）', 'Auto-verify after import (Recommended)')}
              />
              <ToggleSwitch
                size="sm"
                checked={importOverwrite}
                onChange={setImportOverwrite}
                label={t('同邮箱覆盖更新', 'Overwrite existing emails')}
              />
            </div>
            <button
              type="button"
              onClick={() => setAdvancedFmtOpen((v) => !v)}
              className="text-[11px] text-zinc-500 underline-offset-2 hover:text-[var(--text-primary)] hover:underline cursor-pointer"
            >
              {advancedFmtOpen
                ? t('收起高级模板设置', 'Hide advanced format options')
                : t('高级：指定固定模板 / 分隔符', 'Advanced: Custom template / delimiter')}
            </button>
          </div>

          {advancedFmtOpen && (
            <div className="grid grid-cols-1 gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] p-3 sm:grid-cols-3">
              <div className="space-y-1 sm:col-span-2">
                <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('导入格式模式', 'Import Format')}</label>
                <SelectMenu
                  value={importFmt}
                  onChange={setImportFmt}
                  className="w-full"
                  options={
                    localizedFormats.length > 0
                      ? localizedFormats.map((f) => ({ value: f.id, label: f.label }))
                      : [
                          { value: 'auto', label: t('智能自动识别（混合无脑粘贴）', 'Smart Auto-Detect (Mixed Paste)') },
                          {
                            value: 'outlook_email_pass_cid_rt',
                            label: t(
                              'Outlook 四段式：邮箱----密码----client_id----refresh_token',
                              'Outlook 4-Part: email----pass----client_id----refresh_token'
                            ),
                          },
                          {
                            value: 'outlook_email_pass_rt_cid',
                            label: t(
                              'Outlook 四段式（反序）：邮箱----密码----refresh_token----client_id',
                              'Outlook 4-Part (Reversed): email----pass----refresh_token----client_id'
                            ),
                          },
                          {
                            value: 'outlook_email_cid_rt',
                            label: t(
                              'Outlook 三段式：邮箱----client_id----refresh_token',
                              'Outlook 3-Part: email----client_id----refresh_token'
                            ),
                          },
                          {
                            value: 'imap_email_pass_host',
                            label: t(
                              '通用 IMAP：邮箱----授权码----imap.host[:993]',
                              'Generic IMAP: email----app_pass----imap.host[:993]'
                            ),
                          },
                          {
                            value: 'icloud_email_link',
                            label: t(
                              'iCloud 接码链接：邮箱----https://接码链接',
                              'iCloud Link: email----https://inbox-link'
                            ),
                          },
                        ]
                  }
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('列分隔符', 'Delimiter')}</label>
                <SelectMenu
                  value={importDelim}
                  onChange={setImportDelim}
                  className="w-full"
                  options={[
                    { value: 'auto', label: t('自动识别 (---- / : / | / Tab)', 'Auto (---- / : / | / Tab)') },
                    { value: '----', label: t('四连短横 (----)', 'Four hyphens (----)') },
                    { value: '|', label: t('竖线 (|)', 'Pipe (|)') },
                    { value: '\t', label: t('制表符 (Tab)', 'Tab') },
                    { value: ',', label: t('逗号 (,)', 'Comma (,)') },
                    { value: ':', label: t('冒号 (:)', 'Colon (:)') },
                  ]}
                />
              </div>
              {activeFormatMeta?.example && (
                <div className="sm:col-span-3 font-mono text-[11px] text-zinc-500 break-all">
                  {t('说明：', 'Example: ')}
                  {activeFormatMeta.example}
                </div>
              )}
            </div>
          )}

          {(previewing || previewData) && (
            <div className="space-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-[var(--text-primary)]">
                    {previewing
                      ? t('正在智能识别…', 'Detecting formats...')
                      : t(
                          `已识别 ${previewData?.valid_count || 0} 条` +
                            ((previewData?.error_count || 0) > 0 ? ` · 未识别 ${previewData?.error_count} 条` : ''),
                          `Detected ${previewData?.valid_count || 0} valid` +
                            ((previewData?.error_count || 0) > 0 ? ` · ${previewData?.error_count} invalid` : '')
                        )}
                  </span>
                  {previewData?.summary &&
                    Object.entries(previewData.summary).map(([lbl, cnt]) => (
                      <Badge key={lbl} tone="emerald" className="font-mono">
                        {localizeDetectedLabel(lbl, isEn)} ×{cnt}
                      </Badge>
                    ))}
                </div>
              </div>
              {previewData && previewData.errors.length > 0 && (
                <div className="space-y-1 rounded-md border border-rose-200 bg-rose-50/70 p-2 text-[11px] text-rose-700 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-300">
                  {previewData.errors.slice(0, 5).map((err) => (
                    <div key={err.line} className="flex items-start gap-1.5">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>
                        {t(`第 ${err.line} 行：`, `Line ${err.line}: `)}
                        {err.error}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {previewData && previewData.preview.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left font-mono text-[11px]">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] text-zinc-500">
                        <th className="py-1 pr-2">{t('邮箱', 'Email')}</th>
                        <th className="py-1 pr-2">{t('自动识别类型', 'Detected Type')}</th>
                        <th className="py-1">{t('令牌 / 服务器摘要', 'Token / Host Summary')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]/60">
                      {previewData.preview.map((row) => (
                        <tr key={row.email}>
                          <td className="py-1 pr-2 text-[var(--text-primary)]">{row.email}</td>
                          <td className="py-1 pr-2 text-zinc-600 dark:text-zinc-300">
                            {localizeDetectedLabel(row.detected_label || row.provider_kind, isEn)}
                          </td>
                          <td className="py-1 text-zinc-500">
                            {row.refresh_token_masked || row.link_url_masked || row.imap_host || (row.has_password ? '***' : '—')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>

      {/* 单号实时收件箱抽屉（支持点击进入完整原邮件：沙箱 HTML 渲染 / 纯文本 / 源码） */}
      <Drawer
        open={inboxEmail !== null}
        onClose={() => {
          inboxReqSeqRef.current += 1;
          msgReqSeqRef.current += 1;
          setInboxEmail(null);
          setActiveMsg(null);
          setInboxLoading(false);
          setMsgLoading(false);
        }}
        title={activeMsg ? t('原邮件正文', 'Message Detail') : t('实时收件箱与提码测试', 'Live Inbox & OTP Tester')}
        subtitle={
          inboxEmail
            ? `${inboxEmail}${
                !activeMsg && inboxMeta.elapsed_ms !== undefined
                  ? inboxMeta.cached
                    ? t(' · 热缓存秒开', ' · Cached')
                    : t(` · 耗时 ${(inboxMeta.elapsed_ms / 1000).toFixed(2)}s`, ` · ${(inboxMeta.elapsed_ms / 1000).toFixed(2)}s`)
                  : ''
              }`
            : ''
        }
        maxWidth={activeMsg ? 'max-w-2xl' : 'max-w-lg'}
        footer={
          activeMsg ? (
            <div className="flex w-full items-center justify-between gap-2">
              <Button variant="secondary" size="sm" onClick={() => setActiveMsg(null)}>
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>{t('返回邮件列表', 'Back to Inbox')}</span>
              </Button>
              <div className="flex items-center gap-1">
                {activeMsg.html && (
                  <Button
                    variant={msgViewMode === 'html' ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => setMsgViewMode('html')}
                  >
                    <Globe className="h-3.5 w-3.5" />
                    <span>{t('网页渲染', 'HTML')}</span>
                  </Button>
                )}
                <Button
                  variant={msgViewMode === 'text' ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => setMsgViewMode('text')}
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>{t('纯文本', 'Plain Text')}</span>
                </Button>
                {activeMsg.html && (
                  <Button
                    variant={msgViewMode === 'raw' ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => setMsgViewMode('raw')}
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    <span>{t('HTML 源码', 'Raw HTML')}</span>
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              disabled={inboxLoading || !inboxEmail}
              onClick={() => inboxEmail && void handleOpenInbox(inboxEmail, true)}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', inboxLoading && 'animate-spin')} />
              <span>{t('强制实时刷新', 'Force Refresh')}</span>
            </Button>
          )
        }
      >
        {inboxLoading || msgLoading ? (
          <div className="py-12 text-center text-xs text-zinc-400">
            {msgLoading
              ? t('正在打开原邮件…', 'Loading message...')
              : t('正在批量拉取最近邮件（单次 IMAP 往返）…', 'Fetching recent messages...')}
          </div>
        ) : inboxError ? (
          <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3 text-xs text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
            {inboxError}
          </div>
        ) : activeMsg ? (
          <div className="flex h-full min-h-0 flex-col gap-3 text-xs">
            <div className="space-y-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)]/70 p-3">
              <div className="text-sm font-semibold text-[var(--text-primary)]">{activeMsg.subject || t('(无主题)', '(No Subject)')}</div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
                <span className="font-mono break-all">
                  {t('发件人：', 'From: ')}
                  {activeMsg.from || t('未知', 'Unknown')}
                </span>
                <span className="shrink-0 font-mono">{activeMsg.received_at || activeMsg.date}</span>
              </div>
              {activeMsg.candidates.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
                  {activeMsg.candidates.map((c, idx) => (
                    <span
                      key={`${c.value}-${idx}`}
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                    >
                      <span>{c.kind === 'link' ? t('链接', 'Link') : t('码', 'OTP')}</span>
                      <strong className="max-w-[260px] truncate" title={c.value}>
                        {c.value}
                      </strong>
                      <CopyButton text={c.value} />
                      {c.kind === 'link' && /^https?:\/\//i.test(c.value) && (
                        <a
                          href={c.value}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={t('在新标签页打开该链接', 'Open link in new tab')}
                          className="rounded p-0.5 hover:bg-emerald-200/60 dark:hover:bg-emerald-800/60"
                        >
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {msgViewMode === 'html' && activeMsg.html ? (
              <div className="min-h-[420px] flex-1 overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-white">
                <iframe
                  title={activeMsg.subject || t('原邮件预览', 'Email preview')}
                  sandbox=""
                  referrerPolicy="no-referrer"
                  srcDoc={activeMsg.html}
                  className="h-full min-h-[420px] w-full border-0 bg-white"
                />
              </div>
            ) : msgViewMode === 'raw' ? (
              <pre className="stream-scroller min-h-[360px] flex-1 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] p-3 font-mono text-[11px] leading-relaxed text-[var(--text-primary)]">
                {activeMsg.html || activeMsg.text || t('(空正文)', '(Empty body)')}
              </pre>
            ) : (
              <pre className="stream-scroller min-h-[360px] flex-1 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] p-3 font-sans text-xs leading-relaxed text-[var(--text-primary)]">
                {activeMsg.text || activeMsg.excerpt || t('(此邮件仅包含 HTML 正文，请切换到「网页渲染」查看)', '(HTML-only message; switch to HTML view)')}
              </pre>
            )}
          </div>
        ) : inboxMsgs.length === 0 ? (
          <div className="py-12 text-center text-xs text-zinc-400">{t('收件箱暂无邮件', 'Inbox is empty')}</div>
        ) : (
          <div className="space-y-2.5">
            {inboxMsgs.map((m) => (
              <div
                key={m.id || `${m.subject}-${m.received_at}`}
                role="button"
                tabIndex={0}
                onClick={() => void handleOpenMessage(m)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void handleOpenMessage(m);
                  }
                }}
                className="group space-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)]/60 p-3 text-xs transition-colors hover:border-[var(--accent-border)] hover:bg-[var(--bg-muted)]/60 cursor-pointer"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="font-medium text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                    {m.subject || t('(无主题)', '(No Subject)')}
                  </div>
                  <div className="flex shrink-0 items-center gap-1 font-mono text-[10.5px] text-zinc-400">
                    <span>{m.received_at}</span>
                    <ChevronRight className="h-3.5 w-3.5 opacity-50 transition-transform group-hover:translate-x-0.5 group-hover:opacity-100" />
                  </div>
                </div>
                {m.from && (
                  <div className="truncate font-mono text-[11px] text-zinc-500">
                    {t('发件人：', 'From: ')}
                    {m.from}
                  </div>
                )}
                {m.candidates.length > 0 && (
                  <div
                    className="flex flex-wrap items-center gap-1.5 pt-0.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {m.candidates.map((c, idx) => (
                      <span
                        key={`${c.value}-${idx}`}
                        className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                      >
                        <span>{c.kind === 'link' ? t('链接', 'Link') : t('码', 'OTP')}</span>
                        <strong className="max-w-[180px] truncate">{c.value}</strong>
                        <CopyButton text={c.value} />
                      </span>
                    ))}
                  </div>
                )}
                {m.excerpt && <p className="line-clamp-3 text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">{m.excerpt}</p>}
              </div>
            ))}
          </div>
        )}
      </Drawer>
    </div>
  );
}
