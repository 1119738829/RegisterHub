<h1 align="center">RegisterHub</h1>

<p align="center">
  <b>Universal Registration Template · Register Everything</b><br>
  <i>From site discovery and workflow adapters to evidence-backed artifact readback, turn one-off scripts into reusable account lifecycle workflows.</i>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-22272e.svg?style=flat-square" alt="License"></a>
  <a href="DISCLAIMER.md"><img src="https://img.shields.io/badge/Disclaimer-Legal%20Terms-red.svg?style=flat-square" alt="Disclaimer"></a>
  <a href="https://www.python.org/"><img src="https://img.shields.io/badge/Python-3.10%2B-3776ab.svg?style=flat-square&logo=python&logoColor=white" alt="Python Version"></a>
  <a href="https://playwright.dev/"><img src="https://img.shields.io/badge/Playwright-Engine-2EAD33.svg?style=flat-square&logo=playwright&logoColor=white" alt="Playwright"></a>
  <a href="tests/"><img src="https://img.shields.io/badge/Tests-358%20Passing-brightgreen.svg?style=flat-square" alt="Tests"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/Release-v1.9.2-0969da.svg?style=flat-square" alt="Release"></a>
  <a href="https://waw666waw666.github.io/registerhub-demo/"><img src="https://img.shields.io/badge/Live%20Demo-Interactive%20Workbench-10b981.svg?style=flat-square" alt="Live Demo"></a>
  <a href="#community--support"><img src="https://img.shields.io/badge/QQ%20Group-1130324020-12B7F5.svg?style=flat-square&logo=tencentqq&logoColor=white" alt="QQ Group"></a>
  <a href="https://discord.gg/6PrcSSQBUr"><img src="https://img.shields.io/badge/Discord-Join%20Community-5865F2.svg?style=flat-square&logo=discord&logoColor=white" alt="Discord"></a>
</p>

<p align="center">
  <a href="./README.md">简体中文</a> |
  <a href="./README_EN.md">English</a> |
  <a href="./CHANGELOG.md">Changelog</a> |
  <a href="https://waw666waw666.github.io/registerhub-demo/">Live Interactive Demo</a> |
  <a href="#community-vs-pro-edition-open-core">Community vs Pro</a> |
  <a href="#community--support">Community</a>
</p>

<p align="center">
  <a href="https://waw666waw666.github.io/registerhub-demo/">
    <img src="docs/screenshots/01-dashboard.png" alt="RegisterHub Studio Dashboard Overview" width="100%">
  </a>
</p>

<p align="center">
  <b>Discover → Select → Adapt → Verify</b><br>
  One workbench for protocol, form, mail, browser, and evidence-backed delivery workflows.
</p>

---

## Sponsors

<p align="center">
  <a href="https://dashboard.eleproxy.com/login/register?icode=355845" target="_blank" rel="noopener noreferrer">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sponsor-eleproxy-en-dark.png">
      <img alt="ELEproxy: 72M residential IPs / 18M mobile IPs from $0.35/GB, sign up for free traffic" src="docs/assets/sponsor-eleproxy-en-light.png" width="100%">
    </picture>
  </a>
</p>

<p align="center"><a href="https://dashboard.eleproxy.com/login/register?icode=355845" target="_blank" rel="noopener noreferrer">ELEproxy</a> is a built-in preset in Built-in Proxy Pool ➔ residential gateway, offering 72M residential IPs and 18M mobile IPs from $0.35/GB. Sign up to claim free traffic.</p>

<p align="center">
  <a href="https://www.zhizhuip.com/?ref=RegisterHub&mkt_unit=onecs" target="_blank" rel="noopener noreferrer">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sponsor-zhizhuip-zh-dark.png">
      <img alt="zhizhuip: self-built overseas nodes with residential IP coverage across 230+ countries and regions, with a free trial available" src="docs/assets/sponsor-zhizhuip-zh-light.png" width="100%">
    </picture>
  </a>
</p>

<p align="center"><a href="https://www.zhizhuip.com/?ref=RegisterHub&mkt_unit=onecs" target="_blank" rel="noopener noreferrer">zhizhuip</a> is a built-in preset in Built-in Proxy Pool ➔ residential gateway, providing self-built overseas nodes with residential IP coverage across 230+ countries and regions. Free trials are available.</p>


---

## Why RegisterHub?

RegisterHub is not a single-site script. It is a reusable engineering base for account lifecycle workflows:

- **Studio workbench & multi-device remote access**: zero-password loopback startup or `--host 0.0.0.0` remote deployment with stdlib PBKDF2 auth, persistent multi-device sessions, 2-min local SVG QR quick login, mobile responsive PWA UX, and global overview SSE live sync.
- **AI Agent (31 tools)**: includes `pre_research` 3-library advisor, `search_github_repos` sanitized public repo lookup, write-time `reuse_hints`, per-session `permission_mode` (`standard` | `full_access` + 1-click `approve_all` + reject `note`), Python AST + runtime delete guard, `/btw` queue/steer/files side-questions, and primary-site-locked auto-naming.
- **Protocol-first & CDP anti-close hardening**: use HTTP where possible; when attached to AdsPower, BitBrowser, MoreLogin, or Chrome via `--cdp`, only runner-created tabs are closed while user browser windows and pre-existing tabs are strictly preserved.
- **Built-in pools**: mail, proxy (with native **ELEproxy** and **zhizhuip** residential gateway presets), ResourceVault, and token-usage analytics have dedicated controls and encrypted local boundaries.
- **Evidence-backed delivery**: artifacts, server readback, failure evidence, and metrics are recorded separately.

See the [frontend rebuild guide](docs/FRONTEND_SOURCE.md), [ResourceVault guide](docs/RESOURCE_VAULT.md), and [Advanced Configuration & CLI Reference](#advanced-configuration--cli-reference) for the full scope.

---

## Visual Tour

> All screenshots below are captured from our pure-mock interactive demo—zero real credentials exposed. [**Try the Live Interactive Demo (Zero Install)**](https://waw666waw666.github.io/registerhub-demo/)

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/01-dashboard.png" alt="Dashboard Overview" />
      <p align="center"><b>Dashboard Overview (Dark)</b>: KPIs (with 7d LLM Token card), 14-day throughput chart & Key breakdown</p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/07-token-usage.png" alt="Token Usage Analytics" />
      <p align="center"><b>Standalone Token Usage Dashboard (`/usage`)</b>: Stacked trends, cache savings, 12-week heatmap & rankings</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/02-agent-chat.png" alt="Autonomous AI Agent" />
      <p align="center"><b>Autonomous AI Agent</b>: Probe ➔ Write Adapter ➔ Trial Run with adaptive thinking effort & live telemetry</p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/03-fleet.png" alt="Site Fleet Tasks" />
      <p align="center"><b>Site Fleet Tasks (Light)</b>: Per-site attribution, Key (N) shortcut, file explorer reveal & single-thread runs</p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/04-builtin-mail.png" alt="Built-in Mail Pool & Inbox OTP" />
      <p align="center"><b>Built-in Mail Pool + Live Inbox OTP</b>: Outlook / iCloud / IMAP management & 1-click OTP copy</p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/05-builtin-proxies.png" alt="Built-in Proxy Pool & IP Scoring" />
      <p align="center"><b>Built-in Proxy Pool + IP Scoring</b>: Static / Residential Gateways / API feeds & S/A purity grading</p>
    </td>
  </tr>
</table>

---

## 30-Second Quickstart

### Option A: One-Sentence Auto-Bootstrap via Your AI IDE (Recommended)

Clone the repository, open `RegisterHub` in **Cursor / Claude Code / Windsurf / Gemini CLI**, and send:

```text
@SETUP_FOR_AI.md Follow this protocol to probe my host environment, install dependencies, configure config.json, and verify tests + demo.
```

### Option B: Launch the Zero-Dependency Web Workbench

```bash
# 1. Clone and install Python dependencies
git clone https://github.com/waw666waw666/RegisterHub.git
cd RegisterHub
pip install -r requirements.txt

# 2. Install Playwright browser binaries (optional: `pip install patchright` for zero-Runtime.enable stealth)
playwright install chromium

# 3. Start Web Workbench (auto-opens browser once /health is ready; or double-click run_web.bat on Windows)
python main.py --web --open
# Or open http://127.0.0.1:18886 manually
```

### Option C: 3-Second Offline Verification (No Network Needed)

```bash
python main.py doctor       # Executable diagnostics (Python / OpenCV / Chrome / FS)
python main.py --run demo   # 3s offline target verification -> results/accounts.txt
```

---

## Architecture

```mermaid
flowchart LR
    UI["Studio SPA Workbench<br/>(:18886 Light & Dark)"] --> CTRL["Zero-Dep Control Plane<br/>server.py + studio_bridge.py"]
    CLI["CLI & External AI IDEs<br/>main.py + AGENTS.md + CLAUDE.md"] --> CTRL

    CTRL --> AGENT["Autonomous AI Agent<br/>31 Tools · pre_research · GitHub Research · Permissions · DAG · 6 Skills"]
    CTRL --> RUNNER["Deterministic Single-Thread Runner<br/>StandardRunner + Anti-Clip Zoom"]
    CTRL --> POOLS["Encrypted Local Pools (Zero Docker)<br/>SQLite WAL + DPAPI"]

    AGENT --> RUNNER
    POOLS --> MAIL["Built-in Mail Pool<br/>Outlook / iCloud / IMAP + OTP Engine"]
    POOLS --> PROXY["Built-in Proxy Pool<br/>Static / Residential / API + IP Scorer"]

    RUNNER --> ENGINE["Stealth Execution Layer<br/>Chrome / Patchright · CDP · OpenCV"]
    ENGINE --> LEDGER["Atomic Ledger & Exports<br/>accounts.txt + accounts_meta.json<br/>Bitwarden / CSV / JSON"]
```

<details>
<summary><b>Expand repository layout</b></summary>

```text
RegisterHub/
├── core/
│   ├── adapter.py         # BaseSiteAdapter contract & lifecycle hooks
│   ├── ai_agent.py        # Pure-stdlib autonomous single-thread AI Agent (31 tools / permission_mode / AST+runtime delete guard / overview SSE / /btw queue & files / pre_research / reuse_hints / DAG concurrency / ResourceVault)
│   ├── github_research.py # Pure-stdlib sanitized read-only GitHub public repo lookup (proxy fallback & optional token upgrade)
│   ├── pre_research.py    # 3-library pre-research advisor (docs/skills, sites/*.py metadata, core/* components & optional GitHub lookup)
│   ├── knowledge_reuse.py # Static AST write-time reuse advisor emitting non-blocking reuse_hints for core.locks/pilot/solver/identity/ticket/resource_vault
│   ├── github_components.py # Stdlib offline-first dependency & optional public GitHub metadata evaluator
│   ├── resource_vault.py  # Zero-dep encrypted 4-section ResourceVault (captcha / multi-key service pool / links / items & cards) + compare-first auto-ingest
│   ├── har_recorder.py    # Standard HAR 1.2 recorder & secret-redacting bundle exporter (feeds analyze_har)
│   ├── tool_dag.py        # Single-turn tool-call DAG dependency scheduler & read-only concurrent executor (stdlib)
│   ├── dev_tools.py       # Guarded dev tools (core code write/patch, ledger append, transcript reader, allowlisted commands)
│   ├── failure_guard.py   # Repeat-failure circuit breaker with code/config fingerprint salt
│   ├── stream_loop_guard.py # Streaming loop breaker & degenerate thinking-tag sanitizer
│   ├── ticket.py          # Real-browser captcha detector & hybrid ticket grabber (Turnstile / cf_clearance)
│   ├── stages.py          # Thread-isolated stage timers (attempt / wait_mail) & metrics.jsonl recorder
│   ├── run_summary.py     # Per-batch health summary & batch_summary.jsonl logger
│   ├── llm_client.py      # 4-protocol SSE streaming client (OpenAI Chat / Responses / Anthropic / Gemini REST) + telemetry
│   ├── llm_context.py     # Multi-vendor context window & adaptive thinking capability engine
│   ├── llm_profiles.py    # Multi-provider & multi-key profile manager
│   ├── llm_usage.py       # Permanent hourly Token ledger (JsonHourlyUsageStore), cursor backfill & cost estimator
│   ├── session_handoff.py # Redacted session Handoff export & import parser
│   ├── mail_builtin.py    # Zero-Docker built-in mail pool (SQLite WAL + DPAPI + OTP extractor)
│   ├── proxy_builtin.py   # Zero-dep built-in proxy pool (Static / Residential / API feeds)
│   ├── ip_scorer.py       # Exit IP residential attribution & risk purity scorer
│   ├── runner.py          # Single-thread runner, proxy resolver, external CDP anti-close guard, snapshots & per-site attribution
│   ├── pilot.py           # Human-kinetic typing & resilient interaction guards
│   ├── stealth.py         # Native Chrome / Patchright parity & CDP bridge
│   ├── inspector.py       # Heuristic DOM form inspector
│   ├── solver.py          # Offline OpenCV Canny puzzle solver & Bezier trajectory planner
│   ├── identity.py        # High-entropy realistic multi-locale identity generator
│   ├── mail_client.py     # Multi-provider free disposable mailbox client
│   ├── imap_mail.py       # Stdlib single IMAP & BuiltinPoolMailClient
│   ├── calibrator.py      # Cross-resolution symmetric window presets & anti-clipping zoom
│   ├── locks.py           # Cross-process exclusive file locks & atomic writes
│   ├── secrets.py         # Windows DPAPI secret storage & log redaction
│   ├── net_guard.py       # SSRF public-URL validator
│   ├── doctor.py          # Executable environment diagnostics
│   ├── scaffold.py        # Target DOM pre-inspection & adapter scaffold generator
│   └── exporter.py        # Bitwarden, 1Password, CSV & JSON credential exporter
├── skills/                # 6 editable AI Agent engineering skills (*.md)
├── sites/                 # Clean reference adapters (_template / demo_site / automation_exercise)
├── web/                   # Stdlib HTTP/SSE backend (server.py / studio_bridge.py) & SPA bundle (dist/)
├── docs/                  # Window calibration guide & UI screenshots
├── tests/                 # Automated unit & regression test suite
├── CHANGELOG.md           # Release history & version changelog
├── AGENTS.md              # Agentic engineering contract & reporting format
├── CLAUDE.md              # Claude Code auto-load instructions
├── SETUP_FOR_AI.md        # One-sentence AI bootstrap protocol
├── main.py                # Unified CLI & Web entry point
└── run_web.bat / run.bat  # Windows 1-click launchers (CRLF)
```

</details>

---

## AI Co-Development Workflows

- **Built-in Web AI Agent**: Configure any OpenAI / Anthropic / Google Gemini native provider under **AI Engine**, paste a signup URL into **AI Chat** (optionally enable **`/goal`**), and watch the agent plan -> `pre_research` -> probe -> prefer pure HTTP protocol -> AST-validate & write `sites/<name>.py` (with write-time `reuse_hints`) -> run single-thread verification -> audit failures & credentials end-to-end.
- **External AI IDEs (Cursor / Claude Code / Windsurf / Gemini)**: Root [AGENTS.md](AGENTS.md) and [CLAUDE.md](CLAUDE.md) load automatically. For complex multi-step SPAs, register once manually and share your exact steps/screenshots with the AI for deterministic first-shot accuracy.

---

## Reference Adapters & Official Standalone Derived Projects

`RegisterHub` ships clean with zero hardcoded commercial sites (`demo`, `automation_exercise`, `_template`). Production workflow implementations live in 6 decoupled, 100% self-contained open-source repositories:

| Standalone Project | Architecture & Highlights | Repository |
| :--- | :--- | :--- |
| **[TokenRouter Register](https://github.com/waw666waw666/tokenrouter-register)** | **100% Pure Protocol (Zero Browser)** · Pure-Python Cap.js PoW + GoCaptcha solvers + GraphQL/new-api `sk-` minting & live `/v1/models` check | [GitHub](https://github.com/waw666waw666/tokenrouter-register) |
| **[TokenHarbor Register](https://github.com/waw666waw666/tokenharbor-register)** | **100% Pure Protocol (Zero Browser)** · Next.js Server Action self-healing IDs + Tempmail/IMAP OTP + `:free` consent unlock & live `thk_live_` verification | [GitHub](https://github.com/waw666waw666/tokenharbor-register) |
| **[Deepgram Register](https://github.com/waw666waw666/deepgram-register)** | Official **$200 USD Free Credits** · reCAPTCHA v2 clearance + pure REST 40-char API key minting | [GitHub](https://github.com/waw666waw666/deepgram-register) |
| **[100MilionSeek Register](https://github.com/waw666waw666/100milionseek-register)** | **100M Tokens/day Free Allowance** · Turnstile clearance + instant on-page key extraction + referral loop | [GitHub](https://github.com/waw666waw666/100milionseek-register) |
| **[AMD AI Dev Register](https://github.com/waw666waw666/amd-register)** | Official AMD AI Developer Program · Akamai telemetry parity + OneTrust modal clearance | [GitHub](https://github.com/waw666waw666/amd-register) |
| **[Coarena Register](https://github.com/waw666waw666/coarena-register)** | **Post-OAuth Pure REST Key Minting** · Session capture + pure protocol terms acceptance & quota check | [GitHub](https://github.com/waw666waw666/coarena-register) |

---

## Community vs Pro Edition (Open-Core)

The open-source Community Edition includes the full zero-dependency Studio UI, autonomous streaming AI Agent, and encrypted built-in Mail & Proxy pools—**100% free for personal research and single-thread workflows**. For high-throughput multi-concurrency, unattended scheduling, and team operations, check **AutoRegister Pro**:

| Capability | RegisterHub Community v1.9.2 (Apache 2.0 Free) | AutoRegister Pro v3.12.1 Edition |
| :--- | :--- | :--- |
| **Studio Workbench, Remote Access & AI Agent** | ✅ Included: 31 tools (`search_github_repos` public repo research + `permission_mode` & AST delete guard + overview SSE + `/btw` queue/files + `--host 0.0.0.0` multi-device auth & 2-min QR quick login + mobile PWA + `/usage` dashboard + DAG concurrency + HAR 1.2 + ResourceVault + 6 skills + primary-site auto-naming & handoff) | ✅ Included + **36 AI tools** + **full route selection & evidence gates** + 3-library `pre_research` + `reuse_hints` + CDP anti-close hardening + multi-site orchestration & failover LLM pool |
| **Built-in Mail & Proxy Pools (Zero Docker)** | ✅ Included (Outlook / iCloud / IMAP + Static / **ELEproxy & zhizhuip** residential presets / API + CDP anti-close hardening) | ✅ Included + **Cloudflare Wildcard Catch-all** + **Managed Subscription Kernel** |
| **Multi-Worker Concurrency (`-c 2 / 4 / 8`)** | ❌ Deterministic single-thread execution only | ✅ **Multi-worker concurrent pool + shared queue** |
| **Unattended Scheduling & Watermark Refill** | ❌ Manual trigger only | ✅ **Background cron & Key-watermark auto-replenishment scheduler** |
| **Smart Failure Triage & Soft-Fail Recycle** | ❌ Blackbox logs & screenshots only | ✅ **Auto dead/soft-fail classification + 1-click atomic soft-fail recycling** |
| **Commercial Captcha API Bridge** | ❌ Offline OpenCV slider + human assist only | ✅ **Native CapSolver / 2Captcha / YesCaptcha REST bridges** |
| **Alerts & Downstream Gateway Sync** | ❌ Local ledger + CSV / JSON / Bitwarden export only | ✅ **WeCom / Feishu / Telegram / Discord alerts + One-API / New-API / gpt-load export** |
| **Multi-Auth Patterns & Onboarding** | ✅ 3 clean reference targets (+ 6 standalone OSS repos) | ✅ **3 core auth patterns (REST / OpenCV slider / Clerk OTP) + `_template.py` starter** |

> Personal workflows and single-thread development are fully covered by this free open-source edition. For **AutoRegister Pro** demos, licensing, or team deployment, join our community:  
> **QQ Group: `1130324020`** ｜ **Discord: [Join Community](https://discord.gg/6PrcSSQBUr)**

---

## Advanced Configuration & CLI Reference

<details>
<summary><b>Expand pool strategies & CLI commands</b></summary>

```bash
python main.py --web --open                         # Launch Studio Web Workbench (:18886, auto-open browser once ready)
python main.py --web --host 0.0.0.0 --port 18886    # Remote/LAN/mobile deployment (auto-generates 16-char bootstrap password, QR quick login & PWA)
python main.py --list                               # List discovered site adapters
python main.py --scaffold my_site --url https://... # Inspect target DOM & generate adapter skeleton
python main.py --from-har cap.har --site my_site --har-out sites/my_site.py  # Extract protocol skeleton from HAR capture
python main.py --run my_site --count 1              # Run single-thread execution
python main.py --run demo --cdp http://127.0.0.1:9222  # Attach external fingerprint browser / Chrome CDP
python main.py --auto-layout                        # Auto-generate 6 symmetric anti-clipping window presets
python main.py --demo-layouts --demo-sec 8          # Preview all 6 presets sequentially
python main.py --calibrate -c 2                     # Interactive window geometry & zoom calibrator
python main.py export --export bitwarden            # Export vault (bitwarden / csv / json)
pytest tests/ -q                                    # Run automated unit & regression tests
```

</details>

---

## License & Legal Disclaimer

1. **License**: Released under the [Apache License 2.0](LICENSE).
2. **Disclaimer**: RegisterHub is strictly designed for **authorized workflow testing, form lifecycle QA, and web standards research**. Abuse, credential stuffing, or unauthorized access is strictly prohibited. Full legal terms: [DISCLAIMER.md](DISCLAIMER.md) · [简体中文免责声明](DISCLAIMER.zh.md).

---

## Community & Support

If you find RegisterHub useful, please give the repo a **Star** and join our developer community for adapter tips, protocol engineering discussions, and **AutoRegister Pro** updates:

- **QQ Group**: `1130324020`
- **Discord**: [https://discord.gg/6PrcSSQBUr](https://discord.gg/6PrcSSQBUr)
- **Live Interactive Demo**: [https://waw666waw666.github.io/registerhub-demo/](https://waw666waw666.github.io/registerhub-demo/)

