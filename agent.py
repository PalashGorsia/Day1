"""The booking agent: one generic tool-use loop that works for any Domain.

How an agent works, in one picture:

    user message
        |
        v
    Claude  --(stop_reason == "tool_use")-->  run the Python function(s)
        ^                                              |
        +-------------- tool_result -------------------+
        |
    (stop_reason == "end_turn")  -->  print Claude's reply, wait for the user

Claude decides *which* tool to call and with what arguments; your code runs it
and sends the result back. That loop is the whole "agent".
"""

import json

import anthropic

from domain import Domain

MODEL = "claude-opus-5-5"
MAX_TOOL_ROUNDS = 10  # safety cap on tool calls per user message


class BookingAgent:
    def __init__(self, domain: Domain, verbose: bool = False):
        self.domain = domain
        self.verbose = verbose
        # Reads ANTHROPIC_API_KEY, or a profile saved by `ant auth login`.
        self.client = anthropic.Anthropic()
        # The API is stateless: we keep the whole conversation and resend it.
        self.messages: list[dict] = []

    # ---------- public ----------

    def chat(self, user_text: str) -> str:
        """Handle one user message; returns the agent's reply text."""
        self.messages.append({"role": "user", "content": user_text})

        for _ in range(MAX_TOOL_ROUNDS):
            response = self._call_claude()

            # Always keep the full content (text, tool_use and thinking blocks).
            self.messages.append({"role": "assistant", "content": response.content})

            if response.stop_reason == "tool_use":
                tool_results = self._run_tools(response.content)
                # All results go back together in ONE user message.
                self.messages.append({"role": "user", "content": tool_results})
                continue

            if response.stop_reason == "refusal":
                return "Sorry, I can't help with that request."
            if response.stop_reason == "max_tokens":
                return self._text_of(response) + "\n[reply was cut off]"
            return self._text_of(response)  # end_turn

        return "Sorry, that took too many steps. Could you rephrase what you need?"

    # ---------- internals ----------

    def _call_claude(self):
        return self.client.beta.messages.create(
            model=MODEL,
            max_tokens=16000,
            system=self.domain.system_prompt,
            tools=self.domain.tools,
            messages=self.messages,
            output_config={"effort": "medium"},
            # If a safety classifier declines, the API retries on a suitable
            # model inside the same call instead of just stopping.
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )

    def _run_tools(self, content) -> list[dict]:
        results = []
        for block in content:
            if block.type != "tool_use":
                continue
            if self.verbose:
                print(f"  [tool] {block.name}({json.dumps(block.input)})")

            if block.name in self.domain.needs_confirmation and not self._confirm(block.name, block.input):
                output, is_error = {"declined": True, "note": "The user said no at the confirmation prompt."}, False
            else:
                output, is_error = self._execute(block.name, block.input)

            if self.verbose:
                print(f"  [result] {json.dumps(output)[:300]}")
            results.append({
                "type": "tool_result",
                "tool_use_id": block.id,
                "content": json.dumps(output),
                "is_error": is_error,
            })
        return results

    def _execute(self, name: str, args: dict) -> tuple[dict, bool]:
        handler = self.domain.handlers.get(name)
        if handler is None:
            return {"error": f"Unknown tool '{name}'."}, True
        try:
            return handler(**args), False
        except (ValueError, KeyError, TypeError) as e:
            # Send the problem back to Claude so it can fix the call or ask the user.
            return {"error": str(e)}, True

    @staticmethod
    def _confirm(name: str, args: dict) -> bool:
        """Human-in-the-loop: data-changing tools need an explicit yes on the console."""
        print(f"\n  --- Please confirm: {name.replace('_', ' ')} ---")
        for key, value in args.items():
            if isinstance(value, list):
                value = ", ".join(f"{i.get('quantity')} x {i.get('product_id')}" for i in value)
            print(f"  {key.replace('_', ' '):>17}: {value}")
        answer = input("  Proceed? [y/N]: ").strip().lower()
        print()
        return answer in ("y", "yes")

    @staticmethod
    def _text_of(response) -> str:
        return "\n".join(b.text for b in response.content if b.type == "text").strip()
