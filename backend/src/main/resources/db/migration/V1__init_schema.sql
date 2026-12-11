-- =====================================================================
-- Common
-- =====================================================================
CREATE TABLE roles (
    id          BIGSERIAL PRIMARY KEY,
    name        VARCHAR(30)  NOT NULL UNIQUE,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE users (
    id             BIGSERIAL PRIMARY KEY,
    email          VARCHAR(255) NOT NULL,
    password_hash  VARCHAR(100) NOT NULL,
    full_name      VARCHAR(120) NOT NULL,
    phone          VARCHAR(30),
    enabled        BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_users_email_lower ON users (lower(email));

CREATE TABLE user_roles (
    user_id  BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    role_id  BIGINT NOT NULL REFERENCES roles (id) ON DELETE RESTRICT,
    PRIMARY KEY (user_id, role_id)
);
CREATE INDEX ix_user_roles_role ON user_roles (role_id);

CREATE TABLE conversations (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT       NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    agent_type  VARCHAR(20)  NOT NULL CHECK (agent_type IN ('CLINIC', 'FLORIST')),
    title       VARCHAR(200) NOT NULL,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX ix_conversations_user_agent ON conversations (user_id, agent_type, updated_at DESC);

CREATE TABLE messages (
    id               BIGSERIAL PRIMARY KEY,
    conversation_id  BIGINT       NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    role             VARCHAR(20)  NOT NULL CHECK (role IN ('USER', 'ASSISTANT', 'TOOL')),
    content          TEXT,
    tool_calls       JSONB,
    tool_call_id     VARCHAR(100),
    tool_name        VARCHAR(100),
    ui_blocks        JSONB,
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX ix_messages_conversation ON messages (conversation_id, id);

-- =====================================================================
-- Clinic
-- =====================================================================
CREATE TABLE patients (
    id             BIGSERIAL PRIMARY KEY,
    user_id        BIGINT       REFERENCES users (id) ON DELETE SET NULL,
    full_name      VARCHAR(120) NOT NULL,
    phone          VARCHAR(30)  NOT NULL,
    email          VARCHAR(255),
    date_of_birth  DATE,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX ix_patients_user ON patients (user_id);
CREATE INDEX ix_patients_phone ON patients (phone);

CREATE TABLE doctors (
    id                BIGSERIAL PRIMARY KEY,
    full_name         VARCHAR(120)  NOT NULL,
    specialization    VARCHAR(100)  NOT NULL,
    experience_years  INT           NOT NULL CHECK (experience_years >= 0),
    consultation_fee  NUMERIC(10,2) NOT NULL CHECK (consultation_fee >= 0),
    bio               TEXT,
    email             VARCHAR(255),
    phone             VARCHAR(30),
    active            BOOLEAN       NOT NULL DEFAULT TRUE,
    created_at        TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX ix_doctors_specialization ON doctors (lower(specialization));
CREATE UNIQUE INDEX ux_doctors_email ON doctors (lower(email)) WHERE email IS NOT NULL;

CREATE TABLE doctor_availability (
    id            BIGSERIAL PRIMARY KEY,
    doctor_id     BIGINT      NOT NULL REFERENCES doctors (id) ON DELETE CASCADE,
    day_of_week   SMALLINT    NOT NULL CHECK (day_of_week BETWEEN 1 AND 7), -- ISO: 1 = Monday
    start_time    TIME        NOT NULL,
    end_time      TIME        NOT NULL,
    slot_minutes  INT         NOT NULL DEFAULT 30 CHECK (slot_minutes BETWEEN 5 AND 240),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_availability_range CHECK (end_time > start_time),
    CONSTRAINT ux_availability_doctor_day_start UNIQUE (doctor_id, day_of_week, start_time)
);

CREATE TABLE appointments (
    id                 BIGSERIAL PRIMARY KEY,
    appointment_code   VARCHAR(20)  NOT NULL UNIQUE,
    doctor_id          BIGINT       NOT NULL REFERENCES doctors (id) ON DELETE RESTRICT,
    patient_id         BIGINT       NOT NULL REFERENCES patients (id) ON DELETE RESTRICT,
    booked_by_user_id  BIGINT       REFERENCES users (id) ON DELETE SET NULL,
    appointment_date   DATE         NOT NULL,
    start_time         TIME         NOT NULL,
    end_time           TIME         NOT NULL,
    status             VARCHAR(20)  NOT NULL CHECK (status IN ('BOOKED', 'RESCHEDULED', 'CANCELLED', 'COMPLETED')),
    reason             VARCHAR(500),
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT ck_appointment_range CHECK (end_time > start_time)
);
-- Prevents double booking even under concurrent requests.
CREATE UNIQUE INDEX ux_appointments_active_slot
    ON appointments (doctor_id, appointment_date, start_time)
    WHERE status <> 'CANCELLED';
CREATE INDEX ix_appointments_patient ON appointments (patient_id);
CREATE INDEX ix_appointments_booked_by ON appointments (booked_by_user_id);
CREATE INDEX ix_appointments_date ON appointments (appointment_date);

-- =====================================================================
-- Florist
-- =====================================================================
CREATE TABLE flower_categories (
    id           BIGSERIAL PRIMARY KEY,
    name         VARCHAR(80)  NOT NULL UNIQUE,
    slug         VARCHAR(80)  NOT NULL UNIQUE,
    description  VARCHAR(500),
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE flower_products (
    id               BIGSERIAL PRIMARY KEY,
    category_id      BIGINT        NOT NULL REFERENCES flower_categories (id) ON DELETE RESTRICT,
    name             VARCHAR(150)  NOT NULL UNIQUE,
    description      TEXT,
    price            NUMERIC(10,2) NOT NULL CHECK (price > 0),
    image_url        VARCHAR(500),
    is_bouquet       BOOLEAN       NOT NULL DEFAULT FALSE,
    bouquet_details  TEXT,
    active           BOOLEAN       NOT NULL DEFAULT TRUE,
    created_at       TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX ix_flower_products_category ON flower_products (category_id);
CREATE INDEX ix_flower_products_price ON flower_products (price);

CREATE TABLE flower_product_occasions (
    product_id  BIGINT      NOT NULL REFERENCES flower_products (id) ON DELETE CASCADE,
    occasion    VARCHAR(40) NOT NULL,
    PRIMARY KEY (product_id, occasion)
);
CREATE INDEX ix_product_occasions_occasion ON flower_product_occasions (occasion);

CREATE TABLE flower_inventory (
    id                  BIGSERIAL PRIMARY KEY,
    product_id          BIGINT      NOT NULL UNIQUE REFERENCES flower_products (id) ON DELETE CASCADE,
    quantity_available  INT         NOT NULL DEFAULT 0 CHECK (quantity_available >= 0),
    reorder_level       INT         NOT NULL DEFAULT 5 CHECK (reorder_level >= 0),
    version             BIGINT      NOT NULL DEFAULT 0,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE customers (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT       UNIQUE REFERENCES users (id) ON DELETE SET NULL,
    full_name   VARCHAR(120) NOT NULL,
    email       VARCHAR(255),
    phone       VARCHAR(30)  NOT NULL,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE delivery_addresses (
    id               BIGSERIAL PRIMARY KEY,
    customer_id      BIGINT       NOT NULL REFERENCES customers (id) ON DELETE CASCADE,
    recipient_name   VARCHAR(120) NOT NULL,
    recipient_phone  VARCHAR(30)  NOT NULL,
    line1            VARCHAR(200) NOT NULL,
    line2            VARCHAR(200),
    city             VARCHAR(100) NOT NULL,
    state            VARCHAR(100),
    postal_code      VARCHAR(20)  NOT NULL,
    country          VARCHAR(60)  NOT NULL,
    instructions     VARCHAR(500),
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX ix_delivery_addresses_customer ON delivery_addresses (customer_id);

CREATE TABLE flower_orders (
    id                   BIGSERIAL PRIMARY KEY,
    order_code           VARCHAR(20)   NOT NULL UNIQUE,
    customer_id          BIGINT        NOT NULL REFERENCES customers (id) ON DELETE RESTRICT,
    placed_by_user_id    BIGINT        REFERENCES users (id) ON DELETE SET NULL,
    delivery_address_id  BIGINT        NOT NULL REFERENCES delivery_addresses (id) ON DELETE RESTRICT,
    delivery_date        DATE          NOT NULL,
    delivery_slot        VARCHAR(20)   NOT NULL CHECK (delivery_slot IN ('MORNING', 'AFTERNOON', 'EVENING')),
    gift_message         VARCHAR(500),
    subtotal             NUMERIC(10,2) NOT NULL CHECK (subtotal >= 0),
    delivery_fee         NUMERIC(10,2) NOT NULL CHECK (delivery_fee >= 0),
    total                NUMERIC(10,2) NOT NULL CHECK (total >= 0),
    currency             VARCHAR(3)    NOT NULL,
    status               VARCHAR(20)   NOT NULL CHECK (status IN ('PENDING', 'CONFIRMED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')),
    cancelled_at         TIMESTAMPTZ,
    created_at           TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX ix_flower_orders_customer ON flower_orders (customer_id);
CREATE INDEX ix_flower_orders_placed_by ON flower_orders (placed_by_user_id);
CREATE INDEX ix_flower_orders_status ON flower_orders (status);
CREATE INDEX ix_flower_orders_delivery_date ON flower_orders (delivery_date);

CREATE TABLE flower_order_items (
    id            BIGSERIAL PRIMARY KEY,
    order_id      BIGINT        NOT NULL REFERENCES flower_orders (id) ON DELETE CASCADE,
    product_id    BIGINT        NOT NULL REFERENCES flower_products (id) ON DELETE RESTRICT,
    product_name  VARCHAR(150)  NOT NULL,
    unit_price    NUMERIC(10,2) NOT NULL CHECK (unit_price >= 0),
    quantity      INT           NOT NULL CHECK (quantity > 0),
    line_total    NUMERIC(10,2) NOT NULL CHECK (line_total >= 0),
    created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
    CONSTRAINT ux_order_items_order_product UNIQUE (order_id, product_id)
);
CREATE INDEX ix_order_items_product ON flower_order_items (product_id);

INSERT INTO roles (name) VALUES ('ADMIN'), ('STAFF'), ('CUSTOMER');
