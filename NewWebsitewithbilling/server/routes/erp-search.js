import express from 'express';
import { authenticateAdmin } from '../middleware/auth.js';
import { companyTransaction } from '../erp-access.js';
import { text } from '../erp-input.js';
import { route } from '../platform.js';

const router = express.Router();
router.get(
  '/',
  authenticateAdmin,
  route(async (req, res) => {
    const search = text(req.query.q, 'search term', true, 100);
    const term =
      '%' + search.replace(/[!%_]/g, (character) => '!' + character) + '%';
    const rows = await companyTransaction(
      req.site,
      async (client) =>
        (
          await client.query(
            `WITH records(tab,id,label,detail,ref) AS (
    SELECT 'customers',c.id,c.customer_name,c.company_name,coalesce(c.customer_code,'') FROM billing_customers c
    UNION ALL SELECT 'components',c.id,c.customer_part_number,c.name,c.internal_part_number FROM erp_components c
    UNION ALL SELECT 'components',c.id,d.drawing_number,c.customer_part_number,d.revision FROM erp_drawing_revisions d JOIN erp_components c ON c.id=d.component_id
    UNION ALL SELECT 'work-orders',o.id,o.order_number,o.customer_reference,'' FROM erp_work_orders o
    UNION ALL SELECT 'customer-materials',i.id,i.inward_number,i.challan_number,'' FROM erp_material_inwards i
    UNION ALL SELECT 'production',j.id,j.number,array_to_string(j.operations,', '),'' FROM erp_job_cards j
    UNION ALL SELECT 'dispatch',d.id,d.number,d.status,'' FROM erp_dispatch_challans d
    UNION ALL SELECT 'billing',i.id,i.invoice_number,i.customer_name,'' FROM billing_invoices i
  ) SELECT DISTINCT tab,id,label,detail FROM records WHERE label ILIKE $1 ESCAPE '!' OR detail ILIKE $1 ESCAPE '!' OR ref ILIKE $1 ESCAPE '!'
    ORDER BY tab,label,id LIMIT 40`,
            [term]
          )
        ).rows
    );
    res.json(rows);
  })
);

export default router;
