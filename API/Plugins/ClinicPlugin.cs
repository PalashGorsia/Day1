using System.ComponentModel;
using System.Text.Json;
using AgenticAi.Api.Models;
using AgenticAi.Api.Services;
using Microsoft.SemanticKernel;

namespace AgenticAi.Api.Plugins;

public class ClinicPlugin
{
    private readonly MockDatabase _db;

    public ClinicPlugin(MockDatabase db)
    {
        _db = db;
    }

    [KernelFunction("list_clinic_services")]
    [Description("List all available medical specialties, doctors, and count of open appointment slots.")]
    public string ListClinicServices(
        [Description("Optional specialty or keyword filter")] string? filter = null)
    {
        lock (_db.SyncLock)
        {
            var specialties = _db.DoctorSlots.Select(s => s.Specialty).Distinct().ToList();
            var doctors = _db.DoctorSlots.Select(s => $"{s.DoctorName} ({s.Specialty})").Distinct().ToList();
            var openCount = _db.DoctorSlots.Count(s => !s.Booked);

            return JsonSerializer.Serialize(new
            {
                specialties,
                doctors,
                openSlotsCount = openCount
            });
        }
    }

    [KernelFunction("check_doctor_availability")]
    [Description("Check open clinic appointment slots optionally filtered by specialty or doctor name and date (YYYY-MM-DD).")]
    public string CheckDoctorAvailability(
        [Description("Medical specialty or doctor name, e.g. Dental, Dermatology, General Medicine")] string? specialty = null,
        [Description("Preferred date in YYYY-MM-DD format")] string? date = null)
    {
        lock (_db.SyncLock)
        {
            var slots = _db.DoctorSlots.Where(s =>
            {
                if (s.Booked) return false;
                var specMatch = string.IsNullOrWhiteSpace(specialty) ||
                                s.Specialty.Contains(specialty, StringComparison.OrdinalIgnoreCase) ||
                                s.DoctorName.Contains(specialty, StringComparison.OrdinalIgnoreCase);
                var dateMatch = string.IsNullOrWhiteSpace(date) || s.Date == date;
                return specMatch && dateMatch;
            }).ToList();

            return JsonSerializer.Serialize(new
            {
                availableCount = slots.Count,
                slots
            });
        }
    }

    [KernelFunction("book_clinic_appointment")]
    [Description("Book a clinic appointment for a patient using an open slotId.")]
    public string BookClinicAppointment(
        [Description("Full name of the patient")] string patientName,
        [Description("Contact phone number")] string phone,
        [Description("Open slot ID such as SLOT-101")] string slotId,
        [Description("Short reason for the visit")] string reason)
    {
        lock (_db.SyncLock)
        {
            var slot = _db.DoctorSlots.FirstOrDefault(s =>
                s.Id.Equals(slotId, StringComparison.OrdinalIgnoreCase));

            if (slot is null)
                return JsonSerializer.Serialize(new { success = false, error = $"Slot {slotId} not found." });

            if (slot.Booked)
                return JsonSerializer.Serialize(new { success = false, error = $"Slot {slotId} is already booked." });

            slot.Booked = true;
            var appointment = new ClinicAppointment
            {
                AppointmentId = $"APT-{9000 + _db.Appointments.Count + 1}",
                PatientName = patientName,
                Phone = phone,
                DoctorName = slot.DoctorName,
                Specialty = slot.Specialty,
                Date = slot.Date,
                Time = slot.Time,
                Reason = reason,
                Status = "Confirmed"
            };
            _db.Appointments.Add(appointment);

            return JsonSerializer.Serialize(new
            {
                success = true,
                appointment
            });
        }
    }

    [KernelFunction("get_appointment_status")]
    [Description("Look up an existing clinic appointment by appointmentId (e.g. APT-9001) or patientName.")]
    public string GetAppointmentStatus(
        [Description("Appointment ID like APT-9001")] string? appointmentId = null,
        [Description("Patient name to search")] string? patientName = null)
    {
        lock (_db.SyncLock)
        {
            var matches = _db.Appointments.Where(a =>
                (!string.IsNullOrWhiteSpace(appointmentId) && a.AppointmentId.Equals(appointmentId, StringComparison.OrdinalIgnoreCase)) ||
                (!string.IsNullOrWhiteSpace(patientName) && a.PatientName.Contains(patientName, StringComparison.OrdinalIgnoreCase))
            ).ToList();

            return JsonSerializer.Serialize(new
            {
                found = matches.Count > 0,
                appointments = matches
            });
        }
    }
}
