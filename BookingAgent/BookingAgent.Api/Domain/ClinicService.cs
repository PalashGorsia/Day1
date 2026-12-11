namespace BookingAgent.Api.Domain;

public record Clinician(string Id, string Name, string Specialty, string Location);

public record Appointment(
    string Id,
    string ClinicianId,
    string ClinicianName,
    DateTime Start,
    string PatientName,
    string PatientPhone,
    string Reason,
    string Status);

/// <summary>
/// In-memory clinic booking system. Replace with your real clinic database / API.
/// Opening hours: Mon-Sat, 09:00-17:00, 30-minute slots.
/// </summary>
public class ClinicService
{
    private readonly List<Clinician> clinicians =
    [
        new("C-101", "Dr. Asha Mehta", "General Practitioner", "Downtown Clinic"),
        new("C-102", "Dr. Rohan Iyer", "Dermatologist", "Downtown Clinic"),
        new("C-103", "Dr. Emily Carter", "Pediatrician", "Westside Clinic"),
        new("C-104", "Dr. Kabir Singh", "Physiotherapist", "Westside Clinic"),
    ];

    private readonly List<Appointment> appointments = [];
    private readonly Lock gate = new();
    private int nextId = 5001;

    public IReadOnlyList<Clinician> SearchClinicians(string? specialty)
    {
        if (string.IsNullOrWhiteSpace(specialty))
        {
            return clinicians;
        }

        return clinicians
            .Where(c => c.Specialty.Contains(specialty, StringComparison.OrdinalIgnoreCase))
            .ToList();
    }

    public Clinician? GetClinician(string id) =>
        clinicians.FirstOrDefault(c => c.Id.Equals(id, StringComparison.OrdinalIgnoreCase));

    public IReadOnlyList<DateTime> GetAvailableSlots(string clinicianId, DateOnly date)
    {
        if (date.DayOfWeek == DayOfWeek.Sunday || date < DateOnly.FromDateTime(DateTime.Today))
        {
            return [];
        }

        lock (gate)
        {
            var taken = appointments
                .Where(a => a.ClinicianId == clinicianId && a.Status == "Booked")
                .Select(a => a.Start)
                .ToHashSet();

            var slots = new List<DateTime>();
            for (var t = date.ToDateTime(new TimeOnly(9, 0)); t < date.ToDateTime(new TimeOnly(17, 0)); t = t.AddMinutes(30))
            {
                if (t > DateTime.Now && !taken.Contains(t))
                {
                    slots.Add(t);
                }
            }

            return slots;
        }
    }

    public Appointment Book(string clinicianId, DateTime start, string patientName, string patientPhone, string reason)
    {
        var clinician = GetClinician(clinicianId)
            ?? throw new InvalidOperationException($"No clinician with id '{clinicianId}'.");

        if (!GetAvailableSlots(clinician.Id, DateOnly.FromDateTime(start)).Contains(start))
        {
            throw new InvalidOperationException($"{start:yyyy-MM-dd HH:mm} is not an available slot for {clinician.Name}.");
        }

        lock (gate)
        {
            var appt = new Appointment($"APT-{nextId++}", clinician.Id, clinician.Name, start, patientName, patientPhone, reason, "Booked");
            appointments.Add(appt);
            return appt;
        }
    }

    public Appointment Cancel(string appointmentId)
    {
        lock (gate)
        {
            var index = appointments.FindIndex(a => a.Id.Equals(appointmentId, StringComparison.OrdinalIgnoreCase));
            if (index < 0)
            {
                throw new InvalidOperationException($"No appointment with id '{appointmentId}'.");
            }

            appointments[index] = appointments[index] with { Status = "Cancelled" };
            return appointments[index];
        }
    }

    public IReadOnlyList<Appointment> All()
    {
        lock (gate)
        {
            return appointments.ToList();
        }
    }
}
