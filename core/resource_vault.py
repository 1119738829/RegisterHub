"""可复用素材库与凭据中枢（三仓共享，纯 Python 标准库 + SQLite WAL + DPAPI 加密）。

面向「一次配置、全站与全会话复用」设计，按 4 个独立板块严格分治，绝不杂糅：
1. 验证服务 (captcha_providers)：YesCaptcha / 2Captcha / CapSolver / 自定义验证服务，
   密钥 DPAPI 加密落库，支持在线余额查询与连通性测试；
2. 外部接口 (external_services)：网页爬虫 API（Firecrawl / Jina / ScrapingBee 等）、
   搜索 API（Tavily / Exa / SerpAPI 等）、平台令牌（GitHub / Cloudflare 等），
   Agent 调用时走执行层同源鉴权注入，模型全程不见真实密钥明文；
3. 主页链接池 (link_pools)：GitHub 主页、个人网站、社交主页、邀请码等跨站可复用池，
   支持批量粘贴自动归类、按站点防撞与最少使用/轮询原子分配；
4. 常用资料与凭据 (reusable_items)：通用简介/表单文本、固定字段键值、可复用测试账号/Cookie、
   2FA TOTP 密钥（支持只返回 6 位动态口令而不暴露永久 Base32 密钥）。
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import posixpath
import re
import secrets
import sqlite3
import struct
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator
from urllib.parse import urlsplit

from core.net_guard import build_safe_urllib_opener, validate_public_http_url
from core.secrets import (
    SecretProtectionError,
    mask_secret,
    protect_secret,
    sanitize_error_text,
    unprotect_secret,
)

DEFAULT_RESOURCE_VAULT_DB = Path(__file__).resolve().parent.parent / "data" / "resource_vault.db"

_MAX_HTTP_RESPONSE_BYTES = 256 * 1024
_MAX_BALANCE_RESPONSE_BYTES = 32 * 1024
_MAX_OUTBOUND_BODY_BYTES = 1024 * 1024
_MAX_BATCH_TEXT_CHARS = 500_000
_MAX_BATCH_LINES = 2000
_MAX_SECRET_LEN = 4096
_MAX_EXTRA_HEADERS = 32
_MAX_CALLER_HEADERS = 32
_MAX_CALLER_PARAMS = 32

CAPTCHA_PROVIDER_PRESETS: dict[str, dict[str, str]] = {
    "yescaptcha": {
        "provider": "yescaptcha",
        "label": "YesCaptcha",
        "default_base": "https://api.yescaptcha.com",
        "currency": "points",
        "hint": "支持 Turnstile / reCAPTCHA / hCaptcha 与图像识别，余额单位为点数",
    },
    "2captcha": {
        "provider": "2captcha",
        "label": "2Captcha",
        "default_base": "https://api.2captcha.com",
        "currency": "USD",
        "hint": "支持 Turnstile / reCAPTCHA / hCaptcha 等多类任务，余额单位为美元",
    },
    "capsolver": {
        "provider": "capsolver",
        "label": "CapSolver",
        "default_base": "https://api.capsolver.com",
        "currency": "USD",
        "hint": "支持 Turnstile / reCAPTCHA v2/v3 / hCaptcha，余额单位为美元",
    },
    "custom": {
        "provider": "custom",
        "label": "自定义验证服务",
        "default_base": "",
        "currency": "",
        "hint": "兼容 POST /getBalance 与 POST /createTask 的自定义 HTTPS 接口",
    },
}

SERVICE_CATEGORIES: tuple[str, ...] = ("crawler", "search", "dev", "sms", "other")
SERVICE_AUTH_TYPES: tuple[str, ...] = ("bearer", "header", "query", "basic", "none")

SERVICE_PRESETS: tuple[dict[str, str], ...] = (
    {
        "id": "firecrawl",
        "name": "Firecrawl 网页抓取",
        "slug": "firecrawl",
        "category": "crawler",
        "base_url": "https://api.firecrawl.dev/v1",
        "auth_type": "bearer",
        "auth_param": "Authorization",
        "note": "POST /scrape 传入 {\"url\": \"...\", \"formats\": [\"markdown\"]}",
    },
    {
        "id": "jina",
        "name": "Jina Reader 网页读取",
        "slug": "jina_reader",
        "category": "crawler",
        "base_url": "https://r.jina.ai",
        "auth_type": "bearer",
        "auth_param": "Authorization",
        "note": "GET /{target_url} 快速提取网页正文 Markdown",
    },
    {
        "id": "scrapingbee",
        "name": "ScrapingBee",
        "slug": "scrapingbee",
        "category": "crawler",
        "base_url": "https://app.scrapingbee.com/api/v1",
        "auth_type": "query",
        "auth_param": "api_key",
        "note": "GET /?url=... 支持渲染与代理抓取",
    },
    {
        "id": "apify",
        "name": "Apify Actor API",
        "slug": "apify",
        "category": "crawler",
        "base_url": "https://api.apify.com/v2",
        "auth_type": "bearer",
        "auth_param": "Authorization",
        "note": "调用 Apify 托管爬虫与数据集接口",
    },
    {
        "id": "tavily",
        "name": "Tavily 搜索 API",
        "slug": "tavily",
        "category": "search",
        "base_url": "https://api.tavily.com",
        "auth_type": "bearer",
        "auth_param": "Authorization",
        "note": "POST /search 传入 {\"query\": \"...\"} 执行实时联网检索",
    },
    {
        "id": "exa",
        "name": "Exa 语义搜索",
        "slug": "exa",
        "category": "search",
        "base_url": "https://api.exa.ai",
        "auth_type": "header",
        "auth_param": "x-api-key",
        "note": "POST /search 执行技术文档与主页语义检索",
    },
    {
        "id": "serpapi",
        "name": "SerpAPI",
        "slug": "serpapi",
        "category": "search",
        "base_url": "https://serpapi.com",
        "auth_type": "query",
        "auth_param": "api_key",
        "note": "GET /search.json?q=... 获取搜索引擎结构化结果",
    },
    {
        "id": "github_api",
        "name": "GitHub API Token",
        "slug": "github_api",
        "category": "dev",
        "base_url": "https://api.github.com",
        "auth_type": "bearer",
        "auth_param": "Authorization",
        "note": "GET /user 或仓库/Gist 接口调用",
    },
    {
        "id": "cloudflare_api",
        "name": "Cloudflare API Token",
        "slug": "cloudflare_api",
        "category": "dev",
        "base_url": "https://api.cloudflare.com/client/v4",
        "auth_type": "bearer",
        "auth_param": "Authorization",
        "note": "Cloudflare DNS / Email Routing / Workers 管理接口",
    },
)

LINK_CATEGORIES: tuple[str, ...] = ("github", "website", "social", "invite", "other")
ITEM_KINDS: tuple[str, ...] = ("text", "kv", "account", "totp")

_SLUG_RE = re.compile(r"[^a-z0-9_-]+")
_HEADER_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9\-_]{0,63}$")
_ALLOWED_HTTP_METHODS = frozenset({"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"})
_FORBIDDEN_CALLER_HEADERS = frozenset({
    "host",
    "content-length",
    "transfer-encoding",
    "connection",
    "proxy-authorization",
    "cookie",
    "te",
    "upgrade",
    "keep-alive",
    "trailer",
})
_SOCIAL_HOSTS = (
    "x.com",
    "twitter.com",
    "linkedin.com",
    "huggingface.co",
    "kaggle.com",
    "gitlab.com",
    "bitbucket.org",
    "reddit.com",
    "discord.gg",
    "t.me",
    "youtube.com",
    "medium.com",
    "dev.to",
)


def _now_ts() -> int:
    return int(time.time())


def _normalize_slug(raw: str, fallback_prefix: str = "item") -> str:
    clean = _SLUG_RE.sub("_", (raw or "").strip().lower()).strip("_-")
    if len(clean) >= 2:
        return clean[:48]
    return f"{fallback_prefix}_{secrets.token_hex(4)}"


def _normalize_tags(raw: Any) -> list[str]:
    if raw is None:
        return []
    if isinstance(raw, str):
        parts = re.split(r"[,，;\s]+", raw.strip())
    elif isinstance(raw, (list, tuple, set)):
        parts = [str(x).strip() for x in raw]
    else:
        return []
    out: list[str] = []
    seen: set[str] = set()
    for p in parts:
        clean = p.strip()[:32]
        low = clean.lower()
        if clean and low not in seen:
            seen.add(low)
            out.append(clean)
        if len(out) >= 12:
            break
    return out


def _normalize_site_scope(raw: str | None) -> str:
    clean = (raw or "").strip()
    if not clean or clean == "*":
        return "*"
    parts = [p.strip().lower() for p in re.split(r"[,，;\s]+", clean) if p.strip()]
    if not parts or "*" in parts:
        return "*"
    seen: list[str] = []
    for p in parts:
        if p not in seen:
            seen.append(p[:64])
    return ",".join(seen[:16])


def _site_matches_scope(site: str, scope: str) -> bool:
    norm_scope = _normalize_site_scope(scope)
    if norm_scope == "*" or not (site or "").strip():
        return True
    s = site.strip().lower()
    scopes = [x.strip().lower() for x in norm_scope.split(",") if x.strip()]
    return any(s == sc or s.endswith(f".{sc}") for sc in scopes)


def _validate_secret_value(raw: str, label: str = "密钥") -> str:
    clean = (raw or "").strip()
    if len(clean) > _MAX_SECRET_LEN:
        raise ValueError(f"{label}长度超过上限 ({_MAX_SECRET_LEN})")
    if any(ch in clean for ch in ("\r", "\n", "\x00")):
        raise ValueError(f"{label}不能包含换行符或空字符")
    return clean


def _collect_secret_variants(raw_secret: str, extra_variants: list[str] | None = None) -> list[str]:
    candidates: list[str] = []
    seeds = [str(raw_secret or "").strip()]
    if extra_variants:
        seeds.extend(str(v or "").strip() for v in extra_variants)
    for sec in seeds:
        if not sec or len(sec) < 4:
            continue
        candidates.append(sec)
        low = sec.lower()
        if low.startswith(("bearer ", "basic ")):
            bare = sec.split(" ", 1)[1].strip()
            if len(bare) >= 4:
                candidates.append(bare)
        for enc in (urllib.parse.quote(sec, safe=""), urllib.parse.quote_plus(sec)):
            if enc and len(enc) >= 4:
                candidates.append(enc)
        try:
            j_esc = json.dumps(sec)[1:-1]
            if j_esc and len(j_esc) >= 4:
                candidates.append(j_esc)
        except Exception:
            pass
    unique: list[str] = []
    seen: set[str] = set()
    for c in sorted(candidates, key=len, reverse=True):
        if c not in seen:
            seen.add(c)
            unique.append(c)
    return unique


def _redact_secret_text(text: str, raw_secret: str, *, extra_variants: list[str] | None = None) -> str:
    """对正文/URL/响应头执行全形态密钥脱敏，保留完整内容不强行截断。"""
    out = str(text or "")
    for variant in _collect_secret_variants(raw_secret, extra_variants):
        if variant in out:
            out = out.replace(variant, "***")
    return out


def _strip_raw_secret(text: str, raw_secret: str, *, extra_variants: list[str] | None = None) -> str:
    """对报错摘要执行全形态密钥脱敏并限制至 400 字符。"""
    return sanitize_error_text(_redact_secret_text(text, raw_secret, extra_variants=extra_variants), 400)


def _origin_tuple(parts: urllib.parse.SplitResult) -> tuple[str, str, int]:
    scheme = (parts.scheme or "").lower()
    host = (parts.hostname or "").lower()
    port = parts.port or (443 if scheme == "https" else 80)
    return (scheme, host, port)


class _SameOriginVaultRedirectHandler(urllib.request.HTTPRedirectHandler):
    """素材库受控出站重定向守卫：严格锁死同源 HTTPS（禁止跨源转发任何鉴权头/查询密钥）并逐跳校验公网 DNS。"""

    max_redirections = 3

    def __init__(self, locked_origin: tuple[str, str, int]) -> None:
        super().__init__()
        self._locked_origin = locked_origin

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        resolved_target = urllib.parse.urljoin(req.full_url, newurl)
        parts = urlsplit(resolved_target)
        if parts.username is not None or parts.password is not None:
            raise ValueError("安全拦截：重定向目标包含非法 userinfo")
        if (parts.scheme or "").lower() != "https" or _origin_tuple(parts) != self._locked_origin:
            raise ValueError("安全拦截：禁止跨源重定向携带外部接口鉴权凭据")
        validate_public_http_url(resolved_target, resolve_dns=True)
        return super().redirect_request(req, fp, code, msg, headers, resolved_target)


def _build_vault_opener(locked_origin: tuple[str, str, int]):
    opener = build_safe_urllib_opener()
    if isinstance(opener, urllib.request.OpenerDirector):
        return urllib.request.build_opener(_SameOriginVaultRedirectHandler(locked_origin))
    return opener


def _validate_https_api_base(raw: str, *, allow_empty: bool = False) -> str:
    clean = (raw or "").strip().rstrip("/")
    if not clean:
        if allow_empty:
            return ""
        raise ValueError("接口地址不能为空")
    if len(clean) > 512:
        raise ValueError("接口地址长度不能超过 512 字符")
    if any(ch in clean for ch in ("\r", "\n", "\t", "\x00")):
        raise ValueError("接口地址包含非法控制字符")
    parts = urlsplit(clean)
    if parts.username is not None or parts.password is not None:
        raise ValueError("外部服务接口地址禁止包含 userinfo 凭据")
    if (parts.scheme or "").lower() != "https":
        raise ValueError("外部服务接口地址必须使用 https:// 协议")
    return validate_public_http_url(clean, resolve_dns=False).rstrip("/")


def _infer_link_category(value: str) -> str:
    low = (value or "").strip().lower()
    if low.startswith(("http://", "https://")):
        host = (urlsplit(low).hostname or "").lower()
        if host == "github.com" or host.endswith(".github.com"):
            return "github"
        if any(host == sh or host.endswith(f".{sh}") for sh in _SOCIAL_HOSTS):
            return "social"
        return "website"
    if "github.com/" in low:
        return "github"
    if any(f"{sh}/" in low for sh in _SOCIAL_HOSTS):
        return "social"
    return "invite"


def _normalize_totp_base32(raw: str) -> str:
    text = (raw or "").strip()
    if text.lower().startswith("otpauth://"):
        parsed = urllib.parse.urlparse(text)
        qs = urllib.parse.parse_qs(parsed.query)
        text = (qs.get("secret") or [""])[0]
    cleaned = re.sub(r"[\s\-_=]+", "", text).upper()
    if len(cleaned) < 8 or not re.fullmatch(r"[A-Z2-7]+", cleaned):
        raise ValueError("2FA 密钥不是合法的 Base32 编码（或 otpauth:// 链接）")
    return cleaned


def compute_totp_code(secret: str, *, digits: int = 6, period: int = 30, for_time: float | None = None) -> dict[str, Any]:
    """纯标准库 RFC 6238 TOTP 动态口令计算，不依赖外部包。"""
    cleaned = _normalize_totp_base32(secret)
    pad = len(cleaned) % 8
    padded = cleaned + ("=" * (8 - pad) if pad else "")
    key_bytes = base64.b32decode(padded, casefold=True)
    now = float(for_time) if for_time is not None else time.time()
    counter = int(now // period)
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key_bytes, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = (
        ((digest[offset] & 0x7F) << 24)
        | ((digest[offset + 1] & 0xFF) << 16)
        | ((digest[offset + 2] & 0xFF) << 8)
        | (digest[offset + 3] & 0xFF)
    )
    code = f"{code_int % (10 ** digits):0{digits}d}"
    remaining = max(1, int(period - (now % period)))
    return {"code": code, "digits": digits, "period": period, "remaining": remaining}


def _safe_json_loads_list(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            return [str(x) for x in parsed if str(x).strip()]
    except Exception:
        pass
    return []


def _safe_json_loads_dict(raw: str | None) -> dict[str, str]:
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, dict):
            return {str(k): str(v) for k, v in parsed.items() if str(k).strip()}
    except Exception:
        pass
    return {}


class ResourceVaultStore:
    """可复用素材库与凭据中枢存储引擎（SQLite WAL + DPAPI 加密）。"""

    def __init__(self, db_path: str | Path = DEFAULT_RESOURCE_VAULT_DB) -> None:
        self.db_path = Path(db_path)
        self._lock = threading.RLock()
        self._ensure_schema()

    @contextmanager
    def _conn(self, *, write: bool = False) -> Iterator[sqlite3.Connection]:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(
            str(self.db_path),
            timeout=10.0,
            isolation_level=None,
            check_same_thread=False,
        )
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA busy_timeout=10000")
            conn.execute("PRAGMA foreign_keys=ON")
            if write:
                conn.execute("BEGIN IMMEDIATE")
            yield conn
            if write and conn.in_transaction:
                conn.execute("COMMIT")
        except Exception:
            if write and conn.in_transaction:
                try:
                    conn.execute("ROLLBACK")
                except sqlite3.Error:
                    pass
            raise
        finally:
            conn.close()

    def _ensure_schema(self) -> None:
        with self._lock, self._conn(write=False) as conn:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS captcha_providers (
                    id TEXT PRIMARY KEY,
                    provider TEXT NOT NULL,
                    name TEXT NOT NULL,
                    api_base TEXT NOT NULL DEFAULT '',
                    api_key_enc TEXT NOT NULL DEFAULT '',
                    api_key_hint TEXT NOT NULL DEFAULT '',
                    enabled INTEGER NOT NULL DEFAULT 1,
                    is_default INTEGER NOT NULL DEFAULT 0,
                    balance REAL,
                    currency TEXT NOT NULL DEFAULT '',
                    last_checked_at INTEGER NOT NULL DEFAULT 0,
                    last_error TEXT NOT NULL DEFAULT '',
                    note TEXT NOT NULL DEFAULT '',
                    created_at INTEGER NOT NULL DEFAULT 0,
                    updated_at INTEGER NOT NULL DEFAULT 0
                );

                CREATE TABLE IF NOT EXISTS external_services (
                    id TEXT PRIMARY KEY,
                    slug TEXT NOT NULL UNIQUE,
                    name TEXT NOT NULL,
                    category TEXT NOT NULL DEFAULT 'crawler',
                    base_url TEXT NOT NULL DEFAULT '',
                    auth_type TEXT NOT NULL DEFAULT 'bearer',
                    auth_param TEXT NOT NULL DEFAULT 'Authorization',
                    secret_enc TEXT NOT NULL DEFAULT '',
                    secret_hint TEXT NOT NULL DEFAULT '',
                    extra_headers_json TEXT NOT NULL DEFAULT '{}',
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    site_scope TEXT NOT NULL DEFAULT '*',
                    enabled INTEGER NOT NULL DEFAULT 1,
                    note TEXT NOT NULL DEFAULT '',
                    use_count INTEGER NOT NULL DEFAULT 0,
                    last_used_at INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL DEFAULT 0,
                    updated_at INTEGER NOT NULL DEFAULT 0
                );

                CREATE TABLE IF NOT EXISTS link_pools (
                    id TEXT PRIMARY KEY,
                    category TEXT NOT NULL DEFAULT 'github',
                    value TEXT NOT NULL,
                    label TEXT NOT NULL DEFAULT '',
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    site_scope TEXT NOT NULL DEFAULT '*',
                    status TEXT NOT NULL DEFAULT 'active',
                    use_count INTEGER NOT NULL DEFAULT 0,
                    last_used_at INTEGER NOT NULL DEFAULT 0,
                    last_used_site TEXT NOT NULL DEFAULT '',
                    used_sites_json TEXT NOT NULL DEFAULT '[]',
                    note TEXT NOT NULL DEFAULT '',
                    created_at INTEGER NOT NULL DEFAULT 0,
                    updated_at INTEGER NOT NULL DEFAULT 0,
                    UNIQUE(category, value)
                );

                CREATE TABLE IF NOT EXISTS reusable_items (
                    id TEXT PRIMARY KEY,
                    slug TEXT NOT NULL UNIQUE,
                    kind TEXT NOT NULL DEFAULT 'text',
                    title TEXT NOT NULL,
                    account_or_key TEXT NOT NULL DEFAULT '',
                    content TEXT NOT NULL DEFAULT '',
                    secret_enc TEXT NOT NULL DEFAULT '',
                    secret_hint TEXT NOT NULL DEFAULT '',
                    allow_agent_read INTEGER NOT NULL DEFAULT 0,
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    site_scope TEXT NOT NULL DEFAULT '*',
                    enabled INTEGER NOT NULL DEFAULT 1,
                    note TEXT NOT NULL DEFAULT '',
                    use_count INTEGER NOT NULL DEFAULT 0,
                    last_used_at INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL DEFAULT 0,
                    updated_at INTEGER NOT NULL DEFAULT 0
                );

                CREATE INDEX IF NOT EXISTS idx_links_cat_status ON link_pools(category, status);
                CREATE INDEX IF NOT EXISTS idx_services_cat ON external_services(category, enabled);
                CREATE INDEX IF NOT EXISTS idx_items_kind ON reusable_items(kind, enabled);
                """
            )

    # ------------------------------------------------------------------
    # 0. 总览统计与统一元数据
    # ------------------------------------------------------------------

    def get_summary(self) -> dict[str, Any]:
        with self._lock, self._conn() as conn:
            cap_rows = conn.execute("SELECT enabled, is_default, balance, provider FROM captcha_providers").fetchall()
            svc_rows = conn.execute("SELECT category, enabled FROM external_services").fetchall()
            lnk_rows = conn.execute("SELECT category, status FROM link_pools").fetchall()
            itm_rows = conn.execute("SELECT kind, enabled FROM reusable_items").fetchall()

        links_by_cat: dict[str, int] = {c: 0 for c in LINK_CATEGORIES}
        links_active = 0
        for r in lnk_rows:
            cat = str(r["category"] or "other")
            links_by_cat[cat] = links_by_cat.get(cat, 0) + 1
            if str(r["status"]) == "active":
                links_active += 1

        svc_by_cat: dict[str, int] = {c: 0 for c in SERVICE_CATEGORIES}
        svc_enabled = 0
        for r in svc_rows:
            cat = str(r["category"] or "other")
            svc_by_cat[cat] = svc_by_cat.get(cat, 0) + 1
            if int(r["enabled"] or 0):
                svc_enabled += 1

        items_by_kind: dict[str, int] = {k: 0 for k in ITEM_KINDS}
        items_enabled = 0
        for r in itm_rows:
            k = str(r["kind"] or "text")
            items_by_kind[k] = items_by_kind.get(k, 0) + 1
            if int(r["enabled"] or 0):
                items_enabled += 1

        default_cap = next((r for r in cap_rows if int(r["is_default"] or 0) and int(r["enabled"] or 0)), None)
        return {
            "captcha_total": len(cap_rows),
            "captcha_enabled": sum(1 for r in cap_rows if int(r["enabled"] or 0)),
            "captcha_default_provider": str(default_cap["provider"]) if default_cap else "",
            "services_total": len(svc_rows),
            "services_enabled": svc_enabled,
            "services_by_category": svc_by_cat,
            "links_total": len(lnk_rows),
            "links_active": links_active,
            "links_by_category": links_by_cat,
            "items_total": len(itm_rows),
            "items_enabled": items_enabled,
            "items_by_kind": items_by_kind,
            "total_entries": len(cap_rows) + len(svc_rows) + len(lnk_rows) + len(itm_rows),
        }

    # ------------------------------------------------------------------
    # 1. 验证服务配置 (YesCaptcha / 2Captcha / CapSolver / Custom)
    # ------------------------------------------------------------------

    @staticmethod
    def _serialize_captcha_row(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": str(row["id"]),
            "provider": str(row["provider"]),
            "name": str(row["name"]),
            "api_base": str(row["api_base"] or ""),
            "has_key": bool(row["api_key_enc"]),
            "api_key_hint": str(row["api_key_hint"] or ""),
            "enabled": bool(row["enabled"]),
            "is_default": bool(row["is_default"]),
            "balance": row["balance"],
            "currency": str(row["currency"] or ""),
            "last_checked_at": int(row["last_checked_at"] or 0),
            "last_error": str(row["last_error"] or ""),
            "note": str(row["note"] or ""),
            "created_at": int(row["created_at"] or 0),
            "updated_at": int(row["updated_at"] or 0),
        }

    def list_captcha_providers(self) -> list[dict[str, Any]]:
        with self._lock, self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM captcha_providers ORDER BY is_default DESC, enabled DESC, updated_at DESC"
            ).fetchall()
        return [self._serialize_captcha_row(r) for r in rows]

    def upsert_captcha_provider(
        self,
        *,
        entry_id: str = "",
        provider: str = "yescaptcha",
        name: str = "",
        api_base: str = "",
        api_key: str = "",
        enabled: bool = True,
        is_default: bool = False,
        note: str = "",
    ) -> dict[str, Any]:
        prov = (provider or "yescaptcha").strip().lower()
        if prov not in CAPTCHA_PROVIDER_PRESETS:
            raise ValueError(f"不支持的验证服务类型: {provider!r}")
        preset = CAPTCHA_PROVIDER_PRESETS[prov]
        eff_base = _validate_https_api_base(api_base or preset["default_base"], allow_empty=(prov == "custom"))
        if not eff_base and prov == "custom":
            raise ValueError("自定义验证服务必须填写 HTTPS 接口地址")
        eff_name = (name or "").strip()[:80] or preset["label"]
        clean_key = _validate_secret_value(api_key, "验证服务 API Key")
        clean_note = (note or "").strip()[:300]
        now = _now_ts()

        with self._lock, self._conn(write=True) as conn:
            existing = (
                conn.execute("SELECT * FROM captcha_providers WHERE id = ?", (entry_id.strip(),)).fetchone()
                if entry_id.strip()
                else None
            )
            if existing is None:
                if not clean_key:
                    raise ValueError("新增验证服务必须填写 API Key / clientKey")
                new_id = f"cap_{secrets.token_hex(5)}"
                key_enc = protect_secret(clean_key)
                key_hint = mask_secret(clean_key)
                cnt = conn.execute("SELECT COUNT(*) FROM captcha_providers").fetchone()[0]
                eff_default = 1 if (is_default or cnt == 0) else 0
                if eff_default:
                    conn.execute("UPDATE captcha_providers SET is_default = 0")
                conn.execute(
                    """
                    INSERT INTO captcha_providers (
                        id, provider, name, api_base, api_key_enc, api_key_hint,
                        enabled, is_default, balance, currency, last_checked_at,
                        last_error, note, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, '', ?, ?, ?)
                    """,
                    (
                        new_id,
                        prov,
                        eff_name,
                        eff_base,
                        key_enc,
                        key_hint,
                        1 if enabled else 0,
                        eff_default,
                        preset["currency"],
                        clean_note,
                        now,
                        now,
                    ),
                )
                row = conn.execute("SELECT * FROM captcha_providers WHERE id = ?", (new_id,)).fetchone()
            else:
                eid = str(existing["id"])
                if clean_key and clean_key != "***" and clean_key != str(existing["api_key_hint"] or ""):
                    key_enc = protect_secret(clean_key)
                    key_hint = mask_secret(clean_key)
                else:
                    key_enc = str(existing["api_key_enc"] or "")
                    key_hint = str(existing["api_key_hint"] or "")
                eff_default = 1 if is_default else int(existing["is_default"] or 0)
                if eff_default:
                    conn.execute("UPDATE captcha_providers SET is_default = 0 WHERE id != ?", (eid,))
                conn.execute(
                    """
                    UPDATE captcha_providers
                    SET provider = ?, name = ?, api_base = ?, api_key_enc = ?, api_key_hint = ?,
                        enabled = ?, is_default = ?, currency = ?, note = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        prov,
                        eff_name,
                        eff_base,
                        key_enc,
                        key_hint,
                        1 if enabled else 0,
                        eff_default,
                        preset["currency"] or str(existing["currency"] or ""),
                        clean_note,
                        now,
                        eid,
                    ),
                )
                row = conn.execute("SELECT * FROM captcha_providers WHERE id = ?", (eid,)).fetchone()
        return self._serialize_captcha_row(row)

    def set_default_captcha_provider(self, entry_id: str) -> dict[str, Any]:
        eid = (entry_id or "").strip()
        with self._lock, self._conn(write=True) as conn:
            row = conn.execute("SELECT * FROM captcha_providers WHERE id = ?", (eid,)).fetchone()
            if not row:
                raise KeyError(f"未找到验证服务: {eid}")
            conn.execute("UPDATE captcha_providers SET is_default = 0")
            conn.execute(
                "UPDATE captcha_providers SET is_default = 1, enabled = 1, updated_at = ? WHERE id = ?",
                (_now_ts(), eid),
            )
            updated = conn.execute("SELECT * FROM captcha_providers WHERE id = ?", (eid,)).fetchone()
        return self._serialize_captcha_row(updated)

    def delete_captcha_provider(self, entry_id: str) -> bool:
        eid = (entry_id or "").strip()
        with self._lock, self._conn(write=True) as conn:
            cur = conn.execute("DELETE FROM captcha_providers WHERE id = ?", (eid,))
            if cur.rowcount <= 0:
                return False
            has_def = conn.execute("SELECT 1 FROM captcha_providers WHERE is_default = 1 LIMIT 1").fetchone()
            if not has_def:
                first = conn.execute(
                    "SELECT id FROM captcha_providers WHERE enabled = 1 ORDER BY updated_at DESC LIMIT 1"
                ).fetchone()
                if first:
                    conn.execute("UPDATE captcha_providers SET is_default = 1 WHERE id = ?", (first["id"],))
        return True

    def reveal_captcha_provider_key(self, entry_id: str) -> str:
        eid = (entry_id or "").strip()
        with self._lock, self._conn() as conn:
            row = conn.execute("SELECT api_key_enc FROM captcha_providers WHERE id = ?", (eid,)).fetchone()
        if not row:
            raise KeyError(f"未找到验证服务: {eid}")
        enc = str(row["api_key_enc"] or "")
        return unprotect_secret(enc) if enc else ""

    def get_default_captcha_config(self) -> dict[str, Any] | None:
        """仅供本机服务端执行层读取已启用的默认验证服务（含解密 Key，严禁透传至前端或 LLM）。"""
        with self._lock, self._conn() as conn:
            row = conn.execute(
                "SELECT * FROM captcha_providers WHERE enabled = 1 ORDER BY is_default DESC, updated_at DESC LIMIT 1"
            ).fetchone()
        if not row or not row["api_key_enc"]:
            return None
        return {
            "id": str(row["id"]),
            "provider": str(row["provider"]),
            "name": str(row["name"]),
            "api_base": str(row["api_base"] or ""),
            "api_key": unprotect_secret(str(row["api_key_enc"])),
            "currency": str(row["currency"] or ""),
        }

    def check_captcha_balance(self, entry_id: str, *, timeout: float = 15.0) -> dict[str, Any]:
        eid = (entry_id or "").strip()
        with self._lock, self._conn() as conn:
            row = conn.execute("SELECT * FROM captcha_providers WHERE id = ?", (eid,)).fetchone()
        if not row:
            raise KeyError(f"未找到验证服务: {eid}")

        prov = str(row["provider"])
        api_base = str(row["api_base"] or CAPTCHA_PROVIDER_PRESETS.get(prov, {}).get("default_base", "")).rstrip("/")
        enc = str(row["api_key_enc"] or "")
        if not enc:
            raise ValueError("该验证服务未配置 API Key")
        api_key = unprotect_secret(enc)
        if not api_base:
            raise ValueError("该验证服务未配置接口地址")

        target_url = f"{api_base}/getBalance"
        validate_public_http_url(target_url, resolve_dns=True)

        opener = _build_vault_opener(_origin_tuple(urlsplit(target_url)))
        t0 = time.perf_counter()
        ok = False
        balance: float | None = None
        err_msg = ""
        currency = str(row["currency"] or CAPTCHA_PROVIDER_PRESETS.get(prov, {}).get("currency", ""))

        try:
            payload = json.dumps({"clientKey": api_key}).encode("utf-8")
            req = urllib.request.Request(
                target_url,
                data=payload,
                headers={"Content-Type": "application/json", "Accept": "application/json"},
                method="POST",
            )
            with opener.open(req, timeout=max(3.0, min(30.0, float(timeout)))) as resp:
                raw_bytes = resp.read(_MAX_BALANCE_RESPONSE_BYTES)
                body = raw_bytes.decode("utf-8", errors="replace")
            try:
                data = json.loads(body)
            except ValueError:
                data = {}
            if isinstance(data, dict):
                err_id = data.get("errorId", 0)
                if err_id not in (0, "0", None, False):
                    code = str(data.get("errorCode") or "").strip()
                    desc = str(data.get("errorDescription") or "").strip()
                    err_msg = _strip_raw_secret(f"{code}: {desc}".strip(": "), api_key) or "验证服务返回错误"
                elif "balance" in data and data.get("balance") is not None:
                    try:
                        balance = float(data["balance"])
                        ok = True
                    except (TypeError, ValueError):
                        err_msg = "余额字段解析失败"
                elif prov == "custom":
                    ok = True
                else:
                    err_msg = "响应未包含 balance 字段"
            else:
                err_msg = "响应格式非 JSON 对象"
        except urllib.error.HTTPError as exc:
            err_body = ""
            try:
                err_body = exc.read(1024).decode("utf-8", errors="replace")
            except Exception:
                pass
            err_msg = _strip_raw_secret(f"HTTP {exc.code} {err_body[:160]}", api_key)
        except Exception as exc:
            err_msg = _strip_raw_secret(f"{type(exc).__name__}: {exc}", api_key)

        latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        now = _now_ts()
        with self._lock, self._conn(write=True) as conn:
            conn.execute(
                """
                UPDATE captcha_providers
                SET balance = COALESCE(?, balance), last_checked_at = ?, last_error = ?, updated_at = ?
                WHERE id = ?
                """,
                (balance if ok else None, now, "" if ok else err_msg[:240], now, eid),
            )
            updated = conn.execute("SELECT * FROM captcha_providers WHERE id = ?", (eid,)).fetchone()
        if updated is None:
            raise KeyError(f"验证服务在查询期间已被删除: {eid}")
        return {
            "ok": ok,
            "balance": balance,
            "currency": currency,
            "latency_ms": latency_ms,
            "error": err_msg,
            "entry": self._serialize_captcha_row(updated),
        }

    # ------------------------------------------------------------------
    # 2. 外部接口 / 爬虫 API 与凭据库 (external_services)
    # ------------------------------------------------------------------

    @staticmethod
    def _serialize_service_row(row: sqlite3.Row) -> dict[str, Any]:
        slug = str(row["slug"])
        return {
            "id": str(row["id"]),
            "slug": slug,
            "vault_ref": f"{{{{vault:{slug}}}}}",
            "name": str(row["name"]),
            "category": str(row["category"] or "other"),
            "base_url": str(row["base_url"] or ""),
            "auth_type": str(row["auth_type"] or "bearer"),
            "auth_param": str(row["auth_param"] or "Authorization"),
            "has_secret": bool(row["secret_enc"]),
            "secret_hint": str(row["secret_hint"] or ""),
            "extra_headers": _safe_json_loads_dict(row["extra_headers_json"]),
            "tags": _safe_json_loads_list(row["tags_json"]),
            "site_scope": str(row["site_scope"] or "*"),
            "enabled": bool(row["enabled"]),
            "note": str(row["note"] or ""),
            "use_count": int(row["use_count"] or 0),
            "last_used_at": int(row["last_used_at"] or 0),
            "created_at": int(row["created_at"] or 0),
            "updated_at": int(row["updated_at"] or 0),
        }

    def list_services(
        self,
        *,
        category: str = "all",
        query: str = "",
        enabled_only: bool = False,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        cat = (category or "all").strip().lower()
        if cat and cat != "all":
            clauses.append("category = ?")
            params.append(cat)
        if enabled_only:
            clauses.append("enabled = 1")
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        with self._lock, self._conn() as conn:
            rows = conn.execute(
                f"SELECT * FROM external_services {where} ORDER BY enabled DESC, use_count DESC, updated_at DESC",
                params,
            ).fetchall()
        items = [self._serialize_service_row(r) for r in rows]
        q = (query or "").strip().lower()
        if q:
            items = [
                it for it in items
                if q in it["name"].lower()
                or q in it["slug"].lower()
                or q in it["base_url"].lower()
                or q in it["note"].lower()
                or any(q in tg.lower() for tg in it["tags"])
            ]
        return items

    def upsert_service(
        self,
        *,
        entry_id: str = "",
        name: str,
        slug: str = "",
        category: str = "crawler",
        base_url: str = "",
        auth_type: str = "bearer",
        auth_param: str = "",
        secret: str = "",
        extra_headers: dict[str, Any] | None = None,
        tags: Any = None,
        site_scope: str = "*",
        enabled: bool = True,
        note: str = "",
    ) -> dict[str, Any]:
        clean_name = (name or "").strip()[:80]
        if not clean_name:
            raise ValueError("接口名称不能为空")
        cat = (category or "other").strip().lower()
        if cat not in SERVICE_CATEGORIES:
            cat = "other"
        a_type = (auth_type or "bearer").strip().lower()
        if a_type not in SERVICE_AUTH_TYPES:
            raise ValueError(f"不支持的鉴权方式: {auth_type!r}")
        eff_param = (auth_param or "").strip()
        if not eff_param:
            eff_param = (
                "Authorization"
                if a_type in ("bearer", "basic")
                else ("x-api-key" if a_type == "header" else ("api_key" if a_type == "query" else ""))
            )
        if a_type in ("header", "bearer", "basic") and eff_param:
            if not _HEADER_NAME_RE.fullmatch(eff_param) or eff_param.lower() in _FORBIDDEN_CALLER_HEADERS:
                raise ValueError(f"鉴权请求头名称非法: {eff_param!r}")
        if a_type == "query" and eff_param and not re.fullmatch(r"[A-Za-z0-9_\-.]{1,64}", eff_param):
            raise ValueError(f"查询参数名称非法: {eff_param!r}")

        eff_base = _validate_https_api_base(base_url, allow_empty=True)
        clean_headers: dict[str, str] = {}
        seen_hdr_low: set[str] = set()
        auth_hdr_low = (eff_param or "authorization").lower() if a_type in ("bearer", "basic", "header") else ""
        if isinstance(extra_headers, dict):
            if len(extra_headers) > _MAX_EXTRA_HEADERS:
                raise ValueError(f"附加请求头数量不能超过 {_MAX_EXTRA_HEADERS} 项")
            for hk, hv in extra_headers.items():
                k = str(hk or "").strip()
                v = str(hv or "").strip()
                if not k or not v:
                    continue
                kl = k.lower()
                if not _HEADER_NAME_RE.fullmatch(k) or kl in _FORBIDDEN_CALLER_HEADERS or (auth_hdr_low and kl == auth_hdr_low):
                    raise ValueError(f"附加请求头名称非法: {k!r}")
                if "\r" in v or "\n" in v or "\x00" in v:
                    raise ValueError(f"请求头 {k!r} 包含非法字符")
                if kl in seen_hdr_low:
                    continue
                seen_hdr_low.add(kl)
                clean_headers[k] = v[:512]

        clean_tags = _normalize_tags(tags)
        eff_scope = _normalize_site_scope(site_scope)
        clean_secret = _validate_secret_value(secret, "外部接口密钥")
        clean_note = (note or "").strip()[:500]
        now = _now_ts()

        with self._lock, self._conn(write=True) as conn:
            existing = (
                conn.execute("SELECT * FROM external_services WHERE id = ?", (entry_id.strip(),)).fetchone()
                if entry_id.strip()
                else None
            )
            desired_slug = _normalize_slug(slug or (str(existing["slug"]) if existing else clean_name), "svc")

            # 自动确保 slug 唯一
            cand_slug = desired_slug
            suffix = 2
            while True:
                conflict = conn.execute(
                    "SELECT id FROM external_services WHERE slug = ?", (cand_slug,)
                ).fetchone()
                if not conflict or (existing and str(conflict["id"]) == str(existing["id"])):
                    break
                cand_slug = f"{desired_slug[:42]}_{suffix}"
                suffix += 1

            if existing is None:
                new_id = f"svc_{secrets.token_hex(5)}"
                sec_enc = protect_secret(clean_secret) if clean_secret else ""
                sec_hint = mask_secret(clean_secret) if clean_secret else ""
                conn.execute(
                    """
                    INSERT INTO external_services (
                        id, slug, name, category, base_url, auth_type, auth_param,
                        secret_enc, secret_hint, extra_headers_json, tags_json,
                        site_scope, enabled, note, use_count, last_used_at, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)
                    """,
                    (
                        new_id,
                        cand_slug,
                        clean_name,
                        cat,
                        eff_base,
                        a_type,
                        eff_param,
                        sec_enc,
                        sec_hint,
                        json.dumps(clean_headers, ensure_ascii=False),
                        json.dumps(clean_tags, ensure_ascii=False),
                        eff_scope,
                        1 if enabled else 0,
                        clean_note,
                        now,
                        now,
                    ),
                )
                row = conn.execute("SELECT * FROM external_services WHERE id = ?", (new_id,)).fetchone()
            else:
                eid = str(existing["id"])
                if clean_secret and clean_secret != "***" and clean_secret != str(existing["secret_hint"] or ""):
                    sec_enc = protect_secret(clean_secret)
                    sec_hint = mask_secret(clean_secret)
                else:
                    sec_enc = str(existing["secret_enc"] or "")
                    sec_hint = str(existing["secret_hint"] or "")
                conn.execute(
                    """
                    UPDATE external_services
                    SET slug = ?, name = ?, category = ?, base_url = ?, auth_type = ?, auth_param = ?,
                        secret_enc = ?, secret_hint = ?, extra_headers_json = ?, tags_json = ?,
                        site_scope = ?, enabled = ?, note = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        cand_slug,
                        clean_name,
                        cat,
                        eff_base,
                        a_type,
                        eff_param,
                        sec_enc,
                        sec_hint,
                        json.dumps(clean_headers, ensure_ascii=False),
                        json.dumps(clean_tags, ensure_ascii=False),
                        eff_scope,
                        1 if enabled else 0,
                        clean_note,
                        now,
                        eid,
                    ),
                )
                row = conn.execute("SELECT * FROM external_services WHERE id = ?", (eid,)).fetchone()
        return self._serialize_service_row(row)

    def delete_service(self, entry_id: str) -> bool:
        eid = (entry_id or "").strip()
        with self._lock, self._conn(write=True) as conn:
            cur = conn.execute("DELETE FROM external_services WHERE id = ?", (eid,))
            return cur.rowcount > 0

    def reveal_service_secret(self, entry_id: str) -> str:
        eid = (entry_id or "").strip()
        with self._lock, self._conn() as conn:
            row = conn.execute("SELECT secret_enc FROM external_services WHERE id = ?", (eid,)).fetchone()
        if not row:
            raise KeyError(f"未找到外部接口: {eid}")
        enc = str(row["secret_enc"] or "")
        return unprotect_secret(enc) if enc else ""

    def _resolve_service_row(self, service_ref: str) -> sqlite3.Row:
        raw = (service_ref or "").strip()
        m = re.fullmatch(r"\{\{vault:([a-zA-Z0-9_\-]+)\}\}", raw)
        key = m.group(1) if m else raw
        with self._lock, self._conn() as conn:
            row = conn.execute(
                "SELECT * FROM external_services WHERE id = ? OR lower(slug) = lower(?) LIMIT 1",
                (key, key),
            ).fetchone()
        if not row:
            raise KeyError(f"素材库中未找到外部接口: {key}")
        return row

    def call_service_http(
        self,
        service_ref: str,
        *,
        path: str = "",
        method: str = "GET",
        headers: dict[str, Any] | None = None,
        params: dict[str, Any] | None = None,
        json_body: Any = None,
        body: str | None = None,
        timeout: float = 25.0,
        max_bytes: int = _MAX_HTTP_RESPONSE_BYTES,
        record_usage: bool = True,
    ) -> dict[str, Any]:
        """受控同源外部 API 调用：密钥仅在本地执行层注入，严禁跨域名携带或回显明文。"""
        row = self._resolve_service_row(service_ref)
        if not int(row["enabled"] or 0):
            raise ValueError(f"外部接口 {row['slug']} 当前已停用")

        base_url = str(row["base_url"] or "").strip().rstrip("/")
        if not base_url:
            raise ValueError(f"外部接口 {row['slug']} 未配置 Base URL，无法发起 HTTP 调用")

        meth = (method or "GET").strip().upper()
        if meth not in _ALLOWED_HTTP_METHODS:
            raise ValueError(f"不支持的 HTTP 方法: {method!r}")

        # 构造目标 URL 并强制锁死与 base_url 同源 + 路径前缀边界（防提示词注入把密钥带往第三方或越界路径）
        req_path = (path or "").strip()
        if any(ch in req_path for ch in ("\r", "\n", "\t", "\x00")):
            raise ValueError("安全拦截：请求路径包含非法控制字符")
        base_parts = urlsplit(base_url)
        if (base_parts.scheme or "").lower() != "https" or base_parts.username is not None or base_parts.password is not None:
            raise ValueError("安全拦截：外部接口 Base URL 必须为不含 userinfo 的 HTTPS 地址")
        base_origin = _origin_tuple(base_parts)
        base_path_norm = base_parts.path.rstrip("/")

        if req_path.startswith(("http://", "https://")):
            cand_parts = urlsplit(req_path)
            if cand_parts.username is not None or cand_parts.password is not None:
                raise ValueError("安全拦截：请求 URL 禁止包含 userinfo")
            if _origin_tuple(cand_parts) != base_origin:
                raise ValueError("安全拦截：请求 URL 必须与该外部接口配置的 Base URL 同源")
            cand_url = req_path
        elif req_path:
            if req_path.startswith("?"):
                cand_url = f"{base_url}{req_path}"
            else:
                cand_url = f"{base_url}/{req_path.lstrip('/')}"
        else:
            cand_url = base_url

        split_cand = urlsplit(cand_url)
        raw_path_unquoted = urllib.parse.unquote(split_cand.path or "")
        if ".." in raw_path_unquoted.split("/"):
            raise ValueError("安全拦截：请求路径禁止包含目录穿越段 (..)")
        norm_path = posixpath.normpath(split_cand.path or "/")
        if not norm_path.startswith("/"):
            norm_path = "/" + norm_path
        if (split_cand.path or "").endswith("/") and norm_path != "/":
            norm_path += "/"
        if base_path_norm and not (norm_path == base_path_norm or norm_path.startswith(base_path_norm + "/")):
            raise ValueError("安全拦截：请求路径超出了接口配置的 Base URL 路径前缀")

        # 合并查询参数（限制参数数量）
        query_items: list[tuple[str, str]] = []
        if split_cand.query:
            query_items.extend(urllib.parse.parse_qsl(split_cand.query, keep_blank_values=True))
        if isinstance(params, dict):
            if len(params) > _MAX_CALLER_PARAMS:
                raise ValueError(f"查询参数数量不能超过 {_MAX_CALLER_PARAMS} 项")
            for pk, pv in params.items():
                if pv is None:
                    continue
                query_items.append((str(pk)[:128], str(pv)[:2048]))

        # 解密密钥并仅注入配置的鉴权位置（大小写无关去重，防止调用方覆盖或污染鉴权头/参数）
        secret_plain = unprotect_secret(str(row["secret_enc"])) if row["secret_enc"] else ""
        auth_type = str(row["auth_type"] or "bearer").lower()
        auth_param = str(row["auth_param"] or "").strip()
        extra_secret_variants: list[str] = []

        req_headers: dict[str, str] = {}
        hdr_case_map: dict[str, str] = {}

        def _set_hdr(name: str, val: str) -> None:
            nl = name.lower()
            old_key = hdr_case_map.get(nl)
            if old_key and old_key != name:
                req_headers.pop(old_key, None)
            hdr_case_map[nl] = name
            req_headers[name] = val

        _set_hdr("User-Agent", "RegisterHub-Vault/1.0")
        for hk, hv in _safe_json_loads_dict(row["extra_headers_json"]).items():
            _set_hdr(hk, hv)

        protected_hdr_lows = set(_FORBIDDEN_CALLER_HEADERS)
        if auth_type in ("bearer", "basic", "header"):
            protected_hdr_lows.add((auth_param or "authorization").lower())
        else:
            protected_hdr_lows.add("authorization")

        if isinstance(headers, dict):
            if len(headers) > _MAX_CALLER_HEADERS:
                raise ValueError(f"调用请求头数量不能超过 {_MAX_CALLER_HEADERS} 项")
            for hk, hv in headers.items():
                k = str(hk or "").strip()
                v = str(hv or "").strip()
                if not k or k.lower() in protected_hdr_lows:
                    continue
                if not _HEADER_NAME_RE.fullmatch(k) or any(ch in v for ch in ("\r", "\n", "\x00")):
                    continue
                _set_hdr(k, v[:1024])

        if secret_plain and auth_type != "none":
            if auth_type == "bearer":
                hdr_name = auth_param or "Authorization"
                val = secret_plain if secret_plain.lower().startswith("bearer ") else f"Bearer {secret_plain}"
                _set_hdr(hdr_name, val)
                extra_secret_variants.append(val)
            elif auth_type == "basic":
                hdr_name = auth_param or "Authorization"
                if secret_plain.lower().startswith("basic "):
                    val = secret_plain
                else:
                    b64 = base64.b64encode(secret_plain.encode("utf-8")).decode("ascii")
                    val = f"Basic {b64}"
                    extra_secret_variants.append(b64)
                _set_hdr(hdr_name, val)
                extra_secret_variants.append(val)
            elif auth_type == "header" and auth_param:
                _set_hdr(auth_param, secret_plain)
            elif auth_type == "query" and auth_param:
                ap_low = auth_param.lower()
                query_items = [(k, v) for k, v in query_items if k.lower() != ap_low]
                query_items.append((auth_param, secret_plain))

        final_query = urllib.parse.urlencode(query_items, doseq=True)
        final_url = urllib.parse.urlunsplit(
            ("https", base_parts.netloc, split_cand.path or "/", final_query, "")
        )
        validate_public_http_url(final_url, resolve_dns=True)

        data_bytes: bytes | None = None
        if json_body is not None:
            data_bytes = json.dumps(json_body, ensure_ascii=False).encode("utf-8")
            if "content-type" not in hdr_case_map:
                _set_hdr("Content-Type", "application/json")
        elif body is not None:
            data_bytes = str(body).encode("utf-8")
        if data_bytes is not None and len(data_bytes) > _MAX_OUTBOUND_BODY_BYTES:
            raise ValueError(f"请求体大小超过上限 ({_MAX_OUTBOUND_BODY_BYTES} 字节)")

        opener = _build_vault_opener(base_origin)
        t0 = time.perf_counter()
        cap = max(1024, min(_MAX_HTTP_RESPONSE_BYTES, int(max_bytes or _MAX_HTTP_RESPONSE_BYTES)))
        safe_display_url = _redact_secret_text(final_url, secret_plain, extra_variants=extra_secret_variants)

        status_code = 0
        resp_headers: dict[str, str] = {}
        raw_text = ""
        truncated = False
        err_text = ""

        try:
            req = urllib.request.Request(final_url, data=data_bytes, headers=req_headers, method=meth)
            with opener.open(req, timeout=max(3.0, min(60.0, float(timeout)))) as resp:
                status_code = int(getattr(resp, "status", 200) or 200)
                for hk in ("content-type", "x-ratelimit-remaining", "retry-after"):
                    hv = resp.headers.get(hk)
                    if hv:
                        resp_headers[hk] = _redact_secret_text(hv, secret_plain, extra_variants=extra_secret_variants)[:512]
                buf = resp.read(cap + 1)
                if len(buf) > cap:
                    truncated = True
                    buf = buf[:cap]
                raw_text = _redact_secret_text(
                    buf.decode("utf-8", errors="replace"),
                    secret_plain,
                    extra_variants=extra_secret_variants,
                )
        except urllib.error.HTTPError as exc:
            status_code = int(exc.code or 0)
            try:
                buf = exc.read(min(cap, 32768))
                raw_text = _redact_secret_text(
                    buf.decode("utf-8", errors="replace"),
                    secret_plain,
                    extra_variants=extra_secret_variants,
                )
            except Exception:
                raw_text = ""
            err_text = _strip_raw_secret(f"HTTP {status_code}", secret_plain, extra_variants=extra_secret_variants)
        except Exception as exc:
            err_text = _strip_raw_secret(f"{type(exc).__name__}: {exc}", secret_plain, extra_variants=extra_secret_variants)

        latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        if record_usage:
            now = _now_ts()
            with self._lock, self._conn(write=True) as conn:
                conn.execute(
                    "UPDATE external_services SET use_count = use_count + 1, last_used_at = ? WHERE id = ?",
                    (now, str(row["id"])),
                )

        parsed_json: Any = None
        if raw_text and raw_text.lstrip().startswith(("{", "[")):
            try:
                parsed_json = json.loads(raw_text)
            except ValueError:
                parsed_json = None

        ok = 200 <= status_code < 400 and not err_text
        return {
            "ok": ok,
            "service": str(row["slug"]),
            "method": meth,
            "url": safe_display_url,
            "status_code": status_code,
            "latency_ms": latency_ms,
            "headers": resp_headers,
            "json": parsed_json,
            "body": raw_text if parsed_json is None else raw_text[:4000],
            "truncated": truncated,
            "error": err_text,
        }

    def test_service(self, entry_id: str) -> dict[str, Any]:
        res = self.call_service_http(
            entry_id,
            path="",
            method="GET",
            timeout=12.0,
            max_bytes=8192,
            record_usage=False,
        )
        sc = int(res.get("status_code") or 0)
        # 很多 REST API 根路径 GET 会回 404/405/400，代表网络和 TLS 通畅；401/403 明确代表鉴权失败
        reachable = sc > 0 and sc not in (401, 403, 502, 503, 504)
        auth_failed = sc in (401, 403)
        return {
            "ok": bool(res["ok"] or reachable),
            "auth_failed": auth_failed,
            "status_code": sc,
            "latency_ms": res["latency_ms"],
            "error": (
                "鉴权被拒绝（HTTP 401/403），请检查 API Key 或鉴权方式"
                if auth_failed
                else res.get("error", "")
            ),
            "preview": str(res.get("body") or "")[:240],
        }

    # ------------------------------------------------------------------
    # 3. 主页与链接池 (link_pools)
    # ------------------------------------------------------------------

    @staticmethod
    def _serialize_link_row(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": str(row["id"]),
            "category": str(row["category"] or "other"),
            "value": str(row["value"]),
            "label": str(row["label"] or ""),
            "tags": _safe_json_loads_list(row["tags_json"]),
            "site_scope": str(row["site_scope"] or "*"),
            "status": str(row["status"] or "active"),
            "use_count": int(row["use_count"] or 0),
            "last_used_at": int(row["last_used_at"] or 0),
            "last_used_site": str(row["last_used_site"] or ""),
            "used_sites": _safe_json_loads_list(row["used_sites_json"]),
            "note": str(row["note"] or ""),
            "created_at": int(row["created_at"] or 0),
            "updated_at": int(row["updated_at"] or 0),
        }

    def list_links(
        self,
        *,
        category: str = "all",
        status: str = "all",
        query: str = "",
        limit: int = 500,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        cat = (category or "all").strip().lower()
        if cat and cat != "all":
            clauses.append("category = ?")
            params.append(cat)
        st = (status or "all").strip().lower()
        if st and st != "all":
            clauses.append("status = ?")
            params.append(st)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        lim = max(1, min(2000, int(limit or 500)))
        with self._lock, self._conn() as conn:
            rows = conn.execute(
                f"SELECT * FROM link_pools {where} ORDER BY status ASC, use_count ASC, updated_at DESC LIMIT ?",
                [*params, lim],
            ).fetchall()
        items = [self._serialize_link_row(r) for r in rows]
        q = (query or "").strip().lower()
        if q:
            items = [
                it for it in items
                if q in it["value"].lower()
                or q in it["label"].lower()
                or q in it["note"].lower()
                or q in it["site_scope"].lower()
                or any(q in tg.lower() for tg in it["tags"])
            ]
        return items

    def upsert_link(
        self,
        *,
        entry_id: str = "",
        category: str = "github",
        value: str,
        label: str = "",
        tags: Any = None,
        site_scope: str = "*",
        status: str = "active",
        note: str = "",
    ) -> dict[str, Any]:
        clean_val = (value or "").strip()
        if not clean_val:
            raise ValueError("链接或内容不能为空")
        if len(clean_val) > 2048:
            raise ValueError("单条链接长度不能超过 2048 字符")
        raw_cat = (category or "auto").strip().lower()
        cat = _infer_link_category(clean_val) if raw_cat == "auto" else raw_cat
        if cat not in LINK_CATEGORIES:
            cat = "other"
        eff_status = "disabled" if (status or "").strip().lower() == "disabled" else "active"
        clean_label = (label or "").strip()[:120]
        clean_tags = _normalize_tags(tags)
        eff_scope = _normalize_site_scope(site_scope)
        clean_note = (note or "").strip()[:300]
        now = _now_ts()

        with self._lock, self._conn(write=True) as conn:
            existing = (
                conn.execute("SELECT * FROM link_pools WHERE id = ?", (entry_id.strip(),)).fetchone()
                if entry_id.strip()
                else None
            )
            if existing is None:
                dup = conn.execute(
                    "SELECT * FROM link_pools WHERE category = ? AND value = ?",
                    (cat, clean_val),
                ).fetchone()
                if dup is not None:
                    eid = str(dup["id"])
                    conn.execute(
                        """
                        UPDATE link_pools
                        SET label = COALESCE(NULLIF(?, ''), label),
                            tags_json = ?, site_scope = ?, status = ?,
                            note = COALESCE(NULLIF(?, ''), note), updated_at = ?
                        WHERE id = ?
                        """,
                        (
                            clean_label,
                            json.dumps(clean_tags or _safe_json_loads_list(dup["tags_json"]), ensure_ascii=False),
                            eff_scope,
                            eff_status,
                            clean_note,
                            now,
                            eid,
                        ),
                    )
                    row = conn.execute("SELECT * FROM link_pools WHERE id = ?", (eid,)).fetchone()
                else:
                    new_id = f"lnk_{secrets.token_hex(5)}"
                    conn.execute(
                        """
                        INSERT INTO link_pools (
                            id, category, value, label, tags_json, site_scope, status,
                            use_count, last_used_at, last_used_site, used_sites_json,
                            note, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, '', '[]', ?, ?, ?)
                        """,
                        (
                            new_id,
                            cat,
                            clean_val,
                            clean_label,
                            json.dumps(clean_tags, ensure_ascii=False),
                            eff_scope,
                            eff_status,
                            clean_note,
                            now,
                            now,
                        ),
                    )
                    row = conn.execute("SELECT * FROM link_pools WHERE id = ?", (new_id,)).fetchone()
            else:
                eid = str(existing["id"])
                try:
                    conn.execute(
                        """
                        UPDATE link_pools
                        SET category = ?, value = ?, label = ?, tags_json = ?,
                            site_scope = ?, status = ?, note = ?, updated_at = ?
                        WHERE id = ?
                        """,
                        (
                            cat,
                            clean_val,
                            clean_label,
                            json.dumps(clean_tags, ensure_ascii=False),
                            eff_scope,
                            eff_status,
                            clean_note,
                            now,
                            eid,
                        ),
                    )
                except sqlite3.IntegrityError as exc:
                    raise ValueError(f"分类 {cat} 下已存在相同链接，请勿重复") from exc
                row = conn.execute("SELECT * FROM link_pools WHERE id = ?", (eid,)).fetchone()
        return self._serialize_link_row(row)

    def batch_import_links(
        self,
        text: str,
        *,
        category: str = "auto",
        tags: Any = None,
        site_scope: str = "*",
    ) -> dict[str, Any]:
        raw_text = text or ""
        if len(raw_text) > _MAX_BATCH_TEXT_CHARS:
            raise ValueError(f"批量导入文本超过大小上限 ({_MAX_BATCH_TEXT_CHARS} 字符)")
        raw_lines = [ln.strip() for ln in raw_text.splitlines() if ln.strip() and not ln.strip().startswith("#")]
        if not raw_lines:
            raise ValueError("导入内容为空，请每行粘贴一条链接或邀请码")
        if len(raw_lines) > _MAX_BATCH_LINES:
            raise ValueError(f"单次最多导入 {_MAX_BATCH_LINES} 条，当前 {len(raw_lines)} 条")

        clean_tags = _normalize_tags(tags)
        eff_scope = _normalize_site_scope(site_scope)
        raw_cat = (category or "auto").strip().lower()
        now = _now_ts()
        added = 0
        skipped = 0
        by_cat: dict[str, int] = {}

        with self._lock, self._conn(write=True) as conn:
            for line in raw_lines:
                label = ""
                val = line
                if "----" in line:
                    p0, p1 = line.split("----", 1)
                    val, label = p0.strip(), p1.strip()[:120]
                elif "|" in line:
                    p0, p1 = line.split("|", 1)
                    val, label = p0.strip(), p1.strip()[:120]
                if not val or len(val) > 2048:
                    skipped += 1
                    continue
                cat = _infer_link_category(val) if raw_cat == "auto" else raw_cat
                if cat not in LINK_CATEGORIES:
                    cat = "other"
                exists = conn.execute(
                    "SELECT 1 FROM link_pools WHERE category = ? AND value = ?", (cat, val)
                ).fetchone()
                if exists:
                    skipped += 1
                    continue
                new_id = f"lnk_{secrets.token_hex(5)}"
                conn.execute(
                    """
                    INSERT INTO link_pools (
                        id, category, value, label, tags_json, site_scope, status,
                        use_count, last_used_at, last_used_site, used_sites_json,
                        note, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, 'active', 0, 0, '', '[]', '', ?, ?)
                    """,
                    (
                        new_id,
                        cat,
                        val,
                        label,
                        json.dumps(clean_tags, ensure_ascii=False),
                        eff_scope,
                        now,
                        now,
                    ),
                )
                added += 1
                by_cat[cat] = by_cat.get(cat, 0) + 1
            total = conn.execute("SELECT COUNT(*) FROM link_pools").fetchone()[0]
        return {"added": added, "skipped": skipped, "total": total, "by_category": by_cat}

    def delete_link(self, entry_id: str) -> bool:
        eid = (entry_id or "").strip()
        with self._lock, self._conn(write=True) as conn:
            cur = conn.execute("DELETE FROM link_pools WHERE id = ?", (eid,))
            return cur.rowcount > 0

    def reset_link_usage(self, *, entry_id: str = "", category: str = "") -> int:
        with self._lock, self._conn(write=True) as conn:
            if entry_id.strip():
                cur = conn.execute(
                    "UPDATE link_pools SET use_count = 0, last_used_at = 0, last_used_site = '', used_sites_json = '[]' WHERE id = ?",
                    (entry_id.strip(),),
                )
            elif category.strip() and category.strip().lower() != "all":
                cur = conn.execute(
                    "UPDATE link_pools SET use_count = 0, last_used_at = 0, last_used_site = '', used_sites_json = '[]' WHERE category = ?",
                    (category.strip().lower(),),
                )
            else:
                cur = conn.execute(
                    "UPDATE link_pools SET use_count = 0, last_used_at = 0, last_used_site = '', used_sites_json = '[]'"
                )
            return int(cur.rowcount or 0)

    def pick_link(
        self,
        *,
        category: str = "github",
        tag: str = "",
        site: str = "",
        mode: str = "least_used",
        avoid_same_site: bool = True,
        mark_used: bool = True,
    ) -> dict[str, Any]:
        """原子抽取一条跨站可复用主页/链接；优先挑当前站点未用过的条目，不同站点可自由复用。"""
        cat = (category or "").strip().lower()
        want_tag = (tag or "").strip().lower()
        norm_site = (site or "").strip().lower()
        pick_mode = (mode or "least_used").strip().lower()
        if pick_mode not in ("least_used", "next", "random"):
            pick_mode = "least_used"

        with self._lock, self._conn(write=bool(mark_used)) as conn:
            if cat and cat != "all":
                rows = conn.execute(
                    "SELECT * FROM link_pools WHERE status = 'active' AND category = ?",
                    (cat,),
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM link_pools WHERE status = 'active'").fetchall()

            candidates = [self._serialize_link_row(r) for r in rows]
            if want_tag:
                candidates = [c for c in candidates if any(t.lower() == want_tag for t in c["tags"])]
            if norm_site:
                candidates = [c for c in candidates if _site_matches_scope(norm_site, c["site_scope"])]

            if not candidates:
                return {"ok": False, "item": None, "error": "当前条件下素材库无可用链接"}

            fresh_for_site = (
                [c for c in candidates if norm_site not in [u.lower() for u in c["used_sites"]]]
                if (avoid_same_site and norm_site)
                else candidates
            )
            reused_on_same_site = False
            bucket = fresh_for_site
            if not bucket:
                bucket = candidates
                reused_on_same_site = bool(norm_site)

            if pick_mode == "random":
                chosen = secrets.choice(bucket)
            elif pick_mode == "next":
                bucket.sort(key=lambda c: (c["last_used_at"], c["use_count"], c["created_at"], c["id"]))
                chosen = bucket[0]
            else:
                bucket.sort(key=lambda c: (c["use_count"], c["last_used_at"], c["created_at"], c["id"]))
                chosen = bucket[0]

            if mark_used:
                now = _now_ts()
                used_sites = list(chosen["used_sites"])
                if norm_site and norm_site not in [u.lower() for u in used_sites]:
                    used_sites.append(norm_site)
                    if len(used_sites) > 200:
                        used_sites = used_sites[-200:]
                conn.execute(
                    """
                    UPDATE link_pools
                    SET use_count = use_count + 1,
                        last_used_at = ?,
                        last_used_site = ?,
                        used_sites_json = ?,
                        updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        now,
                        norm_site or chosen["last_used_site"],
                        json.dumps(used_sites, ensure_ascii=False),
                        now,
                        chosen["id"],
                    ),
                )
                refreshed = conn.execute("SELECT * FROM link_pools WHERE id = ?", (chosen["id"],)).fetchone()
                chosen = self._serialize_link_row(refreshed)

        remaining_fresh = max(0, len(fresh_for_site) - (1 if (mark_used and not reused_on_same_site and norm_site) else 0))
        return {
            "ok": True,
            "item": chosen,
            "value": chosen["value"],
            "reused_on_same_site": reused_on_same_site,
            "remaining_fresh_for_site": remaining_fresh,
            "pool_total": len(candidates),
        }

    # ------------------------------------------------------------------
    # 4. 常用资料与凭据 (reusable_items: text / kv / account / totp)
    # ------------------------------------------------------------------

    @staticmethod
    def _serialize_item_row(row: sqlite3.Row) -> dict[str, Any]:
        kind = str(row["kind"] or "text")
        return {
            "id": str(row["id"]),
            "slug": str(row["slug"]),
            "kind": kind,
            "title": str(row["title"]),
            "account_or_key": str(row["account_or_key"] or ""),
            "content": str(row["content"] or "") if kind in ("text", "kv") else "",
            "has_secret": bool(row["secret_enc"]),
            "secret_hint": str(row["secret_hint"] or ""),
            "allow_agent_read": bool(row["allow_agent_read"]) if kind == "account" else (kind in ("text", "kv")),
            "tags": _safe_json_loads_list(row["tags_json"]),
            "site_scope": str(row["site_scope"] or "*"),
            "enabled": bool(row["enabled"]),
            "note": str(row["note"] or ""),
            "use_count": int(row["use_count"] or 0),
            "last_used_at": int(row["last_used_at"] or 0),
            "created_at": int(row["created_at"] or 0),
            "updated_at": int(row["updated_at"] or 0),
        }

    def list_items(
        self,
        *,
        kind: str = "all",
        query: str = "",
        enabled_only: bool = False,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        k = (kind or "all").strip().lower()
        if k and k != "all":
            clauses.append("kind = ?")
            params.append(k)
        if enabled_only:
            clauses.append("enabled = 1")
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        with self._lock, self._conn() as conn:
            rows = conn.execute(
                f"SELECT * FROM reusable_items {where} ORDER BY enabled DESC, use_count DESC, updated_at DESC",
                params,
            ).fetchall()
        items = [self._serialize_item_row(r) for r in rows]
        q = (query or "").strip().lower()
        if q:
            items = [
                it for it in items
                if q in it["title"].lower()
                or q in it["slug"].lower()
                or q in it["account_or_key"].lower()
                or q in it["content"].lower()
                or q in it["note"].lower()
                or any(q in tg.lower() for tg in it["tags"])
            ]
        return items

    def upsert_item(
        self,
        *,
        entry_id: str = "",
        kind: str = "text",
        title: str,
        slug: str = "",
        account_or_key: str = "",
        content: str = "",
        secret: str = "",
        allow_agent_read: bool = False,
        tags: Any = None,
        site_scope: str = "*",
        enabled: bool = True,
        note: str = "",
    ) -> dict[str, Any]:
        clean_title = (title or "").strip()[:100]
        if not clean_title:
            raise ValueError("资料标题不能为空")
        eff_kind = (kind or "text").strip().lower()
        if eff_kind not in ITEM_KINDS:
            raise ValueError(f"不支持的资料类型: {kind!r}")

        clean_acct = (account_or_key or "").strip()[:200]
        clean_content = (content or "").strip()[:8000] if eff_kind in ("text", "kv") else ""
        clean_secret = _validate_secret_value(secret, "资料密钥")
        clean_tags = _normalize_tags(tags)
        eff_scope = _normalize_site_scope(site_scope)
        clean_note = (note or "").strip()[:400]
        now = _now_ts()

        with self._lock, self._conn(write=True) as conn:
            existing = (
                conn.execute("SELECT * FROM reusable_items WHERE id = ?", (entry_id.strip(),)).fetchone()
                if entry_id.strip()
                else None
            )
            desired_slug = _normalize_slug(slug or (str(existing["slug"]) if existing else clean_title), eff_kind)
            cand_slug = desired_slug
            suffix = 2
            while True:
                conflict = conn.execute("SELECT id FROM reusable_items WHERE slug = ?", (cand_slug,)).fetchone()
                if not conflict or (existing and str(conflict["id"]) == str(existing["id"])):
                    break
                cand_slug = f"{desired_slug[:42]}_{suffix}"
                suffix += 1

            if existing is None:
                if eff_kind == "totp" and clean_secret and clean_secret != "***":
                    clean_secret = _normalize_totp_base32(clean_secret)
                if eff_kind in ("text", "kv") and not clean_content:
                    raise ValueError("文本/字段资料内容不能为空")
                if eff_kind == "totp" and not clean_secret:
                    raise ValueError("2FA 条目必须填写 Base32 密钥或 otpauth:// 链接")
                if eff_kind == "account" and not clean_acct and not clean_secret:
                    raise ValueError("可复用账号/凭据至少需填写账号标识或密钥")
                new_id = f"itm_{secrets.token_hex(5)}"
                sec_enc = protect_secret(clean_secret) if (eff_kind in ("account", "totp") and clean_secret) else ""
                sec_hint = mask_secret(clean_secret) if (eff_kind in ("account", "totp") and clean_secret) else ""
                conn.execute(
                    """
                    INSERT INTO reusable_items (
                        id, slug, kind, title, account_or_key, content,
                        secret_enc, secret_hint, allow_agent_read, tags_json,
                        site_scope, enabled, note, use_count, last_used_at, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)
                    """,
                    (
                        new_id,
                        cand_slug,
                        eff_kind,
                        clean_title,
                        clean_acct,
                        clean_content,
                        sec_enc,
                        sec_hint,
                        1 if (eff_kind == "account" and allow_agent_read) else 0,
                        json.dumps(clean_tags, ensure_ascii=False),
                        eff_scope,
                        1 if enabled else 0,
                        clean_note,
                        now,
                        now,
                    ),
                )
                row = conn.execute("SELECT * FROM reusable_items WHERE id = ?", (new_id,)).fetchone()
            else:
                eid = str(existing["id"])
                same_kind = str(existing["kind"] or "") == eff_kind
                if eff_kind in ("text", "kv") and not clean_content:
                    raise ValueError("文本/字段资料内容不能为空")
                if eff_kind in ("account", "totp"):
                    is_fresh_secret = bool(
                        clean_secret
                        and clean_secret != "***"
                        and clean_secret != str(existing["secret_hint"] or "")
                    )
                    if is_fresh_secret:
                        eff_sec = _normalize_totp_base32(clean_secret) if eff_kind == "totp" else clean_secret
                        sec_enc = protect_secret(eff_sec)
                        sec_hint = mask_secret(eff_sec)
                    elif same_kind:
                        sec_enc = str(existing["secret_enc"] or "")
                        sec_hint = str(existing["secret_hint"] or "")
                    else:
                        sec_enc = ""
                        sec_hint = ""
                    if eff_kind == "totp" and not sec_enc:
                        raise ValueError("2FA 条目必须填写 Base32 密钥或 otpauth:// 链接")
                    if eff_kind == "account" and not clean_acct and not sec_enc:
                        raise ValueError("可复用账号/凭据至少需填写账号标识或密钥")
                else:
                    sec_enc = ""
                    sec_hint = ""
                conn.execute(
                    """
                    UPDATE reusable_items
                    SET slug = ?, kind = ?, title = ?, account_or_key = ?, content = ?,
                        secret_enc = ?, secret_hint = ?, allow_agent_read = ?, tags_json = ?,
                        site_scope = ?, enabled = ?, note = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        cand_slug,
                        eff_kind,
                        clean_title,
                        clean_acct,
                        clean_content,
                        sec_enc,
                        sec_hint,
                        1 if (eff_kind == "account" and allow_agent_read) else 0,
                        json.dumps(clean_tags, ensure_ascii=False),
                        eff_scope,
                        1 if enabled else 0,
                        clean_note,
                        now,
                        eid,
                    ),
                )
                row = conn.execute("SELECT * FROM reusable_items WHERE id = ?", (eid,)).fetchone()
        return self._serialize_item_row(row)

    def delete_item(self, entry_id: str) -> bool:
        eid = (entry_id or "").strip()
        with self._lock, self._conn(write=True) as conn:
            cur = conn.execute("DELETE FROM reusable_items WHERE id = ?", (eid,))
            return cur.rowcount > 0

    def reveal_item_secret(self, entry_id: str) -> str:
        eid = (entry_id or "").strip()
        with self._lock, self._conn() as conn:
            row = conn.execute("SELECT secret_enc FROM reusable_items WHERE id = ?", (eid,)).fetchone()
        if not row:
            raise KeyError(f"未找到资料条目: {eid}")
        enc = str(row["secret_enc"] or "")
        return unprotect_secret(enc) if enc else ""

    def get_item_totp(self, id_or_slug: str) -> dict[str, Any]:
        key = (id_or_slug or "").strip()
        with self._lock, self._conn(write=True) as conn:
            row = conn.execute(
                "SELECT * FROM reusable_items WHERE (id = ? OR lower(slug) = lower(?)) AND kind = 'totp' LIMIT 1",
                (key, key),
            ).fetchone()
            if not row:
                raise KeyError(f"未找到 2FA 条目: {key}")
            if not int(row["enabled"] or 0):
                raise ValueError(f"2FA 条目 {row['slug']} 当前已停用")
            secret_plain = unprotect_secret(str(row["secret_enc"] or ""))
            totp = compute_totp_code(secret_plain)
            conn.execute(
                "UPDATE reusable_items SET use_count = use_count + 1, last_used_at = ? WHERE id = ?",
                (_now_ts(), str(row["id"])),
            )
        return {
            "ok": True,
            "id": str(row["id"]),
            "slug": str(row["slug"]),
            "title": str(row["title"]),
            "account": str(row["account_or_key"] or ""),
            **totp,
        }

    def get_reusable_item_for_agent(self, id_or_slug: str) -> dict[str, Any]:
        """Agent 读取单条常用资料：text/kv 直接返回内容；totp 返回当前 6 位码；account 仅在用户显式放行时返回凭据。"""
        key = (id_or_slug or "").strip()
        with self._lock, self._conn(write=True) as conn:
            row = conn.execute(
                "SELECT * FROM reusable_items WHERE id = ? OR lower(slug) = lower(?) LIMIT 1",
                (key, key),
            ).fetchone()
            if not row:
                raise KeyError(f"素材库中未找到资料条目: {key}")
            if not int(row["enabled"] or 0):
                raise ValueError(f"资料条目 {row['slug']} 当前已停用")
            kind = str(row["kind"] or "text")
            now = _now_ts()
            conn.execute(
                "UPDATE reusable_items SET use_count = use_count + 1, last_used_at = ? WHERE id = ?",
                (now, str(row["id"])),
            )
            item = self._serialize_item_row(row)
            item["use_count"] = int(item.get("use_count") or 0) + 1
            item["last_used_at"] = now
            if kind == "totp" or (kind == "account" and not int(row["allow_agent_read"] or 0)):
                item["secret_hint"] = ""
            out: dict[str, Any] = {"ok": True, "item": item}
            if kind == "totp":
                secret_plain = unprotect_secret(str(row["secret_enc"] or ""))
                out["totp"] = compute_totp_code(secret_plain)
            elif kind == "account":
                if int(row["allow_agent_read"] or 0) and row["secret_enc"]:
                    out["secret"] = unprotect_secret(str(row["secret_enc"]))
                else:
                    out["secret_protected"] = True
                    out["hint"] = "该凭据默认保护，未开启「允许 Agent 读取明文」；如需直接读取请由用户在素材库手动授权。"
        return out

    # ------------------------------------------------------------------
    # 5. Agent 只读全景检索（零明文密钥）
    # ------------------------------------------------------------------

    def agent_list_catalog(
        self,
        *,
        section: str = "all",
        category: str = "",
        tag: str = "",
        query: str = "",
        site: str = "",
    ) -> dict[str, Any]:
        """为 Agent 返回结构化可用素材目录（绝不包含任何明文密钥）。"""
        sec = (section or "all").strip().lower()
        cat = (category or "").strip().lower()
        want_tag = (tag or "").strip().lower()
        q = (query or "").strip().lower()
        norm_site = (site or "").strip().lower()
        result: dict[str, Any] = {"ok": True, "summary": self.get_summary()}

        if sec in ("all", "captcha"):
            caps = [c for c in self.list_captcha_providers() if c["enabled"]]
            if q:
                caps = [c for c in caps if q in c["name"].lower() or q in c["provider"].lower()]
            result["captcha_providers"] = [
                {
                    "id": c["id"],
                    "provider": c["provider"],
                    "name": c["name"],
                    "is_default": c["is_default"],
                    "balance": c["balance"],
                    "currency": c["currency"],
                    "has_key": c["has_key"],
                    "note": c["note"],
                }
                for c in caps
            ]

        if sec in ("all", "services", "api"):
            svcs = self.list_services(category=cat or "all", query=q, enabled_only=True)
            if want_tag:
                svcs = [s for s in svcs if any(t.lower() == want_tag for t in s["tags"])]
            if norm_site:
                svcs = [s for s in svcs if _site_matches_scope(norm_site, s["site_scope"])]
            result["external_services"] = [
                {
                    "slug": s["slug"],
                    "vault_ref": s["vault_ref"],
                    "name": s["name"],
                    "category": s["category"],
                    "base_url": s["base_url"],
                    "auth_type": s["auth_type"],
                    "has_secret": s["has_secret"],
                    "tags": s["tags"],
                    "site_scope": s["site_scope"],
                    "note": s["note"],
                }
                for s in svcs[:50]
            ]

        if sec in ("all", "links", "pool"):
            links = self.list_links(category=cat or "all", status="active", query=q, limit=500)
            if want_tag:
                links = [l for l in links if any(t.lower() == want_tag for t in l["tags"])]
            if norm_site:
                links = [l for l in links if _site_matches_scope(norm_site, l["site_scope"])]
            pools: dict[str, dict[str, Any]] = {}
            for l in links:
                lc = l["category"]
                bucket = pools.setdefault(lc, {"category": lc, "total": 0, "fresh_for_site": 0, "samples": []})
                bucket["total"] += 1
                if not norm_site or norm_site not in [u.lower() for u in l["used_sites"]]:
                    bucket["fresh_for_site"] += 1
                if len(bucket["samples"]) < 3:
                    bucket["samples"].append({"value": l["value"], "label": l["label"], "tags": l["tags"]})
            result["link_pools"] = list(pools.values())

        if sec in ("all", "items", "snippets"):
            items = self.list_items(kind=cat or "all", query=q, enabled_only=True)
            if want_tag:
                items = [i for i in items if any(t.lower() == want_tag for t in i["tags"])]
            if norm_site:
                items = [i for i in items if _site_matches_scope(norm_site, i["site_scope"])]
            result["reusable_items"] = [
                {
                    "slug": i["slug"],
                    "kind": i["kind"],
                    "title": i["title"],
                    "account_or_key": i["account_or_key"],
                    "preview": (i["content"][:160] + ("…" if len(i["content"]) > 160 else ""))
                    if i["kind"] in ("text", "kv")
                    else "",
                    "allow_agent_read": i["allow_agent_read"],
                    "tags": i["tags"],
                    "site_scope": i["site_scope"],
                    "note": i["note"],
                }
                for i in items[:50]
            ]

        return result


    def get_overview(self) -> dict[str, Any]:
        return {
            "summary": self.get_summary(),
            "captcha_presets": list(CAPTCHA_PROVIDER_PRESETS.values()),
            "service_presets": list(SERVICE_PRESETS),
            "service_categories": list(SERVICE_CATEGORIES),
            "service_auth_types": list(SERVICE_AUTH_TYPES),
            "link_categories": list(LINK_CATEGORIES),
            "item_kinds": list(ITEM_KINDS),
        }


_GLOBAL_VAULT_LOCK = threading.Lock()
_GLOBAL_VAULT_STORES: dict[str, ResourceVaultStore] = {}


def get_resource_vault(db_path: str | Path = DEFAULT_RESOURCE_VAULT_DB) -> ResourceVaultStore:
    resolved = Path(db_path).resolve()
    key = str(resolved)
    with _GLOBAL_VAULT_LOCK:
        store = _GLOBAL_VAULT_STORES.get(key)
        if store is None or not resolved.exists():
            store = ResourceVaultStore(resolved)
            _GLOBAL_VAULT_STORES[key] = store
        return store


__all__ = [
    "CAPTCHA_PROVIDER_PRESETS",
    "DEFAULT_RESOURCE_VAULT_DB",
    "ITEM_KINDS",
    "LINK_CATEGORIES",
    "ResourceVaultStore",
    "SERVICE_AUTH_TYPES",
    "SERVICE_CATEGORIES",
    "SERVICE_PRESETS",
    "compute_totp_code",
    "get_resource_vault",
]
