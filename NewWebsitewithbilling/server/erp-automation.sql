CREATE TABLE IF NOT EXISTS erp_branch_policies (
  branch_id INTEGER PRIMARY KEY REFERENCES company_branches(id),
  material_age_days INTEGER CHECK (material_age_days BETWEEN 1 AND 3650),
  billing_age_days INTEGER CHECK (billing_age_days BETWEEN 1 AND 3650),
  scheduled_drafts BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS erp_invoice_drafts (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES company_branches(id),
  customer_id INTEGER NOT NULL REFERENCES billing_customers(id),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL CHECK (period_end>=period_start),
  line_ids INTEGER[] NOT NULL CHECK (cardinality(line_ids)>0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(branch_id,customer_id,period_start,period_end)
);
