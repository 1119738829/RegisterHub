# RegisterHub 更新日志 (CHANGELOG)

所有开源社区版的公开版本变更均记录于此。

---

## [v1.9.2] - 2027-01-01（同步前端源码 web-studio 与文档徽章对齐）

- 同步 `web-studio/` 前端源码与测试套件至与 `web/dist/` 完全一致的版本（`3.1.1`，143 项前端行为测试通过），消除自编译 `npm run build` 覆盖回旧版前端的风险。
- 对齐 `README.md` / `README_EN.md` 测试计数徽章（`358 Passing`）与 Pro 能力对比表工具数（`36 AI 工具`）。

### English Summary

Synced `web-studio/` frontend source and test suite (`3.1.1`, 143 passing tests) with the shipped `web/dist/` bundle so local `npm run build` stays consistent, and updated README test/tool counts.

## [v1.9.1] - 2027-01-01（会话数据一致性与工作台修复）

- 修复手机端模型选择器意外关闭、长会话滚动跳动、保存渠道与刷新交错时配置回退的问题。实时日志适配浅色与深色主题。
- 保留未发送草稿和附件，防止会话列表截断导致误清；侧聊失败可恢复，清空与写入按会话隔离，重启后保留清空状态。
- 改善断线重连后的待审批提醒，以及设备管理、快捷登录确认重试和倒计时显示。

### English Summary

This patch preserves drafts and attachments, stabilizes model selection and scrolling, and restores queued side-chat failures. It also fixes approval updates after reconnects and quick sign-in timing.

## [v1.9.0] - 2026-12-31（AI 权限分级与 AST 删除护栏、GitHub 公开仓库在线预研、多设备远程鉴权与扫码快登、移动端响应与 PWA 体验全面升级）

### 新增与改进
- **Phase 1：AI Agent 权限分级、审批流增强与 AST/运行时双层删除护栏（`core/ai_agent.py`、`web/server.py`、`web/studio_bridge.py`）**：
  - 新增会话级权限模式 `permission_mode`（`standard` 标准确认 / `full_access` 自主直通）及配置项 `default_permission_mode`，支持新建会话指定与运行期热切换（`PATCH /api/agent/sessions/{id}/permission-mode`）；
  - 升级审批流：支持单条确认 `approve`、一键 `approve_all`（原子升级当前会话至 `full_access` 并放行全部挂起项）、全局 `POST /api/agent/approvals/approve-all`，以及 `reject` 附带修改意见 `note` 实时纠偏；即使在 `full_access` 下仍严格坚守 `deny > ask > allow` 优先级，且 `/btw` 支线提问永不自动放行删除类操作；
  - 将 `run_scratch_python` 前置删除检测全面升级为 Python AST 静态解析（消除 `rd` / `ri` / `rm` / `del_flag` 等普通变量名误报，精准识别模块别名、`getattr` 反射、`winreg.Delete*` 及子进程 `python -c` 删档），并同步加固隔离运行时 `DELETE GUARD` 子进程白名单与注册表删除拦截。
- **Phase 1：第 31 项工具 `search_github_repos`、全局总览 SSE、`/btw` 队列/附件与主站锁定命名（`core/github_research.py`、`core/pre_research.py`、`core/knowledge_reuse.py`、`core/session_handoff.py`）**：
  - 新增纯标准库只读公开仓库检索模块 `core/github_research.py` 与第 31 项工具 `search_github_repos`，自动脱敏邮箱/密钥/本机路径/IP，支持匿名与可选 Token 鉴权、代理自适配，并在 `pre_research` 中集成可选线上检索与配置开关 `github_research_enabled`（仅开关变化时清理缓存）；
  - 新增全局会话总览 SSE 广播通道 `GET /api/agent/sessions/events`（推送创建/更新/删除、`permission_mode`、`live_activity`、`live_tool_started_at` 与 `pending_approval_tool`）以及长耗时工具 `tool_tail` 实时尾行推送；
  - 升级 `/btw` 支线问答：支持排队与插队（`queue` / `steer`、`GET/POST/DELETE /api/agent/sessions/{id}/side-question/queue`）、清空支线记录（`DELETE /api/agent/sessions/{id}/side-questions`）、文本/代码/HAR 附件直传与富上下文注入；
  - 升级 `core/session_handoff.py` 主站锁定自动命名（`<主站>-借助<参考站> <短意图>`，`read_adapter` 不再篡夺会话主站名），并扩展 `core/knowledge_reuse.py` 滑块函数复用提示检测覆盖面。
- **Phase 2：零依赖纯标准库多设备远程部署、鉴权、会话管理与 2 分钟扫码快登（`main.py`、`web/server.py`、`web/studio_bridge.py`）**：
  - `main.py` 新增 `--host` 参数（回落 `AUTOREGISTER_HOST` / `REGISTERHUB_HOST` / `127.0.0.1`），支持局域网、Tailscale、公网反代与手机端无缝访问；
  - 在纯标准库 `ThreadingHTTPServer` 上完整实现 PBKDF2-SHA256 本地密码鉴权（`data/web_auth.json` + 首次非回环绑定自动生成 16 位一次性初始密码横幅）、登录暴力破解退避限流、跨重启持久化多设备会话（`data/web_sessions.json`，1~30 天免登录、设备标签与 IP 掩码、单设备吊销与全端注销）、2 分钟一次性本地 SVG 二维码快登（`data/web_quick_codes.json`）及短效流媒体票据（`?ticket=`），并完整兼容 `REGISTERHUB_API_TOKEN` / `AUTOREGISTER_WEB_TOKEN` 环境变量模式；
  - 精细化回环与远程 `Host` / `Origin` / CORS 守卫：回环绑定保持严格防 DNS 重绑定与零密码本地直连；远程绑定放行合法局域网/域名 `Host`、校验同源或 `AUTOREGISTER_ALLOWED_ORIGINS`（拒绝通配符 `*`）、支持可信反代右向左 `X-Forwarded-For`（`AUTOREGISTER_TRUST_PROXY` / `AUTOREGISTER_TRUSTED_PROXIES`），所有非公开 `/api/*` 路由强制要求认证。
- **Phase 3：Web Studio 移动端响应体验、PWA 独立应用化与静态路由 404 守卫（`web-studio/`、`web/server.py`）**：
  - 同步升级 `web-studio/` 前端（权限模式切换、审批纠偏弹窗、`/btw` 队列与附件、远程多设备登录/密码修改/会话吊销/本地二维码弹窗、手机端单手导航与安全区 `viewport-fit=cover` 适配）；
  - 新增社区版专属 `manifest.webmanifest`（`RegisterHub Lite`）与 `icon-community-192.png` / `icon-community-512.png`；`web/server.py` 为 `.webmanifest` 强制返回 `application/manifest+json` + `Cache-Control: no-cache`，任何不存在或嵌套路径的 `.webmanifest` 严格返回 HTTP 404 而非回退 SPA HTML。

### English Summary
- **Phase 1 — Permission Modes, Approval Controls & AST/Runtime Delete Guard (`core/ai_agent.py`, `web/server.py`, `web/studio_bridge.py`)**:
  - Added per-session `permission_mode` (`standard` | `full_access`) and config `default_permission_mode`, runtime toggle (`PATCH /api/agent/sessions/{id}/permission-mode`), single-click `approve_all` (atomically upgrading the session to `full_access`), batch `POST /api/agent/approvals/approve-all`, and `reject` with `note` redirect feedback; strict `deny > ask > allow` precedence holds even in `full_access`, and `/btw` side questions never auto-approve delete operations.
  - Upgraded `run_scratch_python` delete pre-checks to Python AST inspection (eliminating false positives on benign identifiers like `rd`/`ri`/`rm`/`del_flag` while catching aliased imports, `getattr` reflection, `winreg.Delete*`, and child `python -c` invocations) alongside hardened isolated runtime `DELETE GUARD` allowlists.
- **Phase 1 — 31st Tool `search_github_repos`, Global Overview SSE, `/btw` Queue & Primary-Site Auto-Naming (`core/github_research.py`, `core/pre_research.py`, `core/knowledge_reuse.py`, `core/session_handoff.py`)**:
  - Added pure-stdlib read-only `core/github_research.py` and 31st tool `search_github_repos` with outbound query redaction, proxy fallback, optional token upgrade, and `pre_research` online toggle (`github_research_enabled`, clearing cache only when toggled).
  - Added global session overview SSE fan-out (`GET /api/agent/sessions/events`), live `tool_tail` streaming, `/btw` queue/steer/clear & text/HAR file attachments, primary-site-locked auto-naming (`<primary>-借助<ref> <intent>`), and expanded slider reuse detection in `core/knowledge_reuse.py`.
- **Phase 2 — Zero-Dependency Multi-Device Remote Deployment, Auth & 2-Min QR Quick Login (`main.py`, `web/server.py`, `web/studio_bridge.py`)**:
  - Added `--host` (`AUTOREGISTER_HOST` / `REGISTERHUB_HOST` / `127.0.0.1`) and implemented PBKDF2-SHA256 local auth (`data/web_auth.json`) with one-time non-loopback bootstrap password banner, login rate-limit backoff, disk-persisted multi-device sessions (`data/web_sessions.json`, 1–30 day `remember_days`, single/all revocation), 2-min single-use local SVG QR quick login (`data/web_quick_codes.json`), short-lived `?ticket=` stream tickets, reverse-proxy XFF handling, and strict loopback vs remote `Host`/`Origin`/CORS guards while preserving `REGISTERHUB_API_TOKEN` compatibility.
- **Phase 3 — Mobile Responsive UX, Community PWA & Static 404 Guard (`web-studio/`, `web/server.py`)**:
  - Synced `web-studio/` frontend for Phase 1–3 workflows, added Community `manifest.webmanifest` (`RegisterHub Lite`) and `icon-community-192.png` / `icon-community-512.png`, mapped `.webmanifest` to `application/manifest+json` (`Cache-Control: no-cache`), and ensured missing/nested `.webmanifest` requests return HTTP 404 instead of SPA fallback HTML.

---

## [v1.8.0] - 2026-12-30（三库离线预研 `pre_research`、写时复用提示 `reuse_hints`、CDP 防误关加固、内置住宅网关预设与工作台体验升级）

### 新增与改进
- **三库离线预研引擎与第 30 项 AI 工具 `pre_research`（`core/pre_research.py`、`core/github_components.py`、`core/ai_agent.py`）**：
  - 新增纯 Python 标准库三库分离预研模块，严格限定在当前仓库根目录内只读检索并执行符号链接/联接点越界防护与敏感信息脱敏：
    1. **文档与技能库（`docs_knowledge`）**：检索 `README.md`、`AGENTS.md`、`docs/*.md` 与 `skills/*.md` 匹配章节；
    2. **现有站点适配器库（`existing_adapters`）**：仅通过 AST 提取 `sites/*.py` 模块简介与 `target_url` 纯主机名，绝不读取 `.env`、`config.json`、`accounts.txt`、`*.db` 或仓外目录；
    3. **本地核心组件与开源评估库（`local_components` + `github_assessment`）**：扫描 `core/*.py` 公开导出符号并核对本地依赖清单，默认 `include_github=false` 严格离线零外网请求。
  - 社区版内置 AI Agent 工具数由 29 项扩充至 **30 项**，`pre_research` 已纳入单轮只读 DAG 并发白名单。
- **适配器写时静态复用提示 `reuse_hints`（`core/knowledge_reuse.py`、`core/ai_agent.py`）**：
  - `write_adapter` 与 `patch_adapter` 在通过 AST 语法与反假成功校验后，自动执行轻量静态复用分析并返回非阻塞 `reuse_hints`，及时提醒改用 `core.locks.interprocess_file_lock`、`core.resource_vault`、`core.ticket`、`core.solver`、`core.pilot` 与 `core.identity` 等社区版内置模块；已正确导入时零误报。
- **外接指纹浏览器 CDP 防误关加固（`core/runner.py`）**：
  - 通过 `--cdp` 接管 AdsPower / BitBrowser / MoreLogin / 本地 Chrome 时，精准追踪 `created_page` 与 `owns_context`，仅关闭本轮新建标签页，无论正常结束或发生异常均严格保留用户既有浏览器窗口、Context 与标签页，并在断开时记录明确提示日志。
- **内置动态住宅代理预设与赞助展示更新**：
  - 将 **ELEproxy** 与 **zhizhuip** 原生接入内置代理池「添加动态住宅网关」推荐预设（支持控制台带参用户名自动归一与按次 Sticky Session 拼装），并同步更新中英文 README 与前端默认项。
- **Web Studio 前端独立构建门禁、绿色完成态指示与会话体验优化**：
  - 完善 `web-studio/` 锁文件、`npm test` / `postbuild` 构建产物完整性校验（`tests/studio.mjs`、`tests/dist.mjs`）及 GitHub Actions `Web Studio` 独立流水线；
  - 优化 `AgentChatPage.tsx` 绿色会话完成状态点、悬停预取复用去重、快速切换防乱序覆盖与冷启动 SSE `snapshot_seq` 快照校验，并在 `web/server.py` SSE 初始 `connected` 事件补齐 `snapshot_seq` 字段。
- **共享核心清理与回归测试加固**：
  - 整理 `core/net_guard.py`、`core/mail_builtin.py`、`core/llm_usage.py` 静态告警，新增 `tests/test_comm_v18_upgrades.py` 覆盖三库预研离线安全、写时 `reuse_hints`、30 工具分发、CDP 防误关与跨仓零私有泄漏核验。

### English Summary
- **Offline-First 3-Library Pre-Research & 30th AI Tool `pre_research` (`core/pre_research.py`, `core/github_components.py`, `core/ai_agent.py`)**:
  - Added pure-stdlib 3-library pre-research strictly contained inside the Community repository root with symlink/junction containment checks and secret redaction: (1) `docs_knowledge` (`README.md`, `AGENTS.md`, `docs/*.md`, `skills/*.md`); (2) `existing_adapters` (AST docstring and `target_url` hostname only from `sites/*.py`, never reading `.env`, `config.json`, `accounts.txt`, `*.db`, or sibling directories); (3) `local_components` + `github_assessment` (`core/*.py` exports and local dependency checks, strictly `include_github=false` offline by default).
  - Expanded Community AI Agent tools from 29 to **30** and added `pre_research` to the read-only DAG concurrent allowlist.
- **Write-Time Adapter Reuse Hints (`core/knowledge_reuse.py`, `core/ai_agent.py`)**:
  - Wired non-blocking static AST `reuse_hints` into `write_adapter` and `patch_adapter` covering raw `accounts.txt`/`failed.txt` writes (`core.locks.interprocess_file_lock`), Luhn helpers (`core.resource_vault`), Hash PoW / Turnstile / slider helpers (`core.ticket` / `core.solver`), pilot interactions (`core.pilot`), and identity generators (`core.identity`) with zero false positives when already imported.
- **External CDP Anti-Close Hardening (`core/runner.py`)**:
  - Hardened `--cdp` attachment for external browsers (AdsPower, BitBrowser, MoreLogin, Chrome) with `created_page` and `owns_context` guards so only runner-created tabs are closed while user browser windows and pre-existing tabs/contexts are always preserved across both normal completion and exceptions.
- **Built-in Residential Proxy Presets & Sponsor Update**:
  - Natively integrated **ELEproxy** and **zhizhuip** into Built-in Proxy Pool residential gateway presets with automatic dashboard parameter normalization and per-session Sticky Session rendering.
- **Standalone Web Studio Build Gate, Green Session Status Dot & Chat Session Sync**:
  - Added lockfile-pinned `web-studio/` test/postbuild checks (`tests/studio.mjs`, `tests/dist.mjs`), dedicated `Web Studio` CI job, green completed-session indicator, hover-prefetch deduplication, and cold-start SSE `snapshot_seq` freshness verification backed by `web/server.py`.
- **Verification**: Added `tests/test_comm_v18_upgrades.py` and updated tool-count assertions across Community test suites for 30 tools, offline pre-research safety, `reuse_hints`, CDP anti-close preservation, and zero private leaks.

---

## [v1.7.1] - 2026-12-28（补齐前端源码）

### 新增
- **前端源码入仓**：新增 `web-studio/`（React + TypeScript + Vite，69 个文件），
  与预构建产物 `web/dist/` 并存。此前仓库只有 minified 产物，改 UI 或审计前端只能逆向。
- `docs/FRONTEND_SOURCE.md`：构建、替换运行目录、本地 dev 代理的完整步骤。

### 说明
- `web/dist/` 仍是默认运行产物，**不需要 Node 环境**；只有改前端时才需要 `npm run build`。
- `node_modules/`、`web-studio/dist/`、`*.tsbuildinfo` 均不入仓。

### 质量
- 源码与运行产物同源同版本；本版不改后端与执行链。

---
## [v1.7.0] - 2026-12-20（可复用素材库、多 Key 轮换池、会话自动清洗入库、双层删除审批护栏与对话草稿隔离）

### 新增与升级
- **全新零依赖「素材库（ResourceVault）」引擎与工作台页面（`core/resource_vault.py`、`web/studio_bridge.py`、`web/dist/`）**：
  - 纯 Python 标准库 + SQLite WAL + Windows DPAPI 加密存储，支持四大独立板块集中管理可跨站复用的资产：
    1. **验证服务**：支持 YesCaptcha / 2Captcha / CapSolver 及自定义 HTTPS 接口，提供单条编辑与余额/连通测试；
    2. **外部接口与多 Key 轮换池**：预置 Firecrawl / Jina Reader / ScrapingBee / Apify / Tavily / Exa / SerpAPI / GitHub API / Cloudflare API，支持多 Key 批量粘贴导入、按可用性与冷却状态自动轮换、批量启停与删除，并内建回环地址与私网 SSRF 安全拦截；
    3. **主页与链接池**：支持 GitHub 主页、个人网站、社交主页与邀请码批量导入，支持跨站自由复用与同站点自动防撞重复；
    4. **常用资料与凭据**：支持虚拟卡/银行卡（含 Luhn 校验与标准化排版）、常用账号凭据、文本模板、KV 字段及纯标准库 RFC 6238 离线 2FA/TOTP 动态口令实时计算。
- **Agent 素材库直调与会话自动比对清洗入库（`core/ai_agent.py`、`docs/RESOURCE_VAULT.md`）**：
  - 内置实战工具由 24 项扩充至 **29 项**，新增 `vault_list`、`vault_pick_link`、`vault_get_item`、`vault_call_service` 与 `vault_ingest`；
  - 对话过程中直接投喂卡片、API Key、主页链接或 2FA 种子时，`vault_ingest` 自动先与库内既有 SHA-256 指纹比对去重，挑出新增项清洗排版并加密落库，支持可选连通探测（单次上限保护），全程零明文回显并在消息与审批历史中脱敏留存。
- **受控桌面读写权限与双层删除审批护栏（`core/dev_tools.py`、`core/ai_agent.py`）**：
  - 放开常规受控开发操作与用户桌面路径读写权限，减少日常流程中断；
  - 建立静态命令拦截 + Python `-I -S -X utf8` 隔离前置运行时 `DELETE GUARD` 双层删改守卫，对文件/目录删除、`os.truncate`、`sqlite3` 删表及底层 `ctypes` 绕过路径统一强制触发人工确认审批，保护本地数据与仓库安全。
- **工作台对话体验与执行契约优化（`web/dist/`、`AGENTS.md`）**：
  - 修复多会话草稿串味与切页丢草稿问题，按会话 ID 独立持久化输入草稿；新建对话后若未发送任何内容则自动惰性清理，避免空会话堆积；
  - [AGENTS.md](AGENTS.md) 补充 `§0.1 执行授权与确认纪律`，明确默认单号单并发执行口径与四类封闭停办边界，减少无效反复确认。

### 质量与验证
- 新增 `tests/test_resource_vault_ingest_comm.py` 与 `tests/test_dev_tools.py` 回归测试，并同步更新工具总数与删除守卫断言；
- 纯标准库 AST 门禁通过，跨仓脱敏扫描 **0 残留**；
- 全量回归测试 `pytest tests/ -q`：**280 passed, 0 failed**。

### English Summary
- **Zero-Dependency Encrypted ResourceVault (`core/resource_vault.py`, `web/studio_bridge.py`, `web/dist/`)**: Added a 4-section reusable asset hub backed by pure Python stdlib SQLite WAL + Windows DPAPI encryption covering Captcha Providers, External Services with multi-key rotation pools, bulk import/batch actions and loopback SSRF guards, Cross-Site Link Pools (GitHub/website/social/invite with same-site anti-reuse tracking), and Reusable Items (cards with Luhn normalization, credentials, templates, KV pairs, and offline RFC 6238 TOTP generation).
- **29 Built-in Agent Tools & Compare-First Auto-Ingest (`core/ai_agent.py`, `docs/RESOURCE_VAULT.md`)**: Expanded the Agent toolset from 24 to 29 with `vault_list`, `vault_pick_link`, `vault_get_item`, `vault_call_service`, and `vault_ingest`. Materials dropped in chat are compared against existing SHA-256 fingerprints first, deduplicated, normalized, encrypted, and optionally probed with zero plaintext echo.
- **Controlled Desktop Read/Write & Dual-Layer Delete Approval Guard (`core/dev_tools.py`, `core/ai_agent.py`)**: Opened controlled Desktop read/write while enforcing both static shell checks and an isolated `-I -S -X utf8` Python pre-hook `DELETE GUARD` so every destructive file/directory/table removal requires explicit human approval.
- **Studio Chat UX & Execution Contract (`web/dist/`, `AGENTS.md`)**: Isolated per-session input drafts across tab/page switches, auto-cleaned unused empty newly created sessions, and added `§0.1` execution authorization boundaries in `AGENTS.md`.
- **Verification**: Pure-stdlib AST gate passed, cross-edition leak scan reported `0` residuals, and full regression suite passed (`280 passed, 0 failed`).

---

## [v1.6.2] - 2026-12-19（内置工程技能全面升级与人机/受控表单分诊指南）

### 新增与升级
- **新增内置技能 `skills/captcha-and-form-guide.md`**：覆盖 `detect_captcha_widget` 验证形态分诊（可见挑战窗与隐形组件判定）、`grab_captcha_ticket` 零成本优先取票原则（严禁未经用户明确指令接入付费第三方服务）、`core/pilot.py` 与 `core/stages.py` 现代受控表单回读校验（React / Vue / Radix / Svelte 及嵌套 iFrame），以及截图出现按钮裁切时通过 `calibrate.bat`（`core/calibrator.py`）标定跨分辨率视窗几何。
- **升级 4 项内置工程技能手册**：
  - `skills/site-onboarding.md`：新增「先判界面再开发」流程，遇白屏、空表单或未渲染 SPA 空壳时调用 `view_image` 核实，确认站点暂停开放、仅限邀请、候补名单（Waitlist）或强制绑卡后立即止损；
  - `skills/failure-diagnosis.md`：补齐黑匣子截图 `view_image` 复核、连续 HTTP 403/429 全池频控停跑冷却止损，以及更换正常出口后累计 3 次以上无信坏邮箱隔离规则；
  - `skills/builtin-pools-ops.md`：补齐高频控目标站按出口类型与纯净度评分验活及失效节点批量清理（`cleanup_dead`）；
  - `skills/ledger-key-audit.md`：补齐通过 `core/exporter.py` 规范提取纯 Key 与导出下游渠道格式的指引。

### 质量
- 内置 6 项工程技能全量渲染 3208 字符，完整落入 6000 字符系统提示词预算内且全部工具名与当前 24 项内置工具一一对齐；
- 全量回归测试 `pytest tests/ -q`：**276 passed, 0 failed**，跨仓脱敏扫描 **0 残留**。

### English Summary
- **New Built-in Skill `skills/captcha-and-form-guide.md`**: Added structured guidance for `detect_captcha_widget` visibility/type triage, zero-cost-first `grab_captcha_ticket` handling (never attaching paid third-party solvers without explicit user instruction), verified controlled-input readback via `core/pilot.py` and `core/stages.py` (React/Vue/Radix/Svelte and nested iFrames), and cross-resolution window calibration via `calibrate.bat` (`core/calibrator.py`).
- **Upgraded 4 Built-in Skills**:
  - `skills/site-onboarding.md`: Added Stage-0 UI inspection (`probe_url` + `view_image`) to stop early on paused/invite-only/waitlist/card-required targets and unrendered SPA shells;
  - `skills/failure-diagnosis.md`: Added blackbox screenshot review (`view_image`), cooldown stop-loss on consecutive HTTP 403/429 rate-limit bursts, and isolation of mailboxes failing receipt 3+ times across healthy exits;
  - `skills/builtin-pools-ops.md`: Added exit-type/purity pre-verification before strict targets and `cleanup_dead` pruning for reclaimed/dead sources;
  - `skills/ledger-key-audit.md`: Added `core/exporter.py` export guidance for clean keys and downstream channel formats.
- **Verification**: All 6 skills render cleanly inside the 6000-char prompt budget (`3208` chars total); full regression suite passes (`276 passed, 0 failed`) with `0` sanitization leaks.

---

## [v1.6.1] - 2026-12-19（工程术语规范与开源文档口径统一）

### 文档与规范
- **`AGENTS.md` 工程术语规范扩充**：将 §0 的单行 7 词说明扩为总则 + 5 组场景对照（接口与协议、自动化与表单、网络与调度、报告与台账、提交与开源），明确“同一概念全文统一、标识符与枚举名不改名、规范表达不改事实、已验证须附证据”，并补充 Conventional Commits 动词口径与新增文本提交前自查要求；默认单并发与提速提醒条款保持不变。
- **多版本口径对齐**：与上游模板及 Pro 版使用同一套规范中文术语与映射方向；本版为纯文档更新，不涉及业务代码、配置与测试文件。

### English Summary
- **Engineering Terminology Section Expanded (`AGENTS.md`)**: Replaced the single-line 7-term list in §0 with general rules plus five scenario groups (interface/protocol debugging, automation and form interaction, network and proxy scheduling, logging/reports/ledgers, and commit/open-source docs). Clarified that one canonical term is used per concept, identifiers and enum names are not renamed, terminology changes never alter technical claims, and any “verified” statement requires evidence; added Conventional Commits verb conventions and a pre-commit self-check. Default single-concurrency and concurrency-request rules are unchanged. Documentation-only change; no business code, configuration, or tests were modified.

---

## [v1.6.0] - 2026-12-18（原生 Google Gemini REST 四协议 / 单轮工具 DAG 只读并发 / 标准 HAR 1.2 录制直通解析）

### 新增与升级
- **原生 Google Gemini REST 协议接入（`core/llm_client.py`、`core/llm_profiles.py`、`core/llm_context.py`）**：
  - 100% 纯 Python 标准库（`urllib.request`）新增 `format="gemini"`（自动归一 `google`、`google-gemini`、`gemini-native` 别名，默认端点 `https://generativelanguage.googleapis.com/v1beta`），升级为 OpenAI Chat / OpenAI Responses / Anthropic Messages / Google Gemini 原生 REST 四协议引擎；
  - URL 自动规整为 `:generateContent` 与 `:streamGenerateContent?alt=sse`（剥离 `models/` 前缀与意外后缀，绝不拼接 `?key=`），全程仅通过 `x-goog-api-key` 请求头鉴权，跨域重定向自动剥离并在请求日志、响应头与报错脱敏中全面遮蔽 `x-goog-api-key` 与 `AIza...` 密钥；
  - 完整支持 `systemInstruction`、连续 `tool`/`functionResponse` 与合成视觉 `user` 合并、`inlineData` 多模态图片、工具参数 Schema 递归剥离 `additionalProperties`/`$schema`/`default`、`thought: true` 实时透传 `thinking_delta`、`functionCall` + `thoughtSignature` 跨轮回传、`usageMetadata`（含 `cachedContentTokenCount` 与 `thoughtsTokenCount`）、不支持识图 400/415/422 自动 `vision_fallback` 纯文本重试、429/5xx/Cloudflare 52x 指数退避重试，以及 `/v1beta/models` 模型与 `inputTokenLimit` 自动探测。
- **单轮工具 DAG 安全只读并发调度（`core/tool_dag.py`、`core/ai_agent.py`）**：
  - 在 `SingleAgentManager` 单轮多工具循环（`len(tool_calls) > 1`）接入 `build_tool_dag` 与 `ToolDagExecutor(max_workers=4)`，仅对无副作用只读白名单工具并发加速，全部写/执行/试跑适配器/浏览器/人工审批（`ask`）工具强制串行，严守社区版单线程跑号边界；
  - 工具执行结果严格按原始 `tool_calls` 下标顺序回填 `sess.messages`，并在 `assistant` 消息中持久透传 `thought_signature`，串行加锁更新 SSE 事件、连败计次与 `pending_vision_attachments`，支持 `stop_ev` 即时取消与环依赖自动回退串行。
- **标准 HAR 1.2 录制器与 `analyze_har` 闭环直通（`core/har_recorder.py`、`core/ai_agent.py`）**：
  - 集成纯标准库 `HarBundleRecorder`（自动脱敏敏感头与请求/响应体，原子写出标准 HAR 1.2 `network.har` 与 `manifest.json`）；
  - `probe_url` 新增可选参数 `export_har` / `capture_id`，可一键录制并导出至当前会话 `captures/<id>/network.har`（保持内置工具总数 24 不变）；`analyze_har` 同步支持安全沙盒直读 `captures/<id>/network.har`（严格拦截路径穿越与符号链接越界）并产出 `BaseSiteAdapter` 与 `ProtocolAdapter` 双骨架。

### 质量
- 新增 `tests/test_t1_t3_t5_community.py`（13 项离线端到端回归测试，覆盖纯标准库 AST 门禁、零私有残留扫描、本地 `ThreadingHTTPServer` 实测 Gemini 非流式/SSE/`thoughtSignature`/`inlineData`/Schema 剥离/思考配置防误发/安全拦截 `promptFeedback.blockReason`/400 `vision_fallback`/429+522 重试/`/v1beta/models`/日志零明文密钥、DAG 真并发加速与写/审批串行及原序回填/环回退/停止取消/`RepeatFailureGuard` 并发单例与有序结算、`HarBundleRecorder` 请求头与查询串脱敏及 `captures/` -> `analyze_har` 闭环与防路径穿越）；
- 全量 `pytest tests/ -q`：**276 passed, 0 failed**，跨仓脱敏扫描 **0 残留**。

### English Summary
- **Native Google Gemini REST 4-Protocol Engine (`core/llm_client.py`, `core/llm_profiles.py`, `core/llm_context.py`)**: Added pure-stdlib `format="gemini"` support (normalizing `google`, `google-gemini`, and `gemini-native` aliases with default `https://generativelanguage.googleapis.com/v1beta`), normalizing `:generateContent` / `:streamGenerateContent?alt=sse` endpoints without `?key=` query parameters, authenticating exclusively via `x-goog-api-key` with full header/log/error redaction (`x-goog-api-key` & `AIza...`), supporting `systemInstruction`, merged `functionResponse` + synthetic vision `user` turns, `inlineData` images, recursive `additionalProperties`/`$schema`/`default` schema stripping, `thought: true` -> `thinking_delta`, `thoughtSignature` round-trip, `usageMetadata` (`cachedContentTokenCount` & `thoughtsTokenCount`), automatic 400/415/422 `vision_fallback`, 429/5xx/Cloudflare 52x exponential backoff retry, and `/v1beta/models` discovery with `inputTokenLimit`.
- **Single-Turn Tool DAG Read-Only Concurrency (`core/tool_dag.py`, `core/ai_agent.py`)**: Wired `build_tool_dag` + `ToolDagExecutor(max_workers=4)` into `SingleAgentManager` for multi-tool turns, parallelizing safe read-only tools while strictly serializing all write, exec, adapter-run, browser, and approval (`ask`) tools; backfills `sess.messages` in exact original `tool_calls` index order, preserves `thought_signature`, supports `stop_ev` cancellation, and falls back to serial execution on cyclic dependencies.
- **Standard HAR 1.2 Recorder & `analyze_har` Closed-Loop (`core/har_recorder.py`, `core/ai_agent.py`)**: Added stdlib `HarBundleRecorder` with automatic secret redaction, optional `export_har` / `capture_id` parameters on `probe_url` (keeping total tool count at 24) to save `captures/<id>/network.har`, and sandboxed `captures/` path resolution in `analyze_har` (blocking path traversal and symlink escapes) outputting both `BaseSiteAdapter` and `ProtocolAdapter` skeletons.
- **Verification**: Added `tests/test_t1_t3_t5_community.py`; full regression suite passes (`276 passed, 0 failed`), pure-stdlib AST gate passes, and cross-edition leak scan reports `0` residuals.

---

## [v1.5.9] - 2026-12-18（端到端多模态识图 / `view_image` 看图工具 / 三协议视觉编码与自动纯文本降级 / 会话上传与分叉媒体隔离）

### 新增与升级
- **三协议端到端多模态识图引擎（`core/llm_context.py`、`core/llm_client.py`）**：
  - 零第三方依赖新增纯标准库 PNG / JPEG / WebP / GIF 魔数嗅探与真实宽高解析，全面阻断伪装扩展名上传；
  - 打通 **OpenAI Chat**（`image_url`）、**OpenAI Responses**（`input_image`）与 **Anthropic Messages**（`image` Base64 块 + 连续 `user`/`tool_result` 合并 + Prompt Cache 断点兼容）三协议多模态载荷编码；
  - 请求日志与 Trace 脱敏自动折叠大段 Base64 图片载荷（含内嵌 data URI 与内部图像字段），绝不撑爆日志缓冲；
  - 针对不支持识图的纯文本模型返回明确 HTTP 400 / 415 / 422 报错（排除工具参数 Schema 与 HTTP Header 误判），同步与流式链路均自动剥离图片重试一次并推送 `vision_fallback` 提醒。
- **会话图片安全上传、按需水合与只读 `view_image` 工具（`core/ai_agent.py`、`web/server.py`、`web/studio_bridge.py`）**：
  - 新增会话图片上传与沙盒读取接口（支持 PNG/JPEG/WebP/GIF、5MB 上限、同名递增去重不覆盖历史图、严格防路径穿越与符号链接越界、`Cache-Control: no-store` 与 `X-Content-Type-Options: nosniff`，保持 `REGISTERHUB_API_TOKEN` 鉴权一致）；
  - 主对话（含空闲发送、`steer`、`queue`、纯图直发）与 `/btw` 旁路全面支持附带图片，会话 JSON 仅持久化轻量图片引用（零 Base64 落盘），发往模型前按需水合最近最多 6 张图（主循环与 `/btw` 达步数上限收尾总结同步水合），Token 估算与上下文压缩对图片安全定额不虚膨；
  - 新增第 24 项内置只读工具 `view_image`，支持查阅会话 `uploads/`、`captures/`、标准会话文件 URL、裸文件名、失败快照 `results/snapshots/*.png` 与含 `@`/`+` 邮箱命名的 `results/errors/*/screenshot.png`，并在当步全部 `tool` 回复之后注入单条合成视觉 `user` 轮（对 UI / 导出 / 回溯严格隐藏），保障三协议零 400。
- **Studio 前端图文交互与演示站同步（`web/dist`）**：
  - 主对话与 `/btw` 侧边栏均支持粘贴、拖拽、按钮选图、纯图直发、缩略图点击放大灯箱预览以及无副作用 Blob URL 回收；
  - 全站会话图片与黑匣子修站横幅缩略图统一经 `<SessionImage>` 鉴权加载，开启 Web Token 后无 401 裂图，静态演示站同步走 `fetch -> Blob URL` 离线预览。

### 稳定性修复
- **分叉会话完整继承媒体文件（`core/ai_agent.py::fork_session`）**：分叉时自动复制原会话 `uploads/` 与 `captures/` 目录并递归重写 `messages`/`events`/`ui_events`/`uploads` 中的会话图片 URL 与路径，删除原会话后分叉副本依然可读可水合，失败自动回滚清理。
- **上传同名防覆写与路径归一化**：同名上传自动递增 `-1`/`-2` 后缀并保留全部历史上传记录；文件名连续双点（如 `a..b.png`）安全归一化不再被沙盒二次拦截。

### 质量
- 新增 `tests/test_multimodal_vision.py`（12 项端到端回归用例，覆盖纯标准库 AST 门禁、零私有残留扫描、三协议编码、同步/流式降级、上传去重与安全沙盒、分叉继承、`/btw` 与 `max_steps` 收尾水合、上下文压缩安全）；
- 全量 `pytest tests/ -q`：**263 passed, 0 failed**，跨仓脱敏扫描 **0 残留**。

### English Summary
- **End-to-End 3-Protocol Multimodal Vision (`core/llm_context.py`, `core/llm_client.py`)**: Added zero-dependency pure-stdlib PNG/JPEG/WebP/GIF magic-byte sniffing and dimension parsing; implemented multimodal encoding across OpenAI Chat (`image_url`), OpenAI Responses (`input_image`), and Anthropic Messages (`image` base64 with consecutive `user`/`tool_result` merging and Prompt Cache safety); folded base64 payloads in audit logs; and added automatic single-retry plain-text fallback (`vision_fallback`) on vision-unsupported HTTP 400/415/422 errors for both sync and streaming calls.
- **Session Image Uploads, On-Demand Hydration & Read-Only `view_image` Tool (`core/ai_agent.py`, `web/server.py`, `web/studio_bridge.py`)**: Added sandboxed image uploads (5MB cap, magic-byte validation, incremental `-1`/`-2` deduplication, `a..b.png` normalization, `no-store`/`nosniff` headers, and API token parity); enabled images and pure-image sends across main chat (`send_message`, `steer`, `queue`) and `/btw` with zero base64 persisted to JSON and on-demand hydration of the latest 6 images (including `max_steps` wrap-ups); added read-only tool #24 `view_image` supporting `uploads/*`, `captures/*`, session file URLs, bare filenames, `results/snapshots/*.png`, and email-named `results/errors/*/screenshot.png`, injecting one synthetic visual `user` turn strictly after all `tool` replies.
- **Session Fork Media Isolation & Studio UI (`core/ai_agent.py`, `web/dist`)**: `fork_session` now copies `uploads/` & `captures/` with transactional rollback and rewrites session media URLs/paths so forked sessions remain self-contained after deleting the parent; synced updated Community Studio UI (`web/dist`) with paste/drag/upload, pure-image send, lightbox previews, and authenticated `<SessionImage>` thumbnails across chat, `/btw`, and blackbox autofix banners.
- **Verification**: Full regression suite passes (`263 passed, 0 failed`), pure-stdlib AST import gate passes, and cross-edition leak scan reports `0` residuals.

---

## [v1.5.8] - 2026-12-17（旁路无限步 ReAct / 思考块全链路收进工具包 / 流式与隔离修复 / 全站前端焕新）

### 新增与升级
- **旁路提问升级为无限步受控 ReAct 与显式停止（`core/ai_agent.py`、`web/studio_bridge.py`）**：
  - `/btw` 旁路提问从无工具单轮问答升级为默认无限步全工具 ReAct 通道（同步接口保底 24 步），通过 `_SideSessionProxy` 与主会话消息序列完全隔离，避免污染主上下文；
  - 新增 `POST /api/agent/sessions/{sid}/side-question/stop` 显式停止接口、10 秒 SSE 心跳保活与客户端断连即停机制，并在删除会话（`delete_session`）时同步终止运行中的旁路流；
  - 补齐整步结算的死循环/护栏熔断、`max_tokens` 截断耗尽安全退出（防止误执行半截工具参数）以及流式 `tool_end` 事件的 `output` 字段透传。
- **思考块全链路收进工具包与 8 类标签状态机（`core/llm_context.py`、`web/dist`）**：
  - 升级流式思考标签状态机，覆盖 8 类思考/推理标签解析与剥离；主对话与旁路提问的推理过程全链路归拢至可折叠工具包内，正文区域零思考文本外溢。
- **iCloud HME 发件人还原与四级验证链接排序（`core/mail_builtin.py`）**：
  - 修复缺失 `Date` 头邮件排序异常（归零兜底），新增 iCloud Hide My Email 发件人地址还原与四级魔法验证链接优先级排序，提升收信提码与验证链接提取准确度。

### 稳定性与安全修复
- **LLM 流式工具名去重与 Cloudflare 52x 退避重试（`core/llm_client.py`）**：
  - 修复 OpenAI 兼容流式分片回传同名工具时工具名重复拼接畸变的问题；
  - 补齐多形态 `reasoning` 字段、OpenAI Responses `output_item.done` 与 Anthropic `signature_delta` 透传；
  - 新增 HTTP 429、5xx 与 Cloudflare `520-526` 瞬断错误指数退避重试。
- **空会话 `seq=0` 首消息不丢与服务端稳态加固（`web/studio_bridge.py`、`web/server.py`）**：
  - 修复空会话 `max_seq` 初始化为 `0` 导致首条 `seq=0` 消息被吞的问题（改为 `-1`）；
  - 独立留存 `ui_events` 保留 `llm_notice`，防止超过 500 条事件环形缓冲截断提示；
  - 补齐附件上传白名单与严格 base64 校验、Job SSE 防满队列死锁与慢消费淘汰，以及 `stream-ticket` 单次消费防重放。
- **逐号独立 `BrowserContext` 与 SSRF 守卫修复（`core/runner.py`）**：
  - 改为逐号新建独立 `BrowserContext`，彻底避免多号连续执行串 Cookie 与本地存储；
  - 强制初始化 `owns_context` 并在关闭时从已安装守卫集合中 `discard`，消除 CPython 内存地址复用导致跳过 SSRF 路由守卫的隐患；`direct` 模式不再错误套用环境变量代理。
- **站点筛选导出修复（`core/exporter.py`、`web/studio_bridge.py`）**：
  - 修复按站点维度筛选导出账号台账与金库资产时过滤条件失效的问题。
- **全站前端 28 文件修复与中英文切语言零重载（`web/dist`）**：
  - 同步最新纯净社区版 Studio 前端构建产物，涵盖全站 28 个前端模块修复、思考块折叠归拢以及顶栏中英文一键热切零页面重载。

### 质量
- 新增旁路 ReAct、思考状态机、流式重试、空会话 `seq=0`、独立上下文与导出筛选全套回归用例；
- 全量 `pytest tests/ -q`：**251 passed, 0 failed**，纯标准库顶层导入门禁全绿，跨仓脱敏扫描 **0 残留**。

### English Summary
- **Unlimited-Step Side-Question ReAct, Heartbeat & Explicit Stop (`core/ai_agent.py`, `web/studio_bridge.py`)**: Upgraded `/btw` side questions from single-turn no-tool replies to an unlimited-step tool-enabled ReAct loop (24-step cap for sync calls) isolated via `_SideSessionProxy`, with `POST /api/agent/sessions/{sid}/side-question/stop`, 10s SSE heartbeats, client-disconnect abort, session-delete cancellation, per-step loop/guard circuit breaking, safe `max_tokens` truncation exit, and `tool_end` `output` propagation.
- **Thinking-Block Consolidation & 8-Tag State Machine (`core/llm_context.py`, `web/dist`)**: Deployed an 8-tag streaming thinking state machine and folded all main-thread and side-question reasoning inside collapsible tool packs with zero raw thinking leakage into assistant replies.
- **OpenAI Streaming Tool-Name Deduplication & Cloudflare 52x Retry (`core/llm_client.py`)**: Fixed duplicated OpenAI streaming tool-name concatenation, completed multi-shape `reasoning`, Responses `output_item.done`, and Anthropic `signature_delta` passthrough, and added exponential backoff retries for HTTP 429/5xx and Cloudflare 520-526 responses.
- **Empty-Session `seq=0` Fix & Server Hardening (`web/studio_bridge.py`, `web/server.py`)**: Fixed empty-session `max_seq` (`-1`) so initial `seq=0` events are never dropped, preserved `llm_notice` in separate `ui_events` outside the 500-event ring buffer, enforced upload allowlists and strict base64 checks, prevented full-queue Job SSE deadlocks, and enforced single-use stream tickets.
- **Per-Account `BrowserContext` Isolation & SSRF Guard Fix (`core/runner.py`)**: Created an isolated `BrowserContext` per account to prevent cookie/storage cross-contamination, initialized `owns_context` with guard-set `discard` on close to eliminate CPython `id()` reuse bypassing SSRF routes, and ensured `direct` mode ignores env proxies.
- **Site Export Filtering & Mail Engine Fixes (`core/exporter.py`, `core/mail_builtin.py`)**: Fixed per-site filtering for ledger/vault exports; added zero-fallback sorting for missing `Date` headers, iCloud Hide My Email sender restoration, and 4-tier magic verification link ranking.
- **Frontend Bundle (28 Files) & Zero-Reload i18n (`web/dist`)**: Shipped updated Community Studio assets fixing 28 frontend modules with zero-reload ZH/EN switching.
- **Verification**: Full regression suite passes (`251 passed, 0 failed`), stdlib-only import gate passes, and cross-edition leak scan reports `0` residuals.

---

## [v1.5.7] - 2026-12-17（安全与稳定性热修：SSRF 闭环 / Git 命令收紧 / 护栏迁移 / 住宅代理对齐）

### 安全加固
- **混合取票器双层 SSRF 防护（`core/ticket.py`）**：
  - `detect_captcha_widget` 与 `grab_ticket` 入口直接执行 `validate_public_http_url` 校验（直连开启 DNS 解析校验，经代理时仍严格拒绝内网/回环/云元数据/非 `http(s)` 字面地址）；
  - `_new_page()` 为 Playwright 上下文挂载与 `core/runner.py` 同口径的 `context.route("**/*", ...)` 与 `route_web_socket("**/*", ...)` 拦截器，阻断 30x 重定向及页面脚本探测回环/私网/云元数据。
- **受控开发命令与核心文件边界收紧（`core/dev_tools.py`）**：
  - `_validate_git_command` 将无参全局选项改为严格白名单 fail-closed 拒绝（阻断 `--attr-source`、`--config-env` 及任意未知全局参数）；
  - 对 `-C` / `--git-dir` / `--work-tree`（含 `=` 与短连写）做工程根目录边界校验，拒绝 `..` 跨仓逃逸；
  - 扩展 `-c` 危险配置拦截（覆盖 `pager.`、`filter.`、`protocol.`、`difftool.`、`mergetool.`、`core.askpass`/`gitproxy`/`hookspath`/`sshcommand`/`editor`/`pager`/`fsmonitor`、`sequence.editor`、`diff.external`、`alias.` 及 `credential.*.helper`/`diff.*.textconv` 子节模式）；
  - 收紧 `git checkout`（拦截 `-qf` 等合并短参及 `checkout HEAD <file>` / 现有文件覆写）与 `git switch`（拦截 `-f`/`--force`/`--discard-changes`/`-C`）；将 `core/__init__.py` 纳入 `_FORBIDDEN_FILES`。
- **护栏规则平滑迁移与硬拒底线对齐（`core/ai_agent.py`）**：
  - `load_guard_rules()` 对存量 `results/agent_guard_rules.json` 按 `rule_id` 增量补齐新增默认 `ask` 规则（`rule_confirm_dev_command`/`rule_confirm_core_write`/`rule_confirm_core_patch`），保留用户已有同 ID 配置不覆盖；
  - `_BUILTIN_HARD_DENY_RULES["builtin_protect_guard_and_init"]` 正则对齐全部 7 个受保护核心安全模块。

### 稳定性修复
- **取票代理策略对齐内置池与住宅硬过滤（`core/ai_agent.py`）**：`_read_proxy_from_config()` 与 `_resolve_ticket_url_and_proxy()` 对齐 `proxy.mode="builtin"` 与 `proxy.residential_only=true`，无可用住宅节点时 fail-closed 报错，不再静默降级直连；`browser.proxy_mode="direct"` 且未设 `proxy.mode` 时不再误读陈旧 `browser.proxy`。
- **取票器单一全局时间预算与防 `NaN` 死循环（`core/ticket.py`）**：`detect_captcha_widget` 与 `grab_ticket` 共享单一 `t0` 截止时间（避免 `goto + settle` 超出预算），并对 `timeout_s`/`settle_s`/`poll_s` 增加 `math.isfinite` 钳制。
- **批量执行关闭异常隔离（`core/runner.py`）**：为 `page.close()`、`context.close()`、`browser.close()` 增加独立异常保护，单号页面崩溃不再中断后续批次或跳过 `_record_summary`。

### 质量
- 新增 P0/P1 安全与稳定性全量回归用例；全量 `pytest tests/ -q`：**234 passed**，跨仓脱敏扫描 **0 残留**。

### English Summary
- **Hybrid Ticketing SSRF & Budget Hardening (`core/ticket.py`)**: Enforced entry-level `validate_public_http_url` checks in `detect_captcha_widget` and `grab_ticket`, attached Playwright HTTP/WebSocket route SSRF guards in `_new_page()`, unified a single `t0` global deadline across `goto` + `settle`, and guarded `timeout_s`/`settle_s`/`poll_s` with `math.isfinite`.
- **Fail-Closed Git Command Validation (`core/dev_tools.py`)**: Switched git global flags to an explicit fail-closed allowlist (blocking `--attr-source`, `--config-env`, and unknown flags), bounded `-C`/`--git-dir`/`--work-tree` inside `ROOT_DIR`, expanded `-c` dangerous config key/pattern blocking, tightened `checkout`/`switch` against file overwrites, and added `core/__init__.py` to `_FORBIDDEN_FILES`.
- **Guard Migration & Ticketing Proxy Alignment (`core/ai_agent.py`)**: Incrementally merged missing default `ask` guard rules for existing `agent_guard_rules.json` without overwriting user overrides, aligned `builtin_protect_guard_and_init` across all 7 protected core modules, and aligned ticketing proxy resolution with `proxy.mode="builtin"`, fail-closed `residential_only`, and clean `direct` handling.
- **Runner Close Isolation (`core/runner.py`)**: Wrapped `page.close()`, `context.close()`, and `browser.close()` individually so a crashed page never aborts a batch or skips `_record_summary`.
- **Verification**: Full test suite passes (`234 passed`) with zero desanitization residuals.

---

## [v1.5.6] - 2026-12-16（合规下线：卡号/CVV 生成工具）

### 移除
- **`/api/tools/card` 接口下线**：该接口曾按 BIN + Luhn 算法批量生成卡号、有效期与 CVV。
  现统一返回 **HTTP 410**（`removed: true`），不再生成任何卡号/CVV；`_luhn_complete()` 一并删除。
- **静态工作台入口移除**：`web/static/index.html` 的「Luhn 测试卡」标签与面板、`app.js` 的生成/复制逻辑全部删除。

### 说明
- 预构建前端 `web/dist` 为编译产物（仓库内无前端源码），其工具页仍留有该按钮；点击会收到 410 提示「已移除」，
  不再具备生成能力。下一次前端重建后该入口会彻底消失。
- 移除原因：卡号生成与账号注册框架的定位无关，开源分发会带来合规与风控风险；
  去掉后主流程（注册/接码/取票/台账）不受影响。

### 质量
- 相关测试改为断言 410（`test_web_lite.py` / `test_audit_fixes_20261126.py`）；
- 全量 `pytest tests/ -q`：**159 passed**。

---
## [v1.5.5] - 2026-12-15（开发期权限包：受控写码 / 台账追加 / 会话直读 / 白名单命令）

### 新增能力（5 个 Agent 工具，工具总数 16 → 21）
- **`write_core_file`**：受控写入 `core/*.py`、`tests/*.py`、`scripts/*.py`、`docs/*.md|json`、`scratch/**`、`.github/workflows/*.yml`、`bin/*.ps1` 与根级工程文件；
  写 `.py` 前做语法编译校验，覆写前自动留 `.bak`，原子落盘。
- **`patch_core_file`**：定点替换（同一白名单），命中多处需 `replace_all`，改完重新编译校验，语法错误直接拒绝。
- **`append_ledger`**：只允许向 `results/**/*.txt|jsonl` **追加**，跨进程加锁、自动去重、绝不覆盖。
- **`read_session_transcript`**：按 `session_id` 直读会话完整对话（分页 + 关键字），不必翻 `results/agent_sessions`。
- **`run_dev_command`**：白名单命令 python/pytest/git/node/pnpm/npm/npx；不开 shell（拒绝管道与重定向），`git push/remote/clean/reset` 明确禁止。

### 仍然永久禁写（红线）
- `core/ai_agent.py`（工具自身）、`data/`（内置池 SQLite）、`config/`、`results/` 整文件覆盖；
- `AGENTS.md` 类红线文档；根目录除白名单外的文件。

### 质量
- 新增 `tests/test_dev_tools.py` 21 项（写入/备份/语法校验/越权拦截/补丁唯一性/台账去重/会话分页/命令白名单）；
- 工具数量规格锁同步 16 → 21；全量 `pytest tests/ -q`：**159 passed**。

---
## [v1.5.4] - 2026-12-15（熔断接线 + 批次体检）

### 新增
- **同参数熔断真正接线**：`_execute_tool_call_guarded()` 包住唯一工具分发点；
  同工具 + 同参数 + **同适配器源码指纹**，30 分钟内失败 3 次即拒绝原样重试，
  返回「改参数 / 换出口 / 换站」的下一步。
  - 熔断键混入 `sites/<name>.py` 的 sha → **改完脚本重跑不会被误熔断**；
  - `REGISTER_FAILURE_GUARD=0` 可整体关闭；熔断器异常一律降级为原逻辑。
- **批次体检 `core/run_summary.py`**：每批结束汇总 `results/metrics.jsonl`，
  追加 `results/batch_summary.jsonl` 并在日志打印一行「批次体检」：
  成号率 / 均耗 / p50 / p95 / `wait_mail` p95（全部与仅成功）/ 失败原因 Top5。
  - 没有 `wait_mail` 数据时会明确提示「失败多发生在收信前」，避免误判邮件系统。

### 文档
- README 增加「免费过盾与跑后体检」一节（取票判据、metrics 判读、`residential_only` 行为）；
- README_EN 同步一句指引。

### 质量
- 新增 `tests/test_guard_and_summary.py` 8 项（阈值熔断不再执行 / 环境变量关闭 /
  代码指纹变化重置 / 成功清零 / 摘要统计 / 无数据安全 / 摘要落盘与日志 / 无 wait_mail 提示）；
- 全量 `pytest tests/ -q`：**138 passed**。

---
## [v1.5.3] - 2026-12-14（阶段耗时 + 住宅硬过滤）

### 新增
- **阶段耗时 `core/stages.py`**（轻量、无依赖）：线程隔离收集器 + `stage_timer` +
  `record_metric()`；Runner 每号自动 append `results/metrics.jsonl`，含
  `attempt` 与 `wait_mail` 两段。
  - `mail_client.poll_for_verification_code / poll_for_verification_link` 已打点，
    所以「失败号是不是在等信上白等」一眼可见；
  - 埋点异常一律吞掉，绝不阻断跑号。
- **住宅硬过滤 `proxy.residential_only`**：开启后只用住宅条目，池里没有住宅就**报错**而不是
  静默退回机房；`_select_runtime_entries()` 为纯函数便于测试。

### 为什么是这两个
- 阶段耗时解决「假失败不可诊断」：没有 `wait_mail` 数据时，窗口长短只能靠猜；
- 住宅过滤解决「机房 IP 100% 403」：只排序不硬过滤救不了这类站（实测过）。

### 质量
- 新增 `tests/test_stages_and_residential.py` 9 项（累加 / 异常记账 / 线程隔离 /
  指标落盘 / 落盘失败不抛 / 住宅过滤三分支 / 默认不过滤）；全量 `pytest tests/ -q`：**130 passed**。

---
## [v1.5.2] - 2026-12-14（混合取票 + 盾存在性探测）

### 新增
- **`core/ticket.py`**：两个独立入口，纯 Python、无新增依赖（优先 Patchright / 回退 Playwright，优先真 Chrome）：
  - `detect_captcha_widget(url)`：判断页面是否存在可取票的人机盾，返回
    `ticket / request-fingerprint / none` 三分支建议 + `markers` + `sitekey`；
    **带 SPA 沉降轮询**（首屏盾是后挂的，不轮询会误判无盾）；
  - `grab_ticket(url)`：真机过盾取 `token` / `cf_clearance` / `cookies` / `ua`，
    拿不到就 `ok=false`（fail-closed，绝不当成功）。
- `docs/HYBRID_TICKETING.md`：判据、调用示例、协议侧三件套（UA / Cookie / token）、
  四条硬约束（票绑 IP / 绑 UA / 300s / 一票一次）、通道优先级。

### 实测依据
- 2026-12-14 对某 SPA 目标站验证：先探测得 `turnstile=True → ticket`，
  再取票拿到 794 字符 Turnstile token（20.7s，住宅出口），证明纯协议 403 可用混合取票通过；
- 同一站不加沉降轮询时会误判 `none`，因此轮询是必需项而不是优化项。

### 质量
- 新增 `tests/test_ticket.py` 7 项（三分支建议 / SPA 轮询 / token 路径 / 仅 clearance /
  fail-closed 等）；全量测试见发布记录。

---
## [v1.5.1] - 2026-12-14（同参数熔断 + 实测校准笔记 + CI BOM 门禁）

### 新增
- **同参数重复失败熔断** `core/failure_guard.py`：同工具 + 同参数 + 同代码指纹，
  30 分钟内失败 3 次即拒绝原样重试，并给出「改参数 / 换出口 / 换站」的下一步；
  熔断键混入适配器 sha，改完脚本重跑不会误熔断。本版以**可接入模块**形式提供，
  由上层调度按需包装（开源版未强制接线，避免影响既有跑号路径）。
- `docs/CALIBRATION_NOTES.md`：26 个真实号得到的可复用数值——等信窗口 P95 9.2s → 30s、
  住宅出口 vs 机房出口的成功率差距（0/12 → 全成）、IP 中枢挂掉时的日志特征、失败形态统计。

### 工程
- CI 增加「文件头 BOM 门禁」：`*.py` 带 BOM 会让 `ast.parse` 类检查误红，提交即拦。

### 质量
- 新增 `tests/test_failure_guard.py` 6 项（阈值 / 成功清零 / 参数独立 / 键序 / 代码指纹 / 窗口过期）。

---
## [v1.5.0] - 2026-12-08（AI 会话分叉回溯、验证码可见性诊断与同出口代理辅助）

### 核心新增
- **AI Agent 会话分叉、回溯重编与归档检索**：
  - `core/ai_agent.py`、`web/server.py` 与 `web/studio_bridge.py` 新增会话置顶（`pinned`）、归档收纳（`archived`）、标签（`tags`）、关键词搜索与多维排序（`?q=&sort_by=&include_archived=`）；
  - 新增从任意消息节点分叉独立新会话（`POST /api/agent/sessions/{id}/fork`）与从用户消息节点回溯重编（`POST /api/agent/sessions/{id}/rewind`），并在 Web Studio 对话页配套回合大纲与快捷菜单。
- **黑匣子 HTML 报错提取与探测器双通道分流**：
  - `tool_read_failures` 新增 `_extract_html_error_clues()`，自动剥离 `head/script/style` 并提取黑匣子 HTML 弹窗告警（`page_alerts`）与可见正文尾部；
  - `core/inspector.py` 与 `tool_probe_url` 新增 `DOM_CAPTCHA_SCANNER_JS`、`classify_captcha_visibility()`（区分 `visible_challenge` / `visible_widget` / `invisible` / `script_only`）与 `classify_route_advice()`（`fast` 与 `guarded` 双通道建议）；
  - `tool_read_adapter` 新增 `keyword` 关键词上下文搜索。
- **公网上游代理解析与同出口打码字段工具**：
  - `core/solver.py` 新增纯标准库 `public_ip_of_host()`、`resolve_public_upstream()` 与 `build_solver_proxy_fields()`，用于 DoH 公网 A 记录解析与同出口代理字段转换。
- **公共演示站同步**：同步更新在线交互演示站（`registerhub-demo`）至 `v1.5.0`，完整支持会话归档筛选、标签检索、分叉（`/fork`）、回溯（`/rewind`）及新版回合大纲界面。

### 质量验证
- 新增 5 项功能回归测试，全量 `pytest tests/ -q` **108/108 通过**（含纯标准库导入门禁）。

---

## [v1.4.0] - 2026-11-30（全端中英文双语自动切换、AI 流式死循环熔断与稳定性加固）

### 核心新增
- **全量中英文双语界面（自动识别 + 顶栏一键热切）**：
  - Web Studio 首次打开自动按浏览器语言（`navigator.language`）呈现简体中文或英文界面（零首屏闪烁），右上角新增 `中 / EN` 一键热切按钮（0px 位移、不刷页面、不中断当前会话），偏好弹窗同步提供 `跟随浏览器 / 简体中文 / English` 三态持久化开关；
  - 覆盖全部页面、侧边栏、命令面板、聚光灯向导、登录页、内置双池（含 ProxyLane 预设）、Token 消耗看板与弹窗提示，并同步更新在线交互演示站（`registerhub-demo`）全套 44 个模拟接口与 SSE 流式回复双语支持。
- **AI Agent 流式死循环熔断与断流自动续跑（纯 Python 标准库）**：
  - 新增零外部依赖 `core/stream_loop_guard.py` 接入 OpenAI Chat / Anthropic Messages / OpenAI Responses 三协议流式读取，实时识别闭合标签风暴、尾句复读与思考膨胀并秒级熔断释放连接，同时自动剥离跨轮历史 `reasoning_content` 防止污染后续轮次；
  - 会话循环捕获 `loop_aborted` 后下发临时 `stream_reset` 并自动轻推重试（最多 3 次，不写脏历史、不断 `/goal`），中途可重试网络断流支持指数退避自动续跑（`3s -> 7s -> 15s`），单渠道首 token 前瞬态 SSL/EOF 断连支持 `0.8s -> 2.0s -> 4.0s` 最多 3 次退避重试（绝不重试 4xx 或手动停止）。
- **Studio 对话交互细节打磨**：
  - 用户消息气泡新增「复制」与「编辑」按钮（一键回填修改指令并保留 `/goal` 前缀）、持久化忙碌期排队/纠偏模式、修复思考强度弹窗首次展开横向滑入动画。
- **人机验证防误点与 OAuth 异常跳转中止**：
  - `core/solver.py` / `core/pilot.py` 跳过不可见 reCAPTCHA、零尺寸组件与疑似 GitHub/Google/Microsoft/Apple OAuth 登录按钮，新增自定义 `turnstile-token` 隐藏域支持与点击冷却（5s），命中异常 OAuth 跳转立即中止轮询。

### 质量验证
- 新增 31 项稳定性回归测试，全量 `pytest tests/ -q` **103/103 通过**（含纯标准库导入门禁）。

---

## [v1.3.2] - 2026-11-30（ProxyLane 原生住宅代理预设与文档规范更新）

### 新增与更新
- **内置代理池原生集成 ProxyLane 住宅预设**：在 Studio「代理池 ➔ 添加代理 ➔ 动态住宅网关」新增 `ProxyLane` 开箱即用模板，支持 `us / eu / asia.gw.proxylane.dev:10000` 网关地址自动生成按次隔离的 Sticky Session 独立出口 IP，同步补全后端模板解析与在线演示站预设。
- **官方赞助支持展示与免责声明边界对齐**：在中英文 README 新增亮暗主题自适应 ProxyLane 赞助支持栏位及社区首单 8 折码 `REGHUB20`，并同步修订中英文 `DISCLAIMER` 第 7.3 条与第 11.1 条，明确开源社区版永久免费边界、官方赞助合作与商业版授权声明。

---

## [v1.3.1] - 2026-11-28（门面与体验全面打磨）

### 修复与增强
- **修复 `/api/services/proxies/import` 兼容桥接**：将旧代理批量导入路由桥接至内置加密代理池（`BuiltinProxyStore`），彻底消除 404 断链。
- **统一全链路版本号**：`core.__version__`、`/health`、`/api/meta`、`/api/console/meta` 及在线演示站统一对齐当前发布版本。
- **零竞态自动拉起浏览器（`--web --open`）**：新增轻量免鉴权 `GET /health` 探针，`run_web.bat` / `run_web.sh` 升级为调用 `python main.py --web --open`，等待本地 `/health` 返回 HTTP 200 后再打开浏览器，彻底告别低配机盲等误弹“无法访问”。
- **补齐 CLI `--from-har` 协议提炼入口**：支持命令行直接解析浏览器导出的 `.har` 文件并输出纯协议骨架（`python main.py --from-har cap.har --site my_site --har-out sites/my_site.py`）。
- **文档与实景图全面刷新**：更新中英文 README（补齐 Token 消耗看板、自适应思考条、脱敏接力单与最新 72 项测试数据），刷新新版仪表盘与独立单屏 Token 消耗实景截图，并新增本 `CHANGELOG.md`。

---

## [v1.3.0] - 2026-11-27（独立单屏「Token 消耗」看板与永久小时账本）

### 核心新增
- **独立单屏「Token 消耗」全景看板（`/usage`）**：提升至左侧「资源与资产」一级菜单，桌面端锁定单屏零外层滚动，支持 `24h / 近 7 天 / 近 30 天 / 全部`、`按日 / 按时`、`Token 量 / 参考费用 / 调用次数` 与按渠道/模型双向交叉筛选；内置分层堆叠柱状图、缓存省流测算、近 12 周 GitHub 风格日历热力图、按模型/渠道/会话多维排行、一键跳往调用日志过滤与 CSV / JSON 导出。
- **永久小时级用量账本（`core/llm_usage.py`）**：基于跨进程文件锁 + `.tmp` 原子替换落盘 `results/llm_usage_hourly.json`，支持按字节偏移游标自动增量回填历史 `results/llm_calls.jsonl`，不受调用日志上限与重启影响。
- **仪表盘新增第 4 卡「LLM Token 消耗 (7日)」**：实时展示近 7 日总 Token、今日增量、缓存命中率与省流估算，点击直达 `/usage`。

---

## [v1.2.1] - 2026-11-27

- 还原视窗标定台原版 6 色半透明彩色玻璃叠层质感。

---

## [v1.2.0] - 2026-11-27

- **按厂商原生能力自适应的思考强度条与渠道实测**：支持 OpenAI GPT-5 / Claude / Gemini / DeepSeek / Qwen / GLM 原生思考档位自动适配与一键探测缓存。
- **脱敏接力单与单渠道凭据导出**：支持 AI 会话一键生成脱敏接力单（含脱敏统计）与导入续跑，支持单渠道 URL / Key 导出。
- 优化 AI 对话会话顶栏窄屏排布与思考块紧凑尺寸；修复社区版思考能力探测参数名、本地端点判定与成号判定边界缺陷。

---

## [v1.1.0] - 2026-11-26

- 完整开放零 Docker **内置加密邮箱池**（Outlook OAuth2 / iCloud 链接 / 通用 IMAP + 工业级验证码提取）与 **内置代理池**（静态 / 动态住宅网关 / API 提取源 + IP 纯净度打分）。
- AI Agent 升级至 16 项实战工具 + 5 套可编辑 Skills，支持 `/goal`、`/btw`、`/compact`、排队纠偏、步级检查点回滚与安全审批护栏。

---

## [v1.0.0 ~ v1.0.4] - 2026-11-24 ~ 2026-11-26

- 发布零依赖 Studio 可视化工作台（`:18886`）、三协议流式 AI 对话、离线 OpenCV 拼图滑块、跨分辨率 6 套视窗标定与开源纯前端在线演示站。
