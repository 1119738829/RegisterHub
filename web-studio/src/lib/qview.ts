import { useEffect, useState } from 'react';
import { apiFetch } from './api';

export async function fetchQViewAvailable(): Promise<boolean> {
  try {
    const res = await apiFetch<{ ok?: boolean; available?: boolean }>('/api/qview/status');
    return Boolean(res?.available);
  } catch {
    return false;
  }
}

/** 后端探测本机是否安装 QView；不可用时前端隐藏“用 QView 打开”，只保留内置预览。 */
export function useQViewAvailable(enabled: boolean): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void fetchQViewAvailable().then((ok) => {
      if (alive) setAvailable(ok);
    });
    return () => {
      alive = false;
    };
  }, [enabled]);
  return enabled && available;
}
