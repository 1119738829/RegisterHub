import { useEffect, useMemo, useState } from 'react';
import { Loader2, RotateCcw, Save, ShieldAlert } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useSaveShortcut } from '../../lib/hooks';
import { useI18n } from '../../lib/i18n';
import type { LlmRetryPolicy } from '../../types';
import { Badge, Button, Card, ToggleSwitch, cn, useToast } from '../UiPrimitives';

function humanMs(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${Number((ms / 1000).toFixed(2))}s`;
  return `${Number((ms / 60_000).toFixed(2))}min`;
}

function humanSecs(secs?: number): string {
  if (secs === undefined || !Number.isFinite(secs) || secs <= 0) return '';
  if (secs < 60) return `${Math.round(secs)}s`;
  return `${Number((secs / 60).toFixed(1))}min`;
}

export function normalizeRetryPolicy(raw?: LlmRetryPolicy | null): LlmRetryPolicy {
  if (!raw || typeof raw !== 'object') return {};
  const out: LlmRetryPolicy = {};
  if (raw.connect && typeof raw.connect === 'object') {
    const c: NonNullable<LlmRetryPolicy['connect']> = {};
    if (typeof raw.connect.max_retries === 'number' && Number.isFinite(raw.connect.max_retries)) c.max_retries = raw.connect.max_retries;
    if (typeof raw.connect.backoff_ms === 'number' && Number.isFinite(raw.connect.backoff_ms)) c.backoff_ms = raw.connect.backoff_ms;
    if (typeof raw.connect.max_backoff_ms === 'number' && Number.isFinite(raw.connect.max_backoff_ms)) c.max_backoff_ms = raw.connect.max_backoff_ms;
    if (Object.keys(c).length > 0) out.connect = c;
  }
  if (raw.empty && typeof raw.empty === 'object') {
    const e: NonNullable<LlmRetryPolicy['empty']> = {};
    if (typeof raw.empty.max_retries === 'number' && Number.isFinite(raw.empty.max_retries)) e.max_retries = raw.empty.max_retries;
    if (typeof raw.empty.backoff_ms === 'number' && Number.isFinite(raw.empty.backoff_ms)) e.backoff_ms = raw.empty.backoff_ms;
    if (Object.keys(e).length > 0) out.empty = e;
  }
  if (raw.stream && typeof raw.stream === 'object') {
    const s: NonNullable<LlmRetryPolicy['stream']> = {};
    if (typeof raw.stream.pre_token_retries === 'number' && Number.isFinite(raw.stream.pre_token_retries)) s.pre_token_retries = raw.stream.pre_token_retries;
    if (typeof raw.stream.backoff_ms === 'number' && Number.isFinite(raw.stream.backoff_ms)) s.backoff_ms = raw.stream.backoff_ms;
    if (typeof raw.stream.retry_single_only === 'boolean') s.retry_single_only = raw.stream.retry_single_only;
    if (Object.keys(s).length > 0) out.stream = s;
  }
  if (raw.breaker && typeof raw.breaker === 'object') {
    const b: NonNullable<LlmRetryPolicy['breaker']> = {};
    if (typeof raw.breaker.hard_cooldown_s === 'number' && Number.isFinite(raw.breaker.hard_cooldown_s)) b.hard_cooldown_s = raw.breaker.hard_cooldown_s;
    if (typeof raw.breaker.soft_threshold === 'number' && Number.isFinite(raw.breaker.soft_threshold)) b.soft_threshold = raw.breaker.soft_threshold;
    if (Array.isArray(raw.breaker.soft_ladder_s) && raw.breaker.soft_ladder_s.length > 0) {
      b.soft_ladder_s = raw.breaker.soft_ladder_s.filter((n) => typeof n === 'number' && Number.isFinite(n) && n > 0);
    }
    if (typeof raw.breaker.key_rest_429_s === 'number' && Number.isFinite(raw.breaker.key_rest_429_s)) b.key_rest_429_s = raw.breaker.key_rest_429_s;
    if (typeof raw.breaker.key_rest_hard_s === 'number' && Number.isFinite(raw.breaker.key_rest_hard_s)) b.key_rest_hard_s = raw.breaker.key_rest_hard_s;
    if (Object.keys(b).length > 0) out.breaker = b;
  }
  return out;
}

export const GLOBAL_RETRY_DEFAULTS: {
  connect: { max_retries: number; backoff_ms: number; max_backoff_ms: number };
  empty: { max_retries: number; backoff_ms: number };
  stream: { pre_token_retries: number; backoff_ms: number; retry_single_only: boolean };
  breaker: {
    hard_cooldown_s: number;
    soft_threshold: number;
    soft_ladder_s: number[];
    key_rest_429_s: number;
    key_rest_hard_s: number;
  };
} = {
  connect: { max_retries: 1, backoff_ms: 500, max_backoff_ms: 5000 },
  empty: { max_retries: 2, backoff_ms: 500 },
  stream: { pre_token_retries: 2, backoff_ms: 500, retry_single_only: true },
  breaker: {
    hard_cooldown_s: 300,
    soft_threshold: 3,
    soft_ladder_s: [60, 300, 1800],
    key_rest_429_s: 60,
    key_rest_hard_s: 300,
  },
};

function resolveGlobalRetryPayload(draft: LlmRetryPolicy): LlmRetryPolicy {
  const n = normalizeRetryPolicy(draft);
  return {
    connect: {
      max_retries: n.connect?.max_retries ?? GLOBAL_RETRY_DEFAULTS.connect.max_retries,
      backoff_ms: n.connect?.backoff_ms ?? GLOBAL_RETRY_DEFAULTS.connect.backoff_ms,
      max_backoff_ms: n.connect?.max_backoff_ms ?? GLOBAL_RETRY_DEFAULTS.connect.max_backoff_ms,
    },
    empty: {
      max_retries: n.empty?.max_retries ?? GLOBAL_RETRY_DEFAULTS.empty.max_retries,
      backoff_ms: n.empty?.backoff_ms ?? GLOBAL_RETRY_DEFAULTS.empty.backoff_ms,
    },
    stream: {
      pre_token_retries: n.stream?.pre_token_retries ?? GLOBAL_RETRY_DEFAULTS.stream.pre_token_retries,
      backoff_ms: n.stream?.backoff_ms ?? GLOBAL_RETRY_DEFAULTS.stream.backoff_ms,
      retry_single_only: n.stream?.retry_single_only ?? GLOBAL_RETRY_DEFAULTS.stream.retry_single_only,
    },
    breaker: {
      hard_cooldown_s: n.breaker?.hard_cooldown_s ?? GLOBAL_RETRY_DEFAULTS.breaker.hard_cooldown_s,
      soft_threshold: n.breaker?.soft_threshold ?? GLOBAL_RETRY_DEFAULTS.breaker.soft_threshold,
      soft_ladder_s:
        n.breaker?.soft_ladder_s && n.breaker.soft_ladder_s.length > 0
          ? n.breaker.soft_ladder_s
          : [...GLOBAL_RETRY_DEFAULTS.breaker.soft_ladder_s],
      key_rest_429_s: n.breaker?.key_rest_429_s ?? GLOBAL_RETRY_DEFAULTS.breaker.key_rest_429_s,
      key_rest_hard_s: n.breaker?.key_rest_hard_s ?? GLOBAL_RETRY_DEFAULTS.breaker.key_rest_hard_s,
    },
  };
}

export function countRetryOverrides(policy?: LlmRetryPolicy | null): number {
  const n = normalizeRetryPolicy(policy);
  let count = 0;
  if (n.connect) count += Object.keys(n.connect).length;
  if (n.empty) count += Object.keys(n.empty).length;
  if (n.stream) count += Object.keys(n.stream).length;
  return count;
}

/** 受控数字输入：支持清空（undefined = 跟随默认）与显式 0（关闭该层重试），保留编辑中间态。 */
function OptionalNumInput({
  id,
  value,
  onChange,
  placeholder,
  min = 0,
  max,
  className,
}: {
  id: string;
  value?: number;
  onChange: (next: number | undefined) => void;
  placeholder: string;
  min?: number;
  max?: number;
  className?: string;
}) {
  const [text, setText] = useState(value === undefined ? '' : String(value));

  useEffect(() => {
    const incoming = value === undefined ? '' : String(value);
    setText((cur) => {
      if (cur.trim() === '' && value === undefined) return cur;
      const parsed = Number(cur);
      if (cur.trim() !== '' && Number.isFinite(parsed) && parsed === value) return cur;
      return incoming;
    });
  }, [value]);

  return (
    <input
      id={id}
      type="number"
      min={min}
      max={max}
      value={text}
      placeholder={placeholder}
      onChange={(e) => {
        const raw = e.target.value;
        setText(raw);
        if (raw.trim() === '') {
          onChange(undefined);
          return;
        }
        const n = Number(raw);
        if (Number.isFinite(n)) {
          let clamped = Math.trunc(n);
          if (clamped < min) clamped = min;
          if (max !== undefined && clamped > max) clamped = max;
          onChange(clamped);
        }
      }}
      className={cn(
        'h-8 w-24 rounded-lg border border-zinc-200 bg-white px-2.5 font-mono text-xs tabular-nums text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-600',
        className
      )}
    />
  );
}

/* ---------- Compact Per-Profile 3-Layer Retry Override (inside LlmProfileSheet) ---------- */

export function ProfileRetryOverrideFields({
  value,
  onChange,
}: {
  value?: LlmRetryPolicy | null;
  onChange: (next: LlmRetryPolicy | null) => void;
}) {
  const { t } = useI18n();
  const cur = useMemo(() => normalizeRetryPolicy(value), [value]);
  const overrideCount = useMemo(() => countRetryOverrides(cur), [cur]);

  const patchLayer = <K extends 'connect' | 'empty' | 'stream'>(
    layer: K,
    patch: Partial<NonNullable<LlmRetryPolicy[K]>>
  ) => {
    const merged: Record<string, unknown> = { ...(cur[layer] || {}), ...patch };
    for (const k of Object.keys(merged)) {
      if (merged[k] === undefined) delete merged[k];
    }
    const next: LlmRetryPolicy = { ...cur };
    if (Object.keys(merged).length === 0) {
      delete next[layer];
    } else {
      next[layer] = merged as NonNullable<LlmRetryPolicy[K]>;
    }
    onChange(Object.keys(next).length > 0 ? next : null);
  };

  return (
    <div className="space-y-3 rounded-xl border border-zinc-200/85 bg-zinc-50/50 p-3 dark:border-zinc-800 dark:bg-zinc-950/40">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
            <span>{t('单节点 3 层重试覆盖', 'Per-Node 3-Layer Retry Overrides')}</span>
            <Badge tone={overrideCount > 0 ? 'blue' : 'neutral'} className="font-mono text-[10px]">
              {overrideCount > 0 ? t(`已覆盖 ${overrideCount} 项`, `${overrideCount} overridden`) : t('跟随全局', 'Inherit Global')}
            </Badge>
          </div>
          <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            {t(
              '留空 = 跟随全局默认；填 0 = 关闭该层重试。熔断与单 Key 冷却仅在全局策略配置。',
              'Blank = inherit global default; 0 = disable layer. Breaker and key cooldowns are global only.'
            )}
          </p>
        </div>
        {overrideCount > 0 && (
          <Button variant="ghost" size="sm" onClick={() => onChange(null)} className="h-7 px-2 text-[11px]">
            <RotateCcw className="h-3 w-3" />
            <span>{t('清空覆盖', 'Clear')}</span>
          </Button>
        )}
      </div>

      {/* 1. 建连重试 */}
      <div className="space-y-1.5 border-t border-zinc-200/70 pt-2.5 dark:border-zinc-800/80">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[11.5px] font-medium text-zinc-800 dark:text-zinc-200">{t('建连重试', 'Connect Retry')}</span>
          <span className="text-[10.5px] text-zinc-400">{t('超时 / 408 / 429 / 5xx', 'Timeout / 408 / 429 / 5xx')}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <label htmlFor="pf-connect-r" className="text-[11px] text-zinc-500 dark:text-zinc-400">
            {t('次数', 'Retries')}
          </label>
          <OptionalNumInput
            id="pf-connect-r"
            value={cur.connect?.max_retries}
            placeholder={t('默认 1', 'Default 1')}
            min={0}
            max={5}
            className="w-20"
            onChange={(n) => patchLayer('connect', { max_retries: n })}
          />
          <label htmlFor="pf-connect-ms" className="text-[11px] text-zinc-500 dark:text-zinc-400">
            {t('退避 ms', 'Backoff ms')}
          </label>
          <OptionalNumInput
            id="pf-connect-ms"
            value={cur.connect?.backoff_ms}
            placeholder={t('默认 500', 'Default 500')}
            min={0}
            max={30000}
            className="w-24"
            onChange={(n) => patchLayer('connect', { backoff_ms: n })}
          />
          <label htmlFor="pf-connect-max" className="text-[11px] text-zinc-500 dark:text-zinc-400">
            {t('封顶 ms', 'Max ms')}
          </label>
          <OptionalNumInput
            id="pf-connect-max"
            value={cur.connect?.max_backoff_ms}
            placeholder={t('默认 5000', 'Default 5000')}
            min={0}
            max={60000}
            className="w-24"
            onChange={(n) => patchLayer('connect', { max_backoff_ms: n })}
          />
        </div>
      </div>

      {/* 2. 空响应重试 */}
      <div className="space-y-1.5 border-t border-zinc-200/70 pt-2.5 dark:border-zinc-800/80">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[11.5px] font-medium text-zinc-800 dark:text-zinc-200">{t('空响应重试', 'Empty Response Retry')}</span>
          <span className="text-[10.5px] text-zinc-400">{t('HTTP 200 但零内容输出', 'HTTP 200 with empty output')}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <label htmlFor="pf-empty-r" className="text-[11px] text-zinc-500 dark:text-zinc-400">
            {t('次数', 'Retries')}
          </label>
          <OptionalNumInput
            id="pf-empty-r"
            value={cur.empty?.max_retries}
            placeholder={t('默认 2', 'Default 2')}
            min={0}
            max={3}
            className="w-20"
            onChange={(n) => patchLayer('empty', { max_retries: n })}
          />
          <label htmlFor="pf-empty-ms" className="text-[11px] text-zinc-500 dark:text-zinc-400">
            {t('间隔 ms', 'Delay ms')}
          </label>
          <OptionalNumInput
            id="pf-empty-ms"
            value={cur.empty?.backoff_ms}
            placeholder={t('默认 500', 'Default 500')}
            min={0}
            max={10000}
            className="w-24"
            onChange={(n) => patchLayer('empty', { backoff_ms: n })}
          />
        </div>
      </div>

      {/* 3. 首字前安全窗口重试 */}
      <div className="space-y-1.5 border-t border-zinc-200/70 pt-2.5 dark:border-zinc-800/80">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[11.5px] font-medium text-zinc-800 dark:text-zinc-200">
            {t('首字前安全窗口重试', 'Pre-First-Token Retry')}
          </span>
          <span className="text-[10.5px] text-zinc-400">{t('SSE 建流后、首字前断流', 'SSE drop before first token')}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <label htmlFor="pf-stream-r" className="text-[11px] text-zinc-500 dark:text-zinc-400">
            {t('次数', 'Retries')}
          </label>
          <OptionalNumInput
            id="pf-stream-r"
            value={cur.stream?.pre_token_retries}
            placeholder={t('默认 2', 'Default 2')}
            min={0}
            max={3}
            className="w-20"
            onChange={(n) => patchLayer('stream', { pre_token_retries: n })}
          />
          <label htmlFor="pf-stream-ms" className="text-[11px] text-zinc-500 dark:text-zinc-400">
            {t('间隔 ms', 'Delay ms')}
          </label>
          <OptionalNumInput
            id="pf-stream-ms"
            value={cur.stream?.backoff_ms}
            placeholder={t('默认 500', 'Default 500')}
            min={0}
            max={10000}
            className="w-24"
            onChange={(n) => patchLayer('stream', { backoff_ms: n })}
          />
        </div>
      </div>
    </div>
  );
}

/* ---------- Full Global 4-Layer Retry & Backoff Panel (2x2 Grid) ---------- */

export function LlmRetryPanel({
  policy,
  onSaved,
  shortcutEnabled = true,
}: {
  policy?: LlmRetryPolicy | null;
  onSaved: (saved?: LlmRetryPolicy) => Promise<void> | void;
  shortcutEnabled?: boolean;
}) {
  const { push } = useToast();
  const { t } = useI18n();
  const [draft, setDraft] = useState<LlmRetryPolicy>(() => normalizeRetryPolicy(policy));
  const [ladderText, setLadderText] = useState<string>(() =>
    policy?.breaker?.soft_ladder_s?.length ? policy.breaker.soft_ladder_s.join(', ') : ''
  );
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!dirty) {
      const norm = normalizeRetryPolicy(policy);
      setDraft(norm);
      setLadderText(norm.breaker?.soft_ladder_s?.length ? norm.breaker.soft_ladder_s.join(', ') : '');
    }
  }, [policy, dirty]);

  const patchSection = <K extends keyof LlmRetryPolicy>(
    section: K,
    patch: Partial<NonNullable<LlmRetryPolicy[K]>>
  ) => {
    setDirty(true);
    setDraft((prev) => {
      const merged: Record<string, unknown> = { ...(prev[section] || {}), ...patch };
      for (const key of Object.keys(merged)) {
        if (merged[key] === undefined) delete merged[key];
      }
      const next: LlmRetryPolicy = { ...prev };
      if (Object.keys(merged).length === 0) {
        delete next[section];
      } else {
        next[section] = merged as NonNullable<LlmRetryPolicy[K]>;
      }
      return next;
    });
  };

  const [ladderError, setLadderError] = useState('');

  const handleLadderChange = (raw: string) => {
    setLadderText(raw);
    setDirty(true);
    const trimmed = raw.trim();
    if (!trimmed) {
      setLadderError('');
      patchSection('breaker', { soft_ladder_s: undefined });
      return;
    }
    const tokens = trimmed.split(/[,，\s]+/).filter(Boolean);
    const invalidTokens = tokens.filter((s) => {
      const n = Number(s);
      return !Number.isFinite(n) || n <= 0;
    });
    if (invalidTokens.length > 0) {
      setLadderError(
        t(
          `阶梯冷却秒数仅支持正整数（无效项：${invalidTokens.slice(0, 2).join(', ')}）`,
          `Cooldown ladder accepts positive integers only (invalid: ${invalidTokens.slice(0, 2).join(', ')})`
        )
      );
      return;
    }
    setLadderError('');
    const nums = tokens
      .map((s) => Math.trunc(Number(s)))
      .slice(0, 6)
      .map((n) => Math.max(5, Math.min(86400, n)));
    if (nums.length > 0) {
      patchSection('breaker', { soft_ladder_s: nums });
    }
  };

  const handleSave = async () => {
    if (saving) return;
    if (ladderError) {
      push(ladderError, 'error');
      return;
    }
    setSaving(true);
    try {
      const resolved = resolveGlobalRetryPayload(draft);
      const res = await apiFetch<{ ok?: boolean; retry_policy?: LlmRetryPolicy }>('/api/llm/pool/config', {
        method: 'POST',
        body: JSON.stringify({ retry_policy: resolved }),
      });
      const saved = normalizeRetryPolicy(res?.retry_policy ?? resolved);
      setDraft(saved);
      setLadderText(saved.breaker?.soft_ladder_s?.length ? saved.breaker.soft_ladder_s.join(', ') : '');
      setDirty(false);
      push(t('全局重试与退避策略已保存，即时生效', 'Global retry & backoff policy saved'), 'success');
      await onSaved(saved);
    } catch (e) {
      push(e instanceof Error ? e.message : t('保存重试策略失败', 'Failed to save retry policy'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefaults = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ ok?: boolean; retry_policy?: LlmRetryPolicy }>('/api/llm/pool/config', {
        method: 'POST',
        body: JSON.stringify({ reset_retry_policy: true, retry_policy: {} }),
      });
      const saved = normalizeRetryPolicy(res?.retry_policy ?? {});
      setDraft(saved);
      setLadderText(saved.breaker?.soft_ladder_s?.length ? saved.breaker.soft_ladder_s.join(', ') : '');
      setLadderError('');
      setDirty(false);
      push(t('已恢复内置默认重试与退避策略', 'Restored default retry & backoff policy'), 'success');
      await onSaved(saved);
    } catch (e) {
      push(e instanceof Error ? e.message : t('恢复默认策略失败', 'Failed to reset policy'), 'error');
    } finally {
      setSaving(false);
    }
  };

  useSaveShortcut(() => {
    void handleSave();
  }, shortcutEnabled && dirty && !saving);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      {/* 顶部策略说明与保存条 */}
      <Card className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5">
        <div className="flex min-w-0 flex-1 items-start gap-2 text-xs leading-5 text-zinc-600 dark:text-zinc-400">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500 dark:text-zinc-400" />
          <span className="leading-5">
            {t('四层由内到外：', '4 layers inside-out: ')}
            <strong className="font-medium text-zinc-900 dark:text-zinc-100">
              {t(
                '建连 ➔ 空响应 ➔ 首字前窗口 ➔ 熔断与单 Key 冷却',
                'Connect -> Empty -> Pre-Token -> Breaker & Key Rest'
              )}
            </strong>
            {t(
              '（留空=默认，0=关闭；前 3 层可单节点覆盖）',
              ' (blank = default, 0 = off; first 3 layers can be overridden per node)'
            )}
          </span>
          {dirty && <Badge tone="amber" className="shrink-0">{t('未保存', 'Unsaved')}</Badge>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button variant="secondary" size="sm" disabled={saving} onClick={() => void handleResetDefaults()}>
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{t('恢复默认', 'Reset Defaults')}</span>
          </Button>
          <Button variant="primary" size="sm" disabled={saving} onClick={() => void handleSave()}>
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            <span>{t('保存策略', 'Save Policy')}</span>
          </Button>
        </div>
      </Card>

      {/* 2x2 清晰四层策略卡片网格 */}
      <div className="stream-scroller min-h-0 flex-1 overflow-y-auto pr-0.5">
        <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
          {/* Layer 1: 建连重试 */}
          <Card className="flex flex-col justify-between gap-2 p-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-zinc-100 font-mono text-[11px] font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                    1
                  </span>
                  <h3 className="text-[13.5px] font-semibold text-zinc-950 dark:text-zinc-50">
                    {t('建连重试', 'Connect Retry')}
                  </h3>
                </div>
                <Badge tone="neutral" className="text-[10.5px]">
                  {t('拿到 HTTP 200 之前', 'Before HTTP 200')}
                </Badge>
              </div>
              <p className="text-[11.5px] leading-4.5 text-zinc-600 dark:text-zinc-400">
                <strong className="font-medium text-zinc-800 dark:text-zinc-200">{t('触发', 'Triggers')}</strong>
                {t('：连接重置 / 读写超时 / DNS 抖动，以及 HTTP ', ': connection reset, read/write timeout, DNS errors, and HTTP ')}
                <code className="font-mono">408 / 429 / 500 / 502 / 503 / 504</code>.
              </p>
              <p className="text-[11.5px] leading-4.5 text-zinc-500 dark:text-zinc-400">
                <strong className="font-medium text-zinc-700 dark:text-zinc-300">{t('跳过', 'Skips')}</strong>
                {t('：', ': ')}
                <code className="font-mono">400 / 401 / 402 / 403 / 404 / 413 / 422</code>
                {t(' 属确定性拒绝，直接交给多 Key 轮换或轮询池切换。', ' are deterministic rejections, delegated directly to key rotation or pool failover.')}
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2.5 border-t border-zinc-100 pt-3 dark:border-zinc-800/80">
              <div className="space-y-1">
                <label htmlFor="gl-connect-retries" className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  {t('重试次数', 'Max Retries')}
                </label>
                <OptionalNumInput
                  id="gl-connect-retries"
                  value={draft.connect?.max_retries}
                  placeholder={t('默认 1', 'Default 1')}
                  min={0}
                  max={5}
                  className="w-full"
                  onChange={(n) => patchSection('connect', { max_retries: n })}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="gl-connect-backoff" className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  {t('初始退避 (ms)', 'Base Backoff (ms)')}
                </label>
                <OptionalNumInput
                  id="gl-connect-backoff"
                  value={draft.connect?.backoff_ms}
                  placeholder={t('默认 500', 'Default 500')}
                  min={0}
                  max={30000}
                  className="w-full"
                  onChange={(n) => patchSection('connect', { backoff_ms: n })}
                />
                <div className="font-mono text-[10px] text-zinc-400">
                  {humanMs(draft.connect?.backoff_ms) || t('默认 500ms 指数退避', 'Default 500ms exp backoff')}
                </div>
              </div>
              <div className="space-y-1">
                <label htmlFor="gl-connect-max" className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  {t('最大退避 (ms)', 'Max Backoff (ms)')}
                </label>
                <OptionalNumInput
                  id="gl-connect-max"
                  value={draft.connect?.max_backoff_ms}
                  placeholder={t('默认 5000', 'Default 5000')}
                  min={0}
                  max={60000}
                  className="w-full"
                  onChange={(n) => patchSection('connect', { max_backoff_ms: n })}
                />
                <div className="font-mono text-[10px] text-zinc-400">
                  {humanMs(draft.connect?.max_backoff_ms) || t('封顶 5s', 'Cap 5s')}
                </div>
              </div>
            </div>
          </Card>

          {/* Layer 2: 空响应重试 */}
          <Card className="flex flex-col justify-between gap-2 p-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-zinc-100 font-mono text-[11px] font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                    2
                  </span>
                  <h3 className="text-[13.5px] font-semibold text-zinc-950 dark:text-zinc-50">
                    {t('空响应重试', 'Empty Response Retry')}
                  </h3>
                </div>
                <Badge tone="neutral" className="text-[10.5px]">
                  {t('HTTP 200 空内容防护', 'HTTP 200 Empty Guard')}
                </Badge>
              </div>
              <p className="text-[11.5px] leading-4.5 text-zinc-600 dark:text-zinc-400">
                <strong className="font-medium text-zinc-800 dark:text-zinc-200">{t('触发', 'Triggers')}</strong>
                {t('：HTTP ', ': HTTP ')}
                <code className="font-mono">200</code>
                {t(
                  ' 正常结束，但未产出任何文本、思考块或工具调用（中转空帧 / 思考字段丢帧）。',
                  ' completes with no text, thinking block, or tool call (relay empty frame / dropped reasoning).'
                )}
              </p>
              <p className="text-[11.5px] leading-4.5 text-zinc-500 dark:text-zinc-400">
                <strong className="font-medium text-zinc-700 dark:text-zinc-300">{t('跳过', 'Skips')}</strong>
                {t('：因 ', ': responses truncated by ')}
                <code className="font-mono">max_tokens</code>
                {t(' 截断的响应不重试；重发完整上下文成本较高，建议保持 1~2 次。', ' are not retried; keep at 1-2 to control full-context resend cost.')}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5 border-t border-zinc-100 pt-3 dark:border-zinc-800/80">
              <div className="space-y-1">
                <label htmlFor="gl-empty-retries" className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  {t('重试次数', 'Max Retries')}
                </label>
                <OptionalNumInput
                  id="gl-empty-retries"
                  value={draft.empty?.max_retries}
                  placeholder={t('默认 2', 'Default 2')}
                  min={0}
                  max={3}
                  className="w-full"
                  onChange={(n) => patchSection('empty', { max_retries: n })}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="gl-empty-backoff" className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  {t('等待间隔 (ms)', 'Wait Delay (ms)')}
                </label>
                <OptionalNumInput
                  id="gl-empty-backoff"
                  value={draft.empty?.backoff_ms}
                  placeholder={t('默认 500', 'Default 500')}
                  min={0}
                  max={10000}
                  className="w-full"
                  onChange={(n) => patchSection('empty', { backoff_ms: n })}
                />
                <div className="font-mono text-[10px] text-zinc-400">
                  {humanMs(draft.empty?.backoff_ms) || t('默认 500ms 退避', 'Default 500ms backoff')}
                </div>
              </div>
            </div>
          </Card>

          {/* Layer 3: 首字前安全窗口重试 */}
          <Card className="flex flex-col justify-between gap-2 p-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-zinc-100 font-mono text-[11px] font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                    3
                  </span>
                  <h3 className="text-[13.5px] font-semibold text-zinc-950 dark:text-zinc-50">
                    {t('首字前安全窗口重试', 'Pre-First-Token Retry')}
                  </h3>
                </div>
                <Badge tone="neutral" className="text-[10.5px]">
                  {t('SSE 零重复安全重放', 'Duplicate-Free SSE Replay')}
                </Badge>
              </div>
              <p className="text-[11.5px] leading-4.5 text-zinc-600 dark:text-zinc-400">
                <strong className="font-medium text-zinc-800 dark:text-zinc-200">{t('触发', 'Triggers')}</strong>
                {t('：流式连接拿到 ', ': stream returns ')}
                <code className="font-mono">200</code>
                {t(' 后、', ' then drops / overloads / emits in-stream ')}
                <strong>{t('尚未交付任何 token 前', 'before any token is emitted')}</strong>
                {t('发生断流 / overloaded / 流内 ', ' with ')}
                <code className="font-mono">429/5xx</code>.
              </p>
              <p className="text-[11.5px] leading-4.5 text-zinc-500 dark:text-zinc-400">
                <strong className="font-medium text-zinc-700 dark:text-zinc-300">{t('跳过', 'Skips')}</strong>
                {t('：首字交付后中断、额度耗尽（', ': never replays after first token, quota exhausted (')}
                <code className="font-mono">402</code>
                {t('）或上下文超长（', '), or context overflow (')}
                <code className="font-mono">413</code>
                {t('）绝不静默重放。', ').')}
              </p>
            </div>

            <div className="space-y-2.5 border-t border-zinc-100 pt-3 dark:border-zinc-800/80">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label htmlFor="gl-stream-retries" className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    {t('首字前重试次数', 'Pre-Token Retries')}
                  </label>
                  <OptionalNumInput
                    id="gl-stream-retries"
                    value={draft.stream?.pre_token_retries}
                    placeholder={t('默认 2', 'Default 2')}
                    min={0}
                    max={3}
                    className="w-full"
                    onChange={(n) => patchSection('stream', { pre_token_retries: n })}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="gl-stream-backoff" className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    {t('重试间隔 (ms)', 'Retry Delay (ms)')}
                  </label>
                  <OptionalNumInput
                    id="gl-stream-backoff"
                    value={draft.stream?.backoff_ms}
                    placeholder={t('默认 500', 'Default 500')}
                    min={0}
                    max={10000}
                    className="w-full"
                    onChange={(n) => patchSection('stream', { backoff_ms: n })}
                  />
                  <div className="font-mono text-[10px] text-zinc-400">
                    {humanMs(draft.stream?.backoff_ms) || t('默认 500ms 退避', 'Default 500ms backoff')}
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {t(
                    '仅在单节点模式启用同节点重试（多节点时直接切备用）',
                    'Same-node retry in single-node mode only (failover immediately in pool mode)'
                  )}
                </span>
                <ToggleSwitch
                  size="sm"
                  ariaLabel={t('仅在单节点模式启用首字前同节点重试', 'Same-node pre-token retry in single-node mode only')}
                  checked={draft.stream?.retry_single_only ?? true}
                  onChange={(v) => patchSection('stream', { retry_single_only: v })}
                />
              </div>
            </div>
          </Card>

          {/* Layer 4: 轮询熔断与单 Key 冷却 */}
          <Card className="flex flex-col justify-between gap-2 p-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-zinc-100 font-mono text-[11px] font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                    4
                  </span>
                  <h3 className="text-[13.5px] font-semibold text-zinc-950 dark:text-zinc-50">
                    {t('轮询熔断与单 Key 冷却', 'Circuit Breaker & Key Rest')}
                  </h3>
                </div>
                <Badge tone="neutral" className="text-[10.5px]">
                  {t('全局进程级 · 多 Key 协同', 'Process-Wide · Multi-Key')}
                </Badge>
              </div>
              <p className="text-[11.5px] leading-4.5 text-zinc-600 dark:text-zinc-400">
                <strong className="font-medium text-zinc-800 dark:text-zinc-200">{t('触发', 'Triggers')}</strong>
                {t('：硬故障（', ': hard failures (')}
                <code className="font-mono">401/402/403/404</code>
                {t('）立即冷却；软故障（', ') trip immediately; soft failures (')}
                <code className="font-mono">429/5xx</code>
                {t(
                  '）达阈值梯度冷却。多 Key 池内优先休眠故障 Key 切换下一把。',
                  ') step up along the cooldown ladder. Multi-key pools rest failed keys first.'
                )}
              </p>
              <p className="text-[11.5px] leading-4.5 text-zinc-500 dark:text-zinc-400">
                <strong className="font-medium text-zinc-700 dark:text-zinc-300">{t('跳过', 'Skips')}</strong>
                {t('：单次成功即清零连败计数；HTTP ', ': a single success resets fail streak; HTTP ')}
                <code className="font-mono">400</code>
                {t(' 参数错误绝不触发熔断。', ' bad-request errors never trip the breaker.')}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5 border-t border-zinc-100 pt-3 sm:grid-cols-4 dark:border-zinc-800/80">
              <div className="space-y-1">
                <label htmlFor="gl-brk-hard" className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  {t('硬熔断 (s)', 'Hard Trip (s)')}
                </label>
                <OptionalNumInput
                  id="gl-brk-hard"
                  value={draft.breaker?.hard_cooldown_s}
                  placeholder={t('默认 300', 'Default 300')}
                  min={5}
                  max={86400}
                  className="w-full"
                  onChange={(n) => patchSection('breaker', { hard_cooldown_s: n })}
                />
                <div className="font-mono text-[10px] text-zinc-400">
                  {humanSecs(draft.breaker?.hard_cooldown_s) || t('默认 5min', 'Default 5min')}
                </div>
              </div>
              <div className="space-y-1">
                <label htmlFor="gl-brk-soft" className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  {t('连败阈值', 'Fail Threshold')}
                </label>
                <OptionalNumInput
                  id="gl-brk-soft"
                  value={draft.breaker?.soft_threshold}
                  placeholder={t('默认 3', 'Default 3')}
                  min={1}
                  max={20}
                  className="w-full"
                  onChange={(n) => patchSection('breaker', { soft_threshold: n })}
                />
                <div className="font-mono text-[10px] text-zinc-400">{t('次后熔断', 'fails to trip')}</div>
              </div>
              <div className="space-y-1">
                <label htmlFor="gl-brk-k429" className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  {t('单Key 429(s)', 'Key 429 (s)')}
                </label>
                <OptionalNumInput
                  id="gl-brk-k429"
                  value={draft.breaker?.key_rest_429_s}
                  placeholder={t('默认 60', 'Default 60')}
                  min={5}
                  max={86400}
                  className="w-full"
                  onChange={(n) => patchSection('breaker', { key_rest_429_s: n })}
                />
                <div className="font-mono text-[10px] text-zinc-400">
                  {humanSecs(draft.breaker?.key_rest_429_s) || t('默认 1min', 'Default 1min')}
                </div>
              </div>
              <div className="space-y-1">
                <label htmlFor="gl-brk-khard" className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  {t('单Key 失效(s)', 'Key Hard (s)')}
                </label>
                <OptionalNumInput
                  id="gl-brk-khard"
                  value={draft.breaker?.key_rest_hard_s}
                  placeholder={t('默认 300', 'Default 300')}
                  min={5}
                  max={86400}
                  className="w-full"
                  onChange={(n) => patchSection('breaker', { key_rest_hard_s: n })}
                />
                <div className="font-mono text-[10px] text-zinc-400">
                  {humanSecs(draft.breaker?.key_rest_hard_s) || t('默认 5min', 'Default 5min')}
                </div>
              </div>
              <div className="col-span-2 space-y-1 sm:col-span-4">
                <label htmlFor="gl-brk-ladder" className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  {t('软熔断梯度冷却序列 (秒，逗号分隔)', 'Soft Breaker Cooldown Ladder (seconds, comma-separated)')}
                </label>
                <input
                  id="gl-brk-ladder"
                  type="text"
                  value={ladderText}
                  onChange={(e) => handleLadderChange(e.target.value)}
                  placeholder={t('60, 300, 1800（1min ➔ 5min ➔ 30min）', '60, 300, 1800 (1min -> 5min -> 30min)')}
                  className={cn(
                    'h-8 w-full rounded-lg border bg-[var(--bg-canvas)] px-2.5 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none dark:text-zinc-100',
                    ladderError
                      ? 'border-rose-400 focus:border-rose-500 dark:border-rose-600'
                      : 'border-zinc-200 focus:border-zinc-400 dark:border-zinc-800 dark:focus:border-zinc-600'
                  )}
                />
                {ladderError && <div className="text-[11px] text-rose-500">{ladderError}</div>}
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
