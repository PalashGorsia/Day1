"""Read (catalog/stock/delivery lookup) and Write (order/cancel) tools for the Florist domain."""

import datetime
import uuid
from typing import Any, Dict, List, Optional

from backend.database import DatabaseManager, DELIVERY_WINDOWS
from backend.validators import (
    validate_address,
    validate_date_format,
    validate_name,
    validate_phone,
)
from tools.registry import ToolDefinition, ToolRegistry


def register_florist_tools(registry: ToolRegistry, db: DatabaseManager) -> None:
    """Register all florist read and write tools into the registry."""

    def get_flower_catalog(
        query: Optional[str] = None,
        in_stock_only: bool = False,
    ) -> Dict[str, Any]:
        sql = "SELECT * FROM flowers WHERE 1=1"
        params: List[Any] = []
        if in_stock_only:
            sql += " AND stock_qty > 0"
        if query:
            q = f"%{query.strip().lower()}%"
            sql += " AND (LOWER(name) LIKE ? OR LOWER(color) LIKE ? OR LOWER(category) LIKE ? OR LOWER(description) LIKE ?)"
            params.extend([q, q, q, q])
        sql += " ORDER BY id"

        with db.connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        flowers = [dict(r) for r in rows]
        return {
            "status": "ok",
            "count": len(flowers),
            "flowers": flowers,
        }

    def check_flower_stock(
        flower_name: Optional[str] = None,
        flower_id: Optional[int] = None,
        quantity: int = 1,
    ) -> Dict[str, Any]:
        with db.connect() as conn:
            row = None
            if flower_id is not None:
                row = conn.execute(
                    "SELECT * FROM flowers WHERE id = ?", (int(flower_id),)
                ).fetchone()
            elif flower_name:
                q = flower_name.strip().lower()
                row = conn.execute(
                    "SELECT * FROM flowers WHERE LOWER(name) LIKE ? ORDER BY id LIMIT 1",
                    (f"%{q}%",),
                ).fetchone()
            if not row:
                alternatives = [
                    dict(r)
                    for r in conn.execute(
                        "SELECT id, name, unit_price, stock_qty FROM flowers WHERE stock_qty > 0 ORDER BY id"
                    ).fetchall()
                ]
                return {
                    "status": "error",
                    "available": False,
                    "error": f"Flower '{flower_name or flower_id}' not found in catalog.",
                    "alternatives": alternatives,
                }

            qty = int(quantity)
            available = qty > 0 and row["stock_qty"] >= qty
            alternatives = []
            if not available:
                alternatives = [
                    dict(r)
                    for r in conn.execute(
                        "SELECT id, name, unit_price, stock_qty FROM flowers WHERE stock_qty > 0 ORDER BY id"
                    ).fetchall()
                ]
            return {
                "status": "ok",
                "available": available,
                "flower": dict(row),
                "requested_quantity": qty,
                "stock_qty": row["stock_qty"],
                "alternatives": alternatives,
            }

    def get_delivery_slots(slot_date: Optional[str] = None) -> Dict[str, Any]:
        today_str = datetime.date.today().isoformat()
        sql = """
            SELECT * FROM delivery_slots
            WHERE slot_date >= ? AND capacity_remaining > 0
        """
        params: List[Any] = [today_str]
        if slot_date:
            sql += " AND slot_date = ?"
            params.append(slot_date.strip())
        sql += " ORDER BY slot_date, id"

        with db.connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        slots = [dict(r) for r in rows]
        return {
            "status": "ok",
            "count": len(slots),
            "slots": slots,
        }

    def get_flower_orders(
        customer_name: Optional[str] = None,
        order_code: Optional[str] = None,
    ) -> Dict[str, Any]:
        sql = "SELECT * FROM flower_orders WHERE 1=1"
        params: List[Any] = []
        if customer_name:
            sql += " AND LOWER(customer_name) LIKE ?"
            params.append(f"%{customer_name.strip().lower()}%")
        if order_code:
            sql += " AND UPPER(order_code) = ?"
            params.append(order_code.strip().upper())
        sql += " ORDER BY id DESC"

        with db.connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        orders = [dict(r) for r in rows]
        return {
            "status": "ok",
            "count": len(orders),
            "orders": orders,
        }

    def book_flower_order(
        flower_id: int,
        quantity: int,
        delivery_date: str,
        delivery_window: str,
        delivery_address: str,
        customer_name: str,
        customer_phone: str,
        gift_note: str = "",
    ) -> Dict[str, Any]:
        try:
            qty = int(quantity)
        except (TypeError, ValueError):
            return {"status": "error", "error": f"Invalid quantity: {quantity}"}
        if qty <= 0:
            return {"status": "error", "error": "Quantity must be at least 1."}

        ok_date, clean_date = validate_date_format(delivery_date)
        if not ok_date:
            return {"status": "error", "error": clean_date}

        clean_window = str(delivery_window).strip()
        if clean_window not in DELIVERY_WINDOWS:
            return {
                "status": "error",
                "error": f"Invalid delivery window '{clean_window}'. Valid: {', '.join(DELIVERY_WINDOWS)}",
            }

        ok_addr, clean_addr = validate_address(delivery_address)
        if not ok_addr:
            return {"status": "error", "error": clean_addr}

        ok_name, clean_name = validate_name(customer_name, role="Customer name")
        if not ok_name:
            return {"status": "error", "error": clean_name}

        ok_phone, clean_phone = validate_phone(customer_phone)
        if not ok_phone:
            return {"status": "error", "error": clean_phone}

        clean_note = (gift_note or "").strip()

        with db.connect(immediate=True) as conn:
            flower = conn.execute(
                "SELECT * FROM flowers WHERE id = ?", (int(flower_id),)
            ).fetchone()
            if not flower:
                return {"status": "error", "error": f"Flower ID {flower_id} does not exist."}
            if flower["stock_qty"] < qty:
                return {
                    "status": "error",
                    "error": (
                        f"Insufficient stock for {flower['name']}: requested {qty}, "
                        f"available {flower['stock_qty']}."
                    ),
                    "stock_qty": flower["stock_qty"],
                }

            slot = conn.execute(
                """
                SELECT * FROM delivery_slots
                WHERE slot_date = ? AND window = ?
                """,
                (clean_date, clean_window),
            ).fetchone()
            if not slot or slot["capacity_remaining"] <= 0:
                return {
                    "status": "error",
                    "error": f"Delivery window '{clean_window}' on {clean_date} is unavailable.",
                }

            new_stock = flower["stock_qty"] - qty
            total_price = round(float(flower["unit_price"]) * qty, 2)
            conn.execute(
                "UPDATE flowers SET stock_qty = ? WHERE id = ?",
                (new_stock, flower["id"]),
            )
            conn.execute(
                "UPDATE delivery_slots SET capacity_remaining = capacity_remaining - 1 WHERE id = ?",
                (slot["id"],),
            )

            order_code = f"FLR-{datetime.date.today().strftime('%Y%m%d')}-{uuid.uuid4().hex[:4].upper()}"
            now_iso = datetime.datetime.now().isoformat(timespec="seconds")
            conn.execute(
                """
                INSERT INTO flower_orders (
                    order_code, flower_id, flower_name, quantity, unit_price, total_price,
                    delivery_date, delivery_window, delivery_address,
                    customer_name, customer_phone, gift_note, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?)
                """,
                (
                    order_code,
                    flower["id"],
                    flower["name"],
                    qty,
                    flower["unit_price"],
                    total_price,
                    clean_date,
                    clean_window,
                    clean_addr,
                    clean_name,
                    clean_phone,
                    clean_note,
                    now_iso,
                ),
            )

        return {
            "status": "confirmed",
            "order_code": order_code,
            "flower_id": flower["id"],
            "flower_name": flower["name"],
            "quantity": qty,
            "unit_price": flower["unit_price"],
            "total_price": total_price,
            "remaining_stock": new_stock,
            "delivery_date": clean_date,
            "delivery_window": clean_window,
            "delivery_address": clean_addr,
            "customer_name": clean_name,
            "customer_phone": clean_phone,
            "gift_note": clean_note,
        }

    def cancel_flower_order(order_code: str) -> Dict[str, Any]:
        code = str(order_code).strip().upper()
        with db.connect(immediate=True) as conn:
            order = conn.execute(
                "SELECT * FROM flower_orders WHERE UPPER(order_code) = ?", (code,)
            ).fetchone()
            if not order:
                return {"status": "error", "error": f"Flower order '{code}' not found."}
            if order["status"] == "cancelled":
                return {"status": "error", "error": f"Flower order '{code}' is already cancelled."}
            conn.execute(
                "UPDATE flower_orders SET status = 'cancelled' WHERE id = ?", (order["id"],)
            )
            conn.execute(
                "UPDATE flowers SET stock_qty = stock_qty + ? WHERE id = ?",
                (order["quantity"], order["flower_id"]),
            )
            conn.execute(
                """
                UPDATE delivery_slots
                SET capacity_remaining = capacity_remaining + 1
                WHERE slot_date = ? AND window = ?
                """,
                (order["delivery_date"], order["delivery_window"]),
            )
        return {
            "status": "cancelled",
            "order_code": code,
            "restored_quantity": order["quantity"],
        }

    registry.register(
        ToolDefinition(
            name="get_flower_catalog",
            domain="florist",
            category="read",
            description="Search or list available flowers, bouquets, prices, and current stock counts.",
            parameters={
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Optional keyword (name, color, category)."},
                    "in_stock_only": {
                        "type": "boolean",
                        "description": "If true, exclude out-of-stock items.",
                    },
                },
            },
            handler=get_flower_catalog,
        )
    )

    registry.register(
        ToolDefinition(
            name="check_flower_stock",
            domain="florist",
            category="read",
            description="Check whether a specific flower has enough stock for the requested quantity.",
            parameters={
                "type": "object",
                "properties": {
                    "flower_name": {"type": "string", "description": "Flower name or partial match."},
                    "flower_id": {"type": "integer", "description": "Flower catalog ID."},
                    "quantity": {"type": "integer", "description": "Requested quantity (default 1)."},
                },
            },
            handler=check_flower_stock,
        )
    )

    registry.register(
        ToolDefinition(
            name="get_delivery_slots",
            domain="florist",
            category="read",
            description="Check open flower delivery dates and time windows with remaining courier capacity.",
            parameters={
                "type": "object",
                "properties": {
                    "slot_date": {
                        "type": "string",
                        "description": "Optional delivery date in YYYY-MM-DD format.",
                    }
                },
            },
            handler=get_delivery_slots,
        )
    )

    registry.register(
        ToolDefinition(
            name="get_flower_orders",
            domain="florist",
            category="read",
            description="Fetch existing flower orders by customer name or order code.",
            parameters={
                "type": "object",
                "properties": {
                    "customer_name": {"type": "string", "description": "Filter by customer name."},
                    "order_code": {"type": "string", "description": "Filter by order code."},
                },
            },
            handler=get_flower_orders,
        )
    )

    registry.register(
        ToolDefinition(
            name="book_flower_order",
            domain="florist",
            category="write",
            description="Place a flower order atomically after validating stock, delivery slot, and customer details.",
            parameters={
                "type": "object",
                "properties": {
                    "flower_id": {"type": "integer", "description": "Catalog ID of the flower."},
                    "quantity": {"type": "integer", "description": "Number of units to order."},
                    "delivery_date": {"type": "string", "description": "Delivery date (YYYY-MM-DD)."},
                    "delivery_window": {
                        "type": "string",
                        "description": "Delivery window (Morning/Afternoon/Evening).",
                    },
                    "delivery_address": {"type": "string", "description": "Full delivery street address."},
                    "customer_name": {"type": "string", "description": "Customer full name."},
                    "customer_phone": {"type": "string", "description": "Customer phone number."},
                    "gift_note": {"type": "string", "description": "Optional message card note."},
                },
                "required": [
                    "flower_id",
                    "quantity",
                    "delivery_date",
                    "delivery_window",
                    "delivery_address",
                    "customer_name",
                    "customer_phone",
                ],
            },
            handler=book_flower_order,
        )
    )

    registry.register(
        ToolDefinition(
            name="cancel_flower_order",
            domain="florist",
            category="write",
            description="Cancel an existing flower order by order code and restore inventory stock.",
            parameters={
                "type": "object",
                "properties": {
                    "order_code": {"type": "string", "description": "Order code (e.g. FLR-...)."}
                },
                "required": ["order_code"],
            },
            handler=cancel_flower_order,
        )
    )
