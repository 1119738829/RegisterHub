import { useEffect, useMemo, useState } from 'react';
import { cn } from '../UiPrimitives';

export interface ProviderIconProps {
  name?: string;
  baseUrl?: string;
  model?: string;
  format?: string;
  iconUrl?: string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

type BrandKey =
  | 'magpie'
  | 'openai'
  | 'anthropic'
  | 'deepseek'
  | 'gemini'
  | 'openrouter'
  | 'siliconflow'
  | 'ollama';

function detectBrand(name = '', baseUrl = '', model = '', format = ''): BrandKey | null {
  const hay = `${name} ${baseUrl} ${model}`.toLowerCase();
  if (hay.includes('magpie')) return 'magpie';
  if (hay.includes('openrouter')) return 'openrouter';
  if (hay.includes('siliconflow') || hay.includes('硅基')) return 'siliconflow';
  if (hay.includes('ollama') || hay.includes(':11434')) return 'ollama';
  if (hay.includes('deepseek')) return 'deepseek';
  if (hay.includes('gemini') || hay.includes('generativelanguage') || hay.includes('googleapis')) return 'gemini';
  if (hay.includes('anthropic') || hay.includes('claude')) return 'anthropic';
  if (
    hay.includes('openai') ||
    hay.includes('chatgpt') ||
    /\bgpt-[345o]/.test(hay) ||
    /\bo[134](?:-|\b)/.test(hay)
  ) {
    return 'openai';
  }
  if (format === 'anthropic') return 'anthropic';
  if (format === 'openai-responses') return 'openai';
  return null;
}

const BRAND_STYLES: Record<BrandKey, { box: string; icon: string }> = {
  magpie: {
    box: 'border-violet-200/90 bg-violet-50/90 text-violet-700 dark:border-violet-800/70 dark:bg-violet-950/60 dark:text-violet-300',
    icon: 'text-violet-600 dark:text-violet-300',
  },
  openai: {
    box: 'border-emerald-200/90 bg-emerald-50/90 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300',
    icon: 'text-emerald-600 dark:text-emerald-300',
  },
  anthropic: {
    box: 'border-amber-200/90 bg-amber-50/90 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/55 dark:text-amber-300',
    icon: 'text-amber-700 dark:text-amber-300',
  },
  deepseek: {
    box: 'border-sky-200/90 bg-sky-50/90 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-300',
    icon: 'text-sky-600 dark:text-sky-300',
  },
  gemini: {
    box: 'border-indigo-200/90 bg-indigo-50/90 text-indigo-700 dark:border-indigo-800/70 dark:bg-indigo-950/60 dark:text-indigo-300',
    icon: 'text-indigo-600 dark:text-indigo-300',
  },
  openrouter: {
    box: 'border-purple-200/90 bg-purple-50/90 text-purple-700 dark:border-purple-800/70 dark:bg-purple-950/60 dark:text-purple-300',
    icon: 'text-purple-600 dark:text-purple-300',
  },
  siliconflow: {
    box: 'border-cyan-200/90 bg-cyan-50/90 text-cyan-700 dark:border-cyan-800/70 dark:bg-cyan-950/60 dark:text-cyan-300',
    icon: 'text-cyan-600 dark:text-cyan-300',
  },
  ollama: {
    box: 'border-zinc-200/90 bg-zinc-100/90 text-zinc-700 dark:border-zinc-700/80 dark:bg-zinc-800/80 dark:text-zinc-200',
    icon: 'text-zinc-700 dark:text-zinc-200',
  },
};

const MONOGRAM_PALETTE = [
  'border-zinc-200/90 bg-zinc-100/80 text-zinc-700 dark:border-zinc-700/80 dark:bg-zinc-800/70 dark:text-zinc-200',
  'border-sky-200/80 bg-sky-50/80 text-sky-700 dark:border-sky-800/60 dark:bg-sky-950/50 dark:text-sky-300',
  'border-violet-200/80 bg-violet-50/80 text-violet-700 dark:border-violet-800/60 dark:bg-violet-950/50 dark:text-violet-300',
  'border-emerald-200/80 bg-emerald-50/80 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300',
  'border-amber-200/80 bg-amber-50/80 text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-300',
  'border-rose-200/80 bg-rose-50/80 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300',
];

function hashIndex(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) {
    h = (h * 31 + text.charCodeAt(i)) | 0;
  }
  return Math.abs(h) % MONOGRAM_PALETTE.length;
}

function getMonogram(name?: string, model?: string): string {
  const src = (name || model || 'AI').trim();
  if (!src) return 'AI';
  // If starts with CJK, use first character
  if (/^[\u4e00-\u9fa5]/.test(src)) {
    return src.slice(0, 1);
  }
  const words = src.replace(/[^a-zA-Z0-9\s-]/g, ' ').split(/[\s-]+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return src.slice(0, 2).toUpperCase();
}

function BrandGlyph({ brand, svgClass }: { brand: BrandKey; svgClass: string }) {
  switch (brand) {
    case 'openai':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={svgClass}>
          <path d="M12 3.5a4.5 4.5 0 0 1 4.1 2.64 4.5 4.5 0 0 1 3.32 6.86 4.5 4.5 0 0 1-2.32 7.36A4.5 4.5 0 0 1 12 20.5a4.5 4.5 0 0 1-4.1-2.64 4.5 4.5 0 0 1-3.32-6.86 4.5 4.5 0 0 1 2.32-7.36A4.5 4.5 0 0 1 12 3.5Z" />
          <polygon points="12 8.2 15.3 10.1 15.3 13.9 12 15.8 8.7 13.9 8.7 10.1" />
        </svg>
      );
    case 'anthropic':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" className={svgClass}>
          <path d="M6.2 18.5 11.4 5.5h1.2l5.2 13" />
          <path d="M8.6 14h6.8" />
        </svg>
      );
    case 'deepseek':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={svgClass}>
          <path d="M4.5 14.2c1.4-4.2 5-6.7 9.1-6.7 3 0 5.1 1.6 5.9 4.3-1.6.5-2.7 1.3-3.5 2.7-1.4 2.4-4.2 3.5-7.2 3-2.1-.3-3.6-1.4-4.3-3.3Z" />
          <circle cx="14.2" cy="11.5" r="1" fill="currentColor" stroke="none" />
          <path d="M4.2 11.8c1-.2 1.8.2 2.4 1" />
        </svg>
      );
    case 'gemini':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" className={svgClass}>
          <path d="M12 2.5c1.1 5.1 4.4 8.4 9.5 9.5-5.1 1.1-8.4 4.4-9.5 9.5-1.1-5.1-4.4-8.4-9.5-9.5 5.1-1.1 8.4-4.4 9.5-9.5Z" />
        </svg>
      );
    case 'openrouter':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={svgClass}>
          <circle cx="5.5" cy="12" r="2.2" />
          <circle cx="18.5" cy="6.5" r="2.2" />
          <circle cx="18.5" cy="17.5" r="2.2" />
          <path d="M7.7 11.1 16.3 7.4M7.7 12.9l8.6 3.7" />
        </svg>
      );
    case 'siliconflow':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={svgClass}>
          <rect x="6" y="6" width="12" height="12" rx="2.5" />
          <path d="M9.5 9.5h5v5h-5z" />
          <path d="M9 2.8v2.2M15 2.8v2.2M9 19v2.2M15 19v2.2M2.8 9H5M2.8 15H5M19 9h2.2M19 15h2.2" />
        </svg>
      );
    case 'ollama':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={svgClass}>
          <path d="M8.5 5.5v3.5M15.5 5.5v3.5" />
          <rect x="6" y="8.5" width="12" height="10" rx="4" />
          <circle cx="10" cy="13" r="0.9" fill="currentColor" stroke="none" />
          <circle cx="14" cy="13" r="0.9" fill="currentColor" stroke="none" />
          <path d="M10.5 16h3" />
        </svg>
      );
    case 'magpie':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={svgClass}>
          <path d="M4.5 16.5 11.5 6l3.2 4.4L19.5 7l-3.4 9.5H4.5Z" />
          <path d="M8.5 16.5 11.8 11l3 5.5" />
        </svg>
      );
  }
}

export function ProviderIcon({
  name,
  baseUrl,
  model,
  format,
  iconUrl,
  size = 'md',
  className,
}: ProviderIconProps) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [iconUrl]);

  const brand = useMemo(() => detectBrand(name, baseUrl, model, format), [name, baseUrl, model, format]);
  const monogram = useMemo(() => getMonogram(name, model), [name, model]);
  const fallbackTone = useMemo(() => MONOGRAM_PALETTE[hashIndex(`${name || ''}:${baseUrl || ''}:${model || ''}`)], [name, baseUrl, model]);

  const sizeClass =
    size === 'sm'
      ? 'h-6 w-6 rounded-md text-[10px]'
      : size === 'lg'
        ? 'h-9 w-9 rounded-xl text-xs'
        : 'h-8 w-8 rounded-lg text-[11px]';

  const svgClass = size === 'sm' ? 'h-3.5 w-3.5' : size === 'lg' ? 'h-5 w-5' : 'h-4 w-4';
  const imgClass = size === 'sm' ? 'h-4 w-4' : size === 'lg' ? 'h-6 w-6' : 'h-5 w-5';

  const cleanIconUrl = (iconUrl || '').trim();
  if (cleanIconUrl && !imgError) {
    return (
      <span
        className={cn(
          'inline-flex shrink-0 items-center justify-center overflow-hidden border border-zinc-200/80 bg-zinc-100/95 dark:border-zinc-700/60 dark:bg-zinc-200/95',
          sizeClass,
          className
        )}
      >
        <img
          src={cleanIconUrl}
          alt={name || model || 'provider'}
          loading="lazy"
          onError={() => setImgError(true)}
          className={cn('object-contain', imgClass)}
        />
      </span>
    );
  }

  if (brand) {
    const st = BRAND_STYLES[brand];
    return (
      <span
        className={cn(
          'inline-flex shrink-0 items-center justify-center border',
          sizeClass,
          st.box,
          className
        )}
      >
        <BrandGlyph brand={brand} svgClass={cn(svgClass, st.icon)} />
      </span>
    );
  }

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center border font-mono font-semibold tracking-tight select-none',
        sizeClass,
        fallbackTone,
        className
      )}
    >
      {monogram}
    </span>
  );
}
