"""Core Interactive Booking Agent with Playbook-driven Validation Loop."""

import datetime
import re
import sys
import uuid
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

import config
from agent.intent_classifier import classify_intent
from agent.llm_client import LLMToolRunner, build_system_prompt, detect_llm_provider
from agent.playbook_loader import Playbook, PlaybookLoader
from agent.slot_extractor import extract_slots
from backend.database import DatabaseManager, DELIVERY_WINDOWS
from backend.validators import ValidationResult, validate_clinic_state, validate_florist_state
from tools.clinic_tools import register_clinic_tools
from tools.florist_tools import register_florist_tools
from tools.registry import ToolRegistry

CONFIRM_WORDS = {
    "yes", "y", "yeah", "yep", "yup", "yess", "confirm", "confirmed", "comfirm",
    "confrim", "confrm", "cnfirm", "ok", "okay", "sure", "proceed", "go ahead",
    "book it", "book", "place order", "submit", "done", "haan", "yes please",
    "confirm it", "do it",
}

REJECT_WORDS = {
    "no", "n", "nope", "cancel", "abort", "stop", "never mind", "nevermind", "dont", "don't",
}

RESET_WORDS = {"reset", "start over", "new booking", "clear", "restart"}


@dataclass
class AgentTurnResponse:
    reply: str
    session_id: str
    runtime_env: str
    intelligence_used: str
    active_domain: Optional[str]
    stage: str
    draft: Dict[str, Any]
    missing_fields: List[str]
    validation_errors: Dict[str, str]
    validation_retries: int
    tool_calls: List[Dict[str, Any]]
    playbook_title: Optional[str] = None
    last_result: Optional[Dict[str, Any]] = None
    llm_error: Optional[str] = None

    def to_dict(self) -> Dict[str, Any]:
        return {
            "reply": self.reply,
            "session_id": self.session_id,
            "runtime_env": self.runtime_env,
            "intelligence_used": self.intelligence_used,
            "active_domain": self.active_domain,
            "stage": self.stage,
            "draft": {k: v for k, v in self.draft.items() if not k.startswith("_") and not k.startswith("unknown_")},
            "missing_fields": self.missing_fields,
            "validation_errors": self.validation_errors,
            "validation_retries": self.validation_retries,
            "tool_calls": self.tool_calls,
            "playbook_title": self.playbook_title,
            "last_result": self.last_result,
            "llm_error": self.llm_error,
        }


@dataclass
class AgentSession:
    session_id: str = field(default_factory=lambda: uuid.uuid4().hex[:10])
    runtime_env: str = config.DEFAULT_RUNTIME_ENV
    intelligence_mode: str = config.DEFAULT_INTELLIGENCE_MODE
    active_domain: Optional[str] = None
    stage: str = "idle"  # idle | disambiguate | collecting | confirming | completed
    draft: Dict[str, Any] = field(default_factory=dict)
    expected_fields: List[str] = field(default_factory=list)
    validation_retries: int = 0
    last_validation: Dict[str, Any] = field(default_factory=dict)
    messages: List[Dict[str, str]] = field(default_factory=list)
    last_result: Optional[Dict[str, Any]] = None

    def reset_flow(self) -> None:
        self.active_domain = None
        self.stage = "idle"
        self.draft = {}
        self.expected_fields = []
        self.validation_retries = 0
        self.last_validation = {}
        self.last_result = None


def _edit_distance(a: str, b: str) -> int:
    if len(a) < len(b):
        return _edit_distance(b, a)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a):
        curr = [i + 1]
        for j, cb in enumerate(b):
            curr.append(min(prev[j + 1] + 1, curr[j] + 1, prev[j] + (ca != cb)))
        prev = curr
    return prev[-1]


def _is_confirmation(text: str) -> bool:
    cleaned = re.sub(r"[,!?.]+", " ", text.lower()).strip()
    if cleaned in CONFIRM_WORDS:
        return True
    tokens = cleaned.split()
    confirm_tokens = {
        "yes", "yeah", "yep", "yup", "yess", "y", "ok", "okay", "sure", "confirm",
        "confirmed", "comfirm", "confrim", "confrm", "cnfirm", "proceed", "please",
        "book", "order", "place", "it", "go", "ahead", "submit", "done", "haan",
    }
    if bool(tokens) and len(tokens) <= 5 and all(t in confirm_tokens for t in tokens):
        return True
    if len(tokens) == 1 and 5 <= len(tokens[0]) <= 11:
        if _edit_distance(tokens[0], "confirm") <= 2 or _edit_distance(tokens[0], "confirmed") <= 2:
            return True
    return False


class InteractiveBookingAgent:
    """Orchestrates runtime awareness, playbooks, backend tools, validation loops, and replies."""

    def __init__(
        self,
        db: Optional[DatabaseManager] = None,
        playbook_loader: Optional[PlaybookLoader] = None,
        runtime_env: str = config.DEFAULT_RUNTIME_ENV,
        intelligence_mode: str = config.DEFAULT_INTELLIGENCE_MODE,
    ):
        self.db = db or DatabaseManager()
        self.playbook_loader = playbook_loader or PlaybookLoader()
        self.playbooks = self.playbook_loader.load_all()
        self.registry = ToolRegistry()
        register_clinic_tools(self.registry, self.db)
        register_florist_tools(self.registry, self.db)
        self.llm_runner = LLMToolRunner(self.registry)

        self.default_runtime_env = runtime_env if runtime_env in config.VALID_RUNTIME_ENVS else "auto"
        self.default_intelligence_mode = (
            intelligence_mode if intelligence_mode in config.VALID_INTELLIGENCE_MODES else "auto"
        )
        self.sessions: Dict[str, AgentSession] = {}

    def get_or_create_session(
        self,
        session_id: Optional[str] = None,
        runtime_env: Optional[str] = None,
        intelligence_mode: Optional[str] = None,
    ) -> AgentSession:
        if session_id and session_id in self.sessions:
            sess = self.sessions[session_id]
        else:
            sess = AgentSession(
                session_id=session_id or uuid.uuid4().hex[:10],
                runtime_env=runtime_env or self.default_runtime_env,
                intelligence_mode=intelligence_mode or self.default_intelligence_mode,
            )
            self.sessions[sess.session_id] = sess

        if runtime_env and runtime_env in config.VALID_RUNTIME_ENVS and runtime_env != sess.runtime_env:
            sess.runtime_env = runtime_env
            sess.reset_flow()
        if intelligence_mode and intelligence_mode in config.VALID_INTELLIGENCE_MODES:
            sess.intelligence_mode = intelligence_mode
        return sess

    def handle_message(
        self,
        message: str,
        session_id: Optional[str] = None,
        runtime_env: Optional[str] = None,
        intelligence_mode: Optional[str] = None,
    ) -> AgentTurnResponse:
        session = self.get_or_create_session(
            session_id=session_id,
            runtime_env=runtime_env,
            intelligence_mode=intelligence_mode,
        )
        text = (message or "").strip()
        trace_start = len(self.registry.trace_log)
        session.messages.append({"role": "user", "content": text})

        if not text:
            reply = "Please tell me how I can help you book a clinic appointment or order flowers."
            session.messages.append({"role": "assistant", "content": reply})
            return self._build_response(session, reply, "local", trace_start)

        # Explicit reset
        if text.lower() in RESET_WORDS:
            session.reset_flow()
            reply = (
                f"Session reset (Runtime Environment: **{session.runtime_env}**). "
                "How can I help you today?"
            )
            session.messages.append({"role": "assistant", "content": reply})
            return self._build_response(session, reply, "local", trace_start)

        # Optional LLM path
        provider = detect_llm_provider()
        use_llm = (
            session.intelligence_mode == "llm"
            or (session.intelligence_mode == "auto" and provider is not None)
        )
        if use_llm:
            if not provider:
                reply = (
                    "LLM mode was requested, but no API key (`GEMINI_API_KEY`, `OPENAI_API_KEY`) "
                    "or `OLLAMA_BASE_URL` is configured. Switch Intelligence Mode to `auto` or `local`."
                )
                session.messages.append({"role": "assistant", "content": reply})
                return self._build_response(session, reply, "llm_unconfigured", trace_start)
            try:
                sys_prompt = build_system_prompt(
                    session.runtime_env, self.playbooks, datetime.date.today().isoformat()
                )
                reply = self.llm_runner.run_turn(
                    provider=provider,
                    system_prompt=sys_prompt,
                    history=session.messages,
                    runtime_env=session.runtime_env,
                )
                self._sync_session_from_llm_tools(session, trace_start)
                session.messages.append({"role": "assistant", "content": reply})
                return self._build_response(session, reply, f"llm:{provider}", trace_start)
            except Exception as exc:
                if session.intelligence_mode == "llm":
                    reply = f"LLM call failed ({exc}). Please check credentials or switch to Local Playbook Intelligence."
                    session.messages.append({"role": "assistant", "content": reply})
                    return self._build_response(session, reply, f"llm_error:{provider}", trace_start, llm_error=str(exc))
                # In "auto" mode, log warning and gracefully fall back to Local Playbook Intelligence Engine
                print(f"[Agent] {provider} fallback triggered: {exc}", file=sys.stderr)
                llm_fallback_err = str(exc)
        else:
            llm_fallback_err = None

        if not use_llm:
            llm_fallback_err = None

        reply = self._run_local_playbook_turn(session, text)
        session.messages.append({"role": "assistant", "content": reply})
        return self._build_response(session, reply, "local_playbook", trace_start, llm_error=llm_fallback_err)

    def _sync_session_from_llm_tools(self, session: AgentSession, trace_start: int) -> None:
        """Keep session domain, stage, and confirmation card synced when LLM executes tools."""
        session.last_result = None
        recent = self.registry.trace_log[trace_start:]
        for tc in recent:
            if tc.get("domain") in ("clinic", "florist"):
                session.active_domain = tc["domain"]
                if session.stage in ("idle", "disambiguate"):
                    session.stage = "collecting"
            res = tc.get("result") or {}
            if tc.get("tool_name") in ("book_appointment", "book_flower_order") and res.get("status") == "confirmed":
                session.stage = "completed"
                session.last_result = res

    def _run_local_playbook_turn(self, session: AgentSession, text: str) -> str:
        lower = text.lower().strip()

        # Check explicit domain switch command in auto mode
        if session.runtime_env == "auto":
            if re.search(r"\bswitch\s+to\s+(?:the\s+)?clinic\b", lower):
                session.reset_flow()
                session.active_domain = "clinic"
                session.stage = "collecting"
                return self._prompt_next_clinic_step(session, intro="Switched to **Clinic Appointment Booking**.")
            if re.search(r"\bswitch\s+to\s+(?:the\s+)?(?:florist|flowers?)\b", lower):
                session.reset_flow()
                session.active_domain = "florist"
                session.stage = "collecting"
                return self._prompt_next_florist_step(session, intro="Switched to **Florist Flower Orders**.")

        # Handle disambiguation reply if we previously asked Clinic vs Florist
        if session.stage == "disambiguate":
            if re.fullmatch(r"\s*1\s*", lower):
                text = "clinic appointment"
            elif re.fullmatch(r"\s*2\s*", lower):
                text = "florist flower order"

        decision = classify_intent(
            text,
            runtime_env=session.runtime_env,
            active_domain=session.active_domain if session.stage in ("collecting", "confirming") else None,
        )

        # Runtime boundary guard (Gurdev's runtime environment point)
        if decision.action == "env_mismatch":
            other = decision.detected_domain or "another domain"
            return (
                f"I am currently running inside the **{session.runtime_env.title()}** runtime environment, "
                f"so I only process {session.runtime_env} requests here (your message appears to be about **{other}**).\n\n"
                f"If you want to work across both domains, switch the Runtime Environment to **auto** or **{other}**, "
                f"or tell me how I can help with **{session.runtime_env}**."
            )

        # General conversational message (greetings / non-booking queries in local mode)
        if decision.action == "general_chat":
            if re.search(r"\b(?:hi+|hello+|hey+|hlo+|hola|namaste|good\s+(?:morning|afternoon|evening)|help|what\s+can\s+you\s+do)\b", lower):
                return (
                    "Hello! Welcome to **Care & Bloom AI**.\n"
                    "We currently offer two services:\n"
                    "- **Clinic Appointment Booking** (choose a doctor, check live time slots & fees, and book)\n"
                    "- **Flower Orders** (browse bouquets, check live stock, and schedule delivery)\n\n"
                    "What would you like to do today?"
                )
            return (
                "I'm currently running on the offline Clinic & Flower Playbook engine because the Gemini API could not be reached for general Q&A.\n"
                "I can still help you right now with **Clinic Appointments** and **Flower Orders** — just tell me a doctor, specialty, or flower you'd like to book!"
            )

        # Ambiguous generic request in auto mode (Dinesh's disambiguation point)
        if decision.action == "disambiguate":
            pending = extract_slots(text, domain=None, db=self.db)
            session.draft.update(pending)
            session.stage = "disambiguate"
            session.expected_fields = ["domain"]
            hints = []
            if session.draft.get("_pending_date"):
                hints.append(f"date `{session.draft['_pending_date']}`")
            if session.draft.get("_pending_time"):
                hints.append(f"time `{session.draft['_pending_time']}`")
            if session.draft.get("_pending_delivery_window"):
                hints.append(f"window `{session.draft['_pending_delivery_window']}`")
            hint_str = f" for {', '.join(hints)}" if hints else ""
            return (
                f"I noticed a generic booking/order request{hint_str}, and I'm running in **auto** multi-domain mode.\n"
                "Could you clarify which service you need?\n"
                "1. **Clinic Appointment Booking** (book a doctor / specialist visit)\n"
                "2. **Florist Flower Order** (order flowers / bouquets for delivery)"
            )

        # Cancel existing booking/order by code
        if decision.action == "cancel" and decision.cancel_code:
            code = decision.cancel_code
            if decision.domain == "clinic" or code.startswith("CLN-"):
                res = self.registry.execute("cancel_appointment", {"confirmation_code": code})
                if res.get("status") == "cancelled":
                    return f"Appointment **{code}** ({res['slot_date']} at {res['slot_time']}) has been cancelled and the slot is now open."
                return f"Could not cancel appointment: {res.get('error', 'Unknown error')}"
            if decision.domain == "florist" or code.startswith("FLR-"):
                res = self.registry.execute("cancel_flower_order", {"order_code": code})
                if res.get("status") == "cancelled":
                    return f"Flower order **{code}** has been cancelled and {res['restored_quantity']} unit(s) were restored to inventory."
                return f"Could not cancel flower order: {res.get('error', 'Unknown error')}"

        # View existing bookings/orders
        if decision.action == "view_bookings":
            return self._handle_view_bookings(session, decision.domain)

        # Browse catalog / doctors / availability without wiping active draft
        if decision.action == "browse" and decision.domain:
            return self._handle_browse(session, decision.domain, text)

        # Main Playbook Booking Flow
        domain = decision.domain
        assert domain in ("clinic", "florist")

        if session.stage == "completed":
            session.reset_flow()

        session.active_domain = domain
        # Promote any pending cross-turn clues saved during disambiguation
        if domain == "clinic":
            if "_pending_date" in session.draft and "slot_date" not in session.draft:
                session.draft["slot_date"] = session.draft.pop("_pending_date")
            if "_pending_time" in session.draft and "slot_time" not in session.draft:
                session.draft["slot_time"] = session.draft.pop("_pending_time")
            session.draft.pop("_pending_delivery_window", None)
        else:
            if "_pending_date" in session.draft and "delivery_date" not in session.draft:
                session.draft["delivery_date"] = session.draft.pop("_pending_date")
            if "_pending_delivery_window" in session.draft and "delivery_window" not in session.draft:
                session.draft["delivery_window"] = session.draft.pop("_pending_delivery_window")
            session.draft.pop("_pending_time", None)

        # Handle confirmation turn
        was_confirming = session.stage == "confirming"
        if was_confirming:
            clean_lower = lower.strip(" .!?")
            if _is_confirmation(lower):
                return self._execute_booking_write(session)
            if clean_lower in REJECT_WORDS:
                session.reset_flow()
                return "No problem — I cancelled this draft. Tell me anytime if you'd like to start a new booking."

        # Extract parameters from this message and merge into draft
        updates = extract_slots(
            text,
            domain=domain,
            db=self.db,
            expected_fields=session.expected_fields,
        )
        # If user is in confirming stage and sent something that neither confirms nor changes any field,
        # avoid silently repeating the whole form — ask clearly with guidance.
        if was_confirming and not updates:
            return (
                "Your booking details are ready above. Please click **Confirm & Book** (or reply **confirm**) "
                "to finalize, or let me know which field to change (for example, time, date, or phone)."
            )
        # If user changed doctor, drop unknown_doctor_query; if user changed flower, drop unknown_flower_query
        for k, v in updates.items():
            if v is None:
                session.draft.pop(k, None)
            else:
                session.draft[k] = v

        # Special clinic resolution: if user gave specialty and no doctor_id yet, resolve via get_doctors tool
        if domain == "clinic" and session.draft.get("specialty") and not session.draft.get("doctor_id"):
            doc_res = self.registry.execute("get_doctors", {"specialty": session.draft["specialty"]})
            docs = doc_res.get("doctors", [])
            if len(docs) == 1:
                session.draft["doctor_id"] = docs[0]["id"]
                session.draft["doctor_name"] = docs[0]["name"]

        session.stage = "collecting"
        if domain == "clinic":
            return self._prompt_next_clinic_step(session)
        return self._prompt_next_florist_step(session)

    def _handle_view_bookings(self, session: AgentSession, domain: Optional[str]) -> str:
        sections: List[str] = []
        if domain in (None, "clinic"):
            res = self.registry.execute("get_appointments", {})
            appts = res.get("appointments", [])
            if appts:
                lines = ["**Clinic Appointments:**"]
                for a in appts[:8]:
                    lines.append(
                        f"- `{a['confirmation_code']}` [{a['status']}] — {a['doctor_name']} ({a['specialty']}) "
                        f"on {a['slot_date']} at {a['slot_time']} for {a['patient_name']}"
                    )
                sections.append("\n".join(lines))
            else:
                sections.append("**Clinic Appointments:** None found.")
        if domain in (None, "florist"):
            res = self.registry.execute("get_flower_orders", {})
            orders = res.get("orders", [])
            if orders:
                lines = ["**Florist Orders:**"]
                for o in orders[:8]:
                    lines.append(
                        f"- `{o['order_code']}` [{o['status']}] — {o['quantity']}x {o['flower_name']} "
                        f"(${o['total_price']:.2f}) on {o['delivery_date']} ({o['delivery_window']}) for {o['customer_name']}"
                    )
                sections.append("\n".join(lines))
            else:
                sections.append("**Florist Orders:** None found.")
        return "\n\n".join(sections)

    def _handle_browse(self, session: AgentSession, domain: str, text: str) -> str:
        if domain == "clinic":
            docs = self.registry.execute("get_doctors", {}).get("doctors", [])
            target_date = extract_slots(text, "clinic", self.db).get("slot_date")
            slots_res = self.registry.execute(
                "get_clinic_slots", {"slot_date": target_date} if target_date else {}
            )
            slots = slots_res.get("slots", [])
            lines = ["**Clinic Doctors & Consultation Fees:**"]
            for d in docs:
                doc_slots = [s for s in slots if s["doctor_id"] == d["id"]]
                sample = ", ".join(f"{s['slot_date']} {s['slot_time']}" for s in doc_slots[:4])
                lines.append(
                    f"- **{d['name']}** ({d['specialty']}) — ${d['consultation_fee']:.2f} | Next open: {sample or 'None'}"
                )
            if session.stage in ("collecting", "confirming") and session.draft:
                lines.append("\nYour current booking draft is still saved — let me know which doctor, date, or slot you'd like!")
            else:
                lines.append("\nWhich doctor and date would you like to book?")
                session.active_domain = "clinic"
                session.stage = "collecting"
                session.expected_fields = ["doctor_id", "slot_date", "slot_time"]
            return "\n".join(lines)

        # Florist browse
        catalog = self.registry.execute("get_flower_catalog", {}).get("flowers", [])
        lines = ["**Florist Flower Catalog & Live Stock:**"]
        for f in catalog:
            stock_label = f"{f['stock_qty']} in stock" if f["stock_qty"] > 0 else "OUT OF STOCK"
            lines.append(f"- **{f['name']}** ({f['category']}, {f['color']}) — ${f['unit_price']:.2f} [{stock_label}]")
        if session.stage in ("collecting", "confirming") and session.draft:
            lines.append("\nYour current order draft is still saved — tell me which flower or detail you'd like to continue with!")
        else:
            lines.append("\nWhich flowers and quantity would you like to order?")
            session.active_domain = "florist"
            session.stage = "collecting"
            session.expected_fields = ["flower_id", "quantity"]
        return "\n".join(lines)

    def _prompt_next_clinic_step(self, session: AgentSession, intro: str = "") -> str:
        playbook = self.playbooks["clinic"]

        # Read backend data first per playbook SOP
        doctors = self.registry.execute("get_doctors", {}).get("doctors", [])
        slot_query: Dict[str, Any] = {}
        if session.draft.get("doctor_id"):
            slot_query["doctor_id"] = session.draft["doctor_id"]
        if session.draft.get("slot_date"):
            slot_query["slot_date"] = session.draft["slot_date"]
        slots_res = self.registry.execute("get_clinic_slots", slot_query)
        open_slots = slots_res.get("slots", [])

        validation = validate_clinic_state(self.db, session.draft, playbook.required_field_names)
        session.last_validation = {
            "is_valid": validation.is_valid,
            "missing_fields": validation.missing_fields,
            "errors": validation.errors,
            "suggestions": validation.suggestions,
        }

        # Validation Error Loop (Himanshu's loop)
        if validation.errors:
            session.validation_retries += 1
            for err_field in list(validation.errors.keys()):
                if err_field in ("slot_time", "slot_date", "patient_phone", "patient_name"):
                    session.draft.pop(err_field, None)
                elif err_field == "doctor_id":
                    session.draft.pop("doctor_id", None)
                    session.draft.pop("doctor_name", None)
                    session.draft.pop("unknown_doctor_query", None)

            max_retries = playbook.validation_loop.get("max_validation_retries", 6)
            session.expected_fields = list(validation.errors.keys())
            parts = []
            if intro:
                parts.append(intro)
            parts.append(f"**Validation check failed** (attempt {session.validation_retries}/{max_retries}):")
            for msg in validation.errors.values():
                parts.append(f"- {msg}")
            for sug in validation.suggestions:
                parts.append(f"- {sug}")
            if not validation.suggestions and doctors:
                parts.append(
                    "- Available doctors: "
                    + ", ".join(f"{d['name']} ({d['specialty']})" for d in doctors)
                )
            parts.append("\nPlease provide an updated value so we can continue.")
            return "\n".join(parts)

        # Missing fields prompt (selection fields first, then patient contact fields)
        if validation.missing_fields:
            missing = validation.missing_fields
            selection_missing = [f for f in ("doctor_id", "slot_date", "slot_time") if f in missing]
            contact_missing = [f for f in ("patient_name", "patient_phone") if f in missing]

            lines: List[str] = []
            if intro:
                lines.append(intro)

            if selection_missing:
                session.expected_fields = selection_missing
                if "doctor_id" in selection_missing:
                    # Check if date & time already given to highlight doctors free then
                    if session.draft.get("slot_date") and session.draft.get("slot_time"):
                        free_then = [
                            s for s in open_slots
                            if s["slot_date"] == session.draft["slot_date"]
                            and s["slot_time"] == session.draft["slot_time"]
                        ]
                        if free_then:
                            lines.append(
                                f"Doctors available on **{session.draft['slot_date']}** at **{session.draft['slot_time']}**:"
                            )
                            for s in free_then:
                                lines.append(f"- **{s['doctor_name']}** ({s['specialty']}) — ${s['consultation_fee']:.2f}")
                    else:
                        lines.append("Here are our clinic doctors:")
                        for d in doctors:
                            lines.append(f"- **{d['name']}** ({d['specialty']}) — ${d['consultation_fee']:.2f}")
                elif "slot_date" in selection_missing:
                    valid_dates = self.db.get_valid_clinic_dates()
                    doc_label = session.draft.get("doctor_name", "your doctor")
                    lines.append(
                        f"Available clinic dates for **{doc_label}**: {', '.join(valid_dates[:6])}"
                    )
                elif "slot_time" in selection_missing:
                    doc_label = session.draft.get("doctor_name", "your doctor")
                    date_label = session.draft.get("slot_date")
                    times = sorted({s["slot_time"] for s in open_slots})
                    lines.append(
                        f"Available time slots for **{doc_label}** on **{date_label}**: {', '.join(times) or 'None'}"
                    )

                prompts = [playbook.get_field_spec(f)["prompt"] for f in selection_missing]
                lines.append("")
                if len(prompts) == 1:
                    lines.append(prompts[0])
                else:
                    lines.append("To check availability and proceed, please share:")
                    for p in prompts:
                        lines.append(f"- {p}")
                return "\n".join(lines)

            # All selection fields valid; ask for patient contact details
            session.expected_fields = contact_missing
            doc_name = session.draft.get("doctor_name")
            lines.append(
                f"Great — **{doc_name}** is available on **{session.draft['slot_date']}** at **{session.draft['slot_time']}**!"
            )
            if len(contact_missing) == 1:
                lines.append(playbook.get_field_spec(contact_missing[0])["prompt"])
            else:
                lines.append("To finalize your booking, please provide:")
                for f in contact_missing:
                    lines.append(f"- {playbook.get_field_spec(f)['prompt']}")
                lines.append("- *(Optional)* Reason for visit (default: General Consultation)")
            return "\n".join(lines)

        # Everything validated -> Confirmation step!
        session.stage = "confirming"
        session.expected_fields = []
        doc = next((d for d in doctors if d["id"] == session.draft["doctor_id"]), None)
        doc_name = doc["name"] if doc else session.draft.get("doctor_name")
        spec = doc["specialty"] if doc else session.draft.get("specialty", "")
        fee = doc["consultation_fee"] if doc else 0.0
        reason = session.draft.get("reason") or "General Consultation"
        return (
            "Please review and **confirm** your clinic appointment details:\n"
            f"- **Doctor:** {doc_name} ({spec})\n"
            f"- **Date & Time:** {session.draft['slot_date']} at {session.draft['slot_time']}\n"
            f"- **Consultation Fee:** ${fee:.2f}\n"
            f"- **Patient Name:** {session.draft['patient_name']}\n"
            f"- **Phone:** {session.draft['patient_phone']}\n"
            f"- **Reason:** {reason}\n\n"
            "Reply **confirm** to book this appointment, or tell me what you'd like to change."
        )

    def _prompt_next_florist_step(self, session: AgentSession, intro: str = "") -> str:
        playbook = self.playbooks["florist"]

        # Read backend catalog & delivery capacity per playbook SOP
        catalog = self.registry.execute("get_flower_catalog", {}).get("flowers", [])
        if session.draft.get("flower_id"):
            self.registry.execute(
                "check_flower_stock",
                {
                    "flower_id": session.draft["flower_id"],
                    "quantity": session.draft.get("quantity") or 1,
                },
            )
        slot_query = {"slot_date": session.draft["delivery_date"]} if session.draft.get("delivery_date") else {}
        delivery_slots = self.registry.execute("get_delivery_slots", slot_query).get("slots", [])

        validation = validate_florist_state(self.db, session.draft, playbook.required_field_names)
        session.last_validation = {
            "is_valid": validation.is_valid,
            "missing_fields": validation.missing_fields,
            "errors": validation.errors,
            "suggestions": validation.suggestions,
        }

        # Validation Error Loop (stock/quantity/date/window/phone/address)
        if validation.errors:
            session.validation_retries += 1
            for err_field in list(validation.errors.keys()):
                if err_field == "flower_id":
                    session.draft.pop("flower_id", None)
                    session.draft.pop("flower_name", None)
                    session.draft.pop("unknown_flower_query", None)
                else:
                    session.draft.pop(err_field, None)

            max_retries = playbook.validation_loop.get("max_validation_retries", 6)
            session.expected_fields = list(validation.errors.keys())
            parts = []
            if intro:
                parts.append(intro)
            parts.append(f"**Order validation check failed** (attempt {session.validation_retries}/{max_retries}):")
            for msg in validation.errors.values():
                parts.append(f"- {msg}")
            for sug in validation.suggestions:
                parts.append(f"- {sug}")
            parts.append("\nPlease share an updated value to proceed.")
            return "\n".join(parts)

        # Missing fields prompt (item & delivery selection first, then customer/address)
        if validation.missing_fields:
            missing = validation.missing_fields
            item_missing = [
                f for f in ("flower_id", "quantity", "delivery_date", "delivery_window")
                if f in missing
            ]
            customer_missing = [
                f for f in ("customer_name", "customer_phone", "delivery_address")
                if f in missing
            ]

            lines: List[str] = []
            if intro:
                lines.append(intro)

            if item_missing:
                session.expected_fields = item_missing
                if "flower_id" in item_missing:
                    lines.append("Here are our fresh flowers currently in stock:")
                    for f in catalog:
                        if f["stock_qty"] > 0:
                            lines.append(f"- **{f['name']}** — ${f['unit_price']:.2f} ({f['stock_qty']} available)")
                elif "delivery_date" in item_missing:
                    valid_dates = self.db.get_valid_delivery_dates()
                    lines.append(f"Available delivery dates: {', '.join(valid_dates[:6])}")
                elif "delivery_window" in item_missing:
                    open_wins = [s["window"] for s in delivery_slots] or DELIVERY_WINDOWS
                    lines.append(
                        f"Open delivery windows on **{session.draft['delivery_date']}**: {', '.join(open_wins)}"
                    )

                prompts = [playbook.get_field_spec(f)["prompt"] for f in item_missing]
                lines.append("")
                if len(prompts) == 1:
                    lines.append(prompts[0])
                else:
                    lines.append("Please provide the missing order details:")
                    for p in prompts:
                        lines.append(f"- {p}")
                return "\n".join(lines)

            # Item, quantity, date & window verified -> ask for recipient/customer details
            session.expected_fields = customer_missing
            flower = next((f for f in catalog if f["id"] == session.draft["flower_id"]), None)
            fl_name = flower["name"] if flower else session.draft.get("flower_name")
            qty = int(session.draft["quantity"])
            total = (flower["unit_price"] * qty) if flower else 0.0
            lines.append(
                f"Stock confirmed: **{qty}x {fl_name}** (${total:.2f}) for delivery on "
                f"**{session.draft['delivery_date']}** ({session.draft['delivery_window']})."
            )
            if len(customer_missing) == 1:
                lines.append(playbook.get_field_spec(customer_missing[0])["prompt"])
            else:
                lines.append("To complete your order, please share:")
                for f in customer_missing:
                    lines.append(f"- {playbook.get_field_spec(f)['prompt']}")
                lines.append("- *(Optional)* A gift note message")
            return "\n".join(lines)

        # All fields valid -> Confirmation step!
        session.stage = "confirming"
        session.expected_fields = []
        flower = next((f for f in catalog if f["id"] == session.draft["flower_id"]), None)
        fl_name = flower["name"] if flower else session.draft.get("flower_name")
        unit_price = flower["unit_price"] if flower else 0.0
        qty = int(session.draft["quantity"])
        total = round(unit_price * qty, 2)
        note = session.draft.get("gift_note") or "(None)"
        return (
            "Please review and **confirm** your flower order:\n"
            f"- **Item:** {qty}x {fl_name} (${unit_price:.2f} each)\n"
            f"- **Total Price:** ${total:.2f}\n"
            f"- **Delivery:** {session.draft['delivery_date']} — {session.draft['delivery_window']}\n"
            f"- **Address:** {session.draft['delivery_address']}\n"
            f"- **Customer:** {session.draft['customer_name']} ({session.draft['customer_phone']})\n"
            f"- **Gift Note:** {note}\n\n"
            "Reply **confirm** to place this order, or tell me what you'd like to change."
        )

    def _execute_booking_write(self, session: AgentSession) -> str:
        if session.active_domain == "clinic":
            args = {
                "doctor_id": int(session.draft["doctor_id"]),
                "slot_date": session.draft["slot_date"],
                "slot_time": session.draft["slot_time"],
                "patient_name": session.draft["patient_name"],
                "patient_phone": session.draft["patient_phone"],
                "reason": session.draft.get("reason") or "General Consultation",
            }
            res = self.registry.execute("book_appointment", args)
            if res.get("status") == "confirmed":
                session.stage = "completed"
                session.last_result = res
                session.expected_fields = []
                return (
                    f"**Appointment Confirmed!**\n"
                    f"- **Confirmation Code:** `{res['confirmation_code']}`\n"
                    f"- **Doctor:** {res['doctor_name']} ({res['specialty']})\n"
                    f"- **Date & Time:** {res['slot_date']} at {res['slot_time']}\n"
                    f"- **Patient:** {res['patient_name']} ({res['patient_phone']})\n"
                    f"- **Consultation Fee:** ${res['consultation_fee']:.2f}\n"
                    f"- **Calendar Link:** {res['calendly_link']}"
                )
            # Write-time validation failed (e.g. concurrent slot booking) -> loop back!
            session.stage = "collecting"
            session.validation_retries += 1
            session.draft.pop("slot_time", None)
            session.expected_fields = ["slot_time"]
            avail = res.get("available_times", [])
            alt = f" Available times: {', '.join(avail)}." if avail else ""
            return f"Booking could not be finalized: {res.get('error')}{alt}\nWhich time slot would you like instead?"

        # Florist write tool
        args = {
            "flower_id": int(session.draft["flower_id"]),
            "quantity": int(session.draft["quantity"]),
            "delivery_date": session.draft["delivery_date"],
            "delivery_window": session.draft["delivery_window"],
            "delivery_address": session.draft["delivery_address"],
            "customer_name": session.draft["customer_name"],
            "customer_phone": session.draft["customer_phone"],
            "gift_note": session.draft.get("gift_note") or "",
        }
        res = self.registry.execute("book_flower_order", args)
        if res.get("status") == "confirmed":
            session.stage = "completed"
            session.last_result = res
            session.expected_fields = []
            note_line = f"\n- **Gift Note:** {res['gift_note']}" if res.get("gift_note") else ""
            return (
                f"**Flower Order Confirmed!**\n"
                f"- **Order Code:** `{res['order_code']}`\n"
                f"- **Item:** {res['quantity']}x {res['flower_name']}\n"
                f"- **Total Charged:** ${res['total_price']:.2f}\n"
                f"- **Remaining Inventory:** {res['remaining_stock']} left\n"
                f"- **Delivery:** {res['delivery_date']} ({res['delivery_window']})\n"
                f"- **Address:** {res['delivery_address']}\n"
                f"- **Customer:** {res['customer_name']} ({res['customer_phone']})"
                f"{note_line}"
            )
        # Write-time validation failed -> re-enter loop
        session.stage = "collecting"
        session.validation_retries += 1
        session.draft.pop("quantity", None)
        session.expected_fields = ["quantity"]
        return f"Order could not be finalized: {res.get('error')}\nPlease provide an updated quantity or flower choice."

    def _build_response(
        self,
        session: AgentSession,
        reply: str,
        intelligence_used: str,
        trace_start: int,
        llm_error: Optional[str] = None,
    ) -> AgentTurnResponse:
        playbook_title = None
        if session.active_domain and session.active_domain in self.playbooks:
            playbook_title = self.playbooks[session.active_domain].display_name
        return AgentTurnResponse(
            reply=reply,
            session_id=session.session_id,
            runtime_env=session.runtime_env,
            intelligence_used=intelligence_used,
            active_domain=session.active_domain,
            stage=session.stage,
            draft=dict(session.draft),
            missing_fields=list(session.last_validation.get("missing_fields", [])),
            validation_errors=dict(session.last_validation.get("errors", {})),
            validation_retries=session.validation_retries,
            tool_calls=self.registry.pop_recent_trace(trace_start),
            playbook_title=playbook_title,
            last_result=session.last_result,
            llm_error=llm_error,
        )
