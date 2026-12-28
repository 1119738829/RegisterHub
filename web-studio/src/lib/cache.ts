/** 轻量内存级 Stale-While-Revalidate 视图缓存，切页 0ms 秒开并在后台静默刷新。 */

const STORE = new Map<string, unknown>();

export function getViewCache<T>(key: string): T | null {
  return STORE.has(key) ? (STORE.get(key) as T) : null;
}

export function setViewCache<T>(key: string, value: T): void {
  STORE.set(key, value);
}
