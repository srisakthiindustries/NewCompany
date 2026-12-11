import React, { useEffect, useState } from 'react';
import { request } from '../services/platform';
import { Blocks } from '../components/SitePage';

function useAction() {
  const [message, set] = useState(''),
    [busy, lock] = useState(false);
  async function run(fn, successMessage = 'Saved') {
    lock(true);
    set('');
    try {
      await fn();
      set(successMessage);
    } catch (e) {
      set(e.message);
    } finally {
      lock(false);
    }
  }
  return { run, message, busy };
}
const fieldClass =
  'bg-steel-950 text-white border border-slate-600 rounded px-3 py-2';
const label = (k) => k.replaceAll('_', ' ');
function Field({ name, value, onChange, type = 'text', required = false }) {
  return (
    <label className="grid gap-1 capitalize">
      {label(name)}
      <input
        className={fieldClass}
        type={type}
        required={required}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
function Notice({ state }) {
  return <p aria-live="polite">{state.busy ? 'Working…' : state.message}</p>;
}
export function DomainAdmin() {
  const [data, set] = useState({ sites: [], domains: [], events: [] }),
    [site, select] = useState(''),
    [domain, input] = useState(''),
    [type, kind] = useState('custom');
  const [landingPath, setLanding] = useState('/');
  const [name, setName] = useState(''),
    [newCompany, mode] = useState(false),
    [email, setEmail] = useState(''),
    [password, setPassword] = useState('');
  const state = useAction();
  async function load() {
    const d = await request('domains');
    set(d);
    select((old) => old || String(d.sites[0]?.id || ''));
  }
  useEffect(() => {
    load().catch((e) => state.run(() => Promise.reject(e)));
  }, []);
  const update = (fn) =>
    state.run(async () => {
      await fn();
      await load();
    });
  return (
    <fieldset disabled={state.busy} className="platform-panel">
      <h2>Domain management</h2>
      <Notice state={state} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          update(async () => {
            await request('domains', 'POST', {
              domain,
              domainType: type,
              websiteId: site,
              landingPath
            });
            input('');
          });
        }}
      >
        <label>
          Website{' '}
          <select value={site} onChange={(e) => select(e.target.value)}>
            {data.sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.id}
              </option>
            ))}
          </select>
        </label>
        <Field name="Hostname" value={domain} onChange={input} required />
        <select
          aria-label="Domain type"
          value={type}
          onChange={(e) => kind(e.target.value)}
        >
          {['custom', 'subdomain', 'alias', 'www', 'apex'].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <select
          aria-label="Landing route"
          value={landingPath}
          onChange={(e) => setLanding(e.target.value)}
        >
          {['/', '/admin', '/login', '/employee', '/customer', '/vendor'].map(
            (p) => (
              <option key={p}>{p}</option>
            )
          )}
        </select>
        <button>Add domain</button>
      </form>
      {data.domains.map((d) => (
        <article key={d.id}>
          <h3>
            {d.domain} {d.isPrimary ? '(primary)' : ''}
          </h3>
          <p>
            {d.environment} · {d.status} · DNS {d.dnsStatus} · TLS {d.sslStatus}
          </p>
          <p>
            Publish TXT <code>_website-verification.{d.domain}</code>
          </p>
          <code className="break-all">{d.verificationToken}</code>
          <p>
            Point your CNAME or apex alias at{' '}
            {data.ingress || 'the deployment ingress'}. Have the infrastructure
            administrator approve the certificate and HTTPS listener rule, then
            record the change reference using the deployment runbook.
          </p>
          <div className="flex flex-wrap gap-2">
            {(d.status !== 'active'
              ? d.verificationStatus === 'verified'
                ? ['verify', 'activate']
                : ['verify']
              : d.isPrimary
                ? []
                : ['primary', 'redirect', 'stop-redirect', 'deactivate']
            ).map((a) => (
              <button
                key={a}
                onClick={() =>
                  update(() => request('domains/' + d.id + '/' + a, 'POST'))
                }
              >
                {a}
              </button>
            ))}
          </div>
        </article>
      ))}
      {(data.multiSite || data.multiCompany) && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            update(async () => {
              await request('domains/sites', 'POST', {
                name,
                newCompany,
                email,
                password
              });
              setPassword('');
              setName('');
            });
          }}
        >
          <h3>Add website</h3>
          <Field name="Website name" value={name} onChange={setName} required />
          {data.multiCompany && (
            <label>
              <input
                type="checkbox"
                checked={newCompany}
                onChange={(e) => mode(e.target.checked)}
              />{' '}
              Create a separate company
            </label>
          )}
          {newCompany && (
            <>
              <Field
                name="Administrator email"
                type="email"
                value={email}
                onChange={setEmail}
                required
              />
              <Field
                name="Initial password"
                type="password"
                value={password}
                onChange={setPassword}
                required
              />
            </>
          )}
          <button>Create website</button>
        </form>
      )}
      <h3>Migration history</h3>
      {data.events.map((e) => (
        <p key={e.id}>
          {new Date(e.createdAt).toLocaleString()} · {e.domain} · {e.action} ·{' '}
          {e.actor}
        </p>
      ))}
    </fieldset>
  );
}
export function Branding({ content, refresh }) {
  const [config, set] = useState(content.config),
    state = useAction();
  const groups = {
    branding:
      'invoice_terms jurisdiction legal_name display_name dark_logo login_logo login_title registration_number factory_address whatsapp facebook linkedin instagram primary_color secondary_color accent_color typography admin_theme',
    settings: 'seo_title description search_console navigation footer',
    email: 'from_name reply_to signature',
    theme: 'website_theme'
  };
  return (
    <fieldset className="platform-panel" disabled={state.busy}>
      <h2>Branding and website settings</h2>
      <Notice state={state} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          state.run(async () => {
            await request('cms/configuration', 'PUT', config);
            await refresh();
          });
        }}
      >
        {Object.entries(groups).map(([g, keys]) => (
          <section key={g}>
            <h3 className="capitalize">{g}</h3>
            <div className="grid gap-3 md:grid-cols-2">
              {keys.split(' ').map((k) => (
                <Field
                  key={k}
                  name={k}
                  value={config[g]?.[k]}
                  onChange={(v) =>
                    set({ ...config, [g]: { ...config[g], [k]: v } })
                  }
                />
              ))}
            </div>
          </section>
        ))}
        <p>
          Navigation accepts space-separated page paths. Theme accepts light or
          dark. Colors use six-digit hex codes.
        </p>
        {Object.entries(config.settings?.reference_copy || {}).map(
          ([section, fields]) => (
            <details key={section}>
              <summary>{section} text</summary>
              {Object.entries(fields).map(([k, v]) => (
                <Field
                  key={k}
                  name={k}
                  value={v}
                  onChange={(value) =>
                    set({
                      ...config,
                      settings: {
                        ...config.settings,
                        reference_copy: {
                          ...config.settings.reference_copy,
                          [section]: { ...fields, [k]: value }
                        }
                      }
                    })
                  }
                />
              ))}
            </details>
          )
        )}
        <Field
          name="Public media origin"
          value={config.publicOrigin}
          onChange={(v) => set({ ...config, publicOrigin: v })}
        />
        <button>Save settings</button>
      </form>
    </fieldset>
  );
}
export function PageEditor({ content, refresh }) {
  const empty = { slug: '/', title: '', blocks: [] };
  const [media, setMedia] = useState([]);
  const loadMedia = () => request('upload/library').then(setMedia);
  useEffect(() => {
    loadMedia().catch((e) => state.run(() => Promise.reject(e)));
  }, []);
  const [page, set] = useState(empty),
    [history, rows] = useState([]),
    [when, time] = useState(''),
    [preview, show] = useState(false);
  const [submissions, setSubmissions] = useState(null);
  const state = useAction(),
    load = async () => rows(await request('cms/history'));
  useEffect(() => {
    load().catch((e) => state.run(() => Promise.reject(e)));
  }, []);
  function block(index, value) {
    set({
      ...page,
      blocks: page.blocks.map((b, i) => (i === index ? value : b))
    });
  }
  function move(i, offset) {
    const blocks = [...page.blocks];
    [blocks[i], blocks[i + offset]] = [blocks[i + offset], blocks[i]];
    set({ ...page, blocks });
  }
  function save(date) {
    state.run(async () => {
      await request('cms/pages', 'POST', { ...page, publishAt: date });
      await load();
      await refresh();
    });
  }
  return (
    <fieldset className="platform-panel" disabled={state.busy}>
      <h2>Page builder</h2>
      <details>
        <summary>Website media library</summary>
        <label>
          Upload image{' '}
          <input
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            onChange={(e) => {
              const file = e.target.files[0];
              if (!file) return;
              state.run(async () => {
                const data = new FormData();
                data.append('image', file);
                await request('upload', 'POST', data);
                await loadMedia();
              });
            }}
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          {media.map((f) => (
            <figure key={f.id}>
              <img src={f.url} alt="" className="h-24 object-contain" />
              <figcaption>{f.filename}</figcaption>
            </figure>
          ))}
        </div>
      </details>
      <Notice state={state} />
      <label>
        Load revision{' '}
        <select
          defaultValue=""
          onChange={(e) =>
            set(history.find((p) => p.id === Number(e.target.value)) || empty)
          }
        >
          <option value="">New page</option>
          {history.map((p) => (
            <option key={p.id} value={p.id}>
              #{p.id} {p.slug} ·{' '}
              {p.publishAt ? new Date(p.publishAt).toLocaleString() : 'Draft'}
            </option>
          ))}
        </select>
      </label>
      <Field
        name="Page path"
        value={page.slug}
        onChange={(slug) => set({ ...page, slug })}
      />
      <Field
        name="Title"
        value={page.title}
        onChange={(title) => set({ ...page, title })}
      />
      {page.blocks.map((b, i) => (
        <article key={i}>
          <select
            aria-label="Block type"
            value={b.type}
            onChange={(e) => block(i, { ...b, type: e.target.value })}
          >
            {[
              'heading',
              'text',
              'image',
              'catalogue',
              'machinery',
              'inquiry',
              'form'
            ].map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          {b.type === 'form' && <p>Enter one required field label per line.</p>}
          {b.type === 'image' && (
            <select
              aria-label="Choose library image"
              value={media.some((f) => f.url === b.value) ? b.value : ''}
              onChange={(e) => block(i, { ...b, value: e.target.value })}
            >
              <option value="">Select an image</option>
              {media.map((f) => (
                <option key={f.id} value={f.url}>
                  {f.filename}
                </option>
              ))}
            </select>
          )}
          <textarea
            aria-label="Block text or image path"
            className={fieldClass}
            value={b.value}
            onChange={(e) => block(i, { ...b, value: e.target.value })}
          />
          <button disabled={!i} onClick={() => move(i, -1)}>
            Up
          </button>
          <button
            disabled={i === page.blocks.length - 1}
            onClick={() => move(i, 1)}
          >
            Down
          </button>
          <button
            onClick={() =>
              set({ ...page, blocks: page.blocks.filter((_, n) => i !== n) })
            }
          >
            Remove
          </button>
        </article>
      ))}
      <div className="flex gap-2 flex-wrap">
        <button
          onClick={() =>
            set({
              ...page,
              blocks: [...page.blocks, { type: 'text', value: '' }]
            })
          }
        >
          Add block
        </button>
        <button onClick={() => show(!preview)}>Toggle preview</button>
        <button onClick={() => save(null)}>Save draft</button>
        <button onClick={() => save(new Date().toISOString())}>
          Publish now
        </button>
      </div>
      <Field
        name="Publication time"
        type="datetime-local"
        value={when}
        onChange={time}
      />
      <button
        disabled={!when}
        onClick={() => save(new Date(when).toISOString())}
      >
        Schedule publication
      </button>
      <button
        onClick={() =>
          request('cms/submissions')
            .then(setSubmissions)
            .catch((e) => state.run(() => Promise.reject(e)))
        }
      >
        View form submissions
      </button>
      {submissions?.map((entry) => (
        <article key={entry.id}>
          <h3>{entry.form_name}</h3>
          {Object.entries(entry.answers).map(([k, v]) => (
            <p key={k}>
              {k}: {v}
            </p>
          ))}
        </article>
      ))}
      {submissions?.length === 0 && <p>No submissions yet.</p>}
      {preview && (
        <article>
          <h1>{page.title}</h1>
          <Blocks
            preview
            blocks={page.blocks}
            content={content}
            onQuote={() => {}}
          />
        </article>
      )}
    </fieldset>
  );
}
export function PortalAccounts() {
  const [accounts, set] = useState([]),
    [email, emailSet] = useState(''),
    [role, choose] = useState('employee'),
    [owner, assign] = useState(''),
    state = useAction();
  async function load() {
    set(await request('upload/accounts'));
  }
  function sendInvitation(recipient, selectedRole, clearEmail = false) {
    return state.run(async () => {
      const result = await request('upload/accounts', 'POST', { email: recipient, role: selectedRole });
      if (clearEmail) emailSet('');
      await load();
      if (result.invitation_status === 'Delivery failed')
        throw new Error('The invitation email could not be sent. You can resend it from the account list.');
    }, 'Invitation emailed.');
  }
  useEffect(() => {
    load().catch((e) => state.run(() => Promise.reject(e)));
  }, []);
  return (
    <fieldset className="platform-panel" disabled={state.busy}>
      <h2>Portal access and documents</h2>
      <Notice state={state} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendInvitation(email, role, true);
        }}
      >
        <Field
          name="Email"
          type="email"
          value={email}
          onChange={emailSet}
          required
        />
        <select
          aria-label="Portal role"
          value={role}
          onChange={(e) => choose(e.target.value)}
        >
          {['employee', 'customer', 'vendor'].map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
        <button>Send invitation</button>
      </form>
      {accounts.length > 0 && <div className="office-table-scroll">
        <table className="office-record-table">
          <thead><tr><th scope="col">Email</th><th scope="col">Role</th><th scope="col">Access</th><th scope="col">Action</th></tr></thead>
          <tbody>{accounts.map((account) => <tr key={account.id}>
            <td>{account.email}</td><td className="capitalize">{account.role}</td><td>{account.invitation_status}</td>
            <td>{account.portal_password_pending && <button type="button" onClick={() => sendInvitation(account.email, account.role)}>Resend invitation</button>}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const body = new FormData(form);
          state.run(async () => {
            const file = body.get('image');
            if (!file?.size) throw new Error('Select a file with content.');
            if (file.size > 10 * 1024 * 1024) throw new Error('The document exceeds the 10 MB upload limit.');
            body.append('visibility', 'private');
            body.append('ownerId', owner);
            await request('upload', 'POST', body);
            form.reset();
          }, 'Document shared with the selected recipient.');
        }}
      >
        <select
          aria-label="Recipient"
          required
          value={owner}
          onChange={(e) => assign(e.target.value)}
        >
          <option value="">Choose a recipient</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.username} · {a.role}
            </option>
          ))}
        </select>
        <label>Document (up to 10 MB)<input required type="file" name="image" /></label>
        <button>Share document</button>
      </form>
    </fieldset>
  );
}
