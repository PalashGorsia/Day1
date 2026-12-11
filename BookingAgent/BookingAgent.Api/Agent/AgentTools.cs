using System.Text.Json;
using System.Text.Json.Nodes;
using BookingAgent.Api.Domain;

namespace BookingAgent.Api.Agent;

/// <summary>A tool the model can call: name, description and a JSON Schema for its input.</summary>
public record ToolSpec(string Name, string Description, JsonObject Parameters);

/// <summary>
/// The tools the model can call, and the code that runs each one against the clinic and florist systems.
/// The definitions are plain JSON Schema, so every model provider (Gemini, Claude) uses the same list.
/// </summary>
public class AgentTools(ClinicService clinic, FloristService florist)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    /// <summary>Tools that change data; the UI shows them as completed actions.</summary>
    public static readonly HashSet<string> WriteTools = ["book_appointment", "cancel_appointment", "place_flower_order"];

    /// <summary>Builds a fresh copy each time, because a JsonNode can belong to only one parent.</summary>
    public static List<ToolSpec> Specs =>
    [
        // ---------------- Clinic ----------------
        new(
            "search_clinicians",
            "Find clinicians at the clinic, optionally filtered by specialty (e.g. 'dermatologist', 'pediatrician'). Returns id, name, specialty and location.",
            Schema(new() { ["specialty"] = Prop("string", "Specialty to filter by. Omit to list everyone.") })),
        new(
            "get_available_slots",
            "List free 30-minute appointment slots for one clinician on one date. Always call this before booking; never guess a time.",
            Schema(
                new()
                {
                    ["clinician_id"] = Prop("string", "Clinician id from search_clinicians, e.g. C-101."),
                    ["date"] = Prop("string", "Date in yyyy-MM-dd format."),
                },
                "clinician_id", "date")),
        new(
            "book_appointment",
            "Book a clinic appointment. Only call after you showed the user a summary (clinician, date/time, patient name, phone, reason) and they explicitly confirmed it in their latest message.",
            Schema(
                new()
                {
                    ["clinician_id"] = Prop("string", "Clinician id, e.g. C-101."),
                    ["start"] = Prop("string", "Slot start in yyyy-MM-ddTHH:mm format, exactly as returned by get_available_slots."),
                    ["patient_name"] = Prop("string", "Patient's full name."),
                    ["patient_phone"] = Prop("string", "Patient's contact phone number."),
                    ["reason"] = Prop("string", "Short reason for the visit."),
                    ["user_confirmed"] = Prop("boolean", "True only if the user explicitly confirmed this exact booking."),
                },
                "clinician_id", "start", "patient_name", "patient_phone", "reason", "user_confirmed")),
        new(
            "cancel_appointment",
            "Cancel an existing clinic appointment by its id (APT-xxxx). Confirm with the user first.",
            Schema(
                new()
                {
                    ["appointment_id"] = Prop("string", "Appointment id, e.g. APT-5001."),
                    ["user_confirmed"] = Prop("boolean", "True only if the user explicitly confirmed the cancellation."),
                },
                "appointment_id", "user_confirmed")),

        // ---------------- Florist ----------------
        new(
            "list_flower_products",
            "List florist products with id, price, suitable occasions and stock status. Optionally filter by occasion (e.g. 'birthday', 'sympathy').",
            Schema(new() { ["occasion"] = Prop("string", "Occasion to filter by. Omit to list the whole catalog.") })),
        new(
            "place_flower_order",
            "Place a florist order for delivery. Only call after you showed the user a summary (items, quantities, total price, recipient address, delivery date, card message) and they explicitly confirmed it in their latest message.",
            Schema(
                new()
                {
                    ["items"] = new JsonObject
                    {
                        ["type"] = "array",
                        ["description"] = "Products and quantities to order.",
                        ["items"] = Schema(
                            new()
                            {
                                ["product_id"] = Prop("string", "Product id, e.g. F-01."),
                                ["quantity"] = Prop("integer", "How many, at least 1."),
                            },
                            "product_id", "quantity"),
                    },
                    ["customer_name"] = Prop("string", "Name of the person placing the order."),
                    ["customer_phone"] = Prop("string", "Contact phone of the person placing the order."),
                    ["delivery_address"] = Prop("string", "Full delivery address of the recipient."),
                    ["delivery_date"] = Prop("string", "Delivery date in yyyy-MM-dd format."),
                    ["card_message"] = Prop("string", "Optional message for the gift card."),
                    ["user_confirmed"] = Prop("boolean", "True only if the user explicitly confirmed this exact order."),
                },
                "items", "customer_name", "customer_phone", "delivery_address", "delivery_date", "user_confirmed")),
        new(
            "get_flower_order",
            "Look up a florist order by its id (ORD-xxxx).",
            Schema(new() { ["order_id"] = Prop("string", "Order id, e.g. ORD-9001.") }, "order_id")),
    ];

    /// <summary>Runs one tool call. Throws <see cref="InvalidOperationException"/> for errors the model should see and fix.</summary>
    public string Execute(string name, IReadOnlyDictionary<string, JsonElement> input)
    {
        object result = name switch
        {
            "search_clinicians" => clinic.SearchClinicians(OptionalString(input, "specialty")),

            "get_available_slots" => clinic
                .GetAvailableSlots(RequireString(input, "clinician_id"), RequireDate(input, "date"))
                .Select(s => s.ToString("yyyy-MM-ddTHH:mm"))
                .ToList(),

            "book_appointment" => RequireConfirmed(input, () => clinic.Book(
                RequireString(input, "clinician_id"),
                RequireDateTime(input, "start"),
                RequireString(input, "patient_name"),
                RequireString(input, "patient_phone"),
                RequireString(input, "reason"))),

            "cancel_appointment" => RequireConfirmed(input, () => clinic.Cancel(RequireString(input, "appointment_id"))),

            "list_flower_products" => florist.ListProducts(OptionalString(input, "occasion")),

            "place_flower_order" => RequireConfirmed(input, () => florist.PlaceOrder(
                ReadItems(input),
                RequireString(input, "customer_name"),
                RequireString(input, "customer_phone"),
                RequireString(input, "delivery_address"),
                RequireDate(input, "delivery_date"),
                OptionalString(input, "card_message"))),

            "get_flower_order" => (object?)florist.GetOrder(RequireString(input, "order_id"))
                ?? throw new InvalidOperationException("No order with that id."),

            _ => throw new InvalidOperationException($"Unknown tool '{name}'."),
        };

        return JsonSerializer.Serialize(result, Json);
    }

    // ---------------- helpers ----------------

    private static JsonObject Schema(JsonObject properties, params string[] required)
    {
        var schema = new JsonObject { ["type"] = "object", ["properties"] = properties };
        if (required.Length > 0)
        {
            schema["required"] = new JsonArray(required.Select(r => (JsonNode)r).ToArray());
        }

        return schema;
    }

    private static JsonObject Prop(string type, string description) =>
        new() { ["type"] = type, ["description"] = description };

    private static object RequireConfirmed(IReadOnlyDictionary<string, JsonElement> input, Func<object> action)
    {
        if (!input.TryGetValue("user_confirmed", out var c) || c.ValueKind != JsonValueKind.True)
        {
            throw new InvalidOperationException("Not executed: ask the user to confirm the summary first.");
        }

        return action();
    }

    private static string? OptionalString(IReadOnlyDictionary<string, JsonElement> input, string key) =>
        input.TryGetValue(key, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static string RequireString(IReadOnlyDictionary<string, JsonElement> input, string key)
    {
        var value = OptionalString(input, key);
        return string.IsNullOrWhiteSpace(value)
            ? throw new InvalidOperationException($"Missing required field '{key}'.")
            : value.Trim();
    }

    private static DateOnly RequireDate(IReadOnlyDictionary<string, JsonElement> input, string key) =>
        DateOnly.TryParseExact(RequireString(input, key), "yyyy-MM-dd", out var d)
            ? d
            : throw new InvalidOperationException($"'{key}' must be in yyyy-MM-dd format.");

    private static DateTime RequireDateTime(IReadOnlyDictionary<string, JsonElement> input, string key) =>
        DateTime.TryParseExact(RequireString(input, key), "yyyy-MM-ddTHH:mm", null, System.Globalization.DateTimeStyles.None, out var d)
            ? d
            : throw new InvalidOperationException($"'{key}' must be in yyyy-MM-ddTHH:mm format.");

    private static List<(string, int)> ReadItems(IReadOnlyDictionary<string, JsonElement> input)
    {
        if (!input.TryGetValue("items", out var items) || items.ValueKind != JsonValueKind.Array)
        {
            throw new InvalidOperationException("'items' must be an array.");
        }

        var result = new List<(string, int)>();
        foreach (var item in items.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object
                || !item.TryGetProperty("product_id", out var id) || id.ValueKind != JsonValueKind.String
                || !item.TryGetProperty("quantity", out var qty) || !qty.TryGetDouble(out var q) || q < 1 || q != Math.Floor(q))
            {
                throw new InvalidOperationException("Each item needs a string 'product_id' and a whole-number 'quantity' of at least 1.");
            }

            result.Add((id.GetString()!, (int)q));
        }

        return result;
    }
}
