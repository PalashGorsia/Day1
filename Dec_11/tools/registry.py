"""Tool definition, schema export, execution, and trace logging."""

import time
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional


@dataclass
class ToolDefinition:
    name: str
    domain: str  # "clinic" | "florist" | "common"
    category: str  # "read" | "write"
    description: str
    parameters: Dict[str, Any]
    handler: Callable[..., Dict[str, Any]]


@dataclass
class ToolTraceEntry:
    tool_name: str
    domain: str
    category: str
    arguments: Dict[str, Any]
    success: bool
    result: Dict[str, Any]
    duration_ms: float


class ToolRegistry:
    """Central registry for backend data-access (read) and booking (write) tools."""

    def __init__(self):
        self._tools: Dict[str, ToolDefinition] = {}
        self.trace_log: List[Dict[str, Any]] = []

    def register(self, tool: ToolDefinition) -> None:
        self._tools[tool.name] = tool

    def get(self, name: str) -> Optional[ToolDefinition]:
        return self._tools.get(name)

    def list_tools(self, domain: Optional[str] = None) -> List[ToolDefinition]:
        if not domain or domain == "auto":
            return list(self._tools.values())
        return [t for t in self._tools.values() if t.domain in (domain, "common")]

    def to_openai_schemas(self, domain: Optional[str] = None) -> List[Dict[str, Any]]:
        return [
            {
                "type": "function",
                "function": {
                    "name": t.name,
                    "description": f"[{t.domain.upper()} | {t.category.upper()}] {t.description}",
                    "parameters": t.parameters,
                },
            }
            for t in self.list_tools(domain)
        ]

    @staticmethod
    def _to_gemini_schema(node: Any) -> Any:
        if isinstance(node, dict):
            converted: Dict[str, Any] = {}
            for k, v in node.items():
                if k == "type" and isinstance(v, str):
                    converted[k] = v.upper()
                else:
                    converted[k] = ToolRegistry._to_gemini_schema(v)
            if converted.get("type") == "OBJECT" and "properties" not in converted:
                converted["properties"] = {}
            return converted
        if isinstance(node, list):
            return [ToolRegistry._to_gemini_schema(item) for item in node]
        return node

    def to_gemini_declarations(self, domain: Optional[str] = None) -> List[Dict[str, Any]]:
        return [
            {
                "name": t.name,
                "description": f"[{t.domain.upper()} | {t.category.upper()}] {t.description}",
                "parameters": self._to_gemini_schema(t.parameters),
            }
            for t in self.list_tools(domain)
        ]

    def execute(self, name: str, arguments: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        args = dict(arguments or {})
        tool = self._tools.get(name)
        if not tool:
            err = {"status": "error", "error": f"Unknown tool: '{name}'"}
            self.trace_log.append(
                {
                    "tool_name": name,
                    "domain": "unknown",
                    "category": "unknown",
                    "arguments": args,
                    "success": False,
                    "result": err,
                    "duration_ms": 0.0,
                }
            )
            return err

        start = time.perf_counter()
        try:
            result = tool.handler(**args)
            success = result.get("status") != "error"
        except TypeError as exc:
            result = {"status": "error", "error": f"Invalid arguments for {name}: {exc}"}
            success = False
        except Exception as exc:
            result = {"status": "error", "error": f"Tool {name} failed: {exc}"}
            success = False
        duration_ms = round((time.perf_counter() - start) * 1000.0, 2)

        self.trace_log.append(
            {
                "tool_name": tool.name,
                "domain": tool.domain,
                "category": tool.category,
                "arguments": args,
                "success": success,
                "result": result,
                "duration_ms": duration_ms,
            }
        )
        return result

    def pop_recent_trace(self, since_index: int) -> List[Dict[str, Any]]:
        return self.trace_log[since_index:]
