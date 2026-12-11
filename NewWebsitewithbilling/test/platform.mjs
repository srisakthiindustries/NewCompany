// Run against a dedicated, empty test database.
import { mock } from 'node:test';
import dns from 'node:dns/promises';
import https from 'node:https';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
if (!process.env.PLATFORM_TEST_DATABASE_URL)
  throw new Error(
    'Set PLATFORM_TEST_DATABASE_URL to an empty disposable PostgreSQL database'
  );
Object.assign(process.env, {
  DATABASE_URL: process.env.PLATFORM_TEST_DATABASE_URL,
  PGSSL: 'false',
  NODE_ENV: 'test',
  APP_ENV: 'test',
  DEFAULT_DOMAIN: 'bootstrap.example.test',
  MULTI_COMPANY: 'true',
  MULTI_WEBSITE: 'true',
  ADMIN_USERNAME: 'owner',
  ADMIN_PASSWORD: randomBytes(20).toString('hex'),
  ADMIN_EMAIL: 'owner@example.test',
  PORTAL_EMAIL_RESEND_API_KEY: '',
  PORTAL_EMAIL_FROM: '',
  AUTH_SECRET: randomBytes(32).toString('hex')
});
for (const name of ['R2_ENDPOINT','R2_ACCOUNT_ID','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY','R2_PUBLIC_BUCKET','R2_PRIVATE_BUCKET'])
  process.env[name] = '';
const { pool } = await import('../server/db.js');
const { initializePlatform } = await import('../server/platform.js');
const { default: app } = await import('../server/index.js');
const { websitePage } = await import('../server/website-page.js');
const { companyTransaction, requireBranchRole } =
  await import('../server/erp-access.js');
const existing = await pool.query(
  "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'"
);
assert.equal(Number(existing.rows[0].count), 0, 'Use an empty test database');
const baseline = readFileSync(
  new URL('../server/company.sql', import.meta.url),
  'utf8'
).split('ALTER TABLE billing_customers')[0];
await pool.query(baseline);
const oldCustomer = (
  await pool.query(
    "INSERT INTO billing_customers (customer_name, shipping_address) VALUES ('Legacy billing customer', 'Existing delivery address') RETURNING id"
  )
).rows[0];
await initializePlatform();
await initializePlatform();
const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const host = process.env.DEFAULT_DOMAIN;
async function call(
  path,
  {
    domain = host,
    method = 'GET',
    body,
    token,
    status = 200,
    contentType = 'application/json'
  } = {}
) {
  const http = await import('node:http');
  const response = await new Promise((resolve, reject) => {
    const r = http.request(
      {
        host: '127.0.0.1',
        port: server.address().port,
        method,
        path,
        headers: {
          Host: domain,
          'Content-Type': contentType,
          ...(token ? { Authorization: 'Bearer ' + token } : {})
        }
      },
      (res) => {
        let data = '';
        res.on('data', (b) => (data += b));
        res.on('end', () =>
          resolve({
            code: res.statusCode,
            data,
            type: res.headers['content-type']
          })
        );
      }
    );
    r.on('error', reject);
    r.end(
      Buffer.isBuffer(body) ? body : body ? JSON.stringify(body) : undefined
    );
  });
  assert.ok(
    [status].flat().includes(response.code),
    path + ' ' + response.data.slice(0, 120)
  );
  return response.type?.includes('application/json')
    ? JSON.parse(response.data)
    : response.data;
}
try {
  await call('/api/v1/content', {
    domain: 'unregistered.example.test',
    status: 421
  });
  const { token } = await call('/api/v1/auth/login', {
    method: 'POST',
    body: { username: 'owner', password: process.env.ADMIN_PASSWORD }
  });
  const post = (path, body, status = 201) =>
    call('/api/v1/' + path, { method: 'POST', token, body, status });
  const gstLookupPath = 'billing/customers/gst-lookup';
  const sandboxGstin = '29AFSPB9500E1ZY';
  const gstTestEnv = {
    GST_LOOKUP_MODE: 'sandbox',
    GST_SANDBOX_API_KEY: 'fixture-key',
    GST_SANDBOX_API_SECRET: 'fixture-secret'
  };
  const priorGstEnv = Object.fromEntries(Object.keys(gstTestEnv).map((key) => [key, process.env[key]]));
  let authCalls = 0;
  let lookupCalls = 0;
  let authExpired = false;
  const mockedGstFetch = mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers['x-api-key'], 'fixture-key');
    if (url === 'https://test-api.sandbox.co.in/authenticate') {
      assert.equal(options.headers['x-api-secret'], 'fixture-secret');
      return Response.json({ code: 200, data: { access_token: 'fixture-token-' + ++authCalls } });
    }
    assert.equal(url, 'https://test-api.sandbox.co.in/gst/compliance/public/gstin/search');
    assert.equal(options.headers.authorization, 'fixture-token-' + authCalls);
    assert.equal(Object.hasOwn(options.headers, 'x-api-secret'), false);
    lookupCalls++;
    if (authExpired) {
      authExpired = false;
      return Response.json({ code: 401 }, { status: 401 });
    }
    if (JSON.parse(options.body).gstin !== sandboxGstin)
      return Response.json({ code: 200, data: { status_cd: '0', error: { error_cd: 'FO8000' } } });
    return Response.json({
      code: 200,
      data: {
        status_cd: '1',
        data: {
          gstin: sandboxGstin, lgnm: 'Fixture Legal Name', tradeNam: 'Fixture Trade Name',
          dty: 'Regular', sts: 'Active',
          pradr: { addr: { st: 'Fixture Street', stcd: 'Karnataka', pncd: '560048' } }
        }
      }
    });
  });
  try {
    delete process.env.GST_SANDBOX_API_KEY;
    process.env.GST_LOOKUP_MODE = 'sandbox';
    await post(gstLookupPath, { gstin: sandboxGstin }, 503);
    Object.assign(process.env, gstTestEnv);
    await call('/api/v1/' + gstLookupPath, { method: 'POST', body: { gstin: sandboxGstin }, status: 401 });
    await post(gstLookupPath, { gstin: 'invalid-gstin' }, 400);
    assert.equal(authCalls + lookupCalls, 0);
    const prefill = await post(gstLookupPath, { gstin: sandboxGstin.toLowerCase() }, 200);
    assert.deepEqual(prefill, {
      mode: 'sandbox', registration_status: 'Active',
      fields: {
        gstin: sandboxGstin, company_name: 'Fixture Legal Name', customer_name: 'Fixture Trade Name',
        gst_treatment: 'Regular', pan: 'AFSPB9500E', state_code: '29', state: 'Karnataka',
        billing_address: 'Fixture Street, Karnataka, 560048'
      }
    });
    await post(gstLookupPath, { gstin: '07CQZCD1111I4Z7' }, 404);
    assert.equal(authCalls, 1);
    authExpired = true;
    await post(gstLookupPath, { gstin: sandboxGstin }, 200);
    assert.equal(authCalls, 2);
    assert.equal(lookupCalls, 4);
  } finally {
    mockedGstFetch.mock.restore();
    for (const [key, value] of Object.entries(priorGstEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  const customer = (
    await post('billing/customers', {
      customer_name: 'ABC Engineering',
      customer_code: 'abc',
      gstin: '33ABC123',
      billing_address: 'ABC Engineering Works',
      shipping_addresses: ['Factory', 'Stores'],
      billing_frequency: 'fortnightly',
      opening_outstanding: '1250.25',
      credit_period_days: 30
    })
  ).data;
  assert.equal(customer.customer_code, 'ABC');
  assert.equal(customer.shipping_address, 'Factory');
  assert.deepEqual(customer.shipping_addresses, ['Factory', 'Stores']);
  assert.equal(customer.opening_outstanding, '1250.25');
  assert.equal(customer.active, true);
  await post(
    'billing/customers',
    { customer_name: 'Renamed duplicate', gstin: '33abc123' },
    409
  );
  await post(
    'billing/customers',
    { customer_name: 'Another company', customer_code: 'abc' },
    409
  );
  await post(
    'billing/customers',
    { customer_name: 'Bad data', billing_frequency: 'invalid' },
    400
  );
  const customers = (await call('/api/v1/billing/customers', { token })).data;
  assert.equal(
    customers.find((row) => row.id === oldCustomer.id).shipping_address,
    'Existing delivery address'
  );
  const updateCustomer = (id, body, status = 200) =>
    call('/api/v1/billing/customers/' + id, {
      method: 'PATCH',
      token,
      body,
      status
    });
  const reservedCode = (await updateCustomer(oldCustomer.id, { customer_code: 'cus-0001' })).data;
  assert.equal(reservedCode.customer_code, 'CUS-0001');
  const inactive = (await updateCustomer(customer.id, { active: false })).data;
  assert.equal(inactive.active, false);
  assert.equal(inactive.gstin, customer.gstin);
  const concurrent = await Promise.all([
    post(
      'billing/customers',
      { customer_name: 'Concurrent customer', gstin: '33XYZ123' },
      [201, 409]
    ),
    post(
      'billing/customers',
      { customer_name: 'Concurrent customer', gstin: '33XYZ123' },
      [201, 409]
    )
  ]);
  assert.equal(concurrent.filter((result) => result.success).length, 1);
  assert.equal(concurrent.find((result) => result.success).data.customer_code, 'CUS-0002');
  assert.match(
    concurrent.find((result) => !result.success).message,
    /already exists/
  );
  await post('domains/sites', {
    name: 'Second company',
    newCompany: true,
    email: 'admin@second.test',
    password: 'isolated-test-password'
  });
  const { sites } = await call('/api/v1/domains', { token });
  const site = sites.find((s) => s.name === 'Second company'),
    domain = 'second.example.test';
  await post('domains', { websiteId: site.id, domain, domainType: 'custom' });
  await post('domains', { websiteId: 1, domain, domainType: 'custom' }, 409);
  await call('/api/v1/content', { domain, status: 421 });
  const rows = (await call('/api/v1/domains', { token })).domains;
  await post('domains/' + rows[0].id + '/activate', {}, 409);
  const record = rows[0];
  process.env.DOMAIN_INGRESS = 'ingress.example.test';
  mock.method(dns, 'resolveTxt', async (name) =>
    name === '_website-verification.' + domain
      ? [[record.verificationToken]]
      : []
  );
  mock.method(dns, 'resolveCname', async () => [process.env.DOMAIN_INGRESS]);
  await post('domains/' + record.id + '/verify', {}, 200);
  await post('domains/' + record.id + '/activate', {}, 409);
  await pool.query(
    'INSERT INTO "DomainVerification" ("domainId",action,actor) VALUES ($1,$2,$3)',
    [record.id, 'infrastructure-approved', 'test-operator']
  );
  const challenge = await call('/.well-known/website-routing', { domain });
  mock.method(https, 'get', (options, callback) => {
    assert.equal(options.hostname, process.env.DOMAIN_INGRESS);
    assert.equal(options.servername, domain);
    const response = Readable.from([challenge]);
    response.statusCode = 200;
    callback(response);
    return new EventEmitter();
  });
  await post('domains/' + record.id + '/activate', {}, 200);
  mock.restoreAll();

  assert.equal(
    (await call('/api/v1/content', { domain })).company.company_name,
    'Second company'
  );
  await call('/api/v1/billing/invoices', { domain, token, status: 403 });
  await call('/api/v1/billing/customers/' + customer.id, {
    domain,
    token,
    method: 'PATCH',
    body: { active: true },
    status: 403
  });
  const secondCompany = await call('/api/v1/auth/login', {
    domain,
    method: 'POST',
    body: { username: 'admin@second.test', password: 'isolated-test-password' }
  });
  const secondCustomers = await call('/api/v1/billing/customers', {
    domain,
    token: secondCompany.token
  });
  assert.deepEqual(secondCustomers.data, []);
  await post('cms/pages', {
    slug: '/news',
    title: 'Internal draft',
    blocks: []
  });
  assert.equal((await call('/api/v1/content')).pages.length, 0);
  await post('cms/pages', {
    slug: '/news',
    title: 'Live news',
    blocks: [],
    publishAt: new Date().toISOString()
  });
  await post('cms/pages', {
    slug: '/news',
    title: 'Later',
    blocks: [],
    publishAt: '2099-01-01'
  });
  assert.equal((await call('/api/v1/content')).pages[0].title, 'Live news');
  assert.equal((await call('/api/v1/content', { domain })).pages.length, 0);
  assert.match(await call('/sitemap.xml'), /bootstrap.example.test\/news/);
  const acct = {
    role: 'vendor',
    email: 'vendor@example.test',
    password: 'vendor-test-password'
  };
  await post('upload/accounts', { email: acct.email, role: acct.role }, 503);
  const requestPortalCode = (username, password, status = 202) => call('/api/v1/auth/login', {
    method: 'POST', body: { username, password }, status
  });
  const verifyPortalCode = (challengeId, code, status = 200) => call('/api/v1/auth/verify-email', {
    method: 'POST', body: { challengeId, code }, status
  });
  process.env.PORTAL_EMAIL_RESEND_API_KEY = 'fixture-mail-key';
  process.env.PORTAL_EMAIL_FROM = 'Portal <portal@example.test>';
  const sentCodes = new Map();
  const sentInvites = new Map();
  const usedMailKeys = new Set();
  let failNextPortalEmail = false;
  mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(options.headers.Authorization, 'Bearer fixture-mail-key');
    const message = JSON.parse(options.body);
    const challengeId = options.headers['Idempotency-Key'].split('/')[1];
    assert.equal(message.from, process.env.PORTAL_EMAIL_FROM);
    assert.equal(message.to.length, 1);
    assert.ok(message.to[0].endsWith('@example.test'));
    assert.ok(!usedMailKeys.has(challengeId));
    usedMailKeys.add(challengeId);
    if (failNextPortalEmail) {
      failNextPortalEmail = false;
      return Response.json({ message: 'Fixture send failure' }, { status: 503 });
    }
    if (options.headers['Idempotency-Key'].startsWith('portal-invite/')) {
      const link = new URL(message.text.match(/https?:\/\/[^\s]+/)[0]);
      assert.equal(link.pathname, '/portal-invitation');
      assert.equal(link.origin, 'https://' + host);
      sentInvites.set(message.to[0], link.hash.slice(1));
    } else sentCodes.set(challengeId, message.text.match(/\b\d{6}\b/)[0]);
    return Response.json({ id: 'fixture-mail-id' });
  });
  const acceptInvite = (inviteToken, password, status = 200, domain = host) => call('/api/v1/auth/accept-invitation', {
    method: 'POST', body: { token: inviteToken, password }, domain, status
  });
  const inviteAndActivate = async (path, account) => {
    const invitation = await post(path, { email: account.email, role: account.role });
    assert.equal(invitation.invitation_status, 'Invited');
    assert.equal(invitation.token, undefined);
    const activated = await acceptInvite(sentInvites.get(account.email), account.password);
    assert.equal(activated.email, account.email);
    return activated;
  };
  const vendorInvite = { email: acct.email, role: acct.role };
  failNextPortalEmail = true;
  assert.equal((await post('upload/accounts', vendorInvite)).invitation_status, 'Delivery failed');
  await requestPortalCode(acct.email, acct.password, 401);
  await post('upload/accounts', vendorInvite, 429);
  const ageInvite = () => pool.query(`UPDATE portal_account_invitations
    SET requested_at=now()-interval '2 minutes' WHERE recipient_email=$1`, [acct.email]);
  await ageInvite();
  assert.equal((await post('upload/accounts', vendorInvite)).invitation_status, 'Invited');
  const oldInvite = sentInvites.get(acct.email);
  await acceptInvite(oldInvite, acct.password, 410, domain);
  await acceptInvite(oldInvite, 'short', 400);
  await ageInvite();
  await inviteAndActivate('upload/accounts', acct);
  await acceptInvite(oldInvite, acct.password, 410);
  await acceptInvite(sentInvites.get(acct.email), acct.password, 410);
  await post('upload/accounts', vendorInvite, 409);
  const invitationPage = await websitePage({ host }, '/portal-invitation');
  assert.equal(invitationPage.status, 200);
  assert.equal(invitationPage.metadata.noindex, true);
  const portalLogin = async (username, password) => {
    const challenge = await requestPortalCode(username, password);
    assert.equal(challenge.requiresEmailVerification, true);
    assert.equal(challenge.token, undefined);
    return verifyPortalCode(challenge.challengeId, sentCodes.get(challenge.challengeId));
  };
  const vendorChallenge = await requestPortalCode(acct.email, acct.password);
  assert.equal(vendorChallenge.token, undefined);
  assert.equal(vendorChallenge.maskedEmail, 'v•••@example.test');
  const vendorCode = sentCodes.get(vendorChallenge.challengeId);
  await requestPortalCode(acct.email, acct.password, 429);
  await verifyPortalCode(vendorChallenge.challengeId, vendorCode === '000000' ? '999999' : '000000', 401);
  const login = await verifyPortalCode(vendorChallenge.challengeId, vendorCode);
  await verifyPortalCode(vendorChallenge.challengeId, vendorCode, 401);
  await call('/api/v1/billing/invoices', { token: login.token, status: 403 });
  await call('/api/v1/billing/customers', { token: login.token, status: 403 });
  assert.deepEqual(
    await call('/api/v1/upload/documents', { token: login.token }),
    []
  );
  await post('documents/branches', {
    name: 'Works',
    address: 'Branch address'
  });
  await post('documents/branches', {
    name: 'Stores Annex',
    address: 'Annex address'
  });
  await inviteAndActivate('upload/accounts', {
    email: 'operator@example.test',
    password: 'employee-test-password',
    role: 'employee'
  });
  const access = await call('/api/v1/erp/access', { token });
  const employee = access.employees[0];
  const grant = {
    branchId: 1,
    userId: employee.id,
    role: 'machine_operator',
    assigned: true,
    reason: 'Assigned to Works'
  };
  const setBranchRole = (body, status = 200) =>
    call('/api/v1/erp/access', { token, method: 'PUT', body, status });
  assert.equal((await setBranchRole(grant)).changed, true);
  assert.equal((await setBranchRole(grant)).changed, false);
  const employeeRole = { id: employee.id, role: 'employee' };
  const checkRole = (branchId, roles) =>
    companyTransaction({ companyId: 1 }, (client) =>
      requireBranchRole(client, employeeRole, branchId, roles)
    );
  await checkRole(1, ['machine_operator']);
  await assert.rejects(checkRole(1, ['accounts']), { status: 403 });
  await assert.rejects(checkRole(2, ['machine_operator']), { status: 403 });
  await call('/api/v1/erp/access', { token: login.token, status: 403 });
  await call('/api/v1/erp/access', { domain, token, status: 403 });
  assert.equal(
    (
      await setBranchRole({
        ...grant,
        assigned: false,
        reason: 'Shift reassignment'
      })
    ).changed,
    true
  );
  await assert.rejects(checkRole(1, ['machine_operator']), { status: 403 });
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int AS count FROM erp_audit_events WHERE entity='branch_role'"
      )
    ).rows[0].count,
    2
  );
  await updateCustomer(customer.id, { active: true });
  const componentValues = {
    customer_id: customer.id,
    customer_part_number: 'ABC-001',
    internal_part_number: 'INT-001',
    name: 'Machined blank',
    drawing: {
      drawing_number: 'ABC-DWG-001',
      revision: 'A',
      effective_on: '2026-11-01',
      unit: 'Nos',
      raw_weight: '1.25'
    },
    rate: {
      effective_on: '2026-11-01',
      rate: '25',
      method: 'component',
      hsn_sac: '9988',
      gst_rate: '18'
    }
  };
  const part = await post('erp/components', componentValues);
  await post(
    'erp/components',
    { ...componentValues, internal_part_number: 'INT-002' },
    409
  );
  const versions = await call(`/api/v1/erp/components/${part.id}`, { token });
  const orderValues = {
    branch_id: 1,
    customer_id: customer.id,
    customer_reference: 'ABC-PO-001',
    reference_date: '2026-12-01',
    lines: [
      {
        component_id: part.id,
        drawing_id: versions.drawings[0].id,
        rate_id: versions.rates[0].id,
        ordered_quantity: '1000',
        delivery_on: '2026-12-15'
      }
    ]
  };
  const rfq = (
    await post('inquiries', {
      customer_name: 'ABC Engineering',
      company_name: 'ABC Engineering',
      email: 'buyer@example.test',
      phone: '555-0100'
    })
  ).data;
  const gstRfqFields = {
    customer_name: 'GST registration fixture',
    email: 'rfq-gst@example.test',
    phone: '555-0100'
  };
  await post('inquiries', { ...gstRfqFields, gst_registration: 'yes' }, 400);
  await post('inquiries', { ...gstRfqFields, gst_registration: 'yes', gstin: '12345' }, 400);
  const unregisteredRfq = (await post('inquiries', {
    ...gstRfqFields,
    gst_registration: 'no',
    gstin: '33abcde1234f1z5'
  })).data;
  const gstRfqList = await call('/api/v1/inquiries?search=rfq-gst@example.test', { token });
  assert.equal(gstRfqList.count, 1);
  assert.equal(gstRfqList.data[0].gst_registered, false);
  assert.equal(gstRfqList.data[0].gstin, null);
  const unregisteredId = gstRfqList.data[0].customer_id;
  const repeatUnregisteredRfq = (await post('inquiries', {
    ...gstRfqFields,
    email: 'RFQ-GST@example.test'
  })).data;
  const repeatUnregisteredList = await call(`/api/v1/inquiries?search=${repeatUnregisteredRfq.rfq_number}`, { token });
  assert.equal(repeatUnregisteredList.data[0].customer_id, unregisteredId);
  const individualCustomer = (await call('/api/v1/billing/customers', { token })).data.find((row) => row.id === unregisteredId);
  assert.equal(individualCustomer.customer_name, gstRfqFields.customer_name);
  assert.equal(individualCustomer.email, gstRfqFields.email);
  assert.match(individualCustomer.customer_code, /^CUS-\d{4,}$/);
  await call(`/api/v1/inquiries/${unregisteredRfq.id}`, { method: 'DELETE', token });
  await call(`/api/v1/inquiries/${repeatUnregisteredRfq.id}`, { method: 'DELETE', token });

  const individualDetails = {
    customer_name: 'Individual RFQ fixture',
    email: 'individual-rfq@example.test',
    phone: '555-0109'
  };
  const personRfq = (await post('inquiries', {
    ...individualDetails, customer_type: 'individual',
    company_name: 'Old organization value', gst_registration: 'yes', gstin: 'invalid old value'
  })).data;
  assert.equal(personRfq.customer_type, 'individual');
  assert.equal(personRfq.company_name, null);
  const repeatedPerson = (await post('inquiries', { ...individualDetails, customer_type: 'individual' })).data;
  const businessWithSameContact = (await post('inquiries', {
    ...individualDetails, customer_type: 'business', company_name: individualDetails.customer_name
  })).data;
  const personalRows = (await call('/api/v1/inquiries?search=individual-rfq@example.test', { token })).data;
  const person = personalRows.find((row) => row.id === personRfq.id);
  assert.equal(person.gst_registered, null);
  assert.equal(person.gstin, null);
  assert.equal(personalRows.find((row) => row.id === repeatedPerson.id).customer_id, person.customer_id);
  assert.notEqual(personalRows.find((row) => row.id === businessWithSameContact.id).customer_id, person.customer_id);
  const personMaster = (await call('/api/v1/billing/customers', { token })).data.find((row) => row.id === person.customer_id);
  assert.equal(personMaster.customer_type, 'individual');
  assert.equal(personMaster.customer_name, individualDetails.customer_name);
  assert.equal(personMaster.company_name, '');
  assert.equal(personMaster.gstin, '');
  const updatedPerson = await call(`/api/v1/erp/crm/${person.id}`, {
    token, method: 'PATCH', body: { ...individualDetails, next_action: 'Follow up with the individual' }
  });
  assert.equal(updatedPerson.company_name, null);
  assert.equal(updatedPerson.next_action, 'Follow up with the individual');
  for (const row of personalRows) {
    await call(`/api/v1/inquiries/${row.id}`, { method: 'DELETE', token });
  }

  const drawingContent = '%PDF-1.4\nRFQ test drawing\n';
  const rfqBoundary = 'rfq-drawing-test';
  const uploadRfqDrawing = (content, status) =>
    call('/api/v1/inquiries', {
      method: 'POST',
      contentType: 'multipart/form-data; boundary=' + rfqBoundary,
      body: Buffer.from(
        Object.entries({
          customer_type: 'business',
          customer_name: 'Drawing upload fixture',
          company_name: 'ABC Engineering',
          gst_registration: 'yes',
          gstin: '33abcde1234f1z5',
          email: 'drawing@example.test',
          phone: '555-0100',
          service_type: 'CNC Turning',
          material_preference: 'Alloy Steel',
          estimated_quantity: '100',
          target_date: 'Within 30 Days',
          specifications_notes: 'See drawing'
        }).map(([name, value]) =>
          `--${rfqBoundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
        ).join('') +
        `--${rfqBoundary}\r\nContent-Disposition: form-data; name="drawing"; filename="part.pdf"\r\nContent-Type: application/pdf\r\n\r\n${content}\r\n--${rfqBoundary}--\r\n`
      ),
      status
    });
  await uploadRfqDrawing('Invalid PDF', 400);
  const drawingRfq = (await uploadRfqDrawing(drawingContent, 201)).data;
  const drawingPath = `/api/v1/inquiries/${drawingRfq.id}/drawing`;
  const drawingList = await call('/api/v1/inquiries?search=drawing@example.test', { token });
  assert.equal(drawingList.count, 1);
  assert.equal(drawingList.data[0].customer_type, 'business');
  assert.equal(drawingList.data[0].gst_registered, true);
  assert.equal(drawingList.data[0].gstin, '33ABCDE1234F1Z5');
  assert.equal(drawingList.data[0].drawing_filename, 'part.pdf');
  assert.equal(Object.hasOwn(drawingList.data[0], 'contents'), false);
  assert.equal(Object.hasOwn(drawingRfq, 'customer_id'), false);
  const repeatRfq = (await post('inquiries', {
    customer_name: 'Another buyer',
    company_name: 'ABC Engineering',
    email: 'another-buyer@example.test',
    phone: '555-0101',
    gst_registration: 'yes',
    gstin: '33ABCDE1234F1Z5'
  })).data;
  const repeatList = await call(`/api/v1/inquiries?search=${repeatRfq.rfq_number}`, { token });
  assert.equal(repeatList.data[0].customer_id, drawingList.data[0].customer_id);
  const rfqCustomers = (await call('/api/v1/billing/customers', { token })).data
    .filter((row) => row.gstin === '33ABCDE1234F1Z5');
  assert.equal(rfqCustomers.length, 1);
  assert.equal(rfqCustomers[0].id, drawingList.data[0].customer_id);
  assert.equal(rfqCustomers[0].customer_name, 'ABC Engineering');
  assert.equal(rfqCustomers[0].contact_person, 'Drawing upload fixture');
  assert.equal(rfqCustomers[0].email, 'drawing@example.test');
  assert.equal(rfqCustomers[0].phone, '555-0100');
  assert.match(rfqCustomers[0].customer_code, /^CUS-\d{4,}$/);
  assert.notEqual(rfqCustomers[0].customer_code, individualCustomer.customer_code);
  await call(`/api/v1/inquiries/${repeatRfq.id}`, { method: 'DELETE', token });
  await call(drawingPath, { status: 401 });
  assert.equal(await call(drawingPath, { token }), drawingContent);
  await call(`/api/v1/inquiries/${rfq.id}/drawing`, { token, status: 404 });
  const quoteBody = {
    branch_id: 1,
    customer_id: customer.id,
    valid_until: '2026-12-31',
    customer_supplies_material: true,
    commercial_terms: 'Fortnightly billing',
    lines: [
      {
        component_id: part.id,
        drawing_id: versions.drawings[0].id,
        rate_id: versions.rates[0].id,
        estimated_quantity: 1000,
        delivery_on: '2026-12-15',
        machining_operations: 'CNC turning and deburring'
      }
    ]
  };
  const quotePath = `erp/rfqs/${rfq.id}/quotations`;
  const quote = await post(quotePath, quoteBody);
  const revisedQuote = await post(quotePath, {
    ...quoteBody,
    commercial_terms: 'Fortnightly billing after delivery'
  });
  assert.equal(revisedQuote.revision, 2);
  assert.match(
    (await call(`/api/v1/documents/${quote.business_document_id}`, { token }))
      .html,
    /Quotation revision 1/
  );
  const conversion = {
    customer_reference: orderValues.customer_reference,
    reference_date: orderValues.reference_date
  };
  await post(`${quotePath}/${quote.id}/convert`, conversion, 409);
  await call(`/api/v1/inquiries/${rfq.id}/status`, {
    token,
    method: 'PATCH',
    body: { status: 'Approved' }
  });
  const order = await post(
    `${quotePath}/${revisedQuote.id}/convert`,
    conversion
  );
  assert.equal(order.quotation_id, revisedQuote.id);
  assert.equal(
    (await post(`${quotePath}/${revisedQuote.id}/convert`, conversion)).id,
    order.id
  );
  await call(`/api/v1/inquiries/${rfq.id}`, {
    token,
    method: 'DELETE',
    status: 409
  });
  assert.match(order.order_number, /^WO-\d+$/);
  await post('erp/work-orders', orderValues, 409);
  await post(
    'erp/work-orders',
    {
      ...orderValues,
      customer_id: oldCustomer.id,
      customer_reference: 'Wrong customer'
    },
    400
  );
  await post(`erp/components/${part.id}/revisions/drawing`, {
    ...componentValues.drawing,
    revision: 'B',
    effective_on: '2026-12-02'
  });
  await post(`erp/components/${part.id}/revisions/rate`, {
    ...componentValues.rate,
    rate: '30',
    effective_on: '2026-12-02'
  });
  const orderData = await call(`/api/v1/erp/work-orders/${order.id}`, {
    token
  });
  assert.equal(orderData.lines[0].revision, 'A');
  assert.equal(orderData.lines[0].agreed_rate, '25.0000');
  assert.equal(orderData.lines[0].ordered_quantity, '1000.0000');
  assert.equal(
    (await post(`erp/work-orders/${order.id}/confirm`, {}, 200)).status,
    'Confirmed'
  );
  assert.equal(
    (await post(`erp/work-orders/${order.id}/confirm`, {}, 200)).status,
    'Confirmed'
  );
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int AS count FROM erp_audit_events WHERE entity='work_order' AND action='confirm'"
      )
    ).rows[0].count,
    1
  );
  const employeeLogin = await portalLogin(employee.username, 'employee-test-password');
  await call(`/api/v1/erp/work-orders/${order.id}`, {
    token: employeeLogin.token,
    status: 403
  });
  await setBranchRole({ ...grant, role: 'sales' });
  assert.equal(
    (
      await call(`/api/v1/erp/work-orders/${order.id}`, {
        token: employeeLogin.token
      })
    ).order.id,
    order.id
  );
  await call('/api/v1/erp/work-orders?branchId=2', {
    token: employeeLogin.token,
    status: 403
  });
  await call(`/api/v1/erp/work-orders/${order.id}/confirm`, {
    method: 'POST',
    token: employeeLogin.token,
    status: 403
  });
  await call(`/api/v1/erp/work-orders/${order.id}`, {
    token: login.token,
    status: 403
  });
  await call(`/api/v1/erp/work-orders/${order.id}`, {
    domain,
    token: secondCompany.token,
    status: 404
  });
  const inwards = 'erp/materials/inwards';
  const acceptedBatch = {
    description: 'Customer-supplied blanks',
    grade: 'EN8',
    unit: 'Nos',
    location: 'Stores',
    heat_number: 'HEAT-001',
    batch_number: 'BATCH-001',
    received_quantity: '1000',
    accepted_quantity: '1000',
    received_weight: '1250',
    accepted_weight: '1250'
  };
  const receiptValues = {
    branch_id: 1,
    customer_id: customer.id,
    work_order_id: order.id,
    inward_on: '2026-12-02',
    challan_on: '2026-12-02',
    challan_number: 'CUST-DC-001',
    items: [acceptedBatch]
  };
  const receipt = await post(inwards, receiptValues);
  assert.match(receipt.inward_number, /^GRN-\d+$/);
  await post(inwards, { ...receiptValues, challan_number: 'cust-dc-001' }, 409);
  await post(inwards, { ...receiptValues, branch_id: 2 }, 400);
  await post(inwards, { ...receiptValues, customer_id: oldCustomer.id }, 400);
  await post(
    inwards,
    {
      ...receiptValues,
      challan_number: 'CUST-DC-BAD',
      items: [{ ...acceptedBatch, accepted_quantity: '1001' }]
    },
    400
  );
  assert.deepEqual(
    await call('/api/v1/erp/materials/stock?branchId=1', { token }),
    []
  );
  await Promise.all([
    post(`${inwards}/${receipt.id}/confirm`, {}, 200),
    post(`${inwards}/${receipt.id}/confirm`, {}, 200)
  ]);
  const balance = await call('/api/v1/erp/materials/stock?branchId=1', {
    token
  });
  assert.equal(balance.length, 1);
  assert.equal(balance[0].account, 'raw');
  assert.equal(balance[0].quantity, '1000.0000');
  assert.equal(balance[0].weight, '1250.0000');
  assert.equal(
    (await pool.query('SELECT count(*)::int AS count FROM erp_stock_ledger'))
      .rows[0].count,
    1
  );
  assert.deepEqual(
    await call(
      `/api/v1/erp/materials/stock?branchId=1&customerId=${oldCustomer.id}`,
      { token }
    ),
    []
  );
  await call(`/api/v1/${inwards}/${receipt.id}`, {
    token: employeeLogin.token,
    status: 403
  });
  await setBranchRole({ ...grant, role: 'stores' });
  assert.equal(
    (
      await call(`/api/v1/${inwards}/${receipt.id}`, {
        token: employeeLogin.token
      })
    ).receipt.id,
    receipt.id
  );
  await call('/api/v1/erp/materials/stock?branchId=2', {
    token: employeeLogin.token,
    status: 403
  });
  await call(`/api/v1/${inwards}/${receipt.id}`, {
    domain,
    token: secondCompany.token,
    status: 404
  });

  const separated = await post(inwards, {
    ...receiptValues,
    challan_number: 'CUST-DC-002',
    items: [
      {
        ...acceptedBatch,
        batch_number: 'BATCH-002',
        received_quantity: '10',
        accepted_quantity: '8',
        received_weight: '12.5',
        accepted_weight: '10'
      },
      {
        ...acceptedBatch,
        batch_number: 'BATCH-003',
        received_quantity: '2',
        accepted_quantity: '2',
        received_weight: '2.5',
        accepted_weight: '2.5'
      }
    ]
  });
  await post(`${inwards}/${separated.id}/confirm`, {}, 200);
  const rejectedBatch = (
    await call('/api/v1/erp/materials/stock?branchId=1', { token })
  ).find((row) => row.account === 'incoming_rejected');
  assert.equal(rejectedBatch.quantity, '2.0000');
  assert.equal(rejectedBatch.weight, '2.5000');
  assert.equal(
    (await pool.query('SELECT count(*)::int AS count FROM billing_invoices'))
      .rows[0].count,
    0
  );
  await setBranchRole(grant);
  const machine = (
    await pool.query(
      "INSERT INTO machinery_equipment(machine_name,category) VALUES ('Test lathe','CNC') RETURNING id"
    )
  ).rows[0];
  const fleet = await call(`/api/v1/erp/production/fleet/${machine.id}`, {
    token,
    method: 'PUT',
    body: {
      machine_code: 'LATHE-01',
      working_hours: '8',
      shift_configuration: 'Day',
      hourly_cost: '350.00',
      status: 'Available',
      production_available: true
    }
  });
  assert.equal(fleet.hourly_cost, '350.00');
  assert.ok(
    !Object.hasOwn(
      (await call('/api/v1/content/machinery')).data.find(
        (row) => row.id === machine.id
      ),
      'hourly_cost'
    )
  );
  await call('/api/v1/erp/production/fleet', {
    token: employeeLogin.token,
    status: 403
  });
  const job = await post('erp/production/jobs', {
    branch_id: 1,
    work_order_line_id: orderData.lines[0].id,
    material_batch_id: balance[0].batch_id,
    machine_id: machine.id,
    operator_id: employee.id,
    planned_quantity: '800',
    shift: 'Day',
    operations: ['CNC turning', 'Deburring'],
    planned_start: '2026-12-03',
    planned_end: '2026-12-04'
  });
  const jobPath = 'erp/production/jobs/' + job.id;
  await call(`/api/v1/content/machinery/${machine.id}`, {
    token,
    method: 'DELETE',
    status: 409
  });
  const measurements = [
    {
      parameter: 'Outside diameter (mm)',
      nominal: '16',
      lower_tolerance: '15.95',
      upper_tolerance: '16.05',
      actual: '16.01',
      instrument: 'Micrometer'
    }
  ];
  const firstPiece = await post('erp/production/quality', {
    branch_id: 1,
    kind: 'first_piece',
    source_id: job.id,
    request_id: randomUUID(),
    inspected_on: '2026-12-03',
    measurements,
    accepted_quantity: 1
  });
  assert.match(
    (await call('/api/v1/documents/' + firstPiece.report_id, { token })).html,
    /Micrometer/
  );
  const issueData = {
    request_id: randomUUID(),
    quantity: '800',
    weight: '1000',
    issued_on: '2026-12-03'
  };
  const issues = await Promise.all([
    post(`${jobPath}/issue`, issueData),
    post(`${jobPath}/issue`, issueData)
  ]);
  assert.equal(issues[0].id, issues[1].id);
  await post(
    `${jobPath}/issue`,
    { request_id: randomUUID(), quantity: '201' },
    409
  );
  const entry = {
    production_on: '2026-12-03',
    input_quantity: '800',
    produced_quantity: '800',
    running_hours: '5'
  };
  await post(
    `${jobPath}/entries`,
    { ...entry, request_id: randomUUID(), operation_number: 2 },
    409
  );
  await call(`/api/v1/${jobPath}/entries`, {
    method: 'POST',
    token: employeeLogin.token,
    status: 201,
    body: { ...entry, request_id: randomUUID(), operation_number: 1 }
  });
  await post(`${jobPath}/entries`, {
    ...entry,
    request_id: randomUUID(),
    operation_number: 2
  });
  await post(
    `${jobPath}/entries`,
    { ...entry, request_id: randomUUID(), operation_number: 2 },
    409
  );
  const beforeQuality = await call('/api/v1/erp/materials/stock?branchId=1', {
    token
  });
  assert.ok(!beforeQuality.some((row) => row.account === 'finished'));
  const quality = {
    request_id: randomUUID(),
    inspected_on: '2026-12-04',
    accepted_quantity: '780',
    rejected_quantity: '20',
    consumed_quantity: '800',
    accepted_weight: '780',
    rejected_weight: '20',
    scrap_weight: '200',
    rejection_reason: 'Dimensional variation',
    measurements
  };
  await call(`/api/v1/${jobPath}/final-inspections`, {
    method: 'POST',
    token: employeeLogin.token,
    status: 403,
    body: quality
  });
  const inspection = await post(`${jobPath}/final-inspections`, quality);
  assert.equal(
    (await post(`${jobPath}/final-inspections`, quality)).id,
    inspection.id
  );
  assert.match(
    (await call('/api/v1/documents/' + inspection.report_id, { token })).html,
    /FINAL-QC/
  );
  await post(
    `${jobPath}/final-inspections`,
    { ...quality, request_id: randomUUID() },
    409
  );
  const afterQuality = (
    await call('/api/v1/erp/materials/stock?branchId=1', { token })
  ).filter((row) => row.batch_id === balance[0].batch_id);
  assert.equal(
    afterQuality.find((row) => row.account === 'raw').quantity,
    '200.0000'
  );
  assert.equal(
    afterQuality.find((row) => row.account === 'finished').quantity,
    '780.0000'
  );
  assert.equal(
    afterQuality.find((row) => row.account === 'rejected').quantity,
    '20.0000'
  );
  assert.ok(!afterQuality.some((row) => row.account === 'wip'));
  assert.equal(
    afterQuality.reduce((sum, row) => sum + Number(row.weight), 0),
    1250
  );
  const challanPath = 'erp/dispatch/challans';
  const invoicePath = 'erp/billing/invoices';
  const challans = [];
  for (const quantity of [300, 250, 200]) {
    const challan = await post(challanPath, {
      branch_id: 1,
      customer_id: customer.id,
      request_id: randomUUID(),
      challan_on: '2026-12-05',
      items: [{ job_id: job.id, quantity, weight: quantity }]
    });
    await post(`${challanPath}/${challan.id}/confirm`, {}, 200);
    const dispatched = await post(
      `${challanPath}/${challan.id}/dispatch`,
      {},
      200
    );
    assert.equal(dispatched.status, 'Dispatched');
    assert.ok(dispatched.business_document_id);
    challans.push(dispatched);
  }
  assert.deepEqual(
    challans.map((row) => row.number),
    ['DC-001', 'DC-002', 'DC-003']
  );
  const dispatchedDetail=await call(`/api/v1/${challanPath}/${challans[0].id}`,{token});
  assert.equal(dispatchedDetail.items[0].final_inspections[0].quantity,300);
  assert.ok(dispatchedDetail.items[0].final_inspections[0].report_id);
  const excess = await post(challanPath, {
    branch_id: 1,
    customer_id: customer.id,
    request_id: randomUUID(),
    challan_on: '2026-12-05',
    items: [{ job_id: job.id, quantity: 31, weight: 31 }]
  });
  await post(`${challanPath}/${excess.id}/confirm`, {}, 200);
  await post(`${challanPath}/${excess.id}/dispatch`, {}, 409);
  const unbilledUrl = `/api/v1/erp/billing/unbilled?branchId=1&customerId=${customer.id}&start=2026-12-01&end=2026-12-15`;
  const unbilled = (await call(unbilledUrl, { token })).current;
  assert.equal(unbilled.length, 3);
  const invoiceValues = {
    branch_id: 1,
    customer_id: customer.id,
    period_start: '2026-12-01',
    period_end: '2026-12-15',
    invoice_date: '2026-12-15',
    is_interstate: false,
    presentation: 'component',
    request_id: randomUUID(),
    lines: unbilled.map((row) => ({
      id: row.id,
      quantity: row.unbilled_quantity
    }))
  };
  const automation = await call('/api/v1/erp/automation', {
    token,
    method: 'PUT',
    body: {
      branch_id: 1,
      material_age_days: 180,
      billing_age_days: 5,
      scheduled_drafts: true
    }
  });
  assert.equal(automation.billing_age_days, 5);
  assert.equal(
    (await post('erp/automation/drafts', { branch_id: 1, as_of: '2026-12-16' }))
      .length,
    1
  );
  assert.equal(
    (await post('erp/automation/drafts', { branch_id: 1, as_of: '2026-12-16' }))
      .length,
    0
  );
  assert.equal(
    (await call('/api/v1/erp/automation?branchId=1', { token })).drafts[0]
      .challan_lines,
    3
  );
  await post(invoicePath, invoiceValues, 409);
  invoiceValues.timing_reason = 'Reviewed date for acceptance test';
  const preview = await post('erp/billing/preview', invoiceValues, 200);
  assert.equal(preview.totals.subtotal, 18750);
  assert.equal(preview.totals.totalCgst, 1687.5);
  assert.equal(preview.totals.totalSgst, 1687.5);
  assert.equal(preview.totals.roundedGrandTotal, 22125);
  const invoices = await Promise.all([
    post(invoicePath, invoiceValues),
    post(invoicePath, invoiceValues)
  ]);
  const jobWorkInvoice = invoices[0];
  assert.equal(jobWorkInvoice.id, invoices[1].id);
  assert.equal(jobWorkInvoice.grand_total, '22125.00');
  assert.match(jobWorkInvoice.challan_number, /DC-001, DC-002, DC-003/);
  await post(invoicePath, { ...invoiceValues, request_id: randomUUID() }, 409);
  assert.deepEqual((await call(unbilledUrl, { token })).current, []);
  assert.equal(
    (await call(`/api/v1/${challanPath}?branchId=1`, { token })).filter(
      (row) => row.billing_status === 'Fully Billed'
    ).length,
    3
  );
  assert.match(
    (await call('/api/v1/documents/' + jobWorkInvoice.annexure_id, { token }))
      .html,
    /DC-003/
  );
  await call('/api/v1/billing/invoices/' + jobWorkInvoice.id, {
    token,
    method: 'DELETE',
    status: 409
  });
  await call('/api/v1/billing/invoices/' + jobWorkInvoice.id + '/status', {
    token,
    method: 'PATCH',
    body: { payment_status: 'Paid' },
    status: 409
  });
  assert.equal(
    (
      await call(
        `/api/v1/erp/materials/stock?branchId=1&customerId=${customer.id}`,
        { token }
      )
    ).find(
      (row) =>
        row.batch_id === balance[0].batch_id && row.account === 'finished'
    ).quantity,
    '30.0000'
  );
  const payment = {
    branch_id: 1,
    customer_id: customer.id,
    request_id: randomUUID(),
    payment_on: '2026-12-16',
    amount: '10000.00',
    payment_mode: 'Bank transfer',
    bank_reference: 'ABC-BANK-1',
    allocations: [
      { invoice_id: jobWorkInvoice.id, amount: '10000.00', tds: '500.00' }
    ]
  };
  const received = await post('erp/payments', payment);
  assert.equal((await post('erp/payments', payment)).id, received.id);
  const receivablesUrl = `/api/v1/erp/payments?branchId=1&customerId=${customer.id}`;
  const accounts = await call(receivablesUrl, { token });
  assert.equal(accounts.invoices[0].outstanding, '11625.00');
  assert.equal(accounts.invoices[0].payment_status, 'Partially Paid');
  assert.equal(accounts.invoices[0].tds, '500.00');
  await post(
    'erp/payments',
    {
      ...payment,
      request_id: randomUUID(),
      amount: '12000.00',
      allocations: [{ invoice_id: jobWorkInvoice.id, amount: '12000.00' }]
    },
    409
  );
  await post(
    `${invoicePath}/${jobWorkInvoice.id}/cancel`,
    { reason: 'Test dependent receipts' },
    409
  );
  await post(
    `${challanPath}/${challans[0].id}/cancel`,
    { reason: 'Test dependent invoices', stock_return_confirmed: true },
    409
  );
  assert.match(
    (await call('/api/v1/documents/' + received.receipt_document_id, { token }))
      .html,
    /ABC-BANK-1/
  );

  const partialChallan = await post(challanPath, {
    branch_id: 1,
    customer_id: customer.id,
    request_id: randomUUID(),
    challan_on: '2026-12-06',
    items: [{ job_id: job.id, quantity: 10, weight: 10 }]
  });
  await post(`${challanPath}/${partialChallan.id}/confirm`, {}, 200);
  const partialDispatch = await post(
    `${challanPath}/${partialChallan.id}/dispatch`,
    {},
    200
  );
  const remaining = (await call(unbilledUrl, { token })).current[0];
  const partial = await post(invoicePath, {
    ...invoiceValues,
    request_id: randomUUID(),
    lines: [{ id: remaining.id, quantity: 5 }]
  });
  assert.equal(partial.subtotal, '125.00');
  assert.equal(
    (await call(unbilledUrl, { token })).current[0].unbilled_quantity,
    '5.0000'
  );
  assert.equal(
    (await call(`/api/v1/${challanPath}?branchId=1`, { token })).find(
      (row) => row.id === partialChallan.id
    ).billing_status,
    'Partially Billed'
  );
  await post(
    `${invoicePath}/${partial.id}/cancel`,
    { reason: 'Correct partial billing' },
    200
  );
  assert.equal(
    (await call(unbilledUrl, { token })).current[0].unbilled_quantity,
    '10.0000'
  );
  await post(
    `${challanPath}/${partialChallan.id}/cancel`,
    { reason: 'Goods returned physically', stock_return_confirmed: true },
    200
  );
  assert.equal((await call(unbilledUrl, { token })).current.length, 0);
  assert.match(
    (
      await call('/api/v1/documents/' + partialDispatch.business_document_id, {
        token
      })
    ).html,
    /<strong>Cancelled<\/strong>/
  );
  const reconciliation = {
    branchId: 1,
    customerId: customer.id,
    start: '2026-12-01',
    end: '2099-12-31',
    challan: 'CUST-DC-001'
  };
  const reconciliationUrl =
    '/api/v1/erp/reconciliation?' + new URLSearchParams(reconciliation);
  const reconciled = await call(reconciliationUrl, { token });
  assert.equal(reconciled.weights.received, '1250.0000');
  assert.equal(reconciled.weights.dispatched, '750.0000');
  assert.equal(reconciled.weights.closing, '500.0000');
  assert.equal(reconciled.weights.unexplained_variance, '0.0000');
  assert.equal(
    reconciled.quantities.find((row) => row.account === 'finished')
      .closing_quantity,
    '30.0000'
  );
  const statement = await post('erp/reconciliation/statement', reconciliation);
  assert.match(
    (await call('/api/v1/documents/' + statement.id, { token })).html,
    /unexplained variance 0.0000 kg/
  );
  await call(receivablesUrl, { token: login.token, status: 403 });
  const dashboard = await call(
    `/api/v1/erp/dashboard?branchId=1&customerId=${customer.id}&start=2026-12-01&end=2026-12-31`,
    { token }
  );
  assert.equal(dashboard.finance.taxable_job_work, '18750.00');
  assert.equal(dashboard.finance.gross_job_work, '22125.00');
  assert.equal(dashboard.finance.gst_amount, '3375.00');
  assert.equal(dashboard.finance.payments_received, '10000.00');
  assert.equal(dashboard.finance.outstanding, '11625.00');
  assert.equal(dashboard.finance.unbilled_challans, '0');
  assert.equal(dashboard.production.accepted, '780.0000');
  const cost = await post(`${jobPath}/costs`, {
    request_id: randomUUID(),
    category: 'labour',
    expense_on: '2026-12-04',
    amount: '500.00',
    note: 'Machine setup assistance'
  });
  assert.equal(cost.amount, '500.00');
  const reportQuery = `?branchId=1&customerId=${customer.id}&start=2026-12-01&end=2026-12-31`;
  const profit = (
    await call('/api/v1/erp/reports/profitability' + reportQuery, { token })
  ).rows[0];
  assert.equal(profit.revenue, '18750.00');
  assert.equal(profit.hourly_rate, '350.00');
  assert.equal(profit.allocated_processing_cost, '3846.15');
  assert.equal(profit.estimated_job_profit, '14903.85');
  assert.equal(
    (
      await call(
        '/api/v1/erp/reports/production' + reportQuery + '&group=week',
        { token }
      )
    ).rows[0].completed_quantity,
    '800.0000'
  );
  assert.equal(
    (await call('/api/v1/erp/reports/machines' + reportQuery, { token }))
      .rows[0].machine_day_utilization_pct,
    '125.00'
  );
  for (const name of ['materials', 'dispatch', 'financial', 'payments'])
    assert.ok(
      (await call('/api/v1/erp/reports/' + name + reportQuery, { token })).rows
        .length
    );
  await call('/api/v1/erp/reports/profitability' + reportQuery, {
    token: employeeLogin.token,
    status: 403
  });
  const reportDocument = await post('erp/reports/financial/print', {
    branchId: 1,
    customerId: customer.id,
    start: '2026-12-01',
    end: '2026-12-31'
  });
  assert.match(
    (await call('/api/v1/documents/' + reportDocument.id, { token })).html,
    /Job work billing and GST/
  );
  const progress = (
    await call(`/api/v1/erp/work-orders/${order.id}`, { token })
  ).lines[0];
  assert.equal(progress.completed_quantity, '800.0000');
  assert.equal(progress.accepted_quantity, '780.0000');
  assert.equal(progress.delivered_quantity, '750.0000');
  assert.equal(progress.billed_quantity, '750.0000');
  assert.equal(progress.pending_quantity, '250.0000');
  assert.equal(
    (await call('/api/v1/erp/automation?branchId=1', { token })).drafts.length,
    0
  );
  assert.ok(
    (await call('/api/v1/erp/search?q=DC-003', { token })).some(
      (row) => row.tab === 'dispatch' && row.label === 'DC-003'
    )
  );
  await call('/api/v1/erp/search?q=DC-003', {
    token: employeeLogin.token,
    status: 403
  });
  const scrapReturn = {
    branch_id: 1,
    batch_id: balance[0].batch_id,
    job_id: job.id,
    request_id: randomUUID(),
    kind: 'scrap_return',
    moved_on: '2026-12-17',
    quantity: '0',
    weight: '20',
    reason: 'Returned machining scrap to customer'
  };
  const scrap = await post('erp/materials/returns', scrapReturn);
  assert.equal((await post('erp/materials/returns', scrapReturn)).id, scrap.id);
  assert.match(
    (await call('/api/v1/documents/' + scrap.business_document_id, { token }))
      .html,
    /Scrap return/
  );
  await post(
    'erp/materials/returns',
    { ...scrapReturn, request_id: randomUUID(), weight: '181' },
    409
  );
  const afterReturn = await call(reconciliationUrl, { token });
  assert.equal(afterReturn.weights.returned, '20.0000');
  assert.equal(afterReturn.weights.unexplained_variance, '0.0000');
  const { id: docId } = await post('documents', {
    kind: 'Quotation',
    title: 'Estimate',
    recipient: 'Buyer',
    body: 'Scope & delivery',
    branch_id: 1
  });
  assert.match(
    (await call('/api/v1/documents/' + docId, { token })).html,
    /Branch address/
  );
  await post('cms/pages', {
    slug: '/contact',
    title: 'Contact',
    blocks: [{ type: 'form', value: 'Name\nMessage' }],
    publishAt: new Date().toISOString()
  });
  await call('/api/v1/cms/submit', {
    method: 'POST',
    body: {
      slug: '/contact',
      index: 0,
      answers: { Name: 'Visitor', Message: 'Question' }
    },
    status: 201
  });
  assert.equal(
    (await call('/api/v1/cms/submissions', { token }))[0].answers.Name,
    'Visitor'
  );
  const newsPage = await websitePage({ host }, '/news');
  assert.equal(newsPage.status, 200);
  assert.equal(newsPage.metadata.title, 'Live news');
  await inviteAndActivate('upload/accounts', {
    email: 'buyer@example.test',
    password: 'customer-test-password',
    role: 'customer'
  });
  const portalAccounts = await call('/api/v1/upload/accounts', { token });
  const account = portalAccounts.find((user) => user.role === 'vendor');
  const buyer = portalAccounts.find((user) => user.role === 'customer');
  await updateCustomer(customer.id, { portal_user_id: account.id }, 400);
  const linked = (
    await updateCustomer(customer.id, {
      portal_user_id: buyer.id,
      erp_portal_visibility: {
        quotations: true,
        work_orders: true,
        materials: true,
        production: true,
        dispatch: true,
        invoices: true,
        payments: true
      }
    })
  ).data;
  assert.equal(linked.portal_user_id, buyer.id);
  await updateCustomer(oldCustomer.id, { portal_user_id: buyer.id }, 409);
  const buyerLogin = await portalLogin('buyer@example.test', 'customer-test-password');
  const customerPortal = await call('/api/v1/erp/portal/customer', {
    token: buyerLogin.token
  });
  assert.equal(
    customerPortal.invoices[0].invoice_number,
    jobWorkInvoice.invoice_number
  );
  assert.equal(customerPortal.payments[0].outstanding, '11625.00');
  assert.ok(!Object.hasOwn(customerPortal.production[0], 'agreed_rate'));
  assert.match(
    (
      await call(
        `/api/v1/erp/portal/customer/documents/${jobWorkInvoice.annexure_id}`,
        { token: buyerLogin.token }
      )
    ).html,
    /DC-001/
  );
  await call('/api/v1/erp/portal/customer/documents/' + docId, {
    token: buyerLogin.token,
    status: 404
  });
  await inviteAndActivate('upload/accounts', {
    email: 'another-buyer@example.test',
    password: 'customer-test-password',
    role: 'customer'
  });
  const otherBuyer = await portalLogin('another-buyer@example.test', 'customer-test-password');
  assert.deepEqual(
    await call('/api/v1/erp/portal/customer', { token: otherBuyer.token }),
    {}
  );
  await call(
    `/api/v1/erp/portal/customer/documents/${jobWorkInvoice.annexure_id}`,
    { token: otherBuyer.token, status: 404 }
  );
  await updateCustomer(customer.id, {
    erp_portal_visibility: { work_orders: true }
  });
  await call(
    `/api/v1/erp/portal/customer/documents/${jobWorkInvoice.annexure_id}`,
    { token: buyerLogin.token, status: 404 }
  );
  assert.deepEqual(
    Object.keys(
      await call('/api/v1/erp/portal/customer', { token: buyerLogin.token })
    ),
    ['work_orders']
  );
  const employeePortal = await call('/api/v1/erp/portal/employee', {
    token: employeeLogin.token
  });
  assert.deepEqual(
    employeePortal.map((row) => row.id),
    [job.id]
  );
  assert.equal(employeePortal[0].may_produce, true);
  assert.equal(employeePortal[0].may_inspect, false);
  const encash = await post('erp/payments', {
    ...payment,
    request_id: randomUUID(),
    bank_reference: 'TEMP-CHECK-1',
    amount: '250.00',
    allocations: [{ invoice_id: jobWorkInvoice.id, amount: '250.00' }]
  });
  assert.equal(
    (await call(receivablesUrl, { token })).invoices[0].outstanding,
    '11375.00'
  );
  const reversal = await post(
    `erp/payments/${encash.id}/reverse`,
    { reason: 'Duplicate receipt reversed', reversal_confirmed: true },
    200
  );
  assert.ok(reversal.reversed_at);
  assert.equal(
    (await call(receivablesUrl, { token })).invoices[0].outstanding,
    '11625.00'
  );
  assert.match(
    (await call('/api/v1/documents/' + encash.receipt_document_id, { token }))
      .html,
    /<strong>Reversed<\/strong>/
  );
  const file = '18d6d226-8589-44f3-9048-954c035083bd';
  await pool.query(
    `INSERT INTO "MediaFile" (id,"websiteId","companyId",provider,bucket,"objectKey",visibility,mime,"ownerId") VALUES ($1,1,1,'r2','private','test/document','private','application/pdf',$2)`,
    [file, account.id]
  );
  await call('/api/v1/upload/files/' + file, { status: 404 });
  assert.equal(
    (await call('/api/v1/upload/documents', { token: login.token }))[0].id,
    file
  );
  const shareBoundary = 'portal-share-fixture';
  const shareDocument = (recipient, contents, status = 201) => call('/api/v1/upload', {
    token, method: 'POST', status, contentType: 'multipart/form-data; boundary=' + shareBoundary,
    body: Buffer.from(
      `--${shareBoundary}\r\nContent-Disposition: form-data; name="ownerId"\r\n\r\n${recipient}\r\n` +
      `--${shareBoundary}\r\nContent-Disposition: form-data; name="visibility"\r\n\r\nprivate\r\n` +
      `--${shareBoundary}\r\nContent-Disposition: form-data; name="image"; filename="shared-document.pdf"\r\nContent-Type: application/pdf\r\n\r\n${contents}\r\n--${shareBoundary}--\r\n`
    )
  });
  await shareDocument(2147483647, 'restricted content', 400);
  await shareDocument(account.id, '', 400);
  await shareDocument(account.id, 'a'.repeat(10 * 1024 * 1024 + 1), 413);
  const sharedContents = '%PDF-1.4\nprivate portal document';
  const sharedFile = await shareDocument(account.id, sharedContents);
  const sharedLink = await call(sharedFile.url, { token: login.token });
  assert.equal(sharedLink.authenticatedDownload, true);
  assert.equal(sharedLink.filename, 'shared-document.pdf');
  assert.ok((await call('/api/v1/upload/documents', { token: login.token })).some((entry) => entry.id === sharedFile.id));
  assert.equal(await call(sharedLink.url, { token: login.token }), sharedContents);
  await call(sharedLink.url, { status: 401 });
  await call(sharedLink.url, { token: buyerLogin.token, status: 404 });
  await call(sharedFile.url, { token: buyerLogin.token, status: 404 });
  await call('/api/v1/upload/files/' + sharedFile.id, { status: 404 });
  Object.assign(process.env, {
    R2_ENDPOINT: 'https://storage.example.test',
    R2_ACCESS_KEY_ID: 'test',
    R2_SECRET_ACCESS_KEY: 'fixture',
    R2_PUBLIC_BUCKET: 'test-public',
    R2_PRIVATE_BUCKET: 'test-private'
  });
  const download = await call('/api/v1/upload/documents/' + file, {
    token: login.token
  });
  assert.equal(new URL(download.url).searchParams.get('X-Amz-Expires'), '120');
  await call('/api/v1/upload/documents/' + file, { token, status: 404 });
  const { S3Client, PutObjectCommand } = await import('@aws-sdk/client-s3');
  mock.method(S3Client.prototype, 'send', async (command) => {
    assert.ok(command instanceof PutObjectCommand);
    assert.equal(command.input.Bucket, process.env.R2_PRIVATE_BUCKET);
    return {};
  });
  const r2SharedFile = await shareDocument(account.id, sharedContents);
  const r2SharedLink = await call(r2SharedFile.url, { token: login.token });
  assert.equal(new URL(r2SharedLink.url).searchParams.get('X-Amz-Expires'), '120');
  console.log('PASS: private document sharing in PostgreSQL and R2, upload size limits and recipient-only downloads');
  const boundary = 'erp-fixture-boundary';
  const certificatePath = '/api/v1/compliance/certificates';
  const dates = (await pool.query(`SELECT
    (today - 365)::text AS first_issue,(today - 1)::text AS first_expiry,
    (today - 30)::text AS next_issue,(today + 10)::text AS next_expiry,
    (today + 1)::text AS future_issue,(today + 375)::text AS future_expiry
    FROM (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS today) calendar`)).rows[0];
  const certificateFields = {
    standard: 'ISO 9001:2015', issuer: 'Test Certification Body',
    certificate_number: 'QMS-001', issued_on: dates.first_issue,
    expires_on: dates.first_expiry, scope: 'Machining services'
  };
  const saveCertificate = (body, status = 201) => call(certificatePath, {
    method: 'POST', token, body, status
  });
  await call(certificatePath, { status: 401 });
  await call(certificatePath, { token: login.token, status: 403 });
  await saveCertificate({ ...certificateFields, expires_on: '2025-02-30' }, 400);
  const certificate = await saveCertificate(certificateFields);
  await saveCertificate({ ...certificateFields, certificate_number: 'qms-001' }, 409);
  assert.equal((await call(certificatePath, { token }))[0].status, 'expired');
  const renewalFields = {
    ...certificateFields, renews_id: certificate.id,
    issued_on: dates.next_issue, expires_on: dates.next_expiry
  };
  await saveCertificate({ ...renewalFields, standard: 'ISO 14001:2015' }, 400);
  const sendCertificatePdf = (content, status) => call(certificatePath, {
    method: 'POST', token, status,
    contentType: 'multipart/form-data; boundary=' + boundary,
    body: Buffer.from(Object.entries(renewalFields).map(([name, value]) =>
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
    ).join('') + `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="certificate.pdf"\r\nContent-Type: application/pdf\r\n\r\n${content}\r\n--${boundary}--\r\n`)
  });
  await sendCertificatePdf('Invalid PDF', 400);
  const renewal = await sendCertificatePdf('%PDF-1.4 test fixture', 201);
  await saveCertificate({ ...renewalFields, certificate_number: 'ANOTHER-RENEWAL' }, 409);
  await saveCertificate({
    ...renewalFields, renews_id: renewal.id,
    issued_on: dates.future_issue, expires_on: dates.future_expiry
  });
  const certificateHistory = await call(certificatePath, { token });
  assert.deepEqual(certificateHistory.map((row) => row.status), ['upcoming', 'expiring_soon', 'superseded']);
  assert.equal(certificateHistory[1].days_to_expiry, 10);
  assert.equal(certificateHistory[2].renewed_by_id, renewal.id);
  assert.equal(certificateHistory[1].filename, 'certificate.pdf');
  assert.equal(Number((await pool.query(`SELECT count(*) FROM erp_audit_events
    WHERE entity='compliance_certificate' AND action IN ('create','renew')`)).rows[0].count), 3);
  const certificateDownload = `${certificatePath}/${renewal.id}/download`;
  await call(certificateDownload, { token: login.token, status: 403 });
  await call(certificateDownload, { domain, token, status: 403 });
  await call(certificateDownload, { domain, token: secondCompany.token, status: 404 });
  assert.deepEqual(await call(certificatePath, { domain, token: secondCompany.token }), []);
  assert.equal(new URL((await call(certificateDownload, { token })).url).searchParams.get('X-Amz-Expires'), '120');
  const makeAttachment = (content) =>
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="kind"\r\n\r\ndrawing\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="drawing.pdf"\r\nContent-Type: application/pdf\r\n\r\n${content}\r\n--${boundary}--\r\n`
    );
  const uploadDrawing = (content, status) =>
    call('/api/v1/erp/drawing-files/' + versions.drawings[0].id, {
      token,
      method: 'POST',
      contentType: 'multipart/form-data; boundary=' + boundary,
      body: makeAttachment(content),
      status
    });
  await uploadDrawing('This is not a PDF', 400);
  const drawingFile = await uploadDrawing('%PDF-1.4 test fixture', 201);
  const privateDrawing = await call(
    `/api/v1/erp/drawing-files/${drawingFile.id}/download`,
    { token }
  );
  assert.equal(
    new URL(privateDrawing.url).searchParams.get('X-Amz-Expires'),
    '120'
  );
  await call(`/api/v1/erp/drawing-files/${drawingFile.id}/download`, {
    token: login.token,
    status: 403
  });
  await call(`/api/v1/erp/drawing-files/${drawingFile.id}/download`, {
    domain,
    token: secondCompany.token,
    status: 404
  });
  await call('/api/v1/upload/files/' + drawingFile.id, { status: 404 });
  assert.equal(
    (await call(`/api/v1/erp/components/${part.id}`, { token })).attachments[0]
      .id,
    drawingFile.id
  );
  const manual = await post('billing/invoices', {
    invoice_number: 'MANUAL-REGRESSION-1',
    customer_name: 'Legacy billing customer',
    customer_id: oldCustomer.id,
    items: [
      { item_desc: 'Manual service', quantity: 1, rate: 100, gst_rate: 18 }
    ]
  });
  assert.equal(manual.data.grand_total, '118.00');
  assert.equal(
    (await call('/api/v1/billing/invoices', { token })).data.find(
      (row) => row.id === manual.data.id
    ).annexure_id,
    null
  );
  assert.equal(
    (
      await call(`/api/v1/billing/invoices/${manual.data.id}/status`, {
        token,
        method: 'PATCH',
        body: { payment_status: 'Paid' }
      })
    ).data.payment_status,
    'Paid'
  );
  console.log(
    'PASS: forms, branded documents, private file access, signed URL expiry and public page metadata'
  );
  const customOrder = {
    ...orderValues,
    customer_reference: 'ABC-CUSTOM-PO-11',
    payment_terms: 'Net 30',
    delivery_terms: 'Two scheduled releases',
    lines: [10, 20, 30].map((line_number) => ({
      ...orderValues.lines[0],
      line_number,
      ordered_quantity: '10',
      agreed_rate: line_number === 20 ? '31.7500' : '',
      manufacturing_operations: `Operation for line ${line_number}`,
      inspection_requirements: 'Verify drawing dimensions'
    }))
  };
  await post('erp/work-orders', { ...customOrder, lines: [customOrder.lines[0], customOrder.lines[0]] }, 400);
  await post('erp/work-orders', { ...customOrder, lines: [{ ...customOrder.lines[0], agreed_rate: '-1' }] }, 400);
  const submissions = await Promise.all([post('erp/work-orders', customOrder, [201, 409]), post('erp/work-orders', customOrder, [201, 409])]);
  assert.equal(submissions.filter((result) => result.id).length, 1);
  const savedCustom = submissions.find((result) => result.id);
  const customDetail = await call(`/api/v1/erp/work-orders/${savedCustom.id}`, { token });
  assert.equal(customDetail.order.reference_date_iso, '2026-12-01');
  assert.equal(customDetail.order.payment_terms, 'Net 30');
  assert.equal(customDetail.order.delivery_terms, 'Two scheduled releases');
  assert.deepEqual(customDetail.lines.map((line) => line.line_number), [10, 20, 30]);
  assert.deepEqual(customDetail.lines.map((line) => line.agreed_rate), ['25.0000', '31.7500', '25.0000']);
  assert.ok(customDetail.lines.every((line) => line.delivery_on_iso === '2026-12-15' && line.drawing_id === versions.drawings[0].id));
  assert.equal(customDetail.lines[1].manufacturing_operations, 'Operation for line 20');
  assert.equal(customDetail.lines[1].inspection_requirements, 'Verify drawing dimensions');
  assert.equal((await call(`/api/v1/erp/components/${part.id}`, { token })).rates.find((rate) => rate.id === versions.rates[0].id).rate, '25.0000');
  console.log('PASS: manual three-line PO, order-specific rate, exact dates, duplicate and validation controls');
  const day = (offset) => new Date(Date.now()+offset*86400000).toISOString().slice(0,10);
  const phaseCustomer = (await post('billing/customers',{ customer_name:'Sample lifecycle fixture' })).data;
  const phasePart = await post('erp/components',{ ...componentValues,customer_id:phaseCustomer.id,customer_part_number:'SSI-NEW',internal_part_number:'SSI-INT-NEW' });
  const phaseVersions = await call(`/api/v1/erp/components/${phasePart.id}`,{ token });
  const additionalLines=[];
  for(const [suffix,machining_operations] of [['B','Drill vents'],['C','Mill slots']]) {
    const component=await post('erp/components',{...componentValues,customer_id:phaseCustomer.id,customer_part_number:`SSI-NEW-${suffix}`,
      internal_part_number:`SSI-INT-${suffix}`,drawing:{...componentValues.drawing,drawing_number:`DWG-SSI-${suffix}`}});
    const revisions=await call(`/api/v1/erp/components/${component.id}`,{token});
    additionalLines.push({component_id:component.id,drawing_id:revisions.drawings[0].id,rate_id:revisions.rates[0].id,
      estimated_quantity:10,delivery_on:day(10),machining_operations});
  }
  const prospect = { customer_name:'Fixture Engineer',company_name:'Discovered Prospect',phone:'555-8810',
    customer_address:'Fixture address',pipeline_stage:'Awaiting drawing',follow_up_on:day(3),next_action:'Request the current revision',assigned_to:1 };
  const lead = await post('erp/crm',prospect);
  await call(`/api/v1/erp/crm/${lead.id}`,{ token,method:'PATCH',body:{...prospect,pipeline_stage:'Drawing received'} });
  await post(`erp/crm/${lead.id}/activities`,{ kind:'Visit',occurred_on:day(0),details:'Reviewed sample requirements' });
  assert.equal((await call(`/api/v1/erp/crm/${lead.id}`,{ token })).activities[0].kind,'Visit');
  assert.equal((await post(`erp/crm/${lead.id}/customer`,{customer_id:phaseCustomer.id},200)).customer_id,phaseCustomer.id);
  assert.equal((await post(`erp/crm/${lead.id}/customer`,{},200)).customer_id,phaseCustomer.id);
  await post(`erp/crm/${lead.id}/customer`,{customer_id:customer.id},409);
  const conversionLead = await post('erp/crm',{ ...prospect,company_name:'Convert without re-entry',phone:'555-8820' });
  const converted = await post(`erp/crm/${conversionLead.id}/customer`,{},200);
  assert.equal((await post(`erp/crm/${conversionLead.id}/customer`,{},200)).customer_id,converted.customer_id);
  assert.equal((await call('/api/v1/billing/customers',{token})).data.find((row)=>row.id===converted.customer_id).billing_address,'Fixture address');
  const sampleFields = { inquiry_id:lead.id,component_id:phasePart.id,drawing_id:phaseVersions.drawings[0].id,quantity:'3',
    started_on:day(-7),target_on:day(-1),submitted_on:day(-2),inspection_results:'Dimensional checks recorded',expenses:'125.50' };
  const firstAttempt = await post('erp/samples',{...sampleFields,status:'Modification required'});
  const sample = await post('erp/samples',{...sampleFields,status:'Approved',previous_attempt_id:firstAttempt.id});
  assert.equal(sample.attempt_number,2);
  await post('erp/samples',{...sampleFields,status:'Approved',previous_attempt_id:firstAttempt.id},409);
  await call(`/api/v1/erp/samples/${firstAttempt.id}`, {token,method:'PATCH',body:{...sampleFields,status:'Approved'},status:409});
  const agreement = await post('erp/customer-agreements',{customer_id:phaseCustomer.id,agreement_number:'FIXTURE-AG-1',
    agreement_date:day(-7),effective_on:day(-7),expires_on:day(15),confidentiality_requirements:'Private fixture'});
  assert.equal((await call(`/api/v1/erp/customer-agreements?customerId=${phaseCustomer.id}`,{token}))[0].renewal_status,'Renewal due');
  const attachPhaseDocument = (category,recordId) => call(`/api/v1/erp/commercial-files/${category}/${recordId}`,{
    method:'POST',token,status:201,contentType:'multipart/form-data; boundary='+boundary,
    body:Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="fixture.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4 fixture\r\n--${boundary}--\r\n`)
  });
  const agreementFile = await attachPhaseDocument('agreements',agreement.id);
  await attachPhaseDocument('samples',sample.id);
  assert.equal(new URL((await call(`/api/v1/erp/commercial-files/download/${agreementFile.id}`,{token})).url).searchParams.get('X-Amz-Expires'),'120');
  await call(`/api/v1/erp/commercial-files/download/${agreementFile.id}`,{token:login.token,status:403});
  await call(`/api/v1/erp/commercial-files/download/${agreementFile.id}`,{domain,token:secondCompany.token,status:404});
  await call('/api/v1/erp/crm',{token:login.token,status:403});
  const phaseQuotePath = `erp/rfqs/${lead.id}/quotations`;
  const phaseQuote = await post(phaseQuotePath,{
    ...quoteBody,customer_id:phaseCustomer.id,valid_until:day(30),payment_terms:'Net 45',delivery_terms:'Weekly delivery',
    sample_id:sample.id,quote_status:'Draft',lines:[{ component_id:phasePart.id,drawing_id:phaseVersions.drawings[0].id,
      rate_id:phaseVersions.rates[0].id,estimated_quantity:25,delivery_on:day(10),agreed_unit_rate:'27.50',
      labour:'2.50',packing_transport:'1.00',profit_margin:'14',machining_operations:'Turn sample',operation_costs:[{operation:'Turning',amount:'10.25'}] },...additionalLines]
  });
  const phaseQuoteDetail = await call(`/api/v1/${phaseQuotePath}/${phaseQuote.id}`,{token});
  assert.equal(phaseQuoteDetail.lines[0].costing.operations[0].amount,'10.25');
  assert.equal(phaseQuoteDetail.lines[0].quoted_rate,'27.5000');
  const phaseConversion={customer_reference:'SAMPLE-PO',reference_date:day(0),agreement_id:agreement.id};
  await post(`${phaseQuotePath}/${phaseQuote.id}/convert`,phaseConversion,409);
  for(const status of ['Submitted','Under negotiation','Accepted']) await call(`/api/v1/${phaseQuotePath}/${phaseQuote.id}/status`,{token,method:'PATCH',body:{status}});
  const phaseOrder=await post(`${phaseQuotePath}/${phaseQuote.id}/convert`,phaseConversion);
  await attachPhaseDocument('orders',phaseOrder.id);
  const phaseOrderDetail=await call(`/api/v1/erp/work-orders/${phaseOrder.id}`,{token});
  assert.equal(phaseOrderDetail.order.agreement_number,agreement.agreement_number);
  assert.equal(phaseOrderDetail.order.payment_terms,'Net 45');
  assert.equal(phaseOrderDetail.lines[0].agreed_rate,'27.5000');
  assert.equal(new Set(phaseOrderDetail.lines.map((row)=>row.component_id)).size,3);
  assert.deepEqual(phaseOrderDetail.lines.map((row)=>row.manufacturing_operations),['Turn sample','Drill vents','Mill slots']);
  assert.equal((await call('/api/v1/erp/customer-agreements',{token})).find((row)=>row.id===agreement.id).linked_orders,1);
  await post('erp/work-orders',{...customOrder,customer_reference:'WRONG-AGREEMENT',agreement_id:agreement.id},400);
  const amendment={version:0,reason:'Customer changed delivery schedule',payment_terms:'Net 60',delivery_terms:'Weekly delivery',instructions:'Notify production',priority:'Urgent',
    due_dates:[{id:phaseOrderDetail.lines[0].id,delivery_on:day(14)}]};
  await post(`erp/work-orders/${phaseOrder.id}/amendments`,amendment,200);
  await post(`erp/work-orders/${phaseOrder.id}/amendments`,amendment,409);
  const amended=await call(`/api/v1/erp/work-orders/${phaseOrder.id}`,{token});
  assert.equal(amended.order.amendment_version,1);
  assert.equal(amended.order.priority, 'Urgent');
  assert.equal(amended.amendments[0].previous_values.priority, 'Normal');
  assert.equal(amended.lines[0].delivery_on_iso,day(14));
  assert.equal(amended.amendments[0].previous_values.due_dates[0].delivery_on,day(10));
  assert.equal(amended.lines[0].agreed_rate,'27.5000');
  console.log('PASS: prospect conversion, visit history, sample attempts, sample quotation lifecycle and costing, private files, and PO agreement');
  const planData={component_id:part.id,drawing_id:versions.drawings[0].id,revision:'A1',effective_on:'2026-12-01',operations:[
    {number:10,name:'Turn to print',machine_type:'Lathe',inspection_parameters:'Outside diameter',sampling_quantity:2},
    {number:40,name:'Deburr',inspection_interval_minutes:0,work_instructions:'Break sharp edges'}
  ]};
  const plan=await post('erp/process-plans',planData);
  await post('erp/process-plans',planData,409);
  await post('erp/process-plans',{...planData,revision:'INVALID',operations:[planData.operations[0],planData.operations[0]]},400);
  const planned={branch_id:1,work_order_line_id:orderData.lines[0].id,material_batch_id:balance[0].batch_id,
    machine_id:machine.id,operator_id:employee.id,planned_quantity:'50',shift:'Day',planned_start:'2026-12-12',planned_end:'2026-12-13'};
  const planJob=await post('erp/production/jobs',{...planned,process_plan_id:plan.id,production_instructions:'Keep batches separate'});
  const planB=await post('erp/process-plans',{...planData,revision:'A2',operations:[{number:50,name:'Alternate turning process'}]});
  const planJobB=await post('erp/production/jobs',{...planned,process_plan_id:planB.id});
  assert.notEqual(planJob.id,planJobB.id);
  const planDetail=await call(`/api/v1/erp/production/jobs/${planJob.id}`,{token});
  assert.deepEqual(planDetail.job.operations,['Turn to print','Deburr']);
  assert.equal(planDetail.process_plan.revision,'A1');
  assert.equal(planDetail.process_plan.operations[0].inspection_interval_minutes,60);
  assert.equal(planDetail.job.production_instructions,'Keep batches separate');
  console.log('PASS: PO amendment history, revision-controlled operation plans and two job cards on one order line');
  const managedPath=`erp/production/jobs/${planJob.id}`;
  const settingPath=(sequence)=>`${managedPath}/operation-settings/${sequence}`;
  const managedEntry=(sequence,input='1')=>({request_id:randomUUID(),operation_number:sequence,production_on:day(0),input_quantity:input,produced_quantity:input});
  await post(`${managedPath}/issue`,{request_id:randomUUID(),quantity:'3',weight:'3.75',issued_on:day(0)});
  await post(`${managedPath}/entries`,managedEntry(1),409);
  const setup=await post(settingPath(1),{request_id:randomUUID(),shift:'Day'});
  const visual=(result,sample=1)=>({sample,type:'visual',parameter:'Surface',result});
  const inspect=(kind,setting,rows,notes='',sequence=1)=>post(`${settingPath(sequence)}/inspections`,{
    request_id:randomUUID(),kind,setting_id:setting.id,sample_quantity:kind==='in_process'?2:1,characteristics:rows,notes
  });
  assert.equal((await inspect('first_setting',setup,[visual('fail')],'Adjust tool offset')).passed,false);
  await post(`${managedPath}/entries`,managedEntry(1),409);
  const diameter={sample:1,type:'dimensional',parameter:'Outside diameter',nominal:'16',
    lower_tolerance:'15.95',upper_tolerance:'16.05',actual:'16.01',instrument:'Micrometer',instrument_number:'MIC-01'};
  const micrometer=await post('erp/instruments',{instrument_number:'MIC-01',name:'Micrometer',instrument_type:'Mechanical',location:'Inspection room'});
  await post(`erp/instruments/${micrometer.id}/calibrations`,{calibrated_on:day(-50),due_on:day(-1),passed:true});
  await post(`${settingPath(1)}/inspections`,{kind:'first_setting',setting_id:setup.id,request_id:randomUUID(),sample_quantity:1,characteristics:[diameter]},409);
  const calibration=await post(`erp/instruments/${micrometer.id}/calibrations`,{calibrated_on:day(-1),due_on:day(15),passed:true,certificate_reference:'CAL-MIC-01'});
  await attachPhaseDocument('calibration',calibration.id);
  assert.equal((await call('/api/v1/erp/instruments',{token})).find((row)=>row.id===micrometer.id).calibration_status,'Calibration due');
  const firstSetting=await inspect('first_setting',setup,[diameter]);
  assert.equal(firstSetting.passed,true);
  assert.match((await call(`/api/v1/${managedPath}/operation-inspection-reports/${firstSetting.id}`,{token})).html,/MIC-01/);
  const settingTwo=await post(settingPath(2),{request_id:randomUUID()});
  await inspect('first_setting',settingTwo,[visual('pass')],'',2);
  await post(`${managedPath}/entries`,managedEntry(1,'2'));
  await post(`${managedPath}/entries`,managedEntry(2),409);
  const setState=(action,status=200)=>post(`${settingPath(1)}/state`,{action,setting_id:setup.id,notes:`Fixture ${action}`},status);
  await setState('pause');
  await post(`${managedPath}/entries`,managedEntry(1),409);
  await setState('resume');
  await pool.query("UPDATE erp_operation_settings SET next_due_at=now()-interval '1 minute' WHERE id=$1",[setup.id]);
  const due=await call(`/api/v1/${managedPath}`,{token});
  assert.equal(due.operation_quality.settings.find((row)=>row.id===setup.id).overdue,true);
  await post(`${managedPath}/entries`,managedEntry(1),409);
  const failedHourly=await inspect('in_process',setup,[visual('fail'),visual('pass',2)],'Check surface finish');
  assert.equal(failedHourly.affected_quantity,'2.0000');
  await setState('release',409);
  await inspect('in_process',setup,[visual('pass'),visual('pass',2)],'Reinspection after correction');
  await setState('release');
  await post(`${managedPath}/entries`,managedEntry(2,'2'));
  const final=(values,status=201)=>post(`${managedPath}/final-inspections`,{
    inspected_on:day(0),request_id:randomUUID(),consumed_quantity:'1',accepted_quantity:'1',accepted_weight:'1.25',
    sample_quantity:1,characteristics:[visual('pass')],...values
  },status);
  await final({inspection_method:'full',accepted_quantity:'2'},400);
  await final({inspection_method:'full',characteristics:[visual('fail')]},409);
  const sampled=await final({inspection_method:'sampling'});
  assert.equal(sampled.inspection_method,'sampling');
  const fullyInspected=await final({inspection_method:'full',accepted_quantity:'0',accepted_weight:'0',
    rejected_quantity:'1',rejected_weight:'1.25',rejection_reason:'Surface defect',characteristics:[visual('fail')]});
  assert.equal(fullyInspected.sample_results[0].passed,false);
  assert.match((await call(`/api/v1/documents/${fullyInspected.report_id}`,{token})).html,/Method 100%/);
  const rejection={job_id:planJob.id,operation_sequence:2,final_inspection_id:fullyInspected.id,origin:'Internal rejection',
    rejected_quantity:'1',defect:'Surface defect',reason:'Burr after deburring'};
  const ncr=await post('erp/nonconformances',rejection);
  await post('erp/nonconformances',rejection,409);
  await call(`/api/v1/erp/nonconformances/${ncr.id}`,{token,method:'PATCH',body:{status:'Closed',responsible_id:employee.id,
    root_cause:'Tool wear',corrective_action:'Replaced tool',preventive_action:'Added tool life check',
    reinspection_results:'Retained rejection after recheck',final_disposition:'Scrap awaiting authorized stock posting'}});
  assert.equal((await call('/api/v1/erp/nonconformances?branchId=1',{token})).records[0].status,'Closed');
  await call(`/api/v1/erp/nonconformances/${ncr.id}`,{token,method:'PATCH',body:{status:'Open'},status:409});
  const smallChallan=await post(challanPath,{branch_id:1,customer_id:customer.id,request_id:randomUUID(),challan_on:day(0),
    packing_details:'One labelled container',items:[{job_id:planJob.id,quantity:'1',weight:'1.25'}]});
  await post(`${challanPath}/${smallChallan.id}/confirm`,{},200);
  await post(`${challanPath}/${smallChallan.id}/dispatch`,{},200);
  const acknowledgment=await post(`${challanPath}/${smallChallan.id}/acknowledge`,{acknowledgment:'Received by fixture'},200);
  assert.ok(acknowledgment.acknowledged_at);
  await attachPhaseDocument('dispatch',smallChallan.id);
  const smallDispatch=await call(`/api/v1/${challanPath}/${smallChallan.id}`,{token});
  assert.equal(smallDispatch.items[0].final_inspections[0].inspection_id,sampled.id);
  assert.equal(smallDispatch.challan.packing_details,'One labelled container');
  await post(`erp/work-orders/${phaseOrder.id}/confirm`,{},200);
  const companyReceipt={...receiptValues,customer_id:phaseCustomer.id,work_order_id:phaseOrder.id,ownership:'company',
    inward_on:day(0),challan_on:day(0),challan_number:'COMPANY-STOCK-1',items:[{...acceptedBatch,received_quantity:'4',
      accepted_quantity:'4',received_weight:'5',accepted_weight:'5',batch_number:'SSI-OWNED-1'}]};
  await post(inwards,{...companyReceipt,work_order_id:null},400);
  const owned=await post(inwards,companyReceipt);
  await post(`${inwards}/${owned.id}/confirm`,{},200);
  const companyStock=(await call(`/api/v1/erp/materials/stock?branchId=1&customerId=${phaseCustomer.id}`,{token}))[0];
  assert.equal(companyStock.ownership,'company');
  await post('erp/materials/returns',{branch_id:1,batch_id:companyStock.batch_id,request_id:randomUUID(),moved_on:day(0),kind:'raw_return',
    quantity:'1',weight:'1.25',reason:'Company stock must remain segregated'},409);
  await post('erp/production/jobs',{...planned,planned_quantity:'1',material_batch_id:companyStock.batch_id,operations:['Old order']},400);
  const companyJobs=[];
  for(const line of [amended.lines[0],...amended.lines]) {
    const scopedJob=await post('erp/production/jobs',{...planned,work_order_line_id:line.id,planned_quantity:'1',
      material_batch_id:companyStock.batch_id,operations:[line.manufacturing_operations,'Finish']});
    assert.equal(scopedJob.material_batch_id,companyStock.batch_id);
    companyJobs.push(scopedJob);
  }
  const companyJobPath=`erp/production/jobs/${companyJobs[0].id}`;
  await post(`${companyJobPath}/issue`,{request_id:randomUUID(),quantity:'1',weight:'1.25',issued_on:day(0)});
  await post(`${companyJobPath}/entries`,{...managedEntry(1),accepted_quantity:1,rejected_quantity:1},400);
  const rejectedOutput=await post(`${companyJobPath}/entries`,{...managedEntry(1),accepted_quantity:0,rejected_quantity:1,
    started_at:`${day(0)}T08:30`,finished_at:`${day(0)}T09:00`});
  assert.equal(rejectedOutput.started_at.slice(11,16),'03:00');
  assert.equal(rejectedOutput.rejected_quantity,'1.0000');
  await post(`${companyJobPath}/entries`,managedEntry(2),409);
  console.log('PASS: quality allocations and proof of delivery, company-owned stock earmarking and customer return exclusion');
  const nextSetup=await post(settingPath(1),{request_id:randomUUID(),shift:'Night'});
  assert.equal(nextSetup.setting_number,2);
  await post(`${managedPath}/entries`,managedEntry(1),409);
  console.log('PASS: new settings, first approval gate, dimensional and manual results, overdue/pause rules, failed hourly hold, traceable reinspection and downstream clearance');
  console.log('PASS: calibration expiry checks and private certificate, final sampling and piece-by-piece final inspection');
  const trace=await call(`/api/v1/erp/traceability?search=${encodeURIComponent(orderValues.customer_reference)}&branchId=1`,{token});
  const traceLine=trace.records.find((row)=>row.id===orderData.lines[0].id);
  assert.equal(traceLine.rfq_id,rfq.id);
  const traced=traceLine.jobs.find((row)=>row.id===planJob.id);
  assert.ok(traced.checks.length>=4);
  assert.equal(traced.finals.length,2);
  assert.equal(traced.shipments[0].approvals[0].inspection_id,sampled.id);
  assert.ok(traceLine.jobs.find((row)=>row.id===job.id).shipments.some((row)=>row.invoice_number));
  assert.equal((await call('/api/v1/erp/traceability?search=SAMPLE-PO',{token})).records[0].sample_id,sample.id);
  assert.equal((await call('/api/v1/erp/traceability?search=SAMPLE-PO',{domain,token:secondCompany.token})).records.length,0);
  await call('/api/v1/erp/traceability?search=SAMPLE-PO',{token:login.token,status:403});
  for(const name of ['enquiries','samples','quotations','orders','operations','first_setting','hourly','final_quality','nonconformance','pending_dispatch','customer_sales','receivables']) {
    const report=await call(`/api/v1/erp/reports/${name}?branchId=1&start=2026-01-01&end=2099-12-31&componentId=${part.id}`,{token});
    assert.ok(Array.isArray(report.rows));
  }
  const qualityDashboard=await call(`/api/v1/erp/dashboard?branchId=1&start=2026-12-01&end=2099-12-31&componentId=${part.id}&shift=Day`,{token});
  assert.ok(qualityDashboard.quality.some((row)=>row.id===planJob.id && row.status==='First setting pending'));
  await setBranchRole({...grant,role:'quality_manager'});
  await call(`/api/v1/${settingPath(1)}/inspections`,{method:'POST',token:employeeLogin.token,status:403,
    body:{kind:'first_setting',setting_id:nextSetup.id,request_id:randomUUID(),sample_quantity:1,characteristics:[visual('pass')]}});
  const updateBranchGst = (gstin) => call('/api/v1/gst/branches/1', { token, method: 'PATCH', body: { gstin } });
  await updateBranchGst('33ABCDE1234F1Z5');
  await post('billing/customers', { customer_name: 'Missing composition GSTIN', gst_treatment: 'composition' }, 400);
  await post('billing/vendors', {
    vendor_name: 'Mismatched vendor state', gst_treatment: 'regular', gstin: '29AFSPB9500E1ZY', state_code: '33'
  }, 400);
  const gstVendor = (await post('billing/vendors', {
    vendor_name: 'GST fixture vendor', gst_treatment: 'regular', gstin: '29afspb9500e1zy', gst_profile: { country: 'IN' }
  })).data;
  assert.equal(gstVendor.vendor_code, 'VEN-0001');
  assert.equal(gstVendor.gstin, '29AFSPB9500E1ZY');
  assert.equal(gstVendor.state_code, '29');
  assert.equal((await call('/api/v1/billing/vendors', { token })).data[0].id, gstVendor.id);
  const vendorReceipt = await post(inwards, { ...companyReceipt, vendor_id: gstVendor.id, challan_number: 'GST-FIXTURE-VENDOR-INWARD' });
  assert.equal(vendorReceipt.vendor_id, gstVendor.id);
  await post(`${inwards}/${vendorReceipt.id}/confirm`, {}, 200);
  const purchase = {
    inward_id: vendorReceipt.id, invoice_reference: 'VENDOR-TAX-FIXTURE', invoice_date: '2026-12-15',
    status: 'Eligible', invoice_gst: '18.50', eligible_itc: '18.50',
    gstr2b_reference: '2B December fixture', notes: 'Checked tax invoice and receipt'
  };
  await post('gst/purchase-reviews', purchase, 409);
  const pendingReview = await post('gst/purchase-reviews', { ...purchase, status: 'Pending', eligible_itc: '0' });
  const reviewRows = await call('/api/v1/gst/purchase-reviews?branch=1', { token });
  assert.equal(reviewRows.reviews[0].id, pendingReview.id);
  const proforma = await post(`${quotePath}/${quote.id}/proforma`, {});
  assert.equal((await post(`${quotePath}/${quote.id}/proforma`, {})).id, proforma.id);
  const overseasCustomer = (await post('billing/customers', {
    customer_name: 'GST fixture overseas', gst_treatment: 'overseas', gst_profile: { country: 'GB', currency: 'GBP' }
  })).data;
  const domesticCustomer = (await post('billing/customers', {
    customer_name: 'GST fixture domestic', gst_treatment: 'unregistered', gst_profile: { place_of_supply_code: '29' }
  })).data;
  const gstInvoice = {
    branch_id: 1, invoice_date: '2026-12-15', customer_id: overseasCustomer.id, customer_name: overseasCustomer.customer_name,
    tax_treatment: 'export_lut', exchange_rate: '100', gst_eligibility_reference: 'Export order fixture',
    items: [{ item_desc: 'Export fixture item', hsn_sac: '8483', quantity: '2', rate: '10', gst_rate: '18' }],
    invoice_number: 'GST-FIXTURE-EXPORT'
  };
  assert.match((await post('billing/invoices', gstInvoice, 409)).message, /No valid LUT/);
  const lut = await post('gst/luts', {
    branch_id: 1, financial_year: 2026, arn: 'GST-FIXTURE-ARN', filed_on: '2026-04-01'
  });
  assert.match(lut.valid_until, /^2027-03-31/);
  assert.equal(lut.status, 'Not Filed');
  await call('/api/v1/gst/luts', { token: employeeLogin.token, status: 403 });
  await post(`gst/luts/${lut.id}/approve`, {}, 409);
  const lutBoundary = 'fixture-lut-pdf';
  const lutPdf = '%PDF-1.4\nfixture acknowledgement\n';
  const attachGstPdf = (path, kind, reference) => call(`/api/v1/gst/documents/${path}`, {
    token, method: 'POST', status: 201, contentType: 'multipart/form-data; boundary=' + lutBoundary,
    body: Buffer.from(
      Object.entries({ kind, status: 'Verified', reference }).map(([key, value]) =>
        `--${lutBoundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`
      ).join('') + `--${lutBoundary}\r\nContent-Disposition: form-data; name="file"; filename="lut.pdf"\r\nContent-Type: application/pdf\r\n\r\n${lutPdf}\r\n--${lutBoundary}--\r\n`
    )
  });
  const lutFile = await attachGstPdf(`luts/${lut.id}`, 'LUT acknowledgement', 'GST-FIXTURE-ARN');
  await attachGstPdf(`vendors/${gstVendor.id}`, 'Purchase tax invoice', purchase.invoice_reference);
  const eligiblePurchase = await call(`/api/v1/gst/purchase-reviews/${pendingReview.id}`, { token, method: 'PATCH', body: purchase });
  assert.equal(eligiblePurchase.eligible_itc, '18.50');
  assert.equal(await call(`/api/v1/gst/documents/luts/${lut.id}/${lutFile.id}/download`, { token }), lutPdf);
  await post(`gst/luts/${lut.id}/approve`, {}, 200);
  const exportInvoice = (await post('billing/invoices', gstInvoice)).data;
  assert.equal(exportInvoice.gst_lut_id, lut.id);
  assert.equal(exportInvoice.subtotal, '2000.00');
  assert.equal(exportInvoice.total_igst, '0.00');
  assert.equal(exportInvoice.gst_details.gstr1, '6A');
  assert.equal(exportInvoice.gst_details.gstr3b, '3.1(b)');
  assert.equal(exportInvoice.gst_details.einvoice_supply_type, 'EXPWOP');
  await post('billing/invoices', { ...gstInvoice, invoice_date: '2027-04-01', invoice_number: 'GST-FIXTURE-EXPIRED' }, 409);
  await post('billing/invoices', { ...gstInvoice, tax_treatment: 'export_paid', invoice_number: 'GST-FIXTURE-PAID' }, 409);
  const domesticInvoice = (await post('billing/invoices', {
    ...gstInvoice, customer_id: domesticCustomer.id, customer_name: domesticCustomer.customer_name,
    tax_treatment: 'regular', invoice_number: 'GST-FIXTURE-DOMESTIC', is_interstate: false
  })).data;
  assert.equal(domesticInvoice.total_igst, '3.60');
  assert.equal(domesticInvoice.total_cgst, '0.00');
  assert.equal(domesticInvoice.gst_details.gstr1, 'B2C');
  const outward = await call('/api/v1/gst/outward?start=2026-12-01&end=2026-12-31', { token });
  assert.ok(outward.some((row) => row.invoice_number === exportInvoice.invoice_number && row.gstr1 === '6A'));
  const legalPath = 'company/legal';
  const auditorAccount = { email: 'legal-auditor@example.test', password: 'test-auditor-password-27' };
  await inviteAndActivate(`${legalPath}/auditors`, auditorAccount);
  const auditor = await portalLogin(auditorAccount.email, auditorAccount.password);
  assert.equal(auditor.user.role, 'auditor');
  await call('/api/v1/billing/invoices', { token: auditor.token, status: 403 });
  const review = (revision, status = 200) => call(`/api/v1/${legalPath}/revisions/${revision.id}/review`, {
    method: 'POST', token: auditor.token, body: { version: revision.review_version }, status
  });
  const approve = (revision, status = 200) =>
    post(`${legalPath}/revisions/${revision.id}/approve`, { version: revision.review_version }, status);
  const entity = await post(`${legalPath}/entities`, { label: 'Operating entity' });
  const revisionsPath = `${legalPath}/entities/${entity.id}/revisions`;
  const opcProfile = {
    legal_name: 'Fixture Manufacturing (OPC) Private Limited',
    brand_name: 'Fixture Manufacturing',
    constitution: 'opc',
    pan: 'ABCDE1234F',
    gstin: '33ABCDE1234F1Z5',
    registered_address: 'Registered Office, Tamil Nadu',
    effective_on: '2026-04-01'
  };
  const opc = await post(revisionsPath, opcProfile);
  await call(`/api/v1/${legalPath}/revisions/${opc.id}/approve`, {
    token: employeeLogin.token, method: 'POST', status: 403
  });
  await approve(opc, 409);
  await post(`${legalPath}/revisions/${opc.id}/review`, { version: opc.review_version }, 403);
  assert.ok((await review(opc)).reviewed_at);
  const editedOpc = await call(`/api/v1/${revisionsPath}/${opc.id}`, {
    token, method: 'PATCH', body: opcProfile
  });
  assert.equal(editedOpc.reviewed_at, null);
  await review(opc, 409);
  await approve(editedOpc, 409);
  await review(editedOpc);
  await call(`/api/v1/${legalPath}/revisions/${opc.id}/approve`, {
    method: 'POST', token: auditor.token, status: 403
  });
  await approve(editedOpc);
  const issueDomestic = async (invoiceNumber, invoiceDate) => (await post('billing/invoices', {
    ...gstInvoice, customer_id: domesticCustomer.id, customer_name: domesticCustomer.customer_name,
    tax_treatment: 'regular', invoice_number: invoiceNumber, invoice_date: invoiceDate
  })).data;
  const opcInvoice = await issueDomestic('LEGAL-FIXTURE-OPC', '2026-10-31');
  assert.equal(opcInvoice.issuer_snapshot.legal_name, opcProfile.legal_name);
  assert.equal(opcInvoice.issuer_snapshot.gstin, opcProfile.gstin);
  assert.ok(opcInvoice.issuer_snapshot.supplier_address);
  const privateProfile = {
    ...opcProfile, constitution: 'private_limited', effective_on: '2026-11-01',
    legal_name: 'Fixture Manufacturing Private Limited'
  };
  const privateRevision = await post(revisionsPath, privateProfile);
  await review(privateRevision);
  await approve(privateRevision);
  await call(`/api/v1/${revisionsPath}/${opc.id}`, { token, method: 'PATCH', body: opcProfile, status: 409 });
  const privateInvoice = await issueDomestic('LEGAL-FIXTURE-CONVERTED', '2026-11-01');
  const backdatedInvoice = await issueDomestic('LEGAL-FIXTURE-BACKDATED', '2026-10-30');
  assert.equal(privateInvoice.issuer_snapshot.legal_name, privateProfile.legal_name);
  assert.equal(privateInvoice.issuer_snapshot.brand_name, opcInvoice.issuer_snapshot.brand_name);
  assert.equal(backdatedInvoice.issuer_snapshot.revision_id, opc.id);
  const oldInvoice = await call(`/api/v1/billing/invoices/${opcInvoice.id}`, { token });
  assert.deepEqual(oldInvoice.company, opcInvoice.issuer_snapshot);
  const priorExport = await call(`/api/v1/billing/invoices/${exportInvoice.id}`, { token });
  assert.deepEqual(priorExport.company, exportInvoice.issuer_snapshot);
  await assert.rejects(pool.query(
    "UPDATE public.billing_invoices SET issuer_snapshot='{}'::jsonb WHERE id=$1", [opcInvoice.id]
  ), /immutable/i);
  const changedPan = { ...privateProfile, pan: 'AACCC6789D', gstin: '', effective_on: '2027-04-01' };
  const incompatibleRevision = await post(revisionsPath, changedPan);
  await review(incompatibleRevision);
  assert.match((await approve(incompatibleRevision, 409)).message, /different legal entity/);
  const successor = await post(`${legalPath}/entities`, { label: 'Separate successor' });
  assert.equal(successor.kind, 'successor');
  const successorPath = `${legalPath}/entities/${successor.id}`;
  const successorRevision = await post(`${successorPath}/revisions`, changedPan);
  await post(`${legalPath}/revisions/${successorRevision.id}/approve`, {}, 409);
  await call(`/api/v1/${successorPath}/transition`, {
    token, method: 'PUT', body: {
      cutover_on: '2027-04-01', stock_plan: 'Count and transfer approved inventory',
      asset_plan: 'Review fixed asset register', opening_balance_plan: 'Reconcile eligible balances',
      review_reference: 'Fixture review'
    }
  });
  const approvedPlan = await post(`${successorPath}/transition/review`, {}, 200);
  assert.ok(approvedPlan.reviewed_at);
  assert.equal((await call(`/api/v1/${legalPath}`, { token })).entities.find((row) => row.id === successor.id).status, 'Inactive');
  const draftFile = await call(`/api/v1/${legalPath}/revisions/${successorRevision.id}/documents`, {
    token, method: 'POST', status: 201, contentType: 'multipart/form-data; boundary=' + lutBoundary,
    body: Buffer.from(`--${lutBoundary}\r\nContent-Disposition: form-data; name="label"\r\n\r\nTest registration\r\n` +
      `--${lutBoundary}\r\nContent-Disposition: form-data; name="file"; filename="test.pdf"\r\nContent-Type: application/pdf\r\n\r\n${lutPdf}\r\n--${lutBoundary}--\r\n`)
  });
  const deleteProfile = (revisionId, status = 200, auth = token) =>
    call(`/api/v1/${legalPath}/revisions/${revisionId}`, { token: auth, method: 'DELETE', status });
  await deleteProfile(opc.id, 409);
  await deleteProfile(successorRevision.id, 403, employeeLogin.token);
  await deleteProfile(successorRevision.id);
  await deleteProfile(successorRevision.id, 404);
  await call(`/api/v1/${legalPath}/documents/${draftFile.id}/download`, { token, status: 404 });
  const legalMaster = await call(`/api/v1/${legalPath}`, { token });
  assert.ok(legalMaster.revisions.some((row) => row.id === opc.id));
  assert.ok(!legalMaster.revisions.some((row) => row.id === successorRevision.id));
  console.log('PASS: Company Master approvals, effective-dated invoice identity, preserved invoice history and separate successor plan');
  console.log('PASS: GST customer and vendor validation, vendor inward, private LUT acknowledgement, expiry and approval gates, INR conversion and outward classification');
  console.log('PASS: traceability to inspections, dispatch and billing, filtered quality dashboard, new reports, and operator self-approval denial');
  console.log(
    'PASS: customer master, legacy customer access, portal linkage, company isolation and duplicate submission checks'
  );
  console.log(
    'PASS: branch role assignments, grant replay, permission and company boundaries, revocation and audit entries'
  );
  console.log(
    'PASS: customer component and rate history, confirmed work orders, revision snapshots and scoped work-order access'
  );
  console.log(
    'PASS: RFQ quotation revisions, branded output, approval gate and replay-safe conversion to a linked work order'
  );
  console.log(
    'PASS: inward challans, concurrent confirmation, batch traceability, quantity and weight balances, rejection and branch isolation'
  );
  console.log(
    'PASS: private drawing attachments, file type validation, two-minute signed links and isolation (R2 upload mocked)'
  );
  console.log(
    'PASS: job cards, issue replay and negative stock, multi-operation output, final inspection, quantity and weight balance'
  );
  console.log(
    'PASS: quality-gated dispatch, three Delivery Challans, consolidation at ₹22,125, replay and duplicate billing protection'
  );
  console.log(
    'PASS: partial billing, audited invoice cancellation and dispatch reversal, payment allocation, TDS and batch reconciliation'
  );
  console.log(
    'PASS: Command Center figures, employee job assignment, customer visibility, and cross-customer document access'
  );
  console.log(
    'PASS: private machine operating settings, quality measurements and printed reports, scrap return and reconciliation'
  );
  console.log(
    'PASS: ERP search, branch billing-age review and scheduler drafts without automatic finalization'
  );
  console.log(
    'PASS: production, material, dispatch and finance reports; approved expense costing; work order progress; legacy manual GST billing'
  );
  console.log(
    'PASS: initialization, domain registration, activation gate, tenant isolation, CMS publication, portal permissions and SEO'
  );
} finally {
  mock.restoreAll();
  server.close();
  await pool.end();
}
