ALTER TABLE erp_production_entries
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS finished_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS shift TEXT,
  ADD COLUMN IF NOT EXISTS accepted_quantity NUMERIC(16,4) CHECK(accepted_quantity>=0),
  ADD COLUMN IF NOT EXISTS rejected_quantity NUMERIC(16,4) NOT NULL DEFAULT 0 CHECK(rejected_quantity>=0),
  ADD COLUMN IF NOT EXISTS rework_quantity NUMERIC(16,4) NOT NULL DEFAULT 0 CHECK(rework_quantity>=0),
  ADD COLUMN IF NOT EXISTS scrap_quantity NUMERIC(16,4) NOT NULL DEFAULT 0 CHECK(scrap_quantity>=0);
DO $$ BEGIN
  ALTER TABLE erp_production_entries ADD CONSTRAINT erp_production_entry_disposition
    CHECK(accepted_quantity IS NULL OR accepted_quantity+rejected_quantity+rework_quantity=produced_quantity);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE erp_production_entries ADD CONSTRAINT erp_production_entry_timing
    CHECK ((started_at IS NULL AND finished_at IS NULL) OR (started_at IS NOT NULL AND finished_at IS NOT NULL AND finished_at>=started_at));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
