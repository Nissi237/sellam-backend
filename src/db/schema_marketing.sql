-- =============================================================================
-- Sellam — Milestone D schema: marketing & growth.
-- Idempotent. Covers FR-20 (promotions), FR-21 (referrals), FR-22
-- (notifications), FR-29 (subscriptions), FR-30 (sponsored), FR-32 (loyalty).
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Time-limited promotions on a product (FR-20).
CREATE TABLE IF NOT EXISTS promotions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  discount_type VARCHAR(10) NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
  value NUMERIC(12,2) NOT NULL CHECK (value >= 0),
  start_date DATE NOT NULL DEFAULT CURRENT_DATE,
  end_date DATE NOT NULL,
  created_at TIMESTAMP DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_promotions_product ON promotions(product_id);

-- Sponsored/featured listings (FR-30).
ALTER TABLE products ADD COLUMN IF NOT EXISTS is_sponsored BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS sponsored_until TIMESTAMP;

-- Corporate subscription tiers (FR-29).
CREATE TABLE IF NOT EXISTS subscription_plans (
  corporate_buyer_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  tier VARCHAR(12) NOT NULL DEFAULT 'Basic' CHECK (tier IN ('Basic', 'Pro', 'Enterprise')),
  status VARCHAR(12) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  start_date DATE DEFAULT CURRENT_DATE,
  renewal_date DATE
);

-- Loyalty points (FR-32). balance = points_earned - points_redeemed.
CREATE TABLE IF NOT EXISTS loyalty_accounts (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  points_earned INTEGER NOT NULL DEFAULT 0,
  points_redeemed INTEGER NOT NULL DEFAULT 0
);

-- Referrals (FR-21). Each user gets a unique code; referred signups are logged.
ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_code VARCHAR(12) UNIQUE;
CREATE TABLE IF NOT EXISTS referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  referee_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  code VARCHAR(12),
  created_at TIMESTAMP DEFAULT now()
);

-- Targeted notifications (FR-22).
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type VARCHAR(30),
  message TEXT NOT NULL,
  link VARCHAR(255),
  read_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at);
