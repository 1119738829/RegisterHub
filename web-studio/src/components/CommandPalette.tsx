import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Command } from 'cmdk';
import {
  Activity,
  AppWindow,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  Briefcase,
  Code2,
  Cpu,
  Database,
  FolderKey,
  GitCompare,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  Mail,
  Moon,
  Network,
  RefreshCw,
  Rocket,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Sun,
  Users,
} from 'lucide-react';
import type { ConsoleMeta, HubRouteId, RouteId } from '../types';
import type { ThemeMode } from '../lib/theme';
import { useI18n } from '../lib/i18n';
import { cn, useOverlayEscape, usePresence } from './UiPrimitives';

export function CommandPalette({
  open,
  onOpenChange,
  meta,
  siteNames = [],
  caseNames = [],
  onNavigate,
  onLaunchSite,
  onSearchCase,
  onThemeChange,
  onOpenOnboarding,
  onRefresh,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  meta: ConsoleMeta | null;
  siteNames?: string[];
  caseNames?: string[];
  onNavigate: (r: RouteId, subTab?: string) => void;
  onLaunchSite: (site: string) => void;
  onSearchCase: (keyword: string) => void;
  onThemeChange: (t: ThemeMode) => void;
  onOpenOnboarding?: () => void;
  onRefresh: () => void;
}) {
  const { t } = useI18n();
  useOverlayEscape(open, () => onOpenChange(false));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        if (typeof document !== 'undefined' && document.querySelector('[data-confirm-modal="true"]')) {
          return;
        }
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onOpenChange]);

  const { mounted, closing } = usePresence(open, 140);

  if (!mounted || typeof document === 'undefined') return null;

  const f = meta?.features;
  const routeGroups: Array<{
    id: string;
    heading: string;
    items: Array<{
      key: string;
      hub: HubRouteId;
      subTab?: string;
      keywords: string;
      label: string;
      icon: React.ReactNode;
      show: boolean;
    }>;
  }> = [
    {
      id: 'workspace',
      heading: t('工作台', 'Workspace'),
      items: [
        {
          key: 'dashboard',
          hub: 'dashboard',
          keywords: 'dashboard overview 仪表盘 总览',
          label: t('仪表盘总览 (Dashboard)', 'Dashboard Overview'),
          icon: <LayoutDashboard className="h-4 w-4" />,
          show: true,
        },
        {
          key: 'agent',
          hub: 'agent',
          keywords: 'agent ai chat approval direct run 直跑 对话',
          label: t('AI 对话 (自主注册 Agent 与实时审批流)', 'AI Chat (Autonomous Agent & Live Approvals)'),
          icon: <Bot className="h-4 w-4" />,
          show: f?.ai_agent !== false,
        },
        {
          key: 'fleet',
          hub: 'fleet',
          subTab: 'projects',
          keywords: 'fleet sites tasks logs blackbox errors 站点 任务 舰队 日志 黑匣子',
          label: t('站点任务、实时日志与报错现场', 'Fleet Tasks, Live Logs & Error Blackbox'),
          icon: <Rocket className="h-4 w-4" />,
          show: true,
        },
        {
          key: 'recycle',
          hub: 'fleet',
          subTab: 'recycle',
          keywords: 'recycle triage failed retry 失败 分诊 回炉',
          label: t('失败分诊与软失败回炉', 'Failure Triage & Soft-Failure Recycle'),
          icon: <RotateCcw className="h-4 w-4" />,
          show: Boolean(f?.recycle),
        },
        {
          key: 'studio',
          hub: 'studio',
          subTab: meta?.edition === 'pro' || meta?.edition === 'community' || f?.pro_adapters ? 'adapters' : 'har',
          keywords: 'studio har protocol workbench adapters capture scaffold source edit 协议 工坊 适配器 抓包 脚手架 源码 编辑',
          label:
            meta?.edition === 'community'
              ? t('站点工坊 (适配器在线编辑 / HAR 提炼 / 脚手架)', 'Site Studio (Adapter Editor / HAR Extractor / Scaffold)')
              : meta?.edition === 'pro'
                ? t('研发工坊 (适配器源码 / HAR 提炼)', 'Dev Studio (Adapter Source / HAR Extractor)')
                : t('协议工坊 (HAR 抓包提炼 / 派生脚手架)', 'Protocol Studio (HAR Extractor / Site Scaffold)'),
          icon: <Code2 className="h-4 w-4" />,
          show: Boolean(f?.har_studio) || meta?.edition === 'pro' || meta?.edition === 'community' || Boolean(f?.pro_adapters),
        },
      ],
    },
    {
      id: 'resources',
      heading: t('资源与资产', 'Resources & Assets'),
      items: [
        {
          key: 'mail-builtin',
          hub: 'mail',
          subTab: 'builtin',
          keywords: 'mail inbox outlook icloud imap import code builtin 邮箱 导入 接码 收件箱 内置邮箱池',
          label: t('邮箱池 · 内置邮箱导入、验活与收件箱查码', 'Mail Pool · Built-in Import, Verification & Inbox'),
          icon: <Mail className="h-4 w-4" />,
          show: f?.builtin_mail !== false,
        },
        {
          key: 'materials',
          hub: 'mail',
          subTab: 'materials',
          keywords: 'materials mail pool warehouse dispatch mailhub 邮箱 原料 总仓 分发',
          label: t('邮箱池 · 原料总仓 (MailHub 分发)', 'Mail Pool · Materials Warehouse (MailHub)'),
          icon: <Database className="h-4 w-4" />,
          show: Boolean(f?.materials),
        },
        {
          key: 'proxies-builtin',
          hub: 'proxies',
          subTab: 'builtin',
          keywords: 'proxies import static residential gateway api extract 代理池 导入 静态 住宅 网关 api 提取',
          label: t('代理池 · 内置静态代理、住宅网关与 API 提取源', 'Proxy Pool · Static Proxies, Residential Gateways & API Feeds'),
          icon: <Network className="h-4 w-4" />,
          show: f?.builtin_proxies !== false,
        },
        {
          key: 'proxies',
          hub: 'proxies',
          subTab: 'nodes',
          keywords: 'proxies ip score clean nodes purity 代理 评分 清洗 节点 纯净度',
          label: t('代理池 · 节点清洗与 IP 纯净度打分', 'Proxy Pool · Node Cleaning & IP Purity Scoring'),
          icon: <Network className="h-4 w-4" />,
          show: true,
        },
        {
          key: 'proxies-history',
          hub: 'proxies',
          subTab: 'history',
          keywords: 'proxies history score ledger cooldown 历史 积分 战绩 成功 冷却',
          label: t('代理池 · IP 历史战绩积分榜', 'Proxy Pool · IP Historical Scoreboard'),
          icon: <Network className="h-4 w-4" />,
          show: meta?.edition === 'mother' && Boolean(f?.easy_proxies),
        },
        {
          key: 'vault-captcha',
          hub: 'vault',
          subTab: 'captcha',
          keywords: 'vault captcha yescaptcha 2captcha capsolver 素材库 验证服务 打码 余额',
          label: t('素材库 · 验证服务配置 (YesCaptcha / 2Captcha / CapSolver)', 'Resource Vault · Verification Services'),
          icon: <FolderKey className="h-4 w-4" />,
          show: f?.resource_vault !== false,
        },
        {
          key: 'vault-services',
          hub: 'vault',
          subTab: 'services',
          keywords: 'vault api crawler firecrawl jina tavily github 素材库 外部接口 爬虫 密钥',
          label: t('素材库 · 外部爬虫 / 搜索 / 平台 API 密钥', 'Resource Vault · External Crawler & Search APIs'),
          icon: <FolderKey className="h-4 w-4" />,
          show: f?.resource_vault !== false,
        },
        {
          key: 'vault-links',
          hub: 'vault',
          subTab: 'links',
          keywords: 'vault links github homepage website social invite 素材库 主页 链接池 邀请码',
          label: t('素材库 · 主页与链接池 (GitHub / 网站 / 社交 / 邀请码)', 'Resource Vault · Homepages & Link Pools'),
          icon: <FolderKey className="h-4 w-4" />,
          show: f?.resource_vault !== false,
        },
        {
          key: 'vault-items',
          hub: 'vault',
          subTab: 'items',
          keywords: 'vault items snippets totp 2fa account 素材库 常用资料 文本 凭据',
          label: t('素材库 · 常用资料与 2FA / 可复用凭据', 'Resource Vault · Reusable Data, Accounts & 2FA'),
          icon: <FolderKey className="h-4 w-4" />,
          show: f?.resource_vault !== false,
        },
        {
          key: 'keys',
          hub: 'assets',
          subTab: 'keys',
          keywords: 'keys assets vault verify one-api magpie 金库 验活',
          label: t('账号资产 · API Key 验活与导出', 'Assets · API Key Verification & Export'),
          icon: <KeyRound className="h-4 w-4" />,
          show: true,
        },
        {
          key: 'accounts',
          hub: 'assets',
          subTab: 'accounts',
          keywords: 'accounts assets ledger export csv bitwarden 账号 台账 导出',
          label: t('账号资产 · 账号总台账与 CSV / Bitwarden 导出', 'Assets · Account Ledger & CSV / Bitwarden Export'),
          icon: <Users className="h-4 w-4" />,
          show: true,
        },
        {
          key: 'usage',
          hub: 'usage',
          keywords: 'token usage cost analytics cache billing trend heatmap 消耗 统计 缓存 费用 账单 趋势 热力图',
          label: t('Token 消耗 · LLM 用量趋势、缓存省流与模型/会话排行', 'Token Usage · LLM Trends, Cache Savings & Model/Session Ranks'),
          icon: <BarChart3 className="h-4 w-4" />,
          show: f?.ai_agent !== false,
        },
      ],
    },
    {
      id: 'system',
      heading: t('配置与系统', 'Configuration & System'),
      items: [
        {
          key: 'ai-config',
          hub: 'ai-config',
          keywords: 'ai-config llm providers agent skill approvals logs 模型池 审批 日志',
          label: t('AI 引擎 (模型供应商 / Agent / Skill / 拦截审批 / 调用日志)', 'AI Engine (Providers / Agents / Skills / Approvals / Logs)'),
          icon: <Cpu className="h-4 w-4" />,
          show: f?.ai_agent !== false,
        },
        {
          key: 'tools',
          hub: 'tools',
          keywords: 'tools identity address 2fa totp tax fingerprint 资质 工具箱 地址 税号 指纹',
          label: t('工具箱 (多国身份 / 2FA / 扩展指纹)', 'Toolbox (Identities / 2FA / Fingerprints)'),
          icon: <Briefcase className="h-4 w-4" />,
          show: f?.tools !== false,
        },
        {
          key: 'compound',
          hub: 'compound',
          keywords: 'compound cases playbook radar health 经验库 复利 战例 升级雷达',
          label: t('经验库 (破局战例检索与体系健康分)', 'Playbook (Case Studies & System Health Score)'),
          icon: <Sparkles className="h-4 w-4" />,
          show: Boolean(f?.compound),
        },
        {
          key: 'layout',
          hub: 'layout',
          keywords: 'layout window calibrate canvas split screen 视窗 标定 画布 分屏',
          label: t('视窗标定台 (1 / 2 / 4 / 6 并发画布 & 真机标定)', 'Window Layout (1 / 2 / 4 / 6 Concurrency Canvas & Calibration)'),
          icon: <AppWindow className="h-4 w-4" />,
          show: true,
        },
        {
          key: 'services',
          hub: 'system',
          subTab: 'health',
          keywords: 'services system health monitor probe self-test 服务监控 水电 探活 自测',
          label: t('服务监控 · 核心服务健康与连通实测', 'Services · Core Health & Connectivity Checks'),
          icon: <Activity className="h-4 w-4" />,
          show: true,
        },
        {
          key: 'editions',
          hub: 'system',
          subTab: 'editions',
          keywords: 'editions sync audit sanitize regression 三仓 同步 巡检 脱敏 回归',
          label: t('服务监控 · 三仓同步与脱敏审计', 'Services · Multi-Repo Sync & Sanitization Audit'),
          icon: <GitCompare className="h-4 w-4" />,
          show: Boolean(f?.editions_sync),
        },
        {
          key: 'settings',
          hub: 'settings',
          subTab: 'config',
          keywords: 'settings config runtime preferences theme 系统设置 运行配置 主题',
          label: t('系统设置 · 运行参数与外观偏好', 'Settings · Runtime Parameters & Appearance'),
          icon: <Settings className="h-4 w-4" />,
          show: true,
        },
        {
          key: 'notify',
          hub: 'settings',
          subTab: 'notify',
          keywords: 'notify alerts circuit breaker webhook 通知 告警 熔断',
          label: t('系统设置 · 通知推送与熔断告警', 'Settings · Notifications & Circuit-Breaker Alerts'),
          icon: <Bell className="h-4 w-4" />,
          show: f?.notify !== false,
        },
      ],
    },
  ];

  const run = (fn: () => void) => {
    fn();
    onOpenChange(false);
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('全局快捷命令', 'Global Command Palette')}
      className={cn('fixed inset-0 z-[80] flex items-start justify-center px-4 pt-[12vh]', closing && 'pointer-events-none')}
    >
      <div
        className={cn(
          closing ? 'anim-overlay-out' : 'anim-overlay',
          'fixed inset-0 bg-black/20 backdrop-blur-[2px] dark:bg-black/45'
        )}
        onClick={() => onOpenChange(false)}
      />
      <Command
        className={cn(
          closing ? 'anim-modal-out' : 'anim-modal',
          'relative z-10 w-full max-w-lg overflow-hidden rounded-xl bg-[var(--bg-surface)] shadow-2xl ring-1 ring-[var(--border-strong)]'
        )}
        label={t('全局快捷命令', 'Global Command Palette')}
      >
        <div className="flex items-center gap-2 border-b border-zinc-200 px-3.5 py-3 dark:border-zinc-800">
          <Search className="h-4 w-4 shrink-0 text-zinc-400" />
          <Command.Input
            autoFocus
            placeholder={t('搜页面、站点名、战例或切换主题…', 'Search pages, sites, cases, or switch theme...')}
            className="w-full bg-transparent text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none dark:text-zinc-100"
          />
          <kbd className="rounded border border-zinc-200 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 dark:border-zinc-700">
            ESC
          </kbd>
        </div>

        <Command.List className="max-h-96 overflow-y-auto p-1.5">
          <Command.Empty className="py-8 text-center text-xs text-zinc-500">
            {t('未找到匹配的命令、站点或战例', 'No matching commands, sites, or cases found')}
          </Command.Empty>

          {routeGroups.map((group) => {
            const visible = group.items.filter((r) => r.show);
            if (!visible.length) return null;
            return (
              <Command.Group key={group.id} heading={group.heading}>
                {visible.map((r) => (
                  <Command.Item
                    key={r.key}
                    value={`${group.heading} ${r.label} ${r.keywords}`}
                    onSelect={() => run(() => onNavigate(r.hub, r.subTab))}
                    className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs text-zinc-700 dark:text-zinc-200"
                  >
                    <span className="text-zinc-400">{r.icon}</span>
                    <span>{r.label}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            );
          })}

          {siteNames.length > 0 && (
            <Command.Group heading={t('直达启动站点', 'Launch Site Directly')}>
              {siteNames.map((site) => (
                <Command.Item
                  key={`site-${site}`}
                  value={`启动 站点 launch run ${site}`}
                  onSelect={() => run(() => onLaunchSite(site))}
                  className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs text-zinc-700 dark:text-zinc-200"
                >
                  <Rocket className="h-3.5 w-3.5 text-sky-500" />
                  <span className="font-mono">{site}</span>
                  <span className="ml-auto text-[10px] text-zinc-400">{t('打开启动窗', 'Open launcher')}</span>
                </Command.Item>
              ))}
            </Command.Group>
          )}

          {Boolean(f?.compound) && caseNames.length > 0 && (
            <Command.Group heading={t('检索破局战例', 'Search Case Studies')}>
              {caseNames.map((cname) => (
                <Command.Item
                  key={`case-${cname}`}
                  value={`战例 case study ${cname}`}
                  onSelect={() => run(() => onSearchCase(cname.split(' ')[0]))}
                  className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs text-zinc-700 dark:text-zinc-200"
                >
                  <BookOpen className="h-3.5 w-3.5 text-violet-500" />
                  <span className="truncate">{cname}</span>
                </Command.Item>
              ))}
            </Command.Group>
          )}

          <Command.Group heading={t('快捷操作', 'Quick Actions')}>
            {onOpenOnboarding && (
              <Command.Item
                value="实操引导向导 新手向导 聚光灯 跟练 onboarding tour guide walkthrough"
                onSelect={() => run(onOpenOnboarding)}
                className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs text-zinc-700 dark:text-zinc-200"
              >
                <ListChecks className="h-4 w-4 text-zinc-400" />
                <span>{t('开始交互式实操引导向导（手把手跟练）', 'Start Interactive Walkthrough Tour')}</span>
              </Command.Item>
            )}
            <Command.Item
              value="刷新当前数据 refresh reload"
              onSelect={() => run(onRefresh)}
              className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs text-zinc-700 dark:text-zinc-200"
            >
              <RefreshCw className="h-4 w-4 text-zinc-400" />
              <span>{t('刷新当前面板数据', 'Refresh Current View Data')}</span>
            </Command.Item>
            <Command.Item
              value="切换浅色模式 light theme"
              onSelect={() => run(() => onThemeChange('light'))}
              className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs text-zinc-700 dark:text-zinc-200"
            >
              <Sun className="h-4 w-4 text-zinc-400" />
              <span>{t('切换为浅色主题 (Light)', 'Switch to Light Theme')}</span>
            </Command.Item>
            <Command.Item
              value="切换暗黑模式 dark theme"
              onSelect={() => run(() => onThemeChange('dark'))}
              className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs text-zinc-700 dark:text-zinc-200"
            >
              <Moon className="h-4 w-4 text-zinc-400" />
              <span>{t('切换为暗黑主题 (Dark)', 'Switch to Dark Theme')}</span>
            </Command.Item>
          </Command.Group>
        </Command.List>
      </Command>
    </div>,
    document.body
  );
}
