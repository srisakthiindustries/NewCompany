# Sri Sakthi Industries website and billing platform

The platform combines a public manufacturing website with an admin console for website content, sales inquiries, GST invoices and company documents. It also gives employees, customers and vendors a place to download files shared with them.

## Public website

- The company homepage introduces Sri Sakthi Industries, describes its machining capabilities, shows its machinery and clients, and provides contact information. Visitors can call, email, open WhatsApp or find the factory on a map.
- The request-for-quotation (RFQ) form collects contact details, the required service, material, estimated quantity, target date and technical specifications. Visitors can attach one PDF, STEP, STP, DWG or DXF drawing up to 10 MB and receive an RFQ reference after submission. Administrators can download the drawing from RFQ Inquiries CRM.
- Published pages can display the product and service catalogue, machinery listings, images, quote buttons and custom forms.

## Admin console

| Menu | What administrators can do |
| --- | --- |
| **Command Center** | View inquiry, catalogue and machinery counts, invoice totals and service status. The gross invoiced amount is the sum of invoice totals. |
| **Company & Logo CMS** | Maintain company details, contact information, GSTIN and PAN, bank information, logo and browser icon. |
| **Hero & Content CMS** | Edit the hero and About content used by the legacy homepage layout. |
| **Products & Services** | Add, edit and remove catalogue entries for products and manufacturing services. |
| **Machine Shop Fleet** | Add, edit and remove machinery records for CMS machinery listings. |
| **RFQ Inquiries CRM** | Search and filter quote requests, add internal notes, and move requests through New, In Review, Quoted, Approved or Archived. |
| **Billing & Invoicing** | Create GST invoices, reuse saved customers, review the invoice ledger, update payment status and print invoices. |
| **Branding & SEO** | Set company identity, colours, typography, website and admin themes, social links, navigation, email branding and search metadata. |
| **Pages & publishing** | Build pages with reorderable blocks, preview changes, save drafts, publish immediately or schedule publication. Load and republish a revision to restore it. View custom form submissions and reuse images from the media library. |
| **Company documents** | Create branded quotations, purchase orders, delivery challans, payslips, reports and email HTML. Add branches, choose the issuing branch, preview documents, print or save PDF through the browser, and download HTML. |
| **ISO compliance certificates** | Record a company’s issued ISO certificates, filter current and historical records by status, review the 30-day expiry list, and link each renewal to its previous certificate. Attach the issued PDF in private storage. |
| **Portal access** | Create employee, customer and vendor accounts and upload private files for a selected recipient. |
| **Domain management** | Super administrators can register and verify hostnames, activate approved domains, select the primary domain, redirect an old domain and review domain migration history. |

## Job work manufacturing ERP

| Admin section | Workflow |
| --- | --- |
| **Command Center** | Filter job work metrics by branch, customer and date within the signed-in company. Review stock ageing, job progress, dispatched and unbilled challans, taxable revenue, GST, gross invoicing, payments and outstanding amounts. |
| **Sales and CRM** | Keep the existing RFQ statuses. Save numbered branded quotation revisions with component lines, drawing and rate references, validity, delivery dates and terms. Convert an approved customer-material quotation into a linked work order. |
| **Master Data** | Maintain the original billing customers with payment terms, multiple shipping addresses, billing frequency and portal access. Record independent component drawing and rate revisions. Configure private operating details on existing machinery. |
| **Customer Material Management** | Record multi-line inward challans, confirm accepted and rejected stock by batch, and post material returns, scrap disposal and process loss. The stock ledger keeps quantity and weight separately and derives balances from posted movements. |
| **Production Management and Quality Control** | Plan job cards against confirmed work orders and batches, issue customer material, post operation-level production and capture inspection measurements. Final inspection allocates accepted, rejected, rework and scrap balances. Generate branded inspection reports. |
| **Dispatch Management** | Draft, confirm and post finished-goods Delivery Challans against quality-approved stock. Record acknowledgments and reverse eligible dispatches when stock has physically returned. Print through Company Documents. |
| **Billing and Finance** | Preview and finalize consolidated service invoices from delivered challan lines. Select a fortnight, calendar month or custom period, include earlier eligible deliveries and bill partial quantities. Track allocations and print the annexure. Record receipts, TDS, advances and outstanding balances separately. |
| **Reports and Analytics** | Run reconciliation and report filters by branch, customer and date. Export reports as CSV or Excel XML, or print and save branded reports to PDF through the browser. Profitability estimates use the job’s saved machine rate and recorded processing costs. |
| **Portal Management and Administration** | Assign ERP roles by branch, control the sections visible to each customer, and review alerts and billing drafts. The existing vendor portal and private file sharing remain available. |

The customer-owned material workflow starts with an RFQ and quotation, then follows the work order, inward challan, job card, production, quality approval, outward challan, consolidated invoice, payment and reconciliation. Customer-supplied material moves through the stock ledger without creating purchase costs or supplier payables. Job work invoices use service charges and exclude customer material value.

The customer portal shows enabled records for the linked customer. The employee portal shows assigned shop-floor work and allows authorized production and final inspection entry. Drawing attachments are stored in the private R2 bucket with authorized two-minute download links.

## December manufacturing upgrade

- **Sales and CRM** adds the customer pipeline, contact history, sample development, private quotation costing, agreement register, and manual PO amendments. Purchase orders preserve drawing references and agreed rates by line.
- **Production Management** adds drawing-specific process plan revisions. Job cards with a selected plan enforce first-setting approval, scheduled in-process inspection and clearance before the next operation.
- **Quality Control** adds instrument calibration, sample and piece-by-piece final inspection, and rejection and rework cases. Staff with appropriate branch roles can record or approve inspections in the assigned work view.
- **Material management and dispatch** identify company-owned material reserved to a work order. Posted Delivery Challans link to final inspection quantities and support private proof of delivery.
- **Reports and Analytics** adds manufacturing traceability, new sales and quality reports, and operation quality alerts from database records. See [the implementation guide](ERP-IMPLEMENTATION.md#9-december-2026-upgrade-brief-audit) for scope and deployment status.

## Billing details

- Invoices support suggested invoice numbers, invoices and due dates, customer GSTIN, billing address, place of supply and delivery challan references.
- Line items capture description, HSN/SAC, quantity, unit and rate. The system calculates CGST and SGST for local supply, or IGST for interstate supply, along with the rounded total and amount in words.
- Administrators record payment status as Unpaid, Partially Paid, Paid or Cancelled. The invoice view provides a branded layout for printing or saving as a PDF through the browser.

## Access and setup

| Who | Local entry point | Access |
| --- | --- | --- |
| Website visitors | `/` | Browse published pages and submit quote requests or website forms. |
| Administrators | `/admin` | Sign in to manage content, inquiries, billing, documents and portal accounts. |
| Super administrators | `/admin` | Use the admin console and manage domains. |
| Employees, customers and vendors | `/employee`, `/customer`, `/vendor` | Sign in to view and download files assigned to their account. Private download links expire after two minutes. |

- The local app runs on `localhost:3000` and uses the project’s PostgreSQL instance on port `5433`. The health endpoint is `/api/v1/health`.
- Public image uploads and private document sharing require separate Cloudflare R2 buckets. Public media also requires a configured media URL.
- Additional websites and companies require configuration. Sites have separate content and form submissions. Companies have separate billing, branch and document records. Activating a public domain requires DNS ownership verification, HTTPS and approved hosting configuration.
- The site generates search metadata, structured data, `robots.txt` and a sitemap based on its primary domain. A CMS page published at `/` takes precedence over the built-in company homepage. Temporary public branding can override the CMS logo and browser icon on the primary site.

## Example workflow

A visitor submits an RFQ. An administrator reviews the request, adds internal notes and prepares a branded quotation. If the customer proceeds, the administrator creates a GST invoice and updates its payment status as payments arrive. With private file storage configured, the administrator can upload the finished document to the customer’s portal.

The automated development test follows ABC Engineering from RFQ approval and receipt of 1,000 blanks through 800 processed components, three challans and a single ₹22,125 GST invoice. It verifies 200 raw blanks, 30 accepted finished components and 20 rejected components after dispatch, plus partial payment, reconciliation and access isolation. See the [ERP implementation and verification note](ERP-IMPLEMENTATION.md) for API routes, migrations, configuration and remaining work.
