import os
from dataclasses import dataclass
from dotenv import load_dotenv

load_dotenv()


@dataclass(frozen=True)
class Settings:
    """Application configuration loaded from environment variables."""

    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "").strip()
    gemini_model: str = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip()
    agent_mode: str = os.getenv("AGENT_MODE", "auto").strip().lower()
    db_path: str = os.getenv("DB_PATH", "data/bookings.db").strip()
    businesses_config_path: str = os.getenv("BUSINESSES_CONFIG_PATH", "businesses.json").strip()

    @property
    def use_gemini(self) -> bool:
        if self.agent_mode == "mock":
            return False
        if self.agent_mode == "gemini":
            return bool(self.gemini_api_key)
        return bool(self.gemini_api_key)


settings = Settings()
