"""Tool definitions must match their Python handlers (TC-TC-xx).

These catch the most common break when someone edits a domain: renaming a
parameter in one place but not the other.
"""

import inspect

import pytest

from domains.clinic import CLINIC
from domains.flower_shop import FLOWER_SHOP

DOMAINS = [CLINIC, FLOWER_SHOP]
WRITE_TOOLS = {
    CLINIC.name: {"book_appointment", "cancel_appointment"},
    FLOWER_SHOP.name: {"place_order", "cancel_order"},
}


def all_object_schemas(schema):
    """Yield the schema and every nested object schema inside it."""
    if schema.get("type") == "object":
        yield schema
        for prop in schema.get("properties", {}).values():
            yield from all_object_schemas(prop)
    elif schema.get("type") == "array":
        yield from all_object_schemas(schema.get("items", {}))


@pytest.mark.parametrize("domain", DOMAINS, ids=lambda d: d.name)
def test_tc_tc_01_every_tool_has_a_handler_and_vice_versa(domain):
    assert {t["name"] for t in domain.tools} == set(domain.handlers)


@pytest.mark.parametrize("domain", DOMAINS, ids=lambda d: d.name)
def test_tc_tc_02_tools_are_strict_with_closed_schemas(domain):
    for tool in domain.tools:
        assert tool["strict"] is True, tool["name"]
        assert tool["description"].strip(), tool["name"]
        for obj in all_object_schemas(tool["input_schema"]):
            assert obj["additionalProperties"] is False, tool["name"]
            assert set(obj["required"]) == set(obj["properties"]), tool["name"]


@pytest.mark.parametrize("domain", DOMAINS, ids=lambda d: d.name)
def test_tc_tc_03_schema_properties_match_handler_parameters(domain):
    for tool in domain.tools:
        params = set(inspect.signature(domain.handlers[tool["name"]]).parameters)
        assert params == set(tool["input_schema"]["properties"]), tool["name"]


@pytest.mark.parametrize("domain", DOMAINS, ids=lambda d: d.name)
def test_tc_tc_04_every_booking_or_cancel_tool_needs_confirmation(domain):
    assert domain.needs_confirmation == WRITE_TOOLS[domain.name]


def test_tc_tc_05_clinic_prompt_keeps_safety_rules():
    prompt = CLINIC.system_prompt
    assert "112" in prompt
    assert "do not diagnose" in prompt


@pytest.mark.parametrize("domain", DOMAINS, ids=lambda d: d.name)
def test_tc_tc_06_prompt_forbids_invented_data_and_markdown(domain):
    prompt = domain.system_prompt
    assert "Never invent" in prompt
    assert "no markdown" in prompt
