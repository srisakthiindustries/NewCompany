# Job work manufacturing ERP upgrade

## Internal ERP expansion and legal identity migration

The existing Next.js and PostgreSQL application already covers RFQs, customer and vendor records, work orders, production, material traceability, quality, dispatch, job-work billing, receivables and GST review. The expansion builds on those modules. Full procurement and payables, double-entry accounting, statutory statements, BOM/MRP, maintenance planning and attendance are separate workstreams with their own acceptance checks.

### Backup and migration plan

1. Take a custom-format PostgreSQL dump of the target database before changing its schema. Confirm the archive catalog includes the invoice, company settings and work order tables. Store the dump outside version control with restricted access.
2. Restore the dump to a disposable PostgreSQL database and run the existing startup migration there first. Run initialization twice to confirm repeatability. Compare invoice, work order and customer counts and compare financial totals before and after.
3. Deploy the additive schema through the existing startup transaction. Preserve posted transaction values and the underlying records. For previously issued invoices with missing issuer snapshots, capture the available print profile and label it as a legacy baseline. Check archived original invoices for legal details that were never stored.
4. Enter and approve the operating entity's effective-dated legal profile. Confirm a manual invoice and a job-work invoice print the expected legal name, GSTIN and address. Check an older invoice after changing the legal profile. Treat legal succession and same-entity amendments as separate paths.
5. For a new PAN, prepare a separate company workspace using the existing company isolation. Document the cutover date, authorised accounts, branch registrations, stock lots, asset records and balances to transfer. Reconcile opening entries to signed closing statements before any postings. Keep the old workspace available for statutory history.
6. If validation fails, stop issuance and preserve the failed database for investigation. Restore the backup and previous application build only after confirming no new postings would be lost. If postings exist, reconcile them before rollback or apply a forward correction.

### Current coverage against the manufacturing upgrade

Company Master requires an auditor account to review the current legal profile and a separate owner (super administrator) account to approve it. The owner creates auditor accounts from Company Master. The auditor signs in at `/auditor` to review the profile and its registration documents. Editing the draft or adding a document clears the review and requires a fresh review before owner approval.

| Area | Existing workflow | Remaining work |
| --- | --- | --- |
| Management dashboard | Branch and customer filters, production and delivery figures, open work and receivables | Purchase and supplier balances, inventory value, profit and loss, attendance and projections |
| Customer and supplier | Master records, GST/PAN, payment terms, customer history and private GST attachments | Multiple reusable addresses and contacts, supplier balances and complete transaction ledgers |
| RFQ and quotations | Website drawing upload, customer matching, quotation costing and revisions, approval and PO conversion | Separate cost categories for any buying and outsourced services introduced by procurement |
| Work orders | Manual and quotation-based PO entry, line schedules, drawing and rate history, quantity progress and audited priority changes | Explicit work-order closure and internal orders independent of customer POs |
| Purchase and inventory | Customer and company material inward, lot traceability, issue, segregation, scrap and returns | Requisitions through supplier payments, purchase returns, replenishment and valuation |
| Production and machines | Versioned operations, job cards, machine/operator allocation, inspection gates, shop-floor tracking and machine register | BOM/MRP, maintenance planning and spares, capacity forecasts and profitability by order |
| Quality and dispatch | Incoming, in-process and final inspections, non-conformance, calibration, certificate renewals, packing and proof of delivery | Full ISO document control, customer complaint lifecycle and remaining logistics references |
| Accounts and GST | Sales and job-work invoices, customer receipts and allocations, expense reports, outward GST data, purchase tax review and LUT tracking | General ledger, payables, vouchers, bank reconciliation and statutory financial statements |

The supplied brief ends at the CGST bullet. Further requirements for tax filings and integrations need the rest of that section.

## 9 December 2026 upgrade brief audit

| Brief area | Existing coverage | Work required |
| --- | --- | --- |
| Customer acquisition, enquiries and samples (3–5) | Customer Master, portal links, RFQ queue and notes, component drawings with private revision attachments | Prospect pipeline, activities and ownership, drawing receipt and approval fields, traceable sample attempts and sample-to-quote entry |
| Quotations, customer POs and agreements (6–8) | Branded RFQ quote revisions, gated conversion, branch-scoped multi-line work orders, drawing and rate snapshots | Manual work order entry fix, PO commercial fields and line identifiers, quote states and costs, agreement register and private attachments, PO amendments |
| Operations, material and job cards (9–11, 14) | Drawing-linked operation descriptions, sequenced job operations, multiple jobs per line, customer batch ledger and quantity checks | Versioned operation plans, shared company-stock workflow, richer operation and shift data, clearance before moving stock between operations |
| Inspections, non-conformance and calibration (12–13, 15–17) | First-piece and in-process measurement reports, job-linked final inspection, accepted/rejected/rework stock accounts | Setting-level production gates, timed inspections and quality holds, sampling and piece-level traceability, corrective action and calibration rules |
| Dispatch, billing and ISO (18–20) | Quantity-gated dispatch, invoice-to-challan allocations, payment allocations, ISO expiry and renewals | Packing and delivery proof, richer dispatch trace details, regression coverage for retained links and records |
| Dashboard, access, navigation and reports (21–25) | Live branch/customer dashboard, ERP roles, search, stock and financial reports, public and private routes | Expanded metrics and drilldowns, role and module coverage, cross-workflow traceability, additional exports and shop-floor workflows |

Sequence the remaining work around the existing dependency chain. First reproduce manual PO entry and preserve its drawing and rate links. Next extend CRM, samples, quotation and PO records. Add configurable operation plans before enforcing first-setting and hourly inspection gates. Extend dispatch, reporting and dashboards after those transactions are reliable. Verify each phase in an isolated database and stage the full workflow before requesting live deployment approval.

### Upgrade delivered against the December brief

| Workflow | Implementation |
| --- | --- |
| Customer acquisition | Customer pipeline reuses RFQ enquiry records. Staff can record prospects, stages, owner, follow-up, customer visits and other communication, then link or create a Customer Master record. |
| Drawing and samples | Drawing revisions record receipt, specifications, tolerance, approval and final inspection policy. Sample attempts link the enquiry, customer, component and exact drawing. Attempt history, attachments and sample-to-quotation entry are available. |
| Quotations and POs | Quotation revisions carry an internal cost breakdown, offered rate, commercial terms and a recorded status. Accepted quotations can create or link a matching work order. Manual POs can add a component for a customer with existing parts, capture order-specific rates and line requirements, attach the customer PO and link an applicable agreement. Terms and delivery-date amendments are versioned in the ERP audit log. |
| Production and stock | Manufacturing process plans are revisioned by drawing. Job cards preserve the selected plan and accept separate jobs against the same PO line. Company-owned material is reserved to a confirmed customer order and segregated from customer-owned stock and returns. |
| Quality | Plan-managed jobs enforce first-setting approval and operation clearance. Configurable in-process inspections track deadlines, pauses, samples, holds, corrective actions and releases. Final inspection supports sampling and piece-by-piece recording, with 100% characteristics from the drawing. Calibration validation and authorized exceptions apply to managed dimensional inspections. Non-conformance cases link to jobs and optionally to a final inspection. |
| Dispatch, reporting and access | Dispatch draws from quality-approved stock and reserves its quantities against final inspection results. Packing, acknowledgments, private proof of delivery, stage reports, traceability search, and operation alerts are available. Production planner and quality manager grants extend the existing branch roles. |

The reported manual-entry problem had two reproducible workflow gaps. The old screen offered inline component creation only when the selected customer had no parts, and every PO line inherited its rate without a PO-specific option. The updated form supports both. Date-only fields use a separate API representation to preserve the selected calendar day. The exact data from the originally reported failed order was unavailable.

### Database relationships

```mermaid
flowchart LR
  C[Customer Master] --> E[Enquiry and CRM activities]
  C --> P[Component]
  P --> D[Drawing revision]
  E --> S[Sample attempts]
  D --> S
  E --> Q[Quotation revision]
  S -. optional .-> Q
  Q -. optional .-> O[Customer purchase order]
  A[Customer agreement] -. optional .-> O
  O --> L[PO line]
  D --> L
  D --> R[Process plan revision]
  L --> J[Job card]
  R -. selected plan .-> J
  B[Inward material batch] --> J
  J --> X[Operation setting]
  X --> Y[First-setting and in-process inspections]
  X --> W[Production entries]
  J --> F[Final inspection]
  F --> G[Delivery line and approval allocation]
  G --> I[Invoice allocation]
  I --> T[Payment allocation]
```

### End-user guide

1. Under **Sales and CRM**, create a prospect in **Customer pipeline**, record follow-ups and link an active customer. In **Components & drawings**, record the correct drawing and rate revision. Then create a sample attempt and open its quotation after inspection.
2. Submit the quotation and record its acceptance. Convert it to a draft work order or link an existing matching order. For a PO entered directly, select the customer and branch, add each PO line, and enter an agreed PO rate when it differs from the selected master rate. Use **Customer agreements** for optional terms and expiry review. Upload the issued documents on their saved records.
3. Add a drawing-specific plan under **Production Management → Manufacturing process plans**. Confirm the order, receive and confirm the material batch, then create separate job cards against its PO lines. Choose the applicable plan revision. Enter an inspection interval of `0` only for an operation that needs no in-process checks.
4. Issue stock to the job. Record a machine setting and have quality record first-setting approval before posting production. Inspect before the next due time and before moving controlled output to another operation. A failed in-process inspection records the affected quantity and requires a passing reinspection and an authorized release. Enter calibrated instrument IDs on dimensional checks. Post the final disposition before dispatch.
5. Create and post the Delivery Challan, record customer acknowledgment and attach proof when available. Consolidate delivered lines into an invoice using the existing job work billing screen and record payments. Search a PO, job, part or batch under **Reports and Analytics → Manufacturing traceability**.

### Migration, deployment and rollback

- The new `server/erp-*.sql` files are versioned with the application and applied through `setupCompany`, under the existing startup transaction and advisory lock. The company-material migration replaces the original receipt uniqueness index with owner-aware indexes. Legacy inwards keep their customer-owned classification. Historical dispatches keep their original records and documents. Future dispatch allocation accounts for already shipped quantities without backfilling unverified links.
- For staging, take a PostgreSQL custom-format backup with `pg_dump --format=custom`, verify it with `pg_restore --list`, restore it into a separate database, then start the upgraded build against the copy. Check private R2 uploads, portal roles, work-order approval, bill allocations, ISO records and the public RFQ form. Obtain approval before pointing a live release at production data.
- If rollout fails before new transactions are posted, preserve the failed database for investigation and follow the approved recovery procedure to restore the pre-upgrade backup and previous build. If new transactions have been posted, freeze writes and reconcile the new records before a rollback. Prefer a forward fix to deleting migrations or overwriting posted stock, inspection, dispatch, invoice or payment history.

### Verification results

- `node test/platform.mjs` passed against disposable PostgreSQL fixtures. Coverage includes three different PO components and separate operations, multiple jobs per line, duplicate PO protection, amendments, sample attempts, quotation acceptance, company material ownership, active setup approval, timed inspections, holds, reinspection, calibration, final sampling, piece-level checks, dispatch allocations, traceability and branch access. The existing three-challan consolidated invoice, payment, reconciliation, public CMS and ISO tests passed. R2 transfers used a test substitute.
- Playwright exercised the public quotation entry, direct admin sign-in, manual PO entry, adding a component for an existing customer, negotiated PO rates and calendar dates. It also verified the customer pipeline, Customer Master linking, sample-to-quotation navigation and traceability search.
- Restoring the pre-upgrade local backup into a disposable database and applying the migrations twice preserved the checked customer, work order, invoice, ISO, stock movement, job card and CMS data.

### Remaining implementation and acceptance

- Company-owned material is supported when earmarked to an open work order. Unallocated company stock, vendor replenishment and transfers between work orders need a separate stock policy and implementation.
- PO amendments currently change terms, instructions and delivery dates. Post-confirmation quantity and drawing changes require a cancellation/reissue or a separately designed amendment transaction. Non-conformance closure records disposition and evidence. Stock reversals, customer returns and rework-to-finished postings still require separate controlled transactions.
- The new first-setting and in-process enforcement applies to jobs created with a selected process plan. Existing manually planned jobs retain their legacy flow. A staged operating policy is still needed before requiring a process plan on every new job. In-progress alerts appear in ERP screens. External notification delivery and further shop-floor status automation remain open.
- The traceability view follows recorded relationships and displays printable source documents. Some historical records have no sample, PO line number or inspection allocation. Dedicated engineering-role administration, complete dashboard drill-down coverage, customer-specific certificate release policy and live R2 acceptance remain open.
- Production deployment and shop-floor user acceptance require explicit approval. Run the three-component workflow with business users in staging after the automated checks.

## Phase 0 audit

The existing application uses Next.js and React for the website and admin console, Express for the versioned API, PostgreSQL for business data and Cloudflare R2 for files. The initial company uses the `public` schema. Additional companies have their own PostgreSQL schemas, and additional sites have separate CMS schemas. The application resolves the current company and site from the request host. Session authentication validates the company claim and reloads the account and role from PostgreSQL.

| Existing capability | Extension required |
| --- | --- |
| Billing customers, RFQs and invoice records | Extend the existing customers. Link RFQ requirements, quotation revisions, work orders and invoices using foreign keys. Preserve invoice and customer IDs. |
| Invoice tax calculations and printable invoice | Reuse the invoice calculation and rendering paths for manual and consolidated job work invoices. Add structured challan-line allocations, eligible charges, a preview and an annexure. |
| Branded documents and branches | Reuse existing business documents and the branded rendering path. Add transactional challan data and typed document references. Preserve historical documents as documents. |
| Site-level machinery catalogue | Reuse machinery records for production allocation. Route private scheduling and costing data through ERP authorization and keep the public media and catalogue payloads free of those fields. |
| Company roles and private file links | Add scoped ERP permissions and branch memberships. Reuse session and signed-download infrastructure for authenticated attachments, with each download authorized against its ERP record and expiring after 120 seconds. |
| PostgreSQL startup schema setup | Extend company SQL with additive migrations. Keep existing invoicing, CMS, portal paths and public health behavior available during rollout. |
| Payment status on legacy invoices | Retain historical labels. Record opening balances and historical allocations only through an approved migration or opening-balance process. |

## Implementation sequence

1. **Foundation.** Extend the customer master, add ERP permission and branch assignments, and introduce components with append-only drawing and rate revisions. Work order lines retain the selected revision and agreed rate. Extend RFQs with requirements and connect approvals to branded quotations and work orders.
2. **Customer materials.** Record inward challans and material batches with customer, branch and work order references. Post confirmed receipts, issues, returns and approved adjustments to an append-only quantity and weight ledger. Lock the relevant stock during validation and posting. Customer material movements enter no purchasing or payable records.
3. **Manufacturing and quality.** Add job cards with machine and operator assignments, operation-level production entries and inspections. Post final inspection outcomes once into accepted, rejected and rework balances. Record stock by batch and preserve drawing traceability.
4. **Dispatch and billing.** Link branded delivery challans to stock dispatches. Use transactional, idempotent confirmations and enforce available finished quantities. Lock eligible delivered lines and their allocations when finalizing invoices, with historical rates, an annexure and separate cancellation and billing statuses. Retain manual invoicing.
5. **Financial and material control.** Record receipts, allocations and adjustments. Add scrap approvals and inventory reversals. Derive reconciliation, ageing and profitability reports from ledger transactions, payments and processing costs.
6. **Portals and automation.** Enforce customer visibility and employee assignment rules at every ERP endpoint. Extend the Command Center and reports from actual posted transactions. Scheduled billing creates reviewable drafts. External customer communications require configured authorization.
7. **Verification and delivery.** Run the ABC Engineering end-to-end scenario in a test database, including partial allocations, concurrent submissions, cross-customer access and cancellation dependencies. Run regression coverage for existing websites, CMS, manual billing and private files. Update the README and feature note after each verified module.

## Migration and rollout

- Validate additive SQL against both a fresh test database and a copy of the existing schema before a production rollout. Back up production through the established procedure and apply migrations through the existing company setup path.
- Keep existing records, foreign keys, API response fields and routes available. Preserve the singular legacy shipping address alongside the new shipping-address list. Leave customer codes optional for existing customers.
- Apply existing company isolation to new company-wide entities. Require explicit authorization for branch-owned records and verify that references belong to the same company, branch and customer where applicable.
- Historical generic challans have no verified ledger transaction. Existing invoice labels alone do not establish receipts or payment dates. Keep these records accessible and require a business-approved opening process for historical balances.
- Verify stock, dispatch and invoice transactions with both concurrency and retry tests before rollout. Confirmations should use stable identifiers, database locks, audit records and reversal rules.

## Delivery status

The admin console serves the job work chain from RFQ through reconciliation on the existing web application and database. The original public website, site CMS, manual billing, company documents, portal paths, R2 download policy and health endpoint remain in use. The customer master extends `billing_customers`. Engineering, document, stock and settlement records reference their source records. Customer-supplied material carries no inventory purchase value into service billing.

### Schema and source files

| Files | Changes |
| --- | --- |
| `server/company.sql`, `server/site.sql`, `server/platform.js` | Additive customer, branch role, audit, component, drawing, work order, quotation and private machine settings. Existing site machinery entries remain the production reference. |
| `server/erp-materials.sql`, `server/erp-production.sql`, `server/erp-dispatch.sql`, `server/erp-returns.sql`, `server/erp-automation.sql` | Company-scoped batch, immutable stock ledger, job, inspection, dispatch, allocation, receipt, cost, return, policy and invoice draft tables. |
| `server/erp-access.js`, `server/erp-input.js`, `server/storage.js`, `server/erp-automation.js`, `server/run-erp-billing-drafts.js` | Company transactions, role and audit checks, validation, shared R2 integration and scheduled draft preparation. |
| `server/routes/erp-*.js`, `server/routes/customers.js` | ERP APIs. `server/index.js` mounts them through the original API entry point. Billing, inquiry, document, content and upload routes integrate the new records and preserve existing entry points. |
| `src/admin/Erp*.jsx`, `src/admin/CustomerMaster.jsx` | Database-connected ERP screens. Existing admin layout, dashboard, RFQ, machinery, billing and portal screens expose the new actions. |
| `test/platform.mjs`, `README.md`, `FEATURE-NOTE.md` | Workflow and regression tests, operation instructions and feature coverage. |

First startup applies the additive schema under the existing PostgreSQL initialization lock. Deploy with the migration role used by the current application and PostgreSQL 14 or newer. A deployment that uses automated billing drafts can run `npm run draft-job-work-invoices` under its established scheduler against the target environment. The command requires the same database configuration as the application. Private drawing uploads use the existing R2 settings. PDF output is through the browser’s print dialog.

### API entry points

The paths below are relative to `/api/v1`. The corresponding website routes remain `/admin`, `/employee`, `/customer` and `/vendor`.

| Routes | Operations |
| --- | --- |
| `GET/POST billing/customers`, `PATCH billing/customers/:id` | List and create customers, update details and customer portal visibility. |
| `GET/PUT erp/access` | List, grant or revoke branch ERP roles. |
| `GET/POST erp/components`, `GET erp/components/:id`, `POST erp/components/:id/revisions/:kind` | List, create and view customer-specific components with drawing and rate history. |
| `POST erp/drawing-files/:drawingId`, `GET erp/drawing-files/:id/download` | Validate, store and securely download private drawing attachments. |
| `GET/POST erp/rfqs/:id/quotations`, `POST erp/rfqs/:id/quotations/:quoteId/convert` | View and create quotation revisions and convert an approved RFQ. |
| `GET/POST erp/work-orders`, `GET erp/work-orders/:id`, `POST erp/work-orders/:id/confirm` | Create and view work orders, show production and billing progress, and confirm. |
| `GET/POST erp/materials/inwards`, `GET erp/materials/inwards/:id`, `POST erp/materials/inwards/:id/confirm`, `GET erp/materials/stock`, `GET/POST erp/materials/returns` | Record, verify and post customer receipts, read stock and post material returns and scrap movements. |
| `GET erp/production/fleet`, `PUT erp/production/fleet/:id`, `GET/POST erp/production/jobs`, `GET erp/production/jobs/:id`, `POST erp/production/jobs/:id/{issue,entries,final-inspections,costs}`, `GET/POST erp/production/quality` | Private machine settings, jobs, material issue, daily production, quality reports and approved processing costs. |
| `GET erp/dispatch/available`, `GET/POST erp/dispatch/challans`, `GET erp/dispatch/challans/:id`, `POST erp/dispatch/challans/:id/{confirm,dispatch,acknowledge,cancel}` | Quality-approved stock, branded challans and audited lifecycle actions. |
| `GET erp/billing/unbilled`, `POST erp/billing/{preview,invoices}`, `POST erp/billing/invoices/:id/cancel`, `GET/POST erp/payments`, `POST erp/payments/:id/reverse` | Eligible lines, invoice totals, finalization, cancellation, receivable settlement and receipt reversal. |
| `GET erp/reconciliation`, `POST erp/reconciliation/statement`, `GET erp/reports/:name`, `POST erp/reports/:name/print` | Reconciliation, report data and branded outputs. |
| `GET erp/portal/customer`, `GET erp/portal/customer/documents/:id`, `GET erp/portal/employee` | Customer-specific records and branded documents, and employee assignments. |
| `GET erp/dashboard`, `GET erp/search`, `GET/PUT erp/automation`, `POST erp/automation/drafts` | Overview, search, review thresholds, reminders and billing drafts. |

### Authorization and historical records

- Existing company administrators retain admin access within their company. Employee ERP roles are additive branch grants on existing accounts. Management can confirm orders and authorize cancellations, process loss and scrap disposal. Sales can create and view branch work orders through the ERP API. Stores can post receipts and issues. Operators can post production for their assigned job. Quality personnel post inspections. Dispatch posts finished goods movement. Accounts can finalize job work invoices and record receipts for their branch. Global ERP search and configuration remain admin screens.
- Customer access requires an active linked Customer Master record and an enabled section. The API checks the owner of each requested document. Job work rates and private fleet costs are excluded from public endpoints and the employee views. The existing vendor portal continues to use the original private document permissions.
- Cancellation creates audited transitions. An invoice with payment allocations or a delivery with active billed quantities requires its upstream financial dependency to be resolved first. Dispatch reversals post offsetting stock movements. Existing free-form challans do not enter stock, and manual invoice status labels are preserved as historical labels.

### Verification

The isolated database test starts with a legacy billing customer and applies the startup migrations twice. It runs the ABC Engineering workflow with 1,000 received blanks, 800 issued and produced, 780 accepted, 20 rejected and three deliveries of 300, 250 and 200. The consolidated taxable value is ₹18,750, with ₹1,687.50 CGST and ₹1,687.50 SGST, for a total of ₹22,125 at the test rate. The workflow records ₹10,000 in cash allocation and ₹500 in TDS, leaving ₹11,625 outstanding. After the 750 dispatched parts, stock shows 200 raw blanks, 30 approved finished components and 20 rejects. A separate weight check balances receipts, dispatch and remaining stock, and verifies a subsequent scrap return.

The test also covers overlapping confirmations, retry-safe postings, drawing and rate history, branch and company isolation, customer document isolation, duplicate billing, partial billing, permitted cancellation and dispatch and receipt reversals, private drawing links, legacy manual GST invoicing, website publishing and company documents. DNS and R2 upload operations are mocked in this test. The local homepage, role entry pages, health endpoint, robots and sitemap were checked over HTTP.

### Remaining scope and rollout checks

- Apply the migration to a staging copy of the production database and check live R2, browser-based signed-in workflows and infrastructure settings before production rollout. The isolated test uses a representative legacy schema fixture.
- Implement the remaining transaction variants before relying on them operationally. These include editing and cancelling additional draft types, reallocating existing advances, credit and debit notes, formal opening balances for historic invoices and stock, and approved rework-to-finished workflows.
- Extend private attachments to RFQs, customer POs, material certificates and inspection reports. Add assigned employee file access and additional customer documents where required. Drawing attachments and the original recipient file-sharing paths are implemented.
- The current reports cover live transaction registers, reconciliation, filtered dashboard data and estimated profitability. Broader management report layouts, full standalone customer statements, dedicated E-way bill integration and jurisdiction-specific validation require further implementation or configuration. Excel export uses SpreadsheetML XML.
- Scheduled billing can create drafts through the command or the admin screen. External notification delivery and production scheduler installation were outside this local run. Enter billing review thresholds after business review.
