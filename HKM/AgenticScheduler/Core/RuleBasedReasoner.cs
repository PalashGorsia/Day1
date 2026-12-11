// =====================================================================
//  AgenticScheduler - RuleBasedReasoner.cs (simple, commented version)
// =====================================================================
//
//  A reasoner that follows fixed rules, so the demo always behaves
//  the same way and needs no AI service.
//
//  Review rules, checked in this order:
//    1. The step failed       -> try again while retries are left, else Fail
//    2. Agent isn't sure      -> Escalate to a human (confidence below 0.6)
//    3. Doctor isn't covered  -> GoBackTo "find-doctor" for an in-network doctor
//    4. Otherwise             -> Accept
//
//  (In the original code this class was in IReasoner.cs. It now has its
//   own file, following the .NET "one type per file" convention.)
// =====================================================================

namespace AgenticScheduler.Core;

public sealed class RuleBasedReasoner : IReasoner
{
    // Results with a confidence lower than this go to a human.
    private const double MinConfidence = 0.6;

    // Pick the first playbook whose Trigger word appears in the goal.
    // Example: goal "book appointment" contains trigger "book".
    public Task<string> SelectPlaybookAsync(string goal, IReadOnlyList<Playbook> playbooks, CancellationToken cancellationToken)
    {
        foreach (var playbook in playbooks)
        {
            bool hasTrigger = !string.IsNullOrWhiteSpace(playbook.Trigger);

            if (hasTrigger && goal.Contains(playbook.Trigger, StringComparison.OrdinalIgnoreCase))
            {
                return Task.FromResult(playbook.Name);
            }
        }

        return Task.FromResult("");   // nothing matched
    }

    public Task<ReviewDecision> ReviewAsync(PlaybookStep step, AgentResult result, WorkflowContext context, CancellationToken cancellationToken)
    {
        // ---- Rule 1: the step failed ----
        if (!result.Success)
        {
            // How many times has this step run so far (including this try)?
            int attempts = context.Attempts.GetValueOrDefault(step.Capability);

            // Example: MaxRetries = 2 allows tries 1, 2 and 3.
            //          After try 1 (1 <= 2) and try 2 (2 <= 2) we retry.
            //          After try 3 (3 > 2) we give up.
            if (attempts <= step.MaxRetries)
            {
                return Decide(new ReviewDecision.RetrySame(result.Error ?? "Step failed"));
            }

            // Giving up. The Orchestrator will undo finished steps.
            return Decide(new ReviewDecision.Fail(
                $"{step.Capability} failed after {attempts} attempt(s): {result.Error}"));
        }

        // ---- Rule 2: the agent is not sure enough ----
        if (result.Confidence < MinConfidence)
        {
            return Decide(new ReviewDecision.Escalate(
                $"{step.Capability} confidence {result.Confidence:0.00} is below {MinConfidence:0.00}"));
        }

        // ---- Rule 3: the insurance plan does not cover this doctor ----
        bool isCoverageStep = step.Capability == "check-coverage";
        bool notCovered = result.Outputs.TryGetValue("covered", out var covered) && covered == "false";

        if (isCoverageStep && notCovered)
        {
            string doctorId = context.State.GetValueOrDefault("doctorId") ?? "";

            // Add this doctor to the "don't pick again" list.
            // The list is stored as text: "D1" or "D1,D3".
            string? alreadyExcluded = context.State.GetValueOrDefault("excludedDoctors");
            string excludedDoctors = string.IsNullOrEmpty(alreadyExcluded)
                ? doctorId
                : $"{alreadyExcluded},{doctorId}";

            // These hints go into context.State, where RosterAgent reads them.
            var hints = new Dictionary<string, string>
            {
                ["inNetworkOnly"] = "true",
                ["excludedDoctors"] = excludedDoctors
            };

            return Decide(new ReviewDecision.GoBackTo(
                "find-doctor",
                hints,
                $"Doctor {doctorId} is not covered by the patient's plan; finding an in-network doctor"));
        }

        // ---- Rule 4: all good ----
        return Decide(new ReviewDecision.Accept());
    }

    // Small helper: wraps a decision in a finished Task, because the
    // interface methods are async (an AI version would really wait).
    private static Task<ReviewDecision> Decide(ReviewDecision decision)
    {
        return Task.FromResult(decision);
    }
}
