-- =============================================================================
-- Sellam — Milestone F schema: fraud prevention & content integrity.
-- Idempotent. Covers FR-38 (review evidence), FR-39 (moderation queue),
-- FR-40 (seller response/dispute), FR-41/42/44 (origin documents), FR-43
-- (duplicate-image detection). Per NFR-16 these are advisory admin signals.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Reviews gain a moderation status + a public seller response.
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS status VARCHAR(12) NOT NULL DEFAULT 'published'
  CHECK (status IN ('published', 'held', 'removed'));
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS seller_response TEXT;
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS seller_response_at TIMESTAMP;

-- Supporting photos attached to a low/authenticity review (FR-38).
CREATE TABLE IF NOT EXISTS review_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id UUID NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  photo_url TEXT NOT NULL,
  uploaded_at TIMESTAMP DEFAULT now()
);

-- Anomaly / dispute holding queue (FR-39/40).
CREATE TABLE IF NOT EXISTS review_moderation_flags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id UUID NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  flag_reason VARCHAR(60) NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'cleared', 'removed')),
  resolved_by_admin_id UUID REFERENCES users(id) ON DELETE SET NULL,
  resolved_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT now()
);

-- Origin/authenticity claim documents (FR-41/42).
ALTER TABLE products ADD COLUMN IF NOT EXISTS origin_claim TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS origin_status VARCHAR(12) NOT NULL DEFAULT 'none'
  CHECK (origin_status IN ('none', 'pending', 'verified', 'unverified'));

CREATE TABLE IF NOT EXISTS origin_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  claim TEXT,
  document_type VARCHAR(60),
  file_url TEXT,
  verification_status VARCHAR(12) NOT NULL DEFAULT 'pending'
    CHECK (verification_status IN ('pending', 'verified', 'rejected')),
  verified_by_admin_id UUID REFERENCES users(id) ON DELETE SET NULL,
  verified_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_origin_docs_status ON origin_documents(verification_status);

-- Perceptual image hashes for duplicate detection (FR-43).
ALTER TABLE products ADD COLUMN IF NOT EXISTS image_flag_status VARCHAR(12) NOT NULL DEFAULT 'none'
  CHECK (image_flag_status IN ('none', 'pending', 'cleared', 'removed'));
ALTER TABLE products ADD COLUMN IF NOT EXISTS image_dup_of UUID REFERENCES products(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS image_hash_index (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  image_hash VARCHAR(64) NOT NULL,
  hash_type VARCHAR(10) NOT NULL DEFAULT 'phash',
  first_seen_at TIMESTAMP DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_image_hash ON image_hash_index(image_hash);

-- Seed an Admin login for the moderation console (email + password: admin123).
INSERT INTO users (role, full_name, email, password_hash)
SELECT 'admin', 'Sellam Admin', 'admin@sellam.cm', crypt('admin123', gen_salt('bf'))
WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'admin@sellam.cm');
