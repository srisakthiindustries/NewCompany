import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';
import { CustomerErpPortal, EmployeeErpPortal } from './ErpPortal';
import GstConfiguration from './GstConfiguration';
export default function Portal({ role, company, onLogout }) {
  const [docs, setDocs] = useState([]),
    [error, setError] = useState('');
  const [finance, setFinance] = useState(null);
  useEffect(() => {
    request('upload/documents')
      .then(setDocs)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (role === 'employee') request('gst/luts').then(setFinance).catch(() => {});
  }, [role]);
  async function download(id) {
    try {
      location.assign((await request('upload/documents/' + id)).url);
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <main className="p-8 max-w-4xl mx-auto space-y-6">
      <header className="flex items-center gap-4">
        {company.logo_url && (
          <img src={company.logo_url} className="h-10" alt="" />
        )}
        <strong>{company.display_name || company.company_name}</strong>
        <button className="ml-auto" onClick={onLogout}>
          Sign out
        </button>
      </header>
      <h1 className="text-3xl capitalize">{role} portal</h1>
      {role==='customer' && <CustomerErpPortal />}
      {role==='employee' && <EmployeeErpPortal />}
      {role === 'employee' && finance && <GstConfiguration canConfigureBranch={false} initialData={finance} />}
      <h2>Shared documents</h2>
      {error && <p role="alert">{error}</p>}
      {docs.length ? (
        docs.map((d) => (
          <button
            key={d.id}
            className="block underline"
            onClick={() => download(d.id)}
          >
            {d.filename}
          </button>
        ))
      ) : (
        <p>No documents shared with this account.</p>
      )}
    </main>
  );
}
