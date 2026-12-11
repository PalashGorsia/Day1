// =====================================================================
//  AgenticScheduler - Program.cs (simple, commented version)
// =====================================================================
//
//  WHAT THIS APP DOES
//  ------------------
//  It is a small web API that books a doctor's appointment for a patient.
//  The work is split between several small "agents" (helpers). Each agent
//  does ONE job. A boss agent, the "Orchestrator", tells them what to do
//  and in which order.
//
//  THE FLOW OF ONE BOOKING (the steps come from playbooks.json)
//  ------------------------------------------------------------
//    1. find-doctor      -> RosterAgent        finds a doctor for the specialty
//    2. check-coverage   -> EligibilityAgent   checks the patient's insurance plan
//    3. book-slot        -> SchedulerAgent     reserves a time slot
//    4. notify-patient   -> NotificationAgent  tells the patient
//
//  If a step fails, it is retried a few times. If it still fails, the
//  Orchestrator UNDOES earlier steps that can be undone (for example it
//  releases the booked slot). This "do, and undo on failure" idea is
//  called the SAGA pattern.
//
//  This file only WIRES things together and defines the web endpoints.
//  The real work happens in the other files in this folder:
//    Agents.cs                   the four worker agents
//    Orchestrator.cs             the loop that runs the steps
//    IReasoner.cs, RuleBasedReasoner.cs   the "brain" that reviews results
//    Contracts.cs                the shared data types
//    AuditLog.cs, ClinicData.cs  in-memory storage and sample doctors
// =====================================================================

using System.Text.Json.Serialization;
using AgenticScheduler.Agents;          // RosterAgent, EligibilityAgent, ...
using AgenticScheduler.Core;            // Orchestrator, IAgent, IReasoner, ...
using AgenticScheduler.Infrastructure;  // AuditLog, DoctorDirectory, SlotStore

var builder = WebApplication.CreateBuilder(args);


// ---------------------------------------------------------------------
// STEP 1: Load the playbooks (the list of steps for each workflow)
// ---------------------------------------------------------------------
// The steps are kept in a JSON file instead of in code, so you can change
// them without rebuilding the app. "reloadOnChange: true" means edits to
// the file are picked up while the app is running.
builder.Configuration.AddJsonFile("playbooks.json", optional: false, reloadOnChange: true);
builder.Services.Configure<PlaybookOptions>(builder.Configuration);


// ---------------------------------------------------------------------
// STEP 2: JSON settings
// ---------------------------------------------------------------------
// Write enums as text ("Completed") instead of numbers (0) in responses,
// so they are easy to read.
builder.Services.ConfigureHttpJsonOptions(options =>
{
    options.SerializerOptions.Converters.Add(new JsonStringEnumConverter());
});


// ---------------------------------------------------------------------
// STEP 3: Register the services the app needs
// ---------------------------------------------------------------------
// "AddSingleton" means: create ONE shared copy and reuse it everywhere.
// ASP.NET will then hand these objects to whoever asks for them
// (this is called Dependency Injection).

// 3a. Storage helpers (simple in-memory data)
builder.Services.AddSingleton<AuditLog>();         // remembers every step of every workflow
builder.Services.AddSingleton<DoctorDirectory>();  // the list of doctors
builder.Services.AddSingleton<SlotStore>();        // which time slots are free or booked

// 3b. The "brain" that decides what to do next.
//     Today it follows simple rules. Later you could swap in an AI (LLM)
//     version by registering a different class that implements IReasoner.
builder.Services.AddSingleton<IReasoner, RuleBasedReasoner>();

// 3c. The worker agents. Each one does exactly one job.
//     They are all registered as IAgent, so the Orchestrator can get
//     the whole list and pick the right agent for each step.
builder.Services.AddSingleton<IAgent, RosterAgent>();        // find-doctor
builder.Services.AddSingleton<IAgent, EligibilityAgent>();   // check-coverage
builder.Services.AddSingleton<IAgent, SchedulerAgent>();     // book-slot
builder.Services.AddSingleton<IAgent, NotificationAgent>();  // notify-patient

// 3d. The boss agent that runs the playbook step by step.
builder.Services.AddSingleton<Orchestrator>();

// 3e. Swagger: a web page that lets you try the API in the browser.
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();


// ---------------------------------------------------------------------
// STEP 4: Build the app and turn on Swagger
// ---------------------------------------------------------------------
var app = builder.Build();

app.UseSwagger();
app.UseSwaggerUI();

// Opening the site root ("/") takes you straight to the Swagger page.
app.MapGet("/", () => Results.Redirect("/swagger"));


// ---------------------------------------------------------------------
// STEP 5: Endpoint - book an appointment
// ---------------------------------------------------------------------
// POST /appointments
// Body example: { "patientId": "P-1001", "specialty": "cardiology", "plan": "basic" }
app.MapPost("/appointments", BookAppointment);


// ---------------------------------------------------------------------
// STEP 6: Endpoint - see what happened in a workflow
// ---------------------------------------------------------------------
// GET /workflows/{id}/audit
// Returns every step that was recorded for that workflow, or 404 if none.
app.MapGet("/workflows/{id:guid}/audit", GetAuditTrail);


// ---------------------------------------------------------------------
// STEP 7: Start the web server
// ---------------------------------------------------------------------
app.Run();


// =====================================================================
//  Endpoint handlers (the code that runs for each request)
// =====================================================================

// Handles POST /appointments.
// ASP.NET fills in the parameters for us:
//   request           -> read from the JSON body
//   orchestrator      -> taken from the services registered in Step 3
//   cancellationToken -> cancelled if the caller disconnects
static async Task<IResult> BookAppointment(
    BookingRequest request,
    Orchestrator orchestrator,
    CancellationToken cancellationToken)
{
    // 1. Put the request data into a simple name -> value list,
    //    because the agents read their inputs by name.
    var inputs = new Dictionary<string, string>();
    inputs["patientId"] = request.PatientId;
    inputs["specialty"] = request.Specialty;
    inputs["plan"] = request.Plan;
    inputs["simulateNotifyFailure"] = request.SimulateNotifyFailure ? "true" : "false";

    // 2. Ask the Orchestrator to run the "book appointment" workflow.
    //    It finds the matching playbook and runs every step.
    var outcome = await orchestrator.RunAsync("book appointment", inputs, cancellationToken);

    // 3. Turn the result into the right HTTP response.
    if (outcome.Status == WorkflowStatus.Completed)
    {
        return Results.Ok(outcome);                    // 200: booked
    }

    if (outcome.Status == WorkflowStatus.Escalated)
    {
        return Results.Accepted(value: outcome);       // 202: a human must look at it
    }

    return Results.UnprocessableEntity(outcome);       // 422: it failed (and was undone)
}

// Handles GET /workflows/{id}/audit.
static IResult GetAuditTrail(Guid id, AuditLog auditLog)
{
    // GetEntries never returns null: for an unknown id it returns an empty list.
    var entries = auditLog.GetEntries(id);

    // Nothing recorded for this id -> 404 Not Found.
    if (entries.Count == 0)
    {
        return Results.NotFound();
    }

    return Results.Ok(entries);                        // 200 with the list of steps
}


// =====================================================================
//  Data sent by the caller to POST /appointments
// =====================================================================
// A "record" is a short way to write a class that just holds data.
//   PatientId             - who the appointment is for, e.g. "P-1001"
//   Specialty             - kind of doctor, e.g. "cardiology"
//   Plan                  - insurance plan, e.g. "basic" or "premium"
//   SimulateNotifyFailure - testing only: make the notify step fail on
//                           purpose, to see the undo (saga) in action
public sealed record BookingRequest(
    string PatientId,
    string Specialty,
    string Plan,
    bool SimulateNotifyFailure = false);
