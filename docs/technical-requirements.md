# Technical Requirements

## 1. Platform and dependencies

| ID | Requirement |
|---|---|
| TR-01 | Python 3.10 or later. Developed and tested on Python 3.12, Windows 10. |
| TR-02 | The `anthropic` Python SDK, version 0.120.2 or later (`requirements.txt`). No other third-party packages. |
| TR-03 | Anthropic credentials: a profile from `ant auth login`, or the `ANTHROPIC_API_KEY` environment variable. The client is created with `anthropic.Anthropic()` and finds the credentials itself. Keys are never written in the code. |
| TR-04 | Internet access to the Anthropic API. |
| TR-05 | Write access to the project folder, for `data/`. |

## 2. Architecture

```mermaid
flowchart LR
    U[User at console] <--> M[main.py<br/>console UI]
    M --> A[agent.py<br/>BookingAgent loop]
    A <--> API[(Claude API<br/>claude-opus-5-5)]
    A --> DM[Domain<br/>prompt + tools + handlers]
    DM --> C[domains/clinic.py]
    DM --> F[domains/flower_shop.py]
    C --> S[store.py<br/>JsonStore]
    F --> S
    S --> J[(data/*.json)]
```

| Module | Responsibility |
|---|---|
| `main.py` | Picks the business, reads the user's input, prints replies, handles API errors, reads `--verbose`. |
| `agent.py` | `BookingAgent`: the conversation history, the tool-use loop, the confirmation prompt and tool execution. It contains no business logic. |
| `domain.py` | The `Domain` dataclass: `name`, `greeting`, `system_prompt`, `tools`, `handlers`, `needs_confirmation`. |
| `domains/clinic.py` | Clinic data, rules, tool handlers, tool schemas and system prompt. Exports `CLINIC`. |
| `domains/flower_shop.py` | Flower shop data, rules, tool handlers, tool schemas and system prompt. Exports `FLOWER_SHOP`. |
| `store.py` | `JsonStore`: `load()`, `save()`, `next_id()` on one JSON file in `data/`. |

**Design principle:** the agent loop is the same for every business. A new business type (salon, restaurant) is a new `Domain` in `domains/`, plus one entry in `DOMAINS` in `main.py`.

## 3. The agent loop

```mermaid
flowchart TD
    A[User message appended to history] --> B[Call Claude:<br/>system prompt + tools + full history]
    B --> C[Append the full response content to history]
    C --> D{stop_reason}
    D -- tool_use --> E[For each tool_use block]
    E --> F{Needs confirmation?}
    F -- yes --> G{User types y?}
    G -- no --> H[Result: declined]
    G -- yes --> I[Run handler]
    F -- no --> I
    I --> J[Result, or error with is_error=true]
    H --> K[Append all tool_result blocks<br/>as one user message]
    J --> K
    K --> L{Under 10 rounds?}
    L -- yes --> B
    L -- no --> M[Return: too many steps]
    D -- end_turn --> N[Return the reply text]
    D -- refusal --> O[Return: can't help]
    D -- max_tokens --> P[Return partial text + cut-off note]
```

| ID | Requirement |
|---|---|
| TR-10 | The loop is written by hand on the Messages API (`client.beta.messages.create`). It does not use the SDK tool runner, so that the confirmation step can sit outside the tool functions. |
| TR-11 | The API is stateless. `BookingAgent.messages` holds the whole conversation, and every request sends all of it. |
| TR-12 | Each response's full `content` is appended unchanged, including `thinking` and `tool_use` blocks. History is only ever appended to, never edited. This is required by the model's preserved-thinking check. |
| TR-13 | All `tool_result` blocks from one response go back in **one** user message, and each `tool_use_id` matches its `tool_use` block. |
| TR-14 | At most 10 Claude calls (`MAX_TOOL_ROUNDS`) per user message. |
| TR-15 | Tools in `Domain.needs_confirmation` (`book_appointment`, `cancel_appointment`, `place_order`, `cancel_order`) run only after the user types `y` or `yes`. If the user declines, the result is `{"declined": true, ...}` (not an error), so the agent can carry on the conversation. |
| TR-16 | A handler raising `ValueError`, `KeyError` or `TypeError` produces a tool result with `{"error": "<message>"}` and `is_error: true`. An unknown tool name is handled the same way. |
| TR-17 | Reply text is the `text` blocks joined together. `thinking` blocks are never printed. |

## 4. Model and request settings

| Setting | Value | Reason |
|---|---|---|
| `model` | `claude-opus-5-5` | Current default Claude model. |
| `max_tokens` | 16000 | Enough room for one reply. Non-streaming requests stay within HTTP timeouts. |
| `output_config.effort` | `medium` | Set explicitly. This is the model's default; lower it to `low` for faster, cheaper chat. |
| Thinking | Not set | Always on for this model, which decides itself how much to think. Sending `{"type": "disabled"}` returns an HTTP 400. |
| `betas` + `fallbacks` | `["server-side-fallback-2026-07-01"]`, `"default"` | If a safety classifier declines, the API retries on a suitable model within the same call. |
| `tool_choice` | Not set (`auto`) | Forcing a tool call (`any` or `tool`) returns HTTP 400 on this model. |
| Tool `strict` | `true` on every tool | Claude's arguments always match the schema. Every schema sets `additionalProperties: false` and lists all properties as `required`. |
| System prompt | One per business, with today's date | Gives the agent its role, hours, rules and safety limits, and lets it turn "tomorrow" into a date. |

## 5. Tool catalogue

### Clinic (`domains/clinic.py`)

| Tool | Input | Output | Confirm |
|---|---|---|---|
| `list_doctors` | none | `doctors[]`: id, name, specialty, fee | no |
| `get_available_slots` | `doctor_id`, `date` | doctor, date, `free_slots[]` (`HH:MM`) | no |
| `book_appointment` | `doctor_id`, `date`, `time`, `patient_name`, `phone`, `reason` | `confirmed`, `appointment{...}` | **yes** |
| `find_appointments` | `phone` | `appointments[]` (status `booked`) | no |
| `cancel_appointment` | `appointment_id` | `cancelled`, `appointment_id` | **yes** |

### Flower shop (`domains/flower_shop.py`)

| Tool | Input | Output | Confirm |
|---|---|---|---|
| `list_products` | none | `products[]` (id, name, price, in_stock), delivery fee, free-delivery threshold | no |
| `get_delivery_slots` | `date` | date, `open_slots{name: window}` | no |
| `place_order` | `items[{product_id, quantity}]`, `customer_name`, `phone`, `delivery_address`, `delivery_date`, `delivery_slot` (enum), `card_message` | `confirmed`, `order{...}` with totals | **yes** |
| `find_orders` | `phone` | `orders[]` (status `placed`) | no |
| `cancel_order` | `order_id` | `cancelled`, `order_id` | **yes** |

Dates are `YYYY-MM-DD` and times are 24-hour `HH:MM`. Every handler checks its input again on the server side (date range, slot free, stock left), whatever Claude sent.

## 6. Data storage

| File | Records |
|---|---|
| `data/clinic_appointments.json` | `appointment_id, doctor_id, doctor, date, time, patient_name, phone, reason, fee_inr, status` |
| `data/flower_orders.json` | `order_id, items[], customer_name, phone, delivery_address, delivery_date, delivery_slot, card_message, subtotal_inr, delivery_fee_inr, total_inr, payment, status` |

- The `data/` folder is created on the first save and is listed in `.gitignore`.
- Records are never deleted. Cancelling changes `status` only, so IDs (record count + 1001) stay unique.
- Doctors, catalogue and starting stock are constants in the domain modules.

## 7. Error handling (`main.py`)

| Exception | Behaviour |
|---|---|
| `anthropic.AuthenticationError` | Print how to sign in, then exit. |
| `anthropic.RateLimitError` (after the SDK's own 2 retries) | Print "busy" and keep the session. The history is kept, and the next message continues the turn. |
| `anthropic.APIStatusError` (other HTTP errors) | Print the status and message, then exit. |
| `anthropic.APIConnectionError` | Print a network error, then exit. |
| `EOFError` / `KeyboardInterrupt` at the prompt | Say goodbye and exit. |

## 8. Security and privacy

| ID | Requirement or note |
|---|---|
| TR-30 | Credentials come only from the environment or the `ant` profile. They are never stored in the code or in `data/`. |
| TR-31 | Every booking or cancellation needs the user's explicit console confirmation, whatever the model decides. |
| TR-32 | Conversation text, including names, phone numbers, addresses and reasons for visit, is sent to the Anthropic API. |
| TR-33 | **Limitation:** `data/*.json` is plain text. Reasons for clinic visits are health data, so encrypt the files or use a protected database before handling real patients. |
| TR-34 | **Limitation:** there is no identity check. Anyone who knows a phone number can list those bookings, and anyone who knows a booking ID can cancel it. |

## 9. Known limitations and next steps

| Limitation | Suggested change |
|---|---|
| Built for one user at a time. JSON files have no locking, so two processes could double-book. | Use SQLite or another database with transactions and unique constraints. |
| Conversation history lives in memory only and is lost on exit. | Save the history per session if resuming is needed. |
| Replies are not streamed, so the user waits for the full reply. | Use `client.beta.messages.stream(...)` and print text as it arrives. |
| Doctors, products and stock are hard-coded. | Load them from a database or a config file. |
| Uses the machine's local time zone. | Store a time zone for each business. |
| History grows without limit in very long sessions. | Enable compaction, or start a new session. |
| No automated tests in the repo. | Add pytest tests for the handlers, and agent-loop tests with a fake client (as was done by hand during development). |
