"""Send reminders for appointments starting in the next N hours (default 24).

Each appointment is reminded once; rescheduling resets that so the new time gets a reminder.

    python reminders.py                 # run once
    python reminders.py --hours 2       # different window
    python reminders.py --every 15      # keep running, check every 15 minutes

Or schedule the one-shot form with cron, e.g. every 30 minutes:
    */30 * * * * cd /path/to/Day1 && .venv/bin/python reminders.py
"""

import argparse
import time

from ..config import load_settings
from ..container import build_container


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--hours", type=int, default=24, help="reminder window in hours")
    parser.add_argument("--every", type=int, help="repeat every N minutes instead of running once")
    args = parser.parse_args()

    app = build_container(load_settings())
    while True:
        sent = app.reminders.send_due(within_hours=args.hours)
        for appt in sent:
            print(f"[reminder] #{appt.id} {appt.doctor_name} {appt.start_at:%Y-%m-%d %H:%M} -> {appt.patient_email}")
        print(f"Sent {len(sent)} reminder(s).")
        if not args.every:
            break
        time.sleep(args.every * 60)
