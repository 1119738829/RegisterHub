"""纯标准库 HAR 1.2 录制器、前端资源打包器与 CDP records.jsonl 脱敏导出器。

能力边界（零第三方依赖、零私有路径/端口残留，可直接跨版本同步）：
  1. HarBundleRecorder：记录 HTTP 交互并可选绑定 Playwright/Patchright page 监听；
  2. 严格脱敏：自动遮蔽敏感请求/响应头与 JSON/表单敏感字段，且保持合法 JSON 键结构，
     兼容 core/har_gen.py::generate_from_har() 的 API 提炼与信号检测；
  3. 原子落盘：.tmp + fsync + os.replace 写出 network.har 与 manifest.json，
     按需将前端逆向资源（JS/MJS/CJS/MAP/WASM/CSS/HTML）落盘至 web_bundle/，
     严格过滤二进制媒体、强制单文件/总包上限与路径穿越防护；
  4. export_har_from_records：将 deep_capture 的 records.jsonl（支持拆行/合行、重定向链、
     POST body、字典/列表请求头、extra-info 关联头与 bodies/ 外置体）转换为脱敏 HAR 1.2。
"""

from __future__ import annotations

import base64
import hashlib
import inspect
import json
import os
import re
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Iterable, Mapping
from urllib.parse import parse_qsl, unquote, urlencode, urlsplit, urlunsplit

__all__ = [
    "HarBundleRecorder",
    "export_har_from_records",
    "redact_har_headers",
    "redact_har_body",
    "is_bundle_asset",
]

_REDACTED = "[REDACTED]"
_DEFAULT_MAX_ENTRIES = 5000
_DEFAULT_MAX_HAR_BODY_BYTES = 2 * 1024 * 1024
_DEFAULT_MAX_BUNDLE_FILE_BYTES = 2 * 1024 * 1024
_DEFAULT_MAX_BUNDLE_TOTAL_BYTES = 12 * 1024 * 1024
_MAX_EXTERNAL_BODY_BYTES = 16 * 1024 * 1024

_SENSITIVE_HEADERS = frozenset({
    "authorization",
    "cookie",
    "set-cookie",
    "x-api-key",
    "x-goog-api-key",
    "api-key",
    "x-auth-token",
    "proxy-authorization",
})

_AUTH_SCHEME_HEADERS = frozenset({
    "authorization",
    "proxy-authorization",
})

_URL_QUERY_HEADERS = frozenset({
    "location",
    "referer",
    "content-location",
})

_AUTH_SCHEME_RE = re.compile(r"^(Bearer|Basic|Digest|Token)\s+(.+)$", re.IGNORECASE)

_SENSITIVE_BODY_KEYS = frozenset({
    "password",
    "passwd",
    "pwd",
    "secret",
    "token",
    "access_token",
    "refresh_token",
    "api_key",
    "apikey",
    "client_secret",
})

_SENSITIVE_QUERY_KEYS = _SENSITIVE_BODY_KEYS | frozenset({
    "key",
    "id_token",
    "auth",
    "auth_token",
})

_CAMEL_BOUNDARY_RE = re.compile(r"([a-z0-9])([A-Z])")

_JSON_SECRET_FALLBACK_RE = re.compile(
    r'("(?:password|passwd|pwd|secret|token|access_token|accessToken|'
    r'refresh_token|refreshToken|api_key|apiKey|apikey|client_secret|clientSecret)"'
    r'\s*:\s*")([^"\\]*(?:\\.[^"\\]*)*)(")',
    re.IGNORECASE,
)

_SKIP_MEDIA_MIME_PREFIXES = ("image/", "video/", "audio/", "font/")
_SKIP_MEDIA_MIME_SUBSTRINGS = (
    "application/font-",
    "application/x-font-",
    "application/vnd.ms-fontobject",
    "application/pdf",
    "application/zip",
    "application/gzip",
)
_SKIP_MEDIA_EXTS = frozenset({
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico", ".bmp", ".avif", ".tif", ".tiff",
    ".mp4", ".webm", ".mov", ".avi", ".mkv", ".flv", ".m4v", ".m3u8",
    ".mp3", ".wav", ".ogg", ".flac", ".aac", ".m4a", ".opus",
    ".woff", ".woff2", ".ttf", ".otf", ".eot",
    ".pdf", ".zip", ".gz", ".tar", ".7z", ".rar",
})

_BUNDLE_EXTS = frozenset({
    ".js", ".mjs", ".cjs", ".map", ".wasm", ".css", ".html", ".htm",
})

_BUNDLE_MIMES = frozenset({
    "application/javascript",
    "application/x-javascript",
    "text/javascript",
    "application/ecmascript",
    "text/ecmascript",
    "application/wasm",
    "text/css",
    "text/html",
    "application/xhtml+xml",
})

_MIME_DEFAULT_EXT = {
    "application/javascript": ".js",
    "application/x-javascript": ".js",
    "text/javascript": ".js",
    "application/ecmascript": ".js",
    "text/ecmascript": ".js",
    "application/wasm": ".wasm",
    "text/css": ".css",
    "text/html": ".html",
    "application/xhtml+xml": ".html",
}

_TEXT_MIME_HINTS = (
    "json",
    "text/",
    "javascript",
    "ecmascript",
    "xml",
    "html",
    "urlencoded",
    "graphql",
    "css",
    "csv",
)

_WINDOWS_RESERVED_NAMES = frozenset({
    "con", "prn", "aux", "nul",
    *(f"com{i}" for i in range(1, 10)),
    *(f"lpt{i}" for i in range(1, 10)),
})


def _format_iso_datetime(value: str | float | int | None = None) -> str:
    if isinstance(value, str) and value.strip():
        return value.strip()
    if isinstance(value, (int, float)):
        try:
            dt = datetime.fromtimestamp(float(value), tz=timezone.utc)
            return dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")
        except (OSError, OverflowError, ValueError):
            pass
    return datetime.now(tz=timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _clean_mime(mime_type: str) -> str:
    return (mime_type or "").split(";", 1)[0].strip().lower()


def _is_text_mime(mime_type: str) -> bool:
    low = _clean_mime(mime_type)
    if not low:
        return True
    if low == "application/wasm" or low.startswith(_SKIP_MEDIA_MIME_PREFIXES):
        return False
    return any(hint in low for hint in _TEXT_MIME_HINTS)


def _normalize_key(key: str) -> str:
    return _CAMEL_BOUNDARY_RE.sub(r"\1_\2", key).replace("-", "_").lower()


def _normalize_raw_headers(headers: Mapping[str, Any] | Iterable[Any] | None) -> list[tuple[str, str]]:
    if headers is None:
        return []
    pairs: list[tuple[str, str]] = []
    if isinstance(headers, Mapping):
        items = list(headers.items())
        for k, v in items:
            if k is None or v is None:
                continue
            name = str(k).strip()
            if not name:
                continue
            if isinstance(v, (list, tuple)):
                for item in v:
                    if item is not None:
                        pairs.append((name, str(item)))
            else:
                val = str(v)
                if name.lower() == "set-cookie" and "\n" in val:
                    for part in val.splitlines():
                        if part:
                            pairs.append((name, part))
                else:
                    pairs.append((name, val))
        return pairs

    for item in headers:
        if isinstance(item, Mapping):
            name = str(item.get("name") or "").strip()
            val_raw = item.get("value")
            if not name or val_raw is None:
                continue
            val = str(val_raw)
            if name.lower() == "set-cookie" and "\n" in val:
                for part in val.splitlines():
                    if part:
                        pairs.append((name, part))
            else:
                pairs.append((name, val))
        elif isinstance(item, (tuple, list)) and len(item) == 2:
            name = str(item[0] or "").strip()
            if not name or item[1] is None:
                continue
            pairs.append((name, str(item[1])))
    return pairs


def _redact_url_query_counted(raw_url: str) -> tuple[str, list[dict[str, str]], int]:
    sp = urlsplit(raw_url)
    raw_q = parse_qsl(sp.query, keep_blank_values=True)
    query_list: list[dict[str, str]] = []
    redacted_q_pairs: list[tuple[str, str]] = []
    redacts = 0
    for qk, qv in raw_q:
        norm_qk = _CAMEL_BOUNDARY_RE.sub(r"\1_\2", qk).lower().replace("-", "_")
        if qv and qv != _REDACTED and (norm_qk in _SENSITIVE_QUERY_KEYS or qk.lower() in _SENSITIVE_QUERY_KEYS):
            query_list.append({"name": qk, "value": _REDACTED})
            redacted_q_pairs.append((qk, _REDACTED))
            redacts += 1
        else:
            query_list.append({"name": qk, "value": qv})
            redacted_q_pairs.append((qk, qv))
    safe_url = (
        urlunsplit((sp.scheme, sp.netloc, sp.path, urlencode(redacted_q_pairs, doseq=True), sp.fragment))
        if redacts > 0
        else raw_url
    )
    return safe_url, query_list, redacts


def _redact_har_headers_counted(
    headers: Mapping[str, Any] | Iterable[Any] | None,
) -> tuple[list[dict[str, str]], int]:
    redacted: list[dict[str, str]] = []
    count = 0
    for name, val in _normalize_raw_headers(headers):
        low = name.lower()
        if low in _SENSITIVE_HEADERS:
            stripped = val.strip()
            if not stripped:
                redacted.append({"name": name, "value": ""})
                continue
            if low in _AUTH_SCHEME_HEADERS:
                match = _AUTH_SCHEME_RE.match(stripped)
                if match:
                    scheme, cred = match.group(1), match.group(2).strip()
                    if cred == _REDACTED:
                        redacted.append({"name": name, "value": f"{scheme} {_REDACTED}"})
                    else:
                        redacted.append({"name": name, "value": f"{scheme} {_REDACTED}"})
                        count += 1
                    continue
            if stripped == _REDACTED:
                redacted.append({"name": name, "value": _REDACTED})
            else:
                redacted.append({"name": name, "value": _REDACTED})
                count += 1
        elif low in _URL_QUERY_HEADERS and "?" in val:
            safe_val, _, q_redacts = _redact_url_query_counted(val)
            redacted.append({"name": name, "value": safe_val})
            count += q_redacts
        else:
            redacted.append({"name": name, "value": val})
    return redacted, count


def redact_har_headers(
    headers: Mapping[str, Any] | Iterable[Any] | None,
) -> list[dict[str, str]]:
    """标准化请求/响应头为 HAR 1.2 格式并自动遮蔽敏感鉴权与 Cookie 头。"""
    redacted, _ = _redact_har_headers_counted(headers)
    return redacted


def _redact_json_value(obj: Any) -> tuple[Any, int]:
    if isinstance(obj, dict):
        out: dict[str, Any] = {}
        count = 0
        for k, v in obj.items():
            key_str = str(k)
            if _normalize_key(key_str) in _SENSITIVE_BODY_KEYS:
                if isinstance(v, dict):
                    nested, n_cnt = _redact_json_value(v)
                    out[key_str] = nested
                    count += n_cnt
                elif isinstance(v, list):
                    new_list: list[Any] = []
                    for elem in v:
                        if isinstance(elem, (dict, list)):
                            nested, n_cnt = _redact_json_value(elem)
                            new_list.append(nested)
                            count += n_cnt
                        elif elem is None or elem == "" or elem == _REDACTED:
                            new_list.append(elem)
                        else:
                            new_list.append(_REDACTED)
                            count += 1
                    out[key_str] = new_list
                elif v is None or v == "" or v == _REDACTED:
                    out[key_str] = v
                else:
                    out[key_str] = _REDACTED
                    count += 1
            else:
                nested, n_cnt = _redact_json_value(v)
                out[key_str] = nested
                count += n_cnt
        return out, count
    if isinstance(obj, list):
        out_list: list[Any] = []
        count = 0
        for elem in obj:
            nested, n_cnt = _redact_json_value(elem)
            out_list.append(nested)
            count += n_cnt
        return out_list, count
    return obj, 0


def _redact_har_body_counted(body: str | bytes | None, mime_type: str = "") -> tuple[str, int]:
    if body is None:
        return "", 0
    text = body.decode("utf-8", errors="replace") if isinstance(body, bytes) else str(body)
    if not text:
        return "", 0

    clean_ct = _clean_mime(mime_type)
    if any(t in clean_ct for t in ("javascript", "ecmascript", "html", "css", "xml")):
        return text, 0

    stripped = text.strip()

    # 1. JSON 请求/响应体（优先结构化解析，保留合法 JSON 与键名）
    looks_json = (
        "json" in clean_ct
        or (len(stripped) >= 2 and stripped[0] in ("{", "[") and stripped[-1] in ("}", "]"))
        or (not clean_ct and stripped.startswith("{") and ":" in stripped)
    )
    if looks_json:
        try:
            parsed = json.loads(text)
        except Exception:
            if "json" not in clean_ct and not (not clean_ct and stripped.startswith("{")):
                return text, 0
            # 截断或不完整 JSON 兜底：按正则遮蔽敏感键值
            fallback_count = 0

            def _repl(m: re.Match[str]) -> str:
                nonlocal fallback_count
                val = m.group(2)
                if not val or val == _REDACTED:
                    return m.group(0)
                fallback_count += 1
                return f"{m.group(1)}{_REDACTED}{m.group(3)}"

            masked = _JSON_SECRET_FALLBACK_RE.sub(_repl, text)
            return masked, fallback_count

        if isinstance(parsed, (dict, list)):
            redacted_obj, cnt = _redact_json_value(parsed)
            if cnt == 0:
                return text, 0
            return json.dumps(redacted_obj, ensure_ascii=False), cnt
        return text, 0

    # 2. application/x-www-form-urlencoded 表单体
    if "x-www-form-urlencoded" in clean_ct:
        pairs = parse_qsl(text, keep_blank_values=True)
        if not pairs:
            return text, 0
        out_pairs: list[tuple[str, str]] = []
        cnt = 0
        for k, v in pairs:
            if _normalize_key(k) in _SENSITIVE_BODY_KEYS and v and v != _REDACTED:
                out_pairs.append((k, _REDACTED))
                cnt += 1
            else:
                out_pairs.append((k, v))
        if cnt == 0:
            return text, 0
        return urlencode(out_pairs), cnt

    return text, 0


def redact_har_body(body: str | bytes | None, mime_type: str = "") -> str:
    """对 JSON 或表单请求/响应体执行敏感字段脱敏，保留合法结构与键名。"""
    redacted, _ = _redact_har_body_counted(body, mime_type)
    return redacted


def is_bundle_asset(url: str, mime_type: str = "") -> bool:
    """判断资源是否值得归档至 web_bundle/（保留前端逆向资源，跳过图片/音视频/字体等二进制媒体）。"""
    clean_url = (url or "").strip()
    if not clean_url:
        return False
    sp = urlsplit(clean_url)
    if sp.scheme and sp.scheme.lower() not in ("http", "https"):
        return False

    mime = _clean_mime(mime_type)
    if mime:
        if mime.startswith(_SKIP_MEDIA_MIME_PREFIXES):
            return False
        if any(sub in mime for sub in _SKIP_MEDIA_MIME_SUBSTRINGS):
            return False

    path_low = unquote(sp.path or "").lower()
    ext = Path(path_low).suffix
    if ext in _SKIP_MEDIA_EXTS:
        return False

    if ext in _BUNDLE_EXTS:
        return True
    if mime in _BUNDLE_MIMES:
        return True
    return False


def _sanitize_segment(seg: str, *, max_len: int = 80) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._-]", "_", seg).strip(" .")
    if not cleaned or cleaned in (".", ".."):
        return "_item"
    stem = cleaned.split(".", 1)[0].lower()
    if stem in _WINDOWS_RESERVED_NAMES:
        cleaned = f"_{cleaned}"
    if len(cleaned) > max_len:
        suffix = Path(cleaned).suffix
        if suffix and len(suffix) <= 12:
            cleaned = cleaned[: max_len - len(suffix)] + suffix
        else:
            cleaned = cleaned[:max_len]
    return cleaned


def _safe_bundle_rel_path(url: str, mime_type: str = "") -> Path | None:
    """将资源 URL 映射为 web_bundle/ 下的安全相对路径；发现路径穿越或非法路径直接拒绝返回 None。"""
    raw_url = (url or "").strip()
    if not raw_url or "\x00" in raw_url:
        return None

    sp = urlsplit(raw_url)
    if sp.scheme and sp.scheme.lower() not in ("http", "https"):
        return None

    # 多轮 URL 解码，拦截 %2e%2e / %252e%252e 与反斜杠穿越
    decoded_path = sp.path or ""
    for _ in range(3):
        nxt = unquote(decoded_path)
        if nxt == decoded_path:
            break
        decoded_path = nxt

    if "\x00" in decoded_path:
        return None

    norm_path = decoded_path.replace("\\", "/")
    raw_segments = [p for p in norm_path.split("/") if p != ""]
    for seg in raw_segments:
        if seg == ".." or seg.strip() == "..":
            return None
        if len(seg) >= 2 and seg[1] == ":" and seg[0].isalpha():
            return None

    raw_host = sp.hostname or ""
    decoded_host = unquote(raw_host)
    if any(bad in decoded_host for bad in ("..", "/", "\\", "\x00", ":")):
        return None
    host_dir = _sanitize_segment(decoded_host.lower(), max_len=64) if decoded_host else "_local"

    mime = _clean_mime(mime_type)
    default_ext = _MIME_DEFAULT_EXT.get(mime, ".bin")

    safe_parts = [_sanitize_segment(seg) for seg in raw_segments if seg != "."]
    if not safe_parts or norm_path.endswith("/"):
        safe_parts.append(f"index{default_ext}")
    else:
        last_ext = Path(safe_parts[-1].lower()).suffix
        if last_ext not in _BUNDLE_EXTS and default_ext != ".bin":
            safe_parts[-1] = _sanitize_segment(f"{safe_parts[-1]}{default_ext}")

    rel = Path(host_dir, *safe_parts)
    if len(rel.as_posix()) > 160:
        path_hash = hashlib.sha256(raw_url.encode("utf-8", errors="replace")).hexdigest()[:12]
        rel = Path(host_dir, "_long", f"{path_hash}_{safe_parts[-1]}")

    if rel.is_absolute() or ".." in rel.parts:
        return None
    return rel


def _find_header(headers: list[dict[str, str]], target_lower: str) -> str:
    for item in headers:
        if item.get("name", "").lower() == target_lower:
            return item.get("value", "")
    return ""


def _atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    try:
        with open(tmp, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except Exception:
        try:
            if tmp.exists():
                tmp.unlink()
        except OSError:
            pass
        raise


def _truncate_utf8(text: str, max_bytes: int) -> str:
    raw = text.encode("utf-8", errors="replace")
    if len(raw) <= max_bytes:
        return text
    return raw[:max_bytes].decode("utf-8", errors="ignore")


class HarBundleRecorder:
    """标准 HAR 1.2 录制与脱敏打包引擎（纯标准库，线程安全）。"""

    def __init__(
        self,
        capture_id: str = "",
        *,
        creator_name: str = "RegisterHub HAR Recorder",
        creator_version: str = "1.0.0",
        max_entries: int = _DEFAULT_MAX_ENTRIES,
        max_har_body_bytes: int = _DEFAULT_MAX_HAR_BODY_BYTES,
        max_bundle_file_bytes: int = _DEFAULT_MAX_BUNDLE_FILE_BYTES,
        max_bundle_total_bytes: int = _DEFAULT_MAX_BUNDLE_TOTAL_BYTES,
    ) -> None:
        raw_id = (capture_id or "").strip() or f"har_{int(time.time())}"
        self.capture_id = re.sub(r"[^a-zA-Z0-9._-]", "_", raw_id)
        self._creator_name = creator_name
        self._creator_version = creator_version
        self._max_entries = max(1, int(max_entries))
        self._max_har_body_bytes = max(1024, int(max_har_body_bytes))
        self._max_bundle_file_bytes = max(1, int(max_bundle_file_bytes))
        self._max_bundle_total_bytes = max(1, int(max_bundle_total_bytes))

        self._started_at = time.time()
        self._lock = threading.Lock()
        self._entries: list[dict[str, Any]] = []
        self._domains: set[str] = set()
        self._redacted_count = 0
        self._req_start: dict[int, float] = {}
        self._bundle_candidates: list[dict[str, Any]] = []
        self._bundle_buffered_bytes = 0
        self._bundle_skipped_media = 0

    def record_exchange(
        self,
        method: str,
        url: str,
        *,
        status: int = 0,
        status_text: str = "",
        request_headers: Mapping[str, Any] | Iterable[Any] | None = None,
        request_body: str | bytes | None = None,
        response_headers: Mapping[str, Any] | Iterable[Any] | None = None,
        response_body: str | bytes | None = None,
        mime_type: str = "",
        duration_ms: float = 0.0,
        started_at: str | float | int | None = None,
        redirect_url: str = "",
        http_version: str = "HTTP/1.1",
        response_body_base64: bool = False,
    ) -> dict[str, Any] | None:
        """记录一条 HTTP 请求/响应交互，自动执行敏感头与请求/响应体脱敏。"""
        clean_url = str(url or "").strip()
        if not clean_url:
            return None
        clean_method = str(method or "GET").strip().upper() or "GET"
        try:
            status_int = int(status or 0)
        except (TypeError, ValueError):
            status_int = 0
        try:
            elapsed_ms = max(0.0, round(float(duration_ms or 0.0), 2))
        except (TypeError, ValueError):
            elapsed_ms = 0.0
        started_dt = _format_iso_datetime(started_at)

        req_hdrs, req_hdr_redacts = _redact_har_headers_counted(request_headers)
        resp_hdrs, resp_hdr_redacts = _redact_har_headers_counted(response_headers)

        req_ct = _find_header(req_hdrs, "content-type")
        resp_ct = str(mime_type or "").strip() or _find_header(resp_hdrs, "content-type")
        eff_redirect = str(redirect_url or "").strip() or _find_header(resp_hdrs, "location")

        post_data: dict[str, Any] | None = None
        req_body_size = 0
        req_body_redacts = 0
        if request_body is not None and request_body != "" and request_body != b"":
            req_text, req_body_redacts = _redact_har_body_counted(request_body, req_ct)
            req_text = _truncate_utf8(req_text, self._max_har_body_bytes)
            req_body_size = len(req_text.encode("utf-8", errors="replace"))
            post_data = {
                "mimeType": req_ct or "application/octet-stream",
                "text": req_text,
            }

        raw_resp_bytes = b""
        resp_body_redacts = 0
        content: dict[str, Any] = {
            "size": 0,
            "mimeType": resp_ct,
        }
        if response_body is not None and response_body != "" and response_body != b"":
            if response_body_base64 and isinstance(response_body, str):
                try:
                    raw_resp_bytes = base64.b64decode(response_body, validate=False)
                except Exception:
                    raw_resp_bytes = response_body.encode("utf-8", errors="replace")
                if _is_text_mime(resp_ct):
                    decoded = raw_resp_bytes.decode("utf-8", errors="replace")
                    redacted_text, resp_body_redacts = _redact_har_body_counted(decoded, resp_ct)
                    content["text"] = _truncate_utf8(redacted_text, self._max_har_body_bytes)
                elif len(raw_resp_bytes) <= self._max_har_body_bytes:
                    content["text"] = base64.b64encode(raw_resp_bytes).decode("ascii")
                    content["encoding"] = "base64"
            elif isinstance(response_body, bytes):
                raw_resp_bytes = response_body
                if _is_text_mime(resp_ct):
                    decoded = raw_resp_bytes.decode("utf-8", errors="replace")
                    redacted_text, resp_body_redacts = _redact_har_body_counted(decoded, resp_ct)
                    content["text"] = _truncate_utf8(redacted_text, self._max_har_body_bytes)
                elif len(raw_resp_bytes) <= self._max_har_body_bytes:
                    content["text"] = base64.b64encode(raw_resp_bytes).decode("ascii")
                    content["encoding"] = "base64"
            else:
                resp_str = str(response_body)
                raw_resp_bytes = resp_str.encode("utf-8", errors="replace")
                redacted_text, resp_body_redacts = _redact_har_body_counted(resp_str, resp_ct)
                content["text"] = _truncate_utf8(redacted_text, self._max_har_body_bytes)
            content["size"] = len(raw_resp_bytes)

        sp = urlsplit(clean_url)
        safe_url, query_list, url_redacts = _redact_url_query_counted(clean_url)
        safe_redirect = eff_redirect
        if eff_redirect and "?" in eff_redirect:
            safe_redirect, _, rq_red = _redact_url_query_counted(eff_redirect)
            url_redacts += rq_red

        har_req: dict[str, Any] = {
            "method": clean_method,
            "url": safe_url,
            "httpVersion": http_version or "HTTP/1.1",
            "cookies": [],
            "headers": req_hdrs,
            "queryString": query_list,
            "headersSize": -1,
            "bodySize": req_body_size,
        }
        if post_data is not None:
            har_req["postData"] = post_data

        entry: dict[str, Any] = {
            "startedDateTime": started_dt,
            "time": elapsed_ms,
            "request": har_req,
            "response": {
                "status": status_int,
                "statusText": str(status_text or ""),
                "httpVersion": http_version or "HTTP/1.1",
                "cookies": [],
                "headers": resp_hdrs,
                "content": content,
                "redirectURL": safe_redirect,
                "headersSize": -1,
                "bodySize": len(raw_resp_bytes),
            },
            "cache": {},
            "timings": {"send": 0, "wait": elapsed_ms, "receive": 0},
        }

        total_redacts = req_hdr_redacts + resp_hdr_redacts + req_body_redacts + resp_body_redacts + url_redacts

        with self._lock:
            self._redacted_count += total_redacts
            if sp.hostname:
                self._domains.add(sp.hostname.lower())
            if len(self._entries) < self._max_entries:
                self._entries.append(entry)

            if raw_resp_bytes and 200 <= status_int < 300:
                if is_bundle_asset(clean_url, resp_ct):
                    size_bytes = len(raw_resp_bytes)
                    if _safe_bundle_rel_path(clean_url, resp_ct) is None:
                        self._bundle_candidates.append({
                            "url": clean_url,
                            "mime_type": resp_ct,
                            "size_bytes": size_bytes,
                            "data": None,
                            "unsafe_path": True,
                        })
                    elif size_bytes > self._max_bundle_file_bytes:
                        self._bundle_candidates.append({
                            "url": clean_url,
                            "mime_type": resp_ct,
                            "size_bytes": size_bytes,
                            "data": None,
                            "oversize": True,
                        })
                    elif self._bundle_buffered_bytes + size_bytes <= self._max_bundle_total_bytes * 2:
                        self._bundle_buffered_bytes += size_bytes
                        self._bundle_candidates.append({
                            "url": clean_url,
                            "mime_type": resp_ct,
                            "size_bytes": size_bytes,
                            "data": raw_resp_bytes,
                            "oversize": False,
                        })
                    else:
                        self._bundle_candidates.append({
                            "url": clean_url,
                            "mime_type": resp_ct,
                            "size_bytes": size_bytes,
                            "data": None,
                            "oversize": False,
                            "budget_capped": True,
                        })
                else:
                    mime_low = _clean_mime(resp_ct)
                    ext = Path(unquote(sp.path or "").lower()).suffix
                    if (
                        mime_low.startswith(_SKIP_MEDIA_MIME_PREFIXES)
                        or any(sub in mime_low for sub in _SKIP_MEDIA_MIME_SUBSTRINGS)
                        or ext in _SKIP_MEDIA_EXTS
                    ):
                        self._bundle_skipped_media += 1

        return entry

    def attach_to_page(self, page: Any) -> Callable[[], None]:
        """将录制器绑定到 Playwright/Patchright 同步 Page 或 BrowserContext，返回解绑回调。"""
        on_fn = getattr(page, "on", None)
        if not callable(on_fn):
            raise TypeError("page 对象缺少可调用的 .on(event, handler) 方法")

        def _read_mapping_attr(obj: Any, attr: str) -> dict[str, Any]:
            try:
                val = getattr(obj, attr, None)
                if callable(val) and not inspect.iscoroutinefunction(val):
                    val = val()
                return dict(val) if isinstance(val, Mapping) else {}
            except Exception:
                return {}

        def _on_request(req: Any) -> None:
            now = time.time()
            with self._lock:
                if len(self._req_start) > 2048:
                    self._req_start.clear()
                self._req_start[id(req)] = now

        def _on_response(resp: Any) -> None:
            try:
                req = getattr(resp, "request", None)
                now = time.time()
                with self._lock:
                    t_start = self._req_start.pop(id(req), now) if req is not None else now
                elapsed_ms = max(0.0, round((now - t_start) * 1000.0, 2))

                req_method = str(getattr(req, "method", "GET") or "GET") if req is not None else "GET"
                req_url = str(getattr(req, "url", "") or getattr(resp, "url", "") or "")
                req_headers = (
                    (_read_mapping_attr(req, "all_headers") or _read_mapping_attr(req, "headers"))
                    if req is not None
                    else {}
                )
                resp_headers = _read_mapping_attr(resp, "all_headers") or _read_mapping_attr(resp, "headers")
                status = int(getattr(resp, "status", 0) or 0)
                status_text = str(getattr(resp, "status_text", "") or "")
                content_type = ""
                for k, v in resp_headers.items():
                    if str(k).lower() == "content-type":
                        content_type = str(v)
                        break

                req_body: str | bytes | None = None
                if req is not None:
                    try:
                        req_body = getattr(req, "post_data", None)
                    except Exception:
                        try:
                            req_body = getattr(req, "post_data_buffer", None)
                        except Exception:
                            req_body = None

                resp_body: bytes | None = None
                mime_low = _clean_mime(content_type)
                is_media = mime_low.startswith(_SKIP_MEDIA_MIME_PREFIXES)
                if status not in (204, 301, 302, 303, 304, 307, 308) and not is_media:
                    body_fn = getattr(resp, "body", None)
                    if callable(body_fn) and not inspect.iscoroutinefunction(body_fn):
                        try:
                            raw = body_fn()
                            if isinstance(raw, (bytes, bytearray)):
                                resp_body = bytes(raw)
                            elif isinstance(raw, str):
                                resp_body = raw.encode("utf-8", errors="replace")
                        except Exception:
                            resp_body = None

                self.record_exchange(
                    method=req_method,
                    url=req_url,
                    status=status,
                    status_text=status_text,
                    request_headers=req_headers,
                    request_body=req_body,
                    response_headers=resp_headers,
                    response_body=resp_body,
                    mime_type=content_type,
                    duration_ms=elapsed_ms,
                    started_at=t_start,
                )
            except Exception:
                return

        on_fn("request", _on_request)
        on_fn("response", _on_response)

        def _detach() -> None:
            rm_fn = getattr(page, "remove_listener", None)
            if not callable(rm_fn):
                return
            for ev, cb in (("request", _on_request), ("response", _on_response)):
                try:
                    rm_fn(ev, cb)
                except Exception:
                    pass

        return _detach

    def build_har_dict(self) -> dict[str, Any]:
        """构建标准 HAR 1.2 字典结构（完全兼容 core/har_gen.py::generate_from_har）。"""
        with self._lock:
            entries_copy = list(self._entries)
        return {
            "log": {
                "version": "1.2",
                "creator": {
                    "name": self._creator_name,
                    "version": self._creator_version,
                },
                "pages": [
                    {
                        "startedDateTime": _format_iso_datetime(self._started_at),
                        "id": "page_1",
                        "title": self.capture_id,
                        "pageTimings": {"onContentLoad": -1, "onLoad": -1},
                    }
                ],
                "entries": entries_copy,
            }
        }

    def save_artifacts(self, out_dir: str | Path, *, save_bundle: bool = False) -> dict[str, Any]:
        """原子写出 network.har 与 manifest.json，按需落盘受限且防穿越的 web_bundle/。"""
        target_dir = Path(out_dir).resolve()
        target_dir.mkdir(parents=True, exist_ok=True)

        har_doc = self.build_har_dict()
        har_path = target_dir / "network.har"
        _atomic_write_bytes(
            har_path,
            (json.dumps(har_doc, ensure_ascii=False, indent=2) + "\n").encode("utf-8"),
        )

        with self._lock:
            entry_count = len(self._entries)
            redacted_count = self._redacted_count
            domains = sorted(self._domains)
            candidates = list(self._bundle_candidates)
            skipped_media = self._bundle_skipped_media

        bundle_dir = (target_dir / "web_bundle").resolve()
        bundle_assets: list[dict[str, Any]] = []
        bundle_total_bytes = 0
        skipped_oversize = 0
        skipped_total_limit = 0
        skipped_unsafe = 0

        if save_bundle:
            bundle_dir.mkdir(parents=True, exist_ok=True)
            seen_rel_sha: dict[str, str] = {}

            for cand in candidates:
                c_url = str(cand["url"])
                c_mime = str(cand["mime_type"])
                if cand.get("unsafe_path"):
                    skipped_unsafe += 1
                    continue
                rel_path = _safe_bundle_rel_path(c_url, c_mime)
                if rel_path is None:
                    skipped_unsafe += 1
                    continue

                data = cand.get("data")
                size_bytes = int(cand.get("size_bytes") or 0)
                if cand.get("oversize") or size_bytes > self._max_bundle_file_bytes:
                    skipped_oversize += 1
                    continue
                if cand.get("budget_capped") or data is None:
                    skipped_total_limit += 1
                    continue

                sha256 = hashlib.sha256(data).hexdigest()
                rel_key = rel_path.as_posix().lower()
                if rel_key in seen_rel_sha:
                    if seen_rel_sha[rel_key] == sha256:
                        continue
                    stem = rel_path.stem
                    suffix = rel_path.suffix
                    rel_path = rel_path.with_name(f"{stem}_{sha256[:8]}{suffix}")
                    rel_key = rel_path.as_posix().lower()

                if bundle_total_bytes + len(data) > self._max_bundle_total_bytes:
                    skipped_total_limit += 1
                    continue

                dest = (bundle_dir / rel_path).resolve()
                if dest == bundle_dir or not dest.is_relative_to(bundle_dir):
                    skipped_unsafe += 1
                    continue
                if dest.exists() and dest.is_dir():
                    dest = (bundle_dir / rel_path.with_name(f"{rel_path.name}_{sha256[:8]}")).resolve()
                    if dest == bundle_dir or not dest.is_relative_to(bundle_dir):
                        skipped_unsafe += 1
                        continue
                # 防止祖先路径被同名文件占坑
                parent_conflict = False
                for ancestor in dest.parents:
                    if ancestor == bundle_dir:
                        break
                    if ancestor.exists() and ancestor.is_file():
                        parent_conflict = True
                        break
                if parent_conflict:
                    dest = (bundle_dir / "_flat" / f"{sha256[:12]}_{rel_path.name}").resolve()
                    if dest == bundle_dir or not dest.is_relative_to(bundle_dir):
                        skipped_unsafe += 1
                        continue

                _atomic_write_bytes(dest, data)
                seen_rel_sha[rel_key] = sha256
                bundle_total_bytes += len(data)
                bundle_assets.append({
                    "relative_path": dest.relative_to(bundle_dir).as_posix(),
                    "url": c_url,
                    "mime_type": c_mime,
                    "size_bytes": len(data),
                    "sha256": sha256,
                })

        manifest_path = target_dir / "manifest.json"
        manifest: dict[str, Any] = {
            "capture_id": self.capture_id,
            "created_at": _format_iso_datetime(None),
            "har_path": str(har_path),
            "manifest_path": str(manifest_path),
            "entry_count": entry_count,
            "redacted_count": redacted_count,
            "domains": domains,
            "bundle_saved": bool(save_bundle),
            "bundle_dir": str(bundle_dir) if save_bundle else "",
            "bundle_asset_count": len(bundle_assets),
            "bundle_total_bytes": bundle_total_bytes,
            "bundle_limits": {
                "max_file_bytes": self._max_bundle_file_bytes,
                "max_total_bytes": self._max_bundle_total_bytes,
            },
            "bundle_skipped": {
                "media": skipped_media,
                "oversize": skipped_oversize,
                "total_limit": skipped_total_limit,
                "unsafe_path": skipped_unsafe,
            },
            "assets": bundle_assets,
        }
        _atomic_write_bytes(
            manifest_path,
            (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8"),
        )
        return manifest


def _read_jsonl_rows(path: Path) -> list[dict[str, Any]]:
    if not path.is_file():
        return []
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8", errors="replace") as f:
        for line in f:
            ln = line.strip()
            if not ln:
                continue
            try:
                obj = json.loads(ln)
            except Exception:
                continue
            if isinstance(obj, dict):
                rows.append(obj)
    return rows


def _merge_header_collections(
    base: Mapping[str, Any] | Iterable[Any] | None,
    extra: Mapping[str, Any] | Iterable[Any] | None,
) -> list[tuple[str, str]]:
    base_pairs = _normalize_raw_headers(base)
    if not extra:
        return base_pairs
    extra_pairs = _normalize_raw_headers(extra)
    if not extra_pairs:
        return base_pairs

    extra_non_cookie_keys = {k.lower() for k, _ in extra_pairs if k.lower() != "set-cookie"}
    has_extra_set_cookie = any(k.lower() == "set-cookie" for k, _ in extra_pairs)

    merged: list[tuple[str, str]] = []
    for k, v in base_pairs:
        low = k.lower()
        if low == "set-cookie" and has_extra_set_cookie:
            continue
        if low in extra_non_cookie_keys:
            continue
        merged.append((k, v))
    merged.extend(extra_pairs)
    return merged


def _load_external_body(run_dir_resolved: Path, ref: Any) -> bytes | None:
    if not isinstance(ref, str) or not ref.strip():
        return None
    clean_ref = ref.strip().replace("\\", "/")
    if "\x00" in clean_ref:
        return None

    candidates = [run_dir_resolved / clean_ref]
    if "/" not in clean_ref:
        candidates.append(run_dir_resolved / "bodies" / clean_ref)

    for cand in candidates:
        try:
            resolved = cand.resolve()
        except OSError:
            continue
        if not resolved.is_relative_to(run_dir_resolved) or not resolved.is_file():
            continue
        try:
            size = resolved.stat().st_size
            with resolved.open("rb") as f:
                return f.read(min(size, _MAX_EXTERNAL_BODY_BYTES))
        except OSError:
            continue
    return None


def _extract_extra_headers_by_hop(run_dir: Path, records: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    latest_assoc: dict[tuple[Any, Any, str], dict[str, Any]] = {}
    for rec in records:
        if rec.get("kind") != "extra-info-association":
            continue
        extra_type = str(rec.get("extraType") or "")
        if extra_type not in ("request", "response"):
            continue
        key = (rec.get("sessionId"), rec.get("requestId"), extra_type)
        prev = latest_assoc.get(key)
        rev = int(rec.get("revision") or 0)
        if prev is None or rev >= int(prev.get("revision") or 0):
            latest_assoc[key] = rec

    needed_seqs: set[int] = set()
    for assoc in latest_assoc.values():
        if assoc.get("status") != "associated":
            continue
        for item in assoc.get("assignments") or []:
            if isinstance(item, dict) and item.get("sourceEventSeq") is not None:
                try:
                    needed_seqs.add(int(item["sourceEventSeq"]))
                except (TypeError, ValueError):
                    pass

    if not needed_seqs:
        return {}

    raw_path = run_dir / "raw.jsonl"
    if not raw_path.is_file():
        return {}

    raw_headers_by_seq: dict[int, Any] = {}
    with raw_path.open("r", encoding="utf-8", errors="replace") as f:
        for line in f:
            ln = line.strip()
            if not ln:
                continue
            try:
                obj = json.loads(ln)
            except Exception:
                continue
            if not isinstance(obj, dict):
                continue
            seq = obj.get("eventSeq")
            if isinstance(seq, int) and seq in needed_seqs:
                hdrs = (obj.get("params") or {}).get("headers") if isinstance(obj.get("params"), dict) else None
                if hdrs:
                    raw_headers_by_seq[seq] = hdrs

    out: dict[str, dict[str, Any]] = {}
    for assoc in latest_assoc.values():
        if assoc.get("status") != "associated":
            continue
        extra_type = str(assoc.get("extraType") or "")
        for item in assoc.get("assignments") or []:
            if not isinstance(item, dict):
                continue
            hop_id = str(item.get("hopId") or "")
            seq = item.get("sourceEventSeq")
            if hop_id and isinstance(seq, int) and seq in raw_headers_by_seq:
                out.setdefault(hop_id, {})[extra_type] = raw_headers_by_seq[seq]
    return out


def _as_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        return float(val)
    except (TypeError, ValueError):
        return None


def export_har_from_records(run_dir: str | Path, *, out_path: str | Path | None = None) -> Path:
    """读取 deep_capture 目录下的 records.jsonl，生成脱敏标准 HAR 1.2 并原子落盘。"""
    run_path = Path(run_dir).resolve()
    records_path = run_path / "records.jsonl"
    if not records_path.is_file():
        raise FileNotFoundError(f"未找到抓包记录文件: {records_path}")

    records = _read_jsonl_rows(records_path)
    extra_by_hop = _extract_extra_headers_by_hop(run_path, records)

    hops: dict[str, dict[str, Any]] = {}
    hop_order: list[str] = []
    latest_hop_by_req_id: dict[str, str] = {}
    seq_counter = 0

    def _new_hop(hop_key: str) -> dict[str, Any]:
        h: dict[str, Any] = {
            "hop_id": hop_key,
            "method": "GET",
            "url": "",
            "http_version": "HTTP/1.1",
            "req_headers": None,
            "req_body": None,
            "status": 0,
            "status_text": "",
            "resp_headers": None,
            "resp_body": None,
            "resp_body_base64": False,
            "mime_type": "",
            "redirect_url": "",
            "started_at": None,
            "start_ts": None,
            "end_ts": None,
            "duration_ms": None,
        }
        hops[hop_key] = h
        hop_order.append(hop_key)
        return h

    def _apply_response(
        hop: dict[str, Any],
        res_obj: Mapping[str, Any],
        rec: Mapping[str, Any],
        *,
        allow_flat_headers: bool = False,
    ) -> None:
        status_val = res_obj.get("status")
        if status_val is None:
            status_val = res_obj.get("statusCode")
        if status_val is not None:
            try:
                hop["status"] = int(status_val)
            except (TypeError, ValueError):
                pass
        st_text = res_obj.get("statusText")
        if st_text is None:
            st_text = res_obj.get("status_text")
        if st_text is not None:
            hop["status_text"] = str(st_text)
        proto = res_obj.get("protocol") or res_obj.get("httpVersion") or res_obj.get("http_version")
        if proto:
            hop["http_version"] = str(proto)
        if res_obj is not rec:
            hdrs = res_obj.get("headers")
        else:
            hdrs = rec.get("responseHeaders") or rec.get("response_headers")
            if hdrs is None and allow_flat_headers:
                hdrs = rec.get("headers")
        if hdrs is not None:
            hop["resp_headers"] = hdrs
        mime = res_obj.get("mimeType") or res_obj.get("mime_type") or res_obj.get("mime")
        if mime:
            hop["mime_type"] = str(mime)
        redir = res_obj.get("redirectURL") or res_obj.get("redirect_url") or rec.get("redirectURL") or rec.get("redirect_url")
        if redir:
            hop["redirect_url"] = str(redir)
        ts = _as_float(rec.get("timestamp"))
        if ts is not None:
            hop["end_ts"] = ts

    def _coerce_body_value(val: Any) -> str | None:
        if isinstance(val, str):
            return val if val != "" else None
        if isinstance(val, (dict, list)):
            try:
                return json.dumps(val, ensure_ascii=False)
            except Exception:
                return None
        return None

    def _apply_body(hop: dict[str, Any], rec: Mapping[str, Any]) -> None:
        body_state = rec.get("bodyState")
        if body_state not in (None, "captured", "truncated"):
            return
        body_file = (
            rec.get("bodyFile")
            or rec.get("body_file")
            or rec.get("response_body_file")
            or rec.get("resp_body_file")
            or rec.get("file")
        )
        if body_file:
            ext_bytes = _load_external_body(run_path, body_file)
            if ext_bytes is not None:
                hop["resp_body"] = ext_bytes
                hop["resp_body_base64"] = False
                return
        for key in ("response_body", "responseBody", "resp_body", "body"):
            coerced = _coerce_body_value(rec.get(key))
            if coerced is not None:
                hop["resp_body"] = coerced
                hop["resp_body_base64"] = bool(rec.get("base64Encoded") or rec.get("base64_encoded"))
                return

    def _resolve_target_hop(rec: Mapping[str, Any]) -> dict[str, Any] | None:
        hid = str(rec.get("hopId") or "")
        if hid and hid in hops:
            return hops[hid]
        rid = str(rec.get("requestId") or rec.get("id") or "")
        if rid and rid in latest_hop_by_req_id:
            return hops.get(latest_hop_by_req_id[rid])
        if rid and rid in hops:
            return hops[rid]
        return None

    for rec in records:
        kind = str(rec.get("kind") or rec.get("type") or "").strip().lower()
        if any(tag in kind for tag in ("ws-", "sse", "extra-info", "orphan-", "unresolved-")):
            continue

        if kind == "request":
            req_obj = rec.get("request") if isinstance(rec.get("request"), dict) else rec
            raw_hid = str(rec.get("hopId") or "")
            raw_rid = str(rec.get("requestId") or rec.get("id") or "")

            # 若无独立 hopId 且同 requestId 携带 redirectResponse，先把重定向响应挂到前一跳
            if not raw_hid and raw_rid and raw_rid in latest_hop_by_req_id and isinstance(rec.get("redirectResponse"), dict):
                prev_hop = hops.get(latest_hop_by_req_id[raw_rid])
                if prev_hop is not None:
                    _apply_response(prev_hop, rec["redirectResponse"], rec)

            if raw_hid and raw_hid not in hops:
                hop_key = raw_hid
            else:
                seq_counter += 1
                hop_key = f"{raw_hid or raw_rid or 'hop'}#h{seq_counter}"

            hop = _new_hop(hop_key)
            if raw_rid:
                latest_hop_by_req_id[raw_rid] = hop_key

            hop["method"] = str(req_obj.get("method") or rec.get("method") or "GET").upper()
            hop["url"] = str(req_obj.get("url") or rec.get("url") or "")
            hop["req_headers"] = (
                req_obj.get("headers")
                if req_obj.get("headers") is not None
                else (rec.get("requestHeaders") or rec.get("request_headers"))
            )
            post_file = (
                req_obj.get("postDataFile")
                or rec.get("postDataFile")
                or rec.get("request_body_file")
                or rec.get("req_body_file")
            )
            if post_file:
                ext_req = _load_external_body(run_path, post_file)
                if ext_req is not None:
                    hop["req_body"] = ext_req
            if hop["req_body"] is None:
                for pkey in ("postData", "requestBody", "request_body", "req_body"):
                    val = req_obj.get(pkey) if req_obj.get(pkey) is not None else rec.get(pkey)
                    coerced = _coerce_body_value(val)
                    if coerced is not None:
                        hop["req_body"] = coerced
                        break

            wall = _as_float(rec.get("wallTime"))
            hop["started_at"] = (
                wall
                if wall is not None
                else (rec.get("startedDateTime") or rec.get("started_at") or rec.get("receivedAt"))
            )
            hop["start_ts"] = _as_float(rec.get("timestamp"))
            hop["duration_ms"] = _as_float(rec.get("duration_ms") or rec.get("durationMs") or rec.get("time"))

            # 兼容单行混合格式：request 行内同时内嵌 response/status
            if isinstance(rec.get("response"), dict):
                _apply_response(hop, rec["response"], rec)
                _apply_body(hop, rec["response"])
            elif rec.get("status") is not None or rec.get("statusCode") is not None:
                _apply_response(hop, rec, rec)
                _apply_body(hop, rec)

        elif kind in ("response", "redirect-response"):
            hop = _resolve_target_hop(rec)
            if hop is None:
                continue
            res_obj = rec.get("response") if isinstance(rec.get("response"), dict) else rec
            _apply_response(hop, res_obj, rec, allow_flat_headers=True)
            _apply_body(hop, res_obj if res_obj is not rec else rec)

        elif kind == "request-post-data":
            hop = _resolve_target_hop(rec)
            if hop is None:
                continue
            post_file = rec.get("postDataFile") or rec.get("request_body_file") or rec.get("bodyFile")
            if post_file:
                ext_req = _load_external_body(run_path, post_file)
                if ext_req is not None:
                    hop["req_body"] = ext_req
                    continue
            pd = _coerce_body_value(rec.get("postData") if rec.get("postData") is not None else rec.get("body"))
            if pd is not None:
                hop["req_body"] = pd

        elif kind == "body":
            hop = _resolve_target_hop(rec)
            if hop is None:
                continue
            _apply_body(hop, rec)

        elif kind == "loading-finished":
            hop = _resolve_target_hop(rec)
            if hop is None:
                continue
            ts = _as_float(rec.get("timestamp"))
            if ts is not None:
                hop["end_ts"] = ts

        elif kind == "loading-failed":
            hop = _resolve_target_hop(rec)
            if hop is None:
                continue
            if not hop["status_text"]:
                failure = rec.get("failure") if isinstance(rec.get("failure"), dict) else {}
                hop["status_text"] = str(failure.get("errorText") or "FAILED")

        else:
            # 单行合并记录格式（如 {"method": "POST", "url": "...", "status": 200, ...} 或 {"request": {...}, "response": {...}}）
            req_obj = rec.get("request") if isinstance(rec.get("request"), dict) else rec
            url = str(req_obj.get("url") or rec.get("url") or "").strip()
            if not url:
                continue
            seq_counter += 1
            hop_key = str(rec.get("hopId") or rec.get("requestId") or rec.get("id") or f"merged#{seq_counter}")
            if hop_key in hops:
                hop_key = f"{hop_key}#m{seq_counter}"
            hop = _new_hop(hop_key)
            hop["method"] = str(req_obj.get("method") or rec.get("method") or "GET").upper()
            hop["url"] = url
            hop["req_headers"] = (
                req_obj.get("headers")
                if req_obj is not rec and req_obj.get("headers") is not None
                else (rec.get("request_headers") or rec.get("requestHeaders") or rec.get("headers"))
            )
            post_file = (
                req_obj.get("postDataFile")
                or rec.get("postDataFile")
                or rec.get("request_body_file")
                or rec.get("req_body_file")
            )
            if post_file:
                ext_req = _load_external_body(run_path, post_file)
                if ext_req is not None:
                    hop["req_body"] = ext_req
            if hop["req_body"] is None:
                for pkey in ("postData", "request_body", "requestBody", "req_body"):
                    val = req_obj.get(pkey) if req_obj.get(pkey) is not None else rec.get(pkey)
                    coerced = _coerce_body_value(val)
                    if coerced is not None:
                        hop["req_body"] = coerced
                        break
            wall = _as_float(rec.get("wallTime"))
            hop["started_at"] = (
                wall
                if wall is not None
                else (rec.get("startedDateTime") or rec.get("started_at") or rec.get("receivedAt"))
            )
            hop["duration_ms"] = _as_float(rec.get("duration_ms") or rec.get("durationMs") or rec.get("time"))

            res_obj = rec.get("response") if isinstance(rec.get("response"), dict) else rec
            _apply_response(hop, res_obj, rec)
            _apply_body(hop, res_obj)
            if hop["resp_body"] is None and res_obj is not rec:
                _apply_body(hop, rec)

    recorder = HarBundleRecorder(capture_id=run_path.name)
    for hop_key in hop_order:
        h = hops[hop_key]
        url = str(h.get("url") or "").strip()
        if not url:
            continue
        extras = extra_by_hop.get(hop_key) or {}
        req_headers = _merge_header_collections(h.get("req_headers"), extras.get("request"))
        resp_headers = _merge_header_collections(h.get("resp_headers"), extras.get("response"))

        duration_ms = h.get("duration_ms")
        if duration_ms is None:
            s_ts, e_ts = h.get("start_ts"), h.get("end_ts")
            if s_ts is not None and e_ts is not None and e_ts >= s_ts:
                duration_ms = round((e_ts - s_ts) * 1000.0, 2)
            else:
                duration_ms = 0.0

        recorder.record_exchange(
            method=h["method"],
            url=url,
            status=int(h.get("status") or 0),
            status_text=str(h.get("status_text") or ""),
            request_headers=req_headers,
            request_body=h.get("req_body"),
            response_headers=resp_headers,
            response_body=h.get("resp_body"),
            mime_type=str(h.get("mime_type") or ""),
            duration_ms=float(duration_ms),
            started_at=h.get("started_at"),
            redirect_url=str(h.get("redirect_url") or ""),
            http_version=str(h.get("http_version") or "HTTP/1.1"),
            response_body_base64=bool(h.get("resp_body_base64")),
        )

    target = Path(out_path).resolve() if out_path is not None else (run_path / "network.har").resolve()
    har_doc = recorder.build_har_dict()
    _atomic_write_bytes(
        target,
        (json.dumps(har_doc, ensure_ascii=False, indent=2) + "\n").encode("utf-8"),
    )
    return target
