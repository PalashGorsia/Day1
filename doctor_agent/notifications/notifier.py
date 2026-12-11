"""Where reminders go: the outbox/ folder by default, or real email when SMTP is configured."""

import smtplib
from abc import ABC, abstractmethod
from datetime import datetime
from email.message import EmailMessage
from pathlib import Path

from ..config import Settings, SmtpSettings


class Notifier(ABC):
    @abstractmethod
    def send(self, to: str, subject: str, body: str) -> None: ...


class OutboxNotifier(Notifier):
    """Writes each message to a text file, so reminders can be checked without an email server."""

    def __init__(self, folder: str = "outbox"):
        self.folder = Path(folder)

    def send(self, to: str, subject: str, body: str) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
        (self.folder / f"{stamp}.txt").write_text(f"To: {to}\nSubject: {subject}\n\n{body}")


class SmtpNotifier(Notifier):
    def __init__(self, smtp: SmtpSettings):
        self.smtp = smtp

    def send(self, to: str, subject: str, body: str) -> None:
        msg = EmailMessage()
        msg["From"], msg["To"], msg["Subject"] = self.smtp.sender, to, subject
        msg.set_content(body)
        with smtplib.SMTP(self.smtp.host, self.smtp.port) as server:
            server.starttls()
            if self.smtp.user:
                server.login(self.smtp.user, self.smtp.password or "")
            server.send_message(msg)


def build_notifier(settings: Settings) -> Notifier:
    return SmtpNotifier(settings.smtp) if settings.smtp else OutboxNotifier(settings.outbox_dir)
