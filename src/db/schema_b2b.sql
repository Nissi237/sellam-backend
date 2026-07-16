-- =============================================================================
-- Sellam — Milestone B schema: B2B RFQ/quotes/contracts/invoices + messaging.
-- Idempotent. Depends on schema.sql + schema_commerce.sql.
-- Covers FR-10 (RFQ), FR-11 (quotes + accept/reject), FR-12 (recurring
-- contracts + auto-generated invoices), FR-13 (in-app chat).
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -----------------------------------------------------------------------------
-- RFQ — a corporate buyer's Request For Quotation (FR-10). Category-level, not
-- a specific product, since procurement is by kind/quantity/frequency.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rfqs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  corporate_buyer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_category VARCHAR(80) NOT NULL,
  quantity NUMERIC(12,2) NOT NULL CHECK (quantity > 0),
  unit VARCHAR(20),
  frequency VARCHAR(10) NOT NULL DEFAULT 'one_time'
    CHECK (frequency IN ('one_time', 'daily', 'weekly', 'monthly')),
  delivery_location VARCHAR(255),
  notes TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'quoted', 'accepted', 'closed', 'cancelled')),
  created_at TIMESTAMP DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_rfqs_buyer ON rfqs(corporate_buyer_id);
CREATE INDEX IF NOT EXISTS idx_rfqs_status ON rfqs(status);
CREATE INDEX IF NOT EXISTS idx_rfqs_category ON rfqs(product_category);

-- -----------------------------------------------------------------------------
-- Quote — a seller's response to an RFQ (FR-11).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rfq_id UUID NOT NULL REFERENCES rfqs(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
  delivery_terms VARCHAR(255),
  notes TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'rejected', 'withdrawn')),
  created_at TIMESTAMP DEFAULT now(),
  UNIQUE (rfq_id, seller_id)
);
CREATE INDEX IF NOT EXISTS idx_quotes_rfq ON quotes(rfq_id);
CREATE INDEX IF NOT EXISTS idx_quotes_seller ON quotes(seller_id);

-- -----------------------------------------------------------------------------
-- Recurring supply contract (FR-12), created when a recurring RFQ's quote is
-- accepted. Each cycle generates an order + invoice.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS recurring_contracts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rfq_id UUID REFERENCES rfqs(id) ON DELETE SET NULL,
  quote_id UUID REFERENCES quotes(id) ON DELETE SET NULL,
  corporate_buyer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_category VARCHAR(80) NOT NULL,
  unit VARCHAR(20),
  quantity NUMERIC(12,2) NOT NULL,
  unit_price NUMERIC(12,2) NOT NULL,
  frequency VARCHAR(10) NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly')),
  next_invoice_date DATE NOT NULL DEFAULT CURRENT_DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'cancelled')),
  created_at TIMESTAMP DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_contracts_buyer ON recurring_contracts(corporate_buyer_id);
CREATE INDEX IF NOT EXISTS idx_contracts_seller ON recurring_contracts(seller_id);

-- -----------------------------------------------------------------------------
-- Invoice (FR-12). Tied to an order and optionally to a recurring contract.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id UUID REFERENCES recurring_contracts(id) ON DELETE SET NULL,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  corporate_buyer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount NUMERIC(12,2) NOT NULL,
  period_label VARCHAR(60),
  status VARCHAR(20) NOT NULL DEFAULT 'issued'
    CHECK (status IN ('issued', 'paid', 'overdue', 'cancelled')),
  issued_at TIMESTAMP DEFAULT now(),
  due_date DATE
);
CREATE INDEX IF NOT EXISTS idx_invoices_buyer ON invoices(corporate_buyer_id);
CREATE INDEX IF NOT EXISTS idx_invoices_seller ON invoices(seller_id);

-- -----------------------------------------------------------------------------
-- Messages (FR-13). A message is between two users, optionally scoped to a
-- product, order, or RFQ (the conversation "context").
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id UUID REFERENCES products(id) ON DELETE SET NULL,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  rfq_id UUID REFERENCES rfqs(id) ON DELETE SET NULL,
  content TEXT NOT NULL,
  read_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(sender_id, receiver_id);
CREATE INDEX IF NOT EXISTS idx_messages_receiver ON messages(receiver_id);
