"""Console behaviour in main.py (TC-UI-xx). The agent is replaced by a stub."""

import anthropic
import httpx
import pytest

import main
from domains.clinic import CLINIC
from domains.flower_shop import FLOWER_SHOP

REQUEST = httpx.Request("POST", "https://api.anthropic.com/v1/messages")


def api_error(cls, status):
    return cls("boom", response=httpx.Response(status, request=REQUEST), body=None)


class StubAgent:
    """Replies 'echo: <text>', or raises the next queued exception."""
    instances = []

    def __init__(self, domain, verbose=False):
        self.domain, self.verbose = domain, verbose
        self.errors = list(StubAgent.queued_errors)
        self.received = []
        StubAgent.instances.append(self)

    def chat(self, text):
        self.received.append(text)
        if self.errors:
            raise self.errors.pop(0)
        return f"echo: {text}"


@pytest.fixture(autouse=True)
def stub_agent(monkeypatch):
    StubAgent.instances, StubAgent.queued_errors = [], []
    monkeypatch.setattr(main, "BookingAgent", StubAgent)
    monkeypatch.setattr(main.sys, "argv", ["main.py"])
    return StubAgent


def test_tc_ui_01_choice_is_repeated_until_valid(answers):
    state = answers("3", "", "clinic", "2")
    assert main.choose_domain() is FLOWER_SHOP
    assert len(state.prompts) == 4


def test_tc_ui_02_session_greets_then_echoes_and_exits(answers, capsys):
    answers("1", "hello", "exit")
    main.main()
    out = capsys.readouterr().out
    assert CLINIC.name in out and CLINIC.greeting in out
    assert "Agent: echo: hello" in out
    assert "goodbye" in out.lower()


@pytest.mark.parametrize("word", ["exit", "quit", "bye", "EXIT", "  Bye  "])
def test_tc_ui_03_exit_words_end_the_session(answers, word):
    answers("1", word)
    main.main()
    assert StubAgent.instances[0].received == []


def test_tc_ui_04_blank_lines_are_ignored(answers):
    answers("1", "", "   ", "hi", "exit")
    main.main()
    assert StubAgent.instances[0].received == ["hi"]


@pytest.mark.parametrize("exc", [EOFError(), KeyboardInterrupt()])
def test_tc_ui_05_ctrl_c_or_end_of_input_exits_cleanly(answers, capsys, exc):
    answers("2", exc)
    main.main()
    assert "Goodbye" in capsys.readouterr().out


def test_tc_ui_06_verbose_flag_is_passed_to_the_agent(answers, monkeypatch):
    monkeypatch.setattr(main.sys, "argv", ["main.py", "--verbose"])
    answers("1", "exit")
    main.main()
    assert StubAgent.instances[0].verbose is True


def test_tc_ui_07_bad_credentials_explain_how_to_sign_in_and_exit(answers, capsys):
    StubAgent.queued_errors = [api_error(anthropic.AuthenticationError, 401)]
    answers("1", "hi")  # no further input: the app must exit by itself
    main.main()
    out = capsys.readouterr().out
    assert "ant auth login" in out and "ANTHROPIC_API_KEY" in out


def test_tc_ui_08_rate_limit_keeps_the_session_going(answers, capsys):
    StubAgent.queued_errors = [api_error(anthropic.RateLimitError, 429)]
    answers("1", "hi", "hi again", "exit")
    main.main()
    out = capsys.readouterr().out
    assert "busy" in out and "echo: hi again" in out


def test_tc_ui_09_other_api_errors_exit_with_the_status(answers, capsys):
    StubAgent.queued_errors = [api_error(anthropic.InternalServerError, 500)]
    answers("1", "hi")
    main.main()
    assert "500" in capsys.readouterr().out


def test_tc_ui_10_network_errors_exit_with_a_message(answers, capsys):
    StubAgent.queued_errors = [anthropic.APIConnectionError(request=REQUEST)]
    answers("1", "hi")
    main.main()
    assert "internet connection" in capsys.readouterr().out
