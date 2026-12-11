"""Doctor Appointment Agent.

Layers (each only calls the one below it):
    cli/            terminal entry points
    agent/          AI layer: Gemini chat, agent loop, tools
    services/       business rules
    storage/        SQLite + repositories (the only SQL)
Shared: config.py, models.py, exceptions.py, notifications/, container.py (wiring)
"""
