import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Info,
  Minus,
  Search,
  X,
} from 'lucide-react';
import { copyText } from '../lib/clipboard';
import { localizeRuntimeText, useI18n } from '../lib/i18n';

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

/* ---------- LIFO Escape Stack for Modal / Drawer Overlays ---------- */
const overlayEscapeStack: Array<() => void> = [];
let overlayEscapeBound = false;

function handleOverlayEscape(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229 || overlayEscapeStack.length === 0) return;
  const top = overlayEscapeStack[overlayEscapeStack.length - 1];
  if (top) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    top();
  }
}

export function useOverlayEscape(active: boolean, onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    const entry = () => closeRef.current();
    overlayEscapeStack.push(entry);
    if (!overlayEscapeBound) {
      window.addEventListener('keydown', handleOverlayEscape, true);
      overlayEscapeBound = true;
    }
    return () => {
      const idx = overlayEscapeStack.lastIndexOf(entry);
      if (idx !== -1) overlayEscapeStack.splice(idx, 1);
      if (overlayEscapeStack.length === 0 && overlayEscapeBound) {
        window.removeEventListener('keydown', handleOverlayEscape, true);
        overlayEscapeBound = false;
      }
    };
  }, [active]);
}

/* ---------- usePresence (Smooth Enter + Exit Mounting Lifecycle) ---------- */
export function usePresence(open: boolean, exitMs = 150): { mounted: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open);

  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    const t = window.setTimeout(() => setMounted(false), exitMs);
    return () => window.clearTimeout(t);
  }, [open, mounted, exitMs]);

  return { mounted: open || mounted, closing: !open && mounted };
}

/* ---------- Collapsible (Zero-Reflow CSS Grid 0fr <-> 1fr Smooth Fold) ---------- */
export function Collapsible({
  open,
  children,
  className,
  innerClassName,
  unmountWhenClosed = false,
}: {
  open: boolean;
  children: React.ReactNode;
  className?: string;
  innerClassName?: string;
  unmountWhenClosed?: boolean;
}) {
  const { mounted } = usePresence(open, 230);
  const [visualOpen, setVisualOpen] = useState(open);

  useEffect(() => {
    if (!unmountWhenClosed) {
      setVisualOpen(open);
      return;
    }
    if (!open) {
      setVisualOpen(false);
      return;
    }
    const raf = window.requestAnimationFrame(() => setVisualOpen(true));
    return () => window.cancelAnimationFrame(raf);
  }, [open, unmountWhenClosed]);

  if (unmountWhenClosed && !mounted) {
    return null;
  }

  const expanded = unmountWhenClosed ? visualOpen : open;

  return (
    <div
      aria-hidden={!expanded}
      inert={!expanded ? true : undefined}
      className={cn(
        'grid min-w-0 grid-cols-[minmax(0,1fr)] transition-[grid-template-rows,opacity] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
        expanded ? 'grid-rows-[1fr] opacity-100' : 'pointer-events-none grid-rows-[0fr] opacity-0',
        className
      )}
    >
      <div className={cn('min-h-0 min-w-0 overflow-hidden', innerClassName)}>{children}</div>
    </div>
  );
}

/* ---------- Card ---------- */
export function Card({
  children,
  className,
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      {...rest}
      className={cn(
        'rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]',
        className
      )}
    >
      {children}
    </div>
  );
}

/* ---------- Button ---------- */
type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
type BtnSize = 'sm' | 'md';

export function Button({
  children,
  variant = 'secondary',
  size = 'md',
  className,
  ...rest
}: React.ComponentPropsWithRef<'button'> & {
  variant?: BtnVariant;
  size?: BtnSize;
}) {
  const variants: Record<BtnVariant, string> = {
    primary:
      'bg-[var(--accent-solid)] text-[var(--accent-fg)] hover:bg-[var(--accent-solid-hover)] border border-transparent shadow-xs',
    secondary:
      'bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-muted)] border border-[var(--border-strong)]',
    ghost:
      'bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] border border-transparent',
    danger:
      'bg-rose-600 text-white hover:bg-rose-700 dark:bg-rose-400 dark:text-zinc-950 dark:hover:bg-rose-300 border border-transparent',
    success:
      'bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-zinc-950 dark:hover:bg-emerald-400 border border-transparent shadow-xs',
  };
  const sizes: Record<BtnSize, string> = {
    sm: 'h-8 px-2.5 text-[12.5px] gap-1.5',
    md: 'h-9 px-3.5 text-sm gap-2',
  };
  const hasPopup =
    rest['aria-haspopup'] !== undefined &&
    rest['aria-haspopup'] !== false &&
    rest['aria-haspopup'] !== 'false';
  return (
    <button
      {...rest}
      className={cn(
        'inline-flex items-center justify-center rounded-lg font-medium transition-[color,background-color,border-color,transform] duration-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 disabled:pointer-events-none disabled:opacity-50 cursor-pointer whitespace-nowrap',
        !hasPopup && 'active:translate-y-px',
        variants[variant],
        sizes[size],
        className
      )}
    >
      {children}
    </button>
  );
}

/* ---------- Badge ---------- */
export type BadgeTone = 'neutral' | 'emerald' | 'amber' | 'rose' | 'blue' | 'violet';

const TONE_MAP: Record<BadgeTone, string> = {
  neutral: 'bg-zinc-100 text-zinc-700 border-zinc-200/80 dark:bg-zinc-800/80 dark:text-zinc-300 dark:border-zinc-700/80',
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70',
  amber: 'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/70',
  rose: 'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800/70',
  blue: 'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800/70',
  violet: 'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800/70',
};

export function Badge({
  children,
  tone = 'neutral',
  className,
}: {
  children: React.ReactNode;
  tone?: BadgeTone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11.5px] font-medium leading-4 whitespace-nowrap',
        TONE_MAP[tone],
        className
      )}
    >
      {children}
    </span>
  );
}

/* ---------- StatusDot ---------- */
export function StatusDot({
  status,
}: {
  status: 'online' | 'degraded' | 'offline' | 'standby' | 'running' | 'done' | 'failed' | 'stopped';
}) {
  const map: Record<string, string> = {
    online: 'bg-emerald-500',
    running: 'bg-emerald-500 animate-pulse',
    done: 'bg-emerald-500',
    degraded: 'bg-amber-500',
    standby: 'bg-zinc-400 dark:bg-zinc-500',
    stopped: 'bg-zinc-400 dark:bg-zinc-500',
    offline: 'bg-rose-500',
    failed: 'bg-rose-500',
  };
  return <span className={cn('inline-block h-2 w-2 shrink-0 rounded-full', map[status] || 'bg-zinc-400')} />;
}

/* ---------- ToggleSwitch ---------- */
export function ToggleSwitch({
  checked,
  onChange,
  disabled = false,
  label,
  ariaLabel,
  size = 'md',
  className,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: React.ReactNode;
  ariaLabel?: string;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const isSm = size === 'sm';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel || (typeof label === 'string' ? label : undefined)}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={cn(
        'group inline-flex items-center gap-2 text-left focus:outline-none disabled:pointer-events-none disabled:opacity-50 cursor-pointer',
        className
      )}
    >
      <span
        className={cn(
          'relative inline-flex shrink-0 items-center rounded-full transition-colors duration-150 group-focus-visible:ring-2 group-focus-visible:ring-emerald-500/50 group-focus-visible:ring-offset-1 dark:group-focus-visible:ring-offset-zinc-950',
          isSm ? 'h-4 w-7' : 'h-5 w-9',
          checked
            ? 'bg-emerald-500 dark:bg-emerald-500'
            : 'bg-zinc-300 dark:bg-zinc-700'
        )}
      >
        <span
          className={cn(
            'pointer-events-none inline-block rounded-full bg-white shadow-xs transition-transform duration-150',
            isSm ? 'h-3 w-3' : 'h-4 w-4',
            checked
              ? isSm
                ? 'translate-x-[14px]'
                : 'translate-x-[18px]'
              : 'translate-x-0.5'
          )}
        />
      </span>
      {label !== undefined && label !== null && (
        <span className="select-none text-xs text-zinc-700 dark:text-zinc-300">{label}</span>
      )}
    </button>
  );
}

/* ---------- Checkbox (Custom Zinc Checkbox, zero native OS blue box) ---------- */
export function Checkbox({
  checked,
  indeterminate = false,
  onChange,
  disabled = false,
  label,
  className,
  ariaLabel,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: React.ReactNode;
  className?: string;
  ariaLabel?: string;
}) {
  const active = checked || indeterminate;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? 'mixed' : checked}
      aria-label={ariaLabel || (typeof label === 'string' ? label : undefined)}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={cn(
        'group inline-flex items-center gap-2 text-left focus:outline-none disabled:pointer-events-none disabled:opacity-50 cursor-pointer',
        className
      )}
    >
      <span
        className={cn(
          'flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors duration-100 group-focus-visible:ring-2 group-focus-visible:ring-zinc-400/70',
          active
            ? 'border-[var(--accent-solid)] bg-[var(--accent-solid)] text-[var(--accent-fg)]'
            : 'border-zinc-300 bg-[var(--bg-surface)] text-transparent group-hover:border-zinc-400 dark:border-zinc-700 dark:group-hover:border-zinc-500'
        )}
      >
        {indeterminate ? (
          <Minus className="h-2.5 w-2.5 stroke-[3]" />
        ) : checked ? (
          <Check className="h-2.5 w-2.5 stroke-[3]" />
        ) : null}
      </span>
      {label !== undefined && label !== null && (
        <span className="select-none text-xs text-zinc-700 dark:text-zinc-300">{label}</span>
      )}
    </button>
  );
}

/* ---------- SearchInput ---------- */
export function SearchInput({
  value,
  onChange,
  placeholder,
  className,
  inputRef,
  size = 'sm',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  size?: 'sm' | 'md';
}) {
  const { t } = useI18n();
  const resolvedPlaceholder = placeholder ?? t('搜索…', 'Search...');
  const innerRef = useRef<HTMLInputElement | null>(null);
  const setRefs = useCallback(
    (node: HTMLInputElement | null) => {
      innerRef.current = node;
      if (inputRef && 'current' in inputRef) {
        (inputRef as React.MutableRefObject<HTMLInputElement | null>).current = node;
      }
    },
    [inputRef]
  );

  return (
    <div className={cn('relative inline-flex items-center', className)}>
      <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-zinc-400 dark:text-zinc-500" />
      <input
        ref={setRefs}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={resolvedPlaceholder}
        className={cn(
          'w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] placeholder:text-zinc-400 transition-colors focus:border-[var(--border-strong)] focus:outline-none focus:ring-2 focus:ring-zinc-400/20 dark:placeholder:text-zinc-500 dark:focus:ring-zinc-500/20',
          size === 'sm' ? 'h-8 pl-8 pr-7 text-xs' : 'h-9 pl-8.5 pr-8 text-[13px]'
        )}
      />
      {value.length > 0 && (
        <button
          type="button"
          onClick={() => {
            onChange('');
            innerRef.current?.focus();
          }}
          aria-label={t('清空搜索', 'Clear search')}
          className="absolute right-1.5 flex h-5 w-5 items-center justify-center rounded text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}

/* ---------- HubTabBar ---------- */
export interface HubTabItem<T extends string = string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
  badge?: string | number | { text: string | number; tone?: BadgeTone };
  show?: boolean;
  disabled?: boolean;
  title?: string;
}

export function HubTabBar<T extends string = string>({
  tabs,
  activeTab,
  onChange,
  rightSlot,
  className,
}: {
  tabs: Array<HubTabItem<T>>;
  activeTab: T;
  onChange: (id: T) => void;
  rightSlot?: React.ReactNode;
  className?: string;
}) {
  const visibleTabs = tabs.filter((t) => t.show !== false);

  return (
    <div
      className={cn(
        'flex h-10 shrink-0 items-center justify-between gap-3 border-b border-zinc-200/80 dark:border-zinc-800/80',
        className
      )}
    >
      <div role="tablist" className="flex h-full min-w-0 items-center gap-1 overflow-x-auto">
        {visibleTabs.map((t) => {
          const active = activeTab === t.id;
          const badgeObj =
            t.badge !== undefined && t.badge !== null && typeof t.badge === 'object' ? t.badge : null;
          const badgePrimitive =
            t.badge !== undefined && t.badge !== null && typeof t.badge !== 'object' && String(t.badge) !== ''
              ? t.badge
              : null;

          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              disabled={t.disabled}
              title={t.title}
              onClick={() => {
                if (!t.disabled) onChange(t.id);
              }}
              className={cn(
                'relative inline-flex h-full shrink-0 items-center gap-1.5 px-2.5 text-[12.5px] font-medium transition-colors focus:outline-none focus-visible:text-[var(--text-primary)] disabled:pointer-events-none disabled:opacity-45 cursor-pointer',
                active
                  ? 'text-[var(--accent-text)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              )}
            >
              {t.icon && <span className="shrink-0">{t.icon}</span>}
              <span className="whitespace-nowrap">{t.label}</span>
              {badgeObj && String(badgeObj.text) !== '' && (
                <span
                  className={cn(
                    'inline-flex items-center rounded-full border px-1.5 py-0.5 font-mono text-[10px] leading-none font-semibold tabular-nums',
                    TONE_MAP[badgeObj.tone || 'neutral']
                  )}
                >
                  {badgeObj.text}
                </span>
              )}
              {badgePrimitive !== null && (
                <span
                  className={cn(
                    'inline-flex items-center rounded-full px-1.5 py-0.5 font-mono text-[10px] leading-none font-medium tabular-nums',
                    active
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'bg-[var(--bg-muted)] text-[var(--text-secondary)]'
                  )}
                >
                  {badgePrimitive}
                </span>
              )}
              {active && (
                <span className="absolute inset-x-1 bottom-0 h-[2px] rounded-full bg-[var(--accent-bar)]" />
              )}
            </button>
          );
        })}
      </div>

      {rightSlot && <div className="flex shrink-0 items-center gap-1.5">{rightSlot}</div>}
    </div>
  );
}

/* ---------- Custom SelectMenu (Zero native OS <select>, portal-positioned) ---------- */
export interface SelectOption {
  value: string;
  label: string;
  hint?: string;
}

export function SelectMenu({
  value,
  onChange,
  options,
  placeholder,
  className,
  size = 'md',
  placement = 'bottom',
  disabled = false,
}: {
  value: string;
  onChange: (val: string) => void;
  options: SelectOption[];
  placeholder?: string;
  className?: string;
  size?: 'sm' | 'md';
  placement?: 'bottom' | 'top';
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const resolvedPlaceholder = placeholder ?? t('请选择', 'Select...');
  const [open, setOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState<number>(-1);
  const [pos, setPos] = useState<{ top: number; left: number; minWidth: number; ready: boolean; openedTop: boolean }>({
    top: 0,
    left: 0,
    minWidth: 0,
    ready: false,
    openedTop: placement === 'top',
  });

  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  const openMenu = useCallback(() => {
    if (disabled) return;
    const curIdx = options.findIndex((o) => o.value === value);
    setHighlightedIdx(curIdx >= 0 ? curIdx : options.length > 0 ? 0 : -1);
    setPos((prev) => ({ ...prev, ready: false }));
    setOpen(true);
  }, [disabled, options, value]);

  const selectIndex = useCallback(
    (idx: number) => {
      const opt = options[idx];
      if (!opt) return;
      onChange(opt.value);
      setOpen(false);
      triggerRef.current?.focus();
    },
    [options, onChange]
  );

  useOverlayEscape(open, () => {
    setOpen(false);
    triggerRef.current?.focus();
  });

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onScroll = (e: Event) => {
      const t = e.target;
      if (menuRef.current && t instanceof Node && menuRef.current.contains(t)) return;
      if (
        t instanceof Node &&
        t !== document &&
        t !== document.documentElement &&
        t !== document.body &&
        triggerRef.current &&
        !t.contains(triggerRef.current)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        if (!options.length) return;
        setHighlightedIdx((prev) => (prev < 0 ? 0 : (prev + 1) % options.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        if (!options.length) return;
        setHighlightedIdx((prev) => (prev <= 0 ? options.length - 1 : prev - 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        e.stopPropagation();
        if (options.length) setHighlightedIdx(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        if (options.length) setHighlightedIdx(options.length - 1);
      } else if (e.key === 'Enter' || e.key === ' ') {
        if (highlightedIdx >= 0 && highlightedIdx < options.length) {
          e.preventDefault();
          e.stopPropagation();
          selectIndex(highlightedIdx);
        }
      } else if (e.key === 'Tab') {
        setOpen(false);
      }
    };

    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, options, highlightedIdx, selectIndex]);

  useEffect(() => {
    if (!open || highlightedIdx < 0) return;
    optionRefs.current[highlightedIdx]?.scrollIntoView({ block: 'nearest' });
  }, [open, highlightedIdx]);

  useLayoutEffect(() => {
    if (!open) return;
    const updatePos = () => {
      const trigger = triggerRef.current;
      const menu = menuRef.current;
      if (!trigger || !menu) return;

      const tr = trigger.getBoundingClientRect();
      const mr = menu.getBoundingClientRect();
      const gap = 6;
      const margin = 8;
      const vw = window.visualViewport?.width ?? window.innerWidth;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const menuH = mr.height || 0;
      const menuW = Math.max(tr.width, mr.width);
      const spaceBelow = vh - tr.bottom - margin;
      const spaceAbove = tr.top - margin;

      let openTop = placement === 'top';
      if (!openTop && spaceBelow < menuH + gap && spaceAbove > spaceBelow) {
        openTop = true;
      } else if (openTop && spaceAbove < menuH + gap && spaceBelow > spaceAbove) {
        openTop = false;
      }

      let top = openTop ? tr.top - menuH - gap : tr.bottom + gap;
      top = Math.max(margin, Math.min(top, vh - menuH - margin));

      let left = tr.left;
      if (left + menuW > vw - margin) {
        left = Math.max(margin, tr.right - menuW);
      }
      left = Math.max(margin, Math.min(left, vw - menuW - margin));

      setPos({ top, left, minWidth: tr.width, ready: true, openedTop: openTop });
    };
    updatePos();
    const vv = window.visualViewport;
    window.addEventListener('resize', updatePos);
    vv?.addEventListener('resize', updatePos);
    return () => {
      window.removeEventListener('resize', updatePos);
      vv?.removeEventListener('resize', updatePos);
    };
  }, [open, placement, options.length]);

  const active = options.find((o) => o.value === value);

  return (
    <div ref={wrapRef} className={cn('relative inline-block text-left', className)}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          if (open) setOpen(false);
          else openMenu();
        }}
        onKeyDown={(e) => {
          if (disabled || open) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openMenu();
          }
        }}
        className={cn(
          'flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)] focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 disabled:pointer-events-none disabled:opacity-50 cursor-pointer',
          size === 'sm' ? 'h-8 px-2.5 text-xs' : 'h-9 px-3 text-[13px]'
        )}
      >
        <span className="truncate">{active ? active.label : resolvedPlaceholder}</span>
        <ChevronDown className={cn('h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform', open && 'rotate-180')} />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              minWidth: pos.minWidth || undefined,
              visibility: pos.ready ? 'visible' : 'hidden',
            }}
            className={cn(
              pos.openedTop ? 'anim-pop-up' : 'anim-pop',
              'fixed z-[75] max-h-64 max-w-[min(360px,calc(100vw-16px))] overflow-y-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1 shadow-xl'
            )}
          >
            {options.map((opt, idx) => {
              const selected = opt.value === value;
              const highlighted = idx === highlightedIdx;
              return (
                <button
                  key={opt.value}
                  ref={(el) => {
                    optionRefs.current[idx] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setHighlightedIdx(idx)}
                  onClick={() => selectIndex(idx)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer',
                    selected
                      ? 'bg-zinc-100 font-medium text-zinc-950 dark:bg-zinc-800 dark:text-white'
                      : highlighted
                        ? 'bg-zinc-100/80 text-zinc-900 dark:bg-zinc-800/70 dark:text-zinc-100'
                        : 'text-zinc-700 hover:bg-zinc-100/70 dark:text-zinc-300 dark:hover:bg-zinc-800/60'
                  )}
                >
                  <div className="min-w-0">
                    <div className="truncate">{opt.label}</div>
                    {opt.hint && <div className="truncate text-[10px] text-zinc-400">{opt.hint}</div>}
                  </div>
                  {selected && <Check className="h-3.5 w-3.5 shrink-0 text-zinc-900 dark:text-zinc-100" />}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
}

/* ---------- ActionMenu (Compact Dropdown Action Group, portal-positioned) ---------- */
export interface ActionMenuItem {
  id: string;
  label: string;
  hint?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

export function ActionMenu({
  label,
  icon,
  items,
  variant = 'secondary',
  size = 'sm',
  align = 'right',
  disabled = false,
}: {
  label: string;
  icon?: React.ReactNode;
  items: ActionMenuItem[];
  variant?: BtnVariant;
  size?: BtnSize;
  align?: 'left' | 'right';
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const [pos, setPos] = useState<{ top: number; left: number; ready: boolean }>({
    top: 0,
    left: 0,
    ready: false,
  });

  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const focusFromKeyboardRef = useRef(false);

  const getEnabledIndices = useCallback(
    () =>
      items.reduce<number[]>((acc, item, idx) => {
        if (!item.disabled) acc.push(idx);
        return acc;
      }, []),
    [items]
  );

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false);
    setHighlightedIdx(-1);
    focusFromKeyboardRef.current = false;
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const openMenu = useCallback(
    (initialIdx = -1, fromKeyboard = false) => {
      if (disabled) return;
      focusFromKeyboardRef.current = fromKeyboard;
      setHighlightedIdx(initialIdx);
      setPos((prev) => ({ ...prev, ready: false }));
      setOpen(true);
    },
    [disabled]
  );

  useEffect(() => {
    if (disabled && open) closeMenu(false);
  }, [disabled, open, closeMenu]);

  useOverlayEscape(open, () => closeMenu(true));

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      closeMenu(false);
    };
    const onScroll = (e: Event) => {
      const t = e.target;
      if (menuRef.current && t instanceof Node && menuRef.current.contains(t)) return;
      if (
        t instanceof Node &&
        t !== document &&
        t !== document.documentElement &&
        t !== document.body &&
        triggerRef.current &&
        !t.contains(triggerRef.current)
      ) {
        return;
      }
      closeMenu(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        const enabledIndices = getEnabledIndices();
        if (enabledIndices.length === 0) return;
        focusFromKeyboardRef.current = true;
        setHighlightedIdx((prev) => {
          const curPos = enabledIndices.indexOf(prev);
          return curPos < 0 ? enabledIndices[0] : enabledIndices[(curPos + 1) % enabledIndices.length];
        });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        const enabledIndices = getEnabledIndices();
        if (enabledIndices.length === 0) return;
        focusFromKeyboardRef.current = true;
        setHighlightedIdx((prev) => {
          const curPos = enabledIndices.indexOf(prev);
          return curPos <= 0 ? enabledIndices[enabledIndices.length - 1] : enabledIndices[curPos - 1];
        });
      } else if (e.key === 'Home') {
        e.preventDefault();
        e.stopPropagation();
        const enabledIndices = getEnabledIndices();
        if (enabledIndices.length === 0) return;
        focusFromKeyboardRef.current = true;
        setHighlightedIdx(enabledIndices[0]);
      } else if (e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        const enabledIndices = getEnabledIndices();
        if (enabledIndices.length === 0) return;
        focusFromKeyboardRef.current = true;
        setHighlightedIdx(enabledIndices[enabledIndices.length - 1]);
      } else if (e.key === 'Enter' || e.key === ' ') {
        if (highlightedIdx >= 0 && highlightedIdx < items.length && !items[highlightedIdx]?.disabled) {
          e.preventDefault();
          e.stopPropagation();
          const chosen = items[highlightedIdx];
          closeMenu(false);
          chosen.onSelect();
        }
      } else if (e.key === 'Tab') {
        closeMenu(false);
      }
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, items, highlightedIdx, getEnabledIndices, closeMenu]);

  useEffect(() => {
    if (!open || !pos.ready || highlightedIdx < 0) return;
    const node = itemRefs.current[highlightedIdx];
    if (!node) return;
    node.scrollIntoView({ block: 'nearest' });
    if (focusFromKeyboardRef.current) {
      node.focus({ preventScroll: true });
    }
  }, [open, pos.ready, highlightedIdx]);

  useLayoutEffect(() => {
    if (!open) return;
    const updatePos = () => {
      const trigger = wrapRef.current;
      const menu = menuRef.current;
      if (!trigger || !menu) return;

      const tr = trigger.getBoundingClientRect();
      const mr = menu.getBoundingClientRect();
      const gap = 6;
      const margin = 8;
      const vw = window.visualViewport?.width ?? window.innerWidth;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const menuH = mr.height || 0;
      const menuW = mr.width || 196;
      const spaceBelow = vh - tr.bottom - margin;
      const spaceAbove = tr.top - margin;

      const openTop = spaceBelow < menuH + gap && spaceAbove > spaceBelow;
      let top = openTop ? tr.top - menuH - gap : tr.bottom + gap;
      top = Math.max(margin, Math.min(top, vh - menuH - margin));

      let left = align === 'right' ? tr.right - menuW : tr.left;
      left = Math.max(margin, Math.min(left, vw - menuW - margin));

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
  }, [open, align, items.length]);

  return (
    <div ref={wrapRef} className="relative inline-block text-left">
      <Button
        ref={triggerRef}
        type="button"
        variant={variant}
        size={size}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (open) {
            closeMenu(false);
          } else {
            openMenu(-1, false);
          }
        }}
        onKeyDown={(e) => {
          if (disabled || open) return;
          if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            const enabledIndices = getEnabledIndices();
            openMenu(enabledIndices[0] ?? -1, true);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            const enabledIndices = getEnabledIndices();
            openMenu(enabledIndices[enabledIndices.length - 1] ?? -1, true);
          }
        }}
      >
        {icon}
        <span>{label}</span>
        <ChevronDown className={cn('h-3.5 w-3.5 shrink-0 opacity-65 transition-transform', open && 'rotate-180')} />
      </Button>
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              visibility: pos.ready ? 'visible' : 'hidden',
            }}
            className="anim-pop fixed z-[75] max-h-72 min-w-[196px] overflow-y-auto rounded-lg bg-[var(--bg-surface)] p-1 shadow-xl ring-1 ring-[var(--border-strong)]"
          >
            {items.map((item, idx) => {
              const highlighted = idx === highlightedIdx;
              return (
                <button
                  key={item.id}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onMouseEnter={() => {
                    focusFromKeyboardRef.current = false;
                    if (!item.disabled) setHighlightedIdx(idx);
                  }}
                  onClick={() => {
                    closeMenu(false);
                    item.onSelect();
                  }}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors focus:outline-none cursor-pointer disabled:pointer-events-none disabled:opacity-45',
                    item.danger
                      ? highlighted
                        ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400'
                        : 'text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50'
                      : highlighted
                        ? 'bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100'
                        : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800'
                  )}
                >
                  {item.icon && <span className="shrink-0 opacity-80">{item.icon}</span>}
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{item.label}</div>
                    {item.hint && <div className="truncate text-[10px] text-zinc-500 dark:text-zinc-400">{item.hint}</div>}
                  </div>
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
}

/* ---------- EmptyState ---------- */
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-zinc-200 bg-zinc-50/50 px-6 py-12 text-center dark:border-zinc-800 dark:bg-zinc-900/30">
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
        {icon}
      </div>
      <h3 className="text-sm font-medium text-zinc-900 dark:text-zinc-100">{title}</h3>
      <p className="mt-1 max-w-sm text-xs text-zinc-500 dark:text-zinc-400">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* ---------- Modal (Portaled, stack-safe Escape, ARIA dialog) ---------- */
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  maxWidth = 'max-w-lg',
  zIndexClass = 'z-50',
  dataConfirmModal = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: string;
  zIndexClass?: string;
  dataConfirmModal?: boolean;
}) {
  const { t } = useI18n();
  const titleId = useId();
  useOverlayEscape(open, onClose);
  const { mounted, closing } = usePresence(open, 145);

  if (!mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-confirm-modal={dataConfirmModal ? 'true' : undefined}
      className={cn('fixed inset-0 flex items-center justify-center p-4', zIndexClass, closing && 'pointer-events-none')}
    >
      <div
        className={cn(
          closing ? 'anim-overlay-out' : 'anim-overlay',
          'fixed inset-0 bg-black/20 backdrop-blur-[2px] dark:bg-black/45'
        )}
        onClick={onClose}
      />
      <div
        className={cn(
          closing ? 'anim-modal-out' : 'anim-modal',
          'relative z-10 flex max-h-[88vh] w-full flex-col overflow-hidden rounded-xl bg-[var(--bg-surface)] shadow-2xl ring-1 ring-[var(--border-strong)]',
          maxWidth
        )}
      >
        <div className="flex items-start justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <div>
            <h3 id={titleId} className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
              {title}
            </h3>
            {subtitle && <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('关闭弹窗', 'Close dialog')}
            className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 border-t border-zinc-200 bg-zinc-50/70 px-5 py-3 dark:border-zinc-800 dark:bg-zinc-900/50">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

/* ---------- Right Drawer (Portaled, stack-safe Escape, ARIA dialog) ---------- */
export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  maxWidth = 'max-w-md',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: string;
}) {
  const { t } = useI18n();
  const titleId = useId();
  useOverlayEscape(open, onClose);
  const { mounted, closing } = usePresence(open, 155);

  if (!mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className={cn('fixed inset-0 z-50 flex justify-end', closing && 'pointer-events-none')}
    >
      <div
        className={cn(
          closing ? 'anim-overlay-out' : 'anim-overlay',
          'fixed inset-0 bg-black/20 backdrop-blur-[2px] dark:bg-black/45'
        )}
        onClick={onClose}
      />
      <div
        className={cn(
          closing ? 'anim-sheet-out' : 'anim-sheet',
          'relative z-10 flex h-full w-full flex-col bg-[var(--bg-surface)] shadow-2xl ring-1 ring-[var(--border-strong)] transition-[max-width] duration-200',
          maxWidth
        )}
      >
        <div className="flex items-start justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <div>
            <h3 id={titleId} className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
              {title}
            </h3>
            {subtitle && <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('关闭抽屉', 'Close drawer')}
            className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 border-t border-zinc-200 bg-zinc-50/70 px-5 py-3 dark:border-zinc-800 dark:bg-zinc-900/50">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

/* ---------- ConfirmProvider & useConfirm ---------- */
export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

interface PendingConfirm {
  opts: ConfirmOptions;
  resolve: (confirmed: boolean) => void;
}

const ConfirmCtx = createContext<(opts: ConfirmOptions) => Promise<boolean>>(async () => false);

export function useConfirm(): (opts: ConfirmOptions) => Promise<boolean> {
  return useContext(ConfirmCtx);
}

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const [current, setCurrent] = useState<PendingConfirm | null>(null);
  const queueRef = useRef<PendingConfirm[]>([]);
  const activeRef = useRef<PendingConfirm | null>(null);

  const settle = useCallback((confirmed: boolean) => {
    const active = activeRef.current;
    if (!active) return;
    activeRef.current = null;
    active.resolve(confirmed);

    const next = queueRef.current.shift() || null;
    activeRef.current = next;
    setCurrent(next);
  }, []);

  const confirm = useCallback((opts: ConfirmOptions): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      const entry: PendingConfirm = { opts, resolve };
      if (!activeRef.current) {
        activeRef.current = entry;
        setCurrent(entry);
      } else {
        queueRef.current.push(entry);
      }
    });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      if (activeRef.current) settle(false);
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      if (activeRef.current) {
        activeRef.current.resolve(false);
        activeRef.current = null;
      }
      while (queueRef.current.length > 0) {
        queueRef.current.shift()?.resolve(false);
      }
    };
  }, [settle]);

  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      <Modal
        open={current !== null}
        onClose={() => settle(false)}
        title={current?.opts.title || t('确认操作', 'Confirm Action')}
        maxWidth="max-w-sm"
        zIndexClass="z-[82]"
        dataConfirmModal
        footer={
          <>
            <Button type="button" variant="secondary" size="sm" onClick={() => settle(false)}>
              {current?.opts.cancelText || t('取消', 'Cancel')}
            </Button>
            <Button
              type="button"
              variant={current?.opts.danger ? 'danger' : 'primary'}
              size="sm"
              autoFocus
              onClick={() => settle(true)}
            >
              {current?.opts.confirmText || t('确认', 'Confirm')}
            </Button>
          </>
        }
      >
        {current?.opts.description ? (
          <p className="whitespace-pre-line text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
            {current.opts.description}
          </p>
        ) : (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {t('请确认是否继续执行此操作。', 'Please confirm whether to proceed with this action.')}
          </p>
        )}
      </Modal>
    </ConfirmCtx.Provider>
  );
}

/* ---------- CopyButton ---------- */
export function CopyButton({
  text,
  label,
  className,
  variant = 'default',
}: {
  text: string;
  label?: string;
  className?: string;
  variant?: 'default' | 'dark' | 'ghost';
}) {
  const { t } = useI18n();
  const { push } = useToast();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const markCopied = () => {
    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 1500);
  };

  const handle = async () => {
    const ok = await copyText(text);
    if (ok) {
      markCopied();
    } else {
      push(t('复制失败，请检查剪贴板权限或手动复制', 'Copy failed. Check clipboard permissions or copy manually.'), 'error');
    }
  };

  const variantClasses: Record<'default' | 'dark' | 'ghost', string> = {
    default:
      'border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800',
    dark:
      'border border-zinc-700/80 bg-zinc-800/90 text-zinc-200 hover:bg-zinc-700 hover:text-white',
    ghost:
      'border border-transparent bg-transparent text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100',
  };

  return (
    <button
      type="button"
      onClick={handle}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium transition-[color,background-color,transform] duration-100 active:translate-y-px focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/70 cursor-pointer',
        variantClasses[variant],
        className
      )}
      title={t('复制', 'Copy')}
    >
      {copied ? <Check className="h-3 w-3 shrink-0 text-emerald-500" /> : <Copy className="h-3 w-3 shrink-0" />}
      {label && (
        <span className="inline-grid place-items-center">
          <span className={cn('col-start-1 row-start-1', copied && 'invisible')}>{label}</span>
          <span aria-hidden={!copied} className={cn('col-start-1 row-start-1', !copied && 'invisible')}>
            {t('已复制', 'Copied')}
          </span>
        </span>
      )}
    </button>
  );
}

/* ---------- InstantTooltip (0ms hover delay, portal-positioned) ---------- */
export function InstantTooltip({
  label,
  shortcut,
  side = 'top',
  disabled = false,
  className,
  children,
}: {
  label: React.ReactNode;
  shortcut?: string;
  side?: 'top' | 'bottom' | 'right';
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; ready: boolean }>({
    top: 0,
    left: 0,
    ready: false,
  });
  const triggerRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  useEffect(() => {
    if (!open) return;
    const onScroll = (e: Event) => {
      const t = e.target;
      if (
        t instanceof Node &&
        t !== document &&
        t !== document.documentElement &&
        t !== document.body &&
        triggerRef.current &&
        !t.contains(triggerRef.current)
      ) {
        return;
      }
      setOpen(false);
    };
    const close = () => setOpen(false);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || disabled) return;
    const trigger = triggerRef.current;
    const tip = tipRef.current;
    if (!trigger || !tip) return;
    const tr = trigger.getBoundingClientRect();
    const pr = tip.getBoundingClientRect();
    const gap = 8;
    const margin = 8;
    let top = 0;
    let left = 0;

    if (side === 'right') {
      top = tr.top + (tr.height - pr.height) / 2;
      left = tr.right + gap;
    } else if (side === 'bottom') {
      top = tr.bottom + gap;
      left = tr.left + (tr.width - pr.width) / 2;
    } else {
      top = tr.top - pr.height - gap;
      left = tr.left + (tr.width - pr.width) / 2;
    }

    const maxLeft = window.innerWidth - pr.width - margin;
    const maxTop = window.innerHeight - pr.height - margin;
    left = Math.max(margin, Math.min(left, maxLeft));
    top = Math.max(margin, Math.min(top, maxTop));

    setPos({ top, left, ready: true });
  }, [open, disabled, side, label, shortcut]);

  const hasCustomDisplay = Boolean(
    className && /\b(?:hidden|block|inline|inline-block|flex|inline-flex|grid|inline-grid)\b/.test(className)
  );

  return (
    <span
      ref={triggerRef}
      className={cn(!hasCustomDisplay && 'inline-flex', className)}
      onMouseEnter={
        disabled
          ? undefined
          : () => {
              setPos((prev) => ({ ...prev, ready: false }));
              setOpen(true);
            }
      }
      onMouseLeave={disabled ? undefined : () => setOpen(false)}
      onFocus={
        disabled
          ? undefined
          : () => {
              setPos((prev) => ({ ...prev, ready: false }));
              setOpen(true);
            }
      }
      onBlur={disabled ? undefined : () => setOpen(false)}
      onPointerDown={disabled ? undefined : () => setOpen(false)}
    >
      {children}
      {!disabled &&
        open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={tipRef}
            role="tooltip"
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              visibility: pos.ready ? 'visible' : 'hidden',
            }}
            className="pointer-events-none fixed z-[85]"
          >
            <div className="anim-pop inline-flex items-center gap-1.5 rounded-md bg-zinc-900 px-2 py-1 text-[11px] font-medium whitespace-nowrap text-zinc-50 shadow-lg ring-1 ring-white/10 dark:bg-zinc-100 dark:text-zinc-950 dark:ring-black/10">
              <span>{label}</span>
              {shortcut && (
                <kbd className="rounded bg-white/15 px-1 py-0.5 font-mono text-[10px] leading-none text-zinc-200 dark:bg-black/10 dark:text-zinc-700">
                  {shortcut}
                </kbd>
              )}
            </div>
          </div>,
          document.body
        )}
    </span>
  );
}

/* ---------- Toast (5.5s error / 3.4s info+success, pause on hover) ---------- */
interface ToastItem {
  id: number;
  tone: 'success' | 'error' | 'info';
  message: string;
}

interface ToastTimerMeta {
  timer: number | null;
  remaining: number;
  startedAt: number;
}

const ToastCtx = createContext<{ push: (message: string, tone?: 'success' | 'error' | 'info') => void }>({
  push: () => {},
});

export function useToast() {
  return useContext(ToastCtx);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const { t, lang } = useI18n();
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const timers = useRef<Map<number, ToastTimerMeta>>(new Map());

  const dismiss = useCallback((id: number) => {
    const meta = timers.current.get(id);
    if (meta?.timer !== null && meta?.timer !== undefined) {
      window.clearTimeout(meta.timer);
    }
    timers.current.delete(id);
    setItems((prev) => prev.filter((x) => x.id !== id));
  }, []);

  const scheduleDismiss = useCallback(
    (id: number, durationMs: number) => {
      const prev = timers.current.get(id);
      if (prev?.timer !== null && prev?.timer !== undefined) {
        window.clearTimeout(prev.timer);
      }
      const tid = window.setTimeout(() => {
        timers.current.delete(id);
        setItems((list) => list.filter((x) => x.id !== id));
      }, durationMs);
      timers.current.set(id, {
        timer: tid,
        remaining: durationMs,
        startedAt: Date.now(),
      });
    },
    []
  );

  const pauseTimer = useCallback((id: number) => {
    const meta = timers.current.get(id);
    if (!meta || meta.timer === null) return;
    window.clearTimeout(meta.timer);
    const elapsed = Date.now() - meta.startedAt;
    meta.timer = null;
    meta.remaining = Math.max(400, meta.remaining - elapsed);
  }, []);

  const resumeTimer = useCallback(
    (id: number) => {
      const meta = timers.current.get(id);
      if (!meta || meta.timer !== null) return;
      scheduleDismiss(id, meta.remaining);
    },
    [scheduleDismiss]
  );

  useEffect(() => {
    const map = timers.current;
    return () => {
      map.forEach((meta) => {
        if (meta.timer !== null) window.clearTimeout(meta.timer);
      });
      map.clear();
    };
  }, []);

  const push = useCallback(
    (message: string, tone: 'success' | 'error' | 'info' = 'info') => {
      seq.current += 1;
      const id = seq.current;
      const duration = tone === 'error' ? 5500 : 3400;
      setItems((prev) => {
        const next = [...prev, { id, tone, message }];
        if (next.length > 4) {
          const evicted = next.slice(0, next.length - 4);
          evicted.forEach((e) => {
            const m = timers.current.get(e.id);
            if (m?.timer !== null && m?.timer !== undefined) window.clearTimeout(m.timer);
            timers.current.delete(e.id);
          });
          return next.slice(-4);
        }
        return next;
      });
      scheduleDismiss(id, duration);
    },
    [scheduleDismiss]
  );

  const toastLayer = (
    <div className="pointer-events-none fixed right-4 bottom-4 z-[70] flex flex-col gap-2">
      {items.map((item) => (
        <div
          key={item.id}
          role="status"
          aria-live={item.tone === 'error' ? 'assertive' : 'polite'}
          onMouseEnter={() => pauseTimer(item.id)}
          onMouseLeave={() => resumeTimer(item.id)}
          className="anim-toast pointer-events-auto flex max-w-md items-center gap-2 rounded-lg bg-white px-3.5 py-2.5 text-xs font-medium text-zinc-900 shadow-lg ring-1 ring-black/10 dark:bg-zinc-900 dark:text-zinc-100 dark:ring-white/10"
        >
          {item.tone === 'success' && <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />}
          {item.tone === 'error' && <AlertCircle className="h-4 w-4 shrink-0 text-rose-500" />}
          {item.tone === 'info' && <Info className="h-4 w-4 shrink-0 text-sky-500" />}
          <span className="break-words">{localizeRuntimeText(item.message, lang)}</span>
          <button
            type="button"
            onClick={() => dismiss(item.id)}
            aria-label={t('关闭通知', 'Dismiss notification')}
            className="ml-1 -mr-1 shrink-0 rounded p-0.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );

  const toastCtxValue = useMemo(() => ({ push }), [push]);

  return (
    <ToastCtx.Provider value={toastCtxValue}>
      {children}
      {typeof document !== 'undefined' ? createPortal(toastLayer, document.body) : toastLayer}
    </ToastCtx.Provider>
  );
}
