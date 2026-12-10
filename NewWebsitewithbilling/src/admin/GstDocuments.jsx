import React, { useEffect, useState } from 'react';
import { api } from '../services/api';
import { request } from '../services/platform';

const statuses = ['Pending', 'Submitted', 'Verified', 'Not Applicable'];

export default function GstDocuments({ kind, id, readOnly = false }) {
  const path = `gst/documents/${kind}/${id}`;
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState(null);
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    request(path).then((result) => { if (active) setData(result); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [path]);

  function edit(row) {
    setFile(null);
    setError('');
    setDraft(row);
  }

  async function save() {
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      ['kind', 'status', 'reference'].forEach((key) => form.set(key, draft[key]));
      if (file) form.set('file', file);
      const row = await request(draft.id ? `${path}/${draft.id}` : path, draft.id ? 'PATCH' : 'POST', form);
      setData((current) => ({ ...current, rows: draft.id ? current.rows.map((item) => item.id === row.id ? row : item) : [...current.rows, row] }));
      edit(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function download(row) {
    try {
      const response = await fetch(`/api/v1/${path}/${row.id}/download`, { headers: api.authHeaders() });
      if (!response.ok) throw new Error('Could not download the GST document.');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = row.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="platform-panel space-y-3">
      <h3>Supporting documents</h3>
      {error && <p role="alert">{error}</p>}
      {data?.rows.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center gap-3 border-b border-[var(--office-line)] pb-2">
          <strong>{row.kind}</strong><span>{row.status}</span><span>{row.reference}</span>
          {row.filename && <button type="button" onClick={() => download(row)}>Download PDF</button>}
          {!readOnly && <button type="button" onClick={() => edit(row)} disabled={busy}>Edit document</button>}
        </div>
      ))}
      {data && !data.rows.length && <p>No GST documents recorded.</p>}
      {data && !readOnly && !draft && <button type="button" onClick={() => edit({ kind: data.kinds[0], status: 'Pending', reference: '' })}>Add document</button>}
      {draft && !readOnly && (
        <fieldset disabled={busy} className="flex flex-wrap items-end gap-3">
          <label>Category <select value={draft.kind} onChange={(event) => setDraft({ ...draft, kind: event.target.value })}>
            {data.kinds.map((category) => <option key={category}>{category}</option>)}
          </select></label>
          <label>Status <select value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })}>
            {statuses.map((status) => <option key={status}>{status}</option>)}
          </select></label>
          <label>Reference <input value={draft.reference} onChange={(event) => setDraft({ ...draft, reference: event.target.value })} /></label>
          <label>PDF <input key={draft.id || 'new'} type="file" accept=".pdf" onChange={(event) => setFile(event.target.files[0])} /></label>
          <button type="button" onClick={save}>{busy ? 'Saving…' : 'Save document'}</button>
          <button type="button" onClick={() => edit(null)}>Cancel</button>
        </fieldset>
      )}
    </div>
  );
}
