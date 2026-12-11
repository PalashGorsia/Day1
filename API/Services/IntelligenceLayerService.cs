using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using AgenticAi.Api.Models;
using AgenticAi.Api.Playbooks;
using AgenticAi.Api.Plugins;
using Microsoft.SemanticKernel;
using Microsoft.SemanticKernel.ChatCompletion;
using Microsoft.SemanticKernel.Connectors.OpenAI;

namespace AgenticAi.Api.Services;

public class IntelligenceLayerService
{
    private readonly MockDatabase _db;
    private readonly PlaybookRegistry _playbooks;
    private readonly IConfiguration _config;
    private readonly ConcurrentDictionary<string, ChatHistory> _sessions = new();

    public IntelligenceLayerService(MockDatabase db, PlaybookRegistry playbooks, IConfiguration config)
    {
        _db = db;
        _playbooks = playbooks;
        _config = config;
    }

    public void ResetSession(string sessionId, string? runtimeEnv = null)
    {
        if (string.IsNullOrWhiteSpace(runtimeEnv))
        {
            foreach (var key in _sessions.Keys.Where(k => k.StartsWith($"{sessionId}:", StringComparison.OrdinalIgnoreCase)).ToList())
            {
                _sessions.TryRemove(key, out _);
            }
            return;
        }
        _sessions.TryRemove($"{sessionId}:{runtimeEnv.ToLowerInvariant()}", out _);
    }

    public async Task<ChatResponse> ProcessMessageAsync(ChatRequest request)
    {
        var env = request.RuntimeEnv.Trim().ToLowerInvariant();
        var additionalParams = request.AdditionalParams ?? new AdditionalRuntimeParams();
        var trace = new List<TraceStep>();

        // 1. Runtime & Playbook Loader
        var playbook = _playbooks.GetPlaybook(env);
        trace.Add(new TraceStep
        {
            Stage = "runtime_loader",
            Title = $"Loaded '{env}' Runtime & Playbook ({playbook.AssistantName})",
            Detail = new
            {
                runtimeEnv = env,
                playbook.DomainTitle,
                playbook.AllowedToolNames,
                additionalParams
            }
        });

        // 2. Build Semantic Kernel with ONLY the runtime-allowed plugin (Body)
        var builder = Kernel.CreateBuilder();
        var geminiKey = _config["Gemini:ApiKey"] ?? Environment.GetEnvironmentVariable("GEMINI_API_KEY");
        var openAiKey = _config["OpenAI:ApiKey"] ?? Environment.GetEnvironmentVariable("OPENAI_API_KEY");

        var useGemini = !string.IsNullOrWhiteSpace(geminiKey) && !geminiKey.Contains("your-key", StringComparison.OrdinalIgnoreCase);
        var useOpenAi = !useGemini && !string.IsNullOrWhiteSpace(openAiKey) && !openAiKey.Contains("your-key", StringComparison.OrdinalIgnoreCase);

        if (useOpenAi)
        {
            var modelId = _config["OpenAI:Model"] ?? "gpt-4o-mini";
            builder.AddOpenAIChatCompletion(modelId, openAiKey!);
        }

        if (env == "clinic")
            builder.Plugins.AddFromObject(new ClinicPlugin(_db), "Clinic");
        else
            builder.Plugins.AddFromObject(new FloristPlugin(_db), "Florist");

        var kernel = builder.Build();

        // 3. Session Memory
        var sessionKey = $"{request.SessionId}:{env}";
        var history = _sessions.GetOrAdd(sessionKey, _ => new ChatHistory());

        // 4. Intelligence Layer: Query Classification
        var queryCategory = ClassifyQuery(request.Message, env, history);
        trace.Add(new TraceStep
        {
            Stage = "intelligence_layer",
            Title = $"Query Classified as '{queryCategory}'",
            Detail = new
            {
                queryCategory,
                historyTurnCount = history.Count
            }
        });

        history.AddUserMessage(request.Message);

        string reply;
        string brainMode;

        if (useGemini)
        {
            brainMode = "gemini-semantic-kernel-tools";
            var modelId = _config["Gemini:Model"] ?? "gemini-2.0-flash";
            var systemPrompt = _playbooks.BuildSystemPrompt(playbook, env, additionalParams, queryCategory);

            trace.Add(new TraceStep
            {
                Stage = "brain",
                Title = $"Invoking Google Gemini ({modelId}) with Semantic Kernel Tools",
                Detail = new { brainMode, modelId, allowedTools = playbook.AllowedToolNames }
            });

            try
            {
                reply = await CallGeminiWithKernelToolsAsync(
                    geminiKey!,
                    modelId,
                    systemPrompt,
                    history,
                    kernel,
                    trace);
            }
            catch (HttpOperationException ex) when (ex.StatusCode == HttpStatusCode.TooManyRequests)
            {
                var fallbackModel = "gemini-2.0-flash-lite";
                if (!modelId.Equals(fallbackModel, StringComparison.OrdinalIgnoreCase))
                {
                    try
                    {
                        reply = await CallGeminiWithKernelToolsAsync(
                            geminiKey!,
                            fallbackModel,
                            systemPrompt,
                            history,
                            kernel,
                            trace);
                        brainMode = $"gemini-fallback ({fallbackModel})";
                    }
                    catch (HttpOperationException ex2) when (ex2.StatusCode == HttpStatusCode.TooManyRequests)
                    {
                        brainMode = "local-intelligence (gemini-quota-fallback)";
                        reply = await RunLocalBrainWithKernelToolsAsync(
                            kernel, history, playbook, env, additionalParams, queryCategory, trace);
                    }
                }
                else
                {
                    brainMode = "local-intelligence (gemini-quota-fallback)";
                    reply = await RunLocalBrainWithKernelToolsAsync(
                        kernel, history, playbook, env, additionalParams, queryCategory, trace);
                }
            }
        }
        else if (useOpenAi)
        {
            brainMode = "semantic-kernel-openai";
            var systemPrompt = _playbooks.BuildSystemPrompt(playbook, env, additionalParams, queryCategory);

            var llmHistory = new ChatHistory(systemPrompt);
            foreach (var msg in history)
            {
                llmHistory.Add(msg);
            }

            trace.Add(new TraceStep
            {
                Stage = "brain",
                Title = "Invoking Semantic Kernel LLM with Auto Tool Calling",
                Detail = new { brainMode, allowedTools = playbook.AllowedToolNames }
            });

            var chatService = kernel.GetRequiredService<IChatCompletionService>();
            var settings = new OpenAIPromptExecutionSettings
            {
                FunctionChoiceBehavior = FunctionChoiceBehavior.Auto(),
                Temperature = 0.2
            };

            var result = await chatService.GetChatMessageContentAsync(llmHistory, settings, kernel);
            reply = result.Content ?? "I couldn't generate a response.";
        }
        else
        {
            brainMode = "local-intelligence";
            reply = await RunLocalBrainWithKernelToolsAsync(
                kernel,
                history,
                playbook,
                env,
                additionalParams,
                queryCategory,
                trace);
        }

        history.AddAssistantMessage(reply);

        trace.Add(new TraceStep
        {
            Stage = "response",
            Title = "Returned Interactive Agent Response",
            Detail = new { replyLength = reply.Length }
        });

        return new ChatResponse
        {
            SessionId = request.SessionId,
            RuntimeEnv = env,
            QueryCategory = queryCategory,
            BrainMode = brainMode,
            Reply = reply,
            Trace = trace
        };
    }

    private static string ClassifyQuery(string latestText, string env, ChatHistory history)
    {
        var text = latestText.ToLowerInvariant();

        string[] floristKeywords = { "flower", "rose", "bouquet", "sunflower", "peony", "orchid", "florist", "petal" };
        string[] clinicKeywords = { "doctor", "clinic", "dental", "dentist", "dermatology", "appointment", "patient", "medical", "checkup" };

        var mentionsFlorist = floristKeywords.Any(k => text.Contains(k));
        var mentionsClinic = clinicKeywords.Any(k => text.Contains(k));

        if (env == "clinic" && mentionsFlorist && !mentionsClinic) return "out_of_domain";
        if (env == "florist" && mentionsClinic && !mentionsFlorist) return "out_of_domain";

        if (Regex.IsMatch(text, @"\b(apt-\d+|ord-\d+)\b", RegexOptions.IgnoreCase) ||
            Regex.IsMatch(text, @"(track|status|where is my|check my booking|check my order|lookup)", RegexOptions.IgnoreCase))
        {
            return "status_lookup";
        }

        var lastAssistant = history.LastOrDefault(m => m.Role == AuthorRole.Assistant)?.Content?.ToLowerInvariant() ?? "";
        var inActiveFlow = lastAssistant.Contains("please provide") ||
                           lastAssistant.Contains("please share") ||
                           lastAssistant.Contains("slot id") ||
                           lastAssistant.Contains("delivery address") ||
                           lastAssistant.Contains("remaining details");

        if (inActiveFlow || Regex.IsMatch(text, @"(book|schedule|reserve|appointment|order|buy|send|deliver|slot-\d+|flw-\d+)", RegexOptions.IgnoreCase))
        {
            return "booking_or_order_action";
        }

        if (Regex.IsMatch(text, @"^(hi|hello|hey|help|good morning|good afternoon|start)\b", RegexOptions.IgnoreCase))
        {
            return "greeting_or_help";
        }

        return "information_query";
    }

    private async Task<string> RunLocalBrainWithKernelToolsAsync(
        Kernel kernel,
        ChatHistory history,
        PlaybookDefinition playbook,
        string env,
        AdditionalRuntimeParams additionalParams,
        string queryCategory,
        List<TraceStep> trace)
    {
        var siteName = string.IsNullOrWhiteSpace(additionalParams.SiteName) ? playbook.DomainTitle : additionalParams.SiteName!;
        var currency = string.IsNullOrWhiteSpace(additionalParams.Currency) ? "USD" : additionalParams.Currency!;
        var userMessages = history.Where(m => m.Role == AuthorRole.User).Select(m => m.Content ?? "").ToList();
        var latestText = userMessages.LastOrDefault() ?? "";
        var fullConversation = string.Join("\n", userMessages);

        trace.Add(new TraceStep
        {
            Stage = "brain",
            Title = "Local Intelligence Brain Evaluating Playbook + Memory",
            Detail = new { queryCategory, siteName, currency }
        });

        if (queryCategory == "out_of_domain")
        {
            var other = env == "clinic" ? "florist shop" : "medical clinic";
            var help = env == "clinic"
                ? "checking doctor availability, clinic services, booking appointments, or looking up an appointment ID"
                : "browsing bouquets, checking delivery dates, placing a flower order, or tracking an order";
            return $"I'm **{playbook.AssistantName}**, running in the **{env.ToUpperInvariant()}** runtime environment (*{siteName}*), so I don't have access to {other} tools.\n\nI can help you with {help}. What would you like to do?";
        }

        if (queryCategory == "greeting_or_help")
        {
            return env == "clinic"
                ? $"Hello! I'm **{playbook.AssistantName}** for **{siteName}** (Runtime: `clinic`).\n\nI can help you:\n- View doctors & medical specialties\n- Check open appointment slots\n- Book a new clinic appointment\n- Check an existing appointment status (e.g. `APT-9001`)\n\nHow can I help you today?"
                : $"Hello! I'm **{playbook.AssistantName}** for **{siteName}** (Runtime: `florist`).\n\nI can help you:\n- Browse fresh bouquets & live inventory\n- Check delivery date availability\n- Place a flower delivery order\n- Track an existing order (e.g. `ORD-5001`)\n\nWhat occasion are we celebrating today?";
        }

        if (env == "clinic")
        {
            return await HandleClinicLocalFlowAsync(kernel, latestText, fullConversation, queryCategory, siteName, currency, playbook, trace);
        }

        return await HandleFloristLocalFlowAsync(kernel, latestText, fullConversation, queryCategory, siteName, currency, playbook, trace);
    }

    private async Task<string> InvokeToolAsync(
        Kernel kernel,
        string pluginName,
        string functionName,
        KernelArguments args,
        List<TraceStep> trace)
    {
        var result = await kernel.InvokeAsync(pluginName, functionName, args);
        var json = result.GetValue<string>() ?? "{}";

        object? parsedDetail;
        try { parsedDetail = JsonSerializer.Deserialize<object>(json); }
        catch { parsedDetail = json; }

        trace.Add(new TraceStep
        {
            Stage = "body_tool",
            Title = $"Executed Tool: {pluginName}.{functionName}",
            Detail = new { arguments = args.ToDictionary(k => k.Key, v => v.Value), result = parsedDetail }
        });

        return json;
    }

    private async Task<string> HandleClinicLocalFlowAsync(
        Kernel kernel,
        string latestText,
        string fullConversation,
        string queryCategory,
        string siteName,
        string currency,
        PlaybookDefinition playbook,
        List<TraceStep> trace)
    {
        if (queryCategory == "status_lookup")
        {
            var aptMatch = Regex.Match(fullConversation, @"\b(APT-\d+)\b", RegexOptions.IgnoreCase);
            var nameMatch = Regex.Match(latestText, @"(?:for|name is|under)\s+([A-Za-z]+(?:\s+[A-Za-z]+)?)", RegexOptions.IgnoreCase);
            var json = await InvokeToolAsync(kernel, "Clinic", "get_appointment_status", new KernelArguments
            {
                ["appointmentId"] = aptMatch.Success ? aptMatch.Groups[1].Value.ToUpperInvariant() : null,
                ["patientName"] = !aptMatch.Success && nameMatch.Success ? nameMatch.Groups[1].Value : null
            }, trace);

            using var doc = JsonDocument.Parse(json);
            var list = doc.RootElement.GetProperty("appointments");
            if (list.GetArrayLength() == 0)
                return "I couldn't find any clinic appointment matching that ID or patient name.";

            var lines = list.EnumerateArray().Select(a =>
                $"- **{a.GetProperty("AppointmentId").GetString()}** ({a.GetProperty("Status").GetString()}): {a.GetProperty("PatientName").GetString()} with {a.GetProperty("DoctorName").GetString()} on {a.GetProperty("Date").GetString()} at {a.GetProperty("Time").GetString()}");
            return $"Appointment lookup results:\n{string.Join("\n", lines)}";
        }

        if (queryCategory == "information_query")
        {
            if (Regex.IsMatch(latestText, @"(hour|open|time|insurance|cancel)", RegexOptions.IgnoreCase))
            {
                return $"Clinic policy for **{siteName}**:\n- **Hours**: {playbook.Faqs["hours"]}\n- **Insurance**: {playbook.Faqs["insurance"]}\n- **Cancellation**: {playbook.Faqs["cancellation"]}";
            }

            if (Regex.IsMatch(latestText, @"(slot|available|when|schedule|dental|derma|general|doctor)", RegexOptions.IgnoreCase))
            {
                var spec = ExtractSpecialty(latestText);
                var json = await InvokeToolAsync(kernel, "Clinic", "check_doctor_availability", new KernelArguments
                {
                    ["specialty"] = spec
                }, trace);
                return FormatClinicSlots(json, siteName, currency, isBooking: false);
            }

            var svcJson = await InvokeToolAsync(kernel, "Clinic", "list_clinic_services", new KernelArguments(), trace);
            using var svcDoc = JsonDocument.Parse(svcJson);
            var specs = svcDoc.RootElement.GetProperty("specialties").EnumerateArray().Select(x => x.GetString()).ToList();
            var docs = svcDoc.RootElement.GetProperty("doctors").EnumerateArray().Select(x => x.GetString()).ToList();
            var openCount = svcDoc.RootElement.GetProperty("openSlotsCount").GetInt32();
            return $"Services at **{siteName}**:\n- **Specialties**: {string.Join(", ", specs)}\n- **Doctors**: {string.Join(", ", docs)}\n- **Open Slots**: {openCount}\n\nWould you like to check available appointment times or book a visit?";
        }

        // booking_or_order_action
        var slotMatch = Regex.Match(fullConversation, @"\b(SLOT-\d+)\b", RegexOptions.IgnoreCase);
        if (!slotMatch.Success)
        {
            var spec = ExtractSpecialty(fullConversation);
            var json = await InvokeToolAsync(kernel, "Clinic", "check_doctor_availability", new KernelArguments
            {
                ["specialty"] = spec
            }, trace);
            return FormatClinicSlots(json, siteName, currency, isBooking: true);
        }

        var patientMatch = Regex.Match(fullConversation, @"(?:my name is|patient(?:\s*name)?[:\s]+|name[:\s]+|i am|i'm)\s*([A-Za-z]+(?:\s+[A-Za-z]+)?)", RegexOptions.IgnoreCase);
        var phoneMatch = Regex.Match(fullConversation, @"(?:phone[:\s]*|number[:\s]*|call[:\s]*)?(\+?\d[\d\s\-()]{6,}\d)", RegexOptions.IgnoreCase);
        var reasonMatch = Regex.Match(fullConversation, @"(?:reason[:\s]+([^,.\n]+)|for\s+a?\s*([^,.\n]*(?:checkup|cleaning|toothache|rash|skin|fever|consultation|follow-up|pain|wellness|exam|visit)[^,.\n]*))", RegexOptions.IgnoreCase);

        var missing = new List<string>();
        if (!patientMatch.Success) missing.Add("**Patient Name** (e.g., `Name: Alex Rivera`)");
        if (!phoneMatch.Success) missing.Add("**Phone Number** (e.g., `Phone: 555-0199`)");
        if (!reasonMatch.Success) missing.Add("**Reason for Visit** (e.g., `Reason: dental cleaning`)");

        if (missing.Count > 0)
        {
            return $"Great, I have **{slotMatch.Groups[1].Value.ToUpperInvariant()}** ready to reserve!\n\nPer our clinic playbook, please provide the remaining details:\n{string.Join("\n", missing.Select(m => $"- {m}"))}";
        }

        var bookJson = await InvokeToolAsync(kernel, "Clinic", "book_clinic_appointment", new KernelArguments
        {
            ["slotId"] = slotMatch.Groups[1].Value.ToUpperInvariant(),
            ["patientName"] = patientMatch.Groups[1].Value.Trim(),
            ["phone"] = phoneMatch.Groups[1].Value.Trim(),
            ["reason"] = (reasonMatch.Groups[1].Success ? reasonMatch.Groups[1].Value : reasonMatch.Groups[2].Value).Trim()
        }, trace);

        using var bookDoc = JsonDocument.Parse(bookJson);
        if (!bookDoc.RootElement.GetProperty("success").GetBoolean())
            return $"Couldn't complete booking: {bookDoc.RootElement.GetProperty("error").GetString()}";

        var apt = bookDoc.RootElement.GetProperty("appointment");
        return $"✅ **Appointment Confirmed!**\n- **Appointment ID**: `{apt.GetProperty("AppointmentId").GetString()}`\n- **Patient**: {apt.GetProperty("PatientName").GetString()} ({apt.GetProperty("Phone").GetString()})\n- **Doctor**: {apt.GetProperty("DoctorName").GetString()} (*{apt.GetProperty("Specialty").GetString()}*)\n- **When**: {apt.GetProperty("Date").GetString()} at {apt.GetProperty("Time").GetString()}\n- **Reason**: {apt.GetProperty("Reason").GetString()}";
    }

    private async Task<string> HandleFloristLocalFlowAsync(
        Kernel kernel,
        string latestText,
        string fullConversation,
        string queryCategory,
        string siteName,
        string currency,
        PlaybookDefinition playbook,
        List<TraceStep> trace)
    {
        if (queryCategory == "status_lookup")
        {
            var ordMatch = Regex.Match(fullConversation, @"\b(ORD-\d+)\b", RegexOptions.IgnoreCase);
            var nameMatch = Regex.Match(latestText, @"(?:for|name is|under)\s+([A-Za-z]+(?:\s+[A-Za-z]+)?)", RegexOptions.IgnoreCase);
            var json = await InvokeToolAsync(kernel, "Florist", "track_flower_order", new KernelArguments
            {
                ["orderId"] = ordMatch.Success ? ordMatch.Groups[1].Value.ToUpperInvariant() : null,
                ["customerName"] = !ordMatch.Success && nameMatch.Success ? nameMatch.Groups[1].Value : null
            }, trace);

            using var doc = JsonDocument.Parse(json);
            var orders = doc.RootElement.GetProperty("orders");
            if (orders.GetArrayLength() == 0)
                return "No flower order matched that Order ID or customer name.";

            var lines = orders.EnumerateArray().Select(o =>
                $"- **{o.GetProperty("OrderId").GetString()}** ({o.GetProperty("Status").GetString()}): {o.GetProperty("BouquetName").GetString()} for {o.GetProperty("RecipientName").GetString()} on {o.GetProperty("DeliveryDate").GetString()}");
            return $"Order tracking details:\n{string.Join("\n", lines)}";
        }

        if (queryCategory == "information_query")
        {
            var dateMatch = Regex.Match(latestText, @"\b(202\d-\d{2}-\d{2})\b");
            if (dateMatch.Success || Regex.IsMatch(latestText, @"(deliver|same-day|sunday|shipping)", RegexOptions.IgnoreCase))
            {
                if (dateMatch.Success)
                {
                    var delJson = await InvokeToolAsync(kernel, "Florist", "check_delivery_availability", new KernelArguments
                    {
                        ["deliveryDate"] = dateMatch.Groups[1].Value
                    }, trace);
                    using var delDoc = JsonDocument.Parse(delJson);
                    var avail = delDoc.RootElement.GetProperty("available").GetBoolean();
                    return $"Delivery check for **{dateMatch.Groups[1].Value}**: **{(avail ? "Available ✅" : "Unavailable ❌")}**\n{delDoc.RootElement.GetProperty("note").GetString()}";
                }
                return $"Delivery info for **{siteName}**:\n- {playbook.Faqs["delivery"]}\n- {playbook.Faqs["freshness"]}\n- {playbook.Faqs["giftCard"]}\n\nShare a date (`YYYY-MM-DD`) to check exact delivery slots!";
            }

            var cat = ExtractFlowerCategory(latestText);
            var catJson = await InvokeToolAsync(kernel, "Florist", "browse_flower_catalog", new KernelArguments
            {
                ["category"] = cat
            }, trace);
            return FormatFloristCatalog(catJson, siteName, currency, isOrdering: false);
        }

        // booking_or_order_action
        var bouquetMatch = Regex.Match(fullConversation, @"\b(FLW-\d+)\b", RegexOptions.IgnoreCase);
        if (!bouquetMatch.Success)
        {
            bouquetMatch = Regex.Match(fullConversation, @"(velvet red roses|sunshine sunflower mix|pastel peony & lily|pastel peony|white orchid elegance|red roses|sunflowers|orchid|peony)", RegexOptions.IgnoreCase);
        }

        if (!bouquetMatch.Success)
        {
            var cat = ExtractFlowerCategory(fullConversation);
            var catJson = await InvokeToolAsync(kernel, "Florist", "browse_flower_catalog", new KernelArguments
            {
                ["category"] = cat
            }, trace);
            return FormatFloristCatalog(catJson, siteName, currency, isOrdering: true);
        }

        var customerMatch = Regex.Match(fullConversation, @"(?:my name is|from|customer(?:\s*name)?[:\s]+)\s*([A-Za-z]+(?:\s+[A-Za-z]+)?)", RegexOptions.IgnoreCase);
        var recipientMatch = Regex.Match(fullConversation, @"(?:recipient(?:\s*name)?[:\s]+|send to|deliver to|for)\s+([A-Za-z]+(?:\s+[A-Za-z]+)?)", RegexOptions.IgnoreCase);
        var addressMatch = Regex.Match(fullConversation, @"(?:address[:\s]+|at\s+)(\d+[^,\n]+(?:,[^.\n]+)?)", RegexOptions.IgnoreCase);
        var delDateMatch = Regex.Match(fullConversation, @"\b(202\d-\d{2}-\d{2})\b");
        var cardMatch = Regex.Match(fullConversation, @"(?:card(?:\s*message)?[:\s]+|note[:\s]+|message[:\s]+)[""']?([^""'\n]+)[""']?", RegexOptions.IgnoreCase);

        var missing = new List<string>();
        if (!customerMatch.Success) missing.Add("**Your Name** (e.g., `My name is Maya`)");
        if (!recipientMatch.Success) missing.Add("**Recipient Name** (e.g., `Recipient: Liam`)");
        if (!addressMatch.Success) missing.Add("**Delivery Address** (e.g., `Address: 742 Evergreen Terrace`)");
        if (!delDateMatch.Success) missing.Add("**Delivery Date** (e.g., `2026-12-12`)");

        if (missing.Count > 0)
        {
            return $"Wonderful choice with **{bouquetMatch.Groups[1].Value}**! 🌸\n\nBefore I place your order, please share:\n{string.Join("\n", missing.Select(m => $"- {m}"))}\n\n*(Optional: include a gift message like `Card: Happy Birthday!`)*";
        }

        var orderJson = await InvokeToolAsync(kernel, "Florist", "place_flower_order", new KernelArguments
        {
            ["customerName"] = customerMatch.Groups[1].Value.Trim(),
            ["recipientName"] = recipientMatch.Groups[1].Value.Trim(),
            ["bouquetNameOrId"] = bouquetMatch.Groups[1].Value.Trim(),
            ["deliveryAddress"] = addressMatch.Groups[1].Value.Trim(),
            ["deliveryDate"] = delDateMatch.Groups[1].Value,
            ["quantity"] = 1,
            ["cardMessage"] = cardMatch.Success ? cardMatch.Groups[1].Value.Trim() : "Warm wishes!"
        }, trace);

        using var orderDoc = JsonDocument.Parse(orderJson);
        if (!orderDoc.RootElement.GetProperty("success").GetBoolean())
            return $"Couldn't place the order: {orderDoc.RootElement.GetProperty("error").GetString()}";

        var o = orderDoc.RootElement.GetProperty("order");
        return $"💐 **Flower Order Confirmed!**\n- **Order ID**: `{o.GetProperty("OrderId").GetString()}`\n- **Bouquet**: {o.GetProperty("BouquetName").GetString()} — {currency} {o.GetProperty("TotalPrice").GetDecimal()}\n- **From**: {o.GetProperty("CustomerName").GetString()} → **To**: {o.GetProperty("RecipientName").GetString()}\n- **Delivery**: {o.GetProperty("DeliveryDate").GetString()} at {o.GetProperty("DeliveryAddress").GetString()}\n- **Card Note**: \"{o.GetProperty("CardMessage").GetString()}\"";
    }

    private static string FormatClinicSlots(string json, string siteName, string currency, bool isBooking)
    {
        using var doc = JsonDocument.Parse(json);
        var slots = doc.RootElement.GetProperty("slots");
        if (slots.GetArrayLength() == 0)
            return "No open slots matched that filter. Try asking for all open clinic slots!";

        var lines = slots.EnumerateArray().Select(s =>
            $"- **{s.GetProperty("Id").GetString()}**: {s.GetProperty("DoctorName").GetString()} (*{s.GetProperty("Specialty").GetString()}*) — {s.GetProperty("Date").GetString()} at {s.GetProperty("Time").GetString()} ({currency} {s.GetProperty("Fee").GetDecimal()})");

        var hint = isBooking
            ? "\n\nTo book one, reply with the **Slot ID** (e.g., `SLOT-101`), your **Name**, **Phone**, and **Reason for visit**."
            : "\n\nLet me know which **Slot ID** you'd like to book!";

        return $"Available slots at **{siteName}**:\n{string.Join("\n", lines)}{hint}";
    }

    private static string FormatFloristCatalog(string json, string siteName, string currency, bool isOrdering)
    {
        using var doc = JsonDocument.Parse(json);
        var bouquets = doc.RootElement.GetProperty("bouquets");
        if (bouquets.GetArrayLength() == 0)
            return "No bouquets matched that category. Try viewing our full catalog!";

        var lines = bouquets.EnumerateArray().Select(f =>
            $"- **{f.GetProperty("Id").GetString()} — {f.GetProperty("Name").GetString()}** (*{f.GetProperty("Category").GetString()}*): {currency} {f.GetProperty("Price").GetDecimal()} · {f.GetProperty("Stock").GetInt32()} in stock\n  {f.GetProperty("Description").GetString()}");

        var hint = isOrdering
            ? "\n\nTo place an order, tell me which bouquet (e.g. `FLW-201`), **Your Name**, **Recipient Name**, **Delivery Address**, and **Delivery Date** (`YYYY-MM-DD`)."
            : "\n\nWould you like to order one of these bouquets?";

        return $"Fresh bouquets at **{siteName}**:\n{string.Join("\n", lines)}{hint}";
    }

    private static string? ExtractSpecialty(string text)
    {
        var lower = text.ToLowerInvariant();
        if (lower.Contains("dental") || lower.Contains("dentist") || lower.Contains("tooth")) return "Dental";
        if (lower.Contains("derm") || lower.Contains("skin") || lower.Contains("rash")) return "Dermatology";
        if (lower.Contains("general") || lower.Contains("wellness") || lower.Contains("meera")) return "General Medicine";
        return null;
    }

    private static readonly HttpClient GeminiHttp = new() { Timeout = TimeSpan.FromSeconds(45) };

    private async Task<string> CallGeminiWithKernelToolsAsync(
        string apiKey,
        string modelId,
        string systemPrompt,
        ChatHistory history,
        Kernel kernel,
        List<TraceStep> trace)
    {
        var endpoint = $"https://generativelanguage.googleapis.com/v1beta/models/{modelId}:generateContent?key={Uri.EscapeDataString(apiKey)}";

        // Build Gemini function_declarations from Semantic Kernel Plugins
        var fnDeclarations = new JsonArray();
        var fnLookup = new Dictionary<string, (string PluginName, KernelFunction Function)>(StringComparer.OrdinalIgnoreCase);

        foreach (var plugin in kernel.Plugins)
        {
            foreach (var fn in plugin)
            {
                fnLookup[fn.Name] = (plugin.Name, fn);
                var props = new JsonObject();
                var required = new JsonArray();

                foreach (var p in fn.Metadata.Parameters)
                {
                    var jsonType = p.ParameterType == typeof(int) || p.ParameterType == typeof(long)
                        ? "integer"
                        : p.ParameterType == typeof(decimal) || p.ParameterType == typeof(double) || p.ParameterType == typeof(float)
                            ? "number"
                            : p.ParameterType == typeof(bool)
                                ? "boolean"
                                : "string";

                    props[p.Name] = new JsonObject
                    {
                        ["type"] = jsonType,
                        ["description"] = p.Description ?? p.Name
                    };

                    if (p.IsRequired)
                        required.Add(p.Name);
                }

                var paramSchema = new JsonObject
                {
                    ["type"] = "object",
                    ["properties"] = props
                };
                if (required.Count > 0)
                    paramSchema["required"] = required;

                fnDeclarations.Add(new JsonObject
                {
                    ["name"] = fn.Name,
                    ["description"] = fn.Description,
                    ["parameters"] = paramSchema
                });
            }
        }

        var contents = new JsonArray();
        foreach (var msg in history)
        {
            if (string.IsNullOrWhiteSpace(msg.Content)) continue;
            var role = msg.Role == AuthorRole.Assistant ? "model" : "user";
            contents.Add(new JsonObject
            {
                ["role"] = role,
                ["parts"] = new JsonArray { new JsonObject { ["text"] = msg.Content } }
            });
        }

        for (var round = 0; round < 5; round++)
        {
            var payload = new JsonObject
            {
                ["system_instruction"] = new JsonObject
                {
                    ["parts"] = new JsonArray { new JsonObject { ["text"] = systemPrompt } }
                },
                ["contents"] = JsonNode.Parse(contents.ToJsonString()),
                ["tools"] = new JsonArray
                {
                    new JsonObject { ["function_declarations"] = JsonNode.Parse(fnDeclarations.ToJsonString()) }
                },
                ["generationConfig"] = new JsonObject
                {
                    ["temperature"] = 0.2
                }
            };

            using var req = new HttpRequestMessage(HttpMethod.Post, endpoint)
            {
                Content = new StringContent(payload.ToJsonString(), Encoding.UTF8, "application/json")
            };

            using var res = await GeminiHttp.SendAsync(req);
            var body = await res.Content.ReadAsStringAsync();

            if (!res.IsSuccessStatusCode)
            {
                throw new HttpOperationException(res.StatusCode, body, $"Gemini API returned {(int)res.StatusCode}", null);
            }

            using var doc = JsonDocument.Parse(body);
            var candidate = doc.RootElement.GetProperty("candidates")[0];
            var contentEl = candidate.GetProperty("content");
            var partsEl = contentEl.GetProperty("parts");

            var modelPartsNode = JsonNode.Parse(partsEl.GetRawText())!.AsArray();
            var functionCalls = new List<(string Name, JsonElement Args)>();
            var textParts = new List<string>();

            foreach (var part in partsEl.EnumerateArray())
            {
                if (part.TryGetProperty("functionCall", out var fc))
                {
                    var name = fc.GetProperty("name").GetString() ?? "";
                    var args = fc.TryGetProperty("args", out var a) ? a : default;
                    functionCalls.Add((name, args));
                }
                else if (part.TryGetProperty("text", out var txt))
                {
                    var s = txt.GetString();
                    if (!string.IsNullOrWhiteSpace(s)) textParts.Add(s);
                }
            }

            if (functionCalls.Count == 0)
            {
                return textParts.Count > 0 ? string.Join("\n", textParts) : "I couldn't generate a response.";
            }

            // Append model's functionCall message
            contents.Add(new JsonObject
            {
                ["role"] = "model",
                ["parts"] = modelPartsNode
            });

            // Execute each KernelFunction and send functionResponse with role "user"
            var responseParts = new JsonArray();
            foreach (var (fnName, argsEl) in functionCalls)
            {
                var kArgs = new KernelArguments();
                if (argsEl.ValueKind == JsonValueKind.Object)
                {
                    foreach (var prop in argsEl.EnumerateObject())
                    {
                        kArgs[prop.Name] = prop.Value.ValueKind switch
                        {
                            JsonValueKind.Number when prop.Value.TryGetInt32(out var i) => i,
                            JsonValueKind.Number when prop.Value.TryGetDecimal(out var d) => d,
                            JsonValueKind.True => true,
                            JsonValueKind.False => false,
                            JsonValueKind.Null => null,
                            _ => prop.Value.ToString()
                        };
                    }
                }

                string toolOutput;
                if (fnLookup.TryGetValue(fnName, out var entry))
                {
                    toolOutput = await InvokeToolAsync(kernel, entry.PluginName, fnName, kArgs, trace);
                }
                else
                {
                    toolOutput = JsonSerializer.Serialize(new { error = $"Tool {fnName} is not available in this runtime." });
                }

                responseParts.Add(new JsonObject
                {
                    ["functionResponse"] = new JsonObject
                    {
                        ["name"] = fnName,
                        ["response"] = new JsonObject
                        {
                            ["result"] = toolOutput
                        }
                    }
                });
            }

            contents.Add(new JsonObject
            {
                ["role"] = "user",
                ["parts"] = responseParts
            });
        }

        return "I reached the maximum tool steps for this request. Please try rephrasing.";
    }

    private static string? ExtractFlowerCategory(string text)
    {
        var lower = text.ToLowerInvariant();
        if (lower.Contains("romantic") || lower.Contains("anniversary") || lower.Contains("love")) return "Romantic";
        if (lower.Contains("cheerful") || lower.Contains("birthday") || lower.Contains("sunflower")) return "Cheerful";
        if (lower.Contains("celebrat") || lower.Contains("peony")) return "Celebration";
        if (lower.Contains("sympathy") || lower.Contains("corporate") || lower.Contains("orchid")) return "Sympathy";
        return null;
    }
}
