---
name: captcha-and-form-guide
description: 常见人机验证形态分诊、受控表单交互回读与视窗标定规范
---

# 人机验证分诊、表单回读与视窗规范

1. **先判验证形态再选路线**：遇到 Turnstile / hCaptcha / reCAPTCHA 时，先调用 `detect_captcha_widget` 核实组件类型与可见/隐形形态（`iframe` 尺寸与挑战帧）。
2. **按需选择验证方案**：默认优先走零成本真实 Chrome 离屏取票（`grab_captcha_ticket`）或半自动人工协同，严禁未经用户明确指令擅自接入付费第三方验证服务；遇到可见图形挑战且未配置外部服务时，如实汇报验证形态并交由人工确认。
3. **现代受控表单回读校验**：针对 React / Vue / Radix / Svelte 受控输入框易回清、Portal 下拉菜单或嵌套 iFrame 表单，优先复用 `core/pilot.py` 与 `core/stages.py`，填完后必须做 `input_value()` / `is_checked()` 独立回读校验，严禁靠固定 `sleep` 盲等。
4. **跨分辨率视窗防裁切**：若截图（`view_image`）显示弹窗或按钮超出视口，引导用户运行根目录 `calibrate.bat`（`core/calibrator.py`）标定窗口几何配置后再复测。
