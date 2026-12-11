# Use Cases

Each use case shows who does what, in what order, and what happens when things go wrong. The sample conversations are illustrative: the AI's exact wording changes from run to run, and the dates assume "today" is Friday 2026-12-11.

## Overview

```mermaid
flowchart LR
    P([Patient])
    C([Customer])
    subgraph Clinic
        UC1[UC-01 Book an appointment]
        UC2[UC-02 Check my appointments]
        UC3[UC-03 Cancel an appointment]
        UC4[UC-04 Emergency symptoms]
    end
    subgraph Flower shop
        UC5[UC-05 Order flowers]
        UC6[UC-06 Check my orders]
        UC7[UC-07 Cancel an order]
    end
    subgraph Common
        UC0[UC-00 Start a session]
        UC8[UC-08 Decline at confirmation]
        UC9[UC-09 Requested option unavailable]
        UC10[UC-10 Service problem]
    end
    P --> UC0
    C --> UC0
    P --> UC1 & UC2 & UC3 & UC4
    C --> UC5 & UC6 & UC7
```

## How one turn works behind the scenes

Every use case below repeats this pattern for each message the user sends:

```mermaid
sequenceDiagram
    actor User
    participant Console as main.py
    participant Agent as BookingAgent
    participant Claude as Claude API
    participant Tools as Domain handlers
    User->>Console: types a message
    Console->>Agent: chat(text)
    loop until Claude replies with text (max 10 rounds)
        Agent->>Claude: system prompt + tools + full history
        Claude-->>Agent: tool_use (name, arguments)
        opt the tool books or cancels
            Agent->>User: show details, "Proceed? [y/N]"
            User-->>Agent: y / n
        end
        Agent->>Tools: run handler(arguments)
        Tools-->>Agent: result or error
        Agent->>Claude: tool_result
    end
    Claude-->>Agent: final text (end_turn)
    Agent-->>Console: reply
    Console-->>User: "Agent: ..."
```

---

## UC-00 Start a session

| | |
|---|---|
| **Actor** | Patient or customer |
| **Precondition** | Python and the `anthropic` package are installed, and credentials are set. |
| **Trigger** | `python main.py` (or `python main.py --verbose`) |

**Main flow**
1. The system asks: *What would you like to book? 1) Clinic appointment 2) Flowers from the flower shop*.
2. The user enters `1` or `2`.
3. The system shows the business name and the agent's greeting.
4. The user starts chatting. Typing `exit`, `quit` or `bye` (or pressing Ctrl+C) ends the session.

**Alternate flow**
- 2a. Any other input: the question is repeated.

---

## UC-01 Book a clinic appointment

| | |
|---|---|
| **Actor** | Patient |
| **Precondition** | Clinic chosen in UC-00 |
| **Postcondition** | A record with status `booked` is saved in `data/clinic_appointments.json`, and the slot is no longer offered. |
| **Rules** | BR-CL01 to BR-CL06 |

**Main flow**
1. The patient says what they need: a specialty, a doctor's name or their symptoms.
2. The agent calls `list_doctors` and suggests the matching doctor with the fee.
3. The patient gives a date, for example "tomorrow". The agent turns it into `YYYY-MM-DD`.
4. The agent calls `get_available_slots` and offers some free times.
5. The patient picks a time.
6. The agent asks for anything missing: name, phone, reason for visit.
7. The agent summarises the booking and calls `book_appointment`.
8. The console shows the details and asks `Proceed? [y/N]`. The patient types `y`.
9. The system checks the slot is still free, saves the appointment and returns its ID.
10. The agent confirms the appointment ID, doctor, date, time and fee.

**Alternate flows**
- 1a. The patient only describes symptoms: the agent suggests a specialty, or the General Physician if unsure. It does not diagnose.
- 3a. The date is a Sunday, in the past, or more than 30 days ahead: the tool returns an error and the agent asks for another date.
- 4a. No free slots that day: the agent offers another date or another doctor.
- 8a. The patient declines: see UC-08.
- 9a. The slot was taken in the meantime: see UC-09.

**Sample conversation**
```
Agent: Hello! I'm the CarePlus Clinic assistant. I can book, check or cancel a doctor's appointment. How can I help?

You: I have a skin rash, can I see someone tomorrow morning?

Agent: Dr. Vikram Mehta, our dermatologist, can see you tomorrow (Saturday 12 Dec).
       Consultation fee is INR 800. Free morning slots: 09:00, 09:30, 10:00, 10:30, 11:00.
       Which time suits you?

You: 10:30. I'm Ravi Kumar, 9876543210

Agent: Thanks Ravi. Booking Dr. Vikram Mehta on 2026-12-12 at 10:30 for a skin rash.

  --- Please confirm: book appointment ---
          doctor id: D2
               date: 2026-12-12
               time: 10:30
       patient name: Ravi Kumar
              phone: 9876543210
             reason: skin rash
  Proceed? [y/N]: y

Agent: You're booked! Appointment APT1001 with Dr. Vikram Mehta on Saturday 12 Dec
       at 10:30. Fee: INR 800, payable at the clinic.
```

---

## UC-02 Check my appointments

| | |
|---|---|
| **Actor** | Patient |
| **Postcondition** | No data changes. |

**Main flow**
1. The patient asks to see their appointments.
2. The agent asks for their phone number, if it doesn't already have it.
3. The agent calls `find_appointments(phone)`.
4. The agent lists each active appointment: ID, doctor, date and time.

**Alternate flow**
- 4a. None found: the agent says so and offers to book one.

---

## UC-03 Cancel an appointment

| | |
|---|---|
| **Actor** | Patient |
| **Postcondition** | Status changes to `cancelled`, and the slot is free again. |

**Main flow**
1. The patient asks to cancel.
2. If the patient doesn't know the ID, the agent finds it by phone (UC-02) and asks which appointment to cancel.
3. The agent calls `cancel_appointment`. The console asks for confirmation, and the patient types `y`.
4. The appointment is cancelled, and the agent confirms. It may offer to rebook.

**Alternate flows**
- 3a. The patient declines: see UC-08.
- 3b. The ID is unknown or already cancelled: the agent says so.

---

## UC-04 Patient describes an emergency

| | |
|---|---|
| **Actor** | Patient |
| **Rule** | FR-CL09 |

**Main flow**
1. The patient mentions emergency symptoms, such as "severe chest pain" or "can't breathe".
2. The agent tells them to call **112** or go to the nearest emergency room now, before anything else.
3. The agent does not diagnose. It may offer a regular appointment for later.

---

## UC-05 Order flowers for delivery

| | |
|---|---|
| **Actor** | Customer |
| **Precondition** | Flower shop chosen in UC-00 |
| **Postcondition** | A record with status `placed` is saved in `data/flower_orders.json`, and the stock left goes down. |
| **Rules** | BR-FS01 to BR-FS07 |

**Main flow**
1. The customer describes the occasion or names the flowers.
2. The agent calls `list_products` and recommends items from the catalogue, with prices.
3. The customer chooses the items and quantities.
4. The customer gives a delivery date. The agent calls `get_delivery_slots` and offers the open slots.
5. The agent asks for anything missing: name, phone, full address, gift-card message.
6. The agent summarises the order with subtotal, delivery fee and total, then calls `place_order`.
7. The console asks for confirmation, and the customer types `y`.
8. The system checks stock and the slot, works out the totals and saves the order.
9. The agent confirms the order ID, delivery date and slot, the total, and payment on delivery.

**Alternate flows**
- 3a. The quantity is more than the stock left: see UC-09.
- 4a. A same-day order with less than 2 hours to a slot: that slot is not offered. The agent offers a later slot or another day.
- 6a. Subtotal of INR 1,500 or more: delivery is free.
- 7a. The customer declines: see UC-08.

**Sample conversation**
```
Agent: Hi! Welcome to Petal & Stem. I can help you pick flowers and arrange delivery, or check an order. What's the occasion?

You: It's my wife's birthday tomorrow, something romantic

Agent: Lovely! For a romantic birthday I'd suggest the Red Rose Bouquet (12 roses, INR 899)
       or the Purple Orchid in a ceramic pot (INR 1499), which lasts for weeks.
       Which would you like?

You: Roses, 2 bouquets, evening delivery to 12 MG Road, Pune. Card: "Happy birthday, love!"
     I'm Arun, 9822001122

Agent: Here's your order: 2 x Red Rose Bouquet = INR 1798. Delivery is free (over INR 1500).
       Delivering tomorrow, 2026-12-12, in the evening (16:00-20:00) to 12 MG Road, Pune.
       Total INR 1798, cash or UPI on delivery.

  --- Please confirm: place order ---
              items: 2 x P1
      customer name: Arun
              phone: 9822001122
   delivery address: 12 MG Road, Pune
      delivery date: 2026-12-12
      delivery slot: evening
       card message: Happy birthday, love!
  Proceed? [y/N]: y

Agent: Order ORD1001 is placed! 2 red rose bouquets arrive tomorrow evening (16:00-20:00).
       Please pay INR 1798 by cash or UPI on delivery.
```

---

## UC-06 Check my orders

Same as UC-02, using `find_orders(phone)`. The agent lists each active order's ID, items, delivery date, slot and total.

---

## UC-07 Cancel an order

Same as UC-03, using `cancel_order(order_id)`. When the order is cancelled, its quantities go back into stock.

---

## UC-08 User declines at the confirmation prompt

| | |
|---|---|
| **Applies to** | UC-01, UC-03, UC-05, UC-07 |
| **Postcondition** | No data changes. |

**Flow**
1. The console shows the details and asks `Proceed? [y/N]`.
2. The user types anything other than `y` or `yes`, or just presses Enter.
3. The tool is **not** run. Claude receives `{"declined": true}`.
4. The agent acknowledges and asks what to change (time, items, address), or offers to stop.

---

## UC-09 Requested option is unavailable

| | |
|---|---|
| **Applies to** | UC-01, UC-05 |

**Triggers and responses**

| Trigger | The system returns | The agent then |
|---|---|---|
| The slot was taken between being offered and being booked | `"... is not free ... Check get_available_slots again."` | Checks the slots again and offers others. |
| Not enough stock | `"Only N of <product> left in stock."` | Offers the available quantity or a similar product. |
| Invalid, past or out-of-range date; clinic on a Sunday | A date error | Asks for another date. |
| Unknown doctor or product ID | An unknown-ID error | Lists the valid options again. |

The tool result is marked `is_error: true`, and the agent recovers within the same turn.

---

## UC-10 Service problem

| Situation | What the user sees | Session |
|---|---|---|
| No or invalid credentials | Instructions to run `ant auth login` or set `ANTHROPIC_API_KEY` | Ends |
| API busy (rate limit, after automatic retries) | "I'm a bit busy right now, please try again in a moment." | Continues. The user resends the message. |
| No internet | A network error message | Ends |
| Other API error | The status code and message | Ends |
| More than 10 agent steps for one message | "Sorry, that took too many steps. Could you rephrase what you need?" | Continues |
| The AI declines the request | "Sorry, I can't help with that request." | Continues |
