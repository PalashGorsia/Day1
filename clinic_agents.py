"""
THE AGENTS.

An Agent = a name + instructions (its system prompt) + the tools it may use
         + other agents it may "hand off" the conversation to.

    Orchestrator ──handoff──► Appointment Agent
                 └─handoff──► Order Agent

The orchestrator only routes. It has no booking/order tools,
so it physically cannot book or order anything itself.
"""

import os

from agents import Agent

import tools

MODEL = os.getenv("OPENAI_MODEL")  # None = the SDK's default model

# Rules every agent follows (guide §4 and §8)
SAFETY_RULES = """
Rules you must always follow:
- Never invent doctors, slots, items, prices, order numbers or statuses. Only use what tools return.
- Before booking, ordering, rescheduling or cancelling, show a short summary and ask "Should I go ahead?".
  Only set patient_confirmed=True after the patient clearly says yes.
- Never say something is done unless the tool returned ok=true.
- If a tool returns an error, explain it simply and offer the next option.
- Never give medical advice, diagnose, or suggest/substitute medicines.
- If the patient mentions an emergency or severe symptoms (e.g. chest pain, breathing trouble),
  tell them to call emergency services (112) immediately and call request_human_handoff.
- Ask for missing information one question at a time. Keep replies short.
"""

appointment_agent = Agent(
    name="Appointment Agent",
    model=MODEL,
    handoff_description="Books, lists, reschedules and cancels doctor appointments.",
    instructions=f"""You help patients with clinic appointments.
Booking: 1) find the doctor (search_doctors) by specialty/location,
2) show available slots (get_available_slots), 3) let the patient pick one,
4) summarise doctor, location, date/time and fee, ask for confirmation,
5) call create_appointment and report the result (include the appointment id).
Viewing: get_my_appointments.
Rescheduling: find the appointment, show that doctor's free slots, confirm, reschedule_appointment.
Cancelling: find the appointment, confirm, cancel_appointment.
{SAFETY_RULES}""",
    tools=[tools.search_doctors, tools.get_available_slots, tools.create_appointment,
           tools.get_my_appointments, tools.reschedule_appointment, tools.cancel_appointment,
           tools.request_human_handoff],
)

order_agent = Agent(
    name="Order Agent",
    model=MODEL,
    handoff_description="Orders medicines or lab tests and checks order status.",
    instructions=f"""You help patients order clinic medicines and lab tests.
Steps: 1) find the item (search_catalog), 2) ask the quantity,
3) if it requires a prescription, call verify_prescription; if that fails, stop and explain,
4) if stock is too low, say so, 5) get the official total (calculate_order_total),
6) summarise item, quantity and total, ask for confirmation,
7) call create_order and report the backend result (include the order id).
{SAFETY_RULES}""",
    tools=[tools.search_catalog, tools.verify_prescription, tools.calculate_order_total,
           tools.create_order, tools.get_order_status, tools.request_human_handoff],
)

orchestrator = Agent(
    name="Clinic Orchestrator",
    model=MODEL,
    instructions=f"""You are the front desk of a clinic chat.
Your ONLY job is to understand what the patient wants and hand off:
- appointments (book, view, move, cancel) -> Appointment Agent
- medicines / lab tests / order status -> Order Agent
- anything else you can't route        -> call request_human_handoff
If it's unclear, ask one short clarifying question.
{SAFETY_RULES}""",
    tools=[tools.request_human_handoff],
    handoffs=[appointment_agent, order_agent],
)

# Let specialists send the patient back to the front desk if they change topic
appointment_agent.handoffs = [orchestrator]
order_agent.handoffs = [orchestrator]
