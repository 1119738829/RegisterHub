import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Brain, ChevronDown, Loader2, RefreshCw } from 'lucide-react';
import {
  lookupModelReasoningCap,
  resolveReasoningOptionsForUI,
  type ModelReasoningCap,
  type ReasoningLevelKey,
  type SessionReasoningEffort,
} from '../../lib/modelContext';
import { useI18n } from '../../lib/i18n';
import type { LlmProfile } from '../../types';
import { Badge, cn, useOverlayEscape, usePresence } from '../UiPrimitives';

interface AgentReasoningPickerProps {
  profile: LlmProfile;
  modelId: string;
  value: SessionReasoningEffort;
  probing: boolean;
  saving: boolean;
  onChange: (next: SessionReasoningEffort) => void;
  onProbe: (force: boolean) => void;
}

const REASONING_LEVEL_I18N: Record<
  ReasoningLevelKey,
  { shortZh: string; shortEn: string; labelZh: string; labelEn: string; hintZh: string; hintEn: string }
> = {
  off: {
    shortZh: '关',
    shortEn: 'Off',
    labelZh: '关闭思考',
    labelEn: 'Thinking Off',
    hintZh: '不开启额外思考，最快响应',
    hintEn: 'Disable extra thinking for fastest replies',
  },
  on: {
    shortZh: '开',
    shortEn: 'On',
    labelZh: '开启思考',
    labelEn: 'Thinking On',
    hintZh: '启用模型思考过程',
    hintEn: 'Enable model reasoning process',
  },
  minimal: {
    shortZh: '极简',
    shortEn: 'Min',
    labelZh: '极简推理',
    labelEn: 'Minimal Effort',
    hintZh: '几乎零延迟的轻度思考',
    hintEn: 'Near-zero latency light reasoning',
  },
  low: {
    shortZh: '低',
    shortEn: 'Low',
    labelZh: '低强度',
    labelEn: 'Low Effort',
    hintZh: '快速响应，轻度推理',
    hintEn: 'Fast responses with light reasoning',
  },
  medium: {
    shortZh: '中',
    shortEn: 'Med',
    labelZh: '中强度',
    labelEn: 'Medium Effort',
    hintZh: '速度与深度均衡',
    hintEn: 'Balanced speed and depth',
  },
  high: {
    shortZh: '高',
    shortEn: 'High',
    labelZh: '高强度',
    labelEn: 'High Effort',
    hintZh: '深度推理，适合复杂排查',
    hintEn: 'Deep reasoning for complex debugging',
  },
  xhigh: {
    shortZh: '超高',
    shortEn: 'XHigh',
    labelZh: '超高强度',
    labelEn: 'Extra High',
    hintZh: '极深推演，适合疑难攻坚',
    hintEn: 'Very deep analysis for hard problems',
  },
  max: {
    shortZh: '极限',
    shortEn: 'Max',
    labelZh: '极限强度',
    labelEn: 'Max Effort',
    hintZh: '最大思考预算，全力攻坚',
    hintEn: 'Maximum reasoning budget',
  },
};

function capStatusBadge(
  cap: ModelReasoningCap | null,
  probing: boolean,
  t: (zh: string, en: string) => string
): {
  tone: 'emerald' | 'amber' | 'rose' | 'neutral';
  text: string;
} {
  if (probing) return { tone: 'neutral', text: t('正在实测…', 'Probing…') };
  if (!cap) return { tone: 'neutral', text: t('未探测', 'Not probed') };
  if (cap.status === 'unsupported') return { tone: 'rose', text: t('上游拒收', 'Unsupported') };
  if (cap.status === 'verified') {
    if (cap.mode === 'graded') return { tone: 'emerald', text: t('实测分档生效', 'Graded verified') };
    if (cap.mode === 'toggle') return { tone: 'emerald', text: t('实测开关生效', 'Toggle verified') };
    return { tone: 'emerald', text: t('实测支持', 'Verified') };
  }
  return { tone: 'amber', text: cap.mode === 'fixed' ? t('固定思考', 'Always on') : t('接口接收', 'Accepted') };
}

export const AgentReasoningPicker = React.memo(function AgentReasoningPicker({
  profile,
  modelId,
  value,
  probing,
  saving,
  onChange,
  onProbe,
}: AgentReasoningPickerProps) {
  const { t, isEn } = useI18n();
  const effectiveModel = (modelId || profile.model || '').trim();
  const cap = useMemo(
    () => lookupModelReasoningCap(effectiveModel, profile.model_reasoning_caps),
    [effectiveModel, profile.model_reasoning_caps]
  );
  const resolved = useMemo(
    () => resolveReasoningOptionsForUI(effectiveModel, profile.format, cap),
    [effectiveModel, profile.format, cap]
  );

  const [open, setOpen] = useState(false);
  const { mounted, closing } = usePresence(open, 130);
  const [pos, setPos] = useState<{ bottom: number; left: number; ready: boolean }>({
    bottom: 60,
    left: 16,
    ready: false,
  });

  const wrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useOverlayEscape(open, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !wrapRef.current) return;
    const updatePos = () => {
      const rect = wrapRef.current?.getBoundingClientRect();
      if (!rect) return;
      const vw = window.visualViewport?.width ?? window.innerWidth;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const panelW = Math.min(340, vw - 24);
      const maxLeft = Math.max(12, vw - panelW - 12);
      const clampedLeft = Math.max(12, Math.min(rect.left, maxLeft));
      setPos({
        bottom: Math.max(12, vh - rect.top + 6),
        left: clampedLeft,
        ready: true,
      });
    };
    const onScroll = (e: Event) => {
      const target = e.target;
      if (
        target instanceof Node &&
        target !== document &&
        target !== document.documentElement &&
        target !== document.body &&
        wrapRef.current &&
        !target.contains(wrapRef.current)
      ) {
        return;
      }
      updatePos();
    };
    updatePos();
    const vv = window.visualViewport;
    window.addEventListener('resize', updatePos);
    vv?.addEventListener('resize', updatePos);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', updatePos);
      vv?.removeEventListener('resize', updatePos);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  if (!resolved.visible) return null;

  const badge = capStatusBadge(cap, probing, t);
  const isOverridden = Boolean(value);
  const vendorLabel = resolved.spec.vendorLabel === '通用' ? t('通用', 'General') : resolved.spec.vendorLabel;

  const profileDefaultLabel = (() => {
    const profEff = String(profile.reasoning_effort || 'none').toLowerCase();
    const profTm = String(profile.thinking_mode || profile.thinking || 'none').toLowerCase();
    if (profEff !== 'none' && profEff in REASONING_LEVEL_I18N) {
      const m = REASONING_LEVEL_I18N[profEff as ReasoningLevelKey];
      return isEn ? `Prof ${m.shortEn}` : `档案 ${m.shortZh}`;
    }
    if (profTm === 'enabled') return t('档案 开', 'Prof On');
    if (profTm === 'disabled') return t('档案 关', 'Prof Off');
    return t('默认', 'Default');
  })();

  const triggerLabel = (() => {
    if (probing) return t('探测中…', 'Probing…');
    if (resolved.unsupported) return t('无思考档', 'No reasoning');
    if (value) {
      const m = REASONING_LEVEL_I18N[value];
      const shortText = isEn ? m.shortEn : m.shortZh;
      return resolved.controlType === 'toggle'
        ? isEn
          ? `Think ${shortText}`
          : `思考 ${shortText}`
        : isEn
          ? `Effort ${shortText}`
          : `推理 ${shortText}`;
    }
    if (resolved.fixedOnly) return t('固定思考', 'Always on');
    return resolved.controlType === 'toggle'
      ? isEn
        ? `Think ${profileDefaultLabel}`
        : `思考 ${profileDefaultLabel}`
      : isEn
        ? `Effort ${profileDefaultLabel}`
        : `推理 ${profileDefaultLabel}`;
  })();

  const activeHint = (() => {
    if (value) {
      const meta = REASONING_LEVEL_I18N[value];
      return isEn ? `${meta.labelEn} · ${meta.hintEn}` : `${meta.labelZh} · ${meta.hintZh}`;
    }
    return isEn
      ? `Follow profile setting (Current: ${profileDefaultLabel})`
      : `跟随渠道档案配置（当前：${profileDefaultLabel}）`;
  })();

  const handleToggleOpen = () => {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (nextOpen && !cap && !probing) {
      onProbe(false);
    }
  };

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        disabled={saving}
        onClick={handleToggleOpen}
        title={
          cap?.summary
            ? t(
                `${vendorLabel} · ${cap.summary}（点击按会话切换思考强度）`,
                `${vendorLabel} · ${cap.summary} (Click to switch session reasoning effort)`
              )
            : t(
                `${vendorLabel} 思考强度控制（点击按会话调整并自动探测当前渠道支持档位）`,
                `${vendorLabel} reasoning control (Click to adjust per session and probe channel levels)`
              )
        }
        className={cn(
          'inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50',
          resolved.unsupported
            ? 'text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:text-zinc-500 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-300'
            : isOverridden
              ? 'text-[var(--accent-text)] hover:bg-[var(--accent-soft)]/70'
              : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100'
        )}
      >
        {probing || saving ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--accent-text)]" />
        ) : (
          <Brain
            className={cn(
              'h-3 w-3 shrink-0',
              isOverridden
                ? 'text-[var(--accent-text)]'
                : cap?.status === 'verified'
                  ? 'text-emerald-500'
                  : 'text-zinc-400 dark:text-zinc-500'
            )}
          />
        )}
        <span className="hidden max-w-[108px] truncate sm:inline">{triggerLabel}</span>
        {isOverridden && value && (
          <span className="max-w-[44px] truncate text-[10px] sm:hidden">
            {isEn ? REASONING_LEVEL_I18N[value].shortEn : REASONING_LEVEL_I18N[value].shortZh}
          </span>
        )}
        <ChevronDown
          className={cn(
            'hidden h-3 w-3 shrink-0 text-zinc-400 transition-transform duration-150 sm:inline',
            open && 'rotate-180'
          )}
        />
      </button>

      {mounted &&
        createPortal(
          <div
            ref={panelRef}
            data-reasoning-popover="true"
            style={{
              position: 'fixed',
              bottom: pos.bottom,
              left: pos.left,
              width: Math.min(340, typeof window !== 'undefined' ? window.innerWidth - 24 : 340),
              visibility: pos.ready ? 'visible' : 'hidden',
            }}
            className={cn(
              'z-[120] overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-xl backdrop-blur-md',
              closing ? 'anim-pop-out pointer-events-none' : 'anim-pop-up'
            )}
          >
            {/* Header: Vendor + Capability Badge + Re-probe */}
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-3 py-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="shrink-0 rounded bg-[var(--bg-muted)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--text-secondary)]">
                  {vendorLabel}
                </span>
                <Badge tone={badge.tone} className="h-5 px-1.5 py-0 text-[10px]">
                  {badge.text}
                </Badge>
              </div>
              <button
                type="button"
                disabled={probing}
                onClick={() => onProbe(true)}
                title={t(
                  '向当前渠道发送极短探针，实测该模型真实支持的思考档位',
                  'Send a minimal probe to test supported reasoning levels on this channel'
                )}
                className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] disabled:opacity-45 cursor-pointer"
              >
                <RefreshCw className={cn('h-3 w-3', probing && 'animate-spin')} />
                <span>{cap ? t('重测', 'Re-probe') : t('实测', 'Probe')}</span>
              </button>
            </div>

            {/* Body: Codex-style Vendor-Native Segmented Bar */}
            <div className="space-y-2 p-2.5">
              <div
                role="radiogroup"
                aria-label={t('会话思考强度', 'Session reasoning effort')}
                className="flex items-center gap-0.5 rounded-lg bg-[var(--bg-muted)]/85 p-0.5"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={value === ''}
                  onClick={() => {
                    onChange('');
                    setOpen(false);
                  }}
                  className={cn(
                    'flex-1 rounded-md px-1.5 py-1 text-center text-[11px] font-medium transition-all cursor-pointer',
                    value === ''
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs ring-1 ring-[var(--border-hairline)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  )}
                >
                  {t('默认', 'Default')}
                </button>
                {resolved.options.map((opt) => {
                  const active = value === opt.value;
                  const disabled = opt.rejected || resolved.unsupported;
                  const optMeta = REASONING_LEVEL_I18N[opt.value];
                  const optShort = optMeta ? (isEn ? optMeta.shortEn : optMeta.shortZh) : opt.short;
                  const optLabel = optMeta ? (isEn ? optMeta.labelEn : optMeta.labelZh) : opt.label;
                  const optHint = optMeta ? (isEn ? optMeta.hintEn : optMeta.hintZh) : opt.hint;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={disabled}
                      title={
                        disabled
                          ? t(`当前渠道拒收 ${opt.value} 档位`, `Channel rejected "${opt.value}" level`)
                          : `${optLabel} · ${optHint}`
                      }
                      onClick={() => {
                        onChange(opt.value);
                        setOpen(false);
                      }}
                      className={cn(
                        'flex-1 rounded-md px-1.5 py-1 text-center text-[11px] font-medium transition-all',
                        disabled
                          ? 'cursor-not-allowed line-through opacity-35 text-[var(--text-muted)]'
                          : active
                            ? 'cursor-pointer bg-[var(--accent-solid)] text-[var(--accent-fg)] shadow-2xs'
                            : 'cursor-pointer text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]/70 hover:text-[var(--text-primary)]'
                      )}
                    >
                      {optShort}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-2 px-0.5 text-[10.5px] text-[var(--text-secondary)]">
                <span className="min-w-0 truncate">{activeHint}</span>
                <span className="shrink-0 text-[10px] text-[var(--text-muted)]">{t('下轮即刻生效', 'Applies next turn')}</span>
              </div>

              {cap?.summary && (
                <div
                  className={cn(
                    'rounded-lg px-2 py-1.5 text-[10.5px] leading-relaxed',
                    cap.status === 'verified'
                      ? 'bg-emerald-500/8 text-emerald-700 dark:text-emerald-300'
                      : cap.status === 'unsupported'
                        ? 'bg-rose-500/8 text-rose-700 dark:text-rose-300'
                        : 'bg-amber-500/8 text-amber-700 dark:text-amber-300'
                  )}
                >
                  {cap.summary}
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
});
