# BookIt – AI booking agent (Angular + .NET + Claude)

One chat agent that can **book clinic appointments** and **place florist orders**.

```
Angular chat UI  ──POST /api/chat──►  .NET API  ──Messages API + tools──►  Claude (claude-opus-5-5)
 (booking-ui)                         (BookingAgent.Api)
                                          │ runs the tools Claude asks for
                                          ├─ ClinicService   (clinicians, slots, appointments)
                                          └─ FloristService  (catalog, orders)
```

## How the agent works
`Agent/BookingAgentService.cs` runs the loop:
1. Sends the conversation, the system prompt and the tool definitions to Claude.
2. If Claude asks for tools (`stop_reason = tool_use`), the API runs them through `Agent/AgentTools.cs` and sends the results back.
3. Repeats until Claude replies to the user (at most 10 tool rounds per message).

Tools:

| Clinic | Florist |
|---|---|
| `search_clinicians` | `list_flower_products` |
| `get_available_slots` | `place_flower_order` ✱ |
| `book_appointment` ✱ | `get_flower_order` |
| `cancel_appointment` ✱ | |

✱ These tools change data. They run only with `user_confirmed = true`. The prompt tells Claude to set it only after the user confirms a summary.

## Run it

1. Choose the model in `appsettings.json` → `"Llm": { "Provider": "Gemini" }` (default) or `"Claude"`.
   Add its key, never in appsettings.json:
   - Visual Studio: right-click **BookingAgent.Api** → **Manage User Secrets**, then paste
     `{ "Gemini": { "ApiKey": "<your key>" } }` (or `"Anthropic": { "ApiKey": ... }` for Claude).
   - Or set the `GEMINI_API_KEY` / `ANTHROPIC_API_KEY` environment variable.
2. Start the API (http://localhost:5101):
   ```powershell
   dotnet run --project BookingAgent.Api --launch-profile http
   ```
3. Start the UI (http://localhost:4200):
   ```powershell
   cd booking-ui; npx ng serve
   ```

Try: *"Book a dermatologist for tomorrow at 3pm and send sunflowers to 12 Park Lane on Friday."*

## Before production
- Replace the in-memory `ClinicService` / `FloristService` with your real databases or APIs. Keep the method signatures so the tools stay the same.
- Store chat sessions in Redis or SQL instead of memory. Add authentication, and take the patient or customer identity from the logged-in user.
- Change the model or CORS origins in `appsettings.json`.
