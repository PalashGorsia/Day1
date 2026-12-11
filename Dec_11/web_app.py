"""Zero-dependency HTTP server for the Interactive Booking Agent Web UI & API."""

import argparse
import errno
import json
import sys
import threading
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Optional

import config
from agent.interactive_agent import InteractiveBookingAgent
from agent.llm_client import detect_llm_provider
from backend.database import DatabaseManager


class AgentServerState:
    """Thread-safe container holding the shared DB and InteractiveBookingAgent."""

    def __init__(self, db_path: Optional[Path] = None, runtime_env: str = config.DEFAULT_RUNTIME_ENV):
        self.lock = threading.Lock()
        self.db = DatabaseManager(db_path=db_path)
        self.agent = InteractiveBookingAgent(db=self.db, runtime_env=runtime_env)


def make_handler(state: AgentServerState):
    class BookingAgentHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            # Keep stdout tidy during tests unless debugging
            pass

        def _send_json(self, code: int, payload: Dict[str, Any]) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _send_html(self, html_path: Path) -> None:
            if not html_path.exists():
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "index.html not found"})
                return
            content = html_path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)

        def _read_json_body(self) -> Dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0:
                return {}
            raw = self.rfile.read(length).decode("utf-8")
            return json.loads(raw) if raw.strip() else {}

        def do_GET(self) -> None:
            path = self.path.split("?")[0]
            if path in ("/", "/index.html"):
                self._send_html(config.STATIC_DIR / "index.html")
                return
            if path == "/api/health":
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "status": "ok",
                        "runtime_envs": list(config.VALID_RUNTIME_ENVS),
                        "intelligence_modes": list(config.VALID_INTELLIGENCE_MODES),
                        "configured_llm_provider": detect_llm_provider(),
                        "gemini_model": config.GEMINI_MODEL if config.GEMINI_API_KEY else None,
                    },
                )
                return
            if path == "/api/playbooks":
                with state.lock:
                    playbooks = {
                        k: {
                            "domain": pb.domain,
                            "display_name": pb.display_name,
                            "read_tools": pb.read_tools,
                            "write_tools": pb.write_tools,
                            "required_fields": pb.required_fields,
                            "optional_fields": pb.optional_fields,
                            "validation_loop": pb.validation_loop,
                            "raw_markdown": pb.raw_markdown,
                        }
                        for k, pb in state.agent.playbooks.items()
                    }
                self._send_json(HTTPStatus.OK, {"playbooks": playbooks})
                return
            if path == "/api/snapshot":
                with state.lock:
                    snapshot = state.db.get_snapshot()
                self._send_json(HTTPStatus.OK, snapshot)
                return
            self._send_json(HTTPStatus.NOT_FOUND, {"error": f"Unknown endpoint: {path}"})

        def do_POST(self) -> None:
            path = self.path.split("?")[0]
            try:
                body = self._read_json_body()
            except json.JSONDecodeError as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": f"Invalid JSON: {exc}"})
                return

            if path == "/api/chat":
                message = body.get("message", "")
                session_id = body.get("session_id")
                runtime_env = body.get("runtime_env")
                intelligence_mode = body.get("intelligence_mode")
                with state.lock:
                    resp = state.agent.handle_message(
                        message=message,
                        session_id=session_id,
                        runtime_env=runtime_env,
                        intelligence_mode=intelligence_mode,
                    )
                    payload = resp.to_dict()
                    payload["snapshot"] = state.db.get_snapshot()
                self._send_json(HTTPStatus.OK, payload)
                return

            if path == "/api/reset":
                session_id = body.get("session_id")
                runtime_env = body.get("runtime_env")
                reseed_db = bool(body.get("reseed_db", False))
                with state.lock:
                    if reseed_db:
                        state.db.initialize_and_seed(force_reseed=True)
                    sess = state.agent.get_or_create_session(
                        session_id=session_id,
                        runtime_env=runtime_env,
                    )
                    sess.reset_flow()
                    snapshot = state.db.get_snapshot()
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "status": "reset",
                        "session_id": sess.session_id,
                        "runtime_env": sess.runtime_env,
                        "reseeded_db": reseed_db,
                        "snapshot": snapshot,
                    },
                )
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"error": f"Unknown endpoint: {path}"})

    return BookingAgentHandler


class ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True


def create_app_server(
    host: str = "127.0.0.1",
    port: int = 8000,
    db_path: Optional[Path] = None,
    runtime_env: str = config.DEFAULT_RUNTIME_ENV,
) -> ThreadingHTTPServer:
    state = AgentServerState(db_path=db_path, runtime_env=runtime_env)
    return ReusableThreadingHTTPServer((host, port), make_handler(state))


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the Interactive Booking Agent Web UI.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--env", choices=config.VALID_RUNTIME_ENVS, default=config.DEFAULT_RUNTIME_ENV)
    parser.add_argument("--db", default=str(config.DEFAULT_DB_PATH))
    args = parser.parse_args()

    try:
        server = create_app_server(host=args.host, port=args.port, db_path=Path(args.db), runtime_env=args.env)
    except OSError as exc:
        if exc.errno == errno.EADDRINUSE:
            print(
                f"ERROR: Port {args.port} is already in use (an older web_app.py is likely still running).\n"
                f"Stop the old server first (e.g. `pkill -f web_app.py`) and re-run, or pass `--port {args.port + 1}`.",
                file=sys.stderr,
            )
            sys.exit(1)
        raise

    print(f"Interactive Booking Agent Web UI running at http://{args.host}:{args.port}")
    print(f"Default runtime_env={args.env} | Configured LLM={detect_llm_provider() or 'Local Playbook Engine'} ({config.GEMINI_MODEL if config.GEMINI_API_KEY else 'offline'})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server...")
        server.server_close()


if __name__ == "__main__":
    main()
