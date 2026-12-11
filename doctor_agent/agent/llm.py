"""Everything specific to Google Gemini: client, tool format, retries and model fallback."""

from typing import Callable

from google import genai
from google.genai import errors, types

from ..config import Settings
from .tools import Tool

# Temporary errors: rate limit, server error, overloaded ("high demand"), timeout.
TEMPORARY_ERRORS = [429, 500, 503, 504]


def create_client(settings: Settings) -> genai.Client:
    """Client that retries temporary errors itself (4 attempts, growing waits)."""
    return genai.Client(
        api_key=settings.gemini_api_key,
        http_options=types.HttpOptions(retry_options=types.HttpRetryOptions(
            attempts=4, initial_delay=2.0, max_delay=20.0, http_status_codes=TEMPORARY_ERRORS,
        )),
    )


def chat_config(system_prompt: str, tools: list[Tool]) -> types.GenerateContentConfig:
    return types.GenerateContentConfig(
        system_instruction=system_prompt,
        tools=[types.Tool(function_declarations=[
            types.FunctionDeclaration(name=t.name, description=t.description,
                                      parameters_json_schema=t.parameters)
            for t in tools
        ])],
        # The agent runs the tools itself, so every call goes through our checks and logging.
        automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
    )


def tool_result_part(name: str, call_id: str | None, payload: dict) -> types.Part:
    return types.Part.from_function_response(name=name, response=payload, id=call_id)


class GeminiChat:
    """A Gemini chat that survives temporary outages.

    If the current model still fails after the client's retries, the conversation moves to the
    next model in the list with the same history. A failed request is not added to the history,
    so nothing is lost.
    """

    def __init__(self, client, models: list[str], config: types.GenerateContentConfig,
                 on_model_switch: Callable[[str, int], None] | None = None):
        if not models:
            raise ValueError("At least one model is required.")
        self.client, self.models, self.config = client, models, config
        self.on_model_switch = on_model_switch
        self.model = models[0]
        self.chat = client.chats.create(model=self.model, config=config)

    def send_message(self, message):
        while True:
            try:
                return self.chat.send_message(message)
            except errors.APIError as e:
                next_index = self.models.index(self.model) + 1
                if e.code not in TEMPORARY_ERRORS or next_index >= len(self.models):
                    raise
                history = self.chat.get_history()
                self.model = self.models[next_index]
                if self.on_model_switch:
                    self.on_model_switch(self.model, e.code)
                self.chat = self.client.chats.create(model=self.model, config=self.config, history=history)
