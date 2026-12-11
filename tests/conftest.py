from datetime import datetime

import pytest

from doctor_agent.container import build_container
from doctor_agent.storage import connect

# Monday 14 Dec 2026, 08:00. Dr. Asha Mehta (id 1) works Mon 09:00-13:00.
NOW = datetime(2026, 12, 14, 8, 0)
EMAIL = "ravi@example.com"


class FakeNotifier:
    def __init__(self):
        self.sent = []

    def send(self, to, subject, body):
        self.sent.append((to, subject))


class Clock:
    """A clock the test can move."""

    def __init__(self, now: datetime):
        self.now = now

    def __call__(self) -> datetime:
        return self.now


@pytest.fixture
def clock():
    return Clock(NOW)


@pytest.fixture
def notifier():
    return FakeNotifier()


@pytest.fixture
def app(tmp_path, notifier, clock):
    return build_container(conn=connect(str(tmp_path / "test.db")), notifier=notifier, clock=clock)
