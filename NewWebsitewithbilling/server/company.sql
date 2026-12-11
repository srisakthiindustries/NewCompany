CREATE TABLE IF NOT EXISTS company_settings (
  id SERIAL PRIMARY KEY,
  company_name VARCHAR(255) NOT NULL,
  tagline TEXT,
  logo_url TEXT,
  favicon_url TEXT,
  phone_primary VARCHAR(50),
  phone_secondary VARCHAR(50),
  email_primary VARCHAR(150),
  email_sales VARCHAR(150),
  address_line1 TEXT,
  address_line2 TEXT,
  city VARCHAR(100),
  state VARCHAR(100),
  postal_code VARCHAR(20),
  country VARCHAR(50),
  gstin VARCHAR(50),
  pan VARCHAR(50),
  working_hours VARCHAR(255),
  about_short TEXT,
  footer_text TEXT,
  bank_name VARCHAR(150),
  bank_account_no VARCHAR(100),
  bank_ifsc VARCHAR(50),
  bank_branch VARCHAR(100),
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS quote_inquiries (
  id SERIAL PRIMARY KEY,
  rfq_number VARCHAR(100) UNIQUE,
  customer_name VARCHAR(150) NOT NULL,
  company_name VARCHAR(150),
  email VARCHAR(150) NOT NULL,
  phone VARCHAR(50) NOT NULL,
  service_type VARCHAR(100),
  material_preference VARCHAR(150),
  estimated_quantity VARCHAR(100),
  target_date VARCHAR(50),
  specifications_notes TEXT,
  status VARCHAR(50) DEFAULT 'New',
  admin_notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS quote_inquiry_drawings (
  inquiry_id INTEGER PRIMARY KEY REFERENCES quote_inquiries(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  contents BYTEA NOT NULL
);

ALTER TABLE quote_inquiries
  ADD COLUMN IF NOT EXISTS gst_registered BOOLEAN,
  ADD COLUMN IF NOT EXISTS gstin VARCHAR(15),
  ADD COLUMN IF NOT EXISTS customer_type TEXT CHECK (customer_type IN ('business', 'individual'));

CREATE TABLE IF NOT EXISTS admin_users (
  id SERIAL PRIMARY KEY,
  username VARCHAR(100) UNIQUE NOT NULL,
  email VARCHAR(150) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(50) DEFAULT 'superadmin',
  full_name VARCHAR(150),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  last_login TIMESTAMP
);

CREATE TABLE IF NOT EXISTS portal_email_challenges (
  user_id INTEGER PRIMARY KEY REFERENCES admin_users(id) ON DELETE CASCADE,
  id UUID UNIQUE NOT NULL,
  code_hash BYTEA NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at TIMESTAMPTZ
);

ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS portal_password_pending BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS portal_account_invitations (
  user_id INTEGER PRIMARY KEY REFERENCES admin_users(id) ON DELETE CASCADE,
  token_hash BYTEA UNIQUE NOT NULL,
  recipient_email VARCHAR(150) NOT NULL,
  role VARCHAR(50) NOT NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS billing_customers (
  id SERIAL PRIMARY KEY,
  customer_name VARCHAR(200) NOT NULL,
  company_name VARCHAR(200),
  gstin VARCHAR(50),
  email VARCHAR(150),
  phone VARCHAR(50),
  billing_address TEXT,
  shipping_address TEXT,
  state VARCHAR(100),
  state_code VARCHAR(10),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE billing_customers
  ADD COLUMN IF NOT EXISTS customer_code VARCHAR(50),
  ADD COLUMN IF NOT EXISTS customer_type TEXT CHECK (customer_type IN ('business', 'individual')),
  ADD COLUMN IF NOT EXISTS pan VARCHAR(50),
  ADD COLUMN IF NOT EXISTS contact_person VARCHAR(150),
  ADD COLUMN IF NOT EXISTS shipping_addresses JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS payment_terms TEXT,
  ADD COLUMN IF NOT EXISTS credit_period_days INTEGER CHECK (credit_period_days >= 0),
  ADD COLUMN IF NOT EXISTS billing_frequency TEXT,
  ADD COLUMN IF NOT EXISTS gst_treatment TEXT,
  ADD COLUMN IF NOT EXISTS portal_user_id INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS opening_outstanding NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS erp_portal_visibility JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;

CREATE UNIQUE INDEX IF NOT EXISTS billing_customers_code_idx
  ON billing_customers (upper(customer_code)) WHERE customer_code IS NOT NULL;

CREATE SEQUENCE IF NOT EXISTS billing_customer_code_seq;

CREATE UNIQUE INDEX IF NOT EXISTS billing_customers_portal_user_idx
  ON billing_customers (portal_user_id) WHERE portal_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS billing_invoices (
  id SERIAL PRIMARY KEY,
  invoice_number VARCHAR(100) UNIQUE NOT NULL,
  invoice_date DATE NOT NULL DEFAULT CURRENT_DATE,
  due_date DATE,
  challan_number VARCHAR(100),
  customer_id INTEGER REFERENCES billing_customers(id) ON DELETE SET NULL,
  customer_name VARCHAR(200) NOT NULL,
  customer_gstin VARCHAR(50),
  billing_address TEXT,
  place_of_supply VARCHAR(100),
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  subtotal NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  cgst_rate NUMERIC(5,2) DEFAULT 9.00,
  total_cgst NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  sgst_rate NUMERIC(5,2) DEFAULT 9.00,
  total_sgst NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  igst_rate NUMERIC(5,2) DEFAULT 0.00,
  total_igst NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  round_off NUMERIC(6,2) DEFAULT 0.00,
  grand_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  amount_in_words TEXT,
  payment_status VARCHAR(50) DEFAULT 'Unpaid',
  payment_mode VARCHAR(50) DEFAULT 'Bank Transfer (NEFT/RTGS)',
  notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL PRIMARY KEY,
  action VARCHAR(100) NOT NULL,
  entity VARCHAR(100) NOT NULL,
  details TEXT,
  ip_address VARCHAR(100),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS company_branches (
  id SERIAL PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,
  address TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS business_documents (
  id SERIAL PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  recipient TEXT NOT NULL,
  body TEXT NOT NULL,
  branch_id INTEGER REFERENCES company_branches(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS erp_branch_roles (
  user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES company_branches(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('management', 'sales', 'stores', 'production_supervisor', 'machine_operator', 'quality_inspector', 'dispatch', 'accounts')),
  granted_by INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, branch_id, role)
);

CREATE TABLE IF NOT EXISTS erp_audit_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  branch_id INTEGER REFERENCES company_branches(id) ON DELETE RESTRICT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  reference TEXT NOT NULL,
  previous_values JSONB,
  updated_values JSONB,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS erp_components (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES billing_customers(id),
  customer_part_number TEXT NOT NULL,
  internal_part_number TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (customer_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS erp_components_customer_part_idx
  ON erp_components(customer_id, upper(customer_part_number));
CREATE UNIQUE INDEX IF NOT EXISTS erp_components_internal_part_idx
  ON erp_components(upper(internal_part_number));

CREATE TABLE IF NOT EXISTS erp_drawing_revisions (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  component_id INTEGER NOT NULL REFERENCES erp_components(id),
  drawing_number TEXT NOT NULL,
  revision TEXT NOT NULL,
  effective_on DATE NOT NULL,
  specifications JSONB NOT NULL,
  created_by INTEGER REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (component_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS erp_drawings_revision_idx
  ON erp_drawing_revisions(component_id, upper(drawing_number), upper(revision));

CREATE TABLE IF NOT EXISTS erp_drawing_files (
  id UUID PRIMARY KEY REFERENCES public."MediaFile"(id),
  drawing_id INTEGER NOT NULL REFERENCES erp_drawing_revisions(id),
  kind TEXT NOT NULL CHECK (kind IN ('drawing', 'specification', 'inspection_standard', 'photograph')),
  created_by INTEGER REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS erp_drawing_files_revision_idx ON erp_drawing_files(drawing_id);

CREATE TABLE IF NOT EXISTS erp_component_rates (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  component_id INTEGER NOT NULL REFERENCES erp_components(id),
  effective_on DATE NOT NULL,
  rate NUMERIC(14,4) NOT NULL CHECK (rate >= 0),
  method TEXT NOT NULL CHECK (method IN ('component', 'kilogram', 'operation', 'hour', 'batch', 'fixed')),
  hsn_sac TEXT NOT NULL,
  gst_rate NUMERIC(5,2) NOT NULL CHECK (gst_rate BETWEEN 0 AND 100),
  created_by INTEGER REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (component_id, id),
  UNIQUE (component_id, effective_on, method)
);

CREATE TABLE IF NOT EXISTS erp_work_orders (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES company_branches(id),
  customer_id INTEGER NOT NULL REFERENCES billing_customers(id),
  order_number TEXT NOT NULL UNIQUE,
  customer_reference TEXT NOT NULL,
  reference_date DATE NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Confirmed', 'Awaiting Material', 'Material Received', 'In Production', 'Quality Inspection', 'Ready for Dispatch', 'Partially Delivered', 'Delivered', 'Closed', 'Cancelled')),
  created_by INTEGER REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  confirmed_by INTEGER REFERENCES admin_users(id),
  confirmed_at TIMESTAMPTZ,
  UNIQUE (customer_id, id)
);
CREATE INDEX IF NOT EXISTS erp_work_orders_branch_idx ON erp_work_orders(branch_id, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS erp_work_orders_branch_customer_idx ON erp_work_orders(branch_id,customer_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS erp_work_orders_customer_ref_idx
  ON erp_work_orders(branch_id, customer_id, upper(customer_reference)) WHERE status <> 'Cancelled';

CREATE TABLE IF NOT EXISTS erp_work_order_lines (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  work_order_id INTEGER NOT NULL,
  customer_id INTEGER NOT NULL,
  component_id INTEGER NOT NULL,
  drawing_id INTEGER NOT NULL,
  rate_revision_id INTEGER NOT NULL,
  ordered_quantity NUMERIC(16,4) NOT NULL CHECK (ordered_quantity > 0),
  agreed_rate NUMERIC(14,4) NOT NULL CHECK (agreed_rate >= 0),
  rate_method TEXT NOT NULL,
  hsn_sac TEXT NOT NULL,
  gst_rate NUMERIC(5,2) NOT NULL,
  delivery_on DATE NOT NULL,
  material_requirements TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (customer_id, work_order_id) REFERENCES erp_work_orders(customer_id, id),
  FOREIGN KEY (customer_id, component_id) REFERENCES erp_components(customer_id, id),
  FOREIGN KEY (component_id, drawing_id) REFERENCES erp_drawing_revisions(component_id, id),
  FOREIGN KEY (component_id, rate_revision_id) REFERENCES erp_component_rates(component_id, id)
);
CREATE INDEX IF NOT EXISTS erp_work_order_lines_order_idx ON erp_work_order_lines(work_order_id);

CREATE TABLE IF NOT EXISTS erp_rfq_quotations (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rfq_id INTEGER NOT NULL REFERENCES quote_inquiries(id),
  branch_id INTEGER NOT NULL REFERENCES company_branches(id),
  customer_id INTEGER NOT NULL REFERENCES billing_customers(id),
  revision INTEGER NOT NULL CHECK (revision > 0),
  valid_until DATE NOT NULL,
  commercial_terms TEXT NOT NULL DEFAULT '',
  customer_supplies_material BOOLEAN NOT NULL,
  business_document_id INTEGER NOT NULL UNIQUE REFERENCES business_documents(id),
  created_by INTEGER NOT NULL REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(rfq_id,revision)
);

CREATE TABLE IF NOT EXISTS erp_rfq_quotation_lines (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  quotation_id INTEGER NOT NULL REFERENCES erp_rfq_quotations(id),
  component_id INTEGER NOT NULL REFERENCES erp_components(id),
  drawing_id INTEGER NOT NULL,
  rate_id INTEGER NOT NULL,
  estimated_quantity NUMERIC(16,4) NOT NULL CHECK (estimated_quantity > 0),
  delivery_on DATE NOT NULL,
  machining_operations TEXT NOT NULL DEFAULT '',
  material_requirements TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (component_id,drawing_id) REFERENCES erp_drawing_revisions(component_id,id),
  FOREIGN KEY (component_id,rate_id) REFERENCES erp_component_rates(component_id,id)
);
CREATE INDEX IF NOT EXISTS erp_rfq_quotation_lines_quote_idx ON erp_rfq_quotation_lines(quotation_id);

ALTER TABLE erp_work_orders ADD COLUMN IF NOT EXISTS quotation_id INTEGER REFERENCES erp_rfq_quotations(id);
CREATE UNIQUE INDEX IF NOT EXISTS erp_work_orders_quotation_idx ON erp_work_orders(quotation_id) WHERE quotation_id IS NOT NULL;
