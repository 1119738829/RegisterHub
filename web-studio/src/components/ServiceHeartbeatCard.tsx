import { Activity } from 'lucide-react';
import type { ServicesHealthResponse } from '../types';
import { useI18n } from '../lib/i18n';
import { InstantTooltip, StatusDot, cn } from './UiPrimitives';

function localizeProbeLabel(rawName: string, isEn: boolean, localizeText: (s: string) => string): string {
  const cleaned = rawName.replace(/（.*?）|\(.*?\)/g, '').trim();
  if (!isEn) return cleaned.slice(0, 14);
  if (!/[\u4e00-\u9fff]/.test(cleaned)) return cleaned.slice(0, 20);
  if (/python/i.test(cleaned)) return 'Python Runtime';
  if (/playwright/i.test(cleaned)) return 'Playwright';
  if (/chrome|chromium/i.test(cleaned)) return 'Local Chrome';
  if (cleaned.includes('邮箱')) return 'Mail Service';
  if (cleaned.includes('代理')) return 'Proxy Pool';
  if (cleaned.includes('控制')) return 'Control Plane';
  return localizeText(cleaned).slice(0, 20);
}

export function ServiceHeartbeatCard({
  health,
  collapsed,
  onOpenServices,
}: {
  health: ServicesHealthResponse | null;
  collapsed: boolean;
  onOpenServices: () => void;
}) {
  const { t, isEn, localizeText } = useI18n();
  const coreOk = health?.summary.all_core_ready ?? false;
  const onlineN = health?.summary.online ?? 0;
  const totalN = health?.summary.total ?? 0;

  const pick = (cats: string[]) => {
    const matches = (health?.services || []).filter((s) => cats.includes(s.category));
    return matches.find((s) => s.status !== 'standby') || matches[0];
  };
  const mailSvc = pick(['mail']);
  const proxySvc = pick(['proxy']);
  const selfSvc = pick(['self']);
  const hasCoreTopology = Boolean(mailSvc || proxySvc || selfSvc);

  const displayRows = health
    ? hasCoreTopology
      ? [
          { label: t('邮箱中枢', 'MailHub'), svc: mailSvc },
          { label: t('代理矩阵', 'Proxy Matrix'), svc: proxySvc },
          { label: t('控制平面', 'Control Plane'), svc: selfSvc },
        ]
      : (health.services || []).slice(0, 3).map((svc) => ({
          label: localizeProbeLabel(svc.name, isEn, localizeText) || svc.id,
          svc,
        }))
    : [
        { label: t('核心服务', 'Core Services'), svc: undefined },
        { label: t('网络通道', 'Network'), svc: undefined },
        { label: t('控制平面', 'Control Plane'), svc: undefined },
      ];

  const headerTitle = hasCoreTopology ? t('水电心跳', 'Service Heartbeat') : t('环境探针', 'Env Probes');
  const tipLabel = health
    ? t(`${headerTitle}在线 ${onlineN}/${totalN}`, `${headerTitle} Online ${onlineN}/${totalN}`)
    : t(`${headerTitle}检测中…`, `${headerTitle} checking...`);
  const overallStatus = coreOk ? 'online' : health ? 'degraded' : 'standby';

  return (
    <InstantTooltip label={tipLabel} side="right" disabled={!collapsed} className="w-full">
      <button
        type="button"
        onClick={onOpenServices}
        aria-label={collapsed ? tipLabel : undefined}
        className={cn(
          'w-full overflow-hidden rounded-xl border border-zinc-200/90 bg-zinc-50/80 text-left transition-[background-color,border-color,padding] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-zinc-300 hover:bg-zinc-100/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 dark:border-zinc-800/90 dark:bg-zinc-900/70 dark:hover:border-zinc-700 dark:hover:bg-zinc-800/70 cursor-pointer',
          collapsed ? 'px-0 py-0' : 'p-2'
        )}
      >
        {/* 顶行：收起态居中显示健康圆点，展开态平滑展露标题与在线比 */}
        <div
          className={cn(
            'relative flex items-center transition-[height] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
            collapsed ? 'h-9' : 'h-5'
          )}
        >
          {/* 收起态居中圆点（平滑交叉淡入淡出，零跳变） */}
          <span
            aria-hidden={!collapsed}
            className={cn(
              'pointer-events-none absolute inset-0 flex items-center justify-center transition-[opacity,transform] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
              collapsed ? 'scale-100 opacity-100 delay-75' : 'scale-75 opacity-0 duration-120'
            )}
          >
            <StatusDot status={overallStatus} />
          </span>

          {/* 展开态标题栏 */}
          <div
            aria-hidden={collapsed}
            className={cn(
              'flex w-full min-w-0 items-center justify-between whitespace-nowrap transition-[opacity,transform] ease-[cubic-bezier(0.22,1,0.36,1)]',
              collapsed
                ? 'pointer-events-none -translate-x-1.5 opacity-0 duration-120'
                : 'translate-x-0 opacity-100 duration-220 delay-75'
            )}
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-200">
              <Activity className="h-3.5 w-3.5 text-zinc-500" />
              <span>{headerTitle}</span>
            </div>
            <span className="tabular-nums text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              {health ? t(`${onlineN}/${totalN} 在线`, `${onlineN}/${totalN} online`) : t('检测中…', 'Checking...')}
            </span>
          </div>
        </div>

        {/* 展开明细行：grid-rows 丝滑纵收纵展，彻底告别生硬瞬切 */}
        <div
          aria-hidden={collapsed}
          className={cn(
            'grid transition-[grid-template-rows,opacity,margin] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
            collapsed ? 'mt-0 grid-rows-[0fr] opacity-0' : 'mt-1.5 grid-rows-[1fr] opacity-100'
          )}
        >
          <div className="overflow-hidden">
            <div className="w-full space-y-1 text-[11.5px]">
              {displayRows.map(({ label, svc }, idx) => (
                <div key={svc?.id || `${label}-${idx}`} className="flex items-center justify-between gap-2 whitespace-nowrap">
                  <span className="flex items-center gap-1.5 truncate text-zinc-600 dark:text-zinc-400">
                    <StatusDot status={svc?.status || 'standby'} />
                    <span className="truncate">{label}</span>
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-zinc-500 dark:text-zinc-400">
                    {svc
                      ? svc.status === 'online'
                        ? svc.latency_ms > 0
                          ? `${svc.latency_ms}ms`
                          : 'OK'
                        : svc.status === 'degraded'
                          ? t('降级', 'Degraded')
                          : svc.status === 'standby'
                            ? t('待机', 'Standby')
                            : t('离线', 'Offline')
                      : '—'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </button>
    </InstantTooltip>
  );
}
