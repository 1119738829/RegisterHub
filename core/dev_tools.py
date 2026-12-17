"""开发期工具（开源版）：受控代码写入、台账追加、会话按 ID 直读、白名单命令。

设计原则：
- 代码写入只覆盖「能立刻回滚」的工程路径，`ai_agent.py` 自身与凭据/数据目录永久禁写；
- 台账只做 **append**，永不整文件覆盖（红线：台账只增不改）；
- 命令执行不开 shell，白名单程序 + 禁止 `git push` 类远端操作。
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from core.locks import atomic_write_text_safe, interprocess_file_lock

ROOT_DIR = Path(__file__).resolve().parent.parent
RESULTS_DIR = ROOT_DIR / "results"
AGENT_SESSIONS_DIR = RESULTS_DIR / "agent_sessions"

_WRITE_DIRS: Dict[str, tuple[str, ...]] = {
    "core": (".py",),
    "docs": (".md", ".json"),
    "scripts": (".py",),
    "tests": (".py",),
    "scratch": (".py", ".md", ".json", ".txt", ".jsonl"),
    ".github": (".yml", ".yaml"),
    "bin": (".ps1", ".bat", ".cmd"),
    ".agents/skills": (".md", ".py", ".json", ".yaml", ".yml", ".txt"),
}
_ROOT_FILES = frozenset({"requirements.txt", "pytest.ini", "pyproject.toml", "setup.cfg", "readme.md", "readme_en.md"})
_FORBIDDEN_DIRS = frozenset({"data", "config", "results"})
_FORBIDDEN_SELF = "core/ai_agent.py"
_FORBIDDEN_FILES = frozenset({
    "core/ai_agent.py",
    "core/dev_tools.py",
    "core/net_guard.py",
    "core/secrets.py",
    "core/locks.py",
    "core/failure_guard.py",
    "core/__init__.py",
})


def resolve_writable(raw_path: str) -> Path:
    """校验并解析可写路径；越界/敏感路径直接 ValueError。"""
    cleaned = str(raw_path or "").strip().replace("\\", "/").lstrip("/")
    if not cleaned or "\x00" in cleaned or ":" in cleaned or ".." in cleaned.split("/"):
        raise ValueError(f"非法的目标路径: {raw_path!r}")
    root = ROOT_DIR.resolve()
    target = (root / cleaned).resolve()
    if root not in target.parents:
        raise ValueError(f"路径越界，禁止写出工程根目录: {raw_path!r}")
    rel = str(target.relative_to(root)).replace("\\", "/")
    low = rel.lower()
    parts = [p.lower() for p in rel.split("/")]
    if any(p in _FORBIDDEN_DIRS for p in parts):
        raise ValueError(f"安全拦截：data/config/results 禁止整文件写入（台账请用 append_ledger）: {rel}")
    if low in _FORBIDDEN_FILES:
        raise ValueError(f"安全拦截：禁止任何自动化工具改写受保护核心安全模块 {rel}")
    if "__pycache__" in parts:
        raise ValueError(f"禁止修改缓存目录: {rel}")
    if len(parts) == 1:
        if low in _ROOT_FILES:
            return target
        raise ValueError(f"根目录仅允许写 {sorted(_ROOT_FILES)}（收到: {rel}）")
    joined = "/".join(parts[:2]) if parts[0] == ".agents" else parts[0]
    if joined in _WRITE_DIRS:
        exts = _WRITE_DIRS[joined]
        if target.suffix.lower() not in exts:
            raise ValueError(f"目录 {joined}/ 仅允许 {'/'.join(exts)}（收到: {target.suffix or '无后缀'}）")
        return target
    raise ValueError(
        f"仅允许写 core/*.py、docs/*.md|json、scripts/*.py、tests/*.py、scratch/**、"
        f".github/workflows/*.yml、bin/*.ps1、根级 {sorted(_ROOT_FILES)}（收到: {rel}）"
    )


def write_core_file(raw_path: str, content: str) -> Dict[str, Any]:
    target = resolve_writable(raw_path)
    text = str(content or "")
    if not text.strip():
        return {"ok": False, "error": "content 不能为空"}
    if target.suffix.lower() == ".py":
        try:
            compile(text, str(target), "exec")
        except SyntaxError as exc:
            return {"ok": False, "error": f"Python 语法错误：{exc}"}
    backed_up = False
    if target.is_file():
        backup = target.with_suffix(target.suffix + ".bak")
        try:
            backup.write_bytes(target.read_bytes())
            backed_up = True
        except OSError:
            backed_up = False
    atomic_write_text_safe(target, text)
    return {"ok": True, "path": str(target.relative_to(ROOT_DIR.resolve())).replace("\\", "/"),
            "bytes": len(text.encode("utf-8")), "backup": backed_up}


def patch_core_file(raw_path: str, old_text: str, new_text: str, *, replace_all: bool = False) -> Dict[str, Any]:
    target = resolve_writable(raw_path)
    if not target.is_file():
        return {"ok": False, "error": f"目标文件不存在: {raw_path}（新建请用 write_core_file）"}
    old = str(old_text or "")
    if not old:
        return {"ok": False, "error": "old_text 不能为空"}
    before = target.read_text(encoding="utf-8", errors="ignore")
    hits = before.count(old)
    if hits == 0:
        return {"ok": False, "error": "未找到匹配的 old_text"}
    if hits > 1 and not replace_all:
        return {"ok": False, "error": f"old_text 命中 {hits} 处，请补充上下文或设 replace_all=true"}
    after = before.replace(old, str(new_text or ""), -1 if replace_all else 1)
    if target.suffix.lower() == ".py":
        try:
            compile(after, str(target), "exec")
        except SyntaxError as exc:
            return {"ok": False, "error": f"补丁会导致语法错误，已拒绝：{exc}"}
    atomic_write_text_safe(target, after)
    return {"ok": True, "path": str(target.relative_to(ROOT_DIR.resolve())).replace("\\", "/"), "replaced": hits if replace_all else 1}


def append_ledger(raw_path: str, lines: List[str]) -> Dict[str, Any]:
    """只允许 results/**/*.txt|.jsonl 追加，自动跳过重复行。"""
    cleaned = str(raw_path or "").strip().replace("\\", "/").lstrip("/")
    if not cleaned or ".." in cleaned.split("/") or ":" in cleaned:
        raise ValueError(f"非法的台账路径: {raw_path!r}")
    root = ROOT_DIR.resolve()
    target = (root / cleaned).resolve()
    if root not in target.parents:
        raise ValueError("路径越界")
    rel = str(target.relative_to(root)).replace("\\", "/")
    if not rel.startswith("results/"):
        raise ValueError(f"台账追加仅允许 results/ 目录（收到: {rel}）")
    if target.suffix.lower() not in (".txt", ".jsonl"):
        raise ValueError(f"台账仅允许 .txt/.jsonl（收到: {target.suffix or '无后缀'}）")
    clean = [str(l).strip() for l in (lines or []) if str(l).strip()]
    if not clean:
        return {"ok": True, "path": rel, "appended": 0, "skipped_duplicates": 0}
    if target.suffix.lower() == ".jsonl":
        for idx, line in enumerate(clean, 1):
            if "\n" in line or "\r" in line:
                return {"ok": False, "error": f"第 {idx} 行包含换行符，拒绝写入 .jsonl 台账"}
            try:
                json.loads(line)
            except ValueError as exc:
                return {"ok": False, "error": f"第 {idx} 行不是合法单行 JSON，拒绝写入 .jsonl 台账：{exc}"}
    target.parent.mkdir(parents=True, exist_ok=True)
    with interprocess_file_lock(target):
        existing = set()
        if target.is_file():
            existing = {l.strip() for l in target.read_text(encoding="utf-8", errors="ignore").splitlines() if l.strip()}
        todo = [l for l in dict.fromkeys(clean) if l not in existing]
        if todo:
            need_nl = False
            if target.is_file() and target.stat().st_size > 0:
                try:
                    with open(target, "rb") as f:
                        f.seek(-1, 2)
                        need_nl = f.read(1) != b"\n"
                except OSError:
                    need_nl = False
            with open(target, "a", encoding="utf-8") as f:
                if need_nl:
                    f.write("\n")
                for l in todo:
                    f.write(l + "\n")
                f.flush()
    return {"ok": True, "path": rel, "appended": len(todo), "skipped_duplicates": len(clean) - len(todo)}


def read_transcript(session_id: str, *, offset: int = 0, limit: int = 40, keyword: str = "") -> Dict[str, Any]:
    """按 session_id 直读本地会话 JSON（分页 + 关键字），无需翻目录。"""
    sid = str(session_id or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9_\-]{4,64}", sid):
        raise ValueError(f"非法 session_id: {session_id!r}")
    path = AGENT_SESSIONS_DIR / f"{sid}.json"
    if not path.is_file():
        return {"ok": False, "error": f"会话不存在: {sid}"}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        return {"ok": False, "error": f"会话文件读取或解析失败: {exc}"}
    if not isinstance(data, dict):
        return {"ok": False, "error": f"会话文件结构非法: {sid}"}
    msgs = [m for m in (data.get("messages") or []) if isinstance(m, dict)]
    kw = str(keyword or "").strip().lower()
    if kw:
        def _msg_matches(m: Dict[str, Any]) -> bool:
            if kw in str(m.get("content") or "").lower() or kw in str(m.get("role") or "").lower():
                return True
            if kw in str(m.get("name") or "").lower():
                return True
            tcs = m.get("tool_calls")
            if isinstance(tcs, list):
                for tc in tcs:
                    if isinstance(tc, dict):
                        fn = tc.get("function") if isinstance(tc.get("function"), dict) else {}
                        if kw in str(fn.get("name") or tc.get("name") or "").lower():
                            return True
                        if kw in str(fn.get("arguments") or tc.get("arguments") or "").lower():
                            return True
            return False

        msgs = [m for m in msgs if _msg_matches(m)]
    total = len(msgs)
    start = max(0, min(int(offset or 0), total))
    page = max(1, min(200, int(limit or 40)))
    chunk = msgs[start:start + page]
    out: List[Dict[str, Any]] = []
    for m in chunk:
        content = str(m.get("content") or "")
        item: Dict[str, Any] = {
            "role": str(m.get("role") or ""),
            "ts": str(m.get("ts") or ""),
            "content": content[:2000],
            "content_len": len(content),
        }
        if m.get("role") == "tool" or m.get("name"):
            if m.get("name"):
                item["name"] = str(m.get("name") or "")
            if m.get("tool_call_id"):
                item["tool_call_id"] = str(m.get("tool_call_id") or "")
        raw_tcs = m.get("tool_calls")
        if isinstance(raw_tcs, list) and raw_tcs:
            compact_tcs: List[Dict[str, Any]] = []
            for tc in raw_tcs[:20]:
                if not isinstance(tc, dict):
                    continue
                fn = tc.get("function") if isinstance(tc.get("function"), dict) else {}
                tc_entry: Dict[str, Any] = {
                    "id": str(tc.get("id") or ""),
                    "name": str(fn.get("name") or tc.get("name") or ""),
                }
                args_raw = fn.get("arguments") if "arguments" in fn else tc.get("arguments")
                if args_raw is not None:
                    args_s = args_raw if isinstance(args_raw, str) else json.dumps(args_raw, ensure_ascii=False)
                    tc_entry["arguments"] = args_s[:500]
                compact_tcs.append(tc_entry)
            if compact_tcs:
                item["tool_calls"] = compact_tcs
        out.append(item)
    return {
        "ok": True,
        "id": sid,
        "title": str(data.get("title") or ""),
        "status": str(data.get("status") or ""),
        "total": total,
        "offset": start,
        "returned": len(out),
        "next_offset": (start + len(out)) if (start + len(out)) < total else None,
        "messages": out,
    }


_ALLOW = frozenset({"python", "python3", "py", "pytest", "git", "node", "pnpm", "npm", "npx"})
_GIT_BLOCKED = frozenset({"push", "remote", "clean", "reset", "filter-branch", "restore"})
_GIT_GLOBAL_SAFE_NOARG_OPTS = frozenset({
    "-p", "-P", "--paginate", "--no-pager", "--bare",
    "--no-optional-locks", "--no-replace-objects", "--no-advice",
    "-v", "--version",
})
_GIT_DANGEROUS_CONFIG_KEYS = (
    "alias.", "pager.", "filter.", "protocol.", "difftool.", "mergetool.",
    "browser.", "man.", "includeif.",
    "core.askpass", "core.gitproxy", "core.hookspath", "core.sshcommand",
    "core.editor", "core.pager", "core.fsmonitor",
    "sequence.editor", "diff.external", "credential.helper", "credential.askpass",
    "gpg.program", "gpg.x509.program", "gpg.openpgp.program", "gpg.ssh.program",
    "sendemail.sendmailcmd", "uploadpack.packobjectshook", "web.browser",
    "include.path",
)
_GIT_DANGEROUS_CONFIG_PATTERNS = (
    re.compile(r"^credential\.(?:.+\.)?helper$", re.I),
    re.compile(r"^credential\.(?:.+\.)?askpass$", re.I),
    re.compile(r"^diff\.(?:.+\.)?textconv$", re.I),
    re.compile(r"^diff\.(?:.+\.)?command$", re.I),
    re.compile(r"^diff\.(?:.+\.)?external$", re.I),
    re.compile(r"^merge\.(?:.+\.)?driver$", re.I),
    re.compile(r"^remote\.(?:.+\.)?(?:uploadpack|receivepack|proxy)$", re.I),
    re.compile(r"^gpg\.(?:.+\.)?program$", re.I),
)
_GIT_CONFIG_WRITE_FLAGS = frozenset({
    "--unset", "--unset-all", "--add", "--replace-all",
    "--rename-section", "--remove-section", "-e", "--edit",
    "--set", "--set-all",
})
_GIT_CONFIG_WRITE_SUBS = frozenset({"set", "unset", "edit", "remove-section", "rename-section"})
_GIT_CONFIG_OPTS_WITH_ARG = frozenset({"-f", "--file", "--blob", "--type", "--default"})
_META = re.compile(r"[|&;<>`$\n\r]|\$\(")


def _split_command_args(text: str) -> List[str]:
    """引号感知拆参（保留 Windows 反斜杠路径，同时支持单/双引号与 \\\" 转义）。"""
    argv: List[str] = []
    buf: List[str] = []
    in_token = False
    quote: Optional[str] = None
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if quote is None:
            if ch.isspace():
                if in_token:
                    argv.append("".join(buf))
                    buf = []
                    in_token = False
                i += 1
            elif ch in ("'", '"'):
                quote = ch
                in_token = True
                i += 1
            else:
                buf.append(ch)
                in_token = True
                i += 1
        elif quote == "'":
            if ch == "'":
                quote = None
            else:
                buf.append(ch)
            i += 1
        else:  # quote == '"'
            if ch == "\\":
                j = i
                while j < n and text[j] == "\\":
                    j += 1
                bs_count = j - i
                if j < n and text[j] == '"':
                    buf.append("\\" * (bs_count // 2))
                    if bs_count % 2 == 1:
                        buf.append('"')
                    else:
                        quote = None
                    i = j + 1
                else:
                    buf.append("\\" * bs_count)
                    i = j
            elif ch == '"':
                quote = None
                i += 1
            else:
                buf.append(ch)
                i += 1
    if quote is not None:
        raise ValueError("命令引号未闭合")
    if in_token:
        argv.append("".join(buf))
    return argv


def _check_git_config_override(raw: str) -> None:
    key = str(raw or "").split("=", 1)[0].strip().lower()
    if not key:
        raise ValueError("git -c 配置项不能为空")
    if any(key == bad or (bad.endswith(".") and key.startswith(bad)) for bad in _GIT_DANGEROUS_CONFIG_KEYS):
        raise ValueError(f"禁止通过 git -c 覆盖危险配置项: {key}")
    if any(pat.fullmatch(key) for pat in _GIT_DANGEROUS_CONFIG_PATTERNS):
        raise ValueError(f"禁止通过 git -c 覆盖危险配置项: {key}")


def _validate_git_path_arg(raw_path: str, *, opt_name: str, cur_dir: Path, root: Path) -> Path:
    val = str(raw_path or "").strip()
    if not val or "\x00" in val or val.startswith("~"):
        raise ValueError(f"git {opt_name} 路径非法: {raw_path!r}")
    try:
        cand = (cur_dir / val).resolve()
    except OSError as exc:
        raise ValueError(f"git {opt_name} 路径解析失败: {raw_path!r}") from exc
    if cand != root and root not in cand.parents:
        raise ValueError(f"禁止 git {opt_name} 越界访问工程目录外路径: {raw_path!r}")
    return cand


def _validate_git_command(
    argv: List[str],
    *,
    base_dir: Optional[Path] = None,
    root_dir: Optional[Path] = None,
) -> None:
    root = (root_dir or ROOT_DIR).resolve()
    cur_dir = (base_dir or root).resolve()
    if cur_dir != root and root not in cur_dir.parents:
        raise ValueError("cwd 越界（必须在本工程目录内）")

    i = 1
    sub = ""
    sub_args: List[str] = []
    while i < len(argv):
        tok = argv[i]
        if tok == "--":
            raise ValueError("禁止在 git 子命令前使用 '--'")
        if tok == "--exec-path" or tok.startswith("--exec-path="):
            raise ValueError("禁止使用 git --exec-path")
        if tok == "--config-env" or tok.startswith("--config-env="):
            raise ValueError("禁止使用 git --config-env")
        if tok in ("-C", "--git-dir", "--work-tree"):
            if i + 1 >= len(argv):
                raise ValueError(f"git 选项 {tok} 缺少参数")
            resolved = _validate_git_path_arg(argv[i + 1], opt_name=tok, cur_dir=cur_dir, root=root)
            if tok == "-C":
                cur_dir = resolved
            i += 2
            continue
        if tok.startswith("--git-dir="):
            _validate_git_path_arg(tok.split("=", 1)[1], opt_name="--git-dir", cur_dir=cur_dir, root=root)
            i += 1
            continue
        if tok.startswith("--work-tree="):
            _validate_git_path_arg(tok.split("=", 1)[1], opt_name="--work-tree", cur_dir=cur_dir, root=root)
            i += 1
            continue
        if tok.startswith("-C") and len(tok) > 2:
            cur_dir = _validate_git_path_arg(tok[2:], opt_name="-C", cur_dir=cur_dir, root=root)
            i += 1
            continue
        if tok == "-c":
            if i + 1 >= len(argv):
                raise ValueError("git 选项 -c 缺少参数")
            _check_git_config_override(argv[i + 1])
            i += 2
            continue
        if tok.startswith("-c") and len(tok) > 2:
            _check_git_config_override(tok[2:])
            i += 1
            continue
        if tok in _GIT_GLOBAL_SAFE_NOARG_OPTS:
            i += 1
            continue
        if tok.startswith("-"):
            raise ValueError(f"禁止使用未在白名单内的 git 全局选项: {tok}")
        sub = tok.lower()
        sub_args = argv[i + 1:]
        break

    if sub in _GIT_BLOCKED:
        raise ValueError(f"禁止 git {sub}：远端推送/清空/强制重置/还原工作区必须由人执行")

    if sub == "branch":
        for a in sub_args:
            if a == "--":
                break
            if a in ("-d", "-D", "--delete", "-m", "-M", "--move", "-c", "-C", "--copy",
                     "-f", "--force", "-u", "--set-upstream-to", "--unset-upstream") or a.startswith("--set-upstream-to="):
                raise ValueError(f"禁止破坏性 git branch 操作: {a}")
            if a.startswith("-") and not a.startswith("--") and any(c in a[1:] for c in ("d", "D", "m", "M", "f", "c", "C", "u")):
                raise ValueError(f"禁止破坏性 git branch 选项: {a}")

    elif sub == "tag":
        for a in sub_args:
            if a == "--":
                break
            if a in ("-d", "--delete", "-f", "--force"):
                raise ValueError(f"禁止破坏性 git tag 操作: {a}")
            if a.startswith("-") and not a.startswith("--") and any(c in a[1:] for c in ("d", "f")):
                raise ValueError(f"禁止破坏性 git tag 选项: {a}")

    elif sub == "checkout":
        pos: List[str] = []
        j = 0
        while j < len(sub_args):
            a = sub_args[j]
            if a == "--":
                raise ValueError("禁止可能覆盖本地改动的 git checkout 操作: --")
            if a in (
                ".", "..", "-f", "--force", "-B", "-m", "--merge",
                "-p", "--patch", "--ours", "--theirs", "--overlay", "--no-overlay",
                "--conflict", "--pathspec-from-file", "--pathspec-file-nul",
            ) or a.startswith(("--conflict=", "--pathspec-from-file=")):
                raise ValueError(f"禁止可能覆盖本地改动的 git checkout 操作: {a}")
            if a in ("-b", "--orphan"):
                if j + 1 >= len(sub_args):
                    raise ValueError(f"git checkout 选项 {a} 缺少分支名")
                j += 2
                continue
            if a.startswith("--"):
                j += 1
                continue
            if a.startswith("-") and len(a) > 1:
                flags_part = a[1:]
                b_idx = flags_part.find("b")
                check_part = flags_part[:b_idx] if b_idx >= 0 else flags_part
                if any(c in check_part for c in ("f", "B", "m", "p", "2", "3")):
                    raise ValueError(f"禁止可能覆盖本地改动的 git checkout 选项: {a}")
                if b_idx >= 0 and b_idx == len(flags_part) - 1:
                    if j + 1 >= len(sub_args):
                        raise ValueError(f"git checkout 选项 {a} 缺少分支名")
                    j += 2
                    continue
                j += 1
                continue
            pos.append(a)
            j += 1
        if len(pos) > 1:
            raise ValueError(f"禁止通过 git checkout 覆写指定文件/路径: {' '.join(pos)}")
        if len(pos) == 1:
            p0 = pos[0]
            if p0 in (".", "..") or p0.startswith(("./", "../", ".\\", "..\\")):
                raise ValueError(f"禁止可能覆盖本地改动的 git checkout 路径: {p0}")
            try:
                cand = (cur_dir / p0).resolve()
                if cand.exists():
                    raise ValueError(f"禁止通过 git checkout 覆写现有文件或目录: {p0}")
            except ValueError:
                raise
            except OSError:
                pass

    elif sub == "switch":
        for a in sub_args:
            if a == "--":
                break
            if a in (
                "-f", "--force", "--discard-changes", "-C", "--force-create",
                "-m", "--merge", "--conflict",
            ) or a.startswith("--conflict="):
                raise ValueError(f"禁止可能覆盖本地改动的 git switch 操作: {a}")
            if a.startswith("-") and not a.startswith("--") and len(a) > 1:
                flags_part = a[1:]
                c_idx = flags_part.find("c")
                check_part = flags_part[:c_idx] if c_idx >= 0 else flags_part
                if any(c in check_part for c in ("f", "C", "m")):
                    raise ValueError(f"禁止可能覆盖本地改动的 git switch 选项: {a}")

    elif sub == "config":
        pos: List[str] = []
        allow_two_pos = False
        j = 0
        while j < len(sub_args):
            a = sub_args[j]
            if a == "--":
                pos.extend(sub_args[j + 1:])
                break
            if a in _GIT_CONFIG_WRITE_FLAGS or any(a.startswith(f + "=") for f in ("--unset", "--add", "--replace-all", "--set")):
                raise ValueError(f"禁止 git config 写入操作: {a}")
            if a in ("--get-urlmatch",):
                allow_two_pos = True
                j += 1
                continue
            if a in _GIT_CONFIG_OPTS_WITH_ARG:
                j += 2
                continue
            if a.startswith("-"):
                if not a.startswith("--") and "e" in a[1:]:
                    raise ValueError(f"禁止 git config 写入操作: {a}")
                j += 1
                continue
            pos.append(a)
            j += 1
        if pos and pos[0].lower() in _GIT_CONFIG_WRITE_SUBS:
            raise ValueError(f"禁止 git config 写入子命令: {pos[0]}")
        max_read_pos = 2 if allow_two_pos else 1
        if len(pos) > max_read_pos:
            raise ValueError("禁止 git config 写入配置项（仅允许只读查询）")


def parse_dev_command(command: str, *, cwd: str = "") -> List[str]:
    text = str(command or "").strip()
    if not text:
        raise ValueError("command 不能为空")
    if _META.search(text):
        raise ValueError("命令包含管道/重定向/子shell，请拆成单条命令")
    argv = _split_command_args(text)
    if not argv:
        raise ValueError("command 不能为空")
    raw_prog = argv[0]
    if "/" in raw_prog or "\\" in raw_prog or ":" in raw_prog or raw_prog.startswith("."):
        raise ValueError(f"禁止指定带路径的可执行文件（仅允许裸命令名）: {raw_prog}")
    prog = raw_prog.lower()
    if prog.endswith(".exe"):
        prog = prog[:-4]
    if prog not in _ALLOW:
        raise ValueError(f"仅允许 {'/'.join(sorted(_ALLOW))}（收到: {prog}）")
    if prog == "git":
        root = ROOT_DIR.resolve()
        work = (root / cwd).resolve() if str(cwd or "").strip() else root
        _validate_git_command(argv, base_dir=work, root_dir=root)
    return argv


def run_dev_command(command: str, *, cwd: str = "", timeout_sec: int = 120) -> Dict[str, Any]:
    root = ROOT_DIR.resolve()
    work = (root / cwd).resolve() if str(cwd or "").strip() else root
    if work != root and root not in work.parents:
        raise ValueError("cwd 越界（必须在本工程目录内）")
    argv = parse_dev_command(command, cwd=cwd)
    timeout = max(5, min(600, int(timeout_sec or 120)))
    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    try:
        proc = subprocess.run(argv, cwd=str(work), capture_output=True, text=True, encoding="utf-8",
                              errors="replace", timeout=timeout, env=env,
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": f"命令超时（{timeout}s）", "command": argv}
    return {"ok": proc.returncode == 0, "exit_code": proc.returncode, "command": argv,
            "stdout_tail": (proc.stdout or "")[-8000:], "stderr_tail": (proc.stderr or "")[-8000:]}


# --------------------------------------------------------------------------- #
# Agent 工具注册（schema + dispatch）
# --------------------------------------------------------------------------- #
def _fn(name: str, desc: str, props: Dict[str, Any], required: List[str]) -> Dict[str, Any]:
    return {"type": "function", "function": {"name": name, "description": desc,
                                             "parameters": {"type": "object", "properties": props, "required": required}}}


SCHEMAS: List[Dict[str, Any]] = [
    _fn("write_core_file", "受控写入工程源码/文档（core/*.py、tests/*.py、scripts/*.py、docs/*.md|json、"
        "scratch/**、.github/workflows/*.yml、bin/*.ps1 与根级工程文件）；data/config/results 与核心安全模块"
        "（core/ai_agent.py、core/dev_tools.py、core/net_guard.py、core/secrets.py、core/locks.py、core/failure_guard.py、core/__init__.py）永久禁写。"
        "写 .py 会先做语法编译校验，覆写既有文件前自动留 .bak。",
        {"path": {"type": "string", "description": "相对工程根目录的路径"},
         "content": {"type": "string", "description": "完整文件内容"}}, ["path", "content"]),
    _fn("patch_core_file", "对受控路径做定点文本替换（same whitelist as write_core_file），"
        "命中多处需 replace_all=true；改完会重新编译校验，语法错误直接拒绝。",
        {"path": {"type": "string", "description": "相对工程根目录的路径"},
         "old_text": {"type": "string", "description": "要替换的原文"},
         "new_text": {"type": "string", "description": "替换后的文本"},
         "replace_all": {"type": "boolean", "description": "是否替换所有命中（默认 false）"}},
        ["path", "old_text", "new_text"]),
    _fn("append_ledger", "只允许向 results/**/*.txt|*.jsonl 追加行（如 results/accounts.txt 成号台账）："
        "跨进程加锁、自动跳过重复行、绝不覆盖已有内容。",
        {"path": {"type": "string", "description": "台账相对路径"},
         "lines": {"type": "array", "items": {"type": "string"}, "description": "要追加的行"}},
        ["path", "lines"]),
    _fn("read_session_transcript", "按 session_id 直读本地会话完整对话（分页 + 关键字过滤），不需要翻 results/agent_sessions 目录。"
        "返回 total/offset/next_offset，按 next_offset 继续翻页。",
        {"session_id": {"type": "string", "description": "目标会话 ID"},
         "offset": {"type": "integer", "description": "起始下标（默认 0）"},
         "limit": {"type": "integer", "description": "每页条数（1~200，默认 40）"},
         "keyword": {"type": "string", "description": "可选关键字过滤"}},
        ["session_id"]),
    _fn("run_dev_command", "执行白名单裸命令：python/pytest/git/node/pnpm/npm/npx（禁止带路径可执行文件）。"
        "不支持管道与重定向；git 全局参数走严格白名单且路径参数限制在工程目录内，禁止 push/remote/clean/reset/restore/branch -D/tag -d/checkout 覆写/switch -f/config 写入。",
        {"command": {"type": "string", "description": "完整命令"},
         "cwd": {"type": "string", "description": "相对工程根目录的工作目录（默认根目录）"},
         "timeout_sec": {"type": "integer", "description": "超时秒数（5~600，默认 120）"}},
        ["command"]),
]

DEV_TOOL_NAMES = frozenset({"write_core_file", "patch_core_file", "append_ledger",
                            "read_session_transcript", "run_dev_command"})


def dispatch(name: str, args: Dict[str, Any]) -> tuple[bool, str]:
    """执行开发期工具，返回 (ok, json_text) 与 ai_agent 现有约定一致。"""
    a = args if isinstance(args, dict) else {}
    try:
        if name == "write_core_file":
            res = write_core_file(str(a.get("path") or ""), str(a.get("content") or ""))
        elif name == "patch_core_file":
            res = patch_core_file(str(a.get("path") or ""), str(a.get("old_text") or ""),
                                  str(a.get("new_text") or ""), replace_all=bool(a.get("replace_all")))
        elif name == "append_ledger":
            res = append_ledger(str(a.get("path") or ""), [str(x) for x in (a.get("lines") or [])])
        elif name == "read_session_transcript":
            res = read_transcript(str(a.get("session_id") or ""),
                                  offset=int(a.get("offset") or 0), limit=int(a.get("limit") or 40),
                                  keyword=str(a.get("keyword") or ""))
        elif name == "run_dev_command":
            res = run_dev_command(str(a.get("command") or ""), cwd=str(a.get("cwd") or ""),
                                  timeout_sec=int(a.get("timeout_sec") or 120))
        else:
            return False, f"未知开发工具: {name}"
    except ValueError as exc:
        return False, str(exc)
    except Exception as exc:
        return False, f"{name} 执行异常: {exc}"
    return bool(res.get("ok")), json.dumps(res, ensure_ascii=False)
