# Booking Agent (Clinic + Florist)

A small chat agent that runs in your terminal. It books doctor appointments
(clinic mode) or flower orders (florist mode). It uses the **OpenAI Agents SDK**
with a free **Groq** model (Llama 3.3 70B).

## How it works

```
LLM   = the BRAIN  -> understands what you want and decides what to do next
tools = the HANDS  -> read real data and take real actions (tools.py)
brain + tools = an AGENT
```

| File | What's inside |
|---|---|
| `agent.py` | LLM setup, the two agents and their instructions, and the chat loop |
| `tools.py` | Fake data (plain dicts) and the 8 tools |

The data lives in memory only, so it resets every time you restart.

## Setup

**1. Check your Python version (you need 3.10 or newer)**

```bash
python3 --version
```

If it shows 3.9 or older, install a newer Python (for example `brew install python`
on a Mac, or download it from python.org). Then use that version, for example
`python3.13`, in the next step.

**2. Create a virtual environment and install the packages**

```bash
python3 -m venv venv
source venv/bin/activate          # Windows: venv\Scripts\activate
pip install -r requirements.txt
```

**3. Add your Groq API key**

Get a free key at https://console.groq.com/keys. Then:

```bash
cp .env.example .env              # Windows: copy .env.example .env
```

Open `.env` and paste your key:

```
GROQ_API_KEY=gsk_your_key_here
MODEL_NAME=llama-3.3-70b-versatile
```

To try another Groq model, change `MODEL_NAME`. Your `.env` is in `.gitignore`,
so the key is never committed.

**4. Run it**

```bash
python agent.py clinic
python agent.py florist
```

Type `exit` to quit.

## Fake data

**Clinic:** every doctor has the same slots each day.

| Doctor | Department | Daily slots |
|---|---|---|
| Dr. Sharma | General Medicine | 09:00, 10:00, 11:00, 15:00 |
| Dr. Patel | Dermatology | 10:30, 12:00, 16:00 |
| Dr. Lee | Pediatrics | 09:30, 11:30, 14:00, 17:00 |

**Florist:** prices are per bouquet.

| Item | Price | Stock |
|---|---|---|
| Roses | $25 | 10 |
| Lilies | $30 | 6 |
| Sunflowers | $18 | 8 |
| Orchids | $40 | 3 |
| Tulips | $35 | 0 (out of stock) |

Booking a slot removes it from the free slots, and an order lowers the stock.
Cancelling puts them back.

## Sample chats

These show the expected flow. The LLM's exact wording will be different each time.
In these examples, today is Friday, 2026-12-11.

### Clinic: the user leaves out details

```
$ python agent.py clinic
Clinic Assistant is ready. Type 'exit' to quit.

You: I want to book an appointment
Agent: Sure! Which doctor would you like to see?
- Dr. Sharma (General Medicine)
- Dr. Patel (Dermatology)
- Dr. Lee (Pediatrics)

You: Dr Patel
Agent: Which date would you like?

You: tomorrow
Agent: Dr. Patel is free on 2026-12-12 at 10:30, 12:00 and 16:00. Which time suits you?

You: 12
Agent: 12:00 it is. What is the patient's name?

You: Riya Singh
Agent: Thanks, Riya. What phone number should we use?

You: 9876543210
Agent: Here is your booking:
- Patient: Riya Singh
- Phone: 9876543210
- Doctor: Dr. Patel (Dermatology)
- Date: 2026-12-12
- Time: 12:00
Confirm? (yes/no)

You: yes
Agent: Your appointment is booked! Your booking ID is CL-1001.

You: Can you also tell me a good pizza place?
Agent: Sorry, I can only help with clinic appointments.

You: exit
Goodbye!
```

### Florist: out of stock, a past date and missing details

```
$ python agent.py florist
Florist Assistant is ready. Type 'exit' to quit.

You: I'd like to order 2 bouquets of tulips
Agent: Sorry, tulips are out of stock right now. We do have Roses, Lilies,
Sunflowers and Orchids. Would you like one of those?

You: ok roses then
Agent: 2 bouquets of Roses are available, $50 in total. What date should we deliver them?

You: 2026-12-01
Agent: 2026-12-01 is in the past. Please pick today (2026-12-11) or a later date.

You: the 14th
Agent: Delivery on 2026-12-14. What is the delivery address?

You: 12 MG Road, Pune
Agent: What name should the order be under?

You: Ankit
Agent: And your phone number?

You: 9123456780
Agent: Here is your order:
- Name: Ankit
- Phone: 9123456780
- Item: 2 x Roses ($50)
- Delivery date: 2026-12-14
- Address: 12 MG Road, Pune
Confirm? (yes/no)

You: yes
Agent: Your order is placed! Your order ID is FL-2001.

You: exit
Goodbye!
```

## Troubleshooting

- **"GROQ_API_KEY is missing"**: you have no `.env` file yet, or the key is empty (see step 3).
- **"Sorry, something went wrong (... tool_use_failed ...)"**: the model sometimes
  writes a broken tool call. Just send your message again. The chat keeps going.
- **Error 429 (rate limit)**: the free tier has a limit per minute. Wait a moment and try again.
