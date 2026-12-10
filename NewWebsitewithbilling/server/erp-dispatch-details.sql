ALTER TABLE erp_dispatch_challans
  ADD COLUMN IF NOT EXISTS packing_details TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS acknowledged_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS erp_dispatch_inspection_allocations (
  dispatch_line_id INTEGER NOT NULL REFERENCES erp_dispatch_lines(id),
  final_inspection_id INTEGER NOT NULL REFERENCES erp_final_inspections(id),
  quantity NUMERIC(16,4) NOT NULL CHECK(quantity>0),
  PRIMARY KEY(dispatch_line_id,final_inspection_id)
);
CREATE INDEX IF NOT EXISTS erp_dispatch_inspection_source_idx ON erp_dispatch_inspection_allocations(final_inspection_id);

ALTER TABLE erp_commercial_files ADD COLUMN IF NOT EXISTS dispatch_id INTEGER REFERENCES erp_dispatch_challans(id);
ALTER TABLE erp_commercial_files DROP CONSTRAINT IF EXISTS erp_commercial_file_single_owner_v2;
DO $$ BEGIN
  ALTER TABLE erp_commercial_files ADD CONSTRAINT erp_commercial_file_single_owner_v3
    CHECK(num_nonnulls(agreement_id,order_id,sample_id,calibration_id,dispatch_id)=1);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS erp_commercial_files_dispatch_idx ON erp_commercial_files(dispatch_id) WHERE dispatch_id IS NOT NULL;
