import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  Code2,
  Download,
  FileCode2,
  Pencil,
  Play,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useSaveShortcut } from '../lib/hooks';
import { useI18n } from '../lib/i18n';
import type { ConsoleMeta, HarResult, ProAdapterItem } from '../types';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import {
  Badge,
  Button,
  Card,
  Collapsible,
  CopyButton,
  SearchInput,
  cn,
  useConfirm,
  useToast,
} from '../components/UiPrimitives';

const TIER_META: Record<string, { labelZh: string; labelEn: string; tone: 'emerald' | 'amber' | 'neutral' }> = {
  verified: { labelZh: '实测闭环', labelEn: 'Verified', tone: 'emerald' },
  partial: { labelZh: '半闭环', labelEn: 'Partial', tone: 'amber' },
  template: { labelZh: '示例骨架', labelEn: 'Template', tone: 'neutral' },
};

function toFencedPython(code: string): string {
  const matches = code.match(/`{3,}/g);
  const maxRun = matches ? Math.max(...matches.map((m) => m.length)) : 0;
  const fence = '`'.repeat(Math.max(3, maxRun + 1));
  return `${fence}python\n${code}\n${fence}`;
}

export function StudioPage({
  meta,
  onLaunchSite,
  controlledTab,
}: {
  meta: ConsoleMeta | null;
  onLaunchSite?: (site: string) => void;
  controlledTab?: 'adapters' | 'har';
}) {
  const { push } = useToast();
  const confirm = useConfirm();
  const { t, isEn } = useI18n();
  const isPro = meta?.edition === 'pro' || meta?.edition === 'community';
  const hasAdapters = isPro || Boolean(meta?.features.pro_adapters);
  const studioTab: 'adapters' | 'har' = controlledTab ?? (hasAdapters ? 'adapters' : 'har');

  // PRO Adapter Source Browser & Online AST-Checked Editor
  const [adapters, setAdapters] = useState<ProAdapterItem[]>([]);
  const [adapterQuery, setAdapterQuery] = useState('');
  const [activeAdapter, setActiveAdapter] = useState('');
  const [adapterCode, setAdapterCode] = useState('');
  const [codeLoading, setCodeLoading] = useState(false);
  const [editingCode, setEditingCode] = useState(false);
  const [draftCode, setDraftCode] = useState('');
  const [savingCode, setSavingCode] = useState(false);
  const codeTextareaRef = useRef<HTMLTextAreaElement>(null);
  const codeReqSeqRef = useRef(0);
  const activeAdapterRef = useRef(activeAdapter);
  activeAdapterRef.current = activeAdapter;

  // HAR Studio (Mother & PRO)
  const [harSite, setHarSite] = useState('');
  const [harText, setHarText] = useState('');
  const [harLoading, setHarLoading] = useState(false);
  const [harRes, setHarRes] = useState<HarResult | null>(null);
  const [harStepsOpen, setHarStepsOpen] = useState(false);
  const [harDragOver, setHarDragOver] = useState(false);

  const isCodeDirty = editingCode && draftCode !== adapterCode;

  const loadAdapterCode = useCallback(
    async (name: string) => {
      if (!name) return;
      const reqSeq = ++codeReqSeqRef.current;
      setActiveAdapter(name);
      setEditingCode(false);
      setCodeLoading(true);
      try {
        const res = await apiFetch<{ name: string; file: string; code: string }>(
          `/api/studio/adapters/${encodeURIComponent(name)}/code`
        );
        if (reqSeq !== codeReqSeqRef.current) return;
        setAdapterCode(res.code || '');
        setDraftCode(res.code || '');
      } catch (e) {
        if (reqSeq !== codeReqSeqRef.current) return;
        setAdapterCode('');
        setDraftCode('');
        push(e instanceof Error ? e.message : t('读取适配器源码失败', 'Failed to load adapter source'), 'error');
      } finally {
        if (reqSeq === codeReqSeqRef.current) {
          setCodeLoading(false);
        }
      }
    },
    [push, t]
  );

  const handleSelectAdapter = async (name: string) => {
    if (savingCode || name === activeAdapter) return;
    if (isCodeDirty) {
      const ok = await confirm({
        title: t('放弃当前未保存的源码改动？', 'Discard unsaved source changes?'),
        description: t(
          `适配器 ${activeAdapter} 有尚未保存的编辑内容，切换后改动将丢失。`,
          `Adapter ${activeAdapter} has unsaved edits that will be lost if you switch.`
        ),
        confirmText: t('放弃并切换', 'Discard & Switch'),
        danger: true,
      });
      if (!ok) return;
    }
    await loadAdapterCode(name);
  };

  const handleCancelEdit = async () => {
    if (isCodeDirty) {
      const ok = await confirm({
        title: t('放弃未保存的源码修改？', 'Discard unsaved changes?'),
        description: t('取消编辑将还原至最近一次保存的源码内容。', 'Canceling will revert to the last saved version.'),
        confirmText: t('放弃修改', 'Discard'),
        danger: true,
      });
      if (!ok) return;
    }
    setDraftCode(adapterCode);
    setEditingCode(false);
  };

  const loadAdapters = useCallback(async () => {
    if (!isPro && !meta?.features.pro_adapters) return;
    try {
      const res = await apiFetch<{ total: number; adapters: ProAdapterItem[] }>('/api/studio/adapters');
      const list = res.adapters || [];
      setAdapters(list);
      if (list.length && !activeAdapterRef.current) {
        void loadAdapterCode(list[0].name);
      }
    } catch {
      // ignore if endpoint unavailable
    }
  }, [isPro, meta?.features.pro_adapters, loadAdapterCode]);

  const handleSaveAdapterCode = useCallback(async () => {
    if (!activeAdapter || !draftCode.trim() || savingCode) return;
    setSavingCode(true);
    try {
      const res = await apiFetch<{ ok: boolean; lines: number }>(
        `/api/studio/adapters/${encodeURIComponent(activeAdapter)}/code`,
        {
          method: 'POST',
          body: JSON.stringify({ code: draftCode }),
        }
      );
      if (res.ok) {
        setAdapterCode(draftCode);
        setEditingCode(false);
        push(
          t(
            `sites/${activeAdapter}.py 已通过 AST 语法校验并保存（${res.lines} 行，原文件已备份 .bak）`,
            `Saved sites/${activeAdapter}.py after AST check (${res.lines} lines, .bak backup created)`
          ),
          'success'
        );
        void loadAdapters();
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('保存适配器源码失败', 'Failed to save adapter source'), 'error');
    } finally {
      setSavingCode(false);
    }
  }, [activeAdapter, draftCode, savingCode, push, loadAdapters, t]);

  useSaveShortcut(
    () => {
      void handleSaveAdapterCode();
    },
    studioTab === 'adapters' && editingCode && !savingCode && Boolean(draftCode.trim())
  );

  useEffect(() => {
    void loadAdapters();
  }, [loadAdapters]);

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = `${draftCode.slice(0, start)}    ${draftCode.slice(end)}`;
      setDraftCode(next);
      window.requestAnimationFrame(() => {
        if (codeTextareaRef.current) {
          codeTextareaRef.current.selectionStart = start + 4;
          codeTextareaRef.current.selectionEnd = start + 4;
        }
      });
    }
  };

  const readHarFile = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setHarText(String(reader.result || ''));
      if (!harSite) setHarSite(file.name.replace(/\.(har|json)$/i, ''));
      push(t(`已载入 ${file.name}`, `Loaded ${file.name}`), 'info');
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleHarFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    readHarFile(e.target.files?.[0] || null);
    e.target.value = '';
  };

  const handleParseHar = async () => {
    if (!harText.trim()) return;
    setHarLoading(true);
    try {
      const res = await apiFetch<HarResult>('/api/studio/har', {
        method: 'POST',
        body: JSON.stringify({ har_text: harText, site_name: harSite.trim() }),
      });
      setHarRes(res);
      push(
        t(
          `解析完成：从 ${res.total_entries} 条请求提炼 ${res.api_steps.length} 条业务 API`,
          `Parsed: extracted ${res.api_steps.length} API steps from ${res.total_entries} requests`
        ),
        'success'
      );
    } catch (e) {
      push(e instanceof Error ? e.message : t('HAR 解析失败', 'Failed to parse HAR'), 'error');
    } finally {
      setHarLoading(false);
    }
  };

  const downloadSkeleton = () => {
    if (!harRes) return;
    const blob = new Blob([harRes.skeleton], { type: 'text/x-python;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${harRes.site || 'site'}_protocol.py`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const filteredAdapters = useMemo(() => {
    const q = adapterQuery.trim().toLowerCase();
    if (!q) return adapters;
    return adapters.filter((ad) => {
      const tier = TIER_META[ad.tier || 'template'];
      return `${ad.name} ${ad.class_name} ${ad.target_url || ''} ${tier?.labelZh || ''} ${tier?.labelEn || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [adapters, adapterQuery]);

  const selectedAdapterMeta = adapters.find((a) => a.name === activeAdapter);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-3 overflow-hidden">
      {/* Tab 1 (PRO): 已注册适配器分级目录 + AST 在线源码编辑器 */}
      {hasAdapters && studioTab === 'adapters' && (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden lg:grid-cols-5">
          <Card className="flex min-h-0 flex-col overflow-hidden p-4 lg:col-span-2">
            <div className="flex shrink-0 items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileCode2 className="h-4 w-4 text-violet-500" />
                <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  {t('适配器目录', 'Adapters')} ({filteredAdapters.length}/{adapters.length})
                </h2>
              </div>
              <Badge tone="violet">sites/*.py</Badge>
            </div>
            <SearchInput
              value={adapterQuery}
              onChange={setAdapterQuery}
              placeholder={t('搜适配器名称 / 类名 / URL…', 'Search adapter name / class / URL…')}
              size="sm"
              className="mt-2.5 shrink-0"
            />

            <div className="stream-scroller mt-2.5 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
              {filteredAdapters.length === 0 ? (
                <div className="rounded-lg border border-dashed border-zinc-200 py-8 text-center text-xs text-zinc-400 dark:border-zinc-800">
                  {t('无匹配的站点适配器', 'No matching site adapters')}
                </div>
              ) : (
                filteredAdapters.map((ad) => {
                  const active = ad.name === activeAdapter;
                  const tier = TIER_META[ad.tier || 'template'] || TIER_META.template;
                  return (
                    <button
                      key={ad.name}
                      type="button"
                      onClick={() => void handleSelectAdapter(ad.name)}
                      className={cn(
                        'flex w-full flex-col justify-between rounded-lg border p-2.5 text-left transition-colors cursor-pointer',
                        active
                          ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-600 dark:bg-zinc-800/90 dark:text-zinc-50 dark:ring-1 dark:ring-white/10'
                          : 'border-zinc-200/80 bg-zinc-50/60 text-zinc-800 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-200 dark:hover:bg-zinc-800/80'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate font-mono text-xs font-semibold">{ad.name}</span>
                          <Badge tone={tier.tone} className="shrink-0">
                            {isEn ? tier.labelEn : tier.labelZh}
                          </Badge>
                        </div>
                        <span className={cn('shrink-0 font-mono text-[10px]', active ? 'opacity-80' : 'text-zinc-400')}>
                          {isEn ? `${ad.lines} lines` : `${ad.lines} 行`}
                        </span>
                      </div>
                      <div className={cn('mt-1 truncate font-mono text-[10px]', active ? 'opacity-75' : 'text-zinc-400')}>
                        {ad.class_name} {ad.target_url ? `· ${ad.target_url}` : ''}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </Card>

          <Card className="flex min-h-0 flex-col overflow-hidden p-4 lg:col-span-3">
            {selectedAdapterMeta ? (
              <>
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Code2 className="h-4 w-4 text-sky-500" />
                    <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                      {t('源码审查', 'Source Review')} · {selectedAdapterMeta.file}
                    </h2>
                    <Badge tone="blue">{selectedAdapterMeta.class_name}</Badge>
                    <Badge tone={(TIER_META[selectedAdapterMeta.tier || 'template'] || TIER_META.template).tone}>
                      {isEn
                        ? (TIER_META[selectedAdapterMeta.tier || 'template'] || TIER_META.template).labelEn
                        : (TIER_META[selectedAdapterMeta.tier || 'template'] || TIER_META.template).labelZh}
                    </Badge>
                    {isCodeDirty && <Badge tone="amber">{t('未保存', 'Unsaved')}</Badge>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {meta?.features.adapter_editor && !editingCode && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setDraftCode(adapterCode);
                          setEditingCode(true);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        <span>{t('在线编辑', 'Edit')}</span>
                      </Button>
                    )}
                    {editingCode && (
                      <>
                        <Button variant="secondary" size="sm" onClick={() => void handleCancelEdit()}>
                          {t('取消', 'Cancel')}
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={savingCode || !isCodeDirty}
                          onClick={() => void handleSaveAdapterCode()}
                        >
                          <Save className="h-3.5 w-3.5" />
                          <span>{savingCode ? t('校验保存中…', 'Validating & saving…') : t('AST 校验并保存', 'Validate & Save')}</span>
                        </Button>
                      </>
                    )}
                    {onLaunchSite && !editingCode && (
                      <Button variant="primary" size="sm" onClick={() => onLaunchSite(selectedAdapterMeta.name)}>
                        <Play className="h-3.5 w-3.5" />
                        <span>{t('去站点任务启动', 'Launch in Fleet')}</span>
                      </Button>
                    )}
                  </div>
                </div>
                {editingCode ? (
                  <textarea
                    ref={codeTextareaRef}
                    value={draftCode}
                    onChange={(e) => setDraftCode(e.target.value)}
                    onKeyDown={handleEditorKeyDown}
                    spellCheck={false}
                    className="stream-scroller mt-2.5 min-h-0 w-full flex-1 resize-none rounded-xl border border-[var(--accent-border)] bg-[var(--bg-canvas)] p-3.5 font-mono text-[11px] leading-relaxed text-[var(--text-primary)] focus:outline-none"
                  />
                ) : codeLoading ? (
                  <div className="mt-2.5 flex min-h-0 flex-1 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50/70 text-xs text-zinc-400 dark:border-zinc-800 dark:bg-zinc-950/60">
                    {t('正在加载适配器源码…', 'Loading adapter source…')}
                  </div>
                ) : (
                  <MarkdownRenderer
                    text={toFencedPython(adapterCode || t('# 无源码内容', '# Empty source'))}
                    className="mt-2.5 flex min-h-0 flex-1 flex-col [&>div]:my-0 [&>div]:flex [&>div]:min-h-0 [&>div]:flex-1 [&>div]:flex-col [&>div>div:first-child]:shrink-0 [&_pre]:min-h-0 [&_pre]:flex-1 [&_pre]:overflow-y-auto"
                  />
                )}
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-xs text-zinc-400">
                {t('在左侧点击任意适配器即可审查完整源码', 'Select an adapter on the left to inspect its source')}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Tab 2: HAR 抓包自动生成协议骨架 */}
      {meta?.features.har_studio && studioTab === 'har' && (
        <Card className="flex min-h-0 flex-1 flex-col overflow-hidden p-3.5">
          {/* 单行紧凑工具栏：合并站点代号、上传 .har 与解析动作，释放双栏工作区高度 */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 pb-2.5 dark:border-zinc-800/80">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <input
                value={harSite}
                onChange={(e) => setHarSite(e.target.value)}
                placeholder={t('站点代号（留空自动从域名推导）', 'Site slug (auto-inferred from domain if empty)')}
                className="h-8 min-w-[200px] max-w-[320px] flex-1 rounded-lg border border-zinc-200 bg-white px-3 text-xs focus:border-zinc-400 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950"
              />
              <label className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800/80 cursor-pointer">
                <Upload className="h-3.5 w-3.5" />
                <span>{t('选择 .har 文件', 'Choose .har')}</span>
                <input type="file" accept=".har,.json" onChange={handleHarFile} className="hidden" />
              </label>
              <Button variant="primary" size="sm" disabled={harLoading || !harText.trim()} onClick={handleParseHar}>
                <Code2 className="h-3.5 w-3.5" />
                <span>{harLoading ? t('提炼中…', 'Extracting…') : t('解析生成骨架', 'Extract Skeleton')}</span>
              </Button>
            </div>
            {(harText || harSite || harRes) && (
              <Button
                variant="ghost"
                size="sm"
                className="shrink-0"
                onClick={() => {
                  setHarText('');
                  setHarSite('');
                  setHarRes(null);
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{t('清空', 'Clear')}</span>
              </Button>
            )}
          </div>

          <div className="mt-3 grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden lg:grid-cols-2">
            <div className="flex min-h-0 flex-col overflow-hidden">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!harDragOver) setHarDragOver(true);
                }}
                onDragLeave={() => setHarDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setHarDragOver(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) readHarFile(file);
                }}
                className={cn(
                  'relative flex min-h-0 flex-1 flex-col rounded-xl transition-all',
                  harDragOver && 'ring-2 ring-blue-500'
                )}
              >
                <textarea
                  value={harText}
                  onChange={(e) => setHarText(e.target.value)}
                  placeholder={t(
                    '直接将 Chrome DevTools 导出的 .har 文件拖放到此处，或粘贴 HAR JSON 内容…',
                    'Drop a .har file exported from Chrome DevTools here, or paste HAR JSON…'
                  )}
                  className="stream-scroller min-h-0 w-full flex-1 resize-none rounded-xl border border-zinc-200 bg-zinc-50/70 p-3 font-mono text-[11px] focus:border-zinc-400 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                />
                {harDragOver && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl bg-blue-500/10 backdrop-blur-[1px]">
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-blue-400 bg-white/95 px-3.5 py-2 text-xs font-semibold text-blue-700 shadow-sm dark:bg-zinc-900/95 dark:text-blue-300">
                      <Upload className="h-3.5 w-3.5" />
                      <span>{t('松手载入 .har 抓包文件', 'Drop to load .har capture')}</span>
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="flex min-h-0 flex-col gap-2.5 overflow-hidden">
              {harRes ? (
                <>
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="blue">{harRes.site}</Badge>
                      <Badge tone="neutral">
                        {t(`提炼 ${harRes.api_steps.length} 条 API`, `${harRes.api_steps.length} APIs extracted`)}
                      </Badge>
                      {harRes.signals.map((sig) => (
                        <Badge key={sig} tone="amber">{sig}</Badge>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button variant="secondary" size="sm" onClick={downloadSkeleton}>
                        <Download className="h-3.5 w-3.5" />
                        <span>{t('下载 .py', 'Download .py')}</span>
                      </Button>
                    </div>
                  </div>
                  {harRes.api_steps.length > 0 && (
                    <div className="shrink-0 overflow-hidden rounded-lg border border-zinc-200/90 bg-zinc-50/60 dark:border-zinc-800 dark:bg-zinc-900/50">
                      <button
                        type="button"
                        onClick={() => setHarStepsOpen((v) => !v)}
                        className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] font-medium text-zinc-700 transition-colors hover:bg-zinc-100/70 dark:text-zinc-300 dark:hover:bg-zinc-800/60 cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <ChevronRight
                            className={cn(
                              'h-3.5 w-3.5 text-zinc-400 transition-transform duration-200',
                              harStepsOpen && 'rotate-90'
                            )}
                          />
                          <span>{t('已捕获业务 API 端点', 'Captured API Endpoints')} ({harRes.api_steps.length})</span>
                        </span>
                        <span className="font-mono text-[10px] text-zinc-400">
                          {harStepsOpen
                            ? t('收起', 'Collapse')
                            : t('展开查看 method / path / status / signals', 'Expand method / path / status / signals')}
                        </span>
                      </button>
                      <Collapsible open={harStepsOpen}>
                        <div className="stream-scroller max-h-44 overflow-auto border-t border-zinc-200/80 bg-white dark:border-zinc-800 dark:bg-zinc-950/60">
                          <table className="w-full table-fixed text-left text-[11px]">
                            <colgroup>
                              <col className="w-[62px]" />
                              <col />
                              <col className="w-[56px]" />
                              <col className="w-[34%]" />
                            </colgroup>
                            <thead className="sticky top-0 z-10 border-b border-zinc-200/80 bg-zinc-50/95 text-[10.5px] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/95">
                              <tr>
                                <th className="px-2 py-1 font-medium">Method</th>
                                <th className="px-2 py-1 font-medium">Path</th>
                                <th className="px-2 py-1 text-right font-medium">Status</th>
                                <th className="px-2 py-1 font-medium">Signals</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                              {harRes.api_steps.map((step, idx) => {
                                const method = (step.method || 'GET').toUpperCase();
                                const mTone =
                                  method === 'POST'
                                    ? 'emerald'
                                    : method === 'PUT' || method === 'PATCH'
                                      ? 'amber'
                                      : method === 'DELETE'
                                        ? 'rose'
                                        : 'blue';
                                const stTone =
                                  step.status >= 200 && step.status < 300
                                    ? 'emerald'
                                    : step.status >= 400
                                      ? 'rose'
                                      : 'amber';
                                return (
                                  <tr
                                    key={`${method}-${step.path}-${idx}`}
                                    className="hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40"
                                  >
                                    <td className="px-2 py-1">
                                      <Badge tone={mTone} className="px-1.5 py-0 font-mono text-[10px]">
                                        {method}
                                      </Badge>
                                    </td>
                                    <td className="px-2 py-1 font-mono text-zinc-800 dark:text-zinc-200">
                                      <span className="block truncate" title={step.url || step.path}>
                                        {step.path || step.url || '—'}
                                      </span>
                                    </td>
                                    <td className="px-2 py-1 text-right font-mono tabular-nums">
                                      <Badge tone={stTone} className="px-1.5 py-0 font-mono text-[10px]">
                                        {step.status || '—'}
                                      </Badge>
                                    </td>
                                    <td className="px-2 py-1">
                                      {step.signals?.length ? (
                                        <div className="flex flex-wrap gap-1">
                                          {step.signals.map((sig) => (
                                            <Badge key={sig} tone="amber" className="px-1.5 py-0 text-[10px]">
                                              {sig}
                                            </Badge>
                                          ))}
                                        </div>
                                      ) : (
                                        <span className="text-zinc-400">—</span>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </Collapsible>
                    </div>
                  )}
                  <MarkdownRenderer
                    text={toFencedPython(harRes.skeleton)}
                    className="flex min-h-0 flex-1 flex-col [&>div]:my-0 [&>div]:flex [&>div]:min-h-0 [&>div]:flex-1 [&>div]:flex-col [&>div>div:first-child]:shrink-0 [&_pre]:min-h-0 [&_pre]:flex-1 [&_pre]:overflow-y-auto"
                  />
                </>
              ) : (
                <div className="flex min-h-0 flex-1 items-center justify-center rounded-xl border border-dashed border-zinc-200 text-xs text-zinc-400 dark:border-zinc-800">
                  {t('解析后的 Python 协议骨架将在此实时预览', 'Extracted Python protocol skeleton will preview here')}
                </div>
              )}
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
