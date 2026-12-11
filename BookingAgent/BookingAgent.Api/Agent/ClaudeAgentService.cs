using System.Collections.Concurrent;
using System.Text.Json;
using Anthropic;
using Anthropic.Exceptions;
using Anthropic.Models.Beta.Messages;

namespace BookingAgent.Api.Agent;

/// <summary>
/// Booking agent on Claude (set "Llm:Provider": "Claude").
/// Loop: send the conversation to Claude, run any tools it asks for, send the results back,
/// and repeat until Claude answers the user.
/// </summary>
public class ClaudeAgentService(AnthropicClient client, AgentTools tools, IConfiguration config, ILogger<ClaudeAgentService> logger)
    : IBookingAgent
{
    private const int MaxToolRounds = 10;

    private static readonly List<BetaToolUnion> ToolDefinitions = AgentTools.Specs
        .Select(s => (BetaToolUnion)new BetaTool
        {
            Name = s.Name,
            Description = s.Description,
            InputSchema = new InputSchema
            {
                Properties = s.Parameters["properties"]!.AsObject()
                    .ToDictionary(p => p.Key, p => JsonSerializer.SerializeToElement(p.Value)),
                Required = s.Parameters["required"]?.AsArray().Select(r => r!.GetValue<string>()).ToList() ?? [],
            },
        })
        .ToList();

    // One conversation per chat session. In-memory for the case study; use Redis/SQL in production.
    private readonly ConcurrentDictionary<string, Conversation> sessions = new();

    private string Model => config["Anthropic:Model"] ?? "claude-opus-5-5";

    public async Task<AgentReply> ChatAsync(string? sessionId, string userMessage, CancellationToken ct)
    {
        sessionId = string.IsNullOrWhiteSpace(sessionId) ? Guid.NewGuid().ToString("N") : sessionId;
        var conversation = sessions.GetOrAdd(sessionId, _ => new Conversation());

        // One request at a time per conversation, so the history stays in order.
        await conversation.Gate.WaitAsync(ct);
        try
        {
            // Work on a copy; commit it only when the turn finishes, so a failed call leaves no half-finished turn.
            var messages = new List<BetaMessageParam>(conversation.Messages)
            {
                new BetaUserMessageParam { Content = userMessage },
            };
            var actions = new List<AgentAction>();
            string reply = "";

            for (var round = 0; round < MaxToolRounds; round++)
            {
                BetaMessage response = await client.Beta.Messages.Create(new MessageCreateParams
                {
                    Model = Model,
                    MaxTokens = 16000,
                    System = AgentPrompt.System(),
                    Tools = ToolDefinitions,
                    Messages = messages,
                    OutputConfig = new BetaOutputConfig { Effort = Effort.Medium },
                    // If a safety classifier declines, the API retries on its recommended fallback model.
                    Betas = ["server-side-fallback-2026-07-01"],
                    Fallbacks = new Default(),
                }, ct);

                // Send Claude's turn back unchanged (keeps thinking blocks valid).
                messages.Add(new BetaAssistantMessageParam
                {
                    Content = response.Content.Select(b => new BetaContentBlockParam(b.Json)).ToList(),
                });

                var text = string.Join("\n", response.Content
                    .Select(b => b.TryPickText(out var t) ? t.Text : null)
                    .Where(t => !string.IsNullOrWhiteSpace(t)));
                if (!string.IsNullOrWhiteSpace(text))
                {
                    reply = text;
                }

                var stop = response.StopReason?.Raw();
                var toolUses = response.Content
                    .Select(b => b.TryPickToolUse(out var tu) ? tu : null)
                    .OfType<BetaToolUseBlock>()
                    .ToList();

                if (stop == "refusal")
                {
                    reply = "Sorry, I can't help with that request. I can book clinic appointments and place flower orders.";
                    messages.RemoveAt(messages.Count - 1);
                    messages.Add(new BetaAssistantMessageParam { Content = reply });
                    break;
                }

                if (stop == "max_tokens" && toolUses.Count > 0)
                {
                    // A tool input cut off by the token limit must not run.
                    throw new InvalidOperationException("The model's tool request was cut off; please try again.");
                }

                if (stop != "tool_use" || toolUses.Count == 0)
                {
                    break;
                }

                // Run every requested tool, and return all results in ONE user message.
                var results = new List<BetaContentBlockParam>();
                foreach (var use in toolUses)
                {
                    try
                    {
                        var output = tools.Execute(use.Name, use.Input);
                        results.Add(new BetaToolResultBlockParam { ToolUseID = use.ID, Content = output });
                        if (AgentTools.WriteTools.Contains(use.Name))
                        {
                            actions.Add(new AgentAction(use.Name, true, output));
                        }
                    }
                    catch (InvalidOperationException ex)
                    {
                        results.Add(new BetaToolResultBlockParam { ToolUseID = use.ID, Content = ex.Message, IsError = true });
                        if (AgentTools.WriteTools.Contains(use.Name))
                        {
                            actions.Add(new AgentAction(use.Name, false, ex.Message));
                        }
                    }

                    logger.LogInformation("Session {Session} ran tool {Tool}", sessionId, use.Name);
                }

                messages.Add(new BetaUserMessageParam { Content = results });

                if (round == MaxToolRounds - 1)
                {
                    reply = "Sorry, that took too many steps. Could you rephrase or split the request?";
                }
            }

            conversation.Messages = messages;
            return new AgentReply(sessionId, reply, actions);
        }
        catch (AnthropicRateLimitException)
        {
            return new AgentReply(sessionId, "I'm getting a lot of requests right now. Please try again in a moment.", []);
        }
        finally
        {
            conversation.Gate.Release();
        }
    }

    public void Reset(string sessionId) => sessions.TryRemove(sessionId, out _);

    private sealed class Conversation
    {
        public SemaphoreSlim Gate { get; } = new(1, 1);

        public List<BetaMessageParam> Messages { get; set; } = [];
    }
}
