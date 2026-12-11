"""A friendly chatbot agent built with Google ADK and Gemini."""

import ast
import operator
import os
from datetime import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from google.adk.agents import Agent


def get_current_time(timezone: str = "Asia/Kolkata") -> dict:
    """Returns the current date and time in a timezone.

    Args:
        timezone: IANA timezone name, for example "Asia/Kolkata", "Europe/London" or "America/New_York".

    Returns:
        dict: status and the current time, or an error message.
    """
    try:
        now = datetime.now(ZoneInfo(timezone))
    except ZoneInfoNotFoundError:
        return {"status": "error", "error_message": f"Unknown timezone: {timezone}"}
    return {"status": "success", "time": now.strftime("%A, %d %B %Y, %I:%M %p"), "timezone": timezone}


_OPERATORS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
    ast.USub: operator.neg,
    ast.UAdd: operator.pos,
}


def _evaluate(node):
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return node.value
    if isinstance(node, ast.BinOp) and type(node.op) in _OPERATORS:
        if isinstance(node.op, ast.Pow) and abs(_evaluate(node.right)) > 1000:
            raise ValueError("Exponent is too large (max 1000)")
        return _OPERATORS[type(node.op)](_evaluate(node.left), _evaluate(node.right))
    if isinstance(node, ast.UnaryOp) and type(node.op) in _OPERATORS:
        return _OPERATORS[type(node.op)](_evaluate(node.operand))
    raise ValueError("Only numbers and + - * / // % ** are allowed")


def calculator(expression: str) -> dict:
    """Calculates a math expression exactly, for example "25 * 4 + 10" or "2 ** 10".

    Args:
        expression: The math expression to calculate.

    Returns:
        dict: status and the result, or an error message.
    """
    try:
        result = _evaluate(ast.parse(expression, mode="eval").body)
    except (ValueError, SyntaxError, ZeroDivisionError, OverflowError) as error:
        return {"status": "error", "error_message": str(error)}
    return {"status": "success", "result": result}


root_agent = Agent(
    name="chatbot_agent",
    model=os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite"),
    description="A friendly chatbot that can tell the time and do math.",
    instruction=(
        "You are a friendly, helpful chatbot. Answer clearly and simply. "
        "Use the get_current_time tool when the user asks about the time or date, "
        "and the calculator tool for any math instead of calculating in your head. "
        "If a tool returns an error, explain it to the user in simple words."
    ),
    tools=[get_current_time, calculator],
)
