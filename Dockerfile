FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Run as a normal user, not root
RUN useradd --create-home appuser
COPY --chown=appuser:appuser chatbot_agent/ ./chatbot_agent/
USER appuser

EXPOSE 8000

# Start the ADK chat page, reachable from outside the container
CMD ["adk", "web", "--host", "0.0.0.0", "--port", "8000", "/app"]
