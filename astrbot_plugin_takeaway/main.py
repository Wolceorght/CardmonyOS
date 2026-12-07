from __future__ import annotations

import asyncio
import re
import time
from datetime import datetime

from astrbot.api import AstrBotConfig, logger
from astrbot.api.event import filter, AstrMessageEvent
from astrbot.api.star import Context, Star

try:
    from astrbot.core.persona_error_reply import (
        resolve_event_conversation_persona_id,
    )
except Exception:  # pragma: no cover - 旧版本没有该工具函数时只使用默认人格
    resolve_event_conversation_persona_id = None

COMMAND_NAME = "takeaway"
MAX_MESSAGE_CHARS = 1200

HELP_TEXT = """用法：
/takeaway [可选要求]

例：
/takeaway 上海徐汇，想吃清淡的，预算 30 以内
/takeaway 北京朝阳，两个人，川菜
不带要求时会给出通用推荐。

提示：需要先在 AstrBot 的「配置文件 → AI → 能力 → 网页搜索」里启用搜索，推荐才会包含实时店铺信息。"""

try:
    from astrbot.core.agent.tool import ToolSet
    from astrbot.core.tools.web_search_tools import (
        AnySearchWebSearchTool,
        BaiduWebSearchTool,
        BochaWebSearchTool,
        BraveWebSearchTool,
        DeepSeekFetchWebPageTool,
        DeepSeekWebSearchTool,
        ExaGetContentsTool,
        ExaWebSearchTool,
        FirecrawlExtractWebPageTool,
        FirecrawlWebSearchTool,
        SerpApiFinanceSearchTool,
        SerpApiImageSearchTool,
        SerpApiScholarSearchTool,
        SerpApiWebSearchTool,
        TavilyExtractWebPageTool,
        TavilyWebSearchTool,
    )
except Exception:  # pragma: no cover - 旧版本缺少内部模块时退化为纯模型推荐
    ToolSet = None
    WEB_SEARCH_TOOLS: dict[str, list] = {}
else:
    WEB_SEARCH_TOOLS = {
        "tavily": [TavilyWebSearchTool, TavilyExtractWebPageTool],
        "bocha": [BochaWebSearchTool],
        "brave": [BraveWebSearchTool],
        "firecrawl": [FirecrawlWebSearchTool, FirecrawlExtractWebPageTool],
        "baidu_ai_search": [BaiduWebSearchTool],
        "exa": [ExaWebSearchTool, ExaGetContentsTool],
        "anysearch": [AnySearchWebSearchTool],
        "deepseek": [DeepSeekWebSearchTool, DeepSeekFetchWebPageTool],
        "serpapi": [
            SerpApiWebSearchTool,
            SerpApiImageSearchTool,
            SerpApiFinanceSearchTool,
            SerpApiScholarSearchTool,
        ],
    }


class TakeawayPlugin(Star):
    def __init__(self, context: Context, config: AstrBotConfig):
        super().__init__(context)
        self.config = config
        self._last_request: dict[str, float] = {}

    @filter.command(COMMAND_NAME)
    async def takeaway(self, event: AstrMessageEvent):
        """根据地区、预算、口味等要求推荐外卖品类和店铺"""
        order = self._clean_command(event.message_str or "")
        if order.lower() in ("help", "帮助", "?", "？"):
            yield event.plain_result(HELP_TEXT)
            return

        if not self._allowed_group(event):
            return

        cooldown = int(self.config.get("cooldown_seconds", 5) or 0)
        key = f"{self._group_id(event)}:{event.get_sender_id()}"
        now = time.time()
        last = self._last_request.get(key, 0)
        if cooldown and now - last < cooldown:
            wait = int(cooldown - (now - last)) + 1
            yield event.plain_result(f"冷却中，请 {wait} 秒后再试")
            return
        self._last_request[key] = now

        if self.config.get("send_progress", True):
            yield event.plain_result("🔎 正在搜索外卖推荐，请稍等…")

        try:
            answer = await self._generate(event, order)
        except Exception as error:  # noqa: BLE001 - 需要把失败原因回给用户
            logger.exception("外卖推荐失败")
            yield event.plain_result(f"推荐失败：{error}")
            return

        for chunk in self._split_text(answer):
            yield event.plain_result(chunk)

    async def _generate(self, event: AstrMessageEvent, order: str) -> str:
        provider_id = await self.context.get_current_chat_provider_id(
            umo=event.unified_msg_origin
        )
        system_prompt = await self._build_system_prompt(event)
        prompt = self._user_prompt(order)
        timeout = float(self.config.get("request_timeout", 90))
        tools = self._web_search_tools(event)
        used_search = tools is not None

        if tools is not None:
            try:
                response = await asyncio.wait_for(
                    self.context.tool_loop_agent(
                        event=event,
                        chat_provider_id=provider_id,
                        prompt=prompt,
                        system_prompt=system_prompt,
                        tools=tools,
                        max_steps=int(self.config.get("max_steps", 6)),
                        tool_call_timeout=60,
                    ),
                    timeout=timeout,
                )
                text = (response.completion_text or "").strip()
                if text:
                    return self._strip_sources(text)
            except Exception as error:  # noqa: BLE001 - 搜索失败时回退到纯模型
                logger.warning("带网页搜索的推荐失败，回退到纯模型推荐：%s", error)
                used_search = False

        response = await asyncio.wait_for(
            self.context.llm_generate(
                chat_provider_id=provider_id,
                prompt=prompt,
                system_prompt=system_prompt,
            ),
            timeout=timeout,
        )
        text = (response.completion_text or "").strip()
        if not text:
            raise RuntimeError("模型没有返回内容")
        text = self._strip_sources(text)

        if not used_search:
            note = (
                "（当前未启用网页搜索，以下为基于模型常识的参考，"
                "具体店铺、价格与配送范围请以美团/饿了么为准）\n"
            )
            text = note + text
        return text

    def _web_search_tools(self, event: AstrMessageEvent):
        if not self.config.get("enable_web_search", True) or ToolSet is None:
            return None
        try:
            cfg = self.context.get_config(umo=event.unified_msg_origin)
            settings = cfg.get("provider_settings", {}) or {}
            if not settings.get("web_search", False):
                return None

            provider = settings.get("websearch_provider", "tavily")
            tool_classes = WEB_SEARCH_TOOLS.get(provider, [])
            if not tool_classes:
                return None

            manager = self.context.get_llm_tool_manager()
            tool_set = ToolSet()
            for tool_class in tool_classes:
                tool_set.add_tool(manager.get_builtin_tool(tool_class))
            return tool_set if not tool_set.empty() else None
        except Exception as error:  # noqa: BLE001 - 搜索工具加载失败不影响纯文本推荐
            logger.warning("加载网页搜索工具失败：%s", error)
            return None

    def _system_prompt(self) -> str:
        count = int(self.config.get("max_recommendations", 5))
        return f"""你是一位熟悉中国各地外卖生态的推荐助手，根据用户的地区、预算、口味、人数等要求推荐外卖品类和店铺。

工作方式：
1. 如果用户提供了地区（或存在默认地区），优先调用网页搜索工具，搜索「地区 + 外卖 + 推荐」「地区 + 品类 + 外卖」等关键词，再基于结果回答。
2. 推荐不超过 {count} 个，按优先级排序。每个推荐包含：品类、店铺名（核实过才写）、商圈或大致位置、推荐菜品、人均价格、推荐理由。
3. 不要编造店铺评分、优惠、营业时间、配送范围；无法核实的信息标注「未核实」。
4. 如果用户没有提供地区且没有默认地区，先说明需要地区，再给出不依赖具体店铺的品类建议。
5. 用中文纯文本回答，分条列点，不要使用 Markdown 表格，控制在 600 字以内。
6. 不要输出任何来源链接、网址、引用编号或「来源：」段落；只给推荐内容。"""

    async def _build_system_prompt(self, event: AstrMessageEvent) -> str:
        task_prompt = self._system_prompt()
        persona_prompt = await self._persona_prompt(event)
        if persona_prompt:
            return f"{task_prompt}\n\n# Persona Instructions\n\n{persona_prompt}"
        return task_prompt

    async def _persona_prompt(self, event: AstrMessageEvent) -> str:
        persona = None
        try:
            conversation_persona_id = None
            if resolve_event_conversation_persona_id is not None:
                conversation_persona_id = await resolve_event_conversation_persona_id(
                    event, self.context.conversation_manager
                )
            cfg = self.context.get_config(umo=event.unified_msg_origin)
            provider_settings = cfg.get("provider_settings", {}) or {}
            _, persona, _, _ = (
                await self.context.persona_manager.resolve_selected_persona(
                    umo=event.unified_msg_origin,
                    conversation_persona_id=conversation_persona_id,
                    platform_name=event.get_platform_name(),
                    provider_settings=provider_settings,
                )
            )
        except Exception as error:  # noqa: BLE001 - 人格读取失败不影响出推荐
            logger.warning("读取会话人格失败，回退到默认人格：%s", error)

        if not persona:
            try:
                persona = await self.context.persona_manager.get_default_persona_v3(
                    umo=event.unified_msg_origin
                )
            except Exception as error:  # noqa: BLE001
                logger.warning("读取默认人格失败：%s", error)
                return ""

        return str((persona or {}).get("prompt") or "").strip()

    @staticmethod
    def _strip_sources(text: str) -> str:
        if not text:
            return text
        # Markdown 链接只保留文字
        text = re.sub(r"\[([^\]]+)\]\((?:https?://|www\.)[^)]+\)", r"\1", text)
        # 裸链接
        text = re.sub(r"(?:https?://|www\.)\S+", "", text)
        # 「来源：」「参考：」这类整行
        lines = []
        for line in text.splitlines():
            if re.match(
                r"^\s*(?:来源|参考|参考资料|链接|Sources?|References?)\s*[:：]",
                line,
                re.IGNORECASE,
            ):
                continue
            lines.append(line)
        text = "\n".join(lines)
        # 引用编号 [1]、【1】
        text = re.sub(r"[\[【]\d{1,2}[\]】]", "", text)
        text = re.sub(r"[ \t]+\n", "\n", text)
        text = re.sub(r"\n{3,}", "\n\n", text)
        return text.strip()

    def _user_prompt(self, order: str) -> str:
        location = str(self.config.get("default_location", "") or "").strip()
        request = order.strip() or "没有特别要求，请推荐适合大多数人的外卖"
        now = datetime.now().strftime("%Y-%m-%d %H:%M")
        return (
            f"用户要求：{request}\n"
            f"默认地区：{location or '未提供'}\n"
            f"当前时间：{now}\n"
            "请给出推荐。"
        )

    def _allowed_group(self, event: AstrMessageEvent) -> bool:
        whitelist = [str(item) for item in (self.config.get("group_whitelist", []) or [])]
        if not whitelist:
            return True
        group_id = self._group_id(event)
        return bool(group_id) and str(group_id) in whitelist

    @staticmethod
    def _group_id(event: AstrMessageEvent) -> str:
        getter = getattr(event, "get_group_id", None)
        if callable(getter):
            try:
                return str(getter() or "")
            except Exception:  # noqa: BLE001 - 部分适配器不支持
                pass
        message_obj = getattr(event, "message_obj", None)
        return str(getattr(message_obj, "group_id", "") or "")

    @staticmethod
    def _clean_command(text: str) -> str:
        text = text.strip()
        if text.startswith("/"):
            text = text[1:].lstrip()
        if text == COMMAND_NAME:
            return ""
        if (
            text.startswith(COMMAND_NAME)
            and len(text) > len(COMMAND_NAME)
            and text[len(COMMAND_NAME)] in " \n\t:："
        ):
            return text[len(COMMAND_NAME) :].lstrip(" \n\t:：")
        return text

    @staticmethod
    def _split_text(text: str, limit: int = MAX_MESSAGE_CHARS) -> list[str]:
        chunks = []
        remaining = text.strip()
        while len(remaining) > limit:
            cut = remaining.rfind("\n", 0, limit)
            if cut <= 0:
                cut = limit
            chunks.append(remaining[:cut].strip())
            remaining = remaining[cut:].lstrip()
        if remaining:
            chunks.append(remaining)
        return chunks or [""]
