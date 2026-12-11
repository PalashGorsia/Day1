from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    mongodb_uri: str = "mongodb://127.0.0.1:27017"
    mongodb_db: str = "chatbot_agent_demo"

    # Supports Gemini (OpenAI-compatible endpoint) or OpenAI directly
    llm_api_key: str = ""
    llm_base_url: str = ""
    llm_model: str = "gemini-3.5-flash-lite"

    # Backward-compatible aliases if set in .env
    gemini_api_key: str = ""
    openai_api_key: str = ""
    openai_model: str = ""

    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    @property
    def resolved_api_key(self) -> str:
        return (self.llm_api_key or self.gemini_api_key or self.openai_api_key).strip()

    @property
    def resolved_base_url(self) -> str | None:
        url = self.llm_base_url.strip()
        if url:
            return url
        if self.gemini_api_key.strip() or self.resolved_api_key.startswith("AQ.") or self.resolved_api_key.startswith("AIza"):
            return "https://generativelanguage.googleapis.com/v1beta/openai/"
        return None

    @property
    def resolved_model(self) -> str:
        return (self.llm_model or self.openai_model or "gemini-3.5-flash-lite").strip()

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
