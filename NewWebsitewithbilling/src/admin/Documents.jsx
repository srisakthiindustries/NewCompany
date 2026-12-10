import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';

export default function Documents() {
  const [list, setList] = useState([]),
    [message, setMessage] = useState(''),
    [document, setDocument] = useState(null);
  const [branches, setBranches] = useState([]);
  const frame = React.useRef(null);
  const load = () =>
    Promise.all([
      request('documents').then(setList),
      request('documents/branches').then(setBranches)
    ]);
  useEffect(() => {
    load().catch((e) => setMessage(e.message));
  }, []);
  async function save(e) {
    e.preventDefault();
    const form = e.currentTarget;
    try {
      const data = Object.fromEntries(new FormData(form));
      const { id } = await request('documents', 'POST', data);
      await load();
      await open(id);
      form.reset();
    } catch (err) {
      setMessage(err.message);
    }
  }
  async function open(id) {
    try {
      setDocument(await request('documents/' + id));
      setMessage('');
    } catch (err) {
      setMessage(err.message);
    }
  }
  function download() {
    const url = URL.createObjectURL(
      new Blob([document.html], { type: 'text/html' })
    );
    const a = window.document.createElement('a');
    a.href = url;
    a.download = 'document.html';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <div className="platform-panel">
      <h2>Company documents</h2>
      <p role="status">{message}</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = e.currentTarget;
          try {
            await request(
              'documents/branches',
              'POST',
              Object.fromEntries(new FormData(f))
            );
            await load();
            f.reset();
          } catch (err) {
            setMessage(err.message);
          }
        }}
      >
        <h3>Company branches</h3>
        <input
          className="bg-steel-950 border p-2"
          required
          aria-label="Branch name"
          name="name"
          placeholder="Branch name"
        />
        <input
          className="bg-steel-950 border p-2"
          required
          name="address"
          aria-label="Branch address"
          placeholder="Address"
        />
        <button>Add branch</button>
      </form>
      <form onSubmit={save}>
        <select name="branch_id" aria-label="Issuing branch">
          <option value="">Registered office</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        <select name="kind" aria-label="Document type">
          {[
            'Quotation',
            'Purchase order',
            'Delivery challan',
            'Payslip',
            'Report',
            'Email'
          ].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        {['title', 'recipient'].map((k) => (
          <label key={k} className="grid capitalize">
            {k}
            <input name={k} required className="bg-steel-950 border p-2" />
          </label>
        ))}
        <label>
          Contents
          <textarea name="body" required rows={5} className="bg-steel-950" />
        </label>
        <button>Create document</button>
      </form>
      {list.map((d) => (
        <button key={d.id} onClick={() => open(d.id)}>
          {d.kind} · {d.title} · {d.recipient}
        </button>
      ))}
      {document && (
        <>
          <button onClick={() => frame.current.contentWindow.print()}>
            Print or save PDF
          </button>
          <button onClick={download}>Download HTML</button>
          <iframe
            title="Document preview"
            className="bg-white w-full h-96"
            ref={frame}
            sandbox="allow-same-origin allow-modals"
            srcDoc={document.html}
          />
        </>
      )}
    </div>
  );
}
