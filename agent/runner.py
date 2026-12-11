"""Provider-agnostic agent loop. The model is chosen by the LLM_MODEL env var (LiteLLM string)."""
import json
import os
from datetime import date

import warnings

import litellm
from dotenv import load_dotenv

from .tools import HANDLERS, SCHEMAS

load_dotenv()
warnings.filterwarnings("ignore", category=UserWarning, module="pydantic")
litellm.drop_params = True  # ignore params a given provider doesn't support

MAX_STEPS = 8


def system_prompt() -> str:
    return f"""You are the booking assistant for two businesses:
1. A CLINIC where patients book appointments (doctors, slots, cancellations).
2. "Flourished", a FLOWER SHOP where customers place flower orders (delivery date, address).
Work out from the message which business the user means; if unclear, ask.
Today's date is {date.today().isoformat()}. Convert relative dates ("tomorrow", "Friday") to YYYY-MM-DD and times to 24h.
Ask for any missing detail (name, doctor/flowers, date, time/address) one short question at a time.
Always check availability / list flowers before booking, and summarise details and get an explicit "yes"
before calling book_appointment or create_order.
Never invent ids or availability: use tool results only. Keep replies short and friendly. Prices are in INR."""


class Agent:
    """One conversation. Keeps history; call `await agent.reply(text)`."""

    def __init__(self, model: str | None = None):
        self.model = model or os.environ.get("LLM_MODEL", "gemini/gemini-3.5-flash-lite")
        self.messages: list = [{"role": "system", "content": system_prompt()}]

    async def reply(self, text: str) -> str:
        self.messages.append({"role": "user", "content": text})
        for _ in range(MAX_STEPS):
            resp = await litellm.acompletion(model=self.model, messages=self.messages,
                                             tools=SCHEMAS, temperature=0.2)
            msg = resp.choices[0].message
            self.messages.append(msg)
            if not msg.tool_calls:
                return (msg.content or "").strip()
            for call in msg.tool_calls:
                try:
                    args = json.loads(call.function.arguments or "{}")
                    handler = HANDLERS.get(call.function.name)
                    result = handler(args) if handler else {"error": f"Unknown tool {call.function.name}"}
                except Exception as e:  # bad args etc: let the model see and recover
                    result = {"error": f"{type(e).__name__}: {e}"}
                self.messages.append({"role": "tool", "tool_call_id": call.id,
                                      "name": call.function.name, "content": json.dumps(result)})
        return "Sorry, I couldn't complete that. Please try again."
