from typing import Any

from app.agent.registry import BusinessRegistry
from app.config import settings


class GeminiAgent:
    """Google Gemini-powered unified agent using dynamic BusinessRegistry tools."""

    def __init__(self, registry: BusinessRegistry, api_key: str | None = None, model: str | None = None) -> None:
        from google import genai

        self.registry = registry
        self.model = model or settings.gemini_model
        self.client = genai.Client(api_key=api_key or settings.gemini_api_key)

    def run_turn(
        self,
        user_message: str,
        history: list[dict[str, str]],
    ) -> dict[str, Any]:
        from google.genai import types

        contents: list[types.Content] = []
        for msg in history:
            role = "user" if msg["role"] == "user" else "model"
            contents.append(types.Content(role=role, parts=[types.Part.from_text(text=msg["content"])]))
        contents.append(types.Content(role="user", parts=[types.Part.from_text(text=user_message)]))

        declarations = self.registry.get_gemini_declarations()
        config = types.GenerateContentConfig(
            system_instruction=self.registry.build_system_prompt(),
            tools=[types.Tool(function_declarations=declarations)] if declarations else None,
            temperature=0.3,
        )

        executed_tools: list[dict[str, Any]] = []
        detected_domain = "general"

        for _ in range(6):
            response = self.client.models.generate_content(
                model=self.model,
                contents=contents,
                config=config,
            )

            function_calls = getattr(response, "function_calls", None) or []
            if not function_calls:
                reply_text = response.text or "I'm sorry, I couldn't generate a response."
                return {
                    "reply": reply_text,
                    "domain": detected_domain,
                    "mode": "gemini",
                    "tool_calls": executed_tools,
                }

            if response.candidates and response.candidates[0].content:
                contents.append(response.candidates[0].content)

            tool_parts: list[types.Part] = []
            for call in function_calls:
                fn_name = call.name
                fn_args = dict(call.args or {})
                try:
                    biz_id, result = self.registry.execute_tool(fn_name, fn_args)
                    detected_domain = biz_id
                except Exception as exc:
                    result = {"ok": False, "message": f"Tool execution error: {exc}"}

                executed_tools.append({"tool": fn_name, "args": fn_args, "result": result})
                tool_parts.append(
                    types.Part.from_function_response(name=fn_name, response=result)
                )

            contents.append(types.Content(role="user", parts=tool_parts))

        return {
            "reply": "I completed several steps, please let me know if you need anything else.",
            "domain": detected_domain,
            "mode": "gemini",
            "tool_calls": executed_tools,
        }
