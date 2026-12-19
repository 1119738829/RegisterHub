---
name: site-onboarding
description: 新站从零探测、编写 BaseSiteAdapter 适配器并单线程闭环试跑
---

# 新站从零探测与闭环落地

1. **先判界面再开发**：调用 `update_plan` 拆分 4~5 步计划，先用 `probe_url` 探测目标页表单、接口与防护特征；遇白屏、空表单或未渲染单页应用（SPA）空壳，配合 `view_image` 核实真实画面，若站点显示暂停开放、仅限邀请、候补名单（Waitlist）或强制绑卡，立即如实汇报止损，禁止盲写脚本。
2. **按步选型（协议优先 ➔ 无头优先 ➔ 混合取票）**：能用标准 HTTP 协议完成的步骤不走重型浏览器填表；复用 `core/adapter.py`、`core/pilot.py`、`core/stages.py`，查阅骨架或签名请调 `read_adapter(name="_template")` 或 `read_core_file`。
3. **邮箱与人设规范**：自动兼容内置邮箱池（`BuiltinPoolMailClient`）、临时邮或 IMAP；人设姓名与 Handle 使用高离散真人化组合，避免固定格式聚类。
4. **严禁伪造成功**：使用 `write_adapter` / `patch_adapter` 写入 `sites/<name>.py`，严禁在 `api_key` 等凭据字段写入 `"Active"` / `"OK"` 等占位符，且必须校验真实进入工作区而非候补页。
5. **单线程闭环验活**：默认单线程调用 `run_adapter_once` 试跑 1 条用例，核对退出码、`accounts_delta` 并调用 `verify_accounts` 复核落盘凭据；失败时立即调用 `read_failures` 与 `view_image` 定位根因并迭代复测。
