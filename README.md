# CardmonyOS
没有限制、无须等待、完全免费的《炉石传说》卡牌制作工具

## 本地渲染服务与群机器人

- `render-service/`：本地 HTTP 渲染服务（Node + Playwright），接收文字稿返回卡牌 PNG。
- `astrbot_plugin_cardrender/`：AstrBot 插件，用 `/卡` 指令调用上面的服务。

两者都需要先在本机执行 `npm run build` 产出 `dist/`。详细说明见各自目录下的 README。

## 一键启动（Windows）

双击 `启动全部.bat`：

1. 启动 `render-service`（隐藏窗口，日志在 `render-service/logs/`）；
2. 等 `http://127.0.0.1:8788/health` 通过；
3. 运行 `D:\DSH Workspace\qqbot\启动机器人.bat`。

停止用 `停止全部.bat`。

- `启动全部.bat -Watch` 会额外守护渲染服务（进程退出后自动重启）。
- 路径可通过参数覆盖：`scripts\start-all.ps1 -ProjectDir "..." -BotDir "..."`。
- 开机自启：把 `启动全部.bat` 的快捷方式放进 `shell:startup` 即可。
- 首次使用前，先在本目录 `npm run build`，并在 `render-service` 里执行 `npm install` 与 `npx playwright install chromium`。
