/** 母港桌面工作台个性化偏好（置顶、拖拽顺序、归档折叠、自定义标签/备注、视图模式、Key 星标）。 */

import { getCurrentLang } from './i18n';

export interface FleetWorkspaceState {
  pinned: string[];
  order: string[];
  archived: string[];
  tags: Record<string, string[]>;
  notes: Record<string, string>;
  viewMode: 'grid' | 'list';
}

export interface KeyFavoritesState {
  starred: string[];
  notes: Record<string, string>;
}

const FLEET_WS_KEY = 'ar_fleet_workspace_v1';
const KEY_FAV_KEY = 'ar_key_favorites_v1';

export const PRESET_SITE_TAGS: Array<{
  label: string;
  enLabel: string;
  tone: 'emerald' | 'violet' | 'amber' | 'rose' | 'neutral';
}> = [
  { label: '主力产线', enLabel: 'Primary', tone: 'emerald' },
  { label: '高价值', enLabel: 'High Value', tone: 'violet' },
  { label: '待调优', enLabel: 'Needs Tuning', tone: 'amber' },
  { label: '易风控', enLabel: 'Strict Anti-Bot', tone: 'rose' },
  { label: '低频备用', enLabel: 'Standby', tone: 'neutral' },
];

export function localizeSiteTag(label: string, isEn?: boolean): string {
  const useEn = isEn ?? getCurrentLang() === 'en';
  if (!useEn) return label;
  const hit = PRESET_SITE_TAGS.find((t) => t.label === label);
  return hit ? hit.enLabel : label;
}

export function tagTone(label: string): 'emerald' | 'violet' | 'amber' | 'rose' | 'blue' | 'neutral' {
  const hit = PRESET_SITE_TAGS.find((t) => t.label === label || t.enLabel === label);
  if (hit) return hit.tone;
  return 'blue';
}

const DEFAULT_FLEET_WS: FleetWorkspaceState = {
  pinned: [],
  order: [],
  archived: [],
  tags: {},
  notes: {},
  viewMode: 'grid',
};

export function loadFleetWorkspace(): FleetWorkspaceState {
  try {
    const raw = localStorage.getItem(FLEET_WS_KEY);
    if (!raw) return { ...DEFAULT_FLEET_WS };
    const obj = JSON.parse(raw) as Partial<FleetWorkspaceState>;
    return {
      pinned: Array.isArray(obj.pinned) ? obj.pinned.filter((x) => typeof x === 'string') : [],
      order: Array.isArray(obj.order) ? obj.order.filter((x) => typeof x === 'string') : [],
      archived: Array.isArray(obj.archived) ? obj.archived.filter((x) => typeof x === 'string') : [],
      tags: obj.tags && typeof obj.tags === 'object' ? obj.tags : {},
      notes: obj.notes && typeof obj.notes === 'object' ? obj.notes : {},
      viewMode: obj.viewMode === 'list' ? 'list' : 'grid',
    };
  } catch {
    return { ...DEFAULT_FLEET_WS };
  }
}

export function saveFleetWorkspace(state: FleetWorkspaceState): void {
  try {
    localStorage.setItem(FLEET_WS_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

export function loadKeyFavorites(): KeyFavoritesState {
  try {
    const raw = localStorage.getItem(KEY_FAV_KEY);
    if (!raw) return { starred: [], notes: {} };
    const obj = JSON.parse(raw) as Partial<KeyFavoritesState>;
    return {
      starred: Array.isArray(obj.starred) ? obj.starred.filter((x) => typeof x === 'string') : [],
      notes: obj.notes && typeof obj.notes === 'object' ? obj.notes : {},
    };
  } catch {
    return { starred: [], notes: {} };
  }
}

export function saveKeyFavorites(state: KeyFavoritesState): void {
  try {
    localStorage.setItem(KEY_FAV_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

/** 将数组中的 fromId 移动到 toId 所在位置。 */
export function reorderIds(list: string[], fromId: string, toId: string): string[] {
  if (fromId === toId) return list;
  const next = [...list];
  const fromIdx = next.indexOf(fromId);
  const toIdx = next.indexOf(toId);
  if (fromIdx === -1 || toIdx === -1) return list;
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}
