# card-render-service

把 `src/parser.js` + 浏览器渲染页包装成本地 HTTP 服务，供 AstrBot 插件和其他项目调用。

## 前置

1. 项目根目录已构建：`npm run build`（需要产出 `dist/render.html`）。
2. Node.js 20+。

## 安装与启动

```powershell
cd render-service
npm install
npx playwright install chromium
npm start
```

默认监听 `http://127.0.0.1:8788`，只绑定本机回环地址。可用环境变量覆盖：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `8788` | 监听端口 |
| `HOST` | `127.0.0.1` | 监听地址 |
| `STATIC_DIR` | `../dist` | 渲染页与静态资源目录 |

## 接口

### `POST /render`

`Content-Type: application/json`：

```json
{ "draft": "尖塔缚魂\n3/2/2 ~死亡骑士/术士普通随从 *亡灵 蓝绿 @深暗领域\n亡语：召唤一个随从。" }
```

返回 `image/png` 二进制，响应头带 `X-Render-Ms`。

也可以直接传 `text/plain`（请求体就是文字稿），方便 curl：

```powershell
$body = "尖塔缚魂`n3/2/2 ~死亡骑士/术士普通随从 *亡灵 蓝绿`n亡语：召唤一个随从。"
Invoke-WebRequest -Uri http://127.0.0.1:8788/render -Method POST -Body $body -ContentType 'text/plain; charset=utf-8' -OutFile card.png
```

也支持直接传卡片对象：

```json
{
  "card": {
    "name": "尖塔缚魂",
    "cost": "3", "attack": "2", "health": "2",
    "text": "<b>亡语：</b>召唤一个随从。",
    "race": "亡灵",
    "chosen": { "type": "minion", "class": "dk", "rarity": "common" }
  },
  "illustration": "data:image/png;base64,...",
  "illustrationOptions": { "scale": 1, "offsetX": 0, "offsetY": 0 },
  "format": "png"
}
```

### `GET /health`

返回 `{ "ok": true, "browser": true }`，用于确认 Chromium 是否就绪。

## 错误

| 状态码 | 含义 |
|---|---|
| `400` | 请求体为空 / JSON 无法解析 / 缺少 draft 或 card |
| `413` | 请求体超过 12MB |
| `422` | 文字稿校验失败（如「卡牌描述过长」） |
| `500` | 渲染失败（通常下一次请求会自动重建页面） |

## 说明

- 浏览器常驻，首次请求会有 1–3 秒冷启动，之后单张约 0.3–1 秒。
- 渲染是串行的（同一时间只处理一张），避免多个请求同时操作 canvas。
- 未传 `illustrationOptions` 时，插画默认按对应卡型的显示范围做 **cover**（短边铺满、长边溢出）并水平/垂直居中；传了则按 `scale / offsetX / offsetY` 精确定位。
- 自定义水印（IndexedDB 里的数字 id）暂不支持，请使用内置系列水印。
- 服务不做鉴权，务必只监听 `127.0.0.1`。
