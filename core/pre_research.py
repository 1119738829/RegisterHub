"""社区版三库分离预研与复用检索器（pre-research.community.v1，纯标准库，默认零网络）。

严格在当前仓库根目录内执行只读、脱敏检索，绝不访问仓外目录或任何凭据/台账文件：
  1. 文档与技能库（docs_knowledge）：检索 README.md、AGENTS.md、docs/*.md、skills/*.md 的相关章节指引；
  2. 现有站点适配器库（existing_adapters）：仅 AST 读取 sites/*.py 的模块简介与 target_url 纯主机名，
     绝不读取 .env、config.json、accounts.txt、failed.txt、*.db 或任何仓外同级目录；
  3. 本地核心组件与开源评估库（local_components + github_assessment）：扫描 core/*.py 模块简介与公开导出，
     并调用 core.github_components.assess 核对本地依赖；默认 include_github=False 严格离线不发网。
"""

from __future__ import annotations

import ast
import os
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from core import github_components, github_research
from core.secrets import sanitize_error_text

SCHEMA_VERSION = "pre-research.community.v1"

_MAX_SCAN_FILE_BYTES = 256 * 1024
_TOKEN_RE = re.compile(r"[a-z0-9][a-z0-9._-]{1,40}|[\u4e00-\u9fff]{2,10}")
_HOSTNAME_RE = re.compile(
    r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$"
)
_EXTRA_SECRET_RE = re.compile(
    r"\b(?:gh[opsu]_[A-Za-z0-9]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b"
)
_LEDGER_LINE_RE = re.compile(r"\S+----\S+")
_STOP_WORDS = frozenset({
    "http", "https", "www", "com", "org", "net", "io", "ai", "dev", "app",
    "register", "signup", "sign", "login", "auth", "page", "site", "web",
    "the", "and", "for", "with", "from", "this", "that",
})

_GITHUB_CATEGORY_ALIASES: dict[str, tuple[str, ...]] = {
    "markdown": ("markdown", "markdown-it", "mistune", "md解析", "markdown解析"),
    "csv": ("csv", "tsv", "逗号分隔"),
    "xlsx": ("xlsx", "excel", "openpyxl", "calamine", "电子表格"),
    "datetime": ("datetime", "dateutil", "日期解析", "时间解析", "date parser"),
    "virtual_list": ("virtual_list", "virtual list", "虚拟列表", "react-window", "virtuoso"),
    "charts": ("charts", "chart", "recharts", "echarts", "图表", "折线图", "柱状图"),
}

_CORE_SYNONYMS: tuple[frozenset[str], ...] = (
    frozenset({"turnstile", "hcaptcha", "recaptcha", "captcha", "ticket", "取票", "人机", "验证", "盾"}),
    frozenset({"slider", "滑块", "缺口", "轨迹", "bezier", "solver", "opencv"}),
    frozenset({"pilot", "form", "forms", "表单", "点击", "输入", "human_type", "smart_click"}),
    frozenset({"mail", "email", "otp", "邮箱", "验证码", "收信", "接码", "imap", "tempmail"}),
    frozenset({"proxy", "ip", "代理", "出口", "住宅", "scorer", "纯净度"}),
    frozenset({"har", "protocol", "rest", "api", "纯协议", "抓包", "流量"}),
    frozenset({"browser", "chrome", "cdp", "stealth", "指纹", "patchright", "runner"}),
    frozenset({"lock", "locks", "台账", "accounts", "failed", "原子写", "exporter"}),
    frozenset({"vault", "素材库", "totp", "2fa", "luhn", "card", "卡片"}),
    frozenset({"identity", "人设", "姓名", "密码", "persona"}),
    frozenset({"window", "calibrator", "视窗", "布局", "缩放", "zoom"}),
)


def _is_junction(path: Path) -> bool:
    fn = getattr(os.path, "isjunction", None)
    return bool(fn(path)) if callable(fn) else False


def _safe_contained_dir(root_resolved: Path, rel_name: str) -> Path | None:
    """确认子目录严格位于仓库根目录下且非符号链接/NTFS 联接点。"""
    candidate = root_resolved / rel_name
    if not candidate.exists() or candidate.is_symlink() or _is_junction(candidate):
        return None
    try:
        resolved = candidate.resolve()
    except OSError:
        return None
    if resolved != candidate or resolved.parent != root_resolved or not resolved.is_dir():
        return None
    return resolved


def _safe_contained_file(root_resolved: Path, target: Path) -> Path | None:
    """确认文件及所有中间目录均位于仓库根目录下且无符号链接/联接点逃逸。"""
    try:
        rel = target.relative_to(root_resolved)
    except ValueError:
        return None
    cur = root_resolved
    for seg in rel.parts:
        cur = cur / seg
        if cur.is_symlink() or _is_junction(cur):
            return None
    try:
        resolved = cur.resolve()
    except OSError:
        return None
    if resolved != cur or root_resolved not in resolved.parents or not resolved.is_file():
        return None
    try:
        if resolved.stat().st_size > _MAX_SCAN_FILE_BYTES:
            return None
    except OSError:
        return None
    return resolved


def _redact_preview(text: str, max_len: int = 200) -> str:
    collapsed = " ".join(str(text or "").split())
    if not collapsed:
        return ""
    cleaned = sanitize_error_text(collapsed, max_len=max_len * 2)
    cleaned = _EXTRA_SECRET_RE.sub("***", cleaned)
    cleaned = _LEDGER_LINE_RE.sub("***", cleaned)
    return cleaned[:max_len]


def _safe_url_host(raw_url: str) -> str:
    """仅提取规范化公网主机名（不含账密、路径与查询串），非法或 data: URI 返回空串。"""
    raw = str(raw_url or "").strip()
    if not raw or any(c.isspace() or ord(c) < 32 for c in raw):
        return ""
    if "://" in raw:
        try:
            parts = urlsplit(raw)
        except ValueError:
            return ""
        if parts.scheme.lower() not in ("http", "https"):
            return ""
        host = (parts.hostname or "").strip().lower()
    else:
        if raw.lower().startswith(("data:", "javascript:", "file:")):
            return ""
        host = raw.split("/", 1)[0].split("?", 1)[0].split("#", 1)[0]
        if "@" in host:
            host = host.rsplit("@", 1)[-1]
        host = host.split(":", 1)[0].strip().lower()
    if not host or "." not in host or not _HOSTNAME_RE.fullmatch(host):
        return ""
    return host[4:] if host.startswith("www.") else host


def _tokenize(text: str) -> list[str]:
    low = (text or "").strip().lower()[:600]
    tokens: list[str] = []
    seen: set[str] = set()
    for match in _TOKEN_RE.finditer(low):
        tok = match.group(0).strip("._-")
        if len(tok) < 2 or tok in _STOP_WORDS or tok in seen:
            continue
        seen.add(tok)
        tokens.append(tok)
        if len(tokens) >= 24:
            break
    return tokens


def _expand_tokens(tokens: list[str]) -> set[str]:
    expanded = set(tokens)
    for grp in _CORE_SYNONYMS:
        if any(t in grp for t in tokens):
            expanded.update(grp)
    return expanded


def _score_text(blob: str, tokens: list[str], expanded: set[str]) -> int:
    low = blob.lower()
    score = 0
    for tok in tokens:
        if tok in low:
            score += 5
    for syn in expanded.difference(tokens):
        if syn in low:
            score += 2
    return score


def _iter_markdown_sections(text: str) -> list[tuple[str, int, str]]:
    """按 ATX 标题拆分 Markdown 章节并忽略围栏代码块内的伪标题。"""
    lines = text.splitlines()
    sections: list[tuple[str, int, list[str]]] = []
    cur_title = "(overview)"
    cur_line = 1
    cur_body: list[str] = []
    fence = ""
    for idx, line in enumerate(lines, 1):
        if fence:
            if re.fullmatch(r" {0,3}" + re.escape(fence) + re.escape(fence[0]) + r"*[ \t]*", line):
                fence = ""
            continue
        opening = re.match(r" {0,3}(`{3,}|~{3,})", line)
        if opening:
            fence = opening[1]
            continue
        h = re.match(r" {0,3}(#{1,6})[ \t]+(.+)", line)
        if h:
            if cur_body or cur_title != "(overview)":
                sections.append((cur_title, cur_line, cur_body))
            cur_title = re.sub(r"[ \t]+#+$", "", h[2].strip()).strip("`")[:100]
            cur_line = idx
            cur_body = []
        else:
            stripped = line.strip()
            if stripped and len(cur_body) < 12:
                cur_body.append(stripped)
    if cur_body or cur_title != "(overview)":
        sections.append((cur_title, cur_line, cur_body))
    return [(title, ln, " ".join(body)) for title, ln, body in sections]


def _scan_docs_knowledge(
    root_resolved: Path,
    tokens: list[str],
    expanded: set[str],
    *,
    limit: int = 8,
) -> dict[str, Any]:
    """库 1：只读扫描社区版 README.md、AGENTS.md、docs/*.md、skills/*.md。"""
    candidates: list[tuple[str, Path]] = []
    for top_name in ("README.md", "AGENTS.md"):
        fp = _safe_contained_file(root_resolved, root_resolved / top_name)
        if fp is not None:
            candidates.append((top_name, fp))
    for sub in ("docs", "skills"):
        sub_dir = _safe_contained_dir(root_resolved, sub)
        if sub_dir is None:
            continue
        try:
            children = sorted(sub_dir.iterdir(), key=lambda p: p.name.lower())
        except OSError:
            children = []
        for child in children:
            if child.name.startswith(".") or child.suffix.lower() != ".md":
                continue
            fp = _safe_contained_file(root_resolved, child)
            if fp is not None:
                candidates.append((f"{sub}/{child.name}", fp))

    scored: list[tuple[int, int, dict[str, Any]]] = []
    overview: list[dict[str, Any]] = []
    seq = 0
    for rel_path, fp in candidates:
        try:
            text = fp.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        sections = _iter_markdown_sections(text)
        if not sections:
            continue
        if not tokens:
            title, ln, body = sections[0]
            overview.append({
                "source_doc": rel_path,
                "section": _redact_preview(title, 100),
                "line": ln,
                "snippet": _redact_preview(body, 180),
                "score": 1,
            })
            continue
        for title, ln, body in sections:
            seq += 1
            blob = f"{rel_path} {title} {body}"
            sc = _score_text(blob, tokens, expanded)
            if sc > 0:
                scored.append((
                    sc,
                    -seq,
                    {
                        "source_doc": rel_path,
                        "section": _redact_preview(title, 100),
                        "line": ln,
                        "snippet": _redact_preview(body, 200),
                        "score": sc,
                    },
                ))

    if tokens:
        scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
        matched = [item[2] for item in scored[:limit]]
    else:
        matched = overview[:limit]

    recommended_docs = list(dict.fromkeys(item["source_doc"] for item in matched))
    return {
        "files_scanned": len(candidates),
        "matched_docs": matched,
        "recommended_docs": recommended_docs,
    }


def _extract_adapter_metadata(tree: ast.Module) -> tuple[str, str, list[str]]:
    """仅从 AST 提取模块 docstring、BaseSiteAdapter 子类名与 target_url 纯主机名。"""
    doc = ast.get_docstring(tree) or ""
    first_lines = " ".join(line.strip() for line in doc.splitlines()[:3] if line.strip())
    summary = _redact_preview(first_lines, 160)

    adapter_classes: list[str] = []
    target_host = ""

    for node in tree.body:
        if isinstance(node, ast.ClassDef):
            is_adapter = any(
                (isinstance(base, ast.Name) and base.id == "BaseSiteAdapter")
                or (isinstance(base, ast.Attribute) and base.attr == "BaseSiteAdapter")
                for base in node.bases
            )
            if is_adapter:
                adapter_classes.append(node.name)
            for item in node.body:
                if not target_host and isinstance(item, ast.FunctionDef) and item.name == "target_url":
                    for sub in ast.walk(item):
                        if isinstance(sub, ast.Return) and isinstance(sub.value, ast.Constant) and isinstance(sub.value.value, str):
                            host = _safe_url_host(sub.value.value)
                            if host:
                                target_host = host
                                break
                elif not target_host and isinstance(item, ast.Assign):
                    for tgt in item.targets:
                        if isinstance(tgt, ast.Name) and tgt.id.upper() in ("TARGET_URL", "SIGNUP_URL", "BASE_URL"):
                            if isinstance(item.value, ast.Constant) and isinstance(item.value.value, str):
                                host = _safe_url_host(item.value.value)
                                if host:
                                    target_host = host
                                    break
        elif not target_host and isinstance(node, ast.Assign):
            for tgt in node.targets:
                if isinstance(tgt, ast.Name) and tgt.id.upper() in ("TARGET_URL", "SIGNUP_URL", "BASE_URL"):
                    if isinstance(node.value, ast.Constant) and isinstance(node.value.value, str):
                        host = _safe_url_host(node.value.value)
                        if host:
                            target_host = host
                            break

    return summary, target_host, adapter_classes


def _scan_existing_adapters(
    root_resolved: Path,
    *,
    tokens: list[str],
    expanded: set[str],
    target_host: str,
    limit: int = 12,
) -> dict[str, Any]:
    """库 2：仅 AST 扫描社区版 sites/*.py 的模块简介与 target_url 主机名，绝不碰凭据/台账/仓外目录。"""
    sites_dir = _safe_contained_dir(root_resolved, "sites")
    if sites_dir is None:
        return {"total_scanned": 0, "matches": []}

    try:
        entries = sorted(sites_dir.iterdir(), key=lambda p: p.name.lower())
    except OSError:
        entries = []

    host_parts = [p for p in re.split(r"[.-]+", target_host) if len(p) >= 2 and p not in _STOP_WORDS] if target_host else []
    total_scanned = 0
    scored: list[tuple[int, str, dict[str, Any]]] = []

    for child in entries:
        if child.name.startswith(".") or child.name == "__init__.py" or child.suffix.lower() != ".py":
            continue
        fp = _safe_contained_file(root_resolved, child)
        if fp is None:
            continue
        try:
            source = fp.read_text(encoding="utf-8", errors="ignore")
            tree = ast.parse(source, filename=f"sites/{child.name}")
        except (OSError, SyntaxError, ValueError):
            continue

        total_scanned += 1
        summary, site_host, adapter_classes = _extract_adapter_metadata(tree)
        slug = child.stem.lower()
        slug_parts = [p for p in re.split(r"[^a-z0-9]+", slug) if len(p) >= 2]

        score = 0
        reasons: list[str] = []
        if target_host and site_host:
            if site_host == target_host or site_host.endswith("." + target_host) or target_host.endswith("." + site_host):
                score += 100
                reasons.append("target_host_match")
        if host_parts and any(hp == slug or hp in slug_parts for hp in host_parts):
            score += 65
            reasons.append("slug_host_match")
        if tokens:
            blob = f"{slug} {' '.join(adapter_classes)} {site_host} {summary}"
            kw_score = _score_text(blob, tokens, expanded)
            if kw_score > 0:
                score += kw_score
                reasons.append("metadata_keyword")
        else:
            score = 1
            reasons.append("adapter_listing")

        if score > 0:
            scored.append((
                score,
                slug,
                {
                    "name": child.stem,
                    "file": f"sites/{child.name}",
                    "adapter_classes": adapter_classes,
                    "target_host": site_host,
                    "summary": summary,
                    "match_reason": "+".join(reasons),
                    "score": score,
                },
            ))

    scored.sort(key=lambda row: (-row[0], row[1]))
    return {
        "total_scanned": total_scanned,
        "matches": [row[2] for row in scored[:limit]],
    }


def _scan_local_core_modules(
    root_resolved: Path,
    *,
    tokens: list[str],
    expanded: set[str],
    limit: int = 8,
) -> tuple[int, list[dict[str, Any]]]:
    """扫描社区版 core/*.py 模块简介与公开导出符号。"""
    core_dir = _safe_contained_dir(root_resolved, "core")
    if core_dir is None:
        return 0, []

    try:
        entries = sorted(core_dir.iterdir(), key=lambda p: p.name.lower())
    except OSError:
        entries = []

    total_scanned = 0
    scored: list[tuple[int, str, dict[str, Any]]] = []
    for child in entries:
        if child.name.startswith(".") or child.name == "__init__.py" or child.suffix.lower() != ".py":
            continue
        fp = _safe_contained_file(root_resolved, child)
        if fp is None:
            continue
        try:
            source = fp.read_text(encoding="utf-8", errors="ignore")
            tree = ast.parse(source, filename=f"core/{child.name}")
        except (OSError, SyntaxError, ValueError):
            continue

        total_scanned += 1
        doc = ast.get_docstring(tree) or ""
        summary = _redact_preview(" ".join(line.strip() for line in doc.splitlines()[:2] if line.strip()), 160)
        exports = [
            node.name
            for node in tree.body
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
            and not node.name.startswith("_")
        ][:12]

        mod_name = f"core.{child.stem}"
        if tokens:
            blob = f"{mod_name} {summary} {' '.join(exports)}"
            sc = _score_text(blob, tokens, expanded)
        else:
            sc = 1

        if sc > 0:
            scored.append((
                sc,
                mod_name,
                {
                    "module": mod_name,
                    "file": f"core/{child.name}",
                    "summary": summary,
                    "exports": exports,
                    "score": sc,
                },
            ))

    scored.sort(key=lambda row: (-row[0], row[1]))
    return total_scanned, [row[2] for row in scored[:limit]]


def _detect_github_category(query: str, explicit_category: str) -> str:
    explicit = str(explicit_category or "").strip().lower()
    if explicit:
        return explicit
    low = (query or "").strip().lower()
    if not low:
        return ""
    for cat, aliases in _GITHUB_CATEGORY_ALIASES.items():
        for alias in aliases:
            if alias.isascii() and len(alias) <= 4:
                if re.search(rf"(?<![a-z0-9_]){re.escape(alias)}(?![a-z0-9_])", low):
                    return cat
            elif alias in low:
                return cat
    return ""


def _assess_github_oss(
    root_resolved: Path,
    *,
    query: str,
    github_category: str,
    include_github: bool,
    github_search: Callable[[str], dict[str, Any]] | None = None,
) -> dict[str, Any]:
    category = _detect_github_category(query, github_category)
    if not category:
        return {
            "category": "",
            "include_github": bool(include_github),
            "network_called": False,
            "ok": True,
            "status": "not_applicable",
            "local": None,
            "candidates": [],
            "review_first": None,
            "available_categories": sorted(github_components.QUERIES.keys()),
            "note": "未指定或未命中已知 GitHub 组件分类，未发起外查。",
        }

    called = {"network": False}

    def _offline_search(_component: str) -> dict[str, Any]:
        return {
            "ok": True,
            "status": "offline_skipped",
            "candidates": [],
            "note": "默认离线模式（include_github=False），已核对本地标准库/依赖，未发起 GitHub 外查；如需外查公开候选请显式设置 include_github=True。",
        }

    def _online_search(component: str) -> dict[str, Any]:
        called["network"] = True
        fn = github_search if github_search is not None else github_components.search_public_repositories
        try:
            res = fn(component)
        except Exception:
            return github_components.failure("unavailable")
        return res if isinstance(res, dict) else github_components.failure("invalid_response")

    result = github_components.assess(
        category,
        root=root_resolved,
        search=_online_search if include_github else _offline_search,
        compare=False,
    )
    return {
        "category": category,
        "include_github": bool(include_github),
        "network_called": called["network"],
        **result,
    }


def _run_github_repo_research(
    *,
    query: str,
    url_host: str,
    github_query: str,
    has_same_site_match: bool,
    enabled: bool,
    force: bool,
    repo_search: Callable[[str], dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """按目标品牌词与技术特征词检索 GitHub 公开仓库（只读、脱敏、软超时降级）。"""
    explicit_q = github_research.sanitize_github_query(github_query)
    if not enabled and not explicit_q:
        return {
            "enabled": False,
            "network_called": False,
            "status": "offline_disabled",
            "queries_tried": [],
            "repos": [],
            "note": "未启用 GitHub 公开仓库在线检索。",
        }
    if not explicit_q and not force and has_same_site_match:
        return {
            "enabled": True,
            "network_called": False,
            "status": "skipped_same_site_matched",
            "queries_tried": [],
            "repos": [],
            "note": "现有站点适配器库已命中同站适配器，默认优先复核本地实现；如需仍搜 GitHub 可传 github_query 或调用 search_github_repos。",
        }
    if not explicit_q and url_host and github_research.is_reserved_test_host(url_host):
        return {
            "enabled": True,
            "network_called": False,
            "status": "skipped_reserved_host",
            "queries_tried": [],
            "repos": [],
            "note": "目标主机为本地或保留测试域名，跳过 GitHub 外查。",
        }

    candidates = (
        [{"query": explicit_q, "kind": "explicit"}]
        if explicit_q
        else github_research.build_pre_research_queries(query, url_host=url_host)
    )
    if not candidates:
        return {
            "enabled": True,
            "network_called": False,
            "status": "no_query_terms",
            "queries_tried": [],
            "repos": [],
            "note": "未提炼出有效的公开站点品牌或技术检索词，未发起 GitHub 外查。",
        }

    search_fn = repo_search or (lambda q: github_research.search_github_repos(q, limit=5, timeout=8.0))
    tried: list[str] = []
    collected: list[dict[str, Any]] = []
    seen_repos: set[str] = set()
    last_status = "no_matches"
    last_note = ""
    auth_mode = "anonymous"
    used_proxy = False

    for cand in candidates:
        q_str = cand["query"]
        tried.append(q_str)
        try:
            res = search_fn(q_str)
        except Exception:
            res = {"ok": False, "status": "unavailable", "repos": [], "note": "GitHub 检索请求异常，已自动降级。"}
        if not isinstance(res, dict):
            res = {"ok": False, "status": "invalid_response", "repos": []}
        last_status = str(res.get("status") or ("found" if res.get("repos") else "no_matches"))
        last_note = str(res.get("note") or "")
        auth_mode = str(res.get("auth_mode") or auth_mode)
        used_proxy = used_proxy or bool(res.get("used_proxy"))
        for r in (res.get("repos") or []):
            if not isinstance(r, dict):
                continue
            rname = str(r.get("repo") or "").strip().lower()
            if not rname or rname in seen_repos:
                continue
            seen_repos.add(rname)
            collected.append({**r, "matched_by": cand["kind"], "matched_query": q_str})
            if len(collected) >= 6:
                break
        if collected:
            break
        if last_status in ("rate_limited", "unavailable", "forbidden"):
            break

    final_status = "found" if collected else last_status
    return {
        "enabled": True,
        "network_called": True,
        "ok": bool(collected) or final_status == "no_matches",
        "status": final_status,
        "queries_tried": tried,
        "repos": collected,
        "auth_mode": auth_mode,
        "used_proxy": used_proxy,
        "untrusted_external_reference": True,
        "note": (
            f"GitHub 公开检索命中 {len(collected)} 个参考仓库（关键词: {', '.join(tried)}）；"
            "可用 search_github_repos(action='readme'|'tree'|'file', repo='owner/repo') 只读查看思路。"
            if collected
            else (last_note or f"GitHub 公开检索未命中（已查: {', '.join(tried)}）。")
        ),
    }


def run_pre_research(
    query: str = "",
    *,
    target_url: str = "",
    url: str = "",
    root_dir: str | Path | None = None,
    include_github: bool = False,
    github_category: str = "",
    search_github_repos_online: bool = False,
    github_query: str = "",
    github_search: Callable[[str], dict[str, Any]] | None = None,
    github_repo_search: Callable[[str], dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """社区版三库分离预研总入口：文档与技能库 / 现有站点适配器库 / 本地核心组件与开源评估库。"""
    clean_query = _redact_preview(str(query or ""), max_len=500)
    target_host = _safe_url_host(target_url or url)
    eff_root = Path(root_dir).resolve() if root_dir is not None else Path(__file__).resolve().parent.parent

    combined_query = " ".join(part for part in (clean_query, target_host) if part).strip()
    tokens = _tokenize(combined_query)
    expanded = _expand_tokens(tokens)

    # 库 1：文档与技能库
    docs_knowledge = _scan_docs_knowledge(eff_root, tokens, expanded)

    # 库 2：现有站点适配器库（仅 sites/*.py docstring + target_url 主机名）
    existing_adapters = _scan_existing_adapters(
        eff_root,
        tokens=tokens,
        expanded=expanded,
        target_host=target_host,
    )

    # 库 3：本地核心组件与开源评估库（默认 include_github=False 严格离线）
    core_scanned, matched_core = _scan_local_core_modules(eff_root, tokens=tokens, expanded=expanded)
    github_assessment = _assess_github_oss(
        eff_root,
        query=clean_query,
        github_category=github_category,
        include_github=bool(include_github),
        github_search=github_search,
    )
    local_components = {
        "total_scanned": core_scanned,
        "matched_modules": matched_core,
        "dependency_check": github_assessment.get("local"),
    }

    gaps: list[str] = []
    if not docs_knowledge["matched_docs"]:
        gaps.append("文档与技能库未命中直接相关条目")
    has_same_site = any(
        "target_host_match" in str(m.get("match_reason") or "")
        or "slug_host_match" in str(m.get("match_reason") or "")
        for m in existing_adapters["matches"]
    )
    if not has_same_site:
        gaps.append("现有 sites/*.py 未发现同站适配器")

    github_repos = _run_github_repo_research(
        query=clean_query,
        url_host=target_host,
        github_query=github_query,
        has_same_site_match=has_same_site,
        enabled=bool(search_github_repos_online),
        force=bool(include_github or str(github_query or "").strip()),
        repo_search=github_repo_search,
    )

    gh_status = str(github_assessment.get("status") or "")
    if gh_status == "offline_skipped":
        gaps.append("本地依赖未覆盖该组件分类且默认离线未查 GitHub（如需外查请传 include_github=True）")
    elif github_assessment.get("ok") is False:
        gaps.append(f"GitHub 开源初筛未查明（status={gh_status}），不可据此认定无可用组件")
    if github_repos.get("network_called") and github_repos.get("ok") is False:
        gaps.append(f"GitHub 公开仓库检索未完成（status={github_repos.get('status')}），已自动降级")

    if has_same_site:
        top_site = existing_adapters["matches"][0]["name"]
        recommended_next = (
            f"已命中同站现有适配器 `{top_site}`，建议先调用 `read_adapter(name='{top_site}')` 复核既有实现，"
            "再用 `probe_url` 校验页面变更并通过 `patch_adapter` 精准修补。"
        )
    elif matched_core:
        top_mods = ", ".join(m["module"] for m in matched_core[:3])
        recommended_next = (
            f"已定位可复用核心模块（{top_mods}）；按需通过 `read_core_file` 核对函数签名，"
            "随后调用 `probe_url` / `analyze_har` 实测目标站点并优先走纯协议或轻量适配。"
        )
    else:
        recommended_next = (
            "建议先调用 `probe_url` 探测目标站点结构与风控特征，并查阅 `sites/_template.py` 标准骨架后实现适配器。"
        )
    if github_repos.get("repos"):
        top_repo = github_repos["repos"][0]["repo"]
        recommended_next += (
            f" 同时 GitHub 公开检索命中参考仓库（如 {top_repo}），"
            "可按需调用 search_github_repos(action='readme'|'tree'|'file') 只读查阅思路。"
        )

    return {
        "ok": True,
        "schema_version": SCHEMA_VERSION,
        "query": clean_query,
        "target_host": target_host,
        "docs_knowledge": docs_knowledge,
        "existing_adapters": existing_adapters,
        "local_components": local_components,
        "github_assessment": github_assessment,
        "github_repos": github_repos,
        "gaps": gaps,
        "recommended_next_action": recommended_next,
    }


__all__ = [
    "SCHEMA_VERSION",
    "run_pre_research",
]
