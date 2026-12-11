"""Application runtime configuration.

The environment is chosen by the application (deployment config, tenant,
request metadata), never by the LLM. Change it here or set the
ENVIRONMENT environment variable, e.g.:

    ENVIRONMENT=flower_shop python main.py
"""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parent
load_dotenv(PROJECT_ROOT / ".env")

VALID_ENVIRONMENTS = ("clinical", "flower_shop")

# Real environment variables win over .env, which makes demos easy.
ENVIRONMENT = os.getenv("ENVIRONMENT", "clinical").strip().lower().replace("-", "_")

# OpenRouter, not OpenAI. The API is OpenAI-compatible.
OPENROUTER_API_KEY = os.getenv("OPENROUTER_API_KEY", "")
OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"

# Locked to the free variant on purpose: this model has $0 prompt/completion
# pricing on OpenRouter. Do not replace it with a paid model or an :online /
# web-search variant, which can add charges.
OPENROUTER_MODEL = "meta/muse-ember-1.1:free"

if ENVIRONMENT not in VALID_ENVIRONMENTS:
    raise ValueError(
        f"Unknown ENVIRONMENT '{ENVIRONMENT}'. "
        f"Choose one of: {', '.join(VALID_ENVIRONMENTS)}"
    )
