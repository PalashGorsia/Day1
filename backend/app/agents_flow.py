"""OpenAI Agents SDK Orchestration: Supervisor + Order Agent + Appointment Agent.

Pure non-deterministic LLM orchestration powered by OpenAI API + OpenAI Agents SDK.
Agents decide conversation flow & tool calls dynamically via the LLM, while all
stock, slot, pricing, and booking rules stay deterministic inside `app/services.py`.
"""

import json
import re
import uuid
from dataclasses import dataclass, field
from typing import Any

from agents import (
    Agent,
    GuardrailFunctionOutput,
    OpenAIProvider,
    OutputGuardrailTripwireTriggered,
    RunConfig,
    RunContextWrapper,
    Runner,
    function_tool,
    handoff,
    output_guardrail,
)
from agents.models.interface import Model
from motor.motor_asyncio import AsyncIOMotorDatabase
from openai import APIStatusError, OpenAIError

from app import services
from app.config import get_settings


# ==============================================================================
# 1. Shared Run Context (Hidden from LLM, passed via RunContextWrapper)
# ==============================================================================

@dataclass
class DemoContext:
    db: AsyncIOMotorDatabase
    session_id: str
    customer_name: str = "Guest User"
    handoffs: list[str] = field(default_factory=list)
    tools_used: list[str] = field(default_factory=list)
    steps: list[dict[str, str]] = field(default_factory=list)
    confirmed_ids: set[str] = field(default_factory=set)
    last_quote: dict[str, Any] | None = None
    last_slots: list[dict[str, Any]] = field(default_factory=list)
    quick_actions: list[dict[str, str]] = field(default_factory=list)

    def log(self, agent: str, title: str, detail: str) -> None:
        self.steps.append({"agent": agent, "action": title, "detail": detail})


# ==============================================================================
# 2. Agent Tools (Called dynamically by the LLM; backed by MongoDB)
# ==============================================================================

@function_tool
async def tool_search_items(ctx: RunContextWrapper[DemoContext], query: str | None = None) -> str:
    """Search orderable items in MongoDB (flowers, roses, lilies, orchids, medicine).

    Args:
        query: Optional search keyword (leave empty to list all catalog items).
    """
    ctx.context.tools_used.append("tool_search_items")
    items = await services.search_items(ctx.context.db, query=query)
    ctx.context.log("Order Agent", "Searched catalog in MongoDB", f"Found {len(items)} item(s).")
    ctx.context.quick_actions = [
        {"label": f"Order 1 {i['name']} (${i['unit_price']:.0f})", "message": f"Order 1 {i['name']}"}
        for i in items
        if i["stock_qty"] > 0
    ][:3]
    return json.dumps({"ok": True, "items": items})


@function_tool
async def tool_calculate_quote(
    ctx: RunContextWrapper[DemoContext],
    item_id: str,
    quantity: int = 1,
    delivery_location: str = "Forest Cabin #4",
) -> str:
    """Check real MongoDB stock and calculate item price + delivery fee.

    Args:
        item_id: Exact catalog item_id (e.g. ITEM-ROSE, ITEM-LILY, ITEM-ORCHID, ITEM-VITD).
        quantity: Number of units to order.
        delivery_location: Delivery address or location (e.g. 'Forest Cabin #4').
    """
    ctx.context.tools_used.append("tool_calculate_quote")
    try:
        quote = await services.calculate_order_quote(ctx.context.db, item_id, quantity, delivery_location)
        ctx.context.last_quote = quote
        if quote["can_order"]:
            ctx.context.quick_actions = [
                {"label": f"Confirm Order (${quote['total_amount']:.2f})", "message": "Confirm and place the order"},
            ]
        return json.dumps({"ok": True, "quote": quote})
    except services.ServiceError as exc:
        return json.dumps({"ok": False, "error": exc.message})


@function_tool
async def tool_place_order(
    ctx: RunContextWrapper[DemoContext],
    item_id: str,
    quantity: int = 1,
    delivery_location: str = "Forest Cabin #4",
    customer_name: str = "Guest User",
    confirm: bool = False,
) -> str:
    """Atomically subtract stock in MongoDB and create a confirmed order.

    Args:
        item_id: Exact catalog item_id.
        quantity: Quantity to order.
        delivery_location: Delivery destination.
        customer_name: Customer name.
        confirm: Must be True ONLY when the user has confirmed placing the order.
    """
    ctx.context.tools_used.append("tool_place_order")
    try:
        order = await services.place_order(
            ctx.context.db,
            customer_name=customer_name or ctx.context.customer_name,
            item_id=item_id,
            quantity=quantity,
            delivery_location=delivery_location,
            confirm=confirm,
        )
        ctx.context.confirmed_ids.add(order["order_id"])
        ctx.context.quick_actions = [
            {"label": "Track my orders", "message": "Show my orders"},
            {"label": "Book a doctor appointment", "message": "I need to book a doctor appointment"},
        ]
        return json.dumps({"ok": True, "order": order})
    except services.ServiceError as exc:
        return json.dumps({"ok": False, "error": exc.message})


@function_tool
async def tool_check_orders(ctx: RunContextWrapper[DemoContext], order_id: str | None = None) -> str:
    """List existing orders or look up one order by order_id in MongoDB.

    Args:
        order_id: Optional order ID like ORD-123456.
    """
    ctx.context.tools_used.append("tool_check_orders")
    orders = await services.get_orders(ctx.context.db, order_id=order_id)
    return json.dumps({"ok": True, "orders": orders})


@function_tool
async def tool_search_providers(ctx: RunContextWrapper[DemoContext], specialty: str | None = None) -> str:
    """Search clinic doctors by specialty (Cardiology, General Medicine, Dermatology).

    Args:
        specialty: Optional specialty name (leave empty to list all doctors).
    """
    ctx.context.tools_used.append("tool_search_providers")
    providers = await services.search_providers(ctx.context.db, specialty=specialty)
    return json.dumps({"ok": True, "providers": providers})


@function_tool
async def tool_get_open_slots(ctx: RunContextWrapper[DemoContext], provider_id: str | None = None) -> str:
    """Fetch real unbooked appointment slots from MongoDB.

    Args:
        provider_id: Optional doctor provider_id (e.g. DOC-1, DOC-2, DOC-3).
    """
    ctx.context.tools_used.append("tool_get_open_slots")
    slots = await services.get_open_slots(ctx.context.db, provider_id=provider_id)
    ctx.context.last_slots = slots
    ctx.context.quick_actions = [
        {"label": f"Book {s['provider_name']} ({s['date']} at {s['time']})", "message": f"Book {s['slot_id']}"}
        for s in slots[:3]
    ]
    return json.dumps({"ok": True, "slots": slots})


@function_tool
async def tool_book_appointment(
    ctx: RunContextWrapper[DemoContext],
    slot_id: str,
    patient_name: str = "Guest Patient",
    reason: str = "Consultation",
) -> str:
    """Atomically lock an open MongoDB slot and create an appointment.

    Args:
        slot_id: Exact unbooked slot_id returned by tool_get_open_slots.
        patient_name: Patient name.
        reason: Reason for visit.
    """
    ctx.context.tools_used.append("tool_book_appointment")
    try:
        appt = await services.book_appointment(
            ctx.context.db,
            patient_name=patient_name or ctx.context.customer_name,
            slot_id=slot_id,
            reason=reason,
        )
        ctx.context.confirmed_ids.add(appt["appointment_id"])
        ctx.context.quick_actions = [
            {"label": "View my appointments", "message": "Show my appointments"},
            {"label": f"Cancel {appt['appointment_id']}", "message": f"Cancel {appt['appointment_id']}"},
        ]
        return json.dumps({"ok": True, "appointment": appt})
    except services.ServiceError as exc:
        return json.dumps({"ok": False, "error": exc.message})


@function_tool
async def tool_cancel_appointment(ctx: RunContextWrapper[DemoContext], appointment_id: str) -> str:
    """Cancel an existing appointment and free its slot back in MongoDB.

    Args:
        appointment_id: Existing appointment ID (e.g. APT-123456).
    """
    ctx.context.tools_used.append("tool_cancel_appointment")
    try:
        appt = await services.cancel_appointment(ctx.context.db, appointment_id)
        ctx.context.confirmed_ids.add(appt["appointment_id"])
        return json.dumps({"ok": True, "appointment": appt})
    except services.ServiceError as exc:
        return json.dumps({"ok": False, "error": exc.message})


@function_tool
async def tool_list_appointments(ctx: RunContextWrapper[DemoContext]) -> str:
    """List appointments stored in MongoDB."""
    ctx.context.tools_used.append("tool_list_appointments")
    appts = await services.get_appointments(ctx.context.db)
    return json.dumps({"ok": True, "appointments": appts})


# ==============================================================================
# 3. Output Guardrail (Prevents LLM from confirming failed/fake transactions)
# ==============================================================================

@output_guardrail
async def verify_real_confirmation(
    ctx: RunContextWrapper[DemoContext],
    agent: Agent[DemoContext],
    output: Any,
) -> GuardrailFunctionOutput:
    text = str(output)
    lower = text.lower()
    mentioned_ids = set(re.findall(r"\b(?:ORD|APT)-[A-Z0-9]{4,10}\b", text))

    claims_confirmation = bool(
        re.search(r"\b(order|appointment)\b.{0,35}\b(confirmed|placed|booked|cancelled)\b", lower)
    )
    if claims_confirmation and not ctx.context.confirmed_ids:
        return GuardrailFunctionOutput(
            tripwire_triggered=True,
            output_info="Blocked unverified confirmation claim (no backend transaction succeeded).",
        )
    if mentioned_ids and claims_confirmation and not mentioned_ids.issubset(ctx.context.confirmed_ids):
        return GuardrailFunctionOutput(
            tripwire_triggered=True,
            output_info=f"Blocked hallucinated transaction IDs: {mentioned_ids - ctx.context.confirmed_ids}",
        )
    return GuardrailFunctionOutput(tripwire_triggered=False, output_info="ok")


# ==============================================================================
# 4. Supervisor + 2 Specialist Agents (OpenAI Agents SDK)
# ==============================================================================

def _order_instructions(ctx: RunContextWrapper[DemoContext], agent: Agent[DemoContext]) -> str:
    pending = json.dumps(ctx.context.last_quote) if ctx.context.last_quote else "None"
    return (
        "You are the friendly Order Specialist Agent. You handle ordering ANY item in the catalog "
        "(flowers delivered to a forest cabin, clinic supplements, etc.).\n"
        f"Pending Quote in Session: {pending}\n\n"
        "Guidelines:\n"
        "- Speak in clear, friendly plain English (avoid raw markdown backticks).\n"
        "- Always call `tool_search_items` first if you need exact `item_id` values or current stock.\n"
        "- Call `tool_calculate_quote` to verify live stock and compute price + delivery fee before placing an order.\n"
        "- Only call `tool_place_order(confirm=True)` after the user confirms the quote (or explicitly asks to confirm).\n"
        "- If the user asks about doctors, symptoms, or appointments, IMMEDIATELY call `transfer_to_appointment_agent` (do not just say you will transfer — invoke the handoff tool right away).\n"
        "- NEVER invent stock or claim an order is confirmed if `tool_place_order` fails or stock is 0."
    )


def _appointment_instructions(ctx: RunContextWrapper[DemoContext], agent: Agent[DemoContext]) -> str:
    slots_ctx = json.dumps(ctx.context.last_slots[:5]) if ctx.context.last_slots else "None"
    return (
        "You are the friendly Appointment Specialist Agent.\n"
        f"Recently Shown Open Slots: {slots_ctx}\n\n"
        "Guidelines:\n"
        "- Speak in clear, friendly plain English using doctor names, specialties, dates, and times.\n"
        "- Match symptoms naturally (e.g. back pain / fever -> General Medicine; heart/chest -> Cardiology; skin/rash -> Dermatology).\n"
        "- Always call `tool_search_providers` and `tool_get_open_slots` to get real unbooked slots.\n"
        "- When the user selects a slot (by time, doctor, 'first one', or slot_id), call `tool_book_appointment`.\n"
        "- If the user asks about ordering flowers, items, or products, IMMEDIATELY call `transfer_to_order_agent` (do not just say you will transfer — invoke the handoff tool right away).\n"
        "- NEVER invent time slots or confirm a booking unless `tool_book_appointment` returned ok=true."
    )


def build_agents() -> tuple[Agent[DemoContext], Agent[DemoContext], Agent[DemoContext]]:
    order_agent = Agent[DemoContext](
        name="Order Agent",
        handoff_description="Handles any item order (flowers in a forest, medicine, etc.): browse items, check stock, quote total, confirm order, track orders.",
        instructions=_order_instructions,
        tools=[tool_search_items, tool_calculate_quote, tool_place_order, tool_check_orders],
        output_guardrails=[verify_real_confirmation],
    )

    appointment_agent = Agent[DemoContext](
        name="Appointment Agent",
        handoff_description="Handles patient appointments: search doctors, check real open slots, book, list, or cancel appointments.",
        instructions=_appointment_instructions,
        tools=[
            tool_search_providers,
            tool_get_open_slots,
            tool_book_appointment,
            tool_cancel_appointment,
            tool_list_appointments,
        ],
        output_guardrails=[verify_real_confirmation],
    )

    def _on_handoff(target: str):
        async def hook(ctx: RunContextWrapper[DemoContext]) -> None:
            ctx.context.handoffs.append(target)

        return hook

    supervisor_agent = Agent[DemoContext](
        name="Supervisor Agent",
        instructions=(
            "You are the friendly front-desk Supervisor Agent.\n"
            "- If the user wants to order anything (flowers, forest delivery, vitamins, quotes, tracking orders) -> transfer to Order Agent.\n"
            "- If the user mentions symptoms, doctors, or booking/viewing/cancelling an appointment -> transfer to Appointment Agent.\n"
            "- Otherwise greet them warmly and explain you can help with orders or appointments."
        ),
        handoffs=[
            handoff(order_agent, tool_name_override="transfer_to_order_agent", on_handoff=_on_handoff("Order Agent")),
            handoff(
                appointment_agent,
                tool_name_override="transfer_to_appointment_agent",
                on_handoff=_on_handoff("Appointment Agent"),
            ),
        ],
        output_guardrails=[verify_real_confirmation],
    )

    order_agent.handoffs = [
        handoff(
            appointment_agent,
            tool_name_override="transfer_to_appointment_agent",
            on_handoff=_on_handoff("Appointment Agent"),
        )
    ]
    appointment_agent.handoffs = [
        handoff(
            order_agent,
            tool_name_override="transfer_to_order_agent",
            on_handoff=_on_handoff("Order Agent"),
        )
    ]

    return supervisor_agent, order_agent, appointment_agent


# ==============================================================================
# 5. Runner Entrypoint (Real OpenAI LLM Only)
# ==============================================================================

def _resolve_run_config(model_override: Model | None = None) -> tuple[RunConfig, str]:
    if model_override is not None:
        return RunConfig(model=model_override, tracing_disabled=True), "test_model_override"

    get_settings.cache_clear()
    settings = get_settings()
    api_key = settings.resolved_api_key
    if not api_key:
        raise services.ServiceError(
            "No LLM API key is set in backend/.env. Set GEMINI_API_KEY (or OPENAI_API_KEY).",
            status_code=503,
        )
    base_url = settings.resolved_base_url
    model_name = settings.resolved_model
    use_responses = base_url is None
    return (
        RunConfig(
            model=model_name,
            model_provider=OpenAIProvider(
                api_key=api_key,
                base_url=base_url,
                use_responses=use_responses,
            ),
            tracing_disabled=base_url is not None,
        ),
        model_name,
    )


async def start_session(db: AsyncIOMotorDatabase) -> dict[str, Any]:
    session = {
        "session_id": f"SES-{uuid.uuid4().hex[:6].upper()}",
        "active_agent": "Supervisor Agent",
        "messages": [],
    }
    await db["chat_sessions"].insert_one({**session})
    return session


async def run_chat_message(
    db: AsyncIOMotorDatabase,
    session_id: str,
    message: str,
    model_override: Model | None = None,
) -> dict[str, Any]:
    session = await db["chat_sessions"].find_one({"session_id": session_id}, {"_id": 0})
    if not session:
        raise services.ServiceError(f"Session '{session_id}' not found.", status_code=404)

    run_config, model_label = _resolve_run_config(model_override)
    supervisor, order_agent, appt_agent = build_agents()
    agent_map = {
        "Supervisor Agent": supervisor,
        "Order Agent": order_agent,
        "Appointment Agent": appt_agent,
    }
    starting_agent = agent_map.get(session.get("active_agent", "Supervisor Agent"), supervisor)

    ctx = DemoContext(
        db=db,
        session_id=session_id,
        last_quote=session.get("last_quote"),
        last_slots=session.get("last_slots", []),
    )
    history = [
        {"role": m["role"], "content": m["content"]}
        for m in session.get("messages", [])[-14:]
        if m.get("role") in {"user", "assistant"}
    ]
    history.append({"role": "user", "content": message})

    guardrail_hit = False
    active_agent = starting_agent.name

    try:
        result = await Runner.run(
            starting_agent=starting_agent,
            input=history,
            context=ctx,
            run_config=run_config,
            max_turns=8,
        )
        reply = str(result.final_output or "")
        active_agent = result.last_agent.name if result.last_agent else starting_agent.name
    except OutputGuardrailTripwireTriggered as exc:
        guardrail_hit = True
        reply = (
            "Safety Guardrail Blocked Reply: The agent tried to confirm something "
            "that was not actually saved in the database."
        )
        ctx.log("Safety Guardrail", "Blocked unverified confirmation", str(exc.guardrail_result.output.output_info))
    except APIStatusError as exc:
        raise services.ServiceError(f"OpenAI API error ({exc.status_code}): {exc.message}", status_code=exc.status_code) from exc
    except OpenAIError as exc:
        raise services.ServiceError(f"OpenAI API error: {exc}", status_code=502) from exc

    await db["chat_sessions"].update_one(
        {"session_id": session_id},
        {
            "$push": {
                "messages": {
                    "$each": [
                        {"role": "user", "content": message},
                        {"role": "assistant", "content": reply, "agent": active_agent},
                    ]
                }
            },
            "$set": {
                "active_agent": active_agent,
                "last_quote": None if ctx.confirmed_ids else ctx.last_quote,
                "last_slots": ctx.last_slots,
            },
        },
    )

    return {
        "session_id": session_id,
        "reply": reply,
        "active_agent": active_agent,
        "model": model_label,
        "handoffs": ctx.handoffs,
        "tools_used": ctx.tools_used,
        "quick_actions": ctx.quick_actions,
        "guardrail_blocked": guardrail_hit,
    }
