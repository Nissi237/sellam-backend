-- -----------------------------------------------------------------------------
-- Seller payouts (FR-15 settlement side).
--
-- When an order is delivered, the buyer's escrow (payments.status = 'released')
-- must be disbursed to the SELLER's Mobile Money wallet. This table is the
-- auditable ledger of those disbursements — one row per order (idempotent).
--
--   status flow:  pending  -> paid            (CamPay disbursement succeeded)
--                          -> failed           (rejected; retryable)
--                 skipped                       (seller has no linked wallet)
--
-- In demo mode (PAYMENTS_MODE=demo) payouts are marked 'paid' with a DEMO ref
-- and NO real transfer happens. In campay mode a real disbursement is called.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS seller_payouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider VARCHAR(20) CHECK (provider IN ('MTN MoMo', 'Orange Money')),
  momo_number VARCHAR(20),
  gross_amount NUMERIC(12,2) NOT NULL,           -- order total the buyer paid
  commission NUMERIC(12,2) NOT NULL DEFAULT 0,   -- platform fee retained
  amount NUMERIC(12,2) NOT NULL,                 -- net paid to seller = gross - commission
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'paid', 'failed', 'skipped')),
  transaction_ref VARCHAR(80),                   -- CamPay disbursement reference
  failure_reason TEXT,
  created_at TIMESTAMP DEFAULT now(),
  updated_at TIMESTAMP DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_payouts_seller ON seller_payouts(seller_id);
CREATE INDEX IF NOT EXISTS idx_payouts_status ON seller_payouts(status);
