import {
  Component,
  type ComponentProps,
  type ComponentType,
  type ErrorInfo,
  type ReactNode,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { AlertTriangle } from 'lucide-react';
import { ApiError, apiFetch, getAuthToken, onAccessChange, onUnauthorized, setAuthToken } from './lib/api';
import { accessLabel, accessMode, type VerifiedAccess } from './lib/consoleAccess';
import { extractQuickLoginCodeFromSearch } from './lib/qrSvg';
import { loadAgentNotifyPref, NOTIFY_PREF_EVENT, notifyAgentEvent } from './lib/agentNotify';
import {
  buildDynamicDocumentTitle,
  getGlobalSessionsSnapshot,
  onGlobalApprovalNeeded,
  shouldNotifyApprovalNow,
  startGlobalSessionLive,
  subscribeGlobalSessions,
} from './lib/sessionLiveStore';
import { getViewCache, setViewCache } from './lib/cache';
import { getCurrentLang, getEditionDocumentTitle, I18nProvider, useI18n } from './lib/i18n';
import { applyThemeToDom, loadPrefs, savePrefs, type StudioPrefs } from './lib/theme';
import type {
  AgentAutofixPayload,
  AuthStatus,
  CompoundOverview,
  ConsoleMeta,
  DashboardData,
  HubRouteId,
  RouteId,
  RuntimeSettings,
  ServicesHealthResponse,
  VaultTab,
} from './types';
import { AppShell } from './components/AppShell';
import { CommandPalette } from './components/CommandPalette';
import { LoginScreen } from './components/LoginScreen';
import { hasCompletedSpotlightTour, SpotlightTour } from './components/OnboardingGuide';
import { ConfirmProvider, ToastProvider, useToast } from './components/UiPrimitives';
import { ConsoleAccessNoticeContext } from './pages/ConsoleAccessPage';
import type { FleetTab } from './pages/FleetPage';
import type { MailHubTab } from './pages/MailHubPage';
import type { AssetsTab } from './pages/AssetsHubPage';
import type { ProxiesHubTab } from './pages/ProxiesHubPage';
import type { StudioHubTab } from './pages/StudioHubPage';
import type { SystemHubTab } from './pages/SystemHubPage';
import type { SettingsHubTab } from './pages/SettingsHubPage';
import type { EngineTab } from './pages/AiEnginePage';
import type { ToolTab } from './pages/ToolsPage';

// 绕过 React.lazy 首挂必抛 Promise 触发 Suspense 300ms 节流阀：预加载完成后直接同步渲染真实组件，切页 0ms 零冻结
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function lazyWithPreload<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>
): ComponentType<ComponentProps<T>> & { preload: () => Promise<void> } {
  let resolved: T | null = null;
  let pending: Promise<void> | null = null;
  const LazyInner = lazy(async () => {
    const mod = await factory();
    resolved = mod.default;
    return mod;
  });
  const Wrapper = (props: ComponentProps<T>) => {
    // 锁定单次挂载的渲染路径：若首挂时已预热则同步直出，否则维持 LazyInner 身份，防止首帧解析后切 elementType 导致整页卸载重挂（失焦/断流/跳屏）
    const useDirectRef = useRef<boolean>(resolved !== null);
    if (useDirectRef.current && resolved) {
      const Comp = resolved as ComponentType<ComponentProps<T>>;
      return <Comp {...props} />;
    }
    const LazyComp = LazyInner as unknown as ComponentType<ComponentProps<T>>;
    return <LazyComp {...props} />;
  };
  const out = Wrapper as ComponentType<ComponentProps<T>> & { preload: () => Promise<void> };
  out.preload = () => {
    if (resolved) return Promise.resolve();
    if (!pending) {
      pending = factory()
        .then((mod) => {
          resolved = mod.default;
        })
        .catch(() => {
          pending = null;
        });
    }
    return pending;
  };
  return out;
}

// 路由级按需拆包 + 支持零挂起静默预热（预热完后首访即同步渲染，不触发 Suspense 骨架与 300ms 节流）
const DashboardPage = lazyWithPreload(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const AgentChatPage = lazyWithPreload(() => import('./pages/AgentChatPage').then((m) => ({ default: m.AgentChatPage })));
const AiEnginePage = lazyWithPreload(() => import('./pages/AiEnginePage').then((m) => ({ default: m.AiEnginePage })));
const FleetPage = lazyWithPreload(() => import('./pages/FleetPage').then((m) => ({ default: m.FleetPage })));
const MailHubPage = lazyWithPreload(() => import('./pages/MailHubPage').then((m) => ({ default: m.MailHubPage })));
const ResourceVaultPage = lazyWithPreload(() => import('./pages/ResourceVaultPage').then((m) => ({ default: m.ResourceVaultPage })));
const AssetsHubPage = lazyWithPreload(() => import('./pages/AssetsHubPage').then((m) => ({ default: m.AssetsHubPage })));
const TokenUsagePage = lazyWithPreload(() => import('./pages/TokenUsagePage').then((m) => ({ default: m.TokenUsagePage })));
const ProxiesHubPage = lazyWithPreload(() => import('./pages/ProxiesHubPage').then((m) => ({ default: m.ProxiesHubPage })));
const CompoundPage = lazyWithPreload(() => import('./pages/CompoundPage').then((m) => ({ default: m.CompoundPage })));
const ToolsPage = lazyWithPreload(() => import('./pages/ToolsPage').then((m) => ({ default: m.ToolsPage })));
const StudioHubPage = lazyWithPreload(() => import('./pages/StudioHubPage').then((m) => ({ default: m.StudioHubPage })));
const LayoutPage = lazyWithPreload(() => import('./pages/LayoutPage').then((m) => ({ default: m.LayoutPage })));
const SystemHubPage = lazyWithPreload(() => import('./pages/SystemHubPage').then((m) => ({ default: m.SystemHubPage })));
const SettingsHubPage = lazyWithPreload(() => import('./pages/SettingsHubPage').then((m) => ({ default: m.SettingsHubPage })));

function preloadTourChunksAndData(): void {
  void SettingsHubPage.preload();
  void ProxiesHubPage.preload();
  void AiEnginePage.preload();
  void AgentChatPage.preload();
  void FleetPage.preload();
  if (!getViewCache<RuntimeSettings>('settings:config')) {
    apiFetch<RuntimeSettings>('/api/settings/config')
      .then((d) => setViewCache('settings:config', d))
      .catch(() => {});
  }
}

function RouteFallback() {
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-3 overflow-hidden">
      <div className="h-10 shrink-0 animate-pulse rounded-xl bg-zinc-200/70 dark:bg-zinc-800/70" />
      <div className="min-h-0 flex-1 animate-pulse rounded-xl bg-zinc-100/80 dark:bg-zinc-900/70" />
    </div>
  );
}

interface ErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string;
  isRoot?: boolean;
  onResetRoute?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[Studio ErrorBoundary]', error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const isEn = getCurrentLang() === 'en';
    const wrapperCls = this.props.isRoot
      ? 'flex h-[100dvh] w-screen items-center justify-center bg-[var(--bg-canvas)] p-6 text-[var(--text-primary)]'
      : 'flex h-full min-h-0 flex-1 items-center justify-center p-6 text-[var(--text-primary)]';
    return (
      <div className={wrapperCls}>
        <div className="w-full max-w-md space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-xs">
          <div className="text-sm font-semibold">
            {isEn ? 'Page rendering interrupted' : '当前页面渲染发生异常'}
          </div>
          <div className="max-h-28 overflow-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-3 py-2 font-mono text-[11px] text-[var(--text-secondary)]">
            {error.message || (isEn ? 'Unknown render error' : '未知渲染错误')}
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => this.setState({ error: null })}
              className="inline-flex h-8 items-center rounded-lg bg-[var(--accent-solid)] px-3 text-xs font-medium text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-solid-hover)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-border)]/50 cursor-pointer"
            >
              {isEn ? 'Retry' : '重试当前页'}
            </button>
            {this.props.onResetRoute && (
              <button
                type="button"
                onClick={() => {
                  this.setState({ error: null });
                  this.props.onResetRoute?.();
                }}
                className="inline-flex h-8 items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-border)]/50 cursor-pointer"
              >
                {isEn ? 'Back to Dashboard' : '返回仪表盘'}
              </button>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex h-8 items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-border)]/50 cursor-pointer"
            >
              {isEn ? 'Reload App' : '刷新整个页面'}
            </button>
          </div>
        </div>
      </div>
    );
  }
}

const ROUTE_ALIAS_MAP: Record<RouteId, { hub: HubRouteId; subTab?: string }> = {
  // 主枢纽路由（工作台 + 资源与资产 + 配置与系统）
  dashboard: { hub: 'dashboard' },
  agent: { hub: 'agent' },
  fleet: { hub: 'fleet' },
  studio: { hub: 'studio' },
  mail: { hub: 'mail' },
  proxies: { hub: 'proxies' },
  vault: { hub: 'vault' },
  assets: { hub: 'assets' },
  usage: { hub: 'usage' },
  'ai-config': { hub: 'ai-config' },
  tools: { hub: 'tools' },
  compound: { hub: 'compound' },
  layout: { hub: 'layout' },
  system: { hub: 'system' },
  settings: { hub: 'settings' },
  // 历史 URL 别名，100% 向后兼容无断链
  recycle: { hub: 'fleet', subTab: 'recycle' },
  keys: { hub: 'assets', subTab: 'keys' },
  accounts: { hub: 'assets', subTab: 'accounts' },
  materials: { hub: 'mail', subTab: 'materials' },
  'builtin-mail': { hub: 'mail', subTab: 'builtin' },
  services: { hub: 'system', subTab: 'health' },
  notify: { hub: 'settings', subTab: 'notify' },
  editions: { hub: 'system', subTab: 'editions' },
  'token-usage': { hub: 'usage' },
};

const FLEET_TABS: FleetTab[] = ['projects', 'logs', 'recycle', 'blackbox', 'scheduler'];
const MAIL_TABS: MailHubTab[] = ['builtin', 'materials'];
const VAULT_TABS: VaultTab[] = ['captcha', 'services', 'links', 'items'];
const ASSETS_TABS: AssetsTab[] = ['keys', 'accounts'];
const PROXIES_TABS: ProxiesHubTab[] = ['builtin', 'nodes', 'history'];
const STUDIO_TABS: StudioHubTab[] = ['adapters', 'har'];
const SYSTEM_TABS: SystemHubTab[] = ['health', 'editions'];
const SETTINGS_TABS: SettingsHubTab[] = ['config', 'access', 'notify'];
const AI_CONFIG_TABS: EngineTab[] = ['profiles', 'agent', 'skills', 'intercept', 'logs'];
const TOOLS_TABS: ToolTab[] = ['profile', 'totp', 'extras'];

function normalizeHubAndTab(hub: HubRouteId, subTab?: string): { hub: HubRouteId; subTab?: string } {
  // 兼容旧 /ai-config?tab=usage 书签平滑直达独立「Token 消耗」页
  if (hub === 'ai-config' && subTab === 'usage') {
    return { hub: 'usage' };
  }
  // 兼容旧 /assets?tab=builtin-mail|materials 与 /system?tab=proxies|settings|notify 书签与跳转
  if (hub === 'assets') {
    if (subTab === 'builtin-mail') return { hub: 'mail', subTab: 'builtin' };
    if (subTab === 'materials') return { hub: 'mail', subTab: 'materials' };
  }
  if (hub === 'system') {
    if (subTab === 'proxies') return { hub: 'proxies', subTab: 'nodes' };
    if (subTab === 'history') return { hub: 'proxies', subTab: 'history' };
    if (subTab === 'settings') return { hub: 'settings', subTab: 'config' };
    if (subTab === 'notify') return { hub: 'settings', subTab: 'notify' };
  }
  return { hub, subTab };
}

function shouldUseHashRouting(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.location.hash.startsWith('#/')) return true;
  if ((window as unknown as { __RH_STUDIO_DEMO__?: boolean }).__RH_STUDIO_DEMO__) return true;
  const p = window.location.pathname;
  if (p === '/' || p === '/index.html') return false;
  const firstSeg = p.replace(/^\/+/, '').split('/')[0] as RouteId;
  return !ROUTE_ALIAS_MAP[firstSeg];
}

function parseLocation(): { hub: HubRouteId; subTab?: string } {
  if (shouldUseHashRouting()) {
    const rawHash = window.location.hash.replace(/^#\/?/, '');
    const [pathPart, qsPart] = rawHash.split('?');
    const seg = (pathPart || '').split('/')[0] as RouteId;
    const mapped = ROUTE_ALIAS_MAP[seg];
    const queryTab = new URLSearchParams(qsPart || '').get('tab') || undefined;
    if (!mapped) return { hub: 'dashboard' };
    return normalizeHubAndTab(mapped.hub, queryTab || mapped.subTab);
  }
  const seg = window.location.pathname.replace(/^\/+/, '').split('/')[0] as RouteId;
  const mapped = ROUTE_ALIAS_MAP[seg];
  const queryTab = new URLSearchParams(window.location.search).get('tab') || undefined;
  if (!mapped) return { hub: 'dashboard' };
  return normalizeHubAndTab(mapped.hub, queryTab || mapped.subTab);
}

function writeRouteUrl(target: string, replace = false): void {
  if (shouldUseHashRouting()) {
    const nextHash = `#${target}`;
    if (window.location.hash !== nextHash) {
      if (replace) {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${nextHash}`);
      } else {
        window.location.hash = nextHash;
      }
    }
    return;
  }
  const current = `${window.location.pathname}${window.location.search}`;
  if (current !== target) {
    if (replace) window.history.replaceState(null, '', target);
    else window.history.pushState(null, '', target);
  }
}

// 启动时一次性捕获并立即从地址栏剥离 ?ql=，兼容 React StrictMode 双挂载且避免单次码滞留历史/Referer
let pendingBootQuickCode: string | null = null;
let bootQuickLoginPromise: Promise<{ ok: boolean; error?: string }> | null = null;

function captureBootQuickLoginCode(): string {
  if (pendingBootQuickCode !== null) return pendingBootQuickCode;
  if (typeof window === 'undefined') {
    pendingBootQuickCode = '';
    return '';
  }
  const code = extractQuickLoginCodeFromSearch(window.location.search);
  if (!code) {
    pendingBootQuickCode = '';
    return '';
  }
  const params = new URLSearchParams(window.location.search);
  params.delete('ql');
  const qs = params.toString();
  const cleanUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
  window.history.replaceState(null, '', cleanUrl);
  pendingBootQuickCode = code;
  return code;
}

function exchangeBootQuickLoginCode(code: string): Promise<{ ok: boolean; error?: string }> {
  if (bootQuickLoginPromise) return bootQuickLoginPromise;
  bootQuickLoginPromise = apiFetch<{ ok?: boolean; token?: string }>('/api/auth/exchange-quick-code', {
    method: 'POST',
    body: JSON.stringify({ code, remember_days: 30 }),
    skipAuthRedirect: true,
  })
    .then((res) => {
      if (res?.ok && typeof res.token === 'string' && res.token.trim()) {
        setAuthToken(res.token);
        if (getAuthToken() !== res.token) {
          return {
            ok: false,
            error: '浏览器本地存储不可用，无法保存登录会话，请关闭无痕模式或检查存储权限。',
          };
        }
        return { ok: true };
      }
      return { ok: false, error: '快捷登录码无效或已过期，请重新扫码或输入密码登录。' };
    })
    .catch((err) => ({
      ok: false,
      error: err instanceof Error && err.message ? err.message : '快捷登录码无效、已过期或已被使用，请重新扫码或输入密码登录。',
    }));
  return bootQuickLoginPromise;
}

function StudioRoot() {
  const initialLoc = parseLocation();
  const [prefs, setPrefs] = useState<StudioPrefs>(() => {
    const loaded = loadPrefs();
    try {
      const rawNotify = window.localStorage.getItem('rh:agent:notify_enabled');
      if (rawNotify === '1' || rawNotify === '0') {
        return { ...loaded, desktopNotifyOnApproval: rawNotify === '1' };
      }
      if (loaded.desktopNotifyOnApproval) {
        window.localStorage.setItem('rh:agent:notify_enabled', '1');
      }
    } catch {
      // ignore storage errors
    }
    return loaded;
  });
  const [route, setRoute] = useState<HubRouteId>(initialLoc.hub);
  const [fleetTab, setFleetTab] = useState<FleetTab>(() =>
    initialLoc.hub === 'fleet' && initialLoc.subTab && FLEET_TABS.includes(initialLoc.subTab as FleetTab)
      ? (initialLoc.subTab as FleetTab)
      : 'projects'
  );
  const [mailTab, setMailTab] = useState<MailHubTab>(() =>
    initialLoc.hub === 'mail' && initialLoc.subTab && MAIL_TABS.includes(initialLoc.subTab as MailHubTab)
      ? (initialLoc.subTab as MailHubTab)
      : 'builtin'
  );
  const [vaultTab, setVaultTab] = useState<VaultTab>(() =>
    initialLoc.hub === 'vault' && initialLoc.subTab && VAULT_TABS.includes(initialLoc.subTab as VaultTab)
      ? (initialLoc.subTab as VaultTab)
      : 'captcha'
  );
  const [assetsTab, setAssetsTab] = useState<AssetsTab>(() =>
    initialLoc.hub === 'assets' && initialLoc.subTab && ASSETS_TABS.includes(initialLoc.subTab as AssetsTab)
      ? (initialLoc.subTab as AssetsTab)
      : 'keys'
  );
  const [proxiesTab, setProxiesTab] = useState<ProxiesHubTab>(() =>
    initialLoc.hub === 'proxies' && initialLoc.subTab && PROXIES_TABS.includes(initialLoc.subTab as ProxiesHubTab)
      ? (initialLoc.subTab as ProxiesHubTab)
      : 'builtin'
  );
  const [studioTab, setStudioTab] = useState<StudioHubTab>(() =>
    initialLoc.hub === 'studio' && initialLoc.subTab && STUDIO_TABS.includes(initialLoc.subTab as StudioHubTab)
      ? (initialLoc.subTab as StudioHubTab)
      : 'har'
  );
  const [systemTab, setSystemTab] = useState<SystemHubTab>(() =>
    initialLoc.hub === 'system' && initialLoc.subTab && SYSTEM_TABS.includes(initialLoc.subTab as SystemHubTab)
      ? (initialLoc.subTab as SystemHubTab)
      : 'health'
  );
  const [settingsTab, setSettingsTab] = useState<SettingsHubTab>(() =>
    initialLoc.hub === 'settings' && initialLoc.subTab && SETTINGS_TABS.includes(initialLoc.subTab as SettingsHubTab)
      ? (initialLoc.subTab as SettingsHubTab)
      : 'config'
  );
  const [aiConfigTab, setAiConfigTab] = useState<EngineTab>(() =>
    initialLoc.hub === 'ai-config' && initialLoc.subTab && AI_CONFIG_TABS.includes(initialLoc.subTab as EngineTab)
      ? (initialLoc.subTab as EngineTab)
      : 'profiles'
  );
  const [toolsTab, setToolsTab] = useState<ToolTab>(() =>
    initialLoc.hub === 'tools' && initialLoc.subTab && TOOLS_TABS.includes(initialLoc.subTab as ToolTab)
      ? (initialLoc.subTab as ToolTab)
      : 'profile'
  );

  const { lang, t, localizeText } = useI18n();
  const { push: pushToast } = useToast();
  const langRef = useRef(lang);
  langRef.current = lang;
  const tRef = useRef(t);
  tRef.current = t;
  const localizeRef = useRef(localizeText);
  localizeRef.current = localizeText;
  const pushToastRef = useRef(pushToast);
  pushToastRef.current = pushToast;
  const [meta, setMeta] = useState<ConsoleMeta | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [quickLoginError, setQuickLoginError] = useState('');
  const quickLoginNotifiedRef = useRef(false);
  const access = accessMode(meta, authStatus);
  const accessText = accessLabel(access, t);
  const accessRevision = useRef(0);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState('');

  const [cmdOpen, setCmdOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const [dashboard, setDashboard] = useState<DashboardData | null>(() => getViewCache<DashboardData>('app:dashboard'));
  const [dashboardLoading, setDashboardLoading] = useState<boolean>(() => !dashboard);
  const [health, setHealth] = useState<ServicesHealthResponse | null>(() => getViewCache<ServicesHealthResponse>('app:health'));
  const [cmdCases, setCmdCases] = useState<string[]>(() => getViewCache<string[]>('app:cmdCases') || []);
  const lastPollAtRef = useRef<number>(Date.now());

  // 跨页联动状态
  const [pendingLaunchSite, setPendingLaunchSite] = useState('');
  const [pendingJobId, setPendingJobId] = useState(() =>
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('job') || '' : ''
  );
  const [keysProjectFilter, setKeysProjectFilter] = useState('all');
  const [compoundSearch, setCompoundSearch] = useState('');
  const [llmLogSearch, setLlmLogSearch] = useState('');
  const [pendingAutofix, setPendingAutofix] = useState<AgentAutofixPayload | null>(null);
  const autoRefreshRef = useRef(prefs.autoRefresh);
  autoRefreshRef.current = prefs.autoRefresh;
  const desktopNotifyApprovalRef = useRef(Boolean(prefs.desktopNotifyOnApproval));
  desktopNotifyApprovalRef.current = Boolean(prefs.desktopNotifyOnApproval);
  const routeRef = useRef(route);
  routeRef.current = route;

  const liveSessionsSnap = useSyncExternalStore(
    subscribeGlobalSessions,
    getGlobalSessionsSnapshot,
    getGlobalSessionsSnapshot
  );

  const [, setSystemDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false
  );

  useEffect(() => {
    applyThemeToDom(prefs.theme, prefs.palette);
    savePrefs(prefs);
  }, [prefs]);

  useEffect(() => {
    const syncNotify = (enabled: boolean) => {
      setPrefs((prev) =>
        Boolean(prev.desktopNotifyOnApproval) === enabled
          ? prev
          : { ...prev, desktopNotifyOnApproval: enabled }
      );
    };
    const onPrefChanged = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      syncNotify(typeof detail === 'boolean' ? detail : loadAgentNotifyPref());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'rh:agent:notify_enabled') {
        syncNotify(loadAgentNotifyPref());
      }
    };
    window.addEventListener(NOTIFY_PREF_EVENT, onPrefChanged);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(NOTIFY_PREF_EVENT, onPrefChanged);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemThemeChange = (e: MediaQueryListEvent) => {
      setSystemDark(e.matches);
      if (prefs.theme === 'system') {
        applyThemeToDom('system', prefs.palette);
      }
    };
    setSystemDark(mq.matches);
    mq.addEventListener('change', onSystemThemeChange);
    return () => mq.removeEventListener('change', onSystemThemeChange);
  }, [prefs.theme, prefs.palette]);

  const updatePrefs = useCallback((patch: Partial<StudioPrefs>) => {
    setPrefs((prev) => ({ ...prev, ...patch }));
  }, []);

  const applySubTab = useCallback((hub: HubRouteId, subTab?: string) => {
    if (!subTab) return;
    if (hub === 'fleet' && FLEET_TABS.includes(subTab as FleetTab)) {
      setFleetTab(subTab as FleetTab);
    } else if (hub === 'mail' && MAIL_TABS.includes(subTab as MailHubTab)) {
      setMailTab(subTab as MailHubTab);
    } else if (hub === 'vault' && VAULT_TABS.includes(subTab as VaultTab)) {
      setVaultTab(subTab as VaultTab);
    } else if (hub === 'assets' && ASSETS_TABS.includes(subTab as AssetsTab)) {
      setAssetsTab(subTab as AssetsTab);
    } else if (hub === 'proxies' && PROXIES_TABS.includes(subTab as ProxiesHubTab)) {
      setProxiesTab(subTab as ProxiesHubTab);
    } else if (hub === 'studio' && STUDIO_TABS.includes(subTab as StudioHubTab)) {
      setStudioTab(subTab as StudioHubTab);
    } else if (hub === 'system' && SYSTEM_TABS.includes(subTab as SystemHubTab)) {
      setSystemTab(subTab as SystemHubTab);
    } else if (hub === 'settings' && SETTINGS_TABS.includes(subTab as SettingsHubTab)) {
      setSettingsTab(subTab as SettingsHubTab);
    } else if (hub === 'ai-config' && AI_CONFIG_TABS.includes(subTab as EngineTab)) {
      setAiConfigTab(subTab as EngineTab);
    } else if (hub === 'tools' && TOOLS_TABS.includes(subTab as ToolTab)) {
      setToolsTab(subTab as ToolTab);
    }
  }, []);

  useEffect(() => {
    const onPop = () => {
      const loc = parseLocation();
      setRoute(loc.hub);
      applySubTab(loc.hub, loc.subTab);
      const jobParam = new URLSearchParams(window.location.search).get('job') || '';
      if (loc.hub === 'fleet' && jobParam) {
        setPendingJobId(jobParam);
      }
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('hashchange', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('hashchange', onPop);
    };
  }, [applySubTab]);

  const navigate = useCallback(
    (next: RouteId, explicitSubTab?: string) => {
      const mapped = ROUTE_ALIAS_MAP[next] || { hub: 'dashboard' as HubRouteId };
      const normalized = normalizeHubAndTab(mapped.hub, explicitSubTab ?? mapped.subTab);
      setRoute(normalized.hub);
      applySubTab(normalized.hub, normalized.subTab);
      const target = normalized.subTab
        ? `/${normalized.hub}?tab=${encodeURIComponent(normalized.subTab)}`
        : `/${normalized.hub}`;
      writeRouteUrl(target, false);
    },
    [applySubTab]
  );

  const syncTabUrl = useCallback((hub: HubRouteId, tab: string) => {
    const target = `/${hub}?tab=${encodeURIComponent(tab)}`;
    writeRouteUrl(target, true);
  }, []);

  const handleFleetTabChange = useCallback(
    (t: FleetTab) => {
      setFleetTab(t);
      syncTabUrl('fleet', t);
    },
    [syncTabUrl]
  );

  const handleMailTabChange = useCallback(
    (t: MailHubTab) => {
      setMailTab(t);
      syncTabUrl('mail', t);
    },
    [syncTabUrl]
  );

  const handleVaultTabChange = useCallback(
    (t: VaultTab) => {
      setVaultTab(t);
      syncTabUrl('vault', t);
    },
    [syncTabUrl]
  );

  const handleAssetsTabChange = useCallback(
    (t: AssetsTab) => {
      setAssetsTab(t);
      syncTabUrl('assets', t);
    },
    [syncTabUrl]
  );

  const handleProxiesTabChange = useCallback(
    (t: ProxiesHubTab) => {
      setProxiesTab(t);
      syncTabUrl('proxies', t);
    },
    [syncTabUrl]
  );

  const handleStudioTabChange = useCallback(
    (t: StudioHubTab) => {
      setStudioTab(t);
      syncTabUrl('studio', t);
    },
    [syncTabUrl]
  );

  const handleSystemTabChange = useCallback(
    (t: SystemHubTab) => {
      setSystemTab(t);
      syncTabUrl('system', t);
    },
    [syncTabUrl]
  );

  const handleSettingsTabChange = useCallback(
    (t: SettingsHubTab) => {
      setSettingsTab(t);
      syncTabUrl('settings', t);
    },
    [syncTabUrl]
  );

  const handleAiConfigTabChange = useCallback(
    (t: EngineTab) => {
      setAiConfigTab(t);
      syncTabUrl('ai-config', t);
    },
    [syncTabUrl]
  );

  const handleToolsTabChange = useCallback(
    (t: ToolTab) => {
      setToolsTab(t);
      syncTabUrl('tools', t);
    },
    [syncTabUrl]
  );

  const launchSite = useCallback(
    (site: string) => {
      setPendingLaunchSite(site);
      navigate('fleet', 'projects');
    },
    [navigate]
  );

  const openJobLogs = useCallback((jobId: string) => {
    setPendingJobId(jobId);
    setRoute('fleet');
    setFleetTab('logs');
    const target = `/fleet?tab=logs&job=${encodeURIComponent(jobId)}`;
    writeRouteUrl(target, false);
  }, []);

  const openKeysForProject = useCallback(
    (project: string) => {
      setKeysProjectFilter(project);
      navigate('assets', 'keys');
    },
    [navigate]
  );

  const searchCase = useCallback(
    (keyword: string) => {
      setCompoundSearch(keyword);
      navigate('compound');
    },
    [navigate]
  );

  const openLlmLogsWithSearch = useCallback(
    (query: string) => {
      setLlmLogSearch(query);
      navigate('ai-config', 'logs');
    },
    [navigate]
  );

  const sendToAgentAutofix = useCallback(
    (payload: AgentAutofixPayload) => {
      setPendingAutofix(payload);
      navigate('agent');
    },
    [navigate]
  );

  useEffect(() => {
    onUnauthorized(() => {
      const revision = ++accessRevision.current;
      setAuthToken('');
      setMustChangePassword(false);
      setQuickLoginError('');
      setBooting(false);
      setBootError('');
      setNeedsLogin(true);
      apiFetch<AuthStatus>('/api/auth/status', { skipAuthRedirect: true })
        .then((st) => {
          if (revision === accessRevision.current) {
            setAuthStatus(st);
            if (typeof st?.must_change_password === 'boolean') {
              setMustChangePassword(st.must_change_password);
            }
          }
        })
        .catch(() => {});
    });
  }, []);

  const onVerified = useCallback((verified?: VerifiedAccess) => {
    const revision = ++accessRevision.current;
    if (verified) {
      setMeta(verified.meta);
      setAuthStatus(verified.status);
      if (typeof verified.status.must_change_password === 'boolean') {
        setMustChangePassword(verified.status.must_change_password);
      }
    }
    setQuickLoginError('');
    setNeedsLogin(false);
    setBooting(false);
    setBootError('');
    setRefreshTick((v) => v + 1);
    apiFetch<{ authenticated?: boolean; must_change_password?: boolean }>('/api/auth/me', {
      skipAuthRedirect: true,
      cache: 'no-store',
    })
      .then((me) => {
        if (revision !== accessRevision.current) return;
        if (typeof me?.must_change_password === 'boolean') {
          setMustChangePassword(me.must_change_password);
        }
      })
      .catch(() => {});
  }, []);

  const bootstrap = useCallback(async () => {
    const revision = ++accessRevision.current;
    // 在发起任何网络请求前先剥离地址栏中的一次性 ?ql= 登录码
    const bootQlCode = captureBootQuickLoginCode();
    if (!bootQlCode) {
      setQuickLoginError('');
    }
    setBooting(true);
    setBootError('');
    try {
      const m = await apiFetch<ConsoleMeta>('/api/console/meta', { skipAuthRedirect: true, cache: 'no-store' });
      if (revision !== accessRevision.current) return;
      setMeta(m);
      if (
        (m.edition === 'pro' || m.edition === 'community' || m.features.pro_adapters) &&
        parseLocation().subTab !== 'har'
      ) {
        setStudioTab('adapters');
      }
      document.title = getEditionDocumentTitle(m.edition, m.brand, m.subtitle, m.features.demo_mode, langRef.current);
      const ed = m.edition === 'community' ? 'community' : m.edition === 'pro' ? 'pro' : 'mother';
      const assetPfx = shouldUseHashRouting() ? './' : '/';
      const curPng = document.querySelector<HTMLLinkElement>('link[rel="icon"][type="image/png"]');
      if (!curPng || !curPng.getAttribute('href')?.includes(`favicon-${ed}.png`)) {
        const head = document.head;
        head.querySelectorAll('link[rel*="icon"]').forEach((el) => el.remove());
        const pngLink = document.createElement('link');
        pngLink.rel = 'icon';
        pngLink.type = 'image/png';
        pngLink.setAttribute('sizes', '64x64');
        pngLink.href = `${assetPfx}favicon-${ed}.png?v=userbolt2`;
        const svgLink = document.createElement('link');
        svgLink.rel = 'icon';
        svgLink.type = 'image/svg+xml';
        svgLink.href = `${assetPfx}logo-${ed}.svg?v=userbolt2`;
        const icoLink = document.createElement('link');
        icoLink.rel = 'shortcut icon';
        icoLink.type = 'image/x-icon';
        icoLink.href = `${assetPfx}favicon.ico?v=userbolt2`;
        head.append(pngLink, svgLink, icoLink);
      }
      if (!shouldUseHashRouting() && window.location.pathname === '/') {
        window.history.replaceState(null, '', '/dashboard');
      }

      if (!m.features.demo_mode) {
        let qlResult: { ok: boolean; error?: string } | null = null;
        if (bootQlCode) {
          qlResult = await exchangeBootQuickLoginCode(bootQlCode);
          if (revision !== accessRevision.current) return;
          pendingBootQuickCode = '';
          bootQuickLoginPromise = null;
        }

        try {
          const supportsManagedAccess = Boolean(
            ['mother', 'pro', 'community'].includes(m.edition) && !m.features.demo_mode
          );
          const st = await apiFetch<AuthStatus>('/api/auth/status', { skipAuthRedirect: true, cache: 'no-store' });
          if (revision !== accessRevision.current) return;
          if (supportsManagedAccess && accessMode(m, st) === 'unknown') {
            throw new Error(tRef.current('控制台访问状态未确认', 'Console access status unconfirmed'));
          }
          setAuthStatus(st);
          setMustChangePassword(Boolean(st.must_change_password));

          if (qlResult && !qlResult.ok) {
            const msg = localizeRef.current(
              qlResult.error || tRef.current('快捷登录码已过期或已被使用，请重新扫码或输入密码登录。', 'Quick-login code expired or already used.')
            );
            setQuickLoginError(msg);
            if (!quickLoginNotifiedRef.current) {
              quickLoginNotifiedRef.current = true;
              pushToastRef.current(msg, 'error');
            }
          }

          if (st.auth_required) {
            const existingToken = getAuthToken();
            if (!existingToken || !st.initialized) {
              setNeedsLogin(true);
            } else {
              try {
                const me = await apiFetch<{ authenticated?: boolean; must_change_password?: boolean }>(
                  '/api/auth/me',
                  { skipAuthRedirect: true, cache: 'no-store' }
                );
                if (revision !== accessRevision.current) return;
                if (supportsManagedAccess && me?.authenticated !== true) {
                  setAuthToken('');
                  setNeedsLogin(true);
                  return;
                }
                if (typeof me?.must_change_password === 'boolean') {
                  setMustChangePassword(me.must_change_password);
                }
                if (qlResult?.ok && !quickLoginNotifiedRef.current) {
                  quickLoginNotifiedRef.current = true;
                  setQuickLoginError('');
                  pushToastRef.current(
                    tRef.current('快捷登录成功，已记住本设备 30 天', 'Quick sign-in succeeded. Device remembered for 30 days.'),
                    'success'
                  );
                }
                setNeedsLogin(false);
              } catch (err) {
                if (revision !== accessRevision.current) return;
                if (!(err instanceof ApiError) || ![401, 403].includes(err.status)) throw err;
                setAuthToken('');
                if (qlResult?.ok && !quickLoginNotifiedRef.current) {
                  quickLoginNotifiedRef.current = true;
                  const msg = tRef.current('快捷登录验证失败，请重新扫码或输入密码登录。', 'Quick sign-in verification failed.');
                  setQuickLoginError(msg);
                  pushToastRef.current(msg, 'error');
                }
                setNeedsLogin(true);
              }
            }
          } else {
            if (qlResult?.ok && !quickLoginNotifiedRef.current) {
              quickLoginNotifiedRef.current = true;
              setQuickLoginError('');
              pushToastRef.current(
                tRef.current('快捷登录成功，已记住本设备 30 天', 'Quick sign-in succeeded. Device remembered for 30 days.'),
                'success'
              );
            }
            setNeedsLogin(false);
          }
        } catch (authErr) {
          if (revision !== accessRevision.current) return;
          if (!['mother', 'pro', 'community'].includes(m.edition) && authErr instanceof ApiError && authErr.status === 404) {
            setNeedsLogin(false);
          } else {
            throw authErr;
          }
        }
      } else {
        setNeedsLogin(false);
      }
    } catch (e) {
      if (revision === accessRevision.current) {
        setBootError(e instanceof Error ? e.message : tRef.current('无法连接后端控制平面', 'Unable to connect to backend control plane'));
      }
    } finally {
      if (revision === accessRevision.current) setBooting(false);
    }
  }, []);

  useEffect(() => {
    if (!meta) return;
    const baseTitle = getEditionDocumentTitle(meta.edition, meta.brand, meta.subtitle, meta.features.demo_mode, lang);
    document.title = buildDynamicDocumentTitle(
      baseTitle,
      {
        runningCount: liveSessionsSnap.runningCount,
        waitingApprovalCount: liveSessionsSnap.waitingApprovalCount,
      },
      lang
    );
  }, [meta, lang, liveSessionsSnap.runningCount, liveSessionsSnap.waitingApprovalCount]);

  // 全局 Agent 会话实时流（驱动左侧导航角标、动态标签标题与跨页待审批提醒）
  useEffect(() => {
    const enabled = !booting && !bootError && !needsLogin && meta?.features.ai_agent !== false;
    return startGlobalSessionLive({ enabled, demoMode: Boolean(meta?.features.demo_mode) });
  }, [booting, bootError, needsLogin, meta?.features.ai_agent, meta?.features.demo_mode]);

  useEffect(() => {
    return onGlobalApprovalNeeded((session) => {
      if (!desktopNotifyApprovalRef.current) return;
      const hidden = typeof document !== 'undefined' && document.hidden;
      const awayFromChat = routeRef.current !== 'agent';
      if (!hidden && !awayFromChat) return;
      if (!shouldNotifyApprovalNow(session.id)) return;
      const title = session.title || tRef.current('AI 会话', 'AI Session');
      const toolLabel = session.pending_approval_tool
        ? ` (${session.pending_approval_tool})`
        : '';
      notifyAgentEvent(
        tRef.current('AutoRegister Studio 等待审批', 'AutoRegister Studio Approval Needed'),
        tRef.current(
          `${title}${toolLabel} 触发安全守卫，等待你批准或拒绝。`,
          `${title}${toolLabel} triggered a guard rule and awaits your approval.`
        ),
        'attention',
        `registerhub-agent-${session.id}-waiting_approval`,
        { allowWhenVisible: awayFromChat }
      );
    });
  }, []);

  useEffect(() => {
    void bootstrap();
    return onAccessChange(() => void bootstrap());
  }, [bootstrap]);

  const loadHealth = useCallback(async (force = false) => {
    try {
      const h = await apiFetch<ServicesHealthResponse>(force ? '/api/services/health?force=1' : '/api/services/health');
      setHealth(h);
      setViewCache('app:health', h);
    } catch {
      // ignore transient poll errors
    }
  }, []);

  const loadDashboard = useCallback(async () => {
    try {
      const d = await apiFetch<DashboardData>('/api/dashboard');
      setDashboard(d);
      setViewCache('app:dashboard', d);
    } catch {
      // ignore
    } finally {
      setDashboardLoading(false);
    }
  }, []);

  const prevLangRef = useRef(lang);
  useEffect(() => {
    if (prevLangRef.current === lang) return;
    prevLangRef.current = lang;
    if (meta?.features.demo_mode) {
      void Promise.all([loadHealth(true), loadDashboard()]);
      setRefreshTick((v) => v + 1);
    }
  }, [lang, meta?.features.demo_mode, loadHealth, loadDashboard]);

  // 双版本路由与子标签守卫：禁止在裁剪版直接访问未启用能力导致白屏
  useEffect(() => {
    if (!meta) return;
    const f = meta.features;
    if ((route === 'agent' || route === 'ai-config' || route === 'usage') && f.ai_agent === false) {
      setRoute('dashboard');
      writeRouteUrl('/dashboard', true);
      return;
    }
    if ((route === 'compound' && !f.compound) || (route === 'tools' && f.tools === false)) {
      setRoute('dashboard');
      writeRouteUrl('/dashboard', true);
      return;
    }
    if (route === 'vault' && f.resource_vault === false) {
      setRoute('dashboard');
      writeRouteUrl('/dashboard', true);
      return;
    }
    if (route === 'mail' && f.builtin_mail === false && !f.materials) {
      setRoute('dashboard');
      writeRouteUrl('/dashboard', true);
      return;
    }
    if (route === 'fleet') {
      if ((fleetTab === 'recycle' && !f.recycle) || (fleetTab === 'scheduler' && !f.scheduler)) {
        setFleetTab('projects');
      }
    } else if (route === 'mail') {
      if (mailTab === 'materials' && !f.materials) {
        setMailTab('builtin');
      } else if (mailTab === 'builtin' && f.builtin_mail === false && f.materials) {
        setMailTab('materials');
      }
    } else if (route === 'proxies') {
      if (proxiesTab === 'builtin' && f.builtin_proxies === false) {
        setProxiesTab('nodes');
      } else if (proxiesTab === 'history' && meta.edition !== 'mother') {
        setProxiesTab('nodes');
      }
    } else if (route === 'studio') {
      const allowAdapters = meta.edition === 'pro' || meta.edition === 'community' || Boolean(f.pro_adapters);
      if (studioTab === 'adapters' && !allowAdapters) {
        setStudioTab('har');
      } else if (studioTab === 'har' && !f.har_studio) {
        if (allowAdapters) {
          setStudioTab('adapters');
        } else {
          setRoute('dashboard');
          writeRouteUrl('/dashboard', true);
        }
      }
    } else if (route === 'system') {
      if (systemTab === 'editions' && !f.editions_sync) {
        setSystemTab('health');
      }
    } else if (route === 'settings') {
      if (settingsTab === 'notify' && f.notify === false) {
        setSettingsTab('config');
      }
    }
  }, [meta, route, fleetTab, mailTab, proxiesTab, studioTab, systemTab, settingsTab]);

  useEffect(() => {
    if (booting || bootError || needsLogin) return;
    lastPollAtRef.current = Date.now();
    void Promise.all([loadHealth(), loadDashboard()]);
    if (meta?.features.compound) {
      apiFetch<CompoundOverview>('/api/compound/overview')
        .then((c) => {
          const names = (c.cases || []).map((x) => x.name);
          setCmdCases(names);
          setViewCache('app:cmdCases', names);
        })
        .catch(() => {});
    }
    const runTick = () => {
      if (document.hidden) return;
      const nowMs = Date.now();
      // 手动模式下降低后台健康心跳频率至 30s，减少无谓 CPU 与本机探活唤醒
      const minGap = autoRefreshRef.current ? 15000 : 30000;
      if (nowMs - lastPollAtRef.current < minGap - 500) return;
      lastPollAtRef.current = nowMs;
      void loadHealth();
      if (autoRefreshRef.current) {
        void loadDashboard();
        setRefreshTick((t) => t + 1);
      }
    };
    const timer = window.setInterval(runTick, 15000);
    const onVis = () => {
      if (!document.hidden && Date.now() - lastPollAtRef.current >= 30000) {
        runTick();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [booting, bootError, needsLogin, meta?.features.compound, loadHealth, loadDashboard]);

  const refreshTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };
  }, []);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    setRefreshTick((t) => t + 1);
    await Promise.all([loadHealth(true), loadDashboard()]);
    if (refreshTimerRef.current !== null) {
      window.clearTimeout(refreshTimerRef.current);
    }
    refreshTimerRef.current = window.setTimeout(() => {
      refreshTimerRef.current = null;
      setRefreshing(false);
    }, 300);
  }, [loadHealth, loadDashboard]);

  const ensureSidebarExpanded = useCallback(() => {
    setPrefs((prev) => (prev.sidebarCollapsed ? { ...prev, sidebarCollapsed: false } : prev));
  }, []);

  const handleOpenCmd = useCallback(() => setCmdOpen(true), []);
  const handleOpenOnboarding = useCallback(() => setOnboardingOpen(true), []);
  const handleCloseOnboarding = useCallback(() => setOnboardingOpen(false), []);
  const handleConsumeAutofix = useCallback(() => setPendingAutofix(null), []);
  const handleConsumeLaunchSite = useCallback(() => setPendingLaunchSite(''), []);
  const handleConsumeJobId = useCallback(() => setPendingJobId(''), []);
  const handleConsumeKeysProject = useCallback(() => setKeysProjectFilter('all'), []);
  const handleConsumeInitialSearch = useCallback(() => setCompoundSearch(''), []);
  const handleConsumeLlmLogSearch = useCallback(() => setLlmLogSearch(''), []);
  const handleThemeChange = useCallback((theme: StudioPrefs['theme']) => updatePrefs({ theme }), [updatePrefs]);
  const editingAccess = route === 'settings' && settingsTab === 'access';

  // 首次进入自动开启一次交互式聚光灯实操向导（在线演示模式及手机窄屏不主动弹窗遮挡，可点顶栏「向导」随时触发）
  useEffect(() => {
    if (booting || bootError || needsLogin || editingAccess || !meta || meta.features.demo_mode) return;
    if (typeof window !== 'undefined' && window.innerWidth < 768) return;
    if (hasCompletedSpotlightTour()) return;
    const t = window.setTimeout(() => {
      setOnboardingOpen(true);
    }, 420);
    return () => window.clearTimeout(t);
  }, [booting, bootError, needsLogin, editingAccess, meta]);

  // 首屏就绪后在浏览器空闲帧提前解析向导目标页模块（走 lazyWithPreload 同步缓存，首访零 Suspense 300ms 节流）
  useEffect(() => {
    if (booting || bootError || needsLogin || editingAccess || !meta) return;
    let cancelled = false;
    let idleId: number | null = null;
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const run = () => {
      if (!cancelled) preloadTourChunksAndData();
    };
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      if (typeof w.requestIdleCallback === 'function') {
        idleId = w.requestIdleCallback(run, { timeout: 500 });
      } else {
        run();
      }
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (idleId !== null && typeof w.cancelIdleCallback === 'function') {
        w.cancelIdleCallback(idleId);
      }
    };
  }, [booting, bootError, needsLogin, editingAccess, meta]);

  // 向导打开后立即在下一帧兜底触发预热（若首屏空闲预热尚未完成，确保步进到第 3/5/7/9 步前全部组件已就绪）
  useEffect(() => {
    if (!onboardingOpen) return;
    const raf = window.requestAnimationFrame(() => preloadTourChunksAndData());
    return () => window.cancelAnimationFrame(raf);
  }, [onboardingOpen]);

  if (booting) {
    return (
      <div className="flex h-[100dvh] w-screen items-center justify-center overflow-hidden bg-[var(--bg-canvas)] text-xs text-[var(--text-secondary)]">
        {t('正在连接 AutoRegister Studio 控制平面…', 'Connecting to Studio control plane...')}
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="flex h-[100dvh] w-screen flex-col items-center justify-center gap-3 overflow-hidden bg-[var(--bg-canvas)] px-4 text-center">
        <div className="text-sm font-semibold text-[var(--text-primary)]">
          {t('无法连接后端控制平面', 'Cannot connect to backend control plane')}
        </div>
        <div className="max-w-md font-mono text-xs text-[var(--text-secondary)]">{bootError}</div>
        <button
          type="button"
          onClick={() => void bootstrap()}
          className="inline-flex h-8 items-center rounded-lg bg-[var(--accent-solid)] px-3.5 text-xs font-medium text-[var(--accent-fg)] shadow-xs transition-colors hover:bg-[var(--accent-solid-hover)] cursor-pointer"
        >
          {t('重新连接', 'Reconnect')}
        </button>
      </div>
    );
  }

  if (needsLogin) {
    return (
      <LoginScreen
        meta={meta}
        authStatus={authStatus || { auth_required: true, initialized: true, env_managed: false }}
        onSuccess={onVerified}
        onRecheck={bootstrap}
        initialError={quickLoginError}
      />
    );
  }

  const currentSubTab =
    route === 'fleet'
      ? fleetTab
      : route === 'mail'
        ? mailTab
        : route === 'vault'
          ? vaultTab
          : route === 'assets'
          ? assetsTab
        : route === 'proxies'
          ? proxiesTab
          : route === 'studio'
            ? studioTab
            : route === 'system'
              ? systemTab
              : route === 'settings'
                ? settingsTab
                : route === 'ai-config'
                  ? aiConfigTab
                  : route === 'tools'
                    ? toolsTab
                    : undefined;

  // 全量站点供 ⌘K 搜索（优先 all_projects 避免截断后 12 站）
  const cmdSites = dashboard?.all_projects?.length
    ? dashboard.all_projects
    : (dashboard?.top_projects || []).map((p) => p.project);

  return (
    <ConsoleAccessNoticeContext.Provider value={{ mustChangePassword }}>
      <AppShell
        meta={meta}
        accessText={accessText}
        route={route}
        onNavigate={navigate}
        prefs={prefs}
        onUpdatePrefs={updatePrefs}
        health={health}
        activeJobs={dashboard?.kpi.active_jobs || 0}
        retriableCount={dashboard?.kpi.retriable_count || 0}
        agentRunningCount={liveSessionsSnap.runningCount}
        agentWaitingApprovalCount={liveSessionsSnap.waitingApprovalCount}
        onOpenCmd={handleOpenCmd}
        onOpenOnboarding={handleOpenOnboarding}
        onPreloadOnboarding={preloadTourChunksAndData}
        onRefresh={handleRefresh}
        refreshing={refreshing}
        tourOpen={onboardingOpen}
      >
        {meta &&
          ['mother', 'pro', 'community'].includes(meta.edition) &&
          !meta.features.demo_mode &&
          mustChangePassword &&
          access === 'password' &&
          meta.features.password_change === true &&
          !editingAccess && (
          <div
            role="status"
            className="mb-2.5 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200/90 bg-amber-50/90 px-3 py-2 text-xs text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <div className="flex min-w-0 items-center gap-2">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="leading-5">
                {t(
                  '当前正在使用服务器生成的初始密码，建议立即修改为个人访问密码。',
                  'You are using a server-generated initial password. Please replace it now.'
                )}
              </span>
            </div>
            <button
              type="button"
              onClick={() => navigate('settings', 'access')}
              className="shrink-0 rounded-md border border-amber-300/90 bg-white/80 px-2.5 py-1 text-[11.5px] font-medium text-amber-900 transition-colors hover:bg-white dark:border-amber-700/80 dark:bg-amber-900/50 dark:text-amber-100 dark:hover:bg-amber-900 cursor-pointer"
            >
              {t('立即修改密码', 'Change now')}
            </button>
          </div>
        )}
        <ErrorBoundary resetKey={route} onResetRoute={() => navigate('dashboard')}>
          <Suspense fallback={<RouteFallback />}>
          {route === 'dashboard' && (
            <DashboardPage
              meta={meta}
              data={dashboard}
              health={health}
              loading={dashboardLoading || refreshing}
              onNavigate={navigate}
              onOpenKeysForProject={openKeysForProject}
              onLaunchSite={launchSite}
              onOpenJobLogs={openJobLogs}
            />
          )}
          {route === 'agent' && meta?.features.ai_agent !== false && (
            <AgentChatPage
              meta={meta}
              onNavigate={navigate}
              pendingAutofix={pendingAutofix}
              onConsumeAutofix={handleConsumeAutofix}
            />
          )}
          {route === 'fleet' && (
            <FleetPage
              meta={meta}
              refreshTick={refreshTick}
              activeTab={fleetTab}
              onTabChange={handleFleetTabChange}
              initialLaunchSite={pendingLaunchSite}
              onConsumeLaunchSite={handleConsumeLaunchSite}
              initialJobId={pendingJobId}
              onConsumeJobId={handleConsumeJobId}
              onOpenKeysForProject={openKeysForProject}
              onSendToAgentAutofix={meta?.features.ai_agent !== false ? sendToAgentAutofix : undefined}
            />
          )}
          {route === 'mail' && (
            <MailHubPage
              meta={meta}
              density={prefs.density}
              refreshTick={refreshTick}
              activeTab={mailTab}
              onTabChange={handleMailTabChange}
            />
          )}
          {route === 'vault' && meta?.features.resource_vault !== false && (
            <ResourceVaultPage
              refreshTick={refreshTick}
              activeTab={vaultTab}
              onTabChange={handleVaultTabChange}
            />
          )}
          {route === 'assets' && (
            <AssetsHubPage
              meta={meta}
              density={prefs.density}
              refreshTick={refreshTick}
              activeTab={assetsTab}
              onTabChange={handleAssetsTabChange}
              initialKeysProject={keysProjectFilter}
              onConsumeKeysProject={handleConsumeKeysProject}
              onNavigate={navigate}
            />
          )}
          {route === 'usage' && meta?.features.ai_agent !== false && (
            <TokenUsagePage
              refreshTick={refreshTick}
              onNavigate={navigate}
              onInspectLogs={openLlmLogsWithSearch}
            />
          )}
          {route === 'proxies' && (
            <ProxiesHubPage
              meta={meta}
              health={health}
              onReloadHealth={loadHealth}
              refreshTick={refreshTick}
              activeTab={proxiesTab}
              onTabChange={handleProxiesTabChange}
            />
          )}
          {route === 'compound' && meta?.features.compound && (
            <CompoundPage
              meta={meta}
              refreshTick={refreshTick}
              initialSearch={compoundSearch}
              onConsumeInitialSearch={handleConsumeInitialSearch}
              onLaunchSite={launchSite}
            />
          )}
          {route === 'tools' && meta?.features.tools !== false && (
            <ToolsPage meta={meta} activeTab={toolsTab} onTabChange={handleToolsTabChange} />
          )}
          {route === 'studio' && (
            <StudioHubPage
              meta={meta}
              activeTab={studioTab}
              onTabChange={handleStudioTabChange}
              onLaunchSite={launchSite}
            />
          )}
          {route === 'layout' && <LayoutPage meta={meta} refreshTick={refreshTick} />}
          {route === 'ai-config' && meta?.features.ai_agent !== false && (
            <AiEnginePage
              meta={meta}
              refreshTick={refreshTick}
              activeTab={aiConfigTab}
              onTabChange={handleAiConfigTabChange}
              onNavigate={navigate}
              initialLogSearch={llmLogSearch}
              onConsumeInitialLogSearch={handleConsumeLlmLogSearch}
            />
          )}
          {route === 'system' && (
            <SystemHubPage
              meta={meta}
              health={health}
              onReloadHealth={loadHealth}
              prefs={prefs}
              onUpdatePrefs={updatePrefs}
              onNavigate={navigate}
              refreshTick={refreshTick}
              activeTab={systemTab}
              onTabChange={handleSystemTabChange}
            />
          )}
          {route === 'settings' && (
            <SettingsHubPage
              meta={meta}
              access={access}
              onVerified={onVerified}
              onRecheck={bootstrap}
              prefs={prefs}
              onUpdatePrefs={updatePrefs}
              onNavigate={navigate}
              refreshTick={refreshTick}
              activeTab={settingsTab}
              onTabChange={handleSettingsTabChange}
            />
          )}
          </Suspense>
        </ErrorBoundary>
      </AppShell>

      <CommandPalette
        open={cmdOpen}
        onOpenChange={setCmdOpen}
        meta={meta}
        siteNames={cmdSites}
        caseNames={cmdCases}
        onNavigate={navigate}
        onLaunchSite={launchSite}
        onSearchCase={searchCase}
        onThemeChange={handleThemeChange}
        onOpenOnboarding={handleOpenOnboarding}
        onRefresh={handleRefresh}
      />

      <SpotlightTour
        open={onboardingOpen}
        onClose={handleCloseOnboarding}
        meta={meta}
        currentRoute={route}
        currentSubTab={currentSubTab}
        onNavigate={navigate}
        onEnsureSidebarExpanded={ensureSidebarExpanded}
      />
    </ConsoleAccessNoticeContext.Provider>
  );
}

export default function App() {
  return (
    <ErrorBoundary isRoot>
      <I18nProvider>
        <ToastProvider>
          <ConfirmProvider>
            <StudioRoot />
          </ConfirmProvider>
        </ToastProvider>
      </I18nProvider>
    </ErrorBoundary>
  );
}
