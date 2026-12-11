"""Booking agent: the LLM is the "brain", tools.py is the "body".

Brain options (set BRAIN in the environment or .env):
  hybrid (default) an LLM understands each message (nlu.py: Claude if ANTHROPIC_API_KEY is set,
         else Ollama if running); deterministic rules decide and tools execute.
         With no LLM available it falls back to offline keyword understanding.
  rules  offline keyword understanding only (no LLM, no internet)
  ollama the LLM runs the whole tool-calling loop itself (needs Ollama)
Uses only the Python standard library, so no pip install is needed for the terminal chat.

Run in the terminal:  python agent.py
"""
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import date

from db import init_db
from nlu import make_nlu
from rule_brain import RuleBrain
from tools import TOOL_SCHEMAS, run_tool

def load_env_file(path: str = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")) -> None:
    """Read KEY=value lines from .env (no extra packages). Real environment variables win."""
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8-sig") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


load_env_file()

OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434")
MODEL = os.getenv("MODEL", "qwen2.5:7b")
BRAIN = os.getenv("BRAIN", "hybrid").lower()
MAX_TOOL_ROUNDS = 15


def ollama_available() -> bool:
    try:
        with urllib.request.urlopen(f"{OLLAMA_URL}/api/tags", timeout=1.5):
            return True
    except (urllib.error.URLError, OSError):
        return False

SYSTEM_PROMPT = f"""You are the booking assistant for two businesses that share one front desk:

1. CITYCARE CLINIC - patients book doctor appointments.
2. PETAL & STEM FLORIST - customers order flowers for delivery.

Today is {date.today().strftime('%A, %Y-%m-%d')}. Resolve relative dates ("tomorrow", "next Friday") yourself and say the exact date back to the user. Always pass dates to tools as YYYY-MM-DD.

How to work:
- First decide which business the user means from context. Words like doctor, appointment, checkup, tooth, fever, skin rash point to the clinic; flowers, bouquet, roses, delivery, anniversary gift point to the florist. "Book", "order" and "reserve" alone are ambiguous: if you can't tell, ask one short question.
- Use the tools to get real data (doctors, free slots, flowers, prices, stock, delivery windows). Never invent doctors, times, flowers, ids or prices.
- Before booking, collect every required detail.
  Clinic: patient name, phone, doctor (or the problem, so you can suggest the right specialist), date, time, reason for visit.
  Florist: customer name, phone, flowers and quantities, delivery date, delivery window, delivery address, card message (optional - ask once, use an empty string if they don't want one).
- If details are missing, ask for them conversationally, a few at a time. Don't ask for things the user already told you.
- If a date or slot isn't available, offer the nearest alternatives.
- Before calling book_appointment or place_order, show a short summary (including the total price in INR for flower orders) and get an explicit yes from the user.
- After booking, give the confirmation id.
- Keep replies short and friendly. Only help with these two businesses."""


def _to_ollama_tools(schemas: list) -> list:
    """Convert our tool schemas to the OpenAI-style format Ollama expects."""
    return [{"type": "function",
             "function": {"name": s["name"], "description": s["description"],
                          "parameters": s["input_schema"]}}
            for s in schemas]


OLLAMA_TOOLS = _to_ollama_tools(TOOL_SCHEMAS)


class OllamaError(Exception):
    pass


class BookingAgent:
    def __init__(self) -> None:
        init_db()
        self.messages: list = [{"role": "system", "content": SYSTEM_PROMPT}]
        if BRAIN in ("ollama", "ollama-agent"):  # LLM runs the whole tool loop itself
            self.rules, self.brain_name = None, f"Ollama tool-calling agent ({MODEL})"
            return
        nlu = None if BRAIN == "rules" else make_nlu()  # hybrid: LLM understands, rules decide
        self.rules = RuleBrain(nlu=nlu)
        self.brain_name = (f"Hybrid: {nlu.name} understands, rules decide" if nlu
                           else "offline rule-based brain (no LLM found)")

    def reset(self) -> None:
        self.messages = self.messages[:1]
        if self.rules:
            self.rules.reset()

    def _call_llm(self) -> dict:
        body = json.dumps({
            "model": MODEL,
            "messages": self.messages,
            "tools": OLLAMA_TOOLS,
            "stream": False,
            "options": {"temperature": 0.2},
        }).encode()
        req = urllib.request.Request(f"{OLLAMA_URL}/api/chat", data=body,
                                     headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=300) as resp:
                return json.loads(resp.read())["message"]
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors="replace")
            if e.code == 404:
                raise OllamaError(f"Model '{MODEL}' not found. Run: ollama pull {MODEL}")
            raise OllamaError(f"Ollama error {e.code}: {detail}")
        except urllib.error.URLError:
            raise OllamaError(f"Can't reach Ollama at {OLLAMA_URL}. Is the Ollama app running?")

    def chat(self, user_text: str, on_tool=None) -> str:
        """Send one user message; loop through tool calls until the agent replies.
        on_tool(name, args, result, is_error) is called for each tool run (for logging/UI)."""
        if self.rules:
            return self.rules.chat(user_text, on_tool=on_tool)
        start = len(self.messages)
        self.messages.append({"role": "user", "content": user_text})
        try:
            return self._run_loop(on_tool)
        except OllamaError:
            del self.messages[start:]  # roll back this turn so the user can simply retry
            raise

    def _run_loop(self, on_tool) -> str:
        for _ in range(MAX_TOOL_ROUNDS):
            msg = self._call_llm()
            tool_calls = msg.get("tool_calls") or []
            self.messages.append({"role": "assistant", "content": msg.get("content", ""),
                                  **({"tool_calls": tool_calls} if tool_calls else {})})

            if not tool_calls:  # no tools requested -> this is the reply to the user
                return msg.get("content", "").strip()

            # Run every tool the model asked for and feed each result back.
            for call in tool_calls:
                name = call["function"]["name"]
                args = call["function"].get("arguments") or {}
                if isinstance(args, str):  # some models send arguments as a JSON string
                    try:
                        args = json.loads(args)
                    except json.JSONDecodeError:
                        args = {}
                result, is_error = run_tool(name, args)
                if on_tool:
                    on_tool(name, args, result, is_error)
                self.messages.append({"role": "tool", "tool_name": name, "content": result})

        return "Sorry, that took too many steps. Could you rephrase?"


def _print_tool(name, args, result, is_error):
    tag = "TOOL ERROR" if is_error else "tool"
    print(f"   [{tag}] {name}({json.dumps(args)}) -> {result[:200]}")


def main() -> None:
    sys.stdout.reconfigure(errors="replace")  # never crash on characters the console can't show
    agent = BookingAgent()
    print(f"Booking Agent (CityCare Clinic + Petal & Stem Florist)  [brain: {agent.brain_name}]")
    print("Type 'quit' to exit, 'reset' to start a new conversation.\n")
    while True:
        try:
            user = input("You: ").strip()
        except (EOFError, KeyboardInterrupt):
            break
        if not user:
            continue
        if user.lower() in {"quit", "exit"}:
            break
        if user.lower() == "reset":
            agent.reset()
            print("(conversation cleared)\n")
            continue
        try:
            reply = agent.chat(user, on_tool=_print_tool)
        except OllamaError as e:
            print(f"Agent: {e}\n")
            continue
        nlu = agent.rules.nlu if agent.rules else None
        if nlu and nlu.last_error:  # LLM failed for this message: say why, rules answered instead
            print(f"   [LLM unavailable, used offline rules: {nlu.last_error[:160]}]")
        print(f"Agent: {reply}\n")


if __name__ == "__main__":
    main()
