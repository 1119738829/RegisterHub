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
_RUNTIME_PROTECTED_FILES = _FORBIDDEN_FILES | frozenset({
    "sites/__init__.py",
    "results/agent_config.json",
    "results/agent_guard_rules.json",
    "results/agent_guard_rules_meta.json",
})
_BINARY_FORBIDDEN_WRITE_EXTS = frozenset({
    ".exe", ".dll", ".sys", ".msi", ".so", ".pyd", ".pyc",
    ".db", ".sqlite", ".sqlite3",
})


def _desktop_dir() -> Path:
    return (Path.home() / "Desktop").resolve()


def _system_forbidden_roots() -> List[Path]:
    raw_dirs = [
        os.environ.get("WINDIR") or r"C:\Windows",
        os.environ.get("PROGRAMFILES") or r"C:\Program Files",
        os.environ.get("PROGRAMFILES(X86)") or r"C:\Program Files (x86)",
        os.environ.get("PROGRAMDATA") or r"C:\ProgramData",
    ]
    out: List[Path] = []
    seen: set[str] = set()
    for d in raw_dirs:
        if not d:
            continue
        try:
            p = Path(d).resolve()
            k = os.path.normcase(str(p))
            if k not in seen:
                seen.add(k)
                out.append(p)
        except OSError:
            continue
    return out


def _is_under_dir(target: Path, base: Path) -> bool:
    t = os.path.normcase(os.path.abspath(os.path.realpath(str(target))))
    b = os.path.normcase(os.path.abspath(os.path.realpath(str(base))))
    return t == b or t.startswith(b + os.sep)


def _display_writable_path(target: Path) -> str:
    try:
        return str(target.relative_to(ROOT_DIR.resolve())).replace("\\", "/")
    except ValueError:
        return str(target).replace("\\", "/")


def resolve_writable(raw_path: str) -> Path:
    """校验并解析可写路径（支持工程内受控目录及用户桌面 Desktop 绝对路径）；越界/敏感路径直接 ValueError。"""
    raw = str(raw_path or "").strip()
    if not raw or "\x00" in raw or raw.startswith(("\\\\?\\", "\\\\.\\")):
        raise ValueError(f"非法的目标路径: {raw_path!r}")
    norm_slash = raw.replace("\\", "/")
    if ".." in norm_slash.split("/"):
        raise ValueError(f"非法的目标路径: {raw_path!r}")

    p_in = Path(raw)
    if p_in.is_absolute():
        target = p_in.resolve()
        if any(_is_under_dir(target, sr) for sr in _system_forbidden_roots()):
            raise ValueError(f"安全拦截：禁止改写系统关键目录: {raw_path!r}")
        desk = _desktop_dir()
        if not _is_under_dir(target, desk) or target == desk:
            raise ValueError(f"路径越界，绝对路径仅允许写入用户桌面目录: {raw_path!r}")
        if target.suffix.lower() in _BINARY_FORBIDDEN_WRITE_EXTS:
            raise ValueError(f"禁止通过文本工具覆写二进制或数据库文件 ({target.suffix}): {raw_path!r}")
        return target

    cleaned = norm_slash.lstrip("/")
    if not cleaned or ":" in cleaned:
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
        f".github/workflows/*.yml、bin/*.ps1、根级 {sorted(_ROOT_FILES)} 或用户桌面绝对路径（收到: {rel}）"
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
    return {"ok": True, "path": _display_writable_path(target),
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
    return {"ok": True, "path": _display_writable_path(target), "replaced": hits if replace_all else 1}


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
_GIT_BLOCKED = frozenset({
    "push", "remote", "clean", "reset", "filter-branch", "restore",
    "rm", "mv", "apply", "stash", "worktree", "checkout-index",
    "read-tree", "am", "rebase", "merge", "cherry-pick", "revert",
})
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


def _parse_python_dev_invocation(argv: List[str]) -> tuple[str, str, List[str]]:
    """严格解析 python/py 命令行（含 -m 与合并短选项如 -uc），返回 ('c' | 'file' | 'm' | 'info' | 'other', target, rest_args)。"""
    i = 1
    n = len(argv)
    if n <= 1:
        return "other", "", []
    while i < n:
        tok = argv[i]
        if tok in ("-V", "-VV", "--version", "-h", "--help", "--help-env", "--help-xoptions", "--help-all"):
            return "info", "", []
        if tok == "-c":
            return ("c", argv[i + 1], argv[i + 2:]) if (i + 1 < n) else ("other", "", [])
        if tok.startswith("-c") and len(tok) > 2:
            return "c", tok[2:], argv[i + 1:]
        if tok == "-m":
            return ("m", argv[i + 1], argv[i + 2:]) if (i + 1 < n) else ("other", "", [])
        if tok.startswith("-m") and len(tok) > 2:
            return "m", tok[2:], argv[i + 1:]
        if tok in ("-W", "-X", "--check-hash-based-pycs"):
            i += 2
            continue
        if tok.startswith(("-W", "-X", "--check-hash-based-pycs=")):
            i += 1
            continue
        if tok == "--":
            i += 1
            return ("file", argv[i], argv[i + 1:]) if i < n else ("other", "", [])
        if tok == "-":
            return "other", "", []
        if tok.startswith("-") and not tok.startswith("--"):
            flags = tok[1:]
            for idx_f, ch in enumerate(flags):
                if ch == "c":
                    rem = flags[idx_f + 1:]
                    if rem:
                        return "c", rem, argv[i + 1:]
                    return ("c", argv[i + 1], argv[i + 2:]) if (i + 1 < n) else ("other", "", [])
                if ch == "m":
                    rem = flags[idx_f + 1:]
                    if rem:
                        return "m", rem, argv[i + 1:]
                    return ("m", argv[i + 1], argv[i + 2:]) if (i + 1 < n) else ("other", "", [])
                if ch in ("W", "X"):
                    if idx_f + 1 >= len(flags):
                        i += 1
                    break
                if ch in ("V", "h"):
                    return "info", "", []
            i += 1
            continue
        if tok.startswith("--"):
            return "other", "", []
        return "file", tok, argv[i + 1:]
    return "other", "", []


def parse_dev_command(
    command: str,
    *,
    cwd: str = "",
    base_dir: Optional[Path] = None,
    root_dir: Optional[Path] = None,
) -> List[str]:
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
        root = (root_dir or ROOT_DIR).resolve()
        if base_dir is not None:
            work = base_dir.resolve()
        else:
            work = (root / cwd).resolve() if str(cwd or "").strip() else root
        _validate_git_command(argv, base_dir=work, root_dir=root)
    return argv


def run_dev_command(
    command: str,
    *,
    cwd: str = "",
    timeout_sec: int = 120,
    allow_delete: bool = False,
) -> Dict[str, Any]:
    root = ROOT_DIR.resolve()
    desk = _desktop_dir()
    cwd_s = str(cwd or "").strip()
    if cwd_s.startswith(("\\\\?\\", "\\\\.\\")):
        raise ValueError("非法的 cwd 路径前缀")
    if not cwd_s:
        work = root
    else:
        p_cwd = Path(cwd_s)
        work = p_cwd.resolve() if p_cwd.is_absolute() else (root / cwd_s).resolve()
        if any(_is_under_dir(work, sr) for sr in _system_forbidden_roots()):
            raise ValueError("cwd 禁止指向系统关键目录")
        if not (_is_under_dir(work, root) or _is_under_dir(work, desk)):
            raise ValueError("cwd 越界（必须在本工程目录或用户桌面目录内）")
    git_root = root if _is_under_dir(work, root) else desk
    argv = parse_dev_command(command, base_dir=work, root_dir=git_root)
    timeout = max(5, min(600, int(timeout_sec or 120)))
    env = os.environ.copy()
    env.pop("AUTOREGISTER_ALLOW_DELETE", None)
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"

    exec_argv = list(argv)
    prog_base = Path(argv[0]).name.lower()
    if prog_base.endswith(".exe"):
        prog_base = prog_base[:-4]
    if prog_base in ("python", "python3", "py"):
        py_mode, py_target, py_rest = _parse_python_dev_invocation(argv)
        if py_mode == "other":
            raise ValueError("不支持未受保护的 python 调用形态，请使用 `python -c`、`python <script.py>` 或 `python -m <module>`")
        if py_mode in ("c", "file", "m"):
            env["AUTOREGISTER_DEV_PROTECTED"] = json.dumps(
                [str((root / rel).resolve()) for rel in _RUNTIME_PROTECTED_FILES],
                ensure_ascii=False,
            )
            env["AUTOREGISTER_DEV_SYS_FORBIDDEN"] = json.dumps(
                [str(r) for r in _system_forbidden_roots()],
                ensure_ascii=False,
            )
            py_paths = [str(work)]
            if str(root) not in py_paths:
                py_paths.append(str(root))
            if env.get("PYTHONPATH"):
                py_paths.append(env["PYTHONPATH"])
            env["AUTOREGISTER_PYTHONPATH"] = os.pathsep.join(py_paths)
            env.pop("PYTHONPATH", None)
            if allow_delete:
                env["AUTOREGISTER_ALLOW_DELETE"] = "1"
            guard_common = (
                "import json,os,re,runpy,site,sys,urllib.parse\n"
                "_ALLOW_DEL=os.environ.pop('AUTOREGISTER_ALLOW_DELETE','')=='1'\n"
                "_EX_PP=[p for p in os.environ.pop('AUTOREGISTER_PYTHONPATH','').split(os.pathsep) if p]\n"
                "def _strip_dev(s):\n"
                " sb=s.replace('/','\\\\')\n"
                " if sb.startswith('\\\\\\\\?\\\\UNC\\\\') or sb.startswith('\\\\\\\\?\\\\unc\\\\'): return '\\\\\\\\'+sb[8:]\n"
                " if sb.startswith(('\\\\\\\\?\\\\','\\\\\\\\.\\\\')) and sb.lower()!='\\\\\\\\.\\\\nul': return sb[4:]\n"
                " return s\n"
                "def _nr(p): return os.path.normcase(os.path.abspath(_strip_dev(os.path.realpath(_strip_dev(p)))))\n"
                "_PROT={_nr(p) for p in json.loads(os.environ.pop('AUTOREGISTER_DEV_PROTECTED','[]')) if p}\n"
                "_SYS=[_nr(p) for p in json.loads(os.environ.pop('AUTOREGISTER_DEV_SYS_FORBIDDEN','[]')) if p]\n"
                "_WF=getattr(os,'O_WRONLY',1)|getattr(os,'O_RDWR',2)|getattr(os,'O_CREAT',0)|getattr(os,'O_TRUNC',0)|getattr(os,'O_APPEND',0)\n"
                "_DEL_RE=re.compile(r'(?:\\b(?:Remove-Item|Remove-ItemProperty|Clear-Content|DeleteFile[AW]?|RemoveDirectory[AW]?|unlinkSync|rmSync|rmdirSync)\\b|"
                "\\[(?:System\\.)?IO\\.(?:File|Directory)\\]::Delete\\b|"
                "(?<![A-Za-z0-9_.-])\\b(?:del|erase|rmdir|rd|rm|ri)(?:\\s+(?:--?[^\\s]*|/[A-Za-z]+|[^\\s-])|[\"/])|"
                "\\brobocopy\\b[^\\r\\n]*?/mir\\b|"
                "\\bgit\\s+(?:rm|clean|reset\\s+--hard|branch\\s+-[dD]|tag\\s+-d)\\b|"
                "\\b(?:os\\.(?:remove|unlink|rmdir|removedirs)|shutil\\.rmtree)\\b|"
                "\\.\\s*(?:unlink|rmdir)\\s*\\()',re.I)\n"
                "_BAD_M=('ai_agent.py','dev_tools.py','net_guard.py','secrets.py','locks.py','failure_guard.py','agent_config.json','agent_guard_rules.json','agent_guard_rules_meta.json','sites/__init__.py','sites\\\\__init__.py','\\\\\\\\?\\\\','\\\\\\\\.\\\\','//?/','//./')\n"
                "_CT=frozenset({'deletefilew','deletefilea','deletefiletransactedw','deletefiletransacteda',"
                "'removedirectoryw','removedirectorya','removedirectorytransactedw','removedirectorytransacteda',"
                "'shfileoperationw','shfileoperationa','ntdeletefile','zwdeletefile','setfileinformationbyhandle',"
                "'ntsetinformationfile','zwsetinformationfile','movefilew','movefilea','movefileexw','movefileexa',"
                "'replacefilew','replacefilea','createfilew','createfilea','ntcreatefile','zwcreatefile',"
                "'remove','unlink','rmdir','_unlink','_wunlink','_rmdir','_wrmdir','unlinkat',"
                "'getprocaddress','createprocessw','createprocessa','winexec','shellexecutew','shellexecutea','system','_wsystem','_popen','_wpopen'})\n"
                "def _strip_uri(s):\n"
                " t=s.strip()\n"
                " if t.lower().startswith('file:'):\n"
                "  t=t[5:]; q=t.find('?'); t=t[:q] if q>=0 else t; t=urllib.parse.unquote(t)\n"
                "  if re.match(r'^/+[a-zA-Z]:',t): t=t.lstrip('/')\n"
                " return t\n"
                "def _is_atomic_tmp(src,dst):\n"
                " s0=os.fsdecode(src) if isinstance(src,bytes) else str(src or '')\n"
                " s1=os.fsdecode(dst) if isinstance(dst,bytes) else str(dst or '')\n"
                " sn,dn=_nr(s0),_nr(s1)\n"
                " if not sn or not dn or os.path.dirname(sn)!=os.path.dirname(dn): return False\n"
                " b=os.path.basename(sn).lower()\n"
                " return b.endswith(('.tmp','.bak','.part','.new')) or '.tmp.' in b\n"
                "def _is_blk(raw):\n"
                " if raw is None or isinstance(raw,int): return False\n"
                " s=os.fsdecode(raw) if isinstance(raw,bytes) else str(raw)\n"
                " st=s.strip(); sb=st.replace('/','\\\\')\n"
                " if not st or st.lower() in ('nul','nul:','/dev/null','\\\\\\\\.\\\\nul'): return False\n"
                " if sb.startswith(('\\\\\\\\?\\\\','\\\\\\\\.\\\\')) and sb.lower()!='\\\\\\\\.\\\\nul': return True\n"
                " n=_nr(st)\n"
                " if n in _PROT or ((os.sep+'agent_sessions'+os.sep) in n and (n.endswith(os.sep+'checkpoints') or (os.sep+'checkpoints'+os.sep) in n)): return True\n"
                " return any(n==r or n.startswith(r+os.sep) for r in _SYS)\n"
                "_SQ_BASE=None\n"
                "def _inst_sq(conn,is_mem=False):\n"
                " if conn is None or not hasattr(conn,'set_authorizer'): return\n"
                " def _a(act,a1,a2,db,src):\n"
                "  if act==24 and a1 and str(a1).strip() not in (':memory:',''):\n"
                "   att=_strip_uri(str(a1))\n"
                "   if _is_blk(att) or (not _ALLOW_DEL): return 1\n"
                "  if (not _ALLOW_DEL) and (not is_mem) and act in (9,10,11,16,17): return 1\n"
                "  return 0\n"
                " try:\n"
                "  if _SQ_BASE is not None: _SQ_BASE.set_authorizer(conn,_a)\n"
                "  else: import sqlite3 as _sq; _sq.Connection.set_authorizer(conn,_a)\n"
                " except Exception: pass\n"
                "def _wrap_sq():\n"
                " global _SQ_BASE\n"
                " try: import sqlite3 as _sq, sqlite3.dbapi2 as _sq2\n"
                " except Exception: return\n"
                " _o=_sq.connect; _b=_sq.Connection; _SQ_BASE=_b\n"
                " class _GC(_b):\n"
                "  def set_authorizer(self,cb): raise PermissionError('[SANDBOX GUARD] 禁止覆盖 SQLite 安全授权器')\n"
                " def _gc(*a,**kw):\n"
                "  r=a[0] if a else kw.get('database',''); dp=_strip_uri(os.fsdecode(r) if isinstance(r,bytes) else str(r or ''))\n"
                "  uf=kw.get('factory')\n"
                "  if uf is None or uf is _b or uf is _GC: kw['factory']=_GC\n"
                "  elif isinstance(uf,type) and issubclass(uf,_b):\n"
                "   class _WU(uf):\n"
                "    def set_authorizer(self,cb): raise PermissionError('[SANDBOX GUARD] 禁止覆盖 SQLite 安全授权器')\n"
                "   kw['factory']=_WU\n"
                "  else: kw['factory']=_GC\n"
                "  c=_o(*a,**kw); _inst_sq(c,is_mem=(not dp or dp==':memory:')); return c\n"
                " _sq.connect=_gc; _sq.Connection=_GC; _sq2.connect=_gc; _sq2.Connection=_GC; sys.modules.pop('_sqlite3',None)\n"
                "def _h(ev,a):\n"
                " if ev=='open':\n"
                "  p,m,fl=a; w=(any(c in m for c in 'wax+') if isinstance(m,str) else (isinstance(fl,int) and bool(fl&_WF)))\n"
                "  if w and _is_blk(p): raise PermissionError(f'[SANDBOX GUARD] 禁止改写受保护路径: {p}')\n"
                " elif ev=='sqlite3.connect':\n"
                "  db=_strip_uri(os.fsdecode(a[0]) if a and isinstance(a[0],bytes) else str(a[0] if a else ''))\n"
                "  if db and db!=':memory:' and _is_blk(db): raise PermissionError(f'[SANDBOX GUARD] 禁止直连受保护 SQLite: {db}')\n"
                " elif ev=='sqlite3.connect/handle' and a: _inst_sq(a[0],is_mem=False)\n"
                " elif ev=='import' and a and str(a[0])=='_sqlite3': raise PermissionError('[SANDBOX GUARD] 禁止直接导入底层 _sqlite3')\n"
                " elif ev in ('os.remove','os.unlink','os.rmdir','shutil.rmtree'):\n"
                "  if a and _is_blk(a[0]): raise PermissionError(f'[SANDBOX GUARD] 禁止删除受保护路径: {a[0]}')\n"
                "  if not _ALLOW_DEL: raise PermissionError(f'[DELETE GUARD] 禁止未经审批删除 ({ev}): {a[0] if a else \"\"}')\n"
                " elif ev in ('os.truncate','os.chmod'):\n"
                "  if a and _is_blk(a[0]): raise PermissionError(f'[SANDBOX GUARD] 禁止修改受保护路径 ({ev}): {a[0]}')\n"
                "  if ev=='os.truncate' and a and (not _ALLOW_DEL): raise PermissionError(f'[DELETE GUARD] 禁止未经审批截断文件 ({ev}): {a[0]}')\n"
                " elif ev in ('os.rename','shutil.move'):\n"
                "  if len(a)>=2 and (_is_blk(a[0]) or _is_blk(a[1])): raise PermissionError('[SANDBOX GUARD] 禁止变更受保护路径')\n"
                "  if (not _ALLOW_DEL) and len(a)>=2:\n"
                "   ds=os.fsdecode(a[1]) if isinstance(a[1],bytes) else str(a[1] or '')\n"
                "   if ds.strip().lower() in ('nul','nul:','/dev/null','\\\\\\\\.\\\\nul'): raise PermissionError('[DELETE GUARD] 禁止移入空设备')\n"
                "   if os.path.lexists(_nr(ds)) and (not _is_atomic_tmp(a[0],a[1])): raise PermissionError(f'[DELETE GUARD] 禁止用 rename 覆盖已有文件: {ds}')\n"
                " elif ev in ('shutil.copyfile','shutil.copytree','_winapi.CopyFile2','os.link','os.symlink'):\n"
                "  if len(a)>=2 and (_is_blk(a[0]) or _is_blk(a[1])): raise PermissionError('[SANDBOX GUARD] 禁止变更受保护路径')\n"
                " elif ev=='ctypes.dlsym' and len(a)>=2:\n"
                "  if isinstance(a[1],int) or str(a[1]).lower() in _CT: raise PermissionError(f'[DELETE GUARD] 禁止通过 ctypes 调用底层文件/进程/删除 API ({a[1]})')\n"
                " elif ev in ('os.system','os.spawn','os.exec','os.startfile','subprocess.Popen','_winapi.CreateProcess'):\n"
                "  s=' '.join(' '.join(str(i) for i in x) if isinstance(x,(list,tuple)) else str(x) for x in a[:4])\n"
                "  if any(m in s.lower() for m in _BAD_M): raise PermissionError(f'[SANDBOX GUARD] 禁止子进程触碰受保护文件 ({ev})')\n"
                "  if (not _ALLOW_DEL) and _DEL_RE.search(s): raise PermissionError(f'[DELETE GUARD] 禁止未经审批执行删除命令 ({ev})')\n"
                "_wrap_sq()\n"
                "sys.addaudithook(_h)\n"
                "try: site.main()\n"
                "except Exception: pass\n"
                "for _p in reversed(_EX_PP):\n"
                " if _p and _p not in sys.path: sys.path.insert(0,_p)\n"
            )
            if py_mode == "c":
                boot = guard_common + "_code=sys.argv[1]; sys.argv=['-c',*sys.argv[2:]]; exec(compile(_code,'<cmd>','exec'),{'__name__':'__main__'})\n"
                exec_argv = [sys.executable, "-I", "-S", "-X", "utf8", "-B", "-u", "-c", boot, py_target, *py_rest]
            elif py_mode == "m":
                boot = guard_common + "_mod=sys.argv[1]; sys.argv=sys.argv[1:]; runpy.run_module(_mod,run_name='__main__',alter_sys=True)\n"
                exec_argv = [sys.executable, "-I", "-S", "-X", "utf8", "-B", "-u", "-c", boot, py_target, *py_rest]
            else:
                boot = (
                    guard_common
                    + "_sp=sys.argv[1]; _sd=os.path.dirname(os.path.abspath(_sp))\n"
                    + "if _sd and _sd not in sys.path: sys.path.insert(0,_sd)\n"
                    + "sys.argv=sys.argv[1:]; runpy.run_path(_sp,run_name='__main__')\n"
                )
                exec_argv = [sys.executable, "-I", "-S", "-X", "utf8", "-B", "-u", "-c", boot, py_target, *py_rest]

    try:
        proc = subprocess.run(exec_argv, cwd=str(work), capture_output=True, text=True, encoding="utf-8",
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
        "scratch/**、.github/workflows/*.yml、bin/*.ps1、根级工程文件）或用户桌面 Desktop 绝对路径文本文件；"
        "data/config/results、系统关键目录与核心安全模块（core/ai_agent.py 等）永久禁写。"
        "写 .py 会先做语法编译校验，覆写既有文件前自动留 .bak。",
        {"path": {"type": "string", "description": "相对工程根目录路径或用户桌面绝对路径"},
         "content": {"type": "string", "description": "完整文件内容"}}, ["path", "content"]),
    _fn("patch_core_file", "对受控路径（工程目录或用户桌面 Desktop 绝对路径）做定点文本替换，"
        "命中多处需 replace_all=true；改完会重新编译校验，语法错误直接拒绝。",
        {"path": {"type": "string", "description": "相对工程根目录路径或用户桌面绝对路径"},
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
    _fn("run_dev_command", "执行白名单裸命令：python/pytest/git/node/pnpm/npm/npx（禁止带路径可执行文件；cwd 支持本工程目录或用户桌面目录）。"
        "不支持管道与重定向；Python 执行内置运行时 DELETE GUARD，删除操作须经人工审批；git 禁止 push/remote/clean/reset/restore/rm/mv/apply/stash/worktree/checkout 覆写/config 写入。",
        {"command": {"type": "string", "description": "完整命令"},
         "cwd": {"type": "string", "description": "相对工程根目录或用户桌面绝对路径的工作目录（默认根目录）"},
         "timeout_sec": {"type": "integer", "description": "超时秒数（5~600，默认 120）"}},
        ["command"]),
]

DEV_TOOL_NAMES = frozenset({"write_core_file", "patch_core_file", "append_ledger",
                            "read_session_transcript", "run_dev_command"})


def dispatch(name: str, args: Dict[str, Any], *, allow_delete: bool = False) -> tuple[bool, str]:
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
                                  timeout_sec=int(a.get("timeout_sec") or 120),
                                  allow_delete=bool(allow_delete))
        else:
            return False, f"未知开发工具: {name}"
    except ValueError as exc:
        return False, str(exc)
    except Exception as exc:
        return False, f"{name} 执行异常: {exc}"
    return bool(res.get("ok")), json.dumps(res, ensure_ascii=False)
