# Assignment Writer Agent

A simple agent made with Google ADK and Gemini. You give it a topic and it writes an assignment with a title, introduction, explanation, key points, examples and conclusion. You can ask for a short or detailed version, in English or Hindi.

## Setup

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp assignment_agent/.env.example assignment_agent/.env
```

Put your Gemini API key in `assignment_agent/.env`, then run `adk web` from this folder and open http://localhost:8000.
