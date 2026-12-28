import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Download, KeyRound, Loader2, Radio, RefreshCw, Sparkles } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import type { MagpieProviderPreview, MagpieStatusResponse } from '../../types';
import { Badge, Button, Checkbox, Modal, SearchInput, StatusDot, ToggleSwitch, cn, useToast } from '../UiPrimitives';
import { ProviderIcon } from './ProviderIcon';

function formatLabel(fmt: string): { text: string; tone: 'blue' | 'violet' | 'emerald' | 'amber' } {
  if (fmt === 'anthropic') return { text: 'ANTHROPIC', tone: 'violet' };
  if (fmt === 'openai-responses') return { text: 'RESPONSES', tone: 'emerald' };
  if (fmt === 'gemini') return { text: 'GEMINI', tone: 'amber' };
  return { text: 'OPENAI', tone: 'blue' };
}

export interface LlmMagpieImportModalProps {
  open: boolean;
  onClose: () => void;
  status: MagpieStatusResponse | null;
  onRefreshStatus: () => Promise<MagpieStatusResponse | null>;
  onImported: () => Promise<void>;
}

export function LlmMagpieImportModal({
  open,
  onClose,
  status,
  onRefreshStatus,
  onImported,
}: LlmMagpieImportModalProps) {
  const { push } = useToast();
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const [onlyUsableUnimported, setOnlyUsableUnimported] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [overwrite, setOverwrite] = useState(false);
  const [importingDirect, setImportingDirect] = useState(false);
  const [importingGateway, setImportingGateway] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [skippedReasons, setSkippedReasons] = useState<Record<string, string>>({});

  const providers = useMemo(() => status?.providers || [], [status]);
  const prevOpenRef = useRef(false);
  const initializedSelRef = useRef(false);

  // 仅在 open 从 false -> true 瞬间初始化搜索与选中态（避免 15s 轮询刷新 providers 引用时清空用户搜索与勾选）
  useEffect(() => {
    if (!open) {
      prevOpenRef.current = false;
      initializedSelRef.current = false;
      return;
    }
    const justOpened = !prevOpenRef.current;
    prevOpenRef.current = true;
    if (justOpened) {
      setSearch('');
      setOnlyUsableUnimported(false);
      setSkippedReasons({});
      const initial = new Set<string>();
      for (const p of providers) {
        if (p.enabled && !p.delisted && !p.already_imported && p.key_count > 0 && Boolean(p.base_url?.trim())) {
          initial.add(p.id);
        }
      }
      setSelectedIds(initial);
      initializedSelRef.current = providers.length > 0;
    } else if (!initializedSelRef.current && providers.length > 0) {
      const initial = new Set<string>();
      for (const p of providers) {
        if (p.enabled && !p.delisted && !p.already_imported && p.key_count > 0 && Boolean(p.base_url?.trim())) {
          initial.add(p.id);
        }
      }
      setSelectedIds(initial);
      initializedSelRef.current = true;
    }
  }, [open, providers]);

  const filteredProviders = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = providers.filter((p) => {
      if (onlyUsableUnimported) {
        if (!p.enabled || p.delisted || p.already_imported || p.key_count <= 0 || !p.base_url?.trim()) {
          return false;
        }
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        (p.base_url || '').toLowerCase().includes(q) ||
        (p.pinned_models || []).some((m) => m.toLowerCase().includes(q))
      );
    });
    return [...list].sort((a, b) => {
      const aActive = a.enabled && !a.delisted ? 1 : 0;
      const bActive = b.enabled && !b.delisted ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      return (b.key_count || 0) - (a.key_count || 0);
    });
  }, [providers, search, onlyUsableUnimported]);

  const selectedKeysTotal = useMemo(() => {
    let sum = 0;
    for (const p of providers) {
      if (selectedIds.has(p.id)) sum += Number(p.key_count) || 0;
    }
    return sum;
  }, [providers, selectedIds]);

  const toggleOne = (id: string) => {
    initializedSelRef.current = true;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllActive = () => {
    initializedSelRef.current = true;
    const next = new Set<string>();
    for (const p of providers) {
      if (p.enabled && !p.delisted && p.key_count > 0 && Boolean(p.base_url?.trim())) {
        next.add(p.id);
      }
    }
    setSelectedIds(next);
  };

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefreshStatus();
    } finally {
      setRefreshing(false);
    }
  };

  const handleImportGateway = async () => {
    if (importingGateway || importingDirect) return;
    setImportingGateway(true);
    try {
      const res = await apiFetch<{
        ok?: boolean;
        imported?: Array<{ model_count?: number }> | number;
        model_count?: number;
        models_source?: string;
        updated?: number;
        detail?: string;
        error?: string;
      }>('/api/llm/magpie/import', {
        method: 'POST',
        body: JSON.stringify({
          provider_ids: [],
          mode: 'gateway',
          overwrite: true,
        }),
      });
      if (res?.ok === false) {
        push(res.error || res.detail || t('添加 Magpie 本地网关失败', 'Failed to add local Magpie gateway'), 'error');
        return;
      }
      await Promise.all([onImported(), onRefreshStatus()]);
      const mCnt = res?.model_count ?? (Array.isArray(res?.imported) ? res.imported[0]?.model_count : undefined) ?? 0;
      const srcHint = res?.models_source === 'gateway_live' ? t('实时', 'live') : t('配置', 'config');
      push(
        mCnt > 0
          ? t(
              `已${status?.gateway_imported ? '同步' : '接入'}本机 Magpie 网关（捕获 ${mCnt} 个${srcHint}模型）`,
              `${status?.gateway_imported ? 'Synced' : 'Connected'} local Magpie gateway (${mCnt} ${srcHint} models)`
            )
          : t('已一键添加本机 Magpie 本地网关节点', 'Added local Magpie gateway provider'),
        'success'
      );
      onClose();
    } catch (e) {
      push(e instanceof Error ? e.message : t('添加 Magpie 本地网关失败', 'Failed to add local Magpie gateway'), 'error');
    } finally {
      setImportingGateway(false);
    }
  };

  const handleImportSelected = async () => {
    if (selectedIds.size === 0 || importingDirect || importingGateway) return;
    setImportingDirect(true);
    setSkippedReasons({});
    try {
      const res = await apiFetch<{
        ok?: boolean;
        imported?: Array<{ magpie_id?: string; profile_id?: string; name?: string; key_count?: number }> | number;
        imported_count?: number;
        skipped?: string[] | number;
        skipped_reasons?: Record<string, string>;
        total_keys?: number;
        detail?: string;
        error?: string;
      }>('/api/llm/magpie/import', {
        method: 'POST',
        body: JSON.stringify({
          provider_ids: Array.from(selectedIds),
          mode: 'direct',
          overwrite,
        }),
      });
      if (res?.ok === false) {
        push(res.error || res.detail || t('导入 Magpie 供应商失败', 'Failed to import Magpie providers'), 'error');
        return;
      }
      await Promise.all([onImported(), onRefreshStatus()]);
      const importedCnt =
        res.imported_count ?? (Array.isArray(res.imported) ? res.imported.length : Number(res.imported || 0));
      const skippedCnt = Array.isArray(res.skipped) ? res.skipped.length : Number(res.skipped || 0);
      const reasonsMap = res.skipped_reasons && typeof res.skipped_reasons === 'object' ? res.skipped_reasons : {};
      const reasonEntries = Object.entries(reasonsMap);
      if (reasonEntries.length > 0) {
        setSkippedReasons(reasonsMap);
      }
      const reasonBrief =
        reasonEntries.length > 0
          ? reasonEntries
              .slice(0, 2)
              .map(([id, reason]) => `${id}: ${reason}`)
              .join('；') + (reasonEntries.length > 2 ? t(` 等 ${reasonEntries.length} 项`, ` (+${reasonEntries.length - 2} more)`) : '')
          : '';
      if (importedCnt === 0) {
        push(
          reasonBrief
            ? t(`未导入新节点（${reasonBrief}）`, `No providers imported (${reasonBrief})`)
            : skippedCnt > 0
              ? t(
                  `未导入新节点：${skippedCnt} 个已跳过（勾选左下角「覆盖已导入」可更新）`,
                  `No new providers imported: ${skippedCnt} skipped (enable "Overwrite existing" to update)`
                )
              : t(
                  '未导入任何节点，请检查选中供应商的端点与密钥状态',
                  'No providers imported. Check selected endpoints and keys.'
                ),
          'info'
        );
        return;
      }
      push(
        skippedCnt > 0
          ? t(
              `Magpie 导入完成：成功 ${importedCnt} 个，跳过 ${skippedCnt} 个${reasonBrief ? `（${reasonBrief}）` : ''}`,
              `Magpie import done: ${importedCnt} imported, ${skippedCnt} skipped${reasonBrief ? ` (${reasonBrief})` : ''}`
            )
          : t(`Magpie 导入完成：已导入 ${importedCnt} 个供应商`, `Imported ${importedCnt} Magpie providers`),
        'success'
      );
      onClose();
    } catch (e) {
      push(e instanceof Error ? e.message : t('导入 Magpie 供应商失败', 'Failed to import Magpie providers'), 'error');
    } finally {
      setImportingDirect(false);
    }
  };

  const gatewayAddr = status?.gateway_addr || t('本地网关', 'Local Gateway');
  const gatewayOnline = Boolean(status?.gateway_online);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('从本机 Magpie 导入模型与多 Key 池', 'Import Providers & Key Pools from Magpie')}
      subtitle={t(
        '支持独立导入供应商及全量多 Key 轮换池，或直接挂载本机 Magpie 统一网关。',
        'Import standalone providers with full multi-key pools, or connect to your local Magpie gateway.'
      )}
      maxWidth="max-w-2xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <ToggleSwitch
            size="sm"
            checked={overwrite}
            onChange={setOverwrite}
            label={t('覆盖已导入同名/同源节点', 'Overwrite existing imported providers')}
          />
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={onClose}>
              {t('取消', 'Cancel')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={selectedIds.size === 0 || importingDirect || importingGateway}
              onClick={() => void handleImportSelected()}
            >
              {importingDirect ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              <span>
                {t('一键导入选中', 'Import Selected')} ({selectedIds.size}
                {selectedKeysTotal > 0 ? ` · ${selectedKeysTotal} Keys` : ''})
              </span>
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-3.5">
        {/* 本机 Magpie 网关快捷接入卡片 */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200/90 bg-zinc-50/75 p-3 dark:border-zinc-800 dark:bg-zinc-900/60">
          <div className="flex min-w-0 items-center gap-2.5">
            <ProviderIcon name="Magpie" baseUrl={`http://${gatewayAddr}`} size="md" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-zinc-950 dark:text-zinc-50">
                  {t('本机 Magpie 本地网关', 'Local Magpie Gateway')}
                </span>
                <Badge tone={gatewayOnline ? 'emerald' : 'neutral'} className="font-mono text-[10px]">
                  <StatusDot status={gatewayOnline ? 'online' : 'standby'} />
                  <span>{gatewayOnline ? t('在线', 'Online') : t('待机', 'Standby')}</span>
                </Badge>
                {status?.gateway_version && (
                  <span className="font-mono text-[10.5px] text-zinc-400">v{status.gateway_version}</span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                <code className="font-mono">{gatewayAddr}</code>
                <span>·</span>
                <span>{t('通过 Magpie 统一转发，不复制上游 API Key', 'Routes via Magpie without copying upstream API keys')}</span>
              </div>
            </div>
          </div>

          <Button
            variant="secondary"
            size="sm"
            disabled={importingGateway || importingDirect}
            onClick={() => void handleImportGateway()}
          >
            {importingGateway ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Radio className="h-3.5 w-3.5" />}
            <span>
              {status?.gateway_imported
                ? t('同步网关最新模型', 'Sync Gateway Models')
                : t('一键添加本机 Magpie 本地网关', 'Add Local Magpie Gateway')}
            </span>
          </Button>
        </div>

        {/* 独立导入供应商筛选与批量控制栏 */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder={t(`筛选 ${providers.length} 个本机供应商或模型…`, `Filter ${providers.length} providers or models...`)}
              className="w-60"
            />
            <Button
              variant="ghost"
              size="sm"
              disabled={refreshing}
              onClick={() => void handleRefresh()}
              title={t('重新扫描本机 Magpie providers.json', 'Rescan local Magpie providers.json')}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setOnlyUsableUnimported((v) => !v)}
              className={cn(
                'inline-flex h-7 items-center rounded-md border px-2 text-[11px] font-medium transition-colors cursor-pointer',
                onlyUsableUnimported
                  ? 'border-zinc-400 bg-zinc-100 text-zinc-950 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-50'
                  : 'border-zinc-200 bg-white text-zinc-600 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
              )}
            >
              {t('仅看可用未导入', 'Usable & New')}
            </button>
            <Button variant="ghost" size="sm" onClick={selectAllActive} className="h-7 px-2 text-xs">
              {t('全选活跃', 'Select Active')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                initializedSelRef.current = true;
                setSelectedIds(new Set());
              }}
              className="h-7 px-2 text-xs"
            >
              {t('清空', 'Clear')}
            </Button>
          </div>
        </div>

        {/* 跳过原因明细（如有不兼容协议/缺 URL 等） */}
        {Object.keys(skippedReasons).length > 0 && (
          <div className="space-y-1 rounded-lg border border-amber-300/80 bg-amber-50/80 px-3 py-2 text-[11px] text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/35 dark:text-amber-200">
            <div className="flex items-center gap-1.5 font-medium">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>{t('部分节点因限制被跳过：', 'Some providers were skipped:')}</span>
            </div>
            <div className="max-h-24 space-y-0.5 overflow-y-auto pl-5 font-mono text-[10.5px]">
              {Object.entries(skippedReasons).map(([pid, reason]) => (
                <div key={pid} className="truncate" title={`${pid}: ${reason}`}>
                  <span className="font-semibold">{pid}</span>: {reason}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 供应商勾选清单 */}
        {!status?.available || providers.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-zinc-200 py-10 text-center dark:border-zinc-800">
            <Sparkles className="mb-2 h-5 w-5 text-zinc-400" />
            <div className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
              {t('未检测到本机 Magpie 供应商配置', 'No local Magpie provider config detected')}
            </div>
            <p className="mt-1 text-[11px] text-zinc-400">
              {status?.config_path
                ? t(`扫描路径：${status.config_path}`, `Scanned path: ${status.config_path}`)
                : t('请确认 ~/.config/magpie/providers.json 存在', 'Check that ~/.config/magpie/providers.json exists')}
            </p>
          </div>
        ) : filteredProviders.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-200 py-8 text-center text-xs text-zinc-400 dark:border-zinc-800">
            {t('无匹配的 Magpie 供应商', 'No matching Magpie providers')}
          </div>
        ) : (
          <div className="stream-scroller max-h-[340px] space-y-2 overflow-y-auto pr-1">
            {filteredProviders.map((p: MagpieProviderPreview) => {
              const checked = selectedIds.has(p.id);
              const fmt = formatLabel(p.format);
              const pinned = p.pinned_models || [];
              const extraModels = Math.max(0, (p.catalog_models?.length || 0) - pinned.length);

              return (
                <div
                  key={p.id}
                  onClick={() => toggleOne(p.id)}
                  className={cn(
                    'flex items-start gap-3 rounded-xl border p-3 transition-colors cursor-pointer select-none',
                    checked
                      ? 'border-zinc-400 bg-zinc-50/90 dark:border-zinc-600 dark:bg-zinc-900/90'
                      : 'border-zinc-200/90 bg-white hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-950/60 dark:hover:border-zinc-700',
                    (!p.enabled || p.delisted) && 'opacity-60'
                  )}
                >
                  <div className="pt-1" onClick={(e) => e.stopPropagation()}>
                    <Checkbox
                      checked={checked}
                      onChange={() => toggleOne(p.id)}
                      ariaLabel={t(`选择 ${p.name}`, `Select ${p.name}`)}
                    />
                  </div>

                  <ProviderIcon
                    name={p.name}
                    baseUrl={p.base_url}
                    model={pinned[0] || p.catalog_models?.[0]}
                    format={p.format}
                    iconUrl={p.icon_url}
                    size="md"
                    className="mt-0.5"
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-[13px] font-semibold text-zinc-950 dark:text-zinc-50">
                        {p.name}
                      </span>
                      <Badge tone={fmt.tone} className="px-1.5 py-0 font-mono text-[10px]">
                        {fmt.text}
                      </Badge>
                      <Badge
                        tone={p.key_count > 0 ? 'emerald' : 'neutral'}
                        className="px-1.5 py-0 font-mono text-[10px]"
                      >
                        <KeyRound className="h-2.5 w-2.5" />
                        <span>{p.key_count} Keys</span>
                      </Badge>
                      {p.already_imported && (
                        <Badge tone="blue" className="px-1.5 py-0 text-[10px]">
                          <Check className="h-2.5 w-2.5" />
                          <span>{t('已导入', 'Imported')}</span>
                        </Badge>
                      )}
                      {!p.base_url?.trim() && (
                        <Badge tone="amber" className="px-1.5 py-0 text-[10px]">
                          {t('缺少 Base URL', 'Missing Base URL')}
                        </Badge>
                      )}
                      {!p.enabled && (
                        <Badge tone="neutral" className="px-1.5 py-0 text-[10px]">
                          {t('Magpie 已停用', 'Disabled in Magpie')}
                        </Badge>
                      )}
                      {p.delisted && (
                        <Badge tone="rose" className="px-1.5 py-0 text-[10px]">
                          {t('已下架', 'Delisted')}
                        </Badge>
                      )}
                    </div>

                    <div className="mt-0.5 truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400" title={p.base_url}>
                      {p.base_url?.trim() || t('未配置 Base URL', 'Base URL not set')}
                    </div>

                    {pinned.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1">
                        {pinned.slice(0, 3).map((m) => (
                          <span
                            key={m}
                            className="max-w-[180px] truncate rounded border border-zinc-200/80 bg-zinc-100/80 px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
                            title={m}
                          >
                            {m}
                          </span>
                        ))}
                        {(pinned.length > 3 || extraModels > 0) && (
                          <span className="font-mono text-[10px] text-zinc-400">
                            +{Math.max(0, pinned.length - 3) + extraModels} {t('模型', 'models')}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}
