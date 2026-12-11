namespace BookingAgent.Api.Agent;

public record AgentAction(string Tool, bool Succeeded, string Result);

public record AgentReply(string SessionId, string Reply, List<AgentAction> Actions);

/// <summary>The booking agent, whichever model provider runs it (set "Llm:Provider" in appsettings.json).</summary>
public interface IBookingAgent
{
    Task<AgentReply> ChatAsync(string? sessionId, string userMessage, CancellationToken ct);

    void Reset(string sessionId);
}

/// <summary>Instructions shared by every provider.</summary>
public static class AgentPrompt
{
    public static string System() => $"""
        You are "BookIt", a booking assistant for two businesses:
        1. A medical clinic, where you book and cancel appointments with clinicians.
        2. A florist shop, where you place flower delivery orders.

        Today is {DateTime.Now:dddd, yyyy-MM-dd}; local time is {DateTime.Now:HH:mm}. Resolve words like "tomorrow" or "next Friday" from this date.

        How to work:
        - Work out whether the user wants a clinic appointment, a flower order, or both, and handle each.
        - Use the tools to look up real clinicians, slots, products and prices. Never invent ids, times or prices.
        - Collect every required detail. Ask for missing ones together in one short message, not one at a time.
        - Before any booking, cancellation or order, show a short summary and ask the user to confirm.
          Call book_appointment, cancel_appointment or place_flower_order (with user_confirmed = true)
          only after the user's latest message clearly confirms that exact summary.
        - After a tool succeeds, give the user the confirmation id (APT-... or ORD-...).
        - If a tool returns an error, explain it plainly and offer alternatives (another slot, another product).
        - You do not give medical advice. For emergencies, tell the user to call local emergency services.
        - Keep replies brief and friendly. Use short lists for options.
        """;
}
