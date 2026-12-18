"""三仓共享 LLM 上下文窗口元数据提取与模型家族推断引擎（纯标准库，零外部依赖）。

单一真相源（Mother / PRO / Community 三仓 SHA-256 严格一致）：
  1. 从 `/v1/models` 响应提取各模型真实上下文窗口（兼容 10 种主流字段名与嵌套结构）；
  2. 统一将原始 Token 数归一化为 K（16..1000，其中 1000 = 1M）；
  3. 上游未返回上下文元数据时，按统一模型家族规则推断真实窗口（如 DeepSeek-V4 / Gemini / GPT-4.1+ / Claude 4.6+ = 1M）；
  4. 为 Agent 自动压缩（85% 阈值）与控制台 UI 提供完全一致的上下文窗口计算口径。
"""

from __future__ import annotations

import base64
import math
import re
import struct
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

MIN_CONTEXT_WINDOW_K = 16
MAX_CONTEXT_WINDOW_K = 1000
DEFAULT_CONTEXT_WINDOW_K = 128

_AT_K_RE = re.compile(r"@(\d+)k\b")
_ONE_M_SUFFIX_RE = re.compile(r"[@\-_:\[]1m(?:\]|$|\b)")

_1M_MODEL_PREFIXES: tuple[str, ...] = (
    "gemini-1.5",
    "gemini-2.",
    "gemini-3",
    "gemini-4",
    "gpt-4.1",
    "gpt-5",
    "gpt-6",
    "deepseek-v4",
    "mimo-v2",
    "kimi-k3",
    "minimax-m3",
    "qwen4",
    "qwen3.8",
    "claude-4-6",
    "claude-4.6",
    "claude-4-7",
    "claude-4.7",
    "claude-4-8",
    "claude-4.8",
    "claude-opus-4-6",
    "claude-opus-4.6",
    "claude-opus-4-7",
    "claude-opus-4.7",
    "claude-opus-4-8",
    "claude-opus-4.8",
    "claude-opus-5",
    "claude-sonnet-4-6",
    "claude-sonnet-4.6",
    "claude-sonnet-5",
    "claude-haiku-5",
    "claude-fable-5",
    "glm-5.2",
    "glm-5.3-flash",
    "glm-5.3-fast",
    "mistral-large-4",
)

_256K_MODEL_PREFIXES: tuple[str, ...] = (
    "kimi-k2",
    "qwen3",
    "grok-4",
)

_128K_EXPLICIT_PREFIXES: tuple[str, ...] = (
    "o1-mini",
    "o1-preview",
)

_200K_MODEL_PREFIXES: tuple[str, ...] = (
    "claude-3",
    "claude-4",
    "claude-sonnet-4",
    "claude-opus-4",
    "claude-haiku-4",
    "o1",
    "o3",
    "o4",
    "glm-5",
)

_CONTEXT_META_KEYS: tuple[str, ...] = (
    "context_window",
    "context_length",
    "max_input_tokens",
    "input_token_limit",
    "inputTokenLimit",
    "max_model_len",
    "max_context_length",
    "max_context_tokens",
)


def _clamp_ctx_k(val: int, default: int = DEFAULT_CONTEXT_WINDOW_K) -> int:
    try:
        iv = int(val)
    except (TypeError, ValueError):
        return default
    return max(MIN_CONTEXT_WINDOW_K, min(MAX_CONTEXT_WINDOW_K, iv))


def tokens_to_context_k(raw_tokens: Any, *, raw_tokens_only: bool = False) -> Optional[int]:
    """将上游 /models 返回的原始上下文 token 数（如 1048576 / 1000000 / 200000）归一化为 K（16..1000，1000=1M）。"""
    if raw_tokens is None or isinstance(raw_tokens, bool):
        return None
    try:
        fval = float(raw_tokens)
        if not math.isfinite(fval):
            return None
        val = int(fval)
    except (TypeError, ValueError, OverflowError):
        return None
    if val <= 0:
        return None
    if not raw_tokens_only and val <= MAX_CONTEXT_WINDOW_K:
        k = val
    elif val >= 1_000_000:
        k = MAX_CONTEXT_WINDOW_K
    elif val % 1024 == 0 and val % 1000 != 0:
        k = val // 1024
    else:
        k = round(val / 1000)
    return _clamp_ctx_k(k)


def extract_model_context_windows(
    body: Any,
    *,
    skip_model_fn: Optional[Callable[[str], bool]] = None,
) -> Dict[str, int]:
    """从 /models JSON 响应提取每个模型的真实上下文窗口（单位 K，如 1048576 -> 1000 即 1M）。"""
    items: Any = None
    if isinstance(body, dict):
        if isinstance(body.get("data"), list):
            items = body["data"]
        elif isinstance(body.get("models"), list):
            items = body["models"]
    elif isinstance(body, list):
        items = body
    if not isinstance(items, list):
        return {}

    out: Dict[str, int] = {}
    for item in items:
        if not isinstance(item, dict):
            continue
        mid = str(item.get("id") or item.get("name") or item.get("model") or "").strip()
        if mid.startswith("models/"):
            mid = mid[len("models/"):]
        if not mid or (skip_model_fn is not None and skip_model_fn(mid)):
            continue

        k: Optional[int] = None
        for key in _CONTEXT_META_KEYS:
            if item.get(key) is not None:
                cand_k = tokens_to_context_k(item.get(key), raw_tokens_only=True)
                if cand_k is not None:
                    k = cand_k
                    break
        if k is None and isinstance(item.get("top_provider"), dict):
            k = tokens_to_context_k(item["top_provider"].get("context_length"), raw_tokens_only=True)
        if k is None and isinstance(item.get("limits"), dict):
            lim = item["limits"]
            k = tokens_to_context_k(lim.get("context"), raw_tokens_only=True)
            if k is None:
                k = tokens_to_context_k(lim.get("input"), raw_tokens_only=True)

        if k is not None:
            out[mid] = k
    return out


def sanitize_model_context_windows(
    raw: Any,
    limit: int = 1000,
    *,
    skip_model_fn: Optional[Callable[[str], bool]] = None,
) -> Dict[str, int]:
    """清洗持久化的 model_context_windows 映射表，过滤非法键与越界值。"""
    if not isinstance(raw, dict):
        return {}
    out: Dict[str, int] = {}
    for k, v in raw.items():
        mid = str(k or "").strip()
        if not mid or (skip_model_fn is not None and skip_model_fn(mid)):
            continue
        ctx_k = tokens_to_context_k(v)
        if ctx_k is not None:
            out[mid] = ctx_k
            if len(out) >= limit:
                break
    return out


def lookup_model_context_window_k(
    model_id: str,
    model_contexts: Optional[Dict[str, int]] = None,
) -> Optional[int]:
    """仅从上游 /models 元数据映射中查找模型上下文窗口（精确 -> 去前缀短名 -> 忽略大小写精确 -> 短名回退）。"""
    mid = (model_id or "").strip()
    if not mid or not isinstance(model_contexts, dict) or not model_contexts:
        return None
    if mid in model_contexts:
        return tokens_to_context_k(model_contexts[mid])
    short = mid.rsplit("/", 1)[-1]
    if short in model_contexts:
        return tokens_to_context_k(model_contexts[short])
    low_mid = mid.lower()
    low_short = short.lower()
    # Pass 1: 优先忽略大小写的完整模型 ID 精确匹配，避免不同渠道前缀互相遮蔽
    for k, v in model_contexts.items():
        kl = str(k or "").strip().lower()
        if kl == low_mid:
            hit = tokens_to_context_k(v)
            if hit is not None:
                return hit
    # Pass 2: 退回到忽略大小写的短名/尾段匹配
    for k, v in model_contexts.items():
        kl = str(k or "").strip().lower()
        if kl == low_short or kl.endswith("/" + low_short):
            hit = tokens_to_context_k(v)
            if hit is not None:
                return hit
    return None


def infer_model_context_window_k(
    model_id: str,
    model_contexts: Optional[Dict[str, int]] = None,
) -> Optional[int]:
    """优先命中上游 /models 真实元数据，未返回时按统一模型家族规则推断真实上下文窗口（单位 K）。"""
    mid = (model_id or "").strip()
    if not mid:
        return None

    from_meta = lookup_model_context_window_k(mid, model_contexts)
    if from_meta is not None:
        return from_meta

    low = mid.lower()
    m_at = _AT_K_RE.search(low)
    if m_at:
        at_val = int(m_at.group(1))
        if at_val > 0:
            return _clamp_ctx_k(at_val)
    if _ONE_M_SUFFIX_RE.search(low):
        return MAX_CONTEXT_WINDOW_K

    short_l = low.rsplit("/", 1)[-1]
    if any(short_l.startswith(pfx) for pfx in _128K_EXPLICIT_PREFIXES):
        return DEFAULT_CONTEXT_WINDOW_K
    if any(short_l.startswith(pfx) for pfx in _1M_MODEL_PREFIXES):
        return MAX_CONTEXT_WINDOW_K
    if any(short_l.startswith(pfx) for pfx in _256K_MODEL_PREFIXES):
        return 256
    if any(short_l.startswith(pfx) for pfx in _200K_MODEL_PREFIXES):
        return 200
    return None


def resolve_context_window_k(
    profile: Optional[Dict[str, Any]] = None,
    model_name: str = "",
) -> int:
    """统一计算给定供应商档案与模型名的有效上下文窗口（单位 K，16..1000）。

    优先级：
      1. 档案 `model_context_windows` 中的上游真实元数据；
      2. 若会话临时切换了与档案默认不同的模型：按模型家族推断，未命中则回落默认 128K（绝不继承原模型的 1M 窗口）；
      3. 若档案保存了非默认值（!= 128）的 `context_window_k`：尊重档案值；
      4. 按模型家族推断（修复旧档案遗留的默认 128K）；
      5. 兜底返回档案值或 128K。
    """
    prof = profile if isinstance(profile, dict) else {}
    prof_model = str(prof.get("model") or "").strip()
    req_model = (model_name or "").strip()
    eff_model = req_model or prof_model
    mcw = prof.get("model_context_windows") if isinstance(prof.get("model_context_windows"), dict) else None

    if eff_model and mcw:
        hit = lookup_model_context_window_k(eff_model, mcw)
        if hit is not None:
            return hit

    is_model_override = bool(req_model and prof_model and req_model.lower() != prof_model.lower())
    stored_k = tokens_to_context_k(prof.get("context_window_k")) if prof else None

    if is_model_override:
        inferred_override = infer_model_context_window_k(eff_model, None)
        return inferred_override if inferred_override is not None else DEFAULT_CONTEXT_WINDOW_K

    if stored_k is not None and stored_k != DEFAULT_CONTEXT_WINDOW_K:
        return stored_k

    if eff_model:
        inferred = infer_model_context_window_k(eff_model, None)
        if inferred is not None:
            return inferred

    return stored_k if stored_k is not None else DEFAULT_CONTEXT_WINDOW_K


def resolve_context_window_tokens(
    profile: Optional[Dict[str, Any]] = None,
    model_name: str = "",
) -> int:
    """返回有效上下文窗口 Token 总数（K * 1000）。"""
    return resolve_context_window_k(profile, model_name) * 1000


_INLINE_THINK_TAG_NAMES: tuple[str, ...] = (
    "antml:thinking",
    "antthinking",
    "reflection",
    "seed:think",
    "reasoning",
    "thinking",
    "thought",
    "think",
)
_INLINE_THINK_TAG_ALT = "|".join(re.escape(t) for t in _INLINE_THINK_TAG_NAMES)
_INLINE_THINK_OPEN_RE = re.compile(rf"<({_INLINE_THINK_TAG_ALT})(?:\s+[^>]*)?>", re.I)
_INLINE_THINK_CLOSE_RE = re.compile(rf"</({_INLINE_THINK_TAG_ALT})\s*>", re.I)
_INLINE_THINK_ANY_RE = re.compile(rf"</?(?:{_INLINE_THINK_TAG_ALT})(?:\s|>)", re.I)


def _is_self_closing_tag(tag_text: str) -> bool:
    return tag_text.rstrip().endswith("/>")


def _find_inline_code_end(text: str, start: int) -> int:
    """从行内反引号起点 start 查找同长度闭合反引号（不跨空行段落）；未闭合返回 -1。"""
    n = len(text)
    if start >= n or text[start] != "`":
        return -1
    end_open = start
    while end_open < n and text[end_open] == "`":
        end_open += 1
    bt_len = end_open - start
    pos = end_open
    while pos < n:
        ch = text[pos]
        if ch == "\n" and (
            (pos + 1 < n and text[pos + 1] == "\n")
            or (pos + 2 < n and text[pos + 1] == "\r" and text[pos + 2] == "\n")
        ):
            return -1
        if ch == "`":
            end_close = pos
            while end_close < n and text[end_close] == "`":
                end_close += 1
            if (end_close - pos) == bt_len:
                return end_close
            pos = end_close
            continue
        pos += 1
    return -1


def _find_fence_end(text: str, start: int, fence_char: str, fence_len: int) -> int:
    """从围栏首行之后查找匹配的闭合代码围栏行尾下标；未闭合返回 -1。"""
    n = len(text)
    pos = start
    while pos < n:
        line_end = text.find("\n", pos)
        next_pos = n if line_end == -1 else line_end + 1
        ws = pos
        while ws < next_pos and text[ws] in (" ", "\t"):
            ws += 1
        if ws < next_pos and text[ws] == fence_char:
            end_run = ws
            while end_run < next_pos and text[end_run] == fence_char:
                end_run += 1
            if (end_run - ws) >= fence_len and text[end_run:next_pos].strip() == "":
                return next_pos
        pos = next_pos
    return -1


def _find_think_close(text: str, start: int) -> Optional[re.Match[str]]:
    """在已打开的思考标签内部查找闭合标签，跳过行内反引号与已闭合围栏代码块内的字面量。"""
    n = len(text)
    i = start
    at_line_start = start == 0 or text[start - 1] == "\n"
    while i < n:
        if at_line_start:
            ws = i
            while ws < n and text[ws] in (" ", "\t"):
                ws += 1
            if ws < n and text[ws] in ("`", "~"):
                fch = text[ws]
                end_run = ws
                while end_run < n and text[end_run] == fch:
                    end_run += 1
                run_len = end_run - ws
                if run_len >= 3:
                    line_end = text.find("\n", end_run)
                    next_pos = n if line_end == -1 else line_end + 1
                    info_rest = text[end_run:next_pos]
                    if fch == "~" or "`" not in info_rest:
                        closed_at = _find_fence_end(text, next_pos, fch, run_len)
                        if closed_at != -1:
                            i = closed_at
                            at_line_start = True
                            continue

        ch = text[i]
        if ch == "`":
            code_end = _find_inline_code_end(text, i)
            if code_end != -1:
                i = code_end
                at_line_start = i == 0 or text[i - 1] == "\n"
                continue
        elif ch == "<":
            m_close = _INLINE_THINK_CLOSE_RE.match(text, i)
            if m_close:
                return m_close
        at_line_start = ch == "\n"
        i += 1
    return None


def _could_be_think_tag_prefix(tail: str) -> bool:
    """判定字符串尾部（以 `<` 开头）是否为受支持思考开/闭标签的合法不完整前缀。"""
    if not tail or tail[0] != "<" or len(tail) > 96 or "\n" in tail or ">" in tail:
        return False
    low = tail.lower()
    if low in ("<", "</"):
        return True
    if low.startswith("</"):
        rest = low[2:]
        for name in _INLINE_THINK_TAG_NAMES:
            if name.startswith(rest):
                return True
            if rest.startswith(name) and rest[len(name) :].strip() == "":
                return True
        return False
    rest = low[1:]
    for name in _INLINE_THINK_TAG_NAMES:
        if name.startswith(rest):
            return True
        if rest.startswith(name) and len(rest) > len(name) and rest[len(name)] in (" ", "\t"):
            return True
    return False


def split_inline_thinking_tags(
    content: str,
    existing_thinking: str = "",
    close_unclosed: bool = True,
) -> Tuple[str, str]:
    """安全剥离正文中的内联思考标签并并入 thinking 字段。

    支持标签（大小写不敏感）：
      `think` / `thinking` / `thought` / `reasoning` / `reflection` /
      `seed:think` / `antthinking` / `antml:thinking`。

    单遍扫描：
    - 顶层三反引号/波浪线围栏代码块与行内反引号内的标签字面量原样保留；
    - 思考标签内部讨论 `` `</think>` `` 或围栏代码块内的闭合标签不会提前截断思考；
    - `close_unclosed=True` 时，流截断/中止导致的未闭合开标签后续全部归入 `thinking`；
    - 兼容 DeepSeek/R1 省略开头 `<think>` 仅输出尾部 `</think>` 的前缀思考模式，
      同时剥离同正文内多次出现的孤立闭合标签 `</think>` 等。
    """
    raw_content = str(content or "")
    base_thinking = str(existing_thinking or "").strip()
    if not raw_content or "<" not in raw_content or not _INLINE_THINK_ANY_RE.search(raw_content):
        return raw_content, base_thinking

    extracted: list[str] = []
    out_chars: list[str] = []
    saw_tag = False
    n = len(raw_content)
    i = 0
    in_fence = False
    fence_char = ""
    fence_len = 0
    at_line_start = True

    while i < n:
        if at_line_start:
            ws = i
            while ws < n and raw_content[ws] in (" ", "\t"):
                ws += 1
            if ws < n and raw_content[ws] in ("`", "~"):
                ch = raw_content[ws]
                end_run = ws
                while end_run < n and raw_content[end_run] == ch:
                    end_run += 1
                run_len = end_run - ws
                if run_len >= 3:
                    line_end = raw_content.find("\n", end_run)
                    line_end = n if line_end == -1 else line_end + 1
                    info_rest = raw_content[end_run:line_end]
                    if not in_fence and (ch == "~" or "`" not in info_rest):
                        in_fence = True
                        fence_char = ch
                        fence_len = run_len
                        out_chars.append(raw_content[i:line_end])
                        i = line_end
                        at_line_start = True
                        continue
                    if in_fence and ch == fence_char and run_len >= fence_len and info_rest.strip() == "":
                        in_fence = False
                        fence_char = ""
                        fence_len = 0
                        out_chars.append(raw_content[i:line_end])
                        i = line_end
                        at_line_start = True
                        continue

        if not in_fence and raw_content[i] == "`":
            code_end = _find_inline_code_end(raw_content, i)
            if code_end != -1:
                out_chars.append(raw_content[i:code_end])
                i = code_end
                at_line_start = i == 0 or raw_content[i - 1] == "\n"
                continue
            # 未闭合的孤立反引号按字面量逐个消费，不吞掉后续正文
            end_bt = i
            while end_bt < n and raw_content[end_bt] == "`":
                end_bt += 1
            out_chars.append(raw_content[i:end_bt])
            i = end_bt
            at_line_start = False
            continue

        if not in_fence and raw_content[i] == "<":
            m_open = _INLINE_THINK_OPEN_RE.match(raw_content, i)
            if m_open and not _is_self_closing_tag(m_open.group(0)):
                m_close = _find_think_close(raw_content, m_open.end())
                if m_close:
                    saw_tag = True
                    inner = raw_content[m_open.end() : m_close.start()].strip()
                    if inner:
                        extracted.append(inner)
                    i = m_close.end()
                    at_line_start = i == 0 or raw_content[i - 1] == "\n"
                    continue
                if close_unclosed:
                    saw_tag = True
                    inner = raw_content[m_open.end() :].strip()
                    if inner:
                        extracted.append(inner)
                    i = n
                    break

            m_orphan_close = _INLINE_THINK_CLOSE_RE.match(raw_content, i)
            if m_orphan_close:
                if not saw_tag:
                    prefix_raw = "".join(out_chars)
                    prefix_think = _INLINE_THINK_OPEN_RE.sub("", prefix_raw).strip()
                    promote_prefix = bool(prefix_think) and (
                        not base_thinking or prefix_think in base_thinking or base_thinking in prefix_think
                    )
                    if promote_prefix:
                        extracted.append(prefix_think)
                        out_chars.clear()
                    saw_tag = True
                else:
                    saw_tag = True
                i = m_orphan_close.end()
                at_line_start = i == 0 or raw_content[i - 1] == "\n"
                continue

        ch = raw_content[i]
        out_chars.append(ch)
        at_line_start = ch == "\n"
        i += 1

    if not saw_tag and not extracted:
        return raw_content, base_thinking

    clean_content = re.sub(r"\n{3,}", "\n\n", "".join(out_chars)).strip()
    merged_parts: list[str] = []
    if base_thinking:
        merged_parts.append(base_thinking)
    for chunk in extracted:
        if not any(chunk == existing or chunk in existing for existing in merged_parts):
            merged_parts.append(chunk)
    merged_thinking = "\n\n".join(merged_parts).strip()
    return clean_content, merged_thinking


class InlineThinkingStreamSplitter:
    """纯标准库流式思考标签拆分状态机：将文本流实时拆为 `("thinking", ...)` 与 `("text", ...)`。

    - 支持跨 chunk 拆分的 `<thi` + `nk>`、`</antml:` + `thinking>` 等受支持思考标签；
    - 尊重 Markdown 围栏代码块（```` ``` ```` / `~~~`）与行内反引号跨度，防止讨论 `` `</think>` `` 提前截断；
    - 自动剥离正文内偶发的孤立闭合标签 `</think>` 等；
    - 流结束调用 `flush(close_unclosed=True)` 收拢未闭合状态与挂起缓冲。
    """

    def __init__(self) -> None:
        self._pending: str = ""
        self._in_think: bool = False
        self._in_fence: bool = False
        self._fence_char: str = ""
        self._fence_len: int = 0
        self._in_inline_code: bool = False
        self._inline_bt_len: int = 0
        self._at_line_start: bool = True
        self._prev_was_newline: bool = False

    @property
    def in_thinking(self) -> bool:
        return self._in_think

    def _emit_to(self, out: list[tuple[str, str]], kind: str, text: str) -> None:
        if not text:
            return
        if out and out[-1][0] == kind:
            out[-1] = (kind, out[-1][1] + text)
        else:
            out.append((kind, text))

    def _cur_channel(self) -> str:
        return "thinking" if self._in_think else "text"

    def _scan_buffer(self, *, final: bool, close_unclosed: bool) -> list[tuple[str, str]]:
        out: list[tuple[str, str]] = []
        buf = self._pending
        n = len(buf)
        i = 0

        while i < n:
            # 1) 行首围栏代码块检测（兼容跨 chunk 拆分的缩进 + ```/~~~ 围栏头/尾）
            if self._at_line_start and not self._in_inline_code:
                ws = i
                while ws < n and buf[ws] in (" ", "\t"):
                    ws += 1
                if ws == n:
                    if not final and (n - i) <= 16:
                        break
                    self._emit_to(out, self._cur_channel(), buf[i:n])
                    i = n
                    continue
                ch_first = buf[ws]
                if (not self._in_fence and ch_first in ("`", "~")) or (
                    self._in_fence and ch_first == self._fence_char
                ):
                    end_run = ws
                    while end_run < n and buf[end_run] == ch_first:
                        end_run += 1
                    run_len = end_run - ws
                    if end_run == n and not final:
                        # 围栏字符可能延续到下一个 chunk，先暂存
                        break
                    if run_len >= 3 and not self._in_fence:
                        nl_pos = buf.find("\n", end_run)
                        if nl_pos == -1:
                            # 反引号围栏 info 行不允许再含反引号（否则为行内代码）
                            rest_line = buf[end_run:n]
                            if ch_first == "`" and "`" in rest_line:
                                # 降级为行内代码处理，落入下方反引号分支
                                if ws > i:
                                    self._emit_to(out, self._cur_channel(), buf[i:ws])
                                    i = ws
                                self._at_line_start = False
                                self._prev_was_newline = False
                                continue
                            if not final and (n - i) <= 128:
                                break
                            # 超长 info 行或流结束：按围栏开启行直接输出
                            self._in_fence = True
                            self._fence_char = ch_first
                            self._fence_len = run_len
                            self._emit_to(out, self._cur_channel(), buf[i:n])
                            self._at_line_start = False
                            self._prev_was_newline = False
                            i = n
                            continue
                        info_rest = buf[end_run:nl_pos]
                        if ch_first == "`" and "`" in info_rest:
                            if ws > i:
                                self._emit_to(out, self._cur_channel(), buf[i:ws])
                                i = ws
                            self._at_line_start = False
                            self._prev_was_newline = False
                            continue
                        self._in_fence = True
                        self._fence_char = ch_first
                        self._fence_len = run_len
                        self._emit_to(out, self._cur_channel(), buf[i : nl_pos + 1])
                        self._at_line_start = True
                        self._prev_was_newline = True
                        i = nl_pos + 1
                        continue
                    if self._in_fence and ch_first == self._fence_char and run_len >= self._fence_len:
                        nl_pos = buf.find("\n", end_run)
                        if nl_pos == -1:
                            if not final and buf[end_run:n].strip() == "" and (n - i) <= 64:
                                break
                            if buf[end_run:n].strip() == "":
                                self._in_fence = False
                                self._fence_char = ""
                                self._fence_len = 0
                            self._emit_to(out, self._cur_channel(), buf[i:n])
                            self._at_line_start = False
                            self._prev_was_newline = False
                            i = n
                            continue
                        if buf[end_run:nl_pos].strip() == "":
                            self._in_fence = False
                            self._fence_char = ""
                            self._fence_len = 0
                            self._emit_to(out, self._cur_channel(), buf[i : nl_pos + 1])
                            self._at_line_start = True
                            self._prev_was_newline = True
                            i = nl_pos + 1
                            continue
                # 既非围栏开始也非围栏结束：先吐出行首缩进，继续正常扫描该行首个非空白字符
                if ws > i:
                    self._emit_to(out, self._cur_channel(), buf[i:ws])
                    i = ws
                    self._at_line_start = False
                    self._prev_was_newline = False
                    continue

            ch = buf[i]

            # 2) 围栏代码块内部：只追踪换行，所有标签原样透传
            if self._in_fence:
                nl_pos = buf.find("\n", i)
                if nl_pos == -1:
                    self._emit_to(out, self._cur_channel(), buf[i:n])
                    self._at_line_start = False
                    self._prev_was_newline = False
                    i = n
                else:
                    self._emit_to(out, self._cur_channel(), buf[i : nl_pos + 1])
                    self._at_line_start = True
                    self._prev_was_newline = True
                    i = nl_pos + 1
                continue

            # 3) 行内反引号跨度检测与保护（不跨空行段落 \n\n，防单反引号永久卡死）
            if ch == "`":
                end_bt = i
                while end_bt < n and buf[end_bt] == "`":
                    end_bt += 1
                if end_bt == n and not final:
                    break
                bt_len = end_bt - i
                if not self._in_inline_code:
                    self._in_inline_code = True
                    self._inline_bt_len = bt_len
                elif bt_len == self._inline_bt_len:
                    self._in_inline_code = False
                    self._inline_bt_len = 0
                self._emit_to(out, self._cur_channel(), buf[i:end_bt])
                self._at_line_start = False
                self._prev_was_newline = False
                i = end_bt
                continue

            if self._in_inline_code:
                if ch == "\r":
                    self._emit_to(out, self._cur_channel(), ch)
                    i += 1
                    continue
                if ch == "\n":
                    if self._prev_was_newline:
                        self._in_inline_code = False
                        self._inline_bt_len = 0
                    self._emit_to(out, self._cur_channel(), ch)
                    self._at_line_start = True
                    self._prev_was_newline = True
                    i += 1
                    continue
                # 批量消费直到下一个 `、\r 或 \n
                next_bt = buf.find("`", i)
                next_cr = buf.find("\r", i)
                next_nl = buf.find("\n", i)
                stop_at = n
                for cand in (next_bt, next_cr, next_nl):
                    if cand != -1 and cand < stop_at:
                        stop_at = cand
                if stop_at == i:
                    stop_at = i + 1
                self._emit_to(out, self._cur_channel(), buf[i:stop_at])
                self._at_line_start = False
                self._prev_was_newline = False
                i = stop_at
                continue

            # 4) 思考开/闭标签检测（支持跨 chunk 拆分）
            if ch == "<":
                m_open = _INLINE_THINK_OPEN_RE.match(buf, i)
                if m_open and not _is_self_closing_tag(m_open.group(0)):
                    self._in_think = True
                    self._at_line_start = False
                    self._prev_was_newline = False
                    i = m_open.end()
                    continue

                m_close = _INLINE_THINK_CLOSE_RE.match(buf, i)
                if m_close:
                    self._in_think = False
                    self._in_inline_code = False
                    self._inline_bt_len = 0
                    self._at_line_start = False
                    self._prev_was_newline = False
                    i = m_close.end()
                    continue

                tail = buf[i:n]
                if not final and _could_be_think_tag_prefix(tail):
                    break
                if final and close_unclosed and _could_be_think_tag_prefix(tail) and len(tail) >= 3:
                    # 流截断于半个思考开/闭标签（如 `<thi` 或 `</th`）时避免脏片段漏入正文
                    if self._in_think:
                        i = n
                        continue
                    if tail.lower().startswith(("</", "<think", "<thought", "<reason", "<reflect", "<seed:", "<ant")):
                        i = n
                        continue

                self._emit_to(out, self._cur_channel(), ch)
                self._at_line_start = False
                self._prev_was_newline = False
                i += 1
                continue

            if ch == "\n":
                self._emit_to(out, self._cur_channel(), ch)
                self._at_line_start = True
                self._prev_was_newline = True
                i += 1
                continue

            # 普通文本快速批量推进到下一个特殊字符 (`<`, `` ` ``, `\n`)
            next_lt = buf.find("<", i)
            next_bt = buf.find("`", i)
            next_nl = buf.find("\n", i)
            stop_at = n
            for cand in (next_lt, next_bt, next_nl):
                if cand != -1 and cand < stop_at:
                    stop_at = cand
            if stop_at == i:
                stop_at = i + 1
            self._emit_to(out, self._cur_channel(), buf[i:stop_at])
            self._at_line_start = False
            self._prev_was_newline = False
            i = stop_at

        self._pending = buf[i:] if not final else ""
        return out

    def feed(self, chunk: str) -> list[tuple[str, str]]:
        if not chunk:
            return []
        self._pending += str(chunk)
        return self._scan_buffer(final=False, close_unclosed=False)

    def flush(self, *, close_unclosed: bool = True) -> list[tuple[str, str]]:
        if not self._pending:
            if close_unclosed:
                self._in_think = False
            return []
        out = self._scan_buffer(final=True, close_unclosed=close_unclosed)
        if close_unclosed:
            self._in_think = False
        return out


# ---------------------------------------------------------------------------
# 厂商原生思考强度能力矩阵与能力探测缓存清洗（三仓单一真相源）
# ---------------------------------------------------------------------------

VALID_SESSION_REASONING_EFFORTS: tuple[str, ...] = (
    "",
    "off",
    "on",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
)

_EFFORT_ALIASES: dict[str, str] = {
    "none": "",
    "default": "",
    "__follow_profile__": "",
    "disabled": "off",
    "false": "off",
    "enabled": "on",
    "true": "on",
}

_ALLOWED_CAP_STATUSES = frozenset({"verified", "accepted", "unsupported"})
_ALLOWED_CAP_MODES = frozenset({"graded", "toggle", "fixed", "present", "rejected"})
_ALLOWED_CONTROL_TYPES = frozenset({"none", "toggle", "levels"})
_ALLOWED_WIRE_STYLES = frozenset({
    "reasoning_effort",
    "anthropic_thinking",
    "openai_responses",
    "gemini_thinking",
    "thinking_toggle",
    "enable_thinking",
    "none",
})
_ALLOWED_LEVEL_ITEMS = frozenset({"off", "on", "minimal", "low", "medium", "high", "xhigh", "max"})


def normalize_session_reasoning_effort(raw: Any) -> str:
    """将会话级思考强度覆盖值归一化为统一枚举（"" 代表跟随档案默认）。"""
    val = str(raw or "").strip().lower()
    if val in _EFFORT_ALIASES:
        val = _EFFORT_ALIASES[val]
    return val if val in VALID_SESSION_REASONING_EFFORTS else ""


def anthropic_thinking_budget_for_effort(effort: str, max_tokens: int) -> int:
    """将统一思考强度档位换算为 Anthropic `thinking.budget_tokens`（严格夹紧在安全区间）。"""
    mt = max(1281, int(max_tokens or 16384))
    upper = max(1024, mt - 256)
    ef = str(effort or "").strip().lower()
    table: dict[str, tuple[float, int]] = {
        "minimal": (0.10, 1024),
        "low": (0.15, 2048),
        "medium": (0.35, 6144),
        "high": (0.60, 12288),
        "on": (0.60, 12288),
        "xhigh": (0.75, 24576),
        "max": (0.85, 32768),
    }
    ratio, cap = table.get(ef, (0.60, 12288))
    raw_budget = min(cap, int(mt * ratio))
    return max(1024, min(upper, raw_budget))


def get_model_reasoning_spec(model_id: str, protocol_format: str = "openai") -> Dict[str, Any]:
    """按模型厂商与家族返回原生思考控制形态与候选档位（绝不硬套固定 7 档）。

    返回字段：
      - vendor: 厂商标识
      - vendor_label: 简短中文/英文厂商名
      - control_type: 'none' | 'toggle' | 'levels'
      - levels: 原生支持的档位列表（不含 '' 默认）
      - extra_probe_levels: 渠道实测时可顺带探测的扩展档位（如部分中转对 GPT-5.4 开放 max）
      - always_on: 是否默认常开思考（如 R1 / QwQ / Pro 推理模型）
    """
    raw = (model_id or "").strip()
    fmt = (protocol_format or "openai").strip().lower()
    low = raw.lower()
    short = low.rsplit("/", 1)[-1]

    if not short:
        return {
            "vendor": "other",
            "vendor_label": "通用",
            "control_type": "levels",
            "levels": ["low", "medium", "high"],
            "extra_probe_levels": [],
            "always_on": False,
        }

    # --- OpenAI ---
    if (
        short.startswith("gpt-6")
        or short.startswith("gpt-5.2")
        or short.startswith("gpt-5.3")
        or short.startswith("gpt-5.4")
        or short.startswith("gpt-5.5")
        or short.startswith("gpt-5.6")
        or short.startswith("gpt-5.7")
        or short.startswith("gpt-5.8")
        or short.startswith("gpt-5.9")
        or ("codex" in short and ("gpt-5" in short or "gpt-6" in short or short.startswith("codex")))
    ):
        return {
            "vendor": "openai",
            "vendor_label": "OpenAI",
            "control_type": "levels",
            "levels": ["off", "low", "medium", "high", "xhigh"],
            "extra_probe_levels": ["max"],
            "always_on": False,
        }
    if short.startswith("gpt-5"):
        return {
            "vendor": "openai",
            "vendor_label": "OpenAI",
            "control_type": "levels",
            "levels": ["minimal", "low", "medium", "high"],
            "extra_probe_levels": ["xhigh"],
            "always_on": False,
        }
    if re.match(r"^o[134](?:$|[-\._:])", short):
        return {
            "vendor": "openai",
            "vendor_label": "OpenAI",
            "control_type": "levels",
            "levels": ["low", "medium", "high"],
            "extra_probe_levels": [],
            "always_on": True,
        }
    if (
        short.startswith("gpt-4")
        or short.startswith("gpt-3.5")
        or short.startswith("chatgpt-4o")
    ):
        return {
            "vendor": "openai",
            "vendor_label": "OpenAI",
            "control_type": "none",
            "levels": [],
            "extra_probe_levels": [],
            "always_on": False,
        }

    # --- Anthropic Claude ---
    if short.startswith("claude-"):
        if (
            "opus-4-6" in short
            or "opus-4.6" in short
            or "opus-4-7" in short
            or "opus-4.7" in short
            or "opus-4-8" in short
            or "opus-4.8" in short
            or "opus-5" in short
            or "opus-6" in short
        ):
            return {
                "vendor": "anthropic",
                "vendor_label": "Anthropic",
                "control_type": "levels",
                "levels": ["off", "low", "medium", "high", "max"],
                "extra_probe_levels": [],
                "always_on": False,
            }
        if (
            "sonnet-4" in short
            or "sonnet-5" in short
            or "opus-4" in short
            or "haiku-4-5" in short
            or "haiku-4.5" in short
            or "haiku-5" in short
            or "fable-5" in short
            or "3-7" in short
            or "3.7" in short
        ):
            return {
                "vendor": "anthropic",
                "vendor_label": "Anthropic",
                "control_type": "levels",
                "levels": ["off", "low", "medium", "high"],
                "extra_probe_levels": [],
                "always_on": False,
            }
        return {
            "vendor": "anthropic",
            "vendor_label": "Anthropic",
            "control_type": "none",
            "levels": [],
            "extra_probe_levels": [],
            "always_on": False,
        }

    # --- Google Gemini ---
    if short.startswith("gemini-"):
        if "flash" in short and ("2.5" in short or "3" in short or "4" in short):
            levels = ["minimal", "low", "medium", "high"] if ("gemini-3" in short or "gemini-4" in short) else ["off", "low", "medium", "high"]
            return {
                "vendor": "google",
                "vendor_label": "Google",
                "control_type": "levels",
                "levels": levels,
                "extra_probe_levels": [],
                "always_on": False,
            }
        if "2.5" in short or "gemini-3" in short or "gemini-4" in short or "thinking" in short:
            return {
                "vendor": "google",
                "vendor_label": "Google",
                "control_type": "levels",
                "levels": ["low", "medium", "high"],
                "extra_probe_levels": [],
                "always_on": True,
            }
        return {
            "vendor": "google",
            "vendor_label": "Google",
            "control_type": "none",
            "levels": [],
            "extra_probe_levels": [],
            "always_on": False,
        }

    # --- DeepSeek ---
    if short.startswith("deepseek-"):
        if "r1" in short or "reasoner" in short:
            return {
                "vendor": "deepseek",
                "vendor_label": "DeepSeek",
                "control_type": "toggle",
                "levels": ["off", "on"],
                "extra_probe_levels": [],
                "always_on": True,
            }
        if "v4" in short or "v3.2" in short or "v3-2" in short or "think" in short:
            return {
                "vendor": "deepseek",
                "vendor_label": "DeepSeek",
                "control_type": "toggle",
                "levels": ["off", "on"],
                "extra_probe_levels": [],
                "always_on": False,
            }
        return {
            "vendor": "deepseek",
            "vendor_label": "DeepSeek",
            "control_type": "none",
            "levels": [],
            "extra_probe_levels": [],
            "always_on": False,
        }

    # --- Qwen / QwQ ---
    if short.startswith("qwq"):
        return {
            "vendor": "qwen",
            "vendor_label": "Qwen",
            "control_type": "toggle",
            "levels": ["off", "on"],
            "extra_probe_levels": [],
            "always_on": True,
        }
    if short.startswith("qwen3") or short.startswith("qwen4") or short.startswith("qwen-3"):
        return {
            "vendor": "qwen",
            "vendor_label": "Qwen",
            "control_type": "toggle",
            "levels": ["off", "on"],
            "extra_probe_levels": [],
            "always_on": False,
        }

    # --- GLM ---
    if short.startswith("glm-4.5") or short.startswith("glm-4.6") or short.startswith("glm-4.7") or short.startswith("glm-5"):
        return {
            "vendor": "glm",
            "vendor_label": "GLM",
            "control_type": "toggle",
            "levels": ["off", "on"],
            "extra_probe_levels": [],
            "always_on": False,
        }

    # --- xAI Grok ---
    if short.startswith("grok-"):
        if "grok-3-mini" in short or "grok-4" in short or "grok-5" in short:
            return {
                "vendor": "xai",
                "vendor_label": "xAI",
                "control_type": "levels",
                "levels": ["low", "high"],
                "extra_probe_levels": [],
                "always_on": False,
            }
        return {
            "vendor": "xai",
            "vendor_label": "xAI",
            "control_type": "none",
            "levels": [],
            "extra_probe_levels": [],
            "always_on": False,
        }

    # --- Kimi / MiniMax / MiMo ---
    if short.startswith("kimi-k3") or ("kimi" in short and "think" in short) or short.startswith("minimax-m2.7") or short.startswith("minimax-m3") or short.startswith("mimo-v2"):
        return {
            "vendor": "kimi" if short.startswith("kimi") else ("minimax" if short.startswith("minimax") else "other"),
            "vendor_label": "Kimi" if short.startswith("kimi") else ("MiniMax" if short.startswith("minimax") else "通用"),
            "control_type": "toggle",
            "levels": ["off", "on"],
            "extra_probe_levels": [],
            "always_on": False,
        }

    # --- Anthropic 协议下的自定义别名默认支持思考开关与分档 ---
    if fmt == "anthropic":
        return {
            "vendor": "anthropic",
            "vendor_label": "Anthropic",
            "control_type": "levels",
            "levels": ["off", "low", "medium", "high"],
            "extra_probe_levels": [],
            "always_on": False,
        }

    # --- 其它未知模型：保守 3 档，由渠道自动探测裁定 ---
    return {
        "vendor": "other",
        "vendor_label": "通用",
        "control_type": "levels",
        "levels": ["low", "medium", "high"],
        "extra_probe_levels": [],
        "always_on": False,
    }


def sanitize_reasoning_cap_entry(raw: Any) -> Optional[Dict[str, Any]]:
    """清洗单条模型思考能力探测缓存，过滤非法字段与越界值。"""
    if not isinstance(raw, dict):
        return None
    status = str(raw.get("status") or "").strip().lower()
    if status not in _ALLOWED_CAP_STATUSES:
        return None
    mode = str(raw.get("mode") or "").strip().lower()
    if mode not in _ALLOWED_CAP_MODES:
        mode = "rejected" if status == "unsupported" else ("present" if status == "verified" else "fixed")
    ctype = str(raw.get("control_type") or "levels").strip().lower()
    if ctype not in _ALLOWED_CONTROL_TYPES:
        ctype = "levels"
    wire = str(raw.get("wire_style") or "reasoning_effort").strip().lower()
    if wire not in _ALLOWED_WIRE_STYLES:
        wire = "reasoning_effort"

    def _clean_lvl_list(val: Any) -> list[str]:
        if not isinstance(val, list):
            return []
        out_l: list[str] = []
        seen_l: set[str] = set()
        for item in val:
            s = str(item or "").strip().lower()
            if s in _ALLOWED_LEVEL_ITEMS and s not in seen_l:
                seen_l.add(s)
                out_l.append(s)
        return out_l

    sup = _clean_lvl_list(raw.get("supported_levels"))
    rej = _clean_lvl_list(raw.get("rejected_levels"))
    samples_raw = raw.get("samples")
    samples_clean: Dict[str, Dict[str, Any]] = {}
    if isinstance(samples_raw, dict):
        for k, v in list(samples_raw.items())[:8]:
            ks = str(k or "").strip().lower()
            if not ks or not isinstance(v, dict):
                continue
            entry: Dict[str, Any] = {"ok": bool(v.get("ok"))}
            for num_k in ("status_code", "reasoning_tokens", "thinking_chars", "completion_tokens"):
                if v.get(num_k) is not None:
                    try:
                        entry[num_k] = max(0, int(v[num_k]))
                    except (TypeError, ValueError):
                        pass
            if v.get("error"):
                entry["error"] = str(v["error"])[:120]
            samples_clean[ks] = entry

    try:
        probed_at = max(0, int(raw.get("probed_at") or 0))
    except (TypeError, ValueError):
        probed_at = 0

    return {
        "status": status,
        "mode": mode,
        "control_type": ctype,
        "vendor": str(raw.get("vendor") or "other").strip().lower()[:32],
        "supported_levels": sup,
        "rejected_levels": rej,
        "wire_style": wire,
        "summary": str(raw.get("summary") or "").strip()[:180],
        "samples": samples_clean,
        "probed_at": probed_at,
    }


def sanitize_model_reasoning_caps(
    raw: Any,
    limit: int = 200,
    *,
    skip_model_fn: Optional[Callable[[str], bool]] = None,
) -> Dict[str, Dict[str, Any]]:
    """清洗持久化的 `model_reasoning_caps` 映射表。"""
    if not isinstance(raw, dict):
        return {}
    out: Dict[str, Dict[str, Any]] = {}
    for k, v in raw.items():
        mid = str(k or "").strip()[:160]
        if not mid or (skip_model_fn is not None and skip_model_fn(mid)):
            continue
        cleaned = sanitize_reasoning_cap_entry(v)
        if cleaned is not None:
            out[mid] = cleaned
            if len(out) >= limit:
                break
    return out


def lookup_model_reasoning_cap(
    model_id: str,
    caps_map: Optional[Dict[str, Dict[str, Any]]] = None,
) -> Optional[Dict[str, Any]]:
    """按精确 -> 去前缀短名 -> 忽略大小写精确 -> 短名回退查找单模型思考能力缓存。"""
    mid = (model_id or "").strip()
    if not mid or not isinstance(caps_map, dict) or not caps_map:
        return None
    if mid in caps_map and isinstance(caps_map[mid], dict):
        return caps_map[mid]
    short = mid.rsplit("/", 1)[-1]
    if short in caps_map and isinstance(caps_map[short], dict):
        return caps_map[short]
    low_mid = mid.lower()
    low_short = short.lower()
    for k, v in caps_map.items():
        if not isinstance(v, dict):
            continue
        if str(k or "").strip().lower() == low_mid:
            return v
    for k, v in caps_map.items():
        if not isinstance(v, dict):
            continue
        kl = str(k or "").strip().lower()
        if kl == low_short or kl.endswith("/" + low_short):
            return v
    return None


# ==============================================================================
# 多模态视觉识图共享协议层（纯标准库，Mother / PRO / Community 三仓一致）
# ==============================================================================

VISION_IMAGE_EXT_TO_MIME: Dict[str, str] = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}
VISION_ALLOWED_MIMES = frozenset(VISION_IMAGE_EXT_TO_MIME.values())
VISION_DEFAULT_MAX_IMAGE_BYTES = 5 * 1024 * 1024
_DATA_IMAGE_URI_RE = re.compile(
    r"^data:(image/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$",
    re.I,
)
_VISION_UNSUPPORTED_MARKERS: Tuple[str, ...] = (
    "does not support image",
    "do not support image",
    "does not support vision",
    "vision is not supported",
    "not support vision",
    "not support multimodal",
    "multimodal is not supported",
    "image_url is not supported",
    "input_image is not supported",
    "inlinedata is not supported",
    "inline_data is not supported",
    "unknown variant `image_url`",
    "unknown variant 'image_url'",
    "unknown variant `input_image`",
    "unknown variant 'input_image'",
    "only supports text",
    "only support text",
    "image input not supported",
    "images are not supported",
    "不支持图片",
    "不支持图像",
    "不支持识图",
    "不支持多模态",
    "不支持视觉",
)

_LOG_DATA_URI_RE = re.compile(
    r"(data:image/[a-zA-Z0-9.+-]+;base64,)([A-Za-z0-9+/=]{128,})",
    re.IGNORECASE,
)


def sniff_image_mime(raw_bytes: bytes, filename: str = "") -> str:
    """基于魔数头嗅探真实图片 MIME（防止扩展名与实际编码不符触发 Anthropic 400）。"""
    if not raw_bytes or len(raw_bytes) < 8:
        return ""
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if raw_bytes.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if len(raw_bytes) >= 12 and raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP":
        return "image/webp"
    if raw_bytes[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    return ""


def read_image_dimensions(raw_bytes: bytes) -> Tuple[int, int]:
    """纯标准库读取 PNG/JPEG/GIF/WebP 宽高（像素）；无法解析时返回 (0, 0)。"""
    if not raw_bytes or len(raw_bytes) < 16:
        return 0, 0
    try:
        # PNG: IHDR width/height at offset 16..24
        if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n") and len(raw_bytes) >= 24:
            w, h = struct.unpack(">II", raw_bytes[16:24])
            return int(w), int(h)
        # GIF: logical screen width/height at offset 6..10
        if raw_bytes[:6] in (b"GIF87a", b"GIF89a") and len(raw_bytes) >= 10:
            w, h = struct.unpack("<HH", raw_bytes[6:10])
            return int(w), int(h)
        # WebP: VP8X / VP8 / VP8L
        if raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP" and len(raw_bytes) >= 30:
            chunk = raw_bytes[12:16]
            if chunk == b"VP8X" and len(raw_bytes) >= 30:
                w = 1 + int.from_bytes(raw_bytes[24:27], "little")
                h = 1 + int.from_bytes(raw_bytes[27:30], "little")
                return w, h
            if chunk == b"VP8 " and len(raw_bytes) >= 30:
                w = struct.unpack("<H", raw_bytes[26:28])[0] & 0x3FFF
                h = struct.unpack("<H", raw_bytes[28:30])[0] & 0x3FFF
                return int(w), int(h)
            if chunk == b"VP8L" and len(raw_bytes) >= 25:
                bits = struct.unpack("<I", raw_bytes[21:25])[0]
                w = (bits & 0x3FFF) + 1
                h = ((bits >> 14) & 0x3FFF) + 1
                return int(w), int(h)
        # JPEG: scan SOF markers
        if raw_bytes.startswith(b"\xff\xd8"):
            idx = 2
            n = len(raw_bytes)
            while idx + 4 <= n:
                if raw_bytes[idx] != 0xFF:
                    idx += 1
                    continue
                while idx < n and raw_bytes[idx] == 0xFF:
                    idx += 1
                if idx >= n:
                    break
                marker = raw_bytes[idx]
                idx += 1
                if marker in (0xD8, 0xD9, 0x01) or (0xD0 <= marker <= 0xD7):
                    continue
                if idx + 2 > n:
                    break
                seg_len = struct.unpack(">H", raw_bytes[idx : idx + 2])[0]
                if seg_len < 2 or idx + seg_len > n:
                    break
                if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                    if seg_len >= 7:
                        h, w = struct.unpack(">HH", raw_bytes[idx + 3 : idx + 7])
                        return int(w), int(h)
                    break
                idx += seg_len
    except Exception:
        return 0, 0
    return 0, 0


def encode_image_file_to_part(
    path: Path | str,
    *,
    max_bytes: int = VISION_DEFAULT_MAX_IMAGE_BYTES,
    detail: str = "auto",
    name: str = "",
    subpath: str = "",
    url: str = "",
) -> Dict[str, Any]:
    """读取本地图片并校验魔数与大小，编码为三协议通用的标准多模态图片块。"""
    p = Path(path)
    if not p.is_file():
        raise FileNotFoundError(f"图片文件不存在: {p}")
    size = p.stat().st_size
    if size <= 0:
        raise ValueError("图片文件为空")
    if size > max_bytes:
        raise ValueError(f"图片大小超限 ({size} > {max_bytes} 字节)")
    raw = p.read_bytes()
    mime = sniff_image_mime(raw, p.name)
    if mime not in VISION_ALLOWED_MIMES:
        raise ValueError(f"文件内容不是有效的 PNG/JPEG/WebP/GIF 图片: {p.name}")
    w, h = read_image_dimensions(raw)
    b64 = base64.b64encode(raw).decode("ascii")
    eff_detail = str(detail or "auto").strip().lower()
    if eff_detail not in ("auto", "low", "high"):
        eff_detail = "auto"
    return {
        "type": "image",
        "mime": mime,
        "b64": b64,
        "data_uri": f"data:{mime};base64,{b64}",
        "detail": eff_detail,
        "name": str(name or p.name),
        "subpath": str(subpath or ""),
        "url": str(url or ""),
        "size_bytes": len(raw),
        "width": w,
        "height": h,
    }


def _normalize_image_item(item: Any) -> Optional[Dict[str, Any]]:
    """将任意多模态图片项归一为 {mime, b64, data_uri, detail, name}。"""
    if not isinstance(item, dict):
        return None
    detail = str(item.get("detail") or "auto").strip().lower()
    if detail not in ("auto", "low", "high"):
        detail = "auto"
    name = str(item.get("name") or "").strip()

    # 1. 已水合的 canonical dict: {mime, b64, data_uri}
    mime = str(item.get("mime") or item.get("media_type") or "").strip().lower()
    b64 = str(item.get("b64") or item.get("data") or "").strip()
    data_uri = str(item.get("data_uri") or "").strip()

    # 2. Anthropic source dict: {type:"image", source:{type:"base64", media_type, data}}
    src = item.get("source")
    if isinstance(src, dict) and str(src.get("type") or "").lower() == "base64":
        mime = mime or str(src.get("media_type") or "").strip().lower()
        b64 = b64 or str(src.get("data") or "").strip()

    # 3. OpenAI Chat / Responses image_url
    raw_iu = item.get("image_url")
    if isinstance(raw_iu, dict):
        if raw_iu.get("detail"):
            d2 = str(raw_iu.get("detail") or "").strip().lower()
            if d2 in ("auto", "low", "high"):
                detail = d2
        data_uri = data_uri or str(raw_iu.get("url") or "").strip()
    elif isinstance(raw_iu, str) and raw_iu.strip():
        data_uri = data_uri or raw_iu.strip()

    if data_uri and (not mime or not b64):
        m = _DATA_IMAGE_URI_RE.match(data_uri)
        if m:
            mime = mime or m.group(1).lower()
            b64 = b64 or re.sub(r"\s+", "", m.group(2))

    if mime == "image/jpg":
        mime = "image/jpeg"
    if mime and b64:
        if not data_uri:
            data_uri = f"data:{mime};base64,{b64}"
        return {
            "mime": mime,
            "b64": b64,
            "data_uri": data_uri,
            "detail": detail,
            "name": name,
        }
    if data_uri.startswith(("https://", "http://")):
        return {
            "mime": mime or "image/png",
            "b64": "",
            "data_uri": data_uri,
            "detail": detail,
            "name": name,
        }
    return None


def extract_message_text_and_images(msg: Dict[str, Any]) -> Tuple[str, List[Dict[str, Any]]]:
    """从统一消息字典提取 (纯文本, 归一化图片块列表)，兼容 str/list content 及 _hydrated_images/images 字段。"""
    if not isinstance(msg, dict):
        return str(msg or ""), []
    text_parts: List[str] = []
    images: List[Dict[str, Any]] = []
    seen_uris: set[str] = set()

    def _add_img(raw_item: Any) -> None:
        norm = _normalize_image_item(raw_item)
        if norm is None:
            return
        key = norm["data_uri"][:160] + f":{len(norm['data_uri'])}"
        if key not in seen_uris:
            seen_uris.add(key)
            images.append(norm)

    raw_content = msg.get("content")
    if isinstance(raw_content, str):
        if raw_content:
            text_parts.append(raw_content)
    elif isinstance(raw_content, list):
        for blk in raw_content:
            if isinstance(blk, str):
                if blk:
                    text_parts.append(blk)
                continue
            if not isinstance(blk, dict):
                continue
            btype = str(blk.get("type") or "").strip().lower()
            if btype in ("text", "input_text", "output_text"):
                t = str(blk.get("text") or "")
                if t:
                    text_parts.append(t)
            elif btype in ("image_url", "input_image", "image"):
                _add_img(blk)
    elif raw_content is not None:
        text_parts.append(str(raw_content))

    for img_key in ("_hydrated_images", "images"):
        raw_imgs = msg.get(img_key)
        if isinstance(raw_imgs, list):
            for it in raw_imgs:
                _add_img(it)

    return "\n".join(p for p in text_parts if p), images


def build_openai_chat_user_content(msg: Dict[str, Any]) -> Any:
    """构造 OpenAI Chat Completions 用户消息 content（无图返回纯 str，有图返回 text + image_url 数组）。"""
    text, images = extract_message_text_and_images(msg)
    if not images:
        return text
    parts: List[Dict[str, Any]] = []
    eff_text = text.strip() or "请查看并分析附带的图片。"
    parts.append({"type": "text", "text": eff_text})
    for img in images:
        iu: Dict[str, Any] = {"url": img["data_uri"]}
        if img.get("detail") in ("low", "high", "auto"):
            iu["detail"] = img["detail"]
        parts.append({"type": "image_url", "image_url": iu})
    return parts


def build_openai_responses_user_content(msg: Dict[str, Any]) -> List[Dict[str, Any]]:
    """构造 OpenAI Responses API 用户消息 content 数组（input_text + input_image，注意 image_url 为字符串）。"""
    text, images = extract_message_text_and_images(msg)
    parts: List[Dict[str, Any]] = []
    eff_text = text.strip() or ("请查看并分析附带的图片。" if images else "")
    if eff_text:
        parts.append({"type": "input_text", "text": eff_text})
    for img in images:
        item: Dict[str, Any] = {
            "type": "input_image",
            "image_url": img["data_uri"],
        }
        if img.get("detail") in ("low", "high", "auto"):
            item["detail"] = img["detail"]
        parts.append(item)
    return parts or [{"type": "input_text", "text": ""}]


def build_anthropic_user_blocks(msg: Dict[str, Any]) -> List[Dict[str, Any]]:
    """构造 Anthropic /v1/messages 用户消息内容块数组（base64 image 块 + text 块）。"""
    text, images = extract_message_text_and_images(msg)
    blocks: List[Dict[str, Any]] = []
    for img in images:
        if img.get("b64"):
            blocks.append({
                "type": "image",
                "source": {
                    "type": "base64",
                    "media_type": img["mime"],
                    "data": img["b64"],
                },
            })
        elif img.get("data_uri", "").startswith(("https://", "http://")):
            blocks.append({
                "type": "image",
                "source": {
                    "type": "url",
                    "url": img["data_uri"],
                },
            })
    if text.strip():
        blocks.append({"type": "text", "text": text})
    elif blocks:
        blocks.append({"type": "text", "text": "请查看并分析附带的图片。"})
    return blocks


_GEMINI_UNSUPPORTED_SCHEMA_KEYS = frozenset({"additionalProperties", "$schema", "default"})


def strip_schema_for_gemini(schema: Any) -> Any:
    """递归剔除 Gemini REST 严格模式不支持的 JSON Schema 键（保留 type/description/properties/required/items/enum 等）。"""
    if isinstance(schema, dict):
        cleaned: Dict[str, Any] = {}
        for k, v in schema.items():
            if k in _GEMINI_UNSUPPORTED_SCHEMA_KEYS:
                continue
            if k == "properties" and isinstance(v, dict):
                cleaned[k] = {pk: strip_schema_for_gemini(pv) for pk, pv in v.items()}
            else:
                cleaned[k] = strip_schema_for_gemini(v)
        return cleaned
    if isinstance(schema, list):
        return [strip_schema_for_gemini(x) for x in schema]
    return schema


def build_gemini_user_parts(msg: Dict[str, Any]) -> List[Dict[str, Any]]:
    """构造 Google Gemini REST 用户消息 parts 数组（text + inlineData；纯图无文字时自动补默认提示）。"""
    text, images = extract_message_text_and_images(msg)
    parts: List[Dict[str, Any]] = []
    if text.strip():
        parts.append({"text": text})
    elif images:
        parts.append({"text": "请查看并分析附带的图片。"})
    for img in images:
        b64 = str(img.get("b64") or "").strip()
        mime = str(img.get("mime") or "").strip().lower()
        if b64 and mime:
            parts.append({
                "inlineData": {
                    "mimeType": mime,
                    "data": b64,
                }
            })
        elif img.get("data_uri", "").startswith(("https://", "http://")):
            parts.append({
                "fileData": {
                    "mimeType": mime or "image/png",
                    "fileUri": img["data_uri"],
                }
            })
    return parts or [{"text": ""}]


def messages_have_images(messages: List[Dict[str, Any]]) -> bool:
    """快速判断消息列表是否包含可发送的多模态图片。"""
    for m in messages or []:
        if not isinstance(m, dict):
            continue
        _, imgs = extract_message_text_and_images(m)
        if imgs:
            return True
    return False


def strip_images_from_messages(
    messages: List[Dict[str, Any]],
    *,
    fallback_note: str = "当前模型不支持直接识图，已自动降级为纯文本",
) -> List[Dict[str, Any]]:
    """将消息列表中的全部多模态图片降级为清晰纯文本占位说明（供不支持识图的纯文本模型自动重试）。"""
    out: List[Dict[str, Any]] = []
    for m in messages or []:
        if not isinstance(m, dict):
            continue
        text, imgs = extract_message_text_and_images(m)
        copied = {k: v for k, v in m.items() if k not in ("images", "_hydrated_images")}
        if imgs:
            names = [str(im.get("name") or f"image_{idx + 1}").strip() for idx, im in enumerate(imgs)]
            tag = f"[附带 {len(imgs)} 张图片: {', '.join(names)} — {fallback_note}]"
            copied["content"] = f"{text}\n\n{tag}".strip() if text.strip() else tag
        elif isinstance(copied.get("content"), list):
            copied["content"] = text
        out.append(copied)
    return out


def is_vision_unsupported_error(status_code: int, error_text: str) -> bool:
    """判定上游 HTTP 报错是否明确为「当前模型/渠道不支持多模态识图」。"""
    if status_code not in (400, 415, 422):
        return False
    low = str(error_text or "").lower()
    if not low:
        return False
    if any(marker in low for marker in _VISION_UNSUPPORTED_MARKERS):
        return True
    if "expected a string" in low or "must be a string" in low:
        if any(k in low for k in ("tool_calls", "arguments", "function", "tools")):
            return False
        if any(k in low for k in ("content", "image", "array", "messages")):
            return True
    if "unsupported content type" in low or "invalid content type" in low:
        if any(k in low for k in ("header", "application/json", "multipart")):
            return False
        if any(k in low for k in ("image", "block", "content[", "image_url", "input_image", "multimodal")):
            return True
    return False


def redact_base64_images_for_log(obj: Any, *, max_depth: int = 12) -> Any:
    """在记录 LLM 请求日志/trace 前折叠大块 base64 图片负载，避免撑爆 32KB 日志缓冲。"""
    if max_depth <= 0:
        return obj
    if isinstance(obj, str):
        if obj.startswith("data:image/") and ";base64," in obj[:64]:
            head, b64 = obj.split(";base64,", 1)
            return f"{head};base64,[IMAGE_BASE64_OMITTED:{len(b64)}chars]"
        if "data:image/" in obj.lower() and ";base64," in obj.lower():
            return _LOG_DATA_URI_RE.sub(
                lambda m: f"{m.group(1)}[IMAGE_BASE64_OMITTED:{len(m.group(2))}chars]",
                obj,
            )
        return obj
    if isinstance(obj, list):
        return [redact_base64_images_for_log(x, max_depth=max_depth - 1) for x in obj]
    if isinstance(obj, dict):
        if (
            str(obj.get("type") or "").lower() == "base64"
            and isinstance(obj.get("data"), str)
            and len(obj["data"]) > 128
            and str(obj.get("media_type") or "").lower().startswith("image/")
        ):
            return {
                **obj,
                "data": f"[IMAGE_BASE64_OMITTED:{len(obj['data'])}chars]",
            }
        if (
            isinstance(obj.get("data"), str)
            and len(obj["data"]) > 128
            and str(obj.get("mimeType") or obj.get("mime_type") or "").lower().startswith("image/")
        ):
            return {
                k: (
                    f"[IMAGE_BASE64_OMITTED:{len(v)}chars]"
                    if k == "data"
                    else redact_base64_images_for_log(v, max_depth=max_depth - 1)
                )
                for k, v in obj.items()
            }
        if (
            isinstance(obj.get("b64"), str)
            and len(obj["b64"]) > 128
            and (
                str(obj.get("mime") or obj.get("media_type") or "").lower().startswith("image/")
                or str(obj.get("data_uri") or "").lower().startswith("data:image/")
            )
        ):
            return {
                k: (
                    f"[IMAGE_BASE64_OMITTED:{len(v)}chars]"
                    if k == "b64"
                    else redact_base64_images_for_log(v, max_depth=max_depth - 1)
                )
                for k, v in obj.items()
            }
        return {k: redact_base64_images_for_log(v, max_depth=max_depth - 1) for k, v in obj.items()}
    return obj


