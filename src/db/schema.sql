CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role VARCHAR(20) NOT NULL CHECK (role IN ('individual_buyer', 'seller', 'corporate_buyer', 'admin', 'delivery_agent')),
  full_name VARCHAR(150) NOT NULL,
  phone VARCHAR(20) UNIQUE,
  email VARCHAR(150) UNIQUE,
  password_hash VARCHAR(255),
  language_pref VARCHAR(5) DEFAULT 'fr',
  created_at TIMESTAMP DEFAULT now()
);

-- Account moderation state (admin can suspend accounts that break the privacy /
-- anti-fraud rules; a suspended account cannot authenticate). Idempotent.
ALTER TABLE users ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active'
  CHECK (status IN ('active', 'suspended'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_reason TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMP;

CREATE TABLE IF NOT EXISTS seller_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  market_name VARCHAR(150),
  stall_location VARCHAR(255),
  verification_status VARCHAR(20) DEFAULT 'pending' CHECK (verification_status IN ('pending', 'verified', 'rejected')),
  trust_score NUMERIC(2,1) DEFAULT 0
);

CREATE TABLE IF NOT EXISTS corporate_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  business_name VARCHAR(150) NOT NULL,
  business_reg_number VARCHAR(100),
  business_type VARCHAR(50)
);