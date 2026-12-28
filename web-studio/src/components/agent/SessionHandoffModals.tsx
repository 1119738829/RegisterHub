import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Code2,
  Copy,
  Download,
  FileUp,
  Loader2,
  Play,
  Share2,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { copyText } from '../../lib/clipboard';
import { useI18n } from '../../lib/i18n';
import { Badge, Button, ToggleSwitch, cn, useOverlayEscape, useToast } from '../UiPrimitives';

export interface ShareHandoffResponse {
  ok: boolean;
  markdown: string;
  filename: string;
  status: 'passed' | 'blocked' | 'in_progress' | string;
  status_label?: string;
  site_slug?: string;
  target_url?: string;
  title?: string;
  adapter_file?: string;
  has_adapter_code?: boolean;
  llm_refined?: boolean;
  redaction_stats?: {
    secrets?: number;
    emails?: number;
    proxies?: number;
    paths?: number;
    accounts?: number;
    total?: number;
  };
  char_count?: number;
}

export interface ImportHandoffResponse {
  ok: boolean;
  session: { id: string; title?: string; target_url?: string };
  parsed?: {
    is_handoff?: boolean;
    source_edition?: string;
    status?: string;
    site_slug?: string;
    target_url?: string;
    adapter_file?: string;
    has_adapter_code?: boolean;
    suggested_title?: string;
  };
  initial_prompt?: string;
  started?: boolean;
  start_error?: string;
}

interface ShareHandoffModalProps {
  open: boolean;
  sessionId: string;
  sessionTitle: string;
  onClose: () => void;
}

export function ShareHandoffModal({ open, sessionId, sessionTitle, onClose }: ShareHandoffModalProps) {
  const { push } = useToast();
  const { t, isEn, localizeText } = useI18n();
  const [includeCode, setIncludeCode] = useState(true);
  const [loading, setLoading] = useState(false);
  const [refining, setRefining] = useState(false);
  const [data, setData] = useState<ShareHandoffResponse | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);
  const reqSeqRef = useRef(0);
  const openRef = useRef(open);
  openRef.current = open;

  useOverlayEscape(open, onClose);

  const fetchPreview = async (incCode: boolean, refine: boolean) => {
    if (!sessionId) return;
    const seq = ++reqSeqRef.current;
    if (refine) setRefining(true);
    else setLoading(true);
    if (!refine) setError('');
    try {
      const res = await apiFetch<ShareHandoffResponse>(
        `/api/agent/sessions/${encodeURIComponent(sessionId)}/share`,
        {
          method: 'POST',
          body: JSON.stringify({
            include_code: incCode,
            use_llm_refine: refine,
          }),
        }
      );
      if (!openRef.current || seq !== reqSeqRef.current) return;
      setData(res);
      setError('');
      if (refine) {
        push(
          res.llm_refined
            ? t('已完成 AI 精炼摘要，脱敏校验通过', 'AI refinement complete; privacy check passed')
            : t('AI 精炼暂不可用，已保留规则提炼版本', 'AI refinement unavailable; kept rule-based summary'),
          res.llm_refined ? 'success' : 'info'
        );
      }
    } catch (e) {
      if (!openRef.current || seq !== reqSeqRef.current) return;
      const msg = e instanceof Error ? e.message : t('生成分享接力单失败', 'Failed to generate handoff sheet');
      if (refine) {
        push(
          t(`AI 精炼失败，已保留当前预览：${msg}`, `AI refinement failed, keeping current preview: ${msg}`),
          'error'
        );
      } else {
        setError(msg);
      }
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
        setRefining(false);
      }
    }
  };

  useEffect(() => {
    if (!open || !sessionId) {
      reqSeqRef.current += 1;
      setLoading(false);
      setRefining(false);
      return;
    }
    setData(null);
    setError('');
    setCopied(false);
    void fetchPreview(includeCode, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sessionId]);

  useEffect(
    () => () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    },
    []
  );

  if (!open) return null;

  const stats = data?.redaction_stats || {};
  const totalRedacted = Number(stats.total || 0);
  const statusTone =
    data?.status === 'passed' ? 'emerald' : data?.status === 'blocked' ? 'amber' : 'blue';
  const statusBadgeText = data
    ? data.status === 'passed'
      ? t(data.status_label || '已跑通', 'Passed')
      : data.status === 'blocked'
        ? t(data.status_label || '已定位卡点', 'Blocked')
        : data.status === 'in_progress'
          ? t(data.status_label || '进行中', 'In Progress')
          : localizeText(data.status_label || data.status)
    : '';

  const handleToggleCode = (next: boolean) => {
    setIncludeCode(next);
    void fetchPreview(next, false);
  };

  const handleCopy = async () => {
    if (!data?.markdown) return;
    const ok = await copyText(data.markdown);
    if (ok) {
      setCopied(true);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
      push(
        t(
          '已复制脱敏接力单，可直接发送给他人导入或粘贴续跑',
          'Copied sanitized handoff sheet — share or paste to continue'
        ),
        'success'
      );
    } else {
      push(
        t('复制失败，请检查浏览器剪贴板权限', 'Copy failed — check browser clipboard permissions'),
        'error'
      );
    }
  };

  const handleDownload = () => {
    if (!data?.markdown) return;
    try {
      const blob = new Blob([data.markdown], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = data.filename || 'session.handoff.md';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      push(t(`已导出分享接力单：${a.download}`, `Exported handoff sheet: ${a.download}`), 'success');
    } catch {
      void handleCopy();
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('分享任务接力单', 'Share Task Handoff')}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div
        className="anim-overlay fixed inset-0 bg-black/35 backdrop-blur-[2px] dark:bg-black/55"
        onClick={onClose}
      />
      <div className="anim-modal relative z-10 flex max-h-[86vh] w-full max-w-[740px] flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)]">
              <Share2 className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                  {t('分享任务接力单（.handoff.md）', 'Share Task Handoff (.handoff.md)')}
                </h3>
                {data && (
                  <Badge tone={statusTone} className="text-[10.5px]">
                    {statusBadgeText}
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                {t(
                  `${sessionTitle} · 无论已跑通或未跑通，他人拖入任意版本对话框即可接着跑`,
                  `${sessionTitle} · Drop into any edition's Agent chat to continue, passed or blocked`
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('关闭弹窗', 'Close modal')}
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Privacy & Options Bar */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-mantle)] px-5 py-2.5 text-xs">
          <div
            className={cn(
              'flex min-w-0 items-center gap-2',
              loading || !data
                ? 'text-[var(--text-secondary)]'
                : 'text-emerald-700 dark:text-emerald-300'
            )}
          >
            {loading || !data ? (
              <Loader2 className={cn('h-4 w-4 shrink-0', loading && 'animate-spin')} />
            ) : (
              <ShieldCheck className="h-4 w-4 shrink-0" />
            )}
            <span>
              {loading
                ? t('正在扫描并脱敏敏感信息…', 'Scanning and redacting sensitive data…')
                : !data
                  ? error
                    ? t('暂未完成隐私扫描，请重试', 'Privacy scan incomplete, please retry')
                    : t('等待生成接力单…', 'Waiting to generate handoff…')
                  : totalRedacted > 0
                    ? isEn
                      ? `Redacted ${totalRedacted} items (secrets ${stats.secrets || 0} · emails ${stats.emails || 0} · accounts ${stats.accounts || 0} · proxies ${stats.proxies || 0} · paths ${stats.paths || 0})`
                      : `已自动脱敏 ${totalRedacted} 处隐私（凭据 ${stats.secrets || 0} · 邮箱 ${stats.emails || 0} · 账号 ${stats.accounts || 0} · 代理 ${stats.proxies || 0} · 路径 ${stats.paths || 0}）`
                    : t(
                        '自动隐私扫描通过：未检出明文凭据或本机路径',
                        'Privacy scan passed: no plaintext secrets or local paths detected'
                      )}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-2 text-[11.5px] text-[var(--text-secondary)] cursor-pointer select-none">
              <Code2 className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <span>{t('附带适配器源码', 'Include adapter code')}</span>
              <ToggleSwitch
                checked={includeCode}
                disabled={loading || refining}
                onChange={handleToggleCode}
              />
            </label>
            <Button
              variant="secondary"
              size="sm"
              className="h-7 px-2.5 text-[11.5px]"
              disabled={loading || refining || !data}
              onClick={() => void fetchPreview(includeCode, true)}
            >
              {refining ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
              <span>{data?.llm_refined ? t('重新 AI 精炼', 'Re-refine with AI') : t('AI 精炼提纯', 'AI Refine')}</span>
            </Button>
          </div>
        </div>

        {/* Preview */}
        <div className="stream-scroller min-h-0 flex-1 overflow-y-auto bg-[var(--bg-canvas)] p-4">
          {loading ? (
            <div className="flex h-48 items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{t('正在提取流程并执行全量脱敏…', 'Extracting workflow and redacting secrets…')}</span>
            </div>
          ) : error && !data ? (
            <div className="flex flex-col items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50/70 p-4 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
              <span>{error}</span>
              <Button variant="secondary" size="sm" onClick={() => void fetchPreview(includeCode, false)}>
                {t('重新生成', 'Regenerate')}
              </Button>
            </div>
          ) : (
            <pre className="whitespace-pre-wrap break-words rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 font-mono text-[11.5px] leading-relaxed text-[var(--text-primary)]">
              {data?.markdown || ''}
            </pre>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden font-mono text-[11px] text-[var(--text-muted)]">
            {data?.filename && (
              <span title={data.filename} className="truncate">
                {data.filename}
              </span>
            )}
            {data?.char_count ? (
              <>
                <span className="shrink-0 opacity-40">·</span>
                <span className="shrink-0">{(data.char_count / 1024).toFixed(1)} KB</span>
              </>
            ) : null}
            {data?.has_adapter_code && (
              <>
                <span className="shrink-0 opacity-40">·</span>
                <span
                  title={t(`含源码 ${data.adapter_file || ''}`, `Includes code ${data.adapter_file || ''}`)}
                  className="truncate text-emerald-600 dark:text-emerald-400"
                >
                  {t(`含源码 ${data.adapter_file}`, `With code ${data.adapter_file}`)}
                </span>
              </>
            )}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={!data?.markdown || loading || refining}
              onClick={() => void handleCopy()}
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? t('已复制', 'Copied') : t('复制全文', 'Copy All')}</span>
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!data?.markdown || loading || refining}
              onClick={handleDownload}
            >
              <Download className="h-3.5 w-3.5" />
              <span>{t('下载 .handoff.md', 'Download .handoff.md')}</span>
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

interface ImportHandoffModalProps {
  open: boolean;
  initialText?: string;
  initialFilename?: string;
  llmProfileId?: string;
  llmModel?: string;
  onClose: () => void;
  onImported: (res: ImportHandoffResponse) => void;
}

export function ImportHandoffModal({
  open,
  initialText = '',
  initialFilename = '',
  llmProfileId = '',
  llmModel = '',
  onClose,
  onImported,
}: ImportHandoffModalProps) {
  const { push } = useToast();
  const { t } = useI18n();
  const [text, setText] = useState(initialText);
  const [filename, setFilename] = useState(initialFilename);
  const [submitting, setSubmitting] = useState<'draft' | 'start' | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const safeClose = () => {
    if (submitting !== null) return;
    onClose();
  };

  useOverlayEscape(open && submitting === null, safeClose);

  useEffect(() => {
    if (!open) return;
    setText(initialText);
    setFilename(initialFilename);
    setSubmitting(null);
    setDragActive(false);
  }, [open, initialText, initialFilename]);

  const previewMeta = useMemo(() => {
    const raw = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
    if (!raw) return null;
    const meta: Record<string, string> = {};
    let isHandoff = false;
    if (raw.startsWith('---\n')) {
      const end = raw.indexOf('\n---\n', 4);
      if (end > 4) {
        const lines = raw.slice(4, end).split('\n');
        for (const ln of lines) {
          const i = ln.indexOf(':');
          if (i <= 0) continue;
          const k = ln.slice(0, i).trim();
          const v = ln.slice(i + 1).trim().replace(/^["']|["']$/g, '');
          if (k) meta[k] = v;
        }
        isHandoff = Boolean(meta.registerhub_handoff);
      }
    }
    const hasPyCode = isHandoff
      ? meta.has_adapter_code === 'true' || /(`{3,})python[^\n]*\n[\s\S]+?\n\1/.test(raw)
      : /(`{3,})python[^\n]*\n[\s\S]+?\n\1/.test(raw);
    return {
      isHandoff,
      site: meta.site_slug || '',
      status: meta.status || '',
      edition: meta.source_edition || '',
      targetUrl: meta.target_url || '',
      hasPyCode,
    };
  }, [text]);

  if (!open) return null;

  const loadLocalFile = async (f: File) => {
    if (f.size > 300_000) {
      push(t('接力单文件超过 300KB 上限', 'Handoff file exceeds 300 KB limit'), 'error');
      return;
    }
    const content = await f.text();
    setText(content);
    setFilename(f.name);
  };

  const handleSubmit = async (autoStart: boolean) => {
    const clean = text.trim();
    if (!clean) {
      push(
        t('请先选择 .handoff.md 文件或粘贴接力单内容', 'Select a .handoff.md file or paste handoff content first'),
        'error'
      );
      return;
    }
    setSubmitting(autoStart ? 'start' : 'draft');
    try {
      const res = await apiFetch<ImportHandoffResponse>('/api/agent/sessions/import-handoff', {
        method: 'POST',
        body: JSON.stringify({
          markdown: clean,
          auto_start: autoStart,
          llm_profile_id: llmProfileId || '',
          llm_model: llmModel || '',
        }),
      });
      if (autoStart) {
        if (res.started) {
          push(t('已导入接力单并立即启动续跑', 'Handoff imported and resumed'), 'success');
        } else {
          push(
            res.start_error
              ? t(
                  `已导入接力单但自动续跑未能启动（${res.start_error}），已预填到输入框`,
                  `Handoff imported, but auto-resume failed (${res.start_error}); prefilled in input`
                )
              : t(
                  '已导入接力单，未能自动启动续跑，请检查后手动发送',
                  'Handoff imported, but auto-resume did not start; review and send manually'
                ),
            'info'
          );
        }
      } else {
        push(t('已导入接力单，请确认后发送开跑', 'Handoff imported — review and send to start'), 'success');
      }
      onImported(res);
      onClose();
    } catch (e) {
      push(e instanceof Error ? e.message : t('导入接力单失败', 'Failed to import handoff'), 'error');
    } finally {
      setSubmitting(null);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('导入任务接力单', 'Import Task Handoff')}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div
        className="anim-overlay fixed inset-0 bg-black/35 backdrop-blur-[2px] dark:bg-black/55"
        onClick={safeClose}
      />
      <div className="anim-modal relative z-10 flex max-h-[85vh] w-full max-w-[660px] flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)]">
              <FileUp className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                {t('导入接力单继续跑（.handoff.md）', 'Import Handoff Sheet (.handoff.md)')}
              </h3>
              <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                {t(
                  '拖入别人分享的 .handoff.md 或直接粘贴正文，自动建会话并跨版本接力执行',
                  'Drop a shared .handoff.md file or paste its content to create a session and continue'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={safeClose}
            disabled={submitting !== null}
            aria-label={t('关闭弹窗', 'Close modal')}
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] disabled:pointer-events-none disabled:opacity-45 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!dragActive) setDragActive(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDragActive(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const f = e.dataTransfer.files?.[0];
            if (f) void loadLocalFile(f);
          }}
          className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-5"
        >
          {/* Dropzone / File trigger */}
          <div
            className={cn(
              'flex items-center justify-between gap-3 rounded-xl border border-dashed px-4 py-3 text-xs transition-colors',
              dragActive
                ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]/50'
                : 'border-[var(--border-strong)] bg-[var(--bg-mantle)]'
            )}
          >
            <div className="flex min-w-0 items-center gap-2.5 text-[var(--text-secondary)]">
              <Upload className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              <span className="truncate">
                {filename
                  ? t(`已载入文件：${filename}`, `Loaded file: ${filename}`)
                  : t(
                      '拖拽 .handoff.md / .md 到弹窗内任意位置，或点击选择本地文件',
                      'Drop .handoff.md / .md anywhere here, or pick a local file'
                    )}
              </span>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept=".md,.txt,text/markdown,text/plain"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void loadLocalFile(f);
                e.target.value = '';
              }}
            />
            <Button variant="secondary" size="sm" className="h-7 shrink-0" onClick={() => fileRef.current?.click()}>
              {t('选择文件', 'Choose File')}
            </Button>
          </div>

          {/* Parsed summary chips */}
          {previewMeta && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <Badge tone={previewMeta.isHandoff ? 'emerald' : 'neutral'}>
                {previewMeta.isHandoff ? t('标准接力单 (v1)', 'Standard Handoff (v1)') : t('普通 Markdown 任务', 'Plain Markdown Task')}
              </Badge>
              {previewMeta.status && (
                <Badge
                  tone={
                    previewMeta.status === 'passed'
                      ? 'emerald'
                      : previewMeta.status === 'blocked'
                        ? 'amber'
                        : 'blue'
                  }
                >
                  {previewMeta.status === 'passed'
                    ? t('原状态：已跑通', 'Status: Passed')
                    : previewMeta.status === 'blocked'
                      ? t('原状态：已定位卡点', 'Status: Blocked')
                      : t('原状态：进行中', 'Status: In Progress')}
                </Badge>
              )}
              {previewMeta.site && <Badge tone="neutral">{t(`站点：${previewMeta.site}`, `Site: ${previewMeta.site}`)}</Badge>}
              {previewMeta.edition && (
                <Badge tone="neutral">{t(`来源：${previewMeta.edition}`, `Source: ${previewMeta.edition}`)}</Badge>
              )}
              {previewMeta.hasPyCode && <Badge tone="violet">{t('内嵌适配器源码', 'Embedded Adapter Code')}</Badge>}
            </div>
          )}

          {/* Textarea */}
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && text.trim() && submitting === null) {
                e.preventDefault();
                void handleSubmit(true);
              }
            }}
            placeholder={t(
              '在此粘贴别人分享的 .handoff.md 完整内容（Ctrl+Enter 立即导入并续跑）…',
              'Paste shared .handoff.md content here (Ctrl+Enter to import and resume)…'
            )}
            rows={11}
            className="stream-scroller min-h-[220px] w-full flex-1 resize-y rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 font-mono text-[11.5px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-solid)] focus:outline-none"
          />
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-3">
          <Button variant="ghost" size="sm" onClick={safeClose} disabled={submitting !== null}>
            {t('取消', 'Cancel')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={!text.trim() || submitting !== null}
            onClick={() => void handleSubmit(false)}
          >
            {submitting === 'draft' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>{t('导入并预填指令', 'Import as Draft')}</span>
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!text.trim() || submitting !== null}
            onClick={() => void handleSubmit(true)}
          >
            {submitting === 'start' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            <span>{t('导入并立即续跑', 'Import & Resume')}</span>
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
}
