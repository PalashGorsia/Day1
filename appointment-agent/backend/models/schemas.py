"""Pydantic models: tool inputs, tool results and REST payloads."""
from __future__ import annotations

import re
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field, field_validator

BusinessType = Literal["clinic", "florist"]


def normalize_phone(value: str) -> str:
    digits = re.sub(r"\D", "", value or "")
    if digits.startswith("91") and len(digits) == 12:
        digits = digits[2:]
    if len(digits) < 7 or len(digits) > 15:
        raise ValueError("Contact number must contain 7–15 digits.")
    return digits


# ----------------------------------------------------------------- tool I/O
class ToolError(BaseModel):
    code: str
    message: str
    retryable: bool = False
    details: dict[str, Any] = Field(default_factory=dict)


class ToolResult(BaseModel):
    ok: bool
    data: Any = None
    error: Optional[ToolError] = None

    @classmethod
    def success(cls, data: Any) -> "ToolResult":
        return cls(ok=True, data=data)

    @classmethod
    def failure(cls, code: str, message: str, retryable: bool = False, **details: Any) -> "ToolResult":
        return cls(ok=False, error=ToolError(code=code, message=message, retryable=retryable, details=details))


class CustomerDetails(BaseModel):
    name: str = Field(..., min_length=2, max_length=100, description="Customer full name")
    contact_number: str = Field(..., description="Phone number")
    email: Optional[str] = Field(None, description="Email address (optional)")

    @field_validator("contact_number")
    @classmethod
    def _phone(cls, v: str) -> str:
        return normalize_phone(v)

    @field_validator("email")
    @classmethod
    def _email(cls, v: Optional[str]) -> Optional[str]:
        if v and not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", v):
            raise ValueError("Invalid email address.")
        return v or None

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        return " ".join(v.split()).title() if v.islower() else " ".join(v.split())


class BookingDetails(BaseModel):
    business_type: BusinessType
    service_id: str
    provider_id: str = Field(..., description="Doctor or florist id")
    date: str = Field(..., description="YYYY-MM-DD in the business's local timezone")
    time: str = Field(..., description="HH:MM 24h, local time; must be a slot returned by get_availability")
    customer_id: int
    consultation_type: Optional[str] = None
    notes: Optional[str] = None


class RescheduleDetails(BaseModel):
    date: str = Field(..., description="New date YYYY-MM-DD")
    time: str = Field(..., description="New time HH:MM")
    provider_id: Optional[str] = Field(None, description="Optional new provider (same service)")


# ------------------------------------------------------------------- REST
class CreateSessionRequest(BaseModel):
    business_type: Optional[BusinessType] = None


class ChatRequest(BaseModel):
    session_id: str
    message: str = Field(..., min_length=1, max_length=4000)
    business_type: Optional[BusinessType] = None
    # Demo helper: number of upcoming availability-API calls that should fail.
    simulate_api_failures: int = Field(0, ge=0, le=5)


class ToolTrace(BaseModel):
    name: str
    args: dict[str, Any]
    ok: bool
    summary: str
    blocked: bool = False


class ChatResponse(BaseModel):
    session_id: str
    reply: str
    business_type: Optional[str]
    tool_trace: list[ToolTrace]
    pending_action: Optional[dict[str, Any]] = None
    last_booking: Optional[dict[str, Any]] = None
    llm_provider: str
