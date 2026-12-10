ALTER TABLE erp_final_inspections
  ADD COLUMN IF NOT EXISTS inspection_method TEXT CHECK(inspection_method IN ('full','sampling','visual','dimensional','customer')),
  ADD COLUMN IF NOT EXISTS sample_quantity INTEGER CHECK(sample_quantity>0),
  ADD COLUMN IF NOT EXISTS sample_results JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS calibration_exception TEXT NOT NULL DEFAULT '';
