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
from concurrent.futures import ThreadPoolExecutor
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


def _secret_fingerprint(raw: str) -> str:
    clean = (raw or "").strip()
    if not clean:
        return ""
    return hashlib.sha256(clean.encode("utf-8")).hexdigest()[:32]


def _parse_key_lines(text: str, *, label_name: str = "密钥") -> tuple[list[tuple[str, str]], int]:
    """解析批量密钥文本：每行一条，支持 `key`、`key | 备注`、`key----备注`，返回 ([(key, label)], invalid_count)。"""
    raw_text = text or ""
    if len(raw_text) > _MAX_BATCH_TEXT_CHARS:
        raise ValueError(f"批量导入文本超过大小上限 ({_MAX_BATCH_TEXT_CHARS} 字符)")
    raw_lines = [ln.strip() for ln in raw_text.splitlines() if ln.strip() and not ln.strip().startswith("#")]
    if not raw_lines:
        raise ValueError(f"导入内容为空，请每行粘贴一条{label_name}")
    if len(raw_lines) > _MAX_BATCH_LINES:
        raise ValueError(f"单次最多导入 {_MAX_BATCH_LINES} 条，当前 {len(raw_lines)} 条")
    out: list[tuple[str, str]] = []
    invalid = 0
    for line in raw_lines:
        lbl = ""
        val = line
        if "----" in line:
            p0, p1 = line.split("----", 1)
            val, lbl = p0.strip(), p1.strip()[:80]
        elif "|" in line:
            p0, p1 = line.split("|", 1)
            val, lbl = p0.strip(), p1.strip()[:80]
        if not val or len(val) > _MAX_SECRET_LEN or any(ch in val for ch in ("\r", "\n", "\x00")):
            invalid += 1
            continue
        out.append((val, lbl))
    return out, invalid


def _collect_secret_variants(raw_secret: str, extra_variants: list[str] | None = None) -> list[str]:
    candidates: list[str] = []
    raw_seeds = [str(raw_secret or "").strip()]
    if extra_variants:
        raw_seeds.extend(str(v or "").strip() for v in extra_variants)
    expanded_seeds: list[str] = []
    for sec in raw_seeds:
        if not sec or len(sec) < 4:
            continue
        expanded_seeds.append(sec)
        low = sec.lower()
        if low.startswith(("bearer ", "basic ")):
            bare = sec.split(" ", 1)[1].strip()
            if len(bare) >= 4:
                expanded_seeds.append(bare)
                if low.startswith("basic "):
                    try:
                        decoded = base64.b64decode(bare).decode("utf-8", errors="ignore").strip()
                        if len(decoded) >= 4:
                            expanded_seeds.append(decoded)
                    except Exception:
                        pass
    for sec in expanded_seeds:
        candidates.append(sec)
        for enc in (urllib.parse.quote(sec, safe=""), urllib.parse.quote_plus(sec)):
            if enc and len(enc) >= 4:
                candidates.append(enc)
        try:
            j_esc = json.dumps(sec)[1:-1]
            if j_esc and len(j_esc) >= 4:
                candidates.append(j_esc)
                php_esc = j_esc.replace("/", r"\/")
                if php_esc != j_esc:
                    candidates.append(php_esc)
                go_esc = (
                    j_esc.replace("&", r"\u0026")
                    .replace("<", r"\u003c")
                    .replace(">", r"\u003e")
                )
                if go_esc != j_esc:
                    candidates.append(go_esc)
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


def _redact_json_obj(obj: Any, variants: list[str]) -> Any:
    r"""递归对 json.loads 解码后的字符串字段做二次脱敏（防 \/ 或 \u0026 等转义绕过）。"""
    if not variants:
        return obj
    if isinstance(obj, str):
        out = obj
        for v in variants:
            if v in out:
                out = out.replace(v, "***")
        return out
    if isinstance(obj, list):
        return [_redact_json_obj(x, variants) for x in obj]
    if isinstance(obj, dict):
        return {k: _redact_json_obj(v, variants) for k, v in obj.items()}
    return obj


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


_TRACKING_QUERY_PARAMS = frozenset({
    "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
    "fbclid", "gclid", "mc_cid", "mc_eid", "ref_src",
})
_CARD_PREFIX_LABEL_RE = re.compile(
    r"(?:卡号|银行卡|信用卡|虚拟卡|card\s*(?:no\.?|num(?:ber)?)?|pan)\s*[:：=]?",
    re.I,
)
_CARD_EXP_LABEL_RE = re.compile(
    r"(?:有效期|到期日?|exp(?:iry|iration)?(?:\s*date)?|valid\s*thru)\s*[:：=]?",
    re.I,
)
_CARD_CVV_LABEL_RE = re.compile(r"(?:cvv2?|cvc2?|csc|security\s*code|安全码)\s*[:：=]?", re.I)
_CARD_NUM_CAND_RE = re.compile(
    r"(?<![A-Za-z0-9_])(?<![A-Za-z0-9]-)"
    r"(\d{4}[ -]\d{4}[ -]\d{4}[ -]\d{4}|\d{4}[ -]\d{6}[ -]\d{5}|\d{4}[ -]\d{4}[ -]\d{4}[ -]\d{1,3}|\d{13,19})"
    r"(?![A-Za-z0-9_])(?!-[A-Za-z])"
)
_SENSITIVE_ENV_KEY_RE = re.compile(
    r"(?:^|_)(?:api_?key|key|secret|token|password|passwd|pwd|auth|cookie|bearer|credential|cvv|card|private)(?:$|_)",
    re.I,
)
_SECRET_VALUE_PREFIX_RE = re.compile(
    r"^(?:sk-|pk_|rk_|AIza|ghp_|gho_|github_pat_|xox[baprs]-|fc-|tvly-|jina_|apify_api_|CAP-|eyJ[A-Za-z0-9_-]{10,}\.)",
    re.I,
)
_CARD_EXP_RE = re.compile(r"(?<!\d)(0?[1-9]|1[0-2])\s*[/\-]\s*(20\d{2}|\d{2})(?!\d)")
_CARD_EXP_YM_RE = re.compile(r"(?<!\d)(20\d{2})\s*[/\-]\s*(0?[1-9]|1[0-2])(?!\d)")
_LABELED_SERVICE_ALIASES: dict[str, str] = {
    "firecrawl": "firecrawl",
    "jina": "jina_reader",
    "jina_reader": "jina_reader",
    "scrapingbee": "scrapingbee",
    "apify": "apify",
    "tavily": "tavily",
    "exa": "exa",
    "serpapi": "serpapi",
    "github": "github_api",
    "github_api": "github_api",
    "cloudflare": "cloudflare_api",
    "cloudflare_api": "cloudflare_api",
}
_LABELED_CAPTCHA_ALIASES: dict[str, str] = {
    "yescaptcha": "yescaptcha",
    "2captcha": "2captcha",
    "twocaptcha": "2captcha",
    "capsolver": "capsolver",
}
_SERVICE_PRESET_BY_SLUG: dict[str, dict[str, str]] = {p["slug"]: p for p in SERVICE_PRESETS}


def _luhn_check(digits: str) -> bool:
    if not digits or not digits.isdigit() or not (13 <= len(digits) <= 19):
        return False
    total = 0
    rev = digits[::-1]
    for i, ch in enumerate(rev):
        d = ord(ch) - 48
        if i % 2 == 1:
            d *= 2
            if d > 9:
                d -= 9
        total += d
    return (total % 10) == 0


def _detect_card_brand(digits: str) -> str:
    if digits.startswith("4"):
        return "Visa"
    if len(digits) >= 2 and digits[:2] in ("34", "37"):
        return "Amex"
    if len(digits) >= 4:
        p2 = int(digits[:2])
        p4 = int(digits[:4])
        if 51 <= p2 <= 55 or 2221 <= p4 <= 2720:
            return "Mastercard"
        if p4 == 6011 or digits.startswith("65") or (644 <= int(digits[:3]) <= 649):
            return "Discover"
        if 3528 <= p4 <= 3589:
            return "JCB"
    if digits.startswith("62"):
        return "UnionPay"
    return "Card"


def _mask_card_digits(digits: str) -> str:
    if len(digits) <= 8:
        return mask_secret(digits)
    return f"{digits[:4]}****{digits[-4:]}"


def _parse_card_line(line: str, *, strict_auto: bool = True) -> dict[str, Any] | None:
    """解析并规范化卡片行，支持 `4242... | 12/28 | 123`、`----`、空格/逗号分隔与中文标签。"""
    s = (line or "").strip()
    if not s or "://" in s or "@" in s:
        return None
    if strict_auto and re.search(r"\b(?:sk-|fc-|tvly-|jina_|ghp_|github_pat_|apify_api_|cap-)", s, re.I):
        return None
    has_card_label = bool(
        _CARD_PREFIX_LABEL_RE.search(s) or _CARD_EXP_LABEL_RE.search(s) or _CARD_CVV_LABEL_RE.search(s)
    )
    cleaned = _CARD_PREFIX_LABEL_RE.sub(" | ", s)
    cleaned = _CARD_EXP_LABEL_RE.sub(" | ", cleaned)
    cleaned = _CARD_CVV_LABEL_RE.sub(" | ", cleaned)

    # 寻找首个 13~19 位卡号候选（绝不跨空白/----吞并后续有效期或 CVV）
    card_digits = ""
    card_span = (-1, -1)
    for m in _CARD_NUM_CAND_RE.finditer(cleaned):
        raw_seg = m.group(1)
        digits = re.sub(r"\D", "", raw_seg)
        if 13 <= len(digits) <= 19:
            card_digits = digits
            card_span = m.span(1)
            break
    if not card_digits:
        return None

    rest = (cleaned[: card_span[0]] + " | " + cleaned[card_span[1] :]).strip()
    exp_mm = ""
    exp_yy = ""
    m_exp = _CARD_EXP_RE.search(rest)
    if m_exp:
        exp_mm = f"{int(m_exp.group(1)):02d}"
        yr = m_exp.group(2)
        exp_yy = yr[-2:]
        rest = (rest[: m_exp.start()] + " | " + rest[m_exp.end() :]).strip()
    else:
        m_ym = _CARD_EXP_YM_RE.search(rest)
        if m_ym:
            exp_yy = m_ym.group(1)[-2:]
            exp_mm = f"{int(m_ym.group(2)):02d}"
            rest = (rest[: m_ym.start()] + " | " + rest[m_ym.end() :]).strip()

    # 拆分剩余字段以提取分列年月（如 `| 12 | 2028 | 123`、`/12/28/123` 或中文逗号分隔）和 CVV
    raw_tokens = [
        t.strip().strip("-")
        for t in re.split(r"(?:----|[\|,;/，；、\t]+|\s{2,}|\s+)", rest)
        if t.strip().strip("-")
    ]
    leftover: list[str] = []
    cvv = ""
    i = 0
    while i < len(raw_tokens):
        tok = raw_tokens[i]
        if (not exp_mm) and tok.isdigit() and 1 <= int(tok) <= 12 and len(tok) <= 2 and i + 1 < len(raw_tokens):
            nxt = raw_tokens[i + 1]
            if nxt.isdigit() and ((len(nxt) == 2 and int(nxt) >= 24) or (len(nxt) == 4 and 2024 <= int(nxt) <= 2099)):
                exp_mm = f"{int(tok):02d}"
                exp_yy = nxt[-2:]
                i += 2
                continue
        if (not cvv) and tok.isdigit() and len(tok) in (3, 4):
            cvv = tok
            i += 1
            continue
        leftover.append(tok)
        i += 1

    luhn_ok = _luhn_check(card_digits)
    has_exp = bool(exp_mm and exp_yy)
    has_cvv = bool(cvv)
    if strict_auto:
        if not (has_exp and has_cvv) and not (has_card_label and (has_exp or has_cvv or luhn_ok)):
            if not (luhn_ok and (has_exp or has_cvv) and len(card_digits) in (15, 16)):
                return None

    brand = _detect_card_brand(card_digits)
    exp_str = f"{exp_mm}/{exp_yy}" if has_exp else ""
    extra = " ".join(leftover).strip()[:160]
    masked = _mask_card_digits(card_digits)
    parts = [card_digits]
    if exp_str:
        parts.append(exp_str)
    if cvv:
        parts.append(cvv)
    if extra:
        parts.append(extra)
    formatted_secret = " | ".join(parts)
    display_key = f"{masked} | {exp_str}" if exp_str else masked
    title = f"{brand} {masked}" + (f" ({exp_str})" if exp_str else "")
    return {
        "digits": card_digits,
        "brand": brand,
        "exp": exp_str,
        "cvv": cvv,
        "extra": extra,
        "luhn_ok": luhn_ok,
        "masked": masked,
        "display_key": display_key,
        "hint": display_key,
        "title": title,
        "formatted_secret": formatted_secret,
        "fp": _secret_fingerprint(f"card:{card_digits}"),
    }


def _normalize_clean_link(raw: str) -> tuple[str, str]:
    """清洗并标准化链接/主页 URL，返回 (normalized_value, inferred_category)。"""
    s = (raw or "").strip().strip("<>\"'`").rstrip(".,;)")
    if not s:
        return "", "other"
    low = s.lower()
    if not low.startswith(("http://", "https://")):
        if low.startswith("github.com/") or any(low.startswith(f"{sh}/") for sh in _SOCIAL_HOSTS):
            s = "https://" + s
            low = s.lower()
    if low.startswith(("http://", "https://")):
        parts = urlsplit(s)
        scheme = parts.scheme.lower()
        netloc = parts.netloc
        path = parts.path
        if path and path != "/" and path.endswith("/"):
            path = path.rstrip("/")
        q_pairs = [
            (k, v)
            for k, v in urllib.parse.parse_qsl(parts.query, keep_blank_values=True)
            if k.lower() not in _TRACKING_QUERY_PARAMS
        ]
        clean_q = urllib.parse.urlencode(q_pairs, doseq=True)
        s = urllib.parse.urlunsplit((scheme, netloc, path, clean_q, ""))
    return s, _infer_link_category(s)


_MD_LINK_LINE_RE = re.compile(r"^\[([^\]]{1,80})\]\((https?://[^\s)]+)\)$")
_BARE_EXP_LINE_RE = re.compile(r"^(?:0?[1-9]|1[0-2])\s*[/\-]\s*(?:20)?\d{2}$")
_BARE_CVV_LINE_RE = re.compile(r"^\d{3,4}$")


def _preprocess_ingest_lines(raw_text: str) -> list[str]:
    """剥离 Markdown 围栏/列表符号/空行，展开 Markdown 链接，并将相邻的多行卡片属性块合并为单行以便统一解析。"""
    text = (raw_text or "").replace("\ufeff", "").replace("\u200b", "").replace("\r\n", "\n").replace("\r", "\n")
    cleaned_lines: list[str] = []
    for raw_ln in text.splitlines():
        ln = raw_ln.strip()
        if not ln or ln.startswith("```") or ln.startswith("#"):
            continue
        ln = re.sub(r"^(?:[-*•]+|\d+[.)、])\s+", "", ln).strip()
        m_md = _MD_LINK_LINE_RE.match(ln)
        if m_md:
            ln = f"{m_md.group(2).strip()} | {m_md.group(1).strip()}"
        if ln:
            cleaned_lines.append(ln)

    def _is_card_attr_line(cand: str) -> bool:
        return bool(
            _CARD_EXP_LABEL_RE.match(cand)
            or _CARD_CVV_LABEL_RE.match(cand)
            or _BARE_EXP_LINE_RE.match(cand)
            or _BARE_CVV_LINE_RE.match(cand)
            or re.match(r"^(?:持卡人|姓名|邮编|地址|zip|holder|name|billing)\s*[:：=]", cand, re.I)
        )

    # 将多行分列的单卡信息块（如 卡号: xxx / 有效期: 12/28 / CVV: 123 或纯数字分三行）折叠成单行
    folded: list[str] = []
    idx = 0
    while idx < len(cleaned_lines):
        cur = cleaned_lines[idx]
        if _CARD_PREFIX_LABEL_RE.match(cur) or (
            _CARD_NUM_CAND_RE.search(cur) and not _CARD_EXP_RE.search(cur) and idx + 1 < len(cleaned_lines)
        ):
            nxt = cleaned_lines[idx + 1] if idx + 1 < len(cleaned_lines) else ""
            if _is_card_attr_line(nxt):
                group = [cur]
                j = idx + 1
                while j < len(cleaned_lines) and j < idx + 5:
                    cand = cleaned_lines[j]
                    if _is_card_attr_line(cand):
                        group.append(cand)
                        j += 1
                    else:
                        break
                folded.append(" | ".join(group))
                idx = j
                continue
        folded.append(cur)
        idx += 1
    return folded


def _compute_item_fingerprint(
    kind: str,
    account_or_key: str,
    content: str,
    secret_plain: str,
    tags: list[str] | None = None,
) -> str:
    k = (kind or "text").strip().lower()
    if k == "totp" and secret_plain:
        try:
            return _secret_fingerprint(f"totp:{_normalize_totp_base32(secret_plain)}")
        except ValueError:
            return _secret_fingerprint(f"totp:{secret_plain.strip()}")
    if k == "account":
        tag_lows = {t.lower() for t in (tags or [])}
        if "card" in tag_lows or (secret_plain and _parse_card_line(secret_plain, strict_auto=True)):
            parsed = _parse_card_line(secret_plain or account_or_key, strict_auto=False)
            if parsed:
                return parsed["fp"]
        return _secret_fingerprint(f"account:{(account_or_key or '').strip().lower()}:{(secret_plain or '').strip()}")
    if k == "kv":
        return _secret_fingerprint(f"kv:{(account_or_key or '').strip().lower()}:{(content or '').strip()}")
    return _secret_fingerprint(f"text:{(content or '').strip()}")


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
                    key_fp TEXT NOT NULL DEFAULT '',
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

                CREATE TABLE IF NOT EXISTS service_keys (
                    id TEXT PRIMARY KEY,
                    service_id TEXT NOT NULL REFERENCES external_services(id) ON DELETE CASCADE,
                    key_enc TEXT NOT NULL,
                    key_hint TEXT NOT NULL DEFAULT '',
                    key_fp TEXT NOT NULL DEFAULT '',
                    label TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'active',
                    cooldown_until INTEGER NOT NULL DEFAULT 0,
                    use_count INTEGER NOT NULL DEFAULT 0,
                    fail_count INTEGER NOT NULL DEFAULT 0,
                    last_used_at INTEGER NOT NULL DEFAULT 0,
                    last_error TEXT NOT NULL DEFAULT '',
                    created_at INTEGER NOT NULL DEFAULT 0,
                    updated_at INTEGER NOT NULL DEFAULT 0,
                    UNIQUE(service_id, key_fp)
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
                    secret_fp TEXT NOT NULL DEFAULT '',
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
                CREATE INDEX IF NOT EXISTS idx_service_keys_svc_st ON service_keys(service_id, status);
                CREATE INDEX IF NOT EXISTS idx_items_kind ON reusable_items(kind, enabled);
                """
            )
            # 兼容既有旧库：补齐 captcha_providers.key_fp 与 reusable_items.secret_fp 列并回填单 Key 服务到 service_keys 池
            cols = {str(r["name"]) for r in conn.execute("PRAGMA table_info(captcha_providers)").fetchall()}
            if "key_fp" not in cols:
                try:
                    conn.execute("ALTER TABLE captcha_providers ADD COLUMN key_fp TEXT NOT NULL DEFAULT ''")
                except sqlite3.OperationalError:
                    pass
            item_cols = {str(r["name"]) for r in conn.execute("PRAGMA table_info(reusable_items)").fetchall()}
            if "secret_fp" not in item_cols:
                try:
                    conn.execute("ALTER TABLE reusable_items ADD COLUMN secret_fp TEXT NOT NULL DEFAULT ''")
                except sqlite3.OperationalError:
                    pass
            legacy_svcs = conn.execute(
                """
                SELECT s.id, s.secret_enc, s.secret_hint, s.created_at, s.updated_at
                FROM external_services s
                WHERE s.secret_enc != ''
                  AND NOT EXISTS (SELECT 1 FROM service_keys k WHERE k.service_id = s.id)
                """
            ).fetchall()
            for r in legacy_svcs:
                fp = ""
                try:
                    fp = _secret_fingerprint(unprotect_secret(str(r["secret_enc"])))
                except Exception:
                    fp = _secret_fingerprint(str(r["secret_enc"]))
                conn.execute(
                    """
                    INSERT OR IGNORE INTO service_keys (
                        id, service_id, key_enc, key_hint, key_fp, label,
                        status, cooldown_until, use_count, fail_count, last_used_at,
                        last_error, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, '', 'active', 0, 0, 0, 0, '', ?, ?)
                    """,
                    (
                        f"sky_{secrets.token_hex(5)}",
                        str(r["id"]),
                        str(r["secret_enc"]),
                        str(r["secret_hint"] or ""),
                        fp or f"legacy_{r['id']}",
                        int(r["created_at"] or _now_ts()),
                        int(r["updated_at"] or _now_ts()),
                    ),
                )

    # ------------------------------------------------------------------
    # 0. 总览统计与统一元数据
    # ------------------------------------------------------------------

    def get_summary(self) -> dict[str, Any]:
        now = _now_ts()
        with self._lock, self._conn() as conn:
            cap_rows = conn.execute("SELECT enabled, is_default, balance, provider FROM captcha_providers").fetchall()
            svc_rows = conn.execute("SELECT category, enabled FROM external_services").fetchall()
            skey_rows = conn.execute("SELECT status, cooldown_until FROM service_keys").fetchall()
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

        skey_active = sum(
            1
            for r in skey_rows
            if str(r["status"]) == "active"
            or (str(r["status"]) == "cooldown" and int(r["cooldown_until"] or 0) <= now)
        )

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
            "service_keys_total": len(skey_rows),
            "service_keys_active": skey_active,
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

    @staticmethod
    def _ensure_single_enabled_default_captcha(conn: sqlite3.Connection) -> None:
        conn.execute("UPDATE captcha_providers SET is_default = 0 WHERE enabled = 0 AND is_default != 0")
        has_def = conn.execute(
            "SELECT 1 FROM captcha_providers WHERE is_default = 1 AND enabled = 1 LIMIT 1"
        ).fetchone()
        if not has_def:
            first = conn.execute(
                "SELECT id FROM captcha_providers WHERE enabled = 1 ORDER BY COALESCE(balance, 0) DESC, updated_at DESC LIMIT 1"
            ).fetchone()
            if first:
                conn.execute("UPDATE captcha_providers SET is_default = 1 WHERE id = ?", (first["id"],))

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
                key_fp = _secret_fingerprint(clean_key)
                has_enabled_def = bool(
                    conn.execute("SELECT 1 FROM captcha_providers WHERE is_default = 1 AND enabled = 1 LIMIT 1").fetchone()
                )
                eff_default = 1 if (enabled and (is_default or not has_enabled_def)) else 0
                if eff_default:
                    conn.execute("UPDATE captcha_providers SET is_default = 0")
                conn.execute(
                    """
                    INSERT INTO captcha_providers (
                        id, provider, name, api_base, api_key_enc, api_key_hint, key_fp,
                        enabled, is_default, balance, currency, last_checked_at,
                        last_error, note, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, '', ?, ?, ?)
                    """,
                    (
                        new_id,
                        prov,
                        eff_name,
                        eff_base,
                        key_enc,
                        key_hint,
                        key_fp,
                        1 if enabled else 0,
                        eff_default,
                        preset["currency"],
                        clean_note,
                        now,
                        now,
                    ),
                )
                self._ensure_single_enabled_default_captcha(conn)
                row = conn.execute("SELECT * FROM captcha_providers WHERE id = ?", (new_id,)).fetchone()
            else:
                eid = str(existing["id"])
                if clean_key and clean_key != "***" and clean_key != str(existing["api_key_hint"] or ""):
                    key_enc = protect_secret(clean_key)
                    key_hint = mask_secret(clean_key)
                    key_fp = _secret_fingerprint(clean_key)
                else:
                    key_enc = str(existing["api_key_enc"] or "")
                    key_hint = str(existing["api_key_hint"] or "")
                    key_fp = str(existing["key_fp"] or "")
                eff_default = 1 if (enabled and (is_default or int(existing["is_default"] or 0))) else 0
                if eff_default:
                    conn.execute("UPDATE captcha_providers SET is_default = 0 WHERE id != ?", (eid,))
                conn.execute(
                    """
                    UPDATE captcha_providers
                    SET provider = ?, name = ?, api_base = ?, api_key_enc = ?, api_key_hint = ?, key_fp = ?,
                        enabled = ?, is_default = ?, currency = ?, note = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        prov,
                        eff_name,
                        eff_base,
                        key_enc,
                        key_hint,
                        key_fp,
                        1 if enabled else 0,
                        eff_default,
                        preset["currency"] or str(existing["currency"] or ""),
                        clean_note,
                        now,
                        eid,
                    ),
                )
                self._ensure_single_enabled_default_captcha(conn)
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
            self._ensure_single_enabled_default_captcha(conn)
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
            safe_body = _redact_secret_text(err_body, api_key)
            err_msg = _strip_raw_secret(f"HTTP {exc.code} {safe_body[:160]}", api_key)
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

    def batch_import_captcha_providers(
        self,
        text: str,
        *,
        provider: str = "yescaptcha",
        api_base: str = "",
        name_prefix: str = "",
        enabled: bool = True,
    ) -> dict[str, Any]:
        """批量导入多个验证服务 Key（每行一条，支持 key | 备注 / key----备注，按 SHA-256 指纹自动去重）。"""
        prov = (provider or "yescaptcha").strip().lower()
        if prov not in CAPTCHA_PROVIDER_PRESETS:
            raise ValueError(f"不支持的验证服务类型: {provider!r}")
        preset = CAPTCHA_PROVIDER_PRESETS[prov]
        eff_base = _validate_https_api_base(api_base or preset["default_base"], allow_empty=(prov == "custom"))
        if not eff_base and prov == "custom":
            raise ValueError("自定义验证服务必须填写 HTTPS 接口地址")
        prefix = (name_prefix or "").strip()[:50] or preset["label"]
        pairs, invalid = _parse_key_lines(text, label_name="验证服务 API Key")
        now = _now_ts()
        added = 0
        skipped = 0

        with self._lock, self._conn(write=True) as conn:
            existing_rows = conn.execute(
                "SELECT id, key_fp, api_key_enc FROM captcha_providers WHERE provider = ?",
                (prov,),
            ).fetchall()
            seen_fps: set[str] = set()
            for r in existing_rows:
                fp = str(r["key_fp"] or "")
                if not fp and r["api_key_enc"]:
                    try:
                        fp = _secret_fingerprint(unprotect_secret(str(r["api_key_enc"])))
                        conn.execute("UPDATE captcha_providers SET key_fp = ? WHERE id = ?", (fp, str(r["id"])))
                    except Exception:
                        pass
                if fp:
                    seen_fps.add(fp)

            has_default = bool(
                conn.execute("SELECT 1 FROM captcha_providers WHERE is_default = 1 AND enabled = 1 LIMIT 1").fetchone()
            )
            base_seq = len(existing_rows)

            for raw_key, lbl in pairs:
                fp = _secret_fingerprint(raw_key)
                if fp in seen_fps:
                    skipped += 1
                    continue
                seen_fps.add(fp)
                base_seq += 1
                new_id = f"cap_{secrets.token_hex(5)}"
                disp_name = lbl[:80] if lbl else f"{prefix} #{base_seq}"
                is_def = 1 if (not has_default and enabled) else 0
                if is_def:
                    has_default = True
                conn.execute(
                    """
                    INSERT INTO captcha_providers (
                        id, provider, name, api_base, api_key_enc, api_key_hint, key_fp,
                        enabled, is_default, balance, currency, last_checked_at,
                        last_error, note, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, '', ?, ?, ?)
                    """,
                    (
                        new_id,
                        prov,
                        disp_name,
                        eff_base,
                        protect_secret(raw_key),
                        mask_secret(raw_key),
                        fp,
                        1 if enabled else 0,
                        is_def,
                        preset["currency"],
                        lbl if lbl else "",
                        now,
                        now,
                    ),
                )
                added += 1
            total = conn.execute("SELECT COUNT(*) FROM captcha_providers").fetchone()[0]
        return {"ok": True, "added": added, "skipped": skipped, "invalid": invalid, "total": total}

    def batch_check_captcha_balances(self, ids: list[str] | None = None, *, max_workers: int = 4) -> dict[str, Any]:
        """并发（限 4 线程）批量检测指定或全部已启用验证服务的余额与连通性。"""
        all_items = self.list_captcha_providers()
        if ids:
            id_set = {str(x).strip() for x in list(ids)[:1000] if str(x).strip()}
            targets = [c["id"] for c in all_items if c["id"] in id_set]
        else:
            targets = [c["id"] for c in all_items if c["enabled"]]
        targets = targets[:50]
        if not targets:
            return {"ok": True, "checked": 0, "succeeded": 0, "failed": 0, "results": []}

        def _probe(eid: str) -> dict[str, Any]:
            try:
                r = self.check_captcha_balance(eid, timeout=12.0)
                return {
                    "id": eid,
                    "ok": bool(r.get("ok")),
                    "balance": r.get("balance"),
                    "currency": r.get("currency", ""),
                    "latency_ms": r.get("latency_ms", 0.0),
                    "error": r.get("error", ""),
                }
            except Exception as exc:
                return {"id": eid, "ok": False, "balance": None, "currency": "", "latency_ms": 0.0, "error": sanitize_error_text(str(exc), 200)}

        workers = max(1, min(4, int(max_workers or 4), len(targets)))
        with ThreadPoolExecutor(max_workers=workers) as ex:
            results = list(ex.map(_probe, targets))
        succ = sum(1 for r in results if r["ok"])
        return {
            "ok": True,
            "checked": len(results),
            "succeeded": succ,
            "failed": len(results) - succ,
            "results": results,
        }

    def batch_action_captcha_providers(self, ids: list[str], action: str) -> dict[str, Any]:
        act = (action or "").strip().lower()
        if act not in ("enable", "disable", "delete", "prune_zero"):
            raise ValueError(f"不支持的验证服务批量操作: {action!r}")
        clean_ids = [str(x).strip() for x in list(ids or [])[:500] if str(x).strip()]
        now = _now_ts()
        with self._lock, self._conn(write=True) as conn:
            if act == "prune_zero":
                if clean_ids:
                    ph = ",".join("?" for _ in clean_ids)
                    cur = conn.execute(
                        f"DELETE FROM captcha_providers WHERE id IN ({ph}) AND ((balance IS NOT NULL AND balance <= 0) OR last_error != '')",
                        clean_ids,
                    )
                else:
                    cur = conn.execute(
                        "DELETE FROM captcha_providers WHERE (balance IS NOT NULL AND balance <= 0) OR last_error != ''"
                    )
            else:
                if not clean_ids:
                    return {"ok": True, "affected": 0, "action": act}
                ph = ",".join("?" for _ in clean_ids)
                if act == "enable":
                    cur = conn.execute(f"UPDATE captcha_providers SET enabled = 1, updated_at = ? WHERE id IN ({ph})", [now, *clean_ids])
                elif act == "disable":
                    cur = conn.execute(f"UPDATE captcha_providers SET enabled = 0, updated_at = ? WHERE id IN ({ph})", [now, *clean_ids])
                else:
                    cur = conn.execute(f"DELETE FROM captcha_providers WHERE id IN ({ph})", clean_ids)

            # 确保存在有效默认项
            has_def = conn.execute("SELECT 1 FROM captcha_providers WHERE is_default = 1 AND enabled = 1 LIMIT 1").fetchone()
            if not has_def:
                conn.execute("UPDATE captcha_providers SET is_default = 0")
                first = conn.execute(
                    "SELECT id FROM captcha_providers WHERE enabled = 1 ORDER BY COALESCE(balance, 0) DESC, updated_at DESC LIMIT 1"
                ).fetchone()
                if first:
                    conn.execute("UPDATE captcha_providers SET is_default = 1 WHERE id = ?", (first["id"],))
            affected = int(cur.rowcount or 0)
        return {"ok": True, "affected": affected, "action": act}

    # ------------------------------------------------------------------
    # 2. 外部接口 / 爬虫 API 与多 Key 轮换池 (external_services + service_keys)
    # ------------------------------------------------------------------

    @staticmethod
    def _serialize_service_row(row: sqlite3.Row, key_stats: dict[str, int] | None = None) -> dict[str, Any]:
        slug = str(row["slug"])
        ks = key_stats or {}
        k_total = int(ks.get("total", 0))
        k_active = int(ks.get("active", 0))
        k_cooldown = int(ks.get("cooldown", 0))
        k_exhausted = int(ks.get("exhausted", 0))
        has_sec = bool(k_total > 0 or row["secret_enc"])
        return {
            "id": str(row["id"]),
            "slug": slug,
            "vault_ref": f"{{{{vault:{slug}}}}}",
            "name": str(row["name"]),
            "category": str(row["category"] or "other"),
            "base_url": str(row["base_url"] or ""),
            "auth_type": str(row["auth_type"] or "bearer"),
            "auth_param": str(row["auth_param"] or "Authorization"),
            "has_secret": has_sec,
            "secret_hint": str(row["secret_hint"] or ""),
            "key_count": k_total if k_total > 0 else (1 if row["secret_enc"] else 0),
            "active_key_count": k_active if k_total > 0 else (1 if row["secret_enc"] else 0),
            "cooldown_key_count": k_cooldown,
            "exhausted_key_count": k_exhausted,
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

    @staticmethod
    def _serialize_service_key_row(row: sqlite3.Row, now: int | None = None) -> dict[str, Any]:
        ts_now = now if now is not None else _now_ts()
        st = str(row["status"] or "active")
        cd = int(row["cooldown_until"] or 0)
        eff_st = "active" if (st == "cooldown" and cd <= ts_now) else st
        return {
            "id": str(row["id"]),
            "service_id": str(row["service_id"]),
            "key_hint": str(row["key_hint"] or ""),
            "label": str(row["label"] or ""),
            "status": eff_st,
            "cooldown_remaining": max(0, cd - ts_now) if eff_st == "cooldown" else 0,
            "use_count": int(row["use_count"] or 0),
            "fail_count": int(row["fail_count"] or 0),
            "last_used_at": int(row["last_used_at"] or 0),
            "last_error": str(row["last_error"] or ""),
            "created_at": int(row["created_at"] or 0),
            "updated_at": int(row["updated_at"] or 0),
        }

    def _service_key_stats_map(self, conn: sqlite3.Connection) -> dict[str, dict[str, int]]:
        now = _now_ts()
        rows = conn.execute("SELECT service_id, status, cooldown_until FROM service_keys").fetchall()
        stats: dict[str, dict[str, int]] = {}
        for r in rows:
            sid = str(r["service_id"])
            bucket = stats.setdefault(sid, {"total": 0, "active": 0, "cooldown": 0, "exhausted": 0})
            bucket["total"] += 1
            st = str(r["status"] or "active")
            cd = int(r["cooldown_until"] or 0)
            if st == "active" or (st == "cooldown" and cd <= now):
                bucket["active"] += 1
            elif st == "cooldown":
                bucket["cooldown"] += 1
            elif st in ("exhausted", "dead"):
                bucket["exhausted"] += 1
        return stats

    def _sync_service_primary_secret(self, conn: sqlite3.Connection, service_id: str) -> None:
        now = _now_ts()
        first = conn.execute(
            """
            SELECT key_enc, key_hint FROM service_keys
            WHERE service_id = ? AND status != 'disabled'
            ORDER BY CASE
                WHEN status = 'active' OR (status = 'cooldown' AND cooldown_until <= ?) THEN 0
                WHEN status = 'cooldown' THEN 1
                ELSE 2
            END, fail_count ASC, created_at ASC
            LIMIT 1
            """,
            (service_id, now),
        ).fetchone()
        if first:
            conn.execute(
                "UPDATE external_services SET secret_enc = ?, secret_hint = ? WHERE id = ?",
                (str(first["key_enc"]), str(first["key_hint"] or ""), service_id),
            )
        else:
            conn.execute(
                "UPDATE external_services SET secret_enc = '', secret_hint = '' WHERE id = ?",
                (service_id,),
            )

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
            ks_map = self._service_key_stats_map(conn)
        items = [self._serialize_service_row(r, ks_map.get(str(r["id"]))) for r in rows]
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
        secrets_text: str = "",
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
        raw_batch_text = (secrets_text or "").strip()
        raw_secret_str = (secret or "").strip()
        multi_key_pairs: list[tuple[str, str]] = []
        clean_secret = ""
        if raw_batch_text:
            multi_key_pairs, _ = _parse_key_lines(raw_batch_text, label_name="外部接口 Key")
        elif "\n" in raw_secret_str or "\r" in raw_secret_str:
            multi_key_pairs, _ = _parse_key_lines(raw_secret_str, label_name="外部接口 Key")
        elif raw_secret_str:
            clean_secret = _validate_secret_value(raw_secret_str, "外部接口密钥")
        clean_note = (note or "").strip()[:500]
        now = _now_ts()

        with self._lock, self._conn(write=True) as conn:
            existing = (
                conn.execute("SELECT * FROM external_services WHERE id = ?", (entry_id.strip(),)).fetchone()
                if entry_id.strip()
                else None
            )
            desired_slug = _normalize_slug(slug or (str(existing["slug"]) if existing else clean_name), "svc")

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
                eid = f"svc_{secrets.token_hex(5)}"
                first_key = multi_key_pairs[0][0] if multi_key_pairs else clean_secret
                sec_enc = protect_secret(first_key) if first_key else ""
                sec_hint = mask_secret(first_key) if first_key else ""
                conn.execute(
                    """
                    INSERT INTO external_services (
                        id, slug, name, category, base_url, auth_type, auth_param,
                        secret_enc, secret_hint, extra_headers_json, tags_json,
                        site_scope, enabled, note, use_count, last_used_at, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)
                    """,
                    (
                        eid,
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

            # 同步写入多 Key 池（支持单把或批量粘贴追加去重）
            to_insert: list[tuple[str, str]] = []
            if multi_key_pairs:
                to_insert = multi_key_pairs
            elif clean_secret and clean_secret != "***" and (not existing or clean_secret != str(existing["secret_hint"] or "")):
                to_insert = [(clean_secret, "")]
            for k_plain, k_lbl in to_insert:
                fp = _secret_fingerprint(k_plain)
                conn.execute(
                    """
                    INSERT OR IGNORE INTO service_keys (
                        id, service_id, key_enc, key_hint, key_fp, label,
                        status, cooldown_until, use_count, fail_count, last_used_at,
                        last_error, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, 'active', 0, 0, 0, 0, '', ?, ?)
                    """,
                    (
                        f"sky_{secrets.token_hex(5)}",
                        eid,
                        protect_secret(k_plain),
                        mask_secret(k_plain),
                        fp,
                        k_lbl[:80],
                        now,
                        now,
                    ),
                )
            if to_insert:
                self._sync_service_primary_secret(conn, eid)

            row = conn.execute("SELECT * FROM external_services WHERE id = ?", (eid,)).fetchone()
            ks_map = self._service_key_stats_map(conn)
        return self._serialize_service_row(row, ks_map.get(eid))

    def list_service_keys(self, service_ref: str) -> list[dict[str, Any]]:
        svc = self._resolve_service_row(service_ref)
        now = _now_ts()
        with self._lock, self._conn() as conn:
            rows = conn.execute(
                """
                SELECT * FROM service_keys
                WHERE service_id = ?
                ORDER BY CASE
                    WHEN status = 'active' OR (status = 'cooldown' AND cooldown_until <= ?) THEN 0
                    WHEN status = 'cooldown' THEN 1
                    WHEN status = 'exhausted' THEN 2
                    WHEN status = 'dead' THEN 3
                    ELSE 4
                END, fail_count ASC, use_count ASC, created_at DESC
                """,
                (str(svc["id"]), now),
            ).fetchall()
        return [self._serialize_service_key_row(r, now=now) for r in rows]

    def batch_import_service_keys(self, service_ref: str, text: str) -> dict[str, Any]:
        svc = self._resolve_service_row(service_ref)
        sid = str(svc["id"])
        pairs, invalid = _parse_key_lines(text, label_name="外部接口 Key")
        now = _now_ts()
        added = 0
        skipped = 0
        with self._lock, self._conn(write=True) as conn:
            if not conn.execute("SELECT 1 FROM external_services WHERE id = ?", (sid,)).fetchone():
                raise KeyError(f"素材库中未找到外部接口: {sid}")
            for k_plain, k_lbl in pairs:
                fp = _secret_fingerprint(k_plain)
                exists = conn.execute(
                    "SELECT 1 FROM service_keys WHERE service_id = ? AND key_fp = ?",
                    (sid, fp),
                ).fetchone()
                if exists:
                    skipped += 1
                    continue
                try:
                    conn.execute(
                        """
                        INSERT INTO service_keys (
                            id, service_id, key_enc, key_hint, key_fp, label,
                            status, cooldown_until, use_count, fail_count, last_used_at,
                            last_error, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, 'active', 0, 0, 0, 0, '', ?, ?)
                        """,
                        (
                            f"sky_{secrets.token_hex(5)}",
                            sid,
                            protect_secret(k_plain),
                            mask_secret(k_plain),
                            fp,
                            k_lbl[:80],
                            now,
                            now,
                        ),
                    )
                except sqlite3.IntegrityError as exc:
                    raise KeyError(f"外部接口已被并发删除: {sid}") from exc
                added += 1
            self._sync_service_primary_secret(conn, sid)
            total = conn.execute("SELECT COUNT(*) FROM service_keys WHERE service_id = ?", (sid,)).fetchone()[0]
        return {"ok": True, "service_id": sid, "added": added, "skipped": skipped, "invalid": invalid, "total": total}

    def reveal_service_key(self, service_ref: str, key_id: str) -> str:
        svc = self._resolve_service_row(service_ref)
        kid = (key_id or "").strip()
        with self._lock, self._conn() as conn:
            row = conn.execute(
                "SELECT key_enc FROM service_keys WHERE service_id = ? AND id = ?",
                (str(svc["id"]), kid),
            ).fetchone()
        if not row:
            raise KeyError(f"未找到 Key 条目: {kid}")
        return unprotect_secret(str(row["key_enc"]))

    def batch_action_service_keys(
        self,
        service_ref: str,
        action: str,
        key_ids: list[str] | None = None,
    ) -> dict[str, Any]:
        svc = self._resolve_service_row(service_ref)
        sid = str(svc["id"])
        act = (action or "").strip().lower()
        if act not in ("enable", "disable", "reset_status", "prune_dead", "delete"):
            raise ValueError(f"不支持的 Key 池批量操作: {action!r}")
        clean_ids = [str(x).strip() for x in list(key_ids or [])[:1000] if str(x).strip()]
        now = _now_ts()

        with self._lock, self._conn(write=True) as conn:
            if act == "prune_dead":
                if clean_ids:
                    ph = ",".join("?" for _ in clean_ids)
                    cur = conn.execute(
                        f"DELETE FROM service_keys WHERE service_id = ? AND id IN ({ph}) AND status IN ('dead', 'exhausted')",
                        [sid, *clean_ids],
                    )
                else:
                    cur = conn.execute(
                        "DELETE FROM service_keys WHERE service_id = ? AND status IN ('dead', 'exhausted')",
                        (sid,),
                    )
            elif act == "reset_status":
                if clean_ids:
                    ph = ",".join("?" for _ in clean_ids)
                    cur = conn.execute(
                        f"UPDATE service_keys SET status = 'active', cooldown_until = 0, fail_count = 0, last_error = '', updated_at = ? WHERE service_id = ? AND id IN ({ph})",
                        [now, sid, *clean_ids],
                    )
                else:
                    cur = conn.execute(
                        "UPDATE service_keys SET status = 'active', cooldown_until = 0, fail_count = 0, last_error = '', updated_at = ? WHERE service_id = ? AND status != 'disabled'",
                        (now, sid),
                    )
            else:
                if not clean_ids:
                    return {"ok": True, "affected": 0, "action": act}
                ph = ",".join("?" for _ in clean_ids)
                if act == "enable":
                    cur = conn.execute(
                        f"UPDATE service_keys SET status = 'active', cooldown_until = 0, updated_at = ? WHERE service_id = ? AND id IN ({ph})",
                        [now, sid, *clean_ids],
                    )
                elif act == "disable":
                    cur = conn.execute(
                        f"UPDATE service_keys SET status = 'disabled', updated_at = ? WHERE service_id = ? AND id IN ({ph})",
                        [now, sid, *clean_ids],
                    )
                else:
                    cur = conn.execute(
                        f"DELETE FROM service_keys WHERE service_id = ? AND id IN ({ph})",
                        [sid, *clean_ids],
                    )
            self._sync_service_primary_secret(conn, sid)
            affected = int(cur.rowcount or 0)
        return {"ok": True, "affected": affected, "action": act}

    def batch_action_services(self, ids: list[str], action: str) -> dict[str, Any]:
        act = (action or "").strip().lower()
        if act not in ("enable", "disable", "delete"):
            raise ValueError(f"不支持的外部接口批量操作: {action!r}")
        clean_ids = [str(x).strip() for x in list(ids or [])[:500] if str(x).strip()]
        if not clean_ids:
            return {"ok": True, "affected": 0, "action": act}
        now = _now_ts()
        ph = ",".join("?" for _ in clean_ids)
        with self._lock, self._conn(write=True) as conn:
            if act == "enable":
                cur = conn.execute(f"UPDATE external_services SET enabled = 1, updated_at = ? WHERE id IN ({ph})", [now, *clean_ids])
            elif act == "disable":
                cur = conn.execute(f"UPDATE external_services SET enabled = 0, updated_at = ? WHERE id IN ({ph})", [now, *clean_ids])
            else:
                cur = conn.execute(f"DELETE FROM external_services WHERE id IN ({ph})", clean_ids)
            affected = int(cur.rowcount or 0)
        return {"ok": True, "affected": affected, "action": act}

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
        forced_key_id: str = "",
        max_attempts: int = 3,
    ) -> dict[str, Any]:
        """受控同源外部 API 调用：支持多 Key 池自动轮换与 429/402/401 故障转移，密钥仅在本地执行层注入并全程脱敏。"""
        row = self._resolve_service_row(service_ref)
        if record_usage and not int(row["enabled"] or 0):
            raise ValueError(f"外部接口 {row['slug']} 当前已停用")

        base_url = str(row["base_url"] or "").strip().rstrip("/")
        if not base_url:
            raise ValueError(f"外部接口 {row['slug']} 未配置 Base URL，无法发起 HTTP 调用")

        meth = (method or "GET").strip().upper()
        if meth not in _ALLOWED_HTTP_METHODS:
            raise ValueError(f"不支持的 HTTP 方法: {method!r}")

        # 构造目标 URL 并强制锁死与 base_url 同源 + 路径前缀边界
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

        # 合并查询参数（基础拷贝，每轮尝试按需注入 query 密钥）
        base_query_items: list[tuple[str, str]] = []
        if split_cand.query:
            base_query_items.extend(urllib.parse.parse_qsl(split_cand.query, keep_blank_values=True))
        if isinstance(params, dict):
            if len(params) > _MAX_CALLER_PARAMS:
                raise ValueError(f"查询参数数量不能超过 {_MAX_CALLER_PARAMS} 项")
            for pk, pv in params.items():
                if pv is None:
                    continue
                base_query_items.append((str(pk)[:128], str(pv)[:2048]))

        auth_type = str(row["auth_type"] or "bearer").lower()
        auth_param = str(row["auth_param"] or "").strip()
        service_id = str(row["id"])
        now_pick = _now_ts()

        # 解析候选 Key 池（按 fail_count -> use_count -> last_used_at 轮换；延迟解密防单把坏密文拖垮整池）
        key_candidates: list[tuple[str, str, str]] = []  # (key_id, key_enc, key_hint)
        pool_total = 0
        with self._lock, self._conn(write=bool(record_usage and not forced_key_id.strip())) as conn:
            if forced_key_id.strip():
                krow = conn.execute(
                    "SELECT id, key_enc, key_hint FROM service_keys WHERE service_id = ? AND id = ?",
                    (service_id, forced_key_id.strip()),
                ).fetchone()
                if not krow:
                    raise KeyError(f"未找到指定 Key: {forced_key_id}")
                key_candidates.append((str(krow["id"]), str(krow["key_enc"] or ""), str(krow["key_hint"] or "")))
                pool_total = 1
            elif auth_type != "none":
                pool_total = conn.execute(
                    "SELECT COUNT(*) FROM service_keys WHERE service_id = ?", (service_id,)
                ).fetchone()[0]
                if pool_total > 0:
                    active_rows = conn.execute(
                        """
                        SELECT id, key_enc, key_hint FROM service_keys
                        WHERE service_id = ?
                          AND (status = 'active' OR (status = 'cooldown' AND cooldown_until <= ?))
                        ORDER BY fail_count ASC, use_count ASC, last_used_at ASC, created_at ASC
                        LIMIT ?
                        """,
                        (service_id, now_pick, max(1, min(5, int(max_attempts or 3)))),
                    ).fetchall()
                    if not active_rows:
                        raise ValueError(
                            f"外部接口 {row['slug']} 的 Key 池暂无可用 Key（共 {pool_total} 把，请补充新 Key 或重置冷却）"
                        )
                    # 并发防惊群：写入首候选 Key 的 last_used_at 使并发线程分散轮转
                    if record_usage:
                        conn.execute(
                            "UPDATE service_keys SET last_used_at = ? WHERE id = ?",
                            (now_pick, str(active_rows[0]["id"])),
                        )
                    for kr in active_rows:
                        key_candidates.append((str(kr["id"]), str(kr["key_enc"] or ""), str(kr["key_hint"] or "")))
                elif row["secret_enc"]:
                    key_candidates.append(("", str(row["secret_enc"]), str(row["secret_hint"] or "")))

        if not key_candidates:
            key_candidates.append(("", "", ""))

        # 进入循环前仅对不含密钥的基础 URL 执行一次公网 SSRF + DNS 校验
        base_url_for_check = urllib.parse.urlunsplit(
            ("https", base_parts.netloc, split_cand.path or "/", urllib.parse.urlencode(base_query_items, doseq=True), "")
        )
        validate_public_http_url(base_url_for_check, resolve_dns=True)

        data_bytes: bytes | None = None
        base_extra_headers = _safe_json_loads_dict(row["extra_headers_json"])
        if json_body is not None:
            data_bytes = json.dumps(json_body, ensure_ascii=False).encode("utf-8")
        elif body is not None:
            data_bytes = str(body).encode("utf-8")
        if data_bytes is not None and len(data_bytes) > _MAX_OUTBOUND_BODY_BYTES:
            raise ValueError(f"请求体大小超过上限 ({_MAX_OUTBOUND_BODY_BYTES} 字节)")

        opener = _build_vault_opener(base_origin)
        cap = max(1024, min(_MAX_HTTP_RESPONSE_BYTES, int(max_bytes or _MAX_HTTP_RESPONSE_BYTES)))
        t0 = time.perf_counter()

        all_secrets_used: list[str] = []
        status_code = 0
        resp_headers: dict[str, str] = {}
        raw_text = ""
        truncated = False
        err_text = ""
        safe_display_url = base_url_for_check
        used_key_hint = ""
        attempts_made = 0

        for idx, (kid, key_enc, k_hint) in enumerate(key_candidates):
            attempts_made = idx + 1
            used_key_hint = k_hint
            secret_plain = ""
            if key_enc:
                try:
                    secret_plain = unprotect_secret(key_enc)
                except SecretProtectionError:
                    if idx + 1 < len(key_candidates) and not forced_key_id.strip():
                        continue
                    raise
            if secret_plain:
                all_secrets_used.append(secret_plain)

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
            for hk, hv in base_extra_headers.items():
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

            if json_body is not None and "content-type" not in hdr_case_map:
                _set_hdr("Content-Type", "application/json")

            query_items = list(base_query_items)
            display_query_items = list(base_query_items)
            if secret_plain and auth_type != "none":
                if auth_type == "bearer":
                    hdr_name = auth_param or "Authorization"
                    val = secret_plain if secret_plain.lower().startswith("bearer ") else f"Bearer {secret_plain}"
                    _set_hdr(hdr_name, val)
                    all_secrets_used.append(val)
                elif auth_type == "basic":
                    hdr_name = auth_param or "Authorization"
                    if secret_plain.lower().startswith("basic "):
                        val = secret_plain
                    else:
                        b64 = base64.b64encode(secret_plain.encode("utf-8")).decode("ascii")
                        val = f"Basic {b64}"
                        all_secrets_used.append(b64)
                    _set_hdr(hdr_name, val)
                    all_secrets_used.append(val)
                elif auth_type == "header" and auth_param:
                    _set_hdr(auth_param, secret_plain)
                elif auth_type == "query" and auth_param:
                    ap_low = auth_param.lower()
                    query_items = [(k, v) for k, v in query_items if k.lower() != ap_low]
                    query_items.append((auth_param, secret_plain))
                    display_query_items = [(k, v) for k, v in display_query_items if k.lower() != ap_low]
                    display_query_items.append((auth_param, "***"))

            final_query = urllib.parse.urlencode(query_items, doseq=True)
            final_url = urllib.parse.urlunsplit(
                ("https", base_parts.netloc, split_cand.path or "/", final_query, "")
            )
            raw_display_url = urllib.parse.urlunsplit(
                ("https", base_parts.netloc, split_cand.path or "/", urllib.parse.urlencode(display_query_items, doseq=True), "")
            )
            safe_display_url = _redact_secret_text(raw_display_url, secret_plain, extra_variants=all_secrets_used)

            status_code = 0
            resp_headers = {}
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
                            resp_headers[hk] = _redact_secret_text(hv, secret_plain, extra_variants=all_secrets_used)[:512]
                    buf = resp.read(cap + 1)
                    if len(buf) > cap:
                        truncated = True
                        buf = buf[:cap]
                    raw_text = _redact_secret_text(
                        buf.decode("utf-8", errors="replace"),
                        secret_plain,
                        extra_variants=all_secrets_used,
                    )
            except urllib.error.HTTPError as exc:
                status_code = int(exc.code or 0)
                try:
                    buf = exc.read(min(cap, 32768))
                    raw_text = _redact_secret_text(
                        buf.decode("utf-8", errors="replace"),
                        secret_plain,
                        extra_variants=all_secrets_used,
                    )
                except Exception:
                    raw_text = ""
                err_text = _strip_raw_secret(f"HTTP {status_code}", secret_plain, extra_variants=all_secrets_used)
            except Exception as exc:
                err_text = _strip_raw_secret(f"{type(exc).__name__}: {exc}", secret_plain, extra_variants=all_secrets_used)

            # 按响应状态更新 Key 池健康状态并决定是否故障转移到下一把 Key
            now_step = _now_ts()
            if kid:
                with self._lock, self._conn(write=True) as conn:
                    if status_code == 401:
                        conn.execute(
                            "UPDATE service_keys SET status = CASE WHEN status = 'disabled' THEN 'disabled' ELSE 'dead' END, fail_count = fail_count + 1, last_error = ?, updated_at = ? WHERE id = ?",
                            ("HTTP 401 密钥无效或被吊销", now_step, kid),
                        )
                        self._sync_service_primary_secret(conn, service_id)
                    elif status_code == 402:
                        conn.execute(
                            "UPDATE service_keys SET status = CASE WHEN status = 'disabled' THEN 'disabled' ELSE 'exhausted' END, fail_count = fail_count + 1, last_error = ?, updated_at = ? WHERE id = ?",
                            ("HTTP 402 额度耗尽", now_step, kid),
                        )
                        self._sync_service_primary_secret(conn, service_id)
                    elif status_code == 429:
                        conn.execute(
                            "UPDATE service_keys SET status = CASE WHEN status = 'disabled' THEN 'disabled' ELSE 'cooldown' END, cooldown_until = ?, fail_count = fail_count + 1, last_error = ?, updated_at = ? WHERE id = ?",
                            (now_step + 120, "HTTP 429 触发限流冷却 120s", now_step, kid),
                        )
                        self._sync_service_primary_secret(conn, service_id)
                    elif (status_code > 0 and not err_text) or (status_code in (400, 404, 405) and not record_usage):
                        if record_usage:
                            conn.execute(
                                "UPDATE service_keys SET status = CASE WHEN status = 'disabled' THEN 'disabled' ELSE 'active' END, cooldown_until = 0, use_count = use_count + 1, fail_count = 0, last_used_at = ?, last_error = '', updated_at = ? WHERE id = ?",
                                (now_step, now_step, kid),
                            )
                        else:
                            conn.execute(
                                "UPDATE service_keys SET status = CASE WHEN status = 'disabled' THEN 'disabled' ELSE 'active' END, cooldown_until = 0, fail_count = 0, last_error = '', updated_at = ? WHERE id = ?",
                                (now_step, kid),
                            )
                        self._sync_service_primary_secret(conn, service_id)
                    elif status_code == 403 or err_text:
                        note_err = "HTTP 403 鉴权或权限被拒绝" if status_code == 403 else err_text[:200]
                        conn.execute(
                            "UPDATE service_keys SET fail_count = fail_count + 1, last_error = ?, updated_at = ? WHERE id = ?",
                            (note_err, now_step, kid),
                        )

            should_failover = (
                status_code in (401, 402, 429)
                and not forced_key_id.strip()
                and idx + 1 < len(key_candidates)
            )
            if not should_failover:
                break

        latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        if record_usage:
            now_end = _now_ts()
            with self._lock, self._conn(write=True) as conn:
                conn.execute(
                    "UPDATE external_services SET use_count = use_count + 1, last_used_at = ? WHERE id = ?",
                    (now_end, service_id),
                )

        parsed_json: Any = None
        if raw_text and raw_text.lstrip().startswith(("{", "[")):
            try:
                parsed_json = json.loads(raw_text)
                if all_secrets_used:
                    parsed_json = _redact_json_obj(parsed_json, _collect_secret_variants("", all_secrets_used))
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
            "key_hint": used_key_hint,
            "attempts": attempts_made,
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
            max_attempts=1,
        )
        sc = int(res.get("status_code") or 0)
        reachable = sc > 0 and sc not in (401, 402, 403, 502, 503, 504)
        auth_failed = sc in (401, 403)
        return {
            "ok": bool(res["ok"] or reachable),
            "auth_failed": auth_failed,
            "status_code": sc,
            "latency_ms": res["latency_ms"],
            "error": (
                "鉴权被拒绝（HTTP 401/403），请检查 API Key 或鉴权方式"
                if auth_failed
                else ("额度已耗尽（HTTP 402）" if sc == 402 else res.get("error", ""))
            ),
            "preview": str(res.get("body") or "")[:240],
        }

    def batch_test_service_keys(
        self,
        service_ref: str,
        key_ids: list[str] | None = None,
        *,
        max_workers: int = 4,
    ) -> dict[str, Any]:
        """并发（限 4 线程）批量检测指定外部接口 Key 池内最多 30 把 Key 的可用性。"""
        svc = self._resolve_service_row(service_ref)
        sid = str(svc["id"])
        all_keys = self.list_service_keys(sid)
        if key_ids:
            id_set = {str(x).strip() for x in list(key_ids)[:1000] if str(x).strip()}
            targets = [k["id"] for k in all_keys if k["id"] in id_set]
        else:
            targets = [k["id"] for k in all_keys if k["status"] != "disabled"]
        targets = targets[:30]
        if not targets:
            return {"ok": True, "checked": 0, "alive": 0, "failed": 0, "results": []}

        def _probe(kid: str) -> dict[str, Any]:
            try:
                r = self.call_service_http(
                    sid,
                    path="",
                    method="GET",
                    timeout=10.0,
                    max_bytes=4096,
                    record_usage=False,
                    forced_key_id=kid,
                    max_attempts=1,
                )
                sc = int(r.get("status_code") or 0)
                alive = sc > 0 and sc not in (401, 402, 403, 429, 502, 503, 504)
                return {"id": kid, "ok": alive, "status_code": sc, "latency_ms": r.get("latency_ms", 0.0), "error": r.get("error", "")}
            except Exception as exc:
                return {"id": kid, "ok": False, "status_code": 0, "latency_ms": 0.0, "error": sanitize_error_text(str(exc), 200)}

        workers = max(1, min(4, int(max_workers or 4), len(targets)))
        with ThreadPoolExecutor(max_workers=workers) as ex:
            results = list(ex.map(_probe, targets))
        alive_cnt = sum(1 for r in results if r["ok"])
        return {
            "ok": True,
            "checked": len(results),
            "alive": alive_cnt,
            "failed": len(results) - alive_cnt,
            "results": results,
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

    def batch_action_links(self, ids: list[str], action: str) -> dict[str, Any]:
        act = (action or "").strip().lower()
        if act not in ("enable", "disable", "reset_usage", "delete"):
            raise ValueError(f"不支持的链接池批量操作: {action!r}")
        clean_ids = [str(x).strip() for x in list(ids or [])[:1000] if str(x).strip()]
        if not clean_ids:
            return {"ok": True, "affected": 0, "action": act}
        now = _now_ts()
        ph = ",".join("?" for _ in clean_ids)
        with self._lock, self._conn(write=True) as conn:
            if act == "enable":
                cur = conn.execute(f"UPDATE link_pools SET status = 'active', updated_at = ? WHERE id IN ({ph})", [now, *clean_ids])
            elif act == "disable":
                cur = conn.execute(f"UPDATE link_pools SET status = 'disabled', updated_at = ? WHERE id IN ({ph})", [now, *clean_ids])
            elif act == "reset_usage":
                cur = conn.execute(
                    f"UPDATE link_pools SET use_count = 0, last_used_at = 0, last_used_site = '', used_sites_json = '[]', updated_at = ? WHERE id IN ({ph})",
                    [now, *clean_ids],
                )
            else:
                cur = conn.execute(f"DELETE FROM link_pools WHERE id IN ({ph})", clean_ids)
            affected = int(cur.rowcount or 0)
        return {"ok": True, "affected": affected, "action": act}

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
                sec_fp = _compute_item_fingerprint(eff_kind, clean_acct, clean_content, clean_secret, clean_tags)
                conn.execute(
                    """
                    INSERT INTO reusable_items (
                        id, slug, kind, title, account_or_key, content,
                        secret_enc, secret_hint, secret_fp, allow_agent_read, tags_json,
                        site_scope, enabled, note, use_count, last_used_at, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)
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
                        sec_fp,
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
                sec_fp = str(existing["secret_fp"] or "")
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
                        sec_fp = _compute_item_fingerprint(eff_kind, clean_acct, clean_content, eff_sec, clean_tags)
                    elif same_kind:
                        sec_enc = str(existing["secret_enc"] or "")
                        sec_hint = str(existing["secret_hint"] or "")
                        try:
                            raw_prev = unprotect_secret(sec_enc) if sec_enc else ""
                        except Exception:
                            raw_prev = ""
                        sec_fp = _compute_item_fingerprint(eff_kind, clean_acct, clean_content, raw_prev, clean_tags)
                    else:
                        sec_enc = ""
                        sec_hint = ""
                        sec_fp = _compute_item_fingerprint(eff_kind, clean_acct, clean_content, "", clean_tags)
                    if eff_kind == "totp" and not sec_enc:
                        raise ValueError("2FA 条目必须填写 Base32 密钥或 otpauth:// 链接")
                    if eff_kind == "account" and not clean_acct and not sec_enc:
                        raise ValueError("可复用账号/凭据至少需填写账号标识或密钥")
                else:
                    sec_enc = ""
                    sec_hint = ""
                    sec_fp = _compute_item_fingerprint(eff_kind, clean_acct, clean_content, "", clean_tags)
                conn.execute(
                    """
                    UPDATE reusable_items
                    SET slug = ?, kind = ?, title = ?, account_or_key = ?, content = ?,
                        secret_enc = ?, secret_hint = ?, secret_fp = ?, allow_agent_read = ?, tags_json = ?,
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
                        sec_fp,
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

    def batch_import_items(
        self,
        text: str,
        *,
        kind: str = "account",
        allow_agent_read: bool = False,
        tags: Any = None,
        site_scope: str = "*",
    ) -> dict[str, Any]:
        """批量导入常用资料：支持 totp (otpauth:// 或 标题 | Base32)、account (账号----密码 / 标题 | 账号 | 密码)、kv (key=val)、text。"""
        eff_kind = (kind or "account").strip().lower()
        if eff_kind not in ITEM_KINDS:
            raise ValueError(f"不支持的资料类型: {kind!r}")
        raw_text = text or ""
        if len(raw_text) > _MAX_BATCH_TEXT_CHARS:
            raise ValueError(f"批量导入文本超过大小上限 ({_MAX_BATCH_TEXT_CHARS} 字符)")
        raw_lines = [ln.strip() for ln in raw_text.splitlines() if ln.strip() and not ln.strip().startswith("#")]
        if not raw_lines:
            raise ValueError("导入内容为空，请每行粘贴一条资料")
        if len(raw_lines) > _MAX_BATCH_LINES:
            raise ValueError(f"单次最多导入 {_MAX_BATCH_LINES} 条，当前 {len(raw_lines)} 条")

        clean_tags = _normalize_tags(tags)
        eff_scope = _normalize_site_scope(site_scope)
        added = 0
        invalid = 0

        for idx, line in enumerate(raw_lines, 1):
            parts = [p.strip() for p in (line.split("----") if "----" in line else line.split("|"))]
            title = ""
            acct = ""
            content = ""
            sec = ""
            try:
                if eff_kind == "totp":
                    if len(parts) >= 3:
                        title, acct, sec = parts[0], parts[1], parts[2]
                    elif len(parts) == 2:
                        title, sec = parts[0], parts[1]
                    else:
                        sec = parts[0]
                        if sec.lower().startswith("otpauth://"):
                            parsed = urllib.parse.urlparse(sec)
                            lbl_raw = urllib.parse.unquote(parsed.path.lstrip("/"))
                            title = lbl_raw[:80] or f"2FA #{idx}"
                            acct = lbl_raw.split(":", 1)[1] if ":" in lbl_raw else ""
                        else:
                            title = f"2FA #{idx}"
                    self.upsert_item(
                        kind="totp",
                        title=title or f"2FA #{idx}",
                        account_or_key=acct,
                        secret=sec,
                        tags=clean_tags,
                        site_scope=eff_scope,
                    )
                elif eff_kind == "account":
                    if len(parts) >= 3:
                        title, acct, sec = parts[0], parts[1], parts[2]
                    elif len(parts) == 2:
                        acct, sec = parts[0], parts[1]
                        title = acct[:60]
                    else:
                        acct = parts[0]
                        title = acct[:60]
                    self.upsert_item(
                        kind="account",
                        title=title or f"账号 #{idx}",
                        account_or_key=acct,
                        secret=sec,
                        allow_agent_read=allow_agent_read,
                        tags=clean_tags,
                        site_scope=eff_scope,
                    )
                elif eff_kind == "kv":
                    if len(parts) >= 2:
                        acct, content = parts[0], parts[1]
                    elif "=" in line:
                        acct, content = [p.strip() for p in line.split("=", 1)]
                    else:
                        invalid += 1
                        continue
                    self.upsert_item(
                        kind="kv",
                        title=acct[:80] or f"字段 #{idx}",
                        account_or_key=acct,
                        content=content,
                        tags=clean_tags,
                        site_scope=eff_scope,
                    )
                else:
                    if len(parts) >= 2:
                        title, content = parts[0], parts[1]
                    else:
                        title, content = f"模板 #{idx}", parts[0]
                    self.upsert_item(
                        kind="text",
                        title=title or f"模板 #{idx}",
                        content=content,
                        tags=clean_tags,
                        site_scope=eff_scope,
                    )
                added += 1
            except ValueError:
                invalid += 1
        return {"ok": True, "added": added, "skipped": 0, "invalid": invalid, "total": len(self.list_items())}

    def batch_action_items(self, ids: list[str], action: str) -> dict[str, Any]:
        act = (action or "").strip().lower()
        if act not in ("enable", "disable", "delete", "allow_agent_read", "protect_agent_read"):
            raise ValueError(f"不支持的常用资料批量操作: {action!r}")
        clean_ids = [str(x).strip() for x in list(ids or [])[:500] if str(x).strip()]
        if not clean_ids:
            return {"ok": True, "affected": 0, "action": act}
        now = _now_ts()
        ph = ",".join("?" for _ in clean_ids)
        with self._lock, self._conn(write=True) as conn:
            if act == "enable":
                cur = conn.execute(f"UPDATE reusable_items SET enabled = 1, updated_at = ? WHERE id IN ({ph})", [now, *clean_ids])
            elif act == "disable":
                cur = conn.execute(f"UPDATE reusable_items SET enabled = 0, updated_at = ? WHERE id IN ({ph})", [now, *clean_ids])
            elif act == "allow_agent_read":
                cur = conn.execute(
                    f"UPDATE reusable_items SET allow_agent_read = 1, updated_at = ? WHERE kind = 'account' AND id IN ({ph})",
                    [now, *clean_ids],
                )
            elif act == "protect_agent_read":
                cur = conn.execute(
                    f"UPDATE reusable_items SET allow_agent_read = 0, updated_at = ? WHERE kind = 'account' AND id IN ({ph})",
                    [now, *clean_ids],
                )
            else:
                cur = conn.execute(f"DELETE FROM reusable_items WHERE id IN ({ph})", clean_ids)
            affected = int(cur.rowcount or 0)
        return {"ok": True, "affected": affected, "action": act}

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
    # 5.5 会话自动投喂清洗、先对比去重、整理入库与可选重探 (ingest_materials)
    # ------------------------------------------------------------------

    def _classify_ingest_line(
        self,
        line: str,
        *,
        target_section: str,
        provider: str,
        service_slug: str,
        existing_service_slugs: set[str],
    ) -> dict[str, Any]:
        """将清洗后的单行素材归类并格式化，返回内部候选记录（不落库）。"""
        sec = target_section
        raw = line.strip()
        if not raw or len(raw) > _MAX_SECRET_LEN:
            return {"section": "invalid", "reason": "空行或超过长度上限"}

        # 显式指定板块优先
        if sec == "card":
            parsed = _parse_card_line(raw, strict_auto=False)
            if not parsed:
                return {"section": "invalid", "reason": "未识别到 13~19 位有效卡号"}
            return {"section": "card", **parsed}

        if sec == "captcha":
            prov = (provider or "yescaptcha").strip().lower()
            prov = _LABELED_CAPTCHA_ALIASES.get(prov, prov)
            if prov not in CAPTCHA_PROVIDER_PRESETS:
                prov = "yescaptcha"
            lbl = ""
            val = raw
            if "----" in raw:
                val, lbl = [p.strip() for p in raw.split("----", 1)]
            elif "|" in raw:
                val, lbl = [p.strip() for p in raw.split("|", 1)]
            elif ":" in raw and raw.split(":", 1)[0].strip().lower() in _LABELED_CAPTCHA_ALIASES:
                p_head, val = [p.strip() for p in raw.split(":", 1)]
                prov = _LABELED_CAPTCHA_ALIASES[p_head.lower()]
            if not val or any(ch in val for ch in ("\r", "\n", "\x00")):
                return {"section": "invalid", "reason": "验证服务 Key 非法"}
            return {
                "section": "captcha",
                "provider": prov,
                "key": val,
                "label": lbl[:80],
                "hint": mask_secret(val),
                "fp": _secret_fingerprint(val),
            }

        if sec == "service":
            slug = _normalize_slug(service_slug, "svc") if service_slug.strip() else ""
            lbl = ""
            val = raw
            if "----" in raw:
                p0, p1 = [p.strip() for p in raw.split("----", 1)]
                if not slug and (p0.lower() in _LABELED_SERVICE_ALIASES or p0.lower() in existing_service_slugs):
                    slug = _LABELED_SERVICE_ALIASES.get(p0.lower(), p0.lower())
                    val = p1
                else:
                    val, lbl = p0, p1
            elif "|" in raw:
                p0, p1 = [p.strip() for p in raw.split("|", 1)]
                if not slug and (p0.lower() in _LABELED_SERVICE_ALIASES or p0.lower() in existing_service_slugs):
                    slug = _LABELED_SERVICE_ALIASES.get(p0.lower(), p0.lower())
                    val = p1
                else:
                    val, lbl = p0, p1
            elif ":" in raw:
                p0, p1 = [p.strip() for p in raw.split(":", 1)]
                if p0.lower() in _LABELED_SERVICE_ALIASES or p0.lower() in existing_service_slugs:
                    slug = _LABELED_SERVICE_ALIASES.get(p0.lower(), p0.lower())
                    val = p1
            if not slug:
                slug = self._infer_service_slug_from_key(val)
            if not slug:
                return {"section": "invalid", "reason": "无法识别外部接口归属，请指定 service_slug"}
            if not val or any(ch in val for ch in ("\r", "\n", "\x00")):
                return {"section": "invalid", "reason": "外部接口 Key 非法"}
            return {
                "section": "service",
                "service_slug": slug,
                "key": val,
                "label": lbl[:80],
                "hint": mask_secret(val),
                "fp": _secret_fingerprint(val),
            }

        if sec == "link":
            lbl = ""
            val_raw = raw
            if "----" in raw:
                val_raw, lbl = [p.strip() for p in raw.split("----", 1)]
            elif "|" in raw:
                val_raw, lbl = [p.strip() for p in raw.split("|", 1)]
            norm_val, cat = _normalize_clean_link(val_raw)
            if not norm_val or len(norm_val) > 2048:
                return {"section": "invalid", "reason": "链接内容为空或超长"}
            return {"section": "link", "category": cat, "value": norm_val, "label": lbl[:120], "hint": norm_val[:96]}

        if sec == "totp":
            parts = [p.strip() for p in (raw.split("----") if "----" in raw else raw.split("|"))]
            title, acct, secret_raw = "", "", ""
            if len(parts) >= 3:
                title, acct, secret_raw = parts[0], parts[1], parts[2]
            elif len(parts) == 2:
                title, secret_raw = parts[0], parts[1]
            else:
                secret_raw = re.sub(r"^(?:2fa|totp|otp)\s*[:：=]\s*", "", parts[0], flags=re.I).strip()
                if secret_raw.lower().startswith("otpauth://"):
                    parsed_u = urllib.parse.urlparse(secret_raw)
                    lbl_u = urllib.parse.unquote(parsed_u.path.lstrip("/"))
                    title = lbl_u[:80] or "2FA"
                    acct = lbl_u.split(":", 1)[1] if ":" in lbl_u else ""
            try:
                norm_b32 = _normalize_totp_base32(secret_raw)
            except ValueError as exc:
                return {"section": "invalid", "reason": str(exc)}
            return {
                "section": "totp",
                "title": (title or acct or f"2FA {mask_secret(norm_b32)}")[:100],
                "account_or_key": acct[:200],
                "secret": norm_b32,
                "hint": mask_secret(norm_b32),
                "fp": _secret_fingerprint(f"totp:{norm_b32}"),
            }

        if sec == "account":
            parts = [p.strip() for p in (raw.split("----") if "----" in raw else raw.split("|"))]
            if len(parts) >= 3:
                title, acct, pwd = parts[0], parts[1], parts[2]
            elif len(parts) == 2:
                acct, pwd = parts[0], parts[1]
                title = acct[:80]
            else:
                acct, pwd, title = parts[0], "", parts[0][:80]
            if not acct and not pwd:
                return {"section": "invalid", "reason": "账号内容为空"}
            return {
                "section": "account",
                "title": title[:100],
                "account_or_key": acct[:200],
                "secret": pwd,
                "hint": f"{acct[:40]} | {mask_secret(pwd)}" if pwd else acct[:60],
                "fp": _secret_fingerprint(f"account:{acct.lower()}:{pwd}"),
            }

        if sec == "kv":
            if "----" in raw:
                k_name, k_val = [p.strip() for p in raw.split("----", 1)]
            elif "|" in raw:
                k_name, k_val = [p.strip() for p in raw.split("|", 1)]
            elif "=" in raw:
                k_name, k_val = [p.strip() for p in raw.split("=", 1)]
            elif ":" in raw:
                k_name, k_val = [p.strip() for p in raw.split(":", 1)]
            else:
                return {"section": "invalid", "reason": "KV 格式需包含 = / : / | / ---- 分隔符"}
            if not k_name or not k_val:
                return {"section": "invalid", "reason": "KV 键或值为空"}
            return {
                "section": "kv",
                "title": k_name[:80],
                "account_or_key": k_name[:200],
                "content": k_val[:8000],
                "hint": f"{k_name[:40]}={k_val[:40]}",
                "fp": _secret_fingerprint(f"kv:{k_name.lower()}:{k_val}"),
            }

        if sec == "text":
            parts = [p.strip() for p in (raw.split("----") if "----" in raw else raw.split("|"))]
            title, content = (parts[0], parts[1]) if len(parts) >= 2 else (raw[:36], raw)
            if not content:
                return {"section": "invalid", "reason": "文本内容为空"}
            return {
                "section": "text",
                "title": title[:100],
                "content": content[:8000],
                "hint": content[:64],
                "fp": _secret_fingerprint(f"text:{content}"),
            }

        # --- auto 模式自动判型（显式标签/知名 Key 前缀/调用方上下文优先于卡片启发式，防误判）---
        # 1) otpauth:// 或显式 2FA/TOTP 前缀
        if raw.lower().startswith("otpauth://") or re.match(r"^(?:2fa|totp)\s*[:：=|]", raw, re.I):
            return self._classify_ingest_line(
                raw,
                target_section="totp",
                provider=provider,
                service_slug=service_slug,
                existing_service_slugs=existing_service_slugs,
            )

        # 2) 带显式前缀标签的验证服务 / 外部接口 Key（如 `yescaptcha: xxx` / `firecrawl | fc-xxx` / `exa: xxx`）
        m_lbl = re.match(r"^([a-zA-Z0-9_-]{2,24})\s*(?:[:：=]|----|\|)\s*(.+)$", raw)
        if m_lbl:
            head_low = m_lbl.group(1).strip().lower()
            tail_val = m_lbl.group(2).strip()
            if head_low in _LABELED_CAPTCHA_ALIASES and tail_val and "://" not in tail_val:
                return self._classify_ingest_line(
                    tail_val,
                    target_section="captcha",
                    provider=_LABELED_CAPTCHA_ALIASES[head_low],
                    service_slug="",
                    existing_service_slugs=existing_service_slugs,
                )
            if (head_low in _LABELED_SERVICE_ALIASES or head_low in existing_service_slugs) and tail_val and "://" not in tail_val:
                return self._classify_ingest_line(
                    tail_val,
                    target_section="service",
                    provider="",
                    service_slug=_LABELED_SERVICE_ALIASES.get(head_low, head_low),
                    existing_service_slugs=existing_service_slugs,
                )

        # 3) 知名 Key 前缀自动归入验证服务或外部接口多 Key 池
        key_only = raw.split("----", 1)[0].split("|", 1)[0].strip()
        if key_only.upper().startswith("CAP-") and len(key_only) >= 20:
            return self._classify_ingest_line(
                raw,
                target_section="captcha",
                provider="capsolver",
                service_slug="",
                existing_service_slugs=existing_service_slugs,
            )
        inferred_svc = self._infer_service_slug_from_key(key_only)
        if inferred_svc:
            return self._classify_ingest_line(
                raw,
                target_section="service",
                provider="",
                service_slug=inferred_svc,
                existing_service_slugs=existing_service_slugs,
            )

        # 4) 调用方显式指定 provider / service_slug 上下文优先于卡片启发式
        if provider.strip():
            return self._classify_ingest_line(
                raw,
                target_section="captcha",
                provider=provider,
                service_slug="",
                existing_service_slugs=existing_service_slugs,
            )
        if service_slug.strip():
            return self._classify_ingest_line(
                raw,
                target_section="service",
                provider="",
                service_slug=service_slug,
                existing_service_slugs=existing_service_slugs,
            )

        # 5) 虚拟卡 / 银行卡（含卡号+有效期/CVV 或标准 Luhn 卡段）
        parsed_card = _parse_card_line(raw, strict_auto=True)
        if parsed_card is not None:
            return {"section": "card", **parsed_card}

        # 6) URL / GitHub / 社交主页链接
        low = raw.lower()
        if (
            low.startswith(("http://", "https://"))
            or low.startswith("github.com/")
            or any(low.startswith(f"{sh}/") for sh in _SOCIAL_HOSTS)
        ):
            return self._classify_ingest_line(
                raw,
                target_section="link",
                provider="",
                service_slug="",
                existing_service_slugs=existing_service_slugs,
            )

        # 7) 邮箱账号凭据（email----password 或 email | password）
        if ("----" in raw or "|" in raw) and "@" in raw.split("----", 1)[0].split("|", 1)[0]:
            return self._classify_ingest_line(
                raw,
                target_section="account",
                provider="",
                service_slug="",
                existing_service_slugs=existing_service_slugs,
            )

        # 8) .env 风格 KEY=VAL 智能分流：严禁把敏感 API Key / TOTP / Secret 明文落入 unencrypted kv
        if "=" in raw:
            k_left, v_raw = raw.split("=", 1)
            k_left = k_left.strip()
            v_right = v_raw.strip().strip("\"'")
            if k_left and re.fullmatch(r"[A-Za-z0-9_.\-]{2,48}", k_left) and v_right:
                k_low = k_left.lower()
                # 8a) 命中已知外部接口 Key 前缀 -> 直接加密入外部接口池
                env_svc = self._infer_service_slug_from_key(v_right)
                if env_svc:
                    return self._classify_ingest_line(
                        f"{v_right} | {k_left}",
                        target_section="service",
                        provider="",
                        service_slug=env_svc,
                        existing_service_slugs=existing_service_slugs,
                    )
                # 8b) 命中验证服务环境变量名或 CAP- 前缀 -> 直接加密入验证服务
                if v_right.upper().startswith("CAP-") and len(v_right) >= 20:
                    return self._classify_ingest_line(
                        f"{v_right} | {k_left}",
                        target_section="captcha",
                        provider="capsolver",
                        service_slug="",
                        existing_service_slugs=existing_service_slugs,
                    )
                for calias, cprov in _LABELED_CAPTCHA_ALIASES.items():
                    if calias in k_low:
                        return self._classify_ingest_line(
                            f"{v_right} | {k_left}",
                            target_section="captcha",
                            provider=cprov,
                            service_slug="",
                            existing_service_slugs=existing_service_slugs,
                        )
                # 8c) 命中 TOTP/2FA 环境变量 -> 直接加密入 2FA
                if any(tok in k_low for tok in ("totp", "2fa", "otp_secret")):
                    totp_rec = self._classify_ingest_line(
                        f"{k_left} | {v_right}",
                        target_section="totp",
                        provider="",
                        service_slug="",
                        existing_service_slugs=existing_service_slugs,
                    )
                    if totp_rec["section"] == "totp":
                        return totp_rec
                # 8d) 其它疑似敏感密钥/令牌环境变量 -> 拒绝明文入 KV，要求显式指定加密板块
                if _SENSITIVE_ENV_KEY_RE.search(k_left) or _SECRET_VALUE_PREFIX_RE.match(v_right):
                    return {
                        "section": "invalid",
                        "reason": f"检测到疑似敏感环境变量 ({k_left})，为防明文落入 KV 已拒绝；请明确指定 target_section（如 service/captcha/totp/account）",
                    }
                return self._classify_ingest_line(
                    raw,
                    target_section="kv",
                    provider="",
                    service_slug="",
                    existing_service_slugs=existing_service_slugs,
                )

        return {"section": "invalid", "reason": "无法自动判型，请明确指定 target_section（如 captcha/service/card/link/account/text）"}

    @staticmethod
    def _infer_service_slug_from_key(key: str) -> str:
        k = (key or "").strip()
        if len(k) < 12 or " " in k or "://" in k:
            return ""
        if k.startswith("fc-"):
            return "firecrawl"
        if k.startswith("jina_"):
            return "jina_reader"
        if k.startswith("tvly-"):
            return "tavily"
        if k.startswith(("ghp_", "github_pat_")):
            return "github_api"
        if k.startswith("apify_api_"):
            return "apify"
        return ""

    def ingest_materials(
        self,
        raw_text: str = "",
        *,
        target_section: str = "auto",
        provider: str = "",
        service_slug: str = "",
        service_name: str = "",
        base_url: str = "",
        auth_type: str = "bearer",
        auth_param: str = "Authorization",
        tags: Any = None,
        site_scope: str = "*",
        note: str = "",
        allow_agent_read: bool | None = None,
        dry_run: bool = False,
        probe: bool = False,
        probe_existing: bool = False,
    ) -> dict[str, Any]:
        """会话自动素材入库闭环：先与素材库已有数据比对去重 → 挑出新增项清洗排版 → 加密落库 → 可选在线重探。

        全程返回脱敏统计与摘要，绝不在结果中回显任何明文卡号、CVV、API Key 或 TOTP 种子。
        """
        sec = (target_section or "auto").strip().lower()
        allowed_secs = frozenset({"auto", "captcha", "service", "link", "card", "totp", "account", "kv", "text"})
        if sec not in allowed_secs:
            raise ValueError(f"不支持的 target_section: {target_section!r}（支持: {', '.join(sorted(allowed_secs))}）")

        text_in = str(raw_text or "")
        if len(text_in) > _MAX_BATCH_TEXT_CHARS:
            raise ValueError(f"投喂内容超过大小上限 ({_MAX_BATCH_TEXT_CHARS} 字符)")

        folded_lines = _preprocess_ingest_lines(text_in) if text_in.strip() else []
        if len(folded_lines) > _MAX_BATCH_LINES:
            raise ValueError(f"单次最多处理 {_MAX_BATCH_LINES} 条素材，当前 {len(folded_lines)} 条")

        clean_tags = _normalize_tags(tags)
        eff_scope = _normalize_site_scope(site_scope)
        clean_note = (note or "").strip()[:300]
        eff_base_url = _validate_https_api_base(base_url, allow_empty=True) if base_url.strip() else ""

        # Step 1: 读取素材库既有指纹索引（先比对，再挑新；dry_run=True 时纯只读不写库）
        existing_cap_fps: dict[str, set[str]] = {}
        existing_svc_by_slug: dict[str, str] = {}
        existing_svc_key_fps: dict[str, set[str]] = {}
        existing_links: set[tuple[str, str]] = set()
        existing_item_fps: set[str] = set()

        with self._lock, self._conn(write=(not dry_run)) as conn:
            for r in conn.execute("SELECT id, provider, key_fp, api_key_enc FROM captcha_providers").fetchall():
                prov_k = str(r["provider"] or "").lower()
                fp = str(r["key_fp"] or "")
                if not fp and r["api_key_enc"]:
                    try:
                        fp = _secret_fingerprint(unprotect_secret(str(r["api_key_enc"])))
                        if not dry_run:
                            conn.execute("UPDATE captcha_providers SET key_fp = ? WHERE id = ?", (fp, str(r["id"])))
                    except Exception:
                        pass
                if fp:
                    existing_cap_fps.setdefault(prov_k, set()).add(fp)

            for r in conn.execute("SELECT id, slug FROM external_services").fetchall():
                existing_svc_by_slug[str(r["slug"]).lower()] = str(r["id"])

            for r in conn.execute("SELECT service_id, key_fp FROM service_keys").fetchall():
                if r["key_fp"]:
                    existing_svc_key_fps.setdefault(str(r["service_id"]), set()).add(str(r["key_fp"]))

            for r in conn.execute("SELECT category, value FROM link_pools").fetchall():
                existing_links.add((str(r["category"]).lower(), str(r["value"])))

            for r in conn.execute(
                "SELECT id, kind, account_or_key, content, secret_enc, secret_fp, tags_json FROM reusable_items"
            ).fetchall():
                fp = str(r["secret_fp"] or "")
                if not fp:
                    raw_s = ""
                    if r["secret_enc"]:
                        try:
                            raw_s = unprotect_secret(str(r["secret_enc"]))
                        except Exception:
                            raw_s = ""
                    fp = _compute_item_fingerprint(
                        str(r["kind"] or "text"),
                        str(r["account_or_key"] or ""),
                        str(r["content"] or ""),
                        raw_s,
                        _safe_json_loads_list(r["tags_json"]),
                    )
                    if fp and not dry_run:
                        conn.execute("UPDATE reusable_items SET secret_fp = ? WHERE id = ?", (fp, str(r["id"])))
                if fp:
                    existing_item_fps.add(fp)

        # Step 2: 清洗分类 + 与库内及批内双层比对去重
        existing_slug_set = set(existing_svc_by_slug.keys())
        to_add: list[dict[str, Any]] = []
        duplicate_items: list[dict[str, Any]] = []
        invalid_items: list[dict[str, Any]] = []
        by_section: dict[str, dict[str, int]] = {}

        def _bump(s_name: str, field: str) -> None:
            b = by_section.setdefault(s_name, {"added": 0, "duplicate": 0, "invalid": 0})
            b[field] = int(b.get(field, 0)) + 1

        batch_cap_fps: dict[str, set[str]] = {}
        batch_svc_fps: dict[str, set[str]] = {}
        batch_links: set[tuple[str, str]] = set()
        batch_item_fps: set[str] = set()

        for idx, line in enumerate(folded_lines, 1):
            rec = self._classify_ingest_line(
                line,
                target_section=sec,
                provider=provider,
                service_slug=service_slug,
                existing_service_slugs=existing_slug_set,
            )
            rsec = rec["section"]
            if rsec == "invalid":
                invalid_items.append({"line": idx, "reason": rec.get("reason", "格式无法识别")})
                _bump("invalid", "invalid")
                continue

            if rsec == "captcha":
                prov_k = rec["provider"]
                fp = rec["fp"]
                if prov_k == "custom" and not eff_base_url:
                    invalid_items.append({"line": idx, "reason": "自定义验证服务缺少 HTTPS base_url"})
                    _bump("captcha", "invalid")
                    continue
                if fp in existing_cap_fps.get(prov_k, set()) or fp in batch_cap_fps.get(prov_k, set()):
                    duplicate_items.append({"section": "captcha", "provider": prov_k, "hint": rec["hint"], "reason": "已存在相同验证服务 Key"})
                    _bump("captcha", "duplicate")
                    continue
                batch_cap_fps.setdefault(prov_k, set()).add(fp)
                to_add.append(rec)

            elif rsec == "service":
                sslug = rec["service_slug"].lower()
                fp = rec["fp"]
                sid = existing_svc_by_slug.get(sslug, "")
                if (sid and fp in existing_svc_key_fps.get(sid, set())) or fp in batch_svc_fps.get(sslug, set()):
                    duplicate_items.append({"section": "service", "service": sslug, "hint": rec["hint"], "reason": "该接口 Key 池已存在相同密钥"})
                    _bump("service", "duplicate")
                    continue
                if not sid and sslug not in _SERVICE_PRESET_BY_SLUG and not eff_base_url:
                    invalid_items.append({"line": idx, "reason": f"未知外部接口 {sslug}，新建自定义接口请提供 HTTPS base_url"})
                    _bump("service", "invalid")
                    continue
                batch_svc_fps.setdefault(sslug, set()).add(fp)
                to_add.append(rec)

            elif rsec == "link":
                lk = (rec["category"], rec["value"])
                if lk in existing_links or lk in batch_links:
                    duplicate_items.append({"section": "link", "category": rec["category"], "hint": rec["hint"], "reason": "链接池已存在相同条目"})
                    _bump("link", "duplicate")
                    continue
                batch_links.add(lk)
                to_add.append(rec)

            else:
                fp = rec["fp"]
                if fp in existing_item_fps or fp in batch_item_fps:
                    duplicate_items.append({"section": rsec, "hint": rec.get("hint") or rec.get("display_key") or "", "reason": "常用资料库已存在相同条目"})
                    _bump(rsec, "duplicate")
                    continue
                batch_item_fps.add(fp)
                to_add.append(rec)

        # Step 3: 写入新增项（dry_run=True 时仅预览不写库）
        added_items: list[dict[str, Any]] = []
        new_cap_ids: list[str] = []
        new_svc_keys_by_sid: dict[str, list[str]] = {}
        sid_to_slug: dict[str, str] = {v: k for k, v in existing_svc_by_slug.items()}
        new_totp_slugs: list[str] = []

        if dry_run:
            for rec in to_add:
                rsec = rec["section"]
                _bump(rsec, "added")
                preview_entry: dict[str, Any] = {"section": rsec, "hint": rec.get("hint") or rec.get("display_key") or ""}
                if rsec == "card":
                    preview_entry["title"] = rec["title"]
                    preview_entry["luhn_ok"] = rec["luhn_ok"]
                elif rsec == "captcha":
                    preview_entry["provider"] = rec["provider"]
                elif rsec == "service":
                    preview_entry["service"] = rec["service_slug"]
                elif rsec == "link":
                    preview_entry["category"] = rec["category"]
                added_items.append(preview_entry)
        else:
            now = _now_ts()
            with self._lock, self._conn(write=True) as conn:
                for rec in to_add:
                    rsec = rec["section"]
                    if rsec == "captcha":
                        prov = rec["provider"]
                        preset = CAPTCHA_PROVIDER_PRESETS[prov]
                        eff_api_base = eff_base_url or preset["default_base"]
                        if not eff_api_base:
                            invalid_items.append({"reason": "自定义验证服务缺少 HTTPS base_url"})
                            _bump("captcha", "invalid")
                            continue
                        cur_cnt = conn.execute(
                            "SELECT COUNT(*) FROM captcha_providers WHERE provider = ?", (prov,)
                        ).fetchone()[0]
                        has_def = bool(
                            conn.execute(
                                "SELECT 1 FROM captcha_providers WHERE is_default = 1 AND enabled = 1 LIMIT 1"
                            ).fetchone()
                        )
                        new_id = f"cap_{secrets.token_hex(5)}"
                        disp_name = rec["label"] or f"{preset['label']} #{cur_cnt + 1}"
                        conn.execute(
                            """
                            INSERT INTO captcha_providers (
                                id, provider, name, api_base, api_key_enc, api_key_hint, key_fp,
                                enabled, is_default, balance, currency, last_checked_at,
                                last_error, note, created_at, updated_at
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, NULL, ?, 0, '', ?, ?, ?)
                            """,
                            (
                                new_id,
                                prov,
                                disp_name[:80],
                                eff_api_base,
                                protect_secret(rec["key"]),
                                rec["hint"],
                                rec["fp"],
                                0 if has_def else 1,
                                preset["currency"],
                                clean_note or rec["label"],
                                now,
                                now,
                            ),
                        )
                        new_cap_ids.append(new_id)
                        _bump("captcha", "added")
                        added_items.append({"section": "captcha", "id": new_id, "provider": prov, "name": disp_name[:80], "hint": rec["hint"]})

                    elif rsec == "service":
                        sslug = rec["service_slug"].lower()
                        sid = existing_svc_by_slug.get(sslug, "")
                        if not sid:
                            preset = _SERVICE_PRESET_BY_SLUG.get(sslug)
                            if preset:
                                s_name = service_name.strip()[:80] or preset["name"]
                                s_cat = preset["category"]
                                s_base = eff_base_url or preset["base_url"]
                                s_auth = preset["auth_type"]
                                s_param = preset["auth_param"]
                                s_note = clean_note or preset["note"]
                            else:
                                s_name = service_name.strip()[:80] or sslug
                                s_cat = "other"
                                s_base = eff_base_url
                                s_auth = auth_type if auth_type in SERVICE_AUTH_TYPES else "bearer"
                                s_param = auth_param or "Authorization"
                                s_note = clean_note
                            sid = f"svc_{secrets.token_hex(5)}"
                            conn.execute(
                                """
                                INSERT INTO external_services (
                                    id, slug, name, category, base_url, auth_type, auth_param,
                                    secret_enc, secret_hint, extra_headers_json, tags_json,
                                    site_scope, enabled, note, use_count, last_used_at, created_at, updated_at
                                ) VALUES (?, ?, ?, ?, ?, ?, ?, '', '', '{}', ?, ?, 1, ?, 0, 0, ?, ?)
                                """,
                                (
                                    sid,
                                    sslug,
                                    s_name,
                                    s_cat,
                                    s_base,
                                    s_auth,
                                    s_param,
                                    json.dumps(_normalize_tags([*clean_tags, "auto_ingest"]), ensure_ascii=False),
                                    eff_scope,
                                    s_note[:400],
                                    now,
                                    now,
                                ),
                            )
                            existing_svc_by_slug[sslug] = sid
                            sid_to_slug[sid] = sslug

                        kid = f"sky_{secrets.token_hex(5)}"
                        conn.execute(
                            """
                            INSERT INTO service_keys (
                                id, service_id, key_enc, key_hint, key_fp, label,
                                status, cooldown_until, use_count, fail_count, last_used_at,
                                last_error, created_at, updated_at
                            ) VALUES (?, ?, ?, ?, ?, ?, 'active', 0, 0, 0, 0, '', ?, ?)
                            """,
                            (
                                kid,
                                sid,
                                protect_secret(rec["key"]),
                                rec["hint"],
                                rec["fp"],
                                (rec["label"] or clean_note)[:80],
                                now,
                                now,
                            ),
                        )
                        self._sync_service_primary_secret(conn, sid)
                        new_svc_keys_by_sid.setdefault(sid, []).append(kid)
                        _bump("service", "added")
                        added_items.append({"section": "service", "service": sslug, "key_id": kid, "hint": rec["hint"]})

                    elif rsec == "link":
                        new_id = f"lnk_{secrets.token_hex(5)}"
                        conn.execute(
                            """
                            INSERT INTO link_pools (
                                id, category, value, label, tags_json, site_scope, status,
                                use_count, last_used_at, last_used_site, used_sites_json,
                                note, created_at, updated_at
                            ) VALUES (?, ?, ?, ?, ?, ?, 'active', 0, 0, '', '[]', ?, ?, ?)
                            """,
                            (
                                new_id,
                                rec["category"],
                                rec["value"],
                                rec["label"],
                                json.dumps(_normalize_tags([*clean_tags, "auto_ingest"]), ensure_ascii=False),
                                eff_scope,
                                clean_note,
                                now,
                                now,
                            ),
                        )
                        _bump("link", "added")
                        added_items.append({"section": "link", "id": new_id, "category": rec["category"], "value": rec["value"]})

                    else:
                        item_kind = "account" if rsec == "card" else rsec
                        item_tags = _normalize_tags(
                            [*clean_tags, "card", rec["brand"].lower(), "auto_ingest"]
                            if rsec == "card"
                            else [*clean_tags, "auto_ingest"]
                        )
                        eff_allow_read = (
                            bool(allow_agent_read)
                            if allow_agent_read is not None
                            else (rsec == "card")
                        )
                        raw_title = rec["title"]
                        raw_acct = rec["display_key"] if rsec == "card" else rec.get("account_or_key", "")
                        raw_content = rec.get("content", "") if item_kind in ("text", "kv") else ""
                        raw_sec = rec["formatted_secret"] if rsec == "card" else rec.get("secret", "")
                        sec_enc = protect_secret(raw_sec) if (item_kind in ("account", "totp") and raw_sec) else ""
                        sec_hint = rec["masked"] if rsec == "card" else (mask_secret(raw_sec) if raw_sec else "")
                        item_note = clean_note
                        if rsec == "card":
                            luhn_tag = "Luhn校验通过" if rec["luhn_ok"] else "非标准Luhn"
                            item_note = f"{rec['brand']} · {luhn_tag}" + (f" · {clean_note}" if clean_note else "")

                        base_slug = _normalize_slug(
                            f"{rec['brand']}_{rec['digits'][:4]}_{rec['digits'][-4:]}" if rsec == "card" else raw_title,
                            item_kind,
                        )
                        cand_slug = base_slug
                        suf = 2
                        while conn.execute("SELECT 1 FROM reusable_items WHERE slug = ?", (cand_slug,)).fetchone():
                            cand_slug = f"{base_slug[:42]}_{suf}"
                            suf += 1

                        new_id = f"itm_{secrets.token_hex(5)}"
                        conn.execute(
                            """
                            INSERT INTO reusable_items (
                                id, slug, kind, title, account_or_key, content,
                                secret_enc, secret_hint, secret_fp, allow_agent_read, tags_json,
                                site_scope, enabled, note, use_count, last_used_at, created_at, updated_at
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 0, 0, ?, ?)
                            """,
                            (
                                new_id,
                                cand_slug,
                                item_kind,
                                raw_title[:100],
                                raw_acct[:200],
                                raw_content[:8000],
                                sec_enc,
                                sec_hint,
                                rec["fp"],
                                1 if (item_kind == "account" and eff_allow_read) else 0,
                                json.dumps(item_tags, ensure_ascii=False),
                                eff_scope,
                                item_note[:400],
                                now,
                                now,
                            ),
                        )
                        if rsec == "totp":
                            new_totp_slugs.append(cand_slug)
                        _bump(rsec, "added")
                        entry_summary: dict[str, Any] = {
                            "section": rsec,
                            "id": new_id,
                            "slug": cand_slug,
                            "title": raw_title[:100],
                            "hint": rec["display_key"] if rsec == "card" else rec["hint"],
                        }
                        if rsec == "card":
                            entry_summary["brand"] = rec["brand"]
                            entry_summary["luhn_ok"] = rec["luhn_ok"]
                            entry_summary["allow_agent_read"] = eff_allow_read
                        added_items.append(entry_summary)

        # Step 4: 可选重新探测（全局单次外发探测预算严格 <= 15 把 / 4 并发，全程零明文）
        probe_summary: dict[str, Any] = {}
        if probe and not dry_run:
            probe_budget = 15
            cap_probe_ids = new_cap_ids[:probe_budget]
            if not cap_probe_ids and (probe_existing or (not folded_lines and sec in ("auto", "captcha"))):
                cap_probe_ids = [c["id"] for c in self.list_captcha_providers() if c["enabled"]][:probe_budget]
            if cap_probe_ids:
                probe_summary["captcha"] = self.batch_check_captcha_balances(cap_probe_ids, max_workers=4)
                probe_budget = max(0, probe_budget - len(cap_probe_ids))

            svc_probes: dict[str, Any] = {}
            if probe_budget > 0 and new_svc_keys_by_sid:
                for sid, kids in new_svc_keys_by_sid.items():
                    if probe_budget <= 0:
                        break
                    sliced = kids[:probe_budget]
                    if not sliced:
                        continue
                    label_slug = sid_to_slug.get(sid, sid)
                    svc_probes[label_slug] = self.batch_test_service_keys(sid, key_ids=sliced, max_workers=4)
                    probe_budget = max(0, probe_budget - len(sliced))
            elif probe_budget > 0 and (probe_existing or (not folded_lines and sec == "service" and service_slug.strip())):
                raw_s_low = service_slug.strip().lower()
                alias_slug = _LABELED_SERVICE_ALIASES.get(raw_s_low, raw_s_low)
                target_slug = _normalize_slug(alias_slug, "svc") if alias_slug else ""
                if target_slug and target_slug in existing_svc_by_slug:
                    tsid = existing_svc_by_slug[target_slug]
                    active_kids = [
                        k["id"] for k in self.list_service_keys(tsid) if k.get("status") != "disabled"
                    ][:probe_budget]
                    if active_kids:
                        svc_probes[target_slug] = self.batch_test_service_keys(tsid, key_ids=active_kids, max_workers=4)
                        probe_budget = max(0, probe_budget - len(active_kids))
            if svc_probes:
                probe_summary["services"] = svc_probes

            if new_totp_slugs:
                totp_checks: list[dict[str, Any]] = []
                for tslug in new_totp_slugs[:15]:
                    try:
                        tc = self.get_item_totp(tslug)
                        totp_checks.append({"slug": tslug, "ok": True, "remaining": tc["remaining"]})
                    except Exception as exc:
                        totp_checks.append({"slug": tslug, "ok": False, "error": sanitize_error_text(str(exc), 160)})
                probe_summary["totp"] = totp_checks

        return {
            "ok": True,
            "dry_run": bool(dry_run),
            "compared_total": len(folded_lines),
            "added_count": len(added_items),
            "duplicate_count": len(duplicate_items),
            "invalid_count": len(invalid_items),
            "by_section": by_section,
            "added_items": added_items[:50],
            "duplicate_items": duplicate_items[:50],
            "invalid_items": invalid_items[:20],
            "probe_summary": probe_summary,
            "summary": self.get_summary(),
        }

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
                    "key_count": s["key_count"],
                    "active_key_count": s["active_key_count"],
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
