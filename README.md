# Day1 — general-purpose chat agent

```
Chat page ─► Temporal workflow (one per chat session, each message = an Update)
               ├─ decide   OpenAI Decisions API (gpt-6-luna) picks a path: chat | public_api | compute | own_api
               ├─ plan     OpenAI Responses API (gpt-6-luna): ask the user for missing info, or write JS for that path
               └─ runCode  Cloudflare Code Mode: the JS runs in a fresh Dynamic Worker sandbox; one retry on error
```

| File | What |
|---|---|
| `src/workflows.ts` | chat workflow: routing, follow-up questions, retry |
| `src/activities.ts` | OpenAI calls + sandbox call; the paths and what each may do |
| `src/main.ts` | Temporal worker + chat server on :3000 |
| `sandbox/index.ts` | Cloudflare Worker running generated code (public fetch only, plus `api.request` for your API) |

## Run (three terminals)

```bash
npm install
cp .env.example .env                        # add OPENAI_API_KEY
cp sandbox/.dev.vars.example sandbox/.dev.vars   # optional: your API base URL + token
npm run temporal    # Temporal dev server, UI on http://localhost:8233
npm run sandbox     # Cloudflare Code Mode sandbox on http://localhost:8787
npm start           # chat on http://localhost:3000
```

`npm run check` tests the workflow routing with fake activities (needs `npm run temporal`).

Add a path: add an entry to `PATHS` in `src/activities.ts`.
