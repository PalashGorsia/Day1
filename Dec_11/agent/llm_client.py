"""Pure-stdlib HTTP client for optional live LLM function-calling (Gemini, OpenAI, Ollama)."""

import json
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional

import config
from agent.playbook_loader import Playbook
from tools.registry import ToolRegistry


def detect_llm_provider() -> Optional[str]:
    """Return configured LLM provider name or None if running purely offline."""
    if config.GEMINI_API_KEY:
        return "gemini"
    if config.OPENAI_API_KEY:
        return "openai"
    if config.OLLAMA_BASE_URL:
        return "ollama"
    return None


def _post_json(url: str, payload: Dict[str, Any], headers: Optional[Dict[str, str]] = None, timeout: int = 15) -> Dict[str, Any]:
    data = json.dumps(payload).encode("utf-8")
    req_headers = {"Content-Type": "application/json"}
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, data=data, headers=req_headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"LLM HTTP {exc.code}: {body[:400]}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"LLM network error: {exc.reason}") from exc


def build_system_prompt(runtime_env: str, playbooks: Dict[str, Playbook], today_iso: str) -> str:
    env_desc = {
        "clinic": "The user selected the Clinic Booking view. Prioritize clinic appointments and doctors when requests are about booking, while still answering general questions naturally.",
        "florist": "The user selected the Flower Orders view. Prioritize flower orders, catalog, and delivery when requests are about ordering, while still answering general questions naturally.",
        "auto": "You are running in unified AI Assistant mode supporting general questions as well as Clinic Appointments and Flower Orders.",
    }[runtime_env]

    playbook_sections = []
    if runtime_env in ("auto", "clinic") and "clinic" in playbooks:
        playbook_sections.append(playbooks["clinic"].raw_markdown)
    if runtime_env in ("auto", "florist") and "florist" in playbooks:
        playbook_sections.append(playbooks["florist"].raw_markdown)

    return (
        f"You are Care & Bloom, a helpful AI Assistant with specialized tools for Clinic Appointment Booking and Flower Shop Orders.\n"
        f"Current Date: {today_iso}\n"
        f"Active View / Runtime Context: {runtime_env}\n"
        f"{env_desc}\n\n"
        "Core Behavior Rules:\n"
        "1. Greetings & General Questions:\n"
        "   - When the user greets you (e.g., 'hi', 'hii', 'hello', 'hey'), greet them warmly, clearly list our two services (**Clinic Appointment Booking** and **Flower Orders**), and ask what they would like to do (or what question they have).\n"
        "   - When the user asks ANY general question unrelated to clinic or flowers (e.g., general knowledge, coding, math, weather, facts), answer the question directly and helpfully without forcing them into a booking flow.\n"
        "2. Clinic & Flower Queries: Whenever the user asks about doctors, specialties, clinic appointments, flowers, bouquets, stock, prices, delivery slots, or wants to book/view/cancel an appointment or flower order, ALWAYS call the appropriate READ tools first (`get_doctors`, `get_clinic_slots`, `get_appointments`, `get_flower_catalog`, `check_flower_stock`, `get_delivery_slots`, `get_flower_orders`) to fetch live data from the database and show relevant details.\n"
        "3. Ambiguous Booking Requests: Only if the user says a generic booking phrase (e.g., 'book for tomorrow at 10am') in `auto` mode without mentioning doctor/clinic or flowers, ask whether they want a Clinic Appointment or a Flower Order.\n"
        "4. Missing or Invalid Details: Follow the active Playbook below. Validate parameters against tool outputs; if anything is missing, booked, or out of stock, explain clearly with real options from the database and ask the user.\n"
        "5. Confirmation Before Booking: Always summarize full details and ask for confirmation before calling `book_appointment` or `book_flower_order`, unless the user already confirmed those exact details.\n\n"
        "=== PLAYBOOKS ===\n\n" + "\n\n---\n\n".join(playbook_sections)
    )


class LLMToolRunner:
    """Runs multi-step tool-calling conversation turns against Gemini, OpenAI, or Ollama."""

    def __init__(self, registry: ToolRegistry):
        self.registry = registry

    def run_turn(
        self,
        provider: str,
        system_prompt: str,
        history: List[Dict[str, str]],
        runtime_env: str,
        max_iterations: int = 8,
    ) -> str:
        if provider == "gemini":
            return self._run_gemini(system_prompt, history, runtime_env, max_iterations)
        if provider in ("openai", "ollama"):
            return self._run_openai_compatible(provider, system_prompt, history, runtime_env, max_iterations)
        raise ValueError(f"Unsupported LLM provider: {provider}")

    def _run_openai_compatible(
        self,
        provider: str,
        system_prompt: str,
        history: List[Dict[str, str]],
        runtime_env: str,
        max_iterations: int,
    ) -> str:
        messages: List[Dict[str, Any]] = [{"role": "system", "content": system_prompt}]
        messages.extend(history)
        tools = self.registry.to_openai_schemas(runtime_env)

        if provider == "ollama":
            base_url = config.OLLAMA_BASE_URL.rstrip("/")
            url = f"{base_url}/v1/chat/completions"
            model = config.OLLAMA_MODEL
            headers: Dict[str, str] = {}
        else:
            base_url = config.OPENAI_BASE_URL.rstrip("/")
            url = f"{base_url}/chat/completions"
            model = config.OPENAI_MODEL
            headers = {"Authorization": f"Bearer {config.OPENAI_API_KEY}"}

        for _ in range(max_iterations):
            payload = {
                "model": model,
                "messages": messages,
                "tools": tools,
                "temperature": 0.2,
            }
            resp = _post_json(url, payload, headers=headers)
            choice = resp["choices"][0]["message"]
            tool_calls = choice.get("tool_calls") or []
            if not tool_calls:
                return (choice.get("content") or "").strip()

            messages.append(choice)
            for tc in tool_calls:
                fn_name = tc["function"]["name"]
                raw_args = tc["function"].get("arguments") or "{}"
                args = json.loads(raw_args) if isinstance(raw_args, str) else raw_args
                result = self.registry.execute(fn_name, args)
                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": tc["id"],
                        "content": json.dumps(result),
                    }
                )
        return "I reached the maximum tool-call loop steps. Could you please clarify or confirm your request?"

    def _gemini_endpoints(self) -> List[str]:
        model = config.GEMINI_MODEL
        vertex_url = (
            f"https://aiplatform.googleapis.com/v1/publishers/google/models/"
            f"{model}:generateContent"
        )
        aistudio_url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{model}:generateContent"
        )
        if config.GEMINI_API_KEY.startswith("AQ."):
            return [vertex_url, aistudio_url]
        return [aistudio_url, vertex_url]

    def _post_gemini(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        headers = {"x-goog-api-key": config.GEMINI_API_KEY}
        last_err: Optional[Exception] = None
        for url in self._gemini_endpoints():
            try:
                return _post_json(url, payload, headers=headers)
            except RuntimeError as exc:
                last_err = exc
                # Retry alternate endpoint only on HTTP auth/not-found mismatch
                if "LLM HTTP 40" not in str(exc):
                    raise
        assert last_err is not None
        raise last_err

    def _run_gemini(
        self,
        system_prompt: str,
        history: List[Dict[str, str]],
        runtime_env: str,
        max_iterations: int,
    ) -> str:
        declarations = self.registry.to_gemini_declarations(runtime_env)
        contents: List[Dict[str, Any]] = []
        for msg in history:
            role = "model" if msg["role"] == "assistant" else "user"
            contents.append({"role": role, "parts": [{"text": msg["content"]}]})

        for _ in range(max_iterations):
            payload = {
                "systemInstruction": {"parts": [{"text": system_prompt}]},
                "contents": contents,
                "tools": [{"functionDeclarations": declarations}],
                "generationConfig": {"temperature": 0.2},
            }
            resp = self._post_gemini(payload)
            candidates = resp.get("candidates") or []
            if not candidates:
                raise RuntimeError(f"Gemini returned no candidates: {json.dumps(resp)[:300]}")
            candidate = candidates[0].get("content") or {}
            parts = candidate.get("parts") or []
            function_calls = [p["functionCall"] for p in parts if "functionCall" in p]
            if not function_calls:
                texts = [p.get("text", "") for p in parts if "text" in p and not p.get("thought")]
                return "\n".join(texts).strip()

            contents.append(candidate)
            response_parts = []
            for fc in function_calls:
                fn_name = fc["name"]
                args = fc.get("args") or {}
                result = self.registry.execute(fn_name, args)
                response_parts.append(
                    {
                        "functionResponse": {
                            "name": fn_name,
                            "response": result,
                        }
                    }
                )
            contents.append({"role": "user", "parts": response_parts})

        return "I reached the maximum tool-call loop steps. Could you please clarify or confirm your request?"
