import { Bell, KeyRound, Sliders } from 'lucide-react';
import { accessLabel, type AccessMode, type VerifiedAccess } from '../lib/consoleAccess';
import { useI18n } from '../lib/i18n';
import type { ConsoleMeta, RouteId } from '../types';
import type { StudioPrefs } from '../lib/theme';
import { HubTabBar } from '../components/UiPrimitives';
import { SettingsPage } from './SettingsPage';
import { ConsoleAccessPage } from './ConsoleAccessPage';
import { NotifyPage } from './NotifyPage';

export type SettingsHubTab = 'config' | 'access' | 'notify';

export function SettingsHubPage({
  meta,
  access,
  onVerified,
  onRecheck,
  prefs,
  onUpdatePrefs,
  onNavigate,
  refreshTick,
  activeTab,
  onTabChange,
}: {
  meta: ConsoleMeta | null;
  access: AccessMode;
  onVerified: (access: VerifiedAccess) => void;
  onRecheck: () => void;
  prefs: StudioPrefs;
  onUpdatePrefs: (patch: Partial<StudioPrefs>) => void;
  onNavigate: (r: RouteId, subTab?: string) => void;
  refreshTick: number;
  activeTab: SettingsHubTab;
  onTabChange: (t: SettingsHubTab) => void;
}) {
  const { t } = useI18n();
  const showNotify = meta?.features.notify !== false;
  const tabs: Array<{ id: SettingsHubTab; label: string; icon: React.ReactNode; show: boolean; hint: string }> = [
    {
      id: 'config',
      label: t('运行与偏好', 'Runtime & Prefs'),
      icon: <Sliders className="h-3.5 w-3.5" />,
      show: true,
      hint: t(
        '读写 config.json 代理 / 邮箱 / 调度与风控参数（界面配色与布局见右上角调色盘）',
        'Configure config.json proxy, mail, scheduling, and rate limits (theme & layout in top-right palette)'
      ),
    },
    {
      id: 'access',
      label: t('访问密码', 'Access'),
      icon: <KeyRound className="h-3.5 w-3.5" />,
      show: Boolean(meta && ['mother', 'pro', 'community'].includes(meta.edition) && !meta.features.demo_mode),
      hint: t('控制台访问密码', 'Console password'),
    },
    {
      id: 'notify',
      label: t('通知告警', 'Notifications'),
      icon: <Bell className="h-3.5 w-3.5" />,
      show: showNotify,
      hint: t(
        '飞书 / 企微 / Telegram / Webhook 批跑汇总与连续失败熔断',
        'Feishu / WeCom / Telegram / Webhook batch summaries and fail-streak alerts'
      ),
    },
  ];

  const visibleTabs = tabs.filter((tabItem) => tabItem.show);
  const safeTab: SettingsHubTab = visibleTabs.some((tabItem) => tabItem.id === activeTab) ? activeTab : 'config';

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      {visibleTabs.length > 1 && (
        <HubTabBar
          tabs={visibleTabs.map(({ id, label, icon }) => ({ id, label, icon }))}
          activeTab={safeTab}
          onChange={(id) => onTabChange(id as SettingsHubTab)}
        />
      )}

      <div className="anim-view-in flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className={safeTab === 'config' ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'}>
          <SettingsPage
            meta={meta}
            accessText={accessLabel(access, t)}
            prefs={prefs}
            onUpdatePrefs={onUpdatePrefs}
            onNavigate={onNavigate}
            refreshTick={refreshTick}
            isActive={safeTab === 'config'}
          />
        </div>
        {safeTab === 'access' && (
          <ConsoleAccessPage
            mode={access}
            canChange={meta?.features.password_change === true}
            onVerified={onVerified}
            onRecheck={onRecheck}
          />
        )}
        {showNotify && (
          <div className={safeTab === 'notify' ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'}>
            <NotifyPage meta={meta} refreshTick={refreshTick} isActive={safeTab === 'notify'} />
          </div>
        )}
      </div>
    </div>
  );
}
