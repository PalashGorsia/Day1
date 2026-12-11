// =====================================================================
//  AgenticScheduler - AuditLog.cs (simple, commented version)
// =====================================================================
//
//  Keeps a history of every step of every workflow, in memory.
//  You can read it with GET /workflows/{id}/audit.
//  Everything is lost when the app restarts; a real app would save it
//  to a database.
// =====================================================================

using System.Collections.Concurrent;
using AgenticScheduler.Core;

namespace AgenticScheduler.Infrastructure;

public sealed class AuditLog
{
    // workflow id -> list of entries for that workflow.
    // ConcurrentDictionary is safe when many requests use it at once.
    private readonly ConcurrentDictionary<Guid, List<AuditEntry>> _entries = new();

    // Add one line to a workflow's history.
    public void Record(Guid workflowId, string stage, string message)
    {
        // Get this workflow's list, or create an empty one the first time.
        List<AuditEntry> list = _entries.GetOrAdd(workflowId, _ => new List<AuditEntry>());

        // A plain List is not thread-safe, so "lock" lets only one
        // thread change it at a time.
        lock (list)
        {
            list.Add(new AuditEntry(DateTimeOffset.UtcNow, stage, message));
        }
    }

    // Get a copy of a workflow's history (empty if the id is unknown).
    // (Renamed from "Get" to "GetEntries" so the name says what you get.)
    public IReadOnlyList<AuditEntry> GetEntries(Guid workflowId)
    {
        if (!_entries.TryGetValue(workflowId, out var list))
        {
            return Array.Empty<AuditEntry>();
        }

        lock (list)
        {
            // Return a COPY, so the caller can't change our list.
            return list.ToList();
        }
    }
}
