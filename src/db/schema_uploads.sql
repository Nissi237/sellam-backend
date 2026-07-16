-- -----------------------------------------------------------------------------
-- Media uploads + relaxed duplicate-image policy.
--
-- Listings can now carry an uploaded photo AND a short video, plus an optional
-- "proof of ownership" media. Reusing the same product image across listings is
-- LEGITIMATE on a marketplace (several sellers offering the same item), so a
-- duplicate no longer raises a fraud flag — instead the seller is asked to
-- attach proof of ownership. 'proof_required' is that soft state.
-- -----------------------------------------------------------------------------
ALTER TABLE products ADD COLUMN IF NOT EXISTS video_url TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS ownership_proof_url TEXT;

ALTER TABLE products DROP CONSTRAINT IF EXISTS products_image_flag_status_check;
ALTER TABLE products ALTER COLUMN image_flag_status TYPE VARCHAR(20);
ALTER TABLE products ADD CONSTRAINT products_image_flag_status_check
  CHECK (image_flag_status IN ('none', 'pending', 'cleared', 'removed', 'proof_required'));
