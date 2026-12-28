import { useCallback, useEffect, useState } from 'react';
import { Database, Mail } from 'lucide-react';
import type { ConsoleMeta } from '../types';
import { useI18n } from '../lib/i18n';
import { Badge, HubTabBar, cn } from '../components/UiPrimitives';
import type { AssetStatPill } from './KeysVaultPage';
import { BuiltinMailPage } from './BuiltinMailPage';
import { MaterialsPage } from './MaterialsPage';

export type MailHubTab = 'builtin' | 'materials';

export function MailHubPage({
  meta,
  density,
  refreshTick,
  activeTab,
  onTabChange,
}: {
  meta: ConsoleMeta | null;
  density: 'comfortable' | 'compact';
  refreshTick: number;
  activeTab: MailHubTab;
  onTabChange: (t: MailHubTab) => void;
}) {
  const { t } = useI18n();
  const [summaryPills, setSummaryPills] = useState<AssetStatPill[]>([]);

  const showBuiltin = meta?.features.builtin_mail !== false;
  const showMaterials = Boolean(meta?.features.materials);

  const safeTab: MailHubTab =
    activeTab === 'materials' && showMaterials
      ? 'materials'
      : showBuiltin
        ? 'builtin'
        : showMaterials
          ? 'materials'
          : 'builtin';

  useEffect(() => {
    setSummaryPills([]);
  }, [safeTab]);

  const handleSummary = useCallback((pills: AssetStatPill[]) => {
    setSummaryPills(pills);
  }, []);

  const tabs: Array<{ id: MailHubTab; label: string; icon: React.ReactNode; show: boolean }> = [
    { id: 'builtin', label: t('内置邮箱池', 'Built-in Mail'), icon: <Mail className="h-3.5 w-3.5" />, show: showBuiltin },
    { id: 'materials', label: t('原料总仓 (MailHub)', 'MailHub Warehouse'), icon: <Database className="h-3.5 w-3.5" />, show: showMaterials },
  ];

  const visibleTabs = tabs.filter((t) => t.show);

  const summarySlot = (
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
  );

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      {visibleTabs.length > 1 ? (
        <HubTabBar
          tabs={visibleTabs.map(({ id, label, icon }) => ({ id, label, icon }))}
          activeTab={safeTab}
          onChange={(id) => onTabChange(id as MailHubTab)}
          rightSlot={summarySlot}
        />
      ) : summaryPills.length > 0 ? (
        <div className="flex shrink-0 items-center justify-end">
          {summarySlot}
        </div>
      ) : null}

      <div className="anim-view-in flex min-h-0 flex-1 flex-col overflow-hidden">
        {safeTab === 'builtin' && <BuiltinMailPage refreshTick={refreshTick} onSummary={handleSummary} />}
        {safeTab === 'materials' && showMaterials && (
          <MaterialsPage density={density} refreshTick={refreshTick} onSummary={handleSummary} />
        )}
      </div>
    </div>
  );
}
