import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, CheckCircle2, ChevronDown, MessageSquare, RefreshCw, RotateCcw, Save, Send, ShieldAlert } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getViewCache, setViewCache } from '../lib/cache';
import { useSaveShortcut } from '../lib/hooks';
import { useI18n } from '../lib/i18n';
import type { ConsoleMeta, NotifyConfig } from '../types';
import { Badge, Button, Card, Collapsible, SearchInput, SelectMenu, ToggleSwitch, cn, useToast } from '../components/UiPrimitives';

interface MotherNotifyFleetItem {
  project: string;
  enabled: boolean;
  platform: string;
  has_webhook: boolean;
  running_external: boolean;
}

interface NotifyFleetPayload {
  edition?: string;
  total?: number;
  enabled_count?: number;
  configured_count?: number;
  projects?: MotherNotifyFleetItem[];
  active_schedules?: number;
  total_schedules?: number;
  has_webhook?: boolean;
}

const PLATFORM_LABELS: Record<string, { zh: string; en: string }> = {
  feishu: { zh: '飞书机器人 (Feishu)', en: 'Feishu Bot' },
  wechat_work: { zh: '企业微信机器人 (WeCom)', en: 'WeCom Bot' },
  telegram: { zh: 'Telegram Bot', en: 'Telegram Bot' },
  discord: { zh: 'Discord Webhook', en: 'Discord Webhook' },
  pushplus: { zh: 'PushPlus 微信推送', en: 'PushPlus WeChat' },
  webhook: { zh: '自定义 JSON Webhook', en: 'Custom JSON Webhook' },
};

export function NotifyPage({
  meta,
  refreshTick,
  isActive = true,
}: {
  meta: ConsoleMeta | null;
  refreshTick: number;
  isActive?: boolean;
}) {
  const { push } = useToast();
  const { t, isEn } = useI18n();
  const getPlatformLabel = (p: string) => {
    const hit = PLATFORM_LABELS[p];
    return hit ? (isEn ? hit.en : hit.zh) : p;
  };
  const isMother = meta?.edition === 'mother';
  const defaultCfg: NotifyConfig = {
    enabled: false,
    platform: 'feishu',
    webhook_url: '',
    telegram_bot_token: '',
    telegram_chat_id: '',
    fail_streak_alert: 5,
    notify_on_batch_done: true,
  };
  const initialCfg = getViewCache<NotifyConfig>('notify:config') || defaultCfg;
  const [cfg, setCfg] = useState<NotifyConfig>(() => initialCfg);
  const [failStreakInput, setFailStreakInput] = useState(() => String(initialCfg.fail_streak_alert ?? 5));
  const [fleetStatus, setFleetStatus] = useState<NotifyFleetPayload | null>(
    () => getViewCache<NotifyFleetPayload>('notify:fleet')
  );
  const [saving, setSaving] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const savedSnapshotRef = useRef<NotifyConfig>(initialCfg);

  const patchCfg = (patch: Partial<NotifyConfig>) => {
    dirtyRef.current = true;
    setDirty(true);
    setCfg((prev) => ({ ...prev, ...patch }));
  };

  const clampFailStreak = (raw: string | number): number => {
    const n = typeof raw === 'number' ? raw : Number.parseInt(String(raw), 10);
    if (!Number.isFinite(n)) return 5;
    return Math.max(1, Math.min(100, n));
  };

  const loadFleetStatus = useCallback(() => {
    apiFetch<NotifyFleetPayload>('/api/notify/fleet-status')
      .then((res) => {
        setFleetStatus(res);
        setViewCache('notify:fleet', res);
      })
      .catch(() => {
        // optional
      });
  }, []);

  useEffect(() => {
    if (!isActive) return;
    loadFleetStatus();
    if (dirtyRef.current) return;
    apiFetch<NotifyConfig>('/api/notify/config')
      .then((d) => {
        if (!dirtyRef.current) {
          savedSnapshotRef.current = d;
          setCfg(d);
          setFailStreakInput(String(d.fail_streak_alert ?? 5));
          setViewCache('notify:config', d);
        }
      })
      .catch((e) => push(e instanceof Error ? e.message : t('读取通知配置失败', 'Failed to load notification config'), 'error'));
  }, [isActive, refreshTick, loadFleetStatus, push, t]);

  const handleDiscard = () => {
    const snap = savedSnapshotRef.current;
    setCfg(snap);
    setFailStreakInput(String(snap.fail_streak_alert ?? 5));
    dirtyRef.current = false;
    setDirty(false);
    push(t('已放弃未保存的通知配置修改', 'Discarded unsaved notification changes'), 'info');
  };

  const handleSave = useCallback(async () => {
    if (saving) return false;
    const normalizedStreak = clampFailStreak(failStreakInput);
    const trimmedWebhook = (cfg.webhook_url || '').trim();
    const trimmedBotToken = (cfg.telegram_bot_token || '').trim();
    const trimmedChatId = (cfg.telegram_chat_id || '').trim();
    const hadSavedBotToken = Boolean((savedSnapshotRef.current.telegram_bot_token || '').trim());
    const clearBotToken = cfg.platform === 'telegram' && hadSavedBotToken && !trimmedBotToken;

    const payload: Record<string, unknown> = {
      enabled: cfg.enabled,
      platform: cfg.platform,
      fail_streak_alert: normalizedStreak,
      notify_on_batch_done: cfg.notify_on_batch_done,
    };

    if (cfg.platform === 'telegram') {
      payload.telegram_bot_token = trimmedBotToken;
      payload.telegram_chat_id = trimmedChatId;
      if (clearBotToken) {
        payload.clear_telegram_bot_token = true;
      }
    } else if (cfg.platform === 'pushplus') {
      payload.webhook_url =
        trimmedWebhook && !trimmedWebhook.includes('***') && !/^https?:\/\//i.test(trimmedWebhook)
          ? `https://www.pushplus.plus/send?token=${encodeURIComponent(trimmedWebhook)}`
          : trimmedWebhook;
    } else {
      payload.webhook_url = trimmedWebhook;
    }

    setFailStreakInput(String(normalizedStreak));
    setSaving(true);
    try {
      const saved = await apiFetch<NotifyConfig>('/api/notify/config', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      savedSnapshotRef.current = saved;
      dirtyRef.current = false;
      setDirty(false);
      setCfg(saved);
      setFailStreakInput(String(saved.fail_streak_alert ?? normalizedStreak));
      setViewCache('notify:config', saved);
      push(t('通知与熔断告警配置已原子保存', 'Notification & alert settings saved'), 'success');
      loadFleetStatus();
      return true;
    } catch (e) {
      push(e instanceof Error ? e.message : t('保存失败', 'Save failed'), 'error');
      return false;
    } finally {
      setSaving(false);
    }
  }, [cfg, failStreakInput, loadFleetStatus, push, saving, t]);

  useSaveShortcut(() => {
    void handleSave();
  }, isActive && dirty && !saving);

  const handleTest = async () => {
    setTesting(true);
    try {
      if (dirtyRef.current) {
        const okSave = await handleSave();
        if (!okSave) return;
      }
      const res = await apiFetch<{ ok: boolean; enabled: boolean; platform: string }>('/api/notify/test', {
        method: 'POST',
      });
      if (res.ok) {
        push(t(`测试消息已成功推送至 ${res.platform}`, `Test alert sent to ${res.platform}`), 'success');
      } else {
        push(
          t(
            '推送未成功，请确认已开启开关且 Webhook / Token 填写正确',
            'Delivery failed. Check that notifications are enabled and Webhook / Token is valid.'
          ),
          'error'
        );
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('测试发送异常', 'Test send failed'), 'error');
    } finally {
      setTesting(false);
    }
  };

  const handleSyncAll = async () => {
    setSyncing(true);
    try {
      if (dirtyRef.current) {
        const okSave = await handleSave();
        if (!okSave) return;
      }
      const res = await apiFetch<{
        ok: boolean;
        synced_count: number;
        skipped_count: number;
        skipped_projects?: string[];
        fleet?: NotifyFleetPayload;
      }>('/api/notify/sync-all', { method: 'POST' });
      if (res.fleet) {
        setFleetStatus(res.fleet);
        setViewCache('notify:fleet', res.fleet);
      }
      const skipNote = res.skipped_count
        ? t(
            `（已保护跳过运行中工程：${(res.skipped_projects || []).join(', ')}）`,
            ` (skipped running projects: ${(res.skipped_projects || []).join(', ')})`
          )
        : '';
      push(
        t(
          `已将通知预设同步至 ${res.synced_count} 个空闲子工程${skipNote}`,
          `Synced notification preset to ${res.synced_count} idle sub-projects${skipNote}`
        ),
        'success'
      );
    } catch (e) {
      push(e instanceof Error ? e.message : t('同步全舰队通知配置失败', 'Failed to sync notification config across fleet'), 'error');
    } finally {
      setSyncing(false);
    }
  };

  const [fleetQuery, setFleetQuery] = useState('');

  const credReady =
    cfg.platform === 'telegram'
      ? Boolean(cfg.telegram_bot_token.trim() && cfg.telegram_chat_id.trim())
      : Boolean(cfg.webhook_url.trim());

  const filteredFleetProjects = useMemo(() => {
    const list = fleetStatus?.projects || [];
    const q = fleetQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((p) => `${p.project} ${p.platform}`.toLowerCase().includes(q));
  }, [fleetStatus?.projects, fleetQuery]);

  return (
    <div className="stream-scroller grid h-full min-h-0 flex-1 grid-cols-1 gap-3.5 overflow-y-auto lg:grid-cols-5 lg:overflow-hidden">
      {/* 左侧 3 栏：核心通知与熔断配置（独立滚动） */}
      <div className="space-y-3 pr-1 lg:col-span-3 lg:min-h-0 lg:overflow-y-auto">
        <Card className="p-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-200 pb-3 dark:border-zinc-800">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Bell className="h-4 w-4 shrink-0 text-zinc-700 dark:text-zinc-300" />
                <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  {t('批次汇总与连续失败熔断推送', 'Batch Summaries & Fail-Streak Alerts')}
                </h2>
                <ToggleSwitch
                  size="sm"
                  checked={cfg.enabled}
                  onChange={(checked) => patchCfg({ enabled: checked })}
                  ariaLabel={t('开启告警通知推送', 'Enable alert notifications')}
                />
                {dirty && <Badge tone="amber">{t('未保存', 'Unsaved')}</Badge>}
                {cfg.enabled && !credReady && <Badge tone="amber">{t('待填凭据', 'Missing Credentials')}</Badge>}
              </div>
              <p className="mt-0.5 text-xs text-zinc-500">
                {t(
                  '跑完批次或触发连续失败阈值时自动推送告警，编辑期间防定时刷新覆盖（Ctrl+S 快捷保存）。',
                  'Push alerts on batch completion or fail-streak trips. Protected from auto-refresh while editing (Ctrl+S to save).'
                )}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {dirty && (
                <Button variant="secondary" size="sm" disabled={saving} onClick={handleDiscard}>
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>{t('放弃修改', 'Discard')}</span>
                </Button>
              )}
              <Button variant="primary" size="sm" disabled={saving || !dirty} onClick={() => void handleSave()}>
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? t('保存中…', 'Saving...') : t('保存配置', 'Save')}</span>
              </Button>
            </div>
          </div>

          <div className="mt-4 space-y-3.5 text-xs">
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="font-medium text-zinc-700 dark:text-zinc-300">{t('推送通道', 'Channel')}</label>
                <SelectMenu
                  value={cfg.platform}
                  onChange={(platform) => patchCfg({ platform })}
                  className="w-full"
                  options={[
                    { value: 'feishu', label: getPlatformLabel('feishu') },
                    { value: 'wechat_work', label: getPlatformLabel('wechat_work') },
                    { value: 'telegram', label: getPlatformLabel('telegram') },
                    { value: 'discord', label: getPlatformLabel('discord') },
                    { value: 'pushplus', label: getPlatformLabel('pushplus') },
                    { value: 'webhook', label: getPlatformLabel('webhook') },
                  ]}
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-medium text-zinc-700 dark:text-zinc-300">
                  {t('连续失败熔断告警阈值', 'Fail-Streak Alert Threshold')}
                </label>
                <div className="relative">
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={failStreakInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setFailStreakInput(raw);
                      dirtyRef.current = true;
                      setDirty(true);
                      const n = Number.parseInt(raw, 10);
                      if (raw.trim() !== '' && Number.isFinite(n)) {
                        setCfg((prev) => ({ ...prev, fail_streak_alert: Math.max(1, Math.min(100, n)) }));
                      }
                    }}
                    onBlur={() => {
                      const clamped = clampFailStreak(failStreakInput);
                      setFailStreakInput(String(clamped));
                      setCfg((prev) => ({ ...prev, fail_streak_alert: clamped }));
                    }}
                    className="h-9 w-full rounded-lg border border-zinc-200 bg-white pr-8 pl-3 font-mono text-sm tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
                  />
                  <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 font-mono text-[11px] text-zinc-400">
                    {t('次', 'x')}
                  </span>
                </div>
              </div>
            </div>

            {cfg.platform === 'telegram' ? (
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="font-medium text-zinc-700 dark:text-zinc-300">Telegram Bot Token</label>
                    {cfg.telegram_bot_token && (
                      <button
                        type="button"
                        onClick={() => patchCfg({ telegram_bot_token: '' })}
                        className="text-[11px] font-medium text-zinc-400 hover:text-rose-500 cursor-pointer"
                      >
                        {t('清空已保存 Token', 'Clear Token')}
                      </button>
                    )}
                  </div>
                  <input
                    type="password"
                    value={cfg.telegram_bot_token}
                    onChange={(e) => patchCfg({ telegram_bot_token: e.target.value })}
                    placeholder={
                      savedSnapshotRef.current.telegram_bot_token && !cfg.telegram_bot_token
                        ? t('已标记清空（保存后移除）', 'Marked to clear (save to remove)')
                        : '123456:ABC...'
                    }
                    className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 dark:border-zinc-700 dark:bg-zinc-950"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="font-medium text-zinc-700 dark:text-zinc-300">Telegram Chat ID</label>
                  <input
                    value={cfg.telegram_chat_id}
                    onChange={(e) => patchCfg({ telegram_chat_id: e.target.value })}
                    placeholder="-100..."
                    className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 dark:border-zinc-700 dark:bg-zinc-950"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <label className="font-medium text-zinc-700 dark:text-zinc-300">
                  {cfg.platform === 'pushplus'
                    ? t('PushPlus Token 或接口地址', 'PushPlus Token or Endpoint')
                    : 'Webhook URL'}
                </label>
                <input
                  value={cfg.webhook_url}
                  onChange={(e) => patchCfg({ webhook_url: e.target.value })}
                  placeholder={
                    cfg.platform === 'pushplus'
                      ? t('填写 PushPlus Token（自动走 pushplus.plus/send）', 'Enter PushPlus Token (routes via pushplus.plus/send)')
                      : 'https://open.feishu.cn/open-apis/bot/v2/hook/...'
                  }
                  className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 font-mono text-xs dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
            )}

            <ToggleSwitch
              size="sm"
              checked={cfg.notify_on_batch_done}
              onChange={(checked) => patchCfg({ notify_on_batch_done: checked })}
              label={t(
                '批跑结束时自动发送汇总战报（含成功数、耗时与提速建议）',
                'Send summary report on batch completion (success count, timing, tuning hints)'
              )}
            />
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200/80 pt-3 dark:border-zinc-800/80">
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" disabled={testing} onClick={() => void handleTest()}>
                <Send className="h-3.5 w-3.5" />
                <span>
                  {testing
                    ? t('发送中…', 'Sending...')
                    : dirty
                      ? t('保存并发送测试', 'Save & Send Test')
                      : t('发送测试推送', 'Send Test Alert')}
                </span>
              </Button>
              {isMother && (
                <Button variant="secondary" size="sm" disabled={syncing} onClick={() => void handleSyncAll()}>
                  <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                  <span>{syncing ? t('同步中…', 'Syncing...') : t('同步到全部空闲子工程', 'Sync to Idle Projects')}</span>
                </Button>
              )}
            </div>
            <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
              {isMother
                ? t('同步时自动跳过外部运行中子工程', 'Automatically skips running sub-projects')
                : t('支持 Ctrl+S 快捷保存', 'Press Ctrl+S to save')}
            </span>
          </div>
        </Card>

        {/* 实时告警消息模板预览（默认折叠，按需展开） */}
        <Card className="p-3.5">
          <button
            type="button"
            onClick={() => setPreviewOpen((v) => !v)}
            aria-expanded={previewOpen}
            className="flex w-full items-center justify-between gap-2 text-left cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-sky-500" />
              <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                {t('实时推送消息卡片预览', 'Live Alert Message Preview')}
              </h3>
              <Badge tone="blue">{getPlatformLabel(cfg.platform)}</Badge>
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              <span>{previewOpen ? t('收起', 'Hide') : t('展开', 'Expand')}</span>
              <ChevronDown className={cn('h-3.5 w-3.5 transition-transform duration-200', previewOpen && 'rotate-180')} />
            </span>
          </button>
          <Collapsible open={previewOpen}>
            <div className="mt-3 grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
              <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-3 dark:border-emerald-900/50 dark:bg-emerald-950/20">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-emerald-800 dark:text-emerald-300">
                    {t('批跑完成战报', 'Batch Completion Report')}
                  </span>
                  <Badge tone={cfg.notify_on_batch_done ? 'emerald' : 'neutral'}>
                    {cfg.notify_on_batch_done ? t('已开启', 'On') : t('已关闭', 'Off')}
                  </Badge>
                </div>
                <pre className="mt-1.5 whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-zinc-700 dark:text-zinc-300">
                  {t(
                    `[AutoRegister 批跑汇总]\n站点：coarena-register\n成功：18 / 20 (90.0%)\n均耗：14.2s/号 · 新增有效 Key: 18`,
                    `[AutoRegister Batch Summary]\nSite: coarena-register\nSuccess: 18 / 20 (90.0%)\nAvg: 14.2s/acct · New Valid Keys: 18`
                  )}
                </pre>
              </div>
              <div className="rounded-xl border border-rose-200/80 bg-rose-50/50 p-3 dark:border-rose-900/50 dark:bg-rose-950/20">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-rose-800 dark:text-rose-300">
                    {t('连续失败熔断告警', 'Fail-Streak Circuit Alert')}
                  </span>
                  <Badge tone="rose">
                    {t(`连续 ${cfg.fail_streak_alert} 次触发`, `After ${cfg.fail_streak_alert} fails`)}
                  </Badge>
                </div>
                <pre className="mt-1.5 whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-zinc-700 dark:text-zinc-300">
                  {t(
                    `[熔断告警 · 需关注代理/接码]\n站点：target-site\n连续失败：${cfg.fail_streak_alert} 次（HTTP 403 / 无信）\n建议：切换纯净住宅池或调大延迟`,
                    `[Circuit Alert · Check Proxy / Mail]\nSite: target-site\nFail Streak: ${cfg.fail_streak_alert}x (HTTP 403 / No Mail)\nHint: Switch to residential pool or increase delay`
                  )}
                </pre>
              </div>
            </div>
          </Collapsible>
        </Card>
      </div>

      {/* 右侧 2 栏：母港子工程紧凑可搜索清单 / PRO 触发规则与调度联动（满高内滚） */}
      <div className="flex min-h-0 flex-col overflow-hidden lg:col-span-2">
        {isMother ? (
          <Card className="flex min-h-0 flex-1 flex-col overflow-hidden p-4">
            <div className="shrink-0 space-y-2.5 border-b border-zinc-200 pb-3 dark:border-zinc-800">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                    {t('全舰队子工程通知覆盖率', 'Fleet Notification Coverage')}
                  </h3>
                  <p className="mt-0.5 text-[11px] text-zinc-500">
                    {t(
                      `已启用 ${fleetStatus?.enabled_count ?? 0} / ${fleetStatus?.total ?? 0} · 外部运行中工程自动跳过保护`,
                      `Enabled ${fleetStatus?.enabled_count ?? 0} / ${fleetStatus?.total ?? 0} · Running projects skipped`
                    )}
                  </p>
                </div>
                <Badge tone={(fleetStatus?.enabled_count ?? 0) > 0 ? 'emerald' : 'amber'}>
                  {fleetStatus?.enabled_count ?? 0}/{fleetStatus?.total ?? 0}
                </Badge>
              </div>
              <SearchInput
                value={fleetQuery}
                onChange={setFleetQuery}
                placeholder={t('筛选子工程名称或通道…', 'Filter project or channel...')}
                size="sm"
                className="w-full"
              />
            </div>

            {filteredFleetProjects.length === 0 ? (
              <div className="flex min-h-0 flex-1 items-center justify-center text-xs text-zinc-400 dark:text-zinc-500">
                {fleetQuery.trim()
                  ? t('未匹配到符合条件的子工程', 'No matching sub-projects')
                  : t('暂无派生子工程记录', 'No sub-projects found')}
              </div>
            ) : (
              <div className="stream-scroller mt-1.5 min-h-0 flex-1 divide-y divide-zinc-100 overflow-y-auto pr-1 text-xs dark:divide-zinc-800/70">
                {filteredFleetProjects.map((p) => {
                  const statusTone = p.enabled && p.has_webhook ? 'emerald' : p.has_webhook ? 'blue' : 'neutral';
                  const statusLabel =
                    p.enabled && p.has_webhook
                      ? t('已开启', 'Active')
                      : p.has_webhook
                        ? t('已填未启', 'Paused')
                        : t('未配置', 'Unset');
                  const dotCls =
                    p.enabled && p.has_webhook
                      ? 'bg-emerald-500'
                      : p.has_webhook
                        ? 'bg-sky-500'
                        : 'bg-zinc-300 dark:bg-zinc-700';
                  return (
                    <div
                      key={p.project}
                      className="flex h-9 items-center justify-between gap-2 rounded-md px-1.5 transition-colors hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', dotCls)} />
                        <span
                          className="truncate font-mono text-[12px] font-medium text-zinc-900 dark:text-zinc-100"
                          title={p.project}
                        >
                          {p.project}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="max-w-[72px] truncate text-[11px] text-zinc-400 dark:text-zinc-500" title={p.platform}>
                          {p.platform === '未配置' ? '—' : p.platform}
                        </span>
                        {p.running_external && (
                          <Badge tone="amber" className="px-1.5 py-0 text-[10px]">
                            {t('运行中', 'Running')}
                          </Badge>
                        )}
                        <Badge tone={statusTone} className="px-1.5 py-0 text-[10.5px]">
                          {statusLabel}
                        </Badge>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        ) : (
          <Card className="flex min-h-0 flex-1 flex-col overflow-hidden p-4">
            <div className="flex shrink-0 items-center gap-2 border-b border-zinc-200 pb-3 dark:border-zinc-800">
              <ShieldAlert className="h-4 w-4 text-violet-500" />
              <div>
                <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  {t('PRO 无人值守告警联动状态', 'PRO Unattended Alert Sync')}
                </h3>
                <p className="mt-0.5 text-[11px] text-zinc-500">
                  {t('自动对接定时/水位补货调度器与多并发 Worker 池', 'Linked to cron/watermark scheduler and worker pool')}
                </p>
              </div>
            </div>
            <div className="stream-scroller mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1 text-xs">
              {[
                {
                  id: 'channel',
                  label: t('通知通道就绪状态', 'Channel Readiness'),
                  val:
                    cfg.enabled && credReady
                      ? t('已启用且凭据有效', 'Enabled & credentials set')
                      : t('未开启或待补全 Webhook', 'Disabled or missing Webhook'),
                  ok: cfg.enabled && credReady,
                },
                {
                  id: 'batch',
                  label: t('批跑完成汇总战报', 'Batch Completion Report'),
                  val: cfg.notify_on_batch_done ? t('每次任务结束自动推送', 'Auto-send after each run') : t('已关闭', 'Off'),
                  ok: cfg.notify_on_batch_done,
                },
                {
                  id: 'streak',
                  label: t('连续失败自动熔断线', 'Fail-Streak Trigger'),
                  val: t(`连续 ${cfg.fail_streak_alert} 次失败触发即时告警`, `Alert after ${cfg.fail_streak_alert} consecutive fails`),
                  ok: true,
                },
                {
                  id: 'sched',
                  label: t('运行中无人值守调度策略', 'Active Schedules'),
                  val: t(
                    `${fleetStatus?.active_schedules ?? 0} / ${fleetStatus?.total_schedules ?? 0} 条活跃`,
                    `${fleetStatus?.active_schedules ?? 0} / ${fleetStatus?.total_schedules ?? 0} active`
                  ),
                  ok: (fleetStatus?.active_schedules ?? 0) > 0,
                },
              ].map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200/80 bg-zinc-50/70 px-3 py-2.5 dark:border-zinc-800/80 dark:bg-zinc-900/50"
                >
                  <span className="text-zinc-600 dark:text-zinc-400">{r.label}</span>
                  <span className="inline-flex items-center gap-1 font-medium text-zinc-900 dark:text-zinc-100">
                    {r.ok && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />}
                    <span>{r.val}</span>
                  </span>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
