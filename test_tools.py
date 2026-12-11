"""Checks the MCP server over stdio, without calling Claude.

    python test_tools.py
Uses a throw-away database, so real bookings are not touched.
"""

import asyncio
import json
import os
import sys
import tempfile
from datetime import date, timedelta
from pathlib import Path

from mcp import ClientSession
from mcp.client.stdio import StdioServerParameters, stdio_client

HERE = Path(__file__).resolve().parent


async def call(session, name, **args):
    r = await session.call_tool(name, args)
    text = "\n".join(c.text for c in r.content if c.type == "text")
    return r.is_error, (json.loads(text) if not r.is_error else text)


def next_weekday(names):
    d = date.today() + timedelta(days=1)
    while d.strftime("%a") not in names:
        d += timedelta(days=1)
    return d.isoformat()


async def check(app, expect_tools):
    tmp = tempfile.mkdtemp()
    # Run the server against a copy of the data folder so tests don't write to data/bookings.db.
    for f in ("clinics.json", "florist.json"):
        (Path(tmp) / f).write_text((HERE / "data" / f).read_text())
    code = (f"import providers; from pathlib import Path; providers.DATA_DIR=Path({tmp!r}); "
            f"providers.DB_PATH=providers.DATA_DIR/'bookings.db'; import runpy; "
            f"runpy.run_path('server.py', run_name='__main__')")
    params = StdioServerParameters(command=sys.executable, args=["-c", code],
                                   env={**os.environ, "BOOKING_APP": app}, cwd=str(HERE / "mcp_server"))
    async with stdio_client(params) as (r, w):
        async with ClientSession(r, w) as s:
            await s.initialize()
            names = {t.name for t in (await s.list_tools()).tools}
            assert names == expect_tools, (app, names)
            print(f"[{app}] tools ok: {len(names)}")

            err, ctx = await call(s, "get_runtime_context")
            assert not err and ctx["app"] == app

            if "book_appointment" in names:
                err, cl = await call(s, "search_clinics", city="pune", specialty="dent")
                assert not err and [c["id"] for c in cl["clinics"]] == ["CL-002"]
                day = next_weekday(["Tue", "Thu", "Sat"])
                err, slots = await call(s, "get_free_slots", doctor_id="DR-201", date=day)
                assert not err and slots["slots"], slots
                t = slots["slots"][0]
                err, appt = await call(s, "book_appointment", doctor_id="DR-201", date=day, time=t,
                                       patient_name="Test Patient", patient_phone="9876543210", reason="checkup")
                assert not err and appt["ref"].startswith("APT-")
                err, msg = await call(s, "book_appointment", doctor_id="DR-201", date=day, time=t,
                                      patient_name="Other", patient_phone="9876543211")
                assert err and "not a free slot" in msg, msg
                err, slots2 = await call(s, "get_free_slots", doctor_id="DR-201", date=day)
                assert t not in slots2["slots"]
                err, msg = await call(s, "get_free_slots", doctor_id="DR-201", date="2020-01-01")
                assert err and "past" in msg
                err, c = await call(s, "cancel_appointment", reference=appt["ref"])
                assert not err and c["status"] == "cancelled"
                print(f"[{app}] clinic flow ok: booked {appt['ref']} {day} {t}, double-booking refused, cancelled")

            if "place_flower_order" in names:
                err, cat = await call(s, "list_flower_products", occasion="birthday", max_price=1000)
                assert not err and all(p["price"] <= 1000 for p in cat["products"])
                day = (date.today() + timedelta(days=2)).isoformat()
                err, win = await call(s, "get_delivery_windows", date=day)
                assert not err and all(w["available"] for w in win["windows"])
                err, order = await call(s, "place_flower_order", product_id="FL-04", quantity=2,
                                        customer_name="Test Buyer", customer_phone="9876500000",
                                        recipient_name="Friend", delivery_address="5 Baner Road, Pune",
                                        delivery_date=day, delivery_window="evening", card_message="Happy birthday")
                assert not err and order["total"] == 799 * 2 + 99, order
                err, msg = await call(s, "place_flower_order", product_id="FL-04", quantity=1,
                                      customer_name="X", customer_phone="9876500000", recipient_name="Y",
                                      delivery_address="1 Street, Delhi", delivery_date=day, delivery_window="morning")
                assert err and "deliver only" in msg, msg
                err, msg = await call(s, "place_flower_order", product_id="FL-05", quantity=99,
                                      customer_name="X", customer_phone="9876500000", recipient_name="Y",
                                      delivery_address="1 Street, Pune", delivery_date=day, delivery_window="morning")
                assert err and "left" in msg, msg
                print(f"[{app}] florist flow ok: ordered {order['ref']} total {order['total']}, "
                      "out-of-area and out-of-stock refused")


CLINIC = {"get_runtime_context", "search_clinics", "list_doctors", "get_free_slots",
          "book_appointment", "get_appointment", "cancel_appointment"}
FLORIST = {"get_runtime_context", "list_flower_products", "get_delivery_windows",
           "place_flower_order", "get_flower_order"}


async def main():
    await check("clinic", CLINIC)
    await check("florist", FLORIST)
    await check("auto", CLINIC | FLORIST)
    print("all checks passed")


asyncio.run(main())
