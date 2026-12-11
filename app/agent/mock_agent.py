import re
from datetime import date, timedelta
from typing import Any

from app.agent.registry import BusinessRegistry
from app.agent.tools import UnifiedToolbox


class MockAgent:
    """Offline rule-based + stateful slot-filling agent driven by BusinessRegistry."""

    def __init__(self, toolbox: UnifiedToolbox, registry: BusinessRegistry) -> None:
        self.toolbox = toolbox
        self.registry = registry
        self._drafts: dict[str, dict[str, Any]] = {}

    def _extract_date(self, text: str) -> str | None:
        m = re.search(r"\b(20\d{2}-\d{2}-\d{2})\b", text)
        if m:
            return m.group(1)
        lower = text.lower()
        if "tomorrow" in lower:
            return (date.today() + timedelta(days=1)).isoformat()
        if "today" in lower:
            return date.today().isoformat()
        return None

    def _extract_time(self, text: str) -> str | None:
        m = re.search(r"\b(\d{1,2}(?::\d{2})?\s*(?:am|pm))\b", text, re.IGNORECASE)
        if m:
            return m.group(1).upper()
        m24 = re.search(r"\b([01]?\d|2[0-3]):([0-5]\d)\b", text)
        if m24:
            return m24.group(0)
        return None

    def _extract_ref(self, text: str, prefix: str) -> str | None:
        if not prefix:
            return None
        m = re.search(rf"\b({re.escape(prefix)}-[A-Za-z0-9]{{4,10}})\b", text, re.IGNORECASE)
        return m.group(1).upper() if m else None

    def _extract_name(self, text: str) -> str | None:
        patterns = [
            r"(?:my name is|name is|i am|i'm|for)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)",
            r"(?:patient|customer)\s*[:\-]\s*([A-Za-z]+(?:\s+[A-Za-z]+)?)",
        ]
        for pat in patterns:
            m = re.search(pat, text, re.IGNORECASE)
            if m:
                candidate = m.group(1).strip()
                if candidate.lower() not in {"a", "an", "the", "me", "my", "tomorrow", "today"}:
                    return candidate.title()
        return None

    def _extract_address(self, text: str) -> str | None:
        m = re.search(
            r"(?:deliver(?:y)?\s*(?:to|at|address)?|address\s*[:\-])\s*([0-9]+[^,\n.]+(?:,\s*[^.\n]+)?)",
            text,
            re.IGNORECASE,
        )
        if m:
            return m.group(1).strip()
        return None

    def _detect_domain(self, text: str, session_id: str) -> str:
        businesses = self.registry.list_businesses()
        for biz in businesses:
            prefix = biz.get("ref_prefix", "")
            if prefix and self._extract_ref(text, prefix):
                return biz["id"]

        tokens = set(re.findall(r"[a-z0-9_]+", text.lower()))
        best_id = "general"
        best_score = 0
        for biz in businesses:
            kws = {k.lower() for k in biz.get("keywords", [])}
            kws.add(biz["id"].lower())
            kws.add(biz["name"].lower())
            score = len(tokens & kws)
            if score > best_score:
                best_score = score
                best_id = biz["id"]

        if best_score > 0:
            return best_id

        draft = self._drafts.get(session_id)
        if draft:
            return draft["domain"]
        return "general"

    def run_turn(
        self,
        user_message: str,
        history: list[dict[str, str]],
        session_id: str = "default",
    ) -> dict[str, Any]:
        text = user_message.strip()
        lower = text.lower()
        domain = self._detect_domain(text, session_id)
        tool_calls: list[dict[str, Any]] = []

        if domain == "clinic":
            return self._handle_clinic(text, lower, session_id, tool_calls)
        if domain == "flourished":
            return self._handle_flower(text, lower, session_id, tool_calls)
        if domain != "general":
            return self._handle_dynamic_business(domain, text, lower, session_id, tool_calls)

        lines = [
            f"- **{b['name']}**: {b.get('description', '')}"
            for b in self.registry.list_businesses()
        ]
        return {
            "reply": (
                "Hello! I can help you with the following businesses:\n\n"
                + "\n".join(lines)
                + "\n\nWhich business can I help you with today?"
            ),
            "domain": "general",
            "mode": "mock",
            "tool_calls": tool_calls,
        }

    def _handle_dynamic_business(
        self,
        biz_id: str,
        text: str,
        lower: str,
        session_id: str,
        tool_calls: list[dict[str, Any]],
    ) -> dict[str, Any]:
        """Generic config-driven handler for any dynamically registered business."""
        biz = self.registry.get_business(biz_id)
        if not biz or not biz.get("tools"):
            return {
                "reply": f"Business '{biz_id}' has no configured tools.",
                "domain": biz_id,
                "mode": "mock",
                "tool_calls": tool_calls,
            }

        tools = biz["tools"]
        selected_tool = tools[0]
        if any(w in lower for w in ("list", "show", "view", "check", "status")):
            for t in tools:
                if any(w in t["name"].lower() for w in ("list", "get", "check", "status")):
                    selected_tool = t
                    break
        elif any(w in lower for w in ("cancel", "delete", "remove")):
            for t in tools:
                if "cancel" in t["name"].lower():
                    selected_tool = t
                    break
        else:
            for t in tools:
                if t.get("required"):
                    selected_tool = t
                    break

        draft = self._drafts.get(session_id)
        if not draft or draft.get("domain") != biz_id or draft.get("tool_name") != selected_tool["name"]:
            draft = {"domain": biz_id, "tool_name": selected_tool["name"], "slots": {}}

        slots = draft["slots"]
        params = selected_tool.get("parameters", {})
        awaiting = draft.get("awaiting")
        if awaiting and awaiting in params:
            slots[awaiting] = text
        else:
            if name := self._extract_name(text):
                for key in ("customer_name", "patient_name", "client_name", "name"):
                    if key in params:
                        slots[key] = name
            if dt := self._extract_date(text):
                for key in ("date", "appointment_date", "booking_date", "delivery_date"):
                    if key in params:
                        slots[key] = dt
            if tm := self._extract_time(text):
                for key in ("time", "appointment_time", "booking_time"):
                    if key in params:
                        slots[key] = tm

        required = selected_tool.get("required", [])
        missing = [k for k in required if not slots.get(k)]
        if missing:
            next_field = missing[0]
            draft["awaiting"] = next_field
            self._drafts[session_id] = draft
            prompt = params.get(next_field, {}).get("prompt") or f"Please provide `{next_field}`:"
            return {
                "reply": f"I can help with **{biz['name']}**. {prompt}",
                "domain": biz_id,
                "mode": "mock",
                "tool_calls": tool_calls,
            }

        self._drafts.pop(session_id, None)
        _biz, result = self.registry.execute_tool(selected_tool["name"], slots)
        tool_calls.append({"tool": selected_tool["name"], "args": slots, "result": result})
        reply = result.get("message") or str(result)
        return {"reply": reply, "domain": biz_id, "mode": "mock", "tool_calls": tool_calls}

    def _handle_clinic(
        self, text: str, lower: str, session_id: str, tool_calls: list[dict[str, Any]]
    ) -> dict[str, Any]:
        cln_ref = self._extract_ref(text, "CLN")

        if "cancel" in lower and cln_ref:
            res = self.toolbox.clinic_cancel_appointment(booking_ref=cln_ref)
            tool_calls.append({"tool": "clinic_cancel_appointment", "args": {"booking_ref": cln_ref}, "result": res})
            self._drafts.pop(session_id, None)
            return {"reply": res["message"], "domain": "clinic", "mode": "mock", "tool_calls": tool_calls}

        if "reschedule" in lower and cln_ref:
            new_date = self._extract_date(text)
            new_time = self._extract_time(text)
            if not new_date or not new_time:
                return {
                    "reply": f"To reschedule {cln_ref}, please provide both the new date (YYYY-MM-DD) and time (e.g., 2:00 PM).",
                    "domain": "clinic",
                    "mode": "mock",
                    "tool_calls": tool_calls,
                }
            res = self.toolbox.clinic_reschedule_appointment(booking_ref=cln_ref, new_date=new_date, new_time=new_time)
            tool_calls.append({
                "tool": "clinic_reschedule_appointment",
                "args": {"booking_ref": cln_ref, "new_date": new_date, "new_time": new_time},
                "result": res,
            })
            return {"reply": res["message"], "domain": "clinic", "mode": "mock", "tool_calls": tool_calls}

        if "doctor" in lower and ("list" in lower or "available" in lower or "who" in lower or "show" in lower):
            res = self.toolbox.clinic_list_doctors()
            tool_calls.append({"tool": "clinic_list_doctors", "args": {}, "result": res})
            lines = [f"- **{d['name']}** — {d['specialty']} ({d['available_days']})" for d in res["doctors"]]
            return {
                "reply": "Here are our Clinic doctors:\n" + "\n".join(lines),
                "domain": "clinic",
                "mode": "mock",
                "tool_calls": tool_calls,
            }

        if any(w in lower for w in ("list", "show", "view", "check", "my appointment", "my booking")) and "book " not in lower:
            res = self.toolbox.clinic_list_appointments(booking_ref=cln_ref or "")
            tool_calls.append({"tool": "clinic_list_appointments", "args": {"booking_ref": cln_ref or ""}, "result": res})
            appts = res["appointments"]
            if not appts:
                return {"reply": "No Clinic appointments found.", "domain": "clinic", "mode": "mock", "tool_calls": tool_calls}
            lines = [
                f"- **{a['booking_ref']}**: {a['patient_name']} with {a['doctor_name']} on {a['appointment_date']} at {a['appointment_time']} ({a['status']})"
                for a in appts[:5]
            ]
            return {"reply": "Clinic appointments:\n" + "\n".join(lines), "domain": "clinic", "mode": "mock", "tool_calls": tool_calls}

        draft = self._drafts.get(session_id)
        if not draft or draft.get("domain") != "clinic":
            draft = {"domain": "clinic", "slots": {}}

        slots = draft["slots"]
        if name := self._extract_name(text):
            slots["patient_name"] = name
        elif draft.get("awaiting") == "patient_name" and len(text.split()) <= 4:
            slots["patient_name"] = text.title()

        if dt := self._extract_date(text):
            slots["appointment_date"] = dt
        if tm := self._extract_time(text):
            slots["appointment_time"] = tm

        for doc in self.toolbox.clinic.list_doctors():
            last_name = doc["name"].split()[-1].lower()
            if last_name in lower or doc["specialty"].lower() in lower:
                slots["doctor_name"] = doc["name"]
                slots["specialty"] = doc["specialty"]
                break

        missing = [k for k in ("patient_name", "appointment_date", "appointment_time") if not slots.get(k)]
        if missing:
            draft["awaiting"] = missing[0]
            self._drafts[session_id] = draft
            prompts = {
                "patient_name": "What is the patient's full name?",
                "appointment_date": "What date would you like (e.g., 2026-12-15 or tomorrow)?",
                "appointment_time": "What time works best (e.g., 10:00 AM)?",
            }
            return {
                "reply": f"I'd be happy to book your Clinic appointment. {prompts[missing[0]]}",
                "domain": "clinic",
                "mode": "mock",
                "tool_calls": tool_calls,
            }

        self._drafts.pop(session_id, None)
        res = self.toolbox.clinic_book_appointment(
            patient_name=slots["patient_name"],
            appointment_date=slots["appointment_date"],
            appointment_time=slots["appointment_time"],
            doctor_name=slots.get("doctor_name", ""),
            specialty=slots.get("specialty", ""),
        )
        tool_calls.append({"tool": "clinic_book_appointment", "args": slots, "result": res})
        return {"reply": res["message"], "domain": "clinic", "mode": "mock", "tool_calls": tool_calls}

    def _handle_flower(
        self, text: str, lower: str, session_id: str, tool_calls: list[dict[str, Any]]
    ) -> dict[str, Any]:
        flr_ref = self._extract_ref(text, "FLR")

        if "cancel" in lower and flr_ref:
            res = self.toolbox.flower_cancel_order(order_ref=flr_ref)
            tool_calls.append({"tool": "flower_cancel_order", "args": {"order_ref": flr_ref}, "result": res})
            self._drafts.pop(session_id, None)
            return {"reply": res["message"], "domain": "flourished", "mode": "mock", "tool_calls": tool_calls}

        if "update" in lower and flr_ref:
            new_date = self._extract_date(text) or ""
            new_addr = self._extract_address(text) or ""
            if not new_date and not new_addr:
                return {
                    "reply": f"To update {flr_ref}, please specify a new delivery date (YYYY-MM-DD) or delivery address.",
                    "domain": "flourished",
                    "mode": "mock",
                    "tool_calls": tool_calls,
                }
            res = self.toolbox.flower_update_order(
                order_ref=flr_ref, delivery_date=new_date, delivery_address=new_addr
            )
            tool_calls.append({
                "tool": "flower_update_order",
                "args": {"order_ref": flr_ref, "delivery_date": new_date, "delivery_address": new_addr},
                "result": res,
            })
            return {"reply": res["message"], "domain": "flourished", "mode": "mock", "tool_calls": tool_calls}

        if any(w in lower for w in ("catalog", "menu", "what flowers", "show flowers", "available flowers", "options")):
            res = self.toolbox.flower_list_catalog()
            tool_calls.append({"tool": "flower_list_catalog", "args": {}, "result": res})
            lines = [f"- **{f['name']}** (${f['price']:.2f}) — {f['description']}" for f in res["catalog"]]
            return {
                "reply": "Here is Flourished's flower catalog:\n" + "\n".join(lines),
                "domain": "flourished",
                "mode": "mock",
                "tool_calls": tool_calls,
            }

        if any(w in lower for w in ("list", "show", "view", "check", "my order")) and "place" not in lower:
            res = self.toolbox.flower_list_orders(order_ref=flr_ref or "")
            tool_calls.append({"tool": "flower_list_orders", "args": {"order_ref": flr_ref or ""}, "result": res})
            orders = res["orders"]
            if not orders:
                return {"reply": "No Flourished flower orders found.", "domain": "flourished", "mode": "mock", "tool_calls": tool_calls}
            lines = [
                f"- **{o['order_ref']}**: {o['quantity']}x {o['item_name']} for {o['customer_name']} — ${o['total_price']:.2f} on {o['delivery_date']} ({o['status']})"
                for o in orders[:5]
            ]
            return {"reply": "Flourished orders:\n" + "\n".join(lines), "domain": "flourished", "mode": "mock", "tool_calls": tool_calls}

        draft = self._drafts.get(session_id)
        if not draft or draft.get("domain") != "flourished":
            draft = {"domain": "flourished", "slots": {"quantity": 1}}

        slots = draft["slots"]
        if name := self._extract_name(text):
            slots["customer_name"] = name
        elif draft.get("awaiting") == "customer_name" and len(text.split()) <= 4:
            slots["customer_name"] = text.title()

        if dt := self._extract_date(text):
            slots["delivery_date"] = dt

        if addr := self._extract_address(text):
            slots["delivery_address"] = addr
        elif draft.get("awaiting") == "delivery_address":
            slots["delivery_address"] = text

        for item in self.toolbox.flower.list_catalog():
            item_words = [w.lower() for w in item["name"].split() if len(w) > 3]
            if item["name"].lower() in lower or any(w in lower or w.rstrip("s") in lower for w in item_words):
                slots["item_name"] = item["name"]
                break

        qty_match = re.search(
            r"\b(\d+)\s*(?:x\s*)?(?:[a-z]+\s+){0,2}(?:bouquet|bouquets|arrangement|planter|bunch|mix|rose|roses|sunflower|peony|orchid)\b",
            lower,
        )
        if qty_match:
            slots["quantity"] = int(qty_match.group(1))

        missing = [k for k in ("item_name", "customer_name", "delivery_address", "delivery_date") if not slots.get(k)]
        if missing:
            draft["awaiting"] = missing[0]
            self._drafts[session_id] = draft
            prompts = {
                "item_name": "Which flower arrangement would you like? (e.g., Crimson Rose Bouquet, Sunny Sunflower Bunch, Pastel Peony Arrangement, White Orchid Planter)",
                "customer_name": "What is your name for the order?",
                "delivery_address": "What is the delivery address?",
                "delivery_date": "What delivery date would you like (e.g., 2026-12-15 or tomorrow)?",
            }
            return {
                "reply": f"I'd love to help with your Flourished flower order. {prompts[missing[0]]}",
                "domain": "flourished",
                "mode": "mock",
                "tool_calls": tool_calls,
            }

        self._drafts.pop(session_id, None)
        res = self.toolbox.flower_place_order(
            customer_name=slots["customer_name"],
            item_name=slots["item_name"],
            delivery_address=slots["delivery_address"],
            delivery_date=slots["delivery_date"],
            quantity=slots.get("quantity", 1),
        )
        tool_calls.append({"tool": "flower_place_order", "args": slots, "result": res})
        return {"reply": res["message"], "domain": "flourished", "mode": "mock", "tool_calls": tool_calls}
