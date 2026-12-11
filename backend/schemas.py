"""Pydantic models shared by the API and the agent tools."""

from datetime import datetime

from pydantic import BaseModel, Field


class Specialty(BaseModel):
    id: int
    name: str
    description: str


class SpecialtySuggestion(BaseModel):
    specialty: Specialty
    matched_keywords: list[str]


class Doctor(BaseModel):
    id: int
    name: str
    specialty: str
    experience_years: int


class Slot(BaseModel):
    id: int
    doctor_id: int
    start_time: datetime  # clinic local time


class BookingRequest(BaseModel):
    slot_id: int
    patient_name: str = Field(min_length=2, max_length=100)
    patient_phone: str = Field(pattern=r"^\+?[0-9]{7,15}$")
    reason: str | None = Field(default=None, max_length=500)


class Appointment(BaseModel):
    id: int
    slot_id: int
    doctor_name: str
    specialty: str
    start_time: datetime
    patient_name: str
    patient_phone: str
    reason: str | None


class ChatRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=100)
    message: str = Field(min_length=1, max_length=2000)


class ChatResponse(BaseModel):
    reply: str
