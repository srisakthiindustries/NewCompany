import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';

export default function GstPurchaseReviews({ branches }) {
  const [branch, setBranch] = useState('');
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const endpoint = `gst/purchase-reviews?branch=${branch}`;

  useEffect(() => {
    if (!branch) return;
    let active = true;
    request(endpoint).then((result) => { if (active) setData(result); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [branch, endpoint]);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    try {
      await request(draft.id ? `gst/purchase-reviews/${draft.id}` : 'gst/purchase-reviews', draft.id ? 'PATCH' : 'POST', {
        ...fields, inward_id: draft.inward_id || fields.inward_id
      });
      setData(await request(endpoint));
      setDraft(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <h3>Vendor input tax credit review</h3>
      <label>Branch <select value={branch} disabled={busy} onChange={(event) => {
        setBranch(event.target.value);
        setDraft(null);
        setData(null);
        setError('');
      }}>
        <option value="">Select branch</option>
        {branches.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
      </select></label>
      {error && <p role="alert">{error}</p>}
      {data && data.receipts.length > 0 && !draft && (
        <button type="button" onClick={() => setDraft({})}>Review a supplier invoice</button>
      )}
      {data && !data.receipts.length && !data.reviews.length && <p>No confirmed vendor receipts to review.</p>}
      {draft && (
        <form onSubmit={save} className="grid gap-3 sm:grid-cols-2" key={draft.id || 'new'}>
          {draft.id ? <p>{draft.inward_number} · {draft.vendor_name}</p> : <label>Confirmed vendor receipt <select name="inward_id" required defaultValue="">
            <option value="">Select receipt</option>
            {data.receipts.map((receipt) => <option key={receipt.id} value={receipt.id}>{receipt.inward_number} · {receipt.vendor_name}</option>)}
          </select></label>}
          <label>Supplier invoice reference <input name="invoice_reference" required maxLength={100} defaultValue={draft.invoice_reference} /></label>
          <label>Supplier invoice date <input name="invoice_date" type="date" required defaultValue={draft.invoice_date} /></label>
          <label>Invoice GST (INR) <input name="invoice_gst" type="number" min="0" step="0.01" required defaultValue={draft.invoice_gst} /></label>
          <label>Eligible ITC (INR) <input name="eligible_itc" type="number" min="0" step="0.01" defaultValue={draft.eligible_itc || '0'} /></label>
          <label>GSTR-2B document reference <input name="gstr2b_reference" defaultValue={draft.gstr2b_reference} /></label>
          <label>Review status <select name="status" defaultValue={draft.status || 'Pending'}>
            {['Pending', 'Eligible', 'Ineligible'].map((status) => <option key={status}>{status}</option>)}
          </select></label>
          <label>Eligibility review notes <textarea name="notes" defaultValue={draft.notes} /></label>
          <div className="flex gap-3">
            <button disabled={busy}>Save ITC review</button>
            <button type="button" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </form>
      )}
      {data?.reviews.length > 0 && (
        <div className="overflow-x-auto"><table>
          <thead><tr>{['Vendor', 'Receipt', 'Supplier invoice', 'GST', 'Eligible ITC', 'Status', 'Reviewed by', 'Action'].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{data.reviews.map((entry) => (
            <tr key={entry.id}>
              <td>{entry.vendor_name}</td><td>{entry.inward_number}</td><td>{entry.invoice_reference}</td>
              <td>{entry.invoice_gst}</td><td>{entry.eligible_itc}</td><td>{entry.status}</td><td>{entry.reviewer}</td>
              <td><button type="button" disabled={busy} onClick={() => setDraft(entry)}>Edit review</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}
