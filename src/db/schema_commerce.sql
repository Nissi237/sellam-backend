-- =============================================================================
-- Sellam — Commerce schema (Milestone A: core B2C commerce)
-- Idempotent: safe to re-run. Depends on schema.sql (users, seller_profiles,
-- corporate_profiles) having been applied first.
-- Covers FR-4/5 (catalog), FR-6/7 (discovery), FR-8/9/16/17 (orders),
-- FR-14/15 (escrow payments, demo), FR-18/19 (reviews/trust), plus Mobile
-- Money account linking for every user role.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -----------------------------------------------------------------------------
-- Mobile Money accounts — every user (buyer, seller, corporate) can link their
-- MTN MoMo and/or Orange Money numbers. Used as the payer wallet at checkout
-- and (for sellers) the payout wallet when escrow is released.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS mobile_money_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider VARCHAR(20) NOT NULL CHECK (provider IN ('MTN MoMo', 'Orange Money')),
  momo_number VARCHAR(20) NOT NULL,
  account_name VARCHAR(150),
  is_default BOOLEAN DEFAULT false,
  created_at TIMESTAMP DEFAULT now(),
  UNIQUE (user_id, provider, momo_number)
);
CREATE INDEX IF NOT EXISTS idx_momo_user ON mobile_money_accounts(user_id);

-- -----------------------------------------------------------------------------
-- Products (FR-4). bulk_price_tiers (FR-5) stored as JSONB array of
-- { minQuantity, price } objects.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(200) NOT NULL,
  category VARCHAR(80) NOT NULL,
  unit VARCHAR(20) NOT NULL,
  price NUMERIC(12,2) NOT NULL CHECK (price >= 0),
  bulk_price_tiers JSONB NOT NULL DEFAULT '[]'::jsonb,
  quantity_available NUMERIC(12,2) NOT NULL DEFAULT 0,
  harvest_date DATE,
  quality_grade VARCHAR(1) CHECK (quality_grade IN ('A', 'B', 'C')),
  photo_url TEXT,
  description TEXT,
  market VARCHAR(150),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_products_seller ON products(seller_id);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
CREATE INDEX IF NOT EXISTS idx_products_active ON products(is_active);

-- -----------------------------------------------------------------------------
-- Orders (FR-8/9/16/17). One order belongs to exactly one seller (per the SRS
-- data model); a multi-seller cart is split into one order per seller.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type VARCHAR(10) NOT NULL DEFAULT 'retail' CHECK (type IN ('retail', 'bulk')),
  status VARCHAR(20) NOT NULL DEFAULT 'placed'
    CHECK (status IN ('placed', 'confirmed', 'out_for_delivery', 'delivered', 'cancelled')),
  total_amount NUMERIC(12,2) NOT NULL,
  delivery_mode VARCHAR(10) NOT NULL DEFAULT 'delivery'
    CHECK (delivery_mode IN ('delivery', 'pickup')),
  delivery_address TEXT,
  estimated_window VARCHAR(80),
  created_at TIMESTAMP DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_orders_buyer ON orders(buyer_id);
CREATE INDEX IF NOT EXISTS idx_orders_seller ON orders(seller_id);

-- -----------------------------------------------------------------------------
-- Order items. product_name/unit are snapshotted so historical orders stay
-- readable even if the product is later edited or deactivated.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id UUID REFERENCES products(id) ON DELETE SET NULL,
  product_name VARCHAR(200) NOT NULL,
  unit VARCHAR(20),
  quantity NUMERIC(12,2) NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0)
);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);

-- -----------------------------------------------------------------------------
-- Payments (FR-14/15). DEMO escrow: no real Mobile Money call yet. status flows
-- pending -> held_escrow (buyer "paid", funds held) -> released (on delivery) or
-- refunded (on cancel). Real MTN MoMo / Orange Money APIs drop in behind this
-- same state machine later.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  provider VARCHAR(20) NOT NULL CHECK (provider IN ('MTN MoMo', 'Orange Money')),
  payer_momo_number VARCHAR(20),
  amount NUMERIC(12,2) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'held_escrow', 'released', 'failed', 'refunded')),
  transaction_ref VARCHAR(80),
  created_at TIMESTAMP DEFAULT now(),
  updated_at TIMESTAMP DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);

-- -----------------------------------------------------------------------------
-- Reviews (FR-18/19). Verified-purchase only (FR-37): a review must reference a
-- delivered order belonging to the reviewer. One review per order.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id UUID REFERENCES products(id) ON DELETE SET NULL,
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  buyer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating INT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT,
  created_at TIMESTAMP DEFAULT now(),
  UNIQUE (order_id, buyer_id)
);
CREATE INDEX IF NOT EXISTS idx_reviews_seller ON reviews(seller_id);
CREATE INDEX IF NOT EXISTS idx_reviews_product ON reviews(product_id);
