import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  Play,
  RotateCcw,
  Send,
  Sparkles,
  Star,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch, streamPostSSE } from '../lib/api';
import { getViewCache, setViewCache } from '../lib/cache';
import { copyText } from '../lib/clipboard';
import { useSlashFocus } from '../lib/hooks';
import { useI18n } from '../lib/i18n';
import { loadKeyFavorites, saveKeyFavorites, type KeyFavoritesState } from '../lib/workspacePrefs';
import type { ConsoleMeta, KeysVaultResponse, KeyVaultItem } from '../types';
import {
  ActionMenu,
  Badge,
  Button,
  Card,
  Checkbox,
  CopyButton,
  EmptyState,
  InstantTooltip,
  Modal,
  SearchInput,
  SelectMenu,
  cn,
  useConfirm,
  useToast,
  type BadgeTone,
} from '../components/UiPrimitives';

export interface AssetStatPill {
  id: string;
  label: string;
  value: string | number;
  tone?: BadgeTone;
  active?: boolean;
  onClick?: () => void;
}

export function KeysVaultPage({
  meta,
  density,
  refreshTick,
  initialProject = 'all',
  onConsumeInitialProject,
  onSummary,
}: {
  meta: ConsoleMeta | null;
  density: 'comfortable' | 'compact';
  refreshTick: number;
  initialProject?: string;
  onConsumeInitialProject?: () => void;
  onSummary?: (pills: AssetStatPill[]) => void;
}) {
  const { push } = useToast();
  const confirm = useConfirm();
  const { t, isEn } = useI18n();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const verifyAbortRef = useRef<AbortController | null>(null);
  const pasteAbortRef = useRef<AbortController | null>(null);
  useSlashFocus(searchInputRef);
  const cachedVault = getViewCache<KeysVaultResponse>('assets:vault');
  const [vault, setVault] = useState<KeysVaultResponse | null>(() => cachedVault);
  const [items, setItems] = useState<KeyVaultItem[]>(() => cachedVault?.items || []);
  const [vaultLoading, setVaultLoading] = useState<boolean>(() => !cachedVault);
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState(initialProject || 'all');

  useEffect(() => {
    if (initialProject && initialProject !== 'all') {
      setProjectFilter(initialProject);
      onConsumeInitialProject?.();
    }
  }, [initialProject, onConsumeInitialProject]);

  useEffect(() => {
    return () => {
      verifyAbortRef.current?.abort();
      pasteAbortRef.current?.abort();
    };
  }, []);
  const [kindFilter, setKindFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [showAllKeys, setShowAllKeys] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [sortBy, setSortBy] = useState<'none' | 'project' | 'kind' | 'email' | 'status'>('none');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [verifyingSingleKey, setVerifyingSingleKey] = useState<string | null>(null);
  const [keyFavs, setKeyFavs] = useState<KeyFavoritesState>(() => loadKeyFavorites());
  const [visibleCount, setVisibleCount] = useState(200);
  const [pruning, setPruning] = useState(false);
  const [syncingMagpie, setSyncingMagpie] = useState(false);

  // Key 备注编辑弹窗（替代 window.prompt）
  const [noteModalKey, setNoteModalKey] = useState<string | null>(null);
  const [noteModalVal, setNoteModalVal] = useState('');

  useEffect(() => {
    setVisibleCount(200);
  }, [search, projectFilter, kindFilter, statusFilter, sortBy, sortDir]);

  // SSE 在线验活
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [pingChat, setPingChat] = useState(false);
  const [modelName, setModelName] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyProg, setVerifyProg] = useState<{ done: number; total: number; live: number; dead: number } | null>(null);

  // 粘贴外部 Key 批量验活弹窗
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteBaseUrl, setPasteBaseUrl] = useState('');
  const [pastePingChat, setPastePingChat] = useState(false);
  const [pasteRunning, setPasteRunning] = useState(false);
  const [pasteResults, setPasteResults] = useState<
    Array<{ key: string; status: 'live' | 'dead' | 'unverifiable'; ok: boolean; detail: string }>
  >([]);

  // One-API 导出
  const [oneApiOpen, setOneApiOpen] = useState(false);
  const [oaPrefix, setOaPrefix] = useState('AR-Channel');
  const [oaBase, setOaBase] = useState('https://api.openai.com');
  const [oaModels, setOaModels] = useState('gpt-4o,claude-3-5-sonnet-20241022,deepseek-chat');
  const [oaAggregate, setOaAggregate] = useState(true);
  const [oaResult, setOaResult] = useState('');

  // 母港专属 Magpie 纳管
  const [magpieOpen, setMagpieOpen] = useState(false);
  const [mpId, setMpId] = useState('');
  const [mpName, setMpName] = useState('');
  const [mpUrl, setMpUrl] = useState('');
  const [mpProxy, setMpProxy] = useState('http://127.0.0.1:7897');

  const loadVault = async () => {
    if (verifying) return;
    if (!items.length) setVaultLoading(true);
    try {
      const data = await apiFetch<KeysVaultResponse>('/api/keys/vault');
      setVault(data);
      setItems(data.items || []);
      setViewCache('assets:vault', data);
    } catch (e) {
      push(e instanceof Error ? e.message : t('加载 Key 金库失败', 'Failed to load Keys Vault'), 'error');
    } finally {
      setVaultLoading(false);
    }
  };

  useEffect(() => {
    void loadVault();
  }, [refreshTick]);

  const starredSet = useMemo(() => new Set(keyFavs.starred), [keyFavs.starred]);

  const toggleStarKey = (keyVal: string) => {
    const existed = starredSet.has(keyVal);
    setKeyFavs((prev) => {
      const next: KeyFavoritesState = {
        ...prev,
        starred: existed ? prev.starred.filter((x) => x !== keyVal) : [keyVal, ...prev.starred],
      };
      saveKeyFavorites(next);
      return next;
    });
    push(existed ? t('已取消该 Key 星标置顶', 'Unstarred key') : t('已星标置顶该 Key 到列表最前', 'Pinned key to top'), 'success');
  };

  const editKeyNote = (keyVal: string) => {
    setNoteModalKey(keyVal);
    setNoteModalVal(keyFavs.notes[keyVal] || '');
  };

  const handleSaveKeyNote = (val: string) => {
    if (!noteModalKey) return;
    const targetKey = noteModalKey;
    setKeyFavs((prev) => {
      const notes = { ...prev.notes };
      const cleaned = val.trim().slice(0, 40);
      if (cleaned) notes[targetKey] = cleaned;
      else delete notes[targetKey];
      const next = { ...prev, notes };
      saveKeyFavorites(next);
      return next;
    });
    setNoteModalKey(null);
    push(val.trim() ? t('已更新 Key 备注', 'Key note updated') : t('已清除 Key 备注', 'Key note cleared'), 'success');
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const starOrder = new Map(keyFavs.starred.map((k, i) => [k, i]));
    const list = items.filter((it) => {
      if (projectFilter !== 'all' && it.project !== projectFilter) return false;
      if (kindFilter !== 'all' && it.kind !== kindFilter) return false;
      if (statusFilter === 'starred') {
        if (!starOrder.has(it.key)) return false;
      } else if (statusFilter !== 'all' && it.status !== statusFilter) {
        return false;
      }
      const note = keyFavs.notes[it.key] || '';
      if (q && !`${it.project} ${it.email} ${it.key} ${it.kind} ${note}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const statusOrder: Record<string, number> = { valid: 0, unchecked: 1, invalid: 2 };
    const mul = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const sa = starOrder.has(a.key) ? starOrder.get(a.key)! : 999999;
      const sb = starOrder.has(b.key) ? starOrder.get(b.key)! : 999999;
      if (sa !== sb) return sa - sb;
      if (sortBy === 'none') return 0;
      if (sortBy === 'status') {
        return ((statusOrder[a.status] ?? 9) - (statusOrder[b.status] ?? 9)) * mul;
      }
      return String(a[sortBy] || '').localeCompare(String(b[sortBy] || '')) * mul;
    });
  }, [items, search, projectFilter, kindFilter, statusFilter, sortBy, sortDir, keyFavs]);

  useEffect(() => {
    const allowed = new Set(filtered.map((it) => it.key));
    setSelected((prev) => {
      let changed = false;
      const next: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (v && allowed.has(k)) next[k] = true;
        else if (v) changed = true;
      }
      return changed ? next : prev;
    });
  }, [filtered]);

  const visibleItems = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
  const pickedItems = useMemo(() => filtered.filter((it) => selected[it.key]), [filtered, selected]);

  const selectedItems = useMemo(() => {
    return pickedItems.length ? pickedItems : filtered;
  }, [filtered, pickedItems]);

  const hasActiveFilter = Boolean(search.trim() || projectFilter !== 'all' || kindFilter !== 'all' || statusFilter !== 'all');

  const toggleSort = (col: 'project' | 'kind' | 'email' | 'status') => {
    if (sortBy === col) {
      if (sortDir === 'asc') setSortDir('desc');
      else setSortBy('none');
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
  };

  const renderSortIcon = (col: 'project' | 'kind' | 'email' | 'status') => {
    if (sortBy !== col) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    return sortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    ) : (
      <ArrowUp className="h-3 w-3 text-zinc-900 dark:text-zinc-100" />
    );
  };

  const resetFilters = () => {
    setSearch('');
    setProjectFilter('all');
    setKindFilter('all');
    setStatusFilter('all');
  };

  const handleCopyBatch = async (onlyValid = false) => {
    const target = onlyValid
      ? selectedItems.filter((x) => x.status === 'valid')
      : selectedItems.filter((x) => x.status !== 'invalid');
    if (!target.length) {
      push(t('没有可复制的 Key', 'No keys to copy'), 'info');
      return;
    }
    const ok = await copyText(target.map((x) => x.key).join('\n'));
    if (ok) {
      push(
        t(
          `已复制 ${target.length} 条${onlyValid ? '存活' : ''} Key 到剪贴板`,
          `Copied ${target.length} ${onlyValid ? 'live ' : ''}keys`
        ),
        'success'
      );
    } else {
      push(t('剪贴板写入失败，请使用导出 TXT', 'Clipboard write failed; use TXT export'), 'error');
    }
  };

  const handleVerifyOne = async (row: KeyVaultItem) => {
    if (verifying || verifyingSingleKey) return;
    verifyAbortRef.current?.abort();
    const ctrl = new AbortController();
    verifyAbortRef.current = ctrl;
    setVerifyingSingleKey(row.key);
    try {
      await streamPostSSE(
        '/api/keys/verify',
        {
          keys: [{ key: row.key, project: row.project }],
          base_url: baseUrl.trim(),
          ping_chat: false,
          model: '',
        },
        (ev) => {
          if (ev.type === 'item') {
            const rawStatus = String(ev.status || '');
            const isUnverifiable = rawStatus === 'unverifiable';
            const st: KeyVaultItem['status'] = isUnverifiable ? 'unchecked' : ev.ok ? 'valid' : 'invalid';
            const detail = String(ev.detail || '');
            setItems((prev) => prev.map((r) => (r.key === row.key ? { ...r, status: st, detail } : r)));
            push(
              t(
                `${row.project} 单条验活：${isUnverifiable ? '待指定 Base URL' : ev.ok ? '存活' : '失效'}${detail ? ` (${detail})` : ''}`,
                `${row.project} check: ${isUnverifiable ? 'Base URL needed' : ev.ok ? 'Live' : 'Dead'}${detail ? ` (${detail})` : ''}`
              ),
              isUnverifiable ? 'info' : ev.ok ? 'success' : 'error'
            );
          }
        },
        ctrl.signal
      );
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') {
        push(e instanceof Error ? e.message : t('单条验活失败', 'Key check failed'), 'error');
      }
    } finally {
      if (verifyAbortRef.current === ctrl) verifyAbortRef.current = null;
      setVerifyingSingleKey(null);
    }
  };

  const toggleAll = (checked: boolean) => {
    const next: Record<string, boolean> = {};
    if (checked) {
      for (const it of visibleItems) next[it.key] = true;
    }
    setSelected(next);
  };

  const handleRunVerify = async () => {
    const batch = selectedItems.slice(0, 200);
    if (!batch.length) {
      push(t('没有可验活的 API Key', 'No API keys to verify'), 'error');
      return;
    }
    verifyAbortRef.current?.abort();
    const ctrl = new AbortController();
    verifyAbortRef.current = ctrl;
    setVerifyOpen(false);
    setVerifying(true);
    setVerifyProg({ done: 0, total: batch.length, live: 0, dead: 0 });
    try {
      await streamPostSSE(
        '/api/keys/verify',
        {
          keys: batch.map((b) => ({ key: b.key, project: b.project })),
          base_url: baseUrl.trim(),
          ping_chat: pingChat,
          model: modelName.trim(),
        },
        (ev) => {
          if (ev.type === 'item') {
            const idx = Number(ev.index || 0) - 1;
            const matched = batch[idx] || batch.find((b) => b.key === String(ev.key || ''));
            const k = matched?.key || String(ev.key || '');
            const rawStatus = String(ev.status || '');
            const isUnverifiable = rawStatus === 'unverifiable';
            const st: KeyVaultItem['status'] = isUnverifiable ? 'unchecked' : ev.ok ? 'valid' : 'invalid';
            const detail = String(ev.detail || '');
            if (k) {
              setItems((prev) =>
                prev.map((row) => (row.key === k ? { ...row, status: st, detail } : row))
              );
            }
            setVerifyProg((p) =>
              p
                ? {
                    ...p,
                    done: Number(ev.index || p.done + 1),
                    live: p.live + (ev.ok ? 1 : 0),
                    dead: p.dead + (!isUnverifiable && !ev.ok ? 1 : 0),
                  }
                : null
            );
          } else if (ev.type === 'done') {
            const unv = Number(ev.unverifiable || 0);
            push(
              t(
                `验活完成：存活 ${ev.live} 条，失效 ${ev.dead} 条${unv > 0 ? `，待配地址 ${unv} 条` : ''}`,
                `Verification complete: ${ev.live} live, ${ev.dead} dead${unv > 0 ? `, ${unv} need Base URL` : ''}`
              ),
              'success'
            );
          }
        },
        ctrl.signal
      );
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') {
        push(e instanceof Error ? e.message : t('流式验活中断', 'Verification stream interrupted'), 'error');
      }
    } finally {
      if (verifyAbortRef.current === ctrl) verifyAbortRef.current = null;
      setVerifying(false);
    }
  };

  const handleDownloadTxt = (onlyValid = false) => {
    const target = onlyValid
      ? selectedItems.filter((x) => x.status === 'valid')
      : selectedItems.filter((x) => x.status !== 'invalid');
    if (!target.length) {
      push(t('没有可导出的 Key', 'No keys to export'), 'info');
      return;
    }
    const txt = target.map((x) => x.key).join('\n') + '\n';
    const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${onlyValid ? 'verified_live' : 'live'}_keys_${target.length}.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
    push(t(`已导出 ${target.length} 条纯净 Key`, `Exported ${target.length} clean keys`), 'success');
  };

  const extractPastedKeys = (raw: string): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    const tsRe = /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/;
    for (const line of raw.split(/\r?\n/)) {
      const s = line.trim();
      if (!s || s.startsWith('#')) continue;
      let cand = s;
      if (s.includes('----')) {
        const parts = s.split('----').map((x) => x.trim());
        cand =
          parts.find((p, i) => i >= 2 && p.length >= 10 && !tsRe.test(p) && !p.includes('@')) ||
          parts[3] ||
          parts[2] ||
          parts[0] ||
          '';
      } else if (s.includes(',') || s.includes('\t')) {
        const parts = s.split(/[,\t]/).map((x) => x.trim().replace(/^["']|["']$/g, ''));
        cand =
          parts.find((p) => /^(sk-|gsk_|coa_|AIza|pk_|eyJ|hf_|sb_live_)/i.test(p)) ||
          parts.find((p) => p.length >= 16 && !tsRe.test(p) && !p.includes('@')) ||
          parts[0] ||
          '';
      }
      if (cand.length >= 10 && !tsRe.test(cand) && !seen.has(cand)) {
        seen.add(cand);
        out.push(cand);
      }
    }
    return out;
  };

  const handleRunPasteVerify = async () => {
    const keys = extractPastedKeys(pasteText).slice(0, 200);
    if (!keys.length) {
      push(
        t(
          '未从粘贴文本中提取到有效 Key（每行一条或 email----pw----key 格式）',
          'No valid keys found in pasted text (one per line or email----pw----key)'
        ),
        'error'
      );
      return;
    }
    pasteAbortRef.current?.abort();
    const ctrl = new AbortController();
    pasteAbortRef.current = ctrl;
    setPasteRunning(true);
    setPasteResults([]);
    try {
      await streamPostSSE(
        '/api/keys/verify',
        {
          keys: keys.map((k) => ({ key: k, project: 'external' })),
          base_url: pasteBaseUrl.trim(),
          ping_chat: pastePingChat,
          model: '',
        },
        (ev) => {
          if (ev.type === 'item') {
            const idx = Number(ev.index || 0) - 1;
            const origKey = keys[idx] || String(ev.key || ev.masked_key || '');
            const rawStatus = String(ev.status || '');
            const status: 'live' | 'dead' | 'unverifiable' =
              rawStatus === 'unverifiable' ? 'unverifiable' : ev.ok ? 'live' : 'dead';
            setPasteResults((prev) => [
              ...prev,
              { key: origKey, status, ok: status === 'live', detail: String(ev.detail || '') },
            ]);
          } else if (ev.type === 'done') {
            const unv = Number(ev.unverifiable || 0);
            push(
              t(
                `外部 Key 验活完成：存活 ${ev.live} / 失效 ${ev.dead}${unv > 0 ? ` / 待配地址 ${unv}` : ''}`,
                `External check complete: ${ev.live} live / ${ev.dead} dead${unv > 0 ? ` / ${unv} need Base URL` : ''}`
              ),
              'success'
            );
          }
        },
        ctrl.signal
      );
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') {
        push(e instanceof Error ? e.message : t('粘贴验活中断', 'External check interrupted'), 'error');
      }
    } finally {
      if (pasteAbortRef.current === ctrl) pasteAbortRef.current = null;
      setPasteRunning(false);
    }
  };

  const handleBuildOneApi = async () => {
    const validList = selectedItems.filter((x) => x.status !== 'invalid').map((x) => x.key);
    if (!validList.length) {
      push(t('当前选中项中没有可用（非失效）Key', 'No usable keys in selection'), 'error');
      return;
    }
    try {
      const res = await apiFetch<{ count: number; channels: unknown[] }>('/api/keys/oneapi', {
        method: 'POST',
        body: JSON.stringify({
          keys: validList,
          name_prefix: oaPrefix,
          base_url: oaBase,
          models: oaModels,
          aggregate: oaAggregate,
        }),
      });
      setOaResult(JSON.stringify(res.channels, null, 2));
      push(
        oaAggregate
          ? t(
              `已合并 ${validList.length} 条 Key 为 1 条 New-API 多 Key 轮换渠道`,
              `Merged ${validList.length} keys into 1 New-API rotation channel`
            )
          : t(
              `已生成 ${res.count} 条 One-API / New-API 独立渠道配置`,
              `Generated ${res.count} One-API / New-API channel configs`
            ),
        'success'
      );
    } catch (e) {
      push(e instanceof Error ? e.message : t('生成失败', 'Generation failed'), 'error');
    }
  };

  const scopedValidCount = useMemo(
    () => selectedItems.filter((x) => x.status === 'valid').length,
    [selectedItems]
  );
  const scopedDeadItems = useMemo(
    () => selectedItems.filter((x) => x.status === 'invalid'),
    [selectedItems]
  );

  const handlePruneDead = async () => {
    if (!scopedDeadItems.length) return;
    const scopeHint = pickedItems.length
      ? t(`已勾选范围中的 ${scopedDeadItems.length} 条失效 Key`, `${scopedDeadItems.length} dead keys in selection`)
      : hasActiveFilter
        ? t(`当前筛选范围中的 ${scopedDeadItems.length} 条失效 Key`, `${scopedDeadItems.length} dead keys in filter`)
        : t(`全库 ${scopedDeadItems.length} 条已验活失效 Key`, `${scopedDeadItems.length} dead keys across vault`);
    const ok = await confirm({
      title: t(`物理剔除 ${scopeHint}？`, `Prune ${scopeHint}?`),
      description: t(
        '仅精确移除当前所选/筛选范围内的已失效记录（绝不跨工程误删未选中项），操作前自动创建 .bak 备份。',
        'Removes only dead entries in the current scope without affecting other projects. A .bak backup is created automatically.'
      ),
      confirmText: t(`确认剔除 (${scopedDeadItems.length})`, `Prune (${scopedDeadItems.length})`),
      danger: true,
    });
    if (!ok) return;
    setPruning(true);
    try {
      const res = await apiFetch<{ ok: boolean; removed?: number; skipped_projects?: string[] }>('/api/keys/prune', {
        method: 'POST',
        body: JSON.stringify({
          items: scopedDeadItems.map((x) => ({ key: x.key, project: x.project })),
        }),
      });
      const skipNote = res.skipped_projects?.length
        ? t(
            `（已保护跳过运行中工程：${res.skipped_projects.join(', ')}）`,
            ` (skipped running: ${res.skipped_projects.join(', ')})`
          )
        : '';
      push(
        t(
          `已剔除 ${res.removed ?? scopedDeadItems.length} 条失效记录并自动备份${skipNote}`,
          `Pruned ${res.removed ?? scopedDeadItems.length} dead keys with backup${skipNote}`
        ),
        'success'
      );
      await loadVault();
    } catch (e) {
      push(e instanceof Error ? e.message : t('剔除失效 Key 失败', 'Failed to prune dead keys'), 'error');
    } finally {
      setPruning(false);
    }
  };

  const handleSyncMagpie = async () => {
    const validList = selectedItems.filter((x) => x.status !== 'invalid').map((x) => x.key);
    if (!validList.length) {
      push(t('没有可同步的有效 Key', 'No valid keys to sync'), 'error');
      return;
    }
    if (!mpId.trim() || !mpName.trim() || !mpUrl.trim()) {
      push(
        t('请完整填写供应商 ID、显示名称和 API Base URL', 'Please fill in Provider ID, Display Name, and API Base URL'),
        'error'
      );
      return;
    }
    setSyncingMagpie(true);
    try {
      await apiFetch('/api/keys/sync-magpie', {
        method: 'POST',
        body: JSON.stringify({
          provider_id: mpId.trim(),
          name: mpName.trim(),
          chat_url: mpUrl.trim(),
          keys: validList,
          proxy_url: mpProxy.trim(),
        }),
      });
      push(
        t(
          `已同步 ${validList.length} 条 Key 至 Magpie 供应商 ${mpName}`,
          `Synced ${validList.length} keys to Magpie provider ${mpName}`
        ),
        'success'
      );
      setMagpieOpen(false);
    } catch (e) {
      push(e instanceof Error ? e.message : t('写入 Magpie 失败', 'Failed to write to Magpie'), 'error');
    } finally {
      setSyncingMagpie(false);
    }
  };

  const projectOpts = [
    { value: 'all', label: t(`全部站点 (${vault?.total || 0})`, `All Sites (${vault?.total || 0})`) },
    ...Object.entries(vault?.by_project || {}).map(([k, n]) => ({ value: k, label: `${k} (${n})` })),
  ];
  const kindOpts = [
    { value: 'all', label: t('全部格式', 'All Formats') },
    ...Object.entries(vault?.by_kind || {}).map(([k, n]) => ({ value: k, label: `${k} (${n})` })),
  ];

  const rowPad = density === 'compact' ? 'py-1.5' : 'py-2.5';
  const validCount = useMemo(() => items.filter((x) => x.status === 'valid').length, [items]);
  const invalidCount = useMemo(() => items.filter((x) => x.status === 'invalid').length, [items]);

  useEffect(() => {
    const totalCount = vault?.total ?? items.length;
    const isFiltered = filtered.length < totalCount;
    onSummary?.([
      {
        id: 'total',
        label: t('总 Key', 'Total'),
        value: totalCount,
        tone: 'neutral',
        active: statusFilter === 'all',
        onClick: () => setStatusFilter('all'),
      },
      ...(isFiltered ? [{ id: 'filtered', label: t('筛选', 'Filtered'), value: filtered.length, tone: 'blue' as BadgeTone }] : []),
      ...(validCount > 0
        ? [
            {
              id: 'valid',
              label: t('存活', 'Live'),
              value: validCount,
              tone: 'emerald' as BadgeTone,
              active: statusFilter === 'valid',
              onClick: () => setStatusFilter((s) => (s === 'valid' ? 'all' : 'valid')),
            },
          ]
        : []),
      ...(invalidCount > 0
        ? [
            {
              id: 'invalid',
              label: t('失效', 'Dead'),
              value: invalidCount,
              tone: 'rose' as BadgeTone,
              active: statusFilter === 'invalid',
              onClick: () => setStatusFilter((s) => (s === 'invalid' ? 'all' : 'invalid')),
            },
          ]
        : []),
    ]);
  }, [onSummary, vault?.total, items.length, filtered.length, validCount, invalidCount, statusFilter, t]);

  const exportMenuItems = [
    {
      id: 'copy-all',
      label: t(
        `复制可用 Key (${selectedItems.filter((x) => x.status !== 'invalid').length})`,
        `Copy Usable Keys (${selectedItems.filter((x) => x.status !== 'invalid').length})`
      ),
      hint: t('直接复制每行一条到剪贴板', 'Copy one key per line'),
      icon: <Copy className="h-3.5 w-3.5" />,
      disabled: !filtered.length,
      onSelect: () => void handleCopyBatch(false),
    },
    {
      id: 'copy-valid',
      label: t(`仅复制存活 Key (${scopedValidCount})`, `Copy Live Only (${scopedValidCount})`),
      hint: t('仅复制当前范围验活通过的 Key', 'Verified live keys in scope'),
      icon: <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />,
      disabled: scopedValidCount === 0,
      onSelect: () => void handleCopyBatch(true),
    },
    {
      id: 'txt-all',
      label: t('导出全部可用 TXT', 'Export Usable TXT'),
      hint: t(
        `${selectedItems.filter((x) => x.status !== 'invalid').length} 条非失效 Key`,
        `${selectedItems.filter((x) => x.status !== 'invalid').length} non-dead keys`
      ),
      icon: <Download className="h-3.5 w-3.5" />,
      disabled: !filtered.length,
      onSelect: () => handleDownloadTxt(false),
    },
    {
      id: 'txt-valid',
      label: t(`仅导存活 TXT (${scopedValidCount})`, `Export Live TXT (${scopedValidCount})`),
      hint: t('仅导出当前范围已验活通过的 Key', 'Verified live keys only'),
      icon: <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />,
      disabled: scopedValidCount === 0,
      onSelect: () => handleDownloadTxt(true),
    },
    {
      id: 'one-api',
      label: t('导出 One-API / New-API JSON', 'Export One-API / New-API JSON'),
      hint: t('支持单渠道多 Key 轮换聚合', 'Supports multi-key rotation channel'),
      icon: <Sparkles className="h-3.5 w-3.5 text-sky-500" />,
      disabled: !filtered.length,
      onSelect: () => {
        setOaResult('');
        setOneApiOpen(true);
      },
    },
    ...(meta?.features.magpie
      ? [
          {
            id: 'magpie',
            label: t('写入 Magpie 供应商', 'Sync to Magpie'),
            hint: t('原子同步至 providers.json', 'Atomic write to providers.json'),
            icon: <Send className="h-3.5 w-3.5 text-violet-500" />,
            disabled: !filtered.length,
            onSelect: () => setMagpieOpen(true),
          },
        ]
      : []),
  ];

  const allFilteredSelected = visibleItems.length > 0 && visibleItems.every((it) => selected[it.key]);
  const someFilteredSelected = visibleItems.some((it) => selected[it.key]) && !allFilteredSelected;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      {/* 自适应防截断筛选与动作栏（1280×740 单行零溢出） */}
      <Card className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 px-3 py-2">
        <div className="flex w-full min-w-0 flex-wrap items-center gap-1.5 lg:w-auto lg:flex-1">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder={t('搜邮箱 / Key / 备注…', 'Search email / key / note...')}
            inputRef={searchInputRef}
            size="sm"
            className="w-full sm:min-w-[140px] sm:flex-1 sm:max-w-[180px]"
          />
          <SelectMenu size="sm" value={projectFilter} onChange={setProjectFilter} options={projectOpts} className="w-full sm:w-40 shrink-0" />
          <SelectMenu size="sm" value={kindFilter} onChange={setKindFilter} options={kindOpts} className="w-[calc(50%-0.25rem)] sm:w-24 shrink-0" />
          <SelectMenu
            size="sm"
            value={statusFilter}
            onChange={setStatusFilter}
            className="w-[calc(50%-0.25rem)] sm:w-24 shrink-0"
            options={[
              { value: 'all', label: t('全部状态', 'All Status') },
              { value: 'starred', label: t(`星标置顶 (${keyFavs.starred.length})`, `Starred (${keyFavs.starred.length})`) },
              { value: 'valid', label: t('验活通过', 'Live') },
              { value: 'invalid', label: t('已失效', 'Dead') },
              { value: 'unchecked', label: t('未检验', 'Unchecked') },
            ]}
          />
          {hasActiveFilter && (
            <button
              type="button"
              onClick={resetFilters}
              title={t('重置全部筛选条件', 'Reset all filters')}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <span className="hidden h-5 w-px shrink-0 bg-zinc-200/90 lg:block dark:bg-zinc-800" aria-hidden="true" />

        <div className="flex flex-wrap items-center gap-1.5">
          <InstantTooltip
            label={
              showAllKeys
                ? t('恢复掩码隐藏全部 Key', 'Mask all API keys')
                : t('一键展示当前列表全部明文 Key', 'Reveal all API keys')
            }
          >
            <Button
              variant="secondary"
              size="sm"
              aria-label={showAllKeys ? t('隐藏明文 Key', 'Hide keys') : t('显示全部明文 Key', 'Reveal all keys')}
              aria-pressed={showAllKeys}
              onClick={() => {
                setShowAllKeys((v) => !v);
                setRevealed({});
              }}
              className={cn(
                'w-8 shrink-0 px-0!',
                showAllKeys &&
                  'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
              )}
            >
              {showAllKeys ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </Button>
          </InstantTooltip>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setPasteResults([]);
              setPasteOpen(true);
            }}
            title={t('自由粘贴外部 API Key 批量在线测活', 'Paste external API keys to batch verify')}
          >
            <ClipboardPaste className="h-3.5 w-3.5" />
            <span>{t('外部验活', 'External')}</span>
          </Button>
          {scopedDeadItems.length > 0 && (
            <Button
              variant="danger"
              size="sm"
              disabled={pruning}
              onClick={() => void handlePruneDead()}
              title={t('从台账移除验活失效的死 Key', 'Remove verified dead keys from ledger')}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>
                {pruning
                  ? t('剔除中…', 'Pruning...')
                  : t(`剔除失效 (${scopedDeadItems.length})`, `Prune (${scopedDeadItems.length})`)}
              </span>
            </Button>
          )}
          <ActionMenu
            label={t('导出', 'Export')}
            icon={<Download className="h-3.5 w-3.5" />}
            items={exportMenuItems}
            disabled={!filtered.length}
          />
          <Button
            variant="primary"
            size="sm"
            disabled={verifying || !filtered.length}
            onClick={() => setVerifyOpen(true)}
            title={
              selectedItems.length > 200
                ? t(
                    `单批最多验活 200 条（当前范围共 ${selectedItems.length} 条）`,
                    `Up to 200 keys per batch (${selectedItems.length} in scope)`
                  )
                : undefined
            }
          >
            <Play className="h-3.5 w-3.5" />
            <span>
              {verifying
                ? t('验活中…', 'Checking...')
                : selectedItems.length > 200
                  ? t(
                      `验活 (${Math.min(200, selectedItems.length)}/${selectedItems.length})`,
                      `Verify (${Math.min(200, selectedItems.length)}/${selectedItems.length})`
                    )
                  : t(`验活 (${selectedItems.length})`, `Verify (${selectedItems.length})`)}
            </span>
          </Button>
        </div>
      </Card>

      {/* 勾选批量操作提示条（有勾选时浮现） */}
      {pickedItems.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200/80 bg-sky-50/70 px-3 py-1.5 text-xs dark:border-sky-900/50 dark:bg-sky-950/30">
          <span className="font-medium text-sky-900 dark:text-sky-200">
            {isEn ? (
              <>
                Selected <span className="font-mono font-semibold">{pickedItems.length}</span> keys
              </>
            ) : (
              <>
                已勾选 <span className="font-mono font-semibold">{pickedItems.length}</span> 条 Key
              </>
            )}
          </span>
          <div className="flex items-center gap-1.5">
            <Button variant="secondary" size="sm" disabled={verifying} onClick={() => setVerifyOpen(true)}>
              <Play className="h-3 w-3" />
              <span>{t('验活已选', 'Verify')}</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={() => void handleCopyBatch(false)}>
              <Copy className="h-3 w-3" />
              <span>{t('复制已选', 'Copy')}</span>
            </Button>
            {scopedDeadItems.length > 0 && (
              <Button variant="danger" size="sm" disabled={pruning} onClick={() => void handlePruneDead()}>
                <Trash2 className="h-3 w-3" />
                <span>{t(`剔除失效 (${scopedDeadItems.length})`, `Prune (${scopedDeadItems.length})`)}</span>
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => setSelected({})}>
              <X className="h-3 w-3" />
              <span>{t('取消', 'Cancel')}</span>
            </Button>
          </div>
        </div>
      )}

      {/* SSE 实时验活进度条（完成后可关闭） */}
      {verifyProg && (
        <Card className="shrink-0 px-3.5 py-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-zinc-800 dark:text-zinc-200">
              {t(
                `在线验活进度：${verifyProg.done} / ${verifyProg.total}`,
                `Live verification: ${verifyProg.done} / ${verifyProg.total}`
              )}
            </span>
            <div className="flex items-center gap-3 font-mono tabular-nums">
              <span className="text-emerald-600 dark:text-emerald-400">
                {t(`存活 ${verifyProg.live}`, `Live ${verifyProg.live}`)}
              </span>
              <span className="text-rose-600 dark:text-rose-400">
                {t(`失效 ${verifyProg.dead}`, `Dead ${verifyProg.dead}`)}
              </span>
              {verifying ? (
                <button
                  type="button"
                  onClick={() => verifyAbortRef.current?.abort()}
                  className="rounded px-1.5 py-0.5 text-[11px] font-sans font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40 cursor-pointer"
                >
                  {t('停止', 'Stop')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setVerifyProg(null)}
                  className="rounded p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                  title={t('关闭进度条', 'Dismiss')}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
            <div
              className="h-full bg-emerald-500 transition-all duration-200"
              style={{ width: `${Math.round((verifyProg.done / Math.max(1, verifyProg.total)) * 100)}%` }}
            />
          </div>
        </Card>
      )}

      {/* Key 资产表（严格 flex-1 min-h-0 内部滚动 + sticky thead） */}
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {vaultLoading && items.length === 0 ? (
          <div className="min-h-0 flex-1 space-y-2 overflow-hidden p-4">
            <div className="h-8 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800/70" />
            {Array.from({ length: 8 }).map((_, idx) => (
              <div key={idx} className="h-9 animate-pulse rounded-lg bg-zinc-100/70 dark:bg-zinc-800/40" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6">
            {items.length > 0 && hasActiveFilter ? (
              <EmptyState
                icon={<KeyRound className="h-4 w-4" />}
                title={t('当前筛选条件下无匹配 Key', 'No matching API keys')}
                description={t(
                  `全库共 ${items.length} 条资产，但当前关键词或下拉筛选项未命中任何记录。`,
                  `${items.length} keys in vault, none match current filters.`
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
                icon={<KeyRound className="h-4 w-4" />}
                title={t('暂无 API Key 资产', 'No API keys yet')}
                description={t(
                  '通过任意站点跑出有效凭据并写入 results/accounts.txt 后，将自动汇聚去重展示。',
                  'Valid credentials harvested to results/accounts.txt appear here automatically, deduplicated across all projects.'
                )}
              />
            )}
          </div>
        ) : (
          <>
            {/* 移动端竖屏卡片列表（375-430px 零横向溢出） */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-200/80 bg-[var(--bg-surface)] px-3 py-2 text-xs dark:border-zinc-800 md:hidden">
              <div className="inline-flex items-center gap-2">
                <Checkbox
                  checked={allFilteredSelected}
                  indeterminate={someFilteredSelected}
                  onChange={toggleAll}
                  ariaLabel={t('全选当前筛选 Key', 'Select all filtered keys')}
                />
                <button
                  type="button"
                  onClick={() => toggleAll(!allFilteredSelected)}
                  className="font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {t('全选当前筛选', 'Select all')}
                </button>
              </div>
              <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                {pickedItems.length > 0
                  ? t(`已选 ${pickedItems.length} / ${filtered.length}`, `${pickedItems.length} / ${filtered.length} selected`)
                  : t(`共 ${filtered.length} 条`, `${filtered.length} total`)}
              </span>
            </div>
            <div className="stream-scroller min-h-0 flex-1 divide-y divide-zinc-100 overflow-y-auto dark:divide-zinc-800/70 md:hidden">
              {filtered.slice(0, visibleCount).map((it) => {
                const shown = revealed[it.key] !== undefined ? Boolean(revealed[it.key]) : showAllKeys;
                const isStarred = starredSet.has(it.key);
                const note = keyFavs.notes[it.key] || '';
                return (
                  <div
                    key={it.key}
                    className={cn(
                      'space-y-1.5 px-3 py-2.5 text-xs',
                      isStarred && 'bg-amber-50/30 dark:bg-amber-950/15'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        <Checkbox
                          checked={Boolean(selected[it.key])}
                          onChange={(checked) => setSelected((p) => ({ ...p, [it.key]: checked }))}
                          ariaLabel={t(`勾选 ${it.project} Key`, `Select ${it.project} key`)}
                        />
                        <button
                          type="button"
                          onClick={() => toggleStarKey(it.key)}
                          aria-label={isStarred ? t('取消星标置顶', 'Unstar key') : t('星标置顶该 Key', 'Pin key to top')}
                          className={cn('shrink-0 rounded p-0.5 cursor-pointer', isStarred ? 'text-amber-500' : 'text-zinc-400 dark:text-zinc-500')}
                        >
                          <Star className={cn('h-3.5 w-3.5', isStarred && 'fill-current')} />
                        </button>
                        <span className="truncate font-mono font-semibold text-zinc-900 dark:text-zinc-100" title={it.project}>
                          {it.project}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Badge tone={it.kind === 'OpenAI-Compat' ? 'emerald' : it.kind === 'JWT' ? 'violet' : 'blue'}>
                          {it.kind}
                        </Badge>
                        {it.status === 'valid' ? (
                          <Badge tone="emerald" className="max-w-[124px] overflow-hidden">
                            <CheckCircle2 className="h-3 w-3 shrink-0" />
                            <span className="min-w-0 truncate" title={it.detail || t('存活', 'Live')}>
                              {it.detail || t('存活', 'Live')}
                            </span>
                          </Badge>
                        ) : it.status === 'invalid' ? (
                          <Badge tone="rose" className="max-w-[124px] overflow-hidden">
                            <XCircle className="h-3 w-3 shrink-0" />
                            <span className="min-w-0 truncate" title={it.detail || t('失效', 'Dead')}>
                              {it.detail || t('失效', 'Dead')}
                            </span>
                          </Badge>
                        ) : it.detail ? (
                          <Badge tone="amber" className="max-w-[124px] overflow-hidden">
                            <span className="min-w-0 truncate" title={it.detail}>
                              {it.detail}
                            </span>
                          </Badge>
                        ) : (
                          <Badge tone="neutral">{t('未验', 'Unchecked')}</Badge>
                        )}
                      </div>
                    </div>
                    <div className="flex min-w-0 items-center justify-between gap-2 pl-6 text-[11px] text-zinc-500 dark:text-zinc-400">
                      <span className="min-w-0 truncate font-mono" title={it.email || ''}>{it.email || '—'}</span>
                      {note ? (
                        <button
                          type="button"
                          onClick={() => editKeyNote(it.key)}
                          title={t(`备注：${note}（点击修改）`, `Note: ${note} (click to edit)`)}
                          className="max-w-[120px] shrink-0 truncate rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 hover:bg-amber-500/25 dark:text-amber-300 cursor-pointer"
                        >
                          {note}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => editKeyNote(it.key)}
                          title={t('添加用途备注', 'Add note')}
                          aria-label={t('添加用途备注', 'Add note')}
                          className="inline-flex h-6 shrink-0 items-center gap-1 rounded px-1.5 text-[10.5px] text-zinc-400 hover:bg-[var(--bg-muted)] hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200 cursor-pointer"
                        >
                          <Pencil className="h-3 w-3" />
                          <span>{t('备注', 'Note')}</span>
                        </button>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-1.5 pl-6">
                      <span
                        onClick={() => {
                          void copyText(it.key).then((ok) => {
                            if (ok) push(t('已复制该条 Key', 'Key copied'), 'success');
                          });
                        }}
                        className="min-w-0 flex-1 truncate rounded bg-[var(--bg-mantle)] px-2 py-1 font-mono text-[11px] text-zinc-800 dark:text-zinc-200 cursor-pointer"
                      >
                        {shown ? it.key : it.masked_key}
                      </span>
                      <button
                        type="button"
                        onClick={() => setRevealed((p) => ({ ...p, [it.key]: !shown }))}
                        aria-label={shown ? t('隐藏明文', 'Hide') : t('显示明文', 'Reveal')}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--border-hairline)] text-zinc-500 cursor-pointer"
                      >
                        {shown ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        disabled={verifying || verifyingSingleKey !== null}
                        onClick={() => void handleVerifyOne(it)}
                        aria-label={t('单条快速验活', 'Verify this key')}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--border-hairline)] text-zinc-600 disabled:opacity-40 dark:text-zinc-400 cursor-pointer"
                      >
                        <Play className={cn('h-3 w-3', verifyingSingleKey === it.key && 'animate-pulse text-emerald-500')} />
                      </button>
                      <CopyButton text={it.key} label={t('复制', 'Copy')} />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="stream-scroller hidden min-h-0 flex-1 overflow-x-auto overflow-y-auto md:block">
              <table className="studio-table w-full min-w-[780px] table-fixed text-left text-xs">
                <colgroup>
                  <col className="w-16" />
                  <col className="w-[17%]" />
                  <col className="w-[110px]" />
                  <col className="w-[22%]" />
                  <col />
                  <col className="w-[120px]" />
                  <col className="w-[126px]" />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-[var(--bg-surface)]/95 backdrop-blur-xs shadow-[inset_0_-1px_0_0_var(--border-hairline)]">
                  <tr className="border-b border-zinc-200 text-zinc-500 dark:border-zinc-800">
                  <th className="px-3 py-2.5">
                    <Checkbox
                      checked={allFilteredSelected}
                      indeterminate={someFilteredSelected}
                      onChange={toggleAll}
                      ariaLabel={t('全选当前筛选 Key', 'Select all filtered keys')}
                    />
                  </th>
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('project')}
                      className={cn(
                        'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                        sortBy === 'project' && 'text-zinc-900 dark:text-zinc-100'
                      )}
                    >
                      <span>{t('站点', 'Site')}</span>
                      {renderSortIcon('project')}
                    </button>
                  </th>
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('kind')}
                      className={cn(
                        'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                        sortBy === 'kind' && 'text-zinc-900 dark:text-zinc-100'
                      )}
                    >
                      <span>{t('类型', 'Type')}</span>
                      {renderSortIcon('kind')}
                    </button>
                  </th>
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('email')}
                      className={cn(
                        'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                        sortBy === 'email' && 'text-zinc-900 dark:text-zinc-100'
                      )}
                    >
                      <span>{t('账号邮箱', 'Email')}</span>
                      {renderSortIcon('email')}
                    </button>
                  </th>
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">{t('凭据 / API Key', 'Credential / API Key')}</th>
                  <th className="whitespace-nowrap px-3 py-2.5 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('status')}
                      className={cn(
                        'inline-flex items-center gap-1 transition-colors hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer',
                        sortBy === 'status' && 'text-zinc-900 dark:text-zinc-100'
                      )}
                    >
                      <span>{t('存活状态', 'Status')}</span>
                      {renderSortIcon('status')}
                    </button>
                  </th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">{t('操作', 'Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                {filtered.slice(0, visibleCount).map((it) => {
                  const shown = revealed[it.key] !== undefined ? Boolean(revealed[it.key]) : showAllKeys;
                  const isStarred = starredSet.has(it.key);
                  const note = keyFavs.notes[it.key] || '';
                  return (
                    <tr
                      key={it.key}
                      className={cn(
                        'group hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40',
                        isStarred && 'bg-amber-50/30 dark:bg-amber-950/15'
                      )}
                    >
                      <td className={cn('whitespace-nowrap px-3', rowPad)}>
                        <div className="inline-flex items-center gap-1.5">
                          <Checkbox
                            checked={Boolean(selected[it.key])}
                            onChange={(checked) => setSelected((p) => ({ ...p, [it.key]: checked }))}
                            ariaLabel={t(`勾选 ${it.project} Key`, `Select ${it.project} key`)}
                          />
                          <button
                            type="button"
                            onClick={() => toggleStarKey(it.key)}
                            title={isStarred ? t('取消星标置顶', 'Unstar key') : t('星标置顶该 Key', 'Pin key to top')}
                            className={cn(
                              'rounded p-0.5 transition-colors cursor-pointer',
                              isStarred
                                ? 'text-amber-500'
                                : 'text-zinc-300 opacity-0 group-hover:opacity-100 hover:text-amber-500 dark:text-zinc-600'
                            )}
                          >
                            <Star className={cn('h-3.5 w-3.5', isStarred && 'fill-current')} />
                          </button>
                        </div>
                      </td>
                      <td className={cn('px-3 font-mono font-medium text-zinc-900 dark:text-zinc-100', rowPad)}>
                        <span className="block truncate" title={it.project}>{it.project}</span>
                      </td>
                      <td className={cn('whitespace-nowrap px-3', rowPad)}>
                        <Badge tone={it.kind === 'OpenAI-Compat' ? 'emerald' : it.kind === 'JWT' ? 'violet' : 'blue'}>
                          {it.kind}
                        </Badge>
                      </td>
                      <td className={cn('px-3 font-mono text-zinc-600 dark:text-zinc-400', rowPad)}>
                        {it.email ? (
                          <span className="block truncate" title={it.email}>{it.email}</span>
                        ) : (
                          <span className="text-zinc-400/60">—</span>
                        )}
                      </td>
                      <td className={cn('px-3 font-mono text-zinc-800 dark:text-zinc-200', rowPad)}>
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span
                            title={
                              shown
                                ? t(`${it.key}（点击复制）`, `${it.key} (click to copy)`)
                                : t('点击复制明文 Key', 'Click to copy key')
                            }
                            onClick={() => {
                              void copyText(it.key).then((ok) => {
                                if (ok) push(t('已复制该条 Key', 'Key copied'), 'success');
                              });
                            }}
                            className={cn(
                              'min-w-0 flex-1 truncate cursor-pointer hover:text-sky-600 dark:hover:text-sky-400',
                              shown && 'select-all text-zinc-950 dark:text-zinc-50'
                            )}
                          >
                            {shown ? it.key : it.masked_key}
                          </span>
                          <button
                            type="button"
                            onClick={() => setRevealed((p) => ({ ...p, [it.key]: !shown }))}
                            className="shrink-0 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                            title={shown ? t('隐藏明文', 'Hide') : t('显示明文', 'Reveal')}
                          >
                            {shown ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                          </button>
                          {note ? (
                            <button
                              type="button"
                              onClick={() => editKeyNote(it.key)}
                              title={t(`备注：${note}（点击修改）`, `Note: ${note} (click to edit)`)}
                              className="max-w-[96px] shrink-0 truncate rounded bg-amber-500/15 px-1.5 py-0.5 font-sans text-[10px] font-medium text-amber-700 hover:bg-amber-500/25 dark:text-amber-300 cursor-pointer"
                            >
                              {note}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => editKeyNote(it.key)}
                              title={t('添加用途备注', 'Add note')}
                              className="shrink-0 text-zinc-300 opacity-0 transition-opacity group-hover:opacity-100 hover:text-zinc-600 dark:text-zinc-600 dark:hover:text-zinc-300 cursor-pointer"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </td>
                      <td className={cn('overflow-hidden whitespace-nowrap px-3', rowPad)}>
                        {it.status === 'valid' ? (
                          <Badge tone="emerald" className="max-w-full overflow-hidden">
                            <CheckCircle2 className="h-3 w-3 shrink-0" />
                            <span className="min-w-0 truncate" title={it.detail || t('存活', 'Live')}>
                              {it.detail || t('存活', 'Live')}
                            </span>
                          </Badge>
                        ) : it.status === 'invalid' ? (
                          <Badge tone="rose" className="max-w-full overflow-hidden">
                            <XCircle className="h-3 w-3 shrink-0" />
                            <span className="min-w-0 truncate" title={it.detail || t('失效', 'Dead')}>
                              {it.detail || t('失效', 'Dead')}
                            </span>
                          </Badge>
                        ) : it.detail ? (
                          <Badge tone="amber" className="max-w-full overflow-hidden">
                            <span className="min-w-0 truncate" title={it.detail}>
                              {it.detail}
                            </span>
                          </Badge>
                        ) : (
                          <Badge tone="neutral">{t('未验', 'Unchecked')}</Badge>
                        )}
                      </td>
                      <td className={cn('whitespace-nowrap px-3 text-right', rowPad)}>
                        <div className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap">
                          <button
                            type="button"
                            disabled={verifying || verifyingSingleKey !== null}
                            onClick={() => void handleVerifyOne(it)}
                            title={t('单条快速验活', 'Verify this key')}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:text-zinc-950 disabled:opacity-40 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-100 cursor-pointer"
                          >
                            <Play className={cn('h-3 w-3', verifyingSingleKey === it.key && 'animate-pulse text-emerald-500')} />
                          </button>
                          <CopyButton text={it.key} label={t('复制', 'Copy')} />
                        </div>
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
                    `已显示 ${visibleCount} / ${filtered.length} 条 Key`,
                    `Showing ${visibleCount} / ${filtered.length} keys`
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

      {/* 在线验活参数弹窗 */}
      <Modal
        open={verifyOpen}
        onClose={() => setVerifyOpen(false)}
        title={t(
          `SSE 批量在线验活（共 ${Math.min(200, selectedItems.length)} 条）`,
          `Live Batch Verification (${Math.min(200, selectedItems.length)} keys)`
        )}
        subtitle={t(
          '留空 Base URL 将自动按站点适配或执行静态形状校验；填写 OpenAI 兼容端点可执行真实 /v1/models 探测。',
          'Leave Base URL empty to auto-match by site or run format checks; provide an OpenAI-compatible URL for real /v1/models probing.'
        )}
        footer={
          <>
            <Button variant="secondary" onClick={() => setVerifyOpen(false)}>{t('取消', 'Cancel')}</Button>
            <Button variant="primary" onClick={handleRunVerify}>{t('开始流式验活', 'Start Verification')}</Button>
          </>
        }
      >
        <div className="space-y-3.5 text-xs">
          <div className="space-y-1.5">
            <label className="font-medium text-zinc-700 dark:text-zinc-300">
              {t('OpenAI 兼容 Base URL（可选）', 'OpenAI-Compatible Base URL (optional)')}
            </label>
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={t('例如 https://api.groq.com/openai/v1', 'e.g. https://api.groq.com/openai/v1')}
              className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 text-sm dark:border-zinc-700"
            />
          </div>
          <Checkbox
            checked={pingChat}
            onChange={setPingChat}
            label={t(
              '附加 1-token /chat/completions 实测扣费校验（更准，耗时略长）',
              'Include 1-token /chat/completions probe (more accurate, slightly slower)'
            )}
          />
          {pingChat && (
            <div className="space-y-1.5">
              <label className="font-medium text-zinc-700 dark:text-zinc-300">
                {t('指定测试模型名（留空自动取列表首位）', 'Test Model Name (blank = first available)')}
              </label>
              <input
                value={modelName}
                onChange={(e) => setModelName(e.target.value)}
                placeholder="gpt-4o-mini"
                className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 text-sm dark:border-zinc-700"
              />
            </div>
          )}
        </div>
      </Modal>

      {/* One-API JSON 生成弹窗 */}
      <Modal
        open={oneApiOpen}
        onClose={() => setOneApiOpen(false)}
        title={t('一键导出 One-API / New-API 渠道 JSON', 'Export One-API / New-API Channel JSON')}
        maxWidth="max-w-2xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOneApiOpen(false)}>{t('关闭', 'Close')}</Button>
            {oaResult && <CopyButton text={oaResult} label={t('复制完整 JSON', 'Copy JSON')} />}
            <Button variant="primary" onClick={handleBuildOneApi}>{t('生成渠道配置', 'Generate Config')}</Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="font-medium">{t('渠道名称前缀', 'Channel Prefix')}</label>
              <input value={oaPrefix} onChange={(e) => setOaPrefix(e.target.value)} className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 dark:border-zinc-700" />
            </div>
            <div className="space-y-1">
              <label className="font-medium">{t('上游 Base URL', 'Upstream Base URL')}</label>
              <input value={oaBase} onChange={(e) => setOaBase(e.target.value)} className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 dark:border-zinc-700" />
            </div>
          </div>
          <div className="space-y-1">
            <label className="font-medium">{t('模型列表（逗号分隔）', 'Models (comma-separated)')}</label>
            <input value={oaModels} onChange={(e) => setOaModels(e.target.value)} className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 dark:border-zinc-700" />
          </div>
          <Checkbox
            checked={oaAggregate}
            onChange={setOaAggregate}
            label={t(
              '合并为单渠道多 Key 轮换池（New-API 推荐，自动换行拼接）',
              'Merge into single multi-key rotation channel (Recommended for New-API)'
            )}
          />
          {oaResult && (
            <pre className="stream-scroller max-h-64 overflow-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 font-mono text-[11px] text-[var(--text-primary)]">
              {oaResult}
            </pre>
          )}
        </div>
      </Modal>

      {/* Magpie 纳管弹窗（母港专属） */}
      <Modal
        open={magpieOpen}
        onClose={() => setMagpieOpen(false)}
        title={t('同步选中 Key 至本机 Magpie 供应商', 'Sync Keys to Local Magpie Provider')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setMagpieOpen(false)}>{t('取消', 'Cancel')}</Button>
            <Button variant="primary" disabled={syncingMagpie} onClick={handleSyncMagpie}>
              {syncingMagpie ? t('同步写入中…', 'Syncing...') : t('原子写入 providers.json', 'Write to providers.json')}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="font-medium">{t('供应商 ID', 'Provider ID')}</label>
              <input value={mpId} onChange={(e) => setMpId(e.target.value)} placeholder={t('如 coarena', 'e.g. coarena')} className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 dark:border-zinc-700" />
            </div>
            <div className="space-y-1">
              <label className="font-medium">{t('显示名称', 'Display Name')}</label>
              <input value={mpName} onChange={(e) => setMpName(e.target.value)} placeholder="Coarena" className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 dark:border-zinc-700" />
            </div>
          </div>
          <div className="space-y-1">
            <label className="font-medium">{t('API Base URL（末尾到 /v1）', 'API Base URL (ending with /v1)')}</label>
            <input value={mpUrl} onChange={(e) => setMpUrl(e.target.value)} placeholder="https://api.example.com/v1" className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 dark:border-zinc-700" />
          </div>
          <div className="space-y-1">
            <label className="font-medium">{t('探测代理（可选）', 'Probe Proxy (optional)')}</label>
            <input value={mpProxy} onChange={(e) => setMpProxy(e.target.value)} className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 dark:border-zinc-700" />
          </div>
        </div>
      </Modal>

      {/* 粘贴外部 Key 批量验活弹窗 */}
      <Modal
        open={pasteOpen}
        onClose={() => {
          pasteAbortRef.current?.abort();
          setPasteOpen(false);
        }}
        title={t('粘贴外部 API Key 实时批量验活', 'Verify External API Keys')}
        subtitle={t(
          '支持直接粘贴每行一条 Key、或四列台账 email----pw----key 文本；将自动去重并流式探测。',
          'Paste one key per line or email----pw----key rows. Automatically deduplicates and verifies via live stream.'
        )}
        maxWidth="max-w-2xl"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                pasteAbortRef.current?.abort();
                setPasteOpen(false);
              }}
            >
              {t('关闭', 'Close')}
            </Button>
            {pasteResults.some((r) => r.ok) && (
              <CopyButton
                text={pasteResults
                  .filter((r) => r.ok)
                  .map((r) => r.key)
                  .join('\n')}
                label={t(
                  `复制存活 (${pasteResults.filter((r) => r.ok).length})`,
                  `Copy Live (${pasteResults.filter((r) => r.ok).length})`
                )}
              />
            )}
            <Button variant="primary" disabled={pasteRunning || !pasteText.trim()} onClick={handleRunPasteVerify}>
              <Play className="h-3.5 w-3.5" />
              <span>
                {pasteRunning
                  ? t('流式验活中…', 'Verifying...')
                  : t(
                      `开始验活 (${extractPastedKeys(pasteText).length})`,
                      `Verify (${extractPastedKeys(pasteText).length})`
                    )}
              </span>
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium text-zinc-700 dark:text-zinc-300">
                {t(
                  'OpenAI 兼容 Base URL（留空仅自动识别已知前缀，其余标为待配地址）',
                  'OpenAI-Compatible Base URL (blank checks known prefixes only; others marked Needs Base URL)'
                )}
              </label>
              <input
                value={pasteBaseUrl}
                onChange={(e) => setPasteBaseUrl(e.target.value)}
                placeholder={t('例如 https://api.groq.com/openai/v1', 'e.g. https://api.groq.com/openai/v1')}
                className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 dark:border-zinc-700"
              />
            </div>
            <div className="flex items-end pb-2">
              <Checkbox
                checked={pastePingChat}
                onChange={setPastePingChat}
                label={t('附加 /chat/completions 实测扣费校验', 'Include /chat/completions test probe')}
              />
            </div>
          </div>

          <textarea
            rows={5}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={'sk-proj-xxxx...\ngsk_yyyy...\nuser@example.com----pass----sk-zzzz...'}
            className="w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] p-3 font-mono text-[11px] focus:border-zinc-400 focus:outline-none dark:border-zinc-700"
          />

          {pasteResults.length > 0 && (() => {
            const liveCount = pasteResults.filter((r) => r.status === 'live').length;
            const deadCount = pasteResults.filter((r) => r.status === 'dead').length;
            const unvCount = pasteResults.filter((r) => r.status === 'unverifiable').length;
            return (
              <div className="stream-scroller max-h-56 overflow-y-auto rounded-lg border border-zinc-200 bg-zinc-50/60 dark:border-zinc-800 dark:bg-zinc-900/50">
                <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-zinc-200/80 bg-zinc-50/95 px-2.5 py-1.5 text-[11px] backdrop-blur-xs dark:border-zinc-800 dark:bg-zinc-900/95">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">
                    {t(`已探测 ${pasteResults.length} 条`, `Checked ${pasteResults.length}`)}
                  </span>
                  <div className="flex items-center gap-2 font-mono tabular-nums">
                    <span className="text-emerald-600 dark:text-emerald-400">
                      {t(`存活 ${liveCount}`, `Live ${liveCount}`)}
                    </span>
                    <span className="text-rose-600 dark:text-rose-400">
                      {t(`失效 ${deadCount}`, `Dead ${deadCount}`)}
                    </span>
                    {unvCount > 0 && (
                      <span className="text-amber-600 dark:text-amber-400">
                        {t(`待配地址 ${unvCount}`, `Needs URL ${unvCount}`)}
                      </span>
                    )}
                  </div>
                </div>
                <div className="space-y-1.5 p-2.5">
                  {pasteResults.map((r, idx) => {
                    const tone = r.status === 'live' ? 'emerald' : r.status === 'unverifiable' ? 'amber' : 'rose';
                    const fallbackLabel =
                      r.status === 'live'
                        ? t('存活', 'Live')
                        : r.status === 'unverifiable'
                          ? t('待配 Base URL', 'Needs Base URL')
                          : t('失效', 'Dead');
                    return (
                      <div key={`${r.key}-${idx}`} className="flex min-w-0 items-center justify-between gap-2 text-[11px]">
                        <span className="min-w-0 flex-1 truncate font-mono text-zinc-800 dark:text-zinc-200" title={r.key}>
                          {r.key}
                        </span>
                        <Badge tone={tone} className="max-w-[200px] shrink-0 overflow-hidden">
                          {r.status === 'live' && <CheckCircle2 className="h-3 w-3 shrink-0" />}
                          {r.status === 'dead' && <XCircle className="h-3 w-3 shrink-0" />}
                          <span className="min-w-0 truncate" title={r.detail || fallbackLabel}>
                            {r.detail || fallbackLabel}
                          </span>
                        </Badge>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </div>
      </Modal>

      {/* Key 用途备注编辑弹窗 */}
      <Modal
        open={Boolean(noteModalKey)}
        onClose={() => setNoteModalKey(null)}
        title={t('编辑 API Key 用途备注', 'Edit API Key Note')}
        subtitle={t(
          '备注仅保存在本机浏览器工作台，最多 40 个字符，留空保存即可清除。',
          'Stored locally in this browser (up to 40 chars). Save empty to clear.'
        )}
        maxWidth="max-w-md"
        footer={
          <>
            {noteModalVal && (
              <Button variant="ghost" onClick={() => handleSaveKeyNote('')}>
                {t('清除备注', 'Clear')}
              </Button>
            )}
            <Button variant="secondary" onClick={() => setNoteModalKey(null)}>
              {t('取消', 'Cancel')}
            </Button>
            <Button variant="primary" onClick={() => handleSaveKeyNote(noteModalVal)}>
              {t('保存备注', 'Save')}
            </Button>
          </>
        }
      >
        <div className="space-y-2 text-xs">
          <input
            autoFocus
            maxLength={40}
            value={noteModalVal}
            onChange={(e) => setNoteModalVal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault();
                handleSaveKeyNote(noteModalVal);
              }
            }}
            placeholder={t('例如：主力翻译 Key / 仅作测试用途', 'e.g. Primary translation key / Testing only')}
            className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 text-xs focus:border-zinc-400 focus:outline-none dark:border-zinc-700"
          />
          <div className="text-right font-mono text-[10px] text-zinc-400">{noteModalVal.trim().length} / 40</div>
        </div>
      </Modal>
    </div>
  );
}
