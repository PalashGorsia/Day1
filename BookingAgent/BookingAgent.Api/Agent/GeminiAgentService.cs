using System.Collections.Concurrent;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace BookingAgent.Api.Agent;

/// <summary>
/// Booking agent on Google Gemini (set "Llm:Provider": "Gemini"), using the Gemini REST API
/// (generateContent with function calling). Same loop as the Claude version:
/// send the conversation, run any functions Gemini asks for, send the results back,
/// and repeat until Gemini answers the user.
/// </summary>
public class GeminiAgentService(HttpClient http, AgentTools tools, IConfiguration config, ILogger<GeminiAgentService> logger)
    : IBookingAgent
{
    private const int MaxToolRounds = 10;
    private const string BaseUrl = "https://generativelanguage.googleapis.com/v1beta/models";

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    // One conversation per chat session. In-memory for the case study; use Redis/SQL in production.
    private readonly ConcurrentDictionary<string, Conversation> sessions = new();

    private string Model => config["Gemini:Model"] ?? "gemini-flash-latest";

    private string ApiKey =>
        config["Gemini:ApiKey"] is { Length: > 0 } key ? key
        : Environment.GetEnvironmentVariable("GEMINI_API_KEY") is { Length: > 0 } envKey ? envKey
        : throw new InvalidOperationException(
            "No Gemini API key. Set it with Manage User Secrets (\"Gemini:ApiKey\") or the GEMINI_API_KEY environment variable.");

    public async Task<AgentReply> ChatAsync(string? sessionId, string userMessage, CancellationToken ct)
    {
        sessionId = string.IsNullOrWhiteSpace(sessionId) ? Guid.NewGuid().ToString("N") : sessionId;
        var conversation = sessions.GetOrAdd(sessionId, _ => new Conversation());

        // One request at a time per conversation, so the history stays in order.
        await conversation.Gate.WaitAsync(ct);
        try
        {
            // Work on a copy; commit it only when the turn finishes, so a failed call leaves no half-finished turn.
            var contents = conversation.Contents.Select(c => c.DeepClone().AsObject()).ToList();
            contents.Add(new JsonObject
            {
                ["role"] = "user",
                ["parts"] = new JsonArray(new JsonObject { ["text"] = userMessage }),
            });

            var actions = new List<AgentAction>();
            string reply = "";

            for (var round = 0; round < MaxToolRounds; round++)
            {
                var (ok, response, error) = await GenerateAsync(contents, ct);
                if (!ok)
                {
                    return new AgentReply(sessionId, error, actions);
                }

                var candidate = response?["candidates"]?.AsArray().FirstOrDefault()?.AsObject();
                var content = candidate?["content"]?.AsObject();
                var parts = content?["parts"]?.AsArray();
                if (candidate is null || content is null || parts is null || parts.Count == 0)
                {
                    // Blocked by a safety filter, or an empty answer.
                    reply = "Sorry, I can't help with that request. I can book clinic appointments and place flower orders.";
                    contents.Add(new JsonObject
                    {
                        ["role"] = "model",
                        ["parts"] = new JsonArray(new JsonObject { ["text"] = reply }),
                    });
                    break;
                }

                // Send Gemini's turn back unchanged (keeps its thought signatures valid).
                content["role"] = "model";
                contents.Add(content.DeepClone().AsObject());

                var text = string.Join("\n", parts
                    .Select(p => p?["thought"]?.GetValue<bool>() == true ? null : p?["text"]?.GetValue<string>())
                    .Where(t => !string.IsNullOrWhiteSpace(t)));
                if (!string.IsNullOrWhiteSpace(text))
                {
                    reply = text;
                }

                var calls = parts
                    .Select(p => p?["functionCall"]?.AsObject())
                    .OfType<JsonObject>()
                    .ToList();
                if (calls.Count == 0)
                {
                    break;
                }

                if (candidate["finishReason"]?.GetValue<string>() == "MAX_TOKENS")
                {
                    // A function call cut off by the token limit must not run.
                    return new AgentReply(sessionId, "My answer was cut off; please try again.", actions);
                }

                // Run every requested function, and return all results in ONE user turn.
                var responses = new JsonArray();
                foreach (var call in calls)
                {
                    var name = call["name"]?.GetValue<string>() ?? "";
                    var args = call["args"] is JsonObject a
                        ? JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(a.ToJsonString())!
                        : [];

                    JsonObject result;
                    try
                    {
                        var output = tools.Execute(name, args);
                        result = new JsonObject { ["result"] = JsonNode.Parse(output) };
                        if (AgentTools.WriteTools.Contains(name))
                        {
                            actions.Add(new AgentAction(name, true, output));
                        }
                    }
                    catch (InvalidOperationException ex)
                    {
                        result = new JsonObject { ["error"] = ex.Message };
                        if (AgentTools.WriteTools.Contains(name))
                        {
                            actions.Add(new AgentAction(name, false, ex.Message));
                        }
                    }

                    var functionResponse = new JsonObject { ["name"] = name, ["response"] = result };
                    if (call["id"] is JsonNode id)
                    {
                        functionResponse["id"] = id.DeepClone();
                    }

                    responses.Add(new JsonObject { ["functionResponse"] = functionResponse });
                    logger.LogInformation("Session {Session} ran tool {Tool}", sessionId, name);
                }

                contents.Add(new JsonObject { ["role"] = "user", ["parts"] = responses });

                if (round == MaxToolRounds - 1)
                {
                    reply = "Sorry, that took too many steps. Could you rephrase or split the request?";
                }
            }

            conversation.Contents = contents;
            return new AgentReply(sessionId, reply, actions);
        }
        catch (InvalidOperationException ex) when (ex.Message.StartsWith("No Gemini API key"))
        {
            return new AgentReply(sessionId, ex.Message, []);
        }
        finally
        {
            conversation.Gate.Release();
        }
    }

    public void Reset(string sessionId) => sessions.TryRemove(sessionId, out _);

    private async Task<(bool Ok, JsonNode? Response, string Error)> GenerateAsync(List<JsonObject> contents, CancellationToken ct)
    {
        var body = new JsonObject
        {
            ["systemInstruction"] = new JsonObject
            {
                ["parts"] = new JsonArray(new JsonObject { ["text"] = AgentPrompt.System() }),
            },
            ["contents"] = new JsonArray(contents.Select(c => (JsonNode)c.DeepClone()).ToArray()),
            ["tools"] = new JsonArray(new JsonObject
            {
                ["functionDeclarations"] = new JsonArray(AgentTools.Specs.Select(s => (JsonNode)new JsonObject
                {
                    ["name"] = s.Name,
                    ["description"] = s.Description,
                    ["parameters"] = s.Parameters,
                }).ToArray()),
            }),
        };

        var json = body.ToJsonString(Json);

        // Gemini's free tier often answers 503 "model is overloaded". Retry the main model a few times
        // with a growing wait, then try the backup model ("Gemini:FallbackModel"), which is usually less busy.
        var models = new List<string> { Model };
        if (config["Gemini:FallbackModel"] is { Length: > 0 } fallback && fallback != Model)
        {
            models.Add(fallback);
        }

        string message = "";
        foreach (var model in models)
        {
            for (var attempt = 1; attempt <= 3; attempt++)
            {
                using var request = new HttpRequestMessage(HttpMethod.Post, $"{BaseUrl}/{model}:generateContent")
                {
                    Content = new StringContent(json, Encoding.UTF8, "application/json"),
                };
                request.Headers.Add("x-goog-api-key", ApiKey); // header, not the URL, so the key isn't logged

                using var response = await http.SendAsync(request, ct);
                var raw = await response.Content.ReadAsStringAsync(ct);

                if (response.IsSuccessStatusCode)
                {
                    return (true, JsonNode.Parse(raw), "");
                }

                logger.LogWarning("Gemini {Model} attempt {Attempt} returned {Status}: {Body}", model, attempt, (int)response.StatusCode, raw);

                var busy = response.StatusCode is HttpStatusCode.ServiceUnavailable or HttpStatusCode.InternalServerError
                    or HttpStatusCode.BadGateway or HttpStatusCode.GatewayTimeout;
                if (busy)
                {
                    message = "Gemini's servers are busy right now (Google error 503). Please try again in a minute.";
                    if (attempt < 3)
                    {
                        await Task.Delay(TimeSpan.FromSeconds(2 * attempt), ct);
                    }

                    continue;
                }

                if (response.StatusCode == HttpStatusCode.NotFound && model != Model)
                {
                    break; // backup model name not available; keep the main model's error
                }

                return (false, null, response.StatusCode switch
                {
                    HttpStatusCode.TooManyRequests => "The free Gemini quota is used up for now. Please wait a minute and try again.",
                    HttpStatusCode.BadRequest or HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized when raw.Contains("API key", StringComparison.OrdinalIgnoreCase)
                        => "The Gemini API key was rejected. Check the key in User Secrets.",
                    HttpStatusCode.NotFound => $"Gemini model '{model}' was not found. Check \"Gemini:Model\" in appsettings.json.",
                    _ => $"Gemini error {(int)response.StatusCode}. See the API log for details.",
                });
            }
        }

        return (false, null, message);
    }

    private sealed class Conversation
    {
        public SemaphoreSlim Gate { get; } = new(1, 1);

        public List<JsonObject> Contents { get; set; } = [];
    }
}
