import React, { useEffect, useRef, useState } from 'react';
import { MarkdownRenderer } from './MarkdownRenderer';
import { Button, CopyButton, Modal } from './UiPrimitives';
import { useI18n } from '../lib/i18n';

export interface TextFilePreviewPayload {
  text: string;
  name?: string;
  size_bytes?: number;
  truncated?: boolean;
}

export function isMarkdownFileName(name?: string): boolean {
  return /\.(?:md|markdown)$/i.test(String(name || '').trim());
}

const TEXT_PREVIEW_EXT_RE =
  /\.(?:txt|log|json|jsonl|har|html?|md|markdown|csv|py|xml|ya?ml|ini|cfg)$/i;

export function isTextPreviewableName(name?: string): boolean {
  return TEXT_PREVIEW_EXT_RE.test(String(name || '').trim());
}

/**
 * 内置文本文件预览弹层：不依赖任何外部程序。
 * .md/.markdown 走 Markdown 渲染（标题/表格/代码块可读），其余按纯文本展示；
 * 若本机装了 QView，页脚额外提供“用 QView 打开”作为可选增强。
 */
export function TextFilePreviewModal({
  open,
  onClose,
  title,
  requestKey,
  fetcher,
  qviewAvailable = false,
  onOpenInQView,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  requestKey: string;
  fetcher: (() => Promise<TextFilePreviewPayload>) | null;
  qviewAvailable?: boolean;
  onOpenInQView?: () => void;
}) {
  const { t, isEn } = useI18n();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<TextFilePreviewPayload | null>(null);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  useEffect(() => {
    if (!open) {
      setLoading(false);
      setError('');
      setData(null);
      return;
    }
    const fn = fetcherRef.current;
    if (!fn) return;
    let cancelled = false;
    setLoading(true);
    setData(null);
    setError('');
    void (async () => {
      try {
        const res = await fn();
        if (cancelled) return;
        setData({
          text: String(res?.text ?? ''),
          name: res?.name,
          size_bytes: typeof res?.size_bytes === 'number' ? res.size_bytes : undefined,
          truncated: Boolean(res?.truncated),
        });
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : t('读取文本预览失败', 'Failed to load text preview'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, requestKey, t]);

  const text = data?.text ?? '';
  const isMarkdown = isMarkdownFileName(data?.name || title);
  const subtitle = data
    ? `${isEn ? 'Chars' : '字符'} ${text.length}` +
      (data.size_bytes != null ? ` · ${data.size_bytes} B` : '') +
      (data.truncated ? (isEn ? ' · truncated' : ' · 已截断') : '')
    : undefined;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title || t('文本预览', 'Text preview')}
      subtitle={subtitle}
      maxWidth="max-w-4xl"
      footer={
        <>
          {qviewAvailable && onOpenInQView && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                onOpenInQView();
                onClose();
              }}
            >
              {t('用 QView 打开', 'Open in QView')}
            </Button>
          )}
          {text && <CopyButton text={text} />}
          <Button variant="secondary" size="sm" onClick={onClose}>
            {t('关闭', 'Close')}
          </Button>
        </>
      }
    >
      {loading ? (
        <div className="flex items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-4 py-12 text-xs text-[var(--text-muted)]">
          {t('正在读取文本…', 'Loading text…')}
        </div>
      ) : error ? (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300">
          {error}
        </div>
      ) : isMarkdown ? (
        <div className="max-h-[62vh] overflow-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
          <MarkdownRenderer text={text} className="text-[12.5px] leading-[1.55]" />
        </div>
      ) : (
        <pre className="max-h-[62vh] overflow-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-mantle)] p-3 font-mono text-[12px] leading-5 text-zinc-800 dark:text-zinc-200">
          {text || t('（空文件）', '(empty file)')}
        </pre>
      )}
    </Modal>
  );
}
