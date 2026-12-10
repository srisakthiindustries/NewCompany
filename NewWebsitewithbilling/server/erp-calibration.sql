CREATE TABLE IF NOT EXISTS erp_instruments (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  instrument_number TEXT NOT NULL,
  name TEXT NOT NULL,
  instrument_type TEXT NOT NULL,
  measuring_range TEXT NOT NULL DEFAULT '',
  least_count TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT true,
  created_by INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS erp_instrument_number_idx ON erp_instruments(upper(instrument_number));

CREATE TABLE IF NOT EXISTS erp_calibrations (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  instrument_id INTEGER NOT NULL REFERENCES erp_instruments(id),
  calibrated_on DATE NOT NULL,
  due_on DATE NOT NULL CHECK(due_on>=calibrated_on),
  certificate_reference TEXT NOT NULL DEFAULT '',
  passed BOOLEAN NOT NULL,
  remarks TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(instrument_id,calibrated_on)
);

ALTER TABLE erp_operation_inspections ADD COLUMN IF NOT EXISTS calibration_exception TEXT NOT NULL DEFAULT '';
ALTER TABLE erp_commercial_files ADD COLUMN IF NOT EXISTS calibration_id INTEGER REFERENCES erp_calibrations(id);
ALTER TABLE erp_commercial_files DROP CONSTRAINT IF EXISTS erp_commercial_file_single_owner;
CREATE INDEX IF NOT EXISTS erp_commercial_files_calibration_idx ON erp_commercial_files(calibration_id) WHERE calibration_id IS NOT NULL;
