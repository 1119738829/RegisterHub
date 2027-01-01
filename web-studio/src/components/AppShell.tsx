import React, { useEffect, useState } from 'react';
import {
  Activity,
  AppWindow,
  BookOpen,
  Bot,
  Briefcase,
  Coins,
  Compass,
  Cpu,
  ExternalLink,
  FileJson,
  FolderKey,
  KeyRound,
  Languages,
  LayoutDashboard,
  Loader2,
  Mail,
  Moon,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Rocket,
  Search,
  Settings,
  Sun,
} from 'lucide-react';
import type { ConsoleMeta, HubRouteId, RouteId, ServicesHealthResponse } from '../types';
import { localizeMetaSubtitle, useI18n } from '../lib/i18n';
import type { StudioPrefs } from '../lib/theme';
import { BrandLogo } from './BrandLogo';
import { PreferencesPopover } from './PreferencesPopover';
import { ServiceHeartbeatCard } from './ServiceHeartbeatCard';
import { Badge, InstantTooltip, cn } from './UiPrimitives';

interface NavItem {
  id: HubRouteId;
  label: string;
  icon: React.ReactNode;
  show: boolean;
}

export const HUB_TITLES: Record<HubRouteId, { group: string; title: string; subtitle: string }> = {
  dashboard: { group: '工作台', title: '仪表盘', subtitle: '全站产能 KPI、14 日走势、Key 分布与实时动态' },
  agent: { group: '工作台', title: 'AI 对话', subtitle: '自主注册 Agent：给目标 URL 自动探测、抓包、写适配器与试跑闭环' },
  fleet: { group: '工作台', title: '站点任务', subtitle: '站点管理、实时日志、失败回炉、报错现场与定时调度' },
  studio: { group: '工作台', title: '协议工坊', subtitle: '适配器在线编辑、HAR 抓包提炼协议骨架与空脚手架派生' },
  mail: { group: '资源与资产', title: '邮箱池', subtitle: '内置邮箱批量导入、在线验活、收件箱读信与原料分发' },
  proxies: { group: '资源与资产', title: '代理池', subtitle: '静态代理与住宅网关导入、节点清洗、IP 纯净度打分与历史战绩' },
  vault: { group: '资源与资产', title: '素材库', subtitle: '验证服务、外部爬虫 API、主页链接池与常用资料一站配置，跨站全会话直调' },
  assets: { group: '资源与资产', title: '账号资产', subtitle: 'API Key 在线验活导出与本地账号台账管理' },
  usage: { group: '资源与资产', title: 'Token 消耗', subtitle: 'LLM 用量趋势、前缀缓存省流、活跃热力图与模型 / 渠道 / 会话排行' },
  'ai-config': { group: '配置与系统', title: 'AI 引擎', subtitle: 'LLM 模型供应商、Agent 权限、Skill 技能、拦截审批与调用日志' },
  tools: { group: '配置与系统', title: '工具箱', subtitle: '多国实测身份地址、2FA TOTP 与四合一扩展指纹' },
  compound: { group: '配置与系统', title: '经验库', subtitle: '破局战例检索、体系健康分与一键复利沉淀' },
  layout: { group: '配置与系统', title: '视窗标定', subtitle: '单窗 / 2 / 4 / 6 并发无溢出视窗画布、防切割缩放微调与真机实景巡演' },
  system: { group: '配置与系统', title: '服务监控', subtitle: '核心依赖实时探活、一键自愈与三仓同步审计' },
  settings: { group: '配置与系统', title: '系统设置', subtitle: '代理与邮箱运行参数、外观偏好与批跑通知告警' },
};

export const HUB_TITLES_EN: Record<HubRouteId, { group: string; title: string; subtitle: string }> = {
  dashboard: { group: 'Workspace', title: 'Dashboard', subtitle: 'Site throughput KPIs, 14-day trend, key breakdown & live activity' },
  agent: { group: 'Workspace', title: 'AI Chat', subtitle: 'Autonomous onboarding agent: probe URL, inspect traffic, write & verify adapters' },
  fleet: { group: 'Workspace', title: 'Site Fleet', subtitle: 'Site tasks, live logs, failure recycling, blackbox snapshots & scheduler' },
  studio: { group: 'Workspace', title: 'Protocol Studio', subtitle: 'Online adapter editor, HAR protocol extraction & clean scaffolding' },
  mail: { group: 'Resources', title: 'Mail Pool', subtitle: 'Encrypted bulk mail import, liveness verification & live OTP inbox' },
  proxies: { group: 'Resources', title: 'Proxy Pool', subtitle: 'Static & residential gateways, node cleaning, IP purity scoring & history' },
  vault: { group: 'Resources', title: 'Resource Vault', subtitle: 'Verification services, crawler/search APIs, homepage link pools & reusable data' },
  assets: { group: 'Resources', title: 'Accounts & Keys', subtitle: 'API key liveness verification, bulk export & local account ledger' },
  usage: { group: 'Resources', title: 'Token Usage', subtitle: 'LLM token trends, prompt cache savings, 12-week heatmap & rankings' },
  'ai-config': { group: 'System', title: 'AI Engine', subtitle: 'LLM providers, agent tools, editable skills, approval guards & call logs' },
  tools: { group: 'System', title: 'Toolbox', subtitle: 'Multi-country profiles, 2FA TOTP & hardware fingerprints' },
  compound: { group: 'System', title: 'Playbooks', subtitle: 'Case study search, system health score & 1-click knowledge compounding' },
  layout: { group: 'System', title: 'Window Layout', subtitle: 'Anti-clipping multi-window presets (1 / 2 / 4 / 6) & DPI zoom calibration' },
  system: { group: 'System', title: 'Service Monitor', subtitle: 'Core dependency probes, self-healing & cross-edition audit' },
  settings: { group: 'System', title: 'Settings', subtitle: 'Proxy & mail runtime parameters, UI preferences & webhook alerts' },
};

export function AppShell({
  meta,
  accessText,
  route,
  onNavigate,
  prefs,
  onUpdatePrefs,
  health,
  agentRunningCount = 0,
  agentWaitingApprovalCount = 0,
  onOpenCmd,
  onOpenOnboarding,
  onPreloadOnboarding,
  tourOpen = false,
  onRefresh,
  refreshing,
  children,
}: {
  meta: ConsoleMeta | null;
  accessText: string;
  route: HubRouteId;
  onNavigate: (r: RouteId, subTab?: string) => void;
  prefs: StudioPrefs;
  onUpdatePrefs: (patch: Partial<StudioPrefs>) => void;
  health: ServicesHealthResponse | null;
  activeJobs?: number;
  retriableCount?: number;
  agentRunningCount?: number;
  agentWaitingApprovalCount?: number;
  onOpenCmd: () => void;
  onOpenOnboarding?: () => void;
  onPreloadOnboarding?: () => void;
  tourOpen?: boolean;
  onRefresh: () => void;
  refreshing: boolean;
  children: React.ReactNode;
}) {
  const { lang, isEn, toggleLang, t } = useI18n();
  const f = meta?.features;
  const [narrow, setNarrow] = useState(() =>
    typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 767px)').matches
  );
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const media = window.matchMedia('(max-width: 767px)');
    const resize = () => setNarrow(media.matches);
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);
  useEffect(() => setNavOpen(false), [route, narrow]);
  // 在手机上切换任意页面统一使用抽屉侧栏，不占用桌面侧栏宽度，也不改桌面偏好。
  const mobileDrawer = narrow && !tourOpen;
  const collapsed = tourOpen ? false : mobileDrawer ? !navOpen : prefs.sidebarCollapsed;
  const toggleSidebar = React.useCallback(() => {
    if (tourOpen) return;
    if (mobileDrawer) setNavOpen((prev) => !prev);
    else onUpdatePrefs({ sidebarCollapsed: !collapsed });
  }, [mobileDrawer, collapsed, onUpdatePrefs, tourOpen]);
  const floating = prefs.sidebarStyle === 'floating';
  const isFullBleed = route === 'agent' || route === 'layout';
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false
  );
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemThemeChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    setSystemDark(mq.matches);
    mq.addEventListener('change', onSystemThemeChange);
    return () => mq.removeEventListener('change', onSystemThemeChange);
  }, []);
  const isDark = prefs.theme === 'dark' || (prefs.theme === 'system' && systemDark);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (tourOpen) return;
      if (mobileDrawer && e.key === 'Escape') setNavOpen(false);
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() !== 'b') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      toggleSidebar();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileDrawer, toggleSidebar, tourOpen]);

  const navGroups: Array<{ heading: string; items: NavItem[] }> = [
    {
      heading: t('工作台', 'Workspace'),
      items: [
        { id: 'dashboard', label: t('仪表盘', 'Dashboard'), icon: <LayoutDashboard className="h-4 w-4" />, show: true },
        { id: 'agent', label: t('AI 对话', 'AI Chat'), icon: <Bot className="h-4 w-4" />, show: f?.ai_agent !== false },
        { id: 'fleet', label: t('站点任务', 'Site Fleet'), icon: <Rocket className="h-4 w-4" />, show: true },
        {
          id: 'studio',
          label:
            meta?.edition === 'community'
              ? t('站点工坊', 'Site Studio')
              : meta?.edition === 'pro'
                ? t('研发工坊', 'Dev Studio')
                : t('协议工坊', 'Protocol Studio'),
          icon: <FileJson className="h-4 w-4" />,
          show: Boolean(f?.har_studio) || meta?.edition === 'pro' || meta?.edition === 'community' || Boolean(f?.pro_adapters),
        },
      ],
    },
    {
      heading: t('资源与资产', 'Resources'),
      items: [
        {
          id: 'mail',
          label: t('邮箱池', 'Mail Pool'),
          icon: <Mail className="h-4 w-4" />,
          show: f?.builtin_mail !== false || Boolean(f?.materials),
        },
        { id: 'proxies', label: t('代理池', 'Proxy Pool'), icon: <Network className="h-4 w-4" />, show: true },
        { id: 'vault', label: t('素材库', 'Resource Vault'), icon: <FolderKey className="h-4 w-4" />, show: f?.resource_vault !== false },
        { id: 'assets', label: t('账号资产', 'Accounts & Keys'), icon: <KeyRound className="h-4 w-4" />, show: true },
        { id: 'usage', label: t('Token 消耗', 'Token Usage'), icon: <Coins className="h-4 w-4" />, show: f?.ai_agent !== false },
      ],
    },
    {
      heading: t('配置与系统', 'System'),
      items: [
        { id: 'ai-config', label: t('AI 引擎', 'AI Engine'), icon: <Cpu className="h-4 w-4" />, show: f?.ai_agent !== false },
        { id: 'tools', label: t('工具箱', 'Toolbox'), icon: <Briefcase className="h-4 w-4" />, show: f?.tools !== false },
        { id: 'compound', label: t('经验库', 'Playbooks'), icon: <BookOpen className="h-4 w-4" />, show: Boolean(f?.compound) },
        { id: 'layout', label: t('视窗标定', 'Window Layout'), icon: <AppWindow className="h-4 w-4" />, show: true },
        { id: 'system', label: t('服务监控', 'Service Monitor'), icon: <Activity className="h-4 w-4" />, show: true },
        { id: 'settings', label: t('系统设置', 'Settings'), icon: <Settings className="h-4 w-4" />, show: true },
      ],
    },
  ];

  const renderGroup = (heading: string, items: NavItem[], index: number) => {
    const visible = items.filter((i) => i.show);
    if (!visible.length) return null;
    return (
      <div
        key={heading}
        className={cn(
          'space-y-0.5',
          index > 0 && 'border-t border-zinc-200/70 pt-1.5 dark:border-zinc-800/70'
        )}
      >
        {/* 固定 16px 分组标题槽：收起时标题淡出并原地浮现细分隔线，保证全部图标 Y 坐标 0.0px 零跳动 */}
        <div className="relative flex h-4 items-center overflow-hidden">
          <span
            aria-hidden={collapsed}
            className={cn(
              'whitespace-nowrap pl-3 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase transition-[opacity,transform] ease-[cubic-bezier(0.22,1,0.36,1)] dark:text-zinc-400',
              collapsed
                ? 'pointer-events-none -translate-x-2 opacity-0 duration-120'
                : 'translate-x-0 opacity-100 duration-220 delay-75'
            )}
          >
            {heading}
          </span>
          <span
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute top-1/2 left-1/2 h-px w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-zinc-300/80 transition-[opacity,transform] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] dark:bg-zinc-700/80',
              collapsed ? 'scale-x-100 opacity-100 delay-100' : 'scale-x-0 opacity-0 duration-100'
            )}
          />
        </div>
        {visible.map((item) => {
          const active = route === item.id;
          const isAgentNav = item.id === 'agent';
          const hasAgentApproval = isAgentNav && agentWaitingApprovalCount > 0;
          const hasAgentRunning = isAgentNav && !hasAgentApproval && agentRunningCount > 0;
          const navTooltipLabel = hasAgentApproval
            ? `${heading} · ${item.label} (${t(`待审批 ${agentWaitingApprovalCount}`, `${agentWaitingApprovalCount} approval`)})`
            : hasAgentRunning
              ? `${heading} · ${item.label} (${t(`运行中 ${agentRunningCount}`, `${agentRunningCount} running`)})`
              : `${heading} · ${item.label}`;
          return (
            <InstantTooltip
              key={item.id}
              label={navTooltipLabel}
              side="right"
              disabled={!collapsed}
              className="w-full"
            >
              <button
                type="button"
                data-tour={`nav-${item.id}`}
                onClick={() => {
                  if (mobileDrawer) setNavOpen(false);
                  onNavigate(item.id);
                }}
                aria-label={collapsed ? navTooltipLabel : undefined}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex min-h-[40px] w-full items-center gap-2.5 rounded-lg py-1.5 pr-2.5 text-[13px] leading-5 font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-border)]/50 md:h-8 md:min-h-0 md:py-0 cursor-pointer',
                  collapsed ? 'overflow-visible' : 'overflow-hidden',
                  floating ? 'pl-[13px]' : 'pl-[14px]',
                  active
                    ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]/75 hover:text-[var(--text-primary)]'
                )}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 left-0 h-4 w-[2.5px] -translate-y-1/2 rounded-r-full bg-[var(--accent-bar)]"
                  />
                )}
                <span className="relative flex h-4 w-4 shrink-0 items-center justify-center">
                  {item.icon}
                  {collapsed && hasAgentApproval && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-1.5 -right-1.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-amber-500 px-1 font-mono text-[9px] leading-none font-bold text-white ring-2 ring-[var(--bg-mantle)]"
                    >
                      {agentWaitingApprovalCount > 9 ? '9+' : agentWaitingApprovalCount}
                    </span>
                  )}
                  {collapsed && hasAgentRunning && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-sky-500 ring-2 ring-[var(--bg-mantle)]"
                    />
                  )}
                </span>
                <span
                  aria-hidden={collapsed}
                  className={cn(
                    'flex min-w-0 flex-1 items-center gap-2 overflow-hidden whitespace-nowrap transition-[opacity,transform] ease-[cubic-bezier(0.22,1,0.36,1)]',
                    collapsed
                      ? 'pointer-events-none -translate-x-2 opacity-0 duration-120'
                      : 'translate-x-0 opacity-100 duration-220 delay-75'
                  )}
                >
                  <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
                  {hasAgentApproval && (
                    <span
                      title={t(`${agentWaitingApprovalCount} 个会话等待审批`, `${agentWaitingApprovalCount} awaiting approval`)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/18 px-1.5 py-0.5 font-mono text-[10px] leading-none font-semibold tabular-nums text-amber-700 dark:text-amber-300"
                    >
                      <span className="relative flex h-1.5 w-1.5">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
                        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-amber-500" />
                      </span>
                      <span>{agentWaitingApprovalCount}</span>
                    </span>
                  )}
                  {hasAgentRunning && (
                    <span
                      title={t(`${agentRunningCount} 个会话运行中`, `${agentRunningCount} running`)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-500/14 px-1.5 py-0.5 font-mono text-[10px] leading-none font-semibold tabular-nums text-sky-700 dark:text-sky-300"
                    >
                      <Loader2 className="h-2.5 w-2.5 animate-spin text-sky-500" />
                      <span>{agentRunningCount}</span>
                    </span>
                  )}
                </span>
              </button>
            </InstantTooltip>
          );
        })}
      </div>
    );
  };

  const titleDict = isEn ? HUB_TITLES_EN : HUB_TITLES;
  const rawMetaRoute = titleDict[route] || titleDict.dashboard;
  const metaRoute =
    meta?.edition === 'community'
      ? {
          ...rawMetaRoute,
          title: route === 'studio' ? t('站点工坊', 'Site Studio') : rawMetaRoute.title,
          subtitle:
            route === 'fleet'
              ? t('单线程站点适配器试跑、实时 SSE 日志与失败黑匣子快照', 'Single-thread adapter trials, live SSE logs & blackbox failure snapshots')
              : route === 'mail'
                ? t('内置邮箱池批量导入（Outlook / iCloud / IMAP）、验活与收件箱查码', 'Built-in mail pool import (Outlook / iCloud / IMAP), verification & live OTP reader')
                : route === 'proxies'
                  ? t('内置静态代理、动态住宅网关、API 提取源与 IP 纯净度打分', 'Static proxies, residential gateways, API feeds & IP purity scoring')
                  : route === 'assets'
                    ? t('API Key 验活导出与本地账号台账管理', 'API key verification, export & local account ledger')
                    : route === 'system'
                      ? t('开源版环境真执行诊断 (Doctor) 与核心探针', 'Community environment diagnostics (Doctor) & core health probes')
                      : route === 'settings'
                        ? t('内置双池、自定义代理、IMAP 接码与外观主题', 'Built-in pools, custom proxies, IMAP OTP & appearance settings')
                        : rawMetaRoute.subtitle,
        }
      : meta?.edition === 'pro'
        ? {
            ...rawMetaRoute,
            title: route === 'studio' ? t('研发工坊', 'Dev Studio') : rawMetaRoute.title,
            subtitle:
              route === 'mail'
                ? t('内置邮箱池批量导入、验活与收件箱实时读信', 'Encrypted mail pool bulk import, verification & live inbox OTP')
                : route === 'proxies'
                  ? t('内置代理池、动态住宅网关与 IP 纯净度打分', 'Built-in proxy pool, residential gateways & IP purity scoring')
                  : route === 'assets'
                    ? t('API Key 在线验活、One-API 导出与账号总台账', 'API key verification, One-API / gpt-load export & account ledger')
                    : route === 'system'
                      ? t('核心基础设施实时探活与运行状态', 'Core infrastructure health probes & runtime telemetry')
                      : rawMetaRoute.subtitle,
          }
        : rawMetaRoute;

  return (
    <div className="flex h-[100dvh] w-full max-w-full overflow-hidden overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* 左侧导航栏（Mantle 第二层表面，280ms Spring 缓出 + 图标零位移） */}
      {mobileDrawer && navOpen && (
        <button type="button" aria-label={t('关闭导航', 'Close navigation')}
          className="fixed inset-0 z-40 bg-black/25" onClick={toggleSidebar} />
      )}
      <aside
        className={cn(
          mobileDrawer ? (navOpen ? 'fixed inset-y-0 left-0 z-50 flex' : 'hidden') : 'relative flex',
          'h-full shrink-0 flex-col transition-[width] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[width]',
          floating
            ? cn('p-2.5 pr-0', collapsed ? 'w-[68px]' : 'w-[228px]')
            : cn(
                'border-r border-[var(--border-hairline)] bg-[var(--bg-mantle)]',
                collapsed ? 'w-[60px]' : 'w-[228px]'
              )
        )}
      >
        <div
          className={cn(
            'flex h-full min-h-0 flex-col overflow-hidden',
            floating &&
              'rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-mantle)] shadow-xs'
          )}
        >
          {/* 品牌头（固定左边距让 BrandLogo 展开/收起 0.0px 零位移，标题丝滑淡入淡出） */}
          <div
            className={cn(
              'flex h-12 shrink-0 items-center overflow-hidden border-b border-zinc-200/80 pr-3 dark:border-zinc-800/80',
              floating ? 'pl-[15px]' : 'pl-[16px]'
            )}
          >
            <InstantTooltip label={t('返回仪表盘', 'Back to Dashboard')} side="right" disabled={!collapsed} className="w-full min-w-0">
              <button
                type="button"
                onClick={() => {
                  if (mobileDrawer) setNavOpen(false);
                  onNavigate('dashboard');
                }}
                aria-label={t('返回仪表盘', 'Back to Dashboard')}
                className="flex w-full min-w-0 items-center gap-2.5 rounded-lg py-0.5 text-left transition-opacity hover:opacity-85 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 cursor-pointer"
              >
                <BrandLogo edition={meta?.edition} className="h-7 w-7 shrink-0" />
                <div
                  aria-hidden={collapsed}
                  className={cn(
                    'w-[152px] shrink-0 overflow-hidden whitespace-nowrap transition-[opacity,transform] ease-[cubic-bezier(0.22,1,0.36,1)]',
                    collapsed
                      ? 'pointer-events-none -translate-x-2 opacity-0 duration-120'
                      : 'translate-x-0 opacity-100 duration-220 delay-75'
                  )}
                >
                  <div className="truncate text-[13.5px] font-semibold leading-tight">
                    {meta?.brand || 'AutoRegister'}
                  </div>
                  <div className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                    {localizeMetaSubtitle(meta?.edition, meta?.subtitle, lang)}
                  </div>
                </div>
              </button>
            </InstantTooltip>
          </div>

          {/* 导航分组（3 组按工作流分区，740px 视窗零滚动） */}
          <nav className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overflow-x-hidden px-2 py-1.5">
            {navGroups.map((g, idx) => renderGroup(g.heading, g.items, idx))}
          </nav>

          {/* 底部紧凑水电心跳卡 + 版本（平滑 grid-rows 收展，零瞬切） */}
          <div className="shrink-0 border-t border-zinc-200/80 p-2 pb-safe dark:border-zinc-800/80">
            <div data-tour="sidebar-heartbeat">
              <ServiceHeartbeatCard
                health={health}
                collapsed={collapsed}
                onOpenServices={() => {
                  if (mobileDrawer) setNavOpen(false);
                  onNavigate('services');
                }}
              />
            </div>
            <div
              aria-hidden={collapsed}
              className={cn(
                'grid transition-[grid-template-rows,opacity,margin] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
                collapsed ? 'mt-0 grid-rows-[0fr] opacity-0' : 'mt-1.5 grid-rows-[1fr] opacity-100'
              )}
            >
              <div className="overflow-hidden">
                <div className="flex w-full items-center justify-between whitespace-nowrap px-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                  <span className="font-mono">v{meta?.version || '3.1.1'}</span>
                  {meta && ['mother', 'pro', 'community'].includes(meta.edition) && !f?.demo_mode ? (
                    <button
                      type="button"
                      title={t('控制台访问密码', 'Console password')}
                      onClick={() => {
                        onNavigate('settings', 'access');
                        if (narrow) setNavOpen(false);
                      }}
                      className="inline-flex min-w-0 cursor-pointer items-center gap-1 rounded px-1 py-0.5 text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--accent-text)]"
                    >
                      <KeyRound className="h-3 w-3 shrink-0" />
                      <span className="truncate">{accessText}</span>
                    </button>
                  ) : <span className="truncate">{accessText}</span>}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 右侧 10px 快捷点击折叠轨道 */}
        <button
          type="button"
          disabled={tourOpen}
          onClick={toggleSidebar}
          aria-label={collapsed ? t('展开侧边栏', 'Expand sidebar') : t('收起侧边栏', 'Collapse sidebar')}
          className={cn(
            'group/rail absolute inset-y-0 -right-[5px] z-20 flex w-[10px] items-center justify-center focus:outline-none',
            tourOpen ? 'pointer-events-none hidden' : collapsed ? 'cursor-e-resize' : 'cursor-w-resize'
          )}
        >
          <span className="h-12 w-[2px] rounded-full bg-transparent transition-colors duration-150 group-hover/rail:bg-zinc-400/70 dark:group-hover/rail:bg-zinc-500/70" />
        </button>
      </aside>

      {/* 右侧单屏主画布 */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* 44px 移动 / 48px 桌面顶栏 */}
        <header className="z-30 flex h-11 w-full min-w-0 shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/90 px-2 backdrop-blur-md sm:h-12 sm:gap-3 sm:px-4">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
            <InstantTooltip
              label={collapsed ? t('展开侧边栏', 'Expand sidebar') : t('收起侧边栏', 'Collapse sidebar')}
              shortcut="⌘B"
              side="bottom"
              disabled={tourOpen}
            >
              <button
                type="button"
                disabled={tourOpen}
                onClick={toggleSidebar}
                aria-label={collapsed ? t('展开侧边栏', 'Expand sidebar') : t('收起侧边栏', 'Collapse sidebar')}
                aria-expanded={!collapsed}
                className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-[color,background-color,transform] duration-150 hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 cursor-pointer"
              >
                <PanelLeftClose
                  className={cn(
                    'absolute h-3.5 w-3.5 transition-[opacity,transform] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
                    collapsed ? 'scale-75 opacity-0' : 'scale-100 opacity-100'
                  )}
                />
                <PanelLeftOpen
                  className={cn(
                    'absolute h-3.5 w-3.5 transition-[opacity,transform] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
                    collapsed ? 'scale-100 opacity-100' : 'scale-75 opacity-0'
                  )}
                />
              </button>
            </InstantTooltip>
            <div className="min-w-0">
              <div className={cn('flex items-center gap-2', mobileDrawer && 'overflow-hidden')}>
                <span className="hidden shrink-0 whitespace-nowrap text-[12.5px] font-medium text-[var(--text-secondary)] lg:inline">
                  {metaRoute.group}
                </span>
                <span className="hidden shrink-0 text-xs text-zinc-300 dark:text-zinc-700 lg:inline">/</span>
                <h1 className="truncate text-[15px] font-semibold text-[var(--text-primary)]">
                  {metaRoute.title}
                </h1>
                <Badge
                  tone={meta?.edition === 'community' ? 'emerald' : meta?.edition === 'pro' ? 'violet' : 'neutral'}
                  className={cn('hidden shrink-0 whitespace-nowrap sm:inline-flex', mobileDrawer && 'hidden!')}
                >
                  {meta?.edition === 'community'
                    ? t('开源社区版', 'Community')
                    : meta?.edition === 'pro'
                      ? t('PRO 商业版', 'Pro Edition')
                      : t('母港旗舰', 'Mother Hub')}
                </Badge>
                {f?.demo_mode && (
                  <span className="hidden shrink-0 xl:inline-flex">
                    <Badge tone="blue" className="shrink-0 whitespace-nowrap">
                      {t('在线交互演示 · 模拟数据', 'Live Demo · Mock Data')}
                    </Badge>
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            {f?.demo_mode && (
              <a
                href={f.github_url || 'https://github.com/waw666waw666/RegisterHub'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-300/80 bg-emerald-50 px-2.5 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-800/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
                title={t('克隆 RegisterHub 开源仓库到本地真实运行', 'Clone RegisterHub on GitHub to run locally')}
              >
                <span className="hidden sm:inline">{t('GitHub 源码', 'GitHub')}</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            <button
              type="button"
              onClick={onOpenCmd}
              className="hidden h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 sm:inline-flex cursor-pointer"
            >
              <Search className="h-3.5 w-3.5" />
              <span>{t('快速跳转…', 'Quick Jump...')}</span>
              <kbd className="rounded border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-1 py-0.5 font-mono text-[10px] leading-none text-[var(--text-muted)]">
                ⌘K
              </kbd>
            </button>

            <InstantTooltip
              label={
                prefs.autoRefresh
                  ? t('刷新数据（已开 15 秒自动刷新）', 'Refresh data (15s auto-refresh on)')
                  : t('刷新数据', 'Refresh data')
              }
              side="bottom"
            >
              <button
                type="button"
                onClick={onRefresh}
                aria-label={t('刷新数据', 'Refresh data')}
                className={cn(
                  'relative h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-[color,background-color,transform] duration-100 hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] active:translate-y-px focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 cursor-pointer',
                  route === 'agent' ? 'hidden sm:flex' : 'flex'
                )}
              >
                <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
                {prefs.autoRefresh && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-emerald-500"
                  />
                )}
              </button>
            </InstantTooltip>

            {onOpenOnboarding && !mobileDrawer && (
              <InstantTooltip label={t('打开交互式实操引导向导', 'Open interactive onboarding tour')} side="bottom">
                <button
                  type="button"
                  onClick={onOpenOnboarding}
                  onMouseEnter={onPreloadOnboarding}
                  aria-label={t('实操引导向导', 'Onboarding tour')}
                  className="hidden h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 md:inline-flex cursor-pointer"
                >
                  <Compass className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                  <span className="hidden xl:inline">{t('向导', 'Tour')}</span>
                </button>
              </InstantTooltip>
            )}

            <InstantTooltip label={isEn ? '切换为简体中文' : 'Switch to English'} side="bottom">
              <button
                type="button"
                data-testid="lang-toggle"
                onClick={toggleLang}
                aria-label={isEn ? '切换为简体中文' : 'Switch to English'}
                className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 cursor-pointer"
              >
                <Languages className="h-3.5 w-3.5 shrink-0" />
                <span className="inline-block w-[18px] text-center font-mono text-[11px]">{isEn ? 'EN' : '中'}</span>
              </button>
            </InstantTooltip>

            <InstantTooltip
              label={isDark ? t('一键切换浅色模式', 'Switch to light mode') : t('一键切换暗黑模式', 'Switch to dark mode')}
              side="bottom"
            >
              <button
                type="button"
                onClick={() => onUpdatePrefs({ theme: isDark ? 'light' : 'dark' })}
                aria-label={isDark ? t('切换浅色主题', 'Switch to light theme') : t('切换暗黑主题', 'Switch to dark theme')}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 cursor-pointer"
              >
                {isDark ? <Sun className="h-3.5 w-3.5 text-amber-400" /> : <Moon className="h-3.5 w-3.5" />}
              </button>
            </InstantTooltip>

            <PreferencesPopover
              prefs={prefs}
              onChange={onUpdatePrefs}
              onOpenOnboarding={onOpenOnboarding}
              onPreloadOnboarding={onPreloadOnboarding}
            />
          </div>
        </header>

        {/* 主内容区（严格 100% 视窗高度，零外层滚动；移动端 AI 对话全宽铺满） */}
        <main className={cn('flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden', isFullBleed ? 'p-0 sm:p-2.5' : 'p-2 sm:p-3')}>
          <div className="mx-auto flex h-full min-h-0 w-full max-w-none flex-1 flex-col overflow-hidden">
            <div key={route} className="anim-view-in flex h-full min-h-0 flex-1 flex-col overflow-hidden">
              {children}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
