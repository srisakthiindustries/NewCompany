import React, { useEffect, useState } from 'react';
import GstDocuments from './GstDocuments';
import GstPurchaseReviews from './GstPurchaseReviews';
import { request } from '../services/platform';

const currentDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const year = Number(currentDate.slice(0, 4)) - (currentDate.slice(5, 7) < '04' ? 1 : 0);

export default function GstConfiguration({ canConfigureBranch = true, initialData = null }) {
  const [data, setData] = useState(initialData);
  const [editor, setEditor] = useState(null);
  const [active, setActive] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState(null);

  useEffect(() => {
    if (!initialData) request('gst/luts').then(setData).catch((err) => setError(err.message));
  }, [initialData]);

  async function run(operation) {
    setError('');
    setBusy(true);
    try {
      await operation();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function save(event) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    return run(async () => {
      const record = await request(editor.id ? `gst/luts/${editor.id}` : 'gst/luts', editor.id ? 'PATCH' : 'POST', {
        ...body, branch_id: editor.branch_id || body.branch_id
      });
      setEditor(null);
      setActive(record.id);
      setData(await request('gst/luts'));
    });
  }

  const selected = data?.records.find((row) => row.id === active);

  return (
    <section className="platform-panel space-y-4">
      <h2>GST Configuration</h2>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          {canConfigureBranch && (
            <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
              event.preventDefault();
              const fields = Object.fromEntries(new FormData(event.currentTarget));
              run(async () => {
                await request(`gst/branches/${fields.branch}`, 'PATCH', { gstin: fields.gstin });
                setData(await request('gst/luts'));
              });
            }}>
              <label>Branch <select name="branch" required>
                <option value="">Select branch</option>
                {data.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name} · {branch.gstin || 'GSTIN missing'}</option>)}
              </select></label>
              <label>Branch GSTIN <input name="gstin" required maxLength={15} /></label>
              <button disabled={busy}>Save GST registration</button>
            </form>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <h3>LUT Master</h3>
            <button type="button" disabled={busy} onClick={() => setEditor({ financial_year: year })}>Add LUT</button>
          </div>
          {data.records.filter((row) => row.status === 'Active' && row.days_remaining <= 30).map((row) => (
            <p key={row.id} role="status">LUT {row.arn} for {row.gstin} expires in {row.days_remaining} days.</p>
          ))}
          {editor && (
            <form className="grid gap-3 sm:grid-cols-2" onSubmit={save}>
              <label>Branch / GST registration <select name="branch_id" required defaultValue={editor.branch_id ?? ''} disabled={Boolean(editor.id)}>
                <option value="">Select branch GSTIN</option>
                {data.branches.filter((branch) => branch.gstin).map((branch) => <option key={branch.id} value={branch.id}>{branch.name} · {branch.gstin}</option>)}
              </select></label>
              <label>Financial year start <input name="financial_year" required type="number" min="2017" max="2200" readOnly={Boolean(editor.id)} value={editor.financial_year} onChange={(event) => setEditor({ ...editor, financial_year: event.target.value })} /></label>
              <label>LUT ARN <input name="arn" defaultValue={editor.arn ?? ''} /></label>
              <label>Filing date <input name="filed_on" type="date" defaultValue={editor.filed_on?.slice(0, 10) ?? ''} /></label>
              <label>Valid from <input name="valid_from" type="date" defaultValue={editor.valid_from?.slice(0, 10) ?? ''} /></label>
              <p>Valid until 31 March {editor.financial_year ? Number(editor.financial_year) + 1 : ''}</p>
              <label className="sm:col-span-2">Remarks <textarea name="remarks" defaultValue={editor.remarks ?? ''} /></label>
              <div className="flex gap-3">
                <button disabled={busy}>Save LUT</button>
                <button type="button" disabled={busy} onClick={() => setEditor(null)}>Cancel</button>
              </div>
            </form>
          )}
          <div className="overflow-x-auto">
            <table>
              <thead><tr>{['Company / branch', 'GSTIN', 'Financial year', 'ARN', 'Valid until', 'Status', 'Created / updated by', 'Action'].map((name) => <th key={name} scope="col">{name}</th>)}</tr></thead>
              <tbody>{data.records.map((row) => (
                <tr key={row.id}>
                  <td>{row.company_name} · {row.branch_name}</td><td>{row.gstin}</td>
                  <td>{row.financial_year}–{row.financial_year + 1}</td><td>{row.arn || '—'}</td>
                  <td>{row.valid_until?.slice(0, 10)}</td><td>{row.status}</td>
                  <td>{row.created_by_name} / {row.updated_by_name}</td>
                  <td><button type="button" onClick={() => setActive(row.id)}>Details</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {selected && (
            <div className="space-y-3">
              <p>Filing date {selected.filed_on?.slice(0, 10) || '—'} · Valid from {selected.valid_from?.slice(0, 10) || '—'}</p>
              {selected.remarks && <p>{selected.remarks}</p>}
              <GstDocuments key={selected.id} kind="luts" id={selected.id} readOnly={Boolean(selected.approved_at)} />
              {!selected.approved_at && (
                <div className="flex flex-wrap gap-3">
                  <button type="button" disabled={busy} onClick={() => setEditor({ ...selected })}>Edit LUT</button>
                  <button type="button" disabled={busy} onClick={() => run(async () => {
                    await request(`gst/luts/${selected.id}/approve`, 'POST', {});
                    setData(await request('gst/luts'));
                  })}>Approve recorded LUT</button>
                </div>
              )}
            </div>
          )}
          <GstPurchaseReviews branches={data.branches} />
          {canConfigureBranch && (
            <div className="space-y-3">
              <h3>Outward GST register</h3>
              <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
                event.preventDefault();
                const dates = new URLSearchParams(new FormData(event.currentTarget));
                run(async () => setReport(await request('gst/outward?' + dates)));
              }}>
                <label>From <input type="date" name="start" required defaultValue={currentDate.slice(0, 8) + '01'} /></label>
                <label>To <input type="date" name="end" required defaultValue={currentDate} /></label>
                <button disabled={busy}>Show invoices</button>
              </form>
              {report?.length > 0 && <div className="overflow-x-auto"><table>
                <thead><tr>{['Invoice', 'Customer', 'GSTR-1', 'GSTR-3B', 'e-Invoice type', 'Taxable amount', 'IGST', 'CGST', 'SGST', 'Refund review', 'Merchant export due'].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
                <tbody>{report.map((row) => <tr key={row.invoice_number}>
                  <td>{row.invoice_number}</td><td>{row.customer_name}</td><td>{row.gstr1 || 'Unclassified'}</td>
                  <td>{row.gstr3b || '—'}</td><td>{row.einvoice_type || '—'}</td><td>{row.subtotal}</td>
                  <td>{row.total_igst}</td><td>{row.total_cgst}</td><td>{row.total_sgst}</td>
                  <td>{row.refund_tracking || '—'}</td>
                  <td>{row.merchant_export_due_on ? `${row.merchant_export_due_on} · ${row.export_proof_verified ? 'Verified' : 'Proof pending'}` : '—'}</td>
                </tr>)}</tbody>
              </table></div>}
              {report?.length === 0 && <p>No invoices in this period.</p>}
            </div>
          )}
        </>
      )}
    </section>
  );
}
