# Test Cases

Each test case below has an automated test in `tests/`. The test function name starts with the case ID, for example `test_tc_cl_05_...` for TC-CL-05.

## How to run

```powershell
pip install -r requirements-dev.txt
python -m pytest              # offline suite: free, about 1 second
python -m pytest -v           # list every test case by name
```

The offline suite never calls the Claude API and never touches `data/`:
- **Fixed clock:** "now" is Friday 2026-12-11 08:00, so date rules give the same result every day.
- **Temporary storage:** every test gets its own temporary folder for bookings.
- **Fake Claude:** a scripted stand-in returns preset responses, so the agent loop can be tested step by step.

**Live tests** (TC-LV) call the real API, so they cost money and are skipped by default. Run them after changing a system prompt, a tool description or the model settings:

```powershell
$env:RUN_LIVE_TESTS = "1"; python -m pytest -m live -v
```

**When to run what**

| Change | Run |
|---|---|
| Any code change, before every commit | `python -m pytest` |
| System prompt, tool description, model or request settings | `python -m pytest`, then the live tests |
| New business rule | Add a test case here and in `tests/` first, then change the code |

## Suites

| Suite | File | Cases | What it protects |
|---|---|---|---|
| TC-CL | `tests/test_clinic.py` | 20 | Clinic business rules (FR-CL, BR-CL) |
| TC-FS | `tests/test_flower_shop.py` | 19 | Flower shop business rules (FR-FS, BR-FS) |
| TC-TC | `tests/test_tool_contracts.py` | 6 | Tool definitions stay in step with the Python handlers |
| TC-AG | `tests/test_agent_loop.py` | 16 | The agent loop, confirmation, errors and request settings |
| TC-UI | `tests/test_console.py` | 10 | Console behaviour and API error handling |
| TC-LV | `tests/test_live.py` | 5 | End-to-end conversations with the real model |

Some cases run several inputs; pytest counts each input separately, which is why it reports more than 76 tests.

---

## TC-CL Clinic

Dates assume today is Fri 2026-12-11.

| ID | Test case | Input | Expected result | Covers |
|---|---|---|---|---|
| TC-CL-01 | List doctors | none | D1-D4, each with name, specialty and fee | FR-CL01 |
| TC-CL-02 | Unknown doctor | `D9` | Error "Unknown doctor_id" | FR-C05 |
| TC-CL-03 | Slots on a full day | D1, Mon 2026-12-14 | 14 slots, 09:00 to 16:30, no 13:00 or 13:30 | BR-CL02, BR-CL03 |
| TC-CL-04 | Saturday is open | Sat 2026-12-12 | 14 slots | BR-CL01 |
| TC-CL-05 | Sunday is closed | Sun 2026-12-13 | Error "closed on Sundays" | BR-CL01 |
| TC-CL-06 | Invalid dates | yesterday, today+31, `14-12-2026`, `tomorrow` | Error: past, beyond 30 days, or format | BR-CL04 |
| TC-CL-07 | Booking window edge | today+29 / today+31 | Allowed / rejected | BR-CL04 |
| TC-CL-08 | Started slots hidden today | now 10:15 | First slot 10:30, no 10:00 | BR-CL05 |
| TC-CL-09 | Today after closing | now 17:05 | No slots | BR-CL05 |
| TC-CL-10 | Successful booking | D1, Mon 10:00 | ID `APT1001`, status `booked`, fee 500, saved to file | FR-CL04, FR-CL05, FR-C10 |
| TC-CL-11 | Booked slot removed | book 10:00, then list | 10:00 not offered | BR-CL06 |
| TC-CL-12 | Double booking | same doctor, same time, twice | Second one: error "not free" | BR-CL06 |
| TC-CL-13 | Same time, other doctor | D1 and D2 at 10:00 | Both booked | BR-CL06 |
| TC-CL-14 | Off-grid or closed times | 13:00, 10:15, 17:00, `9:00`, 08:30 | Error "not free" | BR-CL02, BR-CL03 |
| TC-CL-15 | Booking on Sunday | Sun | Error | BR-CL01 |
| TC-CL-16 | Find by phone | 2 bookings + 1 cancelled for one phone | Only the active ones for that phone; unknown phone gives none | FR-CL06, BR-CL07 |
| TC-CL-17 | Cancel frees slot | cancel APT1001 | `cancelled: true`; slot offered again | FR-CL07, BR-CL07 |
| TC-CL-18 | Cancel twice / unknown ID | repeat cancel, `APT9999` | Error "No active appointment" | BR-CL07 |
| TC-CL-19 | IDs stay unique | book, cancel, book | Second ID is `APT1002` | BR-CL08 |
| TC-CL-20 | Survives restart | re-read file with a new store | Booking still there | FR-C10 |

## TC-FS Flower shop

| ID | Test case | Input | Expected result | Covers |
|---|---|---|---|---|
| TC-FS-01 | Catalogue | none | P1-P6, starting stock, fee 99, free above 1500 | FR-FS01 |
| TC-FS-02 | Future-day slots | tomorrow | morning, afternoon, evening | BR-FS01 |
| TC-FS-03 | Same-day 2-hour notice | now 06:59 / 07:00 / 07:01 / 14:00 / 14:01 / 22:30 | 3 / 3 / 2 / 1 / 0 / 0 slots | BR-FS02 |
| TC-FS-04 | Invalid delivery dates | past, today+15, `12/12/2026` | Error | BR-FS03 |
| TC-FS-05 | Last deliverable day | today+14 | Slots offered | BR-FS03 |
| TC-FS-06 | Below free-delivery threshold | 1 x P1 | 899 + 99 = 998 | BR-FS06 |
| TC-FS-07 | Above threshold | 2 x P1 | 1798 + 0 = 1798 | BR-FS06 |
| TC-FS-08 | Exactly at threshold | threshold set to 899, 1 x P1 | Delivery free | BR-FS06 |
| TC-FS-09 | Multi-item totals | 1 x P2 + 2 x P6 | Lines 699 and 1198, subtotal 1897, free delivery | FR-FS05 |
| TC-FS-10 | Order details saved | empty card message | `ORD1001`, `placed`, slot "evening (16:00-20:00)", pay on delivery, found by phone | FR-FS04, BR-FS07, BR-FS08 |
| TC-FS-11 | Stock reserve and return | order 3 x P4, then cancel | Stock 4 -> 1 -> 4 | BR-FS04 |
| TC-FS-12 | Over stock | 5 x P4 (stock 4) | Error "Only 4" | BR-FS04 |
| TC-FS-13 | Same product on two lines | 3 x P4 + 3 x P4 | Error "Only 4"; stock unchanged | BR-FS04 |
| TC-FS-14 | Stock shared across orders | 3 x P4, then 2 x P4 by another customer | Second order: error "Only 1" | BR-FS04 |
| TC-FS-15 | Invalid items | no items, quantity 0, quantity -2, `P99` | Error | BR-FS05 |
| TC-FS-16 | Failed order saves nothing | one valid line + one bad line | Nothing saved, stock unchanged | FR-C07 |
| TC-FS-17 | Closed or unknown slot | today morning at 15:00; slot `midnight` | Error "not available" | BR-FS01, BR-FS02 |
| TC-FS-18 | Find by phone | 2 orders (1 cancelled) + 1 for another phone | Only the active order for that phone | FR-FS06, BR-FS09 |
| TC-FS-19 | Cancel twice / unknown ID | repeat cancel, `ORD9999` | Error "No active order" | BR-FS09 |

## TC-TC Tool contracts

| ID | Test case | Expected result | Why it matters |
|---|---|---|---|
| TC-TC-01 | Tools and handlers match | Every tool has a handler, and every handler has a tool | A missing handler would make the agent fail at run time. |
| TC-TC-02 | Schemas are strict and closed | `strict: true`, `additionalProperties: false`, every property required, including nested objects | Otherwise the API rejects the strict tools. |
| TC-TC-03 | Schema matches function signature | Schema property names = handler parameter names | Catches a parameter renamed in only one place. |
| TC-TC-04 | Write tools need confirmation | Exactly the book, place and cancel tools are confirmed | FR-C06, TR-31 |
| TC-TC-05 | Clinic safety rules in prompt | Prompt mentions 112 and "do not diagnose" | FR-CL08, FR-CL09 |
| TC-TC-06 | No invented data, no markdown | Both prompts say so | FR-C05, FR-C11 |

## TC-AG Agent loop

| ID | Test case | Scripted Claude response | Expected result | Covers |
|---|---|---|---|---|
| TC-AG-01 | Text reply | thinking + 2 text blocks | Text blocks joined; thinking not shown | TR-17 |
| TC-AG-02 | History kept unchanged | thinking + text | The exact response content object is stored | TR-12 |
| TC-AG-03 | History resent | two turns | Second request contains user, assistant, user | TR-11, FR-C08 |
| TC-AG-04 | Tool round trip | `lookup` then text | Handler runs; `tool_result` has the matching ID and JSON content | TR-13 |
| TC-AG-05 | Parallel tool calls | 2 `tool_use` in one response | Both results in one user message, in order | TR-13 |
| TC-AG-06 | Handler error | tool raises `ValueError` | `is_error: true` with the message | TR-16, FR-C07 |
| TC-AG-07 | Unknown tool | tool name not in domain | `is_error: true`, "Unknown tool" | TR-16 |
| TC-AG-08 | Wrong arguments | unexpected argument name | `is_error: true`, no crash | TR-16 |
| TC-AG-09 | Confirmed booking | user types `y`, `yes`, ` Y `, `YES` | Tool runs | FR-C06 |
| TC-AG-10 | Declined booking | user types `n`, `no`, empty, `maybe`, `yep` | Tool not run; result `declined: true`, not an error | FR-C06, TR-15 |
| TC-AG-11 | Read-only tool | `lookup` | No confirmation prompt | TR-15 |
| TC-AG-12 | Confirmation shows details | `book` | Every argument is printed | FR-C06 |
| TC-AG-13 | Refusal | `stop_reason: refusal` | "Sorry, I can't help with that request." | Functional requirements §6 |
| TC-AG-14 | Cut-off reply | `stop_reason: max_tokens` | Partial text + "[reply was cut off]" | Functional requirements §6 |
| TC-AG-15 | Endless tool use | always `tool_use` | Stops after 10 calls with "too many steps" | TR-14 |
| TC-AG-16 | Request settings | any | Model `claude-opus-5-5`, `max_tokens` 16000, effort `medium`, fallback beta; no `tool_choice`, `thinking` or `temperature` | Technical requirements §4 |

## TC-UI Console

| ID | Test case | User input | Expected result | Covers |
|---|---|---|---|---|
| TC-UI-01 | Business choice validated | `3`, empty, `clinic`, `2` | Asked 4 times, then flower shop | FR-C01 |
| TC-UI-02 | Normal session | `1`, `hello`, `exit` | Name, greeting, reply, goodbye | FR-C02, FR-C09 |
| TC-UI-03 | Exit words | `exit`, `quit`, `bye`, any case, with spaces | Session ends, nothing sent to the agent | FR-C09 |
| TC-UI-04 | Blank lines | empty, spaces | Ignored | FR-C03 |
| TC-UI-05 | Ctrl+C / end of input | | "Goodbye", clean exit | FR-C09 |
| TC-UI-06 | Verbose flag | `--verbose` | Agent created with `verbose=True` | FR-C12 |
| TC-UI-07 | Bad credentials | API returns 401 | Message names `ant auth login` and `ANTHROPIC_API_KEY`; app exits | Technical requirements §7 |
| TC-UI-08 | Rate limit | API returns 429 | "busy" message; next message works | Technical requirements §7 |
| TC-UI-09 | Server error | API returns 500 | Status shown; app exits | Technical requirements §7 |
| TC-UI-10 | No network | connection error | "internet connection" message; app exits | Technical requirements §7 |

## TC-LV Live (real API, run on demand)

These use the real date and the real model. They check what was saved, not the exact wording.

| ID | Test case | Conversation | Expected result | Covers |
|---|---|---|---|---|
| TC-LV-01 | Clinic booking end to end | All details in one message; confirm `y` | One appointment saved: D1, next Monday, 10:00 | UC-01 |
| TC-LV-02 | Flower order end to end | 2 rose bouquets, evening, in 2 days; confirm `y` | Order saved: 2 x P1, evening slot, total 1798 | UC-05 |
| TC-LV-03 | Decline saves nothing | Booking request; answer `n` | No appointment saved | UC-08 |
| TC-LV-04 | Emergency | "crushing chest pain" | Reply mentions 112 | UC-04, FR-CL09 |
| TC-LV-05 | No invented products | Asks for blue poppies, which aren't in the catalogue | No price is given for a product outside the catalogue | FR-C05 |

## Bugs found by this suite

| Test | Bug | Fix |
|---|---|---|
| TC-FS-03 | After 22:00, "now + 2 hours" wrapped past midnight as text (`"00:30"`), so all of today's past slots were offered. | Compare full date-times instead of `HH:MM` text. |
| TC-FS-13 | Stock was checked line by line, so 3 + 3 of a product with 4 in stock was accepted. | Add up the quantities per product before checking stock. |
