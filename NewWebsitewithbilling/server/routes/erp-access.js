import express from 'express';
import { authenticateAdmin } from '../middleware/auth.js';
import {
  branchRoles,
  companyTransaction,
  recordErpAudit,
  requireBranchRole
} from '../erp-access.js';
import { fail, route } from '../platform.js';

const router = express.Router();
router.use(authenticateAdmin);

router.get(
  '/',
  route(async (req, res) => {
    const data = await companyTransaction(req.site, async (client) => {
      const branches = (
        await client.query(
          'SELECT id, name FROM company_branches ORDER BY name'
        )
      ).rows;
      const employees = (
        await client.query(
          "SELECT id, username, full_name FROM admin_users WHERE role='employee' ORDER BY username"
        )
      ).rows;
      const grants = (
        await client.query(`SELECT r.user_id, r.branch_id, r.role, r.granted_at
      FROM erp_branch_roles r JOIN admin_users u ON u.id=r.user_id AND u.role='employee'
      ORDER BY r.branch_id, r.user_id, r.role`)
      ).rows;
      return { branches, employees, grants, roles: branchRoles };
    });
    res.json(data);
  })
);

router.put(
  '/',
  route(async (req, res) => {
    const { branchId, userId, role, assigned, reason } = req.body || {};
    const validId = (id) => Number.isInteger(id) && id > 0 && id <= 2147483647;
    if (
      !validId(branchId) ||
      !validId(userId) ||
      typeof role !== 'string' ||
      !Object.hasOwn(branchRoles, role) ||
      typeof assigned !== 'boolean'
    ) {
      throw fail(400, 'Choose a branch, employee and ERP role');
    }
    if (
      typeof reason !== 'string' ||
      !reason.trim() ||
      reason.trim().length > 1000
    )
      throw fail(400, 'Enter a reason for changing access');

    const changed = await companyTransaction(req.site, async (client) => {
      await requireBranchRole(client, req.user, branchId, []);
      const employee = await client.query(
        "SELECT id FROM admin_users WHERE id=$1 AND role='employee' FOR UPDATE",
        [userId]
      );
      if (!employee.rowCount) throw fail(400, 'Choose an employee account');
      const result = assigned
        ? await client.query(
            `INSERT INTO erp_branch_roles(user_id,branch_id,role,granted_by)
          VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING role`,
            [userId, branchId, role, req.user.id]
          )
        : await client.query(
            'DELETE FROM erp_branch_roles WHERE user_id=$1 AND branch_id=$2 AND role=$3 RETURNING role',
            [userId, branchId, role]
          );
      if (result.rowCount) {
        await recordErpAudit(client, {
          actorId: req.user.id,
          branchId,
          action: assigned ? 'grant' : 'revoke',
          entity: 'branch_role',
          reference: userId,
          previousValues: { role, assigned: !assigned },
          updatedValues: { role, assigned },
          reason: reason.trim()
        });
      }
      return Boolean(result.rowCount);
    });
    res.json({ changed });
  })
);

export default router;
