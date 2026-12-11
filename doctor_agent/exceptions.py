"""Errors raised by the booking system. Messages are written to be shown to the patient."""


class AppointmentError(Exception):
    """Base class: a request that cannot be done."""


class ValidationError(AppointmentError):
    """Input is missing or in the wrong format."""


class NotFoundError(AppointmentError):
    """Doctor or appointment does not exist (or does not belong to this patient)."""


class SlotUnavailableError(AppointmentError):
    """The requested time is taken, in the past, or outside the doctor's hours."""


class InvalidStateError(AppointmentError):
    """The action is not allowed in the appointment's current state (e.g. already cancelled)."""
