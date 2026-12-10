CREATE TABLE IF NOT EXISTS company_legal_entities (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  label TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('operating', 'successor')),
  created_by INTEGER REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS company_legal_operating_idx
  ON company_legal_entities (kind) WHERE kind='operating';

CREATE TABLE IF NOT EXISTS company_legal_revisions (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entity_id INTEGER NOT NULL REFERENCES company_legal_entities(id),
  effective_on DATE NOT NULL,
  registered_on DATE,
  legal_name TEXT NOT NULL CHECK (btrim(legal_name) <> ''),
  constitution TEXT NOT NULL CHECK (constitution IN ('proprietorship', 'opc', 'private_limited', 'partnership', 'llp')),
  pan VARCHAR(10) NOT NULL DEFAULT '',
  gstin VARCHAR(15) NOT NULL DEFAULT '',
  profile JSONB NOT NULL,
  created_by INTEGER REFERENCES admin_users(id),
  updated_by INTEGER REFERENCES admin_users(id),
  approved_by INTEGER REFERENCES admin_users(id),
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS company_legal_approved_date_idx
  ON company_legal_revisions (entity_id,effective_on) WHERE approved_at IS NOT NULL;

ALTER TABLE company_legal_revisions
  ADD COLUMN IF NOT EXISTS reviewed_by INTEGER REFERENCES admin_users(id),
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS review_version INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS company_registration_documents (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  revision_id INTEGER NOT NULL REFERENCES company_legal_revisions(id),
  label TEXT NOT NULL,
  filename TEXT NOT NULL,
  contents BYTEA NOT NULL,
  uploaded_by INTEGER REFERENCES admin_users(id),
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS company_transition_plans (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  successor_id INTEGER NOT NULL UNIQUE REFERENCES company_legal_entities(id),
  cutover_on DATE NOT NULL,
  stock_plan TEXT NOT NULL DEFAULT '',
  asset_plan TEXT NOT NULL DEFAULT '',
  opening_balance_plan TEXT NOT NULL DEFAULT '',
  review_reference TEXT NOT NULL DEFAULT '',
  recorded_by INTEGER REFERENCES admin_users(id),
  reviewed_by INTEGER REFERENCES admin_users(id),
  reviewed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE billing_invoices ADD COLUMN IF NOT EXISTS issuer_snapshot JSONB;

CREATE OR REPLACE FUNCTION preserve_invoice_issuer_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.issuer_snapshot IS NOT NULL AND NEW.issuer_snapshot IS DISTINCT FROM OLD.issuer_snapshot THEN
    RAISE EXCEPTION 'The issued invoice supplier snapshot is immutable';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgrelid='billing_invoices'::regclass AND tgname='billing_invoice_issuer_immutable'
  ) THEN
    CREATE TRIGGER billing_invoice_issuer_immutable BEFORE UPDATE OF issuer_snapshot ON billing_invoices
      FOR EACH ROW EXECUTE FUNCTION preserve_invoice_issuer_snapshot();
  END IF;
END;
$$;
