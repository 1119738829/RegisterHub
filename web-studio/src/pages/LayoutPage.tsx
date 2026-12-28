import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import { getViewCache, setViewCache } from '../lib/cache';
import { useI18n } from '../lib/i18n';
import type { ConsoleMeta } from '../types';
import { LayoutCanvasPreview, type PresetKey } from '../components/LayoutCanvasPreview';
import { useToast } from '../components/UiPrimitives';

export function LayoutPage({ meta, refreshTick }: { meta: ConsoleMeta | null; refreshTick: number }) {
  const { push } = useToast();
  const { t } = useI18n();
  const [layout, setLayout] = useState<Record<string, unknown> | null>(
    () => getViewCache<Record<string, unknown>>('layout:presets')
  );
  const [busy, setBusy] = useState(false);

  const loadLayout = useCallback(async () => {
    try {
      const data = await apiFetch<Record<string, unknown>>('/api/layout/presets');
      setLayout(data || {});
      setViewCache('layout:presets', data || {});
    } catch {
      // ignore if empty
    }
  }, []);

  useEffect(() => {
    void loadLayout();
  }, [loadLayout, refreshTick]);

  const handleRegenerate = async (opts?: { quad_mode?: string; hex_mode?: string }) => {
    setBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; geometry: Record<string, unknown> }>('/api/layout/auto', {
        method: 'POST',
        body: JSON.stringify(opts || {}),
      });
      if (res.ok) {
        setLayout(res.geometry);
        push(
          opts?.quad_mode || opts?.hex_mode
            ? t(
                '已切换默认并发形态并原子写入 config/window_geometry.json',
                'Updated default concurrency layout and saved to config/window_geometry.json'
              )
            : t(
                '已按本机逻辑工作区重新计算 6 套无溢出视窗预设',
                'Recalculated 6 overflow-free window presets for local workspace'
              ),
          'success'
        );
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('生成视窗预设失败', 'Failed to generate window presets'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveZoom = async (presetKey: PresetKey, zoom: number) => {
    try {
      const res = await apiFetch<{ ok: boolean; geometry: Record<string, unknown> }>('/api/layout/update', {
        method: 'POST',
        body: JSON.stringify({ preset_key: presetKey, zoom }),
      });
      if (res.ok) {
        setLayout(res.geometry);
        push(
          t(
            `已持久化防切割缩放比至 ${Math.round(zoom * 100)}%`,
            `Saved clip-safe zoom scale at ${Math.round(zoom * 100)}%`
          ),
          'success'
        );
      }
    } catch (e) {
      push(e instanceof Error ? e.message : t('保存缩放失败', 'Failed to save zoom scale'), 'error');
    }
  };

  const handleCalibrate = async (concurrency: number, url: string) => {
    try {
      const res = await apiFetch<{ ok: boolean; message?: string; error?: string }>('/api/layout/calibrate', {
        method: 'POST',
        body: JSON.stringify({ concurrency, url }),
      });
      if (res.ok === false) {
        push(res.error || res.message || t('启动真机交互标定失败', 'Failed to launch live window calibration'), 'error');
        return;
      }
      push(
        res.message ||
          t(
            `已在桌面启动 ${concurrency} 窗口真机交互标定`,
            `Launched ${concurrency}-window live calibration on desktop`
          ),
        'success'
      );
    } catch (e) {
      push(e instanceof Error ? e.message : t('启动真机交互标定失败', 'Failed to launch live window calibration'), 'error');
    }
  };

  const handleDemo = async (holdSec: number) => {
    try {
      const res = await apiFetch<{ ok: boolean; message?: string; error?: string }>('/api/layout/demo', {
        method: 'POST',
        body: JSON.stringify({ hold_sec: holdSec }),
      });
      if (res.ok === false) {
        push(res.error || res.message || t('启动巡演失败', 'Failed to launch layout tour'), 'error');
        return;
      }
      push(
        res.message || t('已在桌面启动 6 套视窗真机实景巡演', 'Launched 6-preset live window tour on desktop'),
        'success'
      );
    } catch (e) {
      push(e instanceof Error ? e.message : t('启动巡演失败', 'Failed to launch layout tour'), 'error');
    }
  };

  const handleSyncAll =
    meta?.edition === 'mother'
      ? async () => {
          try {
            const res = await apiFetch<{
              ok: boolean;
              synced_count: number;
              skipped_count: number;
              skipped_projects?: string[];
              error?: string;
            }>('/api/layout/sync-all', { method: 'POST' });
            if (res.ok === false) {
              push(res.error || t('同步全舰队视窗失败', 'Failed to sync layouts across fleet'), 'error');
              return;
            }
            const skipNote = res.skipped_count
              ? t(
                  `（已保护跳过 ${res.skipped_count} 个运行中工程：${(res.skipped_projects || []).join(', ')}）`,
                  ` (skipped ${res.skipped_count} running projects: ${(res.skipped_projects || []).join(', ')})`
                )
              : '';
            push(
              t(
                `已同步 6 套视窗预设至 ${res.synced_count} 个空闲子工程${skipNote}`,
                `Synced 6 layout presets to ${res.synced_count} idle sub-projects${skipNote}`
              ),
              'success'
            );
          } catch (e) {
            push(e instanceof Error ? e.message : t('同步全舰队视窗失败', 'Failed to sync layouts across fleet'), 'error');
          }
        }
      : undefined;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <LayoutCanvasPreview
        layout={layout}
        onRegenerate={handleRegenerate}
        onSaveZoom={handleSaveZoom}
        onCalibrate={handleCalibrate}
        onDemo={handleDemo}
        onSyncAll={handleSyncAll}
        busy={busy}
      />
    </div>
  );
}
