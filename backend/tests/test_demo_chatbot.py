import json
import os
import uuid
from collections.abc import AsyncIterator

import pytest
import pytest_asyncio
from agents.agent_output import AgentOutputSchemaBase
from agents.handoffs import Handoff
from agents.items import TResponseInputItem, TResponseStreamEvent
from agents.model_settings import ModelSettings
from agents.models.interface import Model, ModelResponse, ModelTracing
from agents.tool import Tool
from agents.usage import Usage
from asgi_lifespan import LifespanManager
from httpx import ASGITransport, AsyncClient
from openai.types.responses import (
    ResponseFunctionToolCall,
    ResponseOutputMessage,
    ResponseOutputText,
)
from openai.types.responses.response_prompt_param import ResponsePromptParam

os.environ["MONGODB_URI"] = "mongodb://127.0.0.1:27017"
os.environ["MONGODB_DB"] = "chatbot_agent_demo_test"

from app import services  # noqa: E402
from app.agents_flow import run_chat_message, start_session  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.db import mongo, seed_demo_data  # noqa: E402
from app.main import create_app  # noqa: E402


class FakeHallucinatingModel(Model):
    async def get_response(
        self,
        system_instructions: str | None,
        input: str | list[TResponseInputItem],
        model_settings: ModelSettings,
        tools: list[Tool],
        output_schema: AgentOutputSchemaBase | None,
        handoffs: list[Handoff],
        tracing: ModelTracing,
        *,
        previous_response_id: str | None,
        conversation_id: str | None,
        prompt: ResponsePromptParam | None,
    ) -> ModelResponse:
        return ModelResponse(
            output=[
                ResponseOutputMessage(
                    id="msg_fake",
                    role="assistant",
                    status="completed",
                    type="message",
                    content=[ResponseOutputText(type="output_text", text="Your order ORD-FAKE123 is confirmed!", annotations=[])],
                )
            ],
            usage=Usage(),
            response_id="resp_fake",
        )

    async def stream_response(self, *args, **kwargs) -> AsyncIterator[TResponseStreamEvent]:
        raise NotImplementedError


class ScriptedSDKTestModel(Model):
    """Test-only Model double exercising real Runner.run() handoffs and @function_tool execution."""

    async def get_response(
        self,
        system_instructions: str | None,
        input: str | list[TResponseInputItem],
        model_settings: ModelSettings,
        tools: list[Tool],
        output_schema: AgentOutputSchemaBase | None,
        handoffs: list[Handoff],
        tracing: ModelTracing,
        *,
        previous_response_id: str | None,
        conversation_id: str | None,
        prompt: ResponsePromptParam | None,
    ) -> ModelResponse:
        items = input if isinstance(input, list) else []
        last_tool_output = None
        for item in reversed(items):
            if isinstance(item, dict) and item.get("type") == "function_call_output":
                last_tool_output = json.loads(item["output"])
                break
            if isinstance(item, dict) and item.get("role") == "user":
                break

        if last_tool_output is not None and "assistant" not in last_tool_output:
            if "order" in last_tool_output:
                o = last_tool_output["order"]
                return self._msg(f"Order {o['order_id']} confirmed for {o['item_name']}!")
            if "appointment" in last_tool_output:
                a = last_tool_output["appointment"]
                return self._msg(f"Appointment {a['appointment_id']} booked with {a['provider_name']}!")
            return self._msg("Done.")

        last_user = next(
            (i["content"] for i in reversed(items) if isinstance(i, dict) and i.get("role") == "user"),
            "",
        ).lower()
        sys = system_instructions or ""

        if "Supervisor Agent" in sys and "rose" in last_user:
            return self._call("transfer_to_order_agent", {})
        if "Order Specialist Agent" in sys and "rose" in last_user:
            return self._call(
                "tool_place_order",
                {"item_id": "ITEM-ROSE", "quantity": 2, "delivery_location": "Forest Cabin #4", "confirm": True},
            )
        if "Order Specialist Agent" in sys and "doctor" in last_user:
            return self._call("transfer_to_appointment_agent", {})
        if "Appointment Specialist Agent" in sys:
            return self._call("tool_book_appointment", {"slot_id": "SLOT-DOC2-1400"})
        return self._msg("How can I help?")

    def _msg(self, text: str) -> ModelResponse:
        return ModelResponse(
            output=[
                ResponseOutputMessage(
                    id=f"msg_{uuid.uuid4().hex[:6]}",
                    role="assistant",
                    status="completed",
                    type="message",
                    content=[ResponseOutputText(type="output_text", text=text, annotations=[])],
                )
            ],
            usage=Usage(),
            response_id="resp_test",
        )

    def _call(self, name: str, args: dict) -> ModelResponse:
        return ModelResponse(
            output=[
                ResponseFunctionToolCall(
                    id=f"fc_{uuid.uuid4().hex[:6]}",
                    call_id=f"call_{uuid.uuid4().hex[:6]}",
                    name=name,
                    arguments=json.dumps(args),
                    type="function_call",
                    status="completed",
                )
            ],
            usage=Usage(),
            response_id="resp_test",
        )

    async def stream_response(self, *args, **kwargs) -> AsyncIterator[TResponseStreamEvent]:
        raise NotImplementedError


@pytest_asyncio.fixture
async def db():
    get_settings.cache_clear()
    database = await mongo.connect(uri=os.environ["MONGODB_URI"], db_name="chatbot_agent_demo_test")
    for col in await database.list_collection_names():
        await database[col].drop()
    await mongo._ensure_indexes()
    await seed_demo_data(database)
    yield database
    await database.client.drop_database("chatbot_agent_demo_test")
    await mongo.close()


@pytest_asyncio.fixture
async def client(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "")
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("LLM_API_KEY", "")
    get_settings.cache_clear()
    app = create_app()
    pre = await mongo.connect(uri=os.environ["MONGODB_URI"], db_name="chatbot_agent_demo_test")
    for col in await pre.list_collection_names():
        await pre[col].drop()
    await mongo.close()

    async with LifespanManager(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as ac:
            yield ac

    cleanup = await mongo.connect(uri=os.environ["MONGODB_URI"], db_name="chatbot_agent_demo_test")
    await cleanup.client.drop_database("chatbot_agent_demo_test")
    await mongo.close()


@pytest.mark.asyncio
async def test_requires_real_openai_api_key_at_runtime(client):
    health = (await client.get("/api/health")).json()
    assert health["llm_configured"] is False

    sid = (await client.post("/api/chat/start")).json()["session_id"]
    res = await client.post("/api/chat/message", json={"session_id": sid, "message": "Order 2 roses"})
    assert res.status_code == 503
    assert "API key" in res.json()["detail"]


@pytest.mark.asyncio
async def test_services_atomic_orders_and_appointments(db):
    # Forest flower order deducts stock atomically
    quote = await services.calculate_order_quote(db, "ITEM-ROSE", 2, "Forest Cabin #4")
    assert quote["total_amount"] == 38.00
    order = await services.place_order(db, "Mansi", "ITEM-ROSE", 2, "Forest Cabin #4", confirm=True)
    assert order["remaining_stock_after_order"] == 18

    # Out-of-stock orchid fails cleanly
    with pytest.raises(services.ServiceError):
        await services.place_order(db, "Mansi", "ITEM-ORCHID", 1, "Forest Cabin #4", confirm=True)

    # Appointment slot locks and prevents double-booking
    appt = await services.book_appointment(db, "Mansi", "SLOT-DOC2-1400", "Back pain")
    assert appt["provider_name"] == "Dr. Julian Brooks"
    with pytest.raises(services.ServiceError):
        await services.book_appointment(db, "Other", "SLOT-DOC2-1400", "Checkup")


@pytest.mark.asyncio
async def test_sdk_handoffs_and_output_guardrail(db):
    ses = await start_session(db)
    sid = ses["session_id"]

    # 1. Supervisor -> Order Agent
    r1 = await run_chat_message(db, sid, "Order 2 red roses", model_override=ScriptedSDKTestModel())
    assert "Order Agent" in r1["handoffs"]
    assert "tool_place_order" in r1["tools_used"]
    assert "ORD-" in r1["reply"]

    # 2. Order Agent -> Appointment Agent
    r2 = await run_chat_message(db, sid, "Now book a doctor", model_override=ScriptedSDKTestModel())
    assert "Appointment Agent" in r2["handoffs"]
    assert "tool_book_appointment" in r2["tools_used"]
    assert "APT-" in r2["reply"]

    # 3. Output guardrail blocks unverified confirmation
    r3 = await run_chat_message(db, sid, "Order roses", model_override=FakeHallucinatingModel())
    assert r3["guardrail_blocked"] is True
    assert "ORD-FAKE123" not in r3["reply"]
