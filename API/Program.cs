using AgenticAi.Api.Playbooks;
using AgenticAi.Api.Services;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();
builder.Services.AddOpenApi();

builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowAngular", policy =>
    {
        policy.AllowAnyOrigin()
              .AllowAnyMethod()
              .AllowAnyHeader();
    });
});

// Core Agentic AI Services: Body (MockDatabase), Playbook (PlaybookRegistry), Intelligence Layer
builder.Services.AddSingleton<MockDatabase>();
builder.Services.AddSingleton<PlaybookRegistry>();
builder.Services.AddSingleton<IntelligenceLayerService>();

var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
}

app.UseSwagger();
app.UseSwaggerUI(c =>
{
    c.SwaggerEndpoint("/swagger/v1/swagger.json", "AgenticAi.Api v1");
    c.RoutePrefix = "swagger";
});

app.UseCors("AllowAngular");
app.MapControllers();

app.Run();
