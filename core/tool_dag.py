"""单轮工具调用 DAG 依赖调度与并发执行器（零外部依赖，纯 Python 标准库）。

核心职责：
  1. 保守只读白名单与资源键提取（extract_resource_keys）：
     - 命中只读白名单且无需审批的工具允许真并发；同路径/同站点的读-读零冲突，
       但与同路径/同站点写操作自动建立读写/写读/写写保序边。
     - 任何写/执行/浏览器/台账/代理/邮箱工具及需人工审批（requires_approval=True）
       的工具自动附带 exclusive 键，严格串行，杜绝资源竞争与隐式业务多并发。
  2. 纯序列化键提取（extract_serialization_keys）：
     - 对外部站点探测等只读网络调用按域名（host:<hostname>）排队保序，
       前驱失败仅释放顺序约束，绝不级联取消后继。
  3. DAG 构图与环检测（build_tool_dag）：
     - 剥离参数中的 _depends_on 与 _dep_policy，不泄漏给真实工具函数；
     - 合并显式依赖、隐式读写资源冲突边与纯序列化边，Kahn 拓扑校验拦截环依赖。
  4. 同步多线程执行器（ToolDagExecutor）：
     - 单节点与全串行链退化为当前线程轻量直跑（零线程池开销）；
     - 存在并发分支时通过 ThreadPoolExecutor 按就绪队列与槽位动态派发；
     - 支持 all_succeeded 级联取消、all_settled 容错汇聚、stop_ev 即时中断，
       并严格按原始 index 顺序返回结果，保持协议层 tool_call_id 顺序不变。
"""

from __future__ import annotations

from collections import deque
import concurrent.futures
from dataclasses import dataclass
from enum import Enum
import json
import posixpath
import re
import threading
import time
from typing import Any, Callable, Iterable, Sequence
from urllib.parse import urlsplit

__all__ = [
    "DEFAULT_READONLY_CONCURRENT_TOOLS",
    "DependencyPolicy",
    "NodeState",
    "ToolCallSpec",
    "ToolDagExecutor",
    "ToolDagResult",
    "build_tool_dag",
    "extract_resource_keys",
    "extract_serialization_keys",
]


class DependencyPolicy(str, Enum):
    """节点对其硬依赖前驱的就绪策略。"""

    ALL_SUCCEEDED = "all_succeeded"
    ALL_SETTLED = "all_settled"


class NodeState(str, Enum):
    """DAG 节点生命周期状态。"""

    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELLED = "cancelled"


@dataclass
class ToolCallSpec:
    """构图后的单个工具调用调度规格。"""

    index: int
    call_id: str
    name: str
    args: dict[str, Any]
    depends_on: tuple[str, ...] = ()
    dep_policy: DependencyPolicy = DependencyPolicy.ALL_SUCCEEDED
    resource_keys: tuple[str, ...] = ()
    serialization_keys: tuple[str, ...] = ()
    ordered_after: tuple[str, ...] = ()


@dataclass
class ToolDagResult:
    """单个工具调用节点执行/取消后的终态结果。"""

    index: int
    call_id: str
    name: str
    state: NodeState
    ok: bool
    payload: Any = None
    error: str = ""
    duration_ms: float = 0.0
    cancelled_by: str = ""


# 三端共享的安全只读并发工具白名单：仅收录无状态变更、无浏览器独占与无发号副作用的读取/探测/核验工具。
DEFAULT_READONLY_CONCURRENT_TOOLS: frozenset[str] = frozenset(
    {
        "search_cases",
        "read_core_file",
        "read_adapter",
        "read_skill",
        "read_capture_script",
        "read_session_file",
        "read_session_transcript",
        "list_sessions",
        "get_session",
        "probe_site",
        "probe_url",
        "read_last_error",
        "read_failures",
        "view_image",
        "list_adapters",
        "check_infra",
        "list_checkpoints",
        "verify_artifacts",
        "verify_accounts",
        "get_pool_status",
        "vault_list",
    }
)

_PATH_ARG_KEYS: tuple[str, ...] = (
    "path",
    "file",
    "file_path",
    "filename",
    "target_path",
    "script_path",
)

# 这些站点适配器工具既可能传 site，也可能传 name 表示站点标识。
_ADAPTER_SITE_NAME_TOOLS: frozenset[str] = frozenset(
    {
        "read_adapter",
        "write_adapter",
        "patch_adapter",
        "run_adapter",
    }
)

# 面向外部目标站的网络探测/验活工具：按同域名串行排队以防触发瞬时限流，但不级联取消。
_HOST_SERIALIZE_TOOLS: frozenset[str] = frozenset(
    {
        "probe_site",
        "probe_url",
        "verify_artifacts",
        "verify_accounts",
    }
)

_URL_ARG_KEYS: tuple[str, ...] = ("url", "base_url", "target_url")

_TERMINAL_STATES: frozenset[NodeState] = frozenset(
    {
        NodeState.SUCCEEDED,
        NodeState.FAILED,
        NodeState.CANCELLED,
    }
)

_DRIVE_PREFIX_RE = re.compile(r"^([A-Za-z]):(/.*)$")
_SITE_SLUG_RE = re.compile(r"[^a-z0-9_-]+")


def _normalize_fs_path(raw: Any) -> str:
    """将文件路径统一规范为 POSIX 斜杠格式，屏蔽 ./、重复斜杠与盘符大小写差异。"""
    if raw is None or isinstance(raw, (bool, dict, list, tuple, set)):
        return ""
    text = str(raw).strip()
    if not text:
        return ""
    text = text.replace("\\", "/")
    m = _DRIVE_PREFIX_RE.match(text)
    if m:
        text = f"{m.group(1).lower()}:{m.group(2)}"
    norm = posixpath.normpath(text)
    if norm in ("", "."):
        return ""
    return norm


def _normalize_site_slug(raw: Any) -> str:
    """将站点标识规范为稳定小写 slug。"""
    if raw is None or isinstance(raw, (bool, dict, list, tuple, set)):
        return ""
    text = str(raw).strip().lower()
    if not text:
        return ""
    slug = _SITE_SLUG_RE.sub("_", text).strip("_")
    return slug


def _extract_hostname(raw_url: Any) -> str:
    """提取 URL 规范化小写主机名，解析失败时返回空串。"""
    if raw_url is None or isinstance(raw_url, (bool, dict, list, tuple, set)):
        return ""
    text = str(raw_url).strip()
    if not text:
        return ""
    candidate = text if "://" in text else f"https://{text}"
    try:
        parsed = urlsplit(candidate)
    except ValueError:
        return ""
    return (parsed.hostname or "").strip().lower().rstrip(".")


def _resolve_readonly_set(readonly_tools: Iterable[str] | None) -> frozenset[str]:
    if readonly_tools is None:
        return DEFAULT_READONLY_CONCURRENT_TOOLS
    return frozenset(str(t).strip() for t in readonly_tools if str(t).strip())


def _extract_fs_and_site_keys(tool: str, args: dict[str, Any]) -> list[str]:
    keys: list[str] = []
    for k in _PATH_ARG_KEYS:
        norm = _normalize_fs_path(args.get(k))
        if norm:
            keys.append(f"fs:{norm}")

    site_raw = args.get("site")
    if not site_raw and tool in _ADAPTER_SITE_NAME_TOOLS:
        site_raw = args.get("name")
    slug = _normalize_site_slug(site_raw)
    if slug:
        keys.append(f"site:{slug}")
    return list(dict.fromkeys(keys))


def extract_resource_keys(
    tool: str,
    args: dict[str, Any] | None,
    *,
    readonly_tools: Iterable[str] | None = None,
    requires_approval: bool = False,
) -> tuple[str, ...]:
    """提取工具调用占用的资源键。

    - 需人工审批或不在只读并发白名单中的工具：提取 fs:<norm_path> / site:<slug>
      并追加 exclusive，确保写操作、脚本运行、浏览器及审批步骤严格串行。
    - 只读白名单工具：不追加 exclusive，仅保留涉及的 fs:/site: 键，
      以便在 build_tool_dag 中实现读-读完全并发、读-写/写-读自动保序。
    """
    tool_name = str(tool or "").strip()
    mapping = args if isinstance(args, dict) else {}
    ro_set = _resolve_readonly_set(readonly_tools)

    keys = _extract_fs_and_site_keys(tool_name, mapping)
    if requires_approval or tool_name not in ro_set:
        keys.append("exclusive")
    return tuple(dict.fromkeys(keys))


def extract_serialization_keys(
    tool: str,
    args: dict[str, Any] | None,
) -> tuple[str, ...]:
    """提取纯排队保序键（共享此键的调用按顺序执行，但前驱失败绝不级联取消后继）。"""
    tool_name = str(tool or "").strip()
    if tool_name not in _HOST_SERIALIZE_TOOLS:
        return ()
    mapping = args if isinstance(args, dict) else {}
    keys: list[str] = []
    for k in _URL_ARG_KEYS:
        host = _extract_hostname(mapping.get(k))
        if host:
            keys.append(f"host:{host}")
    return tuple(dict.fromkeys(keys))


def _parse_explicit_deps(raw: Any) -> list[str]:
    deps: list[str] = []
    if isinstance(raw, str):
        for piece in raw.split(","):
            item = piece.strip()
            if item:
                deps.append(item)
    elif isinstance(raw, (list, tuple, set)):
        for entry in raw:
            if isinstance(entry, str):
                for piece in entry.split(","):
                    item = piece.strip()
                    if item:
                        deps.append(item)
            elif entry is not None:
                item = str(entry).strip()
                if item:
                    deps.append(item)
    return list(dict.fromkeys(deps))


def _parse_dep_policy(raw: Any) -> DependencyPolicy:
    if isinstance(raw, DependencyPolicy):
        return raw
    norm = str(raw or "").strip().lower()
    if norm in ("all_settled", "allsettled", "settled"):
        return DependencyPolicy.ALL_SETTLED
    return DependencyPolicy.ALL_SUCCEEDED


def _coerce_args_dict(raw_args: Any) -> dict[str, Any]:
    if isinstance(raw_args, dict):
        return dict(raw_args)
    if isinstance(raw_args, str):
        text = raw_args.strip()
        if text:
            try:
                parsed = json.loads(text)
                if isinstance(parsed, dict):
                    return parsed
            except ValueError:
                return {}
    return {}


def _unpack_raw_call(idx: int, raw_call: Any) -> tuple[str, str, dict[str, Any], tuple[str, ...], DependencyPolicy]:
    if isinstance(raw_call, ToolCallSpec):
        return (
            raw_call.call_id or f"call_{idx}",
            raw_call.name,
            dict(raw_call.args or {}),
            raw_call.depends_on,
            raw_call.dep_policy,
        )
    if isinstance(raw_call, dict):
        cid = str(raw_call.get("call_id") or raw_call.get("id") or "").strip() or f"call_{idx}"
        fn_block = raw_call.get("function") if isinstance(raw_call.get("function"), dict) else {}
        name = str(raw_call.get("name") or fn_block.get("name") or "").strip()
        if raw_call.get("args") is not None:
            raw_args = raw_call.get("args")
        elif raw_call.get("arguments") is not None:
            raw_args = raw_call.get("arguments")
        else:
            raw_args = fn_block.get("arguments")
        return cid, name, _coerce_args_dict(raw_args), (), DependencyPolicy.ALL_SUCCEEDED

    cid = str(getattr(raw_call, "call_id", None) or getattr(raw_call, "id", None) or "").strip() or f"call_{idx}"
    name = str(getattr(raw_call, "name", "") or "").strip()
    raw_args = getattr(raw_call, "args", None)
    if raw_args is None:
        raw_args = getattr(raw_call, "arguments", None)
    return cid, name, _coerce_args_dict(raw_args), (), DependencyPolicy.ALL_SUCCEEDED


def _trace_cycle(
    rem_ids: list[str],
    parents_map: dict[str, tuple[str, ...]],
) -> str:
    """在 Kahn 拓扑残留集合中迭代回溯一条具体环路，无递归深度上限。"""
    rem_set = set(rem_ids)
    cur = rem_ids[0]
    seen_pos: dict[str, int] = {}
    chain: list[str] = []
    while cur not in seen_pos:
        seen_pos[cur] = len(chain)
        chain.append(cur)
        nxt = ""
        for pid in parents_map.get(cur, ()):
            if pid in rem_set:
                nxt = pid
                break
        if not nxt:
            return ", ".join(rem_ids)
        cur = nxt
    cycle_nodes = list(reversed(chain[seen_pos[cur] :]))
    cycle_nodes.append(cycle_nodes[0])
    return " -> ".join(cycle_nodes)


def _validate_and_compute_waves(
    specs: Sequence[ToolCallSpec],
    ordered_map: dict[str, tuple[str, ...]],
) -> dict[str, int]:
    """校验 call_id 唯一性、依赖可达性与无环性，并返回各节点的并行波次号。"""
    by_id: dict[str, ToolCallSpec] = {}
    for spec in specs:
        if not spec.call_id:
            raise ValueError(f"工具调用缺少有效 call_id (index={spec.index})")
        if spec.call_id in by_id:
            raise ValueError(f"工具调用存在重复 call_id: {spec.call_id}")
        by_id[spec.call_id] = spec

    parents_map: dict[str, tuple[str, ...]] = {}
    indeg: dict[str, int] = {}
    children: dict[str, list[str]] = {spec.call_id: [] for spec in specs}

    for spec in specs:
        cid = spec.call_id
        uniq_parents = tuple(dict.fromkeys((*spec.depends_on, *ordered_map.get(cid, ()))))
        for pid in uniq_parents:
            if pid == cid:
                raise ValueError(f"工具调用依赖存在循环: {cid} -> {cid}")
            if pid not in by_id:
                raise ValueError(f"工具调用 {cid} 依赖了未知 call_id: {pid}")
        parents_map[cid] = uniq_parents
        indeg[cid] = len(uniq_parents)
        for pid in uniq_parents:
            children[pid].append(cid)

    ready_q: deque[str] = deque(spec.call_id for spec in specs if indeg[spec.call_id] == 0)
    waves: dict[str, int] = {cid: 0 for cid in ready_q}
    visited = 0

    while ready_q:
        uid = ready_q.popleft()
        visited += 1
        next_wave = waves[uid] + 1
        for vid in children[uid]:
            if next_wave > waves.get(vid, 0):
                waves[vid] = next_wave
            indeg[vid] -= 1
            if indeg[vid] == 0:
                ready_q.append(vid)

    if visited != len(specs):
        rem_ids = [spec.call_id for spec in specs if indeg[spec.call_id] > 0]
        cycle_desc = _trace_cycle(rem_ids, parents_map)
        raise ValueError(f"工具调用依赖存在循环: {cycle_desc}")

    return waves


def build_tool_dag(
    raw_calls: Sequence[Any],
    *,
    readonly_tools: Iterable[str] | None = None,
    approval_indices: Iterable[int] | None = None,
) -> list[ToolCallSpec]:
    """将单轮工具调用列表编译为依赖 DAG。

    - 剥离 `_depends_on` 与 `_dep_policy`，不修改调用方原始入参字典；
    - 建立显式依赖边、读写/写读/写写资源冲突边、`exclusive` 串行边、
      人工审批独占屏障边与纯序列化排队边；
    - 存在环依赖或未知前置依赖时直接抛 ValueError。
    """
    ro_set = _resolve_readonly_set(readonly_tools)
    approval_set = frozenset(int(i) for i in approval_indices) if approval_indices is not None else frozenset()

    specs: list[ToolCallSpec] = []
    last_writer: dict[str, str] = {}
    active_readers: dict[str, list[str]] = {}
    last_ser_holder: dict[str, str] = {}
    last_approval_barrier = ""
    nodes_since_barrier: list[str] = []

    for idx, raw_call in enumerate(raw_calls):
        cid, tool_name, args_copy, pre_deps, pre_policy = _unpack_raw_call(idx, raw_call)

        raw_dep_val = args_copy.pop("_depends_on", None)
        raw_pol_val = args_copy.pop("_dep_policy", None)
        explicit_deps = _parse_explicit_deps(raw_dep_val)
        if pre_deps:
            explicit_deps = list(dict.fromkeys((*pre_deps, *explicit_deps)))
        dep_policy = _parse_dep_policy(raw_pol_val) if raw_pol_val is not None else pre_policy

        is_approval = idx in approval_set
        is_readonly = (not is_approval) and (tool_name in ro_set)

        rkeys = extract_resource_keys(
            tool_name,
            args_copy,
            readonly_tools=ro_set,
            requires_approval=is_approval,
        )
        skeys = extract_serialization_keys(tool_name, args_copy)

        hard_deps: list[str] = list(explicit_deps)
        soft_ordered: list[str] = []

        # 隐式资源冲突边：读-读零冲突；写-读/读-写/写-写及 exclusive 严格保序（硬依赖）。
        for rkey in rkeys:
            if is_readonly:
                writer = last_writer.get(rkey)
                if writer and writer not in hard_deps:
                    hard_deps.append(writer)
                active_readers.setdefault(rkey, []).append(cid)
            else:
                readers = active_readers.get(rkey)
                if readers:
                    for rid in readers:
                        if rid not in hard_deps:
                            hard_deps.append(rid)
                    active_readers[rkey] = []
                else:
                    writer = last_writer.get(rkey)
                    if writer and writer not in hard_deps:
                        hard_deps.append(writer)
                last_writer[rkey] = cid

        # 纯序列化边：共享 serialization_keys 按源序排队，前驱失败不级联取消后继。
        for skey in skeys:
            holder = last_ser_holder.get(skey)
            if holder and holder not in hard_deps and holder not in soft_ordered:
                soft_ordered.append(holder)
            last_ser_holder[skey] = cid

        # 审批独占屏障：审批节点执行期间禁止与任何其他只读工具重叠，但不级联取消无关只读节点。
        if is_approval:
            for pid in nodes_since_barrier:
                if pid not in hard_deps and pid not in soft_ordered:
                    soft_ordered.append(pid)
            last_approval_barrier = cid
            nodes_since_barrier.clear()
        else:
            if last_approval_barrier and last_approval_barrier not in hard_deps and last_approval_barrier not in soft_ordered:
                soft_ordered.append(last_approval_barrier)
            nodes_since_barrier.append(cid)

        specs.append(
            ToolCallSpec(
                index=idx,
                call_id=cid,
                name=tool_name,
                args=args_copy,
                depends_on=tuple(hard_deps),
                dep_policy=dep_policy,
                resource_keys=rkeys,
                serialization_keys=skeys,
                ordered_after=tuple(soft_ordered),
            )
        )

    _validate_and_compute_waves(specs, {s.call_id: s.ordered_after for s in specs})
    return specs


def _merge_serialization_edges(ordered_specs: Sequence[ToolCallSpec]) -> dict[str, tuple[str, ...]]:
    """合并显式 ordered_after 与手动构造 ToolCallSpec 时的 serialization_keys 排队链。"""
    merged: dict[str, tuple[str, ...]] = {}
    last_ser_holder: dict[str, str] = {}
    for spec in ordered_specs:
        hard_set = set(spec.depends_on)
        soft: list[str] = [pid for pid in spec.ordered_after if pid not in hard_set]
        for skey in spec.serialization_keys:
            holder = last_ser_holder.get(skey)
            if holder and holder != spec.call_id and holder not in hard_set and holder not in soft:
                soft.append(holder)
            last_ser_holder[skey] = spec.call_id
        merged[spec.call_id] = tuple(dict.fromkeys(soft))
    return merged


def _make_cancelled_result(spec: ToolCallSpec, *, cancelled_by: str, error: str) -> ToolDagResult:
    return ToolDagResult(
        index=spec.index,
        call_id=spec.call_id,
        name=spec.name,
        state=NodeState.CANCELLED,
        ok=False,
        payload=None,
        error=error,
        duration_ms=0.0,
        cancelled_by=cancelled_by,
    )


def _invoke_runner(
    spec: ToolCallSpec,
    runner_fn: Callable[[ToolCallSpec], Any],
    stop_ev: threading.Event | None,
) -> ToolDagResult:
    if stop_ev is not None and stop_ev.is_set():
        return _make_cancelled_result(spec, cancelled_by="stop_event", error="已收到停止信号，取消执行")

    t0 = time.perf_counter()
    try:
        raw = runner_fn(spec)
    except Exception as exc:
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 3)
        msg = f"{type(exc).__name__}: {exc}" if str(exc) else type(exc).__name__
        return ToolDagResult(
            index=spec.index,
            call_id=spec.call_id,
            name=spec.name,
            state=NodeState.FAILED,
            ok=False,
            payload=None,
            error=msg,
            duration_ms=elapsed_ms,
        )

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 3)
    if isinstance(raw, tuple) and len(raw) == 2:
        ok_flag, payload = bool(raw[0]), raw[1]
    else:
        ok_flag, payload = True, raw

    if ok_flag:
        return ToolDagResult(
            index=spec.index,
            call_id=spec.call_id,
            name=spec.name,
            state=NodeState.SUCCEEDED,
            ok=True,
            payload=payload,
            error="",
            duration_ms=elapsed_ms,
        )

    err_text = ""
    if isinstance(payload, str):
        err_text = payload
    elif isinstance(payload, dict):
        err_text = str(payload.get("error") or payload.get("message") or "")
    elif payload is not None:
        err_text = str(payload)

    return ToolDagResult(
        index=spec.index,
        call_id=spec.call_id,
        name=spec.name,
        state=NodeState.FAILED,
        ok=False,
        payload=payload,
        error=err_text,
        duration_ms=elapsed_ms,
    )


class ToolDagExecutor:
    """同步多线程 DAG 工具调度器。"""

    def __init__(self, *, max_workers: int = 4) -> None:
        self.max_workers = max(1, int(max_workers or 1))

    @staticmethod
    def _propagate_cancellations(
        ordered_specs: Sequence[ToolCallSpec],
        states: dict[str, NodeState],
        results: dict[str, ToolDagResult],
        on_node_finish: Callable[[ToolDagResult], Any] | None,
    ) -> None:
        """按硬依赖（depends_on）不动点传播 ALL_SUCCEEDED 级联取消，忽略纯序列化边。"""
        changed = True
        while changed:
            changed = False
            for spec in ordered_specs:
                cid = spec.call_id
                if states[cid] is not NodeState.QUEUED:
                    continue
                if spec.dep_policy is not DependencyPolicy.ALL_SUCCEEDED:
                    continue
                bad_parent = ""
                for pid in spec.depends_on:
                    if states[pid] in (NodeState.FAILED, NodeState.CANCELLED):
                        bad_parent = pid
                        break
                if not bad_parent:
                    continue
                root_cause = results[bad_parent].cancelled_by or bad_parent
                states[cid] = NodeState.CANCELLED
                res = _make_cancelled_result(
                    spec,
                    cancelled_by=root_cause,
                    error=f"前置依赖 {bad_parent} 未成功，已级联取消",
                )
                results[cid] = res
                if on_node_finish is not None:
                    on_node_finish(res)
                changed = True

    @staticmethod
    def _cancel_all_queued(
        ordered_specs: Sequence[ToolCallSpec],
        states: dict[str, NodeState],
        results: dict[str, ToolDagResult],
        on_node_finish: Callable[[ToolDagResult], Any] | None,
        *,
        cancelled_by: str,
        error: str,
    ) -> None:
        for spec in ordered_specs:
            cid = spec.call_id
            if states[cid] is not NodeState.QUEUED:
                continue
            states[cid] = NodeState.CANCELLED
            res = _make_cancelled_result(spec, cancelled_by=cancelled_by, error=error)
            results[cid] = res
            if on_node_finish is not None:
                on_node_finish(res)

    @staticmethod
    def _is_ready(
        spec: ToolCallSpec,
        states: dict[str, NodeState],
        effective_ordered: dict[str, tuple[str, ...]],
    ) -> bool:
        if states[spec.call_id] is not NodeState.QUEUED:
            return False
        for pid in spec.depends_on:
            pstate = states[pid]
            if pstate not in _TERMINAL_STATES:
                return False
            if spec.dep_policy is DependencyPolicy.ALL_SUCCEEDED and pstate is not NodeState.SUCCEEDED:
                return False
        for pid in effective_ordered[spec.call_id]:
            if states[pid] not in _TERMINAL_STATES:
                return False
        return True

    def _execute_serial(
        self,
        ordered_specs: Sequence[ToolCallSpec],
        waves: dict[str, int],
        runner_fn: Callable[[ToolCallSpec], Any],
        stop_ev: threading.Event | None,
        on_node_start: Callable[[ToolCallSpec], Any] | None,
        on_node_finish: Callable[[ToolDagResult], Any] | None,
    ) -> list[ToolDagResult]:
        states: dict[str, NodeState] = {s.call_id: NodeState.QUEUED for s in ordered_specs}
        results: dict[str, ToolDagResult] = {}
        topo_specs = sorted(ordered_specs, key=lambda s: (waves[s.call_id], s.index))

        for spec in topo_specs:
            if stop_ev is not None and stop_ev.is_set():
                self._cancel_all_queued(
                    ordered_specs,
                    states,
                    results,
                    on_node_finish,
                    cancelled_by="stop_event",
                    error="已收到停止信号，取消执行",
                )
                break
            self._propagate_cancellations(ordered_specs, states, results, on_node_finish)
            if states[spec.call_id] is not NodeState.QUEUED:
                continue

            states[spec.call_id] = NodeState.RUNNING
            if on_node_start is not None:
                on_node_start(spec)

            res = _invoke_runner(spec, runner_fn, stop_ev)
            states[spec.call_id] = res.state
            results[spec.call_id] = res
            if on_node_finish is not None:
                on_node_finish(res)

            if stop_ev is None or not stop_ev.is_set():
                self._propagate_cancellations(ordered_specs, states, results, on_node_finish)

        return [results[s.call_id] for s in ordered_specs]

    def _execute_concurrent(
        self,
        ordered_specs: Sequence[ToolCallSpec],
        effective_ordered: dict[str, tuple[str, ...]],
        runner_fn: Callable[[ToolCallSpec], Any],
        stop_ev: threading.Event | None,
        on_node_start: Callable[[ToolCallSpec], Any] | None,
        on_node_finish: Callable[[ToolDagResult], Any] | None,
    ) -> list[ToolDagResult]:
        states: dict[str, NodeState] = {s.call_id: NodeState.QUEUED for s in ordered_specs}
        results: dict[str, ToolDagResult] = {}
        in_flight: dict[concurrent.futures.Future[ToolDagResult], ToolCallSpec] = {}
        pool_workers = min(self.max_workers, len(ordered_specs))

        with concurrent.futures.ThreadPoolExecutor(
            max_workers=pool_workers,
            thread_name_prefix="tool-dag",
        ) as pool:
            while True:
                if stop_ev is not None and stop_ev.is_set():
                    self._cancel_all_queued(
                        ordered_specs,
                        states,
                        results,
                        on_node_finish,
                        cancelled_by="stop_event",
                        error="已收到停止信号，取消执行",
                    )
                else:
                    self._propagate_cancellations(ordered_specs, states, results, on_node_finish)
                    # 按可用槽位派发就绪节点，避免把未开始节点塞进线程池队列导致 stop_ev 无法及时取消。
                    slots = pool_workers - len(in_flight)
                    if slots > 0:
                        for spec in ordered_specs:
                            if slots <= 0:
                                break
                            if stop_ev is not None and stop_ev.is_set():
                                self._cancel_all_queued(
                                    ordered_specs,
                                    states,
                                    results,
                                    on_node_finish,
                                    cancelled_by="stop_event",
                                    error="已收到停止信号，取消执行",
                                )
                                break
                            if not self._is_ready(spec, states, effective_ordered):
                                continue
                            states[spec.call_id] = NodeState.RUNNING
                            if on_node_start is not None:
                                on_node_start(spec)
                            fut = pool.submit(_invoke_runner, spec, runner_fn, stop_ev)
                            in_flight[fut] = spec
                            slots -= 1

                if not in_flight:
                    has_queued = any(st is NodeState.QUEUED for st in states.values())
                    if not has_queued:
                        break
                    # 防御兜底：仅在所有剩余节点均无法就绪的异常情形下安全收敛，避免死循环。
                    self._cancel_all_queued(
                        ordered_specs,
                        states,
                        results,
                        on_node_finish,
                        cancelled_by="scheduler",
                        error="依赖未满足，已取消未就绪节点",
                    )
                    break

                has_queued = any(st is NodeState.QUEUED for st in states.values())
                wait_timeout = 0.05 if (stop_ev is not None and has_queued) else None
                done, _ = concurrent.futures.wait(
                    tuple(in_flight.keys()),
                    timeout=wait_timeout,
                    return_when=concurrent.futures.FIRST_COMPLETED,
                )
                for fut in done:
                    spec = in_flight.pop(fut)
                    try:
                        res = fut.result()
                    except Exception as exc:
                        msg = f"{type(exc).__name__}: {exc}" if str(exc) else type(exc).__name__
                        res = ToolDagResult(
                            index=spec.index,
                            call_id=spec.call_id,
                            name=spec.name,
                            state=NodeState.FAILED,
                            ok=False,
                            payload=None,
                            error=msg,
                            duration_ms=0.0,
                        )
                    states[spec.call_id] = res.state
                    results[spec.call_id] = res
                    if on_node_finish is not None:
                        on_node_finish(res)

        return [results[s.call_id] for s in ordered_specs]

    def execute(
        self,
        specs: Sequence[ToolCallSpec],
        runner_fn: Callable[[ToolCallSpec], Any],
        *,
        stop_ev: threading.Event | None = None,
        on_node_start: Callable[[ToolCallSpec], Any] | None = None,
        on_node_finish: Callable[[ToolDagResult], Any] | None = None,
    ) -> list[ToolDagResult]:
        """按 DAG 依赖关系执行全部工具调用，并严格按原始 index 顺序返回结果。"""
        spec_list = list(specs)
        if not spec_list:
            return []

        ordered_specs = sorted(spec_list, key=lambda s: s.index)
        effective_ordered = _merge_serialization_edges(ordered_specs)
        waves = _validate_and_compute_waves(ordered_specs, effective_ordered)

        if stop_ev is not None and stop_ev.is_set():
            cancelled: list[ToolDagResult] = []
            for spec in ordered_specs:
                res = _make_cancelled_result(spec, cancelled_by="stop_event", error="已收到停止信号，取消执行")
                cancelled.append(res)
                if on_node_finish is not None:
                    on_node_finish(res)
            return cancelled

        is_serial = (
            len(ordered_specs) == 1
            or self.max_workers == 1
            or len(set(waves.values())) == len(ordered_specs)
        )
        if is_serial:
            return self._execute_serial(
                ordered_specs,
                waves,
                runner_fn,
                stop_ev,
                on_node_start,
                on_node_finish,
            )

        return self._execute_concurrent(
            ordered_specs,
            effective_ordered,
            runner_fn,
            stop_ev,
            on_node_start,
            on_node_finish,
        )
