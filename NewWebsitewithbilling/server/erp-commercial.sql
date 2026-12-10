CREATE TABLE IF NOT EXISTS erp_customer_agreements (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES billing_customers(id),
  agreement_number TEXT NOT NULL,
  agreement_date DATE NOT NULL,
  effective_on DATE NOT NULL,
  expires_on DATE CHECK (expires_on >= effective_on),
  commercial_terms TEXT NOT NULL DEFAULT '',
  quality_requirements TEXT NOT NULL DEFAULT '',
  delivery_commitments TEXT NOT NULL DEFAULT '',
  confidentiality_requirements TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(customer_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS erp_customer_agreement_number_idx
  ON erp_customer_agreements(customer_id,upper(agreement_number));

ALTER TABLE erp_work_orders ADD COLUMN IF NOT EXISTS agreement_id INTEGER;
DO $$ BEGIN
  ALTER TABLE erp_work_orders ADD CONSTRAINT erp_order_customer_agreement_fk
    FOREIGN KEY(customer_id,agreement_id) REFERENCES erp_customer_agreements(customer_id,id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS erp_order_agreement_links ON erp_work_orders(agreement_id) WHERE agreement_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS erp_commercial_files (
  id UUID PRIMARY KEY REFERENCES public."MediaFile"(id),
  agreement_id INTEGER REFERENCES erp_customer_agreements(id),
  order_id INTEGER REFERENCES erp_work_orders(id),
  created_by INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(agreement_id,order_id)=1)
);
CREATE INDEX IF NOT EXISTS erp_commercial_files_agreement_idx ON erp_commercial_files(agreement_id) WHERE agreement_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS erp_commercial_files_order_idx ON erp_commercial_files(order_id) WHERE order_id IS NOT NULL;
