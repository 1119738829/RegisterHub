import type { RouteId } from '../types';
import { LlmUsagePanel } from '../components/llm/LlmUsagePanel';

export function TokenUsagePage({
  refreshTick,
  onNavigate,
  onInspectLogs,
}: {
  refreshTick: number;
  onNavigate?: (route: RouteId, subTab?: string) => void;
  onInspectLogs?: (query: string) => void;
}) {
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden">
      <LlmUsagePanel
        refreshTick={refreshTick}
        onNavigate={onNavigate}
        onInspectLogs={onInspectLogs}
      />
    </div>
  );
}
