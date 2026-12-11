using Anthropic;
using BookingAgent.Api.Agent;
using BookingAgent.Api.Domain;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c => c.SwaggerDoc("v1", new() { Title = "BookIt Booking Agent API", Version = "v1" }));

// Business systems (in-memory for the case study).
builder.Services.AddSingleton<ClinicService>();
builder.Services.AddSingleton<FloristService>();

builder.Services.AddSingleton<AgentTools>();

// Which model runs the agent: "Gemini" (default) or "Claude". API keys never go in appsettings.json:
// use Manage User Secrets in Visual Studio, or the GEMINI_API_KEY / ANTHROPIC_API_KEY environment variables.
var provider = builder.Configuration["Llm:Provider"] ?? "Gemini";
if (provider.Equals("Claude", StringComparison.OrdinalIgnoreCase))
{
    builder.Services.AddSingleton(_ =>
    {
        var apiKey = builder.Configuration["Anthropic:ApiKey"];
        return string.IsNullOrWhiteSpace(apiKey) ? new AnthropicClient() : new AnthropicClient { ApiKey = apiKey };
    });
    builder.Services.AddSingleton<IBookingAgent, ClaudeAgentService>();
}
else
{
    // Singleton, because the agent keeps each chat's history in memory.
    builder.Services.AddHttpClient("gemini", c => c.Timeout = TimeSpan.FromMinutes(2));
    builder.Services.AddSingleton<IBookingAgent>(sp => ActivatorUtilities.CreateInstance<GeminiAgentService>(
        sp, sp.GetRequiredService<IHttpClientFactory>().CreateClient("gemini")));
}

builder.Services.AddCors(o => o.AddDefaultPolicy(p => p
    .WithOrigins(builder.Configuration.GetSection("Cors:Origins").Get<string[]>() ?? ["http://localhost:4200"])
    .AllowAnyHeader()
    .AllowAnyMethod()));

var app = builder.Build();

// Swagger UI at /swagger (Development only, so it isn't exposed in production).
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseCors();
app.MapControllers();

app.Run();
