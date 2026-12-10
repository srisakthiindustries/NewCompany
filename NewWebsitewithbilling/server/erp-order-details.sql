ALTER TABLE erp_work_orders
  ADD COLUMN IF NOT EXISTS payment_terms TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS delivery_terms TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'Normal' CHECK (priority IN ('Low','Normal','High','Urgent')),
  ADD COLUMN IF NOT EXISTS amendment_version INTEGER NOT NULL DEFAULT 0;

ALTER TABLE erp_work_order_lines
  ADD COLUMN IF NOT EXISTS line_number INTEGER CHECK (line_number > 0),
  ADD COLUMN IF NOT EXISTS manufacturing_operations TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS inspection_requirements TEXT NOT NULL DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS erp_work_order_line_number_idx
  ON erp_work_order_lines(work_order_id,line_number) WHERE line_number IS NOT NULL;
