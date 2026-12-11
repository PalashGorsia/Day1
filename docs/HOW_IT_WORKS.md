# How This Multi-Agent Chatbot Works (Easy Explanation Guide)

## The Golden Rule: Agents Talk, Backend Logic Decides
Never let an AI agent invent availability, guess prices, or say *"Confirmed!"* on its own.
Instead, we split the system into **two clean layers**:
1. **Agents (`backend/app/agents_flow.py`)**: Understand natural language, route to the right specialist, and call tools.
2. **Backend Services + MongoDB (`backend/app/services.py` & `backend/app/db.py`)**: Own the real numbers, atomic locks, and transactions.

---

## Story 1: Ordering Flowers in a Forest (`Order Agent`)

Suppose a user types: **"Order 2 Wild Forest Red Roses to forest cabin"**

1. **Supervisor Agent** sees order/flower keywords and hands off to **Order Agent** (`transfer_to_order_agent`).
2. **Order Agent** calls `tool_calculate_quote(item_id="ITEM-ROSE", quantity=2, delivery_location="Forest Cabin #4")`:
   - Reads MongoDB `items` collection (`stock_qty = 20`, `unit_price = $15.00`).
   - Backend calculates: `2 × $15.00 = $30.00` + `$8.00` remote forest delivery fee = **$38.00**.
3. User replies **"Confirm order"**:
   - **Order Agent** calls `tool_place_order(confirm=True)`.
   - Backend runs an **atomic MongoDB update**:
     `db.items.find_one_and_update({"item_id": "ITEM-ROSE", "stock_qty": {"$gte": 2}}, {"$inc": {"stock_qty": -2}})`
   - Stock safely drops `20 → 18` and a new document is saved in `orders` (`ORD-XXXXXX`).
   - If the item had `stock_qty = 0` (like `ITEM-ORCHID`), MongoDB rejects it and the `@output_guardrail` ensures the bot **never** claims the order was confirmed.

**Why it works for ANY order:** Whether it's forest flowers, clinic medicines, or coffee beans, only the documents in the `items` collection change—the **Order Agent + atomic stock pattern** stays identical.

---

## Story 2: Booking a Patient Appointment (`Appointment Agent`)

Suppose the user next types: **"Search Cardiology doctors and slots"** → **"Book SLOT-DOC1-0900"**

1. **Handoff** switches control to **Appointment Agent** (`transfer_to_appointment_agent`).
2. **Appointment Agent** reads real `providers` and unbooked `slots` (`is_booked: false`) from MongoDB—it never makes up times.
3. When the user picks `SLOT-DOC1-0900`, `tool_book_appointment` runs an **atomic slot lock**:
   `db.slots.find_one_and_update({"slot_id": "SLOT-DOC1-0900", "is_booked": False}, {"$set": {"is_booked": True}})`
   - Two patients clicking the exact same slot at the same millisecond cannot double-book—the second one cleanly gets a conflict error!
4. If cancelled (`tool_cancel_appointment`), the slot flips back to `is_booked: false`.

---

## Framework Comparison (Learning Reference)

| Framework | How Supervisor + Specialists Work | State & Safety Pattern |
| :--- | :--- | :--- |
| **OpenAI Agents SDK** (Used here) | `Agent`, `handoff()`, `Runner.run()` | `RunContextWrapper` hides DB/state from LLM; `@output_guardrail` blocks fake confirmations |
| **Google ADK** (`adk.dev`) | `LlmAgent` with `sub_agents` + `SequentialAgent` | `tool_context.state` + `before_model_callback` / `after_model_callback` |
| **Microsoft Agent Framework** | `HandoffBuilder` workflows + `RequestInfoEvent` | `AgentMiddleware` intercepts turns; `@ai_function` tools |
| **Strands Agents** (`strandsagents.com`) | Agent loop + Swarm / Agents-as-tools | Event hooks (`BeforeToolCallEvent`, `AfterToolCallEvent`) + Strands Stash |
