"""Read-only catalog: businesses, services and providers."""
from __future__ import annotations

from typing import Optional

from config.business_profiles import load_profile
from database.connection import get_connection


def business_context(business_type: str) -> dict:
    profile = load_profile(business_type)
    with get_connection() as conn:
        svc_count = conn.execute("SELECT COUNT(*) FROM services WHERE business_id=? AND active=1",
                                 (business_type,)).fetchone()[0]
        prov_count = conn.execute("SELECT COUNT(*) FROM providers WHERE business_id=? AND active=1",
                                  (business_type,)).fetchone()[0]
    return {**profile, "service_count": svc_count, "provider_count": prov_count}


def list_services(business_type: str) -> list[dict]:
    with get_connection() as conn:
        rows = conn.execute(
            """SELECT s.*, GROUP_CONCAT(p.name, ', ') AS providers
               FROM services s
               LEFT JOIN provider_services ps ON ps.service_id = s.id
               LEFT JOIN providers p ON p.id = ps.provider_id AND p.active = 1
               WHERE s.business_id = ? AND s.active = 1
               GROUP BY s.id ORDER BY s.name""",
            (business_type,)).fetchall()
    return [dict(r) for r in rows]


def get_service(service_id: str) -> Optional[dict]:
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM services WHERE id=?", (service_id,)).fetchone()
    return dict(row) if row else None


def _match(text: str, *candidates: str) -> bool:
    t = text.lower().strip()
    stems = {t, t.rstrip("s"), t.replace("ist", "y"), t.replace("ologist", "ology")}
    return any(any(s and s in (c or "").lower() for s in stems) for c in candidates)


def find_services(business_type: str, query: Optional[str]) -> list[dict]:
    services = list_services(business_type)
    if not query:
        return services
    return [s for s in services if _match(query, s["name"], s["category"], s["description"], s["id"])]


def providers_for_service(service_id: str) -> list[dict]:
    with get_connection() as conn:
        rows = conn.execute(
            """SELECT p.* FROM providers p JOIN provider_services ps ON ps.provider_id = p.id
               WHERE ps.service_id = ? AND p.active = 1 ORDER BY p.name""",
            (service_id,)).fetchall()
    return [dict(r) for r in rows]


def doctors_by_specialty(specialty: Optional[str]) -> list[dict]:
    with get_connection() as conn:
        rows = conn.execute(
            """SELECT p.*, GROUP_CONCAT(ps.service_id) AS service_ids FROM providers p
               LEFT JOIN provider_services ps ON ps.provider_id = p.id
               WHERE p.business_id = 'clinic' AND p.active = 1 GROUP BY p.id ORDER BY p.name""").fetchall()
    doctors = [dict(r) for r in rows]
    if specialty:
        doctors = [d for d in doctors if _match(specialty, d["specialty"], d["service_ids"])]
    return doctors


def get_provider(provider_id: str) -> Optional[dict]:
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM providers WHERE id=?", (provider_id,)).fetchone()
    return dict(row) if row else None


def provider_offers(provider_id: str, service_id: str) -> bool:
    with get_connection() as conn:
        return conn.execute("SELECT 1 FROM provider_services WHERE provider_id=? AND service_id=?",
                            (provider_id, service_id)).fetchone() is not None
