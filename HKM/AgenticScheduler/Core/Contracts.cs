// =====================================================================
//  AgenticScheduler - Contracts.cs (simple, commented version)
// =====================================================================
//
//  This file holds the small "shape" types that the rest of the app
//  passes around. There is almost no logic here, only data.
//
//    Playbook types   -> read from playbooks.json (the list of steps)
//    AgentResult      -> what a worker agent hands back
//    IAgent           -> the rules every worker agent must follow
//    WorkflowContext  -> the memory of ONE booking while it runs
//    ReviewDecision   -> what the reviewer says to do next
//    WorkflowOutcome  -> the final answer sent back to the caller
// =====================================================================

namespace AgenticScheduler.Core;


// =====================================================================
//  1. PLAYBOOKS  (loaded from playbooks.json)
// =====================================================================
// The property names must match the names in playbooks.json exactly,
// because .NET fills these classes in from the file by name.

// The whole file: a list of playbooks.
public sealed class PlaybookOptions
{
    public List<Playbook> Playbooks { get; set; } = new();
}

// One playbook = one kind of job, e.g. "book-appointment".
public sealed class Playbook
{
    public string Name { get; set; } = "";       // id, e.g. "book-appointment"
    public string Trigger { get; set; } = "";    // word to look for in the goal, e.g. "book"
    public List<PlaybookStep> Steps { get; set; } = new();
}

// One step inside a playbook.
public sealed class PlaybookStep
{
    // Which job to do, e.g. "find-doctor". An agent with this capability runs it.
    public string Capability { get; set; } = "";

    // How many EXTRA tries are allowed after the first one fails.
    // 2 means up to 3 tries in total.
    public int MaxRetries { get; set; } = 1;

    // true = this step must be UNDONE if a later step fails (saga pattern).
    public bool Compensatable { get; set; }
}


// =====================================================================
//  2. AGENTS
// =====================================================================

// What an agent hands back after doing its job.
//   Success    - did it work?
//   Outputs    - values for later steps, e.g. doctorId = "D2"
//   Confidence - 0.0 to 1.0, how sure the agent is (1.0 = fully sure)
//   Error      - why it failed (only set when Success is false)
public sealed record AgentResult(
    bool Success,
    IReadOnlyDictionary<string, string> Outputs,
    double Confidence = 1.0,
    string? Error = null)
{
    // Shortcut for a good result.
    public static AgentResult Ok(Dictionary<string, string> outputs, double confidence = 1.0)
    {
        return new AgentResult(true, outputs, confidence);
    }

    // Shortcut for a failed result: no outputs, zero confidence.
    public static AgentResult Fail(string error)
    {
        return new AgentResult(false, new Dictionary<string, string>(), 0, error);
    }
}

// The rules every worker agent follows.
// A worker agent does one job and never calls other agents;
// only the Orchestrator decides who runs next.
public interface IAgent
{
    // A friendly name, shown in the audit log.
    string Name { get; }

    // The jobs this agent can do, e.g. ["find-doctor"].
    IReadOnlyCollection<string> Capabilities { get; }

    // Do the job.
    Task<AgentResult> ExecuteAsync(string capability, WorkflowContext context, CancellationToken cancellationToken);

    // UNDO the job (saga compensation). "result" is what ExecuteAsync returned.
    // By default there is nothing to undo, so agents only write this method
    // when they change something (like SchedulerAgent booking a slot).
    Task CompensateAsync(string capability, AgentResult result, WorkflowContext context, CancellationToken cancellationToken)
    {
        return Task.CompletedTask;
    }
}


// =====================================================================
//  3. WORKFLOW STATE  (the memory of one booking while it runs)
// =====================================================================
public sealed class WorkflowContext
{
    // A new unique id for every booking run.
    public Guid Id { get; } = Guid.NewGuid();

    // What we are trying to do, e.g. "book appointment". Must be set when created.
    public required string Goal { get; init; }

    // Shared memory: the request inputs, every accepted agent output,
    // and hints from the reviewer. Key lookups ignore upper/lower case.
    public Dictionary<string, string> State { get; } = new(StringComparer.OrdinalIgnoreCase);

    // Finished steps that can be undone. A Stack gives back the NEWEST
    // first, which is the right order for undoing things.
    public Stack<CompletedStep> CompletedSteps { get; } = new();

    // How many times each step has been tried, e.g. "notify-patient" -> 2.
    public Dictionary<string, int> Attempts { get; } = new();
}

// One finished, undoable step: which job, which agent did it, and its result.
public sealed record CompletedStep(string Capability, IAgent Agent, AgentResult Result);


// =====================================================================
//  4. REVIEW DECISIONS  (what the Orchestrator does after each step)
// =====================================================================
// ReviewDecision is a "family" of small types. The reviewer returns
// exactly one of them, and the Orchestrator acts on which one it is.
public abstract record ReviewDecision
{
    // Good result: save the outputs and move on to the next step.
    public sealed record Accept() : ReviewDecision;

    // Try the same step again.
    public sealed record RetrySame(string Reason) : ReviewDecision;

    // Jump back to an earlier step, with hints (e.g. "inNetworkOnly" = "true").
    public sealed record GoBackTo(string Capability, Dictionary<string, string> Hints, string Reason) : ReviewDecision;

    // Stop and hand the booking to a human (after undoing finished steps).
    public sealed record Escalate(string Reason) : ReviewDecision;

    // Stop with a failure (after undoing finished steps).
    public sealed record Fail(string Reason) : ReviewDecision;
}


// =====================================================================
//  5. OUTCOME  (what the caller gets back)
// =====================================================================

// How the booking ended. Program.cs turns this into 200 / 202 / 422.
public enum WorkflowStatus
{
    Completed,
    Failed,
    Escalated
}

// One line in the audit log: when, which stage, and what happened.
public sealed record AuditEntry(DateTimeOffset At, string Stage, string Message);

// The final result of one booking run.
public sealed record WorkflowOutcome(
    Guid WorkflowId,
    WorkflowStatus Status,
    string Reason,
    IReadOnlyDictionary<string, string> State,
    IReadOnlyList<AuditEntry> Audit);
