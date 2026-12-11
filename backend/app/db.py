from datetime import datetime, timedelta, timezone
from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorDatabase

from app.config import get_settings


class MongoStore:
    client: AsyncIOMotorClient | None = None
    db: AsyncIOMotorDatabase | None = None

    async def connect(self, uri: str | None = None, db_name: str | None = None) -> AsyncIOMotorDatabase:
        settings = get_settings()
        self.client = AsyncIOMotorClient(uri or settings.mongodb_uri)
        self.db = self.client[db_name or settings.mongodb_db]
        await self._ensure_indexes()
        return self.db

    async def close(self) -> None:
        if self.client is not None:
            self.client.close()
            self.client = None
            self.db = None

    async def _ensure_indexes(self) -> None:
        assert self.db is not None
        await self.db["items"].create_index("item_id", unique=True)
        await self.db["orders"].create_index("order_id", unique=True)
        await self.db["providers"].create_index("provider_id", unique=True)
        await self.db["slots"].create_index("slot_id", unique=True)
        await self.db["appointments"].create_index("appointment_id", unique=True)
        await self.db["chat_sessions"].create_index("session_id", unique=True)


mongo = MongoStore()


def get_db() -> AsyncIOMotorDatabase:
    if mongo.db is None:
        raise RuntimeError("MongoDB is not connected")
    return mongo.db


async def seed_demo_data(db: AsyncIOMotorDatabase) -> None:
    """Seed simple catalog items (flowers + clinic medicines) and appointment providers/slots."""
    today = datetime.now(timezone.utc).date()
    tomorrow = (today + timedelta(days=1)).isoformat()
    day_after = (today + timedelta(days=2)).isoformat()

    # 1. Generic Orderable Catalog (works for ANY domain: forest flowers, medicines, etc.)
    items = [
        {
            "item_id": "ITEM-ROSE",
            "name": "Wild Forest Red Roses",
            "category": "Flowers",
            "unit_price": 15.00,
            "stock_qty": 20,
            "description": "Fresh hand-picked roses; remote forest & cabin delivery supported.",
        },
        {
            "item_id": "ITEM-LILY",
            "name": "Mountain White Lilies",
            "category": "Flowers",
            "unit_price": 22.00,
            "stock_qty": 10,
            "description": "Fragrant white lily bouquet wrapped in eco-bark paper.",
        },
        {
            "item_id": "ITEM-ORCHID",
            "name": "Rare Blue Forest Orchid",
            "category": "Flowers",
            "unit_price": 45.00,
            "stock_qty": 0,  # Out of stock on purpose to demo real DB guard!
            "description": "Seasonal rare orchid (currently out of stock).",
        },
        {
            "item_id": "ITEM-VITD",
            "name": "Vitamin D3 1000IU",
            "category": "Medicine",
            "unit_price": 14.00,
            "stock_qty": 35,
            "description": "Daily bone & immunity supplement (60 capsules).",
        },
    ]
    for item in items:
        await db["items"].update_one({"item_id": item["item_id"]}, {"$setOnInsert": item}, upsert=True)

    # 2. Appointment Providers (e.g., Clinic Doctors)
    providers = [
        {"provider_id": "DOC-1", "name": "Dr. Priya Nair", "specialty": "Cardiology", "fee": 120.0},
        {"provider_id": "DOC-2", "name": "Dr. Julian Brooks", "specialty": "General Medicine", "fee": 75.0},
        {"provider_id": "DOC-3", "name": "Dr. Sofia Alvarez", "specialty": "Dermatology", "fee": 95.0},
    ]
    for p in providers:
        await db["providers"].update_one({"provider_id": p["provider_id"]}, {"$setOnInsert": p}, upsert=True)

    # 3. Real Time Slots
    slots = [
        {"slot_id": "SLOT-DOC1-0900", "provider_id": "DOC-1", "date": tomorrow, "time": "09:00", "is_booked": False},
        {"slot_id": "SLOT-DOC1-1030", "provider_id": "DOC-1", "date": tomorrow, "time": "10:30", "is_booked": False},
        {"slot_id": "SLOT-DOC2-1400", "provider_id": "DOC-2", "date": tomorrow, "time": "14:00", "is_booked": False},
        {"slot_id": "SLOT-DOC2-1600", "provider_id": "DOC-2", "date": day_after, "time": "16:00", "is_booked": False},
        {"slot_id": "SLOT-DOC3-1100", "provider_id": "DOC-3", "date": day_after, "time": "11:00", "is_booked": False},
    ]
    for s in slots:
        await db["slots"].update_one({"slot_id": s["slot_id"]}, {"$setOnInsert": s}, upsert=True)
