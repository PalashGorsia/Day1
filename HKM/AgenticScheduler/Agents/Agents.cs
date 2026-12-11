// =====================================================================
//  AgenticScheduler - Agents.cs (simple, commented version)
// =====================================================================
//
//  WHAT IS AN AGENT HERE?
//  ----------------------
//  An agent is a small class that does ONE job. The job has a name,
//  called a "capability". The Orchestrator reads the steps from
//  playbooks.json and, for each step, calls the agent that has that
//  capability.
//
//    Capability        Agent               Job
//    ---------------   -----------------   ---------------------------------
//    find-doctor       RosterAgent         find a doctor with a free slot
//    check-coverage    EligibilityAgent    does the insurance plan cover it?
//    book-slot         SchedulerAgent      reserve the slot (can be UNDONE)
//    notify-patient    NotificationAgent   tell the patient
//
//  HOW AGENTS SHARE DATA
//  ---------------------
//  NAMING (Microsoft .NET guidelines)
//  ----------------------------------
//    PascalCase   classes, methods, properties    RosterAgent, ExecuteAsync, Name
//    camelCase    local variables, parameters     specialty, context, cancellationToken
//    _camelCase   private fields                  _directory, _slots
//    I prefix     interfaces                      IAgent
//    Async suffix methods that return a Task     ExecuteAsync, CompensateAsync
//  No abbreviations: "context", not "ctx"; "cancellationToken", not "ct".
//
//  Every workflow has one shared dictionary: context.State (name -> value).
//  It starts with the request inputs (patientId, specialty, plan, ...).
//  When the Orchestrator ACCEPTS an agent's result, it copies the
//  agent's outputs into context.State, so the next agent can read them.
//  Example: RosterAgent outputs "doctorId" and "slot",
//           SchedulerAgent then reads them to make the booking.
//
//  WHAT AN AGENT RETURNS
//  ---------------------
//    AgentResult.Ok(outputs)   -> it worked, here are my outputs
//    AgentResult.Fail(reason)  -> it did not work, here is why
//  The Orchestrator then decides what to do next (accept, retry,
//  go back to an earlier step, or give up and undo).
// =====================================================================

using AgenticScheduler.Core;            // IAgent, AgentResult, WorkflowContext
using AgenticScheduler.Infrastructure;  // DoctorDirectory, SlotStore

namespace AgenticScheduler.Agents;


// =====================================================================
//  1. RosterAgent  -  "find-doctor"
// =====================================================================
// Finds the first doctor of the right specialty who still has a free slot.
//
// It also follows tips ("hints") from the reviewer, which arrive in context.State:
//   inNetworkOnly   = "true"      -> skip doctors outside the insurance network
//   excludedDoctors = "D1,D2"     -> skip these doctor ids
// These hints are how the "loop-back" works: if coverage fails, the
// reviewer sends the workflow back here with inNetworkOnly = "true".
public sealed class RosterAgent : IAgent
{
    private readonly DoctorDirectory _directory;  // list of all doctors
    private readonly SlotStore _slots;            // which slots are taken

    // ASP.NET passes these in for us (they are registered in Program.cs).
    public RosterAgent(DoctorDirectory directory, SlotStore slots)
    {
        _directory = directory;
        _slots = slots;
    }

    // Renamed from "HKMAgent" so it matches the class name, like the other agents.
    public string Name => "RosterAgent";
    public IReadOnlyCollection<string> Capabilities { get; } = ["find-doctor"];

    public Task<AgentResult> ExecuteAsync(string capability, WorkflowContext context, CancellationToken cancellationToken)
    {
        // ---- 1. Read the inputs (use a safe default if one is missing) ----
        string specialty = context.State.GetValueOrDefault("specialty") ?? "";
        bool inNetworkOnly = context.State.GetValueOrDefault("inNetworkOnly") == "true";

        // "D1, D2" -> a set { "D1", "D2" } so we can check it quickly.
        string excludedText = context.State.GetValueOrDefault("excludedDoctors") ?? "";
        HashSet<string> excluded = excludedText
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .ToHashSet();

        // ---- 2. Go through the doctors, in order, and take the first match ----
        foreach (var doctor in _directory.Doctors)
        {
            // Wrong specialty? Skip. (Upper/lower case doesn't matter.)
            if (!doctor.Specialty.Equals(specialty, StringComparison.OrdinalIgnoreCase))
                continue;

            // The reviewer told us not to use this doctor? Skip.
            if (excluded.Contains(doctor.Id))
                continue;

            // We need an in-network doctor and this one isn't? Skip.
            if (inNetworkOnly && !doctor.InNetwork)
                continue;

            // Look for the doctor's first slot that is still free.
            foreach (var slot in doctor.Slots)
            {
                string slotKey = SlotStore.CreateKey(doctor.Id, slot);

                if (_slots.IsFree(slotKey))
                {
                    // Found one! Send back the doctor and the slot.
                    var outputs = new Dictionary<string, string>
                    {
                        ["doctorId"] = doctor.Id,
                        ["doctorName"] = doctor.Name,
                        ["slot"] = slot
                    };

                    // confidence 0.95 = "I'm quite sure about this result".
                    return Task.FromResult(AgentResult.Ok(outputs, confidence: 0.95));
                }
            }
        }

        // ---- 3. Nobody matched ----
        return Task.FromResult(AgentResult.Fail($"No available {specialty} doctor"));
    }
}


// =====================================================================
//  2. EligibilityAgent  -  "check-coverage"
// =====================================================================
// Checks if the patient's insurance plan pays for the chosen doctor.
// Rule:
//   - "premium" plan  -> covers every doctor
//   - any other plan  -> covers in-network doctors only
//
// Note: it returns Ok in BOTH cases, with covered = "true" or "false".
// It is the reviewer (IReasoner) that sees covered = "false" and sends
// the workflow back to find-doctor with the in-network hint.
public sealed class EligibilityAgent : IAgent
{
    private readonly DoctorDirectory _directory;

    public EligibilityAgent(DoctorDirectory directory)
    {
        _directory = directory;
    }

    public string Name => "EligibilityAgent";
    public IReadOnlyCollection<string> Capabilities { get; } = ["check-coverage"];

    public Task<AgentResult> ExecuteAsync(string capability, WorkflowContext context, CancellationToken cancellationToken)
    {
        // Look up the doctor that RosterAgent picked.
        string doctorId = context.State.GetValueOrDefault("doctorId") ?? "";
        var doctor = _directory.Find(doctorId);

        if (doctor is null)
            return Task.FromResult(AgentResult.Fail("Unknown doctor"));

        // No plan given? Treat it as "basic".
        string plan = context.State.GetValueOrDefault("plan") ?? "basic";

        bool isPremium = plan.Equals("premium", StringComparison.OrdinalIgnoreCase);
        bool covered = isPremium || doctor.InNetwork;

        var outputs = new Dictionary<string, string>
        {
            ["covered"] = covered ? "true" : "false"
        };
        return Task.FromResult(AgentResult.Ok(outputs));
    }
}


// =====================================================================
//  3. SchedulerAgent  -  "book-slot"   (this step CAN be undone)
// =====================================================================
// Reserves the slot that RosterAgent found.
//
// Two important ideas:
//   * NO DOUBLE BOOKING: the workflow id is used as the owner of the
//     reservation. If this step is retried, the store sees the same owner
//     and does not book a second time. (This is called "idempotent".)
//   * UNDO (saga): if a LATER step fails, for example the patient can't
//     be notified, the Orchestrator calls CompensateAsync, which frees
//     the slot again. playbooks.json marks this step "Compensatable": true.
public sealed class SchedulerAgent : IAgent
{
    private readonly SlotStore _slots;

    public SchedulerAgent(SlotStore slots)
    {
        _slots = slots;
    }

    public string Name => "SchedulerAgent";
    public IReadOnlyCollection<string> Capabilities { get; } = ["book-slot"];

    public Task<AgentResult> ExecuteAsync(string capability, WorkflowContext context, CancellationToken cancellationToken)
    {
        string doctorId = context.State["doctorId"];
        string slot = context.State["slot"];
        string slotKey = SlotStore.CreateKey(doctorId, slot);   // one key per doctor + slot
        string owner = context.Id.ToString();                  // this workflow's id

        // Try to reserve it. This fails if someone else took it first.
        if (!_slots.TryReserve(slotKey, owner))
            return Task.FromResult(AgentResult.Fail($"Slot {slot} was just taken"));

        var outputs = new Dictionary<string, string>
        {
            ["bookingId"] = $"BK-{owner[..8]}",   // first 8 characters of the workflow id
            ["slotKey"] = slotKey                  // saved so the undo knows what to free
        };
        return Task.FromResult(AgentResult.Ok(outputs));
    }

    // UNDO: free the slot this step booked.
    // "result" is what ExecuteAsync returned earlier, so we read the slot key from it.
    public Task CompensateAsync(string capability, AgentResult result, WorkflowContext context, CancellationToken cancellationToken)
    {
        if (result.Outputs.TryGetValue("slotKey", out var slotKey))
        {
            _slots.Release(slotKey, context.Id.ToString());
        }
        return Task.CompletedTask;
    }
}


// =====================================================================
//  4. NotificationAgent  -  "notify-patient"
// =====================================================================
// Tells the patient about the booking. In this demo it only builds the
// message text; a real app would send an SMS or email here.
//
// For testing, the request can set "simulateNotifyFailure": true.
// Then this step always fails, so you can watch the Orchestrator retry
// it (MaxRetries = 2, so 3 tries in total) and then UNDO the booking.
//
// It has no CompensateAsync: a sent message can't be "unsent", so it
// uses the default from IAgent.
public sealed class NotificationAgent : IAgent
{
    public string Name => "NotificationAgent";
    public IReadOnlyCollection<string> Capabilities { get; } = ["notify-patient"];

    public Task<AgentResult> ExecuteAsync(string capability, WorkflowContext context, CancellationToken cancellationToken)
    {
        // Test switch: pretend the SMS service is down.
        if (context.State.GetValueOrDefault("simulateNotifyFailure") == "true")
            return Task.FromResult(AgentResult.Fail("SMS gateway unavailable"));

        string doctorName = context.State["doctorName"];
        string slot = context.State["slot"];
        string bookingId = context.State["bookingId"];

        string message = $"Confirmed: {doctorName} on {slot} (booking {bookingId})";

        var outputs = new Dictionary<string, string>
        {
            ["notified"] = "true",
            ["message"] = message
        };
        return Task.FromResult(AgentResult.Ok(outputs));
    }
}
