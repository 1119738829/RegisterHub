/**
 * 旁路提问 (/btw) 附件校验、队列整理与一键桥接主聊工具函数（纯逻辑，零 DOM 依赖）。
 */

import type { AgentSessionUpload, AgentSideQuestion, AgentSideQuestionQueueItem } from '../types';

export const BTW_MAX_TEXT_FILES = 3;
export const BTW_IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif)$/i;
export const BTW_TEXT_EXT_RE = /\.(?:py|txt|md|json|log|har|ya?ml|tsx?|js|csv)$/i;
export const BTW_ACCEPT_ATTR =
  '.png,.jpg,.jpeg,.webp,.gif,.py,.txt,.md,.json,.log,.har,.yaml,.yml,.ts,.tsx,.js,.csv,image/png,image/jpeg,image/webp,image/gif';

export function normalizeBtwAttachmentKey(item: Pick<AgentSessionUpload, 'path' | 'subpath' | 'name'>): string {
  const raw = String(item.subpath || item.path || item.name || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!raw) return '';
  return raw.includes('/') ? raw : `uploads/${raw}`;
}

export type BtwRestoreAttachmentPlan =
  | {
      ok: true;
      merged: AgentSessionUpload[];
      totalTextCount: number;
      maxTextFiles: number;
    }
  | {
      ok: false;
      currentTextCount: number;
      incomingTextCount: number;
      totalTextCount: number;
      maxTextFiles: number;
    };

/**
 * 合并待恢复的旁路附件并校验文本附件上限（默认 3 个）：
 * 超限时拒绝静默截断，返回 ok:false 供调用方明确提示且保持原草稿与原附件不变。
 */
export function planBtwRestoreAttachments(
  current: AgentSessionUpload[],
  toRestore: AgentSessionUpload[],
  maxTextFiles = BTW_MAX_TEXT_FILES
): BtwRestoreAttachmentPlan {
  const merged: AgentSessionUpload[] = [...current];
  const seenKeys = new Set<string>(current.map((item) => normalizeBtwAttachmentKey(item)).filter(Boolean));
  for (const item of toRestore) {
    const key = normalizeBtwAttachmentKey(item);
    if (key && seenKeys.has(key)) continue;
    if (key) seenKeys.add(key);
    merged.push(item);
  }
  const currentTextCount = splitBtwUploads(current).files.length;
  const incomingTextCount = splitBtwUploads(toRestore).files.length;
  const totalTextCount = splitBtwUploads(merged).files.length;
  if (totalTextCount > maxTextFiles) {
    return {
      ok: false,
      currentTextCount,
      incomingTextCount,
      totalTextCount,
      maxTextFiles,
    };
  }
  return {
    ok: true,
    merged,
    totalTextCount,
    maxTextFiles,
  };
}

export function isBtwImageFile(name?: string, mime?: string): boolean {
  if (typeof mime === 'string' && mime.toLowerCase().startsWith('image/')) return true;
  return BTW_IMAGE_EXT_RE.test(String(name || '').trim());
}

export function isBtwTextFile(name?: string): boolean {
  return BTW_TEXT_EXT_RE.test(String(name || '').trim());
}

export function isBtwAllowedFile(file: { name?: string; type?: string }): boolean {
  return isBtwImageFile(file.name, file.type) || isBtwTextFile(file.name);
}

export function splitBtwUploads(uploads: AgentSessionUpload[]): {
  images: AgentSessionUpload[];
  files: AgentSessionUpload[];
} {
  const images: AgentSessionUpload[] = [];
  const files: AgentSessionUpload[] = [];
  for (const item of uploads) {
    if (item.is_image === true || isBtwImageFile(item.name, item.mime)) {
      images.push(item);
    } else {
      files.push(item);
    }
  }
  return { images, files };
}

export function normalizeBtwFileNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    let name = '';
    if (typeof item === 'string') {
      name = item.trim();
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const rawName = typeof rec.name === 'string' ? rec.name.trim() : '';
      const rawSubpath = typeof rec.subpath === 'string' ? rec.subpath.trim() : '';
      name = rawName || (rawSubpath ? rawSubpath.split(/[\\/]/).pop() || rawSubpath : '');
    }
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

export function normalizeBtwQueue(raw: unknown): AgentSideQuestionQueueItem[] {
  if (!Array.isArray(raw)) return [];
  const out: AgentSideQuestionQueueItem[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    const question = typeof rec.question === 'string' ? rec.question : '';
    const normalizedFiles = normalizeBtwFileNames(rec.files);
    const files = normalizedFiles.length > 0 ? normalizedFiles : undefined;
    const images = Array.isArray(rec.images) ? (rec.images as AgentSideQuestionQueueItem['images']) : undefined;
    if (!id || seen.has(id)) continue;
    if (!question.trim() && !(files && files.length) && !(images && images.length)) continue;
    seen.add(id);
    out.push({
      id,
      question,
      ...(images && images.length ? { images } : {}),
      ...(files && files.length ? { files } : {}),
      ...(typeof rec.created_at === 'string' && rec.created_at ? { created_at: rec.created_at } : {}),
    });
  }
  return out;
}

export function removeBtwQueueItem(
  queue: AgentSideQuestionQueueItem[] | undefined,
  itemId: string
): AgentSideQuestionQueueItem[] {
  if (!Array.isArray(queue) || !itemId) return Array.isArray(queue) ? queue : [];
  return queue.filter((item) => item.id !== itemId);
}

const STRIP_THINK_RE = /<(?:think|thinking|thought|reasoning)[^>]*>[\s\S]*?<\/(?:think|thinking|thought|reasoning)>/gi;

export function buildBtwBridgeMessage(
  sq: Pick<AgentSideQuestion, 'question' | 'answer'>,
  isEn = false,
  maxAnswerChars = 2400
): string {
  const cleanQ = String(sq.question || '').trim();
  const cleanA = String(sq.answer || '')
    .replace(STRIP_THINK_RE, '')
    .trim();
  const trimmedA =
    cleanA.length > maxAnswerChars
      ? `${cleanA.slice(0, maxAnswerChars).trimEnd()}\n...`
      : cleanA;
  if (isEn) {
    const parts = ['[Side Q&A Reference]'];
    if (cleanQ) parts.push(`Question: ${cleanQ}`);
    if (trimmedA) parts.push(`Conclusion:\n${trimmedA}`);
    parts.push('Please incorporate the above analysis into the current task.');
    return parts.join('\n\n');
  }
  const parts = ['[旁路提问参考结论]'];
  if (cleanQ) parts.push(`问题：${cleanQ}`);
  if (trimmedA) parts.push(`结论：\n${trimmedA}`);
  parts.push('请结合上述旁路分析结论继续推进当前任务。');
  return parts.join('\n\n');
}
