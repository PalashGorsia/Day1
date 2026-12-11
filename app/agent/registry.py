import json
from pathlib import Path
from typing import Any

import httpx

from app.config import settings
from app.services.clinic_service import ClinicService
from app.services.flower_service import FlowerService
from app.services.http_adapter import HttpBusinessAdapter


class BusinessRegistry:
    """Loads business configs and dispatches tools dynamically to local or HTTP backends."""

    def __init__(
        self,
        clinic_service: ClinicService,
        flower_service: FlowerService,
        config_path: str | None = None,
        http_transport: httpx.BaseTransport | None = None,
    ) -> None:
        self.config_path = Path(config_path or settings.businesses_config_path)
        self._http_transport = http_transport
        self._local_services: dict[str, Any] = {
            "clinic": clinic_service,
            "flower": flower_service,
        }
        self._businesses: dict[str, dict[str, Any]] = {}
        self._tool_index: dict[str, tuple[str, dict[str, Any]]] = {}
        self._http_adapters: dict[str, HttpBusinessAdapter] = {}
        self.reload()

    def reload(self) -> None:
        self._businesses.clear()
        self._tool_index.clear()
        self._http_adapters.clear()

        if not self.config_path.exists():
            return

        data = json.loads(self.config_path.read_text(encoding="utf-8"))
        for biz in data.get("businesses", []):
            self._index_business(biz)

    def _index_business(self, biz: dict[str, Any]) -> None:
        biz_id = biz["id"]
        self._businesses[biz_id] = biz
        if biz.get("adapter") == "http":
            self._http_adapters[biz_id] = HttpBusinessAdapter(
                base_url=biz["base_url"],
                auth_header_env=biz.get("auth_header_env", ""),
                transport=self._http_transport,
            )
        for tool in biz.get("tools", []):
            self._tool_index[tool["name"]] = (biz_id, tool)

    def list_businesses(self) -> list[dict[str, Any]]:
        return list(self._businesses.values())

    def get_business(self, biz_id: str) -> dict[str, Any] | None:
        return self._businesses.get(biz_id)

    def register_business(self, biz: dict[str, Any], persist: bool = True) -> dict[str, Any]:
        """Register or update a business dynamically at runtime."""
        if "id" not in biz or "name" not in biz:
            raise ValueError("Business config must include 'id' and 'name'.")
        self._index_business(biz)
        if persist:
            payload = {"businesses": list(self._businesses.values())}
            self.config_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        return biz

    def build_system_prompt(self) -> str:
        lines = [
            "You are a unified AI booking and order assistant. You support the following businesses:",
        ]
        for idx, biz in enumerate(self._businesses.values(), start=1):
            ref_note = f" (references start with `{biz['ref_prefix']}-`)" if biz.get("ref_prefix") else ""
            lines.append(f"{idx}. **{biz['name']}** (`{biz['id']}`){ref_note}: {biz.get('description', '')}")

        lines.extend([
            "",
            "Guidelines:",
            "- Identify which business the customer is asking about. If ambiguous, ask a brief clarifying question.",
            "- Collect any required tool parameters before calling mutating tools (booking, placing orders, etc.).",
            "- Always confirm reference IDs and key details after completing an action.",
            "- Be warm, concise, and helpful.",
        ])
        return "\n".join(lines)

    def get_gemini_declarations(self) -> list[Any]:
        """Build Gemini FunctionDeclaration objects dynamically from businesses.json."""
        from google.genai import types

        declarations = []
        for _biz_id, tool_cfg in self._tool_index.values():
            props = {}
            for param_name, param_spec in tool_cfg.get("parameters", {}).items():
                ptype = param_spec.get("type", "string").upper()
                props[param_name] = types.Schema(
                    type=ptype,
                    description=param_spec.get("description", ""),
                )
            declarations.append(
                types.FunctionDeclaration(
                    name=tool_cfg["name"],
                    description=tool_cfg.get("description", ""),
                    parameters=types.Schema(
                        type="OBJECT",
                        properties=props,
                        required=tool_cfg.get("required", []),
                    ),
                )
            )
        return declarations

    def execute_tool(self, tool_name: str, args: dict[str, Any]) -> tuple[str, dict[str, Any]]:
        """Execute a tool dynamically and return (business_id, result)."""
        entry = self._tool_index.get(tool_name)
        if not entry:
            return "general", {"ok": False, "message": f"Unknown tool: {tool_name}"}

        biz_id, tool_cfg = entry
        biz = self._businesses[biz_id]

        if biz.get("adapter") == "http":
            adapter = self._http_adapters[biz_id]
            return biz_id, adapter.execute(tool_cfg, args)

        service_key = biz.get("local_service", biz_id)
        service = self._local_services.get(service_key)
        if not service:
            return biz_id, {"ok": False, "message": f"Local service '{service_key}' is not registered."}

        action_name = tool_cfg.get("action", tool_name)
        method = getattr(service, action_name, None)
        if not callable(method):
            return biz_id, {"ok": False, "message": f"Action '{action_name}' not found on '{service_key}'."}

        raw = method(**args)
        if isinstance(raw, list):
            return biz_id, {"ok": True, "items": raw}
        return biz_id, raw
