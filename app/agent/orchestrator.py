from typing import Any

import httpx

from app.agent.gemini_agent import GeminiAgent
from app.agent.mock_agent import MockAgent
from app.agent.registry import BusinessRegistry
from app.agent.tools import UnifiedToolbox
from app.config import settings
from app.services.clinic_service import ClinicService
from app.services.flower_service import FlowerService


class AgentOrchestrator:
    """Unified entry point that manages sessions, BusinessRegistry, and Gemini/Mock routing."""

    def __init__(
        self,
        db_path: str | None = None,
        force_mock: bool = False,
        businesses_config_path: str | None = None,
        http_transport: httpx.BaseTransport | None = None,
    ) -> None:
        self.clinic_service = ClinicService(db_path=db_path)
        self.flower_service = FlowerService(db_path=db_path)
        self.toolbox = UnifiedToolbox(self.clinic_service, self.flower_service)
        self.registry = BusinessRegistry(
            clinic_service=self.clinic_service,
            flower_service=self.flower_service,
            config_path=businesses_config_path,
            http_transport=http_transport,
        )
        self.mock_agent = MockAgent(self.toolbox, self.registry)
        self.gemini_agent: GeminiAgent | None = None
        if not force_mock and settings.use_gemini:
            try:
                self.gemini_agent = GeminiAgent(self.registry)
            except Exception:
                self.gemini_agent = None

        self._sessions: dict[str, list[dict[str, str]]] = {}

    @property
    def active_mode(self) -> str:
        return "gemini" if self.gemini_agent is not None else "mock"

    def get_history(self, session_id: str) -> list[dict[str, str]]:
        return list(self._sessions.get(session_id, []))

    def clear_session(self, session_id: str) -> None:
        self._sessions.pop(session_id, None)
        self.mock_agent._drafts.pop(session_id, None)

    def chat(self, session_id: str, message: str) -> dict[str, Any]:
        history = self._sessions.setdefault(session_id, [])

        if self.gemini_agent is not None:
            try:
                result = self.gemini_agent.run_turn(user_message=message, history=history)
            except Exception as exc:
                result = self.mock_agent.run_turn(
                    user_message=message, history=history, session_id=session_id
                )
                result["fallback_reason"] = str(exc)
        else:
            result = self.mock_agent.run_turn(
                user_message=message, history=history, session_id=session_id
            )

        history.append({"role": "user", "content": message})
        history.append({"role": "assistant", "content": result["reply"]})
        if len(history) > 20:
            self._sessions[session_id] = history[-20:]

        return result
