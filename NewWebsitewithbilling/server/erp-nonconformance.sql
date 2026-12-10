CREATE TABLE IF NOT EXISTS erp_nonconformances (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES erp_job_cards(id),
  operation_sequence INTEGER CHECK(operation_sequence>0),
  final_inspection_id INTEGER REFERENCES erp_final_inspections(id),
  origin TEXT NOT NULL CHECK(origin IN ('Internal rejection','Customer rejection','Rework','Scrap','Customer return')),
  rejected_quantity NUMERIC(16,4) NOT NULL CHECK(rejected_quantity>0),
  defect TEXT NOT NULL,
  reason TEXT NOT NULL,
  root_cause TEXT NOT NULL DEFAULT '',
  corrective_action TEXT NOT NULL DEFAULT '',
  preventive_action TEXT NOT NULL DEFAULT '',
  rework_instructions TEXT NOT NULL DEFAULT '',
  responsible_id INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  reinspection_results TEXT NOT NULL DEFAULT '',
  final_disposition TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Open' CHECK(status IN ('Open','In review','Closed')),
  created_by INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  closed_by INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS erp_nonconformances_job_idx ON erp_nonconformances(job_id,id DESC);
