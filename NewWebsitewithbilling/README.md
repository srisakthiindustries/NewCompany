# Enterprise ERP and website CMS

## Run locally

Use Node 22.12 or newer and PostgreSQL 14 or newer. Copy `.env.example` to `.env`, configure the database connection and set a random `AUTH_SECRET`. On a fresh database set `ADMIN_EMAIL` and `ADMIN_PASSWORD` to create the first super administrator. Omitting those values leaves a new installation without an administrator. Existing users and password hashes are preserved. Rotate any credentials from the former sample deployment before exposing it and sign in again after upgrading.

Auditor, employee, customer and vendor portal sign-in requires a verification code sent to the account's saved email. Set `PORTAL_EMAIL_RESEND_API_KEY` and `PORTAL_EMAIL_FROM` in the server environment with a Resend key and an address on a verified sending domain. Restart the app after configuring the mail settings. Portal sign-in is available when email delivery is configured.

Invite employee, customer and vendor accounts from **Portal Management → Portal access** and auditor accounts from **Company Master → Auditor accounts**. Recipients have 48 hours to set their password using the invitation link. Resending replaces the previous link. Send invitations from the public ERP address for recipients on other devices. An invitation sent from the local development address links to that same local address.

```sh
npm ci
npm run dev
```

Open `http://localhost:3000/admin` after Next.js reports it is ready. `npm run dev` checks the configured database before it starts Next.js. If the local database is down, it starts the existing PostgreSQL cluster in `db_data/` on the configured port and waits for it to accept the app's connection. Set `POSTGRES_DATA_DIR` if your local cluster lives elsewhere, and set `POSTGRES_BIN` if `pg_ctl` is outside your `PATH` or the standard Windows PostgreSQL installation path. `POSTGRES_BIN` is the directory containing `pg_ctl`. For a fresh setup, initialize a local cluster or configure an existing PostgreSQL service first. A cluster started by this command stays running when Next.js stops.

Next.js serves the site and the API on the same port. Localhost and 127.0.0.1 are enabled in development. For production, run `npm run build` followed by `npm start` and set `DEFAULT_DOMAIN` to the exact preconfigured bootstrap hostname. Restrict connections to the application port to the trusted ingress. Set `TRUST_INGRESS=true` only behind a proxy that overwrites the forwarded protocol header.

The server migrates PostgreSQL under an advisory lock. The first site and company retain the existing public-schema CMS and financial records. New sites have their own catalogue, CMS and form submissions. Additional companies have separate schemas for people, branches, billing and document records. Deploy each environment against its own database and secrets. Back up the database using your established procedure before rolling out the migration.

On a **new empty database**, `npm run seed` before first startup imports the repository’s original manufacturing website content. It excludes sample invoices, customers and inquiries. Standard startup creates a neutral site. Existing deployments keep their content. `npm run sync-rds` applies the same schema to the explicitly configured RDS target. When connecting via an SSH tunnel, use a hostname that matches the RDS certificate and configure the RDS CA through `PG_CA_PEM`.

## Administration

The primary public site uses the temporary Shri Sakthi logo and favicon by default. Set `TEMPORARY_PUBLIC_BRANDING=false` and restart Next.js to restore the CMS branding. Published CMS pages remain available, and a published homepage takes precedence over the built-in company homepage.

- **Company & Logo CMS** manages contact, tax, banking, logo and favicon settings. **Branding & SEO** manages company identity, colors, typography, theme, social links, search metadata, navigation, email branding and the public media origin. The legacy homepage also exposes its section copy here.
- **Pages & publishing** supports homepage and custom paths, block ordering, previews, drafts, revision history, scheduled publication and form submissions. Publishing a revision at `/` replaces the original landing page. Enter one field label per line for a form block. Load a previous revision and publish it to restore its contents. The latest due publication wins. Navigation accepts published page paths separated by spaces.
- **Portal access** creates role-specific accounts and assigns private files. Each employee, customer or vendor sees their own website documents. **Company documents** creates branded quotations, purchase orders, delivery challans, payslips, reports and email HTML. Select a branch and use the print dialog for PDF output. Email HTML can be exported for your mail system.
- **Domain management** is available to super administrators. Enable `MULTI_WEBSITE` for additional sites. Enable `MULTI_COMPANY` to allow the bootstrap company’s super administrator to provision isolated companies and assign domains centrally. Manage another site's content by signing into its active hostname.
- The API is under `/api/v1`. Existing `/api` callers are supported. Account permissions are checked against the database. Unknown hosts receive HTTP 421. The host-independent health endpoint is `/api/v1/health`.

### ISO compliance certificates

Open **Admin → Company Documents → ISO compliance certificates**. Company administrators can record the ISO standard, certification body, certificate number, issue and expiry dates, scope, notes and an optional issued PDF. Select **Record renewal** on the existing record to link the new certificate and retain its predecessor. The register shows expired certificates and those expiring within 30 days using Indian dates. A future-dated renewal takes effect on its issue date. Expiry alerts appear in the register.

Startup applies `server/compliance-certificates.sql` to each company schema. The administrator-only API uses `GET` and `POST /api/v1/compliance/certificates` and `GET /api/v1/compliance/certificates/:id/download`. `POST` accepts JSON metadata or multipart form data with a single PDF of up to 10 MB. Downloads require private R2 configuration and signed URLs expire after two minutes.

### Customer GSTIN prefill

In **Admin → Master Data → Customer Master**, enter a GSTIN on the new or edit customer page and choose **Prefill from GSTIN**. The lookup fills blank customer, tax and billing address fields. Review the registration status and details before saving.

The app defaults to the provider's test environment. Set `GST_SANDBOX_API_KEY` and `GST_SANDBOX_API_SECRET` in the server's `.env` and restart to try a documented test GSTIN such as `29AFSPB9500E1ZY`. For live GST registration lookups, explicitly set `GST_LOOKUP_MODE=production` and supply `GST_PRODUCTION_API_KEY` and `GST_PRODUCTION_API_SECRET`. [Provider setup](https://developer.sandbox.co.in/guides/get-started/quickstart.md) · [GSTIN lookup reference](https://developer.sandbox.co.in/api-reference/gst/compliance/endpoints/public/search_gstin.md)

### GST treatment, export and SEZ records

- **Master Data** has GST profiles and supporting PDFs in Customer Master and Vendor Master. Select a vendor on a company-owned material inward to include the receipt in GST purchase review.
- **Billing and Finance → GST Configuration** holds branch GST registrations, the LUT Master, the outward GST register and vendor ITC reviews. LUT approval requires the matching ARN and verified acknowledgement PDF. The ERP derives expiry from the selected financial year. Accounts staff can use their assigned branches from the employee portal.
- Choose proposed tax treatment on a quotation or work order. The quotation can produce a proforma invoice before an LUT is approved. At final billing, choose the supplier branch and the applicable place of supply. Export and SEZ invoices have eligibility and supplier LUT checks, printed endorsements and a supporting document register. Classified invoices retain their original GST details for review and reporting.
- The outward register exposes return categories and e-invoice supply type codes. The purchase register records a finance review with a verified purchase invoice and GSTR-2B reference. These registers support review and document tracking. They do not submit returns, create IRNs or e-way bills, post credit/debit notes or claim refunds or ITC.

## Job work manufacturing ERP

Open `http://localhost:3000/admin` with a company administrator account. Add an operating branch under **Company Documents** and create or reuse employee accounts under **Portal Management**. Assign staff roles under **Administration → ERP branch access**. Create or find the existing customer in **Master Data** and set the billing frequency and portal visibility as needed.

The ERP uses the same application, PostgreSQL database and versioned API. The existing startup schema setup applies additive changes from `company.sql`, `site.sql` and `erp-*.sql` for each company and site. Manual invoices and legacy documents stay in their original ledgers. Historical balances require an approved opening process. Private engineering uploads use the existing separate R2 buckets and two-minute signed URLs.

Take a job from an approved RFQ or an incoming customer order through inward material, production, final quality approval, dispatch, job work billing, payment and material reconciliation. Use **Billing and Finance → Job work billing** to choose a period and preview the invoice and annexure before finalizing. Use **Administration → ERP reminders & drafts** to set branch review thresholds and enable optional billing drafts. Run future billing draft preparation from the approved scheduler with `npm run draft-job-work-invoices`. The command prepares drafts for review. Invoice finalization and customer communications require separate actions.

The full workflow, permissions, API routes and rollout limits are documented in [ERP-IMPLEMENTATION.md](ERP-IMPLEMENTATION.md). [FEATURE-NOTE.md](FEATURE-NOTE.md) is the operator-facing feature list.

The December upgrade adds prospect and sample management, PO agreements and amendments, versioned manufacturing plans, and quality enforcement for jobs with a selected plan. Use **Reports and Analytics → Manufacturing traceability** to search a customer PO, part, job card or batch. See the [upgrade audit, operator guide and rollback plan](ERP-IMPLEMENTATION.md#9-december-2026-upgrade-brief-audit).

## Production infrastructure and domain approval

The templates in `deploy/` are inputs for an infrastructure operator. Review and explicitly authorize each production change set. Build the supplied Dockerfile, push the image to your authorized ECR repository, and pass its immutable image reference to `fargate.yaml`. Supply the existing cluster, VPC, private subnets, security group, ACM-backed HTTPS listener, ALB DNS name and execution role. Use the ALB HTTP listener’s redirect action for HTTPS, and a fixed error response on unmatched HTTPS hosts. Supply the existing regional Web ACL and ALB ARN to associate WAF. Review existing associations before approval.

The Fargate execution role needs the ECR image, CloudWatch Logs delivery, and read access to the designated Secrets Manager secret and its KMS key where applicable. The application requires no AWS domain provisioning credentials. Configure PostgreSQL access from the task security group and HTTPS egress for R2. The secret must contain the keys referenced by the task template, including the RDS CA certificate bundle. Connect the bootstrap hostname to an approved HTTPS listener with a matching certificate before using the admin panel.

1. Add the hostname from Domain management. Choose its website, type and landing route. Register each WWW, apex or portal hostname separately.
2. Publish the generated TXT ownership proof. Point a CNAME to `DOMAIN_INGRESS` or use an apex alias/flattened A record. For Route 53, `route53.yaml` can create these two records for a new name after review. For Cloudflare use DNS-only mode during verification. For external DNS, enter the same records manually. Preserve existing mail (MX, SPF, DKIM and DMARC) records and check existing address records before a cutover.
3. Click **Verify**. Review the separate `domain.yaml` change set to obtain the ACM certificate and configure host-based routing on the existing listener. Publish ACM’s DNS validation CNAME at the authoritative provider and wait for issuance. Each listener rule requires an unused priority.
4. With the approved infrastructure change deployed, record its approval using `node server/approve-domain.js HOST CHANGE_REFERENCE` against the correct environment and database. Click **Activate**. Activation rechecks TXT ownership, DNS targeting, TLS and the application routing challenge. The first activated domain becomes primary.
5. For migration, activate the destination, confirm portal access and update external identity-provider callback URLs, integrations and email providers as applicable. Select **Primary**, then explicitly choose **Redirect** on the old host for a permanent path-preserving redirect. A former bootstrap host can be registered to website 1 before migration. Keep its DNS, certificate and listener rule in place while serving redirects. The admin records migration history. Restore the former primary after rechecking DNS and TLS if rollback is required.

HTML metadata, structured data, robots and sitemaps resolve the current primary at request time. Site responses disable caching. If adding a CDN, bypass caching for dynamic routes or implement host-specific invalidation in the deployment.

## Media

Create separate public and private R2 buckets and issue a bucket-scoped credential. Configure a public custom domain on the public bucket, then set its HTTPS origin in Branding & SEO or supply `R2_DEFAULT_PUBLIC_URL`. Leave public access disabled on the private bucket. Images are stored with a file ID, site, company, bucket and object key. The relative file route resolves the current public origin. Private downloads require the recipient’s account and expire after two minutes. Preserve the first site's historic `public/uploads` files on a durable volume or migrate them to R2 and update their CMS references before replacing an existing server.

## Verification

`npm run build` builds the Next.js site and API. Run `npx prisma validate` with `DATABASE_URL` set to validate the registry model. The first request applies the PostgreSQL definitions in `server/registry.sql`, `server/company.sql`, `server/site.sql` and `server/erp-*.sql`.

Set `PLATFORM_TEST_DATABASE_URL` to an empty disposable PostgreSQL database and run `node test/platform.mjs`. It creates legacy and ERP fixtures in that database for the ABC Engineering workflow and tests migrations, state transitions, stock and billing concurrency, approval checks, payment allocations, reconciliation, account isolation, legacy CMS behavior and the manual invoice path. R2 and domain infrastructure calls use test fixtures. Use a separate staging run for live storage, DNS and HTTPS.
