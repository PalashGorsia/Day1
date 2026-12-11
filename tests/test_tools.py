from doctor_agent.agent.tools import build_tools
from tests.conftest import EMAIL


def test_tool_runs_service_and_returns_json(app):
    tools = build_tools(app)
    result = tools.run("book_appointment", {
        "doctor_id": 1, "start_at": "2026-12-14T09:00", "patient_name": "Ravi Kumar", "patient_email": EMAIL,
    })
    assert not result.is_error
    assert result.payload["result"]["status"] == "booked"
    assert result.payload["result"]["start_at"] == "2026-12-14T09:00"


def test_rule_errors_come_back_as_json(app):
    result = build_tools(app).run("get_available_slots", {"doctor_id": 99, "date": "2026-12-14"})
    assert result.is_error and "No doctor" in result.payload["error"]


def test_bad_date_format_is_reported(app):
    result = build_tools(app).run("get_available_slots", {"doctor_id": 1, "date": "14/12/2026"})
    assert result.is_error and "YYYY-MM-DD" in result.payload["error"]


def test_every_tool_is_callable_and_unknown_is_rejected(app):
    tools = build_tools(app)
    assert len(tools.tools) == 8
    for tool in tools.tools:
        assert "Unknown tool" not in str(tools.run(tool.name, {}).payload)
    assert tools.run("delete_everything", {}).is_error
