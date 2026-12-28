import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, WrapText } from 'lucide-react';
import { copyText } from '../lib/clipboard';
import { useI18n } from '../lib/i18n';
import { cn } from './UiPrimitives';

type TableAlign = 'left' | 'center' | 'right';

interface ListItem {
  text: string;
  checked?: boolean;
  indent: number;
}

type MarkdownBlock =
  | { type: 'code'; lang: string; code: string; streaming?: boolean }
  | { type: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { type: 'hr' }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'table'; headers: string[]; alignments: TableAlign[]; rows: string[][] }
  | { type: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { type: 'paragraph'; lines: string[] };

const FENCE_OPEN_RE = /^\s{0,3}(`{3,}|~{3,})\s*([^\s`~]*).*$/;
const FENCE_CLOSE_RE = /^\s{0,3}(`{3,}|~{3,})\s*$/;
const HEADING_RE = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR_RE = /^\s{0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const BLOCKQUOTE_RE = /^\s{0,3}>\s?(.*)$/;
const UL_ITEM_RE = /^(\s*)([-*+•])\s+(.*)$/;
const OL_ITEM_RE = /^(\s*)(\d+)[.)]\s+(.*)$/;
const TASK_PREFIX_RE = /^\[([ xX])\]\s+(.*)$/;

/**
 * 围栏代码块内再出现带语言标注的围栏行（如外层 ```text 里套 ```bash）时，
 * 视为内层代码块开启。模型常在“可直接复制的提示词/文件”里嵌套围栏，
 * 若把内层开围栏当普通文本、又让内层闭围栏提前关掉外层，代码块会从中间断裂。
 */
function readNestedFenceOpen(line: string): { char: string; len: number } | null {
  const m = FENCE_OPEN_RE.exec(line);
  if (!m) return null;
  if (!(m[2] || '').trim()) return null;
  return { char: m[1][0], len: m[1].length };
}

/**
 * 外层围栏内遇到裸围栏行（无语言标注）时，看后面的下一条围栏行：
 * 若下一条仍是同字符、等长或更长的裸围栏，则当前行更像内层匿名块的开围栏，
 * 而不是外层块的结束围栏（外层后面通常接散文或新的带语言标注代码块）。
 */
function hasBareFenceLineAfter(
  lines: string[],
  fromIndex: number,
  fence: { char: string; len: number }
): boolean {
  for (let j = fromIndex + 1; j < lines.length; j += 1) {
    const open = FENCE_OPEN_RE.exec(lines[j]);
    if (!open) continue;
    if ((open[2] || '').trim()) return false;
    const close = FENCE_CLOSE_RE.exec(lines[j]);
    return Boolean(close && close[1][0] === fence.char && close[1].length >= fence.len);
  }
  return false;
}

function isSafeHttpUrl(url: string): boolean {
  return /^https?:\/\/[^\s<>"'`]+$/i.test(url.trim());
}

/**
 * Splits a GFM table row on unescaped `|` while preserving pipes inside backtick code spans.
 */
function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) {
    trimmed = trimmed.slice(0, -1);
  }

  const cells: string[] = [];
  let cur = '';
  let inCode = false;
  let codeTicks = 0;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];

    if (ch === '\\' && i + 1 < trimmed.length && trimmed[i + 1] === '|') {
      cur += '|';
      i += 1;
      continue;
    }

    if (ch === '`') {
      let run = 1;
      while (i + run < trimmed.length && trimmed[i + run] === '`') run += 1;
      const ticks = trimmed.slice(i, i + run);
      if (!inCode) {
        inCode = true;
        codeTicks = run;
      } else if (run === codeTicks) {
        inCode = false;
        codeTicks = 0;
      }
      cur += ticks;
      i += run - 1;
      continue;
    }

    if (ch === '|' && !inCode) {
      cells.push(cur.trim());
      cur = '';
      continue;
    }

    cur += ch;
  }

  cells.push(cur.trim());
  return cells;
}

function parseTableSeparator(line: string): TableAlign[] | null {
  if (!line.includes('|')) return null;
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;

  const alignments: TableAlign[] = [];
  let hasMultiDash = false;
  for (const rawCell of cells) {
    const cell = rawCell.trim();
    if (!/^:?-{1,}:?$/.test(cell)) return null;
    if (cell.includes('--')) hasMultiDash = true;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) alignments.push('center');
    else if (right) alignments.push('right');
    else alignments.push('left');
  }

  if (alignments.length === 1 && !hasMultiDash) return null;
  return alignments;
}

function isTableStart(lines: string[], idx: number): { headers: string[]; alignments: TableAlign[] } | null {
  if (idx + 1 >= lines.length) return null;
  const headerLine = lines[idx];
  const sepLine = lines[idx + 1];
  if (!headerLine.includes('|') || !sepLine.includes('|')) return null;

  const alignments = parseTableSeparator(sepLine);
  if (!alignments) return null;

  const headers = splitTableRow(headerLine);
  if (headers.length === 0) return null;
  // Allow strict match or minor 1-col tolerance for LLM-generated tables
  if (Math.abs(headers.length - alignments.length) > 1) return null;

  return { headers, alignments };
}

function normalizeRowCells(cells: string[], colCount: number): string[] {
  if (cells.length === colCount) return cells;
  if (cells.length < colCount) {
    return [...cells, ...Array.from({ length: colCount - cells.length }, () => '')];
  }
  return cells.slice(0, colCount);
}

function isBlockBoundary(lines: string[], idx: number): boolean {
  const line = lines[idx];
  if (!line.trim()) return true;
  if (FENCE_OPEN_RE.test(line)) return true;
  if (HEADING_RE.test(line)) return true;
  if (HR_RE.test(line)) return true;
  if (BLOCKQUOTE_RE.test(line)) return true;
  if (UL_ITEM_RE.test(line) || OL_ITEM_RE.test(line)) return true;
  if (isTableStart(lines, idx)) return true;
  return false;
}

export function parseBlocks(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 1. Fenced code block (supports unclosed streaming blocks & nested fences cleanly)
    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch) {
      const fenceToken = fenceMatch[1];
      const lang = (fenceMatch[2] || '').trim();
      const fenceStack: Array<{ char: string; len: number }> = [
        { char: fenceToken[0], len: fenceToken.length },
      ];
      const codeLines: string[] = [];
      i += 1;
      let closed = false;
      while (i < lines.length) {
        const closeLine = lines[i];
        const top = fenceStack[fenceStack.length - 1];
        const closeMatch = FENCE_CLOSE_RE.exec(closeLine);
        if (
          closeMatch &&
          closeMatch[1][0] === top.char &&
          closeMatch[1].length >= top.len
        ) {
          if (fenceStack.length === 1 && hasBareFenceLineAfter(lines, i, top)) {
            // 外层还在继续：这条裸围栏是内层匿名块的开围栏
            fenceStack.push({ char: closeMatch[1][0], len: closeMatch[1].length });
            codeLines.push(closeLine);
            i += 1;
            continue;
          }
          fenceStack.pop();
          if (fenceStack.length === 0) {
            closed = true;
            i += 1;
            break;
          }
          // 关闭的是内层围栏，内容保留在外层代码块里
          codeLines.push(closeLine);
          i += 1;
          continue;
        }
        const nested = readNestedFenceOpen(closeLine);
        if (nested) {
          fenceStack.push(nested);
          codeLines.push(closeLine);
          i += 1;
          continue;
        }
        codeLines.push(closeLine);
        i += 1;
      }
      blocks.push({
        type: 'code',
        lang,
        code: codeLines.join('\n'),
        streaming: !closed,
      });
      continue;
    }

    // 2. GFM Table (checked before HR so `|---|---|` is never confused)
    const tableStart = isTableStart(lines, i);
    if (tableStart) {
      const colCount = tableStart.headers.length;
      const alignments: TableAlign[] = Array.from(
        { length: colCount },
        (_, colIdx) => tableStart.alignments[colIdx] || 'left'
      );
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length) {
        const rowLine = lines[i];
        if (!rowLine.trim() || !rowLine.includes('|')) break;
        if (FENCE_OPEN_RE.test(rowLine) || HEADING_RE.test(rowLine) || BLOCKQUOTE_RE.test(rowLine)) break;
        rows.push(normalizeRowCells(splitTableRow(rowLine), colCount));
        i += 1;
      }
      blocks.push({
        type: 'table',
        headers: tableStart.headers,
        alignments,
        rows,
      });
      continue;
    }

    // 3. Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // 4. Headings (# to ######)
    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      const level = Math.min(4, headingMatch[1].length) as 1 | 2 | 3 | 4;
      blocks.push({ type: 'heading', level, text: headingMatch[2].trim() });
      i += 1;
      continue;
    }

    // 5. Blockquotes
    if (BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qm = BLOCKQUOTE_RE.exec(lines[i]);
        if (!qm) break;
        quoteLines.push(qm[1]);
        i += 1;
      }
      blocks.push({ type: 'blockquote', lines: quoteLines });
      continue;
    }

    // 6. Unordered / Task lists
    const ulFirst = UL_ITEM_RE.exec(line);
    if (ulFirst) {
      const items: ListItem[] = [];
      const baseIndent = ulFirst[1].length;
      while (i < lines.length) {
        const cur = lines[i];
        if (!cur.trim()) {
          // Stop list on blank line unless immediately followed by another UL item
          if (i + 1 < lines.length && UL_ITEM_RE.test(lines[i + 1])) {
            i += 1;
            continue;
          }
          break;
        }
        const m = UL_ITEM_RE.exec(cur);
        if (m) {
          const indent = Math.min(3, Math.max(0, Math.floor((m[1].length - baseIndent) / 2)));
          const body = m[3];
          const taskMatch = TASK_PREFIX_RE.exec(body);
          if (taskMatch) {
            items.push({
              text: taskMatch[2],
              checked: taskMatch[1].toLowerCase() === 'x',
              indent,
            });
          } else {
            items.push({ text: body, indent });
          }
          i += 1;
          continue;
        }
        // Continuation line indented under previous list item
        if (/^\s{2,}\S/.test(cur) && !isBlockBoundary(lines, i) && items.length > 0) {
          items[items.length - 1].text += `\n${cur.trim()}`;
          i += 1;
          continue;
        }
        break;
      }
      blocks.push({ type: 'list', ordered: false, start: 1, items });
      continue;
    }

    // 7. Ordered lists
    const olFirst = OL_ITEM_RE.exec(line);
    if (olFirst) {
      const items: ListItem[] = [];
      const baseIndent = olFirst[1].length;
      const start = Math.max(1, Number.parseInt(olFirst[2], 10) || 1);
      while (i < lines.length) {
        const cur = lines[i];
        if (!cur.trim()) {
          if (i + 1 < lines.length && OL_ITEM_RE.test(lines[i + 1])) {
            i += 1;
            continue;
          }
          break;
        }
        const m = OL_ITEM_RE.exec(cur);
        if (m) {
          const indent = Math.min(3, Math.max(0, Math.floor((m[1].length - baseIndent) / 2)));
          items.push({ text: m[3], indent });
          i += 1;
          continue;
        }
        if (/^\s{2,}\S/.test(cur) && !isBlockBoundary(lines, i) && items.length > 0) {
          items[items.length - 1].text += `\n${cur.trim()}`;
          i += 1;
          continue;
        }
        break;
      }
      blocks.push({ type: 'list', ordered: true, start, items });
      continue;
    }

    // 8. Paragraph
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length && !isBlockBoundary(lines, i)) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: 'paragraph', lines: paraLines });
  }

  return blocks;
}

/* ---------- Inline Markdown Parser (XSS-Safe, Nested-Friendly) ---------- */

const INLINE_TOKEN_RE =
  /\\([\\`*_{}[\]()#+\-.!~|])|(`+)([^`]+?)\2|\[([^\]]+)\]\(([^)\s]+(?:\([^)\s]*\)[^)\s]*)*)\)|\*\*\*([^*\n]+?)\*\*\*|\*\*([^*\n]+?)\*\*|(?<![\w])__([^_\n]+?)__(?![\w])|~~([^~\n]+?)~~|\*(?!\s)([^*\n]+?)(?<!\s)\*|(?<![\w])_(?!\s)([^_\n]+?)(?<!\s)_(?![\w])|(https?:\/\/[^\s<>()]+(?:\([^\s<>()]*\)[^\s<>()]*)*)/g;

// 按递归深度复用预编译正则实例，避免流式逐行渲染时高频重复 new RegExp
const INLINE_RE_POOL: RegExp[] = Array.from({ length: 6 }, () => new RegExp(INLINE_TOKEN_RE.source, 'g'));

function trimTrailingUrlPunct(raw: string): { url: string; trailing: string } {
  let url = raw;
  let trailing = '';
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (last === '.' || last === ',' || last === ';' || last === ':' || last === '!' || last === '?') {
      trailing = last + trailing;
      url = url.slice(0, -1);
      continue;
    }
    if (last === ')' && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) {
      trailing = last + trailing;
      url = url.slice(0, -1);
      continue;
    }
    break;
  }
  return { url, trailing };
}

function renderInline(text: string, keyPrefix: string, depth = 0, inLink = false): React.ReactNode[] {
  if (!text) return [];
  if (depth > 4) return [text];

  const nodes: React.ReactNode[] = [];
  const re = INLINE_RE_POOL[depth] || new RegExp(INLINE_TOKEN_RE.source, 'g');
  re.lastIndex = 0;
  let lastIdx = 0;
  let seq = 0;
  let m: RegExpExecArray | null;

  while ((m = re.exec(text)) !== null) {
    if (m.index > lastIdx) {
      nodes.push(text.slice(lastIdx, m.index));
    }

    if (m[1] !== undefined) {
      // Escaped literal character
      nodes.push(m[1]);
    } else if (m[2] !== undefined && m[3] !== undefined) {
      // Inline code
      nodes.push(
        <code
          key={`${keyPrefix}-c-${seq++}`}
          className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[0.84em] break-words text-zinc-900 dark:bg-zinc-800/90 dark:text-zinc-100"
        >
          {m[3]}
        </code>
      );
    } else if (m[4] !== undefined && m[5] !== undefined) {
      // Markdown link [label](url) — strictly http:// or https://, no nested <a>
      const label = m[4];
      const href = m[5].trim();
      if (!inLink && isSafeHttpUrl(href)) {
        nodes.push(
          <a
            key={`${keyPrefix}-a-${seq++}`}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="break-words [overflow-wrap:anywhere] font-medium text-sky-600 underline decoration-sky-400/60 underline-offset-2 transition-colors hover:text-sky-700 hover:decoration-sky-600 dark:text-sky-400 dark:decoration-sky-500/50 dark:hover:text-sky-300"
          >
            {renderInline(label, `${keyPrefix}-al-${seq}`, depth + 1, true)}
          </a>
        );
      } else {
        nodes.push(m[0]);
      }
    } else if (m[6] !== undefined) {
      // ***bold italic***
      nodes.push(
        <strong key={`${keyPrefix}-bi-${seq++}`} className="font-semibold italic text-zinc-950 dark:text-zinc-50">
          {renderInline(m[6], `${keyPrefix}-bii-${seq}`, depth + 1, inLink)}
        </strong>
      );
    } else if (m[7] !== undefined || m[8] !== undefined) {
      // **bold** or __bold__
      const inner = m[7] ?? m[8];
      nodes.push(
        <strong key={`${keyPrefix}-b-${seq++}`} className="font-semibold text-zinc-950 dark:text-zinc-50">
          {renderInline(inner, `${keyPrefix}-bi-${seq}`, depth + 1, inLink)}
        </strong>
      );
    } else if (m[9] !== undefined) {
      // ~~strikethrough~~
      nodes.push(
        <del key={`${keyPrefix}-s-${seq++}`} className="text-zinc-500 line-through dark:text-zinc-400">
          {renderInline(m[9], `${keyPrefix}-si-${seq}`, depth + 1, inLink)}
        </del>
      );
    } else if (m[10] !== undefined || m[11] !== undefined) {
      // *italic* or _italic_
      const inner = m[10] ?? m[11];
      nodes.push(
        <em key={`${keyPrefix}-i-${seq++}`} className="italic text-zinc-800 dark:text-zinc-200">
          {renderInline(inner, `${keyPrefix}-ii-${seq}`, depth + 1, inLink)}
        </em>
      );
    } else if (m[12] !== undefined) {
      // Bare http(s) URL (skip wrapping if already inside an anchor)
      const { url, trailing } = trimTrailingUrlPunct(m[12]);
      if (!inLink && isSafeHttpUrl(url)) {
        nodes.push(
          <a
            key={`${keyPrefix}-u-${seq++}`}
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all text-sky-600 underline decoration-sky-400/50 underline-offset-2 transition-colors hover:text-sky-700 dark:text-sky-400 dark:hover:text-sky-300"
          >
            {url}
          </a>
        );
        if (trailing) nodes.push(trailing);
      } else {
        nodes.push(m[12]);
      }
    }

    lastIdx = m.index + m[0].length;
  }

  if (lastIdx < text.length) {
    nodes.push(text.slice(lastIdx));
  }
  return nodes;
}

function renderMultilineInline(text: string, keyPrefix: string): React.ReactNode {
  const parts = text.split('\n');
  if (parts.length === 1) return renderInline(text, keyPrefix);
  return parts.map((part, idx) => (
    <React.Fragment key={`${keyPrefix}-ln-${idx}`}>
      {idx > 0 && <br />}
      {renderInline(part, `${keyPrefix}-ln-${idx}`)}
    </React.Fragment>
  ));
}

/* ---------- ARTEX-Style Fenced Code Block Card ---------- */

const LONG_CODE_COLLAPSE_THRESHOLD = 24;
const LONG_CODE_PREVIEW_LINES = 12;

const CodeBlockCard = React.memo(function CodeBlockCard({ lang, code, streaming }: { lang: string; code: string; streaming?: boolean }) {
  const { t } = useI18n();
  const [wrap, setWrap] = useState(false);
  const [copied, setCopied] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const timerRef = useRef<number | null>(null);

  const { lineCount, previewCode } = useMemo(() => {
    const lines = code.split('\n');
    const count = lines.length;
    return {
      lineCount: count,
      previewCode: count > LONG_CODE_COLLAPSE_THRESHOLD ? lines.slice(0, LONG_CODE_PREVIEW_LINES).join('\n') : code,
    };
  }, [code]);

  const isLong = lineCount > LONG_CODE_COLLAPSE_THRESHOLD;
  const displayCode = isLong && collapsed ? previewCode : code;

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyText(code);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 1500);
  };

  return (
    <div className="my-2 min-w-0 overflow-hidden rounded-lg border border-zinc-200/90 bg-zinc-50/90 dark:border-zinc-800 dark:bg-zinc-950/90">
      <div className="flex items-center justify-between gap-2 border-b border-zinc-200/80 bg-zinc-100/75 px-3 py-1 dark:border-zinc-800/90 dark:bg-zinc-900/85">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-mono text-[10.5px] font-medium tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
            {lang || 'text'}
          </span>
          {lineCount >= 10 && (
            <span className="shrink-0 font-mono text-[10px] tabular-nums text-zinc-400 dark:text-zinc-500">
              {t(`${lineCount} 行`, `${lineCount} lines`)}
            </span>
          )}
          {streaming && (
            <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" title={t('流式输出中', 'Streaming')} />
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {isLong && (
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              title={collapsed ? t(`展开全部 ${lineCount} 行`, `Expand all ${lineCount} lines`) : t('收起长代码块', 'Collapse long code block')}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-500 transition-colors hover:bg-zinc-200/60 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-200 cursor-pointer"
            >
              {collapsed ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
              <span>{collapsed ? t('展开', 'Expand') : t('收起', 'Collapse')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setWrap((w) => !w)}
            aria-pressed={wrap}
            title={wrap ? t('关闭自动换行', 'Disable word wrap') : t('开启自动换行', 'Enable word wrap')}
            className={cn(
              'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium transition-colors cursor-pointer',
              wrap
                ? 'bg-zinc-200/90 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100'
                : 'text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-200'
            )}
          >
            <WrapText className="h-3 w-3" />
            <span>{t('换行', 'Wrap')}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            title={copied ? t('已复制代码', 'Code copied') : t('复制代码', 'Copy code')}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-500 transition-colors hover:bg-zinc-200/60 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-200 cursor-pointer"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
            <span>{copied ? t('已复制', 'Copied') : t('复制', 'Copy')}</span>
          </button>
        </div>
      </div>
      <pre
        className={cn(
          'p-3 font-mono text-[12px] leading-5 text-zinc-800 dark:text-zinc-200 overflow-y-hidden overscroll-y-auto',
          wrap ? 'overflow-x-hidden whitespace-pre-wrap break-words [overflow-wrap:anywhere]' : 'overflow-x-auto whitespace-pre'
        )}
      >
        <code>{displayCode}</code>
      </pre>
      {isLong && (
        <div className="flex items-center justify-between gap-2 border-t border-zinc-200/75 bg-zinc-100/60 px-3 py-1 text-[10.5px] text-zinc-500 dark:border-zinc-800/85 dark:bg-zinc-900/70 dark:text-zinc-400">
          <span className="font-mono tabular-nums">
            {collapsed
              ? t(
                  `已折叠其余 ${lineCount - LONG_CODE_PREVIEW_LINES} 行（共 ${lineCount} 行）`,
                  `${lineCount - LONG_CODE_PREVIEW_LINES} more lines collapsed (${lineCount} total)`
                )
              : t(`共 ${lineCount} 行`, `${lineCount} lines total`)}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-zinc-500 transition-colors hover:bg-zinc-200/60 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-200 cursor-pointer"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
              <span>{copied ? t('已复制', 'Copied') : t('复制全部', 'Copy all')}</span>
            </button>
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-zinc-600 transition-colors hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100 cursor-pointer"
            >
              {collapsed ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
              <span>{collapsed ? t(`展开全部 (${lineCount} 行)`, `Expand all (${lineCount} lines)`) : t('收起', 'Collapse')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
});

/* ---------- Block Renderer ---------- */

function alignClass(align?: TableAlign): string {
  if (align === 'center') return 'text-center';
  if (align === 'right') return 'text-right';
  return 'text-left';
}

const INDENT_CLASSES = ['', 'ml-4', 'ml-8', 'ml-12'];

function renderBlocks(blocks: MarkdownBlock[], keyPrefix: string, depth = 0): React.ReactNode {
  return blocks.map((block, idx) => {
    const bKey = `${keyPrefix}-${idx}`;

    switch (block.type) {
      case 'code':
        return <CodeBlockCard key={bKey} lang={block.lang} code={block.code} streaming={block.streaming} />;

      case 'hr':
        return <hr key={bKey} className="my-2.5 border-zinc-200/90 dark:border-zinc-800" />;

      case 'heading': {
        const cls = cn(
          'break-words [overflow-wrap:anywhere]',
          block.level === 1
            ? 'mt-3 text-[15.5px] font-semibold tracking-tight text-zinc-950 dark:text-zinc-50'
            : block.level === 2
              ? 'mt-2.5 text-[14.5px] font-semibold tracking-tight text-zinc-950 dark:text-zinc-50'
              : block.level === 3
                ? 'mt-2 text-[13.5px] font-semibold text-zinc-900 dark:text-zinc-100'
                : 'mt-1.5 text-[13px] font-medium text-zinc-800 dark:text-zinc-200'
        );
        const content = renderInline(block.text, `${bKey}-h`);
        if (block.level === 1) return <h1 key={bKey} className={cls}>{content}</h1>;
        if (block.level === 2) return <h2 key={bKey} className={cls}>{content}</h2>;
        if (block.level === 3) return <h3 key={bKey} className={cls}>{content}</h3>;
        return <h4 key={bKey} className={cls}>{content}</h4>;
      }

      case 'blockquote': {
        const innerBlocks = depth < 3 ? parseBlocks(block.lines.join('\n')) : null;
        return (
          <blockquote
            key={bKey}
            className="my-1.5 space-y-1.5 border-l-2 border-zinc-300 pl-3 text-zinc-600 dark:border-zinc-700 dark:text-zinc-400"
          >
            {innerBlocks ? renderBlocks(innerBlocks, `${bKey}-bq`, depth + 1) : block.lines.join('\n')}
          </blockquote>
        );
      }

      case 'table':
        return (
          <div key={bKey} className="my-2 overflow-x-auto overflow-y-hidden overscroll-y-auto rounded-lg border border-zinc-200/90 dark:border-zinc-800">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-zinc-100/80 dark:bg-zinc-800/75">
                  {block.headers.map((cell, ci) => (
                    <th
                      key={`${bKey}-th-${ci}`}
                      className={cn(
                        'border-b border-r border-zinc-200/80 px-3 py-1.5 font-semibold break-words [overflow-wrap:anywhere] text-zinc-800 last:border-r-0 dark:border-zinc-800 dark:text-zinc-100',
                        alignClass(block.alignments[ci])
                      )}
                    >
                      {renderInline(cell, `${bKey}-th-${ci}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200/80 dark:divide-zinc-800">
                {block.rows.map((row, ri) => (
                  <tr key={`${bKey}-tr-${ri}`} className="transition-colors hover:bg-zinc-50/75 dark:hover:bg-zinc-800/35">
                    {row.map((cell, ci) => (
                      <td
                        key={`${bKey}-td-${ri}-${ci}`}
                        className={cn(
                          'border-r border-zinc-200/80 px-3 py-1.5 align-top break-words text-zinc-700 last:border-r-0 dark:border-zinc-800 dark:text-zinc-300',
                          alignClass(block.alignments[ci])
                        )}
                      >
                        {renderInline(cell, `${bKey}-td-${ri}-${ci}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );

      case 'list': {
        const hasTask = !block.ordered && block.items.some((it) => it.checked !== undefined);
        if (block.ordered) {
          return (
            <ol key={bKey} start={block.start} className="my-1 list-decimal space-y-1 pl-5 marker:font-mono marker:text-xs marker:text-zinc-400">
              {block.items.map((item, ii) => (
                <li key={`${bKey}-ol-${ii}`} className={cn('break-words pl-0.5', INDENT_CLASSES[item.indent] || '')}>
                  {renderMultilineInline(item.text, `${bKey}-ol-${ii}`)}
                </li>
              ))}
            </ol>
          );
        }
        if (hasTask) {
          return (
            <ul key={bKey} className="my-1 list-none space-y-1 pl-0.5">
              {block.items.map((item, ii) => (
                <li
                  key={`${bKey}-tk-${ii}`}
                  className={cn('flex items-start gap-2 break-words', INDENT_CLASSES[item.indent] || '')}
                >
                  {item.checked !== undefined ? (
                    <span
                      aria-hidden="true"
                      className={cn(
                        'mt-[4px] flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border',
                        item.checked
                          ? 'border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500 dark:text-zinc-950'
                          : 'border-zinc-300 bg-white dark:border-zinc-700 dark:bg-zinc-900'
                      )}
                    >
                      {item.checked && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                    </span>
                  ) : (
                    <span className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-400 dark:bg-zinc-500" />
                  )}
                  <span
                    className={cn(
                      'min-w-0 flex-1',
                      item.checked && 'text-zinc-500 line-through dark:text-zinc-400'
                    )}
                  >
                    {renderMultilineInline(item.text, `${bKey}-tk-${ii}`)}
                  </span>
                </li>
              ))}
            </ul>
          );
        }
        return (
          <ul key={bKey} className="my-1 list-disc space-y-1 pl-5 marker:text-zinc-400 dark:marker:text-zinc-500">
            {block.items.map((item, ii) => (
              <li key={`${bKey}-ul-${ii}`} className={cn('break-words pl-0.5', INDENT_CLASSES[item.indent] || '')}>
                {renderMultilineInline(item.text, `${bKey}-ul-${ii}`)}
              </li>
            ))}
          </ul>
        );
      }

      case 'paragraph':
        return (
          <p key={bKey} className="leading-[1.68] break-words">
            {block.lines.map((ln, li) => (
              <React.Fragment key={`${bKey}-p-${li}`}>
                {li > 0 && <br />}
                {renderInline(ln, `${bKey}-p-${li}`)}
              </React.Fragment>
            ))}
          </p>
        );
    }
  });
}

const STREAM_CHUNK_TARGET_CHARS = 240;
const STREAM_TAIL_PLAIN_CAP = 8000;

/**
 * 流式长文增量分片：在围栏代码块结束处或安全空行处立即固化前序已完成块，
 * 保证每段字符串引用不变（供 React.memo 跳过），将 O(N^2) 全文重解析压至 O(1) 尾部单块。
 */
export function splitStreamingMarkdown(source: string): { stable: string[]; tail: string } {
  const normalized = source.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const stable: string[] = [];
  const fenceStack: Array<{ char: string; len: number }> = [];
  let chunkStart = 0;
  let chunkChars = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    chunkChars += line.length + 1;

    if (fenceStack.length === 0) {
      const fm = FENCE_OPEN_RE.exec(line);
      if (fm) {
        fenceStack.push({ char: fm[1][0], len: fm[1].length });
        continue;
      }
    } else {
      const top = fenceStack[fenceStack.length - 1];
      const closeMatch = FENCE_CLOSE_RE.exec(line);
      if (
        closeMatch &&
        closeMatch[1][0] === top.char &&
        closeMatch[1].length >= top.len
      ) {
        if (fenceStack.length === 1 && hasBareFenceLineAfter(lines, i, top)) {
          fenceStack.push({ char: closeMatch[1][0], len: closeMatch[1].length });
          continue;
        }
        fenceStack.pop();
        // 外层围栏代码块一旦闭合且后续已有新行，立即固化，避免大段代码反复重解析
        if (fenceStack.length === 0 && i + 1 < lines.length) {
          const seg = lines.slice(chunkStart, i + 1).join('\n');
          if (seg.trim()) {
            stable.push(seg);
          }
          chunkStart = i + 1;
          chunkChars = 0;
        }
        continue;
      }
      const nested = readNestedFenceOpen(line);
      if (nested) {
        fenceStack.push(nested);
      }
      continue;
    }

    if (
      fenceStack.length === 0 &&
      chunkChars >= STREAM_CHUNK_TARGET_CHARS &&
      !line.trim() &&
      i + 1 < lines.length
    ) {
      const nextLine = lines[i + 1];
      const prevLine = i > chunkStart ? lines[i - 1] : '';
      const continuesLooseList =
        (UL_ITEM_RE.test(nextLine) && UL_ITEM_RE.test(prevLine)) ||
        (OL_ITEM_RE.test(nextLine) && OL_ITEM_RE.test(prevLine));
      const continuesQuote = BLOCKQUOTE_RE.test(nextLine) && BLOCKQUOTE_RE.test(prevLine);
      if (
        nextLine.trim() &&
        !continuesLooseList &&
        !continuesQuote &&
        !/^\s{2,}\S/.test(nextLine)
      ) {
        const seg = lines.slice(chunkStart, i).join('\n');
        if (seg.trim()) {
          stable.push(seg);
        }
        chunkStart = i + 1;
        chunkChars = 0;
      }
    }
  }

  const tail = lines.slice(chunkStart).join('\n');
  return { stable, tail };
}

const MarkdownSegment = React.memo(function MarkdownSegment({
  text,
  prefix,
}: {
  text: string;
  prefix: string;
}) {
  const blocks = useMemo(() => parseBlocks(text), [text]);
  return <>{renderBlocks(blocks, prefix)}</>;
});

export const MarkdownRenderer = React.memo(function MarkdownRenderer({
  text,
  className,
  streaming = false,
}: {
  text: string;
  className?: string;
  streaming?: boolean;
}) {
  const useIncremental = streaming && Boolean(text);
  const streamedParts = useMemo(
    () => (useIncremental ? splitStreamingMarkdown(text) : null),
    [useIncremental, text]
  );
  const fullBlocks = useMemo(
    () => (!useIncremental && text ? parseBlocks(text) : []),
    [useIncremental, text]
  );

  if (!text) return null;

  return (
    <div
      className={cn(
        'min-w-0 space-y-2 text-[13.5px] leading-[1.68] text-zinc-800 dark:text-zinc-200 [&>*:first-child]:mt-0',
        className
      )}
    >
      {streamedParts ? (
        <>
          {streamedParts.stable.map((seg, idx) => (
            <MarkdownSegment key={`ms-${idx}`} text={seg} prefix={`ms-${idx}`} />
          ))}
          {streamedParts.tail &&
            (streamedParts.tail.length > STREAM_TAIL_PLAIN_CAP ? (
              <pre className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] font-mono text-[12.5px] leading-[1.6] text-zinc-700 dark:text-zinc-300">
                {streamedParts.tail}
              </pre>
            ) : (
              <MarkdownSegment text={streamedParts.tail} prefix="ms-tail" />
            ))}
        </>
      ) : (
        renderBlocks(fullBlocks, 'md')
      )}
    </div>
  );
});
