import { useState } from 'react';
import { Code2, FileJson, FolderTree, Play, Rocket } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useI18n } from '../lib/i18n';
import type { ConsoleMeta } from '../types';
import { Badge, Button, CopyButton, HubTabBar, Modal, useToast } from '../components/UiPrimitives';
import { StudioPage } from './StudioPage';

export type StudioHubTab = 'adapters' | 'har';

export function StudioHubPage({
  meta,
  activeTab,
  onTabChange,
  onLaunchSite,
}: {
  meta: ConsoleMeta | null;
  activeTab: StudioHubTab;
  onTabChange: (t: StudioHubTab) => void;
  onLaunchSite?: (site: string) => void;
}) {
  const { push } = useToast();
  const { t, isEn } = useI18n();
  const isCommunity = meta?.edition === 'community';
  const isPro = meta?.edition === 'pro';
  const isAdapterMode = isPro || isCommunity;
  const showAdapters = isAdapterMode || Boolean(meta?.features.pro_adapters);
  const showHar = Boolean(meta?.features.har_studio);

  // 轻量「派生空脚手架」弹窗（替代冗余的 --probe 大页签；深度探测统一由 AI 直跑完成）
  const [scaffoldOpen, setScaffoldOpen] = useState(false);
  const [siteName, setSiteName] = useState('');
  const [siteUrl, setSiteUrl] = useState('');
  const [scaffolding, setScaffolding] = useState(false);
  const [scaffoldOut, setScaffoldOut] = useState('');
  const [lastSite, setLastSite] = useState('');

  const previewSlug =
    siteName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'acme';
  const previewPySlug = previewSlug.replace(/-/g, '_');
  const padTree = (name: string) => (name.length >= 25 ? `${name}  ` : name.padEnd(26));

  const handleScaffold = async () => {
    if (!siteName.trim() || scaffolding) return;
    setScaffolding(true);
    try {
      const res = await apiFetch<{ success: boolean; project_name?: string; path?: string; error?: string }>('/api/scaffold', {
        method: 'POST',
        body: JSON.stringify({ site_name: siteName.trim(), url: siteUrl.trim() }),
      });
      if (res.success) {
        setScaffoldOut(
          t(
            `已派生：${res.project_name} (${res.path})`,
            `Scaffolded: ${res.project_name} (${res.path})`
          )
        );
        setLastSite(res.project_name || siteName.trim());
        push(
          t(`脚手架派生成功：${res.project_name}`, `Scaffold created: ${res.project_name}`),
          'success'
        );
      } else {
        push(res.error || t('派生失败', 'Scaffold failed'), 'error');
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('派生失败', 'Scaffold failed'), 'error');
    } finally {
      setScaffolding(false);
    }
  };

  const tabs: Array<{ id: StudioHubTab; label: string; icon: React.ReactNode; show: boolean; hint: string }> = [
    {
      id: 'adapters',
      label: t('适配器源码', 'Adapter Source'),
      icon: <Code2 className="h-3.5 w-3.5" />,
      show: showAdapters,
      hint: t(
        '在线审查 sites/*.py 实测等级与 AST 校验编辑',
        'Inspect sites/*.py verification tiers & edit with AST check'
      ),
    },
    {
      id: 'har',
      label: t('HAR 提炼', 'HAR Studio'),
      icon: <FileJson className="h-3.5 w-3.5" />,
      show: showHar,
      hint: t(
        '上传 .har 抓包自动剥离静态噪音，0 Token 提炼 Python 协议骨架',
        'Upload .har captures to strip noise and extract Python skeletons with zero tokens'
      ),
    },
  ];

  const visibleTabs = tabs.filter((tb) => tb.show);
  const safeTab: StudioHubTab = visibleTabs.some((tb) => tb.id === activeTab)
    ? activeTab
    : visibleTabs[0]?.id || 'har';
  const activeMeta = visibleTabs.find((tb) => tb.id === safeTab);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      {visibleTabs.length <= 1 ? (
        <div className="flex shrink-0 items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            {activeMeta?.icon && (
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)]">
                {activeMeta.icon}
              </span>
            )}
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                {activeMeta?.label || t('HAR 协议提炼工坊', 'HAR Protocol Studio')}
              </div>
              {activeMeta?.hint && (
                <div className="truncate text-[11px] text-[var(--text-muted)]">{activeMeta.hint}</div>
              )}
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            className="shrink-0"
            onClick={() => {
              setScaffoldOut('');
              setScaffoldOpen(true);
            }}
            title={t(
              '无须消耗 LLM，快速派生空白标准站点工程骨架',
              'Quickly scaffold a blank site skeleton without LLM tokens'
            )}
          >
            <Rocket className="h-3.5 w-3.5 text-emerald-500" />
            <span>{t('派生空脚手架', 'New Scaffold')}</span>
          </Button>
        </div>
      ) : (
        <HubTabBar
          tabs={visibleTabs.map(({ id, label, icon }) => ({ id, label, icon }))}
          activeTab={safeTab}
          onChange={(id) => onTabChange(id as StudioHubTab)}
          rightSlot={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setScaffoldOut('');
                setScaffoldOpen(true);
              }}
              title={t(
                '无须消耗 LLM，快速派生空白标准站点工程骨架',
                'Quickly scaffold a blank site skeleton without LLM tokens'
              )}
            >
              <Rocket className="h-3.5 w-3.5 text-emerald-500" />
              <span>{t('派生空脚手架', 'New Scaffold')}</span>
            </Button>
          }
        />
      )}

      <div className="anim-view-in flex min-h-0 flex-1 flex-col overflow-hidden">
        <StudioPage meta={meta} onLaunchSite={onLaunchSite} controlledTab={safeTab} />
      </div>

      {/* 轻量空脚手架派生弹窗 */}
      <Modal
        open={scaffoldOpen}
        onClose={() => setScaffoldOpen(false)}
        title={
          isCommunity
            ? t('快速派生开源站点适配器骨架', 'Scaffold Community Site Adapter')
            : isPro
              ? t('快速派生 PRO 站点适配器骨架', 'Scaffold Pro Site Adapter')
              : t('快速派生空白独立子工程 (--scaffold)', 'Scaffold Standalone Sub-Project (--scaffold)')
        }
        subtitle={t(
          '如需 AI 自动探测接口并写完整注册逻辑，请直接使用「AI 对话」；此处适合纯手工开发快速建空壳。',
          'Use AI Agent for automatic probing and full adapter authoring; use this for a clean manual skeleton.'
        )}
        maxWidth="max-w-xl"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setScaffoldOpen(false)}>
              {t('关闭', 'Close')}
            </Button>
            {lastSite && onLaunchSite && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setScaffoldOpen(false);
                  onLaunchSite(lastSite);
                }}
              >
                <Play className="h-3.5 w-3.5" />
                <span>{t(`去站点任务查看 ${lastSite}`, `Open ${lastSite} in Fleet`)}</span>
              </Button>
            )}
            <Button
              variant="primary"
              size="sm"
              disabled={scaffolding || !siteName.trim()}
              onClick={() => void handleScaffold()}
            >
              <Rocket className="h-3.5 w-3.5" />
              <span>{scaffolding ? t('派生中…', 'Scaffolding…') : t('一键生成脚手架', 'Generate Scaffold')}</span>
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('站点代号', 'Site Slug')}</label>
              <input
                value={siteName}
                onChange={(e) => setSiteName(e.target.value)}
                placeholder={t('如 acme', 'e.g. acme')}
                className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 focus:border-zinc-400 focus:outline-none dark:border-zinc-700"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-zinc-700 dark:text-zinc-300">
                {t('注册页 URL（可选）', 'Signup URL (optional)')}
              </label>
              <input
                value={siteUrl}
                onChange={(e) => setSiteUrl(e.target.value)}
                placeholder="https://example.com/signup"
                className="h-9 w-full rounded-lg border border-zinc-200 bg-[var(--bg-canvas)] px-3 focus:border-zinc-400 focus:outline-none dark:border-zinc-700"
              />
            </div>
          </div>

          {scaffoldOut && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 font-mono text-[11px] text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
              {scaffoldOut}
            </div>
          )}

          <div className="space-y-2 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/60">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                <FolderTree className="h-3.5 w-3.5 text-emerald-500" />
                <span>{t('生成目录预览', 'Generated Layout Preview')}</span>
              </span>
              <Badge tone="neutral" className="font-mono text-[10px]">
                {isAdapterMode ? `sites/${previewPySlug}.py` : `${previewSlug}-register/`}
              </Badge>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5 font-mono text-[11px] leading-5 text-[var(--text-primary)]">
              {isCommunity
                ? isEn
                  ? `sites/${previewPySlug}.py    # Adapter skeleton extending BaseSiteAdapter`
                  : `sites/${previewPySlug}.py    # 继承 BaseSiteAdapter 的适配器骨架`
                : isPro
                  ? isEn
                    ? `sites/${previewPySlug}.py    # Adapter skeleton extending BaseSite`
                    : `sites/${previewPySlug}.py    # 继承 BaseSite 的适配器骨架`
                  : isEn
                    ? `${previewSlug}-register/
├── ${padTree('run.bat')}# One-click Windows terminal runner
├── ${padTree('config.json')}# Inherits mother proxy & mail presets
├── ${padTree(`${previewPySlug}_register.py`)}# Single-entry registration script
└── ${padTree('accounts.txt')}# Pending email queue`
                    : `${previewSlug}-register/
├── ${padTree('run.bat')}# Windows 独立终端一键批跑
├── ${padTree('config.json')}# 自动继承母港水电与代理预设
├── ${padTree(`${previewPySlug}_register.py`)}# 单入口脚本
└── ${padTree('accounts.txt')}# 待跑邮箱队列`}
            </pre>
            <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500">
              <code className="truncate font-mono text-zinc-700 dark:text-zinc-300">
                {isCommunity
                  ? `python main.py --run ${previewPySlug} --count 1`
                  : isPro
                    ? `python main.py --run ${previewPySlug} -n 1 -c 1`
                    : `python main.py --site ${previewSlug} --debug`}
              </code>
              <CopyButton
                text={
                  isCommunity
                    ? `python main.py --run ${previewPySlug} --count 1`
                    : isPro
                      ? `python main.py --run ${previewPySlug} -n 1 -c 1`
                      : `python main.py --site ${previewSlug} --debug`
                }
              />
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
