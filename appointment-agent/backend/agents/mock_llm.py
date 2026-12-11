"""MOCK LLM — deterministic stand-in for Claude when no API key is configured.

It behaves like a tool-calling chat model: given the conversation (including tool results)
it returns an AIMessage that either requests tool calls or replies to the user. It runs
inside the same LangGraph loop, tools, confirmation policy and database as the real LLM.

It re-derives its working memory from the conversation on every step (what the user asked,
what tools returned), then picks the next missing piece of information or action. It is
intentionally simpler than a real model; set ANTHROPIC_API_KEY for real reasoning.
"""
from __future__ import annotations

import json
import uuid
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Optional

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, ToolMessage

from agents import nlu
from config.business_profiles import load_profile
from config.settings import get_settings
from services.time_utils import hhmm_to_minutes, pretty_date, pretty_time, today_local
from workflows.policies import is_affirmative, is_negative

COMMITS = {"book": "book_appointment", "reschedule": "modify_appointment", "cancel": "cancel_appointment"}
COMMIT_NAMES = set(COMMITS.values())
TOD = {"morning": (0, 720), "afternoon": (720, 1020), "evening": (1020, 1440)}


@dataclass
class ToolEvent:
    idx: int
    name: str
    args: dict
    result: dict


@dataclass
class Slots:
    intent: Optional[str] = None
    business: Optional[str] = None
    service_id: Optional[str] = None
    provider_id: Optional[str] = None
    date: Optional[str] = None
    time: Optional[str] = None
    tod: Optional[str] = None
    booking_ref: Optional[str] = None
    consultation_type: Optional[str] = None
    switched: bool = False


@dataclass
class Customer:
    phone: Optional[str] = None
    name: Optional[str] = None
    email: Optional[str] = None
    record: Optional[dict] = None
    lookup_done: bool = False
    bookings: list = field(default_factory=list)


def _call(name: str, args: dict, text: str = "") -> AIMessage:
    return AIMessage(content=text, tool_calls=[{"name": name, "args": args, "id": f"mock_{uuid.uuid4().hex[:12]}",
                                                "type": "tool_call"}])


def _say(text: str, **extra: Any) -> AIMessage:
    return AIMessage(content=text, additional_kwargs={"mock": extra} if extra else {})


def _text(m: BaseMessage) -> str:
    return m.text if hasattr(m, "text") else str(m.content)


class MockToolCallingLLM:
    def invoke(self, messages: list[BaseMessage], state: dict) -> AIMessage:
        return Planner(messages, state).decide()


class Planner:
    def __init__(self, messages: list[BaseMessage], state: dict):
        self.messages = messages
        self.state = state
        self.turn = state.get("turn", 1)
        self.pending = state.get("pending_action")
        self.ui_business = state.get("business_type")
        self.events = self._tool_events()
        self.last_human_idx = max((i for i, m in enumerate(messages) if isinstance(m, HumanMessage)), default=-1)
        self.user = _text(messages[self.last_human_idx]) if self.last_human_idx >= 0 else ""
        commit_idx = [e.idx for e in self.events if e.name in COMMIT_NAMES and e.result.get("ok")
                      and e.idx < self.last_human_idx]
        self.episode_start = max(commit_idx, default=-1)
        self.turn_events = [e for e in self.events if e.idx > self.last_human_idx]
        self.customer = self._customer()
        self.s = self._slots()

    # ------------------------------------------------------------ memory
    def _tool_events(self) -> list[ToolEvent]:
        calls: dict[str, tuple[str, dict]] = {}
        events = []
        for i, m in enumerate(self.messages):
            if isinstance(m, AIMessage):
                for tc in m.tool_calls:
                    calls[tc["id"]] = (tc["name"], tc.get("args") or {})
            elif isinstance(m, ToolMessage) and m.tool_call_id in calls:
                try:
                    result = json.loads(_text(m))
                except json.JSONDecodeError:
                    result = {"ok": False, "error": {"message": _text(m)}}
                name, args = calls[m.tool_call_id]
                events.append(ToolEvent(i, name, args, result))
        return events

    def _prev_ai_text(self, before_idx: int) -> str:
        for m in reversed(self.messages[:before_idx]):
            if isinstance(m, AIMessage) and _text(m):
                return _text(m)
        return ""

    def _prev_ai_options(self, before_idx: int) -> list[dict]:
        for m in reversed(self.messages[:before_idx]):
            if isinstance(m, AIMessage) and _text(m):
                return (m.additional_kwargs.get("mock") or {}).get("options", [])
        return []

    def _customer(self) -> Customer:
        c = Customer()
        for i, m in enumerate(self.messages):
            if not isinstance(m, HumanMessage):
                continue
            t = _text(m)
            asked_name = "full name" in self._prev_ai_text(i).lower()
            c.phone = nlu.parse_phone(t) or c.phone
            c.email = nlu.parse_email(t) or c.email
            c.name = nlu.parse_name(t, asked_name) or c.name
        for e in self.events:
            if not e.result.get("ok"):
                continue
            data = e.result["data"]
            if e.name == "get_customer_details" and e.args.get("contact_number"):
                phone = nlu.parse_phone(e.args["contact_number"]) or e.args["contact_number"]
                if phone == c.phone:
                    c.lookup_done = True
                    if data.get("found"):
                        c.record = data["customer"]
                        c.bookings = data["customer"].get("bookings", [])
            elif e.name == "register_customer":
                if data["customer"]["contact_number"] == c.phone:
                    c.record, c.lookup_done = data["customer"], True
        if c.record and not c.name:
            c.name = c.record["name"]
        return c

    def _slots(self) -> Slots:
        s = Slots(business=self.ui_business)
        tz = self._tz(self.ui_business)
        today = today_local(tz)
        for i, m in enumerate(self.messages):
            if i <= self.episode_start or not isinstance(m, HumanMessage):
                continue
            t = _text(m)
            if i == self.last_human_idx and self.state.get("switched_from") and self.ui_business != s.business:
                # Business switched from the UI selector this turn.
                s.business, s.switched = self.ui_business, True
                s.service_id = s.provider_id = s.time = None
                if s.intent in ("cancel", "reschedule", "status"):
                    s.intent = None
            intent = nlu.detect_intent(t)
            if intent and not (is_affirmative(t) and s.intent):
                if s.intent in (None, "status") or intent in ("cancel", "reschedule"):
                    s.intent = intent
                elif intent == "book" and nlu.strong_book_intent(t):
                    s.intent = "book"
            svc = nlu.detect_service(t)
            biz = svc[0] if svc else nlu.detect_business(t)
            if biz and s.business and biz != s.business and s.intent not in ("cancel", "reschedule", "status"):
                s.switched = True
                s.service_id = s.provider_id = s.time = None
            if biz and s.intent not in ("cancel", "reschedule", "status"):
                s.business = biz
            if svc and s.intent not in ("cancel", "reschedule", "status"):
                if svc[1] != s.service_id:
                    s.provider_id = None
                s.service_id = svc[1]
            new_date = nlu.parse_date(t, today)
            if new_date:
                s.date = new_date
            new_time = nlu.parse_time(t)
            tod = nlu.parse_time_of_day(t)
            if new_time:
                s.time, s.tod = new_time, None
            elif tod:
                s.tod, s.time = tod, None
            idx = nlu.parse_choice_index(t)
            if idx is not None and not new_time:
                options = self._prev_ai_options(i)
                if options:
                    opt = options[idx - 1] if 0 < idx <= len(options) else (options[-1] if idx == -1 else None)
                    if opt:
                        s.date, s.time, s.provider_id = opt["date"], opt["time"], opt["provider_id"]
            prov = self._provider_mention(t)
            if prov:
                s.provider_id = prov
            s.booking_ref = nlu.parse_booking_ref(t) or s.booking_ref
            s.consultation_type = nlu.parse_consultation_type(t) or s.consultation_type
        if s.intent is None and (s.service_id or s.date):
            s.intent = "book"
        return s

    def _provider_mention(self, text: str) -> Optional[str]:
        t = text.lower()
        for name, pid in self._known_providers().items():
            for token in name.lower().replace("dr.", "").split():
                if len(token) > 3 and token in t:
                    return pid
        return None

    def _known_providers(self) -> dict[str, str]:
        known = {}
        for e in self.events:
            if not e.result.get("ok"):
                continue
            d = e.result["data"]
            for doc in d.get("doctors", []) or []:
                known[doc["name"]] = doc["id"]
            for p in d.get("providers", []) or []:
                known[p["provider_name"]] = p["provider_id"]
            for svc in d.get("services", []) or []:
                for f in svc.get("florists", []) or []:
                    known[f["name"]] = f["id"]
        return known

    def _tz(self, business: Optional[str]) -> str:
        try:
            return load_profile(business).get("timezone") if business else get_settings().app_timezone
        except ValueError:
            return get_settings().app_timezone

    def _episode_events(self, name: str, ok: Optional[bool] = None) -> list[ToolEvent]:
        return [e for e in self.events if e.idx > self.episode_start and e.name == name
                and (ok is None or bool(e.result.get("ok")) == ok)]

    def _turn_event(self, name: str) -> Optional[ToolEvent]:
        evs = [e for e in self.turn_events if e.name == name]
        return evs[-1] if evs else None

    # ------------------------------------------------------------ policy
    def decide(self) -> AIMessage:
        msg = self._decide()
        ctx = self._turn_event("get_business_context")
        if not msg.tool_calls and ctx and ctx.result.get("ok"):
            earlier = [e for e in self.events if e.name == "get_business_context" and e.idx < self.last_human_idx]
            if earlier and earlier[-1].args.get("business_type") != ctx.args.get("business_type"):
                note = (f"_Switched to **{ctx.result['data']['display_name']}** — I've kept the details you already "
                        "shared._\n\n")
                msg = AIMessage(content=note + _text(msg), additional_kwargs=msg.additional_kwargs)
        return msg

    def _decide(self) -> AIMessage:
        s, user = self.s, self.user

        # 1. A write just happened this turn -> report it.
        for action, tool in COMMITS.items():
            ev = self._turn_event(tool)
            if ev:
                return self._report_commit(action, ev)

        # 2. User explicitly confirmed a summary from an earlier turn -> commit.
        if self.pending and self.pending.get("turn", self.turn) < self.turn and is_affirmative(user):
            args = self.pending["args"]
            tool = COMMITS[self.pending["action"]]
            commit_args = ({"booking_details": args["booking_details"]} if tool == "book_appointment"
                           else {"booking_id": args["booking_id"], "new_details": args["new_details"]}
                           if tool == "modify_appointment" else {"booking_id": args["booking_id"]})
            return _call(tool, commit_args)

        # 3. User declined a pending summary without giving new details.
        new_info = any([nlu.parse_date(user, date.today()), nlu.parse_time(user), nlu.detect_service(user),
                        nlu.parse_choice_index(user), nlu.parse_time_of_day(user)])
        if self.pending and is_negative(user) and not new_info:
            return _say("No problem — nothing has been booked or changed. What would you like to change "
                        "(date, time, service or provider)?")

        # 4. Off-topic / FAQ question with no booking information.
        if nlu.is_question(user) and not new_info and not nlu.parse_booking_ref(user) and not nlu.parse_phone(user):
            answer = self._faq(user)
            if answer:
                return _say(answer + self._resume_hint())

        # 5. Business context (first contact or switch between clinic/florist).
        if s.business and not self._turn_event("get_business_context") and (
                s.business != self.ui_business or not any(
                    e.name == "get_business_context" and e.args.get("business_type") == s.business for e in self.events)):
            return _call("get_business_context", {"business_type": s.business})

        if s.intent == "status":
            return self._status_flow()
        if s.intent == "cancel":
            return self._cancel_flow()
        if s.intent == "reschedule":
            return self._reschedule_flow()
        if s.intent == "book":
            return self._book_flow()
        return self._greet()

    # ------------------------------------------------------------ flows
    def _greet(self) -> AIMessage:
        if not self.s.business:
            return _say("Hi! I'm your booking assistant. I can book appointments at **CareWell Family Clinic** "
                        "(doctor consultations) or **Petal & Stem Floral Studio** (floral & wedding consultations).\n\n"
                        "Which one do you need, and what would you like to book?")
        p = load_profile(self.s.business)
        extra = ""
        if self.s.switched or (self.state.get("switched_from") and self.state.get("switched_from") != self.s.business):
            extra = f"Switched to **{p['display_name']}** — I'll keep the details you've already shared. "
        return _say(f"{extra}I can help you **book**, **reschedule**, **cancel** or **check** an appointment at "
                    f"**{p['display_name']}** ({p['tagline'].lower()}). What would you like to do?")

    def _book_flow(self) -> AIMessage:
        s, c = self.s, self.customer
        if not s.business:
            return _say("Happy to help you book. Is this for the **clinic** (doctor consultation) or the **florist** "
                        "(flowers, bouquets, wedding/event decoration)?")
        profile = load_profile(s.business)

        # Service
        if not s.service_id:
            ev = self._turn_event("get_services")
            if not ev:
                return _call("get_services", {"business_type": s.business})
            lines = [f"- **{x['category'] if s.business == 'clinic' else x['name']}** — {x['description']} "
                     f"({x['duration_minutes']} min{', ₹%d' % x['price'] if x.get('price') else ''})"
                     for x in ev.result["data"]["services"]]
            return _say(f"Sure! Which {profile['service_label']} do you need?\n\n" + "\n".join(lines))

        # Provider context (doctors / florist services) — once per service in this episode.
        if s.business == "clinic" and not any(e.name == "get_doctors" for e in self.events if e.idx > self.episode_start):
            return _call("get_doctors", {"specialty": self._category(s.service_id)})
        if s.business == "florist" and not any(e.name == "get_florist_services" and
                                               e.args.get("service_type") == self._category(s.service_id)
                                               for e in self.events if e.idx > self.episode_start):
            return _call("get_florist_services", {"service_type": self._category(s.service_id)})

        if not s.date:
            names = self._provider_names_for_service()
            who = f" with {', '.join(names)}" if names else ""
            return _say(f"Great — {self._service_name()}{who}. Which **date** would you prefer "
                        f"(and a time or morning/afternoon if you have a preference)?")

        # Availability
        avail = self._availability_for(s.service_id, s.date)
        if avail is None:
            failed = self._turn_event("get_availability")
            if failed and not failed.result.get("ok"):
                return self._availability_failure(failed)
            return _call("get_availability", self._availability_args(s.business, s.service_id, s.date, s.provider_id))

        chosen = self._choose_slot(avail)
        if isinstance(chosen, AIMessage):
            return chosen
        prov_id, time = chosen

        # Customer
        if not c.phone:
            known = f" Thanks, {c.name}!" if c.name else ""
            return _say(f"**{pretty_time(time)}** on **{pretty_date(s.date)}** is available.{known} "
                        f"To hold it, please share your {'full name and ' if not c.name else ''}mobile number.")
        if not c.lookup_done:
            return _call("get_customer_details", {"contact_number": c.phone})
        if not c.record:
            if not c.name:
                return _say(f"Looks like you're new here — welcome! What's your **full name**, please? "
                            f"(Mobile {c.phone} noted.)")
            details = {"name": c.name, "contact_number": c.phone}
            if c.email:
                details["email"] = c.email
            return _call("register_customer", {"customer_details": details})

        # Summary & confirmation
        details = {"business_type": s.business, "service_id": s.service_id, "provider_id": prov_id,
                   "date": s.date, "time": time, "customer_id": c.record["id"],
                   "consultation_type": s.consultation_type or profile["consultation_types"][0]}
        ev = self._turn_event("request_user_confirmation")
        if ev:
            if ev.result.get("ok"):
                return self._present_summary(ev.result["data"]["summary"])
            return self._prepare_failed(ev)
        if self.pending and self.pending.get("action") == "book" and self._same_book(self.pending["args"], details):
            return self._present_summary(self.pending["summary"], again=True)
        return _call("request_user_confirmation", {"action": "book", "booking_details": details})

    def _choose_slot(self, avail: dict):
        """Return (provider_id, time) or an AIMessage asking the user to choose."""
        s = self.s
        providers = [p for p in avail["providers"] if not s.provider_id or p["provider_id"] == s.provider_id]
        if s.provider_id and not providers:
            providers = avail["providers"]
        prov_note = ""
        if s.provider_id and providers and not providers[0]["slots"] and len(avail["providers"]) > 1:
            prov_note = f"{providers[0]['provider_name']} has no free slots that day. "
            providers = avail["providers"]

        if s.time:
            for p in providers:
                if s.time in p["slots"]:
                    return p["provider_id"], s.time
            target = hhmm_to_minutes(s.time)
            same_day = sorted(((p, t) for p in providers for t in p["slots"]),
                              key=lambda pt: abs(hhmm_to_minutes(pt[1]) - target))[:4]
            options = [{"provider_id": p["provider_id"], "provider_name": p["provider_name"], "date": avail["date"],
                        "time": t} for p, t in sorted(same_day, key=lambda pt: hhmm_to_minutes(pt[1]))]
            options += self._other_day_options(avail)[: 6 - len(options) if options else 3][:2 if options else 3]
            msg = f"Sorry — **{pretty_time(s.time)}** on **{avail['date_display']}** isn't available"
            if not same_day:
                msg += " (no open slots that day)"
            if not options:
                return _say(msg + ", and I couldn't find openings in the next two weeks. Would you like another service?")
            return _say(f"{msg}. Here are the closest alternatives:\n\n{self._format_options(options)}"
                        "\n\nReply with an option number, or tell me another time/date.", options=options)

        lo, hi = TOD.get(s.tod, (0, 1440))
        options = []
        for p in providers:
            slots = [t for t in p["slots"] if lo <= hhmm_to_minutes(t) < hi]
            step = max(1, len(slots) // 3)
            options += [{"provider_id": p["provider_id"], "provider_name": p["provider_name"], "date": avail["date"],
                         "time": t} for t in slots[::step][:3]]
        options = options[:6]
        when = f" {s.tod}" if s.tod else ""
        if options:
            return _say(f"{prov_note}Here are available **{self._service_name()}** slots on **{avail['date_display']}**"
                        f"{when}:\n\n{self._format_options(options)}\n\nWhich one works for you? "
                        "(Reply with the option number or a time.)", options=options)
        others = self._other_day_options(avail)
        any_day = [{"provider_id": p["provider_id"], "provider_name": p["provider_name"], "date": avail["date"], "time": t}
                   for p in providers for t in p["slots"][:2]] if s.tod else []
        options = (any_day + others)[:6]
        reason = (f"there are no {s.tod} slots on {avail['date_display']}" if s.tod
                  else f"there are no open slots on {avail['date_display']}")
        if not options:
            return _say(f"{prov_note}Sorry — {reason}, and nothing in the next two weeks either. Would you like a different service?")
        return _say(f"{prov_note}Sorry — {reason}. Here are the nearest alternatives:\n\n{self._format_options(options)}"
                    "\n\nWould any of these work?", options=options)

    def _other_day_options(self, avail: dict) -> list[dict]:
        out = []
        for d in (avail.get("other_days") or [])[:3]:
            out.append({"provider_id": d["provider_id"], "provider_name": d["provider_name"], "date": d["date"],
                        "time": d["first_slots"][0]})
        return out

    def _format_options(self, options: list[dict]) -> str:
        return "\n".join(f"{i}. **{pretty_time(o['time'])}** — {pretty_date(o['date'])} with {o['provider_name']}"
                         for i, o in enumerate(options, 1))

    def _present_summary(self, sm: dict, again: bool = False) -> AIMessage:
        lead = "Just to confirm, here's the booking:" if not again else "This booking is still waiting for your confirmation:"
        price = f"\n- **Fee:** ₹{sm['price']:.0f}" if sm.get("price") else ""
        return _say(f"{lead}\n\n- **Service:** {sm['service_name']} ({sm['duration_minutes']} min)\n"
                    f"- **With:** {sm['provider_name']}\n- **When:** {sm['date_display']} at {sm['time_display']} "
                    f"({sm['timezone']})\n- **Type:** {sm.get('consultation_type') or '-'}\n"
                    f"- **Name:** {sm['customer_name']} ({sm['contact_number']}){price}\n\n"
                    "Shall I confirm this booking? (yes / no)")

    def _prepare_failed(self, ev: ToolEvent) -> AIMessage:
        err = ev.result.get("error") or {}
        alts = (err.get("details") or {}).get("alternatives") or []
        extra = (" Nearby times: " + ", ".join(pretty_time(a) for a in alts) + ".") if alts else ""
        return _say(f"Hmm, I couldn't prepare that: {err.get('message')}.{extra} Which time would you like instead?")

    def _availability_failure(self, ev: ToolEvent) -> AIMessage:
        err = ev.result.get("error") or {}
        if err.get("retryable"):
            return _say("Sorry — our scheduling system isn't responding right now (I retried automatically, "
                        "but it still failed). Nothing has been booked. Would you like me to **try again**?")
        return _say(f"I couldn't check availability: {err.get('message')}")

    def _report_commit(self, action: str, ev: ToolEvent) -> AIMessage:
        r = ev.result
        if not r.get("ok"):
            err = r.get("error") or {}
            if err.get("code") == "SLOT_CONFLICT":
                return _say("Oh no — that slot was taken by someone else just now, so I couldn't book it. "
                            "Would you like me to show the next available times?")
            return _say(f"I couldn't complete that: {err.get('message')}")
        if action == "book":
            b = r["data"]["booking"]
            policies = load_profile(b["business_id"])["policies"]
            return _say(f"✅ **Booked!** Your booking reference is **{b['id']}**.\n\n"
                        f"- {b['service_name']} with {b['provider_name']}\n- {b['date_display']} at {b['time_display']}\n"
                        f"- Name: {b['customer_name']}\n\n_{policies[0]}_\n\nAnything else I can help with?")
        if action == "reschedule":
            b = r["data"]["booking"]
            return _say(f"✅ **Rescheduled.** Booking **{b['id']}** moved from {r['data']['previous']} to "
                        f"**{b['date_display']} at {b['time_display']}** with {b['provider_name']}.")
        b = r["data"]["booking"]
        return _say(f"✅ Booking **{b['id']}** ({b['service_name']} on {b['date_display']} at {b['time_display']}) "
                    "has been **cancelled**. Would you like to book a new time?")

    # -- existing bookings ------------------------------------------------
    def _resolve_booking(self, purpose: str) -> tuple[Optional[dict], Optional[AIMessage]]:
        """Find the booking the user means. Returns (booking, None) or (None, message/tool call)."""
        s, c = self.s, self.customer
        if s.booking_ref:
            evs = [e for e in self.events if e.name == "get_booking_details" and
                   (e.args.get("booking_id") or "").upper() == s.booking_ref]
            fresh = [e for e in evs if e.idx > self.last_human_idx]
            if not evs or (purpose == "status" and not fresh):
                return None, _call("get_booking_details", {"booking_id": s.booking_ref})
            ev = evs[-1]
            if not ev.result.get("ok"):
                return None, _say(f"I couldn't find a booking with reference **{s.booking_ref}**. Could you double-check "
                                  "it, or give me the mobile number used for the booking?")
            return ev.result["data"]["booking"], None
        if c.phone:
            if not c.lookup_done:
                return None, _call("get_customer_details", {"contact_number": c.phone})
            active = [b for b in c.bookings if b["status"] == "confirmed" and b["date"] >= today_local(self._tz(None)).isoformat()]
            if not c.record or not c.bookings:
                return None, _say(f"I couldn't find any bookings for {c.phone}. Do you have a booking reference (e.g. BK-7F3K2A)?")
            if purpose != "status" and len(active) == 1:
                return None, _call("get_booking_details", {"booking_id": active[0]["booking_id"]})
            lines = "\n".join(f"- **{b['booking_id']}** — {b['service']} with {b['provider']}, {pretty_date(b['date'])} "
                              f"at {pretty_time(b['time'])} · _{b['status']}_" for b in c.bookings)
            tail = "" if purpose == "status" else f"\n\nWhich booking would you like to {purpose}? (send the reference)"
            return None, _say(f"I found these bookings for **{c.record['name']}**:\n\n{lines}{tail}")
        verb = {"status": "look up", "cancel": "cancel", "reschedule": "reschedule"}[purpose]
        return None, _say(f"Sure, I can {verb} that. Please share your **booking reference** (e.g. BK-7F3K2A) "
                          "or the **mobile number** used for the booking.")

    def _status_flow(self) -> AIMessage:
        b, msg = self._resolve_booking("status")
        if msg:
            return msg
        return _say(f"Here's booking **{b['id']}**:\n\n- **Status:** {b['status']}\n- **Service:** {b['service_name']}\n"
                    f"- **With:** {b['provider_name']}\n- **When:** {b['date_display']} at {b['time_display']} ({b['timezone']})\n"
                    f"- **Name:** {b['customer_name']}\n\nWould you like to reschedule or cancel it?")

    def _cancel_flow(self) -> AIMessage:
        if not self.s.booking_ref and not self.customer.phone and self.pending and self.pending["action"] == "book":
            return _say("No problem — I won't book it. Is there anything else I can help with?")
        b, msg = self._resolve_booking("cancel")
        if msg:
            return msg
        if b["status"] != "confirmed":
            return _say(f"Booking **{b['id']}** is already **{b['status']}**, so there's nothing to cancel.")
        ev = self._turn_event("request_user_confirmation")
        if ev:
            if not ev.result.get("ok"):
                return _say(f"I can't cancel that: {ev.result['error']['message']}")
            return _say(f"You're about to cancel **{b['id']}** — {b['service_name']} with {b['provider_name']} on "
                        f"{b['date_display']} at {b['time_display']}.\n\nAre you sure you want to cancel? (yes / no)")
        if self.pending and self.pending["action"] == "cancel" and self.pending["args"].get("booking_id") == b["id"]:
            return _say(f"Please confirm: cancel booking **{b['id']}**? (yes / no)")
        return _call("request_user_confirmation", {"action": "cancel", "booking_id": b["id"]})

    def _reschedule_flow(self) -> AIMessage:
        s = self.s
        b, msg = self._resolve_booking("reschedule")
        if msg:
            return msg
        if b["status"] != "confirmed":
            return _say(f"Booking **{b['id']}** is **{b['status']}** and can't be rescheduled. Shall I make a new booking instead?")
        if not s.date:
            return _say(f"Found **{b['id']}**: {b['service_name']} with {b['provider_name']} on {b['date_display']} at "
                        f"{b['time_display']}.\n\nWhat **new date** (and time) would you like?")
        avail = self._availability_for(b["service_id"], s.date, b["provider_id"])
        if avail is None:
            failed = self._turn_event("get_availability")
            if failed and not failed.result.get("ok"):
                return self._availability_failure(failed)
            return _call("get_availability", self._availability_args(b["business_id"], b["service_id"], s.date, b["provider_id"]))
        s.provider_id = s.provider_id or b["provider_id"]
        chosen = self._choose_slot(avail)
        if isinstance(chosen, AIMessage):
            return chosen
        prov_id, time = chosen
        new_details = {"date": s.date, "time": time, "provider_id": prov_id}
        ev = self._turn_event("request_user_confirmation")
        if ev:
            if not ev.result.get("ok"):
                return self._prepare_failed(ev)
            sm = ev.result["data"]["summary"]
            return _say(f"Here's the change:\n\n- **Booking:** {sm['booking_id']} ({sm['service_name']})\n"
                        f"- **From:** {sm['from']}\n- **To:** {sm['to']}\n\nShall I go ahead and reschedule? (yes / no)")
        if (self.pending and self.pending["action"] == "reschedule" and self.pending["args"].get("new_details") == new_details
                and self.pending["args"].get("booking_id") == b["id"]):
            sm = self.pending["summary"]
            return _say(f"Still waiting for your OK to move **{sm['booking_id']}** to {sm['to']}. Confirm? (yes / no)")
        return _call("request_user_confirmation", {"action": "reschedule", "booking_id": b["id"], "new_details": new_details})

    # ------------------------------------------------------------ helpers
    def _availability_args(self, business, service_id, day, provider_id) -> dict:
        args = {"business_type": business, "service_id": service_id, "date": day}
        if provider_id:
            args["provider_id"] = provider_id
        if self.s.time:
            args["preferred_time"] = self.s.time
        if self.s.tod:
            args["time_of_day"] = self.s.tod
        return args

    def _availability_for(self, service_id: str, day: str, provider_id: Optional[str] = None) -> Optional[dict]:
        """Latest successful availability result for this service/date, fetched in this turn
        (availability is always re-checked when the user replies, never assumed)."""
        for e in reversed(self.events):
            if (e.name == "get_availability" and e.result.get("ok") and e.idx > self.last_human_idx
                    and e.args.get("service_id") == service_id and e.result["data"]["date"] == day
                    and (not provider_id or e.args.get("provider_id") in (None, provider_id))):
                return e.result["data"]
        return None

    def _category(self, service_id: str) -> str:
        return {"svc-general": "General Physician", "svc-cardiology": "Cardiologist", "svc-dermatology": "Dermatologist",
                "svc-dental": "Dentist", "svc-wedding": "wedding", "svc-arrangement": "arrangement",
                "svc-event": "event", "svc-bouquet": "bouquet"}.get(service_id, service_id)

    def _service_name(self) -> str:
        for e in reversed(self.events):
            if not e.result.get("ok"):
                continue
            for svc in e.result["data"].get("services", []) or []:
                if svc.get("id") == self.s.service_id:
                    return svc["name"]
            if e.name == "get_doctors" and e.result["data"].get("doctors"):
                return f"{e.result['data']['doctors'][0]['specialty']} consultation"
        return self._category(self.s.service_id or "")

    def _provider_names_for_service(self) -> list[str]:
        for e in reversed(self.events):
            if e.name == "get_doctors" and e.result.get("ok"):
                return [d["name"] for d in e.result["data"]["doctors"]]
            if e.name == "get_florist_services" and e.result.get("ok"):
                for svc in e.result["data"]["services"]:
                    if svc["id"] == self.s.service_id:
                        return [f["name"] for f in svc["florists"]]
        return []

    @staticmethod
    def _same_book(a: dict, details: dict) -> bool:
        bd = a.get("booking_details", {})
        return all(str(bd.get(k)) == str(details.get(k)) for k in ("service_id", "provider_id", "date", "time", "customer_id"))

    def _faq(self, text: str) -> Optional[str]:
        business = self.s.business or self.ui_business
        if business:
            ans = nlu.faq_answer(text, load_profile(business)["faq"])
            if ans:
                return ans
        for other in ("clinic", "florist"):
            ans = nlu.faq_answer(text, load_profile(other)["faq"])
            if ans:
                return ans
        return ("That's outside what I can help with here — I'm the booking assistant for the clinic and the florist, "
                "so I can book, reschedule, cancel or look up appointments.")

    def _resume_hint(self) -> str:
        s = self.s
        if self.pending:
            return "\n\nBy the way, your booking summary is still waiting for confirmation — just say **yes** to confirm."
        if s.intent == "book" and s.service_id and not s.date:
            return f"\n\nBack to your booking — which **date** works for your {self._service_name()}?"
        if s.intent == "book" and s.date:
            return "\n\nShall we continue with your booking? Tell me a time or pick one of the options above."
        if s.intent:
            return "\n\nShall we continue where we left off?"
        return "\n\nWould you like to book an appointment?"
