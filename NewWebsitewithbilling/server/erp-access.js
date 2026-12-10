import { transaction } from './db.js';
import { companySchema, fail } from './platform.js';

export const branchRoles = {
  management: 'Management',
  sales: 'Sales and CRM',
  stores: 'Stores',
  production_supervisor: 'Production Supervisor',
  production_planner: 'Production Planner',
  machine_operator: 'Machine Operator',
  quality_inspector: 'Quality Inspector',
  quality_manager: 'Quality Manager',
  dispatch: 'Dispatch',
  accounts: 'Accounts'
};

export function companyTransaction(site, work) {
  return transaction(async (client) => {
    await client.query("SELECT set_config('search_path', $1, true)", [
      companySchema(site.companyId)
    ]);
    return work(client);
  });
}

export function recordErpAudit(
  client,
  {
    actorId,
    branchId,
    action,
    entity,
    reference,
    previousValues,
    updatedValues,
    reason
  }
) {
  return client.query(
    `INSERT INTO erp_audit_events(actor_id, branch_id, action, entity, reference, previous_values, updated_values, reason)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      actorId,
      branchId,
      action,
      entity,
      String(reference),
      previousValues ?? null,
      updatedValues ?? null,
      reason
    ]
  );
}

export async function requireBranchRole(client, user, branchId, roles) {
  const result = await client.query(
    `SELECT EXISTS (SELECT 1 FROM company_branches WHERE id=$1) AS branch_exists,
      EXISTS (SELECT 1 FROM erp_branch_roles WHERE branch_id=$1 AND user_id=$2 AND role=ANY($3::text[])) AS assigned`,
    [branchId, user.id, roles]
  );
  const { branch_exists: branchExists, assigned } = result.rows[0];
  if (!branchExists) throw fail(404, 'Branch not found');
  if (
    !['admin', 'superadmin'].includes(user.role) &&
    !(user.role === 'employee' && assigned)
  ) {
    throw fail(
      403,
      'You do not have permission for this operation at this branch'
    );
  }
}
