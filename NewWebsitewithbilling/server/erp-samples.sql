CREATE TABLE IF NOT EXISTS erp_sample_attempts (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  inquiry_id INTEGER NOT NULL REFERENCES quote_inquiries(id),
  customer_id INTEGER NOT NULL REFERENCES billing_customers(id),
  component_id INTEGER NOT NULL,
  drawing_id INTEGER NOT NULL,
  previous_attempt_id INTEGER UNIQUE REFERENCES erp_sample_attempts(id),
  attempt_number INTEGER NOT NULL DEFAULT 1 CHECK(attempt_number>0),
  quantity NUMERIC(16,4) NOT NULL CHECK(quantity>0),
  started_on DATE NOT NULL,
  target_on DATE NOT NULL CHECK(target_on>=started_on),
  submitted_on DATE CHECK(submitted_on>=started_on),
  expenses NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK(expenses>=0),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'Pending'
    CHECK(status IN ('Pending','Under development','Inspection pending','Ready for submission',
      'Submitted to customer','Modification required','Approved','Rejected')),
  created_by INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY(customer_id,component_id) REFERENCES erp_components(customer_id,id),
  FOREIGN KEY(component_id,drawing_id) REFERENCES erp_drawing_revisions(component_id,id)
);
CREATE INDEX IF NOT EXISTS erp_sample_inquiry_idx ON erp_sample_attempts(inquiry_id,id DESC);
ALTER TABLE erp_rfq_quotations ADD COLUMN IF NOT EXISTS sample_id INTEGER REFERENCES erp_sample_attempts(id);
ALTER TABLE erp_commercial_files ADD COLUMN IF NOT EXISTS sample_id INTEGER REFERENCES erp_sample_attempts(id);
ALTER TABLE erp_commercial_files DROP CONSTRAINT IF EXISTS erp_commercial_files_check;
CREATE INDEX IF NOT EXISTS erp_commercial_files_sample_idx ON erp_commercial_files(sample_id) WHERE sample_id IS NOT NULL;
