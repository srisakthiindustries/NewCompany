ALTER TABLE quote_inquiries
  ADD COLUMN IF NOT EXISTS lead_source TEXT NOT NULL DEFAULT 'Public RFQ',
  ADD COLUMN IF NOT EXISTS pipeline_stage TEXT NOT NULL DEFAULT 'New lead'
    CHECK (pipeline_stage IN ('New lead','Customer contacted','Awaiting drawing','Drawing received',
      'Sample under development','Sample submitted','Quotation submitted','Negotiation','Order received','On hold','Lost opportunity')),
  ADD COLUMN IF NOT EXISTS customer_address TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS follow_up_on DATE,
  ADD COLUMN IF NOT EXISTS next_action TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS assigned_to INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS customer_id INTEGER REFERENCES billing_customers(id);

CREATE TABLE IF NOT EXISTS erp_crm_activities (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  inquiry_id INTEGER NOT NULL REFERENCES quote_inquiries(id),
  kind TEXT NOT NULL CHECK(kind IN ('Visit','Call','Email','Meeting','Other')),
  occurred_on DATE NOT NULL,
  details TEXT NOT NULL,
  created_by INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS erp_crm_stage_follow_up_idx ON quote_inquiries(pipeline_stage,follow_up_on,id DESC);
CREATE INDEX IF NOT EXISTS erp_crm_activity_inquiry_idx ON erp_crm_activities(inquiry_id,id DESC);
