import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type LanguageMode = 'auto' | 'zh' | 'en';
export type ResolvedLang = 'zh' | 'en';

export const LANG_STORAGE_KEY = 'ar_studio_lang_v1';
export const LANG_CHANGE_EVENT = 'ar-studio-lang-change';

const VALID_MODES = new Set<string>(['auto', 'zh', 'en']);

export function detectBrowserLang(): ResolvedLang {
  if (typeof navigator === 'undefined') return 'zh';
  const list = Array.isArray(navigator.languages) && navigator.languages.length > 0
    ? navigator.languages
    : [navigator.language || 'zh-CN'];
  for (const raw of list) {
    const low = String(raw || '').trim().toLowerCase();
    if (!low) continue;
    if (low === 'zh' || low.startsWith('zh-') || low.startsWith('zh_')) {
      return 'zh';
    }
    return 'en';
  }
  return 'zh';
}

export function loadLanguageMode(): LanguageMode {
  try {
    const raw = localStorage.getItem(LANG_STORAGE_KEY);
    if (raw && VALID_MODES.has(raw)) {
      return raw as LanguageMode;
    }
  } catch {
    // ignore storage errors
  }
  return 'auto';
}

export function resolveLang(mode: LanguageMode): ResolvedLang {
  if (mode === 'zh' || mode === 'en') return mode;
  return detectBrowserLang();
}

export function applyLangToDom(lang: ResolvedLang): void {
  if (typeof document === 'undefined') return;
  const doc = document.documentElement;
  doc.lang = lang === 'en' ? 'en' : 'zh-CN';
  doc.dataset.lang = lang;
}

export function saveLanguageMode(mode: LanguageMode): ResolvedLang {
  const safe: LanguageMode = VALID_MODES.has(mode) ? mode : 'auto';
  const resolved = resolveLang(safe);
  applyLangToDom(resolved);
  try {
    localStorage.setItem(LANG_STORAGE_KEY, safe);
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LANG_CHANGE_EVENT, { detail: { mode: safe, lang: resolved } }));
  }
  return resolved;
}

export function getCurrentLang(): ResolvedLang {
  if (typeof document !== 'undefined') {
    const ds = document.documentElement.dataset.lang;
    if (ds === 'en' || ds === 'zh') return ds;
  }
  return resolveLang(loadLanguageMode());
}

/** 非 React 组件环境下快速按当前语言取值。 */
export function tr(zh: string, en: string): string {
  return getCurrentLang() === 'en' ? en : zh;
}

export function localizeMetaSubtitle(
  edition: string | undefined,
  subtitle: string | undefined,
  lang: ResolvedLang
): string {
  if (lang !== 'en') return subtitle || '控制平面';
  if (edition === 'community') return 'Open-Source Workbench';
  if (edition === 'pro') return 'Commercial Pro Console';
  if (edition === 'mother') return 'Mother Control Plane';
  const exact: Record<string, string> = {
    开源社区工作台: 'Open-Source Workbench',
    商业会员尊享控制台: 'Commercial Pro Console',
    母港总控中枢: 'Mother Control Plane',
    控制平面: 'Control Plane',
  };
  return (subtitle && exact[subtitle]) || subtitle || 'Control Plane';
}

export function getEditionDocumentTitle(
  edition: string | undefined,
  brand: string | undefined,
  subtitle: string | undefined,
  demoMode: boolean | undefined,
  lang: ResolvedLang
): string {
  if (demoMode) {
    return lang === 'en'
      ? 'RegisterHub · Live Interactive Demo (Studio UI)'
      : 'RegisterHub · 在线交互演示 (Studio UI)';
  }
  const safeBrand = brand || (edition === 'community' ? 'RegisterHub' : edition === 'pro' ? 'RegisterHub Pro' : 'AutoRegister Studio');
  const safeSub = localizeMetaSubtitle(edition, subtitle, lang);
  return `${safeBrand} · ${safeSub}`;
}

const RUNTIME_EXACT_EN: Record<string, string> = {
  在线: 'Online',
  离线: 'Offline',
  就绪: 'Ready',
  运行中: 'Running',
  空闲: 'Idle',
  待机: 'Standby',
  已完成: 'Done',
  已停止: 'Stopped',
  失败: 'Failed',
  成功: 'Success',
  正常: 'Healthy',
  异常: 'Degraded',
  未探测: 'Not probed',
  未配置: 'Not configured',
  已配置: 'Configured',
  暂无数据: 'No data',
  已复制: 'Copied',
  保存成功: 'Saved',
  已保存: 'Saved',
  已删除: 'Deleted',
  已刷新: 'Refreshed',
  加载中: 'Loading',
  正在加载: 'Loading...',
  连接失败: 'Connection failed',
  操作成功: 'Operation succeeded',
  操作失败: 'Operation failed',
  请求失败: 'Request failed',
  演示模式: 'Demo Mode',
  主力产线: 'Primary',
  高价值: 'High Value',
  待调优: 'Needs Tuning',
  易风控: 'Strict Anti-Bot',
  低频备用: 'Standby',
};

const RUNTIME_PREFIX_EN: Array<[string, string]> = [
  ['无法连接后端控制平面', 'Unable to connect to backend control plane'],
  ['演示模式：', 'Demo Mode: '],
  ['已复制 ', 'Copied '],
  ['复制失败：', 'Copy failed: '],
  ['保存失败：', 'Save failed: '],
  ['加载失败：', 'Load failed: '],
  ['刷新失败：', 'Refresh failed: '],
  ['删除失败：', 'Delete failed: '],
  ['导入成功', 'Imported'],
  ['导入失败：', 'Import failed: '],
  ['探测失败：', 'Probe failed: '],
  ['检测失败：', 'Check failed: '],
  ['测试失败：', 'Test failed: '],
  ['导出成功', 'Exported'],
  ['导出失败：', 'Export failed: '],
  ['启动失败：', 'Launch failed: '],
  ['停止失败：', 'Stop failed: '],
];

/** 对后端/演示脚本返回的高频短态文案执行轻量中->英本地化，不影响英文原句、URL 或代码。 */
export function localizeRuntimeText(text: string | null | undefined, lang?: ResolvedLang): string {
  const raw = String(text ?? '');
  if (!raw) return '';
  const eff = lang ?? getCurrentLang();
  if (eff !== 'en') return raw;
  const trimmed = raw.trim();
  if (RUNTIME_EXACT_EN[trimmed]) return RUNTIME_EXACT_EN[trimmed];
  for (const [zhPrefix, enPrefix] of RUNTIME_PREFIX_EN) {
    if (trimmed.startsWith(zhPrefix)) {
      return enPrefix + trimmed.slice(zhPrefix.length);
    }
  }
  return raw;
}

export interface I18nContextValue {
  mode: LanguageMode;
  lang: ResolvedLang;
  isEn: boolean;
  isZh: boolean;
  setMode: (mode: LanguageMode) => void;
  toggleLang: () => void;
  t: (zh: string, en: string) => string;
  localizeText: (text: string | null | undefined) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<LanguageMode>(() => loadLanguageMode());
  const [lang, setLang] = useState<ResolvedLang>(() => {
    const initial = resolveLang(loadLanguageMode());
    applyLangToDom(initial);
    return initial;
  });

  useEffect(() => {
    const resolved = saveLanguageMode(mode);
    setLang(resolved);
  }, [mode]);

  useEffect(() => {
    if (mode !== 'auto' || typeof window === 'undefined') return;
    const onBrowserLangChange = () => {
      const next = detectBrowserLang();
      applyLangToDom(next);
      setLang(next);
    };
    window.addEventListener('languagechange', onBrowserLangChange);
    return () => window.removeEventListener('languagechange', onBrowserLangChange);
  }, [mode]);

  const setMode = useCallback((nextMode: LanguageMode) => {
    setModeState(nextMode);
  }, []);

  const toggleLang = useCallback(() => {
    setModeState((prev) => {
      const current = resolveLang(prev);
      return current === 'en' ? 'zh' : 'en';
    });
  }, []);

  const isEn = lang === 'en';
  const isZh = lang === 'zh';

  const t = useCallback((zh: string, en: string) => (lang === 'en' ? en : zh), [lang]);
  const localizeText = useCallback(
    (text: string | null | undefined) => localizeRuntimeText(text, lang),
    [lang]
  );

  const value = useMemo<I18nContextValue>(
    () => ({ mode, lang, isEn, isZh, setMode, toggleLang, t, localizeText }),
    [mode, lang, isEn, isZh, setMode, toggleLang, t, localizeText]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (ctx) return ctx;
  const fallbackLang = getCurrentLang();
  return {
    mode: loadLanguageMode(),
    lang: fallbackLang,
    isEn: fallbackLang === 'en',
    isZh: fallbackLang === 'zh',
    setMode: (next) => {
      saveLanguageMode(next);
    },
    toggleLang: () => {
      saveLanguageMode(getCurrentLang() === 'en' ? 'zh' : 'en');
    },
    t: (zh, en) => (fallbackLang === 'en' ? en : zh),
    localizeText: (text) => localizeRuntimeText(text, fallbackLang),
  };
}
