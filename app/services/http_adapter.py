import os
from typing import Any

import httpx


class HttpBusinessAdapter:
    """Generic HTTP/REST adapter for connecting any external business backend."""

    def __init__(
        self,
        base_url: str,
        auth_header_env: str = "",
        timeout_seconds: float = 10.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.auth_header_env = auth_header_env
        self.timeout_seconds = timeout_seconds
        self._transport = transport

    def _headers(self) -> dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if self.auth_header_env:
            token = os.getenv(self.auth_header_env, "").strip()
            if token:
                headers["Authorization"] = token if token.startswith("Bearer ") else f"Bearer {token}"
        return headers

    def execute(self, tool_cfg: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
        method = tool_cfg.get("http_method", "POST").upper()
        path_template = tool_cfg.get("http_path", "/")
        try:
            formatted_path = path_template.format(**args)
        except KeyError as missing:
            return {"ok": False, "message": f"Missing path parameter: {missing}"}

        url = f"{self.base_url}{formatted_path}"
        with httpx.Client(timeout=self.timeout_seconds, transport=self._transport) as client:
            if method == "GET":
                resp = client.get(url, params=args, headers=self._headers())
            else:
                resp = client.request(method, url, json=args, headers=self._headers())

        try:
            data = resp.json()
        except Exception:
            data = {"raw": resp.text}

        if resp.status_code >= 400:
            msg = data.get("message") if isinstance(data, dict) else resp.text
            return {"ok": False, "status_code": resp.status_code, "message": msg or "External API error"}

        if isinstance(data, dict):
            data.setdefault("ok", True)
            return data
        return {"ok": True, "data": data}
