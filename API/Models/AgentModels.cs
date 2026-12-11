using System.Text.Json.Serialization;

namespace AgenticAi.Api.Models;

public class AdditionalRuntimeParams
{
    public string? SiteName { get; set; }
    public string? BranchLocation { get; set; }
    public string? Currency { get; set; } = "USD";
    public string? Timezone { get; set; } = "UTC+5:30";
    public string? CustomerTier { get; set; } = "standard";
    public string? UserId { get; set; }
}

public class ChatRequest
{
    public string SessionId { get; set; } = "default-session";
    public string Message { get; set; } = string.Empty;
    public string RuntimeEnv { get; set; } = "clinic"; // "clinic" | "florist"
    public AdditionalRuntimeParams? AdditionalParams { get; set; }
}

public class TraceStep
{
    public string Stage { get; set; } = string.Empty; // runtime_loader | intelligence_layer | brain | body_tool | response
    public string Title { get; set; } = string.Empty;
    public object? Detail { get; set; }
    public string Timestamp { get; set; } = DateTime.UtcNow.ToString("O");
}

public class ChatResponse
{
    public string SessionId { get; set; } = string.Empty;
    public string RuntimeEnv { get; set; } = string.Empty;
    public string QueryCategory { get; set; } = string.Empty;
    public string BrainMode { get; set; } = string.Empty;
    public string Reply { get; set; } = string.Empty;
    public List<TraceStep> Trace { get; set; } = new();
}

public class PlaybookDefinition
{
    public string Env { get; set; } = string.Empty;
    public string DomainTitle { get; set; } = string.Empty;
    public string AssistantName { get; set; } = string.Empty;
    public string Persona { get; set; } = string.Empty;
    public string Mission { get; set; } = string.Empty;
    public List<string> RequiredActionFields { get; set; } = new();
    public List<string> OperatingRules { get; set; } = new();
    public List<string> Guardrails { get; set; } = new();
    public List<string> AllowedToolNames { get; set; } = new();
    public Dictionary<string, string> Faqs { get; set; } = new();
}

public class DoctorSlot
{
    public string Id { get; set; } = string.Empty;
    public string DoctorName { get; set; } = string.Empty;
    public string Specialty { get; set; } = string.Empty;
    public string Date { get; set; } = string.Empty;
    public string Time { get; set; } = string.Empty;
    public decimal Fee { get; set; }
    public bool Booked { get; set; }
}

public class ClinicAppointment
{
    public string AppointmentId { get; set; } = string.Empty;
    public string PatientName { get; set; } = string.Empty;
    public string Phone { get; set; } = string.Empty;
    public string DoctorName { get; set; } = string.Empty;
    public string Specialty { get; set; } = string.Empty;
    public string Date { get; set; } = string.Empty;
    public string Time { get; set; } = string.Empty;
    public string Reason { get; set; } = string.Empty;
    public string Status { get; set; } = "Confirmed";
    public string CreatedAt { get; set; } = DateTime.UtcNow.ToString("O");
}

public class FlowerProduct
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Category { get; set; } = string.Empty;
    public decimal Price { get; set; }
    public int Stock { get; set; }
    public string Description { get; set; } = string.Empty;
}

public class FloristOrder
{
    public string OrderId { get; set; } = string.Empty;
    public string CustomerName { get; set; } = string.Empty;
    public string RecipientName { get; set; } = string.Empty;
    public string BouquetName { get; set; } = string.Empty;
    public int Quantity { get; set; }
    public decimal TotalPrice { get; set; }
    public string DeliveryAddress { get; set; } = string.Empty;
    public string DeliveryDate { get; set; } = string.Empty;
    public string CardMessage { get; set; } = string.Empty;
    public string Status { get; set; } = "Order Placed";
    public string CreatedAt { get; set; } = DateTime.UtcNow.ToString("O");
}
