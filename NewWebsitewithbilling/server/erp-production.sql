CREATE TABLE IF NOT EXISTS erp_job_cards (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  work_order_line_id INTEGER NOT NULL REFERENCES erp_work_order_lines(id),
  material_batch_id INTEGER NOT NULL,
  branch_id INTEGER NOT NULL,
  customer_id INTEGER NOT NULL,
  planned_quantity NUMERIC(16,4) NOT NULL CHECK (planned_quantity > 0),
  website_id INTEGER NOT NULL REFERENCES public."Website"(id),
  machine_id INTEGER NOT NULL,
  operator_id INTEGER NOT NULL REFERENCES admin_users(id),
  shift TEXT NOT NULL,
  operations TEXT[] NOT NULL CHECK (cardinality(operations) > 0),
  planned_start DATE NOT NULL,
  planned_end DATE NOT NULL CHECK (planned_end >= planned_start),
  created_by INTEGER NOT NULL REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (branch_id,customer_id,material_batch_id) REFERENCES erp_material_batches(branch_id,customer_id,id)
);
CREATE INDEX IF NOT EXISTS erp_job_cards_branch_idx ON erp_job_cards(branch_id,id DESC);
CREATE INDEX IF NOT EXISTS erp_job_cards_order_line_idx ON erp_job_cards(work_order_line_id);

CREATE TABLE IF NOT EXISTS erp_job_material_issues (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES erp_job_cards(id),
  request_id UUID NOT NULL,
  quantity NUMERIC(16,4) NOT NULL CHECK (quantity > 0),
  weight NUMERIC(16,4) NOT NULL CHECK (weight >= 0),
  created_by INTEGER NOT NULL REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(job_id,request_id)
);

CREATE TABLE IF NOT EXISTS erp_production_entries (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES erp_job_cards(id),
  request_id UUID NOT NULL,
  production_on DATE NOT NULL,
  operation_number INTEGER NOT NULL CHECK (operation_number > 0),
  input_quantity NUMERIC(16,4) NOT NULL CHECK (input_quantity > 0),
  produced_quantity NUMERIC(16,4) NOT NULL CHECK (produced_quantity BETWEEN 0 AND input_quantity),
  running_hours NUMERIC(7,4) NOT NULL CHECK (running_hours >= 0),
  setup_hours NUMERIC(7,4) NOT NULL CHECK (setup_hours >= 0),
  downtime_hours NUMERIC(7,4) NOT NULL CHECK (downtime_hours >= 0),
  downtime_reason TEXT NOT NULL DEFAULT '',
  remarks TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(job_id,request_id)
);
CREATE INDEX IF NOT EXISTS erp_production_entries_job_operation_idx ON erp_production_entries(job_id,operation_number);

CREATE TABLE IF NOT EXISTS erp_final_inspections (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES erp_job_cards(id),
  request_id UUID NOT NULL,
  inspected_on DATE NOT NULL,
  accepted_quantity NUMERIC(16,4) NOT NULL CHECK (accepted_quantity >= 0),
  rejected_quantity NUMERIC(16,4) NOT NULL CHECK (rejected_quantity >= 0),
  rework_quantity NUMERIC(16,4) NOT NULL CHECK (rework_quantity >= 0),
  consumed_quantity NUMERIC(16,4) NOT NULL CHECK (consumed_quantity > 0),
  accepted_weight NUMERIC(16,4) NOT NULL CHECK (accepted_weight >= 0 AND (accepted_quantity <> 0 OR accepted_weight=0)),
  rejected_weight NUMERIC(16,4) NOT NULL CHECK (rejected_weight >= 0 AND (rejected_quantity <> 0 OR rejected_weight=0)),
  rework_weight NUMERIC(16,4) NOT NULL CHECK (rework_weight >= 0 AND (rework_quantity <> 0 OR rework_weight=0)),
  scrap_weight NUMERIC(16,4) NOT NULL CHECK (scrap_weight >= 0),
  rejection_reason TEXT NOT NULL DEFAULT '',
  measurements JSONB NOT NULL DEFAULT '[]'::jsonb,
  inspector_id INTEGER NOT NULL REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(job_id,request_id),
  CHECK (accepted_quantity + rejected_quantity + rework_quantity > 0)
);
CREATE INDEX IF NOT EXISTS erp_final_inspections_job_idx ON erp_final_inspections(job_id);
ALTER TABLE erp_final_inspections ADD COLUMN IF NOT EXISTS report_id INTEGER REFERENCES business_documents(id);

CREATE TABLE IF NOT EXISTS erp_quality_checks (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES company_branches(id),
  customer_id INTEGER NOT NULL REFERENCES billing_customers(id),
  request_id UUID NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK(kind IN ('incoming','first_piece','in_process')),
  job_id INTEGER REFERENCES erp_job_cards(id),
  inward_id INTEGER REFERENCES erp_material_inwards(id),
  inspected_on DATE NOT NULL,
  measurements JSONB NOT NULL,
  accepted_quantity NUMERIC(16,4) NOT NULL CHECK(accepted_quantity>=0),
  rejected_quantity NUMERIC(16,4) NOT NULL CHECK(rejected_quantity>=0),
  rework_quantity NUMERIC(16,4) NOT NULL CHECK(rework_quantity>=0),
  reason TEXT NOT NULL DEFAULT '',
  report_id INTEGER NOT NULL UNIQUE REFERENCES business_documents(id),
  inspector_id INTEGER NOT NULL REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((kind='incoming' AND inward_id IS NOT NULL AND job_id IS NULL) OR (kind<>'incoming' AND job_id IS NOT NULL AND inward_id IS NULL))
);
CREATE INDEX IF NOT EXISTS erp_quality_branch_date_idx ON erp_quality_checks(branch_id,inspected_on DESC);

ALTER TABLE erp_stock_ledger ADD COLUMN IF NOT EXISTS job_id INTEGER REFERENCES erp_job_cards(id);
ALTER TABLE erp_stock_ledger ADD COLUMN IF NOT EXISTS unit TEXT;
CREATE INDEX IF NOT EXISTS erp_stock_ledger_job_idx ON erp_stock_ledger(job_id,account);

CREATE TABLE IF NOT EXISTS erp_job_cost_rates (
  job_id INTEGER PRIMARY KEY REFERENCES erp_job_cards(id),
  hourly_rate NUMERIC(14,2) NOT NULL CHECK (hourly_rate>=0)
);

CREATE TABLE IF NOT EXISTS erp_job_expenses (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES erp_job_cards(id),
  category TEXT NOT NULL CHECK(category IN ('labour','tooling','overheads','other_processing')),
  expense_on DATE NOT NULL,
  amount NUMERIC(14,2) NOT NULL CHECK(amount>0),
  note TEXT NOT NULL,
  request_id UUID NOT NULL UNIQUE,
  created_by INTEGER NOT NULL REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS erp_job_expenses_job_idx ON erp_job_expenses(job_id);
