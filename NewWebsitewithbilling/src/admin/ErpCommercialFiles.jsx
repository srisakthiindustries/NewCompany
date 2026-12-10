import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';

export default function ErpCommercialFiles({ kind, recordId }) {
  const endpoint = `erp/commercial-files/${kind}/${recordId}`;
  const [files, setFiles] = useState([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    request(endpoint)
      .then((data) => {
        if (active) setFiles(data);
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, [endpoint]);

  async function attach(event) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError('');
    try {
      const saved = await request(endpoint, 'POST', new FormData(form));
      setFiles((current) => [...current, saved]);
      form.reset();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function download(file) {
    setError('');
    try {
      const { url } = await request(`erp/commercial-files/download/${file.id}`);
      window.location.assign(url);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section className="space-y-2" aria-label="Private attachments">
      <h4>Private attachments</h4>
      {error && <p role="alert">{error}</p>}
      {!ready && <p role="status">Loading attachments…</p>}
      <ul>
        {files.map((file) => (
          <li key={file.id}>
            <button type="button" onClick={() => download(file)}>
              {file.filename}
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={attach} className="flex flex-wrap items-end gap-2">
        <label>
          PDF or image (up to 10 MB)
          <input
            name="file"
            type="file"
            required
            accept="application/pdf,image/jpeg,image/png,image/webp,image/gif"
          />
        </label>
        <button type="submit" disabled={!ready || busy}>
          {busy ? 'Uploading…' : 'Attach private file'}
        </button>
      </form>
    </section>
  );
}
