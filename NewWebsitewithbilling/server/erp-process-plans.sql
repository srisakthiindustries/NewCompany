CREATE TABLE IF NOT EXISTS erp_process_plans (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  component_id INTEGER NOT NULL,
  drawing_id INTEGER NOT NULL,
  revision TEXT NOT NULL,
  effective_on DATE NOT NULL,
  operations JSONB NOT NULL CHECK (jsonb_typeof(operations)='array' AND jsonb_array_length(operations) BETWEEN 1 AND 30),
  created_by INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY(component_id,drawing_id) REFERENCES erp_drawing_revisions(component_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS erp_process_plan_revision_idx ON erp_process_plans(component_id,drawing_id,upper(revision));
CREATE INDEX IF NOT EXISTS erp_process_plan_lookup ON erp_process_plans(component_id,drawing_id,effective_on DESC,id DESC);

ALTER TABLE erp_job_cards
  ADD COLUMN IF NOT EXISTS process_plan_id INTEGER REFERENCES erp_process_plans(id),
  ADD COLUMN IF NOT EXISTS production_instructions TEXT NOT NULL DEFAULT '';
