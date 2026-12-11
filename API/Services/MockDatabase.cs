using AgenticAi.Api.Models;

namespace AgenticAi.Api.Services;

public class MockDatabase
{
    public readonly object SyncLock = new();

    public List<DoctorSlot> DoctorSlots { get; } = new()
    {
        new DoctorSlot { Id = "SLOT-101", DoctorName = "Dr. Meera Patel", Specialty = "General Medicine", Date = "2026-12-12", Time = "10:00 AM", Fee = 50, Booked = false },
        new DoctorSlot { Id = "SLOT-102", DoctorName = "Dr. Meera Patel", Specialty = "General Medicine", Date = "2026-12-12", Time = "03:00 PM", Fee = 50, Booked = false },
        new DoctorSlot { Id = "SLOT-103", DoctorName = "Dr. Arjun Nair", Specialty = "Dental", Date = "2026-12-12", Time = "11:30 AM", Fee = 75, Booked = false },
        new DoctorSlot { Id = "SLOT-104", DoctorName = "Dr. Arjun Nair", Specialty = "Dental", Date = "2026-12-13", Time = "02:00 PM", Fee = 75, Booked = false },
        new DoctorSlot { Id = "SLOT-105", DoctorName = "Dr. Elena Rostova", Specialty = "Dermatology", Date = "2026-12-13", Time = "04:30 PM", Fee = 90, Booked = false }
    };

    public List<ClinicAppointment> Appointments { get; } = new()
    {
        new ClinicAppointment
        {
            AppointmentId = "APT-9001",
            PatientName = "Riya Sharma",
            Phone = "555-0142",
            DoctorName = "Dr. Meera Patel",
            Specialty = "General Medicine",
            Date = "2026-12-12",
            Time = "09:00 AM",
            Reason = "Annual wellness check",
            Status = "Confirmed"
        }
    };

    public List<FlowerProduct> FlowerCatalog { get; } = new()
    {
        new FlowerProduct { Id = "FLW-201", Name = "Velvet Red Roses", Category = "Romantic", Price = 45, Stock = 14, Description = "12 long-stem Ecuadorian red roses wrapped in kraft linen." },
        new FlowerProduct { Id = "FLW-202", Name = "Sunshine Sunflower Mix", Category = "Cheerful", Price = 38, Stock = 10, Description = "Bright sunflowers paired with chamomile and eucalyptus." },
        new FlowerProduct { Id = "FLW-203", Name = "Pastel Peony & Lily", Category = "Celebration", Price = 62, Stock = 6, Description = "Soft pink peonies and fragrant white lilies in a glass vase." },
        new FlowerProduct { Id = "FLW-204", Name = "White Orchid Elegance", Category = "Sympathy", Price = 75, Stock = 5, Description = "Potted double-stem white Phalaenopsis orchid." }
    };

    public List<FloristOrder> FlowerOrders { get; } = new()
    {
        new FloristOrder
        {
            OrderId = "ORD-5001",
            CustomerName = "Daniel Kim",
            RecipientName = "Sophia Kim",
            BouquetName = "Pastel Peony & Lily",
            Quantity = 1,
            TotalPrice = 62,
            DeliveryAddress = "42 Maple Avenue, Suite 4B",
            DeliveryDate = "2026-12-12",
            CardMessage = "Happy Anniversary!",
            Status = "Arranging Bouquet"
        }
    };
}
