# 前端源码与重建（web-studio）

> 社区版仓库同时提供**前端源码** `web-studio/` 与预构建产物 `web/dist/`。
> 想改 UI 或审计前端行为时直接读源码，不必逆向 minified bundle。

## 1. 目录说明

| 路径 | 内容 | 说明 |
| :--- | :--- | :--- |
| `web-studio/` | React + TypeScript + Vite 源码 | 可读、可改、可重建 |
| `web-studio/dist/` | 构建产物 | 不提交，重建后生成 |
| `web/dist/` | 实际运行的预构建产物 | `python main.py --web` 直接提供 |

## 2. 重建步骤

```bash
cd web-studio
npm install
npm run build            # tsc -b && vite build

# Windows PowerShell：替换运行目录
Remove-Item ..\web\dist -Recurse -Force
Copy-Item .\dist ..\web\dist -Recurse
```

## 3. 本地开发

```bash
cd web-studio
npm run dev              # http://127.0.0.1:5173
```

`vite.config.ts` 里 `/api` 已代理到 `http://127.0.0.1:18888`，对应后端：

```bash
python main.py --web --port 18888
```

## 4. 约定

- 前端只通过同源 `/api/**` 访问后端。
- 构建 `base: './'`，可部署在子路径。
- 分块策略见 `vite.config.ts`（react / icons / charts）。
