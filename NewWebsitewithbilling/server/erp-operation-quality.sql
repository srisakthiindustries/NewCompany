CREATE TABLE IF NOT EXISTS erp_operation_settings (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES erp_job_cards(id),
  operation_sequence INTEGER NOT NULL CHECK(operation_sequence>0),
  setting_number INTEGER NOT NULL CHECK(setting_number>0),
  request_id UUID NOT NULL,
  interval_minutes INTEGER NOT NULL CHECK(interval_minutes BETWEEN 0 AND 1440),
  sampling_quantity INTEGER NOT NULL CHECK(sampling_quantity>0),
  shift TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  first_passed_at TIMESTAMPTZ,
  next_due_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  hold_kind TEXT CHECK(hold_kind IN ('first_setting','in_process')),
  hold_at TIMESTAMPTZ,
  cleared_entry_id INTEGER REFERENCES erp_production_entries(id),
  created_by INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  UNIQUE(job_id,operation_sequence,setting_number),
  UNIQUE(job_id,request_id),
  UNIQUE(job_id,operation_sequence,id)
);

ALTER TABLE erp_production_entries ADD COLUMN IF NOT EXISTS setting_id INTEGER;
DO $$ BEGIN
  ALTER TABLE erp_production_entries ADD CONSTRAINT erp_production_entry_setting_fk
    FOREIGN KEY(job_id,operation_number,setting_id) REFERENCES erp_operation_settings(job_id,operation_sequence,id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS erp_production_entry_setting_idx ON erp_production_entries(setting_id,id) WHERE setting_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS erp_operation_inspections (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  setting_id INTEGER NOT NULL REFERENCES erp_operation_settings(id),
  request_id UUID NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK(kind IN ('first_setting','in_process')),
  sample_quantity INTEGER NOT NULL CHECK(sample_quantity>0),
  characteristics JSONB NOT NULL,
  passed BOOLEAN NOT NULL,
  affected_quantity NUMERIC(16,4) NOT NULL CHECK(affected_quantity>=0),
  notes TEXT NOT NULL DEFAULT '',
  report_id INTEGER NOT NULL UNIQUE REFERENCES business_documents(id),
  inspected_by INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  inspected_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS erp_operation_inspection_history_idx ON erp_operation_inspections(setting_id,id DESC);
