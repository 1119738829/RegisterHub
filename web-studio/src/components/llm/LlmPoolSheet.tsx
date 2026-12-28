import { useEffect, useMemo, useState } from 'react';
import { KeyRound, Loader2, RotateCcw, Star } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import type { LlmProfile, LlmProfileHealth } from '../../types';
import { Badge, Button, Drawer, ToggleSwitch, cn, useToast } from '../UiPrimitives';
import { ProviderIcon } from './ProviderIcon';

function isLocalEndpoint(baseUrl?: string): boolean {
  const raw = (baseUrl || '').trim();
  if (!raw) return false;
  try {
    const u = new URL(raw.includes('://') ? raw : `http://${raw}`);
    const host = u.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch {
    return /(?:^|\/\/)(localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(raw);
  }
}

function cooldownText(secs: number): string {
  if (secs <= 0) return '';
  if (secs < 60) return `${Math.ceil(secs)}s`;
  return `${Math.ceil(secs / 60)}min`;
}

function profileHasKey(p: LlmProfile): boolean {
  if ((p.key_count ?? 0) > 0 || (p.key_pool?.length ?? 0) > 0) return true;
  return Boolean(p.has_key ?? p.has_api_key ?? (p.api_key_hint || p.api_key_masked || p.masked_key));
}

export interface LlmPoolSheetProps {
  open: boolean;
  onClose: () => void;
  profiles: LlmProfile[];
  activeId: string;
  poolEnabled: boolean;
  bindFallback: boolean;
  recordBodies: boolean;
  healthMap: Record<string, LlmProfileHealth>;
  onReload: () => Promise<void>;
}

export function LlmPoolSheet({
  open,
  onClose,
  profiles,
  activeId,
  poolEnabled,
  bindFallback,
  recordBodies,
  healthMap,
  onReload,
}: LlmPoolSheetProps) {
  const { push } = useToast();
  const { t } = useI18n();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [recoveringId, setRecoveringId] = useState<string | null>(null);

  const enriched = useMemo(() => {
    const rows = profiles.map((p) => {
      const h: LlmProfileHealth = { ...(healthMap[p.id] || {}), ...(p.health || {}) };
      const isActive = p.id === activeId || Boolean(p.active || p.is_active);
      const isEnabled = p.enabled !== false;
      const excluded = Boolean(p.excluded);
      const hasKey = profileHasKey(p);
      const usable = isEnabled && (hasKey || isLocalEndpoint(p.base_url));
      const cooldown = Math.ceil(
        Number(h.cooldown_secs ?? h.cooldown_remaining_s ?? h.cooldown_s ?? p.cooldown_remaining_s ?? 0)
      );
      const fails = Number(h.fails ?? h.consecutive_failures ?? p.consecutive_failures ?? 0);
      const isTripped = Boolean(
        h.state === 'tripped' || h.circuit_open || p.circuit_open || h.status === 'circuit_open' || cooldown > 0
      );
      const isDegraded = !isTripped && (h.state === 'degraded' || h.status === 'degraded' || fails > 0);
      const state: 'ok' | 'degraded' | 'tripped' = isTripped ? 'tripped' : isDegraded ? 'degraded' : 'ok';
      const totalKeys = p.key_count ?? p.key_pool?.length ?? (hasKey ? 1 : 0);
      const restingKeys = p.key_pool ? p.key_pool.filter((k) => k.state === 'resting').length : 0;
      const healthyKeys = p.healthy_key_count ?? Math.max(0, totalKeys - restingKeys);
      const lastError = h.last_error || p.last_error || '';

      return {
        profile: p,
        isActive,
        isEnabled,
        excluded,
        usable,
        hasKey,
        state,
        cooldown,
        fails,
        totalKeys,
        healthyKeys,
        restingKeys,
        lastError,
      };
    });

    // 与后端 _pick_candidates 对齐：未排除且可用的节点进入轮询链，正常节点优先于熔断兜底，按优先级从高到低（同级默认激活优先起跑）
    return rows.sort((a, b) => {
      const aIn = a.usable && !a.excluded;
      const bIn = b.usable && !b.excluded;
      if (aIn !== bIn) return aIn ? -1 : 1;
      if (aIn && bIn) {
        const aTripped = a.state === 'tripped';
        const bTripped = b.state === 'tripped';
        if (aTripped !== bTripped) return aTripped ? 1 : -1;
        const prioDiff = (b.profile.priority ?? 10) - (a.profile.priority ?? 10);
        if (prioDiff !== 0) return prioDiff;
        if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
        return 0;
      }
      if (a.usable !== b.usable) return a.usable ? -1 : 1;
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      return (b.profile.priority ?? 10) - (a.profile.priority ?? 10);
    });
  }, [profiles, activeId, healthMap]);

  const inChain = useMemo(
    () => enriched.filter((r) => r.usable && !r.excluded),
    [enriched]
  );

  const hasUnhealthy = useMemo(
    () => enriched.some((r) => r.state !== 'ok' || r.restingKeys > 0),
    [enriched]
  );

  // 抽屉打开且存在熔断/冷却节点时，每 10s 自动刷新倒计时
  useEffect(() => {
    if (!open || !hasUnhealthy) return;
    const timer = window.setInterval(() => {
      void onReload();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [open, hasUnhealthy, onReload]);

  const updateConfig = async (
    key: string,
    patch: { pool_enabled?: boolean; bind_fallback?: boolean; record_bodies?: boolean },
    successMsg: string
  ) => {
    if (busyKey) return;
    setBusyKey(key);
    try {
      await apiFetch('/api/llm/pool/config', {
        method: 'POST',
        body: JSON.stringify(patch),
      });
      await onReload();
      push(successMsg, 'success');
    } catch (e) {
      push(e instanceof Error ? e.message : t('更新轮询配置失败', 'Failed to update pool config'), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const recoverNode = async (profileId?: string) => {
    const tag = profileId || '__all__';
    if (recoveringId) return;
    setRecoveringId(tag);
    try {
      await apiFetch('/api/llm/pool/reset', {
        method: 'POST',
        body: JSON.stringify(profileId ? { profile_id: profileId } : {}),
      });
      await onReload();
      push(
        profileId
          ? t('已立即恢复该节点及 Key 冷却状态', 'Recovered node and key cooldowns')
          : t('已恢复全部节点与 Key 冷却状态', 'Recovered all nodes and key cooldowns'),
        'success'
      );
    } catch (e) {
      push(e instanceof Error ? e.message : t('恢复失败', 'Recovery failed'), 'error');
    } finally {
      setRecoveringId(null);
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={t('LLM 轮询 · 故障转移配置', 'LLM Pool & Failover')}
      subtitle={t(
        '节点级自动故障转移、单 Key 冷却恢复与请求报文透视开关。',
        'Automatic node failover, per-key cooldown recovery, and payload recording.'
      )}
      footer={
        <Button variant="secondary" size="sm" onClick={onClose}>
          {t('完成', 'Done')}
        </Button>
      }
    >
      <div className="space-y-4">
        {/* 主开关组 */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200/90 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-900/50">
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">
                {t('启用多模型故障转移轮询', 'Enable Multi-Provider Failover Pool')}
              </div>
              <p className="mt-0.5 text-[11px] leading-4 text-zinc-500 dark:text-zinc-400">
                {t(
                  '当前节点遇欠费 / Key 失效 / 限流 / 5xx 时，自动按顺位切换至下一个可用节点。',
                  'Automatically switches to the next healthy node on quota exhaustion, invalid key, 429, or 5xx.'
                )}
              </p>
            </div>
            <ToggleSwitch
              ariaLabel={t('启用多模型故障转移轮询', 'Enable multi-provider failover pool')}
              checked={poolEnabled}
              disabled={busyKey !== null}
              onChange={(v) =>
                void updateConfig(
                  'pool_enabled',
                  { pool_enabled: v },
                  v
                    ? t('已开启多模型自动故障转移轮询', 'Enabled multi-provider failover pool')
                    : t('已关闭故障转移轮询（仅用激活节点）', 'Disabled failover pool (active node only)')
                )
              }
            />
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200/90 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-900/50">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                {t('指定模型失败时也兜底', 'Fallback on Pinned Model Failure')}{' '}
                <span className="font-mono text-[11px] text-zinc-400">(bind_fallback)</span>
              </div>
              <p className="mt-0.5 text-[11px] leading-4 text-zinc-500 dark:text-zinc-400">
                {t(
                  '开启后，即便会话显式绑定了某个模型，该节点不可用时仍回落至下方轮询链。',
                  'When enabled, even explicitly bound sessions fall back to the chain below if unavailable.'
                )}
              </p>
            </div>
            <ToggleSwitch
              ariaLabel={t('指定模型失败时也兜底', 'Fallback on pinned model failure')}
              checked={bindFallback}
              disabled={busyKey !== null || !poolEnabled}
              onChange={(v) =>
                void updateConfig(
                  'bind_fallback',
                  { bind_fallback: v },
                  v
                    ? t('已开启指定模型失败自动兜底', 'Enabled pinned-model fallback')
                    : t('已关闭指定模型失败兜底', 'Disabled pinned-model fallback')
                )
              }
            />
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200/90 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-900/50">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100">
                {t('记录请求/响应报文', 'Record Request / Response Payloads')}{' '}
                <span className="font-mono text-[11px] text-zinc-400">(record_bodies)</span>
              </div>
              <p className="mt-0.5 text-[11px] leading-4 text-zinc-500 dark:text-zinc-400">
                {t(
                  '自动脱敏密钥并录制完整 JSON 报文，可在「调用日志」分栏透视排查。',
                  'Redacts secrets and logs full JSON payloads for split-pane inspection in Call Logs.'
                )}
              </p>
            </div>
            <ToggleSwitch
              ariaLabel={t('记录请求与响应报文', 'Record request and response bodies')}
              checked={recordBodies}
              disabled={busyKey !== null}
              onChange={(v) =>
                void updateConfig(
                  'record_bodies',
                  { record_bodies: v },
                  v ? t('已开启调用报文录制', 'Enabled payload recording') : t('已关闭调用报文录制', 'Disabled payload recording')
                )
              }
            />
          </div>
        </div>

        {/* 轮询顺位链 */}
        <div className="space-y-2 border-t border-zinc-200/80 pt-3.5 dark:border-zinc-800/80">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                {t('故障转移顺位链', 'Failover Priority Chain')}
              </span>
              <Badge tone={poolEnabled && inChain.length >= 2 ? 'emerald' : 'neutral'} className="font-mono text-[10px]">
                {t(`${inChain.length} 参与`, `${inChain.length} active`)}
              </Badge>
            </div>
            {hasUnhealthy && (
              <Button
                variant="ghost"
                size="sm"
                disabled={recoveringId !== null}
                onClick={() => void recoverNode()}
                className="h-7 px-2 text-xs"
              >
                {recoveringId === '__all__' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" />
                )}
                <span>{t('全部恢复', 'Recover All')}</span>
              </Button>
            )}
          </div>

          {poolEnabled && inChain.length < 2 && (
            <div className="rounded-lg border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-[11px] leading-4.5 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-300">
              {t(
                `当前仅 ${inChain.length} 个可用节点，轮询不会生效——至少需要 2 个已启用、已填 Key（或本地端点）且参与轮询的节点。`,
                `Only ${inChain.length} eligible node(s) — failover requires at least 2 enabled, keyed (or local) pooled nodes.`
              )}
            </div>
          )}

          {enriched.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-200 py-8 text-center text-xs text-zinc-400 dark:border-zinc-800">
              {t('暂无已配置的模型节点', 'No LLM providers configured')}
            </div>
          ) : (
            <div className="space-y-2">
              {enriched.map((row) => {
                const { profile: p, isActive, isEnabled, excluded, usable, state, cooldown, fails, totalKeys, healthyKeys, restingKeys, lastError } = row;
                const orderIdx = usable && !excluded ? inChain.findIndex((x) => x.profile.id === p.id) + 1 : null;
                const muted = !isEnabled || !usable || excluded;
                const needsRecover = state !== 'ok' || restingKeys > 0;

                return (
                  <div
                    key={p.id}
                    className={cn(
                      'rounded-xl border p-2.5 transition-colors',
                      state === 'tripped'
                        ? 'border-rose-300/80 bg-rose-50/40 dark:border-rose-900/70 dark:bg-rose-950/20'
                        : isActive
                          ? 'border-amber-300/80 bg-amber-50/30 dark:border-amber-800/60 dark:bg-amber-950/15'
                          : 'border-zinc-200/90 bg-white dark:border-zinc-800 dark:bg-zinc-900/50',
                      muted && 'opacity-55'
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-zinc-100 font-mono text-[11px] font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                        {orderIdx ?? '—'}
                      </span>
                      <ProviderIcon
                        name={p.name}
                        baseUrl={p.base_url}
                        model={p.model}
                        format={p.format}
                        iconUrl={p.icon_url}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                            {p.name}
                          </span>
                          {isActive && (
                            <Badge tone="amber" className="px-1.5 py-0 text-[10px]">
                              <Star className="h-2.5 w-2.5 fill-current" />
                              <span>{t('激活', 'Active')}</span>
                            </Badge>
                          )}
                          {!isEnabled && <Badge tone="neutral" className="px-1.5 py-0 text-[10px]">{t('已停用', 'Disabled')}</Badge>}
                          {isEnabled && !usable && <Badge tone="neutral" className="px-1.5 py-0 text-[10px]">{t('未填 Key', 'No Key')}</Badge>}
                          {isEnabled && usable && excluded && (
                            <Badge tone="neutral" className="px-1.5 py-0 text-[10px]">{t('不参与轮询', 'Excluded')}</Badge>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10.5px] text-zinc-500 dark:text-zinc-400">
                          <span className="truncate">{p.model}</span>
                          <span>P{p.priority ?? 10}</span>
                          {totalKeys > 1 && (
                            <span
                              className={cn(
                                'inline-flex items-center gap-0.5',
                                restingKeys > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'
                              )}
                            >
                              <KeyRound className="h-2.5 w-2.5" />
                              {healthyKeys}/{totalKeys} Keys
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {state === 'tripped' && (
                          <Badge tone="rose" className="font-mono text-[10px]">
                            {cooldown > 0 ? t(`冷却 ${cooldownText(cooldown)}`, `Rest ${cooldownText(cooldown)}`) : t('冷却中', 'Cooling')}
                          </Badge>
                        )}
                        {state === 'degraded' && (
                          <Badge tone="amber" className="font-mono text-[10px]">
                            {t(`失败 ${fails}次`, `${fails} fails`)}
                          </Badge>
                        )}
                        {needsRecover && (
                          <button
                            type="button"
                            disabled={recoveringId !== null}
                            onClick={() => void recoverNode(p.id)}
                            title={t('立即恢复该节点及全部冷却中的 Key', 'Recover this node and all resting keys')}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 hover:text-zinc-950 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 cursor-pointer"
                          >
                            {recoveringId === p.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RotateCcw className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>

                    {lastError && (
                      <div
                        className="mt-1.5 truncate rounded bg-zinc-100/80 px-2 py-1 font-mono text-[10.5px] text-rose-600 dark:bg-zinc-950/70 dark:text-rose-400"
                        title={lastError}
                      >
                        {lastError}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="rounded-xl border border-dashed border-zinc-200/90 bg-zinc-50/40 p-3 text-[11px] leading-4.5 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/30 dark:text-zinc-400">
            {t(
              '开启轮询池后，候选链按优先级从高到低排布（相同优先级轮流打头，默认激活节点在同级中优先起跑）；标记「不参与轮询」的节点不进入轮询链（仅关闭轮询或显式绑定时生效）。节点熔断或单 Key 冷却期间自动跳过并退至链尾兜底，恢复后无缝切回。',
              'Candidates are ordered by descending priority (equal priorities rotate; the active node leads ties). Excluded nodes stay out of the pool unless explicitly bound. Tripped nodes and resting keys are skipped and moved to the tail until recovered.'
            )}
          </div>
        </div>
      </div>
    </Drawer>
  );
}
