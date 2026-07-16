-- =============================================================================
-- Sellam — Milestone E schema: embedded finance (working-capital advances).
-- Idempotent. Covers FR-26 (advance request + partner disbursement + automatic
-- repayment from future sales) and NFR-11 (immutable append-only ledger).
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- A seller's working-capital advance (FR-26).
CREATE TABLE IF NOT EXISTS micro_advances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  repayment_rate NUMERIC(5,2) NOT NULL CHECK (repayment_rate > 0 AND repayment_rate <= 100),
  outstanding_balance NUMERIC(12,2) NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'active'
    CHECK (status IN ('requested', 'active', 'repaid', 'rejected')),
  partner_mfi_ref VARCHAR(60),
  disbursed_date TIMESTAMP,
  created_at TIMESTAMP DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_advances_seller ON micro_advances(seller_id);

-- Append-only ledger of disbursements + repayments (NFR-11). Immutable: a
-- trigger blocks UPDATE/DELETE so the record is audit-safe for the MFI partner.
CREATE TABLE IF NOT EXISTS advance_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  advance_id UUID NOT NULL REFERENCES micro_advances(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entry_type VARCHAR(12) NOT NULL CHECK (entry_type IN ('disbursement', 'repayment')),
  amount NUMERIC(12,2) NOT NULL,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  balance_after NUMERIC(12,2) NOT NULL,
  created_at TIMESTAMP DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ledger_advance ON advance_ledger(advance_id, created_at);

CREATE OR REPLACE FUNCTION prevent_ledger_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'advance_ledger is append-only (NFR-11): % not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_ledger_immutable ON advance_ledger;
CREATE TRIGGER trg_ledger_immutable
  BEFORE UPDATE OR DELETE ON advance_ledger
  FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();
