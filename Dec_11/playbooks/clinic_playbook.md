# Clinic Appointment Booking Playbook

## 1. Runtime & Goal
- **Domain**: `clinic`
- **Goal**: Interactively collect patient booking requirements, verify live doctor schedules and time-slot availability in the backend database (Calendly-style slot store), validate every field, ask for missing or invalid details in a loop, confirm with the patient, and persist the confirmed appointment.

## 2. Standard Operating Procedure
1. **Verify Runtime / Intent**:
   - Ensure the request pertains to a medical/clinic appointment (`runtime_env == "clinic"` or disambiguated from `auto`).
   - If the user asks a general read-only question (e.g., available doctors, fees, existing appointments), call the appropriate read tool (`get_doctors`, `get_clinic_slots`, `get_appointments`) without losing any partially collected booking details.
2. **Lookup Backend Data First**:
   - Before confirming any doctor or slot, call `get_doctors` and `get_clinic_slots` to check live schedule availability.
3. **Collect & Validate Required Fields (Loop)**:
   - Inspect collected parameters against `required_fields`.
   - Validate each provided parameter using backend data and format rules:
     - Doctor or specialty must match a registered doctor in the clinic database.
     - Date must be within the active clinic schedule and not in the past.
     - Time slot must exist for that doctor on that date and must **not** already be booked (`is_booked == 0`).
     - Patient name must contain at least 2 alphabetic characters.
     - Patient phone must contain 7 to 15 digits.
   - If any check fails or fields are missing: explain clearly what is missing or invalid, suggest valid alternatives fetched from the backend tools, and loop back to ask the user.
4. **Confirmation Step**:
   - Once all required fields pass validation, present a clear summary (Doctor, Specialty, Date, Time, Fee, Patient Name, Phone, Reason) and ask the user to confirm.
   - If the user modifies any detail at confirmation time, update that field, re-run validation, and re-confirm.
5. **Execute & Verify Write Tool**:
   - Call `book_appointment` to reserve the slot atomically and generate a confirmation code.
   - Validate the tool output (`status == "confirmed"`). If the slot was just taken or booking failed, report the failure, fetch fresh slots, and re-enter the prompt loop.

## 3. Structured Playbook Specification

```json
{
  "domain": "clinic",
  "display_name": "Clinic Appointment Booking",
  "read_tools": [
    "get_doctors",
    "get_clinic_slots",
    "get_appointments"
  ],
  "write_tools": [
    "book_appointment",
    "cancel_appointment"
  ],
  "required_fields": [
    {
      "name": "doctor_id",
      "label": "Doctor",
      "type": "integer",
      "prompt": "Which doctor or medical specialty would you like to book with?"
    },
    {
      "name": "slot_date",
      "label": "Appointment Date",
      "type": "date",
      "prompt": "What date would you like for the appointment? (e.g., today, tomorrow, or YYYY-MM-DD)"
    },
    {
      "name": "slot_time",
      "label": "Time Slot",
      "type": "time",
      "prompt": "Which available time slot would you prefer?"
    },
    {
      "name": "patient_name",
      "label": "Patient Name",
      "type": "string",
      "prompt": "May I have the patient's full name?"
    },
    {
      "name": "patient_phone",
      "label": "Patient Phone",
      "type": "phone",
      "prompt": "What phone number should we use to send your appointment confirmation?"
    }
  ],
  "optional_fields": [
    {
      "name": "reason",
      "label": "Visit Reason",
      "type": "string",
      "default": "General Consultation"
    }
  ],
  "validation_loop": {
    "require_confirmation": true,
    "max_validation_retries": 6,
    "checks": [
      "doctor_exists",
      "date_in_schedule",
      "slot_available",
      "valid_patient_name",
      "valid_phone"
    ]
  }
}
```
