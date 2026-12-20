# 素材库（ResourceVault）与会话自动比对入库指南

> **适用范围**：RegisterHub 开源社区版内置零外部依赖模块 `core/resource_vault.py`（纯 Python 标准库 + SQLite WAL + Windows DPAPI / 跨平台本地加密），默认落盘 `results/resource_vault.db`。

---

## 1. 四大独立板块

| 板块 | 数据表 | 用途与典型资产 | 加密与安全边界 |
| :--- | :--- | :--- | :--- |
| **验证服务** | `captcha_providers` | YesCaptcha / 2Captcha / CapSolver / 自定义 HTTPS 验证服务 | 本地加密存储 API Key；支持并发余额检测（限 4 线程） |
| **外部接口** | `external_services` + `service_keys` | Firecrawl / Jina Reader / ScrapingBee / Apify / Tavily / Exa / SerpAPI / GitHub API / Cloudflare API 及自定义接口 | 多 Key 轮换池（active / cooldown / exhausted）；`vault_call_service` 在执行层同源注入鉴权并脱敏响应 |
| **主页链接池** | `link_pools` | GitHub 主页、个人网站、社交主页、邀请码 | 跨站复用、同站避撞（`avoid_same_site`），原子分配 |
| **常用资料与凭据** | `reusable_items` | 虚拟/测试卡、2FA TOTP 种子、可复用账号、KV 键值对、常用文本 | `account` / `totp` 密文落盘；`totp` 只返回 6 位动态口令；`secret_fp` 指纹全量去重 |

---

## 2. Agent 工具清单（5 项）

| 工具名 | 风险级别 | 功能说明 |
| :--- | :---: | :--- |
| `vault_list` | read | 浏览四大板块可用目录与余量（零明文密钥） |
| `vault_pick_link` | write | 从主页链接池原子抽取一条跨站复用链接并记使用计数 |
| `vault_get_item` | read | 读取单条常用资料（`totp` 只返 6 位口令；`card`/`account` 需 `allow_agent_read=true`） |
| `vault_call_service` | exec | 代调用素材库外部接口（支持 `{{vault:slug}}`），全程不向模型暴露密钥明文 |
| `vault_ingest` | write | 会话自动素材入库闭环：**先比对去重 -> 仅挑新增清洗排版 -> 加密入库 -> 可选重新探测** |

---

## 3. 会话自动入库流程（`vault_ingest`）

当用户在对话中直接粘贴测试卡/虚拟卡、验证服务 Key、爬虫/搜索 API Key、主页链接、邀请码、2FA 密钥或可复用账号时，Agent 自动执行：

1. **先比对去重**：读取既有指纹索引（`key_fp`、`secret_fp`、`(category, value)`）与批内双重比对，相同卡号或相同密钥无论排版差异均精确跳过；
2. **清洗与排版**：自动去除 Markdown 围栏/列表符号/URL 跟踪参数，将多行卡片自动折叠为 `CARD_NUMBER | MM/YY | CVV` 并做 Luhn 与卡组织校验，按前缀自动归类常见外部服务与验证服务；
3. **加密保存与脱敏**：密钥与卡信息加密存盘；工具返回 JSON、`tool_start` 实时事件与持久化日志均自动脱敏，不回显明文卡号、CVV 或 Key；
4. **可选重探（`probe=true`）**：对新增验证服务 Key 查余额、对新增外部接口 Key 测连通性、对新增 2FA 测口令生成（单次上限 15 把、并发上限 4 线程；传 `dry_run=true` 可仅预览差量不落库）。

---

## 4. 安全边界

- 100% 纯 Python 标准库实现，零第三方依赖；
- 所有外部接口与自定义验证服务强制 HTTPS 公网校验（防 SSRF）与同源重定向隔离；
- `vault_ingest` 为纯增量比对入库，不执行任何删除操作。
