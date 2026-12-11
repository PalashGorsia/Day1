using AgenticAi.Api.Models;
using AgenticAi.Api.Playbooks;
using AgenticAi.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.SemanticKernel;

namespace AgenticAi.Api.Controllers;

[ApiController]
[Route("api/[controller]")]
public class AgentController : ControllerBase
{
    private readonly IntelligenceLayerService _intelligence;
    private readonly PlaybookRegistry _playbooks;
    private readonly MockDatabase _db;

    public AgentController(
        IntelligenceLayerService intelligence,
        PlaybookRegistry playbooks,
        MockDatabase db)
    {
        _intelligence = intelligence;
        _playbooks = playbooks;
        _db = db;
    }

    [HttpPost("chat")]
    public async Task<ActionResult<ChatResponse>> Chat([FromBody] ChatRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.Message))
            return BadRequest(new { error = "Message is required." });

        try
        {
            var response = await _intelligence.ProcessMessageAsync(request);
            return Ok(response);
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { error = ex.Message });
        }
        catch (HttpOperationException ex)
        {
            return StatusCode((int?)ex.StatusCode ?? 502, new
            {
                error = $"LLM Provider Error ({ex.StatusCode}): {ex.ResponseContent ?? ex.Message}"
            });
        }
    }

    [HttpGet("state")]
    public IActionResult GetState([FromQuery] string env = "clinic")
    {
        try
        {
            var normalized = env.Trim().ToLowerInvariant();
            var playbook = _playbooks.GetPlaybook(normalized);

            lock (_db.SyncLock)
            {
                if (normalized == "clinic")
                {
                    return Ok(new
                    {
                        runtimeEnv = normalized,
                        playbook,
                        slots = _db.DoctorSlots,
                        appointments = _db.Appointments
                    });
                }

                return Ok(new
                {
                    runtimeEnv = normalized,
                    playbook,
                    catalog = _db.FlowerCatalog,
                    orders = _db.FlowerOrders
                });
            }
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { error = ex.Message });
        }
        catch (HttpOperationException ex)
        {
            return StatusCode((int?)ex.StatusCode ?? 502, new
            {
                error = $"LLM Provider Error ({ex.StatusCode}): {ex.ResponseContent ?? ex.Message}"
            });
        }
    }

    [HttpPost("reset")]
    public IActionResult Reset([FromQuery] string sessionId = "default-session", [FromQuery] string? env = null)
    {
        _intelligence.ResetSession(sessionId, env);
        return Ok(new { reset = true, sessionId, env });
    }
}
