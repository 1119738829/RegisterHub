import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronDown, Gauge, Globe, Mail, RefreshCw, RotateCcw, Save, Shield, Sliders } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getViewCache, setViewCache } from '../lib/cache';
import { useSaveShortcut } from '../lib/hooks';
import { localizeMetaSubtitle, useI18n } from '../lib/i18n';
import type { ConsoleMeta, RouteId, RuntimeSettings } from '../types';
import type { StudioPrefs } from '../lib/theme';
import { Badge, Button, Card, Collapsible, SelectMenu, ToggleSwitch, cn, useToast } from '../components/UiPrimitives';

type NumFieldKey =
  | 'mail_imap_port'
  | 'run_delay_between_s'
  | 'proxy_max_uses_per_ip'
  | 'proxy_cooldown_hours'
  | 'mail_max_wait'
  | 'run_no_mail_threshold'
  | 'run_max_ip_rounds';

const NUM_SPECS: Record<NumFieldKey, { min: number; max: number; fallback: number; isFloat?: boolean }> = {
  mail_imap_port: { min: 1, max: 65535, fallback: 993 },
  run_delay_between_s: { min: 0, max: 120, fallback: 0, isFloat: true },
  proxy_max_uses_per_ip: { min: 1, max: 100, fallback: 3 },
  proxy_cooldown_hours: { min: 1, max: 720, fallback: 24 },
  mail_max_wait: { min: 15, max: 600, fallback: 90 },
  run_no_mail_threshold: { min: 1, max: 20, fallback: 3 },
  run_max_ip_rounds: { min: 1, max: 20, fallback: 3 },
};

const FEATURE_LABELS: Record<string, { zh: string; en: string }> = {
  fleet: { zh: '任务舰队', en: 'Site Fleet' },
  materials: { zh: '原料总仓', en: 'Materials Hub' },
  recycle: { zh: '失败回炉', en: 'Fail Recycle' },
  mailhub_3100: { zh: 'MailHub 接码', en: 'MailHub Inbox' },
  easy_proxies: { zh: 'Easy-Proxies 代理池', en: 'Easy-Proxies Pool' },
  magpie: { zh: 'Magpie 网关', en: 'Magpie Gateway' },
  editions_sync: { zh: '三仓同步', en: 'Edition Sync' },
  har_studio: { zh: 'HAR 协议工坊', en: 'HAR Studio' },
  compound: { zh: '复利引擎', en: 'Compound Engine' },
  keys_vault: { zh: 'Key 金库', en: 'Key Vault' },
  notify: { zh: '告警通知', en: 'Notifications' },
  pro_sites: { zh: 'PRO 站点库', en: 'PRO Sites' },
  pro_adapters: { zh: 'PRO 适配器', en: 'PRO Adapters' },
  adapter_editor: { zh: '源码在线编辑', en: 'Code Editor' },
  scheduler: { zh: '定时调度', en: 'Scheduler' },
  proxy_import: { zh: '代理批量导入', en: 'Proxy Bulk Import' },
  accounts: { zh: '账号台账', en: 'Accounts Ledger' },
  accounts_delete: { zh: '账号删除', en: 'Account Delete' },
  tools: { zh: '资质工具箱', en: 'Toolbox' },
  tools_extras: { zh: '扩展资质', en: 'Extra Generators' },
  password_change: { zh: '密码修改', en: 'Password Update' },
  ai_agent: { zh: 'AI 直跑', en: 'AI Agent' },
  builtin_mail: { zh: '内置邮箱池', en: 'Built-in Mail Pool' },
  builtin_proxies: { zh: '内置代理池', en: 'Built-in Proxy Pool' },
  single_thread_only: { zh: '单线程安全', en: 'Single-Thread Safe' },
  demo_mode: { zh: '在线演示', en: 'Live Demo' },
};

function clampNumField(key: NumFieldKey, raw: string | number | undefined): number {
  const spec = NUM_SPECS[key];
  const parsed = typeof raw === 'number' ? raw : spec.isFloat ? Number.parseFloat(String(raw ?? '')) : Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(parsed)) return spec.fallback;
  return Math.max(spec.min, Math.min(spec.max, parsed));
}

export function SettingsPage({
  meta,
  accessText,
  prefs: _prefs,
  onUpdatePrefs: _onUpdatePrefs,
  refreshTick,
  isActive = true,
}: {
  meta: ConsoleMeta | null;
  accessText: string;
  prefs: StudioPrefs;
  onUpdatePrefs: (patch: Partial<StudioPrefs>) => void;
  onNavigate?: (r: RouteId, subTab?: string) => void;
  refreshTick: number;
  isActive?: boolean;
}) {
  const { push } = useToast();
  const { t, isEn, lang } = useI18n();
  const getFeatureLabel = (k: string) => {
    const hit = FEATURE_LABELS[k];
    return hit ? (isEn ? hit.en : hit.zh) : k;
  };
  const cachedCfg = getViewCache<RuntimeSettings>('settings:config');
  const [cfg, setCfg] = useState<RuntimeSettings | null>(() => cachedCfg);
  const [loadingCfg, setLoadingCfg] = useState<boolean>(() => !cachedCfg);
  const [loadError, setLoadError] = useState('');
  const [poolText, setPoolText] = useState(() => (cachedCfg?.proxy_pool_urls || []).join('\n'));
  const [numDrafts, setNumDrafts] = useState<Partial<Record<NumFieldKey, string>>>({});
  const [saving, setSaving] = useState(false);
  const [testingProxy, setTestingProxy] = useState(false);
  const [testingMail, setTestingMail] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [modulesOpen, setModulesOpen] = useState(false);
  const dirtyRef = useRef(false);
  const savedSnapshotRef = useRef<{ cfg: RuntimeSettings | null; poolText: string }>({
    cfg: cachedCfg,
    poolText: (cachedCfg?.proxy_pool_urls || []).join('\n'),
  });

  const patchCfg = (patch: Partial<RuntimeSettings>) => {
    dirtyRef.current = true;
    setDirty(true);
    setCfg((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const getNumInputValue = (key: NumFieldKey): string => {
    if (numDrafts[key] !== undefined) return numDrafts[key]!;
    const v = cfg?.[key];
    return v !== undefined && v !== null ? String(v) : String(NUM_SPECS[key].fallback);
  };

  const handleNumChange = (key: NumFieldKey, raw: string) => {
    dirtyRef.current = true;
    setDirty(true);
    setNumDrafts((prev) => ({ ...prev, [key]: raw }));
    const parsed = NUM_SPECS[key].isFloat ? Number.parseFloat(raw) : Number.parseInt(raw, 10);
    if (raw.trim() !== '' && Number.isFinite(parsed)) {
      setCfg((prev) => (prev ? { ...prev, [key]: parsed } : prev));
    }
  };

  const handleNumBlur = (key: NumFieldKey) => {
    const clamped = clampNumField(key, numDrafts[key] ?? cfg?.[key]);
    setNumDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setCfg((prev) => (prev ? { ...prev, [key]: clamped } : prev));
  };

  const loadConfig = useCallback(
    async (force = false) => {
      if (!force && dirtyRef.current) return;
      if (!savedSnapshotRef.current.cfg) setLoadingCfg(true);
      setLoadError('');
      try {
        const d = await apiFetch<RuntimeSettings>('/api/settings/config');
        if (!force && dirtyRef.current) return;
        const nextPool = (d.proxy_pool_urls || []).join('\n');
        savedSnapshotRef.current = { cfg: d, poolText: nextPool };
        setCfg(d);
        setPoolText(nextPool);
        setNumDrafts({});
        setViewCache('settings:config', d);
      } catch (e) {
        const msg = e instanceof Error ? e.message : t('读取运行配置失败', 'Failed to load runtime settings');
        setLoadError(msg);
      } finally {
        setLoadingCfg(false);
      }
    },
    [t]
  );

  useEffect(() => {
    if (isActive) void loadConfig(false);
  }, [isActive, refreshTick, loadConfig]);

  const handleDiscard = () => {
    const snap = savedSnapshotRef.current;
    if (snap.cfg) {
      setCfg(snap.cfg);
      setPoolText(snap.poolText);
    }
    setNumDrafts({});
    dirtyRef.current = false;
    setDirty(false);
    push(t('已放弃未保存的配置修改', 'Discarded unsaved settings changes'), 'info');
  };

  const handleSaveConfig = useCallback(async () => {
    if (!cfg || !dirtyRef.current || saving) return;
    setSaving(true);
    try {
      const normalized: RuntimeSettings = {
        ...cfg,
        mail_imap_port: clampNumField('mail_imap_port', numDrafts.mail_imap_port ?? cfg.mail_imap_port),
        run_delay_between_s: clampNumField('run_delay_between_s', numDrafts.run_delay_between_s ?? cfg.run_delay_between_s),
        proxy_max_uses_per_ip: clampNumField('proxy_max_uses_per_ip', numDrafts.proxy_max_uses_per_ip ?? cfg.proxy_max_uses_per_ip),
        proxy_cooldown_hours: clampNumField('proxy_cooldown_hours', numDrafts.proxy_cooldown_hours ?? cfg.proxy_cooldown_hours),
        mail_max_wait: clampNumField('mail_max_wait', numDrafts.mail_max_wait ?? cfg.mail_max_wait),
        run_no_mail_threshold: clampNumField('run_no_mail_threshold', numDrafts.run_no_mail_threshold ?? cfg.run_no_mail_threshold),
        run_max_ip_rounds: clampNumField('run_max_ip_rounds', numDrafts.run_max_ip_rounds ?? cfg.run_max_ip_rounds),
      };
      const payload: Record<string, unknown> = { ...normalized };
      if (meta?.edition === 'pro') {
        payload.proxy_pool_urls = poolText
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
      }
      const updated = await apiFetch<RuntimeSettings>('/api/settings/config', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const nextPool = (updated.proxy_pool_urls || []).join('\n');
      savedSnapshotRef.current = { cfg: updated, poolText: nextPool };
      dirtyRef.current = false;
      setDirty(false);
      setCfg(updated);
      setPoolText(nextPool);
      setNumDrafts({});
      setViewCache('settings:config', updated);
      push(t('运行期配置已原子落盘至 config.json', 'Runtime settings saved to config.json'), 'success');
    } catch (e) {
      push(e instanceof Error ? e.message : t('保存配置失败', 'Failed to save settings'), 'error');
    } finally {
      setSaving(false);
    }
  }, [cfg, meta?.edition, numDrafts, poolText, push, saving, t]);

  useSaveShortcut(() => {
    void handleSaveConfig();
  }, isActive && dirty && !saving);

  const handleTestCommunityProxy = async () => {
    if (!cfg || testingProxy) return;
    setTestingProxy(true);
    try {
      const proxyUrl = cfg.proxy_mode === 'proxy' ? (cfg.proxy_residential_url || '').trim() : '';
      const res = await apiFetch<{ ok: boolean; status_code?: number; latency_ms?: number; body?: string; error?: string }>(
        '/api/services/test-proxy',
        {
          method: 'POST',
          body: JSON.stringify({ proxy_url: proxyUrl }),
        }
      );
      if (res.ok) {
        push(
          t(
            `代理连通正常 · HTTP ${res.status_code ?? 200} · ${res.latency_ms ?? 0}ms${res.body ? ` · ${res.body.slice(0, 60)}` : ''}`,
            `Proxy OK · HTTP ${res.status_code ?? 200} · ${res.latency_ms ?? 0}ms${res.body ? ` · ${res.body.slice(0, 60)}` : ''}`
          ),
          'success'
        );
      } else {
        push(res.error || t('代理连通性测试失败', 'Proxy connectivity test failed'), 'error');
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('代理测试请求异常', 'Proxy test request failed'), 'error');
    } finally {
      setTestingProxy(false);
    }
  };

  const handleTestCommunityMail = async () => {
    if (!cfg || testingMail) return;
    setTestingMail(true);
    try {
      const res = await apiFetch<{ ok: boolean; inbox_messages?: number; latency_ms?: number; detail?: string; error?: string }>(
        '/api/services/test-mail',
        {
          method: 'POST',
          body: JSON.stringify({
            imap_server: (cfg.mail_imap_server || '').trim(),
            imap_port: clampNumField('mail_imap_port', numDrafts.mail_imap_port ?? cfg.mail_imap_port),
            imap_user: (cfg.mail_imap_user || '').trim(),
            imap_password: cfg.mail_imap_password || '',
          }),
        }
      );
      if (res.ok) {
        push(
          t(
            `IMAP 登录成功 · 收件箱 ${res.inbox_messages ?? 0} 封 · ${res.latency_ms ?? 0}ms`,
            `IMAP login OK · ${res.inbox_messages ?? 0} inbox messages · ${res.latency_ms ?? 0}ms`
          ),
          'success'
        );
      } else {
        push(res.error || t('IMAP 登录测试失败', 'IMAP login test failed'), 'error');
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('IMAP 测试请求异常', 'IMAP test request failed'), 'error');
    } finally {
      setTestingMail(false);
    }
  };

  const isPro = meta?.edition === 'pro';
  const isCommunity = meta?.edition === 'community';
  const proHiddenKeys = new Set(['easy_proxies', 'magpie', 'editions_sync', 'materials', 'compound', 'github_url']);
  const commHiddenKeys = new Set([
    'easy_proxies', 'magpie', 'editions_sync', 'materials', 'compound', 'mailhub_3100',
    'notify', 'scheduler', 'recycle', 'password_change', 'pro_sites', 'github_url',
  ]);
  const features = Object.entries(meta?.features || {}).filter(([k]) => {
    if (isCommunity) return !commHiddenKeys.has(k);
    if (isPro) return !proHiddenKeys.has(k);
    return k !== 'github_url';
  });
  const enabledFeaturesCount = features.filter(([, enabled]) => Boolean(enabled)).length;

  return (
    <div className="stream-scroller h-full min-h-0 flex-1 overflow-y-auto pr-1">
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {/* 左侧栏：代理与邮箱连接（原子落盘 config.json） */}
        <div className="space-y-4">
          {!cfg && loadingCfg ? (
            <Card data-tour="settings-mail-proxy" className="animate-pulse space-y-4 p-4">
              <div className="flex items-start justify-between gap-3 border-b border-zinc-200 pb-3 dark:border-zinc-800">
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-44 rounded bg-zinc-200 dark:bg-zinc-800" />
                  <div className="h-3 w-3/4 rounded bg-zinc-100 dark:bg-zinc-800/70" />
                </div>
                <div className="h-8 w-24 shrink-0 rounded-lg bg-zinc-200 dark:bg-zinc-800" />
              </div>
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                {[0, 1].map((idx) => (
                  <div key={idx} className="space-y-1.5">
                    <div className="h-3.5 w-28 rounded bg-zinc-200 dark:bg-zinc-800" />
                    <div className="h-9 w-full rounded-lg bg-zinc-100 dark:bg-zinc-800/70" />
                  </div>
                ))}
                <div className="space-y-1.5 sm:col-span-2">
                  <div className="h-3.5 w-32 rounded bg-zinc-200 dark:bg-zinc-800" />
                  <div className="h-9 w-full rounded-lg bg-zinc-100 dark:bg-zinc-800/70" />
                </div>
              </div>
            </Card>
          ) : !cfg ? (
            <Card data-tour="settings-mail-proxy" className="space-y-3 p-5">
              <div className="flex items-start gap-2.5 text-xs">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                    {t('读取运行配置失败', 'Failed to load runtime settings')}
                  </div>
                  <p className="font-mono text-[11px] break-all text-zinc-500 dark:text-zinc-400">
                    {loadError || t('无法读取 config.json 配置，请检查后端服务状态后重试。', 'Unable to fetch config.json. Check backend status and retry.')}
                  </p>
                </div>
              </div>
              <div>
                <Button variant="primary" size="sm" onClick={() => void loadConfig(true)}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{t('重新加载', 'Retry')}</span>
                </Button>
              </div>
            </Card>
          ) : (
            /* 卡片 1：代理与邮箱连接 */
              <Card data-tour="settings-mail-proxy" className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-200 pb-3 dark:border-zinc-800">
                  <div className="min-w-0 flex-1">
                    <h2 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                      <Sliders className="h-4 w-4 shrink-0 text-blue-500" />
                      <span>{t('代理与邮箱连接', 'Proxy & Mail Connections')}</span>
                      {dirty && <Badge tone="amber" className="shrink-0">{t('有未保存修改', 'Unsaved')}</Badge>}
                    </h2>
                    <p className="mt-0.5 text-xs text-zinc-500">
                      {t('实时读写 ', 'Live read/write ')}
                      <span className="font-mono">config.json</span>
                      {t('，编辑期间防定时刷新覆盖（Ctrl+S 快捷保存）。', ', protected from auto-refresh while editing (Ctrl+S to save).')}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {dirty && (
                      <Button variant="secondary" size="sm" disabled={saving} onClick={handleDiscard}>
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>{t('放弃修改', 'Discard')}</span>
                      </Button>
                    )}
                    <Button
                      variant="primary"
                      size="sm"
                      className="shrink-0"
                      disabled={saving || !dirty}
                      onClick={() => void handleSaveConfig()}
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>{saving ? t('保存中…', 'Saving...') : t('保存配置', 'Save')}</span>
                    </Button>
                  </div>
                </div>

                <div className="mt-3.5 grid grid-cols-1 gap-3.5 text-xs sm:grid-cols-2">
                  {/* 代理模式 */}
                  <div className="space-y-1.5">
                    <label className="font-medium text-zinc-700 dark:text-zinc-300">
                      {t('代理出口模式 (proxy.mode)', 'Proxy Mode (proxy.mode)')}
                    </label>
                    <SelectMenu
                      value={cfg.proxy_mode}
                      onChange={(proxy_mode) => patchCfg({ proxy_mode })}
                      className="w-full"
                      options={
                        isCommunity
                          ? [
                              { value: 'builtin', label: t('内置代理池 · 零搭建 (builtin)', 'Built-in Proxy Pool (builtin)') },
                              { value: 'direct', label: t('直连 / 系统代理 (direct)', 'Direct / System Proxy (direct)') },
                              { value: 'proxy', label: t('自定义代理出口 (proxy)', 'Custom Proxy Endpoint (proxy)') },
                            ]
                          : isPro
                            ? [
                                { value: 'builtin', label: t('内置代理池 · 零搭建 (builtin)', 'Built-in Proxy Pool (builtin)') },
                                { value: 'direct', label: t('直连 / 系统代理 (direct)', 'Direct / System Proxy (direct)') },
                                { value: 'pool', label: t('本地多端口代理池 (pool)', 'Local Multi-Port Pool (pool)') },
                                { value: 'residential', label: t('动态住宅代理网关 (residential)', 'Dynamic Residential Gateway (residential)') },
                              ]
                            : [
                                { value: 'builtin', label: t('内置代理池 · 零搭建 (builtin)', 'Built-in Proxy Pool (builtin)') },
                                { value: 'pool', label: t('外接 Easy-Proxies 代理池 (pool)', 'External Easy-Proxies Pool (pool)') },
                                { value: 'resin', label: t('住宅节点优先 (resin)', 'Residential Priority (resin)') },
                                { value: 'direct', label: t('直连 (direct)', 'Direct (direct)') },
                              ]
                      }
                    />
                  </div>

                  {/* 邮箱接码源 */}
                  <div className="space-y-1.5">
                    <label className="font-medium text-zinc-700 dark:text-zinc-300">
                      {t('邮箱接码源 (mail.provider)', 'Mail Provider (mail.provider)')}
                    </label>
                    <SelectMenu
                      value={cfg.mail_provider || (isCommunity ? 'tempmail' : isPro ? 'mail_hub' : 'mailhub')}
                      onChange={(mail_provider) => patchCfg({ mail_provider })}
                      className="w-full"
                      options={
                        isCommunity
                          ? [
                              { value: 'builtin', label: t('内置邮箱池 · 零 Docker (builtin)', 'Built-in Mail Pool · No Docker (builtin)') },
                              { value: 'tempmail', label: t('免费公共临时邮箱 (tempmail)', 'Free Public Temp Mail (tempmail)') },
                              { value: 'imap', label: t('单账号自有 IMAP 接码 (imap)', 'Single Custom IMAP Inbox (imap)') },
                            ]
                          : isPro
                            ? [
                                { value: 'builtin', label: t('内置邮箱池 · 零 Docker (builtin)', 'Built-in Mail Pool · No Docker (builtin)') },
                                { value: 'mail_hub', label: t('外接 MailHub Docker (mail_hub)', 'External MailHub Docker (mail_hub)') },
                                { value: 'cloudflare', label: t('Cloudflare Catch-all 企业域', 'Cloudflare Catch-all Domain') },
                                { value: 'imap', label: t('通用 IMAP / POP3 直连', 'Generic IMAP / POP3 Direct') },
                                { value: 'tempmail', label: t('免费公共临时邮箱 (tempmail)', 'Free Public Temp Mail (tempmail)') },
                              ]
                            : [
                                { value: 'builtin', label: t('内置邮箱池 · 零 Docker (builtin)', 'Built-in Mail Pool · No Docker (builtin)') },
                                { value: 'mailhub', label: t('外接 MailHub Docker (mailhub)', 'External MailHub Docker (mailhub)') },
                                { value: 'imap', label: t('通用 IMAP 直连 (imap)', 'Generic IMAP Direct (imap)') },
                                { value: 'cloudflare', label: t('Cloudflare Catch-all (cloudflare)', 'Cloudflare Catch-all (cloudflare)') },
                                { value: 'mailtm', label: t('免费公共临时邮 (mailtm)', 'Free Public Temp Mail (mailtm)') },
                              ]
                      }
                    />
                  </div>

                  {!isPro && !isCommunity && (
                    <>
                      <div className="space-y-1.5">
                        <label className="font-medium text-zinc-700 dark:text-zinc-300">
                          {t('外接 MailHub API 地址', 'External MailHub API URL')}
                        </label>
                        <input
                          value={cfg.mail_hub_api}
                          onChange={(e) => patchCfg({ mail_hub_api: e.target.value })}
                          className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 font-mono dark:border-zinc-700 dark:bg-zinc-950"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="font-medium text-zinc-700 dark:text-zinc-300">
                          {t('默认 Catch-all 接码域', 'Default Catch-all Domain')}
                        </label>
                        <input
                          value={cfg.mail_cf_wildcard_domain}
                          onChange={(e) => patchCfg({ mail_cf_wildcard_domain: e.target.value })}
                          className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 font-mono dark:border-zinc-700 dark:bg-zinc-950"
                        />
                      </div>

                      <div className="pt-0.5 sm:col-span-2">
                        <ToggleSwitch
                          size="sm"
                          checked={Boolean(cfg.proxy_prefer_residential)}
                          onChange={(checked) => patchCfg({ proxy_prefer_residential: checked })}
                          label={t('优先调度住宅出口节点 (proxy.prefer_residential)', 'Prefer residential exit nodes (proxy.prefer_residential)')}
                        />
                      </div>
                    </>
                  )}

                  {isCommunity && (
                    <>
                      <div className="space-y-1.5">
                        <label className="font-medium text-zinc-700 dark:text-zinc-300">
                          {t('HTTP / SOCKS5 代理地址（留空直连）', 'HTTP / SOCKS5 Proxy URL (blank = direct)')}
                        </label>
                        <input
                          value={cfg.proxy_residential_url || ''}
                          onChange={(e) => patchCfg({ proxy_residential_url: e.target.value })}
                          placeholder="http://127.0.0.1:7897"
                          className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 font-mono dark:border-zinc-700 dark:bg-zinc-950"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="font-medium text-zinc-700 dark:text-zinc-300">
                          {t('指纹浏览器 CDP 端点（可选）', 'Browser CDP Endpoint (optional)')}
                        </label>
                        <input
                          value={cfg.proxy_cdp_endpoint || ''}
                          onChange={(e) => patchCfg({ proxy_cdp_endpoint: e.target.value })}
                          placeholder="http://127.0.0.1:9222"
                          className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 font-mono dark:border-zinc-700 dark:bg-zinc-950"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="font-medium text-zinc-700 dark:text-zinc-300">
                          {t('单账号 IMAP 服务器与端口', 'IMAP Server & Port')}
                        </label>
                        <div className="grid grid-cols-3 gap-2">
                          <input
                            value={cfg.mail_imap_server || ''}
                            onChange={(e) => patchCfg({ mail_imap_server: e.target.value })}
                            placeholder="imap.example.com"
                            className="col-span-2 h-9 rounded-lg border border-zinc-200 bg-white px-3 font-mono dark:border-zinc-700 dark:bg-zinc-950"
                          />
                          <input
                            type="number"
                            min={1}
                            max={65535}
                            value={getNumInputValue('mail_imap_port')}
                            onChange={(e) => handleNumChange('mail_imap_port', e.target.value)}
                            onBlur={() => handleNumBlur('mail_imap_port')}
                            placeholder="993"
                            className="h-9 rounded-lg border border-zinc-200 bg-white px-2.5 font-mono dark:border-zinc-700 dark:bg-zinc-950"
                          />
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <label className="font-medium text-zinc-700 dark:text-zinc-300">
                          {t('IMAP 账号 / 授权密码', 'IMAP User / App Password')}
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            value={cfg.mail_imap_user || ''}
                            onChange={(e) => patchCfg({ mail_imap_user: e.target.value })}
                            placeholder="you@example.com"
                            className="h-9 rounded-lg border border-zinc-200 bg-white px-2.5 dark:border-zinc-700 dark:bg-zinc-950"
                          />
                          <input
                            type="password"
                            value={cfg.mail_imap_password || ''}
                            onChange={(e) => patchCfg({ mail_imap_password: e.target.value })}
                            placeholder={t('授权码', 'App password')}
                            className="h-9 rounded-lg border border-zinc-200 bg-white px-2.5 dark:border-zinc-700 dark:bg-zinc-950"
                          />
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200/70 pt-3 dark:border-zinc-800/70 sm:col-span-2">
                        <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {t('支持未保存草稿直接自检，确认通道可用后再落盘', 'Test unsaved draft directly before saving')}
                        </span>
                        <div className="flex items-center gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={testingProxy}
                            onClick={() => void handleTestCommunityProxy()}
                          >
                            <Globe className="h-3.5 w-3.5" />
                            <span>{testingProxy ? t('测速中…', 'Testing...') : t('测试代理连通', 'Test Proxy')}</span>
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={testingMail}
                            onClick={() => void handleTestCommunityMail()}
                          >
                            <Mail className="h-3.5 w-3.5" />
                            <span>{testingMail ? t('登录中…', 'Logging in...') : t('测试 IMAP 登录', 'Test IMAP')}</span>
                          </Button>
                        </div>
                      </div>
                    </>
                  )}

                  {isPro && (
                    <>
                      <div className="space-y-1.5">
                        <label className="font-medium text-zinc-700 dark:text-zinc-300">
                          {t('MailHub API 地址', 'MailHub API URL')}
                        </label>
                        <input
                          value={cfg.mail_hub_api}
                          onChange={(e) => patchCfg({ mail_hub_api: e.target.value })}
                          className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 font-mono dark:border-zinc-700 dark:bg-zinc-950"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="font-medium text-zinc-700 dark:text-zinc-300">
                          {t('MailHub 鉴权 Token（留 *** 保持不变）', 'MailHub Auth Token (keep *** unchanged)')}
                        </label>
                        <input
                          type="password"
                          value={cfg.mail_hub_token || ''}
                          onChange={(e) => patchCfg({ mail_hub_token: e.target.value })}
                          placeholder={t('Bearer Token（可选）', 'Bearer Token (optional)')}
                          className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 font-mono dark:border-zinc-700 dark:bg-zinc-950"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="font-medium text-zinc-700 dark:text-zinc-300">
                          {t('企业通配域 (cf_wildcard_domain)', 'Catch-all Domain (cf_wildcard_domain)')}
                        </label>
                        <input
                          value={cfg.mail_cf_wildcard_domain}
                          onChange={(e) => patchCfg({ mail_cf_wildcard_domain: e.target.value })}
                          placeholder={t('如 yourdomain.com', 'e.g. yourdomain.com')}
                          className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 font-mono dark:border-zinc-700 dark:bg-zinc-950"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="font-medium text-zinc-700 dark:text-zinc-300">Cloudflare Mail Worker URL</label>
                        <input
                          value={cfg.mail_cf_worker_url || ''}
                          onChange={(e) => patchCfg({ mail_cf_worker_url: e.target.value })}
                          placeholder="https://mail-worker.yourdomain.workers.dev"
                          className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 font-mono dark:border-zinc-700 dark:bg-zinc-950"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="font-medium text-zinc-700 dark:text-zinc-300">
                          {t('动态住宅代理网关 (residential_url)', 'Residential Proxy Gateway (residential_url)')}
                        </label>
                        <input
                          value={cfg.proxy_residential_url || ''}
                          onChange={(e) => patchCfg({ proxy_residential_url: e.target.value })}
                          placeholder="http://user:pass@geo.proxy.com:port"
                          className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 font-mono dark:border-zinc-700 dark:bg-zinc-950"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="font-medium text-zinc-700 dark:text-zinc-300">
                          {t('指纹浏览器 CDP 端点 (cdp_endpoint)', 'Browser CDP Endpoint (cdp_endpoint)')}
                        </label>
                        <input
                          value={cfg.proxy_cdp_endpoint || ''}
                          onChange={(e) => patchCfg({ proxy_cdp_endpoint: e.target.value })}
                          placeholder={t('http://127.0.0.1:9222（留空使用内置浏览器）', 'http://127.0.0.1:9222 (blank = built-in browser)')}
                          className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 font-mono dark:border-zinc-700 dark:bg-zinc-950"
                        />
                      </div>

                      <div className="space-y-1.5 sm:col-span-2">
                        <label className="font-medium text-zinc-700 dark:text-zinc-300">
                          {t('代理池地址列表（每行一个 URL）', 'Proxy Pool URLs (one per line)')}
                        </label>
                        <textarea
                          rows={3}
                          value={poolText}
                          onChange={(e) => {
                            dirtyRef.current = true;
                            setDirty(true);
                            setPoolText(e.target.value);
                          }}
                          placeholder="http://127.0.0.1:7897"
                          className="w-full rounded-lg border border-zinc-200 bg-white p-2.5 font-mono text-xs dark:border-zinc-700 dark:bg-zinc-950"
                        />
                      </div>

                      {cfg.mail_provider === 'imap' && (
                        <>
                          <div className="space-y-1.5">
                            <label className="font-medium text-zinc-700 dark:text-zinc-300">
                              {t('IMAP 服务器与端口', 'IMAP Server & Port')}
                            </label>
                            <div className="grid grid-cols-3 gap-2">
                              <input
                                value={cfg.mail_imap_server || ''}
                                onChange={(e) => patchCfg({ mail_imap_server: e.target.value })}
                                placeholder="imap.example.com"
                                className="col-span-2 h-9 rounded-lg border border-zinc-200 bg-white px-3 font-mono dark:border-zinc-700 dark:bg-zinc-950"
                              />
                              <input
                                type="number"
                                min={1}
                                max={65535}
                                value={getNumInputValue('mail_imap_port')}
                                onChange={(e) => handleNumChange('mail_imap_port', e.target.value)}
                                onBlur={() => handleNumBlur('mail_imap_port')}
                                placeholder="993"
                                className="h-9 rounded-lg border border-zinc-200 bg-white px-2.5 font-mono dark:border-zinc-700 dark:bg-zinc-950"
                              />
                            </div>
                          </div>
                          <div className="space-y-1.5">
                            <label className="font-medium text-zinc-700 dark:text-zinc-300">
                              {t('IMAP 账号 / 授权密码', 'IMAP User / App Password')}
                            </label>
                            <div className="grid grid-cols-2 gap-2">
                              <input
                                value={cfg.mail_imap_user || ''}
                                onChange={(e) => patchCfg({ mail_imap_user: e.target.value })}
                                placeholder={t('账号', 'Username')}
                                className="h-9 rounded-lg border border-zinc-200 bg-white px-2.5 dark:border-zinc-700 dark:bg-zinc-950"
                              />
                              <input
                                type="password"
                                value={cfg.mail_imap_password || ''}
                                onChange={(e) => patchCfg({ mail_imap_password: e.target.value })}
                                placeholder={t('授权码', 'App password')}
                                className="h-9 rounded-lg border border-zinc-200 bg-white px-2.5 dark:border-zinc-700 dark:bg-zinc-950"
                              />
                            </div>
                          </div>
                        </>
                      )}

                      <div className="space-y-1.5">
                        <label className="font-medium text-zinc-700 dark:text-zinc-300">
                          {t('第三方打码平台 (solver)', 'CAPTCHA Solver (solver)')}
                        </label>
                        <SelectMenu
                          value={cfg.captcha_solver_provider || 'none'}
                          onChange={(captcha_solver_provider) => patchCfg({ captcha_solver_provider })}
                          className="w-full"
                          options={[
                            { value: 'none', label: t('关闭（仅用本地离线 OpenCV）', 'Disabled (Local OpenCV only)') },
                            { value: '2captcha', label: '2Captcha' },
                            { value: 'capsolver', label: 'CapSolver' },
                            { value: 'yescaptcha', label: 'YesCaptcha' },
                          ]}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="font-medium text-zinc-700 dark:text-zinc-300">
                          {t('打码平台 API Key（留 *** 保持不变）', 'Solver API Key (keep *** unchanged)')}
                        </label>
                        <input
                          type="password"
                          value={cfg.captcha_solver_api_key || ''}
                          onChange={(e) => patchCfg({ captcha_solver_api_key: e.target.value })}
                          placeholder={t('填写对应打码平台 API Key', 'Enter solver API key')}
                          className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 font-mono dark:border-zinc-700 dark:bg-zinc-950"
                        />
                      </div>
                    </>
                  )}
                </div>
              </Card>
          )}
        </div>

        {/* 右侧栏：调度与风控阈值 + 运行环境与能力概览（外观与交互偏好已收敛至顶栏偏好浮层） */}
        <div className="space-y-4">
          {!cfg ? (
            <Card className="animate-pulse space-y-3 p-4">
              <div className="h-4 w-36 rounded bg-zinc-200 dark:bg-zinc-800" />
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div key={idx} className="space-y-1.5">
                    <div className="h-3.5 w-24 rounded bg-zinc-200 dark:bg-zinc-800" />
                    <div className="h-9 w-full rounded-lg bg-zinc-100 dark:bg-zinc-800/70" />
                  </div>
                ))}
              </div>
            </Card>
          ) : (
            <Card className="p-4">
              <div className="flex items-center justify-between gap-2 border-b border-zinc-200 pb-2.5 dark:border-zinc-800">
                <div className="flex items-center gap-2">
                  <Gauge className="h-4 w-4 shrink-0 text-zinc-500 dark:text-zinc-400" />
                  <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                    {t('调度与风控阈值', 'Scheduling & Rate Limits')}
                  </h2>
                </div>
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {isCommunity
                    ? t('单线程运行节流', 'Single-thread pacing')
                    : isPro
                      ? t('运行节流与打码策略', 'Pacing & CAPTCHA policy')
                      : t('单 IP 控频、冷却与接码超时', 'Per-IP limits, cooldown & mail timeout')}
                </span>
              </div>

              {!isPro && !isCommunity ? (
                <div className="mt-3.5 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                  {[
                    { key: 'proxy_max_uses_per_ip' as const, label: t('单 IP 使用上限', 'Max Uses / IP'), unit: t('次', 'x'), min: 1, max: 100 },
                    { key: 'proxy_cooldown_hours' as const, label: t('IP 冷却时长', 'IP Cooldown'), unit: 'h', min: 1, max: 720 },
                    { key: 'run_delay_between_s' as const, label: t('号间冷却延迟', 'Inter-Account Delay'), unit: 's', min: 0, max: 120, step: '0.5' },
                    { key: 'mail_max_wait' as const, label: t('收信最长等待', 'Mail Wait Timeout'), unit: 's', min: 15, max: 600 },
                    { key: 'run_no_mail_threshold' as const, label: t('无信切 IP 阈值', 'No-Mail Switch IP'), unit: t('次', 'x'), min: 1, max: 20 },
                    { key: 'run_max_ip_rounds' as const, label: t('最大换 IP 轮次', 'Max IP Rotations'), unit: t('轮', 'r'), min: 1, max: 20 },
                  ].map((field) => (
                    <div key={field.key} className="space-y-1.5">
                      <label className="block font-medium text-zinc-700 dark:text-zinc-300">{field.label}</label>
                      <div className="relative">
                        <input
                          type="number"
                          step={field.step}
                          min={field.min}
                          max={field.max}
                          value={getNumInputValue(field.key)}
                          onChange={(e) => handleNumChange(field.key, e.target.value)}
                          onBlur={() => handleNumBlur(field.key)}
                          className="h-9 w-full rounded-lg border border-zinc-200 bg-white pr-8 pl-2.5 font-mono tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
                        />
                        <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 font-mono text-[11px] text-zinc-400">
                          {field.unit}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="mt-3.5 grid grid-cols-1 gap-3.5 text-xs sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="font-medium text-zinc-700 dark:text-zinc-300">
                      {t('号间冷却延迟', 'Inter-Account Delay')}
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        max={120}
                        value={getNumInputValue('run_delay_between_s')}
                        onChange={(e) => handleNumChange('run_delay_between_s', e.target.value)}
                        onBlur={() => handleNumBlur('run_delay_between_s')}
                        className="h-9 w-full rounded-lg border border-zinc-200 bg-white pr-8 pl-3 font-mono tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
                      />
                      <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 font-mono text-[11px] text-zinc-400">
                        s
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-col justify-end gap-2.5 pb-1">
                    <ToggleSwitch
                      size="sm"
                      checked={Boolean(cfg.captcha_enable_cv_slider)}
                      onChange={(checked) => patchCfg({ captcha_enable_cv_slider: checked })}
                      label={t('启用本地离线 OpenCV 拼图滑块识别', 'Enable local offline OpenCV slider solver')}
                    />
                    <ToggleSwitch
                      size="sm"
                      checked={Boolean(cfg.run_headless)}
                      onChange={(checked) => patchCfg({ run_headless: checked })}
                      label={t('默认无头模式运行 (run.headless)', 'Run headless by default (run.headless)')}
                    />
                  </div>
                </div>
              )}
            </Card>
          )}

          {/* 运行环境与能力概览（克制单色风格 + 可折叠 3 列清单） */}
          <Card className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  <Shield className="h-4 w-4 shrink-0 text-zinc-500 dark:text-zinc-400" />
                  <span>{t('运行环境与能力概览', 'Runtime & Capabilities')}</span>
                </h2>
                <p className="mt-0.5 truncate text-xs text-zinc-500 dark:text-zinc-400">
                  {meta?.brand || 'AutoRegister Studio'} · {localizeMetaSubtitle(meta?.edition, meta?.subtitle, lang)} v{meta?.version || '3.1.1'}
                </p>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-zinc-200/90 bg-zinc-50 px-2.5 py-0.5 text-[11px] font-medium text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                <span>{accessText}</span>
              </span>
            </div>

            <button
              type="button"
              onClick={() => setModulesOpen((v) => !v)}
              aria-expanded={modulesOpen}
              className="mt-3 flex w-full items-center justify-between gap-2 rounded-lg border border-zinc-200/80 bg-zinc-50/70 px-3 py-2 text-left text-xs transition-colors hover:bg-zinc-100/80 dark:border-zinc-800 dark:bg-zinc-900/50 dark:hover:bg-zinc-800/70 cursor-pointer"
            >
              <span className="font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                {t('已启用', 'Enabled')}{' '}
                <span className="font-semibold text-zinc-950 dark:text-zinc-50">{enabledFeaturesCount}</span> / {features.length}{' '}
                {t('项核心模块', 'core modules')}
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                <span>{modulesOpen ? t('收起清单', 'Hide List') : t('展开清单', 'Show List')}</span>
                <ChevronDown className={cn('h-3.5 w-3.5 transition-transform duration-200', modulesOpen && 'rotate-180')} />
              </span>
            </button>

            <Collapsible open={modulesOpen}>
              <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-zinc-100 pt-3 sm:grid-cols-3 dark:border-zinc-800/80">
                {features.map(([k, enabled]) => (
                  <div
                    key={k}
                    title={`${getFeatureLabel(k)} (${k}): ${enabled ? t('已启用', 'Enabled') : t('关闭', 'Disabled')}`}
                    className="flex min-w-0 items-center gap-1.5 text-[11.5px]"
                  >
                    <span
                      className={cn(
                        'h-1.5 w-1.5 shrink-0 rounded-full',
                        enabled ? 'bg-emerald-500/85' : 'bg-zinc-300 dark:bg-zinc-700'
                      )}
                    />
                    <span
                      className={cn(
                        'truncate',
                        enabled ? 'text-zinc-700 dark:text-zinc-300' : 'text-zinc-500 dark:text-zinc-400'
                      )}
                    >
                      {getFeatureLabel(k)}
                    </span>
                  </div>
                ))}
              </div>
            </Collapsible>
          </Card>
        </div>
      </div>
    </div>
  );
}
