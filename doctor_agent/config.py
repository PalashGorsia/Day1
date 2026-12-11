"""All settings in one place, read from environment variables and the .env file."""

import os
from dataclasses import dataclass

from dotenv import load_dotenv

DEFAULT_MODEL = "gemini-3.8-flash"
DEFAULT_FALLBACK_MODELS = "gemini-2.5-flash"


@dataclass(frozen=True)
class SmtpSettings:
    host: str
    port: int
    user: str | None
    password: str | None
    sender: str


@dataclass(frozen=True)
class Settings:
    gemini_api_key: str | None
    model: str
    fallback_models: tuple[str, ...]
    db_path: str = "appointments.db"
    outbox_dir: str = "outbox"
    smtp: SmtpSettings | None = None
    max_tool_rounds: int = 10

    @property
    def models(self) -> list[str]:
        """Main model first, then fallbacks, without duplicates."""
        return [self.model] + [m for m in self.fallback_models if m != self.model]


def load_settings() -> Settings:
    load_dotenv()  # a real environment variable wins over the same name in .env
    env = os.environ.get

    smtp = None
    if env("SMTP_HOST"):
        smtp = SmtpSettings(
            host=env("SMTP_HOST"),
            port=int(env("SMTP_PORT") or 587),
            user=env("SMTP_USER"),
            password=env("SMTP_PASSWORD"),
            sender=env("SMTP_FROM") or env("SMTP_USER") or "appointments@localhost",
        )

    fallbacks = env("GEMINI_FALLBACK_MODELS", DEFAULT_FALLBACK_MODELS)
    return Settings(
        gemini_api_key=env("GEMINI_API_KEY") or env("GOOGLE_API_KEY"),
        model=env("GEMINI_MODEL") or DEFAULT_MODEL,
        fallback_models=tuple(m.strip() for m in fallbacks.split(",") if m.strip()),
        db_path=env("APPOINTMENTS_DB") or "appointments.db",
        outbox_dir=env("OUTBOX_DIR") or "outbox",
        smtp=smtp,
    )
