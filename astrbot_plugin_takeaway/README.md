# astrbot_plugin_takeaway

通过 `/takeaway` 让机器人调用大模型，结合 AstrBot 的网页搜索，推荐外卖品类和店铺。

## 安装

1. 把本目录复制到 AstrBot 的插件目录：

   ```
   AstrBot/data/plugins/astrbot_plugin_takeaway/
   ```

2. 在 AstrBot 管理面板的插件页重载插件，或重启 AstrBot。
3. 确认 AstrBot 已经配置聊天模型；如需实时店铺信息，在「配置文件 → AI → 能力 → 网页搜索」中启用搜索并填写 Key。

## 用法

```
/takeaway 上海徐汇，想吃清淡的，预算 30 以内
/takeaway 北京朝阳，两个人，川菜
/takeaway
```

- `order` 可选，用自然语言写地区、品类、预算、人数、忌口等要求。
- 不带要求时给出一份通用推荐。
- `/takeaway 帮助` 查看用法。

## 配置

| 配置 | 默认 | 说明 |
|---|---|---|
| `enable_web_search` | `true` | 使用 AstrBot 已启用的网页搜索 |
| `default_location` | 空 | 用户未说明地区时使用 |
| `max_recommendations` | `5` | 最多推荐几个 |
| `cooldown_seconds` | `5` | 同一用户冷却时间 |
| `group_whitelist` | `[]` | 允许使用的群号，留空不限制 |
| `send_progress` | `true` | 搜索前先发一条提示 |
| `max_steps` | `6` | 搜索工具最大调用轮数 |
| `request_timeout` | `90` | 整体超时（秒） |

## 说明

- 回复会沿用当前会话的人格；会话没有指定时使用当前配置里的默认人格。
- 不会输出任何来源链接、网址或引用编号。
- 搜索能力来自 AstrBot 内置的网页搜索工具，支持 Tavily、博查、Brave、Firecrawl、百度 AI 搜索、Exa、AnySearch、DeepSeek、SerpApi。
- 如果未启用网页搜索或模型不支持工具调用，会自动退化为纯模型推荐，并在回复里注明「未启用网页搜索」。
- 模型返回的内容会按 1200 字切分，避免超过平台消息长度限制。
