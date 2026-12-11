using BookingAgent.Api.Agent;
using BookingAgent.Api.Domain;
using Microsoft.AspNetCore.Mvc;

namespace BookingAgent.Api.Controllers;

public record ChatRequest(string? SessionId, string Message);

[ApiController]
[Route("api")]
public class AgentController(IBookingAgent agent, ClinicService clinic, FloristService florist) : ControllerBase
{
    /// <summary>Send one user message to the booking agent.</summary>
    [HttpPost("chat")]
    public async Task<ActionResult<AgentReply>> Chat([FromBody] ChatRequest request, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.Message) || request.Message.Length > 4000)
        {
            return BadRequest("Message must be 1-4000 characters.");
        }

        return await agent.ChatAsync(request.SessionId, request.Message, ct);
    }

    /// <summary>Forget a chat session.</summary>
    [HttpDelete("chat/{sessionId}")]
    public IActionResult Reset(string sessionId)
    {
        agent.Reset(sessionId);
        return NoContent();
    }

    /// <summary>All bookings made so far, for the dashboard panel.</summary>
    [HttpGet("bookings")]
    public IActionResult Bookings() => Ok(new { appointments = clinic.All(), orders = florist.All() });
}
