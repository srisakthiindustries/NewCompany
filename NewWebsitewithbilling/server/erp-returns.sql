CREATE TABLE IF NOT EXISTS erp_material_returns (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  branch_id INTEGER NOT NULL,
  customer_id INTEGER NOT NULL,
  batch_id INTEGER NOT NULL,
  job_id INTEGER REFERENCES erp_job_cards(id),
  request_id UUID NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('raw_return','scrap_return','rejected_return','incoming_rejected_return','scrap_disposal','process_loss','unused_to_stores')),
  quantity NUMERIC(16,4) NOT NULL CHECK (quantity >= 0),
  weight NUMERIC(16,4) NOT NULL CHECK (weight >= 0),
  moved_on DATE NOT NULL,
  authorization_reference TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL,
  business_document_id INTEGER UNIQUE REFERENCES business_documents(id),
  created_by INTEGER NOT NULL REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (branch_id,customer_id,batch_id) REFERENCES erp_material_batches(branch_id,customer_id,id),
  CHECK (quantity>0 OR weight>0)
);
CREATE INDEX IF NOT EXISTS erp_material_return_branch_idx ON erp_material_returns(branch_id,moved_on DESC);
