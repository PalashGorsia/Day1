// =====================================================================
//  AgenticScheduler - Orchestrator.cs (simple, commented version)
// =====================================================================
//
//  The Orchestrator is the "boss". It never does the real work itself.
//  It runs a loop over the playbook steps:
//
//     PLAN      pick a playbook for the goal (asks the reasoner)
//     DELEGATE  find the agent for the current step
//     EXECUTE   let that agent do the step
//     REVIEW    ask the reasoner if the result is good
//     DECIDE    accept / retry / go back / escalate / fail
//
//  SAFETY RULES
//    * The loop runs at most 12 times, so it can never run forever.
//    * If the booking fails or goes to a human, finished steps that can
//      be undone are undone, newest first (the SAGA pattern).
//    * Every step is written to the audit log.
// =====================================================================

using AgenticScheduler.Infrastructure;
using Microsoft.Extensions.Options;

namespace AgenticScheduler.Core;

public sealed class Orchestrator
{
    // Stop condition: never run more than this many loop turns.
    private const int MaxIterations = 12;

    private readonly IReadOnlyList<IAgent> _agents;          // all worker agents
    private readonly IReasoner _reasoner;                    // the "brain"
    private readonly IOptions<PlaybookOptions> _options;     // playbooks.json
    private readonly AuditLog _auditLog;                     // step-by-step history

    // ASP.NET passes all of these in (see Program.cs).
    // "IEnumerable<IAgent>" gives us EVERY class registered as IAgent.
    public Orchestrator(
        IEnumerable<IAgent> agents,
        IReasoner reasoner,
        IOptions<PlaybookOptions> options,
        AuditLog auditLog)
    {
        _agents = agents.ToList();
        _reasoner = reasoner;
        _options = options;
        _auditLog = auditLog;
    }

    // Runs one whole workflow, e.g. goal = "book appointment".
    public async Task<WorkflowOutcome> RunAsync(string goal, IDictionary<string, string> inputs, CancellationToken cancellationToken)
    {
        // Create the memory for this run and copy the inputs into it.
        var context = new WorkflowContext { Goal = goal };
        foreach (var (key, value) in inputs)
        {
            context.State[key] = value;
        }

        // =============================================================
        //  PLAN: choose a playbook
        // =============================================================
        // (Read Value each time: playbooks.json can change while the app runs.)
        var playbooks = _options.Value.Playbooks;
        string playbookName = await _reasoner.SelectPlaybookAsync(goal, playbooks, cancellationToken);
        Playbook? playbook = playbooks.FirstOrDefault(p => p.Name == playbookName);

        if (playbook is null)
        {
            _auditLog.Record(context.Id, "plan", $"No playbook matches goal '{goal}'");
            return Finish(context, WorkflowStatus.Escalated, "No matching playbook; needs a human");
        }

        _auditLog.Record(context.Id, "plan", $"Goal '{goal}' → playbook '{playbook.Name}' ({playbook.Steps.Count} steps)");

        // =============================================================
        //  THE LOOP: one turn per step attempt
        // =============================================================
        int stepIndex = 0;    // which step we are on (0 = first)
        int iterations = 0;   // how many loop turns so far

        while (stepIndex < playbook.Steps.Count)
        {
            // Stop if the caller gave up (e.g. closed the connection).
            cancellationToken.ThrowIfCancellationRequested();

            // Safety: too many turns means something keeps going wrong.
            iterations++;
            if (iterations > MaxIterations)
            {
                await CompensateAsync(context, cancellationToken);
                return Finish(context, WorkflowStatus.Escalated, $"Loop limit of {MaxIterations} reached");
            }

            // ---------------------------------------------------------
            //  DELEGATE: find the agent and count this attempt
            // ---------------------------------------------------------
            PlaybookStep step = playbook.Steps[stepIndex];
            IAgent agent = FindAgent(step.Capability);

            int attempt = context.Attempts.GetValueOrDefault(step.Capability) + 1;
            context.Attempts[step.Capability] = attempt;

            _auditLog.Record(context.Id, "delegate", $"{step.Capability} → {agent.Name} (attempt {attempt})");

            // ---------------------------------------------------------
            //  EXECUTE: let the agent do the step
            // ---------------------------------------------------------
            AgentResult result;
            try
            {
                result = await agent.ExecuteAsync(step.Capability, context, cancellationToken);
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                // If the agent crashes, treat it as a normal failed result,
                // so the reviewer can still decide to retry.
                // (A cancellation is NOT caught: it should stop everything.)
                result = AgentResult.Fail(exception.Message);
            }

            if (result.Success)
            {
                _auditLog.Record(context.Id, "result",
                    $"{agent.Name}: {DescribeOutputs(result.Outputs)} (confidence {result.Confidence:0.00})");
            }
            else
            {
                _auditLog.Record(context.Id, "result", $"{agent.Name} failed: {result.Error}");
            }

            // ---------------------------------------------------------
            //  REVIEW + DECIDE
            // ---------------------------------------------------------
            ReviewDecision decision = await _reasoner.ReviewAsync(step, result, context, cancellationToken);

            // "switch" with types: run the case that matches the kind of decision.
            switch (decision)
            {
                case ReviewDecision.Accept:
                    // Save the outputs so later steps can read them.
                    foreach (var (key, value) in result.Outputs)
                    {
                        context.State[key] = value;
                    }

                    // Remember undoable steps, in case we must undo later.
                    if (step.Compensatable)
                    {
                        context.CompletedSteps.Push(new CompletedStep(step.Capability, agent, result));
                    }

                    _auditLog.Record(context.Id, "accept", step.Capability);
                    stepIndex++;   // move to the next step
                    break;

                case ReviewDecision.RetrySame retry:
                    // stepIndex stays the same, so the next turn runs this step again.
                    _auditLog.Record(context.Id, "retry", $"{step.Capability}: {retry.Reason}");
                    break;

                case ReviewDecision.GoBackTo goBack:
                    // Save the hints (e.g. inNetworkOnly) for the earlier step to read.
                    foreach (var (key, value) in goBack.Hints)
                    {
                        context.State[key] = value;
                    }

                    // Find the position of the step to jump back to.
                    int targetIndex = playbook.Steps.FindIndex(s => s.Capability == goBack.Capability);
                    if (targetIndex < 0)
                    {
                        await CompensateAsync(context, cancellationToken);
                        return Finish(context, WorkflowStatus.Failed, $"Reviewer asked for unknown step '{goBack.Capability}'");
                    }

                    _auditLog.Record(context.Id, "loop-back", $"→ {goBack.Capability}: {goBack.Reason}");
                    stepIndex = targetIndex;
                    break;

                case ReviewDecision.Escalate escalate:
                    // A human must decide: undo what we did, then stop.
                    _auditLog.Record(context.Id, "escalate", escalate.Reason);
                    await CompensateAsync(context, cancellationToken);
                    return Finish(context, WorkflowStatus.Escalated, escalate.Reason);

                case ReviewDecision.Fail fail:
                    // Give up: undo what we did, then stop.
                    _auditLog.Record(context.Id, "fail", fail.Reason);
                    await CompensateAsync(context, cancellationToken);
                    return Finish(context, WorkflowStatus.Failed, fail.Reason);
            }
        }

        // We got past the last step: success!
        _auditLog.Record(context.Id, "done", "Goal met");
        return Finish(context, WorkflowStatus.Completed, "Goal met");
    }

    // SAGA UNDO: undo every finished undoable step, newest first.
    // Example: if the slot was booked and then notifying failed,
    // this asks SchedulerAgent to release the slot.
    private async Task CompensateAsync(WorkflowContext context, CancellationToken cancellationToken)
    {
        while (context.CompletedSteps.TryPop(out var completedStep))
        {
            try
            {
                await completedStep.Agent.CompensateAsync(completedStep.Capability, completedStep.Result, context, cancellationToken);
                _auditLog.Record(context.Id, "compensate", $"Undid {completedStep.Capability} via {completedStep.Agent.Name}");
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                // A failed undo must never be silent: flag it for a human.
                _auditLog.Record(context.Id, "compensate-failed", $"{completedStep.Capability}: {exception.Message}; needs manual action");
            }
        }
    }

    // Returns the first agent that can do this capability.
    private IAgent FindAgent(string capability)
    {
        foreach (var agent in _agents)
        {
            if (agent.Capabilities.Contains(capability))
            {
                return agent;
            }
        }

        // No agent for this step means the app is set up wrong.
        throw new InvalidOperationException($"No agent registered for capability '{capability}'");
    }

    // Builds the final answer: id, status, reason, a copy of the state, and the audit log.
    private WorkflowOutcome Finish(WorkflowContext context, WorkflowStatus status, string reason)
    {
        var stateCopy = new Dictionary<string, string>(context.State);
        return new WorkflowOutcome(context.Id, status, reason, stateCopy, _auditLog.GetEntries(context.Id));
    }

    // Turns outputs into readable text, e.g. "doctorId=D2, slot=Wed 14:00".
    private static string DescribeOutputs(IReadOnlyDictionary<string, string> outputs)
    {
        if (outputs.Count == 0)
        {
            return "(no outputs)";
        }

        var parts = new List<string>();
        foreach (var (key, value) in outputs)
        {
            parts.Add($"{key}={value}");
        }
        return string.Join(", ", parts);
    }
}
