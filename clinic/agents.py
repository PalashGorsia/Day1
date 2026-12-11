"""Agents: a front-desk router that hands off to the Appointment agent or the Order agent."""
import json
import logging
import re
import time
from dataclasses import dataclass, field
from datetime import date

from google import genai
from google.genai import types

from .tools import run_tool, tool_defs

# Each list is tried in order. On the free tier every model has its own daily request limit,
# so when one runs out for the day we fall back to the next.
ROUTER_MODELS = ["gemini-3.5-flash-lite", "gemini-3.5-flash"]  # only picks "appointment" or "order"
AGENT_MODELS = ["gemini-3.5-flash", "gemini-3.5-flash-lite"]  # handles the conversation and tool calls
MAX_TOOL_STEPS = 15

log = logging.getLogger("clinic.agents")
client = genai.Client()  # reads GEMINI_API_KEY from the environment

CLINIC = "CarePlus Clinic"  # change to your clinic name

COMMON_RULES = f"""
You work at {CLINIC}. Today is {{today}}. Clinic hours: Mon-Sat, 10:00-12:00 and 16:00-17:30. Closed Sunday.

Rules:
- Be warm, brief and clear. Ask one or two questions at a time.
- Identify the patient first (name + phone) with find_or_create_patient before booking/ordering.
- Never invent doctors, slots, items, prices or IDs - always use tools.
- Before any booking, order, cancellation or reschedule, read back a summary and get an explicit "yes".
- You do NOT give medical advice, diagnoses or dosage advice. For medical questions or anything urgent,
  say so kindly and call escalate_to_staff. For emergencies tell them to call emergency services immediately.
- If the patient asks for something handled by the other desk, call transfer_to_agent.
"""

TRANSFER_TOOL = {
    "name": "transfer_to_agent",
    "description": "Transfer the patient to another desk when their request belongs there.",
    "input_schema": {
        "type": "object",
        "properties": {
            "agent": {"type": "string", "enum": ["appointment", "order"]},
            "reason": {"type": "string"},
        },
        "required": ["agent", "reason"],
    },
}


@dataclass
class AgentSpec:
    name: str
    prompt: str
    tools: list[str]


AGENTS: dict[str, AgentSpec] = {
    "appointment": AgentSpec(
        name="Appointment Agent",
        prompt="""You are the Appointment Desk agent. You help patients book, view, reschedule and cancel
doctor appointments. Flow: identify patient -> understand need/specialty -> list_doctors -> ask preferred date ->
check_availability -> offer 3-4 slots -> confirm -> book_appointment -> share appointment ID, doctor, date, time, fee.""",
        tools=[
            "find_or_create_patient", "list_doctors", "check_availability", "book_appointment",
            "list_patient_appointments", "cancel_appointment", "reschedule_appointment", "escalate_to_staff",
        ],
    ),
    "order": AgentSpec(
        name="Order Agent",
        prompt="""You are the Pharmacy & Lab Order Desk agent. You help patients order medicines and book lab tests,
check order status and cancel orders. Flow: identify patient -> search_catalog for each item -> confirm items,
quantities and price -> ask PICKUP or HOME_DELIVERY (address needed; Rs 50 delivery fee under Rs 500) ->
for prescription medicines ask whether they have a valid prescription -> read back total -> create_order ->
share order ID and total. Prices are in Indian Rupees (Rs).""",
        tools=[
            "find_or_create_patient", "search_catalog", "create_order", "get_order_status",
            "cancel_order", "escalate_to_staff",
        ],
    ),
}

ROUTER_PROMPT = f"""You are the front desk of {CLINIC}. Classify the patient's message into exactly one word:
appointment  - booking/rescheduling/cancelling/viewing doctor appointments, which doctor to see
order        - medicines, pharmacy, lab tests, order status/cancellation
Reply with only the single word."""


class OutOfQuota(Exception):
    """Every model in the list has used up its free daily requests."""


_exhausted_today: set[str] = set()


def _generate(models: list[str], **kwargs):
    """Call Gemini, handling free-tier limits:
    - per-minute limit (429): wait as long as Google asks, then retry the same model
    - per-day limit (429): skip to the next model in the list
    - model temporarily overloaded (503): wait a few seconds and retry
    """
    for model in [m for m in models if m not in _exhausted_today]:
        for attempt in range(4):
            try:
                return client.models.generate_content(model=model, **kwargs)
            except genai.errors.APIError as e:
                msg = str(e)
                if e.code == 429 and "PerDay" in msg:
                    log.warning("%s: free daily limit used up, trying the next model", model)
                    _exhausted_today.add(model)
                    break
                if e.code == 429 and attempt < 3:
                    m = re.search(r"retry in ([\d.]+)s", msg)
                    wait = min(float(m.group(1)) + 1, 65) if m else 30
                    log.warning("%s: per-minute limit hit, waiting %.0fs...", model, wait)
                    time.sleep(wait)
                    continue
                if e.code == 503 and attempt < 3:
                    log.warning("%s: busy (503), retrying in 5s...", model)
                    time.sleep(5)
                    continue
                if e.code in (429, 503):
                    break  # give up on this model, try the next one
                raise
    raise OutOfQuota("All Gemini models are out of free quota for now. Try again later or enable billing.")


def _declarations(tool_names: list[str]) -> list[types.Tool]:
    """Turn our JSON-schema tool definitions into Gemini function declarations."""
    decls = [
        types.FunctionDeclaration(name=t["name"], description=t["description"],
                                  parameters_json_schema=t["input_schema"])
        for t in tool_defs(tool_names) + [TRANSFER_TOOL]
    ]
    return [types.Tool(function_declarations=decls)]


def route(user_message: str) -> str:
    """Front-desk router: picks which specialist agent should handle the conversation."""
    resp = _generate(
        ROUTER_MODELS,
        contents=user_message,
        config=types.GenerateContentConfig(system_instruction=ROUTER_PROMPT),
    )
    text = (resp.text or "").strip().lower()
    return "order" if "order" in text else "appointment"


@dataclass
class Session:
    """One patient conversation. Holds full history (including tool calls) and the active agent."""
    active_agent: str | None = None
    messages: list = field(default_factory=list)  # list of types.Content

    def chat(self, user_message: str) -> str:
        if self.active_agent is None:
            self.active_agent = route(user_message)
            log.info("Routed to %s", self.active_agent)
        self.messages.append(types.Content(role="user", parts=[types.Part.from_text(text=user_message)]))
        return self._run()

    def _run(self) -> str:
        for _ in range(MAX_TOOL_STEPS):
            spec = AGENTS[self.active_agent]
            system = f"{spec.prompt}\n{COMMON_RULES.format(today=date.today().strftime('%A, %Y-%m-%d'))}"
            resp = _generate(
                AGENT_MODELS,
                contents=self.messages,
                config=types.GenerateContentConfig(
                    system_instruction=system,
                    tools=_declarations(spec.tools),
                    # We run the tools ourselves so we can validate, log and handle transfers.
                    automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
                ),
            )
            if not resp.candidates or not resp.candidates[0].content:
                return "Sorry, I can't help with that here. Let me connect you to our staff."
            # Keep the model's full turn (incl. function calls) in history.
            self.messages.append(resp.candidates[0].content)

            calls = resp.function_calls or []
            if not calls:
                return (resp.text or "").strip()

            parts = []
            for call in calls:
                args = dict(call.args or {})
                if call.name == "transfer_to_agent":
                    self.active_agent = args["agent"]
                    log.info("Transferred to %s (%s)", self.active_agent, args.get("reason"))
                    output = json.dumps({"transferred_to": AGENTS[self.active_agent].name})
                else:
                    output = run_tool(call.name, args)
                log.info("TOOL %s %s -> %s", call.name, args, output[:300])
                result = json.loads(output)
                if not isinstance(result, dict):
                    result = {"result": result}
                parts.append(types.Part.from_function_response(name=call.name, response=result))
            # All tool results go back in ONE user message.
            self.messages.append(types.Content(role="user", parts=parts))

        return "Sorry, that took too many steps. Our staff will contact you."
