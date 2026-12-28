import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Copy,
  Cpu,
  Dices,
  Download,
  Globe,
  IdCard,
  KeySquare,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useDebouncedValue } from '../lib/hooks';
import { useI18n } from '../lib/i18n';
import type { ConsoleMeta, GeneratedProfile, TotpResult } from '../types';
import { Badge, Button, Card, CopyButton, HubTabBar, SelectMenu, cn, useConfirm, useToast } from '../components/UiPrimitives';

type ToolTab = 'profile' | 'totp' | 'extras';
type ExtraKind = 'tax' | 'phone' | 'idcard' | 'hardware';

interface SavedTotpEntry {
  id: string;
  label: string;
  secret: string;
}

const TOTP_STORE_KEY = 'ar_studio_totp_secrets_v1';
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const TAX_FREE_STATES = [
  { code: 'DE', zh: '特拉华 DE', en: 'Delaware (DE)' },
  { code: 'OR', zh: '俄勒冈 OR', en: 'Oregon (OR)' },
  { code: 'MT', zh: '蒙大拿 MT', en: 'Montana (MT)' },
  { code: 'NH', zh: '新罕布什尔 NH', en: 'New Hampshire (NH)' },
  { code: 'AK', zh: '阿拉斯加 AK', en: 'Alaska (AK)' },
];

const COUNTRIES = [
  { value: 'US', zh: '美国 (US · 50 州实测地址)', en: 'United States (US · 50 States)' },
  { value: 'UK', zh: '英国 (UK)', en: 'United Kingdom (UK)' },
  { value: 'JP', zh: '日本 (JP)', en: 'Japan (JP)' },
  { value: 'DE', zh: '德国 (DE)', en: 'Germany (DE)' },
  { value: 'CA', zh: '加拿大 (CA)', en: 'Canada (CA)' },
  { value: 'FR', zh: '法国 (FR)', en: 'France (FR)' },
  { value: 'NL', zh: '荷兰 (NL)', en: 'Netherlands (NL)' },
  { value: 'SG', zh: '新加坡 (SG)', en: 'Singapore (SG)' },
  { value: 'AU', zh: '澳大利亚 (AU)', en: 'Australia (AU)' },
  { value: 'HK', zh: '中国香港 (HK)', en: 'Hong Kong (HK)' },
  { value: 'TW', zh: '中国台湾 (TW)', en: 'Taiwan (TW)' },
  { value: 'KR', zh: '韩国 (KR)', en: 'South Korea (KR)' },
  { value: 'ES', zh: '西班牙 (ES)', en: 'Spain (ES)' },
  { value: 'IT', zh: '意大利 (IT)', en: 'Italy (IT)' },
  { value: 'SE', zh: '瑞典 (SE)', en: 'Sweden (SE)' },
  { value: 'CH', zh: '瑞士 (CH)', en: 'Switzerland (CH)' },
  { value: 'PL', zh: '波兰 (PL)', en: 'Poland (PL)' },
  { value: 'TR', zh: '土耳其 (TR)', en: 'Turkey (TR)' },
  { value: 'IN', zh: '印度 (IN)', en: 'India (IN)' },
  { value: 'ID', zh: '印度尼西亚 (ID)', en: 'Indonesia (ID)' },
  { value: 'VN', zh: '越南 (VN)', en: 'Vietnam (VN)' },
  { value: 'TH', zh: '泰国 (TH)', en: 'Thailand (TH)' },
  { value: 'BR', zh: '巴西 (BR)', en: 'Brazil (BR)' },
  { value: 'MX', zh: '墨西哥 (MX)', en: 'Mexico (MX)' },
];

const EXTRA_SUPPORTED_COUNTRIES: Partial<Record<ExtraKind, ReadonlySet<string>>> = {
  tax: new Set(['US', 'UK', 'DE', 'FR', 'NL', 'AU', 'JP']),
  phone: new Set(['US', 'UK', 'CA', 'DE', 'FR', 'JP', 'AU']),
  idcard: new Set(['US', 'UK', 'CA', 'DE', 'FR', 'JP']),
};

const HARDWARE_PLATFORMS = [
  { value: 'win_nvidia', label: 'Windows + NVIDIA (RTX 2K)' },
  { value: 'win_intel', label: 'Windows + Intel (Iris Xe / UHD)' },
  { value: 'win_amd', label: 'Windows + AMD (Radeon RX 2K)' },
  { value: 'win_gaming_1080', label: 'Windows + NVIDIA (RTX 1080p)' },
  { value: 'win_lowend', label: 'Windows Low-End (1366×768)' },
  { value: 'win_scaled_125', label: 'Windows 125% Scale (DPR 1.25)' },
  { value: 'mac_apple_silicon', label: 'macOS Apple Silicon (M1–M3)' },
  { value: 'mac_intel_amd', label: 'macOS Intel / AMD (Retina)' },
  { value: 'linux_nvidia', label: 'Linux + NVIDIA (OpenGL)' },
  { value: 'linux_intel', label: 'Linux + Intel (Mesa)' },
];

function loadSavedTotps(): SavedTotpEntry[] {
  try {
    const raw = localStorage.getItem(TOTP_STORE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function normalizeBase32(raw: string): string {
  return raw.toUpperCase().replace(/[\s\-=]+/g, '');
}

function isLikelyBase32Secret(raw: string, minLen = 8): boolean {
  const clean = normalizeBase32(raw);
  return clean.length >= minLen && /^[A-Z2-7]+$/.test(clean);
}

function maskTotpSecret(secret: string): string {
  const clean = normalizeBase32(secret);
  if (clean.length <= 4) return '••••';
  if (clean.length <= 10) return `${clean.slice(0, 2)}•••${clean.slice(-2)}`;
  return `${clean.slice(0, 6)}••••${clean.slice(-4)}`;
}

function nextDefaultTotpLabel(existing: SavedTotpEntry[], isEn: boolean): string {
  let maxNum = 0;
  for (const item of existing) {
    const m = /^(?:账号|Account)\s*(\d+)$/i.exec(item.label.trim());
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  const nextIdx = Math.max(maxNum, existing.length) + 1;
  return isEn ? `Account ${nextIdx}` : `账号 ${nextIdx}`;
}

function parseOtpAuthInput(raw: string): { secret: string; label?: string } | null {
  const trimmed = raw.trim();
  if (!trimmed.toLowerCase().startsWith('otpauth://')) return null;
  try {
    const url = new URL(trimmed);
    const secret = normalizeBase32(url.searchParams.get('secret') || '');
    if (!isLikelyBase32Secret(secret)) return null;
    const issuer = (url.searchParams.get('issuer') || '').trim();
    const pathPart = decodeURIComponent(url.pathname.replace(/^\/+/, '')).trim();
    const label = pathPart || issuer || undefined;
    return { secret, label };
  } catch {
    return null;
  }
}

function parseBatchTotpLines(raw: string, isEn: boolean): Array<{ label: string; secret: string }> {
  const results: Array<{ label: string; secret: string }> = [];
  const seen = new Set<string>();
  const lines = raw.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx].trim();
    if (!line || line.startsWith('#')) continue;

    const otpParsed = parseOtpAuthInput(line);
    if (otpParsed) {
      if (!seen.has(otpParsed.secret)) {
        seen.add(otpParsed.secret);
        results.push({
          label: otpParsed.label || (isEn ? `Imported Key ${results.length + 1}` : `导入密钥 ${results.length + 1}`),
          secret: otpParsed.secret,
        });
      }
      continue;
    }

    if (isLikelyBase32Secret(line)) {
      const clean = normalizeBase32(line);
      if (!seen.has(clean)) {
        seen.add(clean);
        results.push({ label: isEn ? `Key ${results.length + 1}` : `密钥 ${results.length + 1}`, secret: clean });
      }
      continue;
    }

    // 支持 "备注:SECRET" / "备注|SECRET" / "email----pass----SECRET" / CSV / TSV
    const parts = line
      .split(/----|[\t|,;:]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length >= 2) {
      let secret = '';
      let secretIdx = -1;
      for (let i = parts.length - 1; i >= 0; i--) {
        if (isLikelyBase32Secret(parts[i])) {
          secret = normalizeBase32(parts[i]);
          secretIdx = i;
          break;
        }
      }
      if (secret && !seen.has(secret)) {
        seen.add(secret);
        const label =
          secretIdx > 0 ? parts[0] : isEn ? `Imported Key ${results.length + 1}` : `导入密钥 ${results.length + 1}`;
        results.push({ label, secret });
      }
    }
  }
  return results;
}

function generateRandomBase32(length = 16): string {
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (let i = 0; i < length; i++) {
    out += BASE32_ALPHABET[bytes[i] % 32];
  }
  return out;
}

async function computeLocalTotpCode(secretRaw: string): Promise<string | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  const clean = normalizeBase32(secretRaw);
  if (!isLikelyBase32Secret(clean, 4)) return null;

  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx < 0) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  if (!out.length) return null;

  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new Uint8Array(out),
      { name: 'HMAC', hash: 'SHA-1' },
      false,
      ['sign']
    );
    const counter = Math.floor(Date.now() / 1000 / 30);
    const buf = new ArrayBuffer(8);
    const view = new DataView(buf);
    view.setUint32(0, Math.floor(counter / 0x100000000), false);
    view.setUint32(4, counter >>> 0, false);
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, buf));
    const offset = sig[sig.length - 1] & 0x0f;
    const bin =
      ((sig[offset] & 0x7f) << 24) |
      ((sig[offset + 1] & 0xff) << 16) |
      ((sig[offset + 2] & 0xff) << 8) |
      (sig[offset + 3] & 0xff);
    return String(bin % 1_000_000).padStart(6, '0');
  } catch {
    return null;
  }
}

function formatProfilePlainText(p: GeneratedProfile): string {
  const lines = [
    `Name: ${p.full_name}`,
    `Address: ${p.address}`,
    `City/State/Zip: ${p.city}, ${p.state_code} ${p.zip_code}`,
    `Phone: ${p.phone}`,
    `Email: ${p.email}`,
    `Birthday: ${p.birthday}`,
    `Org: ${p.organization} · ${p.job_title}`,
  ];
  if (p.ein) lines.push(`EIN: ${p.ein}`);
  return lines.join('\n');
}

function strField(obj: Record<string, unknown> | undefined, key: string): string {
  if (!obj) return '';
  const v = obj[key];
  if (v === null || v === undefined || v === '') return '';
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export type { ToolTab };

export function ToolsPage({
  meta,
  activeTab,
  onTabChange,
}: {
  meta: ConsoleMeta | null;
  activeTab?: ToolTab;
  onTabChange?: (t: ToolTab) => void;
}) {
  const { push } = useToast();
  const { t, isEn } = useI18n();
  const confirm = useConfirm();
  const [internalTab, setInternalTab] = useState<ToolTab>('profile');
  const tab: ToolTab = activeTab && (['profile', 'totp', 'extras'] as string[]).includes(activeTab)
    ? activeTab
    : internalTab;
  const setTab = (next: ToolTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };

  // --- Tab 1: 人设与实测地址（默认 4 份 2×2 满屏） ---
  const [country, setCountry] = useState('US');
  const [usState, setUsState] = useState('');
  const [usStatesList, setUsStatesList] = useState<string[]>([]);
  const [profileCount, setProfileCount] = useState('4');
  const [customEmail, setCustomEmail] = useState('');
  const [preferRemote, setPreferRemote] = useState(false);
  const [profiles, setProfiles] = useState<GeneratedProfile[]>([]);
  const [profileLoading, setProfileLoading] = useState(false);

  // --- Tab 2: RFC 6238 2FA 动态口令与本机收藏库 ---
  const [totpLabel, setTotpLabel] = useState('');
  const [totpSecret, setTotpSecret] = useState('JBSWY3DPEHPK3PXP');
  const debouncedTotpSecret = useDebouncedValue(totpSecret, 260);
  const [totpRes, setTotpRes] = useState<TotpResult | null>(null);
  const [totpError, setTotpError] = useState('');
  const [totpCountdown, setTotpCountdown] = useState(() => 30 - (Math.floor(Date.now() / 1000) % 30));
  const [savedTotps, setSavedTotps] = useState<SavedTotpEntry[]>(() => loadSavedTotps());
  const [savedTotpCodes, setSavedTotpCodes] = useState<Record<string, string>>({});
  const [totpSearch, setTotpSearch] = useState('');
  const [totpBatchText, setTotpBatchText] = useState('');

  // --- Tab 3: 扩展资质四合一套装（税号 / 手机 / 证件 / 硬件指纹同屏 2×2） ---
  const [extraCountry, setExtraCountry] = useState('US');
  const [extraState, setExtraState] = useState('DE');
  const [extraPlatform, setExtraPlatform] = useState('win_nvidia');
  const [extrasBundle, setExtrasBundle] = useState<Partial<Record<ExtraKind, Record<string, unknown>>>>({});
  const [extrasLoading, setExtrasLoading] = useState<Partial<Record<ExtraKind, boolean>>>({});
  const extraReqSeqRef = useRef<Record<ExtraKind, number>>({ tax: 0, phone: 0, idcard: 0, hardware: 0 });
  const extrasAutoLoadedRef = useRef(false);

  const generateProfiles = useCallback(
    async (overrides?: {
      country?: string;
      state?: string;
      count?: number;
      email?: string;
      preferRemote?: boolean;
    }) => {
      const targetCountry = overrides?.country ?? country;
      const targetState = overrides?.state !== undefined ? overrides.state : usState;
      const targetCount = overrides?.count ?? (Number(profileCount) || 4);
      const targetEmail = (overrides?.email ?? customEmail).trim();
      const targetRemote = overrides?.preferRemote ?? preferRemote;

      setProfileLoading(true);
      try {
        const res = await apiFetch<{ count: number; us_states: string[]; profiles: GeneratedProfile[] }>(
          '/api/tools/profile',
          {
            method: 'POST',
            body: JSON.stringify({
              country: targetCountry,
              state: targetState,
              count: targetCount,
              email: targetEmail,
              prefer_remote: targetRemote,
            }),
          }
        );
        setProfiles(res.profiles || []);
        if (res.us_states?.length) setUsStatesList(res.us_states);
      } catch (e) {
        push(e instanceof Error ? e.message : t('生成身份资料失败', 'Failed to generate profiles'), 'error');
      } finally {
        setProfileLoading(false);
      }
    },
    [country, usState, profileCount, customEmail, preferRemote, push, t]
  );

  const computeTotp = useCallback(
    async (sec: string, silent = false) => {
      const clean = sec.trim();
      if (!clean) {
        setTotpRes(null);
        setTotpError('');
        return;
      }
      try {
        const res = await apiFetch<TotpResult>('/api/tools/totp', {
          method: 'POST',
          body: JSON.stringify({ secret: clean }),
        });
        setTotpRes(res);
        setTotpError('');
        setTotpCountdown(res.remaining);
      } catch (e) {
        setTotpRes(null);
        const msg = e instanceof Error ? e.message : t('无效 Base32 密钥', 'Invalid Base32 secret');
        setTotpError(msg);
        if (!silent) push(msg, 'error');
      }
    },
    [push, t]
  );

  const refreshSavedTotpCodes = useCallback(async (entries: SavedTotpEntry[]) => {
    if (!entries.length) {
      setSavedTotpCodes({});
      return;
    }
    const pairs = await Promise.all(
      entries.map(async (item) => {
        const code = await computeLocalTotpCode(item.secret);
        return [item.id, code || ''] as const;
      })
    );
    const next: Record<string, string> = {};
    for (const [id, code] of pairs) {
      if (code) next[id] = code;
    }
    setSavedTotpCodes(next);
  }, []);

  const fetchSingleExtra = useCallback(
    async (
      kind: ExtraKind,
      overrides?: { country?: string; state?: string; platform?: string }
    ) => {
      const reqSeq = ++extraReqSeqRef.current[kind];
      const targetCountry = overrides?.country ?? extraCountry;
      const targetState = overrides?.state ?? extraState;
      const targetPlatform = overrides?.platform ?? extraPlatform;
      const supportedSet = EXTRA_SUPPORTED_COUNTRIES[kind];
      if (supportedSet && !supportedSet.has(targetCountry)) {
        setExtrasBundle((prev) => {
          const next = { ...prev };
          delete next[kind];
          return next;
        });
        setExtrasLoading((prev) => ({ ...prev, [kind]: false }));
        return;
      }

      setExtrasLoading((prev) => ({ ...prev, [kind]: true }));
      try {
        const res = await apiFetch<{ kind: string; data: Record<string, unknown> }>('/api/tools/extras', {
          method: 'POST',
          body: JSON.stringify({
            kind,
            country: targetCountry,
            state: targetState || 'DE',
            platform: targetPlatform,
          }),
        });
        if (reqSeq !== extraReqSeqRef.current[kind]) return;
        setExtrasBundle((prev) => ({ ...prev, [kind]: res.data || {} }));
      } catch (e) {
        if (reqSeq !== extraReqSeqRef.current[kind]) return;
        push(e instanceof Error ? e.message : t(`生成 ${kind} 失败`, `Failed to generate ${kind}`), 'error');
      } finally {
        if (reqSeq === extraReqSeqRef.current[kind]) {
          setExtrasLoading((prev) => ({ ...prev, [kind]: false }));
        }
      }
    },
    [extraCountry, extraState, extraPlatform, push, t]
  );

  const generateAllExtras = useCallback(
    async (overrides?: { country?: string; state?: string; platform?: string }) => {
      await Promise.all(
        (['tax', 'phone', 'idcard', 'hardware'] as ExtraKind[]).map((k) => fetchSingleExtra(k, overrides))
      );
    },
    [fetchSingleExtra]
  );

  // 首屏生成 4 份实测人设
  useEffect(() => {
    void generateProfiles();
  }, []);

  // 直达 /tools?tab=extras 或切换至 extras 页签时自动首次拉取四合一套装
  useEffect(() => {
    if (tab === 'extras' && !extrasAutoLoadedRef.current) {
      extrasAutoLoadedRef.current = true;
      void generateAllExtras();
    }
  }, [tab, generateAllExtras]);

  // TOTP 实时墙钟对齐 (Date.now) 与 visibilitychange 唤醒即刻重算
  const totpWindowRef = useRef<number>(Math.floor(Date.now() / 30000));
  useEffect(() => {
    if (tab !== 'totp') return;
    const syncWallClock = (forceRefresh = false) => {
      const nowMs = Date.now();
      const rem = 30 - (Math.floor(nowMs / 1000) % 30);
      const curWin = Math.floor(nowMs / 30000);
      setTotpCountdown(rem);
      if (forceRefresh || curWin !== totpWindowRef.current) {
        totpWindowRef.current = curWin;
        void computeTotp(debouncedTotpSecret, true);
        void refreshSavedTotpCodes(savedTotps);
      }
    };
    syncWallClock(true);
    const id = window.setInterval(() => syncWallClock(false), 1000);
    const onVis = () => {
      if (!document.hidden) syncWallClock(true);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [tab, debouncedTotpSecret, computeTotp, savedTotps, refreshSavedTotpCodes]);

  const persistSavedTotps = (next: SavedTotpEntry[]) => {
    setSavedTotps(next);
    try {
      localStorage.setItem(TOTP_STORE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota / privacy mode errors
    }
  };

  const handleTotpSecretChange = (val: string) => {
    const parsed = parseOtpAuthInput(val);
    if (parsed) {
      setTotpSecret(parsed.secret);
      if (parsed.label && !totpLabel.trim()) {
        setTotpLabel(parsed.label);
      }
      push(t('已自动解析 otpauth:// 链接中的密钥', 'Parsed secret from otpauth:// URI'), 'success');
      return;
    }
    setTotpSecret(val);
  };

  const saveCurrentTotp = () => {
    const clean = normalizeBase32(totpSecret);
    if (!clean) return;
    if (!isLikelyBase32Secret(clean, 4)) {
      push(t('密钥须为至少 4 位有效 Base32 字符（A-Z / 2-7）', 'Secret must be at least 4 valid Base32 chars (A-Z, 2-7)'), 'error');
      return;
    }
    const existed = savedTotps.find((x) => normalizeBase32(x.secret) === clean);
    const entry: SavedTotpEntry = {
      id: existed?.id || `${Date.now()}`,
      label: totpLabel.trim() || existed?.label || nextDefaultTotpLabel(savedTotps, isEn),
      secret: clean,
    };
    const next = [entry, ...savedTotps.filter((x) => normalizeBase32(x.secret) !== clean)].slice(0, 500);
    persistSavedTotps(next);
    setTotpLabel('');
    push(
      existed
        ? t(`已更新 2FA 密钥「${entry.label}」`, `Updated 2FA secret "${entry.label}"`)
        : t(`已保存 2FA 密钥「${entry.label}」至本机浏览器`, `Saved 2FA secret "${entry.label}" to browser`),
      'success'
    );
  };

  const removeSavedTotp = async (id: string) => {
    const target = savedTotps.find((x) => x.id === id);
    if (!target) return;
    const ok = await confirm({
      title: t(`删除收藏密钥「${target.label}」？`, `Delete saved secret "${target.label}"?`),
      description: t('密钥仅保存在当前浏览器本地存储，删除后无法恢复。', 'Stored in local browser storage only; deletion cannot be undone.'),
      confirmText: t('确认删除', 'Delete'),
      danger: true,
    });
    if (!ok) return;
    persistSavedTotps(savedTotps.filter((x) => x.id !== id));
    push(t(`已移除 2FA 密钥「${target.label}」`, `Removed 2FA secret "${target.label}"`), 'info');
  };

  const clearAllSavedTotps = async () => {
    if (!savedTotps.length) return;
    const ok = await confirm({
      title: t('清空本机 2FA 收藏库', 'Clear Saved 2FA Vault'),
      description: t(
        `确认删除已收藏的 ${savedTotps.length} 条 2FA 密钥吗？此操作仅清除当前浏览器 localStorage，无法撤销。`,
        `Remove all ${savedTotps.length} saved 2FA secrets from localStorage? This cannot be undone.`
      ),
      confirmText: t('确认清空', 'Clear All'),
      danger: true,
    });
    if (!ok) return;
    persistSavedTotps([]);
    setTotpSearch('');
    push(t('已清空本机 2FA 收藏库', 'Cleared local 2FA vault'), 'info');
  };

  const parsedBatchEntries = useMemo(() => parseBatchTotpLines(totpBatchText, isEn), [totpBatchText, isEn]);

  const handleBatchImportTotp = () => {
    if (!parsedBatchEntries.length) {
      push(t('未识别到有效的 Base32 密钥或 otpauth:// 链接', 'No valid Base32 secrets or otpauth:// URIs detected'), 'error');
      return;
    }
    const existingSet = new Set(savedTotps.map((x) => normalizeBase32(x.secret)));
    const added: SavedTotpEntry[] = [];
    parsedBatchEntries.forEach((item, idx) => {
      if (!existingSet.has(item.secret)) {
        existingSet.add(item.secret);
        added.push({
          id: `${Date.now()}_${idx}`,
          label: item.label,
          secret: item.secret,
        });
      }
    });
    if (!added.length) {
      push(t('输入的密钥已全部存在于收藏库中', 'All entered secrets are already saved'), 'info');
      return;
    }
    persistSavedTotps([...added, ...savedTotps].slice(0, 500));
    setTotpBatchText('');
    push(t(`已批量收藏 ${added.length} 条 2FA 密钥`, `Saved ${added.length} 2FA secrets`), 'success');
  };

  const filteredSavedTotps = useMemo(() => {
    const q = totpSearch.trim().toLowerCase();
    if (!q) return savedTotps;
    return savedTotps.filter(
      (x) => x.label.toLowerCase().includes(q) || x.secret.toLowerCase().includes(q)
    );
  }, [savedTotps, totpSearch]);

  const downloadProfilesJson = () => {
    if (!profiles.length) return;
    const blob = new Blob([JSON.stringify(profiles, null, 2)], { type: 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `profiles_${country}_${profiles.length}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const allSavedTotpExport = savedTotps.map((x) => `${x.label}:${x.secret}`).join('\n');

  const countryOptions = useMemo(
    () => COUNTRIES.map((c) => ({ value: c.value, label: isEn ? c.en : c.zh })),
    [isEn]
  );

  const taxFreeCodes = new Set(TAX_FREE_STATES.map((s) => s.code));
  const usStateOptions = [
    { value: '', label: t('随机美国 50 州', 'Random US State (50)') },
    ...TAX_FREE_STATES.map((s) => ({
      value: s.code,
      label: `${t('免税', 'Tax-Free')} · ${isEn ? s.en : s.zh}`,
    })),
    ...usStatesList.filter((st) => !taxFreeCodes.has(st)).map((st) => ({ value: st, label: st })),
  ];

  const copyBulkText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      push(t(`已复制 ${label}`, `Copied ${label}`), 'success');
    } catch {
      push(t('复制失败，请检查剪贴板权限', 'Copy failed. Check clipboard permissions.'), 'error');
    }
  };

  const anyExtraLoading = Boolean(
    extrasLoading.tax || extrasLoading.phone || extrasLoading.idcard || extrasLoading.hardware
  );

  const fullExtrasJson = useMemo(
    () =>
      JSON.stringify(
        {
          country: extraCountry,
          state: extraCountry === 'US' ? extraState : undefined,
          platform: extraPlatform,
          ...extrasBundle,
        },
        null,
        2
      ),
    [extraCountry, extraState, extraPlatform, extrasBundle]
  );

  const hubTabs = [
    {
      id: 'profile',
      label: t('人设与地址', 'Profiles & Addr'),
      icon: <MapPin className="h-3.5 w-3.5" />,
      badge: profiles.length ? `${profiles.length}` : undefined,
    },
    {
      id: 'totp',
      label: t('2FA 动态口令', '2FA / TOTP'),
      icon: <KeySquare className="h-3.5 w-3.5" />,
      badge: savedTotps.length ? `${savedTotps.length}` : undefined,
    },
    ...(meta?.features.tools_extras
      ? [
          {
            id: 'extras',
            label: t('扩展资质包', 'Extra Kit'),
            icon: <Cpu className="h-3.5 w-3.5" />,
            badge: t('4合1', '4-in-1'),
          },
        ]
      : []),
  ];

  const handleTabChange = (nextId: string) => {
    const next = nextId as ToolTab;
    setTab(next);
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      {/* 顶部统一导航页签栏 */}
      <HubTabBar
        tabs={hubTabs}
        activeTab={tab}
        onChange={handleTabChange}
        rightSlot={
          tab === 'profile' && preferRemote ? (
            <Badge tone="amber" className="shrink-0 text-[10px]">
              <Globe className="h-3 w-3 shrink-0" />
              <span>{t('远端门牌', 'Live Addr')}</span>
            </Badge>
          ) : undefined
        }
      />

      {/* 内容区：所有页签外层定高不溢出，顶部操作条吸顶固定，仅数据网格/列表区独立滚动 */}
      <div className="anim-view-in flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* ==================== TAB 1: 人设与实测地址（单行固定工具栏 + 2×2 满屏） ==================== */}
        {tab === 'profile' && (
          <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
            <Card className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <SelectMenu
                  size="sm"
                  value={country}
                  onChange={(v) => {
                    setCountry(v);
                    const nextState = v === 'US' ? usState : '';
                    if (v !== 'US') setUsState('');
                    void generateProfiles({ country: v, state: nextState });
                  }}
                  options={countryOptions}
                  className="w-48 shrink-0"
                />
                {country === 'US' && (
                  <SelectMenu
                    size="sm"
                    value={usState}
                    onChange={(v) => {
                      setUsState(v);
                      void generateProfiles({ state: v });
                    }}
                    options={usStateOptions}
                    className="w-40 shrink-0"
                  />
                )}
                <SelectMenu
                  size="sm"
                  value={profileCount}
                  onChange={(v) => {
                    setProfileCount(v);
                    void generateProfiles({ count: Number(v) || 4 });
                  }}
                  className="w-20 shrink-0"
                  options={[
                    { value: '2', label: t('2 份', '2') },
                    { value: '4', label: t('4 份', '4') },
                    { value: '6', label: t('6 份', '6') },
                    { value: '8', label: t('8 份', '8') },
                    { value: '10', label: t('10 份', '10') },
                  ]}
                />
                <input
                  value={customEmail}
                  onChange={(e) => setCustomEmail(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void generateProfiles();
                  }}
                  placeholder={t('绑定指定邮箱（可选，回车生成）', 'Bind custom email (optional, Enter to generate)')}
                  className="h-8 min-w-[140px] flex-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs focus:border-[var(--accent-border)] focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                />
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {meta?.edition === 'mother' && country === 'US' && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className={cn(
                      'shrink-0',
                      preferRemote && 'border-amber-300/90 bg-amber-50/80 text-amber-800 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-300'
                    )}
                    onClick={() => {
                      const next = !preferRemote;
                      setPreferRemote(next);
                      void generateProfiles({ preferRemote: next });
                    }}
                    title={
                      preferRemote
                        ? t('当前使用远端动态门牌 (1poa)，点击切回离线库', 'Using remote live addresses (1poa); click for offline DB')
                        : t('启用远端动态门牌 (1poa)', 'Use remote live addresses (1poa)')
                    }
                  >
                    <Globe className="h-3.5 w-3.5" />
                    <span>{preferRemote ? t('远端门牌中', 'Live Addr On') : t('远端门牌', 'Live Addr')}</span>
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  className="shrink-0"
                  disabled={profiles.length === 0}
                  onClick={() =>
                    void copyBulkText(
                      JSON.stringify(profiles, null, 2),
                      t(`${profiles.length} 份人设 JSON`, `${profiles.length} profiles JSON`)
                    )
                  }
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>{t('复制全部', 'Copy All')}</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  className="shrink-0"
                  disabled={profiles.length === 0}
                  onClick={downloadProfilesJson}
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{t('导出 JSON', 'Export JSON')}</span>
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  className="shrink-0"
                  disabled={profileLoading}
                  onClick={() => void generateProfiles()}
                >
                  <RefreshCw className={cn('h-3.5 w-3.5', profileLoading && 'animate-spin')} />
                  <span>{profileLoading ? t('生成中…', 'Generating...') : t('换一批', 'Regenerate')}</span>
                </Button>
              </div>
            </Card>

            <div className="stream-scroller min-h-0 flex-1 overflow-y-auto pr-0.5 pb-1">
              <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
                {profiles.map((p, i) => (
                <Card key={`${p.full_name}-${p.zip_code}-${i}`} className="p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-2 dark:border-zinc-800/80">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="font-mono text-[10px] text-zinc-400 tabular-nums">
                        #{String(i + 1).padStart(2, '0')}
                      </span>
                      <span className="truncate text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                        {p.full_name}
                      </span>
                      <Badge tone="blue" className="shrink-0">
                        {p.country_code} · {p.state_code}
                      </Badge>
                      {p.address_verified && (
                        <Badge tone="emerald" className="shrink-0">
                          <CheckCircle2 className="h-3 w-3" />
                          <span>{t('实测门牌', 'Verified Addr')}</span>
                        </Badge>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <CopyButton text={formatProfilePlainText(p)} label={t('复制文本', 'Copy Text')} />
                      <CopyButton text={JSON.stringify(p, null, 2)} label="JSON" />
                    </div>
                  </div>

                  <div className="mt-2 grid grid-cols-1 gap-1.5 text-xs sm:grid-cols-2">
                    {[
                      { k: t('街道地址', 'Street Address'), v: p.address },
                      { k: t('城市 / 州 / 邮编', 'City / State / ZIP'), v: `${p.city}, ${p.state_code} ${p.zip_code}` },
                      { k: t('联系电话', 'Phone'), v: p.phone },
                      { k: t('绑定邮箱', 'Email'), v: p.email },
                      { k: t('出生日期', 'Birthday'), v: p.birthday },
                      { k: t('组织 / 职位', 'Org / Role'), v: `${p.organization} · ${p.job_title}` },
                      ...(p.ein ? [{ k: t('企业税号 (EIN)', 'Company EIN'), v: p.ein }] : []),
                    ].map((row) => (
                      <div
                        key={row.k}
                        className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200/70 bg-zinc-50/70 px-2.5 py-1 dark:border-zinc-800/70 dark:bg-zinc-900/60"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-[10px] leading-3.5 text-zinc-400">{row.k}</div>
                          <div
                            className="truncate font-mono text-[11px] font-medium leading-4 text-zinc-800 dark:text-zinc-200"
                            title={row.v}
                          >
                            {row.v}
                          </div>
                        </div>
                        <CopyButton text={row.v} />
                      </div>
                    ))}
                  </div>

                  {p.latitude !== undefined && p.longitude !== undefined && (
                    <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono text-zinc-400">
                      <span>
                        GPS: {p.latitude}, {p.longitude}
                      </span>
                      <span>{t('来源:', 'Source:')} {p.address_source || 'local_real_db'}</span>
                    </div>
                  )}
                </Card>
              ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'totp' && (
          <div className="stream-scroller grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto lg:grid-cols-12 lg:overflow-hidden">
            {/* 左栏：单密钥解码器 + 批量导入解析 */}
            <div className="flex flex-col gap-2.5 lg:col-span-7 lg:min-h-0">
              <Card className="shrink-0 space-y-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                      {t('实时 TOTP 6 位动态口令 (RFC 6238)', 'Live 6-Digit TOTP Generator (RFC 6238)')}
                    </h2>
                    <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                      {t('支持粘贴 Base32 Secret 或完整 ', 'Paste a Base32 secret or full ')}
                      <span className="font-mono">otpauth://totp/...</span>
                      {t(' 链接，自动提取并每秒同步读码。', ' URI to decode and sync every second.')}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="shrink-0"
                    onClick={() => {
                      const rnd = generateRandomBase32(16);
                      setTotpSecret(rnd);
                      setTotpLabel(
                        `${t('测试密钥', 'Test Key')} ${new Date().toLocaleTimeString(isEn ? 'en-US' : 'zh-CN', { hour12: false })}`
                      );
                    }}
                  >
                    <Dices className="h-3.5 w-3.5" />
                    <span>{t('随机密钥', 'Random Key')}</span>
                  </Button>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input
                    value={totpLabel}
                    onChange={(e) => setTotpLabel(e.target.value)}
                    placeholder={t('备注名（如 GitHub / OpenAI）', 'Label (e.g. GitHub / OpenAI)')}
                    className="h-8.5 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs focus:border-[var(--accent-border)] focus:outline-none dark:border-zinc-700 dark:bg-zinc-950"
                  />
                  <input
                    value={totpSecret}
                    onChange={(e) => handleTotpSecretChange(e.target.value)}
                    placeholder={t('Base32 Secret 或 otpauth://totp/...', 'Base32 Secret or otpauth://totp/...')}
                    className="h-8.5 rounded-lg border border-zinc-200 bg-white px-2.5 font-mono text-xs focus:border-[var(--accent-border)] focus:outline-none sm:col-span-2 dark:border-zinc-700 dark:bg-zinc-950"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-900/60">
                  <div className="flex items-center gap-4">
                    <div className="relative flex h-14 w-14 shrink-0 items-center justify-center">
                      <svg className="h-14 w-14 -rotate-90" viewBox="0 0 48 48">
                        <circle
                          cx="24"
                          cy="24"
                          r="20"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="3.5"
                          className="text-zinc-200 dark:text-zinc-800"
                        />
                        <circle
                          cx="24"
                          cy="24"
                          r="20"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="3.5"
                          strokeDasharray={125.66}
                          strokeDashoffset={125.66 * (1 - totpCountdown / 30)}
                          strokeLinecap="round"
                          className={cn(
                            'transition-all duration-500',
                            totpCountdown <= 5 ? 'text-rose-500' : 'text-blue-500'
                          )}
                        />
                      </svg>
                      <span className="absolute font-mono text-xs font-semibold tabular-nums text-zinc-700 dark:text-zinc-200">
                        {totpCountdown}s
                      </span>
                    </div>

                    <div>
                      <div className="flex items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                        <span>{t('当前 6 位动态验证码', 'Current 6-Digit Code')}</span>
                        {totpError && <Badge tone="rose">{t('密钥格式无效', 'Invalid Secret')}</Badge>}
                      </div>
                      <div className="mt-0.5 whitespace-nowrap font-mono text-2xl font-bold tracking-[0.14em] tabular-nums text-zinc-950 xl:text-3xl dark:text-zinc-50">
                        {totpRes ? `${totpRes.code.slice(0, 3)} ${totpRes.code.slice(3)}` : '--- ---'}
                      </div>
                      {totpError ? (
                        <div className="mt-0.5 text-[11px] text-rose-500">{totpError}</div>
                      ) : (
                        <div className="mt-0.5 font-mono text-[10px] text-zinc-400">
                          {t('HMAC-SHA1 · 30s 步长 · 本地纯算零上报', 'HMAC-SHA1 · 30s step · Local offline compute')}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {totpRes && <CopyButton text={totpRes.code} label={t('复制验证码', 'Copy Code')} />}
                    <Button variant="primary" size="sm" onClick={saveCurrentTotp} disabled={!totpSecret.trim()}>
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t('收藏此密钥', 'Save Secret')}</span>
                    </Button>
                  </div>
                </div>
              </Card>

              {/* 批量导入台（填充左下区域 + 实战批量入库刚需） */}
              <Card className="flex min-h-0 flex-1 flex-col p-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                      <Upload className="h-3.5 w-3.5 text-blue-500" />
                      <span>{t('批量导入 2FA 密钥至本机库', 'Bulk Import 2FA Secrets')}</span>
                    </h3>
                    <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                      {t('每行一条，自动兼容 ', 'One per line. Supports ')}
                      <span className="font-mono">{t('备注:SECRET', 'Label:SECRET')}</span>
                      {t('、', ', ')}
                      <span className="font-mono">{t('邮箱----密码----SECRET', 'email----pass----SECRET')}</span>
                      {t('、', ', ')}
                      <span className="font-mono">otpauth://</span>
                      {t(' 或裸密钥。', ' or raw Base32.')}
                    </p>
                  </div>
                  {parsedBatchEntries.length > 0 && (
                    <Badge tone="blue" className="shrink-0">
                      {t(`已识别 ${parsedBatchEntries.length} 条`, `Detected ${parsedBatchEntries.length}`)}
                    </Badge>
                  )}
                </div>

                <textarea
                  value={totpBatchText}
                  onChange={(e) => setTotpBatchText(e.target.value)}
                  placeholder={t(
                    `示例（每行一条）：\nGitHub:JBSWY3DPEHPK3PXP\nuser@outlook.com----Pass123----MZXW6YTBOI======\notpauth://totp/Cloudflare:demo@example.com?secret=NB2W45DFOIZA`,
                    `Examples (one per line):\nGitHub:JBSWY3DPEHPK3PXP\nuser@outlook.com----Pass123----MZXW6YTBOI======\notpauth://totp/Cloudflare:demo@example.com?secret=NB2W45DFOIZA`
                  )}
                  className="stream-scroller mt-2.5 min-h-[100px] flex-1 resize-none rounded-lg border border-zinc-200 bg-zinc-50/70 p-2.5 font-mono text-xs leading-relaxed text-zinc-800 placeholder:text-zinc-400 focus:border-[var(--accent-border)] focus:bg-white focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200 dark:focus:bg-zinc-950"
                />

                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-zinc-400">
                    {t('仅存当前浏览器 localStorage，不落盘服务器', 'Saved in browser localStorage only; never sent to server')}
                  </span>
                  <div className="flex items-center gap-2">
                    {totpBatchText.trim() && (
                      <Button variant="secondary" size="sm" onClick={() => setTotpBatchText('')}>
                        {t('清空', 'Clear')}
                      </Button>
                    )}
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={parsedBatchEntries.length === 0}
                      onClick={handleBatchImportTotp}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t('批量收藏', 'Bulk Save')} ({parsedBatchEntries.length})</span>
                    </Button>
                  </div>
                </div>
              </Card>
            </div>

            {/* 右栏：本机 2FA 收藏库（带实时动态口令直读，独立滚动适配大批量密钥） */}
            <Card className="flex min-h-[280px] flex-col p-4 lg:col-span-5 lg:min-h-0">
              <div className="flex shrink-0 items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                      {t('本机 2FA 实时看板', 'Local 2FA Live Board')} ({savedTotps.length})
                    </h3>
                    {savedTotps.length > 0 && (
                      <span
                        className={cn(
                          'rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums',
                          totpCountdown <= 5
                            ? 'border-rose-500/40 bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400'
                            : 'border-zinc-200 bg-zinc-50 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400'
                        )}
                      >
                        {totpCountdown}s
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                    {t('每条收藏实时同步 30s 动态口令，点选即可切入左侧解码台。', 'Syncs 30s OTP codes live. Click any entry to load it in the decoder.')}
                  </p>
                </div>
                {savedTotps.length > 0 && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <CopyButton text={allSavedTotpExport} label={t('全部复制', 'Copy All')} />
                    <button
                      type="button"
                      onClick={() => void clearAllSavedTotps()}
                      className="flex h-7 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 text-[11px] font-medium text-zinc-500 transition-colors hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-rose-900 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 cursor-pointer"
                      title={t('清空全部收藏', 'Clear all saved')}
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>{t('清空', 'Clear')}</span>
                    </button>
                  </div>
                )}
              </div>

              {savedTotps.length > 0 && (
                <div className="relative mt-2.5 shrink-0">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                  <input
                    value={totpSearch}
                    onChange={(e) => setTotpSearch(e.target.value)}
                    placeholder={t(`在 ${savedTotps.length} 条密钥中按备注名或前缀筛选...`, `Filter ${savedTotps.length} saved secrets by label or prefix...`)}
                    className="h-8 w-full rounded-lg border border-zinc-200 bg-white pr-2.5 pl-8 text-xs focus:border-[var(--accent-border)] focus:outline-none dark:border-zinc-800 dark:bg-zinc-950"
                  />
                </div>
              )}

              <div className="stream-scroller mt-2.5 min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
                {savedTotps.length === 0 ? (
                  <div className="flex h-full min-h-[220px] flex-col items-center justify-center rounded-xl border border-dashed border-zinc-200 px-4 py-8 text-center dark:border-zinc-800">
                    <KeySquare className="h-7 w-7 text-zinc-300 dark:text-zinc-700" />
                    <div className="mt-2 text-xs font-medium text-zinc-600 dark:text-zinc-300">
                      {t('暂无收藏的 2FA 密钥', 'No saved 2FA secrets')}
                    </div>
                    <p className="mt-1 max-w-[240px] text-[11px] text-zinc-400">
                      {t(
                        '在左侧单条收藏或批量粘贴导入，即可在此同屏查看多账号实时动态口令。',
                        'Save or bulk-import secrets on the left to monitor multiple live OTP codes here.'
                      )}
                    </p>
                    <Button variant="secondary" size="sm" className="mt-3" onClick={saveCurrentTotp}>
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t('收藏当前密钥体验看板', 'Save Current Secret')}</span>
                    </Button>
                  </div>
                ) : filteredSavedTotps.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-zinc-200 py-8 text-center text-xs text-zinc-400 dark:border-zinc-800">
                    {t('无匹配的收藏密钥', 'No matching saved secrets')}
                  </div>
                ) : (
                  filteredSavedTotps.map((item) => {
                    const active = normalizeBase32(totpSecret) === normalizeBase32(item.secret);
                    const liveCode = savedTotpCodes[item.id];
                    return (
                      <div
                        key={item.id}
                        className={cn(
                          'flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors',
                          active
                            ? 'border-blue-500/50 bg-blue-50/60 dark:border-blue-500/40 dark:bg-blue-500/10'
                            : 'border-zinc-200/80 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/40'
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setTotpSecret(item.secret);
                            setTotpLabel(item.label);
                          }}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="truncate text-xs font-medium leading-4 text-zinc-900 dark:text-zinc-100">
                            {item.label}
                          </div>
                          <div className="truncate font-mono text-[10px] leading-3.5 text-zinc-400">
                            {maskTotpSecret(item.secret)}
                          </div>
                        </button>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {liveCode && (
                            <span
                              className={cn(
                                'font-mono text-sm font-semibold tracking-wider tabular-nums',
                                totpCountdown <= 5
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-zinc-900 dark:text-zinc-100'
                              )}
                            >
                              {liveCode.slice(0, 3)} {liveCode.slice(3)}
                            </span>
                          )}
                          {liveCode && <CopyButton text={liveCode} />}
                          <button
                            type="button"
                            onClick={() => void removeSavedTotp(item.id)}
                            className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 cursor-pointer"
                            title={t('删除收藏', 'Delete secret')}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </Card>
          </div>
        )}

        {/* ==================== TAB 3: 扩展资质四合一套装（2×2 满屏同显，顶栏固定） ==================== */}
        {tab === 'extras' && meta?.features.tools_extras && (
          <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
            <Card className="flex shrink-0 flex-wrap items-center justify-between gap-2 p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <SelectMenu
                  size="sm"
                  value={extraCountry}
                  onChange={(v) => {
                    setExtraCountry(v);
                    void generateAllExtras({ country: v });
                  }}
                  options={countryOptions}
                  className="w-52 shrink-0"
                />
                {extraCountry === 'US' && (
                  <SelectMenu
                    size="sm"
                    value={extraState}
                    onChange={(v) => {
                      setExtraState(v);
                      void generateAllExtras({ state: v });
                    }}
                    className="w-28 shrink-0"
                    options={(usStatesList.length ? usStatesList : ['DE', 'CA', 'NY', 'TX', 'OR', 'MT']).map((st) => ({
                      value: st,
                      label: `US · ${st}`,
                    }))}
                  />
                )}
                <SelectMenu
                  size="sm"
                  value={extraPlatform}
                  onChange={(v) => {
                    setExtraPlatform(v);
                    void fetchSingleExtra('hardware', { platform: v });
                  }}
                  className="w-56 shrink-0"
                  options={HARDWARE_PLATFORMS}
                />
              </div>
              <div className="flex items-center gap-2">
                {Object.keys(extrasBundle).length > 0 && (
                  <CopyButton text={fullExtrasJson} label={t('全部复制 JSON', 'Copy All JSON')} />
                )}
                <Button
                  variant="primary"
                  size="sm"
                  disabled={anyExtraLoading}
                  onClick={() => void generateAllExtras()}
                >
                  <Sparkles className={cn('h-3.5 w-3.5', anyExtraLoading && 'animate-spin')} />
                  <span>{anyExtraLoading ? t('生成中…', 'Generating...') : t('全部换一批', 'Regenerate All')}</span>
                </Button>
              </div>
            </Card>

            {/* 2×2 四卡联动展示：税号 + 手机 + 证件 + 硬件指纹 */}
            <div className="stream-scroller min-h-0 flex-1 overflow-y-auto pr-0.5 pb-1">
              <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
              {(
                [
                  {
                    kind: 'tax' as ExtraKind,
                    title: t('企业税号 / VAT / DUNS', 'Tax ID / VAT / DUNS'),
                    badge: extraCountry,
                    icon: <Building2 className="h-3.5 w-3.5 text-blue-500" />,
                    rows: [
                      { k: t('税号类型', 'Tax Type'), v: strField(extrasBundle.tax, 'tax_type') },
                      { k: t('标准格式税号', 'Formatted Tax ID'), v: strField(extrasBundle.tax, 'tax_id_formatted') },
                      { k: t('原始税号', 'Raw Tax ID'), v: strField(extrasBundle.tax, 'tax_id') },
                      { k: t('邓白氏编码 (DUNS)', 'DUNS Number'), v: strField(extrasBundle.tax, 'duns_number') },
                      { k: t('公司注册号', 'Company Reg #'), v: strField(extrasBundle.tax, 'company_reg_number') },
                      { k: t('增值税号 (VAT)', 'VAT Number'), v: strField(extrasBundle.tax, 'vat_number') || '—' },
                    ],
                  },
                  {
                    kind: 'phone' as ExtraKind,
                    title: t('E.164 国际手机号码', 'E.164 Phone Number'),
                    badge: strField(extrasBundle.phone, 'country_code') || extraCountry,
                    icon: <Phone className="h-3.5 w-3.5 text-emerald-500" />,
                    rows: [
                      { k: t('E.164 国际标准号', 'E.164 Format'), v: strField(extrasBundle.phone, 'e164') },
                      { k: t('本地格式化号码', 'National Format'), v: strField(extrasBundle.phone, 'formatted_national') },
                      { k: t('纯数字号码', 'Digits Only'), v: strField(extrasBundle.phone, 'national_number') },
                      {
                        k: t('国家 / 国际区号', 'Country / Dial Code'),
                        v: extrasBundle.phone
                          ? `${strField(extrasBundle.phone, 'country_name') || extraCountry} (${strField(extrasBundle.phone, 'country_code') || '—'})`
                          : '',
                      },
                      {
                        k: t('运营商特征', 'Carrier Hint'),
                        v: strField(extrasBundle.phone, 'carrier_hint') || '—',
                        span2: true,
                      },
                    ],
                  },
                  {
                    kind: 'idcard' as ExtraKind,
                    title: t('护照 / 驾照 / 身份编码', 'Passport / DL / National ID'),
                    badge:
                      extraCountry === 'US'
                        ? `US · ${strField(extrasBundle.idcard, 'state_code') || extraState}`
                        : extraCountry,
                    icon: <IdCard className="h-3.5 w-3.5 text-amber-500" />,
                    rows: [
                      { k: t('证件类型', 'ID Type'), v: strField(extrasBundle.idcard, 'id_type') },
                      { k: t('证件号（格式化）', 'ID (Formatted)'), v: strField(extrasBundle.idcard, 'id_number_formatted') },
                      { k: t('原始证件编号', 'Raw ID Number'), v: strField(extrasBundle.idcard, 'id_number') },
                      { k: t('护照编号', 'Passport Number'), v: strField(extrasBundle.idcard, 'passport_number') },
                      { k: t('驾照编号', 'Driver License'), v: strField(extrasBundle.idcard, 'driver_license') },
                      {
                        k: t('签发地区 / 州', 'Issuing Region / State'),
                        v: extrasBundle.idcard
                          ? strField(extrasBundle.idcard, 'state_code') || strField(extrasBundle.idcard, 'country_code') || extraCountry
                          : '',
                      },
                    ],
                  },
                  {
                    kind: 'hardware' as ExtraKind,
                    title: t('硬件 / WebGL / GPU 指纹', 'Hardware / WebGL / GPU Fingerprint'),
                    badge: strField(extrasBundle.hardware, 'os_platform') || extraPlatform,
                    icon: <Cpu className="h-3.5 w-3.5 text-violet-500" />,
                    rows: [
                      {
                        k: t('CPU / 内存', 'CPU / Memory'),
                        v: extrasBundle.hardware
                          ? `${strField(extrasBundle.hardware, 'cpu_cores')} ${t('核', 'cores')} · ${strField(extrasBundle.hardware, 'device_memory_gb')} GB RAM`
                          : '',
                      },
                      {
                        k: t('屏幕分辨率 / DPR', 'Screen / DPR'),
                        v: extrasBundle.hardware
                          ? `${strField(extrasBundle.hardware, 'screen_width')}×${strField(extrasBundle.hardware, 'screen_height')} · DPR ${strField(extrasBundle.hardware, 'device_pixel_ratio')}`
                          : '',
                      },
                      {
                        k: t('时区 / 区域语言', 'Timezone / Locale'),
                        v: extrasBundle.hardware
                          ? `${strField(extrasBundle.hardware, 'timezone_id')} · ${strField(extrasBundle.hardware, 'locale')}`
                          : '',
                      },
                      {
                        k: t('WebGL 厂商 / 采样率', 'WebGL Vendor / Audio'),
                        v: extrasBundle.hardware
                          ? `${strField(extrasBundle.hardware, 'webgl_vendor')} · ${strField(extrasBundle.hardware, 'audio_sample_rate')}Hz`
                          : '',
                      },
                      {
                        k: t('WebGL GPU 渲染器', 'WebGL GPU Renderer'),
                        v: strField(extrasBundle.hardware, 'webgl_renderer'),
                        span2: true,
                      },
                    ],
                  },
                ] as Array<{
                  kind: ExtraKind;
                  title: string;
                  badge: string;
                  icon: React.ReactNode;
                  rows: Array<{ k: string; v: string; span2?: boolean }>;
                }>
              ).map((section) => {
                const rawObj = extrasBundle[section.kind];
                const loading = Boolean(extrasLoading[section.kind]);
                const supportedSet = EXTRA_SUPPORTED_COUNTRIES[section.kind];
                const unsupported = Boolean(supportedSet && !supportedSet.has(extraCountry));
                return (
                  <Card key={section.kind} className="p-3">
                    <div className="flex items-center justify-between gap-2 border-b border-zinc-100 pb-2 dark:border-zinc-800/80">
                      <div className="flex min-w-0 items-center gap-2">
                        {section.icon}
                        <span className="truncate text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                          {section.title}
                        </span>
                        <Badge tone="neutral" className="shrink-0 font-mono">
                          {unsupported ? `${extraCountry} · ${t('暂不支持', 'N/A')}` : section.badge}
                        </Badge>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void fetchSingleExtra(section.kind)}
                          disabled={loading || unsupported}
                          title={unsupported ? t('当前国家暂不支持该项', 'Not supported for selected country') : t('单独刷新此项', 'Regenerate this section')}
                          className="flex h-7 w-7 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-500 transition-colors hover:bg-zinc-50 hover:text-zinc-900 disabled:opacity-45 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                        >
                          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
                        </button>
                        {rawObj && <CopyButton text={JSON.stringify(rawObj, null, 2)} label="JSON" />}
                      </div>
                    </div>

                    <div className="mt-2 grid grid-cols-1 gap-1.5 text-xs sm:grid-cols-2">
                      {section.rows.map((row) => (
                        <div
                          key={row.k}
                          className={cn(
                            'flex items-center justify-between gap-2 rounded-lg border border-zinc-200/70 bg-zinc-50/70 px-2.5 py-1.5 dark:border-zinc-800/70 dark:bg-zinc-900/60',
                            row.span2 && 'sm:col-span-2'
                          )}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-[10px] leading-3.5 text-zinc-400">{row.k}</div>
                            <div
                              className="truncate font-mono text-[11px] font-medium leading-4 text-zinc-800 dark:text-zinc-200"
                              title={row.v}
                            >
                              {row.v || (loading ? t('生成中…', 'Generating...') : '—')}
                            </div>
                          </div>
                          {row.v && row.v !== '—' && <CopyButton text={row.v} />}
                        </div>
                      ))}
                    </div>
                  </Card>
                );
              })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
