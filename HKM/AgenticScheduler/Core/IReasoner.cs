// =====================================================================
//  AgenticScheduler - IReasoner.cs (simple, commented version)
// =====================================================================
//
//  The "brain" of the Orchestrator. It answers two questions:
//    1. Which playbook fits this goal?
//    2. After each step: is this result good, and what should happen next?
//
//  Today the app uses RuleBasedReasoner (simple if-rules, no internet,
//  no API key). Because the Orchestrator only knows this interface,
//  you can later write an AI (LLM) version and register it in
//  Program.cs instead, without touching the Orchestrator or the agents.
// =====================================================================

namespace AgenticScheduler.Core;

public interface IReasoner
{
    // Returns the Name of the playbook to use, or "" if none fits.
    Task<string> SelectPlaybookAsync(string goal, IReadOnlyList<Playbook> playbooks, CancellationToken cancellationToken);

    // Looks at one step's result and decides what to do next.
    Task<ReviewDecision> ReviewAsync(PlaybookStep step, AgentResult result, WorkflowContext context, CancellationToken cancellationToken);
}
