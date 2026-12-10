import React, { useEffect, useRef, useState } from "react";
import { request } from "../services/platform";

const endpoint = "compliance/certificates";
const statuses = {
  active: "Active",
  expiring_soon: "Expires within 30 days",
  expired: "Expired",
  upcoming: "Upcoming",
  superseded: "Superseded",
};
const shortDate = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const formatDate = (value) => shortDate.format(new Date(value + "T00:00:00Z"));

export default function ComplianceCertificates() {
  const [rows, setRows] = useState(null);
  const [filter, setFilter] = useState("all");
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [download, setDownload] = useState(null);
  const formHeading = useRef(null);

  useEffect(() => {
    let active = true;
    request(endpoint)
      .then((data) => {
        if (active) setRows(data);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (form) formHeading.current?.focus();
  }, [form]);

  function showForm(previous = null) {
    setError("");
    setNotice("");
    setForm({ previous });
  }

  async function refresh() {
    setRows(await request(endpoint));
  }

  async function save(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!data.get("file")?.size) data.delete("file");
    if (form.previous) data.set("renews_id", form.previous.id);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await request(endpoint, "POST", data);
      setNotice(form.previous ? "Renewal recorded." : "Certificate recorded.");
      setForm(null);
      setFilter("all");
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function downloadPdf(row) {
    setDownload(row.id);
    setError("");
    try {
      const { url } = await request(`${endpoint}/${row.id}/download`);
      window.location.assign(url);
    } catch (err) {
      setError(err.message);
    } finally {
      setDownload(null);
    }
  }

  const previous = form?.previous;
  const visible = rows?.filter(
    (row) => filter === "all" || row.status === filter,
  );
  const count = (status) =>
    rows?.filter((row) => row.status === status).length ?? 0;

  return (
    <section
      className="space-y-4"
      aria-label="ISO compliance certificate register"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p>
          Record certificates issued to your company and track expiry and
          renewals.
        </p>
        <button
          type="button"
          disabled={busy || !!form}
          onClick={() => showForm()}
        >
          Add certificate
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {form && (
        <form
          key={previous?.id ?? "new"}
          onSubmit={save}
          className="space-y-3 p-4"
        >
          <h2 tabIndex={-1} ref={formHeading} className="text-lg font-semibold">
            {previous
              ? `Renew ${previous.certificate_number} (record #${previous.id})`
              : "Add ISO certificate"}
          </h2>
          <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
            <label>
              ISO standard
              <input
                name="standard"
                required
                maxLength={120}
                placeholder="ISO 9001:2015"
                defaultValue={previous?.standard}
                readOnly={!!previous}
              />
            </label>
            <label>
              Certification body
              <input
                name="issuer"
                required
                maxLength={250}
                defaultValue={previous?.issuer}
              />
            </label>
            <label>
              Certificate number
              <input
                name="certificate_number"
                required
                maxLength={160}
                defaultValue={previous?.certificate_number}
              />
            </label>
            <label>
              Issue date <input name="issued_on" type="date" required />
            </label>
            <label>
              Expiry date <input name="expires_on" type="date" required />
            </label>
            <label>
              Issued certificate PDF (optional, up to 10 MB)
              <input name="file" type="file" accept=".pdf,application/pdf" />
            </label>
            <label>
              Certification scope
              <textarea
                name="scope"
                maxLength={2000}
                defaultValue={previous?.scope}
              />
            </label>
            <label>
              Notes <textarea name="notes" maxLength={2000} />
            </label>
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <button type="submit">
                {busy
                  ? "Saving…"
                  : previous
                    ? "Save renewal"
                    : "Save certificate"}
              </button>
              <button type="button" onClick={() => setForm(null)}>
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {rows && (
        <div className="flex flex-wrap items-end gap-4">
          <p>
            {count("expiring_soon")} expiring within 30 days ·{" "}
            {count("expired")} expired
          </p>
          <label>
            Filter by status
            <select
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            >
              <option value="all">All statuses</option>
              {Object.entries(statuses).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {!rows &&
        (error ? (
          <button
            type="button"
            onClick={() => {
              setError("");
              refresh().catch((err) => setError(err.message));
            }}
          >
            Retry loading
          </button>
        ) : (
          <p role="status">Loading certificates…</p>
        ))}
      {!!rows &&
        (visible.length === 0 ? (
          <p>
            {rows.length
              ? "No certificates match this status."
              : "No certificates have been recorded."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  {[
                    "Certificate",
                    "Certification body and scope",
                    "Issued",
                    "Expires",
                    "Status",
                    "Actions",
                  ].map((label) => (
                    <th key={label} scope="col" className="p-2">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr key={row.id} className="border-t align-top">
                    <th scope="row" className="p-2">
                      {row.standard}
                      <br />
                      {row.certificate_number} · #{row.id}
                      {row.renews_id && (
                        <p className="font-normal">Renews #{row.renews_id}</p>
                      )}
                      {row.renewed_by_id && (
                        <p className="font-normal">
                          Renewal #{row.renewed_by_id}
                        </p>
                      )}
                    </th>
                    <td className="p-2 whitespace-pre-wrap break-words">
                      {row.issuer}
                      {row.scope && <p>{row.scope}</p>}
                      {row.notes && <p>{row.notes}</p>}
                    </td>
                    <td className="p-2 whitespace-nowrap">
                      {formatDate(row.issued_on)}
                    </td>
                    <td className="p-2 whitespace-nowrap">
                      {formatDate(row.expires_on)}
                    </td>
                    <td className="p-2">
                      {statuses[row.status]}
                      {row.status === "expiring_soon" && (
                        <p>
                          {row.days_to_expiry === 0
                            ? "Expires today"
                            : `${row.days_to_expiry} days left`}
                        </p>
                      )}
                    </td>
                    <td className="p-2">
                      <div className="flex flex-wrap gap-2">
                        {row.filename && (
                          <button
                            type="button"
                            aria-label={`Download PDF for certificate ${row.certificate_number}, record ${row.id}`}
                            disabled={download !== null}
                            onClick={() => downloadPdf(row)}
                          >
                            Download PDF
                          </button>
                        )}
                        {!row.renewed_by_id && row.status !== "upcoming" && (
                          <button
                            type="button"
                            disabled={!!form || busy}
                            onClick={() => showForm(row)}
                          >
                            Record renewal
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </section>
  );
}
