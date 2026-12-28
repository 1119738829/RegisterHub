/** Agent 对话页每会话独立草稿与活跃会话记忆（跨切会话隔离、跨切页与刷新保留）。 */

import { getViewCache, setViewCache } from './cache';
import type { AgentSessionUpload } from '../types';

export const NEW_SESSION_DRAFT_KEY = '__welcome__';

const DRAFTS_STORAGE_KEY = 'ar_agent_drafts_v1';
const ACTIVE_SESSION_STORAGE_KEY = 'ar_agent_active_session_v1';
const MAX_STORED_ENTRIES = 80;

export interface PersistedSessionMetaDraft {
  targetUrl?: string;
  instruction?: string;
}

export interface ComposerDraft {
  text: string;
  uploads: AgentSessionUpload[];
}

export interface PersistedAgentDrafts {
  composer: Record<string, string>;
  btw: Record<string, string>;
  meta: Record<string, PersistedSessionMetaDraft>;
  saved?: Record<string, ComposerDraft[]>;
  uploads?: Record<string, AgentSessionUpload[]>;
}

export type SavedActiveSession =
  | { mode: 'session'; id: string }
  | { mode: 'new'; fallbackId?: string }
  | null;

let draftsStorageOutOfSync = false;
let activeSessionStorageOutOfSync = false;

function cloneDrafts(d: PersistedAgentDrafts): PersistedAgentDrafts {
  return {
    composer: { ...d.composer },
    btw: { ...d.btw },
    meta: Object.fromEntries(Object.entries(d.meta).map(([k, v]) => [k, { ...v }])),
    saved: { ...d.saved },
    uploads: { ...d.uploads },
  };
}

// 只留已上传文件的引用。刷新后由所属会话重新生成预览地址。
function sanitizeUploads(raw: unknown): AgentSessionUpload[] {
  if (!Array.isArray(raw)) return [];
  const files: AgentSessionUpload[] = [];
  for (const file of raw) {
    if (typeof file?.path !== 'string' || !file.path || typeof file.name !== 'string' || !file.name) continue;
    files.push({
      name: file.name,
      path: file.path,
      size_bytes: Number.isSafeInteger(file.size_bytes) && file.size_bytes >= 0 ? file.size_bytes : 0,
      subpath: typeof file.subpath === 'string' ? file.subpath : undefined,
      mime: typeof file.mime === 'string' ? file.mime : undefined,
      is_image: typeof file.is_image === 'boolean' ? file.is_image : undefined,
    });
  }
  return files;
}

function sanitizeUploadMap(raw: unknown): Record<string, AgentSessionUpload[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries: [string, AgentSessionUpload[]][] = [];
  for (const [key, items] of Object.entries(raw)) {
    const files = sanitizeUploads(items);
    if (key && files.length) entries.push([key, files]);
  }
  return Object.fromEntries(entries);
}

function sanitizeSavedDrafts(raw: unknown): Record<string, ComposerDraft[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries: [string, ComposerDraft[]][] = [];
  for (const [key, items] of Object.entries(raw)) {
    if (!key || !Array.isArray(items)) continue;
    const saved: ComposerDraft[] = [];
    for (const item of items) {
      if (typeof item?.text !== 'string' || !Array.isArray(item.uploads)) continue;
      const uploads = sanitizeUploads(item.uploads);
      if (item.text.trim() || uploads.length) saved.push({ text: item.text, uploads });
    }
    if (saved.length) entries.push([key, saved]);
  }
  return Object.fromEntries(entries);
}

function sanitizeStringMap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof k === 'string' && k.length > 0 && typeof v === 'string' && v.trim().length > 0) {
      entries.push([k, v]);
    }
  }
  return Object.fromEntries(entries);
}

function sanitizeMetaMap(raw: unknown): Record<string, PersistedSessionMetaDraft> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries: Array<[string, PersistedSessionMetaDraft]> = [];
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof k !== 'string' || !k || !v || typeof v !== 'object' || Array.isArray(v)) continue;
    const rec = v as Record<string, unknown>;
    const targetUrl = typeof rec.targetUrl === 'string' ? rec.targetUrl : '';
    const instruction = typeof rec.instruction === 'string' ? rec.instruction : '';
    if (!targetUrl && !instruction) continue;
    entries.push([
      k,
      {
        ...(targetUrl ? { targetUrl } : {}),
        ...(instruction ? { instruction } : {}),
      },
    ]);
  }
  return Object.fromEntries(entries);
}

// 主输入与其附件、元数据同进同出。旁路输入和暂存的旧稿分别保存。
const draftGroups = [['composer', 'uploads', 'meta'], ['btw'], ['saved']] as const;

function cleanDrafts(raw?: Partial<PersistedAgentDrafts> | null): Required<PersistedAgentDrafts> {
  const result = {
    composer: sanitizeStringMap(raw?.composer),
    btw: sanitizeStringMap(raw?.btw),
    meta: sanitizeMetaMap(raw?.meta),
    saved: sanitizeSavedDrafts(raw?.saved),
    uploads: sanitizeUploadMap(raw?.uploads),
  };
  for (const group of draftGroups) {
    const ids = new Set(group.flatMap((field) => Object.keys(result[field])));
    if (ids.size <= MAX_STORED_ENTRIES) continue;
    const excess = ids.size - MAX_STORED_ENTRIES;
    ids.delete(NEW_SESSION_DRAFT_KEY);
    for (const sid of Array.from(ids).slice(0, excess)) {
      for (const field of group) delete result[field][sid];
    }
  }
  return result;
}

function readDrafts(storage: Storage): Required<PersistedAgentDrafts> | undefined {
  const raw = storage.getItem(DRAFTS_STORAGE_KEY);
  if (raw === null) return undefined;
  const draft = JSON.parse(raw);
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) throw new Error('Invalid draft record');
  return cleanDrafts(draft);
}

export function loadAgentDrafts(): PersistedAgentDrafts {
  if (draftsStorageOutOfSync) {
    const cached = getViewCache<PersistedAgentDrafts>('agent:persistedDrafts');
    if (cached) return cloneDrafts(cached);
  }
  try {
    // 同一会话可以在两个标签中分别编辑。刷新先读当前标签，新标签再取共享副本。
    let tab: PersistedAgentDrafts | undefined;
    try {
      if (typeof sessionStorage !== 'undefined') tab = readDrafts(sessionStorage);
    } catch {
      // 浏览器可能独立禁用标签页存储。
    }
    const next = tab ?? readDrafts(localStorage) ?? cleanDrafts();
    setViewCache('agent:persistedDrafts', next);
    return cloneDrafts(next);
  } catch {
    const cached = getViewCache<PersistedAgentDrafts>('agent:persistedDrafts');
    if (cached) return cloneDrafts(cached);
    return { composer: {}, btw: {}, meta: {} };
  }
}

export function saveAgentDrafts(drafts: PersistedAgentDrafts): void {
  const prior = getViewCache<PersistedAgentDrafts>('agent:persistedDrafts');
  const clean = cleanDrafts(drafts);
  const changes: { group: typeof draftGroups[number]; sid: string }[] = [];
  for (const group of draftGroups) {
    const ids = new Set(group.flatMap((field) => [...Object.keys(prior?.[field] ?? {}), ...Object.keys(clean[field])]));
    for (const sid of ids) {
      if (group.some((field) => JSON.stringify(prior?.[field]?.[sid]) !== JSON.stringify(clean[field][sid]))) {
        changes.push({ group, sid });
      }
    }
  }
  if (!changes.length) return;
  setViewCache('agent:persistedDrafts', clean);
  let tabSaved = false;
  try {
    // 空白也是本标签主动清稿的结果，不应在刷新时拿到其他标签的文字。
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(clean));
      tabSaved = true;
    }
  } catch {
    // 配额不足时另有共享持久副本和当前页面的内存副本。
  }
  try {
    // 不用本页在挂载时读到的完整旧快照覆盖其他会话。正文和附件必须成组更新。
    const shared = readDrafts(localStorage) ?? cleanDrafts();
    for (const { group, sid } of changes) {
      const cleared = group.every((field) => !Object.hasOwn(clean[field], sid));
      if (cleared && group.some((field) =>
        JSON.stringify(shared[field][sid]) !== JSON.stringify(prior?.[field]?.[sid]))) continue;
      for (const field of group) {
        const map: Record<string, unknown> = shared[field];
        delete map[sid];
        if (Object.hasOwn(clean[field], sid)) {
          Object.defineProperty(map, sid, { value: clean[field][sid], enumerable: true, configurable: true });
        }
      }
    }
    if (Object.values(shared).every((map) => !Object.keys(map).length)) {
      localStorage.removeItem(DRAFTS_STORAGE_KEY);
    } else {
      localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(cleanDrafts(shared)));
    }
    draftsStorageOutOfSync = !tabSaved && typeof sessionStorage !== 'undefined';
  } catch {
    // 损坏的持久记录或配额异常不能用截断、错配的草稿覆盖。
    draftsStorageOutOfSync = !tabSaved;
  }
}

export function hasPersistedNewSessionDraft(drafts: PersistedAgentDrafts): boolean {
  if (drafts.saved?.[NEW_SESSION_DRAFT_KEY]?.length) return true;
  if ((drafts.composer[NEW_SESSION_DRAFT_KEY] || '').trim()) return true;
  if ((drafts.btw[NEW_SESSION_DRAFT_KEY] || '').trim()) return true;
  const m = drafts.meta[NEW_SESSION_DRAFT_KEY];
  if (m && ((m.targetUrl || '').trim() || (m.instruction || '').trim())) return true;
  return false;
}

export function loadLastActiveSession(): SavedActiveSession {
  if (activeSessionStorageOutOfSync) {
    return getViewCache<SavedActiveSession>('agent:lastActiveSession');
  }
  try {
    const raw = sessionStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    if (!raw) {
      setViewCache('agent:lastActiveSession', null);
      return null;
    }
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.mode === 'session' && typeof parsed.id === 'string' && parsed.id.trim()) {
      const val: SavedActiveSession = { mode: 'session', id: parsed.id.trim() };
      setViewCache('agent:lastActiveSession', val);
      return val;
    }
    if (parsed.mode === 'new') {
      const fb = typeof parsed.fallbackId === 'string' && parsed.fallbackId.trim() ? parsed.fallbackId.trim() : undefined;
      const val: SavedActiveSession = fb ? { mode: 'new', fallbackId: fb } : { mode: 'new' };
      setViewCache('agent:lastActiveSession', val);
      return val;
    }
    return null;
  } catch {
    return getViewCache<SavedActiveSession>('agent:lastActiveSession');
  }
}

export function saveLastActiveSession(val: SavedActiveSession): void {
  setViewCache('agent:lastActiveSession', val);
  try {
    if (!val) {
      sessionStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
    } else {
      sessionStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(val));
    }
    activeSessionStorageOutOfSync = false;
  } catch {
    activeSessionStorageOutOfSync = true;
  }
}
