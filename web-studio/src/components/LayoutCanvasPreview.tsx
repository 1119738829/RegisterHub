import { useEffect, useRef, useState } from 'react';
import { Code2, Crosshair, LayoutGrid, Monitor, Play, RefreshCw, Save } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { Badge, Button, Card, CopyButton, Modal, cn } from './UiPrimitives';

function localizeSlotName(name: string, slot: number, isEn: boolean): string {
  if (!isEn || !name || !/[\u4e00-\u9fff]/.test(name)) return name;
  const exact: Record<string, string> = {
    全屏主窗: 'Fullscreen Main',
    全屏: 'Fullscreen',
    主窗: 'Main Window',
    左半屏: 'Left Half',
    右半屏: 'Right Half',
    左屏: 'Left',
    右屏: 'Right',
    左上: 'Top-Left',
    右上: 'Top-Right',
    左下: 'Bottom-Left',
    右下: 'Bottom-Right',
    中上: 'Top-Center',
    中下: 'Bottom-Center',
    左中: 'Mid-Left',
    右中: 'Mid-Right',
    左翼上: 'Left Wing Top',
    左翼中: 'Left Wing Mid',
    左翼下: 'Left Wing Bottom',
    右翼上: 'Right Wing Top',
    右翼中: 'Right Wing Mid',
    右翼下: 'Right Wing Bottom',
  };
  const trimmed = name.trim();
  return exact[trimmed] || `Slot ${slot}`;
}

interface SlotRect {
  slot: number;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zoom: number;
  dpr?: number;
}

interface PresetBlock {
  total_slots?: number;
  description?: string;
  slots?: SlotRect[];
}

export type PresetKey =
  | 'single'
  | 'dual'
  | 'quad_edge'
  | 'quad_compact'
  | 'hex_edge'
  | 'hex_wing';

// 规格锁：保持原版 6 色半透明彩色玻璃重叠通透质感（bg-*-500/15 + backdrop-blur），严禁改为不透明实底卡片
const SLOT_PALETTE = [
  'border-sky-500/80 bg-sky-500/15 text-sky-900 dark:text-sky-200',
  'border-emerald-500/80 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200',
  'border-violet-500/80 bg-violet-500/15 text-violet-900 dark:text-violet-200',
  'border-amber-500/80 bg-amber-500/15 text-amber-900 dark:text-amber-200',
  'border-rose-500/80 bg-rose-500/15 text-rose-900 dark:text-rose-200',
  'border-cyan-500/80 bg-cyan-500/15 text-cyan-900 dark:text-cyan-200',
];

const SLOT_DOT_PALETTE = [
  'bg-sky-500',
  'bg-emerald-500',
  'bg-violet-500',
  'bg-amber-500',
  'bg-rose-500',
  'bg-cyan-500',
];

const QUICK_ZOOM_STEPS = [65, 70, 75, 85, 100];

export function LayoutCanvasPreview({
  layout,
  onRegenerate,
  onSaveZoom,
  onCalibrate,
  onDemo,
  onSyncAll,
  busy,
}: {
  layout: Record<string, unknown> | null;
  onRegenerate: (opts?: { quad_mode?: string; hex_mode?: string }) => Promise<void>;
  onSaveZoom?: (presetKey: PresetKey, zoom: number) => Promise<void>;
  onCalibrate?: (concurrency: number, url: string) => Promise<void>;
  onDemo?: (holdSec: number) => Promise<void>;
  onSyncAll?: () => Promise<void>;
  busy: boolean;
}) {
  const { t, isEn } = useI18n();
  const [selected, setSelected] = useState<PresetKey>('quad_compact');
  const [hoveredSlot, setHoveredSlot] = useState<number | null>(null);
  const [showJson, setShowJson] = useState(false);
  const [zoomPct, setZoomPct] = useState<number>(100);
  const [calUrl, setCalUrl] = useState('');
  const [actionBusy, setActionBusy] = useState<string>('');
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageBox, setStageBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  const rawWork = layout?.work_area as { left?: number; top?: number; width?: number; height?: number } | undefined;
  const singleSlot = (layout?.single_concurrency as PresetBlock | undefined)?.slots?.[0];
  const inferredW = rawWork?.width
    ? Number(rawWork.width)
    : singleSlot?.width
    ? Math.max(640, singleSlot.width - 12)
    : 1920;
  const inferredH = rawWork?.height
    ? Number(rawWork.height)
    : singleSlot?.height
    ? Math.max(480, singleSlot.height - 7)
    : 1040;
  const waW = Math.max(640, inferredW);
  const waH = Math.max(480, inferredH);
  const waX = Number(rawWork?.left || 0);
  const waY = Number(rawWork?.top || 0);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setStageBox({ w: Math.floor(rect.width), h: Math.floor(rect.height) });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const quadPresets = (layout?.quad_presets as Record<string, PresetBlock> | undefined) || {};
  const hexPresets = (layout?.hex_presets as Record<string, PresetBlock> | undefined) || {};

  const presets: Record<
    PresetKey,
    { label: string; badge: string; concurrency: number; block?: PresetBlock; applyOpts?: { quad_mode?: string; hex_mode?: string } }
  > = {
    single: {
      label: t('1 并发 · 全屏', '1x · Fullscreen'),
      badge: '1x',
      concurrency: 1,
      block: layout?.single_concurrency as PresetBlock | undefined,
    },
    dual: {
      label: t('2 并发 · 左右分屏', '2x · Split Screen'),
      badge: '2x',
      concurrency: 2,
      block: layout?.dual_concurrency as PresetBlock | undefined,
    },
    quad_edge: {
      label: t('4 并发 · 贴边四宫格', '4x · Edge 2x2'),
      badge: t('4x 贴边', '4x Edge'),
      concurrency: 4,
      block: quadPresets.edge_2x2,
      applyOpts: { quad_mode: 'edge_2x2' },
    },
    quad_compact: {
      label: t('4 并发 · 居中紧凑', '4x · Centered Compact'),
      badge: t('4x 居中', '4x Compact'),
      concurrency: 4,
      block: quadPresets.centered_compact,
      applyOpts: { quad_mode: 'centered_compact' },
    },
    hex_edge: {
      label: t('6 并发 · 六宫格', '6x · Edge 3x2'),
      badge: t('6x 贴边', '6x Edge'),
      concurrency: 6,
      block: hexPresets.edge_3x2,
      applyOpts: { hex_mode: 'edge_3x2' },
    },
    hex_wing: {
      label: t('6 并发 · 八字展翼', '6x · Wing Cascade'),
      badge: t('6x 展翼', '6x Wing'),
      concurrency: 6,
      block: hexPresets.wing_cascade,
      applyOpts: { hex_mode: 'wing_cascade' },
    },
  };

  const active = presets[selected];
  const slots = active.block?.slots || [];
  const activeQuad = String(layout?.quad_mode || 'centered_compact');
  const activeHex = String(layout?.hex_mode || 'wing_cascade');
  const rawDesc = active.block?.description;
  const displayDesc = rawDesc && !(isEn && /[\u4e00-\u9fff]/.test(rawDesc)) ? rawDesc : active.label;

  const firstZoom = slots.length ? Math.round((slots[0].zoom || 1) * 100) : 100;
  useEffect(() => {
    setZoomPct(Math.max(45, Math.min(125, firstZoom)));
    setHoveredSlot(null);
  }, [selected, firstZoom]);

  const runAction = async (tag: string, fn: () => Promise<void>) => {
    setActionBusy(tag);
    try {
      await fn();
    } finally {
      setActionBusy('');
    }
  };

  // Fit aspect-ratio virtual monitor cleanly inside stageBox with zero overflow
  const aspect = waW / waH;
  let fittedStyle: React.CSSProperties = { aspectRatio: `${waW} / ${waH}` };
  if (stageBox.w > 0 && stageBox.h > 0) {
    if (stageBox.w / stageBox.h > aspect) {
      const h = stageBox.h;
      const w = Math.floor(h * aspect);
      fittedStyle = { width: `${w}px`, height: `${h}px` };
    } else {
      const w = stageBox.w;
      const h = Math.floor(w / aspect);
      fittedStyle = { width: `${w}px`, height: `${h}px` };
    }
  }

  const jsonPretty =
    layout && Object.keys(layout).length
      ? JSON.stringify(layout, null, 2)
      : t('暂无 config/window_geometry.json', 'No config/window_geometry.json found yet');

  return (
    <Card className="flex h-full min-h-0 flex-1 flex-col overflow-hidden p-3.5">
      {/* 紧凑单行顶栏 (h-8) */}
      <div className="flex h-8 shrink-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Monitor className="h-4 w-4 shrink-0 text-zinc-600 dark:text-zinc-300" />
          <Badge tone="blue" className="shrink-0 font-mono">
            {String(layout?.screen_resolution || t('待自动生成', 'Pending Auto-Layout'))}
          </Badge>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {onDemo && (
            <Button
              variant="secondary"
              size="sm"
              disabled={busy || Boolean(actionBusy)}
              onClick={() => void runAction('demo', () => onDemo(5))}
              title={t('按序弹出真机浏览器预览 6 套并发窗口布局', 'Launch desktop browser tour to preview all 6 concurrency layouts')}
            >
              <Play className="h-3.5 w-3.5" />
              <span>{actionBusy === 'demo' ? t('巡演中…', 'Touring...') : t('真机巡演', 'Live Demo')}</span>
            </Button>
          )}
          {onSyncAll && (
            <Button
              variant="secondary"
              size="sm"
              disabled={busy || Boolean(actionBusy)}
              onClick={() => void runAction('sync', onSyncAll)}
              title={t('将当前 6 套视窗几何配置一键同步到全部子工程', 'Sync all 6 window geometry presets to every derived project')}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', actionBusy === 'sync' && 'animate-spin')} />
              <span>{actionBusy === 'sync' ? t('同步中…', 'Syncing...') : t('同步全舰队', 'Sync Fleet')}</span>
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setShowJson(true)}
            title={t('查看当前 window_geometry.json 原文', 'View raw window_geometry.json')}
          >
            <Code2 className="h-3.5 w-3.5" />
            <span>JSON</span>
          </Button>
          <Button variant="primary" size="sm" disabled={busy || Boolean(actionBusy)} onClick={() => onRegenerate()}>
            <LayoutGrid className="h-3.5 w-3.5" />
            <span>{busy ? t('重算中…', 'Recalculating...') : t('重算布局', 'Auto-Layout')}</span>
          </Button>
        </div>
      </div>

      {/* 6 套预设切换胶囊 */}
      <div className="mt-2.5 flex shrink-0 flex-wrap items-center gap-1.5">
        {(Object.keys(presets) as PresetKey[]).map((key) => {
          const p = presets[key];
          const isDefault =
            (key === 'quad_edge' && activeQuad === 'edge_2x2') ||
            (key === 'quad_compact' && activeQuad === 'centered_compact') ||
            (key === 'hex_edge' && activeHex === 'edge_3x2') ||
            (key === 'hex_wing' && activeHex === 'wing_cascade');
          return (
            <button
              key={key}
              type="button"
              onClick={() => setSelected(key)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12.5px] font-medium transition-colors cursor-pointer',
                selected === key
                  ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                  : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
              )}
            >
              <span>{p.label}</span>
              {isDefault && (
                <span
                  className={cn(
                    'rounded px-1.5 py-0.2 text-[10.5px] font-semibold',
                    selected === key
                      ? 'bg-emerald-500 text-white dark:bg-emerald-600 dark:text-white'
                      : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                  )}
                >
                  {t('默认', 'Default')}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* 虚拟显示器画布 (col-span-8) + 右侧微调与真机标定台 (col-span-4) */}
      <div className="mt-2.5 grid min-h-0 flex-1 grid-cols-12 gap-3.5 overflow-hidden">
        <div className="col-span-8 flex min-h-0 flex-col overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100/80 p-3 dark:border-zinc-800 dark:bg-zinc-950">
          <div className="mb-2 flex shrink-0 items-center justify-between gap-2 text-xs text-zinc-600 dark:text-zinc-400">
            <span className="truncate font-medium">{displayDesc}</span>
            <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-zinc-500 dark:text-zinc-400">
              {t(`工作区 ${waW} × ${waH}`, `Work Area ${waW} × ${waH}`)}
            </span>
          </div>

          <div ref={stageRef} className="flex min-h-0 flex-1 items-center justify-center overflow-hidden">
            <div
              className="relative max-h-full max-w-full overflow-hidden rounded-lg border border-dashed border-zinc-300 bg-white dark:border-zinc-700 dark:bg-zinc-900/90"
              style={fittedStyle}
            >
              {slots.length === 0 ? (
                <div className="flex h-full items-center justify-center px-4 text-center text-[13px] text-zinc-400">
                  {t(
                    '尚未生成视窗配置，点击右上角「一键重算 6 套布局」即可自动适配当前屏幕。',
                    'No window layout generated yet. Click "Auto-Layout" at top-right to fit your current screen.'
                  )}
                </div>
              ) : (
                slots.map((s, i) => {
                  const leftPct = Math.max(0, Math.min(96, ((s.x - waX) / waW) * 100));
                  const topPct = Math.max(0, Math.min(96, ((s.y - waY) / waH) * 100));
                  const wPct = Math.max(8, Math.min(100 - leftPct, (s.width / waW) * 100));
                  const hPct = Math.max(12, Math.min(100 - topPct, (s.height / waH) * 100));
                  const isHovered = hoveredSlot === s.slot;
                  const slotLabel = localizeSlotName(s.name, s.slot, isEn);
                  return (
                    <div
                      key={s.slot}
                      onMouseEnter={() => setHoveredSlot(s.slot)}
                      onMouseLeave={() => setHoveredSlot(null)}
                      style={{
                        left: `${leftPct}%`,
                        top: `${topPct}%`,
                        width: `${wPct}%`,
                        height: `${hPct}%`,
                        zIndex: isHovered ? 40 : 10 + i,
                      }}
                      className={cn(
                        'layout-slot-motion absolute flex flex-col justify-between rounded-md border-2 p-2.5 shadow-xs backdrop-blur-[1px]',
                        isHovered && 'shadow-lg ring-1 ring-zinc-900/15 dark:ring-white/25',
                        SLOT_PALETTE[i % SLOT_PALETTE.length]
                      )}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate text-xs font-semibold">{slotLabel}</span>
                        <span className="shrink-0 rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-zinc-900 dark:bg-zinc-950/80 dark:text-zinc-100">
                          {zoomPct}%
                        </span>
                      </div>
                      <div className="truncate font-mono text-[11px] font-medium opacity-90">
                        {s.width}×{s.height} @ ({s.x},{s.y})
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* 右侧槽位参数表 + 防切割 Zoom 微调 + 真机交互标定（单平面 divide-y，720p 下平滑滚动防裁剪） */}
        <div className="stream-scroller col-span-4 flex min-h-0 flex-col divide-y divide-zinc-200/80 overflow-y-auto rounded-xl border border-zinc-200/80 bg-zinc-50/70 px-3 dark:divide-zinc-800/80 dark:border-zinc-800/80 dark:bg-zinc-900/40">
          {/* 区块 1：当前槽位几何参数 */}
          <div className="shrink-0 py-2.5">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[12.5px] font-semibold text-zinc-800 dark:text-zinc-100">
                {t('当前槽位几何参数', 'Active Slot Geometry')}
              </span>
              <Badge tone="neutral">{t(`${slots.length} 窗`, `${slots.length} slots`)}</Badge>
            </div>
            <div className="max-h-[188px] space-y-1 overflow-y-auto">
              {slots.map((s, i) => (
                <div
                  key={s.slot}
                  onMouseEnter={() => setHoveredSlot(s.slot)}
                  onMouseLeave={() => setHoveredSlot(null)}
                  className={cn(
                    'flex h-[27px] items-center justify-between rounded-lg border px-2.5 text-xs transition-colors',
                    hoveredSlot === s.slot
                      ? 'border-zinc-400 bg-zinc-100 dark:border-zinc-600 dark:bg-zinc-800/90'
                      : 'border-zinc-200/70 bg-white/80 dark:border-zinc-800/90 dark:bg-zinc-900/75'
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2 font-medium text-zinc-800 dark:text-zinc-200">
                    <span className={cn('h-2 w-2 shrink-0 rounded-full', SLOT_DOT_PALETTE[i % SLOT_DOT_PALETTE.length])} />
                    <span className="truncate">{localizeSlotName(s.name, s.slot, isEn)}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-zinc-600 dark:text-zinc-300">
                    {s.width}×{s.height} · {Math.round((s.zoom || 1) * 100)}%
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* 区块 2：防切割页面缩放 (Zoom) + 常用缩放直达 */}
          {onSaveZoom && (
            <div className="shrink-0 py-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-100">
                  {t('防切割页面缩放 (Zoom)', 'Anti-Clip Page Zoom')}
                </span>
                <Badge tone="emerald" className="font-mono text-[11.5px]">{zoomPct}%</Badge>
              </div>
              <div className="mt-2 flex items-center gap-1">
                {QUICK_ZOOM_STEPS.map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    disabled={slots.length === 0}
                    onClick={() => setZoomPct(pct)}
                    className={cn(
                      'flex-1 rounded-md border py-0.5 font-mono text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-40',
                      zoomPct === pct
                        ? 'border-emerald-500/80 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'border-zinc-200/80 bg-white text-zinc-600 hover:border-zinc-300 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200'
                    )}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
              <div className="mt-2 flex items-center gap-2">
                <input
                  type="range"
                  min={45}
                  max={125}
                  step={5}
                  value={zoomPct}
                  disabled={slots.length === 0}
                  onChange={(e) => setZoomPct(Number(e.target.value))}
                  className="flex-1 accent-emerald-500 cursor-pointer disabled:opacity-50"
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={slots.length === 0 || busy || Boolean(actionBusy)}
                  onClick={() => void runAction('zoom', () => onSaveZoom(selected, zoomPct / 100))}
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{t('保存', 'Save')}</span>
                </Button>
              </div>
            </div>
          )}

          {/* 区块 3：默认形态与真机交互标定 */}
          <div className="shrink-0 space-y-2 py-2.5">
            {active.applyOpts &&
              (() => {
                const isCurrentDefault =
                  (selected === 'quad_edge' && activeQuad === 'edge_2x2') ||
                  (selected === 'quad_compact' && activeQuad === 'centered_compact') ||
                  (selected === 'hex_edge' && activeHex === 'edge_3x2') ||
                  (selected === 'hex_wing' && activeHex === 'wing_cascade');
                return (
                  <Button
                    variant="secondary"
                    size="sm"
                    className={cn(
                      'h-8 w-full',
                      isCurrentDefault &&
                        'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/10 dark:text-emerald-300'
                    )}
                    disabled={busy || Boolean(actionBusy) || isCurrentDefault}
                    onClick={() => onRegenerate(active.applyOpts)}
                  >
                    <span>
                      {isCurrentDefault
                        ? t(`✓ 当前默认形态 · ${active.label}`, `✓ Current Default · ${active.label}`)
                        : t(`设为默认形态 · ${active.label}`, `Set as Default · ${active.label}`)}
                    </span>
                  </Button>
                );
              })()}

            {onCalibrate && (
              <div className="space-y-2">
                <input
                  value={calUrl}
                  onChange={(e) => setCalUrl(e.target.value)}
                  placeholder={t('可选：真机标定时打开的目标测试 URL', 'Optional: target test URL for live calibration')}
                  className="h-9 w-full rounded-lg border border-zinc-200 bg-white px-3 font-mono text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
                <Button
                  variant="primary"
                  size="md"
                  className="h-9 w-full text-[13px]"
                  disabled={busy || Boolean(actionBusy)}
                  onClick={() => void runAction('calibrate', () => onCalibrate(active.concurrency, calUrl.trim()))}
                >
                  <Crosshair className="h-4 w-4" />
                  <span>
                    {actionBusy === 'calibrate'
                      ? t('正在拉起桌面 Chrome…', 'Launching desktop Chrome...')
                      : t(`启动真机交互标定 (-c ${active.concurrency})`, `Launch Live Calibration (-c ${active.concurrency})`)}
                  </span>
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* JSON 查看器 Modal */}
      <Modal
        open={showJson}
        onClose={() => setShowJson(false)}
        title={t('视窗几何配置 (window_geometry.json)', 'Window Geometry Config (window_geometry.json)')}
        subtitle={t(
          `逻辑工作区 ${waW} × ${waH} · 4 并发默认 ${activeQuad} · 6 并发默认 ${activeHex}`,
          `Work Area ${waW} × ${waH} · 4x default ${activeQuad} · 6x default ${activeHex}`
        )}
        maxWidth="max-w-3xl"
        footer={
          <>
            <CopyButton text={jsonPretty} label={t('复制 JSON', 'Copy JSON')} />
            <Button variant="secondary" size="sm" onClick={() => setShowJson(false)}>
              {t('关闭', 'Close')}
            </Button>
          </>
        }
      >
        <pre className="max-h-[60vh] overflow-auto rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 font-mono text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
          {jsonPretty}
        </pre>
      </Modal>
    </Card>
  );
}
