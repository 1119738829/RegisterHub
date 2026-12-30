"""通用开源组件复用初筛（纯标准库，默认离线）。

先核对本地标准库与项目依赖清单，仅在显式授权且本地能力不足时，
按固定公开能力词执行只读元数据初筛，绝不拼接私有会话内容或凭据。
"""

from __future__ import annotations

import http.client
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from core.net_guard import validate_public_http_url

# 只传固定的公开能力词，不从会话、私有目录名或目标站点地址拼接查询。
QUERIES = {
    "markdown": "markdown parser language:Python",
    "csv": "csv parser language:Python",
    "xlsx": "xlsx reader language:Python",
    "datetime": "date parser language:Python",
    "virtual_list": "react virtual list language:TypeScript",
    "charts": "react charts language:TypeScript",
}
PAGE_SIZE = 8
_MAX_HTTP_RESPONSE_BYTES = 256 * 1024
_REPO = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9-]{0,38}/[a-zA-Z0-9_.-]{1,100}")
_SPDX = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9.+-]{0,63}")

_STDLIB = {
    "csv": "csv.reader / DictReader：标准分隔文本，不含 Excel 工作簿",
    "datetime": "datetime.fromisoformat / strptime：ISO 或已知格式，不含自然语言日期",
}
_PYTHON = {
    "markdown": ("markdown-it-py", "mistune", "markdown"),
    "xlsx": ("openpyxl", "python-calamine"),
}
_FRONTEND = {
    "charts": ("recharts", "react-chartjs-2", "echarts-for-react"),
    "virtual_list": ("react-window", "react-virtuoso", "react-virtualized", "@tanstack/react-virtual"),
}

_PEP440_SIMPLE_RE = re.compile(
    r"([a-zA-Z0-9][\w.-]*)"
    r"(?:\s*(?:==|!=|>=|<=|~=|>|<)\s*\d+(?:\.\d+)*"
    r"(?:\s*,\s*(?:==|!=|>=|<=|~=|>|<)\s*\d+(?:\.\d+)*)*)?",
    re.ASCII,
)


def parse_candidate_url(value: str) -> tuple[str, str] | None:
    if not isinstance(value, str):
        return None
    parts = urlsplit(value.strip())
    if parts.scheme != "https" or parts.netloc.lower() != "github.com" or parts.query or parts.fragment:
        return None
    path = parts.path.strip("/")
    if path.count("/") != 1 or not _REPO.fullmatch(path):
        return None
    owner, repo = path.split("/", 1)
    return owner, repo


def review_metadata(component: str, repo: dict[str, Any], license_payload: dict[str, Any] | None) -> dict[str, Any]:
    """将公开仓库详情与许可证响应压缩为可审查证据，不透传 README 或正文字段。"""
    if component not in QUERIES or not isinstance(repo, dict):
        return failure("invalid_response")
    full_name = repo.get("full_name")
    parsed = parse_candidate_url(f"https://github.com/{full_name}") if isinstance(full_name, str) else None
    if not parsed or type(repo.get("private")) is not bool or type(repo.get("archived")) is not bool:
        return failure("invalid_response")
    if repo.get("private") or repo.get("archived") or repo.get("disabled") or repo.get("fork"):
        return {
            "ok": True,
            "status": "hold",
            "repo": full_name,
            "decision": "hold",
            "gaps": ["public_active_upstream"],
            "note": "仓库不是可接受的公开主线候选。",
        }
    license_info = license_payload if isinstance(license_payload, dict) else {}
    spdx = license_info.get("spdx_id")
    license_name = license_info.get("name")
    if not isinstance(spdx, str) or spdx.upper() in {"NOASSERTION", "NONE", "UNKNOWN", "NULL", "OTHER"}:
        spdx = None
    if not isinstance(license_name, str) or len(license_name) > 120:
        license_name = None
    language = repo.get("language")
    pushed = repo.get("pushed_at")
    if not isinstance(pushed, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z", pushed, re.ASCII):
        pushed = None
    else:
        try:
            datetime.fromisoformat(pushed[:-1] + "+00:00")
        except ValueError:
            pushed = None
    expected = "TypeScript" if component in _FRONTEND else "Python"
    gaps = []
    if language != expected:
        gaps.append("language")
    if not spdx:
        gaps.append("license")
    if not pushed:
        gaps.append("push_time")
    decision = "review_first" if not gaps else "hold"
    return {
        "ok": True,
        "status": "reviewed",
        "repo": full_name,
        "decision": decision,
        "gaps": gaps,
        "metadata": {
            "language": language if isinstance(language, str) else None,
            "license_spdx": spdx,
            "license_name": license_name,
            "pushed_at": pushed,
            "archived": False,
            "fork": False,
        },
        "note": (
            "官方仓库详情与许可证元数据已核对；不代表兼容、安装或采用。"
            if not gaps
            else "详情已核对，但存在信息缺口；保留候选，不自动采用。"
        ),
    }


def failure(status: str) -> dict[str, Any]:
    return {"ok": False, "status": status, "candidates": [], "note": "未查明，不能据此认定没有可用组件"}


def _is_junction(path: Path) -> bool:
    fn = getattr(os.path, "isjunction", None)
    return bool(fn(path)) if callable(fn) else False


def _manifest(root: Path, relative: str) -> str:
    root_resolved = root.resolve()
    rel_parts = Path(relative).parts
    cur = root_resolved
    for seg in rel_parts:
        cur = cur / seg
        if cur.is_symlink() or _is_junction(cur):
            raise ValueError("依赖清单路径异常")
    resolved = cur.resolve()
    if resolved != cur or root_resolved not in resolved.parents or not resolved.is_file():
        raise ValueError("依赖清单路径异常")
    return resolved.read_text(encoding="utf-8-sig")


def _python_packages(text: str) -> set[str]:
    """只识别本项目的普通直接依赖声明，遇到引用、URL 或环境条件时拒猜。"""
    packages: set[str] = set()
    for row in text.splitlines():
        line = row.partition("#")[0].strip()
        if not line:
            continue
        match = _PEP440_SIMPLE_RE.fullmatch(line)
        if not match:
            raise ValueError("需要人工核对依赖清单")
        packages.add(re.sub(r"[-_.]+", "-", match[1].lower()))
    return packages


def _local_evidence(root: Path, component: str) -> dict[str, str]:
    if component in _STDLIB:
        return {"source": "stdlib", "evidence": _STDLIB[component]}
    if component in _FRONTEND:
        manifest = "web-studio/package.json"
        data = json.loads(_manifest(root, manifest))
        deps = data.get("dependencies") if isinstance(data, dict) else None
        if not isinstance(deps, dict) or not all(isinstance(v, str) and v.strip() for v in deps.values()):
            raise ValueError("无有效运行依赖清单")
        known = _FRONTEND[component]
        for name, value in deps.items():
            spec = value.strip()
            if spec.startswith("npm:") and any(spec[4:] == key or spec[4:].startswith(key + "@") for key in known):
                raise ValueError("需要复核 npm 别名")
            if name in known and not re.fullmatch(r"[~^]?\d+(?:\.\d+){0,2}", spec, re.ASCII):
                raise ValueError("需要复核前端依赖的实际来源")
    else:
        manifest = "requirements.txt"
        deps = _python_packages(_manifest(root, manifest))
        known = _PYTHON[component]
    found = [name for name in known if name in deps]
    if found:
        return {"source": "declared", "evidence": f"{manifest}: {', '.join(found)}（仅声明，未验收）"}
    return {"source": "not_detected", "evidence": f"{manifest} 未命中已知直接依赖，不代表没有自研实现"}


def assess(
    component: str,
    *,
    root: Path,
    search: Callable[[str], dict[str, Any]],
    compare: bool = False,
) -> dict[str, Any]:
    """查询端只接收固定类别。评估结果不证明许可证适用、依赖已安装或实际可用。"""
    if not isinstance(component, str) or component not in QUERIES or type(compare) is not bool:
        return failure("invalid_component")
    try:
        local = _local_evidence(root, component)
    except (OSError, ValueError, RuntimeError):
        return {**failure("local_unverified"), "review_first": None, "note": "本地依赖未核实，停止外查；先检查清单。"}
    if local["source"] in ("stdlib", "declared") and not compare:
        return {
            "ok": True,
            "status": "local_first",
            "local": local,
            "candidates": [],
            "review_first": None,
            "note": "先用最小样例验证现有能力。未请求 GitHub；有具体缺口再比较外部方案。",
        }

    result = search(component)
    result.update(local=local, review_first=None)
    if not result.get("ok") or result.get("status") != "candidates":
        return result

    language = "TypeScript" if component in _FRONTEND else "Python"
    now = datetime.now(timezone.utc)
    ready = []
    for candidate in result["candidates"]:
        gaps = []
        if candidate["language"] != language:
            gaps.append("language")
        if not candidate["license"]:
            gaps.append("license")
        if not candidate["pushed_at"]:
            gaps.append("push_time")
        else:
            raw_pushed = str(candidate["pushed_at"])
            pushed = datetime.fromisoformat(raw_pushed[:-1] + "+00:00" if raw_pushed.endswith("Z") else raw_pushed)
            if pushed > now:
                gaps.append("future_push")
            else:
                candidate["days_since_push"] = (now - pushed).days
        candidate["gaps"] = gaps
        if not gaps:
            ready.append(candidate)
    if ready:
        result["review_first"] = max(ready, key=lambda item: item["pushed_at"])["url"]
        result["note"] += "优先复核信息齐全且最近推送的项目；仍须核对版本、许可正文与样例。"
    else:
        result["note"] += "本批均有信息缺口，暂不排序。"
    return result


def summarize(raw: bytes) -> dict[str, Any]:
    """只交付允许的公开元数据字段，不透传外部说明文字、响应头或错误正文。"""
    try:
        data = json.loads(raw.decode("utf-8"))
    except (ValueError, RecursionError):
        return failure("invalid_response")
    if not isinstance(data, dict) or type(data.get("incomplete_results")) is not bool:
        return failure("invalid_response")
    if data["incomplete_results"]:
        return failure("incomplete")
    total, items = data.get("total_count"), data.get("items")
    if (
        type(total) is not int
        or not 0 <= total <= 2**63 - 1
        or not isinstance(items, list)
        or len(items) > min(PAGE_SIZE, total)
        or (total and not items)
    ):
        return failure("invalid_response")

    candidates, seen = [], set()
    for item in items:
        if not isinstance(item, dict):
            return failure("invalid_response")
        flags = (item.get("private"), item.get("archived"), item.get("fork"), item.get("disabled", False))
        if not all(type(flag) is bool for flag in flags):
            return failure("invalid_response")
        visibility = item.get("visibility", "public")
        if visibility not in ("public", "private", "internal"):
            return failure("invalid_response")
        if any(flags) or visibility != "public":
            continue
        name = item.get("full_name")
        if not isinstance(name, str) or not _REPO.fullmatch(name) or name.split("/")[1] in {".", ".."}:
            return failure("invalid_response")
        if name.lower() in seen:
            continue
        seen.add(name.lower())
        license_info = item.get("license")
        spdx = license_info.get("spdx_id") if isinstance(license_info, dict) else None
        if (
            not isinstance(spdx, str)
            or not _SPDX.fullmatch(spdx)
            or spdx.upper() in {"NOASSERTION", "NONE", "UNKNOWN", "NULL", "OTHER"}
        ):
            spdx = None
        pushed = item.get("pushed_at")
        if not isinstance(pushed, str) or not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", pushed, re.ASCII):
            pushed = None
        else:
            try:
                datetime.fromisoformat(pushed)
            except ValueError:
                pushed = None
        stars = item.get("stargazers_count")
        language = item.get("language")
        candidates.append({
            "url": f"https://github.com/{name}",
            "language": language if isinstance(language, str) and re.fullmatch(r"[A-Za-z0-9.+#-]{1,32}", language) else None,
            "license": spdx,
            "pushed_at": pushed,
            "stars": stars if type(stars) is int and 0 <= stars <= 2**31 - 1 else None,
        })
    status = "candidates" if candidates else ("no_eligible" if total else "no_matches")
    note = "仅首批元数据，许可与兼容性待复核；未下载、安装或运行。"
    if total > len(items):
        note += "仍有未检查的结果。"
    return {
        "ok": True,
        "status": status,
        "total_count": total,
        "examined": len(items),
        "has_more": total > len(items),
        "candidates": candidates,
        "note": note,
    }


class _SameOriginRedirectGuard(urllib.request.HTTPRedirectHandler):
    """仅允许 https://api.github.com 同源重定向，阻断跨站重定向泄漏。"""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parts = urlsplit(newurl)
        if parts.scheme.lower() != "https" or (parts.hostname or "").lower() != "api.github.com":
            raise urllib.error.HTTPError(newurl, code, "Cross-origin redirect blocked", headers, fp)
        validate_public_http_url(newurl, resolve_dns=True)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def search_public_repositories(component: str, *, timeout: float = 12.0) -> dict[str, Any]:
    """匿名只读查询 GitHub 公开仓库元数据（仅在显式 include_github=True 时调用）。"""
    if not isinstance(component, str) or component not in QUERIES:
        return failure("invalid_component")
    origin = "https://api.github.com"
    query = urllib.parse.urlencode({
        "q": QUERIES[component] + " is:public archived:false",
        "per_page": PAGE_SIZE,
    })
    url = f"{origin}/search/repositories?{query}"
    try:
        validate_public_http_url(url, resolve_dns=True)
        opener = urllib.request.build_opener(_SameOriginRedirectGuard())
        request = urllib.request.Request(
            url,
            headers={
                "Accept": "application/vnd.github+json",
                "User-Agent": "RegisterHub-ComponentReview/1.0",
            },
        )
        with opener.open(request, timeout=max(3.0, min(30.0, float(timeout)))) as response:
            if getattr(response, "status", 200) != 200:
                return failure("unavailable")
            raw = response.read(_MAX_HTTP_RESPONSE_BYTES + 1)
    except urllib.error.HTTPError as exc:
        with exc:
            headers = exc.headers or {}
            if exc.code == 429 or (
                exc.code == 403
                and (headers.get("X-RateLimit-Remaining") == "0" or headers.get("Retry-After"))
            ):
                return failure("rate_limited")
            return failure("forbidden" if exc.code == 403 else "unavailable")
    except (OSError, http.client.HTTPException, ValueError):
        return failure("unavailable")
    if len(raw) > _MAX_HTTP_RESPONSE_BYTES:
        return failure("truncated")
    return summarize(raw)


__all__ = [
    "PAGE_SIZE",
    "QUERIES",
    "assess",
    "failure",
    "parse_candidate_url",
    "review_metadata",
    "search_public_repositories",
    "summarize",
]
