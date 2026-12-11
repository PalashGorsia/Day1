"""Application settings, loaded from environment variables / .env."""

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=PROJECT_ROOT / ".env", extra="ignore")

    # LLM provider: "groq" or "huggingface"
    llm_provider: str = "groq"

    # Groq
    groq_api_key: str = ""
    groq_model_id: str = "openai/gpt-oss-120b"

    # Hugging Face
    huggingfacehub_api_token: str = ""
    hf_model_id: str = "Qwen/Qwen2.5-72B-Instruct"
    hf_provider: str = "auto"
    llm_temperature: float = 0.1
    llm_max_new_tokens: int = 512

    # Storage: any SQLAlchemy URL. SQLite by default; Docker sets a Postgres URL.
    database_url: str = f"sqlite:///{PROJECT_ROOT / 'data' / 'clinic.db'}"

    # Slot generation
    slot_days_ahead: int = 7

    # Frontend origins allowed to call the API (Vite dev server by default)
    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]


@lru_cache
def get_settings() -> Settings:
    return Settings()
