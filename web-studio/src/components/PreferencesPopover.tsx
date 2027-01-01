import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Languages, ListChecks, Monitor, Moon, Palette, Sun } from 'lucide-react';
import { playSoftChime, requestDesktopNotifyPermission, saveAgentNotifyPref } from '../lib/agentNotify';
import { useI18n, type LanguageMode } from '../lib/i18n';
import {
  PALETTE_PRESETS,
  normalizePaletteId,
  type PaletteId,
  type SidebarStyle,
  type StudioPrefs,
  type TableDensity,
  type ThemeMode,
} from '../lib/theme';
import { InstantTooltip, ToggleSwitch, cn, useOverlayEscape, usePresence } from './UiPrimitives';

export function PalettePresetGrid({
  value,
  theme,
  onChange,
}: {
  value: PaletteId;
  theme: ThemeMode;
  onChange: (palette: PaletteId) => void;
}) {
  const { isEn, t } = useI18n();
  const safeValue = normalizePaletteId(value);
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const effectiveDark = theme === 'dark' || (theme === 'system' && prefersDark);
  const activeMeta = PALETTE_PRESETS.find((p) => p.id === safeValue) || PALETTE_PRESETS[0];

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">{t('经典配色方案', 'Color Palette')}</span>
        <span className="font-mono text-[10.5px] text-zinc-400 dark:text-zinc-500">
          {isEn ? activeMeta.tagEn : activeMeta.tag}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {PALETTE_PRESETS.map((preset) => {
          const active = preset.id === safeValue;
          const [cCanvas, cSurface, cAccent] = effectiveDark ? preset.swatches.dark : preset.swatches.light;
          const presetDesc = effectiveDark
            ? isEn
              ? preset.descEn
              : preset.desc
            : isEn
              ? preset.lightDescEn
              : preset.lightDesc;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onChange(preset.id)}
              title={presetDesc}
              className={cn(
                'group flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 cursor-pointer',
                active
                  ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-muted)]/60 hover:text-[var(--text-primary)]'
              )}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden="true"
                  className="inline-flex h-4 w-7 shrink-0 overflow-hidden rounded-[5px] ring-1 ring-black/15 dark:ring-white/15"
                >
                  <span className="h-full flex-1" style={{ backgroundColor: cCanvas }} />
                  <span className="h-full flex-1" style={{ backgroundColor: cSurface }} />
                  <span className="h-full flex-1" style={{ backgroundColor: cAccent }} />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium leading-tight">{isEn ? preset.nameEn : preset.name}</div>
                  <div className="truncate font-mono text-[10px] leading-tight text-zinc-400 dark:text-zinc-500">
                    {isEn ? preset.tagEn : preset.tag}
                  </div>
                </div>
              </div>
              {active && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />}
            </button>
          );
        })}
      </div>
      <p className="text-[10.5px] leading-snug text-zinc-500 dark:text-zinc-400">
        {effectiveDark
          ? isEn
            ? activeMeta.descEn
            : activeMeta.desc
          : isEn
            ? activeMeta.lightDescEn
            : activeMeta.lightDesc}
      </p>
    </div>
  );
}

export function PreferencesPopover({
  prefs,
  onChange,
  onOpenOnboarding,
  onPreloadOnboarding,
}: {
  prefs: StudioPrefs;
  onChange: (patch: Partial<StudioPrefs>) => void;
  onOpenOnboarding?: () => void;
  onPreloadOnboarding?: () => void;
}) {
  const { mode: langMode, setMode: setLangMode, isEn, t } = useI18n();
  const [open, setOpen] = useState(false);
  const { mounted, closing } = usePresence(open, 130);
  const triggerWrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; ready: boolean }>({ top: 0, left: 0, ready: false });

  const currentPalette =
    PALETTE_PRESETS.find((p) => p.id === normalizePaletteId(prefs.palette)) || PALETTE_PRESETS[0];

  useOverlayEscape(open, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerWrapRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!mounted) return;
    const updatePos = () => {
      const trigger = triggerWrapRef.current;
      const panel = panelRef.current;
      if (!trigger || !panel) return;
      const tr = trigger.getBoundingClientRect();
      const pr = panel.getBoundingClientRect();
      const vw = window.visualViewport?.width ?? window.innerWidth;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const panelW = pr.width || 320;
      const margin = 8;
      const top = Math.min(tr.bottom + 8, Math.max(margin, vh - (pr.height || 420) - margin));
      const left = Math.max(margin, Math.min(tr.right - panelW, vw - panelW - margin));
      setPos({ top, left, ready: true });
    };
    updatePos();
    const vv = window.visualViewport;
    window.addEventListener('resize', updatePos);
    vv?.addEventListener('resize', updatePos);
    return () => {
      window.removeEventListener('resize', updatePos);
      vv?.removeEventListener('resize', updatePos);
    };
  }, [mounted, open]);

  const Seg = <T extends string>({
    label,
    value,
    items,
    onPick,
  }: {
    label: string;
    value: T;
    items: Array<{ value: T; label: string; icon?: React.ReactNode }>;
    onPick: (v: T) => void;
  }) => (
    <div className="space-y-1.5">
      <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">{label}</div>
      <div className="grid grid-flow-col auto-cols-fr gap-1 rounded-lg bg-[var(--bg-mantle)] p-1 ring-1 ring-[var(--border-hairline)]">
        {items.map((it) => (
          <button
            key={it.value}
            type="button"
            onClick={() => onPick(it.value)}
            className={cn(
              'flex items-center justify-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 cursor-pointer',
              value === it.value
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs ring-1 ring-[var(--border-strong)]/60'
                : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
            )}
          >
            {it.icon}
            <span>{it.label}</span>
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div ref={triggerWrapRef} className="relative">
      <InstantTooltip
        label={
          isEn
            ? `Appearance & Preferences (${currentPalette.nameEn})`
            : `外观与工作台偏好（当前：${currentPalette.name}）`
        }
        side="bottom"
        disabled={open}
      >
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={t('外观与工作台偏好', 'Appearance & Preferences')}
          onClick={() => setOpen((v) => !v)}
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 cursor-pointer"
        >
          <Palette className="h-3.5 w-3.5 shrink-0" />
        </button>
      </InstantTooltip>

      {mounted &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            role="region"
            aria-label={t('配色与布局偏好', 'Appearance & Layout Preferences')}
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              visibility: pos.ready ? 'visible' : 'hidden',
            }}
            className={cn(
              closing ? 'anim-pop-out pointer-events-none' : 'anim-pop',
              'fixed z-[75] w-80 max-h-[calc(100vh-24px)] overflow-y-auto space-y-3 rounded-xl bg-[var(--bg-surface)] p-4 shadow-2xl ring-1 ring-[var(--border-strong)]'
            )}
          >
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-xs font-semibold text-[var(--text-primary)]">{t('外观与工作台偏好', 'Appearance & Preferences')}</div>
              <div className="text-[10.5px] text-zinc-400 dark:text-zinc-500">{t('本机记忆 · 即时生效', 'Saved locally · Instant')}</div>
            </div>

            <Seg<LanguageMode>
              label={t('界面语言', 'Interface Language')}
              value={langMode}
              onPick={(nextLang) => setLangMode(nextLang)}
              items={[
                { value: 'auto', label: t('跟随浏览器', 'Auto'), icon: <Languages className="h-3 w-3" /> },
                { value: 'zh', label: '简体中文' },
                { value: 'en', label: 'English' },
              ]}
            />

            <PalettePresetGrid
              value={prefs.palette}
              theme={prefs.theme}
              onChange={(palette) => onChange({ palette })}
            />

            <Seg<ThemeMode>
              label={t('明暗模式', 'Theme Mode')}
              value={prefs.theme}
              onPick={(theme) => onChange({ theme })}
              items={[
                { value: 'light', label: t('浅色', 'Light'), icon: <Sun className="h-3 w-3" /> },
                { value: 'dark', label: t('暗色', 'Dark'), icon: <Moon className="h-3 w-3" /> },
                { value: 'system', label: t('跟随', 'System'), icon: <Monitor className="h-3 w-3" /> },
              ]}
            />

            <div className="grid grid-cols-2 gap-2">
              <Seg<SidebarStyle>
                label={t('侧边栏', 'Sidebar')}
                value={prefs.sidebarStyle}
                onPick={(sidebarStyle) => onChange({ sidebarStyle })}
                items={[
                  { value: 'floating', label: t('悬浮', 'Floating') },
                  { value: 'inset', label: t('贴边', 'Inset') },
                ]}
              />
              <Seg<TableDensity>
                label={t('表格密度', 'Density')}
                value={prefs.density}
                onPick={(density) => onChange({ density })}
                items={[
                  { value: 'comfortable', label: t('舒适', 'Normal') },
                  { value: 'compact', label: t('紧凑', 'Compact') },
                ]}
              />
            </div>

            <Seg<'md' | 'txt'>
              label={t('大段粘贴自动保存格式（≥500 字）', 'Large paste attachment format (≥500 chars)')}
              value={prefs.pasteSaveFormat}
              onPick={(pasteSaveFormat) => onChange({ pasteSaveFormat })}
              items={[
                { value: 'md', label: 'Markdown (.md)' },
                { value: 'txt', label: t('纯文本 (.txt)', 'Plain text (.txt)') },
              ]}
            />

            <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5">
              <div>
                <div className="text-xs font-medium text-[var(--text-primary)]">{t('15 秒自动刷新', '15s Auto-Refresh')}</div>
                <div className="text-[10.5px] text-zinc-400 dark:text-zinc-500">
                  {t('后台静默同步服务与任务状态', 'Silently sync services & job status')}
                </div>
              </div>
              <ToggleSwitch
                size="sm"
                checked={prefs.autoRefresh}
                onChange={(autoRefresh) => onChange({ autoRefresh })}
                ariaLabel={t('切换 15 秒自动刷新', 'Toggle 15s auto-refresh')}
              />
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5">
              <div>
                <div className="text-xs font-medium text-[var(--text-primary)]">
                  {t('待审批桌面提醒与提示音', 'Approval Alerts & Chime')}
                </div>
                <div className="text-[10.5px] text-zinc-400 dark:text-zinc-500">
                  {t('后台会话等待审批时弹出本地通知并轻响', 'Local notification & soft chime on background approvals')}
                </div>
              </div>
              <ToggleSwitch
                size="sm"
                checked={Boolean(prefs.desktopNotifyOnApproval)}
                onChange={(next) => {
                  onChange({ desktopNotifyOnApproval: next });
                  saveAgentNotifyPref(next);
                  if (next) {
                    void requestDesktopNotifyPermission();
                    playSoftChime('attention');
                  }
                }}
                ariaLabel={t('切换待审批桌面提醒与提示音', 'Toggle approval alerts and chime')}
              />
            </div>

            {onOpenOnboarding && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenOnboarding();
                }}
                onPointerEnter={onPreloadOnboarding}
                onFocus={onPreloadOnboarding}
                className="flex w-full items-center justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-2.5 py-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <ListChecks className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                  <span>{t('重新体验实操引导向导', 'Replay Interactive Tour')}</span>
                </span>
                <span className="text-[10.5px] text-zinc-400">{t('跟练', 'Guide')}</span>
              </button>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
