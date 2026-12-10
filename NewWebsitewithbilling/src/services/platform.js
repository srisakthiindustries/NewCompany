import { api } from './api';
export async function request(path, method = 'GET', body) {
  const form = body instanceof FormData;
  const headers = api.authHeaders();
  if (form) delete headers['Content-Type'];
  const res = await fetch('/api/v1/' + path, {
    method,
    headers,
    body: body === undefined ? undefined : form ? body : JSON.stringify(body)
  });
  const json = res.headers.get('content-type')?.includes('application/json');
  const data = json ? await res.json() : await res.text();
  if (!res.ok)
    throw new Error(data?.message || 'Request failed (' + res.status + ')');
  return data;
}
