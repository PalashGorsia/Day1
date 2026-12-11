-- Appointment Booking Agent schema (SQLite)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS businesses (
    id            TEXT PRIMARY KEY,              -- 'clinic' | 'florist'
    name          TEXT NOT NULL,
    description   TEXT,
    timezone      TEXT NOT NULL DEFAULT 'Asia/Kolkata'
);

CREATE TABLE IF NOT EXISTS services (
    id               TEXT PRIMARY KEY,           -- e.g. 'svc-cardiology'
    business_id      TEXT NOT NULL REFERENCES businesses(id),
    name             TEXT NOT NULL,
    category         TEXT NOT NULL,              -- specialty (clinic) or service type (florist)
    description      TEXT,
    duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
    price            REAL,
    active           INTEGER NOT NULL DEFAULT 1
);

-- Doctors (clinic) and florists (florist) share one provider table.
CREATE TABLE IF NOT EXISTS providers (
    id           TEXT PRIMARY KEY,               -- e.g. 'doc-mehta'
    business_id  TEXT NOT NULL REFERENCES businesses(id),
    name         TEXT NOT NULL,
    title        TEXT,
    specialty    TEXT,                           -- clinic specialty / florist expertise
    bio          TEXT,
    active       INTEGER NOT NULL DEFAULT 1
);

-- Convenience view required by the spec ("Doctors" table)
CREATE VIEW IF NOT EXISTS doctors AS
    SELECT id, name, title, specialty, bio, active FROM providers WHERE business_id = 'clinic';
CREATE VIEW IF NOT EXISTS florists AS
    SELECT id, name, title, specialty, bio, active FROM providers WHERE business_id = 'florist';

CREATE TABLE IF NOT EXISTS provider_services (
    provider_id TEXT NOT NULL REFERENCES providers(id),
    service_id  TEXT NOT NULL REFERENCES services(id),
    PRIMARY KEY (provider_id, service_id)
);

CREATE TABLE IF NOT EXISTS customers (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    name            TEXT NOT NULL,
    contact_number  TEXT NOT NULL UNIQUE,        -- normalised digits
    email           TEXT,
    notes           TEXT,
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

-- Weekly working-hours template per provider (weekday: 0=Mon .. 6=Sun)
CREATE TABLE IF NOT EXISTS availability (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    provider_id   TEXT NOT NULL REFERENCES providers(id),
    weekday       INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
    start_time    TEXT NOT NULL,                 -- 'HH:MM'
    end_time      TEXT NOT NULL,                 -- 'HH:MM'
    slot_minutes  INTEGER NOT NULL DEFAULT 30,
    CHECK (start_time < end_time)
);

-- One-off closures (holidays, leave)
CREATE TABLE IF NOT EXISTS availability_exceptions (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    provider_id  TEXT NOT NULL REFERENCES providers(id),
    date         TEXT NOT NULL,                  -- 'YYYY-MM-DD'
    reason       TEXT
);

CREATE TABLE IF NOT EXISTS appointments (
    id                TEXT PRIMARY KEY,          -- booking reference, e.g. 'BK-7F3K2A'
    business_id       TEXT NOT NULL REFERENCES businesses(id),
    service_id        TEXT NOT NULL REFERENCES services(id),
    customer_id       INTEGER NOT NULL REFERENCES customers(id),
    provider_id       TEXT NOT NULL REFERENCES providers(id),
    appointment_date  TEXT NOT NULL,             -- 'YYYY-MM-DD' (business local time)
    appointment_time  TEXT NOT NULL,             -- 'HH:MM'     (business local time)
    start_minute      INTEGER NOT NULL,          -- minutes from midnight, for overlap checks
    end_minute        INTEGER NOT NULL,
    timezone          TEXT NOT NULL,
    consultation_type TEXT,
    notes             TEXT,
    status            TEXT NOT NULL DEFAULT 'confirmed'
                      CHECK (status IN ('confirmed','cancelled','completed','rescheduled')),
    session_id        TEXT,
    created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    CHECK (end_minute > start_minute)
);

-- DB-level double-booking protection #1: same provider, same start, both active.
CREATE UNIQUE INDEX IF NOT EXISTS ux_appointments_provider_slot
    ON appointments(provider_id, appointment_date, appointment_time)
    WHERE status = 'confirmed';

-- DB-level double-booking protection #2: any overlapping interval for the provider.
CREATE TRIGGER IF NOT EXISTS trg_appointments_no_overlap_insert
BEFORE INSERT ON appointments
WHEN NEW.status = 'confirmed'
BEGIN
    SELECT RAISE(ABORT, 'SLOT_CONFLICT')
    WHERE EXISTS (
        SELECT 1 FROM appointments a
        WHERE a.provider_id = NEW.provider_id
          AND a.appointment_date = NEW.appointment_date
          AND a.status = 'confirmed'
          AND a.start_minute < NEW.end_minute
          AND NEW.start_minute < a.end_minute
    );
END;

CREATE TRIGGER IF NOT EXISTS trg_appointments_no_overlap_update
BEFORE UPDATE OF appointment_date, appointment_time, start_minute, end_minute, provider_id, status ON appointments
WHEN NEW.status = 'confirmed'
BEGIN
    SELECT RAISE(ABORT, 'SLOT_CONFLICT')
    WHERE EXISTS (
        SELECT 1 FROM appointments a
        WHERE a.id <> NEW.id
          AND a.provider_id = NEW.provider_id
          AND a.appointment_date = NEW.appointment_date
          AND a.status = 'confirmed'
          AND a.start_minute < NEW.end_minute
          AND NEW.start_minute < a.end_minute
    );
END;

CREATE INDEX IF NOT EXISTS ix_appointments_customer ON appointments(customer_id);

CREATE TABLE IF NOT EXISTS conversation_sessions (
    id                TEXT PRIMARY KEY,
    business_type     TEXT,
    title             TEXT,
    status            TEXT NOT NULL DEFAULT 'active',
    last_booking_id   TEXT,
    created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE IF NOT EXISTS conversation_messages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id  TEXT NOT NULL REFERENCES conversation_sessions(id),
    role        TEXT NOT NULL CHECK (role IN ('user','assistant','system')),
    content     TEXT NOT NULL,
    meta        TEXT,                            -- JSON: tool trace, business, etc.
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX IF NOT EXISTS ix_messages_session ON conversation_messages(session_id, id);
