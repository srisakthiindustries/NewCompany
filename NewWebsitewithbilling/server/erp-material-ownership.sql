ALTER TABLE erp_material_inwards ADD COLUMN IF NOT EXISTS ownership TEXT NOT NULL DEFAULT 'customer' CHECK(ownership IN ('customer','company'));
DO $$ BEGIN
  ALTER TABLE erp_material_inwards ADD CONSTRAINT erp_company_stock_reserved_order
    CHECK(ownership='customer' OR work_order_id IS NOT NULL);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DROP INDEX IF EXISTS erp_inward_challan_idx;
CREATE UNIQUE INDEX IF NOT EXISTS erp_inward_customer_origin_idx
  ON erp_material_inwards(customer_id,upper(challan_number),challan_on) WHERE ownership='customer';
CREATE UNIQUE INDEX IF NOT EXISTS erp_inward_company_origin_idx
  ON erp_material_inwards(branch_id,upper(challan_number),challan_on) WHERE ownership='company';
