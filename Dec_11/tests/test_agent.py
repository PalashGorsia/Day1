"""End-to-end tests covering playbooks, runtime envs, disambiguation, validation loops, tools, LLM runner, and HTTP API."""

import datetime
import json
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path
from unittest.mock import patch

from agent.interactive_agent import InteractiveBookingAgent
from agent.llm_client import LLMToolRunner, build_system_prompt
from agent.playbook_loader import PlaybookLoader
from backend.database import DatabaseManager
from tools.clinic_tools import register_clinic_tools
from tools.florist_tools import register_florist_tools
from tools.registry import ToolRegistry
from web_app import create_app_server


class BaseAgentTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmpdir.name) / "test_bookings.db"
        self.db = DatabaseManager(db_path=self.db_path)
        self.tomorrow = (datetime.date.today() + datetime.timedelta(days=1)).isoformat()

    def tearDown(self) -> None:
        self.tmpdir.cleanup()


class TestPlaybookLoader(BaseAgentTestCase):
    def test_loads_clinic_and_florist_playbooks(self) -> None:
        loader = PlaybookLoader()
        playbooks = loader.load_all(reload=True)
        self.assertIn("clinic", playbooks)
        self.assertIn("florist", playbooks)
        self.assertEqual(
            playbooks["clinic"].required_field_names,
            ["doctor_id", "slot_date", "slot_time", "patient_name", "patient_phone"],
        )
        self.assertIn("book_appointment", playbooks["clinic"].write_tools)
        self.assertIn("book_flower_order", playbooks["florist"].write_tools)
        self.assertTrue(playbooks["clinic"].validation_loop.get("require_confirmation"))


class TestRuntimeAndDisambiguation(BaseAgentTestCase):
    def test_auto_mode_disambiguates_generic_booking_and_preserves_date_time(self) -> None:
        agent = InteractiveBookingAgent(db=self.db, runtime_env="auto", intelligence_mode="local")
        r1 = agent.handle_message("I want to book for tomorrow at 10am")
        self.assertEqual(r1.stage, "disambiguate")
        self.assertIsNone(r1.active_domain)
        self.assertIn("Clinic", r1.reply)
        self.assertIn("Florist", r1.reply)

        r2 = agent.handle_message("Clinic appointment", session_id=r1.session_id)
        self.assertEqual(r2.active_domain, "clinic")
        self.assertEqual(r2.draft.get("slot_date"), self.tomorrow)
        self.assertEqual(r2.draft.get("slot_time"), "10:00")
        self.assertTrue(any(tc["tool_name"] == "get_doctors" for tc in r2.tool_calls))

    def test_clinic_runtime_resolves_generic_booking_without_asking_domain(self) -> None:
        agent = InteractiveBookingAgent(db=self.db, runtime_env="clinic", intelligence_mode="local")
        r1 = agent.handle_message("I need a booking for tomorrow")
        self.assertEqual(r1.active_domain, "clinic")
        self.assertNotEqual(r1.stage, "disambiguate")
        self.assertEqual(r1.draft.get("slot_date"), self.tomorrow)

    def test_clinic_runtime_guards_against_florist_mismatch(self) -> None:
        agent = InteractiveBookingAgent(db=self.db, runtime_env="clinic", intelligence_mode="local")
        r1 = agent.handle_message("Order 2 red roses bouquets")
        self.assertIn("Clinic", r1.reply)
        self.assertIn("florist", r1.reply.lower())

    def test_florist_runtime_resolves_generic_order_to_florist(self) -> None:
        agent = InteractiveBookingAgent(db=self.db, runtime_env="florist", intelligence_mode="local")
        r1 = agent.handle_message("Place an order for tomorrow morning")
        self.assertEqual(r1.active_domain, "florist")
        self.assertEqual(r1.draft.get("delivery_date"), self.tomorrow)
        self.assertEqual(r1.draft.get("delivery_window"), "Morning (09:00-12:00)")


class TestClinicInteractiveFlow(BaseAgentTestCase):
    def test_clinic_validation_loop_booked_slot_and_invalid_phone_then_book_and_cancel(self) -> None:
        agent = InteractiveBookingAgent(db=self.db, runtime_env="clinic", intelligence_mode="local")

        # Fresh DB should have zero fake pre-seeded bookings/orders
        snap = self.db.get_snapshot()
        self.assertEqual(snap["appointments"], [])
        self.assertEqual(snap["flower_orders"], [])

        # Book tomorrow 09:00 first so we can verify double-booking validation loop
        pre = agent.registry.execute(
            "book_appointment",
            {
                "doctor_id": 1,
                "slot_date": self.tomorrow,
                "slot_time": "09:00",
                "patient_name": "Test Patient",
                "patient_phone": "9876500001",
            },
        )
        self.assertEqual(pre["status"], "confirmed")

        # Requesting already-booked tomorrow 09:00 for Dr. Ananya Sharma -> validation loop!
        r1 = agent.handle_message("Book Dr. Ananya Sharma tomorrow at 09:00")
        self.assertEqual(r1.validation_retries, 1)
        self.assertIn("slot_time", r1.validation_errors)
        self.assertIn("10:00", r1.reply)

        # User picks open slot 10:00
        r2 = agent.handle_message("10:00", session_id=r1.session_id)
        self.assertEqual(r2.validation_errors, {})
        self.assertEqual(r2.draft.get("slot_time"), "10:00")
        self.assertEqual(r2.stage, "collecting")

        # User supplies name + invalid short phone -> validation loop catches invalid phone!
        r3 = agent.handle_message("Rahul Mehta, phone 123", session_id=r1.session_id)
        self.assertEqual(r3.validation_retries, 2)
        self.assertIn("patient_phone", r3.validation_errors)
        self.assertEqual(r3.draft.get("patient_name"), "Rahul Mehta")

        # User supplies valid phone -> enters confirming stage
        r4 = agent.handle_message("9876543210", session_id=r1.session_id)
        self.assertEqual(r4.stage, "confirming")
        self.assertIn("Dr. Ananya Sharma", r4.reply)
        self.assertIn("Rahul Mehta", r4.reply)

        # Confirm booking -> executes write tool & persists in SQLite
        r5 = agent.handle_message("confirm", session_id=r1.session_id)
        self.assertEqual(r5.stage, "completed")
        self.assertIsNotNone(r5.last_result)
        code = r5.last_result["confirmation_code"]
        self.assertTrue(code.startswith("CLN-"))
        self.assertTrue(any(tc["tool_name"] == "book_appointment" and tc["success"] for tc in r5.tool_calls))

        # Double-booking check on a fresh session
        r_dup = agent.handle_message("Book Dr. Ananya Sharma tomorrow at 10:00")
        self.assertIn("slot_time", r_dup.validation_errors)

        # Cancel appointment -> frees slot
        r_cancel = agent.handle_message(f"cancel {code}", session_id=r1.session_id)
        self.assertIn("cancelled", r_cancel.reply.lower())

        r_rebook = agent.handle_message("Book Dr. Ananya Sharma tomorrow at 10:00")
        self.assertEqual(r_rebook.validation_errors, {})

    def test_clinic_past_date_validation_and_confirming_stage_edit(self) -> None:
        agent = InteractiveBookingAgent(db=self.db, runtime_env="clinic", intelligence_mode="local")
        r1 = agent.handle_message(
            "Book Dr. Rajesh Verma on 2020-01-01 at 11:30 for Sneha Rao, phone 9876543210"
        )
        self.assertIn("slot_date", r1.validation_errors)
        self.assertIn("past", r1.reply.lower())

        r2 = agent.handle_message("tomorrow", session_id=r1.session_id)
        self.assertEqual(r2.stage, "confirming")
        self.assertEqual(r2.draft.get("slot_time"), "11:30")

        # Edit slot time during confirmation instead of confirming immediately
        r3 = agent.handle_message("Actually make it 14:00", session_id=r1.session_id)
        self.assertEqual(r3.stage, "confirming")
        self.assertEqual(r3.draft.get("slot_time"), "14:00")
        self.assertIn("14:00", r3.reply)

        r4 = agent.handle_message("confirm", session_id=r1.session_id)
        self.assertEqual(r4.stage, "completed")
        self.assertEqual(r4.last_result["slot_time"], "14:00")

    def test_clinic_comma_name_phone_reason_and_comfirm_typo(self) -> None:
        agent = InteractiveBookingAgent(db=self.db, runtime_env="clinic", intelligence_mode="local")
        r1 = agent.handle_message("Book Dr. Ananya Sharma tomorrow at 16:00")
        self.assertEqual(r1.stage, "collecting")

        # Single comma-separated reply with name + phone + reason must extract all 3 in one turn
        r2 = agent.handle_message("shivam ,0000000000,fever", session_id=r1.session_id)
        self.assertEqual(r2.stage, "confirming")
        self.assertEqual(r2.draft.get("patient_name"), "shivam")
        self.assertEqual(r2.draft.get("patient_phone"), "0000000000")
        self.assertEqual(r2.draft.get("reason"), "Fever")

        # Unrecognized chatter during confirming gives guidance instead of repeating form
        r_mid = agent.handle_message("hmm wait", session_id=r1.session_id)
        self.assertEqual(r_mid.stage, "confirming")
        self.assertIn("Confirm & Book", r_mid.reply)

        # Common typo "comfirm" must confirm and complete the booking
        r3 = agent.handle_message("comfirm", session_id=r1.session_id)
        self.assertEqual(r3.stage, "completed")
        self.assertTrue(r3.last_result["confirmation_code"].startswith("CLN-"))


class TestFloristInteractiveFlow(BaseAgentTestCase):
    def test_florist_stock_validation_loop_browse_midflow_and_inventory_decrement(self) -> None:
        agent = InteractiveBookingAgent(db=self.db, runtime_env="auto", intelligence_mode="local")

        # Request 20 Purple Orchids (only 5 in stock) -> validation loop
        r1 = agent.handle_message("Order 20 Purple Orchids for tomorrow morning")
        self.assertEqual(r1.active_domain, "florist")
        self.assertEqual(r1.validation_retries, 1)
        self.assertIn("quantity", r1.validation_errors)
        self.assertIn("5", r1.reply)

        # Browse catalog mid-flow without losing delivery_date/window/flower
        r_browse = agent.handle_message("Show flower catalog", session_id=r1.session_id)
        self.assertIn("Red Roses Bouquet", r_browse.reply)
        self.assertEqual(r_browse.draft.get("delivery_date"), self.tomorrow)

        # Adjust quantity to valid amount (3)
        r2 = agent.handle_message("Make it 3 Purple Orchids", session_id=r1.session_id)
        self.assertEqual(r2.validation_errors, {})
        self.assertEqual(r2.draft.get("quantity"), 3)
        self.assertEqual(r2.stage, "collecting")

        # Provide customer name, phone, address, and gift note together
        r3 = agent.handle_message(
            "Priya Singh, 9123456789, 42 MG Road, Bengaluru, note: Happy Birthday!",
            session_id=r1.session_id,
        )
        self.assertEqual(r3.stage, "confirming")
        self.assertIn("$165.00", r3.reply)
        self.assertIn("Happy Birthday!", r3.reply)

        # Confirm order -> executes book_flower_order & decrements stock 5 -> 2
        r4 = agent.handle_message("yes confirm", session_id=r1.session_id)
        self.assertEqual(r4.stage, "completed")
        self.assertEqual(r4.last_result["remaining_stock"], 2)
        self.assertTrue(r4.last_result["order_code"].startswith("FLR-"))

        snap = self.db.get_snapshot()
        orchid = next(f for f in snap["flowers"] if f["name"] == "Purple Orchid Pot")
        self.assertEqual(orchid["stock_qty"], 2)

    def test_out_of_stock_flower_triggers_validation_loop_with_alternatives(self) -> None:
        agent = InteractiveBookingAgent(db=self.db, runtime_env="florist", intelligence_mode="local")
        r1 = agent.handle_message("Book Pink Carnations")
        self.assertEqual(r1.validation_retries, 1)
        self.assertIn("flower_id", r1.validation_errors)
        self.assertIn("out of stock", r1.reply.lower())
        self.assertIn("Red Roses Bouquet", r1.reply)


class TestLLMToolRunnerOfflineMock(BaseAgentTestCase):
    def test_llm_tool_runner_executes_tool_calls_and_returns_response(self) -> None:
        registry = ToolRegistry()
        register_clinic_tools(registry, self.db)
        register_florist_tools(registry, self.db)
        playbooks = PlaybookLoader().load_all()
        sys_prompt = build_system_prompt("clinic", playbooks, datetime.date.today().isoformat())

        responses = [
            {
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": None,
                            "tool_calls": [
                                {
                                    "id": "call_1",
                                    "type": "function",
                                    "function": {
                                        "name": "get_doctors",
                                        "arguments": json.dumps({"specialty": "Dentist"}),
                                    },
                                }
                            ],
                        }
                    }
                ]
            },
            {
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": "Dr. Rajesh Verma (Dentist) is available. What date and time would you like?",
                        }
                    }
                ]
            },
        ]

        runner = LLMToolRunner(registry)
        with patch("agent.llm_client.config.OPENAI_API_KEY", "test-key"), patch(
            "agent.llm_client._post_json", side_effect=responses
        ):
            reply = runner.run_turn(
                provider="openai",
                system_prompt=sys_prompt,
                history=[{"role": "user", "content": "Need a dentist"}],
                runtime_env="clinic",
            )
        self.assertIn("Dr. Rajesh Verma", reply)
        self.assertEqual(registry.trace_log[-1]["tool_name"], "get_doctors")
        self.assertTrue(registry.trace_log[-1]["success"])

    def test_gemini_aq_key_routes_express_and_syncs_booking_session(self) -> None:
        import config

        agent = InteractiveBookingAgent(db=self.db, runtime_env="clinic", intelligence_mode="llm")
        seen_urls = []
        seen_payloads = []

        gemini_responses = [
            {
                "candidates": [
                    {
                        "content": {
                            "role": "model",
                            "parts": [
                                {
                                    "functionCall": {
                                        "name": "book_appointment",
                                        "args": {
                                            "doctor_id": 1,
                                            "slot_date": self.tomorrow,
                                            "slot_time": "10:00",
                                            "patient_name": "Kiran Rao",
                                            "patient_phone": "9876543210",
                                            "reason": "Checkup",
                                        },
                                    }
                                }
                            ],
                        }
                    }
                ]
            },
            {
                "candidates": [
                    {
                        "content": {
                            "role": "model",
                            "parts": [
                                {"thought": True, "text": "Internal reasoning should be hidden."},
                                {"text": "Your appointment with Dr. Ananya Sharma is confirmed."},
                            ],
                        }
                    }
                ]
            },
        ]

        def fake_post(url, payload, headers=None, timeout=15):
            seen_urls.append((url, headers))
            seen_payloads.append(payload)
            return gemini_responses.pop(0)

        with patch.object(config, "GEMINI_API_KEY", "AQ.test-express-key"), patch.object(
            config, "GEMINI_MODEL", "gemini-3.8-flash"
        ), patch("agent.llm_client._post_json", side_effect=fake_post):
            resp = agent.handle_message("Book Dr. Ananya Sharma tomorrow at 10:00 for Kiran Rao, 9876543210")

        self.assertEqual(resp.intelligence_used, "llm:gemini")
        self.assertEqual(resp.active_domain, "clinic")
        self.assertEqual(resp.stage, "completed")
        self.assertEqual(resp.reply, "Your appointment with Dr. Ananya Sharma is confirmed.")
        self.assertNotIn("Internal reasoning", resp.reply)
        self.assertIsNotNone(resp.last_result)
        self.assertTrue(resp.last_result["confirmation_code"].startswith("CLN-"))
        self.assertTrue(
            seen_urls[0][0].startswith(
                "https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-3.8-flash:generateContent"
            )
        )
        self.assertEqual(seen_urls[0][1]["x-goog-api-key"], "AQ.test-express-key")
        # Verify Vertex uppercase OpenAPI schema types
        first_decl = seen_payloads[0]["tools"][0]["functionDeclarations"][0]
        self.assertEqual(first_decl["parameters"]["type"], "OBJECT")
        for prop in first_decl["parameters"]["properties"].values():
            self.assertEqual(prop["type"], prop["type"].upper())

    def test_greeting_does_not_trigger_booking_disambiguation(self) -> None:
        agent = InteractiveBookingAgent(db=self.db, runtime_env="auto", intelligence_mode="local")
        for greeting in ("hello", "hii"):
            r1 = agent.handle_message(greeting)
            self.assertNotEqual(r1.stage, "disambiguate")
            self.assertIn("Care & Bloom", r1.reply)
            self.assertIn("Clinic Appointment Booking", r1.reply)
            self.assertIn("Flower Orders", r1.reply)


class TestWebServerAPI(BaseAgentTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.server = create_app_server(host="127.0.0.1", port=0, db_path=self.db_path)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        super().tearDown()

    def _get(self, path: str):
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}{path}") as resp:
            return resp.status, resp.read().decode("utf-8")

    def _post(self, path: str, payload: dict):
        data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}",
            data=data,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))

    def test_http_endpoints_and_multiturn_chat(self) -> None:
        status, html = self._get("/")
        self.assertEqual(status, 200)
        self.assertIn("Care &amp; Bloom", html)
        self.assertIn("AI Assistant", html)
        self.assertIn("Clinic Booking", html)
        self.assertIn("Flower Orders", html)
        self.assertIn("My Bookings", html)
        self.assertNotIn("SQLite Database", html)
        self.assertNotIn("Tool Trace", html)

        import config

        status, health_raw = self._get("/api/health")
        self.assertEqual(status, 200)
        health = json.loads(health_raw)
        if config.GEMINI_API_KEY:
            self.assertEqual(health["configured_llm_provider"], "gemini")
            self.assertEqual(health["gemini_model"], config.GEMINI_MODEL)
        else:
            self.assertIn("configured_llm_provider", health)

        status, pb_raw = self._get("/api/playbooks")
        self.assertEqual(status, 200)
        pb_data = json.loads(pb_raw)
        self.assertIn("clinic", pb_data["playbooks"])
        self.assertIn("florist", pb_data["playbooks"])

        status, c1 = self._post(
            "/api/chat",
            {
                "message": "Order 2 Red Roses for tomorrow morning, Priya Singh, 9123456789, 42 MG Road, Bengaluru",
                "session_id": "http-test-1",
                "runtime_env": "florist",
                "intelligence_mode": "local",
            },
        )
        self.assertEqual(status, 200)
        self.assertEqual(c1["stage"], "confirming")

        status, c2 = self._post(
            "/api/chat",
            {
                "message": "confirm",
                "session_id": "http-test-1",
                "runtime_env": "florist",
                "intelligence_mode": "local",
            },
        )
        self.assertEqual(status, 200)
        self.assertEqual(c2["stage"], "completed")
        self.assertTrue(c2["last_result"]["order_code"].startswith("FLR-"))

        status, reset_res = self._post(
            "/api/reset",
            {"session_id": "http-test-1", "runtime_env": "auto", "reseed_db": True},
        )
        self.assertEqual(status, 200)
        self.assertTrue(reset_res["reseeded_db"])
        roses = next(f for f in reset_res["snapshot"]["flowers"] if f["name"] == "Red Roses Bouquet")
        self.assertEqual(roses["stock_qty"], 15)


if __name__ == "__main__":
    unittest.main()
