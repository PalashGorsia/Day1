"""Runtime configuration for the Dec 11 Interactive Booking Agent."""

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
PLAYBOOKS_DIR = BASE_DIR / "playbooks"
STATIC_DIR = BASE_DIR / "static"


def load_dotenv(env_path: Path = BASE_DIR / ".env") -> None:
    """Load key=value pairs from .env without overriding already-set environment vars."""
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key:
            os.environ.setdefault(key, val)


load_dotenv()

DEFAULT_DB_PATH = Path(os.environ.get("AGENT_DB_PATH", str(DATA_DIR / "bookings.db")))

VALID_RUNTIME_ENVS = ("auto", "clinic", "florist")
DEFAULT_RUNTIME_ENV = os.environ.get("AGENT_RUNTIME_ENV", "auto").lower()
if DEFAULT_RUNTIME_ENV not in VALID_RUNTIME_ENVS:
    DEFAULT_RUNTIME_ENV = "auto"

# Intelligence mode: "auto" uses configured LLM (Gemini/OpenAI/Ollama), falling back to Local Playbook Engine.
VALID_INTELLIGENCE_MODES = ("auto", "local", "llm")
DEFAULT_INTELLIGENCE_MODE = os.environ.get("AGENT_INTELLIGENCE_MODE", "auto").lower()
if DEFAULT_INTELLIGENCE_MODE not in VALID_INTELLIGENCE_MODES:
    DEFAULT_INTELLIGENCE_MODE = "auto"

# LLM settings (pure-stdlib HTTP client; zero third-party deps)
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-3.8-flash")

OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY", "")
OPENAI_BASE_URL = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1")
OPENAI_MODEL = os.environ.get("OPENAI_MODEL", "gpt-4o-mini")

OLLAMA_BASE_URL = os.environ.get("OLLAMA_BASE_URL", "")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "llama3.1")
