<h1 align="center">RegisterHub</h1>

<p align="center">
  <b>万能注册机模板 · 注册一切</b><br>
  <i>从站点探测、流程适配到产物回读，把一次性脚本变成可复用的账号生命周期工作流。</i>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-22272e.svg?style=flat-square" alt="License"></a>
  <a href="DISCLAIMER.zh.md"><img src="https://img.shields.io/badge/Disclaimer-Legal%20Terms-red.svg?style=flat-square" alt="Disclaimer"></a>
  <a href="https://www.python.org/"><img src="https://img.shields.io/badge/Python-3.10%2B-3776ab.svg?style=flat-square&logo=python&logoColor=white" alt="Python Version"></a>
  <a href="https://playwright.dev/"><img src="https://img.shields.io/badge/Playwright-Engine-2EAD33.svg?style=flat-square&logo=playwright&logoColor=white" alt="Playwright"></a>
  <a href="tests/"><img src="https://img.shields.io/badge/Tests-355%20Passing-brightgreen.svg?style=flat-square" alt="Tests"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/Release-v1.9.0-0969da.svg?style=flat-square" alt="Release"></a>
  <a href="https://waw666waw666.github.io/registerhub-demo/"><img src="https://img.shields.io/badge/Live%20Demo-在线交互演示-10b981.svg?style=flat-square" alt="Live Demo"></a>
  <a href="#开发者社区与交流"><img src="https://img.shields.io/badge/QQ%20交流群-1130324020-12B7F5.svg?style=flat-square&logo=tencentqq&logoColor=white" alt="QQ Group"></a>
  <a href="https://discord.gg/6PrcSSQBUr"><img src="https://img.shields.io/badge/Discord-加入社区-5865F2.svg?style=flat-square&logo=discord&logoColor=white" alt="Discord"></a>
</p>

<p align="center">
  <a href="./README.md">简体中文</a> |
  <a href="./README_EN.md">English</a> |
  <a href="./CHANGELOG.md">更新日志</a> |
  <a href="https://waw666waw666.github.io/registerhub-demo/">在线交互演示 (Live Demo)</a> |
  <a href="#社区开源版-vs-pro-商业旗舰版-open-core">社区版 vs Pro</a> |
  <a href="#开发者社区与交流">开发者社群</a>
</p>

<p align="center">
  <a href="https://waw666waw666.github.io/registerhub-demo/">
    <img src="docs/screenshots/01-dashboard.png" alt="RegisterHub Studio 仪表盘总览" width="100%">
  </a>
</p>

<p align="center">
  <b>探测 → 选型 → 适配 → 回读</b><br>
  用一个工作台管理协议、表单、邮箱、浏览器与验证证据；从在线演示开始，也可以直接进入本地开发。
</p>

---

## 赞助支持 (Sponsors)

<p align="center">
  <a href="https://dashboard.eleproxy.com/login/register?icode=355845" target="_blank" rel="noopener noreferrer">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sponsor-eleproxy-zh-dark.png">
      <img alt="ELEproxy：7200 万住宅 IP / 1800 万移动 IP，单价低至 0.35 美元/GB，注册领取免费流量" src="docs/assets/sponsor-eleproxy-zh-light.png" width="100%">
    </picture>
  </a>
</p>

<p align="center"><a href="https://dashboard.eleproxy.com/login/register?icode=355845" target="_blank" rel="noopener noreferrer">ELEproxy</a> 已内置于「内置代理池 ➔ 动态住宅网关」预设，提供 7200 万住宅 IP 与 1800 万移动 IP，单价低至 0.35 美元/GB，注册领取免费流量。</p>

<p align="center">
  <a href="https://www.zhizhuip.com/?ref=RegisterHub&mkt_unit=onecs" target="_blank" rel="noopener noreferrer">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sponsor-zhizhuip-zh-dark.png">
      <img alt="zhizhuip：自建海外节点，住宅IP覆盖全球230+国家和地区，可申请免费测试" src="docs/assets/sponsor-zhizhuip-zh-light.png" width="100%">
    </picture>
  </a>
</p>

<p align="center"><a href="https://www.zhizhuip.com/?ref=RegisterHub&mkt_unit=onecs" target="_blank" rel="noopener noreferrer">zhizhuip</a> 已内置于「内置代理池 ➔ 动态住宅网关」预设，自建海外节点，住宅 IP 覆盖全球 230+ 国家和地区，可申请免费测试。</p>


---

## 为什么选择 RegisterHub？

RegisterHub 不是绑定单站的脚本，而是一套面向账号生命周期工作流的可复用开发底座：

- **Studio 工作台与多设备远程访问**：本地零密码直连或 `--host 0.0.0.0` 远程部署，内置 PBKDF2 本地鉴权、跨重启多设备会话管理、2 分钟本地 SVG 二维码快登、手机端响应布局与 PWA 独立应用支持，配合全局总览 SSE 实时同步任务日志与失败现场。
- **AI Agent（31 工具）**：集成 `pre_research` 三库预研、`search_github_repos` 公开仓库只读技术检索、`write_adapter` / `patch_adapter` 写时 `reuse_hints` 复用提示、会话权限模式（`standard` / `full_access` + 一键 `approve_all` + 拒批纠偏意见）、Python AST + 运行时双层删除护栏，以及 `/btw` 排队/插队/附件支线问答与主站锁定自动命名。
- **协议优先与 CDP 防误关**：能走 HTTP 就不强依赖浏览器；外接 AdsPower / BitBrowser / MoreLogin / Chrome `--cdp` 时仅关闭本轮新建标签页，严格保留用户既有窗口与标签页。
- **内置资源池**：邮箱、代理（原生内置 **ELEproxy** / **zhizhuip** 动态住宅网关预设）、素材库和 Token 用量都有独立入口，敏感数据按本地规则加密保存。
- **可复核收口**：产物、服务端回读、失败证据和运行指标分开记录，不用页面文案代替结果。

详细能力见 [前端重建说明](docs/FRONTEND_SOURCE.md)、[素材库说明](docs/RESOURCE_VAULT.md) 和 [进阶配置与 CLI 速查](#进阶配置与-cli-命令速查)。

---

## 界面实景画廊

> 以下截图均采自纯前端模拟演示站，零真实凭据泄露。[**免安装在线实操试玩 (Live Demo)**](https://waw666waw666.github.io/registerhub-demo/)

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/01-dashboard.png" alt="仪表盘总览" />
      <p align="center"><b>仪表盘总览（暗色主题）</b>：全站 KPI（含近 7 日 Token 消耗卡片）、14 日趋势图与 Key 分布</p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/07-token-usage.png" alt="Token 消耗全景看板" />
      <p align="center"><b>独立单屏 Token 消耗看板（`/usage`）</b>：分层趋势图、缓存省流测算、12 周热力图与会话排行</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/02-agent-chat.png" alt="全自主 AI 对话" />
      <p align="center"><b>全自主 AI 对话</b>：协议探测 ➔ 写适配器 ➔ 试跑闭环，实时缓存与自适应思考强度条</p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/03-fleet.png" alt="站点任务舰队" />
      <p align="center"><b>站点任务舰队（亮色主题）</b>：按站精准归属、Key (N) 直达、文件定位与单线程试跑</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/04-builtin-mail.png" alt="内置邮箱池与实时提码" />
      <p align="center"><b>内置邮箱池 + 实时收件箱提码</b>：Outlook / iCloud / IMAP 混合纳管与验证码高亮复制</p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/05-builtin-proxies.png" alt="内置代理池与 IP 打分" />
      <p align="center"><b>内置代理池 + IP 纯净度打分</b>：静态 / 动态住宅网关 / API 提取源与 S/A 级测活</p>
    </td>
  </tr>
</table>

---

## 30 秒极速上手

### 方式 A：交给 AI 一句话全自动部署（最推荐）

克隆仓库后，在 **Cursor / Claude Code / Windsurf / Gemini CLI** 中打开 `RegisterHub` 目录，直接发送：

```text
@SETUP_FOR_AI.md 请阅读此文档，全自动为我完成当前机器的环境探测、配置装配与健康验收。
```

AI 将自动安装依赖、嗅探本地代理端口、生成 `config.json`、跑通单测和离线靶场并汇报状态。

### 方式 B：3 条命令打开 Web 可视化工作台

```bash
# 1. 克隆仓库并安装 Python 依赖
git clone https://github.com/waw666waw666/RegisterHub.git
cd RegisterHub
pip install -r requirements.txt

# 2. 安装浏览器内核（可选再执行 `pip install patchright` 自动开启零 Runtime.enable 隐匿）
playwright install chromium

# 3. 启动零依赖 Web 工作台（就绪后自动打开浏览器，Windows 也可双击 run_web.bat）
python main.py --web --open
# 或手动访问 http://127.0.0.1:18886
```

### 方式 C：3 秒纯离线基线自测（无需网络与代理）

```bash
python main.py doctor       # 运行真机可执行体检（Python / OpenCV / Chrome / 读写权限）
python main.py --run demo   # 3 秒跑通离线靶场，产物原子落盘至 results/accounts.txt
```

---

## 系统架构与目录拓扑

```mermaid
flowchart LR
    UI["Studio SPA 工作台<br/>(:18886 暗/亮双主题)"] --> CTRL["零依赖控制平面<br/>server.py + studio_bridge.py"]
    CLI["CLI / 外部 AI IDE<br/>main.py + AGENTS.md + CLAUDE.md"] --> CTRL

    CTRL --> AGENT["全自主 AI Agent<br/>31 工具 · pre_research · GitHub 预研 · 权限分级 · DAG 并发 · 6 Skills"]
    CTRL --> RUNNER["确定性单线程调度器<br/>StandardRunner + 视窗防切割"]
    CTRL --> POOLS["本地加密双池 (零 Docker)<br/>SQLite WAL + DPAPI"]

    AGENT --> RUNNER
    POOLS --> MAIL["内置邮箱池<br/>Outlook / iCloud / IMAP + 提码引擎"]
    POOLS --> PROXY["内置代理池<br/>静态 / 住宅网关 / API + IP 打分"]

    RUNNER --> ENGINE["执行与隐匿层<br/>Chrome / Patchright · CDP · OpenCV"]
    ENGINE --> LEDGER["原子台账与导出<br/>accounts.txt + accounts_meta.json<br/>Bitwarden / CSV / JSON"]
```

<details>
<summary><b>展开查看完整仓库目录结构</b></summary>

```text
RegisterHub/
├── core/
│   ├── adapter.py         # 抽象适配器基类 (BaseSiteAdapter) 与生命周期契约
│   ├── ai_agent.py        # 纯标准库单线程自主 AI Agent（31 工具 / 权限分级 standard|full_access / AST+运行时双层删除护栏 / 全局总览 SSE / /btw 队列与附件 / pre_research / reuse_hints / DAG 并发 / 素材库直调）
│   ├── github_research.py # 纯标准库 GitHub 公开仓库只读检索器（自动脱敏查询词 / 代理自适配 / 可选 Token 鉴权）
│   ├── pre_research.py    # 社区版三库分离预研引擎（文档与技能 / 现有 sites/*.py 元数据 / core/* 组件与可选 GitHub 仓库检索）
│   ├── knowledge_reuse.py # 写时静态 AST 复用检查器（面向 core.locks / core.pilot / core.solver / core.identity / core.ticket / core.resource_vault 输出非阻塞 reuse_hints）
│   ├── github_components.py # 纯标准库离线优先开源组件依赖核对与可选公开元数据评估器
│   ├── resource_vault.py  # 零依赖四板块加密素材库（验证服务/外部接口多 Key 轮换池/主页池/常用资料与卡片）与自动比对清洗入库引擎
│   ├── har_recorder.py    # 标准 HAR 1.2 录制与敏感头/体自动脱敏打包器（直通 analyze_har）
│   ├── tool_dag.py        # 单轮工具调用 DAG 依赖调度与安全只读并发执行器（纯标准库）
│   ├── dev_tools.py       # 受控开发期工具（源码读写 / 台账追加 / 会话直读 / 白名单命令）
│   ├── failure_guard.py   # 同参数+源码/配置指纹重复失败熔断器
│   ├── stream_loop_guard.py # 流式死循环熔断与退化思考标签清理
│   ├── ticket.py          # 真机盾存在性探测与混合取票器（Turnstile / cf_clearance）
│   ├── stages.py          # 线程隔离阶段耗时打点（attempt / wait_mail）与 metrics.jsonl 落盘
│   ├── run_summary.py     # 单批次跑后体检摘要与 batch_summary.jsonl 持久化
│   ├── llm_client.py      # 四协议（OpenAI Chat / Responses / Anthropic / Google Gemini 原生 REST）真 SSE 流式客户端与遥测
│   ├── llm_context.py     # 多厂商模型上下文窗口与原生思考强度能力推断/实测引擎
│   ├── llm_profiles.py    # 多模型供应商与 API Key 轮询配置管理
│   ├── llm_usage.py       # 永久小时级 Token 用量账本 (JsonHourlyUsageStore)、游标回填与省流估算
│   ├── session_handoff.py # 会话脱敏接力单 (Handoff) 生成、凭据剥离与导入解析
│   ├── mail_builtin.py    # 零 Docker 内置邮箱池（SQLite WAL + DPAPI + 工业级验证码提取）
│   ├── proxy_builtin.py   # 零依赖内置代理池（静态 / 动态住宅网关 / API 提取源）
│   ├── ip_scorer.py       # 出口 IP 住宅属性与风控纯净度评分器
│   ├── runner.py          # 调度引擎、内置代理自动解析、CDP 外接防误关保护、黑匣子快照与按站归属持久化
│   ├── pilot.py           # 拟人按键动力学 (human_type) 与智能交互守门员
│   ├── stealth.py         # 原生 Chrome / Patchright 环境自洽引擎与 CDP 桥接器
│   ├── inspector.py       # 启发式 DOM 表单探测器 (FormInspector)
│   ├── solver.py          # OpenCV 双通 Canny 缺口匹配与三次贝塞尔轨迹规划器
│   ├── identity.py        # 高离散多国真实人设与合规密码发生器
│   ├── mail_client.py     # 三通道自适应退避免费临时邮箱客户端
│   ├── imap_mail.py       # 零依赖单账号 IMAP 与 BuiltinPoolMailClient
│   ├── calibrator.py      # 跨分辨率 6 套对称视窗布局与防切割缩放标定器
│   ├── locks.py           # 跨进程文件排他锁与原子写原语
│   ├── secrets.py         # Windows DPAPI 凭据加密与全链路日志脱敏
│   ├── net_guard.py       # 公网防 SSRF 安全校验守卫
│   ├── doctor.py          # 真执行环境健康诊断套件
│   ├── scaffold.py        # 适配器自动探测与脚手架生成引擎
│   └── exporter.py        # Bitwarden / 1Password / CSV / JSON 标准资产导出器
├── skills/                # 6 套内置可在线编辑 AI Agent 工程技能 (*.md)
├── sites/                 # 纯净示范适配器（_template / demo_site / automation_exercise）
├── web/                   # 纯标准库 HTTP/SSE 后端 (server.py / studio_bridge.py) 与前端产物 (dist/)
├── docs/                  # 视窗标定文档与界面实景截图
├── tests/                 # 自动化单元与回归测试套件
├── CHANGELOG.md           # 版本演进与更新日志
├── AGENTS.md              # AI 协同工程军规与五段式汇报契约
├── CLAUDE.md              # Claude Code 自动加载入口
├── SETUP_FOR_AI.md        # AI 一句话全自动装环境验收协议
├── main.py                # 统一命令行与 Web 调度入口
└── run_web.bat / run.bat  # Windows 一键启动脚本 (CRLF)
```

</details>

---

## AI 协同开发新站（双玩法）

### 玩法一：直接在 Web 工作台「AI 对话」直跑
在「AI 引擎」填入任意 OpenAI / Anthropic / Google Gemini 原生 API Key，打开「AI 对话」粘贴目标注册 URL（可开启 **`目标直通 /goal`**），内置 Agent 会按以下工程链路自动闭环：

1. **计划与三库预研**（`update_plan` / `pre_research`）➔ **深度探测**（`probe_url` / `analyze_har` / `run_scratch_python`）；
2. **协议优先选型**：能纯 HTTP 协议直打就不开重型浏览器；需填表再用无头/真机 Chrome；
3. **写码与安全校验**：通过 `write_adapter` / `patch_adapter` 写入 `sites/<name>.py`，自动过 AST 语法检查、反假 `Active` 拦截、返回非阻塞 `reuse_hints` 复用建议并落盘步级检查点（随时一键回滚）；
4. **单线程实跑与自愈**：调用 `run_adapter_once` 实跑 1 号 ➔ 若失败读 `read_failures` 精准归因修复 ➔ 用 `verify_accounts` 核验落盘凭据 ➔ 输出五段式高信号战报。

### 玩法二：配合外部 AI IDE（Cursor / Claude Code / Windsurf / Gemini）
仓库已内置 [AGENTS.md](AGENTS.md) 与 [CLAUDE.md](CLAUDE.md)。**面对复杂多步向导站，最稳的方法是先自己手跑通一次，把关键步骤与截图发给 AI**：

```text
请参考 AGENTS.md，帮我把刚才手动跑通的注册流程写成 sites/example_site.py 并本地试跑验收：
目标网址：https://example.com/signup
1. 填邮箱和密码，点 Create Account；
2. 弹出 Cloudflare Turnstile 勾选通过；
3. 邮箱收到 6 位验证码回填提交；
4. 进控制台 API Keys 点 Create New Key，提取 sk-xxxx 落盘。
```

---

## 内置示范适配器 & 官方独立实战派生矩阵

主仓库保持 **100% 纯净（零商业站点硬编码）**，开箱自带 `demo`（离线 Base64 靶场）、`automation_exercise`（公开多步测试靶场）和 `_template` 标准模板。  
高频平台的完整实战方案已解耦为 6 个独立开源仓库，开箱即用：

| 独立开源实战项目 | 核心架构与技术特性 | 仓库直达 |
| :--- | :--- | :--- |
| **[TokenRouter Register](https://github.com/waw666waw666/tokenrouter-register)** | **100% 纯协议（零浏览器）** · Cap.js PoW + GoCaptcha 纯 Python 求解 + GraphQL/new-api 双鉴权提取 `sk-` 并在线验活 `/v1/models` | [GitHub 仓库](https://github.com/waw666waw666/tokenrouter-register) |
| **[TokenHarbor Register](https://github.com/waw666waw666/tokenharbor-register)** | **100% 纯协议（零浏览器）** · Next.js Server Action 动态哈希自愈 + 临时邮/IMAP 接码 + 自动解锁 `:free` 路由并在线验活 `thk_live_` Key | [GitHub 仓库](https://github.com/waw666waw666/tokenharbor-register) |
| **[Deepgram Register](https://github.com/waw666waw666/deepgram-register)** | 官方 **$200 免费额度** · reCAPTCHA v2 穿透 + 纯 REST 协议秒级签发 40 位 API Key | [GitHub 仓库](https://github.com/waw666waw666/deepgram-register) |
| **[100MilionSeek Register](https://github.com/waw666waw666/100milionseek-register)** | **每日 1 亿 Tokens 免费额度** · Turnstile 穿透 + 免收信秒出 Key + 裂变接力 | [GitHub 仓库](https://github.com/waw666waw666/100milionseek-register) |
| **[AMD AI Dev Register](https://github.com/waw666waw666/amd-register)** | AMD 官方 AI 开发者计划 · Akamai 遥测自洽 + OneTrust 弹窗穿透 | [GitHub 仓库](https://github.com/waw666waw666/amd-register) |
| **[Coarena Register](https://github.com/waw666waw666/coarena-register)** | **OAuth 后 100% 协议提 Key** · 会话捕获 + 纯 REST 条款签署与每日额度秒验 | [GitHub 仓库](https://github.com/waw666waw666/coarena-register) |

---

## 社区开源版 vs Pro 商业旗舰版 (Open-Core)

开源社区版已完整开放零依赖 Web 工作台、全自主流式 AI Agent、内置加密双池与全部核心引擎，**个人学习研究与单路开发 100% 免费够用**。若你需要多并发批跑、无人值守补货与团队级网关纳管，可选择 **AutoRegister Pro**：

| 能力维度 | RegisterHub 开源社区版 v1.9.0（永久免费） | AutoRegister Pro v3.11.0 商业旗舰版 |
| :--- | :--- | :--- |
| **Web 工作台、远程访问与 AI Agent** | ✅ 完整开放（31 工具 / `search_github_repos` 公开仓库预研 / 权限分级 `standard`\|`full_access` + AST 删除护栏 / 全局总览 SSE / `/btw` 队列与附件 / `--host 0.0.0.0` 多设备鉴权与 2 分钟扫码快登 / 移动端 PWA / `/usage` 看板 / DAG 并发 / HAR 1.2 / 素材库 / 6 Skills / 主站锁定命名与接力单） | ✅ 完整开放 + **35 AI 工具** + **全链路路由选型与证据门禁** + 三库 `pre_research` + `reuse_hints` + CDP 防误关加固 + 多站调度与多协议熔断池 |
| **内置加密邮箱池 & 代理池** | ✅ 零 Docker 完整开放（Outlook / iCloud / IMAP + 静态 / **ELEproxy & zhizhuip** 动态住宅预设 / API 提取 + CDP 防误关保护） | ✅ 完整开放 + **Cloudflare 通配企业域 Catch-all** + **受控机场订阅内核托管** |
| **多通道并发调度池 (`-c 2 / 4 / 8`)** | ❌ 仅确定性单线程串行执行 | ✅ **多通道并发调度池 + 共享待跑队列** |
| **无人值守定时 & 水位补货** | ❌ 仅手动单次触发 | ✅ **后台定时轮询 & Key 水位线自动补货调度器** |
| **失败分诊与软失败回炉** | ❌ 仅黑匣子日志与截图查看 | ✅ **自动区分死号 / 限流软失败，软失败一键原子回炉重跑** |
| **商业打码 API 协议桥接** | ❌ 仅离线 OpenCV 滑块 + 人工协同 | ✅ **原生集成 CapSolver / 2Captcha / YesCaptcha 自动取票** |
| **实时告警与下游网关纳管** | ❌ 仅本地台账 + CSV / JSON / Bitwarden 导出 | ✅ **企微 / 飞书 / Telegram / Discord 告警 + One-API / New-API / gpt-load 批量导出** |
| **多认证栈范本与极速打新** | ✅ 3 个纯净示范基准（另附 6 个独立开源派生仓） | ✅ **3 套核心对抗范本（纯协议 / OpenCV 滑块 / Clerk OTP）+ `_template.py` 标准脚手架** |

> 个人体验与单路开发，直接用本开源社区版即可；如需 **AutoRegister Pro** 演示、授权或站点定制交流，欢迎直接进群：  
> **QQ 交流群：`1130324020`** ｜ **Discord：[点击加入社区](https://discord.gg/6PrcSSQBUr)**

---
## 进阶配置与 CLI 命令速查

<details>
<summary><b>展开查看代理/邮箱双池策略与完整 CLI 命令</b></summary>

### 代理与邮箱配置策略
- **内置代理池 (`builtin`，推荐)**：在 Web 工作台「代理池」粘贴静态代理、动态住宅 Sticky Session 网关或短效 API 提取源，自动 DPAPI 加密与全量测活。亦支持直连 (`direct`)、单代理 (`proxy`) 与外部指纹浏览器 CDP 桥接。
- **内置邮箱池 (`builtin`，推荐)**：在「邮箱池」混合粘贴 Outlook OAuth2（三/四段）、iCloud 链接或通用 IMAP，导入前脱敏预览、一键验活与实时收件箱查码。
- **免费临时邮 (`tempmail`) & 单账号 IMAP (`imap`)**：零配置默认走 `DisposableMailClient` 三通道公网临时邮；也可在「系统设置」配置单账号无损收码（`BODY.PEEK[]`）。

### 常用命令行 (CLI)
```bash
python main.py --web --open                         # 启动 Web 工作台 (:18886，就绪自动打开浏览器；设 REGISTERHUB_NO_BANNER=1 静默横幅)
python main.py --web --host 0.0.0.0 --port 18886    # 远程/局域网/手机端部署（首次自动生成 16 位初始密码，支持扫码快登与 PWA）
python main.py --list                               # 查看全部已装载适配器
python main.py --scaffold my_site --url https://... # 嗅探目标表单并生成适配器骨架
python main.py --from-har cap.har --site my_site --har-out sites/my_site.py  # 从 HAR 抓包提炼纯协议骨架
python main.py --run my_site --count 1              # 单线程执行指定适配器
python main.py --run demo --cdp http://127.0.0.1:9222  # 桥接外部指纹浏览器 / 本地 Chrome
python main.py --auto-layout                        # 自动生成 6 套跨分辨率防切割视窗预设
python main.py --demo-layouts --demo-sec 8          # 真机轮播巡演 6 套视窗布局
python main.py --calibrate -c 2                     # 交互式手工微调视窗几何与缩放
python main.py export --export bitwarden            # 导出资产 (bitwarden / csv / json)
pytest tests/ -q                                    # 运行自动化单元与回归测试套件
```

</details>

---

## 免责声明与开源协议

1. **开源协议**：本项目基于 [Apache License 2.0](LICENSE) 发布。
2. **合规与免责说明**：本项目定位为**授权环境下的自动化流程测试、表单生命周期验证与 Web 工程研究工具**。严禁用于任何未授权批量注册、撞库或商业风控破坏，完整法律声明请参阅 [DISCLAIMER.zh.md](DISCLAIMER.zh.md) / [DISCLAIMER.md](DISCLAIMER.md)。

---

## 开发者社区与交流

如果你在账号工程自动化、协议逆向、AI Agent 写站适配、或 **AutoRegister Pro** 多并发部署中有交流与合作需求，欢迎加入我们的开发者社群（点一颗 **Star** 是对项目持续更新最大的支持）：

- **QQ 交流群**：`1130324020`
- **Discord 社区**：[https://discord.gg/6PrcSSQBUr](https://discord.gg/6PrcSSQBUr)
- **在线交互演示**：[https://waw666waw666.github.io/registerhub-demo/](https://waw666waw666.github.io/registerhub-demo/)
