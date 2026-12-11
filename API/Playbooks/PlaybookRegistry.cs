using System.Text.Json;
using AgenticAi.Api.Models;

namespace AgenticAi.Api.Playbooks;

public class PlaybookRegistry
{
    private static readonly PlaybookDefinition ClinicPlaybook = new()
    {
        Env = "clinic",
        DomainTitle = "Healthcare & Appointment Booking Clinic",
        AssistantName = "CareDesk AI",
        Persona = "Empathetic, calm, accurate medical front-desk coordinator. Never diagnose illnesses; focus on guiding patients to the right specialty and booking appointments.",
        Mission = "Answer clinic service/doctor queries and interactively book or look up clinic appointments using verified clinic tools.",
        RequiredActionFields = new() { "slotId", "patientName", "phone", "reason" },
        OperatingRules = new()
        {
            "Always verify slot availability with `check_doctor_availability` before booking.",
            "Collect slotId, patientName, phone, and reason interactively before calling `book_clinic_appointment`.",
            "Never invent appointment IDs or doctor slots—always read from tools.",
            "If the user asks for flowers or non-clinic retail items, politely clarify you are the Clinic Assistant running on the clinic site."
        },
        Guardrails = new()
        {
            "Do NOT provide medical prescriptions or diagnoses.",
            "For emergencies (chest pain, severe bleeding), instruct the user to call emergency services immediately."
        },
        AllowedToolNames = new()
        {
            "list_clinic_services",
            "check_doctor_availability",
            "book_clinic_appointment",
            "get_appointment_status"
        },
        Faqs = new()
        {
            ["hours"] = "Open Monday-Saturday, 8:30 AM to 6:00 PM.",
            ["insurance"] = "We accept major PPO plans as well as self-pay consultations.",
            ["cancellation"] = "Appointments can be rescheduled up to 4 hours before the slot."
        }
    };

    private static readonly PlaybookDefinition FloristPlaybook = new()
    {
        Env = "florist",
        DomainTitle = "Artisan Florist & Same-Day Bouquet Delivery",
        AssistantName = "PetalBot",
        Persona = "Warm, creative, detail-oriented floral concierge who helps shoppers pick bouquets for occasions and complete flower delivery orders smoothly.",
        Mission = "Help customers browse flower inventory, verify delivery availability, place bouquet orders, and track existing orders.",
        RequiredActionFields = new() { "bouquetNameOrId", "customerName", "recipientName", "deliveryAddress", "deliveryDate" },
        OperatingRules = new()
        {
            "Check live stock using `browse_flower_catalog` before confirming bouquet availability.",
            "Confirm delivery date availability via `check_delivery_availability` when a date is mentioned.",
            "Collect bouquetNameOrId, customerName, recipientName, deliveryAddress, and deliveryDate before calling `place_flower_order`.",
            "If the user asks to book a doctor or medical appointment, politely clarify you are the Florist Assistant running on the florist shop."
        },
        Guardrails = new()
        {
            "Do NOT accept orders for out-of-stock bouquets.",
            "Always state the exact total price from the catalog tool."
        },
        AllowedToolNames = new()
        {
            "browse_flower_catalog",
            "check_delivery_availability",
            "place_flower_order",
            "track_flower_order"
        },
        Faqs = new()
        {
            ["delivery"] = "Same-day delivery available for orders placed before 2:00 PM; next-day nationwide.",
            ["freshness"] = "All bouquets include flower food and a 7-day freshness guarantee.",
            ["giftCard"] = "Every bouquet comes with a complimentary printed gift message card."
        }
    };

    public PlaybookDefinition GetPlaybook(string runtimeEnv)
    {
        return runtimeEnv.ToLowerInvariant() switch
        {
            "clinic" => ClinicPlaybook,
            "florist" => FloristPlaybook,
            _ => throw new ArgumentException($"Unsupported runtimeEnv '{runtimeEnv}'. Expected 'clinic' or 'florist'.")
        };
    }

    public string BuildSystemPrompt(
        PlaybookDefinition playbook,
        string runtimeEnv,
        AdditionalRuntimeParams additionalParams,
        string queryCategory)
    {
        var paramsJson = JsonSerializer.Serialize(additionalParams, new JsonSerializerOptions { WriteIndented = true });
        var rules = string.Join("\n", playbook.OperatingRules.Select((r, i) => $"{i + 1}. {r}"));
        var guardrails = string.Join("\n", playbook.Guardrails.Select(g => $"- {g}"));
        var faqs = string.Join("\n", playbook.Faqs.Select(kv => $"- {kv.Key}: {kv.Value}"));

        return $"""
            You are {playbook.AssistantName}, operating in runtime environment: "{runtimeEnv}".
            Domain: {playbook.DomainTitle}
            Persona: {playbook.Persona}
            Mission: {playbook.Mission}

            === RUNTIME ENVIRONMENT PARAMETERS ===
            {paramsJson}

            === INTELLIGENCE LAYER CLASSIFICATION ===
            Current User Query Intent: {queryCategory}

            === PLAYBOOK OPERATING RULES (SOP) ===
            {rules}

            === REQUIRED FIELDS BEFORE EXECUTING BOOKING/ORDER TOOL ===
            {string.Join(", ", playbook.RequiredActionFields)}

            === GUARDRAILS ===
            {guardrails}

            === DOMAIN FAQS ===
            {faqs}

            Respond concisely, helpfully, and interactively. If any required booking/order field is missing, ask the user only for the missing fields.
            """;
    }
}
