ALTER TABLE billing_customers
  ADD COLUMN IF NOT EXISTS gst_profile JSONB NOT NULL DEFAULT '{}';

CREATE SEQUENCE IF NOT EXISTS billing_vendor_code_seq;
CREATE TABLE IF NOT EXISTS billing_vendors (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  vendor_code VARCHAR(50) NOT NULL,
  vendor_name VARCHAR(200) NOT NULL,
  company_name VARCHAR(200) NOT NULL DEFAULT '',
  contact_person VARCHAR(150) NOT NULL DEFAULT '',
  email VARCHAR(150) NOT NULL DEFAULT '',
  phone VARCHAR(50) NOT NULL DEFAULT '',
  gstin VARCHAR(50) NOT NULL DEFAULT '',
  gst_treatment TEXT NOT NULL DEFAULT '',
  pan VARCHAR(50) NOT NULL DEFAULT '',
  state VARCHAR(100) NOT NULL DEFAULT '',
  state_code VARCHAR(10) NOT NULL DEFAULT '',
  billing_address TEXT NOT NULL DEFAULT '',
  shipping_address TEXT NOT NULL DEFAULT '',
  shipping_addresses JSONB NOT NULL DEFAULT '[]',
  payment_terms TEXT NOT NULL DEFAULT '',
  credit_period_days INTEGER CHECK (credit_period_days >= 0),
  opening_outstanding NUMERIC(14,2) NOT NULL DEFAULT 0,
  gst_profile JSONB NOT NULL DEFAULT '{}',
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS billing_vendors_code_idx ON billing_vendors (upper(vendor_code));
CREATE UNIQUE INDEX IF NOT EXISTS billing_vendors_gstin_idx ON billing_vendors (upper(gstin)) WHERE gstin <> '';

ALTER TABLE erp_material_inwards ADD COLUMN IF NOT EXISTS vendor_id INTEGER REFERENCES billing_vendors(id);
ALTER TABLE erp_work_orders ADD COLUMN IF NOT EXISTS gst_terms JSONB NOT NULL DEFAULT '{}';
ALTER TABLE erp_rfq_quotations ADD COLUMN IF NOT EXISTS gst_terms JSONB NOT NULL DEFAULT '{}';
ALTER TABLE erp_rfq_quotations ADD COLUMN IF NOT EXISTS proforma_document_id INTEGER REFERENCES business_documents(id);

ALTER TABLE company_branches ADD COLUMN IF NOT EXISTS gstin VARCHAR(15);

CREATE TABLE IF NOT EXISTS gst_luts (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES company_branches(id),
  company_name TEXT NOT NULL,
  gstin VARCHAR(15) NOT NULL,
  financial_year INTEGER NOT NULL,
  arn TEXT,
  filed_on DATE,
  valid_from DATE,
  valid_until DATE NOT NULL,
  remarks TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES admin_users(id),
  updated_by INTEGER REFERENCES admin_users(id),
  approved_by INTEGER REFERENCES admin_users(id),
  approved_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (gstin, financial_year)
);

ALTER TABLE billing_invoices
  ADD COLUMN IF NOT EXISTS gst_details JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS gst_lut_id INTEGER REFERENCES gst_luts(id);

CREATE TABLE IF NOT EXISTS gst_documents (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id INTEGER REFERENCES billing_customers(id),
  vendor_id INTEGER REFERENCES billing_vendors(id),
  invoice_id INTEGER REFERENCES billing_invoices(id),
  lut_id INTEGER REFERENCES gst_luts(id),
  kind TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Pending', 'Submitted', 'Verified', 'Not Applicable')),
  reference TEXT NOT NULL DEFAULT '',
  filename TEXT,
  contents BYTEA,
  created_by INTEGER REFERENCES admin_users(id),
  updated_by INTEGER REFERENCES admin_users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(customer_id, vendor_id, invoice_id, lut_id) = 1),
  CHECK ((filename IS NULL) = (contents IS NULL))
);
CREATE INDEX IF NOT EXISTS gst_documents_customer_idx ON gst_documents(customer_id);
CREATE INDEX IF NOT EXISTS gst_documents_vendor_idx ON gst_documents(vendor_id);
CREATE INDEX IF NOT EXISTS gst_documents_invoice_idx ON gst_documents(invoice_id);
CREATE INDEX IF NOT EXISTS gst_documents_lut_idx ON gst_documents(lut_id);

CREATE TABLE IF NOT EXISTS gst_purchase_reviews (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  inward_id INTEGER NOT NULL UNIQUE REFERENCES erp_material_inwards(id),
  vendor_id INTEGER NOT NULL REFERENCES billing_vendors(id),
  vendor_gstin VARCHAR(50) NOT NULL DEFAULT '',
  branch_id INTEGER NOT NULL REFERENCES company_branches(id),
  invoice_reference VARCHAR(100) NOT NULL,
  invoice_date DATE NOT NULL,
  financial_year INTEGER NOT NULL,
  invoice_gst NUMERIC(14,2) NOT NULL CHECK (invoice_gst >= 0),
  eligible_itc NUMERIC(14,2) NOT NULL CHECK (eligible_itc BETWEEN 0 AND invoice_gst),
  gstr2b_reference VARCHAR(150) NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('Pending', 'Eligible', 'Ineligible')),
  notes TEXT NOT NULL DEFAULT '',
  reviewed_by INTEGER NOT NULL REFERENCES admin_users(id),
  reviewed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS gst_purchase_review_invoice
  ON gst_purchase_reviews (vendor_id,financial_year,upper(invoice_reference));
