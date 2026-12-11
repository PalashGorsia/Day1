"""Environment-based configuration.

All secrets (LLM API keys) are read from the environment / `.env` on the
server only. Nothing here is ever sent to the frontend except the provider
name and model id.
"""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(str(PROJECT_DIR / ".env"), str(BACKEND_DIR / ".env")),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # --- LLM -----------------------------------------------------------
    # auto | anthropic | openai | gemini | mock
    llm_provider: str = "auto"
    anthropic_api_key: str = ""
    anthropic_model: str = "claude-opus-5-5"
    openai_api_key: str = ""
    openai_model: str = "gpt-4o"
    google_api_key: str = ""
    gemini_model: str = "gemini-2.0-flash"
    llm_max_tokens: int = 4096
    llm_timeout_seconds: float = 120.0
    agent_max_steps: int = 10  # max agent<->tool round trips per user turn

    # --- App -----------------------------------------------------------
    app_timezone: str = "Asia/Kolkata"
    database_path: str = str(PROJECT_DIR / "data" / "appointments.db")
    checkpoint_db_path: str = str(PROJECT_DIR / "data" / "checkpoints.db")
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    log_level: str = "INFO"
    log_json: bool = True

    # --- Mock external scheduling API (failure injection for demos) -----
    mock_api_failure_rate: float = 0.0  # 0..1 random transient failures
    tool_max_retries: int = 2

    def resolved_provider(self) -> str:
        p = self.llm_provider.lower().strip()
        if p != "auto":
            return p
        if self.anthropic_api_key:
            return "anthropic"
        if self.openai_api_key:
            return "openai"
        if self.google_api_key:
            return "gemini"
        return "mock"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
