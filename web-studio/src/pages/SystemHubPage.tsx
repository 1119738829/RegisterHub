import { Activity, GitCompare } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import type { ConsoleMeta, RouteId, ServicesHealthResponse } from '../types';
import type { StudioPrefs } from '../lib/theme';
import { Badge, HubTabBar } from '../components/UiPrimitives';
import { ServicesPage } from './ServicesPage';
import { EditionsPage } from './EditionsPage';

export type SystemHubTab = 'health' | 'editions';

export function SystemHubPage({
  meta,
  health,
  onReloadHealth,
  refreshTick,
  activeTab,
  onTabChange,
}: {
  meta: ConsoleMeta | null;
  health: ServicesHealthResponse | null;
  onReloadHealth: (force?: boolean) => Promise<void>;
  prefs?: StudioPrefs;
  onUpdatePrefs?: (patch: Partial<StudioPrefs>) => void;
  onNavigate?: (r: RouteId, subTab?: string) => void;
  refreshTick: number;
  activeTab: SystemHubTab;
  onTabChange: (t: SystemHubTab) => void;
}) {
  const { t } = useI18n();
  const showEditions = Boolean(meta?.features.editions_sync);

  const tabs: Array<{ id: SystemHubTab; label: string; icon: React.ReactNode; show: boolean }> = [
    {
      id: 'health',
      label: t('服务健康', 'Service Health'),
      icon: <Activity className="h-3.5 w-3.5" />,
      show: true,
    },
    {
      id: 'editions',
      label: t('三仓同步', 'Edition Sync'),
      icon: <GitCompare className="h-3.5 w-3.5" />,
      show: showEditions,
    },
  ];

  const visibleTabs = tabs.filter((tabItem) => tabItem.show);
  const safeTab: SystemHubTab = visibleTabs.some((tabItem) => tabItem.id === activeTab) ? activeTab : 'health';
  const summary = health?.summary;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      {visibleTabs.length > 1 && (
        <HubTabBar
          tabs={visibleTabs.map(({ id, label, icon }) => ({ id, label, icon }))}
          activeTab={safeTab}
          onChange={(id) => onTabChange(id as SystemHubTab)}
          rightSlot={
            safeTab === 'health' && summary ? (
              <div className="flex shrink-0 items-center gap-2">
                <Badge tone={summary.all_core_ready ? 'emerald' : 'amber'}>
                  {t('在线', 'Online')} {summary.online}/{summary.total}
                </Badge>
                {health?.checked_at && (
                  <span className="hidden font-mono text-[11px] text-zinc-400 xl:inline">{health.checked_at}</span>
                )}
              </div>
            ) : undefined
          }
        />
      )}

      <div key={safeTab} className="anim-view-in flex min-h-0 flex-1 flex-col overflow-hidden">
        {safeTab === 'health' && (
          <ServicesPage
            meta={meta}
            health={health}
            onReload={onReloadHealth}
            controlledTab="health"
            refreshTick={refreshTick}
          />
        )}
        {safeTab === 'editions' && showEditions && <EditionsPage refreshTick={refreshTick} />}
      </div>
    </div>
  );
}
