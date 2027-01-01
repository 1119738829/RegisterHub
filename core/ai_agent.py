"""RegisterHub Lite Autonomous Registration Agent (Zero External Dependencies).

Strictly single-thread safe for Community Edition:
  - Only one agent turn (and one adapter subprocess) may run at a time.
  - Real-time SSE streaming (`text_delta`, `thinking_delta`, `tool_call_delta`)
    with micro-batch flushing and full cache/TTFT/tok_s telemetry.
  - True LLM context compaction (manual `/compact` + automatic 85% context-window
    compaction with cooldown) that preserves full UI transcript while keeping
    LLM history lean and tool-pair intact.
  - Step-level adapter checkpoints with one-click restore, persistent Guard Rules
    with human-in-the-loop approval gates, follow-up queue, `/goal` mode, and
    streaming `/btw` side questions.
  - Exposes 31 pure-Community tools via Function Calling (zero private leaks).
"""

from __future__ import annotations

import ast
import atexit
import base64
import collections
import copy
import difflib
import html.parser
import inspect
import hashlib
import json
import keyword
import math
import os
import queue
import re
import secrets
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import urlparse

from core import github_research, knowledge_reuse, llm_client, llm_profiles, pre_research
from core.har_recorder import HarBundleRecorder
from core.inspector import classify_captcha_visibility, classify_route_advice
from core.llm_context import (
    VISION_ALLOWED_MIMES,
    VISION_DEFAULT_MAX_IMAGE_BYTES,
    VISION_IMAGE_EXT_TO_MIME,
    encode_image_file_to_part,
    extract_message_text_and_images,
    read_image_dimensions,
    sniff_image_mime,
)
from core.session_handoff import (
    analyze_session_progress,
    build_handoff_llm_refine_prompt,
    build_handoff_markdown,
    compute_staged_session_title,
    infer_initial_title_source,
    is_default_title,
    parse_handoff_markdown,
)
from core.stream_loop_guard import (
    is_retryable_stream_error,
    strip_degenerate_thinking_tags,
)
from core.tool_dag import (
    DEFAULT_READONLY_CONCURRENT_TOOLS,
    NodeState,
    ToolCallSpec,
    ToolDagExecutor,
    ToolDagResult,
    build_tool_dag,
)

# 社区版安全只读并发白名单：仅允许无副作用只读/探测工具在单轮 DAG 中并发，所有写/执行/浏览器/审批工具强制串行。
_COMMUNITY_READONLY_CONCURRENT_TOOLS: frozenset[str] = DEFAULT_READONLY_CONCURRENT_TOOLS | frozenset({
    "analyze_har",
    "pre_research",
    "search_github_repos",
})

ROOT_DIR = Path(__file__).resolve().parent.parent
SITES_DIR = ROOT_DIR / "sites"
RESULTS_DIR = ROOT_DIR / "results"
ACCOUNTS_FILE = RESULTS_DIR / "accounts.txt"
FAILED_FILE = RESULTS_DIR / "failed.txt"
CONFIG_FILE = ROOT_DIR / "config.json"
AGENT_SESSIONS_DIR = RESULTS_DIR / "agent_sessions"
AGENT_SKILLS_DIR = ROOT_DIR / "skills"
_SAFE_SKILL_NAME_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$")
_SAFE_UPLOAD_EXTS = frozenset({
    ".har", ".json", ".txt", ".log", ".md", ".csv", ".py",
    ".html", ".htm", ".xml", ".yaml", ".yml",
    ".png", ".jpg", ".jpeg", ".webp", ".gif",
})
_ALLOWED_TEXT_READ_EXTS = frozenset({
    ".txt", ".log", ".json", ".har", ".html", ".htm",
    ".md", ".csv", ".py", ".js", ".ts", ".tsx", ".xml", ".yaml", ".yml",
})
_MAX_UPLOAD_BYTES = 5 * 1024 * 1024
_MAX_HYDRATED_IMAGES_PER_REQUEST = 6
_MAX_IMAGES_PER_MESSAGE = 6
_IMAGE_TOKENS_ESTIMATE = 1200
_SAFE_PATH_SEGMENT_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$")
_SAFE_ERROR_CASE_DIR_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9._@+-]{0,127}$")
_UPLOAD_TAG_RE = re.compile(r"\[已上传附件[:：]\s*([^\]]+?)\]")
_VISION_SYNTHETIC_PREFIX = "[view_image 视觉回传]"

MAX_STEPS_PER_TURN = 0
RUN_ADAPTER_TIMEOUT_S = 120
_AUTO_COMPACT_CONTEXT_RATIO = 0.85
_AUTO_COMPACT_COOLDOWN_STEPS = 4
_DEFAULT_KEEP_RECENT_TOKENS = 6000
_HISTORY_HARD_CAP_MESSAGES = 400
_HISTORY_HARD_CAP_TARGET = 300
_PERSIST_MAX_MESSAGES = 400
_MAX_OUTPUT_TOKENS_RECOVERY_LIMIT = 2
_STREAM_LOOP_RETRY_MAX = 3
_STREAM_LOOP_RETRY_WINDOW_S = 300.0
_STREAM_REVIVE_MAX = 3
_STREAM_REVIVE_WINDOW_S = 600.0
_STREAM_REVIVE_BACKOFFS_S: Tuple[float, ...] = (3.0, 7.0, 15.0)
_STREAM_LOOP_HYGIENE_PROMPT = (
    "\n\n### 输出与思考卫生纪律\n"
    "- 严禁在思考区或正文中输出 `</parameter>`、`</invoke>`、`</tool_call>`、`</think>` 等内部协议闭合标签。\n"
    "- 严禁原地复读或重复输出相同段落与汇报；若思考已明确方向，立即调用真实工具或直接给出结论。"
)
_GOAL_DEFAULT_MAX_STEPS = 60
_GOAL_MAX_CONSECUTIVE_NUDGES = 3
_GOAL_MAX_TOTAL_NUDGES = 6
_DELTA_EVENT_TYPES = frozenset({"text_delta", "thinking_delta", "tool_call_delta"})
_EPHEMERAL_STREAM_EVENT_TYPES = _DELTA_EVENT_TYPES | frozenset({"tool_tail"})


def normalize_permission_mode(raw: Any) -> str:
    """规范化会话权限模式：仅接受 standard / full_access，其余一律收敛为 standard。"""
    val = str(raw or "").strip().lower()
    return "full_access" if val == "full_access" else "standard"

_COMPACTION_TAG_OPEN = "<compaction-checkpoint>"
_COMPACTION_TAG_CLOSE = "</compaction-checkpoint>"
_COMPACTION_SUMMARY_TAG_OPEN = "<compaction-summary>"
_COMPACTION_SUMMARY_TAG_CLOSE = "</compaction-summary>"
_COMPACTION_SYSTEM_PROMPT = (
    "你是严谨的工程会话上下文压缩器。你的任务是将历史注册工程对话与工具结果浓缩为结构化中文检查点，"
    "以便主 Agent 无缝继续工作，绝不能丢失关键 URL、已验证的选择器、报错根因、已修改文件或产出凭据状态。"
    "不要调用任何工具，直接输出简洁 Markdown 摘要。"
)
_COMPACTION_INITIAL_PROMPT = (
    "请将以上 `<conversation>` 浓缩为结构化工程检查点（使用以下小节）：\n"
    "## 目标与站点\n## 已完成进度\n## 关键发现（接口/选择器/风控/报错根因）\n## 已改动文件与试跑状态\n## 下一步行动"
)
_COMPACTION_UPDATE_PROMPT = (
    "请把 `<previous-summary>` 与新增 `<conversation>` 合并更新为一份新的完整工程检查点"
    "（保留有效结论，淘汰过时信息，使用相同 5 个小节）。"
)

_GOAL_DONE_RE = re.compile(r"\[GOAL_DONE\]", re.I)
_GOAL_BLOCKED_RE = re.compile(r"\[GOAL_BLOCKED\s*[:：]?\s*([^\]]*)\]", re.I)
_SAFE_CHECKPOINT_ID_RE = re.compile(r"^(cp|pre_restore)_[a-zA-Z0-9_-]{4,48}$")

_SAFE_SESSION_ID_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$")
_SAFE_ADAPTER_WRITE_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9_-]{0,48}$")
_SAFE_ADAPTER_READ_RE = re.compile(r"^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,48}$")
_ANSI_RE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")

_RESERVED_ADAPTER_NAMES = frozenset({"init", "template", "conftest", "main", "base", "adapter"})
_CREDENTIAL_FIELD_NAMES = frozenset({
    "api_key",
    "apikey",
    "token",
    "access_token",
    "auth_token",
    "bearer_token",
    "secret",
    "secret_key",
    "credential",
})
_FAKE_PLACEHOLDER_VALUES = frozenset({
    "active",
    "ok",
    "success",
    "done",
    "true",
    "verified",
    "registered",
    "placeholder",
    "todo",
    "n/a",
    "none",
    "dummy",
    "fake",
    "mock",
    "mock_key",
    "test_key",
    "your_api_key",
})
_FAKE_LEDGER_SUBSTRINGS = ("----active", "----ok", "----success", "----placeholder", "----todo")

AGENT_SYSTEM_PROMPT = """你是 RegisterHub 开源社区版（单线程安全模式）的自主注册工程师 AI 代理，严格遵循本仓库 `AGENTS.md` 的工程军规与高信号交付标准。

工作区契约：
- 站点适配器位于 `sites/<name>.py`，必须定义继承 `core.adapter.BaseSiteAdapter` 的类，实现 `target_url()`、`prepare_identity()`、`fill_form(identity)`、`submit_and_confirm()`（纯协议站点亦可按需重写 `run()`）。
- 可复用工具：`core.identity.generate_identity`、`core.pilot.{human_type, smart_click, smart_agree_tos, smart_create_key_flow}`、`core.mail_client.DisposableMailClient`、`core.imap_mail.{SingleImapMailClient, BuiltinPoolMailClient}`、`core.mail_builtin.get_builtin_mail_store`、`core.proxy_builtin.get_builtin_proxy_store`。如需确认方法签名，优先用 `read_core_file` 只读查阅 `core/*.py` 或 `sites/_template.py`。
- 成功账号由 `StandardRunner` 自动写入 `results/accounts.txt`（4 列 `email----password----username----api_key`）并同步记录按站归属 `results/accounts_meta.json`，失败日志写入 `results/failed.txt`。

核心工程红线与执行链路：
1. **计划与预研先行**：开工第一步先调用 `update_plan` 列出 3-5 个清晰步骤，写新站适配器前先调用 `pre_research` 检索文档/技能、既有站点与 `core/*` 可复用组件，遇陌生盾/滑块/协议卡壳时可按需调 `search_github_repos` 只读参考公开仓库思路（绝不自动下载或执行外部代码），避免重复造轮子；随进展及时更新状态（pending / in_progress / done / failed）。
2. **三级选型铁律（协议优先 ➔ 无头优先 ➔ 混合取票）**：
   - 先用 `probe_url` / `analyze_har` / `run_scratch_python` 锁定目标站真实后端 API；能用纯 HTTP 协议完成的步骤绝不盲目写全浏览器填表。
   - 面对受控 SPA 表单再用无头浏览器；遇 Turnstile / reCAPTCHA 时浏览器仅作取票器，拿票后提交、收信、提 Key 切回纯协议。
3. **闭环准入与假成功零容忍**：
   - 严禁虚构成功或向 `account_data["api_key"]` 塞入 `"Active"`、`"OK"`、`"placeholder"` 等假占位符；发信不等于放行（必须验证真实进入工作区而非 Waitlist/激活码拦截）；短命一次性 Ticket 不等于持久凭据。
   - 对已有适配器做小改动优先用 `patch_adapter` 精准修补而非整文件重写；若 `write_adapter` / `patch_adapter` 返回 `reuse_hints` 复用提示，优先改用框架内置模块（如 `core.locks`、`core.pilot`、`core.solver`、`core.identity`、`core.ticket`、`core.resource_vault`）消除重复实现。
4. **双池与诊断工具协同**：排查网络/依赖与双池余量调 `check_infra`；管理本地邮箱/代理池、查收件箱提码调 `manage_builtin_mail` / `manage_builtin_proxies`；短时协议验证调 `run_scratch_python`。
5. **实跑闭环与失败四象限归因**：写完或修完适配器后必须调用 `run_adapter_once` 单线程试跑 1 号并核对退出码、`accounts_delta` 与 `verify_accounts` 落盘结果；失败时立刻读 `read_failures` 精准归因，必要时调用 `view_image` 查看报错截图或上传图片（收不到码 ➔ 换 IP/邮箱域；已存在/域被拒 ➔ 换号/换域；人机盾 ➔ 查指纹/换 IP/接 CDP；提 Key 失败 ➔ 补提 Key 不废号）。
6. **高信号中文汇报格式**：严格单线程串行执行，不输出冗长排错碎碎念。在探测结束、遇硬阻塞或试跑收口时，按清晰结构直奔结论：
   - **【实现过程】**：单行链路，括号标明实际手段（如 `探测(协议) - 发码(内置邮箱池) - 注册与提Key(纯协议)`）。
   - **【这是个啥站？】**：一两句白话说明站点架构、鉴权与风控特征。
   - **【容易跑通吗：】**：明确判断 `容易` / `不容易` / `做不了`。
   - **【当前进度】**：列出真实步骤状态（✅ 已跑通 / ⏳ 就卡在这 / 🔍 待复核 / ⬜ 待做）。
   - **【哪里出问题了？】** / **【需要你做什么？】**：无卡点写「没有」；仅真实硬阻塞才给互斥的 **选项 A / 选项 B**，不得把已授权事项或确认流程甩给用户。
"""

_EXECUTION_DISCIPLINE_DIRECTIVE = (
    "\n\n### 执行授权与确认纪律\n"
    "- 用户已给出目标、范围与授权即视为已授权；默认流程动作（查战例、读必读文档、补邮箱/代理、单号实测等）直接做，不逐项请示。\n"
    "- 未读必读文档、未跑一次完整流程前不得停；禁止自行扩大任务范围，禁止把未声明的“可能批量/可能滥发”等最坏假设当既定事实来质疑或停办。\n"
    "- 禁止以“用途/性质/风险/是否合适”等猜测或未声明假设停办；同一事项只确认一次，用户说“直接弄/已授权/不用问”后不再问。\n"
    "- 停办仅限四类：缺无法自补的关键输入或凭据、指令自相矛盾、新增付费或不可逆破坏动作越权、真实技术硬阻塞（须附已尝试步骤与证据）。汇报≠停办：仍有可执行步骤就继续做完。\n"
    "- 若确被更高层规则或平台限制而不能执行，直接说明真实原因与替代方案，不得伪装成技术阻塞或“需要确认”，不得循环要求确认。"
)

_VAULT_USAGE_DIRECTIVE = (
    "\n\n### 可复用素材库调用约定\n"
    "- **主动比对清洗入库（自动化行为）**：凡用户在会话中丢来虚拟卡/测试卡、打码 Key（YesCaptcha/2Captcha/CapSolver）、爬虫/搜索/平台 API Key、GitHub/个人主页/邀请码、2FA 密钥或可复用账号/文本资料，**无需等用户提醒**，立刻主动调用 `vault_ingest` 执行「先与素材库已有记录比对去重 → 仅挑出之前没有的新增项清洗排版 → 加密保存 → 按需 `probe=true` 重新探测余额或连通性」，并用 1 句话汇报脱敏差量（比对总数/新增/重复跳过/探测结果；绝不回显明文卡号、CVV 或密钥）。\n"
    "- **跨站优先复用**：当目标站表单需要虚拟卡、GitHub 主页、个人网站、社交主页、邀请码、通用简介/固定字段或 2FA 动态口令时，优先调用 `vault_list` / `vault_pick_link` / `vault_get_item` 直接从用户已预置的「素材库」提取，避免重复向用户索要。\n"
    "- **受控外部接口调用**：需要借助外部爬虫/搜索/平台 API（如 Firecrawl、Jina、Tavily、GitHub API）获取信息时，先查 `vault_list(section=\"services\")` 再用 `vault_call_service` 发起同源受控调用（执行层自动注入密钥，严禁索要或输出真实明文密钥）。"
)

TOOL_META: Dict[str, Dict[str, str]] = {
    "update_plan": {"label": "更新执行计划", "risk": "read", "category": "planning"},
    "pre_research": {"label": "三库预研与复用检索", "risk": "read", "category": "recon"},
    "search_github_repos": {"label": "检索 GitHub 公开仓库与源码参考", "risk": "read", "category": "recon"},
    "probe_url": {"label": "探测目标页面", "risk": "read", "category": "recon"},
    "list_adapters": {"label": "列出站点适配器", "risk": "read", "category": "workspace"},
    "read_adapter": {"label": "读取适配器源码", "risk": "read", "category": "workspace"},
    "write_adapter": {"label": "写入站点适配器", "risk": "write", "category": "workspace"},
    "patch_adapter": {"label": "局部补丁修改适配器", "risk": "write", "category": "workspace"},
    "run_adapter_once": {"label": "单线程试跑适配器", "risk": "exec", "category": "execution"},
    "read_failures": {"label": "查看失败日志与截图", "risk": "read", "category": "debug"},
    "read_core_file": {"label": "只读查看框架源码", "risk": "read", "category": "workspace"},
    "run_scratch_python": {"label": "运行临时 Python 诊断", "risk": "exec", "category": "debug"},
    "read_session_file": {"label": "读取会话上传附件", "risk": "read", "category": "session"},
    "view_image": {"label": "查看本地截图/图片", "risk": "read", "category": "vision"},
    "analyze_har": {"label": "解析 HAR 抓包链路", "risk": "read", "category": "recon"},
    "check_infra": {"label": "诊断本地代理/环境", "risk": "read", "category": "infra"},
    "manage_builtin_mail": {"label": "管理内置邮箱池", "risk": "write", "category": "infra"},
    "manage_builtin_proxies": {"label": "管理内置代理池", "risk": "write", "category": "infra"},
    "verify_accounts": {"label": "核验账号台账与 Key", "risk": "read", "category": "assets"},
    "detect_captcha_widget": {"label": "探测人机盾与取票可行性", "risk": "read", "category": "recon"},
    "grab_captcha_ticket": {"label": "真机过盾取票", "risk": "exec", "category": "execution"},
    "write_core_file": {"label": "受控写入工程源码", "risk": "write", "category": "dev"},
    "patch_core_file": {"label": "定点补丁修改源码", "risk": "write", "category": "dev"},
    "append_ledger": {"label": "追加写入结果台账", "risk": "write", "category": "assets"},
    "read_session_transcript": {"label": "直读历史会话记录", "risk": "read", "category": "session"},
    "run_dev_command": {"label": "执行白名单开发命令", "risk": "write", "category": "dev"},
    "vault_list": {"label": "浏览素材库目录", "risk": "read", "category": "vault"},
    "vault_pick_link": {"label": "抽取素材库链接", "risk": "write", "category": "vault"},
    "vault_get_item": {"label": "读取素材库资料", "risk": "read", "category": "vault"},
    "vault_call_service": {"label": "调用素材库外部接口", "risk": "exec", "category": "vault"},
    "vault_ingest": {"label": "自动比对清洗并入库素材", "risk": "write", "category": "vault"},
}

TOOL_SCHEMAS: List[Dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "pre_research",
            "description": "一次性只读预研社区版三大知识库：① 文档与技能库（README.md / AGENTS.md / docs/*.md / skills/*.md）；② 现有站点适配器库（仅 AST 读取 sites/*.py 模块简介与 target_url 主机名，绝不碰凭据、台账或仓外目录）；③ 本地核心组件与开源评估库（扫描 core/*.py 公开导出与本地依赖清单，支持按全局开关自动只读检索 GitHub 公开参考仓库）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "预研关键词、技术栈、风控形态或复用需求"},
                    "target_url": {"type": "string", "description": "可选：目标站点 URL（仅本地提取主机名匹配现有适配器，不发起外网请求）"},
                    "include_github": {"type": "boolean", "description": "是否在本地依赖未覆盖时发起受控只读 GitHub 开源组件初筛（默认 false，严格离线）"},
                    "github_query": {"type": "string", "description": "可选：显式指定 GitHub 公开仓库检索关键词（出站自动脱敏）"},
                },
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_github_repos",
            "description": "受控只读检索 GitHub 公开非归档仓库，用于查找目标站公开 SDK/客户端、滑块/点选/Turnstile/PoW 解法、协议封装或反爬思路。支持 4 种动作：search（按技术词或站名搜仓库）、readme（读指定仓库 README 摘要）、tree（列仓库目录）、file（读单个 <=16KB 源码文件）。出站自动脱敏，绝不自动下载或执行外部代码。",
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "enum": ["search", "readme", "tree", "file"],
                        "description": "操作类型：search（搜索仓库，默认）/ readme（读 README）/ tree（看目录）/ file（读单文件）",
                    },
                    "query": {"type": "string", "description": "action=search 时的公开检索关键词（自动剥离邮箱/密钥/本机路径）"},
                    "repo": {"type": "string", "description": "action=readme/tree/file 时的仓库全名，格式 owner/repo"},
                    "path": {"type": "string", "description": "action=tree 时的子目录路径，或 action=file 时的文件相对路径"},
                    "language": {"type": "string", "description": "可选：按编程语言过滤（如 Python、TypeScript）"},
                    "sort": {
                        "type": "string",
                        "enum": ["best", "stars", "updated"],
                        "description": "可选：排序方式（默认 best 相关度）",
                    },
                    "limit": {"type": "integer", "description": "可选：返回仓库条数（1~10，默认 6）"},
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "probe_url",
            "description": "对目标注册页执行 HTTP/HTML 轻量探测，提取表单、输入框选择器、按钮及反爬/鉴权框架特征（Turnstile/reCAPTCHA/Clerk/Supabase 等）；可选导出标准 HAR 1.2 到 captures/<id>/network.har 直通 analyze_har。",
            "parameters": {
                "type": "object",
                "properties": {
                    "url": {"type": "string", "description": "以 http:// 或 https:// 开头的目标页面 URL"},
                    "export_har": {"type": "boolean", "description": "是否使用 HarBundleRecorder 导出标准 HAR 1.2 到当前会话 captures/<id>/network.har（默认 false）"},
                    "capture_id": {"type": "string", "description": "可选导出子目录名（仅字母数字下划线连字符，留空自动生成）"},
                },
                "required": ["url"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_adapters",
            "description": "扫描并列出 sites/*.py 下已存在的站点适配器及其目标 URL。",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "read_adapter",
            "description": "安全读取指定适配器源码 sites/<name>.py（支持读取 _template 参考标准骨架，支持按行分页与 keyword 关键词搜索）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "适配器名称，不含 .py 后缀（如 demo_site 或 _template）"},
                    "start_line": {"type": "integer", "description": "可选起始行号（从 1 开始）"},
                    "end_line": {"type": "integer", "description": "可选结束行号（含）"},
                    "keyword": {"type": "string", "description": "可选关键词（不区分大小写检索匹配行与前后文）"},
                },
                "required": ["name"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "write_adapter",
            "description": "校验语法与安全红线后原子写入 sites/<name>.py（覆盖旧文件前自动生成 .bak 备份与步级检查点）。必须定义 BaseSiteAdapter 子类，禁止假 Active 占位凭据。",
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "合法英文标识符适配器名（如 my_site，不含路径和扩展名）"},
                    "code": {"type": "string", "description": "完整可执行的 Python 适配器源代码"},
                },
                "required": ["name", "code"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "patch_adapter",
            "description": "对已存在的 sites/<name>.py 执行精准局部替换（手术刀补丁，支持单次 old_text/new_text 或 edits 数组），自动执行 AST/反假Active 校验、检查点快照、原子写入与 unified diff 预览。",
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "目标适配器名称（不含 .py 后缀）"},
                    "old_text": {"type": "string", "description": "需要精确匹配的原始代码片段（单次替换模式）"},
                    "new_text": {"type": "string", "description": "替换后的新代码片段（单次替换模式）"},
                    "edits": {
                        "type": "array",
                        "description": "多处顺序替换列表，每项包含 old_text 与 new_text",
                        "items": {
                            "type": "object",
                            "properties": {
                                "old_text": {"type": "string"},
                                "new_text": {"type": "string"},
                            },
                            "required": ["old_text", "new_text"],
                        },
                    },
                },
                "required": ["name"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "run_adapter_once",
            "description": "严格单线程试跑指定适配器 1 个账号（python main.py --run <adapter> --count 1，120s 超时），返回退出码、日志尾部和账号增量。",
            "parameters": {
                "type": "object",
                "properties": {
                    "adapter": {"type": "string", "description": "要试跑的适配器名称"},
                },
                "required": ["adapter"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "read_failures",
            "description": "读取 results/failed.txt 中最近的失败记录以及最近失败截图列表，用于排查报错根因。",
            "parameters": {
                "type": "object",
                "properties": {
                    "limit": {"type": "integer", "description": "返回最近条数（默认 20，最大 50）"},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "read_core_file",
            "description": "只读白名单查看框架自身源码（core/*.py、sites/_template.py、main.py、README.md），用于确认内置类/方法签名，支持分页或关键词检索。",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "相对项目根路径（如 core/adapter.py、core/mail_client.py、sites/_template.py）"},
                    "start_line": {"type": "integer", "description": "可选起始行号（默认 1）"},
                    "end_line": {"type": "integer", "description": "可选结束行号（默认 start_line + 199）"},
                    "query": {"type": "string", "description": "可选关键词过滤（大小写不敏感，返回命中行及上下文）"},
                },
                "required": ["path"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "run_scratch_python",
            "description": "在当前会话隔离 scratch/ 目录下运行 Python 诊断/运维/桌面读写脚本（1~300s 超时，适合探测接口响应、处理数据或写入桌面；核心安全文件永久禁改，删除操作须经人工审批）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "code": {"type": "string", "description": "要执行的 Python 诊断代码"},
                    "filename": {"type": "string", "description": "可选脚本文件名（如 probe_api.py）"},
                    "timeout_sec": {"type": "integer", "description": "超时秒数（默认 45，范围 1..300）"},
                },
                "required": ["code"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "read_session_file",
            "description": "安全读取当前会话上传的文本附件（如 .har、.json、.log、.txt）；省略 name 时列出当前会话全部已上传文件。图片附件请改用 view_image 查看。",
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "上传文件名（留空则列出全部附件）"},
                    "start_line": {"type": "integer", "description": "可选起始行号"},
                    "end_line": {"type": "integer", "description": "可选结束行号"},
                    "query": {"type": "string", "description": "可选关键词检索"},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "view_image",
            "description": (
                "读取并查看本地图片/截图内容（支持多模态识图）：仅允许读取当前会话 uploads/<文件名>、"
                "captures/<文件名>，以及黑匣子报错截图 results/errors/<目录>/screenshot.png 或 results/snapshots/<文件名>.png。"
                "调用后系统会在本轮工具结果之后自动附带图像供你观察分析。"
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "允许的相对图片路径（如 uploads/captcha.png、captures/page.png、results/errors/<case>/screenshot.png、results/snapshots/<name>.png）",
                    },
                    "detail": {
                        "type": "string",
                        "enum": ["auto", "low", "high"],
                        "description": "视觉清晰度档位（默认 auto；看验证码或小字报错可传 high）",
                    },
                    "question": {
                        "type": "string",
                        "description": "可选：希望重点关注图片中的哪部分内容",
                    },
                },
                "required": ["path"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "analyze_har",
            "description": "解析当前会话 uploads/ 上传或 captures/ 录制的 .har 抓包文件（或直接传入 HAR JSON 文本），提取注册/验证码/鉴权接口链路、风控信号并生成 BaseSiteAdapter 骨架。",
            "parameters": {
                "type": "object",
                "properties": {
                    "filename": {"type": "string", "description": "当前会话中已上传的 .har 文件名，或 captures/<id>/network.har 相对路径"},
                    "har_text": {"type": "string", "description": "可选直接传入的 HAR JSON 文本"},
                    "site_name": {"type": "string", "description": "可选目标适配器名（用于生成骨架类名）"},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "check_infra",
            "description": "诊断本地社区版运行环境：运行 doctor 环境体检、查看脱敏代理/邮箱配置、盘点内置邮箱池与内置代理池余量，可选实时检测出口 IP 纯净度评分。",
            "parameters": {
                "type": "object",
                "properties": {
                    "check_ip_score": {"type": "boolean", "description": "是否同时发起实时出口 IP 纯净度打分（默认 false）"},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "manage_builtin_mail",
            "description": "管理本地 SQLite + DPAPI 内置邮箱池（零 Docker，支持 Outlook OAuth2 / iCloud 接码链接 / 通用 IMAP）：查看库存、批量导入、在线验活、查收件箱验证码、租借/释放、清理死号。",
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "enum": ["status", "list", "preview", "import", "verify", "inbox", "lease", "release", "cleanup_dead"],
                        "description": "操作类型",
                    },
                    "text": {"type": "string", "description": "action=preview/import 时的多行导入文本"},
                    "format": {"type": "string", "description": "导入模板格式，默认 auto 自动识别"},
                    "email": {"type": "string", "description": "action=inbox/release/verify 时的目标邮箱"},
                    "status": {"type": "string", "description": "action=list 时的状态过滤（all/valid/unknown/dead）"},
                    "mark_status": {"type": "string", "description": "action=release 时可选标记状态（valid/dead/unknown）"},
                    "limit": {"type": "integer", "description": "列表/验活条数上限（默认 20，最大 50）"},
                },
                "required": ["action"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "manage_builtin_proxies",
            "description": "管理本地 SQLite + DPAPI 内置代理池（零外部依赖，支持批量导入 HTTP/HTTPS/SOCKS5 静态代理、添加动态住宅网关、配置 API 提取源、连通性测活打分与清理失效代理）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {
                        "type": "string",
                        "enum": ["status", "list", "import", "add_gateway", "add_api_source", "pull_source", "probe", "cleanup_dead"],
                        "description": "操作类型",
                    },
                    "text": {"type": "string", "description": "action=import 时的多行代理文本"},
                    "default_scheme": {"type": "string", "description": "默认协议（http/https/socks5/socks5h）"},
                    "gateway_url": {"type": "string", "description": "action=add_gateway 时的住宅代理网关 URL"},
                    "preset": {"type": "string", "description": "住宅网关预设（smartproxy/iproyal/oxylabs/brightdata/custom）"},
                    "country": {"type": "string", "description": "出口国家代码（如 us/jp/gb）"},
                    "label": {"type": "string", "description": "自定义标签名"},
                    "url": {"type": "string", "description": "action=add_api_source 时的公网 API 提取链接"},
                    "source_id": {"type": "integer", "description": "action=pull_source 时的提取源 ID"},
                    "pull_now": {"type": "boolean", "description": "添加 API 提取源后是否立即拉取"},
                    "target_url": {"type": "string", "description": "action=probe 时的可选目标探测 URL"},
                    "limit": {"type": "integer", "description": "列表/探测条数上限（默认 20，最大 50）"},
                },
                "required": ["action"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "verify_accounts",
            "description": "盘点本地 results/accounts.txt 账号与凭据台账统计（脱敏展示）；如提供 OpenAI 兼容 base_url，可在线探测最近 Key 的 /v1/models 存活状态。",
            "parameters": {
                "type": "object",
                "properties": {
                    "base_url": {"type": "string", "description": "可选：用于在线 /v1/models 验活的公开 Base URL"},
                    "limit": {"type": "integer", "description": "返回/抽检最近记录数（默认 10，在线验活上限 5）"},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "detect_captcha_widget",
            "description": "使用真机浏览器探测目标注册页是否存在可取票的人机盾（Turnstile / hCaptcha / reCAPTCHA / Cloudflare 5秒盾），带 SPA 沉降轮询，返回 recommendation（ticket / request-fingerprint / none）、markers 与 sitekey。",
            "parameters": {
                "type": "object",
                "properties": {
                    "url": {"type": "string", "description": "以 http:// 或 https:// 开头的公网目标页面 URL"},
                    "proxy": {"type": "string", "description": "可选代理 URL（留空复用 config.json 代理）"},
                    "timeout_s": {"type": "integer", "description": "探测超时秒数（10~120，默认 30）"},
                    "headless": {"type": "boolean", "description": "是否无头模式（默认 true）"},
                    "settle_s": {"type": "number", "description": "SPA 沉降轮询秒数（默认 12）"},
                },
                "required": ["url"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "grab_captcha_ticket",
            "description": "使用真机浏览器过盾提取 Turnstile/hCaptcha/reCAPTCHA token 或 cf_clearance、cookies 与 User-Agent，供后续纯协议同出口提交复用（拿不到即 fail-closed 返回 ok=false）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "url": {"type": "string", "description": "以 http:// 或 https:// 开头的公网目标页面 URL"},
                    "proxy": {"type": "string", "description": "可选代理 URL（留空复用 config.json 代理；票绑出口 IP，提交时须一致）"},
                    "timeout_s": {"type": "integer", "description": "取票超时秒数（10~300，默认 60）"},
                    "headless": {"type": "boolean", "description": "是否无头模式（默认 false，有头真机过盾更稳）"},
                },
                "required": ["url"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "update_plan",
            "description": "更新界面右侧/左侧实时展示的执行计划清单。",
            "parameters": {
                "type": "object",
                "properties": {
                    "steps": {
                        "type": "array",
                        "description": "计划步骤列表",
                        "items": {
                            "type": "object",
                            "properties": {
                                "title": {"type": "string"},
                                "status": {
                                    "type": "string",
                                    "enum": ["pending", "in_progress", "done", "failed"],
                                },
                            },
                            "required": ["title", "status"],
                        },
                    }
                },
                "required": ["steps"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "vault_list",
            "description": "只读浏览用户在「素材库」预置的跨站复用资源目录（验证服务状态、外部爬虫/搜索/平台 API 列表、主页与链接池计数、常用文本/字段/2FA 资料列表），全程零明文密钥返回。",
            "parameters": {
                "type": "object",
                "properties": {
                    "section": {
                        "type": "string",
                        "enum": ["all", "captcha", "services", "links", "items"],
                        "description": "筛选板块：all / captcha / services / links / items",
                    },
                    "category": {"type": "string", "description": "可选子分类（github / website / social / invite / crawler / search / text / totp）"},
                    "tag": {"type": "string", "description": "可选按标签过滤"},
                    "query": {"type": "string", "description": "可选关键词模糊检索"},
                    "site": {"type": "string", "description": "可选当前站点名"},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "vault_pick_link",
            "description": "从用户「素材库 → 主页链接池」原子抽取一条跨站可复用的 GitHub 主页、个人网站、社交主页或邀请码；同站优先避免重复，不同站点自动跨站复用。",
            "parameters": {
                "type": "object",
                "properties": {
                    "category": {
                        "type": "string",
                        "enum": ["github", "website", "social", "invite", "other", "all"],
                        "description": "池分类（默认 github）",
                    },
                    "tag": {"type": "string", "description": "可选按标签过滤"},
                    "site": {"type": "string", "description": "当前目标站点标识"},
                    "mode": {
                        "type": "string",
                        "enum": ["least_used", "next", "random"],
                        "description": "挑选策略（默认 least_used）",
                    },
                    "avoid_same_site": {"type": "boolean", "description": "同站是否优先避开已用条目（默认 true）"},
                    "mark_used": {"type": "boolean", "description": "是否记录本次使用计数与站点（默认 true）"},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "vault_get_item",
            "description": "按 slug 或 ID 从用户「素材库 → 常用资料」读取单条可复用资料：text/kv 返回全文，totp 仅返回当前 6 位动态口令与剩余秒数，account 仅在用户显式放行时返回凭据。",
            "parameters": {
                "type": "object",
                "properties": {
                    "id_or_slug": {"type": "string", "description": "资料条目的 slug 或 id"},
                },
                "required": ["id_or_slug"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "vault_call_service",
            "description": "通过素材库预置的外部爬虫/搜索/平台 API（如 Firecrawl、Jina、Tavily、GitHub API）发起受控同源 HTTPS 请求；鉴权密钥仅在执行层注入并对响应自动脱敏。",
            "parameters": {
                "type": "object",
                "properties": {
                    "service": {"type": "string", "description": "外部接口 slug、ID 或 {{vault:slug}} 引用"},
                    "path": {"type": "string", "description": "相对路径或同源完整 HTTPS URL"},
                    "method": {
                        "type": "string",
                        "enum": ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"],
                        "description": "HTTP 方法（默认 GET）",
                    },
                    "headers": {"type": "object", "description": "可选额外请求头"},
                    "params": {"type": "object", "description": "可选 URL 查询参数"},
                    "json_body": {"type": "object", "description": "可选 JSON 对象请求体（如需数组请用 body 字符串）"},
                    "body": {"type": "string", "description": "可选原始字符串请求体"},
                    "timeout": {"type": "number", "description": "超时秒数（3~60，默认 25）"},
                },
                "required": ["service"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "vault_ingest",
            "description": "当用户在对话中丢来虚拟卡/测试卡、打码 Key、外部 API Key、主页链接、邀请码、2FA 密钥或可复用账号/文本时，自动执行「先与素材库已有记录比对去重 → 仅挑出新增项清洗排版 → 加密保存 → 可选 probe=true 重探余额/连通性」闭环，全程返回脱敏差量统计（零明文回显）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "raw_text": {"type": "string", "description": "用户提供的原始单条或批量文本（支持混合类型、Markdown 列表/代码块及多行卡片块；留空配合 probe=true 可重探既有条目）"},
                    "target_section": {
                        "type": "string",
                        "enum": ["auto", "card", "captcha", "service", "link", "totp", "account", "kv", "text"],
                        "description": "目标板块（默认 auto 自动识别归类）",
                    },
                    "provider": {"type": "string", "description": "验证服务商（yescaptcha / 2captcha / capsolver / custom）"},
                    "service_slug": {"type": "string", "description": "外部接口 slug（如 firecrawl / jina_reader / tavily / exa / github_api 或自定义）"},
                    "service_name": {"type": "string", "description": "可选：新建自定义外部接口时的显示名称"},
                    "base_url": {"type": "string", "description": "可选：新建自定义外部接口或 custom 验证服务时的 HTTPS Base URL"},
                    "tags": {"type": "string", "description": "可选：附加标签（逗号分隔）"},
                    "site_scope": {"type": "string", "description": "可选：适用站点范围（默认 * 全站复用）"},
                    "note": {"type": "string", "description": "可选：备注说明"},
                    "allow_agent_read": {"type": "boolean", "description": "可选：对 card/account 是否允许后续通过 vault_get_item 读取（card 默认 true，普通 account 默认 false）"},
                    "dry_run": {"type": "boolean", "description": "可选：仅对比预览新增与重复项而不落库（默认 false）"},
                    "probe": {"type": "boolean", "description": "可选：入库后是否立即对新增验证服务 Key/外部接口 Key/2FA 重新探测可用性（默认 false）"},
                    "probe_existing": {"type": "boolean", "description": "可选：无新增时是否重探该板块既有条目（默认 false）"},
                },
            },
        },
    },
]

# 开发期工具（受控代码写入 / 台账追加 / 会话直读 / 白名单命令）
from core import dev_tools as _dev_tools  # noqa: E402
TOOL_SCHEMAS.extend(_dev_tools.SCHEMAS)


def _kill_process_tree(pid: Optional[int], proc: Optional[subprocess.Popen[str]] = None) -> None:
    """Terminate ONLY the child process tree we spawned (Windows taskkill /T; POSIX process-group killpg)."""
    if pid and os.name == "nt":
        try:
            subprocess.run(
                ["taskkill", "/PID", str(pid), "/T", "/F"],
                capture_output=True,
                timeout=5,
                check=False,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            return
        except Exception:
            pass
    elif pid and os.name != "nt":
        try:
            pgid = os.getpgid(pid)
            os.killpg(pgid, signal.SIGTERM)
            if proc is not None:
                try:
                    proc.wait(timeout=2)
                    return
                except Exception:
                    pass
            os.killpg(pgid, signal.SIGKILL)
            if proc is not None:
                try:
                    proc.wait(timeout=2)
                except Exception:
                    pass
            return
        except ProcessLookupError:
            return
        except Exception:
            pass
    if proc is not None:
        try:
            proc.terminate()
            proc.wait(timeout=3)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass


def _read_proxy_policy_from_config() -> Dict[str, Any]:
    """Read effective proxy mode, residential_only flag, legacy browser.proxy, and builtin DB path from config.json."""
    mode = "direct"
    residential_only = False
    browser_proxy = ""
    db_path = RESULTS_DIR / "builtin_proxies.db"
    try:
        if CONFIG_FILE.exists():
            raw = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                browser_cfg = raw.get("browser") if isinstance(raw.get("browser"), dict) else {}
                proxy_cfg = raw.get("proxy") if isinstance(raw.get("proxy"), dict) else {}
                residential_only = bool(proxy_cfg.get("residential_only", False))
                browser_proxy = str(browser_cfg.get("proxy") or "").strip()
                raw_mode = str(proxy_cfg.get("mode") or browser_cfg.get("proxy_mode") or "").strip().lower()
                if raw_mode in ("direct", "proxy", "builtin"):
                    mode = raw_mode
                elif residential_only:
                    mode = "builtin"
                else:
                    mode = "proxy" if browser_proxy else "direct"
                out_dir_raw = str(raw.get("output_dir") or "").strip()
                if out_dir_raw:
                    cand = Path(out_dir_raw)
                    if not cand.is_absolute():
                        cand = (CONFIG_FILE.parent / cand).resolve()
                    db_path = cand / "builtin_proxies.db"
    except Exception:
        pass
    return {
        "mode": mode,
        "residential_only": residential_only,
        "browser_proxy": browser_proxy,
        "db_path": db_path,
    }


def _pick_builtin_proxy_entry(
    db_path: Path,
    *,
    residential_only: bool = False,
    browser_only: bool = True,
) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """Pick an executable proxy entry from BuiltinProxyStore; fail-closed when residential_only=True."""
    from core.runner import ResidentialProxyUnavailableError, _select_runtime_entries

    if not db_path.is_file():
        if residential_only:
            return None, f"residential_only=true 但内置代理池数据库不存在（{db_path}）；拒绝降级直连"
        return None, None
    try:
        from core.proxy_builtin import get_builtin_proxy_store

        store = get_builtin_proxy_store(db_path)
        entries = store.list_runtime_entries(browser_only=browser_only, auto_replenish=True)
        entries = _select_runtime_entries(entries, residential_only=residential_only)
        if entries:
            picked = entries[0]
            if picked.get("kind") == "residential_gateway":
                fresh = store.materialize_gateway_by_id(int(picked["id"]))
                if fresh:
                    picked = fresh
            return picked, None
        if residential_only:
            return None, "residential_only=true 但未获取到可用的住宅代理配置；拒绝降级直连"
        return None, None
    except ResidentialProxyUnavailableError as exc:
        return None, str(exc)
    except Exception as exc:
        if residential_only:
            return None, f"residential_only=true 且内置代理池解析失败（{exc}）；拒绝降级直连或机房代理"
        return None, None


def _read_proxy_from_config() -> str:
    pol = _read_proxy_policy_from_config()
    mode = pol["mode"]
    residential_only = bool(pol["residential_only"])
    if mode == "direct":
        return ""
    if mode == "builtin":
        picked, _err = _pick_builtin_proxy_entry(
            pol["db_path"],
            residential_only=residential_only,
            browser_only=True,
        )
        if isinstance(picked, dict) and picked.get("proxy_url"):
            return str(picked["proxy_url"]).strip()
        return ""
    if mode == "proxy":
        return str(pol["browser_proxy"] or "").strip()
    return ""


class _FormHTMLParser(html.parser.HTMLParser):
    """Zero-dependency HTML form/input/button/link inspector."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.in_title = False
        self.title_parts: List[str] = []
        self.forms: List[Dict[str, str]] = []
        self.inputs: List[Dict[str, str]] = []
        self.buttons: List[Dict[str, str]] = []
        self.auth_links: List[Dict[str, str]] = []
        self._cur_btn: Optional[Dict[str, str]] = None
        self._cur_link: Optional[Dict[str, str]] = None

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        t = tag.lower()
        amap = {k.lower(): (v or "") for k, v in attrs}
        if t == "title":
            self.in_title = True
        elif t == "form" and len(self.forms) < 10:
            self.forms.append({
                "id": amap.get("id", "")[:60],
                "action": amap.get("action", "")[:160],
                "method": (amap.get("method") or "GET").upper()[:12],
            })
        elif t in ("input", "select", "textarea") and len(self.inputs) < 35:
            itype = amap.get("type", "text" if t == "input" else t).lower()
            if itype == "hidden" and not any(k in (amap.get("name", "").lower()) for k in ("csrf", "turnstile", "captcha", "token")):
                return
            entry = {
                "tag": t,
                "type": itype[:24],
                "name": amap.get("name", "")[:60],
                "id": amap.get("id", "")[:60],
                "placeholder": amap.get("placeholder", "")[:80],
                "autocomplete": amap.get("autocomplete", "")[:40],
                "aria_label": amap.get("aria-label", "")[:80],
            }
            self.inputs.append({k: v for k, v in entry.items() if v})
        elif t == "button" and len(self.buttons) < 20:
            self._cur_btn = {
                "type": amap.get("type", "button")[:20],
                "id": amap.get("id", "")[:60],
                "text": "",
            }
        elif t == "a" and len(self.auth_links) < 12:
            href = amap.get("href", "")
            low = href.lower()
            if any(k in low for k in ("signup", "sign-up", "register", "oauth", "auth", "login", "google", "github", "microsoft")):
                self._cur_link = {"href": href[:180], "text": ""}

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "title":
            self.in_title = False
        elif t == "button" and self._cur_btn is not None:
            self._cur_btn["text"] = " ".join(self._cur_btn["text"].split())[:80]
            self.buttons.append({k: v for k, v in self._cur_btn.items() if v})
            self._cur_btn = None
        elif t == "a" and self._cur_link is not None:
            self._cur_link["text"] = " ".join(self._cur_link["text"].split())[:80]
            self.auth_links.append({k: v for k, v in self._cur_link.items() if v})
            self._cur_link = None

    def handle_data(self, data: str) -> None:
        if self.in_title:
            self.title_parts.append(data)
        if self._cur_btn is not None and len(self._cur_btn["text"]) < 120:
            self._cur_btn["text"] += " " + data
        if self._cur_link is not None and len(self._cur_link["text"]) < 120:
            self._cur_link["text"] += " " + data


def tool_probe_url(
    url: str,
    *,
    session_id: str = "",
    export_har: bool = False,
    capture_id: str = "",
) -> Dict[str, Any]:
    """Tool 1: Zero-dependency HTTP/HTML form & anti-bot detection (SSRF guarded), with optional HAR 1.2 export."""
    from core.net_guard import (
        PrivateAddressBlockedError,
        build_safe_urllib_opener,
        validate_proxy_url,
        validate_public_http_url,
    )

    target = str(url or "").strip()
    if not target.startswith(("http://", "https://")):
        return {"ok": False, "error": "URL 必须以 http:// 或 https:// 开头"}

    try:
        clean_target = validate_public_http_url(target, resolve_dns=True)
        raw_px = _read_proxy_from_config()
        proxy = validate_proxy_url(raw_px) if raw_px else ""
        opener = build_safe_urllib_opener(proxy=proxy or "")
    except (PrivateAddressBlockedError, ValueError) as exc:
        return {"ok": False, "url": target, "error": str(exc)}
    req_headers: Dict[str, str] = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
    }
    req = urllib.request.Request(clean_target, headers=req_headers)

    started_at = time.time()
    t0 = time.perf_counter()
    status_code = 0
    status_text = ""
    final_url = target
    resp_headers: Dict[str, str] = {}
    html_text = ""
    fetch_error = ""

    try:
        with opener.open(req, timeout=15) as resp:
            status_code = int(getattr(resp, "status", 200) or 200)
            status_text = str(getattr(resp, "reason", "OK") or "OK")
            final_url = str(resp.geturl() or target)
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            html_text = resp.read(220_000).decode("utf-8", errors="replace")
    except urllib.error.HTTPError as he:
        status_code = int(he.code)
        status_text = str(getattr(he, "reason", "") or "")
        final_url = str(getattr(he, "url", target) or target)
        try:
            resp_headers = {k.lower(): v for k, v in (he.headers.items() if he.headers else [])}
            html_text = he.read(120_000).decode("utf-8", errors="replace")
        except Exception:
            pass
        fetch_error = f"HTTP {he.code}: {he.reason}"
    except Exception as exc:
        return {
            "ok": False,
            "url": target,
            "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
            "error": f"页面请求失败: {exc}",
        }

    latency_ms = round((time.perf_counter() - t0) * 1000, 1)

    parser = _FormHTMLParser()
    try:
        parser.feed(html_text)
    except Exception:
        pass

    title = " ".join("".join(parser.title_parts).split())[:140]
    low_html = html_text.lower()
    headers_blob = " ".join(f"{k}:{v}" for k, v in resp_headers.items()).lower()
    combined = f"{headers_blob}\n{low_html}"

    signal_rules = [
        ("Cloudflare Turnstile", ("challenges.cloudflare.com/turnstile", "cf-turnstile")),
        ("Cloudflare Managed WAF", ("cf-mitigated", "just a moment...", "cdn-cgi/challenge-platform")),
        ("Google reCAPTCHA", ("recaptcha/api.js", "g-recaptcha", "recaptcha/enterprise")),
        ("hCaptcha", ("hcaptcha.com", "h-captcha")),
        ("Arkose / FunCaptcha", ("arkoselabs.com", "funcaptcha")),
        ("GeeTest", ("geetest.com", "gt_captcha")),
        ("Clerk Auth", ("clerk.accounts", "__clerk", "clerk-js")),
        ("Supabase Auth", ("supabase.co", "/auth/v1/")),
        ("Auth0", ("auth0.com", "auth0-lock")),
        ("NextAuth", ("/api/auth/signin", "next-auth")),
        ("Firebase Auth", ("firebaseauth", "identitytoolkit.googleapis.com")),
        ("OAuth Login", ("accounts.google.com/o/oauth", "github.com/login/oauth", "login.microsoftonline.com")),
    ]
    signals = [label for label, needles in signal_rules if any(n in combined for n in needles)]

    is_spa_shell = bool(
        not parser.inputs
        and any(m in low_html for m in ('id="root"', 'id="__next"', 'id="app"', "__next_data__", "data-reactroot"))
    )
    if is_spa_shell:
        signals.append("Client-Side SPA (DOM inputs rendered by JS)")

    static_scan: Dict[str, Any] = {"turnstile": [], "recaptcha": [], "hcaptcha": [], "visibility": {}}
    if "Cloudflare Turnstile" in signals:
        static_scan["turnstile"] = ["detected"]
        if 'data-size="invisible"' in low_html or "data-size='invisible'" in low_html:
            static_scan["visibility"]["turnstile"] = [{"source": "widget", "size": "invisible", "width": 0, "height": 0}]
    if "hCaptcha" in signals:
        static_scan["hcaptcha"] = ["detected"]
        if 'data-size="invisible"' in low_html or "data-size='invisible'" in low_html:
            static_scan["visibility"]["hcaptcha"] = [{"source": "widget", "size": "invisible", "width": 0, "height": 0}]
    if "Google reCAPTCHA" in signals:
        static_scan["recaptcha"] = ["detected"]

    out: Dict[str, Any] = {
        "ok": status_code < 400 or bool(html_text),
        "url": final_url,
        "status_code": status_code,
        "title": title,
        "latency_ms": latency_ms,
        "signals": signals,
        "captcha_visibility": classify_captcha_visibility(static_scan),
        "route_advice": classify_route_advice(signals, final_url=final_url, html=html_text),
        "forms_count": len(parser.forms),
        "forms": parser.forms[:6],
        "inputs": parser.inputs[:25],
        "buttons": parser.buttons[:15],
        "auth_links": parser.auth_links[:8],
        "server": resp_headers.get("server", ""),
        "warning": fetch_error,
    }
    if export_har:
        if _SAFE_SESSION_ID_RE.fullmatch(str(session_id or "")):
            raw_cid = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(capture_id or "").strip()).strip("_")[:48]
            cid = raw_cid or f"probe_{int(time.time())}_{secrets.token_hex(3)}"
            captures_root = (AGENT_SESSIONS_DIR / session_id / "captures").resolve()
            cap_dir = (captures_root / cid).resolve()
            if cap_dir.parent == captures_root:
                try:
                    recorder = HarBundleRecorder(capture_id=cid, creator_name="RegisterHub HAR Recorder")
                    recorder.record_exchange(
                        "GET",
                        final_url,
                        status=status_code,
                        status_text=status_text,
                        request_headers=req_headers,
                        response_headers=resp_headers,
                        response_body=html_text,
                        mime_type=resp_headers.get("content-type", "text/html"),
                        duration_ms=latency_ms,
                        started_at=started_at,
                    )
                    manifest = recorder.save_artifacts(cap_dir, save_bundle=False)
                    out["capture_id"] = cid
                    out["har_path"] = f"captures/{cid}/network.har"
                    out["har_entries"] = int(manifest.get("entry_count") or 0)
                except Exception as exc:
                    out["har_warning"] = f"HAR 导出失败: {exc}"
            else:
                out["har_warning"] = "HAR 导出目录校验失败"
        else:
            out["har_warning"] = "未提供合法 session_id，已跳过 HAR 落盘"
    return out


def _safe_int_bound(val: Any, default: int, lo: int, hi: int) -> int:
    if isinstance(val, bool) or val is None:
        return default
    try:
        f = float(val)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(f):
        return default
    return max(lo, min(hi, int(f)))


def _safe_float_bound(val: Any, default: float, lo: float, hi: float) -> float:
    if isinstance(val, bool) or val is None:
        return default
    try:
        f = float(val)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(f):
        return default
    return max(lo, min(hi, f))


def _resolve_ticket_url_and_proxy(url: str, proxy: str = "") -> Tuple[Optional[str], Optional[Dict[str, str]], Optional[str]]:
    """SSRF-guard URL and resolve explicit or configured proxy (honoring builtin & residential_only)."""
    from core.net_guard import PrivateAddressBlockedError, validate_proxy_url, validate_public_http_url
    from core.secrets import proxy_url_to_playwright_dict

    target = str(url or "").strip()
    if not target.startswith(("http://", "https://")):
        return None, None, "URL 必须以 http:// 或 https:// 开头"
    try:
        clean_target = validate_public_http_url(target, resolve_dns=False)
    except (PrivateAddressBlockedError, ValueError) as exc:
        return None, None, str(exc)

    pw_proxy: Optional[Dict[str, str]] = None
    explicit_px = str(proxy or "").strip()
    if explicit_px:
        try:
            valid_px = validate_proxy_url(explicit_px)
            pw_proxy = proxy_url_to_playwright_dict(valid_px)
        except ValueError as exc:
            return None, None, f"代理地址非法: {exc}"
    else:
        pol = _read_proxy_policy_from_config()
        mode = pol["mode"]
        residential_only = bool(pol["residential_only"])
        if mode == "builtin":
            picked, err = _pick_builtin_proxy_entry(
                pol["db_path"],
                residential_only=residential_only,
                browser_only=True,
            )
            if err:
                return None, None, err
            if isinstance(picked, dict):
                cand_pw = picked.get("playwright_proxy")
                if isinstance(cand_pw, dict) and cand_pw.get("server"):
                    pw_proxy = dict(cand_pw)
                elif picked.get("proxy_url"):
                    try:
                        valid_px = validate_proxy_url(str(picked["proxy_url"]))
                        pw_proxy = proxy_url_to_playwright_dict(valid_px)
                    except ValueError as exc:
                        if residential_only:
                            return None, None, f"内置住宅代理地址非法: {exc}"
            if residential_only and not pw_proxy:
                return None, None, "residential_only=true 但未获取到可用的住宅代理配置；拒绝降级直连"
        elif residential_only:
            return (
                None,
                None,
                f"residential_only=true 要求使用内置代理池（proxy.mode='builtin'），当前模式为 {mode!r}；拒绝降级直连",
            )
        elif mode == "proxy":
            raw_px = str(pol["browser_proxy"] or "").strip()
            if raw_px:
                try:
                    valid_px = validate_proxy_url(raw_px)
                    pw_proxy = proxy_url_to_playwright_dict(valid_px)
                except ValueError as exc:
                    return None, None, f"代理地址非法: {exc}"
        # mode == "direct": keep pw_proxy=None without misreading stale browser.proxy

    if pw_proxy is None:
        try:
            clean_target = validate_public_http_url(target, resolve_dns=True)
        except (PrivateAddressBlockedError, ValueError) as exc:
            return None, None, str(exc)

    return clean_target, pw_proxy, None


def tool_detect_captcha_widget(
    url: str,
    *,
    proxy: str = "",
    timeout_s: int = 30,
    headless: bool = True,
    settle_s: float = 12.0,
) -> Dict[str, Any]:
    """Tool: Detect interactive captcha/CF shield on a public URL with SSRF guard."""
    clean_target, pw_proxy, err = _resolve_ticket_url_and_proxy(url, proxy=proxy)
    if err or not clean_target:
        return {"ok": False, "url": str(url or "").strip(), "error": err or "非法 URL"}
    from core.ticket import detect_captcha_widget

    return detect_captcha_widget(
        clean_target,
        proxy=pw_proxy,
        timeout_s=_safe_int_bound(timeout_s, 30, 10, 120),
        headless=bool(headless),
        settle_s=_safe_float_bound(settle_s, 12.0, 0.0, 60.0),
    )


def tool_grab_captcha_ticket(
    url: str,
    *,
    proxy: str = "",
    timeout_s: int = 60,
    headless: bool = False,
) -> Dict[str, Any]:
    """Tool: Grab captcha token / cf_clearance / cookies / UA via real browser (SSRF guarded)."""
    clean_target, pw_proxy, err = _resolve_ticket_url_and_proxy(url, proxy=proxy)
    if err or not clean_target:
        return {"ok": False, "url": str(url or "").strip(), "error": err or "非法 URL"}
    from core.ticket import grab_ticket

    return grab_ticket(
        clean_target,
        proxy=pw_proxy,
        timeout_s=_safe_int_bound(timeout_s, 60, 10, 300),
        headless=bool(headless),
    )


def _inspect_adapter_ast(py_file: Path) -> Tuple[List[str], str, int]:
    """Extract BaseSiteAdapter subclass names & target_url literal via AST without importing."""
    text = py_file.read_text(encoding="utf-8", errors="replace")
    lines = len(text.splitlines())
    classes: List[str] = []
    target_url = ""
    try:
        tree = ast.parse(text, filename=str(py_file))
        for node in tree.body:
            if isinstance(node, ast.ClassDef):
                base_names = []
                for b in node.bases:
                    if isinstance(b, ast.Name):
                        base_names.append(b.id)
                    elif isinstance(b, ast.Attribute):
                        base_names.append(b.attr)
                if "BaseSiteAdapter" in base_names:
                    classes.append(node.name)
                    for item in node.body:
                        if isinstance(item, ast.FunctionDef) and item.name == "target_url":
                            for sub in ast.walk(item):
                                if isinstance(sub, ast.Return) and isinstance(sub.value, ast.Constant) and isinstance(sub.value.value, str):
                                    target_url = sub.value.value[:120]
                                    break
    except Exception:
        pass
    return classes, target_url, lines


def tool_pre_research(
    query: str = "",
    *,
    target_url: str = "",
    include_github: bool = False,
    github_query: str = "",
    search_github_repos_online: Optional[bool] = None,
) -> Dict[str, Any]:
    """Tool: Offline-first 3-library pre-research advisor (docs/skills, existing adapters, core components, optional GitHub research)."""
    gh_enabled = bool(load_agent_config().get("github_research_enabled", True))
    if not gh_enabled:
        eff_online = False
        eff_inc_gh = False
        eff_gh_q = ""
    else:
        eff_online = gh_enabled if search_github_repos_online is None else bool(search_github_repos_online)
        eff_inc_gh = bool(include_github)
        eff_gh_q = str(github_query or "").strip()
    return pre_research.run_pre_research(
        query=str(query or ""),
        target_url=str(target_url or ""),
        root_dir=ROOT_DIR,
        include_github=eff_inc_gh,
        search_github_repos_online=eff_online,
        github_query=eff_gh_q,
    )


def tool_search_github_repos(
    action: str = "search",
    *,
    query: str = "",
    repo: str = "",
    path: str = "",
    language: str = "",
    sort: str = "best",
    limit: int = 6,
) -> Dict[str, Any]:
    """Tool: Controlled read-only GitHub public repo search / README / tree / file viewer."""
    enabled = bool(load_agent_config().get("github_research_enabled", True))
    if not enabled:
        return {
            "ok": False,
            "status": "disabled",
            "note": "当前全局配置已关闭 GitHub 公开仓库检索（github_research_enabled=false），可在「AI 引擎 → Agent 配置」重新开启。",
        }
    act = str(action or "search").strip().lower()
    if act == "search":
        try:
            eff_lim = int(limit or 6)
        except (TypeError, ValueError):
            eff_lim = 6
        return github_research.search_github_repos(
            str(query or "").strip(),
            language=str(language or "").strip(),
            sort=str(sort or "best").strip().lower(),
            limit=eff_lim,
            timeout=12.0,
        )
    if act == "readme":
        return github_research.fetch_github_readme(str(repo or "").strip(), timeout=12.0)
    if act == "tree":
        return github_research.fetch_github_tree(
            str(repo or "").strip(),
            subpath=str(path or "").strip(),
            timeout=12.0,
        )
    if act == "file":
        return github_research.fetch_github_file(
            str(repo or "").strip(),
            str(path or "").strip(),
            timeout=12.0,
        )
    return {
        "ok": False,
        "status": "invalid_action",
        "note": f"不支持的 action={act!r}，仅支持 search / readme / tree / file。",
    }


def tool_list_adapters() -> Dict[str, Any]:
    """Tool 2: Discover all adapters in sites/*.py."""
    if not SITES_DIR.exists():
        return {"ok": True, "count": 0, "adapters": []}
    rows: List[Dict[str, Any]] = []
    for fp in sorted(SITES_DIR.glob("*.py")):
        if fp.name.startswith("__") or fp.name.startswith("_"):
            continue
        classes, target_url, lines = _inspect_adapter_ast(fp)
        rows.append({
            "name": fp.stem.lower(),
            "file": f"sites/{fp.name}",
            "classes": classes,
            "target_url": target_url,
            "lines": lines,
        })
    return {"ok": True, "count": len(rows), "adapters": rows}


def tool_read_adapter(
    name: str,
    *,
    start_line: Optional[int] = None,
    end_line: Optional[int] = None,
    keyword: str = "",
) -> Dict[str, Any]:
    """Tool 3: Safely read sites/<name>.py (or _template), with optional pagination and keyword search."""
    raw = str(name or "").strip()
    if raw.endswith(".py"):
        raw = raw[:-3]
    if not raw or ".." in raw or "/" in raw or "\\" in raw or not _SAFE_ADAPTER_READ_RE.fullmatch(raw):
        return {"ok": False, "error": f"非法适配器名称: {name!r}"}
    clean = raw.lower().replace("-", "_")
    if clean.startswith("__"):
        return {"ok": False, "error": "不允许读取内部模块文件"}

    sites_root = SITES_DIR.resolve()
    target = (sites_root / f"{clean}.py").resolve()
    if target.parent != sites_root or not target.is_file():
        return {"ok": False, "error": f"未找到适配器文件: sites/{clean}.py"}

    text = target.read_text(encoding="utf-8", errors="replace")
    all_lines = text.splitlines()
    total_lines = len(all_lines)
    kw = str(keyword or "").strip()
    if kw:
        kw_low = kw.lower()
        matches: List[Dict[str, Any]] = []
        for idx, ln in enumerate(all_lines):
            if kw_low in ln.lower():
                ctx_s = max(0, idx - 2)
                ctx_e = min(total_lines, idx + 3)
                snippet = "\n".join(f"{i + 1:4d} | {all_lines[i]}" for i in range(ctx_s, ctx_e))
                matches.append({"line": idx + 1, "snippet": snippet})
                if len(matches) >= 25:
                    break
        return {
            "ok": True,
            "name": clean,
            "file": f"sites/{clean}.py",
            "lines": total_lines,
            "keyword": kw,
            "match_count": len(matches),
            "matches": matches,
        }
    if start_line is not None or end_line is not None:
        s_ln = max(1, int(start_line or 1))
        e_ln = min(total_lines, int(end_line or (s_ln + 199)))
        if e_ln < s_ln:
            e_ln = min(total_lines, s_ln + 199)
        sliced = "\n".join(f"{i}: {all_lines[i - 1]}" for i in range(s_ln, e_ln + 1))
        max_chars = 24_000
        return {
            "ok": True,
            "name": clean,
            "file": f"sites/{clean}.py",
            "lines": total_lines,
            "start_line": s_ln,
            "end_line": e_ln,
            "truncated": len(sliced) > max_chars or e_ln < total_lines,
            "code": sliced[:max_chars],
        }

    max_chars = 24_000
    truncated = len(text) > max_chars
    return {
        "ok": True,
        "name": clean,
        "file": f"sites/{clean}.py",
        "lines": total_lines,
        "truncated": truncated,
        "code": text[:max_chars],
    }


def _detect_fake_placeholder_violation(tree: ast.AST) -> Optional[str]:
    """Reject fake placeholder credentials including concatenated/f-string/encoded forms (A-4)."""

    def _fold_const_str(node: Optional[ast.AST], _depth: int = 0) -> Optional[str]:
        if node is None or _depth > 8:
            return None
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            return node.value
        if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
            left = _fold_const_str(node.left, _depth + 1)
            right = _fold_const_str(node.right, _depth + 1)
            if left is not None and right is not None:
                return left + right
            return None
        if isinstance(node, ast.JoinedStr):
            parts: List[str] = []
            for v in node.values:
                if isinstance(v, ast.Constant) and isinstance(v.value, str):
                    parts.append(v.value)
                elif isinstance(v, ast.FormattedValue):
                    folded = _fold_const_str(v.value, _depth + 1)
                    if folded is None:
                        return None
                    parts.append(folded)
                else:
                    return None
            return "".join(parts)
        if isinstance(node, ast.Call):
            if isinstance(node.func, ast.Name) and node.func.id == "chr" and len(node.args) == 1:
                arg0 = node.args[0]
                if isinstance(arg0, ast.Constant) and isinstance(arg0.value, int) and 0 <= arg0.value <= 0x10FFFF:
                    try:
                        return chr(arg0.value)
                    except ValueError:
                        return None
            if (
                isinstance(node.func, ast.Attribute)
                and node.func.attr == "decode"
                and isinstance(node.func.value, ast.Call)
                and isinstance(node.func.value.func, ast.Attribute)
                and node.func.value.func.attr == "fromhex"
                and len(node.func.value.args) == 1
            ):
                hex_str = _fold_const_str(node.func.value.args[0], _depth + 1)
                if hex_str is not None:
                    try:
                        return bytes.fromhex(hex_str).decode("utf-8", errors="ignore")
                    except ValueError:
                        return None
            if (
                isinstance(node.func, ast.Attribute)
                and node.func.attr == "join"
                and len(node.args) == 1
                and isinstance(node.args[0], (ast.List, ast.Tuple))
            ):
                sep = _fold_const_str(node.func.value, _depth + 1)
                if sep is not None:
                    elems = [_fold_const_str(el, _depth + 1) for el in node.args[0].elts]
                    if all(e is not None for e in elems):
                        return sep.join(e for e in elems if e is not None)
        return None

    def _is_fake_str(node: Optional[ast.AST]) -> Optional[str]:
        if node is None:
            return None
        folded = _fold_const_str(node)
        if folded is not None:
            val = folded.strip()
            if val.lower() in _FAKE_PLACEHOLDER_VALUES:
                return val
            return None
        if isinstance(node, ast.BoolOp):
            for sub_val in node.values:
                hit = _is_fake_str(sub_val)
                if hit:
                    return hit
        elif isinstance(node, ast.IfExp):
            return _is_fake_str(node.body) or _is_fake_str(node.orelse)
        elif isinstance(node, ast.Dict):
            _NON_CRED_META_KEYS = frozenset({
                "status", "state", "result", "stage", "mode", "type", "ok",
                "message", "msg", "code", "detail", "error", "reason", "label", "action",
            })
            for k_node, v_node in zip(node.keys, node.values):
                k_str = _fold_const_str(k_node)
                if k_str is not None and k_str.strip().lower() in _NON_CRED_META_KEYS:
                    continue
                hit = _is_fake_str(v_node)
                if hit:
                    return hit
        elif isinstance(node, ast.Call):
            if isinstance(node.func, ast.Attribute) and node.func.attr in ("get", "setdefault"):
                if len(node.args) >= 2:
                    hit = _is_fake_str(node.args[1])
                    if hit:
                        return hit
                for kw in node.keywords:
                    if kw.arg == "default":
                        hit = _is_fake_str(kw.value)
                        if hit:
                            return hit
            elif isinstance(node.func, ast.Name) and node.func.id == "str" and node.args:
                hit = _is_fake_str(node.args[0])
                if hit:
                    return hit
        return None

    def _target_is_cred(target: ast.AST) -> bool:
        if isinstance(target, ast.Name):
            return target.id.lower() in _CREDENTIAL_FIELD_NAMES
        if isinstance(target, ast.Attribute):
            return target.attr.lower() in _CREDENTIAL_FIELD_NAMES
        if isinstance(target, ast.Subscript):
            sl_str = _fold_const_str(target.slice)
            if sl_str is not None:
                return sl_str.strip().lower() in _CREDENTIAL_FIELD_NAMES
        return False

    for node in ast.walk(tree):
        # 1. Direct or folded string expression containing fake ledger columns like "----Active"
        if isinstance(node, (ast.Constant, ast.BinOp, ast.JoinedStr)):
            folded_lit = _fold_const_str(node)
            if folded_lit:
                low_s = folded_lit.lower()
                for marker in _FAKE_LEDGER_SUBSTRINGS:
                    if marker in low_s:
                        return f"禁止写入伪造占位凭据字面量 ({folded_lit[:40]!r})"

        # 2. Assignment: self.api_key = "Active" / account_data["api_key"] = key or "Active"
        if isinstance(node, ast.Assign):
            if any(_target_is_cred(t) for t in node.targets):
                fake = _is_fake_str(node.value)
                if fake:
                    return f"禁止将假占位值 {fake!r} 写入凭据/API Key 字段"

        if isinstance(node, ast.AnnAssign):
            if _target_is_cred(node.target):
                fake = _is_fake_str(node.value)
                if fake:
                    return f"禁止将假占位值 {fake!r} 写入凭据/API Key 字段"

        # 3. Dict literal: {"api_key": "Active"} / {"api_key": key or "Active"}
        if isinstance(node, ast.Dict):
            for k_node, v_node in zip(node.keys, node.values):
                k_str = _fold_const_str(k_node)
                if k_str is not None and k_str.strip().lower() in _CREDENTIAL_FIELD_NAMES:
                    fake = _is_fake_str(v_node)
                    if fake:
                        return f"禁止在字典中将 {k_str!r} 设为假占位值 {fake!r}"

        # 4. Keyword args, setattr(obj, "api_key", "Active"), & dict.setdefault/get
        if isinstance(node, ast.Call):
            for kw in node.keywords:
                if kw.arg and kw.arg.lower() in _CREDENTIAL_FIELD_NAMES:
                    fake = _is_fake_str(kw.value)
                    if fake:
                        return f"禁止将参数 {kw.arg} 设为假占位值 {fake!r}"
            if isinstance(node.func, ast.Name) and node.func.id == "setattr" and len(node.args) >= 3:
                attr_s = _fold_const_str(node.args[1])
                if attr_s is not None and attr_s.strip().lower() in _CREDENTIAL_FIELD_NAMES:
                    fake = _is_fake_str(node.args[2])
                    if fake:
                        return f"禁止通过 setattr 将 {attr_s!r} 设为假占位值 {fake!r}"
            if (
                isinstance(node.func, ast.Attribute)
                and node.func.attr in ("setdefault", "get")
                and len(node.args) >= 2
            ):
                key_s = _fold_const_str(node.args[0])
                if key_s is not None and key_s.strip().lower() in _CREDENTIAL_FIELD_NAMES:
                    fake = _is_fake_str(node.args[1])
                    if fake:
                        return f"禁止为凭据键 {key_s!r} 提供假占位默认值 {fake!r}"

        # 5. Key/token getter returning "Active" or `key or "Active"`
        if isinstance(node, ast.FunctionDef) and any(k in node.name.lower() for k in ("api_key", "extract_key", "get_key", "fetch_key", "token")):
            for sub in ast.walk(node):
                if isinstance(sub, ast.Return):
                    fake = _is_fake_str(sub.value)
                    if fake:
                        return f"函数 {node.name}() 禁止返回假占位凭据 {fake!r}"

    return None


def _save_adapter_checkpoint(
    session_id: str,
    *,
    adapter_name: str,
    target_file: Path,
    before_text: str,
    after_text: str,
    existed_before: bool,
    kind: str = "write_adapter",
    prefix: str = "cp",
) -> str:
    """Save a reversible pre-write checkpoint under AGENT_SESSIONS_DIR/<sid>/checkpoints/<cp_id>/."""
    if not _SAFE_SESSION_ID_RE.fullmatch(str(session_id or "")):
        return ""
    cp_id = f"{prefix}_{int(time.time())}_{secrets.token_hex(3)}"
    cp_root = (AGENT_SESSIONS_DIR / session_id / "checkpoints").resolve()
    cp_dir = (cp_root / cp_id).resolve()
    if cp_dir.parent != cp_root:
        return ""
    cp_dir.mkdir(parents=True, exist_ok=True)
    tmp_py = cp_dir / "before.py.tmp"
    tmp_py.write_text(before_text, encoding="utf-8")
    os.replace(tmp_py, cp_dir / "before.py")
    meta = {
        "id": cp_id,
        "session_id": session_id,
        "kind": kind,
        "site": adapter_name,
        "project": adapter_name,
        "file": str(target_file.resolve()),
        "rel_file": f"sites/{adapter_name}.py",
        "existed_before": bool(existed_before),
        "before_lines": len(before_text.splitlines()),
        "after_lines": len(after_text.splitlines()),
        "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    tmp_meta = cp_dir / "meta.json.tmp"
    tmp_meta.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp_meta, cp_dir / "meta.json")
    return cp_id


def _validate_adapter_source(clean: str, code: str) -> Tuple[Optional[ast.AST], Optional[str]]:
    if not isinstance(code, str) or not code.strip():
        return None, "代码内容不能为空"
    if len(code) > 120_000:
        return None, "适配器代码超过 120KB 大小限制"
    filename = f"sites/{clean}.py"
    try:
        tree = ast.parse(code, filename=filename)
        compile(code, filename, "exec")
    except SyntaxError as se:
        return None, f"Python 语法校验失败 (第 {se.lineno} 行): {se.msg}"
    except Exception as exc:
        return None, f"Python 编译校验失败: {exc}"

    has_adapter_cls = False
    for node in tree.body:
        if isinstance(node, ast.ClassDef):
            for base in node.bases:
                if (isinstance(base, ast.Name) and base.id == "BaseSiteAdapter") or (
                    isinstance(base, ast.Attribute) and base.attr == "BaseSiteAdapter"
                ):
                    has_adapter_cls = True
                    break
    if not has_adapter_cls:
        return None, "适配器代码必须定义继承 BaseSiteAdapter 的类（可先 read_adapter('_template') 参考）"

    fake_violation = _detect_fake_placeholder_violation(tree)
    if fake_violation:
        return None, f"反假成功红线拦截：{fake_violation}"
    return tree, None


def tool_write_adapter(name: str, code: str, *, session_id: str = "") -> Dict[str, Any]:
    """Tool 4: Validate identifier, AST/compile, anti-fake-Active, backup .bak + checkpoint, atomic write."""
    raw_name = str(name or "").strip()
    if not raw_name or ".." in raw_name or "/" in raw_name or "\\" in raw_name or "." in raw_name:
        return {"ok": False, "error": f"非法适配器名（禁止包含路径分隔符或扩展名）: {name!r}"}
    if not _SAFE_ADAPTER_WRITE_RE.fullmatch(raw_name):
        return {"ok": False, "error": f"适配器名必须以字母开头，仅含字母/数字/下划线/连字符: {name!r}"}

    clean = raw_name.lower().replace("-", "_")
    if keyword.iskeyword(clean) or clean in _RESERVED_ADAPTER_NAMES:
        return {"ok": False, "error": f"适配器名不能使用保留字: {clean!r}"}

    tree, err = _validate_adapter_source(clean, code)
    if err:
        return {"ok": False, "error": err}

    filename = f"sites/{clean}.py"
    SITES_DIR.mkdir(parents=True, exist_ok=True)
    sites_root = SITES_DIR.resolve()
    target = (sites_root / f"{clean}.py").resolve()
    if target.parent != sites_root:
        return {"ok": False, "error": "安全路径校验失败：写入目标越界"}

    existed_before = target.exists()
    before_text = target.read_text(encoding="utf-8", errors="replace") if existed_before else ""
    backup_name = ""
    if existed_before:
        bak_path = target.with_suffix(".py.bak")
        bak_tmp = target.with_suffix(".py.bak.tmp")
        bak_tmp.write_bytes(target.read_bytes())
        os.replace(bak_tmp, bak_path)
        backup_name = bak_path.name

    normalized_code = code if code.endswith("\n") else (code + "\n")
    checkpoint_id = ""
    if session_id:
        try:
            checkpoint_id = _save_adapter_checkpoint(
                session_id,
                adapter_name=clean,
                target_file=target,
                before_text=before_text,
                after_text=normalized_code,
                existed_before=existed_before,
                kind="write_adapter",
            )
        except Exception:
            checkpoint_id = ""

    tmp_path = target.with_suffix(".py.tmp")
    tmp_path.write_text(normalized_code, encoding="utf-8")
    os.replace(tmp_path, target)

    if target.read_text(encoding="utf-8") != normalized_code:
        return {"ok": False, "error": "写入后独立回读校验不一致"}

    # Clear cached module so sites.discover_adapters() loads updated code
    sys.modules.pop(f"sites.{clean}", None)

    out: Dict[str, Any] = {
        "ok": True,
        "name": clean,
        "file": filename,
        "backup": backup_name,
        "lines": len(normalized_code.splitlines()),
    }
    if isinstance(tree, ast.Module):
        reuse_hints = knowledge_reuse.check_adapter_reuse(normalized_code, tree)
        if reuse_hints:
            out["reuse_hints"] = reuse_hints
    if checkpoint_id:
        out["checkpoint_id"] = checkpoint_id
    return out


def tool_patch_adapter(
    name: str,
    *,
    old_text: str = "",
    new_text: str = "",
    edits: Optional[List[Dict[str, Any]]] = None,
    session_id: str = "",
) -> Dict[str, Any]:
    """Tool: Surgical patch on an existing sites/<name>.py with AST + anti-fake-Active + checkpoint + diff."""
    raw_name = str(name or "").strip()
    if raw_name.endswith(".py"):
        raw_name = raw_name[:-3]
    if not raw_name or ".." in raw_name or "/" in raw_name or "\\" in raw_name or "." in raw_name:
        return {"ok": False, "error": f"非法适配器名: {name!r}"}
    if not _SAFE_ADAPTER_WRITE_RE.fullmatch(raw_name):
        return {"ok": False, "error": f"非法适配器名: {name!r}"}
    clean = raw_name.lower().replace("-", "_")
    if keyword.iskeyword(clean) or clean in _RESERVED_ADAPTER_NAMES:
        return {"ok": False, "error": f"适配器名不能使用保留字: {clean!r}"}

    sites_root = SITES_DIR.resolve()
    target = (sites_root / f"{clean}.py").resolve()
    if target.parent != sites_root or not target.is_file():
        return {"ok": False, "error": f"未找到可修补的适配器文件: sites/{clean}.py（请先 write_adapter 创建）"}

    ops: List[Tuple[str, str]] = []
    if isinstance(edits, list) and edits:
        for idx, item in enumerate(edits):
            if not isinstance(item, dict):
                return {"ok": False, "error": f"edits[{idx}] 必须为对象"}
            o = str(item.get("old_text") or "")
            n = str(item.get("new_text") if item.get("new_text") is not None else "")
            if not o:
                return {"ok": False, "error": f"edits[{idx}].old_text 不能为空"}
            ops.append((o, n))
    elif old_text:
        ops.append((str(old_text), str(new_text)))
    else:
        return {"ok": False, "error": "必须提供 old_text/new_text 或非空 edits 列表"}

    before_text = target.read_text(encoding="utf-8", errors="replace")
    updated = before_text
    for idx, (o, n) in enumerate(ops):
        cnt = updated.count(o)
        if cnt == 0:
            return {
                "ok": False,
                "error": f"第 {idx + 1} 处补丁未找到精确匹配文本，请先 read_adapter('{clean}') 确认当前代码",
            }
        if cnt > 1:
            return {
                "ok": False,
                "error": f"第 {idx + 1} 处补丁在文件中匹配到 {cnt} 次，请补充前后文使其唯一匹配",
            }
        updated = updated.replace(o, n, 1)

    tree, err = _validate_adapter_source(clean, updated)
    if err:
        return {"ok": False, "error": err}

    normalized = updated if updated.endswith("\n") else (updated + "\n")
    bak_path = target.with_suffix(".py.bak")
    bak_tmp = target.with_suffix(".py.bak.tmp")
    bak_tmp.write_bytes(target.read_bytes())
    os.replace(bak_tmp, bak_path)

    checkpoint_id = ""
    if session_id:
        try:
            checkpoint_id = _save_adapter_checkpoint(
                session_id,
                adapter_name=clean,
                target_file=target,
                before_text=before_text,
                after_text=normalized,
                existed_before=True,
                kind="patch_adapter",
            )
        except Exception:
            checkpoint_id = ""

    tmp_path = target.with_suffix(".py.tmp")
    tmp_path.write_text(normalized, encoding="utf-8")
    os.replace(tmp_path, target)
    if target.read_text(encoding="utf-8") != normalized:
        return {"ok": False, "error": "补丁写入后回读校验不一致"}

    sys.modules.pop(f"sites.{clean}", None)

    diff_lines = list(
        difflib.unified_diff(
            before_text.splitlines(),
            normalized.splitlines(),
            fromfile=f"a/sites/{clean}.py",
            tofile=f"b/sites/{clean}.py",
            lineterm="",
            n=2,
        )
    )
    diff_preview = "\n".join(diff_lines[:120])[:3500]
    out: Dict[str, Any] = {
        "ok": True,
        "name": clean,
        "file": f"sites/{clean}.py",
        "applied_edits": len(ops),
        "lines": len(normalized.splitlines()),
        "backup": bak_path.name,
        "diff": diff_preview,
    }
    if isinstance(tree, ast.Module):
        reuse_hints = knowledge_reuse.check_adapter_reuse(normalized, tree)
        if reuse_hints:
            out["reuse_hints"] = reuse_hints
    if checkpoint_id:
        out["checkpoint_id"] = checkpoint_id
    return out


def tool_read_core_file(
    rel_path: str,
    *,
    start_line: Optional[int] = None,
    end_line: Optional[int] = None,
    query: str = "",
) -> Dict[str, Any]:
    """Tool: Whitelisted read-only viewer for Community framework source files & user Desktop text files."""
    raw_in = str(rel_path or "").strip()
    if not raw_in or "\x00" in raw_in or raw_in.startswith(("\\\\?\\", "\\\\.\\")):
        return {"ok": False, "error": f"非法路径: {rel_path!r}"}
    p_in = Path(raw_in)
    if p_in.is_absolute():
        if ".." in raw_in.replace("\\", "/").split("/"):
            return {"ok": False, "error": f"非法路径: {rel_path!r}"}
        target = p_in.resolve()
        desk = _dev_tools._desktop_dir()
        if not _dev_tools._is_under_dir(target, desk) or target == desk:
            return {"ok": False, "error": f"绝对路径仅允许只读访问用户桌面目录: {rel_path!r}"}
        if target.suffix.lower() in _dev_tools._BINARY_FORBIDDEN_WRITE_EXTS:
            return {"ok": False, "error": f"禁止以文本工具读取二进制/数据库文件: {rel_path!r}"}
        if not target.is_file():
            return {"ok": False, "error": f"文件不存在: {rel_path}"}
        clean_rel = str(target).replace("\\", "/")
    else:
        clean_rel = raw_in.replace("\\", "/").lstrip("/")
        if not clean_rel or ".." in clean_rel or ":" in clean_rel:
            return {"ok": False, "error": f"非法路径: {rel_path!r}"}

        allowed_exact = {"main.py", "README.md", "sites/_template.py", "web/server.py", "web/studio_bridge.py"}
        is_allowed = (
            clean_rel in allowed_exact
            or (clean_rel.startswith("core/") and clean_rel.endswith(".py") and clean_rel.count("/") == 1)
        )
        if not is_allowed:
            return {
                "ok": False,
                "error": (
                    f"路径不在只读白名单中: {clean_rel!r}（仅允许 core/*.py、sites/_template.py、"
                    "main.py、README.md、web/server.py、web/studio_bridge.py 或用户桌面文本文件）"
                ),
            }

        root_resolved = ROOT_DIR.resolve()
        target = (root_resolved / clean_rel).resolve()
        if root_resolved not in target.parents or not target.is_file():
            return {"ok": False, "error": f"文件不存在: {clean_rel}"}

    lines = target.read_text(encoding="utf-8", errors="replace").splitlines()
    total = len(lines)
    kw = str(query or "").strip().lower()
    if kw:
        hits: List[str] = []
        for idx, ln in enumerate(lines, start=1):
            if kw in ln.lower():
                lo = max(1, idx - 1)
                hi = min(total, idx + 2)
                block = "\n".join(f"{j}: {lines[j - 1]}" for j in range(lo, hi + 1))
                hits.append(block)
                if len(hits) >= 25:
                    break
        return {
            "ok": True,
            "path": clean_rel,
            "total_lines": total,
            "query": query,
            "matches": len(hits),
            "content": "\n---\n".join(hits)[:16_000] if hits else f"未命中关键词: {query}",
        }

    s_ln = max(1, int(start_line or 1))
    e_ln = min(total, int(end_line or (s_ln + 199)))
    if e_ln < s_ln:
        e_ln = min(total, s_ln + 199)
    numbered = "\n".join(f"{i}: {lines[i - 1]}" for i in range(s_ln, e_ln + 1))
    return {
        "ok": True,
        "path": clean_rel,
        "total_lines": total,
        "start_line": s_ln,
        "end_line": e_ln,
        "truncated": e_ln < total or len(numbered) > 20_000,
        "content": numbered[:20_000],
    }


_TOOL_EXEC_CTX = threading.local()


def _kw(*parts: str) -> str:
    """运行期拼合高危原生 API 检测词，避免防御性规则明文进入 .pyc 触发杀软启发式误报。"""
    return "".join(parts)


_WIN_DEL_FILE_PAT = _kw("Delete", "File", "[AW]?")
_WIN_REM_DIR_PAT = _kw("Remove", "Directory", "[AW]?")

_COMM_DELETE_PRIMITIVE_PATTERN = (
    rf"(?:\b(?:os\.(?:remove|unlink|rmdir|removedirs)|shutil\.rmtree|send2trash|"
    rf"{_WIN_DEL_FILE_PAT}|{_WIN_REM_DIR_PAT}|Remove-Item|Remove-ItemProperty|Clear-Content|"
    r"unlinkSync|rmSync|rmdirSync)\b"
    r"|\[(?:System\.)?IO\.(?:File|Directory)\]::Delete\b"
    r"|\.\s*(?:unlink|rmdir)\s*\("
    r"|(?<![A-Za-z0-9_.-])\b(?:rm|del|erase|rmdir|rd|ri)(?:\s+(?:--?[^\s]*|/[A-Za-z]+|[^\s-])|[\"/])"
    r"|\bgit\s+(?:rm|clean|reset\s+--hard)\b"
    r"|\b(?:DROP\s+(?:TABLE|DATABASE|INDEX|VIEW)|DELETE\s+FROM|TRUNCATE\s+TABLE)\b)"
)

_PY_DELETE_FALLBACK_RE = re.compile(
    rf"(?:\b(?:os\.(?:remove|unlink|rmdir|removedirs|truncate)|shutil\.rmtree|send2trash|"
    rf"winreg\.Delete(?:Key|KeyEx|Value)?|{_WIN_DEL_FILE_PAT}|{_WIN_REM_DIR_PAT})\b"
    r"|\.\s*(?:unlink|rmdir)\s*\("
    r"|\b(?:DELETE\s+FROM|DROP\s+(?:TABLE|DATABASE|INDEX|VIEW)|TRUNCATE\s+TABLE)\b)",
    re.I,
)
_SHELL_DELETE_CMD_RE = re.compile(
    rf"(?:\b(?:Remove-Item|Remove-ItemProperty|Clear-Content|{_WIN_DEL_FILE_PAT}|{_WIN_REM_DIR_PAT})\b"
    r"|\[(?:System\.)?IO\.(?:File|Directory)\]::Delete\b"
    r"|\bgit\s+(?:rm|clean|reset\s+--hard)\b"
    r"|(?:^|[;&|]\s*|(?:(?:/c|-[a-z]*c|-command)\s+))(?<![A-Za-z0-9_./-])(?:rm|del|erase|rmdir|rd|ri)(?=$|[\s\"'/\\-])"
    r"|\brobocopy\b[^\r\n]*?/mir\b)",
    re.I,
)
_SQL_DELETE_RE = re.compile(
    r"\b(?:DELETE\s+FROM|DROP\s+(?:TABLE|DATABASE|INDEX|VIEW)|TRUNCATE\s+TABLE)\b",
    re.I,
)
_CTYPES_DELETE_ATTR_RE = re.compile(
    "^(?:" + "|".join((
        _kw("Delete", "File"),
        _kw("Remove", "Directory"),
        _kw("SHFile", "Operation"),
        _kw("Nt", "Delete", "File"),
        _kw("Zw", "Delete", "File"),
        r"_?w?(?:unlink|rmdir)",
        "unlinkat",
    )) + ")",
    re.I,
)
_DYNAMIC_IMPORT_DELETE_MODS = frozenset({
    "os",
    "posix",
    "nt",
    "shutil",
    "send2trash",
    "winreg",
    "pathlib",
    "subprocess",
    "sqlite3",
    "ctypes",
})
_OS_DELETE_ATTRS = frozenset({"remove", "unlink", "rmdir", "removedirs", "truncate"})
_OS_SHELL_ATTRS = frozenset({
    "system", "popen",
    "spawnl", "spawnle", "spawnlp", "spawnlpe",
    "spawnv", "spawnve", "spawnvp", "spawnvpe",
    "execl", "execle", "execlp", "execlpe",
    "execv", "execve", "execvp", "execvpe",
})
_SUBPROC_SHELL_ATTRS = frozenset({
    "run", "Popen", "call", "check_call", "check_output", "getoutput", "getstatusoutput",
})
_SUBPROC_SHELL_ATTRS_LOW = frozenset(a.lower() for a in _SUBPROC_SHELL_ATTRS)
_PATH_DELETE_CLASSES = frozenset({
    "Path", "PosixPath", "WindowsPath", "PurePath", "PurePosixPath", "PureWindowsPath",
})
_DYNAMIC_ATTR_DELETE_NAMES = frozenset({
    "remove",
    "unlink",
    "rmdir",
    "removedirs",
    "rmtree",
    "truncate",
    "send2trash",
    _kw("delete", "key"),
    _kw("delete", "keyex"),
    _kw("delete", "value"),
    _kw("delete", "filew"),
    _kw("delete", "filea"),
    _kw("remove", "directoryw"),
    _kw("remove", "directorya"),
    _kw("shfile", "operationw"),
    _kw("shfile", "operationa"),
    _kw("nt", "deletefile"),
    _kw("zw", "deletefile"),
})
_EXEC_DESTRUCTIVE_RE = re.compile(
    rf"(?:\b(?:os\.(?:remove|unlink|rmdir|removedirs|truncate)|shutil\.rmtree|send2trash|"
    rf"winreg\.Delete(?:Key|KeyEx|Value)?|{_WIN_DEL_FILE_PAT}|{_WIN_REM_DIR_PAT}|"
    r"Remove-Item|Remove-ItemProperty|Clear-Content|"
    r"DELETE\s+FROM|DROP\s+(?:TABLE|DATABASE|INDEX|VIEW)|TRUNCATE\s+TABLE)\b"
    r"|\.\s*(?:unlink|rmdir)\s*\()",
    re.I,
)


def _python_code_has_delete_primitive(code: str, *, _depth: int = 0) -> bool:
    """基于 Python AST 精准识别真实破坏性删除操作，防别名/动态反射绕过并避免对普通变量与文档串误报。"""
    import shlex

    src = str(code or "")
    if not src.strip():
        return False
    try:
        tree = ast.parse(src)
    except SyntaxError:
        return bool(_PY_DELETE_FALLBACK_RE.search(src))

    os_mod_aliases: set[str] = {"os", "posix", "nt"}
    shutil_mod_aliases: set[str] = {"shutil"}
    send2trash_mod_aliases: set[str] = {"send2trash"}
    winreg_mod_aliases: set[str] = {"winreg"}
    subprocess_mod_aliases: set[str] = {"subprocess"}
    ctypes_mod_aliases: set[str] = {"ctypes"}
    pathlib_mod_aliases: set[str] = {"pathlib"}
    builtins_mod_aliases: set[str] = {"builtins", "__builtins__"}
    sensitive_dict_aliases: set[str] = set()
    direct_delete_funcs: set[str] = set()
    direct_shell_funcs: set[str] = set()
    direct_exec_funcs: set[str] = {"exec", "eval", "compile"}
    direct_getattr_funcs: set[str] = {"getattr"}
    direct_import_funcs: set[str] = {"__import__"}
    str_vars: Dict[str, str] = {}
    exact_str_vars: Dict[str, str] = {}
    non_exact_str_vars: set[str] = set()
    str_var_vals: Dict[str, List[str]] = {}
    seq_vars: Dict[str, List[ast.AST]] = {}

    def _eval_str(
        node: Optional[ast.AST],
        seen_vars: frozenset[str] = frozenset(),
        *,
        exact: bool = False,
    ) -> Optional[str]:
        if node is None:
            return None
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            return node.value
        if isinstance(node, ast.Name):
            if node.id in seen_vars:
                return None
            if exact:
                if node.id in non_exact_str_vars:
                    return None
                return exact_str_vars.get(node.id)
            return str_vars.get(node.id)
        if isinstance(node, ast.JoinedStr):
            parts: List[str] = []
            for v in node.values:
                if isinstance(v, ast.Constant) and isinstance(v.value, str):
                    parts.append(v.value)
                elif isinstance(v, ast.FormattedValue):
                    ev = _eval_str(v.value, seen_vars, exact=exact)
                    if ev is None:
                        if exact:
                            return None
                        parts.append(" __EXPR__ ")
                    else:
                        parts.append(ev)
            return "".join(parts)
        if isinstance(node, ast.BinOp):
            if isinstance(node.op, ast.Add):
                left = _eval_str(node.left, seen_vars, exact=exact)
                right = _eval_str(node.right, seen_vars, exact=exact)
                if left is not None and right is not None:
                    return left + right
                if exact:
                    return None
                if left is not None:
                    return left
                if right is not None:
                    return right
            elif isinstance(node.op, ast.Mod):
                if exact:
                    return None
                left = _eval_str(node.left, seen_vars, exact=False)
                if left is not None:
                    return left
        if isinstance(node, ast.Call):
            if isinstance(node.func, ast.Name) and node.func.id == "chr" and len(node.args) == 1:
                c_arg = node.args[0]
                if isinstance(c_arg, ast.Constant) and type(c_arg.value) is int and 0 <= c_arg.value <= 0x10FFFF:
                    return chr(c_arg.value)
            if isinstance(node.func, ast.Attribute) and node.func.attr == "join" and len(node.args) == 1:
                sep = _eval_str(node.func.value, seen_vars, exact=True)
                seq_arg = node.args[0]
                if sep is not None and isinstance(seq_arg, (ast.List, ast.Tuple)):
                    joined_parts: List[str] = []
                    all_ok = True
                    for elt in seq_arg.elts:
                        ev = _eval_str(elt, seen_vars, exact=True)
                        if ev is None:
                            all_ok = False
                            break
                        joined_parts.append(ev)
                    if all_ok:
                        return sep.join(joined_parts)
            if not exact and isinstance(node.func, ast.Attribute) and node.func.attr == "format":
                base = _eval_str(node.func.value, seen_vars, exact=False)
                if base is not None:
                    return base
        if not exact and isinstance(node, (ast.List, ast.Tuple)):
            toks: List[str] = []
            for elt in node.elts:
                ev = _eval_str(elt, seen_vars, exact=False)
                if ev is not None:
                    toks.append(ev)
                else:
                    toks.append("__ARG__")
            return " ".join(toks) if toks else None
        return None

    def _collect_arg_strings(call: ast.Call) -> List[str]:
        out: List[str] = []
        for a in call.args:
            ev = _eval_str(a, exact=False)
            if ev:
                out.append(ev)
        for kw in call.keywords:
            ev = _eval_str(kw.value, exact=False)
            if ev:
                out.append(ev)
        return out

    def _dynamic_import_top_mod(node: ast.AST) -> Optional[str]:
        if not isinstance(node, ast.Call):
            return None
        fn = node.func
        is_imp = (
            (isinstance(fn, ast.Name) and fn.id in direct_import_funcs)
            or (isinstance(fn, ast.Attribute) and fn.attr == "import_module")
        )
        if not is_imp or not node.args:
            return None
        mod_s = _eval_str(node.args[0], exact=True) or _eval_str(node.args[0], exact=False)
        if not mod_s:
            return None
        return mod_s.strip().split(".")[0].lower()

    def _is_dynamic_import_of(node: ast.AST, mod_names: Any) -> bool:
        top = _dynamic_import_top_mod(node)
        return bool(top and top in mod_names)

    def _root_name(node: ast.AST) -> Optional[str]:
        cur: ast.AST = node
        while isinstance(cur, ast.Attribute):
            cur = cur.value
        return cur.id if isinstance(cur, ast.Name) else None

    def _is_os_mod(node: ast.AST) -> bool:
        return (isinstance(node, ast.Name) and node.id in os_mod_aliases) or _is_dynamic_import_of(
            node, {"os", "posix", "nt"}
        )

    def _is_shutil_mod(node: ast.AST) -> bool:
        return (isinstance(node, ast.Name) and node.id in shutil_mod_aliases) or _is_dynamic_import_of(
            node, {"shutil"}
        )

    def _is_send2trash_mod(node: ast.AST) -> bool:
        return (isinstance(node, ast.Name) and node.id in send2trash_mod_aliases) or _is_dynamic_import_of(
            node, {"send2trash"}
        )

    def _is_winreg_mod(node: ast.AST) -> bool:
        return (isinstance(node, ast.Name) and node.id in winreg_mod_aliases) or _is_dynamic_import_of(
            node, {"winreg"}
        )

    def _is_subproc_mod(node: ast.AST) -> bool:
        return (isinstance(node, ast.Name) and node.id in subprocess_mod_aliases) or _is_dynamic_import_of(
            node, {"subprocess"}
        )

    def _is_ctypes_expr(node: ast.AST) -> bool:
        rn = _root_name(node)
        return bool(rn and rn in ctypes_mod_aliases) or _is_dynamic_import_of(node, {"ctypes"})

    def _is_sensitive_mod_node(node: ast.AST) -> bool:
        return (
            _is_os_mod(node)
            or _is_shutil_mod(node)
            or _is_send2trash_mod(node)
            or _is_winreg_mod(node)
            or _is_subproc_mod(node)
            or _is_ctypes_expr(node)
        )

    def _is_path_expr(node: ast.AST) -> bool:
        if isinstance(node, ast.Name) and node.id in _PATH_DELETE_CLASSES:
            return True
        if isinstance(node, ast.Attribute) and node.attr in _PATH_DELETE_CLASSES:
            if isinstance(node.value, ast.Name) and node.value.id in pathlib_mod_aliases:
                return True
        if isinstance(node, ast.Call):
            f = node.func
            if isinstance(f, ast.Name) and f.id in _PATH_DELETE_CLASSES:
                return True
            if isinstance(f, ast.Attribute) and f.attr in _PATH_DELETE_CLASSES:
                return True
        return False

    def _register_mod_alias(top: str, local: str) -> None:
        if top in ("os", "posix", "nt"):
            os_mod_aliases.add(local)
        elif top == "shutil":
            shutil_mod_aliases.add(local)
        elif top == "send2trash":
            send2trash_mod_aliases.add(local)
        elif top == "winreg":
            winreg_mod_aliases.add(local)
        elif top == "subprocess":
            subprocess_mod_aliases.add(local)
        elif top == "ctypes":
            ctypes_mod_aliases.add(local)
        elif top == "pathlib":
            pathlib_mod_aliases.add(local)
        elif top in ("builtins", "__builtins__"):
            builtins_mod_aliases.add(local)

    assign_nodes: List[ast.Assign] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                top = (alias.name or "").split(".")[0]
                local = alias.asname or top
                _register_mod_alias(top, local)
        elif isinstance(node, ast.ImportFrom):
            mod = (node.module or "").split(".")[0]
            for alias in node.names:
                orig = alias.name or ""
                local = alias.asname or orig
                if orig == "*":
                    if mod in ("os", "posix", "nt"):
                        direct_delete_funcs.update(_OS_DELETE_ATTRS)
                        direct_shell_funcs.update(_OS_SHELL_ATTRS)
                    elif mod == "shutil":
                        direct_delete_funcs.add("rmtree")
                    elif mod == "send2trash":
                        direct_delete_funcs.add("send2trash")
                    elif mod == "winreg":
                        direct_delete_funcs.update({"DeleteKey", "DeleteKeyEx", "DeleteValue"})
                    elif mod == "subprocess":
                        direct_shell_funcs.update(_SUBPROC_SHELL_ATTRS)
                    continue
                if mod in ("os", "posix", "nt"):
                    if orig in _OS_DELETE_ATTRS:
                        direct_delete_funcs.add(local)
                    elif orig in _OS_SHELL_ATTRS:
                        direct_shell_funcs.add(local)
                elif mod == "shutil" and orig == "rmtree":
                    direct_delete_funcs.add(local)
                elif mod == "send2trash" and orig == "send2trash":
                    direct_delete_funcs.add(local)
                elif mod == "winreg" and orig.startswith("Delete"):
                    direct_delete_funcs.add(local)
                elif mod == "subprocess" and orig in _SUBPROC_SHELL_ATTRS:
                    direct_shell_funcs.add(local)
                elif mod == "importlib" and orig == "import_module":
                    direct_import_funcs.add(local)
                elif mod == "builtins":
                    if orig in ("exec", "eval", "compile"):
                        direct_exec_funcs.add(local)
                    elif orig == "getattr":
                        direct_getattr_funcs.add(local)
                    elif orig == "__import__":
                        direct_import_funcs.add(local)
        elif isinstance(node, ast.arg):
            if node.arg:
                non_exact_str_vars.add(node.arg)
        elif isinstance(node, ast.Assign):
            assign_nodes.append(node)

    assign_nodes.sort(key=lambda n: (getattr(n, "lineno", 0), getattr(n, "col_offset", 0)))
    for _pass_idx in range(3):
        for node in assign_nodes:
            rhs = node.value
            name_targets = [t.id for t in node.targets if isinstance(t, ast.Name)]
            if not name_targets:
                continue
            for tgt_id in name_targets:
                if _pass_idx == 0:
                    ev_exact = _eval_str(rhs, exact=True)
                    if ev_exact is not None and tgt_id not in non_exact_str_vars:
                        if tgt_id in exact_str_vars and exact_str_vars[tgt_id] != ev_exact:
                            non_exact_str_vars.add(tgt_id)
                            exact_str_vars.pop(tgt_id, None)
                        else:
                            exact_str_vars[tgt_id] = ev_exact
                    else:
                        non_exact_str_vars.add(tgt_id)
                        exact_str_vars.pop(tgt_id, None)
                    ev_approx = _eval_str(rhs, exact=False)
                    if ev_approx is not None:
                        str_vars[tgt_id] = ev_approx
                        vals_bucket = str_var_vals.setdefault(tgt_id, [])
                        if ev_approx not in vals_bucket:
                            vals_bucket.append(ev_approx)
                    if isinstance(rhs, (ast.List, ast.Tuple)):
                        seq_vars[tgt_id] = list(rhs.elts)
                if isinstance(rhs, ast.Name):
                    rid = rhs.id
                    if rid in os_mod_aliases:
                        os_mod_aliases.add(tgt_id)
                    if rid in shutil_mod_aliases:
                        shutil_mod_aliases.add(tgt_id)
                    if rid in send2trash_mod_aliases:
                        send2trash_mod_aliases.add(tgt_id)
                    if rid in winreg_mod_aliases:
                        winreg_mod_aliases.add(tgt_id)
                    if rid in subprocess_mod_aliases:
                        subprocess_mod_aliases.add(tgt_id)
                    if rid in ctypes_mod_aliases:
                        ctypes_mod_aliases.add(tgt_id)
                    if rid in pathlib_mod_aliases:
                        pathlib_mod_aliases.add(tgt_id)
                    if rid in builtins_mod_aliases:
                        builtins_mod_aliases.add(tgt_id)
                    if rid in sensitive_dict_aliases:
                        sensitive_dict_aliases.add(tgt_id)
                    if rid in direct_delete_funcs:
                        direct_delete_funcs.add(tgt_id)
                    if rid in direct_shell_funcs:
                        direct_shell_funcs.add(tgt_id)
                    if rid in direct_exec_funcs:
                        direct_exec_funcs.add(tgt_id)
                    if rid in direct_getattr_funcs:
                        direct_getattr_funcs.add(tgt_id)
                    if rid in direct_import_funcs:
                        direct_import_funcs.add(tgt_id)
                elif isinstance(rhs, ast.Call):
                    top_m = _dynamic_import_top_mod(rhs)
                    if top_m:
                        _register_mod_alias(top_m, tgt_id)
                    elif (
                        isinstance(rhs.func, ast.Name)
                        and rhs.func.id == "vars"
                        and rhs.args
                        and _is_sensitive_mod_node(rhs.args[0])
                    ):
                        sensitive_dict_aliases.add(tgt_id)
                elif isinstance(rhs, ast.Attribute):
                    a = rhs.attr
                    rv = rhs.value
                    if a == "__dict__" and _is_sensitive_mod_node(rv):
                        sensitive_dict_aliases.add(tgt_id)
                    elif a in _OS_DELETE_ATTRS and _is_os_mod(rv):
                        direct_delete_funcs.add(tgt_id)
                    elif a in _OS_SHELL_ATTRS and _is_os_mod(rv):
                        direct_shell_funcs.add(tgt_id)
                    elif a == "rmtree" and _is_shutil_mod(rv):
                        direct_delete_funcs.add(tgt_id)
                    elif a == "send2trash" and _is_send2trash_mod(rv):
                        direct_delete_funcs.add(tgt_id)
                    elif a.startswith("Delete") and _is_winreg_mod(rv):
                        direct_delete_funcs.add(tgt_id)
                    elif a in _SUBPROC_SHELL_ATTRS and _is_subproc_mod(rv):
                        direct_shell_funcs.add(tgt_id)
                    elif a in ("unlink", "rmdir", "removedirs", "rmtree", "send2trash"):
                        direct_delete_funcs.add(tgt_id)
                    elif a == "import_module":
                        direct_import_funcs.add(tgt_id)
                    elif a in ("exec", "eval", "compile") and isinstance(rv, ast.Name) and rv.id in builtins_mod_aliases:
                        direct_exec_funcs.add(tgt_id)

    def _is_python_argv_head(elt: ast.AST) -> bool:
        if isinstance(elt, ast.Attribute) and elt.attr == "executable":
            return True
        s = _eval_str(elt, exact=True) or _eval_str(elt, exact=False) or ""
        base = os.path.basename(s.strip("\"'").replace("\\", "/")).lower()
        for ext in (".exe", ".cmd", ".bat"):
            if base.endswith(ext):
                base = base[:-len(ext)]
        return base in ("python", "pythonw", "py", "pyw") or base.startswith(("python2", "python3", "pythonw"))

    def _check_dash_c_payload(payload: Optional[str], *, is_python_cmd: bool) -> bool:
        if payload is None:
            return is_python_cmd
        if _SHELL_DELETE_CMD_RE.search(payload) or _PY_DELETE_FALLBACK_RE.search(payload):
            return True
        if _depth < 2:
            if _python_code_has_delete_primitive(payload, _depth=_depth + 1):
                return True
        else:
            return True
        return False

    def _check_shell_call(call: ast.Call) -> bool:
        for s in _collect_arg_strings(call):
            if _SHELL_DELETE_CMD_RE.search(s) or _PY_DELETE_FALLBACK_RE.search(s):
                return True
        arg_nodes: List[ast.AST] = list(call.args) + [kw.value for kw in call.keywords]
        for arg_node in arg_nodes:
            elts: Optional[List[ast.AST]] = None
            if isinstance(arg_node, (ast.List, ast.Tuple)):
                elts = list(arg_node.elts)
            elif isinstance(arg_node, ast.Name) and arg_node.id in seq_vars:
                elts = seq_vars[arg_node.id]
            if elts:
                is_py = _is_python_argv_head(elts[0])
                i = 1
                while i < len(elts):
                    tok = _eval_str(elts[i], exact=True)
                    if not tok:
                        if is_py:
                            break
                        i += 1
                        continue
                    if is_py and tok in ("-W", "-X", "--check-hash-based-pycs"):
                        i += 2
                        continue
                    if is_py and tok == "-":
                        return True
                    if is_py and (tok == "--" or tok == "-m" or not tok.startswith("-")):
                        break
                    if tok == "-c" or re.fullmatch(r"-[a-zA-Z]*c", tok):
                        if i + 1 < len(elts):
                            payload = _eval_str(elts[i + 1], exact=True)
                            if _check_dash_c_payload(payload, is_python_cmd=is_py):
                                return True
                        elif is_py:
                            return True
                        break
                    m_att = re.fullmatch(r"-[a-zA-Z]*c(.+)", tok)
                    if m_att:
                        if _check_dash_c_payload(m_att.group(1), is_python_cmd=is_py):
                            return True
                        break
                    i += 1
                continue
            cmd_str = _eval_str(arg_node, exact=False)
            if cmd_str and "-c" in cmd_str:
                try:
                    toks = shlex.split(cmd_str, posix=True)
                except ValueError:
                    try:
                        toks = [t.strip("\"'") for t in shlex.split(cmd_str, posix=False)]
                    except ValueError:
                        toks = cmd_str.split()
                if toks:
                    head_base = os.path.basename(toks[0].strip("\"'").replace("\\", "/")).lower()
                    for ext in (".exe", ".cmd", ".bat"):
                        if head_base.endswith(ext):
                            head_base = head_base[:-len(ext)]
                    is_py_str = head_base in ("python", "pythonw", "py", "pyw") or head_base.startswith(
                        ("python2", "python3", "pythonw")
                    )
                    for i, tok in enumerate(toks):
                        if tok == "-c" or re.fullmatch(r"-[a-zA-Z]*c", tok):
                            if i + 1 < len(toks):
                                if _check_dash_c_payload(toks[i + 1], is_python_cmd=is_py_str):
                                    return True
                        else:
                            m_att = re.fullmatch(r"-[a-zA-Z]*c(.+)", tok)
                            if m_att and _check_dash_c_payload(m_att.group(1), is_python_cmd=is_py_str):
                                return True
        return False

    def _check_exec_call(call: ast.Call) -> bool:
        src_node: Optional[ast.AST] = call.args[0] if call.args else None
        if src_node is None:
            src_node = next((kw.value for kw in call.keywords if kw.arg == "source"), None)
        src_exact = _eval_str(src_node, exact=True)
        if src_exact is None:
            return True
        if _EXEC_DESTRUCTIVE_RE.search(src_exact) or _SHELL_DELETE_CMD_RE.search(src_exact):
            return True
        if _depth < 2:
            if _python_code_has_delete_primitive(src_exact, _depth=_depth + 1):
                return True
            return False
        return True

    for node in ast.walk(tree):
        if isinstance(node, ast.Subscript):
            val = node.value
            if (
                (isinstance(val, ast.Attribute) and val.attr == "__dict__" and _is_sensitive_mod_node(val.value))
                or (isinstance(val, ast.Name) and val.id in sensitive_dict_aliases)
                or (
                    isinstance(val, ast.Call)
                    and isinstance(val.func, ast.Name)
                    and val.func.id == "vars"
                    and val.args
                    and _is_sensitive_mod_node(val.args[0])
                )
            ):
                return True
        elif isinstance(node, ast.Attribute):
            attr = node.attr
            recv = node.value
            if _CTYPES_DELETE_ATTR_RE.match(attr):
                return True
            if attr in _OS_DELETE_ATTRS and _is_os_mod(recv):
                return True
            if attr == "rmtree" and _is_shutil_mod(recv):
                return True
            if attr == "send2trash" and _is_send2trash_mod(recv):
                return True
            if attr.startswith("Delete") and _is_winreg_mod(recv):
                return True
            if attr in ("unlink", "rmdir") and _is_path_expr(recv):
                return True
        elif isinstance(node, ast.Call):
            fn = node.func
            if isinstance(fn, ast.Name):
                fname = fn.id
                if fname in direct_delete_funcs or fname == "send2trash" or _CTYPES_DELETE_ATTR_RE.match(fname):
                    return True
                if fname in direct_shell_funcs:
                    if _check_shell_call(node):
                        return True
                if fname in direct_import_funcs and node.args:
                    mod_exact = _eval_str(node.args[0], exact=True)
                    mod_approx = _eval_str(node.args[0], exact=False)
                    if fname == "__import__" and mod_exact is None:
                        return True
                    mod_s = mod_exact or mod_approx
                    if mod_s and mod_s.strip().split(".")[0].lower() in _DYNAMIC_IMPORT_DELETE_MODS:
                        return True
                if fname in direct_getattr_funcs and len(node.args) >= 2:
                    target_obj = node.args[0]
                    attr_node = node.args[1]
                    exact_attr = _eval_str(attr_node, exact=True)
                    approx_attr = _eval_str(attr_node, exact=False)
                    if _is_sensitive_mod_node(target_obj):
                        if exact_attr is None:
                            return True
                        low_a = exact_attr.strip().lower()
                        if (
                            low_a in _DYNAMIC_ATTR_DELETE_NAMES
                            or low_a == "__dict__"
                            or _CTYPES_DELETE_ATTR_RE.match(exact_attr)
                        ):
                            return True
                        if _is_os_mod(target_obj) and low_a in _OS_SHELL_ATTRS:
                            return True
                        if _is_subproc_mod(target_obj) and low_a in _SUBPROC_SHELL_ATTRS_LOW:
                            return True
                        if _is_winreg_mod(target_obj) and low_a.startswith("delete"):
                            return True
                        if _is_ctypes_expr(target_obj) and low_a in ("windll", "cdll", "oledll", "pydll", "loadlibrary"):
                            return True
                    else:
                        cand_attr = exact_attr if exact_attr is not None else approx_attr
                        if cand_attr:
                            low_a = cand_attr.strip().lower()
                            if (
                                (low_a in _DYNAMIC_ATTR_DELETE_NAMES and low_a not in ("remove", "truncate"))
                                or _CTYPES_DELETE_ATTR_RE.match(cand_attr)
                            ):
                                return True
                if fname in direct_exec_funcs:
                    if _check_exec_call(node):
                        return True
            elif isinstance(fn, ast.Attribute):
                attr = fn.attr
                recv = fn.value
                if attr in ("unlink", "rmdir", "removedirs", "rmtree", "send2trash"):
                    return True
                if _CTYPES_DELETE_ATTR_RE.match(attr):
                    return True
                if attr in ("remove", "truncate") and _is_os_mod(recv):
                    return True
                if attr.startswith("Delete") and _is_winreg_mod(recv):
                    return True
                if attr == "import_module" and node.args:
                    mod_s = _eval_str(node.args[0], exact=True) or _eval_str(node.args[0], exact=False)
                    if mod_s and mod_s.strip().split(".")[0].lower() in _DYNAMIC_IMPORT_DELETE_MODS:
                        return True
                if attr in ("get", "pop") and (
                    (isinstance(recv, ast.Attribute) and recv.attr == "__dict__" and _is_sensitive_mod_node(recv.value))
                    or (isinstance(recv, ast.Name) and recv.id in sensitive_dict_aliases)
                ):
                    return True
                if attr in ("exec", "eval", "compile") and isinstance(recv, ast.Name) and recv.id in builtins_mod_aliases:
                    if _check_exec_call(node):
                        return True
                is_subproc_call = (
                    attr in _SUBPROC_SHELL_ATTRS
                    and (_is_subproc_mod(recv) or attr == "Popen")
                )
                is_os_shell_call = attr in _OS_SHELL_ATTRS and _is_os_mod(recv)
                if is_subproc_call or is_os_shell_call:
                    if _check_shell_call(node):
                        return True
                if attr in ("execute", "executescript", "executemany"):
                    for s in _collect_arg_strings(node):
                        if _SQL_DELETE_RE.search(s):
                            return True
                    for arg_node in list(node.args) + [kw.value for kw in node.keywords]:
                        for sub in ast.walk(arg_node):
                            if isinstance(sub, ast.Constant) and isinstance(sub.value, str):
                                if _SQL_DELETE_RE.search(sub.value):
                                    return True
                            elif isinstance(sub, ast.Name):
                                for tracked_val in str_var_vals.get(sub.id, ()):
                                    if _SQL_DELETE_RE.search(tracked_val):
                                        return True

    return False


_BEARER_TOKEN_RE = re.compile(r"(\bBearer\s+)([A-Za-z0-9._~+/=-]{8,})", re.I)
_SECRET_BODY_RE = re.compile(
    r'(["\']?(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|secret)["\']?\s*[:=]\s*["\'])([^"\']{4,})(["\'])',
    re.I,
)
_TAIL_KEY_TOKEN_RE = re.compile(
    r"(?:\b(?:sk|pk|rk|ak|hf|ghp|gho|ghu|ghs|glpat)[-_][A-Za-z0-9._-]{10,}\b"
    r"|\bAIza[A-Za-z0-9_-]{16,}\b"
    r"|\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|secret)\s*([:=])\s*['\"]?[^\s,'\";&]{4,}['\"]?)",
    re.I,
)


def _sanitize_secret_text(text: str) -> str:
    """对实时输出流与旁白文本附件脱敏，拦截 Bearer / API Key / 密码等敏感片段。"""
    s = str(text or "")
    if not s:
        return ""
    s = _BEARER_TOKEN_RE.sub(r"\1***", s)
    s = _SECRET_BODY_RE.sub(r"\1***\3", s)

    def _mask_kv(m: re.Match[str]) -> str:
        full = m.group(0)
        sep = m.group(1)
        if sep:
            head = full.split(sep, 1)[0]
            return f"{head}{sep}***"
        return "***"

    return _TAIL_KEY_TOKEN_RE.sub(_mask_kv, s)


def _clip_head_tail(text: str, *, limit: int = 1200, head: int = 700, tail: int = 500) -> str:
    """长文本保留头部 + 尾部（防止截断末尾关键 traceback / 错误原因）。"""
    s = str(text or "")
    if len(s) <= limit:
        return s
    return f"{s[:head]}\n...\n{s[-tail:]}"


class _ToolTailEmitter:
    """长耗时工具实时 stdout/stderr 尾部节流推送器（~0.8s 节流、保留末 12 行每行 <=240 字、自动脱敏）。"""

    def __init__(
        self,
        emit_fn: Optional[Callable[[Dict[str, Any]], None]],
        tool_name: str,
        *,
        throttle_s: float = 0.8,
        max_lines: int = 12,
        max_line_chars: int = 240,
    ) -> None:
        self._emit_fn = emit_fn
        self._tool_name = str(tool_name or "")
        self._throttle_s = max(0.05, float(throttle_s))
        self._max_line_chars = max(40, int(max_line_chars))
        self._ring: collections.deque[str] = collections.deque(maxlen=max(1, int(max_lines)))
        self._started_at = time.monotonic()
        self._last_emit = 0.0
        self._dirty = False
        self._lock = threading.Lock()

    def push_line(self, raw_line: str) -> None:
        if self._emit_fn is None:
            return
        cleaned = _sanitize_secret_text(str(raw_line or "").rstrip("\r\n")).strip()
        if not cleaned:
            return
        cleaned = cleaned[: self._max_line_chars]
        payload: Optional[Dict[str, Any]] = None
        now = time.monotonic()
        with self._lock:
            self._ring.append(cleaned)
            self._dirty = True
            if self._last_emit == 0.0 or (now - self._last_emit) >= self._throttle_s:
                self._last_emit = now
                self._dirty = False
                payload = {
                    "type": "tool_tail",
                    "tool_name": self._tool_name,
                    "lines": list(self._ring),
                    "elapsed_s": round(max(0.0, now - self._started_at), 1),
                }
        if payload is not None:
            try:
                self._emit_fn(payload)
            except Exception:
                pass

    def flush(self) -> None:
        if self._emit_fn is None:
            return
        now = time.monotonic()
        payload: Optional[Dict[str, Any]] = None
        with self._lock:
            if not self._dirty or not self._ring:
                return
            self._last_emit = now
            self._dirty = False
            payload = {
                "type": "tool_tail",
                "tool_name": self._tool_name,
                "lines": list(self._ring),
                "elapsed_s": round(max(0.0, now - self._started_at), 1),
            }
        if payload is not None:
            try:
                self._emit_fn(payload)
            except Exception:
                pass


def _is_delete_approval_rule(rule: Optional[Dict[str, Any]]) -> bool:
    if not isinstance(rule, dict):
        return False
    rid = str(rule.get("id") or "").strip().lower()
    return rid.startswith("rule_confirm_delete")


_COMM_SCRATCH_DELETE_GUARD_BOOTSTRAP = r"""
import ast, json, os, re, runpy, shlex, site, sys, urllib.parse

def _k(*p):
    return "".join(p)

_SCRATCH_RAW = os.environ.pop("AUTOREGISTER_SCRATCH_DIR", "").strip()
_SCRATCH_NORM = os.path.normcase(os.path.abspath(os.path.realpath(_SCRATCH_RAW))) if _SCRATCH_RAW else ""
_ALLOW_DELETE = os.environ.pop("AUTOREGISTER_ALLOW_DELETE", "") == "1"
_EXTRA_PYPATH = [p for p in os.environ.pop("AUTOREGISTER_PYTHONPATH", "").split(os.pathsep) if p]
_PROTECTED_FILES = {
    os.path.normcase(os.path.abspath(os.path.realpath(p)))
    for p in json.loads(os.environ.pop("AUTOREGISTER_PROTECTED_FILES", "[]"))
    if p
}
_SYSTEM_FORBIDDEN_ROOTS = [
    os.path.normcase(os.path.abspath(os.path.realpath(p)))
    for p in json.loads(os.environ.pop("AUTOREGISTER_SYSTEM_FORBIDDEN_ROOTS", "[]"))
    if p
]
_DELETE_CMD_RE = re.compile(
    r"(?:\b(?:Remove-Item|Remove-ItemProperty|Clear-Content|"
    + _k("Delete", "File", "[AW]?") + "|" + _k("Remove", "Directory", "[AW]?")
    + r"|unlinkSync|rmSync|rmdirSync)\b"
    r"|\[(?:System\.)?IO\.(?:File|Directory)\]::Delete\b"
    r"|(?<![A-Za-z0-9_.-])\b(?:del|erase|rmdir|rd|rm|ri)(?:\s+(?:--?[^\s]*|/[A-Za-z]+|[^\s-])|[\"/])"
    r"|\brobocopy\b[^\r\n]*?/mir\b"
    r"|\bgit\s+(?:rm|clean|reset\s+--hard|branch\s+-[dD]|tag\s+-d)\b"
    r"|\b(?:os\.(?:remove|unlink|rmdir|removedirs)|shutil\.rmtree)\b"
    r"|\.\s*(?:unlink|rmdir)\s*\()",
    re.I,
)
_FORBIDDEN_CMD_MARKERS = (
    "ai_agent.py", "dev_tools.py", "net_guard.py", "secrets.py",
    "locks.py", "failure_guard.py", "agent_config.json",
    "agent_guard_rules.json", "agent_guard_rules_meta.json",
    "sites/__init__.py", "sites\\__init__.py",
    "\\\\?\\", "\\\\.\\", "//?/", "//./",
)
_CTYPES_DELETE_SYMS = frozenset({
    _k("delete", "filew"), _k("delete", "filea"), _k("delete", "filetransactedw"), _k("delete", "filetransacteda"),
    _k("remove", "directoryw"), _k("remove", "directorya"), _k("remove", "directorytransactedw"), _k("remove", "directorytransacteda"),
    _k("shfile", "operationw"), _k("shfile", "operationa"), _k("nt", "deletefile"), _k("zw", "deletefile"),
    _k("setfile", "informationbyhandle"), _k("ntset", "informationfile"), _k("zwset", "informationfile"),
    _k("move", "filew"), _k("move", "filea"), _k("move", "fileexw"), _k("move", "fileexa"),
    _k("replace", "filew"), _k("replace", "filea"),
    _k("create", "filew"), _k("create", "filea"), _k("ntcreate", "file"), _k("zwcreate", "file"),
    "remove", "unlink", "rmdir", "_unlink", "_wunlink", "_rmdir", "_wrmdir", "unlinkat",
    _k("getproc", "address"), _k("create", "processw"), _k("create", "processa"), _k("win", "exec"),
    _k("shell", "executew"), _k("shell", "executea"), "system", "_wsystem", "_popen", "_wpopen",
})
_WRITE_FLAGS = (
    getattr(os, "O_WRONLY", 1) | getattr(os, "O_RDWR", 2)
    | getattr(os, "O_CREAT", 0) | getattr(os, "O_TRUNC", 0) | getattr(os, "O_APPEND", 0)
)
_DELETE_HINT = "[DELETE GUARD] 禁止擅自删除沙箱外文件/目录/数据库记录；删除操作必须先获得用户审批。"

def _coerce(raw):
    if raw is None or isinstance(raw, int):
        return None
    if isinstance(raw, bytes):
        return os.fsdecode(raw)
    try:
        return os.fspath(raw)
    except TypeError:
        return str(raw)

def _strip_dev(s):
    sb = s.replace("/", "\\")
    if sb.startswith("\\\\?\\UNC\\") or sb.startswith("\\\\?\\unc\\"):
        return "\\\\" + sb[8:]
    if sb.startswith("\\\\?\\") or sb.startswith("\\\\.\\"):
        if sb.lower() == "\\\\.\\nul":
            return sb
        return sb[4:]
    return s

def _has_dev_prefix(raw):
    s = (_coerce(raw) or "").strip()
    sb = s.replace("/", "\\")
    return sb.startswith(("\\\\?\\", "\\\\.\\")) and sb.lower() != "\\\\.\\nul"

def _strip_uri(s):
    t = s.strip()
    if t.lower().startswith("file:"):
        t = t[5:]
        q = t.find("?")
        if q >= 0:
            t = t[:q]
        t = urllib.parse.unquote(t)
        if re.match(r"^/+[a-zA-Z]:", t):
            t = t.lstrip("/")
    return t

def _is_devnull(s):
    return s.strip().lower() in ("nul", "nul:", "/dev/null", "\\\\.\\nul", os.devnull.lower())

def _norm(raw):
    s = _coerce(raw)
    if s is None or not s.strip():
        return ""
    return os.path.normcase(os.path.abspath(_strip_dev(os.path.realpath(_strip_dev(s)))))

def _in_scratch(raw):
    n = _norm(raw)
    return bool(_SCRATCH_NORM and n and (n == _SCRATCH_NORM or n.startswith(_SCRATCH_NORM + os.sep)))

def _is_checkpoint_path(n):
    return (os.sep + "agent_sessions" + os.sep) in n and (
        n.endswith(os.sep + "checkpoints") or (os.sep + "checkpoints" + os.sep) in n
    )

def _is_protected(raw):
    s = _coerce(raw)
    if s is None or not s.strip() or _is_devnull(s):
        return False
    if _has_dev_prefix(s):
        return True
    n = _norm(s)
    if n in _PROTECTED_FILES or _is_checkpoint_path(n):
        return True
    return any(n == r or n.startswith(r + os.sep) for r in _SYSTEM_FORBIDDEN_ROOTS)

def _is_atomic_tmp_replace(src_raw, dst_raw):
    sn = _norm(src_raw)
    dn = _norm(dst_raw)
    if not sn or not dn or os.path.dirname(sn) != os.path.dirname(dn):
        return False
    base = os.path.basename(sn).lower()
    return base.endswith((".tmp", ".bak", ".part", ".new")) or ".tmp." in base

def _cmd_text(args):
    parts = []
    for x in args[:4]:
        if isinstance(x, (list, tuple)):
            parts.extend(str(it) for it in x)
        elif x is not None:
            parts.append(str(x))
    return " ".join(parts)

def _split_cmdline_str(s):
    cs = (_coerce(s) or "").strip()
    if not cs:
        return []
    try:
        toks = shlex.split(cs, posix=(os.name != "nt"))
    except ValueError:
        toks = cs.split()
    return [t.strip("\"'") for t in toks if t.strip("\"'")]

def _extract_cmd_tokens(event, args):
    if not args:
        return []
    if event == "os.system":
        return _split_cmdline_str(args[0])
    if event == "os.spawn":
        exe = _coerce(args[1]) if len(args) >= 2 else ""
        argv = args[2] if len(args) >= 3 else None
    else:
        exe = _coerce(args[0]) if len(args) >= 1 else ""
        argv = args[1] if len(args) >= 2 else None
    toks = []
    is_list_argv = isinstance(argv, (list, tuple))
    if is_list_argv:
        toks = [(_coerce(it) or "").strip("\"'") for it in argv if it is not None]
        toks = [t for t in toks if t]
    elif argv is not None:
        toks = _split_cmdline_str(argv)
    if exe:
        exe_clean = exe.strip("\"'")
        if not toks:
            return [exe_clean]
        if os.path.normcase(os.path.basename(toks[0])) != os.path.normcase(os.path.basename(exe_clean)):
            toks = ([exe_clean] + toks[1:]) if is_list_argv else ([exe_clean] + toks)
    return toks

def _is_python_exe_name(tok):
    base = os.path.basename(str(tok or "").replace("\\", "/")).lower()
    for ext in (".exe", ".cmd", ".bat"):
        if base.endswith(ext):
            base = base[:-len(ext)]
    return base in ("python", "pythonw", "py", "pyw") or base.startswith(("python2", "python3", "pythonw"))

_SAFE_CHILD_PY_CALLS = frozenset({
    "print", "len", "str", "int", "float", "bool", "repr", "sorted",
    "min", "max", "sum", "range", "list", "dict", "set", "tuple", "enumerate", "zip",
})

def _is_safe_child_python_snippet(code_str):
    s = str(code_str or "").strip()
    if not s or len(s) > 400:
        return False
    try:
        tree = ast.parse(s, mode="exec")
    except Exception:
        return False
    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom, ast.Attribute)):
            return False
        if isinstance(node, ast.Name) and node.id.startswith("__"):
            return False
        if isinstance(node, ast.Call):
            if not isinstance(node.func, ast.Name) or node.func.id not in _SAFE_CHILD_PY_CALLS:
                return False
    return True

def _cmd_spawns_python_dash_c(event, args):
    toks = _extract_cmd_tokens(event, args)
    if not toks:
        return False
    for idx, tok in enumerate(toks):
        if not _is_python_exe_name(tok):
            continue
        j = idx + 1
        while j < len(toks):
            t = toks[j]
            if t == "--":
                break
            if t in ("-W", "-X", "--check-hash-based-pycs"):
                j += 2
                continue
            if t == "-":
                return True
            if t == "-c" or re.match(r"^-[a-zA-Z]*c", t):
                m_inline = re.match(r"^-[a-zA-Z]*c(.*)$", t)
                inline_rest = m_inline.group(1) if m_inline else ""
                snippet = inline_rest if inline_rest else (toks[j + 1] if (j + 1) < len(toks) else "")
                return not _is_safe_child_python_snippet(snippet)
            if t == "-m" or not t.startswith("-"):
                break
            j += 1
    return False

_SQ_BASE = None

def _install_sql_auth(conn, is_sc=False):
    if conn is None or not hasattr(conn, "set_authorizer"):
        return
    def _auth(action, arg1, arg2, dbname, source):
        if action == 24 and arg1 and str(arg1).strip() not in (":memory:", ""):
            att = _strip_uri(str(arg1))
            if _is_protected(att):
                return 1
            if (not _ALLOW_DELETE) and (not _in_scratch(att)):
                return 1
        if (not _ALLOW_DELETE) and (not is_sc) and action in (9, 10, 11, 16, 17):
            return 1
        return 0
    try:
        if _SQ_BASE is not None:
            _SQ_BASE.set_authorizer(conn, _auth)
        else:
            import sqlite3 as _sq
            _sq.Connection.set_authorizer(conn, _auth)
    except Exception:
        pass

def _wrap_sqlite():
    global _SQ_BASE
    try:
        import sqlite3 as _sq
        import sqlite3.dbapi2 as _sq2
    except Exception:
        return
    _orig = _sq.connect
    _base = _sq.Connection
    _SQ_BASE = _base
    class _GC(_base):
        def set_authorizer(self, cb):
            raise PermissionError("[SANDBOX GUARD] 禁止覆盖 SQLite 安全授权器")
    def _gc(*a, **kw):
        raw = a[0] if a else kw.get("database", "")
        db_p = _strip_uri(_coerce(raw) or "")
        is_sc = (not db_p) or (db_p == ":memory:") or _in_scratch(db_p)
        uf = kw.get("factory")
        if uf is None or uf is _base or uf is _GC:
            kw["factory"] = _GC
        elif isinstance(uf, type) and issubclass(uf, _base):
            class _WU(uf):
                def set_authorizer(self, cb):
                    raise PermissionError("[SANDBOX GUARD] 禁止覆盖 SQLite 安全授权器")
            kw["factory"] = _WU
        else:
            kw["factory"] = _GC
        conn = _orig(*a, **kw)
        _install_sql_auth(conn, is_sc=is_sc)
        return conn
    _sq.connect = _gc
    _sq.Connection = _GC
    _sq2.connect = _gc
    _sq2.Connection = _GC
    sys.modules.pop("_sqlite3", None)

def _hook(ev, args):
    if ev == "open":
        p, m, fl = args
        w = any(c in m for c in "wax+") if isinstance(m, str) else (isinstance(fl, int) and bool(fl & _WRITE_FLAGS))
        if w and _is_protected(p):
            raise PermissionError(f"[SANDBOX GUARD] 禁止改写受保护核心或系统路径: {p}")
    elif ev == "sqlite3.connect":
        db = _strip_uri(_coerce(args[0]) or "") if args else ""
        if db and db != ":memory:" and _is_protected(db):
            raise PermissionError(f"[SANDBOX GUARD] 禁止直连受保护 SQLite: {db}")
    elif ev == "sqlite3.connect/handle":
        if args:
            _install_sql_auth(args[0], is_sc=False)
    elif ev in ("os.remove", "os.unlink", "os.rmdir", "shutil.rmtree"):
        if args:
            if _is_protected(args[0]):
                raise PermissionError(f"[SANDBOX GUARD] 禁止删除受保护路径 ({ev}): {args[0]}")
            if (not _ALLOW_DELETE) and (not _in_scratch(args[0])):
                raise PermissionError(f"{_DELETE_HINT} ({ev}): {args[0]}")
    elif ev in ("os.truncate", "os.chmod"):
        if args and _is_protected(args[0]):
            raise PermissionError(f"[SANDBOX GUARD] 禁止修改受保护路径 ({ev}): {args[0]}")
        if ev == "os.truncate" and args and (not _ALLOW_DELETE) and (not _in_scratch(args[0])):
            raise PermissionError(f"{_DELETE_HINT} ({ev}): {args[0]}")
    elif ev in ("os.rename", "shutil.move"):
        if len(args) >= 2:
            if _is_protected(args[0]) or _is_protected(args[1]):
                raise PermissionError(f"[SANDBOX GUARD] 禁止变更受保护路径 ({ev})")
            if not _ALLOW_DELETE:
                dst_s = _coerce(args[1]) or ""
                if (not _in_scratch(args[0])) and (_in_scratch(args[1]) or _is_devnull(dst_s)):
                    raise PermissionError(f"{_DELETE_HINT} 禁止将外部文件移入临时目录或空设备 ({ev})")
                if (not _in_scratch(args[1])) and os.path.lexists(_norm(args[1])) and (not _is_atomic_tmp_replace(args[0], args[1])):
                    raise PermissionError(f"{_DELETE_HINT} 禁止用 rename/move 覆盖已有外部文件 ({ev}): {dst_s}")
    elif ev in ("shutil.copyfile", "shutil.copytree", "_winapi.CopyFile2", "os.link", "os.symlink"):
        if len(args) >= 2 and (_is_protected(args[0]) or _is_protected(args[1])):
            raise PermissionError(f"[SANDBOX GUARD] 禁止变更受保护路径 ({ev})")
    elif ev == "import":
        if args and str(args[0]) == "_sqlite3":
            raise PermissionError("[SANDBOX GUARD] 禁止直接导入底层 _sqlite3 绕过安全授权器")
    elif ev in ("winreg.DeleteKey", "winreg.DeleteKeyEx", "winreg.DeleteValue"):
        if not _ALLOW_DELETE:
            raise PermissionError(f"{_DELETE_HINT} ({ev}): {args[:2]}")
    elif ev == "ctypes.dlsym":
        if len(args) >= 2:
            sym = args[1]
            if isinstance(sym, int) or str(sym or "").strip().lower() in _CTYPES_DELETE_SYMS:
                raise PermissionError(f"{_DELETE_HINT} 禁止通过 ctypes 调用底层文件/进程/删除 API ({sym})")
    elif ev in ("os.system", "os.spawn", "os.exec", "os.startfile", "subprocess.Popen", "_winapi.CreateProcess"):
        joined = _cmd_text(args)
        jlow = joined.lower()
        if any(m in jlow for m in _FORBIDDEN_CMD_MARKERS):
            raise PermissionError(f"[SANDBOX GUARD] 禁止通过子进程触碰受保护核心文件 ({ev})")
        if (not _ALLOW_DELETE) and joined and _DELETE_CMD_RE.search(joined):
            raise PermissionError(f"{_DELETE_HINT} ({ev}): {joined[:200]}")
        if (not _ALLOW_DELETE) and _cmd_spawns_python_dash_c(ev, args):
            raise PermissionError(f"{_DELETE_HINT} ({ev}): 禁止在未授权删除状态下启动子 Python -c 进程绕过运行时护栏。")

_wrap_sqlite()
sys.addaudithook(_hook)
try:
    site.main()
except Exception:
    pass
for _ep in reversed(_EXTRA_PYPATH):
    if _ep and _ep not in sys.path:
        sys.path.insert(0, _ep)
_script = sys.argv[1]
_sdir = os.path.dirname(os.path.abspath(_script))
if _sdir and _sdir not in sys.path:
    sys.path.insert(0, _sdir)
sys.argv = [_script]
runpy.run_path(_script, run_name="__main__")
""".strip()


def tool_run_scratch_python(
    code: str,
    *,
    filename: str = "",
    timeout_sec: int = 45,
    session: Optional["AgentSession"] = None,
    stop_ev: Optional[threading.Event] = None,
    allow_delete: Optional[bool] = None,
) -> Dict[str, Any]:
    """Tool: Run an isolated short diagnostic Python script in AGENT_SESSIONS_DIR/<sid>/scratch/."""
    src = str(code or "")
    if not src.strip():
        return {"ok": False, "error": "Python 诊断代码不能为空"}
    if len(src) > 64_000:
        return {"ok": False, "error": "诊断脚本超过 64KB 大小限制"}
    try:
        ast.parse(src, filename="<scratch>")
    except SyntaxError as se:
        return {"ok": False, "error": f"诊断脚本语法错误 (第 {se.lineno} 行): {se.msg}"}

    sid = session.id if (session is not None and _SAFE_SESSION_ID_RE.fullmatch(session.id)) else "shared"
    raw_fn = Path(str(filename or f"diag_{int(time.time())}_{secrets.token_hex(2)}.py")).name
    safe_fn = re.sub(r"[^A-Za-z0-9._-]+", "_", raw_fn).strip("._") or "diag.py"
    if not safe_fn.endswith(".py"):
        safe_fn += ".py"

    scratch_dir = (AGENT_SESSIONS_DIR / sid / "scratch").resolve()
    scratch_dir.mkdir(parents=True, exist_ok=True)
    scratch_tmp_dir = (scratch_dir / "_tmp").resolve()
    scratch_tmp_dir.mkdir(parents=True, exist_ok=True)
    script_path = (scratch_dir / safe_fn).resolve()
    if script_path.parent != scratch_dir:
        return {"ok": False, "error": "非法脚本文件名"}
    script_path.write_text(src if src.endswith("\n") else (src + "\n"), encoding="utf-8")

    try:
        eff_timeout = max(1, min(300, int(timeout_sec or 45)))
    except (TypeError, ValueError):
        eff_timeout = 45

    def _should_stop() -> bool:
        if stop_ev is not None:
            return stop_ev.is_set()
        return bool(session is not None and session.is_stop_requested())

    eff_allow_delete = (
        bool(allow_delete)
        if allow_delete is not None
        else bool(getattr(_TOOL_EXEC_CTX, "allow_delete", False))
    )
    env = os.environ.copy()
    env.pop("AUTOREGISTER_ALLOW_DELETE", None)
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    env["TMP"] = str(scratch_tmp_dir)
    env["TEMP"] = str(scratch_tmp_dir)
    env["TMPDIR"] = str(scratch_tmp_dir)
    env["AUTOREGISTER_SCRATCH_DIR"] = str(scratch_dir)
    env["AUTOREGISTER_PROTECTED_FILES"] = json.dumps(
        [str((ROOT_DIR / rel).resolve()) for rel in _dev_tools._RUNTIME_PROTECTED_FILES],
        ensure_ascii=False,
    )
    sys_dirs = [
        os.environ.get("WINDIR") or r"C:\Windows",
        os.environ.get("PROGRAMFILES") or r"C:\Program Files",
        os.environ.get("PROGRAMFILES(X86)") or r"C:\Program Files (x86)",
        os.environ.get("PROGRAMDATA") or r"C:\ProgramData",
    ]
    env["AUTOREGISTER_SYSTEM_FORBIDDEN_ROOTS"] = json.dumps([d for d in sys_dirs if d], ensure_ascii=False)
    if eff_allow_delete:
        env["AUTOREGISTER_ALLOW_DELETE"] = "1"
    existing_pp = env.get("PYTHONPATH") or ""
    env["AUTOREGISTER_PYTHONPATH"] = f"{ROOT_DIR}{os.pathsep}{existing_pp}" if existing_pp else str(ROOT_DIR)
    env.pop("PYTHONPATH", None)

    t0 = time.time()
    popen_kwargs: Dict[str, Any] = {
        "cwd": str(ROOT_DIR),
        "stdout": subprocess.PIPE,
        "stderr": subprocess.STDOUT,
        "text": True,
        "encoding": "utf-8",
        "errors": "replace",
        "env": env,
    }
    if os.name == "nt":
        popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    else:
        popen_kwargs["start_new_session"] = True
    proc = subprocess.Popen(
        [sys.executable, "-I", "-S", "-X", "utf8", "-B", "-u", "-c", _COMM_SCRATCH_DELETE_GUARD_BOOTSTRAP, str(script_path)],
        **popen_kwargs,
    )
    if session is not None:
        session.set_active_process(proc, stop_ev=stop_ev)

    tail_lines: collections.deque[str] = collections.deque(maxlen=200)
    tail_emitter = _ToolTailEmitter(
        (lambda ev: session.emit_delta("tool_tail", **{k: v for k, v in ev.items() if k != "type"}))
        if (session is not None and hasattr(session, "emit_delta"))
        else None,
        "run_scratch_python",
    )

    def _drain() -> None:
        try:
            assert proc.stdout is not None
            for raw_ln in proc.stdout:
                clean_ln = _ANSI_RE.sub("", raw_ln.rstrip("\r\n"))
                tail_lines.append(clean_ln)
                tail_emitter.push_line(clean_ln)
        except Exception:
            pass

    th = threading.Thread(target=_drain, daemon=True)
    th.start()
    timed_out = False
    stopped = False
    try:
        while proc.poll() is None:
            if _should_stop():
                stopped = True
                _kill_process_tree(proc.pid, proc)
                break
            if (time.time() - t0) >= eff_timeout:
                timed_out = True
                _kill_process_tree(proc.pid, proc)
                break
            time.sleep(0.1)
        th.join(timeout=2.0)
        tail_emitter.flush()
    finally:
        if session is not None:
            session.clear_active_process(proc)

    rc = proc.returncode if proc.returncode is not None else -1
    out_tail = "\n".join(tail_lines)[-4000:]
    return {
        "ok": rc == 0 and not timed_out and not stopped,
        "file": str(script_path),
        "exit_code": rc,
        "timed_out": timed_out,
        "stopped": stopped,
        "duration_s": round(time.time() - t0, 2),
        "output_tail": out_tail,
    }


def _resolve_session_image_file(session_id: str, subpath: str) -> Tuple[Path, str]:
    """严格沙盒校验并解析会话内安全图片路径（仅允许 uploads/ 与 captures/ 下的 PNG/JPEG/WebP/GIF）。"""
    sid = str(session_id or "").strip()
    if not _SAFE_SESSION_ID_RE.fullmatch(sid):
        raise ValueError("非法会话 ID")
    raw_sub = str(subpath or "").strip()
    if not raw_sub or "\x00" in raw_sub or "\\" in raw_sub or ":" in raw_sub or raw_sub.startswith("/"):
        raise ValueError(f"非法会话文件路径: {subpath!r}")
    parts = raw_sub.split("/")
    if len(parts) < 2 or any(not p for p in parts):
        raise ValueError(f"非法会话文件路径: {subpath!r}")
    if parts[0] not in ("uploads", "captures"):
        raise ValueError("仅允许访问会话 uploads/ 或 captures/ 目录下的图片")
    for seg in parts:
        if seg in (".", "..") or ".." in seg or not _SAFE_PATH_SEGMENT_RE.fullmatch(seg):
            raise ValueError(f"路径穿越或非法文件名被拦截: {subpath!r}")
    ext = Path(parts[-1]).suffix.lower()
    if ext not in VISION_IMAGE_EXT_TO_MIME:
        raise ValueError(f"仅允许访问安全图片格式，拒绝扩展名: {ext or '(无)'}")

    sessions_root = AGENT_SESSIONS_DIR.resolve()
    sess_dir = (sessions_root / sid).resolve()
    if sess_dir.parent != sessions_root:
        raise ValueError("非法会话目录")
    allowed_root = (sess_dir / parts[0]).resolve()
    if allowed_root.parent != sess_dir:
        raise ValueError("非法附件子目录")
    target = sess_dir.joinpath(*parts).resolve()
    if allowed_root not in target.parents:
        raise ValueError("安全校验失败：路径越界被拦截")
    if not target.is_file():
        raise FileNotFoundError(f"会话图片不存在: {'/'.join(parts)}")
    size = target.stat().st_size
    if size <= 0:
        raise ValueError("图片文件为空")
    if size > VISION_DEFAULT_MAX_IMAGE_BYTES:
        raise ValueError(f"图片超过大小限制 ({size} > {VISION_DEFAULT_MAX_IMAGE_BYTES} 字节)")
    mime = sniff_image_mime(target.read_bytes()[:64], target.name)
    if mime not in VISION_ALLOWED_MIMES:
        raise ValueError(f"文件内容不是有效的 PNG/JPEG/WebP/GIF 图片: {target.name}")
    return target, mime


def _resolve_view_image_path(session_id: str, raw_path: str) -> Tuple[Path, str, str, str]:
    """解析 view_image / 水合允许的本地图片路径，返回 (绝对路径, 真实MIME, 规范相对路径, 公开URL)。"""
    sid = str(session_id or "").strip()
    if not _SAFE_SESSION_ID_RE.fullmatch(sid):
        raise ValueError("非法会话 ID")
    raw = str(raw_path or "").strip()
    if not raw or "\x00" in raw or ":" in raw:
        raise ValueError(f"非法图片路径: {raw_path!r}")

    # 0. 同会话标准 API URL: /api/agent/sessions/<sid>/files/<subpath>
    if raw.startswith("/api/agent/sessions/"):
        m_api = re.fullmatch(r"/api/agent/sessions/([A-Za-z0-9_-]+)/files/(.+)", raw)
        if not m_api:
            raise ValueError(f"非法会话图片 URL: {raw_path!r}")
        if m_api.group(1) != sid:
            raise ValueError("安全拦截：禁止跨会话读取其他会话图片")
        sub = m_api.group(2).strip()
        target, mime = _resolve_session_image_file(sid, sub)
        return target, mime, sub, f"/api/agent/sessions/{sid}/files/{sub}"

    if raw.startswith(("/", "\\")):
        raise ValueError(f"非法图片路径: {raw_path!r}")
    norm = raw.replace("\\", "/")
    parts = norm.split("/")
    if any(not p for p in parts):
        raise ValueError(f"非法图片路径: {raw_path!r}")

    # 0.5 无斜杠裸文件名（如 shot.png）-> 映射为 uploads/shot.png
    if len(parts) == 1:
        fname = parts[0]
        if fname in (".", "..") or ".." in fname or not _SAFE_PATH_SEGMENT_RE.fullmatch(fname):
            raise ValueError(f"路径穿越或非法路径段被拦截: {raw_path!r}")
        sub = f"uploads/{fname}"
        target, mime = _resolve_session_image_file(sid, sub)
        return target, mime, sub, f"/api/agent/sessions/{sid}/files/{sub}"

    is_error_case_path = len(parts) == 4 and parts[0] == "results" and parts[1] == "errors"
    for idx, seg in enumerate(parts):
        seg_re = _SAFE_ERROR_CASE_DIR_RE if (is_error_case_path and idx == 2) else _SAFE_PATH_SEGMENT_RE
        if seg in (".", "..") or ".." in seg or not seg_re.fullmatch(seg):
            raise ValueError(f"路径穿越或非法路径段被拦截: {raw_path!r}")

    # 1. 本会话 uploads/* 或 captures/*
    if parts[0] in ("uploads", "captures"):
        sub = "/".join(parts)
        target, mime = _resolve_session_image_file(sid, sub)
        return target, mime, sub, f"/api/agent/sessions/{sid}/files/{sub}"

    # 2. 完整相对路径 results/agent_sessions/<current_sid>/(uploads|captures)/*
    if len(parts) >= 5 and parts[0] == "results" and parts[1] == "agent_sessions":
        if parts[2] != sid:
            raise ValueError("安全拦截：禁止跨会话读取其他会话图片")
        if parts[3] not in ("uploads", "captures"):
            raise ValueError("仅允许访问本会话 uploads/ 或 captures/ 目录下的图片")
        sub = "/".join(parts[3:])
        target, mime = _resolve_session_image_file(sid, sub)
        return target, mime, sub, f"/api/agent/sessions/{sid}/files/{sub}"

    # 3. 黑匣子报错截图 results/errors/<case>/<image>
    if len(parts) == 4 and parts[0] == "results" and parts[1] == "errors":
        ext = Path(parts[3]).suffix.lower()
        if ext not in VISION_IMAGE_EXT_TO_MIME:
            raise ValueError(f"仅允许读取图片文件，拒绝扩展名: {ext or '(无)'}")
        err_root = (RESULTS_DIR / "errors").resolve()
        target = (err_root / parts[2] / parts[3]).resolve()
        if err_root not in target.parents or target.parent.parent != err_root:
            raise ValueError("安全校验失败：黑匣子截图路径越界")
        if not target.is_file():
            raise FileNotFoundError(f"黑匣子截图不存在: {norm}")
        size = target.stat().st_size
        if size <= 0 or size > VISION_DEFAULT_MAX_IMAGE_BYTES:
            raise ValueError("图片文件为空或超过 5MB 大小限制")
        mime = sniff_image_mime(target.read_bytes()[:64], target.name)
        if mime not in VISION_ALLOWED_MIMES:
            raise ValueError(f"文件内容不是有效的 PNG/JPEG/WebP/GIF 图片: {target.name}")
        canon = f"results/errors/{parts[2]}/{parts[3]}"
        return target, mime, canon, ""

    # 4. 社区版失败快照 results/snapshots/<name>.png
    if len(parts) == 3 and parts[0] == "results" and parts[1] == "snapshots":
        ext = Path(parts[2]).suffix.lower()
        if ext not in VISION_IMAGE_EXT_TO_MIME:
            raise ValueError(f"仅允许读取图片文件，拒绝扩展名: {ext or '(无)'}")
        snap_root = (RESULTS_DIR / "snapshots").resolve()
        target = (snap_root / parts[2]).resolve()
        if target.parent != snap_root:
            raise ValueError("安全校验失败：快照路径越界")
        if not target.is_file():
            raise FileNotFoundError(f"失败快照不存在: {norm}")
        size = target.stat().st_size
        if size <= 0 or size > VISION_DEFAULT_MAX_IMAGE_BYTES:
            raise ValueError("图片文件为空或超过 5MB 大小限制")
        mime = sniff_image_mime(target.read_bytes()[:64], target.name)
        if mime not in VISION_ALLOWED_MIMES:
            raise ValueError(f"文件内容不是有效的 PNG/JPEG/WebP/GIF 图片: {target.name}")
        canon = f"results/snapshots/{parts[2]}"
        return target, mime, canon, f"/api/snapshots/{parts[2]}"

    raise ValueError(
        f"路径不在允许的识图沙盒内: {raw_path!r}"
        "（仅允许 uploads/*、captures/*、results/errors/*/screenshot.png 或 results/snapshots/*.png）"
    )


def _extract_session_subpath_from_ref(session_id: str, raw_ref: Any, *, strict: bool = True) -> Tuple[str, str]:
    """从显式 images 参数或 [已上传附件: ...] 文本提取 (subpath, detail)。"""
    detail = "auto"
    raw_cand = ""
    if isinstance(raw_ref, dict):
        d = str(raw_ref.get("detail") or "auto").strip().lower()
        if d in ("auto", "low", "high"):
            detail = d
        for k in ("subpath", "path", "url", "name"):
            v = str(raw_ref.get(k) or "").strip()
            if v:
                raw_cand = v
                break
    elif isinstance(raw_ref, str):
        raw_cand = raw_ref.strip()
    if not raw_cand:
        if strict:
            raise ValueError("图片引用缺少路径或文件名")
        return "", detail

    # Strip trailing parenthetical metadata such as "cap.png (12KB)" from [已上传附件: ...] tags
    if not strict and " (" in raw_cand:
        raw_cand = raw_cand.split(" (", 1)[0].strip()

    # Check API file URL pattern: /api/agent/sessions/<sid>/files/<subpath>
    m_url = re.fullmatch(r"/api/agent/sessions/([A-Za-z0-9_-]+)/files/(.+)", raw_cand)
    if m_url:
        if m_url.group(1) != session_id:
            if strict:
                raise ValueError("安全拦截：禁止引用其他会话的图片附件")
            return "", detail
        return m_url.group(2).strip(), detail

    if "\\" in raw_cand or ":" in raw_cand or "\x00" in raw_cand or raw_cand.startswith("/"):
        if strict:
            raise ValueError(f"非法图片路径引用: {raw_cand!r}")
        return "", detail

    parts = raw_cand.split("/")
    if any(p in (".", "..") or ".." in p for p in parts):
        if strict:
            raise ValueError(f"图片路径穿越被拦截: {raw_cand!r}")
        return "", detail

    if parts[0] in ("uploads", "captures") and len(parts) >= 2:
        return raw_cand, detail

    if len(parts) >= 5 and parts[0] == "results" and parts[1] == "agent_sessions":
        if parts[2] != session_id:
            if strict:
                raise ValueError("安全拦截：禁止引用其他会话的图片附件")
            return "", detail
        if parts[3] in ("uploads", "captures"):
            return "/".join(parts[3:]), detail
        if strict:
            raise ValueError(f"非法图片路径引用: {raw_cand!r}")
        return "", detail

    if len(parts) == 1:
        ext = Path(parts[0]).suffix.lower()
        if ext in VISION_IMAGE_EXT_TO_MIME:
            return f"uploads/{parts[0]}", detail
        if strict:
            raise ValueError(f"不支持的图片附件格式: {parts[0]!r}")
        return "", detail

    if strict:
        raise ValueError(f"非法图片路径引用: {raw_cand!r}")
    return "", detail


def _normalize_session_image_refs(
    session_id: str,
    raw_images: Any = None,
    text: str = "",
) -> List[Dict[str, Any]]:
    """归一化并校验消息携带的图片引用，仅返回轻量元数据（严禁包含 base64）。"""
    refs: List[Dict[str, Any]] = []
    seen_subpaths: set[str] = set()

    def _add_candidate(cand: Any, *, strict: bool) -> None:
        if len(refs) >= _MAX_IMAGES_PER_MESSAGE:
            return
        sub, detail = _extract_session_subpath_from_ref(session_id, cand, strict=strict)
        if not sub or sub in seen_subpaths:
            return
        try:
            fpath, mime = _resolve_session_image_file(session_id, sub)
        except (ValueError, FileNotFoundError):
            if strict:
                raise
            return
        raw_bytes = fpath.read_bytes()
        w, h = read_image_dimensions(raw_bytes)
        seen_subpaths.add(sub)
        refs.append({
            "name": fpath.name,
            "subpath": sub,
            "path": sub,
            "url": f"/api/agent/sessions/{session_id}/files/{sub}",
            "mime": mime,
            "size_bytes": len(raw_bytes),
            "width": w,
            "height": h,
            "detail": detail,
        })

    if isinstance(raw_images, list):
        for item in raw_images[: _MAX_IMAGES_PER_MESSAGE * 2]:
            _add_candidate(item, strict=True)

    if text:
        for tag in _UPLOAD_TAG_RE.findall(str(text)):
            _add_candidate(tag.strip(), strict=False)

    return refs


def _strip_ephemeral_image_bytes(messages: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """持久化前剥离一切临时水合的 base64/data_uri 图片字节，仅保留轻量路径引用。"""
    out: List[Dict[str, Any]] = []
    for m in messages:
        if not isinstance(m, dict):
            continue
        copied = {k: v for k, v in m.items() if k != "_hydrated_images"}
        raw_imgs = copied.get("images")
        if isinstance(raw_imgs, list):
            clean_imgs: List[Dict[str, Any]] = []
            for it in raw_imgs:
                if isinstance(it, dict):
                    clean_imgs.append({
                        k: v
                        for k, v in it.items()
                        if k not in ("b64", "data_uri", "data", "source", "image_url")
                    })
            if clean_imgs:
                copied["images"] = clean_imgs
            else:
                copied.pop("images", None)
        out.append(copied)
    return out


def _hydrate_messages_for_llm(
    session_id: str,
    messages: List[Dict[str, Any]],
    *,
    max_images: int = _MAX_HYDRATED_IMAGES_PER_REQUEST,
) -> List[Dict[str, Any]]:
    """发往 LLM 前按需水合最近最多 `max_images` 张图片（纯拷贝，绝不污染内存持久化历史）。"""
    has_any_imgs = any(
        isinstance(m, dict)
        and m.get("role") == "user"
        and (
            (isinstance(m.get("images"), list) and bool(m["images"]))
            or (isinstance(m.get("_hydrated_images"), list) and bool(m["_hydrated_images"]))
        )
        for m in messages
    )
    if not has_any_imgs:
        return messages

    remaining = max(0, int(max_images))
    selected_by_idx: Dict[int, List[Dict[str, Any]]] = {}
    for idx in range(len(messages) - 1, -1, -1):
        if remaining <= 0:
            break
        m = messages[idx]
        if not isinstance(m, dict) or m.get("role") != "user":
            continue
        pre_hyd = m.get("_hydrated_images")
        if isinstance(pre_hyd, list) and pre_hyd:
            take = [dict(x) for x in pre_hyd[-remaining:] if isinstance(x, dict)]
            if take:
                selected_by_idx[idx] = take
                remaining -= len(take)
            continue
        raw_imgs = m.get("images")
        if not isinstance(raw_imgs, list) or not raw_imgs:
            continue
        picked_rev: List[Dict[str, Any]] = []
        for ref in reversed(raw_imgs):
            if remaining <= 0:
                break
            if not isinstance(ref, dict):
                continue
            cand_path = str(ref.get("subpath") or ref.get("path") or ref.get("name") or "").strip()
            if not cand_path:
                continue
            try:
                fpath, _mime, canon_path, pub_url = _resolve_view_image_path(session_id, cand_path)
                part = encode_image_file_to_part(
                    fpath,
                    detail=str(ref.get("detail") or "auto"),
                    name=str(ref.get("name") or fpath.name),
                    subpath=canon_path,
                    url=str(ref.get("url") or pub_url),
                )
                picked_rev.append(part)
                remaining -= 1
            except Exception:
                continue
        if picked_rev:
            picked_rev.reverse()
            selected_by_idx[idx] = picked_rev

    out: List[Dict[str, Any]] = []
    for idx, m in enumerate(messages):
        if not isinstance(m, dict):
            continue
        if idx in selected_by_idx:
            copied = {k: v for k, v in m.items() if k not in ("images", "_hydrated_images")}
            copied["_hydrated_images"] = selected_by_idx[idx]
            out.append(copied)
        elif isinstance(m.get("images"), list) and m["images"]:
            copied = {k: v for k, v in m.items() if k not in ("images", "_hydrated_images")}
            if not str(copied.get("content") or "").strip():
                names = [str(im.get("name") or "image") for im in m["images"] if isinstance(im, dict)]
                copied["content"] = f"[早期附带图片已省略: {', '.join(names)}]"
            out.append(copied)
        else:
            out.append(m)
    return out


def tool_view_image(
    session_id: str,
    path: str,
    *,
    detail: str = "auto",
    question: str = "",
) -> Dict[str, Any]:
    """Tool: Inspect a local session image or blackbox error screenshot (strictly sandboxed)."""
    try:
        target, mime, canon_path, pub_url = _resolve_view_image_path(session_id, path)
    except (ValueError, FileNotFoundError) as exc:
        return {"ok": False, "path": str(path or ""), "error": str(exc)}
    except Exception as exc:
        return {"ok": False, "path": str(path or ""), "error": f"图片读取失败: {exc}"}

    try:
        raw = target.read_bytes()
    except OSError as exc:
        return {"ok": False, "path": canon_path, "error": f"读取图片文件失败: {exc}"}

    w, h = read_image_dimensions(raw)
    eff_detail = str(detail or "auto").strip().lower()
    if eff_detail not in ("auto", "low", "high"):
        eff_detail = "auto"
    clean_q = str(question or "").strip()[:300]
    attach_ref: Dict[str, Any] = {
        "name": target.name,
        "subpath": canon_path,
        "path": canon_path,
        "mime": mime,
        "size_bytes": len(raw),
        "width": w,
        "height": h,
        "detail": eff_detail,
    }
    if pub_url:
        attach_ref["url"] = pub_url
    return {
        "ok": True,
        "path": canon_path,
        "name": target.name,
        "mime": mime,
        "size_bytes": len(raw),
        "width": w,
        "height": h,
        "detail": eff_detail,
        "url": pub_url,
        "view_image_path": canon_path,
        "question": clean_q,
        "_vision_attach": attach_ref,
        "message": f"已加载图片 {target.name}（{mime}, {w}x{h}, {len(raw)} 字节），图像将随合成视觉消息呈现。",
    }


def _session_upload_dirs(session_id: str) -> List[Path]:
    """Return primary (`agent_sessions/<sid>/uploads`) and legacy (`agent_uploads/<sid>`) upload dirs."""
    return [
        (AGENT_SESSIONS_DIR / session_id / "uploads").resolve(),
        (RESULTS_DIR / "agent_uploads" / session_id).resolve(),
    ]


def tool_read_session_file(
    session_id: str,
    *,
    name: str = "",
    start_line: Optional[int] = None,
    end_line: Optional[int] = None,
    query: str = "",
) -> Dict[str, Any]:
    """Tool: List or read uploaded text files for the current session (redirects images to view_image)."""
    if not _SAFE_SESSION_ID_RE.fullmatch(str(session_id or "")):
        return {"ok": False, "error": "非法会话 ID"}
    cand_dirs = _session_upload_dirs(session_id)
    if not str(name or "").strip():
        files: List[Dict[str, Any]] = []
        seen_names: set[str] = set()
        for idx_d, up_dir in enumerate(cand_dirs):
            if not up_dir.is_dir():
                continue
            for fp in sorted(up_dir.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
                if not fp.is_file() or fp.name in seen_names:
                    continue
                seen_names.add(fp.name)
                is_img = fp.suffix.lower() in VISION_IMAGE_EXT_TO_MIME
                rel_p = (
                    f"results/agent_sessions/{session_id}/uploads/{fp.name}"
                    if idx_d == 0
                    else f"results/agent_uploads/{session_id}/{fp.name}"
                )
                entry: Dict[str, Any] = {
                    "name": fp.name,
                    "size_bytes": fp.stat().st_size,
                    "path": rel_p,
                    "is_image": is_img,
                }
                if is_img:
                    entry["subpath"] = f"uploads/{fp.name}"
                    entry["view_image_path"] = f"uploads/{fp.name}"
                    if idx_d == 0:
                        entry["url"] = f"/api/agent/sessions/{session_id}/files/uploads/{fp.name}"
                files.append(entry)
        return {"ok": True, "count": len(files), "files": files}

    raw_name = str(name).strip().replace("\\", "/")
    if raw_name.startswith("uploads/"):
        raw_name = raw_name[len("uploads/"):]
    if not raw_name or ".." in raw_name or "/" in raw_name or ":" in raw_name:
        return {"ok": False, "error": f"非法附件文件名: {name!r}"}
    safe_name = Path(raw_name).name
    if not safe_name or ".." in safe_name:
        return {"ok": False, "error": f"非法附件文件名: {name!r}"}

    ext = Path(safe_name).suffix.lower()
    if ext in VISION_IMAGE_EXT_TO_MIME:
        return {
            "ok": False,
            "is_image": True,
            "name": safe_name,
            "view_image_path": f"uploads/{safe_name}",
            "error": f"附件 {safe_name} 为图片格式（{ext}），不能以纯文本读取；请改用 view_image 工具传入 path='uploads/{safe_name}' 查看图片。",
        }

    target: Optional[Path] = None
    for up_dir in cand_dirs:
        cand = (up_dir / safe_name).resolve()
        if cand.parent == up_dir and cand.is_file():
            target = cand
            break
    if target is None:
        return {"ok": False, "error": f"当前会话中未找到附件: {safe_name}"}

    raw = target.read_bytes()
    if len(raw) > _MAX_UPLOAD_BYTES:
        return {"ok": False, "error": "附件超过 5MB 读取限制"}
    text = raw.decode("utf-8", errors="replace")
    lines = text.splitlines()
    total = len(lines)
    kw = str(query or "").strip().lower()
    if kw:
        hits: List[str] = []
        for idx, ln in enumerate(lines, start=1):
            if kw in ln.lower():
                hits.append(f"{idx}: {ln[:400]}")
                if len(hits) >= 40:
                    break
        return {
            "ok": True,
            "name": safe_name,
            "size_bytes": len(raw),
            "total_lines": total,
            "query": query,
            "matches": len(hits),
            "content": "\n".join(hits)[:16_000] if hits else f"未命中关键词: {query}",
        }

    s_ln = max(1, int(start_line or 1))
    e_ln = min(total, int(end_line or (s_ln + 199)))
    if e_ln < s_ln:
        e_ln = min(total, s_ln + 199)
    body = "\n".join(f"{i}: {lines[i - 1]}" for i in range(s_ln, e_ln + 1)) if total else ""
    return {
        "ok": True,
        "name": safe_name,
        "size_bytes": len(raw),
        "total_lines": total,
        "start_line": s_ln,
        "end_line": e_ln,
        "truncated": e_ln < total or len(body) > 16_000,
        "content": body[:16_000],
    }


def _analyze_har_payload(har_text: str, site_name: str = "") -> Dict[str, Any]:
    """Pure stdlib HAR analyzer extracting registration/OTP/auth API steps and adapter skeleton."""
    data = json.loads(har_text)
    entries = ((data.get("log") or {}).get("entries") or []) if isinstance(data, dict) else []
    if not isinstance(entries, list):
        raise ValueError("HAR 缺少 log.entries 数组")

    noise_exts = (".js", ".css", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".woff", ".woff2", ".ttf", ".map", ".webp")
    api_steps: List[Dict[str, Any]] = []
    all_signals: List[str] = []
    origin = ""

    def _json_keys(txt: str) -> List[str]:
        try:
            obj = json.loads(txt)
            if isinstance(obj, dict):
                return [str(k) for k in list(obj.keys())[:20]]
        except Exception:
            pass
        return []

    for ent in entries:
        if not isinstance(ent, dict):
            continue
        req = ent.get("request") or {}
        resp = ent.get("response") or {}
        method = str(req.get("method") or "GET").upper()
        url = str(req.get("url") or "")
        if not url.startswith(("http://", "https://")):
            continue
        parsed = urlparse(url)
        path_low = (parsed.path or "").lower()
        if any(path_low.endswith(ext) for ext in noise_exts):
            continue
        mime = str(((resp.get("content") or {}).get("mimeType") or "")).lower()
        if method == "GET" and ("json" not in mime) and not any(k in path_low for k in ("auth", "register", "signup", "verify", "otp", "token", "key", "api")):
            continue
        if not origin:
            origin = f"{parsed.scheme}://{parsed.netloc}"

        req_body = str(((req.get("postData") or {}).get("text") or ""))
        resp_body = str(((resp.get("content") or {}).get("text") or ""))
        blob = f"{url}\n{req_body[:1500]}\n{resp_body[:1500]}".lower()
        sigs: List[str] = []
        for label, needles in (
            ("Turnstile", ("turnstile", "cf-turnstile")),
            ("reCAPTCHA", ("recaptcha", "g-recaptcha")),
            ("hCaptcha", ("hcaptcha",)),
            ("Email OTP", ("otp", "verify", "verification", "code")),
            ("JWT / Bearer", ("access_token", "id_token", "bearer", "eyj")),
            ("API Key", ("api_key", "apikey", "sk-")),
            ("Clerk", ("clerk",)),
            ("Supabase", ("supabase", "/auth/v1/")),
        ):
            if any(n in blob for n in needles):
                sigs.append(label)
                if label not in all_signals:
                    all_signals.append(label)
        api_steps.append({
            "method": method,
            "url": url[:240],
            "path": parsed.path or "/",
            "status": int(resp.get("status") or 0),
            "req_keys": _json_keys(req_body),
            "resp_keys": _json_keys(resp_body),
            "signals": sigs,
        })
        if len(api_steps) >= 25:
            break

    clean_site = re.sub(r"[^a-zA-Z0-9_]+", "_", (site_name or urlparse(origin).hostname or "custom_site").replace(".", "_")).strip("_").lower() or "custom_site"
    cls_prefix = "".join(p.capitalize() for p in clean_site.split("_") if p) or "CustomSite"
    cls_name = cls_prefix + "Adapter"
    proto_cls_name = cls_prefix + "ProtocolAdapter"
    step_comments = "\n".join(
        f"        # {i + 1}. {s['method']} {s['path']} -> HTTP {s['status']} keys={s['req_keys']}"
        for i, s in enumerate(api_steps[:12])
    )
    proto_lines: List[str] = []
    for i, s in enumerate(api_steps[:12], 1):
        proto_lines.append(f"        # Step {i}: {s['method']} {s['path']} (HTTP {s['status']})")
        if s["req_keys"]:
            kv = ", ".join(f"{k!r}: ..." for k in s["req_keys"][:6])
            proto_lines.append(f"        # payload_{i} = {{{kv}}}")
        proto_lines.append(f"        # url_{i} = {s['url']!r}")
    proto_body = "\n".join(proto_lines) or "        # TODO: implement recorded HTTP steps"
    safe_doc_origin = (origin or clean_site).replace('"""', "'''").replace("\r", " ").replace("\n", " ")
    target_url_repr = repr(origin or "https://example.com")
    skeleton = (
        f'"""Auto-generated skeleton from HAR ({safe_doc_origin})."""\n\n'
        "from core.adapter import BaseSiteAdapter\n"
        "from core.identity import generate_identity\n\n\n"
        f"class {cls_name}(BaseSiteAdapter):\n"
        "    def target_url(self) -> str:\n"
        f"        return {target_url_repr}\n\n"
        "    def prepare_identity(self) -> dict:\n"
        "        return generate_identity()\n\n"
        "    def fill_form(self, identity: dict) -> None:\n"
        f"{step_comments or '        # TODO: implement steps'}\n"
        "        pass\n\n"
        "    def submit_and_confirm(self) -> bool:\n"
        "        return False\n"
    )
    protocol_skeleton = (
        f'"""Auto-generated protocol skeleton from HAR ({safe_doc_origin})."""\n\n'
        "import urllib.request\n\n\n"
        f"class {proto_cls_name}:\n"
        f"    site_name = {clean_site!r}\n"
        f"    target_url = {target_url_repr}\n"
        f"    detected_signals = {all_signals!r}\n\n"
        "    def register(self, email: str, password: str, proxy: str = '') -> dict:\n"
        f"{proto_body}\n"
        "        return {'email': email, 'password': password, 'api_key': ''}\n"
    )
    return {
        "ok": True,
        "site_name": clean_site,
        "origin": origin,
        "total_entries": len(entries),
        "api_steps_count": len(api_steps),
        "api_steps": api_steps,
        "signals": all_signals,
        "skeleton": skeleton,
        "protocol_skeleton": protocol_skeleton,
    }


def _resolve_session_har_path(session_id: str, filename: str) -> Tuple[Optional[Path], str, Optional[str]]:
    """Resolve a session .har/.json file strictly inside uploads/ or captures/ (anti-traversal)."""
    if not _SAFE_SESSION_ID_RE.fullmatch(str(session_id or "")):
        return None, "", "非法会话 ID"
    raw = str(filename or "").strip().replace("\\", "/")
    if not raw:
        return None, "", "请提供已上传的 filename（可先 read_session_file 查看）、captures/<id>/network.har 或直接传 har_text"
    if "\x00" in raw or ":" in raw or raw.startswith("/"):
        return None, "", f"非法 HAR 文件路径: {filename!r}"
    parts = [p for p in raw.split("/") if p != ""]
    if not parts or any(p in (".", "..") for p in parts):
        return None, "", f"非法 HAR 文件路径（禁止路径穿越）: {filename!r}"

    def _has_symlink_component(root: Path, target: Path) -> bool:
        cur = target
        while True:
            if cur.is_symlink():
                return True
            if cur == root or cur.parent == cur:
                break
            cur = cur.parent
        return False

    if parts[0] == "captures":
        rel_parts = parts[1:]
        if not rel_parts or len(rel_parts) > 3:
            return None, "", f"非法 captures 路径: {filename!r}"
        if any(not _SAFE_PATH_SEGMENT_RE.fullmatch(seg) for seg in rel_parts):
            return None, "", f"非法 captures 路径段: {filename!r}"
        if Path(rel_parts[-1]).suffix.lower() not in (".har", ".json"):
            return None, "", f"captures 仅允许读取 .har 或 .json 文件: {filename!r}"
        captures_root = (AGENT_SESSIONS_DIR / session_id / "captures").resolve()
        cand_raw = captures_root.joinpath(*rel_parts)
        cand = cand_raw.resolve()
        if not cand.is_relative_to(captures_root) or cand == captures_root:
            return None, "", f"安全路径校验失败：HAR 目标越界 ({filename!r})"
        if _has_symlink_component(captures_root, cand_raw):
            return None, "", f"安全路径校验失败：禁止符号链接 ({filename!r})"
        if not cand.is_file():
            return None, "", f"当前会话中未找到 HAR 文件: captures/{'/'.join(rel_parts)}"
        return cand, f"captures/{'/'.join(rel_parts)}", None

    if parts[0] == "uploads":
        if len(parts) != 2:
            return None, "", f"非法 uploads 文件路径: {filename!r}"
        fname = parts[1]
    elif len(parts) == 1:
        fname = parts[0]
    else:
        return None, "", f"非法 HAR 路径（仅允许 uploads/ 或 captures/ 相对路径）: {filename!r}"

    if not fname or ".." in fname or "/" in fname or "\\" in fname:
        return None, "", f"非法 HAR 文件名: {filename!r}"

    for up_dir in _session_upload_dirs(session_id):
        cand_raw = up_dir / fname
        cand = cand_raw.resolve()
        if cand.parent == up_dir and not _has_symlink_component(up_dir, cand_raw) and cand.is_file():
            return cand, fname, None

    if len(parts) == 1 and Path(fname).suffix.lower() in (".har", ".json") and _SAFE_PATH_SEGMENT_RE.fullmatch(fname):
        captures_root = (AGENT_SESSIONS_DIR / session_id / "captures").resolve()
        cand_raw = captures_root / fname
        cand = cand_raw.resolve()
        if cand.parent == captures_root and not _has_symlink_component(captures_root, cand_raw) and cand.is_file():
            return cand, f"captures/{fname}", None

    return None, "", f"当前会话中未找到 HAR 文件: {fname}"


def tool_analyze_har(
    session_id: str,
    *,
    filename: str = "",
    har_text: str = "",
    site_name: str = "",
) -> Dict[str, Any]:
    """Tool: Analyze an uploaded/captured .har file or inline HAR JSON text."""
    raw_text = str(har_text or "").strip()
    src_label = "inline"
    if not raw_text:
        target, src_label, path_err = _resolve_session_har_path(session_id, filename)
        if path_err or target is None:
            return {"ok": False, "error": path_err or "当前会话中未找到 HAR 文件"}
        try:
            raw_bytes = target.read_bytes()
        except OSError as exc:
            return {"ok": False, "error": f"读取 HAR 文件失败: {exc}"}
        if len(raw_bytes) > _MAX_UPLOAD_BYTES:
            return {"ok": False, "error": "HAR 文件超过 5MB 读取限制"}
        raw_text = raw_bytes.decode("utf-8", errors="replace")
    try:
        res = _analyze_har_payload(raw_text, site_name=site_name)
        res["source"] = src_label
        return res
    except Exception as exc:
        return {"ok": False, "error": f"HAR 解析失败: {exc}"}


def tool_check_infra(*, check_ip_score: bool = False) -> Dict[str, Any]:
    """Tool: Run local environment diagnostics (doctor + masked config.json + optional IP score)."""
    report: Dict[str, Any] = {}
    try:
        from core.doctor import collect_doctor_report

        report = collect_doctor_report(include_network=False, output_dir=str(RESULTS_DIR))
    except Exception as exc:
        report = {"ready": False, "checks": [], "error": str(exc)}

    cfg_summary: Dict[str, Any] = {
        "proxy_mode": "direct",
        "proxy_configured": False,
        "mail_mode": "tempmail",
    }
    raw_proxy = ""
    try:
        if CONFIG_FILE.is_file():
            raw = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                b = raw.get("browser") or {}
                m = raw.get("mail") or {}
                d = raw.get("defaults") or {}
                raw_proxy = str(b.get("proxy") or "").strip()
                p_parsed = urlparse(raw_proxy) if raw_proxy else None
                pm = str(b.get("proxy_mode") or ("proxy" if raw_proxy else "direct")).strip().lower()
                mp = str(m.get("provider") or ("tempmail" if d.get("use_disposable_mail", True) else "imap")).strip().lower()
                cfg_summary = {
                    "proxy_mode": pm,
                    "proxy_configured": bool(raw_proxy),
                    "proxy_host": f"{p_parsed.scheme}://{p_parsed.hostname}:{p_parsed.port}" if (p_parsed and p_parsed.hostname) else "",
                    "headless": bool(b.get("headless", False)),
                    "mail_mode": mp,
                    "imap_configured": bool(str(m.get("imap_server") or "").strip() and str(m.get("imap_user") or "").strip()),
                }
    except Exception as exc:
        cfg_summary["config_error"] = str(exc)

    mail_stats: Dict[str, Any] = {"total": 0, "valid": 0, "unknown": 0, "dead": 0, "available": 0, "leased": 0}
    mail_db = RESULTS_DIR / "builtin_mail.db"
    if mail_db.is_file():
        try:
            from core.mail_builtin import get_builtin_mail_store

            mail_stats = get_builtin_mail_store(mail_db).get_stats()
        except Exception as exc:
            mail_stats = {"error": str(exc)}

    proxy_stats: Dict[str, Any] = {"total": 0, "enabled": 0, "available": 0, "browser_compatible": 0}
    proxy_db = RESULTS_DIR / "builtin_proxies.db"
    if proxy_db.is_file():
        try:
            from core.proxy_builtin import get_builtin_proxy_store

            proxy_stats = get_builtin_proxy_store(proxy_db).get_stats()
        except Exception as exc:
            proxy_stats = {"error": str(exc)}

    out: Dict[str, Any] = {
        "ok": True,
        "ready": bool(report.get("ready", False)),
        "checks": report.get("checks") or [],
        "config": cfg_summary,
        "builtin_mail": mail_stats,
        "builtin_proxies": proxy_stats,
    }
    if report.get("error"):
        out["doctor_error"] = str(report["error"])
    if check_ip_score:
        try:
            from core.ip_scorer import score_ip

            ip_res = score_ip(ip="", proxy_url=raw_proxy, target_url="")
            out["ip_score"] = {
                "ip": ip_res.get("ip"),
                "score": ip_res.get("score"),
                "grade": ip_res.get("grade"),
                "verdict": ip_res.get("verdict"),
                "country": ip_res.get("country"),
            }
        except Exception as exc:
            out["ip_score"] = {"ok": False, "error": str(exc)}
    return out


def tool_manage_builtin_mail(
    action: str,
    *,
    text: str = "",
    fmt: str = "auto",
    email: str = "",
    status: str = "all",
    mark_status: Optional[str] = None,
    limit: int = 20,
) -> Dict[str, Any]:
    """Tool: Manage local SQLite + DPAPI built-in mail pool (pure stdlib)."""
    from core.mail_builtin import get_builtin_mail_store
    from core.secrets import sanitize_error_text

    act = str(action or "status").strip().lower()
    lim = max(1, min(50, int(limit or 20)))
    db_path = RESULTS_DIR / "builtin_mail.db"
    store = get_builtin_mail_store(db_path)

    try:
        if act == "status":
            return {"ok": True, "stats": store.get_stats()}
        if act == "list":
            res = store.list_accounts(status=status or "all", limit=lim)
            return {"ok": True, "total": res["total"], "items": res["items"], "stats": res["stats"]}
        if act == "preview":
            if not str(text or "").strip():
                return {"ok": False, "error": "preview 操作需要提供 text"}
            return {"ok": True, **store.preview_import(str(text), fmt=fmt or "auto", limit=min(lim, 12))}
        if act == "import":
            if not str(text or "").strip():
                return {"ok": False, "error": "import 操作需要提供 text"}
            return {"ok": True, **store.import_accounts(str(text), fmt=fmt or "auto")}
        if act == "verify":
            targets = [email.strip()] if str(email or "").strip() else None
            return {"ok": True, **store.verify_batch(emails=targets, limit=min(lim, 20))}
        if act == "inbox":
            if not str(email or "").strip():
                return {"ok": False, "error": "inbox 操作需要提供 email"}
            return {"ok": True, **store.inspect_inbox(email.strip(), top=min(lim, 10), force=True)}
        if act == "lease":
            acc = store.lease_account(owner="ai_agent", ttl_s=900, include_unknown=True)
            return {"ok": acc is not None, "account": acc, "stats": store.get_stats()}
        if act == "release":
            if not str(email or "").strip():
                return {"ok": False, "error": "release 操作需要提供 email"}
            ok = store.release_lease(email.strip(), owner="ai_agent", mark_status=mark_status)
            return {"ok": ok, "released": ok, "stats": store.get_stats()}
        if act == "cleanup_dead":
            deleted = store.cleanup_dead_accounts()
            return {"ok": True, "deleted": deleted, "stats": store.get_stats()}
        return {"ok": False, "error": f"未知内置邮箱池操作: {act}"}
    except Exception as exc:
        return {"ok": False, "error": sanitize_error_text(str(exc))}


def tool_manage_builtin_proxies(
    action: str,
    *,
    text: str = "",
    default_scheme: str = "http",
    gateway_url: str = "",
    preset: str = "smartproxy",
    country: str = "us",
    label: str = "",
    url: str = "",
    source_id: int = 0,
    pull_now: bool = False,
    target_url: str = "",
    limit: int = 20,
) -> Dict[str, Any]:
    """Tool: Manage local SQLite + DPAPI built-in proxy pool (pure stdlib)."""
    from core.net_guard import validate_public_http_url
    from core.proxy_builtin import get_builtin_proxy_store
    from core.secrets import sanitize_error_text

    act = str(action or "status").strip().lower()
    lim = max(1, min(50, int(limit or 20)))
    db_path = RESULTS_DIR / "builtin_proxies.db"
    store = get_builtin_proxy_store(db_path)

    try:
        if act == "status":
            return {"ok": True, "stats": store.get_stats(), "sources_count": len(store.list_sources())}
        if act == "list":
            res = store.list_entries(enabled_only=False)
            return {
                "ok": True,
                "items": res["items"][:lim],
                "sources": res["sources"],
                "stats": res["stats"],
            }
        if act == "import":
            if not str(text or "").strip():
                return {"ok": False, "error": "import 操作需要提供 text"}
            scheme = str(default_scheme or "http").strip().lower()
            if scheme not in ("http", "https", "socks5", "socks5h"):
                scheme = "http"
            return {"ok": True, **store.import_static_proxies(str(text), default_scheme=scheme)}
        if act == "add_gateway":
            if not str(gateway_url or "").strip():
                return {"ok": False, "error": "add_gateway 操作需要提供 gateway_url"}
            return {
                "ok": True,
                **store.add_residential_gateway(
                    gateway_url=str(gateway_url).strip(),
                    label=str(label or "")[:80],
                    preset=str(preset or "smartproxy")[:32],
                    country=str(country or "us")[:16],
                ),
            }
        if act == "add_api_source":
            if not str(url or "").strip():
                return {"ok": False, "error": "add_api_source 操作需要提供 url"}
            scheme = str(default_scheme or "http").strip().lower()
            if scheme not in ("http", "https", "socks5", "socks5h"):
                scheme = "http"
            res = store.add_source(
                kind="api_extract",
                url=str(url).strip(),
                label=str(label or "")[:80],
                default_scheme=scheme,
            )
            if pull_now and res.get("source"):
                res["pull"] = store.pull_api_source(int(res["source"]["id"]))
                res["stats"] = store.get_stats()
            return {"ok": True, **res}
        if act == "pull_source":
            if int(source_id or 0) < 1:
                return {"ok": False, "error": "pull_source 操作需要提供 source_id"}
            return store.pull_api_source(int(source_id))
        if act == "probe":
            clean_target = str(target_url or "").strip()
            if clean_target:
                clean_target = validate_public_http_url(clean_target, resolve_dns=False)
            return {"ok": True, **store.probe_batch(target_url=clean_target, limit=min(lim, 20))}
        if act == "cleanup_dead":
            deleted = store.cleanup_unavailable_entries()
            return {"ok": True, "deleted": deleted, "stats": store.get_stats()}
        return {"ok": False, "error": f"未知内置代理池操作: {act}"}
    except Exception as exc:
        return {"ok": False, "error": sanitize_error_text(str(exc))}


def tool_verify_accounts(*, base_url: str = "", limit: int = 10) -> Dict[str, Any]:
    """Tool: Audit local results/accounts.txt ledger and optionally probe /v1/models for recent keys."""
    try:
        lim = max(1, min(30, int(limit or 10)))
    except (TypeError, ValueError):
        lim = 10

    if not ACCOUNTS_FILE.exists():
        return {"ok": True, "total": 0, "with_key": 0, "without_key": 0, "recent": [], "online_checks": []}

    rows: List[Dict[str, str]] = []
    for ln in ACCOUNTS_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
        s = ln.strip()
        if not s or s.startswith("#") or "----" not in s:
            continue
        parts = [p.strip() for p in s.split("----")]
        email = parts[0] if parts else ""
        key = parts[3] if len(parts) >= 4 else ""
        if not key and len(parts) >= 2 and parts[1].startswith(("sk-", "gsk_", "rk_", "api_")):
            key = parts[1]
        elif not key and len(parts) == 3 and parts[2].startswith(("sk-", "gsk_", "rk_", "api_")):
            key = parts[2]
        rows.append({"email": email, "key": key})

    with_key_rows = [r for r in rows if r["key"]]
    recent = [
        {
            "email": r["email"],
            "has_key": bool(r["key"]),
            "key_hint": llm_client.mask_api_key(r["key"]) if r["key"] else "",
        }
        for r in rows[-lim:][::-1]
    ]

    online_checks: List[Dict[str, Any]] = []
    clean_base = str(base_url or "").strip().rstrip("/")
    if clean_base:
        from core.net_guard import (
            PrivateAddressBlockedError,
            build_safe_urllib_opener,
            validate_proxy_url,
            validate_public_http_url,
        )

        try:
            safe_base = validate_public_http_url(clean_base, resolve_dns=True).rstrip("/")
            raw_px = _read_proxy_from_config()
            px = validate_proxy_url(raw_px) if raw_px else ""
            opener = build_safe_urllib_opener(proxy=px or "")
        except (PrivateAddressBlockedError, ValueError) as exc:
            return {
                "ok": False,
                "total": len(rows),
                "with_key": len(with_key_rows),
                "without_key": len(rows) - len(with_key_rows),
                "recent": recent,
                "error": f"Base URL 安全校验拦截: {exc}",
            }

        models_url = f"{safe_base}/models" if safe_base.endswith("/v1") else f"{safe_base}/v1/models"
        for r in with_key_rows[-min(5, lim):][::-1]:
            req = urllib.request.Request(
                models_url,
                headers={"Authorization": f"Bearer {r['key']}", "Accept": "application/json", "User-Agent": "RegisterHub-Lite/2.2"},
            )
            t0 = time.perf_counter()
            try:
                with opener.open(req, timeout=10) as resp:
                    raw = resp.read(65536).decode("utf-8", errors="ignore")
                    cnt = 0
                    try:
                        j = json.loads(raw)
                        if isinstance(j, dict) and isinstance(j.get("data"), list):
                            cnt = len(j["data"])
                    except Exception:
                        pass
                    online_checks.append({
                        "email": r["email"],
                        "key_hint": llm_client.mask_api_key(r["key"]),
                        "ok": True,
                        "status": resp.status,
                        "models_count": cnt,
                        "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
                    })
            except urllib.error.HTTPError as he:
                online_checks.append({
                    "email": r["email"],
                    "key_hint": llm_client.mask_api_key(r["key"]),
                    "ok": False,
                    "status": he.code,
                    "error": f"HTTP {he.code}",
                })
            except Exception as exc:
                online_checks.append({
                    "email": r["email"],
                    "key_hint": llm_client.mask_api_key(r["key"]),
                    "ok": False,
                    "error": str(exc)[:140],
                })

    return {
        "ok": True,
        "total": len(rows),
        "with_key": len(with_key_rows),
        "without_key": len(rows) - len(with_key_rows),
        "recent": recent,
        "online_checks": online_checks,
    }


def _snapshot_accounts_count() -> Tuple[int, List[str]]:
    if not ACCOUNTS_FILE.exists():
        return 0, []
    lines = [
        ln.strip()
        for ln in ACCOUNTS_FILE.read_text(encoding="utf-8", errors="ignore").splitlines()
        if ln.strip() and not ln.strip().startswith("#") and "----" in ln
    ]
    return len(lines), lines


def tool_run_adapter_once(
    adapter: str,
    *,
    session: Optional["AgentSession"] = None,
    stop_ev: Optional[threading.Event] = None,
    timeout: int = RUN_ADAPTER_TIMEOUT_S,
) -> Dict[str, Any]:
    """Tool 5: Single-thread run of `python main.py --run <clean_adapter> --count 1` (120s timeout)."""
    raw = str(adapter or "").strip().lower()
    if not raw or not _SAFE_ADAPTER_WRITE_RE.fullmatch(raw):
        return {"ok": False, "error": f"非法适配器名: {adapter!r}"}

    clean = raw.replace("-", "_")
    # Check adapter exists either as sites/<clean>.py or via alias (e.g. demo -> demo_site.py)
    candidate_exists = (SITES_DIR / f"{clean}.py").is_file() or (SITES_DIR / f"{clean}_site.py").is_file()
    if not candidate_exists:
        return {"ok": False, "error": f"未找到适配器: {clean}（请先 list_adapters 或 write_adapter）"}

    before_cnt, before_lines = _snapshot_accounts_count()
    cmd = [sys.executable, "-u", str(ROOT_DIR / "main.py"), "--run", clean, "--count", "1"]
    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"

    def _should_stop() -> bool:
        if stop_ev is not None:
            return stop_ev.is_set()
        return bool(session is not None and session.is_stop_requested())

    t0 = time.time()
    run_popen_kwargs: Dict[str, Any] = {
        "cwd": str(ROOT_DIR),
        "stdout": subprocess.PIPE,
        "stderr": subprocess.STDOUT,
        "text": True,
        "encoding": "utf-8",
        "errors": "replace",
        "env": env,
    }
    if os.name == "nt":
        run_popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    else:
        run_popen_kwargs["start_new_session"] = True
    proc = subprocess.Popen(cmd, **run_popen_kwargs)

    if session is not None:
        session.set_active_process(proc, stop_ev=stop_ev)

    tail_lines: collections.deque[str] = collections.deque(maxlen=200)
    tail_emitter = _ToolTailEmitter(
        (lambda ev: session.emit_delta("tool_tail", **{k: v for k, v in ev.items() if k != "type"}))
        if (session is not None and hasattr(session, "emit_delta"))
        else None,
        "run_adapter_once",
    )

    def _drain() -> None:
        try:
            assert proc.stdout is not None
            for raw_ln in proc.stdout:
                clean_ln = _ANSI_RE.sub("", raw_ln.rstrip("\r\n"))
                tail_lines.append(clean_ln)
                tail_emitter.push_line(clean_ln)
        except Exception:
            pass

    reader_th = threading.Thread(target=_drain, daemon=True)
    reader_th.start()

    timed_out = False
    stopped = False
    try:
        while proc.poll() is None:
            if _should_stop():
                stopped = True
                _kill_process_tree(proc.pid, proc)
                break
            if (time.time() - t0) >= timeout:
                timed_out = True
                _kill_process_tree(proc.pid, proc)
                break
            time.sleep(0.2)
        reader_th.join(timeout=2.0)
        tail_emitter.flush()
    finally:
        if session is not None:
            session.clear_active_process(proc)

    rc = proc.returncode if proc.returncode is not None else -1
    after_cnt, after_lines = _snapshot_accounts_count()
    delta = max(0, after_cnt - before_cnt)
    new_accounts: List[Dict[str, Any]] = []
    if delta > 0:
        for ln in after_lines[before_cnt:]:
            parts = [p.strip() for p in ln.split("----")]
            email = parts[0] if parts else ""
            ak = parts[3] if len(parts) >= 4 else ""
            new_accounts.append({
                "email": email,
                "has_api_key": bool(ak),
                "api_key_hint": llm_client.mask_api_key(ak) if ak else "",
            })

    output_tail = "\n".join(tail_lines)[-4000:]
    unknown_adapter = "[-] unknown adapter" in output_tail.lower()
    ok = rc == 0 and not timed_out and not stopped and not unknown_adapter
    res: Dict[str, Any] = {
        "ok": ok,
        "adapter": clean,
        "exit_code": rc,
        "timed_out": timed_out,
        "stopped": stopped,
        "duration_s": round(time.time() - t0, 1),
        "accounts_before": before_cnt,
        "accounts_after": after_cnt,
        "accounts_delta": delta,
        "new_accounts": new_accounts,
        "output_tail": output_tail,
    }
    if unknown_adapter:
        res["error"] = f"未识别的适配器: {clean}"
    if not ok:
        latest_shot = _find_latest_failure_screenshot(since_ts=t0 - 1.0)
        if latest_shot:
            res["view_image_path"] = latest_shot
    return res


def _extract_html_error_clues(html_text: str) -> Dict[str, Any]:
    """Extract visible alert banners and tail visible body text from failure HTML snapshots."""
    if not html_text:
        return {}
    alerts: List[str] = []
    seen_alerts: set[str] = set()
    alert_re = re.compile(
        r"<([a-z0-9]+)\b[^>]*(?:role=['\"]alert['\"]|aria-invalid=['\"]true['\"]|"
        r"class=['\"][^'\"]*(?:danger|destructive|error|alert)[^'\"]*['\"])[^>]*>(.*?)</\1>",
        re.I | re.S,
    )
    for m in alert_re.finditer(html_text):
        inner = re.sub(r"<[^>]+>", " ", m.group(2) or "")
        clean = " ".join(html.unescape(inner).split()).strip()
        if clean and len(clean) <= 300 and clean.lower() not in seen_alerts:
            seen_alerts.add(clean.lower())
            alerts.append(clean)
            if len(alerts) >= 6:
                break

    cleaned = re.sub(r"<head\b[^>]*>.*?</head>", " ", html_text, flags=re.I | re.S)
    cleaned = re.sub(r"<(?:script|style|svg|noscript)\b[^>]*>.*?</(?:script|style|svg|noscript)>", " ", cleaned, flags=re.I | re.S)
    cleaned = re.sub(r"<[^>]+>", " ", cleaned)
    visible = " ".join(html.unescape(cleaned).split()).strip()
    out: Dict[str, Any] = {}
    if alerts:
        out["page_alerts"] = alerts
    if visible:
        out["visible_text_excerpt"] = visible[-1500:]
    return out


def _find_latest_failure_screenshot(*, since_ts: float = 0.0) -> str:
    """查找 results/errors/*/*.png 与 results/snapshots/*.png 中最新的报错截图相对路径。"""
    best_mtime = -1.0
    best_rel = ""
    err_dir = RESULTS_DIR / "errors"
    if err_dir.is_dir():
        try:
            for sub in err_dir.iterdir():
                if not sub.is_dir():
                    continue
                for p in sub.iterdir():
                    if not p.is_file() or p.suffix.lower() not in VISION_IMAGE_EXT_TO_MIME:
                        continue
                    mt = p.stat().st_mtime
                    if mt >= since_ts and mt > best_mtime:
                        best_mtime = mt
                        best_rel = f"results/errors/{sub.name}/{p.name}"
        except Exception:
            pass
    snap_dir = RESULTS_DIR / "snapshots"
    if snap_dir.is_dir():
        try:
            for p in snap_dir.iterdir():
                if not p.is_file() or p.suffix.lower() not in VISION_IMAGE_EXT_TO_MIME:
                    continue
                mt = p.stat().st_mtime
                if mt >= since_ts and mt > best_mtime:
                    best_mtime = mt
                    best_rel = f"results/snapshots/{p.name}"
        except Exception:
            pass
    return best_rel


def tool_read_failures(limit: int = 20) -> Dict[str, Any]:
    """Tool 6: Read recent lines from results/failed.txt, snapshots, blackbox screenshots, and HTML error clues."""
    try:
        lim = max(1, min(50, int(limit or 20)))
    except (TypeError, ValueError):
        lim = 20
    lines: List[str] = []
    if FAILED_FILE.exists():
        lines = [
            ln.strip()[:500]
            for ln in FAILED_FILE.read_text(encoding="utf-8", errors="ignore").splitlines()
            if ln.strip() and not ln.strip().startswith("#")
        ]
    snapshots: List[str] = []
    snap_dir = RESULTS_DIR / "snapshots"
    if snap_dir.is_dir():
        try:
            snapshots = [
                p.name
                for p in sorted(snap_dir.glob("*.png"), key=lambda x: x.stat().st_mtime, reverse=True)[:10]
            ]
        except Exception:
            snapshots = []
    error_screenshots: List[Dict[str, Any]] = []
    err_dir = RESULTS_DIR / "errors"
    if err_dir.is_dir():
        try:
            cand_imgs: List[Path] = []
            for sub in err_dir.iterdir():
                if not sub.is_dir():
                    continue
                for p in sub.iterdir():
                    if p.is_file() and p.suffix.lower() in VISION_IMAGE_EXT_TO_MIME:
                        cand_imgs.append(p)
            cand_imgs.sort(key=lambda x: x.stat().st_mtime, reverse=True)
            for p in cand_imgs[:10]:
                rel_p = f"results/errors/{p.parent.name}/{p.name}"
                error_screenshots.append({
                    "dir": p.parent.name,
                    "name": p.name,
                    "path": rel_p,
                    "view_image_path": rel_p,
                })
        except Exception:
            error_screenshots = []
    latest_html_clues: Dict[str, Any] = {}
    html_cands: List[Path] = []
    for cand_dir in (err_dir, snap_dir):
        if cand_dir.is_dir():
            try:
                html_cands.extend(cand_dir.rglob("*.html"))
            except Exception:
                pass
    if html_cands:
        try:
            newest = max(html_cands, key=lambda p: p.stat().st_mtime)
            raw_html = newest.read_text(encoding="utf-8", errors="ignore")
            clues = _extract_html_error_clues(raw_html)
            if clues:
                latest_html_clues = {"file": newest.name, **clues}
                if err_dir.is_dir():
                    try:
                        err_root = err_dir.resolve()
                        sibling_shot = (newest.parent / "screenshot.png").resolve()
                        if err_root in sibling_shot.parents and sibling_shot.parent.parent == err_root and sibling_shot.is_file():
                            latest_html_clues["view_image_path"] = f"results/errors/{sibling_shot.parent.name}/{sibling_shot.name}"
                    except Exception:
                        pass
        except Exception:
            pass
    out: Dict[str, Any] = {
        "ok": True,
        "total_lines": len(lines),
        "recent": lines[-lim:],
        "recent_snapshots": snapshots,
    }
    if snapshots:
        out["recent_snapshot_paths"] = [f"results/snapshots/{n}" for n in snapshots]
    if error_screenshots:
        out["error_screenshots"] = error_screenshots
    latest_view_path = _find_latest_failure_screenshot()
    if latest_view_path:
        out["view_image_path"] = latest_view_path
    if latest_html_clues:
        out["latest_html_clues"] = latest_html_clues
    return out


def _normalize_plan_steps(steps: Any) -> List[Dict[str, str]]:
    if not isinstance(steps, list):
        return []
    valid_statuses = {"pending", "in_progress", "done", "failed"}
    out: List[Dict[str, str]] = []
    for item in steps[:12]:
        if isinstance(item, dict):
            title = str(item.get("title") or "").strip()[:120]
            status = str(item.get("status") or "pending").strip().lower()
            if status not in valid_statuses:
                status = "pending"
            if title:
                out.append({"title": title, "status": status})
        elif isinstance(item, str) and item.strip():
            out.append({"title": item.strip()[:120], "status": "pending"})
    return out


def _repair_dangling_tool_calls(messages: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Repair ALL unanswered tool_call_ids across prior assistant turns and drop orphaned tool msgs."""
    repaired: List[Dict[str, Any]] = []
    n = len(messages)
    i = 0
    while i < n:
        msg = messages[i]
        if not isinstance(msg, dict):
            i += 1
            continue
        role = msg.get("role")
        if role == "tool":
            # Drop orphaned leading/stray tool messages that have no parent assistant(tool_calls)
            i += 1
            continue
        if role == "assistant" and msg.get("tool_calls"):
            raw_tcs = [tc for tc in (msg.get("tool_calls") or []) if isinstance(tc, dict)]
            norm_tcs: List[Dict[str, Any]] = []
            repaired_empty_ids: List[Tuple[str, str]] = []
            for idx, tc in enumerate(raw_tcs):
                tc_copy = dict(tc)
                tid = str(tc_copy.get("id") or "").strip()
                if not tid:
                    tid = f"call_repaired_{i}_{idx + 1}"
                    tc_copy["id"] = tid
                    fn_nm = str((tc_copy.get("function") or {}).get("name") or "")
                    repaired_empty_ids.append((tid, fn_nm))
                norm_tcs.append(tc_copy)
            msg_copy = dict(msg)
            msg_copy["tool_calls"] = norm_tcs
            expected_ids = {str(tc["id"]) for tc in norm_tcs}
            repaired.append(msg_copy)
            i += 1
            answered_ids = set()
            while i < n and isinstance(messages[i], dict) and messages[i].get("role") == "tool":
                tmsg = messages[i]
                tid = str(tmsg.get("tool_call_id") or "").strip()
                if not tid and repaired_empty_ids:
                    tname = str(tmsg.get("name") or "")
                    match_idx = next(
                        (k for k, (cand_id, cand_nm) in enumerate(repaired_empty_ids) if cand_id not in answered_ids and (not cand_nm or cand_nm == tname)),
                        None,
                    )
                    if match_idx is None:
                        match_idx = next(
                            (k for k, (cand_id, _) in enumerate(repaired_empty_ids) if cand_id not in answered_ids),
                            None,
                        )
                    if match_idx is not None:
                        tid = repaired_empty_ids[match_idx][0]
                        tmsg = dict(tmsg)
                        tmsg["tool_call_id"] = tid
                if tid in expected_ids and tid not in answered_ids:
                    answered_ids.add(tid)
                    repaired.append(tmsg)
                i += 1
            for tc in norm_tcs:
                tid = str(tc["id"])
                if tid not in answered_ids:
                    fn = tc.get("function") or {}
                    repaired.append({
                        "role": "tool",
                        "tool_call_id": tid,
                        "name": str(fn.get("name") or "unknown"),
                        "content": json.dumps(
                            {"ok": False, "stopped": True, "error": "上一轮已被用户手动停止"},
                            ensure_ascii=False,
                        ),
                    })
            continue
        repaired.append(msg)
        i += 1
    return repaired


def _slice_messages_safely(messages: List[Dict[str, Any]], max_count: int = 80) -> List[Dict[str, Any]]:
    """Slice to at most `max_count` recent messages, preserving leading compaction checkpoint & tool-call pairs."""
    if max_count <= 0 or len(messages) <= max_count:
        return list(messages)
    has_ckpt = (
        bool(messages)
        and isinstance(messages[0], dict)
        and _COMPACTION_TAG_OPEN in extract_message_text_and_images(messages[0])[0]
    )
    if has_ckpt and max_count >= 2:
        rest = messages[1:]
        tail_cap = max_count - 1
        start = max(0, len(rest) - tail_cap)
        while start < len(rest) and isinstance(rest[start], dict) and rest[start].get("role") == "tool":
            start += 1
        return [messages[0]] + list(rest[start:])
    start = len(messages) - max_count
    while start < len(messages) and isinstance(messages[start], dict) and messages[start].get("role") == "tool":
        start += 1
    return list(messages[start:])


def _estimate_text_tokens(text: str) -> int:
    if not text:
        return 0
    cjk = sum(1 for ch in text if "\u4e00" <= ch <= "\u9fff")
    other = len(text) - cjk
    return max(1, int(cjk * 0.75 + other * 0.28))


def _estimate_message_tokens(msg: Dict[str, Any]) -> int:
    if not isinstance(msg, dict):
        return 0
    total = 8
    text, hydrated_imgs = extract_message_text_and_images(msg)
    if text:
        total += _estimate_text_tokens(text)
    elif msg.get("content") is not None and not isinstance(msg.get("content"), (str, list)):
        total += _estimate_text_tokens(json.dumps(msg["content"], ensure_ascii=False))
    raw_refs = msg.get("images") if isinstance(msg.get("images"), list) else []
    img_count = max(len(hydrated_imgs), len(raw_refs))
    if img_count > 0:
        total += img_count * _IMAGE_TOKENS_ESTIMATE
    for tc in msg.get("tool_calls") or []:
        if isinstance(tc, dict):
            fn = tc.get("function") or {}
            total += 12 + _estimate_text_tokens(str(fn.get("name") or "")) + _estimate_text_tokens(str(fn.get("arguments") or ""))
    return total


def _estimate_history_tokens(messages: List[Dict[str, Any]], system_prompt: str = "") -> int:
    total = _estimate_text_tokens(system_prompt) + 16
    for m in messages:
        total += _estimate_message_tokens(m)
    return total


def _extract_previous_compaction_summary(messages: List[Dict[str, Any]]) -> Tuple[str, int]:
    if not messages or not isinstance(messages[0], dict):
        return "", 0
    content = extract_message_text_and_images(messages[0])[0]
    for open_tag, close_tag in (
        (_COMPACTION_TAG_OPEN, _COMPACTION_TAG_CLOSE),
        (_COMPACTION_SUMMARY_TAG_OPEN, _COMPACTION_SUMMARY_TAG_CLOSE),
    ):
        if open_tag in content and close_tag in content:
            inner = content.split(open_tag, 1)[1].split(close_tag, 1)[0].strip()
            return inner, 1
    return "", 0


def _find_compaction_cut_point(
    messages: List[Dict[str, Any]],
    start_idx: int,
    keep_recent_tokens: int,
    *,
    force: bool = True,
) -> int:
    """Find a safe split index >= start_idx that NEVER separates assistant(tool_calls) from its tool replies."""
    n = len(messages)
    if n - start_idx <= 2:
        return start_idx

    # Valid cut boundaries: indices where messages[i] is NOT a tool reply
    valid_cuts = [
        i
        for i in range(start_idx + 1, n)
        if isinstance(messages[i], dict) and messages[i].get("role") != "tool"
    ]
    if not valid_cuts:
        return start_idx

    acc = 0
    chosen = start_idx
    for idx in range(n - 1, start_idx - 1, -1):
        acc += _estimate_message_tokens(messages[idx])
        if acc >= keep_recent_tokens:
            # Pick the nearest valid cut <= idx (or >= idx if none below)
            below = [c for c in valid_cuts if c <= idx]
            chosen = below[-1] if below else valid_cuts[0]
            break

    if chosen <= start_idx and force and (n - start_idx) >= 4:
        mid = start_idx + max(2, (n - start_idx) // 2)
        candidates = [c for c in valid_cuts if c <= mid]
        chosen = candidates[-1] if candidates else valid_cuts[0]

    # Always keep at least 1 trailing message if possible
    if chosen >= n:
        chosen = valid_cuts[-1]
    return chosen


def _serialize_history_for_compaction(messages: List[Dict[str, Any]]) -> str:
    parts: List[str] = []
    for m in messages:
        if not isinstance(m, dict):
            continue
        role = str(m.get("role") or "user")
        text, hydrated_imgs = extract_message_text_and_images(m)
        content = text.strip()
        raw_refs = [x for x in (m.get("images") or []) if isinstance(x, dict)] if isinstance(m.get("images"), list) else []
        img_names = [
            str(im.get("name") or im.get("path") or im.get("subpath") or f"image_{idx + 1}").strip()
            for idx, im in enumerate(raw_refs or hydrated_imgs)
        ]
        if img_names:
            img_note = f"[附带图片: {', '.join(img_names[:6])}]"
            content = f"{content}\n{img_note}".strip() if content else img_note
        if role == "user":
            parts.append(f"[USER]\n{content[:1800]}")
        elif role == "assistant":
            tc_names = [str((tc.get("function") or {}).get("name") or "") for tc in (m.get("tool_calls") or []) if isinstance(tc, dict)]
            tc_note = f" (tool_calls: {', '.join(tc_names)})" if tc_names else ""
            parts.append(f"[ASSISTANT{tc_note}]\n{content[:1800]}")
        elif role == "tool":
            tname = str(m.get("name") or "tool")
            parts.append(f"[TOOL:{tname}]\n{content[:1200]}")
    text_out = "\n\n".join(parts)
    if len(text_out) > 28_000:
        text_out = text_out[:14_000] + "\n\n... [中间过长记录已省略] ...\n\n" + text_out[-12_000:]
    return text_out


def _extract_compaction_artifacts(messages: List[Dict[str, Any]]) -> Tuple[List[str], List[str]]:
    sites: List[str] = []
    files: List[str] = []
    for m in messages:
        if not isinstance(m, dict):
            continue
        blob = extract_message_text_and_images(m)[0]
        for tc in m.get("tool_calls") or []:
            if isinstance(tc, dict):
                fn = tc.get("function") or {}
                blob += "\n" + str(fn.get("arguments") or "")
        for u in re.findall(r"https?://[A-Za-z0-9._-]+", blob):
            if u not in sites and len(sites) < 8:
                sites.append(u)
        for f in re.findall(r"(?:sites|core)/[A-Za-z0-9_.-]+\.py", blob):
            if f not in files and len(files) < 12:
                files.append(f)
    return sites, files


def _push_control_event_nowait(q: "queue.Queue[Optional[Dict[str, Any]]]", ev: Optional[Dict[str, Any]]) -> None:
    try:
        q.put_nowait(ev)
        return
    except queue.Full:
        pass
    # Evict buffered ephemeral deltas first so control events are never lost
    saved: List[Optional[Dict[str, Any]]] = []
    evicted = False
    for _ in range(16):
        try:
            item = q.get_nowait()
        except queue.Empty:
            break
        if not evicted and isinstance(item, dict) and item.get("_ephemeral"):
            evicted = True
            continue
        saved.append(item)
    for item in saved:
        try:
            q.put_nowait(item)
        except queue.Full:
            break
    try:
        q.put_nowait(ev)
    except queue.Full:
        pass


_UI_MESSAGE_EVENT_TYPES = frozenset({
    "user_msg",
    "assistant_msg",
    "compaction",
    "system_msg",
    "llm_notice",
    "approval_required",
    "approval_resolved",
    "tool_start",
    "tool_end",
})
_UI_EVENTS_MAX_CAP = 5000


def _merge_ui_and_ring_events(
    ui_events: List[Dict[str, Any]],
    ring_events: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """Merge persistent UI dialogue events with ring-buffered events without duplicating seqs."""
    if not ui_events:
        return list(ring_events)
    merged: List[Dict[str, Any]] = [dict(e) for e in ui_events if isinstance(e, dict)]
    seen_seqs = {
        e["seq"]
        for e in merged
        if isinstance(e.get("seq"), int) and not isinstance(e.get("seq"), bool)
    }
    for ev in ring_events:
        if not isinstance(ev, dict):
            continue
        seq = ev.get("seq")
        if isinstance(seq, int) and not isinstance(seq, bool):
            if seq in seen_seqs:
                continue
            seen_seqs.add(seq)
        merged.append(dict(ev))
    merged.sort(
        key=lambda e: (
            e["seq"] if isinstance(e.get("seq"), int) and not isinstance(e.get("seq"), bool) else 10**9
        )
    )
    return merged


class AgentSession:
    """Single persisted AI registration session with SSE pub/sub, steering/followup queue, telemetry, and process tracking."""

    def __init__(
        self,
        session_id: str,
        title: str = "",
        target_url: str = "",
        *,
        status: str = "idle",
        last_error: str = "",
        created_at: Optional[str] = None,
        updated_at: Optional[str] = None,
        plan: Optional[List[Dict[str, str]]] = None,
        usage: Optional[Dict[str, int]] = None,
        events: Optional[List[Dict[str, Any]]] = None,
        ui_events: Optional[List[Dict[str, Any]]] = None,
        messages: Optional[List[Dict[str, Any]]] = None,
        next_seq: Optional[int] = None,
        llm_profile_id: str = "",
        llm_model: str = "",
        llm_reasoning_effort: str = "",
        model: str = "",
        cache_read_tokens: int = 0,
        cache_write_tokens: int = 0,
        context_tokens: int = 0,
        last_tok_s: float = 0.0,
        last_ttft_ms: float = 0.0,
        steps_count: int = 0,
        side_questions: Optional[List[Dict[str, Any]]] = None,
        side_clear_gen: int = 0,
        uploads: Optional[List[Dict[str, Any]]] = None,
        queued_messages: Optional[List[Dict[str, Any]]] = None,
        goal_state: Optional[Dict[str, Any]] = None,
        pinned: bool = False,
        archived: bool = False,
        tags: Optional[List[str]] = None,
        title_source: str = "",
        permission_mode: str = "standard",
    ) -> None:
        now_s = time.strftime("%Y-%m-%d %H:%M:%S")
        self.id = session_id
        self.title = title or "新 AI 直跑会话"
        self.title_source: str = str(title_source or "").strip()
        self.target_url = target_url
        self.permission_mode: str = normalize_permission_mode(permission_mode)
        self.pinned: bool = bool(pinned)
        self.archived: bool = bool(archived)
        self.tags: List[str] = [str(t).strip()[:32] for t in (tags or []) if str(t).strip()][:8]
        self.status = status
        self.last_error = str(last_error or "")
        self.llm_profile_id = str(llm_profile_id or "").strip()
        self.llm_model = str(llm_model or "").strip()
        self.llm_reasoning_effort = str(llm_reasoning_effort or "").strip()
        self.model = str(model or "").strip()
        self.created_at = created_at or now_s
        self.updated_at = updated_at or now_s
        self.plan: List[Dict[str, str]] = list(plan or [])
        u_in = usage or {}
        self.usage: Dict[str, int] = {
            "prompt_tokens": int(u_in.get("prompt_tokens") or u_in.get("input_tokens") or 0),
            "completion_tokens": int(u_in.get("completion_tokens") or u_in.get("output_tokens") or 0),
            "total_tokens": int(u_in.get("total_tokens") or 0),
        }
        if self.usage["total_tokens"] == 0 and (self.usage["prompt_tokens"] or self.usage["completion_tokens"]):
            self.usage["total_tokens"] = self.usage["prompt_tokens"] + self.usage["completion_tokens"]
        self.cache_read_tokens: int = max(0, int(cache_read_tokens or u_in.get("cache_read_tokens") or 0))
        self.cache_write_tokens: int = max(0, int(cache_write_tokens or u_in.get("cache_write_tokens") or 0))
        self.context_tokens: int = max(0, int(context_tokens or u_in.get("context_tokens") or 0))
        self.last_tok_s: float = round(max(0.0, float(last_tok_s or 0.0)), 1)
        self.last_ttft_ms: float = round(max(0.0, float(last_ttft_ms or 0.0)), 1)
        self.steps_count: int = max(0, int(steps_count or 0))
        self.side_questions: List[Dict[str, Any]] = [dict(x) for x in (side_questions or []) if isinstance(x, dict)]
        self.side_clear_gen = int(side_clear_gen)
        self._side_lock = threading.RLock()
        self.uploads: List[Dict[str, Any]] = [dict(x) for x in (uploads or []) if isinstance(x, dict)]
        self.queued_messages: List[Dict[str, Any]] = [dict(x) for x in (queued_messages or []) if isinstance(x, dict)]
        self.goal_state: Optional[Dict[str, Any]] = dict(goal_state) if isinstance(goal_state, dict) else None

        norm_events: List[Dict[str, Any]] = []
        max_seq = -1
        for idx, raw_ev in enumerate(events or []):
            if not isinstance(raw_ev, dict):
                continue
            ev_copy = dict(raw_ev)
            raw_seq = ev_copy.get("seq")
            if isinstance(raw_seq, int) and not isinstance(raw_seq, bool) and raw_seq >= 0:
                s_val = raw_seq
            else:
                s_val = max_seq + 1 if max_seq >= 0 else idx
                ev_copy["seq"] = s_val
            if s_val > max_seq:
                max_seq = s_val
            norm_events.append(ev_copy)
        self.events: List[Dict[str, Any]] = norm_events
        if ui_events is not None:
            norm_ui: List[Dict[str, Any]] = []
            for raw_u in ui_events:
                if not isinstance(raw_u, dict):
                    continue
                u_copy = dict(raw_u)
                u_seq = u_copy.get("seq")
                if isinstance(u_seq, int) and not isinstance(u_seq, bool) and u_seq > max_seq:
                    max_seq = u_seq
                norm_ui.append(u_copy)
            self.ui_events: List[Dict[str, Any]] = norm_ui[-_UI_EVENTS_MAX_CAP:]
        else:
            self.ui_events = [
                dict(e) for e in norm_events if str(e.get("type") or "") in _UI_MESSAGE_EVENT_TYPES
            ][-_UI_EVENTS_MAX_CAP:]
        computed_next = max_seq + 1
        self._next_seq: int = (
            max(int(next_seq), computed_next)
            if isinstance(next_seq, int) and not isinstance(next_seq, bool)
            else computed_next
        )
        self.messages: List[Dict[str, Any]] = list(messages or [])

        self._lock = threading.RLock()
        self._stop_event = threading.Event()
        self._steer_queue: queue.Queue[Dict[str, Any]] = queue.Queue()
        self._subs: List[Tuple[queue.Queue[Optional[Dict[str, Any]]], bool]] = []
        self._active_proc: Optional[subprocess.Popen[str]] = None
        self._active_pid: Optional[int] = None
        self._active_tool_name: Optional[str] = None
        self._active_tool_started_at: Optional[float] = None
        self._persist_lock = threading.RLock()
        self._deleted: bool = False

    def mark_deleted(self) -> None:
        with self._persist_lock, self._lock:
            self._deleted = True

    def is_stop_requested(self) -> bool:
        with self._lock:
            ev = self._stop_event
        return ev.is_set()

    def enqueue_steer(self, text: str, images: Optional[List[Dict[str, Any]]] = None) -> None:
        clean = str(text or "").strip()
        imgs = [dict(x) for x in (images or []) if isinstance(x, dict)]
        if clean or imgs:
            self._steer_queue.put_nowait({"content": clean, "images": imgs})

    def has_pending_steer(self) -> bool:
        return not self._steer_queue.empty()

    def drain_steer_items(self) -> List[Dict[str, Any]]:
        items: List[Dict[str, Any]] = []
        while True:
            try:
                it = self._steer_queue.get_nowait()
                if isinstance(it, dict):
                    items.append(it)
                else:
                    items.append({"content": str(it), "images": []})
            except queue.Empty:
                break
        return items

    def drain_steers(self) -> List[str]:
        return [str(it.get("content") or "") for it in self.drain_steer_items() if str(it.get("content") or "")]

    def set_active_process(
        self,
        proc: subprocess.Popen[str],
        stop_ev: Optional[threading.Event] = None,
    ) -> None:
        with self._lock:
            if stop_ev is not None and (stop_ev.is_set() or self._stop_event is not stop_ev):
                kill_now = True
            else:
                self._active_proc = proc
                self._active_pid = proc.pid
                kill_now = False
        if kill_now:
            _kill_process_tree(proc.pid, proc)

    def clear_active_process(self, proc: subprocess.Popen[str]) -> None:
        with self._lock:
            if self._active_proc is proc:
                self._active_proc = None
                self._active_pid = None

    def set_active_tool(
        self,
        tool_name: str,
        started_at: float,
        stop_ev: Optional[threading.Event] = None,
    ) -> None:
        with self._lock:
            if stop_ev is not None and (stop_ev.is_set() or self._stop_event is not stop_ev):
                return
            self._active_tool_name = str(tool_name or "").strip() or None
            self._active_tool_started_at = started_at

    def clear_active_tool(self, stop_ev: Optional[threading.Event] = None) -> None:
        with self._lock:
            if stop_ev is not None and self._stop_event is not stop_ev:
                return
            self._active_tool_name = None
            self._active_tool_started_at = None

    @property
    def next_seq(self) -> int:
        with self._lock:
            return self._next_seq

    def emit_side(self, kind: str, **payload: Any) -> None:
        payload.update(session_id=self.id, clear_gen=self.side_clear_gen)
        self.emit_delta(kind, **payload)

    def emit_delta(self, event_type: str, **payload: Any) -> None:
        """Push transient streaming delta/control event ONLY to live subscribers (never persisted or sequenced)."""
        ev = {"type": event_type, "_ephemeral": True, **payload}
        with self._lock:
            subs = list(self._subs)
        for q, _ in subs:
            if event_type in ("stream_reset", "side_question_status", "side_question_queue", "side_question_error"):
                _push_control_event_nowait(q, ev)
            else:
                try:
                    q.put_nowait(ev)
                except queue.Full:
                    pass

    def emit(self, event_type: str, *, _before_publish: Optional[Callable] = None, **payload: Any) -> Dict[str, Any]:
        with self._lock:
            seq = self._next_seq
            self._next_seq += 1
            ev = {
                "type": event_type,
                "ts": time.strftime("%H:%M:%S"),
                **payload,
                "seq": seq,
            }
            self.updated_at = time.strftime("%Y-%m-%d %H:%M:%S")
            self.events.append(ev)
            if len(self.events) > 500:
                self.events = self.events[-400:]
            if event_type in _UI_MESSAGE_EVENT_TYPES:
                self.ui_events.append(ev)
                if len(self.ui_events) > _UI_EVENTS_MAX_CAP:
                    self.ui_events = self.ui_events[-_UI_EVENTS_MAX_CAP:]
            if _before_publish is not None:
                _before_publish()
            subs = list(self._subs)
        for q, _ in subs:
            _push_control_event_nowait(q, ev)
        return ev

    def close_streams(self, *, force_all: bool = False) -> None:
        with self._lock:
            subs = list(self._subs)
        for q, keep_open in subs:
            if not force_all and keep_open:
                continue
            _push_control_event_nowait(q, None)

    def subscribe(self, *, keep_open: bool = False) -> Tuple[List[Dict[str, Any]], queue.Queue[Optional[Dict[str, Any]]]]:
        q: queue.Queue[Optional[Dict[str, Any]]] = queue.Queue(maxsize=1024)
        with self._lock:
            hist = list(self.events)
            if self.status in ("running", "waiting_approval") or keep_open:
                self._subs.append((q, keep_open))
            else:
                q.put_nowait(None)
        return hist, q

    def unsubscribe(self, q: queue.Queue[Optional[Dict[str, Any]]]) -> None:
        with self._lock:
            self._subs = [(sq, ko) for sq, ko in self._subs if sq is not q]

    def stop(self) -> str:
        abort_note = ""
        with self._lock:
            self._stop_event.set()
            pid = self._active_pid
            proc = self._active_proc
            tool_name = self._active_tool_name
            tool_started = self._active_tool_started_at
            self._active_tool_name = None
            self._active_tool_started_at = None
            was_running = self.status in ("running", "waiting_approval")
            if was_running:
                self.status = "stopped"
                if tool_name:
                    elapsed = max(0.0, time.perf_counter() - tool_started) if tool_started is not None else 0.0
                    abort_note = f"已手动停止（中断时正在执行工具 {tool_name}，已耗时 {elapsed:.1f}s）"
                self.last_error = abort_note
            if self.goal_state and self.goal_state.get("active"):
                self.goal_state["active"] = False
                self.goal_state["status"] = "stopped"
        self.drain_steers()
        if pid or proc:
            _kill_process_tree(pid, proc)
        if was_running:
            self.emit("status", status="stopped", error=abort_note)
            self.persist()
            self.close_streams()
            return "stopped"
        return self.status

    def to_summary(self) -> Dict[str, Any]:
        with self._lock:
            goal_active = bool(self.goal_state and self.goal_state.get("active") and self.status == "running")
            return {
                "id": self.id,
                "title": self.title,
                "title_source": self.title_source,
                "target_url": self.target_url,
                "permission_mode": normalize_permission_mode(self.permission_mode),
                "pinned": bool(self.pinned),
                "archived": bool(self.archived),
                "tags": list(self.tags),
                "status": self.status,
                "error": self.last_error,
                "llm_profile_id": self.llm_profile_id,
                "llm_model": self.llm_model,
                "llm_reasoning_effort": self.llm_reasoning_effort,
                "model": self.model,
                "steps_count": self.steps_count,
                "input_tokens": int(self.usage.get("prompt_tokens") or 0),
                "output_tokens": int(self.usage.get("completion_tokens") or 0),
                "cache_read_tokens": self.cache_read_tokens,
                "cache_write_tokens": self.cache_write_tokens,
                "context_tokens": self.context_tokens,
                "last_tok_s": self.last_tok_s,
                "last_ttft_ms": self.last_ttft_ms,
                "queued_count": len(self.queued_messages),
                "goal_active": goal_active,
                "created_at": self.created_at,
                "updated_at": self.updated_at,
                "plan": list(self.plan),
                "usage": {
                    **dict(self.usage),
                    "cache_read_tokens": self.cache_read_tokens,
                    "cache_write_tokens": self.cache_write_tokens,
                    "context_tokens": self.context_tokens,
                    "last_tok_s": self.last_tok_s,
                    "last_ttft_ms": self.last_ttft_ms,
                },
                "event_count": self._next_seq,
                "next_seq": self._next_seq,
                "last_seq": self._next_seq - 1,
            }

    def to_detail(self) -> Dict[str, Any]:
        with self._lock:
            goal_active = bool(self.goal_state and self.goal_state.get("active") and self.status == "running")
            return {
                "id": self.id,
                "title": self.title,
                "title_source": self.title_source,
                "target_url": self.target_url,
                "permission_mode": normalize_permission_mode(self.permission_mode),
                "pinned": bool(self.pinned),
                "archived": bool(self.archived),
                "tags": list(self.tags),
                "status": self.status,
                "error": self.last_error,
                "llm_profile_id": self.llm_profile_id,
                "llm_model": self.llm_model,
                "llm_reasoning_effort": self.llm_reasoning_effort,
                "model": self.model,
                "steps_count": self.steps_count,
                "input_tokens": int(self.usage.get("prompt_tokens") or 0),
                "output_tokens": int(self.usage.get("completion_tokens") or 0),
                "cache_read_tokens": self.cache_read_tokens,
                "cache_write_tokens": self.cache_write_tokens,
                "context_tokens": self.context_tokens,
                "last_tok_s": self.last_tok_s,
                "last_ttft_ms": self.last_ttft_ms,
                "side_questions": [dict(x) for x in self.side_questions],
                "uploads": [dict(x) for x in self.uploads],
                "queued_messages": [dict(x) for x in self.queued_messages],
                "queued_count": len(self.queued_messages),
                "goal_state": dict(self.goal_state) if self.goal_state else None,
                "goal_active": goal_active,
                "created_at": self.created_at,
                "updated_at": self.updated_at,
                "plan": list(self.plan),
                "usage": {
                    **dict(self.usage),
                    "cache_read_tokens": self.cache_read_tokens,
                    "cache_write_tokens": self.cache_write_tokens,
                    "context_tokens": self.context_tokens,
                    "last_tok_s": self.last_tok_s,
                    "last_ttft_ms": self.last_ttft_ms,
                },
                "next_seq": self._next_seq,
                "events": list(self.events),
                "ui_events": list(self.ui_events),
            }

    def to_markdown(self) -> str:
        """Render full session transcript, telemetry, plan checklist, compaction cards, tool calls, and /btw Q&A into Markdown."""
        with self._lock:
            sid = self.id
            title = self.title
            target_url = self.target_url
            status = self.status
            model = self.model
            created_at = self.created_at
            updated_at = self.updated_at
            plan = list(self.plan)
            usage = dict(self.usage)
            cr = self.cache_read_tokens
            cw = self.cache_write_tokens
            ctx = self.context_tokens
            tok_s = self.last_tok_s
            ttft = self.last_ttft_ms
            events = _merge_ui_and_ring_events(list(self.ui_events), list(self.events))
            side_qs = list(self.side_questions)

        in_t = int(usage.get("prompt_tokens") or 0)
        out_t = int(usage.get("completion_tokens") or 0)
        hit_pct = min(100, max(0, round(cr / in_t * 100))) if in_t > 0 else 0

        lines: List[str] = [
            f"# {title}",
            "",
            f"- **Session ID**: `{sid}`",
            f"- **Status**: `{status}`",
        ]
        if target_url:
            lines.append(f"- **Target URL**: {target_url}")
        if model:
            lines.append(f"- **Model**: `{model}`")
        lines.extend([
            f"- **Created**: {created_at}",
            f"- **Updated**: {updated_at}",
            (
                f"- **Token Usage**: Prompt `{in_t}` / Completion `{out_t}` / Total `{usage.get('total_tokens', in_t + out_t)}`"
            ),
            (
                f"- **Cache & Performance**: Cache Read `{cr}` ({hit_pct}%) / Cache Write `{cw}` / "
                f"Context `{ctx}` / Speed `{tok_s:.1f} tok/s` / TTFT `{ttft:.1f} ms`"
            ),
            "",
        ])

        if plan:
            mark_map = {"done": "x", "in_progress": "-", "failed": "!", "pending": " "}
            lines.append("## 执行计划")
            lines.append("")
            for st in plan:
                mark = mark_map.get(st.get("status", "pending"), " ")
                lines.append(f"- [{mark}] {st.get('title', '')} (`{st.get('status', 'pending')}`)")
            lines.append("")

        lines.append("## 对话与工具调用记录")
        lines.append("")

        tool_end_by_id: Dict[str, Dict[str, Any]] = {}
        for ev in events:
            if ev.get("type") == "tool_end" and ev.get("call_id"):
                tool_end_by_id[str(ev["call_id"])] = ev

        rendered_tool_ends = set()
        for ev in events:
            et = ev.get("type")
            ts = ev.get("ts") or ""
            if et == "user_msg":
                tag = " · 实时纠偏" if ev.get("steered") else (" · /goal" if ev.get("goal") else "")
                lines.append(f"### 用户 ({ts}{tag})")
                lines.append("")
                lines.append(str(ev.get("content") or ""))
                ev_imgs = ev.get("images") if isinstance(ev.get("images"), list) else []
                if ev_imgs:
                    img_labels = [str(im.get("name") or im.get("subpath") or "image") for im in ev_imgs if isinstance(im, dict)]
                    if img_labels:
                        lines.append("")
                        lines.append(f"> 附带图片: {', '.join(img_labels)}")
                if ev.get("target_url"):
                    lines.append("")
                    lines.append(f"> Target URL: {ev['target_url']}")
                lines.append("")
            elif et == "assistant_msg":
                step_tag = f"Step {ev['step']}" if ev.get("step") else ""
                wrap_tag = " · 收尾总结" if ev.get("wrap_up") else ""
                meta = " · ".join(p for p in (step_tag, ts) if p)
                lines.append(f"### AI Agent ({meta}{wrap_tag})")
                lines.append("")
                if ev.get("thinking"):
                    lines.extend(["<details>", "<summary>思考过程</summary>", "", str(ev["thinking"]), "", "</details>", ""])
                lines.append(str(ev.get("content") or ""))
                lines.append("")
            elif et == "compaction":
                item = ev.get("item") if isinstance(ev.get("item"), dict) else ev
                tb = int(item.get("tokens_before") or 0)
                ta = int(item.get("tokens_after") or 0)
                dropped = int(item.get("dropped_messages") or 0)
                lines.append(f"### 上下文压缩检查点 ({tb} -> {ta} tokens · 归档 {dropped} 条 · {ts})")
                lines.append("")
                lines.append(str(item.get("content") or ""))
                lines.append("")
            elif et == "tool_start":
                cid = str(ev.get("call_id") or "")
                tname = str(ev.get("name") or "tool")
                end_ev = tool_end_by_id.get(cid)
                if end_ev:
                    rendered_tool_ends.add(cid)
                    state_txt = "成功" if end_ev.get("ok", True) else "失败"
                    dur_txt = f"{end_ev.get('duration_ms', 0)}ms"
                    header = f"#### 工具调用: `{tname}` ({state_txt} · {dur_txt} · {ts})"
                else:
                    header = f"#### 工具调用: `{tname}` (执行中/已中止 · {ts})"
                lines.append(header)
                lines.append("")
                args_json = json.dumps(ev.get("args") or {}, ensure_ascii=False, indent=2)
                lines.append("**Arguments:**")
                lines.append("```json")
                lines.append(args_json[:4000])
                lines.append("```")
                if end_ev:
                    res_json = json.dumps(end_ev.get("result") if end_ev.get("result") is not None else {}, ensure_ascii=False, indent=2)
                    lines.append("**Result:**")
                    lines.append("```json")
                    lines.append(res_json[:4000])
                    lines.append("```")
                lines.append("")
            elif et == "tool_end":
                cid = str(ev.get("call_id") or "")
                if cid and cid in rendered_tool_ends:
                    continue
                tname = str(ev.get("name") or "tool")
                state_txt = "成功" if ev.get("ok", True) else "失败"
                lines.append(f"#### 工具结果: `{tname}` ({state_txt} · {ev.get('duration_ms', 0)}ms · {ts})")
                lines.append("")
                res_json = json.dumps(ev.get("result") if ev.get("result") is not None else {}, ensure_ascii=False, indent=2)
                lines.append("```json")
                lines.append(res_json[:4000])
                lines.append("```")
                lines.append("")
            elif et == "status" and ev.get("status") == "error" and ev.get("error"):
                lines.append(f"> **运行异常 ({ts})**: {ev['error']}")
                lines.append("")
            elif et == "status" and ev.get("status") == "stopped" and ev.get("error"):
                lines.append(f"> **手动停止 ({ts})**: {ev['error']}")
                lines.append("")

        if side_qs:
            lines.extend(["## 旁白提问 (/btw)", ""])
            for sq in side_qs:
                sq_imgs = sq.get("images") if isinstance(sq.get("images"), list) else []
                sq_img_labels = [str(im.get("name") or im.get("subpath") or "image") for im in sq_imgs if isinstance(im, dict)]
                q_line = str(sq.get("question") or "")
                if sq_img_labels:
                    q_line = f"{q_line} [附带图片: {', '.join(sq_img_labels)}]".strip()
                lines.extend([
                    f"### Q ({sq.get('ts', '')} · `{sq.get('model', '')}` · {sq.get('latency_ms', 0)}ms)",
                    "",
                    f"**问**：{q_line}",
                    "",
                    f"**答**：{sq.get('answer', '')}",
                    "",
                ])

        return "\n".join(lines).rstrip() + "\n"

    def persist(
        self, *, status_override: Optional[str] = None, error_override: Optional[str] = None,
        strict: bool = False,
    ) -> None:
        if not _SAFE_SESSION_ID_RE.fullmatch(self.id) or self._deleted:
            if strict:
                raise KeyError("会话已删除")
            return
        with self._persist_lock:
            with self._lock:
                if self._deleted:
                    if strict:
                        raise KeyError("会话已删除")
                    return
                trimmed_msgs = _strip_ephemeral_image_bytes(_slice_messages_safely(self.messages, _PERSIST_MAX_MESSAGES))
                payload = {
                    "id": self.id,
                    "title": self.title,
                    "title_source": self.title_source,
                    "target_url": self.target_url,
                    "permission_mode": normalize_permission_mode(self.permission_mode),
                    "pinned": bool(self.pinned),
                    "archived": bool(self.archived),
                    "tags": list(self.tags),
                    "status": self.status if status_override is None else status_override,
                    "error": self.last_error if error_override is None else error_override,
                    "llm_profile_id": self.llm_profile_id,
                    "llm_model": self.llm_model,
                    "llm_reasoning_effort": self.llm_reasoning_effort,
                    "model": self.model,
                    "steps_count": self.steps_count,
                    "cache_read_tokens": self.cache_read_tokens,
                    "cache_write_tokens": self.cache_write_tokens,
                    "context_tokens": self.context_tokens,
                    "last_tok_s": self.last_tok_s,
                    "last_ttft_ms": self.last_ttft_ms,
                    "side_questions": [dict(x) for x in self.side_questions[-30:]],
                    "side_clear_gen": self.side_clear_gen,
                    "uploads": [dict(x) for x in self.uploads[-50:]],
                    "queued_messages": [dict(x) for x in self.queued_messages[-20:]],
                    "goal_state": dict(self.goal_state) if self.goal_state else None,
                    "created_at": self.created_at,
                    "updated_at": self.updated_at,
                    "plan": list(self.plan),
                    "usage": dict(self.usage),
                    "next_seq": self._next_seq,
                    "events": list(self.events),
                    "ui_events": list(self.ui_events),
                    "messages": trimmed_msgs,
                }
            try:
                AGENT_SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
                out_path = AGENT_SESSIONS_DIR / f"{self.id}.json"
                tmp_path = out_path.with_suffix(".json.tmp")
                tmp_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
                if os.name != "nt":
                    try:
                        os.chmod(tmp_path, 0o600)
                    except OSError:
                        pass
                os.replace(tmp_path, out_path)
            except Exception:
                if strict:
                    raise

    @classmethod
    def from_dict(cls, data: Dict[str, Any]) -> "AgentSession":
        status = str(data.get("status") or "idle")
        if status in ("running", "waiting_approval"):
            # Recovered from disk after process restart; never falsely claim running
            status = "stopped"
        raw_msgs = data.get("messages") if isinstance(data.get("messages"), list) else []
        raw_next_seq = data.get("next_seq")
        return cls(
            session_id=str(data["id"]),
            title=str(data.get("title") or ""),
            title_source=str(data.get("title_source") or ""),
            target_url=str(data.get("target_url") or ""),
            permission_mode=normalize_permission_mode(data.get("permission_mode")),
            pinned=bool(data.get("pinned", False)),
            archived=bool(data.get("archived", False)),
            tags=data.get("tags") if isinstance(data.get("tags"), list) else [],
            status=status,
            last_error=str(data.get("error") or ""),
            created_at=data.get("created_at"),
            updated_at=data.get("updated_at"),
            plan=data.get("plan") if isinstance(data.get("plan"), list) else [],
            usage=data.get("usage") if isinstance(data.get("usage"), dict) else None,
            events=data.get("events") if isinstance(data.get("events"), list) else [],
            ui_events=data.get("ui_events") if isinstance(data.get("ui_events"), list) else None,
            messages=_repair_dangling_tool_calls(raw_msgs),
            next_seq=raw_next_seq if isinstance(raw_next_seq, int) and not isinstance(raw_next_seq, bool) else None,
            llm_profile_id=str(data.get("llm_profile_id") or ""),
            llm_model=str(data.get("llm_model") or ""),
            llm_reasoning_effort=str(data.get("llm_reasoning_effort") or ""),
            model=str(data.get("model") or ""),
            cache_read_tokens=int(data.get("cache_read_tokens") or 0),
            cache_write_tokens=int(data.get("cache_write_tokens") or 0),
            context_tokens=int(data.get("context_tokens") or 0),
            last_tok_s=float(data.get("last_tok_s") or 0.0),
            last_ttft_ms=float(data.get("last_ttft_ms") or 0.0),
            steps_count=int(data.get("steps_count") or 0),
            side_questions=data.get("side_questions") if isinstance(data.get("side_questions"), list) else [],
            side_clear_gen=data.get("side_clear_gen", 0),
            uploads=data.get("uploads") if isinstance(data.get("uploads"), list) else [],
            queued_messages=data.get("queued_messages") if isinstance(data.get("queued_messages"), list) else [],
            goal_state=data.get("goal_state") if isinstance(data.get("goal_state"), dict) else None,
        )


_FAILURE_GUARD = None
_FAILURE_GUARD_LOCK = threading.Lock()
_FAILURE_GUARD_SKIP_FLAGS: Tuple[str, ...] = (
    "stopped",
    "cancelled",
    "tripped",
    "loop_blocked",
    "blocked_by_guard",
    "rejected_by_user",
    "skipped",
)


def _should_skip_failure_guard_observe(res: Any) -> bool:
    """非真实工具执行失败（手动停止、取消、熔断、护栏拒绝、审批拒审、纠偏跳过）不计入重复失败熔断。"""
    if not isinstance(res, dict):
        return False
    return any(bool(res.get(flag)) for flag in _FAILURE_GUARD_SKIP_FLAGS)


def _get_failure_guard():
    """同参数重复失败熔断（默认 3 次 / 30 分钟）；REGISTER_FAILURE_GUARD=0 可关。"""
    global _FAILURE_GUARD
    import os as _os

    if str(_os.environ.get("REGISTER_FAILURE_GUARD", "1")).strip().lower() in ("0", "false", "no", "off"):
        return None
    guard = _FAILURE_GUARD
    if guard is None:
        with _FAILURE_GUARD_LOCK:
            guard = _FAILURE_GUARD
            if guard is None:
                from core.failure_guard import RepeatFailureGuard

                guard = RepeatFailureGuard(threshold=3, window_s=1800.0)
                _FAILURE_GUARD = guard
    return guard


def _code_salt(name: str, args: Dict[str, Any]) -> str:
    """把适配器源码与 config.json 的 sha 混进熔断键：改完脚本或配置重跑同参数不能被误熔断。"""
    parts: List[str] = []
    raw = str((args or {}).get("name") or (args or {}).get("adapter") or "").strip()
    if raw:
        clean = raw[:-3] if raw.lower().endswith(".py") else raw
        for cand in (clean, clean.lower().replace("-", "_")):
            if not cand or "/" in cand or "\\" in cand or ".." in cand:
                continue
            try:
                p = SITES_DIR / f"{cand}.py"
                if p.is_file():
                    parts.append("code:" + hashlib.sha256(p.read_bytes()).hexdigest()[:16])
                    break
            except OSError:
                pass
    try:
        if CONFIG_FILE.is_file():
            parts.append("cfg:" + hashlib.sha256(CONFIG_FILE.read_bytes()).hexdigest()[:16])
    except OSError:
        pass
    return "|".join(parts)


def _execute_tool_call_guarded(
    name: str,
    args: Dict[str, Any],
    session: AgentSession,
    *,
    stop_ev: Optional[threading.Event] = None,
    defer_observe: bool = False,
) -> Dict[str, Any]:
    """带熔断的工具执行：同工具同参数同代码指纹，连败 3 次即拒绝原样重试。"""
    guard = _get_failure_guard()
    if guard is None:
        return _execute_tool_call(name, args, session, stop_ev=stop_ev)
    salt = _code_salt(name, args)
    try:
        verdict = guard.check(name, args, salt=salt)
        if verdict.get("tripped"):
            return {
                "ok": False,
                "tripped": True,
                "error": str(verdict.get("message") or "熔断：请换打法"),
            }
    except Exception:
        pass
    res = _execute_tool_call(name, args, session, stop_ev=stop_ev)
    if (
        not defer_observe
        and not (stop_ev is not None and stop_ev.is_set())
        and not _should_skip_failure_guard_observe(res)
    ):
        try:
            guard.observe(
                name,
                args,
                ok=bool((res or {}).get("ok", True)),
                output=str((res or {}).get("error") or "")[:160],
                salt=salt,
            )
        except Exception:
            pass
    return res


def _execute_tool_call(
    name: str,
    args: Dict[str, Any],
    session: AgentSession,
    *,
    stop_ev: Optional[threading.Event] = None,
) -> Dict[str, Any]:
    if name in _dev_tools.DEV_TOOL_NAMES:
        allow_del = bool(getattr(_TOOL_EXEC_CTX, "allow_delete", False))
        _ok, _payload = _dev_tools.dispatch(name, args, allow_delete=allow_del)
        return {"ok": bool(_ok), "tool": name, "result": _payload} if _ok else {"ok": False, "tool": name, "error": _payload}
    if name == "pre_research":
        raw_gh = args.get("include_github", False)
        if isinstance(raw_gh, bool):
            inc_gh = raw_gh
        elif isinstance(raw_gh, (int, float)):
            inc_gh = bool(raw_gh)
        else:
            inc_gh = str(raw_gh or "").strip().lower() in ("1", "true", "yes", "on")
        gh_q = str(args.get("github_query") or "").strip()
        return tool_pre_research(
            str(args.get("query") or ""),
            target_url=str(args.get("target_url") or args.get("url") or ""),
            include_github=inc_gh,
            github_query=gh_q,
        )
    if name == "search_github_repos":
        return tool_search_github_repos(
            str(args.get("action") or "search"),
            query=str(args.get("query") or ""),
            repo=str(args.get("repo") or ""),
            path=str(args.get("path") or ""),
            language=str(args.get("language") or ""),
            sort=str(args.get("sort") or "best"),
            limit=int(args.get("limit") or 6),
        )
    if name == "probe_url":
        return tool_probe_url(
            str(args.get("url") or ""),
            session_id=session.id,
            export_har=bool(args.get("export_har", False)),
            capture_id=str(args.get("capture_id") or ""),
        )
    if name == "list_adapters":
        return tool_list_adapters()
    if name == "read_adapter":
        return tool_read_adapter(
            str(args.get("name") or ""),
            start_line=args.get("start_line"),
            end_line=args.get("end_line"),
            keyword=str(args.get("keyword") or ""),
        )
    if name == "write_adapter":
        return tool_write_adapter(str(args.get("name") or ""), str(args.get("code") or ""), session_id=session.id)
    if name == "patch_adapter":
        return tool_patch_adapter(
            str(args.get("name") or ""),
            old_text=str(args.get("old_text") or ""),
            new_text=str(args.get("new_text") if args.get("new_text") is not None else ""),
            edits=args.get("edits") if isinstance(args.get("edits"), list) else None,
            session_id=session.id,
        )
    if name == "run_adapter_once":
        return tool_run_adapter_once(str(args.get("adapter") or ""), session=session, stop_ev=stop_ev)
    if name == "read_failures":
        return tool_read_failures(limit=args.get("limit", 20))
    if name == "read_core_file":
        return tool_read_core_file(
            str(args.get("path") or ""),
            start_line=args.get("start_line"),
            end_line=args.get("end_line"),
            query=str(args.get("query") or ""),
        )
    if name == "run_scratch_python":
        return tool_run_scratch_python(
            str(args.get("code") or ""),
            filename=str(args.get("filename") or ""),
            timeout_sec=int(args.get("timeout_sec") or 45),
            session=session,
            stop_ev=stop_ev,
        )
    if name == "read_session_file":
        return tool_read_session_file(
            session.id,
            name=str(args.get("name") or ""),
            start_line=args.get("start_line"),
            end_line=args.get("end_line"),
            query=str(args.get("query") or ""),
        )
    if name == "view_image":
        return tool_view_image(
            session.id,
            str(args.get("path") or ""),
            detail=str(args.get("detail") or "auto"),
            question=str(args.get("question") or ""),
        )
    if name == "analyze_har":
        return tool_analyze_har(
            session.id,
            filename=str(args.get("filename") or ""),
            har_text=str(args.get("har_text") or ""),
            site_name=str(args.get("site_name") or ""),
        )
    if name == "check_infra":
        return tool_check_infra(check_ip_score=bool(args.get("check_ip_score", False)))
    if name == "manage_builtin_mail":
        return tool_manage_builtin_mail(
            str(args.get("action") or "status"),
            text=str(args.get("text") or ""),
            fmt=str(args.get("format") or "auto"),
            email=str(args.get("email") or ""),
            status=str(args.get("status") or "all"),
            mark_status=str(args["mark_status"]) if args.get("mark_status") is not None else None,
            limit=int(args.get("limit") or 20),
        )
    if name == "manage_builtin_proxies":
        return tool_manage_builtin_proxies(
            str(args.get("action") or "status"),
            text=str(args.get("text") or ""),
            default_scheme=str(args.get("default_scheme") or "http"),
            gateway_url=str(args.get("gateway_url") or ""),
            preset=str(args.get("preset") or "smartproxy"),
            country=str(args.get("country") or "us"),
            label=str(args.get("label") or ""),
            url=str(args.get("url") or ""),
            source_id=int(args.get("source_id") or 0),
            pull_now=bool(args.get("pull_now", False)),
            target_url=str(args.get("target_url") or ""),
            limit=int(args.get("limit") or 20),
        )
    if name == "verify_accounts":
        return tool_verify_accounts(
            base_url=str(args.get("base_url") or ""),
            limit=int(args.get("limit") or 10),
        )
    if name == "detect_captcha_widget":
        return tool_detect_captcha_widget(
            str(args.get("url") or ""),
            proxy=str(args.get("proxy") or ""),
            timeout_s=_safe_int_bound(args.get("timeout_s"), 30, 10, 120),
            headless=bool(args.get("headless", True)),
            settle_s=_safe_float_bound(args.get("settle_s"), 12.0, 0.0, 60.0),
        )
    if name == "grab_captcha_ticket":
        return tool_grab_captcha_ticket(
            str(args.get("url") or ""),
            proxy=str(args.get("proxy") or ""),
            timeout_s=_safe_int_bound(args.get("timeout_s"), 60, 10, 300),
            headless=bool(args.get("headless", False)),
        )
    if name == "update_plan":
        steps = _normalize_plan_steps(args.get("steps"))
        plan_steps = [
            {
                "id": f"p_{i}",
                "title": s["title"],
                "status": "running" if s["status"] == "in_progress" else s["status"],
            }
            for i, s in enumerate(steps)
        ]
        with session._lock:
            session.plan = steps
        session.emit("plan", steps=steps, plan_steps=plan_steps)
        session.persist()
        return {"ok": True, "plan": steps}
    if name in ("vault_list", "vault_pick_link", "vault_get_item", "vault_call_service", "vault_ingest"):
        from core.resource_vault import get_resource_vault
        from core.secrets import sanitize_error_text

        try:
            args_blob = json.dumps(args or {}, ensure_ascii=False)
        except Exception:
            args_blob = str(args or "")
        if "{{secret:" in args_blob:
            return {"ok": False, "error": "安全拦截：素材库工具禁止传入凭据句柄"}

        def _comm_bool(val: Any, default: bool) -> bool:
            if isinstance(val, bool):
                return val
            if isinstance(val, (int, float)):
                return bool(val)
            if isinstance(val, str):
                low = val.strip().lower()
                if low in ("1", "true", "yes", "on"):
                    return True
                if low in ("0", "false", "no", "off", ""):
                    return False
            return default

        store = get_resource_vault((RESULTS_DIR / "resource_vault.db").resolve())
        try:
            if name == "vault_list":
                return store.agent_list_catalog(
                    section=str(args.get("section") or "all"),
                    category=str(args.get("category") or ""),
                    tag=str(args.get("tag") or ""),
                    query=str(args.get("query") or ""),
                    site=str(args.get("site") or ""),
                )
            if name == "vault_pick_link":
                return store.pick_link(
                    category=str(args.get("category") or "github"),
                    tag=str(args.get("tag") or ""),
                    site=str(args.get("site") or ""),
                    mode=str(args.get("mode") or "least_used"),
                    avoid_same_site=_comm_bool(args.get("avoid_same_site"), True),
                    mark_used=_comm_bool(args.get("mark_used"), True),
                )
            if name == "vault_get_item":
                return store.get_reusable_item_for_agent(str(args.get("id_or_slug") or ""))
            if name == "vault_call_service":
                try:
                    t_sec = float(args.get("timeout") or 25.0)
                except (TypeError, ValueError):
                    t_sec = 25.0
                return store.call_service_http(
                    str(args.get("service") or ""),
                    path=str(args.get("path") or ""),
                    method=str(args.get("method") or "GET"),
                    headers=args.get("headers") if isinstance(args.get("headers"), dict) else None,
                    params=args.get("params") if isinstance(args.get("params"), dict) else None,
                    json_body=args.get("json_body"),
                    body=str(args["body"]) if args.get("body") is not None else None,
                    timeout=max(3.0, min(60.0, t_sec)),
                    max_bytes=32768,
                )
            if name == "vault_ingest":
                raw_ar = args.get("allow_agent_read")
                eff_ar = None if raw_ar is None else _comm_bool(raw_ar, False)
                return store.ingest_materials(
                    str(args.get("raw_text") or ""),
                    target_section=str(args.get("target_section") or "auto"),
                    provider=str(args.get("provider") or ""),
                    service_slug=str(args.get("service_slug") or ""),
                    service_name=str(args.get("service_name") or ""),
                    base_url=str(args.get("base_url") or ""),
                    tags=args.get("tags"),
                    site_scope=str(args.get("site_scope") or "*"),
                    note=str(args.get("note") or ""),
                    allow_agent_read=eff_ar,
                    dry_run=_comm_bool(args.get("dry_run"), False),
                    probe=_comm_bool(args.get("probe"), False),
                    probe_existing=_comm_bool(args.get("probe_existing"), False),
                )
        except (KeyError, ValueError) as exc:
            msg = str(exc.args[0]) if isinstance(exc, KeyError) and exc.args else str(exc)
            return {"ok": False, "error": f"素材库调用失败: {sanitize_error_text(msg, 300)}"}
        except Exception as exc:
            return {"ok": False, "error": f"素材库执行异常: {sanitize_error_text(f'{type(exc).__name__}: {exc}', 300)}"}
    return {"ok": False, "error": f"未知工具: {name}"}


def _compact_tool_result_for_ui(result: Dict[str, Any]) -> Dict[str, Any]:
    """Keep SSE/persisted tool output concise so browser DOM stays responsive."""
    raw = json.dumps(result, ensure_ascii=False)
    if len(raw) <= 6000:
        return result
    compact = dict(result)
    for k in ("code", "output_tail", "content", "skeleton", "diff", "result", "error"):
        if isinstance(compact.get(k), str) and len(compact[k]) > 2500:
            compact[k] = compact[k][:2500] + "\n... [truncated]"
    return compact


def _serialize_tool_result_for_llm(tool_res: Any) -> str:
    """Serialize tool output for sess.messages with deterministic 12KB head-key preservation."""
    tool_text = json.dumps(tool_res, ensure_ascii=False)
    if len(tool_text) <= 12_000:
        return tool_text
    if isinstance(tool_res, dict):
        compact_keep: Dict[str, Any] = {}
        for sk in (
            "ok", "adapter", "returncode", "exit_code", "accounts_delta",
            "new_accounts_added", "new_valid_credentials_added", "valid_count",
            "checkpoint_id", "written_path", "path", "har_path", "capture_id",
            "view_image_path", "error", "loop_blocked",
        ):
            if sk in tool_res:
                compact_keep[sk] = tool_res[sk]
        if isinstance(tool_res.get("new_accounts"), list):
            compact_keep["new_accounts"] = tool_res["new_accounts"][:5]
        compact_keep["output_tail"] = str(
            tool_res.get("output_tail") or tool_res.get("stderr") or tool_text[:6000]
        )[-4000:]
        compact_keep["truncated"] = True
        return json.dumps(compact_keep, ensure_ascii=False)[:12_000]
    return tool_text[:12_000] + " ... [truncated]"


def _normalize_tool_calls_for_history(tool_calls: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Copy tool_calls preserving Gemini `thought_signature` alongside OpenAI id/type/function."""
    out: List[Dict[str, Any]] = []
    for tc in tool_calls or []:
        if not isinstance(tc, dict):
            continue
        tc_copy = dict(tc)
        tsig = tc_copy.get("thought_signature") or tc_copy.get("thoughtSignature")
        if isinstance(tsig, str) and tsig.strip():
            tc_copy["thought_signature"] = tsig.strip()
        tc_copy.pop("thoughtSignature", None)
        out.append(tc_copy)
    return out


MAX_EMPTY_NUDGES = 2
_GUARD_CFG_LOCK = threading.Lock()


def _guard_rules_file() -> Path:
    return RESULTS_DIR / "agent_guard_rules.json"


def _guard_rules_meta_file() -> Path:
    return RESULTS_DIR / "agent_guard_rules_meta.json"


def _load_known_guard_rule_ids_unlocked() -> set[str]:
    mp = _guard_rules_meta_file()
    if not mp.is_file():
        return set()
    try:
        data = json.loads(mp.read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("known_guard_rules"), list):
            return {str(x).strip() for x in data["known_guard_rules"] if str(x).strip()}
    except Exception:
        pass
    return set()


def _save_known_guard_rule_ids_unlocked(known_ids: set[str]) -> None:
    mp = _guard_rules_meta_file()
    mp.parent.mkdir(parents=True, exist_ok=True)
    tmp = mp.with_suffix(".json.tmp")
    tmp.write_text(
        json.dumps({"known_guard_rules": sorted(known_ids)}, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    os.replace(tmp, mp)


def _default_guard_rules() -> List[Dict[str, Any]]:
    return [
        {
            "id": "rule_no_fake_active",
            "name": "拦截假 Active 占位凭据",
            "description": "禁止在写入/修补适配器时硬编码 Active/OK/placeholder 作为 api_key 伪造成功。",
            "tool": "write_adapter",
            "pattern": r"""["']api_key["']\s*[:=]\s*["'](Active|OK|placeholder)["']""",
            "policy": "deny",
            "priority": 100,
            "enabled": True,
        },
        {
            "id": "rule_confirm_delete_scratch",
            "name": "禁止擅自删除文件/目录/数据（临时脚本需审批）",
            "description": "run_scratch_python 包含文件、目录或数据库删除操作前必须经用户批准。",
            "tool": "run_scratch_python",
            "pattern": _COMM_DELETE_PRIMITIVE_PATTERN,
            "policy": "ask",
            "priority": 95,
            "enabled": True,
        },
        {
            "id": "rule_confirm_delete_dev_cmd",
            "name": "禁止擅自删除文件/目录（开发命令需审批）",
            "description": "run_dev_command 包含删除指令前必须经用户批准（普通开发命令审批不会解锁删除权）。",
            "tool": "run_dev_command",
            "pattern": _COMM_DELETE_PRIMITIVE_PATTERN,
            "policy": "ask",
            "priority": 95,
            "enabled": True,
        },
        {
            "id": "rule_confirm_run",
            "name": "试跑适配器前人工审批（默认关闭）",
            "description": "开启后，Agent 在执行 run_adapter_once 前会暂停等待人工批准。",
            "tool": "run_adapter_once",
            "pattern": r".*",
            "policy": "ask",
            "priority": 30,
            "enabled": False,
        },
        {
            "id": "rule_confirm_dev_command",
            "name": "执行开发命令前人工审批",
            "description": "默认开启：Agent 调用 run_dev_command 执行本地命令前须经人工确认。",
            "tool": "run_dev_command",
            "pattern": r".*",
            "policy": "ask",
            "priority": 80,
            "enabled": True,
        },
        {
            "id": "rule_confirm_core_write",
            "name": "改写工程源码前人工审批",
            "description": "默认开启：Agent 调用 write_core_file 写入核心代码前须经人工确认。",
            "tool": "write_core_file",
            "pattern": r".*",
            "policy": "ask",
            "priority": 75,
            "enabled": True,
        },
        {
            "id": "rule_confirm_core_patch",
            "name": "补丁修改工程源码前人工审批",
            "description": "默认开启：Agent 调用 patch_core_file 修补核心代码前须经人工确认。",
            "tool": "patch_core_file",
            "pattern": r".*",
            "policy": "ask",
            "priority": 75,
            "enabled": True,
        },
    ]


def _normalize_guard_rule(raw: Dict[str, Any]) -> Dict[str, Any]:
    policy = str(raw.get("policy") or "ask").strip().lower()
    if policy not in ("deny", "ask", "allow"):
        policy = "ask"
    try:
        prio = max(0, min(1000, int(raw.get("priority", 50))))
    except (TypeError, ValueError):
        prio = 50
    return {
        "id": str(raw.get("id") or f"rule_{secrets.token_hex(4)}").strip(),
        "name": str(raw.get("name") or "未命名规则").strip()[:100],
        "description": str(raw.get("description") or "").strip()[:300],
        "tool": str(raw.get("tool") or "*").strip() or "*",
        "pattern": str(raw.get("pattern") or ".*").strip()[:600],
        "policy": policy,
        "priority": prio,
        "enabled": bool(raw.get("enabled", True)),
    }


_MIGRATED_DEFAULT_ASK_IDS: Tuple[str, ...] = (
    "rule_confirm_delete_scratch",
    "rule_confirm_delete_dev_cmd",
    "rule_confirm_dev_command",
    "rule_confirm_core_write",
    "rule_confirm_core_patch",
)


def _load_guard_rules_unlocked(*, migrate: bool = True) -> List[Dict[str, Any]]:
    fp = _guard_rules_file()
    if not fp.is_file():
        return _default_guard_rules()
    try:
        data = json.loads(fp.read_text(encoding="utf-8"))
        if isinstance(data, list):
            rules = [_normalize_guard_rule(r) for r in data if isinstance(r, dict)]
            if migrate:
                existing_ids = {r["id"] for r in rules}
                known_ids = _load_known_guard_rule_ids_unlocked()
                defaults_by_id = {r["id"]: r for r in _default_guard_rules()}
                added = False
                for rid in _MIGRATED_DEFAULT_ASK_IDS:
                    if rid not in existing_ids and rid not in known_ids and rid in defaults_by_id:
                        rules.append(dict(defaults_by_id[rid]))
                        existing_ids.add(rid)
                        added = True
                new_known = known_ids | existing_ids | set(_MIGRATED_DEFAULT_ASK_IDS)
                if added:
                    try:
                        _save_guard_rules_unlocked(rules)
                    except Exception:
                        pass
                if added or new_known != known_ids:
                    try:
                        _save_known_guard_rule_ids_unlocked(new_known)
                    except Exception:
                        pass
            return rules
    except Exception:
        pass
    return _default_guard_rules()


def load_guard_rules() -> List[Dict[str, Any]]:
    with _GUARD_CFG_LOCK:
        return _load_guard_rules_unlocked(migrate=True)


def _save_guard_rules_unlocked(rules: List[Dict[str, Any]]) -> None:
    fp = _guard_rules_file()
    fp.parent.mkdir(parents=True, exist_ok=True)
    tmp = fp.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(rules, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, fp)


def get_available_tools_meta() -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for t in TOOL_SCHEMAS:
        fn = t["function"]
        name = fn["name"]
        meta = TOOL_META.get(name, {})
        out.append({
            "name": name,
            "label": meta.get("label") or name,
            "description": fn.get("description") or "",
            "risk": meta.get("risk") or ("exec" if "run_" in name else "write" if ("write_" in name or "patch_" in name) else "read"),
            "category": meta.get("category") or "general",
        })
    return out


def _compute_next_max_tokens_override(eff_cap: int, cur_override: Optional[int]) -> int:
    base = max(int(eff_cap or 0), int(cur_override or 0), 4096)
    if base < 16384:
        return 16384
    if base < 32768:
        return 32768
    return 65536


def _call_compat_chat_completion(
    messages: List[Dict[str, Any]],
    tools: Optional[List[Dict[str, Any]]],
    system_prompt: str,
    *,
    config_override: Optional[Dict[str, Any]] = None,
    timeout: float = 90.0,
    max_tokens_override: Optional[int] = None,
    session_id: str = "",
) -> Dict[str, Any]:
    """Call `llm_client.chat_completion` safely even when unit tests monkeypatch it with a narrow signature."""
    fn = llm_client.chat_completion
    kwargs: Dict[str, Any] = {
        "messages": messages,
        "tools": tools,
        "system_prompt": system_prompt,
    }
    try:
        sig = inspect.signature(fn)
        has_varkw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values())
        if "config_override" in sig.parameters or has_varkw:
            kwargs["config_override"] = config_override
        if "timeout" in sig.parameters or has_varkw:
            kwargs["timeout"] = timeout
        if max_tokens_override is not None and ("max_tokens_override" in sig.parameters or has_varkw):
            kwargs["max_tokens_override"] = max_tokens_override
        if session_id and ("session_id" in sig.parameters or has_varkw):
            kwargs["session_id"] = session_id
    except (TypeError, ValueError):
        kwargs["config_override"] = config_override
    return fn(**kwargs)


_BUILTIN_HARD_DENY_RULES: Tuple[Dict[str, Any], ...] = (
    {
        "id": "builtin_no_fake_active",
        "name": "内置底线：禁止假 Active 占位凭据",
        "description": "不可被规则文件清空或覆盖：禁止写入/修补适配器硬编码 Active/OK/placeholder 作为 api_key。",
        "tools": ("write_adapter", "patch_adapter"),
        "pattern": r"""["']api_key["']\s*[:=]\s*["'](Active|OK|placeholder)["']""",
        "policy": "deny",
        "priority": 10000,
        "enabled": True,
    },
    {
        "id": "builtin_protect_guard_and_init",
        "name": "内置底线：禁止诊断脚本篡改护栏或适配器入口",
        "description": "禁止 run_scratch_python / run_dev_command 直接篡改 sites/__init__.py、agent_guard_rules.json 或安全核心模块。",
        "tools": ("run_scratch_python", "run_dev_command"),
        "pattern": (
            r"""(?:sites[/\\]+__init__\.py|agent_guard_rules(?:_meta)?\.json|agent_config\.json|"""
            r"""core[/\\]+(?:ai_agent|dev_tools|net_guard|secrets|locks|failure_guard|__init__)\.py)"""
        ),
        "policy": "deny",
        "priority": 10000,
        "enabled": True,
    },
)


def _collect_guard_blobs(args: Any) -> List[str]:
    """Extract raw unescaped string values plus JSON representation so regexes match double-quoted code (A-3)."""
    blobs: List[str] = []
    try:
        blobs.append(json.dumps(args, ensure_ascii=False))
    except Exception:
        pass

    def _walk(obj: Any, depth: int = 0) -> None:
        if depth > 6:
            return
        if isinstance(obj, str):
            if obj:
                blobs.append(obj)
        elif isinstance(obj, dict):
            for v in obj.values():
                _walk(v, depth + 1)
        elif isinstance(obj, (list, tuple)):
            for item in obj[:50]:
                _walk(item, depth + 1)

    _walk(args)
    return blobs


def _redact_tool_args_for_event(fn_name: str, args: Dict[str, Any]) -> Dict[str, Any]:
    """Redact bulk-import credential payloads before persisting tool_start events to session JSON (A-5)."""
    if not isinstance(args, dict):
        return {}
    if fn_name in ("detect_captcha_widget", "grab_captcha_ticket"):
        from core.secrets import mask_proxy_url

        redacted = dict(args)
        if "proxy" in redacted and isinstance(redacted["proxy"], str) and redacted["proxy"].strip():
            redacted["proxy"] = mask_proxy_url(redacted["proxy"])
        return redacted
    if fn_name == "vault_ingest":
        redacted = dict(args)
        if "raw_text" in redacted and isinstance(redacted["raw_text"], str) and redacted["raw_text"].strip():
            lines = [ln for ln in redacted["raw_text"].splitlines() if ln.strip() and not ln.strip().startswith("#")]
            redacted["raw_text"] = f"[已脱敏：共 {len(lines)} 行素材投喂]"
        return redacted
    if fn_name not in ("manage_builtin_mail", "manage_builtin_proxies"):
        return dict(args)
    from core.secrets import mask_proxy_url, mask_secret_url

    redacted = dict(args)
    if "text" in redacted and isinstance(redacted["text"], str) and redacted["text"].strip():
        lines = [ln for ln in redacted["text"].splitlines() if ln.strip() and not ln.strip().startswith("#")]
        redacted["text"] = f"[已脱敏：共 {len(lines)} 条导入数据]"
    if "gateway_url" in redacted and isinstance(redacted["gateway_url"], str) and redacted["gateway_url"].strip():
        redacted["gateway_url"] = mask_proxy_url(redacted["gateway_url"])
    if "url" in redacted and isinstance(redacted["url"], str) and redacted["url"].strip():
        redacted["url"] = mask_secret_url(redacted["url"])
    return redacted


def _redact_tool_calls_for_history(tool_calls: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """对落盘至 sess.messages 的 OpenAI 风格 tool_calls 中的 vault_ingest.raw_text 脱敏。"""
    out: List[Dict[str, Any]] = []
    for tc in tool_calls:
        if not isinstance(tc, dict):
            continue
        fn = tc.get("function")
        if isinstance(fn, dict) and str(fn.get("name") or "").strip() == "vault_ingest":
            raw_a = fn.get("arguments")
            try:
                parsed = json.loads(raw_a) if isinstance(raw_a, str) else (dict(raw_a) if isinstance(raw_a, dict) else None)
            except Exception:
                parsed = None
            if isinstance(parsed, dict):
                safe_args = _redact_tool_args_for_event("vault_ingest", parsed)
                tc_copy = dict(tc)
                fn_copy = dict(fn)
                fn_copy["arguments"] = json.dumps(safe_args, ensure_ascii=False)
                tc_copy["function"] = fn_copy
                out.append(tc_copy)
                continue
        out.append(tc)
    return out


class _SideSessionProxy:
    """Lightweight isolated session proxy for /btw tool execution without mutating main session state."""

    def __init__(self, session_id: str, stop_ev: threading.Event) -> None:
        self.id = session_id
        self._stop_event = stop_ev
        self._lock = threading.Lock()
        self._active_proc: Optional[subprocess.Popen[str]] = None
        self._active_pid: Optional[int] = None

    def is_stop_requested(self) -> bool:
        return self._stop_event.is_set()

    def set_active_process(
        self,
        proc: subprocess.Popen[str],
        stop_ev: Optional[threading.Event] = None,
    ) -> None:
        with self._lock:
            if (stop_ev is not None and stop_ev.is_set()) or self._stop_event.is_set():
                kill_now = True
            else:
                self._active_proc = proc
                self._active_pid = proc.pid
                kill_now = False
        if kill_now:
            _kill_process_tree(proc.pid, proc)

    def clear_active_process(self, proc: subprocess.Popen[str]) -> None:
        with self._lock:
            if self._active_proc is proc:
                self._active_proc = None
                self._active_pid = None

    def kill_active_process(self) -> None:
        with self._lock:
            pid, proc = self._active_pid, self._active_proc
            self._active_pid = None
            self._active_proc = None
        if pid or proc:
            _kill_process_tree(pid, proc)


def _trim_side_messages_to_budget(
    messages: List[Dict[str, Any]],
    system_prompt: str,
    token_budget: int,
    anchor_idx: int,
) -> Tuple[List[Dict[str, Any]], int]:
    """Prune side-question messages safely to stay inside context window while preserving current question and tool pairs."""
    msgs = _repair_dangling_tool_calls(list(messages))
    eff_budget = max(2048, int(token_budget))
    anc = max(0, min(int(anchor_idx), max(0, len(msgs) - 1)))
    while len(msgs) > 2 and (
        len(msgs) > _HISTORY_HARD_CAP_MESSAGES or _estimate_history_tokens(msgs, system_prompt) > eff_budget
    ):
        if anc > 0:
            drop_n = 2 if anc >= 2 and msgs[0].get("role") == "user" and msgs[1].get("role") == "assistant" else 1
            msgs = msgs[drop_n:]
            anc = max(0, anc - drop_n)
            continue
        # anchor_idx == 0: keep msgs[0] (current question) and drop oldest assistant+tool group after it
        next_group = next(
            (i for i in range(2, len(msgs)) if isinstance(msgs[i], dict) and msgs[i].get("role") != "tool"),
            None,
        )
        if next_group is None or next_group >= len(msgs):
            break
        msgs = [msgs[0]] + msgs[next_group:]
    return _repair_dangling_tool_calls(msgs), anc


class SingleAgentManager:
    """Strict single-thread manager for autonomous registration sessions."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._sessions: Dict[str, AgentSession] = {}
        self._external_busy_check: Optional[Callable[[], Optional[str]]] = None
        self._compacting_sessions: set[str] = set()
        self._approvals: List[Dict[str, Any]] = []
        self._approval_events: Dict[str, threading.Event] = {}
        self._side_stops: Dict[str, threading.Event] = {}
        self._overview_lock = threading.Lock()
        self._overview_subs: set[queue.Queue[Optional[Dict[str, Any]]]] = set()
        self._live_activity: Dict[str, Dict[str, Any]] = {}
        self._btw_queues: Dict[str, List[Dict[str, Any]]] = {}
        self._btw_steered: set[str] = set()
        atexit.register(self.stop_all)

    def subscribe_overview(self) -> "queue.Queue[Optional[Dict[str, Any]]]":
        """订阅全局会话总览实时变更流（跨会话状态/步数/工具活跃度/权限模式/审批）。"""
        q: queue.Queue[Optional[Dict[str, Any]]] = queue.Queue(maxsize=256)
        with self._overview_lock:
            self._overview_subs.add(q)
        return q

    def unsubscribe_overview(self, q: "queue.Queue[Optional[Dict[str, Any]]]") -> None:
        with self._overview_lock:
            self._overview_subs.discard(q)

    def _set_live_activity(
        self,
        session_id: str,
        *,
        tool: Optional[str] = None,
        started_at: Optional[float] = None,
        summary: Optional[str] = None,
        pending_approval_tool: Optional[str] = None,
        clear_tool: bool = False,
        clear_approval: bool = False,
    ) -> None:
        if not session_id:
            return
        with self._lock:
            rec = self._live_activity.get(session_id)
            if rec is None:
                if clear_tool and clear_approval:
                    return
                rec = {"tool": "", "started_at": 0.0, "summary": "", "pending_approval_tool": ""}
                self._live_activity[session_id] = rec
            if clear_tool:
                rec["tool"] = ""
                rec["started_at"] = 0.0
                rec["summary"] = ""
            elif tool is not None:
                rec["tool"] = str(tool)
                rec["started_at"] = float(started_at) if started_at is not None else time.time()
                rec["summary"] = str(summary if summary is not None else tool)[:160]
            if clear_approval:
                rec["pending_approval_tool"] = ""
            elif pending_approval_tool is not None:
                rec["pending_approval_tool"] = str(pending_approval_tool)
            if not rec["tool"] and not rec["pending_approval_tool"]:
                self._live_activity.pop(session_id, None)

    @staticmethod
    def _public_btw_queue_item(item: Dict[str, Any]) -> Dict[str, Any]:
        return {
            "id": str(item.get("id") or ""),
            "question": str(item.get("question") or ""),
            "images": list(item.get("images") or []),
            "files": list(item.get("files") or []),
            "mode": str(item.get("mode") or "queue"),
            "created_at": str(item.get("created_at") or ""),
        }

    def _enrich_summary_with_live(self, summary: Dict[str, Any]) -> Dict[str, Any]:
        sid = str(summary.get("id") or "")
        status = str(summary.get("status") or "idle")
        with self._lock:
            la_rec = dict(self._live_activity.get(sid) or {})
            btw_q = [self._public_btw_queue_item(it) for it in (self._btw_queues.get(sid) or [])]
            pend_tool = str(la_rec.get("pending_approval_tool") or "")
            if not pend_tool and status == "waiting_approval":
                pend_a = next(
                    (a for a in reversed(self._approvals) if a.get("session_id") == sid and a.get("status") == "pending"),
                    None,
                )
                if pend_a:
                    pend_tool = str(pend_a.get("tool") or "")
        is_active = status in ("running", "waiting_approval")
        live_act = str(la_rec.get("tool") or "") if is_active else ""
        out = dict(summary)
        out["permission_mode"] = normalize_permission_mode(out.get("permission_mode"))
        out["live_activity"] = live_act
        out["live_tool_started_at"] = float(la_rec.get("started_at") or 0.0) if live_act else 0.0
        out["pending_approval_tool"] = pend_tool if status == "waiting_approval" else ""
        out["side_question_queue"] = btw_q
        out.setdefault("last_seq", int(out.get("next_seq") or 0) - 1)
        return out

    def _broadcast_overview(
        self,
        event_type: str,
        session_id: str,
        extra: Optional[Dict[str, Any]] = None,
    ) -> None:
        """非阻塞向全局总览 SSE 订阅者广播单会话轻量摘要；慢消费者满队列自动丢最旧防阻塞。"""
        with self._overview_lock:
            if not self._overview_subs:
                return
            subs_snap = list(self._overview_subs)

        if event_type == "session_deleted":
            payload: Dict[str, Any] = {
                "type": "session_deleted",
                "event": "session_deleted",
                "id": str(session_id),
                "session_id": str(session_id),
            }
            if extra:
                payload.update(extra)
        else:
            sess = self.get_session(session_id)
            if sess is not None:
                summary = self._enrich_summary_with_live(sess.to_summary())
            else:
                summary = self._enrich_summary_with_live({"id": str(session_id)})
            if event_type == "approval_needed" and not summary.get("pending_approval_tool"):
                with self._lock:
                    la = dict(self._live_activity.get(session_id) or {})
                summary["pending_approval_tool"] = str(la.get("pending_approval_tool") or "")
            if extra:
                summary.update(extra)
            payload = {
                "type": "session_update",
                "event": str(event_type or "session_update"),
                "id": str(session_id),
                "session_id": str(session_id),
                **summary,
                "session": dict(summary),
            }

        for q in subs_snap:
            try:
                q.put_nowait(payload)
            except queue.Full:
                try:
                    q.get_nowait()
                except queue.Empty:
                    pass
                try:
                    q.put_nowait(payload)
                except queue.Full:
                    pass

    def set_external_busy_check(self, fn: Optional[Callable[[], Optional[str]]]) -> None:
        self._external_busy_check = fn

    def active_session_id(self) -> Optional[str]:
        with self._lock:
            for s in self._sessions.values():
                if s.status in ("running", "waiting_approval"):
                    return s.id
        return None

    # ---------------------- Guard Rules & Approvals ----------------------

    def list_guard_rules(self) -> List[Dict[str, Any]]:
        return load_guard_rules()

    def upsert_guard_rule(self, data: Dict[str, Any]) -> Dict[str, Any]:
        if not isinstance(data, dict):
            raise ValueError("拦截规则必须为 JSON 对象")
        name = str(data.get("name") or "").strip()
        pattern = str(data.get("pattern") or "").strip()
        if not name or not pattern:
            raise ValueError("规则名称与匹配正则不能为空")
        if len(pattern) > 600:
            raise ValueError("正则表达式长度超过 600 字符上限")
        try:
            re.compile(pattern)
        except re.error as e:
            raise ValueError(f"正则表达式语法错误: {e}") from e
        rule = _normalize_guard_rule(data)
        with _GUARD_CFG_LOCK:
            rules = _load_guard_rules_unlocked(migrate=True)
            idx = next((i for i, r in enumerate(rules) if r["id"] == rule["id"]), -1)
            if idx >= 0:
                rules[idx] = rule
            else:
                rules.append(rule)
            _save_guard_rules_unlocked(rules)
            known_ids = _load_known_guard_rule_ids_unlocked() | {r["id"] for r in rules}
            try:
                _save_known_guard_rule_ids_unlocked(known_ids)
            except Exception:
                pass
        return {"ok": True, "rule": rule, "guard_rules": rules}

    def delete_guard_rule(self, rule_id: str) -> Dict[str, Any]:
        rid = str(rule_id or "").strip()
        with _GUARD_CFG_LOCK:
            rules = _load_guard_rules_unlocked(migrate=True)
            before = len(rules)
            rules = [r for r in rules if r["id"] != rid]
            if len(rules) == before:
                raise KeyError(f"未找到拦截规则: {rid}")
            _save_guard_rules_unlocked(rules)
            known_ids = _load_known_guard_rule_ids_unlocked() | {r["id"] for r in rules} | {rid}
            try:
                _save_known_guard_rule_ids_unlocked(known_ids)
            except Exception:
                pass
        return {"ok": True, "deleted": rid, "guard_rules": rules}

    def _evaluate_guard_detail(self, tool_name: str, args: Dict[str, Any]) -> Tuple[str, Optional[Dict[str, Any]]]:
        blobs = _collect_guard_blobs(args)
        # 1. Non-overridable built-in safety floor (A-6)
        for hr in _BUILTIN_HARD_DENY_RULES:
            if tool_name not in hr.get("tools", ()):
                continue
            pat = str(hr.get("pattern") or "")
            try:
                if any(re.search(pat, b, re.I) for b in blobs):
                    return str(hr.get("policy") or "deny"), dict(hr)
            except re.error:
                continue

        # 2. User-configured guard rules with strict deny > ask > allow precedence
        rules = sorted(load_guard_rules(), key=lambda r: int(r.get("priority") or 0), reverse=True)
        best_deny: Optional[Dict[str, Any]] = None
        best_ask: Optional[Dict[str, Any]] = None
        best_allow: Optional[Dict[str, Any]] = None
        for r in rules:
            if not r.get("enabled", True):
                continue
            rt = str(r.get("tool") or "*")
            matched_tool = (rt == "*" or rt == tool_name)
            # Capability equivalence (A-2): if user guards run_adapter_once, also guard run_scratch_python / run_dev_command invoking main.py --run
            if not matched_tool and rt == "run_adapter_once" and tool_name in ("run_scratch_python", "run_dev_command"):
                if any(re.search(r"main\.py[^\n\r]{0,80}--run", b, re.I) for b in blobs):
                    matched_tool = True
            if not matched_tool:
                continue
            matched = False
            if r.get("id") == "rule_confirm_delete_scratch" and tool_name == "run_scratch_python":
                code_str = str((args or {}).get("code") or (args or {}).get("_raw") or "")
                matched = _python_code_has_delete_primitive(code_str)
            else:
                try:
                    pat = str(r.get("pattern") or "")
                    matched = any(re.search(pat, b, re.I | re.S) for b in blobs)
                except re.error:
                    continue
            if not matched:
                continue
            pol = str(r.get("policy") or "allow").strip().lower()
            if pol == "deny":
                if best_deny is None:
                    best_deny = r
                    break
            elif pol == "ask":
                if best_ask is None:
                    best_ask = r
            else:
                if best_allow is None:
                    best_allow = r
        if best_deny is not None:
            return "deny", best_deny
        if best_ask is not None:
            return "ask", best_ask
        if best_allow is not None:
            return str(best_allow.get("policy") or "allow"), best_allow
        return "allow", None

    def test_guard_rule(self, tool: str, args: Any = None) -> Dict[str, Any]:
        tname = str(tool or "*").strip() or "*"
        if isinstance(args, str):
            try:
                parsed = json.loads(args) if args.strip() else {}
                args_dict = parsed if isinstance(parsed, dict) else {"value": parsed}
            except Exception:
                args_dict = {"_raw": args}
        elif isinstance(args, dict):
            args_dict = args
        else:
            args_dict = {}
        policy, matched = self._evaluate_guard_detail(tname, args_dict)
        rule_name = str(matched.get("name") or matched.get("id") or "") if matched else ""
        desc = str(matched.get("description") or "") if matched else ""
        if policy == "deny":
            msg = f"命中安全拦截规则「{rule_name}」，拒绝执行 {tname}" + (f"：{desc}" if desc else "")
        elif policy == "ask":
            msg = f"命中审批规则「{rule_name}」，执行 {tname} 前将暂停等待人工批准。"
        else:
            msg = f"规则「{rule_name}」允许执行 {tname}。" if matched else f"未命中拦截规则，默认放行工具 {tname}。"
        return {
            "ok": True,
            "policy": policy,
            "matched_rule": dict(matched) if matched else None,
            "rendered_message": msg,
        }

    def list_approvals(self) -> List[Dict[str, Any]]:
        with self._lock:
            return [dict(a) for a in self._approvals[-50:]]

    def set_session_permission_mode(self, session_id: str, mode: str) -> Dict[str, Any]:
        """切换单会话权限模式（standard / full_access），持久化并推送会话流与全局总览流。"""
        raw_mode = str(mode or "").strip().lower()
        if raw_mode not in ("standard", "full_access"):
            raise ValueError(f"非法的 permission_mode: {mode!r}（仅支持 standard / full_access）")
        sess = self.get_session(session_id)
        if sess is None:
            raise KeyError(f"会话不存在: {session_id}")
        with sess._lock:
            sess.permission_mode = raw_mode
            sess.updated_at = time.strftime("%Y-%m-%d %H:%M:%S")
        sess.emit("permission_mode", session_id=session_id, permission_mode=raw_mode)
        sess.persist()
        self._broadcast_overview("permission_mode", session_id)
        return {
            "ok": True,
            "session_id": session_id,
            "permission_mode": raw_mode,
            "session": self._enrich_summary_with_live(sess.to_detail()),
        }

    def resolve_approval(self, approval_id: str, decision: str, *, note: str = "") -> Dict[str, Any]:
        dec_raw = str(decision or "").strip().lower()
        if dec_raw == "approve_all":
            dec = "approved"
            upgrade_full_access = True
        elif dec_raw in ("approve", "approved"):
            dec = "approved"
            upgrade_full_access = False
        elif dec_raw in ("reject", "rejected"):
            dec = "rejected"
            upgrade_full_access = False
        else:
            raise ValueError(f"非法的审批决策: {decision!r}（仅支持 approve / approve_all / reject）")

        clean_note = str(note or "").strip()[:4000] if dec == "rejected" else ""
        target_sess: Optional[AgentSession] = None
        sid_str = ""
        with self._lock:
            target = next((a for a in self._approvals if a.get("id") == approval_id), None)
            if not target:
                raise KeyError(f"未找到审批记录: {approval_id}")
            cur_status = str(target.get("status") or "")
            if cur_status != "pending":
                return {
                    "ok": True,
                    "id": approval_id,
                    "status": cur_status,
                    "already_resolved": True,
                }
            sid_str = str(target.get("session_id") or "")
            target_sess = self._sessions.get(sid_str)
            was_waiting = False
            sess_terminal = False
            target["status"] = dec
            target["decided_at"] = time.strftime("%H:%M:%S")
            if clean_note:
                target["note"] = clean_note
            if target_sess is not None:
                with target_sess._lock:
                    sess_st = str(target_sess.status or "").strip().lower()
                    sess_terminal = sess_st in ("done", "stopped", "error")
                    if target_sess.status == "waiting_approval":
                        target_sess.status = "running"
                        was_waiting = True
                    if upgrade_full_access and not sess_terminal:
                        target_sess.permission_mode = "full_access"
            ev = self._approval_events.get(approval_id)
            if ev:
                ev.set()
        if sid_str:
            self._set_live_activity(sid_str, clear_approval=True)
        if target_sess is not None:
            if upgrade_full_access and not sess_terminal:
                target_sess.emit("permission_mode", session_id=target_sess.id, permission_mode="full_access")
            resolved_extra: Dict[str, Any] = {}
            if clean_note:
                resolved_extra["note"] = clean_note
            target_sess.emit("approval_resolved", approval_id=approval_id, status=dec, **resolved_extra)
            if was_waiting:
                target_sess.emit("status", status="running", error="")
            target_sess.persist()
            self._broadcast_overview("approval_resolved", target_sess.id)
        out: Dict[str, Any] = {"ok": True, "id": approval_id, "status": dec}
        if upgrade_full_access and not sess_terminal:
            out["permission_mode"] = "full_access"
        if clean_note:
            out["note"] = clean_note
        return out

    def resolve_all_approvals(
        self,
        decision: str = "approve",
        session_ids: Optional[List[str]] = None,
        *,
        note: str = "",
    ) -> Dict[str, Any]:
        """批量处理全部待审批项（支持 approve / approve_all / reject，可按 session_ids 过滤）。"""
        dec_raw = str(decision or "approve").strip().lower()
        if dec_raw not in ("approve", "approved", "approve_all", "reject", "rejected"):
            raise ValueError(f"非法的审批决策: {decision!r}（仅支持 approve / approve_all / reject）")
        filter_set: Optional[set[str]] = None
        if session_ids is not None:
            filter_set = {str(s).strip() for s in session_ids if str(s).strip()}
        with self._lock:
            pending_ids = [
                str(a.get("id") or "")
                for a in self._approvals
                if a.get("status") == "pending"
                and str(a.get("id") or "")
                and (filter_set is None or str(a.get("session_id") or "") in filter_set)
            ]
        resolved_ids: List[str] = []
        failed: List[Dict[str, str]] = []
        for aid in pending_ids:
            try:
                res = self.resolve_approval(aid, dec_raw, note=note)
                if res.get("ok") and not res.get("already_resolved"):
                    resolved_ids.append(aid)
                elif not res.get("ok"):
                    failed.append({"id": aid, "error": str(res.get("error") or "审批失败")})
            except Exception as exc:
                failed.append({"id": aid, "error": str(exc)})
        out: Dict[str, Any] = {
            "ok": True,
            "approved_ids": resolved_ids if dec_raw in ("approve", "approved", "approve_all") else [],
            "resolved_ids": resolved_ids,
            "count": len(resolved_ids),
        }
        if failed:
            out["failed"] = failed
        return out

    def approve_all_pending(self, session_ids: Optional[List[str]] = None) -> Dict[str, Any]:
        """批量放行全部待审批项（可按 session_ids 过滤）。"""
        return self.resolve_all_approvals("approve", session_ids=session_ids)

    # ---------------------- Session Storage ----------------------

    def _load_from_disk_if_needed(self, session_id: str) -> Optional[AgentSession]:
        if not _SAFE_SESSION_ID_RE.fullmatch(session_id):
            return None
        fp = AGENT_SESSIONS_DIR / f"{session_id}.json"
        if not fp.is_file():
            return None
        try:
            data = json.loads(fp.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("id") == session_id:
                sess = AgentSession.from_dict(data)
                with self._lock:
                    self._sessions.setdefault(session_id, sess)
                    return self._sessions[session_id]
        except Exception:
            return None
        return None

    def get_session(self, session_id: str) -> Optional[AgentSession]:
        if not _SAFE_SESSION_ID_RE.fullmatch(str(session_id or "")):
            return None
        with self._lock:
            sess = self._sessions.get(session_id)
        if sess is not None:
            return sess
        return self._load_from_disk_if_needed(session_id)

    def list_sessions(
        self,
        *,
        query: str = "",
        sort_by: str = "updated_at",
        include_archived: bool = True,
    ) -> List[Dict[str, Any]]:
        with self._lock:
            mem = {sid: s.to_summary() for sid, s in self._sessions.items()}
        if AGENT_SESSIONS_DIR.exists():
            for fp in sorted(AGENT_SESSIONS_DIR.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)[:50]:
                sid = fp.stem
                if sid in mem or not _SAFE_SESSION_ID_RE.fullmatch(sid):
                    continue
                try:
                    data = json.loads(fp.read_text(encoding="utf-8"))
                    if isinstance(data, dict) and data.get("id"):
                        sess = AgentSession.from_dict(data)
                        mem[sid] = sess.to_summary()
                except Exception:
                    continue
        rows = list(mem.values())
        if not include_archived:
            rows = [r for r in rows if not bool(r.get("archived", False))]
        kw = str(query or "").strip().lower()
        if kw:
            rows = [
                r
                for r in rows
                if kw in str(r.get("title") or "").lower()
                or kw in str(r.get("target_url") or "").lower()
                or kw in str(r.get("id") or "").lower()
                or any(kw in str(t).lower() for t in (r.get("tags") or []))
            ]
        sort_key = str(sort_by or "updated_at").strip().lower()
        if sort_key not in ("updated_at", "created_at", "steps_count"):
            sort_key = "updated_at"
        if sort_key == "steps_count":
            rows.sort(
                key=lambda x: (
                    1 if x.get("pinned") else 0,
                    int(x.get("steps_count") or 0),
                    str(x.get("updated_at") or x.get("created_at") or ""),
                ),
                reverse=True,
            )
        else:
            rows.sort(
                key=lambda x: (
                    1 if x.get("pinned") else 0,
                    str(x.get(sort_key) or x.get("updated_at") or x.get("created_at") or ""),
                ),
                reverse=True,
            )
        return [self._enrich_summary_with_live(r) for r in rows[:50]]

    @staticmethod
    def _find_event_index(events: List[Dict[str, Any]], message_id: str) -> int:
        mid = str(message_id or "").strip()
        if not mid:
            return -1
        for i in range(len(events) - 1, -1, -1):
            ev = events[i]
            if not isinstance(ev, dict):
                continue
            et = str(ev.get("type") or "")
            if str(ev.get("id") or "") == mid or str(ev.get("call_id") or "") == mid or str(ev.get("approval_id") or "") == mid:
                return i
            if et == "user_msg" and mid == f"m_u_{i}":
                return i
            if et == "assistant_msg" and mid == f"m_a_{i}":
                return i
            if et == "system_msg" and mid == f"m_sys_{i}":
                return i
        return -1

    @staticmethod
    def _slice_llm_messages_by_events(
        llm_messages: List[Dict[str, Any]],
        kept_events: List[Dict[str, Any]],
        *,
        stop_after_user_turn: bool,
        total_events: Optional[List[Dict[str, Any]]] = None,
    ) -> List[Dict[str, Any]]:
        kept_user_evs = [
            ev
            for ev in kept_events
            if isinstance(ev, dict) and ev.get("type") == "user_msg" and not ev.get("steered")
        ]
        kept_users = len(kept_user_evs)
        nudge_prefixes = (
            "上一轮输出因触发 max_tokens",
            "你上一轮未输出可见回复",
            "[用户运行中实时纠偏]",
            "【/goal 守门员督战",
            _VISION_SYNTHETIC_PREFIX,
        )
        if kept_users <= 0:
            sliced = [
                copy.deepcopy(m)
                for m in llm_messages
                if isinstance(m, dict) and str(m.get("role") or "") == "system"
            ]
            return _repair_dangling_tool_calls(sliced)

        has_compaction = False
        real_user_indices: List[int] = []
        for i, m in enumerate(llm_messages):
            if not isinstance(m, dict) or str(m.get("role") or "") != "user":
                continue
            if m.get("_vision_synthetic"):
                continue
            txt = extract_message_text_and_images(m)[0]
            if _COMPACTION_TAG_OPEN in txt or _COMPACTION_SUMMARY_TAG_OPEN in txt:
                has_compaction = True
                continue
            if any(txt.startswith(pf) for pf in nudge_prefixes):
                continue
            real_user_indices.append(i)

        if has_compaction:
            if total_events is not None:
                total_users = sum(
                    1
                    for ev in total_events
                    if isinstance(ev, dict) and ev.get("type") == "user_msg" and not ev.get("steered")
                )
                dropped_users = max(0, total_users - len(real_user_indices))
                target_users = max(0, kept_users - dropped_users)
            else:
                kept_texts = [str(ev.get("content") or "").strip() for ev in kept_user_evs]
                llm_texts = [str(llm_messages[idx].get("content") or "").strip() for idx in real_user_indices]
                matched_k = 0
                max_k = min(len(kept_texts), len(llm_texts))
                for k in range(max_k, 0, -1):
                    ok_match = True
                    for offset in range(k):
                        kt = kept_texts[len(kept_texts) - k + offset]
                        lt = llm_texts[offset]
                        if not kt or (kt != lt and kt not in lt):
                            ok_match = False
                            break
                    if ok_match:
                        matched_k = k
                        break
                if matched_k > 0:
                    target_users = matched_k
                else:
                    last_cmp_idx = -1
                    for ev_i, ev in enumerate(kept_events):
                        if isinstance(ev, dict) and ev.get("type") == "compaction":
                            last_cmp_idx = ev_i
                    if last_cmp_idx >= 0:
                        target_users = sum(
                            1
                            for ev in kept_events[last_cmp_idx + 1 :]
                            if isinstance(ev, dict) and ev.get("type") == "user_msg" and not ev.get("steered")
                        )
                    else:
                        target_users = 0

            if target_users <= 0:
                cut_idx = real_user_indices[0] if real_user_indices else len(llm_messages)
            elif target_users <= len(real_user_indices):
                if stop_after_user_turn:
                    cut_idx = real_user_indices[target_users - 1] + 1
                else:
                    cut_idx = real_user_indices[target_users] if target_users < len(real_user_indices) else len(llm_messages)
            else:
                cut_idx = len(llm_messages)
            return _repair_dangling_tool_calls(copy.deepcopy(llm_messages[:cut_idx]))

        if kept_users <= len(real_user_indices):
            if stop_after_user_turn:
                cut_idx = real_user_indices[kept_users - 1] + 1
            else:
                cut_idx = real_user_indices[kept_users] if kept_users < len(real_user_indices) else len(llm_messages)
        else:
            cut_idx = len(llm_messages)
        return _repair_dangling_tool_calls(copy.deepcopy(llm_messages[:cut_idx]))

    @staticmethod
    def _rewrite_session_media_refs(obj: Any, old_sid: str, new_sid: str) -> Any:
        """递归重写分叉会话结构中的旧会话媒体 URL 与相对/绝对路径引用（old_sid -> new_sid）。"""
        if not old_sid or not new_sid or old_sid == new_sid:
            return obj

        raw_old_dir = AGENT_SESSIONS_DIR / old_sid
        raw_new_dir = AGENT_SESSIONS_DIR / new_sid
        res_old_dir = raw_old_dir.resolve()
        res_new_dir = raw_new_dir.resolve()
        dir_pairs: List[Tuple[Path, Path]] = [(raw_old_dir, raw_new_dir)]
        if str(res_old_dir) != str(raw_old_dir):
            dir_pairs.append((res_old_dir, res_new_dir))

        replacements: List[Tuple[str, str]] = [
            (f"/api/agent/sessions/{old_sid}/files/", f"/api/agent/sessions/{new_sid}/files/"),
        ]
        for o_dir, n_dir in dir_pairs:
            o_native = str(o_dir)
            n_native = str(n_dir)
            o_posix = o_dir.as_posix()
            n_posix = n_dir.as_posix()
            for sub in ("uploads", "captures"):
                replacements.append((f"{o_posix}/{sub}", f"{n_posix}/{sub}"))
                replacements.append((f"{o_native}{os.sep}{sub}", f"{n_native}{os.sep}{sub}"))
                if os.sep != "/":
                    replacements.append((f"{o_native}/{sub}", f"{n_native}/{sub}"))
                if "\\" in o_native:
                    o_esc = o_native.replace("\\", "\\\\")
                    n_esc = n_native.replace("\\", "\\\\")
                    replacements.append((f"{o_esc}\\\\{sub}", f"{n_esc}\\\\{sub}"))
        for sub in ("uploads", "captures"):
            replacements.extend([
                (f"results/agent_sessions/{old_sid}/{sub}", f"results/agent_sessions/{new_sid}/{sub}"),
                (f"results\\agent_sessions\\{old_sid}\\{sub}", f"results\\agent_sessions\\{new_sid}\\{sub}"),
                (f"results\\\\agent_sessions\\\\{old_sid}\\\\{sub}", f"results\\\\agent_sessions\\\\{new_sid}\\\\{sub}"),
                (f"agent_sessions/{old_sid}/{sub}", f"agent_sessions/{new_sid}/{sub}"),
                (f"agent_sessions\\{old_sid}\\{sub}", f"agent_sessions\\{new_sid}\\{sub}"),
                (f"agent_sessions\\\\{old_sid}\\\\{sub}", f"agent_sessions\\\\{new_sid}\\\\{sub}"),
            ])

        seen_pairs: set[Tuple[str, str]] = set()
        uniq_pairs: List[Tuple[str, str]] = []
        for pair in replacements:
            if pair[0] != pair[1] and pair not in seen_pairs:
                seen_pairs.add(pair)
                uniq_pairs.append(pair)

        def _rewrite_str(s: str) -> str:
            if old_sid not in s:
                return s
            out = s
            for src, dst in uniq_pairs:
                if src in out:
                    out = out.replace(src, dst)
            return out

        def _walk(val: Any) -> Any:
            if isinstance(val, str):
                return _rewrite_str(val)
            if isinstance(val, list):
                return [_walk(x) for x in val]
            if isinstance(val, tuple):
                return tuple(_walk(x) for x in val)
            if isinstance(val, dict):
                return {k: _walk(v) for k, v in val.items()}
            return val

        return _walk(obj)

    def fork_session(
        self,
        session_id: str,
        *,
        message_id: str = "",
        title: str = "",
    ) -> Dict[str, Any]:
        orig = self.get_session(session_id)
        if orig is None:
            raise KeyError(f"会话不存在: {session_id}")
        with orig._lock:
            ev_snap = copy.deepcopy(_merge_ui_and_ring_events(orig.ui_events, orig.events))
            msg_snap = copy.deepcopy(orig.messages)
            orig_title = orig.title
            orig_url = orig.target_url
            orig_pid = orig.llm_profile_id
            orig_mod = orig.llm_model
            orig_eff = orig.llm_reasoning_effort
            orig_m = orig.model
            orig_ctx = orig.context_tokens
            orig_plan = copy.deepcopy(orig.plan)
            orig_tags = list(orig.tags)
            orig_uploads = copy.deepcopy(orig.uploads)
            orig_perm = normalize_permission_mode(orig.permission_mode)

        clean_mid = str(message_id or "").strip()
        if clean_mid:
            ev_idx = self._find_event_index(ev_snap, clean_mid)
            if ev_idx < 0:
                raise KeyError(f"消息不存在: {clean_mid}")
            kept_events = ev_snap[: ev_idx + 1]
            ev_type = str(ev_snap[ev_idx].get("type") or "")
            new_msgs = self._slice_llm_messages_by_events(
                msg_snap,
                kept_events,
                stop_after_user_turn=(ev_type == "user_msg"),
                total_events=ev_snap,
            )
        else:
            kept_events = ev_snap
            new_msgs = _repair_dangling_tool_calls(msg_snap)

        new_sid = f"ag_{int(time.time())}_{secrets.token_hex(8)}"
        custom_title = str(title or "").strip()[:80]
        new_title = custom_title or f"{orig_title[:72]} · 分叉"
        new_steps = sum(1 for m in new_msgs if isinstance(m, dict) and m.get("role") == "tool")
        kept_ui = [dict(e) for e in kept_events if isinstance(e, dict) and str(e.get("type") or "") in _UI_MESSAGE_EVENT_TYPES]

        sessions_root = AGENT_SESSIONS_DIR.resolve()
        src_sess_dir = (sessions_root / session_id).resolve()
        dst_sess_dir = (sessions_root / new_sid).resolve()
        if src_sess_dir.parent != sessions_root or dst_sess_dir.parent != sessions_root:
            raise ValueError("非法会话目录")

        copied_media = False
        try:
            for media_sub in ("uploads", "captures"):
                src_media = src_sess_dir / media_sub
                if src_media.is_dir():
                    dst_media = dst_sess_dir / media_sub
                    dst_media.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copytree(src_media, dst_media, dirs_exist_ok=True)
                    copied_media = True
        except Exception:
            if dst_sess_dir.exists() and dst_sess_dir.parent == sessions_root:
                shutil.rmtree(dst_sess_dir, ignore_errors=True)
            raise

        new_msgs = self._rewrite_session_media_refs(new_msgs, session_id, new_sid)
        kept_events = self._rewrite_session_media_refs(kept_events, session_id, new_sid)
        kept_ui = self._rewrite_session_media_refs(kept_ui, session_id, new_sid)
        orig_uploads = self._rewrite_session_media_refs(orig_uploads, session_id, new_sid)

        forked = AgentSession(
            new_sid,
            title=new_title[:80],
            title_source="user",
            target_url=orig_url,
            llm_profile_id=orig_pid,
            llm_model=orig_mod,
            llm_reasoning_effort=orig_eff,
            model=orig_m,
            context_tokens=orig_ctx,
            steps_count=new_steps,
            plan=orig_plan,
            events=kept_events[-500:],
            ui_events=kept_ui,
            messages=new_msgs,
            uploads=orig_uploads,
            pinned=False,
            archived=False,
            tags=orig_tags,
            permission_mode=orig_perm,
        )
        try:
            forked.persist()
        except Exception:
            if copied_media and dst_sess_dir.exists() and dst_sess_dir.parent == sessions_root:
                shutil.rmtree(dst_sess_dir, ignore_errors=True)
            raise
        with self._lock:
            self._sessions[new_sid] = forked
        self._broadcast_overview("session_created", new_sid)
        return {"ok": True, "session": self._enrich_summary_with_live(forked.to_detail())}

    def rewind_session(
        self,
        session_id: str,
        *,
        message_id: str,
    ) -> Dict[str, Any]:
        sess = self.get_session(session_id)
        if sess is None:
            raise KeyError(f"会话不存在: {session_id}")
        clean_mid = str(message_id or "").strip()
        if not clean_mid:
            raise ValueError("缺少 message_id")
        with sess._lock:
            if sess.status in ("running", "waiting_approval"):
                raise RuntimeError("会话正在运行，请先停止后再回溯")
            all_ev = _merge_ui_and_ring_events(sess.ui_events, sess.events)
            ev_idx = self._find_event_index(all_ev, clean_mid)
            if ev_idx < 0:
                raise KeyError(f"消息不存在: {clean_mid}")
            target_ev = all_ev[ev_idx]
            if str(target_ev.get("type") or "") != "user_msg":
                raise ValueError("只能从用户消息节点回溯重来")
            rewound_text = str(target_ev.get("content") or "")
            kept_events = copy.deepcopy(all_ev[:ev_idx])
            new_msgs = self._slice_llm_messages_by_events(
                sess.messages,
                kept_events,
                stop_after_user_turn=False,
                total_events=all_ev,
            )
            sess.events = kept_events[-500:]
            sess.ui_events = [
                dict(e) for e in kept_events if isinstance(e, dict) and str(e.get("type") or "") in _UI_MESSAGE_EVENT_TYPES
            ]
            sess.messages = new_msgs
            sess.steps_count = sum(1 for m in new_msgs if isinstance(m, dict) and m.get("role") == "tool")
            sess.status = "idle"
            sess.last_error = ""
            sess.updated_at = time.strftime("%Y-%m-%d %H:%M:%S")
        sess.emit("status", status="idle", error="")
        sess.emit("session_rewound", session_id=session_id, message_id=clean_mid)
        sess.persist()
        self._broadcast_overview("session_update", session_id)
        return {"ok": True, "rewound_text": rewound_text, "session": self._enrich_summary_with_live(sess.to_detail())}

    def create_session(
        self,
        title: str = "",
        target_url: str = "",
        *,
        llm_profile_id: str = "",
        llm_model: str = "",
        llm_reasoning_effort: str = "",
        title_source: str = "",
        permission_mode: str = "",
    ) -> AgentSession:
        clean_url = str(target_url or "").strip()
        clean_title = str(title or "").strip()[:80]
        raw_pid = str(llm_profile_id or "").strip()
        clean_pid = "" if raw_pid == "__follow_global__" else raw_pid
        raw_mod = str(llm_model or "").strip()
        clean_mod = "" if raw_mod == "__follow_profile__" else raw_mod
        raw_perm = str(permission_mode or "").strip().lower()
        if raw_perm:
            if raw_perm not in ("standard", "full_access"):
                raise ValueError(f"非法的 permission_mode: {permission_mode!r}（仅支持 standard / full_access）")
            eff_perm = raw_perm
        else:
            eff_perm = normalize_permission_mode(load_agent_config().get("default_permission_mode"))
        eff_src = str(title_source or "").strip().lower()
        if not clean_title or is_default_title(clean_title):
            if clean_url:
                host = (urlparse(clean_url).hostname or "").replace("www.", "")
                clean_title = f"直跑 · {host}" if host else "新 AI 直跑会话"
                if not eff_src:
                    eff_src = "auto" if host else "default"
            else:
                clean_title = clean_title or "新 AI 直跑会话"
                if not eff_src:
                    eff_src = "default"
        elif not eff_src:
            eff_src = infer_initial_title_source(clean_title)
        sid = f"ag_{int(time.time())}_{secrets.token_hex(8)}"
        from core.llm_context import normalize_session_reasoning_effort

        sess = AgentSession(
            sid,
            title=clean_title,
            target_url=clean_url,
            llm_profile_id=clean_pid,
            llm_model=clean_mod,
            llm_reasoning_effort=normalize_session_reasoning_effort(llm_reasoning_effort),
            title_source=eff_src,
            permission_mode=eff_perm,
        )
        with self._lock:
            self._sessions[sid] = sess
        sess.persist()
        self._broadcast_overview("session_created", sid)
        return sess

    def delete_session(self, session_id: str) -> bool:
        if not _SAFE_SESSION_ID_RE.fullmatch(str(session_id or "")):
            return False
        sess = self.get_session(session_id)
        existed = sess is not None
        if sess is not None:
            sess.mark_deleted()
            self.stop_side_question(session_id)
            sess.stop()
            with self._lock:
                self._sessions.pop(session_id, None)
                self._approvals = [a for a in self._approvals if a.get("session_id") != session_id]
                self._live_activity.pop(session_id, None)
                self._btw_queues.pop(session_id, None)
                self._btw_steered.discard(session_id)
        else:
            self.stop_side_question(session_id)
            with self._lock:
                self._live_activity.pop(session_id, None)
                self._btw_queues.pop(session_id, None)
                self._btw_steered.discard(session_id)
        fp = AGENT_SESSIONS_DIR / f"{session_id}.json"
        if fp.is_file():
            try:
                fp.unlink()
                existed = True
            except OSError:
                pass
        sess_sub = (AGENT_SESSIONS_DIR / session_id).resolve()
        if AGENT_SESSIONS_DIR.resolve() in sess_sub.parents and sess_sub.exists():
            shutil.rmtree(sess_sub, ignore_errors=True)
        if existed:
            self._broadcast_overview("session_deleted", session_id)
        return existed

    def rename_session(self, session_id: str, title: str) -> Optional[Dict[str, Any]]:
        clean_title = re.sub(r"\s+", " ", str(title or "")).strip()[:80]
        if not clean_title:
            raise ValueError("会话标题不能为空")
        sess = self.get_session(session_id)
        if sess is None:
            return None
        with sess._lock:
            sess.title = clean_title
            sess.title_source = "user"
            sess.updated_at = time.strftime("%Y-%m-%d %H:%M:%S")
        sess.emit("session_renamed", session_id=session_id, title=clean_title)
        sess.persist()
        self._broadcast_overview("session_renamed", session_id)
        return self._enrich_summary_with_live(sess.to_summary())

    def _find_session_adapter_code(self, sess_dict: Dict[str, Any]) -> Tuple[str, str]:
        prog = analyze_session_progress(sess_dict)
        sites_root = SITES_DIR.resolve()
        cands: List[Path] = []
        raw_slug = str(prog.get("site_slug") or "").strip()
        if raw_slug:
            norm_slug = raw_slug.lower().replace("-", "_")
            for s_cand in (norm_slug, raw_slug):
                if s_cand and re.fullmatch(r"[A-Za-z0-9_]+", s_cand):
                    cands.append(sites_root / f"{s_cand}.py")
        for fp in reversed(prog.get("touched_files") or []):
            raw = str(fp or "").strip()
            if raw.endswith(".py"):
                p = Path(raw)
                if not p.is_absolute():
                    p = ROOT_DIR / raw
                cands.append(p)
        for p in cands:
            try:
                res = p.resolve()
                if sites_root not in res.parents or not res.is_file() or res.stat().st_size > 300_000:
                    continue
                if res.name in ("__init__.py", "base.py", "_template.py") or res.name.startswith("_"):
                    continue
                return res.read_text(encoding="utf-8", errors="replace"), f"sites/{res.name}"
            except Exception:
                continue
        return "", ""

    def export_session_handoff(
        self,
        session_id: str,
        *,
        include_code: bool = True,
        use_llm_refine: bool = False,
    ) -> Dict[str, Any]:
        sess = self.get_session(session_id)
        if sess is None:
            raise KeyError(f"会话不存在: {session_id}")
        with sess._lock:
            snap = {
                "id": sess.id,
                "title": sess.title,
                "title_source": sess.title_source,
                "target_url": sess.target_url,
                "status": sess.status,
                "error": sess.last_error,
                "steps_count": sess.steps_count,
                "plan_steps": list(sess.plan),
                "goal_state": dict(sess.goal_state) if sess.goal_state else None,
                "messages": list(sess.messages),
                "llm_profile_id": sess.llm_profile_id,
                "llm_model": sess.llm_model,
            }
        adapter_code, adapter_path = self._find_session_adapter_code(snap) if include_code else ("", "")
        base = build_handoff_markdown(
            snap,
            edition="community",
            adapter_code=adapter_code,
            adapter_path=adapter_path,
            include_code=include_code,
        )
        base["llm_refined"] = False
        if use_llm_refine:
            try:
                prompt = build_handoff_llm_refine_prompt(base["markdown"])
                eff_cfg = load_agent_config()
                default_pid = str(eff_cfg.get("llm_profile_id") or "").strip()
                ov = self._resolve_runtime_override(
                    str(snap.get("llm_profile_id") or ""),
                    str(snap.get("llm_model") or ""),
                    default_pid,
                )
                resp = _call_compat_chat_completion(
                    messages=[{"role": "user", "content": prompt}],
                    tools=[],
                    system_prompt="你是 RegisterHub 逆向与自动化专家，请严格按要求输出脱敏、精炼、高信噪比的 Markdown 摘要。",
                    config_override=ov,
                    session_id=f"{session_id}:share",
                )
                refined_txt = str((resp or {}).get("content") or "").strip()
                if refined_txt:
                    base = build_handoff_markdown(
                        snap,
                        edition="community",
                        adapter_code=adapter_code,
                        adapter_path=adapter_path,
                        include_code=include_code,
                        llm_summary=refined_txt,
                    )
                    base["llm_refined"] = True
            except Exception:
                base["llm_refined"] = False
        return base

    def import_session_handoff(
        self,
        markdown: str,
        *,
        auto_start: bool = False,
        llm_profile_id: str = "",
        llm_model: str = "",
    ) -> Dict[str, Any]:
        parsed = parse_handoff_markdown(markdown, target_edition="community")
        clean_pid = (llm_profile_id or "").strip()
        if clean_pid == "__follow_global__":
            clean_pid = ""
        clean_model = (llm_model or "").strip()[:160]
        if clean_model == "__follow_profile__":
            clean_model = ""
        sess = self.create_session(
            title=parsed["suggested_title"],
            target_url=parsed["target_url"],
            llm_profile_id=clean_pid,
            llm_model=clean_model,
            title_source="auto",
        )
        started = False
        start_error = ""
        if auto_start:
            try:
                self.send_message(
                    sess.id,
                    parsed["initial_prompt"],
                    target_url=parsed["target_url"],
                    llm_profile_id=clean_pid or None,
                    llm_model=clean_model or None,
                    mode="steer",
                )
                started = True
            except RuntimeError as exc:
                started = False
                start_error = str(exc)
        out: Dict[str, Any] = {
            "ok": True,
            "session": sess.to_detail(),
            "parsed": {k: v for k, v in parsed.items() if k != "adapter_code"},
            "initial_prompt": parsed["initial_prompt"],
            "started": started,
        }
        if start_error:
            out["start_error"] = start_error
        return out

    def _maybe_auto_update_title(
        self,
        sess: AgentSession,
        *,
        status_override: Optional[str] = None,
        error_override: Optional[str] = None,
        persist: bool = True,
    ) -> None:
        try:
            with sess._lock:
                if sess.title_source == "user":
                    return
                snap = {
                    "id": sess.id,
                    "title": sess.title,
                    "title_source": sess.title_source,
                    "target_url": sess.target_url,
                    "status": sess.status if status_override is None else status_override,
                    "error": sess.last_error if error_override is None else error_override,
                    "goal_state": dict(sess.goal_state) if sess.goal_state else None,
                    "messages": list(sess.messages),
                }
            new_title = compute_staged_session_title(
                snap,
                current_title=str(snap["title"]),
                title_source=str(snap["title_source"]),
            )
            prog = analyze_session_progress(snap)
            changed_title = ""
            changed_any = False
            with sess._lock:
                if sess.title_source == "user":
                    return
                if new_title and new_title != sess.title:
                    sess.title = new_title
                    sess.title_source = "auto"
                    changed_title = new_title
                    changed_any = True
                if not sess.target_url and prog.get("target_url"):
                    sess.target_url = str(prog["target_url"])[:512]
                    changed_any = True
                if changed_any:
                    sess.updated_at = time.strftime("%Y-%m-%d %H:%M:%S")
            if changed_title:
                sess.emit("session_renamed", session_id=sess.id, title=changed_title, auto=True)
            if changed_any and persist:
                sess.persist()
            if changed_title:
                self._broadcast_overview("session_renamed", sess.id)
        except Exception:
            pass

    def stop_session(self, session_id: str) -> Optional[Dict[str, Any]]:
        sess = self.get_session(session_id)
        if sess is None:
            return None
        with self._lock:
            for app in self._approvals:
                if app.get("session_id") == session_id and app.get("status") == "pending":
                    app["status"] = "rejected"
                    app["decided_at"] = time.strftime("%H:%M:%S")
                    ev = self._approval_events.get(app["id"])
                    if ev:
                        ev.set()
        self._set_live_activity(session_id, clear_tool=True, clear_approval=True)
        st = sess.stop()
        with sess._lock:
            err = sess.last_error
        self._maybe_auto_update_title(sess, status_override=st, error_override=err, persist=True)
        self._broadcast_overview("status", session_id)
        return {"ok": True, "id": session_id, "status": st, "error": err}

    def export_session_markdown(self, session_id: str) -> Optional[Dict[str, Any]]:
        sess = self.get_session(session_id)
        if sess is None:
            return None
        return {
            "ok": True,
            "filename": f"{sess.id}.md",
            "markdown": sess.to_markdown(),
        }

    def stop_side_question(self, session_id: str) -> Dict[str, Any]:
        with self._lock:
            self._btw_steered.discard(session_id)
            ev = self._side_stops.get(session_id)
            if ev is not None:
                ev.set()
                return {"ok": True, "id": session_id, "stopped": True}
        return {"ok": True, "id": session_id, "stopped": False}

    def stop_all(self) -> None:
        with self._lock:
            sessions = list(self._sessions.values())
            side_stops = list(self._side_stops.values())
        for ev in side_stops:
            ev.set()
        for s in sessions:
            if s.status in ("running", "waiting_approval"):
                s.stop()
            s.close_streams(force_all=True)

    # ---------------------- Session File Upload & Static Resolve ----------------------

    def upload_session_file(
        self,
        session_id: str,
        filename: str,
        content_b64: str,
    ) -> Dict[str, Any]:
        """安全上传会话附件：白名单扩展名、5MB 上限、图片魔数校验、原子写入 uploads/ 并广播 file_uploaded。"""
        sess = self.get_session(session_id)
        if sess is None:
            raise KeyError(f"会话不存在: {session_id}")

        raw_input = str(filename or "").strip()
        if not raw_input or "\x00" in raw_input:
            raise ValueError("附件文件名不能为空")
        raw_base = Path(raw_input.replace("\\", "/")).name.strip()
        raw_ext = Path(raw_base).suffix.lower()
        if not raw_ext or raw_ext not in _SAFE_UPLOAD_EXTS:
            raise ValueError(f"不支持的附件扩展名: {raw_ext or '(无)'}")
        safe_stem = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(raw_base).stem)
        safe_stem = re.sub(r"\.{2,}", "_", safe_stem).strip("._-")[:80]
        if not safe_stem:
            safe_stem = f"file_{int(time.time())}_{secrets.token_hex(3)}"
        safe_name = f"{safe_stem}{raw_ext}"

        b64 = str(content_b64 or "").strip()
        if b64.startswith("data:") and ";base64," in b64[:128]:
            b64 = b64.split(";base64,", 1)[1]
        b64 = re.sub(r"\s+", "", b64)
        if not b64:
            raise ValueError("附件内容不能为空")
        if len(b64) > ((_MAX_UPLOAD_BYTES * 4) // 3) + 16:
            raise ValueError("附件超过 5MB 上限")
        try:
            data = base64.b64decode(b64, validate=True)
        except Exception as exc:
            raise ValueError(f"附件 Base64 编码非法: {exc}") from exc
        if not data:
            raise ValueError("附件内容不能为空")
        if len(data) > _MAX_UPLOAD_BYTES:
            raise ValueError("附件超过 5MB 上限")

        is_image = raw_ext in VISION_IMAGE_EXT_TO_MIME
        mime = ""
        width = 0
        height = 0
        if is_image:
            mime = sniff_image_mime(data, safe_name)
            if mime not in VISION_ALLOWED_MIMES:
                raise ValueError(f"文件内容不是有效的 PNG/JPEG/WebP/GIF 图片: {safe_name}")
            width, height = read_image_dimensions(data)

        sessions_root = AGENT_SESSIONS_DIR.resolve()
        sess_root = (sessions_root / session_id).resolve()
        if sess_root.parent != sessions_root:
            raise ValueError("非法会话目录")
        up_dir = (sess_root / "uploads").resolve()
        if up_dir.parent != sess_root:
            raise ValueError("非法上传目录")
        up_dir.mkdir(parents=True, exist_ok=True)
        with sess._lock:
            cand = up_dir / safe_name
            idx = 1
            while cand.exists():
                cand = up_dir / f"{safe_stem}-{idx}{raw_ext}"
                idx += 1
            safe_name = cand.name
            dest = cand.resolve()
            if dest.parent != up_dir:
                raise ValueError("非法附件路径")

            tmp_path = up_dir / f".{safe_name}.{secrets.token_hex(4)}.tmp"
            try:
                tmp_path.write_bytes(data)
                os.replace(tmp_path, dest)
            finally:
                if tmp_path.exists():
                    try:
                        tmp_path.unlink()
                    except OSError:
                        pass

            subpath = f"uploads/{safe_name}"
            rel_path = f"results/agent_sessions/{session_id}/uploads/{safe_name}"
            file_meta: Dict[str, Any] = {
                "name": safe_name,
                "path": rel_path,
                "subpath": subpath,
                "size_bytes": len(data),
                "is_image": is_image,
                "uploaded_at": time.strftime("%Y-%m-%d %H:%M:%S"),
            }
            if is_image:
                file_meta["mime"] = mime
                file_meta["width"] = width
                file_meta["height"] = height
                file_meta["url"] = f"/api/agent/sessions/{session_id}/files/{subpath}"
                file_meta["view_image_path"] = subpath

            sess.uploads.append(file_meta)
        sess.emit("file_uploaded", file=dict(file_meta))
        sess.persist()
        return {"ok": True, "file": file_meta}

    def resolve_session_file(
        self,
        session_id: str,
        subpath: str,
        *,
        allow_text: bool = False,
    ) -> Tuple[Path, str]:
        """严格沙盒解析会话静态文件（默认仅图片；allow_text=True 时额外放行 uploads/captures 下安全文本/代码/HAR）。"""
        if not allow_text:
            return _resolve_session_image_file(session_id, subpath)
        sid = str(session_id or "").strip()
        if not _SAFE_SESSION_ID_RE.fullmatch(sid):
            raise ValueError("非法会话 ID")
        raw_sub = str(subpath or "").strip()
        if not raw_sub or "\x00" in raw_sub or "\\" in raw_sub or ":" in raw_sub or raw_sub.startswith("/"):
            raise ValueError(f"非法会话文件路径: {subpath!r}")
        parts = raw_sub.split("/")
        if len(parts) < 2 or any(not p for p in parts):
            raise ValueError(f"非法会话文件路径: {subpath!r}")
        if parts[0] not in ("uploads", "captures"):
            raise ValueError("仅允许访问会话 uploads/ 或 captures/ 目录下的文件")
        for seg in parts:
            if seg in (".", "..") or ".." in seg or not _SAFE_PATH_SEGMENT_RE.fullmatch(seg):
                raise ValueError(f"路径穿越或非法文件名被拦截: {subpath!r}")
        ext = Path(parts[-1]).suffix.lower()
        if ext in VISION_IMAGE_EXT_TO_MIME:
            return _resolve_session_image_file(sid, raw_sub)
        if ext not in _ALLOWED_TEXT_READ_EXTS:
            raise ValueError(f"不允许访问该扩展名文件: {ext or '(无)'}")
        sessions_root = AGENT_SESSIONS_DIR.resolve()
        sess_dir = (sessions_root / sid).resolve()
        if sess_dir.parent != sessions_root:
            raise ValueError("非法会话目录")
        allowed_root = (sess_dir / parts[0]).resolve()
        if allowed_root.parent != sess_dir:
            raise ValueError("非法附件子目录")
        target = sess_dir.joinpath(*parts).resolve()
        if allowed_root not in target.parents:
            raise ValueError("安全校验失败：路径越界被拦截")
        if not target.is_file():
            raise FileNotFoundError(f"会话文件不存在: {'/'.join(parts)}")
        size = target.stat().st_size
        if size > _MAX_UPLOAD_BYTES:
            raise ValueError(f"文件超过大小限制 ({size} > {_MAX_UPLOAD_BYTES} 字节)")
        return target, "text/plain; charset=utf-8"

    # ---------------------- Step Checkpoints & Restore ----------------------

    def list_checkpoints(self, session_id: str) -> Dict[str, Any]:
        sess = self.get_session(session_id)
        if sess is None:
            raise KeyError(f"会话不存在: {session_id}")
        cp_root = (AGENT_SESSIONS_DIR / session_id / "checkpoints").resolve()
        items: List[Dict[str, Any]] = []
        if cp_root.is_dir():
            for d in sorted((p for p in cp_root.iterdir() if p.is_dir()), key=lambda p: p.stat().st_mtime, reverse=True):
                mp = d / "meta.json"
                if not mp.is_file():
                    continue
                try:
                    obj = json.loads(mp.read_text(encoding="utf-8"))
                    if isinstance(obj, dict) and obj.get("id"):
                        items.append(obj)
                except Exception:
                    continue
        return {"ok": True, "session_id": session_id, "count": len(items), "checkpoints": items}

    def restore_checkpoint(self, session_id: str, checkpoint_id: str) -> Dict[str, Any]:
        sess = self.get_session(session_id)
        if sess is None:
            raise KeyError(f"会话不存在: {session_id}")
        cp_id = str(checkpoint_id or "").strip()
        if not _SAFE_CHECKPOINT_ID_RE.fullmatch(cp_id):
            raise ValueError(f"非法的检查点 ID: {checkpoint_id!r}")
        cp_root = (AGENT_SESSIONS_DIR / session_id / "checkpoints").resolve()
        cp_dir = (cp_root / cp_id).resolve()
        if cp_dir.parent != cp_root or not cp_dir.is_dir():
            raise KeyError(f"检查点不存在: {cp_id}")
        meta_path = cp_dir / "meta.json"
        before_path = cp_dir / "before.py"
        if not meta_path.is_file() or not before_path.is_file():
            raise KeyError(f"检查点快照不完整: {cp_id}")

        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        adapter_name = str(meta.get("site") or "").strip()
        sites_root = SITES_DIR.resolve()
        target_file = Path(str(meta.get("file") or "")).resolve()
        if target_file.parent != sites_root:
            raise ValueError("安全校验失败：检查点目标文件不在 sites/ 目录下")
        if (
            target_file.suffix != ".py"
            or target_file.name.startswith("_")
            or target_file.stem.lower() in _RESERVED_ADAPTER_NAMES
            or not _SAFE_ADAPTER_WRITE_RE.fullmatch(target_file.stem)
        ):
            raise ValueError(f"安全校验失败：禁止回滚覆盖非适配器核心文件 ({target_file.name})")

        existed_before = meta.get("existed_before", True) is not False
        before_text = before_path.read_text(encoding="utf-8")
        if existed_before and before_text.strip():
            try:
                tree = ast.parse(before_text, filename=target_file.name)
            except SyntaxError as se:
                raise ValueError(f"检查点快照语法无效，拒绝回滚: 第 {se.lineno} 行 {se.msg}") from se
            fake_err = _detect_fake_placeholder_violation(tree)
            if fake_err:
                raise ValueError(f"检查点快照未通过反假成功校验，拒绝回滚: {fake_err}")

        current_text = target_file.read_text(encoding="utf-8", errors="ignore") if target_file.exists() else ""

        backup_cp_id = _save_adapter_checkpoint(
            session_id,
            adapter_name=adapter_name,
            target_file=target_file,
            before_text=current_text,
            after_text=before_text if existed_before else "",
            existed_before=target_file.exists(),
            kind="pre_restore",
            prefix="pre_restore",
        )

        if not existed_before:
            if target_file.exists():
                target_file.unlink()
            if target_file.exists():
                raise RuntimeError("回滚删除新建适配器失败，文件仍存在")
            if adapter_name:
                sys.modules.pop(f"sites.{adapter_name}", None)
            note = (
                f"已删除检查点 {cp_id} 新建的 sites/{target_file.name}，恢复至写入前不存在状态"
                f"（原代码已备份为 {backup_cp_id}）"
            )
            sess.emit("system_msg", content=note)
            sess.persist()
            return {
                "ok": True,
                "session_id": session_id,
                "checkpoint_id": cp_id,
                "backup_checkpoint_id": backup_cp_id,
                "project": adapter_name,
                "file": str(target_file),
                "deleted": True,
                "restored_lines": 0,
            }

        target_file.parent.mkdir(parents=True, exist_ok=True)
        tmp = target_file.with_suffix(".py.tmp")
        tmp.write_text(before_text, encoding="utf-8")
        os.replace(tmp, target_file)
        if target_file.read_text(encoding="utf-8") != before_text:
            raise RuntimeError("回滚后文件独立回读校验不一致")
        if adapter_name:
            sys.modules.pop(f"sites.{adapter_name}", None)

        note = (
            f"已将 sites/{target_file.name} 回滚至检查点 {cp_id} 写入前状态"
            f"（{len(before_text.splitlines())} 行；原代码已备份为 {backup_cp_id}）"
        )
        sess.emit("system_msg", content=note)
        sess.persist()
        return {
            "ok": True,
            "session_id": session_id,
            "checkpoint_id": cp_id,
            "backup_checkpoint_id": backup_cp_id,
            "project": adapter_name,
            "file": str(target_file),
            "deleted": False,
            "restored_lines": len(before_text.splitlines()),
        }

    # ---------------------- Follow-up Queue ----------------------

    def remove_queued_message(self, session_id: str, queue_id: str) -> Dict[str, Any]:
        sess = self.get_session(session_id)
        if sess is None:
            raise KeyError(f"会话不存在: {session_id}")
        qid = str(queue_id or "").strip()
        with sess._lock:
            before = len(sess.queued_messages)
            sess.queued_messages = [it for it in sess.queued_messages if str(it.get("id") or "") != qid]
            if len(sess.queued_messages) == before:
                raise KeyError(f"排队消息不存在: {qid}")
            snap = [dict(it) for it in sess.queued_messages]
        sess.emit("queue_updated", queued_messages=snap)
        sess.persist()
        return {"ok": True, "session_id": session_id, "queued_messages": snap}

    def promote_queued_message(self, session_id: str, queue_id: str) -> Dict[str, Any]:
        sess = self.get_session(session_id)
        if sess is None:
            raise KeyError(f"会话不存在: {session_id}")
        qid = str(queue_id or "").strip()
        with sess._lock:
            idx = next((i for i, it in enumerate(sess.queued_messages) if str(it.get("id") or "") == qid), -1)
            if idx < 0:
                raise KeyError(f"排队消息不存在: {qid}")
            item = sess.queued_messages.pop(idx)
            snap = [dict(it) for it in sess.queued_messages]
        sess.emit("queue_updated", queued_messages=snap)
        sess.persist()
        try:
            res = self.send_message(
                session_id,
                str(item.get("content") or ""),
                target_url=str(item.get("target_url") or ""),
                llm_profile_id=str(item.get("llm_profile_id") or "") or None,
                llm_model=str(item.get("llm_model") or "") or None,
                mode="steer",
                goal_mode=bool(item.get("goal_mode")),
                images=item.get("images") if isinstance(item.get("images"), list) else None,
            )
            res["queued_messages"] = snap
            return res
        except Exception:
            with sess._lock:
                sess.queued_messages.insert(0, item)
                restored = [dict(it) for it in sess.queued_messages]
            sess.emit("queue_updated", queued_messages=restored)
            sess.persist()
            raise

    # ---------------------- Runtime Config & LLM Calls ----------------------

    def _resolve_runtime_override(
        self,
        prof_id: str = "",
        mod_ov: str = "",
        default_cfg_pid: str = "",
        effort_ov: str = "",
    ) -> Optional[Dict[str, Any]]:
        eff_pid = str(prof_id or "").strip() or str(default_cfg_pid or "").strip()
        eff_mod = str(mod_ov or "").strip()
        eff_effort = str(effort_ov or "").strip()
        if eff_pid or eff_mod or eff_effort or llm_profiles._profiles_file().exists():
            return llm_profiles.resolve_runtime_override(
                profile_id=eff_pid,
                model_override=eff_mod,
                reasoning_effort_override=eff_effort,
            )
        return None

    def _call_llm_for_turn(
        self,
        sess: AgentSession,
        messages: List[Dict[str, Any]],
        tools: Optional[List[Dict[str, Any]]],
        system_prompt: str,
        runtime_ov: Optional[Dict[str, Any]],
        stop_ev: threading.Event,
        *,
        max_tokens_override: Optional[int] = None,
        on_llm_notice: Optional[Callable[[Dict[str, Any]], None]] = None,
    ) -> Dict[str, Any]:
        """Use real SSE streaming in production; seamlessly honor monkeypatched `chat_completion` in unit tests."""
        use_sync = (
            llm_client.chat_completion is not llm_client._ORIG_CHAT_COMPLETION
            and llm_client.stream_chat_completion is llm_client._ORIG_STREAM_CHAT_COMPLETION
        )
        if use_sync:
            return _call_compat_chat_completion(
                messages=messages,
                tools=tools,
                system_prompt=system_prompt,
                config_override=runtime_ov,
                max_tokens_override=max_tokens_override,
                session_id=sess.id,
            )

        buf_type = ""
        buf_chunks: List[str] = []
        buf_chars = 0
        last_flush = time.monotonic()
        tc_name = ""
        tc_total_chars = 0
        tc_pending_chars = 0
        tc_tail = ""
        tc_last_flush = time.monotonic()
        tc_announced = False

        def _flush() -> None:
            nonlocal buf_type, buf_chunks, buf_chars, last_flush
            if buf_chunks and buf_type:
                sess.emit_delta(buf_type, delta="".join(buf_chunks))
                buf_chunks = []
                buf_chars = 0
                buf_type = ""
                last_flush = time.monotonic()

        def _flush_tool_delta(*, force: bool = False) -> None:
            nonlocal tc_pending_chars, tc_last_flush, tc_announced
            if not tc_name and tc_pending_chars == 0:
                return
            now_m = time.monotonic()
            if (
                force
                or not tc_announced
                or tc_pending_chars >= 120
                or (tc_pending_chars > 0 and (now_m - tc_last_flush) >= 0.12)
            ):
                sess.emit_delta(
                    "tool_call_delta",
                    name=tc_name or "tool",
                    delta_chars=tc_pending_chars,
                    total_chars=tc_total_chars,
                    preview=tc_tail,
                )
                tc_pending_chars = 0
                tc_last_flush = now_m
                tc_announced = True

        def _on_stream_event(ev: Dict[str, Any]) -> None:
            nonlocal buf_type, buf_chars, last_flush, tc_name, tc_total_chars, tc_pending_chars, tc_tail, tc_announced
            et = str(ev.get("type") or "")
            if et == "llm_notice":
                _flush()
                if callable(on_llm_notice):
                    try:
                        on_llm_notice(ev)
                    except Exception:
                        pass
                return
            if et not in _DELTA_EVENT_TYPES:
                return
            if et == "tool_call_delta":
                _flush()
                incoming_name = str(ev.get("name") or "").strip()
                delta = str(ev.get("delta") or "")
                switched_tool = bool(incoming_name and incoming_name != tc_name)
                if switched_tool:
                    tc_name = incoming_name
                    tc_announced = False
                elif not tc_name and incoming_name:
                    tc_name = incoming_name
                if delta:
                    tc_total_chars += len(delta)
                    tc_pending_chars += len(delta)
                    tc_tail = (tc_tail + delta)[-180:]
                _flush_tool_delta(force=switched_tool)
                return

            delta = str(ev.get("delta") or "")
            if not delta:
                return
            if buf_type and buf_type != et:
                _flush()
            if not buf_type:
                buf_type = et
                last_flush = time.monotonic()
            buf_chunks.append(delta)
            buf_chars += len(delta)
            if buf_chars >= 24 or (time.monotonic() - last_flush) >= 0.04:
                _flush()

        try:
            return llm_client.stream_chat_completion(
                messages=messages,
                tools=tools,
                system_prompt=system_prompt,
                config_override=runtime_ov,
                max_tokens_override=max_tokens_override,
                on_event=_on_stream_event,
                stop_event=stop_ev,
                session_id=sess.id,
            )
        finally:
            _flush()
            if tc_pending_chars > 0:
                _flush_tool_delta(force=True)

    # ---------------------- True LLM Context Compaction ----------------------

    def _execute_compaction_summary(
        self,
        history: List[Dict[str, Any]],
        sys_prompt: str,
        runtime_ov: Optional[Dict[str, Any]],
        *,
        keep_recent_tokens: int,
        custom_instructions: str = "",
        force: bool = True,
        recorded_context_tokens: int = 0,
        stop_ev: Optional[threading.Event] = None,
        session_id: str = "",
    ) -> Dict[str, Any]:
        if stop_ev is not None and stop_ev.is_set():
            return {"ok": False, "aborted": True, "compacted": False, "error": "已手动停止"}

        clean_hist = _repair_dangling_tool_calls(history)
        previous_summary, start_idx = _extract_previous_compaction_summary(clean_hist)
        est_before = _estimate_history_tokens(clean_hist, sys_prompt)
        tokens_before = max(int(recorded_context_tokens or 0), est_before)

        cut_idx = _find_compaction_cut_point(clean_hist, start_idx, keep_recent_tokens, force=force)
        to_summarize = clean_hist[start_idx:cut_idx]
        kept_tail = clean_hist[cut_idx:]

        if not to_summarize:
            return {
                "ok": True,
                "compacted": False,
                "reason": "当前对话轮次过少或已高度精简，暂无可归档的旧上下文",
                "tokens_before": tokens_before,
                "tokens_after": tokens_before,
                "dropped_messages": 0,
                "kept_messages": len(clean_hist),
            }

        conv_text = _serialize_history_for_compaction(to_summarize)
        prompt = f"<conversation>\n{conv_text}\n</conversation>\n\n"
        if previous_summary:
            prompt += f"<previous-summary>\n{previous_summary}\n</previous-summary>\n\n"
            base_inst = _COMPACTION_UPDATE_PROMPT
        else:
            base_inst = _COMPACTION_INITIAL_PROMPT
        if custom_instructions:
            base_inst = f"{base_inst}\n\n额外重点关注：{custom_instructions}"

        resp = _call_compat_chat_completion(
            messages=[{"role": "user", "content": prompt + base_inst}],
            tools=None,
            system_prompt=_COMPACTION_SYSTEM_PROMPT,
            config_override=runtime_ov,
            timeout=60.0,
            session_id=f"{session_id}:compact" if session_id else "",
        )
        if stop_ev is not None and stop_ev.is_set():
            return {"ok": False, "aborted": True, "compacted": False, "error": "已手动停止"}
        summary_text = str(resp.get("content") or "").strip()
        if not summary_text:
            return {"ok": False, "compacted": False, "error": "模型未返回有效压缩摘要，原上下文保持不变"}

        touched_sites, touched_files = _extract_compaction_artifacts(to_summarize)
        extra_blocks: List[str] = []
        if touched_sites:
            extra_blocks.append("<touched-sites>\n" + "\n".join(touched_sites) + "\n</touched-sites>")
        if touched_files:
            extra_blocks.append("<touched-files>\n" + "\n".join(touched_files) + "\n</touched-files>")
        if extra_blocks:
            summary_text = summary_text + "\n\n" + "\n\n".join(extra_blocks)

        checkpoint_msg = {
            "role": "user",
            "content": (
                f"{_COMPACTION_TAG_OPEN}\n"
                "以下是之前已压缩的历史对话检查点摘要，请基于此上下文无缝继续工作：\n\n"
                f"{summary_text}\n"
                f"{_COMPACTION_TAG_CLOSE}"
            ),
        }
        new_history = _repair_dangling_tool_calls([checkpoint_msg, *kept_tail])
        tokens_after = _estimate_history_tokens(new_history, sys_prompt)
        u = resp.get("usage") or {}
        return {
            "ok": True,
            "compacted": True,
            "summary": summary_text,
            "new_history": new_history,
            "tokens_before": tokens_before,
            "tokens_after": tokens_after,
            "dropped_messages": len(to_summarize),
            "kept_messages": len(kept_tail),
            "touched_sites": touched_sites,
            "touched_files": touched_files,
            "model": str(resp.get("model") or ""),
            "input_tokens": max(0, int(u.get("prompt_tokens") or resp.get("input_tokens") or 0)),
            "output_tokens": max(0, int(u.get("completion_tokens") or resp.get("output_tokens") or 0)),
        }

    def compact_session(
        self,
        session_id: str,
        *,
        custom_instructions: str = "",
        keep_recent_tokens: Optional[int] = None,
        llm_profile_id: str = "",
        llm_model: str = "",
        force: bool = False,
    ) -> Dict[str, Any]:
        """Manual LLM context compaction: summarizes older messages into a checkpoint card while preserving UI history."""
        sess = self.get_session(session_id)
        if sess is None:
            raise KeyError(f"会话不存在: {session_id}")
        custom_clean = str(custom_instructions or "").strip()[:1000]
        keep_budget = max(512, min(64000, int(keep_recent_tokens or _DEFAULT_KEEP_RECENT_TOKENS)))

        with self._lock:
            if sess.status in ("running", "waiting_approval"):
                raise RuntimeError("当前会话正在执行中，请等待本轮完成或先停止后再压缩上下文")
            if session_id in self._compacting_sessions:
                raise RuntimeError("当前会话正在压缩中，请稍候")
            self._compacting_sessions.add(session_id)

        try:
            saved_cfg = _load_saved_agent_config_if_exists()
            sys_prompt = str(saved_cfg.get("system_prompt") or AGENT_SYSTEM_PROMPT) if saved_cfg else AGENT_SYSTEM_PROMPT
            default_pid = str(saved_cfg.get("llm_profile_id") or "").strip() if saved_cfg else ""
            with sess._lock:
                hist_copy = list(sess.messages)
                before_len = len(hist_copy)
                eff_pid = str(llm_profile_id or "").strip() or sess.llm_profile_id
                eff_mod = str(llm_model or "").strip() or sess.llm_model
                rec_ctx = sess.context_tokens
                cur_model = sess.model
            runtime_ov = self._resolve_runtime_override(eff_pid, eff_mod, default_pid)
            res = self._execute_compaction_summary(
                history=hist_copy,
                sys_prompt=sys_prompt,
                runtime_ov=runtime_ov,
                keep_recent_tokens=keep_budget,
                custom_instructions=custom_clean,
                force=bool(force),
                recorded_context_tokens=rec_ctx,
                session_id=session_id,
            )
            if not res.get("ok"):
                raise RuntimeError(str(res.get("error") or "上下文压缩失败"))
            if not res.get("compacted"):
                return {
                    **res,
                    "before": before_len,
                    "after": before_len,
                    "message": res.get("reason") or "暂无可压缩上下文",
                    "session": sess.to_detail(),
                }

            comp_item: Dict[str, Any] = {
                "id": f"cmp_{secrets.token_hex(4)}",
                "role": "compaction",
                "content": res["summary"],
                "tokens_before": res["tokens_before"],
                "tokens_after": res["tokens_after"],
                "dropped_messages": res["dropped_messages"],
                "kept_messages": res["kept_messages"],
                "touched_sites": res["touched_sites"],
                "touched_files": res["touched_files"],
                "auto": False,
                "custom_instructions": custom_clean,
                "model": res.get("model") or cur_model,
                "ts": time.strftime("%H:%M:%S"),
            }
            with sess._lock:
                if sess.status in ("running", "waiting_approval"):
                    raise RuntimeError("压缩期间会话已重新启动，本次压缩已放弃")
                sess.messages = res["new_history"]
                sess.context_tokens = int(res["tokens_after"])
                sess.usage["prompt_tokens"] += int(res.get("input_tokens") or 0)
                sess.usage["completion_tokens"] += int(res.get("output_tokens") or 0)
                sess.usage["total_tokens"] = sess.usage["prompt_tokens"] + sess.usage["completion_tokens"]
                in_tot = sess.usage["prompt_tokens"]
                out_tot = sess.usage["completion_tokens"]
                cr_tot = sess.cache_read_tokens
                cw_tot = sess.cache_write_tokens
                mod_now = sess.model or comp_item["model"]
                after_len = len(sess.messages)

            sess.emit("compaction", item=comp_item)
            sess.emit(
                "usage",
                prompt_tokens=in_tot,
                completion_tokens=out_tot,
                total_tokens=in_tot + out_tot,
                session_usage={
                    "prompt_tokens": in_tot,
                    "completion_tokens": out_tot,
                    "total_tokens": in_tot + out_tot,
                },
                input_tokens=in_tot,
                output_tokens=out_tot,
                cache_read_tokens=cr_tot,
                cache_write_tokens=cw_tot,
                cache_hit_pct=min(100, max(0, round(cr_tot / in_tot * 100))) if in_tot > 0 else 0,
                context_tokens=int(res["tokens_after"]),
                model=mod_now,
            )
            sess.persist()
            return {
                "ok": True,
                "compacted": True,
                "tokens_before": res["tokens_before"],
                "tokens_after": res["tokens_after"],
                "dropped_messages": res["dropped_messages"],
                "kept_messages": res["kept_messages"],
                "summary": res["summary"],
                "item": comp_item,
                "before": before_len,
                "after": after_len,
                "message": f"已完成 LLM 上下文压缩：{res['tokens_before']} → {res['tokens_after']} tokens（归档 {res['dropped_messages']} 条）",
                "session": sess.to_detail(),
            }
        finally:
            with self._lock:
                self._compacting_sessions.discard(session_id)

    # ---------------------- Streaming /btw Side Questions (Full Controlled ReAct) ----------------------

    @staticmethod
    def _side_file_names(files: Optional[List[str]]) -> List[str]:
        names: Dict[str, str] = {}
        for raw in files or []:
            name = str(raw or "").strip().replace("\\", "/").lstrip("/")
            if name:
                names.setdefault(name if "/" in name else f"uploads/{name}", name)
        if len(names) > 3:
            raise ValueError("旁路文本附件最多 3 个")
        return list(names.values())

    def _resolve_side_text_files(
        self,
        session_id: str,
        files: Optional[List[str]],
    ) -> List[Dict[str, Any]]:
        """安全解析 /btw 附带的会话文本/代码/HAR/日志文件（最多 3 个，每文件上限 12KB，自动脱敏）。"""
        if not files:
            return []
        max_bytes = 12 * 1024
        resolved: List[Dict[str, Any]] = []
        for raw_f in self._side_file_names(files):
            raw_s = str(raw_f or "").strip().replace("\\", "/")
            if not raw_s:
                continue
            raw_s = raw_s.lstrip("/")
            subpath = f"uploads/{raw_s}" if "/" not in raw_s else raw_s
            try:
                target, _mime = self.resolve_session_file(session_id, subpath, allow_text=True)
            except FileNotFoundError as exc:
                raise ValueError(f"文本附件不存在: {subpath}") from exc
            ext = target.suffix.lower()
            if ext not in _ALLOWED_TEXT_READ_EXTS:
                raise ValueError(f"不支持的旁白文本附件格式: {ext or '(无)'}")
            raw_bytes = target.read_bytes()
            truncated = len(raw_bytes) > max_bytes
            chunk = raw_bytes[:max_bytes]
            decoded = chunk.decode("utf-8", errors="replace")
            sanitized = _sanitize_secret_text(decoded)
            if truncated:
                sanitized += "\n... [文件内容超过 12KB 上限，已截断]"
            resolved.append({
                "name": target.name,
                "subpath": subpath,
                "size_bytes": len(raw_bytes),
                "truncated": truncated,
                "content": sanitized,
            })
        return resolved

    def _save_side_history(self, sess: AgentSession, gen: int, history: List[Dict[str, Any]]) -> None:
        # 快照包含清空代次、历史和同一条回放事件；落盘成功后才通知订阅者。
        with sess._persist_lock, sess._lock:
            previous = sess.side_clear_gen, sess.side_questions, sess.events, sess._next_seq, sess.updated_at
            sess.side_clear_gen, sess.side_questions = gen, history
            sess.events = list(sess.events)
            payload = {"session_id": sess.id, "clear_gen": gen}
            kind = "side_questions_cleared"
            if history:
                payload["item"] = history[-1]
                kind = "side_question_error" if history[-1].get("failed") else "side_question"
            try:
                sess.emit(kind, _before_publish=lambda: sess.persist(strict=True), **payload)
            except Exception:
                sess.side_clear_gen, sess.side_questions, sess.events, sess._next_seq, sess.updated_at = previous
                raise

    def clear_side_questions(self, session_id: str) -> Dict[str, Any]:
        sess = self.get_session(session_id)
        if sess is None:
            raise KeyError(f"会话不存在: {session_id}")
        # 与完成回写共用会话锁；历史和代次先原子持久化，失败不影响当前队列。
        with sess._side_lock:
            gen = sess.side_clear_gen + 1
            self._save_side_history(sess, gen, [])
            with self._lock:
                self._btw_steered.discard(session_id)
                self._btw_queues.pop(session_id, None)
                old_stop = self._side_stops.pop(session_id, None)
                if old_stop is not None:
                    old_stop.set()
            sess.emit_side("side_question_queue", queue=[], items=[])
            if old_stop is not None:
                sess.emit_side("side_question_status", running=False)
        return {"ok": True, "session_id": session_id, "cleared": True, "clear_gen": gen}

    def list_side_question_queue(self, session_id: str) -> Dict[str, Any]:
        """查询指定会话当前排队中的 /btw 旁白问题列表。"""
        sess = self.get_session(session_id)
        if sess is None:
            raise KeyError(f"会话不存在: {session_id}")
        with self._lock:
            q_snap = [self._public_btw_queue_item(it) for it in (self._btw_queues.get(session_id) or [])]
        return {"ok": True, "session_id": session_id, "queue": q_snap, "items": q_snap}

    def _claim_next_side(self, session_id: str) -> Tuple[Dict[str, Any], threading.Event]:
        pending = self._btw_queues[session_id]
        item = pending.pop(0)
        if not pending:
            self._btw_queues.pop(session_id)
        stop = self._side_stops[session_id] = threading.Event()
        return item, stop

    def _start_side_item(self, sess: AgentSession, item: Dict[str, Any], stop: threading.Event) -> None:
        sess.emit_side("side_question_status", running=True, item_id=item["id"], question=item["question"])
        threading.Thread(
            target=self._run_queued_side_question, args=(sess.id, item, stop),
            daemon=True, name=f"btw-drain-{sess.id}",
        ).start()

    def _finish_side(self, sess: AgentSession, stop: threading.Event) -> None:
        sid = sess.id
        with sess._side_lock:
            with self._lock:
                if self._side_stops.get(sid) is not stop:
                    return
                steered = sid in self._btw_steered
                self._btw_steered.discard(sid)
                self._side_stops.pop(sid)
                pending = self._btw_queues.get(sid)
                next_item = None
                if pending and (steered or not stop.is_set()):
                    next_item = self._claim_next_side(sid)
                    remaining = [self._public_btw_queue_item(it) for it in pending]
            if next_item:
                sess.emit_side("side_question_queue", queue=remaining, items=remaining)
                self._start_side_item(sess, *next_item)
            else:
                sess.emit_side("side_question_status", running=False)

    def _append_side_item(self, sess: AgentSession, item: Dict[str, Any], gen: int) -> bool:
        with sess._side_lock:
            # 使用内存中的原会话身份；删除期间不能再从尚未移除的文件回载。
            with self._lock:
                if sess._deleted or gen != sess.side_clear_gen or self._sessions.get(sess.id) is not sess:
                    return False
            history = (sess.side_questions + [item])[-30:]
            self._save_side_history(sess, gen, history)
            return True

    def enqueue_side_question(
        self,
        session_id: str,
        question: str = "",
        *,
        images: Optional[List[Any]] = None,
        files: Optional[List[str]] = None,
        mode: str = "queue",
        llm_profile_id: str = "",
        llm_model: str = "",
        llm_reasoning_effort: str = "",
        max_steps: Optional[int] = None,
    ) -> Dict[str, Any]:
        """向 /btw 旁白队列追加问题；空闲时立即出队执行，运行中 mode='steer' 时打断并插队优先执行。"""
        sess = self.get_session(session_id)
        if sess is None:
            raise KeyError(f"会话不存在: {session_id}")
        q_text = str(question or "").strip()
        clean_files = self._side_file_names(files)
        clean_images = list(images or [])
        if not q_text and not clean_images and not clean_files:
            raise ValueError("旁白提问内容不能为空")
        eff_mode = "steer" if str(mode or "").strip().lower() == "steer" else "queue"
        item: Dict[str, Any] = {
            "id": f"btw_q_{secrets.token_hex(4)}",
            "question": q_text,
            "images": clean_images,
            "files": clean_files,
            "mode": eff_mode,
            "llm_profile_id": str(llm_profile_id or "").strip(),
            "llm_model": str(llm_model or "").strip()[:160],
            "llm_reasoning_effort": str(llm_reasoning_effort or "").strip(),
            "max_steps": max_steps,
            "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        }
        drain_item = None
        should_stop_active = False
        with sess._side_lock:
            item["clear_gen"] = sess.side_clear_gen
            with self._lock:
                q_list = self._btw_queues.setdefault(session_id, [])
                if len(q_list) >= 20:
                    raise ValueError("旁白排队消息已达上限（最多 20 条），请先清理或等待完成")
                if eff_mode == "steer":
                    q_list.insert(0, item)
                else:
                    q_list.append(item)
                old_stop = self._side_stops.get(session_id)
                if old_stop is None:
                    drain_item = self._claim_next_side(session_id)
                elif eff_mode == "steer":
                    self._btw_steered.add(session_id)
                    old_stop.set()
                    should_stop_active = True
                q_snap = [self._public_btw_queue_item(it) for it in q_list]
            sess.emit_side("side_question_queue", queue=q_snap, items=q_snap)
            if drain_item:
                self._start_side_item(sess, *drain_item)
        return {
            "ok": True,
            "session_id": session_id,
            "mode": eff_mode,
            "steered": should_stop_active,
            "started": drain_item is not None,
            "item": self._public_btw_queue_item(item),
            "queue": q_snap,
            "items": q_snap,
        }

    def delete_side_question_queue_item(self, session_id: str, item_id: str) -> Dict[str, Any]:
        """删除 /btw 旁白队列中的单条待办项。"""
        sess = self.get_session(session_id)
        if sess is None:
            raise KeyError(f"会话不存在: {session_id}")
        clean_id = str(item_id or "").strip()
        if not clean_id:
            raise ValueError("队列项 ID 不能为空")
        with sess._side_lock:
            with self._lock:
                q_list = self._btw_queues.get(session_id) or []
                new_q = [it for it in q_list if str(it.get("id") or "") != clean_id]
                if len(new_q) == len(q_list):
                    raise KeyError(f"旁白排队项不存在或已执行: {clean_id}")
                if new_q:
                    self._btw_queues[session_id] = new_q
                else:
                    self._btw_queues.pop(session_id, None)
                q_snap = [self._public_btw_queue_item(it) for it in new_q]
            sess.emit_side("side_question_queue", queue=q_snap, items=q_snap)
        return {"ok": True, "session_id": session_id, "queue": q_snap, "items": q_snap}

    def clear_side_question_queue(self, session_id: str) -> Dict[str, Any]:
        """清空指定会话的 /btw 旁白待执行队列（不清除已完成的旁白历史）。"""
        sess = self.get_session(session_id)
        if sess is None:
            raise KeyError(f"会话不存在: {session_id}")
        with sess._side_lock:
            with self._lock:
                self._btw_queues.pop(session_id, None)
                self._btw_steered.discard(session_id)
            sess.emit_side("side_question_queue", queue=[], items=[])
        return {"ok": True, "session_id": session_id, "queue": [], "items": []}

    def _run_queued_side_question(
        self,
        session_id: str,
        item: Dict[str, Any],
        stop_event: Optional[threading.Event] = None,
    ) -> None:
        sess = self.get_session(session_id)
        if sess is None or stop_event is None:
            return
        gen = item["clear_gen"]
        try:
            if gen != sess.side_clear_gen or stop_event.is_set():
                return
            try:
                result = self.stream_side_question(
                    session_id, item["question"], clear_gen=gen, queued_id=item["id"],
                    llm_profile_id=item["llm_profile_id"], llm_model=item["llm_model"],
                    llm_reasoning_effort=item.get("llm_reasoning_effort"), max_steps=item.get("max_steps"),
                    images=item["images"], files=item["files"], stop_event=stop_event,
                )
            except Exception as exc:
                result = {"ok": False, "error": str(exc)}
            if not result.get("ok") and not result.get("aborted") and not stop_event.is_set():
                failed = {
                    "id": item["id"], "question": item["question"], "answer": "", "failed": True,
                    "status": "failed", "ts": time.strftime("%H:%M:%S"),
                    "error": _sanitize_secret_text(str(result.get("error") or "旁路提问失败"))[:300],
                    "files": [{"name": Path(f).name} for f in item["files"]],
                    "images": [{k: im[k] for k in ("name", "subpath", "mime") if k in im}
                               for im in item["images"] if isinstance(im, dict)],
                }
                try:
                    self._append_side_item(sess, failed, gen)
                except (OSError, RuntimeError):
                    # 存储不可用与单个模型调用失败不同：保留待办，不继续消耗后续问题。
                    with sess._side_lock:
                        with self._lock:
                            if gen != sess.side_clear_gen or self._side_stops.get(session_id) is not stop_event:
                                return
                            self._btw_steered.discard(session_id)
                            stop_event.set()
                            pending = self._btw_queues.setdefault(session_id, [])
                            pending.insert(0, item)
                            snapshot = [self._public_btw_queue_item(it) for it in pending]
                        sess.emit_side("side_question_queue", queue=snapshot, items=snapshot)
                        sess.emit_side("side_question_error", error="侧聊保存失败，问题已保留在队列中")
        finally:
            self._finish_side(sess, stop_event)

    def _prepare_side_question_context(
        self,
        sess: AgentSession,
        question: str,
        llm_profile_id: str = "",
        llm_model: str = "",
        llm_reasoning_effort: str = "",
        images: Optional[List[Any]] = None,
        files: Optional[List[str]] = None,
    ) -> Tuple[str, str, List[Dict[str, Any]], Optional[Dict[str, Any]], List[Dict[str, Any]], List[Dict[str, Any]]]:
        q_text = str(question or "").strip()
        image_refs = _normalize_session_image_refs(sess.id, images, q_text)
        resolved_files = self._resolve_side_text_files(sess.id, files)
        if not q_text and not image_refs and not resolved_files:
            raise ValueError("旁白提问内容不能为空")
        from core.llm_context import normalize_session_reasoning_effort

        saved_cfg = _load_saved_agent_config_if_exists()
        default_pid = str(saved_cfg.get("llm_profile_id") or "").strip() if saved_cfg else ""
        with self._lock:
            pending_appr = next(
                (
                    dict(a)
                    for a in reversed(self._approvals)
                    if a.get("session_id") == sess.id and a.get("status") == "pending"
                ),
                None,
            )
        with sess._lock:
            raw_pid = str(llm_profile_id or "").strip()
            prof_id = "" if raw_pid == "__follow_global__" else (raw_pid or sess.llm_profile_id)
            raw_mod = str(llm_model or "").strip()
            mod_ov = "" if raw_mod == "__follow_profile__" else (raw_mod or sess.llm_model)
            raw_eff = str(llm_reasoning_effort or "").strip()
            if raw_eff == "__follow_profile__":
                effort_ov = ""
            elif raw_eff:
                effort_ov = normalize_session_reasoning_effort(raw_eff)
            else:
                effort_ov = sess.llm_reasoning_effort
            title = sess.title
            status = sess.status
            perm_mode = normalize_permission_mode(sess.permission_mode)
            last_err = _clip_head_tail(sess.last_error, limit=1200, head=700, tail=500)
            t_url = sess.target_url
            plan_lines = [f"- [{st.get('status', 'pending')}] {st.get('title', '')}" for st in sess.plan]
            merged_ev = _merge_ui_and_ring_events(sess.ui_events, sess.events)
            compaction_summary, _ = _extract_previous_compaction_summary(sess.messages)
            if not compaction_summary:
                for ev in reversed(merged_ev):
                    if str(ev.get("type") or "") == "compaction":
                        item_c = ev.get("item") if isinstance(ev.get("item"), dict) else ev
                        compaction_summary = str(item_c.get("content") or "").strip()
                        if compaction_summary:
                            break
            recent_lines: List[str] = []
            for ev in merged_ev[-24:]:
                et = str(ev.get("type") or "")
                if et == "user_msg":
                    recent_lines.append(f"[user] {_clip_head_tail(str(ev.get('content') or ''), limit=1500, head=900, tail=600)}")
                elif et == "assistant_msg":
                    recent_lines.append(f"[assistant] {_clip_head_tail(str(ev.get('content') or ''), limit=1500, head=900, tail=600)}")
                elif et == "tool_end":
                    res_s = _clip_head_tail(json.dumps(ev.get("result") or {}, ensure_ascii=False), limit=1200, head=700, tail=500)
                    recent_lines.append(f"[tool:{ev.get('name')}] ok={ev.get('ok')} -> {res_s}")
                elif et == "approval_required":
                    recent_lines.append(f"[approval:{ev.get('tool_name')}] status={ev.get('status') or 'pending'}")
            if pending_appr is None:
                resolved_ids = {
                    str(ev.get("approval_id") or "")
                    for ev in merged_ev
                    if str(ev.get("type") or "") == "approval_resolved"
                }
                for ev in reversed(merged_ev):
                    if str(ev.get("type") or "") == "approval_required":
                        aid = str(ev.get("approval_id") or "")
                        if aid and aid not in resolved_ids:
                            pending_appr = {
                                "tool": str(ev.get("tool_name") or ""),
                                "rule_name": str(ev.get("rule_name") or ""),
                                "args": ev.get("tool_args") if isinstance(ev.get("tool_args"), dict) else {},
                            }
                            break
            prev_sqs = list(sess.side_questions[-6:])

        compaction_block = ""
        if compaction_summary:
            compaction_block = (
                "\n\n### 主会话历史压缩摘要\n"
                + _clip_head_tail(compaction_summary, limit=2400, head=1500, tail=900)
            )
        approval_block = ""
        if pending_appr is not None:
            pa_tool = str(pending_appr.get("tool") or "")
            pa_rule = str(pending_appr.get("rule_name") or "")
            pa_args_obj = pending_appr.get("args") if isinstance(pending_appr.get("args"), dict) else {}
            pa_args_safe = _redact_tool_args_for_event(pa_tool, pa_args_obj)
            pa_args_preview = _sanitize_secret_text(json.dumps(pa_args_safe, ensure_ascii=False))[:800]
            approval_block = (
                "\n\n### 当前待审批操作 (pending_approval)\n"
                f"- 工具: {pa_tool}\n"
                f"- 命中规则: {pa_rule}\n"
                f"- 脱敏参数预览: {pa_args_preview}"
            )

        side_sys = (
            "你是 RegisterHub 会话的独立旁白答疑助手（/btw），拥有受控的 ReAct 工具调用能力。\n"
            "1. 需要核实站点、适配器、源码、日志、账本或运行环境时，请直接调用真实工具查证，严禁臆测或伪造工具输出。\n"
            "2. 你的提问、工具调用与回复仅存在于旁白通道，严禁干扰或中断主任务，也不允许修改主会话执行计划（update_plan 已禁用）。\n"
            "3. 请用简洁、准确、结论先行的中文回答用户问题。\n\n"
            f"- 会话标题: {title}\n"
            f"- 当前状态: {status}\n"
            f"- 权限模式: {perm_mode}\n"
            f"- 目标 URL: {t_url or '(未设置)'}\n"
            f"- 最近错误: {last_err or '(无)'}\n"
            f"- 执行计划:\n{chr(10).join(plan_lines) if plan_lines else '(暂无)'}"
            f"{compaction_block}"
            f"{approval_block}\n\n"
            f"- 最近进展:\n{chr(10).join(recent_lines) if recent_lines else '(暂无)'}"
        )
        if "输出与思考卫生纪律" not in side_sys:
            side_sys = side_sys.rstrip() + _STREAM_LOOP_HYGIENE_PROMPT

        side_messages: List[Dict[str, Any]] = []
        for sq in prev_sqs:
            if sq.get("failed") or sq.get("status") == "failed":
                continue
            pq = str(sq.get("question") or "").strip()
            names = [Path(str(f.get("name") if isinstance(f, dict) else f)).name
                     for f in (sq.get("files") or []) if f]
            if names:
                pq = (pq + " [附带文件: " + ", ".join(names[:3]) + "]").strip()
            pa = str(sq.get("answer") or "").strip()
            prev_imgs = [dict(im) for im in (sq.get("images") or []) if isinstance(im, dict)] if isinstance(sq.get("images"), list) else []
            prev_tools = sq.get("tools") if isinstance(sq.get("tools"), list) else []
            if (pq or prev_imgs) and (pa or prev_tools):
                prev_u: Dict[str, Any] = {"role": "user", "content": pq or "请查看并分析附带的图片。"}
                if prev_imgs:
                    prev_u["images"] = prev_imgs
                side_messages.append(prev_u)
                if prev_tools:
                    t_sum = ", ".join(
                        f"{t.get('name')}({'ok' if t.get('ok', True) else 'err'})"
                        for t in prev_tools[:8]
                        if isinstance(t, dict) and t.get("name")
                    )
                    asst_txt = f"{pa}\n\n[旁白已执行工具: {t_sum}]" if pa else f"[旁白已执行工具: {t_sum}]"
                else:
                    asst_txt = pa
                side_messages.append({"role": "assistant", "content": asst_txt})
        user_prompt = q_text or ("请查看并分析附带的文件。" if resolved_files and not image_refs else "请查看并分析附带的图片。")
        if resolved_files:
            file_sections = [
                f"\n\n--- 附带文件: {rf['subpath']} ({rf['size_bytes']} bytes) ---\n{rf['content']}"
                for rf in resolved_files
            ]
            user_prompt = user_prompt + "".join(file_sections)
        cur_u: Dict[str, Any] = {"role": "user", "content": user_prompt}
        if image_refs:
            cur_u["images"] = [dict(r) for r in image_refs]
        side_messages.append(cur_u)
        file_metas = [
            {k: rf[k] for k in ("name", "subpath", "size_bytes", "truncated")}
            for rf in resolved_files
        ]
        runtime_ov = self._resolve_runtime_override(prof_id, mod_ov, default_pid, effort_ov)
        return q_text, side_sys, side_messages, runtime_ov, image_refs, file_metas

    def _finalize_side_question_item(
        self,
        sess: AgentSession,
        q_text: str,
        res: Dict[str, Any],
        latency_ms: float,
        item_id: str = "",
        *,
        tools: Optional[List[Dict[str, Any]]] = None,
        steps: int = 1,
        images: Optional[List[Dict[str, Any]]] = None,
        files: Optional[List[Dict[str, Any]]] = None,
        clear_gen: int,
    ) -> Optional[Dict[str, Any]]:
        u = res.get("usage") or {}
        in_tok = max(0, int(res.get("input_tokens") or u.get("prompt_tokens") or 0))
        out_tok = max(0, int(res.get("output_tokens") or u.get("completion_tokens") or 0))
        cr_tok = max(0, int(res.get("cache_read_tokens") or u.get("cache_read_tokens") or 0))
        if in_tok > 0 and cr_tok > in_tok:
            cr_tok = in_tok
        hit_pct = min(100, max(0, round(cr_tok / in_tok * 100))) if in_tok > 0 else 0
        item: Dict[str, Any] = {
            "id": item_id or f"btw_{secrets.token_hex(4)}",
            "question": q_text,
            "answer": str(res.get("content") or "").strip() or "（模型未返回正文）",
            "model": str(res.get("model") or ""),
            "latency_ms": round(max(0.0, float(res.get("latency_ms") or latency_ms)), 1),
            "ttft_ms": round(max(0.0, float(res.get("ttft_ms") or latency_ms)), 1),
            "tok_s": round(max(0.0, float(res.get("tok_s") or 0.0)), 1),
            "input_tokens": in_tok,
            "output_tokens": out_tok,
            "cache_read_tokens": cr_tok,
            "cache_hit_pct": hit_pct,
            "steps": max(1, int(steps or 1)),
            "ts": time.strftime("%H:%M:%S"),
        }
        thinking_txt = str(res.get("thinking") or "").strip()
        if thinking_txt:
            item["thinking"] = thinking_txt
        if tools:
            item["tools"] = [dict(t) for t in tools]
        if images:
            item["images"] = [
                {k: v for k, v in im.items() if k not in ("b64", "data_uri", "data", "source", "image_url")}
                for im in images
                if isinstance(im, dict)
            ]
        if files:
            item["files"] = [
                {k: f[k] for k in ("name", "subpath", "size_bytes", "truncated") if k in f}
                for f in files
                if isinstance(f, dict)
            ]
        return item if self._append_side_item(sess, item, clear_gen) else None

    def ask_side_question(
        self,
        session_id: str,
        question: str = "",
        *,
        llm_profile_id: str = "",
        llm_model: str = "",
        llm_reasoning_effort: str = "",
        max_steps: Optional[int] = None,
        images: Optional[List[Any]] = None,
        files: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        res = self.stream_side_question(
            session_id,
            question,
            llm_profile_id=llm_profile_id,
            llm_model=llm_model,
            llm_reasoning_effort=llm_reasoning_effort,
            max_steps=max_steps,
            images=images,
            files=files,
            on_event=None,
            stop_event=None,
        )
        if not res.get("ok"):
            raise RuntimeError(str(res.get("error") or "旁白提问失败"))
        return {"ok": True, "item": res["item"]}

    def stream_side_question(
        self,
        session_id: str,
        question: str = "",
        *,
        llm_profile_id: str = "",
        llm_model: str = "",
        llm_reasoning_effort: str = "",
        max_steps: Optional[int] = None,
        images: Optional[List[Any]] = None,
        files: Optional[List[str]] = None,
        on_event: Optional[Callable[[Dict[str, Any]], None]] = None,
        stop_event: Optional[threading.Event] = None,
        clear_gen: Optional[int] = None,
        queued_id: str = "",
    ) -> Dict[str, Any]:
        sess = self.get_session(session_id)
        if sess is None:
            raise KeyError(f"会话不存在: {session_id}")
        if clear_gen is None:
            clear_gen = sess.side_clear_gen
        q_text, side_sys, side_messages, runtime_ov, image_refs, file_metas = self._prepare_side_question_context(
            sess,
            question,
            llm_profile_id=llm_profile_id,
            llm_model=llm_model,
            llm_reasoning_effort=llm_reasoning_effort,
            images=images,
            files=files,
        )
        eff_cfg = load_agent_config()
        saved_cfg = _load_saved_agent_config_if_exists()
        default_pid = str((saved_cfg or eff_cfg).get("llm_profile_id") or "").strip()
        if max_steps is not None:
            try:
                eff_max_steps = max(0, min(1000, int(max_steps)))
            except (TypeError, ValueError):
                eff_max_steps = MAX_STEPS_PER_TURN
        else:
            raw_ms = eff_cfg.get("max_steps")
            try:
                eff_max_steps = MAX_STEPS_PER_TURN if raw_ms is None else max(0, min(1000, int(raw_ms)))
            except (TypeError, ValueError):
                eff_max_steps = MAX_STEPS_PER_TURN

        allowed_tools = set(eff_cfg.get("enabled_tools") or [t["function"]["name"] for t in TOOL_SCHEMAS])
        allowed_tools.discard("update_plan")  # 旁路禁止改写主会话计划表
        side_tools = [t for t in TOOL_SCHEMAS if t["function"]["name"] in allowed_tools]

        item_id = queued_id or f"btw_{secrets.token_hex(4)}"
        eff_stop_ev = stop_event if stop_event is not None else threading.Event()
        side_proxy = _SideSessionProxy(sess.id, eff_stop_ev)

        with sess._side_lock:
            if clear_gen != sess.side_clear_gen or eff_stop_ev.is_set():
                return {"ok": False, "aborted": True, "cleared": True, "item": None}
            with self._lock:
                prev_side_ev = self._side_stops.get(session_id)
                if queued_id and prev_side_ev is not eff_stop_ev:
                    return {"ok": False, "aborted": True, "cleared": True, "item": None}
                if prev_side_ev is not None and prev_side_ev is not eff_stop_ev:
                    prev_side_ev.set()
                self._side_stops[session_id] = eff_stop_ev
            if prev_side_ev is not eff_stop_ev:
                sess.emit_side("side_question_status", running=True)

        with sess._lock:
            eff_pid_ctx = str(llm_profile_id or "").strip() or sess.llm_profile_id or default_pid
            eff_mod_ctx = str(llm_model or "").strip() or sess.llm_model or sess.model

        def _push(ev: Dict[str, Any]) -> None:
            if callable(on_event):
                try:
                    on_event(ev)
                except Exception:
                    pass

        start_ev_init: Dict[str, Any] = {"type": "start", "id": item_id, "question": q_text}
        if image_refs:
            start_ev_init["images"] = [dict(r) for r in image_refs]
        _push(start_ev_init)
        t0 = time.perf_counter()

        loop_messages: List[Dict[str, Any]] = list(side_messages)
        anchor_idx = max(0, len(loop_messages) - 1)
        executed_tools: List[Dict[str, Any]] = []
        used_tc_ids: set[str] = set()
        failed_call_streaks: Dict[str, int] = {}
        consecutive_loop_guard_hits = 0
        loop_retry_ts: List[float] = []
        revive_retry_ts: List[float] = []
        transient_nudge_msg: Optional[Dict[str, Any]] = None
        max_tokens_override: Optional[int] = None
        max_tokens_escalated = False
        max_tokens_recovery_count = 0

        answer_parts: List[str] = []
        final_thinking = ""
        total_in = 0
        total_out = 0
        total_cr = 0
        first_ttft_ms: Optional[float] = None
        last_tok_s = 0.0
        last_model = ""
        has_emitted_thinking = False
        has_emitted_text = False
        step_idx = 0
        reached_step_limit = False

        def _make_aborted_result(partial_content: str = "", partial_thinking: str = "") -> Dict[str, Any]:
            ms_now = round((time.perf_counter() - t0) * 1000.0, 1)
            merged_ans_list = list(answer_parts)
            if partial_content:
                merged_ans_list.append(partial_content)
            merged_ans = "\n\n".join(p for p in merged_ans_list if p).strip()
            if merged_ans or executed_tools:
                res_p = {
                    "content": merged_ans,
                    "thinking": partial_thinking or final_thinking,
                    "model": last_model,
                    "input_tokens": total_in,
                    "output_tokens": total_out,
                    "cache_read_tokens": total_cr,
                    "tok_s": last_tok_s,
                    "ttft_ms": first_ttft_ms if first_ttft_ms is not None else ms_now,
                    "latency_ms": ms_now,
                }
                item = self._finalize_side_question_item(
                    sess,
                    q_text,
                    res_p,
                    ms_now,
                    item_id=item_id,
                    tools=executed_tools or None,
                    steps=max(1, step_idx),
                    images=image_refs or None,
                    files=file_metas or None,
                    clear_gen=clear_gen,
                )
                if item is None:
                    return {"ok": False, "aborted": True, "cleared": True, "item": None}
                _push({"type": "done", "ok": True, "aborted": True, "item": item})
                return {"ok": True, "aborted": True, "item": item}
            _push({"type": "done", "ok": False, "aborted": True, "error": "已停止生成"})
            return {"ok": False, "aborted": True, "error": "已停止生成", "item": None}

        def _invoke_side_llm(call_msgs: List[Dict[str, Any]], call_tools: Optional[List[Dict[str, Any]]]) -> Dict[str, Any]:
            nonlocal has_emitted_thinking, has_emitted_text
            step_emitted_thinking = False
            step_emitted_text = False

            use_sync = (
                llm_client.chat_completion is not llm_client._ORIG_CHAT_COMPLETION
                and llm_client.stream_chat_completion is llm_client._ORIG_STREAM_CHAT_COMPLETION
            )
            if use_sync:
                res_s = _call_compat_chat_completion(
                    messages=call_msgs,
                    tools=call_tools,
                    system_prompt=side_sys,
                    config_override=runtime_ov,
                    timeout=60.0,
                    max_tokens_override=max_tokens_override,
                    session_id=f"{session_id}:btw",
                )
                th_s = str(res_s.get("thinking") or "")
                if th_s:
                    if has_emitted_thinking and not step_emitted_thinking:
                        _push({"type": "thinking_delta", "delta": "\n\n"})
                    step_emitted_thinking = True
                    has_emitted_thinking = True
                    _push({"type": "thinking_delta", "delta": th_s})
                ct_s = str(res_s.get("content") or "")
                if ct_s:
                    if has_emitted_text and not step_emitted_text:
                        _push({"type": "delta", "delta": "\n\n"})
                    step_emitted_text = True
                    has_emitted_text = True
                    _push({"type": "delta", "delta": ct_s})
                return res_s

            buf_type = ""
            buf_chunks: List[str] = []
            buf_chars = 0
            last_flush = time.monotonic()

            def _flush() -> None:
                nonlocal buf_type, buf_chunks, buf_chars, last_flush
                nonlocal has_emitted_thinking, has_emitted_text, step_emitted_thinking, step_emitted_text
                if buf_chunks and buf_type in ("text_delta", "thinking_delta"):
                    chunk_joined = "".join(buf_chunks)
                    if buf_type == "thinking_delta":
                        if has_emitted_thinking and not step_emitted_thinking:
                            _push({"type": "thinking_delta", "delta": "\n\n"})
                        step_emitted_thinking = True
                        has_emitted_thinking = True
                        _push({"type": "thinking_delta", "delta": chunk_joined})
                    else:
                        if has_emitted_text and not step_emitted_text:
                            _push({"type": "delta", "delta": "\n\n"})
                        step_emitted_text = True
                        has_emitted_text = True
                        _push({"type": "delta", "delta": chunk_joined})
                    buf_chunks = []
                    buf_chars = 0
                    buf_type = ""
                    last_flush = time.monotonic()

            def _on_ev(ev: Dict[str, Any]) -> None:
                nonlocal buf_type, buf_chars, last_flush
                et = str(ev.get("type") or "")
                if et == "tool_call_delta":
                    # Never mix tool_call_delta into text "delta"
                    _flush()
                    t_nm = str(ev.get("name") or "").strip()
                    t_dl = str(ev.get("delta") or "")
                    if t_nm or t_dl:
                        _push({"type": "tool_call_delta", "name": t_nm or "tool", "delta": t_dl})
                    return
                if et not in ("text_delta", "thinking_delta"):
                    return
                delta = str(ev.get("delta") or "")
                if not delta:
                    return
                if buf_type and buf_type != et:
                    _flush()
                if not buf_type:
                    buf_type = et
                    last_flush = time.monotonic()
                buf_chunks.append(delta)
                buf_chars += len(delta)
                if buf_chars >= 16 or (time.monotonic() - last_flush) >= 0.035:
                    _flush()

            try:
                return llm_client.stream_chat_completion(
                    messages=call_msgs,
                    tools=call_tools,
                    system_prompt=side_sys,
                    config_override=runtime_ov,
                    timeout=90.0,
                    max_tokens_override=max_tokens_override,
                    on_event=_on_ev,
                    stop_event=eff_stop_ev,
                    session_id=f"{session_id}:btw",
                )
            finally:
                _flush()

        try:
            while True:
                if eff_stop_ev.is_set():
                    return _make_aborted_result()

                if eff_max_steps > 0 and step_idx >= eff_max_steps:
                    reached_step_limit = True
                    break

                # Context window overflow protection before each ReAct step
                ctx_win = llm_profiles.resolve_context_window(eff_pid_ctx, eff_mod_ctx)
                ctx_budget = max(4096, int(ctx_win * 0.80))
                loop_messages, anchor_idx = _trim_side_messages_to_budget(
                    loop_messages,
                    side_sys,
                    ctx_budget,
                    anchor_idx,
                )
                call_msgs = (
                    list(loop_messages) + [transient_nudge_msg]
                    if transient_nudge_msg is not None
                    else list(loop_messages)
                )
                call_msgs_hydrated = _hydrate_messages_for_llm(sess.id, call_msgs)

                try:
                    res = _invoke_side_llm(call_msgs_hydrated, side_tools)
                except Exception as exc:
                    if eff_stop_ev.is_set():
                        return _make_aborted_result()
                    err_msg = str(exc) or "旁白提问生成失败"
                    _push({"type": "done", "ok": False, "error": err_msg})
                    return {"ok": False, "error": err_msg, "item": None}

                if eff_stop_ev.is_set() or res.get("aborted"):
                    partial_c = str(res.get("partial_content") or res.get("content") or "").strip()
                    partial_t = str(res.get("partial_thinking") or res.get("thinking") or "").strip()
                    return _make_aborted_result(partial_content=partial_c, partial_thinking=partial_t)

                # Stream loop guard auto-retry (never pollutes loop_messages)
                if res.get("ok") is False and res.get("loop_aborted"):
                    now_m = time.monotonic()
                    loop_retry_ts = [t for t in loop_retry_ts if (now_m - t) <= _STREAM_LOOP_RETRY_WINDOW_S]
                    if len(loop_retry_ts) < _STREAM_LOOP_RETRY_MAX and not eff_stop_ev.is_set():
                        loop_retry_ts.append(now_m)
                        _push({"type": "stream_reset", "reason": "loop_guard"})
                        transient_nudge_msg = {
                            "role": "user",
                            "content": (
                                "【系统自动纠偏】上一轮旁白输出因重复打转已被熔断且未写入历史。"
                                "请精简思考，直接调用真实工具或给出简洁结论。"
                            ),
                        }
                        continue
                    err_msg = str(res.get("error") or "旁白流式防循环熔断")
                    _push({"type": "done", "ok": False, "error": err_msg})
                    return {"ok": False, "error": err_msg, "item": None}

                # Recoverable mid-stream drop retry
                raw_mid_sc = res.get("status_code")
                mid_status = raw_mid_sc if isinstance(raw_mid_sc, int) and not isinstance(raw_mid_sc, bool) else None
                mid_err_txt = str(res.get("error") or "")
                mid_retryable = (
                    bool(res["retryable_mid_error"])
                    if "retryable_mid_error" in res
                    else is_retryable_stream_error(mid_status, mid_err_txt)
                )
                if (
                    res.get("ok") is False
                    and res.get("stream_mid_error")
                    and mid_retryable
                    and (mid_status is None or mid_status not in (400, 401, 402, 403, 404, 413, 422))
                    and not eff_stop_ev.is_set()
                ):
                    now_m = time.monotonic()
                    revive_retry_ts = [t for t in revive_retry_ts if (now_m - t) <= _STREAM_REVIVE_WINDOW_S]
                    if len(revive_retry_ts) < _STREAM_REVIVE_MAX:
                        attempt_idx = len(revive_retry_ts)
                        backoff_s = _STREAM_REVIVE_BACKOFFS_S[min(attempt_idx, len(_STREAM_REVIVE_BACKOFFS_S) - 1)]
                        revive_retry_ts.append(now_m)
                        _push({"type": "stream_reset", "reason": "stream_revive"})
                        if eff_stop_ev.wait(backoff_s):
                            return _make_aborted_result()
                        continue

                if res.get("ok") is False:
                    err_msg = mid_err_txt or "旁白提问生成失败"
                    _push({"type": "done", "ok": False, "error": err_msg})
                    return {"ok": False, "error": err_msg, "item": None}

                transient_nudge_msg = None
                u = res.get("usage") or {}
                total_in += max(0, int(res.get("input_tokens") or u.get("prompt_tokens") or 0))
                total_out += max(0, int(res.get("output_tokens") or u.get("completion_tokens") or 0))
                total_cr += max(0, int(res.get("cache_read_tokens") or u.get("cache_read_tokens") or 0))
                if first_ttft_ms is None and float(res.get("ttft_ms") or 0.0) > 0:
                    first_ttft_ms = float(res["ttft_ms"])
                if float(res.get("tok_s") or 0.0) > 0:
                    last_tok_s = float(res["tok_s"])
                if res.get("model"):
                    last_model = str(res["model"])

                turn_content = str(res.get("content") or "").strip()
                turn_thinking = str(res.get("thinking") or "").strip()
                tool_calls = list(res.get("tool_calls") or [])
                raw_fr = str(res.get("stop_reason") or res.get("finish_reason") or "").strip().lower()
                stop_reason = "max_tokens" if raw_fr in ("length", "max_tokens", "incomplete") else raw_fr
                truncated_tc = bool(res.get("truncated_tool_calls")) or (stop_reason == "max_tokens" and bool(tool_calls))
                eff_cap = int(res.get("effective_max_tokens") or 0)

                if truncated_tc:
                    if (not max_tokens_escalated) or (max_tokens_recovery_count < _MAX_OUTPUT_TOKENS_RECOVERY_LIMIT):
                        if not max_tokens_escalated:
                            max_tokens_escalated = True
                        else:
                            max_tokens_recovery_count += 1
                        max_tokens_override = _compute_next_max_tokens_override(eff_cap, max_tokens_override)
                        loop_messages.append({
                            "role": "user",
                            "content": (
                                f"上一轮输出因触发 max_tokens 截断，上限已抬升至 {max_tokens_override} tokens。"
                                "请精简思考并直接给出完整工具调用或结论。"
                            ),
                        })
                        continue
                    if turn_content:
                        answer_parts.append(turn_content)
                    if turn_thinking:
                        final_thinking = turn_thinking
                    trunc_note = (
                        "输出因触发 max_tokens 截断导致工具调用不完整，已达到自动恢复上限并终止本轮，"
                        "未执行截断的工具调用。请缩小问题范围或调大模型 max_tokens 后重试。"
                    )
                    answer_parts.append(trunc_note)
                    _push({"type": "delta", "delta": ("\n\n" if has_emitted_text else "") + trunc_note})
                    has_emitted_text = True
                    break

                if stop_reason == "max_tokens" and not tool_calls and not turn_content:
                    if (not max_tokens_escalated) or (max_tokens_recovery_count < _MAX_OUTPUT_TOKENS_RECOVERY_LIMIT):
                        if not max_tokens_escalated:
                            max_tokens_escalated = True
                        else:
                            max_tokens_recovery_count += 1
                        max_tokens_override = _compute_next_max_tokens_override(eff_cap, max_tokens_override)
                        loop_messages.append({
                            "role": "user",
                            "content": (
                                f"上一轮输出因触发 max_tokens 截断，上限已抬升至 {max_tokens_override} tokens。"
                                "请精简思考并直接给出完整工具调用或结论。"
                            ),
                        })
                        continue
                    if turn_thinking:
                        final_thinking = turn_thinking
                    trunc_note = (
                        "输出因触发 max_tokens 截断且未返回有效正文，已达到自动恢复上限并终止本轮。"
                        "请缩小问题范围或调大模型 max_tokens 后重试。"
                    )
                    answer_parts.append(trunc_note)
                    _push({"type": "delta", "delta": ("\n\n" if has_emitted_text else "") + trunc_note})
                    has_emitted_text = True
                    break

                max_tokens_recovery_count = 0
                step_idx += 1

                if turn_content:
                    answer_parts.append(turn_content)

                if not tool_calls:
                    final_thinking = turn_thinking
                    break

                # Deduplicate tool_call ids across steps
                deduped_calls: List[Dict[str, Any]] = []
                for tc in _normalize_tool_calls_for_history(tool_calls):
                    tc_copy = dict(tc)
                    raw_id = str(tc_copy.get("id") or "").strip() or f"btw_call_{step_idx}_{secrets.token_hex(3)}"
                    if raw_id in used_tc_ids:
                        raw_id = f"{raw_id}_{secrets.token_hex(3)}"
                    used_tc_ids.add(raw_id)
                    tc_copy["id"] = raw_id
                    deduped_calls.append(tc_copy)
                tool_calls = deduped_calls

                asst_rec: Dict[str, Any] = {"role": "assistant", "content": turn_content or None, "tool_calls": tool_calls}
                if turn_thinking:
                    cleaned_th = strip_degenerate_thinking_tags(turn_thinking)
                    if cleaned_th:
                        asst_rec["thinking"] = cleaned_th
                if res.get("thinking_blocks"):
                    asst_rec["thinking_blocks"] = res["thinking_blocks"]
                loop_messages.append(asst_rec)

                step_tool_thinking = turn_thinking
                halted_by_loop_guard = False
                step_had_guard_or_loop_block = False
                step_had_ok_tool = False
                pending_side_vision: List[Tuple[Dict[str, Any], str]] = []

                for tc_idx, tc in enumerate(tool_calls):
                    if eff_stop_ev.is_set():
                        return _make_aborted_result()

                    call_id = str(tc.get("id") or f"btw_call_{step_idx}_{tc_idx + 1}")
                    fn = tc.get("function") or {}
                    fn_name = str(fn.get("name") or "").strip()
                    raw_args = fn.get("arguments") or "{}"

                    parse_err = ""
                    try:
                        parsed_args = json.loads(raw_args) if isinstance(raw_args, str) else dict(raw_args)
                        if not isinstance(parsed_args, dict):
                            parsed_args = {}
                    except Exception as pe:
                        parsed_args = {}
                        parse_err = f"工具参数 JSON 解析失败: {pe}"

                    safe_args = _redact_tool_args_for_event(fn_name, parsed_args)
                    ts_tool = time.strftime("%H:%M:%S")
                    cur_tool_thinking = ""
                    if step_tool_thinking and tc_idx == 0:
                        cur_tool_thinking = step_tool_thinking
                        step_tool_thinking = ""

                    start_ev: Dict[str, Any] = {
                        "type": "tool_start",
                        "id": item_id,
                        "call_id": call_id,
                        "name": fn_name,
                        "args": safe_args,
                        "step": step_idx,
                        "ts": ts_tool,
                    }
                    if cur_tool_thinking:
                        start_ev["thinking"] = cur_tool_thinking
                    _push(start_ev)

                    t_tool = time.perf_counter()
                    sig_salt = _code_salt(fn_name, parsed_args)
                    try:
                        call_sig = hashlib.sha256(
                            f"{fn_name}:{json.dumps(parsed_args, sort_keys=True, ensure_ascii=False)}|{sig_salt}".encode(
                                "utf-8", errors="replace"
                            )
                        ).hexdigest()
                    except Exception:
                        call_sig = f"{fn_name}:{repr(parsed_args)[:500]}|{sig_salt}"
                    prev_same_fails = failed_call_streaks.get(call_sig, 0)

                    if parse_err:
                        tool_res: Dict[str, Any] = {"ok": False, "error": parse_err}
                    elif fn_name == "update_plan":
                        tool_res = {
                            "ok": False,
                            "blocked_by_side_policy": True,
                            "error": "旁路提问模式下禁止修改主会话执行计划（update_plan）",
                        }
                    elif fn_name not in allowed_tools:
                        tool_res = {
                            "ok": False,
                            "blocked_by_side_policy": True,
                            "error": f"工具 {fn_name} 未在旁路提问模式中启用",
                        }
                    elif prev_same_fails >= 2:
                        tool_res = {
                            "ok": False,
                            "loop_blocked": True,
                            "error": (
                                f"【防死循环熔断】工具 {fn_name} 使用完全相同的参数已连续失败 {prev_same_fails} 次，"
                                "旁路已拦截重复空转。请换用其他参数/工具或直接给出结论。"
                            ),
                        }
                    else:
                        guard_policy, matched_rule = self._evaluate_guard_detail(fn_name, parsed_args)
                        rule_name = str(matched_rule.get("name") or matched_rule.get("id") or "") if matched_rule else ""
                        if guard_policy == "deny":
                            tool_res = {
                                "ok": False,
                                "blocked_by_guard": True,
                                "rule": rule_name,
                                "error": f"被安全拦截规则「{rule_name}」拒绝执行",
                            }
                        elif guard_policy == "ask":
                            tool_res = {
                                "ok": False,
                                "blocked_by_guard": True,
                                "requires_approval": True,
                                "rule": rule_name,
                                "error": f"工具 {fn_name} 命中人工审批规则「{rule_name}」，旁路模式不支持挂起审批，已拦截",
                            }
                        else:
                            prev_side_ad = getattr(_TOOL_EXEC_CTX, "allow_delete", False)
                            _TOOL_EXEC_CTX.allow_delete = False
                            try:
                                tool_res = _execute_tool_call_guarded(
                                    fn_name,
                                    parsed_args,
                                    side_proxy,  # type: ignore[arg-type]
                                    stop_ev=eff_stop_ev,
                                )
                            except Exception as te:
                                tool_res = {"ok": False, "error": f"工具执行异常: {te}"}
                            finally:
                                _TOOL_EXEC_CTX.allow_delete = prev_side_ad

                    dur_ms = round((time.perf_counter() - t_tool) * 1000.0, 1)
                    if eff_stop_ev.is_set():
                        return _make_aborted_result()

                    t_ok = bool(tool_res.get("ok", True))
                    if isinstance(tool_res, dict) and "_vision_attach" in tool_res:
                        vis_att = tool_res.pop("_vision_attach", None)
                        if t_ok and isinstance(vis_att, dict):
                            pending_side_vision.append((vis_att, str(tool_res.get("question") or "")))
                    if t_ok:
                        failed_call_streaks.pop(call_sig, None)
                        step_had_ok_tool = True
                    else:
                        failed_call_streaks[call_sig] = prev_same_fails + 1
                        if (
                            tool_res.get("loop_blocked")
                            or tool_res.get("blocked_by_guard")
                            or tool_res.get("blocked_by_side_policy")
                        ):
                            step_had_guard_or_loop_block = True

                    ui_res = _compact_tool_result_for_ui(tool_res)
                    tool_rec: Dict[str, Any] = {
                        "id": call_id,
                        "call_id": call_id,
                        "name": fn_name,
                        "args": safe_args,
                        "ok": t_ok,
                        "status": "done" if t_ok else "failed",
                        "duration_ms": dur_ms,
                        "result": ui_res,
                        "output": json.dumps(ui_res, ensure_ascii=False)[:12000],
                        "ts": ts_tool,
                    }
                    if cur_tool_thinking:
                        tool_rec["thinking"] = cur_tool_thinking
                    executed_tools.append(tool_rec)

                    end_ev: Dict[str, Any] = {
                        "type": "tool_end",
                        "id": item_id,
                        "call_id": call_id,
                        "name": fn_name,
                        "ok": t_ok,
                        "duration_ms": dur_ms,
                        "result": ui_res,
                        "output": tool_rec["output"],
                        "step": step_idx,
                    }
                    if cur_tool_thinking:
                        end_ev["thinking"] = cur_tool_thinking
                    _push(end_ev)

                    tool_text = json.dumps(tool_res, ensure_ascii=False)
                    if len(tool_text) > 12_000:
                        tool_text = tool_text[:12_000] + " ... [truncated]"
                    loop_messages.append({
                        "role": "tool",
                        "tool_call_id": call_id,
                        "name": fn_name,
                        "content": tool_text,
                    })

                if pending_side_vision and not eff_stop_ev.is_set():
                    vis_imgs = [att for att, _ in pending_side_vision][:_MAX_IMAGES_PER_MESSAGE]
                    vis_names = ", ".join(str(it.get("path") or it.get("name") or "image") for it in vis_imgs)
                    vis_qs = [q for _, q in pending_side_vision if q]
                    vis_prompt = f"{_VISION_SYNTHETIC_PREFIX} 以下是你刚请求查看的图片（{vis_names}），请直接观察图像内容继续分析。"
                    if vis_qs:
                        vis_prompt += "\n关注问题：" + "；".join(vis_qs)
                    loop_messages.append({
                        "role": "user",
                        "content": vis_prompt,
                        "images": vis_imgs,
                        "_vision_synthetic": True,
                    })

                if step_had_guard_or_loop_block:
                    consecutive_loop_guard_hits += 1
                elif step_had_ok_tool:
                    consecutive_loop_guard_hits = 0

                if consecutive_loop_guard_hits >= 3:
                    halted_by_loop_guard = True

                if halted_by_loop_guard:
                    halt_ans = "检测到旁路工具调用连续多次触发防死循环熔断或安全拦截，已自动暂停并汇总当前已获取的信息。"
                    answer_parts.append(halt_ans)
                    _push({"type": "delta", "delta": ("\n\n" if has_emitted_text else "") + halt_ans})
                    has_emitted_text = True
                    break

            # Graceful wrap-up if explicit max_steps > 0 was reached without a final tool-less answer
            if reached_step_limit and not eff_stop_ev.is_set():
                wrap_msgs = _repair_dangling_tool_calls(loop_messages) + [{
                    "role": "user",
                    "content": f"已达到旁路单轮最大步数上限（{eff_max_steps} 步），当前已关闭工具调用。请基于已有查证结果直接用简洁中文回答用户问题。",
                }]
                wrap_msgs_hydrated = _hydrate_messages_for_llm(sess.id, wrap_msgs)
                try:
                    wrap_res = _invoke_side_llm(wrap_msgs_hydrated, [])
                    if eff_stop_ev.is_set() or wrap_res.get("aborted"):
                        return _make_aborted_result()
                    if wrap_res.get("ok") is not False:
                        wu = wrap_res.get("usage") or {}
                        total_in += max(0, int(wrap_res.get("input_tokens") or wu.get("prompt_tokens") or 0))
                        total_out += max(0, int(wrap_res.get("output_tokens") or wu.get("completion_tokens") or 0))
                        total_cr += max(0, int(wrap_res.get("cache_read_tokens") or wu.get("cache_read_tokens") or 0))
                        if wrap_res.get("model"):
                            last_model = str(wrap_res["model"])
                        w_txt = str(wrap_res.get("content") or "").strip()
                        if w_txt:
                            answer_parts.append(w_txt)
                        if wrap_res.get("thinking"):
                            final_thinking = str(wrap_res["thinking"]).strip()
                except Exception:
                    pass

            ms = round((time.perf_counter() - t0) * 1000.0, 1)
            merged_answer = "\n\n".join(p for p in answer_parts if p).strip()
            final_res: Dict[str, Any] = {
                "content": merged_answer,
                "thinking": final_thinking,
                "model": last_model,
                "input_tokens": total_in,
                "output_tokens": total_out,
                "cache_read_tokens": total_cr,
                "tok_s": last_tok_s,
                "ttft_ms": first_ttft_ms if first_ttft_ms is not None else ms,
                "latency_ms": ms,
            }
            item = self._finalize_side_question_item(
                sess,
                q_text,
                final_res,
                ms,
                item_id=item_id,
                tools=executed_tools or None,
                steps=max(1, step_idx),
                images=image_refs or None,
                files=file_metas or None,
                clear_gen=clear_gen,
            )
            if item is None:
                return {"ok": False, "aborted": True, "cleared": True, "item": None}
            _push({
                "type": "done",
                "ok": True,
                "item": item,
                "answer": item["answer"],
                "model": item["model"],
                "latency_ms": item["latency_ms"],
            })
            return {"ok": True, "item": item}
        finally:
            side_proxy.kill_active_process()
            if not queued_id:
                self._finish_side(sess, eff_stop_ev)

    # ---------------------- Message Dispatch & Main Loop ----------------------

    def send_message(
        self,
        session_id: str,
        message: str = "",
        target_url: str = "",
        *,
        llm_profile_id: Optional[str] = None,
        llm_model: Optional[str] = None,
        llm_reasoning_effort: Optional[str] = None,
        mode: str = "steer",
        goal_mode: bool = False,
        images: Optional[List[Any]] = None,
    ) -> Dict[str, Any]:
        sess = self.get_session(session_id)
        if sess is None:
            raise KeyError(f"会话不存在: {session_id}")

        user_text = str(message or "").strip()
        image_refs = _normalize_session_image_refs(session_id, images, user_text)
        if not user_text and not image_refs:
            raise ValueError("发送消息不能为空")

        is_goal = bool(goal_mode)
        if user_text.lower().startswith("/goal "):
            is_goal = True
            user_text = user_text[6:].strip()
            if not user_text and not image_refs:
                raise ValueError("/goal 指令不能为空")

        clean_url = str(target_url or "").strip()
        prompt_for_llm = user_text or "请查看并分析附带的图片。"
        if clean_url and clean_url not in prompt_for_llm:
            prompt_for_llm = f"目标 URL: {clean_url}\n指令: {prompt_for_llm}"
        if is_goal:
            prompt_for_llm = (
                f"【/goal 目标直通模式】请自主制定计划、探测站点、编写/修补适配器并调用 run_adapter_once 实测直到达成目标。\n"
                f"{prompt_for_llm}\n"
                "完成并实测验证后请在回复末尾输出 [GOAL_DONE]；若遇到必须人工处理的硬阻塞请输出 [GOAL_BLOCKED: 原因]。"
            )

        if llm_profile_id is not None or llm_model is not None or llm_reasoning_effort is not None:
            from core.llm_context import normalize_session_reasoning_effort

            with sess._lock:
                if llm_profile_id is not None:
                    rp = str(llm_profile_id or "").strip()
                    if rp == "__follow_global__":
                        sess.llm_profile_id = ""
                    elif rp:
                        sess.llm_profile_id = rp
                if llm_model is not None:
                    rm = str(llm_model or "").strip()
                    if rm == "__follow_profile__":
                        sess.llm_model = ""
                    elif rm:
                        sess.llm_model = rm
                if llm_reasoning_effort is not None:
                    sess.llm_reasoning_effort = normalize_session_reasoning_effort(llm_reasoning_effort)

        turn_stop_ev: Optional[threading.Event] = None
        steered = False
        queued = False
        queue_snap: List[Dict[str, Any]] = []
        eff_mode = str(mode or "steer").strip().lower()

        with self._lock:
            if sess.status in ("running", "waiting_approval"):
                if eff_mode == "queue":
                    q_item: Dict[str, Any] = {
                        "id": f"q_{secrets.token_hex(4)}",
                        "content": user_text,
                        "target_url": clean_url,
                        "llm_profile_id": str(llm_profile_id or ""),
                        "llm_model": str(llm_model or ""),
                        "goal_mode": is_goal,
                        "ts": time.strftime("%H:%M:%S"),
                    }
                    if image_refs:
                        q_item["images"] = [dict(r) for r in image_refs]
                    with sess._lock:
                        sess.queued_messages.append(q_item)
                        queue_snap = [dict(x) for x in sess.queued_messages]
                    queued = True
                else:
                    # Mid-run non-destructive steering for the currently active session
                    sess.enqueue_steer(prompt_for_llm, images=image_refs or None)
                    steered = True
            else:
                if session_id in self._compacting_sessions:
                    raise RuntimeError("当前会话正在压缩上下文，请稍候片刻")
                for existing in self._sessions.values():
                    if existing.status in ("running", "waiting_approval"):
                        raise RuntimeError(f"单线程模式已有运行中的 AI 会话: {existing.title} ({existing.id})")
                if self._external_busy_check is not None:
                    ext_reason = self._external_busy_check()
                    if ext_reason:
                        raise RuntimeError(ext_reason)
                turn_stop_ev = threading.Event()
                with sess._lock:
                    sess._stop_event = turn_stop_ev
                    sess.status = "running"
                    sess.last_error = ""
                    sess._active_tool_name = None
                    sess._active_tool_started_at = None
                    if is_goal:
                        sess.goal_state = {
                            "active": True,
                            "objective": (user_text or "图片目标分析")[:240],
                            "nudges": 0,
                            "consecutive_nudges": 0,
                            "max_steps": _GOAL_DEFAULT_MAX_STEPS,
                            "status": "running",
                            "blocked_reason": "",
                        }
                    else:
                        sess.goal_state = None
                    if clean_url:
                        sess.target_url = clean_url
                        if sess.title.startswith("AI 会话"):
                            host = (urlparse(sess.target_url).hostname or "").replace("www.", "")
                            if host:
                                sess.title = f"{host} AI 直跑"
                sess.drain_steers()

        if queued:
            sess.emit("queue_updated", queued_messages=queue_snap)
            sess.persist()
            return {"ok": True, "steered": False, "queued": True, "queued_messages": queue_snap, "session": sess.to_detail()}

        user_ev_extra: Dict[str, Any] = {}
        if image_refs:
            user_ev_extra["images"] = [dict(r) for r in image_refs]

        if steered:
            sess.emit("user_msg", id=f"m_u_{secrets.token_hex(4)}", content=user_text, target_url=clean_url, steered=True, **user_ev_extra)
            sess.persist()
            return {"ok": True, "steered": True, "queued": False, "session": sess.to_detail()}

        user_msg_rec: Dict[str, Any] = {"role": "user", "content": prompt_for_llm}
        if image_refs:
            user_msg_rec["images"] = [dict(r) for r in image_refs]
        with sess._lock:
            sess.messages = _repair_dangling_tool_calls(sess.messages)
            sess.messages.append(user_msg_rec)
            gs_snap = dict(sess.goal_state) if sess.goal_state else None
        sess.emit("user_msg", id=f"m_u_{secrets.token_hex(4)}", content=user_text, target_url=clean_url, goal=is_goal, **user_ev_extra)
        if gs_snap:
            sess.emit("goal_state", goal_state=gs_snap)
        sess.emit("status", status="running", error="")
        sess.persist()
        self._broadcast_overview("status", sess.id)

        assert turn_stop_ev is not None
        threading.Thread(target=self._run_turn, args=(sess, turn_stop_ev), daemon=True).start()
        return {"ok": True, "steered": False, "queued": False, "session": self._enrich_summary_with_live(sess.to_detail())}

    def _accumulate_usage(self, sess: AgentSession, resp: Dict[str, Any]) -> Dict[str, Any]:
        u = resp.get("usage") or {}
        p_tok = max(0, int(resp.get("input_tokens") or u.get("prompt_tokens") or u.get("input_tokens") or 0))
        c_tok = max(0, int(resp.get("output_tokens") or u.get("completion_tokens") or u.get("output_tokens") or 0))
        t_tok = max(p_tok + c_tok, int(u.get("total_tokens") or 0))
        cr_tok = max(0, int(resp.get("cache_read_tokens") or u.get("cache_read_tokens") or 0))
        if p_tok > 0 and cr_tok > p_tok:
            cr_tok = p_tok
        cw_tok = max(0, int(resp.get("cache_write_tokens") or u.get("cache_write_tokens") or 0))
        tok_s = round(max(0.0, float(resp.get("tok_s") or 0.0)), 1)
        ttft_ms = round(max(0.0, float(resp.get("ttft_ms") or 0.0)), 1)
        latency_ms = round(max(0.0, float(resp.get("latency_ms") or 0.0)), 1)
        model_used = str(resp.get("model") or "")

        with sess._lock:
            sess.usage["prompt_tokens"] += p_tok
            sess.usage["completion_tokens"] += c_tok
            sess.usage["total_tokens"] += t_tok
            sess.cache_read_tokens += cr_tok
            sess.cache_write_tokens += cw_tok
            if p_tok > 0:
                sess.context_tokens = p_tok
            if tok_s > 0:
                sess.last_tok_s = tok_s
            if ttft_ms > 0:
                sess.last_ttft_ms = ttft_ms
            if model_used:
                sess.model = model_used
            session_usage = {
                **dict(sess.usage),
                "cache_read_tokens": sess.cache_read_tokens,
                "cache_write_tokens": sess.cache_write_tokens,
                "context_tokens": sess.context_tokens,
                "last_tok_s": sess.last_tok_s,
                "last_ttft_ms": sess.last_ttft_ms,
            }
            tot_in = sess.usage["prompt_tokens"]
            tot_out = sess.usage["completion_tokens"]
            tot_cr = sess.cache_read_tokens
            tot_cw = sess.cache_write_tokens
            cur_ctx = sess.context_tokens
            mod_now = sess.model

        turn_hit_pct = min(100, max(0, round(cr_tok / p_tok * 100))) if p_tok > 0 else 0
        sess_hit_pct = min(100, max(0, round(tot_cr / tot_in * 100))) if tot_in > 0 else 0

        sess.emit(
            "usage",
            prompt_tokens=p_tok,
            completion_tokens=c_tok,
            total_tokens=t_tok,
            session_usage=session_usage,
            input_tokens=tot_in,
            output_tokens=tot_out,
            cache_read_tokens=tot_cr,
            cache_write_tokens=tot_cw,
            cache_hit_pct=sess_hit_pct,
            context_tokens=cur_ctx,
            turn_input_tokens=p_tok,
            turn_output_tokens=c_tok,
            turn_cache_read_tokens=cr_tok,
            turn_cache_write_tokens=cw_tok,
            turn_cache_hit_pct=turn_hit_pct,
            tok_s=tok_s,
            ttft_ms=ttft_ms,
            latency_ms=latency_ms,
            model=mod_now,
        )
        return {
            "model": mod_now,
            "input_tokens": p_tok,
            "output_tokens": c_tok,
            "cache_read_tokens": cr_tok,
            "cache_write_tokens": cw_tok,
            "cache_hit_pct": turn_hit_pct,
            "tok_s": tok_s,
            "ttft_ms": ttft_ms,
            "latency_ms": latency_ms,
        }

    def _inject_steers(self, sess: AgentSession) -> int:
        steers = sess.drain_steer_items()
        if not steers:
            return 0
        texts = [str(it.get("content") or "").strip() for it in steers if str(it.get("content") or "").strip()]
        imgs: List[Dict[str, Any]] = []
        for it in steers:
            for im in it.get("images") or []:
                if isinstance(im, dict):
                    imgs.append(dict(im))
        combined = "\n\n".join(texts) or ("请查看并分析附带的图片。" if imgs else "")
        steer_rec: Dict[str, Any] = {
            "role": "user",
            "content": f"[用户运行中实时纠偏]\n{combined}",
        }
        if imgs:
            steer_rec["images"] = imgs[:_MAX_IMAGES_PER_MESSAGE]
        with sess._lock:
            sess.messages.append(steer_rec)
        return len(steers)

    def _finalize_goal_state(self, sess: AgentSession, status: str, blocked_reason: str = "") -> None:
        snap: Optional[Dict[str, Any]] = None
        with sess._lock:
            if sess.goal_state and sess.goal_state.get("active"):
                sess.goal_state["active"] = False
                sess.goal_state["status"] = status
                if blocked_reason:
                    sess.goal_state["blocked_reason"] = blocked_reason[:240]
                snap = dict(sess.goal_state)
        if snap is not None:
            sess.emit("goal_state", goal_state=snap)

    def _finish_turn_status(
        self,
        sess: AgentSession,
        stop_ev: threading.Event,
        status: str,
        error: str = "",
        *,
        drain_followup: bool = False,
    ) -> bool:
        """Atomically transition status ONLY if this turn still owns the session."""
        with self._lock:
            with sess._lock:
                if stop_ev.is_set() or sess._stop_event is not stop_ev:
                    return False
        # Persist complete message history to disk BEFORE flipping status so readers
        # observing `sess.status == "done"` never read a stale pre-final snapshot.
        self._maybe_auto_update_title(sess, status_override=status, error_override=str(error or ""), persist=False)
        sess.persist(status_override=status, error_override=str(error or ""))

        next_q: Optional[Dict[str, Any]] = None
        q_snap: List[Dict[str, Any]] = []
        with self._lock:
            with sess._lock:
                if stop_ev.is_set() or sess._stop_event is not stop_ev:
                    return False
                sess.status = status
                sess.last_error = str(error or "")
                sess._active_tool_name = None
                sess._active_tool_started_at = None
                if drain_followup and status == "done" and sess.queued_messages:
                    next_q = sess.queued_messages.pop(0)
                    q_snap = [dict(x) for x in sess.queued_messages]
        self._set_live_activity(sess.id, clear_tool=True, clear_approval=True)
        sess.emit("status", status=status, error=error)
        if next_q is not None:
            sess.emit("queue_updated", queued_messages=q_snap)
        sess.persist()
        self._broadcast_overview("status", sess.id)
        if next_q is not None:
            try:
                self.send_message(
                    sess.id,
                    str(next_q.get("content") or ""),
                    target_url=str(next_q.get("target_url") or ""),
                    llm_profile_id=str(next_q.get("llm_profile_id") or "") or None,
                    llm_model=str(next_q.get("llm_model") or "") or None,
                    mode="steer",
                    goal_mode=bool(next_q.get("goal_mode")),
                    images=next_q.get("images") if isinstance(next_q.get("images"), list) else None,
                )
            except Exception:
                sess.close_streams()
            return True
        sess.close_streams()
        return True

    @staticmethod
    def _build_effective_system_prompt(eff_cfg: Optional[Dict[str, Any]] = None) -> str:
        cfg = eff_cfg if isinstance(eff_cfg, dict) else {}
        base = str(cfg.get("system_prompt") or AGENT_SYSTEM_PROMPT)
        if "输出与思考卫生纪律" not in base:
            base = base.rstrip() + _STREAM_LOOP_HYGIENE_PROMPT
        if "执行授权与确认纪律" not in base:
            base = base.rstrip() + _EXECUTION_DISCIPLINE_DIRECTIVE
        raw_enabled = cfg.get("enabled_tools")
        has_vault_tool = (
            raw_enabled is None
            or any(
                t in set(raw_enabled)
                for t in ("vault_list", "vault_pick_link", "vault_get_item", "vault_call_service", "vault_ingest")
            )
        )
        if "可复用素材库调用约定" not in base and has_vault_tool:
            base = base.rstrip() + _VAULT_USAGE_DIRECTIVE
        skills_block = _render_enabled_skills_prompt(cfg.get("enabled_skills") or [])
        if skills_block:
            return f"{base.rstrip()}\n\n{skills_block}"
        return base

    def _run_turn(self, sess: AgentSession, stop_ev: threading.Event) -> None:
        empty_nudges = 0
        max_tokens_override: Optional[int] = None
        max_tokens_escalated = False
        max_tokens_recovery_count = 0
        last_compact_step = -999
        failed_call_streaks: Dict[str, int] = {}
        consecutive_loop_guard_hits = 0
        emitted_notice_ids: set[str] = set()
        loop_retry_ts: List[float] = []
        revive_retry_ts: List[float] = []
        transient_nudge_msg: Optional[Dict[str, Any]] = None

        def _record_llm_notice(raw_ev: Dict[str, Any]) -> None:
            if not isinstance(raw_ev, dict) or stop_ev.is_set():
                return
            title_txt = str(raw_ev.get("title") or raw_ev.get("content") or "").strip()
            if not title_txt:
                return
            nid = str(raw_ev.get("id") or "").strip() or f"llm_{secrets.token_hex(4)}"
            if nid in emitted_notice_ids:
                return
            emitted_notice_ids.add(nid)
            lvl = str(raw_ev.get("level") or "warn").strip().lower()
            if lvl not in ("error", "warn", "info"):
                lvl = "warn"
            notice_msg: Dict[str, Any] = {
                "id": nid,
                "role": "llm_notice",
                "kind": str(raw_ev.get("kind") or "notice")[:48],
                "level": lvl,
                "title": title_txt[:160],
                "content": title_txt[:160],
                "ts": str(raw_ev.get("ts") or time.strftime("%H:%M:%S")),
            }
            detail_txt = str(raw_ev.get("detail") or "").strip()
            if detail_txt:
                notice_msg["detail"] = detail_txt[:240]
            pname = str(raw_ev.get("profile_name") or "").strip()
            if pname:
                notice_msg["profile_name"] = pname[:80]
            mname = str(raw_ev.get("model") or "").strip()
            if mname:
                notice_msg["model"] = mname[:120]
            sc = raw_ev.get("status_code")
            if isinstance(sc, int) and not isinstance(sc, bool) and sc > 0:
                notice_msg["status_code"] = sc
            sess.emit("llm_notice", item=notice_msg)
            sess.persist()

        try:
            eff_cfg = load_agent_config()
            saved_cfg = _load_saved_agent_config_if_exists()
            raw_ms = eff_cfg.get("max_steps")
            try:
                base_max_steps = MAX_STEPS_PER_TURN if raw_ms is None else max(0, min(1000, int(raw_ms)))
            except (TypeError, ValueError):
                base_max_steps = MAX_STEPS_PER_TURN
            with sess._lock:
                goal_init = dict(sess.goal_state) if (sess.goal_state and sess.goal_state.get("active")) else None
            try:
                goal_steps = int((goal_init or {}).get("max_steps") or _GOAL_DEFAULT_MAX_STEPS)
            except (TypeError, ValueError):
                goal_steps = _GOAL_DEFAULT_MAX_STEPS
            if goal_init:
                max_steps = 0 if base_max_steps <= 0 else max(base_max_steps, goal_steps)
            else:
                max_steps = base_max_steps
            eff_system_prompt = self._build_effective_system_prompt(eff_cfg)
            allowed_tools = set(eff_cfg.get("enabled_tools") or [t["function"]["name"] for t in TOOL_SCHEMAS])
            eff_tools = [t for t in TOOL_SCHEMAS if t["function"]["name"] in allowed_tools]
            default_cfg_pid = str((saved_cfg or eff_cfg).get("llm_profile_id") or "").strip()

            self._maybe_auto_update_title(sess, status_override="running")
            step = 0
            while max_steps <= 0 or step < max_steps:
                if stop_ev.is_set():
                    self._finalize_goal_state(sess, "stopped")
                    return

                self._inject_steers(sess)

                with sess._lock:
                    # Keep the message prefix strictly append-only across turns so LLM KV
                    # prompt caching hits 95%+ (85% context-window auto-compaction trims cleanly).
                    # Only if compaction repeatedly fails and raw length hits the hard failsafe
                    # cap, drop a coarse chunk in-place once instead of shifting every step.
                    if len(sess.messages) > _HISTORY_HARD_CAP_MESSAGES:
                        sess.messages = _slice_messages_safely(sess.messages, _HISTORY_HARD_CAP_TARGET)
                    history_snapshot = _repair_dangling_tool_calls(list(sess.messages))
                    prof_id = sess.llm_profile_id
                    mod_ov = sess.llm_model
                    effort_ov = sess.llm_reasoning_effort
                    rec_ctx = sess.context_tokens
                    cur_model = sess.model

                runtime_ov = self._resolve_runtime_override(prof_id, mod_ov, default_cfg_pid, effort_ov)

                # Automatic context compaction when approaching 85% of context window (cooldown >= 4 steps)
                if (step - last_compact_step) >= _AUTO_COMPACT_COOLDOWN_STEPS and len(history_snapshot) >= 6:
                    ctx_win = llm_profiles.resolve_context_window(prof_id or default_cfg_pid, mod_ov or cur_model)
                    cur_ctx = max(rec_ctx, _estimate_history_tokens(history_snapshot, eff_system_prompt))
                    if cur_ctx > int(ctx_win * _AUTO_COMPACT_CONTEXT_RATIO):
                        try:
                            cmp_res = self._execute_compaction_summary(
                                history=history_snapshot,
                                sys_prompt=eff_system_prompt,
                                runtime_ov=runtime_ov,
                                keep_recent_tokens=_DEFAULT_KEEP_RECENT_TOKENS,
                                force=True,
                                recorded_context_tokens=cur_ctx,
                                stop_ev=stop_ev,
                                session_id=sess.id,
                            )
                            if stop_ev.is_set() or cmp_res.get("aborted"):
                                return
                            last_compact_step = step
                            if cmp_res.get("ok") and cmp_res.get("compacted"):
                                comp_item = {
                                    "id": f"cmp_{secrets.token_hex(4)}",
                                    "role": "compaction",
                                    "content": cmp_res["summary"],
                                    "tokens_before": cmp_res["tokens_before"],
                                    "tokens_after": cmp_res["tokens_after"],
                                    "dropped_messages": cmp_res["dropped_messages"],
                                    "kept_messages": cmp_res["kept_messages"],
                                    "touched_sites": cmp_res["touched_sites"],
                                    "touched_files": cmp_res["touched_files"],
                                    "auto": True,
                                    "custom_instructions": "",
                                    "model": cmp_res.get("model") or cur_model,
                                    "ts": time.strftime("%H:%M:%S"),
                                }
                                with sess._lock:
                                    sess.messages = cmp_res["new_history"]
                                    sess.context_tokens = int(cmp_res["tokens_after"])
                                    sess.usage["prompt_tokens"] += int(cmp_res.get("input_tokens") or 0)
                                    sess.usage["completion_tokens"] += int(cmp_res.get("output_tokens") or 0)
                                    sess.usage["total_tokens"] = sess.usage["prompt_tokens"] + sess.usage["completion_tokens"]
                                    history_snapshot = list(sess.messages)
                                    in_tot = sess.usage["prompt_tokens"]
                                    out_tot = sess.usage["completion_tokens"]
                                    cr_tot = sess.cache_read_tokens
                                    cw_tot = sess.cache_write_tokens
                                sess.emit("compaction", item=comp_item)
                                sess.emit(
                                    "usage",
                                    prompt_tokens=in_tot,
                                    completion_tokens=out_tot,
                                    total_tokens=in_tot + out_tot,
                                    session_usage={
                                        "prompt_tokens": in_tot,
                                        "completion_tokens": out_tot,
                                        "total_tokens": in_tot + out_tot,
                                    },
                                    input_tokens=in_tot,
                                    output_tokens=out_tot,
                                    cache_read_tokens=cr_tot,
                                    cache_write_tokens=cw_tot,
                                    context_tokens=int(cmp_res["tokens_after"]),
                                    model=cur_model,
                                )
                                sess.persist()
                        except Exception:
                            last_compact_step = step

                call_messages = (
                    list(history_snapshot) + [transient_nudge_msg]
                    if transient_nudge_msg is not None
                    else history_snapshot
                )
                call_messages_hydrated = _hydrate_messages_for_llm(sess.id, call_messages)
                vision_noticed_in_step = False

                def _step_llm_notice(ev: Dict[str, Any]) -> None:
                    nonlocal vision_noticed_in_step
                    if isinstance(ev, dict) and str(ev.get("kind") or "") == "vision_fallback":
                        vision_noticed_in_step = True
                    _record_llm_notice(ev)

                resp = self._call_llm_for_turn(
                    sess,
                    messages=call_messages_hydrated,
                    tools=eff_tools,
                    system_prompt=eff_system_prompt,
                    runtime_ov=runtime_ov,
                    stop_ev=stop_ev,
                    max_tokens_override=max_tokens_override,
                    on_llm_notice=_step_llm_notice,
                )

                if stop_ev.is_set() or resp.get("aborted"):
                    self._finalize_goal_state(sess, "stopped")
                    return

                if resp.get("vision_fallback") and not vision_noticed_in_step:
                    _record_llm_notice({
                        "kind": "vision_fallback",
                        "level": "warn",
                        "title": "当前模型不支持直接识图，已自动降级为纯文本重试",
                        "detail": "附带图片已转为纯文本占位说明，如需识图请切换多模态模型",
                        "model": str(resp.get("model") or cur_model or ""),
                    })

                # 护航 A：流式退化循环熔断 -> 秒级非持久清屏、绝不污染历史，5 分钟最多 3 次纠偏重试并保活 /goal
                if resp.get("ok") is False and resp.get("loop_aborted"):
                    for _nev in (resp.get("llm_events") or []):
                        _record_llm_notice(_nev)
                    sess.emit_delta("stream_reset", reason="loop_guard")
                    now_m = time.monotonic()
                    loop_retry_ts = [t for t in loop_retry_ts if (now_m - t) <= _STREAM_LOOP_RETRY_WINDOW_S]
                    loop_detail = str(resp.get("loop_detail") or resp.get("error") or "重复输出异常")
                    if len(loop_retry_ts) < _STREAM_LOOP_RETRY_MAX and not stop_ev.is_set():
                        loop_retry_ts.append(now_m)
                        _record_llm_notice({
                            "kind": "stream_loop_guard",
                            "level": "warn",
                            "title": f"检测到重复思考/刷屏已熔断，自动纠偏重试 ({len(loop_retry_ts)}/{_STREAM_LOOP_RETRY_MAX})",
                            "detail": loop_detail,
                            "profile_name": str(resp.get("profile_name") or ""),
                            "model": str(resp.get("model") or cur_model or ""),
                        })
                        transient_nudge_msg = {
                            "role": "user",
                            "content": (
                                "【系统自动纠偏】上一轮输出因重复打转或内部标签泄露已被熔断且未写入历史。"
                                "请精简思考，严禁输出任何 </invoke>、</parameter>、</tool_call>、</think> 等内部标签，"
                                "直接调用真实工具或直接给出清晰结论。"
                            ),
                        }
                        continue

                    err = f"模型连续 {len(loop_retry_ts)} 次触发流式防循环熔断：{loop_detail}"
                    self._finalize_goal_state(sess, "blocked", blocked_reason=err)
                    abort_msg = f"模型调用已中止：{err}。建议执行一次「压缩上下文 (/compact)」或切换模型后重试。"
                    sess.emit("assistant_msg", id=f"m_a_{secrets.token_hex(4)}", content=abort_msg)
                    self._finish_turn_status(sess, stop_ev, "error", error=err)
                    return

                # 护航 B：可恢复流式瞬断 -> 10 分钟最多 3 次退避自动复活 (3s -> 7s -> 15s)，严格排除人工停止与 4xx
                raw_mid_sc = resp.get("status_code")
                mid_status = raw_mid_sc if isinstance(raw_mid_sc, int) and not isinstance(raw_mid_sc, bool) else None
                mid_err_txt = str(resp.get("error") or "")
                has_fatal_marker = not is_retryable_stream_error(500, mid_err_txt)
                mid_retryable = (
                    bool(resp["retryable_mid_error"])
                    if "retryable_mid_error" in resp
                    else is_retryable_stream_error(mid_status, mid_err_txt)
                )
                if (
                    resp.get("ok") is False
                    and resp.get("stream_mid_error")
                    and mid_retryable
                    and not has_fatal_marker
                    and (mid_status is None or mid_status not in (400, 401, 402, 403, 404, 413, 422))
                    and not stop_ev.is_set()
                ):
                    now_m = time.monotonic()
                    revive_retry_ts = [t for t in revive_retry_ts if (now_m - t) <= _STREAM_REVIVE_WINDOW_S]
                    if len(revive_retry_ts) < _STREAM_REVIVE_MAX:
                        for _nev in (resp.get("llm_events") or []):
                            if isinstance(_nev, dict) and str(_nev.get("kind") or "") == "upstream_error":
                                continue
                            _record_llm_notice(_nev)
                        sess.emit_delta("stream_reset", reason="stream_revive")
                        attempt_idx = len(revive_retry_ts)
                        backoff_s = _STREAM_REVIVE_BACKOFFS_S[min(attempt_idx, len(_STREAM_REVIVE_BACKOFFS_S) - 1)]
                        revive_retry_ts.append(now_m)
                        _record_llm_notice({
                            "kind": "stream_revive",
                            "level": "warn",
                            "title": f"流式响应中途断开，{backoff_s:g}s 后自动复活重试 ({len(revive_retry_ts)}/{_STREAM_REVIVE_MAX})",
                            "detail": mid_err_txt,
                            "profile_name": str(resp.get("profile_name") or ""),
                            "model": str(resp.get("model") or cur_model or ""),
                            "status_code": mid_status,
                        })
                        if stop_ev.wait(backoff_s):
                            self._finalize_goal_state(sess, "stopped")
                            return
                        continue

                for _nev in (resp.get("llm_events") or []):
                    _record_llm_notice(_nev)

                if resp.get("ok") is False:
                    err = mid_err_txt or "LLM 调用失败"
                    self._finalize_goal_state(sess, "blocked", blocked_reason=err)
                    partial = str(resp.get("partial_content") or "").strip()
                    partial_th = str(resp.get("partial_thinking") or "").strip()
                    msg_text = f"{partial}\n\n模型调用失败：{err}" if partial else f"模型调用失败：{err}"
                    err_extra: Dict[str, Any] = {"id": f"m_a_{secrets.token_hex(4)}"}
                    if partial_th:
                        err_extra["thinking"] = partial_th
                    sess.emit("assistant_msg", content=msg_text, **err_extra)
                    self._finish_turn_status(sess, stop_ev, "error", error=err)
                    return

                transient_nudge_msg = None
                turn_metrics = self._accumulate_usage(sess, resp)

                content = str(resp.get("content") or "").strip()
                thinking = str(resp.get("thinking") or "").strip()
                tool_calls = resp.get("tool_calls") or []
                raw_fr = str(resp.get("stop_reason") or resp.get("finish_reason") or "").strip().lower()
                stop_reason = "max_tokens" if raw_fr in ("length", "max_tokens", "incomplete") else raw_fr
                truncated_tc = bool(resp.get("truncated_tool_calls"))
                eff_cap = int(resp.get("effective_max_tokens") or 0)

                # Resilience: max_tokens truncation auto-recovery (corrupted tool JSON or truncated text)
                if (truncated_tc or (stop_reason == "max_tokens" and (not tool_calls or truncated_tc))) and (
                    (not max_tokens_escalated) or (max_tokens_recovery_count < _MAX_OUTPUT_TOKENS_RECOVERY_LIMIT)
                ):
                    if content:
                        with sess._lock:
                            sess.messages.append({"role": "assistant", "content": content})
                        sess.emit("assistant_msg", content=content, thinking=thinking, metrics=turn_metrics, step=step + 1)
                    if not max_tokens_escalated:
                        max_tokens_escalated = True
                    else:
                        max_tokens_recovery_count += 1
                    max_tokens_override = _compute_next_max_tokens_override(eff_cap, max_tokens_override)
                    nudge_txt = (
                        f"上一轮输出因触发 max_tokens 上限被截断，系统已将输出上限自动抬升至 {max_tokens_override} tokens。"
                        "请勿道歉或复述，精简思考并直接继续输出或重新发出完整的工具调用。"
                    )
                    with sess._lock:
                        sess.messages.append({"role": "user", "content": nudge_txt})
                    sess.persist()
                    continue

                max_tokens_recovery_count = 0

                # Resilience #1: Thinking-Only Empty-Turn Nudge (max 2 nudges)
                if not content and not tool_calls:
                    if empty_nudges < MAX_EMPTY_NUDGES and (max_steps <= 0 or (step + 1) < max_steps):
                        empty_nudges += 1
                        with sess._lock:
                            sess.messages.append({
                                "role": "user",
                                "content": "你上一轮未输出可见回复且未调用工具。请直接调用所需工具推进任务，或给出清晰的中文结论。",
                            })
                        sess.persist()
                        continue
                    fallback_msg = (
                        "模型仅输出了思考过程但未给出最终正文回复，已结束本轮。可检查模型配置或调大 max_tokens 后重试。"
                        if thinking
                        else "模型连续返回空白回复，已结束本轮。可检查模型配置或调大 max_tokens 后重试。"
                    )
                    with sess._lock:
                        sess.messages.append({"role": "assistant", "content": fallback_msg})
                    sess.emit("assistant_msg", content=fallback_msg, thinking=thinking, metrics=turn_metrics, step=step + 1)
                    self._finalize_goal_state(sess, "limit_reached")
                    self._finish_turn_status(sess, stop_ev, "done", drain_followup=True)
                    return

                empty_nudges = 0
                step += 1
                with sess._lock:
                    sess.steps_count += 1

                assistant_record: Dict[str, Any] = {"role": "assistant", "content": content or None}
                if tool_calls:
                    tool_calls = _normalize_tool_calls_for_history(tool_calls)
                    assistant_record["tool_calls"] = _redact_tool_calls_for_history(tool_calls)
                    if thinking:
                        cleaned_thinking = strip_degenerate_thinking_tags(thinking)
                        if cleaned_thinking:
                            assistant_record["thinking"] = cleaned_thinking
                if resp.get("thinking_blocks"):
                    assistant_record["thinking_blocks"] = resp["thinking_blocks"]
                with sess._lock:
                    sess.messages.append(assistant_record)

                step_tool_thinking = ""
                if content:
                    msg_extra: Dict[str, Any] = {"id": f"m_a_{secrets.token_hex(4)}", "step": step, "metrics": turn_metrics}
                    if tool_calls:
                        msg_extra["has_tool_calls"] = True
                    if thinking:
                        msg_extra["thinking"] = thinking
                    sess.emit("assistant_msg", content=content, **msg_extra)
                elif thinking and tool_calls:
                    step_tool_thinking = thinking

                if not tool_calls:
                    # Check atomically whether a steer arrived while LLM was replying
                    with self._lock:
                        if stop_ev.is_set() or sess._stop_event is not stop_ev:
                            return
                        if sess.has_pending_steer() and (max_steps <= 0 or step < max_steps):
                            keep_going = True
                        else:
                            keep_going = False
                    if keep_going:
                        self._inject_steers(sess)
                        sess.persist()
                        continue

                    # /goal completion gate
                    with sess._lock:
                        gs_chk = dict(sess.goal_state) if (sess.goal_state and sess.goal_state.get("active")) else None
                        plan_snap = list(sess.plan)
                    if gs_chk is not None:
                        m_blk = _GOAL_BLOCKED_RE.search(content)
                        if m_blk:
                            self._finalize_goal_state(sess, "blocked", blocked_reason=(m_blk.group(1) or "硬阻塞").strip())
                        else:
                            unfinished = [st.get("title", "") for st in plan_snap if st.get("status") != "done"]
                            gaps: List[str] = []
                            if unfinished:
                                gaps.append(f"计划清单尚有 {len(unfinished)} 项未完成（{'、'.join(unfinished[:3])}）")
                            if not _GOAL_DONE_RE.search(content):
                                gaps.append("回复末尾未附带 [GOAL_DONE] 或 [GOAL_BLOCKED: 原因]")
                            if not gaps:
                                self._finalize_goal_state(sess, "achieved")
                            elif (
                                int(gs_chk.get("consecutive_nudges") or 0) < _GOAL_MAX_CONSECUTIVE_NUDGES
                                and int(gs_chk.get("nudges") or 0) < _GOAL_MAX_TOTAL_NUDGES
                                and (max_steps <= 0 or step < max_steps)
                            ):
                                with sess._lock:
                                    assert sess.goal_state is not None
                                    sess.goal_state["nudges"] = int(sess.goal_state.get("nudges") or 0) + 1
                                    sess.goal_state["consecutive_nudges"] = int(sess.goal_state.get("consecutive_nudges") or 0) + 1
                                    gs_upd = dict(sess.goal_state)
                                sess.emit("goal_state", goal_state=gs_upd)
                                gap_lines = "\n".join(f"- {g}" for g in gaps)
                                with sess._lock:
                                    sess.messages.append({
                                        "role": "user",
                                        "content": (
                                            f"【/goal 守门员督战（第 {gs_upd['nudges']} 次）】目标尚未收口：\n{gap_lines}\n"
                                            "请继续调用工具完成剩余步骤并实测验证；完成后在末尾输出 [GOAL_DONE]，遇到硬阻塞输出 [GOAL_BLOCKED: 原因]。"
                                        ),
                                    })
                                sess.persist()
                                continue
                            else:
                                self._finalize_goal_state(sess, "limit_reached")

                    self._finish_turn_status(sess, stop_ev, "done", drain_followup=True)
                    return

                # Reset /goal consecutive nudge counter when real tools run
                with sess._lock:
                    if sess.goal_state and sess.goal_state.get("active") and sess.goal_state.get("consecutive_nudges"):
                        sess.goal_state["consecutive_nudges"] = 0

                # Execute requested tool calls: DAG concurrent for safe read-only allowlist (max_workers=4),
                # strictly serial for write/exec/browser/approval tools; backfill sess.messages in original index order.
                pending_vision_attachments: List[Tuple[Dict[str, Any], str]] = []
                _TITLE_UPDATE_TOOLS = (
                    "probe_url", "analyze_har", "scaffold_site",
                    "write_adapter", "patch_adapter", "run_adapter_once", "verify_accounts",
                )

                def _compute_call_sig(t_name: str, t_args: Dict[str, Any]) -> str:
                    sig_salt = _code_salt(t_name, t_args)
                    try:
                        return hashlib.sha256(
                            f"{t_name}:{json.dumps(t_args, sort_keys=True, ensure_ascii=False)}|{sig_salt}".encode("utf-8", errors="replace")
                        ).hexdigest()
                    except Exception:
                        return f"{t_name}:{repr(t_args)[:500]}|{sig_salt}"

                def _wait_for_approval(t_name: str, r_name: str, safe_ev_args: Dict[str, Any]) -> Tuple[bool, bool, str]:
                    """Wait for human approval; returns (approved, stopped, reject_note)."""
                    app_id = f"app_{secrets.token_hex(8)}"
                    wait_ev = threading.Event()
                    app_rec = {
                        "id": app_id,
                        "approval_id": app_id,
                        "session_id": sess.id,
                        "tool": t_name,
                        "tool_name": t_name,
                        "rule_name": r_name,
                        "args": safe_ev_args,
                        "status": "pending",
                        "created_at": time.strftime("%H:%M:%S"),
                    }
                    with self._lock:
                        self._approvals.append(app_rec)
                        self._approval_events[app_id] = wait_ev
                    with sess._lock:
                        sess.status = "waiting_approval"
                    self._set_live_activity(sess.id, pending_approval_tool=t_name)
                    sess.emit(
                        "approval_required",
                        approval_id=app_id,
                        tool_name=t_name,
                        rule_name=r_name,
                        tool_args=safe_ev_args,
                        status="pending",
                    )
                    sess.emit("status", status="waiting_approval", error="")
                    sess.persist()
                    self._broadcast_overview("approval_needed", sess.id)
                    deadline = time.monotonic() + 300.0
                    while not wait_ev.is_set() and not stop_ev.is_set() and time.monotonic() < deadline:
                        wait_ev.wait(timeout=0.25)
                    timed_out_approval = False
                    with self._lock:
                        self._approval_events.pop(app_id, None)
                        dec_status = str(app_rec.get("status") or "rejected")
                        reject_note = str(app_rec.get("note") or "").strip()
                        if dec_status == "pending" and not stop_ev.is_set():
                            app_rec["status"] = "timeout"
                            app_rec["decided_at"] = time.strftime("%H:%M:%S")
                            dec_status = "timeout"
                            timed_out_approval = True
                    self._set_live_activity(sess.id, clear_approval=True)
                    if stop_ev.is_set():
                        return False, True, ""
                    if timed_out_approval:
                        with sess._lock:
                            if sess.status == "waiting_approval":
                                sess.status = "running"
                        sess.emit("approval_resolved", approval_id=app_id, status="timeout")
                        sess.emit("status", status="running", error="")
                        sess.persist()
                        self._broadcast_overview("approval_resolved", sess.id)
                    return dec_status == "approved", False, reject_note

                call_metas: List[Dict[str, Any]] = []
                for tc_idx, tc in enumerate(tool_calls):
                    call_id = str(tc.get("id") or f"call_{step}_{tc_idx + 1}")
                    fn = tc.get("function") or {}
                    fn_name = str(fn.get("name") or "").strip()
                    raw_args = fn.get("arguments") or "{}"
                    parse_err = ""
                    try:
                        parsed_args = json.loads(raw_args) if isinstance(raw_args, str) else dict(raw_args)
                        if not isinstance(parsed_args, dict):
                            parsed_args = {}
                    except Exception as pe:
                        parsed_args = {}
                        parse_err = f"工具参数 JSON 解析失败: {pe}"
                    clean_args = {k: v for k, v in parsed_args.items() if k not in ("_depends_on", "_dep_policy")}
                    guard_policy, matched_rule = ("allow", None) if parse_err else self._evaluate_guard_detail(fn_name, clean_args)
                    rule_name = str(matched_rule.get("name") or matched_rule.get("id") or "") if matched_rule else ""
                    safe_event_args = _redact_tool_args_for_event(fn_name, clean_args)
                    call_metas.append({
                        "index": tc_idx,
                        "call_id": call_id,
                        "fn_name": fn_name,
                        "raw_args": parsed_args,
                        "clean_args": clean_args,
                        "parse_err": parse_err,
                        "guard_policy": guard_policy,
                        "matched_rule": matched_rule,
                        "rule_name": rule_name,
                        "safe_event_args": safe_event_args,
                    })

                dag_specs: Optional[List[ToolCallSpec]] = None
                if len(call_metas) > 1:
                    approval_indices = [m["index"] for m in call_metas if m["guard_policy"] == "ask"]
                    dag_inputs = [
                        {"id": m["call_id"], "name": m["fn_name"], "args": m["raw_args"]}
                        for m in call_metas
                    ]
                    try:
                        dag_specs = build_tool_dag(
                            dag_inputs,
                            readonly_tools=_COMMUNITY_READONLY_CONCURRENT_TOOLS,
                            approval_indices=approval_indices,
                        )
                    except ValueError:
                        dag_specs = None

                if dag_specs is not None:
                    dag_lock = threading.Lock()
                    started_indices: set[int] = set()
                    tool_thinking_by_idx: Dict[int, str] = {}
                    call_sigs_by_idx: Dict[int, str] = {}
                    prev_fails_by_idx: Dict[int, int] = {}
                    steer_skipped_indices: set[int] = set()
                    deferred_observe_info: Dict[int, Tuple[Dict[str, Any], str]] = {}
                    active_in_flight = 0
                    try:
                        _exec_sig = inspect.signature(_execute_tool_call_guarded)
                        _exec_supports_defer_observe = "defer_observe" in _exec_sig.parameters or any(
                            p.kind is inspect.Parameter.VAR_KEYWORD for p in _exec_sig.parameters.values()
                        )
                    except (TypeError, ValueError):
                        _exec_supports_defer_observe = False

                    def _on_dag_start(spec: ToolCallSpec) -> None:
                        nonlocal step_tool_thinking, active_in_flight
                        m = call_metas[spec.index]
                        with dag_lock:
                            started_indices.add(spec.index)
                            active_in_flight += 1
                            cur_th = ""
                            start_extra: Dict[str, Any] = {}
                            if step_tool_thinking:
                                cur_th = step_tool_thinking
                                start_extra["thinking"] = cur_th
                                step_tool_thinking = ""
                            tool_thinking_by_idx[spec.index] = cur_th
                            sess.emit("tool_start", call_id=m["call_id"], name=m["fn_name"], args=m["safe_event_args"], **start_extra)
                            sess.set_active_tool(m["fn_name"], time.perf_counter(), stop_ev=stop_ev)
                            self._set_live_activity(sess.id, tool=m["fn_name"], started_at=time.time())
                        self._broadcast_overview("tool_start", sess.id)

                    def _on_dag_finish(d_res: ToolDagResult) -> None:
                        nonlocal active_in_flight
                        cleared = False
                        with dag_lock:
                            if d_res.index in started_indices and active_in_flight > 0:
                                active_in_flight -= 1
                            if active_in_flight == 0:
                                sess.clear_active_tool(stop_ev=stop_ev)
                                self._set_live_activity(sess.id, clear_tool=True)
                                cleared = True
                        if cleared:
                            self._broadcast_overview("tool_end", sess.id)

                    def _dag_runner(spec: ToolCallSpec) -> Tuple[bool, Dict[str, Any]]:
                        m = call_metas[spec.index]
                        fn_name = m["fn_name"]
                        clean_args = spec.args
                        if stop_ev.is_set():
                            return False, {"ok": False, "stopped": True, "error": "已手动停止"}
                        if sess.has_pending_steer():
                            with dag_lock:
                                steer_skipped_indices.add(spec.index)
                            return False, {
                                "ok": False,
                                "skipped": True,
                                "reason": "收到用户实时纠偏指令，已跳过剩余工具优先响应新指令",
                            }
                        call_sig = _compute_call_sig(fn_name, clean_args)
                        with dag_lock:
                            prev_same_fails = failed_call_streaks.get(call_sig, 0)
                            call_sigs_by_idx[spec.index] = call_sig
                            prev_fails_by_idx[spec.index] = prev_same_fails
                        if m["parse_err"]:
                            tool_res: Dict[str, Any] = {"ok": False, "error": m["parse_err"]}
                        elif prev_same_fails >= 2:
                            tool_res = {
                                "ok": False,
                                "loop_blocked": True,
                                "error": (
                                    f"【防死循环熔断】工具 {fn_name} 使用完全相同的参数已连续失败 {prev_same_fails} 次，"
                                    f"系统已拦截第 {prev_same_fails + 1} 次重复空转。"
                                    "请精读上一次报错根因并实质性修改代码/参数，或切换替代工具。"
                                ),
                            }
                        else:
                            cur_policy, cur_rule = self._evaluate_guard_detail(fn_name, clean_args)
                            cur_rule_name = str(cur_rule.get("name") or cur_rule.get("id") or "") if cur_rule else ""
                            if cur_policy == "deny":
                                tool_res = {
                                    "ok": False,
                                    "blocked_by_guard": True,
                                    "rule": cur_rule_name,
                                    "error": f"被安全拦截规则「{cur_rule_name}」拒绝执行",
                                }
                            else:
                                approved = True
                                if cur_policy == "ask":
                                    with sess._lock:
                                        cur_pm = normalize_permission_mode(sess.permission_mode)
                                    if cur_pm == "full_access":
                                        approved = True
                                    else:
                                        approved, was_stopped, reject_note = _wait_for_approval(fn_name, cur_rule_name, m["safe_event_args"])
                                        if was_stopped:
                                            return False, {"ok": False, "stopped": True, "error": "已手动停止"}
                                        if not approved:
                                            err_txt = (
                                                f"人工拒绝审批（规则：{cur_rule_name}），用户改向意见：{reject_note}"
                                                if reject_note
                                                else f"人工审批未通过或超时（规则：{cur_rule_name}）"
                                            )
                                            tool_res = {
                                                "ok": False,
                                                "rejected_by_user": True,
                                                "rule": cur_rule_name,
                                                "error": err_txt,
                                            }
                                            if reject_note:
                                                tool_res["note"] = reject_note
                                if approved:
                                    if _exec_supports_defer_observe:
                                        exec_salt = _code_salt(fn_name, clean_args)
                                        with dag_lock:
                                            deferred_observe_info[spec.index] = (clean_args, exec_salt)
                                    prev_ad = getattr(_TOOL_EXEC_CTX, "allow_delete", False)
                                    _TOOL_EXEC_CTX.allow_delete = (
                                        cur_policy == "ask" and _is_delete_approval_rule(cur_rule)
                                    )
                                    try:
                                        if _exec_supports_defer_observe:
                                            tool_res = _execute_tool_call_guarded(
                                                fn_name, clean_args, sess, stop_ev=stop_ev, defer_observe=True
                                            )
                                        else:
                                            tool_res = _execute_tool_call_guarded(fn_name, clean_args, sess, stop_ev=stop_ev)
                                    except Exception as te:
                                        tool_res = {"ok": False, "error": f"工具执行异常: {te}"}
                                    finally:
                                        _TOOL_EXEC_CTX.allow_delete = prev_ad
                        ok_flag = bool(tool_res.get("ok", True)) if isinstance(tool_res, dict) else True
                        return ok_flag, tool_res if isinstance(tool_res, dict) else {"ok": ok_flag, "result": tool_res}

                    dag_results = ToolDagExecutor(max_workers=4).execute(
                        dag_specs,
                        _dag_runner,
                        stop_ev=stop_ev,
                        on_node_start=_on_dag_start,
                        on_node_finish=_on_dag_finish,
                    )
                    sess.clear_active_tool(stop_ev=stop_ev)

                    if stop_ev.is_set():
                        self._finalize_goal_state(sess, "stopped")
                        return

                    should_update_title = False
                    dag_guard = _get_failure_guard() if _exec_supports_defer_observe else None
                    for d_res in dag_results:
                        tc_idx = d_res.index
                        m = call_metas[tc_idx]
                        call_id = m["call_id"]
                        fn_name = m["fn_name"]
                        dur_ms = round(float(d_res.duration_ms or 0.0), 1)
                        cur_tool_thinking = tool_thinking_by_idx.get(tc_idx, "")

                        if d_res.state is NodeState.CANCELLED:
                            if d_res.cancelled_by == "stop_event":
                                self._finalize_goal_state(sess, "stopped")
                                return
                            if tc_idx not in started_indices:
                                sess.emit("tool_start", call_id=call_id, name=fn_name, args=m["safe_event_args"])
                            tool_res = {
                                "ok": False,
                                "cancelled": True,
                                "cancelled_by": d_res.cancelled_by,
                                "error": d_res.error or "前置依赖未成功，已级联取消",
                            }
                        else:
                            tool_res = (
                                d_res.payload
                                if isinstance(d_res.payload, dict)
                                else {"ok": bool(d_res.ok), "error": d_res.error or "工具执行失败"}
                            )

                        if (
                            dag_guard is not None
                            and tc_idx in deferred_observe_info
                            and tc_idx not in steer_skipped_indices
                            and d_res.state is not NodeState.CANCELLED
                            and not _should_skip_failure_guard_observe(tool_res)
                        ):
                            obs_args, obs_salt = deferred_observe_info[tc_idx]
                            try:
                                dag_guard.observe(
                                    fn_name,
                                    obs_args,
                                    ok=bool((tool_res or {}).get("ok", True)),
                                    output=str((tool_res or {}).get("error") or "")[:160],
                                    salt=obs_salt,
                                )
                            except Exception:
                                pass

                        if isinstance(tool_res, dict) and "_vision_attach" in tool_res:
                            vis_att = tool_res.pop("_vision_attach", None)
                            if bool(tool_res.get("ok", True)) and isinstance(vis_att, dict):
                                pending_vision_attachments.append((vis_att, str(tool_res.get("question") or "")))

                        if tc_idx not in steer_skipped_indices and d_res.state is not NodeState.CANCELLED:
                            call_sig = call_sigs_by_idx.get(tc_idx)
                            if call_sig:
                                cur_same_fails = failed_call_streaks.get(call_sig, 0)
                                if bool(tool_res.get("ok", True)):
                                    failed_call_streaks.pop(call_sig, None)
                                    consecutive_loop_guard_hits = 0
                                elif tool_res.get("loop_blocked"):
                                    failed_call_streaks[call_sig] = cur_same_fails + 1
                                    consecutive_loop_guard_hits += 1
                                else:
                                    failed_call_streaks[call_sig] = cur_same_fails + 1
                                    consecutive_loop_guard_hits = 0

                        if tc_idx in started_indices or tc_idx not in steer_skipped_indices:
                            ui_res = _compact_tool_result_for_ui(tool_res)
                            tool_end_extra: Dict[str, Any] = {}
                            if cur_tool_thinking:
                                tool_end_extra["thinking"] = cur_tool_thinking
                            if isinstance(tool_res, dict) and tool_res.get("checkpoint_id"):
                                tool_end_extra["checkpoint_id"] = str(tool_res["checkpoint_id"])
                            sess.emit(
                                "tool_end",
                                call_id=call_id,
                                name=fn_name,
                                ok=bool(tool_res.get("ok", True)),
                                duration_ms=dur_ms,
                                result=ui_res,
                                **tool_end_extra,
                            )

                        tool_text = _serialize_tool_result_for_llm(tool_res)
                        with sess._lock:
                            sess.messages.append({
                                "role": "tool",
                                "tool_call_id": call_id,
                                "name": fn_name,
                                "content": tool_text,
                            })
                        if fn_name in _TITLE_UPDATE_TOOLS:
                            should_update_title = True

                    sess.persist()
                    if should_update_title:
                        self._maybe_auto_update_title(sess, status_override="running")

                    if consecutive_loop_guard_hits >= 3:
                        self._finalize_goal_state(sess, "blocked", "连续重复触发防死循环熔断")
                        halt_msg = (
                            "检测到模型连续多次重复发起完全相同的失败工具调用，已触发防死循环保护并自动暂停本轮，"
                            "避免继续消耗 Token。请根据上方最后一次工具报错调整策略后发送新指令继续。"
                        )
                        with sess._lock:
                            sess.messages.append({"role": "assistant", "content": halt_msg})
                        sess.emit("assistant_msg", content=halt_msg)
                        self._finish_turn_status(sess, stop_ev, "done")
                        return
                else:
                    for m in call_metas:
                        tc_idx = m["index"]
                        if stop_ev.is_set():
                            self._finalize_goal_state(sess, "stopped")
                            return
                        call_id = m["call_id"]
                        fn_name = m["fn_name"]
                        clean_args = m["clean_args"]
                        parse_err = m["parse_err"]
                        guard_policy = m["guard_policy"]
                        rule_name = m["rule_name"]
                        safe_event_args = m["safe_event_args"]

                        cur_tool_thinking = ""
                        tool_start_extra: Dict[str, Any] = {}
                        if step_tool_thinking and tc_idx == 0:
                            cur_tool_thinking = step_tool_thinking
                            tool_start_extra["thinking"] = cur_tool_thinking
                            step_tool_thinking = ""
                        sess.emit("tool_start", call_id=call_id, name=fn_name, args=safe_event_args, **tool_start_extra)
                        t_tool = time.perf_counter()
                        sess.set_active_tool(fn_name, t_tool, stop_ev=stop_ev)
                        self._set_live_activity(sess.id, tool=fn_name, started_at=time.time())
                        self._broadcast_overview("tool_start", sess.id)
                        call_sig = _compute_call_sig(fn_name, clean_args)
                        prev_same_fails = failed_call_streaks.get(call_sig, 0)
                        try:
                            if parse_err:
                                tool_res = {"ok": False, "error": parse_err}
                            elif prev_same_fails >= 2:
                                tool_res = {
                                    "ok": False,
                                    "loop_blocked": True,
                                    "error": (
                                        f"【防死循环熔断】工具 {fn_name} 使用完全相同的参数已连续失败 {prev_same_fails} 次，"
                                        f"系统已拦截第 {prev_same_fails + 1} 次重复空转。"
                                        "请精读上一次报错根因并实质性修改代码/参数，或切换替代工具。"
                                    ),
                                }
                            elif guard_policy == "deny":
                                tool_res = {
                                    "ok": False,
                                    "blocked_by_guard": True,
                                    "rule": rule_name,
                                    "error": f"被安全拦截规则「{rule_name}」拒绝执行",
                                }
                            else:
                                approved = True
                                if guard_policy == "ask":
                                    with sess._lock:
                                        cur_pm_s = normalize_permission_mode(sess.permission_mode)
                                    if cur_pm_s == "full_access":
                                        approved = True
                                    else:
                                        approved, was_stopped, reject_note = _wait_for_approval(fn_name, rule_name, safe_event_args)
                                        if was_stopped:
                                            return
                                        if not approved:
                                            err_txt_s = (
                                                f"人工拒绝审批（规则：{rule_name}），用户改向意见：{reject_note}"
                                                if reject_note
                                                else f"人工审批未通过或超时（规则：{rule_name}）"
                                            )
                                            tool_res = {
                                                "ok": False,
                                                "rejected_by_user": True,
                                                "rule": rule_name,
                                                "error": err_txt_s,
                                            }
                                            if reject_note:
                                                tool_res["note"] = reject_note
                                if approved:
                                    prev_ad_s = getattr(_TOOL_EXEC_CTX, "allow_delete", False)
                                    _TOOL_EXEC_CTX.allow_delete = (
                                        guard_policy == "ask" and _is_delete_approval_rule(m.get("matched_rule"))
                                    )
                                    try:
                                        tool_res = _execute_tool_call_guarded(fn_name, clean_args, sess, stop_ev=stop_ev)
                                    except Exception as te:
                                        tool_res = {"ok": False, "error": f"工具执行异常: {te}"}
                                    finally:
                                        _TOOL_EXEC_CTX.allow_delete = prev_ad_s
                        finally:
                            sess.clear_active_tool(stop_ev=stop_ev)
                            self._set_live_activity(sess.id, clear_tool=True)
                            self._broadcast_overview("tool_end", sess.id)
                        dur_ms = round((time.perf_counter() - t_tool) * 1000, 1)

                        if stop_ev.is_set():
                            return

                        if isinstance(tool_res, dict) and "_vision_attach" in tool_res:
                            vis_att = tool_res.pop("_vision_attach", None)
                            if bool(tool_res.get("ok", True)) and isinstance(vis_att, dict):
                                pending_vision_attachments.append((vis_att, str(tool_res.get("question") or "")))

                        if bool(tool_res.get("ok", True)):
                            failed_call_streaks.pop(call_sig, None)
                            consecutive_loop_guard_hits = 0
                        elif tool_res.get("loop_blocked"):
                            failed_call_streaks[call_sig] = prev_same_fails + 1
                            consecutive_loop_guard_hits += 1
                        else:
                            failed_call_streaks[call_sig] = prev_same_fails + 1
                            consecutive_loop_guard_hits = 0

                        ui_res = _compact_tool_result_for_ui(tool_res)
                        tool_end_extra: Dict[str, Any] = {}
                        if cur_tool_thinking:
                            tool_end_extra["thinking"] = cur_tool_thinking
                        if isinstance(tool_res, dict) and tool_res.get("checkpoint_id"):
                            tool_end_extra["checkpoint_id"] = str(tool_res["checkpoint_id"])
                        sess.emit(
                            "tool_end",
                            call_id=call_id,
                            name=fn_name,
                            ok=bool(tool_res.get("ok", True)),
                            duration_ms=dur_ms,
                            result=ui_res,
                            **tool_end_extra,
                        )

                        tool_text = _serialize_tool_result_for_llm(tool_res)
                        with sess._lock:
                            sess.messages.append({
                                "role": "tool",
                                "tool_call_id": call_id,
                                "name": fn_name,
                                "content": tool_text,
                            })
                        sess.persist()
                        if fn_name in _TITLE_UPDATE_TOOLS:
                            self._maybe_auto_update_title(sess, status_override="running")

                        # 无步数上限模式下连续 >= 3 次触发防死循环熔断则安全暂停，防止空烧 Token
                        if consecutive_loop_guard_hits >= 3:
                            self._finalize_goal_state(sess, "blocked", "连续重复触发防死循环熔断")
                            halt_msg = (
                                "检测到模型连续多次重复发起完全相同的失败工具调用，已触发防死循环保护并自动暂停本轮，"
                                "避免继续消耗 Token。请根据上方最后一次工具报错调整策略后发送新指令继续。"
                            )
                            with sess._lock:
                                sess.messages.append({"role": "assistant", "content": halt_msg})
                            sess.emit("assistant_msg", content=halt_msg)
                            self._finish_turn_status(sess, stop_ev, "done")
                            return

                        # Mid-run steering: inject user's new instruction right after current tool finishes
                        if sess.has_pending_steer():
                            for rem_m in call_metas[tc_idx + 1 :]:
                                skip_payload = {"ok": False, "skipped": True, "reason": "收到用户实时纠偏指令，已跳过剩余工具优先响应新指令"}
                                with sess._lock:
                                    sess.messages.append({
                                        "role": "tool",
                                        "tool_call_id": rem_m["call_id"],
                                        "name": rem_m["fn_name"] or "unknown",
                                        "content": json.dumps(skip_payload, ensure_ascii=False),
                                    })
                            sess.persist()
                            break

                # Append one synthetic visual user turn AFTER all tool replies for this step are synced
                if pending_vision_attachments and not stop_ev.is_set():
                    vis_imgs = [att for att, _ in pending_vision_attachments][:_MAX_IMAGES_PER_MESSAGE]
                    vis_names = ", ".join(str(it.get("path") or it.get("name") or "image") for it in vis_imgs)
                    vis_qs = [q for _, q in pending_vision_attachments if q]
                    vis_prompt = f"{_VISION_SYNTHETIC_PREFIX} 以下是你刚请求查看的图片（{vis_names}），请直接观察图像内容继续分析。"
                    if vis_qs:
                        vis_prompt += "\n关注问题：" + "；".join(vis_qs)
                    with sess._lock:
                        sess.messages.append({
                            "role": "user",
                            "content": vis_prompt,
                            "images": vis_imgs,
                            "_vision_synthetic": True,
                        })
                    sess.persist()

            # Resilience #2: Graceful Budget Settlement (1 final tool-less wrap-up completion)
            if stop_ev.is_set():
                return
            self._inject_steers(sess)
            with sess._lock:
                wrapup_history = _repair_dangling_tool_calls(list(sess.messages))
                prof_id = sess.llm_profile_id
                mod_ov = sess.llm_model
            wrapup_prompt = (
                f"已达到单轮最大步数上限（{max_steps} 步），当前已关闭工具调用。"
                "请立即用简洁中文做收尾总结：1) 本轮已完成的探测/改动进展；"
                "2) 已创建或修改的适配器文件与试跑产出账号情况；3) 剩余未完成事项与下一步建议。"
            )
            wrapup_msgs = _hydrate_messages_for_llm(
                sess.id,
                wrapup_history + [{"role": "user", "content": wrapup_prompt}],
            )
            wrap_text = ""
            wrap_metrics: Dict[str, Any] = {}
            try:
                wrap_resp = self._call_llm_for_turn(
                    sess,
                    messages=wrapup_msgs,
                    tools=[],
                    system_prompt=eff_system_prompt,
                    runtime_ov=self._resolve_runtime_override(prof_id, mod_ov, default_cfg_pid),
                    stop_ev=stop_ev,
                    on_llm_notice=_record_llm_notice,
                )
                if stop_ev.is_set() or wrap_resp.get("aborted"):
                    return
                if wrap_resp.get("ok") is False:
                    wrap_text = ""
                else:
                    wrap_metrics = self._accumulate_usage(sess, wrap_resp)
                    wrap_text = str(wrap_resp.get("content") or "").strip()
            except Exception:
                wrap_text = ""

            if stop_ev.is_set():
                return

            if not wrap_text:
                wrap_text = f"已达到单轮最大推理/工具步数上限（{max_steps} 步），已安全暂停。如需继续请发送「继续」。"

            with sess._lock:
                sess.messages.append({"role": "assistant", "content": wrap_text})
            sess.emit("assistant_msg", content=wrap_text, step=max_steps, wrap_up=True, metrics=wrap_metrics)
            self._finalize_goal_state(sess, "limit_reached")
            self._finish_turn_status(sess, stop_ev, "done", drain_followup=True)
        except Exception as exc:
            if stop_ev.is_set():
                return
            self._finalize_goal_state(sess, "stopped", blocked_reason=str(exc))
            self._finish_turn_status(sess, stop_ev, "error", error=str(exc))


_AGENT_CFG_LOCK = threading.RLock()


def _parse_skill_meta(fp: Path) -> Tuple[str, str]:
    """Extract skill description from YAML frontmatter or first non-heading line."""
    text = fp.read_text(encoding="utf-8", errors="replace")
    desc = ""
    if text.startswith("---"):
        parts = text.split("---", 2)
        if len(parts) >= 3:
            for ln in parts[1].splitlines():
                if ln.strip().lower().startswith("description:"):
                    desc = ln.split(":", 1)[1].strip().strip("\"'")
                    break
    if not desc:
        for ln in text.splitlines():
            s = ln.strip().lstrip("#").strip()
            if s and not s.startswith("---"):
                desc = s[:140]
                break
    return fp.stem, desc or "内置工程技能规范"


def list_skills(enabled_names: Optional[List[str]] = None) -> List[Dict[str, Any]]:
    """List pure-Community Markdown skill recipes under skills/*.md."""
    if not AGENT_SKILLS_DIR.is_dir():
        return []
    enabled_set = set(enabled_names) if enabled_names is not None else None
    out: List[Dict[str, Any]] = []
    for fp in sorted(AGENT_SKILLS_DIR.glob("*.md")):
        if not _SAFE_SKILL_NAME_RE.fullmatch(fp.stem):
            continue
        name, desc = _parse_skill_meta(fp)
        size_kb = round(fp.stat().st_size / 1024.0, 1)
        out.append({
            "name": name,
            "size_kb": max(0.1, size_kb),
            "description": desc,
            "path": f"skills/{fp.name}",
            "enabled": True if enabled_set is None else (name in enabled_set),
        })
    return out


def read_skill(skill_name: str) -> Dict[str, Any]:
    raw = str(skill_name or "").strip().removesuffix(".md")
    if not _SAFE_SKILL_NAME_RE.fullmatch(raw):
        raise ValueError(f"非法技能名称: {skill_name!r}")
    root = AGENT_SKILLS_DIR.resolve()
    fp = (root / f"{raw}.md").resolve()
    if fp.parent != root or not fp.is_file():
        raise KeyError(f"未找到技能文件: {raw}")
    content = fp.read_text(encoding="utf-8", errors="replace")
    _, desc = _parse_skill_meta(fp)
    return {
        "ok": True,
        "name": raw,
        "path": f"skills/{fp.name}",
        "description": desc,
        "size_kb": max(0.1, round(len(content.encode("utf-8")) / 1024.0, 1)),
        "content": content,
    }


def write_skill(skill_name: str, content: str) -> Dict[str, Any]:
    raw = str(skill_name or "").strip().removesuffix(".md")
    if not _SAFE_SKILL_NAME_RE.fullmatch(raw):
        raise ValueError(f"非法技能名称: {skill_name!r}")
    text = str(content or "")
    if not text.strip() or len(text) > 200_000:
        raise ValueError("技能内容不能为空且不能超过 200KB")
    AGENT_SKILLS_DIR.mkdir(parents=True, exist_ok=True)
    root = AGENT_SKILLS_DIR.resolve()
    fp = (root / f"{raw}.md").resolve()
    if fp.parent != root:
        raise ValueError("非法技能路径")
    tmp = fp.with_suffix(".md.tmp")
    tmp.write_text(text.rstrip() + "\n", encoding="utf-8")
    os.replace(tmp, fp)
    _, desc = _parse_skill_meta(fp)
    return {
        "ok": True,
        "name": raw,
        "path": f"skills/{fp.name}",
        "description": desc,
        "size_kb": max(0.1, round(fp.stat().st_size / 1024.0, 1)),
    }


def _render_enabled_skills_prompt(enabled_skills: List[str]) -> str:
    if not enabled_skills or not AGENT_SKILLS_DIR.is_dir():
        return ""
    blocks: List[str] = []
    budget = 6000
    for name in enabled_skills[:12]:
        if not _SAFE_SKILL_NAME_RE.fullmatch(str(name or "")):
            continue
        fp = AGENT_SKILLS_DIR / f"{name}.md"
        if not fp.is_file():
            continue
        body = fp.read_text(encoding="utf-8", errors="replace").strip()
        if body.startswith("---"):
            parts = body.split("---", 2)
            if len(parts) >= 3:
                body = parts[2].strip()
        chunk = f"### Skill: {name}\n{body[:1400]}"
        if len(chunk) > budget:
            break
        blocks.append(chunk)
        budget -= len(chunk)
    if not blocks:
        return ""
    return "## 已启用工程技能规范\n\n" + "\n\n".join(blocks)


def _agent_config_file() -> Path:
    return RESULTS_DIR / "agent_config.json"


def _default_agent_config() -> Dict[str, Any]:
    all_names = [t["function"]["name"] for t in TOOL_SCHEMAS]
    all_skills = [s["name"] for s in list_skills()]
    return {
        "name": "RegisterHub 开源单线程 Agent",
        "description": "纯 Python 标准库驱动的自主注册工程师 Agent（单线程安全模式，支持流式输出、真压缩与全套诊断工具）",
        "llm_profile_id": "",
        "max_steps": MAX_STEPS_PER_TURN,
        "default_permission_mode": "standard",
        "github_research_enabled": True,
        "system_prompt": AGENT_SYSTEM_PROMPT,
        "enabled_tools": all_names,
        "known_tools": all_names,
        "enabled_skills": all_skills,
        "known_skills": all_skills,
    }


def _load_saved_agent_config_if_exists() -> Optional[Dict[str, Any]]:
    fp = _agent_config_file()
    if not fp.is_file():
        return None
    with _AGENT_CFG_LOCK:
        try:
            raw = json.loads(fp.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                return raw
        except Exception:
            return None
    return None


def load_agent_config() -> Dict[str, Any]:
    base = _default_agent_config()
    saved = _load_saved_agent_config_if_exists()
    if not saved:
        return base
    all_tool_names = [t["function"]["name"] for t in TOOL_SCHEMAS]
    valid_tool_names = set(all_tool_names)
    all_skill_names = [s["name"] for s in list_skills()]
    valid_skill_names = set(all_skill_names)
    out = dict(base)
    if isinstance(saved.get("name"), str) and saved["name"].strip():
        out["name"] = saved["name"].strip()[:80]
    if isinstance(saved.get("description"), str):
        out["description"] = saved["description"].strip()[:300]
    if isinstance(saved.get("llm_profile_id"), str):
        out["llm_profile_id"] = saved["llm_profile_id"].strip()
    if "max_steps" in saved and saved.get("max_steps") is not None:
        try:
            out["max_steps"] = max(0, min(1000, int(saved["max_steps"])))
        except (TypeError, ValueError):
            pass
    if "default_permission_mode" in saved:
        out["default_permission_mode"] = normalize_permission_mode(saved.get("default_permission_mode"))
    if "github_research_enabled" in saved:
        out["github_research_enabled"] = bool(saved.get("github_research_enabled", True))
    if isinstance(saved.get("system_prompt"), str) and saved["system_prompt"].strip():
        out["system_prompt"] = saved["system_prompt"]
    if isinstance(saved.get("enabled_tools"), list):
        enabled = [str(x) for x in saved["enabled_tools"] if str(x) in valid_tool_names]
        # Auto-enable newly introduced tools on upgrade while respecting manual disables of previously known tools
        known = set(str(x) for x in (saved.get("known_tools") or []))
        if not known:
            known = set(enabled)
        for tname in all_tool_names:
            if tname not in known and tname not in enabled:
                enabled.append(tname)
        out["enabled_tools"] = enabled
    if isinstance(saved.get("enabled_skills"), list):
        en_sk = [str(x) for x in saved["enabled_skills"] if str(x) in valid_skill_names]
        known_sk = set(str(x) for x in (saved.get("known_skills") or []))
        for sname in all_skill_names:
            if sname not in known_sk and sname not in en_sk:
                en_sk.append(sname)
        out["enabled_skills"] = en_sk
    out["known_tools"] = all_tool_names
    out["known_skills"] = all_skill_names
    return out


def save_agent_config(updates: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(updates, dict):
        raise ValueError("Agent 配置必须为 JSON 对象")
    all_tool_names = [t["function"]["name"] for t in TOOL_SCHEMAS]
    valid_tool_names = set(all_tool_names)
    all_skill_names = [s["name"] for s in list_skills()]
    valid_skill_names = set(all_skill_names)
    with _AGENT_CFG_LOCK:
        cur = load_agent_config()
        if "name" in updates and isinstance(updates.get("name"), str) and updates["name"].strip():
            cur["name"] = updates["name"].strip()[:80]
        if "description" in updates and isinstance(updates.get("description"), str):
            cur["description"] = updates["description"].strip()[:300]
        if "llm_profile_id" in updates:
            raw_pid = str(updates.get("llm_profile_id") or "").strip()
            cur["llm_profile_id"] = "" if raw_pid == "__follow_global__" else raw_pid
        if "max_steps" in updates and updates.get("max_steps") is not None:
            try:
                cur["max_steps"] = max(0, min(1000, int(updates["max_steps"])))
            except (TypeError, ValueError):
                pass
        if "default_permission_mode" in updates and updates.get("default_permission_mode") is not None:
            raw_pm = str(updates.get("default_permission_mode") or "").strip().lower()
            if raw_pm not in ("standard", "full_access"):
                raise ValueError(f"非法的 default_permission_mode: {raw_pm!r}（仅支持 standard / full_access）")
            cur["default_permission_mode"] = raw_pm
        if "github_research_enabled" in updates and updates.get("github_research_enabled") is not None:
            prev_gh = bool(cur.get("github_research_enabled", True))
            next_gh = bool(updates.get("github_research_enabled"))
            cur["github_research_enabled"] = next_gh
            if next_gh != prev_gh:
                github_research.clear_cache()
        if "system_prompt" in updates and isinstance(updates.get("system_prompt"), str):
            cur["system_prompt"] = updates["system_prompt"] or AGENT_SYSTEM_PROMPT
        if "enabled_tools" in updates and isinstance(updates.get("enabled_tools"), list):
            cur["enabled_tools"] = [str(x) for x in updates["enabled_tools"] if str(x) in valid_tool_names]
        if "enabled_skills" in updates and isinstance(updates.get("enabled_skills"), list):
            cur["enabled_skills"] = [str(x) for x in updates["enabled_skills"] if str(x) in valid_skill_names]
        cur["known_tools"] = all_tool_names
        cur["known_skills"] = all_skill_names
        fp = _agent_config_file()
        fp.parent.mkdir(parents=True, exist_ok=True)
        tmp = fp.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(cur, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(tmp, fp)
        return cur


agent_manager = SingleAgentManager()


def rename_session(session_id: str, title: str) -> Optional[Dict[str, Any]]:
    """Rename an agent session title (<= 80 chars, persisted atomically)."""
    return agent_manager.rename_session(session_id, title)


def export_session_markdown(session_id: str) -> Optional[Dict[str, Any]]:
    """Export an agent session into a Markdown report (`{ok, filename, markdown}`)."""
    return agent_manager.export_session_markdown(session_id)


def upload_session_file(session_id: str, filename: str, content_b64: str) -> Dict[str, Any]:
    """Upload a whitelisted file (text or magic-verified image, <=5MB) atomically into session uploads/."""
    return agent_manager.upload_session_file(session_id, filename, content_b64)


def resolve_session_file(session_id: str, subpath: str) -> Tuple[Path, str]:
    """Safely resolve a session image file under uploads/ or captures/ (returns (Path, mime))."""
    return agent_manager.resolve_session_file(session_id, subpath)
