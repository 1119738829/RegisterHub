"""社区版适配器静态复用检查器（纯 Python 标准库，零误报、非阻塞提示）。

仅针对 RegisterHub Community 内置模块提供写时复用建议（`reuse_hints`）：
  - `core.locks`（`interprocess_file_lock` / `atomic_write_text_safe`）：防止裸写 `accounts.txt` / `failed.txt`
  - `core.resource_vault`（`get_resource_vault`）：复用素材库测试卡与 Luhn 校验
  - `core.ticket` / `core.solver`：复用内置取票、滑块贝塞尔轨迹与过盾逻辑
  - `core.pilot`：复用 `human_type` / `smart_click` / `smart_agree_tos`
  - `core.identity`：复用 `generate_identity` / `generate_compliant_password`
"""

from __future__ import annotations

import ast
from typing import Any

_HASHLIB_FUNC_NAMES = frozenset({
    "sha256", "sha512", "sha1", "sha224", "sha384", "sha3_256", "sha3_512",
    "md5", "blake2b", "blake2s", "pbkdf2_hmac", "scrypt", "new",
})
_LEDGER_FILENAMES = ("accounts.txt", "failed.txt")


def _collect_imports(tree: ast.Module) -> tuple[set[str], set[str], set[str], set[str]]:
    modules: set[str] = set()
    symbols: set[str] = set()
    hashlib_aliases: set[str] = {"hashlib"}
    hashlib_direct_funcs: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                modules.add(alias.name)
                if alias.name == "hashlib":
                    hashlib_aliases.add(alias.asname or alias.name)
        elif isinstance(node, ast.ImportFrom):
            mod = node.module or ""
            if mod:
                modules.add(mod)
            for alias in node.names:
                if mod:
                    modules.add(f"{mod}.{alias.name}")
                symbols.add(alias.name)
                if alias.asname:
                    symbols.add(alias.asname)
                if mod == "hashlib" and alias.name in _HASHLIB_FUNC_NAMES:
                    hashlib_direct_funcs.add(alias.asname or alias.name)
    return modules, symbols, hashlib_aliases, hashlib_direct_funcs


def _has_import_prefix(modules: set[str], prefix: str) -> bool:
    return any(m == prefix or m.startswith(prefix + ".") for m in modules)


def _node_calls_hashlib(fn: ast.AST, hashlib_aliases: set[str], hashlib_direct_funcs: set[str]) -> bool:
    for node in ast.walk(fn):
        if not isinstance(node, ast.Call):
            continue
        func = node.func
        if isinstance(func, ast.Attribute) and isinstance(func.value, ast.Name) and func.value.id in hashlib_aliases:
            return True
        if isinstance(func, ast.Name) and func.id in hashlib_direct_funcs:
            return True
    return False


def _expr_references_ledger_file(node: ast.AST) -> bool:
    for sub in ast.walk(node):
        if isinstance(sub, ast.Constant) and isinstance(sub.value, str):
            low = sub.value.lower().replace("\\", "/")
            if any(low == name or low.endswith("/" + name) for name in _LEDGER_FILENAMES):
                return True
    return False


def _is_write_mode_node(node: ast.AST | None) -> bool:
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        mode = node.value.lower()
        return any(ch in mode for ch in ("a", "w", "x", "+"))
    return False


def check_adapter_reuse(code: str, tree: ast.Module | None = None) -> list[dict[str, Any]]:
    """纯静态 AST 检测站点适配器中的重复造轮子与无锁写台账模式（未导入对应内置模块时才提示）。"""
    if tree is None:
        if not isinstance(code, str) or not code.strip():
            return []
        try:
            tree = ast.parse(code)
        except SyntaxError:
            return []

    modules, symbols, hashlib_aliases, hashlib_direct_funcs = _collect_imports(tree)

    has_vault = _has_import_prefix(modules, "core.resource_vault")
    has_ticket = _has_import_prefix(modules, "core.ticket")
    has_solver = _has_import_prefix(modules, "core.solver")
    has_pilot = _has_import_prefix(modules, "core.pilot")
    has_identity = _has_import_prefix(modules, "core.identity")
    has_ledger_safety = (
        _has_import_prefix(modules, "core.locks")
        or "interprocess_file_lock" in symbols
        or "atomic_write_text_safe" in symbols
        or any(
            (isinstance(n, ast.Name) and n.id in ("interprocess_file_lock", "atomic_write_text_safe"))
            or (isinstance(n, ast.Attribute) and n.attr in ("interprocess_file_lock", "atomic_write_text_safe"))
            for n in ast.walk(tree)
        )
    )

    hints: list[dict[str, Any]] = []
    seen: set[tuple[str, int]] = set()

    def _add(rule: str, line: int, recommended_import: str, reason: str) -> None:
        key = (rule, int(line))
        if key not in seen:
            seen.add(key)
            hints.append({
                "rule": rule,
                "line": int(line),
                "recommended_import": recommended_import,
                "reason": reason,
            })

    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            name_low = node.name.lower()
            if not has_vault and "luhn" in name_low:
                _add(
                    "duplicate_luhn",
                    node.lineno,
                    "from core.resource_vault import get_resource_vault",
                    f"检测到自写 Luhn 校验函数 `{node.name}` 且未导入 `core.resource_vault`，建议优先复用素材库内置卡片校验与管理能力。",
                )
            if not (has_ticket or has_solver) and "pow" in name_low and _node_calls_hashlib(node, hashlib_aliases, hashlib_direct_funcs):
                _add(
                    "duplicate_hash_pow",
                    node.lineno,
                    "from core.ticket import grab_ticket",
                    f"检测到自写 Hash PoW 求解函数 `{node.name}` 且未导入 `core.ticket` / `core.solver`，请先核实是否可复用内置挑战取票或提取为公共工具。",
                )
            if not has_solver and (
                "slider_gap" in name_low
                or "find_gap" in name_low
                or "bezier_track" in name_low
                or "slider_drag" in name_low
                or "solve_slider" in name_low
                or "aliyun_slider" in name_low
                or "masked_ncc" in name_low
                or "drag_slider" in name_low
                or ("slider" in name_low and any(k in name_low for k in ("solve", "detect", "gap", "drag", "crack", "ncc", "iou")))
            ):
                _add(
                    "duplicate_slider_solver",
                    node.lineno,
                    "from core.solver import generate_bezier_track, simulate_drag",
                    f"检测到自写滑块缺口识别/轨迹拖动函数 `{node.name}` 且未导入 `core.solver`，建议直接复用 `core.solver.generate_bezier_track` 与 `simulate_drag`。",
                )
            if not (has_solver or has_ticket) and any(k in name_low for k in ("solve_turnstile", "cf_solved")):
                _add(
                    "duplicate_turnstile_solver",
                    node.lineno,
                    "from core.solver import auto_solve_turnstile_or_recaptcha; from core.ticket import grab_ticket",
                    f"检测到自写 Turnstile 求解函数 `{node.name}` 且未导入 `core.solver` / `core.ticket`，建议直接复用内置过盾与混合取票能力。",
                )
            if not has_pilot and any(k in name_low for k in ("human_type", "smart_click", "agree_tos")):
                _add(
                    "duplicate_pilot_helper",
                    node.lineno,
                    "from core.pilot import human_type, smart_click, smart_agree_tos",
                    f"检测到自写拟人交互辅助函数 `{node.name}` 且未导入 `core.pilot`，建议直接复用 `core.pilot` 内置交互守卫。",
                )
            if not has_identity and any(k in name_low for k in ("generate_identity", "random_identity", "fake_identity", "generate_password")):
                _add(
                    "duplicate_identity_generator",
                    node.lineno,
                    "from core.identity import generate_identity, generate_compliant_password",
                    f"检测到自写人设或密码生成函数 `{node.name}` 且未导入 `core.identity`，建议直接复用 `core.identity.generate_identity`。",
                )
        elif not has_ledger_safety and isinstance(node, ast.Call):
            func = node.func
            if isinstance(func, ast.Name) and func.id == "open":
                file_arg = node.args[0] if node.args else next((kw.value for kw in node.keywords if kw.arg == "file"), None)
                mode_arg = node.args[1] if len(node.args) >= 2 else next((kw.value for kw in node.keywords if kw.arg == "mode"), None)
                if file_arg is not None and _expr_references_ledger_file(file_arg) and _is_write_mode_node(mode_arg):
                    _add(
                        "raw_ledger_write",
                        node.lineno,
                        "from core.locks import interprocess_file_lock, atomic_write_text_safe",
                        "检测到裸写 accounts.txt/failed.txt 且未使用 `core.locks.interprocess_file_lock`；StandardRunner 会自动原子落盘，如需手动写入请加锁保护。",
                    )
            elif isinstance(func, ast.Attribute) and func.attr == "open":
                mode_arg = node.args[0] if node.args else next((kw.value for kw in node.keywords if kw.arg == "mode"), None)
                if _expr_references_ledger_file(func.value) and _is_write_mode_node(mode_arg):
                    _add(
                        "raw_ledger_write",
                        node.lineno,
                        "from core.locks import interprocess_file_lock, atomic_write_text_safe",
                        "检测到裸写 accounts.txt/failed.txt 且未使用 `core.locks.interprocess_file_lock`；StandardRunner 会自动原子落盘，如需手动写入请加锁保护。",
                    )
            elif isinstance(func, ast.Attribute) and func.attr in ("write_text", "write_bytes"):
                if _expr_references_ledger_file(func.value):
                    _add(
                        "raw_ledger_write",
                        node.lineno,
                        "from core.locks import interprocess_file_lock, atomic_write_text_safe",
                        "检测到无锁覆写 accounts.txt/failed.txt 且未使用 `core.locks.interprocess_file_lock`，易丢失或损坏台账。",
                    )

    hints.sort(key=lambda item: (item["line"], item["rule"]))
    return hints


__all__ = [
    "check_adapter_reuse",
]
