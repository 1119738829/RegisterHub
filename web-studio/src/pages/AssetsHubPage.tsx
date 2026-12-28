import { useCallback, useState } from 'react';
import { KeyRound, Users } from 'lucide-react';
import type { ConsoleMeta, RouteId } from '../types';
import { useI18n } from '../lib/i18n';
import { Badge, HubTabBar, cn } from '../components/UiPrimitives';
import { KeysVaultPage, type AssetStatPill } from './KeysVaultPage';
import { AccountsLedgerPage } from './AccountsLedgerPage';

export type AssetsTab = 'keys' | 'accounts';

export function AssetsHubPage({
  meta,
  density,
  refreshTick,
  activeTab,
  onTabChange,
  initialKeysProject,
  onConsumeKeysProject,
  onNavigate,
}: {
  meta: ConsoleMeta | null;
  density: 'comfortable' | 'compact';
  refreshTick: number;
  activeTab: AssetsTab;
  onTabChange: (t: AssetsTab) => void;
  initialKeysProject?: string;
  onConsumeKeysProject?: () => void;
  onNavigate: (r: RouteId, subTab?: string) => void;
}) {
  const { t } = useI18n();
  const [summaryByTab, setSummaryByTab] = useState<Partial<Record<AssetsTab, AssetStatPill[]>>>({});

  const safeTab: AssetsTab = activeTab === 'accounts' ? 'accounts' : 'keys';
  const summaryPills = summaryByTab[safeTab] || [];

  const handleKeysSummary = useCallback((pills: AssetStatPill[]) => {
    setSummaryByTab((prev) => ({ ...prev, keys: pills }));
  }, []);

  const handleAccountsSummary = useCallback((pills: AssetStatPill[]) => {
    setSummaryByTab((prev) => ({ ...prev, accounts: pills }));
  }, []);

  const tabs: Array<{ id: AssetsTab; label: string; icon: React.ReactNode }> = [
    { id: 'keys', label: t('API Key', 'API Keys'), icon: <KeyRound className="h-3.5 w-3.5" /> },
    { id: 'accounts', label: t('账号台账', 'Accounts'), icon: <Users className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      <HubTabBar
        tabs={tabs}
        activeTab={safeTab}
        onChange={(id) => onTabChange(id as AssetsTab)}
        rightSlot={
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
                  <span className="font-mono tabular-nums font-semibold">{pill.value}</span>
                </button>
              ) : (
                <Badge key={pill.id} tone={pill.tone || 'neutral'} className="font-mono">
                  <span>{pill.label}</span>
                  <span className="tabular-nums font-semibold">{pill.value}</span>
                </Badge>
              )
            )}
          </div>
        }
      />

      <div className="anim-view-in flex min-h-0 flex-1 flex-col overflow-hidden">
        {safeTab === 'keys' && (
          <KeysVaultPage
            meta={meta}
            density={density}
            refreshTick={refreshTick}
            initialProject={initialKeysProject}
            onConsumeInitialProject={onConsumeKeysProject}
            onSummary={handleKeysSummary}
          />
        )}
        {safeTab === 'accounts' && (
          <AccountsLedgerPage
            meta={meta}
            density={density}
            refreshTick={refreshTick}
            onNavigate={onNavigate}
            onSummary={handleAccountsSummary}
          />
        )}
      </div>
    </div>
  );
}
