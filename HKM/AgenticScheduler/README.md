# AgenticScheduler: an AI delegation loop with the saga pattern in .NET 8

A minimal Web API showing an **orchestrator agent** that delegates to **worker agents**,
reviews every result, loops back when needed, escalates to a human, and **compensates**
(saga-style) when a later step fails.

## Run

```bash
dotnet run
# then send the requests in requests.http (VS / VS Code REST Client / Rider)
```

## Structure

| Folder / file | Role |
|---|---|
| `Core/Orchestrator.cs` | The delegation loop: Plan → Delegate → Execute → Review → Decide, plus saga compensation |
| `Core/IReasoner.cs` | The "brain" that picks a playbook and reviews results. `RuleBasedReasoner` runs offline |
| `Core/Contracts.cs` | `IAgent`, `AgentResult`, `WorkflowContext`, `ReviewDecision`, playbook models |
| `Agents/Agents.cs` | Roster, Eligibility, Scheduler (compensatable), Notification agents |
| `Infrastructure/` | Audit log, doctor directory, idempotent slot store (in-memory) |
| `playbooks.json` | Playbooks as config: steps, retries, which steps are compensatable |

## The loop's decisions

| Decision | What happens |
|---|---|
| `Accept` | Merge outputs into shared state, move to the next step |
| `RetrySame` | Run the same step again (up to `MaxRetries`) |
| `GoBackTo` | Loop back to an earlier step with hints (e.g. "in-network only") |
| `Escalate` | Compensate, then hand to a human (HTTP 202) |
| `Fail` | Compensate completed saga steps in reverse, then stop (HTTP 422) |

Safety rails: max loop iterations, retry limits, confidence threshold (0.6),
idempotent booking (the workflow id is the idempotency key), and a full audit trail.

## Demo scenarios (requests.http)

1. **Loop-back:** basic plan, out-of-network doctor found first → not covered → loops back → books an in-network doctor.
2. **Saga compensation:** the notification keeps failing → the workflow fails → the booking is released.
3. **No availability:** the step fails after a retry; nothing to undo.

## Next steps toward production

- **LLM reasoner:** implement `IReasoner` with Azure OpenAI / Semantic Kernel. Have the model return a
  structured `ReviewDecision` (JSON schema), and keep hard rules (limits, confidence, compliance) in code.
- **Durable state:** persist `WorkflowContext` and the audit log (SQL Server / Cosmos DB), or host the loop in
  Durable Functions / Dapr Workflow so a workflow survives restarts.
- **Real agents:** put each worker agent behind its own service/API with least-privilege access.
- **Event bus:** publish `SlotBooked` / `SlotReleased` to Azure Service Bus for side effects (waitlist, billing).
- **Human-in-the-loop:** escalated workflows go to a staff queue; resume the loop after approval.
