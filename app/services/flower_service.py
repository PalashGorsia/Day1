import uuid
from typing import Any

from app.database import get_connection


class FlowerService:
    """Manages Flourished flower catalog and customer orders."""

    def __init__(self, db_path: str | None = None) -> None:
        self.db_path = db_path

    def list_catalog(self, query: str | None = None) -> list[dict[str, Any]]:
        with get_connection(self.db_path) as conn:
            if query:
                needle = f"%{query.strip().lower()}%"
                rows = conn.execute(
                    """
                    SELECT id, name, category, price, description, in_stock
                    FROM flower_catalog
                    WHERE LOWER(name) LIKE ? OR LOWER(category) LIKE ? OR LOWER(description) LIKE ?
                    ORDER BY id
                    """,
                    (needle, needle, needle),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT id, name, category, price, description, in_stock FROM flower_catalog ORDER BY id"
                ).fetchall()
        return [dict(r) for r in rows]

    def _resolve_item(self, item_name: str) -> dict[str, Any] | None:
        catalog = self.list_catalog()
        needle = item_name.strip().lower()
        for item in catalog:
            if needle == item["name"].lower():
                return item
        for item in catalog:
            if needle in item["name"].lower() or any(word in item["name"].lower() for word in needle.split() if len(word) > 2):
                return item
        return None

    def place_order(
        self,
        customer_name: str,
        item_name: str,
        delivery_address: str,
        delivery_date: str,
        quantity: int = 1,
        customer_phone: str = "",
        gift_message: str = "",
    ) -> dict[str, Any]:
        if not customer_name.strip():
            return {"ok": False, "message": "Customer name is required to place a flower order."}
        if not delivery_address.strip() or not delivery_date.strip():
            return {"ok": False, "message": "Both delivery address and delivery date are required."}
        if quantity < 1:
            return {"ok": False, "message": "Quantity must be at least 1."}

        item = self._resolve_item(item_name)
        if not item:
            names = ", ".join(f"{f['name']} (${f['price']:.2f})" for f in self.list_catalog())
            return {
                "ok": False,
                "message": f"Flower item '{item_name}' was not found in Flourished's catalog. Available items: {names}.",
            }
        if not item["in_stock"]:
            return {"ok": False, "message": f"Sorry, {item['name']} is currently out of stock."}

        total_price = round(float(item["price"]) * quantity, 2)
        order_ref = f"FLR-{uuid.uuid4().hex[:6].upper()}"

        with get_connection(self.db_path) as conn:
            conn.execute(
                """
                INSERT INTO flower_orders
                    (order_ref, customer_name, customer_phone, delivery_address, delivery_date, item_name, quantity, total_price, gift_message, status)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed')
                """,
                (
                    order_ref,
                    customer_name.strip(),
                    customer_phone.strip(),
                    delivery_address.strip(),
                    delivery_date.strip(),
                    item["name"],
                    quantity,
                    total_price,
                    gift_message.strip(),
                ),
            )
            row = conn.execute(
                "SELECT * FROM flower_orders WHERE order_ref = ?", (order_ref,)
            ).fetchone()

        order = dict(row)
        return {
            "ok": True,
            "message": (
                f"Flower order {order_ref} confirmed for {order['customer_name']}: "
                f"{order['quantity']}x {order['item_name']} (${order['total_price']:.2f}) "
                f"delivering to {order['delivery_address']} on {order['delivery_date']}."
            ),
            "order": order,
        }

    def list_orders(
        self,
        customer_name: str | None = None,
        order_ref: str | None = None,
        include_cancelled: bool = True,
    ) -> list[dict[str, Any]]:
        query = "SELECT * FROM flower_orders WHERE 1=1"
        params: list[Any] = []
        if order_ref:
            query += " AND UPPER(order_ref) = ?"
            params.append(order_ref.strip().upper())
        if customer_name:
            query += " AND LOWER(customer_name) LIKE ?"
            params.append(f"%{customer_name.strip().lower()}%")
        if not include_cancelled:
            query += " AND status != 'cancelled'"
        query += " ORDER BY id DESC"

        with get_connection(self.db_path) as conn:
            rows = conn.execute(query, params).fetchall()
        return [dict(r) for r in rows]

    def update_order(
        self,
        order_ref: str,
        delivery_date: str | None = None,
        delivery_address: str | None = None,
        gift_message: str | None = None,
    ) -> dict[str, Any]:
        ref = order_ref.strip().upper()
        with get_connection(self.db_path) as conn:
            existing = conn.execute(
                "SELECT * FROM flower_orders WHERE UPPER(order_ref) = ?", (ref,)
            ).fetchone()
            if not existing:
                return {"ok": False, "message": f"Flower order {ref} was not found."}
            if existing["status"] == "cancelled":
                return {"ok": False, "message": f"Flower order {ref} is already cancelled and cannot be updated."}

            new_date = delivery_date.strip() if delivery_date else existing["delivery_date"]
            new_addr = delivery_address.strip() if delivery_address else existing["delivery_address"]
            new_msg = gift_message.strip() if gift_message is not None else existing["gift_message"]

            conn.execute(
                """
                UPDATE flower_orders
                SET delivery_date = ?, delivery_address = ?, gift_message = ?, status = 'updated'
                WHERE UPPER(order_ref) = ?
                """,
                (new_date, new_addr, new_msg, ref),
            )
            updated = conn.execute(
                "SELECT * FROM flower_orders WHERE UPPER(order_ref) = ?",
                (ref,),
            ).fetchone()

        order = dict(updated)
        return {
            "ok": True,
            "message": (
                f"Flower order {ref} updated: delivering to {order['delivery_address']} on {order['delivery_date']}."
            ),
            "order": order,
        }

    def cancel_order(self, order_ref: str) -> dict[str, Any]:
        ref = order_ref.strip().upper()
        with get_connection(self.db_path) as conn:
            existing = conn.execute(
                "SELECT * FROM flower_orders WHERE UPPER(order_ref) = ?", (ref,)
            ).fetchone()
            if not existing:
                return {"ok": False, "message": f"Flower order {ref} was not found."}
            if existing["status"] == "cancelled":
                return {"ok": False, "message": f"Flower order {ref} is already cancelled."}

            conn.execute(
                "UPDATE flower_orders SET status = 'cancelled' WHERE UPPER(order_ref) = ?",
                (ref,),
            )
            updated = conn.execute(
                "SELECT * FROM flower_orders WHERE UPPER(order_ref) = ?", (ref,)
            ).fetchone()

        return {
            "ok": True,
            "message": f"Flower order {ref} for {updated['customer_name']} has been cancelled.",
            "order": dict(updated),
        }
