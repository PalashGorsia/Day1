"""
TOOLS = the only things an agent is allowed to DO.

Each @function_tool turns a normal Python function into a tool the model can call.
The SDK reads the function name, type hints and docstring and shows them to the model,
so the docstring is effectively the tool's instruction manual.

Notice: the patient's ID is NOT a tool argument. It comes from `ctx.context`
(set by our code after "login"), so the model can never pick a different patient.
"""

from dataclasses import dataclass

from agents import RunContextWrapper, function_tool

import fake_backend as backend


@dataclass
class PatientContext:
    """Private data our code passes along with each run. The LLM never sees it."""
    patient_id: str


# ---------------- Appointment tools ----------------

@function_tool
def search_doctors(specialty: str | None = None, location: str | None = None) -> dict:
    """Find doctors. specialty: e.g. 'cardiology', 'dermatology', 'general'. location: 'Downtown' or 'Uptown'."""
    return backend.search_doctors(specialty, location)


@function_tool
def get_available_slots(doctor_id: str) -> dict:
    """Get free appointment slots and the consultation fee for a doctor."""
    return backend.get_available_slots(doctor_id)


@function_tool
def create_appointment(ctx: RunContextWrapper[PatientContext], doctor_id: str, slot: str,
                       patient_confirmed: bool) -> dict:
    """Book an appointment. Only call after the patient has said YES to a summary.
    Set patient_confirmed=True only if they explicitly confirmed."""
    return backend.create_appointment(ctx.context.patient_id, doctor_id, slot, patient_confirmed)


@function_tool
def get_my_appointments(ctx: RunContextWrapper[PatientContext]) -> dict:
    """List the current patient's appointments."""
    return backend.get_my_appointments(ctx.context.patient_id)


@function_tool
def reschedule_appointment(ctx: RunContextWrapper[PatientContext], appointment_id: str, new_slot: str,
                           patient_confirmed: bool) -> dict:
    """Move an appointment to another free slot of the same doctor.
    Only call after the patient has said YES to a summary."""
    return backend.reschedule_appointment(ctx.context.patient_id, appointment_id, new_slot, patient_confirmed)


@function_tool
def cancel_appointment(ctx: RunContextWrapper[PatientContext], appointment_id: str,
                       patient_confirmed: bool) -> dict:
    """Cancel an appointment. Only call after the patient has said YES."""
    return backend.cancel_appointment(ctx.context.patient_id, appointment_id, patient_confirmed)


# ---------------- Order tools ----------------

@function_tool
def search_catalog(query: str) -> dict:
    """Search clinic medicines and lab tests. Returns price, stock and whether a prescription is needed."""
    return backend.search_catalog(query)


@function_tool
def verify_prescription(ctx: RunContextWrapper[PatientContext], item_id: str) -> dict:
    """Check if the current patient has a valid prescription for an item."""
    return backend.verify_prescription(ctx.context.patient_id, item_id)


@function_tool
def calculate_order_total(item_id: str, quantity: int) -> dict:
    """Get the official subtotal, tax and total for an item and quantity."""
    return backend.calculate_order_total(item_id, quantity)


@function_tool
def create_order(ctx: RunContextWrapper[PatientContext], item_id: str, quantity: int,
                 patient_confirmed: bool) -> dict:
    """Place an order. Only call after the patient has said YES to the order summary."""
    return backend.create_order(ctx.context.patient_id, item_id, quantity, patient_confirmed)


@function_tool
def get_order_status(ctx: RunContextWrapper[PatientContext], order_id: str) -> dict:
    """Get the status of one of the current patient's orders."""
    return backend.get_order_status(ctx.context.patient_id, order_id)


# ---------------- General ----------------

@function_tool
def request_human_handoff(ctx: RunContextWrapper[PatientContext], reason: str) -> dict:
    """Pass the conversation to clinic staff (unsupported, clinical, urgent or stuck requests)."""
    return backend.request_human_handoff(ctx.context.patient_id, reason)
