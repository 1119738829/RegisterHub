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

使用 Node.js 22 或更高版本、npm 10 或更高版本。首次安装需联网或完整的本地缓存。

```bash
cd web-studio
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run build
```

`package-lock.json` 固定依赖。`npm test` 从 `tests/studio.mjs` 显式加载共享测试，涵盖聊天状态、审批、草稿和访问状态。缺少套件会报错。

`npm run build` 先编译，再通过 `postbuild` 检查入口、样式、图标和分片。不要对构建步骤设置 `--ignore-scripts`。图标来自本仓 `web-studio/public/`，不依赖旧包。可用 `node --test tests/dist.mjs` 单独复核本次产物。

构建不会切换运行中的 `web/dist/`。发布时应先备份旧包，核对完整文件集与版本，不混拷分片；`.vite/manifest.json` 仅供构建检查，不对外提供。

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
