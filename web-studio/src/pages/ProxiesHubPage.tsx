import { useCallback, useEffect, useState } from 'react';
import { Award, Globe, Network } from 'lucide-react';
import type { ConsoleMeta, ServicesHealthResponse } from '../types';
import { useI18n } from '../lib/i18n';
import { Badge, HubTabBar, cn } from '../components/UiPrimitives';
import type { AssetStatPill } from './KeysVaultPage';
import { ServicesPage } from './ServicesPage';
import { BuiltinProxiesPage } from './BuiltinProxiesPage';

export type ProxiesHubTab = 'builtin' | 'nodes' | 'history';

export function ProxiesHubPage({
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
  refreshTick: number;
  activeTab: ProxiesHubTab;
  onTabChange: (t: ProxiesHubTab) => void;
}) {
  const { t } = useI18n();
  const [summaryPills, setSummaryPills] = useState<AssetStatPill[]>([]);

  const isCommunity = meta?.edition === 'community';
  const showBuiltinProxies = meta?.features.builtin_proxies !== false;
  const showHistory = meta?.edition === 'mother';
  const safeTab: ProxiesHubTab =
    (activeTab === 'history' && !showHistory) || (activeTab === 'builtin' && !showBuiltinProxies)
      ? 'nodes'
      : activeTab;

  useEffect(() => {
    setSummaryPills([]);
  }, [safeTab]);

  const handleSummary = useCallback((pills: AssetStatPill[]) => {
    setSummaryPills(pills);
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      <HubTabBar
        tabs={[
          ...(showBuiltinProxies
            ? [{ id: 'builtin', label: t('内置代理池', 'Built-in Proxies'), icon: <Globe className="h-3.5 w-3.5" /> }]
            : []),
          { id: 'nodes', label: isCommunity ? t('IP 纯净度打分', 'IP Purity') : t('节点池与打分', 'Nodes & Purity'), icon: <Network className="h-3.5 w-3.5" /> },
          ...(showHistory
            ? [{ id: 'history', label: t('历史战绩积分榜', 'IP Leaderboard'), icon: <Award className="h-3.5 w-3.5" /> }]
            : []),
        ]}
        activeTab={safeTab}
        onChange={(id) => onTabChange(id as ProxiesHubTab)}
        rightSlot={
          summaryPills.length > 0 ? (
            <div className="flex shrink-0 items-center gap-1.5">
              {summaryPills.map((pill) =>
                pill.onClick ? (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={pill.onClick}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer',
                      pill.active
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                    )}
                  >
                    <span>{pill.label}</span>
                    {pill.value !== '' && <span className="font-mono tabular-nums font-semibold">{pill.value}</span>}
                  </button>
                ) : (
                  <Badge key={pill.id} tone={pill.tone || 'neutral'} className="font-mono">
                    <span>{pill.label}</span>
                    {pill.value !== '' && <span className="tabular-nums font-semibold">{pill.value}</span>}
                  </Badge>
                )
              )}
            </div>
          ) : undefined
        }
      />

      <div className="anim-view-in flex min-h-0 flex-1 flex-col overflow-hidden">
        {safeTab === 'builtin' ? (
          <BuiltinProxiesPage meta={meta} refreshTick={refreshTick} onSummary={handleSummary} />
        ) : (
          <ServicesPage
            meta={meta}
            health={health}
            onReload={onReloadHealth}
            controlledTab={safeTab === 'history' ? 'history' : 'proxies'}
            onSwitchProxiesTab={onTabChange}
            onSummary={handleSummary}
            refreshTick={refreshTick}
          />
        )}
      </div>
    </div>
  );
}
