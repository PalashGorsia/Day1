# Interactive Multi-Tool AI Agent (Node.js + TypeScript)

Standalone AI training project demonstrating how an **Interactive AI Agent** replaces traditional static web forms using **intent detection, follow-up questioning, tool/function calling, and JSON database persistence**.

## Features
- **Zero external npm dependencies** (runs natively on Node.js 22 `--experimental-strip-types`).
- **Multi-domain Tool Routing**:
  - Clinic domain: `get_clinic_slots`, `book_clinic_appointment`, `list_clinic_appointments`, `cancel_clinic_appointment`
  - Florist domain: `order_flowers`, `list_flower_orders`
- **Pluggable LLM Providers**:
  - Google Gemini (`GEMINI_API_KEY`)
  - OpenAI (`OPENAI_API_KEY`)
  - Local Ollama (`OLLAMA_MODEL`)
  - Built-in **Local Demo Simulator** (works out of the box with no API key)
- **Two Ways to Demo**:
  - **Web Chat UI + Live Tool Trace + Live DB Viewer**: `npm run web` (`http://localhost:3001`)
  - **Terminal Interactive CLI**: `npm start`

## Quick Start

```bash
cd /Users/amitkumar/MD360/ai-training-agent

# 1. Run tests
npm test

# 2. Launch Web Chat UI (recommended for demo)
npm run web
# Open http://localhost:3001

# OR launch Terminal CLI
npm start
```

## Using a Real LLM (Optional)
Copy `.env.example` to `.env` and set **one** provider:
- **Gemini**: `GEMINI_API_KEY=...`
- **OpenAI**: `OPENAI_API_KEY=...`
- **Ollama**: `ollama pull qwen2.5:3b` and set `OLLAMA_MODEL=qwen2.5:3b`
