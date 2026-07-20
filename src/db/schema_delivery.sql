-- =============================================================================
-- Sellam — Milestone C schema: delivery agents + live tracking.
-- Idempotent. Covers FR-27 (rider interface), FR-33/34/35 (live map, GPS
-- streaming, ETA). Depends on prior schema files.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Delivery agent (rider) profile.
CREATE TABLE IF NOT EXISTS delivery_agent_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  vehicle_type VARCHAR(40),
  coverage_zone VARCHAR(120),
  rating NUMERIC(2,1) DEFAULT 0,
  current_latitude DOUBLE PRECISION,
  current_longitude DOUBLE PRECISION,
  location_last_updated TIMESTAMP
);

-- Delivery agents are created and owned by a seller (no self-registration):
-- the owning seller assigns them to their own orders.
ALTER TABLE delivery_agent_profiles
  ADD COLUMN IF NOT EXISTS owner_seller_id UUID REFERENCES users(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_agent_owner ON delivery_agent_profiles(owner_seller_id);

-- Append-only location ping log for an order being delivered (FR-33/34/35).
CREATE TABLE IF NOT EXISTS delivery_tracking (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  delivery_agent_id UUID REFERENCES users(id) ON DELETE SET NULL,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  created_at TIMESTAMP DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tracking_order ON delivery_tracking(order_id, created_at);

-- Orders gain an assigned rider + origin/destination coordinates for the map.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_agent_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS origin_lat DOUBLE PRECISION;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS origin_lng DOUBLE PRECISION;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS dest_lat DOUBLE PRECISION;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS dest_lng DOUBLE PRECISION;
