import { fail } from './platform.js';

const endpoints = {
  sandbox: 'https://test-api.sandbox.co.in',
  production: 'https://api.sandbox.co.in'
};
let tokenSession;

async function providerRequest(base, path, headers, body) {
  try {
    const response = await fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-version': '1.0.0', ...headers },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(8000)
    });
    return { status: response.status, body: await response.json() };
  } catch {
    throw fail(503, 'GST lookup is temporarily unavailable. You can enter the details manually.');
  }
}

function getToken(config) {
  if (
    tokenSession?.base === config.base &&
    tokenSession.key === config.key &&
    tokenSession.secret === config.secret &&
    tokenSession.expiresAt > Date.now()
  )
    return tokenSession;

  const session = {
    ...config,
    expiresAt: Date.now() + 23 * 60 * 60 * 1000,
    accessToken: providerRequest(config.base, '/authenticate', {
      'x-api-key': config.key,
      'x-api-secret': config.secret
    }).then(({ status, body }) => {
      const token = body?.data?.access_token;
      if (status !== 200 || body?.code !== 200 || typeof token !== 'string' || !token)
        throw fail(503, 'GST provider sign-in failed. Check the configured API credentials.');
      return token;
    }).catch((error) => {
      if (tokenSession === session) tokenSession = undefined;
      throw error;
    })
  };
  tokenSession = session;
  return session;
}

function clean(value) {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  return /^(NA|N\/A)$/i.test(text) ? '' : text;
}

export async function lookupGstCustomer(value) {
  const gstin = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!/^\d{2}[A-Z0-9]{13}$/.test(gstin))
    throw fail(400, 'Enter a 15-character GSTIN starting with its two-digit state code.');

  const mode = process.env.GST_LOOKUP_MODE || 'sandbox';
  if (!Object.hasOwn(endpoints, mode))
    throw fail(503, 'Set GST_LOOKUP_MODE to sandbox or production.');
  const prefix = mode === 'production' ? 'GST_PRODUCTION' : 'GST_SANDBOX';
  const config = {
    base: endpoints[mode],
    key: process.env[prefix + '_API_KEY'],
    secret: process.env[prefix + '_API_SECRET']
  };
  if (!config.key || !config.secret)
    throw fail(503, `GST ${mode} credentials are missing. Configure ${prefix}_API_KEY and ${prefix}_API_SECRET.`);

  const search = async (session) => providerRequest(config.base, '/gst/compliance/public/gstin/search', {
    'x-api-key': config.key,
    authorization: await session.accessToken
  }, { gstin });

  const session = getToken(config);
  let result = await search(session);
  if (result.status === 401) {
    if (tokenSession === session) tokenSession = undefined;
    result = await search(getToken(config));
  }
  if (result.status === 422) throw fail(400, 'The GST provider rejected this GSTIN format.');
  if (result.status === 429) throw fail(429, 'GST lookup is busy. Try again shortly.');
  const payload = result.body?.data;
  if (payload?.status_cd === '0' && payload.error?.error_cd === 'FO8000')
    throw fail(404, `No registration found for this GSTIN in the ${mode} environment.`);
  const taxpayer = payload?.data;
  if (result.status !== 200 || result.body?.code !== 200 || payload?.status_cd !== '1' ||
      clean(taxpayer?.gstin).toUpperCase() !== gstin)
    throw fail(502, 'The GST provider did not return a matching registration. You can enter the details manually.');

  const legalName = clean(taxpayer.lgnm);
  const tradeName = clean(taxpayer.tradeNam);
  const address = taxpayer.pradr?.addr ?? {};
  const addressParts = ['bno', 'flno', 'bnm', 'st', 'landMark', 'loc', 'locality', 'city', 'dst', 'stcd', 'pncd']
    .map((key) => clean(address[key]))
    .filter(Boolean);
  const pan = gstin.slice(2, 12);
  return {
    mode,
    registration_status: clean(taxpayer.sts),
    fields: {
      gstin,
      company_name: legalName || tradeName,
      customer_name: tradeName || legalName,
      gst_treatment: clean(taxpayer.dty),
      pan: /^[A-Z]{5}\d{4}[A-Z]$/.test(pan) ? pan : '',
      state_code: gstin.slice(0, 2),
      state: clean(address.stcd),
      billing_address: clean(taxpayer.pradr?.adr) || [...new Set(addressParts)].join(', ')
    }
  };
}
