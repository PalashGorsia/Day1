"""
Interactive booking agent.

    python agent.py clinic     -> book doctor appointments
    python agent.py florist    -> book flower orders

The big idea:
    LLM   = the BRAIN -> understands what the user wants and decides what to do next
    tools = the HANDS -> read real data and take real actions (see tools.py)
    brain + tools = an AGENT
"""

import datetime
import os
import sys

from agents import Agent, OpenAIChatCompletionsModel, Runner, set_tracing_disabled
from dotenv import load_dotenv
from openai import AsyncOpenAI

import tools

# ---------- Settings from the .env file ----------
load_dotenv()
GROQ_API_KEY = os.getenv("GROQ_API_KEY")
MODEL_NAME = os.getenv("MODEL_NAME", "llama-3.3-70b-versatile")
if not GROQ_API_KEY:
    sys.exit("GROQ_API_KEY is missing. Copy .env.example to .env and paste your Groq key into it.")

# Tracing sends run logs to OpenAI. We don't have an OpenAI key, so switch it off.
set_tracing_disabled(True)

# ---------- The BRAIN: an LLM on Groq, reached through its OpenAI-compatible API ----------
client = AsyncOpenAI(base_url="https://api.groq.com/openai/v1", api_key=GROQ_API_KEY)
model = OpenAIChatCompletionsModel(model=MODEL_NAME, openai_client=client)

# ---------- Instructions: how the brain should behave ----------
today = datetime.date.today()

COMMON_RULES = f"""
Today is {today:%A, %Y-%m-%d}. Always pass dates to tools as YYYY-MM-DD
(turn words like "tomorrow" or "next Monday" into a real date).

Rules:
1. Work out what the user wants: make a booking, check availability, or cancel.
   Words like "order", "book" or "reserve" mean a new booking. If it is unclear, ask.
2. Collect every required detail. If one is missing, ask for it. Ask ONE question at a time.
   Never guess or make up a detail.
3. Always use your tools for real data. Never invent slots, stock, prices or booking IDs.
4. If a tool reports a problem (past date, taken slot, unknown name, not enough stock),
   explain it in simple words and suggest alternatives that the tools gave you.
5. Before booking, show a short summary of all the details and end with exactly:
   Confirm? (yes/no)
   Call the booking tool ONLY after the user replies "yes". If they say "no", ask what to change.
6. After booking, give the user their booking ID.
7. To cancel, ask for the booking ID, then use the cancel tool.
8. Politely refuse anything that is not about this business.
Keep replies short and friendly.
"""

clinic_agent = Agent(
    name="Clinic Assistant",
    instructions=(
        "You are the booking assistant for a medical clinic. You help people book, check "
        "and cancel doctor appointments.\n"
        "Required details for a booking: patient name, phone number, doctor, date, time slot.\n"
        "Use list_doctors to see doctors, check_slots to see free times, book_appointment "
        "to book and cancel_appointment to cancel. Booking IDs look like CL-1001.\n"
        + COMMON_RULES
    ),
    tools=[tools.list_doctors, tools.check_slots, tools.book_appointment, tools.cancel_appointment],
    model=model,
)

florist_agent = Agent(
    name="Florist Assistant",
    instructions=(
        "You are the ordering assistant for a flower shop. You help people order, check "
        "and cancel flower orders.\n"
        "Required details for an order: customer name, phone number, item, quantity, "
        "delivery date, delivery address.\n"
        "Use list_items to see items, prices and stock, check_stock to check a quantity, "
        "place_order to order and cancel_order to cancel. Order IDs look like FL-2001.\n"
        + COMMON_RULES
    ),
    tools=[tools.list_items, tools.check_stock, tools.place_order, tools.cancel_order],
    model=model,
)

AGENTS = {"clinic": clinic_agent, "florist": florist_agent}


# ---------- The chat loop ----------
def main():
    mode = sys.argv[1].lower() if len(sys.argv) > 1 else ""
    if mode not in AGENTS:
        sys.exit("Usage: python agent.py clinic   OR   python agent.py florist")
    agent = AGENTS[mode]
    print(f"{agent.name} is ready. Type 'exit' to quit.\n")

    history = []  # the conversation memory
    while True:
        try:
            user_input = input("You: ").strip()
        except (KeyboardInterrupt, EOFError):  # Ctrl+C / Ctrl+D
            user_input = "exit"
        if user_input.lower() == "exit":
            print("Goodbye!")
            break
        if not user_input:
            continue

        history.append({"role": "user", "content": user_input})
        try:
            # The brain reads the whole conversation, calls tools if needed, and replies.
            result = Runner.run_sync(agent, history)
        except Exception as error:
            history.pop()  # forget the message that failed so the chat can go on
            print(f"Agent: Sorry, something went wrong ({error}). Please try again.\n")
            continue

        # Remember everything so far: user messages, tool calls, tool results and replies.
        history = result.to_input_list()
        print(f"Agent: {result.final_output}\n")


if __name__ == "__main__":
    main()
