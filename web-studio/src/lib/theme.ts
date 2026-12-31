export type ThemeMode = 'light' | 'dark' | 'system';
export type PaletteId = 'graphite' | 'nord' | 'everforest' | 'sakura' | 'tokyo' | 'mocha';
export type SidebarStyle = 'floating' | 'inset';
export type TableDensity = 'comfortable' | 'compact';

export interface PalettePresetMeta {
  id: PaletteId;
  name: string;
  nameEn: string;
  tag: string;
  tagEn: string;
  desc: string;
  descEn: string;
  lightDesc: string;
  lightDescEn: string;
  swatches: {
    dark: [string, string, string];
    light: [string, string, string];
  };
}

export const PALETTE_PRESETS: PalettePresetMeta[] = [
  {
    id: 'graphite',
    name: '碳素灰',
    nameEn: 'Graphite',
    tag: '默认黑白',
    tagEn: 'Monochrome',
    desc: '柔和炭绒暗底配哑光柔白字，层次清晰，深夜久看不晃眼',
    descEn: 'Soft matte charcoal surfaces with crisp neutral ink for long dark-mode sessions',
    lightDesc: '温润雾白纸感底配深炭墨字，层次分明，日间久看不刺眼',
    lightDescEn: 'Warm paper-white canvas with deep graphite ink for glare-free daytime reading',
    swatches: {
      dark: ['#151518', '#202025', '#cbccd2'],
      light: ['#ededf0', '#f7f7f9', '#2b2b31'],
    },
  },
  {
    id: 'nord',
    name: '极地冰蓝',
    nameEn: 'Arctic Frost',
    tag: 'Nord',
    tagEn: 'Nord',
    desc: '沉稳冷岩炭底配雾光冰川青蓝，干净护眼无荧光眩光',
    descEn: 'Cool slate surfaces paired with muted glacial cyan accents',
    lightDesc: '清透冰川雾蓝浅底配冷岩深蓝字，清爽通透无眩光',
    lightDescEn: 'Airy frost-blue surfaces with deep arctic navy typography',
    swatches: {
      dark: ['#141920', '#1f2732', '#66aec4'],
      light: ['#eaeff5', '#f6f8fb', '#2b79a6'],
    },
  },
  {
    id: 'everforest',
    name: '森系青苔',
    nameEn: 'Everforest',
    tag: 'Everforest',
    tagEn: 'Everforest',
    desc: '温润松林暗底配柔和翠绿与柔白字，既无黄雾也不刺眼',
    descEn: 'Calming pine-forest dark surfaces with gentle moss emerald accents',
    lightDesc: '自然晨雾青瓷浅底配松针深绿字，温润舒缓护眼',
    lightDescEn: 'Soft celadon morning mist with deep pine green accents',
    swatches: {
      dark: ['#141a18', '#1f2925', '#56ad80'],
      light: ['#ebf1ee', '#f6f9f7', '#288a60'],
    },
  },
  {
    id: 'sakura',
    name: '樱花柔粉',
    nameEn: 'Rosé Mist',
    tag: 'Rosé Pine',
    tagEn: 'Rosé Pine',
    desc: '柔和丝绒夜幕配哑光樱花粉，温润通透不晃眼',
    descEn: 'Velvety plum-dark surfaces paired with understated dusty rose',
    lightDesc: '轻盈落樱暖雾浅底配浆果深褐字，柔和雅致不甜腻',
    lightDescEn: 'Delicate warm blossom tint with refined berry-toned accents',
    swatches: {
      dark: ['#16131b', '#221d2a', '#d986a3'],
      light: ['#f5edf0', '#fbf7f9', '#c9537d'],
    },
  },
  {
    id: 'tokyo',
    name: '东京夜幕',
    nameEn: 'Tokyo Night',
    tag: 'Tokyo Night',
    tagEn: 'Tokyo Night',
    desc: '柔和午夜靛底配雾光矢车菊蓝，清晰耐看低眩光',
    descEn: 'Midnight indigo canvas accented with crisp cornflower blue',
    lightDesc: '冷冽晴空银灰浅底配靛蓝主色，干练利落高可读',
    lightDescEn: 'Clean silver-sky light canvas with sharp cobalt-indigo accents',
    swatches: {
      dark: ['#141620', '#1f2332', '#698fd9'],
      light: ['#eceef5', '#f7f8fc', '#3668c9'],
    },
  },
  {
    id: 'mocha',
    name: '摩卡柔紫',
    nameEn: 'Mocha Violet',
    tag: 'Catppuccin',
    tagEn: 'Catppuccin',
    desc: '柔和摩卡炭底配丝绒薰衣草紫，低反差护眼耐看',
    descEn: 'Low-glare mocha charcoal paired with soft velvet lavender',
    lightDesc: '丝滑燕麦奶雾浅底配薰衣草深紫，柔和细腻久看不累',
    lightDescEn: 'Smooth oat-milk light surfaces with rich lavender contrast',
    swatches: {
      dark: ['#15151f', '#20202f', '#a886db'],
      light: ['#efedf5', '#f8f7fc', '#7647c9'],
    },
  },
];

const VALID_PALETTE_IDS = new Set<string>(PALETTE_PRESETS.map((p) => p.id));

export type PasteSaveFormat = 'md' | 'txt';

export interface StudioPrefs {
  theme: ThemeMode;
  palette: PaletteId;
  sidebarStyle: SidebarStyle;
  density: TableDensity;
  sidebarCollapsed: boolean;
  autoRefresh: boolean;
  /** 后台会话进入待审批时，触发本地浏览器通知与轻提示音（默认关闭） */
  desktopNotifyOnApproval: boolean;
  /** 大段粘贴自动存为附件时的文件格式：默认 Markdown（可渲染），可切回纯文本 */
  pasteSaveFormat: PasteSaveFormat;
}

const PREFS_KEY = 'ar_studio_prefs_v1';
const THEME_KEY = 'ar_studio_theme';
const PALETTE_KEY = 'ar_studio_palette';

export const DEFAULT_PREFS: StudioPrefs = {
  theme: 'dark',
  palette: 'graphite',
  sidebarStyle: 'inset',
  density: 'comfortable',
  sidebarCollapsed: false,
  autoRefresh: false,
  desktopNotifyOnApproval: false,
  pasteSaveFormat: 'md',
};

export function normalizePaletteId(raw?: string | null): PaletteId {
  if (raw === 'gruvbox') return 'sakura';
  if (raw && VALID_PALETTE_IDS.has(raw)) {
    return raw as PaletteId;
  }
  return 'graphite';
}

export function normalizePasteSaveFormat(raw?: string | null): PasteSaveFormat {
  return raw === 'txt' ? 'txt' : 'md';
}

export function loadPrefs(): StudioPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<StudioPrefs>;
    return {
      ...DEFAULT_PREFS,
      ...parsed,
      desktopNotifyOnApproval: Boolean(parsed.desktopNotifyOnApproval),
      palette: normalizePaletteId(parsed.palette),
      pasteSaveFormat: normalizePasteSaveFormat(parsed.pasteSaveFormat),
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

let themeTransitionRaf: number | null = null;

function runWithoutTransitions(fn: () => void): void {
  if (typeof document === 'undefined') return;
  const doc = document.documentElement;
  if (themeTransitionRaf !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(themeTransitionRaf);
    themeTransitionRaf = null;
  }
  doc.classList.add('disable-transitions');
  fn();
  void doc.offsetHeight;
  if (typeof requestAnimationFrame === 'function') {
    themeTransitionRaf = requestAnimationFrame(() => {
      doc.classList.remove('disable-transitions');
      themeTransitionRaf = null;
    });
  } else {
    doc.classList.remove('disable-transitions');
  }
}

export function applyDensityToDom(density: TableDensity): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.density = density;
}

export function applyPaletteToDom(palette: PaletteId): void {
  if (typeof document === 'undefined') return;
  const next = normalizePaletteId(palette);
  const doc = document.documentElement;
  if (doc.dataset.palette !== next) {
    runWithoutTransitions(() => {
      doc.dataset.palette = next;
    });
  }
}

export function savePrefs(prefs: StudioPrefs): void {
  const safePalette = normalizePaletteId(prefs.palette);
  applyDensityToDom(prefs.density);
  applyPaletteToDom(safePalette);
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...prefs, palette: safePalette }));
    localStorage.setItem(THEME_KEY, prefs.theme);
    localStorage.setItem(PALETTE_KEY, safePalette);
  } catch {
    // ignore storage errors
  }
}

export function applyThemeToDom(theme: ThemeMode, palette?: PaletteId): void {
  if (typeof document === 'undefined') return;
  const doc = document.documentElement;
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = theme === 'dark' || (theme === 'system' && prefersDark);
  const nextScheme = isDark ? 'dark' : 'light';
  const nextPalette = palette ? normalizePaletteId(palette) : normalizePaletteId(doc.dataset.palette);
  const changed = doc.classList.contains('dark') !== isDark || doc.dataset.palette !== nextPalette;

  if (changed) {
    runWithoutTransitions(() => {
      doc.classList.toggle('dark', isDark);
      doc.style.colorScheme = nextScheme;
      doc.dataset.palette = nextPalette;
    });
  } else {
    doc.classList.toggle('dark', isDark);
    doc.style.colorScheme = nextScheme;
    doc.dataset.palette = nextPalette;
  }
}
