"""Terminal chat with the appointment agent."""

import sys

from google.genai import errors

from ..agent import build_agent
from ..agent.llm import TEMPORARY_ERRORS
from ..config import load_settings
from ..container import build_container

QUIT_WORDS = {"quit", "exit"}


def _show_tool_call(name: str, is_error: bool) -> None:
    print(f"  [tool] {name}{' (error)' if is_error else ''}", flush=True)


def _show_model_switch(model: str, code: int) -> None:
    print(f"  [{code} from Gemini, switching to {model}]", flush=True)


def main() -> None:
    settings = load_settings()
    if not settings.gemini_api_key:
        sys.exit("GEMINI_API_KEY is missing. Put it in the .env file "
                 "(get a key at https://aistudio.google.com/apikey).")

    app = build_container(settings)
    agent = build_agent(settings, app, on_tool_call=_show_tool_call, on_model_switch=_show_model_switch)

    fallbacks = ", ".join(settings.models[1:]) or "none"
    print(f"Doctor Appointment Assistant ({settings.model}, fallback: {fallbacks}). "
          "Type 'quit' to exit.\n")

    while True:
        try:
            text = input("You: ").strip()
        except (EOFError, KeyboardInterrupt):
            break
        if not text:
            continue
        if text.lower() in QUIT_WORDS:
            break
        try:
            reply = agent.reply(text)
        except errors.APIError as e:
            if e.code in TEMPORARY_ERRORS:
                reply = ("Gemini is busy right now and every model failed. Please wait a minute "
                         f"and send your message again. ({e.code}: {e.message})")
            else:
                reply = f"[Gemini API error {e.code}: {e.message}]"
        print(f"Agent: {reply}\n")

    print("Goodbye!")
