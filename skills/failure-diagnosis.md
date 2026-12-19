---
name: failure-diagnosis
description: 按四象限快速排查失败日志、黑匣子截图与代理/邮箱根因
---

# 失败日志四象限诊断与止损

1. 并行调用 `read_failures(limit=20)` 与 `check_infra(check_ip_score=false)` 获取近期失败记录、故障快照与代理/邮箱池余量；存在截图路径时调用 `view_image` 确认真实弹窗或告警文案。
2. 按四象限归因：
   - **收不到验证码**：排查邮箱池状态与出口 IP 频控；同一邮箱在更换正常出口后仍累计 3 次以上无信时，用 `manage_builtin_mail` 标记隔离，避免持续卡死队列。
   - **账号已存在 / 邮箱域受限**：在脚本中显式标为失效跳过，必要时切换内置邮箱池（Outlook / IMAP）替代临时域。
   - **人机挑战与出口频控**：核对 `channel="chrome"` 与出口纯净度；若近期多轮连续出现 HTTP 403/429 或全池频控阻断，立即停止连续重试，提示等待冷却或更换纯净出口池。
   - **页面超时 / 选择器变更**：结合 `probe_url`、`view_image` 与 `patch_adapter` 精准修正选择器并复测。
3. 修复后必须调用 `run_adapter_once` 实测复核，确认真实凭据落盘后再汇报完成。
