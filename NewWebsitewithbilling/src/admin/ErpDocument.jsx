import React, { useRef, useState } from 'react';
import { request } from '../services/platform';

export default function ErpDocument({ id, label, path = 'documents/' }) {
  const [html, setHtml] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const frame = useRef(null);

  async function open() {
    setError('');
    setLoading(true);
    try {
      setHtml((await request(path + id)).html);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  if (!id) return null;
  return (
    <section className="no-print space-y-2">
      <button
        type="button"
        className="underline"
        disabled={loading}
        onClick={open}
      >
        {loading ? 'Loading…' : label}
      </button>
      {error && <p role="alert">{error}</p>}
      {html && (
        <>
          <button
            type="button"
            className="ml-3 underline"
            onClick={() => frame.current.contentWindow.print()}
          >
            Print or save PDF
          </button>
          <button
            type="button"
            className="ml-3 underline"
            onClick={() => setHtml('')}
          >
            Close preview
          </button>
          <iframe
            className="h-96 w-full bg-white"
            title={label}
            ref={frame}
            sandbox="allow-same-origin allow-modals"
            srcDoc={html}
          />
        </>
      )}
    </section>
  );
}
