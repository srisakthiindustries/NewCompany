CREATE TABLE IF NOT EXISTS erp_dispatch_challans (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES billing_customers(id),
  branch_id INTEGER NOT NULL REFERENCES company_branches(id),
  request_id UUID NOT NULL UNIQUE,
  challan_on DATE NOT NULL,
  billing_address TEXT NOT NULL,
  delivery_address TEXT NOT NULL,
  gstin TEXT NOT NULL,
  vehicle_number TEXT NOT NULL DEFAULT '',
  transport_details TEXT NOT NULL DEFAULT '',
  eway_reference TEXT NOT NULL DEFAULT '',
  remarks TEXT NOT NULL DEFAULT '',
  acknowledgment TEXT,
  status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Confirmed','Dispatched','Acknowledged','Cancelled')),
  business_document_id INTEGER UNIQUE REFERENCES business_documents(id),
  created_by INTEGER NOT NULL REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  dispatched_by INTEGER REFERENCES admin_users(id),
  dispatched_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS erp_dispatch_branch_date_idx ON erp_dispatch_challans(branch_id,challan_on DESC);

CREATE TABLE IF NOT EXISTS erp_dispatch_lines (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  challan_id INTEGER NOT NULL REFERENCES erp_dispatch_challans(id),
  job_id INTEGER NOT NULL REFERENCES erp_job_cards(id),
  quantity NUMERIC(16,4) NOT NULL CHECK (quantity > 0),
  weight NUMERIC(16,4) NOT NULL CHECK (weight >= 0),
  unit TEXT NOT NULL,
  UNIQUE(challan_id,job_id)
);
CREATE INDEX IF NOT EXISTS erp_dispatch_lines_job_idx ON erp_dispatch_lines(job_id);

CREATE TABLE IF NOT EXISTS erp_job_work_invoices (
  invoice_id INTEGER PRIMARY KEY REFERENCES billing_invoices(id) ON DELETE RESTRICT,
  branch_id INTEGER NOT NULL REFERENCES company_branches(id),
  customer_id INTEGER NOT NULL REFERENCES billing_customers(id),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL CHECK (period_end >= period_start),
  presentation TEXT NOT NULL CHECK (presentation IN ('challan','component')),
  request_id UUID NOT NULL UNIQUE,
  annexure_id INTEGER NOT NULL UNIQUE REFERENCES business_documents(id),
  created_by INTEGER NOT NULL REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS erp_job_work_invoices_branch_idx ON erp_job_work_invoices(branch_id,invoice_id);
ALTER TABLE erp_job_work_invoices ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE erp_job_work_invoices ADD COLUMN IF NOT EXISTS cancelled_by INTEGER REFERENCES admin_users(id);
ALTER TABLE erp_job_work_invoices ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;

CREATE TABLE IF NOT EXISTS erp_invoice_challan_allocations (
  invoice_id INTEGER NOT NULL REFERENCES erp_job_work_invoices(invoice_id),
  dispatch_line_id INTEGER NOT NULL REFERENCES erp_dispatch_lines(id),
  quantity NUMERIC(16,4) NOT NULL CHECK (quantity > 0),
  rate NUMERIC(14,4) NOT NULL CHECK (rate >= 0),
  rate_units NUMERIC(16,4) NOT NULL CHECK (rate_units > 0),
  gst_rate NUMERIC(5,2) NOT NULL,
  taxable_amount NUMERIC(14,2) NOT NULL CHECK (taxable_amount >= 0),
  PRIMARY KEY(invoice_id,dispatch_line_id)
);
CREATE INDEX IF NOT EXISTS erp_invoice_dispatch_line_idx ON erp_invoice_challan_allocations(dispatch_line_id);

CREATE TABLE IF NOT EXISTS erp_payment_receipts (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  receipt_number TEXT NOT NULL UNIQUE,
  branch_id INTEGER NOT NULL REFERENCES company_branches(id),
  customer_id INTEGER NOT NULL REFERENCES billing_customers(id),
  request_id UUID NOT NULL UNIQUE,
  payment_on DATE NOT NULL,
  amount NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  payment_mode TEXT NOT NULL,
  bank_reference TEXT NOT NULL DEFAULT '',
  remarks TEXT NOT NULL DEFAULT '',
  receipt_document_id INTEGER NOT NULL UNIQUE REFERENCES business_documents(id),
  created_by INTEGER NOT NULL REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS erp_payment_customer_idx ON erp_payment_receipts(branch_id,customer_id,payment_on DESC);
ALTER TABLE erp_payment_receipts ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ;
ALTER TABLE erp_payment_receipts ADD COLUMN IF NOT EXISTS reversed_by INTEGER REFERENCES admin_users(id);
ALTER TABLE erp_payment_receipts ADD COLUMN IF NOT EXISTS reversal_reason TEXT;

CREATE TABLE IF NOT EXISTS erp_payment_allocations (
  receipt_id INTEGER NOT NULL REFERENCES erp_payment_receipts(id),
  invoice_id INTEGER NOT NULL REFERENCES erp_job_work_invoices(invoice_id),
  amount NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  tds NUMERIC(14,2) NOT NULL CHECK (tds >= 0),
  PRIMARY KEY(receipt_id,invoice_id),
  CHECK (amount + tds > 0)
);
CREATE INDEX IF NOT EXISTS erp_payment_allocation_invoice_idx ON erp_payment_allocations(invoice_id);
