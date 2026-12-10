CREATE TABLE IF NOT EXISTS erp_material_inwards (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  inward_number TEXT NOT NULL UNIQUE,
  branch_id INTEGER NOT NULL REFERENCES company_branches(id),
  customer_id INTEGER NOT NULL REFERENCES billing_customers(id),
  work_order_id INTEGER,
  inward_on DATE NOT NULL,
  challan_number TEXT NOT NULL,
  challan_on DATE NOT NULL CHECK (challan_on <= inward_on),
  received_by INTEGER NOT NULL REFERENCES admin_users(id),
  verified_by INTEGER REFERENCES admin_users(id),
  confirmed_at TIMESTAMPTZ,
  remarks TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (branch_id, customer_id, work_order_id) REFERENCES erp_work_orders(branch_id,customer_id,id),
  UNIQUE (branch_id, customer_id, id)
);
CREATE INDEX IF NOT EXISTS erp_inward_branch_date_idx ON erp_material_inwards(branch_id, inward_on DESC);

CREATE TABLE IF NOT EXISTS erp_material_batches (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  inward_id INTEGER NOT NULL,
  branch_id INTEGER NOT NULL,
  customer_id INTEGER NOT NULL,
  description TEXT NOT NULL,
  grade TEXT NOT NULL DEFAULT '',
  heat_number TEXT NOT NULL DEFAULT '',
  batch_number TEXT NOT NULL DEFAULT '',
  dimensions TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL,
  location TEXT NOT NULL,
  received_quantity NUMERIC(16,4) NOT NULL CHECK (received_quantity > 0),
  accepted_quantity NUMERIC(16,4) NOT NULL CHECK (accepted_quantity BETWEEN 0 AND received_quantity),
  received_weight NUMERIC(16,4) NOT NULL CHECK (received_weight >= 0),
  accepted_weight NUMERIC(16,4) NOT NULL CHECK (accepted_weight BETWEEN 0 AND received_weight),
  CHECK (accepted_quantity <> 0 OR accepted_weight = 0),
  CHECK (accepted_quantity <> received_quantity OR accepted_weight = received_weight),
  FOREIGN KEY (branch_id, customer_id, inward_id) REFERENCES erp_material_inwards(branch_id,customer_id,id),
  UNIQUE (branch_id, customer_id, id)
);
CREATE INDEX IF NOT EXISTS erp_material_batch_inward_idx ON erp_material_batches(inward_id);

CREATE TABLE IF NOT EXISTS erp_stock_ledger (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  branch_id INTEGER NOT NULL,
  customer_id INTEGER NOT NULL,
  batch_id INTEGER NOT NULL,
  account TEXT NOT NULL CHECK (account IN ('raw', 'incoming_rejected', 'wip', 'finished', 'rejected', 'rework', 'scrap', 'dispatched', 'returned', 'process_loss')),
  event TEXT NOT NULL,
  source_id INTEGER NOT NULL,
  quantity_delta NUMERIC(16,4) NOT NULL,
  weight_delta NUMERIC(16,4) NOT NULL,
  posted_by INTEGER NOT NULL REFERENCES admin_users(id),
  posted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (branch_id,customer_id,batch_id) REFERENCES erp_material_batches(branch_id,customer_id,id),
  UNIQUE (event,source_id,batch_id,account),
  CHECK (quantity_delta <> 0 OR weight_delta <> 0)
);
CREATE INDEX IF NOT EXISTS erp_stock_ledger_batch_idx ON erp_stock_ledger(batch_id,account);
ALTER TABLE erp_stock_ledger ADD COLUMN IF NOT EXISTS movement_on DATE;

CREATE OR REPLACE FUNCTION erp_prevent_stock_ledger_edits() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Stock ledger entries are permanent. Post a reversal to correct a movement.';
END;
$$;
CREATE OR REPLACE TRIGGER erp_stock_ledger_permanent
  BEFORE UPDATE OR DELETE OR TRUNCATE ON erp_stock_ledger
  FOR EACH STATEMENT EXECUTE FUNCTION erp_prevent_stock_ledger_edits();
