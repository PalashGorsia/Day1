// =====================================================================
//  AgenticScheduler - ClinicData.cs (simple, commented version)
// =====================================================================
//
//  Sample clinic data, kept in memory:
//    Doctor           -> one doctor and their open time slots
//    DoctorDirectory  -> the list of doctors
//    SlotStore        -> which slots are booked, and by which workflow
//  A real app would read these from a hospital scheduling system.
// =====================================================================

using System.Collections.Concurrent;

namespace AgenticScheduler.Infrastructure;

// One doctor.
//   InNetwork - true if the doctor is inside the insurance network
//   Slots     - the times this doctor can see patients
public sealed record Doctor(string Id, string Name, string Specialty, bool InNetwork, string[] Slots);


// The list of doctors (sample data).
public sealed class DoctorDirectory
{
    // RosterAgent checks doctors in THIS order and picks the first match.
    public IReadOnlyList<Doctor> Doctors { get; } =
    [
        new Doctor("D1", "Dr. Mehta",  "cardiology",  InNetwork: false, Slots: ["Tue 10:00"]),
        new Doctor("D2", "Dr. Sharma", "cardiology",  InNetwork: true,  Slots: ["Wed 14:00", "Fri 11:00"]),
        new Doctor("D3", "Dr. Singh",  "cardiology",  InNetwork: true,  Slots: ["Thu 09:00"]),
        new Doctor("D4", "Dr. Kapoor", "dermatology", InNetwork: true,  Slots: ["Mon 15:00"])
    ];

    // Find a doctor by id, or null if there is none.
    public Doctor? Find(string id)
    {
        foreach (var doctor in Doctors)
        {
            if (doctor.Id == id)
            {
                return doctor;
            }
        }
        return null;
    }
}


// Keeps track of booked slots.
//
// IDEMPOTENT booking: each booking is stored with an "idempotency key"
// (the workflow id). If the SAME workflow books the SAME slot again,
// for example on a retry, that counts as success and nothing changes.
// So a retry can never book twice.
public sealed class SlotStore
{
    // slot key -> idempotency key of the workflow that booked it.
    private readonly ConcurrentDictionary<string, string> _reservations = new();

    // Builds one key for a doctor + time, e.g. "D2|Wed 14:00".
    // (Renamed from "Key" to "CreateKey": method names should be verbs.)
    public static string CreateKey(string doctorId, string slot)
    {
        return $"{doctorId}|{slot}";
    }

    // true if nobody has booked this slot.
    public bool IsFree(string slotKey)
    {
        return !_reservations.ContainsKey(slotKey);
    }

    // Try to book a slot. Returns true if:
    //   - the slot was free and is now ours, OR
    //   - we (same idempotency key) had already booked it.
    public bool TryReserve(string slotKey, string idempotencyKey)
    {
        // TryAdd only succeeds if the slot was free.
        if (_reservations.TryAdd(slotKey, idempotencyKey))
        {
            return true;
        }

        // Already booked: is it booked by us?
        return _reservations.TryGetValue(slotKey, out var owner) && owner == idempotencyKey;
    }

    // Free a slot, but ONLY if this idempotency key booked it.
    // Returns true if something was freed.
    public bool Release(string slotKey, string idempotencyKey)
    {
        // This removes the entry only if BOTH the key and the owner match.
        return _reservations.TryRemove(new KeyValuePair<string, string>(slotKey, idempotencyKey));
    }
}
