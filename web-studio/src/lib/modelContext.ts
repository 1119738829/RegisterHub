/**
 * 统一 LLM 上下文窗口识别工具（与三仓后端 `core/llm_context.py` 1:1 严格对齐）。
 *
 * 优先级：上游 `/v1/models` 返回的 `model_context_windows` 元数据 > 模型名显式后缀 (`@500k` / `-1m`) > 统一模型家族规则。
 */

import { getCurrentLang } from './i18n';

export const MIN_CONTEXT_WINDOW_K = 16;
export const MAX_CONTEXT_WINDOW_K = 1000;
export const DEFAULT_CONTEXT_WINDOW_K = 128;

const ONE_M_MODEL_PREFIXES = [
  'gemini-1.5',
  'gemini-2.',
  'gemini-3',
  'gemini-4',
  'gpt-4.1',
  'gpt-5',
  'gpt-6',
  'deepseek-v4',
  'mimo-v2',
  'kimi-k3',
  'minimax-m3',
  'qwen4',
  'qwen3.8',
  'claude-4-6',
  'claude-4.6',
  'claude-4-7',
  'claude-4.7',
  'claude-4-8',
  'claude-4.8',
  'claude-opus-4-6',
  'claude-opus-4.6',
  'claude-opus-4-7',
  'claude-opus-4.7',
  'claude-opus-4-8',
  'claude-opus-4.8',
  'claude-opus-5',
  'claude-sonnet-4-6',
  'claude-sonnet-4.6',
  'claude-sonnet-5',
  'claude-haiku-5',
  'claude-fable-5',
  'glm-5.2',
  'glm-5.3-flash',
  'glm-5.3-fast',
  'mistral-large-4',
] as const;

const TWO_FIVE_SIX_K_PREFIXES = ['kimi-k2', 'qwen3', 'grok-4'] as const;

const ONE_TWO_EIGHT_K_EXPLICIT_PREFIXES = ['o1-mini', 'o1-preview'] as const;

const TWO_HUNDRED_K_PREFIXES = [
  'claude-3',
  'claude-4',
  'claude-sonnet-4',
  'claude-opus-4',
  'claude-haiku-4',
  'o1',
  'o3',
  'o4',
  'glm-5',
] as const;

export function clampContextWindowK(val: unknown, fallback = DEFAULT_CONTEXT_WINDOW_K): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(MIN_CONTEXT_WINDOW_K, Math.min(MAX_CONTEXT_WINDOW_K, Math.round(n)));
}

export function formatContextWindowLabel(k?: number): string {
  const n = Number(k);
  if (!Number.isFinite(n) || n <= 0) return '128K';
  return n >= 1000 ? '1M' : `${Math.round(n)}K`;
}

export function lookupModelContextMap(model: string, map?: Record<string, number>): number | null {
  const m = (model || '').trim();
  if (!m || !map) return null;
  if (typeof map[m] === 'number' && map[m] > 0) return clampContextWindowK(map[m]);
  const short = m.includes('/') ? m.split('/').pop() || m : m;
  if (typeof map[short] === 'number' && map[short] > 0) return clampContextWindowK(map[short]);
  const lowM = m.toLowerCase();
  const lowShort = short.toLowerCase();
  // Pass 1: 优先完整模型 ID 忽略大小写精确匹配
  for (const [k, v] of Object.entries(map)) {
    if (typeof v !== 'number' || v <= 0) continue;
    if (k.trim().toLowerCase() === lowM) {
      return clampContextWindowK(v);
    }
  }
  // Pass 2: 退回短名/尾段匹配
  for (const [k, v] of Object.entries(map)) {
    if (typeof v !== 'number' || v <= 0) continue;
    const kl = k.trim().toLowerCase();
    if (kl === lowShort || kl.endsWith(`/${lowShort}`)) {
      return clampContextWindowK(v);
    }
  }
  return null;
}

export function inferModelContextWindowK(model: string): number | null {
  const m = (model || '').trim();
  if (!m) return null;
  const low = m.toLowerCase();
  const atMatch = low.match(/@(\d+)k\b/);
  if (atMatch) {
    const atVal = Number(atMatch[1]);
    if (Number.isFinite(atVal) && atVal > 0) {
      return clampContextWindowK(atVal);
    }
  }
  if (/[@\-_:\[]1m(?:\]|$|\b)/.test(low)) {
    return MAX_CONTEXT_WINDOW_K;
  }
  const shortL = low.includes('/') ? low.split('/').pop() || low : low;
  if (ONE_TWO_EIGHT_K_EXPLICIT_PREFIXES.some((pfx) => shortL.startsWith(pfx))) {
    return DEFAULT_CONTEXT_WINDOW_K;
  }
  if (ONE_M_MODEL_PREFIXES.some((pfx) => shortL.startsWith(pfx))) {
    return MAX_CONTEXT_WINDOW_K;
  }
  if (TWO_FIVE_SIX_K_PREFIXES.some((pfx) => shortL.startsWith(pfx))) {
    return 256;
  }
  if (TWO_HUNDRED_K_PREFIXES.some((pfx) => shortL.startsWith(pfx))) {
    return 200;
  }
  return null;
}

export interface ContextWindowResolution {
  k: number;
  source: 'metadata' | 'inferred';
}

export function resolveModelContextInfo(
  model: string,
  map?: Record<string, number>
): ContextWindowResolution | null {
  const fromMeta = lookupModelContextMap(model, map);
  if (fromMeta !== null) {
    return { k: fromMeta, source: 'metadata' };
  }
  const fromFamily = inferModelContextWindowK(model);
  if (fromFamily !== null) {
    return { k: fromFamily, source: 'inferred' };
  }
  return null;
}

export function resolveModelContextK(model: string, map?: Record<string, number>): number | null {
  return resolveModelContextInfo(model, map)?.k ?? null;
}

export function getEffectiveContextWindowK(
  model: string,
  map?: Record<string, number>,
  storedK?: number,
  profileModel?: string
): number {
  const reqModel = (model || '').trim();
  const profModel = (profileModel || '').trim();
  const effModel = reqModel || profModel;

  const fromMeta = lookupModelContextMap(effModel, map);
  if (fromMeta !== null) return fromMeta;

  const isModelOverride = Boolean(reqModel && profModel && reqModel.toLowerCase() !== profModel.toLowerCase());
  const hasValidStored = typeof storedK === 'number' && Number.isFinite(storedK) && storedK > 0;
  const normStored = hasValidStored ? clampContextWindowK(storedK) : null;

  if (isModelOverride) {
    const inferredOverride = inferModelContextWindowK(effModel);
    return inferredOverride !== null ? inferredOverride : DEFAULT_CONTEXT_WINDOW_K;
  }
  if (normStored !== null && normStored !== DEFAULT_CONTEXT_WINDOW_K) {
    return normStored;
  }
  const inferred = inferModelContextWindowK(effModel);
  if (inferred !== null) return inferred;
  return normStored ?? DEFAULT_CONTEXT_WINDOW_K;
}

/* ---------- 厂商原生思考强度规格与渠道实测裁剪（与 core/llm_context.py 1:1 对齐） ---------- */

export type SessionReasoningEffort =
  | ''
  | 'off'
  | 'on'
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max';

export type ReasoningLevelKey = Exclude<SessionReasoningEffort, ''>;
export type ReasoningControlType = 'none' | 'toggle' | 'levels';

export interface ModelReasoningSpec {
  vendor: string;
  vendorLabel: string;
  controlType: ReasoningControlType;
  levels: ReasoningLevelKey[];
  extraProbeLevels: ReasoningLevelKey[];
  alwaysOn: boolean;
}

export interface ModelReasoningCapSample {
  ok: boolean;
  status_code?: number;
  reasoning_tokens?: number;
  thinking_chars?: number;
  completion_tokens?: number;
  error?: string;
}

export interface ModelReasoningCap {
  status: 'verified' | 'accepted' | 'unsupported';
  mode: 'graded' | 'toggle' | 'fixed' | 'present' | 'rejected';
  control_type: ReasoningControlType;
  vendor: string;
  supported_levels: ReasoningLevelKey[];
  rejected_levels: ReasoningLevelKey[];
  wire_style: string;
  summary: string;
  samples?: Record<string, ModelReasoningCapSample>;
  probed_at: number;
}

export const REASONING_LEVEL_META: Record<
  ReasoningLevelKey,
  { short: string; label: string; hint: string }
> = {
  off: { short: '关', label: '关闭思考', hint: '不开启额外思考，最快响应' },
  on: { short: '开', label: '开启思考', hint: '启用模型思考过程' },
  minimal: { short: '极简', label: '极简推理', hint: '几乎零延迟的轻度思考' },
  low: { short: '低', label: '低强度', hint: '快速响应，轻度推理' },
  medium: { short: '中', label: '中强度', hint: '速度与深度均衡' },
  high: { short: '高', label: '高强度', hint: '深度推理，适合复杂排查' },
  xhigh: { short: '超高', label: '超高强度', hint: '极深推演，适合疑难攻坚' },
  max: { short: '极限', label: '极限强度', hint: '最大思考预算，全力攻坚' },
};

export const REASONING_LEVEL_META_EN: Record<
  ReasoningLevelKey,
  { short: string; label: string; hint: string }
> = {
  off: { short: 'Off', label: 'Thinking Off', hint: 'Disable extra thinking for fastest replies' },
  on: { short: 'On', label: 'Thinking On', hint: 'Enable model reasoning process' },
  minimal: { short: 'Min', label: 'Minimal', hint: 'Near-zero latency light reasoning' },
  low: { short: 'Low', label: 'Low Effort', hint: 'Fast responses with light reasoning' },
  medium: { short: 'Med', label: 'Medium Effort', hint: 'Balanced speed and depth' },
  high: { short: 'High', label: 'High Effort', hint: 'Deep reasoning for complex debugging' },
  xhigh: { short: 'XHigh', label: 'Extra High', hint: 'Extended deep reasoning for hard targets' },
  max: { short: 'Max', label: 'Max Effort', hint: 'Maximum thinking budget' },
};

export function normalizeSessionReasoningEffort(raw?: string | null): SessionReasoningEffort {
  const val = String(raw || '').trim().toLowerCase();
  if (!val || val === 'none' || val === 'default' || val === '__follow_profile__') return '';
  if (val === 'disabled' || val === 'false') return 'off';
  if (val === 'enabled' || val === 'true') return 'on';
  if (
    val === 'off' ||
    val === 'on' ||
    val === 'minimal' ||
    val === 'low' ||
    val === 'medium' ||
    val === 'high' ||
    val === 'xhigh' ||
    val === 'max'
  ) {
    return val;
  }
  return '';
}

export function getModelReasoningSpec(
  modelId: string,
  protocolFormat: string = 'openai'
): ModelReasoningSpec {
  const raw = (modelId || '').trim();
  const fmt = (protocolFormat || 'openai').trim().toLowerCase();
  const low = raw.toLowerCase();
  const short = low.includes('/') ? low.split('/').pop() || low : low;

  if (!short) {
    return {
      vendor: 'other',
      vendorLabel: '通用',
      controlType: 'levels',
      levels: ['low', 'medium', 'high'],
      extraProbeLevels: [],
      alwaysOn: false,
    };
  }

  // OpenAI
  if (
    short.startsWith('gpt-6') ||
    short.startsWith('gpt-5.2') ||
    short.startsWith('gpt-5.3') ||
    short.startsWith('gpt-5.4') ||
    short.startsWith('gpt-5.5') ||
    short.startsWith('gpt-5.6') ||
    short.startsWith('gpt-5.7') ||
    short.startsWith('gpt-5.8') ||
    short.startsWith('gpt-5.9') ||
    (short.includes('codex') && (short.includes('gpt-5') || short.includes('gpt-6') || short.startsWith('codex')))
  ) {
    return {
      vendor: 'openai',
      vendorLabel: 'OpenAI',
      controlType: 'levels',
      levels: ['off', 'low', 'medium', 'high', 'xhigh'],
      extraProbeLevels: ['max'],
      alwaysOn: false,
    };
  }
  if (short.startsWith('gpt-5')) {
    return {
      vendor: 'openai',
      vendorLabel: 'OpenAI',
      controlType: 'levels',
      levels: ['minimal', 'low', 'medium', 'high'],
      extraProbeLevels: ['xhigh'],
      alwaysOn: false,
    };
  }
  if (/^o[134](?:$|[-\._:])/.test(short)) {
    return {
      vendor: 'openai',
      vendorLabel: 'OpenAI',
      controlType: 'levels',
      levels: ['low', 'medium', 'high'],
      extraProbeLevels: [],
      alwaysOn: true,
    };
  }
  if (short.startsWith('gpt-4') || short.startsWith('gpt-3.5') || short.startsWith('chatgpt-4o')) {
    return {
      vendor: 'openai',
      vendorLabel: 'OpenAI',
      controlType: 'none',
      levels: [],
      extraProbeLevels: [],
      alwaysOn: false,
    };
  }

  // Anthropic Claude
  if (short.startsWith('claude-')) {
    if (
      short.includes('opus-4-6') ||
      short.includes('opus-4.6') ||
      short.includes('opus-4-7') ||
      short.includes('opus-4.7') ||
      short.includes('opus-4-8') ||
      short.includes('opus-4.8') ||
      short.includes('opus-5') ||
      short.includes('opus-6')
    ) {
      return {
        vendor: 'anthropic',
        vendorLabel: 'Anthropic',
        controlType: 'levels',
        levels: ['off', 'low', 'medium', 'high', 'max'],
        extraProbeLevels: [],
        alwaysOn: false,
      };
    }
    if (
      short.includes('sonnet-4') ||
      short.includes('sonnet-5') ||
      short.includes('opus-4') ||
      short.includes('haiku-4-5') ||
      short.includes('haiku-4.5') ||
      short.includes('haiku-5') ||
      short.includes('fable-5') ||
      short.includes('3-7') ||
      short.includes('3.7')
    ) {
      return {
        vendor: 'anthropic',
        vendorLabel: 'Anthropic',
        controlType: 'levels',
        levels: ['off', 'low', 'medium', 'high'],
        extraProbeLevels: [],
        alwaysOn: false,
      };
    }
    return {
      vendor: 'anthropic',
      vendorLabel: 'Anthropic',
      controlType: 'none',
      levels: [],
      extraProbeLevels: [],
      alwaysOn: false,
    };
  }

  // Google Gemini
  if (short.startsWith('gemini-')) {
    if (short.includes('flash') && (short.includes('2.5') || short.includes('3') || short.includes('4'))) {
      return {
        vendor: 'google',
        vendorLabel: 'Google',
        controlType: 'levels',
        levels:
          short.includes('gemini-3') || short.includes('gemini-4')
            ? ['minimal', 'low', 'medium', 'high']
            : ['off', 'low', 'medium', 'high'],
        extraProbeLevels: [],
        alwaysOn: false,
      };
    }
    if (short.includes('2.5') || short.includes('gemini-3') || short.includes('gemini-4') || short.includes('thinking')) {
      return {
        vendor: 'google',
        vendorLabel: 'Google',
        controlType: 'levels',
        levels: ['low', 'medium', 'high'],
        extraProbeLevels: [],
        alwaysOn: true,
      };
    }
    return {
      vendor: 'google',
      vendorLabel: 'Google',
      controlType: 'none',
      levels: [],
      extraProbeLevels: [],
      alwaysOn: false,
    };
  }

  // DeepSeek
  if (short.startsWith('deepseek-')) {
    if (short.includes('r1') || short.includes('reasoner')) {
      return {
        vendor: 'deepseek',
        vendorLabel: 'DeepSeek',
        controlType: 'toggle',
        levels: ['off', 'on'],
        extraProbeLevels: [],
        alwaysOn: true,
      };
    }
    if (short.includes('v4') || short.includes('v3.2') || short.includes('v3-2') || short.includes('think')) {
      return {
        vendor: 'deepseek',
        vendorLabel: 'DeepSeek',
        controlType: 'toggle',
        levels: ['off', 'on'],
        extraProbeLevels: [],
        alwaysOn: false,
      };
    }
    return {
      vendor: 'deepseek',
      vendorLabel: 'DeepSeek',
      controlType: 'none',
      levels: [],
      extraProbeLevels: [],
      alwaysOn: false,
    };
  }

  // Qwen / QwQ
  if (short.startsWith('qwq')) {
    return {
      vendor: 'qwen',
      vendorLabel: 'Qwen',
      controlType: 'toggle',
      levels: ['off', 'on'],
      extraProbeLevels: [],
      alwaysOn: true,
    };
  }
  if (short.startsWith('qwen3') || short.startsWith('qwen4') || short.startsWith('qwen-3')) {
    return {
      vendor: 'qwen',
      vendorLabel: 'Qwen',
      controlType: 'toggle',
      levels: ['off', 'on'],
      extraProbeLevels: [],
      alwaysOn: false,
    };
  }

  // GLM
  if (
    short.startsWith('glm-4.5') ||
    short.startsWith('glm-4.6') ||
    short.startsWith('glm-4.7') ||
    short.startsWith('glm-5')
  ) {
    return {
      vendor: 'glm',
      vendorLabel: 'GLM',
      controlType: 'toggle',
      levels: ['off', 'on'],
      extraProbeLevels: [],
      alwaysOn: false,
    };
  }

  // xAI Grok
  if (short.startsWith('grok-')) {
    if (short.includes('grok-3-mini') || short.includes('grok-4') || short.includes('grok-5')) {
      return {
        vendor: 'xai',
        vendorLabel: 'xAI',
        controlType: 'levels',
        levels: ['low', 'high'],
        extraProbeLevels: [],
        alwaysOn: false,
      };
    }
    return {
      vendor: 'xai',
      vendorLabel: 'xAI',
      controlType: 'none',
      levels: [],
      extraProbeLevels: [],
      alwaysOn: false,
    };
  }

  // Kimi / MiniMax / MiMo
  if (
    short.startsWith('kimi-k3') ||
    (short.includes('kimi') && short.includes('think')) ||
    short.startsWith('minimax-m2.7') ||
    short.startsWith('minimax-m3') ||
    short.startsWith('mimo-v2')
  ) {
    return {
      vendor: short.startsWith('kimi') ? 'kimi' : short.startsWith('minimax') ? 'minimax' : 'other',
      vendorLabel: short.startsWith('kimi') ? 'Kimi' : short.startsWith('minimax') ? 'MiniMax' : '通用',
      controlType: 'toggle',
      levels: ['off', 'on'],
      extraProbeLevels: [],
      alwaysOn: false,
    };
  }

  if (fmt === 'anthropic') {
    return {
      vendor: 'anthropic',
      vendorLabel: 'Anthropic',
      controlType: 'levels',
      levels: ['off', 'low', 'medium', 'high'],
      extraProbeLevels: [],
      alwaysOn: false,
    };
  }

  return {
    vendor: 'other',
    vendorLabel: '通用',
    controlType: 'levels',
    levels: ['low', 'medium', 'high'],
    extraProbeLevels: [],
    alwaysOn: false,
  };
}

export function lookupModelReasoningCap(
  modelId: string,
  capsMap?: Record<string, ModelReasoningCap>
): ModelReasoningCap | null {
  const m = (modelId || '').trim();
  if (!m || !capsMap) return null;
  if (capsMap[m]) return capsMap[m];
  const short = m.includes('/') ? m.split('/').pop() || m : m;
  if (capsMap[short]) return capsMap[short];
  const lowM = m.toLowerCase();
  const lowShort = short.toLowerCase();
  for (const [k, v] of Object.entries(capsMap)) {
    if (k.trim().toLowerCase() === lowM) return v;
  }
  for (const [k, v] of Object.entries(capsMap)) {
    const kl = k.trim().toLowerCase();
    if (kl === lowShort || kl.endsWith(`/${lowShort}`)) return v;
  }
  return null;
}

export interface ResolvedReasoningOption {
  value: ReasoningLevelKey;
  short: string;
  label: string;
  hint: string;
  rejected: boolean;
}

export interface ResolvedReasoningUI {
  spec: ModelReasoningSpec;
  cap: ModelReasoningCap | null;
  visible: boolean;
  controlType: ReasoningControlType;
  options: ResolvedReasoningOption[];
  unsupported: boolean;
  fixedOnly: boolean;
}

export function resolveReasoningOptionsForUI(
  modelId: string,
  protocolFormat: string,
  cap?: ModelReasoningCap | null
): ResolvedReasoningUI {
  const spec = getModelReasoningSpec(modelId, protocolFormat);
  if (spec.controlType === 'none' && (!cap || cap.status !== 'verified')) {
    return {
      spec,
      cap: cap || null,
      visible: false,
      controlType: 'none',
      options: [],
      unsupported: false,
      fixedOnly: false,
    };
  }

  const rejectedSet = new Set<ReasoningLevelKey>();
  for (const raw of cap?.rejected_levels || []) {
    const norm = normalizeSessionReasoningEffort(raw);
    if (norm) rejectedSet.add(norm);
  }
  const ordered: ReasoningLevelKey[] = [...spec.levels];

  // 若实测发现了厂商扩展档位（例如某些中转对 GPT-5.4 开放且区分 max），动态并入已知合法选项并过滤未知档位
  if (cap && cap.status !== 'unsupported' && Array.isArray(cap.supported_levels)) {
    for (const raw of cap.supported_levels) {
      const lvl = normalizeSessionReasoningEffort(raw);
      if (lvl && !ordered.includes(lvl) && !rejectedSet.has(lvl)) {
        ordered.push(lvl);
      }
    }
  }

  const effectiveType: ReasoningControlType =
    cap?.mode === 'toggle' && ordered.every((x) => x === 'off' || x === 'on')
      ? 'toggle'
      : spec.controlType === 'none'
        ? 'levels'
        : spec.controlType;

  const en = getCurrentLang() === 'en';
  const metaTable = en ? REASONING_LEVEL_META_EN : REASONING_LEVEL_META;
  const localizedSpec: ModelReasoningSpec =
    en && spec.vendorLabel === '通用' ? { ...spec, vendorLabel: 'Generic' } : spec;

  const options: ResolvedReasoningOption[] = ordered
    .filter((lvl): lvl is ReasoningLevelKey => Boolean(lvl))
    .map((lvl) => {
      const meta = Object.prototype.hasOwnProperty.call(metaTable, lvl) ? metaTable[lvl] : undefined;
      const fallback = String(lvl);
      return {
        value: lvl,
        short: meta?.short ?? fallback,
        label: meta?.label ?? fallback,
        hint: meta?.hint ?? (en ? `Reasoning level: ${fallback}` : `思考档位：${fallback}`),
        rejected: rejectedSet.has(lvl),
      };
    });

  return {
    spec: localizedSpec,
    cap: cap || null,
    visible: true,
    controlType: effectiveType,
    options,
    unsupported: cap?.status === 'unsupported',
    fixedOnly: cap?.mode === 'fixed',
  };
}

