ALTER TABLE erp_rfq_quotations
  ADD COLUMN IF NOT EXISTS quote_status TEXT CHECK(quote_status IN ('Draft','Submitted','Under negotiation','Revised','Accepted','Rejected')),
  ADD COLUMN IF NOT EXISTS payment_terms TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS delivery_terms TEXT NOT NULL DEFAULT '';

ALTER TABLE erp_rfq_quotation_lines
  ADD COLUMN IF NOT EXISTS agreed_unit_rate NUMERIC(14,4) CHECK(agreed_unit_rate>=0),
  ADD COLUMN IF NOT EXISTS costing JSONB NOT NULL DEFAULT '{}'::jsonb;
