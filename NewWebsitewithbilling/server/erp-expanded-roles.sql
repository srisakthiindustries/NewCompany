DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='erp_branch_roles_upgrade_check' AND conrelid='erp_branch_roles'::regclass) THEN
    ALTER TABLE erp_branch_roles DROP CONSTRAINT IF EXISTS erp_branch_roles_role_check;
    ALTER TABLE erp_branch_roles ADD CONSTRAINT erp_branch_roles_upgrade_check
      CHECK(role IN ('management','sales','stores','production_supervisor','production_planner','machine_operator',
        'quality_inspector','quality_manager','dispatch','accounts'));
  END IF;
END $$;
